// T2.17 (INTERFACES 1.7): webhook, email and Web Push, five events, dedupe, rate limit, grouping, endpoints, secrets.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { mkdtempSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import webpush from 'web-push';
import { LogReader } from 'parapet-sdk';
import { Notifier, NotifyWatcher, hostKind, isAllowedPushEndpoint } from '../src/notify.js';
import { Store } from '../src/store.js';
import { makeApp, makeChain, makeEngine, payInput, OWNER, PAYEE, PAYEE_NAME } from './helpers.js';
import { makeSubscriber, decryptPush, verifyVapid, pushService } from './push-fixture.js';

const SECRET_HOOK = 'S3CRETHOOKTOKEN';
const SECRET_MAIL = 're_S3CRETMAILKEY';
const vapid = { ...webpush.generateVAPIDKeys(), subject: 'mailto:owner@example.com' };
const noWait = { attempts: 2, baseMs: 1, sleep: async () => {}, random: () => 0.5 };

async function receiver(status = 200) {
  const r = { requests: [], status };
  const server = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      const raw = Buffer.concat(chunks).toString();
      let json = null;
      try {
        json = JSON.parse(raw);
      } catch {
        /* not json */
      }
      r.requests.push({ url: req.url, method: req.method, headers: req.headers, json, raw });
      res.writeHead(r.status, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ echo: `request had ${req.headers.authorization ?? 'no auth'} and ${raw}` })); // an echo that must never reach a log or a result
    });
  });
  await new Promise((x) => server.listen(0, '127.0.0.1', x));
  r.base = `http://127.0.0.1:${server.address().port}`;
  r.url = (p = '/hook') => `${r.base}${p}`;
  r.close = () => new Promise((x) => { server.close(x); server.closeAllConnections?.(); });
  return r;
}

function make(over = {}) {
  const clock = { t: 1_795_000_000_000, now() { return this.t; } };
  const logs = [];
  const store = over.store ?? new Store();
  const n = new Notifier({ config: { appUrl: 'https://app.example', allowLocalPush: true, emailTo: [], ...over.config }, store, clock, log: (...a) => logs.push(a.join(' ')), retryOpts: noWait, ...over.deps });
  return { n, clock, logs, store };
}
const ev = { amount: '250000', payee: PAYEE, payeeName: PAYEE_NAME };

// ------------------------------------------------------------------------------------ channels

test('webhook, generic JSON: title, body, link and screen, in plain words', async () => {
  const hook = await receiver();
  try {
    const { n } = make({ config: { webhookUrl: hook.url('/hook'), webhookFormat: 'generic' } });
    const r = await n.notify('approval_needed', ev, { key: 'k1' });
    assert.equal(r.status, 'sent');
    const j = hook.requests[0].json;
    assert.equal(hook.requests[0].method, 'POST');
    assert.equal(j.title, 'Approval needed');
    assert.equal(j.body, 'Your agent wants to pay 0.25 tUSD8 to Acme Data Ltd. It waits for your approval.');
    assert.equal(j.link, 'https://app.example/queue');
    assert.equal(j.screen, 'queue');
    assert.equal(j.kind, 'approval_needed');
    assert.ok(j.text.includes('Approval needed') && j.text.includes('https://app.example/queue'));
  } finally {
    await hook.close();
  }
});

test('webhook formats: Discord gets {content}, Telegram gets {text, chat_id}, and the format is picked from the host', async () => {
  assert.equal(hostKind('https://discord.com/api/webhooks/1/x'), 'discord');
  assert.equal(hostKind('https://discordapp.com/api/webhooks/1/x'), 'discord');
  assert.equal(hostKind('https://api.telegram.org/bot123:abc/sendMessage?chat_id=9'), 'telegram');
  assert.equal(hostKind('https://hooks.example.com/x'), 'generic');
  assert.equal(hostKind('not a url'), 'generic');
  const hook = await receiver();
  try {
    const d = make({ config: { webhookUrl: hook.url('/d'), webhookFormat: 'discord' } });
    await d.n.notify('vault_low', { balance: '400000', dailyBudget: '3000000' }, { key: 'a' });
    assert.deepEqual(Object.keys(hook.requests[0].json), ['content']);
    assert.match(hook.requests[0].json.content, /^\*\*Vault balance low\*\*\nYour vault holds 0\.4 tUSD8/);
    const t = make({ config: { webhookUrl: hook.url('/t'), webhookFormat: 'telegram', telegramChatId: '555' } });
    await t.n.notify('key_expiring', { hoursLeft: 5, agent: PAYEE }, { key: 'b' });
    const tj = hook.requests[1].json;
    assert.equal(tj.chat_id, '555');
    assert.equal(tj.disable_web_page_preview, true);
    assert.match(tj.text, /^Agent key expiring\nYour agent key ending 3333 stops working in about 5 hours\./);
    const t2 = make({ config: { webhookUrl: hook.url('/t?chat_id=9'), webhookFormat: 'telegram', telegramChatId: '555' } });
    await t2.n.notify('test', {}, { key: 'c' });
    assert.equal(hook.requests[2].json.chat_id, undefined, 'a chat_id already in the URL is not overridden');
  } finally {
    await hook.close();
  }
});

