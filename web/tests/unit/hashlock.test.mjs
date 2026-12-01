// T1.15 in the web app: the chain must equal the contract's, the demo backend must follow the contract's lock rules,
// and a person's typed or loaded code must be checked before anything is sent.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
globalThis.Core = require('../../js/core.js');
const Core = globalThis.Core;
const Mock = require('../../js/mock.js');
const C = Mock.constants;
const fresh = () => Mock.create({ latency: 0, stepDelay: 0 });
const rejects = async (p, code) => { try { await p; } catch (e) { assert.equal(e.code, code, String(e.code)); return e; } assert.fail('expected revert ' + code); };
const CHAIN_ID = 44005;
const SECRET = '0x' + '00'.repeat(31) + '07';

// Same vector as contracts/test/HashLock.t.sol (test_vector_matchesSdk) and sdk/test/hashlock.test.js.
test('the chain equals the contract and SDK vector', () => {
  const codes = Core.lockChain('0x' + '00'.repeat(31) + '01', 3, 31337, '0x000000000000000000000000000000000000bEEF', '0x00000000000000000000000000000000000A11CE');
  assert.deepEqual(codes.slice(1), [
    '0x98ee7c7ee5bb6709199e3ecc73372b8d336f44df4b1d7739aaf2c7a74fe06f8a',
    '0x757be34d7aca68ffde2426ea55f7bb67efe198c8e457cb6b39777c7e65c7fb9d',
    '0xd3191cd60422d8d5850d6762db907b23a7e0a0d89cc76bf741ffac98ea14b3f5']);
});

test('a random secret is 32 bytes and different each time', () => {
  const a = Core.randomSecret(), b = Core.randomSecret();
  assert.match(a, /^0x[0-9a-f]{64}$/); assert.notEqual(a, b);
});

test('lockPickCode: pasted code, codes file, wrong code, junk', () => {
  const codes = Core.lockChain(SECRET, 3, CHAIN_ID, C.VAULT, C.OWNER);
  const l = { supported: true, head: codes[3], remaining: 3, threshold: '1' };
  assert.equal(Core.lockPickCode(codes[2], l, CHAIN_ID, C.VAULT, C.OWNER).code, codes[2]);
  assert.equal(Core.lockPickCode(JSON.stringify({ codes }), l, CHAIN_ID, C.VAULT, C.OWNER).code, codes[2], 'a file gives the next code by itself');
  const after = { ...l, head: codes[2], remaining: 2 };
  assert.equal(Core.lockPickCode(JSON.stringify({ codes }), after, CHAIN_ID, C.VAULT, C.OWNER).code, codes[1]);
  assert.match(Core.lockPickCode(codes[1], l, CHAIN_ID, C.VAULT, C.OWNER).error, /does not fit/, 'a skipped code is refused before sending');
  assert.match(Core.lockPickCode('0x1234', l, CHAIN_ID, C.VAULT, C.OWNER).error, /64/);
  assert.match(Core.lockPickCode('', l, CHAIN_ID, C.VAULT, C.OWNER).error, /Paste a code/);
  assert.match(Core.lockPickCode('{nope', l, CHAIN_ID, C.VAULT, C.OWNER).error, /could not be read/);
  assert.match(Core.lockPickCode('{"a":1}', l, CHAIN_ID, C.VAULT, C.OWNER).error, /no codes/);
  const other = Core.lockChain(SECRET, 3, CHAIN_ID, C.VAULT, C.AGENT);
  assert.match(Core.lockPickCode(JSON.stringify({ codes: other }), l, CHAIN_ID, C.VAULT, C.OWNER).error, /does not fit/, 'a file for another owner is refused');
});

test('lockActive and lockNeeds follow the contract: at or above the threshold, only while codes are left', () => {
  const l = { supported: true, head: '0x' + '11'.repeat(32), remaining: 2, threshold: '20000000' };
  assert.equal(Core.lockNeeds(l, '19999999'), false);
  assert.equal(Core.lockNeeds(l, '20000000'), true);
  assert.equal(Core.lockNeeds({ ...l, remaining: 0 }, '99999999'), false, 'exhausted');
  assert.equal(Core.lockNeeds({ ...l, head: Core.ZERO32 }, '99999999'), false, 'no lock');
  assert.equal(Core.lockNeeds({ supported: false }, '99999999'), false, 'old vault');
});

