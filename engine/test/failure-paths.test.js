// Hardening: every failure path of the transaction state machine. See STATE_MACHINE.md for the map from path to test.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Transaction } from 'ethers';
import { MockVault } from 'parapet-sdk/mock';
import { Store } from '../src/store.js';
import { makeChain, makeEngine, payInput, hang, OWNER } from './helpers.js';

const tick = () => new Promise((r) => setImmediate(r));
const errCode = (store, key) => store.get('payments', key).errorCode;
const nonceOf = (raw) => Transaction.from(raw).nonce;

/** Calls `fn(raw, n)` before the n-th (1 based) broadcast reaches the node. fn may throw to refuse it. */
function beforeBroadcast(provider, fn) {
  const orig = provider.broadcastTransaction.bind(provider);
  let n = 0;
  provider.broadcastTransaction = async (raw) => {
    n += 1;
    await fn(raw, n);
    return orig(raw);
  };
  return () => n;
}
function afterBroadcast(provider, fn) {
  const orig = provider.broadcastTransaction.bind(provider);
  let n = 0;
  provider.broadcastTransaction = async (raw) => {
    n += 1;
    const r = await orig(raw);
    await fn(r, n);
    return r;
  };
}
const refuse = (message, code) => Object.assign(new Error(message), { code });

// ------------------------------------------------------------------------------------ before anything is signed

for (const method of ['estimateGas', 'getFeeData', 'getTransactionCount']) {
  test(`RPC timeouts on ${method} before signing are retried, the payment then goes through once`, async () => {
    const { provider, wallet } = makeChain();
    provider.failNext(method, { times: 3, message: 'timeout of 10000ms exceeded', code: 'TIMEOUT' });
    const { engine } = makeEngine({ provider, wallet });
    const input = payInput();
    await engine.submit(input);
    const v = await engine.waitFor(input.idempotencyKey);
    assert.equal(v.paymentStatus, 'Executed');
    assert.equal(v.attempts[0].nonce, 0);
    assert.equal(provider.vault.payCalls, 1);
    assert.equal(provider.broadcastLog.length, 1);
  });

  test(`${method} down for good: the payment fails honestly with nothing sent and no nonce used, and a later retry works`, async () => {
    const { provider, wallet } = makeChain();
    provider.failNext(method, { times: 1000, message: 'fetch failed' });
    const { engine, store } = makeEngine({ provider, wallet });
    const input = payInput();
    await engine.submit(input);
    const v = await engine.waitFor(input.idempotencyKey);
    assert.equal(v.state, 'failed');
    assert.equal(errCode(store, input.idempotencyKey), 'rpc_unreachable');
    assert.equal(provider.broadcastLog.length, 0);
    assert.deepEqual(v.attempts, []);
    provider.failures.length = 0;
    await engine.submit(input);
    const again = await engine.waitFor(input.idempotencyKey);
    assert.equal(again.paymentStatus, 'Executed');
    assert.equal(again.attempts[0].nonce, 0, 'no nonce was lost');
  });
}

test('the node reports no gas price at all: failed no_fee_data, nothing sent', async () => {
  const { provider, wallet } = makeChain({ legacyFees: true });
  provider.getFeeData = async () => ({ gasPrice: 0n, maxFeePerGas: null, maxPriorityFeePerGas: null });
  const { engine, store } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'failed');
  assert.equal(errCode(store, input.idempotencyKey), 'no_fee_data');
  assert.equal(provider.broadcastLog.length, 0);
});

test('BUG FIXED: a signing failure gives the nonce back, so the next payment leaves no hole', async () => {
  const { provider, wallet } = makeChain();
  const sign = wallet.signTransaction.bind(wallet);
  let fail = true;
  wallet.signTransaction = async (tx) => {
    if (fail) {
      fail = false;
      throw new Error('hardware signer unavailable');
    }
    return sign(tx);
  };
  const { engine, store } = makeEngine({ provider, wallet });
  const a = payInput();
  await engine.submit(a);
  const va = await engine.waitFor(a.idempotencyKey);
  assert.equal(va.state, 'failed');
  assert.equal(errCode(store, a.idempotencyKey), 'engine_error');
  assert.match(va.error, /hardware signer unavailable/);
  assert.equal(provider.broadcastLog.length, 0);
  const b = payInput();
  await engine.submit(b);
  const vb = await engine.waitFor(b.idempotencyKey);
  assert.equal(vb.paymentStatus, 'Executed');
  assert.equal(vb.attempts[0].nonce, 0, 'the freed nonce was reused, it would be 1 and stuck behind a hole without the fix');
});

