/* Service worker for Parapet. It does two things and nothing else: show a notification when the engine sends a push,
   and open the right screen when the notification is tapped. It caches nothing and never touches a request. */
'use strict';
var SCREEN = { approval_needed: '#/queue', payment_blocked: '#/receipts', key_expiring: '#/rules', vault_low: '#/rules', tx_failed: '#/receipts' };

function dataOf(event) {
  try { return event.data ? event.data.json() : {}; } catch (e) { return { body: event.data && event.data.text ? event.data.text() : '' }; }
}
function hashFor(d) { return d.url && String(d.url).charAt(0) === '#' ? d.url : (SCREEN[d.event] || '#/queue'); }
function appUrl(hash) { return self.registration.scope + 'index.html' + hash; }

self.addEventListener('push', function (event) {
  var d = dataOf(event);
  event.waitUntil(self.registration.showNotification(d.title || 'Parapet', { body: d.body || '', tag: d.tag || d.event || 'parapet', data: { url: hashFor(d) } }));
});

self.addEventListener('notificationclick', function (event) {
  event.notification.close();
  var url = appUrl((event.notification.data && event.notification.data.url) || '#/queue');
  event.waitUntil(self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then(function (list) {
    for (var i = 0; i < list.length; i++) {
      var c = list[i];
      if (c.url.indexOf(self.registration.scope) === 0 && 'focus' in c) return (c.navigate ? c.navigate(url) : Promise.resolve()).then(function () { return c.focus(); });
    }
    return self.clients.openWindow ? self.clients.openWindow(url) : null;
  }));
});
