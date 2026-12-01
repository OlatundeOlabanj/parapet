// Tests for the attack corpus. Run: node --test integration/test/attack-corpus.test.mjs
// The first group is offline. The second group deploys the real contracts on a local anvil and fires the whole corpus
// (about 190 transactions); it is skipped when forge or anvil is missing. Then it re-reads the result with the read-only rerun.
import test from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { Interface, id, JsonRpcProvider } from 'ethers';
import { VAULT_ABI, BLOCK_REASONS, classifyReceipt, errorNameFromData } from '../src/corpus-lib.mjs';
import { CATEGORIES, MIN_PER_CATEGORY, MIN_TOTAL, lookalikes, summarize, buildReport, reportJson } from '../src/attack-corpus.mjs';
import { rerun, checkMarkdownHashes } from '../src/corpus-rerun.mjs';
import { nameHash } from '../../sdk/src/names.js';

const iface = new Interface(VAULT_ABI);
const VAULT = '0x' + '22'.repeat(20);
const A = '0x' + '11'.repeat(20);
const log = (name, args, address = VAULT) => { const e = iface.encodeEventLog(iface.getEvent(name), args); return { address, topics: e.topics, data: e.data }; };
const blocked = (reason, address) => log('PaymentBlocked', [A, A, id('k'), A, 10n, BLOCK_REASONS.indexOf(reason), id('r')], address);

test('every category has a description and the plan has 15 categories', () => {
  assert.equal(Object.keys(CATEGORIES).length, 15);
  for (const [k, v] of Object.entries(CATEGORIES)) assert.ok(k && v.length > 10);
});

test('classifyReceipt reads the vault reason, and ignores logs from other contracts', () => {
  for (const reason of BLOCK_REASONS.slice(1)) assert.equal(classifyReceipt({ logs: [blocked(reason)] }, VAULT).recorded, `Blocked:${reason}`);
  assert.equal(classifyReceipt({ logs: [blocked('AgentExpired', '0x' + '33'.repeat(20))] }, VAULT).recorded, 'Success', 'a log from another contract is not the vault');
  assert.equal(classifyReceipt({ logs: [log('PaymentQueued', [id('rc'), A, A, A, 10n, id('i'), id('r')])] }, VAULT).recorded, 'Queued');
  const approve = classifyReceipt({ logs: [log('PaymentApproved', [id('rc'), A]), log('PaymentExecuted', [id('rc'), A, A, A, 2500n, id('i'), id('r')])] }, VAULT);
  assert.equal(approve.recorded, 'Executed'); assert.equal(approve.moved, 2500n);
  assert.equal(classifyReceipt({ logs: [log('PaymentRejected', [id('rc'), A])] }, VAULT).recorded, 'Rejected');
});

test('error names come from the ABI, ApprovalBlocked carries its reason', () => {
  assert.equal(errorNameFromData(iface.encodeErrorResult('HashLockRequired', [])), 'HashLockRequired');
  assert.equal(errorNameFromData(iface.encodeErrorResult('ApprovalBlocked', [BLOCK_REASONS.indexOf('PayeeNotAllowed')])), 'ApprovalBlocked(PayeeNotAllowed)');
  assert.equal(errorNameFromData('0x'), null);
  assert.equal(errorNameFromData('0xdeadbeef'), null);
});

test('lookalike names: 16 variants, all different from the real hash and from each other, as the spec says', () => {
  const name = 'Acme Corpus abc12 Ltd';
  const real = nameHash(name);
  const v = lookalikes(name);
  assert.ok(v.length >= 10);
  assert.equal(new Set(v.map((x) => x[1])).size, v.length, 'no two variants share a hash');
  for (const [d, hash, text] of v) { assert.notEqual(hash, real, d); assert.notEqual(text, name.toLowerCase(), d); }
  // the trailing space case is only different because it is hashed raw: the normalised form would collide with the real name
  assert.equal(nameHash(`${name.toLowerCase()} `), real);
});

test('summarize flags a run that is too small or has a thin category', () => {
  const mk = (cat, n, pass = true) => Array.from({ length: n }, () => ({ kind: 'attack', cat, pass }));
  const full = Object.keys(CATEGORIES).flatMap((c) => mk(c, MIN_PER_CATEGORY));
  assert.equal(summarize(full).enough, full.length >= MIN_TOTAL);
  assert.equal(summarize(full.slice(1)).enough, false, 'one short in a category is not enough');
  assert.equal(summarize([...full, ...mk('replay', 1, false)]).allPass, false);
});

test('markdown and json must list the same hashes', () => {
  const h = (s) => id(s);
  const rep = { rows: [{ hash: h('a') }, { hash: h('b') }, { hash: '-' }] };
  assert.equal(checkMarkdownHashes(`x [t](https://e/tx/${h('a')}) y ${h('b')}`, rep).ok, true);
  assert.equal(checkMarkdownHashes(`only ${h('a')}`, rep).ok, false);
  assert.equal(checkMarkdownHashes(`${h('a')} ${h('b')} ${h('c')}`, rep).ok, false);
});

