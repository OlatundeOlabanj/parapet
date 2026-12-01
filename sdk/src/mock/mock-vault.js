// SIMULATED vault that follows IAllowanceVault and the frozen check order (INTERFACES.md 3.3).
// It exists so the engine, merchant and agent can be tested with no chain. It is not the contract.
// Where the interface is silent (exact expiry boundary) this mock picks: blocked when now > expiry.
import { getAddress, ZeroAddress, ZeroHash } from 'ethers';
import { receiptIdFor } from '../keys.js';
import { BLOCK_REASON } from '../abi.js';
import { MockRevert } from './mock-registry.js';
import { recoverIntentSigner } from '../intent.js';

const MAX_U128 = (1n << 128n) - 1n;
const reasonIndex = (name) => BLOCK_REASON.indexOf(name);

export class MockVault {
  constructor({ address, chainId, registry, now, tokenAddress }) {
    this.address = getAddress(address);
    this.chainId = chainId;
    this.registry = registry;
    this.now = now; // () => unix seconds
    this.tokenAddress = tokenAddress ? getAddress(tokenAddress) : ZeroAddress;
    this.balances = new Map(); // owner -> bigint
    this.agents = new Map(); // `${owner}:${agent}` -> { rules, revoked }
    this.allow = new Set(); // `${owner}:${agent}:${payee}`
    this.spent = new Map(); // `${owner}:${agent}:${day}` -> bigint
    this.receipts = new Map(); // receiptId -> receipt
    this.tokenBalances = new Map(); // payee -> bigint, to show money moved
    this.payCalls = 0; // number of pay() executions, for exactly-once assertions
  }

  static key(owner, agent) {
    return `${getAddress(owner)}:${getAddress(agent)}`;
  }

  // ------------------------------------------------------------ owner actions
  deposit(owner, amount) {
    const o = getAddress(owner);
    this.balances.set(o, (this.balances.get(o) ?? 0n) + BigInt(amount));
    return [{ name: 'Deposited', args: { owner: o, amount: BigInt(amount) } }];
  }

  withdraw(owner, amount) {
    const o = getAddress(owner);
    const bal = this.balances.get(o) ?? 0n;
    if (BigInt(amount) > bal) throw new MockRevert('InsufficientVaultBalance');
    this.balances.set(o, bal - BigInt(amount));
    return [{ name: 'Withdrawn', args: { owner: o, amount: BigInt(amount) } }];
  }

  _validRules(r) {
    const rules = {
      dailyBudget: BigInt(r.dailyBudget),
      perPaymentCap: BigInt(r.perPaymentCap),
      approvalThreshold: BigInt(r.approvalThreshold),
      expiry: BigInt(r.expiry),
    };
    if (
      !(rules.expiry > BigInt(this.now())) ||
      !(rules.perPaymentCap > 0n) ||
      !(rules.perPaymentCap <= rules.dailyBudget) ||
      !(rules.approvalThreshold <= rules.perPaymentCap) ||
      rules.dailyBudget > MAX_U128
    ) {
      throw new MockRevert('InvalidRules');
    }
    return rules;
  }

  setAgent(owner, agent, rules) {
    const k = MockVault.key(owner, agent);
    const prev = this.agents.get(k);
    if (prev?.revoked) throw new MockRevert('AgentAlreadyRevoked');
    const r = this._validRules(rules);
    this.agents.set(k, { rules: r, revoked: false });
    return [{ name: 'AgentSet', args: { owner: getAddress(owner), agent: getAddress(agent), ...r } }];
  }

  updateRules(owner, agent, rules) {
    const k = MockVault.key(owner, agent);
    const prev = this.agents.get(k);
    if (!prev) throw new MockRevert('UnknownAgent');
    if (prev.revoked) throw new MockRevert('AgentAlreadyRevoked');
    prev.rules = this._validRules(rules);
    return [{ name: 'AgentSet', args: { owner: getAddress(owner), agent: getAddress(agent), ...prev.rules } }];
  }

  revokeAgent(owner, agent) {
    const prev = this.agents.get(MockVault.key(owner, agent));
    if (!prev) throw new MockRevert('UnknownAgent');
    prev.revoked = true;
    return [{ name: 'AgentRevoked', args: { owner: getAddress(owner), agent: getAddress(agent) } }];
  }

  setPayeeAllowed(owner, agent, payee, allowed) {
    const k = `${MockVault.key(owner, agent)}:${getAddress(payee)}`;
    if (allowed) this.allow.add(k);
    else this.allow.delete(k);
    return [
      { name: 'PayeeAllowed', args: { owner: getAddress(owner), agent: getAddress(agent), payee: getAddress(payee), allowed: Boolean(allowed) } },
    ];
  }

