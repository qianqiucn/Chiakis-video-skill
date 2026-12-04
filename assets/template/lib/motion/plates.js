/* lib/motion/plates.js — multi-plate registration reveal, vermilion seal stamp, stepped bands, and squeegee pulls (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: fx.plates, trans.squeegee
 *   Index: references/motion-library.md; reuses T3.look (`T3.look.drawPrint` in lib/look_fx.js) and T3.shake when loaded;
 *   flash restraint: references/house-style.md §6 (<= 3 full-frame flashes/s by default).
 *
 * API (defaults shown):
 *   T3.fx.plates.offsets(count, { radius = [1.5, 2.5], seed = 1 } = {}) -> [[dx, dy], ...]
 *       Deterministic per-plate misregistration vectors of magnitude `1.5..2.5` px in well-separated directions.
 *   T3.fx.plates.bandSteps(ctx, { x = 0, y0 = 0, w = 1920, y1 = 360, n = 5, colorA = null, colorB = '#e8866a', curve = 0 } = {})
 *       Stepped colour-band gradient (`silk.js` `bandSteps`): fills `colorA` (if given), then `n` progressively
 *       thinning horizontal stripes in `colorB` from `y0` to `y1`. Returns `{ bands: [{ top, bot, thickness }] }`.
 *   T3.fx.plates.stampLayer(ctx, srcOrFn, reveal = 1, { reg = [0, 0], shift = [5, -4], angle = -18, rough = 0.55,
 *                                                       seed = 1, blend = 'source-over', alpha = 1, screen = null,
 *                                                       color = null, x = 0, y = 0, w, h } = {})
 *       Reveals one colour plate (`reveal` in `0..1`, ~0.3 s) with a noisy diagonal ink-take wipe while sliding from
 *       `shift` (`[5, -4]` px) into fixed registration `reg`. When `screen` (`'dots'|'screen'|'two'|'sil'`) is set and
 *       `T3.look.drawPrint` (`lib/look_fx.js`) is loaded, delegates halftone/two-plate stylization to `T3.look`.
 *   T3.fx.plates.run(ctx, f, { at = 0, plates = [], plateDur = null, stagger = null, shift = [5, -4],
 *                              radius = [1.5, 2.5], seed = 1, fps } = {})
 *       fx.plates multi-plate sequence: stamps each plate over `~0.3 s` (`7` f @ 24 fps) staggered across `plates`.
 *   T3.fx.plates.seal(ctx, f, { at = 0, dur = null, text = '印', x = 960, y = 540, size = 96, color = '#b8412f',
 *                               white = true, rot = 0, seed = 1, shakeAmp = 8, flashAlpha = 0.22,
 *                               allowStrobe = false, fps } = {})
 *       Vermilion seal stamp (`1.35 -> 1.0` scale over `0.2 s` = `5` f @ 24 fps) with cached chipped-paste texture,
 *       same-frame decaying shake (`dx, dy` returned & applied via `T3.shake` when loaded), and warm impact flash.
 *   T3.trans.squeegeeAt(f, { at = 0, dur = 12, bpm, fps, accentLagBeats = 0.5, tail = 26 } = {})
 *       trans.squeegee schedule -> `{ mainP, accentP, lagFrames, active, done }`; linear constant-velocity pull,
 *       accent ink trailing main ink by `0.5` beat (`accentLagBeats`).
 *   T3.trans.squeegee(ctx, f, { at = 0, dur = 12, dir = 'down', tail = 26, step = 5, seed = 1, bpm, fps,
 *                               accentLagBeats = 0.5, main = null, accent = null, blade = true,
 *                               mainColor = '#22447c', accentColor = '#d8432b', x = 0, y = 0, w, h })
 *       trans.squeegee pull reveal: clips `main` and half-beat-delayed `accent` layers behind a `26`-unit ragged
 *       leading edge moving at constant speed, topped by the rubber squeegee blade and rolling wet ink bead.
 *   T3.trans.reink(ctx, f, { at = 0, dur = null, fps, angle = -5, tail = 50, from, to, beads = ['#d8432b'],
 *                            blade = true, seed = 3, x = 0, y = 0, w, h })
 *       trans.squeegee whole-sheet re-ink (`~0.35 s` = `8` f @ 24 fps): sweeps a wide angled squeegee across the frame,
 *       swapping ink colours (`from` -> `to`) while geometry stays locked in place.
 *
 * Units: f/at/dur/plateDur/stagger in frames, coordinates/reg/shift/tail/size in px, angle/rot in degrees, reveal/alpha 0..1.
 * Load order: engine.js, ez.js, moves.js, (optional look_fx.js, timing.js), then this module.
 * Cost per frame at 1920 x 1080: stampLayer ~1.8 ms (cached mask); squeegee / reink ~1.1 ms.
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_plates.mjs, assets/examples/tools/test_r6_b2_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/plates.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV || typeof MV.arrive !== 'function') {
    throw err('engine.js, ez.js and moves.js are required; load them before plates.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('plates')) {
    throw err('module "plates" is already registered; load lib/motion/plates.js only once');
  }
  const prevFx = T3.fx || {};
  if ('plates' in prevFx) throw err('T3.fx.plates already exists; remove conflicting definition before loading plates.js');
  const prevTrans = T3.trans || {};
  for (const k of ['squeegeeAt', 'squeegee', 'reink', 'drawSqueegee', 'wipePoints']) {
    if (k in prevTrans) throw err(`T3.trans.${k} already exists; remove conflicting definition before loading plates.js`);
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const ss = (t) => { const u = clamp(t, 0, 1); return u * u * (3 - 2 * u); };
  const DEG = Math.PI / 180;
  const TAU = Math.PI * 2;
  const rs = () => (window.T3 && T3.RS) || 1;
  const setBase = (c) => (window.T3 && T3.baseTransform ? T3.baseTransform(c) : c.setTransform(rs(), 0, 0, rs(), 0, 0));

  function resolveFps(fpsOpt) {
    const v = fpsOpt != null ? +fpsOpt : (typeof T3.FPS === 'number' && T3.FPS > 0 ? T3.FPS : 24);
    if (!Number.isFinite(v) || v <= 0) throw err('fps must be a positive number');
    return v;
  }

  function resolveBpm(bpmOpt) {
    if (bpmOpt != null) {
      const b = +bpmOpt;
      if (Number.isFinite(b) && b > 0) return b;
    }
    const cfg = typeof window !== 'undefined' && window.T3_CONFIG;
    if (cfg && Number.isFinite(+cfg.bpm) && +cfg.bpm > 0) return +cfg.bpm;
    return 120;
  }

  function mulberry(seed) {
    let s = (seed | 0) || 1;
    return function () {
      s = (s + 0x6d2b79f5) | 0;
      let t = Math.imul(s ^ (s >>> 15), 1 | s);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
  }

  function hash01(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  function hexRgb(hex) {
    const s = String(hex || '#333333').replace('#', '').trim();
    const full = s.length === 3 ? s[0] + s[0] + s[1] + s[1] + s[2] + s[2] : s.padEnd(6, '0');
    const n = parseInt(full.slice(0, 6), 16) || 0;
    return [(n >> 16) & 255, (n >> 8) & 255, n & 255];
  }

  function mixHex(a, b, t) {
    const A = hexRgb(a), B = hexRgb(b);
    const h = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
    return '#' + h(lerp(A[0], B[0], t)) + h(lerp(A[1], B[1], t)) + h(lerp(A[2], B[2], t));
  }

  function makeCanvas(w, h, refCtx) {
    if (typeof document !== 'undefined' && typeof document.createElement === 'function') {
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      return c;
    }
    if (refCtx && refCtx.canvas && refCtx.canvas.ownerDocument && typeof refCtx.canvas.ownerDocument.createElement === 'function') {
      const c = refCtx.canvas.ownerDocument.createElement('canvas');
      c.width = w; c.height = h;
      return c;
    }
    return null;
  }

  // ---- 1. fx.plates ----
  function offsets(count, opts = {}) {
    const n = Math.round(+count);
    if (!Number.isFinite(n) || n < 1) throw err('plates.offsets: count must be an integer >= 1');
    const rad = Array.isArray(opts.radius) && opts.radius.length >= 2 ? [+opts.radius[0], +opts.radius[1]] : [1.5, 2.5];
    if (!(rad[0] >= 0 && rad[1] >= rad[0])) throw err('plates.offsets: radius must be [min, max]');
    const R = mulberry(Math.round((opts.seed == null ? 1 : +opts.seed) * 977) + 13);
    const baseAngle = R() * TAU;
    const out = [];
    for (let i = 0; i < n; i++) {
      // Golden-angle / stratified directions so every plate pulls in a distinct direction
      const ang = baseAngle + (i / n) * TAU + (R() - 0.5) * (TAU / Math.max(3, n * 2.4));
      const mag = lerp(rad[0], rad[1], R());
      out.push([+(Math.cos(ang) * mag).toFixed(3), +(Math.sin(ang) * mag).toFixed(3)]);
    }
    return out;
  }

  function bandSteps(ctx, opts = {}) {
    const R = rs();
    const x = opts.x == null ? 0 : +opts.x;
    const w = opts.w == null ? (ctx && ctx.canvas ? ctx.canvas.width / R - x : 1920) : +opts.w;
    const y0 = opts.y0 == null ? 0 : +opts.y0;
    const y1 = opts.y1 == null ? 360 : +opts.y1;
    const n = Math.round(opts.n == null ? 5 : +opts.n);
    const curve = opts.curve == null ? 0 : +opts.curve;
    if (!Number.isFinite(n) || n < 1 || !(w > 0) || !(y1 > y0)) {
      throw err('plates.bandSteps: require w > 0, y1 > y0, and integer n >= 1');
    }
    const H = y1 - y0;
    const cell = H / n;
    const bands = [];
    for (let i = 0; i < n; i++) {
      const th = cell * (1 - (i + 0.5) / n) * 0.95 + 1.2;
      const top = y0 + cell * i;
      const bot = Math.min(y1, top + th);
      bands.push({ top, bot, thickness: bot - top });
    }
    if (ctx) {
      ctx.save();
      if (opts.colorA) {
        ctx.fillStyle = opts.colorA;
        ctx.fillRect(x, y0, w, H);
      }
      ctx.fillStyle = opts.colorB || '#e8866a';
      ctx.beginPath();
      for (const b of bands) {
        ctx.moveTo(x, b.top);
        for (let k = 0; k <= 24; k++) {
          const u = k / 24;
          ctx.lineTo(x + w * u, b.top + curve * Math.sin(u * Math.PI));
        }
        for (let k = 24; k >= 0; k--) {
          const u = k / 24;
          ctx.lineTo(x + w * u, b.bot + curve * Math.sin(u * Math.PI));
        }
        ctx.closePath();
      }
      ctx.fill();
      ctx.restore();
    }
    return { bands };
  }

  // Bounded cache of 16-step ink-take reveal fields (half-res fbm + angled sweep from ukiyoe/demo/print.js)
  const revealCache = new Map();
  const MAX_REVEAL_CACHE = 8;

  function getRevealField(mw, mh, seed, angleDeg, rough) {
    const key = `${mw}x${mh}|${seed}|${angleDeg.toFixed(1)}|${rough.toFixed(2)}`;
    if (revealCache.has(key)) return revealCache.get(key);
    if (revealCache.size >= MAX_REVEAL_CACHE) revealCache.delete(revealCache.keys().next().value);

    const cells = [64, 22, 8];
    const weights = [1, 0.65, 0.38];
    const fbm = new Float32Array(mw * mh);
    let wTot = 0;
    cells.forEach((cell, idx) => {
      const wt = weights[idx];
      wTot += wt;
      const R = mulberry((seed | 0) * 131 + idx * 97 + 17);
      const gw = Math.ceil(mw / cell) + 2, gh = Math.ceil(mh / cell) + 2;
      const g = new Float32Array(gw * gh);
      for (let i = 0; i < g.length; i++) g[i] = R();
      for (let y = 0; y < mh; y++) {
        const fy = y / cell, iy = fy | 0, ty = fy - iy, sy = ty * ty * (3 - 2 * ty);
        for (let x = 0; x < mw; x++) {
          const fx = x / cell, ix = fx | 0, tx = fx - ix, sx = tx * tx * (3 - 2 * tx);
          const o = iy * gw + ix;
          const v0 = g[o] + (g[o + 1] - g[o]) * sx;
          const v1 = g[o + gw] + (g[o + gw + 1] - g[o + gw]) * sx;
          fbm[y * mw + x] += (v0 + (v1 - v0) * sy) * wt;
        }
      }
    });
    const rad = angleDeg * DEG;
    const ux = Math.cos(rad), uy = Math.sin(rad);
    let pMin = Infinity, pMax = -Infinity;
    for (const [cx, cy] of [[0, 0], [1, 0], [0, 1], [1, 1]]) {
      const p = cx * ux + cy * uy;
      if (p < pMin) pMin = p;
      if (p > pMax) pMax = p;
    }
    const pSpan = Math.max(1e-4, pMax - pMin);
    const val = new Float32Array(mw * mh);
    for (let y = 0; y < mh; y++) {
      const ny = y / Math.max(1, mh - 1);
      for (let x = 0; x < mw; x++) {
        const nx = x / Math.max(1, mw - 1);
        const i = y * mw + x;
        const proj = ((nx * ux + ny * uy) - pMin) / pSpan;
        val[i] = (1 - proj) + (fbm[i] / wTot - 0.5) * rough;
      }
    }
    const out = { mw, mh, val, frames: new Map() };
    revealCache.set(key, out);
    return out;
  }

  function getRevealMaskCanvas(field, levelIdx, refCtx) {
    if (field.frames.has(levelIdx)) return field.frames.get(levelIdx);
    const c = makeCanvas(field.mw, field.mh, refCtx);
    if (!c) return null;
    const gx = c.getContext('2d');
    const img = gx.createImageData(field.mw, field.mh);
    const d = img.data;
    const thr = 1.32 - (levelIdx / 20) * 1.72;
    const val = field.val;
    for (let i = 0; i < val.length; i++) {
      d[i * 4 + 3] = Math.round(clamp((val[i] - thr) / 0.065, 0, 1) * 255);
    }
    gx.putImageData(img, 0, 0);
    field.frames.set(levelIdx, c);
    return c;
  }

  let plateWorkCv = null;
  function getPlateWork(w, h, refCtx) {
    if (!plateWorkCv) plateWorkCv = makeCanvas(w, h, refCtx);
    if (plateWorkCv && (plateWorkCv.width !== w || plateWorkCv.height !== h)) {
      plateWorkCv.width = w; plateWorkCv.height = h;
    }
    return plateWorkCv;
  }

  const bakedPlateWeak = typeof WeakMap === 'function' ? new WeakMap() : null;

  function renderPlateSource(targetCtx, srcOrFn, x, y, w, h, opts) {
    if (typeof srcOrFn === 'function') {
      srcOrFn(targetCtx, opts.color || '#1d3a66', w, h);
      return;
    }
    // Reuse T3.look (`fx.print-plate` in lib/look_fx.js) when screen mode or tint is requested and T3.look is loaded
    const look = T3.look;
    if (opts.screen && look && typeof look.drawPrint === 'function' && typeof look.bakePrint === 'function') {
      let B = (srcOrFn && srcOrFn.sil && srcOrFn.key) ? srcOrFn : (bakedPlateWeak && bakedPlateWeak.get(srcOrFn));
      if (!B) {
        B = look.bakePrint(srcOrFn, h);
        if (B && bakedPlateWeak && typeof srcOrFn === 'object') bakedPlateWeak.set(srcOrFn, B);
      }
      look.drawPrint(targetCtx, B, opts.screen, {
        x: x + w * 0.5,
        y: y + h * 0.5,
        h,
        a: opts.color || '#1d3a66',
        b: opts.accent || opts.color || '#b8412f',
        paper: opts.paper || '#f4efe6',
        ink: opts.ink || '#111216',
        off: opts.off || 0,
      });
      return;
    }
    if (opts.color && look && typeof look.tint === 'function') {
      const tinted = look.tint(srcOrFn, opts.color);
      targetCtx.drawImage(tinted, x, y, w, h);
      return;
    }
    targetCtx.drawImage(srcOrFn, x, y, w, h);
  }

  function stampLayer(ctx, srcOrFn, reveal = 1, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('plates.stampLayer: ctx must be a 2D canvas context');
    if (!srcOrFn) throw err('plates.stampLayer: srcOrFn is required');
    const rev = clamp(+reveal, 0, 1);
    if (rev <= 0) return { drawn: false, ox: 0, oy: 0 };

    const R = rs();
    const x = opts.x == null ? 0 : Math.round(+opts.x);
    const y = opts.y == null ? 0 : Math.round(+opts.y);
    const w = opts.w == null ? Math.round(ctx.canvas.width / R) - x : Math.round(+opts.w);
    const h = opts.h == null ? Math.round(ctx.canvas.height / R) - y : Math.round(+opts.h);
    const reg = Array.isArray(opts.reg) && opts.reg.length >= 2 ? [+opts.reg[0], +opts.reg[1]] : [0, 0];
    const shift = Array.isArray(opts.shift) && opts.shift.length >= 2 ? [+opts.shift[0], +opts.shift[1]] : [5, -4];
    const e = rev >= 1 ? 0 : 1 - ss(clamp(rev * 1.6, 0, 1));
    const ox = reg[0] + shift[0] * e;
    const oy = reg[1] + shift[1] * e;
    const alpha = clamp(opts.alpha == null ? 1 : +opts.alpha, 0, 1);
    if (alpha <= 0) return { drawn: false, ox, oy };

    if (rev >= 1) {
      ctx.save();
      ctx.globalAlpha *= alpha;
      if (opts.blend) ctx.globalCompositeOperation = opts.blend;
      ctx.translate(ox, oy);
      renderPlateSource(ctx, srcOrFn, x, y, w, h, opts);
      ctx.restore();
      return { drawn: true, ox, oy };
    }

    const pw = R === 1 ? w : Math.max(1, Math.round(w * R));
    const ph = R === 1 ? h : Math.max(1, Math.round(h * R));
    const work = getPlateWork(pw, ph, ctx);
    if (!work) return { drawn: false, ox, oy };
    const wx = work.getContext('2d');
    wx.save();
    wx.setTransform(1, 0, 0, 1, 0, 0);
    wx.globalCompositeOperation = 'source-over';
    wx.globalAlpha = 1;
    wx.clearRect(0, 0, pw, ph);
    if (R !== 1) setBase(wx);
    wx.translate(ox, oy);
    renderPlateSource(wx, srcOrFn, 0, 0, w, h, opts);
    wx.restore();

    const mw = Math.max(64, Math.min(480, Math.round(w * 0.25)));
    const mh = Math.max(36, Math.min(270, Math.round(h * 0.25)));
    const field = getRevealField(mw, mh, opts.seed == null ? 1 : +opts.seed, opts.angle == null ? -18 : +opts.angle, opts.rough == null ? 0.55 : +opts.rough);
    const lvl = Math.min(20, Math.floor(rev * 20.999));
    const maskCv = getRevealMaskCanvas(field, lvl, ctx);
    if (maskCv) {
      wx.save();
      wx.setTransform(1, 0, 0, 1, 0, 0);
      wx.globalCompositeOperation = 'destination-in';
      wx.drawImage(maskCv, 0, 0, pw, ph);
      wx.restore();
    }

    ctx.save();
    ctx.globalAlpha *= alpha;
    if (opts.blend) ctx.globalCompositeOperation = opts.blend;
    ctx.drawImage(work, x, y, w, h);
    ctx.restore();
    return { drawn: true, ox, oy };
  }

  function runPlates(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('plates.run: ctx must be a 2D canvas context');
    if (!Number.isFinite(f)) throw err('plates.run: f must be a finite frame number');
    const list = Array.isArray(opts.plates) ? opts.plates : [];
    if (!list.length) return { states: [] };
    const fps = resolveFps(opts.fps);
    const at = opts.at == null ? 0 : +opts.at;
    const plateDur = opts.plateDur == null ? Math.max(4, Math.round(0.30 * fps)) : +opts.plateDur;
    const stagger = opts.stagger == null ? Math.max(2, Math.round(0.16 * fps)) : +opts.stagger;
    const seed = opts.seed == null ? 1 : +opts.seed;
    const autoRegs = offsets(list.length, { radius: opts.radius || [1.5, 2.5], seed });
    const states = [];
    for (let i = 0; i < list.length; i++) {
      const p = list[i];
      const pAt = p.at == null ? at + i * stagger : +p.at;
      const pDur = p.dur == null ? plateDur : +p.dur;
      const rev = clamp((f - pAt) / Math.max(1e-4, pDur), 0, 1);
      const reg = p.reg || autoRegs[i];
      const srcOrFn = p.draw || p.src;
      if (srcOrFn && rev > 0) {
        stampLayer(ctx, srcOrFn, rev, {
          reg,
          shift: p.shift || opts.shift || [5, -4],
          angle: p.angle == null ? -18 + i * 7 : p.angle,
          rough: p.rough == null ? 0.55 : p.rough,
          seed: (p.seed == null ? seed + i * 19 : p.seed),
          blend: p.blend || 'source-over',
          alpha: p.alpha == null ? 1 : p.alpha,
          screen: p.screen || null,
          color: p.color || null,
          paper: p.paper || null,
          accent: p.accent || null,
          dot: p.dot || 7,
          x: opts.x, y: opts.y, w: opts.w, h: opts.h,
        });
      }
      states.push({ index: i, reveal: rev, reg });
    }
    return { states };
  }

  // Cached vermilion seal stamp (`ukiyoe/demo/print.js` `sealCanvas` + `drawSeal`)
  const sealCache = new Map();
  const MAX_SEAL_CACHE = 32;

  function buildSealCanvas(text, size, opts, refCtx) {
    const R = rs();
    const white = opts.white !== false;
    const seed = opts.seed == null ? 1 : +opts.seed;
    const col = opts.color || '#b8412f';
    const fontFamily = opts.family || 'serif';
    const key = `${text}|${size}|${white}|${seed}|${col}|${fontFamily}|${R}`;
    if (sealCache.has(key)) return sealCache.get(key);
    if (sealCache.size >= MAX_SEAL_CACHE) sealCache.delete(sealCache.keys().next().value);

    const pad = 6;
    const dim = Math.round(size + pad * 2);
    const pDim = R === 1 ? dim : Math.max(1, Math.round(dim * R));
    const c = makeCanvas(pDim, pDim, refCtx);
    if (!c) return null;
    const x = c.getContext('2d');
    const Rnd = mulberry(Math.round(seed * 313) + 7);
    const q = [
      [pad + Rnd() * 2, pad + Rnd() * 2],
      [pad + size - Rnd() * 2, pad + Rnd() * 2.5],
      [pad + size - Rnd() * 2, pad + size - Rnd() * 2],
      [pad + Rnd() * 2.5, pad + size - Rnd() * 2],
    ];
    x.save();
    if (R !== 1) setBase(x);
    x.fillStyle = col;
    if (white) {
      x.beginPath();
      q.forEach((pt, i) => (i ? x.lineTo(pt[0], pt[1]) : x.moveTo(pt[0], pt[1])));
      x.closePath();
      x.fill();
      x.globalCompositeOperation = 'destination-out';
    } else {
      x.lineWidth = Math.max(2, size * 0.075);
      x.strokeStyle = col;
      x.beginPath();
      q.forEach((pt, i) => (i ? x.lineTo(pt[0], pt[1]) : x.moveTo(pt[0], pt[1])));
      x.closePath();
      x.stroke();
    }
    x.fillStyle = white ? '#000000' : col;
    x.textAlign = 'center';
    x.textBaseline = 'middle';
    const chars = [...String(text || '印')];
    if (chars.length <= 1) {
      x.font = `700 ${Math.round(size * 0.72)}px ${fontFamily}`;
      x.fillText(chars[0] || '印', pad + size * 0.5, pad + size * 0.52);
    } else if (chars.length === 2) {
      x.font = `700 ${Math.round(size * 0.46)}px ${fontFamily}`;
      x.fillText(chars[0], pad + size * 0.5, pad + size * 0.30);
      x.fillText(chars[1], pad + size * 0.5, pad + size * 0.74);
    } else {
      x.font = `700 ${Math.round(size * 0.38)}px ${fontFamily}`;
      [[0.72, 0.29], [0.72, 0.73], [0.28, 0.29], [0.28, 0.73]].forEach(([u, v], i) => {
        if (chars[i]) x.fillText(chars[i], pad + size * u, pad + size * v);
      });
    }
    x.globalCompositeOperation = 'destination-out';
    const chips = Math.round(size * 1.4);
    for (let i = 0; i < chips; i++) {
      x.globalAlpha = 0.2 + Rnd() * 0.55;
      const edge = Rnd() < 0.5;
      const px = edge ? pad + (Rnd() < 0.5 ? Rnd() * 4 : size - Rnd() * 4) : pad + Rnd() * size;
      const py = edge ? pad + Rnd() * size : pad + (Rnd() < 0.5 ? Rnd() * 4 : size - Rnd() * 4);
      x.beginPath();
      x.arc(px, py, 0.5 + Rnd() * 1.7, 0, TAU);
      x.fill();
    }
    x.restore();
    sealCache.set(key, c);
    return c;
  }

  function seal(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('plates.seal: ctx must be a 2D canvas context');
    if (!Number.isFinite(f)) throw err('plates.seal: f must be a finite frame number');
    const R = rs();
    const fps = resolveFps(opts.fps);
    const at = opts.at == null ? 0 : +opts.at;
    const dur = opts.dur == null ? Math.max(3, Math.round(0.20 * fps)) : +opts.dur;
    if (f < at) return { active: false, landed: false, scale: 1.35, dx: 0, dy: 0, flash: 0 };

    const p = clamp((f - at) / Math.max(1e-4, dur), 0, 1);
    const scale = p < 1 ? lerp(1.35, 1.0, ss(clamp(p / 0.75, 0, 1))) : 1.0;
    const alpha = clamp(p / 0.35, 0, 1) * 0.94;
    const size = opts.size == null ? 96 : +opts.size;
    const cx = opts.x == null ? (ctx.canvas.width / R) * 0.5 : +opts.x;
    const cy = opts.y == null ? (ctx.canvas.height / R) * 0.5 : +opts.y;
    const rotRad = (opts.rot == null ? 0 : +opts.rot) * DEG;
    const shakeAmp = opts.shakeAmp == null ? 8 : +opts.shakeAmp;
    const flashAlpha = clamp(opts.flashAlpha == null ? 0.22 : +opts.flashAlpha, 0, 0.85);

    // Same-frame shake & flash on seal impact
    let dx = 0, dy = 0;
    if (shakeAmp > 0 && f >= at && f < at + 7) {
      if (typeof T3.shake === 'function') {
        const sh = T3.shake(f, at, { amp: shakeAmp, dur: 7 });
        dx = sh.x; dy = sh.y;
      } else {
        const k = (f - at) / 7;
        const env = shakeAmp * (1 - k) * (1 - k);
        dx = env * (Math.round(f - at) % 2 === 0 ? 1 : -1);
        dy = env * (hash01(f * 3.7 + 1) - 0.5);
      }
    }
    const flash = (flashAlpha > 0 && f >= at && f < at + 3) ? flashAlpha * (1 - (f - at) / 3) : 0;

    const c = buildSealCanvas(opts.text || '印', size, opts, ctx);
    ctx.save();
    if (flash > 0) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = `rgba(255, 248, 236, ${flash.toFixed(4)})`;
      ctx.fillRect(0, 0, ctx.canvas.width, ctx.canvas.height);
      ctx.restore();
    }
    if (c) {
      ctx.globalAlpha *= alpha;
      ctx.globalCompositeOperation = opts.normal ? 'source-over' : 'multiply';
      ctx.translate(cx + dx, cy + dy);
      ctx.rotate(rotRad);
      ctx.scale(scale, scale);
      if (R === 1) {
        ctx.drawImage(c, -c.width * 0.5, -c.height * 0.5);
      } else {
        const dim = Math.round(size + 12);
        ctx.drawImage(c, -dim * 0.5, -dim * 0.5, dim, dim);
      }
    }
    ctx.restore();
    return { active: p < 1, landed: p >= 1, scale, dx, dy, flash };
  }

  // ---- 2. trans.squeegee + trans.reink (`silkscreen-poster/demo/engine/silk.js` + `film.js`) ----
  function wipePoints(box, dir, p, seed = 1, tail = 26, step = 5) {
    const [x, y, w, h] = box;
    if (p <= 0) return { empty: true, full: false, poly: [], frontCoord: dir === 'down' ? y : dir === 'up' ? y + h : dir === 'right' ? x : x + w };
    const along = (dir === 'down' || dir === 'up') ? h : w;
    const across = (dir === 'down' || dir === 'up') ? w : h;
    const front = -tail + p * (along + tail * 2);
    const frontCoord = dir === 'down' ? y + front : dir === 'up' ? y + h - front : dir === 'right' ? x + front : x + w - front;
    if (p >= 1) return { empty: false, full: true, poly: [[x - 64, y - 64], [x + w + 64, y - 64], [x + w + 64, y + h + 64], [x - 64, y + h + 64]], frontCoord };

    const mapPt = (a, b) => {
      if (dir === 'down') return [x + a, y + b];
      if (dir === 'up') return [x + a, y + h - b];
      if (dir === 'right') return [x + b, y + a];
      return [x + w - b, y + a];
    };
    const far = -Math.max(w, h) - 120;
    const poly = [mapPt(-12, far)];
    const st = Math.max(2, +step || 5);
    for (let s = -12; s <= across + 12; s += st) {
      const idx = Math.floor(s / st);
      const n1 = hash01(idx * 7.13 + seed * 31.7);
      const n2 = hash01(Math.floor(idx / 3) * 3.7 + seed);
      const d = front - tail * (n1 * 0.65 + n2 * 0.35);
      poly.push(mapPt(s, d));
    }
    poly.push(mapPt(across + 12, far));
    return { empty: false, full: false, poly, frontCoord };
  }

  function clipPolygon(ctx, poly) {
    ctx.beginPath();
    for (let i = 0; i < poly.length; i++) {
      if (i === 0) ctx.moveTo(poly[i][0], poly[i][1]);
      else ctx.lineTo(poly[i][0], poly[i][1]);
    }
    ctx.closePath();
    ctx.clip();
  }

  function drawSqueegee(ctx, a, b, lead, o = {}) {
    const ux = b[0] - a[0], uy = b[1] - a[1];
    const L = Math.hypot(ux, uy) || 1;
    const tx = ux / L, ty = uy / L;
    const nx = lead[0], ny = lead[1];
    const s = o.scale == null ? 1 : +o.scale;
    const roll = o.roll == null ? 0 : +o.roll;
    const hd = o.handle == null ? 0.45 : +o.handle;
    const sd = o.seed == null ? 0 : +o.seed;
    const beads = Array.isArray(o.beads) && o.beads.length
      ? o.beads.map((bd, i, arr) => (typeof bd === 'string' ? { t0: i / arr.length, t1: (i + 1) / arr.length, color: bd } : bd))
      : [{ t0: 0, t1: 1, color: o.color || '#333333' }];

    const pt = (t, d) => [a[0] + tx * L * t + nx * d * s, a[1] + ty * L * t + ny * d * s];
    const fillPoly = (list, fill) => {
      ctx.beginPath();
      for (let i = 0; i < list.length; i++) {
        if (i === 0) ctx.moveTo(list[i][0], list[i][1]);
        else ctx.lineTo(list[i][0], list[i][1]);
      }
      ctx.closePath();
      ctx.fillStyle = fill;
      ctx.fill();
    };
    const ext = 18 / L;
    const back = -30 * hd;

    ctx.save();
    // Drop shadow
    ctx.save();
    ctx.globalAlpha *= (o.shadow == null ? 0.18 : +o.shadow);
    ctx.translate(-nx * 6 * s + 8 * s, -ny * 6 * s + 10 * s);
    fillPoly([pt(-ext, back - 4), pt(1 + ext, back - 4), pt(1 + ext, 6), pt(-ext, 6)], '#000000');
    ctx.restore();

    // Rolling wet ink bead ahead of the rubber blade
    const W0 = o.bead == null ? 24 : +o.bead;
    const wAt = (t) => W0 * (0.82 + 0.18 * Math.sin(t * 9 + sd) + 0.08 * Math.sin(t * 31 + sd * 2));
    for (const bd of beads) {
      const n = Math.max(12, Math.ceil((bd.t1 - bd.t0) * L / 8));
      const up = [], dn = [];
      for (let i = 0; i <= n; i++) {
        const t = lerp(bd.t0, bd.t1, i / n);
        up.push(pt(t, 3));
        dn.push(pt(t, 3 + wAt(t)));
      }
      const contour = up.concat(dn.slice().reverse());
      ctx.save();
      ctx.translate(5 * s, 7 * s);
      ctx.globalAlpha *= 0.22;
      fillPoly(contour, '#000000');
      ctx.restore();
      fillPoly(contour, bd.color);

      // Lit upper band + dark lower edge + rolling specular droplets
      const hiBand = [];
      for (let i = 0; i <= n; i++) { const t = lerp(bd.t0, bd.t1, i / n); hiBand.push(pt(t, 3 + wAt(t) * 0.14)); }
      for (let i = n; i >= 0; i--) { const t = lerp(bd.t0, bd.t1, i / n); hiBand.push(pt(t, 3 + wAt(t) * 0.48)); }
      fillPoly(hiBand, mixHex(bd.color, '#ffffff', 0.24));

      ctx.strokeStyle = 'rgba(255,255,255,0.45)';
      ctx.lineWidth = 2.2 * s;
      ctx.lineCap = 'round';
      ctx.beginPath();
      for (let i = 0; i <= n; i++) {
        const t = lerp(bd.t0, bd.t1, i / n);
        const p = pt(t, 3 + wAt(t) * 0.30);
        if (i === 0) ctx.moveTo(p[0], p[1]); else ctx.lineTo(p[0], p[1]);
      }
      ctx.stroke();

      ctx.fillStyle = 'rgba(255,255,255,0.76)';
      const span = (bd.t1 - bd.t0) * L, gap = 48;
      const startQ = (((roll * 60) % gap) + gap) % gap;
      const bladeAng = Math.atan2(ty, tx);
      for (let q = startQ; q < span; q += gap) {
        const t = bd.t0 + q / L;
        const p = pt(t, 3 + wAt(t) * 0.3);
        const r = (2.2 + 1.2 * hash01(Math.floor(q / gap) + sd)) * s;
        ctx.beginPath();
        if (typeof ctx.ellipse === 'function') {
          ctx.ellipse(p[0], p[1], r * 1.8, r, bladeAng, 0, TAU);
        } else {
          ctx.save();
          ctx.translate(p[0], p[1]);
          ctx.rotate(bladeAng);
          ctx.scale(1.8, 1);
          ctx.arc(0, 0, r, 0, TAU);
          ctx.restore();
        }
        ctx.fill();
      }
    }

    // Rubber blade + wooden handle + metal caps
    fillPoly([pt(-ext * 0.6, -2), pt(1 + ext * 0.6, -2), pt(1 + ext * 0.6, 4), pt(-ext * 0.6, 4)], o.bladeColor || '#23201e');
    fillPoly([pt(-ext * 0.6, 2.2), pt(1 + ext * 0.6, 2.2), pt(1 + ext * 0.6, 4), pt(-ext * 0.6, 4)], '#57524c');
    if (hd > 0) {
      fillPoly([pt(-ext, back), pt(1 + ext, back), pt(1 + ext, -2), pt(-ext, -2)], o.woodColor || '#c48a52');
      fillPoly([pt(-ext, back), pt(1 + ext, back), pt(1 + ext, back + 5 * hd), pt(-ext, back + 5 * hd)], '#d9a56c');
      for (const t of [-ext, 1 + ext - 6 / L]) {
        fillPoly([pt(t, back), pt(t + 6 / L, back), pt(t + 6 / L, -2), pt(t, -2)], '#9a958b');
      }
    }
    ctx.restore();
  }

  function squeegeeAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('squeegeeAt: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const bpm = resolveBpm(opts.bpm);
    const at = opts.at == null ? 0 : +opts.at;
    const dur = opts.dur == null ? 12 : +opts.dur;
    if (!Number.isFinite(at) || !Number.isFinite(dur) || dur <= 0) {
      throw err('squeegeeAt: at must be finite and dur must be > 0');
    }
    const accentLagBeats = opts.accentLagBeats == null ? 0.5 : +opts.accentLagBeats;
    const lagFrames = accentLagBeats * (60 / bpm) * fps;
    // Constant-velocity linear pull (`silk.js` §squeegee:匀速刮过, 强调色晚半拍)
    const mainP = clamp((f - at) / dur, 0, 1);
    const accentP = clamp((f - (at + lagFrames)) / dur, 0, 1);
    const hasAccent = opts.hasAccent !== false;
    const endF = hasAccent ? at + lagFrames + dur : at + dur;
    return {
      mainP,
      accentP,
      lagFrames,
      active: f > at && f < endF,
      done: f >= endF,
    };
  }

  function bladeEndpoints(box, dir, frontCoord) {
    const [x, y, w, h] = box;
    if (dir === 'down') return { a: [x - 24, frontCoord], b: [x + w + 24, frontCoord], lead: [0, 1] };
    if (dir === 'up') return { a: [x - 24, frontCoord], b: [x + w + 24, frontCoord], lead: [0, -1] };
    if (dir === 'right') return { a: [frontCoord, y - 24], b: [frontCoord, y + h + 24], lead: [1, 0] };
    return { a: [frontCoord, y - 24], b: [frontCoord, y + h + 24], lead: [-1, 0] };
  }

  function squeegee(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('squeegee: ctx must be a 2D canvas context');
    const dir = opts.dir || 'down';
    if (dir !== 'down' && dir !== 'up' && dir !== 'right' && dir !== 'left') {
      throw err(`squeegee: dir must be 'down', 'up', 'right', or 'left' (got ${JSON.stringify(dir)})`);
    }
    const R = rs();
    const x = opts.x == null ? 0 : Math.round(+opts.x);
    const y = opts.y == null ? 0 : Math.round(+opts.y);
    const w = opts.w == null ? Math.round(ctx.canvas.width / R) - x : Math.round(+opts.w);
    const h = opts.h == null ? Math.round(ctx.canvas.height / R) - y : Math.round(+opts.h);
    const box = [x, y, w, h];
    const tail = opts.tail == null ? 26 : +opts.tail;
    const step = opts.step == null ? 5 : +opts.step;
    const seed = opts.seed == null ? 1 : +opts.seed;
    const st = squeegeeAt(f, Object.assign({}, opts, { hasAccent: !!opts.accent }));

    const renderClipped = (srcOrFn, p, sd, col) => {
      if (!srcOrFn || p <= 0) return null;
      const wp = wipePoints(box, dir, p, sd, tail, step);
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      if (!wp.full) clipPolygon(ctx, wp.poly);
      if (typeof srcOrFn === 'function') srcOrFn(ctx, col, w, h);
      else ctx.drawImage(srcOrFn, x, y, w, h);
      ctx.restore();
      return wp;
    };

    const wpMain = renderClipped(opts.main, st.mainP, seed, opts.mainColor || '#22447c');
    const wpAcc = renderClipped(opts.accent, st.accentP, seed + 17, opts.accentColor || '#d8432b');

    if (opts.blade !== false) {
      if (wpMain && st.mainP > 0 && st.mainP < 1) {
        const bl = bladeEndpoints(box, dir, wpMain.frontCoord);
        drawSqueegee(ctx, bl.a, bl.b, bl.lead, {
          color: opts.mainColor || '#22447c', seed, roll: st.mainP * 28, scale: opts.scale || 1.25, handle: 0.42,
        });
      }
      if (wpAcc && st.accentP > 0 && st.accentP < 1) {
        const bl = bladeEndpoints(box, dir, wpAcc.frontCoord);
        drawSqueegee(ctx, bl.a, bl.b, bl.lead, {
          color: opts.accentColor || '#d8432b', seed: seed + 17, roll: st.accentP * 28, scale: opts.scale || 1.25, handle: 0.42,
        });
      }
    }
    return st;
  }

  function reink(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('reink: ctx must be a 2D canvas context');
    if (!Number.isFinite(f)) throw err('reink: f must be a finite frame number');
    if (!opts.from || !opts.to) throw err('reink: both `from` and `to` sources/callbacks are required');
    const fps = resolveFps(opts.fps);
    const at = opts.at == null ? 0 : +opts.at;
    const dur = opts.dur == null ? Math.max(4, Math.round(0.35 * fps)) : +opts.dur;
    if (!Number.isFinite(at) || !Number.isFinite(dur) || dur <= 0) {
      throw err('reink: at must be finite and dur must be > 0');
    }
    const R = rs();
    const x = opts.x == null ? 0 : Math.round(+opts.x);
    const y = opts.y == null ? 0 : Math.round(+opts.y);
    const w = opts.w == null ? Math.round(ctx.canvas.width / R) - x : Math.round(+opts.w);
    const h = opts.h == null ? Math.round(ctx.canvas.height / R) - y : Math.round(+opts.h);

    const pRaw = (f - at) / dur;
    const p = clamp(pRaw, 0, 1);
    const drawLayer = (src) => {
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      if (typeof src === 'function') src(ctx, w, h);
      else ctx.drawImage(src, x, y, w, h);
      ctx.restore();
    };
    if (p <= 0) { drawLayer(opts.from); return { p: 0, active: false, done: false }; }
    if (p >= 1) { drawLayer(opts.to); return { p: 1, active: false, done: true }; }

    drawLayer(opts.from);

    const angRad = (opts.angle == null ? -5 : +opts.angle) * DEG;
    const tail = opts.tail == null ? 50 : +opts.tail;
    const seed = opts.seed == null ? 3 : +opts.seed;
    const pad = Math.round(Math.hypot(w, h) * 0.25) + 80;
    const swBox = [x - pad, y - pad, w + pad * 2, h + pad * 2];
    const wp = wipePoints(swBox, 'down', p, seed, tail, 7);
    const cx = x + w * 0.5, cy = y + h * 0.5;
    const ca = Math.cos(angRad), sa = Math.sin(angRad);
    const rotPt = ([px, py]) => {
      const dx = px - cx, dy = py - cy;
      return [cx + dx * ca - dy * sa, cy + dx * sa + dy * ca];
    };
    const rPoly = wp.poly.map(rotPt);

    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    clipPolygon(ctx, rPoly);
    if (typeof opts.to === 'function') opts.to(ctx, w, h);
    else ctx.drawImage(opts.to, x, y, w, h);

    if (opts.blade !== false) {
      const a0 = rotPt([swBox[0], wp.frontCoord + 18]);
      const b0 = rotPt([swBox[0] + swBox[2], wp.frontCoord + 18]);
      const lead = [-sa, ca];
      drawSqueegee(ctx, a0, b0, lead, {
        beads: opts.beads || [opts.color || '#d8432b'],
        seed,
        roll: p * 40,
        scale: opts.scale || 1.5,
        handle: 0.36,
        shadow: 0.16,
      });
    }
    ctx.restore();
    return { p, active: true, done: false };
  }

  T3.fx = Object.freeze(Object.assign({}, prevFx, {
    plates: Object.freeze({
      offsets,
      bandSteps,
      stampLayer,
      run: runPlates,
      seal,
    }),
  }));

  T3.trans = Object.freeze(Object.assign({}, prevTrans, {
    squeegeeAt,
    squeegee,
    reink,
    drawSqueegee,
    wipePoints,
  }));

  if (registry && Array.isArray(registry.modules)) {
    registry.modules.push('plates');
  }
})();
