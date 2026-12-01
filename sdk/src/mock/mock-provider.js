// SIMULATED RPC. Implements the slice of the ethers Provider that the engine uses, on top of
// MockVault and MockRegistry. It really parses and checks signed transactions, enforces nonce
// order and the same-nonce replacement rule (new fees at least 10 percent higher), and only mines a
// transaction when its max fee covers the base fee. Nothing here talks to a network.
import { Interface, Transaction, getAddress, ZeroAddress } from 'ethers';
import { VAULT_ABI, REGISTRY_ABI } from '../abi.js';
import { MockRegistry, MockRevert } from './mock-registry.js';
import { MockVault } from './mock-vault.js';

const vaultIface = new Interface(VAULT_ABI);
const regIface = new Interface(REGISTRY_ABI);

function rpcError(message, code = 'NETWORK_ERROR') {
  return Object.assign(new Error(message), { code });
}

export class MockProvider {
  constructor({
    chainId = 44005,
    vaultAddress = '0x1111111111111111111111111111111111111111',
    registryAddress = '0x7777777777777777777777777777777777777777',
    tokenAddress = '0x456569838f1d43009A91ebA4263147Afd7233483',
    baseFee = 1_000_000_000n,
    priorityFee = 100_000_000n,
    blockTime = 2,
    startTime = 1_795_000_000,
    legacyFees = false,
    finalizedLag = null, // null: the finalized tag is unsupported. A number: finalized = head minus lag.
    blockTxLimit = 100,
    maxLogRange = 1000, // eth_getLogs fails above 1,000 blocks on Aevum
    replacementBumpPercent = 10, // how much higher a same-nonce replacement must be. Geth asks for 10
  } = {}) {
    this.chainId = BigInt(chainId);
    this.baseFee = BigInt(baseFee);
    this.priorityFee = BigInt(priorityFee);
    this.blockTime = blockTime;
    this.time = startTime;
    this.legacyFees = legacyFees;
    this.finalizedLag = finalizedLag;
    this.blockTxLimit = blockTxLimit;
    this.maxLogRange = maxLogRange;
    this.replacementBumpPercent = BigInt(replacementBumpPercent);
    this.blockTimes = new Map(); // block number -> unix seconds
    this.logRanges = []; // every getLogs range asked for, for assertions
    this.blockNumber = 100;
    this.registry = new MockRegistry({ address: registryAddress });
    this.vault = new MockVault({
      address: vaultAddress,
      chainId: Number(chainId),
      registry: this.registry,
      now: () => this.time,
      tokenAddress,
    });
    this.pool = new Map(); // hash -> { tx, from }
    this.bySlot = new Map(); // `${from}:${nonce}` -> hash
    this.confirmedNonces = new Map(); // from -> count
    this.mined = new Map(); // hash -> receipt
    this.logs = [];
    this.failures = [];
    this.broadcastLog = []; // every accepted broadcast, for assertions
    this.replacedHashes = new Set();
    this.noGas = new Set();
    this.callCounts = {};
    this.censored = new Set(); // hashes that are never included, to model a stuck transaction
    this.censorAll = false;
    this._censorNext = 0;
  }

  // ------------------------------------------------------------ test controls
  setBaseFee(x) {
    this.baseFee = BigInt(x);
  }
  advanceTime(seconds) {
    this.time += seconds;
  }
  setNoGas(addr, on = true) {
    if (on) this.noGas.add(getAddress(addr));
    else this.noGas.delete(getAddress(addr));
  }
  /** Registers a name as `sender` and emits the PayeeRegistered log in a fresh block. Test convenience, no transaction. */
  registerDirect(sender, nameHash, displayName) {
    const events = this.registry.register(sender, nameHash, displayName);
    this.blockNumber += 1;
    this.time += this.blockTime;
    this.blockTimes.set(this.blockNumber, this.time);
    return this._emit(this.registry.address, events, `0x${'00'.repeat(31)}${this.blockNumber.toString(16).padStart(2, '0').slice(-2)}`, 0);
  }

