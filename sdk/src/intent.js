// Gasless payments: the agent signs an EIP-712 PaymentIntent, any relayer submits it with payBySig and pays the gas.
// The domain and the typed data match AllowanceVault exactly (INTERFACES.md section 1.5). Pure, no network call.
import { TypedDataEncoder, getAddress, verifyTypedData, isHexString } from 'ethers';
import { buildPayment, ParapetError } from './payment.js';

export const INTENT_TYPES = {
  PaymentIntent: [
    { name: 'owner', type: 'address' },
    { name: 'payee', type: 'address' },
    { name: 'amount', type: 'uint128' },
    { name: 'payeeNameHash', type: 'bytes32' },
    { name: 'invoiceId', type: 'bytes32' },
    { name: 'reasonHash', type: 'bytes32' },
    { name: 'idempotencyKey', type: 'bytes32' },
    { name: 'deadline', type: 'uint256' },
  ],
};
/** The default life of an intent. A blocked intent is not consumed, so keep it short. */
export const DEFAULT_INTENT_TTL_SECONDS = 120;
const SECP256K1_N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
const HALF_N = SECP256K1_N / 2n;

/** @returns {{name: string, version: string, chainId: number, verifyingContract: string}} */
export function intentDomain({ chainId, vault }) {
  return { name: 'Parapet', version: '1', chainId: Number(chainId), verifyingContract: getAddress(vault) };
}

/** The message the agent signs. `payment` is a Payment from buildPayment. */
export function intentMessage(payment, deadline) {
  return {
    owner: payment.owner,
    payee: payment.payee,
    amount: BigInt(payment.amount),
    payeeNameHash: payment.payeeNameHash,
    invoiceId: payment.invoiceId,
    reasonHash: payment.reasonHash,
    idempotencyKey: payment.idempotencyKey,
    deadline: BigInt(deadline),
  };
}

/** The 32 byte digest the vault recovers the signer from. */
export function intentDigest({ chainId, vault, payment, deadline }) {
  return TypedDataEncoder.hash(intentDomain({ chainId, vault }), INTENT_TYPES, intentMessage(payment, deadline));
}

/** True when s is in the upper half of the curve order. The vault rejects these (malleable). */
export function isHighS(signature) {
  if (!isHexString(signature, 65)) return false;
  return BigInt(`0x${signature.slice(66, 130)}`) > HALF_N; // read the raw s, ethers refuses to parse a high one
}

/**
 * Signs a payment intent. Does not send anything and needs no gas.
 * @param {{wallet: {signTypedData: Function}, payment: object, chainId: number|string, vault: string, deadline?: number, ttlSeconds?: number, now?: () => number}} o
 *   `payment` is a PaymentInput or a Payment. `deadline` is unix seconds, default now + 120.
 * @returns {Promise<{payment: object, deadline: number, signature: string, signer: string, digest: string}>}
 */
export async function signPaymentIntent({ wallet, payment, chainId, vault, deadline, ttlSeconds = DEFAULT_INTENT_TTL_SECONDS, now = () => Math.floor(Date.now() / 1000) }) {
  if (!wallet || typeof wallet.signTypedData !== 'function') throw new ParapetError('invalid_request', 'wallet must be an ethers Wallet or any signer with signTypedData.');
  const p = payment?.payeeNameHash && payment?.idempotencyKey && typeof payment.amount === 'bigint' ? payment : buildPayment(payment);
  const dl = deadline ?? now() + ttlSeconds;
  if (!Number.isInteger(dl) || dl <= 0) throw new ParapetError('invalid_request', 'deadline must be a unix time in seconds.');
  const signature = await wallet.signTypedData(intentDomain({ chainId, vault }), INTENT_TYPES, intentMessage(p, dl));
  return { payment: p, deadline: dl, signature, signer: getAddress(await wallet.getAddress()), digest: intentDigest({ chainId, vault, payment: p, deadline: dl }) };
}

/** Recovers the signer of an intent. Throws a ParapetError for a malformed or high-s signature, like the vault. */
export function recoverIntentSigner({ chainId, vault, payment, deadline, signature }) {
  if (typeof signature !== 'string' || !isHexString(signature, 65)) throw new ParapetError('bad_signature', 'The signature must be 65 bytes of hex.');
  if (isHighS(signature)) throw new ParapetError('bad_signature', 'The signature is malleable (high s) and the vault rejects it.');
  try {
    return verifyTypedData(intentDomain({ chainId, vault }), INTENT_TYPES, intentMessage(payment, deadline), signature);
  } catch {
    throw new ParapetError('bad_signature', 'The signature does not match this intent.');
  }
}

/** The JSON body for a relayer: POST /api/relay/pay. */
export function relayBody(signed) {
  const p = signed.payment;
  return {
    intent: { owner: p.owner, payee: p.payee, amount: p.amount.toString(), payeeNameHash: p.payeeNameHash, invoiceId: p.invoiceId, reasonHash: p.reasonHash, idempotencyKey: p.idempotencyKey, deadline: signed.deadline },
    signature: signed.signature,
  };
}

/**
 * Signs and posts to a relayer in one call. The relayer pays the gas, the agent needs none.
 * @param {{url: string, fetch?: Function, headers?: object}} o plus the signPaymentIntent options
 */
export async function relayPay({ url, fetch: f = globalThis.fetch, headers = {}, ...sign }) {
  const signed = await signPaymentIntent(sign);
  const res = await f(`${url.replace(/\/$/, '')}/api/relay/pay`, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(relayBody(signed)) });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) throw new ParapetError(json?.error?.code ?? 'relay_failed', json?.error?.message ?? `The relayer answered ${res.status}.`);
  return { ...json, signed };
}
