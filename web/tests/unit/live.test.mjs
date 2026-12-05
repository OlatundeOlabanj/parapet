// js/live.js against a fake node and a fake wallet that speak real JSON-RPC. See helpers/fakechain.mjs for
// what this does and does not prove. It does NOT prove anything about the deployed contracts or the real RPC.
import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import * as ethers from 'ethers';
import { createFakeChain } from '../helpers/fakechain.mjs';

const require = createRequire(import.meta.url);
const Core = globalThis.Core;
const Live = require('../../js/live.js');

function cfgFor(c, extra = {}) {
  return { mode: 'live', engineUrl: 'http://127.0.0.1:1', merchantUrl: 'http://127.0.0.1:1', chain: { chainId: 44005, chainIdHex: '0xabe5', name: 'QDay Aevum Testnet', rpc: c.url, explorer: 'https://explorer-test.qday.info', nativeSymbol: 'tQDAY' },
    token: { address: c.A.token, decimals: 6, symbol: 'tUSD8' }, vault: { address: c.A.vault, deployBlock: 999000 }, registry: { address: c.A.registry, deployBlock: 999000 }, ...extra };
}
async function setup(opts) {
  const c = await createFakeChain(opts);
  globalThis.ethereum = c.ethereum;
  const live = Live.create(cfgFor(c), { ethers });
  return { c, live, M: c.M, O: c.A.owner, G: c.A.agent };
}
const rejects = async (p, code) => { try { await p; } catch (e) { assert.equal(e.code, code, String(e.code) + ' ' + e.message); return e; } assert.fail('expected ' + code); };

test('start-up refuses to run without the library or the addresses, in plain words', () => {
  assert.throws(() => Live.create({ vault: {}, registry: {}, chain: {}, token: {} }, { ethers: null }), /wallet library did not load/);
  assert.throws(() => Live.create({ vault: { address: null }, registry: { address: null }, chain: {}, token: {} }, { ethers }), /needs the vault and registry addresses/);
});

test('reads agree with the vault: balance, agent, spent, receipt, preview, allowlist, wallet token', async () => {
  const { c, live, M, O, G } = await setup();
  try {
    assert.equal(await live.balanceOf(O), await M.balanceOf(O));
    assert.deepEqual(await live.getAgent(O, G), await M.getAgent(O, G));
    assert.equal(await live.spentToday(O, G), await M.spentToday(O, G));
    assert.deepEqual(await live.walletToken(O), await M.walletToken(O));
    assert.equal(await live.isPayeeAllowed(O, G, c.A.owner), await M.isPayeeAllowed(O, G, c.A.owner));
    assert.equal(live.receiptIdFor(O, '0x' + 'ab'.repeat(32)), M.receiptIdFor(O, '0x' + 'ab'.repeat(32)));
    const ev = await M.getEvents(O), ex = ev.find(e => e.name === 'PaymentExecuted'), q = ev.find(e => e.name === 'PaymentQueued');
    assert.deepEqual(await live.getReceipt(ex.args.receiptId), await M.getReceipt(ex.args.receiptId));
    assert.equal((await live.getReceipt(q.args.receiptId)).status, 'Pending');
    const req = { owner: O, payee: Mock_C().ACME, amount: '100000', payeeNameHash: Core.nameHash('Acme Data Ltd'), invoiceId: '0x' + '1'.repeat(64), reasonHash: '0x' + '2'.repeat(64), idempotencyKey: '0x' + '3'.repeat(64) };
    assert.deepEqual(await live.previewPay(G, req), await M.previewPay(G, req));
    assert.deepEqual(await live.previewPay(G, { ...req, payee: Mock_C().ATTACKER }), { status: 'None', reason: 'PayeeNotAllowed' });
    assert.deepEqual(await live.getAllowlist(O, G), await M.getAllowlist(O, G));
    assert.deepEqual(await live.getPayeeNames(), await M.getPayeeNames());
  } finally { await c.close(); }
});
function Mock_C() { return require('../../js/mock.js').constants; }