test('an unexpected exception inside the engine fails that payment only, with a plain message, and the process keeps going', async () => {
  const { provider, wallet } = makeChain();
  const { engine, vault, store } = makeEngine({ provider, wallet });
  let unhandled = 0;
  const on = () => (unhandled += 1);
  process.on('unhandledRejection', on);
  const enc = vault.encodePay.bind(vault);
  let boom = true;
  vault.encodePay = (r) => {
    if (boom) {
      boom = false;
      throw new Error('disk exploded');
    }
    return enc(r);
  };
  const a = payInput();
  await engine.submit(a);
  assert.equal((await engine.waitFor(a.idempotencyKey)).state, 'failed');
  assert.equal(errCode(store, a.idempotencyKey), 'engine_error');
  const b = payInput();
  await engine.submit(b);
  assert.equal((await engine.waitFor(b.idempotencyKey)).paymentStatus, 'Executed');
  await tick();
  process.off('unhandledRejection', on);
  assert.equal(unhandled, 0);
});

// ------------------------------------------------------------------------------------ the node refuses the send

test('BUG FIXED: a definitive refusal by the node is reported as rejected_by_node, not "Unexpected error", and frees the nonce', async () => {
  const { provider, wallet } = makeChain();
  provider.failNext('broadcastTransaction', { phase: 'before', message: 'intrinsic gas too low', code: 'INVALID_ARGUMENT' });
  const { engine, store } = makeEngine({ provider, wallet });
  const a = payInput();
  await engine.submit(a);
  const va = await engine.waitFor(a.idempotencyKey);
  assert.equal(va.state, 'failed');
  assert.equal(errCode(store, a.idempotencyKey), 'rejected_by_node');
  assert.match(va.error, /intrinsic gas too low/);
  assert.match(va.error, /Nothing was sent/);
  assert.equal(va.attempts[0].state, 'failed');
  const b = payInput();
  await engine.submit(b);
  const vb = await engine.waitFor(b.idempotencyKey);
  assert.equal(vb.attempts[0].nonce, 0);
  assert.equal(vb.paymentStatus, 'Executed');
  assert.equal(provider.broadcastLog.length, 1);
});

test('BUG FIXED: a refused payment with a later payment already pending: the hole is filled so the later payment is not stranded', async () => {
  const { provider, wallet } = makeChain();
  beforeBroadcast(provider, (raw) => {
    if (nonceOf(raw) === 1 && !provider._refusedOnce) {
      provider._refusedOnce = true;
      throw refuse('exceeds block gas limit', 'INVALID_ARGUMENT');
    }
  });
  const { engine } = makeEngine({ provider, wallet });
  const inputs = [payInput(), payInput(), payInput()];
  await Promise.all(inputs.map((i) => engine.submit(i)));
  await engine.idle();
  const views = inputs.map((i) => engine.get(i.idempotencyKey));
  assert.deepEqual(views.map((v) => v.state), ['confirmed', 'failed', 'confirmed']);
  assert.equal(views[1].attempts[0].nonce, 1);
  assert.equal(views[2].paymentStatus, 'Executed', 'the payment behind the hole still got paid');
  const filler = provider.broadcastLog.find((b) => b.nonce === 1);
  assert.ok(filler, 'a transaction was sent at the empty nonce');
  assert.equal(filler.to, wallet.address, 'a zero value transfer to the agent itself');
  assert.equal(provider.confirmed(wallet.address), 3, 'nonces 0, 1 and 2 are all used, no hole');
  assert.equal(provider.vault.payCalls, 2);
});

