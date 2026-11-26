// Hash lock helpers (INTERFACES 1.8 and 1.18). The same keccak256 chain the vault checks on chain.
//
//   H(x)  = keccak256(abi.encodePacked("parapet-hashlock-v1", chainId, vault, owner, x))
//   c[0]  = secret, c[i+1] = H(c[i]), anchor = c[n]
//   The first code to reveal is c[n-1], then c[n-2], down to c[0]. After k uses the vault holds head = c[n-k], remaining = n-k.
//
// Scope, say it exactly: it protects large approvals and large withdrawals only against an attacker who holds only the
// owner's ECDSA key. It does not make the owner key post-quantum. Keep the codes offline: this module never sends them anywhere.
import { getAddress, isHexString, keccak256, randomBytes, solidityPacked, ZeroHash, hexlify } from 'ethers';

export const HASH_LOCK_DOMAIN = 'parapet-hashlock-v1';
export const MAX_LOCK_LENGTH = 1000;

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
  if (!Number.isInteger(length) || length < 1 || length > MAX_LOCK_LENGTH) throw new Error(`length must be a whole number from 1 to ${MAX_LOCK_LENGTH}`);
  const codes = [bytes32(secret, 'secret')];
  for (let i = 0; i < length; i += 1) codes.push(hashStep({ chainId, vault, owner, code: codes[i] }));
  return { anchor: codes[length], length, codes, domain: { chainId: Number(chainId), vault: getAddress(vault), owner: getAddress(owner) } };
}

/** Arguments for vault.setHashLock(anchor, length, threshold, code). Pass `currentCode` only when replacing or disabling a live lock. */
export function setHashLockArgs({ chain, threshold, currentCode = ZeroHash }) {
  if (threshold === undefined || threshold === null || BigInt(threshold) < 0n) throw new Error('threshold is the smallest amount, in token units, that needs a code');
  return [chain.anchor, chain.length, BigInt(threshold), currentCode];
}

/** Arguments to disable a live lock: vault.setHashLock(0, 0, 0, code). */
export function disableHashLockArgs({ code }) {
  return [ZeroHash, 0, 0n, bytes32(code, 'code')];
}

/** The next code to send, given how many codes the vault still has (hashLockOf(owner).remaining). Null when none are left. */
export function nextCode(chain, remaining) {
  const r = Number(remaining);
  if (!Number.isInteger(r) || r < 0 || r > chain.length) throw new Error('remaining does not fit this chain');
  return r === 0 ? null : chain.codes[r - 1];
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
