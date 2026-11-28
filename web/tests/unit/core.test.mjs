// Core helpers against the frozen vectors in docs/test-vectors.json, and against ethers.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { keccak256, toUtf8Bytes, AbiCoder, randomBytes, getAddress } from 'ethers';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const Core = require('../../js/core.js');
const V = JSON.parse(fs.readFileSync(path.resolve(here, '../../../docs/test-vectors.json'), 'utf8'));

test('keccak256 matches known answers and ethers on 300 random inputs', () => {
  assert.equal(Core.keccak256Utf8(''), '0xc5d2460186f7233c927e7db2dcc703c0e500b653ca82273b7bfad8045d85a470');
  assert.equal(Core.keccak256Utf8('abc'), '0x4e03657aea45a94fc7d47ba826c8d667c0d1e6e33a64a036ec44f58fa12d6c45');
  for (let n = 0; n < 300; n++) {
    const b = randomBytes(n % 5 === 0 ? 136 : n); // includes the exact rate size and many lengths
    assert.equal(Core.keccak256Bytes(b), keccak256(b), 'length ' + b.length);
  }
});

test('all five name vectors reproduce exactly', () => {
  for (const v of V.nameNormalisation.vectors) {
    assert.equal(Core.normalizeName(v.input), v.normalised, v.note);
    assert.equal(Core.nameHash(v.input), v.nameHash, v.note);
    assert.equal(Core.nameHash(v.input), keccak256(toUtf8Bytes(v.normalised)));
  }
  assert.equal(V.nameNormalisation.vectors.length, 5);
});

test('idempotency key, receiptId and reasonHash reproduce the vectors', () => {
  const k = V.idempotencyKey, r = V.receiptId, h = V.reasonHash;
  assert.equal(Core.idempotencyKey(k.runId, k.stepName), k.key);
  assert.equal(Core.receiptId(r.chainId, r.vault, r.owner, r.idempotencyKey), r.receiptId);
  assert.equal(Core.reasonHash(h.reason), h.reasonHash);
  const enc = AbiCoder.defaultAbiCoder().encode(['uint256', 'address', 'address', 'bytes32'], [r.chainId, r.vault, r.owner, r.idempotencyKey]);
  assert.equal(keccak256(enc), r.receiptId);
});

test('amounts: vectors, formatting and parsing', () => {
  for (const a of V.amounts.examples) {
    assert.equal(Core.parseAmount(a.human.split(' ')[0]), a.baseUnits);
    assert.equal(Core.formatAmount(a.baseUnits) + ' tUSD8', a.human.includes('.') ? a.human : a.human.replace(/^(\d+)/, '$1.00'));
  }
  assert.equal(Core.formatAmount('12000000'), '12.00');
  assert.equal(Core.formatAmount('250000'), '0.25');
  assert.equal(Core.formatAmount('1'), '0.000001');
  assert.equal(Core.formatAmount('1234567890000'), '1,234,567.89');
  assert.equal(Core.parseAmount('12.5'), '12500000');
  assert.equal(Core.parseAmount('0.000001'), '1');
  for (const bad of ['', 'abc', '-1', '1.1234567', '1e6', '1..2', '340282366920938463463374607431768211456']) assert.equal(Core.parseAmount(bad), null, bad);
});

