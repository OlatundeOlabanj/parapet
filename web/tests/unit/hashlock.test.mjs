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

test('lockPickCode: pasted code, codes file (c[remaining]), wrong code, junk', () => {
  const codes = Core.lockChain(SECRET, 5, CHAIN_ID, C.VAULT, C.OWNER);
  // right after setHashLock: head = c[4] (the proof), remaining = 3, the next code is c[3]
  const l = { supported: true, head: codes[4], remaining: 3, threshold: '1' };
  assert.equal(Core.lockPickCode(codes[3], l, CHAIN_ID, C.VAULT, C.OWNER).code, codes[3]);
  assert.equal(Core.lockPickCode(JSON.stringify({ codes }), l, CHAIN_ID, C.VAULT, C.OWNER).code, codes[3], 'a file gives the next code by itself');
  const after = { ...l, head: codes[3], remaining: 2 };
  assert.equal(Core.lockPickCode(JSON.stringify({ codes }), after, CHAIN_ID, C.VAULT, C.OWNER).code, codes[2]);
  const last = { ...l, head: codes[1], remaining: 0 };
  assert.equal(Core.lockPickCode(JSON.stringify({ codes }), last, CHAIN_ID, C.VAULT, C.OWNER).code, codes[0], 'the reserved code');
  assert.match(Core.lockPickCode(codes[2], l, CHAIN_ID, C.VAULT, C.OWNER).error, /does not fit/, 'a skipped code is refused before sending');
  assert.match(Core.lockPickCode(codes[4], l, CHAIN_ID, C.VAULT, C.OWNER).error, /does not fit/, 'the proof is already public and is not a code');
  assert.match(Core.lockPickCode('0x1234', l, CHAIN_ID, C.VAULT, C.OWNER).error, /64/);
  assert.match(Core.lockPickCode('', l, CHAIN_ID, C.VAULT, C.OWNER).error, /Paste a code/);
  assert.match(Core.lockPickCode('{nope', l, CHAIN_ID, C.VAULT, C.OWNER).error, /could not be read/);
  assert.match(Core.lockPickCode('{"a":1}', l, CHAIN_ID, C.VAULT, C.OWNER).error, /no codes/);
  const other = Core.lockChain(SECRET, 5, CHAIN_ID, C.VAULT, C.AGENT);
  assert.match(Core.lockPickCode(JSON.stringify({ codes: other }), l, CHAIN_ID, C.VAULT, C.OWNER).error, /does not fit/, 'a file for another owner is refused');
});

test('lockActive, lockReservedOnly and lockNeeds follow the contract', () => {
  const l = { supported: true, head: '0x' + '11'.repeat(32), remaining: 2, threshold: '20000000' };
  assert.equal(Core.lockActive(l), true);
  assert.equal(Core.lockNeeds(l, '19999999'), false);
  assert.equal(Core.lockNeeds(l, '20000000'), true);
  assert.equal(Core.lockActive({ ...l, remaining: 0 }), true, 'a lock with only the reserved code is still on');
  assert.equal(Core.lockReservedOnly({ ...l, remaining: 0 }), true);
  assert.equal(Core.lockReservedOnly(l), false);
  assert.equal(Core.lockNeeds({ ...l, remaining: 0 }, '99999999'), true, 'it does not switch itself off');
  assert.equal(Core.lockNeeds({ ...l, head: Core.ZERO32 }, '99999999'), false, 'no lock');
  assert.equal(Core.lockActive({ supported: false }), false, 'old vault');
});

const lockWith = async (M, n, thr) => {
  const codes = Core.lockChain(SECRET, n, CHAIN_ID, C.VAULT, C.OWNER);
  await M.setHashLock(C.OWNER, codes[n], n, String(thr), Core.ZERO32, codes[n - 1]);
  return codes;
};

test('demo backend: set needs a proof, approve needs a code, wrong and replayed codes refused, a code is used only on success', async () => {
  const M = fresh();
  const pend = (await M.getEvents(C.OWNER)).filter(e => e.name === 'PaymentQueued').map(e => e.args.receiptId);
  const [p1, p2] = pend, amt = BigInt((await M.getReceipt(p1)).amount);
  const codes = Core.lockChain(SECRET, 5, CHAIN_ID, C.VAULT, C.OWNER);
  assert.equal((await M.hashLockOf(C.OWNER)).remaining, 0);
  await rejects(M.setHashLock(C.OWNER, codes[5], 2, '1', Core.ZERO32, codes[4]), 'InvalidHashLock');
  await rejects(M.setHashLock(C.OWNER, codes[5], 1001, '1', Core.ZERO32, codes[4]), 'InvalidHashLock');
  await rejects(M.setHashLock(C.OWNER, codes[5], 5, '1', Core.ZERO32, '0x' + '12'.repeat(32)), 'BadHashProof');
  await M.setHashLock(C.OWNER, codes[5], 5, String(amt), Core.ZERO32, codes[4]);
  const l = await M.hashLockOf(C.OWNER);
  assert.deepEqual([l.head, l.remaining, l.threshold, l.supported], [codes[4], 3, String(amt), true]);
  await rejects(M.approvePayment(C.OWNER, p1), 'HashLockRequired');
  await rejects(M.approvePaymentWithCode(C.OWNER, p1, codes[2]), 'BadHashCode');
  await rejects(M.approvePaymentWithCode(C.OWNER, p1, '0x' + '00'.repeat(32)), 'BadHashCode');
  assert.equal((await M.hashLockOf(C.OWNER)).remaining, 3, 'a refused code is not used up');
  const bal = BigInt(await M.balanceOf(C.OWNER));
  await M.approvePaymentWithCode(C.OWNER, p1, codes[3]);
  assert.equal((await M.getReceipt(p1)).status, 'Executed');
  assert.equal(BigInt(await M.balanceOf(C.OWNER)), bal - amt);
  assert.equal((await M.hashLockOf(C.OWNER)).remaining, 2);
  await rejects(M.approvePaymentWithCode(C.OWNER, p2, codes[3]), 'BadHashCode'); // replay
  const ev = (await M.getEvents(C.OWNER)).filter(e => /^HashLock/.test(e.name)).map(e => e.name);
  assert.deepEqual(ev, ['HashLockSet', 'HashLockUsed']);
});