  /** Emits already computed events (for example from vault.setPayeeAllowed) as logs in a fresh block. Test and demo convenience, no transaction. */
  emitDirect(contractAddress, events) {
    this.blockNumber += 1;
    this.time += this.blockTime;
    this.blockTimes.set(this.blockNumber, this.time);
    this._directSeq = (this._directSeq ?? 0) + 1;
    return this._emit(getAddress(contractAddress), events, `0x${(0xd1ec70000 + this._directSeq).toString(16).padStart(64, '0')}`, 0);
  }

  transferDirect(sender, nameHash, newPayee) {
    const events = this.registry.transferName(sender, nameHash, newPayee);
    this.blockNumber += 1;
    this.time += this.blockTime;
    this.blockTimes.set(this.blockNumber, this.time);
    return this._emit(this.registry.address, events, `0x${'00'.repeat(32)}`, 0);
  }

  /** The next n accepted broadcasts will sit in the pool and never be mined. */
  censorNext(n = 1) {
    this._censorNext += n;
  }
  dropFromPool(hash) {
    const e = this.pool.get(hash);
    if (!e) return false;
    this.pool.delete(hash);
    this.bySlot.delete(`${e.from}:${e.tx.nonce}`);
    return true;
  }
  /** method: 'broadcastTransaction' | 'call' | ... ; phase: 'before' (nothing applied) or 'after' (applied, then error) */
  failNext(method, { phase = 'before', times = 1, message = 'mock connection dropped', code = 'NETWORK_ERROR' } = {}) {
    this.failures.push({ method, phase, times, message, code });
  }
  _maybeFail(method, phase = 'before') {
    this.callCounts[method] = (this.callCounts[method] ?? 0) + (phase === 'before' ? 1 : 0);
    const f = this.failures.find((x) => x.method === method && x.phase === phase && x.times > 0);
    if (f) {
      f.times -= 1;
      throw rpcError(f.message, f.code);
    }
  }
  confirmed(addr) {
    return this.confirmedNonces.get(getAddress(addr)) ?? 0;
  }
  poolSize() {
    return this.pool.size;
  }

  // ------------------------------------------------------------ provider surface used by the engine
  async getNetwork() {
    this._maybeFail('getNetwork');
    return { chainId: this.chainId, name: 'mock' };
  }

  async getBlockNumber() {
    this._maybeFail('getBlockNumber');
    return this.blockNumber;
  }

  async getBlock(tag = 'latest') {
    this._maybeFail('getBlock');
    if (tag === 'latest') return { number: this.blockNumber, timestamp: this.time };
    if (tag === 'finalized' || tag === 'safe') {
      if (this.finalizedLag === null) throw rpcError('invalid block tag', 'UNSUPPORTED_OPERATION');
      return { number: Math.max(0, this.blockNumber - this.finalizedLag) };
    }
    const n = Number(tag);
    return { number: n, timestamp: this.blockTimes.get(n) ?? this.time };
  }

  async getBalance(addr) {
    this._maybeFail('getBalance');
    return this.noGas.has(getAddress(addr)) ? 0n : 10n ** 21n;
  }

  async getTransactionCount(addr, tag = 'latest') {
    this._maybeFail('getTransactionCount');
    const a = getAddress(addr);
    let n = this.confirmed(a);
    if (tag === 'pending') {
      while (this.bySlot.has(`${a}:${n}`)) n += 1;
    }
    return n;
  }

  async getFeeData() {
    this._maybeFail('getFeeData');
    if (this.legacyFees) {
      return { gasPrice: this.baseFee + this.priorityFee, maxFeePerGas: null, maxPriorityFeePerGas: null };
    }
    return {
      gasPrice: this.baseFee + this.priorityFee,
      maxFeePerGas: this.baseFee * 2n + this.priorityFee,
      maxPriorityFeePerGas: this.priorityFee,
    };
  }

