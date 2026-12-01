// T3.6 check: receipts list, plain messages, explorer links, and the test page with all ten messages.
import { chromium } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { serve, newPage, reporter, webDir } from './lib.mjs';
const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();

// the ten messages as written in INTERFACES.md section 9
const md = fs.readFileSync(path.resolve(webDir, '../docs/INTERFACES.md'), 'utf8');
const sec = md.slice(md.indexOf('## 9. Plain language messages'), md.indexOf('## 10.'));
const spec = [...sec.matchAll(/^\| (\w+) \| (.+) \|$/gm)].filter(m => m[1] !== 'Block').map(m => [m[1], m[2]]);

{ // the test page
  for (const w of [360, 1100]) {
    const { ctx, page, errors } = await newPage(browser, { width: w });
    await page.goto(base + 'messages.html'); await page.waitForSelector('#ten li');
    const got = await page.evaluate(() => [...document.querySelectorAll('#ten li')].map(li => [li.dataset.reason, li.querySelector('.row.small + .small, .small:not(.row):not(.muted)')?.textContent]));
    check(`[${w}px] messages.html shows all ten, word for word as INTERFACES.md section 9`, spec.length === 10 && JSON.stringify(got) === JSON.stringify(spec), JSON.stringify(got.filter((g, i) => g[1] !== spec[i][1])));
    check(`[${w}px] messages.html no sideways scroll, no console errors`, (await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)) && errors.length === 0, errors.join());
    if (w === 360) await page.screenshot({ path: '../screens/messages-360-light.png', fullPage: true });
    await ctx.close();
  }
}

const URL = base + 'index.html?step=25&latency=0#/receipts';
const { ctx, page, errors } = await newPage(browser, { width: 360 });
await page.goto(URL); await page.waitForSelector('#rl');
const counts = () => page.evaluate(() => [...document.querySelectorAll('.filters .btn')].map(b => b.textContent.trim()).join('|'));
check('filters with counts from the seed day', (await counts()) === 'All 8|Paid 4|Blocked 2|Waiting 2|Rejected 0', await counts());
await page.click('[data-f=Blocked]');
check('Blocked filter shows only blocked rows with their message', (await page.locator('#rl > li').count()) === 2 && (await page.textContent('#rl')).includes('This payee is not on the approved list.') && (await page.textContent('#rl')).includes('This is more than the agent may spend in one payment.'));
await page.click('[data-f=Rejected]');
check('empty filter says so', (await page.textContent('#r')).includes('No receipts of this kind.'));
await page.click('[data-f=all]');

// Export CSV: built client side from the receipts on screen (INTERFACES 1.25)
{
  const HEADER = 'time_utc,status,amount_tusd8,payee_name,payee_address,reason_code,plain_reason,tx_hash,explorer_url';
  const [dl] = await Promise.all([page.waitForEvent('download'), page.click('#csv')]);
  const lines = fs.readFileSync(await dl.path(), 'utf8').trim().split(/\r?\n/);
  check('Export CSV downloads a .csv file', /^parapet-receipts-\d{4}-\d{2}-\d{2}\.csv$/.test(dl.suggestedFilename()), dl.suggestedFilename());
  check('CSV header is exactly the one in INTERFACES 1.25, one row per receipt on screen', lines[0] === HEADER && lines.length === 9, lines[0] + ' / ' + lines.length);
  const blocked = lines.find(l => l.includes(',Blocked,'));
  check('a blocked row has the status, the reason code and the plain reason', /^\d{4}-\d{2}-\d{2}T[\d:.]+Z,Blocked,[\d.]+,[^,]*,0x[0-9a-fA-F]{40},[A-Za-z]+,[^,]+,0x[0-9a-f]{64},$/.test(blocked) || /^\d{4}-\d{2}-\d{2}T[\d:.]+Z,Blocked,[\d.]+,[^,]*,0x[0-9a-fA-F]{40},[A-Za-z]+,"?[^"]+"?,0x[0-9a-f]{64},$/.test(blocked), blocked);
  check('the toast says what happened', (await page.textContent('#toasts')).includes('Saved 8 receipts as a CSV file.'));
  // formula injection guard, on the real builder
  const g = await page.evaluate(() => Core.receiptsToCsv([{ time: 1700000000, kind: 'Paid', amount: '100000', payeeName: '=HYPERLINK("x")', payee: '0x3333333333333333333333333333333333333333', txHash: '0x' + 'ab'.repeat(32) }, { time: 1700000000, kind: 'Paid', amount: '100000', payeeName: '@SUM(1)', payee: '+1', txHash: '' }, { time: 1700000000, kind: 'Paid', amount: '100000', payeeName: '-2+3', payee: 'a,b', txHash: '' }], ''));
  check('values starting with = + - @ get a single quote in front', g.includes(`"'=HYPERLINK(""x"")"`) && g.includes(",'@SUM(1),'+1,") && g.includes(",'-2+3,\"a,b\","), g);
}

