// The documents must not drift from the repo: README paths exist and its numbers match the committed output,
// the submission checklist is testable item by item, and the demo scripts fit their length and end on the red team page.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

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
  const ck = read('docs/DEMO_SUBMISSION_CHECKLIST.md');
  assert.ok(ck.includes(`# pass ${unit} / # fail 0`) && ck.includes(`ALL ${all[1]} SUITES PASSED (${all[2]} checks)`), 'the checklist quotes the same numbers');
  assert.ok(readme.includes(`(${all[2]} checks)`) && readme.includes(`ALL ${all[1]} SUITES PASSED (${all[2]} checks)`), 'browser ' + all[0]);
});

test('every submission checklist item has a test and an expected result, and none is filled in by guessing', () => {
  const rows = read('docs/DEMO_SUBMISSION_CHECKLIST.md').split('\n').filter(l => /^\| \d+ \|/.test(l)).map(l => l.split(/(?<!\\)\|/).slice(1, -1).map(c => c.trim()));
  assert.equal(rows.length, 20);
  rows.forEach((r, i) => { assert.equal(r.length, 5, 'item ' + (i + 1) + ' has five columns'); assert.equal(Number(r[0]), i + 1); assert.ok(r[1].length > 8 && r[2].length > 20 && r[3].length > 15, 'item ' + r[0] + ' has an item, a test and an expected result'); });
  assert.ok(rows.every(r => r[4] === ''), 'the result column is blank until a person fills it in');
});

test('demo scripts: two cuts, rows in time order, within their length, ending on the red team page with all five attacks', () => {
  const md = read('docs/DEMO_SCRIPT.md');
  const cut = (a, b) => md.slice(md.indexOf(a), b ? md.indexOf(b) : undefined);
  for (const [name, start, end, limit] of [['3 minute', '## 3 minute cut', '## 5 minute cut', 180], ['5 minute', '## 5 minute cut', '## Say and do not say', 300]]) {
    const sec = cut(start, end), rows = [...sec.matchAll(/^\| (\d+):(\d\d) \| ([^|]+) \| ([^|]+) \| ([^|]+) \|$/gm)];
    assert.ok(rows.length >= 8, name + ' has steps');
    const times = rows.map(r => Number(r[1]) * 60 + Number(r[2]));
    assert.deepEqual(times, [...times].sort((a, b) => a - b), name + ' times increase');
    assert.ok(times.at(-1) < limit, name + ' last step starts before ' + limit + ' seconds');
    assert.equal(rows.at(-1)[3].trim(), 'Red team', name + ' ends on the red team page');
    assert.ok(/Run all five attacks/.test(sec) && /five of five blocked/i.test(sec), name + ' runs all five and says so');
    assert.ok(/explorer link/i.test(sec));
  }
  assert.ok(/Do not revoke the main agent/.test(md));
  assert.ok(/Authorise the test key/.test(cut('## 3 minute cut', '## 5 minute cut')), 'the expired key step is set up at the start');
});

test('demo amounts stay between 0.10 and 1.00 tUSD8 (the replay attack at 0.001 is the one named exception)', () => {
  const md = read('docs/DEMO_SCRIPT.md');
  const figures = [...md.matchAll(/(\d+\.\d+)\*{0,2} tUSD8/g)].map(m => m[1]);
  assert.ok(figures.length >= 8, 'the script gives its amounts');
  const bad = figures.filter(f => f !== '0.001' && (Number(f) < 0.10 || Number(f) > 1.00));
  assert.deepEqual(bad, []);
  assert.ok(md.includes('0.001 tUSD8 once'), 'the replay exception is explained');
});

test('the script prices equal the merchant catalog in source', () => {
  const src = read('merchant/src/merchant.js'), md = read('docs/DEMO_SCRIPT.md');
  const items = [...src.matchAll(/resource: '([\w-]+)', price: '(\d+)', title: '([^']+)'/g)].map(m => ({ title: m[3], price: (Number(m[2]) / 1e6).toFixed(2) }));
  assert.ok(items.length >= 3);
  for (const it of items) assert.ok(new RegExp('\\| ' + it.title + ' \\| ' + it.price.replace('.', '\\.') + ' tUSD8 \\|').test(md), it.title + ' costs ' + it.price + ' in the script table');
});

