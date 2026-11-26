// Test harness: a mock chain, an owner with an agent and an allowlisted registered payee, and an
// engine wired to a fake clock whose sleep mines one block.
import { Wallet, getAddress } from 'ethers';
import { MockProvider } from '../src/mock/mock-provider.js';
import { Rpc } from '../src/rpc.js';
import { VaultClient } from '../src/vault.js';
import { TxEngine } from '../src/tx-engine.js';
import { Store } from '../src/store.js';
import { nameHash } from '../src/names.js';
import { idempotencyKeyFor } from '../src/keys.js';

export const OWNER = getAddress('0x2222222222222222222222222222222222222222');
export const PAYEE = getAddress('0x3333333333333333333333333333333333333333');
export const PAYEE_NAME = 'Acme Data Ltd';
export const MERCHANT_URL = 'http://127.0.0.1:0';

let seq = 0;
export function payInput(over = {}) {
  seq += 1;
  return {
    owner: OWNER,
    payee: PAYEE,
    amount: '250000',
    payeeName: PAYEE_NAME,
    invoiceId: `0x${seq.toString(16).padStart(64, '0')}`,
    reason: `test payment ${seq}`,
    idempotencyKey: idempotencyKeyFor(`test-run-${seq}`, 'step-1'),
    ...over,
  };
}

export function makeChain(providerOptions = {}, { setup = true } = {}) {
  const provider = new MockProvider(providerOptions);
  const wallet = Wallet.createRandom(); // throwaway test key, never printed
  if (setup) {
    provider.registerDirect(PAYEE, nameHash(PAYEE_NAME), PAYEE_NAME);
    provider.vault.deposit(OWNER, 100_000_000n);
    provider.vault.setAgent(OWNER, wallet.address, {
      dailyBudget: 20_000_000n,
      perPaymentCap: 5_000_000n,
      approvalThreshold: 1_000_000n,
      expiry: BigInt(provider.time + 86400 * 30),
    });
    provider.vault.setPayeeAllowed(OWNER, wallet.address, PAYEE, true);
  }
  return { provider, wallet };
}

export function makeEngine({ provider, wallet, store = new Store(), options = {}, sleep, chaos = null, onEvent = null } = {}) {
  const clock = { t: 1_795_000_000_000, now() { return this.t; } };
  const rpc = new Rpc({ primary: provider });
  const vault = new VaultClient({ address: provider.vault.address, chainId: Number(provider.chainId), rpc });
  const engine = new TxEngine({
    rpc,
    wallet,
    vault,
    chainId: Number(provider.chainId),
    store,
    clock,
    sleep:
      sleep ??
      (async (ms) => {
        clock.t += ms;
        provider.mine();
      }),
    options: { pollMs: 2000, stuckAfterMs: 20_000, maxReplacements: 3, giveUpAfterMs: 3_600_000, ...options },
    chaos,
    onEvent,
  });
  const engineFor = (w) =>
    new TxEngine({
      rpc,
      wallet: w,
      vault,
      chainId: Number(provider.chainId),
      store,
      clock,
      sleep: engine.sleep,
      options: { pollMs: 2000, stuckAfterMs: 20_000, maxReplacements: 3, giveUpAfterMs: 3_600_000, ...options },
    });
  return { engine, rpc, vault, clock, store, engineFor };
}

export const hang = () => new Promise(() => {}); // a process that died: never resolves

// ---- full HTTP stack on the mock chain
import { Chaos } from '../src/chaos.js';
import { RegistryClient } from '../src/registry.js';
import { VaultEvents } from '../src/vault-events.js';
import { EngineApi } from '../src/http.js';

export async function makeApp({ providerOptions = {}, services = {}, withRegistry = true, engineOptions = {} } = {}) {
  const { provider, wallet } = makeChain(providerOptions);
  const chaos = new Chaos();
  const e = makeEngine({ provider, wallet, chaos, options: engineOptions });
  const registry = withRegistry ? new RegistryClient({ address: provider.registry.address, rpc: e.rpc, fromBlock: 0 }) : null;
  const vaultEvents = new VaultEvents({ vault: e.vault, rpc: e.rpc, fromBlock: 0 });
  const config = {
    chainId: 44005,
    explorer: 'https://explorer-test.qday.info',
    vault: provider.vault.address,
    registry: provider.registry.address,
    token: provider.vault.tokenAddress,
    backend: 'mock',
    merchantUrl: 'http://127.0.0.1:8788',
    merchantName: PAYEE_NAME,
    merchantPayee: PAYEE,
    agent: wallet.address,
    rpcHosts: { primary: 'mock (simulated)' },
    corsOrigin: '*',
  };
  const api = new EngineApi({ engine: e.engine, rpc: e.rpc, chaos, vaultEvents, registry, config, services });
  const server = api.server();
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, body) => {
    const res = await fetch(base + path, { method, headers: body ? { 'Content-Type': 'application/json' } : {}, body: body ? JSON.stringify(body) : undefined });
    const text = await res.text();
    return { status: res.status, headers: res.headers, json: text ? JSON.parse(text) : null };
  };
  return { ...e, provider, wallet, chaos, api, registry, vaultEvents, config, server, base, call, close: () => new Promise((r) => server.close(r)) };
}
