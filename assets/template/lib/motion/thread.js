/* lib/motion/thread.js — continuous one-line thread with Hermite connectors, beat marks, and speed-linked width (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: fx.thread
 *   Index: references/motion-library.md; reuses move.track (T3.mv.track from carry.js) for monotone C1 beat-mark & camera timing.
 *
 * API (defaults shown):
 *   T3.fx.thread.sampleD(dOrPts, tf = {}, step = 0.6)
 *       Pure-JS SVG path (`M/L/H/V/C/S/Q/T/Z`) or `[x, y][]` polyline resampler at uniform arc-length spacing `step` px,
 *       transformed by `{ x = 0, y = 0, s = 1, r = 0, fx = 1 }` (`r` in degrees). Works identically in Node and Chrome.
 *   T3.fx.thread.connector(a, ta, b, tb, step = 0.6)
 *       Tangent-continuous cubic Hermite connector joining `(a, ta)` to `(b, tb)` with handle length `0.42 * dist(a, b)`.
 *   T3.fx.thread.build(segs, { step = 0.6, fps, seed = 1, baseWidth = 4, height = 1080, markCurve = 'track' } = {})
 *       fx.thread builder: compiles `segs = [{ id, frames: [f0, f1], parts: [{ d, pts, tf }], marks: [{ f, t }], holds: [{ f, t, dur }],
 *       slowK = 2.2, baseWidth, width, alpha = 0.94, color = '#1d1a17', dry = 0, wobble = 0, tremor = 0 }]` into an immutable path.
 *       Within each segment, time weights follow `(ds) * (1 + slowK * min(turn * 3.2, 3))` smoothed over ±14 samples, pinned to
 *       `marks: [{ f: arcFrac01, t: beatFrame }]` via `T3.mv.track` (`markCurve = 'track'`) or linear (`'linear'`).
 *       Ribbon width = `baseWidth * (height / 1080) * (0.66 + 0.8 * exp(-speed / 300))` (`baseWidth = 4` px default at 1080p -> ~2.6–5.8 px;
 *       faster = thinner, slower turns = thicker).
 *   T3.fx.thread.at(path, f)
 *       Pure frame lookup -> `{ head, x, y, dx, dy, angle, speed, width, pressure, progress, segIndex }`.
 *   T3.fx.thread.draw(ctx, path, f, { baseWidth = null, scaleByHeight = true, map = null, zoom = 1, widthScale = 1, bleed = 0.22, pool = true, allDry = false } = {})
 *       fx.thread draw: renders the continuous variable-width ribbon over `[0, head(f)]` onto `ctx` (scaling width by `ctx.canvas.height / path.refHeight` when `scaleByHeight` is true), preserving `ctx` state.
 *   T3.fx.thread.followCam(path, f, { keysCount = 24, zoom = 1, lead = 0 } = {})
 *       Smooth monotone camera target `{ x, y, zoom }` riding the thread tip via `T3.mv.track`.
 *
 * Units: frame numbers (`t` in marks/holds, `frames: [f0, f1]`, `f` in at/draw), coordinates/step/width in px, `r`/`angle` in degrees, arc fraction `0..1`.
 * Load order: engine.js, ez.js, moves.js, carry.js, then this module.
 * Cost per frame at 1920 x 1080: build (once) ~2.5 ms for 4000 pts; at ~0.004 ms; draw ~1.8 ms.
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_thread.mjs, assets/examples/tools/test_r6_b1_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/thread.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV || typeof MV.track !== 'function') {
    throw err('engine.js, ez.js, moves.js and carry.js (T3.mv.track) are required; load them before thread.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('thread')) {
    throw err('module "thread" is already registered; load lib/motion/thread.js only once');
  }
  const prevFx = T3.fx || {};
  if ('thread' in prevFx) {
    throw err('T3.fx.thread already exists; remove conflicting definition before loading thread.js');
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rs = () => (window.T3 && T3.RS) || 1;
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;
  const DEFAULT_STEP = 0.6;

  function hash01(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  function vnoise1(x) {
    const i = Math.floor(x);
    const f = x - i;
    const u = f * f * (3 - 2 * f);
    return lerp(hash01(i), hash01(i + 1), u);
  }

  function parseRGB(col, fallback) {
    if (Array.isArray(col) && col.length >= 3) return [+col[0], +col[1], +col[2]];
    const s = String(col || '').trim();
    let m;
    if ((m = /^#([0-9a-f]{3})$/i.exec(s))) {
      const h = m[1];
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
    }
    if ((m = /^#([0-9a-f]{6})$/i.exec(s))) {
      const h = m[1];
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    if ((m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(s))) {
      return [+m[1], +m[2], +m[3]];
    }
    return fallback || [29, 26, 23];
  }

  // ---- Pure-JS SVG path parser & uniform arc-length resampler ----
  function parseSvgToPolyline(dStr) {
    const tokens = String(dStr).match(/[a-zA-Z]|[-+]?(?:\d+\.?\d*|\.\d+)(?:e[-+]?\d+)?/g) || [];
    const pts = [];
    let i = 0, cmd = '', cx = 0, cy = 0, sx = 0, sy = 0, prevC2x = 0, prevC2y = 0, prevQx = 0, prevQy = 0;
    const pushPt = (x, y) => {
      if (!pts.length || Math.hypot(x - pts[pts.length - 1][0], y - pts[pts.length - 1][1]) > 1e-6) {
        pts.push([x, y]);
      }
    };
    const isCmd = (tok) => /^[a-zA-Z]$/.test(tok);
    const num = () => +tokens[i++];

    while (i < tokens.length) {
      if (isCmd(tokens[i])) cmd = tokens[i++];
      const rel = cmd === cmd.toLowerCase();
      const up = cmd.toUpperCase();
      if (up === 'M') {
        const x = (rel ? cx : 0) + num(), y = (rel ? cy : 0) + num();
        cx = sx = x; cy = sy = y;
        pushPt(cx, cy);
        prevC2x = cx; prevC2y = cy; prevQx = cx; prevQy = cy;
        cmd = rel ? 'l' : 'L';
      } else if (up === 'L') {
        cx = (rel ? cx : 0) + num();
        cy = (rel ? cy : 0) + num();
        pushPt(cx, cy);
        prevC2x = cx; prevC2y = cy; prevQx = cx; prevQy = cy;
      } else if (up === 'H') {
        cx = (rel ? cx : 0) + num();
        pushPt(cx, cy);
        prevC2x = cx; prevC2y = cy; prevQx = cx; prevQy = cy;
      } else if (up === 'V') {
        cy = (rel ? cy : 0) + num();
        pushPt(cx, cy);
        prevC2x = cx; prevC2y = cy; prevQx = cx; prevQy = cy;
      } else if (up === 'C') {
        const x1 = (rel ? cx : 0) + num(), y1 = (rel ? cy : 0) + num();
        const x2 = (rel ? cx : 0) + num(), y2 = (rel ? cy : 0) + num();
        const x3 = (rel ? cx : 0) + num(), y3 = (rel ? cy : 0) + num();
        const chord = Math.hypot(x1 - cx, y1 - cy) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2);
        const steps = Math.max(8, Math.ceil(chord / 1.5));
        for (let k = 1; k <= steps; k++) {
          const t = k / steps, om = 1 - t;
          const px = om * om * om * cx + 3 * om * om * t * x1 + 3 * om * t * t * x2 + t * t * t * x3;
          const py = om * om * om * cy + 3 * om * om * t * y1 + 3 * om * t * t * y2 + t * t * t * y3;
          pushPt(px, py);
        }
        prevC2x = x2; prevC2y = y2; cx = x3; cy = y3; prevQx = cx; prevQy = cy;
      } else if (up === 'S') {
        const x1 = 2 * cx - prevC2x, y1 = 2 * cy - prevC2y;
        const x2 = (rel ? cx : 0) + num(), y2 = (rel ? cy : 0) + num();
        const x3 = (rel ? cx : 0) + num(), y3 = (rel ? cy : 0) + num();
        const chord = Math.hypot(x1 - cx, y1 - cy) + Math.hypot(x2 - x1, y2 - y1) + Math.hypot(x3 - x2, y3 - y2);
        const steps = Math.max(8, Math.ceil(chord / 1.5));
        for (let k = 1; k <= steps; k++) {
          const t = k / steps, om = 1 - t;
          const px = om * om * om * cx + 3 * om * om * t * x1 + 3 * om * t * t * x2 + t * t * t * x3;
          const py = om * om * om * cy + 3 * om * om * t * y1 + 3 * om * t * t * y2 + t * t * t * y3;
          pushPt(px, py);
        }
        prevC2x = x2; prevC2y = y2; cx = x3; cy = y3; prevQx = cx; prevQy = cy;
      } else if (up === 'Q') {
        const x1 = (rel ? cx : 0) + num(), y1 = (rel ? cy : 0) + num();
        const x2 = (rel ? cx : 0) + num(), y2 = (rel ? cy : 0) + num();
        const chord = Math.hypot(x1 - cx, y1 - cy) + Math.hypot(x2 - x1, y2 - y1);
        const steps = Math.max(6, Math.ceil(chord / 1.5));
        for (let k = 1; k <= steps; k++) {
          const t = k / steps, om = 1 - t;
          pushPt(om * om * cx + 2 * om * t * x1 + t * t * x2, om * om * cy + 2 * om * t * y1 + t * t * y2);
        }
        prevQx = x1; prevQy = y1; cx = x2; cy = y2; prevC2x = cx; prevC2y = cy;
      } else if (up === 'T') {
        const x1 = 2 * cx - prevQx, y1 = 2 * cy - prevQy;
        const x2 = (rel ? cx : 0) + num(), y2 = (rel ? cy : 0) + num();
        const chord = Math.hypot(x1 - cx, y1 - cy) + Math.hypot(x2 - x1, y2 - y1);
        const steps = Math.max(6, Math.ceil(chord / 1.5));
        for (let k = 1; k <= steps; k++) {
          const t = k / steps, om = 1 - t;
          pushPt(om * om * cx + 2 * om * t * x1 + t * t * x2, om * om * cy + 2 * om * t * y1 + t * t * y2);
        }
        prevQx = x1; prevQy = y1; cx = x2; cy = y2; prevC2x = cx; prevC2y = cy;
      } else if (up === 'Z') {
        pushPt(sx, sy);
        cx = sx; cy = sy; prevC2x = cx; prevC2y = cy; prevQx = cx; prevQy = cy;
      } else {
        throw err(`sampleD: unsupported SVG path command "${cmd}"`);
      }
    }
    return pts;
  }

  function sampleD(dOrPts, tf = {}, step = DEFAULT_STEP) {
    if (!Number.isFinite(step) || step <= 0) throw err('sampleD: step must be > 0');
    let raw;
    if (typeof dOrPts === 'string') raw = parseSvgToPolyline(dOrPts);
    else if (Array.isArray(dOrPts)) raw = dOrPts.map((p) => [+p[0], +p[1]]);
    else throw err('sampleD: pass an SVG path string or [[x, y], ...] array');
    if (raw.length < 2) throw err('sampleD: path must contain at least 2 distinct points');

    const s = tf.s == null ? 1 : +tf.s;
    const fx = tf.fx == null ? 1 : +tf.fx;
    const r = (tf.r == null ? 0 : +tf.r) * DEG2RAD;
    const ox = tf.x == null ? 0 : +tf.x;
    const oy = tf.y == null ? 0 : +tf.y;
    const cs = Math.cos(r), sn = Math.sin(r);

    const tx = raw.map(([px, py]) => {
      const lx = px * s * fx, ly = py * s;
      return [ox + lx * cs - ly * sn, oy + lx * sn + ly * cs];
    });

    const cum = new Float64Array(tx.length);
    for (let i = 1; i < tx.length; i++) {
      cum[i] = cum[i - 1] + Math.hypot(tx[i][0] - tx[i - 1][0], tx[i][1] - tx[i - 1][1]);
    }
    const total = cum[tx.length - 1];
    if (total <= 1e-6) return [tx[0], tx[tx.length - 1]];

    const n = Math.max(2, Math.ceil(total / step));
    const out = new Array(n + 1);
    let j = 0;
    for (let i = 0; i <= n; i++) {
      const target = (total * i) / n;
      while (j < tx.length - 2 && cum[j + 1] < target) j++;
      const segLen = cum[j + 1] - cum[j];
      const u = segLen > 1e-9 ? clamp((target - cum[j]) / segLen, 0, 1) : 0;
      out[i] = [lerp(tx[j][0], tx[j + 1][0], u), lerp(tx[j][1], tx[j + 1][1], u)];
    }
    return out;
  }

  function tangent(pts, atEnd) {
    const n = pts.length;
    const k = Math.min(8, n - 1);
    const a = atEnd ? pts[n - 1 - k] : pts[0];
    const b = atEnd ? pts[n - 1] : pts[k];
    const dx = b[0] - a[0], dy = b[1] - a[1];
    const l = Math.hypot(dx, dy) || 1;
    return [dx / l, dy / l];
  }

  function connector(a, ta, b, tb, step = DEFAULT_STEP) {
    const D = Math.hypot(b[0] - a[0], b[1] - a[1]);
    if (D < 1.2) return [];
    const h = D * 0.42;
    const p1 = [a[0] + ta[0] * h, a[1] + ta[1] * h];
    const p2 = [b[0] - tb[0] * h, b[1] - tb[1] * h];
    const d = `M${a[0]},${a[1]} C${p1[0]},${p1[1]} ${p2[0]},${p2[1]} ${b[0]},${b[1]}`;
    const pts = sampleD(d, {}, step);
    return pts.slice(1, -1);
  }

  function build(segs, opts = {}) {
    if (!Array.isArray(segs) || !segs.length) throw err('build: pass a non-empty segs array');
    const step = opts.step == null ? DEFAULT_STEP : +opts.step;
    if (!Number.isFinite(step) || step <= 0) throw err('build: step must be > 0');
    const fps = opts.fps ?? (window.T3_CONFIG && window.T3_CONFIG.fps) ?? T3.FPS ?? 24;
    if (!Number.isFinite(fps) || fps <= 0) throw err('build: fps must be > 0');
    const seed = opts.seed == null ? 1 : +opts.seed;
    const baseWidth = opts.baseWidth == null ? 4.0 : +opts.baseWidth;
    if (!Number.isFinite(baseWidth) || baseWidth <= 0) throw err('build: baseWidth must be > 0');
    const refHeight = opts.height == null ? 1080 : +opts.height;
    if (!Number.isFinite(refHeight) || refHeight <= 0) throw err('build: height must be > 0');
    const hScale = refHeight / 1080;
    const markCurve = opts.markCurve || 'track';

    const X = [], Y = [], SEG = [];
    let prev = null;

    segs.forEach((sg, si) => {
      if (!sg) throw err(`build: segs[${si}] is missing`);
      const span = sg.frames || sg.t;
      if (!Array.isArray(span) || span.length < 2 || !Number.isFinite(+span[0]) || !Number.isFinite(+span[1]) || +span[1] <= +span[0]) {
        throw err(`build: segs[${si}] requires frames: [f0, f1] (or t: [f0, f1]) with f1 > f0`);
      }
      const rawParts = Array.isArray(sg.parts) && sg.parts.length
        ? sg.parts
        : (sg.d || sg.pts ? [{ d: sg.d, pts: sg.pts, tf: sg.tf }] : null);
      if (!rawParts) throw err(`build: segs[${si}] requires parts: [{ d } | { pts }]`);

      let pts = [];
      for (const pt of rawParts) {
        const src = pt.d != null ? pt.d : pt.pts;
        const q = sampleD(src, pt.tf || {}, step);
        if (pts.length) {
          const c = connector(pts[pts.length - 1], tangent(pts, true), q[0], tangent(q, false), step);
          pts = pts.concat(c);
        }
        pts = pts.concat(pts.length ? q.slice(1) : q);
      }
      if (prev) {
        const c = connector(prev[prev.length - 1], tangent(prev, true), pts[0], tangent(pts, false), step);
        pts = c.concat(pts);
      }
      const skip = (prev && Math.hypot(pts[0][0] - prev[prev.length - 1][0], pts[0][1] - prev[prev.length - 1][1]) < 0.05) ? 1 : 0;
      for (let i = skip; i < pts.length; i++) {
        X.push(pts[i][0]);
        Y.push(pts[i][1]);
        SEG.push(si);
      }
      prev = pts;
    });

    const N = X.length;
    if (N < 2) throw err('build: compiled path has fewer than 2 points');
    const S = new Float64Array(N);
    for (let i = 1; i < N; i++) S[i] = S[i - 1] + Math.hypot(X[i] - X[i - 1], Y[i] - Y[i - 1]);

    const range = segs.map(() => [Infinity, -1]);
    for (let i = 0; i < N; i++) {
      const r = range[SEG[i]];
      if (i < r[0]) r[0] = i;
      if (i > r[1]) r[1] = i;
    }

    // Turn angle at each vertex over ~10 px (1080p-normalized) chord before and after
    const TURN = new Float64Array(N);
    const turnSpan = Math.max(4, Math.round((10 * hScale) / step));
    for (let i = 0; i < N; i++) {
      const a = Math.max(0, i - turnSpan), b = Math.min(N - 1, i + turnSpan);
      if (a === i || b === i) { TURN[i] = 0; continue; }
      const d1 = Math.atan2(Y[i] - Y[a], X[i] - X[a]);
      const d2 = Math.atan2(Y[b] - Y[i], X[b] - X[i]);
      let da = Math.abs(d2 - d1);
      if (da > Math.PI) da = 2 * Math.PI - da;
      TURN[i] = da;
    }

    // Curvature-weighted frame allocation + marks [{ f, t }]
    const T = new Float64Array(N);
    segs.forEach((sg, si) => {
      const [i0, i1] = range[si];
      const span = sg.frames || sg.t;
      const f0 = +span[0], f1 = +span[1];
      const K = sg.slowK == null ? 2.2 : +sg.slowK;
      const lenCount = i1 - i0 + 1;
      const w = new Float64Array(lenCount);
      for (let i = i0 + 1; i <= i1; i++) {
        w[i - i0] = (S[i] - S[i - 1]) * (1 + K * Math.min(TURN[i] * 3.2, 3));
      }
      const ws = new Float64Array(lenCount);
      const R = 14;
      for (let j = 1; j < lenCount; j++) {
        let acc = 0, cnt = 0;
        for (let k = -R; k <= R; k++) {
          const q = j + k;
          if (q > 0 && q < lenCount) {
            const g = 1 - Math.abs(k) / (R + 1);
            acc += w[q] * g;
            cnt += g;
          }
        }
        ws[j] = cnt > 0 ? acc / cnt : w[j];
      }
      const cum = new Float64Array(lenCount);
      for (let j = 1; j < lenCount; j++) cum[j] = cum[j - 1] + ws[j];
      const L = Math.max(1e-9, S[i1] - S[i0]);
      const totalCum = Math.max(1e-9, cum[lenCount - 1]);

      const fAtPos = (atPt, passNum = 1, rad = 8) => {
        let cnt = 0, inside = false;
        for (let i = i0; i <= i1; i++) {
          const d = Math.hypot(X[i] - atPt[0], Y[i] - atPt[1]);
          if (d < rad && !inside) {
            cnt++; inside = true;
            if (cnt === passNum) {
              let j = i, best = d;
              while (j + 1 <= i1 && Math.hypot(X[j + 1] - atPt[0], Y[j + 1] - atPt[1]) < best) {
                j++; best = Math.hypot(X[j] - atPt[0], Y[j] - atPt[1]);
              }
              return (S[j] - S[i0]) / L;
            }
          }
          if (d > rad * 2) inside = false;
        }
        return null;
      };

      const ev = [];
      (sg.marks || []).forEach((m) => {
        let frac = null, frame = null;
        if (m.at) {
          frac = fAtPos(m.at, m.n || 1, m.r || 8);
          frame = m.t != null ? +m.t : +m.frame;
        } else if (m.u != null) {
          frac = +m.u;
          frame = m.frame != null ? +m.frame : (m.t != null ? +m.t : +m.f);
        } else {
          frac = +m.f;
          frame = m.t != null ? +m.t : +m.frame;
        }
        if (frac != null && Number.isFinite(frac) && Number.isFinite(frame)) {
          ev.push({ f: clamp(frac, 0, 1), t: frame });
        }
      });
      (sg.holds || []).forEach((h) => {
        const frac = clamp(+(h.u != null ? h.u : h.f), 0, 1);
        const frame = +(h.t != null ? h.t : h.frame);
        const dur = +(h.dur || 0);
        if (Number.isFinite(frac) && Number.isFinite(frame) && dur > 0) {
          ev.push({ f: frac, t: frame });
          ev.push({ f: Math.min(1, frac + 1e-6), t: frame + dur });
        }
      });
      ev.sort((a, b) => (a.f - b.f) || (a.t - b.t));

      const keys = [{ f: 0, t: f0 }, ...ev, { f: 1, t: f1 }];
      const idxAtFrac = (frac) => {
        const target = S[i0] + frac * L;
        let lo = i0, hi = i1;
        while (lo < hi) {
          const md = (lo + hi) >> 1;
          if (S[md] < target) lo = md + 1; else hi = md;
        }
        return lo;
      };

      if (markCurve === 'track' && keys.length >= 3) {
        // Build monotone C1 frame-at-weight track via T3.mv.track (x = cumulative weight, value = frame t)
        const trackKeys = [];
        let lastX = -1;
        for (let k = 0; k < keys.length; k++) {
          const ik = idxAtFrac(keys[k].f);
          let cx = cum[ik - i0] / totalCum;
          if (cx <= lastX) cx = lastX + 1e-6;
          lastX = cx;
          trackKeys.push({ f: cx * 1000, x: keys[k].t });
        }
        for (let i = i0; i <= i1; i++) {
          const u = (cum[i - i0] / totalCum) * 1000;
          T[i] = MV.track(u, { keys: trackKeys }).x;
        }
      } else {
        for (let k = 0; k < keys.length - 1; k++) {
          const a = keys[k], b = keys[k + 1];
          const ia = idxAtFrac(a.f), ib = idxAtFrac(b.f);
          const ca = cum[ia - i0], cb = cum[ib - i0];
          for (let i = ia; i <= ib; i++) {
            T[i] = cb > ca ? lerp(a.t, b.t, (cum[i - i0] - ca) / (cb - ca)) : b.t;
          }
          if (ib === ia) {
            T[ia] = a.t;
            if (ib + 1 <= i1) T[ib + 1] = Math.max(T[ib + 1], b.t);
          }
        }
      }
      T[i0] = f0;
      T[i1] = f1;
    });

    for (let i = 1; i < N; i++) {
      if (T[i] < T[i - 1]) T[i] = T[i - 1];
    }

    // Speed in px/second (smoothed across ±12 samples so pressure tapers silk-smoothly across marks & corners)
    const rawV = new Float64Array(N);
    for (let i = 1; i < N - 1; i++) {
      const df = T[i + 1] - T[i - 1];
      rawV[i] = df > 1e-6 ? ((S[i + 1] - S[i - 1]) / df) * fps : 0;
    }
    rawV[0] = rawV[1];
    rawV[N - 1] = rawV[N - 2];

    const V = new Float64Array(N);
    const vRad = 12;
    for (let i = 0; i < N; i++) {
      let acc = 0, wSum = 0;
      for (let k = -vRad; k <= vRad; k++) {
        const q = i + k;
        if (q >= 0 && q < N) {
          const wt = 1 - Math.abs(k) / (vRad + 1);
          acc += rawV[q] * wt;
          wSum += wt;
        }
      }
      V[i] = wSum > 0 ? acc / wSum : rawV[i];
    }

    // Precompute style, subtle wobble/tremor, width & RGB
    const W0 = new Float64Array(N);
    const DRY = new Float64Array(N);
    const COL = new Array(N);
    const DX = Float64Array.from(X);
    const DY = Float64Array.from(Y);

    for (let i = 0; i < N; i++) {
      const sg = segs[SEG[i]];
      const segBase = sg.baseWidth != null ? +sg.baseWidth : (sg.width != null ? +sg.width : baseWidth);
      W0[i] = segBase * hScale;
      DRY[i] = sg.dry == null ? 0 : clamp(+sg.dry, 0, 1);
      COL[i] = parseRGB(sg.color || '#1d1a17');
      const tr = sg.tremor == null ? 0 : +sg.tremor;
      const wb = sg.wobble == null ? 0 : +sg.wobble;
      if ((tr > 0 || wb > 0) && i > 0 && i < N - 1) {
        const dx = X[i + 1] - X[i - 1], dy = Y[i + 1] - Y[i - 1];
        const l = Math.hypot(dx, dy) || 1;
        const nx = -dy / l, ny = dx / l;
        const s = S[i];
        const disp = tr * ((vnoise1(s / 5.5 + seed) - 0.5) * 1.6) + wb * ((vnoise1(s / 24 + seed * 7) - 0.5) * 2.4);
        DX[i] += nx * disp;
        DY[i] += ny * disp;
      }
    }

    // Smooth base width across ±40 px joins
    const WS = new Float64Array(N);
    let accW = 0, loW = 0, hiW = -1;
    const smoothSpan = 40 * hScale;
    for (let i = 0; i < N; i++) {
      while (hiW < N - 1 && S[hiW + 1] <= S[i] + smoothSpan) accW += W0[++hiW];
      while (S[loW] < S[i] - smoothSpan) accW -= W0[loW++];
      WS[i] = accW / Math.max(1, hiW - loW + 1);
    }

    const WID = new Float64Array(N);
    const PRESSURE = new Float64Array(N);
    for (let i = 0; i < N; i++) {
      const vNorm = V[i] / hScale;
      const pr = 0.66 + 0.8 * Math.exp(-vNorm / 300);
      PRESSURE[i] = pr;
      WID[i] = WS[i] * pr;
    }

    return Object.freeze({
      __thread: true,
      N,
      X: DX,
      Y: DY,
      rawX: Float64Array.from(X),
      rawY: Float64Array.from(Y),
      S,
      T,
      V,
      TURN,
      WID,
      PRESSURE,
      DRY,
      COL,
      SEG,
      fps,
      seed,
      baseWidth,
      refHeight,
      totalLength: S[N - 1],
      startFrame: T[0],
      endFrame: T[N - 1],
    });
  }

  function headIndexAt(P, f) {
    const { T, N } = P;
    if (f <= T[0]) return 0;
    if (f >= T[N - 1]) return N - 1;
    let lo = 0, hi = N - 1;
    while (lo < hi - 1) {
      const md = (lo + hi) >> 1;
      if (T[md] <= f) lo = md; else hi = md;
    }
    const dt = T[hi] - T[lo];
    return lo + (dt > 1e-9 ? (f - T[lo]) / dt : 1);
  }

  function at(path, f) {
    if (!path || !path.__thread) throw err('at: pass a ThreadPath returned by T3.fx.thread.build');
    if (!Number.isFinite(f)) throw err('at: f must be a finite frame number');
    const h = headIndexAt(path, f);
    const i = Math.min(path.N - 1, Math.floor(h));
    const j = Math.min(path.N - 1, i + 1);
    const u = h - i;
    const x = lerp(path.X[i], path.X[j], u);
    const y = lerp(path.Y[i], path.Y[j], u);
    const ia = Math.max(0, i - 3), ib = Math.min(path.N - 1, j + 3);
    const dx = path.X[ib] - path.X[ia], dy = path.Y[ib] - path.Y[ia];
    const dl = Math.hypot(dx, dy) || 1;
    const speed = lerp(path.V[i], path.V[j], u);
    const width = lerp(path.WID[i], path.WID[j], u);
    const arcS = lerp(path.S[i], path.S[j], u);
    return {
      head: h,
      x,
      y,
      dx: dx / dl,
      dy: dy / dl,
      angle: Math.atan2(dy, dx) * RAD2DEG,
      speed,
      width,
      pressure: lerp(path.PRESSURE[i], path.PRESSURE[j], u),
      arcLength: arcS,
      progress: path.totalLength > 0 ? arcS / path.totalLength : 0,
      segIndex: path.SEG[i],
    };
  }

  function draw(ctx, path, f, opts = {}) {
    if (!ctx || typeof ctx.save !== 'function') throw err('draw: ctx must be a 2D canvas context');
    if (!path || !path.__thread) throw err('draw: pass a ThreadPath returned by T3.fx.thread.build');
    if (!Number.isFinite(f)) throw err('draw: f must be a finite frame number');

    const head = headIndexAt(path, f);
    const n = Math.min(path.N - 1, Math.floor(head));
    if (n < 1 && head <= 1e-4) return at(path, f);

    const frac = head - n;
    const mapFn = typeof opts.map === 'function' ? opts.map : null;
    const zoom = opts.zoom == null ? 1 : +opts.zoom;
    const R = rs();
    const cvH = ctx.canvas && ctx.canvas.height > 0 ? (ctx.canvas.height / R) : path.refHeight;
    const hRatio = opts.scaleByHeight === false ? 1 : (cvH / path.refHeight);
    const bwRatio = opts.baseWidth != null ? (+opts.baseWidth / path.baseWidth) : 1;
    const widthScale = (opts.widthScale == null ? 1 : +opts.widthScale) * hRatio * bwRatio * Math.max(zoom, 0.75);
    const bleed = opts.bleed == null ? 0.22 : clamp(+opts.bleed, 0, 1);
    const pool = opts.pool !== false;

    const X = path.X, Y = path.Y, WID = path.WID, COL = path.COL, DRY = path.DRY;
    const sx = new Float32Array(n + 2);
    const sy = new Float32Array(n + 2);
    for (let i = 0; i <= n; i++) {
      if (mapFn) { const p = mapFn(X[i], Y[i]); sx[i] = p[0]; sy[i] = p[1]; }
      else { sx[i] = X[i]; sy[i] = Y[i]; }
    }
    let m = n;
    if (frac > 1e-4 && n + 1 < path.N) {
      const hx = lerp(X[n], X[n + 1], frac), hy = lerp(Y[n], Y[n + 1], frac);
      if (mapFn) { const p = mapFn(hx, hy); sx[n + 1] = p[0]; sy[n + 1] = p[1]; }
      else { sx[n + 1] = hx; sy[n + 1] = hy; }
      m = n + 1;
    }
    if (m < 1) return at(path, f);

    const idx = (i) => Math.min(i, n);
    const nx = new Float32Array(m + 1);
    const ny = new Float32Array(m + 1);
    for (let i = 0; i <= m; i++) {
      const a = Math.max(0, i - 1), b = Math.min(m, i + 1);
      const dx = sx[b] - sx[a], dy = sy[b] - sy[a];
      const l = Math.hypot(dx, dy) || 1;
      nx[i] = -dy / l;
      ny[i] = dx / l;
    }

    const Wd = ctx.canvas.width / R, Ht = ctx.canvas.height / R, mg = 80;
    const vis = new Uint8Array(m + 1);
    for (let i = 0; i <= m; i++) {
      vis[i] = (sx[i] > -mg && sx[i] < Wd + mg && sy[i] > -mg && sy[i] < Ht + mg) ? 1 : 0;
    }

    const wAt = (i, sc) => {
      let w = WID[idx(i)] * widthScale * sc;
      const back = (m - i) * 0.6;
      if (back < 3) w *= 0.75 + 0.25 * (back / 3);
      return Math.max(w, 0.6);
    };

    const rgbStr = (c) => `rgb(${c[0] | 0},${c[1] | 0},${c[2] | 0})`;

    const buildRuns = (strand) => {
      const out = [];
      let cur = null;
      for (let i = 0; i <= m; i++) {
        const ii = idx(i);
        let on = !!(vis[i] || (i > 0 && vis[i - 1]) || (i < m && vis[i + 1]));
        const dryAmt = opts.allDry ? Math.max(0.35, DRY[ii]) : DRY[ii];
        if (on && dryAmt > 0 && strand == null) {
          const g = vnoise1(path.S[ii] / 23 + 3.7 + path.seed) * 0.7 + vnoise1(path.S[ii] / 7 + 9) * 0.3;
          if (g < dryAmt * 0.36) on = false;
        }
        if (on && strand != null) {
          if (dryAmt <= 0) on = false;
          else {
            const g = vnoise1(path.S[ii] / (9 + strand * 3) + strand * 17.3 + path.seed);
            if (g < 0.2 + dryAmt * 0.35) on = false;
          }
        }
        const ck = COL[ii];
        const key = ((ck[0] >> 2) << 12) | ((ck[1] >> 2) << 6) | (ck[2] >> 2);
        if (!on) { if (cur) { out.push(cur); cur = null; } continue; }
        if (!cur) cur = { a: i, b: i, key };
        else if (key !== cur.key) { cur.b = i; out.push(cur); cur = { a: i, b: i, key }; }
        else cur.b = i;
      }
      if (cur) out.push(cur);
      return out;
    };

    const fillRun = (r, sc, offset) => {
      if (r.b <= r.a) return;
      ctx.fillStyle = rgbStr(COL[idx(r.a)]);
      ctx.beginPath();
      for (let i = r.a; i <= r.b; i++) {
        const w = wAt(i, sc) * 0.5;
        const o = offset ? offset * wAt(i, 1) : 0;
        const px = sx[i] + nx[i] * (w + o), py = sy[i] + ny[i] * (w + o);
        if (i === r.a) ctx.moveTo(px, py); else ctx.lineTo(px, py);
      }
      for (let i = r.b; i >= r.a; i--) {
        const w = wAt(i, sc) * 0.5;
        const o = offset ? offset * wAt(i, 1) : 0;
        ctx.lineTo(sx[i] - nx[i] * (w - o), sy[i] - ny[i] * (w - o));
      }
      ctx.closePath();
      ctx.fill();
      for (const endI of [r.a, r.b]) {
        const w = wAt(endI, sc) * 0.5;
        const o = offset ? offset * wAt(endI, 1) : 0;
        ctx.beginPath();
        ctx.arc(sx[endI] + nx[endI] * o, sy[endI] + ny[endI] * o, w, 0, Math.PI * 2);
        ctx.fill();
      }
    };

    const R0 = buildRuns(null);
    ctx.save();
    const baseAlpha = ctx.globalAlpha;

    // 1. Soft paper bleed edge
    if (bleed > 0) {
      ctx.globalAlpha = baseAlpha * bleed;
      for (const r of R0) fillRun(r, 1.48, 0);
      ctx.globalAlpha = baseAlpha;
    }

    // 2. Solid variable-width core ribbon
    for (const r of R0) fillRun(r, 1.0, 0);

    // 3. Dry-brush bristle tracks through feibai breaks
    if (opts.allDry || path.DRY[idx(m)] > 0) {
      const offs = [-0.32, 0.05, 0.36];
      for (let s = 0; s < 3; s++) {
        const rs = buildRuns(s);
        for (const r of rs) fillRun(r, 0.28, offs[s]);
      }
    }

    // 4. Slow-point ink pooling
    if (pool) {
      for (let i = 0; i <= n; i += 3) {
        if (!vis[i] || path.V[i] > 45) continue;
        const w = WID[i] * widthScale * (0.58 + 0.28 * (1 - path.V[i] / 45));
        ctx.fillStyle = rgbStr(COL[i]);
        ctx.beginPath();
        ctx.arc(sx[i], sy[i], w, 0, Math.PI * 2);
        ctx.fill();
      }
    }

    ctx.restore();
    return at(path, f);
  }

  function followCam(path, f, opts = {}) {
    if (!path || !path.__thread) throw err('followCam: pass a ThreadPath returned by T3.fx.thread.build');
    if (!Number.isFinite(f)) throw err('followCam: f must be a finite frame number');
    const keysCount = Math.max(3, Math.round(opts.keysCount == null ? 24 : +opts.keysCount));
    const zoom = opts.zoom == null ? 1 : +opts.zoom;
    const lead = opts.lead == null ? 0 : +opts.lead;
    const f0 = path.startFrame, f1 = path.endFrame;
    const keys = [];
    for (let i = 0; i < keysCount; i++) {
      const fk = lerp(f0, f1, i / (keysCount - 1));
      const p = at(path, fk);
      keys.push({ f: fk, x: p.x + p.dx * lead, y: p.y + p.dy * lead, s: zoom });
    }
    const pose = MV.track(f, { keys });
    return { x: pose.x, y: pose.y, zoom: pose.s };
  }

  const threadApi = Object.freeze({
    sampleD,
    connector,
    build,
    at,
    draw,
    followCam,
  });

  const nextFx = Object.create(Object.getPrototypeOf(prevFx), Object.getOwnPropertyDescriptors(prevFx));
  nextFx.thread = threadApi;
  T3.fx = Object.freeze(nextFx);

  if (registry && Array.isArray(registry.modules)) registry.modules.push('thread');
})();
