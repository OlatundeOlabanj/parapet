// Reads and encodes against the vault through the Rpc wrapper. No signing here.
import { Interface, ZeroAddress, getAddress } from 'ethers';
import { BLOCK_REASON, PAYMENT_STATUS, VAULT_ABI } from './abi.js';
import { receiptIdFor } from './keys.js';

export class VaultClient {
  constructor({ address, chainId, rpc }) {
    this.address = getAddress(address);
    this.chainId = Number(chainId);
    this.rpc = rpc;
    this.iface = new Interface(VAULT_ABI);
  }

  /** Computed locally, same formula as the contract. */
  receiptIdFor(owner, idempotencyKey) {
    return receiptIdFor({ chainId: this.chainId, vault: this.address, owner, idempotencyKey });
  }

  async _call(name, args) {
    const data = this.iface.encodeFunctionData(name, args);
    const out = await this.rpc.call({ to: this.address, data });
    return this.iface.decodeFunctionResult(name, out);
  }

  async getReceipt(receiptId) {
    const [r] = await this._call('getReceipt', [receiptId]);
    return {
      owner: r.owner,
      agent: r.agent,
      payee: r.payee,
      amount: r.amount.toString(),
      status: PAYMENT_STATUS[Number(r.status)],
      createdAt: Number(r.createdAt),
      executedAt: Number(r.executedAt),
      payeeNameHash: r.payeeNameHash,
      invoiceId: r.invoiceId,
      reasonHash: r.reasonHash,
      exists: Number(r.status) !== 0 && r.owner !== ZeroAddress,
    };
  }

  /** Dry run. Throws a revert error (code CALL_EXCEPTION) when the agent is not configured for the owner. */
  async previewPay(agent, req) {
    const [status, reason] = await this._call('previewPay', [agent, this.reqTuple(req)]);
    return { status: PAYMENT_STATUS[Number(status)], reason: BLOCK_REASON[Number(reason)] };
  }

  async getAgent(owner, agent) {
    const [rules, exists, revoked] = await this._call('getAgent', [owner, agent]);
    return {
      rules: {
        dailyBudget: rules.dailyBudget.toString(),
        perPaymentCap: rules.perPaymentCap.toString(),
        approvalThreshold: rules.approvalThreshold.toString(),
        expiry: Number(rules.expiry),
      },
      exists,
      revoked,
    };
  }

  async balanceOf(owner) {
    const [b] = await this._call('balanceOf', [owner]);
    return b.toString();
  }

  async spentToday(owner, agent) {
    const [b] = await this._call('spentToday', [owner, agent]);
    return b.toString();
  }

  async isPayeeAllowed(owner, agent, payee) {
    const [b] = await this._call('isPayeeAllowed', [owner, agent, payee]);
    return b;
  }

  reqTuple(req) {
    return [req.owner, req.payee, BigInt(req.amount), req.payeeNameHash, req.invoiceId, req.reasonHash, req.idempotencyKey];
  }

  encodePay(req) {
    return this.iface.encodeFunctionData('pay', [this.reqTuple(req)]);
  }

  /** Parses only logs emitted by this vault. */
  parseLogs(logs) {
    const out = [];
    for (const l of logs ?? []) {
      if (getAddress(l.address) !== this.address) continue;
      try {
        const p = this.iface.parseLog({ topics: [...l.topics], data: l.data });
        if (p) out.push({ name: p.name, args: p.args, log: l });
      } catch {
        // not an event of ours
      }
    }
    return out;
  }

  /** Reads the result of one pay() from the events of its transaction. Null if no event matches. */
  outcomeFromLogs(logs, { receiptId, idempotencyKey, owner }) {
    for (const ev of this.parseLogs(logs)) {
      if ((ev.name === 'PaymentExecuted' || ev.name === 'PaymentQueued') && String(ev.args.receiptId).toLowerCase() === receiptId) {
        return { paymentStatus: ev.name === 'PaymentExecuted' ? 'Executed' : 'Pending', blockReason: 'None' };
      }
      if (
        ev.name === 'PaymentBlocked' &&
        String(ev.args.idempotencyKey).toLowerCase() === idempotencyKey &&
        getAddress(ev.args.owner) === getAddress(owner)
      ) {
        return { paymentStatus: 'Blocked', blockReason: BLOCK_REASON[Number(ev.args.reason)] };
      }
    }
    return null;
  }
}
