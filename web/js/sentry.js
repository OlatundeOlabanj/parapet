/* Shared Sentry template. The SVG is copied from docs/design/sentry-reference.html.
   The character is changed only by the data-state attribute, never restyled.
   States are set only when a real event happened (see docs/DESIGN.md section 4). */
(function (root) {
  'use strict';

  var STATES = {
    idle:     { word: 'Idle',     dot: 'var(--fg)',    note: 'Waiting. Nothing has happened yet.' },
    watching: { word: 'Checking', dot: 'var(--amber)', note: 'Reading the invoice against your rules.' },
    approved: { word: 'Paid',     dot: 'var(--ok)',    note: 'Inside your rules. Payment sent.' },
    blocked:  { word: 'Blocked',  dot: 'var(--stop)',  note: 'Outside your rules. Nothing was spent.' },
    revoked:  { word: 'Revoked',  dot: 'var(--fg)',    note: 'This agent key is switched off for good.' }
  };

  var PATHS =
    '<g class="head">' +
      '<line class="pole" x1="80" y1="22" x2="80" y2="42"/>' +
      '<path class="flag" d="M80 22 L100 28 L80 34 Z"/>' +
      '<path class="shell" d="M34 100 V72 Q34 40 80 40 Q126 40 126 72 V100 Z"/>' +
      '<rect class="slit" x="48" y="64" width="64" height="22" rx="11"/>' +
      '<g class="eyepos"><g class="eye"><circle class="coin" cx="80" cy="75" r="8"/></g></g>' +
      '<path class="tick" d="M66 52 L76 60 L94 44" transform="translate(0,-2)"/>' +
    '</g>' +
    '<path class="wall" d="M14 104 H34 V94 H54 V104 H74 V94 H94 V104 H114 V94 H134 V104 H146 V150 H14 Z"/>' +
    '<g class="plankg"><rect class="plank" x="40" y="96" width="80" height="34" rx="4"/>' +
      '<path class="cross" d="M70 104 L90 122 M90 104 L70 122"/></g>';

  function label(state) {
    return 'Parapet sentry, ' + STATES[state].word.toLowerCase();
  }

  /* Returns an SVG string. size is "", "sm" (48 px) or "md" (96 px). */
  function markup(state, size) {
    state = STATES[state] ? state : 'idle';
    return '<svg class="sentry' + (size ? ' ' + size : '') + '" data-state="' + state +
      '" viewBox="0 0 160 160" role="img" aria-label="' + label(state) + '">' + PATHS + '</svg>';
  }

  /* The only way the app changes the character. */
  function set(svg, state) {
    if (!svg || !STATES[state]) return;
    svg.setAttribute('data-state', state);
    svg.setAttribute('aria-label', label(state));
  }

  /* Word shown next to the character: a word first, colour second. */
  function wordHtml(state) {
    var s = STATES[state] || STATES.idle;
    return '<span class="dot" style="background:' + s.dot + '"></span>' + s.word;
  }

  var api = { STATES: STATES, markup: markup, set: set, wordHtml: wordHtml, label: label };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Sentry = api;
})(typeof window !== 'undefined' ? window : globalThis);
