/* Pure helpers shared by the mock, the live layer, the screens and the tests.
   No DOM and no network. Works in the browser (window.Core) and in Node (require / import).
   Everything here follows docs/INTERFACES.md. Amounts are strings of base units (6 decimals). */
(function (root) {
  'use strict';

  var DECIMALS = 6;
  var UINT128_MAX = (1n << 128n) - 1n;

  /* ---------------------------------------------------------------- keccak256 (Keccak, not SHA-3 padding)
     Small BigInt implementation so the mock and the payee check work without the ethers script.
     Verified in tests against docs/test-vectors.json and against ethers. */
  var M64 = (1n << 64n) - 1n;
  var RC = [
    0x0000000000000001n, 0x0000000000008082n, 0x800000000000808an, 0x8000000080008000n,
    0x000000000000808bn, 0x0000000080000001n, 0x8000000080008081n, 0x8000000000008009n,
    0x000000000000008an, 0x0000000000000088n, 0x0000000080008009n, 0x000000008000000an,
    0x000000008000808bn, 0x800000000000008bn, 0x8000000000008089n, 0x8000000000008003n,
    0x8000000000008002n, 0x8000000000000080n, 0x000000000000800an, 0x800000008000000an,
    0x8000000080008081n, 0x8000000000008080n, 0x0000000080000001n, 0x8000000080008008n
  ];
  var ROT = [ // ROT[x][y]
    [0, 36, 3, 41, 18], [1, 44, 10, 45, 2], [62, 6, 43, 15, 61], [28, 55, 25, 21, 56], [27, 20, 39, 8, 14]
  ];
  function rotl(v, n) { n = BigInt(n); return n === 0n ? v : ((v << n) | (v >> (64n - n))) & M64; }

  function keccakF(a) { // a: array of 25 BigInt lanes, index x + 5y
    for (var round = 0; round < 24; round++) {
      var c = [], d = [], x, y;
      for (x = 0; x < 5; x++) c[x] = a[x] ^ a[x + 5] ^ a[x + 10] ^ a[x + 15] ^ a[x + 20];
      for (x = 0; x < 5; x++) d[x] = c[(x + 4) % 5] ^ rotl(c[(x + 1) % 5], 1);
      for (x = 0; x < 5; x++) for (y = 0; y < 5; y++) a[x + 5 * y] ^= d[x];
      var b = new Array(25);
      for (x = 0; x < 5; x++) for (y = 0; y < 5; y++) b[y + 5 * ((2 * x + 3 * y) % 5)] = rotl(a[x + 5 * y], ROT[x][y]);
      for (x = 0; x < 5; x++) for (y = 0; y < 5; y++) a[x + 5 * y] = b[x + 5 * y] ^ ((~b[((x + 1) % 5) + 5 * y] & M64) & b[((x + 2) % 5) + 5 * y]);
      a[0] ^= RC[round];
    }
  }

  function keccak256Bytes(bytes) {
    var rate = 136, n = bytes.length, padded = new Uint8Array(Math.ceil((n + 1) / rate) * rate);
    padded.set(bytes); padded[n] ^= 0x01; padded[padded.length - 1] ^= 0x80;
    var a = []; for (var i = 0; i < 25; i++) a.push(0n);
    for (var off = 0; off < padded.length; off += rate) {
      for (var l = 0; l < rate / 8; l++) {
        var v = 0n; for (var k = 7; k >= 0; k--) v = (v << 8n) | BigInt(padded[off + l * 8 + k]);
        a[l] ^= v;
      }
      keccakF(a);
    }
    var out = '';
    for (var j = 0; j < 4; j++) { var lane = a[j]; for (var m = 0; m < 8; m++) { out += ('0' + Number(lane & 0xffn).toString(16)).slice(-2); lane >>= 8n; } }
    return '0x' + out;
  }
  function utf8(s) { return new TextEncoder().encode(s); }
  function hexToBytes(h) { h = h.replace(/^0x/, ''); var o = new Uint8Array(h.length / 2); for (var i = 0; i < o.length; i++) o[i] = parseInt(h.substr(i * 2, 2), 16); return o; }
  function keccak256Utf8(s) { return keccak256Bytes(utf8(s)); }

  /* ---------------------------------------------------------------- ids (INTERFACES sections 3.6, 5, 6)  */
  function pad32(hex) { hex = hex.replace(/^0x/, '').toLowerCase(); return ('0'.repeat(64) + hex).slice(-64); }
  function receiptId(chainId, vault, owner, idempotencyKey) {
    var enc = pad32(BigInt(chainId).toString(16)) + pad32(vault) + pad32(owner) + pad32(idempotencyKey);
    return keccak256Bytes(hexToBytes(enc));
  }
  function idempotencyKey(runId, stepName) { return keccak256Utf8(runId + ':' + stepName); }
  function reasonHash(reason) { return keccak256Utf8(reason); }

  /* ---------------------------------------------------------------- names (INTERFACES section 6) */
  function normalizeName(s) { return String(s).normalize('NFKC').toLowerCase().trim().replace(/\s+/g, ' '); }
  function nameHash(s) { return keccak256Utf8(normalizeName(s)); }

  var SUFFIX = ['ltd', 'limited', 'llc', 'inc', 'plc', 'co', 'company'];
  function stripSuffix(n) { return normalizeName(n).split(' ').filter(function (w) { return SUFFIX.indexOf(w) < 0; }).join(' '); }
  function editDistance(a, b) {
    var m = a.length, n = b.length, p = [], i, j;
    for (j = 0; j <= n; j++) p[j] = j;
    for (i = 1; i <= m; i++) {
      var prev = p[0]; p[0] = i;
      for (j = 1; j <= n; j++) {
        var tmp = p[j];
        p[j] = Math.min(p[j] + 1, p[j - 1] + 1, prev + (a[i - 1] === b[j - 1] ? 0 : 1));
        prev = tmp;
      }
    }
    return p[n];
  }
  /* "close": not the same hash, but equal or within edit distance 2 once legal suffix words are removed. */
  function isCloseName(a, b) {
    var x = stripSuffix(a), y = stripSuffix(b);
    return x.length > 0 && y.length > 0 && editDistance(x, y) <= 2;
  }
  /* Mixed scripts in one name (for example a Cyrillic letter inside a Latin word). */
  function scriptsIn(s) {
    var found = {}, scripts = ['Latin', 'Cyrillic', 'Greek', 'Armenian', 'Hebrew', 'Arabic'];
    for (var ch of String(s)) {
      if (!/\p{L}/u.test(ch)) continue;
      for (var i = 0; i < scripts.length; i++) {
        if (new RegExp('\\p{Script=' + scripts[i] + '}', 'u').test(ch)) { found[scripts[i]] = true; break; }
      }
    }
    return Object.keys(found);
  }
  /* The alphabet of one character, for showing why two names that look the same are not. */
  function scriptOf(ch) {
    var names = ['Latin', 'Cyrillic', 'Greek', 'Armenian', 'Hebrew', 'Arabic'];
    for (var i = 0; i < names.length; i++) if (new RegExp('\\p{Script=' + names[i] + '}', 'u').test(ch)) return names[i];
    return /\p{N}/u.test(ch) ? 'Digit' : /\s/.test(ch) ? 'Space' : 'Other';
  }
  function hasMixedScripts(s) { return scriptsIn(s).length > 1; }

  /* Marks which characters differ between two strings, by longest common subsequence.
     Returns { a:[{ch,diff}], b:[{ch,diff}] } so the UI can stack two names and mark differences. */
  function diffMarks(a, b) {
    var x = Array.from(a), y = Array.from(b), L = [], i, j;
    for (i = 0; i <= x.length; i++) { L[i] = []; for (j = 0; j <= y.length; j++) L[i][j] = 0; }
    for (i = x.length - 1; i >= 0; i--) for (j = y.length - 1; j >= 0; j--)
      L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    var ra = x.map(function (ch) { return { ch: ch, diff: true }; }), rb = y.map(function (ch) { return { ch: ch, diff: true }; });
    i = 0; j = 0;
    while (i < x.length && j < y.length) {
      if (x[i] === y[j]) { ra[i].diff = false; rb[j].diff = false; i++; j++; }
      else if (L[i + 1][j] >= L[i][j + 1]) i++; else j++;
    }
    return { a: ra, b: rb };
  }
  function codepoints(s) { return Array.from(s).map(function (c) { return 'U+' + c.codePointAt(0).toString(16).toUpperCase().padStart(4, '0'); }); }

  /* ---------------------------------------------------------------- amounts */
  /* "12500000" -> "12.50". At least two decimals, up to six when needed, no rounding. */
  function formatAmount(base) {
    var v = BigInt(base), neg = v < 0n; if (neg) v = -v;
    var whole = (v / 1000000n).toString(), frac = (v % 1000000n).toString().padStart(DECIMALS, '0');
    frac = frac.replace(/0+$/, ''); if (frac.length < 2) frac = (frac + '00').slice(0, 2);
    whole = whole.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
    return (neg ? '-' : '') + whole + '.' + frac;
  }
  function tusd(base) { return formatAmount(base) + ' tUSD8'; }
  /* "12.5" -> "12500000". Returns null for anything that is not a plain non-negative decimal. */
  function parseAmount(text) {
    var t = String(text).trim().replace(/,/g, '');
    if (!/^\d+(\.\d{1,6})?$/.test(t)) return null;
    var p = t.split('.'), frac = ((p[1] || '') + '000000').slice(0, 6);
    var v = BigInt(p[0]) * 1000000n + BigInt(frac);
    return v > UINT128_MAX ? null : v.toString();
  }

  /* ---------------------------------------------------------------- rules (INTERFACES section 3.1) */
  /* Same rule set as the contract: expiry > now, perPaymentCap > 0, perPaymentCap <= dailyBudget,
     approvalThreshold <= perPaymentCap. approvalThreshold of uint128 max means nothing waits.
     Returns a list of { field, message }. An empty list means the contract would accept the rules. */
  function validateRules(r, nowSec) {
    var errs = [];
    function big(v) { try { return BigInt(v); } catch (e) { return null; } }
    var daily = big(r.dailyBudget), cap = big(r.perPaymentCap), thr = big(r.approvalThreshold), exp = big(r.expiry);
    if (daily === null || cap === null || thr === null || exp === null) { errs.push({ field: 'all', message: 'Fill in every amount with a number.' }); return errs; }
    if (daily < 0n || cap < 0n || thr < 0n || daily > UINT128_MAX || cap > UINT128_MAX || thr > UINT128_MAX) errs.push({ field: 'all', message: 'Amounts must be zero or more and fit in the contract.' });
    if (exp <= BigInt(nowSec)) errs.push({ field: 'expiry', message: 'The time limit must be in the future.' });
    if (cap <= 0n) errs.push({ field: 'perPaymentCap', message: 'The most per payment must be more than 0 tUSD8.' });
    if (cap > daily) errs.push({ field: 'perPaymentCap', message: 'The most per payment cannot be more than the daily budget.' });
    if (thr > cap) errs.push({ field: 'approvalThreshold', message: 'The amount that needs your approval cannot be more than the most per payment.' });
    return errs;
  }

  /* ---------------------------------------------------------------- Payee Shield (docs/INTERFACES.md 1.5)
     A read only check of an address before paying it. Pure: no network in here. The caller supplies what it knows.
     ctx = { registry:[{address,name}], allowlist:[address], history:[{from,to,value}] or null, owner }
     Flags: lookalike (same first 4 and last 4 hex digits as a known address, different middle), zero_value_poison (a
     zero value transfer from such a lookalike to the owner is in the history), unknown (not in the registry or the
     allowlist), registry_match (the registry has a name for exactly this address).
     Verdict: block for lookalike or zero_value_poison, safe for registry_match, caution otherwise. The spec does not say what an
     address that is only on the allowlist should get. This is caution: nothing confirms who it belongs to. The engine's
     own Shield (T2.19) decides in live mode when it answers. */
  function hexBody(a) { return String(a).toLowerCase().replace(/^0x/, ''); }
  function sameEnds(a, b) { var x = hexBody(a), y = hexBody(b); return x.length === 40 && y.length === 40 && x !== y && x.slice(0, 4) === y.slice(0, 4) && x.slice(-4) === y.slice(-4); }
  function shortAddr(a) { return a.slice(0, 6) + '...' + a.slice(-4); }
  function shield(address, ctx) {
    var a = hexBody(address), reg = (ctx.registry || []).map(function (r) { return { address: r.address, name: r.name, source: 'registry' }; });
    var allow = (ctx.allowlist || []).map(function (x) { return { address: x, name: null, source: 'allowlist' }; });
    var known = reg.concat(allow), exact = known.filter(function (k) { return hexBody(k.address) === a; });
    var regHit = reg.filter(function (k) { return hexBody(k.address) === a; })[0] || null;
    var lookOf = known.filter(function (k) { return sameEnds(k.address, address); });
    var seen = {}; lookOf = lookOf.filter(function (k) { var id = hexBody(k.address); if (seen[id]) return false; seen[id] = 1; return true; });
    var hist = ctx.history || null, owner = ctx.owner ? hexBody(ctx.owner) : null;
    var poison = !!(hist && lookOf.length && hist.some(function (h) { return hexBody(h.from) === a && (!owner || hexBody(h.to) === owner) && String(h.value) === '0'; }));
    var flags = [];
    if (lookOf.length) flags.push('lookalike');
    if (poison) flags.push('zero_value_poison');
    if (!exact.length) flags.push('unknown');
    if (regHit) flags.push('registry_match');
    var verdict = (lookOf.length || poison) ? 'block' : regHit ? 'safe' : 'caution', s, tail = hist ? '' : ' Transfer history was not checked, so the zero value trick cannot be ruled out.';
    var who = function (k) { return k.name ? k.name + ' (' + k.address + ')' : k.address; };
    if (poison) s = 'Do not pay this address. It sent you a payment of zero tUSD8 from a lookalike of ' + who(lookOf[0]) + ', a trick that makes you copy the wrong address.';
    else if (lookOf.length) s = 'Do not pay this address. It starts and ends like ' + who(lookOf[0]) + ' but the middle is different. This is a common trick.' + tail;
    else if (regHit) s = regHit.name + ' is registered to this address. The name and the address agree.' + tail;
    else if (exact.length) s = 'This address is on your approved list, but no registered name confirms who it belongs to.' + tail;
    else s = 'This address is not in the registry and not on your approved list. Nothing says who owns it.' + tail;
    return { verdict: verdict, flags: flags, sentence: s, matched: regHit || exact[0] || null, lookalikeOf: lookOf, historyChecked: !!hist };
  }
  /* Digit by digit comparison of two addresses of equal length, for showing exactly where they differ. */
  function digitDiff(a, b) {
    var x = hexBody(a), y = hexBody(b), mk = function (s, o) { return Array.from(s).map(function (ch, i) { return { ch: ch, diff: ch !== o[i] }; }); };
    return { a: mk(x, y), b: mk(y, x), count: Array.from(x).filter(function (ch, i) { return ch !== y[i]; }).length };
  }

  /* ---------------------------------------------------------------- worst case if the agent key is stolen
     The most a thief holding the agent key can move today. The vault lets a payment through only when the agent is
     not revoked and not expired, the payee is on the approved list, the amount is at most the approval amount (a bigger
     one waits for the owner and moves nothing), and today's remaining budget and the vault balance cover it. So the
     total is the smaller of what is left of today's budget and the balance. A test plays the thief against the vault. */
  function blastRadius(a) {
    var r = a.rules, zero = function (why) { return { max: '0', why: why }; };
    if (a.revoked) return zero('revoked');
    if (BigInt(a.now) > BigInt(r.expiry)) return zero('expired');
    if (!a.allowedPayees) return zero('no_payees');
    if (BigInt(r.approvalThreshold) === 0n) return zero('every_payment_waits');
    var left = BigInt(r.dailyBudget) - BigInt(a.spentToday); if (left < 0n) left = 0n;
    var bal = BigInt(a.balance), max = left < bal ? left : bal;
    return { max: max.toString(), why: max > 0n ? 'ok' : (left === 0n ? 'budget_used' : 'empty') };
  }
  var BLAST_WORDS = {
    revoked: 'This agent key is revoked, so it cannot move anything.',
    expired: 'This agent key has expired, so it cannot move anything.',
    no_payees: 'No payee is approved, so a stolen key could not move anything.',
    every_payment_waits: 'Every payment waits for your approval, so a stolen key could not move anything on its own.',
    budget_used: "Today's budget is used up, so a stolen key could move nothing more today. It resets at 00:00 UTC.",
    empty: 'The vault is empty, so there is nothing for a stolen key to move.'
  };
  function blastSentence(res) {
    return res.why === 'ok' ? 'If this agent key is stolen, the most it can move today is ' + formatAmount(res.max) + ' tUSD8, only to approved payees, and you can revoke it in one tap.' : BLAST_WORDS[res.why];
  }

  /* ---------------------------------------------------------------- enums and the ten plain messages (INTERFACES section 9) */
  var BLOCK_REASONS = ['None', 'AgentRevoked', 'AgentExpired', 'AmountZero', 'DuplicateKey', 'PayeeNotAllowed', 'PayeeNotRegistered', 'PayeeNameMismatch', 'ExceedsPerPaymentCap', 'ExceedsDailyBudget', 'InsufficientBalance'];
  var PAYMENT_STATUS = ['None', 'Executed', 'Pending', 'Rejected'];
  /* Approval window (INTERFACES 1.6): approvePayment reverts ApprovalExpired when now is later than createdAt plus the window.
     The contract exposes APPROVAL_WINDOW (24 hours). Rejecting is never blocked. */
  var APPROVAL_WINDOW = 86400;
  /* Plain sentences for the three errors added with payBySig and the approval window. These are not block reasons, so they are not
     part of the ten messages in section 9. The wording is Account 3's, INTERFACES 1.15 does not spell it out. */
  var ERROR_MESSAGES = {
    ApprovalExpired: 'The 24 hour window to approve this payment has passed. It can no longer be approved. You can reject it.',
    SignatureExpired: 'The agent signed this payment, but its deadline has passed. It was not sent. The agent has to sign a new one.',
    BadSignature: 'The signature on this payment is not valid, so it was not sent. Nothing was spent.',
    HashLockRequired: 'This amount needs a one time code from your hash lock. Use the code option and enter the next code from your codes file. Nothing was sent.',
    BadHashCode: 'That code is not the next one in your lock, so nothing was sent and the code was not used up. Codes work once, in order. Check that you opened the right file.',
    InvalidHashLock: 'A hash lock needs between 1 and 1,000 codes.',
    NoActiveHashLock: 'There is no active hash lock on this vault, or every code has been used.'
  };

  /* ---------------------------------------------------------------- hash lock (INTERFACES 1.8 and 1.18)
     H(x) = keccak256(abi.encodePacked("parapet-hashlock-v1", chainId, vault, owner, x)), c[0] = secret, c[i+1] = H(c[i]),
     anchor = c[n], first code to reveal is c[n-1]. Same chain the contract checks. The vectors are pinned in tests. */
  var LOCK_DOMAIN = 'parapet-hashlock-v1';
  var ZERO32 = '0x' + '0'.repeat(64);
  function lockStep(chainId, vault, owner, x) {
    var tag = ''; utf8(LOCK_DOMAIN).forEach(function (b) { tag += ('0' + b.toString(16)).slice(-2); });
    var enc = tag + pad32(BigInt(chainId).toString(16)) + pad32(vault).slice(24) + pad32(owner).slice(24) + pad32(x);
    return keccak256Bytes(hexToBytes(enc));
  }
  function lockChain(secret, n, chainId, vault, owner) {
    var c = [String(secret).toLowerCase()];
    for (var i = 0; i < n; i++) c.push(lockStep(chainId, vault, owner, c[i]));
    return c;
  }
  function randomSecret() {
    var b = new Uint8Array(32), g = (typeof crypto !== 'undefined' && crypto.getRandomValues) ? crypto : null;
    if (!g) throw new Error('This browser cannot make a safe random secret.');
    g.getRandomValues(b); var h = ''; b.forEach(function (x) { h += ('0' + x.toString(16)).slice(-2); }); return '0x' + h;
  }
  /* What the vault reports for an owner: { supported, head, remaining, threshold }. Active means codes are left. */
  function lockActive(l) { return !!(l && l.supported !== false && l.head && l.head !== ZERO32 && Number(l.remaining) > 0); }
  /* True when this amount (base units) needs a code to approve or withdraw. */
  function lockNeeds(l, amount) { return lockActive(l) && BigInt(amount) >= BigInt(l.threshold); }
  /* Turns what the person typed or loaded into the code to send, or says what is wrong. Never sends anything anywhere. */
  function lockPickCode(text, l, chainId, vault, owner) {
    var t = String(text || '').trim(), code = null;
    if (!t) return { error: 'Paste a code, or choose your codes file.' };
    if (t.charAt(0) === '{') {
      var o; try { o = JSON.parse(t); } catch (e) { return { error: 'That file could not be read. Choose the codes file you downloaded when you set the lock.' }; }
      if (!o || !Array.isArray(o.codes)) return { error: 'That file has no codes in it. Choose the codes file you downloaded when you set the lock.' };
      code = o.codes[Number(l.remaining) - 1];
      if (!code) return { error: 'That file does not have the next code. It may be from an older lock.' };
    } else if (/^0x[0-9a-fA-F]{64}$/.test(t)) code = t.toLowerCase();
    else return { error: 'A code is 0x followed by 64 letters and numbers. Paste it exactly, or choose your codes file.' };
    if (lockStep(chainId, vault, owner, code) !== String(l.head).toLowerCase()) return { error: 'That code does not fit your lock, so it was not sent. Check that you chose the right file for this vault and owner.' };
    return { code: code.toLowerCase() };
  }
  function errorMessage(name) { return ERROR_MESSAGES[name] || null; }
  /* "23 h 41 min", "41 min", "less than a minute" */
  function formatLeft(sec) {
    sec = Math.max(0, Math.floor(sec)); var h = Math.floor(sec / 3600), m = Math.floor((sec % 3600) / 60);
    return h > 0 ? h + ' h ' + String(m).padStart(2, '0') + ' min' : m > 0 ? m + ' min' : 'less than a minute';
  }

  var MESSAGES = {
    AgentRevoked: 'You turned this agent off. It can no longer spend.',
    AgentExpired: "This agent's time limit has passed.",
    AmountZero: 'The payment amount was zero.',
    DuplicateKey: 'This payment was already made. It was not sent twice.',
    PayeeNotAllowed: 'This payee is not on the approved list.',
    PayeeNotRegistered: 'No one has registered this payee name.',
    PayeeNameMismatch: 'The name on the invoice does not belong to this address.',
    ExceedsPerPaymentCap: 'This is more than the agent may spend in one payment.',
    ExceedsDailyBudget: 'The agent has used its daily budget.',
    InsufficientBalance: 'The vault does not hold enough tUSD8.'
  };
  function messageFor(reason) { return MESSAGES[reason] || 'The contract blocked this payment.'; }

  /* ---------------------------------------------------------------- display helpers */
  var MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
  function formatTime(sec) {
    var d = new Date(Number(sec) * 1000);
    return d.getUTCDate() + ' ' + MON[d.getUTCMonth()] + ' ' + d.getUTCFullYear() + ', ' + String(d.getUTCHours()).padStart(2, '0') + ':' + String(d.getUTCMinutes()).padStart(2, '0') + ' UTC';
  }
  function shortHex(h, a, b) { h = String(h); a = a || 6; b = b || 4; return h.length > a + b + 3 ? h.slice(0, a) + '...' + h.slice(-b) : h; }
  function explorerTx(explorer, hash) { return explorer.replace(/\/$/, '') + '/tx/' + hash; }

  /* Audit CSV (INTERFACES 1.25): one row per receipt, header exactly as below. Built from the rows the Receipts view already holds.
     A value that starts with = + - or @ gets a single quote in front (spreadsheet formula injection). */
  var CSV_HEADER = 'time_utc,status,amount_tusd8,payee_name,payee_address,reason_code,plain_reason,tx_hash,explorer_url';
  function csvCell(v) {
    var s = v == null ? '' : String(v);
    if (/^[=+\-@]/.test(s)) s = "'" + s;
    return /[",\r\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s;
  }
  function receiptsToCsv(rows, explorer) {
    var out = [CSV_HEADER];
    (rows || []).forEach(function (r) {
      out.push([
        r.time ? new Date(r.time * 1000).toISOString() : '', r.kind, formatAmount(r.amount).replace(/,/g, ''), r.payeeName || '', r.payee || '',
        r.kind === 'Blocked' ? r.reason : '', r.kind === 'Blocked' ? messageFor(r.reason) : '', r.txHash || '',
        explorer && r.txHash ? explorerTx(explorer, r.txHash) : ''
      ].map(csvCell).join(','));
    });
    return out.join('\n') + '\n';
  }
  function explorerAddr(explorer, addr) { return explorer.replace(/\/$/, '') + '/address/' + addr; }
  /* EIP-55 checksum, so every address the mock makes is valid checksummed text (INTERFACES section 2). */
  function toChecksum(addr) {
    var a = String(addr).replace(/^0x/, '').toLowerCase(), h = keccak256Utf8(a).slice(2), o = '0x';
    for (var i = 0; i < a.length; i++) o += parseInt(h[i], 16) >= 8 ? a[i].toUpperCase() : a[i];
    return o;
  }
  function isAddress(a) { return /^0x[0-9a-fA-F]{40}$/.test(String(a)); }
  function utcDay(sec) { return Math.floor(Number(sec) / 86400); }

  /* ---------------------------------------------------------------- log paging (INTERFACES 1.3)
     The Aevum RPC fails eth_getLogs above 1,000 blocks per call, so every log read goes through this.
     getLogs(filter) is any function that returns a promise of logs. Ranges are inclusive. HTTPS polling only. */
  var MAX_LOG_RANGE = 1000;
  function pagedLogs(getLogs, filter, range) {
    var size = Math.max(1, Math.min(Number(range.chunk) || MAX_LOG_RANGE, MAX_LOG_RANGE));
    var from = Number(range.fromBlock), to = Number(range.toBlock), out = [];
    function next(start) {
      if (start > to) return Promise.resolve(out);
      var end = Math.min(start + size - 1, to);
      return Promise.resolve(getLogs(Object.assign({}, filter, { fromBlock: start, toBlock: end }))).then(function (logs) {
        out.push.apply(out, logs); return next(end + 1);
      });
    }
    return next(from);
  }

  var api = {
    MAX_LOG_RANGE: MAX_LOG_RANGE, pagedLogs: pagedLogs,
    LOCK_DOMAIN: LOCK_DOMAIN, ZERO32: ZERO32, lockStep: lockStep, lockChain: lockChain, randomSecret: randomSecret, lockActive: lockActive, lockNeeds: lockNeeds, lockPickCode: lockPickCode,
    keccak256Bytes: keccak256Bytes, keccak256Utf8: keccak256Utf8, hexToBytes: hexToBytes,
    receiptId: receiptId, idempotencyKey: idempotencyKey, reasonHash: reasonHash,
    normalizeName: normalizeName, nameHash: nameHash, stripSuffix: stripSuffix, editDistance: editDistance,
    isCloseName: isCloseName, scriptsIn: scriptsIn, scriptOf: scriptOf, hasMixedScripts: hasMixedScripts, diffMarks: diffMarks, codepoints: codepoints,
    formatAmount: formatAmount, tusd: tusd, parseAmount: parseAmount, UINT128_MAX: UINT128_MAX.toString(),
    shield: shield, digitDiff: digitDiff, sameEnds: sameEnds, shortAddr: shortAddr, validateRules: validateRules, blastRadius: blastRadius, blastSentence: blastSentence, BLOCK_REASONS: BLOCK_REASONS, PAYMENT_STATUS: PAYMENT_STATUS,
    MESSAGES: MESSAGES, messageFor: messageFor, APPROVAL_WINDOW: APPROVAL_WINDOW, ERROR_MESSAGES: ERROR_MESSAGES, errorMessage: errorMessage, formatLeft: formatLeft,
    formatTime: formatTime, shortHex: shortHex, explorerTx: explorerTx, receiptsToCsv: receiptsToCsv, CSV_HEADER: CSV_HEADER, explorerAddr: explorerAddr, isAddress: isAddress, toChecksum: toChecksum, utcDay: utcDay
  };
  if (typeof module !== 'undefined' && module.exports) module.exports = api;
  root.Core = api;
})(typeof window !== 'undefined' ? window : globalThis);
