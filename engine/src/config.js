// Configuration from environment variable NAMES plus config/addresses.json. Secrets come only from the
// environment, are never written anywhere by this code, and are replaced by "set" or "not set" in redact().
import { existsSync, readFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { getAddress } from 'ethers';

export const DEFAULT_ADDRESSES_PATH = fileURLToPath(new URL('../../config/addresses.json', import.meta.url));

export class ConfigError extends Error {
  constructor(message, names = []) {
    super(message);
    this.name = 'ConfigError';
    this.names = names; // environment variable NAMES that are missing or wrong, never values
  }
}

function readJson(path) {
  if (!path || !existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, 'utf8'));
  } catch {
    throw new ConfigError(`${path} is not valid JSON.`);
  }
}

const pick = (...v) => v.find((x) => x !== undefined && x !== null && x !== '');
const addr = (name, v) => {
  if (v === undefined || v === null || v === '') return null;
  try {
    return getAddress(String(v).toLowerCase());
  } catch {
    throw new ConfigError(`${name} is not a valid address.`, [name]);
  }
};
const int = (name, v, d, { min = 0 } = {}) => {
  if (v === undefined || v === '') return d;
  const n = Number(v);
  if (!Number.isInteger(n) || n < min) throw new ConfigError(`${name} must be a whole number of at least ${min}.`, [name]);
  return n;
};
const oneOf = (name, v, list, d) => {
  const x = v === undefined || v === '' ? d : String(v).toLowerCase();
  if (!list.includes(x)) throw new ConfigError(`${name} must be one of: ${list.join(', ')}.`, [name]);
  return x;
};

/**
 * @param {Record<string,string|undefined>} env
 * @param {{addressesPath?: string}} [opts]
 */
