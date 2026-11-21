// T2.4: the engine never makes a second payment for one idempotency key.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Interface } from 'ethers';
import { VAULT_ABI } from '../src/abi.js';
import { Rpc } from '../src/rpc.js';
import { Store } from '../src/store.js';
import { makeChain, makeEngine, payInput, hang, OWNER, PAYEE } from './helpers.js';

const iface = new Interface(VAULT_ABI);
function spy(provider) {
  const events = [];
  const call = provider.call.bind(provider);
  provider.call = async (req) => {
    let name = '?';
    try {
      name = iface.parseTransaction({ data: req.data }).name;
    } catch {
      /* not a vault call */
    }
    events.push(`call:${name}`);
    return call(req);
  };
  const b = provider.broadcastTransaction.bind(provider);
  provider.broadcastTransaction = async (raw) => {
    events.push('broadcast');
    return b(raw);
  };
  return events;
}

test('lost response after broadcast: the node got the transaction, the engine saw an error, one payment results', async () => {
  const { provider, wallet } = makeChain();
  provider.failNext('broadcastTransaction', { phase: 'after', message: 'connection reset by peer', code: 'NETWORK_ERROR' });
  const events = spy(provider);
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(provider.vault.payCalls, 1, 'the vault executed pay once');
  assert.equal(provider.vault.tokenBalances.get(PAYEE), 250000n, 'money moved once');
  assert.equal(provider.broadcastLog.length, 1, 'the node saw one transaction');
  assert.equal(events.filter((e) => e === 'broadcast').length, 1, 'the engine did not send again');
  assert.equal(v.attempts.length, 1);
});

test('lost request before broadcast: nothing reached the node, the same signed bytes are sent again, one payment results', async () => {
  const { provider, wallet } = makeChain();
  provider.failNext('broadcastTransaction', { phase: 'before', message: 'timeout of 10000ms exceeded', code: 'TIMEOUT' });
  const events = spy(provider);
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(events.filter((e) => e === 'broadcast').length, 2, 'one failed send and one retry');
  assert.equal(provider.broadcastLog.length, 1, 'only one reached the node');
  assert.equal(v.attempts.length, 1, 'one signed transaction, sent twice');
  assert.equal(provider.vault.payCalls, 1);
});

test('several lost responses in a row still make one payment', async () => {
  const { provider, wallet } = makeChain();
  provider.failNext('broadcastTransaction', { phase: 'before', times: 2, message: 'socket hang up' });
  provider.failNext('getTransaction', { times: 2, message: 'timeout' });
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(provider.vault.payCalls, 1);
  assert.equal(provider.broadcastLog.length, 1);
});

test('the receipt is looked up by receiptIdFor BEFORE the first transaction is sent', async () => {
  const { provider, wallet } = makeChain();
  const events = spy(provider);
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  await engine.waitFor(input.idempotencyKey);
  const firstLookup = events.indexOf('call:getReceipt');
  const firstSend = events.indexOf('broadcast');
  assert.ok(firstLookup >= 0 && firstSend >= 0);
  assert.ok(firstLookup < firstSend, `events: ${events.join(', ')}`);
});

test('a same nonce gas replacement does not need a new receipt lookup', async () => {
  const { provider, wallet } = makeChain();
  provider.censorNext(1);
  const events = spy(provider);
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  await engine.waitFor(input.idempotencyKey);
  const sends = events.reduce((a, e, i) => (e === 'broadcast' ? [...a, i] : a), []);
  assert.equal(sends.length, 2);
  assert.ok(!events.slice(sends[0] + 1, sends[1]).includes('call:getReceipt'));
});

test('a payment that already exists on chain is adopted: no new transaction is built, even with an empty store', async () => {
  const { provider, wallet } = makeChain();
  const a = makeEngine({ provider, wallet });
  const input = payInput();
  await a.engine.submit(input);
  await a.engine.waitFor(input.idempotencyKey);
  assert.equal(provider.broadcastLog.length, 1);
  // a brand new engine process that lost its state submits the same payment again
  const b = makeEngine({ provider, wallet, store: new Store() });
  const snap = await b.engine.submit(input);
  assert.equal(snap.receiptId, a.engine.get(input.idempotencyKey).receiptId);
  const v = await b.engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(v.adopted, true);
  assert.deepEqual(v.attempts, [], 'no transaction of its own');
  assert.equal(provider.broadcastLog.length, 1, 'nothing new was sent');
  assert.equal(provider.vault.payCalls, 1);
  assert.equal(provider.vault.tokenBalances.get(PAYEE), 250000n);
});

