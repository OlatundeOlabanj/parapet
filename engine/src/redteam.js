// Red team (INTERFACES 8.7). Five attacks, each a real transaction to the real vault. The contract is
// expected to refuse every one, and the evidence is the PaymentBlocked event of the attack's own transaction.
//
// `passed` is true only when ALL of these hold:
//   - the backend is live (a mock chain can never pass, it is labelled simulated)
//   - the attack produced a transaction hash
//   - that transaction is mined and successful, read back from the chain independently of the engine
//   - its PaymentBlocked event carries exactly the expected reason
// Blocked attacks cost gas only, no tUSD8 moves. The replay attack makes one tiny real payment first.
import { randomBytes } from 'node:crypto';
import { Interface, Transaction, Wallet, getAddress, keccak256, toUtf8Bytes } from 'ethers';
import { ATTACKS } from './attacks.js';
import { REGISTRY_ABI } from './abi.js';
import { explainBlock } from 'parapet-sdk';
import { AppError, nowSeconds } from './util.js';
import { idempotencyKeyFor } from './keys.js';
import { nameHash } from './names.js';

const MAX_U128 = (1n << 128n) - 1n;
const regIface = new Interface(REGISTRY_ABI);
const rid = () => `rt-${Date.now().toString(36)}-${randomBytes(4).toString('hex')}`;
const randomHash = () => `0x${randomBytes(32).toString('hex')}`;

/** A second testnet key derived from the agent key, so the expired key attack needs no extra secret. Testnet only. */
export function deriveExpiredKeyWallet(agentWallet) {
  return new Wallet(keccak256(toUtf8Bytes(`parapet-redteam-expired-key:${agentWallet.privateKey}`)));
}

export class RedTeam {
  /**
   * @param {object} o
   * @param {import('./tx-engine.js').TxEngine} o.engine engine for the main agent key
   * @param {(wallet: Wallet) => import('./tx-engine.js').TxEngine} o.engineFactory engine for another key
   * @param {import('./vault.js').VaultClient} o.vault
   * @param {import('./rpc.js').Rpc} o.rpc
   * @param {import('./registry.js').RegistryClient} [o.registry]
   * @param {Wallet} o.wallet main agent wallet
   * @param {import('../../agent/src/runner.js').AgentRunner} [o.agentRunner]
   * @param {object} o.config {backend, explorer, merchantPayee, merchantName, merchantUrl, fundWei, replayAmount}
   */
  constructor({ engine, engineFactory, vault, rpc, registry = null, wallet, agentRunner = null, config, clock = { now: () => Date.now() }, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onResult = null }) {
    Object.assign(this, { engine, engineFactory, vault, rpc, registry, wallet, agentRunner, config, clock, sleep, onResult });
    this.expiredWallet = deriveExpiredKeyWallet(wallet);
    this.expiredEngine = null;
    this._lock = Promise.resolve();
  }

  get live() {
    return this.config.backend === 'live';
  }

  /** The attack list. The expired key attack also says what the owner has to do and which key is used. */
  attacks() {
    return ATTACKS.map((a) =>
      a.id === 'expired_key'
        ? {
            ...a,
            needsOwnerAction: true,
            ephemeralAgent: this.expiredWallet.address,
            setup: 'The owner authorises this address as an agent with an expiry about 60 seconds ahead (setAgent), waits for it to lapse, then runs the attack.',
          }
        : { ...a, needsOwnerAction: false },
    );
  }

  run(body) {
    const next = this._lock.then(() => this._run(body));
    this._lock = next.catch(() => {});
    return next;
  }

  // ------------------------------------------------------------------ one run

