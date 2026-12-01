// INTERFACES 1.25: "this name moved to a new address recently". Pure, no network. It never changes a verdict.
import { getAddress } from 'ethers';

export const DEFAULT_MOVED_WINDOW_HOURS = 72;

/**
 * @param {{transfers: Array<{from: string, to: string, timestamp: number}>, nowSeconds: number, windowHours?: number}} o
 *   `transfers` are the PayeeTransferred events of ONE name, `timestamp` in unix seconds.
 * @returns {{movedAt: string, hoursAgo: number, previousPayee: string} | undefined} undefined when nothing moved in the window
 */
export function recentlyMovedFrom({ transfers, nowSeconds, windowHours = DEFAULT_MOVED_WINDOW_HOURS }) {
  if (!Array.isArray(transfers) || transfers.length === 0) return undefined;
  const last = [...transfers].sort((a, b) => a.timestamp - b.timestamp).at(-1);
  const ageSeconds = Math.max(0, nowSeconds - last.timestamp);
  if (ageSeconds > windowHours * 3600) return undefined;
  return {
    movedAt: new Date(last.timestamp * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z'),
    hoursAgo: Math.round((ageSeconds / 3600) * 10) / 10,
    previousPayee: getAddress(last.from),
  };
}

export const MOVED_MESSAGE = (hours) => `This name moved to a new address ${hours} hours ago. Check with the payee by another route.`;
