/* Payee check: type a name from an invoice, see Match, Close or None. A lookalike shows the two names
   stacked with the differing characters marked. The check never moves money. */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI, Api = root.Api;
  var resultHtml = root.PayeeView.html;

  function render(el) {
    var b = Api.backend, samples = b && b.info && b.info.demoPayee ? [['Acme Data Ltd', 'Exact name'], ['Acme Data Limited', 'Close name'], ['\u0410cme Data Ltd', 'Lookalike, first letter is Cyrillic']] : [];
    el.innerHTML = '<h1>Payee check</h1><p class="muted">Type the name on an invoice and the address it asks you to pay. The contract only pays a name that is registered to that exact address. It compares names after making them lowercase and trimming spaces.</p>' +
      '<form id="pf" class="stack" novalidate><label class="field"><span>Name on the invoice</span><input id="pname" autocomplete="off" spellcheck="false"></label>' +
      '<label class="field"><span>Address on the invoice</span><input id="paddr" autocomplete="off" spellcheck="false" placeholder="0x..." value="' + UI.esc(b && b.info && b.info.demoPayee || '') + '"></label><div class="err" id="perr" role="alert"></div>' +
      '<button class="btn primary block" type="submit">Check this payee</button></form>' +
      (samples.length ? '<div class="section"><h2>Try these</h2><div class="filters">' + samples.map(function (s, i) { return '<button class="btn" type="button" data-s="' + i + '">' + UI.esc(s[1]) + '</button>'; }).join('') + '</div></div>' : '') +
      '<div id="res" class="section" aria-live="polite"></div>';
    var f = el.querySelector('#pf'), res = el.querySelector('#res'), err = el.querySelector('#perr');
    function check() {
      var name = f.pname.value, addr = f.paddr.value.trim();
      if (!Core.normalizeName(name)) { err.textContent = 'Type the name from the invoice.'; return; }
      if (!Core.isAddress(addr)) { err.textContent = 'Type the address from the invoice. It should start with 0x and have 40 more characters.'; return; }
      err.textContent = ''; res.innerHTML = '<p class="muted">Checking...</p>';
      b.checkPayee(name, addr).then(function (r) { res.innerHTML = resultHtml(r, name); }).catch(function (e) { res.innerHTML = '<p class="err" id="payee-off">The payee name check needs the engine, and it is not reachable' + (e && e.message ? ' (' + UI.esc(e.message) + ')' : '') + '. The <a href="#/shield">Payee Shield</a> checks an address without it.</p>'; });
    }
    f.addEventListener('submit', function (e) { e.preventDefault(); check(); });
    el.addEventListener('click', function (e) { var s = e.target.closest && e.target.closest('[data-s]'); if (s) { f.pname.value = samples[Number(s.getAttribute('data-s'))][0]; check(); } });
  }

  root.App.register('payee', { title: 'Payee check', render: render });
})(window);
