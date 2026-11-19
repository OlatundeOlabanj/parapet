import { BLOCK_MESSAGES, BLOCK_REASON } from './abi.js';

/**
 * The plain sentence for why the vault blocked a payment. There are ten messages, one per block reason.
 * @param {string|number|{blockReason?: string}} reason a reason name ("PayeeNotAllowed"), its index, or an object with `blockReason`
 * @returns {string}
 */
export function explainBlock(reason) {
  const name = typeof reason === 'number' ? BLOCK_REASON[reason] : typeof reason === 'object' && reason ? reason.blockReason : reason;
  if (name === 'None') return 'The payment was not blocked.';
  return BLOCK_MESSAGES[name] ?? 'The contract blocked this payment for a reason this version of the SDK does not know.';
}
