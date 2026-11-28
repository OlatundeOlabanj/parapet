// Notifier (T2.17, INTERFACES 1.7). Three channels, five events, plain words.
//   channels: webhook (Telegram, Discord or generic JSON), email (Resend), Web Push (VAPID)
//   events:   approval_needed, payment_blocked, key_expiring, vault_low, tx_failed
// Safety rules in this file:
//   - every event is sent once (dedupe key, kept in the state file)
//   - at most `ratePerHour` messages per channel per hour, the rest are dropped and counted
//   - blocked payments are grouped: at most one message per `blockGroupMs` (10 minutes by default)
//   - a failing channel never stops the others, and an error carries a status or a reason, never a body, a URL or a key
//   - secrets (webhook URL, Resend key, VAPID private key) come from the environment and are never logged or returned
import { createHash } from 'node:crypto';
import webpush from 'web-push';
import { getAddress, zeroPadValue } from 'ethers';
import { notificationText, retry } from 'parapet-sdk';
import { AppError } from './util.js';
import { sortLogs } from './logs.js';
import { BLOCK_REASON } from './abi.js';

const HOUR = 3_600_000;
const hash = (s) => createHash('sha256').update(String(s)).digest('hex');

/** The one startup line about notifications: which channels are on. Names only, never a value. */
export function channelSummary(enabled) {
  return `notifications: ${['webhook', 'email', 'push'].map((c) => `${c} ${enabled[c] ? 'on' : 'off'}`).join(', ')}`;
}

export function hostKind(url) {
  let h = '';
  try {
    h = new URL(url).hostname.toLowerCase();
  } catch {
    return 'generic';
  }
  if (h === 'discord.com' || h.endsWith('.discord.com') || h === 'discordapp.com' || h.endsWith('.discordapp.com')) return 'discord';
  if (h === 'api.telegram.org') return 'telegram';
  return 'generic';
}

const PRIVATE_HOST = /^(localhost|.*\.local|.*\.internal|.*\.localdomain)$/i;
const IPV4 = /^\d{1,3}(\.\d{1,3}){3}$/;
/** A push endpoint must be a public https URL. Otherwise a subscription could make the engine call an internal address. */
export function isAllowedPushEndpoint(endpoint, allowLocal = false) {
  let u;
  try {
    u = new URL(endpoint);
  } catch {
    return false;
  }
  if (allowLocal) return u.protocol === 'https:' || u.protocol === 'http:';
  if (u.protocol !== 'https:') return false;
  const h = u.hostname.replace(/^\[|\]$/g, '');
  if (PRIVATE_HOST.test(h) || IPV4.test(h) || h.includes(':') || !h.includes('.')) return false;
  return true;
}

const b64url = /^[A-Za-z0-9_-]+$/;

export class Notifier {
  /**
   * @param {object} o
   * @param {object} o.config {webhookUrl, webhookFormat, telegramChatId, resendKey, resendUrl, emailTo, emailFrom, vapid:{publicKey,privateKey,subject}, appUrl, ratePerHour, blockGroupMs, allowLocalPush}
   * @param {import('./store.js').Store} o.store
   */
  constructor({ config, store, clock = { now: () => Date.now() }, fetch: fetchImpl = globalThis.fetch, log = () => {}, webpushClient = webpush, webpushOptions = {}, lookupPayee = async () => null, retryOpts = { attempts: 2, baseMs: 500 } }) {
    this.cfg = { webhookFormat: 'auto', ratePerHour: 20, blockGroupMs: 10 * 60_000, resendUrl: 'https://api.resend.com', emailTo: [], appUrl: '', ...config };
    Object.assign(this, { store, clock, fetch: fetchImpl, log, webpush: webpushClient, webpushOptions, lookupPayee, retryOpts });
    this.testLimit = 5;
  }

  // ------------------------------------------------------------------ what is switched on

  enabled() {
    const v = this.cfg.vapid ?? {};
    return {
      webhook: Boolean(this.cfg.webhookUrl),
      email: Boolean(this.cfg.resendKey && this.cfg.emailTo.length > 0 && this.cfg.emailFrom),
      push: Boolean(v.publicKey && v.privateKey && v.subject),
    };
  }

  /** GET /api/notify/config. Booleans and the public VAPID key only. */
  publicConfig() {
    const channels = this.enabled();
    return { channels, vapidPublicKey: channels.push ? this.cfg.vapid.publicKey : null };
  }

