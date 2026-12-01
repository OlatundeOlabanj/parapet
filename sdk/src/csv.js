// INTERFACES 1.25: the audit CSV, one row per receipt. The header is exact. Values that start with = + - or @ get a
// single quote in front, so a spreadsheet never runs a payee name as a formula.
import { formatUnits } from 'ethers';

export const RECEIPT_CSV_HEADER = 'time_utc,status,amount_tusd8,payee_name,payee_address,reason_code,plain_reason,tx_hash,explorer_url';
export const DEFAULT_EXPLORER = 'https://explorer-test.qday.info';

/** Formula guard first, then CSV quoting. */
export function csvCell(value) {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

function amount(base) {
  if (base === null || base === undefined || base === '') return '';
  const [whole, frac = ''] = formatUnits(BigInt(base), 6).split('.');
  return `${whole}.${frac.padEnd(2, '0')}`; // at least two decimals, up to six
}

const iso = (seconds) => (Number.isFinite(Number(seconds)) && seconds !== null ? new Date(Number(seconds) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z') : '');

/**
 * @param {Array<{createdAt: number, status: string, amount: string, payeeName?: string|null, payee: string, blockReason?: string|null, reason?: string|null, txHash?: string|null}>} receipts
 *   createdAt is unix seconds, amount is base units (6 decimals), reason is the plain sentence.
 * @param {{explorer?: string}} [o]
 */
export function receiptsToCsv(receipts, { explorer = DEFAULT_EXPLORER } = {}) {
  const base = String(explorer).replace(/\/$/, '');
  const rows = (receipts ?? []).map((r) =>
    [iso(r.createdAt), r.status, amount(r.amount), r.payeeName ?? '', r.payee, r.blockReason ?? '', r.reason ?? '', r.txHash ?? '', r.txHash ? `${base}/tx/${r.txHash}` : ''].map(csvCell).join(','),
  );
  return `${[RECEIPT_CSV_HEADER, ...rows].join('\n')}\n`;
}