test('restart: a hole left by a crash is filled on recover so the transaction above it can mine', async () => {
  const { provider, wallet } = makeChain();
  const store = new Store();
  const first = makeEngine({ provider, wallet, store });
  const a = payInput();
  await first.engine.submit(a);
  await first.engine.waitFor(a.idempotencyKey); // nonce 0 done
  const dying = makeEngine({ provider, wallet, store, sleep: hang });
  await dying.engine.nonces.reserve(); // nonce 1 was reserved by a process that died before signing
  const c = payInput();
  await dying.engine.submit(c);
  await tick();
  await tick();
  assert.equal(store.get('payments', c.idempotencyKey).attempts[0].nonce, 2, 'the live transaction sits above the hole');
  const reborn = makeEngine({ provider, wallet, store: Store.fromSnapshot(store.snapshot()) });
  assert.equal(await reborn.engine.recover(), 1);
  await reborn.engine.idle();
  assert.equal(reborn.engine.get(c.idempotencyKey).paymentStatus, 'Executed');
  assert.ok(provider.broadcastLog.some((b) => b.nonce === 1 && b.to === wallet.address), 'the hole at nonce 1 was filled');
  assert.equal(provider.vault.payCalls, 2);
});

test('a node that wants a bigger replacement bump: the engine raises the fee again from the rejected one until it is accepted', async () => {
  const { provider, wallet } = makeChain({ replacementBumpPercent: 30 });
  provider.censorNext(1);
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.deepEqual(v.attempts.map((a) => a.state), ['replaced', 'failed', 'failed', 'mined']);
  const fees = v.attempts.map((a) => BigInt(a.maxFeePerGas));
  assert.ok(fees[3] * 100n >= fees[0] * 130n, 'the accepted fee is at least 30 percent above the original');
  assert.ok(fees[1] * 100n >= fees[0] * 112n && fees[2] > fees[1], 'every try was at least 12 percent higher than the one before');
  assert.equal(provider.vault.payCalls, 1);
});

test('a node that never accepts the bump: replacement_rejected after four tries, nothing more is sent', async () => {
  const { provider, wallet } = makeChain({ replacementBumpPercent: 1000 });
  provider.censorNext(1);
  const { engine, store } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'failed');
  assert.equal(errCode(store, input.idempotencyKey), 'replacement_rejected');
  assert.equal(v.attempts.filter((a) => a.state === 'failed').length, 4);
  assert.equal(provider.broadcastLog.length, 1, 'only the original ever reached the pool');
});

test('BUG FIXED: a replacement that cannot be paid for does not free the nonce or fail the payment, the original keeps waiting', async () => {
  const { provider, wallet } = makeChain();
  provider.censorNext(1);
  beforeBroadcast(provider, (raw, n) => {
    if (n === 2) throw refuse('insufficient funds for gas * price + value', 'INSUFFICIENT_FUNDS');
  });
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.ok(v.attempts.some((a) => a.state === 'failed'), 'the unaffordable replacement is recorded as failed');
  assert.equal(engine.nonces.reserved.size, 0, 'no nonce is left reserved, and the original kept its own');
  assert.ok(v.attempts.every((a) => a.nonce === 0));
  assert.equal(provider.vault.payCalls, 1);
});

test('a replacement refused by the node (not underpriced) is also survivable', async () => {
  const { provider, wallet } = makeChain();
  provider.censorNext(1);
  beforeBroadcast(provider, (raw, n) => {
    if (n === 2) throw refuse('transaction size exceeds limit', 'INVALID_ARGUMENT');
  });
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(engine.nonces.reserved.size, 0);
});

// ------------------------------------------------------------------------------------ nonce races

test('nonce too low, and it was OUR original that mined while the replacement was on its way: the payment is confirmed, once', async () => {
  const { provider, wallet } = makeChain();
  provider.censorNext(1);
  beforeBroadcast(provider, (raw, n) => {
    if (n === 2) {
      provider.censored.clear();
      provider.mine(); // the original is mined just before the replacement arrives
    }
  });
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(v.attempts[0].state, 'mined');
  assert.equal(v.attempts[1].state, 'replaced');
  assert.equal(provider.vault.payCalls, 1);
  assert.equal(provider.vault.tokenBalances.get('0x3333333333333333333333333333333333333333'), 250000n);
});

