// One nonce manager per sender. Two payments never get the same nonce, because reserve() is
// serialised and always takes the highest of: the chain's pending count, the next local number, and
// one more than any live attempt still in the store (so a restart cannot reuse a nonce).
const LIVE = new Set(['signed', 'broadcast', 'pending']);

export class NonceManager {
  constructor({ rpc, address, store = null }) {
    this.rpc = rpc;
    this.address = address;
    this.store = store;
    this.next = 0;
    this.freed = new Set();
    this._lock = Promise.resolve();
  }

  reserve() {
    const run = this._lock.then(() => this._reserve());
    this._lock = run.catch(() => {});
    return run;
  }

  _storedMaxLive() {
    let max = -1;
    for (const rec of this.store?.all('payments') ?? []) {
      if (rec.agent !== this.address) continue; // another sender's nonces are not ours
      for (const a of rec.attempts ?? []) {
        if (LIVE.has(a.state) && a.nonce > max) max = a.nonce;
      }
    }
    return max;
  }

  async _reserve() {
    const chainPending = await this.rpc.getTransactionCount(this.address, 'pending');
    const floor = Math.max(chainPending, this.next, this._storedMaxLive() + 1);
    // Reuse the lowest freed nonce that is still ahead of the chain, to avoid a gap.
    const reusable = [...this.freed].filter((n) => n >= chainPending).sort((a, b) => a - b)[0];
    if (reusable !== undefined) {
      this.freed.delete(reusable);
      return reusable;
    }
    this.freed.clear();
    this.next = floor + 1;
    return floor;
  }

  /** Give a nonce back when its transaction was definitively rejected and never entered the pool. */
  release(nonce) {
    this.freed.add(nonce);
  }
}
