import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getAddress } from 'ethers';
import { shieldCheck, explainShield, isLookalike, diffDigits, SHIELD_MESSAGES, nameHash, ParapetError } from 'parapet-sdk';
import { lookalikeAddress, transferLog, TRANSFER_TOPIC } from 'parapet-sdk/mock';

// A real looking poison pair. Same first four (3F9a) and last four (77d2) digits, different middle.
const USUAL = getAddress('0x3f9a2c7e51b8d04a6f1c93de7a24b8c05e1f77d2'); // the supplier the owner always pays
const POISON = getAddress('0x3f9a7a10c4de9b3856f0b2a9c61e47df80a377d2'); // the imitation that appears in the history
const STRANGER = getAddress('0x91c4e0b7d2a35f68c1e9047ab3d5f2860c4e19ab');
const OWNER = getAddress('0x2222222222222222222222222222222222222222');
const OTHER_REGISTERED = getAddress('0x5b6d0f3a9c1e84727d3a6f05e9b1c48d2a7f0e51');
const registry = [{ address: USUAL, displayName: 'Acme Data Ltd', nameHash: nameHash('Acme Data Ltd') }, { address: OTHER_REGISTERED, displayName: 'Globex Corp' }];
const zeroTransfer = { from: POISON, to: OWNER, amount: '0', blockNumber: 9001, txHash: `0x${'ab'.repeat(32)}` };
const realTransfer = { from: OWNER, to: USUAL, amount: '250000', blockNumber: 8000, txHash: `0x${'cd'.repeat(32)}` };
const ctx = (o = {}) => ({ owner: OWNER, registry, allowlist: [USUAL], known: [{ address: USUAL, label: 'Acme Data Ltd' }], history: [realTransfer], ...o });

test('fixture: the registered address with the right name is safe', () => {
  const r = shieldCheck(USUAL, ctx({ name: 'Acme Data Ltd' }));
  assert.equal(r.verdict, 'safe');
  assert.deepEqual(r.flags, ['registry_match']);
  assert.equal(r.messageKey, 'registry_match');
  assert.equal(r.sentence, SHIELD_MESSAGES.registry_match);
  assert.deepEqual(r.matched, { source: 'registry', label: 'Acme Data Ltd' });
  assert.deepEqual(r.lookalikeOf, []);
  assert.equal(r.poison, null);
  assert.deepEqual(r.coverage, { registry: true, allowlist: true, history: true });
});

test('fixture: the poison pair. The imitation is blocked, with the digits that differ marked', () => {
  assert.equal(isLookalike(USUAL, POISON), true);
  const r = shieldCheck(POISON, ctx({ history: [realTransfer, zeroTransfer] }));
  assert.equal(r.verdict, 'block');
  assert.deepEqual(r.flags, ['lookalike', 'zero_value_poison', 'unknown']);
  assert.equal(r.messageKey, 'poison');
  assert.match(r.sentence, /poisoning/);
  assert.equal(r.lookalikeOf.length, 1);
  assert.equal(r.lookalikeOf[0].address, USUAL);
  assert.equal(r.lookalikeOf[0].label, 'Acme Data Ltd');
  const d = r.lookalikeOf[0].differingDigits;
  assert.ok(d.length > 20 && d.every((i) => i >= 4 && i < 36), 'only middle digits differ');
  assert.deepEqual(d, diffDigits(POISON, USUAL));
  assert.deepEqual(r.poison, { count: 1, lastBlock: 9001, txHash: `0x${'ab'.repeat(32)}` });
});

test('fixture: a look-alike with NO zero value transfer is still blocked, as a look-alike', () => {
  const r = shieldCheck(POISON, ctx());
  assert.equal(r.verdict, 'block');
  assert.equal(r.messageKey, 'lookalike');
  assert.deepEqual(r.flags, ['lookalike', 'unknown']);
  assert.match(r.sentence, /first four and last four digits match/);
});

test('fixture: a zero value transfer from an address that does not imitate anything is a caution', () => {
  const spam = getAddress('0x77aa0b1c2d3e4f5061728394a5b6c7d8e9f0a1b2');
  const r = shieldCheck(spam, ctx({ history: [{ ...zeroTransfer, from: spam }] }));
  assert.equal(r.verdict, 'caution');
  assert.equal(r.messageKey, 'zero_value_seen');
  assert.deepEqual(r.flags, ['zero_value_poison', 'unknown']);
});

test('fixture: an unknown address is a caution with the plain "ask them" sentence', () => {
  const r = shieldCheck(STRANGER, ctx());
  assert.equal(r.verdict, 'caution');
  assert.deepEqual(r.flags, ['unknown']);
  assert.equal(r.messageKey, 'unknown');
  assert.match(r.sentence, /Ask the person you are paying/);
  assert.equal(r.matched, null);
});

