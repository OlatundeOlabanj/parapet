// One nonce manager per sender. A payment always gets the LOWEST nonce at or above the chain's pending count that is
// neither used by a live attempt in the store nor reserved by a payment that is still being built. That one rule gives:
//  - no two payments share a nonce (reserve() is serialised and reserved nonces are remembered until the attempt is stored)
//  - a restart cannot reuse a nonce (live attempts are read back from the store)
//  - holes heal themselves: a nonce that was refused, never signed or abandoned is simply the lowest free one next time
const LIVE = new Set(['signed', 'broadcast', 'pending']);

export class NonceManager {
  constructor({ rpc, address, store = null }) {
    this.rpc = rpc;
    this.address = address;
    this.store = store;
    this.reserved = new Set(); // handed out, attempt not stored yet (or held by a gap filler)
    this._lock = Promise.resolve();
  }

  reserve() {
    const run = this._lock.then(() => this._reserve());
    this._lock = run.catch(() => {});
    return run;
  }

  /** Nonces of live attempts of this sender, in every payment record. */
  liveNonces() {
    const out = new Set();
    for (const rec of this.store?.all('payments') ?? []) {
      if (rec.agent !== this.address) continue; // another sender's nonces are not ours
      for (const a of rec.attempts ?? []) if (LIVE.has(a.state)) out.add(a.nonce);
    }
    return out;
  }

  /** Every nonce in use: live in the store or reserved in flight. */
  used() {
    return new Set([...this.liveNonces(), ...this.reserved]);
  }

  async _reserve() {
    const chainPending = await this.rpc.getTransactionCount(this.address, 'pending');
    const used = this.used();
    let n = chainPending;
    while (used.has(n)) n += 1;
    this.reserved.add(n);
    return n;
  }

  /** The attempt for this nonce is now in the store, which counts it as used. */
  settle(nonce) {
    this.reserved.delete(nonce);
  }

  /** Give a nonce back because nothing was signed or sent with it. */
  release(nonce) {
    this.reserved.delete(nonce);
  }

  /** Keep a nonce out of circulation while a gap filler is being sent for it. */
  hold(nonce) {
    this.reserved.add(nonce);
  }
}
