import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ZeroHash } from 'ethers';
import { generateHashChain, hashStep, nextCode, isNextCode, setHashLockArgs, disableHashLockArgs, randomSecret, hashChainFile, usableCodes, reservedOnly } from '../src/index.js';

// The same vector is pinned in contracts/test/HashLock.t.sol (test_vector_matchesSdk).
const D = { chainId: 31337, vault: '0x000000000000000000000000000000000000bEEF', owner: '0x00000000000000000000000000000000000A11CE' };
const SECRET = '0x0000000000000000000000000000000000000000000000000000000000000001';
const VECTOR = [
  SECRET,
  '0x98ee7c7ee5bb6709199e3ecc73372b8d336f44df4b1d7739aaf2c7a74fe06f8a',
  '0x757be34d7aca68ffde2426ea55f7bb67efe198c8e457cb6b39777c7e65c7fb9d',
  '0xd3191cd60422d8d5850d6762db907b23a7e0a0d89cc76bf741ffac98ea14b3f5',
];

test('the chain matches the contract vector', () => {
  const c = generateHashChain({ secret: SECRET, length: 3, ...D });
  assert.deepEqual(c.codes, VECTOR);
  assert.equal(c.anchor, VECTOR[3]);
});

test('the proof is c[n-1], usable codes are c[n-2] down to c[1], c[0] is reserved', () => {
  const c = generateHashChain({ secret: SECRET, length: 3, ...D });
  assert.equal(usableCodes(3), 1);
  // after setHashLock the vault holds head = c[2] (the proof) and remaining = 1
  assert.equal(nextCode(c, 1), VECTOR[1]);
  assert.equal(nextCode(c, 0), VECTOR[0], 'the reserved code, for setHashLock only');
  assert.equal(reservedOnly(0), true);
  assert.equal(reservedOnly(1), false);
  assert.equal(isNextCode({ ...D, head: VECTOR[2], code: VECTOR[1] }), true);
  assert.equal(isNextCode({ ...D, head: VECTOR[1], code: VECTOR[0] }), true);
  assert.equal(isNextCode({ ...D, head: VECTOR[3], code: VECTOR[1] }), false, 'a skipped code is refused');
  assert.equal(isNextCode({ ...D, head: VECTOR[3], code: VECTOR[3] }), false, 'the anchor itself is not a code');
});

test('a chain is bound to chain, vault and owner', () => {
  const base = hashStep({ ...D, code: SECRET });
  assert.notEqual(hashStep({ ...D, chainId: 1, code: SECRET }), base);
  assert.notEqual(hashStep({ ...D, vault: '0x000000000000000000000000000000000000dEaD', code: SECRET }), base);
  assert.notEqual(hashStep({ ...D, owner: '0x00000000000000000000000000000000000B0B00', code: SECRET }), base);
});

test('setHashLock arguments carry the proof, and disabling', () => {
  const c = generateHashChain({ secret: SECRET, length: 3, ...D });
  assert.deepEqual(setHashLockArgs({ chain: c, threshold: 20_000_000n }), [VECTOR[3], 3, 20_000_000n, ZeroHash, VECTOR[2]]);
  assert.deepEqual(setHashLockArgs({ chain: c, threshold: 5, currentCode: VECTOR[2] }), [VECTOR[3], 3, 5n, VECTOR[2], VECTOR[2]]);
  assert.deepEqual(disableHashLockArgs({ code: VECTOR[1] }), [ZeroHash, 0, 0n, VECTOR[1], ZeroHash]);
  assert.throws(() => setHashLockArgs({ chain: c }), /threshold/);
});

test('the proof hashes to the anchor, exactly what the vault checks at set time', () => {
  const c = generateHashChain({ secret: SECRET, length: 5, ...D });
  const [anchor, , , , proof] = setHashLockArgs({ chain: c, threshold: 1 });
  assert.equal(hashStep({ ...D, code: proof }), anchor);
});

test('bad input is refused in plain words', () => {
  assert.throws(() => generateHashChain({ secret: SECRET, length: 2, ...D }), /3 to 1000/);
  assert.throws(() => generateHashChain({ secret: SECRET, length: 1001, ...D }), /3 to 1000/);
  assert.throws(() => generateHashChain({ secret: '0x1234', length: 3, ...D }), /32 bytes/);
  assert.throws(() => nextCode(generateHashChain({ secret: SECRET, length: 3, ...D }), 9), /does not fit/);
});

test('random secrets differ, and the download text says to keep it offline', () => {
  assert.notEqual(randomSecret(), randomSecret());
  const f = JSON.parse(hashChainFile(generateHashChain({ secret: randomSecret(), length: 3, ...D })));
  assert.match(f.note, /offline/);
  assert.equal(f.codes.length, 4);
});