test('events decode to exactly what the vault emitted, with block times', async () => {
  const { c, live, M, O } = await setup();
  try {
    const want = await M.getEvents(O), got = await live.getEvents(O);
    const strip = e => ({ name: e.name, args: e.args, txHash: e.txHash, blockNumber: e.blockNumber, time: e.time, logIndex: e.logIndex });
    const w = want.filter(e => !['PayeeRegistered'].includes(e.name)).map(strip);
    assert.equal(w.length, 12, 'the seeded day has twelve vault events');
    assert.deepEqual(got.map(strip), w);
    assert.ok(new Set(got.map(e => e.name)).size >= 6);
    const agents = await live.getAgents(O); assert.deepEqual(agents, await M.getAgents(O));
  } finally { await c.close(); }
});

test('log reads are paged: at most 1,000 blocks per call, contiguous, never rejected, and only new blocks on refresh', async () => {
  const { c, live, O } = await setup();
  try {
    await live.getEvents(O); await live.getPayeeNames();
    const r = c.stats.logRanges;
    assert.ok(r.length >= 2);
    assert.equal(c.stats.rejectedRanges, 0, 'the node rejects ranges above 1,000 blocks like the real RPC');
    assert.ok(r.every(([a, b]) => b - a + 1 <= 1000));
    const vaultCalls = r.slice(0, r.length / 2);
    assert.equal(vaultCalls[0][0], 999000); for (let i = 1; i < vaultCalls.length; i++) assert.equal(vaultCalls[i][0], vaultCalls[i - 1][1] + 1);
    assert.equal(vaultCalls.at(-1)[1], c.S.block);
    const n = r.length; await live.getEvents(O); assert.equal(c.stats.logRanges.length, n, 'no new blocks means no new log call');
    await live.approveToken(O, '100000'); await live.deposit(O, '100000');
    await live.getEvents(O);
    const fresh = c.stats.logRanges.slice(n); assert.ok(fresh.length >= 1 && fresh[0][0] > c.S.block - 5, 'only the new blocks are read');
    assert.ok(!c.stats.nodeMethods.includes('eth_subscribe'));
  } finally { await c.close(); }
});

test('owner writes: dry run first, legacy type 0, balance changes, events appear', async () => {
  const { c, live, M, O, G } = await setup();
  try {
    const q = (await live.getEvents(O)).filter(e => e.name === 'PaymentQueued');
    const bal0 = BigInt(await live.balanceOf(O)), amt = BigInt(q[0].args.amount);
    const out = await live.approvePayment(O, q[0].args.receiptId);
    assert.match(out.txHash, /^0x[0-9a-f]{64}$/);
    assert.equal(BigInt(await live.balanceOf(O)), bal0 - amt);
    assert.equal((await live.getReceipt(q[0].args.receiptId)).status, 'Executed');
    const sent = c.stats.sent.at(-1); assert.equal(sent.type, '0x0', 'legacy transaction');
    const calls = c.stats.walletCalls, i = calls.lastIndexOf('eth_sendTransaction');
    assert.ok(calls.slice(0, i).includes('eth_call'), 'a dry run happens before the wallet is asked to send');
    assert.ok((await live.getEvents(O)).some(e => e.name === 'PaymentApproved' && e.args.receiptId === q[0].args.receiptId));
    // live revoke, as the task asks
    await live.revokeAgent(O, G);
    assert.equal((await live.getAgent(O, G)).revoked, true);
    assert.ok((await live.getEvents(O)).some(e => e.name === 'AgentRevoked'));
    const rej = (await live.getEvents(O)).filter(e => e.name === 'PaymentQueued')[1];
    await live.rejectPayment(O, rej.args.receiptId); assert.equal((await live.getReceipt(rej.args.receiptId)).status, 'Rejected');
  } finally { await c.close(); }
});

test('reverts become plain codes before the wallet prompt opens', async () => {
  const { c, live, O, G } = await setup();
  try {
    const sentBefore = () => c.stats.sent.length, now = Math.floor(Date.now() / 1000);
    const bad = { dailyBudget: '3000000', perPaymentCap: '4000000', approvalThreshold: '500000', expiry: String(now + 999) };
    await rejects(live.updateRules(O, G, bad), 'InvalidRules');
    await rejects(live.withdraw(O, '999000000000'), 'InsufficientVaultBalance');
    await rejects(live.approvePayment(O, '0x' + '12'.repeat(32)), 'UnknownReceipt');
    assert.equal(sentBefore(), 0, 'the wallet was never asked to send a transaction that would revert');
    await live.revokeAgent(O, G);
    const q = (await live.getEvents(O)).find(e => e.name === 'PaymentQueued');
    const e = await rejects(live.approvePayment(O, q.args.receiptId), 'ApprovalBlocked');
    assert.equal(e.args.reason, 'AgentRevoked');
    const now2 = Math.floor(Date.now() / 1000);
    await rejects(live.setAgent(O, G, { dailyBudget: '3000000', perPaymentCap: '1000000', approvalThreshold: '500000', expiry: String(now2 + 999) }), 'AgentAlreadyRevoked');
  } finally { await c.close(); }
});