  // ------------------------------------------------------------------ state kept in the state file

  _get(key, def) {
    return this.store.get('notify', key) ?? def;
  }
  _put(key, value) {
    this.store.put('notify', key, value);
  }

  stats() {
    return this._get('stats', { sent: 0, dropped: 0, duplicates: 0, failed: 0 });
  }
  _bump(field, n = 1) {
    const s = this.stats();
    s[field] = (s[field] ?? 0) + n;
    this._put('stats', s);
  }

  _link(screen) {
    return this.cfg.appUrl ? `${this.cfg.appUrl.replace(/\/+$/, '')}/${screen}` : null;
  }

  // ------------------------------------------------------------------ sending

  /**
   * Sends an event once. `key` is the dedupe key (a receipt id, a transaction and log index, an agent and expiry).
   * @returns {Promise<{status: 'sent'|'duplicate'|'buffered'|'no_channels'|'dropped', results?: object}>}
   */
  async notify(kind, data, { key = null } = {}) {
    const on = this.enabled();
    if (!on.webhook && !on.email && !on.push) return { status: 'no_channels' };
    if (key) {
      const seen = this._get('sent', {});
      if (seen[key]) {
        this._bump('duplicates');
        return { status: 'duplicate' };
      }
      const now = this.clock.now();
      seen[key] = now;
      for (const k of Object.keys(seen)) if (now - seen[k] > 14 * 24 * HOUR) delete seen[k]; // keep two weeks
      this._put('sent', seen);
    }
    if (kind === 'payment_blocked') {
      const b = this._get('blocked', { buffer: [], lastSentAt: 0 });
      b.buffer.push(data);
      this._put('blocked', b);
      return this.flushBlocked();
    }
    return this._send(kind, data, key);
  }

  /** Sends the buffered blocked payments as one message if the grouping window has passed. */
  async flushBlocked() {
    const b = this._get('blocked', { buffer: [], lastSentAt: 0 });
    if (b.buffer.length === 0) return { status: 'buffered', waiting: 0 };
    const now = this.clock.now();
    if (b.lastSentAt && now - b.lastSentAt < this.cfg.blockGroupMs) return { status: 'buffered', waiting: b.buffer.length };
    const items = b.buffer.splice(0);
    b.lastSentAt = now;
    this._put('blocked', b);
    return this._send('payment_blocked', { items }, null);
  }

  _allow(bucket, limit) {
    const now = this.clock.now();
    const rates = this._get('rates', {});
    const recent = (rates[bucket] ?? []).filter((t) => now - t < HOUR);
    if (recent.length >= limit) {
      rates[bucket] = recent;
      this._put('rates', rates);
      return false;
    }
    recent.push(now);
    rates[bucket] = recent;
    this._put('rates', rates);
    return true;
  }

  async _send(kind, data, key, { test = false } = {}) {
    const text = notificationText(kind, data);
    const msg = { kind, key, ...text, link: this._link(text.screen) };
    const on = this.enabled();
    const results = {};
    for (const channel of ['webhook', 'email', 'push']) {
      if (!on[channel]) continue;
      if (!this._allow(test ? `test:${channel}` : channel, test ? this.testLimit : this.cfg.ratePerHour)) {
        results[channel] = { ok: false, dropped: true, error: 'rate limit reached' };
        this._bump('dropped');
        this.log(`notify ${kind} dropped on ${channel}: rate limit`);
        continue;
      }
      results[channel] = await this._deliver(channel, msg);
      this._bump(results[channel].ok ? 'sent' : 'failed');
      this.log(`notify ${kind} on ${channel}: ${results[channel].ok ? 'ok' : results[channel].error}`);
    }
    const anyOk = Object.values(results).some((r) => r.ok);
    return { status: anyOk ? 'sent' : 'dropped', results };
  }

  async _deliver(channel, msg) {
    try {
      if (channel === 'webhook') return await this._webhook(msg);
      if (channel === 'email') return await this._email(msg);
      return await this._push(msg);
    } catch (e) {
      return { ok: false, error: describe(e) };
    }
  }

