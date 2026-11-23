/* The Payee Shield result: a verdict in words, the sentence, the flags in plain words, and when the address is a lookalike
   the two addresses stacked with the differing digits marked (highlight, underline and bold, not colour alone). */
(function (root) {
  'use strict';
  var Core = root.Core, UI = root.UI;
  var WORD = { safe: ['ok', 'Safe'], caution: ['wait', 'Caution'], block: ['stop', 'Do not pay'] };
  var FLAG = {
    lookalike: 'Looks like a known address: the same first 4 and last 4 digits, a different middle.',
    zero_value_poison: 'Zero value trick: this address sent you 0 tUSD8 from a lookalike so you would copy it.',
    unknown: 'Unknown: not in the registry and not on your approved list.',
    registry_match: 'Registered: the registry has a name for exactly this address.'
  };
  function digits(list) { return '0x' + list.map(function (c) { return c.diff ? '<span class="diff">' + UI.esc(c.ch) + '</span>' : UI.esc(c.ch); }).join(''); }
  function html(r, address, note) {
    var w = WORD[r.verdict] || WORD.caution;
    var out = '<div class="card enter" id="sout"><div class="hero-word" style="justify-content:flex-start">' + UI.status(w[0], w[1]) + '</div><p id="ssent">' + UI.esc(r.sentence) + '</p>';
    var look = (r.lookalikeOf || [])[0];
    if (look) {
      var d = Core.digitDiff(look.address, address);
      out += '<div class="stacked" aria-label="The two addresses, with the differing digits marked"><div class="small muted">' + UI.esc(look.name ? 'Known address, ' + look.name : 'Known address') + '</div><div class="nm addrnm" id="sa-known">' + digits(d.a) + '</div>' +
        '<div class="small muted">Address you checked</div><div class="nm addrnm" id="sa-typed">' + digits(d.b) + '</div></div><p class="small" id="sdiff">' + d.count + ' of 40 digits differ. The first 4 and the last 4 are the same, so a quick look would not notice.</p>';
    }
    out += '<ul class="list">' + (r.flags || []).map(function (f) { return '<li class="small">' + UI.esc(FLAG[f] || f) + '</li>'; }).join('') + '</ul>';
    if (note) out += '<p class="small muted">' + UI.esc(note) + '</p>';
    return out + '<p class="small">Nothing was sent. This check only reads.</p></div>';
  }
  root.ShieldView = { html: html };
})(window);