test('the real supplier is still safe even though its imitation sits in the history, and the owner is warned in a note', () => {
  const r = shieldCheck(USUAL, ctx({ history: [realTransfer, zeroTransfer], name: 'Acme Data Ltd' }));
  assert.equal(r.verdict, 'safe');
  assert.ok(r.notes.some((n) => n.includes(POISON) && /Do not copy addresses from your history/.test(n)));
});

test('the name matters: a registered address under the wrong name is blocked, and so is a name that belongs to another address', () => {
  const wrongName = shieldCheck(USUAL, ctx({ name: 'Globex Corp' }));
  assert.equal(wrongName.verdict, 'block');
  assert.equal(wrongName.messageKey, 'name_mismatch');
  assert.ok(wrongName.flags.includes('name_mismatch'));
  assert.ok(!wrongName.flags.includes('registry_match'));
  const stolenName = shieldCheck(STRANGER, ctx({ name: 'Acme Data Ltd' }));
  assert.equal(stolenName.verdict, 'block');
  assert.equal(stolenName.messageKey, 'name_mismatch');
  assert.ok(stolenName.notes.some((n) => n.includes(USUAL)), 'says whose name it really is');
});

test('a name nobody registered does not hurt a registered address that is not asked about by name', () => {
  assert.equal(shieldCheck(USUAL, ctx()).verdict, 'safe', 'no name given');
  assert.equal(shieldCheck(USUAL, ctx({ name: '   ' })).verdict, 'safe', 'blank name is ignored');
});

test('allowlisted but not registered: safe with a note that the vault would still block it', () => {
  const r = shieldCheck(STRANGER, ctx({ allowlist: [STRANGER], registry }));
  assert.equal(r.verdict, 'safe');
  assert.equal(r.messageKey, 'allowlisted');
  assert.ok(r.notes.some((n) => /vault would still block/.test(n)));
  assert.deepEqual(r.flags, []);
});

test('a registered address that resembles another known address is a caution, not a block', () => {
  const twin = getAddress(lookalikeAddress(USUAL, 3));
  const r = shieldCheck(twin, { owner: OWNER, registry: [...registry, { address: twin, displayName: 'Twin Co' }], allowlist: [], history: [] });
  assert.equal(r.verdict, 'caution');
  assert.equal(r.messageKey, 'registered_but_lookalike');
  assert.deepEqual(r.flags, ['registry_match', 'lookalike']);
});

test('the zero address is blocked', () => {
  const r = shieldCheck('0x0000000000000000000000000000000000000000', ctx());
  assert.equal(r.verdict, 'block');
  assert.deepEqual(r.flags, ['zero_address']);
  assert.match(r.sentence, /lost for good/);
});

test('with nothing to check against, it says so instead of calling an address safe', () => {
  const r = shieldCheck(STRANGER);
  assert.equal(r.verdict, 'caution');
  assert.equal(r.messageKey, 'no_context');
  assert.deepEqual(r.coverage, { registry: false, allowlist: false, history: false });
  assert.ok(r.notes.some((n) => /history could not be read/.test(n)));
});

test('when only the history is missing, a registry match stays safe but the note says zero value tricks were not checked', () => {
  const r = shieldCheck(USUAL, { owner: OWNER, registry, allowlist: [] });
  assert.equal(r.verdict, 'safe');
  assert.deepEqual(r.coverage, { registry: true, allowlist: true, history: false });
  assert.ok(r.notes.some((n) => /zero value tricks were not checked/.test(n)));
});

test('only the first four and last four digits count: three matching ends are not enough, nor is a match of one end', () => {
  const base = '0x3f9a2c7e51b8d04a6f1c93de7a24b8c05e1f77d2';
  assert.equal(isLookalike(base, '0x3f9b2c7e51b8d04a6f1c93de7a24b8c05e1f77d2'), false, 'fourth digit differs');
  assert.equal(isLookalike(base, '0x3f9a2c7e51b8d04a6f1c93de7a24b8c05e1f77d3'), false, 'last digit differs');
  assert.equal(isLookalike(base, '0x3f9a000000000000000000000000000000000000'), false, 'only the start matches');
  assert.equal(isLookalike(base, '0x3f9a0000000000000000000000000000000077d2'), true);
  assert.equal(isLookalike(base, base), false, 'the same address is not a look-alike of itself');
  assert.equal(isLookalike(base.toUpperCase().replace('0X', '0x'), '0x3F9A0000000000000000000000000000000077D2'), true, 'case does not matter');
  assert.equal(isLookalike(USUAL, POISON), isLookalike(POISON, USUAL), 'symmetric');
});

