import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ConfigError, loadConfig, redact } from '../src/config.js';

const KEY = `0x${'ab'.repeat(32)}`;
const V = '0x1111111111111111111111111111111111111111';
const R = '0x7777777777777777777777777777777777777777';
const T = '0x456569838f1d43009A91ebA4263147Afd7233483';

function addrFile(contracts = {}, network = { chainId: 44005, rpc: 'https://rpc-test.qday.info', explorer: 'https://explorer-test.qday.info' }) {
  const f = join(mkdtempSync(join(tmpdir(), 'cfg-')), 'addresses.json');
  writeFileSync(f, JSON.stringify({ network, contracts }));
  return f;
}
const deployed = { AllowanceVault: { address: V, deployBlock: 10 }, PayeeRegistry: { address: R, deployBlock: 11 }, tUSD8: { address: T } };

test('the real config/addresses.json today: contracts not deployed, so auto mode is a mock and says why', () => {
  const c = loadConfig({});
  assert.equal(c.chainId, 44005);
  assert.equal(c.rpc, 'https://rpc-test.qday.info');
  assert.equal(c.token, T, 'tUSD8 address comes from the file');
  if (c.vault === null) {
    assert.equal(c.mode, 'mock');
    assert.ok(c.modeReasons.some((r) => r.includes('VAULT_ADDRESS')));
    assert.ok(c.modeReasons.some((r) => r.includes('AGENT_PRIVATE_KEY')));
  }
});

test('auto becomes live only with vault, registry and key; otherwise mock with reasons', () => {
  const f = addrFile(deployed);
  assert.equal(loadConfig({}, { addressesPath: f }).mode, 'mock');
  assert.deepEqual(loadConfig({}, { addressesPath: f }).modeReasons, ['AGENT_PRIVATE_KEY is not set']);
  const live = loadConfig({ AGENT_PRIVATE_KEY: KEY }, { addressesPath: f });
  assert.equal(live.mode, 'live');
  assert.equal(live.vault, V);
  assert.equal(live.vaultDeployBlock, 10);
  assert.equal(live.registryDeployBlock, 11);
  assert.equal(live.txType, 'legacy', 'legacy transactions by default');
  assert.equal(live.finalityMode, 'auto');
  assert.equal(live.maxPerPurchase, '500000');
  assert.equal(live.rpcSecondary, null);
  assert.match(live.engineStateFile, /\.parapet.engine-state\.json$/);
});

test('MODE=live with something missing fails with the NAMES of what is missing and no values', () => {
  const f = addrFile({});
  assert.throws(
    () => loadConfig({ MODE: 'live' }, { addressesPath: f }),
    (e) => e instanceof ConfigError && ['VAULT_ADDRESS', 'REGISTRY_ADDRESS', 'TOKEN_ADDRESS', 'AGENT_PRIVATE_KEY', 'VAULT_DEPLOY_BLOCK', 'REGISTRY_DEPLOY_BLOCK'].every((n) => e.names.includes(n)),
  );
  const f2 = addrFile({ AllowanceVault: { address: V }, PayeeRegistry: { address: R }, tUSD8: { address: T } });
  assert.throws(() => loadConfig({ MODE: 'live', AGENT_PRIVATE_KEY: KEY }, { addressesPath: f2 }), (e) => e.names.join() === 'VAULT_DEPLOY_BLOCK,REGISTRY_DEPLOY_BLOCK');
});

test('environment overrides the file, and bad values are refused by name', () => {
  const f = addrFile(deployed);
  const c = loadConfig({ AGENT_PRIVATE_KEY: KEY, VAULT_ADDRESS: '0x2222222222222222222222222222222222222222', RPC_URL: 'https://example.test/rpc', RPC_URL_SECONDARY: 'https://second.test', TX_TYPE: 'eip1559', CONFIRMATIONS: '5', ENGINE_PORT: '9000' }, { addressesPath: f });
  assert.equal(c.vault, '0x2222222222222222222222222222222222222222');
  assert.equal(c.rpc, 'https://example.test/rpc');
  assert.equal(c.rpcSecondary, 'https://second.test');
  assert.equal(c.txType, 'eip1559');
  assert.equal(c.confirmations, 5);
  assert.equal(c.enginePort, 9000);
  const bad = (env, name) => assert.throws(() => loadConfig(env, { addressesPath: f }), (e) => e instanceof ConfigError && e.names.includes(name), name);
  bad({ VAULT_ADDRESS: '0x12' }, 'VAULT_ADDRESS');
  bad({ AGENT_PRIVATE_KEY: 'nope' }, 'AGENT_PRIVATE_KEY');
  bad({ TX_TYPE: 'weird' }, 'TX_TYPE');
  bad({ MODE: 'sometimes' }, 'MODE');
  bad({ RPC_URL: 'wss://x.test' }, 'RPC_URL');
  bad({ RPC_URL_SECONDARY: 'wss://x.test' }, 'RPC_URL_SECONDARY');
  bad({ CHAIN_ID: 'abc' }, 'CHAIN_ID');
  bad({ MAX_PER_PURCHASE: '0.5' }, 'MAX_PER_PURCHASE');
  bad({ MERCHANT_PAYEE_ADDRESS: 'x' }, 'MERCHANT_PAYEE_ADDRESS');
});

