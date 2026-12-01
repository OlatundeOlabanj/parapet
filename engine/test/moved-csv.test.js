// INTERFACES 1.25 on the engine: recentlyMoved in the payee check, and GET /api/receipts.csv.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { getAddress } from 'ethers';
import { MockProvider } from '../src/mock/mock-provider.js';
import { Rpc } from '../src/rpc.js';
import { RegistryClient } from '../src/registry.js';
import { checkPayee } from '../src/payee-check.js';
import { nameHash } from '../src/names.js';
import { loadConfig } from '../src/config.js';
import { buildApp, MOCK_OWNER } from '../src/app.js';
import { makeApp, payInput, OWNER, PAYEE } from './helpers.js';

const ACME = getAddress('0x3333333333333333333333333333333333333333');
const OTHER = getAddress('0x4444444444444444444444444444444444444444');
const NAME = 'Acme Data Ltd';

function setup(opts = {}) {
  const provider = new MockProvider();
  provider.registerDirect(ACME, nameHash(NAME), NAME);
  const rpc = new Rpc({ primary: provider });
  const registry = new RegistryClient({ address: provider.registry.address, rpc, fromBlock: 0, ...opts });
  return { provider, registry, check: (address) => checkPayee({ registry, name: NAME, address }) };
}

test('a name that moved 3 hours ago reports recentlyMoved and the verdict does not change', async () => {
  const { provider, check } = setup();
  const before = await check(ACME);
  assert.equal('recentlyMoved' in before, false, 'absent when nothing moved');
  provider.transferDirect(ACME, nameHash(NAME), OTHER);
  provider.time += 3 * 3600;
  provider.mine();
  const atNew = await check(OTHER);
  const atOld = await check(ACME);
  assert.equal(atNew.verdict, 'match');
  assert.equal(atOld.verdict, 'none');
  for (const r of [atNew, atOld]) {
    assert.equal(r.recentlyMoved.previousPayee, ACME);
    assert.ok(r.recentlyMoved.hoursAgo >= 3 && r.recentlyMoved.hoursAgo < 3.1, String(r.recentlyMoved.hoursAgo));
    assert.match(r.recentlyMoved.movedAt, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.deepEqual(Object.keys(r.recentlyMoved), ['movedAt', 'hoursAgo', 'previousPayee']);
  }
  assert.equal(atNew.message, 'The name and address match the registry.', 'the message is untouched');
});

test('outside the window it is absent, the window is configurable, an unregistered name never has it', async () => {
  const a = setup();
  a.provider.transferDirect(ACME, nameHash(NAME), OTHER);
  a.provider.time += 80 * 3600;
  a.provider.mine();
  assert.equal('recentlyMoved' in (await a.check(OTHER)), false, 'default window is 72 hours');
  const b = setup({ movedWindowHours: 100 });
  b.provider.transferDirect(ACME, nameHash(NAME), OTHER);
  b.provider.time += 80 * 3600;
  b.provider.mine();
  assert.ok((await b.check(OTHER)).recentlyMoved);
  const none = await checkPayee({ registry: a.registry, name: 'Nobody At All Ltd', address: OTHER });
  assert.equal('recentlyMoved' in none, false);
});

test('a registry read failure only drops the optional field', async () => {
  const { provider, registry, check } = setup();
  provider.transferDirect(ACME, nameHash(NAME), OTHER);
  registry.recentlyMoved = async () => { throw new Error('rpc down'); };
  const r = await check(OTHER);
  assert.equal(r.verdict, 'match');
  assert.equal('recentlyMoved' in r, false);
});

test('log reads stay within 1,000 blocks even after thousands of blocks', async () => {
  const { provider, registry } = setup();
  provider.transferDirect(ACME, nameHash(NAME), OTHER);
  provider.mine(2600);
  await registry.recentlyMoved(nameHash(NAME));
  assert.ok(provider.logRanges.length >= 3, `read in several chunks: ${provider.logRanges.length}`);
  for (const [from, to] of provider.logRanges.map((x) => (Array.isArray(x) ? x : [x.fromBlock, x.toBlock]))) assert.ok(Number(to) - Number(from) + 1 <= 1000, `${from}-${to}`);
});

async function receiptsApp() {
  const a = await makeApp();
  const t = await a.engine.submit(payInput());
  await a.engine.waitFor(t.idempotencyKey);
  const b = await a.engine.submit(payInput({ amount: '9999999', idempotencyKey: `0x${'0b'.repeat(32)}` })); // over the cap: blocked on chain
  await a.engine.waitFor(b.idempotencyKey);
  return a;
}

test('GET /api/receipts.csv: exact header, text/csv, one row per receipt with explorer links', async () => {
  const a = await receiptsApp();
  try {
    const res = await fetch(`${a.base}/api/receipts.csv?owner=${OWNER}`);
    assert.equal(res.status, 200);
    assert.match(res.headers.get('content-type'), /^text\/csv/);
    assert.match(res.headers.get('content-disposition'), /attachment/);
    const lines = (await res.text()).trimEnd().split('\n');
    assert.equal(lines[0], 'time_utc,status,amount_tusd8,payee_name,payee_address,reason_code,plain_reason,tx_hash,explorer_url');
    assert.equal(lines.length, 3);
    const executed = lines.find((l) => l.includes(',Executed,'));
    const blocked = lines.find((l) => l.includes(',Blocked,'));
    assert.match(executed, new RegExp(`,Executed,0\\.25,Acme Data Ltd,${PAYEE},,,0x[0-9a-f]{64},https://explorer-test\\.qday\\.info/tx/0x[0-9a-f]{64}$`));
    assert.match(blocked, /,Blocked,9\.999999,/);
    assert.match(blocked, /,[A-Za-z]+,[^,]+,0x[0-9a-f]{64},https:\/\/explorer-test/); // reason code, plain reason, tx
  } finally { await a.close(); }
});

test('a payee name that starts with = cannot run as a formula in the CSV', async () => {
  const a = await receiptsApp();
  try {
    for (const r of a.registry.names.values()) void r;
    await a.registry.refresh();
    a.registry.names.set('0xfeed', { displayName: '=HYPERLINK("http://evil.test","pay")', nameHash: '0xfeed', payee: PAYEE, blockNumber: 1 });
    // the engine's own record has the name the agent used, so clear it to force the registry fallback
    for (const rec of a.engine.store.all('payments')) delete rec.payeeName;
    const text = await (await fetch(`${a.base}/api/receipts.csv?owner=${OWNER}`)).text();
    const row = text.split('\n')[1];
    assert.ok(row.includes(`"'=HYPERLINK(""http://evil.test"",""pay"")"`), row);
    assert.ok(!/,=HYPERLINK/.test(text));
  } finally { await a.close(); }
});

test('receipts.csv: bad owner is a 400 JSON error, wrong method is 405', async () => {
  const a = await makeApp();
  try {
    const bad = await a.call('GET', '/api/receipts.csv?owner=nope');
    assert.equal(bad.status, 400);
    assert.equal(bad.json.error.code, 'invalid_request');
    assert.equal((await a.call('POST', '/api/receipts.csv', {})).status, 405);
    const empty = await (await fetch(`${a.base}/api/receipts.csv?owner=${OWNER}`)).text();
    assert.equal(empty, 'time_utc,status,amount_tusd8,payee_name,payee_address,reason_code,plain_reason,tx_hash,explorer_url\n');
  } finally { await a.close(); }
});

test('mock stack: the labelled demo name moved about 4 hours ago and the check shows it', async () => {
  const noFile = join(mkdtempSync(join(tmpdir(), 'none-')), 'addresses.json');
  writeFileSync(noFile, JSON.stringify({ network: { chainId: 44005, rpc: 'https://rpc-test.qday.info', explorer: 'https://explorer-test.qday.info' }, contracts: {} }));
  const config = loadConfig({ ENGINE_PORT: '0', MERCHANT_PORT: '0', MOCK_LLM: '1', PROOF_DIR: mkdtempSync(join(tmpdir(), 'proof-')) }, { addressesPath: noFile });
  assert.equal(config.movedWindowHours, 72);
  const app = await buildApp({ config, mockMineMs: 20 });
  const { enginePort } = await app.start();
  const base = `http://127.0.0.1:${enginePort}`;
  try {
    const cfg = await (await fetch(`${base}/api/config`)).json();
    const ex = cfg.defaults.movedExample;
    assert.match(ex.name, /simulated/);
    const url = `${base}/api/payee/check?name=${encodeURIComponent(ex.name)}&address=${ex.newPayee}`;
    const r = await (await fetch(url)).json();
    assert.equal(r.verdict, 'match');
    assert.equal(r.recentlyMoved.previousPayee, ex.oldPayee);
    assert.ok(r.recentlyMoved.hoursAgo >= 3.9 && r.recentlyMoved.hoursAgo <= 4.2, String(r.recentlyMoved.hoursAgo));
    void MOCK_OWNER;
  } finally { await app.stop?.(); }
});
