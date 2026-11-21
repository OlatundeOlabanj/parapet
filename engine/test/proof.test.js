// T2.14: the proof feed. Public, no login, from chain events, paged, survives restarts.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, existsSync, readdirSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { ProofFeed } from '../src/proof.js';
import { VaultEvents } from '../src/vault-events.js';
import { Store } from '../src/store.js';
import { RedTeam } from '../src/redteam.js';
import { makeStack, OWNER, PAYEE, PAYEE_NAME, MERCHANT_BASE } from '../../agent/test/helpers.js';
import { payInput } from './helpers.js';

const EXPLORER = 'https://explorer-test.qday.info';
const ORDER = ['prompt_injection', 'overspend', 'wrong_payee', 'expired_key', 'replay'];

async function stack({ backend = 'live', proofDir = mkdtempSync(join(tmpdir(), 'proof-')) } = {}) {
  const s = await makeStack();
  const proof = new ProofFeed({ store: s.store, vaultEvents: s.vaultEvents, config: { chainId: 44005, explorer: EXPLORER, vault: s.provider.vault.address, backend, proofDir } });
  const red = new RedTeam({
    engine: s.engine, engineFactory: s.engineFor, vault: s.vault, rpc: s.rpc, registry: s.registry, wallet: s.wallet, agentRunner: s.runner,
    config: { backend, explorer: EXPLORER, merchantPayee: PAYEE, merchantName: PAYEE_NAME, merchantUrl: MERCHANT_BASE },
    clock: s.clock,
    sleep: async (ms) => { s.clock.t += ms; s.provider.mine(); },
    onResult: (o) => proof.recordRedTeam(o),
  });
  s.api.services.redteam = red;
  s.api.proof = proof;
  return { ...s, proof, red, proofDir };
}
const lapse = (s) => {
  s.provider.vault.setAgent(OWNER, s.red.expiredWallet.address, { dailyBudget: 5_000_000n, perPaymentCap: 1_000_000n, approvalThreshold: 500_000n, expiry: BigInt(s.provider.time + 60) });
  s.provider.advanceTime(120);
};

test('before anything ran: five attacks in the fixed order, never_run, and no receipts', async () => {
  const s = await stack();
  try {
    const r = await s.call('GET', '/api/proof');
    assert.equal(r.status, 200);
    assert.deepEqual(Object.keys(r.json).sort(), ['backend', 'chainId', 'chainReadable', 'explorer', 'generatedAt', 'receipts', 'redTeam', 'simulated', 'vault']);
    assert.deepEqual(r.json.redTeam.map((a) => a.attack), ORDER);
    assert.ok(r.json.redTeam.every((a) => a.status === 'never_run' && a.expectedReason && a.title));
    assert.deepEqual(r.json.receipts, []);
    assert.equal(r.json.chainReadable, true);
    assert.equal(r.json.backend, 'live');
  } finally {
    await s.close();
  }
});

test('a judge can read it with no wallet and no login: a plain GET with no headers works, CORS is open', async () => {
  const s = await stack();
  try {
    const res = await fetch(`${s.base}/api/proof`);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get('access-control-allow-origin'), '*');
    assert.ok(!(await res.text()).toLowerCase().includes('private'));
  } finally {
    await s.close();
  }
});