test('nonce too low because someone else used it: nonce_conflict, nothing paid, and a resubmit takes the next free nonce', async () => {
  const { provider, wallet } = makeChain();
  let hit = false;
  beforeBroadcast(provider, () => {
    if (!hit) {
      hit = true;
      provider.confirmedNonces.set(wallet.address, 5); // another process spent nonces 0 to 4 in the meantime
    }
  });
  const { engine, store } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'failed');
  assert.equal(errCode(store, input.idempotencyKey), 'nonce_conflict');
  assert.match(v.error, /Submit it again/);
  assert.equal(v.attempts[0].state, 'failed');
  assert.equal(provider.vault.payCalls, 0);
  await engine.submit(input);
  const again = await engine.waitFor(input.idempotencyKey);
  assert.equal(again.paymentStatus, 'Executed');
  assert.equal(again.attempts[0].nonce, 5);
  assert.equal(provider.vault.payCalls, 1);
});

// ------------------------------------------------------------------------------------ waiting for the chain

test('a transaction evicted from the pool is replaced when it goes stale and the payment still goes through', async () => {
  const { provider, wallet } = makeChain();
  afterBroadcast(provider, (r, n) => {
    if (n === 1) provider.dropFromPool(r.hash); // the node forgot it
  });
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.deepEqual(v.attempts.map((a) => a.state), ['replaced', 'mined']);
  assert.equal(v.attempts[0].nonce, v.attempts[1].nonce);
  assert.equal(provider.vault.payCalls, 1);
});

test('stuck for longer than giveUpAfterMs: it gives up with a clear message even though replacements remain', async () => {
  const { provider, wallet } = makeChain();
  provider.censorAll = true;
  const { engine, store } = makeEngine({ provider, wallet, options: { maxReplacements: 100, giveUpAfterMs: 60_000, stuckAfterMs: 20_000 } });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'failed');
  assert.equal(errCode(store, input.idempotencyKey), 'gave_up');
  assert.match(v.error, /not mined in time/);
  assert.ok(v.attempts.length >= 2 && v.attempts.length < 10);
});

test('BUG FIXED: sending keeps failing: rpc_unreachable, the unsent transaction is cancelled with a filler, and a later retry pays once with no hole', async () => {
  const { provider, wallet } = makeChain();
  provider.failNext('broadcastTransaction', { phase: 'before', times: 1000, message: 'socket hang up' });
  const { engine, store } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'failed');
  assert.equal(errCode(store, input.idempotencyKey), 'rpc_unreachable');
  assert.match(v.error, /may or may not have been sent/);
  assert.equal(v.attempts[0].state, 'abandoned');
  assert.equal(provider.broadcastLog.length, 0);
  provider.failures.length = 0;
  await engine.idle(); // the cancel filler is background work
  await engine.submit(input);
  const again = await engine.waitFor(input.idempotencyKey);
  assert.equal(again.paymentStatus, 'Executed');
  assert.equal(provider.vault.payCalls, 1, 'one payment');
  const vaultTxs = provider.broadcastLog.filter((b) => b.to === provider.vault.address);
  assert.equal(vaultTxs.length, 1, 'one transaction to the vault');
  assert.equal(provider.confirmed(wallet.address), provider.broadcastLog.length, 'every nonce used: no hole');
});

/** An engine whose waiting does NOT mine, so a transaction in the pool stays there while the test controls the chain. */
function frozenChain(providerOptions = {}, engineOptions = {}) {
  const { provider, wallet } = makeChain(providerOptions);
  const e = makeEngine({ provider, wallet, options: engineOptions });
  const mining = e.engine.sleep;
  e.engine.sleep = async (ms) => {
    e.clock.t += ms;
  };
  return { provider, wallet, ...e, resumeMining: () => (e.engine.sleep = mining) };
}

test('failing while a signed transaction MAY be in the pool cancels it: the abandoned payment cannot execute later, and a retry pays once', async () => {
  const { provider, wallet, engine, store, resumeMining } = frozenChain();
  provider.failNext('broadcastTransaction', { phase: 'after', times: 1, message: 'connection reset' }); // the node took it
  provider.failNext('getTransaction', { times: 1000, message: 'fetch failed' }); // and we cannot ask whether it did
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'failed');
  assert.equal(errCode(store, input.idempotencyKey), 'rpc_unreachable');
  assert.equal(v.attempts[0].state, 'abandoned');
  const firstHash = v.attempts[0].txHash;
  assert.equal(provider.poolSize(), 1, 'the first transaction really is in the pool');
  provider.failures.length = 0;
  await engine.idle();
  assert.ok(provider.replacedHashes.has(firstHash), 'the cancel replaced it in the pool, so it can never execute');
  resumeMining();
  provider.mine(3);
  assert.equal(provider.vault.payCalls, 0, 'the abandoned payment did not happen');
  assert.equal(provider.confirmed(wallet.address), 1, 'the cancel took nonce 0');
  await engine.submit(input);
  const again = await engine.waitFor(input.idempotencyKey);
  assert.equal(again.paymentStatus, 'Executed');
  assert.equal(again.attempts[0].nonce, 1);
  assert.equal(provider.vault.payCalls, 1);
  assert.equal(provider.confirmed(wallet.address), 2);
});

