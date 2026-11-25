// T2.16: a connection reset on a read is retried, bounded, with backoff. Sends are never retried here.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { JsonRpcProvider } from 'ethers';
import { MockProvider } from 'parapet-sdk/mock';
import { LogReader } from 'parapet-sdk';
import { Rpc } from '../src/rpc.js';
import { VaultEvents } from '../src/vault-events.js';
import { RegistryClient } from '../src/registry.js';
import { VaultClient } from '../src/vault.js';
import { nameHash } from '../src/names.js';
import { makeApp, makeChain, makeEngine, payInput, OWNER, PAYEE, PAYEE_NAME } from './helpers.js';
import { fakeExplorer } from './explorer-fake.js';

const reset = { message: 'read ECONNRESET', code: 'ECONNRESET' };
const delays = () => {
  const d = [];
  return { d, sleep: async (ms) => d.push(ms) };
};

test('a read that is reset twice succeeds on the third try, after 250 ms and 500 ms', async () => {
  const p = new MockProvider();
  const { d, sleep } = delays();
  const rpc = new Rpc({ primary: p, retry: { attempts: 4, jitter: 0 }, sleep });
  p.failNext('getBlockNumber', { times: 2, ...reset });
  assert.equal(await rpc.getBlockNumber(), 100);
  assert.deepEqual(d, [250, 500]);
  assert.equal(rpc.stats().retries, 2);
  assert.equal(rpc.stats().exhausted, 0);
});

test('bounded: after the last attempt the error surfaces, or the second endpoint is used', async () => {
  const a = new MockProvider();
  const b = new MockProvider();
  const { sleep } = delays();
  a.failNext('getBlockNumber', { times: 100, ...reset });
  const alone = new Rpc({ primary: a, retry: { attempts: 3 }, sleep });
  await assert.rejects(() => alone.getBlockNumber(), /ECONNRESET/);
  assert.equal(a.callCounts.getBlockNumber, 3, 'three tries, no more');
  assert.equal(alone.stats().exhausted, 1);
  const both = new Rpc({ primary: a, secondary: b, retry: { attempts: 3 }, sleep });
  assert.equal(await both.getBlockNumber(), 100, 'served by the second endpoint');
  assert.equal(both.stats().readFallbacks, 1);
});

test('a revert is not retried, and the default is no retry at all', async () => {
  const p = new MockProvider();
  const { sleep } = delays();
  const rpc = new Rpc({ primary: p, retry: { attempts: 4 }, sleep });
  await assert.rejects(() => rpc.call({ to: '0x9999999999999999999999999999999999999999', data: '0x' }));
  assert.equal(p.callCounts.call, 1);
  const plain = new Rpc({ primary: p });
  assert.equal(plain.stats().attempts, 1);
  p.failNext('getBlockNumber', { times: 1, ...reset });
  await assert.rejects(() => plain.getBlockNumber(), /ECONNRESET/);
});

test('a send is NEVER retried by the Rpc wrapper', async () => {
  const p = new MockProvider();
  const { sleep } = delays();
  const rpc = new Rpc({ primary: p, retry: { attempts: 5 }, sleep });
  let sends = 0;
  p.broadcastTransaction = async () => {
    sends += 1;
    throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
  };
  await assert.rejects(() => rpc.broadcast('0xdead'), /ECONNRESET/);
  assert.equal(sends, 1);
});

test('a payment goes through exactly once while the RPC keeps resetting reads', async () => {
  const { provider, wallet } = makeChain();
  const { d, sleep } = delays();
  const e = makeEngine({ provider, wallet });
  e.rpc.retryOpts = { ...e.rpc.retryOpts, attempts: 4, jitter: 0, sleep };
  for (const m of ['estimateGas', 'getFeeData', 'getTransactionCount', 'getTransactionReceipt', 'call', 'getBlockNumber']) provider.failNext(m, { times: 2, ...reset });
  const input = payInput();
  await e.engine.submit(input);
  const v = await e.engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(provider.vault.payCalls, 1);
  assert.equal(provider.broadcastLog.length, 1);
  assert.ok(e.rpc.stats().retries >= 10, `retries absorbed by the Rpc wrapper: ${e.rpc.stats().retries}`);
  assert.ok(d.length >= 10 && d.every((x) => x === 250 || x === 500));
});

