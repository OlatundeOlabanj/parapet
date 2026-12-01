// Read only re-check of an attack corpus report. No key, no wallet, nothing is sent.
//   bash integration/corpus-rerun.sh [--report integration/last-corpus-run-v2.json] [--rpc URL] [--strict]
// For every transaction hash in the report it fetches the receipt from the chain and checks:
//   - the mined status (Success or Reverted) is what the report says;
//   - for a Success: the vault's own logs give the same classification (PaymentBlocked reason, Queued, Executed, ...);
//   - for a Reverted: the same call made on the state just before its block gives the same error name.
//     If the node cannot serve old state the row is STATUS-ONLY (counted, listed, and --strict makes it a failure);
//   - the sender and the target are the ones the report says, and the chain id is the report's chain id.
// It also checks the Markdown report next to the JSON lists exactly the same transaction hashes.
import { existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { JsonRpcProvider } from 'ethers';
import { ROOT } from './chain.mjs';
import { classifyReceipt, historicRevert } from './corpus-lib.mjs';
import { applyNetworkFix } from '../../sdk/src/net.js';

export const DEFAULT_REPORT = resolve(ROOT, 'integration/last-corpus-run-v2.json');

export async function rerun({ report, provider, say = () => {}, strict = false }) {
  const out = { match: 0, mismatch: 0, statusOnly: 0, missing: 0, lines: [], chainOk: true, mdOk: null };
  const net = Number((await provider.getNetwork()).chainId);
  if (net !== Number(report.chainId)) { out.chainOk = false; out.lines.push(`MISMATCH chain id: the RPC says ${net}, the report says ${report.chainId}`); }
  const vault = String(report.vault).toLowerCase();
  for (const r of report.rows) {
    if (!r.hash || r.hash === '-') continue;
    const tag = `#${String(r.n).padStart(3, '0')} ${r.kind} ${r.cat ?? ''} ${String(r.desc).slice(0, 60)}`;
    const rc = await provider.getTransactionReceipt(r.hash).catch(() => null);
    const tx = rc ? await provider.getTransaction(r.hash).catch(() => null) : null;
    if (!rc || !tx) { out.missing += 1; out.lines.push(`MISSING  ${tag}  no receipt for ${r.hash}`); continue; }
    const problems = [];
    const status = rc.status === 1 ? 'Success' : 'Reverted';
    if (status !== r.mined) problems.push(`mined ${status}, report says ${r.mined}`);
    if (tx.from.toLowerCase() !== String(r.from).toLowerCase()) problems.push(`sender ${tx.from}, report says ${r.from}`);
    if (String(tx.to).toLowerCase() !== String(r.to).toLowerCase()) problems.push(`target ${tx.to}, report says ${r.to}`);
    let weak = false; let got = '';
    if (rc.status === 1) {
      ({ recorded: got } = classifyReceipt(rc, vault));
      // a transaction on another contract (a token transfer, a registration) logs nothing in the vault: Success is what we can check
      const want = r.recorded;
      if (r.expect === 'ok') { if (got.startsWith('Blocked')) problems.push(`the vault blocked it (${got})`); }
      else if (got !== want) problems.push(`vault recorded ${got}, report says ${want}`);
    } else {
      const h = await historicRevert(provider, { from: tx.from, to: tx.to, data: tx.data, value: 0n, gasLimit: tx.gasLimit }, rc.blockNumber);
      if (h.unsupported) { weak = true; got = '(old state not available)'; }
      else { got = `Revert:${h.name}`; if (got !== r.recorded) problems.push(`the call before the block reverts with ${h.name}, report says ${r.recorded}`); }
    }
    if (problems.length) { out.mismatch += 1; out.lines.push(`MISMATCH ${tag}  ${problems.join('; ')}`); }
    else if (weak) { out.statusOnly += 1; out.lines.push(`STATUS-ONLY ${tag}  mined Reverted as reported; the error name could not be re-derived`); }
    else { out.match += 1; out.lines.push(`MATCH    ${tag}  ${got}`); }
    say(out.lines[out.lines.length - 1]);
  }
  out.total = out.match + out.mismatch + out.statusOnly + out.missing;
  out.ok = out.chainOk && out.mismatch === 0 && out.missing === 0 && (!strict || out.statusOnly === 0) && out.mdOk !== false;
  return out;
}

/** Every hash in the Markdown report (links and short forms are by full hash in the link target) must be one of the JSON's. */
export function checkMarkdownHashes(mdText, report) {
  const inMd = new Set((mdText.match(/0x[0-9a-fA-F]{64}/g) ?? []).map((h) => h.toLowerCase()));
  const inJson = new Set(report.rows.filter((r) => r.hash && r.hash !== '-').map((r) => r.hash.toLowerCase()));
  if (inMd.size === 0) return { ok: true, note: 'the Markdown report has only short hashes (local rehearsal), not compared' };
  const onlyMd = [...inMd].filter((h) => !inJson.has(h)); const onlyJson = [...inJson].filter((h) => !inMd.has(h));
  return { ok: onlyMd.length === 0 && onlyJson.length === 0, onlyMd, onlyJson };
}

async function main() {
  applyNetworkFix();
  const argv = process.argv.slice(2); const arg = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const file = resolve(ROOT, arg('--report', DEFAULT_REPORT));
  if (!existsSync(file)) { console.error(`no report at ${file}. Run integration/attack-corpus.sh first.`); process.exit(2); }
  const report = JSON.parse(readFileSync(file, 'utf8'));
  const cfg = JSON.parse(readFileSync(resolve(ROOT, 'config/addresses.v2.json'), 'utf8'));
  const rpc = arg('--rpc', process.env.RPC_URL || cfg.network?.rpc || 'https://rpc-test.qday.info');
  const provider = new JsonRpcProvider(rpc, undefined, { staticNetwork: false, cacheTimeout: -1 });
  console.log(`report ${file}\nchain ${report.chainId}, vault ${report.vault}, ${report.rows.filter((r) => r.hash && r.hash !== '-').length} transactions, rpc host ${new URL(rpc).host}`);
  const res = await rerun({ report, provider, say: (s) => console.log(s), strict: argv.includes('--strict') });
  const mdFile = file.replace(/\.json$/, '.md');
  if (existsSync(mdFile)) { const c = checkMarkdownHashes(readFileSync(mdFile, 'utf8'), report); res.mdOk = c.ok; console.log(c.ok ? `Markdown report lists the same hashes${c.note ? ` (${c.note})` : ''}` : `MISMATCH between the Markdown and the JSON report: only in .md ${c.onlyMd.length}, only in .json ${c.onlyJson.length}`); }
  console.log(`\nRESULT: ${res.ok ? 'MATCH' : 'MISMATCH'}   match ${res.match}, status-only ${res.statusOnly}, mismatch ${res.mismatch}, missing ${res.missing}, of ${res.total} transactions`);
  process.exit(res.ok && res.mdOk !== false ? 0 : 1);
}
if (process.argv[1] && resolve(process.argv[1]) === new URL(import.meta.url).pathname) main().catch((e) => { console.error(`corpus rerun failed: ${e?.message ?? e}`); process.exit(2); });
