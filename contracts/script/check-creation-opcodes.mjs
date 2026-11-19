// Companion to tools/check-opcodes.mjs (which scans deployedBytecode only).
// 1. Scans the CREATION bytecode (constructor code) of every artifact for Cancun-only opcodes.
// 2. Checks that every artifact was compiled for the shanghai EVM (metadata.settings.evmVersion).
// Usage: node contracts/script/check-creation-opcodes.mjs contracts/out
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

const BAD = new Map([[0x5c, 'TLOAD'], [0x5d, 'TSTORE'], [0x5e, 'MCOPY'], [0x49, 'BLOBHASH'], [0x4a, 'BLOBBASEFEE']]);

function* walk(dir) {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) yield* walk(p);
    else if (name.endsWith('.json') && !name.endsWith('.dbg.json')) yield p;
  }
}

function scan(hex) {
  const found = new Map();
  const code = Buffer.from(hex.replace(/^0x/, ''), 'hex');
  for (let i = 0; i < code.length; i += 1) {
    const op = code[i];
    if (op >= 0x60 && op <= 0x7f) i += op - 0x5f; // skip PUSH data
    else if (BAD.has(op)) found.set(BAD.get(op), (found.get(BAD.get(op)) ?? 0) + 1);
  }
  return found;
}

const root = process.argv[2];
if (!root) { console.error('usage: node contracts/script/check-creation-opcodes.mjs <foundry out dir>'); process.exit(2); }

let creation = 0, metadata = 0, bad = 0;
for (const f of walk(root)) {
  let j;
  try { j = JSON.parse(readFileSync(f, 'utf8')); } catch { continue; }
  const evm = j?.metadata?.settings?.evmVersion;
  if (evm !== undefined) {
    metadata += 1;
    if (evm !== 'shanghai') { bad += 1; console.log(`FAIL ${f}: compiled for evmVersion ${evm}, expected shanghai`); }
  }
  const obj = j?.bytecode?.object;
  if (typeof obj === 'string' && obj.length >= 4 && !obj.includes('__')) {
    creation += 1;
    const found = scan(obj);
    if (found.size) { bad += 1; console.log(`FAIL ${f}: creation code has ${[...found].map(([k, v]) => `${k} x${v}`).join(', ')}`); }
  }
}
console.log(`creation code: ${creation} artifacts scanned, evmVersion metadata: ${metadata} artifacts checked, ${bad} problems`);
process.exit(bad ? 1 : 0);
