// "If this agent key is stolen, the most it can move today is X": X must be what a thief can really move.
// The thief plays against the mock vault, whose rules are checked against the .sol files in mock.test.mjs.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
globalThis.Core = require('../../js/core.js');
const Core = globalThis.Core;
const Mock = require('../../js/mock.js');
const C = Mock.constants;
const fresh = () => Mock.create({ latency: 0, stepDelay: 0 });
let n = 0;
const key = () => Core.keccak256Utf8('thief' + (++n));

/* The state the owner's page sees, then the shown number. */
async function shown(M) {
  const o = C.OWNER, g = C.AGENT, a = await M.getAgent(o, g);
  const list = await M.getAllowlist(o, g), now = Math.floor(Date.now() / 1000);
  return Core.blastRadius({ rules: a.rules, spentToday: await M.spentToday(o, g), balance: await M.balanceOf(o), now, revoked: a.revoked, allowedPayees: list.filter(p => p.allowed).length });
}
const min = (...x) => x.reduce((p, q) => (q < p ? q : p));

/* A thief with the agent key. He pays the biggest amount the vault will execute, to each approved payee, until it refuses.
   Then he probes: one more unit, an amount above the approval amount, an unapproved payee. */
async function steal(M) {
  const o = C.OWNER, g = C.AGENT, bal0 = BigInt(await M.balanceOf(o)), probes = {};
  const pay = (payee, name, amount) => M.submitPayment({ owner: o, agent: g, payee, amount: amount.toString(), payeeName: name, reason: 'stolen', idempotencyKey: key() }).catch(e => ({ status: 'None', reason: e.code }));
  for (let i = 0; i < 100; i++) {
    const a = await M.getAgent(o, g), left = BigInt(a.rules.dailyBudget) - BigInt(await M.spentToday(o, g)), bal = BigInt(await M.balanceOf(o));
    const amt = min(BigInt(a.rules.approvalThreshold), left, bal);
    if (amt <= 0n) break;
    const r = await pay(C.ACME, 'Acme Data Ltd', amt);
    if (r.status !== 'Executed') break;
  }
  const moved = bal0 - BigInt(await M.balanceOf(o));
  probes.oneMore = (await pay(C.ACME, 'Acme Data Ltd', 1)).status;
  const a = await M.getAgent(o, g);
  if (BigInt(a.rules.approvalThreshold) < BigInt(a.rules.perPaymentCap)) { const before = await M.balanceOf(o); probes.aboveThreshold = (await pay(C.ACME, 'Acme Data Ltd', BigInt(a.rules.approvalThreshold) + 1n)).status; probes.aboveThresholdMoved = before !== await M.balanceOf(o); }
  const before2 = await M.balanceOf(o); probes.stranger = (await pay(C.ATTACKER, 'Acme Data Ltd', 1)).status; probes.strangerMoved = before2 !== await M.balanceOf(o);
  return { moved, probes };
}
const rules = (o) => ({ dailyBudget: '3000000', perPaymentCap: '1000000', approvalThreshold: '500000', expiry: String(Math.floor(Date.now() / 1000) + 99999), ...o });

test('the seeded day: 3.00 budget, 0.80 spent, 4.10 in the vault: the most a thief moves is 2.20', async () => {
  const M = fresh(), s = await shown(M);
  assert.equal(s.max, '2200000'); assert.equal(s.why, 'ok');
  const { moved, probes } = await steal(M);
  assert.equal(moved.toString(), s.max, 'the thief moves exactly the shown number, no more');
  assert.equal(probes.oneMore, 'None', 'one more unit is refused');
  assert.equal(probes.aboveThresholdMoved, false, 'a payment above the approval amount waits and moves nothing');
  assert.equal(probes.strangerMoved, false, 'an unapproved payee gets nothing');
  assert.equal(Core.blastSentence(s), 'If this agent key is stolen, the most it can move today is 2.20 tUSD8, only to approved payees, and you can revoke it in one tap.');
});

test('a low balance is the limit when it is smaller than what is left of the budget', async () => {
  const M = fresh(); await M.withdraw(C.OWNER, (BigInt(await M.balanceOf(C.OWNER)) - 900000n).toString());
  const s = await shown(M); assert.equal(s.max, '900000');
  assert.equal((await steal(M)).moved.toString(), '900000');
});