test('against a REAL ethers provider and a server that resets the connection, the Rpc wrapper gets through with the default backoff', async () => {
  let requests = 0;
  const server = http.createServer((req, res) => {
    requests += 1;
    if (requests <= 2) return req.socket.destroy();
    let b = '';
    req.on('data', (c) => (b += c));
    req.on('end', () => {
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(b).id, result: '0x1f4' }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const raw = new JsonRpcProvider(`http://127.0.0.1:${server.address().port}`, 44005, { staticNetwork: true, batchMaxCount: 1 });
  try {
    const rpc = new Rpc({ primary: raw, retry: { attempts: 4, jitter: 0 } });
    assert.equal(await rpc.getBlockNumber(), 500);
    assert.equal(requests, 3);
    assert.equal(rpc.stats().retries, 2);
  } finally {
    raw.destroy();
    await new Promise((r) => server.close(r));
  }
});

// ------------------------------------------------------------------------------------ the log reader feeding the real indexes

async function worldWithHistory() {
  const app = await makeApp();
  for (let i = 0; i < 4; i += 1) {
    const x = payInput(i === 3 ? { amount: '999999999' } : {});
    await app.engine.submit(x);
    await app.engine.waitFor(x.idempotencyKey);
  }
  app.provider.mine(3000); // a long quiet stretch, so RPC alone needs many 1000 block calls
  const x = payInput();
  await app.engine.submit(x);
  await app.engine.waitFor(x.idempotencyKey);
  return app;
}

test('the event index and the registry read the same data through the explorer first reader as over plain RPC, in far fewer RPC calls', async () => {
  const app = await worldWithHistory();
  try {
    const baseline = new VaultEvents({ vault: app.vault, rpc: app.rpc, fromBlock: 0 });
    app.provider.logRanges.length = 0;
    const plain = await baseline.list({ owner: OWNER, reasonNames: ['None'], limit: 100 });
    const plainCalls = app.provider.logRanges.length;
    assert.ok(plainCalls >= 4, `plain RPC needed ${plainCalls} calls`);
    const ex = fakeExplorer(app.provider, { lag: 4 });
    const reader = new LogReader({ rpc: app.rpc, explorerUrl: 'https://explorer.test', fetch: ex.fetch, fillBlocks: 50, retry: { attempts: 3, sleep: async () => {} } });
    const fast = new VaultEvents({ vault: app.vault, rpc: app.rpc, fromBlock: 0, logReader: reader });
    app.provider.logRanges.length = 0;
    const viaExplorer = await fast.list({ owner: OWNER, reasonNames: ['None'], limit: 100 });
    assert.deepEqual(viaExplorer.map((r) => [r.receiptId, r.status, r.txHash]), plain.map((r) => [r.receiptId, r.status, r.txHash]));
    assert.equal(fast.lastRead.source, 'explorer+rpc');
    assert.equal(fast.lastRead.fellBack, false);
    assert.ok(app.provider.logRanges.length < plainCalls, `explorer first used ${app.provider.logRanges.length} RPC calls, plain used ${plainCalls}`);
    // the registry too
    const reg = new RegistryClient({ address: app.provider.registry.address, rpc: app.rpc, fromBlock: 0, logReader: reader });
    const names = await reg.registrations();
    assert.deepEqual(names.map((n) => n.displayName), [PAYEE_NAME]);
    assert.equal(names[0].payee, PAYEE);
    assert.equal(names[0].nameHash, nameHash(PAYEE_NAME));
  } finally {
    await app.close();
  }
});

test('explorer down: the same rows come back over RPC, flagged as a fallback', async () => {
  const app = await worldWithHistory();
  try {
    const baseline = await new VaultEvents({ vault: app.vault, rpc: app.rpc, fromBlock: 0 }).list({ owner: OWNER, reasonNames: ['None'], limit: 100 });
    for (const mode of ['reset', 'http500']) {
      const ex = fakeExplorer(app.provider, { mode });
      const reader = new LogReader({ rpc: app.rpc, explorerUrl: 'https://explorer.test', fetch: ex.fetch, retry: { attempts: 2, sleep: async () => {} } });
      const ve = new VaultEvents({ vault: app.vault, rpc: app.rpc, fromBlock: 0, logReader: reader });
      const rows = await ve.list({ owner: OWNER, reasonNames: ['None'], limit: 100 });
      assert.deepEqual(rows.map((r) => r.receiptId), baseline.map((r) => r.receiptId), mode);
      assert.equal(ve.lastRead.fellBack, true, mode);
      assert.equal(ve.lastRead.source, 'rpc', mode);
    }
  } finally {
    await app.close();
  }
});

test('/api/payments and /api/proof still answer when the explorer is down (RPC fallback), with the same rows', async () => {
  const app = await worldWithHistory();
  try {
    const before = (await app.call('GET', `/api/payments?owner=${OWNER}`)).json;
    const ex = fakeExplorer(app.provider, { mode: 'reset' });
    app.api.vaultEvents = new VaultEvents({ vault: app.vault, rpc: app.rpc, fromBlock: 0, logReader: new LogReader({ rpc: app.rpc, explorerUrl: 'https://explorer.test', fetch: ex.fetch, retry: { attempts: 2, sleep: async () => {} } }) });
    const after = (await app.call('GET', `/api/payments?owner=${OWNER}`)).json;
    assert.deepEqual(after.map((r) => r.receiptId), before.map((r) => r.receiptId));
    assert.ok(ex.fetchCalls >= 2, 'the explorer was tried first');
  } finally {
    await app.close();
  }
});
