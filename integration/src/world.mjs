// Builds the whole system on the local chain: contracts, a registered merchant, a funded owner,
// the real merchant server, and (per case) a real engine with its real HTTP API.
// The only code written here is wiring. Engine, merchant and contracts are used as they are.
import { createServer } from 'node:http';
import { ROOT, ONE, abis, deployAll, startAnvil, Contract, Wallet, JsonRpcProvider } from './chain.mjs';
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
import { Merchant } from '../../merchant/src/merchant.js';

export const MERCHANT_NAME = 'Acme Data Ltd';
export const CHAIN_ID = 31337;
export const ENGINE_OPTIONS = { pollMs: 250, stuckAfterMs: 60_000, giveUpAfterMs: 120_000, maxReplacements: 2, confirmations: 2, finalityFallbackMs: 5000 };

export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function buildWorld() {
  const anvil = await startAnvil();
  const dep = await deployAll(anvil.url);
  const A = abis();
  const provider = new JsonRpcProvider(anvil.url, undefined, { staticNetwork: true });

  const owner = Wallet.createRandom().connect(provider);
  const payee = Wallet.createRandom().connect(provider);
  const attacker = Wallet.createRandom().connect(provider);
  for (const w of [owner, payee, attacker]) await dep.fund(w.address);

  const token = new Contract(dep.token, A.token, owner);
  const vaultOwner = new Contract(dep.vault, A.vault, owner);
  const vaultRead = new Contract(dep.vault, A.vault, provider);
  const registryPayee = new Contract(dep.registry, A.registry, payee);

  // The merchant registers its name, the owner funds the vault. Same calls an app would make.
  await (await registryPayee.register(nameHash(MERCHANT_NAME), MERCHANT_NAME)).wait();
  await (await token.mint(owner.address, 1_000n * ONE)).wait();
  await (await token.approve(dep.vault, 2n ** 255n)).wait();
  await (await vaultOwner.deposit(500n * ONE)).wait();

  // The real merchant, on its own port, reading receipts from the chain through the engine's client.
  const mrpc = new Rpc({ primary: provider });
  const mvault = new VaultClient({ address: dep.vault, chainId: CHAIN_ID, rpc: mrpc });
  const merchant = new Merchant({ vault: mvault, config: { name: MERCHANT_NAME, payee: payee.address, chainId: CHAIN_ID, token: dep.token, ttlSeconds: 600, attacker: attacker.address } });
  const mserver = merchant.server();
  await new Promise((r) => mserver.listen(0, '127.0.0.1', r));
  const merchantUrl = `http://127.0.0.1:${mserver.address().port}`;

  const world = {
    anvil, provider, owner, payee, attacker, token, vaultOwner, vaultRead, A, dep, merchant, merchantUrl,
    ONE,
    actors: [],
    async chainNow() {
      return (await provider.getBlock('latest')).timestamp;
    },
    async jump(seconds) {
      await provider.send('evm_increaseTime', [seconds]);
      await provider.send('evm_mine', []);
    },
    async mine(n) {
      await provider.send('anvil_mine', ['0x' + n.toString(16)]);
    },
    async tokenBalance(addr) {
      return BigInt(await this.token.balanceOf(addr));
    },
    async vaultBalance() {
      return BigInt(await this.vaultRead.balanceOf(owner.address));
    },
    async events(name, ...filterArgs) {
      return this.vaultRead.queryFilter(this.vaultRead.filters[name](...filterArgs), 0, 'latest');
    },
    async close() {
      for (const a of world.actors) await a.close().catch(() => {});
      await new Promise((r) => mserver.close(r));
      await anvil.stop();
    },
  };
  return world;
}

/**
 * A fresh agent key with its own rules and its own real engine and HTTP API.
 * Each case gets its own agent, so budgets and nonces never leak between cases.
 */
export async function newActor(world, { rules = {}, allow = [world.payee.address], storeFile = null, wrapProvider = true, engineOptions = {} } = {}) {
  const now = await world.chainNow();
  const r = {
    dailyBudget: 5n * ONE,
    perPaymentCap: 1n * ONE,
    approvalThreshold: 500_000n,
    expiry: BigInt(now + 86_400),
    ...rules,
  };
  const wallet = Wallet.createRandom();
  await world.dep.fund(wallet.address);
  await (await world.vaultOwner.setAgent(wallet.address, r)).wait();
  for (const p of allow) await (await world.vaultOwner.setPayeeAllowed(wallet.address, p, true)).wait();
  return buildEngine(world, wallet, { storeFile, engineOptions, rules: r });
}

export async function buildEngine(world, wallet, { storeFile = null, engineOptions = {}, rules = null, store = null } = {}) {
  const inner = new JsonRpcProvider(world.anvil.url, undefined, { staticNetwork: true });
  const p = probe(inner);
  const rpc = new Rpc({ primary: p.provider });
  const vault = new VaultClient({ address: world.dep.vault, chainId: CHAIN_ID, rpc });
  const st = store ?? new Store({ file: storeFile });
  const chaos = new Chaos();
  const engine = new TxEngine({ rpc, wallet, vault, chainId: CHAIN_ID, store: st, options: { ...ENGINE_OPTIONS, ...engineOptions }, chaos });
  const registry = new RegistryClient({ address: world.dep.registry, rpc, fromBlock: 0 });
  const vaultEvents = new VaultEvents({ vault, rpc, fromBlock: 0 });
  const config = {
    chainId: CHAIN_ID,
    explorer: 'http://localhost (local test chain)',
    vault: world.dep.vault,
    registry: world.dep.registry,
    token: world.dep.token,
    backend: 'live',
    merchantUrl: world.merchantUrl,
    merchantName: MERCHANT_NAME,
    merchantPayee: world.payee.address,
    agent: wallet.address,
    rpcHosts: { primary: world.anvil.url },
    corsOrigin: '*',
  };
  const api = new EngineApi({ engine, rpc, chaos, vaultEvents, registry, config, services: {} });
  const server = api.server();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;

  const actor = {
    wallet, agent: wallet.address, engine, rpc, vault, store: st, probe: p, base, rules, registry, vaultEvents,
    async call(method, path, body) {
      const res = await fetch(base + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
      const text = await res.text();
      return { status: res.status, json: text ? JSON.parse(text) : null };
    },
    /** POST the payment through the real HTTP API and wait until the engine says confirmed or failed. */
    async pay(body, { timeoutMs = 60_000 } = {}) {
      const res = await actor.call('POST', '/api/payments', body);
      if (res.status !== 202) throw new Error(`POST /api/payments returned ${res.status}: ${JSON.stringify(res.json)}`);
      return actor.waitPayment(body.idempotencyKey, { timeoutMs });
    },
    async waitPayment(key, { timeoutMs = 60_000 } = {}) {
      const t0 = Date.now();
      for (;;) {
        const g = await actor.call('GET', `/api/payments/${key}`);
        if (g.status === 200 && ['confirmed', 'failed'].includes(g.json.state)) return g.json;
        if (Date.now() - t0 > timeoutMs) throw new Error(`payment ${key} not finished after ${timeoutMs} ms, last view: ${JSON.stringify(g.json)}`);
        await sleep(200);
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

export const body = (over) => ({
  owner: undefined, // filled by the case
  ...over,
});