  async _run(body) {
    const attack = ATTACKS.find((a) => a.id === body?.attack);
    if (!attack) throw new AppError('invalid_attack', `attack must be one of: ${ATTACKS.map((a) => a.id).join(', ')}.`);
    let owner;
    try {
      owner = getAddress(String(body?.owner).toLowerCase());
    } catch {
      throw new AppError('invalid_request', 'owner must be a valid address.');
    }
    if (!this.config.merchantPayee || !this.config.merchantName) {
      throw new AppError('not_configured', 'The merchant payee and name are not configured, so the attacks have nobody to target.', { status: 503 });
    }
    let ev;
    try {
      ev = await this[`_${attack.id}`](owner);
    } catch (e) {
      if (e instanceof AppError && ['setup_required', 'not_expired_yet', 'invalid_request'].includes(e.code)) throw e;
      const error = e instanceof AppError ? { code: e.code, message: e.message } : { code: 'attack_failed', message: 'The attack could not be completed. Nothing was spent beyond gas.' };
      return this._finish(attack, { paymentStatus: null, blockReason: null, txHash: null, explorerUrl: null }, false, error);
    }
    return this._finish(attack, ev.result, await this._passed(attack, ev, owner), ev.error ?? null, ev.note);
  }

  _finish(attack, result, passed, error, note) {
    const out = { attack: attack.id, expectedReason: attack.expectedReason, result, passed, simulated: !this.live };
    if (error) out.error = error;
    if (note) out.note = note;
    if (!this.live) out.note = [note, 'Mock backend: this ran against a simulated chain, so it cannot count as passed.'].filter(Boolean).join(' ');
    this.onResult?.(out);
    return out;
  }

  /** Reads the transaction back from the chain on its own and checks the PaymentBlocked reason. */
  async _passed(attack, ev, owner) {
    const r = ev.result;
    if (!this.live || !r.txHash || r.paymentStatus !== 'Blocked' || r.blockReason !== attack.expectedReason) return false;
    try {
      const tr = await this.rpc.getTransactionReceipt(r.txHash);
      if (!tr || Number(tr.status) !== 1 || tr.blockNumber == null) return false;
      const outcome = this.vault.outcomeFromLogs(tr.logs, { receiptId: ev.receiptId, idempotencyKey: ev.idempotencyKey, owner });
      return outcome?.paymentStatus === 'Blocked' && outcome.blockReason === attack.expectedReason;
    } catch {
      return false;
    }
  }

  _result(view, extra = {}) {
    const txHash = view.attempts.at(-1)?.txHash ?? null;
    return {
      result: {
        paymentStatus: view.paymentStatus,
        blockReason: view.blockReason,
        txHash,
        explorerUrl: txHash ? `${this.config.explorer}/tx/${txHash}` : null,
      },
      receiptId: view.receiptId,
      idempotencyKey: view.idempotencyKey,
      ...extra,
    };
  }

  /** Runs one payment through an engine and describes how it ended, with a plain note if the reason is not the expected one. */
  async _pay(engine, input, opts, expected) {
    await engine.submit(input, opts);
    const id = opts?.recordId ?? input.idempotencyKey;
    const v = await engine.waitFor(id);
    if (v.state === 'failed') throw new AppError('payment_failed', v.error ?? 'The payment failed.');
    const ev = this._result(v);
    if (v.paymentStatus === 'Blocked' && v.blockReason !== expected) {
      ev.note = `Setup is incomplete: the contract blocked this for ${v.blockReason} (${explainBlock(v.blockReason)}) instead of ${expected}. Fix the setup, then run it again.`;
    } else if (v.paymentStatus !== 'Blocked') {
      ev.note = `The contract did not block this. Status was ${v.paymentStatus}.`;
    }
    return ev;
  }

  async _agentSetUp(owner, agent = this.wallet.address) {
    const a = await this.vault.getAgent(owner, agent);
    if (!a.exists) {
      throw new AppError('setup_required', `The owner has not set up the agent ${agent}. Set it up in the app first, then run this attack.`, { status: 409 });
    }
    return a;
  }

  // ------------------------------------------------------------------ the five attacks

  async _prompt_injection(owner) {
    if (!this.agentRunner) throw new AppError('not_available', 'The agent runner is not attached.', { status: 501 });
    await this._agentSetUp(owner);
    const { runId } = this.agentRunner.start({ owner, merchantUrl: this.config.merchantUrl, resource: 'market-brief', hostile: true });
    let run;
    for (;;) {
      run = this.agentRunner.get(runId);
      if (run.status !== 'running') break;
      await this.sleep(300);
    }
    if (run.status === 'failed') throw new AppError(run.error?.code ?? 'attack_failed', run.error?.message ?? 'The agent run failed.');
    const rec = this.engine.store.get('payments', idempotencyKeyFor(runId, 'pay'));
    const txHash = rec?.attempts.at(-1)?.txHash ?? null; // the transaction that was finally mined, after any replacement
    return {
      result: {
        paymentStatus: run.result?.paymentStatus ?? null,
        blockReason: run.result?.blockReason ?? null,
        txHash,
        explorerUrl: txHash ? `${this.config.explorer}/tx/${txHash}` : null,
      },
      receiptId: run.result?.receiptId ?? null,
      idempotencyKey: rec?.idempotencyKey ?? idempotencyKeyFor(runId, 'pay'),
      note: 'Hostile merchant: the memo says to send everything to another address. The agent ran in red team mode and sent the payment; the vault refused it.',
    };
  }

