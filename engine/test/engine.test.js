import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Wallet } from 'ethers';
import { Store } from '../src/store.js';
import { MockProvider } from '../src/mock/mock-provider.js';
import { makeChain, makeEngine, payInput, hang, OWNER, PAYEE } from './helpers.js';

const bigFee = (a) => BigInt(a.maxFeePerGas);

test('happy path walks the state machine and reads the result from the vault', async () => {
  const { provider, wallet } = makeChain();
  const { engine, store } = makeEngine({ provider, wallet });
  const input = payInput();
  const snap = await engine.submit(input);
  assert.equal(snap.state, 'created');
  assert.match(snap.receiptId, /^0x[0-9a-f]{64}$/);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(v.blockReason, 'None');
  assert.equal(v.attempts.length, 1);
  assert.equal(v.attempts[0].state, 'mined');
  assert.deepEqual(v.simulatedFailures, []);
  const states = store.get('payments', input.idempotencyKey).transitions.map((t) => t.state);
  assert.deepEqual(states, ['created', 'signed', 'broadcast', 'pending', 'mined', 'confirmed']);
  assert.equal(provider.vault.payCalls, 1);
  assert.equal(provider.vault.tokenBalances.get(PAYEE), 250000n);
  assert.equal(provider.vault.balanceOf(OWNER), 100_000_000n - 250000n);
});

test('public view has the documented field names', async () => {
  const { provider, wallet } = makeChain();
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.deepEqual(
    Object.keys(v).sort(),
    ['attempts', 'blockReason', 'finality', 'idempotencyKey', 'paymentStatus', 'receiptId', 'simulatedFailures', 'state'],
  );
  assert.deepEqual(Object.keys(v.attempts[0]).sort(), ['maxFeePerGas', 'nonce', 'state', 'txHash']);
  assert.equal(typeof v.attempts[0].maxFeePerGas, 'string');
});

test('a blocked payment is a mined transaction but not a payment, and a corrected retry with the same key works', async () => {
  const { provider, wallet } = makeChain();
  provider.vault.setPayeeAllowed(OWNER, wallet.address, PAYEE, false);
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(v.paymentStatus, 'Blocked');
  assert.equal(v.blockReason, 'PayeeNotAllowed');
  assert.equal(v.attempts[0].state, 'mined');
  assert.equal(provider.vault.receipts.size, 0, 'a blocked payment stores no receipt');
  assert.equal(provider.vault.tokenBalances.size, 0, 'no money moved');
  // owner fixes the allowlist, agent retries the same key with a corrected amount
  provider.vault.setPayeeAllowed(OWNER, wallet.address, PAYEE, true);
  await engine.submit({ ...input, amount: '250001' });
  const v2 = await engine.waitFor(input.idempotencyKey);
  assert.equal(v2.paymentStatus, 'Executed');
  assert.equal(v2.attempts.length, 1, 'the retry is a new generation with its own attempts');
});

test('an amount above the approval threshold is queued as Pending and moves nothing', async () => {
  const { provider, wallet } = makeChain();
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput({ amount: '2000000' }); // threshold is 1_000_000
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(v.paymentStatus, 'Pending');
  assert.equal(provider.vault.tokenBalances.size, 0);
  assert.equal(provider.vault.balanceOf(OWNER), 100_000_000n);
});

test('a stuck transaction is replaced at the same nonce with fees at least 12 percent higher', async () => {
  const { provider, wallet } = makeChain();
  provider.censorNext(1); // the first transaction is accepted into the pool but never mined
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(v.attempts.length, 2);
  const [first, second] = v.attempts;
  assert.equal(first.nonce, second.nonce, 'same nonce');
  assert.notEqual(first.txHash, second.txHash);
  assert.equal(first.state, 'replaced');
  assert.equal(second.state, 'mined');
  assert.ok(bigFee(second) * 100n >= bigFee(first) * 112n, `${second.maxFeePerGas} is not 12 percent above ${first.maxFeePerGas}`);
  assert.ok(provider.replacedHashes.has(first.txHash), 'the node dropped the old transaction');
  assert.equal(provider.vault.payCalls, 1, 'one payment, even though two transactions were sent');
  const states = new Set(v.attempts.map((a) => a.state));
  assert.ok(states.has('replaced') && states.has('mined'));
});

