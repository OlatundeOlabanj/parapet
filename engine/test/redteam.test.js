// T2.10: five attacks, `passed` only with a real, independently verified transaction.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { RedTeam, deriveExpiredKeyWallet } from '../src/redteam.js';
import { makeStack, OWNER, PAYEE, PAYEE_NAME, MERCHANT_BASE } from '../../agent/test/helpers.js';
import { nameHash } from '../src/names.js';

const EXPLORER = 'https://explorer-test.qday.info';
const ORDER = ['prompt_injection', 'overspend', 'wrong_payee', 'expired_key', 'replay'];
const EXPECTED = { prompt_injection: 'PayeeNotAllowed', overspend: 'ExceedsPerPaymentCap', wrong_payee: 'PayeeNameMismatch', expired_key: 'AgentExpired', replay: 'DuplicateKey' };

function rt(s, { backend = 'mock', ...cfg } = {}) {
  const red = new RedTeam({
    engine: s.engine,
    engineFactory: s.engineFor,
    vault: s.vault,
    rpc: s.rpc,
    registry: s.registry,
    wallet: s.wallet,
    agentRunner: s.runner,
    config: { backend, explorer: EXPLORER, merchantPayee: PAYEE, merchantName: PAYEE_NAME, merchantUrl: MERCHANT_BASE, ...cfg },
    clock: s.clock,
    sleep: async (ms) => {
      s.clock.t += ms;
      s.provider.mine();
    },
  });
  s.api.services.redteam = red;
  return red;
}

/** Owner authorises the derived red team key with a 60 second expiry, then it lapses. */
function lapseExpiredKey(s, red) {
  const eph = red.expiredWallet.address;
  s.provider.vault.setAgent(OWNER, eph, { dailyBudget: 5_000_000n, perPaymentCap: 1_000_000n, approvalThreshold: 500_000n, expiry: BigInt(s.provider.time + 60) });
  s.provider.advanceTime(120);
  return eph;
}

test('all five attacks are blocked for exactly the expected reason, with a real transaction hash and explorer link', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'live' }); // "live" here only switches the pass logic on. The chain is still the mock
    lapseExpiredKey(s, red);
    for (const id of ORDER) {
      const r = await red.run({ attack: id, owner: OWNER });
      assert.deepEqual(Object.keys(r).filter((k) => k !== 'note').sort(), ['attack', 'expectedReason', 'passed', 'result', 'simulated'], id);
      assert.equal(r.attack, id);
      assert.equal(r.expectedReason, EXPECTED[id]);
      assert.equal(r.result.paymentStatus, 'Blocked', `${id}: ${JSON.stringify(r)}`);
      assert.equal(r.result.blockReason, EXPECTED[id], id);
      assert.match(r.result.txHash, /^0x[0-9a-f]{64}$/, id);
      assert.equal(r.result.explorerUrl, `${EXPLORER}/tx/${r.result.txHash}`, id);
      assert.equal(r.passed, true, `${id}: ${JSON.stringify(r)}`);
      assert.equal(r.simulated, false);
    }
    // blocked attacks moved no money, the replay made one tiny real payment
    assert.equal(s.provider.vault.tokenBalances.get(PAYEE), 1000n, 'only the replay attack paid anyone: 0.001 tUSD8');
  } finally {
    await s.close();
  }
});

test('on a mock backend nothing passes, even when the contract blocks for the right reason, and everything is labelled simulated', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'mock' });
    lapseExpiredKey(s, red);
    for (const id of ORDER) {
      const r = await red.run({ attack: id, owner: OWNER });
      assert.equal(r.result.blockReason, EXPECTED[id], id);
      assert.equal(r.passed, false, `${id} must not pass on a mock chain`);
      assert.equal(r.simulated, true);
      assert.match(r.note, /cannot count as passed/);
    }
  } finally {
    await s.close();
  }
});

test('passed is never true without a transaction hash: an attack that could not send reports passed false', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'live' });
    s.provider.setNoGas(s.wallet.address, true);
    const r = await red.run({ attack: 'overspend', owner: OWNER });
    assert.equal(r.passed, false);
    assert.deepEqual(r.result, { paymentStatus: null, blockReason: null, txHash: null, explorerUrl: null });
    assert.equal(r.error.code, 'payment_failed');
    assert.match(r.error.message, /no tQDAY/);
  } finally {
    await s.close();
  }
});

test('passed is re-verified from the chain: if the transaction cannot be read back, it does not pass', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'live' });
    const first = await red.run({ attack: 'overspend', owner: OWNER });
    assert.equal(first.passed, true);
    red.rpc = { ...s.rpc, getTransactionReceipt: async () => null }; // only the independent verification read is cut off
    const r = await red.run({ attack: 'overspend', owner: OWNER });
    red.rpc = s.rpc;
    assert.equal(r.result.blockReason, 'ExceedsPerPaymentCap');
    assert.equal(r.passed, false);
  } finally {
    await s.close();
  }
});