// produce all ten reasons through the engine submit call
await page.evaluate(async () => {
  const b = Api.backend, o = Api.owner(), A = b.info.demoAgent, C = { acme: '0x3333333333333333333333333333333333333333', pixel: '0x4444444444444444444444444444444444444444', bad: '0x9999999999999999999999999999999999999999' };
  const now = Math.floor(Date.now() / 1000), big = x => ({ dailyBudget: '3000000', perPaymentCap: '1000000', approvalThreshold: '500000', expiry: String(now + 99999), ...x });
  const sub = (p, extra) => b.submitPayment({ owner: o, payee: C.acme, amount: '100000', payeeName: 'Acme Data Ltd', reason: 'test', ...p, ...extra });
  const mk = async (addr, exp) => { await b.setAgent(o, addr, big({ expiry: String(exp) })); await b.setPayeeAllowed(o, addr, C.acme, true); };
  const rev = '0x1212121212121212121212121212121212121212', exp = '0x3434343434343434343434343434343434343434';
  await mk(rev, now + 9999); await b.revokeAgent(o, rev); await sub({ agent: rev });                 // AgentRevoked
  await mk(exp, now + 20); b.clockJump(40); await sub({ agent: exp });                               // AgentExpired
  await sub({ amount: '0' });                                                                          // AmountZero
  const k = '0x' + 'ab'.repeat(32); await sub({ idempotencyKey: k }); await sub({ idempotencyKey: k }); // DuplicateKey
  await sub({ payee: C.bad });                                                                         // PayeeNotAllowed
  await sub({ payeeName: 'Nobody Registered Ltd' });                                                   // PayeeNotRegistered
  await sub({ payee: C.pixel });                                                                       // PayeeNameMismatch
  await sub({ amount: '1500000' });                                                                    // ExceedsPerPaymentCap
  const sp = BigInt(await b.spentToday(o, A));
  await b.updateRules(o, A, big({ dailyBudget: (sp + 60000n).toString(), perPaymentCap: '100000', approvalThreshold: '100000' })); await sub({ amount: '100000' }); // ExceedsDailyBudget
  await b.updateRules(o, A, big({})); const bal = BigInt(await b.balanceOf(o)); await b.withdraw(o, (bal - 50000n).toString()); await sub({ amount: '100000' }); // InsufficientBalance
  await Store.load();
});
await page.click('[data-f=Blocked]');
const text = await page.textContent('#rl');
const missing = spec.filter(([, msg]) => !text.includes(msg)).map(s => s[0]);
check('all ten plain messages appear on the Receipts screen', missing.length === 0, 'missing: ' + missing.join());

