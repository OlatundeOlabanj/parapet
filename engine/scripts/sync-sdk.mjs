#!/usr/bin/env node
// The engine installs ../sdk as a COPY (install-links), and npm does not refresh that copy when sdk/ changes, even with
// --force. This keeps the copy honest: if node_modules/parapet-sdk/src differs from ../sdk/src it is replaced.
// Runs before every `npm test` and as `npm run refresh-sdk`. Does nothing when either side is missing (for example in Docker).
import { cpSync, existsSync, readFileSync, readdirSync, rmSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const files = (dir, base = dir) =>
  readdirSync(dir).flatMap((n) => {
    const p = join(dir, n);
    return statSync(p).isDirectory() ? files(p, base) : [p.slice(base.length + 1)];
  });

/** @returns {{synced: boolean, count: number}} */
export function syncSdk(src, dst) {
  if (!existsSync(src) || !existsSync(dst)) return { synced: false, count: 0 };
  const a = files(src).sort();
  const b = files(dst).sort();
  const same = a.length === b.length && a.every((f, i) => f === b[i] && readFileSync(join(src, f)).equals(readFileSync(join(dst, f))));
  if (same) return { synced: false, count: a.length };
  rmSync(dst, { recursive: true, force: true });
  cpSync(src, dst, { recursive: true });
  return { synced: true, count: a.length };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = fileURLToPath(new URL('..', import.meta.url));
  const r = syncSdk(join(root, '..', 'sdk', 'src'), join(root, 'node_modules', 'parapet-sdk', 'src'));
  if (r.synced) console.log(`refreshed the engine's copy of parapet-sdk (${r.count} files)`);
}