test('addresses are accepted in any case and returned checksummed; bad input is a ParapetError', () => {
  assert.equal(shieldCheck(USUAL.toLowerCase(), ctx()).address, USUAL);
  for (const bad of ['nope', '0x12', null, 42]) assert.throws(() => shieldCheck(bad, ctx()), (e) => e instanceof ParapetError && e.code === 'invalid_request');
  assert.throws(() => shieldCheck(USUAL, { registry: [{ address: 'nope' }] }), (e) => e.code === 'invalid_request' && /registry address/.test(e.message));
  assert.throws(() => shieldCheck(USUAL, { owner: 'x' }), /owner/);
});

test('it is pure: the same input gives the same answer, nothing is mutated, and no input is needed beyond what is passed', () => {
  const c = Object.freeze({ owner: OWNER, registry: Object.freeze(registry.map(Object.freeze)), allowlist: Object.freeze([USUAL]), known: Object.freeze([]), history: Object.freeze([Object.freeze(zeroTransfer)]) });
  const a = shieldCheck(POISON, c);
  const b = shieldCheck(POISON, c);
  assert.deepEqual(a, b);
  assert.equal(typeof a.then, 'undefined', 'synchronous, not a promise');
});

test('only zero value transfers TO the owner count, and amounts of 0, "0", 0n and "0x0" all mean zero', () => {
  for (const amount of [0, '0', 0n, '0x0']) assert.ok(shieldCheck(POISON, ctx({ history: [{ ...zeroTransfer, amount }] })).poison, String(amount));
  assert.equal(shieldCheck(POISON, ctx({ history: [{ ...zeroTransfer, amount: '1' }] })).poison, null, 'a real amount is not poison');
  assert.equal(shieldCheck(POISON, ctx({ history: [{ ...zeroTransfer, to: STRANGER }] })).poison, null, 'sent to someone else');
  assert.equal(shieldCheck(POISON, ctx({ history: [{ ...zeroTransfer, from: OWNER, to: POISON }] })).poison, null, 'the owner sending zero is not poison');
  const twice = shieldCheck(POISON, ctx({ history: [zeroTransfer, { ...zeroTransfer, blockNumber: 9100, txHash: `0x${'ef'.repeat(32)}` }] }));
  assert.equal(twice.poison.count, 2);
  assert.equal(twice.poison.lastBlock, 9100);
});

test('ten plain messages, one per case, in the style of explainBlock: short, end with a full stop, no jargon', () => {
  const keys = Object.keys(SHIELD_MESSAGES);
  assert.equal(keys.length, 10);
  for (const k of keys) {
    const m = explainShield(k);
    assert.ok(m.length > 20 && m.length < 260 && m.endsWith('.'), k);
    assert.ok(!/0x|revert|uint|bytes32|calldata|selector/i.test(m), `${k}: ${m}`);
  }
  assert.match(explainShield('nope'), /could not be checked/);
});

test('every verdict path returns one of the ten messages', () => {
  const results = [
    shieldCheck(USUAL, ctx()), shieldCheck(STRANGER, ctx({ allowlist: [STRANGER] })), shieldCheck(STRANGER, ctx()), shieldCheck(POISON, ctx()),
    shieldCheck(POISON, ctx({ history: [zeroTransfer] })), shieldCheck(USUAL, ctx({ name: 'Globex Corp' })), shieldCheck('0x0000000000000000000000000000000000000000'), shieldCheck(STRANGER),
    shieldCheck(getAddress(lookalikeAddress(USUAL, 5)), { registry: [...registry, { address: getAddress(lookalikeAddress(USUAL, 5)) }] }),
    shieldCheck(getAddress('0x77aa0b1c2d3e4f5061728394a5b6c7d8e9f0a1b2'), ctx({ history: [{ ...zeroTransfer, from: '0x77aa0b1c2d3e4f5061728394a5b6c7d8e9f0a1b2' }] })),
  ];
  assert.equal(new Set(results.map((r) => r.messageKey)).size, 10, results.map((r) => r.messageKey).join(','));
  for (const r of results) assert.equal(r.sentence, SHIELD_MESSAGES[r.messageKey]);
});

test('fixtures: lookalikeAddress keeps the ends and changes the middle, transferLog builds a decodable zero value Transfer', () => {
  for (const seed of [1, 2, 9]) {
    const l = lookalikeAddress(USUAL, seed);
    assert.equal(isLookalike(USUAL, l), true, `seed ${seed}`);
  }
  const log = transferLog({ token: '0x456569838f1d43009A91ebA4263147Afd7233483', from: POISON, to: OWNER, amount: 0n, blockNumber: 77, txHash: `0x${'12'.repeat(32)}` });
  assert.equal(log.topics[0], TRANSFER_TOPIC);
  assert.equal(log.topics.length, 3);
  assert.equal(BigInt(log.data), 0n);
  assert.ok(log.topics[1].endsWith(POISON.slice(2).toLowerCase()));
});
