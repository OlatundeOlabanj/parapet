// T3.7 check: agent setup with rules as sentences, validation that mirrors the contract, funds, allowlist.
import { chromium } from 'playwright';
import { serve, newPage, reporter } from './lib.mjs';
const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const URL = base + 'index.html?step=25&latency=0#/rules';
const open = async (extra = {}) => { const r = await newPage(browser, { width: 360, ...extra }); await r.page.goto(URL); await r.page.waitForSelector('#rf #daily'); return r; };
const sheet = page => page.locator('dialog[open]');
const set = async (page, id, v) => { await page.fill('#' + id, v); };
const probs = page => page.textContent('#problems');
const saveOff = page => page.locator('#save').isDisabled();

for (const w of [360, 768, 1100]) {
  const { ctx, page, errors } = await open({ width: w });
  const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth <= innerWidth, h1: document.querySelectorAll('h1').length, small: [...document.querySelectorAll('a,button,select,summary,input:not([type=checkbox])')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().height < 43.5).map(e => (e.id || e.textContent).trim().slice(0, 15)) }));
  check(`[${w}px] one h1, no sideways scroll, all targets at least 44 px, no console errors`, m.h1 === 1 && m.sw && m.small.length === 0 && errors.length === 0, JSON.stringify(m) + errors.join());
  await ctx.close();
}

{ // the sentences and the live validation, case by case
  const { ctx, page } = await open();
  const v = async id => page.inputValue('#' + id);
  check('rules read as sentences with inline numbers, defaults 3.00 and 1.00 and 0.50', (await v('daily')) === '3.00' && (await v('cap')) === '1.00' && (await v('thr')) === '0.50' && (await page.textContent('#rf')).includes('Spend up to') && (await page.textContent('#rf')).includes('Ask me first above'));
  const words = await page.textContent('#plainwords');
  check('plain words restate the rules', words.startsWith('The agent may spend up to 3.00 tUSD8 a day and 1.00 tUSD8 per payment. Payments between 0.50 tUSD8 and 1.00 tUSD8 wait for you, and anything over 1.00 tUSD8 is refused. The key stops working on '), words);
  check('a valid form can be saved', !(await saveOff(page)) && (await probs(page)) === '');
  const bad = async (patch, expect, label) => {
    const before = { daily: await v('daily'), cap: await v('cap'), thr: await v('thr') };
    for (const [k, val] of Object.entries(patch)) await set(page, k, val);
    const p = await probs(page);
    check('invalid: ' + label, expect.every(e => p.includes(e)) && (await saveOff(page)), p);
    for (const [k, val] of Object.entries(before)) await set(page, k, val);
  };
  await bad({ cap: '4.00' }, ['The most per payment cannot be more than the daily budget.'], 'cap above the daily budget');
  await bad({ cap: '0', thr: '0' }, ['The most per payment must be more than 0 tUSD8.'], 'cap of zero');
  await bad({ thr: '1.50' }, ['The amount that needs your approval cannot be more than the most per payment.'], 'threshold above the cap');
  await bad({ daily: 'abc' }, ['Use a number for the daily budget, with at most 6 decimals.'], 'not a number');
  await bad({ cap: '0.1234567' }, ['Use a number for the most per payment, with at most 6 decimals.'], 'seven decimals');
  await set(page, 'cap', '3.00'); await set(page, 'thr', '3.00');
  check('valid edge: cap equal to the daily budget and threshold equal to the cap', (await probs(page)) === '' && !(await saveOff(page)));
  await set(page, 'thr', '0');
  check('valid edge: threshold 0 (every payment waits for you)', (await probs(page)) === '' && (await page.textContent('#plainwords')).includes('Payments between 0.00 tUSD8 and 3.00 tUSD8 wait for you,'));
  await set(page, 'cap', '1.00'); await set(page, 'thr', '0.50');
  check('invalid field is marked for assistive tech', await (async () => { await set(page, 'cap', '4.00'); const a = await page.getAttribute('#cap', 'aria-invalid'); await set(page, 'cap', '1.00'); return a === 'true' && (await page.getAttribute('#cap', 'aria-invalid')) === 'false'; })());
  await page.check('#never');
  check('"Do not ask me" ties the threshold to the cap and says nobody waits', (await page.isDisabled('#thr')) && (await v('thr')) === (await v('cap')) && (await page.textContent('#plainwords')).includes('No payment waits for your approval.'));
  await page.uncheck('#never');
  // the same inputs through the real contract rules (the mock vault) agree with the UI
  const agree = await page.evaluate(async () => {
    const b = Api.backend, o = Api.owner(), a = Store.snap.agent.agent, now = Math.floor(Date.now() / 1000), out = [];
    for (const [d, c, t] of [['3000000', '4000000', '500000'], ['3000000', '1000000', '1500000'], ['3000000', '0', '0'], ['3000000', '3000000', '3000000'], ['3000000', '1000000', '0']]) {
      let contract = 'ok'; try { await b.updateRules(o, a, { dailyBudget: d, perPaymentCap: c, approvalThreshold: t, expiry: String(now + 99999) }); } catch (e) { contract = e.code; }
      const ui = Core.validateRules({ dailyBudget: d, perPaymentCap: c, approvalThreshold: t, expiry: String(now + 99999) }, now).length ? 'InvalidRules' : 'ok';
      out.push(contract === ui); 
    }
    await b.updateRules(o, a, { dailyBudget: '3000000', perPaymentCap: '1000000', approvalThreshold: '500000', expiry: String(now + 30 * 86400) });
    return out;
  });
  check('five rule sets: the UI check and the vault agree every time', agree.every(Boolean), JSON.stringify(agree));
  await ctx.close();
}

