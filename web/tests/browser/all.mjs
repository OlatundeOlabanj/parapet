// Runs every browser suite in order and prints one summary. Usage: npm run browser (in web/tests).
import { spawnSync } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const suites = ['sentry', 'shell', 'home', 'connect', 'queue', 'receipts', 'rules', 'payee', 'redteam', 'live', 'proof', 'tour', 'shield', 'hosted', 'lock', 'ledger', 'cop', 'notifications'];
let failed = 0, total = 0;
for (const s of suites) {
  const r = spawnSync(process.execPath, [path.join(here, s + '.mjs')], { encoding: 'utf8', env: process.env });
  const last = (r.stdout.trim().split('\n').pop() || '').trim();
  const n = (r.stdout.match(/^PASS /gm) || []).length;
  total += n;
  console.log((r.status === 0 ? 'PASS ' : 'FAIL ') + s.padEnd(9) + n + ' checks, ' + last);
  if (r.status !== 0) { failed++; console.log(r.stdout.split('\n').filter(l => l.startsWith('FAIL')).join('\n')); }
}
console.log(failed ? failed + ' suite(s) failed' : 'ALL ' + suites.length + ' SUITES PASSED (' + total + ' checks)');
process.exit(failed ? 1 : 0);
