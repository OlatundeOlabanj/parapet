// T2.11: the whole process wiring. Mock mode over real HTTP, and live mode wired to a simulated chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Wallet } from 'ethers';
import { loadConfig } from '../src/config.js';
import { buildApp, MOCK_OWNER } from '../src/app.js';
import { MockProvider } from '../src/mock/mock-provider.js';
import { nameHash } from '../src/names.js';
import { idempotencyKeyFor } from '../src/keys.js';

const noFile = join(mkdtempSync(join(tmpdir(), 'none-')), 'addresses.json');
writeFileSync(noFile, JSON.stringify({ network: { chainId: 44005, rpc: 'https://rpc-test.qday.info', explorer: 'https://explorer-test.qday.info' }, contracts: {} }));

async function http(base, method, path, body) {
  const r = await fetch(base + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
  const t = await r.text();
  return { status: r.status, json: t ? JSON.parse(t) : null };
}
async function until(fn, ms = 15_000) {
  const end = Date.now() + ms;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > end) throw new Error('timed out');
    await new Promise((r) => setTimeout(r, 40));
  }
}

test('mock stack: boots with no addresses, is labelled mock everywhere, and a whole agent run works over real HTTP', async () => {
  const lines = [];
  const proofDir = mkdtempSync(join(tmpdir(), 'proof-'));
  const config = loadConfig({ ENGINE_PORT: '0', MERCHANT_PORT: '0', MOCK_LLM: '1', PROOF_DIR: proofDir }, { addressesPath: noFile });
  assert.equal(config.mode, 'mock');
  const app = await buildApp({ config, log: (...a) => lines.push(a.join(' ')), mockMineMs: 20 });
  const { enginePort, merchantPort } = await app.start();
  const base = `http://127.0.0.1:${enginePort}`;
  const merchant = `http://127.0.0.1:${merchantPort}`;
  try {
    const health = await http(base, 'GET', '/api/health');
    assert.equal(health.json.status, 'ok');
    assert.deepEqual(health.json.rpcEndpoints, [{ role: 'primary', host: 'mock (simulated)' }]);
    assert.equal(health.json.secondaryRpc, 'not configured');
    const cfg = await http(base, 'GET', '/api/config');
    assert.equal(cfg.json.defaults.backend, 'mock');
    assert.equal(cfg.json.defaults.mockOwner, MOCK_OWNER);
    assert.equal(cfg.json.defaults.txType, 'legacy');
    // a full run
    const post = await http(base, 'POST', '/api/agent/runs', { owner: MOCK_OWNER, merchantUrl: merchant, resource: 'market-brief', hostile: false });
    assert.equal(post.status, 202);
    const run = await until(async () => {
      const r = (await http(base, 'GET', `/api/agent/runs/${post.json.runId}`)).json;
      return r.status === 'running' ? null : r;
    });
    assert.equal(run.status, 'done', JSON.stringify(run));
    assert.equal(run.result.paymentStatus, 'Executed');
    assert.ok(run.result.data);
    const list = await http(base, 'GET', `/api/payments?owner=${MOCK_OWNER}`);
    assert.equal(list.json.length, 1);
    assert.equal(list.json[0].status, 'Executed');
    // red team on mock: simulated, never passed
    const attack = await http(base, 'POST', '/api/redteam/run', { attack: 'overspend', owner: MOCK_OWNER });
    assert.equal(attack.json.result.blockReason, 'ExceedsPerPaymentCap');
    assert.equal(attack.json.passed, false);
    assert.equal(attack.json.simulated, true);
    // the red team key was authorised with a 60 second expiry, which lapses fast on the mock clock
    const expired = await until(async () => {
      const r = await http(base, 'POST', '/api/redteam/run', { attack: 'expired_key', owner: MOCK_OWNER });
      return r.status === 200 ? r : null;
    });
    assert.equal(expired.json.result.blockReason, 'AgentExpired');
    assert.equal(expired.json.simulated, true);
    // the proof feed is served, labelled simulated, from the same app, and wrote its own mock file
    const proof = (await http(base, 'GET', '/api/proof')).json;
    assert.equal(proof.simulated, true);
    assert.equal(proof.redTeam.find((a) => a.attack === 'overspend').status, 'simulated');
    assert.ok(proof.receipts.length >= 1);
    assert.ok(readFileSync(join(proofDir, 'redteam-latest.mock.json'), 'utf8').includes('"simulated": true'));
    // the Shield demo world in mock mode: the examples in /api/config really give safe, block and caution
    const ex = cfg.json.defaults.shield;
    assert.equal(ex.simulated, true);
    const q = (address, name) => http(base, 'GET', `/api/shield/check?${new URLSearchParams({ address, owner: ex.examples.owner, ...(name ? { name } : {}) })}`);
    const safe = (await q(ex.examples.registered.address, ex.examples.registered.name)).json;
    assert.equal(safe.verdict, 'safe');
    assert.deepEqual(safe.coverage, { registry: true, allowlist: true, history: true });
    const poisoned = (await q(ex.examples.poison.address)).json;
    assert.equal(poisoned.verdict, 'block');
    assert.equal(poisoned.messageKey, 'poison');
    assert.equal((await q(ex.examples.unknown.address)).json.verdict, 'caution');
    // chaos still gives exactly one payment
    await http(base, 'POST', '/api/chaos', { enabled: true, mode: 'timeout_before_broadcast' });
    const before = app.mock.vault.payCalls;
    const p2 = await http(base, 'POST', '/api/agent/runs', { owner: MOCK_OWNER, merchantUrl: merchant, resource: 'price-feed', hostile: false });
    await until(async () => (await http(base, 'GET', `/api/agent/runs/${p2.json.runId}`)).json.status !== 'running');
    assert.equal(app.mock.vault.payCalls - before, 1);
  } finally {
    await app.stop();
  }
  assert.ok(lines.length >= 0);
});