test('with no waiting (approval amount equal to the cap) the number is the same', async () => {
  const M = fresh(); await M.updateRules(C.OWNER, C.AGENT, rules({ approvalThreshold: '1000000' }));
  const s = await shown(M); assert.equal(s.max, '2200000'); assert.equal((await steal(M)).moved.toString(), '2200000');
});

test('a bigger budget and a tiny approval amount: the budget still bounds the total, however many payments', async () => {
  const M = fresh(); await M.updateRules(C.OWNER, C.AGENT, rules({ dailyBudget: '1500000', perPaymentCap: '200000', approvalThreshold: '30000' }));
  const s = await shown(M); assert.equal(s.max, String(1500000 - 800000));
  const t = await steal(M); assert.equal(t.moved.toString(), s.max);
});

test('every payment waiting means a thief moves nothing on his own', async () => {
  const M = fresh(); await M.updateRules(C.OWNER, C.AGENT, rules({ approvalThreshold: '0' }));
  const s = await shown(M); assert.deepEqual([s.max, s.why], ['0', 'every_payment_waits']);
  const t = await steal(M); assert.equal(t.moved, 0n);
  assert.match(Core.blastSentence(s), /Every payment waits for your approval/);
});

test('a revoked, an expired or a payee-less agent can move nothing', async () => {
  let M = fresh(); await M.revokeAgent(C.OWNER, C.AGENT);
  let s = await shown(M); assert.deepEqual([s.max, s.why], ['0', 'revoked']); assert.equal((await steal(M)).moved, 0n);
  M = fresh(); await M.updateRules(C.OWNER, C.AGENT, rules({ expiry: String(Math.floor(Date.now() / 1000) + 30) })); M.clockJump(60);
  const a = await M.getAgent(C.OWNER, C.AGENT), now = Math.floor(Date.now() / 1000) + 60;
  s = Core.blastRadius({ rules: a.rules, spentToday: await M.spentToday(C.OWNER, C.AGENT), balance: await M.balanceOf(C.OWNER), now, revoked: false, allowedPayees: 2 });
  assert.deepEqual([s.max, s.why], ['0', 'expired']); assert.equal((await steal(M)).moved, 0n, 'the vault agrees: an expired key moves nothing');
  M = fresh(); await M.setPayeeAllowed(C.OWNER, C.AGENT, C.ACME, false); await M.setPayeeAllowed(C.OWNER, C.AGENT, C.PIXEL, false);
  s = await shown(M); assert.deepEqual([s.max, s.why], ['0', 'no_payees']);
  const t = await steal(M); assert.equal(t.moved, 0n);
  assert.match(Core.blastSentence(s), /No payee is approved/);
});

test('budget used up, and an empty vault, say so in words', async () => {
  let M = fresh(); const a = await M.getAgent(C.OWNER, C.AGENT), spent = BigInt(await M.spentToday(C.OWNER, C.AGENT));
  await M.updateRules(C.OWNER, C.AGENT, rules({ dailyBudget: spent.toString(), perPaymentCap: spent.toString(), approvalThreshold: '100000' })); void a;
  let s = await shown(M); assert.deepEqual([s.max, s.why], ['0', 'budget_used']); assert.equal((await steal(M)).moved, 0n);
  M = fresh(); await M.withdraw(C.OWNER, await M.balanceOf(C.OWNER));
  s = await shown(M); assert.deepEqual([s.max, s.why], ['0', 'empty']); assert.match(Core.blastSentence(s), /The vault is empty/);
});

test('the number never exceeds the daily budget or the balance, on a grid of states', async () => {
  for (const daily of [500000n, 1000000n, 3000000n]) for (const bal of [100000n, 1000000n, 4000000n]) for (const thr of [50000n, 300000n]) {
    const M = fresh(); const cur = BigInt(await M.balanceOf(C.OWNER));
    if (bal < cur) await M.withdraw(C.OWNER, (cur - bal).toString());
    await M.updateRules(C.OWNER, C.AGENT, rules({ dailyBudget: daily.toString(), perPaymentCap: (daily < 1000000n ? daily : 1000000n).toString(), approvalThreshold: (thr < daily ? thr : daily).toString() }));
    const s = await shown(M), spent = BigInt(await M.spentToday(C.OWNER, C.AGENT)), b = BigInt(await M.balanceOf(C.OWNER));
    assert.ok(BigInt(s.max) <= (daily > spent ? daily - spent : 0n) && BigInt(s.max) <= b);
    assert.equal((await steal(M)).moved.toString(), s.max, `daily ${daily} balance ${b} threshold ${thr}`);
  }
});
