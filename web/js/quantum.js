/* Post-quantum page: one toggle, four honest rows. Words only, nothing here calls a chain. */
(function () {
  'use strict';
  var ROWS = [
    { t: 'Everything the owner signs, except what the lock gates', now: ['ok', 'Holds today', 'Only the owner key can sign owner actions.'], broken: ['stop', 'Does not hold', 'Whoever can forge the owner key can sign as the owner: add an agent, change rules, approve payments under the lock threshold.'] },
    { t: 'Withdrawals and rule changes while the hash lock is on', now: ['ok', 'Holds today', 'They need the next one time code as well as the owner key.'], broken: ['wait', 'Holds, with limits', 'A forged key alone is not enough: the code is also needed. But a code seen on the network before it is mined can be used once by whoever sees it first, and the lock does not cover approvals below its threshold.'] },
    { t: 'What an agent key can spend', now: ['ok', 'Holds today', 'The contract enforces the allowed payees, the per payment cap, the daily budget and the time limit.'], broken: ['wait', 'Holds, with limits', 'A forged agent key can spend only inside the rules the owner set, once per payment key. The rules themselves are changed by the owner key (first row).'] },
    { t: 'Who a name really belongs to', now: ['wait', 'Partly', 'The registry is first come, first served. A payee who committed a post-quantum key shows Attested, anyone else shows None.'], broken: ['wait', 'Warning, for opted in payees only', 'A thief who forges the payee wallet key can move the name, but cannot sign for the committed ML-DSA key, so the check shows Warning. A payee with no committed key is not protected.'] }
  ];
  var list = document.getElementById('q-rows'), sw = document.getElementById('q-sw'), st = document.getElementById('q-state'), broken = false;
  function esc(s) { return String(s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function paint() {
    list.innerHTML = ROWS.map(function (r) {
      var v = broken ? r.broken : r.now;
      return '<li class="q-row"><div class="q-t">' + esc(r.t) + '</div><div class="small"><span class="st ' + v[0] + '"><span class="dot"></span>' + esc(v[1]) + '</span></div><div class="small">' + esc(v[2]) + '</div></li>';
    }).join('');
    sw.setAttribute('aria-pressed', broken ? 'true' : 'false');
    sw.textContent = broken ? 'Back to today' : 'Show what changes';
    st.textContent = broken ? 'If keys could be forged by a quantum computer:' : 'Today: ordinary keys. Press the button to see each part if keys could be forged.';
  }
  sw.addEventListener('click', function () { broken = !broken; paint(); });
  paint();
})();
