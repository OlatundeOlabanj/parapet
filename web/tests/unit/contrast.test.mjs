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
  const t = {}; for (const m of body.matchAll(/--([a-z0-9-]+):(#[0-9A-Fa-f]{6})/g)) t[m[1]] = m[2]; return t;
}
const dark = block(':root{'); const light = { ...dark, ...block(':root[data-theme=light]{') };
const lum = hex => { const c = [1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255).map(v => v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4); return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2]; };
const ratio = (a, b) => { const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p); return (x + 0.05) / (y + 0.05); };

// Paid is drawn in the ok colour, Blocked and Rejected in the body colour with a stop dot.
// The stop colour as TEXT is measured too, so the finding is on record.
const TEXT = [['t', 'bg', 'body text'], ['t', 's1', 'text on a panel'], ['t2', 'bg', 'secondary text'], ['t2', 's1', 'secondary text on a panel'], ['t', 's2', 'text in an input'],
  ['ok', 'bg', 'Paid status word'], ['stop', 'bg', 'Blocked status word'], ['ok', 's1', 'Paid word on a panel'], ['stop', 's1', 'Blocked word on a panel'], ['onacc', 'accent', 'text on the amber button']];
const INFO_TEXT = [['t3', 'bg', 'tertiary text (timestamps, labels), large or decorative only']];
const NONTEXT = [['ok', 'bg', 'ok status dot'], ['stop', 'bg', 'stop status dot'], ['line2', 'bg', 'input and button border'], ['accent', 'bg', 'amber focus ring and dot on page'], ['ring-edge', 'bg', 'ink outer edge of the focus ring (light only)'], ['line', 'bg', 'hairline divider (decorative)'], ['t', 'bg', 'filled wall meter notch'], ['t3', 's1', 'tertiary text on a panel (info)']];

const MUSTHAVE = ['bg', 's1', 's2', 's3', 'line', 'line2', 't', 't2', 't3', 'accent', 'onacc', 'ok', 'stop'];
test('both themes define every Ledger room token and one accent only', () => {
  for (const [n, t] of [['dark', dark], ['light', light]]) for (const k of MUSTHAVE) assert.ok(/^#[0-9A-Fa-f]{6}$/.test(t[k] || ''), n + ' ' + k);
  assert.equal(dark.accent, '#FFB020'); assert.equal(light.accent, '#D98A00');
});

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
      if (name === 'dark' && a === 'ring-edge') continue; // transparent in dark, the amber ring alone is 9.9:1 there
      const r = ratio(t[a], t[b]);
      lines.push(`${name} nontext ${what.padEnd(36)} ${t[a]} on ${t[b]}  ${r.toFixed(2)}:1  ${r >= 3 ? 'meets 3:1' : 'below 3:1'}`);
    }
  }
  console.log(lines.join('\n'));
});
