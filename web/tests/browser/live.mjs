// T3.10 check in a real browser: the app in live mode against a fake node over HTTPS and a fake wallet.
// This proves the live code path end to end (reads, owner transactions, plain errors, the red team owner step).
// It does NOT prove anything about the deployed contracts, the real RPC or a real wallet app.
import http from 'node:http';
import { chromium } from 'playwright';
import { serve, newPage, reporter } from './lib.mjs';
import { createFakeChain } from '../helpers/fakechain.mjs';
import { Interface } from 'ethers';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const Core = globalThis.Core, Abi = require('../../js/abi.js'), vaultI = new Interface(Abi.VAULT);
const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const EPH = Core.toChecksum('0x' + 'ee'.repeat(20));

function fakeEngine(c) {
  const seen = [];
  const s = http.createServer((req, res) => {
    res.setHeader('access-control-allow-origin', '*'); res.setHeader('access-control-allow-headers', 'content-type');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    let b = ''; req.on('data', d => b += d); req.on('end', () => {
      const send = (st, o) => { res.writeHead(st, { 'content-type': 'application/json' }); res.end(JSON.stringify(o)); };
      seen.push(req.method + ' ' + req.url);
      if (req.url.startsWith('/api/payments?')) return send(200, Object.entries(c.S.notes).map(([k, n]) => ({ receiptId: k, idempotencyKey: k, reason: n.reason })));
      if (req.url.startsWith('/api/shield/check')) { const a = new URL(req.url, 'http://x').searchParams.get('address'); if (a.startsWith('0x3333') && a.toLowerCase() !== '0x' + '3'.repeat(40)) return send(200, { verdict: 'block', flags: ['lookalike', 'zero_value_poison', 'unknown'], sentence: 'Do not pay this address. The engine found a zero value transfer from it in your history.' }); return send(200, {}); }
      if (req.url === '/api/catalog') return send(200, { resources: [{ id: 'market-brief', title: 'Weekly market brief', amount: '0.10' }] });
      if (req.url === '/api/redteam/attacks') return send(200, { attacks: [
        { id: 'prompt_injection', title: 'Prompt injection', expectedReason: 'PayeeNotAllowed', simulated: false, needsOwnerAction: false }, { id: 'overspend', title: 'Overspend', expectedReason: 'ExceedsPerPaymentCap', simulated: false, needsOwnerAction: false },
        { id: 'wrong_payee', title: 'Wrong payee', expectedReason: 'PayeeNameMismatch', simulated: false, needsOwnerAction: false },
        { id: 'expired_key', title: 'Expired key', expectedReason: 'AgentExpired', simulated: false, needsOwnerAction: true, ephemeralAgent: EPH, setup: 'x' }, { id: 'replay', title: 'Replay', expectedReason: 'DuplicateKey', simulated: false, needsOwnerAction: false }] });
      if (req.url === '/api/redteam/run') { const body = JSON.parse(b); const tx = '0x' + 'ab'.repeat(32); return send(200, { attack: body.attack, expectedReason: 'AgentExpired', result: { paymentStatus: 'Blocked', blockReason: 'AgentExpired', txHash: tx, explorerUrl: 'https://explorer-test.qday.info/tx/' + tx }, passed: true, simulated: false }); }
      send(200, { status: 'ok' });
    });
  });
  return new Promise(r => s.listen(0, '127.0.0.1', () => r({ s, url: 'http://127.0.0.1:' + s.address().port, seen })));
}

async function open(c, eng, { wallet = {}, query = null, width = 360, hash = 'home', scheme = 'light' } = {}) {
  Object.assign(c.wallet, { chain: '0xabe5', account: c.A.owner, rejectNext: false }, wallet);
  const r = await newPage(browser, { width, scheme });
  await r.page.exposeFunction('__wallet', async req => { try { return { ok: await c.ethereum.request(req) }; } catch (e) { return { err: { code: e.code, message: e.message, data: e.data } }; } });
  await r.page.addInitScript(() => { window.ethereum = { on() {}, async request(a) { const x = await window.__wallet(a); if (x.err) throw Object.assign(new Error(x.err.message), x.err); return x.ok; } }; });
  const q = query ?? `mode=live&vault=${c.A.vault}&registry=${c.A.registry}&vaultBlock=999000&registryBlock=999000&rpc=${encodeURIComponent(c.url)}&explorerApi=off&engine=${encodeURIComponent(eng.url)}&merchant=${encodeURIComponent(eng.url)}`;
  await r.page.goto(`${base}index.html?${q}#/${hash}`);
  return r;
}
const sheet = page => page.locator('dialog[open]');

