/* App shell: hash router, theme toggle, header state. Screens register themselves with
   App.register(id, { title, render(container) }). render may return a cleanup function. */
(function (root) {
  'use strict';

  var ROUTES = [
    { id: 'home', label: 'Home', icon: 'home' },
    { id: 'queue', label: 'Queue', icon: 'queue' },
    { id: 'receipts', label: 'Receipts', icon: 'receipts' },
    { id: 'rules', label: 'Rules', icon: 'rules' },
    { id: 'shield', label: 'Shield', icon: 'shield' },
    { id: 'redteam', label: 'Red team', icon: 'redteam' }
  ];
  var EXTRA = ['connect'];
  var views = {};
  var cleanup = null;
  var badges = {};
  var App = { views: views, wallet: null, cfg: root.PARAPET_CONFIG };

  App.register = function (id, view) { views[id] = view; };

  App.setBadge = function (id, n) { badges[id] = n; paintNav(); };

  function routeId() {
    var h = (root.location.hash || '').replace(/^#\/?/, '').split('?')[0];
    return (views[h] || ROUTES.some(function (r) { return r.id === h; }) || EXTRA.indexOf(h) >= 0) ? h : 'home';
  }

  function paintNav() {
    var cur = routeId(); if (cur === 'payee') cur = 'rules';
    [].forEach.call(document.querySelectorAll('.tabs a'), function (a) {
      var r = ROUTES.filter(function (x) { return x.id === a.getAttribute('data-route'); })[0];
      var b = badges[r.id];
      a.innerHTML = '<span class="ico-wrap">' + UI.icon(r.icon) + (r.id === 'queue' && b ? '<span class="pip" aria-hidden="true"></span>' : '') + '</span><span>' + r.label + (b ? ' <span class="badge">' + b + '</span>' : '') + '</span>';
      if (r.id === cur) a.setAttribute('aria-current', 'page'); else a.removeAttribute('aria-current');
      a.setAttribute('aria-label', r.label + (b ? ', ' + b + ' waiting' : ''));
    });
  }

  function placeholder(id) {
    return {
      title: id,
      render: function (el) {
        el.innerHTML = '<h1>' + UI.esc(id.charAt(0).toUpperCase() + id.slice(1)) + '</h1>' +
          '<p class="muted">This screen is not built yet.</p>';
      }
    };
  }

  var first = true;
  function render() {
    var id = routeId();
    var el = document.getElementById('view');
    if (typeof cleanup === 'function') { try { cleanup(); } catch (e) { /* ignore */ } }
    cleanup = null;
    var v = views[id] || placeholder(id);
    el.innerHTML = '';
    document.title = (v.title || id) + ' - Parapet';
    var out = v.render(el, App);
    if (typeof out === 'function') cleanup = out;
    paintNav();
    if (!first) { el.focus({ preventScroll: true }); root.scrollTo(0, 0); }
    first = false;
  }

  /* theme: follows the system, manual switch kept in memory only (no storage) */
  function effectiveDark() {
    var t = document.documentElement.getAttribute('data-theme');
    if (t) return t === 'dark';
    return !!(root.matchMedia && root.matchMedia('(prefers-color-scheme: dark)').matches);
  }
  function paintTheme() {
    var b = document.getElementById('theme-btn');
    var dark = effectiveDark();
    b.innerHTML = UI.icon(dark ? 'sun' : 'moon');
    b.setAttribute('aria-pressed', String(dark));
    b.setAttribute('aria-label', dark ? 'Switch to light theme' : 'Switch to dark theme');
  }

  App.paintWallet = function () {
    var chip = document.getElementById('wallet-chip');
    if (App.wallet && App.wallet.address) {
      var a = App.wallet.address;
      chip.textContent = a.slice(0, 6) + '...' + a.slice(-4);
      chip.setAttribute('aria-label', 'Wallet ' + a + ', open wallet screen');
    } else {
      chip.textContent = 'Connect wallet';
      chip.removeAttribute('aria-label');
    }
    if (App.paintBanner) App.paintBanner();
  };

  /* ---- engine reachability and the read only view ----
     Live mode needs the engine only for agent runs, the red team and the payee name check. If it does not answer,
     the app says so in words and keeps showing what the chain can tell it. Owner actions still go through the wallet. */
  App.engine = { up: null };
  App.checkEngine = function () {
    if (App.cfg.mode !== 'live' || !root.Api || !root.Api.backend) return Promise.resolve(true);
    var timeout = new Promise(function (res) { setTimeout(function () { res('down'); }, 4000); });
    return Promise.race([root.Api.backend.health().then(function () { return 'up'; }, function () { return 'down'; }), timeout]).then(function (r) { App.engine.up = r === 'up'; paintBanner(); return App.engine.up; });
  };
  function paintBanner() {
    var b = document.getElementById('mode-banner'), pill = document.getElementById('ro-pill'), down = App.engine.up === false;
    var viewing = App.cfg.mode === 'live' && !(App.wallet && App.wallet.address) && App.cfg.viewOwner;
    pill.hidden = !down;
    if (!down && !viewing) { b.hidden = true; b.innerHTML = ''; return; }
    var q = root.location.search, proof = 'proof.html' + q;
    b.innerHTML = (down ? '<p><strong>Read only.</strong> The engine at ' + UI.esc(App.cfg.engineUrl) + ' is not reachable, so the agent, the red team and the payee name check are off. Balances, rules and receipts are read from the chain. Your wallet can still approve, reject and revoke. <button class="btn" type="button" id="retry-engine">Check again</button> <a class="small" href="' + UI.esc(proof) + '">Open the proof page</a></p>' : '') +
      (viewing ? '<p>You are viewing the vault of ' + UI.esc(App.cfg.viewOwner.slice(0, 6) + '...' + App.cfg.viewOwner.slice(-4)) + ' without a wallet. Connect the owner\'s wallet to approve, reject, revoke or deposit.</p>' : '');
    b.hidden = false;
    var r = document.getElementById('retry-engine');
    if (r) r.onclick = function () { r.disabled = true; App.checkEngine().then(function () { if (root.Store) root.Store.load(); }); };
  }
  App.paintBanner = paintBanner;
  App.rerender = render;

  function start() {
    document.getElementById('demo-pill').hidden = App.cfg.mode !== 'mock';
    document.getElementById('theme-btn').addEventListener('click', function () {
      document.documentElement.setAttribute('data-theme', effectiveDark() ? 'light' : 'dark');
      paintTheme();
    });
    if (root.matchMedia) {
      var mq = root.matchMedia('(prefers-color-scheme: dark)');
      var onChange = function () { paintTheme(); };
      if (mq.addEventListener) mq.addEventListener('change', onChange);
    }
    paintTheme();
    App.paintWallet();
    if (root.Wallet) root.Wallet.init();
    App.checkEngine(); paintBanner();
    root.addEventListener('hashchange', render);
    render();
  }

  root.App = App;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(window);