{ // save, with the effect in words
  const { ctx, page } = await open();
  await set(page, 'cap', '0.80'); await page.click('#save');
  const t = await sheet(page).textContent();
  check('save sheet restates the rules and the effect', t.includes('up to 3.00 tUSD8 a day and 0.80 tUSD8 per payment') && t.includes('You can change these rules later and you can revoke the key at any time.') && !t.includes('more room'), t);
  await sheet(page).locator('[data-a=yes]').click(); await page.waitForSelector('.toast');
  check('saved: the vault has the new cap', (await page.evaluate(() => Store.snap.agent.rules.perPaymentCap)) === '800000');
  await set(page, 'cap', '1.00'); await page.click('#save');
  check('loosening the rules is called out', (await sheet(page).textContent()).includes('This gives the agent more room than before.'));
  await sheet(page).locator('[data-a=no]').click();
  check('Not now changes nothing', (await page.evaluate(() => Store.snap.agent.rules.perPaymentCap)) === '800000');
  await ctx.close();
}

{ // funds
  const { ctx, page } = await open();
  const ft = () => page.textContent('#funds');
  check('funds show vault and wallet', (await ft()).includes('4.10 tUSD8') && (await ft()).includes('2.00 tUSD8'));
  await page.fill('#famt', 'x'); await page.click('#dep'); check('bad amount gives a plain error', (await page.textContent('#ferr')).includes('Enter an amount above 0'));
  await page.fill('#famt', '3.00'); await page.click('#dep'); check('deposit above the wallet is refused in words', (await page.textContent('#ferr')).includes('Your wallet holds only 2.00 tUSD8.') && (await sheet(page).count()) === 0);
  await page.fill('#famt', '1.00'); await page.click('#dep');
  const t = await sheet(page).textContent();
  check('deposit sheet says the wallet asks twice and shows the balance change', t.includes('Your wallet will ask you twice. First to let the vault take exactly 1.00 tUSD8, then to deposit it.') && t.includes('goes from 4.10 tUSD8 to 5.10 tUSD8'), t);
  await sheet(page).locator('[data-a=yes]').click(); await page.waitForFunction(() => Store.snap.balance === '5100000');
  await page.waitForFunction(() => document.getElementById('funds').textContent.includes('1.00 tUSD8'));
  check('deposited: vault 5.10, wallet 1.00', (await ft()).includes('5.10 tUSD8') && (await ft()).includes('In your wallet1.00 tUSD8'));
  await page.fill('#famt', '9.00'); await page.click('#wd'); check('withdraw above the vault is refused in words', (await page.textContent('#ferr')).includes('The vault holds only 5.10 tUSD8.'));
  await page.fill('#famt', '0.10'); await page.click('#wd');
  check('withdraw sheet states the new balance', (await sheet(page).textContent()).includes('goes from 5.10 tUSD8 to 5.00 tUSD8'));
  await sheet(page).locator('[data-a=yes]').click(); await page.waitForFunction(() => Store.snap.balance === '5000000');
  check('withdrawn: vault 5.00', true);
  await ctx.close();
}

