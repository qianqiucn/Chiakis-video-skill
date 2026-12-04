/* lib/motion/reveal.js — hero sheen, arrival fields (strokes + bloom), wet-edge reveal, and ink dissolve (motion library, release R4)
 *
 * Library ids: fx.sheen, fx.grow, trans.ink
 *   Index: references/motion-library.md; rules: house-style.md «sheens, glints, light sweeps», style-grammar §3, §6b.
 *
 * API (defaults shown):
 *   T3.mv.sheen(ctx, f, { at, dur = 10, angle = -24, width = 160,
 *                         bands = [{ at: 0, w: 1, color: '#fff', a: 0.55 }],
 *                         from = 'auto', to = 'auto', ease = 'snap', blend = 'screen', key })
 *       fx.sheen: draws 1–3 parallel soft bands travelling across existing drawn pixels on `ctx`, clipped strictly
 *       to existing alpha (transparent pixels are never touched). Outside [at, at + dur] nothing is drawn.
 *   T3.mv.sheenAt(f, opts) → { on, p, x0, y0, x1, y1 }
 *       Pure sheen state at frame f for DOM overlays or tests.
 *   T3.mv.field.strokes(w, h, strokes, { width = 6, order = 'given', gap = 0.02 } = {}) → field
 *       fx.grow stroke arrival field: `strokes` = arrays of [x, y] px points; arrival time 0..1 runs by arc length
 *       with `gap` of total time between strokes and a round pen tip of `width` px.
 *   T3.mv.field.bloom(w, h, { sources = [{ x: w / 2, y: h / 2, t: 0 }], reach = 0.55, speed = 1,
 *                             slow = 0.25, wobble = 0.35, scale = 140, seed = 1 } = {}) → field
 *       fx.grow soaking field: min over sources of (t + dist / speed) in diagonal units, slowing to `slow * speed`
 *       beyond `reach`, warped by 4-octave seeded fractal noise (`wobble * scale` px) for a cauliflower front.
 *   T3.mv.field.sample(field, x, y) → bilinearly interpolated field value at stage px (x, y).
 *   T3.mv.reveal(ctx, f, { field, src, at, dur, soft = 0.04,
 *                          edge = { w: 0.05, color: '#000', a: 0.35 }, grain = null, ease = 'snap' })
 *       fx.grow renderer: before/at `at` draws nothing; at/after `at + dur` draws plain `src`; strictly monotone
 *       in `f`, evaluating bilinearly interpolated field values + seeded full-resolution fine capillary noise at
 *       1:1 pixel resolution (active-span culled) with soft rim `soft`, damp `multiply` waterline `edge`, and `grain`.
 *   T3.mv.ink(ctx, f, { at, dur = 18, from, to, blots = 'auto', seed = 1,
 *                       waterline = { w: 6, color: '#0b0b10', a: 0.6 }, feather = 3, ease = 'snap' })
 *       trans.ink (upgraded from PROSE to LIB): ink dissolve from `from` to `to` out of blots ('auto' = 3 seeded
 *       points biased to thirds, or [{ x, y, t }]). At `f <= at` exact `from`; at `f >= at + dur` exact `to`.
 *
 * Units: f frames (fractional allowed), x/y/w/h/width/scale/feather px, angle degrees, a/o/soft/reach 0..1.
 * Load order: engine.js, ez.js, moves.js, then this module.
 * Cost per frame at 1920 × 1080: sheen ~1–3 ms; reveal / ink ~5–12 ms on CPU (≤ 960 px working field + 1:1 bilinear active rim).
 * Source / approval: house tooling, 2026-11-28; written from the behaviour described in the spec, no lifted source.
 * Tests: assets/examples/motion/test_reveal.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/reveal.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV || typeof MV.arrive !== 'function') {
    throw err('engine.js, ez.js and moves.js are required; load them before reveal.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('reveal')) {
    throw err('module "reveal" is already registered; load lib/motion/reveal.js only once');
  }
  for (const name of ['sheen', 'sheenAt', 'field', 'reveal', 'ink']) {
    if (name in MV) throw err(`T3.mv.${name} already exists; remove the conflicting definition before loading reveal.js`);
  }

  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const rs = () => (window.T3 && T3.RS) || 1;
  const setBase = (c) => (window.T3 && T3.baseTransform ? T3.baseTransform(c) : c.setTransform(rs(), 0, 0, rs(), 0, 0));
  const DEFAULT_BANDS = Object.freeze([Object.freeze({ at: 0, w: 1, color: '#fff', a: 0.55 })]);
  const DEFAULT_EDGE = Object.freeze({ w: 0.05, color: '#000', a: 0.35 });
  const DEFAULT_WATER = Object.freeze({ w: 6, color: '#0b0b10', a: 0.6 });
  const MAX_WORK_W = 960; // working resolution ≤ 960 px wide, sampled smoothly via per-pixel bilinear interpolation

  function easeOf(name, api) {
    try { return EZ.get(name == null ? 'snap' : name); }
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
      if (scratchPool.size >= 24) scratchPool.clear();
      scratchPool.set(key, c);
    }
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    return c;
  }

  function parseHexOrCssColor(col) {
    const s = String(col || '#000').trim();
    let m;
    if ((m = /^#([0-9a-f]{3})$/i.exec(s))) {
      const h = m[1];
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
    }
    if ((m = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s))) {
      const h = m[1];
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    if ((m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(s))) {
      return [clamp(Math.round(+m[1]), 0, 255), clamp(Math.round(+m[2]), 0, 255), clamp(Math.round(+m[3]), 0, 255)];
    }
    return [0, 0, 0];
  }

  function rgbaWithAlpha(color, alpha) {
    const [r, g, b] = parseHexOrCssColor(color);
    return `rgba(${r},${g},${b},${clamp(alpha, 0, 1).toFixed(4)})`;
  }

  // ---- Deterministic seeded hash, 4-octave fractal noise, and full-res 2-octave fine noise --------------------------
  function hash32(x) {
    let h = (x | 0) ^ 0x9e3779b9;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function rand01(seed, idx) {
    return hash32(Math.imul(Math.round(seed * 100003) | 0, 0x27d4eb2d) ^ Math.imul(idx + 1, 0x165667b1)) / 4294967296;
  }

  function gradNoise2(x, y, seedInt) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const dotG = (gx, gy, dx, dy) => {
      const h = hash32((Math.imul(gx, 374761393) + Math.imul(gy, 668265263) + seedInt) | 0) & 7;
      switch (h) {
        case 0: return dx + dy;
        case 1: return -dx + dy;
        case 2: return dx - dy;
        case 3: return -dx - dy;
        case 4: return dx * 1.4142;
        case 5: return -dx * 1.4142;
        case 6: return dy * 1.4142;
        default: return -dy * 1.4142;
      }
    };
    const n00 = dotG(ix, iy, fx, fy);
    const n10 = dotG(ix + 1, iy, fx - 1, fy);
    const n01 = dotG(ix, iy + 1, fx, fy - 1);
    const n11 = dotG(ix + 1, iy + 1, fx - 1, fy - 1);
    const nx0 = n00 + (n10 - n00) * ux;
    const nx1 = n01 + (n11 - n01) * ux;
    return (nx0 + (nx1 - nx0) * uy) * 1.45;
  }

  function fbm2(x, y, seedInt) {
    let sum = 0, amp = 0.62, freq = 1;
    for (let oct = 0; oct < 4; oct++) {
      const v = gradNoise2(x * freq, y * freq, (seedInt + oct * 1013) | 0);
      const shaped = oct === 0 ? v : 0.65 * v + 0.35 * (1 - 2 * Math.abs(v));
      sum += amp * shaped;
      freq *= 2.07;
      amp *= 0.52;
    }
    return clamp(sum, -1.25, 1.25);
  }

  // Fast 2D quintic value noise in [-1, 1] evaluated at 1:1 full pixel resolution along the active reveal rim
  function valNoise2Fast(x, y, seedInt) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * fx * (fx * (fx * 6 - 15) + 10);
    const uy = fy * fy * fy * (fy * (fy * 6 - 15) + 10);
    const r0 = (Math.imul(iy, 668265263) + seedInt) | 0;
    const r1 = (Math.imul(iy + 1, 668265263) + seedInt) | 0;
    const x0 = Math.imul(ix, 374761393) | 0, x1 = Math.imul(ix + 1, 374761393) | 0;
    const v00 = (hash32((x0 + r0) | 0) & 0xffff) / 32767.5 - 1;
    const v10 = (hash32((x1 + r0) | 0) & 0xffff) / 32767.5 - 1;
    const v01 = (hash32((x0 + r1) | 0) & 0xffff) / 32767.5 - 1;
    const v11 = (hash32((x1 + r1) | 0) & 0xffff) / 32767.5 - 1;
    const a = v00 + (v10 - v00) * ux;
    const b = v01 + (v11 - v01) * ux;
    return a + (b - a) * uy;
  }

  function fineCapillaryNoise(px, py, seedInt) {
    // Two full-resolution octaves (~6.5 px fibre + ~2.4 px micro-grain) so 3x zoom has organic edge texture, never grid blocks
    return 0.64 * valNoise2Fast(px * 0.154, py * 0.154, seedInt)
      + 0.36 * valNoise2Fast(px * 0.417 + 11.3, py * 0.417 - 7.9, (seedInt ^ 0x45d9f3b) | 0);
  }

  // ---- 1. fx.sheen --------------------------------------------------------------------------------------------------
  const sheenKeyBounds = new Map();
  const sheenCanvasBounds = new WeakMap();

  function scanAlphaBounds(ctx) {
    const cv = ctx.canvas, W = cv.width, H = cv.height;
    let data;
    try { data = ctx.getImageData(0, 0, W, H).data; }
    catch { return [0, 0, W, H, true]; }
    const step = W > 640 ? 2 : 1;
    let x0 = W, y0 = H, x1 = -1, y1 = -1;
    for (let y = 0; y < H; y += step) {
      const row = y * W * 4;
      for (let x = 0; x < W; x += step) {
        if (data[row + x * 4 + 3] > 0) {
          if (x < x0) x0 = x;
          if (x > x1) x1 = x;
          if (y < y0) y0 = y;
          if (y > y1) y1 = y;
        }
      }
    }
    if (x1 < x0) return [0, 0, W, H, false];
    return [Math.max(0, x0 - step), Math.max(0, y0 - step), Math.min(W, x1 + step + 1), Math.min(H, y1 + step + 1), true];
  }

  function getContentBounds(ctx, key) {
    if (key != null) {
      const k = `${String(key)}@${ctx.canvas.width}x${ctx.canvas.height}`;
      const hit = sheenKeyBounds.get(k);
      if (hit) return hit;
      const b = scanAlphaBounds(ctx);
      const box = [b[0], b[1], b[2], b[3]];
      if (b[4]) {
        if (sheenKeyBounds.size >= 128) sheenKeyBounds.clear();
        sheenKeyBounds.set(k, box);
      }
      return box;
    }
    let hit = sheenCanvasBounds.get(ctx.canvas);
    if (hit && hit.w === ctx.canvas.width && hit.h === ctx.canvas.height) return hit.box;
    const b = scanAlphaBounds(ctx);
    const box = [b[0], b[1], b[2], b[3]];
    if (b[4]) sheenCanvasBounds.set(ctx.canvas, { w: ctx.canvas.width, h: ctx.canvas.height, box });
    return box;
  }

  function validateSheenOpts(f, o, api) {
    if (!Number.isFinite(f)) throw err(`${api}: f must be a finite frame number`);
    if (!o || typeof o !== 'object' || !Number.isFinite(o.at)) throw err(`${api}: opts.at is required and must be a finite frame`);
    const dur = o.dur == null ? 10 : o.dur;
    if (!Number.isFinite(dur) || dur <= 0) throw err(`${api}: dur must be a positive finite number of frames`);
    const angle = o.angle == null ? -24 : o.angle;
    if (!Number.isFinite(angle)) throw err(`${api}: angle must be a finite degree number`);
    const width = o.width == null ? 160 : o.width;
    if (!Number.isFinite(width) || width <= 0) throw err(`${api}: width must be a positive finite px number`);
    const bands = o.bands == null ? DEFAULT_BANDS : o.bands;
    if (!Array.isArray(bands) || bands.length < 1 || bands.length > 3) {
      throw err(`${api}: bands must be an array of 1 to 3 band descriptors`);
    }
    for (let i = 0; i < bands.length; i++) {
      const b = bands[i];
      if (!b || typeof b !== 'object') throw err(`${api}: bands[${i}] must be an object`);
      const bat = b.at == null ? 0 : b.at, bw = b.w == null ? 1 : b.w, ba = b.a == null ? 0.55 : b.a;
      if (![bat, bw, ba].every(Number.isFinite) || bw <= 0 || ba < 0 || ba > 1) {
        throw err(`${api}: bands[${i}] needs finite at, w > 0, and 0 <= a <= 1`);
      }
    }
    if (o.from != null && o.from !== 'auto' && !Number.isFinite(o.from)) throw err(`${api}: from must be 'auto' or a finite px offset`);
    if (o.to != null && o.to !== 'auto' && !Number.isFinite(o.to)) throw err(`${api}: to must be 'auto' or a finite px offset`);
    const blend = o.blend == null ? 'screen' : o.blend;
    if (typeof blend !== 'string' || !blend) throw err(`${api}: blend must be a composite operation string`);
    const easeFn = easeOf(o.ease == null ? 'snap' : o.ease, api);
    return { at: o.at, dur, angle, width, bands, from: o.from == null ? 'auto' : o.from, to: o.to == null ? 'auto' : o.to, blend, easeFn };
  }

  function computeSheenGeom(f, v, box) {
    const rad = (v.angle * Math.PI) / 180, ux = Math.cos(rad), uy = Math.sin(rad);
    const [bx0, by0, bx1, by1] = box;
    const mx = 0.5 * (bx0 + bx1), my = 0.5 * (by0 + by1);
    const c0 = bx0 * ux + by0 * uy, c1 = bx1 * ux + by0 * uy, c2 = bx0 * ux + by1 * uy, c3 = bx1 * ux + by1 * uy;
    const pMin = Math.min(c0, c1, c2, c3), pMax = Math.max(c0, c1, c2, c3);
    let frontExt = 0, backExt = 0;
    for (const b of v.bands) {
      const bat = b.at == null ? 0 : b.at, hw = 0.5 * (b.w == null ? 1 : b.w) * v.width;
      frontExt = Math.max(frontExt, -bat * v.width + hw);
      backExt = Math.max(backExt, bat * v.width + hw);
    }
    const sFrom = v.from === 'auto' ? pMin - frontExt - 2 : v.from;
    const sTo = v.to === 'auto' ? pMax + backExt + 2 : v.to;
    const on = f >= v.at && f <= v.at + v.dur;
    const k = f <= v.at ? 0 : f >= v.at + v.dur ? 1 : (f - v.at) / v.dur;
    const p = on ? v.easeFn(clamp(k)) : (f < v.at ? 0 : 1);
    const s = sFrom + (sTo - sFrom) * p;
    const mProj = mx * ux + my * uy;
    const cx = mx + (s - mProj) * ux, cy = my + (s - mProj) * uy;
    const half = 0.5 * v.width;
    return {
      on, p, s, ux, uy, mx, my, mProj,
      x0: cx - half * ux, y0: cy - half * uy,
      x1: cx + half * ux, y1: cy + half * uy,
    };
  }

  function sheenAt(f, opts) {
    const v = validateSheenOpts(f, opts, 'T3.mv.sheenAt');
    const box = Array.isArray(opts.bounds) && opts.bounds.length === 4
      ? opts.bounds
      : [0, 0, opts.w == null ? 1920 : opts.w, opts.h == null ? 1080 : opts.h];
    const g = computeSheenGeom(f, v, box);
    return { on: g.on, p: g.p, x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 };
  }

  function sheen(ctx, f, opts) {
    if (!ctx || !ctx.canvas || typeof ctx.save !== 'function') {
      throw err('T3.mv.sheen(ctx, f, opts): ctx must be a 2D canvas context');
    }
    const v = validateSheenOpts(f, opts, 'T3.mv.sheen');
    if (f < v.at || f > v.at + v.dur) return;
    const R = rs();
    const W = ctx.canvas.width, H = ctx.canvas.height;
    if (W <= 0 || H <= 0) return;
    const sW = W / R, sH = H / R;

    let box;
    if (v.from === 'auto' || v.to === 'auto') {
      const b = getContentBounds(ctx, opts.key);
      box = R === 1 ? b : [b[0] / R, b[1] / R, b[2] / R, b[3] / R];
    } else {
      box = [0, 0, sW, sH];
    }
    const g = computeSheenGeom(f, v, box);
    const span = Math.hypot(sW, sH) + v.width * 4;
    const nx = -g.uy, ny = g.ux;

    const sc = getScratch('sheen', W, H, ctx), sctx = sc.getContext('2d');
    sctx.save();
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalAlpha = 1;
    sctx.globalCompositeOperation = 'source-over';
    sctx.clearRect(0, 0, W, H);
    if (R !== 1) setBase(sctx);

    const STOPS = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1];
    for (let i = 0; i < v.bands.length; i++) {
      const b = v.bands[i];
      const bat = b.at == null ? 0 : b.at;
      const bw = (b.w == null ? 1 : b.w) * v.width;
      const ba = b.a == null ? 0.55 : b.a;
      const col = b.color == null ? '#fff' : b.color;
      if (ba <= 0) continue;
      const sb = g.s - bat * v.width, hw = 0.5 * bw;
      const bx = g.mx + (sb - g.mProj) * g.ux, by = g.my + (sb - g.mProj) * g.uy;
      const gx0 = bx - hw * g.ux, gy0 = by - hw * g.uy;
      const gx1 = bx + hw * g.ux, gy1 = by + hw * g.uy;
      const grad = sctx.createLinearGradient(gx0, gy0, gx1, gy1);
      for (const u of STOPS) {
        const wgt = 0.5 * (1 + Math.cos(Math.PI * u));
        grad.addColorStop(0.5 + 0.5 * u, rgbaWithAlpha(col, ba * wgt));
      }
      sctx.fillStyle = grad;
      sctx.beginPath();
      sctx.moveTo(gx0 - nx * span, gy0 - ny * span);
      sctx.lineTo(gx1 - nx * span, gy1 - ny * span);
      sctx.lineTo(gx1 + nx * span, gy1 + ny * span);
      sctx.lineTo(gx0 + nx * span, gy0 + ny * span);
      sctx.closePath();
      sctx.fill();
    }

    if (R !== 1) sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalCompositeOperation = 'destination-in';
    sctx.drawImage(ctx.canvas, 0, 0);
    sctx.restore();

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1;
    ctx.globalCompositeOperation = v.blend;
    ctx.drawImage(sc, 0, 0);
    ctx.restore();
  }

  // ---- 2. fx.grow: arrival fields (strokes + bloom), bilinear sampler, and 1:1 wet-edge reveal ----------------------
  const strokeFieldCache = new Map();
  const bloomFieldCache = new Map();

  function workingSize(w, h, api) {
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      throw err(`${api}: w and h must be positive finite pixel dimensions`);
    }
    const sf = w > MAX_WORK_W ? MAX_WORK_W / w : 1;
    return { w, h, sf, fw: Math.max(1, Math.round(w * sf)), fh: Math.max(1, Math.round(h * sf)) };
  }

  function fieldStrokes(w, h, strokes, opts) {
    opts = opts || {};
    const { sf, fw, fh } = workingSize(w, h, 'T3.mv.field.strokes');
    if (!Array.isArray(strokes)) throw err('T3.mv.field.strokes: strokes must be an array of [x, y] polylines');
    const width = opts.width == null ? 6 : opts.width;
    if (!Number.isFinite(width) || width <= 0) throw err('T3.mv.field.strokes: width must be a positive finite px number');
    const order = opts.order == null ? 'given' : opts.order;
    if (!['given', 'ltr', 'ttb'].includes(order)) throw err('T3.mv.field.strokes: order must be "given", "ltr", or "ttb"');
    const gap = opts.gap == null ? 0.02 : opts.gap;
    if (!Number.isFinite(gap) || gap < 0 || gap >= 1) throw err('T3.mv.field.strokes: gap must satisfy 0 <= gap < 1');

    const key = JSON.stringify([w, h, width, order, gap, strokes]);
    const hit = strokeFieldCache.get(key);
    if (hit) return hit;

    const list = [];
    for (let i = 0; i < strokes.length; i++) {
      const s = strokes[i];
      if (!Array.isArray(s) || s.length < 1) continue;
      const pts = [];
      for (let j = 0; j < s.length; j++) {
        const p = s[j];
        if (!Array.isArray(p) || p.length < 2 || !Number.isFinite(p[0]) || !Number.isFinite(p[1])) {
          throw err(`T3.mv.field.strokes: strokes[${i}][${j}] must be finite [x, y]`);
        }
        pts.push([p[0], p[1]]);
      }
      if (pts.length === 1) pts.push([pts[0][0], pts[0][1]]);
      let len = 0;
      const segLens = [];
      for (let j = 0; j < pts.length - 1; j++) {
        const d = Math.hypot(pts[j + 1][0] - pts[j][0], pts[j + 1][1] - pts[j][1]);
        segLens.push(d);
        len += d;
      }
      list.push({ pts, segLens, len });
    }
    if (order === 'ltr') list.sort((a, b) => a.pts[0][0] - b.pts[0][0] || a.pts[0][1] - b.pts[0][1]);
    else if (order === 'ttb') list.sort((a, b) => a.pts[0][1] - b.pts[0][1] || a.pts[0][0] - b.pts[0][0]);

    const N = fw * fh;
    const times = new Float32Array(N);
    const cov = new Float32Array(N);
    const bestSkirtD = new Float32Array(N);
    times.fill(2.0);
    bestSkirtD.fill(1e9);

    if (list.length > 0) {
      const totalLen = list.reduce((a, s) => a + s.len, 0);
      const totalGap = list.length > 1 ? Math.min(0.45, gap * (list.length - 1)) : 0;
      const drawSpan = 0.96 - totalGap;
      const perGap = list.length > 1 ? totalGap / (list.length - 1) : 0;
      const radGrid = Math.max(1.0, (width * 0.5) * sf);
      const skirtGrid = radGrid + 2.5;
      const skirt2 = skirtGrid * skirtGrid;

      let curT = 0;
      for (let si = 0; si < list.length; si++) {
        const st = list[si];
        const share = totalLen > 0 ? drawSpan * (st.len / totalLen) : drawSpan / list.length;
        let acc = 0;
        for (let j = 0; j < st.pts.length - 1; j++) {
          const ax = st.pts[j][0] * sf, ay = st.pts[j][1] * sf;
          const bx = st.pts[j + 1][0] * sf, by = st.pts[j + 1][1] * sf;
          const sl = st.segLens[j];
          const tA = curT + (st.len > 0 ? (acc / st.len) * share : 0);
          const tB = curT + (st.len > 0 ? ((acc + sl) / st.len) * share : share);
          acc += sl;

          const minX = Math.max(0, Math.floor(Math.min(ax, bx) - skirtGrid - 1));
          const maxX = Math.min(fw - 1, Math.ceil(Math.max(ax, bx) + skirtGrid + 1));
          const minY = Math.max(0, Math.floor(Math.min(ay, by) - skirtGrid - 1));
          const maxY = Math.min(fh - 1, Math.ceil(Math.max(ay, by) + skirtGrid + 1));
          const dx = bx - ax, dy = by - ay, d2 = dx * dx + dy * dy;

          for (let py = minY; py <= maxY; py++) {
            const cy = py + 0.5, row = py * fw;
            for (let px = minX; px <= maxX; px++) {
              const cx = px + 0.5;
              const u = d2 > 1e-12 ? clamp(((cx - ax) * dx + (cy - ay) * dy) / d2) : 0;
              const qx = ax + u * dx, qy = ay + u * dy;
              const dist2 = (cx - qx) * (cx - qx) + (cy - qy) * (cy - qy);
              if (dist2 > skirt2) continue;
              const dist = Math.sqrt(dist2);
              const idx = row + px;
              const cVal = clamp(radGrid + 0.65 - dist);
              if (cVal > cov[idx]) cov[idx] = cVal;
              const tVal = tA + (tB - tA) * u;
              if (dist <= radGrid + 0.65) {
                if (bestSkirtD[idx] > radGrid + 0.65 || tVal < times[idx]) {
                  times[idx] = tVal;
                  bestSkirtD[idx] = dist;
                }
              } else if (dist < bestSkirtD[idx]) {
                // Smoothly extend arc-time across the 2.5-px outer skirt so bilinear sampling never sees a 2.0 cliff
                times[idx] = tVal;
                bestSkirtD[idx] = dist;
              }
            }
          }
        }
        curT += share + perGap;
      }
    }

    const res = Object.freeze({ __t3field: 'strokes', w, h, fw, fh, times, cov, seed: 1 });
    if (strokeFieldCache.size >= 64) strokeFieldCache.clear();
    strokeFieldCache.set(key, res);
    return res;
  }

  function fieldBloom(w, h, opts) {
    opts = opts || {};
    const { sf, fw, fh } = workingSize(w, h, 'T3.mv.field.bloom');
    const sources = opts.sources == null ? [{ x: w / 2, y: h / 2, t: 0 }] : opts.sources;
    if (!Array.isArray(sources) || !sources.length) {
      throw err('T3.mv.field.bloom: sources must be a non-empty array of { x, y, t }');
    }
    const cleanSrc = sources.map((s, i) => {
      if (!s || !Number.isFinite(s.x) || !Number.isFinite(s.y)) {
        throw err(`T3.mv.field.bloom: sources[${i}] needs finite x and y in px`);
      }
      const st = s.t == null ? 0 : s.t;
      if (!Number.isFinite(st) || st < 0) throw err(`T3.mv.field.bloom: sources[${i}].t must be a finite number >= 0`);
      return { x: s.x, y: s.y, t: st };
    });
    const reach = opts.reach == null ? 0.55 : opts.reach;
    const speed = opts.speed == null ? 1 : opts.speed;
    const slow = opts.slow == null ? 0.25 : opts.slow;
    const wobble = opts.wobble == null ? 0.35 : opts.wobble;
    const scale = opts.scale == null ? 140 : opts.scale;
    const seed = opts.seed == null ? 1 : opts.seed;
    if (![reach, speed, slow, wobble, scale, seed].every(Number.isFinite) || reach <= 0 || speed <= 0 || slow <= 0 || wobble < 0 || scale <= 0) {
      throw err('T3.mv.field.bloom: reach (>0), speed (>0), slow (>0), wobble (>=0), scale (>0), and seed must be finite');
    }

    const key = JSON.stringify([w, h, cleanSrc, reach, speed, slow, wobble, scale, seed]);
    const hit = bloomFieldCache.get(key);
    if (hit) return hit;

    const diag = Math.hypot(w, h), invScale = 1 / scale, invSf = 1 / sf;
    const seedInt = hash32(Math.round(seed * 99991) | 0);
    const ampPx = wobble * scale;
    const slowSpeed = slow * speed;
    const times = new Float32Array(fw * fh);

    for (let py = 0; py < fh; py++) {
      const y = (py + 0.5) * invSf, ny = y * invScale, row = py * fw;
      for (let px = 0; px < fw; px++) {
        const x = (px + 0.5) * invSf, nx = x * invScale;
        let wx = 0, wy = 0, nr = 0;
        if (ampPx > 0) {
          wx = ampPx * 0.85 * fbm2(nx, ny, seedInt);
          wy = ampPx * 0.85 * fbm2(nx + 19.37, ny - 11.83, seedInt ^ 0x5bd1e995);
          nr = ampPx * 0.55 * fbm2(nx * 1.35 - 7.1, ny * 1.35 + 13.4, seedInt ^ 0x27d4eb2d);
        }
        let best = Infinity;
        for (let si = 0; si < cleanSrc.length; si++) {
          const s = cleanSrc[si];
          const rawD = Math.hypot(x - s.x, y - s.y);
          const atten = rawD / (rawD + 0.1 * scale);
          const warpedD = Math.max(0, Math.hypot((x + wx * atten) - s.x, (y + wy * atten) - s.y) + nr * atten);
          const dNorm = warpedD / diag;
          const travel = dNorm <= reach ? dNorm / speed : reach / speed + (dNorm - reach) / slowSpeed;
          const tVal = s.t + travel;
          if (tVal < best) best = tVal;
        }
        times[row + px] = best;
      }
    }

    const res = Object.freeze({ __t3field: 'bloom', w, h, fw, fh, times, wobble, seed });
    if (bloomFieldCache.size >= 64) bloomFieldCache.clear();
    bloomFieldCache.set(key, res);
    return res;
  }

  function sampleField(fld, x, y) {
    if (!fld || !fld.__t3field || !(fld.times instanceof Float32Array)) {
      throw err('T3.mv.field.sample: field must come from T3.mv.field.strokes or T3.mv.field.bloom');
    }
    const fw = fld.fw, fh = fld.fh, times = fld.times;
    const gx = clamp(((x + 0.5) * fw) / fld.w - 0.5, 0, fw - 1);
    const gy = clamp(((y + 0.5) * fh) / fld.h - 0.5, 0, fh - 1);
    const x0 = Math.floor(gx), x1 = Math.min(fw - 1, x0 + 1), fx = gx - x0;
    const y0 = Math.floor(gy), y1 = Math.min(fh - 1, y0 + 1), fy = gy - y0;
    const r0 = y0 * fw, r1 = y1 * fw;
    const t0 = times[r0 + x0] + (times[r0 + x1] - times[r0 + x0]) * fx;
    const t1 = times[r1 + x0] + (times[r1 + x1] - times[r1 + x0]) * fx;
    return t0 + (t1 - t0) * fy;
  }

  const field = Object.freeze({ strokes: fieldStrokes, bloom: fieldBloom, sample: sampleField });

  function extractFullGrainData(grain, W, H, refCtx) {
    if (!grain) return null;
    const gc = getScratch('grainFull', W, H, refCtx), gctx = gc.getContext('2d');
    gctx.save();
    gctx.setTransform(1, 0, 0, 1, 0, 0);
    gctx.clearRect(0, 0, W, H);
    gctx.imageSmoothingEnabled = true;
    gctx.drawImage(grain, 0, 0, W, H);
    gctx.restore();
    try { return gctx.getImageData(0, 0, W, H).data; }
    catch { return null; }
  }

  const interpTableCache = new Map();
  function getAxisInterp(W, fw) {
    const k = `${W}:${fw}`;
    let t = interpTableCache.get(k);
    if (t) return t;
    const x0 = new Int32Array(W), x1 = new Int32Array(W), fx = new Float32Array(W);
    for (let px = 0; px < W; px++) {
      const gx = clamp(((px + 0.5) * fw) / W - 0.5, 0, fw - 1);
      const i0 = Math.floor(gx);
      x0[px] = i0;
      x1[px] = Math.min(fw - 1, i0 + 1);
      fx[px] = gx - i0;
    }
    t = { x0, x1, fx };
    if (interpTableCache.size >= 32) interpTableCache.clear();
    interpTableCache.set(k, t);
    return t;
  }

  function reveal(ctx, f, o) {
    if (!ctx || !ctx.canvas || typeof ctx.save !== 'function') {
      throw err('T3.mv.reveal(ctx, f, opts): ctx must be a 2D canvas context');
    }
    if (!Number.isFinite(f)) throw err('T3.mv.reveal: f must be a finite frame number');
    if (!o || typeof o !== 'object') throw err('T3.mv.reveal: options object is required');
    const fld = o.field;
    if (!fld || !fld.__t3field || !(fld.times instanceof Float32Array)) {
      throw err('T3.mv.reveal: field must come from T3.mv.field.strokes or T3.mv.field.bloom');
    }
    if (!o.src) throw err('T3.mv.reveal: src image or canvas is required');
    if (!Number.isFinite(o.at) || !Number.isFinite(o.dur) || o.dur <= 0) {
      throw err('T3.mv.reveal: finite at and dur > 0 (in frames) are required');
    }
    const soft = o.soft == null ? 0.04 : o.soft;
    if (!Number.isFinite(soft) || soft < 0) throw err('T3.mv.reveal: soft must be a finite number >= 0');
    const easeFn = easeOf(o.ease == null ? 'snap' : o.ease, 'T3.mv.reveal');

    if (f <= o.at) return;
    const W = fld.w, H = fld.h;
    if (f >= o.at + o.dur) {
      ctx.save();
      ctx.drawImage(o.src, 0, 0, W, H);
      ctx.restore();
      return;
    }

    const k = clamp((f - o.at) / o.dur);
    const p = easeFn(k);
    if (p <= 0) return;

    const edge = o.edge === null || o.edge === false ? null : Object.assign({}, DEFAULT_EDGE, o.edge);
    if (edge && (!Number.isFinite(edge.w) || edge.w < 0 || !Number.isFinite(edge.a) || edge.a < 0 || edge.a > 1)) {
      throw err('T3.mv.reveal: edge needs w >= 0 and 0 <= a <= 1');
    }

    // Read full-resolution source RGBA
    const R = rs();
    const pW = R === 1 ? W : Math.max(1, Math.round(W * R));
    const pH = R === 1 ? H : Math.max(1, Math.round(H * R));
    const invR = 1 / R;
    const srcCv = getScratch('revSrc', pW, pH, ctx), sctx = srcCv.getContext('2d');
    sctx.save();
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalAlpha = 1;
    sctx.globalCompositeOperation = 'source-over';
    sctx.clearRect(0, 0, pW, pH);
    sctx.drawImage(o.src, 0, 0, pW, pH);
    sctx.restore();
    const srcImg = sctx.getImageData(0, 0, pW, pH), sd = srcImg.data;
    const src32 = new Uint32Array(sd.buffer, sd.byteOffset, pW * pH);

    const outCv = getScratch('revOut', pW, pH, ctx), octx = outCv.getContext('2d');
    const outImg = octx.createImageData(pW, pH), od = outImg.data;
    const out32 = new Uint32Array(od.buffer, od.byteOffset, pW * pH);

    const fw = fld.fw, fh = fld.fh, times = fld.times, cov = fld.cov || null;
    const isBloom = fld.__t3field === 'bloom' && (fld.wobble == null || fld.wobble > 0);
    const fineSeed = hash32((Math.round((fld.seed == null ? 1 : fld.seed) * 7919) ^ 0x6c8e9cf5) | 0);
    const grainRgba = o.grain ? extractFullGrainData(o.grain, pW, pH, ctx) : null;

    const softEff = Math.max(1e-4, soft), softHalf = softEff * 0.5, invSoft = 1 / softEff;
    const hasEdge = !!(edge && edge.a > 0.002 && edge.w > 1e-4);
    const edgeW = hasEdge ? edge.w : 0, invEdgeW = hasEdge ? 1 / edgeW : 0;
    const [er, eg, eb] = hasEdge ? parseHexOrCssColor(edge.color) : [0, 0, 0];
    const erNorm = er / 255, egNorm = eg / 255, ebNorm = eb / 255;
    const edgeFadeEnd = hasEdge ? edge.a * (1 - 0.85 * Math.pow(k, 4)) : 0;

    const axX = getAxisInterp(pW, fw), axY = getAxisInterp(pH, fh);
    const x0Arr = axX.x0, x1Arr = axX.x1, fxArr = axX.fx;
    const fineAmp = isBloom ? softEff * 0.48 : 0;
    const grainAmp = grainRgba ? softEff * 0.55 : 0;
    const cullMargin = softHalf + fineAmp + grainAmp + 1e-3;
    const doneMargin = softHalf + edgeW + fineAmp + grainAmp + 1e-3;

    for (let py = 0; py < pH; py++) {
      const y0 = axY.x0[py], y1 = axY.x1[py], fy = axY.fx[py];
      const r0 = y0 * fw, r1 = y1 * fw;
      const rowPix = py * pW;
      const spy = py * invR;

      for (let bx = 0; bx < pW; bx += 8) {
        const bxEnd = Math.min(pW - 1, bx + 7);
        const spanLen = bxEnd - bx + 1;

        if (!cov) {
          const cStart = x0Arr[bx], cStop = x1Arr[bxEnd];
          let cMin = Infinity, cMax = -Infinity;
          for (let c = cStart; c <= cStop; c++) {
            const v0 = times[r0 + c], v1 = times[r1 + c];
            if (v0 < cMin) cMin = v0;
            if (v1 < cMin) cMin = v1;
            if (v0 > cMax) cMax = v0;
            if (v1 > cMax) cMax = v1;
          }
          if (p + cullMargin <= cMin) continue; // entire 8-px span is unrevealed (outImg already 0)
          if (p - doneMargin >= cMax) {
            // entire 8-px span is 100% revealed and well behind the wet waterline -> copy exact src pixels
            const p0 = rowPix + bx;
            for (let m = 0; m < spanLen; m++) out32[p0 + m] = src32[p0 + m];
            continue;
          }
        } else {
          // For strokes field, cull empty spans where pen coverage is 0 across all coarse neighbours
          const cStart = x0Arr[bx], cStop = x1Arr[bxEnd];
          let maxCov = 0;
          for (let c = cStart; c <= cStop; c++) {
            if (cov[r0 + c] > maxCov) maxCov = cov[r0 + c];
            if (cov[r1 + c] > maxCov) maxCov = cov[r1 + c];
          }
          if (maxCov <= 0) continue;
        }

        for (let px = bx; px <= bxEnd; px++) {
          const pIdx = rowPix + px, q = pIdx * 4;
          const sA = sd[q + 3];
          if (sA === 0) continue;

          const ix0 = x0Arr[px], ix1 = x1Arr[px], fx = fxArr[px];
          let penCov = 1;
          if (cov) {
            const c0 = cov[r0 + ix0] + (cov[r0 + ix1] - cov[r0 + ix0]) * fx;
            const c1 = cov[r1 + ix0] + (cov[r1 + ix1] - cov[r1 + ix0]) * fx;
            penCov = c0 + (c1 - c0) * fy;
            if (penCov <= 1e-4) continue;
          }

          const t0 = times[r0 + ix0] + (times[r0 + ix1] - times[r0 + ix0]) * fx;
          const t1 = times[r1 + ix0] + (times[r1 + ix1] - times[r1 + ix0]) * fx;
          let tau = t0 + (t1 - t0) * fy;
          if (tau > 1.5) continue;

          if (fineAmp > 0) {
            const atten = tau < 0.08 ? clamp(tau / 0.08) : 1;
            tau += fineAmp * atten * fineCapillaryNoise(px * invR, spy, fineSeed);
          }
          if (grainRgba) {
            const gLuma = (0.299 * grainRgba[q] + 0.587 * grainRgba[q + 1] + 0.114 * grainRgba[q + 2]) / 255 - 0.5;
            tau += grainAmp * gLuma;
          }

          const u = clamp((p - tau + softHalf) * invSoft);
          if (u <= 0) continue;
          const maskA = u * u * (3 - 2 * u) * penCov;
          const outA = Math.round(sA * maskA);
          if (outA <= 0) continue;

          if (hasEdge) {
            const behind = p - tau + softEff * 0.35;
            if (behind > 0 && behind < edgeW) {
              const z = behind * invEdgeW;
              const wet = 4 * z * (1 - z) * edgeFadeEnd;
              od[q] = Math.round(sd[q] * (1 - wet + wet * erNorm));
              od[q + 1] = Math.round(sd[q + 1] * (1 - wet + wet * egNorm));
              od[q + 2] = Math.round(sd[q + 2] * (1 - wet + wet * ebNorm));
              od[q + 3] = outA;
              continue;
            }
          }
          od[q] = sd[q];
          od[q + 1] = sd[q + 1];
          od[q + 2] = sd[q + 2];
          od[q + 3] = outA;
        }
      }
    }

    octx.putImageData(outImg, 0, 0);
    ctx.save();
    ctx.drawImage(outCv, 0, 0, W, H);
    ctx.restore();
  }

  // ---- 3. trans.ink: ink dissolve from blots -------------------------------------------------------------------------
  function autoBlots(w, h, seed) {
    const anchors = [[w / 3, h / 3, 0], [(2 * w) / 3, (2 * h) / 3, 0.05], [(2 * w) / 3, h / 3, 0.1]];
    if (rand01(seed, 99) > 0.5) { anchors[1][0] = w / 3; anchors[2][0] = (2 * w) / 3; anchors[2][1] = h / 2; }
    return anchors.map(([ax, ay, t0], i) => ({
      x: clamp(ax + (rand01(seed, i * 3) - 0.5) * 0.2 * w, 0.08 * w, 0.92 * w),
      y: clamp(ay + (rand01(seed, i * 3 + 1) - 0.5) * 0.2 * h, 0.08 * h, 0.92 * h),
      t: t0 + rand01(seed, i * 3 + 2) * 0.03,
    }));
  }

  function ink(ctx, f, o) {
    if (!ctx || !ctx.canvas || typeof ctx.save !== 'function') {
      throw err('T3.mv.ink(ctx, f, opts): ctx must be a 2D canvas context');
    }
    if (!Number.isFinite(f)) throw err('T3.mv.ink: f must be a finite frame number');
    if (!o || typeof o !== 'object') throw err('T3.mv.ink: options object is required');
    if (!Number.isFinite(o.at)) throw err('T3.mv.ink: finite at frame is required');
    const dur = o.dur == null ? 18 : o.dur;
    if (!Number.isFinite(dur) || dur <= 0) throw err('T3.mv.ink: dur must be a positive finite number of frames');
    if (!o.from || !o.to) throw err('T3.mv.ink: both from and to images/canvases are required');
    const seed = o.seed == null ? 1 : o.seed;
    if (!Number.isFinite(seed)) throw err('T3.mv.ink: seed must be a finite number');
    const feather = o.feather == null ? 3 : o.feather;
    if (!Number.isFinite(feather) || feather < 0) throw err('T3.mv.ink: feather must be a finite number >= 0');
    const wl = o.waterline === null || o.waterline === false ? null : Object.assign({}, DEFAULT_WATER, o.waterline);
    if (wl && (!Number.isFinite(wl.w) || wl.w < 0 || !Number.isFinite(wl.a) || wl.a < 0 || wl.a > 1)) {
      throw err('T3.mv.ink: waterline needs w >= 0 and 0 <= a <= 1');
    }
    const easeName = o.ease == null ? 'snap' : o.ease;
    easeOf(easeName, 'T3.mv.ink');

    const R = rs();
    const cssPx = (el, k) => {
      const v = el && el.style && el.style[k];
      if (typeof v !== 'string' || !v.endsWith('px')) return 0;
      const n = parseFloat(v);
      return Number.isFinite(n) && n > 0 ? n : 0;
    };
    const isCanvasLike = (el) => !!(el && (typeof el.getContext === 'function' || (typeof HTMLCanvasElement !== 'undefined' && el instanceof HTMLCanvasElement)));
    const stageDim = (el, dimKey, fallback) => {
      const raw = el && el[dimKey];
      if (!raw) return fallback;
      const css = cssPx(el, dimKey);
      if (css > 0) return css;
      return isCanvasLike(el) ? Math.max(1, Math.round(raw / R)) : raw;
    };
    const W = R === 1
      ? (o.from.width || ctx.canvas.width)
      : stageDim(o.from, 'width', Math.max(1, Math.round(ctx.canvas.width / R)));
    const H = R === 1
      ? (o.from.height || ctx.canvas.height)
      : stageDim(o.from, 'height', Math.max(1, Math.round(ctx.canvas.height / R)));
    if (f <= o.at) {
      ctx.save();
      ctx.drawImage(o.from, 0, 0, W, H);
      ctx.restore();
      return;
    }
    if (f >= o.at + dur) {
      ctx.save();
      ctx.drawImage(o.to, 0, 0, W, H);
      ctx.restore();
      return;
    }

    const sources = o.blots == null || o.blots === 'auto' ? autoBlots(W, H, seed) : o.blots;
    if (!Array.isArray(sources) || !sources.length) {
      throw err('T3.mv.ink: blots must be "auto" or a non-empty array of { x, y, t }');
    }
    const diag = Math.hypot(W, H);
    const corners = [[0, 0], [W, 0], [0, H], [W, H]];
    let maxCorner = 0.45;
    for (const [cx, cy] of corners) {
      let minD = Infinity;
      for (const s of sources) {
        const d = Math.hypot(cx - s.x, cy - s.y) / diag + (s.t || 0) * 0.8;
        if (d < minD) minD = d;
      }
      if (minD > maxCorner) maxCorner = minD;
    }
    const reach = 0.58, slow = 0.45;
    const rawUnscaled = maxCorner <= reach ? maxCorner : reach + (maxCorner - reach) / slow;
    const speed = Math.max(0.65, (rawUnscaled + 0.16) / 0.92);

    const fld = fieldBloom(W, H, { sources, reach, speed, slow, wobble: 0.36, scale: Math.max(60, diag * 0.068), seed });
    const soft = Math.max(0.008, (feather / diag) * 2.2);
    const edge = wl ? { w: Math.max(0.015, (wl.w / diag) * 2.4), color: wl.color, a: wl.a } : null;

    ctx.save();
    ctx.drawImage(o.from, 0, 0, W, H);
    reveal(ctx, f, { field: fld, src: o.to, at: o.at, dur, soft, edge, ease: easeName });
    ctx.restore();
  }

  const next = Object.create(Object.getPrototypeOf(MV), Object.getOwnPropertyDescriptors(MV));
  for (const [name, fn] of Object.entries({ sheen, sheenAt, field, reveal, ink })) {
    Object.defineProperty(next, name, { value: fn, enumerable: false });
  }
  T3.mv = Object.freeze(next);
  (window.__T3_MOTION || (window.__T3_MOTION = { lib: 1, gsap: !!window.gsap, modules: [] })).modules.push('reveal');
})();