test('wallet problems are plain: closed request, wrong network, wrong account, no wallet', async () => {
  const { c, live, O } = await setup();
  try {
    c.wallet.rejectNext = true; const e = await rejects(live.revokeAgent(O, c.A.agent), 4001); assert.match(e.message, /closed the wallet request/);
    c.wallet.chain = '0x1'; const w = await rejects(live.deposit(O, '1'), 'WRONG_NETWORK'); assert.match(w.message, /Switch to QDay Aevum Testnet on the Connect screen/);
    c.wallet.chain = '0xabe5'; c.wallet.account = '0x' + '5'.repeat(40); await rejects(live.deposit(O, '1'), 'WRONG_ACCOUNT');
    const saved = globalThis.ethereum; delete globalThis.ethereum; await rejects(live.deposit(O, '1'), 'NO_WALLET'); globalThis.ethereum = saved;
  } finally { await c.close(); }
});

test('engine calls use the exact paths and bodies of engine/API.md, and failures are plain', async () => {
  const seen = [], http = await import('node:http'), http2 = http;
  const srv = http.createServer((req, res) => { let b = ''; req.on('data', d => b += d); req.on('end', () => {
    seen.push([req.method, req.url, b ? JSON.parse(b) : null]);
    const send = (s, o) => { res.writeHead(s, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
    if (req.url.startsWith('/api/payments?')) return send(200, [{ idempotencyKey: '0xkey', receiptId: '0xrid', reason: 'Buying the weekly brief' }]);
    if (req.url === '/api/redteam/run') return send(501, { error: { code: 'not_available', message: 'The runner is not attached.', simulated: false } });
    if (req.url === '/api/catalog') return send(200, { resources: [{ id: 'market-brief', title: 'Weekly market brief', amount: '0.10' }] });
    send(200, { ok: true });
  }); });
  await new Promise(r => srv.listen(0, '127.0.0.1', r)); const base = 'http://127.0.0.1:' + srv.address().port;
  const c = await createFakeChain(); globalThis.ethereum = c.ethereum;
  try {
    const live = Live.create(cfgFor(c, { engineUrl: base, merchantUrl: base }), { ethers });
    await live.health(); await live.config(); await live.checkPayee('Acme Data Ltd', '0x' + '3'.repeat(40)); await live.setChaos({ enabled: true, mode: 'drop_after_broadcast' });
    await live.startRun({ owner: c.A.owner, resource: 'market-brief', hostile: true }); await live.getRun('run-1'); await live.getPayment('0xabc'); await live.attacks();
    assert.deepEqual((await live.catalog()).resources[0], { id: 'market-brief', title: 'Weekly market brief', amount: '0.10' });
    const e = await rejects(live.runAttack('overspend', c.A.owner), 'not_available'); assert.equal(e.message, 'The runner is not attached.');
    assert.deepEqual(seen.map(s => s[0] + ' ' + s[1]), ['GET /api/health', 'GET /api/config', 'GET /api/payee/check?name=Acme%20Data%20Ltd&address=0x' + '3'.repeat(40), 'POST /api/chaos', 'POST /api/agent/runs', 'GET /api/agent/runs/run-1', 'GET /api/payments/0xabc', 'GET /api/redteam/attacks', 'GET /api/catalog', 'POST /api/redteam/run']);
    assert.deepEqual(seen[3][2], { enabled: true, mode: 'drop_after_broadcast' });
    assert.deepEqual(seen[4][2], { owner: c.A.owner, merchantUrl: base, resource: 'market-brief', hostile: true });
    assert.deepEqual(seen[9][2], { attack: 'overspend', owner: c.A.owner });
    globalThis.Api = { owner: () => c.A.owner };
    assert.deepEqual(await live.getNote('0xrid'), { reason: 'Buying the weekly brief', payeeName: null });
    assert.deepEqual(await live.getNote('0xkey'), { reason: 'Buying the weekly brief', payeeName: null });
    assert.equal(await live.getNote('0xnone'), null);
    const down = Live.create(cfgFor(c, { engineUrl: 'http://127.0.0.1:1' }), { ethers });
    const u = await rejects(down.health(), 'unreachable'); assert.match(u.message, /not reachable\. Start it, or check the address in web\/config\.js/);
    assert.equal(await down.getNote('0xrid'), null, 'a missing engine means no reason sentence, not a crash');
    const odd = http2.createServer((q, r) => { r.writeHead(200, { 'content-type': 'application/json' }); r.end('{"status":"ok"}'); }); await new Promise(r => odd.listen(0, '127.0.0.1', r));
    const weird = Live.create(cfgFor(c, { engineUrl: 'http://127.0.0.1:' + odd.address().port }), { ethers });
    assert.equal(await weird.getNote('0xrid'), null, 'an answer that is not a list means no notes, not a crash');
    assert.equal(await weird.getNote('0xrid'), null, 'and the next call still works, nothing is left stuck');
    await new Promise(r => odd.close(r));
  } finally { delete globalThis.Api; await c.close(); await new Promise(r => srv.close(r)); }
});

test('recentScanner reads newest first, at most 1,000 blocks per call, resumes, and ends at the deploy block with every event', async () => {
  const { c, live, M, O } = await setup();
  try {
    c.S.block += 2500;
    await M.submitPayment({ owner: O, payee: '0x' + '9'.repeat(40), amount: '10000', payeeName: 'x', reason: 'late' });
    const sc = live.recentScanner(), pages = [];
    for (let i = 0; i < 20; i++) { const r = await sc.next(); pages.push(r); if (r.done) break; }
    assert.ok(pages.at(-1).done && pages.length >= 4, 'it took several pages');
    assert.equal(pages[0].to, c.S.block, 'the first page ends at the tip');
    assert.ok(pages.every(p => p.to - p.from + 1 <= 1000) && c.stats.rejectedRanges === 0);
    for (let i = 1; i < pages.length - 1; i++) assert.equal(pages[i].to, pages[i - 1].from - 1, 'pages are contiguous going backwards');
    assert.equal(pages.at(-1).from, 999000, 'the last page starts at the deploy block');
    const all = pages.flatMap(p => p.events);
    assert.ok(all.every((e, i) => i === 0 || all[i - 1].blockNumber > e.blockNumber || (all[i - 1].blockNumber === e.blockNumber && all[i - 1].logIndex >= e.logIndex)), 'newest first');
    const want = (await M.getEvents(O)).filter(e => e.name !== 'PayeeRegistered');
    assert.equal(all.length, want.length);
    assert.deepEqual((await sc.next()), { events: [], done: true, tip: pages[0].tip, deploy: 999000 }, 'asking again after the end is harmless');
  } finally { await c.close(); }
});

async function bigChain(n = 1250) {
  const c = await createFakeChain(); globalThis.ethereum = c.ethereum;
  for (let i = 0; i < n; i++) await c.M.submitPayment({ owner: c.A.owner, payee: '0x' + '9'.repeat(40), amount: '10000', payeeName: 'Spam', reason: 'noise' + i });
  return c;
}
const liveWith = (c, x, extra = {}) => Live.create({ ...cfgFor(c, extra), chain: { ...cfgFor(c).chain, explorerApi: x.url } }, { ethers });
const names = evs => evs.map(e => e.name + ':' + e.txHash + ':' + e.logIndex).sort();

test('explorer first: the whole history of 1,250+ events in a few calls, the newest blocks filled over RPC despite explorer lag', async () => {
  const c = await bigChain(), x = await c.explorer({ lag: 3 });
  try {
    const live = liveWith(c, x), sc = live.recentScanner(), first = await sc.next();
    assert.ok(first.partial && !first.done && first.events.length > 1200, 'the explorer history comes back first, before the RPC fill');
    const r = await sc.next();
    r.events = first.events.concat(r.events).sort((a, b) => b.blockNumber - a.blockNumber || b.logIndex - a.logIndex);
    const want = (await c.M.getEvents(c.A.owner)).filter(e => e.name !== 'PayeeRegistered');
    assert.ok(want.length > 1250);
    assert.equal(r.via, 'explorer'); assert.ok(r.done, 'the second step completes the history');
    assert.deepEqual(names(r.events), names(want), 'every event, including the ones the explorer had not indexed yet');
    assert.ok(r.explorerCalls >= 2 && r.explorerCalls <= 3, 'explorer calls: ' + r.explorerCalls);
    assert.ok(r.rpcCalls >= 1 && r.rpcCalls <= 2, 'rpc calls: ' + r.rpcCalls);
    assert.ok(c.stats.logRanges.every(([a, b]) => b - a + 1 <= 1000) && c.stats.rejectedRanges === 0, 'every RPC call stayed within 1,000 blocks');
    assert.ok(r.events.every((e, i) => i === 0 || r.events[i - 1].blockNumber >= e.blockNumber), 'newest first');
    assert.ok(r.events.every(e => Number.isInteger(e.time) && e.time > 1.7e9), 'block times come from the explorer');
    const rpcOnly = Live.create(cfgFor(c), { ethers }); const full = []; const s2 = rpcOnly.recentScanner(); let n = 0; while (n++ < 30) { const p = await s2.next(); full.push(...p.events); if (p.done) break; }
    assert.deepEqual(names(full), names(want), 'RPC paging alone reaches the same events, in many more calls');
    assert.ok(c.stats.logCalls.length > 3);
  } finally { await x.close(); await c.close(); }
});

test('the explorer being down, empty, broken or off falls back to RPC paging and still gets the right events', async () => {
  const c = await createFakeChain(); globalThis.ethereum = c.ethereum; c.S.block += 1500;
  await c.M.submitPayment({ owner: c.A.owner, payee: '0x' + '9'.repeat(40), amount: '10000', payeeName: 'x', reason: 'late' });
  const want = (await c.M.getEvents(c.A.owner)).filter(e => e.name !== 'PayeeRegistered');
  try {
    for (const mode of ['down', 'empty', 'garbage', 'error']) {
      const x = await c.explorer({ mode }), live = liveWith(c, x), sc = live.recentScanner(), got = []; let r, via;
      for (let i = 0; i < 20; i++) { r = await sc.next(); via = via || r.via; got.push(...r.events); if (r.done) break; }
      assert.equal(via, 'rpc', mode + ' falls back to RPC'); assert.deepEqual(names(got), names(want), mode);
      await x.close();
    }
    const off = Live.create({ ...cfgFor(c), chain: { ...cfgFor(c).chain, explorerApi: 'off' } }, { ethers }); const p = await off.recentScanner().next();
    assert.equal(p.via, 'rpc'); assert.equal(off.readerStats().explorerCalls, 0, 'off means no explorer call at all');
    assert.ok(c.stats.rejectedRanges === 0);
  } finally { await c.close(); }
});

test('forward reads (owner events, registry names) use the explorer first too', async () => {
  const c = await bigChain(1100), x = await c.explorer({ lag: 2 });
  try {
    const live = liveWith(c, x), ev = await live.getEvents(c.A.owner), want = (await c.M.getEvents(c.A.owner)).filter(e => e.name !== 'PayeeRegistered');
    assert.deepEqual(names(ev), names(want));
    assert.deepEqual(await live.getPayeeNames(), await c.M.getPayeeNames());
    const s = live.readerStats(); assert.ok(s.explorerCalls >= 3 && s.explorerCalls <= 4 && s.rpcLogCalls <= 4, JSON.stringify(s));
  } finally { await x.close(); await c.close(); }
});

test('approval window on the live path: the window is read from the vault, an expired approval is refused before the wallet opens, reject still goes through', async () => {
  const { c, live, M, O } = await setup();
  try {
    assert.equal(await live.approvalWindow(), 86400);
    const [q1, q2] = (await live.getEvents(O)).filter(e => e.name === 'PaymentQueued').map(e => e.args.receiptId);
    M.clockJump(86400);
    const e = await rejects(live.approvePayment(O, q1), 'ApprovalExpired');
    assert.equal(c.stats.sent.length, 0, 'the wallet was never asked to send an approval that would revert');
    const Core2 = globalThis.Core; assert.match(Core2.errorMessage(e.code), /24 hour window/);
    await live.rejectPayment(O, q2); assert.equal((await live.getReceipt(q2)).status, 'Rejected');
    assert.equal(c.stats.sent.length, 1);
  } finally { await c.close(); }
});