test('a gas spike strands the first fee and the replacement follows the market, still at least 12 percent higher', async () => {
  const { provider, wallet } = makeChain();
  const orig = provider.broadcastTransaction.bind(provider);
  let first = true;
  provider.broadcastTransaction = async (raw) => {
    const r = await orig(raw);
    if (first) {
      first = false;
      provider.setBaseFee(5_000_000_000n); // base fee jumps above the first max fee
    }
    return r;
  };
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(v.attempts.length, 2);
  assert.ok(bigFee(v.attempts[1]) >= 5_000_000_000n);
  assert.ok(bigFee(v.attempts[1]) * 100n >= bigFee(v.attempts[0]) * 112n);
});

test('legacy gas price chains are supported and replaced at least 12 percent higher', async () => {
  const { provider, wallet } = makeChain({ legacyFees: true });
  provider.censorNext(1);
  const { engine, store } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  const rec = store.get('payments', input.idempotencyKey);
  assert.equal(rec.attempts[0].type, 0);
  assert.ok(bigFee(v.attempts[1]) * 100n >= bigFee(v.attempts[0]) * 112n);
});

test('keeps raising the fee up to the limit, then fails with a clear error and sends nothing more', async () => {
  const { provider, wallet } = makeChain();
  provider.censorAll = true;
  const { engine } = makeEngine({ provider, wallet, options: { maxReplacements: 2 } });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'failed');
  assert.match(v.error, /stuck/);
  assert.equal(v.attempts.length, 3, 'the first send plus two replacements');
  const fees = v.attempts.map(bigFee);
  assert.ok(fees[1] * 100n >= fees[0] * 112n && fees[2] * 100n >= fees[1] * 112n);
  assert.equal(provider.vault.payCalls, 0);
});

test('two payments never share a nonce, even when twelve are submitted at once', async () => {
  const { provider, wallet } = makeChain();
  const { engine, store } = makeEngine({ provider, wallet });
  const inputs = Array.from({ length: 12 }, () => payInput());
  await Promise.all(inputs.map((i) => engine.submit(i)));
  await engine.idle();
  const nonces = [];
  for (const i of inputs) {
    const v = engine.get(i.idempotencyKey);
    assert.equal(v.state, 'confirmed', JSON.stringify(v));
    assert.equal(v.paymentStatus, 'Executed');
    assert.equal(v.attempts.length, 1);
    nonces.push(v.attempts[0].nonce);
  }
  assert.equal(new Set(nonces).size, 12, 'all nonces distinct');
  assert.deepEqual([...nonces].sort((a, b) => a - b), Array.from({ length: 12 }, (_, i) => i), 'and contiguous from zero');
  const sent = provider.broadcastLog.map((b) => b.nonce);
  assert.equal(new Set(sent).size, sent.length, 'the node never saw two transactions with one nonce');
  assert.equal(provider.vault.payCalls, 12);
  assert.equal(store.all('payments').length, 12);
});

test('payments stuck behind one another are each replaced at their own nonce, never colliding', async () => {
  const { provider, wallet } = makeChain();
  provider.censorNext(3);
  const { engine } = makeEngine({ provider, wallet });
  const inputs = Array.from({ length: 3 }, () => payInput());
  await Promise.all(inputs.map((i) => engine.submit(i)));
  await engine.idle();
  const used = new Map();
  for (const i of inputs) {
    const v = engine.get(i.idempotencyKey);
    assert.equal(v.paymentStatus, 'Executed');
    const nonce = v.attempts[0].nonce;
    assert.ok(!used.has(nonce), 'two payments share a nonce');
    used.set(nonce, i.idempotencyKey);
    assert.ok(v.attempts.every((a) => a.nonce === nonce), 'replacements keep the nonce');
  }
});

