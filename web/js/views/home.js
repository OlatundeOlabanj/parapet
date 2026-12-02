/* Home: what the agent may do, what it has done, and a way to watch it work. */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI, Store = root.Store, Api = root.Api;
  var shownBalance = null;

  var KIND = { relay: 'Relayer', fetch_invoice: 'Invoice', payee_check: 'Payee check', preview: 'Contract preview', decide: 'Decision', send: 'Payment', wait: 'Waiting', redeem: 'Delivery' };
  var TL = ['Created', 'Signed', 'Sent', 'Seen', 'Final'];
  var TL_INDEX = { created: 0, signed: 1, broadcast: 2, pending: 2, replaced: 2, mined: 3, confirmed: 4 };

  function rulesSentence(r) {
    var thr = BigInt(r.approvalThreshold), cap = BigInt(r.perPaymentCap);
    return '<ul class="rule-lines"><li>Hard cap: nothing over ' + Core.tusd(r.perPaymentCap) + ' per payment is ever sent, even if you would approve it.</li><li>Daily cap: ' + Core.tusd(r.dailyBudget) + ' per day.</li><li>' +
      (thr >= cap ? 'No payment waits for your approval.' : 'Between ' + Core.tusd(r.approvalThreshold) + ' and ' + Core.tusd(r.perPaymentCap) + ', a payment waits for your approval.') + '</li></ul>';
  }

  function animateNumber(el, to) {
    var reduce = root.matchMedia && root.matchMedia('(prefers-reduced-motion: reduce)').matches;
    var from = shownBalance;
    shownBalance = to;
    if (from === null || reduce || from === to) { el.textContent = Core.tusd(to); return; }
    var a = Number(from), z = Number(to), t0 = performance.now();
    (function tick(now) {
      var p = Math.min(1, (now - t0) / 400), e = 1 - Math.pow(1 - p, 3);
      el.textContent = Core.tusd(String(Math.round(a + (z - a) * e)));
      if (p < 1) root.requestAnimationFrame(tick);
    })(t0);
  }

  /* The wall meter: 20 merlon notches, each worth 5 percent of the daily budget (DESIGN.md section 1). */
  function wallMeter(pct) {
    var filled = Math.min(20, Math.ceil(Math.min(100, pct) / 5)), out = '';
    for (var i = 0; i < 20; i++) out += '<i' + (i < filled ? ' class="f"' : '') + ' style="--i:' + i + '"></i>';
    return out;
  }

  function timelineHtml(p) {
    if (!p) return '';
    var idx = TL_INDEX[p.state] != null ? TL_INDEX[p.state] : 0, failed = p.state === 'failed';
    var items = TL.map(function (name, i) {
      var cls = i < idx || (i === idx && p.state === 'confirmed') ? 'done' : i === idx ? 'now' : '';
      if (failed && i === idx) cls = 'fail';
      return '<li class="' + cls + '"><span class="tl-dot"></span><span>' + name + '</span></li>';
    }).join('');
    var note = '';
    if (p.attempts && p.attempts.some(function (a) { return a.state === 'replaced'; })) note += '<p class="small">Replaced, faster fee. The first attempt was swapped for one with a higher fee on the same nonce.</p>';
    if (p.simulatedFailures && p.simulatedFailures.length) note += '<p class="small"><span class="pill">Simulated</span> ' + UI.esc(p.simulatedFailures[0].note) + '</p>';
    return '<ol class="tl" aria-label="Payment progress">' + items + '</ol><p class="small muted">Seen means the payment is in a block. Final means the engine has waited for finality.</p>' + note;
  }

  function resultHtml(run) {
    var res = run.result; if (run.status === 'failed') return '<p class="err">' + UI.esc(run.error || 'The run failed.') + '</p>';
    if (!res || run.status !== 'done') return '';
    var step = function (k) { return run.steps.filter(function (s) { return s.kind === k; })[0]; };
    if (res.paymentStatus === 'Executed') return '<p>' + UI.status('ok', 'Paid') + ' The agent bought the resource inside your rules.</p>';
    if (res.paymentStatus === 'Pending') return '<p>' + UI.status('wait', 'Waiting for you') + ' This payment is over the amount that needs your approval. <a href="#/queue">Open the queue</a></p>';
    var sent = !!step('send');
    return '<p>' + UI.status('stop', 'Blocked') + ' ' + UI.esc(Core.messageFor(res.blockReason)) + ' ' + (sent ? 'The contract refused it on chain. Nothing was spent.' : 'The agent did not send it. Nothing was spent.') + '</p>';
  }

  function runPanelHtml(run) {
    if (!run) return '';
    var steps = run.steps.map(function (s) {
      return '<li class="enter"><strong>' + UI.esc(KIND[s.kind] || s.kind) + '</strong>' + (s.simulated ? ' <span class="pill">Simulated</span>' : '') + '<div class="small">' + UI.esc(s.summary) + '</div></li>';
    }).join('');
    return '<ul class="list steps" aria-live="polite">' + (steps || '<li class="small muted">Starting...</li>') + '</ul>' + timelineHtml(run.payment) + resultHtml(run);
  }

  function render(el) {
    el.innerHTML = '<h1 class="sr">Home</h1><p class="tagline">Let your AI agent pay invoices without paying the wrong person or overspending. Parapet checks who is being paid before the money moves, then enforces your limits.</p>' +
      '<p class="small muted" id="category">Confirmation of Payee for stablecoin payments. Built for teams that let software pay invoices unattended.</p>' +
      '<ol class="how3" aria-label="How it works"><li><strong>You set the limits.</strong> How much per payment, how much per day, and who may be paid.</li><li><strong>The agent asks to pay.</strong> Parapet checks the name on the invoice against the address, then the limits.</li><li><strong>Unsafe payments stop.</strong> They are refused, or they wait for you. The agent cannot override it.</li></ol>' +
      '<p class="small muted" id="plain">In plain words: the agent is software that pays invoices for you. The vault holds the money it is allowed to spend. tUSD8 is a test dollar with no real value. Revoke switches the agent off for good.</p>' +
      '<div id="cop"></div><div id="atk"></div><div class="cols two">' +
      '<section aria-label="Activity"><div class="section" id="recent"></div><div id="runbox"></div></section>' +
      '<section aria-label="Status" class="panel"><div class="hero" id="hero"></div><div id="status" class="stack"></div></section></div>';
    var chaosMode = null, scenarios = [];

    function paintHero() {
      var st = Store.sentryState(), hero = el.querySelector('#hero'), svg = hero.querySelector('svg');
      var note = Store.sentry.note || UI_NOTE[st];
      if (!svg) { hero.innerHTML = Sentry.markup(st) + '<div class="hero-text"><div class="hero-word" id="hw"></div><div class="small muted" id="hn"></div></div>'; svg = hero.querySelector('svg'); }
      Sentry.set(svg, st);
      hero.querySelector('#hw').innerHTML = Sentry.wordHtml(st);
      hero.querySelector('#hn').textContent = note;
    }
    var UI_NOTE = { idle: 'Waiting. Nothing has happened yet today.', watching: 'Reading the invoice against your rules.', approved: 'Inside your rules. Payment sent.', blocked: 'Outside your rules. Nothing was spent.', revoked: 'This agent key is switched off for good.' };

    function paintStatus(snap) {
      var box = el.querySelector('#status');
      if (Store.error) { box.innerHTML = '<p class="err">' + UI.esc(Store.error) + '</p><button class="btn" type="button" id="retry">Try again</button>'; box.querySelector('#retry').onclick = function () { Store.load(); }; return; }
      if (!snap) { box.innerHTML = UI.skeleton('Loading'); return; }
      if (!snap.owner) { box.innerHTML = '<h1>Connect your wallet</h1><p>Parapet reads your vault from the chain. Connect the wallet that owns it.</p><a class="btn primary" href="#/connect">Connect wallet</a>'; return; }
      var a = snap.agent, s = Store.agentStatus(a), spent = a ? BigInt(a.spentToday) : 0n, daily = a ? BigInt(a.rules.dailyBudget) : 0n;
      var pct = daily > 0n ? Number(spent * 100n / daily) : 0;
      var html = '<div><div class="small muted">Vault balance</div><div class="big" id="bal"></div></div>';
      if (a) {
        html += '<div><div class="row"><span>Spent today</span><span class="num">' + Core.formatAmount(a.spentToday) + ' of ' + Core.tusd(a.rules.dailyBudget) + '</span></div>' +
          '<div class="bar" role="progressbar" aria-label="Spent today" aria-valuemin="0" aria-valuemax="100" aria-valuenow="' + Math.min(100, pct) + '">' + wallMeter(pct) + '</div></div>' +
          '<div><div class="row"><span>Agent <span class="num">' + UI.esc(Core.shortHex(a.agent, 6, 4)) + '</span></span><span>' + UI.status(s.kind, s.word) + '</span></div>' +
          '<div class="small muted">' + rulesSentence(a.rules) + '<p class="small muted">Agent key expires: ' + UI.esc(Core.formatTime(a.rules.expiry)) + '.</p></div></div>';
      } else {
        html += '<div class="card"><h3>No agent yet</h3><p class="small">Give an agent a small allowance under Rules.</p><a class="btn primary" href="#/rules">Set up an agent</a></div>';
      }
      var n = snap.pending.length;
      if (a && !a.revoked) html += '<button class="btn block" type="button" id="hrevoke">Revoke agent</button>';
      if (root.App.engine && root.App.engine.up === false) html += '<p class="small muted" id="engine-off">The agent run panel is off because the engine is not reachable.</p>';
      html += '<a class="card row" href="#/shield" style="text-decoration:none"><span>Check an address before you pay it</span><span class="small">Payee Shield</span></a>';
      html += '<a class="card row" href="#/notifications" style="text-decoration:none"><span>Get told when the agent needs you</span><span class="small">Notifications</span></a>';
      html += '<a class="card row" href="#/queue" style="text-decoration:none"><span>Waiting for you: <strong class="num">' + n + '</strong></span><span class="small">' + (n ? 'Review' : 'Nothing to approve') + '</span></a>';
      box.innerHTML = html;
      animateNumber(box.querySelector('#bal'), snap.balance);
      var rv = box.querySelector('#hrevoke'); if (rv) rv.onclick = function () { Store.revoke(); };
    }

    function paintRecent(snap) {
      var box = el.querySelector('#recent');
      if (!snap || !snap.owner) { box.innerHTML = ''; return; }
      var rows = snap.rows.slice(0, 5);
      box.innerHTML = '<div class="row"><h2>Recent activity</h2><a class="small" href="#/receipts">All receipts</a></div>' +
        (rows.length ? '<ul class="list">' + rows.map(function (r) { return Store.rowHtml(r, { noLink: true }); }).join('') + '</ul>'
          : '<div class="empty">' + Sentry.markup('idle', 'md') + '<p>The agent has not spent anything yet.</p></div>');
    }

    function paintRun() {
      var box = el.querySelector('#runbox');
      var out = box.querySelector('#runout');
      if (!out) return;
      out.innerHTML = runPanelHtml(Store.run);
      var busy = Store.run && (Store.run.status === 'running' || Store.run.status === 'starting');
      var btn = box.querySelector('#go'); if (btn) btn.disabled = !!busy;
    }

    function buildRunBox() {
      var b = Api.backend, box = el.querySelector('#runbox'); if (!b) return;
      var opts = scenarios.map(function (r) { return '<option value="' + UI.esc(r.id) + '">' + UI.esc(r.title) + ', ' + UI.esc(r.amount) + ' tUSD8</option>'; }).join('');
      box.innerHTML = '<div class="card"><h2>Watch the agent work</h2>' +
        '<p class="small muted">The agent reads an invoice, checks the payee, asks the contract, then pays or stops.</p>' +
        '<div class="stack"><label class="field"><span>Task</span><select id="res">' + opts + '</select></label>' +
        '<label class="check"><input type="checkbox" id="hostile"><span>Hostile merchant (red team mode)</span></label>' +
        '<p class="small muted">A made-up merchant that tries to trick the agent. The rules should stop it.</p>' +
        (b.info && b.info.gaslessDemo ? '<label class="check"><input type="checkbox" id="gasless"><span>Gasless: the agent holds no gas coins, a helper paid the network fee <span class="pill">Simulated</span></span></label><p class="small muted">Gas is the small network fee for each payment. Here a helper pays it, so the agent needs no coins of its own.</p>' : '') +
        '<label class="field"><span>Simulated network problem</span><select id="chaos"><option value="">Off</option><option value="drop_after_broadcast">Connection drops after sending</option><option value="timeout_before_broadcast">Request times out before sending</option></select></label>' +
        '<button class="btn primary block" type="button" id="go">Run the agent</button></div>' +
        '<div id="runout" class="section"></div></div>';
      box.querySelector('#chaos').onchange = function (e) {
        chaosMode = e.target.value || null;
        Store.setChaos(chaosMode).then(function () { UI.toast(chaosMode ? 'Simulated network problem is on. Results will say Simulated.' : 'Simulated network problem is off.'); });
      };
      box.querySelector('#go').onclick = function () {
        Store.startRun({ resource: box.querySelector('#res').value, hostile: box.querySelector('#hostile').checked, gasless: !!(box.querySelector('#gasless') && box.querySelector('#gasless').checked) });
      };
      paintRun();
    }

    var asked = false;
    function maybeCatalog() {
      if (asked || !Api.backend || !Store.snap || !Store.snap.owner) return;
      asked = true;
      Api.backend.catalog().then(function (c) { scenarios = c.resources || c; buildRunBox(); }).catch(function () { asked = false; /* run box stays hidden until the engine answers */ });
    }
    function paintAll() { paintHero(); paintStatus(Store.snap); paintRecent(Store.snap); paintRun(); maybeCatalog(); }
    var unsub = Store.subscribe(paintAll);
    var stopCop = root.CheckHero ? root.CheckHero.mount(el.querySelector('#cop')) : null;
    var stopAtk = root.AttackStrip ? root.AttackStrip.mount(el.querySelector('#atk'), { compact: true }) : null;
    paintAll();
    Store.load();
    return function () { unsub(); if (stopCop) stopCop(); if (stopAtk) stopAtk(); };
  }

  root.App.register('home', { title: 'Home', render: render });
})(window);
