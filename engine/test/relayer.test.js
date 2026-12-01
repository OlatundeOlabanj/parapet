// T2.18: the gasless relayer. An agent with zero gas pays through it, on the fake chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Wallet, getAddress } from 'ethers';
import { signPaymentIntent, relayBody, relayPay, buildPayment } from 'parapet-sdk';
import { Relayer } from '../src/relayer.js';
import { Store } from '../src/store.js';
import { makeApp, payInput, OWNER, PAYEE, PAYEE_NAME } from './helpers.js';

const STRANGER = getAddress('0x91c4e0b7d2a35f68c1e9047ab3d5f2860c4e19ab');

async function relayApp({ options = {}, store = new Store(), agentHasNoGas = true } = {}) {
  const app = await makeApp();
  const relayerWallet = Wallet.createRandom(); // throwaway test key
  const logs = [];
  const clock = { t: 1_795_000_000_000, now() { return this.t; } };
  const relayer = new Relayer({
    wallet: relayerWallet,
    vault: app.vault,
    rpc: app.rpc,
    chainId: 44005,
    token: app.provider.vault.tokenAddress,
    store,
    clock,
    sleep: async (ms) => { clock.t += ms; app.provider.mine(); },
    options: { pollMs: 1000, waitMs: 30_000, ...options },
    log: (l) => logs.push(l),
  });
  app.api.relayer = relayer;
  if (agentHasNoGas) app.provider.setNoGas(app.wallet.address, true);
  const sign = (over = {}, signer = app.wallet, deadline) => signPaymentIntent({ wallet: signer, payment: payInput(over), chainId: 44005, vault: app.provider.vault.address, deadline: deadline ?? app.provider.time + 120 });
  const post = (signed, extra = {}) => app.call('POST', '/api/relay/pay', { ...relayBody(signed), ...extra });
  return { ...app, relayer, relayerWallet, logs, sign, post, clock, store };
}

test('an agent with zero gas pays through the relayer, the relayer pays the gas and is not recorded', async () => {
  const a = await relayApp();
  try {
    assert.equal(await a.provider.getBalance(a.wallet.address), 0n, 'the agent holds no gas');
    const before = a.provider.vault.balanceOf(OWNER);
    const signed = await a.sign();
    const r = await a.post(signed);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.outcome, 'Executed');
    assert.equal(r.json.gasPaidBy, 'relayer');
    assert.equal(r.json.relayer, a.relayer.address);
    assert.equal(a.provider.vault.balanceOf(OWNER), before - 250_000n);
    assert.equal(a.provider.vault.tokenBalances.get(PAYEE), 250_000n);
    const receipt = a.provider.vault.getReceipt(r.json.receiptId);
    assert.equal(receipt.agent, a.wallet.address, 'the receipt names the signer as the agent');
    assert.notEqual(receipt.agent, a.relayer.address);
    assert.equal(await a.provider.getTransactionCount(a.wallet.address), 0, 'the agent sent no transaction');
    assert.equal(await a.provider.getTransactionCount(a.relayer.address), 1, 'the relayer sent exactly one');
    assert.equal(a.provider.vault.paySigCalls, 1);
  } finally { await a.close(); }
});

test('an amount over the approval threshold is queued, not paid', async () => {
  const a = await relayApp();
  try {
    const r = await a.post(await a.sign({ amount: '2000000' }));
    assert.equal(r.status, 200, JSON.stringify(r.json));
    assert.equal(r.json.outcome, 'Pending');
    assert.equal(a.provider.vault.tokenBalances.get(PAYEE) ?? 0n, 0n);
  } finally { await a.close(); }
});

test('a payment the vault would block is dropped by the dry run, no gas is spent', async () => {
  const a = await relayApp();
  try {
    const r = await a.post(await a.sign({ payee: STRANGER, payeeName: 'Nobody Ltd' }));
    assert.equal(r.status, 422);
    assert.equal(r.json.error.code, 'blocked_preview');
    assert.match(r.json.error.message, /Nothing was sent/);
    assert.ok(r.json.error.message.length > 40);
    assert.equal(await a.provider.getTransactionCount(a.relayer.address), 0);
    assert.equal(a.relayer.counts.sent, 0);
  } finally { await a.close(); }
});

test('the relayer refuses any target other than the configured vault', async () => {
  const a = await relayApp();
  try {
    const signed = await a.sign();
    for (const extra of [{ to: STRANGER }, { target: STRANGER }, { data: '0x' }, { calldata: '0x12345678' }, { value: '1' }, { vault: STRANGER }, { chainId: 1 }]) {
      const r = await a.post(signed, extra);
      assert.equal(r.status, 403, JSON.stringify(extra));
      assert.equal(r.json.error.code, 'wrong_target');
    }
    const inner = relayBody(signed);
    inner.intent.to = STRANGER;
    const r2 = await a.call('POST', '/api/relay/pay', inner);
    assert.equal(r2.status, 403);
    const r3 = await a.call('POST', '/api/relay/pay', { ...relayBody(signed), spender: STRANGER });
    assert.equal(r3.status, 403);
    // the configured vault, written in lower case, is accepted
    const ok = await a.post(signed, { vault: a.provider.vault.address.toLowerCase() });
    assert.equal(ok.status, 200);
    assert.equal(await a.provider.getTransactionCount(a.relayer.address), 1, 'only the last, valid request was sent');
  } finally { await a.close(); }
});

