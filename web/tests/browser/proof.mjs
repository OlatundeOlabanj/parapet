// T3.13 check: the proof page. Read only, no wallet, newest first in pages of at most 1,000 blocks.
import { chromium } from 'playwright';
import { serve, newPage, reporter } from './lib.mjs';
import { createFakeChain } from '../helpers/fakechain.mjs';

const Core = globalThis.Core;
const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const OWNER = '0x2222222222222222222222222222222222222222', BAD = '0x9999999999999999999999999999999999999999';
const MSG = { PayeeNotAllowed: 'This payee is not on the approved list.', ExceedsPerPaymentCap: 'This is more than the agent may spend in one payment.', PayeeNameMismatch: 'The name on the invoice does not belong to this address.', AgentExpired: "This agent's time limit has passed.", DuplicateKey: 'This payment was already made. It was not sent twice.' };
const REASON = { prompt_injection: 'PayeeNotAllowed', overspend: 'ExceedsPerPaymentCap', wrong_payee: 'PayeeNameMismatch', expired_key: 'AgentExpired', replay: 'DuplicateKey' };

async function chain() {
  const c = await createFakeChain();
  c.S.block += 3000; // the seeded day is now 3,000 blocks behind the tip, outside the first page
  for (const id of Object.keys(REASON)) await c.M.runAttack(id, OWNER);
  for (let i = 0; i < 6; i++) await c.M.submitPayment({ owner: OWNER, payee: BAD, amount: '10000', payeeName: 'Spam ' + i, reason: 'noise' });
  return c;
}
const url = (c, extra = '') => `${base}proof.html?vault=${c.A.vault}&registry=${c.A.registry}&vaultBlock=999000&registryBlock=999000&rpc=${encodeURIComponent(c.url)}&explorerApi=off${extra}`;
async function open(c, { width = 360, scheme = 'light', u } = {}) {
  const r = await newPage(browser, { width, scheme });
  await r.page.addInitScript(() => { window.__eth = []; window.ethereum = new Proxy({}, { get: (_, k) => { window.__eth.push(String(k)); return () => { throw new Error('the proof page must not use a wallet'); }; } }); });
  const t0 = Date.now(); await r.page.goto(u || url(c)); await r.page.waitForSelector('#att article'); r.t0 = t0; return r;
}

