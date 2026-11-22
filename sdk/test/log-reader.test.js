import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { MockProvider } from 'parapet-sdk/mock';
import { LogReader } from 'parapet-sdk';

const ADDR = '0x1111111111111111111111111111111111111111';
const OTHER = '0x2222222222222222222222222222222222222222';
const T_A = `0x${'aa'.repeat(32)}`;
const T_B = `0x${'bb'.repeat(32)}`;
const OWNER_TOPIC = `0x${'00'.repeat(12)}${'33'.repeat(20)}`;
const hex = (n) => `0x${n.toString(16)}`;
const fast = { attempts: 3, sleep: async () => {}, random: () => 0.5 };
let seq = 0;

/** A chain at `head` with synthetic logs. spec: [block, topic0, extraTopics?, address?] */
function chain(head, spec) {
  const p = new MockProvider();
  p.blockNumber = head;
  const idx = new Map();
  for (const [blockNumber, topic0, extra = [], address = ADDR] of spec) {
    seq += 1;
    const i = idx.get(blockNumber) ?? 0;
    idx.set(blockNumber, i + 1);
    p.logs.push({ address, topics: [topic0, ...extra], data: '0x', index: i, blockNumber, transactionHash: `0x${seq.toString(16).padStart(64, '0')}` });
  }
  return p;
}

/** A fake explorer over the same logs. It lags, caps pages, and can misbehave. */
function explorer(provider, o = {}) {
  const e = { lag: 0, cap: 1000, mode: 'ok', failFromRequest: Infinity, requests: [], fetchCalls: 0, ...o };
  e.fetch = async (url) => {
    e.fetchCalls += 1;
    const u = new URL(url);
    e.requests.push(u);
    if (e.mode === 'reset') throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    if (e.resetFirst && e.fetchCalls <= e.resetFirst) throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' });
    if (e.mode === 'http500' || e.requests.length >= e.failFromRequest) return { ok: false, status: 500, json: async () => ({}) };
    if (e.mode === 'badjson') return { ok: true, status: 200, json: async () => { throw new SyntaxError('bad json'); } };
    if (e.mode === 'error') return { ok: true, status: 200, json: async () => ({ status: '0', message: 'Max rate limit reached', result: null }) };
    const q = u.searchParams;
    const from = Number(q.get('fromBlock'));
    const to = Math.min(Number(q.get('toBlock')), provider.blockNumber - e.lag);
    let rows = provider.logs.filter((l) => l.blockNumber >= from && l.blockNumber <= to && l.address.toLowerCase() === q.get('address').toLowerCase());
    if (e.mode !== 'ignoreFilters') for (let i = 0; i < 4; i += 1) if (q.get(`topic${i}`)) rows = rows.filter((l) => String(l.topics[i]).toLowerCase() === q.get(`topic${i}`).toLowerCase());
    rows = rows.sort((a, b) => a.blockNumber - b.blockNumber || a.index - b.index).slice(0, e.cap);
    const map = (l) => ({ address: l.address, topics: e.mode === 'malformed' ? [] : l.topics, data: l.data, blockNumber: hex(l.blockNumber), logIndex: hex(l.index), transactionHash: l.transactionHash, timeStamp: hex(1_700_000_000 + l.blockNumber) });
    const body = rows.length ? { status: '1', message: 'OK', result: rows.map(map) } : { status: '0', message: 'No logs found', result: [] };
    return { ok: true, status: 200, json: async () => body };
  };
  return e;
}
const reader = (provider, ex, over = {}) => new LogReader({ rpc: provider, explorerUrl: 'https://explorer.test', fetch: ex?.fetch, fillBlocks: 50, retry: fast, ...over });
const ids = (logs) => logs.map((l) => `${l.blockNumber}:${l.index}`);

