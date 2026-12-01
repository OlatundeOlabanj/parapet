// Post-quantum payee identity (ML-DSA-65, FIPS 204), checked OFF CHAIN. Subpath export: parapet-sdk/pq.
// A payee signs "this name pays to this address until this time". The payer's software verifies the signature and
// compares keccak256(publicKey) with the hash the payee committed in the PayeeKeys contract.
// The chain does not verify ML-DSA today (no verifier or precompile on QDay; native accounts planned Q2 2027).
// So this protects the payee's identity statement, not the vault, and the vault does not read it.
import { keccak256, solidityPackedKeccak256, getAddress } from 'ethers';
import { ml_dsa65 } from '@noble/post-quantum/ml-dsa.js';

export const PQ_SCHEME = 'ML-DSA-65';
export const PUBLIC_KEY_BYTES = 1952;
export const SIGNATURE_BYTES = 3309;
export const STATEMENT_TAG = 'parapet-payee-statement-v1';
const CONTEXT = new TextEncoder().encode('parapet-payee-v1');

const hexToBytes = (h) => {
  const s = String(h).replace(/^0x/, '');
  if (s.length % 2 || /[^0-9a-fA-F]/.test(s)) throw new Error('not hex');
  const out = new Uint8Array(s.length / 2);
  for (let i = 0; i < out.length; i++) out[i] = parseInt(s.slice(2 * i, 2 * i + 2), 16);
  return out;
};
const bytesToHex = (b) => '0x' + [...b].map((x) => x.toString(16).padStart(2, '0')).join('');
const asBytes = (v) => (v instanceof Uint8Array ? v : hexToBytes(v));

/** New key pair. Pass a 32 byte seed for a repeatable key (tests, backups). The seed IS the secret. */
export function pqKeygen(seed) {
  const s = seed ? asBytes(seed) : crypto.getRandomValues(new Uint8Array(32));
  if (s.length !== 32) throw new Error('seed must be 32 bytes');
  const { publicKey, secretKey } = ml_dsa65.keygen(s);
  return { publicKey: bytesToHex(publicKey), secretKey: bytesToHex(secretKey), keyHash: pqKeyHash(publicKey) };
}

/** keccak256 of the raw 1,952 byte public key. This 32 byte value is what PayeeKeys.commit stores. */
export function pqKeyHash(publicKey) {
  const pk = asBytes(publicKey);
  if (pk.length !== PUBLIC_KEY_BYTES) throw new Error(`ML-DSA-65 public key must be ${PUBLIC_KEY_BYTES} bytes, got ${pk.length}`);
  return keccak256(pk);
}

/** The 32 byte digest the payee signs. Binds chain, registry, name, address and a time window. */
export function statementDigest({ chainId, registry, nameHash, payee, notBefore, notAfter }) {
  if (BigInt(notAfter) <= BigInt(notBefore)) throw new Error('notAfter must be later than notBefore');
  return solidityPackedKeccak256(
    ['string', 'uint256', 'address', 'bytes32', 'address', 'uint64', 'uint64'],
    [STATEMENT_TAG, BigInt(chainId), getAddress(registry), nameHash, getAddress(payee), BigInt(notBefore), BigInt(notAfter)],
  );
}

/** Signs a payee statement. Returns the statement fields and the 3,309 byte signature as hex. */
export function signStatement(statement, secretKey) {
  const digest = statementDigest(statement);
  const sig = ml_dsa65.sign(hexToBytes(digest), asBytes(secretKey), { context: CONTEXT });
  return { ...statement, payee: getAddress(statement.payee), scheme: PQ_SCHEME, digest, signature: bytesToHex(sig) };
}

/**
 * Signs the SAME digest with an EMPTY context string, which is what the on-chain ML-DSA-65 verifier (EIP-8355 calling
 * convention) checks. A signature made by signStatement() uses the context "parapet-payee-v1" and does NOT verify on
 * chain. Use this one only for PayeeKeyAttestor.attest().
 */
export function signStatementOnChain(statement, secretKey) {
  const digest = statementDigest(statement);
  const sig = ml_dsa65.sign(hexToBytes(digest), asBytes(secretKey), { context: new Uint8Array(0) });
  return { ...statement, payee: getAddress(statement.payee), scheme: PQ_SCHEME, digest, signature: bytesToHex(sig), context: 'empty' };
}

/**
 * Checks a signed statement. Never throws on bad input, returns { ok, status, reason }.
 * status: 'attested' | 'wrong_key' | 'bad_signature' | 'expired' | 'not_yet_valid' | 'wrong_payee' | 'malformed'
 * expected: { chainId, registry, nameHash, payee, keyHash (the ACTIVE hash read from PayeeKeys), now (unix seconds) }
 */
export function verifyStatement({ statement, publicKey }, expected) {
  const fail = (status, reason) => ({ ok: false, status, reason });
  try {
    if (!statement || !publicKey) return fail('malformed', 'statement or public key missing');
    if (statement.scheme && statement.scheme !== PQ_SCHEME) return fail('malformed', `unsupported scheme ${statement.scheme}`);
    if (BigInt(statement.chainId) !== BigInt(expected.chainId)) return fail('malformed', 'statement is for another chain');
    if (getAddress(statement.registry) !== getAddress(expected.registry)) return fail('malformed', 'statement is for another registry');
    if (String(statement.nameHash).toLowerCase() !== String(expected.nameHash).toLowerCase()) return fail('malformed', 'statement is for another name');
    if (getAddress(statement.payee) !== getAddress(expected.payee)) return fail('wrong_payee', 'the signed address is not the address being paid');
    if (pqKeyHash(publicKey).toLowerCase() !== String(expected.keyHash).toLowerCase()) return fail('wrong_key', 'the public key does not match the key hash committed on chain');
    const digest = statementDigest(statement);
    const good = ml_dsa65.verify(asBytes(statement.signature), hexToBytes(digest), asBytes(publicKey), { context: CONTEXT });
    if (!good) return fail('bad_signature', 'the signature does not verify');
    const now = BigInt(expected.now);
    if (now < BigInt(statement.notBefore)) return fail('not_yet_valid', 'the statement is not valid yet');
    if (now >= BigInt(statement.notAfter)) return fail('expired', 'the statement has expired');
    return { ok: true, status: 'attested', reason: 'signed by the key committed on chain for this name' };
  } catch (e) {
    return fail('malformed', String(e.message ?? e));
  }
}
