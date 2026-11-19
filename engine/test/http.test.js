// T2.8: every endpoint, with the example shape from INTERFACES.md.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { makeApp, payInput, OWNER, PAYEE } from './helpers.js';
import { VaultEvents } from '../src/vault-events.js';
import { BLOCK_MESSAGES } from '../src/abi.js';

const keys = (o) => Object.keys(o).sort();
const HEX32 = /^0x[0-9a-f]{64}$/;

test('GET /api/health has exactly the 1.2 shape and says plainly that there is no second RPC', async () => {
  const app = await makeApp();
  try {
    for (const path of ['/api/health', '/health']) {
      const r = await app.call('GET', path);
      assert.equal(r.status, 200);
      assert.deepEqual(keys(r.json), ['blockNumber', 'chainId', 'chaos', 'rpcEndpoints', 'secondaryRpc', 'status']);
      assert.equal(r.json.status, 'ok');
      assert.equal(r.json.chainId, 44005);
      assert.equal(typeof r.json.blockNumber, 'number');
      assert.deepEqual(r.json.rpcEndpoints, [{ role: 'primary', host: 'mock (simulated)' }]);
      assert.equal(r.json.secondaryRpc, 'not configured');
      assert.deepEqual(r.json.chaos, { enabled: false, mode: null, simulated: true });
    }
  } finally {
    await app.close();
  }
});

test('health reports degraded, not a crash, when the RPC does not answer', async () => {
  const app = await makeApp();
  try {
    app.provider.failNext('getBlockNumber', { times: 1, message: 'fetch failed' });
    const r = await app.call('GET', '/api/health');
    assert.equal(r.status, 200);
    assert.equal(r.json.status, 'degraded');
    assert.equal(r.json.blockNumber, null);
  } finally {
    await app.close();
  }
});

test('GET /api/config has exactly the 1.2 shape, with finality and tx type honest', async () => {
  const app = await makeApp();
  try {
    const r = await app.call('GET', '/api/config');
    assert.equal(r.status, 200);
    assert.deepEqual(keys(r.json), ['chainId', 'defaults', 'explorer', 'registry', 'token', 'vault']);
    assert.equal(r.json.explorer, 'https://explorer-test.qday.info');
    assert.equal(r.json.vault, app.provider.vault.address);
    assert.equal(r.json.defaults.backend, 'mock');
    assert.equal(r.json.defaults.txType, 'legacy');
    assert.equal(r.json.defaults.tokenDecimals, 6);
    assert.match(r.json.defaults.finality.note, /Unconfirmed/);
    assert.ok(!JSON.stringify(r.json).toLowerCase().includes('private'), 'no key material in config');
  } finally {
    await app.close();
  }
});

test('POST /api/payments then GET /api/payments/:key follow the section 8.3 and 8.4 shapes', async () => {
  const app = await makeApp();
  try {
    const input = payInput();
    const post = await app.call('POST', '/api/payments', input);
    assert.equal(post.status, 202);
    assert.deepEqual(keys(post.json), ['idempotencyKey', 'receiptId', 'state']);
    assert.equal(post.json.idempotencyKey, input.idempotencyKey);
    assert.match(post.json.receiptId, HEX32);
    assert.equal(post.json.state, 'created');
    await app.engine.idle();
    const get = await app.call('GET', `/api/payments/${input.idempotencyKey}`);
    assert.equal(get.status, 200);
    assert.deepEqual(keys(get.json), ['attempts', 'blockReason', 'finality', 'idempotencyKey', 'paymentStatus', 'receiptId', 'simulatedFailures', 'state']);
    assert.equal(get.json.state, 'confirmed');
    assert.equal(get.json.paymentStatus, 'Executed');
    assert.equal(get.json.blockReason, 'None');
    assert.equal(get.json.finality, 'final');
    assert.deepEqual(keys(get.json.attempts[0]), ['maxFeePerGas', 'nonce', 'state', 'txHash']);
    assert.deepEqual(get.json.simulatedFailures, []);
    // the same request again returns the same payment and sends nothing new
    const again = await app.call('POST', '/api/payments', input);
    assert.equal(again.status, 202);
    assert.equal(again.json.receiptId, post.json.receiptId);
    assert.equal(app.provider.vault.payCalls, 1);
  } finally {
    await app.close();
  }
});

