// Gasless relayer (T2.18, INTERFACES 1.5). The agent signs an EIP-712 PaymentIntent, this service submits it with
// payBySig and pays the gas. Rules, all tested:
//  - it calls only the configured vault, nothing in a request can name another target
//  - every intent is dry run with eth_call first, failures and blocked intents are dropped before any gas is spent
//  - hourly send limit, global and per agent, kept in the state file so a restart does not reset it
//  - the key comes from an environment name (RELAYER_KEY), is never logged and never leaves this object
//  - it never holds tUSD8 (status() says so if it does), and the relayer has no rights in the vault
import { Interface, Transaction, getAddress, isHexString } from 'ethers';
import { explainBlock, recoverIntentSigner, DEFAULT_INTENT_TTL_SECONDS } from 'parapet-sdk';
import { VAULT_ABI, PAYMENT_STATUS, BLOCK_REASON } from './abi.js';
import { AppError } from './util.js';

const iface = new Interface(VAULT_ABI);
const HOUR_MS = 3_600_000;
const MAX_U128 = (1n << 128n) - 1n;
const INTENT_KEYS = ['owner', 'payee', 'amount', 'payeeNameHash', 'invoiceId', 'reasonHash', 'idempotencyKey', 'deadline'];
const BODY_KEYS = new Set(['intent', 'signature', 'vault', 'chainId']);
const TARGET_KEYS = ['to', 'target', 'from', 'data', 'calldata', 'value', 'address', 'contract', 'spender', 'token'];
const REVERT_TEXT = {
  UnknownAgent: ['unknown_agent', 'The signer is not a configured agent of this owner, so nothing was sent.'],
  SignatureExpired: ['intent_expired', 'The signed intent is past its deadline. Sign a new one.'],
  BadSignature: ['bad_signature', 'The signature is malformed or malleable, so the vault would reject it.'],
};
const bytes32 = (v, label) => {
  if (typeof v !== 'string' || !/^0x[0-9a-fA-F]{64}$/.test(v)) throw new AppError('invalid_request', `${label} must be 0x plus 64 hex characters.`);
  return v.toLowerCase();
};
const addr = (v, label) => {
  try {
    if (typeof v !== 'string') throw new Error('x');
    return getAddress(v.toLowerCase());
  } catch {
    throw new AppError('invalid_request', `${label} must be a valid address.`);
  }
};

function revertName(e) {
  if (e?.revert?.name) return e.revert.name;
  try {
    const p = e?.data ? iface.parseError(e.data) : null;
    if (p) return p.name;
  } catch {
    // not one of ours
  }
  const m = /execution reverted: (\w+)/.exec(String(e?.message ?? ''));
  return m ? m[1] : null;
}

