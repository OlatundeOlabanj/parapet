// GET /api/payee/check logic (INTERFACES 8.5). A verdict of "close" or "none" never lets money move:
// the vault still checks the name hash against the registry.
import { getAddress } from 'ethers';
import { AppError } from './util.js';
import { analyseLookalike, editDistance, nameHash, normalizeName, skeleton, stripLegal } from './names.js';

const MSG = {
  match: 'The name and address match the registry.',
  matchLookalike: 'The name and address match the registry, but the name mixes letters from different alphabets. Check it carefully.',
  close: 'This name is close to a registered payee, but it is not the same. Payment would be blocked.',
  mismatch: 'This name is registered to a different address. Payment would be blocked.',
  none: 'No registered payee has this name or one close to it. Payment would be blocked.',
};

/** Equal after stripping legal words, or within edit distance 2 (names under 5 letters must be equal). */
export function nameDistance(a, b) {
  const sa = stripLegal(a);
  const sb = stripLegal(b);
  return Math.min(editDistance(sa, sb), editDistance(skeleton(sa), sb), editDistance(sa, skeleton(sb)));
}

export function isClose(a, b) {
  const d = nameDistance(a, b);
  const shortest = Math.min([...stripLegal(a)].length, [...stripLegal(b)].length);
  return d === 0 || (d <= 2 && shortest >= 5);
}

const PQ_MSG = {
  attested: 'This payee also signed this address with a post-quantum key that is committed on chain.',
  warning: 'This payee has committed a post-quantum key, but no valid signed statement covers this address. Treat the address as unconfirmed and ask the payee to send a signed statement.',
};

/** Adds the post-quantum field. Never changes the verdict and never blocks: the vault is the only thing that blocks. */
async function addPq(res, pq, hash, addr) {
  try {
    const st = await pq.status(hash, addr);
    res.pq = st;
    if (st.level === 'attested') res.message = `${res.message} ${PQ_MSG.attested}`;
    else if (st.level === 'warning') res.message = `${res.message} ${PQ_MSG.warning}`;
  } catch {
    res.pq = { level: 'unknown', status: 'unreadable', keyCommitted: null };
  }
}

/** Adds recentlyMoved. Never changes the verdict or the message, and a read failure just leaves it out. */
async function addMoved(res, registry, hash) {
  try {
    const moved = await registry.recentlyMoved?.(hash);
    if (moved) res.recentlyMoved = moved;
  } catch {
    // optional field
  }
}

export async function checkPayee({ registry, name, address, pq = null }) {
  if (typeof name !== 'string' || name.trim() === '') throw new AppError('invalid_request', 'name is required.');
  let addr;
  try {
    addr = getAddress(String(address).toLowerCase());
  } catch {
    throw new AppError('invalid_request', 'address must be a valid address.');
  }
  let hash;
  try {
    hash = nameHash(name);
  } catch {
    throw new AppError('invalid_request', 'name is empty after normalisation.');
  }
  const { lookalike } = analyseLookalike(name);
  const onChainStatus = await registry.check(hash, addr);
  const regs = await registry.registrations();
  const byHash = new Map(regs.map((r) => [r.nameHash, r]));
  const out = (verdict, registered, message) => ({ verdict, nameHash: hash, registered, onChainStatus, lookalike, message });

  if (onChainStatus === 'Match') {
    const r = byHash.get(hash);
    const res = out('match', { displayName: r?.displayName ?? null, nameHash: hash, payee: addr }, lookalike ? MSG.matchLookalike : MSG.match);
    if (pq) await addPq(res, pq, hash, addr);
    await addMoved(res, registry, hash);
    return res;
  }
  if (onChainStatus === 'Mismatch') {
    const r = byHash.get(hash);
    const payee = await registry.payeeOf(hash);
    const res = out('none', { displayName: r?.displayName ?? null, nameHash: hash, payee }, MSG.mismatch);
    await addMoved(res, registry, hash);
    return res;
  }
  // NoRecord: look for a registered name that is nearly the same.
  const input = normalizeName(name);
  const candidates = regs
    .filter((r) => r.nameHash !== hash && isClose(input, r.displayName))
    .map((r) => ({ r, d: nameDistance(input, r.displayName), sameAddress: r.payee === addr }))
    .sort((x, y) => Number(y.sameAddress) - Number(x.sameAddress) || x.d - y.d || x.r.blockNumber - y.r.blockNumber);
  if (candidates.length > 0) {
    const { r } = candidates[0];
    return out('close', { displayName: r.displayName, nameHash: r.nameHash, payee: r.payee }, MSG.close);
  }
  return out('none', null, MSG.none);
}
