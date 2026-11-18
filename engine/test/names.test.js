import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { normalizeName, nameHash } from '../src/names.js';

const vectors = JSON.parse(
  readFileSync(fileURLToPath(new URL('../../docs/test-vectors.json', import.meta.url)), 'utf8'),
);
const nameVectors = vectors.nameNormalisation.vectors;

test('the vector file has exactly the five name vectors', () => {
  assert.equal(nameVectors.length, 5);
});

for (const [i, v] of nameVectors.entries()) {
  test(`name vector ${i + 1}: ${v.note}`, () => {
    // The input in the file really is the codepoint list it claims to be.
    const cps = [...v.input].map((c) => 'U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'));
    assert.deepEqual(cps, v.inputCodepoints);
    assert.equal(normalizeName(v.input), v.normalised);
    assert.equal(nameHash(v.input), v.nameHash);
  });
}

test('case, spacing and fullwidth letters fold to the baseline hash', () => {
  const base = nameHash('Acme Data Ltd');
  assert.equal(nameHash('  ACME   Data  Ltd '), base);
  assert.equal(nameHash('\u{FF21}cme Data Ltd'), base);
  assert.equal(nameHash('Acme\tData\u00A0Ltd'), base);
  assert.equal(nameHash('Acme\u3000Data Ltd'), base);
});

test('limited and Cyrillic lookalike give different hashes from the baseline', () => {
  const base = nameHash('Acme Data Ltd');
  assert.notEqual(nameHash('Acme Data Limited'), base);
  assert.notEqual(nameHash('\u0410cme Data Ltd'), base);
});

test('hash format is lowercase 0x plus 64 hex', () => {
  assert.match(nameHash('Acme Data Ltd'), /^0x[0-9a-f]{64}$/);
});

test('empty and whitespace only names are rejected, non strings are rejected', () => {
  assert.throws(() => nameHash(''), RangeError);
  assert.throws(() => nameHash('   \t '), RangeError);
  assert.throws(() => normalizeName(null), TypeError);
  assert.throws(() => normalizeName(42), TypeError);
});
