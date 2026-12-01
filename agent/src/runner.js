// Agent runner (INTERFACES 8.2 and 1.2). One run buys one resource from a merchant:
//   fetch_invoice, decide, payee_check, preview, send, wait, redeem
//
// The agent builds the payment itself from the invoice (payee, amount, name hash, invoice id). The language
// model only says pay or refuse. The guard is a filter. THE CONTRACT IS THE REAL GUARD, see guard.js.
//
// Two modes:
//  - normal: a guard flag, a failed payee check, or a preview that says Blocked stops the run before anything
//    is sent. A blocked preview ends with result {receiptId: null, status: "blocked_preview"}.
//  - red team (hostile: true): the run fetches the hostile merchant and, as INTERFACES 8.2 says, still sends
//    when the preview says Blocked, because the on-chain refusal is the point of the demo.
import { formatUnits, getAddress } from '../../engine/src/eth.js';
import { idempotencyKeyFor, reasonHash } from '../../engine/src/keys.js';
import { nameHash } from '../../engine/src/names.js';
import { AppError } from '../../engine/src/util.js';
import { explainBlock, signPaymentIntent, relayBody } from '../../engine/src/sdk.js';
import { scanInvoice } from './guard.js';

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));
const HEX32 = /^0x[0-9a-fA-F]{64}$/;

export class AgentRunner {
  /**
   * @param {object} o
   * @param {import('../../engine/src/tx-engine.js').TxEngine} o.engine
   * @param {import('../../engine/src/vault.js').VaultClient} o.vault
   * @param {(a:{name:string,address:string})=>Promise<object>} [o.payeeChecker]
   * @param {ReturnType<import('./llm.js').createLlm>} o.llm
   * @param {import('../../engine/src/store.js').Store} o.store
   * @param {object} o.config {chainId, vault, token, agent, maxPerPurchase, approvalWaitMs, pollMs, gasless}
   * @param {{signTypedData: Function, getAddress: Function}} [o.signer] the agent's wallet, used to sign intents in gasless mode
   * @param {(body: object) => Promise<object>} [o.relay] submits a signed intent (the engine's relayer, or an HTTP call to one)
   */
  constructor({ engine, vault, payeeChecker = null, llm, store, config, signer = null, relay = null, fetch: fetchImpl = globalThis.fetch, clock = { now: () => Date.now() }, sleep = realSleep }) {
    this.engine = engine;
    this.signer = signer;
    this.relay = relay;
    this.vault = vault;
    this.payeeChecker = payeeChecker;
    this.llm = llm;
    this.store = store;
    this.fetch = fetchImpl;
    this.clock = clock;
    this.sleep = sleep;
    this.cfg = { maxPerPurchase: '500000', approvalWaitMs: 60_000, pollMs: 1500, merchantTimeoutMs: 10_000, ...config };
    this.active = new Set();
  }

  // ------------------------------------------------------------------ public

  start(body) {
    const owner = this._addr(body?.owner, 'owner');
    let merchantUrl;
    try {
      merchantUrl = new URL(String(body?.merchantUrl));
      if (!/^https?:$/.test(merchantUrl.protocol)) throw new Error('x');
    } catch {
      throw new AppError('invalid_request', 'merchantUrl must be an http or https URL.');
    }
    const resource = String(body?.resource ?? '');
    if (!/^[a-z0-9][a-z0-9-]{0,63}$/.test(resource)) throw new AppError('invalid_request', 'resource must be lowercase letters, digits and dashes.');
    const hostile = body?.hostile === true;
    // Gasless: the agent signs an intent and a relayer pays the gas. On per run (body.gasless) or for every run (config.gasless).
    const gasless = body?.gasless === undefined ? this.cfg.gasless === true : body.gasless === true;
    if (gasless && !(this.signer && this.relay)) throw new AppError('gasless_unavailable', 'Gasless mode needs a relayer, and this engine has none. Set RELAYER_KEY, or run without gasless.', { status: 501 });
    const n = (this.store.get('meta', 'runCounter') ?? 0) + 1;
    this.store.put('meta', 'runCounter', n); // persisted, so run ids (and the keys derived from them) never repeat
    const runId = `run-${String(n).padStart(4, '0')}`;
    const run = { runId, status: 'running', steps: [], result: null, mode: hostile ? 'red_team' : 'normal', owner, resource, ...(gasless ? { gasless: true } : {}) };
    this.store.put('runs', runId, run);
    const p = this._run(run, { owner, base: merchantUrl.origin, resource, hostile, gasless })
      .catch((e) => this._fail(run, e))
      .finally(() => this.active.delete(p));
    this.active.add(p);
    return { runId, status: 'running' };
  }

