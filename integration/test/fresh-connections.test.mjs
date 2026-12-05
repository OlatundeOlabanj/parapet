// A server that answers the first request on a connection and goes silent on any reuse of it,
// which is what a silently dropped idle connection looks like to the client.
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { FetchRequest, JsonRpcProvider } from '../../engine/node_modules/ethers/lib.esm/index.js';
import { useFreshConnections } from '../src/fresh-connections.mjs';

async function deadOnReuse() {
  const used = new WeakSet();
  const server = http.createServer((q, r) => {
    let body = '';
    q.on('data', (d) => { body += d; });
    q.on('end', () => {
      if (used.has(q.socket)) return; // never answers
      used.add(q.socket);
      r.setHeader('content-type', 'application/json');
      r.end(JSON.stringify({ jsonrpc: '2.0', id: JSON.parse(body).id, result: '0x10' }));
    });
  });
  await new Promise((res) => server.listen(0, '127.0.0.1', res));
  return { url: `http://127.0.0.1:${server.address().port}`, close: () => { server.closeAllConnections(); server.close(); } };
}

async function twoCalls(url) {
  const request = new FetchRequest(url);
  request.timeout = 1500; // the real default is 300,000 ms
  const p = new JsonRpcProvider(request, 31337, { staticNetwork: true, batchMaxCount: 1 });
  await p.send('eth_blockNumber', []);
  await new Promise((r) => setTimeout(r, 50));
  try { return await p.send('eth_blockNumber', []); } finally { p.destroy(); }
}

test('a reused connection that went dead stalls the default client, and fresh connections avoid it', async () => {
  const a = await deadOnReuse();
  try { await assert.rejects(twoCalls(a.url), /timeout/i); } finally { a.close(); }
  useFreshConnections(FetchRequest);
  const b = await deadOnReuse();
  try { assert.equal(await twoCalls(b.url), '0x10'); } finally { b.close(); }
});
