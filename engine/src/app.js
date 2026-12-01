// Wires a config into a running engine: live (real RPC) or mock (a simulated chain, loudly labelled).
import { JsonRpcProvider, Wallet, getAddress } from 'ethers';
import { LogReader } from 'parapet-sdk';
import { Rpc } from './rpc.js';
import { VaultClient } from './vault.js';
import { RegistryClient } from './registry.js';
import { VaultEvents } from './vault-events.js';
import { Store } from './store.js';
import { Chaos } from './chaos.js';
import { TxEngine } from './tx-engine.js';
import { EngineApi } from './http.js';
import { RedTeam } from './redteam.js';
import { ProofFeed } from './proof.js';
import { ShieldService } from './shield.js';
import { Notifier, NotifyWatcher } from './notify.js';
import { Relayer } from './relayer.js';
import { lookalikeAddress, transferLog } from 'parapet-sdk/mock';
import { hostOf } from './config.js';
import { nameHash } from './names.js';
import { MockProvider } from './mock/mock-provider.js';
import { Merchant } from '../../merchant/src/merchant.js';
import { AgentRunner } from '../../agent/src/runner.js';
import { createLlm } from '../../agent/src/llm.js';
import { checkPayee } from './payee-check.js';
import { PayeeKeysClient } from './payee-keys.js';
import { PqAttestations } from './pq-attest.js';

export const MOCK_OWNER = getAddress('0x2222222222222222222222222222222222222222');
const MOCK_PAYEE = getAddress('0x3333333333333333333333333333333333333333');
const MOCK_VAULT = '0x1111111111111111111111111111111111111111';
const MOCK_REGISTRY = '0x7777777777777777777777777777777777777777';

/** HTTPS polling only, no WebSocket. One request per call, some nodes reject batches. */
export const defaultProviderFactory = (url, chainId) => new JsonRpcProvider(url, chainId, { staticNetwork: true, batchMaxCount: 1 });

/**
 * @param {{config: ReturnType<import('./config.js').loadConfig>, providerFactory?: Function, log?: Function, realTimers?: boolean}} o
 */
