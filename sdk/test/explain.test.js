import { test } from 'node:test';
import assert from 'node:assert/strict';
import { explainBlock, BLOCK_MESSAGES, BLOCK_REASON } from 'parapet-sdk';

test('there are exactly ten plain messages, one per block reason, none empty', () => {
  const reasons = BLOCK_REASON.filter((r) => r !== 'None');
  assert.equal(reasons.length, 10);
  assert.deepEqual(Object.keys(BLOCK_MESSAGES).sort(), [...reasons].sort());
  for (const r of reasons) {
    const m = explainBlock(r);
    assert.ok(m.length > 10 && m.endsWith('.'), r);
    assert.ok(!/0x|revert|uint|bytes32/i.test(m), `${r} message has no jargon: ${m}`);
  }
});
test('the messages are the ones in INTERFACES.md section 9', () => {
  assert.equal(explainBlock('AgentRevoked'), 'You turned this agent off. It can no longer spend.');
  assert.equal(explainBlock('PayeeNotAllowed'), 'This payee is not on the approved list.');
  assert.equal(explainBlock('PayeeNameMismatch'), 'The name on the invoice does not belong to this address.');
  assert.equal(explainBlock('DuplicateKey'), 'This payment was already made. It was not sent twice.');
  assert.equal(explainBlock('InsufficientBalance'), 'The vault does not hold enough tUSD8.');
});
test('accepts a name, an index or an object, and never throws on something unknown', () => {
  assert.equal(explainBlock(5), explainBlock('PayeeNotAllowed'));
  assert.equal(explainBlock({ blockReason: 'AmountZero' }), 'The payment amount was zero.');
  assert.equal(explainBlock('None'), 'The payment was not blocked.');
  assert.match(explainBlock('SomethingNew'), /does not know/);
  assert.match(explainBlock(undefined), /does not know/);
  assert.match(explainBlock(99), /does not know/);
});