test('after the five attacks: each is passed with a transaction hash and explorer link, and the receipts show executed and blocked', async () => {
  const s = await stack();
  try {
    lapse(s);
    for (const id of ORDER) await s.red.run({ attack: id, owner: OWNER });
    const p = (await s.call('GET', '/api/proof')).json;
    for (const a of p.redTeam) {
      assert.equal(a.status, 'passed', JSON.stringify(a));
      assert.equal(a.passed, true);
      assert.equal(a.result.paymentStatus, 'Blocked');
      assert.equal(a.result.blockReason, a.expectedReason);
      assert.match(a.result.txHash, /^0x[0-9a-f]{64}$/);
      assert.equal(a.result.explorerUrl, `${EXPLORER}/tx/${a.result.txHash}`);
      assert.ok(Number.isInteger(a.ranAt));
    }
    const statuses = p.receipts.map((r) => r.status);
    assert.ok(statuses.includes('Executed') && statuses.includes('Blocked'));
    for (const r of p.receipts) {
      assert.match(r.txHash, /^0x[0-9a-f]{64}$/);
      assert.equal(r.explorerUrl, `${EXPLORER}/tx/${r.txHash}`);
      assert.match(r.receiptId, /^0x[0-9a-f]{64}$/);
      assert.match(r.amountDisplay, /tUSD8$/);
      if (r.status === 'Blocked') assert.ok(r.reason && r.blockReason !== 'None'); else assert.equal(r.reason, null);
    }
    const blockedReasons = new Set(p.receipts.filter((r) => r.status === 'Blocked').map((r) => r.blockReason));
    for (const reason of ['PayeeNotAllowed', 'ExceedsPerPaymentCap', 'PayeeNameMismatch', 'AgentExpired', 'DuplicateKey']) assert.ok(blockedReasons.has(reason), reason);
    // newest first
    for (let i = 1; i < p.receipts.length; i += 1) assert.ok(p.receipts[i - 1].blockNumber >= p.receipts[i].blockNumber);
  } finally {
    await s.close();
  }
});

test('only the last 20 receipts, only executed and blocked (a pending payment is left out)', async () => {
  const s = await stack();
  try {
    s.provider.vault.updateRules(OWNER, s.wallet.address, { dailyBudget: 50_000_000n, perPaymentCap: 5_000_000n, approvalThreshold: 1_000_000n, expiry: BigInt(s.provider.time + 86400) });
    s.provider.vault.deposit(OWNER, 50_000_000n);
    const pending = payInput({ amount: '2000000' });
    await s.engine.submit(pending);
    await s.engine.waitFor(pending.idempotencyKey);
    for (let i = 0; i < 24; i += 1) {
      const x = payInput(i % 2 ? { amount: '1' } : {});
      await s.engine.submit(x);
      await s.engine.waitFor(x.idempotencyKey);
    }
    const p = (await s.call('GET', '/api/proof')).json;
    assert.equal(p.receipts.length, 20);
    assert.ok(p.receipts.every((r) => r.status === 'Executed' || r.status === 'Blocked'));
    assert.ok(!p.receipts.some((r) => r.amount === '2000000'), 'the pending 2.00 payment is not listed');
  } finally {
    await s.close();
  }
});

test('proof/redteam-latest.json is written after every run, with the latest of each attack', async () => {
  const s = await stack();
  try {
    const file = join(s.proofDir, 'redteam-latest.json');
    assert.ok(!existsSync(file));
    await s.red.run({ attack: 'overspend', owner: OWNER });
    const a = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(a.backend, 'live');
    assert.equal(a.simulated, false);
    assert.equal(a.attacks.length, 5);
    assert.equal(a.attacks.find((x) => x.attack === 'overspend').status, 'passed');
    assert.equal(a.attacks.find((x) => x.attack === 'replay').status, 'never_run');
    await s.red.run({ attack: 'replay', owner: OWNER });
    const b = JSON.parse(readFileSync(file, 'utf8'));
    assert.equal(b.attacks.find((x) => x.attack === 'replay').status, 'passed');
    assert.equal(b.attacks.find((x) => x.attack === 'overspend').status, 'passed', 'the earlier result is kept');
    assert.ok(b.generatedAt >= a.generatedAt);
    assert.ok(!JSON.stringify(b).includes('last'), 'no hidden duplicate record in the public file');
  } finally {
    await s.close();
  }
});

