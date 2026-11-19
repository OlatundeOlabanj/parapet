import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { getAddress } from 'ethers';
import { MockProvider } from '../src/mock/mock-provider.js';
import { Rpc } from '../src/rpc.js';
import { RegistryClient } from '../src/registry.js';
import { checkPayee, isClose } from '../src/payee-check.js';
import { analyseLookalike, editDistance, nameHash, skeleton, stripLegal } from '../src/names.js';

const vectors = JSON.parse(readFileSync(fileURLToPath(new URL('../../docs/test-vectors.json', import.meta.url)), 'utf8')).nameNormalisation.vectors;
const ACME = getAddress('0x3333333333333333333333333333333333333333');
const OTHER = getAddress('0x4444444444444444444444444444444444444444');

function setup() {
  const provider = new MockProvider();
  provider.registerDirect(ACME, nameHash('Acme Data Ltd'), 'Acme Data Ltd');
  const rpc = new Rpc({ primary: provider });
  const registry = new RegistryClient({ address: provider.registry.address, rpc, fromBlock: 0 });
  return { provider, rpc, registry, check: (name, address = ACME) => checkPayee({ registry, name, address }) };
}

test('acme data limited vector: close, lookalike false, in the exact documented shape', async () => {
  const { check } = setup();
  const v = vectors[3];
  assert.equal(v.input, 'Acme Data Limited');
  const r = await check(v.input);
  assert.deepEqual(r, {
    verdict: 'close',
    nameHash: '0x1aaa72493e1bad81e1cbf3cf58e3c3359f1a7363f2083aac1c3e3f38649c9ffd',
    registered: { displayName: 'Acme Data Ltd', nameHash: '0xd7eceaf5d5b0e28120ce7846ad94da61060eb6836ed27885b27058260315c64d', payee: ACME },
    onChainStatus: 'NoRecord',
    lookalike: false,
    message: 'This name is close to a registered payee, but it is not the same. Payment would be blocked.',
  });
});

test('Cyrillic vector: close and lookalike true', async () => {
  const { check } = setup();
  const v = vectors[4];
  assert.equal(v.inputCodepoints[0], 'U+0410', 'the vector input starts with Cyrillic capital A');
  const r = await check(v.input);
  assert.equal(r.verdict, 'close');
  assert.equal(r.lookalike, true);
  assert.equal(r.nameHash, v.nameHash);
  assert.equal(r.onChainStatus, 'NoRecord');
  assert.equal(r.registered.displayName, 'Acme Data Ltd');
});

test('exact, differently cased, spaced or fullwidth names with the right address are a match', async () => {
  const { check } = setup();
  for (const name of ['Acme Data Ltd', '  ACME   Data  Ltd ', '\uFF21cme Data Ltd']) {
    const r = await check(name);
    assert.equal(r.verdict, 'match', name);
    assert.equal(r.onChainStatus, 'Match');
    assert.equal(r.lookalike, false);
    assert.equal(r.registered.payee, ACME);
    assert.equal(r.message, 'The name and address match the registry.');
  }
});

test('right name, wrong address: verdict none with onChainStatus Mismatch (INTERFACES 1.2), never a match', async () => {
  const { check } = setup();
  const r = await check('Acme Data Ltd', OTHER);
  assert.equal(r.verdict, 'none');
  assert.equal(r.onChainStatus, 'Mismatch');
  assert.equal(r.registered.payee, ACME, 'tells the user who really owns the name');
  assert.equal(r.registered.displayName, 'Acme Data Ltd');
  assert.match(r.message, /different address/);
});

test('unrelated name: none, nothing registered, NoRecord', async () => {
  const { check } = setup();
  const r = await check('Globex Corporation');
  assert.deepEqual(r, {
    verdict: 'none',
    nameHash: nameHash('Globex Corporation'),
    registered: null,
    onChainStatus: 'NoRecord',
    lookalike: false,
    message: 'No registered payee has this name or one close to it. Payment would be blocked.',
  });
});

test('legal suffix variants and small typos are close, bigger differences are none', async () => {
  const { check } = setup();
  for (const n of ['Acme Data Inc', 'Acme Data Co.', 'Acme Data LLC', 'Acme Data Company', 'Acme Data PLC', 'Acme Data', 'Acme Dta Ltd', 'Acme Datta Limited']) {
    assert.equal((await check(n)).verdict, 'close', n);
  }
  for (const n of ['Acme Dxxx Ltd', 'Zeta Data Ltd', 'Acme Analytics Ltd']) {
    assert.equal((await check(n)).verdict, 'none', n);
  }
});

