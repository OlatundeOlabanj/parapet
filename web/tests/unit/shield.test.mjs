// Payee Shield (docs/INTERFACES.md 1.5): pure functions, tested with fixtures. No network.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const Core = require('../../js/core.js');

const ACME = '0x3333333333333333333333333333333333333333', PIXEL = '0x4444444444444444444444444444444444444444', ME = '0x2222222222222222222222222222222222222222';
const LOOK = '0x3333' + '8'.repeat(32) + '3333';       // same first 4 and last 4 digits as ACME, different middle
const ctx = (o = {}) => ({ registry: [{ address: ACME, name: 'Acme Data Ltd' }, { address: PIXEL, name: 'Pixel Fonts LLC' }], allowlist: [ACME, PIXEL, '0x5555555555555555555555555555555555555555'], history: [], owner: ME, ...o });

test('a registered address is safe and the sentence names who it belongs to', () => {
  const r = Core.shield(ACME, ctx());
  assert.deepEqual([r.verdict, r.flags], ['safe', ['registry_match']]);
  assert.equal(r.sentence, 'Acme Data Ltd is registered to this address. The name and the address agree.');
  assert.deepEqual(r.matched, { address: ACME, name: 'Acme Data Ltd', source: 'registry' });
  assert.equal(r.historyChecked, true);
  assert.equal(Core.shield(ACME.toUpperCase().replace('0X', '0x'), ctx()).verdict, 'safe', 'case does not matter');
});

test('a lookalike: same first 4 and last 4 digits, different middle: block', () => {
  const r = Core.shield(LOOK, ctx());
  assert.equal(r.verdict, 'block'); assert.deepEqual(r.flags, ['lookalike', 'unknown']);
  assert.equal(r.sentence, 'Do not pay this address. It starts and ends like Acme Data Ltd (' + ACME + ') but the middle is different. This is a common trick.');
  assert.deepEqual(r.lookalikeOf.map(k => k.address), [ACME]);
  const d = Core.digitDiff(ACME, LOOK); assert.equal(d.count, 32, 'exactly the 32 middle digits differ');
  assert.ok(d.a.slice(0, 4).every(x => !x.diff) && d.a.slice(-4).every(x => !x.diff) && d.b.slice(4, 36).every(x => x.diff));
});

test('lookalike needs the same ends: one digit different at either end is not a lookalike', () => {
  assert.equal(Core.sameEnds(ACME, '0x3334' + '3'.repeat(36)), false);
  assert.equal(Core.sameEnds(ACME, '0x' + '3'.repeat(36) + '3334'), false);
  assert.equal(Core.sameEnds(ACME, ACME), false, 'the address itself is not a lookalike of itself');
  assert.equal(Core.shield('0x3334' + '3'.repeat(36), ctx()).flags.includes('lookalike'), false);
  assert.equal(Core.sameEnds(ACME, '0x3333' + 'a'.repeat(32) + '3333'.toUpperCase()), true, 'hex case does not matter');
});

test('zero value poison: a zero value transfer from a lookalike to the owner is in the history', () => {
  const hist = [{ from: LOOK, to: ME, value: '0' }];
  const r = Core.shield(LOOK, ctx({ history: hist }));
  assert.equal(r.verdict, 'block'); assert.deepEqual(r.flags, ['lookalike', 'zero_value_poison', 'unknown']);
  assert.match(r.sentence, /^Do not pay this address\. It sent you a payment of zero tUSD8 from a lookalike of Acme Data Ltd/);
  for (const h of [{ from: LOOK, to: ME, value: '10' }, { from: LOOK, to: PIXEL, value: '0' }, { from: '0x' + '7'.repeat(40), to: ME, value: '0' }]) assert.equal(Core.shield(LOOK, ctx({ history: [h] })).flags.includes('zero_value_poison'), false, JSON.stringify(h));
  assert.equal(Core.shield('0x' + '7'.repeat(40), ctx({ history: [{ from: '0x' + '7'.repeat(40), to: ME, value: '0' }] })).flags.includes('zero_value_poison'), false, 'a zero value sender that is not a lookalike is not poison');
});

test('unknown and allowlist only are caution, with their own sentences', () => {
  const u = Core.shield('0x' + '7'.repeat(40), ctx());
  assert.deepEqual([u.verdict, u.flags], ['caution', ['unknown']]);
  assert.equal(u.sentence, 'This address is not in the registry and not on your approved list. Nothing says who owns it.');
  const a = Core.shield('0x5555555555555555555555555555555555555555', ctx());
  assert.deepEqual([a.verdict, a.flags], ['caution', []]);
  assert.equal(a.sentence, 'This address is on your approved list, but no registered name confirms who it belongs to.');
});

test('with no history the check says so and never claims the zero value trick is ruled out', () => {
  const r = Core.shield('0x' + '7'.repeat(40), ctx({ history: null }));
  assert.equal(r.historyChecked, false); assert.match(r.sentence, /Transfer history was not checked, so the zero value trick cannot be ruled out\.$/);
  assert.equal(Core.shield(ACME, ctx({ history: null })).verdict, 'safe');
  assert.match(Core.shield(ACME, ctx({ history: null })).sentence, /not checked/);
});

test('every verdict is one of three, every flag one of four, and every sentence is plain words', () => {
  const cases = [ACME, LOOK, '0x' + '7'.repeat(40), '0x5555555555555555555555555555555555555555'];
  for (const a of cases) for (const history of [null, [], [{ from: LOOK, to: ME, value: '0' }]]) {
    const r = Core.shield(a, ctx({ history }));
    assert.ok(['safe', 'caution', 'block'].includes(r.verdict));
    assert.ok(r.flags.every(f => ['lookalike', 'zero_value_poison', 'unknown', 'registry_match'].includes(f)));
    assert.ok(r.sentence.length > 30 && !/[\u2014\u2013]|\s--\s/.test(r.sentence));
    assert.equal(r.verdict === 'block', r.flags.includes('lookalike') || r.flags.includes('zero_value_poison'), 'block exactly when lookalike or poison');
  }
});
