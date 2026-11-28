/* Rules: put tUSD8 in the vault, give an agent key an allowance written as sentences, and choose who it may pay.
   Rules validate with Core.validateRules, which mirrors the contract's own checks. */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI, Store = root.Store, Api = root.Api;
  var DAYS = [[1, '1 day'], [7, '7 days'], [30, '30 days'], [90, '90 days']];
  var FIELD_FOR = { perPaymentCap: 'cap', approvalThreshold: 'thr', expiry: 'days', all: 'daily' };

  function plain(base) { return Core.formatAmount(base).replace(/,/g, ''); }
  function nowSec() { return Math.floor(Date.now() / 1000); }
  function amountInput(id, label, value) {
    return '<input class="inl num" id="' + id + '" inputmode="decimal" autocomplete="off" aria-label="' + label + '" value="' + UI.esc(value) + '">';
  }

  /* Turns the form values into contract rules, or a list of problems. */
  function readForm(f, current) {
    var errs = [], daily = Core.parseAmount(f.daily), cap = Core.parseAmount(f.cap), thr = f.never ? cap : Core.parseAmount(f.thr);
    if (daily === null) errs.push({ field: 'daily', message: 'Use a number for the daily budget, with at most 6 decimals.' });
    if (cap === null) errs.push({ field: 'cap', message: 'Use a number for the most per payment, with at most 6 decimals.' });
    if (thr === null && !f.never) errs.push({ field: 'thr', message: 'Use a number for the amount that needs your approval, with at most 6 decimals.' });
    var expiry = f.days === 'keep' && current ? current.expiry : String(nowSec() + Number(f.days) * 86400);
    if (errs.length) return { errs: errs };
    var rules = { dailyBudget: daily, perPaymentCap: cap, approvalThreshold: thr, expiry: expiry };
    var v = Core.validateRules(rules, nowSec()).map(function (e) { return { field: FIELD_FOR[e.field] || 'daily', message: e.message }; });
    return { rules: rules, errs: v };
  }

  function sentence(r) {
    var never = BigInt(r.approvalThreshold) >= BigInt(r.perPaymentCap);
    return 'The agent may spend up to ' + Core.tusd(r.dailyBudget) + ' a day and ' + Core.tusd(r.perPaymentCap) + ' per payment. ' +
      (never ? 'No payment waits for your approval.' : 'Payments over ' + Core.tusd(r.approvalThreshold) + ' wait for you.') +
      ' The key stops working on ' + Core.formatTime(r.expiry) + '.';
  }

  function render(el) {
    el.innerHTML = '<h1>Rules</h1><p class="muted">Give an agent a small allowance and say who it may pay. The contract enforces every rule on this page.</p>' +
      '<div class="stack"><section id="worst" class="card" aria-label="Worst case if the agent key is stolen"></section><section id="funds" class="card" aria-label="Vault funds"></section><section id="lock" class="card" aria-label="Hash lock for large amounts"></section><section id="agent" class="card" aria-label="Agent rules"></section><section id="allow" class="card" aria-label="Payees the agent may pay"></section></div>';
    var worst = el.querySelector('#worst'), funds = el.querySelector('#funds'), lockBox = el.querySelector('#lock'), agentBox = el.querySelector('#agent'), allow = el.querySelector('#allow');
    var sig = { funds: '', lock: '', agent: '', allow: '' }, form = null, wallet = { balance: '0', allowance: '0' }, busy = false;

    function guard(p) { busy = true; return p.then(function (v) { busy = false; return v; }, function (e) { busy = false; throw e; }); }

    /* ------------------------------------------------------------ worst case */
    function paintWorst(snap) {
      var a = snap.agent;
      if (!a) { worst.hidden = true; return; }
      worst.hidden = false;
      var res = Core.blastRadius({ rules: a.rules, spentToday: a.spentToday, balance: snap.balance, now: nowSec(), revoked: a.revoked, allowedPayees: list.filter(function (p) { return p.allowed; }).length });
      worst.innerHTML = '<h2>Worst case</h2><p id="worstline">' + UI.esc(Core.blastSentence(res)) + '</p>' + (res.why === 'ok' ? '<p class="small muted">The budget resets at 00:00 UTC. Until you revoke the key, that is the most it could move each day.</p>' : '') +
        (a.revoked ? '' : '<button class="btn big-stop" type="button" id="wrevoke">Revoke agent</button>');
      var b = worst.querySelector('#wrevoke'); if (b) b.onclick = function () { Store.revoke().then(function () { refresh(); }); };
    }

    /* ------------------------------------------------------------ funds */
    function paintFunds(snap) {
      var s = snap.balance + '|' + wallet.balance + '|' + wallet.allowance; if (s === sig.funds) return; sig.funds = s;
      funds.innerHTML = '<h2>Vault funds</h2><div class="row"><span>In the vault</span><strong class="num">' + Core.tusd(snap.balance) + '</strong></div>' +
        '<div class="row"><span>In your wallet</span><span class="num">' + Core.tusd(wallet.balance) + '</span></div>' +
        (BigInt(wallet.balance) === 0n ? '<p class="small muted">Your wallet holds no tUSD8. The QDay testnet faucet gives test tUSD8 once per day per address. Test amounts are small, 1.00 tUSD8 is plenty.</p>' : '') +
        '<div class="stack"><label class="field"><span>Amount in tUSD8</span><input id="famt" inputmode="decimal" autocomplete="off" placeholder="1.00"></label><div class="err" id="ferr" role="alert"></div>' +
        '<div class="actions-row"><button class="btn primary" type="button" id="dep">Deposit</button><button class="btn" type="button" id="wd">Withdraw</button></div></div>';
      funds.querySelector('#dep').onclick = deposit; funds.querySelector('#wd').onclick = withdraw;
    }
    function amountFromBox() {
      var t = funds.querySelector('#famt').value, v = Core.parseAmount(t), err = funds.querySelector('#ferr');
      if (v === null || BigInt(v) === 0n) { err.textContent = 'Enter an amount above 0 with at most 6 decimals.'; return null; }
      err.textContent = ''; return v;
    }
    function deposit() {
      if (busy || UI.needWallet()) return; var v = amountFromBox(), snap = Store.snap; if (v === null) return;
      if (BigInt(v) > BigInt(wallet.balance)) { funds.querySelector('#ferr').textContent = 'Your wallet holds only ' + Core.tusd(wallet.balance) + '.'; return; }
      var needApprove = BigInt(wallet.allowance) < BigInt(v);
      UI.confirmSheet({
        title: 'Deposit into the vault?',
        lines: [(needApprove ? 'Your wallet will ask you twice. First to let the vault take exactly ' + Core.tusd(v) + ', then to deposit it.' : 'Your wallet will ask you to confirm the deposit.'),
          'Your vault balance goes from ' + Core.tusd(snap.balance) + ' to ' + Core.tusd((BigInt(snap.balance) + BigInt(v)).toString()) + '. You can withdraw it at any time.'],
        confirm: 'Deposit ' + Core.tusd(v), cancel: 'Not now'
      }).then(function (yes) {
        if (!yes) return;
        var b = Api.backend, o = Api.owner();
        return guard((needApprove ? b.approveToken(o, v) : Promise.resolve()).then(function () { return b.deposit(o, v); })).then(function () {
          UI.toast('Deposited ' + Core.tusd(v) + '.'); return refresh();
        }).catch(function (e) { UI.toast(Store.explainError(e), 7000); return refresh(); });
      });
    }
    function withdraw() {
      if (busy || UI.needWallet()) return; var v = amountFromBox(), snap = Store.snap; if (v === null) return;
      if (BigInt(v) > BigInt(snap.balance)) { funds.querySelector('#ferr').textContent = 'The vault holds only ' + Core.tusd(snap.balance) + '.'; return; }
      UI.confirmSheet({ title: 'Withdraw from the vault?', lines: ['Your vault balance goes from ' + Core.tusd(snap.balance) + ' to ' + Core.tusd((BigInt(snap.balance) - BigInt(v)).toString()) + '. The agent can only spend what stays in the vault.'], confirm: 'Withdraw ' + Core.tusd(v), cancel: 'Not now' }).then(function (yes) {
        if (!yes) return;
        var coded = Core.lockActive(snap.lock);
        var send = coded ? Store.askCode('Enter your code to withdraw', function (code) { return Api.backend.withdrawWithCode(Api.owner(), v, code); }) : Api.backend.withdraw(Api.owner(), v);
        return guard(send).then(function (res) { if (res === false) return; UI.toast('Withdrew ' + Core.tusd(v) + '.'); return refresh(); }).catch(function (e) { UI.toast(Store.explainError(e), 7000); return refresh(); });
      });
    }

    /* ------------------------------------------------------------ hash lock (T1.15) */
    var SCOPE = 'While the lock is on, someone who holds just your owner key cannot withdraw, change an agent, allow a new payee or approve a large payment without a code from your file. Your agent keeps paying inside the rules it already has. A code that is visible on the network before it is confirmed can be used once by whoever sees it first. The lock does not make the key or the chain quantum safe.';
    var lastChain = null;
    function saveFile(chain) {
      var body = JSON.stringify({ note: 'Parapet hash lock codes. Keep this file offline. Anyone with it can approve large payments from your vault. Each code works once, last to first.', domain: chain.domain, anchor: chain.anchor, length: chain.length, codes: chain.codes }, null, 2);
      try {
        var url = URL.createObjectURL(new Blob([body], { type: 'application/json' })), a = document.createElement('a');
        a.href = url; a.download = 'parapet-lock-codes.json'; document.body.appendChild(a); a.click(); document.body.removeChild(a);
        setTimeout(function () { URL.revokeObjectURL(url); }, 4000);
      } catch (e) { /* the sheet below still tells the person to save the file */ }
    }
    function paintLock(snap) {
      var l = snap.lock || { supported: false }, s = JSON.stringify(l) + (lastChain ? '1' : '0'); if (s === sig.lock) return; sig.lock = s;
      if (!snap.owner) { lockBox.innerHTML = ''; return; }
      if (!l.supported) {
        lockBox.innerHTML = '<h2>Hash lock</h2><p class="muted" id="lockstate">' + UI.status('idle', 'Not on this vault') + ' This vault was deployed before the hash lock existed. A newer vault with the lock is being prepared. Your funds and rules are not affected.</p><p class="small muted">' + UI.esc(SCOPE) + '</p>';
        return;
      }
      var active = Core.lockActive(l), reserved = Core.lockReservedOnly(l), used = false;
      var head = '<h2>Hash lock</h2>' +
        (reserved ? '<p id="lockstate">' + UI.status('wait', 'Renew the lock') + ' Only the reserved last code is left. Everything that needs a code is refused until you renew the lock or turn it off.</p>'
          : active ? '<p id="lockstate">' + UI.status('ok', 'Lock on') + ' ' + l.remaining + (l.remaining === 1 ? ' code' : ' codes') + ' left. Withdrawing, changing an agent, allowing a payee, or approving ' + Core.tusd(l.threshold) + ' or more needs one.</p>'
          : used ? '<p id="lockstate">' + UI.status('wait', 'All codes used') + ' Large amounts need only your wallet again. Create a new lock to protect them.</p>'
          : '<p id="lockstate">' + UI.status('idle', 'Lock off') + ' Large amounts need only your wallet. A lock adds one more step that a stolen owner key cannot do.</p>');
      var form = active && !reserved ? '' :
        '<form id="lf" class="stack" novalidate><label class="field"><span>Ask for a code to approve this amount or more, in tUSD8</span><input id="lthr" inputmode="decimal" autocomplete="off" value="20"></label>' +
        '<label class="field"><span>How many codes</span><select id="lcnt"><option value="10">10 codes</option><option value="50" selected>50 codes</option><option value="100">100 codes</option></select></label>' +
        '<div class="err" id="lerr" role="alert"></div><button class="btn primary" type="submit">' + (reserved ? 'Renew my lock' : 'Create my lock') + '</button></form>';
      var off = active ? '<div class="actions-row"><button class="btn" type="button" id="loff">Turn the lock off</button></div>' : '';
      var again = lastChain ? '<div class="actions-row"><button class="btn" type="button" id="ldl">Download the codes file again</button></div><p class="small muted">The codes exist only in this page. If you close it, they are gone.</p>' : '';
      lockBox.innerHTML = head + form + off + again + '<p class="small muted" id="lockscope">' + UI.esc(SCOPE) + ' If you lose the codes file, withdrawals and agent changes stay blocked, and the lock can only be removed with a code from that file, so keep it offline in a safe place.</p>';
      var lf = lockBox.querySelector('#lf'); if (lf) lf.addEventListener('submit', function (e) { e.preventDefault(); createLock(); });
      var dl = lockBox.querySelector('#ldl'); if (dl) dl.onclick = function () { saveFile(lastChain); };
      var lo = lockBox.querySelector('#loff'); if (lo) lo.onclick = turnOff;
    }
    function createLock() {
      if (busy || UI.needWallet()) return; var snap = Store.snap, info = Api.backend.info, err = lockBox.querySelector('#lerr');
      var thr = Core.parseAmount(lockBox.querySelector('#lthr').value), n = Number(lockBox.querySelector('#lcnt').value);
      if (thr === null || BigInt(thr) === 0n) { err.textContent = 'Enter an amount above 0 with at most 6 decimals.'; return; }
      err.textContent = '';
      var secret = Core.randomSecret(), codes = Core.lockChain(secret, n, info.chainId, info.vault, Api.owner());
      lastChain = { codes: codes, anchor: codes[n], length: n, domain: { chainId: info.chainId, vault: info.vault, owner: Api.owner() } };
      saveFile(lastChain);
      UI.confirmSheet({
        title: 'Set the hash lock?',
        lines: ['Your browser just downloaded parapet-lock-codes.json with ' + n + ' one time codes. Move it somewhere offline now. If you lose it, withdrawals and agent changes stay blocked.',
          'From now on, withdrawing, changing an agent, allowing a new payee, and approving ' + Core.tusd(thr) + ' or more all need the next code from that file. Your agent keeps paying inside its current rules.',
          'One code is revealed now to prove the file matches this vault, and the last code is kept for renewing the lock. Only a fingerprint of the rest goes on chain.'],
        confirm: 'I saved the file. Set the lock', cancel: 'Not now'
      }).then(function (yes) {
        if (!yes) { sig.lock = ''; paintLock(snap); return; }
        var proof = lastChain.codes[n - 1];
        var setSend = Core.lockActive(snap.lock) ? Store.askCode('Enter your last code to renew the lock', function (code) { return guard(Api.backend.setHashLock(Api.owner(), lastChain.anchor, n, thr, code, proof)); }) : guard(Api.backend.setHashLock(Api.owner(), lastChain.anchor, n, thr, Core.ZERO32, proof));
        return setSend.then(function (res) { if (res === false) { lastChain = null; return refresh(); } UI.toast('Hash lock is on. Keep the codes file offline.'); return refresh(); })
          .catch(function (e) { UI.toast(Store.explainError(e), 7000); lastChain = null; return refresh(); });
      });
    }
    function turnOff() {
      if (busy || UI.needWallet()) return;
      UI.confirmSheet({ title: 'Turn the hash lock off?', lines: ['Withdrawals, agent changes and large approvals will need only your wallet again. You need one of your codes to do this, so nobody with only your owner key can switch it off.'], confirm: 'Continue', cancel: 'Keep the lock' }).then(function (yes) {
        if (!yes) return;
        return Store.askCode('Enter your code to turn the lock off', function (code) { return guard(Api.backend.setHashLock(Api.owner(), Core.ZERO32, 0, '0', code, Core.ZERO32)); }).then(function (res) {
          if (res === false) return; lastChain = null; UI.toast('Hash lock is off.'); return refresh();
        }).catch(function (e) { UI.toast(Store.explainError(e), 7000); return refresh(); });
      });
    }

    /* ------------------------------------------------------------ agent rules as sentences */
    function paintAgent(snap) {
      var a = snap.agent, s = a ? a.agent + '|' + a.revoked + '|' + JSON.stringify(a.rules) : 'none'; if (s === sig.agent) return; sig.agent = s;
      var fresh = !a || a.revoked, r = fresh ? null : a.rules;
      var d = { daily: r ? plain(r.dailyBudget) : '3.00', cap: r ? plain(r.perPaymentCap) : '1.00', thr: r ? plain(r.approvalThreshold) : '0.50', never: r ? BigInt(r.approvalThreshold) >= BigInt(r.perPaymentCap) : false, days: r ? 'keep' : '30', addr: '' };
      form = d;
      var head = a && a.revoked ? '<p>' + UI.status('stop', 'Revoked') + ' The key <span class="num">' + UI.esc(Core.shortHex(a.agent, 6, 4)) + '</span> was switched off for good. A revoked key cannot be used again, so set up a new key.</p>'
        : a ? '<p class="small muted">Agent <span class="num addr">' + UI.esc(a.agent) + '</span>. Time limit: ' + UI.esc(Core.formatTime(a.rules.expiry)) + '.</p>' : '<p class="small muted">No agent yet. Create a key for your agent (the engine shows its address) and paste the address here.</p>';
      var daysOpts = (r ? '<option value="keep">Keep the current time limit</option>' : '') + DAYS.map(function (x) { return '<option value="' + x[0] + '"' + (!r && x[0] === 30 ? ' selected' : '') + '>' + (r ? 'Change it to ' : '') + x[1] + (r ? ' from now' : '') + '</option>'; }).join('');
      agentBox.innerHTML = '<h2>' + (fresh ? 'Set up an agent' : 'Agent rules') + '</h2>' + head +
        '<form id="rf" novalidate class="stack">' +
        (fresh ? '<label class="field"><span>Agent address</span><input id="addr" autocomplete="off" spellcheck="false" placeholder="0x..." aria-describedby="addr-err"><div class="err" id="addr-err"></div></label>' : '') +
        '<p class="sentence">Spend up to ' + amountInput('daily', 'Daily budget in tUSD8', d.daily) + ' tUSD8 a day, ' + amountInput('cap', 'Most per payment in tUSD8', d.cap) + ' per payment.</p>' +
        '<p class="sentence">Ask me first above ' + amountInput('thr', 'Amount above which I must approve, in tUSD8', d.thr) + ' tUSD8.</p>' +
        '<label class="check"><input type="checkbox" id="never"' + (d.never ? ' checked' : '') + '><span>Do not ask me. Pay anything inside the limits.</span></label>' +
        '<label class="field"><span>Time limit</span><select id="days">' + daysOpts + '</select></label>' +
        '<div class="err" id="problems" role="alert"></div><p id="plainwords" class="small"></p>' +
        '<button class="btn primary block" type="submit" id="save">' + (fresh ? 'Set up this agent' : 'Save rules') + '</button></form>';
      var f = agentBox.querySelector('#rf');
      function sync() {
        d.daily = f.daily.value; d.cap = f.cap.value; d.thr = f.thr.value; d.never = f.never.checked; d.days = f.days.value;
        if (d.never) f.thr.value = f.cap.value; f.thr.disabled = d.never;
        var out = readForm(d, r), bad = out.errs.slice(), addrOk = true;
        ['daily', 'cap', 'thr', 'days'].forEach(function (k) { f[k].setAttribute('aria-invalid', String(out.errs.some(function (e) { return e.field === k; }))); });
        if (fresh) {
          var v = f.addr.value.trim(), msg = '';
          if (v && !Core.isAddress(v)) msg = 'This is not an address. It should start with 0x and have 40 more characters.';
          else if (v && /[a-f]/.test(v.slice(2)) && /[A-F]/.test(v.slice(2)) && Core.toChecksum(v) !== v) msg = 'The capital letters do not match, so this address has a typo.';
          else if (v && a && v.toLowerCase() === a.agent.toLowerCase()) msg = 'This key was revoked and cannot be used again.';
          f.addr.setAttribute('aria-invalid', String(!!msg)); agentBox.querySelector('#addr-err').textContent = msg; addrOk = !!v && !msg;
        }
        agentBox.querySelector('#problems').innerHTML = bad.map(function (e) { return UI.esc(e.message); }).join('<br>');
        agentBox.querySelector('#plainwords').textContent = out.rules && !bad.length ? sentence(out.rules) : '';
        agentBox.querySelector('#save').disabled = bad.length > 0 || !addrOk || busy;
        return out;
      }
      f.addEventListener('input', sync);
      f.addEventListener('submit', function (e) {
        e.preventDefault(); var out = sync(); if (out.errs.length || busy || UI.needWallet()) return;
        var target = fresh ? Core.toChecksum(f.addr.value.trim()) : a.agent, lines = [sentence(out.rules)];
        if (r && (BigInt(out.rules.dailyBudget) > BigInt(r.dailyBudget) || BigInt(out.rules.perPaymentCap) > BigInt(r.perPaymentCap))) lines.push('This gives the agent more room than before.');
        lines.push('You can change these rules later and you can revoke the key at any time.');
        UI.confirmSheet({ title: fresh ? 'Set up agent ' + Core.shortHex(target, 6, 4) + '?' : 'Save these rules?', lines: lines, confirm: fresh ? 'Set up agent' : 'Save rules', cancel: 'Not now' }).then(function (yes) {
          if (!yes) return;
          var b = Api.backend, o = Api.owner();
          var locked = Core.lockActive(Store.snap.lock);
          var send = locked ? Store.askCode(fresh ? 'Enter your code to set up the agent' : 'Enter your code to save the rules', function (code) { return fresh ? b.setAgentWithCode(o, target, out.rules, code) : b.updateRulesWithCode(o, target, out.rules, code); }) : (fresh ? b.setAgent(o, target, out.rules) : b.updateRules(o, target, out.rules));
          return guard(send).then(function (res) { if (res === false) return; UI.toast(fresh ? 'Agent set up.' : 'Rules saved.'); sig.agent = ''; return refresh(); })
            .catch(function (e2) { UI.toast(Store.explainError(e2), 7000); });
        });
      });
      sync();
    }

    /* ------------------------------------------------------------ allowlist */
    var list = [];
    function paintAllow(snap) {
      var a = snap.agent; if (!a || a.revoked) { allow.innerHTML = '<h2>Payees</h2><p class="small muted">Set up an agent first. Then choose who it may pay.</p>'; sig.allow = 'none'; return; }
      var s = JSON.stringify(list) + JSON.stringify(snap.names); if (s === sig.allow) return; sig.allow = s;
      allow.innerHTML = '<h2>Who the agent may pay</h2><p class="small muted">The agent can only pay addresses on this list. The payee must also have a registered name that matches the invoice.</p><a class="small" href="#/payee">Check a payee name</a>' +
        (list.length ? '<ul class="list">' + list.map(function (p) {
          var name = snap.names[p.payee.toLowerCase()];
          return '<li><div class="row"><span>' + (name ? '<strong>' + UI.esc(name) + '</strong>' : '<span class="muted">No registered name</span>') + '</span>' + UI.status(p.allowed ? 'ok' : 'idle', p.allowed ? 'Allowed' : 'Not allowed') + '</div>' +
            '<div class="small num addr">' + UI.esc(p.payee) + '</div>' +
            '<div><button class="btn" type="button" data-payee="' + UI.esc(p.payee) + '" data-to="' + (p.allowed ? 'off' : 'on') + '">' + (p.allowed ? 'Stop allowing' : 'Allow again') + '</button></div></li>';
        }).join('') + '</ul>' : '<p class="muted">No payees yet. The agent cannot pay anyone.</p>') +
        '<form id="af" novalidate class="stack"><label class="field"><span>Add a payee address</span><input id="paddr" autocomplete="off" spellcheck="false" placeholder="0x..." aria-describedby="paddr-err"><div class="err" id="paddr-err" role="alert"></div></label><button class="btn" type="submit">Allow this payee</button></form>';
      allow.querySelector('#af').addEventListener('submit', function (e) {
        e.preventDefault(); var v = allow.querySelector('#paddr').value.trim(), err = allow.querySelector('#paddr-err');
        if (!Core.isAddress(v)) { err.textContent = 'This is not an address. It should start with 0x and have 40 more characters.'; return; }
        if (/[a-f]/.test(v.slice(2)) && /[A-F]/.test(v.slice(2)) && Core.toChecksum(v) !== v) { err.textContent = 'The capital letters do not match, so this address has a typo.'; return; }
        err.textContent = ''; toggle(Core.toChecksum(v), true);
      });
    }
    function toggle(payee, on) {
      if (busy || UI.needWallet()) return; var snap = Store.snap, name = snap.names[payee.toLowerCase()];
      UI.confirmSheet({
        title: on ? 'Let the agent pay this address?' : 'Stop the agent paying this address?',
        lines: [on ? 'You are about to let agent ' + Core.shortHex(snap.agent.agent, 6, 4) + ' pay ' + payee + (name ? ' (' + name + ')' : '') + '. It can still only spend inside your limits.' + (name ? '' : ' No name is registered for this address yet, so payments to it stay blocked until its owner registers one.')
          : 'Agent ' + Core.shortHex(snap.agent.agent, 6, 4) + ' will no longer be able to pay ' + payee + (name ? ' (' + name + ')' : '') + '. Payments already made stay made.'],
        confirm: on ? 'Allow this payee' : 'Stop allowing', cancel: 'Not now'
      }).then(function (yes) {
        if (!yes) return;
        var sendP = on && Core.lockActive(snap.lock) ? Store.askCode('Enter your code to allow this payee', function (code) { return Api.backend.setPayeeAllowedWithCode(Api.owner(), snap.agent.agent, payee, true, code); }) : Api.backend.setPayeeAllowed(Api.owner(), snap.agent.agent, payee, on);
        return guard(sendP).then(function (res) { if (res === false) return; UI.toast(on ? 'Payee allowed.' : 'Payee removed.'); return refresh(); }).catch(function (e) { UI.toast(Store.explainError(e), 7000); });
      });
    }
    allow.addEventListener('click', function (e) { var b = e.target.closest && e.target.closest('[data-payee]'); if (b) toggle(b.getAttribute('data-payee'), b.getAttribute('data-to') === 'on'); });

    /* ------------------------------------------------------------ loading */
    function refresh() {
      var b = Api.backend, o = Api.owner();
      return Store.load().then(function (snap) {
        if (!snap || !snap.owner) return;
        return Promise.all([b.walletToken(o), snap.agent && !snap.agent.revoked ? b.getAllowlist(o, snap.agent.agent) : Promise.resolve([])]).then(function (r) { wallet = r[0]; list = r[1]; paintAll(snap); });
      });
    }
    function paintAll(snap) {
      if (!snap || !snap.owner) { worst.hidden = true; funds.innerHTML = '<p>Connect your wallet to set up your vault.</p><a class="btn primary" href="#/connect">Connect wallet</a>'; agentBox.innerHTML = ''; allow.innerHTML = ''; lockBox.innerHTML = ''; sig = { funds: '', lock: '', agent: '', allow: '' }; return; }
      paintWorst(snap); paintFunds(snap); paintLock(snap); paintAgent(snap); paintAllow(snap);
    }
    if (Store.error) funds.innerHTML = '<p class="err">' + UI.esc(Store.error) + '</p>';
    refresh();
    return function () { /* nothing to stop */ };
  }

  root.App.register('rules', { title: 'Rules', render: render });
})(window);
