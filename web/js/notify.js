/* Notifications on this device. Permission is asked only after a tap, never on load. Push needs the engine (engine/API.md):
   GET /api/notify/config, POST and DELETE /api/notify/subscribe, POST /api/notify/test. Without the engine, or on the hosted demo,
   everything is labelled Simulated and the test shows a notification from this page only. */
(function (root) {
  'use strict';
  var N = {};
  N.supported = function () { return typeof root.Notification !== 'undefined' && 'serviceWorker' in root.navigator; };
  N.permission = function () { return typeof root.Notification === 'undefined' ? 'unsupported' : root.Notification.permission; };
  /* A service worker needs https or localhost. A file:// page counts as a secure context in some browsers but cannot register one. */
  N.secure = function () { var l = root.location; return root.isSecureContext === true && (l.protocol === 'https:' || /^(localhost|127\.0\.0\.1|\[::1\])$/.test(l.hostname)); };
  N.isIOS = function () { return /iPad|iPhone|iPod/.test(root.navigator.userAgent) || (root.navigator.platform === 'MacIntel' && root.navigator.maxTouchPoints > 1); };
  N.standalone = function () { return (root.matchMedia && root.matchMedia('(display-mode: standalone)').matches) || root.navigator.standalone === true; };

  function key(b64) {
    var pad = '='.repeat((4 - b64.length % 4) % 4), raw = root.atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  N.register = function () { return root.navigator.serviceWorker.register('sw.js'); };
  N.ready = function (reg) { return root.navigator.serviceWorker.ready.then(function () { return reg; }); };

  /* Called from a button tap. Asks for permission once, registers the worker, subscribes, tells the engine. */
  N.enable = function (backend, vapidPublicKey) {
    return root.Notification.requestPermission().then(function (p) {
      if (p !== 'granted') return { ok: false, permission: p };
      return N.register().then(N.ready).then(function (reg) { return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(vapidPublicKey) }); })
        .then(function (sub) { return backend.notifySubscribe(sub.toJSON ? sub.toJSON() : sub).then(function () { return { ok: true, permission: p }; }); });
    });
  };
  N.disable = function (backend) {
    return N.register().then(N.ready).then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) {
      var endpoint = sub && sub.endpoint; return (sub ? sub.unsubscribe() : Promise.resolve()).then(function () { return backend.notifyUnsubscribe(endpoint); });
    });
  };
  /* A notification shown by this page only. Called from a tap. */
  N.local = function (title, body, screen) {
    var ask = root.Notification.permission === 'default' ? root.Notification.requestPermission() : Promise.resolve(root.Notification.permission);
    return ask.then(function (p) {
      if (p !== 'granted') return { shown: false, permission: p };
      return N.register().then(N.ready).then(function (reg) { return reg.showNotification(title, { body: body, tag: 'parapet-test', data: { url: '#/' + (screen || 'queue') } }); }).then(function () { return { shown: true, permission: p }; });
    });
  };
  root.Notify = N;
})(window);
