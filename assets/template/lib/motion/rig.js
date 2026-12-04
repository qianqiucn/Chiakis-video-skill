/* lib/motion/rig.js — analytic 2-bone 2D puppet IK and height-linked card drop-shadow (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: her.ik
 *   Index: references/motion-library.md; layered puppet rules: references/style-grammar.md §6d.
 *
 * API (defaults shown):
 *   T3.her.ik(shoulder, target, L1, L2, bend = 1)
 *       her.ik: analytic 2-bone law-of-cosines IK from `shoulder` ([sx, sy] or { x, y }) toward `target` ([tx, ty] or { x, y })
 *       with upper-arm length `L1` (>0), forearm length `L2` (>0), and elbow side `bend` (+1 or -1). When `target` is beyond
 *       `L1 + L2`, stretches straight toward `target` (`stretched: true`, `upperAngle === foreAngle`). Returns
 *       `{ elbow, hand, E, H, upperAngle, foreAngle, ua, fa, upperDeg, foreDeg, dist, reach, stretched }`.
 *   T3.her.liftShadow(lift = 0, { landed = [3, 4], airborne = [33, 45], blurLanded = 3, blurAirborne = 33,
 *                                 alphaLanded = 0.5, alphaAirborne = 0.32, liftScale = 0.08, zoom = 1, rgb = [30, 20, 10] } = {})
 *       Height-linked drop-shadow geometry for paper/card cutouts (`lift = 0` landed: 3..4 px offset; `lift = 1` airborne:
 *       33..45 px offset). Returns `{ offsetX, offsetY, blur, alpha, scale, color }`.
 *   T3.her.withLiftShadow(ctx, lift, drawFn, opts = {})
 *       Applies `liftShadow(lift, opts)` onto `ctx`, invokes `drawFn(ctx, shadow)`, and restores `ctx` cleanly.
 *
 * Units: coordinates/L1/L2/offsets/blur in px, upperDeg/foreDeg in degrees, upperAngle/foreAngle/ua/fa in radians, lift 0..1.
 * Load order: engine.js, ez.js, moves.js, her2d.js, then this module.
 * Cost per frame at 1920 x 1080: ik ~0.002 ms; liftShadow ~0.002 ms (pure closed-form trigonometry).
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_rig.mjs, assets/examples/tools/test_r6_b1_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/rig.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, HER = T3 && T3.her;
  if (!T3 || !HER || typeof HER.eyes !== 'function') {
    throw err('engine.js and her2d.js are required; load them before rig.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('rig')) {
    throw err('module "rig" is already registered; load lib/motion/rig.js only once');
  }
  for (const k of ['ik', 'liftShadow', 'withLiftShadow']) {
    if (k in HER) throw err(`T3.her.${k} already exists; remove conflicting definition before loading rig.js`);
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const RAD2DEG = 180 / Math.PI;
  const rs = () => (window.T3 && T3.RS) || 1;
  const rpx = (v) => (window.T3 && T3.rs ? T3.rs(v) : v * rs());

  function readPt(p, name, api) {
    if (Array.isArray(p) && p.length >= 2) {
      const x = +p[0], y = +p[1];
      if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
    } else if (p && typeof p === 'object') {
      const x = +p.x, y = +p.y;
      if (Number.isFinite(x) && Number.isFinite(y)) return [x, y];
    }
    throw err(`${api}: ${name} must be [x, y] or { x, y } with finite coordinates`);
  }

  function ik(shoulder, target, L1, L2, bend = 1) {
    const S = readPt(shoulder, 'shoulder', 'ik');
    const Tg = readPt(target, 'target', 'ik');
    const l1 = +L1, l2 = +L2;
    if (!Number.isFinite(l1) || l1 <= 0 || !Number.isFinite(l2) || l2 <= 0) {
      throw err('ik: L1 and L2 must be positive finite bone lengths');
    }
    if (!Number.isFinite(+bend)) throw err('ik: bend must be a finite number (+1 or -1)');
    const sgn = +bend < 0 ? -1 : 1;

    const dx = Tg[0] - S[0], dy = Tg[1] - S[1];
    const dist = Math.hypot(dx, dy);
    const baseAngle = dist > 1e-9 ? Math.atan2(dy, dx) : 0;
    const maxReach = l1 + l2;
    const minReach = Math.abs(l1 - l2) + 1e-6;
    const stretched = dist >= maxReach - 1e-6;
    const reach = stretched ? maxReach : Math.max(minReach, dist);

    const cosShoulder = stretched
      ? 1
      : clamp((l1 * l1 + reach * reach - l2 * l2) / (2 * l1 * reach), -1, 1);
    const ua = baseAngle + sgn * Math.acos(cosShoulder);
    const ex = S[0] + l1 * Math.cos(ua);
    const ey = S[1] + l1 * Math.sin(ua);
    const hx = S[0] + reach * Math.cos(baseAngle);
    const hy = S[1] + reach * Math.sin(baseAngle);
    const fa = stretched ? baseAngle : Math.atan2(hy - ey, hx - ex);

    const elbow = [ex, ey];
    const hand = [hx, hy];
    return {
      elbow,
      hand,
      E: elbow,
      H: hand,
      upperAngle: ua,
      foreAngle: fa,
      ua,
      fa,
      upperDeg: ua * RAD2DEG,
      foreDeg: fa * RAD2DEG,
      dist,
      reach,
      stretched,
    };
  }

  function liftShadow(lift = 0, opts = {}) {
    if (!Number.isFinite(+lift)) throw err('liftShadow: lift must be a finite number (0 = landed, 1 = airborne)');
    const h = clamp(+lift, 0, 1.5);
    const landed = Array.isArray(opts.landed) && opts.landed.length >= 2 ? opts.landed : [3, 4];
    const airborne = Array.isArray(opts.airborne) && opts.airborne.length >= 2 ? opts.airborne : [33, 45];
    const blurLanded = opts.blurLanded == null ? 3 : +opts.blurLanded;
    const blurAirborne = opts.blurAirborne == null ? 33 : +opts.blurAirborne;
    const alphaLanded = opts.alphaLanded == null ? 0.50 : +opts.alphaLanded;
    const alphaAirborne = opts.alphaAirborne == null ? 0.32 : +opts.alphaAirborne;
    const liftScale = opts.liftScale == null ? 0.08 : +opts.liftScale;
    const zoom = opts.zoom == null ? 1 : +opts.zoom;
    if (!Number.isFinite(zoom) || zoom <= 0) throw err('liftShadow: zoom must be > 0');
    const rgb = Array.isArray(opts.rgb) && opts.rgb.length >= 3 ? opts.rgb : [30, 20, 10];

    const offsetX = (landed[0] + (airborne[0] - landed[0]) * h) * zoom;
    const offsetY = (landed[1] + (airborne[1] - landed[1]) * h) * zoom;
    const blur = Math.max(0, (blurLanded + (blurAirborne - blurLanded) * h) * zoom);
    const alpha = clamp(alphaLanded + (alphaAirborne - alphaLanded) * clamp(h, 0, 1), 0, 1);
    const scale = 1 + liftScale * h;
    const color = `rgba(${rgb[0] | 0},${rgb[1] | 0},${rgb[2] | 0},${alpha.toFixed(4)})`;
    return { offsetX, offsetY, blur, alpha, scale, color };
  }

  function withLiftShadow(ctx, lift, drawFn, opts = {}) {
    if (!ctx || typeof ctx.save !== 'function') throw err('withLiftShadow: ctx must be a 2D canvas context');
    if (typeof drawFn !== 'function') throw err('withLiftShadow: drawFn callback is required');
    const sh = liftShadow(lift, opts);
    const prevSC = ctx.shadowColor, prevSB = ctx.shadowBlur, prevSX = ctx.shadowOffsetX, prevSY = ctx.shadowOffsetY;
    ctx.save();
    ctx.shadowColor = sh.color;
    ctx.shadowBlur = rpx(sh.blur);
    ctx.shadowOffsetX = rpx(sh.offsetX);
    ctx.shadowOffsetY = rpx(sh.offsetY);
    try {
      drawFn(ctx, sh);
    } finally {
      ctx.restore();
      ctx.shadowColor = prevSC;
      ctx.shadowBlur = prevSB;
      ctx.shadowOffsetX = prevSX;
      ctx.shadowOffsetY = prevSY;
    }
    return sh;
  }

  const nextHer = Object.create(Object.getPrototypeOf(HER), Object.getOwnPropertyDescriptors(HER));
  nextHer.ik = ik;
  nextHer.liftShadow = liftShadow;
  nextHer.withLiftShadow = withLiftShadow;
  T3.her = Object.freeze(nextHer);

  if (registry && Array.isArray(registry.modules)) registry.modules.push('rig');
})();