test('email through Resend: bearer key, from, to list, subject is the title, link in the text, and an idempotency key', async () => {
  const mail = await receiver();
  try {
    const { n } = make({ config: { resendKey: SECRET_MAIL, resendUrl: mail.base, emailTo: ['a@x.io', 'b@y.io'], emailFrom: 'Parapet <alerts@x.io>' } });
    await n.notify('payment_blocked', { amount: '250000', payee: PAYEE, payeeName: PAYEE_NAME, reason: 'PayeeNotAllowed' }, {});
    const q = mail.requests[0];
    assert.equal(q.method, 'POST');
    assert.equal(q.url, '/emails');
    assert.equal(q.headers.authorization, `Bearer ${SECRET_MAIL}`);
    assert.deepEqual(q.json.to, ['a@x.io', 'b@y.io']);
    assert.equal(q.json.from, 'Parapet <alerts@x.io>');
    assert.equal(q.json.subject, 'Payment blocked');
    assert.match(q.json.text, /A payment of 0\.25 tUSD8 to Acme Data Ltd was blocked\. This payee is not on the approved list\./);
    assert.ok(q.json.text.includes('https://app.example/activity'));
    assert.match(q.headers['idempotency-key'], /^parapet-[0-9a-f]{32}$/);
  } finally {
    await mail.close();
  }
});

test('Web Push: encrypted, VAPID signed, and the subscriber can read plain words. Expired subscriptions are removed', async () => {
  const svc = await pushService();
  try {
    const sub = makeSubscriber(svc.url('/push/one'));
    const { n, store } = make({ config: { vapid }, deps: { webpushOptions: { agent: svc.agent } } });
    n.subscribe(sub.subscription);
    const r = await n.notify('approval_needed', ev, { key: 'p1' });
    assert.equal(r.status, 'sent');
    const q = svc.received[0];
    assert.equal(q.url, '/push/one');
    assert.equal(q.headers['content-encoding'], 'aes128gcm');
    assert.equal(q.headers.ttl, '3600');
    assert.equal(q.headers.urgency, 'high', 'an approval is urgent');
    const claims = verifyVapid(q.headers.authorization, vapid.publicKey);
    assert.equal(claims.sub, 'mailto:owner@example.com');
    assert.match(claims.aud, /^https:\/\/localhost:\d+$/);
    assert.ok(claims.exp > 1_700_000_000);
    assert.ok(!q.body.toString('utf8').includes('Approval'), 'the payload is encrypted on the wire');
    const msg = JSON.parse(decryptPush(q.body, sub));
    assert.deepEqual(msg, { title: 'Approval needed', body: 'Your agent wants to pay 0.25 tUSD8 to Acme Data Ltd. It waits for your approval.', link: 'https://app.example/queue', screen: 'queue', tag: 'p1' });
    assert.equal(Object.keys(store.data.push).length, 1);
  } finally {
    await svc.close();
  }
});

