/* lib/motion/inklayers.js — Xuan-paper 3-layer ink-wash strokes (wet bleed + edge pooling, dry feibai, mineral colour) (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: fx.ink-layers
 *   Index: references/motion-library.md; distinct from R5 `trans.brush` (screen-wide dry-brush wipe transition).
 *
 * API (defaults shown):
 *   T3.fx.inkLayers.TONE -> frozen `{ jiao: 0.96, nong: 0.82, zhong: 0.60, dan: 0.34, qing: 0.16 }` (焦浓重淡清).
 *   T3.fx.inkLayers.createRig(w = 1920, h = 1080, refCtx = null)
 *       Allocates `{ w, h, wet, dry, col, wetCtx, dryCtx, colCtx, clear() }` three-canvas Xuan-paper stroke rig.
 *   T3.fx.inkLayers.stroke(pts, { w = 10, tone = 0.82, dry = 0.28, wet = 0.65, prof = 'brush', rough = 0.12,
 *                                 nb = null, seed = 1, gapLen = null, fade = null, color = null, side = 0,
 *                                 darkDir = null, solid = false, brWet = false } = {})
 *       Precompiles a Catmull-Rom arc-length-resampled brush stroke (`styles/ink-wash/demo/ink.js` `mk`).
 *       Feibai bristle breaks are indexed by `u * gapLen` (`gapLen` fixed per stroke, default `stroke.len`) so dry gaps
 *       stay anchored on the paper and never crawl as `progress` advances across frames.
 *   T3.fx.inkLayers.drawStroke(rig, stroke, progress = 1, alpha = 1)
 *       Draws `stroke` up to `progress` (`0..1`) into `{ wet, dry, col }` canvases.
 *   T3.fx.inkLayers.drawSeq(rig, strokes, progress = 1, alpha = 1, overlap = 0.15)
 *       Draws an ordered stroke list sequentially by arc length.
 *   T3.fx.inkLayers.blot(rigOrCtx, x, y, r, { tone = 0.60, rot = 0, squash = 0.82, wet = true, color = null, seed = 1 } = {})
 *       Draws a moss/spatter ink dot (`点苔`) onto `wet`/`col` or a 2D context.
 *   T3.fx.inkLayers.composite(ctx, rig, { bleed = 5.2, rim = 0.82, paper = '#f3ece0', paperOffset = [0, 0],
 *                                         paperScale = 1, vig = 0.12, warm = 0.35, x = 0, y = 0, w, h, force2D = false } = {})
 *       Xuan-paper compositor (`styles/ink-wash/demo/comp.js`): soaks `wet` with ~5 px noise-warped 12-tap Poisson blur,
 *       pools dark ink at wet rims (`max(0, smallBlur - largeBlur)`), adds paper grain & cloud fibres, jitters and bites
 *       `dry` edges by paper tooth, and unevenly soaks mineral/cinnabar `col` into the Xuan sheet.
 *
 * Units: coordinates/w/bleed/gapLen in px, progress/alpha/tone/dry/wet/rim in 0..1, rot in radians.
 * Load order: engine.js, ez.js, moves.js, then this module.
 * Cost per frame at 1920 x 1080: composite ~4.6 ms (WebGL) / ~29 ms (CPU); drawStroke ~0.35 ms.
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_inklayers.mjs, assets/examples/tools/test_r6_b3_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/inklayers.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ;
  if (!T3 || !EZ) {
    throw err('engine.js and ez.js are required; load them before inklayers.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('inklayers')) {
    throw err('module "inklayers" is already registered; load lib/motion/inklayers.js only once');
  }
  const prevFx = T3.fx || {};
  if ('inkLayers' in prevFx) {
    throw err('T3.fx.inkLayers already exists; remove conflicting definition before loading inklayers.js');
  }

  const TAU = Math.PI * 2;
  const rs = () => (window.T3 && T3.RS) || 1;
  const setBase = (c) => (window.T3 && T3.baseTransform ? T3.baseTransform(c) : c.setTransform(rs(), 0, 0, rs(), 0, 0));
  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  const TONE = Object.freeze({
    jiao: 0.96,
    nong: 0.82,
    zhong: 0.60,
    dan: 0.34,
    qing: 0.16,
  });

  const PROF = {
    brush: (s) => Math.min(1, 0.45 + (s / 0.10) * 0.55) * Math.pow(Math.max(0, 1 - s * 0.90), 0.45),
    even: (s) => Math.min(1, 0.55 + (s / 0.05) * 0.45) * Math.min(1, 0.5 + ((1 - s) / 0.06) * 0.5),
    tip: (s) => Math.pow(Math.sin(Math.PI * clamp(s * 0.96 + 0.02)), 0.6),
    lens: (s) => Math.pow(Math.sin(Math.PI * clamp(s)), 0.75),
    nail: (s) => Math.pow(Math.max(0, 1 - s), 0.7) * Math.min(1, 0.7 + s * 6),
    na: (s) => (0.25 + 0.75 * Math.pow(clamp(s / 0.82), 1.4)) * (s > 0.82 ? Math.pow(Math.max(0, 1 - (s - 0.82) / 0.18), 0.6) : 1),
    press: (s) => Math.min(1, 0.3 + (s / 0.15) * 0.7) * Math.min(1, ((1 - s) / 0.12) * 0.8 + 0.2),
  };

  const PD = [
    [-0.326, -0.406], [-0.840, -0.074], [-0.696, 0.457], [-0.203, 0.621],
    [0.962, -0.195], [0.473, -0.480], [0.519, 0.767], [0.185, -0.893],
    [0.507, 0.064], [0.896, 0.412], [-0.322, -0.933], [-0.792, -0.598],
  ];

  function mulberry(seed) {
    let a = (seed | 0) ^ 0x6d2b79f5;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hash1(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  function vnoise1(x) {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    return lerp(hash1(i), hash1(i + 1), u);
  }

  function h21(px, py) {
    let x = px * 123.34, y = py * 456.21;
    x -= Math.floor(x); y -= Math.floor(y);
    const d = x * (x + 45.32) + y * (y + 45.32);
    x += d; y += d;
    const prod = x * y;
    return prod - Math.floor(prod);
  }

  function vn2(px, py) {
    const ix = Math.floor(px), iy = Math.floor(py);
    let fx = px - ix, fy = py - iy;
    fx = fx * fx * (3 - 2 * fx);
    fy = fy * fy * (3 - 2 * fy);
    const a = lerp(h21(ix, iy), h21(ix + 1, iy), fx);
    const b = lerp(h21(ix, iy + 1), h21(ix + 1, iy + 1), fx);
    return lerp(a, b, fy);
  }

  function fbm2(px, py, oct = 3) {
    let acc = 0, wt = 0.5, x = px, y = py;
    for (let i = 0; i < oct; i++) {
      acc += wt * vn2(x, y);
      x = x * 2.03 + 17.1;
      y = y * 2.03 + 17.1;
      wt *= 0.5;
    }
    return acc;
  }

  function parseRgb255(col, api) {
    if (Array.isArray(col) && col.length >= 3) {
      const mx = Math.max(+col[0], +col[1], +col[2]);
      const sc = mx <= 1.001 && mx > 0 ? 255 : 1;
      return [Math.round(+col[0] * sc), Math.round(+col[1] * sc), Math.round(+col[2] * sc)];
    }
    const s = String(col || '').trim();
    const m6 = /^#([0-9a-f]{6})$/i.exec(s);
    if (m6) {
      const n = parseInt(m6[1], 16);
      return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
    }
    const m3 = /^#([0-9a-f]{3})$/i.exec(s);
    if (m3) {
      const a = m3[1];
      return [parseInt(a[0] + a[0], 16), parseInt(a[1] + a[1], 16), parseInt(a[2] + a[2], 16)];
    }
    throw err(`${api}: colour must be #rgb, #rrggbb, or [r,g,b] (got ${JSON.stringify(col)})`);
  }

  function makeCanvas(w, h, refCtx) {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const c = document.createElement('canvas');
      c.width = Math.max(1, Math.round(w));
      c.height = Math.max(1, Math.round(h));
      return c;
    }
    if (refCtx && refCtx.canvas && refCtx.canvas.ownerDocument && typeof refCtx.canvas.ownerDocument.createElement === 'function') {
      const c = refCtx.canvas.ownerDocument.createElement('canvas');
      c.width = Math.max(1, Math.round(w));
      c.height = Math.max(1, Math.round(h));
      return c;
    }
    return null;
  }

  function createRig(w = 1920, h = 1080, refCtx = null) {
    const R = rs();
    const W = Math.max(1, Math.round(+w));
    const H = Math.max(1, Math.round(+h));
    const pW = R === 1 ? W : Math.max(1, Math.round(W * R));
    const pH = R === 1 ? H : Math.max(1, Math.round(H * R));
    const wet = makeCanvas(pW, pH, refCtx);
    const dry = makeCanvas(pW, pH, refCtx);
    const col = makeCanvas(pW, pH, refCtx);
    if (!wet || !dry || !col) throw err('inkLayers.createRig: unable to allocate 2D canvases (pass refCtx in Node)');
    const wetCtx = wet.getContext('2d');
    const dryCtx = dry.getContext('2d');
    const colCtx = col.getContext('2d');
    if (R !== 1) {
      setBase(wetCtx);
      setBase(dryCtx);
      setBase(colCtx);
    }
    return {
      w: W,
      h: H,
      wet,
      dry,
      col,
      wetCtx,
      dryCtx,
      colCtx,
      clear() {
        for (const x of [wetCtx, dryCtx, colCtx]) {
          x.setTransform(1, 0, 0, 1, 0, 0);
          x.globalCompositeOperation = 'source-over';
          x.globalAlpha = 1;
          x.clearRect(0, 0, pW, pH);
          if (R !== 1) setBase(x);
        }
      },
    };
  }

  function resolveTone(t) {
    if (typeof t === 'string') {
      if (t in TONE) return TONE[t];
      throw err(`inkLayers.stroke: unknown ink tone ${JSON.stringify(t)}; expected one of jiao, nong, zhong, dan, qing or 0..1`);
    }
    const v = t == null ? TONE.nong : +t;
    if (!Number.isFinite(v) || v < 0 || v > 1) throw err('inkLayers.stroke: tone must be in 0..1');
    return v;
  }

  function densify(P, per = 8) {
    if (P.length < 3) {
      const out = [];
      const a = P[0], b = P[P.length - 1];
      for (let i = 0; i <= per; i++) {
        const t = i / per;
        out.push([lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2] == null ? 1 : a[2], b[2] == null ? 1 : b[2], t)]);
      }
      return out;
    }
    const out = [];
    for (let i = 0; i < P.length - 1; i++) {
      const p0 = P[Math.max(0, i - 1)], p1 = P[i], p2 = P[i + 1], p3 = P[Math.min(P.length - 1, i + 2)];
      for (let k = 0; k < per; k++) {
        const t = k / per, t2 = t * t, t3 = t2 * t;
        const cat = (a, b, c, d) => 0.5 * (2 * b + (-a + c) * t + (2 * a - 5 * b + 4 * c - d) * t2 + (-a + 3 * b - 3 * c + d) * t3);
        out.push([cat(p0[0], p1[0], p2[0], p3[0]), cat(p0[1], p1[1], p2[1], p3[1]), lerp(p1[2] == null ? 1 : p1[2], p2[2] == null ? 1 : p2[2], t)]);
      }
    }
    const last = P[P.length - 1];
    out.push([last[0], last[1], last[2] == null ? 1 : last[2]]);
    return out;
  }

  function resample(D, ds) {
    const acc = [0];
    for (let i = 1; i < D.length; i++) {
      acc.push(acc[i - 1] + Math.hypot(D[i][0] - D[i - 1][0], D[i][1] - D[i - 1][1]));
    }
    const L = acc[acc.length - 1] || 1e-6;
    const n = Math.max(2, Math.min(600, Math.ceil(L / ds) + 1));
    const out = [];
    let j = 0;
    for (let i = 0; i < n; i++) {
      const s = (L * i) / (n - 1);
      while (j < D.length - 2 && acc[j + 1] < s) j++;
      const u = clamp((s - acc[j]) / ((acc[j + 1] - acc[j]) || 1e-6), 0, 1);
      out.push([lerp(D[j][0], D[j + 1][0], u), lerp(D[j][1], D[j + 1][1], u), lerp(D[j][2], D[j + 1][2], u)]);
    }
    return { pts: out, len: L };
  }

  function stroke(pts, o = {}) {
    if (!Array.isArray(pts) || pts.length < 2) {
      throw err('inkLayers.stroke: pts must be an array of at least 2 [x, y, pressure?] points');
    }
    const w = o.w == null ? 10 : +o.w;
    if (!(w > 0)) throw err('inkLayers.stroke: w (stroke width) must be > 0');
    const seed = o.seed == null ? 1 : (o.seed | 0);
    const tone = resolveTone(o.tone);
    const dry = clamp(o.dry == null ? 0.28 : +o.dry, 0, 1);
    const wet = clamp(o.wet == null ? 0.65 : +o.wet, 0, 1);
    const ds = o.ds == null ? Math.max(0.4, w * 0.18) : +o.ds;
    const { pts: P, len } = resample(densify(pts, o.per == null ? 10 : +o.per), ds);
    const n = P.length;
    const prof = typeof o.prof === 'function' ? o.prof : (PROF[o.prof || 'brush'] || PROF.brush);
    const rough = o.rough == null ? 0.12 : +o.rough;
    // Fixed reference length for feibai breaks so normalized u * gapLen never crawls across frames!
    const gapLen = o.gapLen == null ? Math.max(1, len) : Math.max(1, +o.gapLen);

    const ws = [], nx = [], ny = [];
    for (let i = 0; i < n; i++) {
      const s = i / (n - 1);
      const jitter = 1 + rough * (vnoise1(seed * 0.013 + (s * gapLen) / (w * 1.3 + 1)) * 2 - 1);
      ws.push(Math.max(w * 0.04, w * prof(s) * P[i][2] * jitter));
      const a = P[Math.max(0, i - 1)], b = P[Math.min(n - 1, i + 1)];
      const dx = b[0] - a[0], dy = b[1] - a[1], L = Math.hypot(dx, dy) || 1;
      nx.push(-dy / L);
      ny.push(dx / L);
    }

    let side = o.side || 0;
    if (Array.isArray(o.darkDir) && o.darkDir.length >= 2) {
      let ax = 0, ay = 0;
      for (let i = 0; i < n; i++) { ax += nx[i]; ay += ny[i]; }
      side = Math.abs(o.side || 1) * Math.sign(ax * o.darkDir[0] + ay * o.darkDir[1] || 1);
    }

    const nb = o.nb == null ? Math.round(clamp(w * 1.1, 4, 56)) : Math.max(1, Math.round(+o.nb));
    const R = mulberry(seed);
    const br = [];
    for (let j = 0; j < nb; j++) {
      const off = (j + 0.5) / nb - 0.5 + ((R() - 0.5) * 0.6) / nb;
      const edge = Math.abs(off) * 2;
      br.push({
        off,
        bw: (w / nb) * (1.0 + R() * 1.1),
        a: 0.55 + R() * 0.45,
        ph: R() * 1000,
        load: 1 - dry * (0.15 + 0.85 * edge) * (0.5 + R() * 0.7),
        gs: 0.5 + R() * 1.6,
        end: 1 - R() * dry * 0.35,
      });
    }

    const colorRgb = o.color ? parseRgb255(o.color, 'inkLayers.stroke') : null;
    return {
      P, n, len, gapLen, ws, nx, ny, w,
      tone, dry, wet, br, seed,
      fade: o.fade == null ? dry * 0.55 : +o.fade,
      bodyK: o.body == null ? 1 : +o.body,
      brK: o.bristle == null ? 1 : +o.bristle,
      color: colorRgb,
      side,
      brWet: !!o.brWet,
      solid: !!o.solid,
    };
  }

  function resolveRigContexts(rig) {
    if (!rig) throw err('inkLayers: rig ({ wetCtx, dryCtx, colCtx } or { wet, dry, col }) is required');
    return {
      wet: rig.wetCtx || (rig.wet && rig.wet.getContext ? rig.wet.getContext('2d') : null),
      dry: rig.dryCtx || (rig.dry && rig.dry.getContext ? rig.dry.getContext('2d') : null),
      col: rig.colCtx || (rig.col && rig.col.getContext ? rig.col.getContext('2d') : null),
    };
  }

  function fillRibbon(c, s, cnt, k, frac, ccStr, a) {
    if (!c || a <= 0.003) return;
    const { P, n, ws, nx, ny } = s;
    const X = (i) => (i <= k ? P[i][0] : lerp(P[k][0], P[k + 1][0], frac));
    const Y = (i) => (i <= k ? P[i][1] : lerp(P[k][1], P[k + 1][1], frac));
    const WW = (i) => ws[Math.min(i, n - 1)] * (cnt < n && i >= cnt - 2 ? 0.75 : 1);

    c.save();
    c.beginPath();
    for (let i = 0; i < cnt; i++) {
      const j = Math.min(i, n - 1), hw = WW(i) * 0.5;
      const px = X(i) + nx[j] * hw, py = Y(i) + ny[j] * hw;
      if (i === 0) c.moveTo(px, py); else c.lineTo(px, py);
    }
    for (let i = cnt - 1; i >= 0; i--) {
      const j = Math.min(i, n - 1), hw = WW(i) * 0.5;
      c.lineTo(X(i) - nx[j] * hw, Y(i) - ny[j] * hw);
    }
    c.closePath();
    const gr = c.createLinearGradient(P[0][0], P[0][1], P[n - 1][0], P[n - 1][1]);
    gr.addColorStop(0, `rgba(${ccStr},${clamp(a).toFixed(4)})`);
    gr.addColorStop(1, `rgba(${ccStr},${clamp(a * (1 - s.fade)).toFixed(4)})`);
    c.fillStyle = gr;
    c.fill();
    c.restore();
  }

  function drawStroke(rig, s, progress = 1, alpha = 1) {
    const L = resolveRigContexts(rig);
    if (!s || !s.P) throw err('inkLayers.drawStroke: valid stroke from T3.fx.inkLayers.stroke(...) is required');
    const p = clamp(+progress, 0, 1);
    const am = clamp(+alpha, 0, 1);
    if (p <= 0 || am <= 0) return;

    const { P, n, ws, nx, ny } = s;
    const m = (n - 1) * p;
    const k = Math.floor(m);
    const frac = m - k;
    const cnt = frac > 0.001 && k < n - 1 ? k + 2 : k + 1;
    const ccStr = s.color ? `${s.color[0]},${s.color[1]},${s.color[2]}` : '0,0,0';

    const bodyA = s.tone * Math.pow(1 - s.dry, 1.6) * s.bodyK * am;
    if (bodyA > 0.004) {
      if (s.color) {
        fillRibbon(L.col, s, cnt, k, frac, ccStr, bodyA);
      } else if (s.solid) {
        fillRibbon(L.dry, s, cnt, k, frac, ccStr, bodyA * 0.92);
        if (s.wet > 0) fillRibbon(L.wet, s, cnt, k, frac, ccStr, bodyA * s.wet);
      } else {
        if (s.wet > 0) fillRibbon(L.wet, s, cnt, k, frac, ccStr, bodyA * s.wet);
        if (s.wet < 1) fillRibbon(L.dry, s, cnt, k, frac, ccStr, bodyA * (1 - s.wet) * 0.8);
      }
    }

    // Feibai bristles: break coordinates depend strictly on `u * s.gapLen`, NEVER on `progress`!
    const c = s.color ? L.col : (s.brWet ? L.wet : L.dry);
    if (!c || s.brK <= 0) return;
    const brA = s.tone * am * s.brK * (s.brWet ? 1 : (s.wet > 0.6 ? 0.16 : 1));
    c.save();
    c.lineCap = 'round';
    c.lineJoin = 'round';
    c.strokeStyle = `rgb(${ccStr})`;
    for (const b of s.br) {
      const e = Math.min(m, (n - 1) * b.end);
      const kk = Math.floor(e);
      if (kk < 1) continue;
      const lat = s.side ? lerp(1 - Math.abs(s.side), 1, clamp(b.off * Math.sign(s.side) * 1.6 + 0.5)) : 1;
      c.globalAlpha = clamp(brA * b.a * lat, 0, 1);
      c.lineWidth = b.bw;
      c.beginPath();
      let on = false;
      const gsc = Math.max(6, s.w * 1.4) * b.gs;
      for (let i = 0; i <= kk; i++) {
        const u = i / (n - 1);
        const sl = u * s.gapLen;
        const ink = b.load - s.dry * (0.08 + 1.15 * Math.pow(u, 1.25));
        const v = ink
          + (vnoise1(b.ph + sl / gsc) - 0.5) * 0.9 * s.dry
          + (vnoise1(b.ph * 1.7 + sl / (gsc * 0.18)) - 0.5) * 0.25 * s.dry;
        if (v > 0.42 * s.dry + 0.02) {
          const hw = ws[i] * (b.off + (vnoise1(b.ph * 3 + sl / (gsc * 2)) - 0.5) * 0.07);
          const px = P[i][0] + nx[i] * hw;
          const py = P[i][1] + ny[i] * hw;
          if (on) c.lineTo(px, py); else c.moveTo(px, py);
          on = true;
        } else {
          on = false;
        }
      }
      c.stroke();
    }
    c.restore();
  }

  function drawSeq(rig, strokes, progress = 1, alpha = 1, overlap = 0.15) {
    if (!Array.isArray(strokes) || !strokes.length) return;
    const p = clamp(+progress, 0, 1);
    if (p <= 0) return;
    if (p >= 1) {
      for (const s of strokes) drawStroke(rig, s, 1, alpha);
      return;
    }
    const tot = strokes.reduce((acc, s) => acc + (s.len || 40) + 20, 0);
    let cur = 0;
    for (const s of strokes) {
      const span = (s.len || 40) + 20;
      const t0 = cur / tot, t1 = (cur + span) / tot;
      cur += span;
      const sp = (p - t0) / ((t1 - t0) * (1 + overlap));
      if (sp > 0) drawStroke(rig, s, sp, alpha);
    }
  }

  function blot(rigOrCtx, x, y, r, opts = {}) {
    if (r <= 0.05) return;
    const a = resolveTone(opts.tone == null ? TONE.zhong : opts.tone);
    if (a <= 0.003) return;
    const colRgb = opts.color ? parseRgb255(opts.color, 'inkLayers.blot') : null;
    const target = (rigOrCtx && (rigOrCtx.wetCtx || rigOrCtx.wet))
      ? resolveRigContexts(rigOrCtx)[colRgb ? 'col' : (opts.wet === false ? 'dry' : 'wet')]
      : rigOrCtx;
    if (!target) return;
    const R = mulberry((opts.seed == null ? 1 : opts.seed | 0) * 193 + 11);
    const ccStr = colRgb ? `${colRgb[0]},${colRgb[1]},${colRgb[2]}` : '0,0,0';
    target.save();
    target.translate(x, y);
    target.rotate(opts.rot || 0);
    target.scale(1, opts.squash == null ? 0.82 : +opts.squash);
    target.fillStyle = `rgba(${ccStr},${a.toFixed(4)})`;
    target.beginPath();
    const steps = 16;
    for (let i = 0; i <= steps; i++) {
      const ang = (i / steps) * TAU;
      const rad = r * (0.82 + 0.28 * vnoise1((opts.seed || 1) * 5.7 + Math.cos(ang) * 2.1 + Math.sin(ang) * 1.9 + R() * 0.15));
      const px = Math.cos(ang) * rad, py = Math.sin(ang) * rad;
      if (i === 0) target.moveTo(px, py); else target.lineTo(px, py);
    }
    target.closePath();
    target.fill();
    target.restore();
  }

  // ---- Xuan-paper WebGL1 3-texture compositor (`ink-wash/demo/comp.js`) + CPU fallback ----
  let inkGlState = null;

  const INK_VS = 'attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); gl_Position = vec4(aPos, 0.0, 1.0); }';
  const INK_FS = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uWet, uDry, uCol;',
    'uniform vec2 uRes;',
    'uniform float uRs;',
    'uniform vec3 uPaperX;',
    'uniform vec3 uPaperCol;',
    'uniform float uBleed, uRim, uVig, uWarm;',
    'float h21(vec2 p){ p = fract(p * vec2(123.34, 456.21)); p += dot(p, p + 45.32); return fract(p.x * p.y); }',
    'float vn(vec2 p){ vec2 i = floor(p), f = fract(p); f = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), f.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), f.x), f.y); }',
    'float fbm(vec2 p){ float a = 0.0, w = 0.5; for (int i = 0; i < 4; i++) { a += w * vn(p); p = p * 2.03 + 17.1; w *= 0.5; } return a; }',
    'float fiber(vec2 p, float ang){ float c = cos(ang), s = sin(ang); vec2 q = vec2(c * p.x + s * p.y, -s * p.x + c * p.y);',
    '  return smoothstep(0.78, 0.95, vn(vec2(q.x * 0.018, q.y * 0.9))); }',
    'vec3 paper(vec2 fc, vec3 X){',
    '  vec2 p = (fc + X.xy) / max(0.05, X.z);',
    '  float fine = clamp(X.z * 1.2, 0.0, 1.0);',
    '  float cloud = fbm(p * 0.0028) - 0.5;',
    '  float fb = fiber(p, 0.35) + fiber(p + 91.0, 2.1) * 0.8 + fiber(p * 1.7 + 13.0, 1.2) * 0.6;',
    '  float grain = vn(p * 0.9) - 0.5;',
    '  vec3 c = uPaperCol * (1.0 + cloud * 0.07 + grain * 0.035 * fine);',
    '  c += vec3(0.018, 0.016, 0.012) * fb * fine;',
    '  c -= vec3(0.012, 0.014, 0.018) * smoothstep(0.65, 0.9, vn(p * 0.05 + 7.0)) * fine;',
    '  return c;',
    '}',
    'vec2 pd(int i){',
    '  if (i == 0) return vec2(-0.326, -0.406); if (i == 1) return vec2(-0.840, -0.074);',
    '  if (i == 2) return vec2(-0.696, 0.457);  if (i == 3) return vec2(-0.203, 0.621);',
    '  if (i == 4) return vec2(0.962, -0.195);  if (i == 5) return vec2(0.473, -0.480);',
    '  if (i == 6) return vec2(0.519, 0.767);   if (i == 7) return vec2(0.185, -0.893);',
    '  if (i == 8) return vec2(0.507, 0.064);   if (i == 9) return vec2(0.896, 0.412);',
    '  if (i == 10) return vec2(-0.322, -0.933); return vec2(-0.792, -0.598);',
    '}',
    'void main(){',
    '  vec2 sRes = uRes / uRs;',
    '  vec2 fc = vUv * sRes;',
    '  vec2 p = (fc + uPaperX.xy) / max(0.05, uPaperX.z);',
    '  vec2 disp = vec2(fbm(p * 0.012), fbm(p * 0.012 + 31.0)) - 0.5;',
    '  vec2 feather = vec2(vn(p * 0.21), vn(p * 0.21 + 7.0)) - 0.5;',
    '  vec2 q = fc + disp * uBleed * 1.1 + feather * uBleed * 0.35;',
    '  float a = 0.0, b = 0.0;',
    '  for (int i = 0; i < 12; i++) {',
    '    vec2 d = pd(i);',
    '    a += texture2D(uWet, clamp((q + d * uBleed * 0.50) / sRes, 0.0, 1.0)).a;',
    '    b += texture2D(uWet, clamp((q + d * uBleed * 1.35) / sRes, 0.0, 1.0)).a;',
    '  }',
    '  a /= 12.0; b /= 12.0;',
    '  float s0 = texture2D(uWet, clamp(q / sRes, 0.0, 1.0)).a;',
    '  float edge = max(0.0, a - b);',
    '  float g1 = vn(p * 0.35), g2 = fbm(p * 0.06);',
    '  float wet = mix(s0, a, 0.72) * (0.86 + 0.22 * g2) + edge * uRim * (0.8 + 0.5 * g1) + b * 0.10;',
    '  vec2 j = vec2(vn(p * 0.7), vn(p * 0.7 + 5.0)) - 0.5;',
    '  float dry = texture2D(uDry, clamp((fc + j * 1.6) / sRes, 0.0, 1.0)).a;',
    '  float tooth = smoothstep(0.62, 0.90, vn(p * 0.55 + 3.0)) * 0.45;',
    '  dry *= 1.0 - tooth * (1.0 - dry * 0.5);',
    '  float D = clamp(1.0 - (1.0 - clamp(wet, 0.0, 1.0)) * (1.0 - clamp(dry, 0.0, 1.0)), 0.0, 1.0);',
    '  vec3 pc = paper(fc, uPaperX);',
    '  vec3 ik = mix(vec3(0.52, 0.55, 0.58), vec3(0.075, 0.068, 0.062), smoothstep(0.0, 0.85, D));',
    '  vec3 c = pc * mix(vec3(1.0), ik, clamp(D * 1.05, 0.0, 1.0));',
    '  vec4 col = texture2D(uCol, vUv);',
    '  float sp = smoothstep(0.20, 0.45, vn(p * 0.8 + 11.0)) * 0.25 + 0.75;',
    '  c = mix(c, col.rgb * (pc / max(uPaperCol, vec3(0.02))), col.a * sp);',
    '  vec2 uvC = vUv - 0.5;',
    '  c *= 1.0 - uVig * dot(uvC * vec2(1.0, 0.9), uvC * vec2(1.0, 0.9)) * 1.2;',
    '  c = mix(c, c * vec3(1.02, 0.99, 0.94), uWarm);',
    '  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);',
    '}',
  ].join('\n');

  function ensureInkGl(w, h, force2D) {
    if (force2D) return null;
    if (registry && registry.force2D) return null;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    if (inkGlState && inkGlState.failed) return null;
    if (inkGlState && inkGlState.gl && !inkGlState.gl.isContextLost()) {
      if (inkGlState.canvas.width !== w || inkGlState.canvas.height !== h) {
        inkGlState.canvas.width = w;
        inkGlState.canvas.height = h;
      }
      return inkGlState;
    }
    try {
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const gl = cv.getContext('webgl', {
        alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true,
      });
      if (!gl) { inkGlState = { failed: true }; return null; }
      const mk = (t, src) => {
        const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { gl.deleteShader(s); return null; }
        return s;
      };
      const vs = mk(gl.VERTEX_SHADER, INK_VS), fs = mk(gl.FRAGMENT_SHADER, INK_FS);
      if (!vs || !fs) { inkGlState = { failed: true }; return null; }
      const pr = gl.createProgram();
      gl.attachShader(pr, vs); gl.attachShader(pr, fs);
      gl.bindAttribLocation(pr, 0, 'aPos');
      gl.linkProgram(pr);
      gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { inkGlState = { failed: true }; return null; }

      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      const tex = [0, 1, 2].map((u) => {
        const t = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + u);
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
      });
      gl.activeTexture(gl.TEXTURE0);

      inkGlState = {
        canvas: cv,
        gl,
        pr,
        vbo,
        tex,
        u: {
          uWet: gl.getUniformLocation(pr, 'uWet'),
          uDry: gl.getUniformLocation(pr, 'uDry'),
          uCol: gl.getUniformLocation(pr, 'uCol'),
          uRes: gl.getUniformLocation(pr, 'uRes'),
          uRs: gl.getUniformLocation(pr, 'uRs'),
          uPaperX: gl.getUniformLocation(pr, 'uPaperX'),
          uPaperCol: gl.getUniformLocation(pr, 'uPaperCol'),
          uBleed: gl.getUniformLocation(pr, 'uBleed'),
          uRim: gl.getUniformLocation(pr, 'uRim'),
          uVig: gl.getUniformLocation(pr, 'uVig'),
          uWarm: gl.getUniformLocation(pr, 'uWarm'),
        },
      };
      return inkGlState;
    } catch (_) {
      inkGlState = { failed: true };
      return null;
    }
  }

  function sampleAlpha(data, w, h, fx, fy) {
    const x = clamp(Math.round(fx), 0, w - 1);
    const y = clamp(Math.round(fy), 0, h - 1);
    return data[(y * w + x) * 4 + 3] / 255;
  }

  function composite(ctx, rig, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('inkLayers.composite: ctx must be a 2D canvas context');
    if (!rig || !rig.wet || !rig.dry || !rig.col) {
      throw err('inkLayers.composite: rig with { wet, dry, col } canvases is required');
    }
    const R = rs();
    const sx0 = opts.x == null ? 0 : Math.round(+opts.x);
    const sy0 = opts.y == null ? 0 : Math.round(+opts.y);
    const sw = opts.w == null ? (R === 1 ? ctx.canvas.width - sx0 : Math.round(ctx.canvas.width / R) - sx0) : Math.round(+opts.w);
    const sh = opts.h == null ? (R === 1 ? ctx.canvas.height - sy0 : Math.round(ctx.canvas.height / R) - sy0) : Math.round(+opts.h);
    if (!(sw > 0 && sh > 0)) throw err('inkLayers.composite: width and height must be > 0');
    const x = R === 1 ? sx0 : Math.round(sx0 * R);
    const y = R === 1 ? sy0 : Math.round(sy0 * R);
    const w = R === 1 ? sw : (opts.w == null ? Math.max(1, ctx.canvas.width - x) : Math.max(1, Math.round(sw * R)));
    const h = R === 1 ? sh : (opts.h == null ? Math.max(1, ctx.canvas.height - y) : Math.max(1, Math.round(sh * R)));
    const bleed = opts.bleed == null ? 5.2 : +opts.bleed;
    const rim = opts.rim == null ? 0.82 : +opts.rim;
    const pRgb = parseRgb255(opts.paper || '#f3ece0', 'inkLayers.composite').map((v) => v / 255);
    const pOff = Array.isArray(opts.paperOffset) ? [+opts.paperOffset[0], +opts.paperOffset[1]] : [0, 0];
    const pScale = Math.max(0.05, opts.paperScale == null ? 1 : +opts.paperScale);
    const vig = opts.vig == null ? 0.12 : +opts.vig;
    const warm = opts.warm == null ? 0.35 : +opts.warm;

    const st = ensureInkGl(w, h, !!opts.force2D);
    if (st) {
      const gl = st.gl;
      gl.viewport(0, 0, w, h);
      gl.useProgram(st.pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, st.vbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      const cvs = [rig.wet, rig.dry, rig.col];
      for (let i = 0; i < 3; i++) {
        gl.activeTexture(gl.TEXTURE0 + i);
        gl.bindTexture(gl.TEXTURE_2D, st.tex[i]);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cvs[i]);
      }
      gl.activeTexture(gl.TEXTURE0);

      gl.uniform1i(st.u.uWet, 0);
      gl.uniform1i(st.u.uDry, 1);
      gl.uniform1i(st.u.uCol, 2);
      gl.uniform2f(st.u.uRes, w, h);
      gl.uniform1f(st.u.uRs, R);
      gl.uniform3f(st.u.uPaperX, pOff[0], pOff[1], pScale);
      gl.uniform3f(st.u.uPaperCol, pRgb[0], pRgb[1], pRgb[2]);
      gl.uniform1f(st.u.uBleed, bleed);
      gl.uniform1f(st.u.uRim, rim);
      gl.uniform1f(st.u.uVig, vig);
      gl.uniform1f(st.u.uWarm, warm);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      ctx.save();
      if (R !== 1) ctx.scale(1 / R, 1 / R);
      ctx.drawImage(st.canvas, 0, 0, w, h, x, y, w, h);
      ctx.restore();
      return { backend: 'webgl' };
    }

    // Pure CPU fallback matching the WebGL shader (`force2D` / `CHIAKI_CPU=1` / Node VM)
    const rw = rig.wet.width, rh = rig.wet.height;
    const wData = rig.wet.getContext('2d').getImageData(0, 0, rw, rh).data;
    const dData = rig.dry.getContext('2d').getImageData(0, 0, rw, rh).data;
    const cData = rig.col.getContext('2d').getImageData(0, 0, rw, rh).data;
    const outImg = ctx.createImageData(w, h);
    const od = outImg.data;
    const invR = 1 / R;
    const sx = rw / sw, sy = rh / sh;

    for (let py = 0; py < h; py++) {
      const spy = py * invR;
      for (let px = 0; px < w; px++) {
        const spx = px * invR;
        const ppx = (spx + pOff[0]) / pScale, ppy = (spy + pOff[1]) / pScale;
        const dx = (fbm2(ppx * 0.012, ppy * 0.012, 3) - 0.5) * bleed * 1.1 + (vn2(ppx * 0.21, ppy * 0.21) - 0.5) * bleed * 0.35;
        const dy = (fbm2(ppx * 0.012 + 31, ppy * 0.012 + 31, 3) - 0.5) * bleed * 1.1 + (vn2(ppx * 0.21 + 7, ppy * 0.21 + 7) - 0.5) * bleed * 0.35;
        const qx = (spx + dx) * sx, qy = (spy + dy) * sy;

        let a = 0, b = 0;
        for (let i = 0; i < 12; i++) {
          const pdi = PD[i];
          a += sampleAlpha(wData, rw, rh, qx + pdi[0] * bleed * 0.50 * sx, qy + pdi[1] * bleed * 0.50 * sy);
          b += sampleAlpha(wData, rw, rh, qx + pdi[0] * bleed * 1.35 * sx, qy + pdi[1] * bleed * 1.35 * sy);
        }
        a /= 12; b /= 12;
        const s0 = sampleAlpha(wData, rw, rh, qx, qy);
        const edge = Math.max(0, a - b);
        const g1 = vn2(ppx * 0.35, ppy * 0.35), g2 = fbm2(ppx * 0.06, ppy * 0.06, 2);
        const wet = lerp(s0, a, 0.72) * (0.86 + 0.22 * g2) + edge * rim * (0.8 + 0.5 * g1) + b * 0.10;

        const jx = (vn2(ppx * 0.7, ppy * 0.7) - 0.5) * 1.6;
        const jy = (vn2(ppx * 0.7 + 5, ppy * 0.7 + 5) - 0.5) * 1.6;
        let dry = sampleAlpha(dData, rw, rh, (spx + jx) * sx, (spy + jy) * sy);
        const tooth = smoothstep(0.62, 0.90, vn2(ppx * 0.55 + 3, ppy * 0.55 + 3)) * 0.45;
        dry *= 1 - tooth * (1 - dry * 0.5);

        const D = clamp(1 - (1 - clamp(wet, 0, 1)) * (1 - clamp(dry, 0, 1)), 0, 1);
        const cloud = fbm2(ppx * 0.0028, ppy * 0.0028, 3) - 0.5;
        const grain = vn2(ppx * 0.9, ppy * 0.9) - 0.5;
        const pf = 1 + cloud * 0.07 + grain * 0.035;
        let pr = pRgb[0] * pf, pg = pRgb[1] * pf, pb = pRgb[2] * pf;

        const ikT = smoothstep(0, 0.85, D);
        const ikR = lerp(0.52, 0.075, ikT), ikG = lerp(0.55, 0.068, ikT), ikB = lerp(0.58, 0.062, ikT);
        const dMix = clamp(D * 1.05, 0, 1);
        let cr = pr * lerp(1, ikR, dMix);
        let cg = pg * lerp(1, ikG, dMix);
        let cb = pb * lerp(1, ikB, dMix);

        const ci = (clamp(Math.round(spy * sy), 0, rh - 1) * rw + clamp(Math.round(spx * sx), 0, rw - 1)) * 4;
        const colA = cData[ci + 3] / 255;
        if (colA > 0.002) {
          const sp = smoothstep(0.20, 0.45, vn2(ppx * 0.8 + 11, ppy * 0.8 + 11)) * 0.25 + 0.75;
          const m = colA * sp;
          cr = lerp(cr, (cData[ci] / 255) * (pr / Math.max(0.02, pRgb[0])), m);
          cg = lerp(cg, (cData[ci + 1] / 255) * (pg / Math.max(0.02, pRgb[1])), m);
          cb = lerp(cb, (cData[ci + 2] / 255) * (pb / Math.max(0.02, pRgb[2])), m);
        }

        const ux = px / w - 0.5, uy = (py / h - 0.5) * 0.9;
        const vMul = 1 - vig * (ux * ux + uy * uy) * 1.2;
        cr = lerp(cr * vMul, cr * vMul * 1.02, warm);
        cg = lerp(cg * vMul, cg * vMul * 0.99, warm);
        cb = lerp(cb * vMul, cb * vMul * 0.94, warm);

        const oi = (py * w + px) * 4;
        od[oi] = Math.round(clamp(cr, 0, 1) * 255);
        od[oi + 1] = Math.round(clamp(cg, 0, 1) * 255);
        od[oi + 2] = Math.round(clamp(cb, 0, 1) * 255);
        od[oi + 3] = 255;
      }
    }
    ctx.save();
    ctx.putImageData(outImg, x, y);
    ctx.restore();
    return { backend: 'cpu' };
  }

  T3.fx = Object.freeze(Object.assign({}, prevFx, {
    inkLayers: Object.freeze({
      TONE,
      createRig,
      stroke,
      drawStroke,
      drawSeq,
      blot,
      composite,
    }),
  }));

  if (registry && Array.isArray(registry.modules)) {
    registry.modules.push('inklayers');
  }
})();
