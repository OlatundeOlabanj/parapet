// Home "Check before you pay" hero and the "Try an attack" strip, on the demo mock. Real DOM, three widths.
import { chromium } from 'playwright';
import { serve, newPage, reporter } from './lib.mjs';
const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const URL = base + 'index.html?step=25&latency=0#/home';

for (const w of [360, 1100]) {
  const { ctx, page, errors } = await newPage(browser, { width: w });
  await page.goto(URL); await page.waitForSelector('#cop-chips button');
  const t = `[${w}px] `;
  const chips = await page.$$eval('#cop-chips button', b => b.map(x => x.textContent));
  check(t + 'four one tap examples, the last one labelled Demo', chips.length === 4 && chips[0] === 'A good payee' && /^Name moved lately\s*Demo$/.test(chips[3].trim()), chips.join());
  const word = async label => { await page.click(`#cop-chips button:has-text("${label}")`); await page.waitForSelector('#cop-verdict'); return page.evaluate(() => ({ v: document.getElementById('cop-verdict').textContent, k: document.getElementById('cop-verdict').dataset.verdict, cap: document.getElementById('cop-cap').textContent, diff: !!document.querySelector('#cop-diff .diff'), font: getComputedStyle(document.getElementById('cop-verdict')).fontFamily })); };
  let r = await word('A good payee');
  check(t + 'good payee is MATCH, one large Unbounded word', r.k === 'match' && /Unbounded/.test(r.font), r.v + ' ' + r.font);
  check(t + 'cap line from the owner rules', r.cap === 'Cap: 1.00 tUSD8 per payment / 3.00 tUSD8 per day', r.cap);
  check(t + 'good payee shows no moved line', (await page.locator('#moved').count()) === 0);
  r = await word('Name moved lately');
  const mv = await page.evaluate(() => ({ line: document.getElementById('moved')?.textContent.replace(/\s+/g, ' ').trim(), edge: getComputedStyle(document.getElementById('moved')).borderLeftColor, k: document.getElementById('cop-verdict').dataset.verdict, cls: document.getElementById('cop-verdict').className }));
  check(t + 'moved name: amber line with the exact words, and the Demo label', mv.line === 'This name moved to a new address 5 hours ago. Check with the payee by another route. Demo', mv.line);
  check(t + 'moved name: verdict stays MATCH in the ok colour class', mv.k === 'match' && /\bok\b/.test(mv.cls) && !/amber/.test(mv.cls), mv.k + ' ' + mv.cls);
  r = await word('A lookalike letter');
  check(t + 'lookalike letter is Close but wrong, differing character marked', r.k === 'close' && r.diff, r.k + ' ' + r.diff);
  r = await word('Not registered');
  check(t + 'unknown name says Not registered', r.k === 'none' && /Not registered/i.test(r.v), r.k);
  await page.fill('#cop-name', 'Acme Data Ltd'); await page.fill('#cop-addr', '0x123'); await page.click('#cop-f button[type=submit]');
  check(t + 'bad address gives a plain error', /address/i.test(await page.textContent('#cop-err')));
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth, iw: innerWidth, w: document.querySelector('.cop').getBoundingClientRect().width, pw: document.querySelector('#cop').getBoundingClientRect().width, small: [...document.querySelectorAll('.cop button,.cop input,.atk button,.cop summary')].filter(e => e.offsetParent !== null).map(e => Math.round(e.getBoundingClientRect().height)).filter(h => h < 43) }));
  check(t + 'no sideways scroll', m.sw <= m.iw, m.sw + ' vs ' + m.iw);
  check(t + 'hero uses the full width of the page', m.w >= m.pw - 2, Math.round(m.w) + ' of ' + Math.round(m.pw));
  check(t + 'tap targets at least 44 px', m.small.length === 0, m.small.join());
  // attack strip, demo
  await page.click('[data-atk=overspend]');
  await page.waitForSelector('.stage.sealed'); await page.waitForSelector('.atk-out .small');
  const a = await page.evaluate(() => ({ seal: document.querySelector('.seal').textContent, out: document.querySelector('.atk-out').textContent, pill: document.querySelector('.atk .pill').textContent }));
  check(t + 'attack plays to a seal with the reason, labelled Demo', a.seal === 'OVER CAP' && /ExceedsPerPaymentCap/.test(a.out) && a.pill === 'Demo', a.seal + ' | ' + a.out.slice(0, 80));
  check(t + 'no console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}
{
  const { ctx, page, errors } = await newPage(browser, { width: 1100 });
  await page.goto(base + 'index.html?step=25&latency=0#/redteam'); await page.waitForSelector('[data-atk=replay]');
  await page.click('[data-atk=replay]'); await page.waitForSelector('.stage.sealed');
  check('red team view has the five attack buttons and plays one', (await page.$$('[data-atk]')).length === 5 && (await page.textContent('.seal')) === 'REPLAYED');
  check('red team: no console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}
{ // pq word, copy buttons, quantum page
  const { ctx, page, errors } = await newPage(browser, { width: 1440, scheme: 'dark' });
  await page.goto(URL); await page.waitForSelector('#cop-chips button');
  await page.click('#cop-chips button:has-text("A good payee")'); await page.waitForSelector('#cop-verdict');
  check('pq word shows after a Match and never changes the verdict', (await page.textContent('#cop-out #pq')).includes('attested') && (await page.getAttribute('#cop-verdict', 'data-verdict')) === 'match');
  await page.click('.cop-more summary'); await page.waitForSelector('.cop-out .copy-btn', { state: 'attached' });
  const cp = await page.$$('.cop-out .copy-btn');
  check('full addresses get a copy button with an accessible name, no text inside', cp.length > 0 && (await cp[0].getAttribute('aria-label')).match(/^Copy (address|hash) 0x/) && (await cp[0].textContent()) === '');
  await ctx.grantPermissions?.(['clipboard-read', 'clipboard-write']).catch(() => {});
  await cp[0].click(); await page.waitForSelector('.toast');
  check('copy shows a toast', (await page.textContent('.toast')).length > 0);
  await page.goto(base + 'quantum.html'); await page.waitForSelector('#q-rows li');
  const q = async () => page.evaluate(() => ({ rows: document.querySelectorAll('#q-rows li').length, text: document.getElementById('q-rows').textContent, h1: document.querySelector('h1').textContent, ser: document.querySelectorAll('.accent-serif').length }));
  let a = await q();
  check('quantum page: title, one serif accent, four rows', a.h1 === 'What is and is not post-quantum here' && a.ser === 1 && a.rows === 4, a.rows + ' ' + a.ser);
  await page.click('#q-sw'); const b = await q();
  check('toggle changes the rows to what holds and what does not', b.text !== a.text && /Does not hold/.test(b.text) && /Holds, with limits/.test(b.text) && (await page.getAttribute('#q-sw', 'aria-pressed')) === 'true');
  const txt = await page.textContent('main');
  check('quantum page makes no claim of safety, audit or other standards', !/AP2|x402|MPP/.test(txt) && !/audited/i.test(txt.replace(/no external audit/i, '')) && (txt.match(/quantum[ -]safe\b/gi) || []).length === 1 && /does not make the chain, the vault, the owner's keys, the agent's keys or the token quantum safe/.test(txt) && /ML-DSA-65 accounts in Q2 2027/.test(txt));
  const sw = await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth);
  check('quantum page: no sideways scroll at 1440', sw);
  check('no console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}
await browser.close(); srv.close(); done();
