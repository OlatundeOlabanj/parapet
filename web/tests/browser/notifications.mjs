// T3.21 check: notifications, manifest, the badge dot. Permission is asked only after a tap.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { chromium } from 'playwright';
import { serve, newPage, reporter, fileUrl, webDir } from './lib.mjs';

const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const ecdh = crypto.createECDH('prime256v1'); ecdh.generateKeys();
const KEY = ecdh.getPublicKey().toString('base64url'), KEYBYTES = [...ecdh.getPublicKey()];

/* Stubs that count everything. opts: permission (default), answer (what requestPermission returns), unsupported. */
const stubs = (opts = {}) => `(() => {
  const o = ${JSON.stringify(opts)}; const n = window.__n = { perm: 0, reg: [], sub: [], shown: [], unsub: 0 };
  if (o.unsupported) { delete window.Notification; return; }
  const st = { permission: o.permission || 'default' }; let sub = null, registered = false;
  window.Notification = class { static get permission() { return st.permission; } static requestPermission() { n.perm++; st.permission = o.answer || 'granted'; return Promise.resolve(st.permission); } };
  const reg = { scope: location.href, pushManager: { subscribe: async x => { n.sub.push({ uvo: x.userVisibleOnly, key: [...new Uint8Array(x.applicationServerKey)] }); sub = { endpoint: 'https://push.test/abc', toJSON() { return { endpoint: 'https://push.test/abc', keys: { p256dh: 'p', auth: 'a' } }; }, unsubscribe: async () => { n.unsub++; sub = null; return true; } }; return sub; }, getSubscription: async () => sub }, showNotification: async (t, x) => { n.shown.push({ t, x }); } };
  Object.defineProperty(navigator, 'serviceWorker', { configurable: true, value: { register: async u => { n.reg.push(u); registered = true; return reg; }, get ready() { return Promise.resolve(reg); }, getRegistration: async () => (registered ? reg : undefined) } });
})();`;

function engine({ push = true, vapid = KEY } = {}) {
  const seen = [];
  const s = http.createServer((req, res) => {
    res.setHeader('access-control-allow-origin', '*'); res.setHeader('access-control-allow-headers', 'content-type'); res.setHeader('access-control-allow-methods', 'GET,POST,DELETE,OPTIONS'); res.setHeader('content-type', 'application/json');
    if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
    let b = ''; req.on('data', d => b += d); req.on('end', () => {
      seen.push({ m: req.method, u: req.url, body: b ? JSON.parse(b) : null });
      if (req.url === '/api/notify/config') return res.end(JSON.stringify({ channels: { webhook: false, email: true, push }, vapidPublicKey: vapid }));
      if (req.url === '/api/notify/test') return res.end(JSON.stringify({ sent: ['email', 'push'], failed: [{ channel: 'webhook', reason: 'not configured' }] }));
      res.end(JSON.stringify({ ok: true }));
    });
  });
  return new Promise(r => s.listen(0, '127.0.0.1', () => r({ s, seen, url: 'http://127.0.0.1:' + s.address().port })));
}
const liveUrl = e => `${base}index.html?mode=live&vault=0x${'1'.repeat(40)}&registry=0x${'6'.repeat(40)}&explorerApi=off&rpc=${encodeURIComponent('http://127.0.0.1:1')}&engine=${encodeURIComponent(e)}#/notifications`;
const open = async (url, o = {}, extra = {}) => { const r = await newPage(browser, { width: 360, ...extra }); await r.page.addInitScript(stubs(o)); await r.page.goto(url); await r.page.waitForSelector('#nbox .card'); return r; };
const n = page => page.evaluate(() => window.__n);

// ---- permission and registration are never touched on load, on any page
{
  const r = await newPage(browser, { width: 360 }); await r.page.addInitScript(stubs());
  for (const route of ['home', 'queue', 'receipts', 'rules', 'shield', 'redteam', 'connect', 'payee', 'notifications']) { await r.page.goto(`${base}index.html#/${route}`); await r.page.waitForSelector('#view h1'); await r.page.waitForTimeout(80); }
  for (const u of ['proof.html?demo=1', 'tour.html?demo=1', 'messages.html', 'sentry.html']) { await r.page.goto(base + u); await r.page.waitForTimeout(150); }
  const c = await n(r.page);
  check('PERMISSION IS NEVER ASKED ON LOAD: nine app screens and four other pages, zero requests', c.perm === 0, JSON.stringify(c));
  check('and no service worker is registered by merely opening pages', c.reg.length === 0 && c.sub.length === 0);
  check('no console errors across all of them', r.errors.length === 0, r.errors.join(' | '));
  await r.ctx.close();
}