test('payment errors: unknown key 404, malformed key 400, bad body 400, conflict 409, bad json 400, huge body 413', async () => {
  const app = await makeApp();
  try {
    const input = payInput();
    await app.call('POST', '/api/payments', input);
    await app.engine.idle();
    const a = await app.call('GET', `/api/payments/0x${'ab'.repeat(32)}`);
    assert.equal(a.status, 404);
    assert.deepEqual(a.json, { error: { code: 'not_found', message: 'No payment with this idempotency key.', simulated: false } });
    assert.equal((await app.call('GET', '/api/payments/nope')).status, 400);
    const bad = await app.call('POST', '/api/payments', { ...payInput(), amount: 5 });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, 'invalid_request');
    assert.equal(bad.json.error.simulated, false);
    const conflict = await app.call('POST', '/api/payments', { ...input, amount: '1' });
    assert.equal(conflict.status, 409);
    assert.equal(conflict.json.error.code, 'idempotency_conflict');
    const raw = await fetch(`${app.base}/api/payments`, { method: 'POST', body: '{not json' });
    assert.equal(raw.status, 400);
    assert.equal((await raw.json()).error.code, 'invalid_json');
    const big = await fetch(`${app.base}/api/payments`, { method: 'POST', body: JSON.stringify({ x: 'a'.repeat(70_000) }) }).catch((e) => e);
    if (big instanceof Response) assert.equal(big.status, 413);
  } finally {
    await app.close();
  }
});

test('GET /api/payments?owner= returns rows with the 1.2 fields, plain sentences for blocks, and survives an engine restart', async () => {
  const app = await makeApp();
  try {
    const paid = payInput();
    await app.call('POST', '/api/payments', paid);
    await app.engine.idle();
    app.provider.vault.setPayeeAllowed(OWNER, app.wallet.address, PAYEE, false);
    const blocked = payInput();
    await app.call('POST', '/api/payments', blocked);
    await app.engine.idle();
    const r = await app.call('GET', `/api/payments?owner=${OWNER}`);
    assert.equal(r.status, 200);
    assert.equal(r.json.length, 2);
    for (const row of r.json) {
      assert.deepEqual(keys(row), ['amount', 'createdAt', 'idempotencyKey', 'payee', 'reason', 'reasonHash', 'receiptId', 'status', 'txHash']);
      assert.equal(row.amount, '250000');
      assert.equal(row.payee, PAYEE);
      assert.match(row.reasonHash, HEX32);
      assert.equal(typeof row.createdAt, 'number');
    }
    const byKey = Object.fromEntries(r.json.map((x) => [x.idempotencyKey, x]));
    assert.equal(byKey[paid.idempotencyKey].status, 'Executed');
    assert.equal(byKey[paid.idempotencyKey].reason, null);
    assert.equal(byKey[blocked.idempotencyKey].status, 'Blocked');
    assert.equal(byKey[blocked.idempotencyKey].reason, BLOCK_MESSAGES.PayeeNotAllowed);
    assert.equal(byKey[blocked.idempotencyKey].reason, 'This payee is not on the approved list.');
    assert.ok(r.json[0].createdAt >= r.json[1].createdAt, 'newest first');
    // a different engine with an empty store still sees both, read from chain events
    const fresh = new VaultEvents({ vault: app.vault, rpc: app.rpc, fromBlock: 0 });
    const rows = await fresh.list({ owner: OWNER, reasonNames: ['None', 'AgentRevoked', 'AgentExpired', 'AmountZero', 'DuplicateKey', 'PayeeNotAllowed'] });
    assert.equal(rows.length, 2);
    assert.deepEqual(rows.map((x) => x.status).sort(), ['Blocked', 'Executed']);
    assert.equal((await app.call('GET', '/api/payments')).status, 400);
    assert.equal((await app.call('GET', '/api/payments?owner=zzz')).status, 400);
    const other = await app.call('GET', `/api/payments?owner=0x${'9'.repeat(40)}`);
    assert.deepEqual(other.json, []);
    assert.equal((await app.call('GET', `/api/payments?owner=${OWNER}&limit=1`)).json.length, 1);
  } finally {
    await app.close();
  }
});

