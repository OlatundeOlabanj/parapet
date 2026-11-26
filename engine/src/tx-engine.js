// Transaction engine. Takes a payment, sends it through the vault as the agent key, and tracks it
// through the state machine of INTERFACES.md 8.4:
//   created, signed, broadcast, pending, replaced, mined, confirmed, failed
//
// Safety rules implemented here:
//  - one nonce manager per sender, so two payments never share a nonce
//  - the signed transaction is written to the store BEFORE it is broadcast, so a restart rebroadcasts
//    the same bytes (same hash) and never builds a second transaction for the same payment
//  - a stuck transaction is replaced at the same nonce with fees at least 12 percent higher
//  - a mined transaction is not a payment: the result comes from the vault event and getReceipt
//  - exactly once: before sending any NEW transaction, and after any ambiguous result (timeout,
//    dropped connection), the engine reads getReceipt(receiptIdFor(owner, key)) and adopts what is
//    there instead of sending. The vault blocks a reused key as DuplicateKey, so the contract is the
//    final guard if two engines ever race. Same-nonce gas replacements are exempt from the lookup.
import { Transaction, getAddress } from 'ethers';
import { ParapetError, buildPayment } from 'parapet-sdk';
import { NonceManager } from './nonce-manager.js';
import { AppError, SimulatedFailure, ceilPercent, isNetworkError, isRevertError, nowSeconds } from './util.js';

export const TERMINAL = new Set(['confirmed', 'failed']);
const LIVE = new Set(['signed', 'broadcast', 'pending']);