test('the guided tour asks the five questions in docs/TESTER_QUESTIONS.md, word for word, and takes feedback from config.js', () => {
  const doc = read('docs/TESTER_QUESTIONS.md').split('\n').map(l => l.match(/^\d\. (.+)$/)).filter(Boolean).map(m => m[1]);
  const js = read('web/js/tour.js'), block = js.slice(js.indexOf('var QUESTIONS = ['), js.indexOf('];', js.indexOf('var QUESTIONS = [')));
  const inTour = [...block.matchAll(/'((?:[^'\\]|\\.)*)'/g)].map(m => m[1].replace(/\\'/g, "'"));
  assert.equal(doc.length, 5);
  assert.deepEqual(inTour, doc);
  assert.ok(/feedbackUrl:/.test(read('web/config.js')), 'config.js has a feedbackUrl for the owner to fill in');
  assert.ok(js.includes('cfg.feedbackUrl'), 'the tour reads it');
});

test('the README worst case sentence is what the code computes for the demo rules, and the key compromise note exists', () => {
  const Core = require('../../js/core.js');
  const res = Core.blastRadius({ rules: { dailyBudget: '1000000', perPaymentCap: '500000', approvalThreshold: '200000', expiry: '9999999999' }, spentToday: '0', balance: '1000000', now: 1795000000, revoked: false, allowedPayees: 1 });
  assert.equal(res.max, '1000000');
  assert.ok(readme.includes('"' + Core.blastSentence(res) + '"'), 'the README quotes the sentence the code produces');
  const kc = read('docs/DEMO_KEY_COMPROMISE.md');
  assert.ok(/owner key is stolen, nothing here helps/.test(kc) && /does not cover/i.test(kc) && /no claim about quantum/i.test(kc));
});

test('the README headline is Confirmation of Payee, and the explorer reader is described with its assumption', () => {
  assert.ok(readme.split('\n').slice(0, 5).some(l => l.startsWith('**Confirmation of Payee for stablecoin payments: check who you are paying before the money moves, then cap how much.**')));
  assert.ok(/assumed, not verified/.test(readme) && /never met the real explorer/.test(readme));
});

test('the README says the Shield engine is assumed, the zero value history is demo data, and gasless is Simulated', () => {
  assert.ok(/Payee Shield/.test(readme) && /not been run against the real engine/.test(readme) && /transfer history was \*\*not checked\*\*/.test(readme));
  assert.ok(/Gasless payments \(relayer\) \| \*\*Simulated\.\*\*/.test(readme) && /live mode hides the toggle/.test(readme));
});

test('the README hosted demo row and web/HOSTING.md are honest about what was and was not done', () => {
  assert.ok(/Hosted demo \| \*\*Deployed on Netlify/.test(readme) && /manual upload of `web\/`/.test(readme) && /parapet-payee-check\.netlify\.app/.test(readme));
  const h = read('web/HOSTING.md');
  assert.ok(/no build step, no server code, no environment variable and no secret/.test(h) && /deployed to Netlify by hand/.test(h) && /Read only/.test(h) && /&owner=0xOWNER/.test(h));
});

test('the README ends with the line Made by TJS Code', () => {
  const lines = readme.split('\n').map(l => l.trimEnd()).filter(Boolean);
  assert.equal(lines.at(-1), 'Made by TJS Code');
});

test('the judge-facing documents agree on Slither and on the attestation end date', () => {
  const j = read('JUDGE.md');
  assert.ok(!/Slither was not run/.test(j));
  for (const [f, text] of [['README.md', readme], ['JUDGE.md', j], ['web/quantum.html', read('web/quantum.html')], ['docs/DEPLOYMENTS.md', read('docs/DEPLOYMENTS.md')]])
    assert.ok(text.includes('31 Dec 2026'), f + ' has the current attestation end date');
});
