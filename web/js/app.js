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
      a.innerHTML = UI.icon(r.icon) + '<span>' + r.label + (b ? ' <span class="badge">' + b + '</span>' : '') + '</span>';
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
  };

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
    root.addEventListener('hashchange', render);
    render();
  }

  root.App = App;
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(window);