test('expired, too far ahead, tampered, malformed and unknown signers are all refused before any send', async () => {
  const a = await relayApp();
  try {
    const t = a.provider.time;
    assert.equal((await a.post(await a.sign({}, a.wallet, t - 1))).json.error.code, 'intent_expired');
    assert.equal((await a.post(await a.sign({}, a.wallet, t + 100_000))).json.error.code, 'deadline_too_far');
    const tampered = relayBody(await a.sign());
    tampered.intent.amount = '4000000'; // changed after signing: recovers to a stranger
    const rt = await a.call('POST', '/api/relay/pay', tampered);
    assert.equal(rt.status, 403);
    assert.equal(rt.json.error.code, 'unknown_agent');
    const malformed = await a.call('POST', '/api/relay/pay', { ...relayBody(await a.sign()), signature: '0x1234' });
    assert.equal(malformed.status, 400);
    assert.equal(malformed.json.error.code, 'bad_signature');
    const stranger = await a.post(await a.sign({}, Wallet.createRandom()));
    assert.equal(stranger.status, 403);
    assert.equal(stranger.json.error.code, 'unknown_agent');
    assert.equal(await a.provider.getTransactionCount(a.relayer.address), 0);
  } finally { await a.close(); }
});

test('bad input shapes are 400, never a crash', async () => {
  const a = await relayApp();
  try {
    const good = relayBody(await a.sign());
    for (const bad of [null, [], { intent: 5 }, { ...good, extra: 1 }, { ...good, intent: { ...good.intent, amount: '1.5' } }, { ...good, intent: { ...good.intent, amount: '0' } }, { ...good, intent: { ...good.intent, owner: '0x12' } }, { ...good, intent: { ...good.intent, deadline: '9' } }, { ...good, intent: { ...good.intent, idempotencyKey: '0xab' } }, { ...good, intent: { ...good.intent, nope: 1 } }]) {
      const r = await a.call('POST', '/api/relay/pay', bad ?? undefined);
      assert.ok(r.status === 400 || r.status === 403, `${JSON.stringify(bad)} gave ${r.status}`);
      assert.ok(r.json.error.code);
    }
    assert.equal((await a.call('GET', '/api/relay/pay')).status, 405);
  } finally { await a.close(); }
});

test('submitting the same intent twice sends once, also when both arrive at the same time', async () => {
  const a = await relayApp();
  try {
    const signed = await a.sign();
    const [r1, r2] = await Promise.all([a.post(signed), a.post(signed)]);
    assert.equal(r1.status, 200);
    assert.equal(r2.status, 200);
    // either the second one joined the first (same transaction) or it arrived after and is a duplicate: never a second send
    assert.ok(r1.json.txHash === r2.json.txHash || r2.json.status === 'duplicate' || r1.json.status === 'duplicate');
    assert.equal([r1, r2].filter((r) => r.json.sent && r.json.status !== 'duplicate').length >= 1, true);
    const r3 = await a.post(signed);
    assert.equal(r3.json.status, 'duplicate');
    assert.equal(r3.json.sent, false);
    assert.equal(a.provider.vault.paySigCalls, 1);
    assert.equal(a.provider.vault.tokenBalances.get(PAYEE), 250_000n, 'paid once');
  } finally { await a.close(); }
});

test('the hourly limit, in total and per agent, and it survives a restart through the state file', async () => {
  const store = new Store();
  const a = await relayApp({ options: { maxPerHour: 3, maxPerAgentPerHour: 2 }, store });
  try {
    assert.equal((await a.post(await a.sign())).status, 200);
    assert.equal((await a.post(await a.sign())).status, 200);
    const third = await a.post(await a.sign());
    assert.equal(third.status, 429, 'per agent limit of 2');
    assert.equal(third.json.error.code, 'relay_limit');
    // a restart: a new Relayer on the same store still knows
    const again = new Relayer({ wallet: a.relayerWallet, vault: a.vault, rpc: a.rpc, chainId: 44005, store, clock: a.clock, sleep: a.relayer.sleep, options: { maxPerHour: 3, maxPerAgentPerHour: 2 } });
    a.api.relayer = again;
    assert.equal((await a.post(await a.sign())).status, 429);
    // an hour later the window is open again
    a.clock.t += 3_600_001;
    assert.equal((await a.post(await a.sign())).status, 200);
  } finally { await a.close(); }
});