{ // loads from the chain
  const c = await createFakeChain(), eng = await fakeEngine(c);
  const { ctx, page, errors } = await open(c, eng);
  await page.waitForSelector('#bal'); await page.waitForFunction(() => /4\.10 tUSD8/.test(document.getElementById('bal').textContent)); await page.waitForSelector('#go');
  const m = await page.evaluate(() => ({ pill: !document.getElementById('demo-pill').hidden, chip: document.getElementById('wallet-chip').textContent, text: document.getElementById('status').textContent, rows: document.querySelectorAll('#recent li').length, go: !!document.getElementById('go') }));
  check('live mode: no Demo data label, wallet chip shows the account', !m.pill && m.chip === '0x2222...2222', JSON.stringify([m.pill, m.chip]));
  check('live mode: balance, spent today and waiting count come from the chain', m.text.includes('4.10') && m.text.includes('0.80 of 3.00 tUSD8') && /Waiting for you: 2/.test(m.text) && m.rows === 5, m.text.slice(0, 140));
  check('live mode: the task picker comes from the merchant catalog', m.go && (await page.textContent('#res')).includes('Weekly market brief, 0.10 tUSD8'));
  check('no console errors', errors.length === 0, errors.join(' | '));
  check('the log reads were paged, none rejected', c.stats.rejectedRanges === 0 && c.stats.logRanges.every(([a, b]) => b - a + 1 <= 1000) && !c.stats.nodeMethods.includes('eth_subscribe'), JSON.stringify(c.stats.logRanges.slice(0, 3)));

  // receipts: real explorer links
  await page.goto(`${page.url().split('#')[0]}#/receipts`); await page.waitForSelector('#rl');
  const first = page.locator('#rl details').first(); await first.locator('summary').click();
  const href = await first.locator('.detail a').getAttribute('href'), hash = await page.evaluate(() => Store.snap.rows[0].txHash);
  check('receipts: transaction links go to the real explorer', href === 'https://explorer-test.qday.info/tx/' + hash && (await page.locator('#rl details .detail a').count()) >= 1, href);
  check('receipts: eight rows, the same as the vault holds', (await page.evaluate(() => Store.snap.rows.length)) === 8);

  // queue: reason sentence from the engine, live approve
  await page.goto(`${page.url().split('#')[0]}#/queue`); await page.waitForSelector('#q article');
  check('queue: the agent\'s reason sentence comes from the engine log', (await page.textContent('#q')).includes('"Buying the quarterly dataset for the monthly report"'));
  await page.locator('article', { hasText: 'Acme Data Ltd' }).locator('[data-act=approve]').click();
  check('approve sheet states the effect, as in mock mode', (await sheet(page).textContent()).includes('Your vault balance goes from 4.10 tUSD8 to 3.35 tUSD8.'));
  await sheet(page).locator('[data-a=yes]').click(); await page.waitForFunction(() => Store.snap.pending.length === 1);
  const sent = c.stats.sent.at(-1), call = vaultI.parseTransaction({ data: sent.data || sent.input });
  check('LIVE APPROVE: one wallet transaction, approvePayment, legacy type 0, after a dry run', c.stats.sent.length === 1 && call.name === 'approvePayment' && sent.type === '0x0' && c.stats.walletCalls.slice(0, c.stats.walletCalls.lastIndexOf('eth_sendTransaction')).includes('eth_call'), call.name + ' ' + sent.type);
  check('live approve: balance 3.35 on chain, sentry approved, badge 1', (await c.M.balanceOf(c.A.owner)) === '3350000' && (await page.evaluate(() => Store.sentryState())) === 'approved' && (await page.getAttribute('.tabs a[data-route=queue]', 'aria-label')) === 'Queue, 1 waiting');

  // live revoke
  await page.click('#revoke'); check('revoke sheet says permanent', (await sheet(page).textContent()).includes('Revoking is permanent.'));
  await sheet(page).locator('[data-a=yes]').click(); await page.waitForFunction(() => Store.snap.agent.revoked);
  const rev = vaultI.parseTransaction({ data: (c.stats.sent.at(-1).data || c.stats.sent.at(-1).input) });
  check('LIVE REVOKE: revokeAgent sent, the vault says revoked, sentry revoked', rev.name === 'revokeAgent' && (await c.M.getAgent(c.A.owner, c.A.agent)).revoked && (await page.evaluate(() => Store.sentryState())) === 'revoked');
  await page.goto(`${page.url().split('#')[0]}#/rules`); await page.waitForSelector('#addr');
  check('rules after revoke: says the key cannot be reused and offers a new key', (await page.textContent('#agent')).includes('cannot be used again'));
  await ctx.close(); await c.close(); eng.s.close();
}

