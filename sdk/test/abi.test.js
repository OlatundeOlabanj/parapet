// Proves src/abi.js matches the frozen .sol interface files, by parsing the Solidity.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { Interface } from 'ethers';
import { VAULT_ABI, REGISTRY_ABI, BLOCK_REASON, PAYMENT_STATUS, PAYEE_STATUS } from '../src/abi.js';

const read = (name) =>
  readFileSync(fileURLToPath(new URL(`../../contracts/src/interfaces/${name}`, import.meta.url)), 'utf8');

function strip(src) {
  return src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/\/\/[^\n]*/g, '');
}

function parseSol(src) {
  const code = strip(src);
  const structs = {};
  for (const m of code.matchAll(/\bstruct\s+(\w+)\s*\{([^}]*)\}/g)) {
    structs[m[1]] = m[2].split(';').map((s) => s.trim()).filter(Boolean).map((s) => s.split(/\s+/)[0]);
  }
  const enums = {};
  for (const m of code.matchAll(/\benum\s+(\w+)\s*\{([^}]*)\}/g)) {
    enums[m[1]] = m[2].split(',').map((s) => s.trim()).filter(Boolean);
  }
  const typeOf = (t) => {
    if (structs[t]) return `(${structs[t].map(typeOf).join(',')})`;
    if (enums[t]) return 'uint8';
    return t;
  };
  const sig = (name, args) => {
    const parts = args.trim() === '' ? [] : args.split(',').map((a) => typeOf(a.trim().split(/\s+/)[0]));
    return `${name}(${parts.join(',')})`;
  };
  const functions = [...code.matchAll(/\bfunction\s+(\w+)\s*\(([^)]*)\)/g)].map((m) => sig(m[1], m[2]));
  const events = [...code.matchAll(/\bevent\s+(\w+)\s*\(([^)]*)\)\s*;/g)].map((m) => sig(m[1], m[2]));
  const errors = [...code.matchAll(/\berror\s+(\w+)\s*\(([^)]*)\)\s*;/g)].map((m) => sig(m[1], m[2]));
  return { functions, events, errors, enums };
}

function abiSigs(abi) {
  const iface = new Interface(abi);
  const out = { functions: [], events: [], errors: [] };
  iface.forEachFunction((f) => out.functions.push(f.format('sighash')));
  iface.forEachEvent((e) => out.events.push(e.format('sighash')));
  iface.forEachError((e) => out.errors.push(e.format('sighash')));
  return out;
}

for (const [label, file, abi] of [
  ['vault', 'IAllowanceVault.sol', VAULT_ABI],
  ['registry', 'IPayeeRegistry.sol', REGISTRY_ABI],
]) {
  test(`${label} ABI matches ${file}: functions, events and errors have identical signatures`, () => {
    const sol = parseSol(read(file));
    const js = abiSigs(abi);
    assert.ok(sol.functions.length > 0 && sol.events.length > 0 && sol.errors.length > 0);
    assert.deepEqual([...js.functions].sort(), [...sol.functions].sort());
    assert.deepEqual([...js.events].sort(), [...sol.events].sort());
    assert.deepEqual([...js.errors].sort(), [...sol.errors].sort());
  });
}

test('enum name lists match the Solidity enums, in order', () => {
  const v = parseSol(read('IAllowanceVault.sol')).enums;
  assert.deepEqual(v.PaymentStatus, PAYMENT_STATUS);
  assert.deepEqual(v.BlockReason, BLOCK_REASON);
  const r = parseSol(read('IPayeeRegistry.sol')).enums;
  assert.deepEqual(r.PayeeStatus, PAYEE_STATUS);
});

test('the pay selector is for the tuple form, as the compiler would produce', () => {
  const iface = new Interface(VAULT_ABI);
  assert.equal(
    iface.getFunction('pay').format('sighash'),
    'pay((address,address,uint128,bytes32,bytes32,bytes32,bytes32))',
  );
});
