import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizeName, nameHash, idempotencyKeyFor, receiptIdFor, reasonHash, asBytes32 } from 'parapet-sdk';

const vectors = JSON.parse(readFileSync(fileURLToPath(new URL('../../docs/test-vectors.json', import.meta.url)), 'utf8'));

for (const [i, v] of vectors.nameNormalisation.vectors.entries()) {
  test(`name vector ${i + 1}: ${v.note}`, () => {
    assert.equal(normalizeName(v.input), v.normalised);
    assert.equal(nameHash(v.input), v.nameHash);
  });
}
test('idempotency key, receiptId and reasonHash vectors', () => {
  const k = vectors.idempotencyKey;
  assert.equal(idempotencyKeyFor(k.runId, k.stepName), k.key);
  const r = vectors.receiptId;
  assert.equal(receiptIdFor({ chainId: r.chainId, vault: r.vault, owner: r.owner, idempotencyKey: r.idempotencyKey }), r.receiptId);
  assert.equal(reasonHash(vectors.reasonHash.reason), vectors.reasonHash.reasonHash);
});
test('bad input is rejected', () => {
  assert.throws(() => nameHash('   '), RangeError);
  assert.throws(() => normalizeName(5), TypeError);
  assert.throws(() => asBytes32('0x12'), TypeError);
  assert.throws(() => idempotencyKeyFor('', 'x'), TypeError);
});
