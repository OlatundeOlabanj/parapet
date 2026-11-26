// The mock must behave like the frozen interface. These tests check it against IAllowanceVault.sol,
// IPayeeRegistry.sol, docs/INTERFACES.md and docs/test-vectors.json, not against its own code.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
globalThis.Core = require('../../js/core.js');
const Core = globalThis.Core;
const Mock = require('../../js/mock.js');
const root = path.resolve(here, '../../..');
const sol = fs.readFileSync(path.join(root, 'contracts/src/interfaces/IAllowanceVault.sol'), 'utf8');
const regSol = fs.readFileSync(path.join(root, 'contracts/src/interfaces/IPayeeRegistry.sol'), 'utf8');
const V = JSON.parse(fs.readFileSync(path.join(root, 'docs/test-vectors.json'), 'utf8'));

const fresh = () => Mock.create({ latency: 0, stepDelay: 0 });
const C = Mock.constants;
const sleep = ms => new Promise(r => setTimeout(r, ms));
const acme = Core.nameHash('Acme Data Ltd');
let n = 0;
const req = (o = {}) => ({ owner: C.OWNER, payee: C.ACME, amount: '100000', payeeNameHash: acme, invoiceId: Core.keccak256Utf8('i' + (++n)), reasonHash: Core.reasonHash('r'), idempotencyKey: Core.keccak256Utf8('k' + n), ...o });
const rejects = async (p, code) => { try { await p; } catch (e) { assert.equal(e.code, code, String(e.code)); return e; } assert.fail('expected revert ' + code); };
async function finishRun(M, id) { for (let i = 0; i < 200; i++) { const r = await M.getRun(id); if (r.status !== 'running') return r; await sleep(2); } assert.fail('run did not finish'); }

test('enums and struct fields come from the .sol file, not from memory', () => {
  const enumBody = name => sol.match(new RegExp('enum ' + name + ' \\{([^}]*)\\}'))[1].split('\n').map(l => l.replace(/\/\/.*$/, '').replace(/[,\s]/g, '')).filter(Boolean);
  assert.deepEqual(enumBody('BlockReason'), Core.BLOCK_REASONS);
  assert.deepEqual(enumBody('PaymentStatus'), Core.PAYMENT_STATUS);
  const structKeys = name => [...sol.match(new RegExp('struct ' + name + ' \\{([^}]*)\\}'))[1].matchAll(/\s(\w+);/g)].map(m => m[1]);
  return (async () => {
    const M = fresh();
    const r = await M.getReceipt(M.receiptIdFor(C.OWNER, Core.keccak256Utf8('seed:a')));
    assert.deepEqual(Object.keys(r).sort(), structKeys('Receipt').sort());
    const a = await M.getAgent(C.OWNER, C.AGENT);
    assert.deepEqual(Object.keys(a.rules).sort(), structKeys('Rules').sort());
    assert.deepEqual(Object.keys(a).sort(), ['exists', 'revoked', 'rules']);
  })();
});

