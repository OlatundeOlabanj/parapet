// web/data/lock-run-v2.json is the proof page's copy of integration/last-lock-run-v2.md. It must say the same thing.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
const here = path.dirname(fileURLToPath(import.meta.url));
const json = JSON.parse(fs.readFileSync(path.resolve(here, '../../data/lock-run-v2.json'), 'utf8'));
const md = fs.readFileSync(path.resolve(here, '../../../integration/last-lock-run-v2.md'), 'utf8');

test('the lock run json has the same rows, results and transaction hashes as the report', () => {
  const rows = md.split('\n').filter(l => /^\| \d/.test(l)).map(l => l.split('|').slice(1, -1).map(s => s.trim()));
  assert.equal(json.rows.length, rows.length);
  rows.forEach((r, i) => {
    const j = json.rows[i];
    assert.equal(j.step, r[0]); assert.equal(j.expected, r[1]); assert.equal(j.mined, r[3]); assert.equal(j.result, r[4]);
    const m = r[5].match(/\/tx\/(0x[0-9a-f]{64})/);
    assert.equal(j.tx, m ? m[1] : null, 'tx of row ' + r[0]);
  });
  assert.match(md, new RegExp(json.pass + ' PASS, ' + json.fail + ' FAIL'));
  assert.equal(json.vault.toLowerCase(), '0xa7e10a06d1a333ba7437712833595fb4aeb fc288'.replace(' ', '')); // v2 vault of record
});

test('four attacks are mined as Reverted with the expected reasons, the owner code works and the replay is refused', () => {
  const rev = json.rows.filter(r => r.mined === 'Reverted');
  assert.deepEqual(rev.map(r => r.nodeSaid), ['HashLockRequired', 'HashLockRequired', 'BadHashCode', 'BadHashCode', 'BadHashCode']);
  assert.ok(rev.every(r => /^0x[0-9a-f]{64}$/.test(r.tx) && r.result === 'PASS'));
  assert.ok(json.rows.some(r => /OWNER: withdraw .* next code/.test(r.step) && r.mined === 'Success'));
  assert.ok(json.rows.some(r => /REPLAY/.test(r.step) && r.mined === 'Reverted'));
});
