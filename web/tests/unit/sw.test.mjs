// sw.js: push shows a notification, a tap opens the right screen. Run in Node against a fake worker scope.
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const src = fs.readFileSync(path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../sw.js'), 'utf8');
const SCOPE = 'https://app.test/web/';
function worker(clientsList = []) {
  const handlers = {}, shown = [], opened = [], nav = [], focused = [];
  const self = {
    registration: { scope: SCOPE, showNotification: (title, opts) => { shown.push({ title, opts }); return Promise.resolve(); } },
    clients: { matchAll: () => Promise.resolve(clientsList.map(c => ({ url: c.url, navigate: u => { nav.push(u); return Promise.resolve(); }, focus: () => { focused.push(c.url); return Promise.resolve(); } }))), openWindow: u => { opened.push(u); return Promise.resolve(); } },
    addEventListener: (t, f) => { handlers[t] = f; }
  };
  vm.runInNewContext(src, { self, Promise });
  const fire = async (type, ev) => { const ps = []; ev.waitUntil = p => ps.push(p); handlers[type](ev); await Promise.all(ps); };
  return { handlers, shown, opened, nav, focused, push: (d, raw) => fire('push', { data: d === undefined ? null : { json: () => { if (raw) throw new Error('bad json'); return d; }, text: () => 'plain words' } }), click: (data) => { const closed = []; return fire('notificationclick', { notification: { close: () => closed.push(1), data } }).then(() => closed.length); } };
}

test('the worker does only push and click: no fetch handler, nothing cached, nothing intercepted', () => {
  const w = worker();
  assert.deepEqual(Object.keys(w.handlers).sort(), ['notificationclick', 'push']);
  assert.ok(!/caches\.|fetch\(|importScripts|skipWaiting/.test(src));
});

test('a push shows a notification with the engine\'s words, and each screen name maps to its screen (engine/API.md payload)', async () => {
  const map = { queue: '#/queue', activity: '#/receipts', agents: '#/rules', vault: '#/rules', notifications: '#/notifications' };
  for (const [screen, hash] of Object.entries(map)) {
    const w = worker(); await w.push({ title: 'T ' + screen, body: 'B ' + screen, link: 'https://app.example/' + screen, screen, tag: 'tag-' + screen });
    assert.equal(w.shown.length, 1); assert.equal(w.shown[0].title, 'T ' + screen);
    assert.deepEqual(JSON.parse(JSON.stringify(w.shown[0].opts)), { body: 'B ' + screen, tag: 'tag-' + screen, data: { url: hash } }, screen);
  }
});

test('the full link in a push is never followed, and an outside address cannot pick the screen; older event names still map', async () => {
  let w = worker(); await w.push({ screen: 'queue', link: 'https://evil.test/steal', title: 'x', body: 'y' }); assert.equal(w.shown[0].opts.data.url, '#/queue');
  w = worker(); await w.push({ screen: 'activity', url: 'https://evil.test/steal', title: 'x' }); assert.equal(w.shown[0].opts.data.url, '#/receipts', 'only an in-app #/ address is honoured');
  w = worker(); await w.push({ url: '#/shield', title: 'x' }); assert.equal(w.shown[0].opts.data.url, '#/shield');
  for (const [event, hash] of Object.entries({ approval_needed: '#/queue', payment_blocked: '#/receipts', key_expiring: '#/rules', vault_low: '#/rules', tx_failed: '#/receipts' })) { w = worker(); await w.push({ event, title: 't' }); assert.equal(w.shown[0].opts.data.url, hash, event); assert.equal(w.shown[0].opts.tag, event); }
  w = worker(); await w.push({ screen: 'nowhere', title: 't' }); assert.equal(w.shown[0].opts.data.url, '#/queue', 'an unknown screen falls back to the Queue');
});

test('empty, missing or unreadable payloads still show something plain', async () => {
  let w = worker(); await w.push({}); assert.deepEqual([w.shown[0].title, w.shown[0].opts.data.url, w.shown[0].opts.tag], ['Parapet', '#/queue', 'parapet']);
  w = worker(); await w.push(undefined); assert.equal(w.shown[0].title, 'Parapet');
  w = worker(); await w.push({}, true); assert.equal(w.shown[0].opts.body, 'plain words', 'unreadable JSON falls back to the text');
});

test('a tap on the notification opens the Queue: navigates and focuses an open window, otherwise opens one', async () => {
  let w = worker([{ url: 'https://other.test/page' }, { url: SCOPE + 'index.html#/home' }]);
  assert.equal(await w.click({ url: '#/queue' }), 1, 'the notification is closed');
  assert.deepEqual(w.nav, [SCOPE + 'index.html#/queue']); assert.deepEqual(w.focused, [SCOPE + 'index.html#/home']); assert.deepEqual(w.opened, []);
  w = worker([{ url: 'https://other.test/page' }]); await w.click({ url: '#/queue' });
  assert.deepEqual(w.opened, [SCOPE + 'index.html#/queue'], 'a window outside the app scope is never reused'); assert.deepEqual(w.nav, []);
  w = worker([]); await w.click(undefined); assert.deepEqual(w.opened, [SCOPE + 'index.html#/queue'], 'with no data the Queue is the default');
  w = worker([]); await w.click({ url: '#/rules' }); assert.deepEqual(w.opened, [SCOPE + 'index.html#/rules']);
});