{ // live path against the fake node
  const c = await chain();
  const { ctx, page, errors, t0 } = await open(c);
  await page.waitForFunction(() => document.querySelectorAll('#att article .st.stop').length === 5, null, { timeout: 15000 });
  const tip = c.S.block, ranges = c.stats.logRanges.slice(), vault = c.stats.logCalls.filter(x => x.address === c.A.vault.toLowerCase());
  check('the page reads the vault newest first: the first call ends at the tip, one page was enough, every call of any kind is at most 1,000 blocks, none rejected', vault.length === 1 && vault[0].to === tip && ranges.every(([a, b]) => b - a + 1 <= 1000) && c.stats.rejectedRanges === 0, JSON.stringify(vault));
  check('says how it read: pages of at most 1,000 blocks, newest first', (await page.textContent('#s-prog')).includes('page of at most 1,000 blocks, newest first') && (await page.locator('#older').count()) === 1);
  const ev = c.S.events;
  for (const [id, reason] of Object.entries(REASON)) {
    const card = page.locator(`article[data-attack=${id}]`), t = await card.textContent();
    const want = [...ev].reverse().find(e => e.name === 'PaymentBlocked' && e.args.reason === reason);
    const href = await card.locator('a').first().getAttribute('href');
    check(`${id}: Blocked on chain, ${reason}, the plain message, a link to the real transaction`, t.includes('Blocked on chain') && t.includes(MSG[reason]) && t.includes(reason) && href === 'https://explorer-test.qday.info/tx/' + want.txHash, t.slice(0, 120) + ' ' + href);
  }
  const addrs = await page.locator('#s-addr a').evaluateAll(a => a.map(x => x.href));
  check('deployed addresses link to the explorer', addrs.includes('https://explorer-test.qday.info/address/' + c.A.vault) && addrs.includes('https://explorer-test.qday.info/address/' + c.A.registry) && addrs.includes('https://explorer-test.qday.info/address/' + c.A.token));
  check('ten latest receipts, each with a transaction link', (await page.locator('#rec li').count()) === 10 && (await page.locator('#rec li a').count()) === 10);
  check('the "check it without this page" snippet names the real RPC and a real hash', (await page.textContent('#curl')).includes(c.url) && /0x[0-9a-f]{64}/.test(await page.textContent('#curl')));

  // verify a blocked attack: the 60 second path
  await page.click('article[data-attack=overspend] [data-verify]'); await page.waitForSelector('#vout .card h3');
  const took = Date.now() - t0, vt = await page.textContent('#vout');
  check('VERIFY A BLOCKED ATTACK: found on chain, the reason, the message, a transaction link, and why there is no receipt', vt.includes('Blocked payment found on chain') && vt.includes('ExceedsPerPaymentCap') && vt.includes(MSG.ExceedsPerPaymentCap) && vt.includes('holds no receipt for this key and this owner. That is correct') && (await page.locator('#vout a').count()) === 1, vt.slice(0, 200));
  check('from opening the page to a verified blocked attack took well under 60 seconds', took < 20000, took + ' ms');

  // an older receipt: the page has to read further back to find it
  const pend = Object.entries(c.S.receipts).find(([, r]) => r.status === 'Pending' && r.amount === '750000')[0], before = c.stats.logCalls.filter(x => x.address === c.A.vault.toLowerCase()).length;
  await page.fill('#vin', pend); await page.click('#vf button'); await page.waitForFunction(() => document.querySelector('#vout').textContent.includes('Receipt found on chain'), null, { timeout: 15000 });
  const rt = await page.textContent('#vout');
  check('an older receipt is found by reading further back, then confirmed by the contract: Waiting, amount, payee name, events', c.stats.logCalls.filter(x => x.address === c.A.vault.toLowerCase()).length > before && rt.includes('Waiting for the owner') && rt.includes('0.75 tUSD8') && rt.includes('Acme Data Ltd') && rt.includes('PaymentQueued') && rt.includes('Read now from the vault contract'), rt.slice(0, 220));
  check('every call stayed at most 1,000 blocks after reading further back', c.stats.logRanges.every(([a, b]) => b - a + 1 <= 1000) && c.stats.rejectedRanges === 0);
  const key = Core.keccak256Utf8('seed:a');
  await page.fill('#vin', key); await page.click('#vf button'); await page.waitForFunction(() => document.querySelector('#vout').textContent.includes('Receipt found on chain') && document.querySelector('#vout').textContent.includes('Paid'), null, { timeout: 15000 });
  check('a payment key finds its receipt (the page derives the receipt id for each owner it saw)', (await page.textContent('#vout')).includes('0.10 tUSD8'));
  const tx = ev.find(e => e.name === 'PaymentBlocked' && e.args.reason === 'DuplicateKey').txHash;
  await page.fill('#vin', tx); await page.click('#vf button'); await page.waitForSelector('#vout h3');
  check('a transaction hash lists the events the vault emitted in it', (await page.textContent('#vout')).includes('Transaction found') && (await page.textContent('#vout')).includes('PaymentBlocked'));
  await page.fill('#vin', 'hello'); await page.click('#vf button'); check('garbage is refused in plain words', (await page.textContent('#verr')).includes('Paste a value of 66 characters'));
  await page.fill('#vin', '0x' + '77'.repeat(32)); await page.click('#vf button'); await page.waitForFunction(() => document.querySelector('#vout').textContent.includes('Nothing found'), null, { timeout: 20000 });
  check('an unknown value says nothing was found, over the whole history', (await page.textContent('#vout')).includes('mentions it') && (await page.textContent('#s-prog')).includes('whole history'));
  check('THE PAGE NEVER TOUCHED A WALLET', (await page.evaluate(() => window.__eth)).length === 0, JSON.stringify(await page.evaluate(() => window.__eth)));
  check('no console errors', errors.length === 0, errors.join(' | '));
  await page.screenshot({ path: '../screens/proof-360-light.png', fullPage: true });
  await ctx.close(); await c.close();
}

