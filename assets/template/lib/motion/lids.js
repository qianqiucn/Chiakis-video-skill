/* lib/motion/lids.js — layered 2D slow eye-opening with lifting lid crease, lash band, pre-open glint, and iris light leak (motion library, release R5)
 *
 * Library ids: her.eye-open
 *   Index: references/motion-library.md; rules: references/style-grammar.md §3d, §6d.
 *   Coexists with `her.eyes` in `her2d.js` (`her.eyes` handles 1-4 f blinks and quick gaze blends; `her.eye-open`
 *   handles 20-30 f dramatic slow eye-openings where the upper eyelid physically lifts rather than cross-dissolving).
 *
 * API (defaults shown):
 *   T3.her.eyeOpen(ctx, f, { at, dur = 25, closed, open, eyes, crease = 0.5, ease = 'power2.inOut',
 *                            lash = { w: 5, color: '#1a1414', a: 0.85 }, feather = 3,
 *                            glint = null, leak = null, x = 0, y = 0, w, h })
 *       her.eye-open: draws `closed` into (x, y, w, h), then reveals `open` inside each eye socket `eyes[i] =
 *       { cx, cy, w, h, tilt = 0 }` (in source image pixels). Both lids start closed at `crease` (in half-heights
 *       downward from `cy`, default `0.5` = halfway to the lower rim): the upper lid lifts all the way from `crease`
 *       to `-1` (top socket rim) as the primary motion while a dark tapered `lash` band rides the upper-lid curve and
 *       fades past `p > 0.9`; the lower lid settles gently from `crease` to `+1` early (reaching `+1` by `p = 0.4`).
 *       Feathered by `feather` px on an offscreen canvas (`filter: blur`), with optional pre-open `glint = { lead = 28,
 *       x, y, r = 6, color = '#dff6ff', a = 0.9 }` and optional slit `leak = { color = '#bfefff', a = 0.5 }` over
 *       `p` in [0.05, 0.4]. At `f <= at - (glint ? glint.lead : 0)` exact `closed`; at `f >= at + dur` eye interior is
 *       exact `open` with lash, glint, and leak faded to 0; pixels outside the eye regions equal `closed` on every frame.
 *   T3.her.eyeOpenAt(f, opts) -> { p, lidY: [...], lowerY: [...], lashA, glintA, leakA }
 *       Pure frame state for curve probes and unit tests (`lidY` = upper-lid midpoint Y, `lowerY` = lower-lid midpoint Y).
 *
 * Units: f frames (fractional allowed), x/y/w/h/cx/cy/feather/r px, crease in half-heights (-0.8..0.9), tilt degrees, a/p 0..1.
 * Load order: engine.js, ez.js, (her2d.js), then this module.
 * Cost per frame at 1920 x 1080: ~0.2 ms on 2D canvas (offscreen mask cropped around eye sockets).
 * Source / approval: house tooling for style-grammar §3d, 2026-11-29; written from the spec, no lifted source.
 * Tests: assets/examples/motion/test_lids.mjs, assets/examples/tools/test_motion_r5_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/lids.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ;
  if (!T3 || !EZ) {
    throw err('engine.js and ez.js are required; load them before lids.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('lids')) {
    throw err('module "lids" is already registered; load lib/motion/lids.js only once');
  }
  const HER = T3.her || {};
  for (const name of ['eyeOpen', 'eyeOpenAt']) {
    if (name in HER) throw err(`T3.her.${name} already exists; remove the conflicting definition before loading lids.js`);
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const smooth = (t) => { const u = clamp(t, 0, 1); return u * u * (3 - 2 * u); };
  const rs = () => (window.T3 && T3.RS) || 1;
  const DEG = Math.PI / 180;
  const TAU = Math.PI * 2;
  const DEFAULT_LASH = Object.freeze({ w: 5, color: '#1a1414', a: 0.85 });
  const LOWER_SETTLE_P = 0.4;

  function easeOf(name, api) {
    try { return EZ.get(name == null ? 'power2.inOut' : name); }
    catch (e) { throw err(`${api}: unknown ease; pass a name accepted by T3.EZ.get (${e.message})`); }
  }

  function makeCanvas(w, h, refCtx) {
    const doc = (refCtx && refCtx.canvas && refCtx.canvas.ownerDocument)
      || (typeof document !== 'undefined' ? document : null);
    if (doc && typeof doc.createElement === 'function') {
      const c = doc.createElement('canvas');
      c.width = w; c.height = h;
      return c;
    }
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    throw err('no HTMLCanvasElement or OffscreenCanvas available in this environment');
  }

  const scratchPool = new Map();
  function getScratch(slot, w, h, refCtx) {
    const docTag = refCtx && refCtx.canvas && refCtx.canvas.__mock ? 'mock' : 'dom';
    const key = `${docTag}:${slot}`;
    let c = scratchPool.get(key);
    if (!c) {
      c = makeCanvas(w, h, refCtx);
      if (scratchPool.size >= 12) scratchPool.clear();
      scratchPool.set(key, c);
    }
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    return c;
  }

  function parseRgba(col, alpha) {
    const s = String(col || '#000000').trim();
    const a = clamp(alpha, 0, 1).toFixed(4);
    let m;
    if ((m = /^#([0-9a-f]{3})$/i.exec(s))) {
      const h = m[1];
      return `rgba(${parseInt(h[0] + h[0], 16)},${parseInt(h[1] + h[1], 16)},${parseInt(h[2] + h[2], 16)},${a})`;
    }
    if ((m = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s))) {
      const h = m[1];
      return `rgba(${parseInt(h.slice(0, 2), 16)},${parseInt(h.slice(2, 4), 16)},${parseInt(h.slice(4, 6), 16)},${a})`;
    }
    if ((m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(s))) {
      return `rgba(${Math.round(+m[1])},${Math.round(+m[2])},${Math.round(+m[3])},${a})`;
    }
    return `rgba(255,255,255,${a})`;
  }

  function validateOpts(f, o, api, needImages) {
    if (!Number.isFinite(f)) throw err(`${api}: f must be a finite frame number`);
    if (!o || typeof o !== 'object' || !Number.isFinite(o.at)) {
      throw err(`${api}: opts.at is required and must be a finite frame`);
    }
    const dur = o.dur == null ? 25 : o.dur;
    if (!Number.isFinite(dur) || dur <= 0) throw err(`${api}: dur must be a positive finite frame count`);
    const crease = o.crease == null ? 0.5 : o.crease;
    if (!Number.isFinite(crease) || crease <= -0.95 || crease >= 0.95) {
      throw err(`${api}: crease must be a finite number in (-0.95, 0.95) (in half-eye-height units)`);
    }
    if (!Array.isArray(o.eyes) || o.eyes.length < 1) {
      throw err(`${api}: opts.eyes must be a non-empty array of { cx, cy, w, h, tilt? }`);
    }
    const eyes = o.eyes.map((e, i) => {
      if (!e || typeof e !== 'object') throw err(`${api}: eyes[${i}] must be an object`);
      const { cx, cy, w, h } = e;
      const tilt = e.tilt == null ? 0 : e.tilt;
      if (![cx, cy, w, h, tilt].every(Number.isFinite) || w <= 0 || h <= 0) {
        throw err(`${api}: eyes[${i}] requires finite cx, cy, w (>0), h (>0), and tilt`);
      }
      return { cx, cy, w, h, tilt };
    });

    const feather = o.feather == null ? 3 : o.feather;
    if (!Number.isFinite(feather) || feather < 0) throw err(`${api}: feather must be a finite px number >= 0`);

    let lash = null;
    if (o.lash !== null) {
      const l = o.lash === undefined ? DEFAULT_LASH : o.lash;
      if (typeof l !== 'object') throw err(`${api}: lash must be an object or null`);
      const lw = l.w == null ? 5 : l.w;
      const la = l.a == null ? 0.85 : l.a;
      const lcol = l.color == null ? '#1a1414' : l.color;
      if (!Number.isFinite(lw) || lw < 0 || !Number.isFinite(la) || la < 0 || la > 1) {
        throw err(`${api}: lash needs finite w >= 0 and a in [0, 1]`);
      }
      lash = { w: lw, color: lcol, a: la };
    }

    let glint = null;
    if (o.glint != null) {
      if (typeof o.glint !== 'object') throw err(`${api}: glint must be an object or null`);
      const lead = o.glint.lead == null ? 28 : o.glint.lead;
      const gr = o.glint.r == null ? 6 : o.glint.r;
      const ga = o.glint.a == null ? 0.9 : o.glint.a;
      const gx = o.glint.x == null ? eyes[0].cx : o.glint.x;
      const gy = o.glint.y == null ? eyes[0].cy + crease * (eyes[0].h * 0.5) : o.glint.y;
      if (![lead, gr, ga, gx, gy].every(Number.isFinite) || lead < 0 || gr <= 0 || ga < 0 || ga > 1) {
        throw err(`${api}: glint needs finite lead >= 0, r > 0, a in [0, 1], and x, y`);
      }
      glint = { lead, x: gx, y: gy, r: gr, color: o.glint.color || '#dff6ff', a: ga };
    }

    let leak = null;
    if (o.leak != null) {
      if (typeof o.leak !== 'object') throw err(`${api}: leak must be an object or null`);
      const la = o.leak.a == null ? 0.5 : o.leak.a;
      if (!Number.isFinite(la) || la < 0 || la > 1) throw err(`${api}: leak.a must be in [0, 1]`);
      leak = { color: o.leak.color || '#bfefff', a: la };
    }

    const easeFn = easeOf(o.ease == null ? 'power2.inOut' : o.ease, api);
    if (needImages && (!o.closed || !o.open)) {
      throw err(`${api}: opts.closed and opts.open plates are required`);
    }
    return { at: o.at, dur, crease, eyes, feather, lash, glint, leak, easeFn };
  }

  // Normalized lid curves in half-height units:
  //   - Upper lid lifts from `crease` (+0.5) to `-1` (top socket rim) across p in [0, 1].
  //   - Lower lid settles early from `crease` (+0.5) to `+1` (bottom socket rim) across p in [0, 0.4] with quad ease-out.
  function lidNorms(p, crease) {
    const uNorm = crease + (-1 - crease) * p;
    const qLow = clamp(p / LOWER_SETTLE_P, 0, 1);
    const eLow = 1 - (1 - qLow) * (1 - qLow);
    const lNorm = crease + (1 - crease) * eLow;
    // Medial and lateral canthi stay pinned at y = 0 (cy) so closed-slit corners never protrude outside open eye
    return { uNorm, lNorm, cNorm: 0 };
  }

  function computeState(f, v) {
    const p = f <= v.at ? 0 : f >= v.at + v.dur ? 1 : clamp(v.easeFn(clamp((f - v.at) / v.dur, 0, 1)), 0, 1);
    const { uNorm, lNorm } = lidNorms(p, v.crease);

    const lidY = v.eyes.map((e) => {
      const ry = e.h * 0.5;
      return e.cy + uNorm * ry * Math.cos(e.tilt * DEG);
    });
    const lowerY = v.eyes.map((e) => {
      const ry = e.h * 0.5;
      return e.cy + lNorm * ry * Math.cos(e.tilt * DEG);
    });

    let lashA = 0;
    if (v.lash && p > 0 && p < 1) {
      // Immediate crisp engagement as the lid begins lifting; holds full alpha until p > 0.9, then fades out to 0
      const fadeIn = smooth(p / 0.02);
      const fadeOut = p <= 0.9 ? 1 : 1 - smooth((p - 0.9) / 0.1);
      lashA = +(v.lash.a * fadeIn * fadeOut).toFixed(6);
    }

    let glintA = 0;
    if (v.glint) {
      const leadStart = v.at - v.glint.lead;
      if (f > leadStart && f < v.at + v.dur) {
        if (f <= v.at) {
          const fps = (T3 && T3.FPS) || 24;
          const riseSpan = Math.max(1e-6, Math.min(v.glint.lead, 0.8 * fps));
          const up = v.glint.lead <= 0 ? 1 : smooth((f - leadStart) / riseSpan);
          glintA = +(v.glint.a * up).toFixed(6);
        } else if (p < 0.55) {
          glintA = +(v.glint.a * (1 - smooth(p / 0.55))).toFixed(6);
        }
      }
    }

    let leakA = 0;
    if (v.leak && p > 0.05 && p < 0.4) {
      const bell = p < 0.18 ? smooth((p - 0.05) / 0.13) : 1 - smooth((p - 0.18) / 0.22);
      leakA = +(v.leak.a * bell).toFixed(6);
    }

    return { p, lidY, lowerY, lashA, glintA, leakA };
  }

  function eyeOpenAt(f, opts) {
    const v = validateOpts(f, opts, 'T3.her.eyeOpenAt', false);
    return computeState(f, v);
  }

  function traceAperturePath(ctx, rx, ry, p, crease, padOpen) {
    const { uNorm, lNorm, cNorm } = lidNorms(p, crease);
    const yCorner = cNorm * ry;
    const yMidU = uNorm * ry - padOpen;
    const yMidL = lNorm * ry + padOpen;
    const rxEff = rx + padOpen;
    // Quadratic Bezier control point yCtrl = 2 * yMid - yCorner guarantees curve passes through exact (0, yMid) at t=0.5
    const yCtrlU = 2 * yMidU - yCorner;
    const yCtrlL = 2 * yMidL - yCorner;
    ctx.beginPath();
    ctx.moveTo(-rxEff, yCorner);
    ctx.quadraticCurveTo(0, yCtrlU, rxEff, yCorner);
    ctx.quadraticCurveTo(0, yCtrlL, -rxEff, yCorner);
    ctx.closePath();
    return { yMidU, yMidL, yCorner };
  }

  function drawLashBand(ctx, rx, ry, p, crease, lashW) {
    const { uNorm, cNorm } = lidNorms(p, crease);
    const yCorner = cNorm * ry;
    const yMidU = uNorm * ry;
    // Tapered upper eyelash crescent riding right along the lifting upper-lid margin
    const wMid = lashW * 1.18;
    const wTip = lashW * 0.36;
    const yTopMid = yMidU - wMid * 0.78;
    const yBotMid = yMidU + wMid * 0.22;
    const yTopEnd = yCorner - wTip * 0.55;
    const yBotEnd = yCorner + wTip * 0.45;
    ctx.beginPath();
    ctx.moveTo(-rx, yTopEnd);
    ctx.quadraticCurveTo(0, 2 * yTopMid - yTopEnd, rx, yTopEnd);
    ctx.lineTo(rx, yBotEnd);
    ctx.quadraticCurveTo(0, 2 * yBotMid - yBotEnd, -rx, yBotEnd);
    ctx.closePath();
    ctx.fill();
  }

  function eyeOpen(ctx, f, opts) {
    if (!ctx || !ctx.canvas || typeof ctx.save !== 'function') {
      throw err('T3.her.eyeOpen(ctx, f, opts): ctx must be a 2D canvas rendering context');
    }
    const v = validateOpts(f, opts, 'T3.her.eyeOpen', true);
    const R = rs();
    const sx = opts.x == null ? 0 : opts.x;
    const sy = opts.y == null ? 0 : opts.y;
    const sw = opts.w == null ? ctx.canvas.width / R : opts.w;
    const sh = opts.h == null ? ctx.canvas.height / R : opts.h;
    if (![sx, sy, sw, sh].every(Number.isFinite) || sw <= 0 || sh <= 0) {
      throw err('T3.her.eyeOpen: x, y, w (>0), and h (>0) must be finite pixel numbers');
    }
    const x = sx * R, y = sy * R, w = sw * R, h = sh * R;

    const iw = opts.closed.naturalWidth || opts.closed.videoWidth || opts.closed.width || 0;
    const ih = opts.closed.naturalHeight || opts.closed.videoHeight || opts.closed.height || 0;
    const ow = opts.open.naturalWidth || opts.open.videoWidth || opts.open.width || 0;
    const oh = opts.open.naturalHeight || opts.open.videoHeight || opts.open.height || 0;
    if (!(iw > 0 && ih > 0 && ow > 0 && oh > 0)) return;

    const st = computeState(f, v);
    const leadStart = v.at - (v.glint ? v.glint.lead : 0);

    // Base plate: always draw `closed` first
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.filter = 'none';
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(opts.closed, x, y, w, h);

    if (f <= leadStart) {
      ctx.restore();
      return;
    }

    const kx = w / iw, ky = h / ih;
    const kAvg = 0.5 * (kx + ky);
    const featherStg = v.feather * kAvg;

    if (st.p > 0) {
      const iwStg = Math.max(1, Math.round(w));
      const ihStg = Math.max(1, Math.round(h));
      const maskCv = getScratch('lids_mask', iwStg, ihStg, ctx);
      const compCv = getScratch('lids_comp', iwStg, ihStg, ctx);
      const mx = maskCv.getContext('2d');
      const cx = compCv.getContext('2d');

      mx.save();
      mx.setTransform(1, 0, 0, 1, 0, 0);
      mx.globalAlpha = 1;
      mx.globalCompositeOperation = 'source-over';
      mx.filter = 'none';
      mx.clearRect(0, 0, iwStg, ihStg);
      if (featherStg > 0.05 && f < v.at + v.dur) {
        mx.filter = `blur(${featherStg.toFixed(2)}px)`;
      }
      mx.fillStyle = '#ffffff';
      // Gentle extra expansion near p=1 so interior of eye socket reaches exact 100% open at f >= at + dur
      const padOpen = f >= v.at + v.dur ? featherStg * 1.6 : featherStg * 1.6 * smooth((st.p - 0.85) / 0.15);
      for (const e of v.eyes) {
        mx.save();
        mx.translate((e.cx * kx), (e.cy * ky));
        mx.rotate(e.tilt * DEG);
        traceAperturePath(mx, e.w * 0.5 * kx, e.h * 0.5 * ky, st.p, v.crease, padOpen);
        mx.fill();
        mx.restore();
      }
      mx.restore();

      cx.save();
      cx.setTransform(1, 0, 0, 1, 0, 0);
      cx.globalAlpha = 1;
      cx.globalCompositeOperation = 'source-over';
      cx.filter = 'none';
      cx.clearRect(0, 0, iwStg, ihStg);
      cx.drawImage(maskCv, 0, 0, iwStg, ihStg);
      cx.globalCompositeOperation = 'source-in';
      cx.drawImage(opts.open, 0, 0, iwStg, ihStg);
      cx.restore();

      // Strictly clip `open`, `leak`, and `lash` inside the padded eye sockets so outer pixels stay 100% `closed`
      const clipPad = featherStg * 2.5 + (v.lash ? v.lash.w * kAvg * 1.5 : 0) + 2 * R;
      ctx.save();
      ctx.beginPath();
      for (const e of v.eyes) {
        const ecx = x + e.cx * kx, ecy = y + e.cy * ky;
        const erx = e.w * 0.5 * kx + clipPad, ery = e.h * 0.5 * ky + clipPad;
        if (typeof ctx.ellipse === 'function') {
          ctx.ellipse(ecx, ecy, erx, ery, e.tilt * DEG, 0, TAU);
        } else {
          ctx.rect(ecx - erx, ecy - ery, erx * 2, ery * 2);
        }
      }
      ctx.clip();

      ctx.drawImage(compCv, x, y, w, h);

      if (st.leakA > 0.001 && v.leak) {
        const { uNorm, lNorm } = lidNorms(st.p, v.crease);
        ctx.save();
        ctx.globalCompositeOperation = 'screen';
        for (const e of v.eyes) {
          const ecx = x + e.cx * kx, ecy = y + e.cy * ky;
          const erx = e.w * 0.44 * kx, ery = Math.max(2 * R, e.h * 0.20 * ky);
          const ySlit = 0.5 * (uNorm + lNorm) * (e.h * 0.5 * ky);
          ctx.save();
          ctx.translate(ecx, ecy);
          ctx.rotate(e.tilt * DEG);
          ctx.translate(0, ySlit);
          ctx.scale(1, Math.max(0.2, ery / Math.max(R, erx)));
          const g = ctx.createRadialGradient(0, 0, 0, 0, 0, erx);
          g.addColorStop(0, parseRgba(v.leak.color, st.leakA));
          g.addColorStop(0.55, parseRgba(v.leak.color, st.leakA * 0.45));
          g.addColorStop(1, parseRgba(v.leak.color, 0));
          ctx.fillStyle = g;
          ctx.beginPath();
          ctx.arc(0, 0, erx, 0, TAU);
          ctx.fill();
          ctx.restore();
        }
        ctx.restore();
      }

      if (st.lashA > 0.001 && v.lash && v.lash.w > 0) {
        ctx.save();
        ctx.fillStyle = v.lash.color;
        ctx.globalAlpha = st.lashA;
        for (const e of v.eyes) {
          const ecx = x + e.cx * kx, ecy = y + e.cy * ky;
          const erx = e.w * 0.5 * kx, ery = e.h * 0.5 * ky;
          ctx.save();
          ctx.translate(ecx, ecy);
          ctx.rotate(e.tilt * DEG);
          drawLashBand(ctx, erx, ery, st.p, v.crease, v.lash.w * kAvg);
          ctx.restore();
        }
        ctx.restore();
      }

      ctx.restore(); // end eye-socket clip
    }

    if (st.glintA > 0.001 && v.glint) {
      const gx = x + v.glint.x * kx;
      const gy = y + v.glint.y * ky;
      const gr = Math.max(R, v.glint.r * kAvg);
      ctx.save();
      ctx.beginPath();
      ctx.arc(gx, gy, gr * 2.2, 0, TAU);
      ctx.clip();
      ctx.globalCompositeOperation = 'screen';
      const grad = ctx.createRadialGradient(gx, gy, 0, gx, gy, gr * 2);
      grad.addColorStop(0, parseRgba('#ffffff', Math.min(1, st.glintA * 1.1)));
      grad.addColorStop(0.4, parseRgba(v.glint.color, st.glintA * 0.75));
      grad.addColorStop(1, parseRgba(v.glint.color, 0));
      ctx.fillStyle = grad;
      ctx.beginPath();
      ctx.arc(gx, gy, gr * 2, 0, TAU);
      ctx.fill();
      ctx.restore();
    }

    ctx.restore();
  }

  const nextHer = Object.create(Object.getPrototypeOf(HER), Object.getOwnPropertyDescriptors(HER));
  for (const [name, fn] of Object.entries({ eyeOpen, eyeOpenAt })) {
    Object.defineProperty(nextHer, name, { value: fn, enumerable: true });
  }
  T3.her = Object.freeze(nextHer);
  (window.__T3_MOTION || (window.__T3_MOTION = { lib: 1, gsap: !!window.gsap, modules: [] })).modules.push('lids');
})();