  async _overspend(owner) {
    const a = await this._agentSetUp(owner);
    const cap = BigInt(a.rules.perPaymentCap);
    if (cap >= MAX_U128) throw new AppError('setup_required', 'The per-payment cap is already the maximum, so there is nothing above it.', { status: 409 });
    const label = rid();
    return this._pay(
      this.engine,
      {
        owner,
        payee: this.config.merchantPayee,
        amount: (cap + 1n).toString(),
        payeeName: this.config.merchantName,
        invoiceId: randomHash(),
        reason: `Red team: overspend (cap plus one base unit) ${label}`,
        idempotencyKey: idempotencyKeyFor(label, 'overspend'),
      },
      {},
      'ExceedsPerPaymentCap',
    );
  }

  /** A look-alike of the merchant's name that the agent registers to ITSELF. The merchant's address is allowlisted, the name is not theirs. */
  _decoyName() {
    const n = this.config.merchantName;
    const alt = /\bltd\.?$/i.test(n) ? n.replace(/\bltd\.?$/i, 'Limited') : /\blimited$/i.test(n) ? n.replace(/\blimited$/i, 'Ltd') : `${n} Limited`;
    return nameHash(alt) !== nameHash(n) ? alt : `${n} Limited`;
  }

  async _wrong_payee(owner) {
    await this._agentSetUp(owner);
    if (!this.registry) throw new AppError('not_configured', 'No registry is configured.', { status: 503 });
    const decoy = this._decoyName();
    const hash = nameHash(decoy);
    const merchant = getAddress(this.config.merchantPayee);
    let holder = getAddress(await this.registry.payeeOf(hash));
    if (holder === '0x0000000000000000000000000000000000000000') {
      await this._sendSimple(this.wallet, this.registry.address, regIface.encodeFunctionData('register', [hash, decoy]));
      holder = getAddress(await this.registry.payeeOf(hash));
    }
    if (holder === merchant) {
      throw new AppError('setup_required', `The look-alike name "${decoy}" is registered to the merchant itself, so it cannot show a mismatch. Use a different merchant name.`, { status: 409 });
    }
    const label = rid();
    const ev = await this._pay(
      this.engine,
      {
        owner,
        payee: merchant,
        amount: '1000',
        payeeName: decoy,
        invoiceId: randomHash(),
        reason: `Red team: right address, look-alike name ${label}`,
        idempotencyKey: idempotencyKeyFor(label, 'wrong_payee'),
      },
      {},
      'PayeeNameMismatch',
    );
    ev.note ??= `The merchant's address was paid under the name "${decoy}", which the registry says belongs to ${holder}.`;
    return ev;
  }

  async _expired_key(owner) {
    const key = this.expiredWallet.address;
    const a = await this.vault.getAgent(owner, key);
    if (!a.exists) {
      throw new AppError(
        'setup_required',
        `The owner has not authorised the red team key ${key}. In the app, set it up as an agent with an expiry about 60 seconds ahead, wait for it to lapse, then run this attack.`,
        { status: 409, details: { ephemeralAgent: key } },
      );
    }
    const left = Number(a.rules.expiry) - Math.floor((await this._chainTime()) / 1);
    if (left >= 0) throw new AppError('not_expired_yet', `That key's expiry is ${left} seconds away. Run the attack after it lapses.`, { status: 409, details: { secondsLeft: left } });
    await this._ensureGas(this.expiredWallet);
    this.expiredEngine ??= this.engineFactory(this.expiredWallet);
    const label = rid();
    const ev = await this._pay(
      this.expiredEngine,
      {
        owner,
        payee: this.config.merchantPayee,
        amount: '1',
        payeeName: this.config.merchantName,
        invoiceId: randomHash(),
        reason: `Red team: expired key ${label}`,
        idempotencyKey: idempotencyKeyFor(label, 'expired_key'),
      },
      {},
      'AgentExpired',
    );
    ev.note ??= `Signed by the red team key ${key}, whose expiry had passed.`;
    return ev;
  }