export function loadConfig(env = process.env, { addressesPath = DEFAULT_ADDRESSES_PATH } = {}) {
  const file = readJson(addressesPath);
  const net = file.network ?? {};
  const ct = file.contracts ?? {};
  const requested = oneOf('MODE', env.MODE, ['auto', 'live', 'mock'], 'auto');

  const vault = addr('VAULT_ADDRESS', pick(env.VAULT_ADDRESS, ct.AllowanceVault?.address));
  const registry = addr('REGISTRY_ADDRESS', pick(env.REGISTRY_ADDRESS, ct.PayeeRegistry?.address));
  const token = addr('TOKEN_ADDRESS', pick(env.TOKEN_ADDRESS, ct.tUSD8?.address));
  const relayerKey = pick(env.RELAYER_KEY);
  if (relayerKey && !/^0x[0-9a-fA-F]{64}$/.test(relayerKey)) throw new ConfigError('RELAYER_KEY must be 0x plus 64 hex characters.', ['RELAYER_KEY']);
  const agentKey = pick(env.AGENT_PRIVATE_KEY);
  if (agentKey && !/^0x[0-9a-fA-F]{64}$/.test(agentKey)) throw new ConfigError('AGENT_PRIVATE_KEY must be 0x plus 64 hex characters.', ['AGENT_PRIVATE_KEY']);

  const reasons = [];
  if (!vault) reasons.push('VAULT_ADDRESS (or AllowanceVault in config/addresses.json) is not set');
  if (!registry) reasons.push('REGISTRY_ADDRESS (or PayeeRegistry in config/addresses.json) is not set');
  if (!agentKey) reasons.push('AGENT_PRIVATE_KEY is not set');
  let mode = requested;
  if (requested === 'auto') mode = reasons.length === 0 ? 'live' : 'mock';

  const deployBlock = (name, jsonVal) => int(name, pick(env[name], jsonVal), null);
  const vaultBlock = deployBlock('VAULT_DEPLOY_BLOCK', ct.AllowanceVault?.deployBlock);
  const registryBlock = deployBlock('REGISTRY_DEPLOY_BLOCK', ct.PayeeRegistry?.deployBlock);

  if (mode === 'live') {
    const missing = [];
    if (!vault) missing.push('VAULT_ADDRESS');
    if (!registry) missing.push('REGISTRY_ADDRESS');
    if (!token) missing.push('TOKEN_ADDRESS');
    if (!agentKey) missing.push('AGENT_PRIVATE_KEY');
    if (vaultBlock === null) missing.push('VAULT_DEPLOY_BLOCK');
    if (registryBlock === null) missing.push('REGISTRY_DEPLOY_BLOCK');
    if (missing.length) {
      throw new ConfigError(`Live mode needs: ${missing.join(', ')}. Set them in the environment or in config/addresses.json (addresses and deploy blocks).`, missing);
    }
  }

  const maxPerPurchase = pick(env.MAX_PER_PURCHASE, '500000'); // 0.50 tUSD8. Test money is scarce
  if (!/^\d+$/.test(maxPerPurchase)) throw new ConfigError('MAX_PER_PURCHASE must be a whole number of base units.', ['MAX_PER_PURCHASE']);
  const warnings = [];
  if (BigInt(maxPerPurchase) > 1_000_000n) warnings.push('MAX_PER_PURCHASE is above 1 tUSD8. Test money is scarce, keep amounts small.');
  if (mode === 'live' && (!pick(env.MERCHANT_PAYEE_ADDRESS) || !pick(env.MERCHANT_NAME, 'x'))) warnings.push('MERCHANT_PAYEE_ADDRESS is not set, so the red team attacks are unavailable.');

  const rpc = pick(env.RPC_URL, net.rpc, 'https://rpc-test.qday.info');
  if (!/^https?:\/\//.test(rpc)) throw new ConfigError('RPC_URL must start with https:// (or http:// for a local node). WebSocket is not used.', ['RPC_URL']);
  const rpc2 = pick(env.RPC_URL_SECONDARY) ?? null;
  if (rpc2 && !/^https?:\/\//.test(rpc2)) throw new ConfigError('RPC_URL_SECONDARY must start with https://.', ['RPC_URL_SECONDARY']);

  // Notifications (INTERFACES 1.7). Each channel is on only when all of its settings are present.
  const emailTo = String(env.NOTIFY_EMAIL_TO ?? '').split(',').map((x) => x.trim()).filter(Boolean);
  if (emailTo.length > 5 || emailTo.some((x) => !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(x))) throw new ConfigError('NOTIFY_EMAIL_TO must be up to 5 email addresses separated by commas.', ['NOTIFY_EMAIL_TO']);
  const appUrl = pick(env.NOTIFY_APP_URL, '');
  if (appUrl && !/^https?:\/\//.test(appUrl)) throw new ConfigError('NOTIFY_APP_URL must start with http:// or https://.', ['NOTIFY_APP_URL']);
  const webhookUrl = pick(env.NOTIFY_WEBHOOK_URL) ?? null;
  if (webhookUrl && !/^https?:\/\//.test(webhookUrl)) throw new ConfigError('NOTIFY_WEBHOOK_URL must start with https:// (or http:// for a local receiver).', ['NOTIFY_WEBHOOK_URL']);
  const vapidSubject = pick(env.VAPID_SUBJECT) ?? null;
  if (vapidSubject && !/^(mailto:[^\s]+@[^\s]+|https:\/\/[^\s]+)$/.test(vapidSubject)) throw new ConfigError('VAPID_SUBJECT must be mailto:you@example.com or an https URL.', ['VAPID_SUBJECT']);
  const ownersList = String(env.NOTIFY_OWNERS ?? '').split(',').map((x) => x.trim()).filter(Boolean).map((x) => addr('NOTIFY_OWNERS', x));
  if (env.RESEND_API_KEY && !(emailTo.length && env.NOTIFY_EMAIL_FROM)) warnings.push('RESEND_API_KEY is set but NOTIFY_EMAIL_TO or NOTIFY_EMAIL_FROM is missing, so email notifications are off.');
  if ((env.VAPID_PUBLIC_KEY || env.VAPID_PRIVATE_KEY || vapidSubject) && !(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY && vapidSubject)) warnings.push('Web push needs VAPID_PUBLIC_KEY, VAPID_PRIVATE_KEY and VAPID_SUBJECT together. It is off until all three are set.');
  const merchantPort = int('MERCHANT_PORT', env.MERCHANT_PORT, 8788, { min: 0 });
  return {
    mode,
    modeReasons: mode === 'mock' && requested === 'auto' ? reasons : [],
    chainId: int('CHAIN_ID', pick(env.CHAIN_ID, net.chainId), 44005, { min: 1 }),
    rpc,
    rpcSecondary: rpc2,
    explorer: pick(env.EXPLORER_URL, net.explorer, 'https://explorer-test.qday.info'),
    vault,
    registry,
    payeeKeys: addr('PAYEE_KEYS_ADDRESS', pick(env.PAYEE_KEYS_ADDRESS, ct.PayeeKeys?.address)),
    token,
    vaultDeployBlock: vaultBlock ?? 0,
    registryDeployBlock: registryBlock ?? 0,
    host: pick(env.HOST, '127.0.0.1'),
    enginePort: int('ENGINE_PORT', pick(env.ENGINE_PORT, env.PORT), 8787, { min: 0 }), // PORT is what many hosts inject
    merchantPort,
    merchantUrl: pick(env.MERCHANT_URL, `http://localhost:${merchantPort}`),
    merchantName: pick(env.MERCHANT_NAME, 'Acme Data Ltd'),
    merchantPayee: addr('MERCHANT_PAYEE_ADDRESS', env.MERCHANT_PAYEE_ADDRESS),
    corsOrigin: pick(env.CORS_ORIGINS, '*'),
    txType: oneOf('TX_TYPE', env.TX_TYPE, ['legacy', 'eip1559'], 'legacy'),
    finalityMode: oneOf('FINALITY_MODE', env.FINALITY_MODE, ['auto', 'confirmations'], 'auto'),
    confirmations: int('CONFIRMATIONS', env.CONFIRMATIONS, 2, { min: 1 }),
    // How long the engine waits for the finalized tag before it counts confirmations instead. 120 s until the tag is measured
    // on QDay with `npm run probe` (INTERFACES 1.4). 0 means never wait for the tag.
    finalityFallbackMs: int('FINALITY_FALLBACK_MS', env.FINALITY_FALLBACK_MS, 120_000, { min: 0 }),
    pollMs: int('ENGINE_POLL_MS', env.ENGINE_POLL_MS, 2000, { min: 10 }),
    // Connection resets on reads are retried with backoff. 1 means no retry. The probe showed retries under ~100 ms do not recover.
    rpcRetryAttempts: int('RPC_RETRY_ATTEMPTS', env.RPC_RETRY_ATTEMPTS, 4, { min: 1 }),
    rpcRetryBaseMs: int('RPC_RETRY_BASE_MS', env.RPC_RETRY_BASE_MS, 250, { min: 1 }),
    // Long log histories are read from the explorer first (no block range cap), the newest blocks over RPC, with RPC as the fallback.
    // How far back the Payee Shield looks for zero value transfers. 500000 blocks is a guess at a few weeks, set it from the real block time.
    shieldHistoryBlocks: int('SHIELD_HISTORY_BLOCKS', env.SHIELD_HISTORY_BLOCKS, 500_000, { min: 1 }),
    tokenDeployBlock: int('TOKEN_DEPLOY_BLOCK', pick(env.TOKEN_DEPLOY_BLOCK, ct.tUSD8?.deployBlock), null),
    explorerLogs: oneOf('EXPLORER_LOGS', env.EXPLORER_LOGS, ['on', 'off'], 'on'),
    explorerFillBlocks: int('EXPLORER_FILL_BLOCKS', env.EXPLORER_FILL_BLOCKS, 50, { min: 0 }),
    maxPerPurchase,
    approvalWaitMs: int('AGENT_APPROVAL_WAIT_MS', env.AGENT_APPROVAL_WAIT_MS, 60_000),
    proofDir: pick(env.PROOF_DIR, fileURLToPath(new URL('../../proof', import.meta.url))),
    redteamFundWei: pick(env.REDTEAM_FUND_WEI, '20000000000000000'),
    groqModel: pick(env.GROQ_MODEL) ?? null,
    mockLlm: env.MOCK_LLM === '1',
    agentGasless: env.AGENT_GASLESS === '1',
    movedWindowHours: int('MOVED_WINDOW_HOURS', env.MOVED_WINDOW_HOURS, 72, { min: 1 }),
    engineStateFile: mode === 'live' ? pick(env.ENGINE_STATE_FILE, join(homedir(), '.parapet', 'engine-state.json')) : pick(env.ENGINE_STATE_FILE) ?? null,
    merchantStateFile: mode === 'live' ? pick(env.MERCHANT_STATE_FILE, join(homedir(), '.parapet', 'merchant-state.json')) : pick(env.MERCHANT_STATE_FILE) ?? null,
    relayer: {
      maxPerHour: int('RELAYER_MAX_PER_HOUR', env.RELAYER_MAX_PER_HOUR, 30, { min: 1 }),
      maxPerAgentPerHour: int('RELAYER_MAX_PER_AGENT_PER_HOUR', env.RELAYER_MAX_PER_AGENT_PER_HOUR, 10, { min: 1 }),
      maxDeadlineSeconds: int('RELAYER_MAX_DEADLINE_SECONDS', env.RELAYER_MAX_DEADLINE_SECONDS, 900, { min: 10 }),
      waitMs: int('RELAYER_WAIT_MS', env.RELAYER_WAIT_MS, 60_000, { min: 0 }),
    },
    notify: {
      webhookFormat: oneOf('NOTIFY_WEBHOOK_FORMAT', env.NOTIFY_WEBHOOK_FORMAT, ['auto', 'discord', 'telegram', 'generic'], 'auto'),
      telegramChatId: pick(env.NOTIFY_TELEGRAM_CHAT_ID) ?? null,
      resendUrl: pick(env.RESEND_API_URL, 'https://api.resend.com'),
      emailTo,
      emailFrom: pick(env.NOTIFY_EMAIL_FROM) ?? null,
      vapidPublicKey: pick(env.VAPID_PUBLIC_KEY) ?? null,
      vapidSubject,
      appUrl,
      ratePerHour: int('NOTIFY_RATE_PER_HOUR', env.NOTIFY_RATE_PER_HOUR, 20, { min: 1 }),
      blockGroupMs: int('NOTIFY_BLOCK_GROUP_MS', env.NOTIFY_BLOCK_GROUP_MS, 600_000, { min: 0 }),
      keyExpiryHours: int('NOTIFY_KEY_EXPIRY_HOURS', env.NOTIFY_KEY_EXPIRY_HOURS, 24, { min: 1 }),
      pollMs: int('NOTIFY_POLL_MS', env.NOTIFY_POLL_MS, 30_000, { min: 10 }),
      ownerCheckMs: int('NOTIFY_OWNER_CHECK_MS', env.NOTIFY_OWNER_CHECK_MS, 300_000, { min: 10 }),
      owners: ownersList,
      allowLocalPush: env.NOTIFY_PUSH_ALLOW_LOCAL === '1',
    },
    warnings,
    secrets: { agentPrivateKey: agentKey ?? null, relayerPrivateKey: relayerKey ?? null, groqApiKey: env.GROQ_API_KEY ?? null, webhookUrl, resendApiKey: pick(env.RESEND_API_KEY) ?? null, vapidPrivateKey: pick(env.VAPID_PRIVATE_KEY) ?? null },
  };
}

/** Safe to print: no key material. */
export function redact(cfg) {
  const { secrets, ...rest } = cfg;
  return { ...rest, secrets: Object.fromEntries(Object.entries(secrets).map(([k, v]) => [k, v ? 'set' : 'not set'])) };
}

/** Host only, so an API key in a URL path is never shown. */
export function hostOf(url) {
  try {
    return new URL(url).host;
  } catch {
    return 'unknown';
  }
}