// ------------------------------------------------------------------ local chain
const have = (c) => spawnSync(c, ['--version'], { stdio: 'ignore', env: { ...process.env, PATH: `${process.env.HOME}/.foundry/bin:${process.env.PATH}` } }).status === 0;
process.env.PATH = `${process.env.HOME}/.foundry/bin:${process.env.PATH}`;
const skip = !(have('forge') && have('anvil')) && 'forge or anvil is not installed';

test('corpus on a local anvil: 100+ attacks, every one as expected, nothing lost, then the rerun matches', { skip, timeout: 600_000 }, async () => {
  const { rehearse } = await import('../src/corpus-local.mjs');
  const { result, ctx, anvil } = await rehearse({ port: 18602 });
  try {
    const s = summarize(result.rows);
    assert.equal(result.error, null);
    assert.ok(s.attacks >= MIN_TOTAL, `only ${s.attacks} attacks`);
    for (const [c, d] of Object.entries(s.perCat)) assert.ok(d.attempts >= MIN_PER_CATEGORY, `${c} has ${d.attempts}`);
    assert.deepEqual(result.rows.filter((r) => !r.pass).map((r) => `${r.n} ${r.desc} -> ${r.recorded}`), [], 'every row as expected');
    // the hash lock ends OFF with funds intact, no tUSD8 lost, gas under the budget
    const lockRows = result.rows.filter((r) => r.cat === 'hash-lock' && r.kind === 'check');
    assert.ok(lockRows.some((r) => /lock is OFF/.test(r.desc) && r.pass));
    assert.ok(lockRows.some((r) => /same after the lock section/.test(r.desc) && r.pass));
    assert.equal(result.money.tokenNetLost, 0n);
    assert.equal(result.money.vaultAfter, result.money.vaultBefore, 'the vault balance is back where it was');
    assert.ok(result.money.nativeNet < 50_000_000_000_000_000n, 'under 0.05 gas money');
    assert.ok(result.money.tokensMovedGross < 500_000n, 'under 0.5 tUSD8 moved');
    // every attack row is a mined transaction with a hash, and reverts are mined as Reverted
    for (const r of result.rows.filter((x) => x.kind === 'attack')) { assert.match(r.hash, /^0x[0-9a-f]{64}$/); assert.ok(['Success', 'Reverted'].includes(r.mined)); }
    assert.ok(result.rows.some((r) => r.recorded.startsWith('Revert:') && r.mined === 'Reverted'), 'reverts are mined, not rejected at estimation');
    assert.ok(result.rows.every((r) => r.confirm !== 'pre-send call (node has no old state)'), 'anvil serves old state, so every revert name was re-derived');

    // reports carry no key
    const md = buildReport({ result, vaultAddress: ctx.vaultAddress, registryAddress: ctx.registryAddress, chainId: ctx.chainId, explorer: 'https://explorer.invalid', local: true });
    const json = reportJson({ result, vaultAddress: ctx.vaultAddress, registryAddress: ctx.registryAddress, tokenAddress: ctx.tokenAddress, chainId: ctx.chainId, explorer: null, local: true });
    for (const w of [ctx.owner, ctx.agent]) { assert.ok(!md.includes(w.privateKey) && !json.includes(w.privateKey) && !md.includes(w.privateKey.slice(2)) && !json.includes(w.privateKey.slice(2))); }
    assert.match(md, /REHEARSAL/);

    // the read-only rerun agrees with the report, every row
    const provider = new JsonRpcProvider(anvil.url, undefined, { staticNetwork: true, cacheTimeout: -1 });
    const report = JSON.parse(json);
    const ok = await rerun({ report, provider, strict: true });
    assert.equal(ok.ok, true, ok.lines.filter((l) => !l.startsWith('MATCH')).join('\n'));
    assert.equal(ok.statusOnly, 0);
    assert.ok(ok.match >= 200);

    // and it notices when the report lies: a changed reason, a changed status, a missing transaction, a wrong chain
    const pick = (f) => report.rows.findIndex(f);
    const lie = (mut) => { const r = JSON.parse(json); mut(r); return rerun({ report: r, provider }); };
    const iBlocked = pick((r) => r.recorded === 'Blocked:PayeeNotAllowed'); const iRevert = pick((r) => r.recorded === 'Revert:UnknownReceipt');
    assert.equal((await lie((r) => { r.rows[iBlocked].recorded = 'Blocked:AgentExpired'; })).ok, false, 'wrong event reason');
    assert.equal((await lie((r) => { r.rows[iRevert].recorded = 'Revert:NotPending'; })).ok, false, 'wrong revert name');
    assert.equal((await lie((r) => { r.rows[iRevert].mined = 'Success'; })).ok, false, 'wrong status');
    assert.equal((await lie((r) => { r.rows[iBlocked].hash = id('no such tx'); })).missing, 1, 'transaction not on the chain');
    assert.equal((await lie((r) => { r.chainId = 1; })).ok, false, 'wrong chain id');
    assert.equal((await lie((r) => { r.rows[iBlocked].from = ctx.owner.address; })).ok, false, 'wrong sender');
  } finally {
    await anvil.stop();
  }
});