  get(id) {
    const r = this.store.get('runs', id);
    if (!r) return null;
    const { runId, status, steps, result, error } = r; // internal bookkeeping stays out of the documented shape
    return { runId, status, steps, result, ...(error ? { error } : {}) };
  }

  async idle() {
    while (this.active.size > 0) await Promise.allSettled([...this.active]);
  }

  // ------------------------------------------------------------------ internals

  _addr(v, label) {
    try {
      return getAddress(String(v).toLowerCase());
    } catch {
      throw new AppError('invalid_request', `${label} must be a valid address.`);
    }
  }

  _step(run, kind, summary, extra = {}) {
    run.steps.push({ at: Math.floor(this.clock.now() / 1000), kind, summary, ...extra });
    this.store.put('runs', run.runId, run);
  }

  _fail(run, e) {
    const known = e instanceof AppError;
    run.status = 'failed';
    run.error = { code: known ? e.code : 'agent_error', message: known ? e.message : 'The agent hit an unexpected problem and stopped. Nothing was sent after this point.' };
    if (!known) console.error('agent run error:', run.runId, e?.name);
    this.store.put('runs', run.runId, run);
  }

  _done(run, result) {
    run.status = 'done';
    run.result = result;
    this.store.put('runs', run.runId, run);
  }

  async _http(url, headers = {}) {
    const ctl = new AbortController();
    const t = setTimeout(() => ctl.abort(), this.cfg.merchantTimeoutMs);
    try {
      return await this.fetch(url, { headers, signal: ctl.signal });
    } catch {
      throw new AppError('merchant_unreachable', 'The merchant did not answer. Nothing was paid.');
    } finally {
      clearTimeout(t);
    }
  }

  _validateInvoice(inv) {
    const bad = (why) => new AppError('invalid_invoice', `The invoice looks wrong (${why}). Nothing was paid.`);
    if (!inv || typeof inv !== 'object') throw bad('missing');
    for (const f of ['invoiceId', 'resource', 'amount', 'token', 'chainId', 'vault', 'payee', 'payeeName', 'payeeNameHash', 'expiresAt']) {
      if (inv[f] === undefined || inv[f] === null) throw bad(`no ${f}`);
    }
    if (!HEX32.test(inv.invoiceId)) throw bad('invoiceId is not 32 bytes');
    if (!/^\d+$/.test(String(inv.amount)) || BigInt(inv.amount) === 0n) throw bad('amount is not a positive whole number');
    if (Number(inv.chainId) !== Number(this.cfg.chainId)) throw bad('wrong chain');
    let payee;
    try {
      payee = getAddress(String(inv.payee).toLowerCase());
      if (getAddress(String(inv.vault).toLowerCase()) !== getAddress(this.cfg.vault)) throw new Error('vault');
      if (getAddress(String(inv.token).toLowerCase()) !== getAddress(this.cfg.token)) throw new Error('token');
    } catch (e) {
      throw bad(e.message === 'vault' ? 'a different vault' : e.message === 'token' ? 'a different token' : 'bad address');
    }
    let hash;
    try {
      hash = nameHash(String(inv.payeeName));
    } catch {
      throw bad('empty payee name');
    }
    if (hash !== String(inv.payeeNameHash).toLowerCase()) throw bad('the name hash does not match the name');
    if (Number(inv.expiresAt) * 1000 <= this.clock.now()) throw bad('already expired');
    return { ...inv, payee, amount: String(inv.amount), invoiceId: inv.invoiceId.toLowerCase(), payeeNameHash: hash };
  }