{ // widths, themes, targets
  const c = await chain();
  for (const [w, scheme] of [[360, 'dark'], [768, 'light'], [1100, 'light'], [1100, 'dark']]) {
    const r = await open(c, { width: w, scheme }); await r.page.waitForFunction(() => document.querySelectorAll('#att article .st.stop').length === 5);
    const m = await r.page.evaluate(() => ({ sw: document.documentElement.scrollWidth <= innerWidth, h1: document.querySelectorAll('h1').length, small: [...document.querySelectorAll('a,button,input')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().height < 43.5 && !e.closest('.list') && !e.closest('.kvs') && !e.closest('#curl')).map(e => (e.id || e.textContent).trim().slice(0, 14)) }));
    check(`[${w}px ${scheme}] one h1, no sideways scroll, buttons and inputs at least 44 px`, m.h1 === 1 && m.sw && m.small.length === 0, JSON.stringify(m));
    await r.page.screenshot({ path: `../screens/proof-${w}-${scheme}.png`, fullPage: true }); await r.ctx.close();
  }
  await c.close();
}

{ // not deployed, RPC down, demo data
  let r = await newPage(browser, { width: 360 }); await r.page.goto(`${base}proof.html`); await r.page.waitForSelector('#p h2');
  check('no addresses: says Not deployed yet and points to demo data, no errors', (await r.page.textContent('#p')).includes('Not deployed yet') && (await r.page.locator('a[href="proof.html?demo=1"]').count()) === 1 && r.errors.length === 0, r.errors.join());
  await r.ctx.close();
  const c = await chain();
  r = await newPage(browser, { width: 360 }); await r.page.goto(`${base}proof.html?vault=${c.A.vault}&registry=${c.A.registry}&vaultBlock=999000&explorerApi=off&rpc=${encodeURIComponent('http://127.0.0.1:1')}`);
  await r.page.waitForSelector('#s-prog [role=alert]');
  check('RPC down: a plain message, the page still stands', (await r.page.textContent('#s-prog')).includes('The chain RPC did not answer') && (await r.page.locator('#vf').count()) === 1);
  await r.ctx.close(); await c.close();
  r = await newPage(browser, { width: 360 }); await r.page.goto(`${base}proof.html?demo=1`); await r.page.waitForFunction(() => document.querySelectorAll('#att article .st.stop').length === 5);
  check('demo data: labelled "Demo data, not a proof", all five attacks, fake hashes are not linked', !(await r.page.locator('#demo-pill').isHidden()) && (await r.page.textContent('#demo-pill')) === 'Demo data, not a proof' && (await r.page.locator('#att a').count()) === 0 && (await r.page.textContent('#att')).includes('demo hash'));
  await r.page.click('article[data-attack=replay] [data-verify]'); await r.page.waitForSelector('#vout .card h3');
  check('demo data: verify works on it', (await r.page.textContent('#vout')).includes('DuplicateKey') && r.errors.length === 0, r.errors.join());
  await r.page.screenshot({ path: '../screens/proof-demo-360-light.png', fullPage: true });
  await r.ctx.close();
}

