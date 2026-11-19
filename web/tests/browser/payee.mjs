// T3.7 check (screen 5 of DESIGN.md): payee check with Match, Close or None and a marked lookalike.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { serve, newPage, reporter, webDir } from './lib.mjs';
const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const V = JSON.parse(fs.readFileSync(path.resolve(webDir, '../docs/test-vectors.json'), 'utf8')).nameNormalisation.vectors;
const URL = base + 'index.html?step=25&latency=0#/payee';
const ACME = '0x3333333333333333333333333333333333333333', BAD = '0x9999999999999999999999999999999999999999';

for (const w of [360, 768, 1100]) {
  const { ctx, page, errors } = await newPage(browser, { width: w });
  await page.goto(URL); await page.waitForSelector('#pf');
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth <= innerWidth, h1: document.querySelectorAll('h1').length, cur: document.querySelector('.tabs a[aria-current]')?.dataset.route, small: [...document.querySelectorAll('a,button,input,select')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().height < 43.5).map(e => (e.id || e.textContent).trim().slice(0, 15)) }));
  check(`[${w}px] one h1, Rules tab current, no sideways scroll, tap targets ok, no console errors`, m.h1 === 1 && m.cur === 'rules' && m.sw && m.small.length === 0 && errors.length === 0, JSON.stringify(m) + errors.join());
  await ctx.close();
}

const { ctx, page, errors } = await newPage(browser, { width: 360 });
await page.goto(URL); await page.waitForSelector('#pf');
const run = async (name, addr) => { await page.fill('#pname', name); await page.fill('#paddr', addr); await page.click('#pf button[type=submit]'); await page.waitForSelector('#out'); return { text: await page.textContent('#out'), html: await page.innerHTML('#out') }; };
const word = () => page.textContent('#out .st');

await page.fill('#pname', ''); await page.click('#pf button[type=submit]'); check('empty name: plain error', (await page.textContent('#perr')).includes('Type the name from the invoice.'));
await page.fill('#pname', 'x'); await page.fill('#paddr', '0x12'); await page.click('#pf button[type=submit]'); check('bad address: plain error', (await page.textContent('#perr')).includes('Type the address from the invoice.'));

let r = await run(V[0].input, ACME);
check('exact name and right address: Match, the name hash is the frozen vector', (await word()) === 'Match' && r.text.includes(V[0].nameHash) && r.text.includes('The name is registered to this address.') && !r.text.includes('would be blocked'));
for (const i of [1, 2]) { r = await run(V[i].input, ACME); check('normalised variant still matches: ' + V[i].note, (await word()) === 'Match' && r.text.includes(V[0].nameHash)); }
check('the page shows the name the way the contract reads it', (await run(V[1].input, ACME)).text.includes('acme data ltd'));

r = await run('Acme Data Limited', ACME);
check('close name: "Close, not the same", blocked, stacked names, nothing about mixed alphabets', (await word()) === 'Close, not the same' && r.text.includes('Payment would be blocked') && r.text.includes('A close name never lets money move.') && !r.text.includes('Mixed alphabets') && (await page.locator('#nm-reg').count()) === 1);
check('close name: registered name above the typed one, extra letters marked', (await page.textContent('#nm-reg')).trim() === 'Acme Data Ltd' && (await page.locator('#nm-typed .diff').allTextContents()).join('') === 'imie', (await page.locator('#nm-typed .diff').allTextContents()).join(''));

r = await run(V[4].input, ACME);
check('lookalike: Mixed alphabets flagged and the hash is the frozen vector', (await word()) === 'Close, not the same' && r.text.includes('Mixed alphabets') && r.text.includes(V[4].nameHash), r.text.slice(0, 200));
check('lookalike: the two differing characters are marked, one on each line', (await page.locator('#nm-typed .diff').allTextContents()).join('') === '\u0410' && (await page.locator('#nm-reg .diff').allTextContents()).join('') === 'A');
const dw = await page.textContent('#diffwords');
check('lookalike: says which alphabet each differing character is from', dw.includes('U+0410, Cyrillic') && dw.includes('U+0041, Latin'), dw);
const st = await page.evaluate(() => { const s = getComputedStyle(document.querySelector('#nm-typed .diff')); return [s.textDecorationLine, s.fontWeight]; });
check('marks are not colour only: underlined and bold', st[0] === 'underline' && st[1] === '700', st.join());

r = await run('Acme Data Ltd', BAD);
check('right name, wrong address: No match, registered to a different address', (await word()) === 'No match' && r.text.includes('registered to a different address') && r.text.includes('would be blocked'));
r = await run('Zenith Mining', BAD);
check('unknown name: No match, nobody registered it, no stacked names', (await word()) === 'No match' && r.text.includes('No one has registered this exact name.') && (await page.locator('#nm-reg').count()) === 0);

// samples
await page.click('[data-s="2"]'); await page.waitForSelector('#out .pill');
check('"Try these" lookalike sample runs the check', (await page.textContent('#out')).includes('Mixed alphabets') && (await page.inputValue('#pname')) === '\u0410cme Data Ltd');
check('hostile text in the name is shown as text', await (async () => { await run('<img src=x onerror="window.__x=1">', ACME); return (await page.evaluate(() => window.__x)) === undefined && (await page.locator('#out img').count()) === 0; })());
check('no console errors', errors.length === 0, errors.join(' | '));
await ctx.close();

for (const [w, scheme] of [[360, 'light'], [360, 'dark'], [1100, 'light']]) {
  const x = await newPage(browser, { width: w, scheme });
  await x.page.goto(URL); await x.page.waitForSelector('#pf'); await x.page.click('[data-s="2"]'); await x.page.waitForSelector('#out .pill');
  await x.page.screenshot({ path: `../screens/payee-lookalike-${w}-${scheme}.png`, fullPage: true });
  await x.ctx.close();
}
await browser.close(); srv.close(); done();