{ // allowlist, checked against the vault's own rules
  const { ctx, page } = await open();
  const prev = (payee, name) => page.evaluate(async ([p, n]) => (await Api.backend.previewPay(Api.backend.info.demoAgent, { owner: Api.owner(), payee: p, amount: '100000', payeeNameHash: Core.nameHash(n), invoiceId: '0x' + '1'.repeat(64), reasonHash: '0x' + '2'.repeat(64), idempotencyKey: '0x' + Math.floor(Math.random() * 1e15).toString(16).padStart(64, '0') })).reason, [payee, name]);
  const PIXEL = '0x4444444444444444444444444444444444444444', BAD = '0x9999999999999999999999999999999999999999';
  const at = await page.textContent('#allow');
  check('allowlist shows both payees with their registered names and Allowed', at.includes('Acme Data Ltd') && at.includes('Pixel Fonts LLC') && (at.match(/Allowed/g) || []).length === 2, at.slice(0, 200));
  check('before: the vault would let Pixel Fonts be paid', (await prev(PIXEL, 'Pixel Fonts LLC')) === 'None');
  await page.locator('[data-payee="' + PIXEL + '"]').click();
  check('stop-allowing sheet names the address and says what stays', (await sheet(page).textContent()).includes('will no longer be able to pay ' + PIXEL + ' (Pixel Fonts LLC)') && (await sheet(page).textContent()).includes('Payments already made stay made.'));
  await sheet(page).locator('[data-a=yes]').click(); await page.waitForFunction(() => document.getElementById('allow').textContent.includes('Not allowed'));
  check('after: the vault blocks Pixel Fonts with PayeeNotAllowed', (await prev(PIXEL, 'Pixel Fonts LLC')) === 'PayeeNotAllowed');
  await page.fill('#paddr', 'nonsense'); await page.click('#af button'); check('not an address: plain error', (await page.textContent('#paddr-err')).includes('This is not an address.'));
  await page.fill('#paddr', '0x9999999999999999999999999999999999999999'.replace('9999999999999999999999999999999999999999', 'aBcdefABCDEFabcdefABCDEFabcdefABCDEFabcd')); await page.click('#af button');
  check('mixed-case address with a typo: plain error', (await page.textContent('#paddr-err')).includes('The capital letters do not match'));
  await page.fill('#paddr', BAD); await page.click('#af button');
  check('allowing an address with no registered name warns it stays blocked', (await sheet(page).textContent()).includes('No name is registered for this address yet, so payments to it stay blocked until its owner registers one.'));
  await sheet(page).locator('[data-a=yes]').click(); await page.waitForFunction((b) => document.getElementById('allow').textContent.includes(b), BAD);
  check('added: listed as Allowed with No registered name', (await page.textContent('#allow')).includes('No registered name'));
  check('and the vault still blocks it for the missing name, not the list', (await prev(BAD, 'Acme Data Ltd')) === 'PayeeNameMismatch');
  await ctx.close();
}