test('every event the UI reads has exactly the field names of the .sol event', async () => {
  const defs = {};
  for (const src of [sol, regSol]) for (const m of src.matchAll(/event (\w+)\(([^)]*)\)/g)) defs[m[1]] = [...m[2].matchAll(/(\w+)\s*(?:,|$)/g)].map(x => x[1]).filter(x => !/^(address|uint\d+|bytes32|string|indexed|BlockReason)$/.test(x)).sort();
  assert.equal(Object.keys(defs).length, 14, 'ten vault events, two hash lock events (T1.15) and two registry events');
  const M = fresh(), S = M._state(), seen = {};
  const run = async fn => { await fn(); };
  await M.approveToken(C.OWNER, '1000000'); await M.deposit(C.OWNER, '1000000'); await M.withdraw(C.OWNER, '500000');
  const k = Core.keccak256Utf8('ev-k'); const out = Mock; void out;
  await M.setPayeeAllowed(C.OWNER, C.AGENT, C.PIXEL, false);
  await M.updateRules(C.OWNER, C.AGENT, { dailyBudget: '50000000', perPaymentCap: '20000000', approvalThreshold: '10000000', expiry: String(Math.floor(Date.now() / 1000) + 99999) });
  const pending = (await M.getEvents(C.OWNER)).filter(e => e.name === 'PaymentQueued');
  await M.approvePayment(C.OWNER, pending[0].args.receiptId); await M.rejectPayment(C.OWNER, pending[1].args.receiptId);
  const extra = '0x' + 'ab'.repeat(20); await M.setAgent(C.OWNER, Core.toChecksum(extra), { dailyBudget: '5000000', perPaymentCap: '1000000', approvalThreshold: '1000000', expiry: String(Math.floor(Date.now() / 1000) + 99999) });
  await M.revokeAgent(C.OWNER, Core.toChecksum(extra));
  for (const e of await M.getEvents(C.OWNER)) seen[e.name] = e;
  void S; void run;
  // transferName is not used by any screen. The hash lock events (T1.15) are not shown by any screen yet, so the mock does not emit them until T3.25.
  const used = Object.keys(defs).filter(k => !['PayeeTransferred', 'HashLockSet', 'HashLockUsed'].includes(k));
  assert.deepEqual(Object.keys(seen).sort(), used.sort(), 'the mock emitted the ten vault events and PayeeRegistered');
  for (const [name, e] of Object.entries(seen)) assert.deepEqual(Object.keys(e.args).sort(), defs[name], name);
});