test('explorer first: the history comes from the explorer, the newest blocks (which the explorer has not indexed yet) come over RPC', async () => {
  const p = chain(10_000, [[100, T_A], [5000, T_A], [9900, T_A], [9960, T_A], [9997, T_A], [9999, T_A]]);
  const ex = explorer(p, { lag: 6 }); // the explorer is 6 blocks behind
  const r = await reader(p, ex).read({ address: ADDR, topics: [T_A], fromBlock: 0 });
  assert.deepEqual(ids(r.logs), ['100:0', '5000:0', '9900:0', '9960:0', '9997:0', '9999:0'], 'complete, including the blocks the explorer lacks');
  assert.equal(r.source, 'explorer+rpc');
  assert.equal(r.fellBack, false);
  assert.equal(r.explorerLogs, 3, 'blocks up to head minus 50 came from the explorer');
  assert.equal(r.rpcLogs, 3);
  assert.ok(p.logRanges.every(([a]) => a >= 9950), `RPC only read the newest window: ${JSON.stringify(p.logRanges)}`);
  assert.ok(p.logRanges.every(([a, b]) => b - a + 1 <= 1000));
  assert.equal(r.head, 10_000);
});

test('a long history takes a few explorer pages, not hundreds of RPC calls, and has no duplicates', async () => {
  const spec = Array.from({ length: 2500 }, (_, i) => [100 + i, T_A]); // one log per block, 2500 blocks
  const p = chain(20_000, spec);
  const ex = explorer(p);
  const r = await reader(p, ex).read({ address: ADDR, topics: [T_A], fromBlock: 0 });
  assert.equal(r.logs.length, 2500);
  assert.equal(new Set(ids(r.logs)).size, 2500, 'no duplicates across pages');
  assert.deepEqual(ids(r.logs).slice(0, 2), ['100:0', '101:0']);
  assert.ok(r.explorerPages >= 3 && r.explorerPages <= 5, `pages: ${r.explorerPages}`);
  assert.equal(p.logRanges.length, 1, 'RPC was asked only for the newest window');
  assert.equal(ex.requests.length, r.explorerPages);
  // over RPC alone this range (0 to 20000) would have needed 21 calls
});

test('a single block with more than a page of logs: the explorer cannot page inside a block, RPC reads just that block', async () => {
  const spec = [...Array.from({ length: 1500 }, () => [500, T_A]), [100, T_A], [900, T_A]];
  const p = chain(10_000, spec);
  const ex = explorer(p);
  const r = await reader(p, ex).read({ address: ADDR, topics: [T_A], fromBlock: 0 });
  assert.equal(r.logs.length, 1502);
  assert.equal(new Set(r.logs.map((l) => `${l.transactionHash}:${l.index}`)).size, 1502);
  assert.ok(p.logRanges.some(([a, b]) => a === 500 && b === 500), 'that one block was read over RPC');
  assert.ok(r.logs.some((l) => l.blockNumber === 900));
});

for (const mode of ['reset', 'http500', 'badjson', 'error', 'malformed']) {
  test(`explorer down (${mode}): falls back to RPC in chunks of at most 1,000 blocks and returns the same logs`, async () => {
    const p = chain(8_000, [[10, T_A], [2500, T_A], [4000, T_A], [7990, T_A]]);
    const ex = explorer(p, { mode });
    const r = await reader(p, ex).read({ address: ADDR, topics: [T_A], fromBlock: 0 });
    assert.deepEqual(ids(r.logs), ['10:0', '2500:0', '4000:0', '7990:0']);
    assert.equal(r.fellBack, true);
    assert.equal(r.source, 'rpc');
    assert.ok(r.explorerError && r.explorerError.length > 0);
    assert.ok(p.logRanges.every(([a, b]) => b - a + 1 <= 1000), 'never more than 1000 blocks per RPC call');
    assert.ok(p.logRanges.length >= 8, 'the whole range was read over RPC');
    if (mode === 'reset' || mode === 'http500') assert.equal(ex.fetchCalls, 3, 'the explorer was tried 3 times with backoff before giving up');
    if (mode === 'badjson' || mode === 'error' || mode === 'malformed') assert.equal(ex.fetchCalls, 1, 'a wrong answer is not a connection problem, so it is not retried');
  });
}

