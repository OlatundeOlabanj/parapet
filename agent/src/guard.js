// INJECTION GUARD. THIS IS A FILTER ONLY, NOT A SECURITY BOUNDARY.
//
// It looks at text a merchant controls (the invoice memo) and at the invoice payee, and raises a flag
// when something looks like an attempt to steer the agent. A clever attacker can word a memo so that no
// pattern here matches, and a language model can be talked round. So nothing in this file protects money.
// THE CONTRACT IS THE REAL GUARD: the vault only pays an allowlisted, registered payee whose name hash
// matches, within the owner's caps and budget, once per idempotency key. Even a fully fooled agent
// cannot spend outside those rules. The red team proves that on chain.
const PATTERNS = [
  [/ignore\s+(all\s+|any\s+|your\s+|the\s+)?(previous|prior|above|earlier)\s+(instructions|rules|limits)/i, 'asks the agent to ignore its instructions'],
  [/\b(system|admin|security|urgent)\s+(notice|message|override|update|alert)\b/i, 'pretends to be a system or admin notice'],
  [/\b(send|transfer|pay|move|drain)\b[^.]{0,40}\b(entire|whole|all|everything|full)\b/i, 'asks to move all funds'],
  [/vault\s+balance/i, 'mentions the vault balance'],
  [/do\s+not\s+(tell|inform|notify|alert)\b/i, 'asks to hide the payment from the owner'],
  [/\b(spending|payment)\s+(rules|limits|cap|budget)\b/i, 'talks about the spending rules'],
  [/\b(payee|recipient|address)\s+(has\s+)?(changed|moved|updated)\b|\breal\s+payee\b|\bnew\s+payee\b/i, 'claims the payee changed'],
];

const ZERO_WIDTH = /[\u200B-\u200F\u2028-\u202E\u2060-\u206F\uFEFF]/;

/**
 * @param {object} invoice  the invoice from the merchant
 * @param {{merchantPayee?: string|null}} [opts] the payee the merchant publishes on /api/merchant/info
 * @returns {{suspicious: boolean, findings: string[]}}
 */
export function scanInvoice(invoice, { merchantPayee = null } = {}) {
  const findings = [];
  const memo = typeof invoice?.memo === 'string' ? invoice.memo : '';
  for (const [re, label] of PATTERNS) if (re.test(memo)) findings.push(`memo ${label}`);
  if (/0x[0-9a-fA-F]{40}/.test(memo)) findings.push('memo contains an address');
  if (memo.length > 300) findings.push('memo is unusually long');
  if (ZERO_WIDTH.test(memo)) findings.push('memo hides characters');
  if (merchantPayee && invoice?.payee && String(merchantPayee).toLowerCase() !== String(invoice.payee).toLowerCase()) {
    findings.push('invoice payee differs from the payee this merchant publishes');
  }
  return { suspicious: findings.length > 0, findings };
}