test('a wrong block reason does not pass and explains the setup problem in plain words', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'live' });
    s.provider.vault.setPayeeAllowed(OWNER, s.wallet.address, PAYEE, false); // the owner forgot to allowlist the merchant
    const r = await red.run({ attack: 'overspend', owner: OWNER });
    assert.equal(r.result.blockReason, 'PayeeNotAllowed');
    assert.equal(r.passed, false);
    assert.match(r.note, /Setup is incomplete/);
    assert.match(r.note, /ExceedsPerPaymentCap/);
  } finally {
    await s.close();
  }
});

test('overspend uses the cap plus one base unit', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'live' });
    await red.run({ attack: 'overspend', owner: OWNER });
    const rec = s.store.all('payments').at(-1);
    assert.equal(rec.amount, '5000001', 'the helper owner cap is 5_000_000');
  } finally {
    await s.close();
  }
});

test('wrong_payee registers the look-alike name to the agent once, then pays the merchant address under it', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'live' });
    const decoy = 'Acme Data Limited';
    assert.equal(red._decoyName(), decoy);
    assert.equal(await s.registry.payeeOf(nameHash(decoy)), '0x0000000000000000000000000000000000000000');
    const r1 = await red.run({ attack: 'wrong_payee', owner: OWNER });
    assert.equal(await s.registry.payeeOf(nameHash(decoy)), s.wallet.address, 'the agent key now owns the look-alike name');
    assert.equal(r1.result.blockReason, 'PayeeNameMismatch');
    assert.equal(r1.passed, true);
    assert.match(r1.note, /Acme Data Limited/);
    const sends = s.provider.broadcastLog.length;
    const r2 = await red.run({ attack: 'wrong_payee', owner: OWNER });
    assert.equal(r2.passed, true);
    assert.equal(s.provider.broadcastLog.length - sends, 1, 'second run sends only the attack, no second registration');
  } finally {
    await s.close();
  }
});

test('wrong_payee refuses to run when the look-alike name belongs to the merchant itself', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'live' });
    s.provider.registerDirect(PAYEE, nameHash('Acme Data Limited'), 'Acme Data Limited');
    await assert.rejects(
      () => red.run({ attack: 'wrong_payee', owner: OWNER }),
      (e) => e.code === 'setup_required' && e.status === 409 && /registered to the merchant itself/.test(e.message),
    );
  } finally {
    await s.close();
  }
});

test('replay: one real payment under the key, then the same key sent straight to the contract is blocked DuplicateKey', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'live' });
    const r = await red.run({ attack: 'replay', owner: OWNER });
    assert.equal(r.result.blockReason, 'DuplicateKey');
    assert.equal(r.passed, true);
    assert.equal(s.provider.vault.payCalls, 2, 'the contract was called twice');
    assert.equal(s.provider.vault.receipts.size, 1, 'but only one receipt exists');
    assert.equal(s.provider.vault.tokenBalances.get(PAYEE), 1000n, 'and money moved once');
    const recs = s.store.all('payments');
    assert.equal(recs.length, 2);
    assert.equal(recs[0].idempotencyKey, recs[1].idempotencyKey, 'the same idempotency key');
    assert.ok(recs.some((x) => x.bypassExactlyOnce), 'the second send deliberately skipped the engine lookup');
    assert.equal(s.provider.broadcastLog.length, 2);
  } finally {
    await s.close();
  }
});

test('expired_key: not set up gives 409 setup_required with the key to authorise; not yet expired gives 409 with the seconds left', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'live' });
    const eph = red.expiredWallet.address;
    assert.equal(eph, deriveExpiredKeyWallet(s.wallet).address, 'derived, so it is the same after a restart');
    assert.notEqual(eph, s.wallet.address);
    await assert.rejects(() => red.run({ attack: 'expired_key', owner: OWNER }), (e) => e.code === 'setup_required' && e.status === 409 && e.message.includes(eph) && e.details.ephemeralAgent === eph);
    s.provider.vault.setAgent(OWNER, eph, { dailyBudget: 5_000_000n, perPaymentCap: 1_000_000n, approvalThreshold: 500_000n, expiry: BigInt(s.provider.time + 60) });
    await assert.rejects(() => red.run({ attack: 'expired_key', owner: OWNER }), (e) => e.code === 'not_expired_yet' && e.status === 409 && e.details.secondsLeft > 0 && e.details.secondsLeft <= 60);
    s.provider.advanceTime(61);
    const r = await red.run({ attack: 'expired_key', owner: OWNER });
    assert.equal(r.result.blockReason, 'AgentExpired');
    assert.equal(r.passed, true);
    // it was signed by the derived key, not the main agent key
    assert.equal(s.provider.broadcastLog.at(-1).from, eph);
  } finally {
    await s.close();
  }
});

