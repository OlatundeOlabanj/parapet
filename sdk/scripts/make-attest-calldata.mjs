// Prepares ONE live on-chain attestation for a payee name. Makes no transaction and never prints the secret key.
// Usage:  cd sdk && node scripts/make-attest-calldata.mjs "<payee name>" <payee address>
// It writes (1) the secret key to ~/.parapet/pq-attest-key.json (mode 600, outside the repo), and
//          (2) ~/.parapet/pq-attest-calldata.hex = the calldata for PayeeKeyAttestor.attest(...)
// and prints the name hash and the key hash you commit in PayeeKeys. See docs/PQ_ONCHAIN_SPIKE.md.
import { mkdirSync, writeFileSync, chmodSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Interface } from 'ethers';
import { nameHash } from '../src/index.js';
import { pqKeygen, signStatementOnChain } from '../src/pq.js';

const [name, payee] = process.argv.slice(2);
if (!name || !payee) {
  console.error('usage: node scripts/make-attest-calldata.mjs "<payee name>" <payee address>');
  process.exit(1);
}
const REGISTRY = '0xF756983908E96f4EcAb19DB22338290FaFCE83bF';
const CHAIN_ID = 44005;
const now = Math.floor(Date.now() / 1000);
const key = pqKeygen(); // fresh random key
const statement = { chainId: CHAIN_ID, registry: REGISTRY, nameHash: nameHash(name), payee, notBefore: now - 60, notAfter: now + 7 * 86400 };
const signed = signStatementOnChain(statement, key.secretKey);

const iface = new Interface(['function attest(bytes32 nameHash, uint64 notBefore, uint64 notAfter, bytes publicKey, bytes signature)']);
const data = iface.encodeFunctionData('attest', [statement.nameHash, statement.notBefore, statement.notAfter, key.publicKey, signed.signature]);

const dir = join(homedir(), '.parapet');
mkdirSync(dir, { recursive: true });
const keyFile = join(dir, 'pq-attest-key.json');
writeFileSync(keyFile, JSON.stringify({ name, payee, secretKey: key.secretKey, publicKey: key.publicKey, keyHash: key.keyHash }) + '\n');
chmodSync(keyFile, 0o600);
writeFileSync(join(dir, 'pq-attest-calldata.hex'), data + '\n');

console.log('name hash   :', statement.nameHash);
console.log('key hash    :', key.keyHash, '(commit this in PayeeKeys)');
console.log('valid until :', new Date(statement.notAfter * 1000).toISOString());
console.log('calldata    :', (data.length - 2) / 2, 'bytes written to', join(dir, 'pq-attest-calldata.hex'));
console.log('secret key  : saved to', keyFile, '(not printed)');
