// Key helpers: idempotency key, receipt id, reason hash. INTERFACES.md sections 3.6 and 5.
import { AbiCoder, getAddress, isHexString, keccak256, toUtf8Bytes } from 'ethers';

const coder = AbiCoder.defaultAbiCoder();

/** Lowercase 0x plus 64 hex, or throws. */
export function asBytes32(value, label = 'value') {
  if (typeof value !== 'string' || !isHexString(value, 32)) {
    throw new TypeError(`${label} must be 0x plus 64 hex characters`);
  }
  return value.toLowerCase();
}

/** One key per logical payment: keccak256(utf8(runId + ":" + stepName)). */
export function idempotencyKeyFor(runId, stepName) {
  if (typeof runId !== 'string' || runId.length === 0) throw new TypeError('runId is required');
  if (typeof stepName !== 'string' || stepName.length === 0) throw new TypeError('stepName is required');
  return keccak256(toUtf8Bytes(`${runId}:${stepName}`));
}

/**
 * receiptId = keccak256(abi.encode(uint256 chainId, address vault, address owner, bytes32 idempotencyKey))
 * Computable before sending, so nothing needs to parse logs to find a payment.
 */
export function receiptIdFor({ chainId, vault, owner, idempotencyKey }) {
  const id = BigInt(chainId);
  if (id <= 0n) throw new RangeError('chainId must be positive');
  return keccak256(
    coder.encode(
      ['uint256', 'address', 'address', 'bytes32'],
      [id, getAddress(vault.toLowerCase()), getAddress(owner.toLowerCase()), asBytes32(idempotencyKey, 'idempotencyKey')],
    ),
  );
}

/** keccak256(utf8(reason)). */
export function reasonHash(reason) {
  if (typeof reason !== 'string') throw new TypeError('reason must be a string');
  return keccak256(toUtf8Bytes(reason));
}
