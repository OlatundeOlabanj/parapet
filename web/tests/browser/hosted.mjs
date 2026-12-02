// T3.15 check: the hosted demo. The web/ folder served as is, no wallet, the engine switched off.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { chromium } from 'playwright';
import { serve, newPage, reporter, webDir } from './lib.mjs';
import { createFakeChain } from '../helpers/fakechain.mjs';

const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const OWNER = '0x2222222222222222222222222222222222222222';
const sheetCount = page => page.locator('dialog[open]').count();
const offErrors = errs => errs.filter(e => !/127\.0\.0\.1:1|ERR_CONNECTION_REFUSED|ERR_UNSAFE_PORT/.test(e));

// the hosted files only load from the CDN pinned in the pages; the explorer appears only as a link a person can tap
for (const f of fs.readdirSync(webDir).filter(f => f.endsWith('.html'))) {
  const hosts = [...fs.readFileSync(path.join(webDir, f), 'utf8').matchAll(/(?:src|href)="(https?:\/\/[^"/]+)/g)].map(m => m[1]);
  check(`${f}: the only outside host it loads is the pinned CDN`, hosts.every(h => h === 'https://cdn.jsdelivr.net' || h === 'https://explorer-test.qday.info'), hosts.join());
}

const c = await createFakeChain(); c.S.block += 10;
for (const id of ['prompt_injection', 'overspend', 'wrong_payee', 'expired_key', 'replay']) await c.M.runAttack(id, OWNER);
let engineUp = false;
const eng = http.createServer((req, res) => { res.setHeader('access-control-allow-origin', '*'); res.setHeader('content-type', 'application/json'); if (req.method === 'OPTIONS') { res.writeHead(204); return res.end(); }
  if (!engineUp) { res.writeHead(503); return res.end('{"error":{"code":"down","message":"down"}}'); }
  if (req.url === '/api/catalog') return res.end(JSON.stringify({ resources: [{ id: 'market-brief', title: 'Weekly market brief', amount: '0.10' }] }));
  res.end(JSON.stringify({ status: 'ok' })); });
await new Promise(r => eng.listen(0, '127.0.0.1', r)); const E = 'http://127.0.0.1:' + eng.address().port;
const qs = (engine) => `mode=live&vault=${c.A.vault}&registry=${c.A.registry}&vaultBlock=999000&registryBlock=999000&rpc=${encodeURIComponent(c.url)}&explorerApi=off&engine=${encodeURIComponent(engine)}&merchant=${encodeURIComponent(engine)}`;
const DEAD = 'http://127.0.0.1:1';

