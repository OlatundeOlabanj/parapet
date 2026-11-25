/* The payee check result: Match, Close or No match, with the two names stacked and the differing characters marked
   by highlight, underline and bold (not colour alone). Shared by the Payee check screen and the guided tour. */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI;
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

  root.PayeeView = { html: resultHtml };
})(window);
