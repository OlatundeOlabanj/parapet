/* Guided tour: five steps a first time tester can finish in about five minutes on a phone, with no wallet.
   Steps 1 to 3 show real public chain data (or labelled demo data), step 4 is the payee check, step 5 is the proof
   page. It ends with a link to the owner's feedback form (feedbackUrl in config.js) and the five questions. */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI, cfg = root.PARAPET_CONFIG;
  var q = new URLSearchParams(root.location.search), demo = q.get('demo') === '1';
  /* These five lines must equal docs/TESTER_QUESTIONS.md. A test compares them. */
  var QUESTIONS = [
    'What did you think this app does, in one sentence, after the first minute?',
    'Which step confused you, if any?',
    'Would you let an AI agent pay your bills with these rules? Why or why not?',
    'Which rule would you change or add?',
    'How easy was it on your phone, from 1 (hard) to 5 (easy)?'
  ];
  var ALSO = 'The form also asks for your name or handle (optional), your country, and whether we may quote your answer in the README.';
  var STEPS = [
    { id: 'rules', title: 'See the rules', mins: 1 },
    { id: 'allowed', title: 'Watch an allowed payment', mins: 1 },
    { id: 'blocked', title: 'Watch a blocked payment', mins: 1 },
    { id: 'payee', title: 'Try the payee check', mins: 1 },
    { id: 'shield', title: 'Check an address', mins: 1 },
    { id: 'proof', title: 'Read the proof page', mins: 1 }
  ];
  var box, i = 0, src = null, S = { events: [], done: false, pages: 0, names: {}, err: null, ready: false };
  var visited = {};

  function link(hash) { return demo ? '<span class="num addr">' + UI.esc(hash) + '</span> <span class="small muted">(demo hash, no real page)</span>' : '<a href="' + UI.esc(Core.explorerTx(cfg.chain.explorer, hash)) + '" target="_blank" rel="noopener"><span class="num addr">' + UI.esc(hash) + '</span>' + UI.icon('external') + '</a>'; }
  function who(a) { var n = S.names[String(a).toLowerCase()]; return (n ? '<strong>' + UI.esc(n) + '</strong><br>' : '') + '<span class="num addr">' + UI.esc(a) + '</span>'; }
  function latest(fn) { return S.events.filter(fn)[0] || null; }
  function proofUrl(verify) {
    var p = new URLSearchParams(root.location.search); p.delete('verify'); if (verify) p.set('verify', verify);
    var s = p.toString(); return 'proof.html' + (s ? '?' + s : '');
  }

  /* ---------------------------------------------------------------- data: stop as soon as the three things are found */
  function have() { return latest(function (e) { return e.name === 'AgentSet'; }) && latest(function (e) { return e.name === 'PaymentExecuted'; }) && latest(function (e) { return e.name === 'PaymentBlocked'; }); }
  function load(scanner) {
    function step() { if (have() || S.done || S.pages >= 40) { S.ready = true; return Promise.resolve(); } return scanner.next().then(function (r) { S.events = S.events.concat(r.events); S.done = r.done; S.pages++; return step(); }); }
    return step();
  }

  /* ---------------------------------------------------------------- the steps */
  function sentence(r) {
    var never = BigInt(r.approvalThreshold) >= BigInt(r.perPaymentCap);
    return 'The agent may spend up to ' + Core.tusd(r.dailyBudget) + ' a day and ' + Core.tusd(r.perPaymentCap) + ' per payment. ' + (never ? 'No payment waits for the owner.' : 'Payments over ' + Core.tusd(r.approvalThreshold) + ' wait for the owner.') + ' The key stops working on ' + Core.formatTime(r.expiry) + '.';
  }
  function empty(what) { return '<p>' + UI.status('idle', 'Nothing yet') + ' ' + UI.esc(what) + '</p>' + (S.done ? '' : '<p class="small muted">Only the newest blocks were read.</p>'); }
  var VIEW = {
    rules: function () {
      /* The rules of the agent that actually pays, not of a short lived test key set up for a red team attack. */
      var payer = latest(function (x) { return x.name === 'PaymentExecuted'; }), e = (payer && latest(function (x) { return x.name === 'AgentSet' && x.args.agent === payer.args.agent; })) || latest(function (x) { return x.name === 'AgentSet'; });
      if (!e) return '<p class="small">The vault is a box of tUSD8. An AI agent gets a key with rules, and the contract enforces them.</p>' + empty('No agent has been set up on this vault yet.');
      var revoked = latest(function (x) { return x.name === 'AgentRevoked' && x.args.agent === e.args.agent && x.blockNumber >= e.blockNumber; });
      return '<p class="small">The vault is a box of tUSD8. An AI agent gets a key with rules, and the contract enforces them. These are the newest rules on this vault:</p>' +
        '<div class="card"><p class="sentence" style="line-height:1.5">' + UI.esc(sentence(e.args)) + '</p><p class="small muted">Agent key <span class="num addr">' + UI.esc(e.args.agent) + '</span></p>' +
        (revoked ? '<p>' + UI.status('stop', 'Revoked') + ' The owner switched this key off for good.</p>' : '') + '<p class="small">Read from the vault\'s own record of the rules. ' + link(e.txHash) + '</p></div>' +
        '<p class="small">Look for three things: a daily limit, a limit per payment, and an amount above which the owner must approve.</p>';
    },
    allowed: function () {
      var e = latest(function (x) { return x.name === 'PaymentExecuted'; });
      if (!e) return empty('No payment has been made yet.');
      return '<p class="small">The agent asked to pay. The contract checked twelve things, in order, and said yes.</p><div class="card"><div class="hero" style="padding:0 0 8px">' + Sentry.markup('approved', 'md') + '<div class="hero-word">' + UI.status('ok', 'Paid') + '</div></div>' +
        '<dl class="kvs"><div class="kv"><dt>Amount</dt><dd class="num">' + UI.esc(Core.tusd(e.args.amount)) + '</dd></div><div class="kv"><dt>Paid to</dt><dd>' + who(e.args.payee) + '</dd></div><div class="kv"><dt>Time</dt><dd>' + UI.esc(Core.formatTime(e.time)) + '</dd></div><div class="kv"><dt>Transaction</dt><dd>' + link(e.txHash) + '</dd></div></dl></div>' +
        '<a class="btn block" href="' + UI.esc(proofUrl(e.args.receiptId)) + '">Check this payment against the contract</a>';
    },
    blocked: function () {
      var e = latest(function (x) { return x.name === 'PaymentBlocked'; });
      if (!e) return empty('No payment has been blocked yet.');
      return '<p class="small">Now the agent tried something outside the rules. The contract refused it. No tUSD8 moved.</p><div class="card"><div class="hero" style="padding:0 0 8px">' + Sentry.markup('blocked', 'md') + '<div class="hero-word">' + UI.status('stop', 'Blocked') + '</div></div>' +
        '<p>' + UI.esc(Core.messageFor(e.args.reason)) + '</p><dl class="kvs"><div class="kv"><dt>Reason recorded by the vault</dt><dd>' + UI.esc(e.args.reason) + '</dd></div><div class="kv"><dt>The agent asked to send</dt><dd class="num">' + UI.esc(Core.tusd(e.args.amount)) + '</dd></div><div class="kv"><dt>Payee</dt><dd>' + who(e.args.payee) + '</dd></div><div class="kv"><dt>Transaction</dt><dd>' + link(e.txHash) + '</dd></div></dl></div>' +
        '<a class="btn block" href="' + UI.esc(proofUrl(e.args.idempotencyKey)) + '">Check this refusal against the contract</a>';
    },
    payee: function () {
      var names = Object.keys(S.names), samples = [];
      if (names.length) {
        var addr = names[0], nm = S.names[addr], swap = { a: '\u0430', c: '\u0441', e: '\u0435', o: '\u043e', p: '\u0440', x: '\u0445', y: '\u0443' }, k = Array.from(nm).findIndex(function (ch) { return swap[ch.toLowerCase()]; });
        samples.push(['Exact name', nm, addr]);
        if (k >= 0) { var a = Array.from(nm); a[k] = swap[a[k].toLowerCase()]; samples.push(['Lookalike, one letter from another alphabet', a.join(''), addr]); }
      }
      return '<p class="small">Before an agent pays a name, check that the name belongs to that address. A lookalike name is not a match, even when it looks identical.</p>' +
        (samples.length ? '<div class="filters">' + samples.map(function (s, n) { return '<button class="btn" type="button" data-s="' + n + '">' + UI.esc(s[0]) + '</button>'; }).join('') + '</div>' : '') +
        '<form id="pf" class="stack" novalidate><label class="field"><span>Name on the invoice</span><input id="pname" autocomplete="off" spellcheck="false"></label><label class="field"><span>Address on the invoice</span><input id="paddr" autocomplete="off" spellcheck="false" placeholder="0x..."></label><div class="err" id="perr" role="alert"></div><button class="btn primary block" type="submit">Check this payee</button></form><div id="pres" class="section" aria-live="polite"></div>';
    },
    shield: function () {
      var a = Object.keys(S.names)[0];
      if (!a) return '<p class="small">The Payee Shield checks an address against the registry and looks for lookalikes.</p>' + empty('No payee is registered yet, so there is nothing to compare with.');
      return '<p class="small">The Shield checks an address, not a name. It compares it with the registry and looks for a lookalike: an address that starts and ends the same but is a different address.</p>' +
        '<div class="filters"><button class="btn" type="button" data-sh="0">A registered payee</button><button class="btn" type="button" data-sh="1">A lookalike address</button></div><div id="shres" class="section" aria-live="polite"></div>';
    },
    proof: function () {
      var b = latest(function (x) { return x.name === 'PaymentBlocked'; });
      return '<p class="small">You do not have to trust this page. The proof page reads the same vault straight from the chain and lets you check any payment or refusal yourself.</p>' +
        '<a class="btn primary block" href="' + UI.esc(proofUrl()) + '" target="_blank" rel="noopener">Open the proof page</a>' + (b ? '<a class="btn block" style="margin-top:12px" href="' + UI.esc(proofUrl(b.args.idempotencyKey)) + '" target="_blank" rel="noopener">Verify the blocked payment from step 3</a>' : '') +
        '<p class="small muted">It opens in a new tab. Come back here to finish.</p>';
    }
  };

  /* ---------------------------------------------------------------- shell */
  function bar() {
    return '<ol class="tl" aria-label="Tour progress">' + STEPS.map(function (s, n) { return '<li class="' + (n < i || i === STEPS.length ? 'done' : n === i ? 'now' : '') + '"' + (n === i ? ' aria-current="step"' : '') + '><span class="tl-dot"></span><span>' + (n + 1) + '</span></li>'; }).join('') + '</ol>';
  }
  function finish() {
    var url = cfg.feedbackUrl;
    return '<div class="enter"><h2>Thank you. One last thing.</h2><p>You saw the rules, one paid payment, one blocked payment, the payee check, the address Shield and the proof page. Please answer five short questions. It takes about two minutes.</p>' +
      '<ol class="qs">' + QUESTIONS.map(function (x) { return '<li>' + UI.esc(x) + '</li>'; }).join('') + '</ol><p class="small muted">' + UI.esc(ALSO) + '</p>' +
      (url ? '<a class="btn primary block" id="fb" href="' + UI.esc(url) + '" target="_blank" rel="noopener">Give feedback</a>' : '<button class="btn block" id="fb" type="button" disabled>Give feedback</button><p class="small" role="status">The feedback form is not set up yet. Ask the person who sent you this tour for the link.</p>') +
      '<button class="btn link" type="button" id="back">Back to the steps</button></div>';
  }
  function paint() {
    if (!S.ready && !S.err) { box.innerHTML = '<p class="muted">Loading the vault...</p>'; return; }
    if (S.err) { box.innerHTML = '<p class="err" role="alert">' + UI.esc(S.err) + '</p><p class="small">The tour needs to read the chain. Try again in a moment, or open the <a href="proof.html?demo=1">demo data</a>.</p>'; return; }
    if (i >= STEPS.length) { box.innerHTML = bar() + finish(); wire(); return; }
    var st = STEPS[i]; visited[st.id] = true;
    box.innerHTML = bar() + '<p class="small muted" aria-live="polite">Step ' + (i + 1) + ' of ' + STEPS.length + ', about ' + st.mins + ' minute</p><h2 id="stitle" tabindex="-1">' + (i + 1) + '. ' + UI.esc(st.title) + '</h2>' + VIEW[st.id]() +
      '<div class="actions-row section"><button class="btn" type="button" id="back"' + (i === 0 ? ' disabled' : '') + '>Back</button><button class="btn primary" type="button" id="next">' + (i === STEPS.length - 1 ? 'Finish' : 'Next') + '</button></div>';
    wire();
  }
  function go(n) { i = Math.max(0, Math.min(STEPS.length, n)); root.history.replaceState(null, '', '#step-' + (i + 1)); paint(); var h = box.querySelector('#stitle, h2'); if (h) h.focus({ preventScroll: false }); }
  function wire() {
    var nx = box.querySelector('#next'), bk = box.querySelector('#back');
    if (nx) nx.onclick = function () { go(i + 1); };
    if (bk) bk.onclick = function () { go(i >= STEPS.length ? STEPS.length - 1 : i - 1); };
    var f = box.querySelector('#pf');
    if (f) {
      var run = function (name, addr) {
        var err = box.querySelector('#perr'), out = box.querySelector('#pres');
        if (!Core.normalizeName(name)) { err.textContent = 'Type the name from the invoice.'; return; }
        if (!Core.isAddress(addr)) { err.textContent = 'Type the address from the invoice. It should start with 0x and have 40 more characters.'; return; }
        err.textContent = ''; out.innerHTML = '<p class="muted">Checking...</p>';
        src.checkPayee(name, addr).then(function (r) { out.innerHTML = root.PayeeView.html(r, name); }, function (e) { out.innerHTML = '<p class="err" role="alert">The payee check could not run: ' + UI.esc((e && e.message) || 'no answer') + ' You can skip this step.</p>'; });
      };
      f.addEventListener('submit', function (e) { e.preventDefault(); run(f.pname.value, f.paddr.value.trim()); });
      box.onclick = function (e) {
        var s = e.target.closest && e.target.closest('[data-s]'); if (!s) return;
        var names = Object.keys(S.names), nm = S.names[names[0]], swap = { a: '\u0430', c: '\u0441', e: '\u0435', o: '\u043e', p: '\u0440', x: '\u0445', y: '\u0443' }, arr = Array.from(nm), k = arr.findIndex(function (ch) { return swap[ch.toLowerCase()]; });
        var name = s.getAttribute('data-s') === '0' ? nm : (arr[k] = swap[arr[k].toLowerCase()], arr.join(''));
        f.pname.value = name; f.paddr.value = names[0]; run(name, names[0]);
      };
    } else if (box.querySelector('[data-sh]')) {
      box.onclick = function (e) {
        var s = e.target.closest && e.target.closest('[data-sh]'); if (!s) return;
        var a = Object.keys(S.names)[0], addr = s.getAttribute('data-sh') === '0' ? a : '0x' + a.slice(2, 6) + '8'.repeat(32) + a.slice(-4);
        var r = Core.shield(addr, { registry: Object.keys(S.names).map(function (k) { return { address: k, name: S.names[k] }; }), allowlist: [], history: null });
        box.querySelector('#shres').innerHTML = root.ShieldView.html(r, addr, 'Checked in this page against the registry. Transfer history was not checked.');
      };
    } else box.onclick = null;
  }

  function start() {
    box = document.getElementById('t'); document.getElementById('demo-pill').hidden = !demo;
    if (!demo && (!cfg.vault.address || !cfg.registry.address)) {
      box.innerHTML = '<section class="card"><h2>Not deployed yet</h2><p>The contracts are not on chain 44005 yet, so the tour has no chain data to show. You can take the tour on labelled demo data:</p><a class="btn primary block" href="tour.html?demo=1">Start the tour on demo data</a></section>';
      return;
    }
    paint();
    root.ChainView.open(cfg, demo).then(function (s) {
      src = s; var sc = s.scanner();
      return Promise.all([s.names().then(function (n) { S.names = n; }, function () { /* names are optional */ }), load(sc)]);
    }).then(function () { var m = /^#step-(\d+)$/.exec(root.location.hash); i = m ? Math.min(Number(m[1]), STEPS.length) - 1 : 0; paint(); }, function (e) { S.err = (e && e.message) || 'The tour could not read the chain.'; paint(); });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(window);
