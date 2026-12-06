// Builds the whole system: contracts, a registered merchant, a funded owner, the real merchant
// server, and (per case) a real engine with its real HTTP API.
// The same world code serves two modes. Local: a fresh anvil chain with everything deployed by us.
// Live (src/live.mjs): the deployed contracts on the real testnet, same cases, tiny amounts.
// The only code written here is wiring. Engine, merchant and contracts are used as they are.
import { ONE, abis, deployAll, startAnvil, Contract, Wallet, JsonRpcProvider } from './chain.mjs';
import { probe } from './probe.mjs';
import { Rpc } from '../../engine/src/rpc.js';
import { VaultClient } from '../../engine/src/vault.js';
import { RegistryClient } from '../../engine/src/registry.js';
import { VaultEvents } from '../../engine/src/vault-events.js';
import { TxEngine } from '../../engine/src/tx-engine.js';
import { EngineApi } from '../../engine/src/http.js';
import { Chaos } from '../../engine/src/chaos.js';
import { Store } from '../../engine/src/store.js';
import { nameHash } from '../../engine/src/names.js';
import { LogReader, rpcChunks } from '../../sdk/src/log-reader.js';
import { Merchant } from '../../merchant/src/merchant.js';

export const MERCHANT_NAME = 'Acme Data Ltd'; // local mode. Live mode makes a unique name per run.
export const CHAIN_ID = 31337;
export const LOCAL_UNIT = 50_000n; // 0.05 tUSD8. Every amount in the cases is a multiple of the unit.
export const ENGINE_OPTIONS = { pollMs: 250, stuckAfterMs: 60_000, giveUpAfterMs: 120_000, maxReplacements: 2, confirmations: 2, finalityFallbackMs: 5000 };

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/** A wallet that only ever sends legacy (type 0) transactions, as decided for QDay, and reports each hash. */
export class LegacyWallet extends Wallet {
  constructor(key, provider, hooks = {}) {
    super(key, provider);
    this.hooks = hooks;
  }

  async sendTransaction(tx) {
    const gasPrice = tx.gasPrice ?? (await this.hooks.gasPrice?.()) ?? undefined;
    const resp = await super.sendTransaction({ ...tx, type: 0, ...(gasPrice === undefined ? {} : { gasPrice }) });
    this.hooks.noteTx?.(resp.hash, { label: 'owner or helper transaction', to: tx.to });
    return resp;
  }
}

/**
 * Everything both modes share. `provider` reads the chain, `owner` and `payee` are LegacyWallets,
 * `dep` holds the three contract addresses, `unit` is the base amount every case is built from.
 */
