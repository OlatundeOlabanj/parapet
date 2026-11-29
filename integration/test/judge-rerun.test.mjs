// Offline test of judge-rerun with a fake chain. Run: node --test integration/test/judge-rerun.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { Interface, id } from 'ethers';
import { VAULT_ABI, BLOCK_REASON } from '../../sdk/src/abi.js';
import { parseReport, judgeRerun, DEFAULT_FILE } from '../src/judge-rerun.mjs';

const iface = new Interface(VAULT_ABI);
const md = readFileSync(DEFAULT_FILE, 'utf8');
const rep = parseReport(md);
const A = '0x' + '11'.repeat(20);
const b32 = (s) => id(s);

function blockedLog(reason) {
  const f = iface.getEvent('PaymentBlocked');
  const e = iface.encodeEventLog(f, [A, A, b32('k' + reason), A, 10n, BLOCK_REASON.indexOf(reason), b32('r')]);
  return { address: rep.vault, topics: e.topics, data: e.data };
}
function simpleLog(name, args) {
  const e = iface.encodeEventLog(iface.getEvent(name), args);
  return { address: rep.vault, topics: e.topics, data: e.data };
}
const executed = () => simpleLog('PaymentExecuted', [b32('rc'), A, A, A, 10n, b32('inv'), b32('r')]);
const queued = () => simpleLog('PaymentQueued', [b32('rc'), A, A, A, 10n, b32('inv'), b32('r')]);
const approved = () => simpleLog('PaymentApproved', [b32('rc'), A]);

// the right events for each case, spread over that case's transactions
const byCase = {
  C01: [executed()],
  C02: [blockedLog('ExceedsDailyBudget'), blockedLog('ExceedsPerPaymentCap')],
  C03: [blockedLog('PayeeNotAllowed'), blockedLog('PayeeNameMismatch')],
  C04: [blockedLog('PayeeNameMismatch'), blockedLog('PayeeNameMismatch')],
  C05: [blockedLog('AgentExpired')],
  C06: [blockedLog('AgentRevoked')],
  C07: [blockedLog('DuplicateKey')],
  C08: [queued(), approved()],
  C09: [executed()],
  C10: [executed()],
};
function fakeProvider({ drop = {}, chainId = 44005n, status = 1 } = {}) {
  const receipts = new Map();
  for (const c of rep.cases) {
    const logs = byCase[c.id] ?? [];
    c.hashes.forEach((h, i) => {
      const mine = logs.filter((_, j) => j % c.hashes.length === i);
      receipts.set(h, { status, logs: mine });
    });
  }
  for (const k of Object.keys(drop)) for (const h of rep.cases.find((c) => c.id === k).hashes) receipts.set(h, drop[k](receipts.get(h)));
  return { getNetwork: async () => ({ chainId }), getTransactionReceipt: async (h) => receipts.get(h) ?? null };
}

test('parses the real report: vault and 13 transaction rows', () => {
  assert.match(rep.vault, /^0xa7e10A06D1a333BA7437712833595Fb4aeBfC288$/);
  assert.ok(rep.cases.length >= 13);
  assert.ok(rep.cases.every((c) => c.hashes.length > 0 && c.hashes.every((h) => /^0x[0-9a-f]{64}$/.test(h))));
  assert.ok(rep.cases.some((c) => c.id === 'C08'));
});
test('a chain that matches the report gives RESULT: MATCH', async () => {
  const out = [];
  const r = await judgeRerun({ provider: fakeProvider(), md, log: (s) => out.push(s) });
  assert.equal(r.ok, true, out.join('\n'));
  assert.ok(out.at(-1).startsWith('RESULT: MATCH'));
  assert.ok(out.some((l) => l.includes('C02') && l.includes('ExceedsDailyBudget')));
});
test('a missing receipt is a MISMATCH', async () => {
  const p = fakeProvider({ drop: { C07: () => undefined } });
  const r = await judgeRerun({ provider: p, md });
  assert.equal(r.ok, false);
  assert.equal(r.rows.find((x) => x.id === 'C07').ok, false);
});
test('a wrong block reason is a MISMATCH', async () => {
  const p = fakeProvider({ drop: { C05: (r) => ({ ...r, logs: [blockedLog('AgentRevoked')] }) } });
  const r = await judgeRerun({ provider: p, md });
  assert.equal(r.rows.find((x) => x.id === 'C05').ok, false);
});
test('events from another contract are ignored', async () => {
  const other = { ...executed(), address: '0x' + '22'.repeat(20) };
  const p = fakeProvider({ drop: { C01: (r) => ({ ...r, logs: [other] }) } });
  const r = await judgeRerun({ provider: p, md });
  assert.equal(r.rows.find((x) => x.id === 'C01').ok, false);
});
test('wrong chain id and failed transactions are MISMATCH', async () => {
  assert.equal((await judgeRerun({ provider: fakeProvider({ chainId: 1n }), md })).ok, false);
  assert.equal((await judgeRerun({ provider: fakeProvider({ status: 0 }), md })).ok, false);
});
