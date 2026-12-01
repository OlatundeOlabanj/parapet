// DESIGN.md section 8: the anti-slop rules, checked on the real CSS and HTML of the app.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const web = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const files = ['css/app.css', 'css/tokens.css', 'css/sentry.css'].map(f => [f, fs.readFileSync(path.join(web, f), 'utf8')]);
const css = files.map(([, t]) => t).join('\n');
const strip = t => t.replace(/\/\*[\s\S]*?\*\//g, '');
const appCss = strip(files.find(f => f[0] === 'css/app.css')[1]);

test('no gradient, glow, blur or box shadow in UI chrome (the focus ring is the one allowed box-shadow)', () => {
  const c = strip(css);
  assert.ok(!/gradient\(/.test(c), 'gradient');
  assert.ok(!/backdrop-filter|filter\s*:\s*blur|text-shadow|drop-shadow/.test(c), 'blur or glow');
  const shadows = [...c.matchAll(/box-shadow\s*:\s*([^;}]+)/g)].map(m => m[1].trim());
  for (const s of shadows) assert.ok(/var\(--bg\)/.test(s) && /var\(--accent\)/.test(s), 'box-shadow only for the focus ring: ' + s);
});

test('colour values live in tokens.css only, except the dialog backdrop', () => {
  assert.deepEqual(appCss.match(/#[0-9A-Fa-f]{3,8}\b/g) || [], [], 'hex colours outside tokens.css');
  assert.ok((appCss.match(/rgba?\(/g) || []).length <= 1, 'only the dialog backdrop may use rgba');
});

test('one accent: amber is the only chromatic colour besides ok and stop', () => {
  const t = strip(files.find(f => f[0] === 'css/tokens.css')[1]);
  const hexes = [...new Set((t.match(/#[0-9A-Fa-f]{6}/g) || []).map(h => h.toUpperCase()))];
  const sat = h => { const [r, g, b] = [1, 3, 5].map(i => parseInt(h.slice(i, i + 2), 16)); const mx = Math.max(r, g, b), mn = Math.min(r, g, b); return mx === 0 ? 0 : (mx - mn) / mx; };
  assert.deepEqual(hexes.filter(h => sat(h) > 0.2).sort(), ['#1F7A55', '#4FB286', '#B8401F', '#D98A00', '#E5654F', '#FFB020']);
});

test('Geist Sans and Geist Mono are self hosted and no remote font is requested', () => {
  assert.ok(/font-family:"Geist";src:url\(\.\.\/fonts\/sans\.woff2\)/.test(css) && /font-family:"Geist Mono";src:url\(\.\.\/fonts\/mono\.woff2\)/.test(css));
  assert.ok(fs.existsSync(path.join(web, 'fonts/sans.woff2')) && fs.existsSync(path.join(web, 'fonts/mono.woff2')));
  assert.ok(!/fonts\.googleapis|fonts\.gstatic|@import\s+url/.test(css));
  for (const f of fs.readdirSync(web).filter(x => x.endsWith('.html'))) assert.ok(!/fonts\.googleapis|fonts\.gstatic/.test(fs.readFileSync(path.join(web, f), 'utf8')), f);
});

test('amounts, addresses and hashes are set in the mono face', () => {
  assert.ok(/\.num,\.mono,code,\.addr[^{]*\{font-family:"Geist Mono"/.test(appCss));
  assert.ok(/\.big\{[^}]*Geist Mono/.test(appCss));
});

test('the wall meter and the checkpoint line exist', () => {
  assert.ok(/\.bar>i\.f\{/.test(appCss) && /\.tl li\.now \.tl-dot\{background:var\(--accent\)\}/.test(appCss));
  assert.ok(/function wallMeter/.test(fs.readFileSync(path.join(web, 'js/views/home.js'), 'utf8')));
});

test('radius is small: 6 px controls, 10 px panels, pills and dots only', () => {
  const radii = [...appCss.matchAll(/border-radius\s*:\s*([^;}]+)/g)].map(m => m[1].trim());
  for (const r of radii) assert.ok(/^(0|1px|2px|6px|10px|50%|999px|0 6px 6px 0)$/.test(r), 'unexpected radius ' + r);
});

test('desktop uses the width: a left rail at 900 px, a 1680 px cap and no 960 px or 520 px column', () => {
  assert.ok(/@media \(min-width:900px\)\{[\s\S]*body\.app\{display:grid;grid-template-columns:232px/.test(appCss));
  assert.ok(!/max-width:(960|520)px[;}]/.test(appCss.replace(/@media \(max-width:\d+px\)/g, '')), 'a narrow centred column is back');
  assert.ok(/\.page\{max-width:1680px/.test(appCss));
});

test('no page loads a script or style from a host other than the pinned ethers CDN', () => {
  for (const f of fs.readdirSync(web).filter(x => x.endsWith('.html'))) {
    const h = fs.readFileSync(path.join(web, f), 'utf8');
    const urls = [...h.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)].map(m => m[1]).filter(u => !/explorer|qday/.test(u));
    for (const u of urls) assert.ok(/^https:\/\/cdn\.jsdelivr\.net\/npm\/ethers@6\.13\.4\//.test(u), f + ' ' + u);
  }
});

test('Unbounded and Instrument Serif are self hosted, subset, licensed, and used only for their roles', () => {
  assert.ok(/font-family:"Unbounded";src:url\(\.\.\/fonts\/display-latin\.woff2\)/.test(css));
  assert.ok(/font-family:"Instrument Serif";src:url\(\.\.\/fonts\/serif-latin\.woff2\)/.test(css) && /serif-italic-latin\.woff2/.test(css));
  for (const f of ['display-latin.woff2', 'serif-latin.woff2', 'serif-italic-latin.woff2', 'OFL-Unbounded.txt', 'OFL-InstrumentSerif.txt']) assert.ok(fs.existsSync(path.join(web, 'fonts', f)), f);
  assert.ok(fs.statSync(path.join(web, 'fonts/display-latin.woff2')).size < 90000, 'display font is the Latin subset');
  // Unbounded may be named only in the display rules, never on data classes.
  const uses = [...appCss.matchAll(/([^{}]+)\{[^}]*font-family:"Unbounded"/g)].map(m => m[1].trim().replace(/\s+/g, ' '));
  for (const sel of uses) assert.ok(!/\.(num|mono|addr|nm|addrnm|code)\b/.test(sel), 'Unbounded on a data selector: ' + sel);
});