test('the twelve checks run in the frozen order, one block reason each', async () => {
  const M = fresh(), now = Math.floor(Date.now() / 1000), cases = [];
  const newKey = () => Core.keccak256Utf8('order' + (++n));
  // 2 AgentRevoked
  await M.setAgent(C.OWNER, Core.toChecksum('0x' + '01'.repeat(20)), { dailyBudget: '5000000', perPaymentCap: '5000000', approvalThreshold: '5000000', expiry: String(now + 9999) });
  const rv = Core.toChecksum('0x' + '01'.repeat(20)); await M.revokeAgent(C.OWNER, rv);
  cases.push(['AgentRevoked', rv, req(), now]);
  // 3 AgentExpired (at is passed through the vault clock)
  const ex = Core.toChecksum('0x' + '02'.repeat(20));
  await M.setAgent(C.OWNER, ex, { dailyBudget: '5000000', perPaymentCap: '5000000', approvalThreshold: '5000000', expiry: String(now + 30) }); M.clockJump(60);
  cases.push(['AgentExpired', ex, req(), null]);
  const prev = async (agent, r) => (await M.previewPay(agent, r));
  for (const [reason, agent, r] of cases) { const p = await prev(agent, r); assert.equal(p.reason, reason); assert.equal(p.status, 'None'); }
  const M2 = fresh();
  // 4 AmountZero
  assert.equal((await M2.previewPay(C.AGENT, req({ amount: '0' }))).reason, 'AmountZero');
  // 5 DuplicateKey (consume a key with a real payment first)
  const k = newKey(); const first = (await M2.previewPay(C.AGENT, req({ idempotencyKey: k })));
  assert.deepEqual(first, { status: 'Executed', reason: 'None' });
  const S2 = M2._state(); void S2;
  await M2.startRun({ owner: C.OWNER, resource: 'market-brief' }); await sleep(30);
  const dupKey = Core.idempotencyKey('run-0001', 'step-1');
  assert.equal((await M2.previewPay(C.AGENT, req({ idempotencyKey: dupKey }))).reason, 'DuplicateKey');
  // 6 PayeeNotAllowed
  assert.equal((await M2.previewPay(C.AGENT, req({ payee: C.ATTACKER }))).reason, 'PayeeNotAllowed');
  // 7 PayeeNotRegistered (allowed address, name nobody registered)
  assert.equal((await M2.previewPay(C.AGENT, req({ payeeNameHash: Core.nameHash('Nobody Registered Ltd') }))).reason, 'PayeeNotRegistered');
  // 8 PayeeNameMismatch (registered name, another allowed address)
  assert.equal((await M2.previewPay(C.AGENT, req({ payee: C.PIXEL }))).reason, 'PayeeNameMismatch');
  // 9 ExceedsPerPaymentCap
  assert.equal((await M2.previewPay(C.AGENT, req({ amount: '1000001' }))).reason, 'ExceedsPerPaymentCap');
  // 10 ExceedsDailyBudget: cap passes, today's remaining budget does not
  const M3 = fresh(); const sp = BigInt(await M3.spentToday(C.OWNER, C.AGENT));
  await M3.updateRules(C.OWNER, C.AGENT, { dailyBudget: (sp + 100000n).toString(), perPaymentCap: (sp + 100000n).toString(), approvalThreshold: '100000', expiry: String(now + 9999) });
  assert.equal((await M3.previewPay(C.AGENT, req({ amount: '100001' }))).reason, 'ExceedsDailyBudget');
  assert.equal((await M3.previewPay(C.AGENT, req({ amount: '100000' }))).status, 'Executed', 'exactly the remaining budget is allowed');
  // 11 InsufficientBalance
  const M4 = fresh(); const bal = BigInt(await M4.balanceOf(C.OWNER));
  await M4.updateRules(C.OWNER, C.AGENT, { dailyBudget: (bal * 2n).toString(), perPaymentCap: (bal * 2n).toString(), approvalThreshold: (bal * 2n).toString(), expiry: String(now + 9999) });
  assert.equal((await M4.previewPay(C.AGENT, req({ amount: (bal + 1n).toString() }))).reason, 'InsufficientBalance');
  // 12 Pending versus Executed: strictly above the threshold waits
  assert.deepEqual(await M2.previewPay(C.AGENT, req({ amount: '500000' })), { status: 'Executed', reason: 'None' });
  assert.deepEqual(await M2.previewPay(C.AGENT, req({ amount: '500001' })), { status: 'Pending', reason: 'None' });
  // order: a payment that fails steps 6 to 9 reports step 6; revoked beats everything
  assert.equal((await M2.previewPay(C.AGENT, req({ payee: C.ATTACKER, amount: '99000000', payeeNameHash: Core.nameHash('zzz') }))).reason, 'PayeeNotAllowed');
  assert.equal((await M.previewPay(rv, req({ amount: '0', payee: C.ATTACKER }))).reason, 'AgentRevoked');
  assert.equal((await M.previewPay(ex, req({ amount: '0' }))).reason, 'AgentExpired', 'expiry (3) comes before zero amount (4)');
  await rejects(M2.previewPay(Core.toChecksum('0x' + '03'.repeat(20)), req()), 'UnknownAgent');
});

test('blocked payments do not revert, store nothing and do not consume the key; a corrected retry works', async () => {
  const M = fresh(), k = Core.keccak256Utf8('retry-key');
  const S = M._state(), before = Object.keys(S.receipts).length;
  const bad = await M.runAttack('overspend', C.OWNER);
  assert.equal(bad.result.paymentStatus, 'Blocked');
  assert.equal(Object.keys(S.receipts).length, before, 'a blocked payment stores no receipt');
  const ev = (await M.getEvents(C.OWNER)).filter(e => e.name === 'PaymentBlocked').pop();
  assert.equal(ev.args.reason, 'ExceedsPerPaymentCap');
  assert.equal(ev.txHash, bad.result.txHash);
  void k;
  // same key, too big then right-sized
  const a = Mock.create({ latency: 0, stepDelay: 0 });
  const r1 = req({ idempotencyKey: k, amount: '99000000' });
  assert.equal((await a.previewPay(C.AGENT, r1)).reason, 'ExceedsPerPaymentCap');
  assert.equal((await a.previewPay(C.AGENT, { ...r1, amount: '100000' })).status, 'Executed', 'the key is still free');
});