// ---- the demo: everything Simulated
{
  const r = await open(`${base}index.html#/notifications`);
  const t = await r.page.textContent('#nbox');
  check('five things you will be told, in plain words', (await r.page.locator('#nbox .list li').count()) === 5 && t.includes('A payment is waiting for your approval.') && t.includes('one message every 10 minutes at most'));
  check('the demo is labelled Simulated, all three channels Off, and push cannot be turned on', (await r.page.locator('#nchan .pill').textContent()) === 'Simulated' && (await r.page.locator('#nchan .st', { hasText: 'Off' }).count()) === 3 && (await r.page.locator('#nenable').isDisabled()) && (await r.page.textContent('#nwhy')).includes('Simulated: the demo has no engine, so push is off.'));
  check('the iPhone line is there', (await r.page.textContent('#nios')).includes('On iPhone and iPad, push works only after you tap Share, then Add to Home Screen'));
  check('before any tap: no permission request', (await n(r.page)).perm === 0);
  await r.page.click('#ntest'); await r.page.waitForFunction(() => document.getElementById('nres').textContent.includes('Simulated'));
  const c = await n(r.page);
  check('ONE TAP: exactly one permission request, then a local notification that opens the Queue', c.perm === 1 && c.shown.length === 1 && c.shown[0].t === 'Parapet test' && c.shown[0].x.body.includes('is waiting for your approval') && c.shown[0].x.data.url === '#/queue' && c.reg.join() === 'sw.js');
  check('the result says it came from this page and nothing was sent by the engine', (await r.page.textContent('#nres')).includes('A notification was shown by this page. Nothing was sent by the engine.'));
  await r.page.click('#ntest'); await r.page.waitForFunction(() => window.__n.shown.length === 2);
  check('a second test does not ask again', (await n(r.page)).perm === 1);
  await r.page.screenshot({ path: '../screens/notifications-360-light.png', fullPage: true }); await r.ctx.close();
}
{
  const r = await open(`${base}index.html#/notifications`, { permission: 'denied' });
  check('blocked in the browser: says so and tells where to change it', (await r.page.textContent('#ndev')).includes('Blocked in your browser settings'));
  await r.page.click('#ntest'); await r.page.waitForFunction(() => document.getElementById('nres').textContent.includes('No notification was shown'));
  check('a test while blocked shows a plain reason and registers nothing', (await r.page.textContent('#nres')).includes('permission is denied.') && (await n(r.page)).shown.length === 0 && (await n(r.page)).perm === 0);
  await r.ctx.close();
  const u = await open(`${base}index.html#/notifications`, { unsupported: true });
  check('a browser with no notifications: says so, nothing breaks', (await u.page.textContent('#ndev')).includes('This browser cannot show notifications') && (await u.page.locator('#nenable').isDisabled()) && u.errors.length === 0, u.errors.join());
  await u.ctx.close();
  const f = await newPage(browser, { width: 360 }); await f.page.addInitScript(stubs()); await f.page.goto(fileUrl('index.html') + '#/notifications'); await f.page.waitForSelector('#nbox .card');
  const fw = await f.page.textContent('#nwhy').catch(() => 'no #nwhy'); check('opened from a file: says notifications need https, button off, no errors', fw.includes('opened from an https address (or localhost), not from a file') && (await f.page.locator('#nenable').isDisabled()) && f.errors.length === 0, fw + ' | ' + f.errors.join(' | '));
  await f.ctx.close();
}

