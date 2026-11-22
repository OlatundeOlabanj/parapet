import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { JsonRpcProvider } from 'ethers';
import { retry, retryingProvider, isTransientError, DEFAULT_RETRY } from 'parapet-sdk';

const reset = () => Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
const noSleep = { sleep: async () => {}, random: () => 0.5 };

test('connection problems are transient, reverts and bad requests are not', () => {
  for (const e of [reset(), Object.assign(new Error('x'), { code: 'ETIMEDOUT' }), Object.assign(new Error('x'), { code: 'NETWORK_ERROR' }), Object.assign(new Error('x'), { code: 'SERVER_ERROR' }), new Error('socket hang up'), new Error('fetch failed'), new Error('HTTP 502 Bad Gateway'), new Error('503 Service Unavailable'), new Error('429 too many requests'), Object.assign(new Error('boom'), { cause: { code: 'ECONNRESET' } }), Object.assign(new Error('x'), { simulated: true })]) {
    assert.equal(isTransientError(e), true, e.message);
  }
  for (const e of [null, undefined, Object.assign(new Error('execution reverted: UnknownAgent'), { code: 'CALL_EXCEPTION' }), new Error('execution reverted'), Object.assign(new Error('invalid argument'), { code: 'INVALID_ARGUMENT' }), new Error('nonce too low'), new Error('insufficient funds')]) {
    assert.equal(isTransientError(e), false, String(e?.message));
  }
});

test('retries a reset, then succeeds: the bounded count and the backoff are exactly as documented', async () => {
  let calls = 0;
  const delays = [];
  const r = await retry(async () => {
    calls += 1;
    if (calls < 3) throw reset();
    return 'ok';
  }, { sleep: async (ms) => delays.push(ms), random: () => 0.5 }); // random 0.5 means no jitter
  assert.equal(r, 'ok');
  assert.equal(calls, 3);
  assert.deepEqual(delays, [250, 500], 'exponential: 250 ms, then 500 ms');
  assert.deepEqual(DEFAULT_RETRY, { attempts: 4, baseMs: 250, factor: 2, maxMs: 4000, jitter: 0.2 });
});

test('bounded: after the last attempt the last error is thrown, never an endless loop', async () => {
  let calls = 0;
  await assert.rejects(() => retry(async () => { calls += 1; throw reset(); }, { ...noSleep, attempts: 4 }), /ECONNRESET/);
  assert.equal(calls, 4);
  calls = 0;
  await assert.rejects(() => retry(async () => { calls += 1; throw reset(); }, { ...noSleep, attempts: 1 }), /ECONNRESET/);
  assert.equal(calls, 1, 'attempts 1 means no retry');
});

test('the delay is capped and jittered inside the stated band', async () => {
  const delays = [];
  await assert.rejects(() => retry(async () => { throw reset(); }, { attempts: 8, baseMs: 1000, maxMs: 3000, jitter: 0.2, sleep: async (ms) => delays.push(ms), random: () => 1 })); // top of the jitter band
  assert.ok(delays.every((d) => d <= 3600), `${delays}`);
  assert.equal(delays[0], 1200);
  assert.equal(delays.at(-1), 3600, 'capped at maxMs plus 20 percent');
  const low = [];
  await assert.rejects(() => retry(async () => { throw reset(); }, { attempts: 3, baseMs: 1000, jitter: 0.2, sleep: async (ms) => low.push(ms), random: () => 0 }));
  assert.deepEqual(low, [800, 1600]);
});

test('a revert or a bad argument is not retried at all', async () => {
  let calls = 0;
  await assert.rejects(() => retry(async () => { calls += 1; throw Object.assign(new Error('execution reverted'), { code: 'CALL_EXCEPTION' }); }, noSleep), /reverted/);
  assert.equal(calls, 1);
});

test('onRetry is told about each retry, so callers can count them', async () => {
  const seen = [];
  let n = 0;
  await retry(async () => { if (++n < 3) throw reset(); }, { ...noSleep, onRetry: (i) => seen.push([i.attempt, i.delayMs]) });
  assert.deepEqual(seen, [[1, 250], [2, 500]]);
});

test('retryingProvider retries reads and NEVER retries a send', async () => {
  const log = [];
  let resets = 2;
  const provider = {
    async getBlockNumber() { log.push('getBlockNumber'); if (resets-- > 0) throw reset(); return 42; },
    async broadcastTransaction(raw) { log.push(`broadcast ${raw}`); throw reset(); },
    async sendTransaction() { log.push('sendTransaction'); throw reset(); },
    name: 'fake',
  };
  const p = retryingProvider(provider, noSleep);
  assert.equal(await p.getBlockNumber(), 42);
  assert.equal(log.filter((l) => l === 'getBlockNumber').length, 3, 'two resets, then success');
  await assert.rejects(() => p.broadcastTransaction('0xaa'), /ECONNRESET/);
  await assert.rejects(() => p.sendTransaction({}), /ECONNRESET/);
  assert.equal(log.filter((l) => l.startsWith('broadcast')).length, 1, 'one broadcast, not retried');
  assert.equal(log.filter((l) => l === 'sendTransaction').length, 1);
  assert.equal(p.name, 'fake');
});

test('against a REAL ethers JsonRpcProvider and a server that resets the connection, the default backoff gets through', async () => {
  // Measured while building this: after a reset, Node's pooled socket stays dead for a moment. Retries after 10 ms and 50 ms
  // did NOT recover, the default 250 ms base did. That is why the default is 250 ms and why this test uses real delays.
  let requests = 0;
  const server = http.createServer((req, res) => {
    requests += 1;
    if (requests <= 2) return req.socket.destroy(); // a hard connection reset, twice
    let body = '';
    req.on('data', (d) => (body += d));
    req.on('end', () => {
      const j = JSON.parse(body);
      res.setHeader('content-type', 'application/json');
      res.end(JSON.stringify({ jsonrpc: '2.0', id: j.id, result: '0x1f4' }));
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const raw = new JsonRpcProvider(`http://127.0.0.1:${server.address().port}`, 44005, { staticNetwork: true, batchMaxCount: 1 });
  try {
    const delays = [];
    const p = retryingProvider(raw, { jitter: 0, sleep: async (ms) => { delays.push(ms); await new Promise((r) => setTimeout(r, ms)); } });
    assert.equal(await p.getBlockNumber(), 500);
    assert.equal(requests, 3, 'two resets reached the server, the third request succeeded');
    assert.deepEqual(delays, [250, 500]);
  } finally {
    raw.destroy();
    await new Promise((r) => server.close(r));
  }
});

test('a real reset surfaces from ethers as an error this module classifies as transient', async () => {
  const server = http.createServer((req) => req.socket.destroy());
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const raw = new JsonRpcProvider(`http://127.0.0.1:${server.address().port}`, 44005, { staticNetwork: true, batchMaxCount: 1 });
  try {
    await assert.rejects(() => raw.getBlockNumber(), (e) => isTransientError(e) && e.code === 'ECONNRESET');
  } finally {
    raw.destroy();
    await new Promise((r) => server.close(r));
  }
});