test('Web Push: 404 and 410 remove the subscription, other failures keep it, one bad subscription does not block the rest', async () => {
  const svc = await pushService((req) => (req.url === '/gone' ? 410 : req.url === '/missing' ? 404 : req.url === '/broken' ? 500 : 201));
  try {
    const { n, store } = make({ config: { vapid }, deps: { webpushOptions: { agent: svc.agent } } });
    const subs = { good: makeSubscriber(svc.url('/good')), gone: makeSubscriber(svc.url('/gone')), missing: makeSubscriber(svc.url('/missing')), broken: makeSubscriber(svc.url('/broken')) };
    for (const s of Object.values(subs)) n.subscribe(s.subscription);
    assert.equal(Object.keys(store.data.push).length, 4);
    const r = await n.notify('vault_low', { balance: '1', dailyBudget: '2000000' }, { key: 'v' });
    assert.equal(r.status, 'sent');
    assert.equal(r.results.push.sent, 1);
    assert.equal(r.results.push.removed, 2);
    assert.equal(r.results.push.failed, 1);
    const left = Object.values(store.data.push).map((s) => new URL(s.endpoint).pathname).sort();
    assert.deepEqual(left, ['/broken', '/good']);
    const only = await make({ config: { vapid }, deps: { webpushOptions: { agent: svc.agent } } });
    only.n.subscribe(makeSubscriber(svc.url('/gone')).subscription);
    const r2 = await only.n.notify('vault_low', { balance: '1', dailyBudget: '2000000' }, { key: 'v2' });
    assert.equal(r2.results.push.ok, false);
    assert.match(r2.results.push.error, /expired and was removed/);
  } finally {
    await svc.close();
  }
});

// ------------------------------------------------------------------------------------ rules

test('every event is sent once: the dedupe key holds, also across a restart of the state file', async () => {
  const hook = await receiver();
  try {
    const store = new Store();
    const a = make({ store, config: { webhookUrl: hook.url(), webhookFormat: 'generic' } });
    assert.equal((await a.n.notify('approval_needed', ev, { key: 'receipt-1' })).status, 'sent');
    assert.equal((await a.n.notify('approval_needed', ev, { key: 'receipt-1' })).status, 'duplicate');
    assert.equal((await a.n.notify('approval_needed', ev, { key: 'receipt-2' })).status, 'sent');
    const reborn = make({ store: Store.fromSnapshot(store.snapshot()), config: { webhookUrl: hook.url(), webhookFormat: 'generic' } });
    assert.equal((await reborn.n.notify('approval_needed', ev, { key: 'receipt-1' })).status, 'duplicate', 'a restart does not resend');
    assert.equal(hook.requests.length, 2);
    assert.equal(a.n.stats().duplicates, 1);
  } finally {
    await hook.close();
  }
});

test('rate limit: 20 an hour per channel, the rest dropped and counted, each channel on its own, and it recovers after the hour', async () => {
  const hook = await receiver();
  const mail = await receiver();
  try {
    const { n, clock } = make({ config: { webhookUrl: hook.url(), webhookFormat: 'generic', resendKey: SECRET_MAIL, resendUrl: mail.base, emailTo: ['a@x.io'], emailFrom: 'a@x.io' } });
    const results = [];
    for (let i = 0; i < 25; i += 1) results.push(await n.notify('approval_needed', ev, { key: `r${i}` }));
    assert.equal(hook.requests.length, 20);
    assert.equal(mail.requests.length, 20);
    assert.equal(results.filter((r) => r.status === 'sent').length, 20);
    const dropped = results.slice(20);
    assert.ok(dropped.every((r) => r.status === 'dropped' && r.results.webhook.dropped && r.results.email.dropped));
    assert.match(dropped[0].results.webhook.error, /rate limit/);
    assert.equal(n.stats().dropped, 10, '5 events on 2 channels');
    clock.t += 3_600_001;
    assert.equal((await n.notify('approval_needed', ev, { key: 'after' })).status, 'sent', 'a new hour');
    assert.equal(hook.requests.length, 21);
  } finally {
    await hook.close();
    await mail.close();
  }
});

test('blocked payments are grouped: the first goes at once, the rest wait and leave as ONE message after 10 minutes', async () => {
  const hook = await receiver();
  try {
    const { n, clock } = make({ config: { webhookUrl: hook.url(), webhookFormat: 'generic' } });
    const blocked = (i, reason = 'PayeeNotAllowed') => n.notify('payment_blocked', { amount: String(100000 * (i + 1)), payee: PAYEE, payeeName: PAYEE_NAME, reason }, { key: `b${i}` });
    assert.equal((await blocked(0)).status, 'sent');
    assert.equal(hook.requests[0].json.title, 'Payment blocked');
    for (let i = 1; i <= 4; i += 1) {
      clock.t += 60_000;
      assert.equal((await blocked(i, i === 4 ? 'ExceedsDailyBudget' : 'PayeeNotAllowed')).status, 'buffered');
    }
    assert.equal(hook.requests.length, 1, 'four more blocks, still one message');
    assert.equal((await n.flushBlocked()).status, 'buffered', 'the window is not over yet');
    clock.t += 6 * 60_000;
    const flushed = await n.flushBlocked();
    assert.equal(flushed.status, 'sent');
    assert.equal(hook.requests.length, 2);
    assert.equal(hook.requests[1].json.title, '4 payments blocked');
    assert.match(hook.requests[1].json.body, /latest was 0\.5 tUSD8 to Acme Data Ltd\. The agent has used its daily budget\./);
    assert.equal((await n.flushBlocked()).waiting, 0, 'nothing is sent twice');
    assert.equal((await blocked(2)).status, 'duplicate', 'the same block is never queued again');
  } finally {
    await hook.close();
  }
});

