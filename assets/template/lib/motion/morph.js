/* lib/motion/morph.js — conserved-pool particle morphing with Morton Z-order pairing and HUD target lock-on (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: fx.particle-morph, fx.lock-on
 *   Index: references/motion-library.md; flash ceiling: references/house-style.md §6 (<= 3 flashes/s by default).
 *
 * API (defaults shown):
 *   T3.fx.particleMorph.{ sampleCanvas, sampleShapes, createPool, at, draw }
 *       fx.particle-morph (`styles/firefly-pointillism/demo/engine.py`):
 *       - `sampleCanvas(srcOrFn, count = 900, { w = 1920, h = 1080, threshold = 0.18, seed = 1, refCtx = null } = {})`
 *       - `sampleShapes(shapes, count = 900, { seed = 1 } = {})`
 *       - `createPool({ count = 900, states = [], w = 1920, h = 1080, seed = 1 } = {})` -> conserved particle pool where
 *         every state has `count` particles sorted by 2D Morton Z-order key so particle `i` pairs stably without
 *         chaotic cross-screen tangles.
 *       - `at(pool, f, { transitions = [], dur = 36, stagger = 0.28, arc = 28, breathe = 0.22, fps } = {})` ->
 *         `{ count, activeTransition, points: [{ x, y, vx, vy, r, g, b, lum, radius }] }` (`points.length === pool.count` always).
 *       - `draw(ctx, pool, f, { bg = '#03050a', radius = 3.2, halo = 3.4, shutter = 0.65, exposure = 1.15, ...atOpts } = {})`
 *   T3.fx.lockOnAt(f, { at = null, hits = null, dur = null, flashFrames = 3, holdFrames = 36, fps,
 *                       allowStrobe = false, maxFlashesPerSec = 3 } = {})
 *       fx.lock-on schedule (`styles/hologram-hud/demo/engine/hud.js` `targetBox`): `dur = ~0.20 s` (`5` f @ 24 fps)
 *       cubic-out snap where `scale` (`1.9 -> 1.0`), `rotDeg` (`45 -> 0`), and `flash` (`0 -> 1` at lock) converge
 *       at the same instant; enforces `<= 3` flashes/s unless `allowStrobe: true`.
 *   T3.fx.lockOn(ctx, f, { box, pad = 24, hue = 190, accentHue = 38, tag = null, leader = null, plate = null,
 *                          screenFlash = 0.14, ...atOpts } = {})
 *   T3.fx.lockOnPlate(ctx, x, y, w, h, { hue = 190, alpha = 1, opacity = 0.74 } = {})
 *   T3.fx.lockOnLeader(ctx, from, elbow, to, progress, { hue = 190, alpha = 1, pulse = 0 } = {})
 *
 * Units: f/at/dur in frames, coordinates/box/radius/arc in px, hue in degrees, breathe/stagger in 0..1.
 * Load order: engine.js, ez.js, moves.js, then this module.
 * Cost per frame at 1920 x 1080: particleMorph (900 pts) ~1.8 ms; lockOn ~0.25 ms.
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_morph.mjs, assets/examples/tools/test_r6_b4_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/morph.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ;
  if (!T3 || !EZ) {
    throw err('engine.js and ez.js are required; load them before morph.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('morph')) {
    throw err('module "morph" is already registered; load lib/motion/morph.js only once');
  }
  const prevFx = T3.fx || {};
  for (const k of ['particleMorph', 'lockOnAt', 'lockOn', 'lockOnPlate', 'lockOnLeader']) {
    if (k in prevFx) throw err(`T3.fx.${k} already exists; remove conflicting definition before loading morph.js`);
  }

  const TAU = Math.PI * 2;
  const DEG = Math.PI / 180;
  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const rs = () => (window.T3 && T3.RS) || 1;
  const quinticIO = (u) => {
    const t = clamp(u, 0, 1);
    return t * t * t * (t * (t * 6 - 15) + 10);
  };
  const cubicOut = (u) => 1 - Math.pow(1 - clamp(u, 0, 1), 3);

  function resolveFps(fpsOpt) {
    const v = fpsOpt != null ? +fpsOpt : (typeof T3.FPS === 'number' && T3.FPS > 0 ? T3.FPS : 24);
    if (!Number.isFinite(v) || v <= 0) throw err('fps must be a positive number');
    return v;
  }

  function mulberry(seed) {
    let a = (seed | 0) ^ 0x6d2b79f5;
    return function () {
      a = (a + 0x6d2b79f5) | 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function parseRgb255(col) {
    if (Array.isArray(col) && col.length >= 3) {
      const mx = Math.max(+col[0], +col[1], +col[2]);
      const sc = mx <= 1.001 && mx > 0 ? 255 : 1;
      return [Math.round(+col[0] * sc), Math.round(+col[1] * sc), Math.round(+col[2] * sc)];
    }
    const s = String(col || '#88f4ff').trim();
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
    return [140, 240, 255];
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

  // ============================================================================
  // 1. fx.particle-morph (`firefly-pointillism/demo/engine.py`)
  // ============================================================================
  function part1By1(n) {
    let x = n & 0x0000ffff;
    x = (x | (x << 8)) & 0x00ff00ff;
    x = (x | (x << 4)) & 0x0f0f0f0f;
    x = (x | (x << 2)) & 0x33333333;
    x = (x | (x << 1)) & 0x55555555;
    return x >>> 0;
  }

  function mortonKey(x, y, w, h) {
    const qx = clamp(Math.round((x / Math.max(1, w)) * 65535), 0, 65535);
    const qy = clamp(Math.round((y / Math.max(1, h)) * 65535), 0, 65535);
    return ((part1By1(qy) << 1) | part1By1(qx)) >>> 0;
  }

  function sortByMorton(pts, w, h) {
    return pts
      .map((p, idx) => ({ p, idx, k: mortonKey(p[0], p[1], w, h) }))
      .sort((a, b) => (a.k - b.k) || (a.idx - b.idx))
      .map((item) => item.p);
  }

  function sampleCanvas(srcOrFn, count = 900, opts = {}) {
    const N = Math.max(1, Math.round(+count));
    const w = Math.max(2, Math.round(opts.w == null ? 1920 : +opts.w));
    const h = Math.max(2, Math.round(opts.h == null ? 1080 : +opts.h));
    const thr = clamp(opts.threshold == null ? 0.18 : +opts.threshold, 0.01, 0.99) * 255;
    const R = mulberry((opts.seed == null ? 1 : +opts.seed) * 197 + 13);

    // Sample on a manageable raster (~480x270 max) for fast deterministic CDF importance sampling
    const sw = Math.min(w, 480);
    const sh = Math.max(2, Math.round((h / w) * sw));
    const cv = makeCanvas(sw, sh, opts.refCtx || null);
    if (!cv) throw err('particleMorph.sampleCanvas: unable to create sampling canvas (pass refCtx in Node)');
    const sx = cv.getContext('2d');
    sx.setTransform(1, 0, 0, 1, 0, 0);
    sx.clearRect(0, 0, sw, sh);
    if (typeof srcOrFn === 'function') {
      sx.save();
      sx.scale(sw / w, sh / h);
      srcOrFn(sx, w, h);
      sx.restore();
    } else if (srcOrFn) {
      sx.drawImage(srcOrFn, 0, 0, sw, sh);
    } else {
      throw err('particleMorph.sampleCanvas: srcOrFn is required');
    }

    const d = sx.getImageData(0, 0, sw, sh).data;
    const cand = [];
    let wSum = 0;
    for (let y = 0; y < sh; y++) {
      for (let x = 0; x < sw; x++) {
        const i = (y * sw + x) * 4;
        const a = d[i + 3];
        const lum = Math.max(d[i], d[i + 1], d[i + 2]);
        const strength = (a / 255) * lum;
        if (strength >= thr) {
          wSum += strength;
          cand.push([x, y, d[i], d[i + 1], d[i + 2], wSum]);
        }
      }
    }
    if (!cand.length) {
      // Fallback ring if blank canvas was supplied
      const out = [];
      for (let i = 0; i < N; i++) {
        const ang = (i / N) * TAU;
        out.push([w * 0.5 + Math.cos(ang) * h * 0.25, h * 0.5 + Math.sin(ang) * h * 0.25, 160, 240, 255]);
      }
      return out;
    }

    const scaleX = w / sw, scaleY = h / sh;
    const out = new Array(N);
    // Stratified systematic resampling across cumulative weight so coverage is smooth and deterministic
    const offset = R() / N;
    let ptr = 0;
    for (let k = 0; k < N; k++) {
      const target = ((k / N) + offset) % 1 * wSum;
      while (ptr < cand.length - 1 && cand[ptr][5] < target) ptr++;
      const c = cand[ptr];
      const jx = (c[0] + R()) * scaleX;
      const jy = (c[1] + R()) * scaleY;
      out[k] = [jx, jy, c[2], c[3], c[4]];
    }
    return out;
  }

  function sampleShapes(shapes, count = 900, opts = {}) {
    if (!Array.isArray(shapes) || !shapes.length) {
      throw err('particleMorph.sampleShapes: shapes must be a non-empty array');
    }
    const N = Math.max(1, Math.round(+count));
    const R = mulberry((opts.seed == null ? 1 : +opts.seed) * 311 + 7);
    const weights = shapes.map((s) => Math.max(0.05, s.weight == null ? 1 : +s.weight));
    const totW = weights.reduce((a, b) => a + b, 0);
    const counts = weights.map((w) => Math.floor((w / totW) * N));
    let rem = N - counts.reduce((a, b) => a + b, 0);
    let idx = 0;
    while (rem > 0) { counts[idx % counts.length]++; idx++; rem--; }

    const out = [];
    for (let si = 0; si < shapes.length; si++) {
      const sh = shapes[si], cnt = counts[si];
      const rgb = parseRgb255(sh.color || '#7df9ff');
      for (let i = 0; i < cnt; i++) {
        const kind = sh.kind || 'ring';
        if (kind === 'circle' || kind === 'disc') {
          const ang = R() * TAU;
          const rr = (sh.r || 120) * Math.sqrt(R());
          out.push([(sh.cx || 960) + Math.cos(ang) * rr, (sh.cy || 540) + Math.sin(ang) * rr, rgb[0], rgb[1], rgb[2]]);
        } else if (kind === 'line') {
          const u = R();
          const spread = (R() - 0.5) * (sh.thickness || 4);
          const dx = sh.x1 - sh.x0, dy = sh.y1 - sh.y0, L = Math.hypot(dx, dy) || 1;
          out.push([lerp(sh.x0, sh.x1, u) - (dy / L) * spread, lerp(sh.y0, sh.y1, u) + (dx / L) * spread, rgb[0], rgb[1], rgb[2]]);
        } else if (kind === 'rect') {
          const outline = sh.outline !== false && R() < 0.65;
          let px, py;
          if (outline) {
            const p = R() * 2 * (sh.w + sh.h);
            if (p < sh.w) { px = sh.x + p; py = sh.y; }
            else if (p < sh.w + sh.h) { px = sh.x + sh.w; py = sh.y + (p - sh.w); }
            else if (p < 2 * sh.w + sh.h) { px = sh.x + (2 * sh.w + sh.h - p); py = sh.y + sh.h; }
            else { px = sh.x; py = sh.y + (2 * (sh.w + sh.h) - p); }
            px += (R() - 0.5) * 3; py += (R() - 0.5) * 3;
          } else {
            px = sh.x + R() * sh.w; py = sh.y + R() * sh.h;
          }
          out.push([px, py, rgb[0], rgb[1], rgb[2]]);
        } else {
          // ring / star
          const ang = (i / Math.max(1, cnt)) * TAU + (R() - 0.5) * 0.08;
          const baseR = sh.points
            ? lerp(sh.rInner || (sh.r || 160) * 0.45, sh.r || 160, 0.5 + 0.5 * Math.cos(ang * sh.points))
            : (sh.r || 160);
          const rr = baseR + (R() - 0.5) * (sh.spread == null ? 6 : +sh.spread);
          out.push([(sh.cx || 960) + Math.cos(ang) * rr, (sh.cy || 540) + Math.sin(ang) * rr, rgb[0], rgb[1], rgb[2]]);
        }
      }
    }
    return out;
  }

  function normalizeStatePoints(st, count, w, h, seed, refCtx) {
    if (typeof st === 'function') return sampleCanvas(st, count, { w, h, seed, refCtx });
    if (st && Array.isArray(st.shapes)) return sampleShapes(st.shapes, count, { seed });
    if (Array.isArray(st)) {
      if (!st.length) throw err('particleMorph.createPool: state point array cannot be empty');
      const out = new Array(count);
      for (let i = 0; i < count; i++) {
        const src = st[i % st.length];
        const rgb = src.length >= 5 ? [src[2], src[3], src[4]] : parseRgb255(src[2] || '#7df9ff');
        out[i] = [+src[0], +src[1], rgb[0], rgb[1], rgb[2]];
      }
      return out;
    }
    if (st && st.getContext) return sampleCanvas(st, count, { w, h, seed, refCtx });
    throw err('particleMorph.createPool: each state must be a point array, { shapes }, canvas, or draw callback');
  }

  function createPool(opts = {}) {
    const count = Math.max(1, Math.round(opts.count == null ? 900 : +opts.count));
    const w = opts.w == null ? 1920 : +opts.w;
    const h = opts.h == null ? 1080 : +opts.h;
    const seed = opts.seed == null ? 1 : +opts.seed;
    const rawStates = Array.isArray(opts.states) ? opts.states : [];
    if (rawStates.length < 1) throw err('particleMorph.createPool: pass at least 1 state in `states`');

    const sortedStates = rawStates.map((st, idx) => {
      const pts = normalizeStatePoints(st, count, w, h, seed + idx * 53, opts.refCtx || null);
      return sortByMorton(pts, w, h);
    });

    const R = mulberry(seed * 977 + 31);
    const delay = new Float32Array(count);
    const phase = new Float32Array(count);
    const sizeMul = new Float32Array(count);
    const arcSign = new Float32Array(count);
    for (let i = 0; i < count; i++) {
      delay[i] = R();
      phase[i] = R() * TAU;
      sizeMul[i] = 0.72 + R() * 0.68;
      arcSign[i] = (R() < 0.5 ? -1 : 1) * (0.4 + R() * 0.8);
    }

    return Object.freeze({
      count,
      w,
      h,
      seed,
      states: sortedStates,
      delay,
      phase,
      sizeMul,
      arcSign,
    });
  }

  function morphAt(pool, f, opts = {}) {
    if (!pool || !Array.isArray(pool.states) || !pool.count) {
      throw err('particleMorph.at: valid pool from T3.fx.particleMorph.createPool(...) is required');
    }
    if (!Number.isFinite(f)) throw err('particleMorph.at: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const N = pool.count;
    const numStates = pool.states.length;
    const stagger = clamp(opts.stagger == null ? 0.28 : +opts.stagger, 0, 0.85);
    const arcAmp = opts.arc == null ? 28 : +opts.arc;
    const breatheAmp = opts.breathe == null ? 0.22 : +opts.breathe;

    // Resolve active state pair `[sA, sB, uGlobal, transDur]`
    const transitions = Array.isArray(opts.transitions) && opts.transitions.length > 0
      ? opts.transitions
      : (numStates >= 2 ? [{ from: 0, to: 1, at: opts.at == null ? 0 : +opts.at, dur: opts.dur == null ? 36 : +opts.dur }] : []);

    let idxA = 0, idxB = 0, uGlobal = 0, curDur = 36, activeTrans = false;
    for (let ti = 0; ti < transitions.length; ti++) {
      const tr = transitions[ti];
      const tAt = +tr.at;
      const tDur = Math.max(1, tr.dur == null ? (opts.dur == null ? 36 : +opts.dur) : +tr.dur);
      const fromIdx = clamp(tr.from == null ? ti : +tr.from, 0, numStates - 1);
      const toIdx = clamp(tr.to == null ? Math.min(numStates - 1, fromIdx + 1) : +tr.to, 0, numStates - 1);
      if (f < tAt) {
        if (ti === 0) { idxA = fromIdx; idxB = fromIdx; uGlobal = 0; }
        break;
      }
      if (f >= tAt && f < tAt + tDur) {
        idxA = fromIdx; idxB = toIdx;
        uGlobal = (f - tAt) / tDur;
        curDur = tDur;
        activeTrans = true;
        break;
      }
      idxA = toIdx; idxB = toIdx; uGlobal = 0;
    }

    const SA = pool.states[idxA];
    const SB = pool.states[idxB];
    const points = new Array(N);
    const span = Math.max(0.05, 1 - stagger);
    const tSec = f / fps;

    for (let i = 0; i < N; i++) {
      const a = SA[i], b = SB[i];
      let px, py, vx = 0, vy = 0, r, g, bl;
      if (!activeTrans || idxA === idxB) {
        // Settled breathing: subtle 1.5 px firefly drift + brightness pulse
        const ph = pool.phase[i] + tSec * 2.6;
        px = a[0] + Math.cos(ph) * 1.3;
        py = a[1] + Math.sin(ph * 1.3) * 1.3;
        r = a[2]; g = a[3]; bl = a[4];
      } else {
        const d = pool.delay[i] * stagger;
        const u = clamp((uGlobal - d) / span, 0, 1);
        const e = quinticIO(u);
        const dx = b[0] - a[0], dy = b[1] - a[1];
        const dist = Math.hypot(dx, dy) || 1;
        const nx = -dy / dist, ny = dx / dist;
        const arc = Math.sin(u * Math.PI) * arcAmp * pool.arcSign[i] * Math.min(1, dist / 140);
        px = lerp(a[0], b[0], e) + nx * arc;
        py = lerp(a[1], b[1], e) + ny * arc;

        // Instantaneous velocity per frame for 180-deg motion-shutter streaks (`firefly-pointillism` fast flight)
        const du = 1 / (curDur * span);
        const de = 30 * u * u * (1 - u) * (1 - u) * du;
        const dArc = Math.cos(u * Math.PI) * Math.PI * du * arcAmp * pool.arcSign[i] * Math.min(1, dist / 140);
        vx = dx * de + nx * dArc;
        vy = dy * de + ny * dArc;

        r = lerp(a[2], b[2], e);
        g = lerp(a[3], b[3], e);
        bl = lerp(a[4], b[4], e);
      }
      const lum = clamp(1 + breatheAmp * Math.sin(pool.phase[i] + tSec * 3.4), 0.35, 1.45);
      points[i] = { x: px, y: py, vx, vy, r, g, b: bl, lum, radius: pool.sizeMul[i] };
    }

    return { count: N, stateA: idxA, stateB: idxB, progress: uGlobal, activeTransition: activeTrans, points };
  }

  // Cached soft radial glow sprite per quantized hue for fast 900+ particle additive splatting
  const spriteCache = new Map();
  function getGlowSprite(r, g, b, refCtx) {
    const qr = (r >> 3) << 3, qg = (g >> 3) << 3, qb = (b >> 3) << 3;
    const key = `${qr},${qg},${qb}`;
    if (spriteCache.has(key)) return spriteCache.get(key);
    if (spriteCache.size >= 128) spriteCache.delete(spriteCache.keys().next().value);
    const S = 32;
    const c = makeCanvas(S, S, refCtx);
    if (!c) return null;
    const x = c.getContext('2d');
    const img = x.createImageData(S, S);
    const d = img.data;
    const half = (S - 1) * 0.5;
    for (let py = 0; py < S; py++) {
      for (let px = 0; px < S; px++) {
        const rr = Math.hypot(px - half, py - half) / half;
        if (rr >= 1) continue;
        const core = Math.exp(-rr * rr * 9.5);
        const halo = Math.exp(-rr * rr * 2.4) * 0.32;
        const a = clamp(core + halo, 0, 1);
        const i = (py * S + px) * 4;
        d[i] = Math.round(clamp(qr + core * 95, 0, 255));
        d[i + 1] = Math.round(clamp(qg + core * 95, 0, 255));
        d[i + 2] = Math.round(clamp(qb + core * 95, 0, 255));
        d[i + 3] = Math.round(a * 255);
      }
    }
    x.putImageData(img, 0, 0);
    spriteCache.set(key, c);
    return c;
  }

  function morphDraw(ctx, pool, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('particleMorph.draw: ctx must be a 2D canvas context');
    const st = morphAt(pool, f, opts);
    const R = rs();
    const x0 = opts.x == null ? 0 : Math.round(+opts.x);
    const y0 = opts.y == null ? 0 : Math.round(+opts.y);
    const w = opts.w == null ? Math.round(ctx.canvas.width / R) - x0 : Math.round(+opts.w);
    const h = opts.h == null ? Math.round(ctx.canvas.height / R) - y0 : Math.round(+opts.h);
    const baseR = opts.radius == null ? 3.2 : +opts.radius;
    const haloScale = opts.halo == null ? 3.4 : +opts.halo;
    const shutter = opts.shutter == null ? 0.65 : +opts.shutter;

    ctx.save();
    ctx.beginPath(); ctx.rect(x0, y0, w, h); ctx.clip();
    if (opts.bg !== null) {
      ctx.fillStyle = opts.bg || '#03050a';
      ctx.fillRect(x0, y0, w, h);
    }
    ctx.translate(x0, y0);
    ctx.globalCompositeOperation = 'lighter';
    ctx.lineCap = 'round';

    for (let i = 0; i < st.points.length; i++) {
      const pt = st.points[i];
      const spd = Math.hypot(pt.vx, pt.vy);
      const rad = baseR * pt.radius;
      const spr = getGlowSprite(pt.r | 0, pt.g | 0, pt.b | 0, ctx);

      if (spd > 2.2 && shutter > 0) {
        const dx = pt.vx * shutter * 0.5, dy = pt.vy * shutter * 0.5;
        ctx.globalAlpha = clamp(0.48 * pt.lum, 0, 1);
        ctx.strokeStyle = `rgb(${Math.round(pt.r)},${Math.round(pt.g)},${Math.round(pt.b)})`;
        ctx.lineWidth = Math.max(1.2, rad * 1.15);
        ctx.beginPath();
        ctx.moveTo(pt.x - dx, pt.y - dy);
        ctx.lineTo(pt.x + dx, pt.y + dy);
        ctx.stroke();
      }

      if (spr) {
        const drawDim = rad * haloScale * 2;
        ctx.globalAlpha = clamp(0.82 * pt.lum, 0, 1);
        ctx.drawImage(spr, pt.x - drawDim * 0.5, pt.y - drawDim * 0.5, drawDim, drawDim);
      } else {
        ctx.globalAlpha = clamp(0.85 * pt.lum, 0, 1);
        ctx.fillStyle = `rgb(${Math.round(pt.r)},${Math.round(pt.g)},${Math.round(pt.b)})`;
        ctx.beginPath();
        ctx.arc(pt.x, pt.y, rad, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
    return st;
  }

  // ============================================================================
  // 2. fx.lock-on (`styles/hologram-hud/demo/engine/hud.js`)
  // ============================================================================
  function checkFlashCeiling(lockFrames, fps, maxFlashesPerSec, allowStrobe) {
    if (allowStrobe || lockFrames.length <= 1) return;
    for (let i = 0; i < lockFrames.length; i++) {
      let c = 1;
      for (let j = i + 1; j < lockFrames.length; j++) {
        if (lockFrames[j] - lockFrames[i] < fps) c++;
      }
      if (c > maxFlashesPerSec) {
        throw err(`lockOnAt: ${c} target-lock flashes within 1s exceeds house-style §6 limit (${maxFlashesPerSec}/s); space locks apart or pass { allowStrobe: true }`);
      }
    }
  }

  function lockOnAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('lockOnAt: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const dur = opts.dur == null ? Math.max(3, Math.round(0.20 * fps)) : Math.round(+opts.dur);
    const flashFrames = Math.max(1, Math.round(opts.flashFrames == null ? 3 : +opts.flashFrames));
    const holdFrames = opts.holdFrames == null ? 48 : +opts.holdFrames;
    const maxFlashesPerSec = opts.maxFlashesPerSec == null ? 3 : +opts.maxFlashesPerSec;

    const starts = Array.isArray(opts.hits)
      ? opts.hits.map((v) => +v).sort((a, b) => a - b)
      : [opts.at == null ? 0 : +opts.at];
    if (!starts.length || starts.some((v) => !Number.isFinite(v))) {
      throw err('lockOnAt: pass a finite `at` or non-empty `hits` array');
    }
    // Flash occurs at the exact lock landing moment `start + dur`
    const lockLandings = starts.map((s) => s + dur);
    checkFlashCeiling(lockLandings, fps, maxFlashesPerSec, !!opts.allowStrobe);

    let chosen = starts[0], chosenIdx = 0;
    for (let i = 0; i < starts.length; i++) {
      if (f >= starts[i]) { chosen = starts[i]; chosenIdx = i; }
    }

    if (f < chosen) {
      return { active: false, locked: false, k: 0, scale: 1.9, rotDeg: 45, alpha: 0, flash: 0, hitIndex: -1 };
    }
    const elapsed = f - chosen;
    if (holdFrames != null && elapsed > dur + holdFrames) {
      return { active: false, locked: false, k: 1, scale: 1.0, rotDeg: 0, alpha: 0, flash: 0, hitIndex: chosenIdx };
    }

    const k = clamp(elapsed / Math.max(1, dur), 0, 1);
    const e = cubicOut(k);
    const scale = lerp(1.9, 1.0, e);
    const rotDeg = lerp(45, 0, e);
    const alpha = clamp(k * 4, 0, 1);
    const lockDt = elapsed - dur;
    // Scale -> 1, rot -> 0, and white flash converge at the exact moment `elapsed === dur`!
    const flash = (lockDt >= -0.5 && lockDt < flashFrames)
      ? clamp(1 - Math.max(0, lockDt) / flashFrames, 0, 1)
      : 0;

    return {
      active: true,
      locked: k >= 1,
      k,
      e,
      scale,
      rotDeg,
      alpha,
      flash,
      hitIndex: chosenIdx,
      chosenAt: chosen,
      dur,
    };
  }

  function hudColors(hue, accentHue) {
    return {
      line: (a) => `hsla(${hue},100%,72%,${clamp(a).toFixed(3)})`,
      hi: (a) => `hsla(${hue},60%,95%,${clamp(a).toFixed(3)})`,
      dim: (a) => `hsla(${hue},70%,52%,${clamp(a).toFixed(3)})`,
      acc: (a) => `hsla(${accentHue},100%,64%,${clamp(a).toFixed(3)})`,
      bg0: '#02090e',
    };
  }

  function strokeCorners(ctx, x0, y0, x1, y1, L) {
    ctx.beginPath();
    ctx.moveTo(x0, y0 + L); ctx.lineTo(x0, y0); ctx.lineTo(x0 + L, y0);
    ctx.moveTo(x1 - L, y0); ctx.lineTo(x1, y0); ctx.lineTo(x1, y0 + L);
    ctx.moveTo(x1, y1 - L); ctx.lineTo(x1, y1); ctx.lineTo(x1 - L, y1);
    ctx.moveTo(x0 + L, y1); ctx.lineTo(x0, y1); ctx.lineTo(x0, y1 - L);
    ctx.stroke();
  }

  function lockOnPlate(ctx, x, y, w, h, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('lockOnPlate: ctx must be a 2D canvas context');
    const a = clamp(opts.alpha == null ? 1 : +opts.alpha, 0, 1);
    if (a <= 0 || w <= 0 || h <= 0) return;
    const T = hudColors(opts.hue == null ? 190 : +opts.hue, 38);
    const op = opts.opacity == null ? 0.74 : +opts.opacity;

    ctx.save();
    ctx.globalCompositeOperation = 'source-over';
    ctx.fillStyle = `rgba(1,8,12,${(op * a).toFixed(3)})`;
    ctx.fillRect(x, y, w, h);
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = T.line(0.30 * a);
    ctx.lineWidth = 1;
    ctx.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    ctx.strokeStyle = T.line(0.75 * a);
    ctx.lineWidth = 1.5;
    strokeCorners(ctx, x, y, x + w, y + h, Math.min(10, w * 0.2, h * 0.2));
    ctx.restore();
  }

  function lockOnLeader(ctx, from, elbow, to, progress, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('lockOnLeader: ctx must be a 2D canvas context');
    const p = clamp(+progress, 0, 1);
    if (p <= 0) return;
    const a = clamp(opts.alpha == null ? 1 : +opts.alpha, 0, 1);
    const T = hudColors(opts.hue == null ? 190 : +opts.hue, 38);
    const d1 = Math.hypot(elbow[0] - from[0], elbow[1] - from[1]) || 1e-4;
    const d2 = Math.hypot(to[0] - elbow[0], to[1] - elbow[1]) || 1e-4;
    let L = (d1 + d2) * p;

    ctx.save();
    ctx.globalCompositeOperation = 'lighter';
    ctx.strokeStyle = T.line(0.88 * a);
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.moveTo(from[0], from[1]);
    if (L <= d1) {
      ctx.lineTo(lerp(from[0], elbow[0], L / d1), lerp(from[1], elbow[1], L / d1));
    } else {
      ctx.lineTo(elbow[0], elbow[1]);
      L -= d1;
      ctx.lineTo(lerp(elbow[0], to[0], L / d2), lerp(elbow[1], to[1], L / d2));
    }
    ctx.stroke();

    const ra = clamp(p * 5, 0, 1);
    ctx.beginPath(); ctx.arc(from[0], from[1], 9 * ra, 0, TAU); ctx.stroke();
    ctx.fillStyle = T.hi(a);
    ctx.beginPath(); ctx.arc(from[0], from[1], 3.2, 0, TAU); ctx.fill();
    if (opts.pulse > 0) {
      const pu = clamp(+opts.pulse, 0, 1);
      ctx.strokeStyle = T.line(a * (1 - pu));
      ctx.beginPath(); ctx.arc(from[0], from[1], 9 + 26 * pu, 0, TAU); ctx.stroke();
    }
    ctx.restore();
  }

  function lockOn(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('lockOn: ctx must be a 2D canvas context');
    if (!Array.isArray(opts.box) || opts.box.length < 4) {
      throw err('lockOn: `box: [x0, y0, x1, y1]` is required');
    }
    const st = lockOnAt(f, opts);
    if (!st.active || st.alpha <= 0.002) return st;

    const pad = opts.pad == null ? 24 : +opts.pad;
    const x0 = +opts.box[0] - pad, y0 = +opts.box[1] - pad;
    const x1 = +opts.box[2] + pad, y1 = +opts.box[3] + pad;
    const cx = (x0 + x1) * 0.5, cy = (y0 + y1) * 0.5;
    const hw = ((x1 - x0) * 0.5) * st.scale;
    const hh = ((y1 - y0) * 0.5) * st.scale;
    const T = hudColors(opts.hue == null ? 190 : +opts.hue, opts.accentHue == null ? 38 : +opts.accentHue);
    const isFlash = st.flash > 0.05;

    ctx.save();
    // Simultaneous subtle white lock flash at exact lock convergence
    const scrFlash = (opts.screenFlash == null ? 0.14 : +opts.screenFlash) * st.flash;
    if (scrFlash > 0.002) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = `rgba(240,252,255,${scrFlash.toFixed(4)})`;
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      ctx.restore();
    }

    ctx.translate(cx, cy);
    ctx.rotate(st.rotDeg * DEG);
    ctx.globalCompositeOperation = 'lighter';
    const L = Math.min(hw, hh) * 0.38 + 8;
    ctx.strokeStyle = isFlash ? T.hi(st.alpha) : T.line(0.92 * st.alpha);
    ctx.lineWidth = isFlash ? 3.4 : 2.2;
    strokeCorners(ctx, -hw, -hh, hw, hh, L);

    // Centre crosshair + edge midpoint ticks
    ctx.lineWidth = 1.2;
    ctx.strokeStyle = isFlash ? T.hi(0.85 * st.alpha) : T.line(0.55 * st.alpha);
    ctx.beginPath();
    ctx.moveTo(-10, 0); ctx.lineTo(10, 0); ctx.moveTo(0, -10); ctx.lineTo(0, 10);
    ctx.moveTo(-hw, 0); ctx.lineTo(-hw + 10, 0); ctx.moveTo(hw, 0); ctx.lineTo(hw - 10, 0);
    ctx.moveTo(0, -hh); ctx.lineTo(0, -hh + 10); ctx.moveTo(0, hh); ctx.lineTo(0, hh - 10);
    ctx.stroke();
    ctx.restore();

    if (opts.tag && st.e > 0.80) {
      const ta = st.alpha * clamp((st.e - 0.80) * 5, 0, 1);
      ctx.save();
      ctx.font = opts.font || '700 18px monospace';
      ctx.textBaseline = 'bottom';
      ctx.textAlign = 'left';
      const tw = (typeof ctx.measureText === 'function' ? ctx.measureText(opts.tag).width : opts.tag.length * 11) + 20;
      const tx = cx - hw, ty = cy - hh - 8;
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = isFlash ? T.hi(0.96 * ta) : T.line(0.90 * ta);
      ctx.fillRect(tx, ty - 26, tw, 26);
      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = T.bg0;
      ctx.fillText(opts.tag, tx + 10, ty - 4);
      ctx.restore();
    }

    if (opts.leader && st.locked) {
      const lProg = clamp((f - (st.chosenAt + st.dur)) / 12, 0, 1);
      lockOnLeader(ctx, opts.leader.from || [cx + hw, cy], opts.leader.elbow, opts.leader.to, lProg, {
        hue: opts.hue, alpha: st.alpha, pulse: st.flash,
      });
      if (opts.plate) {
        lockOnPlate(ctx, opts.plate.x, opts.plate.y, opts.plate.w, opts.plate.h, { hue: opts.hue, alpha: st.alpha * lProg });
      }
    }
    return st;
  }

  T3.fx = Object.freeze(Object.assign({}, prevFx, {
    particleMorph: Object.freeze({
      sampleCanvas,
      sampleShapes,
      createPool,
      at: morphAt,
      draw: morphDraw,
    }),
    lockOnAt,
    lockOn,
    lockOnPlate,
    lockOnLeader,
  }));

  if (registry && Array.isArray(registry.modules)) {
    registry.modules.push('morph');
  }
})();
