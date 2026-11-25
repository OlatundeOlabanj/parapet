// A fake QDay node and a fake wallet that speak real JSON-RPC and EIP-1193, so js/live.js can be exercised
// with the real ethers library. The behaviour of the vault comes from js/mock.js, which is checked against the
// .sol files elsewhere. This is NOT a real chain: it proves encoding, decoding, paging, error mapping and the
// order of wallet calls, not how the deployed contracts or the real RPC behave.
import http from 'node:http';
import { createRequire } from 'node:module';
import { Interface } from 'ethers';

const require = createRequire(import.meta.url);
globalThis.Core = require('../../js/core.js');
const Core = globalThis.Core;
const Mock = require('../../js/mock.js');
const Abi = require('../../js/abi.js');
const vaultI = new Interface(Abi.VAULT), regI = new Interface(Abi.REGISTRY), tokI = new Interface(Abi.ERC20);
const REASONS = Core.BLOCK_REASONS, STATUS = Abi.PAYMENT_STATUS;
const WRITES = new Set(['deposit', 'withdraw', 'setAgent', 'updateRules', 'revokeAgent', 'setPayeeAllowed', 'approvePayment', 'rejectPayment', 'approve']);
const hex = n => '0x' + BigInt(n).toString(16);
const z32 = n => '0x' + BigInt(n).toString(16).padStart(64, '0');

