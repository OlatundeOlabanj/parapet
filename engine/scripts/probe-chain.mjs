#!/usr/bin/env node
// READ ONLY chain probe (T2.15). Sends no transaction, needs no key. Run it once and paste the plain text back.
//
//   node scripts/probe-chain.mjs                         probes https://rpc-test.qday.info, writes probe-report.json
//   node scripts/probe-chain.mjs --samples 10 --interval 30   a longer look at whether the finalized tag moves
//
// What it asks the node: chain id, latest block, block time, whether the `finalized` and `safe` tags exist and how
// far behind latest they are (and whether they MOVE during the probe), gas price, base fee, eth_maxPriorityFeePerGas,
// eth_feeHistory, the tUSD8 token (name, symbol, decimals, totalSupply, code length, proxy implementation slot) and
// whether Multicall3 exists. Every request goes through one function that only allows the read methods listed below.
// A transaction method cannot be sent from this file, and the tests prove it.
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { AbiCoder } from 'ethers';
import { applyNetworkFix } from 'parapet-sdk';
import { retry } from 'parapet-sdk';

applyNetworkFix(); // INTERFACES 1.11: Node's fetch to the testnet RPC can time out without it

export const MULTICALL3 = '0xcA11bde05977b3631167028862bE2a173976CA11'; // same address on most chains
export const READ_ONLY_METHODS = new Set([
  'web3_clientVersion', 'eth_chainId', 'eth_blockNumber', 'eth_getBlockByNumber', 'eth_gasPrice', 'eth_feeHistory',
  'eth_maxPriorityFeePerGas', 'eth_call', 'eth_getCode', 'eth_getStorageAt',
]);
const EIP1967_IMPL_SLOT = '0x360894a13ba1a3210667c828492db98dca3e2076cc3735a920a3ca505d382bbc';
const SEL = { name: '0x06fdde03', symbol: '0x95d89b41', decimals: '0x313ce567', totalSupply: '0x18160ddd', mcChainId: '0x3408e470' };
const coder = AbiCoder.defaultAbiCoder();

export class ReadOnlyViolation extends Error {
  constructor(method) {
    super(`refused: ${method} is not a read only method. This probe never sends a transaction.`);
    this.name = 'ReadOnlyViolation';
  }
}

const hex = (n) => `0x${Number(n).toString(16)}`;
const num = (h) => (typeof h === 'string' && /^0x[0-9a-fA-F]+$/.test(h) ? Number(BigInt(h)) : null);
const big = (h) => (typeof h === 'string' && /^0x[0-9a-fA-F]+$/.test(h) ? BigInt(h) : null);
const gwei = (wei) => (wei === null ? null : `${Number(wei) / 1e9}`);
export const hostOf = (url) => {
  try {
    return new URL(url).host; // never the path or credentials, an API key may live there
  } catch {
    return 'unknown';
  }
};

/** The only way this file talks to the network. */
function makeRpc({ url, fetchImpl, timeoutMs, retryOpts }) {
  let id = 0;
  const used = new Set();
  const retried = { count: 0 };
  const rpc = async (method, params = []) => {
    if (!READ_ONLY_METHODS.has(method)) throw new ReadOnlyViolation(method);
    used.add(method);
    // A connection reset is retried a few times with backoff: the testnet RPC sometimes resets and a retry works.
    const send = async () => {
      const ctl = new AbortController();
      const timer = setTimeout(() => ctl.abort(), timeoutMs);
      try {
        return await fetchImpl(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ jsonrpc: '2.0', id: ++id, method, params }), signal: ctl.signal });
      } catch (e) {
        throw Object.assign(new Error(ctl.signal.aborted ? `no answer within ${timeoutMs} ms` : 'could not reach the RPC'), { network: true, code: ctl.signal.aborted ? 'TIMEOUT' : e?.code ?? 'NETWORK_ERROR', cause: e?.code });
      } finally {
        clearTimeout(timer);
      }
    };
    const res = await retry(send, { ...retryOpts, onRetry: () => (retried.count += 1) });
    let body;
    try {
      body = await res.json();
    } catch {
      throw Object.assign(new Error(`the RPC answered HTTP ${res.status} with something that is not JSON`), { network: true });
    }
    if (body.error) throw Object.assign(new Error(String(body.error.message ?? 'rpc error').slice(0, 160)), { rpcError: { code: body.error.code } });
    return body.result;
  };
  return { rpc, used, retried };
}

async function attempt(fn) {
  try {
    return { ok: true, ...(await fn()) };
  } catch (e) {
    if (e instanceof ReadOnlyViolation) throw e;
    return { ok: false, error: e.message, network: Boolean(e.network) };
  }
}

