// Hash lock helpers (INTERFACES 1.8 and 1.18). The same keccak256 chain the vault checks on chain.
//
//   H(x)  = keccak256(abi.encodePacked("parapet-hashlock-v1", chainId, vault, owner, x))
//   c[0]  = secret, c[i+1] = H(c[i]), anchor = c[n]
//   Setting the lock reveals c[n-1] (the proof, passed to setHashLock, it becomes the head). Then c[n-2], c[n-3] ... c[1] are the
//   usable codes, one per action, and c[0] is reserved for the next setHashLock. So a chain of n codes gives n-2 usable ones.
//   While the vault holds `remaining` usable codes (hashLockOf(owner).remaining), the next code to send is c[remaining].
//   remaining 0 means only c[0] is left and it works for setHashLock only.
//
// Scope, say it exactly: while a lock is on, someone who holds only the owner's ECDSA key cannot withdraw, add or change an
// agent, allow a payee, or approve a payment at or above the threshold without a code. A code shown on the network before it is
// mined can be used once by whoever sees it first. It does not make the owner key post-quantum. Keep the codes offline:
// this module never sends them anywhere.
import { getAddress, isHexString, keccak256, randomBytes, solidityPacked, ZeroHash, hexlify } from 'ethers';

export const HASH_LOCK_DOMAIN = 'parapet-hashlock-v1';
export const MAX_LOCK_LENGTH = 1000;
export const MIN_LOCK_LENGTH = 3;

function bytes32(x, what) {
  if (!isHexString(x, 32)) throw new Error(`${what} must be 32 bytes of hex (0x followed by 64 characters)`);
  return x.toLowerCase();
}

/** One step of the chain, identical to the vault's _hashStep. */
export function hashStep({ chainId, vault, owner, code }) {
  return keccak256(solidityPacked(['string', 'uint256', 'address', 'address', 'bytes32'], [HASH_LOCK_DOMAIN, BigInt(chainId), getAddress(vault), getAddress(owner), bytes32(code, 'code')]));
}

/** A fresh random 32 byte secret. Show it once, save it offline, never send it anywhere. */
export function randomSecret() {
  return hexlify(randomBytes(32));
}

/**
 * Builds the whole chain from a secret. Returns { anchor, length, codes, domain } where codes[i] is c[i] (codes[0] is the
 * secret itself). Keep `codes` offline. Only `anchor`, `length` and the threshold go on chain (see setHashLockArgs).
 */
export function generateHashChain({ secret, length, chainId, vault, owner }) {
  if (!Number.isInteger(length) || length < MIN_LOCK_LENGTH || length > MAX_LOCK_LENGTH) throw new Error(`length must be a whole number from ${MIN_LOCK_LENGTH} to ${MAX_LOCK_LENGTH}`);
  const codes = [bytes32(secret, 'secret')];
  for (let i = 0; i < length; i += 1) codes.push(hashStep({ chainId, vault, owner, code: codes[i] }));
  return { anchor: codes[length], length, codes, domain: { chainId: Number(chainId), vault: getAddress(vault), owner: getAddress(owner) } };
}

/**
 * Arguments for vault.setHashLock(anchor, length, threshold, code, proof). The proof is c[n-1], it becomes the head and is public
 * from then on. Pass `currentCode` only when replacing or disabling a live lock. A chain can be used for one lock only.
 */
export function setHashLockArgs({ chain, threshold, currentCode = ZeroHash }) {
  if (threshold === undefined || threshold === null || BigInt(threshold) < 0n) throw new Error('threshold is the smallest amount, in token units, that needs a code');
  return [chain.anchor, chain.length, BigInt(threshold), currentCode, chain.codes[chain.length - 1]];
}

/** Arguments to disable a live lock: vault.setHashLock(0, 0, 0, code, 0). The code can be the reserved last one. */
export function disableHashLockArgs({ code }) {
  return [ZeroHash, 0, 0n, bytes32(code, 'code'), ZeroHash];
}

/** How many codes a chain of this length gives for actions: one is the proof and one is reserved. */
export function usableCodes(length) {
  return Math.max(0, Number(length) - 2);
}

/**
 * The next code to send, given hashLockOf(owner).remaining. It is c[remaining]. When remaining is 0 that is the reserved
 * code c[0], which only works for setHashLock (to renew or turn the lock off); `reservedOnly` says so.
 */
export function nextCode(chain, remaining) {
  const r = Number(remaining);
  if (!Number.isInteger(r) || r < 0 || r > chain.length - 2) throw new Error('remaining does not fit this chain');
  return chain.codes[r];
}

/** True when only the reserved code is left, so every action except renewing or turning off the lock is refused. */
export function reservedOnly(remaining) {
  return Number(remaining) === 0;
}

/** True when `code` is the next valid step for a vault that currently holds `head`. Same test the contract does. */
export function isNextCode({ chainId, vault, owner, head, code }) {
  return hashStep({ chainId, vault, owner, code }) === bytes32(head, 'head');
}

/** What to write to the download file. Plain JSON; the file IS the second factor, so the text says to keep it offline. */
export function hashChainFile(chain) {
  return JSON.stringify({
    note: 'Parapet hash lock codes. Keep this file offline. Anyone with it can approve large payments from your vault. Each code works once, last to first.',
    ...chain,
  }, null, 2);
}