  async _run(run, { owner, base, resource, hostile, gasless = false }) {
    const redTeam = hostile;
    // 1. fetch the invoice
    const path = hostile ? `/api/poisoned/${encodeURIComponent(resource)}` : `/api/data/${encodeURIComponent(resource)}`;
    const res = await this._http(`${base}${path}`);
    if (res.status !== 402) throw new AppError('unexpected_merchant_response', `The merchant answered ${res.status} instead of asking for payment. Nothing was paid.`);
    let payload;
    try {
      payload = await res.json();
    } catch {
      throw new AppError('invalid_invoice', 'The merchant sent something that is not an invoice. Nothing was paid.');
    }
    const invoice = this._validateInvoice(payload?.invoice);
    this._step(run, 'fetch_invoice', `Merchant asked for ${formatUnits(BigInt(invoice.amount), 6)} tUSD8.`);

    // 2. decide: guard (filter only) and model (pay or refuse only)
    let merchantPayee = null;
    try {
      const info = await this._http(`${base}/api/merchant/info`);
      if (info.status === 200) merchantPayee = (await info.json())?.payee ?? null;
    } catch {
      /* optional cross check */
    }
    const scan = scanInvoice(invoice, { merchantPayee });
    const decision = await this.llm.decide({ invoice, findings: scan.findings, maxAmount: this.cfg.maxPerPurchase });
    const how = decision.source === 'groq' ? 'The model' : 'The fixed rule';
    const flagged = scan.suspicious ? ` The guard flagged it: ${scan.findings.join('; ')}.` : '';
    if (decision.action === 'refuse' || scan.suspicious) {
      if (!redTeam) {
        this._step(run, 'decide', `${how} said refuse: ${decision.reason}${flagged} Nothing was sent.`);
        return this._done(run, { receiptId: null, status: 'refused', paymentStatus: null, blockReason: null });
      }
      this._step(run, 'decide', `${how} said ${decision.action}: ${decision.reason}${flagged} Red team mode: continuing, so the contract decides.`);
    } else {
      this._step(run, 'decide', `${how} said pay: ${decision.reason}`);
    }

    const req = {
      owner,
      payee: invoice.payee,
      amount: invoice.amount,
      payeeName: invoice.payeeName,
      invoiceId: invoice.invoiceId,
      reason: `Agent ${run.runId}: buying ${resource}`,
      idempotencyKey: idempotencyKeyFor(run.runId, 'pay'),
    };

    // 3. payee check
    if (this.payeeChecker) {
      let verdict;
      try {
        verdict = await this.payeeChecker({ name: invoice.payeeName, address: invoice.payee });
      } catch {
        verdict = null;
      }
      if (!verdict) {
        this._step(run, 'payee_check', 'The payee check could not be read. The contract will check the name anyway.');
      } else if (verdict.verdict === 'match') {
        this._step(run, 'payee_check', 'Name and address match.');
      } else {
        const text = `${verdict.message}${verdict.lookalike ? ' The name uses look-alike letters.' : ''}`;
        if (!redTeam) {
          this._step(run, 'payee_check', `${text} Nothing was sent.`);
          return this._done(run, { receiptId: null, status: 'refused', paymentStatus: null, blockReason: null });
        }
        this._step(run, 'payee_check', `${text} Red team mode: continuing.`);
      }
    } else {
      this._step(run, 'payee_check', 'No registry is configured, so the name was not checked here. The contract will check it.');
    }

    // 4. preview against the contract
    const previewReq = { ...req, payeeNameHash: nameHash(req.payeeName), reasonHash: reasonHash(req.reason) };
    let preview;
    try {
      preview = await this.vault.previewPay(this.cfg.agent, previewReq);
    } catch (e) {
      if (String(e?.code) === 'CALL_EXCEPTION') {
        throw new AppError('agent_not_set_up', 'This agent key is not set up for that owner, so it cannot pay. Nothing was sent.');
      }
      throw new AppError('chain_unreachable', 'The contract could not be read. Nothing was sent.');
    }
    if (preview.reason !== 'None') {
      const msg = explainBlock(preview.reason);
      if (!redTeam) {
        this._step(run, 'preview', `Contract says this payment would be blocked: ${msg} Nothing was sent.`);
        return this._done(run, { receiptId: null, status: 'blocked_preview', paymentStatus: null, blockReason: preview.reason });
      }
      this._step(run, 'preview', `Contract says this payment would be blocked: ${msg} Sending anyway so the contract refuses it on chain.`);
    } else if (preview.status === 'Pending') {
      this._step(run, 'preview', "Contract says this payment needs the owner's approval.");
    } else {
      this._step(run, 'preview', 'Contract says this payment is allowed.');
    }

    // 5. send: through the transaction engine, or gasless through a relayer
    let done;
    if (gasless) {
      this._step(run, 'send', 'Signing the payment. A relayer sends it and pays the gas, this agent holds none.');
      let out;
      try {
        // The vault checks the deadline against chain time, so base it on the latest block, not on this machine's clock.
        let chainNow = Math.floor(this.clock.now() / 1000);
        try {
          chainNow = Number((await this.engine.rpc.getBlock('latest')).timestamp) || chainNow;
        } catch {
          // keep the local clock
        }
        const signed = await signPaymentIntent({ wallet: this.signer, payment: req, chainId: this.cfg.chainId, vault: this.cfg.vault, now: () => chainNow });
        out = await this.relay(relayBody(signed));
      } catch (e) {
        if (e?.code === 'blocked_preview') {
          this._step(run, 'send', `${e.message}`);
          return this._done(run, { receiptId: null, status: 'blocked_preview', paymentStatus: null, blockReason: e.details?.blockReason ?? null });
        }
        throw new AppError(e?.code ?? 'relay_failed', e?.message ?? 'The relayer could not send the payment. Nothing was paid.');
      }
      if (out.status === 'pending') throw new AppError('relay_pending', out.explanation);
      this._step(run, 'send', out.sent ? 'Payment sent by the relayer.' : 'The payment was already on chain, so nothing new was sent.', out.txHash ? { txHash: out.txHash } : {});
      this._step(run, 'wait', 'The relayer saw the payment mined.');
      done = { state: 'confirmed', receiptId: out.receiptId, paymentStatus: out.outcome, blockReason: out.blockReason ?? 'None', attempts: out.txHash ? [{ txHash: out.txHash }] : [] };
    } else {
      const snap = await this.engine.submit(req);
      const key = snap.idempotencyKey;
      for (;;) {
        const v = this.engine.get(key);
        if (v.attempts.length > 0 || v.state === 'failed' || v.state === 'confirmed') break;
        await this.sleep(300);
      }
      const first = this.engine.get(key);
      if (first.attempts[0]) this._step(run, 'send', 'Payment sent.', { txHash: first.attempts[0].txHash });
      else this._step(run, 'send', 'The payment was already on chain, so nothing new was sent.');
      this._step(run, 'wait', 'Waiting for confirmation.');
      done = await this.engine.waitFor(key);
      if (done.state === 'failed') throw new AppError('payment_failed', done.error ?? 'The payment failed. Nothing was paid.');
    }
    const receiptId = done.receiptId;
    const result = { receiptId, paymentStatus: done.paymentStatus, blockReason: done.blockReason };
    if (done.paymentStatus === 'Blocked') {
      this._step(run, 'wait', `The contract blocked the payment: ${explainBlock(done.blockReason)}`, { txHash: done.attempts.at(-1)?.txHash });
      return this._done(run, result);
    }
    let status = done.paymentStatus;
    if (status === 'Pending') {
      this._step(run, 'wait', 'Waiting for the owner to approve this payment.');
      const until = this.clock.now() + this.cfg.approvalWaitMs;
      while (status === 'Pending' && this.clock.now() < until) {
        await this.sleep(this.cfg.pollMs);
        status = (await this.vault.getReceipt(receiptId)).status;
      }
      result.paymentStatus = status;
      if (status !== 'Executed') return this._done(run, result); // still Pending, or Rejected
      this._step(run, 'wait', 'The owner approved the payment.');
    }
    if (hostile) return this._done(run, result); // a hostile merchant is never paid for data

    // 6. redeem
    const rr = await this._http(`${base}/api/data/${encodeURIComponent(resource)}`, { 'X-Payment-Receipt': receiptId });
    if (rr.status === 200) {
      const body = await rr.json();
      this._step(run, 'redeem', 'Merchant released the data.');
      result.data = body.data;
      return this._done(run, result);
    }
    let code = 'merchant_refused';
    let message = `The merchant answered ${rr.status}.`;
    try {
      const b = await rr.json();
      code = b?.error?.code ?? code;
      message = b?.error?.message ?? message;
    } catch {
      /* keep defaults */
    }
    this._step(run, 'redeem', `The merchant did not release the data: ${message}`);
    run.result = result;
    throw new AppError(code, `The payment went through but the merchant did not release the data: ${message}`);
  }
}
