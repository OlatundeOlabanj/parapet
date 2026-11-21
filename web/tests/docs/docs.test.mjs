// The documents must not drift from the repo: README paths exist and its numbers match the committed output,
// the submission checklist is testable item by item, and the demo scripts fit their length and end on the red team page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '../../..');
const read = f => fs.readFileSync(path.join(root, f), 'utf8');
const readme = read('README.md');

test('every file or folder the README points to exists', () => {
  const spans = [...readme.matchAll(/`([^`\n]+)`/g)].map(m => m[1]).concat([...readme.matchAll(/\]\(([^)\s]+)\)/g)].map(m => m[1]));
  const FILE = /^[\w.\-\/]+\.(md|mjs|js|json|txt|png|html|svg|sol|toml|sh|py)$/, DIR = /^[\w.\-\/]+\/$/;
  const looks = s => (FILE.test(s) || DIR.test(s)) && !s.startsWith('http') && !s.includes('*');
  const where = ['', 'web/tests/', 'web/tests/unit/', 'web/tests/browser/', 'web/tests/results/', 'web/screens/'];
  const missing = [];
  const seen = new Set();
  for (const raw of spans) {
    const s = raw.replace(/^\.\//, ''); if (!looks(s) || seen.has(s)) continue; seen.add(s);
    if (!where.some(w => fs.existsSync(path.join(root, w + s)))) missing.push(s);
  }
  assert.ok(seen.size >= 40, 'checked ' + seen.size + ' paths');
  assert.deepEqual(missing, []);
});

test('the README has the eight judging headings in the requested order, each with Claim, Tested, Simulated and Not done', () => {
  const want = ['Innovation and originality', 'UX and presentation', 'Technical quality and platform integration', 'Real-world utility and market potential', 'Safety, trust and controls', 'Demo', 'Documentation', 'Ecosystem contribution'];
  const got = [...readme.matchAll(/^## (.+)$/gm)].map(m => m[1]).filter(h => want.includes(h));
  assert.deepEqual(got, want);
  for (const h of want) {
    const start = readme.indexOf('## ' + h + '\n'), sec = readme.slice(start, readme.indexOf('\n## ', start + 5));
    for (const part of ['Claim', 'Tested', 'Simulated', 'Not done']) assert.ok(sec.includes('**' + part + '.**'), h + ' has "' + part + '"');
  }
  assert.ok(/## What is live, mocked or not integrated/.test(readme) && /## Roadmap \(not built, not claimed\)/.test(readme));
});

test('the README test counts equal the committed test output', () => {
  const uc = read('web/tests/results/unit-count.txt'), unit = Number(uc.match(/# pass (\d+)/)[1]);
  assert.ok(/# fail 0/.test(uc) && Number(uc.match(/# tests (\d+)/)[1]) === unit, 'the committed unit result has no failure');
  const all = read('web/tests/results/browser-all.txt').match(/ALL (\d+) SUITES PASSED \((\d+) checks\)/);
  assert.ok(readme.includes(`(${unit} tests)`) && readme.includes(`# pass ${unit}, # fail 0`), 'unit count ' + unit);
  assert.ok(readme.includes('document checks'), 'the README names the document checks');
  assert.ok(readme.includes(`(${all[2]} checks)`) && readme.includes(`ALL ${all[1]} SUITES PASSED (${all[2]} checks)`), 'browser ' + all[0]);
});