test('a failing channel never stops the others, and its error is a status, never the response body', async () => {
  const hook = await receiver(500);
  const mail = await receiver(200);
  try {
    const { n, logs } = make({ config: { webhookUrl: hook.url(`/${SECRET_HOOK}`), webhookFormat: 'generic', resendKey: SECRET_MAIL, resendUrl: mail.base, emailTo: ['a@x.io'], emailFrom: 'a@x.io' } });
    const r = await n.notify('tx_failed', { amount: '250000', payee: PAYEE, payeeName: PAYEE_NAME, error: 'The agent key has no tQDAY to pay for gas. Nothing was sent.' }, { key: 'f1' });
    assert.equal(r.status, 'sent');
    assert.deepEqual(r.results.webhook, { ok: false, error: 'HTTP 500' });
    assert.equal(r.results.email.ok, true);
    assert.equal(n.stats().failed, 1);
    assert.equal(mail.requests[0].json.subject, 'Payment could not be sent');
    assert.ok(!JSON.stringify(r).includes('echo') && !logs.join('\n').includes('echo'));
    assert.ok(!logs.join('\n').includes(SECRET_HOOK), 'the webhook URL token is never logged');
  } finally {
    await hook.close();
    await mail.close();
  }
});

test('a connection reset on a webhook or email is retried once, and an email retry carries the SAME idempotency key', async () => {
  const keys = [];
  let calls = 0;
  const flaky = async (url, init) => {
    calls += 1;
    if (url.endsWith('/emails')) keys.push(init.headers['idempotency-key']);
    if (calls <= 1 || (calls === 3 && url.endsWith('/emails'))) throw Object.assign(new Error('read ECONNRESET'), { code: 'ECONNRESET' });
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const { n } = make({ config: { webhookUrl: 'https://hooks.example/x', webhookFormat: 'generic', resendKey: SECRET_MAIL, emailTo: ['a@x.io'], emailFrom: 'a@x.io' }, deps: { fetch: flaky } });
  const r = await n.notify('vault_low', { balance: '1', dailyBudget: '2000000' }, { key: 'rt' });
  assert.equal(r.results.webhook.ok, true);
  assert.equal(r.results.email.ok, true);
  assert.equal(keys.length, 2);
  assert.equal(keys[0], keys[1], 'a retried email cannot arrive twice');
});

test('nothing is switched on by default: no channel, no message, no dedupe key used up', async () => {
  const { n, store } = make();
  assert.deepEqual(n.enabled(), { webhook: false, email: false, push: false });
  assert.equal((await n.notify('approval_needed', ev, { key: 'x' })).status, 'no_channels');
  assert.equal(store.get('notify', 'sent'), null);
  assert.deepEqual(n.publicConfig(), { channels: { webhook: false, email: false, push: false }, vapidPublicKey: null });
  const partial = make({ config: { resendKey: SECRET_MAIL, emailTo: ['a@x.io'] } }); // no from address
  assert.equal(partial.n.enabled().email, false);
});

// ------------------------------------------------------------------------------------ the watcher, on a simulated chain

async function world(extra = {}) {
  const app = await makeApp();
  const hook = await receiver();
  const clock = app.clock;
  const logs = [];
  const n = new Notifier({ config: { webhookUrl: hook.url(), webhookFormat: 'generic', appUrl: 'https://app.example', blockGroupMs: 600_000, ...extra }, store: app.store, clock, log: (...a) => logs.push(a.join(' ')), retryOpts: noWait, lookupPayee: async (a) => (a === PAYEE ? PAYEE_NAME : null) });
  const watcher = new NotifyWatcher({ notifier: n, vaultEvents: app.vaultEvents, vault: app.vault, logReader: new LogReader({ rpc: app.rpc, retry: { attempts: 1 } }), registry: app.registry, engineStore: app.store, owners: [OWNER], keyExpiryHours: 24, ownerCheckMs: 0, clock, log: (...a) => logs.push(a.join(' ')) });
  const pay = async (over = {}) => {
    const x = payInput(over);
    await app.engine.submit(x);
    await app.engine.waitFor(x.idempotencyKey);
    return x;
  };
  return { ...app, hook, n, watcher, logs, pay, close: async () => { await hook.close(); await app.close(); } };
}

test('watcher: no backfill on the first look, then a Pending payment says approval needed and a Blocked one says blocked, each once', async () => {
  const w = await world();
  try {
    await w.pay(); // an old Executed payment, must never be announced
    await w.watcher.tick();
    assert.equal(w.hook.requests.length, 0, 'the first look only sets the starting point');
    await w.pay({ amount: '2000000' }); // above the approval threshold: Pending
    w.provider.vault.setPayeeAllowed(OWNER, w.wallet.address, PAYEE, false);
    await w.pay(); // blocked: payee not allowed
    await w.watcher.tick();
    const titles = w.hook.requests.map((r) => r.json.title);
    assert.deepEqual(titles, ['Approval needed', 'Payment blocked']);
    assert.match(w.hook.requests[0].json.body, /pay 2\.0 tUSD8 to Acme Data Ltd\. It waits for your approval/);
    assert.match(w.hook.requests[1].json.body, /A payment of 0\.25 tUSD8 to Acme Data Ltd was blocked\. This payee is not on the approved list\./);
    await w.watcher.tick();
    await w.watcher.tick();
    assert.equal(w.hook.requests.length, 2, 'ticking again announces nothing twice');
  } finally {
    await w.close();
  }
});

test('watcher: a payment approved before the watcher looked is not announced as waiting', async () => {
  const w = await world();
  try {
    await w.watcher.tick();
    const x = await w.pay({ amount: '2000000' });
    w.provider.vault.approvePayment(OWNER, w.engine.get(x.idempotencyKey).receiptId);
    w.provider.emitDirect(w.provider.vault.address, [{ name: 'PaymentApproved', args: { receiptId: w.engine.get(x.idempotencyKey).receiptId, owner: OWNER } }]);
    await w.watcher.tick();
    assert.equal(w.hook.requests.length, 0);
  } finally {
    await w.close();
  }
});

test('key expiring: once, 24 hours before, never for a revoked key or one far from expiry, and a renewed key alerts again later', async () => {
  const w = await world();
  try {
    const rules = (hoursAhead) => ({ dailyBudget: 1_000_000n, perPaymentCap: 500_000n, approvalThreshold: 100_000n, expiry: BigInt(Math.floor(w.clock.now() / 1000) + hoursAhead * 3600) });
    const emit = (events) => w.provider.emitDirect(w.provider.vault.address, events);
    emit(w.provider.vault.setAgent(OWNER, w.wallet.address, rules(23)));
    await w.watcher.tick();
    const kx = w.hook.requests.filter((r) => r.json.kind === 'key_expiring');
    assert.equal(kx.length, 1);
    assert.match(kx[0].json.body, /Your agent key ending [0-9a-fA-F]{4} stops working in about 23 hours/);
    assert.equal(kx[0].json.screen, 'agents');
    await w.watcher.tick();
    assert.equal(w.hook.requests.filter((r) => r.json.kind === 'key_expiring').length, 1, 'once');
    emit(w.provider.vault.updateRules(OWNER, w.wallet.address, rules(48))); // renewed far out
    await w.watcher.tick();
    assert.equal(w.hook.requests.filter((r) => r.json.kind === 'key_expiring').length, 1, '48 hours away is not yet');
    w.clock.t += 30 * 3_600_000; // time passes: now 18 hours before the new expiry
    w.provider.advanceTime(30 * 3600);
    await w.watcher.tick();
    assert.equal(w.hook.requests.filter((r) => r.json.kind === 'key_expiring').length, 2, 'the renewed key alerts for its own expiry');
    emit(w.provider.vault.revokeAgent(OWNER, w.wallet.address));
    w.clock.t += 3_600_000;
    await w.watcher.tick();
    assert.equal(w.hook.requests.filter((r) => r.json.kind === 'key_expiring').length, 2, 'a revoked key is not announced');
  } finally {
    await w.close();
  }
});

test('vault low: alerts when the balance drops under the daily budget, once, and again only after a refill', async () => {
  const w = await world();
  try {
    const emit = (events) => w.provider.emitDirect(w.provider.vault.address, events);
    emit(w.provider.vault.setAgent(OWNER, w.wallet.address, { dailyBudget: 3_000_000n, perPaymentCap: 1_000_000n, approvalThreshold: 500_000n, expiry: BigInt(Math.floor(w.clock.now() / 1000) + 30 * 86400) }));
    const lows = () => w.hook.requests.filter((r) => r.json.kind === 'vault_low');
    await w.watcher.tick();
    assert.equal(lows().length, 0, 'the vault holds 100 tUSD8, plenty');
    w.provider.vault.withdraw(OWNER, 99_600_000n); // 0.4 tUSD8 left
    await w.watcher.tick();
    assert.equal(lows().length, 1);
    assert.match(lows()[0].json.body, /Your vault holds 0\.4 tUSD8, less than the agent's daily budget of 3\.0 tUSD8\. Add funds/);
    assert.equal(lows()[0].json.screen, 'vault');
    await w.watcher.tick();
    await w.watcher.tick();
    assert.equal(lows().length, 1, 'quiet while it stays low');
    w.provider.vault.deposit(OWNER, 10_000_000n);
    await w.watcher.tick();
    w.provider.vault.withdraw(OWNER, 9_500_000n);
    await w.watcher.tick();
    assert.equal(lows().length, 2, 'armed again after the refill');
  } finally {
    await w.close();
  }
});

test('tx failed: an engine failure becomes a plain message, once, and a notification problem never breaks the payment', async () => {
  const hook = await receiver();
  try {
    const { provider, wallet } = makeChain();
    const { n } = make({ config: { webhookUrl: hook.url(), webhookFormat: 'generic' }, deps: { lookupPayee: async () => PAYEE_NAME } });
    const e = makeEngine({ provider, wallet, onEvent: (x) => n.onEngineEvent(x) });
    provider.setNoGas(wallet.address, true);
    const input = payInput();
    await e.engine.submit(input);
    assert.equal((await e.engine.waitFor(input.idempotencyKey)).state, 'failed');
    await new Promise((r) => setTimeout(r, 50));
    assert.equal(hook.requests.length, 1);
    assert.equal(hook.requests[0].json.title, 'Payment could not be sent');
    assert.match(hook.requests[0].json.body, /A payment of 0\.25 tUSD8 to Acme Data Ltd could not be sent\. The agent key has no tQDAY to pay for gas\. Nothing was sent\./);
    assert.equal(hook.requests[0].json.screen, 'activity');
    // a listener that throws changes nothing for the payment
    const boom = makeEngine({ provider, wallet, onEvent: () => { throw new Error('listener broke'); } });
    const again = payInput();
    await boom.engine.submit(again);
    assert.equal((await boom.engine.waitFor(again.idempotencyKey)).state, 'failed');
  } finally {
    await hook.close();
  }
});

// ------------------------------------------------------------------------------------ endpoints

async function apiWorld(config = {}, deps = {}) {
  const app = await makeApp();
  const hook = await receiver();
  const svc = await pushService();
  const n = new Notifier({ config: { webhookUrl: hook.url(), webhookFormat: 'generic', vapid, appUrl: 'https://app.example', allowLocalPush: true, emailTo: [], ...config }, store: app.store, clock: app.clock, retryOpts: noWait, webpushOptions: { agent: svc.agent }, ...deps });
  app.api.notifier = n;
  return { ...app, hook, svc, n, close: async () => { await hook.close(); await svc.close(); await app.close(); } };
}

test('GET /api/notify/config: which channels are on and the PUBLIC VAPID key, and nothing secret', async () => {
  const w = await apiWorld({ resendKey: SECRET_MAIL, emailTo: ['a@x.io'], emailFrom: 'a@x.io', webhookUrl: `https://hooks.example/${SECRET_HOOK}` });
  try {
    const r = await w.call('GET', '/api/notify/config');
    assert.equal(r.status, 200);
    assert.deepEqual(r.json, { channels: { webhook: true, email: true, push: true }, vapidPublicKey: vapid.publicKey });
    const text = JSON.stringify(r.json);
    for (const s of [SECRET_HOOK, SECRET_MAIL, vapid.privateKey]) assert.ok(!text.includes(s));
  } finally {
    await w.close();
  }
});

test('POST and DELETE /api/notify/subscribe: valid subscription stored, bad ones refused with a plain 400, DELETE removes it', async () => {
  const w = await apiWorld();
  try {
    const sub = makeSubscriber(w.svc.url('/push/x')).subscription;
    const ok = await w.call('POST', '/api/notify/subscribe', sub);
    assert.equal(ok.status, 200);
    assert.deepEqual(ok.json, { ok: true });
    assert.equal(Object.keys(w.store.data.push).length, 1);
    await w.call('POST', '/api/notify/subscribe', sub);
    assert.equal(Object.keys(w.store.data.push).length, 1, 'the same endpoint is one subscription');
    const del = await w.call('DELETE', '/api/notify/subscribe', { endpoint: sub.endpoint });
    assert.deepEqual(del.json, { ok: true });
    assert.equal(Object.keys(w.store.data.push ?? {}).length, 0);
    assert.equal((await w.call('DELETE', '/api/notify/subscribe', {})).status, 400);
    for (const bad of [{}, { endpoint: 'nope', keys: sub.keys }, { endpoint: sub.endpoint, keys: { p256dh: 'short', auth: sub.keys.auth } }, { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh } }]) {
      const r = await w.call('POST', '/api/notify/subscribe', bad);
      assert.equal(r.status, 400);
      assert.equal(r.json.error.code, 'invalid_subscription');
    }
  } finally {
    await w.close();
  }
});

test('subscribe cannot be used to make the engine call an internal address, and is capped at 20', async () => {
  const w = await apiWorld({ allowLocalPush: false });
  try {
    const keys = makeSubscriber('https://x.example/p').subscription.keys;
    for (const endpoint of ['http://fcm.googleapis.com/x', 'https://127.0.0.1/x', 'https://10.0.0.5/x', 'https://192.168.1.1/x', 'https://localhost/x', 'https://[::1]/x', 'https://printer.local/x', 'https://db.internal/x', 'https://intranet/x', 'file:///etc/passwd']) {
      const r = await w.call('POST', '/api/notify/subscribe', { endpoint, keys });
      assert.equal(r.status, 400, endpoint);
      assert.equal(isAllowedPushEndpoint(endpoint), false, endpoint);
    }
    for (const endpoint of ['https://fcm.googleapis.com/fcm/send/abc', 'https://updates.push.services.mozilla.com/wpush/v2/abc', 'https://web.push.apple.com/abc']) assert.equal(isAllowedPushEndpoint(endpoint), true, endpoint);
    for (let i = 0; i < 20; i += 1) assert.equal((await w.call('POST', '/api/notify/subscribe', { endpoint: `https://fcm.googleapis.com/fcm/send/${i}`, keys })).status, 200);
    const over = await w.call('POST', '/api/notify/subscribe', { endpoint: 'https://fcm.googleapis.com/fcm/send/21', keys });
    assert.equal(over.status, 400);
    assert.equal(over.json.error.code, 'too_many_subscriptions');
  } finally {
    await w.close();
  }
});

test('subscribing when Web Push is not set up is a 503 that says why', async () => {
  const w = await apiWorld({ vapid: {} });
  try {
    const r = await w.call('POST', '/api/notify/subscribe', makeSubscriber('https://fcm.googleapis.com/x').subscription);
    assert.equal(r.status, 503);
    assert.equal(r.json.error.code, 'push_not_enabled');
    assert.equal((await w.call('GET', '/api/notify/config')).json.vapidPublicKey, null);
  } finally {
    await w.close();
  }
});

test('POST /api/notify/test: one test message on every enabled channel, results per channel, and its own small rate limit', async () => {
  const w = await apiWorld();
  try {
    const sub = makeSubscriber(w.svc.url('/push/t'));
    await w.call('POST', '/api/notify/subscribe', sub.subscription);
    const r = await w.call('POST', '/api/notify/test', {});
    assert.equal(r.status, 200);
    assert.deepEqual(r.json.sent.sort(), ['push', 'webhook']);
    assert.deepEqual(r.json.failed, []);
    assert.equal(w.hook.requests[0].json.title, 'Test notification');
    assert.equal(JSON.parse(decryptPush(w.svc.received[0].body, sub)).title, 'Test notification');
    for (let i = 0; i < 4; i += 1) await w.call('POST', '/api/notify/test', {});
    const sixth = await w.call('POST', '/api/notify/test', {});
    assert.deepEqual(sixth.json.sent, []);
    assert.equal(sixth.json.results.webhook.dropped, true);
    assert.equal(w.hook.requests.length, 5, 'five test messages an hour, then dropped');
    // a real event is not starved by tests
    assert.equal((await w.n.notify('vault_low', { balance: '1', dailyBudget: '2000000' }, { key: 'real' })).status, 'sent');
  } finally {
    await w.close();
  }
});

test('POST /api/notify/test with no channel says so instead of pretending, and a missing notifier is 501', async () => {
  const w = await apiWorld({ webhookUrl: null, vapid: {} });
  try {
    const r = await w.call('POST', '/api/notify/test', {});
    assert.deepEqual(r.json.sent, []);
    assert.match(r.json.note, /No channel is enabled/);
    w.api.notifier = null;
    assert.equal((await w.call('GET', '/api/notify/config')).status, 501);
  } finally {
    await w.close();
  }
});

test('a failing webhook shows up in the test result as an error the owner can act on', async () => {
  const w = await apiWorld({ webhookUrl: null });
  const bad = await receiver(404);
  try {
    w.n.cfg.webhookUrl = bad.url();
    const r = await w.call('POST', '/api/notify/test', {});
    assert.deepEqual(r.json.failed.filter((f) => f.channel === 'webhook'), [{ channel: 'webhook', error: 'HTTP 404' }]);
    assert.equal(r.json.results.webhook.ok, false);
  } finally {
    await bad.close();
    await w.close();
  }
});

// ------------------------------------------------------------------------------------ secrets

test('SECRETS SCAN: the webhook token, the Resend key and the VAPID private key appear in no log line, no state file, no API response and no error', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'notify-'));
  const file = join(dir, 'state.json');
  const hook = await receiver(500);
  const mail = await receiver(200);
  const svc = await pushService((req) => (req.url.endsWith('gone') ? 410 : 201));
  const logs = [];
  try {
    const store = new Store({ file });
    const clock = { t: 1_795_000_000_000, now() { return this.t; } };
    const n = new Notifier({ config: { webhookUrl: hook.url(`/api/webhooks/${SECRET_HOOK}`), webhookFormat: 'generic', resendKey: SECRET_MAIL, resendUrl: mail.base, emailTo: ['a@x.io'], emailFrom: 'a@x.io', vapid, appUrl: 'https://app.example', allowLocalPush: true }, store, clock, log: (...a) => logs.push(a.join(' ')), retryOpts: noWait, webpushOptions: { agent: svc.agent } });
    n.subscribe(makeSubscriber(svc.url('/ok')).subscription);
    n.subscribe(makeSubscriber(svc.url('/gone')).subscription);
    const out = [];
    out.push(await n.notify('approval_needed', ev, { key: 's1' }));
    out.push(await n.notify('vault_low', { balance: '1', dailyBudget: '2000000' }, { key: 's2' }));
    out.push(await n.test());
    out.push(n.publicConfig(), n.stats());
    try {
      n.subscribe({ endpoint: 'nope' });
    } catch (e) {
      out.push({ message: e.message });
    }
    const everything = [JSON.stringify(out), logs.join('\n'), readFileSync(file, 'utf8')].join('\n');
    assert.ok(logs.length > 0, 'there were log lines to scan');
    for (const secret of [SECRET_HOOK, SECRET_MAIL, vapid.privateKey, 'private push service detail', 'echo']) assert.ok(!everything.includes(secret), `leaked: ${secret}`);
  } finally {
    await hook.close();
    await mail.close();
    await svc.close();
  }
});

test('the startup line names which channels are on and nothing else, and redact hides the new secrets', async () => {
  const { loadConfig, redact } = await import('../src/config.js');
  const { channelSummary } = await import('../src/notify.js');
  const c = loadConfig({ NOTIFY_WEBHOOK_URL: `https://hooks.example/${SECRET_HOOK}`, RESEND_API_KEY: SECRET_MAIL, VAPID_PRIVATE_KEY: vapid.privateKey }, { addressesPath: '/nonexistent.json' });
  const r = JSON.stringify(redact(c));
  assert.ok(!r.includes(SECRET_HOOK) && !r.includes(SECRET_MAIL) && !r.includes(vapid.privateKey));
  assert.equal(channelSummary({ webhook: true, email: false, push: false }), 'notifications: webhook on, email off, push off');
  assert.equal(channelSummary({ webhook: true, email: true, push: true }), 'notifications: webhook on, email on, push on');
  const line = channelSummary({ webhook: true, email: true, push: true });
  assert.ok(!line.includes(SECRET_HOOK) && !line.includes('hooks.example'));
});
