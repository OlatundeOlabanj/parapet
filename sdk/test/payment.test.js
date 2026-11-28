import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { MockProvider } from 'parapet-sdk/mock';
import { buildPayment, previewPay, pay, waitForReceipt, getReceipt, receiptIdOf, nameHash, idempotencyKeyFor, ParapetError } from 'parapet-sdk';

const OWNER = '0x2222222222222222222222222222222222222222';
const MERCHANT = '0x3333333333333333333333333333333333333333';

function world({ threshold = 500_000n } = {}) {
  const chain = new MockProvider();
  const agent = new Wallet(Wallet.createRandom().privateKey, chain);
  chain.registerDirect(MERCHANT, nameHash('Acme Data Ltd'), 'Acme Data Ltd');
  chain.vault.deposit(OWNER, 3_000_000n);
  chain.vault.setAgent(OWNER, agent.address, { dailyBudget: 3_000_000n, perPaymentCap: 1_000_000n, approvalThreshold: threshold, expiry: BigInt(chain.time + 86400) });
  chain.vault.setPayeeAllowed(OWNER, agent.address, MERCHANT, true);
  const base = { provider: chain, vault: chain.vault.address, chainId: Number(chain.chainId) };
  const sleep = async () => chain.mine();
  return { chain, agent, base, sleep };
}
const input = (over = {}) => ({ owner: OWNER, payee: MERCHANT, amount: '250000', payeeName: 'Acme Data Ltd', reason: 'test', ...over });

test('buildPayment checks input, hashes the name and reason, and makes or derives a key', () => {
  const p = buildPayment(input({ runId: 'run-0001', stepName: 'step-1', invoiceId: `0x${'ab'.repeat(32)}` }));
  assert.equal(p.amount, 250000n);
  assert.equal(p.payeeNameHash, nameHash('Acme Data Ltd'));
  assert.equal(p.idempotencyKey, idempotencyKeyFor('run-0001', 'step-1'));
  assert.equal(p.keyGenerated, false);
  assert.equal(buildPayment(input({ payeeName: '  ACME  data LTD ' })).payeeNameHash, p.payeeNameHash, 'the name is normalised before hashing');
  const a = buildPayment(input());
  const b = buildPayment(input());
  assert.equal(a.keyGenerated, true);
  assert.notEqual(a.idempotencyKey, b.idempotencyKey, 'without a key each payment gets its own');
  assert.equal(buildPayment(input({ amount: 7n })).amount, 7n);
});

test('buildPayment errors are ParapetError invalid_request with plain messages', () => {
  const bad = (over, re) => assert.throws(() => buildPayment(input(over)), (e) => e instanceof ParapetError && e.code === 'invalid_request' && re.test(e.message));
  bad({ owner: 'nope' }, /owner/);
  bad({ payee: '0x12' }, /payee/);
  bad({ amount: 250000 }, /amount/);
  bad({ amount: '1.5' }, /amount/);
  bad({ amount: (2n ** 128n).toString() }, /uint128/);
  bad({ payeeName: '' }, /payeeName/);
  bad({ invoiceId: '0x1' }, /invoiceId/);
  bad({ idempotencyKey: 'x' }, /idempotencyKey/);
  bad({ reason: 5 }, /reason/);
  assert.throws(() => buildPayment(null), ParapetError);
});

test('previewPay says allowed, needs approval, or would be blocked, in plain words, and sends nothing', async () => {
  const { chain, agent, base } = world();
  const ok = await previewPay({ ...base, agent: agent.address, payment: buildPayment(input()) });
  assert.deepEqual({ ...ok }, { status: 'Executed', reason: 'None', allowed: true, needsApproval: false, explanation: 'This payment is allowed.' });
  const big = await previewPay({ ...base, agent: agent.address, payment: buildPayment(input({ amount: '800000' })) });
  assert.equal(big.status, 'Pending');
  assert.equal(big.needsApproval, true);
  const blocked = await previewPay({ ...base, agent: agent.address, payment: buildPayment(input({ amount: '1500000' })) });
  assert.equal(blocked.allowed, false);
  assert.equal(blocked.reason, 'ExceedsPerPaymentCap');
  assert.equal(blocked.explanation, 'This is more than the agent may spend in one payment.');
  assert.equal(chain.broadcastLog.length, 0, 'preview sent nothing');
  await assert.rejects(() => previewPay({ ...base, agent: '0x4444444444444444444444444444444444444444', payment: buildPayment(input()) }), (e) => e.code === 'agent_not_set_up');
});

test('pay then waitForReceipt: Executed moves the money once and the outcome comes from the vault event', async () => {
  const { chain, agent, base, sleep } = world();
  const payment = buildPayment(input());
  const sent = await pay({ signer: agent, vault: base.vault, chainId: base.chainId, payment });
  assert.match(sent.txHash, /^0x[0-9a-f]{64}$/);
  assert.equal(sent.receiptId, receiptIdOf(base.chainId, base.vault, payment));
  const r = await waitForReceipt({ ...base, txHash: sent.txHash, payment, sleep });
  assert.equal(r.outcome, 'Executed');
  assert.equal(r.blockReason, 'None');
  assert.equal(r.receiptId, sent.receiptId);
  assert.equal(chain.vault.tokenBalances.get(MERCHANT), 250000n);
  const rec = await getReceipt({ provider: chain, vault: base.vault, receiptId: sent.receiptId });
  assert.equal(rec.status, 'Executed');
  assert.equal(rec.amount, 250000n);
});

