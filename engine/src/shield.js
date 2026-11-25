// Payee Shield service (T2.19). Gathers what is known about an owner (the registry, the approved list from vault events,
// the token transfer history) and hands it to the pure `shieldCheck` in the SDK. Every source that cannot be read is left
// out, and the result says so in `coverage` and `notes`, so a check never claims more than it looked at.
// History comes through the explorer first log reader (T2.16), RPC filling the newest blocks and as the fallback.
import { getAddress, id, zeroPadValue } from 'ethers';
import { shieldCheck } from 'parapet-sdk';
import { AppError } from './util.js';
import { sortLogs } from './logs.js';

const TRANSFER_TOPIC = id('Transfer(address,address,uint256)');
const topicOf = (a) => zeroPadValue(a, 32);
const fromTopic = (t) => getAddress(`0x${String(t).slice(-40)}`);

export class ShieldService {
  /**
   * @param {object} o
   * @param {import('./registry.js').RegistryClient|null} o.registry
   * @param {import('./vault.js').VaultClient} o.vault
   * @param {import('./vault-events.js').VaultEvents|null} o.vaultEvents
   * @param {import('parapet-sdk').LogReader} o.logReader
   * @param {import('./rpc.js').Rpc} o.rpc
   * @param {string} o.token tUSD8 address
   * @param {{historyBlocks?: number, tokenDeployBlock?: number|null, vaultDeployBlock?: number}} [o.config]
   */
  constructor({ registry, vault, vaultEvents = null, logReader, rpc, token, config = {}, clock = { now: () => Date.now() } }) {
    Object.assign(this, { registry, vault, vaultEvents, logReader, rpc, clock });
    this.token = token ? getAddress(token) : null;
    this.historyBlocks = config.historyBlocks ?? 500_000;
    this.tokenDeployBlock = config.tokenDeployBlock ?? null;
    this.vaultDeployBlock = config.vaultDeployBlock ?? 0;
    this.allowedTopic = vault.iface.getEvent('PayeeAllowed').topicHash;
  }

  async check({ address, owner, name }) {
    let a;
    try {
      a = getAddress(String(address).toLowerCase());
    } catch {
      throw new AppError('invalid_request', 'address must be a valid address.');
    }
    let o;
    if (owner !== undefined && owner !== null && owner !== '') {
      try {
        o = getAddress(String(owner).toLowerCase());
      } catch {
        throw new AppError('invalid_request', 'owner must be a valid address.');
      }
    }
    if (name !== undefined && name !== null && String(name).length > 200) throw new AppError('invalid_request', 'name is too long.');

    const sources = { registry: null, allowlist: null, history: null };
    const ctx = { owner: o, name: name ? String(name) : undefined };
    ctx.registry = await this._registry();
    if (ctx.registry) sources.registry = 'registry';
    let lookedBack = null;
    if (o) {
      ctx.allowlist = await this._allowlist(o, sources);
      const h = await this._history(o, sources);
      if (h) {
        ctx.history = h.history;
        lookedBack = h.lookedBack;
        ctx.known = await this._known(o, h.history);
      } else {
        ctx.known = await this._known(o, null);
      }
    }
    const result = shieldCheck(a, ctx);
    return { ...result, owner: o ?? null, checkedAt: Math.floor(this.clock.now() / 1000), lookedBack, sources };
  }

  async _registry() {
    if (!this.registry) return undefined;
    try {
      return (await this.registry.registrations()).map((r) => ({ address: r.payee, displayName: r.displayName, nameHash: r.nameHash }));
    } catch {
      return undefined;
    }
  }

  /** The owner's approved list, replayed from PayeeAllowed events. */
  async _allowlist(owner, sources) {
    try {
      const r = await this.logReader.read({ address: this.vault.address, topics: [this.allowedTopic, topicOf(owner)], fromBlock: this.vaultDeployBlock, toBlock: 'latest' });
      sources.allowlist = r.source;
      const state = new Map();
      for (const l of sortLogs(r.logs)) {
        const p = this.vault.iface.parseLog({ topics: [...l.topics], data: l.data });
        if (p?.name === 'PayeeAllowed') state.set(`${p.args.agent}:${p.args.payee}`, Boolean(p.args.allowed));
      }
      return [...new Set([...state].filter(([, v]) => v).map(([k]) => k.split(':')[1]))];
    } catch {
      return undefined;
    }
  }

  /** Token transfers to and from the owner over the look-back window. */
  async _history(owner, sources) {
    if (!this.token) return null;
    try {
      const head = await this.rpc.getBlockNumber();
      const fromBlock = Math.max(this.tokenDeployBlock ?? 0, head - this.historyBlocks, 0);
      const ot = topicOf(owner);
      const [inbound, outbound] = await Promise.all([
        this.logReader.read({ address: this.token, topics: [TRANSFER_TOPIC, null, ot], fromBlock, toBlock: head }),
        this.logReader.read({ address: this.token, topics: [TRANSFER_TOPIC, ot], fromBlock, toBlock: head }),
      ]);
      sources.history = inbound.source === 'explorer+rpc' && outbound.source === 'explorer+rpc' ? 'explorer+rpc' : 'rpc';
      const seen = new Set();
      const history = [];
      for (const l of [...inbound.logs, ...outbound.logs]) {
        const k = `${l.transactionHash}:${l.index}`;
        if (seen.has(k) || l.topics.length < 3) continue;
        seen.add(k);
        history.push({ from: fromTopic(l.topics[1]), to: fromTopic(l.topics[2]), amount: BigInt(l.data === '0x' ? 0 : l.data).toString(), blockNumber: Number(l.blockNumber), txHash: l.transactionHash });
      }
      return { history, lookedBack: { fromBlock, toBlock: head, blocks: head - fromBlock + 1 } };
    } catch {
      return null;
    }
  }

  /** Addresses the owner has paid: executed vault payments and plain token transfers out (not deposits into the vault). */
  async _known(owner, history) {
    const out = new Map();
    for (const h of history ?? []) {
      if (h.from === owner && h.to !== this.vault.address && BigInt(h.amount) > 0n) out.set(h.to, { address: h.to, label: null });
    }
    if (this.vaultEvents) {
      try {
        for (const r of await this.vaultEvents.list({ owner, reasonNames: [], limit: 500 })) if (r.status === 'Executed') out.set(r.payee, { address: r.payee, label: null });
      } catch {
        /* the vault index is optional here */
      }
    }
    return [...out.values()];
  }
}
