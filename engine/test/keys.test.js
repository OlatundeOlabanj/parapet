import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { idempotencyKeyFor, receiptIdFor, reasonHash, asBytes32 } from '../src/keys.js';

const vectors = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../docs/test-vectors.json', import.meta.url)), 'utf8'),
);

test('idempotency key vector', () => {
  const v = vectors.idempotencyKey;
  assert.equal(idempotencyKeyFor(v.runId, v.stepName), v.key);
});

test('receiptId vector', () => {
  const v = vectors.receiptId;
  const id = receiptIdFor({
    chainId: v.chainId,
    vault: v.vault,
    owner: v.owner,
    idempotencyKey: v.idempotencyKey,
  });
  assert.equal(id, v.receiptId);
});

test('receiptId accepts a number or a string chain id and mixed case addresses', () => {
  const v = vectors.receiptId;
  const a = receiptIdFor({ chainId: 44005, vault: v.vault, owner: v.owner, idempotencyKey: v.idempotencyKey });
  const b = receiptIdFor({ chainId: '44005', vault: v.vault, owner: v.owner, idempotencyKey: v.idempotencyKey.toUpperCase().replace('0X', '0x') });
  assert.equal(a, b);
});

test('receiptId changes when any input changes', () => {
  const v = vectors.receiptId;
  const base = { chainId: 44005, vault: v.vault, owner: v.owner, idempotencyKey: v.idempotencyKey };
  const ref = receiptIdFor(base);
  assert.notEqual(receiptIdFor({ ...base, chainId: 1 }), ref);
  assert.notEqual(receiptIdFor({ ...base, vault: '0x1111111111111111111111111111111111111112' }), ref);
  assert.notEqual(receiptIdFor({ ...base, owner: '0x2222222222222222222222222222222222222223' }), ref);
  assert.notEqual(receiptIdFor({ ...base, idempotencyKey: idempotencyKeyFor('run-0002', 'step-1') }), ref);
});

test('reasonHash vector', () => {
  const v = vectors.reasonHash;
  assert.equal(reasonHash(v.reason), v.reasonHash);
});

test('bad inputs throw', () => {
  assert.throws(() => idempotencyKeyFor('', 'x'), TypeError);
  assert.throws(() => idempotencyKeyFor('run', ''), TypeError);
  assert.throws(() => asBytes32('0x1234'), TypeError);
  assert.throws(() => reasonHash(5), TypeError);
  assert.throws(
    () => receiptIdFor({ chainId: 0, vault: vectors.receiptId.vault, owner: vectors.receiptId.owner, idempotencyKey: vectors.receiptId.idempotencyKey }),
    RangeError,
  );
});
