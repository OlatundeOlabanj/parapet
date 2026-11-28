// Incremental index of vault payment events, read in chunks of at most 1,000 blocks over HTTPS.
// Lets /api/payments and the proof feed survive engine restarts: the chain is the source of truth.
import { getAddress } from 'ethers';
import { explainBlock } from 'parapet-sdk';
import { LogReader } from 'parapet-sdk';
import { sortLogs, logIndex } from './logs.js';
import { receiptIdFor } from './keys.js';

const NAMES = ['PaymentExecuted', 'PaymentQueued', 'PaymentApproved', 'PaymentRejected', 'PaymentBlocked'];

export class VaultEvents {
  constructor({ vault, rpc, fromBlock = 0, logReader = null }) {
    this.logReader = logReader ?? new LogReader({ rpc, retry: { attempts: 1 } }); // RPC only unless an explorer first reader is given
    this.lastRead = null;
    this.vault = vault;
    this.rpc = rpc;
    this.fromBlock = Number(fromBlock);
    this.topics = NAMES.map((n) => vault.iface.getEvent(n).topicHash);
    this.rows = new Map(); // key -> row
    this.scanned = null;
    this.blockTime = new Map();
    this._inflight = null;
  }

  refresh() {
    if (!this._inflight) {
      this._inflight = this._refresh().finally(() => {
        this._inflight = null;
      });
    }
    return this._inflight;
  }

  async _time(blockNumber) {
    if (this.blockTime.has(blockNumber)) return this.blockTime.get(blockNumber);
    const b = await this.rpc.getBlock(blockNumber);
    const t = Number(b?.timestamp ?? 0);
    this.blockTime.set(blockNumber, t);
    return t;
  }

  async _refresh() {
    const head = await this.rpc.getBlockNumber();
    const from = this.scanned === null ? this.fromBlock : this.scanned + 1;
    if (from > head) return;
    this.lastRead = await this.logReader.read({ address: this.vault.address, topics: [this.topics], fromBlock: from, toBlock: head });
    const logs = sortLogs(this.lastRead.logs);
    for (const l of logs) {
      const p = this.vault.iface.parseLog({ topics: [...l.topics], data: l.data });
      if (!p) continue;
      const bn = Number(l.blockNumber);
      const at = await this._time(bn);
      const common = { txHash: l.transactionHash, blockNumber: bn, logIndex: logIndex(l), createdAt: at };
      if (p.name === 'PaymentExecuted' || p.name === 'PaymentQueued') {
        const rid = String(p.args.receiptId).toLowerCase();
        this.rows.set(rid, {
          ...common,
          receiptId: rid,
          owner: getAddress(p.args.owner),
          status: p.name === 'PaymentExecuted' ? 'Executed' : 'Pending',
          reason: null,
          reasonHash: p.args.reasonHash,
          amount: p.args.amount.toString(),
          payee: getAddress(p.args.payee),
          idempotencyKey: null, // not in the event, filled from the engine log when known
        });
      } else if (p.name === 'PaymentApproved' || p.name === 'PaymentRejected') {
        const row = this.rows.get(String(p.args.receiptId).toLowerCase());
        if (row) row.status = p.name === 'PaymentApproved' ? 'Executed' : 'Rejected';
      } else if (p.name === 'PaymentBlocked') {
        const key = String(p.args.idempotencyKey).toLowerCase();
        const owner = getAddress(p.args.owner);
        this.rows.set(`blocked:${l.transactionHash}:${logIndex(l)}`, {
          ...common,
          receiptId: receiptIdFor({ chainId: this.vault.chainId, vault: this.vault.address, owner, idempotencyKey: key }),
          owner,
          status: 'Blocked',
          reason: null,
          reasonHash: p.args.reasonHash,
          amount: p.args.amount.toString(),
          payee: getAddress(p.args.payee),
          idempotencyKey: key,
          blockReasonIndex: Number(p.args.reason),
        });
      }
    }
    this.scanned = head;
  }

  /** Rows for one owner (or all), newest first. `reasons` maps a block reason index to its enum name. */
  async list({ owner = null, reasonNames, limit = 50 } = {}) {
    await this.refresh();
    const o = owner ? getAddress(owner) : null;
    const out = [];
    for (const r of this.rows.values()) {
      if (o && r.owner !== o) continue;
      const row = { ...r };
      if (r.status === 'Blocked') {
        row.blockReason = reasonNames[r.blockReasonIndex];
        row.reason = explainBlock(row.blockReason);
      }
      delete row.blockReasonIndex;
      out.push(row);
    }
    out.sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex);
    return out.slice(0, limit);
  }
}

