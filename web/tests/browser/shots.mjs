// Screenshot helper. Usage: node browser/shots.mjs <page.html> <name> [state button data-k]
import { chromium } from 'playwright';
import { pathToFileURL, fileURLToPath } from 'node:url';
import path from 'node:path';
const here = path.dirname(fileURLToPath(import.meta.url));
const [, , file, name, k] = process.argv;
const b = await chromium.launch();
for (const [w, h] of [[360, 760], [1100, 760]]) {
  for (const scheme of ['light', 'dark']) {
    const ctx = await b.newContext({ viewport: { width: w, height: h }, colorScheme: scheme, reducedMotion: 'reduce' });
    const p = await ctx.newPage();
    await p.goto(pathToFileURL(path.join(here, '../..', file)).href);
    if (k) await p.click('#c button[data-k=' + k + ']');
    await p.waitForTimeout(300);
    await p.screenshot({ path: path.join(here, '../../screens', name + '-' + w + '-' + scheme + '.png'), fullPage: true });
    await ctx.close();
  }
}
await b.close();
