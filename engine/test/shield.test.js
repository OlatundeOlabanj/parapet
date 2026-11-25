// T2.19: the Payee Shield endpoint, with history from the explorer first log reader.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getAddress } from 'ethers';
import { LogReader } from 'parapet-sdk';
import { lookalikeAddress, transferLog } from 'parapet-sdk/mock';
import { ShieldService } from '../src/shield.js';
import { makeApp, payInput, OWNER, PAYEE, PAYEE_NAME } from './helpers.js';
import { fakeExplorer } from './explorer-fake.js';

const STRANGER = getAddress('0x91c4e0b7d2a35f68c1e9047ab3d5f2860c4e19ab');
const POISON = lookalikeAddress(PAYEE);

async function shieldApp({ historyBlocks = 200_000, reader } = {}) {
  const app = await makeApp();
  const token = app.provider.vault.tokenAddress;
  // the owner's approved list as a vault event, and one real payment from the owner to the merchant
  app.provider.emitDirect(app.provider.vault.address, app.provider.vault.setPayeeAllowed(OWNER, app.wallet.address, PAYEE, true));
  app.provider.blockNumber += 1;
  app.provider.logs.push(transferLog({ token, from: OWNER, to: PAYEE, amount: 250_000n, blockNumber: app.provider.blockNumber, txHash: `0x${'a1'.repeat(32)}` }));
  app.provider.blockNumber += 1;
  app.provider.logs.push(transferLog({ token, from: OWNER, to: app.provider.vault.address, amount: 5_000_000n, blockNumber: app.provider.blockNumber, txHash: `0x${'a2'.repeat(32)}` })); // a deposit, not a payee
  const logReader = reader ?? new LogReader({ rpc: app.rpc, retry: { attempts: 1 } });
  const shield = new ShieldService({ registry: app.registry, vault: app.vault, vaultEvents: app.vaultEvents, logReader, rpc: app.rpc, token, config: { historyBlocks } });
  app.api.shield = shield;
  const addPoison = (extra = {}) => {
    app.provider.blockNumber += 1;
    app.provider.logs.push(transferLog({ token, from: POISON, to: OWNER, amount: 0n, blockNumber: app.provider.blockNumber, txHash: `0x${'b1'.repeat(32)}`, ...extra }));
  };
  const check = (q) => app.call('GET', `/api/shield/check?${new URLSearchParams(q)}`);
  return { ...app, token, shield, addPoison, check, logReader };
}

test('registry match: the registered merchant with the right name is safe, and every source was read', async () => {
  const s = await shieldApp();
  try {
    const r = await s.check({ address: PAYEE, owner: OWNER, name: PAYEE_NAME });
    assert.equal(r.status, 200);
    assert.equal(r.json.verdict, 'safe');
    assert.deepEqual(r.json.flags, ['registry_match']);
    assert.equal(r.json.sentence, 'This address is registered, and the registry agrees with the name you gave.');
    assert.deepEqual(r.json.coverage, { registry: true, allowlist: true, history: true });
    assert.equal(r.json.matched.source, 'registry');
    assert.equal(r.json.owner, OWNER);
    assert.equal(typeof r.json.checkedAt, 'number');
    assert.equal(r.json.lookedBack.toBlock, s.provider.blockNumber);
    assert.deepEqual(Object.keys(r.json).sort(), ['address', 'checkedAt', 'coverage', 'flags', 'lookalikeOf', 'lookedBack', 'matched', 'messageKey', 'notes', 'owner', 'poison', 'sentence', 'sources', 'verdict']);
  } finally {
    await s.close();
  }
});

test('poison pair: an imitation that sent the owner a zero value transfer is blocked, with the digits marked and the transfer shown', async () => {
  const s = await shieldApp();
  try {
    s.addPoison();
    const r = (await s.check({ address: POISON, owner: OWNER })).json;
    assert.equal(r.verdict, 'block');
    assert.deepEqual(r.flags, ['lookalike', 'zero_value_poison', 'unknown']);
    assert.equal(r.messageKey, 'poison');
    assert.equal(r.lookalikeOf[0].address, PAYEE);
    assert.equal(r.lookalikeOf[0].label, PAYEE_NAME);
    assert.ok(r.lookalikeOf[0].differingDigits.every((i) => i >= 4 && i < 36));
    assert.equal(r.poison.count, 1);
    assert.equal(r.poison.txHash, `0x${'b1'.repeat(32)}`);
    // and the real merchant is still safe, with a warning about the imitation in the history
    const real = (await s.check({ address: PAYEE, owner: OWNER, name: PAYEE_NAME })).json;
    assert.equal(real.verdict, 'safe');
    assert.ok(real.notes.some((n) => n.includes(POISON) && /Do not copy addresses from your history/.test(n)));
  } finally {
    await s.close();
  }
});

