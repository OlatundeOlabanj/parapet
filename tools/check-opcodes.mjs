// Usage: node tools/check-opcodes.mjs contracts/out
// Fails (exit 1) if any deployed bytecode in Foundry artifacts contains an opcode that Aevum testnet
// (Shanghai EVM) does not have: TLOAD 0x5c, TSTORE 0x5d, MCOPY 0x5e, BLOBHASH 0x49, BLOBBASEFEE 0x4a.
// It walks the bytecode properly and skips PUSH data, so constants are not misread as opcodes.
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const BAD = new Map([[0x5c, 'TLOAD'], [0x5d, 'TSTORE'], [0x5e, 'MCOPY'], [0x49, 'BLOBHASH'], [0x4a, 'BLOBBASEFEE']]);

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    const s = statSync(p);
    if (s.isDirectory()) yield* walk(p);
    else if (name.endsWith('.json') && !name.endsWith('.dbg.json')) yield p;
  }
}

function scan(hex) {
  const found = new Map();
  const code = Buffer.from(hex.replace(/^0x/, ''), 'hex');
  for (let i = 0; i < code.length; i += 1) {
    const op = code[i];
    if (op >= 0x60 && op <= 0x7f) i += op - 0x5f; // PUSH1..PUSH32: skip data
    else if (BAD.has(op)) found.set(BAD.get(op), (found.get(BAD.get(op)) ?? 0) + 1);
  }
  return found;
}

const root = process.argv[2];
if (!root) { console.error('usage: node tools/check-opcodes.mjs <foundry out dir>'); process.exit(2); }
let checked = 0, bad = 0;
for (const f of walk(root)) {
  let j;
  try { j = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }
  const obj = j?.deployedBytecode?.object;
  if (typeof obj !== 'string' || obj.length < 4 || obj.includes('__')) continue;
  const found = scan(obj);
  checked += 1;
  if (found.size) { bad += 1; console.log(`FAIL ${f}: ${[...found].map(([k, v]) => `${k} x${v}`).join(', ')}`); }
}
console.log(`checked ${checked} artifacts, ${bad} with Cancun-only opcodes`);
process.exit(bad ? 1 : 0);
