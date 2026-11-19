// T3.4 check: wallet connect, network check, add chain 44005. A fake EIP-1193 wallet records every call.
import { chromium } from 'playwright';
import { serve, newPage, reporter } from './lib.mjs';
const { check, done } = reporter();
const { srv, base } = await serve();
const browser = await chromium.launch();
const URL = base + 'index.html?step=25&latency=0#/connect';
const ADDR = '0x5555555555555555555555555555555555555555';

const fakeWallet = (opts) => `(() => {
  const o = ${JSON.stringify(opts)}; const calls = []; const handlers = {};
  const w = { chain: o.chain, accounts: o.authorised ? [o.account] : [], known: !!o.known };
  window.__calls = calls; window.__w = w;
  window.__emit = (ev, arg) => (handlers[ev] || []).forEach(f => f(arg));
  window.ethereum = {
    on(ev, f) { (handlers[ev] = handlers[ev] || []).push(f); },
    async request({ method, params }) {
      calls.push({ method, params });
      if (method === 'eth_accounts') return w.accounts;
      if (method === 'eth_chainId') return w.chain;
      if (method === 'eth_requestAccounts') { if (o.reject) throw { code: 4001, message: 'User rejected' }; if (o.pending) throw { code: -32002, message: 'busy' }; w.accounts = [o.account]; return w.accounts; }
      if (method === 'eth_getBalance') return o.gas || '0xde0b6b3a7640000';
      if (method === 'wallet_switchEthereumChain') { if (!w.known) throw { code: 4902, message: 'Unrecognized chain' }; w.chain = params[0].chainId; return null; }
      if (method === 'wallet_addEthereumChain') { w.known = true; w.chain = params[0].chainId; return null; }
      throw { code: 4200, message: 'unsupported ' + method };
    }
  };
})();`;

async function open(opts, extra = {}) {
  const r = await newPage(browser, { width: 360, ...extra });
  if (opts) await r.page.addInitScript(fakeWallet(opts));
  await r.page.goto(URL); await r.page.waitForSelector('#view h1');
  return r;
}