  async estimateGas(req) {
    this._maybeFail('estimateGas');
    const to = req.to ? getAddress(req.to) : null;
    if (to === this.vault.address && req.data) {
      const parsed = vaultIface.parseTransaction({ data: req.data });
      if (parsed?.name === 'payBySig') {
        try {
          this.vault.callBySig(parsed.args[0], parsed.args[1], parsed.args[2]);
        } catch (e) {
          if (e instanceof MockRevert) throw Object.assign(new Error(`execution reverted: ${e.revertName}`), { code: 'CALL_EXCEPTION', revert: { name: e.revertName, args: [] } });
          throw e;
        }
      }
      if (parsed?.name === 'pay') {
        const owner = getAddress(parsed.args[0].owner);
        if (!this.vault.getAgent(owner, req.from).exists) {
          throw Object.assign(new Error('execution reverted: UnknownAgent'), { code: 'CALL_EXCEPTION', revert: { name: 'UnknownAgent', args: [] } });
        }
      }
    }
    return 200_000n;
  }

  async broadcastTransaction(raw) {
    this._maybeFail('broadcastTransaction', 'before');
    this.callCounts.broadcastAttempts = (this.callCounts.broadcastAttempts ?? 0) + 1;
    let tx;
    try {
      tx = Transaction.from(raw);
    } catch {
      throw rpcError('invalid raw transaction', 'INVALID_ARGUMENT');
    }
    if (tx.chainId !== this.chainId) throw rpcError('invalid chain id for signer', 'INVALID_ARGUMENT');
    const from = getAddress(tx.from);
    if (tx.nonce < this.confirmed(from)) throw rpcError('nonce too low', 'NONCE_EXPIRED');
    if (this.pool.has(tx.hash)) throw rpcError('already known', 'UNKNOWN_ERROR');
    if (this.noGas.has(from)) throw rpcError('insufficient funds for gas * price + value', 'INSUFFICIENT_FUNDS');
    const slot = `${from}:${tx.nonce}`;
    const existingHash = this.bySlot.get(slot);
    if (existingHash) {
      const old = this.pool.get(existingHash).tx;
      const oldMax = old.maxFeePerGas ?? old.gasPrice;
      const oldTip = old.maxPriorityFeePerGas ?? old.gasPrice;
      const newMax = tx.maxFeePerGas ?? tx.gasPrice;
      const newTip = tx.maxPriorityFeePerGas ?? tx.gasPrice;
      const need = 100n + this.replacementBumpPercent;
      if (newMax * 100n < oldMax * need || newTip * 100n < oldTip * need) {
        throw rpcError('replacement transaction underpriced', 'REPLACEMENT_UNDERPRICED');
      }
      this.pool.delete(existingHash);
      this.replacedHashes.add(existingHash);
    }
    this.pool.set(tx.hash, { tx, from });
    this.bySlot.set(slot, tx.hash);
    this.broadcastLog.push({ hash: tx.hash, from, nonce: tx.nonce, to: tx.to, at: this.time });
    if (this._censorNext > 0) {
      this._censorNext -= 1;
      this.censored.add(tx.hash);
    }
    this._maybeFail('broadcastTransaction', 'after');
    return { hash: tx.hash, nonce: tx.nonce, from };
  }

  async getTransaction(hash) {
    this._maybeFail('getTransaction');
    const p = this.pool.get(hash);
    if (p) return { hash, nonce: p.tx.nonce, from: p.from, blockNumber: null };
    const m = this.mined.get(hash);
    if (m) return { hash, nonce: m.nonce, from: m.from, blockNumber: m.blockNumber };
    return null;
  }

  async getTransactionReceipt(hash) {
    this._maybeFail('getTransactionReceipt');
    return this.mined.get(hash) ?? null;
  }

