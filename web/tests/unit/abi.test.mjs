// The browser ABI must match the frozen .sol files: same selectors, same event topics, same indexed fields.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { Interface, id } from 'ethers';

const require = createRequire(import.meta.url);
const here = path.dirname(fileURLToPath(import.meta.url));
const Abi = require('../../js/abi.js');
const root = path.resolve(here, '../../..');

function parse(file) {
  const src = fs.readFileSync(path.join(root, file), 'utf8').replace(/\/\/.*$/gm, '').replace(/\/\*[\s\S]*?\*\//g, '');
  const structs = {};
  for (const m of src.matchAll(/struct (\w+) \{([^}]*)\}/g)) structs[m[1]] = [...m[2].matchAll(/(\w+) (\w+);/g)].map(x => x[1]);
  const enums = new Set([...src.matchAll(/enum (\w+) \{/g)].map(m => m[1]));
  const ty = t => structs[t] ? '(' + structs[t].map(ty).join(',') + ')' : enums.has(t) ? 'uint8' : t;
  const params = list => list.split(',').map(s => s.trim()).filter(Boolean).map(s => { const w = s.split(/\s+/).filter(x => !['calldata', 'memory', 'indexed'].includes(x)); return { type: ty(w[0]), indexed: /\bindexed\b/.test(s) }; });
  const out = { fn: {}, ev: {}, er: {} };
  for (const m of src.matchAll(/function (\w+)\(([^)]*)\)/g)) out.fn[m[1]] = params(m[2]).map(p => p.type);
  for (const m of src.matchAll(/event (\w+)\(([^)]*)\)/g)) out.ev[m[1]] = params(m[2]);
  for (const m of src.matchAll(/error (\w+)\(([^)]*)\)/g)) out.er[m[1]] = params(m[2]).map(p => p.type);
  return out;
}

for (const [label, file, abi] of [['vault', 'contracts/src/interfaces/IAllowanceVault.sol', Abi.VAULT], ['registry', 'contracts/src/interfaces/IPayeeRegistry.sol', Abi.REGISTRY]]) {
  test(`${label} ABI has the same selectors, topics and indexed fields as the .sol file`, () => {
    const sol = parse(file), iface = new Interface(abi);
    const mine = { fn: {}, ev: {}, er: {} };
    iface.forEachFunction(f => { mine.fn[f.name] = f.selector; });
    iface.forEachEvent(e => { mine.ev[e.name] = { topic: e.topicHash, idx: e.inputs.map(i => !!i.indexed) }; });
    iface.forEachError(e => { mine.er[e.name] = e.selector; });
    const expFn = Object.fromEntries(Object.entries(sol.fn).map(([n, t]) => [n, id(`${n}(${t.join(',')})`).slice(0, 10)]));
    const expEr = Object.fromEntries(Object.entries(sol.er).map(([n, t]) => [n, id(`${n}(${t.join(',')})`).slice(0, 10)]));
    const expEv = Object.fromEntries(Object.entries(sol.ev).map(([n, p]) => [n, { topic: id(`${n}(${p.map(x => x.type).join(',')})`), idx: p.map(x => x.indexed) }]));
    for (const n of Object.keys(expFn)) assert.equal(mine.fn[n], expFn[n], 'function ' + n);
    for (const n of Object.keys(expEv)) assert.deepEqual(mine.ev[n], expEv[n], 'event ' + n);
    for (const n of Object.keys(expEr)) assert.equal(mine.er[n], expEr[n], 'error ' + n);
    assert.ok(Object.keys(expFn).length >= 4 && Object.keys(expEv).length >= 2);
    const extra = Object.keys(mine.fn).filter(n => !(n in expFn));
    assert.deepEqual(extra, [], 'no function in the browser ABI that the .sol does not have');
    assert.deepEqual(Object.keys(mine.ev).filter(n => !(n in expEv)), []);
    assert.deepEqual(Object.keys(mine.er).filter(n => !(n in expEr)), []);
  });
}