{ // explorer first: the whole history of a busy chain in a few calls
  const c = await createFakeChain();
  for (let i = 0; i < 1250; i++) await c.M.submitPayment({ owner: OWNER, payee: BAD, amount: '10000', payeeName: 'Spam', reason: 'noise' });
  for (const id of Object.keys(REASON)) await c.M.runAttack(id, OWNER);
  const x = await c.explorer({ lag: 3 });
  const r = await newPage(browser, { width: 360 });
  await r.page.goto(`${base}proof.html?vault=${c.A.vault}&registry=${c.A.registry}&vaultBlock=999000&registryBlock=999000&rpc=${encodeURIComponent(c.url)}&explorerApi=${encodeURIComponent(x.url)}`);
  await r.page.waitForFunction(() => document.querySelectorAll('#att article .st.stop').length === 5 && document.getElementById('via'), null, { timeout: 20000 });
  const vaultCalls = c.stats.logCalls.filter(k => k.address === c.A.vault.toLowerCase()).length;
  check('EXPLORER FIRST: the whole history of 1,250+ events in a few calls, and the page says how', (await r.page.textContent('#via')).includes('Read the whole history from the explorer in 2 calls') && x.calls.filter(u => u.includes(c.A.vault.toLowerCase())).length === 2 && vaultCalls <= 3, (await r.page.textContent('#via')) + ' explorer=' + x.calls.length + ' rpc=' + vaultCalls);
  check('with the whole history in hand there is no "Read further back" button, and every RPC call stayed within 1,000 blocks', (await r.page.locator('#older').count()) === 0 && c.stats.logRanges.every(([a, b]) => b - a + 1 <= 1000) && c.stats.rejectedRanges === 0);
  check('the newest blocks the explorer had not indexed (lag 3) are there: all five attacks found', (await r.page.locator('#att article .st.stop').count()) === 5);
  const pend = Object.entries(c.S.receipts).find(([, q]) => q.status === 'Pending' && q.amount === '750000')[0], before = c.stats.logCalls.length;
  await r.page.fill('#vin', pend); await r.page.click('#vf button'); await r.page.waitForFunction(() => document.querySelector('#vout').textContent.includes('Receipt found on chain'));
  check('verifying a very old receipt needs no more log reads', c.stats.logCalls.length === before && (await r.page.textContent('#vout')).includes('0.75 tUSD8'));
  check('no console errors', r.errors.length === 0, r.errors.join(' | '));
  await r.page.screenshot({ path: '../screens/proof-explorer-360-light.png', fullPage: true }); await r.ctx.close();
  // explorer down: falls back to RPC and the page still works
  const dead = await newPage(browser, { width: 360 });
  await dead.page.goto(`${base}proof.html?vault=${c.A.vault}&registry=${c.A.registry}&vaultBlock=999000&registryBlock=999000&rpc=${encodeURIComponent(c.url)}&explorerApi=${encodeURIComponent('http://127.0.0.1:1')}`);
  await dead.page.waitForFunction(() => document.querySelectorAll('#att article .st.stop').length === 5, null, { timeout: 20000 });
  check('EXPLORER DOWN: the page falls back to RPC paging and still shows all five attacks', (await dead.page.textContent('#s-prog')).includes('pages of at most 1,000 blocks') || (await dead.page.textContent('#s-prog')).includes('page of at most 1,000 blocks'));
  check('explorer down: the only errors are the failed explorer requests', dead.errors.every(e => e.includes('127.0.0.1:1') || /Failed to load resource|ERR_CONNECTION/.test(e)), dead.errors.join(' | '));
  await dead.ctx.close(); await x.close(); await c.close();
}
{ // hash lock section: the recorded run, with four reverted attack transactions linked to the explorer
  const c = await chain();
  const { ctx, page, errors } = await open(c, { width: 1100 });
  await page.waitForSelector('#lockrun .lock-grid');
  const L = await page.evaluate(() => ({ title: document.title, sum: document.querySelector('.lock-sum').textContent, links: [...document.querySelectorAll('#lockrun a')].map(a => a.href), reasons: [...document.querySelectorAll('#lockrun .num')].map(n => n.textContent), h1y: document.querySelector('h1').getBoundingClientRect().top, hdr: document.querySelector('.top').getBoundingClientRect().bottom }));
  check('proof page: title is "Proof, Parapet"', L.title === 'Proof, Parapet', L.title);
  check('hash lock: 12 of 12 steps passed', /12 of 12 steps passed/.test(L.sum), L.sum.slice(0, 60));
  check('hash lock: seven transactions linked (four attacks, owner code, deposit, replay) to the explorer', L.links.length === 7 && L.links.every(h => /explorer-test\.qday\.info\/tx\/0x[0-9a-f]{64}$/.test(h)), String(L.links.length));
  check('hash lock: reasons HashLockRequired x2 and BadHashCode x3 are shown', L.reasons.filter(r => r === 'HashLockRequired').length === 2 && L.reasons.filter(r => r === 'BadHashCode').length === 3, L.reasons.join());
  check('proof page: the first heading is not under the sticky header', L.h1y >= L.hdr - 1, L.h1y + ' vs ' + L.hdr);
  await ctx.close(); await c.close();
}
await browser.close(); srv.close(); done();
