// Revocation proof: read only. Shows, from vault events, when an owner turned an agent key off and that nothing
// was paid afterwards. Reads AgentRevoked for the agent, then every later PaymentBlocked (reason AgentRevoked) and
// every later PaymentExecuted, PaymentQueued or PaymentApproved of that agent. Chunked reads go through the LogReader.
import { getAddress, zeroPadValue } from 'ethers';
import { BLOCK_REASON } from './abi.js';
import { AppError } from './util.js';
import { sortLogs, logIndex } from './logs.js';

const REVOKED_REASON_INDEX = BLOCK_REASON.indexOf('AgentRevoked');
const after = (a, b) => a.blockNumber > b.blockNumber || (a.blockNumber === b.blockNumber && a.logIndex > b.logIndex);
const plural = (n, one, many) => (n === 1 ? one : many);

export function verdictText({ blockNumber, blocked, mined }) {
  const b = `${blocked} later ${plural(blocked, 'attempt was', 'attempts were')} blocked`;
  const m = `${mined} later ${plural(mined, 'payment', 'payments')} mined`;
  const base = `Revoked at block ${blockNumber}, ${b}, ${m}.`;
  return mined > 0 ? `${base} This should not happen. Look at the transactions listed under laterMined.` : base;
}

/**
 * @param {object} o
 * @param {import('./vault.js').VaultClient} o.vault
 * @param {import('./rpc.js').Rpc} o.rpc
 * @param {{read: Function}} o.logReader
 * @param {string} o.agent
 * @param {string} o.explorer
 * @param {number} [o.fromBlock] first block to look at (the vault's deploy block when known)
 */
export async function revocationProof({ vault, rpc, logReader, agent, explorer, fromBlock = 0 }) {
  let who;
  try {
    who = getAddress(String(agent).toLowerCase());
  } catch {
    throw new AppError('invalid_request', 'agent must be a valid address, for example ?agent=0x1234...');
  }
  const link = (tx) => (tx ? `${String(explorer).replace(/\/$/, '')}/tx/${tx}` : null);
  const ev = (n) => vault.iface.getEvent(n).topicHash;
  const agentTopic = zeroPadValue(who, 32).toLowerCase();
  const head = await rpc.getBlockNumber();
  const timeOf = async (bn) => {
    const b = await rpc.getBlock(bn);
    return b?.timestamp ? new Date(Number(b.timestamp) * 1000).toISOString().replace(/\.\d{3}Z$/, 'Z') : null;
  };
  const read = async (topics, from) => sortLogs((await logReader.read({ address: vault.address, topics, fromBlock: from, toBlock: head })).logs);
  const parse = (l) => vault.iface.parseLog({ topics: [...l.topics], data: l.data });
  const pos = (l) => ({ blockNumber: Number(l.blockNumber), logIndex: logIndex(l) });

  // 1. when was it revoked (AgentRevoked(owner indexed, agent indexed))
  const revoked = (await read([ev('AgentRevoked'), null, agentTopic], fromBlock)).filter((l) => parse(l)?.name === 'AgentRevoked');
  if (revoked.length === 0) {
    return { agent: who, vault: vault.address, status: 'not_revoked', revoked: null, laterBlocked: [], laterMined: [], counts: { laterBlocked: 0, laterMined: 0 }, readBlocks: { from: fromBlock, to: head }, verdict: `No revocation of this agent was found on this vault in blocks ${fromBlock} to ${head}.` };
  }
  const first = revoked[0];
  const at = pos(first);
  const owner = getAddress(parse(first).args.owner);

  // 2. everything after it for this agent and owner
  const blockedLogs = await read([ev('PaymentBlocked'), null, agentTopic], at.blockNumber);
  const laterBlocked = [];
  for (const l of blockedLogs) {
    const p = parse(l);
    if (!p || p.name !== 'PaymentBlocked' || getAddress(p.args.owner) !== owner || Number(p.args.reason) !== REVOKED_REASON_INDEX || !after(pos(l), at)) continue;
    laterBlocked.push({ ...pos(l), txHash: l.transactionHash, time: await timeOf(Number(l.blockNumber)), payee: getAddress(p.args.payee), amount: p.args.amount.toString(), explorerUrl: link(l.transactionHash) });
  }
  const paidLogs = await read([[ev('PaymentExecuted'), ev('PaymentQueued')], null, null, agentTopic], at.blockNumber);
  const laterMined = [];
  for (const l of paidLogs) {
    const p = parse(l);
    // a queued payment is not money moving. Only Executed counts here, Queued ones are checked at approval below.
    if (!p || p.name !== 'PaymentExecuted' || getAddress(p.args.owner) !== owner || !after(pos(l), at)) continue;
    laterMined.push({ ...pos(l), kind: 'PaymentExecuted', txHash: l.transactionHash, time: await timeOf(Number(l.blockNumber)), payee: getAddress(p.args.payee), amount: p.args.amount.toString(), explorerUrl: link(l.transactionHash) });
  }
  // an approval after the revocation of a payment this agent queued would also be money moving
  const approvals = await read([ev('PaymentApproved'), null, zeroPadValue(owner, 32).toLowerCase()], at.blockNumber);
  for (const l of approvals) {
    const p = parse(l);
    if (!p || p.name !== 'PaymentApproved' || !after(pos(l), at)) continue;
    let r;
    try {
      r = await vault.getReceipt(p.args.receiptId);
    } catch {
      continue;
    }
    if (getAddress(r.agent) === who) laterMined.push({ ...pos(l), kind: 'PaymentApproved', txHash: l.transactionHash, time: await timeOf(Number(l.blockNumber)), payee: getAddress(r.payee), amount: r.amount, explorerUrl: link(l.transactionHash) });
  }
  laterMined.sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
  const counts = { laterBlocked: laterBlocked.length, laterMined: laterMined.length };
  return {
    agent: who,
    vault: vault.address,
    status: 'revoked',
    revoked: { owner, blockNumber: at.blockNumber, time: await timeOf(at.blockNumber), txHash: first.transactionHash, explorerUrl: link(first.transactionHash) },
    laterBlocked,
    laterMined,
    counts,
    readBlocks: { from: fromBlock, to: head },
    verdict: verdictText({ blockNumber: at.blockNumber, blocked: counts.laterBlocked, mined: counts.laterMined }),
  };
}

/** Plain text for the script. */
export function formatProof(r) {
  const lines = [`Agent ${r.agent}`, `Vault ${r.vault}`, ''];
  if (r.status === 'not_revoked') return [...lines, r.verdict, ''].join('\n');
  lines.push(`Revoked by owner ${r.revoked.owner} at block ${r.revoked.blockNumber}${r.revoked.time ? ` (${r.revoked.time})` : ''}`, `  ${r.revoked.txHash}`, `  ${r.revoked.explorerUrl}`, '');
  lines.push(`Later attempts that the vault blocked (${r.counts.laterBlocked}):`);
  for (const b of r.laterBlocked) lines.push(`  block ${b.blockNumber}  ${b.txHash}`, `    ${b.explorerUrl}`);
  if (r.laterBlocked.length === 0) lines.push('  none');
  lines.push('', `Later payments mined (${r.counts.laterMined}):`);
  for (const m of r.laterMined) lines.push(`  block ${m.blockNumber}  ${m.kind}  ${m.txHash}`, `    ${m.explorerUrl}`);
  if (r.laterMined.length === 0) lines.push('  none');
  lines.push('', `Verdict: ${r.verdict}`, `Read blocks ${r.readBlocks.from} to ${r.readBlocks.to}. Read only, nothing was sent.`, '');
  return lines.join('\n');
}