test('if the cancel itself cannot be sent and the node hides the old transaction from the pending count, the retry outbids it, and the abandoned payment never executes', async () => {
  const { provider, wallet, engine, store, resumeMining } = frozenChain({ replacementBumpPercent: 25 });
  const selfTransfer = (raw) => Transaction.from(raw).to === wallet.address;
  beforeBroadcast(provider, (raw) => {
    if (selfTransfer(raw)) throw refuse('connection reset', 'NETWORK_ERROR'); // the cancel filler cannot get out
  });
  provider.failNext('broadcastTransaction', { phase: 'after', times: 1, message: 'connection reset' });
  provider.failNext('getTransaction', { times: 1000, message: 'fetch failed' });
  const a = payInput();
  await engine.submit(a);
  const va = await engine.waitFor(a.idempotencyKey);
  assert.equal(va.state, 'failed');
  const firstHash = va.attempts[0].txHash;
  provider.failures.length = 0;
  await engine.idle();
  assert.equal(provider.poolSize(), 1, 'the abandoned transaction is still in the pool');
  const realCount = provider.getTransactionCount.bind(provider);
  provider.getTransactionCount = async (addr, tag) => (tag === 'pending' ? provider.confirmed(addr) : realCount(addr, tag)); // a lagging node
  resumeMining();
  const b = payInput();
  await engine.submit(b);
  const v = await engine.waitFor(b.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.ok(v.attempts.some((x) => x.state === 'failed' || x.state === 'replaced'), 'the first try collided with the abandoned transaction');
  assert.ok(provider.replacedHashes.has(firstHash), 'the abandoned transaction was outbid');
  assert.equal(provider.vault.payCalls, 1, 'only the retry executed');
  assert.equal(store.get('payments', b.idempotencyKey).attempts.at(-1).nonce, 0);
});

test('a payment that failed while waiting but whose transaction is live is resumed on resubmit, with a fresh give-up clock', async () => {
  const { provider, wallet } = makeChain();
  provider.censorNext(1);
  const { engine, store, clock } = makeEngine({ provider, wallet, options: { maxReplacements: 0, stuckAfterMs: 5_000 } });
  const input = payInput();
  await engine.submit(input);
  assert.equal((await engine.waitFor(input.idempotencyKey)).state, 'failed'); // stuck, no replacements allowed
  const rec = store.get('payments', input.idempotencyKey);
  assert.equal(rec.attempts[0].state, 'broadcast', 'its transaction is still live in the pool');
  const before = rec.createdAt;
  provider.censored.clear();
  clock.t += 600_000;
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(v.attempts.length, 1);
  assert.ok(store.get('payments', input.idempotencyKey).createdAt > before, 'the give-up clock restarted');
  assert.equal(provider.vault.payCalls, 1);
});

for (const [method, opts] of [['getTransactionReceipt', {}], ['getTransaction', {}], ['getBlockNumber', {}], ['getBlock', { finalizedLag: 2 }]]) {
  test(`transient ${method} timeouts while waiting do not resend and do not lose the payment`, async () => {
    const { provider, wallet } = makeChain(opts);
    const { engine } = makeEngine({ provider, wallet, options: { confirmations: 2 } });
    provider.failNext(method, { times: 4, message: 'request timed out', code: 'TIMEOUT' });
    const input = payInput();
    await engine.submit(input);
    const v = await engine.waitFor(input.idempotencyKey);
    assert.equal(v.state, 'confirmed');
    assert.equal(v.paymentStatus, 'Executed');
    assert.equal(provider.broadcastLog.length, 1, 'sent exactly once');
    assert.equal(provider.vault.payCalls, 1);
  });
}

// ------------------------------------------------------------------------------------ after it is mined

test('mined but reverted: failed tx_reverted, the attempt is shown as mined, no money moved', async () => {
  const { provider, wallet } = makeChain();
  afterBroadcast(provider, () => provider.vault.agents.delete(MockVault.key(OWNER, wallet.address))); // the owner removed the agent in the meantime
  const { engine, store } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'failed');
  assert.equal(errCode(store, input.idempotencyKey), 'tx_reverted');
  assert.equal(v.attempts[0].state, 'mined');
  assert.equal(provider.vault.tokenBalances.size, 0);
  assert.equal(provider.vault.receipts.size, 0);
});

