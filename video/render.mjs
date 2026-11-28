// Renders video/explainer.html to out/parapet-explainer.mp4 (1920x1080, 30 fps, one file per scene, joined with copy).
import { chromium } from 'playwright';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, renameSync, writeFileSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
const HERE = dirname(fileURLToPath(import.meta.url)); const OUT = resolve(process.argv[2] ?? resolve(HERE, 'out')); mkdirSync(OUT, { recursive: true });
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1920, height: 1080 } });
await p.goto('file://' + resolve(HERE, 'explainer.html')); await p.evaluate(() => document.fonts.ready);
const DUR = await p.evaluate(() => window.DUR); const files = [];
for (const [id, secs] of Object.entries(DUR)) {
  const tmp = `${OUT}/${id}.tmp.mp4`, fin = `${OUT}/${id}.mp4`; const n = secs * 30;
  const ff = spawn('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'image2pipe', '-framerate', '30', '-c:v', 'mjpeg', '-i', '-', '-c:v', 'libx264', '-crf', '18', '-preset', 'veryfast', '-pix_fmt', 'yuv420p', '-r', '30', tmp], { stdio: ['pipe', 'inherit', 'inherit'] });
  const done = new Promise(r => ff.on('close', r));
  for (let f = 0; f < n; f++) { await p.evaluate(([i, t]) => show(i, t), [id, f / 30]); ff.stdin.write(await p.screenshot({ type: 'jpeg', quality: 92 })); }
  ff.stdin.end(); const code = await done; if (code !== 0) throw new Error('ffmpeg failed on ' + id); renameSync(tmp, fin); files.push(fin); console.log('scene', id, 'done');
}
await b.close();
writeFileSync(`${OUT}/list.txt`, files.map(f => `file '${f}'`).join('\n'));
const r = spawnSync('ffmpeg', ['-y', '-loglevel', 'error', '-f', 'concat', '-safe', '0', '-i', `${OUT}/list.txt`, '-c', 'copy', `${OUT}/parapet-explainer.tmp.mp4`]); if (r.status !== 0) throw new Error('concat failed');
renameSync(`${OUT}/parapet-explainer.tmp.mp4`, `${OUT}/parapet-explainer.mp4`); console.log('done', `${OUT}/parapet-explainer.mp4`);
