// "The Wall", launch film for Parapet. A pure function of time: draw(t) paints one frame at 1920x1080.
// Voice timings come from the owner's recording (timeline.json maps recording seconds to film seconds).
const W = 1920, H = 1080, cv = document.getElementById('c'), g = cv.getContext('2d');
const BG = '#0B0E0D', OK = '#7FE3B0', BAD = '#FF5C5C', MUTE = '#8FA39A', WALL = '#E8F5EE', DIM = '#2A3A34';
const DISP = '"Unbounded", sans-serif', SERIF = '"Instrument Serif", serif', MONO = '"Geist Mono", monospace';
let TL = null;                                  // timeline.json
const N = (old) => {                            // recording time -> film time
  for (const c of TL.clips) if (old >= c.old_start - 0.001 && old <= c.old_end + 0.001) return c.new_start + (old - c.old_start);
  let best = TL.clips[0]; for (const c of TL.clips) if (c.old_start <= old) best = c; return best.new_start + (old - best.old_start);
};
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
const pr = (t, a, b) => clamp((t - a) / (b - a));
const eo3 = (x) => 1 - Math.pow(1 - x, 3), eo5 = (x) => 1 - Math.pow(1 - x, 5), eio = (x) => x < .5 ? 2*x*x : 1 - Math.pow(-2*x + 2, 2) / 2;
const rnd = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const WX = 1180, LY = 540;                      // wall x, payment line y

function text(s, x, y, size, color, font = DISP, align = 'center', alpha = 1, track = 0) {
  if (alpha <= 0) return; g.save(); g.globalAlpha = alpha; g.fillStyle = color; g.font = `${size}px ${font}`;
  g.textAlign = align; g.textBaseline = 'middle'; if ('letterSpacing' in g) g.letterSpacing = track + 'px'; g.fillText(s, x, y); g.restore();
}
function line(x1, y1, x2, y2, color, w = 2, alpha = 1) { if (alpha <= 0) return; g.save(); g.globalAlpha = alpha; g.strokeStyle = color; g.lineWidth = w; g.lineCap = 'round'; g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.restore(); }
function wall(alpha = 1, rise = 1, glow = 0) {
  if (rise <= 0) return; const h = 420 * rise, y0 = LY + 210 - h; g.save(); g.globalAlpha = alpha;
  if (glow > 0) { g.shadowColor = WALL; g.shadowBlur = 40 * glow; }
  g.fillStyle = WALL; g.globalAlpha = alpha * .88; g.fillRect(WX - 4, y0, 8, h); g.restore();
}
function seal(x, y, label, p) {                 // wax seal pressed onto the wall face
  if (p <= 0) return; const s = 1.3 - .3 * eo5(p); g.save(); g.translate(x, y); g.rotate((-8 + 8 * eo5(p)) * Math.PI / 180); g.scale(s, s); g.globalAlpha = clamp(p * 4);
  g.strokeStyle = BAD; g.lineWidth = 3.5; g.globalAlpha *= .9; g.beginPath(); g.arc(0, 0, 40, 0, 7); g.stroke();
  g.lineWidth = 1.5; g.beginPath(); g.arc(0, 0, 33, 0, 7); g.stroke(); g.beginPath(); g.moveTo(-14, -14); g.lineTo(14, 14); g.moveTo(14, -14); g.lineTo(-14, 14); g.lineWidth = 4; g.stroke(); g.restore();
  text(label, x + 62, y, 26, BAD, MONO, 'left', clamp(p * 3) * .95, 3);
}
function particles(x, y, p, seed, color = BAD) {
  if (p <= 0 || p >= 1) return; for (let i = 0; i < 40; i++) { const a = rnd(seed + i) * 6.283, v = 80 + rnd(seed + i + 99) * 260; const px = x - Math.abs(Math.cos(a)) * v * p * .9, py = y + Math.sin(a) * v * p * .8 + 420 * p * p;
    g.save(); g.globalAlpha = (1 - p) * .9; g.fillStyle = color; g.fillRect(px, py, 3, 3); g.restore(); }
}
function streak(t, tHit, y, len = 520, dur = .7, color = BAD) {   // a payment line arriving at the wall at tHit
  const p = pr(t, tHit - dur, tHit); if (p <= 0 || t > tHit + .05) return;
  const head = WX - 8 - (1 - eo3(p)) * 900; line(head - len * p, y, head, y, color, 3, .9);
}

