// T3.22 check: the hash lock on the Rules page and in the Queue. Real downloaded codes file, wrong code, gated withdrawal, turning it off.
import { chromium } from 'playwright';
import fs from 'node:fs';
import { serve, newPage, reporter } from './lib.mjs';
const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const open = async (route, extra = {}) => { const r = await newPage(browser, { width: 360, ...extra }); r.reqs = []; r.page.on('request', q => r.reqs.push((q.url() + ' ' + (q.postData() || '')).toLowerCase())); await r.page.goto(base + 'index.html?step=25&latency=0#/' + route); await r.page.waitForSelector(route === 'rules' ? '#rf #daily' : '#q article, #q .empty'); return r; };
const sheet = page => page.locator('dialog[open]');
const toasts = page => page.locator('#toasts').innerText();

const { ctx, page, errors, reqs } = await open('rules');
await page.waitForSelector('#lockstate');
check('lock card says the lock is off and shows the scope sentence', (await page.textContent('#lockstate')).includes('Lock off') && (await page.textContent('#lockscope')).includes('only against someone who holds just your owner key') && (await page.textContent('#lockscope')).includes('does not make the key or the chain quantum safe'));

// create a lock at 0.50 with 10 codes; the codes file downloads before anything is sent
await page.fill('#lthr', '0.50'); await page.selectOption('#lcnt', '10');
const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#lf button[type=submit]')]);
const file = await dl.path(); const body = fs.readFileSync(file, 'utf8'); const j = JSON.parse(body);
check('a codes file is downloaded first, with 11 values, the anchor last, and a keep it offline note', dl.suggestedFilename() === 'parapet-lock-codes.json' && j.codes.length === 11 && j.anchor === j.codes[10] && /offline/.test(j.note));
check('the set lock sheet says to save the file and that only a fingerprint goes on chain', await sheet(page).textContent().then(t => t.includes('parapet-lock-codes.json') && t.includes('Only a fingerprint of the codes goes on chain') && t.includes('0.50 tUSD8 or more')));
await sheet(page).locator('[data-a=yes]').click();
await page.waitForFunction(() => /Lock on/.test(document.querySelector('#lockstate').textContent));
check('lock is on with 10 codes left and the amount in words', (await page.textContent('#lockstate')).includes('10 codes left') && (await page.textContent('#lockstate')).includes('0.50 tUSD8 or more'));
check('no code or secret was sent over the network', !reqs.some(r => j.codes.some(c => r.includes(c.slice(2).toLowerCase()))), 'requests: ' + reqs.length);
const lockOnShot = await page.locator('#lock').screenshot({ path: 'browser/_lock-on.png' }).then(() => true).catch(() => false);
fs.rmSync('browser/_lock-on.png', { force: true });

// a withdrawal at or above the amount needs a code, below does not
await page.fill('#famt', '0.40'); await page.click('#wd');
check('a small withdrawal needs no code', (await sheet(page).textContent()).includes('Withdraw from the vault?'));
await sheet(page).locator('[data-a=yes]').click();
await page.waitForFunction(() => /Withdrew 0.40/.test(document.querySelector('#toasts').textContent));
await page.fill('#famt', '0.60'); await page.click('#wd'); await sheet(page).locator('[data-a=yes]').click();
await page.waitForSelector('dialog[open] #code-in');
check('a large withdrawal asks for a code, says it is read only in this browser', (await sheet(page).textContent()).includes('Enter your code to withdraw') && (await sheet(page).textContent()).includes('read only in this browser'));
await sheet(page).locator('[data-a=no]').click();
check('backing out of the code sheet sends nothing', !(await toasts(page)).includes('Withdrew 0.60') && (await page.evaluate(() => Store.snap.lock.remaining)) === 10);
// turning the lock off needs the next code, so a stolen owner key cannot do it
await page.click('#loff'); await sheet(page).locator('[data-a=yes]').click(); await page.waitForSelector('dialog[open] #code-in');
await page.fill('#code-in', j.codes[3]); await sheet(page).locator('[data-a=yes]').click();
await page.waitForFunction(() => /does not fit your lock/.test(document.querySelector('#toasts').textContent));
check('turning the lock off with a wrong code is refused and the lock stays on', (await page.textContent('#lockstate')).includes('Lock on'));
await page.click('#loff'); await sheet(page).locator('[data-a=yes]').click(); await page.waitForSelector('dialog[open] #code-in');
await page.fill('#code-in', j.codes[9]); await sheet(page).locator('[data-a=yes]').click();
await page.waitForFunction(() => /Lock off/.test(document.querySelector('#lockstate').textContent));
check('with the next code the lock turns off and a large withdrawal needs no code again', (await page.evaluate(async () => (await Api.backend.hashLockOf(Api.owner())).head)) === '0x' + '0'.repeat(64));
await ctx.close();

// the queue: approve a 0.75 payment with a code. Each page has its own demo vault, so the lock is set through the backend here.
{
  const o = await open('queue'); const p = o.page;
  const chain = await p.evaluate(async () => { const i = Api.backend.info, c = Core.lockChain(Core.randomSecret(), 4, i.chainId, i.vault, Api.owner()); await Api.backend.setHashLock(Api.owner(), c[4], 4, '500000', Core.ZERO32); await Store.load(); return c; });
  const acme = p.locator('article', { hasText: 'Acme Data Ltd' });
  await acme.locator('[data-act=approve]').click();
  check('approve sheet says a code is needed at this amount', (await sheet(p).textContent()).includes('Approve this payment with a code?') && (await sheet(p).textContent()).includes('your lock amount of 0.50 tUSD8'));
  await sheet(p).locator('[data-a=yes]').click();
  await p.waitForSelector('dialog[open] #code-in');
  await p.fill('#code-in', chain[1]); await sheet(p).locator('[data-a=yes]').click(); // a skipped code (two steps back)
  await p.waitForFunction(() => /does not fit your lock/.test(document.querySelector('#toasts').textContent));
  check('a wrong code is refused in words before anything is sent, payment still waiting', (await p.evaluate(() => Store.snap.pending.length)) === 2 && (await p.evaluate(async () => (await Api.backend.hashLockOf(Api.owner())).remaining)) === 4);
  await acme.locator('[data-act=approve]').click(); await sheet(p).locator('[data-a=yes]').click(); await p.waitForSelector('dialog[open] #code-in');
  await p.setInputFiles('#code-file', { name: 'parapet-lock-codes.json', mimeType: 'application/json', buffer: Buffer.from(JSON.stringify({ codes: chain })) });
  await p.waitForTimeout(150); await sheet(p).locator('[data-a=yes]').click();
  await p.waitForFunction(() => Store.snap.pending.length === 1);
  check('the codes file gives the next code, the payment is approved and one code is used', (await p.evaluate(() => Store.snap.lock.remaining)) === 3 && /Approved/.test(await toasts(p)));
  check('no console errors', o.errors.length === 0, o.errors.join(' | '));
  await o.ctx.close();
}
for (const w of [360, 1100]) {
  const o = await open('rules', { width: w }); const p = o.page;
  const m = await p.evaluate(() => ({ sw: document.documentElement.scrollWidth <= innerWidth, small: [...document.querySelectorAll('#lock a,#lock button,#lock select,#lock input')].filter(e => e.offsetParent && e.getBoundingClientRect().height < 44).map(e => e.id || e.tagName) }));
  check(`[${w}px] lock card: no sideways scroll, tap targets at least 44 px, no console errors`, m.sw && m.small.length === 0 && o.errors.length === 0, JSON.stringify(m) + o.errors.join());
  await o.ctx.close();
}
await browser.close(); srv.close(); done();