test('an amount above 1 tUSD8 produces a warning, the default is 0.50', () => {
  const f = addrFile(deployed);
  assert.deepEqual(loadConfig({}, { addressesPath: f }).warnings, []);
  assert.match(loadConfig({ MAX_PER_PURCHASE: '2000000' }, { addressesPath: f }).warnings[0], /above 1 tUSD8/);
});

test('redact never shows a secret, and the loaded config never leaks one outside secrets', () => {
  const f = addrFile(deployed);
  const c = loadConfig({ AGENT_PRIVATE_KEY: KEY, GROQ_API_KEY: 'gsk_secret_value' }, { addressesPath: f });
  const text = JSON.stringify(redact(c));
  assert.ok(!text.includes(KEY) && !text.includes('gsk_secret_value'));
  assert.deepEqual(redact(c).secrets, { agentPrivateKey: 'set', relayerPrivateKey: 'not set', groqApiKey: 'set', webhookUrl: 'not set', resendApiKey: 'not set', vapidPrivateKey: 'not set' });
  assert.deepEqual(redact(loadConfig({}, { addressesPath: f })).secrets, { agentPrivateKey: 'not set', relayerPrivateKey: 'not set', groqApiKey: 'not set', webhookUrl: 'not set', resendApiKey: 'not set', vapidPrivateKey: 'not set' });
  const { secrets, ...rest } = c;
  assert.ok(!JSON.stringify(rest).includes(KEY), 'only the secrets block holds key material');
  void secrets;
});

test('a broken addresses file is a clear error', () => {
  const f = join(mkdtempSync(join(tmpdir(), 'cfg-')), 'addresses.json');
  writeFileSync(f, '{nope');
  assert.throws(() => loadConfig({}, { addressesPath: f }), /not valid JSON/);
});

test('ENGINE_PORT wins, PORT is used when hosts inject it, 8787 otherwise', () => {
  const f = addrFile(deployed);
  assert.equal(loadConfig({}, { addressesPath: f }).enginePort, 8787);
  assert.equal(loadConfig({ PORT: '10000' }, { addressesPath: f }).enginePort, 10000);
  assert.equal(loadConfig({ PORT: '10000', ENGINE_PORT: '9000' }, { addressesPath: f }).enginePort, 9000);
});

test('FINALITY_FALLBACK_MS defaults to 120000, is configurable, 0 is allowed, junk is refused by name', () => {
  const f = addrFile(deployed);
  assert.equal(loadConfig({}, { addressesPath: f }).finalityFallbackMs, 120_000);
  assert.equal(loadConfig({ FINALITY_FALLBACK_MS: '45000' }, { addressesPath: f }).finalityFallbackMs, 45_000);
  assert.equal(loadConfig({ FINALITY_FALLBACK_MS: '0' }, { addressesPath: f }).finalityFallbackMs, 0);
  for (const bad of ['-1', 'abc', '1.5']) {
    assert.throws(() => loadConfig({ FINALITY_FALLBACK_MS: bad }, { addressesPath: f }), (e) => e instanceof ConfigError && e.names.includes('FINALITY_FALLBACK_MS'), bad);
  }
});

test('RPC retry and explorer-first log settings: defaults, overrides, and junk refused by name', () => {
  const f = addrFile(deployed);
  const d = loadConfig({}, { addressesPath: f });
  assert.equal(d.rpcRetryAttempts, 4);
  assert.equal(d.rpcRetryBaseMs, 250);
  assert.equal(d.explorerLogs, 'on');
  assert.equal(d.explorerFillBlocks, 50);
  const c = loadConfig({ RPC_RETRY_ATTEMPTS: '1', RPC_RETRY_BASE_MS: '500', EXPLORER_LOGS: 'off', EXPLORER_FILL_BLOCKS: '120' }, { addressesPath: f });
  assert.deepEqual([c.rpcRetryAttempts, c.rpcRetryBaseMs, c.explorerLogs, c.explorerFillBlocks], [1, 500, 'off', 120]);
  const bad = (env, name) => assert.throws(() => loadConfig(env, { addressesPath: f }), (e) => e instanceof ConfigError && e.names.includes(name), name);
  bad({ RPC_RETRY_ATTEMPTS: '0' }, 'RPC_RETRY_ATTEMPTS');
  bad({ RPC_RETRY_BASE_MS: 'x' }, 'RPC_RETRY_BASE_MS');
  bad({ EXPLORER_LOGS: 'maybe' }, 'EXPLORER_LOGS');
  bad({ EXPLORER_FILL_BLOCKS: '-5' }, 'EXPLORER_FILL_BLOCKS');
});