test('payments rows include in flight and failed engine records the chain does not show', async () => {
  const app = await makeApp();
  try {
    app.provider.setNoGas(app.wallet.address, true);
    const input = payInput();
    await app.call('POST', '/api/payments', input);
    await app.engine.idle();
    const r = await app.call('GET', `/api/payments?owner=${OWNER}`);
    assert.equal(r.json.length, 1);
    assert.equal(r.json[0].status, 'Failed');
    assert.match(r.json[0].reason, /no tQDAY/);
    assert.equal(r.json[0].idempotencyKey, input.idempotencyKey);
  } finally {
    await app.close();
  }
});

test('GET /api/payee/check gives the section 8.5 example', async () => {
  const app = await makeApp();
  try {
    const r = await app.call('GET', `/api/payee/check?name=${encodeURIComponent('Acme Data Limited')}&address=${PAYEE}`);
    assert.equal(r.status, 200);
    assert.deepEqual(keys(r.json), ['lookalike', 'message', 'nameHash', 'onChainStatus', 'registered', 'verdict']);
    assert.equal(r.json.verdict, 'close');
    assert.equal(r.json.nameHash, '0x1aaa72493e1bad81e1cbf3cf58e3c3359f1a7363f2083aac1c3e3f38649c9ffd');
    assert.deepEqual(r.json.registered, { displayName: 'Acme Data Ltd', nameHash: '0xd7eceaf5d5b0e28120ce7846ad94da61060eb6836ed27885b27058260315c64d', payee: PAYEE });
    assert.equal((await app.call('GET', '/api/payee/check?name=x')).status, 400);
    const cy = await app.call('GET', `/api/payee/check?name=${encodeURIComponent('\u0410cme Data Ltd')}&address=${PAYEE}`);
    assert.equal(cy.json.lookalike, true);
  } finally {
    await app.close();
  }
});

test('payee check without a registry address is 503 registry_not_configured', async () => {
  const app = await makeApp({ withRegistry: false });
  try {
    const r = await app.call('GET', `/api/payee/check?name=Acme&address=${PAYEE}`);
    assert.equal(r.status, 503);
    assert.equal(r.json.error.code, 'registry_not_configured');
  } finally {
    await app.close();
  }
});

test('POST /api/chaos follows 8.6 and every chaos response, error included, says simulated: true', async () => {
  const app = await makeApp();
  try {
    const on = await app.call('POST', '/api/chaos', { enabled: true, mode: 'drop_after_broadcast' });
    assert.equal(on.status, 200);
    assert.deepEqual(on.json, { enabled: true, mode: 'drop_after_broadcast', simulated: true });
    assert.deepEqual((await app.call('GET', '/api/health')).json.chaos, { enabled: true, mode: 'drop_after_broadcast', simulated: true });
    const input = payInput();
    await app.call('POST', '/api/payments', input);
    await app.engine.idle();
    const p = (await app.call('GET', `/api/payments/${input.idempotencyKey}`)).json;
    assert.equal(p.paymentStatus, 'Executed');
    assert.equal(p.simulatedFailures.length, 1);
    assert.equal(p.simulatedFailures[0].simulated, true);
    assert.equal(app.provider.vault.payCalls, 1);
    const off = await app.call('POST', '/api/chaos', { enabled: false });
    assert.deepEqual(off.json, { enabled: false, mode: null, simulated: true });
    const bad = await app.call('POST', '/api/chaos', { enabled: true, mode: 'explode' });
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, 'invalid_chaos_mode');
    assert.equal(bad.json.error.simulated, true);
  } finally {
    await app.close();
  }
});

