/* lib/motion/retime.js — speed-curve source integration and 360°-shutter frame-blend retiming for footage (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: time.retime
 *   Index: references/motion-library.md; distinct from `fx.shutter` (`T3.blur.shutter` sub-frame sampling of procedural animation).
 *
 * API (defaults shown):
 *   T3.retime.speedAt(tSec, speed) -> instantaneous speed multiplier at output second `tSec`.
 *   T3.retime.curve(speed, outFrames, { fps, subdiv = 16 } = {}) -> Float64Array of `outFrames + 1` source-time boundaries (seconds)
 *       Integrates `speed` (a positive number, `(tSec) => speed`, or `[[tSec, speedVal], ...]` smoothstep keyframes)
 *       via trapezoidal rule (`styles/city-symphony/demo/tools/prep.py` `speed_curve`).
 *   T3.retime.weights(f, { speed = 1, outFrames = 120, srcFps = 24, fps, blend = 24, mixSlow = true,
 *                          startSec = 0, totalSrcFrames = null } = {})
 *       Pure frame-window mapping -> `{ outFrame, srcStartSec, srcEndSec, instSpeed, samples: [{ frame, weight }] }`.
 *       - When multiple source frames fall inside `[pos(f/fps), pos((f+1)/fps))`, averages up to `blend` (`24`) frames
 *         equally (**360° shutter**: headlights become continuous light ribbons, crowds/waves become smooth mist);
 *       - When no integer source frame falls inside the window (slow motion), linearly crossfades the 2 neighbouring
 *         source frames (`mixSlow = true`, preventing optical-flow line tearing) or picks nearest (`mixSlow = false`).
 *   T3.retime.draw(ctx, f, getFrame, { x = 0, y = 0, w, h, ...weightOpts } = {})
 *       Blends `getFrame(srcFrameIndex)` (`canvas`/`img` or `(ctx, w, h) => ...`) onto `ctx` with exact arithmetic mean
 *       weights (`alpha_k = w_k / sum_{j<=k} w_j`).
 *
 * Units: f/outFrames/blend in frames, tSec/startSec in seconds, srcFps/fps in Hz.
 * Load order: engine.js, then this module.
 * Cost per frame at 1920 x 1080: weights < 0.02 ms; draw ~0.4 ms * blended frame count.
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_retime.mjs, assets/examples/tools/test_r6_b4_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/retime.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3;
  if (!T3) {
    throw err('engine.js is required; load it before retime.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('retime')) {
    throw err('module "retime" is already registered; load lib/motion/retime.js only once');
  }
  if ('retime' in T3) {
    throw err('T3.retime already exists; remove conflicting definition before loading retime.js');
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const rs = () => (window.T3 && T3.RS) || 1;

  function resolveFps(fpsOpt) {
    const v = fpsOpt != null ? +fpsOpt : (typeof T3.FPS === 'number' && T3.FPS > 0 ? T3.FPS : 24);
    if (!Number.isFinite(v) || v <= 0) throw err('fps must be a positive number');
    return v;
  }

  function speedAt(tSec, speed) {
    if (typeof speed === 'number') {
      if (!Number.isFinite(speed) || speed < 0) throw err('retime: constant speed must be a finite number >= 0');
      return speed;
    }
    if (typeof speed === 'function') {
      const v = +speed(tSec);
      if (!Number.isFinite(v) || v < 0) throw err('retime: speed(t) callback must return a finite number >= 0');
      return v;
    }
    if (Array.isArray(speed) && speed.length > 0) {
      if (tSec <= speed[0][0]) return Math.max(0, +speed[0][1]);
      const last = speed[speed.length - 1];
      if (tSec >= last[0]) return Math.max(0, +last[1]);
      for (let j = 0; j < speed.length - 1; j++) {
        const t0 = +speed[j][0], t1 = +speed[j + 1][0];
        if (tSec <= t1) {
          const span = Math.max(1e-9, t1 - t0);
          let u = clamp((tSec - t0) / span, 0, 1);
          u = u * u * (3 - 2 * u);
          return Math.max(0, +speed[j][1] + (+speed[j + 1][1] - +speed[j][1]) * u);
        }
      }
      return Math.max(0, +last[1]);
    }
    throw err('retime: `speed` must be a non-negative number, [[tSec, v], ...] keyframe array, or (tSec) => v');
  }

  const curveCache = new Map();
  const MAX_CURVE_CACHE = 32;

  function curveKey(speed, outFrames, fps, subdiv) {
    if (typeof speed === 'function') return null;
    return `${JSON.stringify(speed)}|${outFrames}|${fps}|${subdiv}`;
  }

  function curve(speed, outFrames, opts = {}) {
    const n = Math.round(+outFrames);
    if (!Number.isFinite(n) || n < 1) throw err('retime.curve: outFrames must be an integer >= 1');
    const fps = resolveFps(opts.fps);
    const subdiv = Math.max(4, Math.round(opts.subdiv == null ? 16 : +opts.subdiv));
    const ck = curveKey(speed, n, fps, subdiv);
    if (ck && curveCache.has(ck)) return curveCache.get(ck);

    const totalSteps = n * subdiv;
    const dt = (n / fps) / totalSteps;
    const edges = new Float64Array(n + 1);
    let acc = 0;
    let prevV = speedAt(0, speed);
    edges[0] = 0;

    for (let step = 1; step <= totalSteps; step++) {
      const curV = speedAt(step * dt, speed);
      acc += (prevV + curV) * 0.5 * dt;
      prevV = curV;
      if (step % subdiv === 0) {
        edges[step / subdiv] = acc;
      }
    }

    if (ck) {
      if (curveCache.size >= MAX_CURVE_CACHE) curveCache.delete(curveCache.keys().next().value);
      curveCache.set(ck, edges);
    }
    return edges;
  }

  function weights(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('retime.weights: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const srcFps = opts.srcFps == null ? fps : +opts.srcFps;
    if (!(srcFps > 0)) throw err('retime.weights: srcFps must be > 0');
    const blend = Math.max(1, Math.round(opts.blend == null ? 24 : +opts.blend));
    const startSec = opts.startSec == null ? 0 : +opts.startSec;
    const speed = opts.speed == null ? 1 : opts.speed;
    const fi = Math.max(0, Math.floor(f + 1e-6));
    const outFrames = Math.max(fi + 1, Math.round(opts.outFrames == null ? 120 : +opts.outFrames));

    const edges = curve(speed, outFrames, { fps, subdiv: opts.subdiv });
    const s0 = startSec + edges[fi];
    const s1 = startSec + edges[fi + 1];
    const a = s0 * srcFps;
    const b = s1 * srcFps;

    const maxIdx = opts.totalSrcFrames != null ? Math.max(0, Math.round(+opts.totalSrcFrames) - 1) : Infinity;
    const clampIdx = (j) => Math.min(maxIdx, Math.max(0, j));

    const firstInt = Math.ceil(a - 1e-6);
    const endInt = Math.ceil(b - 1e-6);
    const countInWin = Math.max(0, endInt - firstInt);
    let samples = [];

    if (countInWin === 0) {
      const m = (a + b) * 0.5;
      if (opts.mixSlow !== false) {
        const j0 = Math.floor(m);
        const w1 = m - j0;
        if (w1 > 0.02 && w1 < 0.98 && clampIdx(j0) !== clampIdx(j0 + 1)) {
          samples = [
            { frame: clampIdx(j0), weight: 1 - w1 },
            { frame: clampIdx(j0 + 1), weight: w1 },
          ];
        } else {
          samples = [{ frame: clampIdx(Math.round(m)), weight: 1 }];
        }
      } else {
        samples = [{ frame: clampIdx(Math.round(m)), weight: 1 }];
      }
    } else if (countInWin <= blend) {
      const w = 1 / countInWin;
      for (let j = firstInt; j < endInt; j++) {
        samples.push({ frame: clampIdx(j), weight: w });
      }
    } else {
      const w = 1 / blend;
      for (let k = 0; k < blend; k++) {
        const idx = firstInt + Math.round((k / (blend - 1)) * (countInWin - 1));
        samples.push({ frame: clampIdx(idx), weight: w });
      }
    }

    return {
      outFrame: fi,
      srcStartSec: s0,
      srcEndSec: s1,
      instSpeed: (s1 - s0) * fps,
      samples,
    };
  }

  function draw(ctx, f, getFrame, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('retime.draw: ctx must be a 2D canvas context');
    if (typeof getFrame !== 'function' && !Array.isArray(getFrame)) {
      throw err('retime.draw: getFrame must be a `(srcFrameIdx) => canvas/drawFn` function or frame array');
    }
    const st = weights(f, opts);
    const R = rs();
    const x = opts.x == null ? 0 : Math.round(+opts.x);
    const y = opts.y == null ? 0 : Math.round(+opts.y);
    const w = opts.w == null ? Math.round(ctx.canvas.width / R) - x : Math.round(+opts.w);
    const h = opts.h == null ? Math.round(ctx.canvas.height / R) - y : Math.round(+opts.h);

    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.globalCompositeOperation = 'source-over';
    const baseAlpha = ctx.globalAlpha;

    // Exact arithmetic average in source-over: layer k drawn with alpha = w_k / sum_{j<=k} w_j!
    let wAcc = 0;
    for (let k = 0; k < st.samples.length; k++) {
      const smp = st.samples[k];
      wAcc += smp.weight;
      const layerAlpha = smp.weight / Math.max(1e-9, wAcc);
      let src = null;
      if (Array.isArray(getFrame)) {
        src = getFrame[clamp(smp.frame, 0, getFrame.length - 1)];
      } else if (getFrame.length >= 2) {
        src = (c, rw, rh) => getFrame(c, rw, rh, smp.frame);
      } else {
        src = getFrame(smp.frame);
      }
      if (!src) continue;
      ctx.save();
      ctx.globalAlpha = baseAlpha * layerAlpha;
      if (typeof src === 'function') {
        ctx.translate(x, y);
        src(ctx, w, h, smp.frame);
      } else {
        ctx.drawImage(src, x, y, w, h);
      }
      ctx.restore();
    }
    ctx.restore();
    return st;
  }

  T3.retime = Object.freeze({
    speedAt,
    curve,
    weights,
    draw,
  });

  if (registry && Array.isArray(registry.modules)) {
    registry.modules.push('retime');
  }
})();
