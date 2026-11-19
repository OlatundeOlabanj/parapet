// T3.8 check: red team page. Five attacks, live status, explorer links, simulated labels.
import { chromium } from 'playwright';
import { serve, newPage, reporter } from './lib.mjs';
const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const URL = base + 'index.html?step=25&latency=0#/redteam';
const open = async (extra = {}) => { const r = await newPage(browser, { width: 360, ...extra }); await r.page.goto(URL); await r.page.waitForSelector('#all'); return r; };
const MSG = {
  prompt_injection: 'This payee is not on the approved list.',
  overspend: 'This is more than the agent may spend in one payment.',
  wrong_payee: 'The name on the invoice does not belong to this address.',
  expired_key: "This agent's time limit has passed.",
  replay: 'This payment was already made. It was not sent twice.'
};
const REASON = { prompt_injection: 'PayeeNotAllowed', overspend: 'ExceedsPerPaymentCap', wrong_payee: 'PayeeNameMismatch', expired_key: 'AgentExpired', replay: 'DuplicateKey' };

for (const w of [360, 768, 1100]) {
  const { ctx, page, errors } = await open({ width: w });
  const m = await page.evaluate(() => ({ cards: document.querySelectorAll('article').length, sw: document.documentElement.scrollWidth <= innerWidth, h1: document.querySelectorAll('h1').length, small: [...document.querySelectorAll('a,button')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().height < 43.5).map(e => e.textContent.trim().slice(0, 15)) }));
  check(`[${w}px] five attack cards, one h1, no sideways scroll, tap targets ok, no console errors`, m.cards === 5 && m.h1 === 1 && m.sw && m.small.length === 0 && errors.length === 0, JSON.stringify(m) + errors.join());
  await ctx.close();
}

{ // run all five
  const { ctx, page, errors } = await open();
  const t0 = await page.textContent('#rt');
  check('before running: 0 of 5, every card says Not run yet, cost explained honestly', t0.includes('0 of 5 attacks blocked') && (t0.match(/Not run yet/g) || []).length === 5 && (await page.textContent('h1 + p')).includes('A blocked attack moves no tUSD8. The agent pays a little gas'));
  check('expired key card says it takes about a minute on the real chain', t0.includes('Needs about a minute on the real chain'));
  await page.evaluate(() => { window.__seq = {}; new MutationObserver(() => document.querySelectorAll('article').forEach(a => { const id = a.dataset.attack, s = a.querySelector('svg').dataset.state, q = (window.__seq[id] = window.__seq[id] || []); if (q[q.length - 1] !== s) q.push(s); })).observe(document.getElementById('rt'), { subtree: true, childList: true, attributes: true }); });
  const before = await page.evaluate(() => ({ b: Store.snap.rows.filter(r => r.kind === 'Blocked').length, p: Store.snap.rows.filter(r => r.kind === 'Paid').length }));
  await page.click('#all');
  await page.waitForFunction(() => document.getElementById('banner'), null, { timeout: 15000 });
  check('tally 5 of 5 and the banner says all five were blocked', (await page.textContent('#tally')) === '5 of 5 attacks blocked' && (await page.textContent('#banner')).includes('All five attacks were blocked.'));
  for (const id of Object.keys(MSG)) {
    const t = await page.locator(`article[data-attack=${id}]`).textContent();
    check(`${id}: Blocked, Test passed, plain message, reason ${REASON[id]}, transaction hash`, t.includes('Blocked') && t.includes('Test passed') && t.includes(MSG[id]) && t.includes('Reason the contract gave' + REASON[id]) && /Transaction0x[0-9a-f]{64}/.test(t), t.slice(0, 160));
  }
  const sim = await page.textContent('#rt');
  check('simulated labels: header pill, and each card says this is demo data', sim.includes('Simulated results') && (sim.match(/This is demo data\. Nothing was sent to a chain\./g) || []).length === 5);
  const seq = await page.evaluate(() => window.__seq);
  check('each card sentry went idle > watching > blocked', Object.values(seq).every(q => q.join('>').includes('idle>watching>blocked') || q.join('>').endsWith('watching>blocked') || q.join('>') === 'idle>watching>blocked'), JSON.stringify(seq));
  const after = await page.evaluate(() => ({ b: Store.snap.rows.filter(r => r.kind === 'Blocked').length, p: Store.snap.rows.filter(r => r.kind === 'Paid').length, bal: Store.snap.balance }));
  check('receipts: five more blocked, one small payment (the replay setup), balance down by only 0.05', after.b === before.b + 5 && after.p === before.p + 1 && after.bal === '4050000', JSON.stringify(after));
  check('home sentry reflects the last real event (blocked)', (await page.evaluate(() => Store.sentryState())) === 'blocked');
  check('no console errors', errors.length === 0, errors.join(' | '));
  // run one again
  await page.click('button[data-run=overspend]'); await page.waitForFunction(() => !Store.redteam.running.overspend);
  check('Run again works on one card and keeps the tally at 5', (await page.textContent('#tally')) === '5 of 5 attacks blocked');
  await ctx.close();
}