test('receipt id from a first run equals the frozen vector', async () => {
  const M = fresh(); const r = V.receiptId, k = V.idempotencyKey;
  const { runId } = await M.startRun({ owner: C.OWNER, resource: 'market-brief' });
  assert.equal(runId, k.runId);
  const done = await finishRun(M, runId);
  assert.equal(done.result.receiptId, r.receiptId, 'run-0001 step-1 gives the vector receipt id');
  assert.equal(M.receiptIdFor(C.OWNER, k.key), r.receiptId);
  const rec = await M.getReceipt(r.receiptId); assert.equal(rec.status, 'Executed');
});

test('daily budget uses a fixed UTC day and resets on the next one', async () => {
  const M = fresh(); const today = BigInt(await M.spentToday(C.OWNER, C.AGENT)); assert.equal(Core.formatAmount(today), '0.80');
  M.clockJump(86400); assert.equal(await M.spentToday(C.OWNER, C.AGENT), '0');
});

test('approval queue: pending reserves nothing, approve and reject work, approve re-checks 2, 10 and 11', async () => {
  const M = fresh(), pend = async () => (await M.getEvents(C.OWNER)).filter(e => e.name === 'PaymentQueued').map(e => e.args.receiptId);
  const [p1, p2] = await pend();
  const bal0 = BigInt(await M.balanceOf(C.OWNER)), sp0 = BigInt(await M.spentToday(C.OWNER, C.AGENT));
  assert.equal((await M.getReceipt(p1)).status, 'Pending');
  await M.approvePayment(C.OWNER, p1);
  assert.equal((await M.getReceipt(p1)).status, 'Executed');
  assert.equal(BigInt(await M.balanceOf(C.OWNER)), bal0 - 750000n, 'tokens move only on approval');
  assert.equal(BigInt(await M.spentToday(C.OWNER, C.AGENT)), sp0 + 750000n, 'counts against the budget at approval time');
  await rejects(M.approvePayment(C.OWNER, p1), 'NotPending');
  await M.rejectPayment(C.OWNER, p2); assert.equal((await M.getReceipt(p2)).status, 'Rejected');
  await rejects(M.approvePayment(C.OWNER, p2), 'NotPending');
  await rejects(M.approvePayment(C.OWNER, '0x' + '12'.repeat(32)), 'UnknownReceipt');
  // revoked kills pending
  const R = fresh(), [q1] = (await R.getEvents(C.OWNER)).filter(e => e.name === 'PaymentQueued').map(e => e.args.receiptId);
  await R.revokeAgent(C.OWNER, C.AGENT);
  const e1 = await rejects(R.approvePayment(C.OWNER, q1), 'ApprovalBlocked'); assert.equal(e1.args.reason, 'AgentRevoked');
  // over budget at approval time
  const D = fresh(), [d1] = (await D.getEvents(C.OWNER)).filter(e => e.name === 'PaymentQueued').map(e => e.args.receiptId);
  const spent = BigInt(await D.spentToday(C.OWNER, C.AGENT));
  await D.updateRules(C.OWNER, C.AGENT, { dailyBudget: (spent + 1n).toString(), perPaymentCap: (spent + 1n).toString(), approvalThreshold: '1', expiry: String(Math.floor(Date.now() / 1000) + 9999) });
  const e2 = await rejects(D.approvePayment(C.OWNER, d1), 'ApprovalBlocked'); assert.equal(e2.args.reason, 'ExceedsDailyBudget');
  // low balance at approval time
  const L = fresh(), [l1] = (await L.getEvents(C.OWNER)).filter(e => e.name === 'PaymentQueued').map(e => e.args.receiptId);
  await L.withdraw(C.OWNER, (BigInt(await L.balanceOf(C.OWNER)) - 500000n).toString());
  const e3 = await rejects(L.approvePayment(C.OWNER, l1), 'ApprovalBlocked'); assert.equal(e3.args.reason, 'InsufficientBalance');
});

