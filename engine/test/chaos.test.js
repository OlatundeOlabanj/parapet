import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Chaos, CHAOS_MODES } from '../src/chaos.js';
import { makeChain, makeEngine, payInput, PAYEE } from './helpers.js';

test('chaos state always carries simulated: true, on and off', () => {
  const c = new Chaos();
  assert.deepEqual(c.state(), { enabled: false, mode: null, simulated: true });
  assert.deepEqual(c.set({ enabled: true, mode: 'drop_after_broadcast' }), { enabled: true, mode: 'drop_after_broadcast', simulated: true });
  assert.deepEqual(c.set({ enabled: false }), { enabled: false, mode: null, simulated: true });
});

test('bad chaos requests are refused and the error is labelled simulated', () => {
  const c = new Chaos();
  assert.deepEqual(CHAOS_MODES, ['drop_after_broadcast', 'timeout_before_broadcast']);
  assert.throws(() => c.set({ enabled: true, mode: 'explode' }), (e) => e.code === 'invalid_chaos_mode' && e.simulated === true);
  assert.throws(() => c.set({ enabled: 'yes' }), (e) => e.code === 'invalid_request' && e.simulated === true);
  assert.equal(c.enabled, false);
});

for (const mode of CHAOS_MODES) {
  test(`${mode}: the failure is injected, recorded as simulated, and the payment is still made exactly once`, async () => {
    const { provider, wallet } = makeChain();
    const chaos = new Chaos();
    chaos.set({ enabled: true, mode });
    const { engine } = makeEngine({ provider, wallet, chaos });
    const input = payInput();
    await engine.submit(input);
    const v = await engine.waitFor(input.idempotencyKey);
    assert.equal(v.state, 'confirmed');
    assert.equal(v.paymentStatus, 'Executed');
    assert.equal(v.simulatedFailures.length, 1);
    assert.equal(v.simulatedFailures[0].mode, mode);
    assert.equal(v.simulatedFailures[0].simulated, true);
    assert.equal(v.simulated, true);
    assert.equal(provider.vault.payCalls, 1);
    assert.equal(provider.vault.tokenBalances.get(PAYEE), 250000n);
    assert.equal(provider.broadcastLog.length, 1, 'one transaction reached the node');
    assert.equal(v.attempts.length, 1);
  });
}

test('drop_after_broadcast really sent the transaction before pretending the response was lost', async () => {
  const { provider, wallet } = makeChain();
  const chaos = new Chaos();
  chaos.set({ enabled: true, mode: 'drop_after_broadcast' });
  const seen = [];
  const orig = provider.broadcastTransaction.bind(provider);
  provider.broadcastTransaction = async (raw) => {
    const r = await orig(raw);
    seen.push(r.hash);
    return r;
  };
  const { engine } = makeEngine({ provider, wallet, chaos });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.deepEqual(seen, [v.attempts[0].txHash]);
});

test('timeout_before_broadcast sent nothing on the first try', async () => {
  const { provider, wallet } = makeChain();
  const chaos = new Chaos();
  chaos.set({ enabled: true, mode: 'timeout_before_broadcast' });
  let sendsBeforeSecondLookup = 0;
  const orig = provider.broadcastTransaction.bind(provider);
  provider.broadcastTransaction = async (raw) => {
    sendsBeforeSecondLookup += 1;
    return orig(raw);
  };
  const { engine } = makeEngine({ provider, wallet, chaos });
  const input = payInput();
  await engine.submit(input);
  await engine.waitFor(input.idempotencyKey);
  assert.equal(sendsBeforeSecondLookup, 1, 'the simulated timeout skipped the first send, the retry made the only real one');
});

test('with chaos off there are no simulated failures and no simulated flag', async () => {
  const { provider, wallet } = makeChain();
  const { engine } = makeEngine({ provider, wallet, chaos: new Chaos() });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.deepEqual(v.simulatedFailures, []);
  assert.equal(v.simulated, undefined);
});

test('chaos on for many concurrent payments: every one is paid exactly once', async () => {
  for (const mode of CHAOS_MODES) {
    const { provider, wallet } = makeChain();
    const chaos = new Chaos();
    chaos.set({ enabled: true, mode });
    const { engine } = makeEngine({ provider, wallet, chaos });
    const inputs = Array.from({ length: 6 }, () => payInput());
    await Promise.all(inputs.map((i) => engine.submit(i)));
    await engine.idle();
    for (const i of inputs) {
      const v = engine.get(i.idempotencyKey);
      assert.equal(v.paymentStatus, 'Executed');
      assert.equal(v.simulatedFailures.length, 1);
    }
    assert.equal(provider.vault.payCalls, 6);
    assert.equal(provider.vault.tokenBalances.get(PAYEE), 6n * 250000n);
    const nonces = provider.broadcastLog.map((b) => b.nonce);
    assert.equal(new Set(nonces).size, 6);
  }
});