{ // a revoked key cannot be reused: set up a new key
  const { ctx, page } = await open();
  await page.evaluate(async () => { await Api.backend.revokeAgent(Api.owner(), Store.snap.agent.agent); });
  await page.evaluate(async () => { await Store.load(); location.hash = '#/home'; }); await page.evaluate(() => { location.hash = '#/rules'; }); await page.waitForSelector('#addr');
  const t = await page.textContent('#agent');
  check('revoked agent: the page says it cannot be reused and offers a new key', t.includes('Revoked') && t.includes('cannot be used again') && t.includes('Set up an agent'));
  check('Save is off until an address is given', await saveOff(page));
  await page.fill('#addr', '0x7777777777777777777777777777777777777777'); check('the revoked key is refused', (await page.textContent('#addr-err')).includes('revoked and cannot be used again'));
  await page.fill('#addr', 'abc'); check('not an address is refused', (await page.textContent('#addr-err')).includes('This is not an address'));
  await page.fill('#addr', '0xAbCdEfAbCdEfAbCdEfAbCdEfAbCdEfAbCdEfAbCd'); check('typo in capitals is refused', (await page.textContent('#addr-err')).includes('capital letters do not match'));
  await page.fill('#addr', '0x5555555555555555555555555555555555555555');
  check('valid new key can be saved', !(await saveOff(page)));
  await page.click('#save'); check('new agent sheet names the key and the rules', (await sheet(page).textContent()).includes('Set up agent 0x5555...5555?') && (await sheet(page).textContent()).includes('3.00 tUSD8 a day'));
  await sheet(page).locator('[data-a=yes]').click(); await page.waitForFunction(() => Store.snap.agent.agent === '0x5555555555555555555555555555555555555555' && !Store.snap.agent.revoked);
  check('new agent is live and its list is empty', (await page.textContent('#allow')).includes('The agent cannot pay anyone.'));
  await ctx.close();
}


{ // worst case: computed from the live rules, and one tap to revoke
  const { ctx, page } = await open();
  await page.waitForSelector('#worstline');
  const W = () => page.textContent('#worstline');
  check('worst case line: the exact sentence, computed from the seeded rules and balance (2.20 tUSD8)', (await W()) === 'If this agent key is stolen, the most it can move today is 2.20 tUSD8, only to approved payees, and you can revoke it in one tap.', await W());
  check('the revoke button is on the card and is big', (await page.locator('#worst #wrevoke').count()) === 1 && (await page.locator('#wrevoke').boundingBox()).height >= 56);
  await set(page, 'daily', '1.00'); await set(page, 'cap', '0.50'); await set(page, 'thr', '0.20'); await page.click('#save'); await sheet(page).locator('[data-a=yes]').click();
  await page.waitForFunction(() => document.getElementById('worstline').textContent.includes('0.20 tUSD8'));
  check('change the rules and the number follows (1.00 budget, 0.80 spent: 0.20)', (await W()).includes('the most it can move today is 0.20 tUSD8'));
  for (const payee of ['0x3333333333333333333333333333333333333333', '0x4444444444444444444444444444444444444444']) { await page.locator('[data-payee="' + payee + '"]').click(); await sheet(page).locator('[data-a=yes]').click(); await page.waitForFunction((p) => document.querySelector('[data-payee="' + p + '"]')?.dataset.to === 'on', payee); }
  await page.waitForFunction(() => document.getElementById('worstline').textContent.includes('No payee is approved'));
  check('with no approved payee the line says a stolen key moves nothing', (await W()).includes('No payee is approved, so a stolen key could not move anything.'));
  await page.click('#wrevoke'); check('revoke from the worst case card opens the permanent sheet', (await sheet(page).textContent()).includes('Revoking is permanent.'));
  await sheet(page).locator('[data-a=yes]').click(); await page.waitForFunction(() => document.getElementById('worstline').textContent.includes('revoked'));
  check('after revoking the line says it can move nothing and the button is gone', (await W()).includes('This agent key is revoked, so it cannot move anything.') && (await page.locator('#wrevoke').count()) === 0);
  await page.screenshot({ path: '../screens/rules-worst-case-360-light.png', fullPage: false });
  await ctx.close();
}

for (const [w, scheme] of [[360, 'light'], [360, 'dark'], [1100, 'light']]) {
  const r = await open({ width: w, scheme });
  await r.page.screenshot({ path: `../screens/rules-${w}-${scheme}.png`, fullPage: true });
  await r.ctx.close();
}
await browser.close(); srv.close(); done();