export async function assembleWorld({ eventsFrom, provider, owner, payee, attacker, dep, A, merchantName, unit, live, fromBlock, registryFromBlock = fromBlock, explorer = null, anvil = null, hooks, chainId, merchantTtl = 600 }) {
  const token = new Contract(dep.token, A.token, owner);
  const vaultOwner = new Contract(dep.vault, A.vault, owner);
  const vaultRead = new Contract(dep.vault, A.vault, provider);

  // The real merchant, on its own port, reading receipts from the chain through the engine's client.
  const mrpc = new Rpc({ primary: provider });
  const mvault = new VaultClient({ address: dep.vault, chainId, rpc: mrpc });
  const catalog = [
    { resource: 'market-brief', price: String(5n * unit), title: 'Weekly market brief', memo: 'Weekly market brief' },
    { resource: 'price-feed', price: String(2n * unit), title: 'Spot price snapshot', memo: 'Spot price snapshot' },
    { resource: 'risk-report', price: String(10n * unit), title: 'Counterparty risk report', memo: 'Counterparty risk report' },
  ];
  const merchant = new Merchant({ vault: mvault, config: { name: merchantName, payee: payee.address, chainId, token: dep.token, ttlSeconds: merchantTtl, attacker: attacker.address, catalog } });
  const mserver = merchant.server();
  await new Promise((r) => mserver.listen(0, '127.0.0.1', r));
  const merchantUrl = `http://127.0.0.1:${mserver.address().port}`;

  const world = {
    live, eventsFrom: eventsFrom ?? fromBlock, chainId, anvil, provider, owner, payee, attacker, token, vaultOwner, vaultRead, A, dep, merchant, merchantUrl, merchantName,
    ONE, unit, fromBlock, registryFromBlock, explorer, hooks,
    defaultDaily: live ? 400n * unit : 100n * unit, // per agent per UTC day
    actors: [],
    runReceipts: new Set(), // receipt ids of payments this run saw executed
    throwaways: [], // wallets made for one case, swept back to the owner when live
    closeHooks: [],
    txlog: [], // every transaction hash this run produced, for the explorer links
    currentCase: null,
    submitted: 0n, // total base units of every payment request sent to the engine or the contract
    submitLimit: null, // set in live mode: the run stops if this would be passed
    noteTx(hash, info = {}) {
      if (!hash || world.txlog.some((t) => t.hash === hash)) return;
      world.txlog.push({ hash, caseId: world.currentCase, ...info });
    },
    guard(amount) {
      world.submitted += BigInt(amount);
      if (world.submitLimit !== null && world.submitted > world.submitLimit) {
        throw new Error(`spend guard: this run would send more than the printed limit of ${world.submitLimit} base units`);
      }
    },
    async chainNow() {
      return (await provider.getBlock('latest')).timestamp;
    },
    /** Make the chain clock pass `ts`. Local: jump the clock. Live: really wait. */
    async pastTimestamp(ts) {
      if (!live) {
        const now = await world.chainNow();
        await provider.send('evm_increaseTime', [Math.max(1, ts - now + 5)]);
        await provider.send('evm_mine', []);
        return;
      }
      for (let i = 0; i < 200; i += 1) {
        if ((await world.chainNow()) > ts) return;
        await sleep(3000);
      }
      throw new Error(`the chain clock did not pass ${ts} within 10 minutes`);
    },
    async mine(n) {
      if (live) throw new Error('mine() is local only');
      await provider.send('anvil_mine', ['0x' + n.toString(16)]);
    },
    async tokenBalance(addr) {
      return BigInt(await token.balanceOf(addr));
    },
    async vaultBalance() {
      return BigInt(await vaultRead.balanceOf(owner.address));
    },
    /** Events of this run, read in pages of at most 1,000 blocks, because QDay limits eth_getLogs to that. A case only asks about
     *  what it just did, so a live run starts at the block it began in, not at the deploy block (hundreds of pages by December). */
    async events(name, ...filterArgs) {
      const f = vaultRead.filters[name](...filterArgs);
      const head = await provider.getBlockNumber();
      return rpcChunks({ getLogs: (q) => vaultRead.queryFilter(f, q.fromBlock, q.toBlock) }, {}, world.eventsFrom, head);
    },
    async fundNative(addr, wei) {
      if (!live) return provider.send('anvil_setBalance', [addr, '0x' + (1000n * 10n ** 18n).toString(16)]);
      await (await owner.sendTransaction({ to: addr, value: wei })).wait();
    },
    async close() {
      for (const a of world.actors) await a.close().catch(() => {});
      for (const h of world.closeHooks) await h().catch(() => {});
      await new Promise((r) => mserver.close(r));
      mserver.closeAllConnections?.();
      if (anvil) await anvil.stop();
    },
  };
  return world;
}

export async function buildWorld() {
  const anvil = await startAnvil();
  const dep = await deployAll(anvil.url);
  const A = abis();
  const provider = new JsonRpcProvider(anvil.url, undefined, { staticNetwork: true });
  const hooks = {};
  const mk = () => new LegacyWallet(Wallet.createRandom().privateKey, provider, hooks);
  const owner = mk();
  const payee = mk();
  const attacker = Wallet.createRandom();
  for (const w of [owner, payee]) await dep.fund(w.address);
  hooks.gasPrice = async () => ((await provider.getFeeData()).gasPrice * 125n) / 100n;

  const world = await assembleWorld({ provider, owner, payee, attacker, dep, A, merchantName: MERCHANT_NAME, unit: LOCAL_UNIT, live: false, fromBlock: 0, hooks, chainId: CHAIN_ID });
  hooks.noteTx = (h, i) => world.noteTx(h, i);
  world.anvil = anvil;

  // The merchant registers its name, the owner funds the vault. Same calls an app would make.
  const registryPayee = new Contract(dep.registry, A.registry, payee);
  await (await registryPayee.register(nameHash(MERCHANT_NAME), MERCHANT_NAME)).wait();
  await (await world.token.mint(owner.address, 1_000n * ONE)).wait();
  await (await world.token.approve(dep.vault, 2n ** 255n)).wait();
  await (await world.vaultOwner.deposit(500n * ONE)).wait();
  return world;
}

/**
 * An agent with its own rules and its own real engine and HTTP API.
 * Local: always a fresh random key. Live: the AGENT_PRIVATE_KEY from .env, unless the case needs a
 * key it will burn (revoke) or a rule the shared key cannot give (exact daily budget, short expiry),
 * which asks for `fresh: true`.
 */