test('live wiring on a simulated chain: config in, HTTPS style provider factory, state file, no key anywhere in output', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'live-'));
  const stateFile = join(dir, 'engine-state.json');
  const chain = new MockProvider({ finalizedLag: null });
  const agent = Wallet.createRandom();
  const payee = '0x3333333333333333333333333333333333333333';
  const owner = '0x2222222222222222222222222222222222222222';
  chain.registerDirect(payee, nameHash('Acme Data Ltd'), 'Acme Data Ltd');
  chain.vault.deposit(owner, 5_000_000n);
  chain.vault.setAgent(owner, agent.address, { dailyBudget: 3_000_000n, perPaymentCap: 1_000_000n, approvalThreshold: 900_000n, expiry: BigInt(chain.time + 86400) });
  chain.vault.setPayeeAllowed(owner, agent.address, payee, true);
  const urls = [];
  const factory = (url) => {
    urls.push(url);
    return chain;
  };
  const lines = [];
  const config = loadConfig(
    {
      MODE: 'live',
      ENGINE_PORT: '0',
      HOST: '127.0.0.1',
      RPC_URL: 'https://rpc.example.test/SECRETPATHKEY',
      RPC_URL_SECONDARY: 'https://second.example.test/OTHERSECRET',
      VAULT_ADDRESS: chain.vault.address,
      REGISTRY_ADDRESS: chain.registry.address,
      TOKEN_ADDRESS: chain.vault.tokenAddress,
      VAULT_DEPLOY_BLOCK: '0',
      REGISTRY_DEPLOY_BLOCK: '0',
      AGENT_PRIVATE_KEY: agent.privateKey,
      MERCHANT_PAYEE_ADDRESS: payee,
      ENGINE_STATE_FILE: stateFile,
      ENGINE_POLL_MS: '30',
      CONFIRMATIONS: '1',
      FINALITY_FALLBACK_MS: '7000',
      EXPLORER_LOGS: 'off',
      RPC_RETRY_ATTEMPTS: '3',
      PROOF_DIR: join(dir, 'proof'),
    },
    { addressesPath: noFile },
  );
  assert.equal(config.mode, 'live');
  const app = await buildApp({ config, providerFactory: factory, log: (...a) => lines.push(a.join(' ')) });
  const { enginePort } = await app.start();
  const base = `http://127.0.0.1:${enginePort}`;
  const miner = setInterval(() => chain.mine(), 20);
  try {
    assert.deepEqual(urls, ['https://rpc.example.test/SECRETPATHKEY', 'https://second.example.test/OTHERSECRET']);
    const health = (await http(base, 'GET', '/api/health')).json;
    assert.deepEqual(health.rpcEndpoints, [{ role: 'primary', host: 'rpc.example.test' }, { role: 'secondary', host: 'second.example.test' }], 'hosts only, never the path that may hold an API key');
    assert.equal(health.secondaryRpc, 'configured');
    const cfg = (await http(base, 'GET', '/api/config')).json;
    assert.equal(cfg.defaults.backend, 'live');
    assert.equal(cfg.defaults.finality.fallbackAfterMs, 7000, 'FINALITY_FALLBACK_MS reaches the engine and /api/config');
    assert.equal(cfg.defaults.rpc.attempts, 3, 'RPC_RETRY_ATTEMPTS reaches the Rpc wrapper and /api/config');
    assert.equal(cfg.defaults.logs.mode, 'rpc', 'EXPLORER_LOGS=off means plain RPC reads');
    assert.equal(cfg.defaults.agent, agent.address);
    assert.equal(cfg.defaults.mockOwner, undefined);
    const key = idempotencyKeyFor('live-1', 'pay');
    const post = await http(base, 'POST', '/api/payments', { owner, payee, amount: '250000', payeeName: 'Acme Data Ltd', reason: 'live wiring test', idempotencyKey: key });
    assert.equal(post.status, 202);
    const done = await until(async () => {
      const r = (await http(base, 'GET', `/api/payments/${key}`)).json;
      return r.state === 'confirmed' || r.state === 'failed' ? r : null;
    });
    assert.equal(done.paymentStatus, 'Executed', JSON.stringify(done));
    assert.equal(done.finality, 'final');
    // red team is attached and knows it is live
    const attacks = (await http(base, 'GET', '/api/redteam/attacks')).json.attacks;
    assert.ok(attacks.every((a) => a.simulated === false));
    // restart: a new app on the same state file sees the payment and resumes nothing
    const again = await buildApp({ config, providerFactory: factory, log: () => {} });
    assert.equal(again.engine.get(key).paymentStatus, 'Executed');
    assert.equal(await again.engine.recover(), 0);
  } finally {
    clearInterval(miner);
    await app.stop();
  }
  const everything = [lines.join('\n'), readFileSync(stateFile, 'utf8')].join('\n');
  assert.ok(!everything.includes(agent.privateKey), 'the key is in no log line and not in the state file');
  assert.ok(!everything.includes('SECRETPATHKEY') && !everything.includes('OTHERSECRET'), 'RPC URL paths are never logged or stored');
});

