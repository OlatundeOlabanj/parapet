// T3.5 check: approval queue. Approve, reject, revoke, each with a confirmation that states the effect.
import { chromium } from 'playwright';
import { serve, newPage, reporter } from './lib.mjs';
const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const URL = base + 'index.html?step=25&latency=0#/queue';
const open = async (extra = {}) => { const r = await newPage(browser, { width: 360, ...extra }); await r.page.goto(URL); await r.page.waitForSelector('#q article, #q .empty'); return r; };
const sheet = page => page.locator('dialog[open]');
const state = page => page.evaluate(() => ({ bal: Store.snap.balance, pend: Store.snap.pending.length, sentry: Store.sentryState(), badge: document.querySelector('.tabs a[data-route=queue]').getAttribute('aria-label'), rows: Store.snap.rows.map(r => r.kind + ':' + r.amount) }));

{ // layout, content
  for (const w of [360, 768, 1100]) {
    const { ctx, page, errors } = await open({ width: w });
    const m = await page.evaluate(() => ({ cards: document.querySelectorAll('#q article').length, sw: document.documentElement.scrollWidth <= innerWidth, big: Math.round(document.querySelector('#revoke').getBoundingClientRect().height), small: [...document.querySelectorAll('a,button')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().height < 43.5).map(e => e.textContent.trim().slice(0, 15)), text: document.getElementById('q').textContent }));
    check(`[${w}px] two pending cards, big revoke button (56 px), no sideways scroll, tap targets ok`, m.cards === 2 && m.big >= 56 && m.sw && m.small.length === 0, JSON.stringify([m.cards, m.big, m.sw, m.small]));
    if (w === 360) {
      check('card shows payee name, amount, address, the agent\'s reason in quotes and that it is not checked on chain', m.text.includes('Acme Data Ltd') && m.text.includes('0.75 tUSD8') && m.text.includes('0x3333333333333333333333333333333333333333') && m.text.includes('"Buying the quarterly dataset for the monthly report"') && m.text.includes('not checked on chain'));
      check('card says the contract already checked payee, limits and balance', m.text.includes('The contract already checked the payee, the limits and your balance.'));
    }
    check(`[${w}px] no console errors`, errors.length === 0, errors.join(' | '));
    await ctx.close();
  }
}
{ // approve: the sheet states the effect, cancel changes nothing, confirm moves money and the sentry
  const { ctx, page } = await open();
  const acme = page.locator('article', { hasText: 'Acme Data Ltd' });
  await acme.locator('[data-act=approve]').click();
  const t = await sheet(page).textContent();
  check('approve sheet states the effect in tUSD8', t.includes('You are about to send 0.75 tUSD8 to Acme Data Ltd.') && t.includes('Your vault balance goes from 4.10 tUSD8 to 3.35 tUSD8.') && t.includes('0.80 of 3.00 tUSD8 becomes 1.55') && t.includes('This cannot be undone.'), t);
  check('sheet has no sentry (money decision)', (await sheet(page).locator('svg').count()) === 0);
  check('focus starts on the safe button', (await page.evaluate(() => document.activeElement.textContent)) === 'Not now');
  await sheet(page).locator('[data-a=no]').click();
  let s = await state(page);
  check('cancel changes nothing', s.bal === '4100000' && s.pend === 2 && s.sentry === 'idle');
  await acme.locator('[data-act=approve]').click(); await page.keyboard.press('Escape');
  check('Escape closes the sheet and changes nothing', (await sheet(page).count()) === 0 && (await state(page)).pend === 2);
  await acme.locator('[data-act=approve]').click(); await sheet(page).locator('[data-a=yes]').click();
  await page.waitForFunction(() => Store.snap.pending.length === 1);
  s = await state(page);
  check('confirm: balance 3.35, one left, sentry approved, nav badge 1', s.bal === '3350000' && s.pend === 1 && s.sentry === 'approved' && s.badge === 'Queue, 1 waiting', JSON.stringify(s));
  check('confirm: the card is gone and the receipt shows as Paid', (await page.locator('article', { hasText: 'Acme Data Ltd' }).count()) === 0 && s.rows.includes('Paid:750000'));
  // reject the other one
  await page.locator('article [data-act=reject]').click();
  const r = await sheet(page).textContent();
  check('reject sheet states that nothing is sent', r.includes('You are about to reject 0.90 tUSD8 to Pixel Fonts LLC.') && r.includes('Nothing is sent and your balance stays 3.35 tUSD8.'), r);
  await sheet(page).locator('[data-a=yes]').click(); await page.waitForFunction(() => Store.snap.pending.length === 0);
  s = await state(page);
  check('reject: balance unchanged, empty state with sentry, rejected receipt', s.bal === '3350000' && s.sentry === 'blocked' && s.rows.includes('Rejected:900000') && (await page.locator('#q .empty').count()) === 1, JSON.stringify(s));
  check('empty state says nothing is waiting', (await page.textContent('#q')).includes('Nothing is waiting for you.'));
  await ctx.close();
}
{ // the contract can refuse an approval: the payment stays waiting and the reason is plain
  const { ctx, page } = await open();
  await page.evaluate(async () => { const b = Api.backend, o = Api.owner(), a = Store.snap.agent; const sp = BigInt(a.spentToday); const exp = String(Math.floor(Date.now() / 1000) + 99999); await b.updateRules(o, a.agent, { dailyBudget: (sp + 1n).toString(), perPaymentCap: (sp + 1n).toString(), approvalThreshold: '1', expiry: exp }); });
  await page.locator('article', { hasText: 'Acme Data Ltd' }).locator('[data-act=approve]').click(); await sheet(page).locator('[data-a=yes]').click();
  await page.waitForSelector('.toast');
  check('blocked approval: plain message, payment stays waiting', (await page.textContent('.toast')).includes('The agent has used its daily budget. The payment stays waiting.') && (await state(page)).pend === 2);
  await ctx.close();
}
{ // revoke: permanent, states what it means, sentry revoked, reachable from Home too
  const { ctx, page } = await open();
  await page.click('#revoke');
  const t = await sheet(page).textContent();
  check('revoke sheet: permanent, never spends again, waiting payments and total, balance stays yours', t.includes('Revoking is permanent.') && t.includes('can never spend again') && t.includes('2 waiting payments totalling 1.65 tUSD8 can no longer be approved.') && t.includes('Your vault balance of 4.10 tUSD8 stays yours.'), t);
  check('revoke sheet: cancel button says Keep agent', (await sheet(page).locator('[data-a=no]').textContent()) === 'Keep agent');
  await sheet(page).locator('[data-a=no]').click();
  check('Keep agent changes nothing', !(await page.evaluate(() => Store.snap.agent.revoked)));
  await page.click('#revoke'); await sheet(page).locator('[data-a=yes]').click();
  await page.waitForFunction(() => Store.snap.agent.revoked);
  const s = await state(page);
  check('revoked: sentry revoked, button disabled, cards say they cannot be approved', s.sentry === 'revoked' && (await page.locator('.big-stop[disabled]').count()) === 1 && (await page.locator('[data-act=approve][disabled]').count()) === 2 && (await page.textContent('#q')).includes('can no longer be approved'), JSON.stringify(s));
  await page.goto(base + 'index.html?step=25&latency=0#/home'); await page.waitForSelector('#bal');
  const home = await page.evaluate(() => ({ st: document.getElementById('status').textContent, hero: document.querySelector('#hero svg').dataset.state, btn: !!document.getElementById('hrevoke') }));
  check('Home after revoke: agent Revoked, sentry revoked, no revoke button', home.st.includes('Revoked') && home.hero === 'revoked' && !home.btn, JSON.stringify(home));
  await ctx.close();
}
{ // Home has the revoke button and uses the same sheet
  const { ctx, page } = await newPage(browser, { width: 360 });
  await page.goto(base + 'index.html?step=25&latency=0#/home'); await page.waitForSelector('#hrevoke');
  await page.click('#hrevoke'); check('Home revoke opens the same permanent sheet', (await sheet(page).textContent()).includes('Revoking is permanent.'));
  await ctx.close();
}

