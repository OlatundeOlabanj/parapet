// Plain words for notifications (INTERFACES 1.7). Same style as explain.js: short, says what happened and what to do.
// A title never contains a hash or a full address. Amounts are tUSD8 with the payee's name. Block reasons come from explainBlock.
import { formatUnits } from 'ethers';
import { explainBlock } from './explain.js';

const money = (amount) => {
  let v;
  try {
    v = BigInt(amount);
  } catch {
    throw new TypeError('amount must be a whole number of base units');
  }
  return `${formatUnits(v, 6)} tUSD8`;
};
const tail = (address) => (typeof address === 'string' && /^0x[0-9a-fA-F]{40}$/.test(address) ? address.slice(-4) : null);
/** The payee's name, or the last four digits of the address when nobody registered it. Never the whole address. */
const who = (name, address) => (name && String(name).trim() ? String(name).trim() : tail(address) ? `an unregistered address ending ${tail(address)}` : 'an unregistered address');
const hours = (n) => (n <= 1 ? 'about 1 hour' : `about ${Math.round(n)} hours`);

export const NOTIFICATION_KINDS = Object.freeze(['approval_needed', 'payment_blocked', 'key_expiring', 'vault_low', 'tx_failed', 'test']);

/**
 * @param {'approval_needed'|'payment_blocked'|'key_expiring'|'vault_low'|'tx_failed'|'test'} kind
 * @param {object} d
 *   approval_needed: {amount, payeeName?, payee?}
 *   payment_blocked: {items: [{amount, payeeName?, payee?, reason}]} (one item, or several when grouped)
 *   key_expiring:    {hoursLeft, agent}
 *   vault_low:       {balance, dailyBudget}
 *   tx_failed:       {amount, payeeName?, payee?, error?}
 * @returns {{title: string, body: string, screen: 'queue'|'activity'|'agents'|'vault'|'notifications'}}
 */
export function notificationText(kind, d = {}) {
  switch (kind) {
    case 'approval_needed':
      return { title: 'Approval needed', body: `Your agent wants to pay ${money(d.amount)} to ${who(d.payeeName, d.payee)}. It waits for your approval.`, screen: 'queue' };
    case 'payment_blocked': {
      const items = Array.isArray(d.items) ? d.items : [];
      if (items.length === 0) throw new TypeError('payment_blocked needs at least one item');
      const last = items[items.length - 1];
      if (items.length === 1) {
        return { title: 'Payment blocked', body: `A payment of ${money(last.amount)} to ${who(last.payeeName, last.payee)} was blocked. ${explainBlock(last.reason)}`, screen: 'activity' };
      }
      return {
        title: `${items.length} payments blocked`,
        body: `${items.length} payments were blocked in the last few minutes. The latest was ${money(last.amount)} to ${who(last.payeeName, last.payee)}. ${explainBlock(last.reason)}`,
        screen: 'activity',
      };
    }
    case 'key_expiring':
      return { title: 'Agent key expiring', body: `Your agent key${tail(d.agent) ? ` ending ${tail(d.agent)}` : ''} stops working in ${hours(Number(d.hoursLeft))}. Renew it if the agent should keep paying.`, screen: 'agents' };
    case 'vault_low':
      return { title: 'Vault balance low', body: `Your vault holds ${money(d.balance)}, less than the agent's daily budget of ${money(d.dailyBudget)}. Add funds so payments are not blocked.`, screen: 'vault' };
    case 'tx_failed':
      return { title: 'Payment could not be sent', body: `A payment of ${money(d.amount)} to ${who(d.payeeName, d.payee)} could not be sent. ${d.error ? String(d.error) : 'Nothing was paid.'}`, screen: 'activity' };
    case 'test':
      return { title: 'Test notification', body: 'This is a test from Parapet. If you can read it, this channel works.', screen: 'notifications' };
    default:
      throw new TypeError(`unknown notification kind ${kind}`);
  }
}