test('live wiring with the explorer first log reader: /api/proof is read through the explorer, /api/config says so', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'live-ex-'));
  const chain = new MockProvider({ finalizedLag: null });
  const agent = Wallet.createRandom();
  const payee = '0x3333333333333333333333333333333333333333';
  const owner = '0x2222222222222222222222222222222222222222';
  chain.registerDirect(payee, nameHash('Acme Data Ltd'), 'Acme Data Ltd');
  chain.vault.deposit(owner, 5_000_000n);
  chain.vault.setAgent(owner, agent.address, { dailyBudget: 3_000_000n, perPaymentCap: 1_000_000n, approvalThreshold: 900_000n, expiry: BigInt(chain.time + 86400) });
  chain.vault.setPayeeAllowed(owner, agent.address, payee, true);
  const { fakeExplorer } = await import('./explorer-fake.js');
  const ex = fakeExplorer(chain, { lag: 3 });
  const config = loadConfig(
    { MODE: 'live', ENGINE_PORT: '0', HOST: '127.0.0.1', RPC_URL: 'https://rpc.example.test/KEY', VAULT_ADDRESS: chain.vault.address, REGISTRY_ADDRESS: chain.registry.address, TOKEN_ADDRESS: chain.vault.tokenAddress, VAULT_DEPLOY_BLOCK: '0', REGISTRY_DEPLOY_BLOCK: '0', AGENT_PRIVATE_KEY: agent.privateKey, MERCHANT_PAYEE_ADDRESS: payee, ENGINE_STATE_FILE: join(dir, 's.json'), PROOF_DIR: join(dir, 'proof'), ENGINE_POLL_MS: '30', CONFIRMATIONS: '1', EXPLORER_URL: 'https://explorer.example.test', EXPLORER_FILL_BLOCKS: '20' },
    { addressesPath: noFile },
  );
  const app = await buildApp({ config, providerFactory: () => chain, explorerFetch: ex.fetch });
  const { enginePort } = await app.start();
  const base = `http://127.0.0.1:${enginePort}`;
  const miner = setInterval(() => chain.mine(), 20);
  try {
    const cfg = (await http(base, 'GET', '/api/config')).json;
    assert.deepEqual(cfg.defaults.logs, { mode: 'explorer-first', fillBlocks: 20, explorerHost: 'explorer.example.test' });
    const key = idempotencyKeyFor('live-ex-1', 'pay');
    await http(base, 'POST', '/api/payments', { owner, payee, amount: '250000', payeeName: 'Acme Data Ltd', reason: 'x', idempotencyKey: key });
    await until(async () => (await http(base, 'GET', `/api/payments/${key}`)).json.state === 'confirmed');
    chain.mine(400);
    const proof = (await http(base, 'GET', '/api/proof')).json;
    assert.equal(proof.receipts.length, 1);
    assert.equal(proof.receipts[0].status, 'Executed');
    assert.ok(ex.fetchCalls >= 1, 'the explorer was asked');
    assert.equal(app.vaultEvents.lastRead.fellBack, false);
  } finally {
    clearInterval(miner);
    await app.stop();
  }
});