test('a blocked payment is a mined, successful transaction with outcome Blocked and a plain reason', async () => {
  const { chain, agent, base, sleep } = world();
  const payment = buildPayment(input({ payeeName: 'Acme Data Limited' }));
  const sent = await pay({ signer: agent, vault: base.vault, chainId: base.chainId, payment });
  const r = await waitForReceipt({ ...base, txHash: sent.txHash, payment, sleep });
  assert.equal(r.outcome, 'Blocked');
  assert.equal(r.blockReason, 'PayeeNotRegistered');
  assert.equal(r.explanation, 'No one has registered this payee name.');
  assert.equal(chain.vault.tokenBalances.size, 0);
});

test('above the approval threshold the outcome is Pending, and the same key again is blocked DuplicateKey', async () => {
  const { agent, base, sleep } = world();
  const payment = buildPayment(input({ amount: '800000', idempotencyKey: `0x${'12'.repeat(32)}` }));
  const first = await pay({ signer: agent, vault: base.vault, chainId: base.chainId, payment });
  assert.equal((await waitForReceipt({ ...base, txHash: first.txHash, payment, sleep })).outcome, 'Pending');
  const again = await pay({ signer: agent, vault: base.vault, chainId: base.chainId, payment });
  const r = await waitForReceipt({ ...base, txHash: again.txHash, payment, sleep });
  assert.equal(r.outcome, 'Blocked');
  assert.equal(r.blockReason, 'DuplicateKey');
});

test('waitForReceipt errors: timeout, reverted (not an agent), no event', async () => {
  const { chain, agent, base } = world();
  const payment = buildPayment(input());
  await assert.rejects(
    () => waitForReceipt({ ...base, txHash: `0x${'00'.repeat(32)}`, payment, timeoutMs: 20, pollMs: 5 }),
    (e) => e.code === 'timeout' && /receipt id/.test(e.message),
  );
  const stranger = new Wallet(Wallet.createRandom().privateKey, chain);
  await assert.rejects(() => pay({ signer: stranger, vault: base.vault, chainId: base.chainId, payment }), Error); // gas estimation fails: the vault reverts for non agents
  void agent;
});

test('state mismatch between event and receipt is reported, never papered over', async () => {
  const { chain, agent, base, sleep } = world();
  const payment = buildPayment(input());
  const sent = await pay({ signer: agent, vault: base.vault, chainId: base.chainId, payment });
  chain.mine();
  chain.vault.receipts.get(sent.receiptId).status = 3; // the receipt now says Rejected while the event said Executed
  await assert.rejects(() => waitForReceipt({ ...base, txHash: sent.txHash, payment, sleep }), (e) => e.code === 'state_mismatch');
});

const fast = { attempts: 4, sleep: async () => {}, random: () => 0.5 };

test('previewPay, getReceipt and waitForReceipt retry a connection reset on their reads', async () => {
  const { chain, agent, base, sleep } = world();
  const payment = buildPayment(input());
  chain.failNext('call', { times: 2, message: 'read ECONNRESET', code: 'ECONNRESET' });
  const prev = await previewPay({ ...base, agent: agent.address, payment, retry: fast });
  assert.equal(prev.allowed, true);
  const sent = await pay({ signer: agent, vault: base.vault, chainId: base.chainId, payment });
  chain.failNext('getTransactionReceipt', { times: 2, message: 'socket hang up', code: 'ECONNRESET' });
  chain.failNext('call', { times: 2, message: 'read ECONNRESET', code: 'ECONNRESET' });
  const r = await waitForReceipt({ ...base, txHash: sent.txHash, payment, sleep, retry: fast });
  assert.equal(r.outcome, 'Executed');
  chain.failNext('call', { times: 1, message: 'fetch failed' });
  assert.equal((await getReceipt({ provider: chain, vault: base.vault, receiptId: sent.receiptId, retry: fast })).status, 'Executed');
});

test('retry: false turns it off, and an exhausted retry throws the last error', async () => {
  const { chain, agent, base } = world();
  const payment = buildPayment(input());
  chain.failNext('call', { times: 1, message: 'read ECONNRESET', code: 'ECONNRESET' });
  await assert.rejects(() => previewPay({ ...base, agent: agent.address, payment, retry: false }), /ECONNRESET/);
  chain.failNext('call', { times: 50, message: 'read ECONNRESET', code: 'ECONNRESET' });
  await assert.rejects(() => previewPay({ ...base, agent: agent.address, payment, retry: fast }), /ECONNRESET/);
});

test('a revert is not retried: agent_not_set_up comes back at once', async () => {
  const { chain, base } = world();
  let calls = 0;
  const orig = chain.call.bind(chain);
  chain.call = async (r) => { calls += 1; return orig(r); };
  await assert.rejects(() => previewPay({ ...base, agent: '0x4444444444444444444444444444444444444444', payment: buildPayment(input()), retry: fast }), (e) => e.code === 'agent_not_set_up');
  assert.equal(calls, 1);
});

test('pay is NOT retried: a reset on the send surfaces, so a second transaction is never made blindly', async () => {
  const { chain, agent, base } = world();
  let sends = 0;
  const orig = chain.broadcastTransaction.bind(chain);
  chain.broadcastTransaction = async (raw) => { sends += 1; const e = Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' }); void raw; throw e; };
  await assert.rejects(() => pay({ signer: agent, vault: base.vault, chainId: base.chainId, payment: buildPayment(input()) }), /ECONNRESET|reset/i);
  assert.equal(sends, 1);
  chain.broadcastTransaction = orig;
});