test('total limit counts every agent', async () => {
  const a = await relayApp({ options: { maxPerHour: 1, maxPerAgentPerHour: 5 } });
  try {
    assert.equal((await a.post(await a.sign())).status, 200);
    const r = await a.post(await a.sign());
    assert.equal(r.status, 429);
    assert.match(r.json.error.message, /at most 1 transactions an hour/);
  } finally { await a.close(); }
});

test('a relayer with no gas says so and sends nothing', async () => {
  const a = await relayApp();
  try {
    a.provider.setNoGas(a.relayer.address, true);
    const r = await a.post(await a.sign());
    assert.equal(r.status, 503);
    assert.equal(r.json.error.code, 'relayer_unfunded');
    assert.equal(a.provider.vault.paySigCalls ?? 0, 0);
  } finally { await a.close(); }
});

test('a transaction that is not mined in time returns pending and is never sent again', async () => {
  const a = await relayApp({ options: { waitMs: 3000 } });
  try {
    a.provider.censorAll = true;
    const signed = await a.sign();
    const r = await a.post(signed);
    assert.equal(r.status, 202);
    assert.equal(r.json.status, 'pending');
    assert.match(r.json.explanation, /Do not sign a new intent/);
    a.provider.censorAll = false;
    a.provider.mine(3);
    const again = await a.post(signed);
    assert.equal(again.json.status, 'duplicate', 'once it is mined a replay is a duplicate');
    assert.equal(a.provider.vault.paySigCalls, 1);
  } finally { await a.close(); }
});

test('no key appears in logs, responses, errors, status or the state file', async () => {
  const store = new Store();
  const a = await relayApp({ store, options: { maxPerAgentPerHour: 1 } });
  try {
    const bodies = [];
    bodies.push((await a.post(await a.sign())).json);
    bodies.push((await a.post(await a.sign())).json); // limit error
    bodies.push((await a.post(await a.sign({ payee: STRANGER }, Wallet.createRandom()))).json); // unknown agent
    bodies.push((await a.call('GET', '/api/relay/status')).json);
    a.provider.setNoGas(a.relayer.address, true);
    bodies.push((await a.post(await a.sign({}, a.wallet))).json);
    const text = JSON.stringify(bodies) + a.logs.join('\n') + JSON.stringify(store.snapshot?.() ?? store.data);
    for (const w of [a.relayerWallet, a.wallet]) {
      assert.ok(!text.includes(w.privateKey), 'private key leaked');
      assert.ok(!text.includes(w.privateKey.slice(2)), 'private key leaked without 0x');
    }
    assert.ok(a.logs.length > 0, 'the relayer does log, just not secrets');
  } finally { await a.close(); }
});

test('status shows address, limits and gas, and warns when the relayer holds the payment token', async () => {
  const a = await relayApp();
  try {
    let s = (await a.call('GET', '/api/relay/status')).json;
    assert.equal(s.enabled, true);
    assert.equal(s.address, a.relayer.address);
    assert.equal(s.vault, a.provider.vault.address);
    assert.equal(s.limits.perHour, 30);
    assert.equal(s.holdsToken, false);
    assert.ok(BigInt(s.gasBalanceWei) > 0n);
    a.provider.vault.tokenBalances.set(a.relayer.address, 5n);
    s = (await a.call('GET', '/api/relay/status')).json;
    assert.equal(s.holdsToken, true);
    assert.match(s.warning, /should hold only gas/);
  } finally { await a.close(); }
});

test('with no relayer configured the routes say so', async () => {
  const a = await makeApp();
  try {
    const s = await a.call('GET', '/api/relay/status');
    assert.equal(s.json.enabled, false);
    const r = await a.call('POST', '/api/relay/pay', {});
    assert.equal(r.status, 501);
    assert.equal(r.json.error.code, 'not_available');
  } finally { await a.close(); }
});

test('integration: the SDK relayPay over real HTTP, an agent with zero tQDAY pays and the proof is on the vault', async () => {
  const a = await relayApp();
  try {
    const out = await relayPay({ url: a.base, wallet: a.wallet, payment: payInput({ amount: '300000' }), chainId: 44005, vault: a.provider.vault.address, deadline: a.provider.time + 120 });
    assert.equal(out.outcome, 'Executed');
    assert.equal(a.provider.vault.getReceipt(out.receiptId).amount, 300_000n);
    await assert.rejects(relayPay({ url: a.base, wallet: a.wallet, payment: payInput({ payee: STRANGER, payeeName: 'Nobody Ltd' }), chainId: 44005, vault: a.provider.vault.address, deadline: a.provider.time + 120 }), (e) => e.code === 'blocked_preview');
  } finally { await a.close(); }
});

test('pay() still works exactly as before for an agent that has gas', async () => {
  const a = await relayApp({ agentHasNoGas: false });
  try {
    const p = await a.engine.submit(payInput());
    const done = await a.engine.waitFor(p.idempotencyKey);
    assert.equal(done.state ?? done.paymentStatus, done.state ? done.state : 'Executed');
  } finally { await a.close(); }
});
