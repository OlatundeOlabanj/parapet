// Runs every case against one fresh local chain and prints a table of PASS or FAIL.
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildWorld } from './world.mjs';
import { CASES } from './cases.mjs';

const HERE = dirname(fileURLToPath(import.meta.url));
const only = process.argv.slice(2);

const t0 = Date.now();
console.log('Starting anvil (shanghai), deploying the real contracts, starting the real merchant...');
const world = await buildWorld();
console.log(`ready in ${((Date.now() - t0) / 1000).toFixed(1)} s. vault ${world.dep.vault}, registry ${world.dep.registry}, token ${world.dep.token}\n`);

const rows = [];
for (const c of CASES) {
  if (only.length && !only.includes(c.id)) continue;
  const t = Date.now();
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
await world.close();

const pad = (s, n) => String(s).padEnd(n);
console.log('\n' + pad('ID', 5) + pad('Case', 70) + pad('Result', 7) + 'Evidence');
console.log('-'.repeat(150));
for (const r of rows) console.log(pad(r.id, 5) + pad(r.title, 70) + pad(r.result, 7) + r.detail.split('\n')[0].slice(0, 200));
const failed = rows.filter((r) => r.result === 'FAIL');
console.log(`\n${rows.length - failed.length} PASS, ${failed.length} FAIL`);
for (const r of failed) console.log(`\n--- ${r.id} FAIL (owner: ${r.owner})\n${r.detail}\n${r.stack.split('\n').slice(1, 6).join('\n')}`);

const out = resolve(HERE, '../results');
mkdirSync(out, { recursive: true });
writeFileSync(`${out}/latest.json`, JSON.stringify({ at: new Date().toISOString(), rows }, null, 2));
const md = ['| ID | Case | Result | Evidence |', '|---|---|---|---|', ...rows.map((r) => `| ${r.id} | ${r.title} | ${r.result} | ${r.detail.split('\n')[0].replace(/\|/g, '/')} |`)].join('\n');
writeFileSync(`${out}/latest.md`, md + '\n');
process.exit(failed.length ? 1 : 0);