const decodeString = (out) => {
  if (!out || out === '0x') return null;
  try {
    return coder.decode(['string'], out)[0];
  } catch {
    try {
      const b = Buffer.from(out.slice(2), 'hex'); // old style bytes32 names
      return b.toString('utf8').replace(/\0+$/g, '') || null;
    } catch {
      return null;
    }
  }
};

async function readTag(rpc, tag, latest) {
  try {
    const b = await rpc('eth_getBlockByNumber', [tag, false]);
    if (b === null || b === undefined) return { supported: false, note: 'the node answered null for this tag' };
    const n = num(b.number);
    return n === null ? { supported: false, note: 'no block number in the answer' } : { supported: true, number: n, lagBlocks: latest - n };
  } catch (e) {
    if (e.network) throw e;
    return { supported: false, note: `the node refused the tag (${e.message})` };
  }
}

/**
 * Runs every check. Never throws for a missing feature. A missing feature is a finding.
 * @returns the report object. `fatal` is set when the RPC could not be reached at all.
 */
export async function runProbe({
  rpcUrl,
  tokenAddress,
  expectedChainId = 44005,
  samples = 3,
  intervalMs = 6000,
  sleep = (ms) => new Promise((r) => setTimeout(r, ms)),
  fetchImpl = globalThis.fetch,
  timeoutMs = 15_000,
  now = () => new Date(),
  retryOpts = { attempts: 3, baseMs: 400 },
}) {
  const { rpc, used, retried } = makeRpc({ url: rpcUrl, fetchImpl, timeoutMs, retryOpts });
  const report = { probedAt: now().toISOString(), readOnly: true, rpcHost: hostOf(rpcUrl), fatal: false };

  report.chainId = await attempt(async () => {
    const actual = num(await rpc('eth_chainId'));
    return { expected: expectedChainId, actual, matches: actual === expectedChainId };
  });
  if (!report.chainId.ok && report.chainId.network) {
    report.fatal = true;
    report.methodsUsed = [...used].sort();
    report.connectionRetries = retried.count;
    report.suggestions = suggest(report);
    return report;
  }
  report.clientVersion = await attempt(async () => ({ value: String(await rpc('web3_clientVersion')).slice(0, 80) }));

  // latest block, block time
  let latest = 0;
  let latestBlock = null;
  report.latest = await attempt(async () => {
    latestBlock = await rpc('eth_getBlockByNumber', ['latest', false]);
    latest = num(latestBlock.number);
    return { number: latest, timestamp: num(latestBlock.timestamp), baseFeePerGas: big(latestBlock.baseFeePerGas)?.toString() ?? null, gasLimit: num(latestBlock.gasLimit) };
  });
  report.blockTime = await attempt(async () => {
    if (!report.latest.ok || latest < 21) return { seconds: null, note: 'not enough blocks to measure' };
    const old = await rpc('eth_getBlockByNumber', [hex(latest - 20), false]);
    const seconds = (num(latestBlock.timestamp) - num(old.timestamp)) / 20;
    return { seconds: seconds > 0 ? Number(seconds.toFixed(2)) : null, measuredOverBlocks: 20 };
  });

  // finalized and safe tags: one reading, then more over time to see whether they move
  report.tags = {};
  const series = { finalized: [], safe: [] };
  for (let i = 0; i < Math.max(1, samples); i += 1) {
    if (i > 0) await sleep(intervalMs);
    let head;
    try {
      head = num(await rpc('eth_blockNumber'));
    } catch (e) {
      if (e.network) break;
      throw e;
    }
    for (const tag of ['finalized', 'safe']) {
      let r;
      try {
        r = await readTag(rpc, tag, head);
      } catch {
        break;
      }
      series[tag].push({ sample: i + 1, latest: head, tagNumber: r.supported ? r.number : null });
      if (i === 0) report.tags[tag] = { ...r };
    }
  }
  for (const tag of ['finalized', 'safe']) {
    const t = report.tags[tag] ?? { supported: false, note: 'not read' };
    const nums = series[tag].map((s) => s.tagNumber).filter((x) => x !== null);
    const bt = report.blockTime.ok ? report.blockTime.seconds : null;
    t.samples = series[tag];
    t.advancedDuringProbe = t.supported && nums.length > 1 ? Math.max(...nums) > Math.min(...nums) : null;
    t.lagSeconds = t.supported && bt ? Number((t.lagBlocks * bt).toFixed(1)) : null;
    report.tags[tag] = t;
  }
  report.probeWindowSeconds = Number(((Math.max(1, samples) - 1) * intervalMs) / 1000);

  // gas
  report.gas = {};
  report.gas.gasPrice = await attempt(async () => {
    const v = big(await rpc('eth_gasPrice'));
    return { wei: v?.toString() ?? null, gwei: gwei(v) };
  });
  report.gas.baseFeePerGas = report.latest.ok ? { ok: report.latest.baseFeePerGas !== null, wei: report.latest.baseFeePerGas, gwei: report.latest.baseFeePerGas ? gwei(BigInt(report.latest.baseFeePerGas)) : null, note: report.latest.baseFeePerGas === null ? 'blocks carry no baseFeePerGas (legacy style chain)' : undefined } : { ok: false, error: 'latest block not read' };
  report.gas.maxPriorityFeePerGas = await attempt(async () => {
    const v = big(await rpc('eth_maxPriorityFeePerGas'));
    return { wei: v?.toString() ?? null, gwei: gwei(v) };
  });
  report.gas.feeHistory = await attempt(async () => {
    const h = await rpc('eth_feeHistory', ['0x4', 'latest', [50]]);
    return { oldestBlock: num(h.oldestBlock), baseFeeEntries: Array.isArray(h.baseFeePerGas) ? h.baseFeePerGas.length : 0 };
  });

  // token
  report.token = { address: tokenAddress };
  if (tokenAddress) {
    const code = await attempt(async () => ({ lengthBytes: ((await rpc('eth_getCode', [tokenAddress, 'latest'])).length - 2) / 2 }));
    report.token.code = code;
    const call = (data) => rpc('eth_call', [{ to: tokenAddress, data }, 'latest']);
    report.token.name = await attempt(async () => ({ value: decodeString(await call(SEL.name)) }));
    report.token.symbol = await attempt(async () => ({ value: decodeString(await call(SEL.symbol)) }));
    report.token.decimals = await attempt(async () => ({ value: num(await call(SEL.decimals)) }));
    report.token.totalSupply = await attempt(async () => {
      const v = big(await call(SEL.totalSupply));
      return { raw: v?.toString() ?? null };
    });
    report.token.proxyImplementation = await attempt(async () => {
      const s = await rpc('eth_getStorageAt', [tokenAddress, EIP1967_IMPL_SLOT, 'latest']);
      const addr = s && /^0x0*$/.test(s) ? null : `0x${String(s).slice(-40)}`;
      return { address: addr, note: addr ? 'EIP-1967 implementation slot is set' : 'no EIP-1967 implementation slot value' };
    });
    const dec = report.token.decimals.ok ? report.token.decimals.value : null;
    if (dec !== null && report.token.totalSupply.ok && report.token.totalSupply.raw) {
      const raw = BigInt(report.token.totalSupply.raw);
      const d = 10n ** BigInt(dec);
      report.token.totalSupply.display = `${raw / d}.${String(raw % d).padStart(dec, '0')}`.replace(/\.?0+$/, '') || '0';
    }
  }

  // Multicall3
  report.multicall3 = { address: MULTICALL3 };
  report.multicall3.code = await attempt(async () => {
    const len = ((await rpc('eth_getCode', [MULTICALL3, 'latest'])).length - 2) / 2;
    return { lengthBytes: len, present: len > 0 };
  });
  if (report.multicall3.code.ok && report.multicall3.code.present) {
    report.multicall3.answersCalls = await attempt(async () => ({ chainIdFromContract: num(await rpc('eth_call', [{ to: MULTICALL3, data: SEL.mcChainId }, 'latest'])) }));
  }

  report.methodsUsed = [...used].sort();
  report.connectionRetries = retried.count;
  report.suggestions = suggest(report);
  return report;
}

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, x));

