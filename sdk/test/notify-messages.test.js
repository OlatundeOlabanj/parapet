import { test } from 'node:test';
import assert from 'node:assert/strict';
import { notificationText, NOTIFICATION_KINDS, explainBlock, BLOCK_REASON } from 'parapet-sdk';

const PAYEE = '0x3f9a2c7e51b8d04a6f1c93de7a24b8c05e1f77d2';
const HASH = `0x${'ab'.repeat(32)}`;
const samples = {
  approval_needed: { amount: '250000', payeeName: 'Acme Data Ltd', payee: PAYEE },
  payment_blocked: { items: [{ amount: '250000', payeeName: 'Acme Data Ltd', payee: PAYEE, reason: 'PayeeNotAllowed' }] },
  key_expiring: { hoursLeft: 23, agent: PAYEE },
  vault_low: { balance: '400000', dailyBudget: '3000000' },
  tx_failed: { amount: '250000', payeeName: 'Acme Data Ltd', payee: PAYEE, error: 'The agent key has no tQDAY to pay for gas. Nothing was sent.' },
  test: {},
};

test('the five events and the test message each give a title and a plain body for the right screen', () => {
  assert.deepEqual([...NOTIFICATION_KINDS], ['approval_needed', 'payment_blocked', 'key_expiring', 'vault_low', 'tx_failed', 'test']);
  const screens = { approval_needed: 'queue', payment_blocked: 'activity', key_expiring: 'agents', vault_low: 'vault', tx_failed: 'activity', test: 'notifications' };
  for (const k of NOTIFICATION_KINDS) {
    const m = notificationText(k, samples[k]);
    assert.ok(m.title.length > 3 && m.title.length < 40, `${k} title: ${m.title}`);
    assert.ok(m.body.length > 20 && m.body.endsWith('.'), `${k} body: ${m.body}`);
    assert.equal(m.screen, screens[k], k);
    assert.deepEqual(Object.keys(m).sort(), ['body', 'screen', 'title']);
  }
});

test('no hash and no full address anywhere, and no jargon, in any title or body', () => {
  for (const k of NOTIFICATION_KINDS) {
    const m = notificationText(k, { ...samples[k], payee: PAYEE, agent: PAYEE });
    for (const text of [m.title, m.body]) {
      assert.ok(!/0x[0-9a-fA-F]{40}/.test(text), `${k}: full address in "${text}"`);
      assert.ok(!/0x[0-9a-fA-F]{8,}/.test(text), `${k}: hash in "${text}"`);
      assert.ok(!/revert|calldata|bytes32|selector|nonce|gas limit/i.test(text), `${k}: jargon in "${text}"`);
    }
    assert.ok(!/0x/.test(m.title), `${k}: no 0x in a title`);
  }
});

test('amount and payee name are in the words: 0.25 tUSD8 to Acme Data Ltd', () => {
  const m = notificationText('approval_needed', samples.approval_needed);
  assert.equal(m.body, 'Your agent wants to pay 0.25 tUSD8 to Acme Data Ltd. It waits for your approval.');
  assert.match(notificationText('vault_low', samples.vault_low).body, /holds 0\.4 tUSD8, less than the agent's daily budget of 3\.0 tUSD8/);
  assert.match(notificationText('key_expiring', samples.key_expiring).body, /ending 77d2 stops working in about 23 hours/);
});

test('an unregistered payee is described by the last four digits only, never the whole address', () => {
  const m = notificationText('approval_needed', { amount: '1000000', payee: PAYEE });
  assert.match(m.body, /an unregistered address ending 77d2/);
  assert.ok(!m.body.includes(PAYEE.slice(2, 12)));
  assert.match(notificationText('approval_needed', { amount: '1' }).body, /an unregistered address\./);
});

test('block reasons come from explainBlock, so the words match everywhere else in the app', () => {
  for (const reason of BLOCK_REASON.filter((r) => r !== 'None')) {
    const m = notificationText('payment_blocked', { items: [{ amount: '250000', payeeName: 'Acme', reason }] });
    assert.ok(m.body.includes(explainBlock(reason)), reason);
  }
});

test('grouped blocks give one message with the count and the latest payment', () => {
  const items = [
    { amount: '100000', payeeName: 'Acme', reason: 'PayeeNotAllowed' },
    { amount: '200000', payeeName: 'Globex', reason: 'ExceedsDailyBudget' },
    { amount: '300000', payeeName: 'Initech', reason: 'AgentExpired' },
  ];
  const m = notificationText('payment_blocked', { items });
  assert.equal(m.title, '3 payments blocked');
  assert.match(m.body, /3 payments were blocked/);
  assert.match(m.body, /latest was 0\.3 tUSD8 to Initech/);
  assert.ok(m.body.includes(explainBlock('AgentExpired')));
  assert.throws(() => notificationText('payment_blocked', { items: [] }), TypeError);
});

test('one hour reads as "about 1 hour", and bad input is a TypeError, not a message with NaN in it', () => {
  assert.match(notificationText('key_expiring', { hoursLeft: 1, agent: PAYEE }).body, /in about 1 hour\./);
  assert.throws(() => notificationText('approval_needed', { amount: 'abc' }), TypeError);
  assert.throws(() => notificationText('nope', {}), /unknown notification kind/);
});

test('the HASH constant above is not used by any message', () => {
  for (const k of NOTIFICATION_KINDS) assert.ok(!JSON.stringify(notificationText(k, { ...samples[k], txHash: HASH, receiptId: HASH })).includes('abab'));
});
