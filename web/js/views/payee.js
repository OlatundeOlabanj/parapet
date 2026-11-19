/* Payee check: type a name from an invoice, see Match, Close or None. A lookalike shows the two names
   stacked with the differing characters marked. The check never moves money. */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI, Api = root.Api;
  var WORDS = { match: ['ok', 'Match'], close: ['stop', 'Close, not the same'], none: ['idle', 'No match'] };

  function chars(list) {
    return list.map(function (c) { return c.diff ? '<span class="diff">' + UI.esc(c.ch === ' ' ? '\u00a0' : c.ch) + '</span>' : UI.esc(c.ch); }).join('');
  }
  function describe(list) {
    return list.filter(function (c) { return c.diff; }).map(function (c) {
      return (c.ch === ' ' ? 'a space' : '"' + UI.esc(c.ch) + '"') + ' (' + Core.codepoints(c.ch)[0] + ', ' + Core.scriptOf(c.ch) + ')';
    }).join(', ');
  }

  function resultHtml(r, typed) {
    var w = WORDS[r.verdict] || WORDS.none, html = '<div class="card enter" id="out"><div class="hero-word" style="justify-content:flex-start">' + UI.status(w[0], w[1]) + '</div><p>' + UI.esc(r.message) + '</p>';
    if (r.lookalike) html += '<p><span class="pill">Mixed alphabets</span> <span class="small">A name that mixes alphabets can look the same on screen and still be a different name.</span></p>';
    var reg = r.registered;
    if (reg && reg.displayName !== typed) {
      var d = Core.diffMarks(reg.displayName, typed);
      html += '<div class="stacked" aria-label="The two names, with the differing characters marked">' +
        '<div class="small muted">Registered name</div><div class="nm" id="nm-reg">' + chars(d.a) + '</div>' +
        '<div class="small muted">Name you typed</div><div class="nm" id="nm-typed">' + chars(d.b) + '</div></div>' +
        '<p class="small" id="diffwords">' + (describe(d.b) ? 'In your text: ' + describe(d.b) + '. ' : '') + (describe(d.a) ? 'In the registered name: ' + describe(d.a) + '.' : '') + '</p>';
    }
    html += '<dl class="kvs"><div class="kv"><dt>Name as the contract reads it</dt><dd class="num">' + UI.esc(Core.normalizeName(typed)) + '</dd></div>' +
      '<div class="kv"><dt>Name hash</dt><dd class="num addr">' + UI.esc(r.nameHash) + '</dd></div>' +
      '<div class="kv"><dt>On chain</dt><dd>' + UI.esc({ Match: 'The name is registered to this address.', Mismatch: 'The name is registered to a different address.', NoRecord: 'No one has registered this exact name.' }[r.onChainStatus] || r.onChainStatus) + '</dd></div>' +
      (reg ? '<div class="kv"><dt>Closest registered payee</dt><dd><span class="num addr">' + UI.esc(reg.payee) + '</span></dd></div>' : '') + '</dl>';
    if (r.verdict !== 'match') html += '<p class="small">A payment to this name would be blocked. A close name never lets money move.</p>';
    return html + '</div>';
  }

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
      b.checkPayee(name, addr).then(function (r) { res.innerHTML = resultHtml(r, name); }).catch(function (e) { res.innerHTML = '<p class="err">' + UI.esc((e && e.message) || 'The check failed.') + '</p>'; });
    }
    f.addEventListener('submit', function (e) { e.preventDefault(); check(); });
    el.addEventListener('click', function (e) { var s = e.target.closest && e.target.closest('[data-s]'); if (s) { f.pname.value = samples[Number(s.getAttribute('data-s'))][0]; check(); } });
  }

  root.App.register('payee', { title: 'Payee check', render: render });
})(window);
