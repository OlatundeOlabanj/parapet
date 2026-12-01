/* Small UI helpers: one inline SVG icon set, HTML escaping, toasts, the confirmation sheet.
   Everything that comes from a payee, a memo or the chain goes through esc() before it is
   put into HTML. Payee names and memos are attacker controlled text. */
(function (root) {
  'use strict';

  var ICON_PATHS = {
    home: '<path d="M3 11l9-8 9 8"/><path d="M5 10v10h14V10"/>',
    queue: '<path d="M22 12h-6l-2 3h-4l-2-3H2"/><path d="M5.5 5h13L22 12v7H2v-7z"/>',
    receipts: '<path d="M8 6h13M8 12h13M8 18h13"/><path d="M3 6h.01M3 12h.01M3 18h.01"/>',
    rules: '<path d="M4 6h9M19 6h1M4 12h3M13 12h7M4 18h11M21 18h-1"/><circle cx="16" cy="6" r="2"/><circle cx="10" cy="12" r="2"/><circle cx="18" cy="18" r="2"/>',
    redteam: '<circle cx="12" cy="12" r="9"/><circle cx="12" cy="12" r="4"/><path d="M12 2v3M12 19v3M2 12h3M19 12h3"/>',
    shield: '<path d="M12 3l8 3v6c0 5-3.5 8-8 9-4.5-1-8-4-8-9V6z"/><path d="M8.5 12l2.5 2.5 4.5-5"/>',
    sun: '<circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M2 12h2M20 12h2M5 5l1.5 1.5M17.5 17.5L19 19M5 19l1.5-1.5M17.5 6.5L19 5"/>',
    moon: '<path d="M21 13A9 9 0 1111 3a7 7 0 0010 10z"/>',
    external: '<path d="M14 4h6v6M20 4l-9 9M18 14v6H4V6h6"/>',
    check: '<path d="M5 12l5 5 9-10"/>',
    x: '<path d="M6 6l12 12M18 6L6 18"/>',
    stop: '<circle cx="12" cy="12" r="9"/><path d="M5.6 5.6l12.8 12.8"/>',
    wallet: '<path d="M3 7h16a2 2 0 012 2v9a2 2 0 01-2 2H5a2 2 0 01-2-2z"/><path d="M3 7l12-4v4"/><circle cx="17" cy="13.5" r="1"/>'
  };

  function icon(name) {
    return '<svg class="ico" viewBox="0 0 24 24" aria-hidden="true" focusable="false">' + (ICON_PATHS[name] || '') + '</svg>';
  }

  function esc(v) {
    return String(v == null ? '' : v).replace(/[&<>"']/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c];
    });
  }

  function toast(text, ms) {
    var box = document.getElementById('toasts');
    if (!box) return;
    var t = document.createElement('div');
    t.className = 'toast enter';
    t.textContent = text;
    box.appendChild(t);
    setTimeout(function () { if (t.parentNode) t.parentNode.removeChild(t); }, ms || 4000);
  }

  /* Confirmation sheet. The effect is stated in words before the button is pressed.
     opts: { title, lines:[plain text], confirm, cancel, danger }. Resolves true or false.
     The Sentry is never shown in here (DESIGN.md section 4). */
  function confirmSheet(opts) {
    return new Promise(function (resolve) {
      var d = document.createElement('dialog');
      d.setAttribute('aria-labelledby', 'sheet-title');
      d.innerHTML = '<h2 id="sheet-title">' + esc(opts.title) + '</h2>' +
        opts.lines.map(function (l) { return '<p>' + esc(l) + '</p>'; }).join('') +
        '<div class="actions"><button type="button" class="btn" data-a="no">' + esc(opts.cancel || 'Cancel') + '</button>' +
        '<button type="button" class="btn ' + (opts.danger ? '' : 'primary') + '" data-a="yes">' + esc(opts.confirm || 'Confirm') + '</button></div>';
      var done = false;
      function finish(v) { if (done) return; done = true; if (d.open) d.close(); if (d.parentNode) d.parentNode.removeChild(d); resolve(v); }
      d.addEventListener('click', function (e) {
        var a = e.target && e.target.getAttribute && e.target.getAttribute('data-a');
        if (a) finish(a === 'yes');
      });
      d.addEventListener('cancel', function () { finish(false); });
      d.addEventListener('close', function () { finish(false); });
      document.body.appendChild(d);
      if (d.showModal) d.showModal(); else d.setAttribute('open', '');
      var first = d.querySelector('[data-a=no]'); if (first) first.focus();
    });
  }

  /* Code sheet: asks for one hash lock code. The person pastes a code or chooses the codes file; the file is read in this
     browser only and nothing is sent anywhere. opts: { title, lines, confirm, cancel }. Resolves the text, or null. */
  function codeSheet(opts) {
    return new Promise(function (resolve) {
      var d = document.createElement('dialog');
      d.setAttribute('aria-labelledby', 'sheet-title');
      d.innerHTML = '<h2 id="sheet-title">' + esc(opts.title) + '</h2>' +
        opts.lines.map(function (l) { return '<p>' + esc(l) + '</p>'; }).join('') +
        '<label class="field"><span>Paste the next code</span><input id="code-in" autocomplete="off" spellcheck="false" placeholder="0x..."></label>' +
        '<label class="field"><span>Or choose your codes file</span><input id="code-file" type="file" accept=".json,application/json"></label>' +
        '<div class="err" id="code-err" role="alert"></div>' +
        '<div class="actions"><button type="button" class="btn" data-a="no">' + esc(opts.cancel || 'Cancel') + '</button>' +
        '<button type="button" class="btn primary" data-a="yes">' + esc(opts.confirm || 'Use this code') + '</button></div>';
      var done = false, fileText = '';
      function finish(v) { if (done) return; done = true; if (d.open) d.close(); if (d.parentNode) d.parentNode.removeChild(d); resolve(v); }
      d.querySelector('#code-file').addEventListener('change', function (e) {
        var f = e.target.files && e.target.files[0]; if (!f) { fileText = ''; return; }
        var r = new FileReader(); r.onload = function () { fileText = String(r.result || ''); d.querySelector('#code-in').value = ''; }; r.readAsText(f);
      });
      d.addEventListener('click', function (e) {
        var a = e.target && e.target.getAttribute && e.target.getAttribute('data-a');
        if (a === 'no') return finish(null);
        if (a === 'yes') {
          var t = d.querySelector('#code-in').value.trim() || fileText;
          if (!t) { d.querySelector('#code-err').textContent = 'Paste a code, or choose your codes file.'; return; }
          finish(t);
        }
      });
      d.addEventListener('cancel', function () { finish(null); });
      d.addEventListener('close', function () { finish(null); });
      document.body.appendChild(d);
      if (d.showModal) d.showModal(); else d.setAttribute('open', '');
      var first = d.querySelector('#code-in'); if (first) first.focus();
    });
  }

  /* Status word first, colour second. kind: ok, stop, wait, idle. */
  function status(kind, word) {
    return '<span class="st ' + kind + '"><span class="dot"></span>' + esc(word) + '</span>';
  }

  /* Owner actions need the owner's wallet. In the read only view they say so instead of opening a sheet that cannot finish. */
  function needWallet() {
    if (root.Api && !root.Api.canAct()) { toast('You are viewing this vault read only. Connect the owner\'s wallet to do this.', 6000); return true; }
    return false;
  }

  /* Loading placeholder: grey bars with a polite label for screen readers. */
  function skeleton(label) {
    return '<div class="skel-box" role="status" aria-label="' + esc(label || 'Loading') + '"><i class="skel tall"></i><i class="skel w60"></i><i class="skel w40"></i></div>';
  }

  /* Copy button after every full address or hash. No text inside the button, so nothing that reads textContent changes.
     Truncated forms (with ...) are skipped, because the full value is not on the page. */
  var COPY_ICON = '<span class="cpi" aria-hidden="true"></span>'; /* drawn in CSS, so no svg is added next to the Sentry */
  function copyText(t) {
    if (root.navigator && root.navigator.clipboard && root.navigator.clipboard.writeText) return root.navigator.clipboard.writeText(t);
    return new Promise(function (ok, no) {
      try { var a = document.createElement('textarea'); a.value = t; a.setAttribute('readonly', ''); a.style.position = 'fixed'; a.style.opacity = '0'; document.body.appendChild(a); a.select(); var r = document.execCommand('copy'); document.body.removeChild(a); r ? ok() : no(new Error('copy')); } catch (e) { no(e); }
    });
  }
  function enhanceCopy(scope) {
    var spans = (scope || document).querySelectorAll ? (scope || document).querySelectorAll('.addr:not([data-cp])') : [];
    Array.prototype.forEach.call(spans, function (sp) {
      sp.setAttribute('data-cp', '1');
      var v = (sp.textContent || '').trim();
      if (!/^0x[0-9a-fA-F]{40}$|^0x[0-9a-fA-F]{64}$/.test(v)) return;
      var b = document.createElement('button');
      b.type = 'button'; b.className = 'copy-btn'; b.setAttribute('data-copy', v);
      b.setAttribute('aria-label', 'Copy ' + (v.length === 42 ? 'address' : 'hash') + ' ' + v.slice(0, 8));
      b.innerHTML = COPY_ICON;
      var host = sp.closest ? sp.closest('a') : null;
      (host || sp).insertAdjacentElement('afterend', b);
    });
  }
  function installCopy() {
    if (typeof document === 'undefined' || root.__copyInstalled) return; root.__copyInstalled = true;
    document.addEventListener('click', function (e) {
      var b = e.target.closest && e.target.closest('[data-copy]'); if (!b) return;
      copyText(b.getAttribute('data-copy')).then(function () { toast('Copied'); }, function () { toast('Could not copy. Select the text and copy it.'); });
    });
    var pending = false;
    new MutationObserver(function () { if (pending) return; pending = true; (root.requestAnimationFrame || setTimeout)(function () { pending = false; enhanceCopy(document); }); }).observe(document.documentElement, { childList: true, subtree: true });
    enhanceCopy(document);
  }
  if (typeof document !== 'undefined') { if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', installCopy); else installCopy(); }

  var api = { skeleton: skeleton, enhanceCopy: enhanceCopy, needWallet: needWallet, icon: icon, esc: esc, toast: toast, confirmSheet: confirmSheet, codeSheet: codeSheet, status: status, ICON_PATHS: ICON_PATHS };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.UI = api;
})(typeof window !== 'undefined' ? window : globalThis);