  async _post(url, json, headers = {}) {
    const ctl = new AbortController();
    const timer = setTimeout(() => ctl.abort(), 10_000);
    try {
      const res = await this.fetch(url, { method: 'POST', headers: { 'content-type': 'application/json', ...headers }, body: JSON.stringify(json), signal: ctl.signal });
      if (!res.ok) throw Object.assign(new Error(`HTTP ${res.status}`), { status: res.status });
      return res;
    } catch (e) {
      if (ctl.signal.aborted) throw Object.assign(new Error('timed out'), { code: 'TIMEOUT' });
      throw e;
    } finally {
      clearTimeout(timer);
    }
  }

  async _webhook(msg) {
    const url = this.cfg.webhookUrl;
    const format = this.cfg.webhookFormat === 'auto' ? hostKind(url) : this.cfg.webhookFormat;
    const tail = msg.link ? `\n${msg.link}` : '';
    let body;
    if (format === 'discord') body = { content: `**${msg.title}**\n${msg.body}${tail}`.slice(0, 1900) };
    else if (format === 'telegram') body = { text: `${msg.title}\n${msg.body}${tail}`, disable_web_page_preview: true, ...(this.cfg.telegramChatId && !/[?&]chat_id=/.test(url) ? { chat_id: this.cfg.telegramChatId } : {}) };
    else body = { text: `${msg.title}\n${msg.body}${tail}`, title: msg.title, body: msg.body, link: msg.link, screen: msg.screen, kind: msg.kind };
    await retry(() => this._post(url, body), this.retryOpts);
    return { ok: true, format };
  }

  async _email(msg) {
    const url = `${this.cfg.resendUrl.replace(/\/+$/, '')}/emails`;
    const text = `${msg.body}${msg.link ? `\n\n${msg.link}` : ''}\n\nYou get this because notifications are on for your Parapet vault.`;
    // Resend honours an idempotency key, so a retry after a lost response cannot send the email twice.
    const idem = `parapet-${hash(msg.key ?? `${msg.kind}:${msg.title}:${this.clock.now()}`).slice(0, 32)}`;
    await retry(() => this._post(url, { from: this.cfg.emailFrom, to: this.cfg.emailTo, subject: msg.title, text }, { authorization: `Bearer ${this.cfg.resendKey}`, 'idempotency-key': idem }), this.retryOpts);
    return { ok: true };
  }

  _subs() {
    return Object.values(this.store.data.push ?? {});
  }

  async _push(msg) {
    const subs = this._subs();
    if (subs.length === 0) return { ok: false, error: 'no browser or phone has subscribed yet' };
    const v = this.cfg.vapid;
    const payload = JSON.stringify({ title: msg.title, body: msg.body, link: msg.link, screen: msg.screen, tag: msg.key ?? msg.kind });
    let sent = 0;
    let failed = 0;
    let removed = 0;
    for (const sub of subs) {
      try {
        await this.webpush.sendNotification(sub, payload, { vapidDetails: { subject: v.subject, publicKey: v.publicKey, privateKey: v.privateKey }, TTL: 3600, urgency: msg.kind === 'approval_needed' ? 'high' : 'normal', timeout: 10_000, ...this.webpushOptions });
        sent += 1;
      } catch (e) {
        if (e?.statusCode === 404 || e?.statusCode === 410) {
          this.store.data.push && delete this.store.data.push[hash(sub.endpoint)]; // the browser unsubscribed: forget it
          this.store.save();
          removed += 1;
        } else {
          failed += 1;
        }
      }
    }
    return sent > 0 ? { ok: true, sent, failed, removed } : { ok: false, error: removed > 0 ? 'every subscription had expired and was removed' : 'the push service did not accept the message', failed, removed };
  }

  // ------------------------------------------------------------------ endpoints

  subscribe(sub) {
    if (!this.enabled().push) throw new AppError('push_not_enabled', 'Web push is not set up on this engine (the VAPID settings are missing).', { status: 503 });
    const bad = (m) => new AppError('invalid_subscription', m);
    if (!sub || typeof sub !== 'object') throw bad('Send the subscription object the browser gave you.');
    const { endpoint, keys } = sub;
    if (typeof endpoint !== 'string' || endpoint.length > 600 || !isAllowedPushEndpoint(endpoint, this.cfg.allowLocalPush)) throw bad('The endpoint must be a public https URL.');
    if (!keys || typeof keys.p256dh !== 'string' || typeof keys.auth !== 'string' || !b64url.test(keys.p256dh) || !b64url.test(keys.auth) || keys.p256dh.length !== 87 || keys.auth.length < 20 || keys.auth.length > 24) throw bad('The subscription keys (p256dh and auth) are missing or malformed.');
    const all = this.store.data.push ?? {};
    const k = hash(endpoint);
    if (!all[k] && Object.keys(all).length >= 20) throw new AppError('too_many_subscriptions', 'This engine already has 20 subscriptions. Unsubscribe one first.');
    this.store.put('push', k, { endpoint, keys: { p256dh: keys.p256dh, auth: keys.auth }, ...(sub.expirationTime ? { expirationTime: sub.expirationTime } : {}) });
    return { ok: true };
  }

