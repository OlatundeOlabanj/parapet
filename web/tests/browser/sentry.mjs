// T3.0 check: the sentry shows all five states from the data-state attribute alone.
import { chromium } from 'playwright';
import { pathToFileURL } from 'node:url';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const page_url = pathToFileURL(path.join(here, '../../sentry.html')).href;
const expect = {
  idle:     { word: 'Idle',     anim: 'breathe',      eyeAnim: 'blink' },
  watching: { word: 'Checking', anim: 'none',         eyeAnim: 'blink', posAnim: 'scan' },
  approved: { word: 'Paid',     anim: 'nod',          eyeAnim: 'pulse' },
  blocked:  { word: 'Blocked',  anim: 'recoil',       eyeAnim: 'none', plank: '1' },
  revoked:  { word: 'Revoked',  anim: 'none',         eyeAnim: 'none', headY: true }
};
let failed = 0;
function check(name, ok, detail) { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); if (!ok) failed++; }

const browser = await chromium.launch();
const errors = [];
for (const reduced of [false, true]) {
  const ctx = await browser.newContext({ viewport: { width: 360, height: 800 }, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  const page = await ctx.newPage();
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push(String(e)));
  await page.goto(page_url);
  for (const [state, ex] of Object.entries(expect)) {
    await page.click('#c button[data-k=' + state + ']');
    await page.waitForTimeout(700); // let the 150 to 600 ms transitions settle
    const r = await page.evaluate(() => {
      const s = document.querySelector('#big svg');
      const cs = sel => getComputedStyle(s.querySelector(sel));
      return {
        data: s.getAttribute('data-state'), aria: s.getAttribute('aria-label'),
        word: document.getElementById('label').textContent.trim(),
        head: cs('.head').animationName, eye: cs('.eye').animationName, pos: cs('.eyepos').animationName,
        plank: cs('.plankg').opacity, tick: cs('.tick').opacity,
        headTransform: cs('.head').transform, tickOffset: cs('.tick').strokeDashoffset
      };
    });
    const tag = (reduced ? '[reduced motion] ' : '') + state;
    check(tag + ' data-state', r.data === state, r.data);
    check(tag + ' word and aria', r.word === ex.word && r.aria === 'Parapet sentry, ' + ex.word.toLowerCase(), r.word + ' / ' + r.aria);
    if (!reduced) {
      check(tag + ' head animation', r.head === ex.anim, r.head);
      check(tag + ' eye animation', r.eye === ex.eyeAnim, r.eye);
      if (ex.posAnim) check(tag + ' eye scans', r.pos === ex.posAnim, r.pos);
    } else {
      check(tag + ' no animation', r.head === 'none' && r.eye === 'none' && r.pos === 'none', [r.head, r.eye, r.pos].join(','));
      if (state === 'approved') check(tag + ' tick fully drawn', r.tick === '1' && r.tickOffset === '0px', r.tick + ' ' + r.tickOffset);
    }
    if (ex.plank) check(tag + ' plank shown', r.plank === '1', r.plank);
    if (state === 'idle' || state === 'watching') check(tag + ' plank hidden', r.plank === '0', r.plank);
    if (ex.headY) check(tag + ' head sunk', r.headTransform !== 'none', r.headTransform);
  }
  await ctx.close();
}
await browser.close();
check('no console errors', errors.length === 0, errors.join(' | '));
console.log(failed ? failed + ' FAILED' : 'ALL PASSED');
process.exit(failed ? 1 : 0);