export class Relayer {
  /**
   * @param {object} o
   * @param {{signTransaction: Function, address: string}} o.wallet the relayer's own wallet. Not the agent's.
   * @param {import('./vault.js').VaultClient} o.vault
   * @param {import('./rpc.js').Rpc} o.rpc
   * @param {string} o.chainId
   * @param {string} [o.token] the payment token, only used to check the relayer does not hold it
   * @param {import('./store.js').Store} [o.store]
   */
  constructor({ wallet, vault, rpc, chainId, token = null, store = null, clock = { now: () => Date.now() }, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), options = {}, log = () => {} }) {
    this.wallet = wallet;
    this.vault = vault;
    this.rpc = rpc;
    this.chainId = Number(chainId);
    this.token = token ? getAddress(token) : null;
    this.store = store;
    this.clock = clock;
    this.sleep = sleep;
    this.log = log;
    this.opts = { maxPerHour: 30, maxPerAgentPerHour: 10, maxDeadlineSeconds: 900, txType: 'legacy', gasBufferPercent: 120, waitMs: 60_000, pollMs: 2000, ...options };
    this.address = getAddress(wallet.address);
    this._queue = Promise.resolve();
    this._inflight = new Map(); // receiptId -> promise, so a double submit sends once
    this.counts = { sent: 0, dropped: 0 };
  }

  // ------------------------------------------------------------ rate limit (kept in the state file when there is one)
  _sends() {
    const now = this.clock.now();
    const list = (this.store?.get('relayer', 'sends') ?? this._mem ?? []).filter((s) => now - s.t < HOUR_MS);
    return list;
  }

  _recordSend(agent) {
    const list = [...this._sends(), { t: this.clock.now(), agent }];
    if (this.store) {
      this.store.put('relayer', 'sends', list);
      this.store.save();
    } else this._mem = list;
  }

  _checkLimits(agent) {
    const list = this._sends();
    if (list.length >= this.opts.maxPerHour) throw new AppError('relay_limit', `The relayer sends at most ${this.opts.maxPerHour} transactions an hour and the limit is used up. Try again later.`, { status: 429 });
    if (list.filter((s) => s.agent === agent).length >= this.opts.maxPerAgentPerHour) throw new AppError('relay_limit', `This agent has used its ${this.opts.maxPerAgentPerHour} relayed payments for this hour. Try again later.`, { status: 429 });
  }

  // ------------------------------------------------------------ status
  async status() {
    const out = { enabled: true, address: this.address, vault: this.vault.address, chainId: this.chainId, limits: { perHour: this.opts.maxPerHour, perAgentPerHour: this.opts.maxPerAgentPerHour, maxDeadlineSeconds: this.opts.maxDeadlineSeconds, defaultDeadlineSeconds: DEFAULT_INTENT_TTL_SECONDS }, sentLastHour: this._sends().length, counts: { ...this.counts } };
    try {
      out.gasBalanceWei = (await this.rpc.getBalance(this.address)).toString();
    } catch {
      out.gasBalanceWei = null;
    }
    if (this.token) {
      try {
        const data = `0x70a08231${this.address.slice(2).toLowerCase().padStart(64, '0')}`;
        const raw = await this.rpc.call({ to: this.token, data });
        out.holdsToken = BigInt(raw) > 0n;
        if (out.holdsToken) out.warning = 'The relayer wallet holds the payment token. It should hold only gas. Move the token out.';
      } catch {
        out.holdsToken = null;
      }
    }
    return out;
  }

  // ------------------------------------------------------------ validation
  parse(body) {
    if (!body || typeof body !== 'object' || Array.isArray(body)) throw new AppError('invalid_request', 'Send a JSON object with intent and signature.');
    for (const k of Object.keys(body)) {
      if (TARGET_KEYS.includes(k)) throw new AppError('wrong_target', 'The relayer calls only its configured vault. Remove the target fields from the request.', { status: 403 });
      if (!BODY_KEYS.has(k)) throw new AppError('invalid_request', `Unknown field "${k}". Send only intent and signature.`);
    }
    if (body.vault !== undefined && (typeof body.vault !== 'string' || body.vault.toLowerCase() !== this.vault.address.toLowerCase())) {
      throw new AppError('wrong_target', 'This relayer serves a different vault. It will not send to the address in the request.', { status: 403 });
    }
    if (body.chainId !== undefined && Number(body.chainId) !== this.chainId) throw new AppError('wrong_target', 'This relayer serves a different chain.', { status: 403 });
    const i = body.intent;
    if (!i || typeof i !== 'object' || Array.isArray(i)) throw new AppError('invalid_request', 'intent must be an object.');
    for (const k of Object.keys(i)) {
      if (TARGET_KEYS.includes(k)) throw new AppError('wrong_target', 'The relayer calls only its configured vault. Remove the target fields from the intent.', { status: 403 });
      if (!INTENT_KEYS.includes(k)) throw new AppError('invalid_request', `Unknown intent field "${k}".`);
    }
    let amount;
    if (typeof i.amount === 'string' && /^\d+$/.test(i.amount)) amount = BigInt(i.amount);
    else throw new AppError('invalid_request', 'amount must be a string of base units, for example "250000".');
    if (amount <= 0n || amount > MAX_U128) throw new AppError('invalid_request', 'amount must be above zero and fit in 128 bits.');
    if (!Number.isSafeInteger(i.deadline) || i.deadline <= 0) throw new AppError('invalid_request', 'deadline must be a unix time in seconds.');
    if (typeof body.signature !== 'string' || !isHexString(body.signature, 65)) throw new AppError('bad_signature', 'The signature must be 65 bytes of hex.');
    const payment = {
      owner: addr(i.owner, 'owner'),
      payee: addr(i.payee, 'payee'),
      amount,
      payeeNameHash: bytes32(i.payeeNameHash, 'payeeNameHash'),
      invoiceId: bytes32(i.invoiceId, 'invoiceId'),
      reasonHash: bytes32(i.reasonHash, 'reasonHash'),
      idempotencyKey: bytes32(i.idempotencyKey, 'idempotencyKey'),
    };
    return { payment, deadline: i.deadline, signature: body.signature };
  }

  async _chainTime() {
    try {
      const b = await this.rpc.getBlock('latest');
      if (b?.timestamp) return Number(b.timestamp);
    } catch {
      // fall through to the local clock
    }
    return Math.floor(this.clock.now() / 1000);
  }

  // ------------------------------------------------------------ the one entry point
  /** @returns {Promise<object>} a body for the HTTP layer. Throws AppError for a refusal. */
  async relay(body) {
    const { payment, deadline, signature } = this.parse(body);
    const receiptId = this.vault.receiptIdFor(payment.owner, payment.idempotencyKey);
    const existing = this._inflight.get(receiptId);
    if (existing) return existing; // the same intent twice at once is one transaction
    const p = this._relay(payment, deadline, signature, receiptId).finally(() => this._inflight.delete(receiptId));
    this._inflight.set(receiptId, p);
    return p;
  }

  async _relay(payment, deadline, signature, receiptId) {
    const drop = (e) => {
      this.counts.dropped += 1;
      return e;
    };
    // 1. the deadline, on chain time, and not absurdly far ahead
    const now = await this._chainTime();
    if (now > deadline) throw drop(new AppError(...REVERT_TEXT.SignatureExpired, { status: 422 }));
    if (deadline > now + this.opts.maxDeadlineSeconds) throw drop(new AppError('deadline_too_far', `The deadline is more than ${this.opts.maxDeadlineSeconds} seconds ahead. Sign with a short deadline (default ${DEFAULT_INTENT_TTL_SECONDS}).`, { status: 422 }));
    // 2. who signed, without spending anything
    let signer;
    try {
      signer = getAddress(recoverIntentSigner({ chainId: this.chainId, vault: this.vault.address, payment, deadline, signature }));
    } catch (e) {
      throw drop(new AppError('bad_signature', e.message, { status: 400 }));
    }
    const agent = await this.vault.getAgent(payment.owner, signer);
    if (!agent.exists || agent.revoked) throw drop(new AppError(...REVERT_TEXT.UnknownAgent, { status: 403 }));
    // 3. already done? The vault is the source of truth, so a replay returns the old result and sends nothing
    const prior = await this.vault.getReceipt(receiptId);
    if (prior.exists) return { status: 'duplicate', outcome: prior.status === 'Executed' ? 'Executed' : prior.status, receiptId, signer, sent: false, explanation: 'This payment was already made. Nothing was sent again.' };
    this._checkLimits(signer);
    // 4. dry run with eth_call from the relayer address
    const data = iface.encodeFunctionData('payBySig', [[payment.owner, payment.payee, payment.amount, payment.payeeNameHash, payment.invoiceId, payment.reasonHash, payment.idempotencyKey], deadline, signature]);
    let preview;
    try {
      const raw = await this.rpc.call({ from: this.address, to: this.vault.address, data });
      const [, status, reason] = iface.decodeFunctionResult('payBySig', raw);
      preview = { status: PAYMENT_STATUS[Number(status)], reason: BLOCK_REASON[Number(reason)] };
    } catch (e) {
      const name = revertName(e);
      if (name && REVERT_TEXT[name]) throw drop(new AppError(...REVERT_TEXT[name], { status: 422 }));
      throw drop(new AppError('rpc_unavailable', 'The relayer could not check the payment with the chain. Nothing was sent. Try again.', { status: 502 }));
    }
    if (preview.reason !== 'None') {
      const err = new AppError('blocked_preview', `The vault would block this payment: ${explainBlock(preview.reason)} Nothing was sent, so no gas was spent.`, { status: 422, details: { blockReason: preview.reason, explanation: explainBlock(preview.reason) } });
      throw drop(err);
    }
    // 5. send, one at a time so the nonce order is simple
    return this._enqueue(() => this._send({ payment, signer, data, receiptId }));
  }

  _enqueue(fn) {
    const run = this._queue.then(fn, fn);
    this._queue = run.catch(() => {});
    return run;
  }

  async _fees() {
    const fd = await this.rpc.getFeeData();
    if (this.opts.txType === 'eip1559' && fd.maxFeePerGas != null && fd.maxPriorityFeePerGas != null) return { type: 2, maxFeePerGas: BigInt(fd.maxFeePerGas), maxPriorityFeePerGas: BigInt(fd.maxPriorityFeePerGas) };
    const gp = BigInt(fd.gasPrice ?? fd.maxFeePerGas ?? 0n);
    if (gp <= 0n) throw new AppError('rpc_unavailable', 'The RPC returned no gas price. Nothing was sent.', { status: 502 });
    return { type: 0, gasPrice: gp };
  }

  async _send({ payment, signer, data, receiptId }) {
    let balance;
    try {
      balance = BigInt(await this.rpc.getBalance(this.address));
    } catch {
      throw new AppError('rpc_unavailable', 'The relayer could not read its own gas balance. Nothing was sent.', { status: 502 });
    }
    if (balance <= 0n) throw new AppError('relayer_unfunded', 'The relayer has no gas left, so it cannot send. Fund its address with the network gas token.', { status: 503 });
    let raw;
    let txHash;
    try {
      const [nonce, fees, est] = await Promise.all([this.rpc.getTransactionCount(this.address, 'pending'), this._fees(), this.rpc.estimateGas({ from: this.address, to: this.vault.address, data })]);
      const tx = { chainId: this.chainId, nonce, to: this.vault.address, data, value: 0n, gasLimit: (BigInt(est) * BigInt(this.opts.gasBufferPercent)) / 100n };
      Object.assign(tx, fees.type === 2 ? { type: 2, maxFeePerGas: fees.maxFeePerGas, maxPriorityFeePerGas: fees.maxPriorityFeePerGas } : { type: 0, gasPrice: fees.gasPrice });
      raw = await this.wallet.signTransaction(tx);
      txHash = Transaction.from(raw).hash;
      await this.rpc.broadcast(raw);
    } catch (e) {
      if (e instanceof AppError) throw e;
      if (e?.code === 'INSUFFICIENT_FUNDS') throw new AppError('relayer_unfunded', 'The relayer has no gas left, so it cannot send. Fund its address with the network gas token.', { status: 503 });
      const name = revertName(e);
      if (name && REVERT_TEXT[name]) throw new AppError(...REVERT_TEXT[name], { status: 422 });
      this.log(`relay send failed, code ${e?.code ?? 'unknown'}`);
      throw new AppError('relay_failed', 'The relayer could not send the transaction. Nothing was paid. Try again.', { status: 502 });
    }
    this._recordSend(signer);
    this.counts.sent += 1;
    this.log(`relayed ${receiptId} in ${txHash}`);
    // wait for it, bounded. Never send the same intent twice: a slow chain returns pending with the hash.
    const started = this.clock.now();
    for (;;) {
      let tr = null;
      try {
        tr = await this.rpc.getTransactionReceipt(txHash);
      } catch {
        // keep waiting, the transaction is already sent
      }
      if (tr) {
        if (Number(tr.status) === 0) throw new AppError('tx_reverted', 'The transaction reverted, so no payment was made. The relayer paid the gas.', { status: 502, details: { txHash } });
        const out = this.vault.outcomeFromLogs(tr.logs, { receiptId, idempotencyKey: payment.idempotencyKey, owner: payment.owner });
        if (!out) throw new AppError('no_payment_event', 'The transaction was mined but the vault emitted no payment event for this intent.', { status: 502, details: { txHash } });
        return {
          status: 'ok',
          sent: true,
          outcome: out.paymentStatus,
          blockReason: out.blockReason,
          explanation: out.paymentStatus === 'Blocked' ? explainBlock(out.blockReason) : out.paymentStatus === 'Pending' ? "Waiting for the owner's approval." : 'The payment went through. The relayer paid the gas.',
          receiptId,
          txHash,
          blockNumber: Number(tr.blockNumber),
          signer,
          relayer: this.address,
          gasPaidBy: 'relayer',
        };
      }
      if (this.clock.now() - started > this.opts.waitMs) {
        return { status: 'pending', sent: true, outcome: 'Unknown', receiptId, txHash, signer, relayer: this.address, gasPaidBy: 'relayer', explanation: 'The transaction was sent but is not mined yet. Look it up by the receipt id. Do not sign a new intent for the same payment.' };
      }
      await this.sleep(this.opts.pollMs);
    }
  }
}
