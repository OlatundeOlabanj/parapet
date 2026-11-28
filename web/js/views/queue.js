/* Approval queue: pending payments with approve and reject, and the large revoke button. */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI, Store = root.Store;

  function leftLine(r) {
    var left = Store.timeLeft(r);
    return left > 0 ? '<p class="small" data-countdown>' + UI.status('wait', 'Time left to approve') + ' <span class="num">' + UI.esc(Core.formatLeft(left)) + '</span>. After the 24 hour window it can only be rejected.</p>'
      : '<p class="small" data-countdown>' + UI.status('stop', 'Expired') + ' ' + UI.esc(Core.errorMessage('ApprovalExpired')) + '</p>';
  }
  function card(r, revoked) {
    var who = r.payeeName ? '<h3>' + UI.esc(r.payeeName) + '</h3>' : '<h3 class="num">' + UI.esc(Core.shortHex(r.payee, 8, 6)) + '</h3>';
    var why = r.reasonText ? '<p class="small">The agent says: "' + UI.esc(r.reasonText) + '" <span class="muted">(the agent\'s own words, not checked on chain)</span></p>'
      : '<p class="small muted">Reason hash <span class="num">' + UI.esc(Core.shortHex(r.reasonHash, 10, 6)) + '</span></p>';
    return '<article class="card enter" data-receipt="' + UI.esc(r.receiptId) + '">' +
      '<div class="row">' + who + '<strong class="num">' + UI.esc(Core.tusd(r.amount)) + '</strong></div>' +
      '<div class="small muted num addr">' + UI.esc(r.payee) + '</div>' + why +
      '<p class="small">' + UI.status('wait', 'Waiting for you') + ' since ' + UI.esc(Core.formatTime(r.queuedAt || r.time)) + '. The contract already checked the payee, the limits and your balance.</p>' +
      leftLine(r) + (revoked ? '<p class="small">This agent is revoked, so this payment can no longer be approved. You can reject it.</p>' : '') +
      '<div class="actions"><button class="btn" type="button" data-act="reject">Reject</button>' +
      '<button class="btn primary" type="button" data-act="approve"' + (revoked || Store.timeLeft(r) <= 0 ? ' disabled' : '') + '>Approve</button></div></article>';
  }

  function render(el) {
    el.innerHTML = '<h1>Waiting for you</h1><div id="q" class="stack"></div>';
    var box = el.querySelector('#q'), busy = false;

    function paint(snap) {
      if (Store.error) { box.innerHTML = '<p class="err">' + UI.esc(Store.error) + '</p>'; return; }
      if (!snap) { box.innerHTML = '<p class="muted">Loading...</p>'; return; }
      if (!snap.owner) { box.innerHTML = '<p>Connect your wallet to see payments waiting for you.</p><a class="btn primary" href="#/connect">Connect wallet</a>'; return; }
      var a = snap.agent, revoked = !!(a && a.revoked), html = '';
      if (snap.pending.length) {
        html += '<p class="muted">The agent asked to pay more than the amount you set for automatic payments. Nothing moves until you approve.</p>' + '<div class="queue-grid">' + snap.pending.map(function (r) { return card(r, revoked); }).join('') + '</div>';
      } else {
        html += '<div class="empty">' + Sentry.markup(Store.sentryState() === 'revoked' ? 'revoked' : 'idle') + '<p>Nothing is waiting for you.</p></div>';
      }
      html += '<div class="section">' + (a ? (revoked
        ? '<p>' + UI.status('stop', 'Agent revoked') + ' This agent key can never spend again.</p><button class="btn big-stop" type="button" disabled>Agent is revoked</button>'
        : '<h2>Stop the agent</h2><p class="small muted">Switch this agent key off for good. It takes effect on the next block.</p><button class="btn big-stop" type="button" id="revoke">Revoke agent</button>')
        : '<p class="muted">No agent is set up yet.</p>') + '</div>';
      box.innerHTML = html;
    }

    box.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button'); if (!b || busy) return;
      var snap = Store.snap;
      function run(p) { busy = true; p.then(function () { busy = false; }, function () { busy = false; }); }
      if (b.id === 'revoke') return run(Store.revoke());
      var art = b.closest('article'); if (!art) return;
      var row = snap.pending.filter(function (r) { return r.receiptId === art.getAttribute('data-receipt'); })[0]; if (!row) return;
      if (b.dataset.act === 'approve') run(Store.approve(row));
      if (b.dataset.act === 'reject') run(Store.reject(row));
    });

    var unsub = Store.subscribe(paint), tick = setInterval(function () { if (Store.snap) paint(Store.snap); }, 30000);
    paint(Store.snap); Store.load();
    return function () { unsub(); clearInterval(tick); };
  }

  root.App.register('queue', { title: 'Waiting for you', render: render });
})(window);
