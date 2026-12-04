/* lib/motion/boil.js — 3-drawing 12 fps screen-space cartoon line boil built on T3.twos (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: fx.boil
 *   Index: references/motion-library.md; reuses `T3.twos` (`time.twos` in lib/motion/timing.js).
 *
 * API (defaults shown):
 *   T3.fx.boilIndex(f, { anchor = 0, drawings = 3, rate = 12, fps } = {}) -> 0 | 1 | 2
 *       Steps frame `f` on twos (`T3.twos(f, anchor, { n })` when `timing.js` is loaded) and cycles across `drawings`
 *       (default `3` drawings at `12` fps).
 *   T3.fx.boilPoints(pts, f, { closed = true, amp = 1.2, maxDisp = 2, step = 7, seed = 1, anchor = 0,
 *                              drawings = 3, rate = 12, matrix = null, fps } = {}) -> [[sx, sy], ...]
 *       Transforms `pts` into screen space via `matrix` (`[a,b,c,d,e,f]` or 2D context transform), resamples every
 *       `step` (`~7 px`) along screen arc length, and displaces normals by `<= maxDisp` (`1..2 px`) using deterministic
 *       low-frequency noise seeded by `(seed, boilIndex)` (`styles/rubber-hose/demo/toon.js` `toScreen` + `boilPts`).
 *   T3.fx.boil(ctx, pts, f, { closed = true, fill = null, stroke = '#0e0d0c', lineWidth = 4.5, amp = 1.2,
 *                             maxDisp = 2, step = 7, seed = 1, anchor = 0, drawings = 3, rate = 12,
 *                             shade = null, fps } = {}) -> [[sx, sy], ...]
 *       Transforms `pts` by `ctx`'s current affine matrix, resets to screen space so `lineWidth` stays constant across
 *       camera zooms, fills/shades/strokes the boiled contour, and restores `ctx` state cleanly.
 *
 * Units: f/anchor in frames, amp/maxDisp/step/lineWidth in screen px, rate/fps in Hz.
 * Load order: engine.js, ez.js, timing.js (T3.twos), then this module.
 * Cost per frame at 1920 x 1080: ~0.18 ms for a typical 10-shape cartoon rig.
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_boil.mjs, assets/examples/tools/test_r6_b3_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/boil.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3;
  if (!T3) {
    throw err('engine.js is required; load it before boil.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('boil')) {
    throw err('module "boil" is already registered; load lib/motion/boil.js only once');
  }
  const prevFx = T3.fx || {};
  for (const k of ['boilIndex', 'boilPoints', 'boil']) {
    if (k in prevFx) throw err(`T3.fx.${k} already exists; remove conflicting definition before loading boil.js`);
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rs = () => (window.T3 && T3.RS) || 1;
  const setBase = (c) => (window.T3 && T3.baseTransform ? T3.baseTransform(c) : c.setTransform(rs(), 0, 0, rs(), 0, 0));

  function resolveFps(fpsOpt) {
    const v = fpsOpt != null ? +fpsOpt : (typeof T3.FPS === 'number' && T3.FPS > 0 ? T3.FPS : 24);
    if (!Number.isFinite(v) || v <= 0) throw err('fps must be a positive number');
    return v;
  }

  function hash1(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  function vnoise1(x) {
    const i = Math.floor(x), f = x - i;
    const u = f * f * (3 - 2 * f);
    return lerp(hash1(i), hash1(i + 1), u);
  }

  function boilIndex(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('boilIndex: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const rate = opts.rate == null ? 12 : +opts.rate;
    const drawings = Math.max(1, Math.round(opts.drawings == null ? 3 : +opts.drawings));
    if (!(rate > 0)) throw err('boilIndex: rate must be > 0');
    const anchor = opts.anchor == null ? 0 : +opts.anchor;
    const nStep = Math.max(1, Math.round(fps / rate));

    let steppedFrame;
    if (typeof T3.twos === 'function' && f >= anchor) {
      steppedFrame = T3.twos(f, anchor, { n: nStep });
    } else {
      steppedFrame = anchor + Math.floor((f - anchor) / nStep) * nStep;
    }
    const stepIdx = Math.floor((steppedFrame - anchor) / nStep + 1e-6);
    return ((stepIdx % drawings) + drawings) % drawings;
  }

  function applyMat(pt, m) {
    if (!m) return [+pt[0], +pt[1]];
    if (Array.isArray(m)) return [m[0] * pt[0] + m[2] * pt[1] + m[4], m[1] * pt[0] + m[3] * pt[1] + m[5]];
    return [m.a * pt[0] + m.c * pt[1] + m.e, m.b * pt[0] + m.d * pt[1] + m.f];
  }

  function toScreenResampled(pts, closed, step, m) {
    const s = pts.map((p) => applyMat(p, m));
    if (s.length < 2) return s;
    const out = [s[0]];
    let acc = 0;
    const count = closed ? s.length : s.length - 1;
    for (let i = 0; i < count; i++) {
      const a = s[i], b = s[(i + 1) % s.length];
      const d = Math.hypot(b[0] - a[0], b[1] - a[1]);
      if (d <= 1e-6) continue;
      let pos = step - acc;
      while (pos < d) {
        const u = pos / d;
        out.push([a[0] + (b[0] - a[0]) * u, a[1] + (b[1] - a[1]) * u]);
        pos += step;
      }
      acc = d - (pos - step);
    }
    if (!closed) {
      const last = s[s.length - 1];
      const tail = out[out.length - 1];
      if (Math.hypot(last[0] - tail[0], last[1] - tail[1]) > 0.5) out.push(last);
    }
    return out;
  }

  function boilPoints(pts, f, opts = {}) {
    if (!Array.isArray(pts) || pts.length < 2) {
      throw err('boilPoints: pts must be an array of at least 2 [x, y] points');
    }
    const closed = opts.closed !== false;
    const step = Math.max(2, opts.step == null ? 7 : +opts.step);
    const maxDisp = Math.max(0, opts.maxDisp == null ? 2 : +opts.maxDisp);
    const amp = clamp(opts.amp == null ? 1.2 : +opts.amp, 0, maxDisp);
    const baseSeed = opts.seed == null ? 1 : +opts.seed;
    const bIdx = boilIndex(f, opts);

    const s = toScreenResampled(pts, closed, step, opts.matrix || null);
    if (amp <= 0 || s.length < 3) return s;

    const n = s.length;
    const L = n * step;
    const seed = hash1(baseSeed * 1.37 + 3) * 90 + bIdx * 23.7;
    const out = new Array(n);

    for (let i = 0; i < n; i++) {
      const p = s[i];
      const ia = closed ? s[(i - 1 + n) % n] : s[Math.max(0, i - 1)];
      const ib = closed ? s[(i + 1) % n] : s[Math.min(n - 1, i + 1)];
      let nx = -(ib[1] - ia[1]), ny = ib[0] - ia[0];
      const l = Math.hypot(nx, ny) || 1;
      nx /= l; ny /= l;

      const x = (i * step) / 38;
      let v = vnoise1(x + seed) * 2 - 1;
      if (closed) {
        const w = i / n;
        v = lerp(v, vnoise1(x - L / 38 + seed) * 2 - 1, w);
      }
      const v2 = vnoise1(x * 2.3 + seed * 1.7 + 50) * 2 - 1;
      // Open-curve endpoints stay pinned more tightly so limb joints don't detach
      const endPin = !closed && (i === 0 || i === n - 1) ? 0.35 : 1;
      const d = clamp((v * 0.8 + v2 * 0.35) * amp * endPin, -maxDisp, maxDisp);
      out[i] = [p[0] + nx * d, p[1] + ny * d];
    }
    return out;
  }

  function tracePts(ctx, pts, closed) {
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    if (closed) ctx.closePath();
  }

  function boil(ctx, pts, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('boil: ctx must be a 2D canvas context');
    const R = rs();
    const closed = opts.closed !== false;
    let mat = opts.matrix || (typeof ctx.getTransform === 'function' ? ctx.getTransform() : null);
    if (!opts.matrix && mat && R !== 1) {
      mat = Array.isArray(mat)
        ? [mat[0] / R, mat[1] / R, mat[2] / R, mat[3] / R, mat[4] / R, mat[5] / R]
        : [mat.a / R, mat.b / R, mat.c / R, mat.d / R, mat.e / R, mat.f / R];
    }
    const screenPts = boilPoints(pts, f, Object.assign({}, opts, { closed, matrix: mat }));
    if (screenPts.length < 2) return screenPts;

    ctx.save();
    setBase(ctx);
    if (opts.alpha != null) ctx.globalAlpha *= clamp(+opts.alpha, 0, 1);

    if (opts.fill && closed) {
      tracePts(ctx, screenPts, true);
      ctx.fillStyle = opts.fill;
      ctx.fill();
    }
    if (typeof opts.shade === 'function' && closed) {
      ctx.save();
      tracePts(ctx, screenPts, true);
      ctx.clip();
      opts.shade(ctx, screenPts);
      ctx.restore();
    }
    if (opts.stroke !== false && opts.stroke !== null) {
      tracePts(ctx, screenPts, closed);
      ctx.lineWidth = opts.lineWidth == null ? 4.5 : +opts.lineWidth;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';
      ctx.strokeStyle = typeof opts.stroke === 'string' ? opts.stroke : '#0e0d0c';
      ctx.stroke();
    }
    ctx.restore();
    return screenPts;
  }

  T3.fx = Object.freeze(Object.assign({}, prevFx, {
    boilIndex,
    boilPoints,
    boil,
  }));

  if (registry && Array.isArray(registry.modules)) {
    registry.modules.push('boil');
  }
})();