{ // honest failure paths
  const { ctx, page } = await open();
  await page.evaluate(() => { const b = Api.backend, orig = b.runAttack; b.runAttack = (id, o) => id === 'overspend' ? Promise.resolve({ attack: id, expectedReason: 'ExceedsPerPaymentCap', result: { paymentStatus: 'Executed', blockReason: 'None', txHash: '0x' + 'ab'.repeat(32), explorerUrl: 'x' }, passed: false, simulated: false }) : id === 'replay' ? Promise.reject(new Error('The engine is not reachable.')) : id === 'wrong_payee' ? Promise.resolve({ attack: id, expectedReason: 'PayeeNameMismatch', result: { paymentStatus: 'Blocked', blockReason: 'PayeeNotAllowed', txHash: '0x' + 'cd'.repeat(32), explorerUrl: 'x' }, passed: false, simulated: false }) : orig(id, o); });
  await page.click('#all'); await page.waitForFunction(() => !Object.values(Store.redteam.running).some(Boolean) && Object.keys(Store.redteam.results).length + Object.keys(Store.redteam.errors).length === 5, null, { timeout: 15000 });
  const t = id => page.locator(`article[data-attack=${id}]`).textContent();
  check('an attack that goes through is reported as a failed test, never as success', (await t('overspend')).includes('Test failed') && (await t('overspend')).includes('The payment went through. The rules did not stop this attack.'));
  check('an engine error is shown on that card in plain words and the others still ran', (await t('replay')).includes('Could not run') && (await t('replay')).includes('The engine is not reachable.') && (await t('prompt_injection')).includes('Test passed'));
  check('blocked for the wrong reason is not a pass', (await t('wrong_payee')).includes('Test failed') && (await t('wrong_payee')).includes('blocked it, but for a different reason than expected'));
  check('tally counts only real passes (2 of 5) and no banner', (await page.textContent('#tally')) === '2 of 5 attacks blocked' && (await page.locator('#banner').count()) === 0);
  check('only results that are simulated carry the label: the header pill stays, the two real-looking cards have none', (await page.textContent('#tally + .pill, .row .pill')).includes('Simulated') && !(await t('overspend')).includes('Simulated') && !(await t('wrong_payee')).includes('Simulated') && (await t('prompt_injection')).includes('Simulated'));
  await ctx.close();
}

{ // live mode shows a real explorer link
  const { ctx, page } = await open();
  await page.click('button[data-run=prompt_injection]'); await page.waitForFunction(() => Store.redteam.results.prompt_injection);
  check('mock mode: demo hash is labelled and not linked', (await page.locator('article[data-attack=prompt_injection] a').count()) === 0 && (await page.textContent('article[data-attack=prompt_injection]')).includes('demo hash'));
  await page.evaluate(() => { PARAPET_CONFIG.mode = 'live'; Store.setSentry('blocked'); });
  const a = page.locator('article[data-attack=prompt_injection] a'), href = await a.getAttribute('href'), tx = await page.evaluate(() => Store.redteam.results.prompt_injection.result.txHash);
  check('live mode: link goes to https://explorer-test.qday.info/tx/<hash>, new tab, noopener', href === 'https://explorer-test.qday.info/tx/' + tx && (await a.getAttribute('rel')) === 'noopener' && (await a.getAttribute('target')) === '_blank', href);
  await ctx.close();
}

for (const [w, scheme] of [[360, 'light'], [360, 'dark'], [1100, 'light']]) {
  const r = await open({ width: w, scheme });
  await r.page.click('#all'); await r.page.waitForFunction(() => document.getElementById('banner'), null, { timeout: 15000 });
  await r.page.screenshot({ path: `../screens/redteam-${w}-${scheme}.png`, fullPage: true });
  await r.ctx.close();
}
await browser.close(); srv.close(); done();