  // ------------------------------------------------------------ checks, in the frozen order
  _day() {
    return Math.floor(this.now() / 86400);
  }

  _spentKey(owner, agent) {
    return `${MockVault.key(owner, agent)}:${this._day()}`;
  }

  /** Steps 2 to 11. Returns a block reason name or 'None'. Step 1 is the caller's job. */
  _checkAll(owner, agent, req, a) {
    if (a.revoked) return 'AgentRevoked';
    if (BigInt(this.now()) > a.rules.expiry) return 'AgentExpired';
    if (req.amount === 0n) return 'AmountZero';
    const rid = receiptIdFor({ chainId: this.chainId, vault: this.address, owner, idempotencyKey: req.idempotencyKey });
    if ((this.receipts.get(rid)?.status ?? 0) !== 0) return 'DuplicateKey';
    if (!this.allow.has(`${MockVault.key(owner, agent)}:${getAddress(req.payee)}`)) return 'PayeeNotAllowed';
    const registered = this.registry.payeeOf(req.payeeNameHash);
    if (registered === ZeroAddress) return 'PayeeNotRegistered';
    if (registered !== getAddress(req.payee)) return 'PayeeNameMismatch';
    if (req.amount > a.rules.perPaymentCap) return 'ExceedsPerPaymentCap';
    if ((this.spent.get(this._spentKey(owner, agent)) ?? 0n) + req.amount > a.rules.dailyBudget) return 'ExceedsDailyBudget';
    if ((this.balances.get(getAddress(owner)) ?? 0n) < req.amount) return 'InsufficientBalance';
    return 'None';
  }

  _normReq(req) {
    return {
      owner: getAddress(req.owner),
      payee: getAddress(req.payee),
      amount: BigInt(req.amount),
      payeeNameHash: req.payeeNameHash,
      invoiceId: req.invoiceId,
      reasonHash: req.reasonHash,
      idempotencyKey: req.idempotencyKey,
    };
  }

  /** 0 None, 1 Executed, 2 Pending; reason index. Reverts UnknownAgent when the agent is not configured. */
  previewPay(agent, rawReq) {
    const req = this._normReq(rawReq);
    const a = this.agents.get(MockVault.key(req.owner, agent));
    if (!a) throw new MockRevert('UnknownAgent');
    const reason = this._checkAll(req.owner, getAddress(agent), req, a);
    if (reason !== 'None') return { status: 0, reason: reasonIndex(reason) };
    return { status: req.amount > a.rules.approvalThreshold ? 2 : 1, reason: 0 };
  }

  /** msg.sender is the agent. Never reverts for rule violations. */
  pay(sender, rawReq) {
    this.payCalls += 1;
    const agent = getAddress(sender);
    const req = this._normReq(rawReq);
    const a = this.agents.get(MockVault.key(req.owner, agent));
    if (!a) throw new MockRevert('UnknownAgent');
    const receiptId = receiptIdFor({ chainId: this.chainId, vault: this.address, owner: req.owner, idempotencyKey: req.idempotencyKey });
    const reason = this._checkAll(req.owner, agent, req, a);
    if (reason !== 'None') {
      return {
        receiptId,
        status: 0,
        reason: reasonIndex(reason),
        events: [
          {
            name: 'PaymentBlocked',
            args: {
              owner: req.owner,
              agent,
              idempotencyKey: req.idempotencyKey,
              payee: req.payee,
              amount: req.amount,
              reason: reasonIndex(reason),
              reasonHash: req.reasonHash,
            },
          },
        ],
      };
    }
    const nowS = BigInt(this.now());
    const pending = req.amount > a.rules.approvalThreshold;
    const receipt = {
      owner: req.owner,
      agent,
      payee: req.payee,
      amount: req.amount,
      status: pending ? 2 : 1,
      createdAt: nowS,
      executedAt: pending ? 0n : nowS,
      payeeNameHash: req.payeeNameHash,
      invoiceId: req.invoiceId,
      reasonHash: req.reasonHash,
    };
    this.receipts.set(receiptId, receipt);
    const evArgs = {
      receiptId,
      owner: req.owner,
      agent,
      payee: req.payee,
      amount: req.amount,
      invoiceId: req.invoiceId,
      reasonHash: req.reasonHash,
    };
    if (!pending) this._move(req.owner, agent, req.payee, req.amount);
    return {
      receiptId,
      status: receipt.status,
      reason: 0,
      events: [{ name: pending ? 'PaymentQueued' : 'PaymentExecuted', args: evArgs }],
    };
  }

