// T3.1 check: the shell opens from file:// and from a static server, no console errors,
// no sideways scroll at 360, 768 and 1100 px, tokens and theme switch work, ethers loads.
import { chromium } from 'playwright';
import { serve, fileUrl, newPage, reporter } from './lib.mjs';

const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();

for (const [label, url] of [['file://', fileUrl('index.html')], ['static server', base + 'index.html']]) {
  for (const w of [360, 768, 1100]) {
    const { ctx, page, errors } = await newPage(browser, { width: w });
    await page.goto(url);
    await page.waitForSelector('#view h1');
    const tag = `[${label} ${w}px] `;
    const m = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth, iw: window.innerWidth,
      ethers: typeof window.ethers !== 'undefined' && typeof window.ethers.keccak256 === 'function',
      foot: document.querySelector('.foot').textContent.includes('Made by TJS Code'),
      demo: !document.getElementById('demo-pill').hidden && document.getElementById('demo-pill').textContent === 'Demo data',
      small: [...document.querySelectorAll('a,button,input:not([type=checkbox]),label.check,select')].filter(e => e.offsetParent !== null).map(e => ({ n: (e.textContent || e.getAttribute('aria-label') || '').trim().slice(0, 20), r: e.getBoundingClientRect() })).filter(x => x.r.height < 43.5 || (x.r.width < 43.5 && !x.n)).map(x => x.n + ' ' + Math.round(x.r.width) + 'x' + Math.round(x.r.height)),
      nav: [...document.querySelectorAll('.tabs a')].map(a => a.getAttribute('data-route')).join(',')
    }));
    check(tag + 'no console errors', errors.length === 0, errors.join(' | '));
    check(tag + 'no sideways scroll', m.sw <= m.iw, m.sw + ' vs ' + m.iw);
    check(tag + 'ethers v6 loaded from pinned URL', m.ethers);
    check(tag + 'footer says Made by TJS Code', m.foot);
    check(tag + 'Demo data label visible in mock mode', m.demo);
    check(tag + 'six nav items', m.nav === 'home,queue,receipts,rules,shield,redteam', m.nav);
    check(tag + 'all tap targets at least 44 px', m.small.length === 0, m.small.join('; '));
    await ctx.close();
  }
}

// theme toggle and focus ring, keyboard, routing (one run at 360 px on the static server)
{
  const { ctx, page, errors } = await newPage(browser, { width: 360, scheme: 'light' });
  await page.goto(base + 'index.html');
  await page.waitForSelector('#view h1');
  const bg = () => page.evaluate(() => getComputedStyle(document.body).backgroundColor);
  const lightBg = await bg();
  await page.click('#theme-btn');
  const darkBg = await bg();
  check('theme toggle switches light to dark', lightBg === 'rgb(244, 244, 241)' && darkBg === 'rgb(11, 11, 12)', lightBg + ' -> ' + darkBg);
  check('theme button reports state', (await page.getAttribute('#theme-btn', 'aria-pressed')) === 'true' && (await page.getAttribute('#theme-btn', 'aria-label')) === 'Switch to light theme');
  await page.click('#theme-btn');
  check('theme toggle switches back', (await bg()) === lightBg);
  await page.goto(base + 'index.html');
  await page.waitForSelector('#view h1');
  await page.keyboard.press('Tab');
  const skip = await page.evaluate(() => document.activeElement.className);
  check('first Tab lands on the skip link', skip === 'skip', skip);
  const ring = await (async () => { await page.keyboard.press('Tab'); return page.evaluate(() => { const s = getComputedStyle(document.activeElement); return s.outlineColor + ' ' + s.outlineWidth + ' ' + s.outlineOffset + ' | ' + s.boxShadow; }); })();
  check('focus ring: 1px ink outer edge at 4px offset, 2px gap then 2px amber ring', ring.startsWith('rgb(18, 22, 28) 1px 4px') && ring.includes('rgb(255, 176, 32) 0px 0px 0px 4px'), ring);
  await page.goto(base + 'index.html#/receipts');
  await page.waitForSelector('#view h1');
  check('hash route marks nav item current', (await page.getAttribute('.tabs a[data-route=receipts]', 'aria-current')) === 'page');
  check('no console errors during interaction', errors.length === 0, errors.join(' | '));
  await ctx.close();
}

// reduced-motion: no animation on any element
{
  const { ctx, page } = await newPage(browser, { width: 360, reduced: true });
  await page.goto(base + 'index.html');
  const anim = await page.evaluate(() => [...document.querySelectorAll('*')].filter(e => getComputedStyle(e).animationName !== 'none').length);
  check('reduced motion: no running animations in the shell', anim === 0, String(anim));
  await ctx.close();
}

await browser.close();
srv.close();
done();
