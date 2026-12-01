import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getAddress } from 'ethers';
import { pqKeygen, signStatement } from 'parapet-sdk';
import { MockProvider } from '../src/mock/mock-provider.js';
import { Rpc } from '../src/rpc.js';
import { RegistryClient } from '../src/registry.js';
import { Store } from '../src/store.js';
import { checkPayee } from '../src/payee-check.js';
import { nameHash } from '../src/names.js';
import { PqAttestations } from '../src/pq-attest.js';
import { EngineApi } from '../src/http.js';

const ACME = getAddress('0x3333333333333333333333333333333333333333');
const THIEF = getAddress('0x4444444444444444444444444444444444444444');
const NAME = nameHash('Acme Data Ltd');
const NOW = 1_800_000_100;
const key = pqKeygen('0x' + '07'.repeat(32));
const evil = pqKeygen('0x' + '09'.repeat(32));

// a fake PayeeKeys: the test sets what the chain would say
function world({ active = key.keyHash, pending = null, locked = false } = {}) {
  const provider = new MockProvider();
  provider.registerDirect(ACME, NAME, 'Acme Data Ltd');
  const rpc = new Rpc({ primary: provider });
  const registry = new RegistryClient({ address: provider.registry.address, rpc, fromBlock: 0 });
  const chain = { active, pending, pendingAt: pending ? NOW + 100 : 0, committedAt: NOW - 5000, locked };
  const keys = { keyOf: async () => chain };
  const store = new Store();
  const pq = new PqAttestations({ keys, store, registry: provider.registry.address, chainId: 44005, clock: { now: () => NOW * 1000 } });
  const stmt = (payee, k = key) => signStatement({ chainId: 44005, registry: provider.registry.address, nameHash: NAME, payee, notBefore: NOW - 10, notAfter: NOW + 86400 }, k.secretKey);
  return { provider, registry, chain, pq, store, stmt, check: (address = ACME) => checkPayee({ registry, name: 'Acme Data Ltd', address, pq }) };
}

test('no key committed: the check is unchanged except pq says none', async () => {
  const w = world({ active: null });
  const r = await w.check();
  assert.equal(r.verdict, 'match');
  assert.equal(r.pq.level, 'none');
  assert.equal(r.message, 'The name and address match the registry.');
});
test('key committed but no statement: warning, and the verdict is still match (only the vault blocks)', async () => {
  const w = world();
  const r = await w.check();
  assert.equal(r.verdict, 'match');
  assert.equal(r.pq.level, 'warning');
  assert.equal(r.pq.status, 'no_statement');
  assert.match(r.message, /no valid signed statement covers this address/);
});
test('a good statement is accepted and the check says attested', async () => {
  const w = world();
  const res = await w.pq.submit({ statement: w.stmt(ACME), publicKey: key.publicKey });
  assert.equal(res.accepted, true);
  const r = await w.check();
  assert.equal(r.pq.level, 'attested');
  assert.match(r.message, /signed this address with a post-quantum key/);
});
test('a statement signed by the thief\'s own key is rejected at submit', async () => {
  const w = world();
  await assert.rejects(() => w.pq.submit({ statement: w.stmt(THIEF, evil), publicKey: evil.publicKey }), /statement_rejected|not accepted/);
});
test('submit with no committed key is refused with a plain reason', async () => {
  const w = world({ active: null });
  await assert.rejects(() => w.pq.submit({ statement: w.stmt(ACME), publicKey: key.publicKey }), (e) => e.code === 'no_key_committed');
});
test('an address the payee never signed is never attested, even if the registry were moved to it', async () => {
  const w = world();
  await w.pq.submit({ statement: w.stmt(ACME), publicKey: key.publicKey });
  const s = await w.pq.status(NAME, THIEF);
  assert.deepEqual([s.level, s.status], ['warning', 'no_statement']);
  const r = await checkPayee({ registry: w.registry, name: 'Acme Data Ltd', address: THIEF, pq: w.pq });
  assert.equal(r.verdict, 'none', 'a different address is a mismatch today, the vault blocks it');
});
test('a stored statement stops counting once it expires', async () => {
  const w = world();
  await w.pq.submit({ statement: w.stmt(ACME), publicKey: key.publicKey });
  const late = new PqAttestations({ keys: { keyOf: async () => w.chain }, store: w.store, registry: w.provider.registry.address, chainId: 44005, clock: { now: () => (NOW + 90000) * 1000 } });
  const s = await late.status(NAME, ACME);
  assert.deepEqual([s.level, s.status], ['warning', 'expired']);
});
test('a pending key change turns attested into a warning', async () => {
  const w = world({ pending: evil.keyHash });
  await w.pq.submit({ statement: w.stmt(ACME), publicKey: key.publicKey });
  const s = await w.pq.status(NAME, ACME);
  assert.deepEqual([s.level, s.status], ['warning', 'key_change_pending']);
  assert.equal(s.pendingChange.keyHash, evil.keyHash);
});
test('if the chain cannot be read the check still answers, with pq unknown', async () => {
  const w = world();
  const broken = { status: async () => { throw new Error('rpc down'); } };
  const r = await checkPayee({ registry: w.registry, name: 'Acme Data Ltd', address: ACME, pq: broken });
  assert.equal(r.verdict, 'match');
  assert.equal(r.pq.level, 'unknown');
});
test('HTTP: POST /api/payee/statement is 501 when not enabled, 200 when good, 400 when rejected', async () => {
  const w = world();
  const mk = (pq) => new EngineApi({ engine: {}, rpc: {}, chaos: {}, registry: w.registry, pq, config: {} });
  const off = await mk(null).handle('POST', '/api/payee/statement', new URLSearchParams(), {});
  assert.equal(off.status, 501);
  const on = mk(w.pq);
  const ok = await on.handle('POST', '/api/payee/statement', new URLSearchParams(), { statement: w.stmt(ACME), publicKey: key.publicKey });
  assert.equal(ok.status, 200);
  assert.equal(ok.body.accepted, true);
  const bad = await on.handle('POST', '/api/payee/statement', new URLSearchParams(), { statement: w.stmt(THIEF, evil), publicKey: evil.publicKey });
  assert.equal(bad.status, 400);
  assert.equal(bad.body.error.code, 'statement_rejected');
});
