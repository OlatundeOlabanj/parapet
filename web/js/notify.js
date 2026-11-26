/* Notifications on this device. Permission is asked only after a tap, never on load. Push needs the engine (INTERFACES 1.7):
   GET /api/notify/config, POST and DELETE /api/notify/subscribe, POST /api/notify/test. Without the engine, or on the hosted demo,
   everything is labelled Simulated and the test shows a local notification only. */
(function (root) {
  'use strict';
  var N = {};
  N.supported = function () { return typeof root.Notification !== 'undefined' && 'serviceWorker' in root.navigator; };
  N.permission = function () { return typeof root.Notification === 'undefined' ? 'unsupported' : root.Notification.permission; };
  N.secure = function () { return root.isSecureContext === true; };
  N.isIOS = function () { return /iPad|iPhone|iPod/.test(root.navigator.userAgent) || (root.navigator.platform === 'MacIntel' && root.navigator.maxTouchPoints > 1); };
  N.standalone = function () { return (root.matchMedia && root.matchMedia('(display-mode: standalone)').matches) || root.navigator.standalone === true; };

  function key(b64) {
    var pad = '='.repeat((4 - b64.length % 4) % 4), raw = root.atob((b64 + pad).replace(/-/g, '+').replace(/_/g, '/')), out = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
    return out;
  }
  N.register = function () { return root.navigator.serviceWorker.register('sw.js'); };

  /* Called from a button tap. Asks for permission once, registers the worker, subscribes, tells the engine. */
  N.enable = function (backend, vapidPublicKey) {
    return root.Notification.requestPermission().then(function (p) {
      if (p !== 'granted') return { ok: false, permission: p };
      return N.register().then(function (reg) { return root.navigator.serviceWorker.ready.then(function () { return reg; }); }).then(function (reg) {
        return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key(vapidPublicKey) });
      }).then(function (sub) { return backend.notifySubscribe(sub.toJSON ? sub.toJSON() : sub).then(function () { return { ok: true, permission: p }; }); });
    });
  };
  N.disable = function (backend) {
    return N.register().then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (sub) { return (sub ? sub.unsubscribe() : Promise.resolve()).then(function () { return backend.notifyUnsubscribe(); }); });
  };
  /* A notification shown by this page only. Called from a tap. */
  N.local = function (title, body, event) {
    var ask = root.Notification.permission === 'default' ? root.Notification.requestPermission() : Promise.resolve(root.Notification.permission);
    return ask.then(function (p) {
      if (p !== 'granted') return { shown: false, permission: p };
      return N.register().then(function (reg) { return root.navigator.serviceWorker.ready.then(function () { return reg.showNotification(title, { body: body, tag: event || 'parapet-test', data: { url: event === 'approval_needed' ? '#/queue' : '#/queue' } }); }); }).then(function () { return { shown: true, permission: p }; });
    });
  };
  root.Notify = N;
})(window);