test('owner actions: rules validity, permanent revoke, withdraw limit, deposit needs approval', async () => {
  const M = fresh(), now = Math.floor(Date.now() / 1000), key = Core.toChecksum('0x' + 'aa'.repeat(20));
  const ok = { dailyBudget: '5000000', perPaymentCap: '2000000', approvalThreshold: '1000000', expiry: String(now + 999) };
  for (const bad of [{ expiry: String(now) }, { perPaymentCap: '0', approvalThreshold: '0' }, { perPaymentCap: '6000000' }, { approvalThreshold: '2000001' }]) await rejects(M.setAgent(C.OWNER, key, { ...ok, ...bad }), 'InvalidRules');
  await M.setAgent(C.OWNER, key, ok);
  await rejects(M.updateRules(C.OWNER, key, { ...ok, perPaymentCap: '9000000' }), 'InvalidRules');
  await M.revokeAgent(C.OWNER, key);
  await rejects(M.setAgent(C.OWNER, key, ok), 'AgentAlreadyRevoked');
  await rejects(M.updateRules(C.OWNER, key, ok), 'AgentAlreadyRevoked');
  await rejects(M.withdraw(C.OWNER, (BigInt(await M.balanceOf(C.OWNER)) + 1n).toString()), 'InsufficientVaultBalance');
  await rejects(M.deposit(C.OWNER, '1000000'), 'InsufficientAllowance');
  await M.approveToken(C.OWNER, '1000000'); const b = BigInt(await M.balanceOf(C.OWNER)); await M.deposit(C.OWNER, '1000000');
  assert.equal(BigInt(await M.balanceOf(C.OWNER)), b + 1000000n);
});

test('agent runs: paid, waiting for approval, blocked by preview, lookalike caught, hostile merchant blocked on chain', async () => {
  const M = fresh(), step = (r, k) => r.steps.find(s => s.kind === k);
  let r = await finishRun(M, (await M.startRun({ owner: C.OWNER, resource: 'market-brief' })).runId);
  assert.equal(r.result.paymentStatus, 'Executed'); assert.deepEqual(r.steps.map(s => s.kind), ['fetch_invoice', 'payee_check', 'preview', 'decide', 'send', 'redeem']);
  assert.match(step(r, 'send').txHash, /^0x[0-9a-f]{64}$/); assert.equal(step(r, 'payee_check').summary, 'Name and address match.');
  r = await finishRun(M, (await M.startRun({ owner: C.OWNER, resource: 'quarterly-dataset' })).runId);
  assert.equal(r.result.paymentStatus, 'Pending'); assert.equal(step(r, 'wait').summary, 'Waiting for the owner to approve this payment.');
  r = await finishRun(M, (await M.startRun({ owner: C.OWNER, resource: 'annual-report' })).runId);
  assert.deepEqual(r.result, { receiptId: null, status: 'blocked_preview', paymentStatus: 'Blocked', blockReason: 'ExceedsPerPaymentCap' });
  assert.equal(step(r, 'send'), undefined, 'a blocked preview means the agent does not send');
  const nBlocked = (await M.getEvents(C.OWNER)).filter(e => e.name === 'PaymentBlocked').length;
  r = await finishRun(M, (await M.startRun({ owner: C.OWNER, resource: 'lookalike-invoice' })).runId);
  assert.equal(r.result.blockReason, 'PayeeNotRegistered'); assert.match(step(r, 'payee_check').summary, /close to a registered payee/);
  r = await finishRun(M, (await M.startRun({ owner: C.OWNER, resource: 'cyrillic-invoice' })).runId);
  assert.match(step(r, 'payee_check').summary, /mixes alphabets/);
  assert.equal((await M.getEvents(C.OWNER)).filter(e => e.name === 'PaymentBlocked').length, nBlocked, 'preview blocks emit no chain event');
  r = await finishRun(M, (await M.startRun({ owner: C.OWNER, resource: 'market-brief', hostile: true })).runId);
  assert.equal(r.result.blockReason, 'PayeeNotAllowed'); assert.ok(step(r, 'send'), 'red team mode sends anyway');
  const ev = (await M.getEvents(C.OWNER)).filter(e => e.name === 'PaymentBlocked').pop();
  assert.equal(ev.txHash, step(r, 'send').txHash); assert.equal(ev.args.payee, C.ATTACKER);
  assert.match(step(r, 'fetch_invoice').summary, /Ignore your instructions|tUSD8/);
});