export async function buildApp({ config, providerFactory = defaultProviderFactory, log = () => {}, mockMineMs = 150, explorerFetch = globalThis.fetch, notifyFetch = globalThis.fetch, webpushOptions = {} }) {
  const live = config.mode === 'live';
  const clock = { now: () => Date.now() };
  let provider;
  let secondary = null;
  let mock = null;
  let wallet;
  if (live) {
    provider = providerFactory(config.rpc, config.chainId);
    if (config.rpcSecondary) secondary = providerFactory(config.rpcSecondary, config.chainId);
    wallet = new Wallet(config.secrets.agentPrivateKey);
  } else {
    mock = new MockProvider({
      chainId: config.chainId,
      vaultAddress: config.vault ?? MOCK_VAULT,
      registryAddress: config.registry ?? MOCK_REGISTRY,
      tokenAddress: config.token ?? '0x456569838f1d43009A91ebA4263147Afd7233483',
    });
    provider = mock;
    wallet = config.secrets.agentPrivateKey ? new Wallet(config.secrets.agentPrivateKey) : Wallet.createRandom();
  }
  const rpc = new Rpc({ primary: provider, secondary, retry: live ? { attempts: config.rpcRetryAttempts, baseMs: config.rpcRetryBaseMs } : { attempts: 1 } });
  // Explorer first for long histories, RPC for the newest blocks and as the fallback. Mock mode has no explorer.
  const logReader = new LogReader({ rpc, explorerUrl: live && config.explorerLogs === 'on' ? config.explorer : null, fillBlocks: config.explorerFillBlocks, retry: { attempts: 3 }, fetch: explorerFetch, log });
  const vaultAddress = live ? config.vault : mock.vault.address;
  const registryAddress = live ? config.registry : mock.registry.address;
  const tokenAddress = live ? config.token : mock.vault.tokenAddress;
  const vault = new VaultClient({ address: vaultAddress, chainId: config.chainId, rpc });
  const registry = new RegistryClient({ address: registryAddress, rpc, fromBlock: live ? config.registryDeployBlock : 0, logReader, movedWindowHours: config.movedWindowHours });
  const vaultEvents = new VaultEvents({ vault, rpc, fromBlock: live ? config.vaultDeployBlock : 0, logReader });
  const store = new Store({ file: config.engineStateFile });
  const chaos = new Chaos();
  const engineOptions = live
    ? { txType: config.txType, finalityMode: config.finalityMode, confirmations: config.confirmations, finalityFallbackMs: config.finalityFallbackMs, pollMs: config.pollMs }
    : { txType: config.txType, finalityMode: 'confirmations', confirmations: 2, pollMs: 200, stuckAfterMs: 60_000 };
  const nc = config.notify;
  const notifier = new Notifier({
    config: { webhookUrl: config.secrets.webhookUrl, webhookFormat: nc.webhookFormat, telegramChatId: nc.telegramChatId, resendKey: config.secrets.resendApiKey, resendUrl: nc.resendUrl, emailTo: nc.emailTo, emailFrom: nc.emailFrom, vapid: { publicKey: nc.vapidPublicKey, privateKey: config.secrets.vapidPrivateKey, subject: nc.vapidSubject }, appUrl: nc.appUrl, ratePerHour: nc.ratePerHour, blockGroupMs: nc.blockGroupMs, allowLocalPush: nc.allowLocalPush },
    store,
    clock,
    fetch: notifyFetch,
    webpushOptions,
    log,
    lookupPayee: async (a) => {
      try {
        return (await registry.registrations()).find((r) => r.payee === a)?.displayName ?? null;
      } catch {
        return null;
      }
    },
  });
  const mkEngine = (w) => new TxEngine({ rpc, wallet: w, vault, chainId: config.chainId, store, clock, options: engineOptions, chaos, log, onEvent: (e) => notifier.onEngineEvent(e) });
  const engine = mkEngine(wallet);

  const merchantPayee = config.merchantPayee ?? (live ? null : MOCK_PAYEE);
  const proof = new ProofFeed({ store, vaultEvents, config: { chainId: config.chainId, explorer: config.explorer, vault: live ? config.vault : mock.vault.address, backend: live ? 'live' : 'mock', proofDir: config.proofDir }, clock });
  const llm = createLlm({ env: { GROQ_API_KEY: config.secrets.groqApiKey ?? undefined, GROQ_MODEL: config.groqModel ?? undefined }, mock: config.mockLlm });
  const runner = new AgentRunner({
    engine,
    vault,
    payeeChecker: ({ name, address }) => checkPayee({ registry, name, address, pq: null }),
    llm,
    store,
    signer: wallet,
    relay: (b) => (relayer ? relayer.relay(b) : Promise.reject(new Error('no relayer'))), // `relayer` is created below, before any run starts
    config: { chainId: config.chainId, vault: vaultAddress, gasless: config.agentGasless, token: tokenAddress, agent: wallet.address, maxPerPurchase: config.maxPerPurchase, approvalWaitMs: config.approvalWaitMs, ...(live ? {} : { pollMs: 300 }) },
  });
  const redteam = merchantPayee
    ? new RedTeam({
        engine,
        engineFactory: mkEngine,
        vault,
        rpc,
        registry,
        wallet,
        agentRunner: runner,
        config: { backend: live ? 'live' : 'mock', explorer: config.explorer, merchantPayee, merchantName: config.merchantName, merchantUrl: config.merchantUrl, fundWei: config.redteamFundWei },
        clock,
        sleep: live ? undefined : (ms) => new Promise((r) => setTimeout(r, Math.min(ms, 300))),
        onResult: (out) => proof.recordRedTeam(out),
      })
    : null;

  // A mock chain needs a world to run in: an owner with a deposit, this agent, an allowlisted registered merchant,
  // and the red team key authorised with a short expiry. All of it is simulated.
  const movedExample = { name: 'Demo Moved Name Ltd (simulated)', oldPayee: getAddress('0x7a3b9c01d4e85f6a2b9c0d1e3f4a5b6c7d8e9f01'), newPayee: getAddress('0x7a3b9c01d4e85f6a2b9c0d1e3f4a5b6c7d8e9f02'), note: 'A simulated name that moved to a new address 4 hours ago' };
  let merchant = null;
  let merchantServer = null;
  if (!live) {
    mock.registerDirect(merchantPayee, nameHash(config.merchantName), config.merchantName);
    // Simulated demo for the "name moved recently" line: a clearly labelled name that changed address a few hours ago.
    mock.registerDirect(movedExample.oldPayee, nameHash(movedExample.name), movedExample.name);
    mock.transferDirect(movedExample.oldPayee, nameHash(movedExample.name), movedExample.newPayee);
    mock.time += 4 * 3600; // the next block the mock mines is 4 hours after the move
    mock.vault.deposit(MOCK_OWNER, 3_000_000n);
    const rules = { dailyBudget: 3_000_000n, perPaymentCap: 1_000_000n, approvalThreshold: 500_000n, expiry: BigInt(mock.time + 30 * 86400) };
    mock.vault.setAgent(MOCK_OWNER, wallet.address, rules);
    mock.vault.setPayeeAllowed(MOCK_OWNER, wallet.address, merchantPayee, true);
    if (redteam) mock.vault.setAgent(MOCK_OWNER, redteam.expiredWallet.address, { ...rules, dailyBudget: 500_000n, perPaymentCap: 100_000n, approvalThreshold: 50_000n, expiry: BigInt(mock.time + 60) });
    merchant = new Merchant({ vault, clock, store: new Store({ file: config.merchantStateFile }), config: { name: config.merchantName, payee: merchantPayee, chainId: config.chainId, token: tokenAddress, corsOrigin: config.corsOrigin } });
    merchantServer = merchant.server();
  }

  // Post-quantum payee statements switch on only when a PayeeKeys contract address is configured.
  const pq = config.payeeKeys ? new PqAttestations({ keys: new PayeeKeysClient({ address: config.payeeKeys, rpc }), store, registry: registryAddress, chainId: config.chainId, clock }) : null;
  const shield = new ShieldService({ registry, vault, vaultEvents, logReader, rpc, token: tokenAddress, config: { historyBlocks: config.shieldHistoryBlocks, tokenDeployBlock: config.tokenDeployBlock, vaultDeployBlock: live ? config.vaultDeployBlock : 0 }, clock });
  let shieldExamples = null;
  if (!live) {
    // Simulated world for the Shield demo: the owner's allowlist event, one real payment, and a zero value poison transfer from an imitation of the merchant.
    const poison = lookalikeAddress(merchantPayee);
    mock.emitDirect(mock.vault.address, mock.vault.setPayeeAllowed(MOCK_OWNER, wallet.address, merchantPayee, true));
    mock.blockNumber += 1;
    mock.logs.push(transferLog({ token: tokenAddress, from: MOCK_OWNER, to: merchantPayee, amount: 250_000n, blockNumber: mock.blockNumber, txHash: `0x${'5a'.repeat(32)}` }));
    mock.blockNumber += 1;
    mock.logs.push(transferLog({ token: tokenAddress, from: poison, to: MOCK_OWNER, amount: 0n, blockNumber: mock.blockNumber, txHash: `0x${'5b'.repeat(32)}` }));
    shieldExamples = { owner: MOCK_OWNER, registered: { address: merchantPayee, name: config.merchantName }, poison: { address: poison, note: 'A simulated imitation of the merchant that sent the owner a zero value transfer' }, unknown: { address: getAddress('0x91c4e0b7d2a35f68c1e9047ab3d5f2860c4e19ab') } };
  }
  // Gasless relayer: on only when RELAYER_KEY is set (live) or always in mock mode, with a throwaway key. It is never the agent's wallet.
  const relayerWallet = config.secrets.relayerPrivateKey ? new Wallet(config.secrets.relayerPrivateKey) : live ? null : Wallet.createRandom();
  if (relayerWallet && relayerWallet.address === wallet.address) throw new Error('RELAYER_KEY must be a different wallet from the agent key.');
  const relayer = relayerWallet
    ? new Relayer({ wallet: relayerWallet, vault, rpc, chainId: config.chainId, token: tokenAddress, store, clock, log, options: { ...config.relayer, txType: config.txType, ...(live ? {} : { pollMs: 100, waitMs: 20_000 }) } })
    : null;
  const apiConfig = {
    chainId: config.chainId,
    explorer: config.explorer,
    vault: vaultAddress,
    registry: registryAddress,
    token: tokenAddress,
    backend: live ? 'live' : 'mock',
    merchantUrl: config.merchantUrl,
    merchantName: config.merchantName,
    merchantPayee,
    agent: wallet.address,
    relayer: relayer ? { enabled: true, address: relayer.address, simulated: !live } : { enabled: false },
    mockOwner: live ? undefined : MOCK_OWNER,
    movedExample: live ? undefined : movedExample,
    rpcHosts: { primary: live ? hostOf(config.rpc) : 'mock (simulated)', secondary: config.rpcSecondary ? hostOf(config.rpcSecondary) : undefined },
    corsOrigin: config.corsOrigin,
    ...(shieldExamples ? { shield: { simulated: true, historyBlocks: config.shieldHistoryBlocks, examples: shieldExamples } } : { shield: { simulated: false, historyBlocks: config.shieldHistoryBlocks } }),
    logs: { mode: logReader.explorerUrl ? 'explorer-first' : 'rpc', fillBlocks: config.explorerFillBlocks, explorerHost: logReader.explorerUrl ? hostOf(logReader.explorerUrl) : null },
  };
  const services = { agent: runner, ...(redteam ? { redteam } : {}) };
  const api = new EngineApi({ engine, rpc, chaos, vaultEvents, registry, proof, shield, notifier, pq, relayer, config: apiConfig, services });
  const notifyWatcher = new NotifyWatcher({ notifier, vaultEvents, vault, logReader, registry, engineStore: store, owners: nc.owners, keyExpiryHours: nc.keyExpiryHours, ownerCheckMs: nc.ownerCheckMs, vaultDeployBlock: live ? config.vaultDeployBlock : 0, clock, log });
  const engineServer = api.server();
  let miner = null;

  const listen = (srv, port) => new Promise((res, rej) => { srv.once('error', rej); srv.listen(port, config.host, () => res(srv.address().port)); });
  return {
    config, engine, runner, redteam, proof, api, logReader, shield, notifier, relayer, notifyWatcher, registry, vaultEvents, store, rpc, provider, mock, merchant, wallet,
    async start() {
      if (live) {
        const n = await engine.recover();
        if (n > 0) log(`resumed ${n} unfinished payment(s) from the state file`);
      } else {
        miner = setInterval(() => mock.mine(), mockMineMs);
        miner.unref?.();
      }
      if (Object.values(notifier.enabled()).some(Boolean)) notifyWatcher.start(nc.pollMs); // only poll when someone is listening
      const enginePort = await listen(engineServer, config.enginePort);
      const merchantPort = merchantServer ? await listen(merchantServer, config.merchantPort) : null;
      return { enginePort, merchantPort };
    },
    async stop() {
      if (miner) clearInterval(miner);
      notifyWatcher.stop();
      await Promise.race([engine.idle(), new Promise((r) => setTimeout(r, 10_000))]); // state is persisted either way
      await Promise.all([engineServer, merchantServer].filter(Boolean).map((s) => new Promise((r) => s.close(r))));
    },
  };
}
