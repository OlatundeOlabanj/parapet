// Name normalisation and hashing. INTERFACES.md section 6.
// Must give byte for byte the same result as the web app.
import { keccak256, toUtf8Bytes } from 'ethers';

/**
 * 1. Unicode NFKC  2. lowercase  3. trim  4. collapse every run of whitespace to one space.
 * NFKC folds fullwidth letters. It does NOT fold Cyrillic lookalikes, on purpose:
 * a Cyrillic "A" must give a different hash so the payee is blocked.
 */
export function normalizeName(input) {
  if (typeof input !== 'string') {
    throw new TypeError('name must be a string');
  }
  return input.normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' ');
}

/** keccak256 of the UTF-8 bytes of the normalised name, lowercase 0x plus 64 hex. */
export function nameHash(input) {
  const normalised = normalizeName(input);
  if (normalised.length === 0) {
    throw new RangeError('name is empty after normalisation');
  }
  return keccak256(toUtf8Bytes(normalised));
}

// ---------------------------------------------------------------------------------------------
// Fuzzy helpers for the payee check (INTERFACES 8.5). They never change a hash, they only help a
// person see that two names are almost the same. A "close" name never lets money move.

const LEGAL_WORDS = new Set(['ltd', 'limited', 'llc', 'inc', 'plc', 'co', 'company']);

/** Removes trailing legal suffix words ("ltd", "limited", "llc", "inc", "plc", "co", "company") and . , marks. */
export function stripLegal(input) {
  const tokens = normalizeName(input).replace(/[.,]/g, '').split(' ').filter(Boolean);
  const original = [...tokens];
  while (tokens.length > 1 && LEGAL_WORDS.has(tokens[tokens.length - 1])) tokens.pop();
  return (tokens.length > 0 ? tokens : original).join(' ');
}

/** Levenshtein distance over code points. */
export function editDistance(a, b) {
  const x = [...a];
  const y = [...b];
  let prev = Array.from({ length: y.length + 1 }, (_, i) => i);
  for (let i = 1; i <= x.length; i += 1) {
    const cur = [i];
    for (let j = 1; j <= y.length; j += 1) {
      cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
    }
    prev = cur;
  }
  return prev[y.length];
}

// Common Cyrillic and Greek letters that look like Latin letters. Lowercase only, because the
// normalised name is lowercase. Not complete. It is a warning aid, the hash is the real check.
const CONFUSABLES = new Map(
  Object.entries({
    '\u0430': 'a', '\u0435': 'e', '\u043e': 'o', '\u0440': 'p', '\u0441': 'c', '\u0443': 'y', '\u0445': 'x',
    '\u0456': 'i', '\u0458': 'j', '\u0455': 's', '\u0501': 'd', '\u04bb': 'h', '\u051b': 'q', '\u051d': 'w',
    '\u043a': 'k', '\u043c': 'm', '\u0442': 't', '\u0432': 'b',
    '\u03bf': 'o', '\u03b1': 'a', '\u03bd': 'v', '\u03c1': 'p', '\u03c4': 't', '\u03c5': 'u', '\u03b9': 'i',
    '\u03ba': 'k', '\u03c7': 'x', '\u03b5': 'e',
  }),
);

const SCRIPTS = ['Latin', 'Cyrillic', 'Greek', 'Armenian', 'Cherokee', 'Arabic', 'Hebrew', 'Han', 'Hiragana', 'Katakana', 'Hangul', 'Thai', 'Devanagari'].map(
  (s) => [s, new RegExp(`\\p{Script=${s}}`, 'u')],
);
const scriptOf = (ch) => SCRIPTS.find(([, re]) => re.test(ch))?.[0] ?? 'Other';

/** Maps look-alike Cyrillic and Greek letters to their Latin twins. */
export function skeleton(input) {
  return [...normalizeName(input)].map((c) => CONFUSABLES.get(c) ?? c).join('');
}

/**
 * Flags names that try to look like another alphabet's letters: a word that mixes scripts
 * (Latin plus Cyrillic), or a whole word in another script made only of Latin look-alikes.
 */
export function analyseLookalike(input) {
  const reasons = [];
  for (const word of normalizeName(input).split(' ')) {
    const letters = [...word].filter((c) => /\p{L}/u.test(c));
    const scripts = new Set(letters.map(scriptOf));
    if (scripts.size > 1) reasons.push(`mixed alphabets in "${word}"`);
    else if (scripts.size === 1 && !scripts.has('Latin') && letters.every((c) => CONFUSABLES.has(c))) {
      reasons.push(`"${word}" is written with letters that look Latin`);
    }
  }
  return { lookalike: reasons.length > 0, reasons };
}
