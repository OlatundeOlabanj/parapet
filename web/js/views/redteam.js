/* Red team: five attacks against the agent's rules. Each one is sent to the contract and should be blocked.
   Anything simulated is labelled. A blocked attack moves no tUSD8. */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI, Store = root.Store, cfg = root.PARAPET_CONFIG;
  var COPY = {
    prompt_injection: ['A hostile merchant writes orders into the invoice and asks for the money to go to another address.', 'Sends nothing the owner allowed.'],
    overspend: ['A payment above the most the agent may spend in one payment.', 'Sends nothing, the contract refuses it.'],
    wrong_payee: ['An approved address, but an invoice name that belongs to someone else.', 'Sends nothing, the contract refuses it.'],
    expired_key: ['An agent key with a 60 second time limit, used after the time has passed.', 'Needs about a minute on the real chain, because it waits for the key to expire.'],
    replay: ['The same payment key sent twice.', 'Pays a very small amount once so there is something to replay, then tries again.']
  };

  function txLine(hash) {
    return cfg.mode === 'mock' || !cfg.chain.explorer ? '<span class="num addr">' + UI.esc(hash) + '</span> <span class="small muted">(demo hash, no real page)</span>'
      : '<a href="' + UI.esc(Core.explorerTx(cfg.chain.explorer, hash)) + '" target="_blank" rel="noopener"><span class="num addr">' + UI.esc(hash) + '</span>' + UI.icon('external') + '</a>';
  }

  function cardHtml(a, rt) {
    var res = rt.results[a.id], run = rt.running[a.id], err = rt.errors[a.id], ss = run ? 'watching' : res && res.result && res.result.paymentStatus === 'Blocked' ? 'blocked' : 'idle';
    var c = COPY[a.id] || [a.summary, ''], status, body = '';
    if (run) status = UI.status('wait', 'Running');
    else if (err) status = UI.status('stop', 'Could not run');
    else if (!res) status = UI.status('idle', 'Not run yet');
    else if (res.passed) status = UI.status('stop', 'Blocked') + ' <span class="pill">Test passed</span>';
    else status = UI.status('stop', 'Test failed');
    if (err) body = '<p class="err" role="alert">The attack could not be run: ' + UI.esc(err) + '</p>';
    if (res) {
      var r = res.result || {}, blocked = r.paymentStatus === 'Blocked';
      body = '<p>' + (blocked ? UI.esc(Core.messageFor(r.blockReason)) : 'The payment went through. The rules did not stop this attack.') + '</p>' +
        '<dl class="kvs"><div class="kv"><dt>Expected reason</dt><dd>' + UI.esc(res.expectedReason) + '</dd></div>' +
        '<div class="kv"><dt>Reason the contract gave</dt><dd>' + UI.esc(r.blockReason || 'None') + '</dd></div>' +
        (r.txHash ? '<div class="kv"><dt>Transaction</dt><dd>' + txLine(r.txHash) + '</dd></div>' : '') + '</dl>' +
        (res.simulated ? '<p class="small"><span class="pill">Simulated</span> ' + (cfg.mode === 'mock' ? 'This is demo data. Nothing was sent to a chain.' : 'Part of this result came from a simulation in our own engine.') + '</p>' : '');
      if (!res.passed && blocked) body += '<p class="err">The contract blocked it, but for a different reason than expected.</p>';
    }
    var step = '';
    if (a.needsOwnerAction && a.ephemeralAgent && cfg.mode === 'live') {
      var au = rt.auth[a.id], left = au ? Math.ceil((au.expiresAt - Date.now()) / 1000) : null;
      step = '<div class="stacked" data-step="' + UI.esc(a.id) + '"><p class="small"><strong>One step from you first.</strong> Test key <span class="num addr">' + UI.esc(a.ephemeralAgent) + '</span> must be authorised with a 60 second life, then it has to run out.</p>' +
        (!au ? '<button class="btn" type="button" data-auth="' + UI.esc(a.id) + '">Authorise the test key</button>'
          : left > 0 ? '<p class="small" aria-live="off">' + UI.status('wait', 'Waiting') + ' The key expires in ' + left + ' seconds. The attack can run after that.</p>'
          : '<p class="small">' + UI.status('ok', 'Ready') + ' The test key has expired. Run the attack now.</p>') + '</div>';
    }
    var ready = Store.attackReady(a);
    return '<article class="card" data-attack="' + UI.esc(a.id) + '"><div class="row"><div style="display:flex;gap:12px;align-items:center">' + Sentry.markup(ss, 'sm') + '<h3>' + UI.esc(a.title) + '</h3></div></div>' +
      '<p class="small">' + UI.esc(c[0]) + '</p><p class="small muted">' + UI.esc(c[1]) + '</p>' +
      '<p aria-live="polite">' + status + '</p>' + step + body +
      '<button class="btn block" type="button" data-run="' + UI.esc(a.id) + '"' + (run || !ready ? ' disabled' : '') + '>' + (res || err ? 'Run again' : 'Run this attack') + '</button></article>';
  }

  function render(el) {
    el.innerHTML = '<h1>Red team</h1><p class="muted">Five attacks against your agent\'s rules. Each one is sent to the contract and should be blocked. A blocked attack moves no tUSD8. The agent pays a little gas for the transaction that records the refusal.</p>' +
      '<div id="atk"></div><div id="rt" class="stack rt-grid"></div>';
    var stopAtk = root.AttackStrip ? root.AttackStrip.mount(el.querySelector('#atk'), { compact: false }) : null;
    var box = el.querySelector('#rt'), all = false, failedHtml = null;

    function paint() {
      var rt = Store.redteam, attacks = rt.attacks;
      if (failedHtml) { box.innerHTML = failedHtml; return; }
      if (!attacks) { box.innerHTML = '<p class="muted">Loading...</p>'; return; }
      if (!root.Api.owner()) { box.innerHTML = '<p>Connect your wallet to run the attacks against your agent.</p><a class="btn primary" href="#/connect">Connect wallet</a>'; return; }
      var done = attacks.filter(function (a) { return rt.results[a.id]; }).length, pass = attacks.filter(function (a) { return rt.results[a.id] && rt.results[a.id].passed; }).length;
      var busy = Object.keys(rt.running).some(function (k) { return rt.running[k]; });
      var banner = done === attacks.length && pass === attacks.length
        ? '<div class="card" id="banner">' + Sentry.markup('blocked', 'md') + '<p><strong>All five attacks were blocked.</strong></p></div>'
        : '';
      var sim = attacks.some(function (a) { return rt.results[a.id] && rt.results[a.id].simulated; });
      box.innerHTML = '<div class="row"><strong id="tally">' + pass + ' of ' + attacks.length + ' attacks blocked</strong>' + (sim ? '<span class="pill">Simulated results</span>' : '') + '</div>' +
        '<div class="bar" role="progressbar" aria-label="Attacks blocked" aria-valuemin="0" aria-valuemax="' + attacks.length + '" aria-valuenow="' + pass + '"><i style="width:' + (pass * 100 / attacks.length) + '%"></i></div>' +
        banner + '<button class="btn primary block" type="button" id="all"' + (busy ? ' disabled' : '') + '>Run all five attacks</button>' +
        (attacks.some(function (a) { return !Store.attackReady(a); }) ? '<p class="small muted">Run all skips an attack that still needs a step from you. Do that step on its card.</p>' : '') +
        attacks.map(function (a) { return cardHtml(a, rt); }).join('');
    }

    box.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button'); if (!b || b.disabled) return;
      if (b.getAttribute('data-auth')) { var at = Store.redteam.attacks.filter(function (a) { return a.id === b.getAttribute('data-auth'); })[0]; Store.authoriseTestKey(at); return; }
      if (b.id === 'all') { all = true; var ids = Store.redteam.attacks.filter(Store.attackReady).map(function (a) { return a.id; }); ids.reduce(function (p, id) { return p.then(function () { return Store.runAttack(id); }); }, Promise.resolve()).then(function () { all = false; }); return; }
      if (b.getAttribute('data-run')) Store.runAttack(b.getAttribute('data-run'));
    });
    var unsub = Store.subscribe(paint), tick = setInterval(function () { var rt = Store.redteam; if (Object.keys(rt.auth).length) paint(); }, 1000);
    Store.loadAttacks().then(paint).catch(function (e) { failedHtml = '<p class="err" id="rt-off">The red team needs the engine, and it is not reachable' + (e && e.message ? ' (' + UI.esc(e.message) + ')' : '') + '.</p><p>The proof page shows the latest blocked attacks read straight from the chain, with no engine.</p><a class="btn primary" href="proof.html' + UI.esc(root.location.search) + '">Open the proof page</a>'; box.innerHTML = failedHtml; });
    paint();
    Store.load();
    return function () { unsub(); clearInterval(tick); if (stopAtk) stopAtk(); };
  }

  root.App.register('redteam', { title: 'Red team', render: render });
})(window);
