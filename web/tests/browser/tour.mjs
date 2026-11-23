// T3.14 check: the guided tour. Five steps, no wallet, demo data and live data, feedback link from config.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { serve, newPage, reporter, webDir } from './lib.mjs';
import { createFakeChain } from '../helpers/fakechain.mjs';

const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const QS = fs.readFileSync(path.resolve(webDir, '../docs/TESTER_QUESTIONS.md'), 'utf8').split('\n').map(l => l.match(/^\d\. (.+)$/)).filter(Boolean).map(m => m[1]);
const noWallet = page => page.addInitScript(() => { window.__eth = []; window.ethereum = new Proxy({}, { get: (_, k) => { window.__eth.push(String(k)); return () => { throw new Error('no wallet in the tour'); }; } }); });
const next = async page => { await page.click('#next'); await page.waitForTimeout(30); };

{ // demo path
  const { ctx, page, errors } = await newPage(browser, { width: 360 }); await noWallet(page);
  await page.goto(`${base}tour.html?demo=1`); await page.waitForSelector('#stitle');
  check('demo data is labelled, step 1 of 6 with about a minute each', (await page.textContent('#demo-pill')) === 'Demo data' && (await page.textContent('#t')).includes('Step 1 of 6, about 1 minute') && (await page.locator('.tl li').count()) === 6);
  check('six steps at one minute each is six minutes, and the page says so', (await page.textContent('h1 + p')).includes('Six short steps, about six minutes'));
  const t1 = await page.textContent('#t');
  check('step 1 shows the real rules as one sentence, from the vault record', t1.includes('The agent may spend up to 3.00 tUSD8 a day and 1.00 tUSD8 per payment. Payments over 0.50 tUSD8 wait for the owner.') && t1.includes('Read from the vault'));
  check('Back is off on step 1', await page.locator('#back').isDisabled());
  await next(page); const t2 = await page.textContent('#t');
  check('step 2: an allowed payment, Paid, amount, payee name, transaction (demo hash not linked)', t2.includes('2. Watch an allowed payment') && t2.includes('Paid') && /tUSD8/.test(t2) && t2.includes('demo hash') && (await page.locator('svg.sentry[data-state=approved]').count()) === 1, t2.slice(0, 160));
  const v2 = await page.getAttribute('#t a.btn', 'href');
  await next(page); const t3 = await page.textContent('#t');
  check('step 3: a blocked payment, plain reason, nothing moved, sentry blocked', t3.includes('Blocked') && t3.includes('No tUSD8 moved') && /This |The /.test(t3) && (await page.locator('svg.sentry[data-state=blocked]').count()) === 1);
  const v3 = await page.getAttribute('#t a.btn', 'href');
  await next(page);
  check('step 4: two samples for the payee check', (await page.locator('[data-s]').count()) === 2);
  await page.click('[data-s="0"]'); await page.waitForSelector('#pres .st');
  check('step 4 exact name: Match', (await page.textContent('#pres .st')) === 'Match');
  await page.click('[data-s="1"]'); await page.waitForFunction(() => document.querySelector('#pres').textContent.includes('Mixed alphabets'));
  check('step 4 lookalike: Close, mixed alphabets, the differing letter marked', (await page.textContent('#pres .st')).includes('Close') && (await page.locator('#pres #nm-typed .diff').count()) >= 1);
  await next(page);
  check('step 5: the address Shield, two samples', (await page.textContent('#stitle')).startsWith('5.') && (await page.locator('[data-sh]').count()) === 2);
  await page.click('[data-sh="0"]'); await page.waitForSelector('#shres .st');
  check('step 5 registered payee: Safe, "The name and the address agree."', (await page.textContent('#shres .st')) === 'Safe' && (await page.textContent('#ssent')).includes('The name and the address agree.'));
  await page.click('[data-sh="1"]'); await page.waitForFunction(() => document.querySelector('#shres').textContent.includes('Do not pay'));
  check('step 5 lookalike: Do not pay, 32 of 40 digits marked in the stacked addresses, the middle only', (await page.textContent('#sdiff')).startsWith('32 of 40 digits differ') && (await page.locator('#sa-typed .diff').count()) === 32 && (await page.locator('#sa-known .diff').count()) === 32);
  await next(page);
  check('step 6: links to the proof page, in a new tab, with the blocked payment to verify', (await page.locator('a[href^="proof.html"]').count()) === 2 && (await page.getAttribute('a[href^="proof.html"]', 'target')) === '_blank' && (await page.textContent('#next')) === 'Finish' && (await page.textContent('#stitle')).startsWith('6.'));
  await next(page);
  const ft = await page.textContent('#t');
  check('the five questions are word for word docs/TESTER_QUESTIONS.md', QS.length === 5 && (await page.locator('.qs li').allTextContents()).join('|') === QS.join('|'));
  check('no feedback link set: the button is off and says why, in words', (await page.locator('#fb').isDisabled()) && ft.includes('The feedback form is not set up yet.') && ft.includes('name or handle (optional), your country'));
  check('THE TOUR NEVER TOUCHED A WALLET', (await page.evaluate(() => window.__eth)).length === 0);
  check('no console errors', errors.length === 0, errors.join(' | '));
  await page.click('#back'); check('Back to the steps works from the end', (await page.textContent('#t')).includes('6. Read the proof page'));
  // the deep links reach the proof page and verify there
  const p2 = await ctx.newPage(); await p2.goto(`${base}${v2}`); await p2.waitForFunction(() => document.querySelector('#vout')?.textContent.includes('Receipt found on chain'), null, { timeout: 10000 });
  check('step 2 link: the proof page opens already verifying that payment', (await p2.textContent('#vout')).includes('Read now from the vault contract'));
  await p2.goto(`${base}${v3}`); await p2.waitForFunction(() => document.querySelector('#vout')?.textContent.includes('Blocked payment found on chain'), null, { timeout: 10000 });
  check('step 3 link: the proof page opens already verifying that refusal', (await p2.textContent('#vout')).includes('Blocked payment found on chain') && (await p2.textContent('#vout')).includes('Reason recorded by the vault'));
  await ctx.close();
}
{ // feedback link, deep link
  const { ctx, page } = await newPage(browser, { width: 360 });
  await page.goto(`${base}tour.html?demo=1&feedback=${encodeURIComponent('https://example.org/form')}#step-6`); await page.waitForSelector('#stitle');
  check('a deep link opens at that step', (await page.textContent('#stitle')).startsWith('6.'));
  await next(page); const a = page.locator('#fb');
  check('feedbackUrl from config: a link that opens in a new tab safely', (await a.getAttribute('href')) === 'https://example.org/form' && (await a.getAttribute('target')) === '_blank' && (await a.getAttribute('rel')) === 'noopener' && !(await page.textContent('#t')).includes('not set up'));
  await ctx.close();
}
{ // live path: fake node and fake engine, no wallet at all
  const c = await createFakeChain(); c.S.block += 3000;
  const O = c.A.owner; for (const id of ['prompt_injection', 'overspend']) await c.M.runAttack(id, O);
  await c.M.submitPayment({ owner: O, payee: c.A.owner, amount: '100000', payeeName: 'Acme Data Ltd', reason: 'late' }).catch(() => {});
  const eng = http.createServer((req, res) => { res.setHeader('access-control-allow-origin', '*'); const u = new URL(req.url, 'http://x'); res.setHeader('content-type', 'application/json');
    if (u.pathname === '/api/payee/check') { const n = u.searchParams.get('name'), ok = n === 'Acme Data Ltd'; return res.end(JSON.stringify({ verdict: ok ? 'match' : 'close', nameHash: '0x' + '1'.repeat(64), registered: { displayName: 'Acme Data Ltd', nameHash: '0x' + '1'.repeat(64), payee: u.searchParams.get('address') }, onChainStatus: ok ? 'Match' : 'NoRecord', lookalike: !ok, message: ok ? 'The name and address match a registered payee.' : 'This name is close to a registered payee, but it is not the same. Payment would be blocked. The name mixes alphabets, which is a common trick.' })); }
    res.end('{}'); });
  await new Promise(r => eng.listen(0, '127.0.0.1', r)); const E = 'http://127.0.0.1:' + eng.address().port;
  const live = (engine) => `${base}tour.html?vault=${c.A.vault}&registry=${c.A.registry}&vaultBlock=999000&registryBlock=999000&rpc=${encodeURIComponent(c.url)}&explorerApi=off&engine=${encodeURIComponent(engine)}`;
  let r = await newPage(browser, { width: 360 }); await noWallet(r.page); await r.page.goto(live(E)); await r.page.waitForSelector('#stitle');
  check('live: no Demo data label, step 1 shows the rules read from the chain', (await r.page.locator('#demo-pill').isHidden()) && (await r.page.textContent('#t')).includes('up to 3.00 tUSD8 a day and 1.00 tUSD8 per payment'));
  const ev = c.S.events, paid = [...ev].reverse().find(e => e.name === 'PaymentExecuted'), blk = [...ev].reverse().find(e => e.name === 'PaymentBlocked');
  await next(r.page); check('live step 2: the newest paid payment with a link to its real transaction', (await r.page.locator(`#t a[href="https://explorer-test.qday.info/tx/${paid.txHash}"]`).count()) === 1);
  await next(r.page); check('live step 3: the newest blocked payment with a link to its real transaction', (await r.page.locator(`#t a[href="https://explorer-test.qday.info/tx/${blk.txHash}"]`).count()) === 1 && (await r.page.textContent('#t')).includes(blk.args.reason));
  await next(r.page); await r.page.click('[data-s="0"]'); await r.page.waitForSelector('#pres .st'); check('live step 4: the check runs through the engine (Match)', (await r.page.textContent('#pres .st')) === 'Match');
  await r.page.click('[data-s="1"]'); await r.page.waitForFunction(() => document.querySelector('#pres').textContent.includes('Mixed alphabets')); check('live step 4: lookalike is Close', (await r.page.textContent('#pres .st')).includes('Close'));
  await next(r.page); await r.page.click('[data-sh="1"]'); await r.page.waitForFunction(() => document.querySelector('#shres').textContent.includes('Do not pay'));
  check('live step 5: the Shield blocks a lookalike of a registered address, history not checked is said', (await r.page.textContent('#shres')).includes('Transfer history was not checked'));
  await next(r.page); await next(r.page);
  check('LIVE: finished all six steps and reached the feedback questions with no wallet, no calls to one', (await r.page.locator('.qs li').count()) === 5 && (await r.page.evaluate(() => window.__eth)).length === 0 && r.errors.length === 0, r.errors.join());
  await r.page.screenshot({ path: '../screens/tour-live-finish-360-light.png', fullPage: true }); await r.ctx.close();
  r = await newPage(browser, { width: 360 }); await r.page.goto(live('http://127.0.0.1:1') + '#step-4'); await r.page.waitForSelector('#pf');
  await r.page.fill('#pname', 'Acme Data Ltd'); await r.page.fill('#paddr', c.A.owner); await r.page.click('#pf button[type=submit]'); await r.page.waitForSelector('#pres .err');
  check('engine down: the payee step says so in plain words and the tour can still be finished', (await r.page.textContent('#pres')).includes('could not run') && (await r.page.textContent('#pres')).includes('You can skip this step') && !(await r.page.locator('#next').isDisabled()));
  await r.ctx.close(); eng.close(); await c.close();
}
{ // not deployed, widths, themes, screenshots
  let r = await newPage(browser, { width: 360 }); await r.page.goto(`${base}tour.html`); await r.page.waitForSelector('#t h2');
  check('no addresses: says Not deployed yet and offers the tour on demo data', (await r.page.textContent('#t')).includes('Not deployed yet') && (await r.page.locator('a[href="tour.html?demo=1"]').count()) === 1 && r.errors.length === 0); await r.ctx.close();
  for (const [w, scheme, hash] of [[360, 'light', 1], [360, 'dark', 3], [768, 'light', 4], [1100, 'light', 2], [1100, 'dark', 5], [360, 'light', 6]]) {
    r = await newPage(browser, { width: w, scheme }); await r.page.goto(`${base}tour.html?demo=1#step-${hash}`); await r.page.waitForSelector('#stitle');
    const m = await r.page.evaluate(() => ({ sw: document.documentElement.scrollWidth <= innerWidth, h1: document.querySelectorAll('h1').length, small: [...document.querySelectorAll('button,input,a.btn,a.chip')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().height < 43.5).map(e => (e.id || e.textContent).trim().slice(0, 14)) }));
    check(`[${w}px ${scheme} step ${hash}] one h1, no sideways scroll, buttons and inputs at least 44 px`, m.h1 === 1 && m.sw && m.small.length === 0, JSON.stringify(m));
    await r.page.screenshot({ path: `../screens/tour-step${hash}-${w}-${scheme}.png`, fullPage: true }); await r.ctx.close();
  }
}
await browser.close(); srv.close(); done();
