// Runs every case and prints a table of PASS or FAIL.
//   node integration/src/main.mjs [CASE IDS]          local chain (anvil), see run.sh
//   node integration/src/main.mjs --live [options]    the real testnet, tiny amounts, see README
// Options (live): --config PATH  --out PATH  --preflight-only  --no-bytecode-check
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { applyNetworkFix } from 'parapet-sdk';
import { CASES } from './cases.mjs';
import { useFreshConnections } from './fresh-connections.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
applyNetworkFix(); // INTERFACES 1.11: Node's fetch to the testnet RPC can time out without it
const argv = process.argv.slice(2);
const args = { live: false, only: [], config: undefined, out: undefined, preflightOnly: false, noBytecodeCheck: false };
for (let i = 0; i < argv.length; i += 1) {
  const a = argv[i];
  if (a === '--live') args.live = true;
  else if (a === '--config') args.config = argv[(i += 1)];
  else if (a === '--out') args.out = argv[(i += 1)];
  else if (a === '--preflight-only') args.preflightOnly = true;
  else if (a === '--no-bytecode-check') args.noBytecodeCheck = true;
  else if (a.startsWith('--')) {
    console.error(`unknown option ${a}`);
    process.exit(2);
  } else args.only.push(a);
}

let world;
let live;
if (args.live) {
  live = await import('./live.mjs');
  live.installRedaction();
  useFreshConnections((await import('ethers')).FetchRequest); // a dropped idle connection must not stall a request for 5 minutes
  try {
    world = await live.buildLiveWorld({ args });
  } catch (e) {
    if (e instanceof live.Refusal) {
      console.error(`\n${live.safe(e.message)}`);
      process.exit(2);
    }
    console.error(`\nlive setup failed: ${live.safe(String(e?.stack ?? e))}`);
    process.exit(3);
  }
  if (world.preflightOnly) {
    console.log('\nPreflight passed. Nothing was sent. Run without --preflight-only to start.');
    process.exit(0);
  }
  console.log(`\nStarting the live run ${world.runId} (merchant "${world.merchantName}"). Press Ctrl-C to stop: the cleanup still runs.\n`);
} else {
  const { buildWorld } = await import('./world.mjs');
  const t0 = Date.now();
  console.log('Starting anvil (shanghai), deploying the real contracts, starting the real merchant...');
  world = await buildWorld();
  console.log(`ready in ${((Date.now() - t0) / 1000).toFixed(1)} s. vault ${world.dep.vault}, registry ${world.dep.registry}, token ${world.dep.token}\n`);
}

let closing = false;
const shutdown = async (code) => {
  if (closing) return;
  closing = true;
  await world.close();
  process.exit(code);
};
process.on('SIGINT', () => shutdown(130));
process.on('SIGTERM', () => shutdown(143));

const rows = [];
for (const c of CASES) {
  if (args.only.length && !args.only.includes(c.id)) continue;
  const t = Date.now();
  world.currentCase = c.id;
  process.stdout.write(`${c.id} ${c.title} ... `);
  try {
    const detail = await c.run(world);
    rows.push({ id: c.id, title: c.title, result: 'PASS', detail, owner: '', ms: Date.now() - t });
    console.log(`PASS (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  } catch (e) {
    let msg = String(e?.message ?? e);
    if (e && 'actual' in e && 'expected' in e) msg = `${msg.split('\n')[0]} actual=${String(e.actual)} expected=${String(e.expected)}`;
    rows.push({ id: c.id, title: c.title, result: 'FAIL', detail: msg, owner: c.owner, stack: String(e?.stack ?? ''), ms: Date.now() - t });
    console.log(`FAIL (${((Date.now() - t) / 1000).toFixed(1)} s)`);
  }
}
world.currentCase = 'cleanup';
await world.close();
closing = true;

const pad = (s, n) => String(s).padEnd(n);
console.log('\n' + pad('ID', 5) + pad('Case', 70) + pad('Result', 7) + 'Evidence');
console.log('-'.repeat(150));
for (const r of rows) console.log(pad(r.id, 5) + pad(r.title, 70) + pad(r.result, 7) + r.detail.split('\n')[0].slice(0, 200));
const failed = rows.filter((r) => r.result === 'FAIL');
console.log(`\n${rows.length - failed.length} PASS, ${failed.length} FAIL`);
for (const r of failed) console.log(`\n--- ${r.id} FAIL (owner: ${r.owner})\n${r.detail}\n${(r.stack ?? '').split('\n').slice(1, 6).join('\n')}`);

if (args.live) {
  const out = resolve(args.out ?? resolve(HERE, '../last-live-run.md'));
  live.writeLiveReport(world, rows, out);
  console.log(`\nWrote ${out}`);
  for (const n of world.cleanupNotes ?? []) console.log(`cleanup: ${n}`);
} else {
  const out = resolve(HERE, '../results');
  mkdirSync(out, { recursive: true });
  writeFileSync(`${out}/latest.json`, JSON.stringify({ at: new Date().toISOString(), rows }, null, 2));
  const md = ['| ID | Case | Result | Evidence |', '|---|---|---|---|', ...rows.map((r) => `| ${r.id} | ${r.title} | ${r.result} | ${r.detail.split('\n')[0].replace(/\|/g, '/')} |`)].join('\n');
  writeFileSync(`${out}/latest.md`, md + '\n');
}
process.exit(failed.length ? 1 : 0);