export async function newActor(world, { rules = {}, allow = [world.payee.address], storeFile = null, fresh = false, engineOptions = {}, maxPayments = 4 } = {}) {
  const u = world.unit;
  let wallet;
  if (!world.live || fresh) {
    wallet = new LegacyWallet(Wallet.createRandom().privateKey, world.provider, world.hooks);
    world.throwaways.push(wallet);
    await world.fundNative(wallet.address, world.live ? await world.gasFund(maxPayments) : undefined);
  } else {
    wallet = world.agentWallet;
    await world.ensureAgentGas(maxPayments);
  }
  // The expiry is worked out here, after funding, so a short expiry is not used up by the setup.
  const now = await world.chainNow();
  const r = {
    dailyBudget: world.defaultDaily,
    perPaymentCap: 20n * u,
    approvalThreshold: 10n * u,
    ...rules,
    expiry: typeof rules.expiry === 'function' ? BigInt(rules.expiry(now)) : (rules.expiry ?? BigInt(now + 86_400)),
  };
  await (await world.vaultOwner.setAgent(wallet.address, r)).wait();
  for (const p of allow) {
    if (world.live && (await world.vaultRead.isPayeeAllowed(world.owner.address, wallet.address, p))) continue;
    await (await world.vaultOwner.setPayeeAllowed(wallet.address, p, true)).wait();
    world.allowed?.push({ agent: wallet.address, payee: p });
  }
  return buildEngine(world, wallet, { storeFile, engineOptions, rules: r });
}

export async function buildEngine(world, wallet, { storeFile = null, engineOptions = {}, rules = null, store = null } = {}) {
  const inner = world.live
    ? new JsonRpcProvider(world.rpcUrl, world.chainId, { staticNetwork: true, batchMaxCount: 1 })
    : new JsonRpcProvider(world.anvil.url, undefined, { staticNetwork: true });
  const p = probe(inner);
  const rpc = new Rpc({ primary: p.provider });
  const vault = new VaultClient({ address: world.dep.vault, chainId: world.chainId, rpc });
  const st = store ?? new Store({ file: storeFile });
  const chaos = new Chaos();
  const options = { ...(world.engineOptions ?? ENGINE_OPTIONS), ...engineOptions };
  const engine = new TxEngine({ rpc, wallet, vault, chainId: world.chainId, store: st, options, chaos });
  // Live: the engine's own histories are read explorer first, as engine/src/app.js does. RPC only would take minutes.
  const logReader = world.live ? new LogReader({ rpc, explorerUrl: world.explorer, retry: { attempts: 3 } }) : null;
  const registry = new RegistryClient({ address: world.dep.registry, rpc, fromBlock: world.registryFromBlock, logReader });
  const vaultEvents = new VaultEvents({ vault, rpc, fromBlock: world.fromBlock, logReader });
  const config = {
    chainId: world.chainId,
    explorer: world.explorer ?? 'http://localhost (local test chain)',
    vault: world.dep.vault,
    registry: world.dep.registry,
    token: world.dep.token,
    backend: 'live',
    merchantUrl: world.merchantUrl,
    merchantName: world.merchantName,
    merchantPayee: world.payee.address,
    agent: wallet.address,
    rpcHosts: { primary: world.rpcUrl ?? world.anvil.url },
    corsOrigin: '*',
  };
  const api = new EngineApi({ engine, rpc, chaos, vaultEvents, registry, config, services: {} });
  const server = api.server();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const waitMs = world.live ? 420_000 : 60_000;

  const actor = {
    wallet, agent: wallet.address, engine, rpc, vault, store: st, probe: p, base, rules, registry, vaultEvents,
    async call(method, path, body) {
      if (method === 'POST' && path === '/api/payments' && body?.amount !== undefined) world.guard(body.amount);
      const res = await fetch(base + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
      const text = await res.text();
      return { status: res.status, json: text ? JSON.parse(text) : null };
    },
    /** POST the payment through the real HTTP API and wait until the engine says confirmed or failed. */
    async pay(body, { timeoutMs = waitMs } = {}) {
      const res = await actor.call('POST', '/api/payments', body);
      if (res.status !== 202) throw new Error(`POST /api/payments returned ${res.status}: ${JSON.stringify(res.json)}`);
      return actor.waitPayment(body.idempotencyKey, { timeoutMs });
    },
    async waitPayment(key, { timeoutMs = waitMs } = {}) {
      const t0 = Date.now();
      for (;;) {
        const g = await actor.call('GET', `/api/payments/${key}`);
        if (g.status === 200 && ['confirmed', 'failed'].includes(g.json.state)) {
          for (const at of g.json.attempts ?? []) world.noteTx(at.txHash, { label: 'engine payment' });
          if (g.json.paymentStatus === 'Executed') world.runReceipts.add(g.json.receiptId);
          return g.json;
        }
        if (Date.now() - t0 > timeoutMs) throw new Error(`payment ${key} not finished after ${timeoutMs} ms, last view: ${JSON.stringify(g.json)}`);
        await sleep(world.live ? 1000 : 200);
      }
    },
    async agentNonce() {
      return world.provider.getTransactionCount(wallet.address, 'latest');
    },
    async close() {
      await new Promise((r) => server.close(r));
      server.closeAllConnections?.();
    },
  };
  world.actors.push(actor);
  return actor;
}
