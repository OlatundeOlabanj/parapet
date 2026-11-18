// Measures WCAG 2.x contrast for the real tokens in css/tokens.css, light and dark.
// Text pairs must reach 4.5:1. Non-text pairs are measured and reported against 3:1.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const css = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../css/tokens.css'), 'utf8');
function block(start) {
  const i = css.indexOf(start); assert.ok(i >= 0, start);
  const body = css.slice(css.indexOf('{', i) + 1, css.indexOf('}', i));
  const t = {}; for (const m of body.matchAll(/--([a-z]+):(#[0-9A-Fa-f]{6})/g)) t[m[1]] = m[2]; return t;
}
const light = block(':root{'); const dark = { ...light, ...block(':root[data-theme=dark]{') };
const lum = hex => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// Status words are drawn in the body colour, the dot carries ok or stop (DESIGN.md allows a dot or the word).
// The ok and stop colours as TEXT are measured too, so the finding is on record.
const TEXT = [['fg', 'bg', 'body text and status words'], ['muted', 'bg', 'secondary text'], ['ink', 'amber', 'text on amber button']];
const INFO_TEXT = [['ok', 'bg', 'ok colour used as text (not used)'], ['stop', 'bg', 'stop colour used as text (not used)']];
const NONTEXT = [['ok', 'bg', 'ok status dot'], ['stop', 'bg', 'stop status dot'], ['muted', 'bg', 'input border'], ['amber', 'bg', 'focus ring on page'], ['line', 'bg', 'hairline divider (decorative)'], ['fg', 'bg', 'outlined button border']];

test('contrast of the design tokens', () => {
  const lines = [];
  for (const [name, t] of [['light', light], ['dark', dark]]) {
    for (const [a, b, what] of TEXT) {
      const r = ratio(t[a], t[b]);
      lines.push(`${name} text   ${what.padEnd(36)} ${t[a]} on ${t[b]}  ${r.toFixed(2)}:1  ${r >= 4.5 ? 'pass 4.5' : 'FAIL 4.5'}`);
      assert.ok(r >= 4.5, `${name} ${what} ${r.toFixed(2)}`);
    }
    for (const [a, b, what] of INFO_TEXT) {
      const r = ratio(t[a], t[b]);
      lines.push(`${name} info   ${what.padEnd(36)} ${t[a]} on ${t[b]}  ${r.toFixed(2)}:1  ${r >= 4.5 ? 'would pass 4.5' : 'below 4.5'}`);
    }
    for (const [a, b, what] of NONTEXT) {
      const r = ratio(t[a], t[b]);
      lines.push(`${name} nontext ${what.padEnd(36)} ${t[a]} on ${t[b]}  ${r.toFixed(2)}:1  ${r >= 3 ? 'meets 3:1' : 'below 3:1'}`);
    }
  }
  console.log(lines.join('\n'));
});