{ // no wallet, engine off, a read only owner link
  const r = await newPage(browser, { width: 360 }); const origins = new Set();
  r.page.on('request', q => origins.add(new URL(q.url()).origin));
  await r.page.goto(`${base}index.html?${qs(DEAD)}&owner=${OWNER}#/home`);
  await r.page.waitForFunction(() => /4\.05 tUSD8/.test(document.getElementById('bal')?.textContent || ''), null, { timeout: 15000 });
  const m = await r.page.evaluate(() => ({ pill: document.getElementById('ro-pill').textContent, hidden: document.getElementById('ro-pill').hidden, demo: !document.getElementById('demo-pill').hidden, banner: document.getElementById('mode-banner').textContent, text: document.getElementById('status').textContent, rows: document.querySelectorAll('#recent li').length, go: !!document.getElementById('go'), wallet: typeof window.ethereum }));
  check('NO WALLET, ENGINE OFF: the page shows the vault from the chain: balance 4.05, spent 0.85 of 3.00, rules, 2 waiting, 5 recent rows', m.text.includes('4.05') && m.text.includes('0.85 of 3.00 tUSD8') && m.text.includes('Hard cap: nothing over 1.00 tUSD8 per payment is ever sent') && /Waiting for you: 2/.test(m.text) && m.rows === 5 && m.wallet === 'undefined', m.text.slice(0, 120));
  check('after the red team ran, Home still shows the real agent (0x7777), not the short lived test key', (await r.page.textContent('#status')).includes('0x7777...7777'));
  check('the header says Read only, and the Demo data label is not shown on live data', !m.hidden && m.pill === 'Read only' && !m.demo);
  check('the banner says what is off and what still works', m.banner.includes('Read only. The engine at ' + DEAD + ' is not reachable, so the agent, the red team and the payee name check are off.') && m.banner.includes('Balances, rules and receipts are read from the chain.') && m.banner.includes('Your wallet can still approve, reject and revoke.') && m.banner.includes('You are viewing the vault of 0x2222...2222 without a wallet.'));
  check('the run panel is off and the page says why', !m.go && (await r.page.textContent('#engine-off')).includes('The agent run panel is off because the engine is not reachable.'));
  check('the banner has a Check again button of at least 44 px and a link to the proof page that keeps the chain settings', (await r.page.locator('#retry-engine').boundingBox()).height >= 43.5 && (await r.page.getAttribute('#mode-banner a', 'href')).startsWith('proof.html?mode=live&vault='));
  await r.page.screenshot({ path: '../screens/hosted-readonly-360-light.png', fullPage: true });
  // receipts with real explorer links, still no engine and no wallet
  await r.page.evaluate(() => { location.hash = '#/receipts'; }); await r.page.waitForSelector('#rl details');
  await r.page.locator('#rl details').first().locator('summary').click();
  check('receipts: 8+ rows with a real explorer link in the detail', (await r.page.locator('#rl > li').count()) >= 8 && (await r.page.locator('#rl details .detail a[href^="https://explorer-test.qday.info/tx/0x"]').count()) >= 1);
  // Export CSV works read only too, with real explorer links in the file
  {
    const [dl] = await Promise.all([r.page.waitForEvent('download'), r.page.click('#csv')]);
    const lines = fs.readFileSync(await dl.path(), 'utf8').trim().split(/\r?\n/);
    check('read only: Export CSV downloads, exact header, a row with the real explorer link', lines[0] === 'time_utc,status,amount_tusd8,payee_name,payee_address,reason_code,plain_reason,tx_hash,explorer_url' && lines.length >= 9 && /,https:\/\/explorer-test\.qday\.info\/tx\/0x[0-9a-f]{64}$/.test(lines[1]), lines[0] + ' | ' + lines[1]);
  }
  // rules: read, and owner actions explain themselves
  await r.page.evaluate(() => { location.hash = '#/rules'; }); await r.page.waitForSelector('#worstline');
  check('rules: the worst case line is computed from the chain', (await r.page.textContent('#worstline')).includes('the most it can move today is 2.15 tUSD8'));
  await r.page.fill('#famt', '0.10'); await r.page.click('#dep');
  check('deposit without the owner wallet: a plain message and no sheet', (await r.page.locator('.toast', { hasText: 'You are viewing this vault read only. Connect the owner\'s wallet to do this.' }).count()) === 1 && (await sheetCount(r.page)) === 0);
  await r.page.evaluate(() => { location.hash = '#/queue'; }); await r.page.waitForSelector('#q article');
  await r.page.locator('[data-act=approve]').first().click(); await r.page.waitForTimeout(100);
  check('approve without the owner wallet: the same plain message, no sheet, nothing sent', (await sheetCount(r.page)) === 0 && c.stats.sent.length === 0);
  await r.page.click('#revoke'); await r.page.waitForTimeout(100);
  check('revoke without the owner wallet: the same, no sheet', (await sheetCount(r.page)) === 0 && c.stats.sent.length === 0);
  // engine only pages degrade in words
  await r.page.evaluate(() => { location.hash = '#/redteam'; }); await r.page.waitForSelector('#rt-off');
  const rtt = await r.page.textContent('#rt'), rta = await r.page.locator('#rt a').evaluateAll(a => a.map(x => x.getAttribute('href').slice(0, 30)));
  check('red team: says the engine is needed and points to the proof page', rtt.includes('The red team needs the engine, and it is not reachable') && rta.length === 1 && rta[0].startsWith('proof.html'), rtt.slice(0, 120) + ' ' + JSON.stringify(rta));
  await r.page.evaluate(() => { location.hash = '#/payee'; }); await r.page.waitForSelector('#pf');
  await r.page.fill('#pname', 'Acme Data Ltd'); await r.page.fill('#paddr', '0x3333333333333333333333333333333333333333'); await r.page.click('#pf button[type=submit]'); await r.page.waitForSelector('#payee-off');
  check('payee name check: says the engine is needed and points to the Shield', (await r.page.textContent('#payee-off')).includes('needs the engine') && (await r.page.locator('#payee-off a[href="#/shield"]').count()) === 1);
  await r.page.evaluate(() => { location.hash = '#/shield'; }); await r.page.waitForSelector('#sf'); await r.page.waitForFunction(() => document.querySelectorAll('#pick option').length > 2);
  await r.page.fill('#saddr', '0x' + '3'.repeat(40)); await r.page.click('#sf button[type=submit]'); await r.page.waitForSelector('#sout');
  check('the Payee Shield still works with the engine off (it reads the registry from the chain)', (await r.page.textContent('#sout .st')) === 'Safe');
  const local = [...origins].filter(o => o !== new URL(base).origin);
  check('the page only talked to the static host, the fake node, the pinned CDN and the (dead) engine', local.every(o => [c.url, 'https://cdn.jsdelivr.net', DEAD].includes(o)), [...origins].join(' '));
  check('no console errors except the engine being unreachable', offErrors(r.errors).length === 0, offErrors(r.errors).join(' | '));
  await r.ctx.close();
}

