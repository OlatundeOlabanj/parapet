/* Notifications screen: what you will be told, which channels the engine has on, this device, and a test button.
   Permission is asked only after a tap, never when the page loads. */
(function (root) {
  'use strict';
  var UI = root.UI, Api = root.Api, N = root.Notify;
  var EVENTS = ['A payment is waiting for your approval.', 'Payments were blocked. You get one message every 10 minutes at most.', 'Your agent key will expire in 24 hours.', 'The vault holds less than the daily budget.', 'A payment transaction failed.'];
  var PERM = { granted: ['ok', 'Allowed on this device'], denied: ['stop', 'Blocked in your browser settings'], default: ['idle', 'Not asked yet'], unsupported: ['idle', 'This browser cannot show notifications'] };

  function render(el) {
    var b = Api.backend, cfg = null, cfgErr = null, subscribed = false;
    el.innerHTML = '<h1>Notifications</h1><p class="muted">Get told when the agent needs you, on your phone or computer. Messages go only to you.</p><div id="nbox" class="stack"></div>';
    var box = el.querySelector('#nbox');

    function paint() {
      var perm = N.permission(), pw = PERM[perm] || PERM.default, simulated = !!(cfg && cfg.simulated);
      var ch = cfg && cfg.channels || {}, word = function (on) { return cfgErr || !cfg ? UI.status('idle', 'Unknown') : on ? UI.status('ok', 'On') : UI.status('idle', 'Off'); };
      var why = '';
      if (!N.supported()) why = 'This browser cannot show notifications.';
      else if (!N.secure()) why = 'Notifications need the app opened from an https address (or localhost), not from a file.';
      else if (cfgErr) why = 'The engine is not reachable, so push cannot be set up now.';
      else if (simulated) why = 'Simulated: the demo has no engine, so push is off. The test below shows a notification from this page only.';
      else if (!cfg || !cfg.vapidPublicKey || !ch.push) why = 'Push is not set up on the engine.';
      else if (perm === 'denied') why = 'Notifications are blocked in your browser settings. Change that there, then come back.';
      var canEnable = !why && !subscribed;
      box.innerHTML =
        '<section class="card"><h2>What you will be told</h2><ul class="list">' + EVENTS.map(function (e) { return '<li class="small">' + UI.esc(e) + '</li>'; }).join('') + '</ul></section>' +
        '<section class="card" id="nchan"><div class="row"><h2>Channels on the engine</h2>' + (simulated ? '<span class="pill">Simulated</span>' : '') + '</div>' +
        '<div class="row"><span>Webhook (Telegram or Discord)</span>' + word(ch.webhook) + '</div><div class="row"><span>Email</span>' + word(ch.email) + '</div><div class="row"><span>Push to a device</span>' + word(ch.push) + '</div>' +
        (cfgErr ? '<p class="small err" role="alert">' + UI.esc(cfgErr) + '</p>' : '') + '</section>' +
        '<section class="card" id="ndev"><h2>This device</h2><p>' + UI.status(pw[0], pw[1]) + (subscribed ? ' ' + UI.status('ok', 'Push is on') : '') + '</p>' +
        (subscribed ? '<button class="btn block" type="button" id="ndisable">Turn off notifications on this device</button>' : '<button class="btn primary block" type="button" id="nenable"' + (canEnable ? '' : ' disabled') + '>Turn on notifications on this device</button>') +
        (why && !subscribed ? '<p class="small muted" id="nwhy">' + UI.esc(why) + '</p>' : '') +
        '<p class="small" id="nios">' + (N.isIOS() && !N.standalone() ? '<strong>You are on an iPhone or iPad.</strong> ' : '') + 'On iPhone and iPad, push works only after you tap Share, then Add to Home Screen, and open Parapet from that icon.</p></section>' +
        '<section class="card"><h2>Test</h2><p class="small muted">' + (simulated || cfgErr ? 'This shows a notification from this page only. Nothing is sent by the engine.' : 'Sends one test message to every channel that is on.') + '</p><button class="btn block" type="button" id="ntest">Send a test notification</button><div id="nres" class="small section" aria-live="polite"></div></section>';
      var en = box.querySelector('#nenable'); if (en) en.onclick = enable;
      var di = box.querySelector('#ndisable'); if (di) di.onclick = disable;
      box.querySelector('#ntest').onclick = test;
    }
    function enable() {
      N.enable(b, cfg.vapidPublicKey).then(function (r) { subscribed = !!r.ok; if (!r.ok) UI.toast(r.permission === 'denied' ? 'Notifications are blocked in your browser settings.' : 'Notifications were not turned on.', 6000); else UI.toast('Notifications are on for this device.'); paint(); }).catch(function (e) { UI.toast('Could not turn notifications on: ' + ((e && e.message) || 'unknown error'), 7000); paint(); });
    }
    function disable() { N.disable(b).then(function () { subscribed = false; UI.toast('Notifications are off for this device.'); paint(); }).catch(function (e) { UI.toast('Could not turn them off: ' + ((e && e.message) || 'unknown error'), 7000); }); }
    function local(res) {
      return N.local('Parapet test', 'A payment of 0.25 tUSD8 to Acme Data Ltd is waiting for your approval.', 'queue').then(function (r) { res.innerHTML = r.shown ? UI.status('wait', 'Simulated') + ' A notification was shown by this page. Nothing was sent by the engine.' : '<span class="err">No notification was shown: permission is ' + UI.esc(r.permission) + '.</span>'; });
    }
    function test() {
      var res = box.querySelector('#nres'); res.textContent = 'Sending...';
      if (!cfg || cfg.simulated || cfgErr) return local(res).catch(function (e) { res.innerHTML = '<span class="err">' + UI.esc((e && e.message) || 'The test failed.') + '</span>'; });
      b.notifyTest().then(function (r) {
        var names = function (x) { return Array.isArray(x) ? x.map(function (i) { return typeof i === 'string' ? [i, ''] : [i.channel || i.name || '?', i.reason || i.error || '']; }) : Object.keys(x || {}).map(function (k) { return [k, typeof x[k] === 'string' ? x[k] : '']; }); };
        var sent = names(r && r.sent), failed = names(r && r.failed);
        res.innerHTML = sent.length || failed.length ? sent.map(function (s) { return '<div>' + UI.status('ok', 'Sent') + ' ' + UI.esc(s[0]) + '</div>'; }).concat(failed.map(function (f) { return '<div>' + UI.status('stop', 'Not sent') + ' ' + UI.esc(f[0]) + (f[1] ? ', ' + UI.esc(f[1]) : '') + '</div>'; })).join('') : 'The engine answered, but no channel is on.';
      }, function (e) { res.innerHTML = '<span class="err">The test could not run: ' + UI.esc((e && e.message) || 'no answer') + '</span>'; });
    }
    paint();
    var p = b && b.notifyConfig ? b.notifyConfig() : Promise.reject(new Error('No data source.'));
    p.then(function (c) { cfg = c; }, function (e) { cfgErr = (e && e.message) || 'The engine did not answer.'; }).then(function () {
      if (N.supported() && N.secure() && root.navigator.serviceWorker.getRegistration) return root.navigator.serviceWorker.getRegistration().then(function (reg) { return reg ? reg.pushManager.getSubscription() : null; }).then(function (sub) { subscribed = !!sub; });
    }).catch(function () { /* no registration yet */ }).then(paint);
  }

  root.App.register('notifications', { title: 'Notifications', render: render });
})(window);
