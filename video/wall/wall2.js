// "The Wall" v2. Same voice cues as v1, rebuilt with real motion design:
// temporal motion blur (4 sub-frames), spring and emphasized easing, scene slides with blur, impact shake,
// glow/bloom, film grain and vignette. draw(t) paints one finished frame.
const W = 1920, H = 1080, cv = document.getElementById('c'), out = cv.getContext('2d');
const sc = Object.assign(document.createElement('canvas'), { width: W, height: H }), g = sc.getContext('2d');
const acc = Object.assign(document.createElement('canvas'), { width: W, height: H }), ag = acc.getContext('2d');
const gr = Object.assign(document.createElement('canvas'), { width: 256, height: 256 }), gg = gr.getContext('2d');
{ const d = gg.createImageData(256, 256); for (let i = 0; i < d.data.length; i += 4) { const v = Math.random() * 255; d.data[i] = d.data[i + 1] = d.data[i + 2] = v; d.data[i + 3] = 255; } gg.putImageData(d, 0, 0); }
const BG = '#0A0D0C', OK = '#7FE3B0', BAD = '#FF5C5C', MUTE = '#8FA39A', WALL = '#E8F5EE', DIM = '#26352F', AMB = '#E7A33E';
const DISP = '"Unbounded", sans-serif', SERIF = '"Instrument Serif", serif', MONO = '"Geist Mono", monospace';
let TL = null;
const N = (old) => { for (const c of TL.clips) if (old >= c.old_start - 0.001 && old <= c.old_end + 0.001) return c.new_start + (old - c.old_start);
  let best = TL.clips[0]; for (const c of TL.clips) if (c.old_start <= old) best = c; return best.new_start + (old - best.old_start); };
const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), pr = (t, a, b) => clamp((t - a) / (b - a));
function bez(x1, y1, x2, y2) { return (x) => { if (x <= 0) return 0; if (x >= 1) return 1; let a = 0, b = 1, m = x; for (let i = 0; i < 24; i++) { m = (a + b) / 2; const xt = 3 * (1 - m) * (1 - m) * m * x1 + 3 * (1 - m) * m * m * x2 + m * m * m; if (xt < x) a = m; else b = m; } return 3 * (1 - m) * (1 - m) * m * y1 + 3 * (1 - m) * m * m * y2 + m * m * m; }; }
const EMPH = bez(.2, 0, 0, 1), EDEC = bez(.05, .7, .1, 1), EACC = bez(.3, 0, .8, .15), eo3 = (x) => 1 - Math.pow(1 - x, 3), eio = bez(.65, 0, .35, 1);
const back = (x) => { const c1 = 1.9, c3 = c1 + 1; return 1 + c3 * Math.pow(x - 1, 3) + c1 * Math.pow(x - 1, 2); };          // overshoot spring
const elastic = (x) => x <= 0 ? 0 : x >= 1 ? 1 : Math.pow(2, -9 * x) * Math.sin((x * 10 - .75) * (2 * Math.PI / 3)) + 1;
const rnd = (n) => { const s = Math.sin(n * 127.1 + 311.7) * 43758.5453; return s - Math.floor(s); };
const WX = 1180, LY = 540;
let IMPACTS = [];

