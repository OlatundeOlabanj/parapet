// INTERFACES 1.25: the audit CSV and the "name moved" helper, pure functions.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { receiptsToCsv, csvCell, RECEIPT_CSV_HEADER, recentlyMovedFrom } from '../src/index.js';

const A = '0x3333333333333333333333333333333333333333';
const B = '0x4444444444444444444444444444444444444444';

test('the header is exactly the documented one', () => {
  assert.equal(RECEIPT_CSV_HEADER, 'time_utc,status,amount_tusd8,payee_name,payee_address,reason_code,plain_reason,tx_hash,explorer_url');
  assert.equal(receiptsToCsv([]), `${RECEIPT_CSV_HEADER}\n`);
});

test('one row per receipt, with an executed and a blocked example', () => {
  const csv = receiptsToCsv([
    { createdAt: 1_795_000_000, status: 'Executed', amount: '250000', payeeName: 'Acme Data Ltd', payee: A, txHash: `0x${'ab'.repeat(32)}` },
    { createdAt: 1_795_000_060, status: 'Blocked', amount: '2000000', payeeName: '', payee: B, blockReason: 'PayeeNotAllowed', reason: 'This payee is not on the allowlist, so the vault refused.', txHash: `0x${'cd'.repeat(32)}` },
  ], { explorer: 'https://explorer-test.qday.info/' });
  const lines = csv.trimEnd().split('\n');
  assert.equal(lines.length, 3);
  assert.equal(lines[1], `2026-11-18T11:06:40Z,Executed,0.25,Acme Data Ltd,${A},,,0x${'ab'.repeat(32)},https://explorer-test.qday.info/tx/0x${'ab'.repeat(32)}`);
  assert.match(lines[2], /,Blocked,2\.00,,0x4444.*,PayeeNotAllowed,"This payee is not on the allowlist, so the vault refused\."/);
});

test('values starting with = + - or @ get a leading single quote, then normal CSV quoting', () => {
  for (const bad of ['=SUM(A1)', '+1', '-1', '@x', '=HYPERLINK("http://evil","x")']) assert.ok(csvCell(bad).replace(/^"/, '').startsWith("'"), bad);
  assert.equal(csvCell('=1+1'), "'=1+1");
  assert.equal(csvCell('Acme, Ltd'), '"Acme, Ltd"');
  assert.equal(csvCell('say "hi"'), '"say ""hi"""');
  assert.equal(csvCell('safe'), 'safe');
  assert.equal(csvCell(null), '');
  const csv = receiptsToCsv([{ createdAt: 1_795_000_000, status: 'Blocked', amount: '1', payeeName: '=cmd|\' /C calc\'!A0', payee: A, reason: '@SUM(1)', blockReason: 'X' }]);
  const row = csv.split('\n')[1];
  assert.ok(row.includes(",'=cmd|"), 'payee name guarded');
  assert.ok(row.includes(",'@SUM(1)"), 'plain reason guarded');
  assert.ok(!/(^|,)[=+\-@]/.test(row.replace(/^[^,]*,/, '').replace(/"[^"]*"/g, '')), 'no cell starts with a formula character');
});

test('recentlyMovedFrom: inside and outside the window, rounding, and no transfers', () => {
  const now = 1_795_100_000;
  const t = [{ from: A, to: B, timestamp: now - 3 * 3600 - 120 }];
  const r = recentlyMovedFrom({ transfers: t, nowSeconds: now });
  assert.deepEqual(r, { movedAt: new Date((now - 3 * 3600 - 120) * 1000).toISOString().replace('.000Z', 'Z'), hoursAgo: 3, previousPayee: A });
  assert.equal(recentlyMovedFrom({ transfers: t, nowSeconds: now + 100 * 3600 }), undefined);
  assert.ok(recentlyMovedFrom({ transfers: t, nowSeconds: now + 100 * 3600, windowHours: 200 }));
  assert.equal(recentlyMovedFrom({ transfers: [], nowSeconds: now }), undefined);
  assert.equal(recentlyMovedFrom({ transfers: [{ from: A, to: B, timestamp: now + 50 }], nowSeconds: now }).hoursAgo, 0, 'clock skew never goes negative');
  // the latest transfer wins and previousPayee is the address it came from
  const two = [{ from: A, to: B, timestamp: now - 7200 }, { from: B, to: A, timestamp: now - 1800 }];
  assert.equal(recentlyMovedFrom({ transfers: two, nowSeconds: now }).previousPayee, B);
});
