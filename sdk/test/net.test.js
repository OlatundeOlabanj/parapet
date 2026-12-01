import { test } from 'node:test';
import assert from 'node:assert/strict';
import dns from 'node:dns';
import { applyNetworkFix, isConnectTimeout, withNetworkHint, NETWORK_HINT, retry } from '../src/index.js';

test('applyNetworkFix prefers IPv4 and can be called twice', () => {
  const a = applyNetworkFix();
  const b = applyNetworkFix();
  assert.equal(a.ipv4first, true);
  assert.deepEqual(a, b);
  assert.equal(dns.getDefaultResultOrder(), 'ipv4first');
});

test('a connect timeout gets the plain hint once, other errors are left alone', () => {
  const t = Object.assign(new Error('connect ETIMEDOUT 1.2.3.4:443'), { code: 'ETIMEDOUT' });
  withNetworkHint(t);
  withNetworkHint(t);
  assert.equal(t.parapetHint, NETWORK_HINT);
  assert.equal(t.message.split('NODE_OPTIONS').length - 1, 1, 'hint appears once');
  assert.match(t.message, /--dns-result-order=ipv4first/);
  const r = new Error('execution reverted');
  withNetworkHint(r);
  assert.equal(r.parapetHint, undefined);
  assert.equal(isConnectTimeout(r), false);
});

test('retry prints the hint on the error it finally throws after timeouts', async () => {
  const calls = [];
  await assert.rejects(
    retry(async () => { calls.push(1); throw Object.assign(new Error('fetch failed'), { cause: { code: 'UND_ERR_CONNECT_TIMEOUT' } }); }, { attempts: 2, sleep: async () => {} }),
    (e) => /NODE_OPTIONS/.test(e.message),
  );
  assert.equal(calls.length, 2);
});

test('retry does not add the hint to an error that is not a timeout', async () => {
  await assert.rejects(retry(async () => { throw new Error('bad argument'); }, { attempts: 2, sleep: async () => {} }), (e) => !/NODE_OPTIONS/.test(e.message));
});