  unsubscribe(endpoint) {
    if (typeof endpoint !== 'string' || endpoint === '') throw new AppError('invalid_request', 'Send {"endpoint": "..."} to unsubscribe.');
    if (this.store.data.push) delete this.store.data.push[hash(endpoint)];
    this.store.save();
    return { ok: true };
  }

  /** POST /api/notify/test: one test message to every enabled channel. Has its own, smaller, rate limit. */
  async test() {
    const on = this.enabled();
    if (!on.webhook && !on.email && !on.push) {
      return { sent: [], failed: [], results: {}, note: 'No channel is enabled. Set NOTIFY_WEBHOOK_URL, or RESEND_API_KEY with NOTIFY_EMAIL_TO and NOTIFY_EMAIL_FROM, or the three VAPID settings.' };
    }
    const { results } = await this._send('test', {}, null, { test: true });
    return {
      sent: Object.entries(results).filter(([, r]) => r.ok).map(([c]) => c),
      failed: Object.entries(results).filter(([, r]) => !r.ok).map(([channel, r]) => ({ channel, error: r.error })),
      results,
    };
  }

  /** Called by the engine when a payment fails. Fire and forget: a notification problem never breaks a payment. */
  onEngineEvent(e) {
    if (e?.kind !== 'tx_failed' || !e.rec) return;
    const r = e.rec;
    Promise.resolve()
      .then(async () => this.notify('tx_failed', { amount: r.amount, payee: r.payee, payeeName: await this.lookupPayee(r.payee), error: r.error ?? undefined }, { key: `tx_failed:${r.recordId}:${r.previous?.length ?? 0}` }))
      .catch((err) => this.log(`notify tx_failed could not be sent: ${describe(err)}`));
  }
}

/** A reason a person can read. Never a response body, a URL or a header. */
function describe(e) {
  if (e?.status) return `HTTP ${e.status}`;
  if (e?.statusCode) return `HTTP ${e.statusCode}`;
  if (e?.code === 'TIMEOUT' || /timed out/i.test(String(e?.message))) return 'timed out';
  if (/^HTTP \d{3}$/.test(String(e?.message))) return e.message;
  return 'could not be delivered';
}

// ------------------------------------------------------------------------------------------------ the watcher

/** Turns vault events and owner state into the five events. Polls, no WebSocket. */
export class NotifyWatcher {
  constructor({ notifier, vaultEvents, vault, logReader, registry = null, engineStore, owners = [], keyExpiryHours = 24, ownerCheckMs = 5 * 60_000, vaultDeployBlock = 0, clock = { now: () => Date.now() }, log = () => {} }) {
    Object.assign(this, { notifier, vaultEvents, vault, logReader, registry, engineStore, owners, keyExpiryHours, ownerCheckMs, vaultDeployBlock, clock, log });
    this.timer = null;
    this.lastOwnerCheck = 0;
    this.agentTopics = [vault.iface.getEvent('AgentSet').topicHash, vault.iface.getEvent('AgentRevoked').topicHash];
  }