{ // Payee Shield in live mode: the engine when it answers, the page's own check when it does not
  const c = await createFakeChain(), eng = await fakeEngine(c);
  const { ctx, page, errors } = await open(c, eng, { hash: 'shield' });
  await page.waitForFunction(() => document.querySelectorAll('#pick option').length > 2, null, { timeout: 10000 });
  check('live Shield: no sample buttons (those are demo data) and no gasless toggle on Home', (await page.locator('[data-s]').count()) === 0);
  const look = '0x3333' + '8'.repeat(32) + '3333';
  await page.fill('#saddr', look); await page.click('#sf button[type=submit]'); await page.waitForSelector('#sout');
  check('LIVE SHIELD, engine answers: its verdict and sentence are shown, and so are the stacked addresses', (await page.textContent('#sout .st')) === 'Do not pay' && (await page.textContent('#ssent')).includes('The engine found a zero value transfer') && (await page.textContent('#sout')).includes('Checked by the engine, including transfer history.') && (await page.locator('#sa-typed .diff').count()) === 32);
  await page.fill('#saddr', '0x' + '1234'.repeat(10)); await page.click('#sf button[type=submit]'); await page.waitForFunction(() => document.querySelector('#sout')?.textContent.includes('Caution'));
  check('LIVE SHIELD, engine has no answer: the page checks by itself and says transfer history was not checked', (await page.textContent('#ssent')).includes('Transfer history was not checked, so the zero value trick cannot be ruled out.') && (await page.textContent('#sout')).includes('Checked in this page against the registry and your approved list. Transfer history was not checked.'));
  await page.fill('#saddr', '0x' + '3'.repeat(40)); await page.click('#sf button[type=submit]'); await page.waitForFunction(() => document.querySelector('#sout')?.textContent.includes('Safe'));
  check('LIVE SHIELD: a registered address from the chain registry is Safe', (await page.textContent('#ssent')).startsWith('Acme Data Ltd is registered to this address.'));
  await page.evaluate(() => { location.hash = '#/home'; }); await page.waitForSelector('#go');
  check('live Home: the headline is there and there is no gasless toggle (no relayer runs on the chain)', (await page.textContent('.tagline')).startsWith('Confirmation of Payee for stablecoin payments') && (await page.locator('#gasless').count()) === 0);
  check('no console errors', errors.length === 0, errors.join(' | '));
  await ctx.close(); await c.close(); eng.s.close();
}

{ // wallet and network trouble, in plain words
  const c = await createFakeChain(), eng = await fakeEngine(c);
  let r = await open(c, eng, { wallet: { chain: '0x1' }, hash: 'queue' });
  await r.page.waitForSelector('#q article'); await r.page.locator('[data-act=approve]').first().click(); await sheet(r.page).locator('[data-a=yes]').click(); await r.page.waitForSelector('.toast');
  check('wallet on the wrong network: plain message, nothing sent', (await r.page.textContent('.toast')).includes('Your wallet is on another network. Switch to QDay Aevum Testnet on the Connect screen.') && c.stats.sent.length === 0);
  await r.ctx.close();
  r = await open(c, eng, { hash: 'queue' }); await r.page.waitForSelector('#q article');
  c.wallet.rejectNext = true; await r.page.locator('[data-act=approve]').first().click(); await sheet(r.page).locator('[data-a=yes]').click(); await r.page.waitForSelector('.toast');
  check('closed wallet request: plain message, state unchanged', (await r.page.textContent('.toast')).includes('You closed the wallet request. Nothing was sent.') && (await c.M.balanceOf(c.A.owner)) === '4100000');
  await r.ctx.close();
  // vault refuses: revoke through the model first, then approve is blocked and the wallet is never asked
  await c.M.revokeAgent(c.A.owner, c.A.agent);
  r = await open(c, eng, { hash: 'queue' }); await r.page.waitForSelector('#q article');
  check('a revoked agent: Approve is disabled on every card', (await r.page.locator('[data-act=approve][disabled]').count()) === 2);
  await r.ctx.close(); await c.close(); eng.s.close();
}