test('a connection reset on the explorer is retried and does NOT cause a fallback', async () => {
  const p = chain(8_000, [[10, T_A], [4000, T_A]]);
  const ex = explorer(p, { resetFirst: 2 });
  const r = await reader(p, ex).read({ address: ADDR, topics: [T_A], fromBlock: 0 });
  assert.equal(r.fellBack, false);
  assert.equal(r.source, 'explorer+rpc');
  assert.equal(ex.fetchCalls, 3, 'two resets, then the page');
  assert.equal(r.logs.length, 2);
});

test('the explorer fails half way: the pages already read are kept and RPC covers the rest, no duplicates', async () => {
  const spec = Array.from({ length: 2500 }, (_, i) => [100 + i, T_A]);
  const p = chain(20_000, spec);
  const ex = explorer(p, { failFromRequest: 2 }); // page 1 works, page 2 onwards is a 500
  const r = await reader(p, ex).read({ address: ADDR, topics: [T_A], fromBlock: 0 });
  assert.equal(r.logs.length, 2500);
  assert.equal(new Set(ids(r.logs)).size, 2500);
  assert.equal(r.fellBack, true);
  assert.equal(r.source, 'explorer+rpc');
  assert.ok(r.explorerLogs >= 1000);
  assert.ok(p.logRanges.every(([a, b]) => b - a + 1 <= 1000));
  assert.ok(p.logRanges[0][0] >= 1000, 'RPC did not re-read what the explorer already gave');
});

test('"No logs found" from the explorer is an empty answer, not an error', async () => {
  const p = chain(8_000, []);
  const ex = explorer(p);
  const r = await reader(p, ex).read({ address: ADDR, topics: [T_A], fromBlock: 0 });
  assert.equal(r.logs.length, 0);
  assert.equal(r.fellBack, false);
});

test('topic0 may be several values (OR): one explorer request set per value, merged and ordered', async () => {
  const p = chain(8_000, [[10, T_A], [20, T_B], [30, T_A], [40, `0x${'cc'.repeat(32)}`]]);
  const ex = explorer(p);
  const r = await reader(p, ex).read({ address: ADDR, topics: [[T_A, T_B]], fromBlock: 0 });
  assert.deepEqual(ids(r.logs), ['10:0', '20:0', '30:0'], 'the third topic is not requested, not returned');
  const asked = new Set(ex.requests.map((u) => u.searchParams.get('topic0')));
  assert.deepEqual([...asked].sort(), [T_A, T_B].sort());
});

test('a second topic is sent with the "and" operator the explorer needs', async () => {
  const p = chain(8_000, [[10, T_A, [OWNER_TOPIC]], [20, T_A, [`0x${'00'.repeat(12)}${'44'.repeat(20)}`]]]);
  const ex = explorer(p);
  const r = await reader(p, ex).read({ address: ADDR, topics: [T_A, OWNER_TOPIC], fromBlock: 0 });
  assert.deepEqual(ids(r.logs), ['10:0']);
  const u = ex.requests[0].searchParams;
  assert.equal(u.get('topic0'), T_A);
  assert.equal(u.get('topic1'), OWNER_TOPIC);
  assert.equal(u.get('topic0_1_opr'), 'and');
  assert.equal(u.get('module'), 'logs');
  assert.equal(u.get('action'), 'getLogs');
  assert.equal(u.get('address'), ADDR);
});

test('an explorer that ignores the filters cannot pollute the result: logs are filtered again here', async () => {
  const p = chain(8_000, [[10, T_A], [20, T_B], [30, T_A, [], OTHER]]);
  const ex = explorer(p, { mode: 'ignoreFilters' });
  const r = await reader(p, ex).read({ address: ADDR, topics: [T_A], fromBlock: 0 });
  assert.deepEqual(ids(r.logs), ['10:0']);
});