export async function createFakeChain(opts = {}) {
  const M = Mock.create({ latency: 0, stepDelay: 0 }), S = M._state();
  const A = { vault: M.info.vault, registry: M.info.registry, token: M.info.token, owner: M.info.demoOwner, agent: M.info.demoAgent };
  const stats = { logRanges: [], rejectedRanges: 0, nodeMethods: [], walletCalls: [], sent: [] };
  const txs = {}, W = { chain: opts.walletChain || '0xabe5', account: opts.account || A.owner, rejectNext: false };

  function revertError(e) {
    const data = ['InvalidRules', 'UnknownAgent', 'AgentAlreadyRevoked', 'InsufficientVaultBalance', 'UnknownReceipt', 'NotPending', 'ApprovalExpired', 'SignatureExpired', 'BadSignature'].includes(e.code) ? vaultI.encodeErrorResult(e.code, [])
      : e.code === 'ApprovalBlocked' ? vaultI.encodeErrorResult('ApprovalBlocked', [REASONS.indexOf(e.args.reason)]) : '0x';
    return { code: 3, message: 'execution reverted', data };
  }
  function blockTimeOf(n) { const e = S.events.find(x => x.blockNumber === n); return e ? e.time : Math.floor(Date.now() / 1000); }
  function logFor(e, iface, address) {
    const f = iface.getEvent(e.name);
    const values = f.inputs.map(i => i.name === 'reason' ? REASONS.indexOf(e.args.reason) : e.args[i.name]);
    const { topics, data } = iface.encodeEventLog(f, values);
    return { address, topics, data, blockNumber: hex(e.blockNumber), transactionHash: e.txHash, transactionIndex: '0x0', blockHash: z32(e.blockNumber), logIndex: hex(e.logIndex), removed: false };
  }
  function getLogs(f) {
    const from = Number(BigInt(f.fromBlock)), to = Number(BigInt(f.toBlock));
    stats.logRanges.push([from, to]); (stats.logCalls = stats.logCalls || []).push({ from, to, address: String(f.address).toLowerCase() });
    if (to - from + 1 > 1000) { stats.rejectedRanges++; throw { code: -32000, message: 'query exceeds the maximum block range of 1000' }; }
    const addr = String(f.address).toLowerCase();
    const inRange = e => e.blockNumber >= from && e.blockNumber <= to;
    if (addr === A.vault.toLowerCase()) return S.events.filter(e => inRange(e) && vaultI.getEvent(e.name)).map(e => logFor(e, vaultI, A.vault));
    if (addr === A.registry.toLowerCase()) return S.events.filter(e => inRange(e) && e.name === 'PayeeRegistered').map(e => logFor(e, regI, A.registry));
    return [];
  }
  const tup = t => ({ owner: t[0], payee: t[1], amount: t[2].toString(), payeeNameHash: t[3], invoiceId: t[4], reasonHash: t[5], idempotencyKey: t[6] });
  async function apply(from, to, data) {
    const toL = to.toLowerCase();
    if (toL === A.token.toLowerCase()) { const p = tokI.parseTransaction({ data }); if (p.name === 'approve') return M.approveToken(from, p.args[1].toString()); throw new Error('unexpected token call ' + p.name); }
    const p = vaultI.parseTransaction({ data }), a = p.args, r = x => ({ dailyBudget: x[0].toString(), perPaymentCap: x[1].toString(), approvalThreshold: x[2].toString(), expiry: x[3].toString() });
    switch (p.name) {
      case 'deposit': return M.deposit(from, a[0].toString());
      case 'withdraw': return M.withdraw(from, a[0].toString());
      case 'setAgent': return M.setAgent(from, a[0], r(a[1]));
      case 'updateRules': return M.updateRules(from, a[0], r(a[1]));
      case 'revokeAgent': return M.revokeAgent(from, a[0]);
      case 'setPayeeAllowed': return M.setPayeeAllowed(from, a[0], a[1], a[2]);
      case 'approvePayment': return M.approvePayment(from, a[0]);
      case 'rejectPayment': return M.rejectPayment(from, a[0]);
      default: throw new Error('unexpected vault call ' + p.name);
    }
  }
  async function ethCall(tx) {
    const to = tx.to.toLowerCase(), data = tx.data || tx.input, from = tx.from || A.owner;
    const isToken = to === A.token.toLowerCase(), iface = isToken ? tokI : vaultI, p = iface.parseTransaction({ data }), a = p.args;
    if (WRITES.has(p.name)) { // dry run: apply, then roll the state back
      const snap = structuredClone(S);
      try { await apply(from, tx.to, data); } finally { for (const k of Object.keys(S)) delete S[k]; Object.assign(S, structuredClone(snap)); }
      return p.name === 'approve' ? tokI.encodeFunctionResult('approve', [true]) : '0x';
    }
    const o = (fn, v) => iface.encodeFunctionResult(fn, v);
    if (isToken) { const w = await M.walletToken(a[0]); return o(p.name, [BigInt(p.name === 'balanceOf' ? w.balance : w.allowance)]); }
    switch (p.name) {
      case 'APPROVAL_WINDOW': return o('APPROVAL_WINDOW', [86400n]);
      case 'balanceOf': return o('balanceOf', [BigInt(await M.balanceOf(a[0]))]);
      case 'getAgent': { const g = await M.getAgent(a[0], a[1]), r = g.rules; return o('getAgent', [[BigInt(r.dailyBudget), BigInt(r.perPaymentCap), BigInt(r.approvalThreshold), BigInt(r.expiry)], g.exists, g.revoked]); }
      case 'spentToday': return o('spentToday', [BigInt(await M.spentToday(a[0], a[1]))]);
      case 'isPayeeAllowed': return o('isPayeeAllowed', [await M.isPayeeAllowed(a[0], a[1], a[2])]);
      case 'receiptIdFor': return o('receiptIdFor', [M.receiptIdFor(a[0], a[1])]);
      case 'getReceipt': { const r = await M.getReceipt(a[0]); return o('getReceipt', [[r.owner, r.agent, r.payee, BigInt(r.amount), STATUS.indexOf(r.status), BigInt(r.createdAt), BigInt(r.executedAt), r.payeeNameHash, r.invoiceId, r.reasonHash]]); }
      case 'previewPay': { const e = await M.previewPay(a[0], tup(a[1])); return o('previewPay', [STATUS.indexOf(e.status), REASONS.indexOf(e.reason)]); }
      default: throw new Error('unexpected read ' + p.name);
    }
  }
  const header = n => ({ number: hex(n), hash: z32(n), parentHash: z32(n - 1), timestamp: hex(blockTimeOf(n)), nonce: '0x0000000000000000', difficulty: '0x0', gasLimit: '0x1c9c380', gasUsed: '0x0', miner: '0x' + '0'.repeat(40), extraData: '0x', transactions: [], baseFeePerGas: null });
  async function rpc(method, params) {
    switch (method) {
      case 'eth_chainId': return '0xabe5';
      case 'net_version': return '44005';
      case 'eth_blockNumber': return hex(S.block);
      case 'eth_getBlockByNumber': return header(params[0] === 'latest' ? S.block : Number(BigInt(params[0])));
      case 'eth_getLogs': return getLogs(params[0]);
      case 'eth_call': return ethCall(params[0]);
      case 'eth_estimateGas': await ethCall(params[0]); return '0x30d40';
      case 'eth_gasPrice': return '0x3b9aca00';
      case 'eth_getTransactionCount': return '0x1';
      case 'eth_getBalance': return '0xde0b6b3a7640000';
      case 'eth_getTransactionByHash': { const t = txs[params[0]]; return t ? { hash: params[0], blockNumber: hex(S.block), blockHash: z32(S.block), transactionIndex: '0x0', from: t.from, to: t.to, input: t.data, nonce: '0x1', gas: '0x30d40', gasPrice: '0x3b9aca00', value: '0x0', type: '0x0', chainId: '0xabe5', v: '0x1b', r: '0x' + '11'.repeat(32), s: '0x' + '22'.repeat(32) } : null; }
      case 'eth_getTransactionReceipt': { const t = txs[params[0]]; return t ? { transactionHash: params[0], blockNumber: hex(S.block), blockHash: z32(S.block), transactionIndex: '0x0', from: t.from, to: t.to, contractAddress: null, cumulativeGasUsed: '0x5208', gasUsed: '0x5208', effectiveGasPrice: '0x3b9aca00', logsBloom: '0x' + '0'.repeat(512), logs: [], status: '0x1', type: '0x0' } : null; }
      default: throw { code: -32601, message: 'the method ' + method + ' does not exist' };
    }
  }
  const srv = http.createServer((req, res) => {
    res.setHeader('access-control-allow-origin', '*'); res.setHeader('access-control-allow-headers', 'content-type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    let body = ''; req.on('data', c => body += c); req.on('end', async () => {
      const j = JSON.parse(body); const one = async q => { stats.nodeMethods.push(q.method); try { return { jsonrpc: '2.0', id: q.id, result: await rpc(q.method, q.params || []) }; } catch (e) { return { jsonrpc: '2.0', id: q.id, error: e.code === 3 || e.code === -32000 || e.code === -32601 ? e : (e.code === undefined && e.message ? (e.name === 'VaultRevert' ? revertError(e) : { code: -32603, message: String(e.message) }) : e) }; } };
      const out = Array.isArray(j) ? await Promise.all(j.map(one)) : await one(j);
      res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(out));
    });
  });
  await new Promise(r => srv.listen(0, '127.0.0.1', r));
  const url = 'http://127.0.0.1:' + srv.address().port;

  // EIP-1193 wallet: sends go through the same model, after the node's own checks
  const ethereum = {
    async request({ method, params = [] }) {
      stats.walletCalls.push(method);
      if (method === 'eth_chainId') return W.chain;
      if (method === 'eth_accounts' || method === 'eth_requestAccounts') return [W.account];
      if (method === 'eth_sendTransaction') {
        if (W.rejectNext) { W.rejectNext = false; throw { code: 4001, message: 'User rejected the request.' }; }
        const t = params[0]; stats.sent.push(t);
        try { const out = await apply(t.from || W.account, t.to, t.data || t.input); txs[out.txHash] = { from: t.from || W.account, to: t.to, data: t.data || t.input }; return out.txHash; }
        catch (e) { if (e.name === 'VaultRevert') throw revertError(e); throw e; }
      }
      try { return await rpc(method, params); } catch (e) { if (e.name === 'VaultRevert') throw revertError(e); throw e; }
    }
  };
  /* A fake explorer in the Blockscout etherscan style: getLogs with no block range cap, pages of at most 1,000, optional lag.
     mode: ok | empty | garbage | error | down. */
  async function explorer(opts = {}) {
    const o = { mode: 'ok', lag: 0, max: 1000, ...opts }, calls = [];
    const xs = http.createServer((req, res) => {
      res.setHeader('access-control-allow-origin', '*'); if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
      const u = new URL(req.url, 'http://x'); calls.push(req.url);
      const send = (st, body, raw) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(raw ? body : JSON.stringify(body)); };
      if (o.mode === 'error') return send(500, { message: 'boom' });
      if (o.mode === 'garbage') return send(200, 'this is not json', true);
      if (o.mode === 'empty') return send(200, { status: '0', message: 'No logs found', result: [] });
      const addr = u.searchParams.get('address').toLowerCase(), from = Number(u.searchParams.get('fromBlock')), top = S.block - o.lag;
      const evs = S.events.filter(e => e.blockNumber >= from && e.blockNumber <= top).sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
      const rows = (addr === A.vault.toLowerCase() ? evs.filter(e => vaultI.getEvent(e.name)).map(e => ({ e, l: logFor(e, vaultI, A.vault) })) : addr === A.registry.toLowerCase() ? evs.filter(e => e.name === 'PayeeRegistered').map(e => ({ e, l: logFor(e, regI, A.registry) })) : []).slice(0, o.max)
        .map(({ e, l }) => ({ address: l.address, topics: l.topics, data: l.data, blockNumber: l.blockNumber, timeStamp: hex(e.time), transactionHash: l.transactionHash, logIndex: l.logIndex, transactionIndex: '0x0' }));
      send(200, rows.length ? { status: '1', message: 'OK', result: rows } : { status: '0', message: 'No logs found', result: [] });
    });
    if (o.mode !== 'down') await new Promise(r => xs.listen(0, '127.0.0.1', r));
    return { url: o.mode === 'down' ? 'http://127.0.0.1:1' : 'http://127.0.0.1:' + xs.address().port, calls, opts: o, close: () => new Promise(r => (o.mode === 'down' ? r() : xs.close(r))) };
  }
  return { M, S, A, url, wallet: W, ethereum, stats, explorer, close: () => new Promise(r => srv.close(r)) };
}
