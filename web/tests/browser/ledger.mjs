// T3.20 check: the Ledger room layout. Phones keep one column with a bottom tab bar, from 900 px a left rail and a workspace that uses the width.
// Every view at 360, 768, 1100, 1440 and 1920 px in both themes: no sideways scroll, tap targets at least 44 px, fonts loaded, one h1.
import { chromium } from 'playwright';
import { serve, newPage, reporter } from './lib.mjs';
const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const VIEWS = ['home', 'queue', 'receipts', 'rules', 'shield', 'redteam'];
const WIDTHS = [360, 768, 1100, 1440, 1920];

for (const scheme of ['dark', 'light']) {
  for (const w of WIDTHS) {
    const bad = [];
    for (const v of VIEWS) {
      const { ctx, page, errors } = await newPage(browser, { width: w, scheme });
      await page.goto(base + 'index.html?step=25&latency=0#/' + v);
      await page.waitForSelector('#view h1');
      await page.waitForTimeout(250);
      const m = await page.evaluate(async () => {
        await document.fonts.load('14px "Geist Mono"'); await document.fonts.load('14px Geist');
        const r = el => el.getBoundingClientRect();
        const main = document.querySelector('#view'), rail = document.querySelector('.tabs'), body = document.body;
        const small = [...document.querySelectorAll('a,button,select,input,summary')].filter(e => e.offsetParent && !e.closest('[hidden]') && e.type !== 'checkbox' && (r(e).height < 43.5 || r(e).width < 43.5) && !e.classList.contains('skip') && !(e.tagName === 'A' && e.classList.contains('small') && false)).map(e => (e.id || e.textContent.trim().slice(0, 20) || e.tagName) + ' ' + Math.round(r(e).width) + 'x' + Math.round(r(e).height));
        return {
          sw: document.documentElement.scrollWidth <= innerWidth,
          h1: document.querySelectorAll('h1:not(.sr)').length + document.querySelectorAll('h1.sr').length,
          font: getComputedStyle(body).fontFamily.startsWith('Geist'), fontLoaded: document.fonts.check('14px Geist'),
          mono: document.fonts.check('14px "Geist Mono"'),
          railLeft: Math.round(r(rail).left), railW: Math.round(r(rail).width), railFixed: getComputedStyle(rail).position,
          mainW: Math.round(r(main).width), mainLeft: Math.round(r(main).left), vw: innerWidth, small
        };
      });
      const wide = w >= 900;
      const ok = m.sw && m.h1 === 1 && m.font && m.fontLoaded && m.mono &&
        (wide ? m.railFixed === 'static' && m.railW >= 200 && m.mainLeft >= 230 && m.mainW >= Math.min(w - 232 - 80, 1680 - 64) : m.railFixed === 'fixed') && errors.length === 0 && m.small.length === 0;
      if (!ok) bad.push(v + ' ' + JSON.stringify(m) + errors.join('|'));
      await ctx.close();
    }
    check(`[${scheme} ${w}px] six views: no sideways scroll, one h1, Geist loaded, ${w >= 900 ? 'left rail and a workspace that uses the width' : 'bottom tab bar'}, tap targets at least 44 px, no console errors`, bad.length === 0, bad.join(' ; '));
  }
}

// at 1440 the Home page is two columns and Receipts rows span the width, nothing sits in a centred 960 px column
{
  const { ctx, page } = await newPage(browser, { width: 1440, scheme: 'dark' });
  await page.goto(base + 'index.html?step=25&latency=0#/home'); await page.waitForSelector('#hero svg');
  const m = await page.evaluate(() => { const a = document.querySelector('#view section[aria-label=Status]').getBoundingClientRect(), b = document.querySelector('#recent').getBoundingClientRect(); return { aLeft: a.left, aRight: a.right, bLeft: b.left, bRight: b.right, vw: innerWidth }; });
  check('1440px Home: activity (left) and status (right) side by side, the right edge reaches the window edge less 32px padding', m.bRight < m.aLeft && m.aRight >= m.vw - 40, JSON.stringify(m));
  await page.goto(base + 'index.html?step=25&latency=0#/receipts'); await page.waitForSelector('#rl');
  const r = await page.evaluate(() => document.querySelector('#rl').getBoundingClientRect().width);
  check('1440px Receipts: the ledger is wider than 1100 px', r > 1100, String(Math.round(r)));
  await ctx.close();
}
// the other pages share the tokens and the font
for (const f of ['proof.html?demo=1', 'tour.html', 'messages.html', 'sentry.html']) {
  for (const w of [360, 1440]) {
    const { ctx, page, errors } = await newPage(browser, { width: w, scheme: 'dark' });
    await page.goto(base + f); await page.waitForTimeout(300);
    const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth <= innerWidth, bg: getComputedStyle(document.body).backgroundColor }));
    check(`[${w}px] ${f.split('?')[0]}: no sideways scroll, dark graphite background, no console errors`, m.sw && m.bg === 'rgb(11, 11, 12)' && errors.length === 0, JSON.stringify(m) + errors.join('|'));
    await ctx.close();
  }
}
await browser.close(); srv.close(); done();