  async call(req) {
    this._maybeFail('call');
    const to = getAddress(req.to);
    const revert = (name, args = []) =>
      Object.assign(new Error(`execution reverted: ${name}`), { code: 'CALL_EXCEPTION', revert: { name, args } });
    try {
      if (to === this.vault.address) return this._callVault(req.data);
      if (to === this.registry.address) return this._callRegistry(req.data);
    } catch (e) {
      if (e instanceof MockRevert) throw revert(e.revertName, e.revertArgs);
      throw e;
    }
    // the payment token: only balanceOf(address), so a test can show where the money is
    if (to === this.vault.tokenAddress && req.data?.startsWith('0x70a08231')) {
      const holder = getAddress(`0x${req.data.slice(34, 74)}`);
      return `0x${(this.vault.tokenBalances.get(holder) ?? 0n).toString(16).padStart(64, '0')}`;
    }
    throw rpcError(`mock provider has no contract at ${to}`, 'BAD_DATA');
  }

  _callVault(data) {
    const p = vaultIface.parseTransaction({ data });
    const v = this.vault;
    const enc = (vals) => vaultIface.encodeFunctionResult(p.name, vals);
    switch (p.name) {
      case 'previewPay': {
        const r = v.previewPay(p.args[0], p.args[1]);
        return enc([r.status, r.reason]);
      }
      case 'payBySig': {
        const r = v.callBySig(p.args[0], p.args[1], p.args[2]);
        return enc([r.receiptId, r.status, r.reason]);
      }
      case 'balanceOf':
        return enc([v.balanceOf(p.args[0])]);
      case 'getAgent': {
        const a = v.getAgent(p.args[0], p.args[1]);
        const r = a.rules;
        return enc([[r.dailyBudget, r.perPaymentCap, r.approvalThreshold, r.expiry], a.exists, a.revoked]);
      }
      case 'spentToday':
        return enc([v.spentToday(p.args[0], p.args[1])]);
      case 'isPayeeAllowed':
        return enc([v.isPayeeAllowed(p.args[0], p.args[1], p.args[2])]);
      case 'getReceipt': {
        const r = v.getReceipt(p.args[0]);
        return enc([[r.owner, r.agent, r.payee, r.amount, r.status, r.createdAt, r.executedAt, r.payeeNameHash, r.invoiceId, r.reasonHash]]);
      }
      case 'receiptIdFor':
        return enc([v.receiptIdFor(p.args[0], p.args[1])]);
      case 'token':
        return enc([v.tokenAddress]);
      case 'registry':
        return enc([v.registry.address]);
      default:
        throw rpcError(`mock vault cannot eth_call ${p.name}`, 'BAD_DATA');
    }
  }

  _callRegistry(data) {
    const p = regIface.parseTransaction({ data });
    const enc = (vals) => regIface.encodeFunctionResult(p.name, vals);
    if (p.name === 'payeeOf') return enc([this.registry.payeeOf(p.args[0])]);
    if (p.name === 'check') return enc([this.registry.check(p.args[0], p.args[1])]);
    throw rpcError(`mock registry cannot eth_call ${p.name}`, 'BAD_DATA');
  }

  async getLogs(filter = {}) {
    this._maybeFail('getLogs');
    const from = filter.fromBlock === undefined || filter.fromBlock === 'earliest' ? 0 : filter.fromBlock === 'latest' ? this.blockNumber : Number(filter.fromBlock);
    const to = filter.toBlock === undefined || filter.toBlock === 'latest' ? this.blockNumber : Number(filter.toBlock);
    if (to - from + 1 > this.maxLogRange) throw rpcError(`query exceeds max block range of ${this.maxLogRange}`, 'BAD_DATA');
    this.logRanges.push([from, to]);
    const addrs = filter.address ? [].concat(filter.address).map((a) => getAddress(a)) : null;
    const topics = filter.topics ?? [];
    return this.logs.filter((l) => {
      if (l.blockNumber < from || l.blockNumber > to) return false;
      if (addrs && !addrs.includes(l.address)) return false;
      return topics.every((t, i) => {
        if (t === null || t === undefined) return true;
        const want = [].concat(t).map((x) => x.toLowerCase());
        return want.includes(String(l.topics[i] ?? '').toLowerCase());
      });
    });
  }