// ---- live engine
{
  const e = await engine();
  const r = await open(liveUrl(e.url)); await r.page.waitForFunction(() => document.querySelectorAll('#nchan .st').length === 3 && !document.getElementById('nchan').textContent.includes('Unknown'));
  check('LIVE: channels read from the engine: Email On, Push On, Webhook Off, no Simulated label', (await r.page.locator('#nchan .row', { hasText: 'Email' }).textContent()).includes('On') && (await r.page.locator('#nchan .row', { hasText: 'Push to a device' }).textContent()).includes('On') && (await r.page.locator('#nchan .row', { hasText: 'Webhook' }).textContent()).includes('Off') && (await r.page.locator('#nchan .pill').count()) === 0);
  check('Turn on is available and nothing has been asked yet', !(await r.page.locator('#nenable').isDisabled()) && (await n(r.page)).perm === 0);
  await r.page.click('#nenable'); await r.page.waitForSelector('#ndisable');
  const c = await n(r.page), post = e.seen.find(x => x.m === 'POST' && x.u === '/api/notify/subscribe');
  check('TURN ON: one permission request, sw.js registered, subscribed with userVisibleOnly and the engine\'s own key', c.perm === 1 && c.reg.join() === 'sw.js' && c.sub.length === 1 && c.sub[0].uvo === true && JSON.stringify(c.sub[0].key) === JSON.stringify(KEYBYTES));
  check('the engine received the subscription (endpoint and keys)', post && post.body.endpoint === 'https://push.test/abc' && post.body.keys.p256dh === 'p');
  check('the page now says Push is on and offers Turn off', (await r.page.textContent('#ndev')).includes('Push is on'));
  await r.page.evaluate(() => { location.hash = '#/home'; }); await r.page.waitForSelector('#bal, #status');
  await r.page.evaluate(() => { location.hash = '#/notifications'; }); await r.page.waitForSelector('#nbox .card'); await r.page.waitForSelector('#ndisable');
  check('leaving the screen and coming back: the page asks the browser and still knows it is subscribed', (await r.page.textContent('#ndev')).includes('Push is on'));
  await r.page.click('#ntest'); await r.page.waitForFunction(() => document.getElementById('nres').textContent.includes('Sent'));
  const rt = await r.page.textContent('#nres');
  check('TEST: which channels succeeded and which failed, with the reason', rt.includes('Sent') && rt.includes('email') && rt.includes('push') && rt.includes('Not sent') && rt.includes('webhook, not configured'), rt);
  check('a live test does not use a local notification', (await n(r.page)).shown.length === 0);
  await r.ctx.close(); e.s.close();
}
{
  const e = await engine(); const r = await open(liveUrl(e.url)); await r.page.waitForSelector('#nenable:not([disabled])');
  await r.page.click('#nenable'); await r.page.waitForSelector('#ndisable'); await r.page.click('#ndisable'); await r.page.waitForSelector('#nenable');
  const del = e.seen.find(x => x.m === 'DELETE');
  check('TURN OFF: unsubscribed in the browser, and the engine got DELETE with the endpoint', (await n(r.page)).unsub === 1 && del && del.u === '/api/notify/subscribe' && del.body.endpoint === 'https://push.test/abc');
  await r.ctx.close(); e.s.close();
  const d = await engine({ push: false, vapid: null }); const p = await open(liveUrl(d.url)); await p.page.waitForFunction(() => !document.getElementById('nchan').textContent.includes('Unknown'));
  check('engine without push: says push is not set up, button off', (await p.page.textContent('#nwhy')).includes('Push is not set up on the engine.') && (await p.page.locator('#nenable').isDisabled()));
  await p.ctx.close(); d.s.close();
  const x = await open(liveUrl('http://127.0.0.1:1')); await x.page.waitForFunction(() => document.getElementById('nchan').textContent.includes('Unknown'));
  check('engine unreachable: channels say Unknown, a plain reason, and the test falls back to this page only', (await x.page.textContent('#nwhy')).includes('The engine is not reachable') && (await x.page.locator('#nenable').isDisabled()) && (await x.page.textContent('#nbox')).includes('Nothing is sent by the engine'));
  await x.ctx.close();
}

// ---- the dot on the Queue tab, the manifest, widths
{
  const r = await newPage(browser, { width: 360 }); await r.page.goto(`${base}index.html?step=25&latency=0#/home`); await r.page.waitForSelector('#bal');
  check('Queue tab: a dot while something needs approval, and the number', (await r.page.locator('.tabs a[data-route=queue] .pip').count()) === 1 && (await r.page.getAttribute('.tabs a[data-route=queue]', 'aria-label')) === 'Queue, 2 waiting');
  await r.page.evaluate(async () => { for (const p of Store.snap.pending) await Api.backend.rejectPayment(Api.owner(), p.receiptId); await Store.load(); });
  await r.page.waitForFunction(() => document.querySelectorAll('.tabs a[data-route=queue] .pip').length === 0);
  check('and the dot is gone when nothing is waiting', (await r.page.getAttribute('.tabs a[data-route=queue]', 'aria-label')) === 'Queue');
  await r.ctx.close();
  const man = JSON.parse(fs.readFileSync(path.join(webDir, 'manifest.webmanifest'), 'utf8')), html = fs.readFileSync(path.join(webDir, 'index.html'), 'utf8');
  check('manifest: name, standalone, start page, a theme colour, an icon that exists, and the page links it', man.name === 'Parapet' && man.display === 'standalone' && man.start_url.startsWith('index.html') && /^#[0-9A-F]{6}$/i.test(man.theme_color) && man.icons.every(i => fs.existsSync(path.join(webDir, i.src))) && html.includes('rel="manifest" href="manifest.webmanifest"') && html.includes('name="theme-color"'));
  check('the manifest and the worker are served with the right types', (await (await fetch(base + 'sw.js')).text()).includes("addEventListener('push'") && (await fetch(base + 'manifest.webmanifest')).status === 200);
  for (const [w, scheme] of [[360, 'dark'], [768, 'light'], [1100, 'light']]) {
    const x = await open(`${base}index.html#/notifications`, {}, { width: w, scheme });
    const m = await x.page.evaluate(() => ({ sw: document.documentElement.scrollWidth <= innerWidth, h1: document.querySelectorAll('h1').length, small: [...document.querySelectorAll('a,button')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().height < 43.5 && !e.closest('.list')).map(e => (e.id || e.textContent).trim().slice(0, 14)) }));
    check(`[${w}px ${scheme}] one h1, no sideways scroll, tap targets ok`, m.h1 === 1 && m.sw && m.small.length === 0, JSON.stringify(m));
    if (w === 360) await x.page.screenshot({ path: '../screens/notifications-360-dark.png', fullPage: true });
    await x.ctx.close();
  }
}
await browser.close(); srv.close(); done();
