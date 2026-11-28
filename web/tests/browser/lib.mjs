// Shared helpers for browser checks. The sandbox cannot reach the CDN, so the pinned CDN URL is
// answered with the same file from the npm package ethers@6.13.4 (the file the SRI hash was made from).
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export const here = path.dirname(fileURLToPath(import.meta.url));
export const webDir = path.resolve(here, '../..');
const ethersFile = path.resolve(here, '../node_modules/ethers/dist/ethers.umd.min.js');
const CDN = 'https://cdn.jsdelivr.net/npm/ethers@6.13.4/dist/ethers.umd.min.js';
const MIME = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.woff2': 'font/woff2', '.json': 'application/json' };

export function serve() {
  return new Promise(resolve => {
    const srv = http.createServer((req, res) => {
      const p = path.join(webDir, decodeURIComponent(req.url.split('?')[0]).replace(/^\/+/, '') || 'index.html');
      if (!p.startsWith(webDir) || !fs.existsSync(p) || fs.statSync(p).isDirectory()) { res.writeHead(404); return res.end('not found'); }
      res.writeHead(200, { 'content-type': MIME[path.extname(p)] || 'application/octet-stream' });
      fs.createReadStream(p).pipe(res);
    });
    srv.listen(0, '127.0.0.1', () => resolve({ srv, base: 'http://127.0.0.1:' + srv.address().port + '/' }));
  });
}

export function fileUrl(rel) { return pathToFileURL(path.join(webDir, rel)).href; }

export async function newPage(browser, { width = 360, height = 800, scheme = 'light', reduced = true, cdn = true } = {}) {
  const ctx = await browser.newContext({ viewport: { width, height }, colorScheme: scheme, reducedMotion: reduced ? 'reduce' : 'no-preference' });
  if (cdn) await ctx.route(CDN, r => r.fulfill({ status: 200, contentType: 'text/javascript', body: fs.readFileSync(ethersFile) }));
  const page = await ctx.newPage();
  const errors = [];
  page.on('console', m => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', e => errors.push('pageerror: ' + e.message));
  page.on('requestfailed', r => errors.push('requestfailed: ' + r.url()));
  return { ctx, page, errors };
}

export function reporter() {
  let failed = 0, passed = 0;
  return {
    check(name, ok, detail) { console.log((ok ? 'PASS ' : 'FAIL ') + name + (detail ? '  ' + detail : '')); ok ? passed++ : failed++; },
    done() { console.log(failed ? failed + ' FAILED, ' + passed + ' passed' : 'ALL PASSED (' + passed + ' checks)'); process.exit(failed ? 1 : 0); }
  };
}
