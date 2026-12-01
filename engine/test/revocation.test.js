// Revocation proof: read only, from vault events, on the mock chain.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { getAddress, Wallet } from 'ethers';
import { makeApp, payInput, OWNER, PAYEE } from './helpers.js';
import { revocationProof, formatProof } from '../src/revocation.js';
import { LogReader } from 'parapet-sdk';

const key = (n) => `0x${n.toString(16).padStart(2, '0').repeat(32)}`;

async function scenario() {
  const a = await makeApp();
  const first = await a.engine.submit(payInput({ idempotencyKey: key(1) }));
  await a.engine.waitFor(first.idempotencyKey); // paid before the revocation
  const v = a.provider.vault;
  a.provider.emitDirect(v.address, v.revokeAgent(OWNER, a.wallet.address));
  const revokedAt = a.provider.blockNumber;
  const k2 = await a.engine.submit(payInput({ idempotencyKey: key(2) }));
  const k3 = await a.engine.submit(payInput({ idempotencyKey: key(3), amount: '300000' }));
  const d2 = await a.engine.waitFor(k2.idempotencyKey);
  await a.engine.waitFor(k3.idempotencyKey);
  return { a, revokedAt, d2 };
}

test('revoked agent: block, time, later blocked attempts with explorer links, zero mined', async () => {
  const { a, revokedAt, d2 } = await scenario();
  try {
    assert.equal(d2.paymentStatus, 'Blocked');
    const r = await a.call('GET', `/api/revocation?agent=${a.wallet.address}`);
    assert.equal(r.status, 200, JSON.stringify(r.json));
    const p = r.json;
    assert.equal(p.status, 'revoked');
    assert.equal(p.agent, a.wallet.address);
    assert.equal(p.revoked.owner, OWNER);
    assert.equal(p.revoked.blockNumber, revokedAt);
    assert.match(p.revoked.time, /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ$/);
    assert.match(p.revoked.explorerUrl, /^https:\/\/explorer-test\.qday\.info\/tx\/0x[0-9a-f]{64}$/);
    assert.deepEqual(p.counts, { laterBlocked: 2, laterMined: 0 });
    assert.equal(p.laterBlocked.length, 2);
    for (const b of p.laterBlocked) {
      assert.match(b.txHash, /^0x[0-9a-f]{64}$/);
      assert.equal(b.explorerUrl, `https://explorer-test.qday.info/tx/${b.txHash}`);
      assert.ok(b.blockNumber > revokedAt || b.blockNumber === revokedAt);
      assert.equal(b.payee, PAYEE);
    }
    assert.equal(p.verdict, `Revoked at block ${revokedAt}, 2 later attempts were blocked, 0 later payments mined.`);
    assert.deepEqual(p.laterMined, []);
  } finally { await a.close(); }
});

test('the payment made before the revocation is not counted as a later one', async () => {
  const { a } = await scenario();
  try {
    const p = (await a.call('GET', `/api/revocation?agent=${a.wallet.address}`)).json;
    assert.equal(p.counts.laterMined, 0);
    assert.equal(a.provider.vault.tokenBalances.get(PAYEE), 250_000n, 'only the first payment moved money');
  } finally { await a.close(); }
});

test('an agent that was never revoked says so plainly', async () => {
  const a = await makeApp();
  try {
    const p = (await a.call('GET', `/api/revocation?agent=${a.wallet.address}`)).json;
    assert.equal(p.status, 'not_revoked');
    assert.equal(p.revoked, null);
    assert.match(p.verdict, /^No revocation of this agent was found on this vault in blocks 0 to \d+\.$/);
    const other = (await a.call('GET', `/api/revocation?agent=${Wallet.createRandom().address}`)).json;
    assert.equal(other.status, 'not_revoked');
  } finally { await a.close(); }
});

test('bad or missing agent is a 400 with a plain message, wrong method is 405', async () => {
  const a = await makeApp();
  try {
    for (const q of ['', '?agent=nope', '?agent=0x12']) {
      const r = await a.call('GET', `/api/revocation${q}`);
      assert.equal(r.status, 400, q);
      assert.equal(r.json.error.code, 'invalid_request');
    }
    assert.equal((await a.call('POST', '/api/revocation', {})).status, 405);
  } finally { await a.close(); }
});

