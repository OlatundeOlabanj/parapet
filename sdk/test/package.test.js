import { test } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const dir = fileURLToPath(new URL('..', import.meta.url));

test('the package exports what the README promises, and the mock subpath works', async () => {
  const sdk = await import('parapet-sdk');
  for (const name of ['normalizeName', 'nameHash', 'buildPayment', 'previewPay', 'pay', 'waitForReceipt', 'explainBlock', 'idempotencyKeyFor', 'receiptIdFor', 'reasonHash', 'VAULT_ABI', 'REGISTRY_ABI']) {
    assert.ok(name in sdk, name);
  }
  const mock = await import('parapet-sdk/mock');
  assert.ok(mock.MockProvider && mock.MockVault && mock.MockRegistry);
});

test('the quickstart runs against the mock and shows executed and blocked outcomes', () => {
  const out = execFileSync('node', ['examples/quickstart.js'], { cwd: dir, encoding: 'utf8' });
  assert.match(out, /outcome: Executed\. The payment went through\./);
  assert.match(out, /outcome: Blocked \(PayeeNotRegistered\)/);
  assert.match(out, /outcome: Blocked \(ExceedsPerPaymentCap\)/);
});

test('the README quickstart code is the example file', () => {
  const readme = readFileSync(`${dir}README.md`, 'utf8');
  assert.ok(readme.includes('npm run quickstart'));
  assert.ok(readme.includes("import { buildPayment, previewPay, pay, waitForReceipt } from 'parapet-sdk';"));
});