{ // no wallet in the browser
  const { ctx, page, errors } = await open(null);
  const t = await page.textContent('#c');
  check('no wallet: says so, no connect button', t.includes('No wallet found') && (await page.locator('#connect').count()) === 0);
  check('no wallet: no console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}
{ // the promise is on screen, before the button, in plain words
  const { ctx, page } = await open({ chain: '0x1', account: ADDR });
  const html = await page.innerHTML('#c');
  const txt = await page.textContent('#c');
  check('on screen: "Connecting does not let this app move your funds"', txt.includes('Connecting does not let this app move your funds'));
  check('the promise comes before the Connect button in the page', html.indexOf('Connecting does not let this app move your funds') < html.indexOf('id="connect"'));
  check('connecting only shares the address, each action has its own prompt', txt.includes('only shares your account address') && txt.includes('its own wallet prompt'));
  check('Demo data label shown in mock mode', txt.includes('Demo data'));
  await ctx.close();
}
{ // wrong network, unknown chain: switch fails with 4902, then add, then right network
  const { ctx, page, errors } = await open({ chain: '0x1', account: ADDR });
  await page.click('#connect');
  await page.waitForSelector('#switch');
  let t = await page.textContent('#c');
  check('connected: full address shown, Wrong network in words', t.includes(ADDR) && t.includes('Wrong network') && t.includes('chain 1'));
  check('wallet chip shows the short address', (await page.textContent('#wallet-chip')) === '0x5555...5555');
  await page.click('#switch');
  await page.waitForFunction(() => document.querySelector('#c').textContent.includes('QDay Aevum Testnet'));
  const calls = await page.evaluate(() => window.__calls);
  const add = calls.find(c => c.method === 'wallet_addEthereumChain');
  check('add chain params are exact', JSON.stringify(add && add.params[0]) === JSON.stringify({ chainId: '0xabe5', chainName: 'QDay Aevum Testnet', rpcUrls: ['https://rpc-test.qday.info'], nativeCurrency: { name: 'tQDAY', symbol: 'tQDAY', decimals: 18 }, blockExplorerUrls: ['https://explorer-test.qday.info'] }), JSON.stringify(add && add.params));
  check('tried switch first, then add', calls.map(c => c.method).filter(m => m.startsWith('wallet_')).join() === 'wallet_switchEthereumChain,wallet_addEthereumChain');
  t = await page.textContent('#c');
  check('right network: Connected, 1 tQDAY gas, Continue link', t.includes('Connected') && t.includes('1 tQDAY') && (await page.locator('a.btn.primary', { hasText: 'Continue' }).count()) === 1, t.slice(0, 200));
  const methods = new Set(calls.map(c => c.method));
  const bad = [...methods].filter(m => !['eth_accounts', 'eth_chainId', 'eth_requestAccounts', 'eth_getBalance', 'wallet_switchEthereumChain', 'wallet_addEthereumChain'].includes(m));
  check('never asked the wallet to sign or send anything', bad.length === 0, bad.join());
  check('no console errors', errors.length === 0, errors.join(' | '));
  await ctx.close();
}
{ // known chain: plain switch, no add. Already authorised: restored without a prompt.
  const { ctx, page } = await open({ chain: '0x1', account: ADDR, known: true, authorised: true });
  await page.waitForSelector('#switch');
  check('already authorised wallet is restored without eth_requestAccounts', !(await page.evaluate(() => window.__calls.some(c => c.method === 'eth_requestAccounts'))));
  await page.click('#switch'); await page.waitForFunction(() => document.querySelector('#c').textContent.includes('QDay Aevum Testnet'));
  check('known chain: switch only, no add', !(await page.evaluate(() => window.__calls.some(c => c.method === 'wallet_addEthereumChain'))));
  await ctx.close();
}
{ // events: account and network change while the page is open
  const { ctx, page } = await open({ chain: '0xabe5', account: ADDR, authorised: true, gas: '0x0' });
  await page.waitForSelector('#c .list');
  check('zero gas gets a plain hint', (await page.textContent('#c')).includes('has no tQDAY for gas'));
  await page.evaluate(() => { window.__w.accounts = ['0x6666666666666666666666666666666666666666']; window.__emit('accountsChanged', window.__w.accounts); });
  await page.waitForFunction(() => document.getElementById('wallet-chip').textContent === '0x6666...6666');
  check('account change updates the chip', true);
  await page.evaluate(() => { window.__emit('chainChanged', '0x89'); });
  await page.waitForSelector('#switch');
  check('network change shows Wrong network again', (await page.textContent('#c')).includes('chain 137'));
  await page.evaluate(() => { window.__emit('accountsChanged', []); });
  await page.waitForSelector('#connect');
  check('disconnect from the wallet shows the Connect button again', true);
  await ctx.close();
}
{ // refusals in plain words
  for (const [o, msg] of [[{ reject: true }, 'You closed the wallet request. Nothing happened.'], [{ pending: true }, 'already has a request open']]) {
    const { ctx, page } = await open({ chain: '0x1', account: ADDR, ...o });
    await page.click('#connect'); await page.waitForSelector('[role=alert]');
    check('wallet refusal in plain words: ' + msg.slice(0, 30), (await page.textContent('[role=alert]')).includes(msg));
    await ctx.close();
  }
}
{ // layout and targets, light and dark
  for (const [w, scheme] of [[360, 'light'], [360, 'dark'], [1100, 'light']]) {
    const { ctx, page } = await open({ chain: '0x1', account: ADDR, authorised: true }, { width: w, scheme });
    await page.waitForSelector('#switch');
    const m = await page.evaluate(() => ({ sw: document.documentElement.scrollWidth <= innerWidth, small: [...document.querySelectorAll('a,button')].filter(e => e.offsetParent !== null && e.getBoundingClientRect().height < 43.5).map(e => e.textContent.trim().slice(0, 20)) }));
    check(`[${w}px ${scheme}] no sideways scroll, tap targets ok`, m.sw && m.small.length === 0, m.small.join());
    await page.screenshot({ path: `../screens/connect-wrong-network-${w}-${scheme}.png`, fullPage: true });
    await ctx.close();
  }
}
await browser.close(); srv.close(); done();
