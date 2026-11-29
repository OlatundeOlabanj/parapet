// judge-rerun: a read-only check that anyone can run. No keys, no wallet, nothing is sent.
// It reads the transaction hashes in integration/last-live-run.md, asks the QDay test chain for each receipt,
// decodes the vault events, and prints MATCH or MISMATCH for every case against what the run report claims.
//   node integration/src/judge-rerun.mjs                       (default RPC https://rpc-test.qday.info)
//   node integration/src/judge-rerun.mjs --rpc URL --file PATH
// Exit code 0 only if every checked case matches. The reads go through the same retry and network fix as the engine.
import { readFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { Interface } from 'ethers';
import { VAULT_ABI, BLOCK_REASON } from '../../sdk/src/abi.js';

const HERE = dirname(fileURLToPath(import.meta.url));
export const DEFAULT_RPC = 'https://rpc-test.qday.info';
export const DEFAULT_FILE = resolve(HERE, '../last-live-run-v2.md');
export const CHAIN_ID = 44005n;

// What the run report says each case produced on chain. "blocked" lists reasons that must each appear in a
// PaymentBlocked event of that case; "events" lists event names with the minimum number of times they must appear.
// Cases not listed here (setup, cleanup, C00, C09 to C11 details) are only checked for: receipt found, status success.
export const EXPECTED = {
  C01: { events: { PaymentExecuted: 1 } },
  C02: { blocked: ['ExceedsDailyBudget', 'ExceedsPerPaymentCap'] },
  C03: { blocked: ['PayeeNotAllowed', 'PayeeNameMismatch'] },
  C04: { events: { PaymentBlocked: 2 } },
  C05: { blocked: ['AgentExpired'] },
  C06: { blocked: ['AgentRevoked'] },
  C07: { blocked: ['DuplicateKey'] },
  C08: { events: { PaymentQueued: 1, PaymentApproved: 1 } },
  C09: { events: { PaymentExecuted: 1 } },
  C10: { events: { PaymentExecuted: 1 } },
};

/** Reads vault address and the per case transaction hashes out of the run report text. */
export function parseReport(md) {
  const vault = /Vault \[[^\]]*\]\([^)]*\/address\/(0x[0-9a-fA-F]{40})\)/.exec(md)?.[1] ?? null;
  const cases = [];
  const sec = md.split(/^## Transactions\s*$/m)[1]?.split(/^## /m)[0] ?? '';
  for (const line of sec.split('\n')) {
    const m = /^- \*\*([A-Za-z0-9]+)\*\*:(.*)$/.exec(line);
    if (!m) continue;
    const hashes = [...m[2].matchAll(/\/tx\/(0x[0-9a-fA-F]{64})/g)].map((x) => x[1].toLowerCase());
    cases.push({ id: m[1], hashes });
  }
  const runId = /run id: `([^`]+)`/.exec(md)?.[1] ?? null;
  return { vault, cases, runId };
}

/** Decodes the vault's logs in one receipt into plain rows. Logs from other addresses are ignored. */
export function decodeVaultLogs(receipt, vault, iface) {
  const out = [];
  for (const log of receipt.logs ?? []) {
    if (log.address.toLowerCase() !== vault.toLowerCase()) continue;
    let p;
    try {
      p = iface.parseLog({ topics: log.topics, data: log.data });
    } catch {
      continue;
    }
    if (!p) continue;
    const row = { name: p.name };
    if (p.name === 'PaymentBlocked') row.reason = BLOCK_REASON[Number(p.args.reason)] ?? `unknown(${p.args.reason})`;
    if (p.name === 'PaymentExecuted' || p.name === 'PaymentQueued') row.amount = p.args.amount.toString();
    out.push(row);
  }
  return out;
}

/** Runs the check. provider needs getTransactionReceipt(hash) and getNetwork() (or send('eth_chainId')). Returns {ok, rows, text}. */
export async function judgeRerun({ provider, md, log = () => {} }) {
  const iface = new Interface(VAULT_ABI);
  const { vault, cases, runId } = parseReport(md);
  if (!vault) throw new Error('could not find the vault address in the run report');
  if (!cases.length) throw new Error('could not find any transactions in the run report');
  const net = await provider.getNetwork();
  const chainOk = BigInt(net.chainId) === CHAIN_ID;
  log(`chain id ${net.chainId} ${chainOk ? 'OK' : 'WRONG, expected 44005'}   vault ${vault}   run ${runId ?? '?'}`);
  const rows = [];
  let allOk = chainOk;
  let txCount = 0;
  for (const c of cases) {
    const problems = [];
    const events = [];
    for (const h of c.hashes) {
      txCount++;
      const r = await provider.getTransactionReceipt(h);
      if (!r) {
        problems.push(`no receipt for ${h.slice(0, 10)}`);
        continue;
      }
      if (r.status !== 1) problems.push(`${h.slice(0, 10)} failed on chain`);
      for (const e of decodeVaultLogs(r, vault, iface)) events.push({ ...e, tx: h });
    }
    const exp = EXPECTED[c.id];
    if (exp?.blocked) {
      for (const reason of exp.blocked) {
        if (!events.some((e) => e.name === 'PaymentBlocked' && e.reason === reason)) problems.push(`no PaymentBlocked(${reason})`);
      }
    }
    if (exp?.events) {
      for (const [name, min] of Object.entries(exp.events)) {
        const n = events.filter((e) => e.name === name).length;
        if (n < min) problems.push(`${name} seen ${n} time(s), need ${min}`);
      }
    }
    const seen = events.map((e) => (e.reason ? `${e.name}(${e.reason})` : e.name));
    const ok = problems.length === 0;
    allOk = allOk && ok;
    rows.push({ id: c.id, ok, txs: c.hashes.length, seen, problems, checked: Boolean(exp) });
    log(`${ok ? 'MATCH   ' : 'MISMATCH'} ${c.id.padEnd(7)} ${String(c.hashes.length).padStart(2)} tx  ${seen.join(', ') || '(no vault events)'}${exp ? '' : '  [receipt and status only]'}${ok ? '' : '  <- ' + problems.join('; ')}`);
  }
  log(`${allOk ? 'RESULT: MATCH' : 'RESULT: MISMATCH'}  ${rows.filter((r) => r.ok).length} of ${rows.length} rows, ${txCount} transactions read. Nothing was sent. No key was used.`);
  return { ok: allOk, rows };
}

async function main() {
  const args = process.argv.slice(2);
  const get = (k, d) => (args.includes(k) ? args[args.indexOf(k) + 1] : d);
  const rpc = get('--rpc', DEFAULT_RPC);
  const file = get('--file', DEFAULT_FILE);
  const { applyNetworkFix } = await import('../../sdk/src/net.js');
  applyNetworkFix();
  const { JsonRpcProvider, Network } = await import('ethers');
  const provider = new JsonRpcProvider(rpc, Network.from(Number(CHAIN_ID)), { staticNetwork: Network.from(Number(CHAIN_ID)) });
  const md = readFileSync(file, 'utf8');
  console.log(`judge-rerun: read only. RPC ${rpc}, report ${file}`);
  try {
    const res = await judgeRerun({ provider, md, log: (s) => console.log(s) });
    process.exit(res.ok ? 0 : 1);
  } catch (e) {
    console.error(`judge-rerun could not finish: ${e.message}`);
    const { withNetworkHint } = await import('../../sdk/src/net.js');
    const hinted = withNetworkHint(e);
    if (hinted.parapetHint) console.error(hinted.parapetHint);
    process.exit(2);
  }
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