export const DEFAULT_OPTIONS = {
  pollMs: 2000,
  stuckAfterMs: 30_000,
  maxReplacements: 5,
  giveUpAfterMs: 15 * 60_000,
  txType: 'legacy', // 'legacy' (type 0, the path QDay's own tools use) or 'eip1559'
  finalityMode: 'auto', // 'auto' tries the finalized block tag, then falls back; 'confirmations' only counts blocks
  confirmations: 2, // N blocks on top of the mined block, used when the finalized tag is unavailable or too slow
  finalityFallbackMs: 120_000, // auto mode: if the finalized tag has not reached us by then, count confirmations
  bumpPercent: 12,
  gasBufferPercent: 120,
  maxBroadcastRetries: 5,
  maxReadFailures: 8,
};

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export class TxEngine {
  constructor({ rpc, wallet, vault, chainId, store, clock = { now: () => Date.now() }, sleep = realSleep, options = {}, log = () => {}, chaos = null, onEvent = null }) {
    this.rpc = rpc;
    this.wallet = wallet;
    this.agent = getAddress(wallet.address);
    this.vault = vault;
    this.chainId = BigInt(chainId);
    this.store = store;
    this.clock = clock;
    this.sleep = sleep;
    this.opts = { ...DEFAULT_OPTIONS, ...options };
    this.log = log;
    this.chaos = chaos;
    this.onEvent = onEvent; // told about failures, for notifications. A problem in the listener never breaks a payment.
    this.nonces = new NonceManager({ rpc, address: this.agent, store });
    this.active = new Map(); // payment id -> promise
    this.background = new Set(); // gap fillers
  }

  // ------------------------------------------------------------------ public api

  /** Validates and queues one payment. Returns at once with state created. */
  async submit(input, opts = {}) {
    const norm = this.normalizeInput(input);
    // opts.recordId and opts.bypassExactlyOnce exist only for the red team replay attack, which must
    // send the same idempotency key a second time to show the contract refusing it.
    const id = opts.recordId ?? norm.idempotencyKey;
    const existing = this.store.get('payments', id);
    if (existing) {
      const same = this.sameParams(existing, norm);
      const blocked = existing.state === 'confirmed' && existing.paymentStatus === 'Blocked';
      if (same && !(existing.state === 'failed')) {
        if (!TERMINAL.has(existing.state)) this._start(id);
        return this.view(existing);
      }
      const liveAttempt = existing.state === 'failed' && same ? this._liveAttempt(existing) : null;
      if (liveAttempt) {
        // The failure was about reading the chain, and the transaction is still out there. Resume waiting for it
        // instead of building a second one.
        existing.previous = [...(existing.previous ?? []), { state: 'failed', error: existing.error ?? null, resumed: true }];
        existing.error = null;
        existing.errorCode = null;
        existing.createdAt = this.clock.now(); // a fresh give-up clock
        liveAttempt.broadcastAt = this.clock.now(); // and a fresh stuck clock, or it would count as stuck at once
        this._setState(existing, liveAttempt.state);
        this._save(existing);
        this._start(id);
        return this.view(existing);
      }
      if (existing.state === 'failed' || (blocked && !same)) {
        // A blocked payment does not consume the key, so a corrected retry with the same key is allowed.
        const prev = { state: existing.state, paymentStatus: existing.paymentStatus, blockReason: existing.blockReason, error: existing.error ?? null, attempts: existing.attempts.length };
        const rec = this.newRecord(norm, opts, id);
        rec.previous = [...(existing.previous ?? []), prev];
        this.store.put('payments', id, rec);
        const snap = { idempotencyKey: rec.idempotencyKey, receiptId: rec.receiptId, state: 'created' };
        this._start(id);
        return snap;
      }
      throw new AppError(
        'idempotency_conflict',
        'This idempotency key was already used for a different payment. Use a new key for a different payment.',
        { status: 409 },
      );
    }
    const rec = this.newRecord(norm, opts, id);
    this.store.put('payments', id, rec);
    const snap = { idempotencyKey: rec.idempotencyKey, receiptId: rec.receiptId, state: 'created' };
    this._start(id);
    return snap;
  }

  get(idempotencyKey) {
    const rec = this.store.get('payments', String(idempotencyKey).toLowerCase());
    return rec ? this.view(rec) : null;
  }

  /** Resolves with the public view when the payment is confirmed or failed. */
  async waitFor(idempotencyKey) {
    const id = String(idempotencyKey).toLowerCase();
    const p = this.active.get(id);
    if (p) await p;
    const rec = this.store.get('payments', id);
    return rec ? this.view(rec) : null;
  }

  /** Waits until every running payment has settled. For tests and shutdown. */
  async idle() {
    while (this.active.size > 0 || this.background.size > 0) await Promise.allSettled([...this.active.values(), ...this.background]);
  }

  /** After a restart: resume every payment that is not confirmed or failed. */
  async recover() {
    let n = 0;
    for (const rec of this.store.all('payments')) {
      if (!TERMINAL.has(rec.state) && rec.agent === this.agent) {
        this._start(rec.recordId ?? rec.idempotencyKey);
        n += 1;
      }
    }
    await this._fillGapsAtStart();
    return n;
  }

  /** A crash can leave a hole in the nonce sequence below a live transaction. Fill any hole so that transaction is not stranded. */
  async _fillGapsAtStart() {
    try {
      const live = new Set();
      for (const r of this.store.all('payments')) {
        if (r.agent !== this.agent) continue;
        for (const a of r.attempts) if (LIVE.has(a.state)) live.add(a.nonce);
      }
      if (live.size === 0) return;
      const pending = await this.rpc.getTransactionCount(this.agent, 'pending');
      for (let n = pending; n < Math.max(...live); n += 1) if (!live.has(n)) this._fillGap(n);
    } catch (e) {
      this.log('gap check skipped', e?.message);
    }
  }

  view(rec) {
    const v = {
      idempotencyKey: rec.idempotencyKey,
      receiptId: rec.receiptId,
      state: rec.state,
      paymentStatus: rec.paymentStatus,
      blockReason: rec.blockReason,
      attempts: rec.attempts.map((a) => ({ txHash: a.txHash, nonce: a.nonce, maxFeePerGas: a.maxFeePerGas, state: a.state })),
      simulatedFailures: rec.simulatedFailures,
    };
    v.finality = rec.finality ?? null; // 'seen' (mined, read from the event) or 'final'
    if (rec.error) v.error = rec.error;
    if (rec.adopted) v.adopted = true;
    if (rec.simulatedFailures.length > 0) v.simulated = true;
    return v;
  }

  // ------------------------------------------------------------------ records

  /** Validation and hashing are the SDK's buildPayment, so the engine and every integrator agree exactly. */
  normalizeInput(input) {
    if (!input || typeof input !== 'object') throw new AppError('invalid_request', 'Body must be a JSON object.');
    let p;
    try {
      p = buildPayment(input);
    } catch (e) {
      if (e instanceof ParapetError) throw new AppError(e.code, e.message);
      throw e;
    }
    return {
      idempotencyKey: p.idempotencyKey,
      owner: p.owner,
      payee: p.payee,
      amount: p.amount.toString(),
      payeeName: p.payeeName,
      payeeNameHash: p.payeeNameHash,
      invoiceId: p.invoiceId,
      reason: p.reason,
      reasonHash: p.reasonHash,
    };
  }

  sameParams(rec, n) {
    return (
      rec.owner === n.owner &&
      rec.payee === n.payee &&
      rec.amount === n.amount &&
      rec.payeeNameHash === n.payeeNameHash &&
      rec.invoiceId === n.invoiceId &&
      rec.reasonHash === n.reasonHash
    );
  }

  newRecord(n, opts = {}, recordId = n.idempotencyKey) {
    const t = this.clock.now();
    return {
      ...n,
      recordId,
      bypassExactlyOnce: Boolean(opts.bypassExactlyOnce),
      adopted: false,
      agent: this.agent,
      receiptId: this.vault.receiptIdFor(n.owner, n.idempotencyKey),
      state: 'created',
      paymentStatus: null,
      blockReason: null,
      attempts: [],
      simulatedFailures: [],
      error: null,
      gasLimit: null,
      createdAt: t,
      updatedAt: t,
      transitions: [{ state: 'created', at: nowSeconds(this.clock) }],
      previous: [],
    };
  }

  _setState(rec, state) {
    if (rec.state === state) return;
    rec.state = state;
    rec.updatedAt = this.clock.now();
    rec.transitions.push({ state, at: nowSeconds(this.clock) });
    this.store.put('payments', rec.recordId, rec);
  }

  _save(rec) {
    rec.updatedAt = this.clock.now();
    this.store.put('payments', rec.recordId, rec);
  }

  _fail(rec, e) {
    if (e instanceof AppError) {
      rec.error = e.message;
      rec.errorCode = e.code;
    } else if (isNetworkError(e)) {
      rec.error = 'The RPC could not be reached. The payment may or may not have been sent. Look it up by its receipt id before trying again.';
      rec.errorCode = 'rpc_unreachable';
    } else {
      rec.error = `Unexpected error: ${e?.message ?? String(e)}`;
      rec.errorCode = 'engine_error';
    }
    this.log('payment failed', rec.recordId, rec.errorCode);
    this._abandonSigned(rec);
    this._setState(rec, 'failed');
    this._save(rec);
    try {
      this.onEvent?.({ kind: 'tx_failed', rec });
    } catch {
      /* never let a listener break the engine */
    }
  }

  // ------------------------------------------------------------------ processing

  _start(id) {
    if (this.active.has(id)) return;
    const p = (async () => {
      const rec = this.store.get('payments', id);
      try {
        await this._drive(rec);
      } catch (e) {
        this._fail(rec, e);
      }
    })().finally(() => this.active.delete(id));
    this.active.set(id, p);
  }

  async _drive(rec) {
    // Crash after the transaction was mined but before it was final: finish from that receipt. Never build a new
    // transaction for a payment that is already on chain (a Blocked payment leaves no vault receipt to find).
    const last = rec.attempts[rec.attempts.length - 1];
    if (last?.state === 'mined') {
      const r = await this._retryRead(() => this.rpc.getTransactionReceipt(last.txHash));
      if (r) return this._finalize(rec, last, r);
      last.state = 'broadcast'; // the receipt is gone (a reorg): treat it as sent again and wait
      last.broadcastAt = this.clock.now();
      this._save(rec);
    }
    let attempt = this._liveAttempt(rec);
    for (;;) {
      if (!attempt) {
        // About to build a NEW transaction: look for the payment on chain first.
        if (await this._adoptIfOnChain(rec)) return;
        attempt = await this._newAttempt(rec);
      } else if (attempt.state === 'signed' && this._firstAtNonce(rec, attempt)) {
        // Signed but possibly never sent (crash between sign and send): same rule, look first.
        if (await this._adoptIfOnChain(rec)) return;
      }
      if (attempt.state === 'signed') {
        try {
          if ((await this._broadcast(rec, attempt)) === 'adopted') return;
        } catch (e) {
          // Our nonce is occupied by one of our own abandoned transactions: outbid it like any replacement.
          if (!(/underpriced/i.test(String(e?.message)) || e?.code === 'REPLACEMENT_UNDERPRICED') || !this._firstAtNonce(rec, attempt)) throw e;
          attempt = await this._replace(rec, attempt);
          if (attempt === 'adopted') return;
        }
      }
      const out = await this._waitForMining(rec, attempt);
      if (out.mined) {
        await this._finalize(rec, out.attempt, out.receipt);
        return;
      }
      attempt = await this._replace(rec, attempt);
      if (attempt === 'adopted') return;
    }
  }

  _firstAtNonce(rec, attempt) {
    return rec.attempts.filter((a) => a.nonce === attempt.nonce).length === 1;
  }

  /**
   * Exactly once. Reads getReceipt(receiptIdFor(owner, key)). If the vault already holds a receipt for
   * this key, the payment exists: adopt its status and stop. Sends nothing.
   */
  async _adoptIfOnChain(rec) {
    if (rec.bypassExactlyOnce) return false;
    const r = await this._retryRead(() => this.vault.getReceipt(rec.receiptId));
    if (r.status === 'None') return false;
    // Adopt only the SAME payment. If the key is already used on chain for something else (for example a
    // run id that was reused after the state file was lost), say so instead of reporting someone else's receipt.
    if (
      String(r.payee).toLowerCase() !== rec.payee.toLowerCase() ||
      r.amount !== rec.amount ||
      String(r.invoiceId).toLowerCase() !== rec.invoiceId.toLowerCase()
    ) {
      throw new AppError(
        'key_in_use',
        'This idempotency key is already used on chain for a different payment, so nothing was sent. Use a new key.',
        { status: 409 },
      );
    }
    for (const a of rec.attempts) {
      if (a.state === 'failed') continue;
      const tr = await this._retryRead(() => this.rpc.getTransactionReceipt(a.txHash));
      if (tr) {
        a.state = 'mined';
        rec.txHash = a.txHash;
      }
    }
    rec.adopted = true;
    rec.paymentStatus = r.status; // Executed, Pending or Rejected
    rec.blockReason = 'None';
    this._setState(rec, 'confirmed');
    this._save(rec);
    this.log('adopted existing receipt', rec.recordId, r.status);
    return true;
  }

  _recordSimulated(rec, mode) {
    rec.simulatedFailures.push({ mode, at: nowSeconds(this.clock), simulated: true });
    this._save(rec);
  }

  /** After a timeout or dropped connection: is the payment on chain, or our exact transaction known? */
  async _resolveAmbiguity(rec, attempt) {
    if (await this._adoptIfOnChain(rec)) return 'adopted';
    const t = await this._retryRead(() => this.rpc.getTransaction(attempt.txHash));
    return t ? 'known' : 'unknown';
  }

  _liveAttempt(rec) {
    const last = rec.attempts[rec.attempts.length - 1];
    return last && LIVE.has(last.state) ? last : null;
  }

  async _fees() {
    const fd = await this._retryRead(() => this.rpc.getFeeData());
    if (this.opts.txType === 'eip1559' && fd.maxFeePerGas != null && fd.maxPriorityFeePerGas != null) {
      return { type: 2, maxFeePerGas: BigInt(fd.maxFeePerGas), maxPriorityFeePerGas: BigInt(fd.maxPriorityFeePerGas) };
    }
    // Default and fallback: a legacy transaction with one gas price.
    const gp = BigInt(fd.gasPrice ?? fd.maxFeePerGas ?? 0n);
    if (gp <= 0n) throw new AppError('no_fee_data', 'The RPC returned no gas price.');
    return { type: 0, gasPrice: gp, maxFeePerGas: gp, maxPriorityFeePerGas: gp };
  }

  async _gasLimit(rec) {
    if (rec.gasLimit) return BigInt(rec.gasLimit);
    const data = this.vault.encodePay(rec);
    let est;
    try {
      est = await this._retryRead(() => this.rpc.estimateGas({ from: this.agent, to: this.vault.address, data }));
    } catch (e) {
      if (isRevertError(e)) {
        const why = e.revert?.name ?? 'revert';
        throw new AppError(
          'vault_reverted',
          `The vault refused this call before sending (${why}). This key is not set up as an agent for this owner, so nothing was sent.`,
        );
      }
      throw e;
    }
    rec.gasLimit = ((BigInt(est) * BigInt(this.opts.gasBufferPercent)) / 100n).toString();
    return BigInt(rec.gasLimit);
  }

  async _newAttempt(rec) {
    const gasLimit = await this._gasLimit(rec);
    const fees = await this._fees();
    const nonce = await this._retryRead(() => this.nonces.reserve());
    try {
      return await this._sign(rec, nonce, fees, gasLimit);
    } catch (e) {
      // Nothing was signed or sent, so the nonce is free again. Without this a signing failure leaves a hole in the nonce sequence.
      this._releaseNonce(rec, nonce);
      throw e;
    }
  }

  /**
   * A nonce whose transaction was refused and never entered the pool. If a later nonce is already live the sequence
   * has a hole that would strand it, so the hole is filled with a zero value self transfer. Otherwise the nonce is
   * simply handed to the next payment.
   */
  _releaseNonce(rec, nonce) {
    this.nonces.release(nonce);
    if ([...this.nonces.used()].some((n) => n > nonce)) this._fillGap(nonce);
  }

  /** Best effort. Tracked so idle() waits for it. If it fails the later payment is eventually reported as stuck, never lost silently. */
  _fillGap(nonce, floorFee = 0n) {
    this.nonces.hold(nonce); // out of circulation until the filler has been sent
    const p = (async () => {
      try {
        const f = await this._fees();
        const up = (x) => ceilPercent(x > floorFee ? x : floorFee, 125);
        const tx = { chainId: this.chainId, nonce, to: this.agent, value: 0n, data: '0x', gasLimit: 21_000n };
        if (f.type === 2) Object.assign(tx, { type: 2, maxFeePerGas: up(f.maxFeePerGas), maxPriorityFeePerGas: up(f.maxPriorityFeePerGas) });
        else Object.assign(tx, { type: 0, gasPrice: up(f.gasPrice) });
        await this.rpc.broadcast(await this.wallet.signTransaction(tx));
        this.log('filled nonce', nonce);
      } catch (e) {
        this.log('could not fill nonce', nonce, e?.message);
      } finally {
        this.nonces.release(nonce);
      }
    })().finally(() => this.background.delete(p));
    this.background.add(p);
  }

  /**
   * The payment is being failed while a signed transaction may or may not have reached the node. The nonce is cancelled
   * with a self transfer at a fee 25 percent above that transaction's, so it replaces the transaction if it is in the pool
   * and fills the hole if it is not. Either way the failed payment cannot surprise anyone later. If it was already mined,
   * the cancel is refused as nonce too low, and resubmitting the payment finds it on chain.
   */
  _abandonSigned(rec) {
    for (const a of rec.attempts) {
      if (a.state !== 'signed') continue;
      a.state = 'abandoned';
      this._fillGap(a.nonce, BigInt(a.maxFeePerGas));
    }
  }

  /** Signs and stores the transaction. The store write happens before any broadcast. */
  async _sign(rec, nonce, fees, gasLimit) {
    const data = this.vault.encodePay(rec);
    const tx = { chainId: this.chainId, nonce, to: this.vault.address, data, value: 0n, gasLimit };
    if (fees.type === 2) {
      Object.assign(tx, { type: 2, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas });
    } else {
      Object.assign(tx, { type: 0, gasPrice: fees.gasPrice });
    }
    const raw = await this.wallet.signTransaction(tx);
    const attempt = {
      txHash: Transaction.from(raw).hash,
      nonce,
      type: fees.type,
      maxFeePerGas: fees.maxFeePerGas.toString(),
      maxPriorityFeePerGas: fees.maxPriorityFeePerGas.toString(),
      gasLimit: gasLimit.toString(),
      raw,
      state: 'signed',
      signedAt: this.clock.now(),
    };
    rec.attempts.push(attempt);
    this._setState(rec, 'signed');
    this._save(rec);
    this.nonces.settle(nonce);
    return attempt;
  }

  /** Sends the stored signed bytes. Safe to call again for the same attempt: same bytes, same hash. */
  async _broadcast(rec, attempt) {
    for (let i = 0; ; i += 1) {
      // Chaos only ever touches the first send of a payment, and records what it did as simulated.
      const chaosMode = i === 0 && this._firstAtNonce(rec, attempt) ? this.chaos?.takeFor(rec) ?? null : null;
      try {
        if (chaosMode === 'timeout_before_broadcast') {
          this._recordSimulated(rec, chaosMode);
          throw new SimulatedFailure(chaosMode); // nothing was sent
        }
        await this.rpc.broadcast(attempt.raw);
        if (chaosMode === 'drop_after_broadcast') {
          this._recordSimulated(rec, chaosMode);
          throw new SimulatedFailure(chaosMode); // it WAS sent, the engine pretends it never heard back
        }
        break;
      } catch (e) {
        const msg = String(e?.message ?? e);
        if (/already known|known transaction/i.test(msg)) break;
        if (/nonce too low|NONCE_EXPIRED|nonce has already been used/i.test(msg) || e?.code === 'NONCE_EXPIRED') {
          const mined = await this._anyMined(rec);
          if (mined) {
            // one of our own attempts at this nonce already made it. Treat this attempt as sent so the
            // wait loop finds the mined receipt, and never broadcast it again.
            attempt.state = mined.txHash === attempt.txHash ? 'broadcast' : 'replaced';
            attempt.broadcastAt = this.clock.now();
            this._save(rec);
            return 'sent';
          }
          for (const a of rec.attempts) if (a.nonce === attempt.nonce && LIVE.has(a.state)) a.state = 'failed'; // the nonce is spent by someone else
          this._save(rec);
          throw new AppError('nonce_conflict', 'Another transaction used this nonce. The payment was not sent. Submit it again.');
        }
        if (/insufficient funds/i.test(msg) || e?.code === 'INSUFFICIENT_FUNDS') {
          const first = this._firstAtNonce(rec, attempt);
          attempt.state = 'failed';
          this._save(rec);
          if (first) this._releaseNonce(rec, attempt.nonce); // a replacement must NOT free the nonce, the original is still live
          throw new AppError('insufficient_gas', 'The agent key has no tQDAY to pay for gas. Nothing was sent. Fund the agent address from the faucet.');
        }
        if (/underpriced/i.test(msg) || e?.code === 'REPLACEMENT_UNDERPRICED') throw e;
        if (isNetworkError(e)) {
          // Ambiguous: the node may or may not have our transaction. Look before doing anything else.
          const resolved = await this._resolveAmbiguity(rec, attempt);
          if (resolved === 'adopted') return 'adopted';
          if (resolved === 'known') break; // it is in the pool or mined, treat as broadcast
          if (i < this.opts.maxBroadcastRetries) {
            // Not known and not paid. Sending the SAME signed bytes again cannot make a second payment.
            await this.sleep(this.opts.pollMs);
            continue;
          }
          throw new AppError(
            'rpc_unreachable',
            'The RPC could not be reached. The payment may or may not have been sent. Look it up by its receipt id before trying again.',
          );
        }
        // Anything else is a definitive refusal by the node (bad gas, wrong chain, size). It never entered the pool.
        const first = this._firstAtNonce(rec, attempt);
        attempt.state = 'failed';
        this._save(rec);
        if (first) this._releaseNonce(rec, attempt.nonce);
        throw new AppError('rejected_by_node', `The node refused the transaction (${msg.replace(/\s+/g, ' ').slice(0, 120)}). Nothing was sent.`);
      }
    }
    attempt.state = 'broadcast';
    attempt.broadcastAt = this.clock.now();
    this._setState(rec, 'broadcast');
    this._save(rec);
    return 'sent';
  }

  async _anyMined(rec) {
    for (const a of [...rec.attempts].reverse()) {
      if (a.state === 'failed') continue;
      const r = await this._retryRead(() => this.rpc.getTransactionReceipt(a.txHash));
      if (r) return a;
    }
    return null;
  }

  /** Read with a few retries on network errors. */
  async _retryRead(fn) {
    let fails = 0;
    for (;;) {
      try {
        return await fn();
      } catch (e) {
        if (!isNetworkError(e) || (fails += 1) > this.opts.maxReadFailures) throw e;
        await this.sleep(this.opts.pollMs);
      }
    }
  }

  async _waitForMining(rec, attempt) {
    for (;;) {
      for (const a of [...rec.attempts].reverse()) {
        if (a.state === 'failed') continue;
        const r = await this._retryRead(() => this.rpc.getTransactionReceipt(a.txHash));
        if (r) return { mined: true, attempt: a, receipt: r };
      }
      const now = this.clock.now();
      if (now - rec.createdAt > this.opts.giveUpAfterMs) {
        throw new AppError('gave_up', 'The payment was not mined in time. It may still be in the pool. Look it up by its receipt id before trying again.');
      }
      if (now - (attempt.broadcastAt ?? now) >= this.opts.stuckAfterMs) return { mined: false };
      if (rec.state === 'broadcast') {
        const seen = await this._retryRead(() => this.rpc.getTransaction(attempt.txHash));
        if (seen) this._setState(rec, 'pending');
      }
      await this.sleep(this.opts.pollMs);
    }
  }

  _bump(x) {
    return ceilPercent(x, 100 + this.opts.bumpPercent);
  }

  /** Same nonce, fees at least bumpPercent (12) higher than the highest fee tried at this nonce. */
  async _replace(rec, prev) {
    const sameNonce = rec.attempts.filter((a) => a.nonce === prev.nonce);
    if (sameNonce.length > this.opts.maxReplacements) {
      throw new AppError('gave_up', `The payment stayed stuck after ${this.opts.maxReplacements} fee increases. Nothing more was sent.`);
    }
    const gasLimit = BigInt(prev.gasLimit);
    let basis = sameNonce.reduce((m, a) => (BigInt(a.maxFeePerGas) > BigInt(m.maxFeePerGas) ? a : m), prev);
    for (let tries = 0; tries < 4; tries += 1) {
      const fresh = await this._fees();
      let maxFee = this._bump(BigInt(basis.maxFeePerGas));
      let tip = this._bump(BigInt(basis.maxPriorityFeePerGas));
      if (fresh.maxFeePerGas > maxFee) maxFee = fresh.maxFeePerGas;
      if (tip > maxFee) maxFee = tip;
      const fees = prev.type === 2 ? { type: 2, maxFeePerGas: maxFee, maxPriorityFeePerGas: tip } : { type: 0, gasPrice: maxFee, maxFeePerGas: maxFee, maxPriorityFeePerGas: maxFee };
      const next = await this._sign(rec, prev.nonce, fees, gasLimit);
      try {
        if ((await this._broadcast(rec, next)) === 'adopted') return 'adopted';
        if (next.state === 'broadcast') {
          // The replacement is accepted. Mark the older live attempts replaced.
          for (const a of sameNonce) if (LIVE.has(a.state)) a.state = 'replaced';
          this._setState(rec, 'replaced');
          this._save(rec);
        }
        return next;
      } catch (e) {
        if (e instanceof AppError && (e.code === 'insufficient_gas' || e.code === 'rejected_by_node')) {
          // The higher fee transaction could not be sent. The original is still live at this nonce, so keep waiting for it.
          prev.broadcastAt = this.clock.now();
          this._save(rec);
          return prev;
        }
        const underpriced = /underpriced/i.test(String(e?.message)) || e?.code === 'REPLACEMENT_UNDERPRICED';
        if (!underpriced) throw e;
        next.state = 'failed';
        this._save(rec);
        basis = next;
      }
    }
    throw new AppError('replacement_rejected', 'The node kept rejecting the higher fee. Nothing more was sent.');
  }

  /** How finality is decided, for /api/config and the README. Honest about what is unconfirmed. */
  finalityInfo() {
    return {
      mode: this.opts.finalityMode,
      method: this.finalityMethod ?? (this.opts.finalityMode === 'confirmations' ? 'confirmations' : 'not decided yet'),
      confirmations: this.opts.confirmations,
      fallbackAfterMs: this.opts.finalityFallbackMs,
      note: 'Unconfirmed: QDay has not said which step the finalized tag reports. If it is unsupported or too slow the engine counts confirmations.',
    };
  }

  async _confirmationsReached(blockNumber) {
    const head = await this._retryRead(() => this.rpc.getBlockNumber());
    return head >= blockNumber + this.opts.confirmations - 1;
  }

  /** True when the block is final. Tries the finalized tag first (auto mode), else counts confirmations. */
  async _isFinal(blockNumber, startedAt) {
    const useTag = this.opts.finalityMode === 'auto' && this.tagUnsupported !== true && this.clock.now() - startedAt < this.opts.finalityFallbackMs;
    if (useTag) {
      try {
        const b = await this.rpc.getBlock('finalized');
        if (b && b.number != null) {
          this.finalityMethod = 'finalized-tag';
          return Number(b.number) >= blockNumber;
        }
        this.tagUnsupported = true;
      } catch (e) {
        if (isNetworkError(e)) throw e;
        this.tagUnsupported = true; // the node does not know the tag
      }
    }
    this.finalityMethod = 'confirmations';
    return this._confirmationsReached(blockNumber);
  }

  async _waitFinal(blockNumber) {
    const startedAt = this.clock.now();
    for (;;) {
      if (await this._retryRead(() => this._isFinal(blockNumber, startedAt))) return;
      await this.sleep(this.opts.pollMs);
    }
  }

  async _finalize(rec, attempt, receipt) {
    for (const a of rec.attempts) {
      if (a.nonce === attempt.nonce && a !== attempt && LIVE.has(a.state)) a.state = 'replaced';
    }
    attempt.state = 'mined';
    this._setState(rec, 'mined');
    this._save(rec);
    if (Number(receipt.status) === 0) {
      throw new AppError(
        'tx_reverted',
        'The transaction was mined but reverted. The vault only reverts when this key is not an agent for this owner, or when the token transfer itself fails. No payment was made.',
      );
    }
    const outcome = this.vault.outcomeFromLogs(receipt.logs, { receiptId: rec.receiptId, idempotencyKey: rec.idempotencyKey, owner: rec.owner });
    if (!outcome) {
      throw new AppError('no_payment_event', 'The transaction was mined but the vault emitted no payment event for this key.');
    }
    // "seen": mined and read from the event, but not yet final.
    rec.paymentStatus = outcome.paymentStatus;
    rec.blockReason = outcome.blockReason;
    rec.txHash = attempt.txHash;
    rec.finality = 'seen';
    this._save(rec);
    // "final": by the finalized tag when the node supports it, otherwise N confirmations.
    await this._waitFinal(Number(receipt.blockNumber));
    if (outcome.paymentStatus === 'Executed' || outcome.paymentStatus === 'Pending') {
      const onChain = await this._retryRead(() => this.vault.getReceipt(rec.receiptId));
      if (onChain.status !== outcome.paymentStatus) {
        throw new AppError('state_mismatch', `The event says ${outcome.paymentStatus} but the vault receipt says ${onChain.status}.`);
      }
    }
    rec.finality = 'final';
    this._setState(rec, 'confirmed');
    this._save(rec);
  }
}