test('mined but the vault emitted no payment event: failed no_payment_event, never reported as paid', async () => {
  const { provider, wallet } = makeChain();
  const orig = provider.getTransactionReceipt.bind(provider);
  provider.getTransactionReceipt = async (h) => {
    const r = await orig(h);
    return r ? { ...r, logs: [] } : r;
  };
  const { engine, store } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'failed');
  assert.equal(errCode(store, input.idempotencyKey), 'no_payment_event');
  assert.equal(v.paymentStatus, null);
});

test('the event and the vault receipt disagree: failed state_mismatch, never papered over', async () => {
  const { provider, wallet } = makeChain();
  const { engine, store } = makeEngine({ provider, wallet });
  const input = payInput();
  const snap = await engine.submit(input);
  const orig = provider.getTransactionReceipt.bind(provider);
  provider.getTransactionReceipt = async (h) => {
    const r = await orig(h);
    if (r && provider.vault.receipts.has(snap.receiptId)) provider.vault.receipts.get(snap.receiptId).status = 3;
    return r;
  };
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'failed');
  assert.equal(errCode(store, input.idempotencyKey), 'state_mismatch');
});

// ------------------------------------------------------------------------------------ restarts in every state

test('restart in state created (died before signing): the new process signs and sends once', async () => {
  const { provider, wallet } = makeChain();
  const store = new Store();
  const first = makeEngine({ provider, wallet, store });
  first.rpc.estimateGas = hang;
  const input = payInput();
  await first.engine.submit(input);
  await tick();
  const rec = store.get('payments', input.idempotencyKey);
  assert.equal(rec.state, 'created');
  assert.equal(rec.attempts.length, 0);
  const second = makeEngine({ provider, wallet, store: Store.fromSnapshot(store.snapshot()) });
  assert.equal(await second.engine.recover(), 1);
  await second.engine.idle();
  assert.equal(second.engine.get(input.idempotencyKey).paymentStatus, 'Executed');
  assert.equal(provider.broadcastLog.length, 1);
  assert.equal(provider.vault.payCalls, 1);
});