test('an unknown address is a caution, and a payment to the vault (a deposit) does not make the vault a "paid before" payee', async () => {
  const s = await shieldApp();
  try {
    const r = (await s.check({ address: STRANGER, owner: OWNER })).json;
    assert.equal(r.verdict, 'caution');
    assert.deepEqual(r.flags, ['unknown']);
    assert.equal(r.messageKey, 'unknown');
    const vaultCheck = (await s.check({ address: s.provider.vault.address, owner: OWNER })).json;
    assert.equal(vaultCheck.matched, null, 'the vault is not a payee the owner paid');
  } finally {
    await s.close();
  }
});

test('an address the owner paid through the vault before counts as known for look-alike checks', async () => {
  const s = await shieldApp();
  try {
    const x = payInput();
    await s.engine.submit(x);
    await s.engine.waitFor(x.idempotencyKey); // a real Executed payment to PAYEE
    s.addPoison();
    const known = await s.shield._known(OWNER, null);
    assert.ok(known.some((k) => k.address === PAYEE));
    assert.equal((await s.check({ address: POISON, owner: OWNER })).json.verdict, 'block');
  } finally {
    await s.close();
  }
});

test('without an owner the registry is still checked, and the answer says the history and approved list were not', async () => {
  const s = await shieldApp();
  try {
    s.addPoison();
    const r = (await s.check({ address: POISON })).json;
    assert.deepEqual(r.coverage, { registry: true, allowlist: false, history: false });
    assert.equal(r.verdict, 'block', 'still a look-alike of a registered address');
    assert.equal(r.messageKey, 'lookalike');
    assert.ok(r.notes.some((n) => /zero value tricks were not checked/.test(n)));
    assert.equal(r.owner, null);
    assert.equal((await s.check({ address: PAYEE, name: PAYEE_NAME })).json.verdict, 'safe');
  } finally {
    await s.close();
  }
});

test('the name is checked: a registered address under the wrong name, and a stolen name, are blocked', async () => {
  const s = await shieldApp();
  try {
    const wrong = (await s.check({ address: PAYEE, owner: OWNER, name: 'Globex Corp' })).json;
    assert.equal(wrong.verdict, 'block', 'the vault would block it: this address is registered under another name');
    assert.equal(wrong.messageKey, 'name_mismatch');
    assert.ok(wrong.notes.some((n) => n.includes('registered as "Acme Data Ltd"')));
    const stolen = (await s.check({ address: STRANGER, owner: OWNER, name: PAYEE_NAME })).json;
    assert.equal(stolen.verdict, 'block');
    assert.equal(stolen.messageKey, 'name_mismatch');
    assert.ok(stolen.notes.some((n) => n.includes(PAYEE)));
  } finally {
    await s.close();
  }
});

test('bad input is a 400 with a plain message, and a missing shield is 501', async () => {
  const s = await shieldApp();
  try {
    assert.equal((await s.check({})).status, 400);
    assert.equal((await s.check({ address: 'nope' })).json.error.code, 'invalid_request');
    const badOwner = await s.check({ address: PAYEE, owner: '0x12' });
    assert.equal(badOwner.status, 400);
    assert.match(badOwner.json.error.message, /owner/);
    assert.equal((await s.check({ address: PAYEE, name: 'x'.repeat(201) })).status, 400);
    assert.equal((await s.call('POST', '/api/shield/check', {})).status, 405);
    s.api.shield = null;
    assert.equal((await s.check({ address: PAYEE })).status, 501);
  } finally {
    await s.close();
  }
});

test('history that cannot be read: the check still answers, says so, and never claims the zero value check was done', async () => {
  const s = await shieldApp();
  try {
    s.addPoison();
    await s.check({ address: PAYEE, owner: OWNER }); // reads the registry once, so only the history is down below
    s.provider.failNext('getLogs', { times: 1000, message: 'fetch failed', code: 'NETWORK_ERROR' });
    const r = (await s.check({ address: POISON, owner: OWNER })).json;
    assert.equal(r.coverage.registry, true);
    assert.equal(r.coverage.history, false);
    assert.equal(r.coverage.allowlist, false);
    assert.equal(r.poison, null, 'nothing is invented');
    assert.ok(r.notes.some((n) => /history could not be read/.test(n)));
    assert.equal(r.verdict, 'block', 'but it is still a look-alike of the registered merchant');
  } finally {
    await s.close();
  }
});

