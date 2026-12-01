/* Receipts: every payment and every blocked attempt, with the plain message and an explorer link. */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI, Store = root.Store, cfg = root.PARAPET_CONFIG;
  var FILTERS = [['all', 'All'], ['Paid', 'Paid'], ['Blocked', 'Blocked'], ['Waiting', 'Waiting'], ['Rejected', 'Rejected']];
  var SENTRY_FOR = { Paid: 'approved', Blocked: 'blocked', Rejected: 'blocked', Waiting: 'idle' };
  var PAGE = 20;

  function line(label, value, cls) { return '<div class="kv"><dt>' + UI.esc(label) + '</dt><dd class="' + (cls || '') + '">' + value + '</dd></div>'; }
  function txLink(hash) {
    return cfg.mode === 'mock' ? '<span class="num addr">' + UI.esc(hash) + '</span> <span class="small muted">(demo hash, no real page)</span>'
      : '<a href="' + UI.esc(Core.explorerTx(cfg.chain.explorer, hash)) + '" target="_blank" rel="noopener"><span class="num addr">' + UI.esc(hash) + '</span>' + UI.icon('external') + '</a>';
  }

  /* One expandable row. The summary is the same row used on Home, the detail adds the proof. */
  function rowWithDetail(r) {
    var why = r.kind === 'Blocked' ? line('Why it was blocked', UI.esc(Core.messageFor(r.reason)) + ' <span class="muted small">(' + UI.esc(r.reason) + ')</span>') : '';
    var d = '<dl class="kvs">' + why +
      (r.reasonText ? line('The agent said', '"' + UI.esc(r.reasonText) + '" <span class="muted small">(not checked on chain)</span>') : '') +
      line('Payee', (r.payeeName ? UI.esc(r.payeeName) + '<br>' : '') + '<span class="num addr">' + UI.esc(r.payee) + '</span>') +
      line('Amount', '<span class="num">' + UI.esc(Core.tusd(r.amount)) + '</span>') +
      line('Time', UI.esc(Core.formatTime(r.time))) +
      (r.receiptId ? line('Receipt id', '<span class="num addr">' + UI.esc(r.receiptId) + '</span>') : line('Payment key', '<span class="num addr">' + UI.esc(r.idempotencyKey) + '</span>')) +
      (r.reasonHash ? line('Reason hash', '<span class="num addr">' + UI.esc(r.reasonHash) + '</span>') : '') +
      line('Transaction', txLink(r.txHash)) + '</dl>';
    return '<li class="enter"><details><summary>' + Store.rowInner(r, { noLink: true }) + '</summary><div class="detail">' + Sentry.markup(SENTRY_FOR[r.kind] || 'idle', 'sm') + d + '</div></details></li>';
  }

  function render(el) {
    el.innerHTML = '<h1>Receipts</h1><div id="r"></div>';
    var box = el.querySelector('#r'), filter = 'all', shown = PAGE;

    function paint(snap) {
      if (Store.error) { box.innerHTML = '<p class="err">' + UI.esc(Store.error) + '</p>'; return; }
      if (!snap) { box.innerHTML = UI.skeleton('Loading'); return; }
      if (!snap.owner) { box.innerHTML = '<p>Connect your wallet to see receipts.</p><a class="btn primary" href="#/connect">Connect wallet</a>'; return; }
      var counts = {}; snap.rows.forEach(function (r) { counts[r.kind] = (counts[r.kind] || 0) + 1; });
      var rows = snap.rows.filter(function (r) { return filter === 'all' || r.kind === filter; });
      var open = {}; [].forEach.call(box.querySelectorAll('details[open]'), function (d) { open[d.getAttribute('data-k')] = 1; });
      var html = '<p class="muted">Every payment the agent made and every attempt the contract blocked. Blocked attempts cost nothing.</p>' +
        '<div class="filters" role="group" aria-label="Filter receipts">' + FILTERS.map(function (f) {
          var n = f[0] === 'all' ? snap.rows.length : (counts[f[0]] || 0);
          return '<button type="button" class="btn" data-f="' + f[0] + '" aria-pressed="' + (filter === f[0]) + '">' + f[1] + ' <span class="num">' + n + '</span></button>';
        }).join('') + '</div>';
      html += '<div class="r-tools"><button type="button" class="btn" id="csv"' + (rows.length ? '' : ' disabled') + '>Export CSV</button></div>';
      if (!rows.length) html += '<div class="empty">' + Sentry.markup('idle', 'md') + '<p>' + (snap.rows.length ? 'No receipts of this kind.' : 'No payments yet.') + '</p></div>';
      else html += '<ul class="list" id="rl">' + rows.slice(0, shown).map(function (r) {
        return rowWithDetail(r).replace('<details>', '<details data-k="' + UI.esc(r.key) + '"' + (open[r.key] ? ' open' : '') + '>');
      }).join('') + '</ul>' + (rows.length > shown ? '<button class="btn block" type="button" id="more">Show more (' + (rows.length - shown) + ' left)</button>' : '');
      box.innerHTML = html;
    }

    /* The audit CSV is built here from the receipts already on screen (every row of the chosen filter). Nothing is sent anywhere. */
    function exportCsv() {
      var snap = Store.snap; if (!snap || !snap.rows) return;
      var rows = snap.rows.filter(function (r) { return filter === 'all' || r.kind === filter; });
      if (!rows.length) { UI.toast('There are no receipts to export.'); return; }
      var csv = Core.receiptsToCsv(rows, cfg.mode === 'mock' ? '' : cfg.chain.explorer);
      var blob = new Blob([csv], { type: 'text/csv;charset=utf-8' }), url = URL.createObjectURL(blob), a = document.createElement('a');
      a.href = url; a.download = 'parapet-receipts-' + new Date().toISOString().slice(0, 10) + '.csv';
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(url); }, 1000);
      UI.toast('Saved ' + rows.length + (rows.length === 1 ? ' receipt' : ' receipts') + ' as a CSV file.');
    }

    box.addEventListener('click', function (e) {
      var f = e.target.closest && e.target.closest('[data-f]'); if (f) { filter = f.getAttribute('data-f'); shown = PAGE; paint(Store.snap); return; }
      if (e.target.id === 'more') { shown += PAGE; paint(Store.snap); }
      if (e.target.id === 'csv') exportCsv();
    });
    var unsub = Store.subscribe(paint);
    paint(Store.snap); Store.load();
    return unsub;
  }

  root.App.register('receipts', { title: 'Receipts', render: render });
})(window);
