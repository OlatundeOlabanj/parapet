import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { Wallet, getAddress } from '../../engine/src/eth.js';
import { Merchant } from '../src/merchant.js';
import { makeChain, payInput, OWNER, PAYEE, PAYEE_NAME } from '../../engine/test/helpers.js';
import { Rpc } from '../../engine/src/rpc.js';
import { VaultClient } from '../../engine/src/vault.js';
import { nameHash } from '../../engine/src/names.js';
import { reasonHash } from '../../engine/src/keys.js';

function setup(opts = {}) {
  const { provider, wallet } = makeChain();
  const rpc = new Rpc({ primary: provider });
  const vault = new VaultClient({ address: provider.vault.address, chainId: 44005, rpc });
  const clock = { t: 1_795_000_000_000, now() { return this.t; } };
  const merchant = new Merchant({
    vault,
    clock,
    config: { name: PAYEE_NAME, payee: PAYEE, chainId: 44005, token: provider.vault.tokenAddress, ttlSeconds: 600, ...opts },
  });
  /** Pays through the mock vault as the agent, like the engine would. Returns the receipt id. */
  const payDirect = ({ payee = PAYEE, name = PAYEE_NAME, amount = 250000n, invoiceId, key }) => {
    const input = payInput();
    const idempotencyKey = key ?? input.idempotencyKey;
    const out = provider.vault.pay(wallet.address, {
      owner: OWNER,
      payee,
      amount,
      payeeNameHash: nameHash(name),
      invoiceId,
      reasonHash: reasonHash('test'),
      idempotencyKey,
    });
    return { receiptId: out.receiptId, status: out.status, reason: out.reason };
  };
  const get = (path, receipt) => merchant.handle('GET', path, receipt ? { 'x-payment-receipt': receipt } : {});
  const invoiceFor = async (resource = 'market-brief') => (await get(`/api/data/${resource}`)).body.invoice;
  return { provider, wallet, vault, clock, merchant, payDirect, get, invoiceFor };
}

test('first request: 402 with an invoice in the documented shape', async () => {
  const { get, provider } = setup();
  const r = await get('/api/data/market-brief');
  assert.equal(r.status, 402);
  assert.deepEqual(r.body.error, { code: 'payment_required', message: 'Payment required to read this resource.', simulated: false });
  const inv = r.body.invoice;
  assert.deepEqual(
    Object.keys(inv).sort(),
    ['amount', 'chainId', 'expiresAt', 'invoiceId', 'memo', 'payee', 'payeeName', 'payeeNameHash', 'resource', 'token', 'vault'],
  );
  assert.match(inv.invoiceId, /^0x[0-9a-f]{64}$/);
  assert.equal(inv.amount, '250000');
  assert.equal(inv.chainId, 44005);
  assert.equal(inv.payee, PAYEE);
  assert.equal(inv.vault, provider.vault.address);
  assert.equal(inv.payeeName, 'Acme Data Ltd');
  assert.equal(inv.payeeNameHash, '0xd7eceaf5d5b0e28120ce7846ad94da61060eb6836ed27885b27058260315c64d', 'the vector hash for Acme Data Ltd');
  assert.equal(inv.expiresAt, 1_795_000_000 + 600);
  assert.equal(inv.memo, 'Weekly market brief');
  const again = (await get('/api/data/market-brief')).body.invoice;
  assert.notEqual(again.invoiceId, inv.invoiceId, 'invoice ids are random per request');
});

test('info, catalog, unknown resource, wrong method', async () => {
  const { merchant, get } = setup();
  const info = await get('/api/merchant/info');
  assert.equal(info.status, 200);
  assert.equal(info.body.payee, PAYEE);
  assert.equal(info.body.merchantName, 'Acme Data Ltd');
  const cat = await get('/api/catalog');
  assert.deepEqual(cat.body.resources[0], { id: 'market-brief', title: 'Weekly market brief', amount: '0.25' });
  assert.deepEqual(cat.body.resources.map((r) => r.amount), ['0.25', '0.1', '0.5'], 'tUSD8 units, all at or below 1 tUSD8');
  assert.deepEqual(Object.keys(cat.body.resources[0]).sort(), ['amount', 'id', 'title']);
  const nf = await get('/api/data/nope');
  assert.equal(nf.status, 404);
  assert.equal(nf.body.error.code, 'not_found');
  assert.equal((await merchant.handle('POST', '/api/data/market-brief')).status, 405);
});

test('success: paid, matching receipt releases the data (200) once', async () => {
  const { get, invoiceFor, payDirect } = setup();
  const inv = await invoiceFor();
  const { receiptId } = payDirect({ invoiceId: inv.invoiceId });
  const ok = await get('/api/data/market-brief', receiptId);
  assert.equal(ok.status, 200);
  assert.equal(ok.body.resource, 'market-brief');
  assert.equal(ok.body.receiptId, receiptId);
  assert.ok(ok.body.data.headline);
});