test('rules validation follows the contract rules exactly', () => {
  const now = 1795000000, ok = { dailyBudget: '50000000', perPaymentCap: '20000000', approvalThreshold: '10000000', expiry: String(now + 3600) };
  assert.deepEqual(Core.validateRules(ok, now), []);
  const bad = (patch) => Core.validateRules({ ...ok, ...patch }, now).map(e => e.field + ':' + e.message);
  assert.equal(bad({ expiry: String(now) }).length, 1, 'expiry equal to now is invalid (needs expiry > now)');
  assert.equal(bad({ expiry: String(now - 5) }).length, 1);
  assert.equal(Core.validateRules({ ...ok, expiry: String(now + 1) }, now).length, 0);
  assert.equal(bad({ perPaymentCap: '0', approvalThreshold: '0' }).length, 1, 'cap must be above 0');
  assert.equal(bad({ perPaymentCap: '50000001' }).length, 1, 'cap above daily budget');
  assert.equal(Core.validateRules({ ...ok, perPaymentCap: '50000000', approvalThreshold: '50000000' }, now).length, 0, 'cap equal to daily is valid');
  assert.equal(bad({ approvalThreshold: '20000001' }).length, 1, 'threshold above cap');
  assert.equal(Core.validateRules({ ...ok, approvalThreshold: '20000000' }, now).length, 0, 'threshold equal to cap is valid');
  assert.equal(Core.validateRules({ ...ok, approvalThreshold: '0' }, now).length, 0, 'threshold 0 means every payment waits and is valid');
  assert.equal(bad({ approvalThreshold: Core.UINT128_MAX }).length, 1, 'uint128 max threshold needs cap uint128 max too, so it is above the cap here');
  const noWait = { dailyBudget: Core.UINT128_MAX, perPaymentCap: Core.UINT128_MAX, approvalThreshold: Core.UINT128_MAX, expiry: String(now + 5) };
  assert.deepEqual(Core.validateRules(noWait, now), [], 'nothing waits is valid when the cap allows it');
  assert.equal(Core.validateRules({ ...ok, dailyBudget: 'x' }, now)[0].field, 'all');
  assert.equal(Core.validateRules({ ...ok, dailyBudget: (BigInt(Core.UINT128_MAX) + 1n).toString() }, now).length > 0, true, 'above uint128');
});

test('lookalikes, close names and character diffs', () => {
  const V5 = V.nameNormalisation.vectors;
  assert.equal(Core.hasMixedScripts(V5[4].input), true, 'Cyrillic A in a Latin name');
  assert.equal(Core.hasMixedScripts(V5[0].input), false);
  assert.equal(Core.hasMixedScripts(V5[2].input), false, 'fullwidth A is Latin and folds by NFKC');
  assert.equal(Core.isCloseName('Acme Data Limited', 'Acme Data Ltd'), true);
  assert.equal(Core.isCloseName('Acme Dota Ltd', 'Acme Data Ltd'), true, 'edit distance 1');
  assert.equal(Core.isCloseName('Zenith Mining', 'Acme Data Ltd'), false);
  assert.equal(Core.isCloseName('Ltd', 'Limited'), false, 'only suffix words left is not a match');
  const d = Core.diffMarks('Acme Data Ltd', V5[4].input);
  assert.deepEqual(d.a.filter(x => x.diff).map(x => x.ch), ['A']);
  assert.deepEqual(d.b.filter(x => x.diff).map(x => x.ch), ['\u0410']);
  assert.deepEqual(Core.codepoints('\u0410c'), ['U+0410', 'U+0063']);
});

test('the ten plain messages match INTERFACES.md section 9 word for word', () => {
  const md = fs.readFileSync(path.resolve(here, '../../../docs/INTERFACES.md'), 'utf8');
  const sec = md.slice(md.indexOf('## 9. Plain language messages'), md.indexOf('## 10.'));
  const rows = [...sec.matchAll(/^\| (\w+) \| (.+) \|$/gm)].filter(m => m[1] !== 'Block');
  assert.equal(rows.length, 10);
  for (const [, reason, msg] of rows) assert.equal(Core.MESSAGES[reason], msg, reason);
  assert.equal(Object.keys(Core.MESSAGES).length, 10);
});

test('display helpers', () => {
  assert.equal(Core.formatTime(1795000000), '18 Nov 2026, 11:06 UTC');
  assert.equal(Core.formatTime(0), '1 Jan 1970, 00:00 UTC');
  assert.equal(Core.explorerTx('https://explorer-test.qday.info/', '0xab'), 'https://explorer-test.qday.info/tx/0xab');
  assert.equal(Core.utcDay(86399), 0); assert.equal(Core.utcDay(86400), 1);
});

