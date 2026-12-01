#!/usr/bin/env node
// Post-quantum payee identity helper. Run by the PAYEE (the business being paid), not by the payer.
//   node engine/scripts/pq-attest.mjs keygen  --out pq-key.json                make a new ML-DSA-65 key, save it (mode 0600), print the key hash
//   node engine/scripts/pq-attest.mjs commit-cmd --key pq-key.json --name "Acme Data Ltd" --payee-keys 0x...   print the cast command that commits the key hash
//   node engine/scripts/pq-attest.mjs statement --key pq-key.json --name "Acme Data Ltd" --payee 0x... --registry 0x... [--days 30] [--chain 44005] --out statement.json
//   node engine/scripts/pq-attest.mjs submit --file statement.json --engine http://127.0.0.1:8787     send it to a payer's engine
// The key file holds the secret key. Keep it off the repo. The chain never sees the secret or the signature, only the 32 byte key hash.
import { readFileSync, writeFileSync, chmodSync } from 'node:fs';
import { pqKeygen, signStatement, nameHash } from 'parapet-sdk';

const args = process.argv.slice(2);
const cmd = args[0];
const opt = (k, d) => (args.includes(`--${k}`) ? args[args.indexOf(`--${k}`) + 1] : d);
const need = (k) => {
  const v = opt(k);
  if (!v) {
    console.error(`missing --${k}`);
    process.exit(2);
  }
  return v;
};

if (cmd === 'keygen') {
  const out = need('out');
  const k = pqKeygen();
  writeFileSync(out, JSON.stringify({ scheme: 'ML-DSA-65', ...k }, null, 2));
  chmodSync(out, 0o600);
  console.log(`saved ${out} (secret key inside, keep it private)\nkey hash to commit on chain: ${k.keyHash}`);
} else if (cmd === 'commit-cmd') {
  const k = JSON.parse(readFileSync(need('key'), 'utf8'));
  const h = nameHash(need('name'));
  console.log(`cast send ${need('payee-keys')} "commit(bytes32,bytes32)" ${h} ${k.keyHash} --rpc-url https://rpc-test.qday.info --legacy --gas-price 1gwei --account <the keystore of the wallet registered for this name>`);
} else if (cmd === 'statement') {
  const k = JSON.parse(readFileSync(need('key'), 'utf8'));
  const now = Math.floor(Date.now() / 1000);
  const days = Number(opt('days', '30'));
  const st = signStatement({ chainId: Number(opt('chain', '44005')), registry: need('registry'), nameHash: nameHash(need('name')), payee: need('payee'), notBefore: now - 60, notAfter: now + days * 86400 }, k.secretKey);
  writeFileSync(need('out'), JSON.stringify({ statement: st, publicKey: k.publicKey }, null, 2));
  console.log(`signed. valid ${days} days. wrote ${opt('out')}`);
} else if (cmd === 'submit') {
  const body = readFileSync(need('file'), 'utf8');
  const res = await fetch(`${opt('engine', 'http://127.0.0.1:8787')}/api/payee/statement`, { method: 'POST', headers: { 'content-type': 'application/json' }, body });
  console.log(res.status, await res.text());
  process.exit(res.ok ? 0 : 1);
} else {
  console.error('usage: pq-attest.mjs keygen|commit-cmd|statement|submit (see the header of this file)');
  process.exit(2);
}
