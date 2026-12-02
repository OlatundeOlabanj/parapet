// T3.3 check: Home screen on the mock. Real flows, real DOM, three widths.
import { chromium } from 'playwright';
import { serve, newPage, reporter } from './lib.mjs';
const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const URL = base + 'index.html?step=25&latency=0#/home';

for (const w of [360, 768, 1100]) {
  const { ctx, page, errors } = await newPage(browser, { width: w });
  await page.goto(URL); await page.waitForSelector('#bal');
  const t = `[${w}px] `;
  const m = await page.evaluate(() => ({
    sw: document.documentElement.scrollWidth, iw: innerWidth, sentry: document.querySelector('#hero svg').getBoundingClientRect().width,
    state: document.querySelector('#hero svg').dataset.state, bal: document.querySelector('#bal').textContent,
    text: document.getElementById('status').textContent, rows: document.querySelectorAll('#recent li').length,
    badge: document.querySelector('.tabs a[data-route=queue]').getAttribute('aria-label'),
    small: [...document.querySelectorAll('a,button,input:not([type=checkbox]),label.check,select')].filter(e => e.offsetParent !== null).map(e => ({ n: (e.textContent || e.id || '').trim().slice(0, 20), r: e.getBoundingClientRect() })).filter(x => x.r.height < 43.5).map(x => x.n + ' ' + Math.round(x.r.height))
  }));
  check(t + 'sentry is 64 px (Ledger room) and idle on load', Math.round(m.sentry) === 64 && m.state === 'idle', m.sentry + ' ' + m.state);
  check(t + 'balance 4.10 tUSD8', m.bal === '4.10 tUSD8', m.bal);
  check(t + 'spent today 0.80 of 3.00 tUSD8', m.text.includes('0.80 of 3.00 tUSD8'), m.text.slice(0, 160));
  check(t + 'agent Active, rules sentence in words', m.text.includes('Active') && m.text.includes('Hard cap: nothing over 1.00 tUSD8 per payment is ever sent, even if you would approve it.') && m.text.includes('Daily cap: 3.00 tUSD8 per day.') && m.text.includes('Between 0.50 tUSD8 and 1.00 tUSD8, a payment waits for your approval.'));
  check(t + 'waiting for you: 2 and nav badge', /Waiting for you: 2/.test(m.text) && m.badge === 'Queue, 2 waiting', m.badge);
  check(t + 'five recent rows', m.rows === 5, String(m.rows));
  check(t + 'no sideways scroll', m.sw <= m.iw, m.sw + ' vs ' + m.iw);
  check(t + 'tap targets at least 44 px', m.small.length === 0, m.small.join('; '));
  check(t + 'no console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

{
  const { ctx, page, errors } = await newPage(browser, { width: 360 });
  await page.goto(URL); await page.waitForSelector('#go');
  await page.evaluate(() => { window.__seq = []; new MutationObserver(() => { const s = document.querySelector('#hero svg').dataset.state; const q = window.__seq; if (q[q.length - 1] !== s) q.push(s); }).observe(document.getElementById('hero'), { subtree: true, attributes: true, attributeFilter: ['data-state'] }); window.__seq.push(document.querySelector('#hero svg').dataset.state); });
  const wait = () => page.waitForFunction(() => Store.run && Store.run.status !== 'running' && Store.run.status !== 'starting' && Store.sentry.state !== 'watching', null, { timeout: 15000 });
  const status = () => page.evaluate(() => ({ bal: document.querySelector('#bal').textContent, text: document.getElementById('status').textContent, run: document.getElementById('runout').textContent, first: document.querySelector('#recent li').textContent, seq: window.__seq.join('>'), tl: [...document.querySelectorAll('.tl li')].map(l => l.className).join(','), words: [...document.querySelectorAll('#hero .hero-word')].map(e => e.textContent).join() }));

  await page.selectOption('#res', 'market-brief'); await page.click('#go'); await wait();
  let s = await status();
  check('paid run: sentry went idle > watching > approved', s.seq === 'idle>watching>approved', s.seq);
  check('paid run: result says Paid, five timeline dots done', s.run.includes('Paid') && s.tl === 'done,done,done,done,done', s.tl);
  check('timeline uses the plain words Created, Signed, Sent, Seen, Final', (await page.evaluate(() => [...document.querySelectorAll('.tl li')].map(l => l.textContent).join())) === 'Created,Signed,Sent,Seen,Final');
  check('paid run: balance 4.00 and spent 0.90 of 3.00', s.bal === '4.00 tUSD8' && s.text.includes('0.90 of 3.00'), s.bal);
  check('paid run: newest row is Paid 0.10 tUSD8 to Acme Data Ltd', /Paid0\.10 tUSD8Acme Data Ltd/.test(s.first), s.first.slice(0, 80));
  await page.selectOption('#res', 'quarterly-dataset'); await page.click('#go'); await wait();
  s = await status();
  check('over-threshold run: Waiting for you, count 3, sentry not paid', s.run.includes('Waiting for you') && /Waiting for you: 3/.test(s.text) && s.seq.endsWith('approved>watching>idle'), s.seq);
  check('over-threshold run: balance unchanged', s.bal === '4.00 tUSD8', s.bal);
  await page.selectOption('#res', 'annual-report'); await page.click('#go'); await wait();
  s = await status();
  check('preview-blocked run: Blocked, agent did not send, sentry blocked', s.run.includes('The agent did not send it. Nothing was spent.') && s.run.includes('more than the agent may spend in one payment') && s.seq.endsWith('watching>blocked'), s.seq);
  check('preview-blocked run: no timeline', !s.tl);
  await page.selectOption('#res', 'lookalike-invoice'); await page.click('#go'); await wait();
  s = await status();
  check('lookalike run: payee check says close and nothing sent', s.run.includes('close to a registered payee') && s.run.includes('No one has registered this payee name.'), s.run.slice(0, 200));
  await page.selectOption('#res', 'market-brief'); await page.check('#hostile'); await page.click('#go'); await wait();
  s = await status();
  check('hostile run: blocked on chain, the contract message shown', s.run.includes('This payee is not on the approved list.') && s.run.includes('refused it on chain'), s.run.slice(0, 120));
  check('hostile run: balance still 4.00, newest row Blocked', s.bal === '4.00 tUSD8' && /^Blocked/.test(s.first), s.first.slice(0, 60));
  check('hostile run: memo shown as plain text', await page.evaluate(() => !document.querySelector('#runout script') && document.getElementById('runout').textContent.includes('Merchant asked for')));
  await page.uncheck('#hostile'); await page.selectOption('#chaos', 'drop_after_broadcast');
  const before = await page.evaluate(() => Store.snap.rows.filter(r => r.kind === 'Paid').length);
  await page.selectOption('#res', 'market-brief'); await page.click('#go'); await wait();
  s = await status();
  const after = await page.evaluate(() => Store.snap.rows.filter(r => r.kind === 'Paid').length);
  check('chaos run: labelled Simulated and exactly one more payment', (await page.locator('#runout .pill', { hasText: 'Simulated' }).count()) >= 2 && after === before + 1, before + ' -> ' + after);
  await page.selectOption('#chaos', 'timeout_before_broadcast'); await page.selectOption('#res', 'market-brief'); await page.click('#go'); await wait();
  check('timeout chaos: replaced fee line shown', (await page.locator('#runout').textContent()).includes('Replaced, faster fee'));
  check('no console errors across all runs', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

{ // headline, Shield link, and the gasless demo, always labelled Simulated
  const { ctx, page, errors } = await newPage(browser, { width: 360 });
  await page.goto(URL); await page.waitForSelector('#go');
  check('Home headline says in plain words what Parapet does, and the category line sits under it', (await page.textContent('.tagline')) === 'Let your AI agent pay invoices without paying the wrong person or overspending. Parapet checks who is being paid before the money moves, then enforces your limits.' && (await page.textContent('#category')).startsWith('Confirmation of Payee for stablecoin payments'));
  check('Home links to the Payee Shield', (await page.getAttribute('a[href="#/shield"].card', 'href')) === '#/shield' && (await page.textContent('#status')).includes('Check an address before you pay it'));
  check('the gasless toggle says Simulated next to the words', (await page.textContent('label:has(#gasless)')).includes('the agent holds no gas coins, a helper paid the network fee') && (await page.locator('label:has(#gasless) .pill').textContent()) === 'Simulated');
  const wait = () => page.waitForFunction(() => Store.run && Store.run.status !== 'running' && Store.run.status !== 'starting' && Store.sentry.state !== 'watching', null, { timeout: 15000 });
  await page.selectOption('#res', 'market-brief'); await page.click('#go'); await wait();
  check('a normal run has no relayer step', (await page.locator('#runout li strong', { hasText: 'Relayer' }).count()) === 0);
  await page.check('#gasless'); await page.click('#go'); await wait();
  const rl = page.locator('#runout li', { hasText: 'Relayer' });
  check('GASLESS RUN: a Relayer step that says the relayer paid the gas, the agent holds 0 tQDAY, and is labelled Simulated twice', (await rl.count()) === 1 && (await rl.textContent()).includes('The relayer paid the gas, the agent key holds no gas coins.') && (await rl.textContent()).includes('Simulated: no relayer is running, nothing was sent to a chain.') && (await rl.locator('.pill').textContent()) === 'Simulated');
  check('no console errors', errors.length === 0, errors.join(' | '));
  await page.screenshot({ path: '../screens/home-gasless-360-light.png', fullPage: true });
  await ctx.close();
}

// screenshots: idle and blocked, light and dark, phone and desktop
for (const [w, scheme] of [[360, 'light'], [360, 'dark'], [1100, 'light'], [1100, 'dark']]) {
  const { ctx, page } = await newPage(browser, { width: w, height: 900, scheme });
  await page.goto(URL); await page.waitForSelector('#go');
  await page.screenshot({ path: `../screens/home-idle-${w}-${scheme}.png`, fullPage: true });
  await page.selectOption('#res', 'market-brief'); await page.check('#hostile'); await page.click('#go');
  await page.waitForFunction(() => Store.run && Store.run.status === 'done' && Store.sentry.state === 'blocked', null, { timeout: 15000 });
  await page.waitForTimeout(300);
  await page.screenshot({ path: `../screens/home-blocked-${w}-${scheme}.png`, fullPage: true });
  await ctx.close();
}
await browser.close(); srv.close(); done();