test('adopts a Pending receipt and a Rejected receipt the same way', async () => {
  const { provider, wallet } = makeChain();
  const a = makeEngine({ provider, wallet });
  const input = payInput({ amount: '2000000' }); // above the approval threshold
  await a.engine.submit(input);
  const first = await a.engine.waitFor(input.idempotencyKey);
  assert.equal(first.paymentStatus, 'Pending');
  const b = makeEngine({ provider, wallet, store: new Store() });
  await b.engine.submit(input);
  assert.equal((await b.engine.waitFor(input.idempotencyKey)).paymentStatus, 'Pending');
  provider.vault.rejectPayment(OWNER, first.receiptId);
  const c = makeEngine({ provider, wallet, store: new Store() });
  await c.engine.submit(input);
  const v = await c.engine.waitFor(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Rejected');
  assert.equal(v.adopted, true);
  assert.equal(provider.broadcastLog.length, 1);
});

test('the contract is the final guard: two engines race on one key, the second is blocked as DuplicateKey and money moves once', async () => {
  const { provider, wallet } = makeChain();
  const input = payInput();
  const a = makeEngine({ provider, wallet, sleep: hang }); // engine A sends, then its process stalls with the transaction in the pool
  await a.engine.submit(input);
  await new Promise((r) => setImmediate(r));
  assert.equal(provider.poolSize(), 1);
  const b = makeEngine({ provider, wallet, store: new Store() }); // engine B has no idea about A
  await b.engine.submit(input);
  for (let i = 0; i < 20 && b.engine.active.size > 0; i += 1) await new Promise((r) => setImmediate(r));
  await b.engine.idle();
  const vb = b.engine.get(input.idempotencyKey);
  assert.equal(vb.state, 'confirmed');
  assert.equal(vb.paymentStatus, 'Blocked');
  assert.equal(vb.blockReason, 'DuplicateKey');
  assert.equal(provider.vault.tokenBalances.get(PAYEE), 250000n, 'paid exactly once');
  assert.equal([...provider.vault.receipts.values()].length, 1);
});

test('reads fall back to a second endpoint when the first fails, and health says whether one exists', async () => {
  const { provider, wallet } = makeChain();
  const down = new Proxy(provider, {
    get(t, k) {
      if (['getTransactionReceipt', 'call', 'getBlockNumber', 'getTransaction', 'getTransactionCount', 'getFeeData', 'estimateGas'].includes(k)) {
        return async () => {
          throw Object.assign(new Error('fetch failed'), { code: 'NETWORK_ERROR' });
        };
      }
      const v = t[k];
      return typeof v === 'function' ? v.bind(t) : v;
    },
  });
  const rpc = new Rpc({ primary: down, secondary: provider });
  assert.deepEqual(rpc.describe(), { primary: 'configured', secondary: 'configured', readFallbackUsed: 0 });
  assert.equal(new Rpc({ primary: provider }).describe().secondary, 'not configured');
  const { engine } = makeEngine({ provider, wallet });
  engine.rpc = rpc;
  engine.vault.rpc = rpc;
  engine.nonces.rpc = rpc;
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.ok(rpc.fallbacks > 0, 'second endpoint served reads');
});

test('with no second endpoint and a dead RPC the payment fails with an honest message, never a guess', async () => {
  const { provider, wallet } = makeChain();
  provider.failNext('getTransactionReceipt', { times: 1000, message: 'fetch failed' });
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'failed');
  assert.match(v.error, /may or may not have been sent/);
  assert.equal(provider.broadcastLog.length, 1, 'it was sent exactly once and never resent');
});

test('resubmitting a payment that failed while WAITING resumes the same transaction instead of sending another', async () => {
  const { provider, wallet } = makeChain();
  provider.failNext('getTransactionReceipt', { times: 1000, message: 'fetch failed' });
  const { engine, store } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  assert.equal((await engine.waitFor(input.idempotencyKey)).state, 'failed');
  provider.failures.length = 0; // the network is back
  provider.mine(2); // and the transaction that was in the pool got mined meanwhile
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(v.attempts.length, 1, 'the same attempt, resumed');
  assert.equal(store.get('payments', input.idempotencyKey).previous.at(-1).resumed, true);
  assert.equal(provider.vault.payCalls, 1);
  assert.equal(provider.broadcastLog.length, 1);
});

test('resubmitting a payment whose transaction is NOT live looks for it on chain first and adopts it', async () => {
  const { provider, wallet } = makeChain();
  const a = makeEngine({ provider, wallet });
  const input = payInput();
  await a.engine.submit(input);
  await a.engine.waitFor(input.idempotencyKey);
  // a different process, with a failed record that has no live attempt (for example after a node refusal), retries the same payment
  const b = makeEngine({ provider, wallet, store: new Store() });
  b.store.put('payments', input.idempotencyKey, { ...b.engine.newRecord(b.engine.normalizeInput(input)), state: 'failed', error: 'earlier failure' });
  await b.engine.submit(input);
  const v = await b.engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(v.adopted, true);
  assert.equal(provider.vault.payCalls, 1);
  assert.equal(provider.broadcastLog.length, 1);
});

test('a key already used on chain for a DIFFERENT payment is refused, not adopted as if it were this one', async () => {
  const { provider, wallet } = makeChain();
  const a = makeEngine({ provider, wallet });
  const first = payInput();
  await a.engine.submit(first);
  await a.engine.waitFor(first.idempotencyKey);
  const b = makeEngine({ provider, wallet, store: new Store() });
  await b.engine.submit({ ...first, invoiceId: `0x${'ab'.repeat(32)}`, amount: '300000' });
  const v = await b.engine.waitFor(first.idempotencyKey);
  assert.equal(v.state, 'failed');
  assert.match(v.error, /already used on chain for a different payment/);
  assert.equal(provider.broadcastLog.length, 1, 'and nothing new was sent');
});