/**
 * Turns the measurements into engine settings. The rules, so the owner can check them:
 *  - finalized tag missing: FINALITY_MODE=confirmations and CONFIRMATIONS = blocks that take about 12 s (min 2, max 12)
 *  - finalized tag present and seen to move: keep auto, FINALITY_FALLBACK_MS = 3 x the lag in seconds, between 30 s and 300 s
 *  - finalized tag present but not seen to move in the probe window: inconclusive, keep auto, default 120 s, re-run longer
 */
export function suggest(r) {
  const notes = [];
  const bt = r.blockTime?.ok ? r.blockTime.seconds : null;
  const fin = r.tags?.finalized;
  const s = { finalityMode: 'auto', confirmations: 2, finalityFallbackMs: 120_000, txType: 'legacy', finalityVerdict: 'unknown', notes };
  if (r.fatal) {
    notes.push('The RPC could not be reached, so nothing was measured. Keep the engine defaults and run this again from a machine that can reach the RPC.');
    return s;
  }
  if (!fin || !fin.supported) {
    s.finalityVerdict = 'finalized tag not available';
    s.finalityMode = 'confirmations';
    s.confirmations = bt ? clamp(Math.ceil(12 / bt), 2, 12) : 2;
    notes.push(`The node does not give a usable finalized block (${fin?.note ?? 'not read'}). Count confirmations: ${s.confirmations}${bt ? ` blocks is about ${Math.round(s.confirmations * bt)} s at ${bt} s per block` : ' (block time unknown, 2 is the floor)'}.`);
  } else if (fin.advancedDuringProbe === true) {
    s.finalityVerdict = 'finalized tag works and moves';
    const lag = fin.lagSeconds ?? 40;
    s.finalityFallbackMs = clamp(Math.ceil(lag * 3) * 1000, 30_000, 300_000);
    notes.push(`The finalized tag moved during the probe and sits ${fin.lagBlocks} blocks (${fin.lagSeconds ?? 'unknown'} s) behind latest. Fallback set to 3 x that lag, between 30 s and 300 s.`);
  } else {
    s.finalityVerdict = fin.advancedDuringProbe === false ? 'finalized tag present but did not move during the probe (inconclusive)' : 'finalized tag present, movement not measured';
    notes.push(`The finalized tag exists (${fin.lagBlocks} blocks behind) but was not seen to move in the ${r.probeWindowSeconds} s probe window. That is not proof it never moves. Run again with --samples 10 --interval 30. Until then the 120 s default fallback stays, and payments still become final by counting confirmations after 120 s.`);
  }
  const noBase = r.gas?.baseFeePerGas && r.gas.baseFeePerGas.ok === false;
  if (noBase || (r.gas?.feeHistory && !r.gas.feeHistory.ok)) notes.push('No base fee or no fee history: this looks like a legacy gas price chain. TX_TYPE=legacy (the default) is right.');
  if (r.multicall3?.code?.ok && !r.multicall3.code.present) notes.push('Multicall3 is not deployed at the standard address. Do not batch reads through it on this chain.');
  return s;
}

