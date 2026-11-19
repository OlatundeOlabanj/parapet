#!/usr/bin/env node
// Makes a testnet agent key and appends AGENT_PRIVATE_KEY to a local .env file (mode 0600).
// Prints ONLY the public address. Refuses to overwrite an existing key. Never use this key on mainnet.
import { appendFileSync, chmodSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Wallet } from 'ethers';

const file = resolve(process.argv[2] ?? '.env');
const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
const existing = /^AGENT_PRIVATE_KEY=(0x[0-9a-fA-F]{64})\s*$/m.exec(text);
if (existing) {
  console.log(`${file} already has AGENT_PRIVATE_KEY. Not touching it.`);
  console.log(`agent address: ${new Wallet(existing[1]).address}`);
  process.exit(0);
}
const w = Wallet.createRandom();
appendFileSync(file, `${text && !text.endsWith('\n') ? '\n' : ''}AGENT_PRIVATE_KEY=${w.privateKey}\n`, { mode: 0o600 });
chmodSync(file, 0o600);
console.log(`Wrote a new AGENT_PRIVATE_KEY to ${file} (readable by you only). The key itself is not printed.`);
console.log(`agent address: ${w.address}`);
console.log('Next: send this address some tQDAY from the faucet so it can pay for gas.');