test('a payment mined after the revocation is counted and the verdict says it should not happen', async () => {
  const { a, revokedAt } = await scenario();
  try {
    const v = a.provider.vault;
    // forged on the mock only, to prove the proof would show it if a real vault ever did this
    a.provider.emitDirect(v.address, [{ name: 'PaymentExecuted', args: { receiptId: key(9), owner: OWNER, agent: a.wallet.address, payee: PAYEE, amount: 5n, invoiceId: key(8), reasonHash: key(7) } }]);
    const p = (await a.call('GET', `/api/revocation?agent=${a.wallet.address}`)).json;
    assert.equal(p.counts.laterMined, 1);
    assert.equal(p.laterMined[0].kind, 'PaymentExecuted');
    assert.match(p.verdict, new RegExp(`^Revoked at block ${revokedAt}, 2 later attempts were blocked, 1 later payment mined\\. This should not happen`));
  } finally { await a.close(); }
});

test('only AgentRevoked blocks of this agent count, other reasons and other agents do not', async () => {
  const { a } = await scenario();
  try {
    const v = a.provider.vault;
    const stranger = Wallet.createRandom().address;
    const block = (agent, reason) => [{ name: 'PaymentBlocked', args: { owner: OWNER, agent, idempotencyKey: key(50 + reason), payee: PAYEE, amount: 1n, reason, reasonHash: key(6) } }];
    a.provider.emitDirect(v.address, block(a.wallet.address, 4)); // some other reason, same agent
    a.provider.emitDirect(v.address, block(stranger, 2)); // AgentRevoked, but another agent
    const p = (await a.call('GET', `/api/revocation?agent=${a.wallet.address}`)).json;
    assert.equal(p.counts.laterBlocked, 2);
  } finally { await a.close(); }
});

test('reads stay within 1,000 blocks even after thousands of blocks', async () => {
  const { a } = await scenario();
  try {
    a.provider.mine(2600);
    a.provider.logRanges.length = 0;
    const p = (await a.call('GET', `/api/revocation?agent=${a.wallet.address}`)).json;
    assert.equal(p.status, 'revoked');
    assert.ok(a.provider.logRanges.length >= 3);
    for (const r of a.provider.logRanges) {
      const [from, to] = Array.isArray(r) ? r : [r.fromBlock, r.toBlock];
      assert.ok(Number(to) - Number(from) + 1 <= 1000);
    }
  } finally { await a.close(); }
});

test('plain text output: block, links, counts and the verdict line', async () => {
  const { a, revokedAt } = await scenario();
  try {
    const proof = await revocationProof({ vault: a.vault, rpc: a.rpc, logReader: new LogReader({ rpc: a.rpc, retry: { attempts: 1 } }), agent: a.wallet.address.toLowerCase(), explorer: 'https://explorer-test.qday.info/' });
    const text = formatProof(proof);
    assert.match(text, new RegExp(`at block ${revokedAt}`));
    assert.match(text, /Later attempts that the vault blocked \(2\):/);
    assert.match(text, /Later payments mined \(0\):\n  none/);
    assert.match(text, /Verdict: Revoked at block \d+, 2 later attempts were blocked, 0 later payments mined\./);
    assert.match(text, /https:\/\/explorer-test\.qday\.info\/tx\/0x[0-9a-f]{64}/);
    assert.match(text, /Read only, nothing was sent\./);
  } finally { await a.close(); }
});

test('the script is read only: no wallet, no signing, no sending, and it exits 2 without a vault or an agent', () => {
  const file = fileURLToPath(new URL('../scripts/revocation-proof.mjs', import.meta.url));
  const src = readFileSync(file, 'utf8') + readFileSync(fileURLToPath(new URL('../src/revocation.js', import.meta.url)), 'utf8');
  for (const bad of ['Wallet', 'signTransaction', 'sendTransaction', 'broadcast', 'privateKey', 'PRIVATE_KEY', 'eth_sendRawTransaction']) assert.ok(!src.includes(bad), `found ${bad}`);
  const empty = join(mkdtempSync(join(tmpdir(), 'rev-')), 'addresses.json');
  writeFileSync(empty, JSON.stringify({ network: { chainId: 44005, rpc: 'https://rpc-test.qday.info', explorer: 'https://explorer-test.qday.info' }, contracts: {} }));
  const none = spawnSync(process.execPath, [file], { encoding: 'utf8' });
  assert.equal(none.status, 2);
  assert.match(none.stderr, /Usage/);
  const noVault = spawnSync(process.execPath, [file, getAddress('0x3333333333333333333333333333333333333333')], { encoding: 'utf8', env: { PATH: process.env.PATH, HOME: '/nonexistent', ADDRESSES_FILE: empty } });
  assert.equal(noVault.status, 2);
  assert.match(noVault.stderr, /Nothing to read/);
});
