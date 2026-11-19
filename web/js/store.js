/* Shared state for the screens. Reads through Api.backend, turns vault events into receipt rows,
   and owns the Sentry state. The Sentry changes only when something real happens in this session
   (a run result, an approval, a rejection, a revoke). It never replays "Paid" just because the page loaded. */
(function (root) {
  'use strict';
  var Core = root.Core, subs = [];
  var Store = { snap: null, loading: false, error: null, sentry: { state: 'idle', note: null }, run: null };

  Store.subscribe = function (fn) { subs.push(fn); return function () { subs = subs.filter(function (f) { return f !== fn; }); }; };
  function notify() { subs.slice().forEach(function (f) { try { f(Store.snap); } catch (e) { /* a screen went away */ } }); }

  Store.setSentry = function (state, note) { Store.sentry = { state: state, note: note || null }; notify(); };
  Store.sentryState = function () {
    var a = Store.snap && Store.snap.agent;
    if (a && a.revoked) return 'revoked';
    return Store.sentry.state;
  };

  function low(a) { return String(a).toLowerCase(); }

  /* Rows for the receipts list and the home screen. kind is one of Paid, Waiting, Rejected, Blocked. */
  function buildRows(events, names, notes) {
    var queued = {}, approved = {}, rejected = {}, rows = [];
    events.forEach(function (e) {
      if (e.name === 'PaymentApproved') approved[e.args.receiptId] = e;
      if (e.name === 'PaymentRejected') rejected[e.args.receiptId] = e;
    });
    events.forEach(function (e) {
      var a = e.args, base = { time: e.time, txHash: e.txHash, logIndex: e.logIndex, payee: a.payee, amount: a.amount, agent: a.agent };
      if (e.name === 'PaymentExecuted') rows.push(Object.assign(base, { kind: 'Paid', receiptId: a.receiptId, reasonHash: a.reasonHash, key: a.receiptId }));
      else if (e.name === 'PaymentQueued') {
        var kind = approved[a.receiptId] ? 'Paid' : rejected[a.receiptId] ? 'Rejected' : 'Waiting', fin = approved[a.receiptId] || rejected[a.receiptId];
        rows.push(Object.assign(base, { kind: kind, approved: !!approved[a.receiptId], receiptId: a.receiptId, reasonHash: a.reasonHash, key: a.receiptId, time: fin ? fin.time : e.time, txHash: fin ? fin.txHash : e.txHash, queuedAt: e.time }));
      } else if (e.name === 'PaymentBlocked') rows.push(Object.assign(base, { kind: 'Blocked', reason: a.reason, idempotencyKey: a.idempotencyKey, reasonHash: a.reasonHash, key: a.idempotencyKey }));
    });
    rows.forEach(function (r) {
      var n = notes[r.key] || null;
      r.note = n; r.reasonText = n && n.reason || null;
      r.payeeName = (n && n.payeeName) || names[low(r.payee)] || null;
    });
    rows.sort(function (x, y) { return y.time - x.time || y.logIndex - x.logIndex; });
    return rows;
  }

  Store.load = function () {
    var api = root.Api;
    if (!api.backend) { Store.error = api.error || 'No data source.'; notify(); return Promise.resolve(null); }
    var b = api.backend, owner = api.owner();
    if (!owner) { Store.snap = { owner: null }; notify(); return Promise.resolve(Store.snap); }
    Store.loading = true; Store.error = null;
    return Promise.all([b.balanceOf(owner), b.getAgents(owner), b.getEvents(owner), b.getPayeeNames()]).then(function (r) {
      var balance = r[0], agents = r[1], events = r[2], names = r[3];
      var keys = {};
      events.forEach(function (e) { if (/^Payment(Executed|Queued)$/.test(e.name)) keys[e.args.receiptId] = 1; if (e.name === 'PaymentBlocked') keys[e.args.idempotencyKey] = 1; });
      return Promise.all(Object.keys(keys).map(function (k) { return b.getNote(k).then(function (n) { return [k, n]; }); })).then(function (pairs) {
        var notes = {}; pairs.forEach(function (p) { if (p[1]) notes[p[0]] = p[1]; });
        var rows = buildRows(events, names, notes), agent = agents.length ? agents[agents.length - 1] : null;
        var pending = rows.filter(function (x) { return x.kind === 'Waiting'; });
        Store.snap = { owner: owner, balance: balance, agents: agents, agent: agent, events: events, rows: rows, pending: pending, names: names, loadedAt: Date.now() };
        Store.loading = false;
        if (root.App && root.App.setBadge) root.App.setBadge('queue', pending.length || 0);
        notify();
        return Store.snap;
      });
    }).catch(function (e) { Store.loading = false; Store.error = (e && e.message) || String(e); notify(); return null; });
  };

  /* Status for an agent, word first. */
  Store.agentStatus = function (a) {
    if (!a) return { word: 'No agent', kind: 'idle' };
    if (a.revoked) return { word: 'Revoked', kind: 'stop' };
    if (Math.floor(Date.now() / 1000) > Number(a.rules.expiry)) return { word: 'Expired', kind: 'stop' };
    return { word: 'Active', kind: 'ok' };
  };

  var ROW_WORD = { Paid: ['ok', 'Paid'], Waiting: ['wait', 'Waiting'], Rejected: ['stop', 'Rejected'], Blocked: ['stop', 'Blocked'] };
  /* One receipt row. Rows, not cards (DESIGN.md section 6). */
  Store.rowHtml = function (r, opts) {
    var UI = root.UI, w = ROW_WORD[r.kind], cfg = root.PARAPET_CONFIG;
    var who = r.payeeName ? UI.esc(r.payeeName) : '<span class="num">' + UI.esc(Core.shortHex(r.payee, 8, 6)) + '</span>';
    var word = r.kind === 'Paid' && r.approved ? 'Paid, approved by you' : w[1];
    var msg = r.kind === 'Blocked' ? '<div class="small">' + UI.esc(Core.messageFor(r.reason)) + '</div>' : '';
    var link = cfg.mode === 'mock' ? '<span class="small muted">Explorer link (demo, will not open a real page)</span>'
      : '<a class="small" href="' + UI.esc(Core.explorerTx(cfg.chain.explorer, r.txHash)) + '" target="_blank" rel="noopener">View on explorer' + UI.icon('external') + '</a>';
    return '<li class="enter"><div class="row"><span>' + UI.status(w[0], word) + '</span><span class="num"><strong>' + UI.esc(Core.tusd(r.amount)) + '</strong></span></div>' +
      '<div class="row small"><span>' + who + '</span><span class="muted">' + UI.esc(Core.formatTime(r.time)) + '</span></div>' + msg +
      (opts && opts.noLink ? '' : link) + '</li>';
  };


  /* ---- agent runs: started here so a run keeps going when the person changes screen ---- */
  var pollTimer = null;
  Store.startRun = function (opts) {
    var b = root.Api.backend;
    if (Store.run && Store.run.status === 'running') return Promise.resolve(Store.run);
    Store.run = { runId: null, status: 'starting', steps: [], result: null, payment: null, hostile: !!opts.hostile, error: null };
    Store.setSentry('watching');
    return b.startRun({ owner: root.Api.owner(), merchantUrl: root.PARAPET_CONFIG.merchantUrl, resource: opts.resource, hostile: !!opts.hostile }).then(function (r) {
      Store.run.runId = r.runId; Store.run.status = r.status; notify(); poll();
      return Store.run;
    }).catch(function (e) {
      Store.run.status = 'failed'; Store.run.error = (e && e.message) || String(e); Store.setSentry('idle'); return Store.run;
    });
  };
  function poll() {
    var b = root.Api.backend, run = Store.run; if (!run || !run.runId) return;
    var key = Core.idempotencyKey(run.runId, 'step-1');
    Promise.all([b.getRun(run.runId), b.getPayment(key).catch(function () { return null; })]).then(function (r) {
      var cur = r[0]; run.steps = cur.steps; run.status = cur.status; run.result = cur.result; run.payment = r[1]; run.error = cur.error || null;
      if (cur.status === 'running') { pollTimer = setTimeout(poll, 250); notify(); return; }
      finishRun(run);
    }).catch(function (e) { run.status = 'failed'; run.error = (e && e.message) || String(e); Store.setSentry('idle'); });
  }
  function finishRun(run) {
    var res = run.result, st = 'idle';
    if (run.status === 'done' && res) st = res.paymentStatus === 'Executed' ? 'approved' : res.paymentStatus === 'Blocked' ? 'blocked' : 'idle';
    Store.load().then(function () { Store.setSentry(st); });
  }
  Store.setChaos = function (mode) {
    return root.Api.backend.setChaos(mode ? { enabled: true, mode: mode } : { enabled: false });
  };
  Store.clearRun = function () { Store.run = null; Store.setSentry('idle'); };

  Store.buildRows = buildRows;
  root.Store = Store;
})(window);