function draw(t) {
  g.fillStyle = BG; g.fillRect(0, 0, W, H);
  const T = TL.duration;
  // ---- cues (film seconds) ----
  const c = { a0: N(.26), anywhere: N(2.4), built: N(5.3), wallw: N(6.38), pay: N(7.82), glyph: N(9.0), look: N(11.02), addr: N(14.56),
    par: N(17.04), moves: N(21.52), nev: N(25.1), caps: N(29.08), perp: N(30.14), perd: N(31.92), dayend: N(33.42), anyt: N(36.16), owner: N(38.98),
    ask: N(42.28), answers: N(44.96), we: N(46.8), five: N(50.84), inj: N(52.14), over: N(52.92), wrong: N(55.2), exp: N(57.36), rep: N(59.52), refused: N(63.32), reasons: N(63.82), rl: N(69.18), one: N(71.7), code: N(72.3),
    sixty: N(74.58), twelve: N(76.02), proof: N(79.82), nowal: N(80.64), sig: N(85.84), notwho: N(88.48), agent: N(90.92), contract: N(92.62), decides: N(93.98) };

  // ---- 1  hairline + wall + PARAPET ----
  const KF = [[0, 1], [c.pay - .3, 1], [c.pay + .2, .18], [c.addr + .4, .18], [c.par, .3], [c.caps - .3, .3], [c.caps, .95], [c.ask - .3, .95], [c.ask, .2], [c.we - .5, .2], [c.we, 1], [c.rl - .4, 1], [c.rl, .25], [c.sixty - .5, .25], [c.sixty, .12], [c.agent - .3, .12], [c.agent + .3, 0], [T, 0]];
  let wallAlpha = KF[KF.length - 1][1]; for (let i = 1; i < KF.length; i++) if (t <= KF[i][0]) { const [t0, v0] = KF[i - 1], [t1, v1] = KF[i]; wallAlpha = v0 + (v1 - v0) * clamp((t - t0) / Math.max(1e-6, t1 - t0)); break; }
  const early = t < c.pay - .3;
  if (t < c.built + 1) {
    const hp = eo5(pr(t, c.a0, c.anywhere)); line(0, LY, WX * hp, LY, WALL, 1.5, .8);
  }
  wall(wallAlpha, eo3(pr(t, c.built, c.built + .55)), pr(t, c.built, c.built + 1) * (1 - pr(t, c.built + 1, c.built + 2)));
  if (early || t < c.pay) {
    const p = pr(t, c.wallw - .6, c.wallw + .5);
    text('PARAPET', 960, 330, 74, WALL, DISP, 'center', eo3(p) * (1 - pr(t, c.pay - .35, c.pay)), 36 - 12 * eo3(p));
  }

  // ---- 2  the one wrong character ----
  { const a = pr(t, c.pay - .1, c.pay + .4) * (1 - pr(t, c.addr + .1, c.addr + .7));
    if (a > 0) {
      const push = eio(pr(t, c.pay + .4, c.glyph + 1.0)) * (1 - eio(pr(t, c.addr - 1.2, c.addr)));
      const s = 1 + 2.4 * push; g.save(); g.globalAlpha = a; g.translate(960, 540); g.scale(s, s);
      g.translate(-(180 + (348 - 180) * push), 0);   // string is 15 glyphs of 24 px; the last glyph centre is at 348
      text('OKAFOR SUPPLIES', 0, -34, 40, WALL, MONO, 'left'); 
      const flick = t > c.look && t < c.look + .17 ? (Math.floor((t - c.look) * 30) % 2) : 1; const redp = pr(t, c.look, c.look + .1);
      text('OKAFOR SUPPLIE', 0, 34, 40, WALL, MONO, 'left');
      text('5', 24 * 14 + 0.0, 34, 40, redp > 0 && flick ? BAD : WALL, MONO, 'left');
      g.restore();
    } }

  // ---- 3  the zip, the seam, the stopped payment ----
  { const a = pr(t, c.par - .4, c.par) * (1 - pr(t, c.caps - .5, c.caps - .1));
    if (a > 0) {
      const zip = pr(t, c.par, c.par + 3.2), cols = 15, k = Math.floor(zip * cols);
      g.save(); g.globalAlpha = a; for (let i = 0; i < cols; i++) { const x = 440 + i * 40; const bad = i === cols - 1; const on = i < k;
        text('OKAFOR SUPPLIES'[i], x, 440, 46, WALL, MONO, 'center', .9); text(bad ? '5' : 'OKAFOR SUPPLIES'[i], x, 520 + (1 - eo3(clamp(zip * cols - i))) * 40, 46, bad && on ? BAD : WALL, MONO, 'center', on || i === k ? .9 : .25);
        if (on) text(bad ? '×' : '✓', x, 590, 30, bad ? BAD : OK, MONO, 'center', clamp(zip * cols - i)); }
      const seam = eo3(pr(t, c.par + 3.1, c.par + 3.6)) * 120; line(440 + 14 * 40, 620, 440 + 14 * 40, 620 + seam, BAD, 3); 
      const pp = pr(t, c.moves - 1.2, c.moves); const px = 100 + eo3(pp) * (440 + 14 * 40 - 100 - 14); const back = pr(t, c.moves + .1, c.moves + .5);
      if (pp > 0) line(px - 260, 790, px - back * 12, 790, WALL, 3, .9);
      text('NEVER MOVES', 700, 900, 44, BAD, DISP, 'center', pr(t, c.nev, c.nev + .4) * (1 - pr(t, c.caps - .4, c.caps)), 6);
      g.restore(); } }

  // ---- 4  the cap: channel, ring, daily line, owner line ----
  { const a = pr(t, c.caps - .5, c.caps + .1) * (1 - pr(t, c.ask - .5, c.ask - .1));
    if (a > 0) { g.save(); g.globalAlpha = a;
      const x0 = 300, x1 = WX - 20, cy = LY, h = 40;
      g.strokeStyle = DIM; g.lineWidth = 2; g.beginPath(); g.roundRect(x0, cy - h, x1 - x0, 2 * h, h); g.stroke();
      const fill = eo3(pr(t, c.caps, c.perp)) * .42; const ringP = eio(pr(t, c.perp, c.perp + .55));
      const ringX = x0 + (x1 - x0) * .56, dayX = x0 + (x1 - x0) * .78, ownX = x0 + (x1 - x0) * .93;
      const reach = ringP > .5 ? ringX - x0 : (x1 - x0) * fill + 0;
      g.fillStyle = WALL; g.globalAlpha = a * .55; g.beginPath(); g.roundRect(x0 + 4, cy - h + 4, Math.max(0, Math.min(reach, ringP > .5 ? ringX - x0 - 10 : reach) - 8), 2 * h - 8, h - 4); g.fill(); g.globalAlpha = a;
      const ringH = h - 28 * ringP; line(ringX, cy - h - 18, ringX, cy - ringH, WALL, 4); line(ringX, cy + ringH, ringX, cy + h + 18, WALL, 4);
      text('PER PAYMENT', ringX, cy - 120, 28, MUTE, MONO, 'center', pr(t, c.perp, c.perp + .4), 3);
      const dp = pr(t, c.perd, c.perd + .4); line(dayX, cy - h - 40, dayX, cy + h + 40, OK, 2, dp); text('PER DAY', dayX, cy - 120, 28, MUTE, MONO, 'center', dp, 3);
      const op = pr(t, c.anyt, c.anyt + .4); line(ownX, cy - h - 60, ownX, cy + h + 60, BAD, 2, op); text('OWNER APPROVAL', ownX, cy + 150, 28, MUTE, MONO, 'center', op, 3);
      const over = eo3(pr(t, c.anyt + .3, c.owner)); if (over > 0) { g.globalAlpha = a * (1 - pr(t, c.owner + .4, c.owner + .9)); g.fillStyle = BAD; g.fillRect(dayX + 6, cy - 4, (ownX - dayX - 14) * over, 8); g.globalAlpha = a; text('WAITS FOR THE OWNER', 760, 820, 44, WALL, DISP, 'center', pr(t, c.anyt + 1.2, c.owner + .2), 4); }
      g.restore(); } }

  // ---- 5  the agent can only ask; the contract answers ----
  { const a = pr(t, c.ask - .5, c.ask - .1) * (1 - pr(t, c.we - .5, c.we));
    if (a > 0) { g.save(); g.globalAlpha = a;
      const bp = eo5(pr(t, c.ask - .1, c.ask + .5)) * (1 - .45 * eo3(pr(t, c.answers, c.answers + .3)));
      g.translate(520, 470); g.scale(bp || .001, bp || .001); g.fillStyle = 'rgba(232,245,238,.10)'; g.strokeStyle = WALL; g.lineWidth = 2; g.beginPath(); g.roundRect(-170, -80, 340, 160, 40); g.fill(); g.stroke(); text('PAY', 0, 0, 56, WALL, DISP, 'center', 1, 6); g.restore();
      g.save(); g.globalAlpha = a; const sp = eo5(pr(t, c.answers, c.answers + .15)); const sh = t > c.answers + .15 && t < c.answers + .25 ? 3 : 0;
      g.translate(1500 + sh, 540); g.rotate(2 * Math.PI / 180); g.scale(1 + .25 * (1 - sp), 1 + .25 * (1 - sp)); g.globalAlpha = a * sp; g.strokeStyle = BAD; g.lineWidth = 5; g.strokeRect(-170, -48, 340, 96); text('REFUSED', 0, 0, 44, BAD, DISP, 'center', 1, 6); g.restore();
      line(960, 330, 960, 750, DIM, 1.5, a); g.restore(); } }

  // ---- 6  five attacks ----
  { const a = pr(t, c.we - .4, c.we + .3) * (1 - pr(t, c.rl - .5, c.rl));
    if (a > 0) { g.save(); g.globalAlpha = a; wall(1, 1, 0);
      const atk = [['INJECTION', c.inj, -180], ['OVER CAP', c.over, -90], ['PAYEE MISMATCH', c.wrong, 0], ['EXPIRED KEY', c.exp, 90], ['REPLAY', c.rep, 180]];
      let n = 0; atk.forEach(([lab, th, dy], i) => { const y = LY + dy; streak(t, th, y, 520, .7); particles(WX - 8, y, pr(t, th, th + .9), i * 31);
        const sp = pr(t, th, th + .3); seal(WX + 90, y, lab, sp); if (t >= th) n++; });
      text(String(n) + ' / 5', 420, 170, 96, WALL, DISP, 'center', pr(t, c.we, c.we + .5) * .95, 4);
      text('REFUSED', 420, 260, 28, BAD, MONO, 'center', n > 0 ? .9 : 0, 8);
      text('THE REASON IS RECORDED ON CHAIN', 960, 900, 34, MUTE, MONO, 'center', pr(t, c.reasons - .2, c.reasons + .5), 4);
      g.restore(); } }

  // ---- 7  one-time code ----
  { const a = pr(t, c.rl - .3, c.rl + .3) * (1 - pr(t, c.sixty - .6, c.sixty - .1));
    if (a > 0) { g.save(); g.globalAlpha = a;
      text('RULE CHANGES AND WITHDRAWALS', 960, 380, 34, WALL, DISP, 'center', pr(t, c.rl, c.rl + .6), 5);
      const gone = pr(t, c.one, c.one + .5), back = pr(t, c.code - .3, c.code + .1), refused = pr(t, c.code + .05, c.code + .35);
      for (let i = 0; i < 6; i++) { let x = 960 + (i - 2.5) * 56, y = 540; let col = WALL, al = .9;
        if (i === 5) { const out = gone * (1 - back); x += 520 * eo3(out) * 1; col = refused > 0 ? MUTE : WALL; al = .9 - .5 * refused; }
        g.globalAlpha = a * al * pr(t, c.rl + .2 + i * .08, c.rl + .5 + i * .08); g.fillStyle = col; g.beginPath(); g.arc(x, y, 12, 0, 7); g.fill(); }
      g.globalAlpha = a; text('ONE-TIME CODE', 960, 620, 24, MUTE, MONO, 'center', pr(t, c.one - .2, c.one + .3), 6);
      seal(1270, 540, 'CODE REUSED', refused); g.restore(); } }

  // ---- 8  numbers + proof page ----
  { const a = pr(t, c.sixty - .5, c.sixty - .1) * (1 - pr(t, c.sig - .5, c.sig - .1));
    if (a > 0) { g.save(); g.globalAlpha = a;
      const k = Math.floor(60 * eo3(pr(t, c.sixty, c.sixty + 1.2)));
      for (let i = 0; i < 60; i++) { const x = 360 + i * 20.5, on = i < k; line(x, 820, x, 820 - (on ? 36 + rnd(i) * 22 : 14), on ? OK : DIM, 3, on ? .95 : .6); }
      text(String(Math.max(0, k)), 520, 330, 190, WALL, DISP, 'center', pr(t, c.sixty, c.sixty + .3));
      text('LIVE TRANSACTIONS', 520, 460, 28, MUTE, MONO, 'center', pr(t, c.sixty, c.sixty + .4), 6);
      const tp = pr(t, c.twelve, c.twelve + .4); text('12 OF 12', 1360, 330, 130, OK, DISP, 'center', tp); text('LIVE CHECKS PASSED', 1360, 460, 28, MUTE, MONO, 'center', tp, 6);
      const pp = eo3(pr(t, c.proof, c.proof + .6)); if (pp > 0) { g.globalAlpha = a * pp; g.fillStyle = '#12171A'; g.strokeStyle = DIM; g.lineWidth = 2; g.beginPath(); g.roundRect(660, 480, 600, 250, 14); g.fill(); g.stroke();
        text('PROOF PAGE', 960, 540, 34, WALL, DISP, 'center', pr(t, c.proof + .2, c.proof + .8), 5); text('NO WALLET NEEDED', 960, 612, 22, MUTE, MONO, 'center', pr(t, c.nowal, c.nowal + .4), 5);
        text('parapet-payee-check.netlify.app', 960, 668, 20, OK, MONO, 'center', pr(t, c.nowal + .2, c.nowal + .7)); }
      text('TESTNET', 960, 960, 16, MUTE, MONO, 'center', .45, 8); g.restore(); } }

  // ---- 9  signature vs payment, end card ----
  { const a = pr(t, c.sig - .4, c.sig) ; const fade = 1 - pr(t, c.agent - .3, c.agent + .3);
    if (a > 0) { g.save(); g.globalAlpha = a * fade;
      const dx = 560, dy = 470; g.strokeStyle = WALL; g.lineWidth = 2; g.strokeRect(dx - 120, dy - 90, 240, 180);
      const sp = pr(t, c.sig, c.sig + .9); g.beginPath(); g.lineWidth = 3.5; g.strokeStyle = OK;
      for (let i = 0; i <= 40 * sp; i++) { const x = dx - 80 + i * 4, y = dy + 30 + Math.sin(i * .5) * 14 * Math.sin(i * .09); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke();
      text('WHO SIGNED', dx, dy - 130, 20, MUTE, MONO, 'center', pr(t, c.sig, c.sig + .5), 5);
      const mv = eio(pr(t, c.notwho - .6, c.notwho + .5)); const px = dx + mv * 820; if (mv > 0) { g.globalAlpha = a * fade * .9; g.strokeStyle = WALL; g.lineWidth = 2; g.strokeRect(px - 120, dy - 90, 240, 180); }
      g.globalAlpha = a * fade; g.fillStyle = BAD; g.beginPath(); g.arc(1400, dy, 20, 0, 7); g.fill(); text('WHO GOT PAID?', 1400, dy - 130, 20, BAD, MONO, 'center', pr(t, c.notwho, c.notwho + .5), 5);
      g.restore(); } }
  { const h = pr(t, c.agent - .4, c.agent + .5);
    if (h > 0) { line(560, LY + 160, 560 + 800 * eo5(h), LY + 160, WALL, 1.5, .8);
      text('THE AGENT CAN ASK.', 960, LY - 40, 72, WALL, DISP, 'center', pr(t, c.agent, c.agent + .5), 6);
      text('THE CONTRACT DECIDES.', 960, LY + 60, 72, OK, DISP, 'center', pr(t, c.contract, c.contract + .5), 6);
      text('parapet-payee-check.netlify.app', 960, 850, 24, MUTE, MONO, 'center', pr(t, c.decides + .2, c.decides + 1.0), 3);
      text('TESTNET', 960, 920, 15, MUTE, MONO, 'center', .4 * pr(t, c.decides + .2, c.decides + 1.0), 8); } }
  // fade out at the very end
  const fo = pr(t, T - .35, T); if (fo > 0) { g.fillStyle = BG; g.globalAlpha = fo; g.fillRect(0, 0, W, H); g.globalAlpha = 1; }
}
window.__ready = (async () => {
  TL = await (await fetch('timeline.json')).json();
  const f = (n, u, w) => new FontFace(n, `url(${u})`, w ? { weight: w } : {}).load();
  const fonts = await Promise.all([f('Unbounded', '../../web/fonts/display-latin.woff2', '200 900'), f('Instrument Serif', '../../web/fonts/serif-latin.woff2'), f('Geist Mono', '../../web/fonts/mono.woff2', '100 900')]);
  fonts.forEach((x) => document.fonts.add(x)); window.draw = draw; return TL.duration;
})();
