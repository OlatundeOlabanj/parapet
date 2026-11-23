// Payee Shield (INTERFACES 1.5): a read only check of an address before money moves, for people and for agents.
// This file is PURE: no network, no clock, no randomness. Give it an address and what is known, it gives back a verdict.
// Reading the history is somebody else's job (the engine does it with the explorer first log reader).
//
// Flags
//   registry_match     the address is in the registry and, if a name was given, the name agrees
//   lookalike          the first 4 and last 4 hex digits match a known address, but the full address is different
//   zero_value_poison  the address sent the owner a zero value token transfer (scammers do it so their address
//                      shows up in the history that people copy addresses from)
//   unknown            not in the registry and not on the approved list
//   name_mismatch      the name given belongs to a different address, or this address belongs to a different name (additive)
//   zero_address       the zero address (additive)
// Verdict: safe, caution or block, with one plain sentence.
import { getAddress, ZeroAddress } from 'ethers';
import { nameHash } from './names.js';
import { ParapetError } from './payment.js';

/** One plain sentence for every case. Same style as explainBlock: no jargon, short, says what to do. */
export const SHIELD_MESSAGES = Object.freeze({
  registry_match: 'This address is registered, and the registry agrees with the name you gave.',
  allowlisted: 'This address is on your approved list.',
  unknown: 'Nobody has registered this address and it is not on your approved list. Ask the person you are paying to confirm it before you send.',
  registered_but_lookalike: 'This address is registered, but it looks almost the same as another address you know. Make sure it is the one you mean.',
  zero_value_seen: 'This address once sent you a zero value transfer. Scammers do that so their address shows up in your history. Do not copy addresses from your history.',
  lookalike: 'This address looks almost the same as one you know, but it is a different address. The first four and last four digits match and the middle does not.',
  poison: 'This looks like an address poisoning trick: it matches the start and end of an address you know, and it sent you a zero value transfer. Do not send to it.',
  name_mismatch: 'The name you gave belongs to a different address, so the payment would be blocked.',
  zero_address: 'This is the zero address. Money sent there is lost for good.',
  no_context: 'There is nothing to check this address against, no registry, approved list or history. Treat it as unknown.',
});

/** The plain sentence for a message key, or a safe default for one this version does not know. */
export function explainShield(key) {
  return SHIELD_MESSAGES[key] ?? 'This address could not be checked. Treat it as unknown.';
}

const hexBody = (a) => a.slice(2).toLowerCase();

/** The differing hex digit positions (0 to 39, after the 0x) between two addresses. For marking digits side by side. */
export function diffDigits(a, b) {
  const x = hexBody(getAddress(a.toLowerCase()));
  const y = hexBody(getAddress(b.toLowerCase()));
  const out = [];
  for (let i = 0; i < 40; i += 1) if (x[i] !== y[i]) out.push(i);
  return out;
}

/** Same first 4 and same last 4 hex digits, but not the same address. The mark of an address poisoning pair. */
export function isLookalike(a, b) {
  const x = hexBody(getAddress(a.toLowerCase()));
  const y = hexBody(getAddress(b.toLowerCase()));
  return x !== y && x.slice(0, 4) === y.slice(0, 4) && x.slice(-4) === y.slice(-4);
}

const addr = (v, label) => {
  try {
    if (typeof v !== 'string') throw new Error('x');
    return getAddress(v.toLowerCase());
  } catch {
    throw new ParapetError('invalid_request', `${label} must be a valid address.`);
  }
};
const same = (a, b) => a.toLowerCase() === b.toLowerCase();
const isZero = (amount) => {
  try {
    return BigInt(amount) === 0n;
  } catch {
    return false;
  }
};

/**
 * @typedef {object} ShieldContext
 * @property {string} [owner] the owner whose history is being checked
 * @property {string} [name] the name the payee gave, checked against the registry
 * @property {Array<{address: string, displayName?: string, nameHash?: string}>} [registry] registered payees. Leave out if it could not be read
 * @property {string[]} [allowlist] addresses on the owner's approved list. Leave out if it could not be read
 * @property {Array<{address: string, label?: string}>} [known] addresses the owner has paid before
 * @property {Array<{from: string, to: string, amount: string|bigint, blockNumber?: number, txHash?: string}>} [history] token transfers involving the owner. Leave out if it could not be read
 */

