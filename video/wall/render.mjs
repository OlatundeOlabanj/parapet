// Render "The Wall" to MP4: node render.mjs <voice.wav> <out.mp4>   (frames are piped straight into one ffmpeg encode)
import { createRequire } from 'node:module'; const { chromium } = createRequire(import.meta.url)('playwright');
import { spawn } from 'node:child_process'; import { createServer } from 'node:http'; import { readFileSync, existsSync, renameSync } from 'node:fs'; import { extname, join, resolve } from 'node:path';
const root = resolve(new URL('../..', import.meta.url).pathname); const [voice, out] = process.argv.slice(2);
const types = { '.html': 'text/html', '.js': 'text/javascript', '.json': 'application/json', '.woff2': 'font/woff2' };
const srv = createServer((q, r) => { const p = join(root, decodeURIComponent(q.url.split('?')[0])); if (!existsSync(p)) { r.writeHead(404); return r.end(); } r.writeHead(200, { 'content-type': types[extname(p)] || 'application/octet-stream' }); r.end(readFileSync(p)); }).listen(0);
const b = await chromium.launch(); const pg = await b.newPage({ viewport: { width: 1920, height: 1080 } });
await pg.goto(`http://127.0.0.1:${srv.address().port}/video/wall/wall.html`); const dur = await pg.evaluate(() => window.__ready);
const tmp = out + '.tmp.mp4', n = Math.round(dur * 30);
const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', '30', '-c:v', 'mjpeg', '-i', '-', '-i', voice,
  '-c:v', 'libx264', '-crf', '17', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-ac', '2', '-ar', '48000', '-b:a', '192k', '-shortest', '-movflags', '+faststart', tmp], { stdio: ['pipe', 'inherit', 'inherit'] });
for (let i = 0; i < n; i++) {
  const d = await pg.evaluate((t) => { window.draw(t); return document.getElementById('c').toDataURL('image/jpeg', 0.92); }, i / 30);
  if (!ff.stdin.write(Buffer.from(d.split(',')[1], 'base64'))) await new Promise((r) => ff.stdin.once('drain', r));
  if (i % 300 === 0) console.log('frame', i, 'of', n);
}
ff.stdin.end(); await new Promise((r) => ff.on('close', r)); renameSync(tmp, out); console.log('done', out); await b.close(); srv.close();
