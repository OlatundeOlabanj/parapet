// T3.18 check: the Payee Shield screen. Paste or pick an address, see the verdict, the stacked addresses and the sentence.
import { chromium } from 'playwright';
import { serve, newPage, reporter } from './lib.mjs';
const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const URL = base + 'index.html?step=25&latency=0#/shield';
const open = async (extra = {}) => { const r = await newPage(browser, { width: 360, ...extra }); await r.page.goto(URL); await r.page.waitForSelector('#sf'); await r.page.waitForFunction(() => document.querySelectorAll('#pick option').length > 2); return r; };
const ACME = '0x3333333333333333333333333333333333333333';

for (const w of [360, 768, 1100]) {
  const { ctx, page, errors } = await open({ width: w });
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth <= innerWidth, h1: document.querySelectorAll('h1').length, cur: document.querySelector('.tabs a[aria-current]')?.dataset.route, tabs: document.querySelectorAll('.tabs a').length, small: [...document.querySelectorAll('a,button,input,select')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().height < 43.5).map(e => (e.id || e.textContent).trim().slice(0, 14)), tabw: Math.min(...[...document.querySelectorAll('.tabs a')].map(a => a.getBoundingClientRect().width)) }));
  check(`[${w}px] one h1, Shield tab current, six tabs each at least 44 px wide, no sideways scroll, tap targets ok, no console errors`, m.h1 === 1 && m.cur === 'shield' && m.tabs === 6 && m.tabw >= 44 && m.sw && m.small.length === 0 && errors.length === 0, JSON.stringify(m) + errors.join());
  await ctx.close();
}

const { ctx, page, errors } = await open();
const run = async s => { await page.click(`[data-s=${s}]`); await page.waitForSelector('#sout'); await page.waitForTimeout(40); };
const word = () => page.textContent('#sout .st'), sent = () => page.textContent('#ssent');

check('the pick list names the registered payees with a short address', (await page.locator('#pick option').allTextContents()).some(t => t === 'Acme Data Ltd, 0x3333...3333') && (await page.locator('#pick option').allTextContents()).some(t => t.startsWith('Pixel Fonts LLC')));
await run('safe');
check('registered payee: Safe, the sentence, the registered flag, no stacked addresses', (await word()) === 'Safe' && (await sent()) === 'Acme Data Ltd is registered to this address. The name and the address agree.' && (await page.textContent('#sout')).includes('Registered: the registry has a name for exactly this address.') && (await page.locator('#sa-known').count()) === 0);
await run('lookalike');
check('lookalike: Do not pay, the sentence, the lookalike flag', (await word()) === 'Do not pay' && (await sent()).startsWith('Do not pay this address. It starts and ends like Acme Data Ltd (' + ACME + ') but the middle is different.') && (await page.textContent('#sout')).includes('Looks like a known address: the same first 4 and last 4 digits, a different middle.'));
check('lookalike: the two addresses stacked, 32 of 40 digits marked in each, the first 4 and last 4 not marked', (await page.locator('#sa-known .diff').count()) === 32 && (await page.locator('#sa-typed .diff').count()) === 32 && (await page.textContent('#sdiff')).startsWith('32 of 40 digits differ') && (await page.textContent('#sa-known')).startsWith('0x3333') && !(await page.locator('#sa-known .diff').first().evaluate(e => e.previousSibling === null)));
const st = await page.evaluate(() => { const s = getComputedStyle(document.querySelector('#sa-typed .diff')); return [s.textDecorationLine, s.fontWeight]; });
check('marks are not colour only: underlined and bold', st[0] === 'underline' && st[1] === '700', st.join());
await run('poison');
check('zero value sender: Do not pay, names what it imitates, the zero value flag', (await word()) === 'Do not pay' && (await sent()).startsWith('Do not pay this address. It sent you a payment of zero tUSD8 from a lookalike of Pixel Fonts LLC') && (await page.textContent('#sout')).includes('Zero value trick: this address sent you 0 tUSD8 from a lookalike so you would copy it.'));
check('it says how many zero value transfers it looked through', (await page.textContent('#sout')).includes('Checked in this page against the registry, your approved list and 1 zero value transfer.'));
await run('unknown');
check('unknown address: Caution, nothing says who owns it', (await word()) === 'Caution' && (await sent()) === 'This address is not in the registry and not on your approved list. Nothing says who owns it.' && (await page.textContent('#sout')).includes('Unknown: not in the registry and not on your approved list.'));

await page.selectOption('#pick', { index: 1 }); await page.waitForSelector('#sout');
check('picking a known payee fills the box and checks it', (await page.inputValue('#saddr')).startsWith('0x') && (await word()) === 'Safe');
await page.fill('#saddr', 'hello'); await page.click('#sf button[type=submit]');
check('not an address: a plain error and no result', (await page.textContent('#serr')).includes('This is not an address.') && (await page.locator('#sout').count()) === 0);
await page.fill('#saddr', '0xAbCdEfAbCdEfAbCdEfAbCdEfAbCdEfAbCdEfAbCd'); await page.click('#sf button[type=submit]');
check('mixed case with a typo: a plain error', (await page.textContent('#serr')).includes('capital letters do not match'));
// an address that is on the approved list but has no registered name (the mock keeps its state while we move around the app)
await page.evaluate(async () => { await Api.backend.setPayeeAllowed(Api.owner(), Api.backend.info.demoAgent, '0x5555555555555555555555555555555555555555', true); location.hash = '#/home'; });
await page.evaluate(() => { location.hash = '#/shield'; }); await page.waitForSelector('#sf');
await page.waitForFunction(() => [...document.querySelectorAll('#pick option')].some(o => o.textContent.startsWith('Approved, no name')), null, { timeout: 8000 });
check('an approved address with no name appears in the pick list as "Approved, no name, 0x5555...5555"', (await page.locator('#pick option').allTextContents()).includes('Approved, no name, 0x5555...5555'));
const base0 = await page.evaluate(() => ({ ev: Api.backend._state().events.length, tx: Api.backend._state().tx }));
await page.selectOption('#pick', '0x5555555555555555555555555555555555555555'); await page.waitForSelector('#sout');
check('approved but unnamed: Caution, and the sentence says no registered name confirms who it belongs to', (await word()) === 'Caution' && (await sent()) === 'This address is on your approved list, but no registered name confirms who it belongs to.');
for (const s of ['safe', 'lookalike', 'poison', 'unknown']) await run(s);
const after = await page.evaluate(() => ({ ev: Api.backend._state().events.length, tx: Api.backend._state().tx }));
check('THE SHIELD SENT NOTHING: after six checks there is not one new transaction or event', after.ev === base0.ev && after.tx === base0.tx, JSON.stringify({ base0, after }));
check('no console errors', errors.length === 0, errors.join(' | '));
for (const [w, scheme] of [[360, 'light'], [360, 'dark'], [1100, 'light']]) {
  const r = await open({ width: w, scheme }); await r.page.click('[data-s=lookalike]'); await r.page.waitForSelector('#sout');
  await r.page.screenshot({ path: `../screens/shield-lookalike-${w}-${scheme}.png`, fullPage: true }); await r.ctx.close();
}
await ctx.close(); await browser.close(); srv.close(); done();
