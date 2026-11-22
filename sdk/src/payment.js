// Build, preview, send and wait for a payment through the AllowanceVault.
// This is the direct path: one transaction from your signer. For retries, gas replacement and "exactly once"
// across crashes, run the Parapet engine and call it instead (see the README).
import { Interface, ZeroHash, getAddress, randomBytes, hexlify } from 'ethers';
import { BLOCK_REASON, PAYMENT_STATUS, VAULT_ABI } from './abi.js';
import { asBytes32, idempotencyKeyFor, reasonHash as hashReason, receiptIdFor } from './keys.js';
import { nameHash } from './names.js';
import { explainBlock } from './explain.js';
import { retry } from './retry.js';

/** Reads retry on a connection reset (bounded, with backoff). `false` turns it off. Sends are never retried. */
const readRetry = (fn, opts) => (opts === false ? fn() : retry(fn, opts ?? {}));

const iface = new Interface(VAULT_ABI);
const MAX_U128 = (1n << 128n) - 1n;

/** An error with a stable `code` and a message written for a person. */
export class ParapetError extends Error {
  /** @param {string} code @param {string} message */
  constructor(code, message) {
    super(message);
    this.name = 'ParapetError';
    this.code = code;
  }
}
const bad = (message) => new ParapetError('invalid_request', message);

/**
 * @typedef {object} PaymentInput
 * @property {string} owner the owner whose vault balance pays
 * @property {string} payee the address that gets paid
 * @property {string|bigint} amount whole base units of the token (a numeric string or a bigint, never a float)
 * @property {string} payeeName the name the payee is registered under. It is hashed into `payeeNameHash`
 * @property {string} [invoiceId] 0x plus 64 hex. Default is 32 zero bytes
 * @property {string} [reason] free text, hashed into `reasonHash`
 * @property {string} [idempotencyKey] 0x plus 64 hex. One key per logical payment
 * @property {string} [runId] with `stepName`, derives the key as keccak256(runId + ":" + stepName)
 * @property {string} [stepName]
 */

/**
 * @typedef {object} Payment
 * @property {string} owner
 * @property {string} payee
 * @property {bigint} amount
 * @property {string} payeeName
 * @property {string} payeeNameHash
 * @property {string} invoiceId
 * @property {string} reason
 * @property {string} reasonHash
 * @property {string} idempotencyKey
 * @property {boolean} keyGenerated true when no key or runId was given and a random one was made
 */

/**
 * Checks and completes a payment request. Pure, makes no network call.
 * @param {PaymentInput} input
 * @returns {Payment}
 * @throws {ParapetError} code `invalid_request`
 */
export function buildPayment(input) {
  if (!input || typeof input !== 'object') throw bad('The payment must be an object.');
  const addr = (v, label) => {
    try {
      if (typeof v !== 'string') throw new Error('x');
      return getAddress(v.toLowerCase());
    } catch {
      throw bad(`${label} must be a valid address.`);
    }
  };
  const owner = addr(input.owner, 'owner');
  const payee = addr(input.payee, 'payee');
  let amount;
  try {
    if (typeof input.amount === 'bigint') amount = input.amount;
    else if (typeof input.amount === 'string' && /^\d+$/.test(input.amount)) amount = BigInt(input.amount);
    else throw new Error('x');
  } catch {
    throw bad('amount must be a string of base units, for example "250000".');
  }
  if (amount < 0n) throw bad('amount must be a string of base units, for example "250000".');
  if (amount > MAX_U128) throw bad('amount is larger than uint128.');
  if (typeof input.payeeName !== 'string' || input.payeeName.trim() === '') {
    throw bad('payeeName is required, it is hashed into payeeNameHash.');
  }
  let payeeNameHash;
  try {
    payeeNameHash = nameHash(input.payeeName);
  } catch {
    throw bad('payeeName is empty after normalisation.');
  }
  let invoiceId = ZeroHash;
  if (input.invoiceId !== undefined && input.invoiceId !== null) {
    try {
      invoiceId = asBytes32(input.invoiceId, 'invoiceId');
    } catch {
      throw bad('invoiceId must be 0x plus 64 hex characters.');
    }
  }
  const reason = input.reason === undefined ? '' : input.reason;
  if (typeof reason !== 'string') throw bad('reason must be a string.');
  let idempotencyKey;
  let keyGenerated = false;
  if (input.idempotencyKey !== undefined && input.idempotencyKey !== null) {
    try {
      idempotencyKey = asBytes32(input.idempotencyKey, 'idempotencyKey');
    } catch {
      throw bad('idempotencyKey must be 0x plus 64 hex characters.');
    }
  } else if (input.runId !== undefined && input.stepName !== undefined) {
    try {
      idempotencyKey = idempotencyKeyFor(input.runId, input.stepName);
    } catch {
      throw bad('runId and stepName must be non-empty strings.');
    }
  } else {
    // No key and no run: make a fresh one for this payment. Keep it. Resending WITHOUT it is a new payment.
    idempotencyKey = hexlify(randomBytes(32));
    keyGenerated = true;
  }
  return { owner, payee, amount, payeeName: input.payeeName, payeeNameHash, invoiceId, reason, reasonHash: hashReason(reason), idempotencyKey, keyGenerated };
}

