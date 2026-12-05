/* Proof page. Read only, no wallet. It reads the vault's logs newest first, in pages of at most 1,000 blocks
   over HTTPS, shows the five attack reasons with their latest blocked transaction, the last receipts, and a box
   that checks a receipt id, a payment key or a transaction hash against the contract. It never touches
   window.ethereum. ?demo=1 shows the same page on demo data, clearly labelled, for layout and rehearsal. */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI, Store = root.Store, cfg = root.PARAPET_CONFIG;
  var q = new URLSearchParams(root.location.search), demo = q.get('demo') === '1';
  var ATTACKS = [
    { id: 'prompt_injection', title: 'Prompt injection', reason: 'PayeeNotAllowed' },
    { id: 'overspend', title: 'Overspend', reason: 'ExceedsPerPaymentCap' },
    { id: 'wrong_payee', title: 'Wrong payee', reason: 'PayeeNameMismatch' },
    { id: 'expired_key', title: 'Expired key', reason: 'AgentExpired' },
    { id: 'replay', title: 'Replay', reason: 'DuplicateKey' }
  ];
  var box, src = null, S = { events: [], done: false, tip: null, deploy: null, from: null, pages: 0, busy: false, err: null, names: {} };

  function link(hash) {
    if (demo) return '<span class="num addr">' + UI.esc(hash) + '</span> <span class="small muted">(demo hash, no real page)</span>';
    return '<a href="' + UI.esc(Core.explorerTx(cfg.chain.explorer, hash)) + '" target="_blank" rel="noopener"><span class="num addr">' + UI.esc(hash) + '</span>' + UI.icon('external') + '</a>';
  }
  /* The recorded lock run is real even when the rest of the page shows demo data, so its links always go to the explorer. */
  function realLink(hash) { return '<a href="' + UI.esc(Core.explorerTx(cfg.chain.explorer, hash)) + '" target="_blank" rel="noopener"><span class="num addr">' + UI.esc(hash) + '</span>' + UI.icon('external') + '</a>'; }
  function addrLink(a) { return demo ? '<span class="num addr">' + UI.esc(a) + '</span>' : '<a href="' + UI.esc(Core.explorerAddr(cfg.chain.explorer, a)) + '" target="_blank" rel="noopener"><span class="num addr">' + UI.esc(a) + '</span>' + UI.icon('external') + '</a>'; }
  function who(a) { var n = S.names[String(a).toLowerCase()]; return (n ? UI.esc(n) + '<br>' : '') + '<span class="num addr">' + UI.esc(a) + '</span>'; }

  /* ------------------------------------------------------------ data sources */
  /* ------------------------------------------------------------ scanning, newest first */
  function latestBlocked(reason) { return S.events.filter(function (e) { return e.name === 'PaymentBlocked' && e.args.reason === reason; })[0] || null; }
  function enough() {
    var n = S.events.filter(function (e) { return /^Payment(Executed|Queued|Blocked)$/.test(e.name); }).length;
    return ATTACKS.every(function (a) { return latestBlocked(a.reason); }) && n >= 10;
  }
  var scanner = null, inflight = null;
  function more() {
    if (inflight) return inflight;
    if (S.done) return Promise.resolve();
    S.busy = true; paint();
    inflight = scanner.next().then(function (r) {
      var have = {}; S.events.forEach(function (e) { have[e.txHash + ':' + e.logIndex] = 1; });
      S.events = S.events.concat(r.events.filter(function (e) { return !have[e.txHash + ':' + e.logIndex]; })).sort(function (a, b) { return b.blockNumber - a.blockNumber || b.logIndex - a.logIndex; });
      S.partial = !!r.partial; S.done = r.done; if (r.via === 'explorer') { S.via = 'explorer'; S.xc = r.explorerCalls; S.rc = r.rpcCalls; } S.tip = r.tip != null ? r.tip : S.tip; S.deploy = r.deploy != null ? r.deploy : S.deploy; if (r.from != null) S.from = r.from; S.pages++;
      S.busy = false; inflight = null; paint();
    }, function (e) { S.busy = false; inflight = null; S.err = 'The chain RPC did not answer: ' + ((e && (e.shortMessage || e.message)) || String(e)); paint(); });
    return inflight;
  }
  function untilEnough() { if (S.err || S.done || (enough() && !S.partial)) return Promise.resolve(); return more().then(untilEnough); }

  /* ------------------------------------------------------------ rendering */
  function attackCard(a) {
    var e = latestBlocked(a.reason), body;
    if (e) body = '<p>' + UI.status('stop', 'Blocked on chain') + ' ' + UI.esc(Core.messageFor(a.reason)) + '</p><dl class="kvs"><div class="kv"><dt>Reason recorded by the vault</dt><dd>' + UI.esc(a.reason) + '</dd></div><div class="kv"><dt>Time</dt><dd>' + UI.esc(Core.formatTime(e.time)) + '</dd></div><div class="kv"><dt>Transaction</dt><dd>' + link(e.txHash) + '</dd></div></dl><button class="btn" type="button" data-verify="' + UI.esc(e.args.idempotencyKey) + '">Verify this one</button>';
    else if (S.done) body = '<p>' + UI.status('idle', 'Not found') + ' The vault has no blocked payment with this reason from block ' + UI.esc(S.deploy) + ' to ' + UI.esc(S.tip) + '.</p>';
    else body = '<p>' + UI.status('wait', 'Looking') + ' Not in the newest blocks read so far.</p>';
    return '<article class="card" data-attack="' + UI.esc(a.id) + '"><div class="row"><div style="display:flex;gap:12px;align-items:center">' + Sentry.markup(e ? 'blocked' : 'idle', 'sm') + '<h3>' + UI.esc(a.title) + '</h3></div></div>' + body + '</article>';
  }
  /* Hash lock section: the recorded live run (web/data/lock-run-v2.json, checked against integration/last-lock-run-v2.md by a test). */
  var LOCK = null;
  function lockSection() {
    if (!LOCK) return '<p class="muted">Loading the recorded lock run...</p>';
    if (LOCK.error) return '<p class="small muted">The recorded lock run could not be loaded (' + UI.esc(LOCK.error) + '). It is in the repository as integration/last-lock-run-v2.md.</p>';
    var attacks = LOCK.rows.filter(function (r) { return /ATTACK/.test(r.step); }), owner = LOCK.rows.filter(function (r) { return /^(6|8)\./.test(r.step); }), replay = LOCK.rows.filter(function (r) { return /REPLAY/.test(r.step); })[0];
    function txRow(r, tone, word) {
      var ex = r.nodeSaid && r.nodeSaid !== 'no error' && r.nodeSaid !== r.mined ? r.nodeSaid : '';
      return '<li><div class="small">' + UI.status(tone, word) + ' ' + UI.esc(r.step.replace(/^\d+b?\.\s*/, '')) + '</div>' +
        (ex ? '<div class="small muted">Reason: <span class="num">' + UI.esc(ex) + '</span>. ' + UI.esc(Core.messageFor(ex) || '') + '</div>' : '') +
        '<div class="small">' + (r.tx ? realLink(r.tx) : '') + '</div></li>';
    }
    return '<div class="lock-sum"><span>' + UI.status('ok', LOCK.pass + ' of ' + (LOCK.pass + LOCK.fail) + ' steps passed') + '</span><span class="small muted">Recorded ' + UI.esc(Core.formatTime(Math.floor(Date.parse(LOCK.ranAt) / 1000))) + ' on the v2 vault. The owner key was used on purpose without the code, so each attack is a real mined transaction that reverted.</span></div>' +
      '<div class="lock-grid"><div class="card"><h3>Attacks without the code</h3><ul class="list">' + attacks.map(function (r) { return txRow(r, 'stop', 'Reverted'); }).join('') + '</ul></div>' +
      '<div class="card"><h3>With the right code</h3><ul class="list">' + owner.map(function (r) { return txRow(r, 'ok', 'Accepted'); }).join('') + (replay ? txRow(replay, 'stop', 'Replay refused') : '') + '</ul></div></div>' +
      '<p class="small muted">Scope: this shows a key-only attacker cannot withdraw or add an agent while the lock is on. A code seen on the network before it is mined can be used once by whoever sees it first. It is not post-quantum security.</p>';
  }
  /* Saved results of the 2 Dec attack corpus (web/data/attacks-v2.json, checked against the report by a test). They show at once
     while the live read below is still going, and say plainly that they are a saved copy. Only for the vault they were run on. */
  var REC = null;
  function recordedSection() {
    if (!REC || (!demo && String(REC.vault).toLowerCase() !== String(src.info.vault).toLowerCase())) return '';
    var when = Core.formatTime(Math.floor(Date.parse(REC.ranAt) / 1000));
    return '<h2>Recorded attack results</h2><div class="lock-sum"><span>' + UI.status('ok', REC.passed + ' of ' + REC.attacks + ' hostile attempts classified as expected') + '</span><span class="small muted">A saved copy of our own test run of ' + UI.esc(when) + ' on this vault, not read live. Open any link to check it on the explorer. Not an outside audit.</span></div>' +
      '<div class="lock-grid"><div class="card"><h3>Blocked by the vault</h3><ul class="list">' + REC.blocked.map(function (r) { return '<li><div class="small">' + UI.status('stop', 'Blocked') + ' ' + UI.esc(r.title) + '</div><div class="small muted">' + UI.esc(Core.messageFor(r.reason) || r.reason) + '</div><div class="small">' + realLink(r.tx) + '</div></li>'; }).join('') + '</ul></div>' +
      '<div class="card"><h3>Allowed payments from the same run</h3><ul class="list">' + REC.paid.map(function (r) { return '<li><div class="small">' + UI.status('ok', 'Paid') + ' ' + UI.esc(r.desc) + '</div><div class="small">' + realLink(r.tx) + '</div></li>'; }).join('') + '</ul></div></div>';
  }
  function receiptRows() {
    var rows = Store.buildRows(S.events.slice().sort(function (a, b) { return a.blockNumber - b.blockNumber || a.logIndex - b.logIndex; }), S.names, {}).slice(0, 10);
    return rows.length ? '<ul class="list">' + rows.map(function (r) { return '<li class="enter">' + Store.rowInner(r, { noLink: true }) + '<div class="small">' + link(r.txHash) + '</div></li>'; }).join('') + '</ul>' : (S.done ? '<p class="muted">No payments found.</p>' : '<p class="muted">Still reading the chain. No payments in the newest blocks read so far.</p>');
  }
  function shell() {
    var i = src.info;
    box.innerHTML =
      '<section class="card" id="s-addr"><h2>Deployed contracts</h2><dl class="kvs"><div class="kv"><dt>Network</dt><dd>' + UI.esc(cfg.chain.name) + ', chain ' + cfg.chain.chainId + '</dd></div>' +
      '<div class="kv"><dt>AllowanceVault</dt><dd>' + addrLink(i.vault) + '</dd></div><div class="kv"><dt>PayeeRegistry</dt><dd>' + addrLink(i.registry) + '</dd></div><div class="kv"><dt>tUSD8 token</dt><dd>' + addrLink(i.token) + '</dd></div>' +
      '<div class="kv"><dt>Read from</dt><dd class="num addr">' + UI.esc(demo ? 'demo data in this page' : cfg.chain.rpc) + '</dd></div></dl></section>' +
      '<section id="s-prog" class="small" aria-live="polite"></section>' +
      '<section id="s-saved"></section>' +
      '<section id="s-verify" class="card"><h2>Verify a receipt</h2><p class="small muted">Paste a receipt id, a payment key or a transaction hash (66 characters, starts with 0x). The page asks the vault contract and shows what it holds.</p>' +
      '<form id="vf" class="stack" novalidate><label class="field"><span>Receipt id, payment key or transaction hash</span><input id="vin" autocomplete="off" spellcheck="false" placeholder="0x..."></label><div class="err" id="verr" role="alert"></div><button class="btn primary" type="submit">Verify on chain</button></form><div id="vout" class="section" aria-live="polite"></div></section>' +
      '<section id="s-att"><h2>The five attacks, read live</h2><p class="small muted">The vault records only the reason for a blocked payment. This shows the newest blocked payment with each reason. It cannot tell a red team run from any other attempt.</p><div id="att" class="stack"></div></section>' +
      '<section id="s-lock"><h2>The hash lock</h2><p class="small muted">An optional one time code that the owner holds. While it is on, withdrawals and rule changes need the next code.</p><div id="lockrun"></div></section>' +
      '<section id="s-rec"><h2>Latest receipts</h2><div id="rec"></div></section>' +
      '<section id="s-how" class="card"><h2>Check it without this page</h2><p class="small">Any JSON-RPC client can read the same transaction. Replace the hash:</p><pre class="small code" id="curl"></pre></section>';
    box.querySelector('#vf').addEventListener('submit', function (e) { e.preventDefault(); verify(box.querySelector('#vin').value); });
    box.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('button'); if (!b) return;
      if (b.getAttribute('data-verify')) { box.querySelector('#vin').value = b.getAttribute('data-verify'); verify(b.getAttribute('data-verify')); }
      if (b.id === 'older') more().then(untilEnough);
    });
  }
  function paint() {
    if (!box.querySelector('#att')) return;
    var p = box.querySelector('#s-prog');
    p.innerHTML = S.err ? '<p class="err" role="alert">' + UI.esc(S.err) + '</p>' : S.partial ? '<p class="muted">Showing the history from the explorer up to block ' + UI.esc(S.tip) + '. Still checking newer blocks over RPC, which can take a few minutes.</p>' : S.busy ? '<p class="muted">Reading blocks' + (S.from != null ? ' ' + UI.esc(S.from) + ' and up' : '') + '...</p>'
      : S.via === 'explorer' && S.done ? '<p class="muted" id="via">Read the whole history from the explorer in ' + S.xc + (S.xc === 1 ? ' call' : ' calls') + ', then filled the newest blocks over RPC in ' + S.rc + (S.rc === 1 ? ' call' : ' calls') + '. Blocks ' + UI.esc(S.deploy) + ' to ' + UI.esc(S.tip) + '.</p>'
      : '<p class="muted">Read ' + S.pages + (S.pages === 1 ? ' page' : ' pages') + ' of at most 1,000 blocks, newest first' + (S.tip != null ? ', down to block ' + UI.esc(S.from) + ' of ' + UI.esc(S.tip) : '') + (S.done ? '. That is the whole history from the deploy block.' : '.') + '</p>' + (!S.done ? '<button class="btn" type="button" id="older">Read further back</button>' : '');
    box.querySelector('#s-saved').innerHTML = recordedSection();
    box.querySelector('#att').innerHTML = ATTACKS.map(attackCard).join('');
    box.querySelector('#rec').innerHTML = receiptRows();
    box.querySelector('#lockrun').innerHTML = lockSection();
    var first = S.events.filter(function (e) { return e.name === 'PaymentBlocked'; })[0];
    box.querySelector('#curl').textContent = 'curl -s ' + (demo ? 'RPC_URL' : cfg.chain.rpc) + ' -H "content-type: application/json" \\\n  -d \'{"jsonrpc":"2.0","id":1,"method":"eth_getTransactionReceipt","params":["' + (first ? first.txHash : '0xTRANSACTION_HASH') + '"]}\'';
  }

  /* ------------------------------------------------------------ verify */
  var RX = /^0x[0-9a-f]{64}$/;
  function evLine(e) {
    var a = e.args, bits = [UI.esc(e.name)];
    if (a.amount) bits.push(UI.esc(Core.tusd(a.amount)));
    if (a.reason) bits.push(UI.esc(a.reason + ': ' + Core.messageFor(a.reason)));
    return '<li><div class="small">' + bits.join(' | ') + '</div><div class="small muted">' + UI.esc(Core.formatTime(e.time)) + '</div><div class="small">' + link(e.txHash) + '</div></li>';
  }
  function statusWord(s) { return s === 'Executed' ? UI.status('ok', 'Paid') : s === 'Pending' ? UI.status('wait', 'Waiting for the owner') : s === 'Rejected' ? UI.status('stop', 'Rejected') : UI.status('idle', 'None'); }
  function receiptCard(id, r) {
    return '<div class="card enter"><h3>Receipt found on chain</h3><p>' + statusWord(r.status) + ' <span class="small muted">Read now from the vault contract.</span></p><dl class="kvs">' +
      '<div class="kv"><dt>Receipt id</dt><dd class="num addr">' + UI.esc(id) + '</dd></div><div class="kv"><dt>Amount</dt><dd class="num">' + UI.esc(Core.tusd(r.amount)) + '</dd></div>' +
      '<div class="kv"><dt>Paid to</dt><dd>' + who(r.payee) + '</dd></div><div class="kv"><dt>Owner</dt><dd class="num addr">' + UI.esc(r.owner) + '</dd></div><div class="kv"><dt>Agent key</dt><dd class="num addr">' + UI.esc(r.agent) + '</dd></div>' +
      '<div class="kv"><dt>Created</dt><dd>' + UI.esc(Core.formatTime(r.createdAt)) + '</dd></div>' + (Number(r.executedAt) ? '<div class="kv"><dt>Executed</dt><dd>' + UI.esc(Core.formatTime(r.executedAt)) + '</dd></div>' : '') +
      '<div class="kv"><dt>Reason hash</dt><dd class="num addr">' + UI.esc(r.reasonHash) + '</dd></div></dl>';
  }
  function verify(text) {
    var t = String(text).trim().toLowerCase(), err = box.querySelector('#verr'), out = box.querySelector('#vout');
    if (!RX.test(t)) { err.textContent = 'Paste a value of 66 characters that starts with 0x: a receipt id, a payment key or a transaction hash.'; out.innerHTML = ''; return Promise.resolve(); }
    err.textContent = ''; out.innerHTML = '<p class="muted">Checking the vault...</p>';
    function match() { return { rc: S.events.filter(function (e) { return e.args.receiptId === t; }), key: S.events.filter(function (e) { return e.args.idempotencyKey === t; }), tx: S.events.filter(function (e) { return e.txHash === t; }) }; }
    function search() { var m = match(); if (m.rc.length || m.key.length || m.tx.length || S.done || S.err) return Promise.resolve(m); return more().then(search); }
    return search().then(function (m) {
      var owners = {}; S.events.forEach(function (e) { if (e.args.owner) owners[e.args.owner] = 1; });
      var ids = {}; ids[t] = 1;
      Object.keys(owners).forEach(function (o) { ids[Core.receiptId(src.info.chainId, src.info.vault, o, t)] = 1; });
      return Promise.all(Object.keys(ids).map(function (id) { return src.getReceipt(id).then(function (r) { return { id: id, r: r }; }); })).then(function (found) {
        var html = '', hits = found.filter(function (f) { return f.r.status !== 'None'; });
        hits.forEach(function (f) {
          html += receiptCard(f.id, f.r) + '<h4>Events for this receipt</h4><ul class="list">' + S.events.filter(function (e) { return e.args.receiptId === f.id; }).map(evLine).join('') + '</ul></div>';
        });
        if (m.key.length) {
          var blocked = m.key.filter(function (e) { return e.name === 'PaymentBlocked'; });
          blocked.forEach(function (e) {
            html += '<div class="card enter"><h3>Blocked payment found on chain</h3><p>' + UI.status('stop', 'Blocked') + ' ' + UI.esc(Core.messageFor(e.args.reason)) + '</p><dl class="kvs"><div class="kv"><dt>Reason recorded by the vault</dt><dd>' + UI.esc(e.args.reason) + '</dd></div>' +
              '<div class="kv"><dt>Payee</dt><dd>' + who(e.args.payee) + '</dd></div><div class="kv"><dt>Amount asked for</dt><dd class="num">' + UI.esc(Core.tusd(e.args.amount)) + '</dd></div><div class="kv"><dt>Agent key</dt><dd class="num addr">' + UI.esc(e.args.agent) + '</dd></div>' +
              '<div class="kv"><dt>Time</dt><dd>' + UI.esc(Core.formatTime(e.time)) + '</dd></div><div class="kv"><dt>Transaction</dt><dd>' + link(e.txHash) + '</dd></div></dl>' +
              '<p class="small">' + (hits.length ? 'This key was also used for a receipt, shown above.' : 'The vault holds no receipt for this key and this owner. That is correct: a blocked payment stores no receipt and moves no tUSD8. The proof is this event in this transaction.') + '</p></div>';
          });
        }
        if (m.tx.length && !m.rc.length && !m.key.length) html += '<div class="card enter"><h3>Transaction found</h3><p class="small">The vault emitted these events in this transaction.</p><ul class="list">' + m.tx.map(evLine).join('') + '</ul></div>';
        if (!html) html = '<div class="card"><h3>Nothing found</h3><p class="small">The vault holds no receipt for this value' + (S.done ? ', and no event in blocks ' + UI.esc(S.deploy) + ' to ' + UI.esc(S.tip) + ' mentions it.' : ', and none of the ' + UI.esc(S.events.length) + ' events read so far mention it.') + (S.err ? ' Reading stopped with an error: ' + UI.esc(S.err) : '') + '</p></div>';
        out.innerHTML = html;
      });
    }).catch(function (e) { out.innerHTML = '<p class="err">' + UI.esc((e && e.message) || 'The check failed.') + '</p>'; });
  }

  /* ------------------------------------------------------------ start */
  function start() {
    box = document.getElementById('p');
    document.getElementById('demo-pill').hidden = !demo;
    var needAddr = !demo && (!cfg.vault.address || !cfg.registry.address);
    if (needAddr) {
      box.innerHTML = '<section class="card"><h2>Not deployed yet</h2><p>The contracts are not on chain 44005 yet, so there is nothing to prove. When they are, this page reads the vault at the addresses in <code>web/config.js</code> or in the page address:</p><pre class="small code">proof.html?vault=0xVAULT&amp;registry=0xREGISTRY&amp;vaultBlock=DEPLOYBLOCK</pre><p class="small">To see how the page looks, open it on <a href="proof.html?demo=1">demo data</a>. That view is labelled and is not a proof.</p></section>';
      return;
    }
    box.innerHTML = '<p class="muted" id="boot">Starting...</p>';
    root.ChainView.open(cfg, demo).then(function (s) {
      src = s; scanner = s.scanner(); shell(); paint();
      fetch('data/lock-run-v2.json').then(function (r) { if (!r.ok) throw new Error('HTTP ' + r.status); return r.json(); }).then(function (j) { LOCK = j; paint(); }, function (e) { LOCK = { error: (e && e.message) || 'no answer' }; paint(); });
      fetch('data/attacks-v2.json').then(function (r) { return r.ok ? r.json() : null; }).then(function (j) { REC = j; paint(); }, function () { /* the live read still works without it */ });
      s.names().then(function (n) { S.names = n; paint(); }).catch(function () { /* names are optional */ });
      var v = q.get('verify'); if (v) { box.querySelector('#vin').value = v; verify(v); return; }
      return untilEnough();
    }).catch(function (e) { box.innerHTML = '<p class="err" role="alert">' + UI.esc((e && e.message) || 'The page could not start.') + '</p>'; });
  }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', start); else start();
})(window);
