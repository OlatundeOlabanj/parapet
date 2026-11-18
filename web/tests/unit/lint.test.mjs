// House rules: no em dashes, no en dashes, no spaced double hyphens, no emoji in any file this account owns.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const targets = ['web', 'README.md', 'docs/diagrams', 'docs/DEMO_SCRIPT.md', 'acc3-LOG.md', 'NEEDS_CONTROLLER.md'];
const skipDir = new Set(['node_modules', 'screens']);
const exts = new Set(['.html', '.css', '.js', '.mjs', '.json', '.md', '.svg', '.txt']);
const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

function walk(p, out) {
  if (!fs.existsSync(p)) return;
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    if (skipDir.has(path.basename(p))) return;
    for (const f of fs.readdirSync(p)) walk(path.join(p, f), out);
  } else if (exts.has(path.extname(p)) && path.basename(p) !== 'package-lock.json') out.push(p);
}

test('no em dash, en dash, spaced double hyphen or emoji', () => {
  const files = [];
  for (const t of targets) walk(path.join(root, t), files);
  assert.ok(files.length > 0);
  const bad = [];
  for (const f of files) {
    fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => {
      const rel = path.relative(root, f) + ':' + (i + 1);
      if (line.includes('\u2014')) bad.push(rel + ' em dash');
      if (line.includes('\u2013')) bad.push(rel + ' en dash');
      if (/\s--\s/.test(line)) bad.push(rel + ' spaced double hyphen');
      if (emoji.test(line)) bad.push(rel + ' emoji');
    });
  }
  assert.deepEqual(bad, []);
  console.log('lint checked ' + files.length + ' files');
});
