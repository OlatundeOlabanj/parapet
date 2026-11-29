/* "Try an attack": five buttons. Demo mode plays a short animation (a payment line hits the wall, particles, a seal with the
   reason) and says the reason in plain words, always labelled Demo. Live or hosted mode never fakes anything: it shows the newest
   REAL blocked payment with that reason, read from the vault's events, with its explorer link. */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI, Api = root.Api, cfg = root.PARAPET_CONFIG;
  var ATTACKS = [
    { id: 'prompt_injection', title: 'Prompt injection', reason: 'PayeeNotAllowed' },
    { id: 'overspend', title: 'Overspend', reason: 'ExceedsPerPaymentCap' },
    { id: 'wrong_payee', title: 'Wrong payee', reason: 'PayeeNameMismatch' },
    { id: 'expired_key', title: 'Expired key', reason: 'AgentExpired' },
    { id: 'replay', title: 'Replay', reason: 'DuplicateKey' }
  ];
  var LABEL = { PayeeNotAllowed: 'NOT ALLOWED', ExceedsPerPaymentCap: 'OVER CAP', PayeeNameMismatch: 'NAME MISMATCH', AgentExpired: 'KEY EXPIRED', DuplicateKey: 'REPLAYED' };

  function reduced() { return root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches; }

  /* Newest real blocked payment for each reason, read once from the chain (live and hosted mode only). */
  var realCache = null;
  function loadReal() {
    if (realCache) return realCache;
    realCache = root.ChainView.open(cfg, false).then(function (src) {
      var sc = src.scanner(), found = {}, pages = 0;
      function enough() { return ATTACKS.every(function (a) { return found[a.reason]; }); }
      function next() {
        if (enough() || pages >= 8) return found;
        pages++;
        return sc.next().then(function (r) {
          r.events.forEach(function (e) { if (e.name === 'PaymentBlocked' && e.args && !found[e.args.reason]) found[e.args.reason] = e; });
          return r.done ? found : next();
        });
      }
      return next();
    });
    realCache.catch(function () { realCache = null; });
    return realCache;
  }

  function stageHtml() {
    return '<div class="stage" aria-hidden="true"><i class="pline"></i><i class="wallbar"></i><span class="parts">' +
      [0, 1, 2, 3, 4, 5, 6, 7].map(function (n) { return '<b style="--a:' + (n * 45) + 'deg"></b>'; }).join('') + '</span><span class="seal"></span></div>';
  }

  function mount(box, opts) {
    var compact = !!(opts && opts.compact), demo = cfg.mode === 'mock';
    if (!box) return function () {};
    box.innerHTML = '<section class="atk card' + (compact ? ' compact' : '') + '" aria-labelledby="atk-h-' + (compact ? 'c' : 'f') + '">' +
      '<div class="atk-head"><h2 id="atk-h-' + (compact ? 'c' : 'f') + '" class="meter-label">Try an attack</h2><span class="pill">' + (demo ? 'Demo' : 'Real transactions') + '</span></div>' +
      (compact ? '' : '<p class="small muted">' + (demo ? 'Fire one at the wall. In this demo nothing leaves your browser and nothing is sent to a chain.' : 'Pick an attack. This shows the newest real blocked payment with that reason, read from the vault on the testnet.') + '</p>') +
      '<div class="filters atk-btns" role="group" aria-label="Attacks">' + ATTACKS.map(function (a) { return '<button class="btn" type="button" data-atk="' + UI.esc(a.id) + '">' + UI.esc(a.title) + '</button>'; }).join('') + '</div>' +
      stageHtml() + '<div class="atk-out" aria-live="polite"></div></section>';
    var stage = box.querySelector('.stage'), out = box.querySelector('.atk-out'), btns = box.querySelectorAll('[data-atk]');
    var timers = [], alive = true;
    function clear() { timers.forEach(clearTimeout); timers = []; }
    function later(fn, ms) { timers.push(setTimeout(fn, ms)); }

    function play(a) {
      clear(); stage.className = 'stage'; void stage.offsetWidth;
      var seal = stage.querySelector('.seal'); seal.textContent = LABEL[a.reason] || a.reason;
      if (reduced()) { stage.classList.add('sealed'); return; }
      stage.classList.add('go');
      later(function () { stage.classList.add('hit'); }, 520);
      later(function () { stage.classList.add('sealed'); }, 760);
    }

    function say(a, e) {
      var why = '<p><strong>' + UI.esc(a.title) + '</strong>: ' + UI.esc(Core.messageFor(a.reason)) + '</p>';
      if (demo) { out.innerHTML = why + '<p class="small muted"><span class="pill">Demo</span> The vault records this reason as <span class="num">' + UI.esc(a.reason) + '</span>. Nothing was sent.</p>'; return; }
      if (!e) { out.innerHTML = why + '<p class="small muted">No blocked payment with this reason was found in the blocks read. The proof page reads the whole history.</p>'; return; }
      out.innerHTML = why + '<p class="small">' + UI.status('stop', 'Blocked on chain') + ' ' + UI.esc(Core.formatTime(e.time)) + ' <a href="' + UI.esc(Core.explorerTx(cfg.chain.explorer, e.txHash)) + '" target="_blank" rel="noopener"><span class="num addr">' + UI.esc(Core.shortHex(e.txHash, 10, 6)) + '</span>' + UI.icon('external') + '<span class="sr"> opens the explorer</span></a></p>';
    }

    box.addEventListener('click', function (ev) {
      var b = ev.target.closest && ev.target.closest('[data-atk]'); if (!b) return;
      var a = ATTACKS.filter(function (x) { return x.id === b.getAttribute('data-atk'); })[0];
      Array.prototype.forEach.call(btns, function (x) { x.setAttribute('aria-pressed', x === b ? 'true' : 'false'); });
      play(a);
      if (demo) { later(function () { say(a); }, reduced() ? 0 : 780); return; }
      out.innerHTML = '<p class="muted">Reading the vault...</p>';
      loadReal().then(function (found) { if (alive) say(a, found[a.reason]); }, function () { if (alive) out.innerHTML = '<p class="err">The chain did not answer. Open the <a href="proof.html' + UI.esc(root.location.search) + '">proof page</a> and try again.</p>'; });
    });
    return function () { alive = false; clear(); };
  }

  root.AttackStrip = { mount: mount, ATTACKS: ATTACKS };
})(window);