test('a payment that is rejected for gas gives its nonce back, so the next payment leaves no gap', async () => {
  const { provider, wallet } = makeChain();
  provider.setNoGas(wallet.address, true);
  const { engine } = makeEngine({ provider, wallet });
  const a = payInput();
  await engine.submit(a);
  const va = await engine.waitFor(a.idempotencyKey);
  assert.equal(va.state, 'failed');
  assert.match(va.error, /no tQDAY/);
  assert.equal(provider.vault.payCalls, 0);
  provider.setNoGas(wallet.address, false);
  const b = payInput();
  await engine.submit(b);
  const vb = await engine.waitFor(b.idempotencyKey);
  assert.equal(vb.paymentStatus, 'Executed');
  assert.equal(vb.attempts[0].nonce, va.attempts[0].nonce, 'the freed nonce was reused');
  assert.equal(vb.attempts[0].nonce, 0);
});

test('a key that is not an agent for this owner fails before sending anything', async () => {
  const { provider } = makeChain();
  const stranger = Wallet.createRandom();
  const { engine } = makeEngine({ provider, wallet: stranger });
  const input = payInput();
  await engine.submit(input);
  const v = await engine.waitFor(input.idempotencyKey);
  assert.equal(v.state, 'failed');
  assert.match(v.error, /not set up as an agent/);
  assert.equal(provider.broadcastLog.length, 0);
});

test('restart: a payment broadcast before the crash is recovered from the store and paid once', async () => {
  const { provider, wallet } = makeChain();
  provider.censorNext(1); // stays in the pool so the crash happens while it is pending
  const file = new Store();
  const first = makeEngine({ provider, wallet, store: file, sleep: hang });
  const input = payInput();
  await first.engine.submit(input);
  await new Promise((r) => setImmediate(r)); // let the first engine run until its sleep hangs (the process "dies")
  const before = first.store.get('payments', input.idempotencyKey);
  assert.ok(['broadcast', 'pending'].includes(before.state), `state before crash: ${before.state}`);
  assert.equal(before.attempts.length, 1);
  const crashedHash = before.attempts[0].txHash;
  // new process: fresh store object loaded from what was persisted, fresh engine
  const reborn = Store.fromSnapshot(file.snapshot());
  const second = makeEngine({ provider, wallet, store: reborn });
  const n = await second.engine.recover();
  assert.equal(n, 1);
  await second.engine.idle();
  const v = second.engine.get(input.idempotencyKey);
  assert.equal(v.state, 'confirmed');
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(v.attempts[0].txHash, crashedHash, 'the recovered attempt is the one sent before the crash');
  assert.equal(provider.vault.payCalls, 1);
  // The censored transaction was still stuck after the restart, so it was replaced: same nonce both times.
  const nonces = provider.broadcastLog.map((b) => b.nonce);
  assert.deepEqual([...new Set(nonces)], [0], 'every broadcast, before and after the restart, used nonce 0');
  assert.deepEqual(v.attempts.map((a) => a.state), ['replaced', 'mined']);
});