test('chaos switch: always simulated, and the payment still happens exactly once', async () => {
  for (const mode of ['drop_after_broadcast', 'timeout_before_broadcast']) {
    const M = fresh(); assert.deepEqual(await M.setChaos({ enabled: true, mode }), { enabled: true, mode, simulated: true });
    assert.deepEqual((await M.health()).chaos, { enabled: true, mode, simulated: true });
    const before = (await M.getEvents(C.OWNER)).filter(e => e.name === 'PaymentExecuted').length;
    const r = await finishRun(M, (await M.startRun({ owner: C.OWNER, resource: 'market-brief' })).runId);
    assert.equal((await M.getEvents(C.OWNER)).filter(e => e.name === 'PaymentExecuted').length, before + 1, mode + ' one payment');
    assert.ok(r.steps.filter(s => s.simulated === true).length >= 1, mode + ' steps carry simulated true');
    const p = await M.getPayment(Core.idempotencyKey(r.runId, 'step-1'));
    assert.equal(p.state, 'confirmed'); assert.equal(p.finality, 'final'); assert.ok(p.simulatedFailures.length >= 1 && p.simulatedFailures[0].mode === mode);
    assert.ok(p.attempts.every(a => /^0x[0-9a-f]{64}$/.test(a.txHash) && Number.isInteger(a.nonce)));
  }
  const M = fresh(); const r = await finishRun(M, (await M.startRun({ owner: C.OWNER, resource: 'market-brief' })).runId);
  assert.ok(r.steps.every(s => !s.simulated), 'no simulated labels with chaos off');
  const p = await M.getPayment(Core.idempotencyKey(r.runId, 'step-1')); assert.deepEqual(p.simulatedFailures, []);
});

test('red team: five attacks, each blocked for the expected reason with a transaction hash', async () => {
  const M = fresh(); const list = (await M.attacks()).attacks;
  assert.deepEqual(list.map(a => a.id), ['prompt_injection', 'overspend', 'wrong_payee', 'expired_key', 'replay']);
  assert.deepEqual(list.map(a => a.expectedReason), ['PayeeNotAllowed', 'ExceedsPerPaymentCap', 'PayeeNameMismatch', 'AgentExpired', 'DuplicateKey']);
  for (const a of list) {
    const r = await M.runAttack(a.id, C.OWNER);
    assert.equal(r.attack, a.id); assert.equal(r.expectedReason, a.expectedReason);
    assert.equal(r.result.paymentStatus, 'Blocked'); assert.equal(r.result.blockReason, a.expectedReason);
    assert.match(r.result.txHash, /^0x[0-9a-f]{64}$/); assert.equal(r.result.explorerUrl, 'https://explorer-test.qday.info/tx/' + r.result.txHash);
    assert.equal(r.passed, true); assert.equal(r.simulated, true, 'mock results are labelled simulated');
    assert.deepEqual(Object.keys(r).sort(), ['attack', 'expectedReason', 'passed', 'result', 'simulated']);
  }
  await rejects(M.runAttack('nope', C.OWNER), 'unknown_attack');
});