// detail
await page.click('[data-f=all]');
const blockedRow = page.locator('#rl > li', { hasText: 'This payee is not on the approved list.' }).first();
await blockedRow.locator('summary').click();
const bd = await blockedRow.locator('.detail').textContent();
check('blocked detail: why, the code name, payment key, transaction, sentry small and blocked', bd.includes('Why it was blocked') && bd.includes('(PayeeNotAllowed)') && bd.includes('Payment key') && bd.includes('Transaction') && (await blockedRow.locator('.detail svg.sentry.sm[data-state=blocked]').count()) === 1);
check('detail sentry is 48 px', Math.round((await blockedRow.locator('.detail svg').boundingBox()).width) === 48);
const paid = page.locator('#rl > li', { hasText: 'Paid' }).first(); await paid.locator('summary').click();
const pd = await paid.locator('.detail').textContent();
check('paid detail: receipt id, reason hash, agent reason in quotes, sentry approved', /Receipt id0x[0-9a-f]{64}/.test(pd) && pd.includes('Reason hash0x') && pd.includes('(not checked on chain)') && (await paid.locator('.detail svg[data-state=approved]').count()) === 1, pd.slice(0, 160));
const rid = (await paid.locator('.detail .kv', { hasText: 'Receipt id' }).locator('dd').textContent()).trim();
const expectId = await page.evaluate(() => { const r = Store.snap.rows.find(x => x.kind === 'Paid'); return r.receiptId; });
check('receipt id shown is the real one', rid === expectId);

// explorer links appear in live mode (mock shows demo hashes with no link)
check('mock mode: demo hash is labelled, not linked', (await paid.locator('.detail a').count()) === 0 && pd.includes('demo hash'));
await page.evaluate(() => { PARAPET_CONFIG.mode = 'live'; });
await page.evaluate(() => Store.load());
await page.click('[data-f=Paid]');
const link = page.locator('#rl details').first(); await link.locator('summary').click();
const href = await link.locator('.detail a').getAttribute('href'), tx = await page.evaluate(() => Store.snap.rows.find(x => x.kind === 'Paid').txHash);
check('live mode: explorer link is https://explorer-test.qday.info/tx/<hash>, opens in a new tab safely', href === 'https://explorer-test.qday.info/tx/' + tx && (await link.locator('.detail a').getAttribute('rel')) === 'noopener' && (await link.locator('.detail a').getAttribute('target')) === '_blank', href);
await page.evaluate(() => { PARAPET_CONFIG.mode = 'mock'; });

// show more, and hostile text is text
await page.click('[data-f=all]');
await page.evaluate(async () => { for (let i = 0; i < 14; i++) await Api.backend.submitPayment({ owner: Api.owner(), payee: '0x9999999999999999999999999999999999999999', amount: '10000', payeeName: i === 0 ? '<img src=x onerror="window.__xss=1">' : 'Spam ' + i, reason: '<script>window.__xss=2</script>' }); await Store.load(); });
check('over 20 rows: Show more button with the count', (await page.locator('#more').count()) === 1 && (await page.locator('#rl > li').count()) === 20);
await page.click('#more'); check('Show more reveals the rest', (await page.locator('#more').count()) === 0 && (await page.locator('#rl > li').count()) > 20);
const x = await page.evaluate(() => ({ xss: window.__xss, img: document.querySelectorAll('#rl img').length, txt: document.getElementById('rl').textContent.includes('<img src=x onerror=') }));
check('hostile payee name is shown as plain text, nothing runs', x.xss === undefined && x.img === 0 && x.txt, JSON.stringify(x));
check('no console errors', errors.length === 0, errors.join(' | '));
await ctx.close();

for (const [w, scheme] of [[360, 'light'], [360, 'dark'], [768, 'light'], [1100, 'light']]) {
  const r = await newPage(browser, { width: w, scheme });
  await r.page.goto(URL); await r.page.waitForSelector('#rl');
  const m = await r.page.evaluate(() => ({ sw: document.documentElement.scrollWidth <= innerWidth, small: [...document.querySelectorAll('a,button,summary')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().height < 43.5).map(e => e.textContent.trim().slice(0, 15)) }));
  check(`[${w}px ${scheme}] no sideways scroll, tap targets ok`, m.sw && m.small.length === 0, m.small.join());
  await r.page.screenshot({ path: `../screens/receipts-${w}-${scheme}.png`, fullPage: true });
  await r.ctx.close();
}
await browser.close(); srv.close(); done();
