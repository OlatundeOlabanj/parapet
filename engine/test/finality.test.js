// T2.3 follow-up (INTERFACES 1.3): legacy type 0 by default, eip1559 as an option, seen and final.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeChain, makeEngine, payInput } from './helpers.js';

const typeOf = (store, key) => store.get('payments', key).attempts[0].type;

test('default is a legacy (type 0) transaction even when the chain reports EIP-1559 fee data', async () => {
  const { provider, wallet } = makeChain();
  const fd = await provider.getFeeData();
  assert.ok(fd.maxFeePerGas > 0n, 'the mock chain does report EIP-1559 fees');
  const { engine, store } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(typeOf(store, input.idempotencyKey), 0);
});

test('txType eip1559 sends type 2, and a stuck one is still replaced at least 12 percent higher', async () => {
  const { provider, wallet } = makeChain();
  provider.censorNext(1);
  const { engine, store } = makeEngine({ provider, wallet, options: { txType: 'eip1559' } });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(typeOf(store, input.idempotencyKey), 2);
  assert.equal(v.attempts.length, 2);
  assert.ok(BigInt(v.attempts[1].maxFeePerGas) * 100n >= BigInt(v.attempts[0].maxFeePerGas) * 112n);
});

test('legacy replacement of a stuck transaction is at least 12 percent higher too', async () => {
  const { provider, wallet } = makeChain();
  provider.censorNext(1);
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.attempts.length, 2);
  assert.ok(BigInt(v.attempts[1].maxFeePerGas) * 100n >= BigInt(v.attempts[0].maxFeePerGas) * 112n);
});

function observe(engine, key, provider, clockSleep) {
  const seen = [];
  return {
    seen,
    sleep: async (ms) => {
      const v = engine.get(key);
      if (v) seen.push(`${v.state}/${v.finality}`);
      await clockSleep(ms);
    },
  };
}

test('final by the finalized tag: state is mined and finality seen until the finalized block catches up', async () => {
  const { provider, wallet } = makeChain({ finalizedLag: 3 });
  const base = makeEngine({ provider, wallet });
  const key = payInput();
  const o = observe(base.engine, key.idempotencyKey, provider, async (ms) => {
    base.clock.t += ms;
    provider.mine();
  });
  base.engine.sleep = o.sleep;
  await base.engine.submit(key);
  const v = await base.engine.waitFor(key.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(v.finality, 'final');
  assert.equal(v.paymentStatus, 'Executed');
  assert.ok(o.seen.includes('mined/seen'), `observed: ${o.seen.join(' ')}`);
  assert.equal(base.engine.finalityInfo().method, 'finalized-tag');
  const mined = provider.mined.get(v.attempts[0].txHash).blockNumber;
  assert.ok(provider.blockNumber - 3 >= mined, 'it waited for the finalized block to pass the mined block');
});

test('no finalized tag support: falls back to N confirmations from config', async () => {
  const { provider, wallet } = makeChain({ finalizedLag: null });
  const { engine } = makeEngine({ provider, wallet, options: { confirmations: 4 } });
  const key = payInput();
  await engine.submit(key);
  const v = await engine.waitFor(key.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(engine.finalityInfo().method, 'confirmations');
  assert.equal(engine.finalityInfo().confirmations, 4);
  const mined = provider.mined.get(v.attempts[0].txHash).blockNumber;
  assert.ok(provider.blockNumber >= mined + 3, 'waited for 4 blocks including the mined one');
});

test('a finalized tag that never advances falls back to confirmations after the timeout, so payments do not hang', async () => {
  const { provider, wallet } = makeChain({ finalizedLag: 1_000_000 }); // finalized stays at block 0
  const { engine } = makeEngine({ provider, wallet, options: { finalityFallbackMs: 20_000, confirmations: 2 } });
  const key = payInput();
  await engine.submit(key);
  const v = await engine.waitFor(key.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(engine.finalityInfo().method, 'confirmations');
});

test('finalityMode confirmations never touches the finalized tag', async () => {
  const { provider, wallet } = makeChain({ finalizedLag: 0 });
  let tagCalls = 0;
  const orig = provider.getBlock.bind(provider);
  provider.getBlock = async (t) => {
    tagCalls += 1;
    return orig(t);
  };
  const { engine } = makeEngine({ provider, wallet, options: { finalityMode: 'confirmations' } });
  const key = payInput();
  await engine.submit(key);
  await engine.waitFor(key.idempotencyKey);
  assert.equal(tagCalls, 0);
  assert.equal(engine.finalityInfo().mode, 'confirmations');
});

test('finalityInfo says plainly that the finalized tag is unconfirmed', () => {
  const { provider, wallet } = makeChain();
  const { engine } = makeEngine({ provider, wallet });
  assert.match(engine.finalityInfo().note, /Unconfirmed/);
});

test('a blocked payment also becomes final before it is reported as confirmed', async () => {
  const { provider, wallet } = makeChain({ finalizedLag: 2 });
  const { engine } = makeEngine({ provider, wallet });
  const key = payInput({ amount: '999999999' }); // above the per payment cap
  await engine.submit(key);
  const v = await engine.waitFor(key.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(v.finality, 'final');
  assert.equal(v.paymentStatus, 'Blocked');
  assert.equal(v.blockReason, 'ExceedsPerPaymentCap');
});

test('the fallback is configurable: a short FINALITY_FALLBACK_MS counts confirmations sooner than the default would', async () => {
  const run = async (fallback) => {
    const { provider, wallet } = makeChain({ finalizedLag: 1_000_000 }); // the finalized tag exists but never reaches us
    const { engine, clock } = makeEngine({ provider, wallet, options: { finalityFallbackMs: fallback, confirmations: 2 } });
    const key = payInput();
    const t0 = clock.t;
    await engine.submit(key);
    const v = await engine.waitFor(key.idempotencyKey);
    assert.equal(v.state, 'confirmed');
    assert.equal(engine.finalityInfo().fallbackAfterMs, fallback);
    return clock.t - t0;
  };
  const quick = await run(4_000);
  const slow = await run(120_000);
  assert.ok(quick < slow, `4 s fallback took ${quick} ms of engine time, 120 s fallback took ${slow} ms`);
  assert.ok(slow >= 120_000, 'with the default the engine really waited for the tag first');
  assert.ok(quick < 30_000);
});

test('fallback 0 never asks for the finalized tag', async () => {
  const { provider, wallet } = makeChain({ finalizedLag: 0 });
  let tagCalls = 0;
  const orig = provider.getBlock.bind(provider);
  provider.getBlock = async (t) => {
    if (t === 'finalized') tagCalls += 1;
    return orig(t);
  };
  const { engine } = makeEngine({ provider, wallet, options: { finalityFallbackMs: 0 } });
  const key = payInput();
  await engine.submit(key);
  assert.equal((await engine.waitFor(key.idempotencyKey)).state, 'confirmed');
  assert.equal(tagCalls, 0);
});