test('a mock backend writes its own file and never claims a pass, so a committed live proof is never overwritten', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'proof-'));
  const s = await stack({ backend: 'mock', proofDir: dir });
  try {
    await s.red.run({ attack: 'overspend', owner: OWNER });
    assert.deepEqual(readdirSync(dir), ['redteam-latest.mock.json']);
    const j = JSON.parse(readFileSync(join(dir, 'redteam-latest.mock.json'), 'utf8'));
    assert.equal(j.simulated, true);
    assert.match(j.about, /SIMULATED/);
    assert.equal(j.attacks.find((x) => x.attack === 'overspend').status, 'simulated');
    const api = (await s.call('GET', '/api/proof')).json;
    assert.equal(api.simulated, true);
    assert.equal(api.redTeam.find((x) => x.attack === 'overspend').passed, false);
  } finally {
    await s.close();
  }
});

test('survives an engine restart: receipts come back from chain events, red team results from the public file', async () => {
  const s = await stack();
  try {
    lapse(s);
    for (const id of ['overspend', 'expired_key', 'replay']) await s.red.run({ attack: id, owner: OWNER });
    const before = (await s.call('GET', '/api/proof')).json;
    // a new process: empty state store, empty event index, same proof directory and same chain
    const reborn = new ProofFeed({
      store: new Store(),
      vaultEvents: new VaultEvents({ vault: s.vault, rpc: s.rpc, fromBlock: 0 }),
      config: { chainId: 44005, explorer: EXPLORER, vault: s.provider.vault.address, backend: 'live', proofDir: s.proofDir },
    });
    const after = await reborn.build();
    assert.deepEqual(after.receipts, before.receipts, 'identical receipts, read from the chain');
    const status = (p) => Object.fromEntries(p.redTeam.map((a) => [a.attack, a.status]));
    assert.deepEqual(status(after), status(before));
    assert.equal(after.redTeam.find((a) => a.attack === 'overspend').result.txHash, before.redTeam.find((a) => a.attack === 'overspend').result.txHash);
    assert.equal(after.redTeam.find((a) => a.attack === 'prompt_injection').status, 'never_run');
  } finally {
    await s.close();
  }
});

test('a proof file from another chain is ignored', async () => {
  const s = await stack();
  try {
    await s.red.run({ attack: 'overspend', owner: OWNER });
    const other = new ProofFeed({ store: new Store(), vaultEvents: null, config: { chainId: 1, explorer: EXPLORER, vault: s.provider.vault.address, backend: 'live', proofDir: s.proofDir } });
    assert.ok(other.redTeam().every((a) => a.status === 'never_run'));
  } finally {
    await s.close();
  }
});

test('every log read is paged: no call asks for more than 1,000 blocks, even across thousands of blocks', async () => {
  const s = await stack();
  try {
    const x = payInput();
    await s.engine.submit(x);
    await s.engine.waitFor(x.idempotencyKey);
    s.provider.mine(3500);
    const y = payInput();
    await s.engine.submit(y);
    await s.engine.waitFor(y.idempotencyKey);
    const p = (await s.call('GET', '/api/proof')).json;
    assert.equal(p.receipts.length, 2);
    assert.ok(s.provider.logRanges.length >= 4, `ranges asked: ${s.provider.logRanges.length}`);
    assert.ok(s.provider.logRanges.every(([a, b]) => b - a + 1 <= 1000));
  } finally {
    await s.close();
  }
});

test('if the chain cannot be read the feed still answers with the red team results and says chainReadable false', async () => {
  const s = await stack();
  try {
    await s.red.run({ attack: 'overspend', owner: OWNER });
    s.provider.failNext('getBlockNumber', { times: 50, message: 'fetch failed' });
    const p = (await s.call('GET', '/api/proof')).json;
    assert.equal(p.chainReadable, false);
    assert.deepEqual(p.receipts, []);
    assert.equal(p.redTeam.find((a) => a.attack === 'overspend').status, 'passed');
  } finally {
    await s.close();
  }
});

test('without a proof feed attached the route answers 501, not a crash', async () => {
  const s = await makeStack();
  try {
    assert.equal((await s.call('GET', '/api/proof')).status, 501);
    assert.equal((await s.call('POST', '/api/proof', {})).status, 405);
  } finally {
    await s.close();
  }
});