test('notification settings: each channel needs all its parts, secrets stay in the secrets block, junk is refused by name', () => {
  const f = addrFile(deployed);
  const none = loadConfig({}, { addressesPath: f });
  assert.equal(none.notify.ratePerHour, 20);
  assert.equal(none.notify.blockGroupMs, 600_000);
  assert.equal(none.notify.keyExpiryHours, 24);
  assert.deepEqual(none.notify.emailTo, []);
  const c = loadConfig({ NOTIFY_WEBHOOK_URL: 'https://discord.com/api/webhooks/1/SECRETTOKEN', RESEND_API_KEY: 're_secret', NOTIFY_EMAIL_TO: 'a@x.io, b@y.io', NOTIFY_EMAIL_FROM: 'Parapet <alerts@x.io>', VAPID_PUBLIC_KEY: 'pub', VAPID_PRIVATE_KEY: 'priv', VAPID_SUBJECT: 'mailto:me@x.io', NOTIFY_APP_URL: 'https://app.example' }, { addressesPath: f });
  assert.deepEqual(c.notify.emailTo, ['a@x.io', 'b@y.io']);
  assert.equal(c.notify.vapidPublicKey, 'pub');
  assert.equal(c.secrets.webhookUrl, 'https://discord.com/api/webhooks/1/SECRETTOKEN');
  const text = JSON.stringify(redact(c));
  for (const secret of ['SECRETTOKEN', 're_secret', 'priv"']) assert.ok(!text.includes(secret), secret);
  const partial = loadConfig({ RESEND_API_KEY: 're_secret', VAPID_PUBLIC_KEY: 'pub' }, { addressesPath: f });
  assert.ok(partial.warnings.some((w) => /email notifications are off/.test(w)));
  assert.ok(partial.warnings.some((w) => /VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT together/.test(w)));
  const bad = (env, name) => assert.throws(() => loadConfig(env, { addressesPath: f }), (e) => e instanceof ConfigError && e.names.includes(name), name);
  bad({ NOTIFY_EMAIL_TO: 'not-an-email' }, 'NOTIFY_EMAIL_TO');
  bad({ NOTIFY_EMAIL_TO: 'a@x.io,b@x.io,c@x.io,d@x.io,e@x.io,f@x.io' }, 'NOTIFY_EMAIL_TO');
  bad({ NOTIFY_APP_URL: 'app.example' }, 'NOTIFY_APP_URL');
  bad({ NOTIFY_WEBHOOK_URL: 'ftp://x' }, 'NOTIFY_WEBHOOK_URL');
  bad({ VAPID_SUBJECT: 'me@x.io' }, 'VAPID_SUBJECT');
  bad({ NOTIFY_WEBHOOK_FORMAT: 'slack' }, 'NOTIFY_WEBHOOK_FORMAT');
  bad({ NOTIFY_RATE_PER_HOUR: '0' }, 'NOTIFY_RATE_PER_HOUR');
  bad({ NOTIFY_OWNERS: 'nope' }, 'NOTIFY_OWNERS');
});

test('RELAYER_KEY is a secret: redacted, validated, and kept apart from the agent key', () => {
  const f = addrFile(deployed);
  const RK = `0x${'cd'.repeat(32)}`;
  const c = loadConfig({ AGENT_PRIVATE_KEY: KEY, RELAYER_KEY: RK }, { addressesPath: f });
  assert.equal(redact(c).secrets.relayerPrivateKey, 'set');
  assert.ok(!JSON.stringify(redact(c)).includes(RK));
  const { secrets, ...rest } = c;
  assert.ok(!JSON.stringify(rest).includes(RK), 'only the secrets block holds the relayer key');
  void secrets;
  assert.equal(c.relayer.maxPerHour, 30);
  assert.equal(c.relayer.maxPerAgentPerHour, 10);
  assert.throws(() => loadConfig({ RELAYER_KEY: 'nope' }, { addressesPath: f }), /RELAYER_KEY must be 0x plus 64 hex/);
  assert.equal(loadConfig({ RELAYER_MAX_PER_HOUR: '5' }, { addressesPath: f }).relayer.maxPerHour, 5);
});