function A(a) { return g.globalAlpha * a; }
function text(s, x, y, size, color, font = DISP, align = 'center', alpha = 1, track = 0, glow = 0) {
  if (alpha <= 0) return; g.save(); g.globalAlpha = A(alpha); g.fillStyle = color; g.font = `${size}px ${font}`; g.textAlign = align; g.textBaseline = 'middle';
  if ('letterSpacing' in g) g.letterSpacing = track + 'px'; if (glow) { g.shadowColor = color; g.shadowBlur = glow; } g.fillText(s, x, y); g.restore();
}
function kinetic(s, x, y, size, color, t0, stagger, t, opts = {}) {      // letters rise, overshoot and settle
  const { font = DISP, track = 8, glow = 0, rise = 70 } = opts; g.save(); g.font = `${size}px ${font}`; if ('letterSpacing' in g) g.letterSpacing = track + 'px';
  const widths = [...s].map((ch) => g.measureText(ch).width + track), total = widths.reduce((a, b) => a + b, 0); let cx = x - total / 2;
  [...s].forEach((ch, i) => { const p = pr(t, t0 + i * stagger, t0 + i * stagger + .55), e = back(p); if (p > 0) { g.save(); g.globalAlpha = A(clamp(p * 3)); g.fillStyle = color; g.textAlign = 'left'; g.textBaseline = 'middle'; if (glow) { g.shadowColor = color; g.shadowBlur = glow; } g.fillText(ch, cx, y + (1 - e) * rise); g.restore(); } cx += widths[i]; });
  g.restore();
}
function line(x1, y1, x2, y2, color, w = 2, alpha = 1, glow = 0) { if (alpha <= 0) return; g.save(); g.globalAlpha = A(alpha); g.strokeStyle = color; g.lineWidth = w; g.lineCap = 'round'; if (glow) { g.shadowColor = color; g.shadowBlur = glow; } g.beginPath(); g.moveTo(x1, y1); g.lineTo(x2, y2); g.stroke(); g.restore(); }
function comet(x, y, len, color, w = 3, alpha = 1) { const gd = g.createLinearGradient(x - len, y, x, y); gd.addColorStop(0, 'rgba(0,0,0,0)'); gd.addColorStop(1, color); g.save(); g.globalAlpha = A(alpha); g.strokeStyle = gd; g.lineWidth = w; g.lineCap = 'round'; g.shadowColor = color; g.shadowBlur = 18; g.beginPath(); g.moveTo(x - len, y); g.lineTo(x, y); g.stroke(); g.fillStyle = '#fff'; g.beginPath(); g.arc(x, y, w * .9, 0, 7); g.fill(); g.restore(); }
function ring(x, y, p, color, maxR = 160, w = 3) { if (p <= 0 || p >= 1) return; g.save(); g.globalAlpha = A((1 - p) * .9); g.strokeStyle = color; g.lineWidth = w * (1 - p) + .5; g.shadowColor = color; g.shadowBlur = 20; g.beginPath(); g.arc(x, y, maxR * EDEC(p), 0, 7); g.stroke(); g.restore(); }
function burst(x, y, p, seed, color, n = 36, dir = -1) { if (p <= 0 || p >= 1) return; for (let i = 0; i < n; i++) { const a = (rnd(seed + i) * 2 - 1) * 1.4, v = 120 + rnd(seed + i + 50) * 380; const px = x + dir * Math.cos(a) * v * EDEC(p), py = y + Math.sin(a) * v * EDEC(p) + 220 * p * p; g.save(); g.globalAlpha = A((1 - p) * .95); g.fillStyle = color; g.shadowColor = color; g.shadowBlur = 8; g.fillRect(px, py, 3.2, 3.2); g.restore(); } }
function wallDraw(alpha, rise, t0) {
  if (rise <= 0 || alpha <= 0) return; const h = 420 * rise, y0 = LY + 210 - h; g.save(); g.globalAlpha = A(alpha);
  const gd = g.createLinearGradient(0, y0, 0, y0 + h); gd.addColorStop(0, '#FFFFFF'); gd.addColorStop(1, '#B9CFC4'); g.fillStyle = gd; g.shadowColor = WALL; g.shadowBlur = 26 * alpha; g.fillRect(WX - 5, y0, 10, h);
  if (t0 !== undefined) { const gp = pr(t0, 0, 1); const gy = y0 + h * (1 - EMPH(gp)); g.globalAlpha = A(alpha * (1 - gp) * 1.2); g.fillStyle = '#fff'; g.shadowBlur = 40; g.fillRect(WX - 9, gy - 24, 18, 48); }
  g.restore();
}
function seal(x, y, label, p, t) {
  if (p <= 0) return; const e = EACC(1 - p); const s = 1 + 1.4 * (1 - EMPH(p)); g.save(); g.translate(x, y); g.rotate((-14 * (1 - EMPH(p))) * Math.PI / 180); g.scale(s, s); g.globalAlpha = A(clamp(p * 5));
  g.strokeStyle = BAD; g.shadowColor = BAD; g.shadowBlur = 16; g.lineWidth = 3.5; g.beginPath(); g.arc(0, 0, 40, 0, 7); g.stroke(); g.lineWidth = 1.5; g.shadowBlur = 0; g.beginPath(); g.arc(0, 0, 33, 0, 7); g.stroke();
  g.lineWidth = 4.5; g.beginPath(); g.moveTo(-14, -14); g.lineTo(14, 14); g.moveTo(14, -14); g.lineTo(-14, 14); g.stroke(); g.restore();
  text(label, x + 66, y, 28, BAD, MONO, 'left', clamp(p * 2.5) * .95, 4, 10);
}
// ---------- scene wrapper: slides in from the right with blur, leaves to the left ----------
function scene(t, a, b, fn, d = 240) { const pin = EMPH(pr(t, a, a + .75)), pout = EACC(pr(t, b - .5, b)); const al = clamp(pin * 1.4) * (1 - pout * 1.3); if (al <= 0.003) return;
  g.save(); g.translate((1 - pin) * d - pout * d, 0); g.globalAlpha = clamp(al); fn(); g.restore(); }
function shakeAt(t) { let sx = 0, sy = 0; for (const [ti, amp] of IMPACTS) { const d = t - ti; if (d > 0 && d < .6) { const k = Math.exp(-d * 11) * amp; sx += Math.sin(d * 95) * k; sy += Math.cos(d * 83) * k * .7; } } return [sx, sy]; }

