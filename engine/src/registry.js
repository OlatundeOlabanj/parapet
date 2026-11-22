// Reads the PayeeRegistry. Views through eth_call, and an index of registered names built from
// PayeeRegistered and PayeeTransferred events, read in chunks of at most 1,000 blocks.
import { Interface, getAddress } from 'ethers';
import { PAYEE_STATUS, REGISTRY_ABI } from './abi.js';
import { LogReader } from 'parapet-sdk';
import { sortLogs } from './logs.js';

export class RegistryClient {
  constructor({ address, rpc, fromBlock = 0, logReader = null }) {
    this.logReader = logReader ?? new LogReader({ rpc, retry: { attempts: 1 } }); // RPC only unless an explorer first reader is given
    this.lastRead = null;
    this.address = getAddress(address);
    this.rpc = rpc;
    this.fromBlock = Number(fromBlock);
    this.iface = new Interface(REGISTRY_ABI);
    this.topics = [this.iface.getEvent('PayeeRegistered').topicHash, this.iface.getEvent('PayeeTransferred').topicHash];
    this.names = new Map(); // nameHash -> { displayName, nameHash, payee, blockNumber }
    this.scanned = null; // last block already read
    this._inflight = null;
  }

  async _call(name, args) {
    const out = await this.rpc.call({ to: this.address, data: this.iface.encodeFunctionData(name, args) });
    return this.iface.decodeFunctionResult(name, out);
  }

  async payeeOf(nameHash) {
    const [a] = await this._call('payeeOf', [nameHash]);
    return a;
  }

  /** 'NoRecord' | 'Match' | 'Mismatch' */
  async check(nameHash, payee) {
    const [s] = await this._call('check', [nameHash, payee]);
    return PAYEE_STATUS[Number(s)];
  }

  /** Reads only the blocks not read before. */
  refresh() {
    if (!this._inflight) {
      this._inflight = this._refresh().finally(() => {
        this._inflight = null;
      });
    }
    return this._inflight;
  }

  async _refresh() {
    const head = await this.rpc.getBlockNumber();
    const from = this.scanned === null ? this.fromBlock : this.scanned + 1;
    if (from > head) return;
    this.lastRead = await this.logReader.read({ address: this.address, topics: [this.topics], fromBlock: from, toBlock: head });
    const logs = sortLogs(this.lastRead.logs);
    for (const l of logs) {
      const p = this.iface.parseLog({ topics: [...l.topics], data: l.data });
      if (!p) continue;
      const hash = String(p.args.nameHash).toLowerCase();
      if (p.name === 'PayeeRegistered') {
        this.names.set(hash, { displayName: p.args.displayName, nameHash: hash, payee: getAddress(p.args.payee), blockNumber: Number(l.blockNumber) });
      } else if (p.name === 'PayeeTransferred' && this.names.has(hash)) {
        this.names.get(hash).payee = getAddress(p.args.to);
      }
    }
    this.scanned = head;
  }

  /** Every registered name seen so far, with the current payee after transfers. */
  async registrations() {
    await this.refresh();
    return [...this.names.values()];
  }
}
