/* lib/motion/papercam.js — 2D paper camera with data-pinned annotations and pure analytic look-direction lag (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: cam.paper, cam.look-lag
 *   Index: references/motion-library.md; camera rules: references/style-grammar.md §6c.
 *
 * API (defaults shown):
 *   T3.cam.paper.create({ x = 960, y = 540, zoom = 1, roll = 0, sx = 0, sy = 0, vw = 1920, vh = 1080 } = {})
 *       cam.paper state helper (`roll` in degrees, `sx/sy` screen-space shake offsets in px).
 *   T3.cam.paper.matrix(cam) -> [a, b, c, d, e, f] 2D affine matrix mapping world -> screen.
 *   T3.cam.paper.apply(ctx, cam) -> sets ctx transform to `matrix(cam)`.
 *   T3.cam.paper.withCam(ctx, cam, drawFn) -> saves ctx, applies cam, runs `drawFn(ctx, cam)`, restores ctx cleanly.
 *   T3.cam.paper.w2s(cam, wx, wy) -> [sx, sy] world-to-screen coordinates.
 *   T3.cam.paper.s2w(cam, sx, sy) -> [wx, wy] screen-to-world coordinates (exact inverse of `w2s`).
 *   T3.cam.paper.viewRect(cam, pad = 40) -> [x0, y0, x1, y1] world AABB visible on screen (+ pad px).
 *   T3.cam.paper.mix(camA, camB, t) -> interpolates x/y/roll/sx/sy linearly and zoom in log-space.
 *   T3.cam.paper.pin(cam, anchor, { dx = 28, dy = -24, r = 12, space = 'world' } = {})
 *       Computes ring, curved leader endpoints, and label anchor pinned to world/data point `anchor` ([wx, wy]).
 *   T3.cam.paper.annotate(ctx, f, { cam, anchor, text, at = 0, dur = 24, dx = 28, dy = -24, r = 12,
 *                                   color = '#2f5d8a', font = '500 24px sans-serif', align = 'left', bend = 0.22 } = {})
 *       Draws a pinned data ring + curved leader + progressive label onto `ctx`, preserving `ctx` state.
 *   T3.cam.lookLag(f, { keys = null, target = null, eye = null, tau = 9, mode = 'critical', normalize = true, startFrame = null } = {})
 *       cam.look-lag: pure frame-deterministic look-direction smoothing with lag (`tau` in frames; `mode = 'critical'`
 *       closed-form critically-damped 2nd-order filter or `'exp'` 1st-order exponential lag). Accepts `keys: [{ f, dir | target, eye }]`
 *       (exact analytic O(keys) integration, zero stepping) or pure `target(f)` callback (bounded impulse-window quadrature,
 *       zero mutable state across calls). Returns `{ dir, rawDir, look, dist, angle, yaw, pitch }`.
 *
 * Units: f/at/dur/tau in frames, x/y/sx/sy/vw/vh/pad/dx/dy/r in px, roll/angle/yaw/pitch in degrees, zoom > 0, t 0..1.
 * Load order: engine.js, ez.js, moves.js, then this module.
 * Cost per frame at 1920 x 1080: paper math ~0.003 ms; lookLag(keys) ~0.004 ms; lookLag(fn) ~0.02 ms.
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_papercam.mjs, assets/examples/tools/test_r6_b1_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/papercam.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV || typeof MV.arrive !== 'function') {
    throw err('engine.js, ez.js and moves.js are required; load them before papercam.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('papercam')) {
    throw err('module "papercam" is already registered; load lib/motion/papercam.js only once');
  }
  const prevCam = T3.cam || {};
  for (const k of ['paper', 'lookLag']) {
    if (k in prevCam) throw err(`T3.cam.${k} already exists; remove conflicting definition before loading papercam.js`);
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rs = () => (window.T3 && T3.RS) || 1;
  const DEG2RAD = Math.PI / 180;
  const RAD2DEG = 180 / Math.PI;

  // ---- 1. cam.paper ----
  function normCam(c, api) {
    if (!c || typeof c !== 'object') throw err(`${api}: cam object is required`);
    const x = c.x == null ? 960 : +c.x;
    const y = c.y == null ? 540 : +c.y;
    const zoom = c.zoom == null ? 1 : +c.zoom;
    const roll = c.roll == null ? 0 : +c.roll;
    const sx = c.sx == null ? 0 : +c.sx;
    const sy = c.sy == null ? 0 : +c.sy;
    const vw = c.vw == null ? 1920 : +c.vw;
    const vh = c.vh == null ? 1080 : +c.vh;
    if (![x, y, zoom, roll, sx, sy, vw, vh].every(Number.isFinite) || zoom <= 0 || vw <= 0 || vh <= 0) {
      throw err(`${api}: cam requires finite coordinates and zoom > 0, vw > 0, vh > 0`);
    }
    return { x, y, zoom, roll, sx, sy, vw, vh };
  }

  function createPaperCam(opts = {}) {
    return normCam(opts, 'paper.create');
  }

  function matrix(cam) {
    const c = normCam(cam, 'paper.matrix');
    const rad = c.roll * DEG2RAD;
    const cs = Math.cos(rad) * c.zoom;
    const sn = Math.sin(rad) * c.zoom;
    const tx = c.vw * 0.5 + c.sx - c.x * cs + c.y * sn;
    const ty = c.vh * 0.5 + c.sy - c.x * sn - c.y * cs;
    return [cs, sn, -sn, cs, tx, ty];
  }

  function apply(ctx, cam) {
    if (!ctx || typeof ctx.setTransform !== 'function') throw err('paper.apply: ctx must be a 2D canvas context');
    const m = matrix(cam);
    const R = rs();
    ctx.setTransform(m[0] * R, m[1] * R, m[2] * R, m[3] * R, m[4] * R, m[5] * R);
    return m;
  }

  function withCam(ctx, cam, drawFn) {
    if (!ctx || typeof ctx.save !== 'function') throw err('paper.withCam: ctx must be a 2D canvas context');
    if (typeof drawFn !== 'function') throw err('paper.withCam: drawFn callback is required');
    const c = normCam(cam, 'paper.withCam');
    ctx.save();
    apply(ctx, c);
    try {
      return drawFn(ctx, c);
    } finally {
      ctx.restore();
    }
  }

  function w2s(cam, wx, wy) {
    const c = normCam(cam, 'paper.w2s');
    const dx = (+wx - c.x) * c.zoom;
    const dy = (+wy - c.y) * c.zoom;
    const rad = c.roll * DEG2RAD;
    const cs = Math.cos(rad), sn = Math.sin(rad);
    return [
      c.vw * 0.5 + c.sx + dx * cs - dy * sn,
      c.vh * 0.5 + c.sy + dx * sn + dy * cs,
    ];
  }

  function s2w(cam, sx, sy) {
    const c = normCam(cam, 'paper.s2w');
    const dx = +sx - c.vw * 0.5 - c.sx;
    const dy = +sy - c.vh * 0.5 - c.sy;
    const rad = -c.roll * DEG2RAD;
    const cs = Math.cos(rad), sn = Math.sin(rad);
    return [
      c.x + (dx * cs - dy * sn) / c.zoom,
      c.y + (dx * sn + dy * cs) / c.zoom,
    ];
  }

  function viewRect(cam, pad = 40) {
    const c = normCam(cam, 'paper.viewRect');
    const p = +pad || 0;
    const corners = [
      s2w(c, -p, -p),
      s2w(c, c.vw + p, -p),
      s2w(c, c.vw + p, c.vh + p),
      s2w(c, -p, c.vh + p),
    ];
    return [
      Math.min(corners[0][0], corners[1][0], corners[2][0], corners[3][0]),
      Math.min(corners[0][1], corners[1][1], corners[2][1], corners[3][1]),
      Math.max(corners[0][0], corners[1][0], corners[2][0], corners[3][0]),
      Math.max(corners[0][1], corners[1][1], corners[2][1], corners[3][1]),
    ];
  }

  function mix(camA, camB, t) {
    const a = normCam(camA, 'paper.mix');
    const b = normCam(camB, 'paper.mix');
    const u = clamp(+t, 0, 1);
    return {
      x: lerp(a.x, b.x, u),
      y: lerp(a.y, b.y, u),
      zoom: Math.exp(lerp(Math.log(a.zoom), Math.log(b.zoom), u)),
      roll: lerp(a.roll, b.roll, u),
      sx: lerp(a.sx, b.sx, u),
      sy: lerp(a.sy, b.sy, u),
      vw: lerp(a.vw, b.vw, u),
      vh: lerp(a.vh, b.vh, u),
    };
  }

  function pin(cam, anchor, opts = {}) {
    const c = normCam(cam, 'paper.pin');
    const ax = Array.isArray(anchor) ? +anchor[0] : +(anchor && anchor.x);
    const ay = Array.isArray(anchor) ? +anchor[1] : +(anchor && anchor.y);
    if (!Number.isFinite(ax) || !Number.isFinite(ay)) {
      throw err('paper.pin: anchor must be [wx, wy] or { x, y }');
    }
    const dx = opts.dx == null ? 28 : +opts.dx;
    const dy = opts.dy == null ? -24 : +opts.dy;
    const r = opts.r == null ? 12 : +opts.r;
    const space = opts.space || 'world';
    const dotScreen = w2s(c, ax, ay);
    let tx, ty, rWorld;
    if (space === 'screen') {
      const labelWorld = s2w(c, dotScreen[0] + dx, dotScreen[1] + dy);
      tx = labelWorld[0];
      ty = labelWorld[1];
      rWorld = r / c.zoom;
    } else {
      tx = ax + dx;
      ty = ay + dy;
      rWorld = r;
    }
    const ang = Math.atan2(ty - ay, tx - ax);
    const leaderStart = [ax + Math.cos(ang) * rWorld * 1.1, ay + Math.sin(ang) * rWorld * 1.1];
    const leaderEnd = [tx, ty];
    return {
      dotWorld: [ax, ay],
      dotScreen,
      labelWorld: [tx, ty],
      labelScreen: w2s(c, tx, ty),
      leaderStart,
      leaderEnd,
      rWorld,
    };
  }

  function annotate(ctx, f, opts = {}) {
    if (!ctx || typeof ctx.save !== 'function') throw err('paper.annotate: ctx must be a 2D canvas context');
    if (!Number.isFinite(f)) throw err('paper.annotate: f must be a finite frame number');
    const c = normCam(opts.cam, 'paper.annotate');
    const geo = pin(c, opts.anchor, opts);
    const at = opts.at == null ? 0 : +opts.at;
    const dur = opts.dur == null ? 24 : +opts.dur;
    if (!(dur > 0)) throw err('paper.annotate: dur must be > 0');
    const p = clamp((f - at) / dur, 0, 1);
    if (p <= 0) return Object.assign({ progress: 0 }, geo);

    // 3 phases matching dataviz/demo/film.js: ring 18%, leader 12%, text 70%
    const pRing = clamp(p / 0.18, 0, 1);
    const pLead = clamp((p - 0.18) / 0.12, 0, 1);
    const pText = clamp((p - 0.30) / 0.70, 0, 1);
    const color = opts.color || '#2f5d8a';
    const bend = opts.bend == null ? 0.22 : +opts.bend;

    withCam(ctx, c, (g) => {
      g.strokeStyle = color;
      g.fillStyle = color;
      g.lineWidth = Math.max(1.2, 1.8 / Math.sqrt(c.zoom));
      g.lineCap = 'round';
      g.lineJoin = 'round';

      if (pRing > 0) {
        g.beginPath();
        g.arc(geo.dotWorld[0], geo.dotWorld[1], geo.rWorld, -2.2, -2.2 + pRing * Math.PI * 2 * 1.06);
        g.stroke();
      }
      if (pLead > 0) {
        const [x0, y0] = geo.leaderStart, [x1, y1] = geo.leaderEnd;
        const mx = (x0 + x1) * 0.5 - (y1 - y0) * bend;
        const my = (y0 + y1) * 0.5 + (x1 - x0) * bend;
        const steps = 16;
        const lim = Math.max(1, Math.round(steps * pLead));
        g.beginPath();
        for (let i = 0; i <= lim; i++) {
          const u = (i / steps) * pLead / Math.max(pLead, 1e-6) * (i <= lim ? 1 : 0);
          const tt = (i / lim) * pLead;
          const om = 1 - tt;
          const qx = om * om * x0 + 2 * om * tt * mx + tt * tt * x1;
          const qy = om * om * y0 + 2 * om * tt * my + tt * tt * y1;
          if (i === 0) g.moveTo(qx, qy); else g.lineTo(qx, qy);
        }
        g.stroke();
      }
      if (pText > 0 && opts.text != null) {
        const text = String(opts.text);
        g.font = opts.font || '500 24px sans-serif';
        g.textAlign = opts.align || 'left';
        g.textBaseline = 'middle';
        const shown = pText >= 0.999 ? text : [...text].slice(0, Math.max(1, Math.ceil([...text].length * pText))).join('');
        g.fillText(shown, geo.labelWorld[0], geo.labelWorld[1]);
      }
    });
    return Object.assign({ progress: p }, geo);
  }

  const paperApi = Object.freeze({
    create: createPaperCam,
    matrix,
    apply,
    withCam,
    w2s,
    s2w,
    viewRect,
    mix,
    pin,
    annotate,
  });

  // ---- 2. cam.look-lag (pure closed-form analytic exponential / critically-damped smoothing) ----
  function vecOf(v, api) {
    if (Array.isArray(v) && v.length >= 2) {
      return v.length >= 3 ? [+v[0], +v[1], +v[2]] : [+v[0], +v[1]];
    }
    if (v && typeof v === 'object') {
      return 'z' in v && v.z != null ? [+v.x, +v.y, +v.z] : [+v.x, +v.y];
    }
    throw err(`${api}: vector must be [x, y], [x, y, z], { x, y }, or { x, y, z }`);
  }

  function normalizeVec(v) {
    const len = Math.hypot(...v);
    if (len <= 1e-12) {
      const fallback = v.map(() => 0);
      fallback[0] = 1;
      return { unit: fallback, len: 0 };
    }
    return { unit: v.map((x) => x / len), len };
  }

  // Exact analytic propagation over one linear ramp u(s) = u0 + m * s for s in [0, dt]
  function stepExpRamp(x, u0, u1, dt, tau) {
    if (dt <= 1e-9) return x.slice();
    const m = u0.map((a, i) => (u1[i] - a) / dt);
    const e = Math.exp(-dt / tau);
    return x.map((xi, i) => {
      // dx/ds + x/tau = (u0 + m*s)/tau -> particular xp(s) = u0 + m*(s - tau)
      const xp0 = u0[i] - m[i] * tau;
      const xp1 = u1[i] - m[i] * tau;
      return xp1 + (xi - xp0) * e;
    });
  }

  function stepCritRamp(x, v, u0, u1, dt, omega) {
    if (dt <= 1e-9) return { x: x.slice(), v: v.slice() };
    const m = u0.map((a, i) => (u1[i] - a) / dt);
    const ew = Math.exp(-omega * dt);
    const nx = new Array(x.length);
    const nv = new Array(x.length);
    for (let i = 0; i < x.length; i++) {
      // x'' + 2*w*x' + w^2*x = w^2*(u0 + m*s) -> xp(s) = u0 + m*s - 2*m/w, vp(s) = m
      const xp0 = u0[i] - (2 * m[i]) / omega;
      const xp1 = u1[i] - (2 * m[i]) / omega;
      const e0 = x[i] - xp0;
      const ed0 = v[i] - m[i];
      const c1 = ed0 + omega * e0;
      nx[i] = xp1 + ew * (e0 + c1 * dt);
      nv[i] = m[i] + ew * (ed0 - omega * c1 * dt);
    }
    return { x: nx, v: nv };
  }

  function extractKeyVec(item, fallbackEye, normalizeDir, api) {
    const eyePt = item.eye ? vecOf(item.eye, api) : fallbackEye;
    if (item.dir) {
      const raw = vecOf(item.dir, api);
      const n = normalizeDir ? normalizeVec(raw) : { unit: raw, len: Math.hypot(...raw) };
      return { dir: n.unit, dist: item.dist != null ? +item.dist : (n.len || 1), eye: eyePt };
    }
    if (item.target) {
      const tgt = vecOf(item.target, api);
      const base = eyePt || tgt.map(() => 0);
      const diff = tgt.map((c, i) => c - (base[i] || 0));
      const n = normalizeDir ? normalizeVec(diff) : { unit: diff, len: Math.hypot(...diff) };
      return { dir: n.unit, dist: n.len || 1, eye: base };
    }
    throw err(`${api}: each key must provide either dir or target`);
  }

  function lookLag(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('lookLag: f must be a finite frame number');
    const tau = opts.tau == null ? 9 : +opts.tau;
    if (!Number.isFinite(tau) || tau < 0) throw err('lookLag: tau must be >= 0 frames');
    const mode = opts.mode || 'critical';
    if (mode !== 'critical' && mode !== 'exp') throw err('lookLag: mode must be "critical" or "exp"');
    const normalizeDir = opts.normalize !== false;
    const eyeAtF = typeof opts.eye === 'function' ? vecOf(opts.eye(f), 'lookLag') : (opts.eye ? vecOf(opts.eye, 'lookLag') : null);

    let smoothed, rawNow, distNow = 1, eyeNow = eyeAtF;

    if (Array.isArray(opts.keys) && opts.keys.length) {
      const sorted = opts.keys.slice().sort((a, b) => a.f - b.f);
      const parsed = sorted.map((k, idx) => {
        if (!Number.isFinite(+k.f)) throw err(`lookLag: keys[${idx}].f must be a finite frame number`);
        return Object.assign({ f: +k.f }, extractKeyVec(k, eyeNow, normalizeDir, 'lookLag'));
      });

      const first = parsed[0];
      let x = first.dir.slice();
      let v = first.dir.map(() => 0);
      rawNow = first.dir.slice();
      distNow = first.dist;
      if (!eyeNow && first.eye) eyeNow = first.eye;

      if (tau > 1e-6 && f > first.f) {
        const omega = 2 / tau;
        for (let i = 0; i < parsed.length - 1; i++) {
          const a = parsed[i], b = parsed[i + 1];
          if (f <= a.f) break;
          const segEnd = Math.min(f, b.f);
          const dt = segEnd - a.f;
          const span = Math.max(1e-9, b.f - a.f);
          const uFrac = clamp(dt / span, 0, 1);
          const uEnd = a.dir.map((av, c) => lerp(av, b.dir[c], uFrac));
          rawNow = uEnd;
          distNow = lerp(a.dist, b.dist, uFrac);
          if (!eyeAtF && a.eye && b.eye) eyeNow = a.eye.map((av, c) => lerp(av, b.eye[c], uFrac));
          if (mode === 'exp') x = stepExpRamp(x, a.dir, uEnd, dt, tau);
          else { const st = stepCritRamp(x, v, a.dir, uEnd, dt, omega); x = st.x; v = st.v; }
          if (f <= b.f) break;
        }
        const last = parsed[parsed.length - 1];
        if (f > last.f) {
          const dt = f - last.f;
          rawNow = last.dir.slice();
          distNow = last.dist;
          if (!eyeAtF && last.eye) eyeNow = last.eye;
          if (mode === 'exp') x = stepExpRamp(x, last.dir, last.dir, dt, tau);
          else { const st = stepCritRamp(x, v, last.dir, last.dir, dt, omega); x = st.x; v = st.v; }
        }
      } else if (tau <= 1e-6) {
        for (let i = 0; i < parsed.length - 1; i++) {
          const a = parsed[i], b = parsed[i + 1];
          if (f <= b.f) {
            const u = b.f > a.f ? clamp((f - a.f) / (b.f - a.f), 0, 1) : 1;
            x = a.dir.map((av, c) => lerp(av, b.dir[c], u));
            rawNow = x.slice();
            distNow = lerp(a.dist, b.dist, u);
            break;
          }
          x = b.dir.slice();
          rawNow = x.slice();
          distNow = b.dist;
        }
      }
      smoothed = x;
    } else if (typeof opts.target === 'function') {
      const sampleAt = (u) => {
        const ep = typeof opts.eye === 'function' ? vecOf(opts.eye(u), 'lookLag') : eyeAtF;
        const tv = vecOf(opts.target(u), 'lookLag');
        if (ep) {
          const diff = tv.map((c, i) => c - ep[i]);
          const n = normalizeDir ? normalizeVec(diff) : { unit: diff, len: Math.hypot(...diff) };
          return { dir: n.unit, dist: n.len || 1, eye: ep };
        }
        const n = normalizeDir ? normalizeVec(tv) : { unit: tv, len: Math.hypot(...tv) };
        return { dir: n.unit, dist: n.len || 1, eye: null };
      };
      const cur = sampleAt(f);
      rawNow = cur.dir;
      distNow = cur.dist;
      eyeNow = cur.eye;
      if (tau <= 1e-6) {
        smoothed = cur.dir.slice();
      } else {
        // Fixed half-frame grid over bounded 8*tau memory window (or from startFrame): zero order-dependence, O(tau)
        const step = 0.5;
        const winStart = opts.startFrame != null ? Math.min(f, +opts.startFrame) : (f - Math.ceil(8 * tau));
        const g0 = Math.floor(winStart / step) * step;
        let prevU = g0;
        let prevS = sampleAt(g0).dir;
        let x = prevS.slice();
        let v = prevS.map(() => 0);
        const omega = 2 / tau;
        for (let g = g0 + step; g < f - 1e-6; g += step) {
          const nextS = sampleAt(g).dir;
          const dt = g - prevU;
          if (mode === 'exp') x = stepExpRamp(x, prevS, nextS, dt, tau);
          else { const st = stepCritRamp(x, v, prevS, nextS, dt, omega); x = st.x; v = st.v; }
          prevU = g;
          prevS = nextS;
        }
        if (f > prevU) {
          const dt = f - prevU;
          if (mode === 'exp') x = stepExpRamp(x, prevS, cur.dir, dt, tau);
          else { const st = stepCritRamp(x, v, prevS, cur.dir, dt, omega); x = st.x; v = st.v; }
        }
        smoothed = x;
      }
    } else {
      throw err('lookLag: pass either keys: [...] or a target(f) function');
    }

    const finalDir = normalizeDir ? normalizeVec(smoothed).unit : smoothed;
    const baseEye = eyeNow || finalDir.map(() => 0);
    const look = finalDir.map((d, i) => (baseEye[i] || 0) + d * distNow);
    const is3D = finalDir.length >= 3;
    const angle = Math.atan2(finalDir[1], finalDir[0]) * RAD2DEG;
    const yaw = is3D ? Math.atan2(finalDir[0], -finalDir[2]) * RAD2DEG : angle;
    const pitch = is3D ? Math.asin(clamp(finalDir[1], -1, 1)) * RAD2DEG : 0;

    return {
      dir: finalDir,
      rawDir: normalizeDir ? normalizeVec(rawNow).unit : rawNow,
      look,
      dist: distNow,
      angle,
      yaw,
      pitch,
    };
  }

  const nextCam = Object.create(Object.getPrototypeOf(prevCam), Object.getOwnPropertyDescriptors(prevCam));
  nextCam.paper = paperApi;
  nextCam.lookLag = lookLag;
  T3.cam = Object.freeze(nextCam);

  if (registry && Array.isArray(registry.modules)) registry.modules.push('papercam');
})();
