/* Payee Shield screen: paste or pick an address and see, before paying it, whether it is safe, a lookalike or unknown. */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI, Api = root.Api;

  function render(el) {
    var b = Api.backend, owner = Api.owner(), loadedFor = null, demo = b && b.info && b.info.demoShield, known = { names: {}, allow: [] }, history = null, ready = false;
    el.innerHTML = '<h1>Payee Shield</h1><p class="muted">Check an address before you pay it. The Shield compares it with the registry and your approved list, and looks for lookalike addresses. It only reads, nothing is sent.</p>' +
      '<div class="cols two"><div><form id="sf" class="stack" novalidate><label class="field"><span>Pick a known payee</span><select id="pick"><option value="">Choose, or paste below</option></select></label>' +
      '<label class="field"><span>Or paste an address</span><input id="saddr" autocomplete="off" spellcheck="false" placeholder="0x..." aria-describedby="serr"></label><div class="err" id="serr" role="alert"></div>' +
      '<button class="btn primary block" type="submit">Check this address</button></form>' +
      (demo ? '<div class="section"><h2>Try these</h2><div class="filters">' + [['safe', 'A registered payee'], ['lookalike', 'A lookalike address'], ['poison', 'A zero value sender'], ['unknown', 'An unknown address']].map(function (s) { return '<button class="btn" type="button" data-s="' + s[0] + '">' + s[1] + '</button>'; }).join('') + '</div></div>' : '') +
      '</div><div id="sres" aria-live="polite"></div></div>';
    var f = el.querySelector('#sf'), res = el.querySelector('#sres'), err = el.querySelector('#serr'), pick = el.querySelector('#pick');

    function load() {
      owner = Api.owner();
      if (!b || !owner) { return Promise.resolve(); }
      loadedFor = owner;
      return Promise.all([b.getPayeeNames(), b.getAgents(owner)]).then(function (r) {
        known.names = r[0]; var ag = r[1].filter(function (a) { return !a.revoked; }).pop() || r[1].pop();
        return Promise.all([ag ? b.getAllowlist(owner, ag.agent) : [], b.getTransferHistory ? b.getTransferHistory(owner) : null]);
      }).then(function (r) {
        known.allow = (r[0] || []).filter(function (p) { return p.allowed; }).map(function (p) { return p.payee; }); history = r[1];
        var seen = {}; Object.keys(known.names).forEach(function (a) { seen[a] = known.names[a]; });
        pick.innerHTML = '<option value="">Choose, or paste below</option>' + Object.keys(seen).map(function (a) { return '<option value="' + UI.esc(a) + '">' + UI.esc(seen[a] + ', ' + Core.shortAddr(a)) + '</option>'; }).join('') +
          known.allow.filter(function (a) { return !seen[a.toLowerCase()]; }).map(function (a) { return '<option value="' + UI.esc(a) + '">' + UI.esc('Approved, no name, ' + Core.shortAddr(a)) + '</option>'; }).join('');
        ready = true;
      }).catch(function () { ready = true; });
    }
    function ctx() { return { registry: Object.keys(known.names).map(function (a) { return { address: a, name: known.names[a] }; }), allowlist: known.allow, history: history, owner: owner }; }

    function check(address) {
      var v = String(address).trim();
      if (!Core.isAddress(v)) { err.textContent = 'This is not an address. It should start with 0x and have 40 more characters.'; res.innerHTML = ''; return; }
      if (/[a-f]/.test(v.slice(2)) && /[A-F]/.test(v.slice(2)) && Core.toChecksum(v) !== v) { err.textContent = 'The capital letters do not match, so this address has a typo.'; res.innerHTML = ''; return; }
      err.textContent = ''; res.innerHTML = '<p class="muted">Checking...</p>';
      var engine = b && b.shieldCheck ? b.shieldCheck(v, owner) : Promise.resolve(null);
      engine.then(function (r) {
        var local = Core.shield(v, ctx());
        if (r) { local = Object.assign({}, r, { lookalikeOf: r.lookalikeOf || local.lookalikeOf }); }
        res.innerHTML = root.ShieldView.html(local, v, r ? 'Checked by the engine, including transfer history.' : (history ? 'Checked in this page against the registry, your approved list and ' + history.length + (history.length === 1 ? ' zero value transfer.' : ' zero value transfers.') : 'Checked in this page against the registry and your approved list. Transfer history was not checked.'));
      });
    }
    f.addEventListener('submit', function (e) { e.preventDefault(); load().then(function () { check(f.saddr.value); }); });
    pick.addEventListener('change', function () { if (pick.value) { f.saddr.value = pick.value; check(pick.value); } });
    el.addEventListener('click', function (e) { var s = e.target.closest && e.target.closest('[data-s]'); if (s) { f.saddr.value = demo[s.getAttribute('data-s')]; check(demo[s.getAttribute('data-s')]); } });
    load();
    /* The wallet can be restored after this screen opened: read again when the account is known or changes. */
    var unsub = root.Store.subscribe(function () { if (Api.owner() && Api.owner() !== loadedFor) load(); });
    return unsub;
  }
  root.App.register('shield', { title: 'Payee Shield', render: render });
})(window);