test('demo backend: a failed approval does not use up the code', async () => {
  const M = fresh();
  const [p1] = (await M.getEvents(C.OWNER)).filter(e => e.name === 'PaymentQueued').map(e => e.args.receiptId);
  const codes = await lockWith(M, 4, 1);
  await M.revokeAgent(C.OWNER, C.AGENT); // tightening is free
  await rejects(M.approvePaymentWithCode(C.OWNER, p1, codes[2]), 'ApprovalBlocked');
  assert.equal((await M.hashLockOf(C.OWNER)).remaining, 2);
});

test('demo backend: with a lock on every withdrawal needs a code, whatever the size', async () => {
  const M = fresh();
  const codes = await lockWith(M, 4, '500000');
  await rejects(M.withdraw(C.OWNER, '1'), 'HashLockRequired');
  await rejects(M.withdraw(C.OWNER, '499999'), 'HashLockRequired');
  await rejects(M.withdrawWithCode(C.OWNER, '1', codes[1]), 'BadHashCode');
  await M.withdrawWithCode(C.OWNER, '500000', codes[2]);
  assert.equal((await M.hashLockOf(C.OWNER)).remaining, 1);
});

test('demo backend: adding or loosening an agent and allowing a payee need a code, removing does not', async () => {
  const M = fresh();
  const codes = await lockWith(M, 6, '1');
  const rules = { dailyBudget: '9000000', perPaymentCap: '9000000', approvalThreshold: '9000000', expiry: Math.floor(Date.now() / 1000) + 86400 };
  await rejects(M.setAgent(C.OWNER, C.AGENT.replace(/.$/, '9'), rules), 'HashLockRequired');
  await rejects(M.updateRules(C.OWNER, C.AGENT, rules), 'HashLockRequired');
  await rejects(M.setPayeeAllowed(C.OWNER, C.AGENT, '0x' + '99'.repeat(20), true), 'HashLockRequired');
  await M.setPayeeAllowed(C.OWNER, C.AGENT, C.ACME_PAYEE || '0x' + '99'.repeat(20), false); // removing is free
  await M.updateRulesWithCode(C.OWNER, C.AGENT, rules, codes[4]);
  await M.setPayeeAllowedWithCode(C.OWNER, C.AGENT, '0x' + '99'.repeat(20), true, codes[3]);
  assert.equal((await M.hashLockOf(C.OWNER)).remaining, 2);
});

test('demo backend: the last code is reserved, the lock stays on, and renewing needs that code and a new file', async () => {
  const M = fresh();
  const codes = await lockWith(M, 4, '1'); // 1 proof + 2 usable + 1 reserved
  await M.withdrawWithCode(C.OWNER, '1', codes[2]);
  await M.withdrawWithCode(C.OWNER, '1', codes[1]);
  assert.equal((await M.hashLockOf(C.OWNER)).remaining, 0);
  await rejects(M.withdrawWithCode(C.OWNER, '1', codes[0]), 'LastCodeReserved');
  await rejects(M.withdraw(C.OWNER, '1'), 'HashLockRequired');
  const fresh2 = Core.lockChain('0x' + '00'.repeat(31) + '09', 4, CHAIN_ID, C.VAULT, C.OWNER);
  await rejects(M.setHashLock(C.OWNER, fresh2[4], 4, '1', Core.ZERO32, fresh2[3]), 'BadHashCode');
  await M.setHashLock(C.OWNER, fresh2[4], 4, '1', codes[0], fresh2[3]);
  assert.deepEqual([(await M.hashLockOf(C.OWNER)).head, (await M.hashLockOf(C.OWNER)).remaining], [fresh2[3], 2]);
  await rejects(M.setHashLock(C.OWNER, fresh2[4], 4, '1', fresh2[2], fresh2[3]), 'AnchorReused');
});

test('demo backend: replacing or disabling a live lock needs the next code', async () => {
  const M = fresh();
  const codes = await lockWith(M, 5, '1');
  await rejects(M.setHashLock(C.OWNER, Core.ZERO32, 0, '0', Core.ZERO32, Core.ZERO32), 'BadHashCode');
  await rejects(M.setHashLock(C.OWNER, '0x' + 'ab'.repeat(32), 9, '0', Core.ZERO32, Core.ZERO32), 'BadHashCode');
  await M.setHashLock(C.OWNER, Core.ZERO32, 0, '0', codes[3], Core.ZERO32);
  assert.equal((await M.hashLockOf(C.OWNER)).head, Core.ZERO32);
  await M.withdraw(C.OWNER, '1'); // free again
});