{ // the 24 hour approval window
  const { ctx, page } = await open();
  const cds = () => page.locator('[data-countdown]').allTextContents();
  const t0 = await cds();
  check('each waiting payment shows the time left to approve', t0.length === 2 && t0.every(t => /Time left to approve\s*23 h \d\d min\. After the 24 hour window it can only be rejected\./.test(t)), t0.join(' | '));
  check('inside the window Approve is on', (await page.locator('[data-act=approve][disabled]').count()) === 0);
  const acme = page.locator('article', { hasText: 'Acme Data Ltd' });
  await acme.locator('[data-act=approve]').click();
  await page.evaluate(() => Api.backend.clockJump(86400));   // the window closes while the sheet is open
  await sheet(page).locator('[data-a=yes]').click(); await page.waitForSelector('.toast');
  const toast = await page.textContent('.toast');
  check('a window that closes while the sheet is open: the plain ApprovalExpired sentence, nothing sent', toast.includes('The 24 hour window to approve this payment has passed. It can no longer be approved. You can reject it.') && (await state(page)).bal === '4100000');
  await page.waitForFunction(() => [...document.querySelectorAll('[data-countdown]')].every(e => e.textContent.includes('Expired')));
  const cd = await cds();
  check('both cards now say Expired, with the sentence, and Approve is off on both while Reject stays on', cd.every(t => t.includes('Expired') && t.includes('It can no longer be approved. You can reject it.')) && (await page.locator('[data-act=approve][disabled]').count()) === 2 && (await page.locator('[data-act=reject]:not([disabled])').count()) === 2);
  await acme.locator('[data-act=reject]').click();
  check('Reject after expiry opens the usual sheet', (await sheet(page).textContent()).includes('Nothing is sent'));
  await sheet(page).locator('[data-a=yes]').click(); await page.waitForFunction(() => Store.snap.pending.length === 1);
  const s = await state(page);
  check('rejected after expiry: the balance is unchanged and the receipt shows Rejected', s.bal === '4100000' && s.rows.includes('Rejected:750000'));
  await page.screenshot({ path: '../screens/queue-expired-360-light.png', fullPage: true });
  await ctx.close();
}

for (const [w, scheme] of [[360, 'light'], [360, 'dark'], [1100, 'light']]) {
  const { ctx, page } = await open({ width: w, scheme });
  await page.screenshot({ path: `../screens/queue-${w}-${scheme}.png`, fullPage: true });
  if (w === 360) { await page.locator('[data-act=approve]').first().click(); await page.waitForSelector('dialog[open]'); await page.screenshot({ path: `../screens/queue-sheet-${w}-${scheme}.png` }); }
  await ctx.close();
}
await browser.close(); srv.close(); done();
