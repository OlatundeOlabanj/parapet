// Makes the test fixture for contracts/test/PayeeKeyAttestor.t.sol: a repeatable ML-DSA-65 key (TEST SEED, not a secret)
// and its EMPTY-context signature over the Parapet payee statement digest.
// Run: cd sdk && node scripts/gen-onchain-pq-fixture.mjs
import { writeFileSync } from 'node:fs';
import { pqKeygen, signStatementOnChain } from '../src/pq.js';

const seed = '0x' + '07'.repeat(32); // public test seed
const { publicKey, secretKey, keyHash } = pqKeygen(seed);
const statement = {
  chainId: 44005,
  registry: '0x0000000000000000000000000000000000c0ffee',
  nameHash: '0xd7eceaf5d5b0e28120ce7846ad94da61060eb6836ed27885b27058260315c64d',
  payee: '0x00000000000000000000000000000000000A11CE',
  notBefore: 1_800_000_000,
  notAfter: 1_900_000_000,
};
const signed = signStatementOnChain(statement, secretKey);
const out = { statement, keyHash, publicKey, digest: signed.digest, signature: signed.signature };
writeFileSync(new URL('../../contracts/test/fixtures/pq/attest-fixture.json', import.meta.url), JSON.stringify(out) + '\n');
console.log('fixture written, keyHash', keyHash, 'digest', signed.digest, 'sig bytes', (signed.signature.length - 2) / 2);