/** The struct the vault's `pay` and `previewPay` take. */
export function toRequest(p) {
  return [p.owner, p.payee, p.amount, p.payeeNameHash, p.invoiceId, p.reasonHash, p.idempotencyKey];
}

/** The id the vault stores this payment under. Known before anything is sent. */
export function receiptIdOf(chainId, vault, payment) {
  return receiptIdFor({ chainId, vault, owner: payment.owner, idempotencyKey: payment.idempotencyKey });
}

/**
 * @typedef {object} Preview
 * @property {'None'|'Executed'|'Pending'|'Rejected'} status what the vault would do
 * @property {string} reason a block reason name, or "None"
 * @property {boolean} allowed true when the payment would go through (executed now or waiting for the owner)
 * @property {boolean} needsApproval true when it is above the approval threshold
 * @property {string} explanation plain words
 */

/**
 * Asks the vault what it would do, without sending anything. Costs no gas.
 * @param {{provider: {call: Function}, vault: string, agent: string, payment: Payment, retry?: object|false}} o `retry` is passed to {@link retry}
 * @returns {Promise<Preview>}
 * @throws {ParapetError} `agent_not_set_up` when `agent` is not an agent of the owner
 */
export async function previewPay({ provider, vault, agent, payment, retry: retryOpts }) {
  let out;
  try {
    const data = iface.encodeFunctionData('previewPay', [getAddress(agent), toRequest(payment)]);
    out = iface.decodeFunctionResult('previewPay', await readRetry(() => provider.call({ to: getAddress(vault), data }), retryOpts));
  } catch (e) {
    if (String(e?.code) === 'CALL_EXCEPTION') {
      throw new ParapetError('agent_not_set_up', 'The owner has not set up this agent key, so it cannot pay. Set it up first.');
    }
    throw e;
  }
  const status = PAYMENT_STATUS[Number(out[0])];
  const reason = BLOCK_REASON[Number(out[1])];
  const allowed = reason === 'None';
  return {
    status,
    reason,
    allowed,
    needsApproval: allowed && status === 'Pending',
    explanation: allowed ? (status === 'Pending' ? "This payment is allowed but waits for the owner's approval." : 'This payment is allowed.') : explainBlock(reason),
  };
}

/**
 * Sends the payment as one transaction from `signer` (an ethers signer connected to a provider, which must be the agent key).
 * A payment the vault blocks is still a successful transaction. Use `waitForReceipt` to learn the outcome.
 * @param {{signer: {sendTransaction: Function}, vault: string, chainId: number|bigint, payment: Payment, overrides?: object}} o
 * @returns {Promise<{txHash: string, receiptId: string, idempotencyKey: string}>}
 */
export async function pay({ signer, vault, chainId, payment, overrides = {} }) {
  const data = iface.encodeFunctionData('pay', [toRequest(payment)]);
  const tx = await signer.sendTransaction({ to: getAddress(vault), data, ...overrides });
  return { txHash: tx.hash, receiptId: receiptIdOf(chainId, vault, payment), idempotencyKey: payment.idempotencyKey };
}

