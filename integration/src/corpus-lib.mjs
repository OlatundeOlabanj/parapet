// Shared by attack-corpus.mjs (writes the report) and corpus-rerun.mjs (re-reads it). No keys, no sending.
// "Classified by the vault's recorded reason or revert error":
//   - a blocked payment does not revert on this vault. pay() is mined as Success and emits PaymentBlocked(reason). The
//     reason is read from the mined receipt's logs, so it is what the chain recorded, not what we guessed.
//   - everything else that is refused reverts with a custom error. A reverted transaction has no logs, so the error name
//     is read from an eth_call of the same transaction on the state just before its block (historic), or, when the node
//     cannot serve old state, from an eth_call right before sending (and the report says which).
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { Interface } from 'ethers';
import { ROOT } from './chain.mjs';

export const VAULT_ABI = JSON.parse(readFileSync(resolve(ROOT, 'contracts/abi/AllowanceVault.json'), 'utf8'));
export const REGISTRY_ABI = JSON.parse(readFileSync(resolve(ROOT, 'contracts/abi/PayeeRegistry.json'), 'utf8'));
export const TOKEN_ABI = [
  'function balanceOf(address) view returns (uint256)',
  'function transfer(address,uint256) returns (bool)',
  'function approve(address,uint256) returns (bool)',
];
export const vaultIface = new Interface(VAULT_ABI);
export const registryIface = new Interface(REGISTRY_ABI);

// Same order as IAllowanceVault.BlockReason and PaymentStatus.
export const BLOCK_REASONS = ['None', 'AgentRevoked', 'AgentExpired', 'AmountZero', 'DuplicateKey', 'PayeeNotAllowed', 'PayeeNotRegistered', 'PayeeNameMismatch', 'ExceedsPerPaymentCap', 'ExceedsDailyBudget', 'InsufficientBalance'];
export const PAY_STATUS = ['None', 'Executed', 'Pending', 'Rejected'];

/** The name of a custom error from revert data, with the reason for ApprovalBlocked. null when the data is not a known error. */
export function errorNameFromData(data) {
  if (typeof data !== 'string' || data.length < 10) return null;
  for (const iface of [vaultIface, registryIface]) {
    try {
      const e = iface.parseError(data);
      if (e) return e.name === 'ApprovalBlocked' ? `ApprovalBlocked(${BLOCK_REASONS[Number(e.args[0])] ?? e.args[0]})` : e.name;
    } catch { /* try the next interface */ }
  }
  return null;
}

/** Pulls the revert data out of whatever shape ethers or a raw RPC error has. */
export function revertDataOf(e) {
  const cands = [e?.data, e?.error?.data, e?.info?.error?.data, e?.info?.error?.data?.data, e?.revert?.data];
  for (const c of cands) {
    if (typeof c === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(c)) return c;
    if (c && typeof c === 'object' && typeof c.data === 'string' && /^0x[0-9a-fA-F]{8,}$/.test(c.data)) return c.data;
  }
  return null;
}

export function revertNameOf(e) {
  return errorNameFromData(revertDataOf(e)) || e?.revert?.name || null;
}

/**
 * What the chain recorded for a MINED transaction that succeeded, from the vault's own logs (other contracts are ignored).
 * Returns { recorded, events }. recorded is Blocked:<Reason>, Queued, Executed (also for an approval that paid), Rejected,
 * or the first vault event name, or Success when the vault logged nothing.
 */
export function classifyReceipt(receipt, vaultAddress) {
  const events = [];
  let moved = 0n; // tUSD8 base units that left the vault in this transaction
  for (const log of receipt.logs ?? []) {
    if (String(log.address).toLowerCase() !== String(vaultAddress).toLowerCase()) continue;
    let p; try { p = vaultIface.parseLog(log); } catch { continue; }
    if (!p) continue;
    events.push({ name: p.name, args: p.args });
    if (p.name === 'PaymentExecuted') moved += BigInt(p.args.amount);
  }
  const find = (n) => events.find((e) => e.name === n);
  let recorded;
  if (find('PaymentBlocked')) recorded = `Blocked:${BLOCK_REASONS[Number(find('PaymentBlocked').args.reason)] ?? find('PaymentBlocked').args.reason}`;
  else if (find('PaymentQueued')) recorded = 'Queued';
  else if (find('PaymentExecuted')) recorded = 'Executed';
  else if (find('PaymentRejected')) recorded = 'Rejected';
  else if (events.length) recorded = events[0].name;
  else recorded = 'Success';
  return { recorded, events: events.map((e) => e.name), moved };
}

/**
 * Re-derives the error name of a transaction that was mined as Reverted, by calling it again on the state before its block.
 * Returns { name } when it reverted with a known error, { name: 'no error' } when it did not revert there, or
 * { unsupported: true, why } when the node could not serve that state (a pruned node, no archive).
 */
export async function historicRevert(provider, tx, blockNumber) {
  const call = { from: tx.from, to: tx.to, data: tx.data, value: tx.value ?? 0n, gasLimit: tx.gasLimit, blockTag: Number(blockNumber) - 1 };
  try {
    await provider.call(call);
    return { name: 'no error' };
  } catch (e) {
    const name = revertNameOf(e);
    if (name) return { name };
    const msg = String(e?.shortMessage ?? e?.message ?? e).slice(0, 160);
    if (/execution reverted|revert/i.test(msg) && !/missing trie|header not found|state.*not available|pruned|unknown block|historical/i.test(msg)) return { name: 'reverted (no error data)' };
    return { unsupported: true, why: msg };
  }
}

/** Escape-safe short form of a hash for tables. */
export const short = (h) => (h && h !== '-' ? `${h.slice(0, 10)}...${h.slice(-6)}` : '-');