  start(intervalMs) {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick().catch((e) => this.log(`notify watcher: ${describe(e)}`)), intervalMs);
    this.timer.unref?.();
  }
  stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  async _names() {
    const map = new Map();
    try {
      for (const r of await this.registry?.registrations() ?? []) map.set(r.payee, r.displayName);
    } catch {
      /* names are optional */
    }
    return map;
  }

  async tick() {
    await this._scanEvents();
    await this.notifier.flushBlocked();
    if (this.clock.now() - this.lastOwnerCheck >= this.ownerCheckMs) {
      this.lastOwnerCheck = this.clock.now();
      await this._scanOwners();
    }
  }

  /** New Pending and Blocked payments since the last look. The first look only sets the starting point: no backfill. */
  async _scanEvents() {
    const rows = await this.vaultEvents.list({ owner: null, reasonNames: BLOCK_REASON, limit: 500 });
    const cursor = this.notifier._get('cursor', null);
    const newest = rows[0];
    if (!cursor) {
      const head = await this.vaultEvents.rpc.getBlockNumber();
      this.notifier._put('cursor', { blockNumber: Math.max(head, newest?.blockNumber ?? 0), logIndex: 1_000_000_000 });
      return;
    }
    const fresh = rows.filter((r) => r.blockNumber > cursor.blockNumber || (r.blockNumber === cursor.blockNumber && r.logIndex > cursor.logIndex)).sort((a, b) => a.blockNumber - b.blockNumber || a.logIndex - b.logIndex);
    if (fresh.length === 0) return;
    const names = await this._names();
    for (const r of fresh) {
      const payeeName = names.get(r.payee) ?? null;
      if (r.status === 'Pending') await this.notifier.notify('approval_needed', { amount: r.amount, payee: r.payee, payeeName }, { key: `approval_needed:${r.receiptId}` });
      else if (r.status === 'Blocked') await this.notifier.notify('payment_blocked', { amount: r.amount, payee: r.payee, payeeName, reason: r.blockReason }, { key: `payment_blocked:${r.txHash}:${r.logIndex}` });
    }
    const last = fresh[fresh.length - 1];
    this.notifier._put('cursor', { blockNumber: last.blockNumber, logIndex: last.logIndex });
  }

  /** Key expiry and low vault balance, for every owner we know about. */
  async _scanOwners() {
    const owners = new Set(this.owners);
    for (const r of this.engineStore.all('payments')) owners.add(r.owner);
    for (const r of await this.vaultEvents.list({ owner: null, reasonNames: BLOCK_REASON, limit: 500 })) owners.add(r.owner);
    const nowS = Math.floor(this.clock.now() / 1000);
    for (const owner of owners) {
      let agents;
      try {
        agents = await this._agents(owner);
      } catch {
        continue; // unreadable now, try again at the next check
      }
      const active = agents.filter((a) => !a.revoked && a.expiry > nowS);
      for (const a of active) {
        const left = a.expiry - nowS;
        if (left <= this.keyExpiryHours * 3600) {
          await this.notifier.notify('key_expiring', { hoursLeft: Math.max(1, Math.round(left / 3600)), agent: a.agent }, { key: `key_expiring:${owner}:${a.agent}:${a.expiry}` });
        }
      }
      if (active.length > 0) {
        let balance;
        try {
          balance = BigInt(await this.vault.balanceOf(owner));
        } catch {
          continue;
        }
        const budget = active.reduce((m, a) => (a.dailyBudget > m ? a.dailyBudget : m), 0n);
        const lows = this.notifier._get('low', {});
        const st = lows[owner] && typeof lows[owner] === 'object' ? lows[owner] : { low: false, episode: 0 };
        const isLow = balance < budget;
        if (isLow && !st.low) {
          st.low = true;
          st.episode += 1; // each time the balance drops under the budget is its own episode, so it alerts once per drop
          await this.notifier.notify('vault_low', { balance: balance.toString(), dailyBudget: budget.toString() }, { key: `vault_low:${owner}:${st.episode}` });
        } else if (!isLow && st.low) st.low = false; // refilled: armed again
        lows[owner] = st;
        this.notifier._put('low', lows);
      }
    }
  }

  async _agents(owner) {
    const r = await this.logReader.read({ address: this.vault.address, topics: [this.agentTopics, zeroPadValue(getAddress(owner), 32)], fromBlock: this.vaultDeployBlock, toBlock: 'latest' });
    const by = new Map();
    for (const l of sortLogs(r.logs)) {
      const p = this.vault.iface.parseLog({ topics: [...l.topics], data: l.data });
      if (!p) continue;
      const agent = getAddress(p.args.agent);
      if (p.name === 'AgentSet') by.set(agent, { agent, dailyBudget: BigInt(p.args.dailyBudget), expiry: Number(p.args.expiry), revoked: by.get(agent)?.revoked ?? false });
      else if (p.name === 'AgentRevoked') by.set(agent, { ...(by.get(agent) ?? { agent, dailyBudget: 0n, expiry: 0 }), revoked: true });
    }
    return [...by.values()];
  }
}

