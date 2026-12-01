// T2.18: the agent runner with gasless on. The agent wallet holds no gas, a relayer pays it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Wallet } from '../../engine/src/eth.js';
import { makeStack, PAYEE } from './helpers.js';
import { Relayer } from '../../engine/src/relayer.js';

async function gaslessStack(runnerConfig = {}, { withRelay = true } = {}) {
  const s = await makeStack({ runnerConfig });
  const relayerWallet = Wallet.createRandom();
  const relayer = new Relayer({ wallet: relayerWallet, vault: s.vault, rpc: s.rpc, chainId: 44005, clock: s.app?.clock ?? s.clock, sleep: async (ms) => { s.clock.t += ms; s.provider.mine(); }, options: { pollMs: 1000, waitMs: 30_000 } });
  if (withRelay) {
    s.runner.signer = s.wallet;
    s.runner.relay = (b) => relayer.relay(b);
  }
  s.provider.setNoGas(s.wallet.address, true); // the agent has zero gas
  return { ...s, relayer, relayerWallet };
}

test('a gasless run pays through the relayer: the agent sends no transaction, the data is released', async () => {
  const s = await gaslessStack();
  try {
    const run = await s.runToEnd({ gasless: true });
    assert.equal(run.status, 'done', JSON.stringify(run.error));
    assert.equal(run.result.paymentStatus, 'Executed');
    assert.ok(run.result.data, 'the merchant released the data');
    assert.equal(s.provider.vault.tokenBalances.get(PAYEE), 250_000n);
    assert.equal(await s.provider.getTransactionCount(s.wallet.address), 0, 'the agent sent nothing');
    assert.equal(await s.provider.getTransactionCount(s.relayer.address), 1);
    assert.equal(s.provider.vault.getReceipt(run.result.receiptId).agent, s.wallet.address);
    assert.match(run.steps.find((x) => x.kind === 'send').summary, /relayer|Signing/);
  } finally { await s.close(); }
});

test('config.gasless makes every run gasless, and body.gasless false turns it off for one run', async () => {
  const s = await gaslessStack({ gasless: true });
  try {
    const run = await s.runToEnd();
    assert.equal(run.result.paymentStatus, 'Executed');
    assert.equal(await s.provider.getTransactionCount(s.wallet.address), 0);
    s.provider.setNoGas(s.wallet.address, false);
    const direct = await s.runToEnd({ gasless: false });
    assert.equal(direct.result.paymentStatus, 'Executed');
    assert.equal(await s.provider.getTransactionCount(s.wallet.address), 1, 'the direct run used the agent own gas');
  } finally { await s.close(); }
});

test('gasless without a relayer is refused up front with a plain message', async () => {
  const s = await gaslessStack({}, { withRelay: false });
  try {
    assert.throws(() => s.runner.start(s.body({ gasless: true })), (e) => e.code === 'gasless_unavailable' && /RELAYER_KEY/.test(e.message));
  } finally { await s.close(); }
});

test('a payment the vault would block is stopped before the relayer spends gas', async () => {
  const s = await gaslessStack({}, {});
  try {
    s.provider.vault.setPayeeAllowed(s.wallet.address === s.wallet.address ? '0x2222222222222222222222222222222222222222' : '', s.wallet.address, PAYEE, false);
    const run = await s.runToEnd({ gasless: true });
    assert.equal(run.result.status, 'blocked_preview');
    assert.equal(await s.provider.getTransactionCount(s.relayer.address), 0);
  } finally { await s.close(); }
});
