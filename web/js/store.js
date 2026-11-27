/* Shared state for the screens. Reads through Api.backend, turns vault events into receipt rows,
   and owns the Sentry state. The Sentry changes only when something real happens in this session
   (a run result, an approval, a rejection, a revoke). It never replays "Paid" just because the page loaded. */
(function (root) {
  'use strict';
  var Core = root.Core, subs = [];
  var Store = { snap: null, loading: false, error: null, sentry: { state: 'idle', note: null }, run: null };

  /* The 24 hour approval window: when each waiting payment can no longer be approved. */
  Store.approvalWindow = Core.APPROVAL_WINDOW;
  Store.now = function () { var b = root.Api && root.Api.backend; return b && b.now ? b.now() : Math.floor(Date.now() / 1000); };
  Store.deadline = function (row) { return Number(row.queuedAt || row.time) + Store.approvalWindow; };
  Store.timeLeft = function (row) { return Store.deadline(row) - Store.now(); };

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

  /* The agent the screens talk about. Not simply the newest key: the red team authorises a short lived test key, and a
     revoked key stays revoked. Prefer a key that is not revoked and that made the latest payment, else the newest key. */
  function primaryAgent(agents, events) {
    if (!agents.length) return null;
    var live = agents.filter(function (a) { return !a.revoked; });
    if (!live.length) return agents[agents.length - 1];
    for (var i = events.length - 1; i >= 0; i--) {
      var e = events[i];
      if ((e.name === 'PaymentExecuted' || e.name === 'PaymentQueued') && e.args.agent) { var m = live.filter(function (a) { return low(a.agent) === low(e.args.agent); })[0]; if (m) return m; }
    }
    return live[live.length - 1];
  }

  Store.load = function () {
    var api = root.Api;
    if (!api.backend) { Store.error = api.error || 'No data source.'; notify(); return Promise.resolve(null); }
    var b = api.backend, owner = api.owner();
    if (!owner) { Store.snap = { owner: null }; notify(); return Promise.resolve(Store.snap); }
    Store.loading = true; Store.error = null;
    return Promise.all([b.balanceOf(owner), b.getAgents(owner), b.getEvents(owner), b.getPayeeNames(), b.approvalWindow ? b.approvalWindow() : Core.APPROVAL_WINDOW, b.hashLockOf ? b.hashLockOf(owner).catch(function () { return { supported: false, head: Core.ZERO32, remaining: 0, threshold: '0' }; }) : Promise.resolve({ supported: false, head: Core.ZERO32, remaining: 0, threshold: '0' })]).then(function (r) {
      Store.approvalWindow = r[4] || Core.APPROVAL_WINDOW;
      var balance = r[0], agents = r[1], events = r[2], names = r[3];
      var keys = {};
      events.forEach(function (e) { if (/^Payment(Executed|Queued)$/.test(e.name)) keys[e.args.receiptId] = 1; if (e.name === 'PaymentBlocked') keys[e.args.idempotencyKey] = 1; });
      return Promise.all(Object.keys(keys).map(function (k) { return b.getNote(k).then(function (n) { return [k, n]; }); })).then(function (pairs) {
        var notes = {}; pairs.forEach(function (p) { if (p[1]) notes[p[0]] = p[1]; });
        var rows = buildRows(events, names, notes), agent = primaryAgent(agents, events);
        var pending = rows.filter(function (x) { return x.kind === 'Waiting'; });
        Store.snap = { owner: owner, balance: balance, agents: agents, agent: agent, events: events, rows: rows, pending: pending, names: names, lock: r[5], loadedAt: Date.now() };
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
  Store.rowInner = function (r, opts) {
    var UI = root.UI, w = ROW_WORD[r.kind], cfg = root.PARAPET_CONFIG;
    var who = r.payeeName ? UI.esc(r.payeeName) : '<span class="num">' + UI.esc(Core.shortHex(r.payee, 8, 6)) + '</span>';
    var word = r.kind === 'Paid' && r.approved ? 'Paid, approved by you' : w[1];
    var msg = r.kind === 'Blocked' ? '<div class="small">' + UI.esc(Core.messageFor(r.reason)) + '</div>' : '';
    var link = cfg.mode === 'mock' ? '<span class="small muted">Explorer link (demo, will not open a real page)</span>'
      : '<a class="small" href="' + UI.esc(Core.explorerTx(cfg.chain.explorer, r.txHash)) + '" target="_blank" rel="noopener">View on explorer' + UI.icon('external') + '</a>';
    return '<div class="row"><span>' + UI.status(w[0], word) + '</span><span class="num"><strong>' + UI.esc(Core.tusd(r.amount)) + '</strong></span></div>' +
      '<div class="row small"><span>' + who + '</span><span class="muted">' + UI.esc(Core.formatTime(r.time)) + '</span></div>' + msg +
      (opts && opts.noLink ? '' : link);
  };
  Store.rowHtml = function (r, opts) { return '<li class="enter">' + Store.rowInner(r, opts) + '</li>'; };



  /* ---- agent runs: started here so a run keeps going when the person changes screen ---- */
  var pollTimer = null;
  Store.startRun = function (opts) {
    var b = root.Api.backend;
    if (Store.run && Store.run.status === 'running') return Promise.resolve(Store.run);
    Store.run = { runId: null, status: 'starting', steps: [], result: null, payment: null, hostile: !!opts.hostile, error: null };
    Store.setSentry('watching');
    return b.startRun({ owner: root.Api.owner(), merchantUrl: root.PARAPET_CONFIG.merchantUrl, resource: opts.resource, hostile: !!opts.hostile, gasless: !!opts.gasless }).then(function (r) {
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


  /* ---- owner actions: confirm in words, send, reload, move the Sentry only on the real result ---- */
  Store.explainError = function (e) {
    var UI = root.UI, code = e && e.code, args = (e && e.args) || {};
    if (code === 4001 || code === 'ACTION_REJECTED') return 'You closed the wallet request. Nothing was sent.';
    if (code === 'ApprovalBlocked') return Core.messageFor(args.reason) + ' The payment stays waiting. You can reject it.';
    if (Core.errorMessage(code)) return Core.errorMessage(code);
    if (code === 'NotPending') return 'This payment was already handled.';
    if (code === 'UnknownReceipt') return 'The contract does not know this payment.';
    if (code === 'AgentAlreadyRevoked') return 'This agent key is already switched off for good.';
    if (code === 'InsufficientVaultBalance') return 'The vault does not hold that much tUSD8.';
    if (code === 'InsufficientAllowance') return 'Approve the amount for the vault first.';
    if (code === 'InsufficientTokenBalance') return 'Your wallet does not hold that much tUSD8.';
    if (code === 'InvalidRules') return (args.problems || []).map(function (p) { return p.message; }).join(' ') || 'The contract would not accept these rules.';
    return (e && e.message) ? 'Something went wrong: ' + e.message : 'Something went wrong.';
  };

  function money(base) { return Core.tusd(base); }
  function whoOf(row) { return row.payeeName || Core.shortHex(row.payee, 8, 6); }

  Store.approve = function (row) {
    if (root.UI.needWallet()) return Promise.resolve(false);
    var snap = Store.snap, a = snap.agent, after = BigInt(snap.balance) - BigInt(row.amount), spent = BigInt(a.spentToday), spentAfter = spent + BigInt(row.amount);
    var needCode = Core.lockNeeds(snap.lock, row.amount);
    return root.UI.confirmSheet({
      title: needCode ? 'Approve this payment with a code?' : 'Approve this payment?',
      lines: ['You are about to send ' + money(row.amount) + ' to ' + whoOf(row) + '.',
        'Your vault balance goes from ' + money(snap.balance) + ' to ' + (after < 0n ? 'less than zero, so the contract will refuse it' : money(after.toString())) + '.',
        'It counts toward today\'s budget: ' + Core.formatAmount(spent.toString()) + ' of ' + money(a.rules.dailyBudget) + ' becomes ' + Core.formatAmount(spentAfter.toString()) + '. This cannot be undone.'].concat(needCode ? ['This amount is at or above your lock amount of ' + money(snap.lock.threshold) + ', so the next step asks for one of your one time codes.'] : []),
      confirm: needCode ? 'Continue' : 'Approve and send', cancel: 'Not now'
    }).then(function (yes) {
      if (!yes) return false;
      var send = needCode ? Store.askCode('Enter your code to approve', function (code) { return root.Api.backend.approvePaymentWithCode(root.Api.owner(), row.receiptId, code); })
        : root.Api.backend.approvePayment(root.Api.owner(), row.receiptId);
      return send.then(function (res) { if (res === false) return false; return res; }).then(function (res) {
        if (res === false) return false;
        root.UI.toast('Approved. ' + money(row.amount) + ' sent to ' + whoOf(row) + '.');
        return Store.load().then(function () { Store.setSentry('approved', 'You approved a payment of ' + money(row.amount) + '.'); return true; });
      }).catch(function (e) { root.UI.toast(Store.explainError(e), 7000); return Store.load().then(function () { return false; }); });
    });
  };

  /* Asks for the next hash lock code, checks it against the lock in this browser, then runs send(code). Resolves false when the person backs out. */
  Store.askCode = function (title, send) {
    var snap = Store.snap, l = snap.lock, info = root.Api.backend.info, UI = root.UI;
    return UI.codeSheet({
      title: title,
      lines: [Core.lockReservedOnly(l) ? 'Only the last code is left. It is kept for renewing or turning off the lock. The file is read only in this browser.' : 'Your hash lock has ' + l.remaining + (l.remaining === 1 ? ' code' : ' codes') + ' left. Each code works once and the file is read only in this browser.'],
      confirm: 'Use this code', cancel: 'Not now'
    }).then(function (text) {
      if (text === null) return false;
      var pick = Core.lockPickCode(text, l, info.chainId, info.vault, root.Api.owner());
      if (pick.error) { UI.toast(pick.error, 7000); return false; }
      return send(pick.code);
    });
  };

  Store.reject = function (row) {
    if (root.UI.needWallet()) return Promise.resolve(false);
    return root.UI.confirmSheet({
      title: 'Reject this payment?',
      lines: ['You are about to reject ' + money(row.amount) + ' to ' + whoOf(row) + '.', 'Nothing is sent and your balance stays ' + money(Store.snap.balance) + '. The agent can make a new request.'],
      confirm: 'Reject payment', cancel: 'Not now'
    }).then(function (yes) {
      if (!yes) return false;
      return root.Api.backend.rejectPayment(root.Api.owner(), row.receiptId).then(function () {
        root.UI.toast('Rejected. Nothing was sent.');
        return Store.load().then(function () { Store.setSentry('blocked', 'You rejected a payment. Nothing was spent.'); return true; });
      }).catch(function (e) { root.UI.toast(Store.explainError(e), 7000); return Store.load().then(function () { return false; }); });
    });
  };

  Store.revoke = function () {
    if (root.UI.needWallet()) return Promise.resolve(false);
    var snap = Store.snap, a = snap.agent; if (!a || a.revoked) return Promise.resolve(false);
    var n = snap.pending.length, total = snap.pending.reduce(function (t, r) { return t + BigInt(r.amount); }, 0n);
    var lines = ['Revoking is permanent. This agent key can never spend again, even if you set new rules for it. To give an agent an allowance again you must use a new key.'];
    if (n) lines.push(n + ' waiting ' + (n === 1 ? 'payment' : 'payments') + ' totalling ' + money(total.toString()) + ' can no longer be approved.');
    lines.push('Your vault balance of ' + money(snap.balance) + ' stays yours. You can withdraw it.');
    return root.UI.confirmSheet({ title: 'Revoke this agent for good?', lines: lines, confirm: 'Revoke for good', cancel: 'Keep agent', danger: true }).then(function (yes) {
      if (!yes) return false;
      return root.Api.backend.revokeAgent(root.Api.owner(), a.agent).then(function () {
        root.UI.toast('Agent revoked. It can no longer spend.');
        return Store.load().then(function () { Store.setSentry('revoked'); return true; });
      }).catch(function (e) { root.UI.toast(Store.explainError(e), 7000); return Store.load().then(function () { return false; }); });
    });
  };


  /* ---- red team: results are kept here so they survive a change of screen ---- */
  Store.redteam = { attacks: null, results: {}, running: {}, errors: {}, auth: {} };
  Store.loadAttacks = function () {
    if (Store.redteam.attacks) return Promise.resolve(Store.redteam.attacks);
    return root.Api.backend.attacks().then(function (r) { Store.redteam.attacks = r.attacks; notify(); return r.attacks; });
  };
  /* Live only: some attacks need the owner to authorise a short lived test key first (the expired key attack). */
  Store.authoriseTestKey = function (a) {
    if (root.UI.needWallet()) return Promise.resolve(false);
    var owner = root.Api.owner(), now = Math.floor(Date.now() / 1000);
    var rules = { dailyBudget: '100000', perPaymentCap: '100000', approvalThreshold: '100000', expiry: String(now + 60) };
    return root.UI.confirmSheet({
      title: 'Authorise the test key?',
      lines: ['You are about to let test key ' + Core.shortHex(a.ephemeralAgent, 6, 4) + ' spend up to ' + Core.tusd(rules.dailyBudget) + ' from your vault for 60 seconds.',
        'The engine uses this key only for the expired key attack. It switches itself off when the 60 seconds pass. Your wallet will ask you to confirm one transaction.'],
      confirm: 'Authorise for 60 seconds', cancel: 'Not now'
    }).then(function (yes) {
      if (!yes) return false;
      return root.Api.backend.setAgent(owner, a.ephemeralAgent, rules).then(function () {
        Store.redteam.auth[a.id] = { expiresAt: (now + 60) * 1000 }; notify(); return true;
      }).catch(function (e) { root.UI.toast(Store.explainError(e), 7000); return false; });
    });
  };
  Store.attackReady = function (a) {
    if (!(a.needsOwnerAction && a.ephemeralAgent && root.PARAPET_CONFIG.mode === 'live')) return true;
    var t = Store.redteam.auth[a.id]; return !!t && Date.now() > t.expiresAt;
  };
  Store.runAttack = function (id) {
    var rt = Store.redteam; if (rt.running[id]) return Promise.resolve(null);
    rt.running[id] = true; delete rt.errors[id]; delete rt.results[id]; Store.setSentry('watching', 'A red team attack is running.');
    return root.Api.backend.runAttack(id, root.Api.owner()).then(function (res) {
      rt.results[id] = res; rt.running[id] = false;
      return Store.load().then(function () { Store.setSentry(res.result && res.result.paymentStatus === 'Blocked' ? 'blocked' : 'idle', res.passed ? 'A red team attack was blocked.' : null); return res; });
    }).catch(function (e) { rt.running[id] = false; rt.errors[id] = (e && e.message) || String(e); Store.setSentry('idle'); notify(); return null; });
  };

  Store.buildRows = buildRows;
  root.Store = Store;
})(window);
