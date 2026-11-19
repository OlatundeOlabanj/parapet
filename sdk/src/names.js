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
