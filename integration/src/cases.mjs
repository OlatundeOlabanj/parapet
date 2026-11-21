// The cases. Each one drives the real engine (over its real HTTP API) and the real merchant against
// the real contracts, then checks the result on the chain itself, not only in what the engine says.
// Same cases in both modes. Every amount is a multiple of w.unit (local 0.05 tUSD8, live 0.002 tUSD8).
// `units` declares what a case may send: `submitted` counts every payment request in units (blocked ones
// too), `spend` is what is expected to leave the vault, `freshAgent` marks cases that burn a throwaway key.
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Contract, Interface, keccak256 as keccak } from 'ethers';
import { buildEngine, newActor, sleep } from './world.mjs';
import { idempotencyKeyFor } from '../../engine/src/keys.js';
import { nameHash } from '../../engine/src/names.js';
import { VAULT_ABI, REGISTRY_ABI } from '../../engine/src/abi.js';
import { Store } from '../../engine/src/store.js';

// Written from docs/INTERFACES.md section 3.2, deliberately not imported from the engine.
const REASONS = ['None', 'AgentRevoked', 'AgentExpired', 'AmountZero', 'DuplicateKey', 'PayeeNotAllowed', 'PayeeNotRegistered', 'PayeeNameMismatch', 'ExceedsPerPaymentCap', 'ExceedsDailyBudget', 'InsufficientBalance'];
const STATUS = ['None', 'Executed', 'Pending', 'Rejected'];

let n = 0;
const key = (label) => idempotencyKeyFor(`itest-${label}-${Date.now()}-${(n += 1)}`, 'step-1');
const inv = () => `0x${(n += 1).toString(16).padStart(64, '0')}`;
const u = (w, k) => String(BigInt(k) * w.unit); // k units as a base unit string
const hash = (text) => keccak(new TextEncoder().encode(text));

const payBody = (w, over = {}) => ({
  owner: w.owner.address,
  payee: w.payee.address,
  amount: u(w, 5),
  payeeName: w.merchantName,
  invoiceId: inv(),
  reason: 'integration test payment',
  idempotencyKey: key('pay'),
  ...over,
});

async function merchantInvoice(w, resource = 'market-brief') {
  const res = await fetch(`${w.merchantUrl}/api/data/${resource}`);
  assert.equal(res.status, 402, 'merchant should answer 402 without a receipt');
  return (await res.json()).invoice;
}
const fromInvoice = (w, i, k = key('inv')) => ({
  owner: w.owner.address, payee: i.payee, amount: i.amount, payeeName: i.payeeName, invoiceId: i.invoiceId, reason: i.memo, idempotencyKey: k,
});
const redeem = (w, receiptId, resource = 'market-brief') => fetch(`${w.merchantUrl}/api/data/${resource}`, { headers: { 'X-Payment-Receipt': receiptId } });

async function chainBlocked(w, a, view, expected) {
  const evs = await w.events('PaymentBlocked', w.owner.address, a.agent, view.idempotencyKey);
  assert.equal(evs.length, 1, `expected exactly one PaymentBlocked event on chain, found ${evs.length}`);
  assert.equal(REASONS[Number(evs[0].args.reason)], expected, 'reason on chain');
  assert.equal(STATUS[Number((await w.vaultRead.getReceipt(view.receiptId)).status)], 'None', 'a block stores no receipt');
}
function expectBlocked(view, reason) {
  assert.equal(view.state, 'confirmed', `engine state ${view.state} ${view.error ? JSON.stringify(view.error) : ''}`);
  assert.equal(view.paymentStatus, 'Blocked');
  assert.equal(view.blockReason, reason);
}
/** Poll the chain (not the engine) until the receipt has this status. */
async function waitChainStatus(w, receiptId, wanted, timeoutMs) {
  const t0 = Date.now();
  for (;;) {
    const s = STATUS[Number((await w.vaultRead.getReceipt(receiptId)).status)];
    if (s === wanted) return;
    if (Date.now() - t0 > timeoutMs) throw new Error(`receipt ${receiptId} is still ${s} on chain after ${timeoutMs} ms, wanted ${wanted}`);
    await sleep(w.live ? 2000 : 200);
  }
}