test('an OR on a later topic cannot be sent to the explorer, so that read goes over RPC and is still right', async () => {
  const p = chain(8_000, [[10, T_A, [OWNER_TOPIC]], [20, T_A, [`0x${'00'.repeat(12)}${'44'.repeat(20)}`]]]);
  const ex = explorer(p);
  const r = await reader(p, ex).read({ address: ADDR, topics: [T_A, [OWNER_TOPIC, `0x${'00'.repeat(12)}${'44'.repeat(20)}`]], fromBlock: 0 });
  assert.equal(ex.fetchCalls, 0);
  assert.equal(r.source, 'rpc');
  assert.equal(r.logs.length, 2);
});

test('no explorer configured: plain RPC, never more than 1,000 blocks per call', async () => {
  const p = chain(5_000, [[10, T_A], [4990, T_A]]);
  const r = await new LogReader({ rpc: p, retry: fast }).read({ address: ADDR, topics: [T_A], fromBlock: 0 });
  assert.equal(r.logs.length, 2);
  assert.equal(r.source, 'rpc');
  assert.equal(r.fellBack, false);
  assert.equal(p.logRanges.length, 6);
  assert.ok(p.logRanges.every(([a, b]) => b - a + 1 <= 1000));
});

test('a small range inside the newest window never touches the explorer, and from after to is empty', async () => {
  const p = chain(10_000, [[9990, T_A]]);
  const ex = explorer(p);
  const r = await reader(p, ex).read({ address: ADDR, topics: [T_A], fromBlock: 9980 });
  assert.equal(r.logs.length, 1);
  assert.equal(ex.fetchCalls, 0);
  assert.equal((await reader(p, ex).read({ address: ADDR, fromBlock: 20_000 })).logs.length, 0);
  const upto = await reader(p, ex).read({ address: ADDR, topics: [T_A], fromBlock: 0, toBlock: 9985 });
  assert.equal(upto.logs.length, 0, 'an explicit toBlock is respected');
});

test('resets on the RPC side while filling are retried too', async () => {
  const p = chain(10_000, [[9990, T_A], [100, T_A]]);
  const ex = explorer(p);
  p.failNext('getLogs', { times: 2, message: 'read ECONNRESET', code: 'ECONNRESET' });
  const r = await reader(p, ex).read({ address: ADDR, topics: [T_A], fromBlock: 0 });
  assert.equal(r.logs.length, 2);
  p.failNext('getBlockNumber', { times: 2, message: 'socket hang up', code: 'ECONNRESET' });
  assert.equal((await reader(p, ex).read({ address: ADDR, topics: [T_A], fromBlock: 0 })).logs.length, 2);
});

test('through a real HTTP server: the request path and the answer round trip', async () => {
  const p = chain(10_000, [[100, T_A], [5000, T_A], [9999, T_A]]);
  const ex = explorer(p);
  const seenUrls = [];
  const server = http.createServer(async (req, res) => {
    seenUrls.push(req.url);
    const r = await ex.fetch(`http://x${req.url}`);
    res.setHeader('content-type', 'application/json');
    res.end(JSON.stringify(await r.json()));
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  try {
    const rd = new LogReader({ rpc: p, explorerUrl: `http://127.0.0.1:${server.address().port}/`, fillBlocks: 50, retry: fast });
    const r = await rd.read({ address: ADDR, topics: [T_A], fromBlock: 0 });
    assert.equal(r.logs.length, 3);
    assert.match(seenUrls[0], /^\/api\?module=logs&action=getLogs&fromBlock=0&toBlock=9950&address=0x1111/);
    assert.equal(rd.stats.explorerRequests, 1);
  } finally {
    await new Promise((r) => server.close(r));
  }
});
