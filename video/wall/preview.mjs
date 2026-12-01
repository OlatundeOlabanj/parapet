// Draw a few key frames to PNG for a look before the full render. Usage: node preview.mjs <outdir> t1 t2 ...
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright'); import { mkdirSync, writeFileSync } from 'node:fs'; import { createServer } from 'node:http'; import { readFileSync, existsSync } from 'node:fs'; import { extname, join, resolve } from 'node:path';
const root = resolve(new URL('../..', import.meta.url).pathname); const out = process.argv[2]; mkdirSync(out, { recursive: true });
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.woff2': 'font/woff2' };
const srv = createServer((q, r) => { const p = join(root, decodeURIComponent(q.url.split('?')[0])); if (!existsSync(p)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }); r.end(readFileSync(p)); }).listen(0);
const url = `http://127.0.0.1:${srv.address().port}/video/wall/wall.html`;
const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1920, height: 1080 } }); await pg.goto(url); const dur = await pg.evaluate(() => window.__ready);
for (const t of process.argv.slice(3).map(Number)) { await pg.evaluate((x) => window.draw(x), t); const d = await pg.evaluate(() => document.getElementById('c').toDataURL('image/png')); writeFileSync(join(out, `f_${String(t).replace('.', '_')}.png`), Buffer.from(d.split(',')[1], 'base64')); }
console.log('duration', dur); await b.close(); srv.close();