test('demo backend: set, approve needs a code, wrong and replayed codes refused, the code is used only on success', async () => {
  const M = fresh();
  const pend = (await M.getEvents(C.OWNER)).filter(e => e.name === 'PaymentQueued').map(e => e.args.receiptId);
  const [p1, p2] = pend, amt = BigInt((await M.getReceipt(p1)).amount);
  const codes = Core.lockChain(SECRET, 3, CHAIN_ID, C.VAULT, C.OWNER);
  assert.equal((await M.hashLockOf(C.OWNER)).remaining, 0);
  await rejects(M.setHashLock(C.OWNER, codes[3], 0, '1', Core.ZERO32), 'InvalidHashLock');
  await rejects(M.setHashLock(C.OWNER, codes[3], 1001, '1', Core.ZERO32), 'InvalidHashLock');
  await M.setHashLock(C.OWNER, codes[3], 3, String(amt), Core.ZERO32);
  const l = await M.hashLockOf(C.OWNER);
  assert.deepEqual([l.head, l.remaining, l.threshold, l.supported], [codes[3], 3, String(amt), true]);
  await rejects(M.approvePayment(C.OWNER, p1), 'HashLockRequired');
  await rejects(M.approvePaymentWithCode(C.OWNER, p1, codes[1]), 'BadHashCode');
  await rejects(M.approvePaymentWithCode(C.OWNER, p1, '0x' + '00'.repeat(32)), 'BadHashCode');
  assert.equal((await M.hashLockOf(C.OWNER)).remaining, 3, 'a refused code is not used up');
  const bal = BigInt(await M.balanceOf(C.OWNER));
  await M.approvePaymentWithCode(C.OWNER, p1, codes[2]);
  assert.equal((await M.getReceipt(p1)).status, 'Executed');
  assert.equal(BigInt(await M.balanceOf(C.OWNER)), bal - amt);
  assert.equal((await M.hashLockOf(C.OWNER)).remaining, 2);
  await rejects(M.approvePaymentWithCode(C.OWNER, p2, codes[2]), 'BadHashCode'); // replay
  const ev = (await M.getEvents(C.OWNER)).filter(e => /^HashLock/.test(e.name)).map(e => e.name);
  assert.deepEqual(ev, ['HashLockSet', 'HashLockUsed']);
});

test('demo backend: a failed approval does not use up the code', async () => {
  const M = fresh();
  const [p1] = (await M.getEvents(C.OWNER)).filter(e => e.name === 'PaymentQueued').map(e => e.args.receiptId);
  const codes = Core.lockChain(SECRET, 2, CHAIN_ID, C.VAULT, C.OWNER);
  await M.setHashLock(C.OWNER, codes[2], 2, '1', Core.ZERO32);
  await M.revokeAgent(C.OWNER, C.AGENT);
  await rejects(M.approvePaymentWithCode(C.OWNER, p1, codes[1]), 'ApprovalBlocked');
  assert.equal((await M.hashLockOf(C.OWNER)).remaining, 2);
});

test('demo backend: large withdrawals are gated too, small ones are not, an exhausted lock is off', async () => {
  const M = fresh();
  const codes = Core.lockChain(SECRET, 1, CHAIN_ID, C.VAULT, C.OWNER);
  await M.setHashLock(C.OWNER, codes[1], 1, '500000', Core.ZERO32);
  await M.withdraw(C.OWNER, '499999');
  await rejects(M.withdraw(C.OWNER, '500000'), 'HashLockRequired');
  await rejects(M.withdrawWithCode(C.OWNER, '500000', codes[1]), 'BadHashCode');
  await M.withdrawWithCode(C.OWNER, '500000', codes[0]);
  assert.equal((await M.hashLockOf(C.OWNER)).remaining, 0);
  await M.withdraw(C.OWNER, '500000'); // all codes used, the lock no longer applies
  await rejects(M.withdrawWithCode(C.OWNER, '1', codes[0]), 'NoActiveHashLock');
});

test('demo backend: replacing or disabling a live lock needs the next code', async () => {
  const M = fresh();
  const codes = Core.lockChain(SECRET, 3, CHAIN_ID, C.VAULT, C.OWNER);
  await M.setHashLock(C.OWNER, codes[3], 3, '1', Core.ZERO32);
  await rejects(M.setHashLock(C.OWNER, Core.ZERO32, 0, '0', Core.ZERO32), 'BadHashCode');
  await rejects(M.setHashLock(C.OWNER, '0x' + 'ab'.repeat(32), 9, '0', Core.ZERO32), 'BadHashCode');
  await M.setHashLock(C.OWNER, Core.ZERO32, 0, '0', codes[2]);
  assert.equal((await M.hashLockOf(C.OWNER)).head, Core.ZERO32);
});