  // ------------------------------------------------------------ mining
  mine(count = 1) {
    for (let i = 0; i < count; i += 1) this._mineOne();
    return this.blockNumber;
  }

  _mineOne() {
    this.blockNumber += 1;
    this.time += this.blockTime;
    this.blockTimes.set(this.blockNumber, this.time);
    let included = 0;
    let progressed = true;
    while (progressed && included < this.blockTxLimit) {
      progressed = false;
      const senders = new Set([...this.pool.values()].map((e) => e.from));
      for (const from of senders) {
        const hash = this.bySlot.get(`${from}:${this.confirmed(from)}`);
        if (!hash) continue;
        const { tx } = this.pool.get(hash);
        const maxFee = tx.maxFeePerGas ?? tx.gasPrice;
        if (maxFee < this.baseFee) continue;
        if (this.censorAll || this.censored.has(hash)) continue;
        this._execute(tx, from);
        included += 1;
        progressed = true;
        if (included >= this.blockTxLimit) break;
      }
    }
  }

  _emit(address, events, txHash, index0) {
    const out = [];
    const iface = address === this.vault.address ? vaultIface : regIface;
    events.forEach((ev, i) => {
      const frag = iface.getEvent(ev.name);
      const { topics, data } = iface.encodeEventLog(frag, frag.inputs.map((inp) => ev.args[inp.name]));
      const log = { address, topics, data, index: index0 + i, blockNumber: this.blockNumber, transactionHash: txHash };
      this.logs.push(log);
      out.push(log);
    });
    return out;
  }

  _execute(tx, from) {
    this.pool.delete(tx.hash);
    this.bySlot.delete(`${from}:${tx.nonce}`);
    this.confirmedNonces.set(from, tx.nonce + 1);
    let status = 1;
    let revertName = null;
    let logs = [];
    const to = tx.to ? getAddress(tx.to) : null;
    try {
      if (to === this.vault.address) {
        const p = vaultIface.parseTransaction({ data: tx.data });
        const a = p.args;
        const v = this.vault;
        let events = [];
        switch (p.name) {
          case 'pay':
            events = v.pay(from, a[0]).events;
            break;
          case 'payBySig':
            events = v.payBySig(a[0], a[1], a[2]).events;
            break;
          case 'deposit':
            events = v.deposit(from, a[0]);
            break;
          case 'withdraw':
            events = v.withdraw(from, a[0]);
            break;
          case 'setAgent':
            events = v.setAgent(from, a[0], a[1]);
            break;
          case 'updateRules':
            events = v.updateRules(from, a[0], a[1]);
            break;
          case 'revokeAgent':
            events = v.revokeAgent(from, a[0]);
            break;
          case 'setPayeeAllowed':
            events = v.setPayeeAllowed(from, a[0], a[1], a[2]);
            break;
          case 'approvePayment':
            events = v.approvePayment(from, a[0]);
            break;
          case 'rejectPayment':
            events = v.rejectPayment(from, a[0]);
            break;
          default:
            throw new MockRevert('UnknownFunction');
        }
        logs = this._emit(v.address, events, tx.hash, 0);
      } else if (to === this.registry.address) {
        const p = regIface.parseTransaction({ data: tx.data });
        const events =
          p.name === 'register'
            ? this.registry.register(from, p.args[0], p.args[1])
            : this.registry.transferName(from, p.args[0], p.args[1]);
        logs = this._emit(this.registry.address, events, tx.hash, 0);
      }
      // anything else is a plain value transfer, nothing to simulate
    } catch (e) {
      if (!(e instanceof MockRevert)) throw e;
      status = 0;
      revertName = e.revertName;
      logs = [];
    }
    this.mined.set(tx.hash, {
      hash: tx.hash,
      from,
      to,
      nonce: tx.nonce,
      status,
      blockNumber: this.blockNumber,
      blockHash: `0x${this.blockNumber.toString(16).padStart(64, '0')}`,
      gasUsed: 90_000n,
      logs,
      revertName, // mock only, a real receipt has no revert reason
    });
  }
}

export { ZeroAddress };