test('restart in state signed where the node ALREADY has the transaction: "already known" is treated as sent, one payment', async () => {
  const { provider, wallet } = makeChain();
  const store = new Store();
  const first = makeEngine({ provider, wallet, store });
  first.rpc.broadcast = async (raw) => {
    await provider.broadcastTransaction(raw); // the node took it, then the process died before it could record that
    return hang();
  };
  const input = payInput();
  await first.engine.submit(input);
  await tick();
  assert.equal(store.get('payments', input.idempotencyKey).state, 'signed');
  assert.equal(provider.poolSize(), 1);
  const second = makeEngine({ provider, wallet, store: Store.fromSnapshot(store.snapshot()) });
  await second.engine.recover();
  await second.engine.idle();
  const v = second.engine.get(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(v.attempts.length, 1);
  assert.equal(provider.broadcastLog.length, 1);
  assert.equal(provider.vault.payCalls, 1);
});

test('restart in state replaced (the higher fee transaction is in flight): the new process waits for both and pays once', async () => {
  const { provider, wallet } = makeChain();
  provider.censorNext(1);
  const store = new Store();
  let clockSleep;
  const first = makeEngine({
    provider,
    wallet,
    store,
    sleep: async (ms) => {
      if (store.all('payments')[0]?.state === 'replaced') return hang();
      return clockSleep(ms);
    },
  });
  clockSleep = async (ms) => {
    first.clock.t += ms;
    provider.mine();
  };
  const input = payInput();
  await first.engine.submit(input);
  for (let i = 0; i < 20 && store.get('payments', input.idempotencyKey).state !== 'replaced'; i += 1) await tick();
  const rec = store.get('payments', input.idempotencyKey);
  assert.equal(rec.state, 'replaced');
  assert.deepEqual(rec.attempts.map((a) => a.state), ['replaced', 'broadcast']);
  const second = makeEngine({ provider, wallet, store: Store.fromSnapshot(store.snapshot()) });
  await second.engine.recover();
  await second.engine.idle();
  const v = second.engine.get(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.deepEqual(v.attempts.map((a) => a.state), ['replaced', 'mined']);
  assert.equal(provider.vault.payCalls, 1);
});

for (const [label, setup, expectStatus, expectReason] of [
  ['Executed', () => {}, 'Executed', 'None'],
  ['Blocked', (p, w) => p.vault.setPayeeAllowed(OWNER, w.address, '0x3333333333333333333333333333333333333333', false), 'Blocked', 'PayeeNotAllowed'],
]) {
  test(`BUG FIXED: restart in state mined (died waiting for finality), ${label}: finished from the mined receipt, no second transaction`, async () => {
    const { provider, wallet } = makeChain({ finalizedLag: 50 });
    setup(provider, wallet);
    const store = new Store();
    let advance;
    const first = makeEngine({
      provider,
      wallet,
      store,
      sleep: async (ms) => {
        if (store.all('payments')[0]?.state === 'mined') return hang();
        return advance(ms);
      },
    });
    advance = async (ms) => {
      first.clock.t += ms;
      provider.mine();
    };
    const input = payInput();
    await first.engine.submit(input);
    for (let i = 0; i < 30 && store.get('payments', input.idempotencyKey).state !== 'mined'; i += 1) await tick();
    assert.equal(store.get('payments', input.idempotencyKey).state, 'mined');
    const second = makeEngine({ provider, wallet, store: Store.fromSnapshot(store.snapshot()), options: { finalityMode: 'confirmations', confirmations: 1 } });
    assert.equal(await second.engine.recover(), 1);
    await second.engine.idle();
    const v = second.engine.get(input.idempotencyKey);
    assert.equal(v.state, 'confirmed');
    assert.equal(v.paymentStatus, expectStatus);
    assert.equal(v.blockReason, expectReason);
    assert.equal(v.attempts.length, 1, 'no new attempt');
    assert.equal(provider.broadcastLog.length, 1, 'nothing was sent again');
    assert.equal(provider.vault.payCalls, 1);
  });
}

test('restart in state mined but the receipt is gone (a reorg): the attempt is treated as sent again and the payment completes', async () => {
  const { provider, wallet } = makeChain();
  provider.censorNext(1);
  const store = new Store();
  const first = makeEngine({ provider, wallet, store, sleep: hang });
  const input = payInput();
  await first.engine.submit(input);
  await tick();
  const snap = store.snapshot();
  snap.payments[input.idempotencyKey].attempts[0].state = 'mined'; // the old process had seen a receipt that a reorg then removed
  snap.payments[input.idempotencyKey].state = 'mined';
  provider.censored.clear(); // the transaction is still in the pool and will mine again
  const second = makeEngine({ provider, wallet, store: Store.fromSnapshot(snap) });
  await second.engine.recover();
  await second.engine.idle();
  const v = second.engine.get(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(provider.vault.payCalls, 1);
  assert.equal(provider.broadcastLog.length, 1);
});

test('recover() ignores payments that are already confirmed or failed', async () => {
  const { provider, wallet } = makeChain();
  const { engine, store } = makeEngine({ provider, wallet });
  const ok = payInput();
  const bad = payInput({ owner: '0x9999999999999999999999999999999999999999' }); // not an owner of any agent: fails
  await engine.submit(ok);
  await engine.submit(bad);
  await engine.idle();
  assert.equal(engine.get(ok.idempotencyKey).state, 'confirmed');
  assert.equal(engine.get(bad.idempotencyKey).state, 'failed');
  const again = makeEngine({ provider, wallet, store: Store.fromSnapshot(store.snapshot()) });
  assert.equal(await again.engine.recover(), 0);
  assert.equal(provider.broadcastLog.length, 1);
});
