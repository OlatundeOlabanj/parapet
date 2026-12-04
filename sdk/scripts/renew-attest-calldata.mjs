// Renews the on chain attestation with the SAME key already committed in PayeeKeys. Sends nothing, prints no secret.
// Usage:  cd sdk && node scripts/renew-attest-calldata.mjs [end date, default 2026-12-31]
// Reads ~/.parapet/pq-attest-key.json, writes ~/.parapet/pq-attest-calldata.hex
import { readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { Interface } from 'ethers';
import { nameHash } from '../src/index.js';
import { pqKeyHash, signStatementOnChain } from '../src/pq.js';

const REGISTRY = '0xF756983908E96f4EcAb19DB22338290FaFCE83bF';
const COMMITTED = '0x51fe9da5da11cb3ac05092b5f378956d193f69f59c3817618117114957f2445c'; // docs/DEPLOYMENTS.md
const dir = join(homedir(), '.parapet');
const key = JSON.parse(readFileSync(join(dir, 'pq-attest-key.json'), 'utf8'));
if (pqKeyHash(key.publicKey).toLowerCase() !== COMMITTED) {
  console.error('STOP: the saved key is not the committed key. Send nothing.');
  process.exit(1);
}
const notAfter = Math.floor(Date.parse((process.argv[2] || '2026-12-31') + 'T23:59:59Z') / 1000);
const now = Math.floor(Date.now() / 1000);
if (!(notAfter > now)) { console.error('STOP: the end date must be in the future.'); process.exit(1); }
const st = { chainId: 44005, registry: REGISTRY, nameHash: nameHash(key.name), payee: key.payee, notBefore: now - 60, notAfter };
const signed = signStatementOnChain(st, key.secretKey);
const iface = new Interface(['function attest(bytes32 nameHash, uint64 notBefore, uint64 notAfter, bytes publicKey, bytes signature)']);
const data = iface.encodeFunctionData('attest', [st.nameHash, st.notBefore, st.notAfter, key.publicKey, signed.signature]);
writeFileSync(join(dir, 'pq-attest-calldata.hex'), data + '\n');
console.log('name        :', key.name);
console.log('name hash   :', st.nameHash);
console.log('valid until :', new Date(notAfter * 1000).toISOString());
console.log('calldata    :', (data.length - 2) / 2, 'bytes written');