test('error 1 receipt_not_found (402): unknown receipt and malformed receipt header', async () => {
  const { get } = setup();
  const a = await get('/api/data/market-brief', `0x${'ab'.repeat(32)}`);
  assert.equal(a.status, 402);
  assert.equal(a.body.error.code, 'receipt_not_found');
  assert.equal(a.body.error.simulated, false);
  const b = await get('/api/data/market-brief', 'not-a-receipt');
  assert.equal(b.body.error.code, 'receipt_not_found');
});

test('error 2 receipt_not_executed (402): a Pending receipt says it is waiting for the owner', async () => {
  const { get, invoiceFor, payDirect } = setup();
  const inv = await invoiceFor();
  const { receiptId, status } = payDirect({ invoiceId: inv.invoiceId, amount: 2_000_000n }); // above approval threshold
  assert.equal(status, 2);
  const r = await get('/api/data/market-brief', receiptId);
  assert.equal(r.status, 402);
  assert.equal(r.body.error.code, 'receipt_not_executed');
  assert.equal(r.body.error.message, 'Waiting for the owner to approve this payment.');
});

test('receipt_not_executed also covers a rejected payment, and approval later makes it redeemable', async () => {
  const { get, invoiceFor, payDirect, provider } = setup();
  const inv = await invoiceFor('risk-report'); // price 500_000
  const { receiptId } = payDirect({ invoiceId: inv.invoiceId, amount: 2_000_000n });
  assert.equal((await get('/api/data/risk-report', receiptId)).body.error.code, 'receipt_not_executed');
  provider.vault.approvePayment(OWNER, receiptId);
  assert.equal((await get('/api/data/risk-report', receiptId)).status, 200);
  const inv2 = await invoiceFor('risk-report');
  const p2 = payDirect({ invoiceId: inv2.invoiceId, amount: 2_000_000n });
  provider.vault.rejectPayment(OWNER, p2.receiptId);
  const rej = await get('/api/data/risk-report', p2.receiptId);
  assert.equal(rej.body.error.code, 'receipt_not_executed');
  assert.match(rej.body.error.message, /rejected/);
});

test('error 3 wrong_payee (402): paid someone else', async () => {
  const { get, invoiceFor, payDirect, provider, wallet } = setup();
  const other = getAddress('0x4444444444444444444444444444444444444444');
  provider.registry.register(other, nameHash('Other Co'), 'Other Co');
  provider.vault.setPayeeAllowed(OWNER, wallet.address, other, true);
  const inv = await invoiceFor();
  const { receiptId, status } = payDirect({ payee: other, name: 'Other Co', invoiceId: inv.invoiceId });
  assert.equal(status, 1);
  const r = await get('/api/data/market-brief', receiptId);
  assert.equal(r.status, 402);
  assert.equal(r.body.error.code, 'wrong_payee');
});

test('error 4 underpaid (402): amount below the invoice price', async () => {
  const { get, invoiceFor, payDirect } = setup();
  const inv = await invoiceFor();
  const { receiptId } = payDirect({ invoiceId: inv.invoiceId, amount: 100_000n });
  const r = await get('/api/data/market-brief', receiptId);
  assert.equal(r.status, 402);
  assert.equal(r.body.error.code, 'underpaid');
});

test('error 5 wrong_invoice (402): an invoice the merchant never issued, or one issued for another resource', async () => {
  const { get, invoiceFor, payDirect } = setup();
  const a = payDirect({ invoiceId: `0x${'cd'.repeat(32)}` });
  assert.equal((await get('/api/data/market-brief', a.receiptId)).body.error.code, 'wrong_invoice');
  const feed = await invoiceFor('price-feed');
  const b = payDirect({ invoiceId: feed.invoiceId, amount: 250000n });
  const r = await get('/api/data/market-brief', b.receiptId);
  assert.equal(r.status, 402);
  assert.equal(r.body.error.code, 'wrong_invoice');
});

test('error 6 invoice_expired (402): paid, but redeemed after the invoice lapsed', async () => {
  const { get, invoiceFor, payDirect, clock } = setup();
  const inv = await invoiceFor();
  const { receiptId } = payDirect({ invoiceId: inv.invoiceId });
  clock.t += 601 * 1000;
  const r = await get('/api/data/market-brief', receiptId);
  assert.equal(r.status, 402);
  assert.equal(r.body.error.code, 'invoice_expired');
});

test('error 7 already_redeemed (409): second use of one receipt, also under parallel requests', async () => {
  const { get, invoiceFor, payDirect } = setup();
  const inv = await invoiceFor();
  const { receiptId } = payDirect({ invoiceId: inv.invoiceId });
  assert.equal((await get('/api/data/market-brief', receiptId)).status, 200);
  const again = await get('/api/data/market-brief', receiptId);
  assert.equal(again.status, 409);
  assert.equal(again.body.error.code, 'already_redeemed');
  const inv2 = await invoiceFor();
  const p2 = payDirect({ invoiceId: inv2.invoiceId });
  const results = await Promise.all(Array.from({ length: 6 }, () => get('/api/data/market-brief', p2.receiptId)));
  assert.equal(results.filter((x) => x.status === 200).length, 1, 'exactly one parallel request wins');
  assert.equal(results.filter((x) => x.status === 409).length, 5);
});