test('GET /api/redteam/attacks lists the five attacks in the fixed order, labelled simulated on a mock backend', async () => {
  const app = await makeApp();
  try {
    const r = await app.call('GET', '/api/redteam/attacks');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.attacks.map((a) => a.id), ['prompt_injection', 'overspend', 'wrong_payee', 'expired_key', 'replay']);
    assert.deepEqual(r.json.attacks.map((a) => a.expectedReason), ['PayeeNotAllowed', 'ExceedsPerPaymentCap', 'PayeeNameMismatch', 'AgentExpired', 'DuplicateKey']);
    assert.ok(r.json.attacks.every((a) => a.simulated === true && a.title && a.description));
  } finally {
    await app.close();
  }
});

test('agent runs and red team routes return 501 until a runner is attached, then follow the documented shapes', async () => {
  const bare = await makeApp();
  try {
    assert.equal((await bare.call('POST', '/api/agent/runs', {})).status, 501);
    assert.equal((await bare.call('GET', '/api/agent/runs/run-0001')).status, 501);
    const rt = await bare.call('POST', '/api/redteam/run', { attack: 'overspend', owner: OWNER });
    assert.equal(rt.status, 501);
    assert.equal(rt.json.error.code, 'not_available');
  } finally {
    await bare.close();
  }
  // Fake services stand in for T2.9 and T2.10 here. They only prove the HTTP layer passes shapes through.
  const run = { runId: 'run-0001', status: 'done', steps: [], result: { receiptId: `0x${'2e'.repeat(32)}`, paymentStatus: 'Executed', blockReason: 'None' } };
  const redteam = { attack: 'overspend', expectedReason: 'ExceedsPerPaymentCap', result: { paymentStatus: 'Blocked', blockReason: 'ExceedsPerPaymentCap', txHash: `0x${'66'.repeat(32)}`, explorerUrl: 'x' }, passed: true, simulated: false };
  const app = await makeApp({
    services: {
      agent: { start: async (b) => ({ runId: 'run-0001', status: 'running', seen: b.resource }), get: (id) => (id === 'run-0001' ? run : null) },
      redteam: { run: async () => redteam },
    },
  });
  try {
    const s = await app.call('POST', '/api/agent/runs', { owner: OWNER, merchantUrl: 'http://x', resource: 'market-brief', hostile: false });
    assert.equal(s.status, 202);
    assert.equal(s.json.runId, 'run-0001');
    assert.equal(s.json.status, 'running');
    assert.deepEqual((await app.call('GET', '/api/agent/runs/run-0001')).json, run);
    assert.equal((await app.call('GET', '/api/agent/runs/run-9999')).status, 404);
    assert.deepEqual((await app.call('POST', '/api/redteam/run', { attack: 'overspend', owner: OWNER })).json, redteam);
  } finally {
    await app.close();
  }
});

test('CORS preflight, unknown path, wrong method', async () => {
  const app = await makeApp();
  try {
    const pre = await fetch(`${app.base}/api/payments`, { method: 'OPTIONS' });
    assert.equal(pre.status, 204);
    assert.equal(pre.headers.get('access-control-allow-origin'), '*');
    assert.match(pre.headers.get('access-control-allow-methods'), /POST/);
    const r = await app.call('GET', '/api/health');
    assert.equal(r.headers.get('access-control-allow-origin'), '*');
    assert.equal((await app.call('GET', '/api/nope')).status, 404);
    assert.equal((await app.call('POST', '/api/health', {})).status, 405);
    assert.equal((await app.call('DELETE', '/api/payments')).status, 405);
  } finally {
    await app.close();
  }
});