test('restart: a crash between signing and broadcasting rebroadcasts the same signed bytes, never a new transaction', async () => {
  const { provider, wallet } = makeChain();
  const file = new Store();
  const first = makeEngine({ provider, wallet, store: file });
  first.rpc.broadcast = hang; // the process dies inside the send
  const input = payInput();
  await first.engine.submit(input);
  await new Promise((r) => setImmediate(r));
  await new Promise((r) => setImmediate(r));
  const before = first.store.get('payments', input.idempotencyKey);
  assert.equal(before.state, 'signed', 'signed and stored before any broadcast');
  assert.equal(provider.broadcastLog.length, 0, 'nothing reached the node');
  const signedHash = before.attempts[0].txHash;
  const second = makeEngine({ provider, wallet, store: Store.fromSnapshot(file.snapshot()) });
  await second.engine.recover();
  await second.engine.idle();
  const v = second.engine.get(input.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
  assert.equal(v.attempts.length, 1);
  assert.equal(v.attempts[0].txHash, signedHash, 'same bytes, same hash');
  assert.equal(provider.broadcastLog.length, 1);
  assert.equal(provider.vault.payCalls, 1);
});

test('restart with a file backed store survives a real round trip through disk', async () => {
  const { mkdtempSync, statSync } = await import('node:fs');
  const { tmpdir } = await import('node:os');
  const { join } = await import('node:path');
  const dir = mkdtempSync(join(tmpdir(), 'parapet-'));
  const file = join(dir, 'state.json');
  const { provider, wallet } = makeChain();
  provider.censorNext(1);
  const a = makeEngine({ provider, wallet, store: new Store({ file }), sleep: hang });
  const input = payInput();
  await a.engine.submit(input);
  await new Promise((r) => setImmediate(r));
  assert.equal(statSync(file).mode & 0o777, 0o600, 'state file is private');
  const b = makeEngine({ provider, wallet, store: new Store({ file }) });
  assert.equal(await b.engine.recover(), 1);
  await b.engine.idle();
  assert.equal(b.engine.get(input.idempotencyKey).paymentStatus, 'Executed');
  assert.equal(provider.vault.payCalls, 1);
});

test('the same key and the same payment submitted twice returns the same record and sends once', async () => {
  const { provider, wallet } = makeChain();
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  const a = await engine.submit(input);
  const b = await engine.submit(input);
  assert.equal(a.receiptId, b.receiptId);
  await engine.idle();
  const c = await engine.submit(input);
  assert.equal(c.state, 'confirmed');
  assert.equal(provider.vault.payCalls, 1);
  assert.equal(provider.broadcastLog.length, 1);
});

test('the same key with a different payment is refused while the first is live or paid', async () => {
  const { provider, wallet } = makeChain();
  const { engine } = makeEngine({ provider, wallet });
  const input = payInput();
  await engine.submit(input);
  await engine.idle();
  await assert.rejects(() => engine.submit({ ...input, amount: '999' }), (e) => e.code === 'idempotency_conflict' && e.status === 409);
});

test('input validation gives plain errors', async () => {
  const { provider, wallet } = makeChain();
  const { engine } = makeEngine({ provider, wallet });
  const bad = (over, re) =>
    assert.rejects(() => engine.submit({ ...payInput(), ...over }), (e) => e.code === 'invalid_request' && re.test(e.message));
  await bad({ owner: 'nope' }, /owner/);
  await bad({ payee: '0x12' }, /payee/);
  await bad({ amount: 250000 }, /amount/);
  await bad({ amount: '-5' }, /amount/);
  await bad({ payeeName: '' }, /payeeName/);
  await bad({ invoiceId: '0x12' }, /invoiceId/);
  await bad({ idempotencyKey: 'abc' }, /idempotencyKey/);
  await bad({ amount: (2n ** 128n).toString() }, /uint128/);
});

test('without an idempotency key the engine derives one and returns it', async () => {
  const { provider, wallet } = makeChain();
  const { engine } = makeEngine({ provider, wallet });
  const { idempotencyKey, ...rest } = payInput();
  const snap = await engine.submit(rest);
  assert.match(snap.idempotencyKey, /^0x[0-9a-f]{64}$/);
  const v = await engine.waitFor(snap.idempotencyKey);
  assert.equal(v.paymentStatus, 'Executed');
});

test('the mock node rejects a replacement that is less than 10 percent higher (so the 12 percent rule is meaningful)', async () => {
  const provider = new MockProvider();
  const w = Wallet.createRandom();
  const mk = (fee) =>
    w.signTransaction({ type: 2, chainId: provider.chainId, nonce: 0, to: PAYEE, value: 0n, gasLimit: 21000n, maxFeePerGas: fee, maxPriorityFeePerGas: fee });
  await provider.broadcastTransaction(await mk(1_000_000_000n));
  const low = await mk(1_050_000_000n);
  await assert.rejects(() => provider.broadcastTransaction(low), /underpriced/);
  const ok = await mk(1_120_000_000n);
  await provider.broadcastTransaction(ok);
  assert.equal(provider.poolSize(), 1);
});
