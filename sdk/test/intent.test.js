// T2.18: the EIP-712 payment intent matches the vault's typehash and domain, and signing needs no gas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Wallet, keccak256, toUtf8Bytes, AbiCoder, solidityPackedKeccak256, getAddress, Signature } from 'ethers';
import { buildPayment, signPaymentIntent, recoverIntentSigner, intentDigest, intentDomain, relayBody, isHighS, DEFAULT_INTENT_TTL_SECONDS, relayPay } from '../src/index.js';

const VAULT = getAddress('0x1111111111111111111111111111111111111111');
const OWNER = getAddress('0x2222222222222222222222222222222222222222');
const PAYEE = getAddress('0x3333333333333333333333333333333333333333');
const wallet = Wallet.createRandom();
const input = { owner: OWNER, payee: PAYEE, amount: '250000', payeeName: 'Acme Data Ltd', reason: 'api credits', idempotencyKey: `0x${'ab'.repeat(32)}` };

// the digest computed by hand the way AllowanceVault._intentDigest does it
function contractDigest(p, deadline, chainId) {
  const abi = AbiCoder.defaultAbiCoder();
  const typehash = keccak256(toUtf8Bytes('PaymentIntent(address owner,address payee,uint128 amount,bytes32 payeeNameHash,bytes32 invoiceId,bytes32 reasonHash,bytes32 idempotencyKey,uint256 deadline)'));
  const domainTypehash = keccak256(toUtf8Bytes('EIP712Domain(string name,string version,uint256 chainId,address verifyingContract)'));
  const domain = keccak256(abi.encode(['bytes32', 'bytes32', 'bytes32', 'uint256', 'address'], [domainTypehash, keccak256(toUtf8Bytes('Parapet')), keccak256(toUtf8Bytes('1')), chainId, VAULT]));
  const struct = keccak256(abi.encode(['bytes32', 'address', 'address', 'uint128', 'bytes32', 'bytes32', 'bytes32', 'bytes32', 'uint256'], [typehash, p.owner, p.payee, p.amount, p.payeeNameHash, p.invoiceId, p.reasonHash, p.idempotencyKey, deadline]));
  return solidityPackedKeccak256(['bytes2', 'bytes32', 'bytes32'], ['0x1901', domain, struct]);
}

test('the digest equals the one AllowanceVault computes, written out independently', async () => {
  const s = await signPaymentIntent({ wallet, payment: input, chainId: 44005, vault: VAULT, deadline: 1_800_000_000 });
  assert.equal(s.digest, contractDigest(s.payment, 1_800_000_000n, 44005));
  assert.equal(intentDigest({ chainId: 44005, vault: VAULT, payment: s.payment, deadline: 1_800_000_000 }), s.digest);
});

test('the signature recovers to the agent, and any changed field recovers to someone else', async () => {
  const s = await signPaymentIntent({ wallet, payment: input, chainId: 44005, vault: VAULT, deadline: 1_800_000_000 });
  assert.equal(s.signer, wallet.address);
  const args = { chainId: 44005, vault: VAULT, payment: s.payment, deadline: 1_800_000_000, signature: s.signature };
  assert.equal(recoverIntentSigner(args), wallet.address);
  assert.notEqual(recoverIntentSigner({ ...args, payment: { ...s.payment, amount: 250001n } }), wallet.address);
  assert.notEqual(recoverIntentSigner({ ...args, payment: { ...s.payment, payee: getAddress('0x4444444444444444444444444444444444444444') } }), wallet.address);
  assert.notEqual(recoverIntentSigner({ ...args, deadline: 1_800_000_001 }), wallet.address);
  assert.notEqual(recoverIntentSigner({ ...args, chainId: 1 }), wallet.address, 'a signature for one chain is not valid on another');
  assert.notEqual(recoverIntentSigner({ ...args, vault: getAddress('0x5555555555555555555555555555555555555555') }), wallet.address, 'nor on another vault');
});

test('default deadline is now plus 120 seconds, and the domain is Parapet 1', async () => {
  const s = await signPaymentIntent({ wallet, payment: input, chainId: 44005, vault: VAULT, now: () => 1_800_000_000 });
  assert.equal(DEFAULT_INTENT_TTL_SECONDS, 120);
  assert.equal(s.deadline, 1_800_000_120);
  assert.deepEqual(intentDomain({ chainId: 44005, vault: VAULT }), { name: 'Parapet', version: '1', chainId: 44005, verifyingContract: VAULT });
});

test('high s and malformed signatures are refused, like the vault does', async () => {
  const s = await signPaymentIntent({ wallet, payment: input, chainId: 44005, vault: VAULT, deadline: 1_800_000_000 });
  const sig = Signature.from(s.signature);
  const N = 0xfffffffffffffffffffffffffffffffebaaedce6af48a03bbfd25e8cd0364141n;
  const high = `0x${sig.r.slice(2)}${(N - BigInt(sig.s)).toString(16).padStart(64, '0')}${(sig.v === 27 ? 28 : 27).toString(16)}`;
  assert.equal(isHighS(s.signature), false);
  assert.equal(isHighS(high), true);
  const base = { chainId: 44005, vault: VAULT, payment: s.payment, deadline: 1_800_000_000 };
  assert.throws(() => recoverIntentSigner({ ...base, signature: high }), /malleable/);
  assert.throws(() => recoverIntentSigner({ ...base, signature: '0x1234' }), /65 bytes/);
});

test('signing needs no provider and no gas, and the body has only strings and numbers', async () => {
  const s = await signPaymentIntent({ wallet, payment: input, chainId: 44005, vault: VAULT, deadline: 1_800_000_000 });
  const body = relayBody(s);
  assert.equal(body.intent.amount, '250000');
  assert.equal(typeof body.intent.deadline, 'number');
  assert.doesNotThrow(() => JSON.stringify(body));
  assert.deepEqual(Object.keys(body).sort(), ['intent', 'signature']);
});

test('relayPay posts to /api/relay/pay and turns an error body into a ParapetError', async () => {
  let seen;
  const ok = await relayPay({ url: 'http://relay.test/', wallet, payment: input, chainId: 44005, vault: VAULT, fetch: async (u, o) => { seen = { u, body: JSON.parse(o.body) }; return { ok: true, json: async () => ({ status: 'ok', outcome: 'Executed' }) }; } });
  assert.equal(seen.u, 'http://relay.test/api/relay/pay');
  assert.equal(ok.outcome, 'Executed');
  await assert.rejects(relayPay({ url: 'http://relay.test', wallet, payment: input, chainId: 44005, vault: VAULT, fetch: async () => ({ ok: false, status: 422, json: async () => ({ error: { code: 'blocked_preview', message: 'The vault would block this payment.' } }) }) }), (e) => e.code === 'blocked_preview');
});