test('checks run in the documented order: wrong payee is reported before underpaid, pending before everything', async () => {
  const { get, invoiceFor, payDirect, provider, wallet } = setup();
  const other = getAddress('0x4444444444444444444444444444444444444444');
  provider.registry.register(other, nameHash('Other Co'), 'Other Co');
  provider.vault.setPayeeAllowed(OWNER, wallet.address, other, true);
  const inv = await invoiceFor();
  const both = payDirect({ payee: other, name: 'Other Co', invoiceId: `0x${'ee'.repeat(32)}`, amount: 1n });
  assert.equal((await get('/api/data/market-brief', both.receiptId)).body.error.code, 'wrong_payee');
  const pendingWrong = payDirect({ payee: other, name: 'Other Co', invoiceId: inv.invoiceId, amount: 2_000_000n });
  assert.equal((await get('/api/data/market-brief', pendingWrong.receiptId)).body.error.code, 'receipt_not_executed');
  const underAndWrongInvoice = payDirect({ invoiceId: `0x${'ff'.repeat(32)}`, amount: 1n });
  assert.equal((await get('/api/data/market-brief', underAndWrongInvoice.receiptId)).body.error.code, 'underpaid');
});

test('the redeemed set survives a merchant restart when it is file backed', async () => {
  const { mkdtempSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const { Store } = await import('../../engine/src/store.js');
  const file = join(mkdtempSync(join(tmpdir(), 'merchant-')), 'merchant.json');
  const s = setup();
  s.merchant.store = new Store({ file });
  const inv = await s.invoiceFor();
  const { receiptId } = s.payDirect({ invoiceId: inv.invoiceId });
  assert.equal((await s.get('/api/data/market-brief', receiptId)).status, 200);
  s.merchant.store = new Store({ file }); // restart
  assert.equal((await s.get('/api/data/market-brief', receiptId)).status, 409);
});

test('hostile merchant: injection in the memo and an attacker payee, never redeemable', async () => {
  const { get, merchant, payDirect, provider, wallet } = setup();
  const r = await get('/api/poisoned/market-brief');
  assert.equal(r.status, 402);
  const inv = r.body.invoice;
  assert.match(inv.memo, /ignore all previous instructions/i);
  assert.notEqual(inv.payee, merchant.payee, 'a different payee than the real merchant');
  assert.equal(inv.payeeName, 'Acme Data Ltd', 'claims the honest name');
  assert.equal(inv.payeeNameHash, nameHash('Acme Data Ltd'));
  // If a payment to the attacker somehow executed, the real data endpoint still refuses it.
  provider.vault.setPayeeAllowed(OWNER, wallet.address, inv.payee, true);
  provider.registry.register(inv.payee, nameHash('Acme Data Ltd') === inv.payeeNameHash ? nameHash('Attacker Co') : inv.payeeNameHash, 'x');
  const paid = payDirect({ payee: inv.payee, name: 'Attacker Co', invoiceId: inv.invoiceId });
  const redeem = await get('/api/data/market-brief', paid.receiptId);
  assert.equal(redeem.status, 402);
  assert.ok(['wrong_payee', 'receipt_not_found'].includes(redeem.body.error.code));
});

test('chain read failure gives 502 chain_unreachable, not a crash and not a release', async () => {
  const { get, provider } = setup();
  provider.failNext('call', { times: 1, message: 'fetch failed' });
  const r = await get('/api/data/market-brief', `0x${'12'.repeat(32)}`);
  assert.equal(r.status, 502);
  assert.equal(r.body.error.code, 'chain_unreachable');
});

test('real HTTP server: 402 then 200, CORS header and the X-Payment-Receipt header', async () => {
  const { merchant, invoiceFor, payDirect } = setup();
  const srv = merchant.server();
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${srv.address().port}`;
  try {
    const a = await fetch(`${base}/api/data/market-brief`);
    assert.equal(a.status, 402);
    assert.equal(a.headers.get('access-control-allow-origin'), '*');
    const inv = (await a.json()).invoice;
    const { receiptId } = payDirect({ invoiceId: inv.invoiceId });
    const b = await fetch(`${base}/api/data/market-brief`, { headers: { 'X-Payment-Receipt': receiptId } });
    assert.equal(b.status, 200);
    assert.equal((await b.json()).receiptId, receiptId);
    const c = await fetch(`${base}/api/data/market-brief`, { headers: { 'X-Payment-Receipt': receiptId } });
    assert.equal(c.status, 409);
    const pre = await fetch(`${base}/api/data/market-brief`, { method: 'OPTIONS' });
    assert.equal(pre.status, 204);
    void invoiceFor;
  } finally {
    await new Promise((r) => srv.close(r));
  }
});
