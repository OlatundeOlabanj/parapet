// web/data/attacks-v2.json is the proof page's saved copy of integration/last-corpus-run-v2.json. It must say the same thing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const read = f => JSON.parse(fs.readFileSync(path.resolve(here, f), 'utf8'));
const saved = read('../../data/attacks-v2.json'), run = read('../../../integration/last-corpus-run-v2.json');

test('the saved attack results match the corpus run: totals, vault, and every transaction with its recorded result', () => {
  assert.equal(saved.attacks, run.summary.attacks); assert.equal(saved.passed, run.summary.attacksPassed); assert.equal(saved.vault, run.vault);
  const row = tx => run.rows.find(r => r.hash === tx);
  assert.deepEqual(saved.blocked.map(b => b.reason), ['PayeeNotAllowed', 'ExceedsPerPaymentCap', 'PayeeNameMismatch', 'AgentExpired', 'DuplicateKey']);
  for (const b of saved.blocked) { const r = row(b.tx); assert.ok(r && r.pass && r.kind === 'attack' && r.recorded === 'Blocked:' + b.reason, b.reason); }
  assert.ok(saved.paid.length > 0);
  for (const p of saved.paid) { const r = row(p.tx); assert.ok(r && r.pass && r.recorded === 'Executed', p.tx); }
});