/**
 * @typedef {object} ShieldResult
 * @property {string} address checksummed
 * @property {'safe'|'caution'|'block'} verdict
 * @property {string[]} flags
 * @property {string} messageKey a key of SHIELD_MESSAGES
 * @property {string} sentence plain words
 * @property {Array<{address: string, label: string|null, source: string, differingDigits: number[]}>} lookalikeOf the known addresses this one imitates, with the digit positions that differ
 * @property {{source: 'registry'|'allowlist'|'history', label: string|null}|null} matched
 * @property {{count: number, lastBlock: number|null, txHash: string|null}|null} poison the zero value transfers seen from this address
 * @property {{registry: boolean, allowlist: boolean, history: boolean}} coverage what was actually available to check against
 * @property {string[]} notes extra plain sentences: what could not be checked, and warnings that do not change the verdict
 */

/**
 * Checks one address. Pure and synchronous.
 * @param {string} address
 * @param {ShieldContext} [context]
 * @returns {ShieldResult}
 * @throws {ParapetError} `invalid_request` for a bad address, owner or list entry
 */
export function shieldCheck(address, context = {}) {
  const candidate = addr(address, 'address');
  const owner = context.owner === undefined ? null : addr(context.owner, 'owner');
  const registry = Array.isArray(context.registry) ? context.registry.map((r) => ({ ...r, address: addr(r.address, 'registry address') })) : null;
  const allowlist = Array.isArray(context.allowlist) ? context.allowlist.map((a) => addr(a, 'allowlist address')) : null;
  const known = Array.isArray(context.known) ? context.known.map((k) => ({ ...k, address: addr(k.address, 'known address') })) : [];
  const history = Array.isArray(context.history) ? context.history.map((h) => ({ ...h, from: addr(h.from, 'history from'), to: addr(h.to, 'history to') })) : null;
  const coverage = { registry: registry !== null, allowlist: allowlist !== null, history: history !== null };
  const notes = [];
  const flags = [];

  if (same(candidate, ZeroAddress)) {
    return finish({ candidate, verdict: 'block', key: 'zero_address', flags: ['zero_address'], lookalikeOf: [], matched: null, poison: null, coverage, notes });
  }

  // what is known about this exact address
  const regEntry = registry?.find((r) => same(r.address, candidate)) ?? null;
  const allowlisted = allowlist?.some((a) => same(a, candidate)) ?? false;
  const paidBefore = known.find((k) => same(k.address, candidate)) ?? null;
  const matched = regEntry ? { source: 'registry', label: regEntry.displayName ?? null } : allowlisted ? { source: 'allowlist', label: null } : paidBefore ? { source: 'history', label: paidBefore.label ?? null } : null;

  // the name
  let nameMismatch = false;
  let expectedForName = null;
  if (typeof context.name === 'string' && context.name.trim() !== '') {
    let wanted = null;
    try {
      wanted = nameHash(context.name);
    } catch {
      wanted = null;
    }
    if (wanted && registry) {
      const owners = registry.filter((r) => (r.nameHash ?? safeHash(r.displayName))?.toLowerCase() === wanted);
      if (owners.length > 0 && !owners.some((r) => same(r.address, candidate))) {
        nameMismatch = true;
        expectedForName = owners[0].address;
        notes.push(`The name "${context.name}" is registered to ${expectedForName}, not to this address.`);
      } else if (regEntry && owners.length === 0) {
        nameMismatch = true; // the address is registered, but under another name
        notes.push(`This address is registered as "${regEntry.displayName ?? 'another name'}", not as "${context.name}".`);
      }
    }
  }
  const registryMatch = Boolean(regEntry) && !nameMismatch;

  // addresses it imitates: same first 4 and last 4 digits as a known address, different address
  const pool = [
    ...(registry ?? []).map((r) => ({ address: r.address, label: r.displayName ?? null, source: 'registry' })),
    ...(allowlist ?? []).map((a) => ({ address: a, label: null, source: 'allowlist' })),
    ...known.map((k) => ({ address: k.address, label: k.label ?? null, source: 'history' })),
    ...(nameMismatch && expectedForName ? [{ address: expectedForName, label: context.name, source: 'registry' }] : []),
  ];
  const seen = new Set();
  const lookalikeOf = [];
  for (const k of pool) {
    const key = k.address.toLowerCase();
    if (seen.has(key) || same(k.address, candidate) || !isLookalike(candidate, k.address)) continue;
    seen.add(key);
    lookalikeOf.push({ address: k.address, label: k.label, source: k.source, differingDigits: diffDigits(candidate, k.address) });
  }

  // zero value transfers: a stranger putting its address into the owner's history
  let poison = null;
  const zeroSenders = new Map();
  if (history) {
    for (const h of history) {
      if (!isZero(h.amount)) continue;
      if (owner && !same(h.to, owner)) continue; // only inbound zero value transfers, to the owner
      if (owner && same(h.from, owner)) continue;
      const k = h.from.toLowerCase();
      const cur = zeroSenders.get(k) ?? { address: h.from, count: 0, lastBlock: null, txHash: null };
      cur.count += 1;
      if (h.blockNumber !== undefined && (cur.lastBlock === null || h.blockNumber >= cur.lastBlock)) {
        cur.lastBlock = h.blockNumber;
        cur.txHash = h.txHash ?? cur.txHash;
      }
      zeroSenders.set(k, cur);
    }
    const mine = zeroSenders.get(candidate.toLowerCase());
    if (mine) poison = { count: mine.count, lastBlock: mine.lastBlock, txHash: mine.txHash };
  }

  const exactKnown = Boolean(matched);
  if (registryMatch) flags.push('registry_match');
  if (lookalikeOf.length > 0) flags.push('lookalike');
  if (poison) flags.push('zero_value_poison');
  if (!exactKnown) flags.push('unknown');
  if (nameMismatch) flags.push('name_mismatch');

  // a legitimate address whose imitation is already sitting in the owner's history: a warning, not a verdict change
  if (exactKnown) {
    for (const z of zeroSenders.values()) {
      if (isLookalike(candidate, z.address)) notes.push(`Your history has a zero value transfer from ${z.address}, which imitates this address. Do not copy addresses from your history, use the registered one.`);
    }
  }
  if (!coverage.history) notes.push('The transfer history could not be read, so zero value tricks were not checked.');
  if (!coverage.registry) notes.push('The registry could not be read, so the name was not checked.');
  if (allowlisted && !regEntry && coverage.registry) notes.push('It is on the approved list but not in the registry, so the vault would still block a payment to it.');

  let verdict;
  let key;
  if (nameMismatch) [verdict, key] = ['block', 'name_mismatch'];
  else if (poison && lookalikeOf.length > 0) [verdict, key] = ['block', 'poison'];
  else if (lookalikeOf.length > 0 && !exactKnown) [verdict, key] = ['block', 'lookalike'];
  else if (poison) [verdict, key] = ['caution', 'zero_value_seen'];
  else if (exactKnown && lookalikeOf.length > 0) [verdict, key] = ['caution', 'registered_but_lookalike'];
  else if (registryMatch) [verdict, key] = ['safe', 'registry_match'];
  else if (allowlisted) [verdict, key] = ['safe', 'allowlisted'];
  else if (exactKnown) [verdict, key] = ['caution', 'unknown']; // paid before, but nobody has vouched for it
  else if (!coverage.registry && !coverage.allowlist && !coverage.history) [verdict, key] = ['caution', 'no_context'];
  else [verdict, key] = ['caution', 'unknown'];
  return finish({ candidate, verdict, key, flags, lookalikeOf, matched, poison, coverage, notes });
}

function safeHash(name) {
  try {
    return typeof name === 'string' ? nameHash(name) : null;
  } catch {
    return null;
  }
}

function finish({ candidate, verdict, key, flags, lookalikeOf, matched, poison, coverage, notes }) {
  return { address: candidate, verdict, flags, messageKey: key, sentence: explainShield(key), lookalikeOf, matched, poison, coverage, notes };
}