const line = (label, v) => `  ${label.padEnd(34)} ${v}`;
const yes = (b) => (b ? 'yes' : 'NO');
const val = (c, f) => (c?.ok ? f(c) : `FAILED (${c?.error ?? 'not read'})`);

/** Plain text, built to be pasted into a chat. No URL paths, no keys. */
export function renderText(r) {
  const o = [];
  o.push(`Parapet chain probe, ${r.probedAt}`);
  o.push(`RPC host: ${r.rpcHost}   READ ONLY: no transaction was sent and none can be sent by this script.`);
  o.push(`Methods used: ${(r.methodsUsed ?? []).join(', ')}`);
  if (r.connectionRetries > 0) o.push(`Connection resets retried: ${r.connectionRetries} (the RPC resets now and then, a retry worked)`);
  o.push('');
  if (r.fatal) {
    o.push(`RESULT: the RPC could not be reached (${r.chainId?.error}). Nothing was measured.`);
    o.push('');
    o.push(...r.suggestions.notes.map((n) => `  ${n}`));
    return `${o.join('\n')}\n`;
  }
  o.push('CHAIN');
  o.push(line('chain id', val(r.chainId, (c) => `${c.actual} (expected ${c.expected}: ${c.matches ? 'match' : 'MISMATCH'})`)));
  o.push(line('client', val(r.clientVersion, (c) => c.value)));
  o.push(line('latest block', val(r.latest, (c) => `${c.number} at ${c.timestamp}`)));
  o.push(line('block time (s)', val(r.blockTime, (c) => (c.seconds ? `${c.seconds} (over ${c.measuredOverBlocks} blocks)` : c.note))));
  o.push('');
  o.push(`FINALITY TAGS (probe window ${r.probeWindowSeconds} s, ${r.tags.finalized?.samples?.length ?? 0} readings)`);
  for (const tag of ['finalized', 'safe']) {
    const t = r.tags[tag];
    if (!t.supported) o.push(line(`${tag} tag`, `NOT AVAILABLE: ${t.note}`));
    else {
      const moved = t.advancedDuringProbe === null ? 'movement not measured' : t.advancedDuringProbe ? 'moved during the probe' : 'did NOT move during the probe';
      o.push(line(`${tag} tag`, `block ${t.number}, ${t.lagBlocks} blocks behind latest${t.lagSeconds !== null ? ` (about ${t.lagSeconds} s)` : ''}, ${moved}`));
    }
  }
  o.push('');
  o.push('GAS');
  o.push(line('eth_gasPrice', val(r.gas.gasPrice, (c) => `${c.gwei} gwei (${c.wei} wei)`)));
  o.push(line('base fee (latest block)', r.gas.baseFeePerGas.ok ? `${r.gas.baseFeePerGas.gwei} gwei` : `none${r.gas.baseFeePerGas.note ? `: ${r.gas.baseFeePerGas.note}` : ''}`));
  o.push(line('eth_maxPriorityFeePerGas', val(r.gas.maxPriorityFeePerGas, (c) => `${c.gwei} gwei`)));
  o.push(line('eth_feeHistory', val(r.gas.feeHistory, (c) => `answers (${c.baseFeeEntries} base fee entries)`)));
  o.push('');
  o.push(`TOKEN ${r.token.address ?? '(no address)'}`);
  if (r.token.address) {
    o.push(line('code length (bytes)', val(r.token.code, (c) => String(c.lengthBytes))));
    o.push(line('name', val(r.token.name, (c) => String(c.value))));
    o.push(line('symbol', val(r.token.symbol, (c) => String(c.value))));
    o.push(line('decimals', val(r.token.decimals, (c) => String(c.value))));
    o.push(line('totalSupply', val(r.token.totalSupply, (c) => `${c.raw}${c.display ? ` (${c.display} whole tokens)` : ''}`)));
    o.push(line('EIP-1967 implementation', val(r.token.proxyImplementation, (c) => c.address ?? c.note)));
  }
  o.push('');
  o.push(`MULTICALL3 ${r.multicall3.address}`);
  o.push(line('deployed', val(r.multicall3.code, (c) => `${yes(c.present)} (${c.lengthBytes} bytes)`)));
  if (r.multicall3.answersCalls) o.push(line('answers a call', val(r.multicall3.answersCalls, (c) => `yes, its getChainId says ${c.chainIdFromContract}`)));
  o.push('');
  o.push(`WHAT THIS MEANS: ${r.suggestions.finalityVerdict}`);
  for (const n of r.suggestions.notes) o.push(`  - ${n}`);
  o.push('');
  o.push('SUGGESTED ENGINE SETTINGS (derived by the rules in the comments of scripts/probe-chain.mjs, check them before use)');
  o.push(`  FINALITY_MODE=${r.suggestions.finalityMode}`);
  o.push(`  CONFIRMATIONS=${r.suggestions.confirmations}`);
  o.push(`  FINALITY_FALLBACK_MS=${r.suggestions.finalityFallbackMs}`);
  o.push(`  TX_TYPE=${r.suggestions.txType}`);
  return `${o.join('\n')}\n`;
}

