// House rules: no em dashes, no en dashes, no spaced double hyphens, no emoji in any file this account owns.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../..');
const targets = ['web', 'README.md', 'docs/diagrams', 'docs/DEMO_SCRIPT.md', 'docs/DEMO_SUBMISSION_CHECKLIST.md', 'acc3-LOG.md', 'NEEDS_CONTROLLER.md'];
// OFL-*.txt are the third party font licences, kept verbatim.
const skipDir = new Set(['node_modules', 'screens']);
const exts = new Set(['.html', '.css', '.js', '.mjs', '.json', '.md', '.svg', '.txt']);
const emoji = /[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

function walk(p, out) {
  if (!fs.existsSync(p)) return;
  const st = fs.statSync(p);
  if (st.isDirectory()) {
    if (skipDir.has(path.basename(p))) return;
    for (const f of fs.readdirSync(p)) walk(path.join(p, f), out);
  } else if (exts.has(path.extname(p)) && path.basename(p) !== 'package-lock.json' && !path.basename(p).startsWith('OFL-')) out.push(p);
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

test('no WebSocket anywhere in the app: HTTPS polling only (INTERFACES.md 1.3)', () => {
  const files = [];
  const skip = new Set(['node_modules', 'screens', 'tests']);
  (function walk(p) { for (const f of fs.readdirSync(p)) { const q = path.join(p, f); const st = fs.statSync(q); if (st.isDirectory()) { if (!skip.has(f)) walk(q); } else if (/\.(html|js|css)$/.test(f)) files.push(q); } })(path.join(root, 'web'));
  assert.ok(files.length > 5);
  const bad = [];
  for (const f of files) fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => { if (/WebSocket|\bwss?:\/\/|eth_subscribe|\.on\(['"]block['"]/.test(line)) bad.push(path.relative(root, f) + ':' + (i + 1)); });
  assert.deepEqual(bad, []);
});

test('no secret, token, key or environment variable in the hosted files (web/ must be safe to drop on any static host)', () => {
  const files = [];
  const skip = new Set(['node_modules', 'screens', 'tests']);
  (function walk(p) { for (const f of fs.readdirSync(p)) { const q = path.join(p, f); const st = fs.statSync(q); if (st.isDirectory()) { if (!skip.has(f)) walk(q); } else if (/\.(html|js|css|md|json|svg)$/.test(f)) files.push(q); } })(path.join(root, 'web'));
  assert.ok(files.length > 20);
  const rx = /github_pat_|ghp_[A-Za-z0-9]{20}|gsk_[A-Za-z0-9]{20}|sk-[A-Za-z0-9]{30}|-----BEGIN [A-Z ]*PRIVATE KEY|process\.env|api[_-]?key['"]?\s*[:=]\s*['"][A-Za-z0-9_\-]{16,}/i;
  const bad = [];
  for (const f of files) fs.readFileSync(f, 'utf8').split('\n').forEach((line, i) => { if (rx.test(line)) bad.push(path.relative(root, f) + ':' + (i + 1)); });
  assert.deepEqual(bad, []);
});