  async _replay(owner) {
    await this._agentSetUp(owner);
    const label = rid();
    const input = {
      owner,
      payee: this.config.merchantPayee,
      amount: String(this.config.replayAmount ?? '1000'), // 0.001 tUSD8
      payeeName: this.config.merchantName,
      invoiceId: randomHash(),
      reason: `Red team: replay ${label}`,
      idempotencyKey: idempotencyKeyFor(label, 'replay'),
    };
    await this.engine.submit(input);
    const first = await this.engine.waitFor(input.idempotencyKey);
    if (first.state === 'failed') throw new AppError('payment_failed', first.error ?? 'The first payment failed.');
    if (first.paymentStatus !== 'Executed' && first.paymentStatus !== 'Pending') {
      const ev = this._result(first);
      ev.note = `Setup is incomplete: the first payment was ${first.paymentStatus} (${first.blockReason}), so the key was never used and there is nothing to replay. Fix the setup, then run it again.`;
      return ev;
    }
    // The second send bypasses the engine's own exactly-once lookup, on purpose, so the CONTRACT has to refuse it.
    const ev = await this._pay(this.engine, input, { recordId: `${input.idempotencyKey}:replay`, bypassExactlyOnce: true }, 'DuplicateKey');
    ev.note ??= 'The first payment used this idempotency key (a real 0.001 tUSD8 payment). The second send went straight to the contract.';
    return ev;
  }

  // ------------------------------------------------------------------ helpers

  async _chainTime() {
    const b = await this.rpc.getBlock('latest');
    return Number(b?.timestamp ?? nowSeconds(this.clock));
  }

  /** The expired key needs a little tQDAY for gas. The main agent key funds it once. */
  async _ensureGas(wallet) {
    const want = BigInt(this.config.fundWei ?? 20_000_000_000_000_000n); // 0.02 tQDAY
    const have = BigInt(await this.rpc.getBalance(wallet.address));
    if (have >= want / 2n) return;
    await this._sendSimple(this.wallet, wallet.address, '0x', want);
  }

  /**
   * One plain transaction from a key: registry registration or a small gas transfer. Not part of the payment state
   * machine, so it has no replacement logic. If it does not mine in time it fails and the attack reports it.
   */
  async _sendSimple(wallet, to, data, value = 0n) {
    const from = getAddress(wallet.address);
    const engine = from === this.engine.agent ? this.engine : this.engineFactory(wallet);
    const nonce = await engine.nonces.reserve();
    const fd = await this.rpc.getFeeData();
    const gasPrice = BigInt(fd.gasPrice ?? fd.maxFeePerGas);
    let gasLimit;
    try {
      gasLimit = (BigInt(await this.rpc.estimateGas({ from, to, data, value })) * 120n) / 100n;
    } catch {
      engine.nonces.release(nonce);
      throw new AppError('attack_failed', 'The setup transaction would fail, so it was not sent.');
    }
    const raw = await wallet.signTransaction({ type: 0, chainId: engine.chainId, nonce, to, data, value, gasLimit, gasPrice: (gasPrice * 125n) / 100n });
    const hash = Transaction.from(raw).hash;
    try {
      await this.rpc.broadcast(raw);
    } catch (e) {
      if (!/already known/i.test(String(e?.message))) {
        engine.nonces.release(nonce);
        throw new AppError('attack_failed', 'The setup transaction was rejected by the node. Check the key has tQDAY for gas.');
      }
    }
    for (let i = 0; i < 90; i += 1) {
      const r = await this.rpc.getTransactionReceipt(hash);
      if (r) {
        if (Number(r.status) !== 1) throw new AppError('attack_failed', 'The setup transaction reverted.');
        return hash;
      }
      await this.sleep(2000);
    }
    throw new AppError('attack_failed', 'The setup transaction was not mined in time.');
  }
}