const logo = [new Path2D('M16 50 V30 Q16 10 32 10 Q48 10 48 30 V50 Z M22 24 H42 a5 5 0 0 1 0 10 H22 a5 5 0 0 1 0 -10 Z'), new Path2D('M4 52 H14 V46 H24 V52 H40 V46 H50 V52 H60 V62 H4 Z')];
function drawLogo(x, y, size, alpha) { if (alpha <= 0) return; g.save(); g.globalAlpha = A(alpha); g.translate(x - size / 2, y - size / 2); g.scale(size / 64, size / 64); g.fillStyle = WALL; g.shadowColor = WALL; g.shadowBlur = 24;
  g.fill(logo[0], 'evenodd'); g.fill(logo[1]); g.shadowBlur = 0; g.fillStyle = AMB; g.beginPath(); g.arc(36, 29, 3.6, 0, 7); g.fill(); g.restore(); }

function paint(t) {
  const T = TL.duration;
  const c = { a0: N(.26), anywhere: N(2.4), built: N(5.3), wallw: N(6.38), pay: N(7.82), glyph: N(9.0), look: N(11.02), addr: N(14.56), par: N(17.04), moves: N(21.52), nev: N(25.1), caps: N(29.08), perp: N(30.14), perd: N(31.92), anyt: N(36.16), owner: N(38.98),
    ask: N(42.28), answers: N(44.96), we: N(46.8), inj: N(52.14), over: N(52.92), wrong: N(55.2), exp: N(57.36), rep: N(59.52), reasons: N(63.82), rl: N(69.18), one: N(71.7), code: N(72.3),
    sixty: N(74.58), twelve: N(76.02), proof: N(79.82), nowal: N(80.64), sig: N(85.84), notwho: N(88.48), agent: N(90.92), contract: N(92.62), decides: N(93.98) };
  // ---- background: soft light, parallax grid, drifting dust ----
  g.fillStyle = BG; g.fillRect(0, 0, W, H);
  { const gx = 960 + Math.sin(t * .15) * 120, rg = g.createRadialGradient(gx, 480, 0, gx, 480, 900); rg.addColorStop(0, 'rgba(60,110,90,.16)'); rg.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = rg; g.fillRect(0, 0, W, H); }
  { const off = (t * 14) % 96; g.save(); g.globalAlpha = .07; g.strokeStyle = WALL; g.lineWidth = 1; g.beginPath(); for (let x = -96 + off; x < W; x += 96) { g.moveTo(x, 0); g.lineTo(x, H); } for (let y = 0; y < H; y += 96) { g.moveTo(0, y); g.lineTo(W, y); } g.stroke(); g.restore(); }
  for (let i = 0; i < 46; i++) { const x = (rnd(i) * W + t * (6 + rnd(i + 9) * 16)) % W, y = (rnd(i + 3) * H - t * (3 + rnd(i + 5) * 8) + H * 4) % H; g.save(); g.globalAlpha = .12 + rnd(i + 7) * .22; g.fillStyle = WALL; g.fillRect(x, y, 2, 2); g.restore(); }
  // ---- persistent wall (alpha keyframes) ----
  const KF = [[0, 1], [c.pay - .3, 1], [c.pay + .2, .12], [c.addr + .4, .12], [c.par, .25], [c.caps - .3, .25], [c.caps, 1], [c.ask - .3, 1], [c.ask, .18], [c.we - .5, .18], [c.we, 1], [c.rl - .4, 1], [c.rl, .2], [c.sixty - .5, .2], [c.sixty, .1], [c.agent - .3, .1], [c.agent + .3, 0], [T, 0]];
  let wa = 0; for (let i = 1; i < KF.length; i++) if (t <= KF[i][0]) { const [t0, v0] = KF[i - 1], [t1, v1] = KF[i]; wa = v0 + (v1 - v0) * clamp((t - t0) / Math.max(1e-6, t1 - t0)); break; }
  // ---- 1: hairline, wall, title ----
  if (t < c.pay + .4) { const hp = EDEC(pr(t, c.a0, c.anywhere)), hx = WX * hp, fade = 1 - pr(t, c.pay - .4, c.pay + .2);
    line(0, LY, hx, LY, WALL, 1.8, .85 * fade); if (hp > 0 && hp < 1) comet(hx, LY, 220, WALL, 3, fade);
    for (let i = 0; i < 14; i++) { const p = pr(t, c.a0 + i * .08, c.anywhere + .3); if (p > 0 && p < 1) { g.save(); g.globalAlpha = A((1 - p) * .6 * fade); g.fillStyle = WALL; g.fillRect(hx - 30 - i * 26, LY + (rnd(i) - .5) * 30 * p, 2, 2); g.restore(); } }
    if (t > c.pay - .6) { }
    ring(WX, LY, pr(t, c.built + .1, c.built + .9), WALL, 220, 3); }
  wallDraw(wa, EMPH(pr(t, c.built, c.built + .7)), t - (c.built + .15));
  if (t < c.pay + .3) { const f = 1 - pr(t, c.pay - .35, c.pay + .15); g.save(); g.globalAlpha = f; kinetic('PARAPET', 960, 350, 104, WALL, c.wallw - .55, .06, t, { track: 26, glow: 28, rise: 90 });
    text('CONFIRMATION OF PAYEE FOR AI AGENTS', 960, 440, 24, MUTE, MONO, 'center', pr(t, c.wallw + .35, c.wallw + .9), 7); g.restore(); }
  // ---- 2: one wrong character ----
  scene(t, c.pay - .15, c.addr + .35, () => {
    const push = EMPH(pr(t, c.pay + .35, c.glyph + .9)) * (1 - EMPH(pr(t, c.addr - 1.1, c.addr))); const s = 1 + 2.9 * push;
    g.save(); g.translate(960, 540); g.scale(s, s); g.translate(-(180 + (348 - 180) * push), 0);
    text('OKAFOR SUPPLIES', 0, -34, 40, WALL, MONO, 'left'); text('OKAFOR SUPPLIE', 0, 34, 40, WALL, MONO, 'left');
    const rp = pr(t, c.look, c.look + .12), fl = t > c.look && t < c.look + .24 ? (Math.floor((t - c.look) * 40) % 2 ? .2 : 1) : 1;
    if (rp > 0) { g.save(); g.shadowColor = BAD; g.shadowBlur = 34; text('5', 336, 34, 40, BAD, MONO, 'left', fl); g.restore(); } else text('5', 336, 34, 40, WALL, MONO, 'left');
    if (rp > 0) { g.save(); g.strokeStyle = BAD; g.lineWidth = 2 / s; g.globalAlpha = A(clamp(rp * 2) * .9); g.strokeRect(326, 8, 44, 52); g.restore(); }
    g.restore(); ring(960, 540, pr(t, c.look, c.look + .7), BAD, 200, 4); }, 200);
  // ---- 3: zip, seam, stopped payment ----
  scene(t, c.par - .45, c.caps - .15, () => {
    const zip = pr(t, c.par, c.par + 3.2), cols = 15, k = Math.floor(zip * cols), x0 = 440;
    for (let i = 0; i < cols; i++) { const x = x0 + i * 40, bad = i === cols - 1, on = i < k, pp = clamp(zip * cols - i);
      text('OKAFOR SUPPLIES'[i], x, 440, 46, WALL, MONO, 'center', .9); text(bad ? '5' : 'OKAFOR SUPPLIES'[i], x, 520 + (1 - EDEC(pp)) * 60, 46, bad && on ? BAD : WALL, MONO, 'center', on || i === k ? .95 : .2);
      if (on) { const sp = back(clamp((zip * cols - i) * 1.4)); g.save(); g.translate(x, 595); g.scale(sp, sp); text(bad ? '×' : '✓', 0, 0, 34, bad ? BAD : OK, MONO, 'center', 1, 0, 14); g.restore(); } }
    if (zip > 0 && zip < 1) { const sx = x0 + zip * cols * 40; const gd = g.createLinearGradient(sx - 60, 0, sx, 0); gd.addColorStop(0, 'rgba(127,227,176,0)'); gd.addColorStop(1, 'rgba(127,227,176,.35)'); g.fillStyle = gd; g.fillRect(sx - 60, 400, 60, 230); line(sx, 400, sx, 630, OK, 2, .9, 16); }
    const sm = EDEC(pr(t, c.par + 3.1, c.par + 3.6)) * 150; line(x0 + 14 * 40, 640, x0 + 14 * 40, 640 + sm, BAD, 4, 1, 18);
    const pp = pr(t, c.moves - 1.1, c.moves), px = 100 + EDEC(pp) * (x0 + 14 * 40 - 100 - 16), bk = pr(t, c.moves + .12, c.moves + .6);
    if (pp > 0 && bk < 1) comet(px - bk * 40, 800, 320 * (1 - bk * .6), WALL, 4, 1 - bk);
    burst(x0 + 14 * 40, 800, pr(t, c.moves, c.moves + .9), 5, BAD, 40, -1); ring(x0 + 14 * 40, 800, pr(t, c.moves, c.moves + .8), BAD, 180, 4);
    kinetic('NEVER MOVES', 700, 920, 46, BAD, c.nev, .035, t, { track: 8, glow: 18, rise: 40 }); }, 260);
  // ---- 4: the caps ----
  scene(t, c.caps - .5, c.ask - .15, () => {
    const x0 = 300, x1 = WX - 20, cy = LY, h = 40, ringX = x0 + (x1 - x0) * .56, dayX = x0 + (x1 - x0) * .78, ownX = x0 + (x1 - x0) * .93;
    g.save(); g.strokeStyle = DIM; g.lineWidth = 2.5; g.beginPath(); g.roundRect(x0, cy - h, x1 - x0, 2 * h, h); g.stroke(); g.restore();
    const rp = elastic(pr(t, c.perp, c.perp + .8)), fillTo = Math.min(ringX - x0 - 14, (ringX - x0) * EDEC(pr(t, c.caps, c.perp + .35)));
    if (fillTo > 4) { const gd = g.createLinearGradient(x0, 0, x0 + fillTo, 0); gd.addColorStop(0, 'rgba(232,245,238,.15)'); gd.addColorStop(1, 'rgba(232,245,238,.8)'); g.save(); g.fillStyle = gd; g.shadowColor = WALL; g.shadowBlur = 20; g.beginPath(); g.roundRect(x0 + 5, cy - h + 5, fillTo, 2 * h - 10, h - 5); g.fill(); g.restore(); }
    const rh = h + 20 - (h + 20 - 7) * rp; line(ringX, cy - h - 40, ringX, cy - rh, WALL, 5, 1, 12); line(ringX, cy + rh, ringX, cy + h + 40, WALL, 5, 1, 12); ring(ringX, cy, pr(t, c.perp + .2, c.perp + .9), WALL, 120, 3);
    text('PER PAYMENT', ringX, cy - 125, 26, MUTE, MONO, 'center', EDEC(pr(t, c.perp, c.perp + .45)), 3);
    const dp = EDEC(pr(t, c.perd, c.perd + .45)); line(dayX, cy - h - 40, dayX, cy + h + 40, OK, 3, dp, 14); text('PER DAY', dayX + 30, cy + 125, 26, MUTE, MONO, 'center', dp, 3);
    const op = EDEC(pr(t, c.anyt, c.anyt + .45)); line(ownX, cy - h - 60, ownX, cy + h + 60, BAD, 3, op, 14); text('OWNER APPROVAL', ownX - 60, cy - 195, 26, MUTE, MONO, 'center', op, 3);
    const ov = EDEC(pr(t, c.anyt + .3, c.owner)); if (ov > 0) { g.save(); g.globalAlpha = A(1 - pr(t, c.owner + .4, c.owner + .95)); g.fillStyle = BAD; g.shadowColor = BAD; g.shadowBlur = 20; g.fillRect(dayX + 8, cy - 5, (ownX - dayX - 18) * ov, 10); g.restore();
      kinetic('WAITS FOR THE OWNER', 760, 840, 46, WALL, c.anyt + 1.0, .03, t, { track: 6, glow: 14, rise: 40 }); } }, 260);
  // ---- 5: the agent asks, the contract answers ----
  scene(t, c.ask - .55, c.we - .2, () => {
    const bp = back(pr(t, c.ask - .1, c.ask + .5)) * (1 - .5 * EDEC(pr(t, c.answers, c.answers + .35)));
    g.save(); g.translate(520, 470); g.scale(Math.max(.001, bp), Math.max(.001, bp)); g.fillStyle = 'rgba(232,245,238,.10)'; g.strokeStyle = WALL; g.lineWidth = 2.5; g.shadowColor = WALL; g.shadowBlur = 24; g.beginPath(); g.roundRect(-180, -85, 360, 170, 46); g.fill(); g.stroke(); g.shadowBlur = 0;
    text('PAY', 0, 0, 62, WALL, DISP, 'center', 1, 8); g.restore();
    const sp = pr(t, c.answers, c.answers + .22), e = 1 + 1.3 * (1 - EDEC(sp)); if (sp > 0) { g.save(); g.translate(1500, 540); g.rotate(2.5 * Math.PI / 180); g.scale(e, e); g.globalAlpha = A(clamp(sp * 3)); g.strokeStyle = BAD; g.shadowColor = BAD; g.shadowBlur = 24; g.lineWidth = 6; g.strokeRect(-190, -54, 380, 108); text('REFUSED', 0, 0, 50, BAD, DISP, 'center', 1, 8, 18); g.restore(); ring(1500, 540, pr(t, c.answers + .2, c.answers + .9), BAD, 260, 5); }
    line(960, 300, 960, 780, DIM, 2, .9); }, 300);
  // ---- 6: five attacks ----
  scene(t, c.we - .45, c.rl - .3, () => {
    wallDraw(1, 1);
    const atk = [['INJECTION', c.inj, -180], ['OVER CAP', c.over, -90], ['PAYEE MISMATCH', c.wrong, 0], ['EXPIRED KEY', c.exp, 90], ['REPLAY', c.rep, 180]]; let n = 0, last = -9;
    atk.forEach(([lab, th, dy], i) => { const y = LY + dy, p = pr(t, th - .7, th); if (p > 0 && t < th + .06) comet(WX - 10 - (1 - EDEC(p)) * 1000, y, 380, BAD, 4, 1);
      burst(WX - 10, y, pr(t, th, th + .9), i * 31, BAD, 34, -1); ring(WX, y, pr(t, th, th + .7), BAD, 150, 4); seal(WX + 90, y, lab, pr(t, th, th + .35), t); if (t >= th) { n++; last = th; } });
    const pop = 1 + .25 * Math.max(0, 1 - (t - last) * 5) * (t >= last ? 1 : 0); g.save(); g.translate(420, 170); g.scale(pop, pop); text(String(n) + ' / 5', 0, 0, 100, WALL, DISP, 'center', pr(t, c.we, c.we + .5), 4, 20); g.restore();
    text('REFUSED', 420, 262, 28, BAD, MONO, 'center', n > 0 ? .9 : 0, 10, 8);
    kinetic('THE REASON IS RECORDED ON CHAIN', 960, 900, 34, MUTE, c.reasons - .1, .018, t, { font: MONO, track: 5, rise: 20 }); }, 220);
  // ---- 7: one-time code ----
  scene(t, c.rl - .3, c.sixty - .3, () => {
    kinetic('RULE CHANGES AND WITHDRAWALS', 960, 380, 38, WALL, c.rl - .1, .02, t, { track: 7, glow: 10, rise: 40 });
    const gone = EDEC(pr(t, c.one, c.one + .5)), ret = EDEC(pr(t, c.code - .35, c.code + .05)), refused = pr(t, c.code + .02, c.code + .4);
    for (let i = 0; i < 6; i++) { let x = 960 + (i - 2.5) * 62, y = 560, col = WALL, al = 1, r = 13; if (i === 5) { const out = gone * (1 - ret); x += 560 * out; y -= Math.sin(out * Math.PI) * 120; if (refused > 0) { col = MUTE; al = .6; } }
      const sp = back(pr(t, c.rl + .1 + i * .08, c.rl + .6 + i * .08)); g.save(); g.globalAlpha = A(al * clamp(sp * 2)); g.fillStyle = col; g.shadowColor = col; g.shadowBlur = i === 5 && refused <= 0 ? 24 : 8; g.beginPath(); g.arc(x, y, r * sp, 0, 7); g.fill(); g.restore(); }
    text('ONE-TIME CODE', 960, 660, 26, MUTE, MONO, 'center', EDEC(pr(t, c.one - .2, c.one + .3)), 8);
    seal(1270, 560, 'CODE REUSED', refused); ring(1270, 560, pr(t, c.code + .05, c.code + .75), BAD, 160, 4); }, 220);
  // ---- 8: numbers and the proof page ----
  scene(t, c.sixty - .5, c.sig - .3, () => {
    const k = Math.floor(60 * EDEC(pr(t, c.sixty, c.sixty + 1.3)));
    for (let i = 0; i < 60; i++) { const x = 360 + i * 20.5, on = i < k, lit = on && pr(t, c.sixty + i * .02, c.sixty + i * .02 + .3); const hh = on ? 34 + rnd(i) * 24 : 14; line(x, 850, x, 850 - hh * (on ? EDEC(clamp((t - c.sixty - i * .02) * 4)) : 1), on ? OK : DIM, 3.5, on ? .95 : .7, on ? 8 : 0); }
    g.save(); g.translate(520, 330); const pp = 1 + .08 * Math.max(0, 1 - (t - c.sixty) * 3); g.scale(pp, pp); text(String(Math.max(0, k)), 0, 0, 200, WALL, DISP, 'center', pr(t, c.sixty, c.sixty + .3), 0, 10); g.restore();
    text('LIVE TRANSACTIONS', 520, 462, 28, MUTE, MONO, 'center', pr(t, c.sixty, c.sixty + .4), 7);
    const tp = pr(t, c.twelve, c.twelve + .45), tpe = back(tp); g.save(); g.translate(1360, 330); g.scale(.6 + .4 * tpe, .6 + .4 * tpe); text('12 OF 12', 0, 0, 132, OK, DISP, 'center', tp, 0, 12); g.restore(); text('LIVE CHECKS PASSED', 1360, 462, 28, MUTE, MONO, 'center', tp, 7);
    const pg = EMPH(pr(t, c.proof, c.proof + .7)); if (pg > 0) { g.save(); g.translate(960, 640 + (1 - pg) * 120); g.globalAlpha = A(pg); g.fillStyle = '#10161A'; g.strokeStyle = '#2B3A43'; g.lineWidth = 2; g.shadowColor = '#000'; g.shadowBlur = 40; g.beginPath(); g.roundRect(-330, -140, 660, 280, 16); g.fill(); g.stroke(); g.shadowBlur = 0;
      ['#FF5C5C', '#E7A33E', '#7FE3B0'].forEach((cc, i) => { g.fillStyle = cc; g.beginPath(); g.arc(-300 + i * 22, -112, 6, 0, 7); g.fill(); }); g.fillStyle = '#1A232A'; g.beginPath(); g.roundRect(-190, -126, 400, 28, 14); g.fill();
      text('parapet-payee-check.netlify.app/proof', -170, -112, 17, MUTE, MONO, 'left', 1, 1);
      for (let r = 0; r < 4; r++) { const ry = -60 + r * 46, rp = pr(t, c.proof + .3 + r * .12, c.proof + .7 + r * .12); g.globalAlpha = A(rp); g.fillStyle = r === 1 ? BAD : OK; g.beginPath(); g.arc(-290, ry, 7, 0, 7); g.fill(); g.fillStyle = '#26333B'; g.beginPath(); g.roundRect(-262, ry - 8, 330 - r * 36, 16, 8); g.fill(); g.fillStyle = '#1D2A31'; g.beginPath(); g.roundRect(120, ry - 8, 170, 16, 8); g.fill(); }
      g.restore(); text('NO WALLET NEEDED', 960, 850, 30, WALL, DISP, 'center', pr(t, c.nowal, c.nowal + .45), 6, 12); }
    text('TESTNET', 960, 940, 16, MUTE, MONO, 'center', .45, 9); }, 200);
  // ---- 9: a signature proves who signed, not who got paid ----
  scene(t, c.sig - .45, c.agent + .2, () => {
    const dx = 520, dy = 520; g.save(); g.translate(dx, dy); const mv = EMPH(pr(t, c.notwho - .7, c.notwho + .5)); g.translate(mv * 560, 0);
    g.fillStyle = '#10161A'; g.strokeStyle = WALL; g.lineWidth = 2; g.shadowColor = WALL; g.shadowBlur = 16; g.beginPath(); g.roundRect(-130, -105, 260, 210, 12); g.fill(); g.stroke(); g.shadowBlur = 0;
    for (let i = 0; i < 4; i++) { g.fillStyle = '#26333B'; g.fillRect(-100, -72 + i * 20, 200 - (i % 2) * 50, 7); }
    const sp = pr(t, c.sig, c.sig + 1.0); g.beginPath(); g.strokeStyle = OK; g.lineWidth = 4; g.lineCap = 'round'; g.shadowColor = OK; g.shadowBlur = 14;
    for (let i = 0; i <= 56 * sp; i++) { const x = -90 + i * 3.2, y = 48 + Math.sin(i * .55) * 17 * Math.sin(i * .075 + .4); i ? g.lineTo(x, y) : g.moveTo(x, y); } g.stroke(); g.restore();
    text('WHO SIGNED', dx, dy - 160, 24, MUTE, MONO, 'center', pr(t, c.sig, c.sig + .5), 7);
    const q = pr(t, c.notwho, c.notwho + .5), pulse = 1 + .12 * Math.sin(t * 7); g.save(); g.translate(1400, dy); g.scale(pulse, pulse); g.fillStyle = BAD; g.shadowColor = BAD; g.shadowBlur = 30; g.globalAlpha = A(q); g.beginPath(); g.arc(0, 0, 30, 0, 7); g.fill(); g.restore();
    text('WHO GOT PAID?', 1400, dy - 160, 24, BAD, MONO, 'center', q, 7); if (q > 0) { g.save(); g.setLineDash([10, 12]); line(dx + 140 + mv * 560, dy, 1360, dy, MUTE, 2, .5 * q); g.restore(); } }, 220);
  // ---- 10: end card ----
  { const lp = pr(t, c.agent - .4, c.agent + .4); if (lp > 0) { drawLogo(960, 250, 150, EDEC(pr(t, c.agent - .2, c.agent + .6))); line(560, LY + 170, 560 + 800 * EDEC(lp), LY + 170, WALL, 1.8, .8, 10);
      kinetic('THE AGENT CAN ASK.', 960, LY - 30, 76, WALL, c.agent, .028, t, { track: 6, glow: 18 }); kinetic('THE CONTRACT DECIDES.', 960, LY + 76, 76, OK, c.contract, .028, t, { track: 6, glow: 26 });
      text('parapet-payee-check.netlify.app', 960, 860, 28, MUTE, MONO, 'center', EDEC(pr(t, c.decides + .15, c.decides + 1.0)), 3);
      text('TESTNET ONLY', 960, 930, 16, MUTE, MONO, 'center', .45 * EDEC(pr(t, c.decides + .15, c.decides + 1.0)), 9); } }
  IMPACTS = [[c.moves, 7], [c.answers + .15, 9], [c.inj, 8], [c.over, 8], [c.wrong, 8], [c.exp, 8], [c.rep, 9], [c.code + .08, 6], [c.built + .15, 6]];
}
function draw(t) {
  const SUB = 4, SHUT = 0.55, T = TL.duration; ag.globalCompositeOperation = 'source-over'; ag.globalAlpha = 1;
  paint(0); // prime IMPACTS
  for (let k = 0; k < SUB; k++) { const tt = t - (SHUT / 30) * (1 - k / (SUB - 1)); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.shadowBlur = 0;
    const [sx, sy] = shakeAt(tt), z = 1 + .045 * (tt / T) + .004 * Math.sin(tt * .7); g.save(); g.translate(W / 2 + sx, H / 2 + sy); g.scale(z, z); g.translate(-W / 2, -H / 2); paint(tt); g.restore();
    ag.globalAlpha = 1 / (k + 1); ag.drawImage(sc, 0, 0); }
  out.globalCompositeOperation = 'source-over'; out.globalAlpha = 1; out.drawImage(acc, 0, 0);
  out.save(); out.globalCompositeOperation = 'lighter'; out.globalAlpha = .26; out.filter = 'blur(12px) brightness(1.2) contrast(1.2)'; out.drawImage(acc, 0, 0); out.restore();
  out.save(); out.globalCompositeOperation = 'soft-light'; out.globalAlpha = .12; const ox = Math.floor(Math.random() * 256), oy = Math.floor(Math.random() * 256); for (let y = -oy; y < H; y += 256) for (let x = -ox; x < W; x += 256) out.drawImage(gr, x, y); out.restore();
  const vg = out.createRadialGradient(W / 2, H / 2, H * .42, W / 2, H / 2, H * .95); vg.addColorStop(0, 'rgba(0,0,0,0)'); vg.addColorStop(1, 'rgba(0,0,0,.6)'); out.fillStyle = vg; out.fillRect(0, 0, W, H);
  drawCaps(t);
  const fo = pr(t, T - .4, T), fi = 1 - pr(t, 0, .35); if (fo > 0 || fi > 0) { out.fillStyle = '#000'; out.globalAlpha = Math.max(fo, fi); out.fillRect(0, 0, W, H); out.globalAlpha = 1; }
}