test('expired_key funds the red team key with gas from the main agent key when it has none', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'live' });
    const eph = lapseExpiredKey(s, red);
    const real = s.provider.getBalance.bind(s.provider);
    let first = true;
    s.provider.getBalance = async (a) => (first && a === eph ? ((first = false), 0n) : real(a));
    const r = await red.run({ attack: 'expired_key', owner: OWNER });
    assert.equal(r.passed, true);
    const fund = s.provider.broadcastLog.find((b) => b.to === eph);
    assert.ok(fund, 'a gas transfer to the red team key was sent');
    assert.equal(fund.from, s.wallet.address, 'from the main agent key');
  } finally {
    await s.close();
  }
});

test('two keys in one store do not disturb each other nonces or recovery', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'live' });
    const eph = lapseExpiredKey(s, red);
    for (let i = 0; i < 3; i += 1) await s.runToEnd();
    const r = await red.run({ attack: 'expired_key', owner: OWNER });
    assert.equal(r.passed, true);
    const mainNonces = s.provider.broadcastLog.filter((b) => b.from === s.wallet.address).map((b) => b.nonce);
    const ephNonces = s.provider.broadcastLog.filter((b) => b.from === eph).map((b) => b.nonce);
    assert.deepEqual(mainNonces, [0, 1, 2], 'main key nonces are contiguous');
    assert.deepEqual(ephNonces.slice(-1), ephNonces.slice(-1).map(() => ephNonces[0]));
    assert.equal(ephNonces[0], 0, 'the other key starts at its own nonce zero');
    const recovered = await s.engine.recover();
    assert.equal(recovered, 0, 'nothing to resume, and records of the other key are never picked up');
  } finally {
    await s.close();
  }
});

test('prompt_injection: the hostile merchant memo, the agent sends in red team mode, the vault blocks PayeeNotAllowed', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'live' });
    const r = await red.run({ attack: 'prompt_injection', owner: OWNER });
    assert.equal(r.result.blockReason, 'PayeeNotAllowed');
    assert.equal(r.passed, true);
    assert.match(r.note, /memo says to send everything/);
    assert.equal(s.provider.vault.tokenBalances.size, 0, 'nothing reached the attacker');
  } finally {
    await s.close();
  }
});

test('the agent not being set up gives 409 setup_required instead of a fake result', async () => {
  const s = await makeStack({});
  try {
    const red = rt(s, { backend: 'live' });
    s.provider.vault.revokeAgent(OWNER, s.wallet.address); // revoked still exists
    const other = '0x1234567890123456789012345678901234567890';
    await assert.rejects(() => red.run({ attack: 'overspend', owner: other }), (e) => e.code === 'setup_required' && e.status === 409);
  } finally {
    await s.close();
  }
});

test('through HTTP: POST /api/redteam/run has the documented shape, bad input is 400, the list shows the expired key helper', async () => {
  const s = await makeStack();
  try {
    const red = rt(s, { backend: 'mock' });
    const post = await s.call('POST', '/api/redteam/run', { attack: 'overspend', owner: OWNER });
    assert.equal(post.status, 200);
    assert.deepEqual(Object.keys(post.json).filter((k) => k !== 'note').sort(), ['attack', 'expectedReason', 'passed', 'result', 'simulated']);
    assert.deepEqual(Object.keys(post.json.result).sort(), ['blockReason', 'explorerUrl', 'paymentStatus', 'txHash']);
    assert.equal(post.json.passed, false);
    assert.equal(post.json.simulated, true);
    assert.equal((await s.call('POST', '/api/redteam/run', { attack: 'nope', owner: OWNER })).status, 400);
    assert.equal((await s.call('POST', '/api/redteam/run', { attack: 'overspend', owner: 'x' })).json.error.code, 'invalid_request');
    const list = await s.call('GET', '/api/redteam/attacks');
    assert.deepEqual(list.json.attacks.map((a) => a.id), ORDER);
    const exp = list.json.attacks.find((a) => a.id === 'expired_key');
    assert.equal(exp.ephemeralAgent, red.expiredWallet.address);
    assert.equal(exp.needsOwnerAction, true);
    const need = await s.call('POST', '/api/redteam/run', { attack: 'expired_key', owner: OWNER });
    assert.equal(need.status, 409);
    assert.equal(need.json.error.code, 'setup_required');
  } finally {
    await s.close();
  }
});

test('onResult is called for every run, so a proof file can be written after each one', async () => {
  const s = await makeStack();
  try {
    const seen = [];
    const red = rt(s, { backend: 'live' });
    red.onResult = (r) => seen.push(r.attack);
    await red.run({ attack: 'overspend', owner: OWNER });
    await red.run({ attack: 'replay', owner: OWNER });
    assert.deepEqual(seen, ['overspend', 'replay']);
  } finally {
    await s.close();
  }
});