test('history comes through the explorer first reader: far fewer RPC calls over a long chain, same verdict, and a fallback when the explorer is down', async () => {
  const plain = await shieldApp();
  let plainCalls;
  let plainVerdict;
  try {
    plain.addPoison();
    plain.provider.mine(4000);
    plain.provider.logRanges.length = 0;
    plainVerdict = (await plain.check({ address: POISON, owner: OWNER })).json;
    plainCalls = plain.provider.logRanges.length;
    assert.ok(plainCalls >= 8, `plain RPC: ${plainCalls} calls`);
    assert.ok(plain.provider.logRanges.every(([a, b]) => b - a + 1 <= 1000), 'never more than 1000 blocks per call');
    assert.equal(plainVerdict.sources.history, 'rpc');
  } finally {
    await plain.close();
  }
  for (const mode of ['ok', 'reset']) {
    const probe = await makeApp();
    const ex = fakeExplorer(probe.provider, { mode, lag: 3 });
    await probe.close();
    const s = await shieldApp({});
    const ex2 = fakeExplorer(s.provider, { mode, lag: 3 });
    s.shield.logReader = new LogReader({ rpc: s.rpc, explorerUrl: 'https://explorer.test', fetch: ex2.fetch, fillBlocks: 50, retry: { attempts: 2, sleep: async () => {} } });
    s.addPoison();
    s.provider.mine(4000);
    s.provider.logRanges.length = 0;
    try {
      const r = (await s.check({ address: POISON, owner: OWNER })).json;
      assert.equal(r.verdict, plainVerdict.verdict, mode);
      assert.deepEqual(r.flags, plainVerdict.flags, mode);
      assert.equal(r.poison.count, 1, mode);
      assert.ok(ex2.fetchCalls > 0, 'the explorer was asked first');
      if (mode === 'ok') {
        assert.equal(r.sources.history, 'explorer+rpc');
        assert.ok(s.provider.logRanges.length < plainCalls, `explorer first used ${s.provider.logRanges.length} RPC calls, plain used ${plainCalls}`);
      } else {
        assert.equal(r.sources.history, 'rpc', 'fell back to RPC');
        assert.equal(r.coverage.history, true);
      }
    } finally {
      await s.close();
    }
    void ex;
  }
});

test('the look-back window is honest: a zero value transfer older than the window is not seen, and the answer says how far it looked', async () => {
  const s = await shieldApp({ historyBlocks: 100 });
  try {
    s.addPoison();
    s.provider.mine(500); // the poison transfer is now 500 blocks old, the window is 100
    const r = (await s.check({ address: POISON, owner: OWNER })).json;
    assert.equal(r.poison, null);
    assert.equal(r.lookedBack.blocks, 101);
    assert.equal(r.lookedBack.fromBlock, s.provider.blockNumber - 100);
    assert.equal(r.coverage.history, true);
    assert.equal(r.verdict, 'block', 'still a look-alike');
    const wide = await shieldApp({ historyBlocks: 100_000 });
    try {
      wide.addPoison();
      wide.provider.mine(500);
      assert.equal((await wide.check({ address: POISON, owner: OWNER })).json.poison.count, 1);
    } finally {
      await wide.close();
    }
  } finally {
    await s.close();
  }
});

test('the approved list is replayed from events: an address removed from it is no longer allowlisted', async () => {
  const s = await shieldApp();
  try {
    const other = getAddress('0x5b6d0f3a9c1e84727d3a6f05e9b1c48d2a7f0e51');
    s.provider.emitDirect(s.provider.vault.address, s.provider.vault.setPayeeAllowed(OWNER, s.wallet.address, other, true));
    assert.equal((await s.check({ address: other, owner: OWNER })).json.verdict, 'safe');
    s.provider.emitDirect(s.provider.vault.address, s.provider.vault.setPayeeAllowed(OWNER, s.wallet.address, other, false));
    const after = (await s.check({ address: other, owner: OWNER })).json;
    assert.equal(after.verdict, 'caution');
    assert.deepEqual(after.flags, ['unknown']);
  } finally {
    await s.close();
  }
});

test('when the registry and the history are BOTH unreadable it says it cannot tell, instead of guessing', async () => {
  const s = await shieldApp();
  try {
    s.addPoison();
    s.provider.failNext('getLogs', { times: 1000, message: 'fetch failed', code: 'NETWORK_ERROR' });
    const r = (await s.check({ address: POISON, owner: OWNER })).json;
    assert.deepEqual(r.coverage, { registry: false, allowlist: false, history: false });
    assert.equal(r.verdict, 'caution');
    assert.equal(r.messageKey, 'no_context');
    assert.ok(r.notes.length >= 2);
  } finally {
    await s.close();
  }
});