/**
 * @typedef {object} Outcome
 * @property {'Executed'|'Pending'|'Blocked'} outcome
 * @property {string} blockReason "None" unless blocked
 * @property {string} explanation plain words
 * @property {string} receiptId
 * @property {string} txHash
 * @property {number} blockNumber
 */

/**
 * Waits for the transaction to be mined, then reads the outcome from the vault's own event (never from the fact that the
 * transaction succeeded) and cross checks Executed and Pending against `getReceipt`.
 * @param {{provider: object, vault: string, chainId: number|bigint, txHash: string, payment: Payment, timeoutMs?: number, pollMs?: number, sleep?: (ms:number)=>Promise<void>}} o
 * @returns {Promise<Outcome>}
 * @throws {ParapetError} `timeout`, `tx_reverted`, `no_payment_event`, `state_mismatch`
 */
export async function waitForReceipt({ provider, vault, chainId, txHash, payment, timeoutMs = 120_000, pollMs = 2000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)), retry: retryOpts }) {
  const vaultAddr = getAddress(vault);
  const receiptId = receiptIdOf(chainId, vaultAddr, payment);
  const started = Date.now();
  let tr = null;
  for (;;) {
    tr = await readRetry(() => provider.getTransactionReceipt(txHash), retryOpts);
    if (tr) break;
    if (Date.now() - started > timeoutMs) {
      throw new ParapetError('timeout', 'The transaction was not mined in time. It may still arrive. Look it up by its receipt id before sending again.');
    }
    await sleep(pollMs);
  }
  if (Number(tr.status) === 0) throw new ParapetError('tx_reverted', 'The transaction reverted, so no payment was made. The vault reverts only when the sender is not an agent of this owner.');
  let outcome = null;
  for (const l of tr.logs ?? []) {
    if (getAddress(l.address) !== vaultAddr) continue;
    let p;
    try {
      p = iface.parseLog({ topics: [...l.topics], data: l.data });
    } catch {
      continue;
    }
    if (!p) continue;
    if ((p.name === 'PaymentExecuted' || p.name === 'PaymentQueued') && String(p.args.receiptId).toLowerCase() === receiptId) {
      outcome = { outcome: p.name === 'PaymentExecuted' ? 'Executed' : 'Pending', blockReason: 'None' };
    } else if (p.name === 'PaymentBlocked' && String(p.args.idempotencyKey).toLowerCase() === payment.idempotencyKey && getAddress(p.args.owner) === payment.owner) {
      outcome = { outcome: 'Blocked', blockReason: BLOCK_REASON[Number(p.args.reason)] };
    }
  }
  if (!outcome) throw new ParapetError('no_payment_event', 'The transaction was mined but the vault emitted no payment event for this payment.');
  if (outcome.outcome !== 'Blocked') {
    const onChain = await getReceipt({ provider, vault: vaultAddr, receiptId, retry: retryOpts });
    if (onChain.status !== outcome.outcome) throw new ParapetError('state_mismatch', `The event says ${outcome.outcome} but the vault receipt says ${onChain.status}.`);
  }
  return {
    ...outcome,
    explanation: outcome.outcome === 'Blocked' ? explainBlock(outcome.blockReason) : outcome.outcome === 'Pending' ? "Waiting for the owner's approval." : 'The payment went through.',
    receiptId,
    txHash,
    blockNumber: Number(tr.blockNumber),
  };
}

/**
 * Reads a receipt from the vault by id.
 * @param {{provider: {call: Function}, vault: string, receiptId: string, retry?: object|false}} o
 * @returns {Promise<{status: 'None'|'Executed'|'Pending'|'Rejected', owner: string, payee: string, amount: bigint, invoiceId: string, reasonHash: string, payeeNameHash: string}>}
 */
export async function getReceipt({ provider, vault, receiptId, retry: retryOpts }) {
  const data = iface.encodeFunctionData('getReceipt', [receiptId]);
  const [r] = iface.decodeFunctionResult('getReceipt', await readRetry(() => provider.call({ to: getAddress(vault), data }), retryOpts));
  return { status: PAYMENT_STATUS[Number(r.status)], owner: r.owner, payee: r.payee, amount: r.amount, invoiceId: r.invoiceId, reasonHash: r.reasonHash, payeeNameHash: r.payeeNameHash };
}