test('EIP-55 checksum matches ethers', () => {
  for (let i = 0; i < 50; i++) {
    const raw = Buffer.from(randomBytes(20)).toString('hex');
    assert.equal(Core.toChecksum('0x' + raw), getAddress('0x' + raw));
  }
  assert.equal(Core.toChecksum('0x456569838f1d43009a91eba4263147afd7233483'), '0x456569838f1d43009A91ebA4263147Afd7233483');
});

test('log reads are paged in chunks of at most 1,000 blocks, with no gap and no overlap', async () => {
  const run = async (from, to, chunk) => { const calls = []; const logs = await Core.pagedLogs(async f => { calls.push([f.fromBlock, f.toBlock]); return [{ b: f.fromBlock }]; }, { address: '0x1' }, { fromBlock: from, toBlock: to, chunk }); return { calls, logs }; };
  let r = await run(1, 1000); assert.deepEqual(r.calls, [[1, 1000]], 'exactly 1,000 blocks is one call');
  r = await run(1, 1001); assert.deepEqual(r.calls, [[1, 1000], [1001, 1001]], '1,001 blocks is two calls');
  r = await run(5, 5); assert.deepEqual(r.calls, [[5, 5]], 'a single block');
  r = await run(10, 9); assert.deepEqual(r.calls, [], 'an empty range makes no call');
  r = await run(0, 4999, 5000); assert.equal(r.calls.length, 5, 'a bigger chunk is clamped to 1,000');
  r = await run(100, 3500, 700);
  assert.ok(r.calls.every(([a, b]) => b - a + 1 <= 700));
  assert.equal(r.calls[0][0], 100); assert.equal(r.calls.at(-1)[1], 3500);
  for (let i = 1; i < r.calls.length; i++) assert.equal(r.calls[i][0], r.calls[i - 1][1] + 1, 'contiguous');
  assert.equal(r.logs.length, r.calls.length, 'logs from every page are returned in order');
  assert.equal(Core.MAX_LOG_RANGE, 1000);
  await assert.rejects(Core.pagedLogs(async () => { throw new Error('rpc down'); }, {}, { fromBlock: 1, toBlock: 3 }), /rpc down/, 'an RPC error is not swallowed');
  const filterKept = []; await Core.pagedLogs(async f => { filterKept.push(f.address + f.topics[0]); return []; }, { address: '0xA', topics: ['0xT'] }, { fromBlock: 1, toBlock: 2500 });
  assert.deepEqual(filterKept, ['0xA0xT', '0xA0xT', '0xA0xT'], 'the filter is passed on every page');
});

test('the 24 hour approval window, the time left wording and the three plain error sentences', () => {
  assert.equal(Core.APPROVAL_WINDOW, 86400);
  assert.deepEqual([Core.formatLeft(85000), Core.formatLeft(3600 + 60), Core.formatLeft(125), Core.formatLeft(30), Core.formatLeft(-5)], ['23 h 36 min', '1 h 01 min', '2 min', 'less than a minute', 'less than a minute']);
  assert.deepEqual(Object.keys(Core.ERROR_MESSAGES).sort(), ['AnchorReused', 'ApprovalExpired', 'BadHashCode', 'BadHashProof', 'BadSignature', 'HashLockRequired', 'InvalidHashLock', 'LastCodeReserved', 'NoActiveHashLock', 'SignatureExpired']);
  for (const [k, v] of Object.entries(Core.ERROR_MESSAGES)) assert.ok(v.endsWith('.') && v.length > 40 && !/revert|0x|selector|ecrecover|EIP/i.test(v), k);
  assert.equal(Core.errorMessage('ApprovalExpired'), 'The 24 hour window to approve this payment has passed. It can no longer be approved. You can reject it.');
  assert.equal(Core.errorMessage('NoSuchThing'), null);
  assert.equal(Object.keys(Core.MESSAGES).length, 10, 'the ten block reason messages are unchanged');
});
