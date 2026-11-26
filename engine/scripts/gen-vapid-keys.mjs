#!/usr/bin/env node
// Makes the VAPID key pair for Web Push and appends it to a local .env file (mode 0600).
// Prints ONLY the public key. The private key is never printed. Refuses to overwrite an existing pair.
import { appendFileSync, chmodSync, existsSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import webpush from 'web-push';

const file = resolve(process.argv[2] ?? '.env');
const text = existsSync(file) ? readFileSync(file, 'utf8') : '';
const existing = /^VAPID_PUBLIC_KEY=(\S+)\s*$/m.exec(text);
if (existing) {
  console.log(`${file} already has VAPID_PUBLIC_KEY. Not touching it.`);
  console.log(`public key: ${existing[1]}`);
  process.exit(0);
}
const k = webpush.generateVAPIDKeys();
appendFileSync(file, `${text && !text.endsWith('\n') ? '\n' : ''}VAPID_PUBLIC_KEY=${k.publicKey}\nVAPID_PRIVATE_KEY=${k.privateKey}\n`, { mode: 0o600 });
chmodSync(file, 0o600);
console.log(`Wrote VAPID_PUBLIC_KEY and VAPID_PRIVATE_KEY to ${file} (readable by you only). The private key is not printed.`);
console.log(`public key: ${k.publicKey}`);
console.log('Next: set VAPID_SUBJECT in the same file, for example VAPID_SUBJECT=mailto:you@example.com');
