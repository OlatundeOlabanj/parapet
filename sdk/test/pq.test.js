import { test } from 'node:test';
import assert from 'node:assert/strict';
import { nameHash } from '../src/index.js';
import { pqKeygen, pqKeyHash, statementDigest, signStatement, signStatementOnChain, verifyStatement, PUBLIC_KEY_BYTES, SIGNATURE_BYTES } from '../src/pq.js';

const seed = '0x' + '07'.repeat(32);
const key = pqKeygen(seed);
const other = pqKeygen('0x' + '09'.repeat(32));
const registry = '0xF756983908E96f4EcAb19DB22338290FaFCE83bF';
const payee = '0x27f16231a3C39fe2Af1c360A2118c249499535A7';
const thief = '0xbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbdbd';
const NAME = nameHash('Acme Data Ltd');
const base = { chainId: 44005, registry, nameHash: NAME, payee, notBefore: 1_800_000_000, notAfter: 1_800_086_400 };
const exp = (o = {}) => ({ chainId: 44005, registry, nameHash: NAME, payee, keyHash: key.keyHash, now: 1_800_000_100, ...o });

test('key sizes are FIPS 204 ML-DSA-65: 1,952 byte public key, 3,309 byte signature', () => {
  assert.equal((key.publicKey.length - 2) / 2, PUBLIC_KEY_BYTES);
  const s = signStatement(base, key.secretKey);
  assert.equal((s.signature.length - 2) / 2, SIGNATURE_BYTES);
});
test('the same seed gives the same key and key hash', () => {
  assert.equal(pqKeygen(seed).keyHash, key.keyHash);
  assert.notEqual(other.keyHash, key.keyHash);
  assert.equal(pqKeyHash(key.publicKey), key.keyHash);
});
test('a good statement is attested', () => {
  const s = signStatement(base, key.secretKey);
  const r = verifyStatement({ statement: s, publicKey: key.publicKey }, exp());
  assert.deepEqual([r.ok, r.status], [true, 'attested']);
});
test('another address than the signed one is wrong_payee', () => {
  const s = signStatement(base, key.secretKey);
  assert.equal(verifyStatement({ statement: s, publicKey: key.publicKey }, exp({ payee: thief })).status, 'wrong_payee');
});
test('an attacker who signs with his own key is wrong_key', () => {
  const s = signStatement({ ...base, payee: thief }, other.secretKey);
  const r = verifyStatement({ statement: s, publicKey: other.publicKey }, exp({ payee: thief }));
  assert.deepEqual([r.ok, r.status], [false, 'wrong_key']);
});
test('a statement edited after signing fails the signature', () => {
  const s = signStatement(base, key.secretKey);
  const edited = { ...s, notAfter: s.notAfter + 999999 };
  assert.equal(verifyStatement({ statement: edited, publicKey: key.publicKey }, exp()).status, 'bad_signature');
});
test('a flipped signature byte fails', () => {
  const s = signStatement(base, key.secretKey);
  const sig = s.signature.slice(0, 20) + (s.signature[20] === '0' ? '1' : '0') + s.signature.slice(21);
  assert.equal(verifyStatement({ statement: { ...s, signature: sig }, publicKey: key.publicKey }, exp()).status, 'bad_signature');
});
test('before notBefore and after notAfter', () => {
  const s = signStatement(base, key.secretKey);
  assert.equal(verifyStatement({ statement: s, publicKey: key.publicKey }, exp({ now: 1_799_999_999 })).status, 'not_yet_valid');
  assert.equal(verifyStatement({ statement: s, publicKey: key.publicKey }, exp({ now: 1_800_086_400 })).status, 'expired');
  assert.equal(verifyStatement({ statement: s, publicKey: key.publicKey }, exp({ now: 1_800_086_399 })).status, 'attested');
});
test('other chain, other registry and other name are malformed, not attested', () => {
  const s = signStatement(base, key.secretKey);
  const v = (e) => verifyStatement({ statement: s, publicKey: key.publicKey }, exp(e)).status;
  assert.equal(v({ chainId: 1 }), 'malformed');
  assert.equal(v({ registry: thief }), 'malformed');
  assert.equal(v({ nameHash: nameHash('Someone Else') }), 'malformed');
});
test('garbage input never throws', () => {
  for (const bad of [null, {}, { statement: {}, publicKey: '0x12' }, { statement: { scheme: 'RSA' }, publicKey: key.publicKey }]) {
    const r = verifyStatement(bad ?? {}, exp());
    assert.equal(r.ok, false);
  }
});
test('the digest is bound to every field', () => {
  const d = statementDigest(base);
  for (const change of [{ chainId: 1 }, { registry: thief }, { nameHash: nameHash('x') }, { payee: thief }, { notBefore: 1 }, { notAfter: base.notAfter + 1 }]) {
    assert.notEqual(statementDigest({ ...base, ...change }), d);
  }
  assert.throws(() => statementDigest({ ...base, notAfter: base.notBefore }));
});
test('the signing context is part of the signature (a bare ML-DSA signature of the digest does not verify)', async () => {
  const { ml_dsa65 } = await import('@noble/post-quantum/ml-dsa.js');
  const dig = statementDigest(base);
  const bytes = Uint8Array.from(dig.slice(2).match(/../g).map((h) => parseInt(h, 16)));
  const sk = Uint8Array.from(key.secretKey.slice(2).match(/../g).map((h) => parseInt(h, 16)));
  const sig = ml_dsa65.sign(bytes, sk); // no context
  const hex = '0x' + [...sig].map((x) => x.toString(16).padStart(2, '0')).join('');
  const r = verifyStatement({ statement: { ...base, scheme: 'ML-DSA-65', signature: hex }, publicKey: key.publicKey }, exp());
  assert.equal(r.status, 'bad_signature');
});

test('signStatementOnChain signs the same digest with an EMPTY context: valid for the on chain verifier, not for the off chain check', async () => {
  const { ml_dsa65 } = await import('@noble/post-quantum/ml-dsa.js');
  const h = (x) => Uint8Array.from(x.slice(2).match(/../g).map((b) => parseInt(b, 16)));
  const s = signStatementOnChain(base, key.secretKey);
  assert.equal(s.digest, statementDigest(base));
  assert.equal((s.signature.length - 2) / 2, SIGNATURE_BYTES);
  assert.equal(ml_dsa65.verify(h(s.signature), h(s.digest), h(key.publicKey), { context: new Uint8Array(0) }), true);
  const r = verifyStatement({ statement: { ...base, scheme: 'ML-DSA-65', signature: s.signature }, publicKey: key.publicKey }, exp());
  assert.equal(r.status, 'bad_signature');
});