export const CASES = [
  {
    id: 'C00', title: 'engine ABI and name hash match the deployed contracts', owner: 'Account 2', units: {},
    async run(w) {
      const check = (engineAbi, realAbi, label) => {
        const e = new Interface(engineAbi);
        const r = new Interface(realAbi);
        const missing = [];
        for (const f of e.fragments) {
          if (f.type === 'function' && !r.getFunction(f.format('sighash'))) missing.push(`function ${f.format('sighash')}`);
          if (f.type === 'event' && !r.getEvent(f.format('sighash'))) missing.push(`event ${f.format('sighash')}`);
          if (f.type === 'error' && !r.getError(f.format('sighash'))) missing.push(`error ${f.format('sighash')}`);
        }
        assert.deepEqual(missing, [], `${label}: engine knows entries the deployed contract does not have`);
        return e.fragments.length;
      };
      const nv = check(VAULT_ABI, w.A.vault, 'vault');
      const nr = check(REGISTRY_ABI, w.A.registry, 'registry');
      // Independent name hash: keccak256 of the utf8 bytes of the normalised (here: lower case) name.
      const independent = hash(w.merchantName.toLowerCase());
      assert.equal(nameHash(w.merchantName), independent, `engine nameHash vs independent keccak256("${w.merchantName.toLowerCase()}")`);
      const registryRead = new Contract(w.dep.registry, w.A.registry, w.provider);
      assert.equal(await registryRead.payeeOf(independent), w.payee.address, 'registry maps the hash to the merchant');
      return `${nv} vault and ${nr} registry ABI entries all present on chain; name hash agrees with the registry`;
    },
  },
  {
    id: 'C01', title: 'normal payment: 402, pay, receipt, data', owner: 'Account 2 or 3', units: { submitted: 5, spend: 5 },
    async run(w) {
      const a = await newActor(w);
      const i = await merchantInvoice(w);
      assert.equal(i.payee, w.payee.address);
      const before = { payee: await w.tokenBalance(w.payee.address), vault: await w.vaultBalance() };
      const view = await a.pay(fromInvoice(w, i));
      assert.equal(view.state, 'confirmed');
      assert.equal(view.paymentStatus, 'Executed');
      assert.equal(view.finality, 'final');
      // legacy (type 0) transaction, as decided for QDay
      const tx = await w.provider.getTransaction(view.attempts[0].txHash);
      assert.equal(tx.type, 0, `transaction type ${tx.type}, expected 0 (legacy)`);
      // chain truth
      assert.equal((await w.tokenBalance(w.payee.address)) - before.payee, BigInt(i.amount), 'payee received the invoice amount');
      assert.equal(before.vault - (await w.vaultBalance()), BigInt(i.amount), 'vault debited the same amount');
      const ex = await w.events('PaymentExecuted', view.receiptId);
      assert.equal(ex.length, 1, 'one PaymentExecuted event');
      const rc = await w.vaultRead.getReceipt(view.receiptId);
      assert.equal(STATUS[Number(rc.status)], 'Executed');
      assert.equal(rc.payee, w.payee.address);
      const data = await redeem(w, view.receiptId);
      assert.equal(data.status, 200, `merchant answered ${data.status}`);
      return `paid ${i.amount}, type 0 tx, finality ${view.finality}, merchant released the data`;
    },
  },
  {
    id: 'C02', title: 'over budget, over cap', owner: 'Account 1 or 2', units: { submitted: 26, spend: 10, freshAgent: true },
    async run(w) {
      // exact budget, so a key of its own (the shared agent may already have spent something today)
      const a = await newActor(w, { fresh: true, maxPayments: 3, rules: { dailyBudget: 12n * w.unit, perPaymentCap: 10n * w.unit, approvalThreshold: 10n * w.unit } });
      const v1 = await a.pay(payBody(w, { amount: u(w, 10) }));
      assert.equal(v1.paymentStatus, 'Executed');
      const payeeBal = await w.tokenBalance(w.payee.address);
      const v2 = await a.pay(payBody(w, { amount: u(w, 4) }));
      expectBlocked(v2, 'ExceedsDailyBudget');
      await chainBlocked(w, a, v2, 'ExceedsDailyBudget');
      const v3 = await a.pay(payBody(w, { amount: u(w, 12) }));
      expectBlocked(v3, 'ExceedsPerPaymentCap');
      await chainBlocked(w, a, v3, 'ExceedsPerPaymentCap');
      assert.equal(await w.tokenBalance(w.payee.address), payeeBal, 'no tokens moved by the blocked payments');
      assert.equal(BigInt(await w.vaultRead.spentToday(w.owner.address, a.agent)), 10n * w.unit, 'only the executed payment counts against the budget');
      return 'ExceedsDailyBudget and ExceedsPerPaymentCap blocked, events on chain, nothing moved';
    },
  },
  {
    id: 'C03', title: 'wrong payee: not allowed, and allowed but wrong address for the name', owner: 'Account 1 or 2', units: { submitted: 10, spend: 0 },
    async run(w) {
      const a = await newActor(w);
      const before = await w.tokenBalance(w.attacker.address);
      // a) address the owner never approved
      const v1 = await a.pay(payBody(w, { payee: w.attacker.address }));
      expectBlocked(v1, 'PayeeNotAllowed');
      await chainBlocked(w, a, v1, 'PayeeNotAllowed');
      // b) owner approved the address, but the registry says the name belongs to someone else
      await (await w.vaultOwner.setPayeeAllowed(a.agent, w.attacker.address, true)).wait();
      w.allowed?.push({ agent: a.agent, payee: w.attacker.address });
      const v2 = await a.pay(payBody(w, { payee: w.attacker.address }));
      expectBlocked(v2, 'PayeeNameMismatch');
      await chainBlocked(w, a, v2, 'PayeeNameMismatch');
      assert.equal(await w.tokenBalance(w.attacker.address), before, 'attacker received nothing');
      // the engine warns before sending
      const chk = await a.call('GET', `/api/payee/check?name=${encodeURIComponent(w.merchantName)}&address=${w.attacker.address}`);
      assert.equal(chk.status, 200);
      assert.equal(chk.json.onChainStatus, 'Mismatch');
      assert.notEqual(chk.json.verdict, 'match');
      return 'PayeeNotAllowed, then PayeeNameMismatch after the owner allowed the address; payee check says Mismatch';
    },
  },
  {
    id: 'C04', title: 'lookalike payee name is blocked and flagged', owner: 'Account 1 or 2', units: { submitted: 10, spend: 0 },
    async run(w) {
      const a = await newActor(w);
      const cyrillic = w.merchantName.replace('Data', 'D\u0430ta'); // the second "a" of Data is U+0430
      const limited = w.merchantName.replace(/ Ltd$/, ' Limited');
      assert.notEqual(cyrillic, w.merchantName);
      assert.notEqual(limited, w.merchantName);
      assert.notEqual(nameHash(cyrillic), nameHash(w.merchantName), 'the engine must not fold a Cyrillic letter into a Latin one');
      const notes = [];
      for (const name of [cyrillic, limited]) {
        const v = await a.pay(payBody(w, { payeeName: name }));
        expectBlocked(v, 'PayeeNotRegistered');
        await chainBlocked(w, a, v, 'PayeeNotRegistered');
        const chk = await a.call('GET', `/api/payee/check?name=${encodeURIComponent(name)}&address=${w.payee.address}`);
        assert.equal(chk.status, 200);
        assert.equal(chk.json.verdict, 'close', `payee check verdict for "${name}": ${JSON.stringify(chk.json)}`);
        assert.equal(chk.json.registered.displayName, w.merchantName);
        notes.push(`${name === cyrillic ? 'Cyrillic a' : 'Limited'}: blocked + "close"`);
      }
      return notes.join('; ');
    },
  },
  {
    id: 'C05', title: 'expired agent key is blocked', owner: 'Account 1', units: { submitted: 2, spend: 0, freshAgent: true },
    async run(w) {
      // Local: a 40 s expiry and a clock jump. Live: a real 60 s expiry and a real wait.
      const a = await newActor(w, { fresh: true, maxPayments: 2, rules: { expiry: (now) => now + (w.live ? 60 : 40) } });
      const expiry = Number(a.rules.expiry);
      let note = '';
      if (!w.live) {
        const ok = await a.pay(payBody(w, { amount: u(w, 2) }));
        assert.equal(ok.paymentStatus, 'Executed', 'works before expiry');
        note = 'paid before expiry, ';
      }
      await w.pastTimestamp(expiry);
      const before = await w.tokenBalance(w.payee.address);
      const v = await a.pay(payBody(w, { amount: u(w, 2) }));
      expectBlocked(v, 'AgentExpired');
      await chainBlocked(w, a, v, 'AgentExpired');
      assert.equal(await w.tokenBalance(w.payee.address), before);
      return `${note}AgentExpired after the chain clock passed ${expiry} (${w.live ? 'real wait' : 'clock jump'}), nothing moved`;
    },
  },
  {
    id: 'C06', title: 'revoked agent key is blocked', owner: 'Account 1', units: { submitted: 4, spend: 2, freshAgent: true },
    async run(w) {
      // Revoking is permanent, so this always burns a throwaway key and never the shared agent key.
      const a = await newActor(w, { fresh: true, maxPayments: 2 });
      const ok = await a.pay(payBody(w, { amount: u(w, 2) }));
      assert.equal(ok.paymentStatus, 'Executed');
      await (await w.vaultOwner.revokeAgent(a.agent)).wait();
      const before = await w.tokenBalance(w.payee.address);
      const v = await a.pay(payBody(w, { amount: u(w, 2) }));
      expectBlocked(v, 'AgentRevoked');
      await chainBlocked(w, a, v, 'AgentRevoked');
      assert.equal(await w.tokenBalance(w.payee.address), before);
      // the owner cannot bring the same key back
      await assert.rejects(() => w.vaultOwner.setAgent.staticCall(a.agent, a.rules), /AgentAlreadyRevoked|revert/i, 'revoke is permanent');
      return 'AgentRevoked after the owner revoked, setAgent on the same key still reverts';
    },
  },
  {
    id: 'C07', title: 'replay: engine, contract and merchant all refuse a second payment', owner: 'Account 1 or 2', units: { submitted: 21, spend: 5 },
    async run(w) {
      const a = await newActor(w);
      const i = await merchantInvoice(w);
      const k = key('replay');
      const body = fromInvoice(w, i, k);
      const v1 = await a.pay(body);
      assert.equal(v1.paymentStatus, 'Executed');
      const nonce1 = await a.agentNonce();
      const bal1 = await w.tokenBalance(w.payee.address);
      // a) the engine: same key, same body
      const again = await a.call('POST', '/api/payments', body);
      assert.equal(again.status, 202);
      assert.equal(again.json.receiptId, v1.receiptId);
      await sleep(w.live ? 6000 : 1500);
      assert.equal(await a.agentNonce(), nonce1, 'the engine sent no second transaction');
      // a2) same key, different amount
      const conflict = await a.call('POST', '/api/payments', { ...body, amount: String(BigInt(body.amount) + w.unit) });
      assert.equal(conflict.status, 409, `different body on a used key: ${conflict.status}`);
      assert.equal(conflict.json.error.code, 'idempotency_conflict');
      // b) the contract: bypass the engine and send the same key straight from the agent key
      w.guard(i.amount);
      const vaultAsAgent = new Contract(w.dep.vault, w.A.vault, a.wallet);
      const req = [w.owner.address, i.payee, BigInt(i.amount), nameHash(w.merchantName), i.invoiceId, hash('x'), k];
      const sim = await vaultAsAgent.pay.staticCall(req);
      assert.equal(STATUS[Number(sim[1])], 'None');
      assert.equal(REASONS[Number(sim[2])], 'DuplicateKey', 'the contract is the last guard');
      const sent = await vaultAsAgent.pay(req);
      w.noteTx(sent.hash, { label: 'direct replay' });
      await sent.wait();
      const dup = await w.events('PaymentBlocked', w.owner.address, a.agent, k);
      assert.equal(dup.length, 1);
      assert.equal(REASONS[Number(dup[0].args.reason)], 'DuplicateKey');
      assert.equal(await w.tokenBalance(w.payee.address), bal1, 'paid once only');
      // c) the merchant: first redemption works, the second is refused
      const r1 = await redeem(w, v1.receiptId);
      assert.equal(r1.status, 200);
      const r2 = await redeem(w, v1.receiptId);
      assert.equal(r2.status, 409);
      assert.equal((await r2.json()).error.code, 'already_redeemed');
      return 'engine sent no second tx, 409 on a changed body, contract said DuplicateKey, merchant said already_redeemed';
    },
  },
  {
    id: 'C08', title: 'approval over threshold: pending, owner approves, merchant releases', owner: 'Account 1 or 2', units: { submitted: 5, spend: 5 },
    async run(w) {
      const a = await newActor(w, { rules: { approvalThreshold: 2n * w.unit } });
      const i = await merchantInvoice(w);
      const bal0 = await w.tokenBalance(w.payee.address);
      const v = await a.pay(fromInvoice(w, i));
      assert.equal(v.state, 'confirmed');
      assert.equal(v.paymentStatus, 'Pending', `engine says ${v.paymentStatus}`);
      assert.equal(STATUS[Number((await w.vaultRead.getReceipt(v.receiptId)).status)], 'Pending');
      assert.equal(await w.tokenBalance(w.payee.address), bal0, 'nothing moved while pending');
      assert.equal((await w.events('PaymentQueued', v.receiptId)).length, 1);
      const early = await redeem(w, v.receiptId);
      assert.equal(early.status, 402);
      assert.equal((await early.json()).error.code, 'receipt_not_executed', 'merchant must not release data for a pending payment');
      const approval = await w.vaultOwner.approvePayment(v.receiptId);
      w.noteTx(approval.hash, { label: 'owner approval' });
      await approval.wait();
      assert.equal(await w.tokenBalance(w.payee.address), bal0 + BigInt(i.amount), 'paid after approval');
      assert.equal((await w.events('PaymentApproved', v.receiptId)).length, 1);
      assert.equal((await w.events('PaymentExecuted', v.receiptId)).length, 1);
      w.runReceipts.add(v.receiptId);
      const ok = await redeem(w, v.receiptId);
      assert.equal(ok.status, 200, `merchant after approval: ${ok.status}`);
      await assert.rejects(() => w.vaultOwner.approvePayment.staticCall(v.receiptId), /NotPending|revert/i, 'a second approval must fail');
      return 'Pending, no tokens moved, merchant said receipt_not_executed, owner approved, paid once, merchant released data';
    },
  },
  {
    id: 'C09', title: 'lost response: exactly one payment', owner: 'Account 2', units: { submitted: 4, spend: 4 },
    async run(w) {
      const a = await newActor(w);
      const notes = [];
      for (const mode of ['drop_after_broadcast', 'timeout_before_broadcast']) {
        a.probe.fault.mode = mode;
        const nonceBefore = await a.agentNonce();
        const balBefore = await w.tokenBalance(w.payee.address);
        const v = await a.pay(payBody(w, { amount: u(w, 2) }));
        assert.equal(v.state, 'confirmed', `${mode}: state ${v.state} ${JSON.stringify(v.error ?? '')}`);
        assert.equal(v.paymentStatus, 'Executed');
        assert.equal((await w.events('PaymentExecuted', v.receiptId)).length, 1, `${mode}: PaymentExecuted count`);
        assert.equal((await w.events('PaymentBlocked', w.owner.address, a.agent, v.idempotencyKey)).length, 0, `${mode}: no duplicate block either`);
        assert.equal((await a.agentNonce()) - nonceBefore, 1, `${mode}: exactly one transaction mined for this payment`);
        assert.equal((await w.tokenBalance(w.payee.address)) - balBefore, 2n * w.unit, `${mode}: paid once`);
        notes.push(`${mode}: 1 tx, adopted=${Boolean(v.adopted)}`);
      }
      return notes.join('; ');
    },
  },
  {
    id: 'C10', title: 'restart mid payment: exactly one payment, same transaction', owner: 'Account 2', units: { submitted: 4, spend: 4 },
    async run(w) {
      const dir = mkdtempSync(join(tmpdir(), 'parapet-itest-'));
      const notes = [];
      try {
        for (const mode of ['hang_after_broadcast', 'hang_before_broadcast']) {
          const file = join(dir, `${mode}.json`);
          const a = await newActor(w, { storeFile: file });
          const nonce0 = await a.agentNonce();
          a.probe.fault.mode = mode;
          const body0 = payBody(w, { amount: u(w, 2) });
          const post = await a.call('POST', '/api/payments', body0);
          assert.equal(post.status, 202);
          // wait until the process is "stuck" in the broadcast: the signed tx is on disk
          let rec;
          for (let t = 0; t < 600; t += 1) {
            await sleep(100);
            rec = a.store.get('payments', body0.idempotencyKey);
            if (rec?.attempts?.length && a.probe.stats.broadcasts > 0) break;
          }
          assert.ok(rec?.attempts?.length, 'a signed attempt must be stored before the broadcast');
          const signedHash = rec.attempts[0].txHash;
          if (mode === 'hang_after_broadcast') await waitChainStatus(w, post.json.receiptId, 'Executed', w.live ? 180_000 : 20_000);
          else await sleep(w.live ? 8000 : 2500); // long enough for a sent tx to be mined, so "nothing was sent" means something
          const onChainBefore = STATUS[Number((await w.vaultRead.getReceipt(post.json.receiptId)).status)];
          if (mode === 'hang_after_broadcast') assert.equal(onChainBefore, 'Executed', 'tx was sent before the crash');
          else assert.equal(onChainBefore, 'None', 'nothing was sent before the crash');
          // restart: a brand new engine, same disk store, healthy network
          const b = await buildEngine(w, a.wallet, { store: new Store({ file }), rules: a.rules });
          const resumed = await b.engine.recover();
          assert.equal(resumed, 1, 'one unfinished payment resumed');
          const v = await b.waitPayment(body0.idempotencyKey);
          assert.equal(v.state, 'confirmed', `after restart: ${v.state} ${JSON.stringify(v.error ?? '')}`);
          assert.equal(v.paymentStatus, 'Executed');
          assert.equal(v.attempts.length, 1, 'no second transaction was built');
          assert.equal(v.attempts[0].txHash, signedHash, 'the same signed bytes (same hash) were used');
          assert.equal((await w.events('PaymentExecuted', v.receiptId)).length, 1, 'exactly one PaymentExecuted');
          assert.equal((await w.events('PaymentBlocked', w.owner.address, a.agent, v.idempotencyKey)).length, 0);
          assert.equal((await b.agentNonce()) - nonce0, 1, 'one transaction from this agent for this payment');
          notes.push(`${mode}: resumed, same tx ${signedHash.slice(0, 10)}, paid once`);
        }
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
      return notes.join('; ');
    },
  },
  {
    id: 'C11', title: 'log reads are paged at 1,000 blocks or less', owner: 'Account 2', units: {},
    async run(w) {
      if (!w.live) await w.mine(2600); // more than two pages between block 0 and now
      const a = await newActor(w, { maxPayments: 0 });
      const head = await w.provider.getBlockNumber();
      const res = await a.call('GET', `/api/payments?owner=${w.owner.address}&limit=200`);
      assert.equal(res.status, 200, JSON.stringify(res.json));
      assert.ok(res.json.length > 0, 'the history is not empty');
      const ids = new Set(res.json.map((r) => r.receiptId));
      if (w.live) {
        const mine = [...w.runReceipts];
        assert.ok(mine.length > 0, 'this run produced executed payments');
        assert.ok(mine.every((id) => ids.has(id)), 'every payment of this run is in the list');
      } else {
        const executed = await w.events('PaymentExecuted');
        assert.ok(ids.has(executed[0].args.receiptId), 'the oldest payment (block 0 side) is in the list: paging covered the whole range');
      }
      const ranges = a.probe.stats.logRanges.map((r) => ({ from: Number(r.from), to: Number(r.to) }));
      const span = head - w.fromBlock + 1;
      const expectedPages = Math.ceil(span / 1000);
      assert.ok(ranges.length >= Math.min(expectedPages, 3), `expected at least ${Math.min(expectedPages, 3)} getLogs pages for ${span} blocks, saw ${ranges.length}`);
      const widest = Math.max(...ranges.map((r) => r.to - r.from + 1));
      assert.ok(widest <= 1000, `widest getLogs range was ${widest} blocks`);
      const note = w.live && expectedPages < 2 ? ' (the chain history is still under 1,000 blocks since deploy, so only one page was needed)' : '';
      return `${ranges.length} getLogs calls over ${span} blocks, widest ${widest}, ${res.json.length} rows${note}`;
    },
  },
];
