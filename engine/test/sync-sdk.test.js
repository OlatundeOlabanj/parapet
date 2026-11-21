import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { syncSdk } from '../scripts/sync-sdk.mjs';

const tree = (root, files) => {
  for (const [f, c] of Object.entries(files)) {
    mkdirSync(join(root, f, '..'), { recursive: true });
    writeFileSync(join(root, f), c);
  }
};

test('a stale copy of the SDK is replaced, an identical one is left alone, a missing side is ignored', () => {
  const d = mkdtempSync(join(tmpdir(), 'sync-'));
  tree(join(d, 'src'), { 'a.js': '1', 'mock/b.js': '2' });
  tree(join(d, 'dst'), { 'a.js': 'OLD', 'mock/b.js': '2' });
  assert.deepEqual(syncSdk(join(d, 'src'), join(d, 'dst')), { synced: true, count: 2 });
  assert.equal(readFileSync(join(d, 'dst/a.js'), 'utf8'), '1');
  assert.deepEqual(syncSdk(join(d, 'src'), join(d, 'dst')), { synced: false, count: 2 }, 'second run changes nothing');
  tree(join(d, 'src'), { 'new.js': '3' });
  assert.equal(syncSdk(join(d, 'src'), join(d, 'dst')).synced, true, 'a new file is noticed');
  assert.equal(readFileSync(join(d, 'dst/new.js'), 'utf8'), '3');
  assert.equal(syncSdk(join(d, 'nope'), join(d, 'dst')).synced, false);
  assert.equal(syncSdk(join(d, 'src'), join(d, 'nope')).synced, false);
});

test('the engine copy of the SDK matches sdk/src right now', async () => {
  const { fileURLToPath } = await import('node:url');
  const root = fileURLToPath(new URL('..', import.meta.url));
  const before = syncSdk(join(root, '..', 'sdk', 'src'), join(root, 'node_modules', 'parapet-sdk', 'src'));
  assert.equal(before.synced, false, 'pretest already synced it, so nothing is left to do');
});