const CAPS = [["An agent can send your money anywhere."], ["At the edge, we built a wall."], ["Payments fail on one character.", "A lookalike letter.", "An extra digit in the address."], ["Parapet checks the registered name against the address before anything moves."], ["One character off, and it never moves."], ["Then it caps the amount.", "Per payment.", "Per day."], ["Anything above the line waits for the owner."], ["The agent can only ask.", "The contract is what answers."], ["We attacked our own vault five times."], ["Prompt injection.", "Overspend.", "Wrong address.", "Expired key.", "Replay.", "Five refused, reasons on chain."], ["Rule changes and withdrawals need a one-time code."], ["Sixty live transactions.", "Twelve of twelve checks.", "A proof page, no wallet needed."], ["A signature proves who signed, not who got paid.", "The agent can ask.", "The contract decides."]];
const CLIPLEN = [[.15, 2.75], [3.65, 6.7], [7.7, 15.5], [16.95, 21.8], [22.85, 26.2], [28.25, 33.65], [36.05, 39.2], [39.95, 46.15], [46.7, 51.1], [52.0, 67.35], [69.05, 72.95], [74.45, 82.85], [85.55, 94.95]];
function drawCaps(t) {
  for (let i = 0; i < CAPS.length; i++) { const cl = TL.clips[i], dur = CLIPLEN[i][1] - CLIPLEN[i][0], a = cl.new_start, b = a + dur; if (t < a - .05 || t > b + .25) continue;
    const parts = CAPS[i], tot = parts.reduce((x, p) => x + p.length, 0); let acc0 = a, line = null, lt0 = a, lt1 = b;
    // parts get time in proportion to length, but the first starts a little after the voice and the last holds a little after it
    for (const p of parts) { const d = dur * p.length / tot; if (t >= acc0 - .05 && t < acc0 + d) { line = p; lt0 = acc0; lt1 = acc0 + d; break; } acc0 += d; }
    if (!line) line = parts[parts.length - 1], lt0 = b - dur * line.length / tot, lt1 = b;
    const fade = Math.min(pr(t, lt0 - .05, lt0 + .12), 1 - pr(t, b + .05, b + .25) * (line === parts[parts.length - 1] ? 1 : 0));
    const words = line.split(' '), prog = pr(t, lt0, lt1 - .1), cnt = line.length; let sofar = 0;
    out.save(); out.font = '500 44px "Geist", sans-serif'; out.textBaseline = 'alphabetic'; const sp = out.measureText(' ').width, ws = words.map((w) => out.measureText(w).width), total = ws.reduce((x, y) => x + y, 0) + sp * (words.length - 1);
    let x = 960 - total / 2; const y = 1008; out.globalAlpha = Math.max(0, fade); out.shadowColor = 'rgba(0,0,0,.85)'; out.shadowBlur = 14; out.shadowOffsetY = 2;
    words.forEach((w, k) => { const mid = (sofar + w.length / 2) / cnt; const on = prog >= (sofar) / cnt - .02; out.fillStyle = on ? '#F2FBF6' : 'rgba(242,251,246,.42)'; if (on && prog < (sofar + w.length) / cnt + .08) out.fillStyle = OK; out.fillText(w, x, y); x += ws[k] + sp; sofar += w.length + 1; });
    out.restore(); return; }
}
window.__ready = (async () => {
  TL = await (await fetch('timeline.json')).json();
  const f = (n, u, w) => new FontFace(n, `url(${u})`, w ? { weight: w } : {}).load();
  const fonts = await Promise.all([f('Unbounded', '../../web/fonts/display-latin.woff2', '200 900'), f('Instrument Serif', '../../web/fonts/serif-latin.woff2'), f('Geist Mono', '../../web/fonts/mono.woff2', '100 900'), f('Geist', '../../web/fonts/sans.woff2', '100 900')]);
  fonts.forEach((x) => document.fonts.add(x)); window.draw = draw; return TL.duration;
})();
