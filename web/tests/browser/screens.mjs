// Regenerates the Ledger room screenshots in web/screens (T3.20): every main view at 360, 768, 1100 and 1440 px, dark and light.
import { chromium } from 'playwright';
import { serve, newPage } from './lib.mjs';
const { srv, base } = await serve();
const b = await chromium.launch();
const VIEWS = [['quantum', 'quantum.html'], ['home', 'index.html?step=25&latency=0#/home'], ['queue', 'index.html?step=25&latency=0#/queue'], ['receipts', 'index.html?step=25&latency=0#/receipts'], ['rules', 'index.html?step=25&latency=0#/rules'], ['shield', 'index.html?step=25&latency=0#/shield'], ['redteam', 'index.html?step=25&latency=0#/redteam'], ['proof', 'proof.html?demo=1']];
for (const [name, url] of VIEWS) for (const w of [360, 768, 1100, 1440]) for (const scheme of ['dark', 'light']) {
  const { ctx, page } = await newPage(b, { width: w, height: 900, scheme });
  await page.goto(base + url); await page.waitForTimeout(700);
  await page.screenshot({ path: `../screens/ledger-${name}-${w}-${scheme}.png`, fullPage: true });
  await ctx.close();
}
await b.close(); srv.close(); console.log('done');