// ------------------------------------------------------------------------------------------------ command line

function parseArgs(argv) {
  const a = {};
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if (k === '--help' || k === '-h') a.help = true;
    else if (k.startsWith('--')) a[k.slice(2)] = argv[++i];
    else throw new Error(`unexpected argument ${k}`);
  }
  return a;
}

export async function main(argv = process.argv.slice(2), env = process.env) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(e.message);
    return 2;
  }
  if (args.help) {
    console.log('usage: node scripts/probe-chain.mjs [--rpc URL] [--token ADDRESS] [--chain-id N] [--samples N] [--interval SECONDS] [--out FILE]\nRead only. Sends no transaction. Writes the JSON report to --out (default probe-report.json).');
    return 0;
  }
  const file = fileURLToPath(new URL('../../config/addresses.json', import.meta.url));
  const cfg = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : {};
  const rpcUrl = args.rpc ?? env.RPC_URL ?? cfg.network?.rpc ?? 'https://rpc-test.qday.info';
  const tokenAddress = args.token ?? env.TOKEN_ADDRESS ?? cfg.contracts?.tUSD8?.address ?? null;
  const samples = Number(args.samples ?? 3);
  const interval = Number(args.interval ?? 6);
  if (!/^https?:\/\//.test(rpcUrl) || !Number.isInteger(samples) || samples < 1 || !(interval >= 0)) {
    console.error('Bad arguments: --rpc must be http(s), --samples a whole number of at least 1, --interval seconds.');
    return 2;
  }
  const report = await runProbe({ rpcUrl, tokenAddress, expectedChainId: Number(args['chain-id'] ?? env.CHAIN_ID ?? cfg.network?.chainId ?? 44005), samples, intervalMs: interval * 1000 });
  const out = args.out ?? 'probe-report.json';
  process.stdout.write(renderText(report));
  writeFileSync(out, `${JSON.stringify(report, (_, v) => (typeof v === 'bigint' ? v.toString() : v), 2)}\n`);
  console.log(`\nJSON report written to ${out}`);
  return report.fatal ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  process.exitCode = await main();
}