test('a whole word in look-alike Cyrillic letters is close and flagged', async () => {
  const { check } = setup();
  const r = await check('\u0430\u0441\u043c\u0435 Data Ltd'); // "асме": Cyrillic a, c, m, e
  assert.equal(r.verdict, 'close');
  assert.equal(r.lookalike, true);
});

test('Greek omicron inside a Latin word is flagged', () => {
  assert.equal(analyseLookalike('Acme D\u03bfta Ltd').lookalike, true);
  assert.equal(analyseLookalike('Acme Data Ltd').lookalike, false);
  assert.equal(analyseLookalike('Acme \u6570\u636e Ltd').lookalike, false, 'separate words in different scripts are not a lookalike');
  assert.equal(analyseLookalike('\u0410cme Data Ltd').reasons.length, 1);
});

test('a lookalike name that is registered exactly still matches, but the message warns', async () => {
  const provider = new MockProvider();
  const rpc = new Rpc({ primary: provider });
  const registry = new RegistryClient({ address: provider.registry.address, rpc });
  const cyr = '\u0410cme Data Ltd';
  provider.registerDirect(OTHER, nameHash(cyr), cyr);
  const r = await checkPayee({ registry, name: cyr, address: OTHER });
  assert.equal(r.verdict, 'match');
  assert.equal(r.lookalike, true);
  assert.match(r.message, /alphabets/);
});

test('an address match breaks ties between two close registered names', async () => {
  const { provider, check } = setup();
  provider.registerDirect(OTHER, nameHash('Acme Data Incorporated'), 'Acme Datta Ltd');
  const r = await check('Acme Data Limited', OTHER);
  assert.equal(r.verdict, 'close');
  assert.equal(r.registered.payee, OTHER, 'prefers the registration that belongs to the address asked about');
});

test('transferred names report the new payee', async () => {
  const { provider, check } = setup();
  provider.transferDirect(ACME, nameHash('Acme Data Ltd'), OTHER);
  const r = await check('Acme Data Limited', OTHER);
  assert.equal(r.verdict, 'close');
  assert.equal(r.registered.payee, OTHER);
  assert.equal((await check('Acme Data Ltd', OTHER)).verdict, 'match');
  assert.equal((await check('Acme Data Ltd', ACME)).onChainStatus, 'Mismatch');
});

test('bad input gets plain 400 errors', async () => {
  const { check } = setup();
  await assert.rejects(() => check('', ACME), (e) => e.code === 'invalid_request');
  await assert.rejects(() => check('Acme', 'nope'), (e) => e.code === 'invalid_request' && /address/.test(e.message));
  await assert.rejects(() => check('   ', ACME), (e) => e.code === 'invalid_request');
});

test('log reads are paged in chunks of at most 1,000 blocks, and the mock refuses a bigger range like the real node', async () => {
  const provider = new MockProvider();
  const rpc = new Rpc({ primary: provider });
  await assert.rejects(() => provider.getLogs({ fromBlock: 0, toBlock: 1001 }), /max block range/);
  provider.registerDirect(ACME, nameHash('Acme Data Ltd'), 'Acme Data Ltd');
  provider.mine(4500);
  provider.registerDirect(OTHER, nameHash('Other Co'), 'Other Co');
  const registry = new RegistryClient({ address: provider.registry.address, rpc, fromBlock: 0 });
  const regs = await registry.registrations();
  assert.equal(regs.length, 2, 'both the early and the late registration were found');
  assert.ok(provider.logRanges.length >= 5, `ranges: ${provider.logRanges.length}`);
  assert.ok(provider.logRanges.every(([a, b]) => b - a + 1 <= 1000), 'no call asked for more than 1000 blocks');
  // second read only asks for the new blocks
  const before = provider.logRanges.length;
  provider.registerDirect(getAddress('0x5555555555555555555555555555555555555555'), nameHash('Third Co'), 'Third Co');
  assert.equal((await registry.registrations()).length, 3);
  assert.equal(provider.logRanges.length - before, 1);
  assert.ok(provider.logRanges[before][0] > 4500, 'incremental, not a full rescan');
});

test('helpers: stripLegal, editDistance, skeleton, isClose', () => {
  assert.equal(stripLegal('Acme Data Ltd.'), 'acme data');
  assert.equal(stripLegal('Acme Co Ltd'), 'acme');
  assert.equal(stripLegal('Ltd'), 'ltd', 'a name that is only a legal word is left alone');
  assert.equal(editDistance('kitten', 'sitting'), 3);
  assert.equal(editDistance('', 'abc'), 3);
  assert.equal(skeleton('\u0410cme'), 'acme');
  assert.equal(isClose('ab Ltd', 'cd Ltd'), false, 'very short names must be equal to be close');
  assert.equal(isClose('Acme Data Limited', 'Acme Data Ltd'), true);
});
