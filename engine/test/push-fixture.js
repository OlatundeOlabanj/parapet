// Test fixtures for Web Push: a subscriber with real P-256 keys, an HTTPS "push service" with a certificate made at run
// time (nothing secret is committed), and the receiver side of RFC 8291 so a test can READ what was delivered.
import { createECDH, createHmac, createDecipheriv, randomBytes, createPublicKey, createVerify } from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import https from 'node:https';

const b64u = (b) => Buffer.from(b).toString('base64url');
const fromB64u = (s) => Buffer.from(s, 'base64url');
const hmac = (key, data) => createHmac('sha256', key).update(data).digest();
const hkdf = (salt, ikm, info, len) => hmac(hmac(salt, ikm), Buffer.concat([info, Buffer.from([1])])).subarray(0, len);

/** A browser's side: key pair plus auth secret, and the subscription object a browser would hand over. */
export function makeSubscriber(endpoint) {
  const ecdh = createECDH('prime256v1');
  ecdh.generateKeys();
  const auth = randomBytes(16);
  return { ecdh, auth, subscription: { endpoint, expirationTime: null, keys: { p256dh: b64u(ecdh.getPublicKey()), auth: b64u(auth) } } };
}

/** RFC 8291 (aes128gcm) decryption, receiver side. */
export function decryptPush(body, subscriber) {
  const salt = body.subarray(0, 16);
  const idlen = body[20];
  const senderPub = body.subarray(21, 21 + idlen);
  const ciphertext = body.subarray(21 + idlen);
  const uaPub = subscriber.ecdh.getPublicKey();
  const secret = subscriber.ecdh.computeSecret(senderPub);
  const ikm = hkdf(subscriber.auth, secret, Buffer.concat([Buffer.from('WebPush: info\0'), uaPub, senderPub]), 32);
  const cek = hkdf(salt, ikm, Buffer.from('Content-Encoding: aes128gcm\0'), 16);
  const nonce = hkdf(salt, ikm, Buffer.from('Content-Encoding: nonce\0'), 12);
  const d = createDecipheriv('aes-128-gcm', cek, nonce);
  d.setAuthTag(ciphertext.subarray(ciphertext.length - 16));
  const plain = Buffer.concat([d.update(ciphertext.subarray(0, ciphertext.length - 16)), d.final()]);
  let end = plain.length - 1;
  while (end > 0 && plain[end] === 0) end -= 1; // strip padding, the last byte is the 0x02 delimiter
  return plain.subarray(0, end).toString('utf8');
}

/** Verifies the VAPID JWT in an Authorization header ("vapid t=..., k=...") and returns its claims. */
export function verifyVapid(authorization, expectedPublicKey) {
  const m = /^vapid t=([^,]+), k=(.+)$/.exec(authorization ?? '');
  if (!m) throw new Error('not a vapid header');
  const [h, p, sig] = m[1].split('.');
  if (m[2] !== expectedPublicKey) throw new Error('k does not match the public key');
  const raw = fromB64u(expectedPublicKey);
  const key = createPublicKey({ key: { kty: 'EC', crv: 'P-256', x: b64u(raw.subarray(1, 33)), y: b64u(raw.subarray(33, 65)) }, format: 'jwk' });
  const ok = createVerify('SHA256').update(`${h}.${p}`).verify({ key, dsaEncoding: 'ieee-p1363' }, fromB64u(sig));
  if (!ok) throw new Error('bad signature');
  return JSON.parse(fromB64u(p).toString());
}

/** An HTTPS push service on localhost. `behavior(req)` can answer with another status, such as 410 for an expired subscription. */
export async function pushService(behavior = () => 201) {
  const dir = mkdtempSync(join(tmpdir(), 'pushcert-'));
  execFileSync('openssl', ['req', '-x509', '-newkey', 'ec', '-pkeyopt', 'ec_paramgen_curve:prime256v1', '-nodes', '-keyout', join(dir, 'k.pem'), '-out', join(dir, 'c.pem'), '-days', '1', '-subj', '/CN=localhost'], { stdio: 'ignore' });
  const received = [];
  const server = https.createServer({ key: readFileSync(join(dir, 'k.pem')), cert: readFileSync(join(dir, 'c.pem')) }, (req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const entry = { url: req.url, headers: req.headers, body: Buffer.concat(chunks) };
      received.push(entry);
      const status = behavior(entry, received.length);
      res.writeHead(status);
      res.end('private push service detail that must never be logged');
    });
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  return { received, url: (path = '/push/abc') => `https://localhost:${server.address().port}${path}`, agent: new https.Agent({ rejectUnauthorized: false }), close: () => new Promise((r) => { server.close(r); server.closeAllConnections?.(); }) };
}