{ // the proof page on the same host, no engine, no wallet, no owner
  const r = await newPage(browser, { width: 360 });
  await r.page.goto(`${base}proof.html?${qs(DEAD)}`); await r.page.waitForFunction(() => document.querySelectorAll('#att article .st.stop').length === 5, null, { timeout: 15000 });
  check('the proof page shows the five blocked attacks straight from the chain with the engine off', (await r.page.locator('#att article a[href^="https://explorer-test.qday.info/tx/0x"]').count()) === 5 && offErrors(r.errors).length === 0);
  await r.ctx.close();
}

{ // the engine comes back: Check again
  engineUp = false;
  const r = await newPage(browser, { width: 360 });
  await r.page.goto(`${base}index.html?${qs(E)}&owner=${OWNER}#/home`); await r.page.waitForSelector('#retry-engine');
  check('engine answering 503 counts as down', !(await r.page.locator('#ro-pill').isHidden()) && (await r.page.locator('#go').count()) === 0);
  engineUp = true; await r.page.click('#retry-engine');
  await r.page.waitForFunction(() => document.getElementById('ro-pill').hidden && document.getElementById('go') && !document.getElementById('engine-off'), null, { timeout: 15000 });
  check('after Check again: the Read only label and the engine message are gone and the run panel is back', !(await r.page.textContent('#mode-banner')).includes('Read only.') && (await r.page.locator('#engine-off').count()) === 0 && (await r.page.locator('#go').count()) === 1);
  await r.ctx.close();
}

{ // Demo data label wherever mock data is on
  const r = await newPage(browser, { width: 360 });
  for (const route of ['home', 'queue', 'receipts', 'rules', 'shield', 'redteam', 'connect', 'payee']) {
    await r.page.goto(`${base}index.html#/${route}`); await r.page.waitForSelector('#view h1');
    check(`mock data on #/${route}: the Demo data label is visible`, (await r.page.locator('#demo-pill').isVisible()) && (await r.page.textContent('#demo-pill')) === 'Demo data' && (await r.page.locator('#ro-pill').isHidden()));
  }
  for (const [u, label] of [['proof.html?demo=1', 'Demo data, not a proof'], ['tour.html?demo=1', 'Demo data']]) { await r.page.goto(base + u); await r.page.waitForSelector('#p, #t'); check(`${u}: labelled`, (await r.page.textContent('#demo-pill')) === label); }
  check('and the demo needs no setup: no console errors on any of them', r.errors.length === 0, r.errors.join(' | '));
  await r.ctx.close();
}
eng.close(); await c.close(); await browser.close(); srv.close(); done();