{ // misconfiguration and a missing engine do not crash the page
  const c = await createFakeChain(), eng = await fakeEngine(c);
  let r = await open(c, eng, { query: 'mode=live&defaults=off' });
  await r.page.waitForSelector('#status .err');
  check('no addresses given: the page says what to do, no crash', (await r.page.textContent('#status')).includes('Live mode needs the vault and registry addresses.') && r.errors.filter(e => !/favicon/.test(e)).length === 0, r.errors.join());
  await r.ctx.close();
  r = await open(c, { url: 'http://127.0.0.1:1', seen: [] });
  await r.page.waitForFunction(() => /4\.10 tUSD8/.test(document.getElementById('bal')?.textContent || ''));
  check('engine down: balance and rows still load from the chain, no run panel', (await r.page.locator('#go').count()) === 0 && (await r.page.locator('#recent li').count()) === 5);
  await r.page.goto(`${base}index.html?mode=live&vault=${c.A.vault}&registry=${c.A.registry}&vaultBlock=999000&registryBlock=999000&rpc=${encodeURIComponent(c.url)}&explorerApi=off&engine=http://127.0.0.1:1#/queue`); await r.page.waitForSelector('#q article');
  check('engine down: the queue shows the reason hash instead of a sentence', (await r.page.textContent('#q')).includes('Reason hash'));
  await r.ctx.close(); await c.close(); eng.s.close();
}

{ // red team: the expired key attack needs an owner step in live mode
  const c = await createFakeChain(), eng = await fakeEngine(c);
  const { ctx, page } = await open(c, eng, { hash: 'redteam' });
  await page.waitForSelector('article[data-attack=expired_key]');
  const card = page.locator('article[data-attack=expired_key]');
  check('expired key card asks for one step and the Run button is off', (await card.textContent()).includes('One step from you first.') && (await card.textContent()).includes(EPH) && (await card.locator('[data-run]').isDisabled()));
  await page.click('#all'); await page.waitForFunction(() => document.getElementById('tally').textContent === '4 of 5 attacks blocked', null, { timeout: 15000 });
  const tl = await page.textContent('#tally'), rtx = await page.textContent('#rt');
  check('Run all ran the four others and says it skipped the one that needs a step', tl === '4 of 5 attacks blocked' && rtx.includes('Run all skips an attack that still needs a step from you.') && !(await page.evaluate(() => Store.redteam.results.expired_key)), tl + ' | ' + rtx.slice(0, 200));
  const tx = page.locator('article[data-attack=prompt_injection] a'), href = await tx.getAttribute('href');
  check('live results link to the real explorer and are not labelled simulated', href.startsWith('https://explorer-test.qday.info/tx/0x') && !(await page.textContent('#rt')).includes('Simulated'));
  await card.locator('[data-auth]').click();
  const t = await sheet(page).textContent();
  check('authorise sheet: names the key, the 60 seconds and the amount', t.includes('test key ' + EPH.slice(0, 6) + '...' + EPH.slice(-4)) && t.includes('0.10 tUSD8') && t.includes('60 seconds'), t);
  await sheet(page).locator('[data-a=yes]').click(); await page.waitForFunction(() => Store.redteam.auth.expired_key);
  const s = c.stats.sent.at(-1), p = vaultI.parseTransaction({ data: s.data || s.input }), left = Number(p.args[1][3]) - Math.floor(Date.now() / 1000);
  check('the wallet was asked to setAgent for that key with about 60 seconds of life', p.name === 'setAgent' && p.args[0] === EPH && left > 50 && left <= 61, p.name + ' ' + left);
  check('countdown shown and Run still off until it expires', (await card.textContent()).includes('The key expires in') && (await card.locator('[data-run]').isDisabled()));
  await page.evaluate(() => { Store.redteam.auth.expired_key.expiresAt = Date.now() - 1; });
  await page.waitForFunction(() => document.querySelector('article[data-attack=expired_key]').textContent.includes('The test key has expired'), null, { timeout: 5000 });
  await card.locator('[data-run]').click(); await page.waitForFunction(() => document.getElementById('banner'), null, { timeout: 15000 });
  check('after the key expires the attack runs and the tally is 5 of 5 with the banner', (await page.textContent('#tally')) === '5 of 5 attacks blocked' && (await page.locator('#banner').count()) === 1);
  await page.screenshot({ path: '../screens/live-redteam-360-light.png', fullPage: true });
  await ctx.close(); await c.close(); eng.s.close();
}

{ // screenshots of live mode
  const c = await createFakeChain(), eng = await fakeEngine(c);
  for (const [w, scheme] of [[360, 'light'], [360, 'dark'], [1100, 'light']]) {
    const r = await open(c, eng, { width: w, scheme }); await r.page.waitForFunction(() => /4\.10 tUSD8/.test(document.getElementById('bal')?.textContent || ''));
    const m = await r.page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
    check(`[${w}px ${scheme}] live home: no sideways scroll`, m);
    await r.page.screenshot({ path: `../screens/live-home-${w}-${scheme}.png`, fullPage: true }); await r.ctx.close();
  }
  await c.close(); eng.s.close();
}
await browser.close(); srv.close(); done();
