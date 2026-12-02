/* "Check before you pay": the first thing on Home. Two inputs (the name and the address on an invoice) and one large verdict.
   It asks the same payee check as the Payee check screen (Api.backend.checkPayee, engine or demo). Only when the engine
   cannot be reached in live mode does it fall back to the registry names read from the chain, and says so.
   Nothing is sent. The cap line comes from the owner's rules (Store.snap) when they are known. */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI, Api = root.Api, Store = root.Store;
  var VERDICT = {
    match: { cls: 'ok', word: 'Match' },
    close: { cls: 'stop', word: 'Close but wrong' },
    wrong: { cls: 'stop', word: 'Close but wrong' },
    none: { cls: 'wait', word: 'Not registered' }
  };
  var LOOK = { a: 'а', e: 'е', o: 'о', c: 'с', p: 'р' }; /* Cyrillic twins of Latin letters */

  function low(a) { return String(a).toLowerCase(); }

  /* Local fallback, used only when the engine does not answer. Same shape as the engine's reply. */
  function localCheck(name, address, names) {
    var h = Core.nameHash(name), typed = Core.normalizeName(name), at = names[low(address)], reg = null, onChain = 'NoRecord', verdict = 'none', msg;
    var addrs = Object.keys(names);
    if (at && Core.normalizeName(at) === typed) { verdict = 'match'; onChain = 'Match'; reg = { displayName: at, nameHash: h, payee: address }; }
    else {
      var same = addrs.filter(function (a) { return Core.normalizeName(names[a]) === typed; })[0];
      if (same) { onChain = 'Mismatch'; reg = { displayName: names[same], nameHash: h, payee: same }; }
      else {
        var close = addrs.filter(function (a) { return Core.isCloseName(name, names[a]); })[0];
        if (close) { verdict = 'close'; reg = { displayName: names[close], nameHash: Core.nameHash(names[close]), payee: close }; }
      }
    }
    var mixed = Core.hasMixedScripts(name);
    if (verdict === 'match') msg = 'The name and address match a registered payee.';
    else if (verdict === 'close') msg = 'This name is close to a registered payee, but it is not the same. Payment would be blocked.';
    else if (onChain === 'Mismatch') msg = 'This name is registered to a different address. Payment would be blocked.';
    else msg = 'No registered payee looks like this name.';
    if (mixed) msg += ' The name mixes alphabets, which is a common trick.';
    return { verdict: verdict, nameHash: h, registered: reg, onChainStatus: onChain, lookalike: mixed, message: msg, local: true };
  }

  function capLine() {
    var a = Store && Store.snap && Store.snap.agent;
    if (!a || !a.rules) return 'Cap: set by the owner\'s rules for each agent.';
    return 'Cap: ' + Core.tusd(a.rules.perPaymentCap) + ' per payment / ' + Core.tusd(a.rules.dailyBudget) + ' per day';
  }

  function charsHtml(list) {
    return list.map(function (c) { return c.diff ? '<span class="diff">' + UI.esc(c.ch === ' ' ? ' ' : c.ch) + '</span>' : UI.esc(c.ch); }).join('');
  }

  function mount(box) {
    var b = Api.backend;
    if (!b) { box.hidden = true; return function () {}; }
    var reduce = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    box.innerHTML = '<section class="cop card" aria-labelledby="cop-h">' +
      '<h2 id="cop-h" class="meter-label">Check before you pay</h2>' +
      '<p class="cop-title disp">Who are you about to pay? <span class="accent-serif">Ask the contract first.</span></p>' +
      '<p class="small muted cop-why">The contract refuses the payment, and the agent cannot override it.</p>' +
      '<form id="cop-f" class="cop-form" novalidate>' +
      '<label class="field"><span>Name on the invoice</span><input id="cop-name" autocomplete="off" spellcheck="false" placeholder="Acme Data Ltd"></label>' +
      '<label class="field"><span>Address on the invoice</span><input id="cop-addr" class="num" autocomplete="off" spellcheck="false" placeholder="0x..."></label>' +
      '<button class="btn primary" type="submit">Check</button></form>' +
      '<div class="err" id="cop-err" role="alert"></div>' +
      '<p class="small muted" id="cop-hint">No invoice to hand? Tap an example.</p>' +
      '<div class="filters" id="cop-chips" aria-label="Examples"></div>' +
      '<div class="cp" id="cop-cp" aria-hidden="true"><i></i></div>' +
      '<div id="cop-out" class="cop-out" aria-live="polite"></div></section>';
    var f = box.querySelector('#cop-f'), out = box.querySelector('#cop-out'), err = box.querySelector('#cop-err'), cp = box.querySelector('#cop-cp'), chips = box.querySelector('#cop-chips');
    var alive = true, seq = 0;

    function show(r, name) {
      var key = r.verdict === 'none' && r.onChainStatus === 'Mismatch' ? 'wrong' : r.verdict, v = VERDICT[key] || VERDICT.none;
      var html = '<div class="verdict disp ' + v.cls + ' enter" id="cop-verdict" data-verdict="' + UI.esc(key) + '">' + UI.esc(v.word) + '</div>' +
        '<p id="cop-msg">' + UI.esc(r.message) + (r.local ? ' <span class="small muted">Read from the registry on the chain, because the engine did not answer.</span>' : '') + '</p>';
      var reg = r.registered;
      if (reg && r.verdict !== 'match' && reg.displayName !== name) {
        var d = Core.diffMarks(reg.displayName, name);
        html += '<div class="stacked" id="cop-diff" aria-label="The two names, with the differing characters marked"><div class="small muted">Registered name</div><div class="nm">' + charsHtml(d.a) + '</div><div class="small muted">Name you typed</div><div class="nm">' + charsHtml(d.b) + '</div></div>';
      }
      if (root.PayeeView && root.PayeeView.moved) html += root.PayeeView.moved(r);
      if (r.verdict === 'match' && root.PayeeView && root.PayeeView.pq) html += root.PayeeView.pq(r);
      html += '<p class="cop-cap num" id="cop-cap">' + UI.esc(capLine()) + '</p>' +
        '<details class="cop-more"><summary class="small">Show the details</summary>' + (root.PayeeView ? root.PayeeView.html(r, name) : '') + '</details>' +
        '<p class="small muted">Nothing was sent. This check only reads.</p>';
      out.innerHTML = html;
    }

    function run(name, addr) {
      var my = ++seq;
      if (!Core.normalizeName(name)) { err.textContent = 'Type the name from the invoice.'; return; }
      if (!Core.isAddress(addr)) { err.textContent = 'Type the address from the invoice. It should start with 0x and have 40 more characters.'; return; }
      err.textContent = ''; out.innerHTML = '';
      cp.classList.remove('run'); void cp.offsetWidth; cp.classList.add('run');
      var started = Date.now(), wait = reduce ? 0 : 650;
      var ask = b.checkPayee(name, addr).catch(function () {
        return (b.getPayeeNames ? b.getPayeeNames() : Promise.resolve({})).then(function (n) { return localCheck(name, addr, n); });
      });
      ask.then(function (r) {
        var rest = Math.max(0, wait - (Date.now() - started));
        setTimeout(function () { if (alive && my === seq) { show(r, name); cp.classList.remove('run'); } }, rest);
      }, function (e) { if (alive && my === seq) { out.innerHTML = '<p class="err">The check could not run: ' + UI.esc((e && e.message) || 'no answer') + '</p>'; cp.classList.remove('run'); } });
    }

    f.addEventListener('submit', function (e) { e.preventDefault(); run(box.querySelector('#cop-name').value, box.querySelector('#cop-addr').value.trim()); });

    /* One tap examples: a good payee, a lookalike letter, an unregistered name. */
    function chip(label, name, addr) { return '<button class="btn" type="button" data-n="' + UI.esc(name) + '" data-a="' + UI.esc(addr) + '">' + UI.esc(label) + '</button>'; }
    function buildChips(names) {
      var addrs = Object.keys(names), info = b.info || {};
      var addr = info.demoPayee || addrs[0], nm = info.demoPayeeName || names[low(addr || '')] || names[addrs[0]];
      if (!addr || !nm) { chips.innerHTML = '<span class="small muted">No registered payee to try yet.</span>'; return; }
      var look = nm.replace(/[aeocp]/i, function (c) { var t = LOOK[c.toLowerCase()]; return c === c.toUpperCase() ? t.toUpperCase() : t; });
      chips.innerHTML = chip('A good payee', nm, addr) + chip('A lookalike letter', look, addr) + chip('Not registered', 'Nova Freight Ltd', addr);
      if (info.demoMovedName && info.demoMovedPayee) chips.innerHTML += '<button class="btn" type="button" data-n="' + UI.esc(info.demoMovedName) + '" data-a="' + UI.esc(info.demoMovedPayee) + '">Name moved lately <span class="pill">Demo</span></button>';
    }
    chips.addEventListener('click', function (e) {
      var c = e.target.closest && e.target.closest('button[data-n]'); if (!c) return;
      box.querySelector('#cop-name').value = c.getAttribute('data-n'); box.querySelector('#cop-addr').value = c.getAttribute('data-a');
      run(c.getAttribute('data-n'), c.getAttribute('data-a'));
    });
    (b.getPayeeNames ? b.getPayeeNames() : Promise.resolve({})).then(function (n) { if (alive) buildChips(n || {}); }, function () { if (alive) buildChips({}); });
    return function () { alive = false; };
  }

  root.CheckHero = { mount: mount, localCheck: localCheck };
})(window);