  /** Same checks as the contract, in the same order: expiry first, then the signature. Returns the recovered signer. */
  _sigSigner(rawReq, deadline, signature) {
    if (BigInt(this.now()) > BigInt(deadline)) throw new MockRevert('SignatureExpired');
    const req = this._normReq(rawReq);
    try {
      return getAddress(recoverIntentSigner({ chainId: this.chainId, vault: this.address, payment: req, deadline: BigInt(deadline), signature }));
    } catch {
      throw new MockRevert('BadSignature');
    }
  }

  /** msg.sender (the relayer) has no rights and is not recorded. Bad or expired signatures revert, rule violations do not. */
  payBySig(rawReq, deadline, signature) {
    const signer = this._sigSigner(rawReq, deadline, signature);
    this.paySigCalls = (this.paySigCalls ?? 0) + 1;
    return { ...this.pay(signer, rawReq), signer };
  }

  /** eth_call of payBySig: no state change. A blocked intent returns status None and the reason, like the contract. */
  callBySig(rawReq, deadline, signature) {
    const signer = this._sigSigner(rawReq, deadline, signature);
    const req = this._normReq(rawReq);
    const p = this.previewPay(signer, rawReq);
    return { receiptId: receiptIdFor({ chainId: this.chainId, vault: this.address, owner: req.owner, idempotencyKey: req.idempotencyKey }), status: p.status, reason: p.reason, signer };
  }

  _move(owner, agent, payee, amount) {
    const o = getAddress(owner);
    this.balances.set(o, (this.balances.get(o) ?? 0n) - amount);
    const k = this._spentKey(owner, agent);
    this.spent.set(k, (this.spent.get(k) ?? 0n) + amount);
    this.tokenBalances.set(getAddress(payee), (this.tokenBalances.get(getAddress(payee)) ?? 0n) + amount);
  }

  approvePayment(owner, receiptId) {
    const r = this.receipts.get(receiptId);
    if (!r || r.owner !== getAddress(owner)) throw new MockRevert('UnknownReceipt');
    if (r.status !== 2) throw new MockRevert('NotPending');
    const a = this.agents.get(MockVault.key(r.owner, r.agent));
    if (a.revoked) throw new MockRevert('ApprovalBlocked', [reasonIndex('AgentRevoked')]);
    if ((this.spent.get(this._spentKey(r.owner, r.agent)) ?? 0n) + r.amount > a.rules.dailyBudget) {
      throw new MockRevert('ApprovalBlocked', [reasonIndex('ExceedsDailyBudget')]);
    }
    if ((this.balances.get(r.owner) ?? 0n) < r.amount) throw new MockRevert('ApprovalBlocked', [reasonIndex('InsufficientBalance')]);
    r.status = 1;
    r.executedAt = BigInt(this.now());
    this._move(r.owner, r.agent, r.payee, r.amount);
    return [{ name: 'PaymentApproved', args: { receiptId, owner: r.owner } }];
  }

  rejectPayment(owner, receiptId) {
    const r = this.receipts.get(receiptId);
    if (!r || r.owner !== getAddress(owner)) throw new MockRevert('UnknownReceipt');
    if (r.status !== 2) throw new MockRevert('NotPending');
    r.status = 3;
    return [{ name: 'PaymentRejected', args: { receiptId, owner: r.owner } }];
  }

  // ------------------------------------------------------------ views
  balanceOf(owner) {
    return this.balances.get(getAddress(owner)) ?? 0n;
  }

  getAgent(owner, agent) {
    const a = this.agents.get(MockVault.key(owner, agent));
    if (!a) return { rules: { dailyBudget: 0n, perPaymentCap: 0n, approvalThreshold: 0n, expiry: 0n }, exists: false, revoked: false };
    return { rules: { ...a.rules }, exists: true, revoked: a.revoked };
  }

  spentToday(owner, agent) {
    return this.spent.get(this._spentKey(owner, agent)) ?? 0n;
  }

  isPayeeAllowed(owner, agent, payee) {
    return this.allow.has(`${MockVault.key(owner, agent)}:${getAddress(payee)}`);
  }

  getReceipt(receiptId) {
    return (
      this.receipts.get(receiptId) ?? {
        owner: ZeroAddress,
        agent: ZeroAddress,
        payee: ZeroAddress,
        amount: 0n,
        status: 0,
        createdAt: 0n,
        executedAt: 0n,
        payeeNameHash: ZeroHash,
        invoiceId: ZeroHash,
        reasonHash: ZeroHash,
      }
    );
  }

  receiptIdFor(owner, key) {
    return receiptIdFor({ chainId: this.chainId, vault: this.address, owner, idempotencyKey: key });
  }
}