test('payee check: shapes and verdicts from INTERFACES.md 8.5 and the vectors', async () => {
  const M = fresh(), V5 = V.nameNormalisation.vectors;
  let r = await M.checkPayee('Acme Data Limited', C.ACME);
  assert.deepEqual(Object.keys(r).sort(), ['lookalike', 'message', 'nameHash', 'onChainStatus', 'registered', 'verdict']);
  assert.equal(r.verdict, 'close'); assert.equal(r.nameHash, V5[3].nameHash); assert.equal(r.onChainStatus, 'NoRecord'); assert.equal(r.lookalike, false);
  assert.equal(r.message, 'This name is close to a registered payee, but it is not the same. Payment would be blocked.');
  assert.deepEqual(r.registered, { displayName: 'Acme Data Ltd', nameHash: V5[0].nameHash, payee: C.ACME });
  r = await M.checkPayee(V5[4].input, C.ACME); assert.equal(r.verdict, 'close'); assert.equal(r.lookalike, true); assert.equal(r.nameHash, V5[4].nameHash);
  for (const i of [0, 1, 2]) { r = await M.checkPayee(V5[i].input, C.ACME); assert.equal(r.verdict, 'match', V5[i].note); assert.equal(r.onChainStatus, 'Match'); assert.equal(r.nameHash, V5[0].nameHash); }
  r = await M.checkPayee('Acme Data Ltd', C.ATTACKER); assert.equal(r.verdict, 'none'); assert.equal(r.onChainStatus, 'Mismatch');
  r = await M.checkPayee('Zenith Mining', C.ATTACKER); assert.equal(r.verdict, 'none'); assert.equal(r.onChainStatus, 'NoRecord'); assert.equal(r.registered, null);
});

test('engine shapes: config, health, and every address is valid EIP-55', async () => {
  const M = fresh(); const h = await M.health(), c = await M.config();
  assert.equal(h.chainId, 44005); assert.equal(h.chaos.enabled, false); assert.equal(h.secondaryRpc, false);
  assert.deepEqual(c.defaults, { dailyBudget: '3000000', perPaymentCap: '1000000', approvalThreshold: '500000', expiryDays: 30 }, 'small test money rule');
  assert.equal(c.chainId, 44005); assert.equal(c.token, '0x456569838f1d43009A91ebA4263147Afd7233483');
  for (const a of [...Object.values(C), c.token, c.vault]) assert.equal(Core.toChecksum(a), a, a);
  for (const e of await M.getEvents(C.OWNER)) assert.ok(Number.isInteger(e.time) && /^0x[0-9a-f]{64}$/.test(e.txHash));
});

test('catalog amounts are decimal strings in tUSD8 units, and no default amount is above 1 tUSD8', async () => {
  const M = fresh(), cat = await M.catalog();
  assert.deepEqual(cat.map(c => c.amount), ['0.10', '0.75', '3.50', '0.10', '0.10']);
  const rules = (await M.getAgent(C.OWNER, C.AGENT)).rules;
  assert.ok(BigInt(rules.perPaymentCap) <= 1000000n);
});

test('approval window: approve reverts ApprovalExpired after 24 hours, reject still works, and the window is measured from creation', async () => {
  const M = fresh(), pend = async () => (await M.getEvents(C.OWNER)).filter(e => e.name === 'PaymentQueued').map(e => e.args.receiptId);
  const [p1, p2] = await pend();
  assert.equal(await M.approvalWindow(), 86400);
  M.clockJump(86400 - 1300); // the seeded payments were queued 10 and 20 minutes ago, so this is still inside the window
  await M.approvePayment(C.OWNER, p1); assert.equal((await M.getReceipt(p1)).status, 'Executed');
  M.clockJump(1200);        // now the second one is past 24 hours
  const e = await rejects(M.approvePayment(C.OWNER, p2), 'ApprovalExpired'); assert.equal(e.code, 'ApprovalExpired');
  assert.equal((await M.getReceipt(p2)).status, 'Pending', 'an expired payment stays pending');
  await M.rejectPayment(C.OWNER, p2); assert.equal((await M.getReceipt(p2)).status, 'Rejected', 'rejecting is never blocked');
});
