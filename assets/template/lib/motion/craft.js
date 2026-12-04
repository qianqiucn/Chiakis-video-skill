/* lib/motion/craft.js — scissor papercut contours, Risograph 3-drum spot printing, crayon wax-resist watercolour, and gilded foil tonemap/glint (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: fx.papercut-edge, fx.riso, fx.crayon-resist, fx.foil
 *   Index: references/motion-library.md; reuses T3.look (`T3.look.drawPrint` in lib/look_fx.js) when separating single images for Risograph.
 *
 * API (defaults shown):
 *   T3.fx.papercut.{ rough, roughCached, piece, glyph, text, clearCache }
 *       fx.papercut-edge (`styles/spy-titles/demo/paper.js` + `styles/papercut-red/demo/paper.js`):
 *       - `rough(pts, { seed = 1, amp = 1.35, step = 9, closed = true } = {})` -> scissor-cut polygon in local coords
 *         (sharp corners `w = 0.25`, low-frequency blade wobble, occasional `1.6 * amp` nick).
 *       - `roughCached(key, ptsOrFn, opts)` -> caches cut contour in local coordinates so moving/rotating pieces never boil.
 *       - `piece(ctx, keyOrPts, { color = '#d23a22', seed = 1, amp = 1.35, step = 9, gap = 0, gapColor = '#efe4c9',
 *                                 bevel = 1.2, shadow = true, shadowAlpha = 0.28, shadowOffset = [2.5, 3.5], shadowBlur = 4 })`
 *       - `text(ctx, str, { x = 0, y = 0, size = 120, weight = 900, family = 'serif', font = null, color = '#d23a22',
 *                           tracking = 0.04, amp = 1.6, bevel = 1.2, shadow = true, seed = 1, align = 'left',
 *                           glyphTransform = null })` -> cuts and caches EVERY glyph individually in its own local space.
 *   T3.fx.risoAt(f, { beats = [], jumpPx = [8, 14], settleSec = 0.25, sweepAt = null, sweepDur = 14, stagger = 5,
 *                     baseOffsets = null, fps, seed = 1, w = 1920 } = {})
 *       fx.riso schedule (`styles/risograph/demo/riso.js`): per-plate drum sweep `x` and registration offsets; on heavy
 *       `beats`, plates jump out of register by `8..14 px` and settle back over `~0.25 s` (`6` f @ 24 fps).
 *   T3.fx.riso(ctx, f, { sep = null, plates = null, image = null, inks = ['#0078bf', '#ffe800', '#ff48b0'],
 *                        paper = '#f6f1e6', angles = [15, 0, 75], period = 7, grain = 0.85, boil = 0.3,
 *                        sheet = 1, seed = 1, beats = [], jumpPx = [8, 14], settleSec = 0.25, sweepAt = null,
 *                        sweepDur = 14, stagger = 5, fps, x = 0, y = 0, w, h, force2D = false } = {})
 *       fx.riso compositor: spot-colour halftone plates multiplied over warm fibrous paper with white pinholes, vertical
 *       feed-direction streaks, advancing drum ink band, and beat-driven misregistration snap.
 *   T3.fx.crayonResist(ctx, { crayon, wash = null, washProgress = 1, washDir = 'right', washColor = '#2b6cb8',
 *                             paper = '#fbf6ea', resist = 0.93, gain = 1.0, soft = 0.14, edge = 0.42, gran = 0.55,
 *                             emboss = 0.45, toothScale = 1.0, cam = [0, 0, 1], seed = 1,
 *                             x = 0, y = 0, w, h, force2D = false } = {})
 *       fx.crayon-resist compositor (`styles/crayon-book/demo/gl.js`): wax adheres to raised paper tooth (`thr = 1 - 1.22*p`)
 *       and repels watercolour wash (`res = 1 - resist * smoothstep(0.12, 0.55, wax)`), revealing pale/coloured crayon lines
 *       as watercolour sweeps across them.
 *   T3.fx.foilTonemap(rgb01, exposure = 1.0) -> `[r, g, b]` hue-preserving tonemap (`styles/stained-glass/demo/comp.js`).
 *   T3.fx.foil(ctx, f, { scene = null, mask, sweepPos = null, at = 0, dur = 36, angle = 24, bandWidth = 260,
 *                        intensity = 1.35, exposure = 1.0, dim = 0, gridSize = 96, bole = true, stars = true,
 *                        seed = 1, x = 0, y = 0, w, h } = {})
 *       fx.foil compositor (`styles/stained-glass/demo/comp.js` + `styles/gilded-illumination/demo/lib.js`): applies
 *       hue-preserving tonemap and sweeps directional glint strictly inside `mask` over laid gold-leaf squares.
 *
 * Units: f/at/dur in frames, coordinates/jumpPx/period/gridSize/bandWidth in px, angles in degrees, settleSec in seconds.
 * Load order: engine.js, ez.js, moves.js, (optional look_fx.js), then this module.
 * Cost per frame at 1920 x 1080: papercut ~0.4 ms (cached); riso ~4.9 ms (WebGL); crayonResist ~5.1 ms (WebGL); foil ~3.2 ms.
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_craft.mjs, assets/examples/tools/test_r6_b3_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/craft.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ;
  if (!T3 || !EZ) {
    throw err('engine.js and ez.js are required; load them before craft.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('craft')) {
    throw err('module "craft" is already registered; load lib/motion/craft.js only once');
  }
  const prevFx = T3.fx || {};
  for (const k of ['papercut', 'risoAt', 'riso', 'crayonResist', 'foilTonemap', 'foil']) {
    if (k in prevFx) throw err(`T3.fx.${k} already exists; remove conflicting definition before loading craft.js`);
  }

  const TAU = Math.PI * 2;
  const DEG = Math.PI / 180;
  const rs = () => (window.T3 && T3.RS) || 1;
  const rpx = (v) => (window.T3 && T3.rs ? T3.rs(v) : v * rs());
  const setBase = (c) => (window.T3 && T3.baseTransform ? T3.baseTransform(c) : c.setTransform(rs(), 0, 0, rs(), 0, 0));
  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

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

  function hash1(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  function vnoise1(x) {
    const i = Math.floor(x), f = x - i;
    const u = f * f * (3 - 2 * f);
    return lerp(hash1(i), hash1(i + 1), u);
  }

  function h2int(x, y) {
    let h = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263)) | 0;
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  function vn2(px, py, seed = 0) {
    const x = px + seed * 17.13, y = py + seed * 9.31;
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const a = lerp(h2int(ix, iy), h2int(ix + 1, iy), ux);
    const b = lerp(h2int(ix, iy + 1), h2int(ix + 1, iy + 1), ux);
    return lerp(a, b, uy);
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

  const scratch = Object.create(null);
  function getScratch(name, w, h, refCtx) {
    let c = scratch[name];
    if (!c) { c = makeCanvas(w, h, refCtx); scratch[name] = c; }
    else if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    return c;
  }

  // ============================================================================
  // 1. fx.papercut-edge (`spy-titles/demo/paper.js` + `papercut-red/demo/paper.js`)
  // ============================================================================
  const polyCache = new Map();
  const glyphCutCache = new Map();
  const MAX_POLY_CACHE = 256;
  const MAX_GLYPH_CACHE = 256;

  function rough(pts, opts = {}) {
    if (!Array.isArray(pts) || pts.length < 2) {
      throw err('papercut.rough: pts must be an array of at least 2 [x, y] points');
    }
    const seed = opts.seed == null ? 1 : +opts.seed;
    const amp = opts.amp == null ? 1.35 : +opts.amp;
    const step = Math.max(1.5, opts.step == null ? 9 : +opts.step);
    const closed = opts.closed !== false;
    const n = pts.length;
    const E = closed ? n : n - 1;
    const out = [];
    let arc = 0;

    for (let i = 0; i < E; i++) {
      const a = pts[i], b = pts[(i + 1) % n];
      const dx = b[0] - a[0], dy = b[1] - a[1];
      const L = Math.hypot(dx, dy) || 1e-6;
      const nx = -dy / L, ny = dx / L;
      const k = Math.max(1, Math.round(L / step));
      for (let j = 0; j < k; j++) {
        const u = j / k;
        const ss = arc + u * L;
        // Scissors stay accurate at polygon corners (`w = 0.25`) and wobble along straight/curved runs
        const w = j === 0 ? 0.25 : 1;
        let o = (vnoise1(ss / (step * 2.3) + seed * 17.13) * 2 - 1) * amp * w;
        o += (vnoise1(ss / (step * 0.55) + seed * 5.7) * 2 - 1) * amp * 0.35 * w;
        if (hash1(Math.floor(ss / (step * 3)) + seed * 91.7) > 0.965 && j > 0) {
          o -= amp * 1.6;
        }
        out.push([a[0] + dx * u + nx * o, a[1] + dy * u + ny * o]);
      }
      arc += L;
    }
    if (!closed) out.push([pts[n - 1][0], pts[n - 1][1]]);
    return out;
  }

  function roughCached(key, ptsOrFn, opts = {}) {
    const k = String(key);
    if (polyCache.has(k)) return polyCache.get(k);
    const raw = typeof ptsOrFn === 'function' ? ptsOrFn() : ptsOrFn;
    const cut = rough(raw, opts);
    if (polyCache.size >= MAX_POLY_CACHE) polyCache.delete(polyCache.keys().next().value);
    polyCache.set(k, cut);
    return cut;
  }

  function tracePoly(ctx, pts) {
    if (!pts.length) return;
    ctx.moveTo(pts[0][0], pts[0][1]);
    for (let i = 1; i < pts.length; i++) ctx.lineTo(pts[i][0], pts[i][1]);
    ctx.closePath();
  }

  function piece(ctx, keyOrPts, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('papercut.piece: ctx must be a 2D canvas context');
    let cutPts;
    if (typeof keyOrPts === 'string') {
      if (!opts.pts && typeof opts.shape !== 'function') {
        if (!polyCache.has(keyOrPts)) throw err(`papercut.piece: key "${keyOrPts}" not yet cached; pass { pts } or { shape }`);
      }
      cutPts = roughCached(keyOrPts, opts.shape || opts.pts, opts);
    } else {
      cutPts = opts.preCut ? keyOrPts : rough(keyOrPts, opts);
    }

    const col = opts.color || '#d23a22';
    const bevel = opts.bevel == null ? 1.2 : +opts.bevel;
    const gap = opts.gap == null ? 0 : +opts.gap;
    const shOff = Array.isArray(opts.shadowOffset) ? opts.shadowOffset : [2.5, 3.5];

    ctx.save();
    if (gap > 0 && opts.gapColor !== null) {
      ctx.beginPath();
      tracePoly(ctx, cutPts);
      ctx.lineJoin = 'round';
      ctx.lineWidth = gap * 2;
      ctx.strokeStyle = opts.gapColor || '#efe4c9';
      ctx.stroke();
    }

    if (opts.shadow !== false) {
      const prevShC = ctx.shadowColor, prevShB = ctx.shadowBlur, prevShX = ctx.shadowOffsetX, prevShY = ctx.shadowOffsetY;
      ctx.shadowColor = `rgba(20,12,6,${(opts.shadowAlpha == null ? 0.28 : +opts.shadowAlpha).toFixed(3)})`;
      ctx.shadowBlur = rpx(opts.shadowBlur == null ? 4 : +opts.shadowBlur);
      ctx.shadowOffsetX = rpx(shOff[0]);
      ctx.shadowOffsetY = rpx(shOff[1]);
      ctx.beginPath();
      tracePoly(ctx, cutPts);
      ctx.fillStyle = col;
      ctx.fill();
      ctx.shadowColor = prevShC; ctx.shadowBlur = prevShB; ctx.shadowOffsetX = prevShX; ctx.shadowOffsetY = prevShY;
    } else {
      ctx.beginPath();
      tracePoly(ctx, cutPts);
      ctx.fillStyle = col;
      ctx.fill();
    }

    // Subtle cut-paper edge rim (`papercut-red/demo/paper.js` `finishPaper`: top-left bright paper fibre, bottom-right dark cut)
    if (bevel > 0) {
      ctx.save();
      ctx.beginPath();
      tracePoly(ctx, cutPts);
      ctx.clip();
      ctx.lineWidth = bevel * 1.6;
      ctx.strokeStyle = 'rgba(255,248,232,0.34)';
      ctx.save();
      ctx.translate(bevel * 0.65, bevel * 0.65);
      ctx.beginPath(); tracePoly(ctx, cutPts); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = 'rgba(28,16,8,0.28)';
      ctx.save();
      ctx.translate(-bevel * 0.65, -bevel * 0.65);
      ctx.beginPath(); tracePoly(ctx, cutPts); ctx.stroke();
      ctx.restore();
      ctx.restore();
    }
    ctx.restore();
    return cutPts;
  }

  function buildCutGlyph(ch, opts, refCtx) {
    const R = rs();
    const size = Math.max(12, Math.round(opts.size == null ? 120 : +opts.size));
    const weight = opts.weight == null ? 900 : opts.weight;
    const family = opts.family || 'serif';
    const font = opts.font || `${weight} ${size}px ${family}`;
    const col = opts.color || '#d23a22';
    const rgb = parseRgb255(col, 'papercut.glyph');
    const amp = opts.amp == null ? 1.65 : +opts.amp;
    const bevel = opts.bevel == null ? 1.2 : +opts.bevel;
    const seed = opts.seed == null ? 1 : +opts.seed;
    const key = `${ch}|${font}|${rgb.join(',')}|${amp.toFixed(2)}|${bevel.toFixed(2)}|${seed}|${R}`;
    if (glyphCutCache.has(key)) return glyphCutCache.get(key);
    if (glyphCutCache.size >= MAX_GLYPH_CACHE) glyphCutCache.delete(glyphCutCache.keys().next().value);

    const pad = Math.ceil(size * 0.22 + amp * 3 + 6);
    const sw = Math.ceil(size * 1.15 + pad * 2);
    const shH = Math.ceil(size * 1.22 + pad * 2);
    const cw = R === 1 ? sw : Math.max(1, Math.round(sw * R));
    const chH = R === 1 ? shH : Math.max(1, Math.round(shH * R));
    const rawCv = makeCanvas(cw, chH, refCtx);
    const outCv = makeCanvas(cw, chH, refCtx);
    if (!rawCv || !outCv) throw err('papercut.glyph: unable to allocate glyph canvas');

    const rx = rawCv.getContext('2d');
    if (R !== 1) { rx.save(); rx.setTransform(1, 0, 0, 1, 0, 0); }
    rx.clearRect(0, 0, cw, chH);
    if (R !== 1) setBase(rx);
    rx.font = font;
    rx.textAlign = 'center';
    rx.textBaseline = 'middle';
    rx.fillStyle = '#ffffff';
    rx.fillText(ch, sw * 0.5, shH * 0.52);

    let adv = size * (/^[\u0000-\u007f]$/.test(ch) ? 0.62 : 1.0);
    if (typeof rx.measureText === 'function') {
      const m = rx.measureText(ch);
      if (m && m.width > 1) adv = m.width;
    }
    if (R !== 1) rx.restore();

    // Scissor-cut contour displacement in the glyph's LOCAL pixel coordinates (cached once per glyph + seed)
    const src = rx.getImageData(0, 0, cw, chH).data;
    const ox = outCv.getContext('2d');
    const dstImg = ox.createImageData(cw, chH);
    const dst = dstImg.data;
    const freq1 = 1 / Math.max(4, size * 0.085);
    const freq2 = 1 / Math.max(2, size * 0.028);

    const sampleA = (fx, fy) => {
      const ix = clamp(Math.floor(fx), 0, cw - 1), iy = clamp(Math.floor(fy), 0, chH - 1);
      const ix1 = Math.min(cw - 1, ix + 1), iy1 = Math.min(chH - 1, iy + 1);
      const tx = clamp(fx - ix, 0, 1), ty = clamp(fy - iy, 0, 1);
      const a00 = src[(iy * cw + ix) * 4 + 3], a10 = src[(iy * cw + ix1) * 4 + 3];
      const a01 = src[(iy1 * cw + ix) * 4 + 3], a11 = src[(iy1 * cw + ix1) * 4 + 3];
      return lerp(lerp(a00, a10, tx), lerp(a01, a11, tx), ty) / 255;
    };

    const invR = 1 / R;
    const mask = new Float32Array(cw * chH);
    for (let y = 0; y < chH; y++) {
      const sy = y * invR;
      for (let x = 0; x < cw; x++) {
        const sx = x * invR;
        const w1 = (vn2(sx * freq1, sy * freq1, seed) - 0.5) * 2 * amp;
        const w2 = (vn2(sx * freq2 + 19, sy * freq2 + 7, seed * 1.7) - 0.5) * 2 * amp * 0.42;
        const nick = vn2(sx * freq1 * 1.8 + 41, sy * freq1 * 1.8 + 13, seed + 5) > 0.84 ? amp * 1.45 : 0;
        const aVal = sampleA(x + (w1 + w2 + nick * 0.7) * R, y + (-w1 * 0.85 + w2 - nick * 0.5) * R);
        // Hard scissor threshold (`smoothstep(0.44, 0.56, aVal)`) so curved font anti-aliasing turns into crisp cut paper!
        mask[y * cw + x] = smoothstep(0.44, 0.56, aVal);
      }
    }

    const bStage = Math.max(1, Math.round(bevel));
    const bShiftPx = bStage * R;
    const sampleMask = (fx, fy) => {
      const cx0 = clamp(fx, 0, cw - 1), cy0 = clamp(fy, 0, chH - 1);
      const ix = Math.floor(cx0), iy = Math.floor(cy0);
      const ix1 = Math.min(cw - 1, ix + 1), iy1 = Math.min(chH - 1, iy + 1);
      const tx = cx0 - ix, ty = cy0 - iy;
      const m00 = mask[iy * cw + ix], m10 = mask[iy * cw + ix1];
      const m01 = mask[iy1 * cw + ix], m11 = mask[iy1 * cw + ix1];
      return lerp(lerp(m00, m10, tx), lerp(m01, m11, tx), ty);
    };
    for (let y = 0; y < chH; y++) {
      const sy = y * invR;
      for (let x = 0; x < cw; x++) {
        const m = mask[y * cw + x];
        if (m <= 0.004) continue;
        const mTL = R === 1
          ? mask[Math.max(0, y - bStage) * cw + Math.max(0, x - bStage)]
          : sampleMask(x - bShiftPx, y - bShiftPx);
        const mBR = R === 1
          ? mask[Math.min(chH - 1, y + bStage) * cw + Math.min(cw - 1, x + bStage)]
          : sampleMask(x + bShiftPx, y + bShiftPx);
        const hi = bevel > 0 ? clamp((m - mTL) * 0.42, 0, 0.42) : 0;
        const sh = bevel > 0 ? clamp((m - mBR) * 0.35, 0, 0.35) : 0;
        const paperTex = (vn2((x * invR) * 0.35, sy * 0.35, seed + 3) - 0.5) * 10;
        const i = (y * cw + x) * 4;
        dst[i] = Math.round(clamp(rgb[0] * (1 - sh) + 255 * hi + paperTex, 0, 255));
        dst[i + 1] = Math.round(clamp(rgb[1] * (1 - sh) + 248 * hi + paperTex, 0, 255));
        dst[i + 2] = Math.round(clamp(rgb[2] * (1 - sh) + 232 * hi + paperTex, 0, 255));
        dst[i + 3] = Math.round(m * 255);
      }
    }
    ox.putImageData(dstImg, 0, 0);

    const entry = { canvas: outCv, advance: adv, cx: sw * 0.5, cy: shH * 0.52, sw, sh: shH };
    glyphCutCache.set(key, entry);
    return entry;
  }

  function papercutText(ctx, str, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('papercut.text: ctx must be a 2D canvas context');
    const chars = [...String(str == null ? '' : str)];
    if (!chars.length) return { width: 0, glyphs: [] };
    const size = Math.max(12, Math.round(opts.size == null ? 120 : +opts.size));
    const trackingPx = (opts.tracking == null ? 0.04 : +opts.tracking) * size;
    const baseSeed = opts.seed == null ? 1 : +opts.seed;

    // Cut & cache EACH character index separately so repeated glyphs (`剪剪`) get independent scissor cuts!
    const items = chars.map((ch, idx) => {
      if (ch === ' ') return { ch, space: true, advance: size * 0.35 };
      const gEntry = buildCutGlyph(ch, Object.assign({}, opts, { size, seed: baseSeed + idx * 37 }), ctx);
      return { ch, space: false, entry: gEntry, advance: gEntry.advance };
    });

    const totalW = items.reduce((s, it) => s + it.advance, 0) + Math.max(0, items.length - 1) * trackingPx;
    let curX = (opts.x == null ? 0 : +opts.x);
    if (opts.align === 'center') curX -= totalW * 0.5;
    else if (opts.align === 'right') curX -= totalW;
    const baseY = opts.y == null ? 0 : +opts.y;

    const placed = [];
    ctx.save();
    for (let i = 0; i < items.length; i++) {
      const it = items[i];
      const gx = curX + it.advance * 0.5;
      const gy = baseY;
      curX += it.advance + trackingPx;
      if (it.space) continue;

      const tf = typeof opts.glyphTransform === 'function'
        ? (opts.glyphTransform(i, it.ch, gx, gy) || {})
        : {};
      const dx = tf.dx || 0, dy = tf.dy || 0;
      const rot = (tf.rot || 0) * DEG;
      const sc = tf.scale == null ? 1 : +tf.scale;

      ctx.save();
      ctx.translate(gx + dx, gy + dy);
      if (rot) ctx.rotate(rot);
      if (sc !== 1) ctx.scale(sc, sc);
      const R = rs();
      const drawGlyph = () => {
        if (R === 1) ctx.drawImage(it.entry.canvas, -it.entry.cx, -it.entry.cy);
        else ctx.drawImage(it.entry.canvas, -it.entry.cx, -it.entry.cy, it.entry.sw, it.entry.sh);
      };
      if (opts.shadow !== false) {
        const pC = ctx.shadowColor, pB = ctx.shadowBlur, pX = ctx.shadowOffsetX, pY = ctx.shadowOffsetY;
        ctx.shadowColor = 'rgba(20,12,6,0.30)';
        ctx.shadowBlur = rpx(4);
        ctx.shadowOffsetX = rpx(2.5);
        ctx.shadowOffsetY = rpx(3.5);
        drawGlyph();
        ctx.shadowColor = pC; ctx.shadowBlur = pB; ctx.shadowOffsetX = pX; ctx.shadowOffsetY = pY;
      } else {
        drawGlyph();
      }
      ctx.restore();
      placed.push({ ch: it.ch, index: i, x: gx + dx, y: gy + dy, canvas: it.entry.canvas });
    }
    ctx.restore();
    return { width: totalW, glyphs: placed };
  }

  function clearPapercutCache() {
    polyCache.clear();
    glyphCutCache.clear();
  }

  // ============================================================================
  // 2. fx.riso (`risograph/demo/riso.js`, reusing `T3.look.bakePrint` when given an image)
  // ============================================================================
  function risoAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('risoAt: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const seed = opts.seed == null ? 1 : +opts.seed;
    const w = opts.w == null ? 1920 : +opts.w;
    const settleFrames = Math.max(2, (opts.settleSec == null ? 0.25 : +opts.settleSec) * fps);
    const jumpRange = Array.isArray(opts.jumpPx) ? [+opts.jumpPx[0], +opts.jumpPx[1]] : [8, 14];
    const beats = Array.isArray(opts.beats) ? opts.beats : [];

    // Steady base registration (~1.5..2.4 px)
    const R0 = mulberry(seed * 71 + 9);
    const base = Array.isArray(opts.baseOffsets) && opts.baseOffsets.length >= 3
      ? opts.baseOffsets
      : [0, 1, 2].map((i) => {
        const a = (i / 3) * TAU + 0.4 + (R0() - 0.5) * 0.4;
        const m = 1.4 + R0() * 1.0;
        return [Math.cos(a) * m, Math.sin(a) * m];
      });

    // Beat-triggered registration snap (8-14 px jump, settling back over ~0.25 s)
    const jump = [[0, 0], [0, 0], [0, 0]];
    let activeBeat = -1, jumpMag = 0;
    for (let bi = 0; bi < beats.length; bi++) {
      const bf = +beats[bi];
      if (f >= bf && f < bf + settleFrames) {
        const u = (f - bf) / settleFrames;
        const env = Math.pow(1 - u, 2.2);
        const Rb = mulberry(seed * 313 + bi * 97 + 17);
        for (let p = 0; p < 3; p++) {
          const ang = (p / 3) * TAU + bi * 1.1 + (Rb() - 0.5) * 0.6;
          const mag = lerp(jumpRange[0], jumpRange[1], Rb()) * env;
          jump[p][0] += Math.cos(ang) * mag;
          jump[p][1] += Math.sin(ang) * mag;
          if (mag > jumpMag) jumpMag = mag;
        }
        activeBeat = bi;
      }
    }

    const offsets = [0, 1, 2].map((p) => [base[p][0] + jump[p][0], base[p][1] + jump[p][1]]);

    // Left-to-right drum inking sweep (`uSweep` in px)
    const sweepDur = Math.max(2, opts.sweepDur == null ? 14 : +opts.sweepDur);
    const stagger = opts.stagger == null ? 5 : +opts.stagger;
    const sweep = [0, 1, 2].map((p) => {
      if (opts.sweepAt == null) return w + 260;
      const p0 = +opts.sweepAt + p * stagger;
      const u = clamp((f - p0) / sweepDur, 0, 1);
      const e = u * u * (3 - 2 * u);
      return lerp(-60, w + 240, e);
    });

    return { offsets, baseOffsets: base, jumpOffsets: jump, sweep, activeBeat, jumpMag, settleFrames };
  }

  let risoGlState = null;
  const RISO_VS = 'attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); gl_Position = vec4(aPos, 0.0, 1.0); }';
  const RISO_FS = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uTex;',
    'uniform vec2 uRes;',
    'uniform float uRs;',
    'uniform vec2 uOff0, uOff1, uOff2;',
    'uniform vec3 uAng;',
    'uniform vec3 uInk0, uInk1, uInk2, uPaper, uSweep, uGate;',
    'uniform float uPeriod, uGrain, uSeed, uSheet, uBoil;',
    'float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }',
    'float h21s(vec2 p, float s){ return h21(p + s * 17.13); }',
    'float vn(vec2 p, float s){',
    '  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(h21s(i, s), h21s(i + vec2(1.0, 0.0), s), u.x), mix(h21s(i + vec2(0.0, 1.0), s), h21s(i + vec2(1.0, 1.0), s), u.x), u.y);',
    '}',
    'vec2 rot2(vec2 v, float a){ float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }',
    'float plateCov(int idx, vec2 px, vec2 sRes, vec2 off, float ang, float sweep, float gate){',
    '  if (gate <= 0.001) return 0.0;',
    '  vec2 q = px - off;',
    '  vec4 smp = texture2D(uTex, clamp(q / sRes, 0.0, 1.0));',
    '  float d = idx == 0 ? smp.r : (idx == 1 ? smp.g : smp.b);',
    '  float reveal = 1.0 - smoothstep(-6.0, 6.0, px.x - sweep);',
    '  float band = exp(-pow((px.x - sweep) / 22.0, 2.0));',
    '  if (d < 0.002 && band < 0.01) return 0.0;',
    '  vec2 g = rot2(q, ang) / max(2.0, uPeriod);',
    '  float spot = 1.0 - (cos(6.2831853 * g.x) + cos(6.2831853 * g.y) + 2.0) * 0.25;',
    '  float fi = float(idx);',
    '  float n1 = mix(h21s(floor(q * 0.9), uSheet + fi * 3.1), h21s(floor(q * 0.9), uSeed + fi * 3.1), uBoil);',
    '  float n2 = vn(q * 0.33, uSheet * 0.7 + fi);',
    '  float thr = spot + (n1 - 0.5) * 0.16 * uGrain + (n2 - 0.5) * 0.12;',
    '  float cov = smoothstep(thr - 0.07, thr + 0.07, d * 1.06);',
    '  cov = max(cov, smoothstep(0.90, 1.0, d) * 0.96);',
    '  float sp = h21s(floor(q * 0.55), uSheet * 1.3 + fi * 7.7);',
    '  cov *= 1.0 - step(0.955 - 0.03 * uGrain, sp) * 0.75 * smoothstep(0.4, 1.0, d);',
    '  float streak = vn(vec2(q.x * 0.025, q.y * 0.0022), 11.0 + fi + uSheet * 0.37);',
    '  float blot = vn(q * 0.004, 5.0 + fi * 2.0 + uSheet * 0.13);',
    '  float k = clamp(0.80 + 0.14 * streak + 0.08 * blot, 0.0, 1.0);',
    '  return clamp(cov * k * reveal + band * 0.45 * smoothstep(0.0, 0.25, d), 0.0, 1.0) * gate;',
    '}',
    'void main(){',
    '  vec2 sRes = uRes / uRs;',
    '  vec2 px = vUv * sRes;',
    '  float fib = vn(px * vec2(0.9, 0.25), 7.0) * 0.5 + vn(px * 0.05, 9.0) * 0.5;',
    '  vec3 col = uPaper * (0.975 + 0.03 * fib);',
    '  float c0 = plateCov(0, px, sRes, uOff0, uAng.x, uSweep.x, uGate.x);',
    '  float c1 = plateCov(1, px, sRes, uOff1, uAng.y, uSweep.y, uGate.y);',
    '  float c2 = plateCov(2, px, sRes, uOff2, uAng.z, uSweep.z, uGate.z);',
    '  col *= mix(vec3(1.0), uInk0, c0);',
    '  col *= mix(vec3(1.0), uInk1, c1);',
    '  col *= mix(vec3(1.0), uInk2, c2);',
    '  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);',
    '}',
  ].join('\n');

  function ensureRisoGl(w, h, force2D) {
    if (force2D) return null;
    if (registry && registry.force2D) return null;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    if (risoGlState && risoGlState.failed) return null;
    if (risoGlState && risoGlState.gl && !risoGlState.gl.isContextLost()) {
      if (risoGlState.canvas.width !== w || risoGlState.canvas.height !== h) {
        risoGlState.canvas.width = w; risoGlState.canvas.height = h;
      }
      return risoGlState;
    }
    try {
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const gl = cv.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
      if (!gl) { risoGlState = { failed: true }; return null; }
      const mk = (t, src) => {
        const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { gl.deleteShader(s); return null; }
        return s;
      };
      const vs = mk(gl.VERTEX_SHADER, RISO_VS), fs = mk(gl.FRAGMENT_SHADER, RISO_FS);
      if (!vs || !fs) { risoGlState = { failed: true }; return null; }
      const pr = gl.createProgram();
      gl.attachShader(pr, vs); gl.attachShader(pr, fs);
      gl.bindAttribLocation(pr, 0, 'aPos');
      gl.linkProgram(pr);
      gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { risoGlState = { failed: true }; return null; }

      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);

      const names = ['uTex', 'uRes', 'uRs', 'uOff0', 'uOff1', 'uOff2', 'uAng', 'uInk0', 'uInk1', 'uInk2', 'uPaper', 'uSweep', 'uGate', 'uPeriod', 'uGrain', 'uSeed', 'uSheet', 'uBoil'];
      const u = {};
      for (const n of names) u[n] = gl.getUniformLocation(pr, n);
      risoGlState = { canvas: cv, gl, pr, vbo, tex, u };
      return risoGlState;
    } catch (_) {
      risoGlState = { failed: true };
      return null;
    }
  }

  const risoBakeWeak = typeof WeakMap === 'function' ? new WeakMap() : null;

  function buildRisoSepCanvas(w, h, f, opts, refCtx, sw, sh, R) {
    const sepCv = getScratch('risoSep', w, h, refCtx);
    const sx = sepCv.getContext('2d');
    const rScale = R == null ? 1 : R;
    const drawW = sw == null ? w : sw;
    const drawH = sh == null ? h : sh;
    sx.setTransform(1, 0, 0, 1, 0, 0);
    sx.globalCompositeOperation = 'source-over';
    sx.globalAlpha = 1;
    sx.fillStyle = '#000000';
    sx.fillRect(0, 0, w, h);

    if (opts.sep) {
      if (typeof opts.sep === 'function') {
        if (rScale !== 1) { sx.save(); setBase(sx); }
        opts.sep(sx, f, drawW, drawH);
        if (rScale !== 1) sx.restore();
      } else {
        sx.drawImage(opts.sep, 0, 0, w, h);
      }
      return sepCv;
    }

    // Reuse `T3.look.bakePrint` (`fx.print-plate` in `lib/look_fx.js`) when separating a single `image`
    if (opts.image && T3.look && typeof T3.look.bakePrint === 'function') {
      let B = risoBakeWeak && risoBakeWeak.get(opts.image);
      if (!B || B.h !== h) {
        B = T3.look.bakePrint(opts.image, h);
        if (B && risoBakeWeak && typeof opts.image === 'object') risoBakeWeak.set(opts.image, B);
      }
      if (B) {
        const chCvs = [B.shd, B.sil, B.key];
        const chCols = ['#ff0000', '#00ff00', '#0000ff'];
        const one = getScratch('risoOne', w, h, refCtx);
        const ox = one.getContext('2d');
        sx.save();
        sx.globalCompositeOperation = 'lighter';
        for (let i = 0; i < 3; i++) {
          if (!chCvs[i]) continue;
          if (rScale !== 1) ox.setTransform(1, 0, 0, 1, 0, 0);
          ox.clearRect(0, 0, w, h);
          ox.globalCompositeOperation = 'source-over';
          ox.drawImage(chCvs[i], (w - B.w) * 0.5, (h - B.h) * 0.5, B.w, B.h);
          ox.globalCompositeOperation = 'source-in';
          ox.fillStyle = chCols[i];
          ox.fillRect(0, 0, w, h);
          sx.drawImage(one, 0, 0, w, h);
        }
        sx.restore();
        return sepCv;
      }
    }

    if (Array.isArray(opts.plates)) {
      const chCols = ['#ff0000', '#00ff00', '#0000ff'];
      const one = getScratch('risoOne', w, h, refCtx);
      const ox = one.getContext('2d');
      sx.save();
      sx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < Math.min(3, opts.plates.length); i++) {
        const p = opts.plates[i];
        if (!p) continue;
        ox.setTransform(1, 0, 0, 1, 0, 0);
        ox.globalCompositeOperation = 'source-over';
        ox.globalAlpha = 1;
        ox.clearRect(0, 0, w, h);
        const fnOrSrc = p.draw || p.src || p;
        if (typeof fnOrSrc === 'function') {
          if (rScale !== 1) { ox.save(); setBase(ox); }
          fnOrSrc(ox, f, drawW, drawH);
          if (rScale !== 1) ox.restore();
        } else {
          ox.drawImage(fnOrSrc, 0, 0, w, h);
        }
        ox.globalCompositeOperation = 'source-in';
        ox.fillStyle = chCols[i];
        ox.fillRect(0, 0, w, h);
        sx.drawImage(one, 0, 0, w, h);
      }
      sx.restore();
    }
    return sepCv;
  }

  function riso(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('riso: ctx must be a 2D canvas context');
    if (!Number.isFinite(f)) throw err('riso: f must be a finite frame number');
    const R = rs();
    const sx0 = opts.x == null ? 0 : Math.round(+opts.x);
    const sy0 = opts.y == null ? 0 : Math.round(+opts.y);
    const sw = opts.w == null ? (R === 1 ? ctx.canvas.width - sx0 : Math.round(ctx.canvas.width / R) - sx0) : Math.round(+opts.w);
    const sh = opts.h == null ? (R === 1 ? ctx.canvas.height - sy0 : Math.round(ctx.canvas.height / R) - sy0) : Math.round(+opts.h);
    const x = R === 1 ? sx0 : Math.round(sx0 * R);
    const y = R === 1 ? sy0 : Math.round(sy0 * R);
    const w = R === 1 ? sw : (opts.w == null ? Math.max(1, ctx.canvas.width - x) : Math.max(1, Math.round(sw * R)));
    const h = R === 1 ? sh : (opts.h == null ? Math.max(1, ctx.canvas.height - y) : Math.max(1, Math.round(sh * R)));

    const stAt = risoAt(f, Object.assign({}, opts, { w: sw }));
    const sepCv = buildRisoSepCanvas(w, h, f, opts, ctx, sw, sh, R);
    const inks = (Array.isArray(opts.inks) && opts.inks.length >= 3 ? opts.inks : ['#0078bf', '#ffe800', '#ff48b0'])
      .slice(0, 3).map((c) => parseRgb255(c, 'riso').map((v) => v / 255));
    const paper = parseRgb255(opts.paper || '#f6f1e6', 'riso').map((v) => v / 255);
    const angs = (Array.isArray(opts.angles) && opts.angles.length >= 3 ? opts.angles : [15, 0, 75]).map((a) => +a * DEG);
    const gates = Array.isArray(opts.gate) && opts.gate.length >= 3 ? opts.gate.map((g) => +g) : [1, 1, 1];
    const period = Math.max(2, opts.period == null ? 7 : +opts.period);
    const grain = opts.grain == null ? 0.85 : +opts.grain;
    const boil = clamp(opts.boil == null ? 0.30 : +opts.boil, 0, 1);
    const sheet = opts.sheet == null ? 1 : +opts.sheet;
    const fps = resolveFps(opts.fps);
    const seedStep = Math.floor((f / fps) * 12 + 1e-6) + (opts.seed == null ? 1 : +opts.seed);

    const glSt = ensureRisoGl(w, h, !!opts.force2D);
    if (glSt) {
      const gl = glSt.gl, u = glSt.u;
      gl.viewport(0, 0, w, h);
      gl.useProgram(glSt.pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, glSt.vbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, glSt.tex);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, sepCv);

      gl.uniform1i(u.uTex, 0);
      gl.uniform2f(u.uRes, w, h);
      gl.uniform1f(u.uRs, R);
      gl.uniform2f(u.uOff0, stAt.offsets[0][0], stAt.offsets[0][1]);
      gl.uniform2f(u.uOff1, stAt.offsets[1][0], stAt.offsets[1][1]);
      gl.uniform2f(u.uOff2, stAt.offsets[2][0], stAt.offsets[2][1]);
      gl.uniform3f(u.uAng, angs[0], angs[1], angs[2]);
      gl.uniform3f(u.uInk0, inks[0][0], inks[0][1], inks[0][2]);
      gl.uniform3f(u.uInk1, inks[1][0], inks[1][1], inks[1][2]);
      gl.uniform3f(u.uInk2, inks[2][0], inks[2][1], inks[2][2]);
      gl.uniform3f(u.uPaper, paper[0], paper[1], paper[2]);
      gl.uniform3f(u.uSweep, stAt.sweep[0], stAt.sweep[1], stAt.sweep[2]);
      gl.uniform3f(u.uGate, gates[0], gates[1], gates[2]);
      gl.uniform1f(u.uPeriod, period);
      gl.uniform1f(u.uGrain, grain);
      gl.uniform1f(u.uSeed, seedStep);
      gl.uniform1f(u.uSheet, sheet);
      gl.uniform1f(u.uBoil, boil);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      ctx.save();
      if (R !== 1) ctx.scale(1 / R, 1 / R);
      ctx.drawImage(glSt.canvas, 0, 0, w, h, x, y, w, h);
      ctx.restore();
      return Object.assign({ backend: 'webgl' }, stAt);
    }

    // Pure CPU fallback for force2D / CHIAKI_CPU=1 / Node VM
    const sData = sepCv.getContext('2d').getImageData(0, 0, w, h).data;
    const outImg = ctx.createImageData(w, h);
    const od = outImg.data;
    const cosA = angs.map(Math.cos), sinA = angs.map(Math.sin);
    const invR = 1 / R;

    for (let py = 0; py < h; py++) {
      const spy = py * invR;
      for (let px = 0; px < w; px++) {
        const spx = px * invR;
        const fib = vn2(spx * 0.9, spy * 0.25, 7) * 0.5 + vn2(spx * 0.05, spy * 0.05, 9) * 0.5;
        let cr = paper[0] * (0.975 + 0.03 * fib);
        let cg = paper[1] * (0.975 + 0.03 * fib);
        let cb = paper[2] * (0.975 + 0.03 * fib);

        for (let i = 0; i < 3; i++) {
          if (gates[i] <= 0.001) continue;
          const qx = spx - stAt.offsets[i][0], qy = spy - stAt.offsets[i][1];
          const sxI = clamp(Math.round(qx * R), 0, w - 1), syI = clamp(Math.round(qy * R), 0, h - 1);
          const d = sData[(syI * w + sxI) * 4 + i] / 255;
          const swp = stAt.sweep[i];
          const reveal = 1 - smoothstep(-6, 6, spx - swp);
          const band = Math.exp(-Math.pow((spx - swp) / 22, 2));
          if (d < 0.002 && band < 0.01) continue;

          const gx = (qx * cosA[i] - qy * sinA[i]) / period;
          const gy = (qx * sinA[i] + qy * cosA[i]) / period;
          const spot = 1 - (Math.cos(TAU * gx) + Math.cos(TAU * gy) + 2) * 0.25;
          const n1 = lerp(h2int(qx * 0.9, qy * 0.9 + sheet * 13 + i * 7), h2int(qx * 0.9 + seedStep * 5, qy * 0.9 + i * 7), boil);
          const n2 = vn2(qx * 0.33, qy * 0.33, sheet * 0.7 + i);
          const thr = spot + (n1 - 0.5) * 0.16 * grain + (n2 - 0.5) * 0.12;
          let cov = smoothstep(thr - 0.07, thr + 0.07, d * 1.06);
          cov = Math.max(cov, smoothstep(0.90, 1.0, d) * 0.96);
          const sp = h2int(qx * 0.55 + i * 19, qy * 0.55 + sheet * 11);
          if (sp > 0.955 - 0.03 * grain) cov *= 1 - 0.75 * smoothstep(0.4, 1.0, d);
          const streak = vn2(qx * 0.025, qy * 0.0022, 11 + i + sheet * 0.37);
          const blot = vn2(qx * 0.004, qy * 0.004, 5 + i * 2 + sheet * 0.13);
          const k = clamp(0.80 + 0.14 * streak + 0.08 * blot, 0, 1);
          const c = clamp(cov * k * reveal + band * 0.45 * smoothstep(0, 0.25, d), 0, 1) * gates[i];
          cr *= lerp(1, inks[i][0], c);
          cg *= lerp(1, inks[i][1], c);
          cb *= lerp(1, inks[i][2], c);
        }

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
    return Object.assign({ backend: 'cpu' }, stAt);
  }

  // ============================================================================
  // 3. fx.crayon-resist (`crayon-book/demo/gl.js`)
  // ============================================================================
  let crayonGlState = null;
  const CRAYON_FS = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uCrayon, uWash;',
    'uniform vec2 uRes;',
    'uniform float uRs;',
    'uniform vec3 uPaper, uWashCol, uCam;',
    'uniform float uResist, uGain, uSoft, uEdge, uGran, uEmboss, uToothScale, uSeed;',
    'float h21(vec2 p){ p = mod(p, 64.0); p = fract(p * vec2(12.345, 45.678)); p += dot(p, p + 19.19); return fract(p.x * p.y); }',
    'float vn(vec2 p){ vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(h21(i), h21(i + vec2(1.0, 0.0)), u.x), mix(h21(i + vec2(0.0, 1.0)), h21(i + vec2(1.0, 1.0)), u.x), u.y); }',
    'float toothRaw(vec2 px){',
    '  px = (px + uSeed * 19.3) / max(0.2, uToothScale);',
    '  float n = vn(px / 1.35) * 0.34 + vn(px / 2.9 + 17.0) * 0.33 + vn(px / 6.3 + 41.0) * 0.21;',
    '  n += (vn(vec2(px.x / 10.0, px.y / 1.9) + 7.0) - 0.5) * 0.22;',
    '  n += (vn(vec2(px.x / 2.1, px.y / 13.0) + 71.0) - 0.5) * 0.08;',
    '  return n;',
    '}',
    'vec2 paperQ(vec2 uv){ vec2 sRes = uRes / uRs; vec2 sp = uv * sRes; return (sp - sRes * 0.5) / max(0.08, uCam.z) + uCam.xy; }',
    'float toothRawAt(vec2 uv){',
    '  float L = log(max(0.08, uCam.z)) / 0.6931472 + 1e-5;',
    '  float k = floor(L), f = clamp(L - k, 0.0, 1.0);',
    '  vec2 q = paperQ(uv);',
    '  float s0 = pow(2.0, k), s1 = s0 * 2.0;',
    '  return mix(toothRaw(q * s0), toothRaw(q * s1 + 37.1), smoothstep(0.0, 1.0, f));',
    '}',
    'void main(){',
    '  vec2 sRes = uRes / uRs;',
    '  vec2 q = paperQ(vUv);',
    '  float mot = vn(q / 180.0) * 0.6 + vn(q / 60.0 + 9.0) * 0.4;',
    '  vec3 base = uPaper * (0.975 + 0.035 * mot);',
    '  float tRaw = toothRawAt(vUv);',
    '  float tooth = smoothstep(0.16, 0.86, tRaw + 0.06);',
    '  vec4 cr = texture2D(uCrayon, vUv);',
    '  float wax = 0.0;',
    '  vec3 c = base;',
    '  if (cr.a > 0.003) {',
    '    float a = clamp(cr.a * uGain, 0.0, 1.0);',
    '    float thr = 1.0 - a * 1.22;',
    '    wax = smoothstep(thr - uSoft, thr + uSoft, tooth) * smoothstep(0.0, 0.18, a);',
    '    vec3 waxCol = cr.rgb * (1.0 - 0.10 * a * a);',
    '    c = mix(base, waxCol, wax);',
    '  }',
    '  vec4 wc = texture2D(uWash, vUv);',
    '  float d = wc.a;',
    '  if (d > 0.002) {',
    '    vec2 pxStep = 6.0 / sRes;',
    '    float blur = (texture2D(uWash, vUv + vec2(pxStep.x, 0.0)).a + texture2D(uWash, vUv - vec2(pxStep.x, 0.0)).a +',
    '                  texture2D(uWash, vUv + vec2(0.0, pxStep.y)).a + texture2D(uWash, vUv - vec2(0.0, pxStep.y)).a) * 0.25;',
    '    float tide = clamp(d - blur, 0.0, 1.0) * uEdge * 2.2;',
    '    float lo = vn(q / 160.0) * 0.5 + vn(q / 55.0 + 3.0) * 0.3 + vn(q / 19.0 + 8.0) * 0.2;',
    '    float gr = 1.0 - smoothstep(0.05, 0.35, tooth);',
    '    float dd = d * (0.82 + 0.30 * lo) * (1.0 + uGran * 0.45 * gr) + tide;',
    '    float res = 1.0 - uResist * smoothstep(0.12, 0.55, wax);',
    '    dd = clamp(dd * res, 0.0, 1.25);',
    '    vec3 washRgb = wc.a > 0.02 && (wc.r + wc.g + wc.b) > 0.02 ? wc.rgb : uWashCol;',
    '    vec3 tr = mix(vec3(1.0), washRgb, clamp(dd, 0.0, 1.0));',
    '    tr *= mix(1.0, 0.82, clamp(dd - 1.0, 0.0, 1.0) * 4.0);',
    '    c *= tr;',
    '  }',
    '  vec2 du = vec2(1.0 / sRes.x, 0.0), dv = vec2(0.0, 1.0 / sRes.y);',
    '  float gx = toothRawAt(vUv + du) - tRaw, gy = toothRawAt(vUv - dv) - tRaw;',
    '  float waxSmooth = 1.0 - 0.55 * wax;',
    '  float lit = 1.0 + (-gx * 0.9 + gy * 0.9) * uEmboss * waxSmooth - (1.0 - tRaw) * 0.035 * waxSmooth;',
    '  c = c * lit + wax * 0.018;',
    '  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);',
    '}',
  ].join('\n');

  function ensureCrayonGl(w, h, force2D) {
    if (force2D) return null;
    if (registry && registry.force2D) return null;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    if (crayonGlState && crayonGlState.failed) return null;
    if (crayonGlState && crayonGlState.gl && !crayonGlState.gl.isContextLost()) {
      if (crayonGlState.canvas.width !== w || crayonGlState.canvas.height !== h) {
        crayonGlState.canvas.width = w; crayonGlState.canvas.height = h;
      }
      return crayonGlState;
    }
    try {
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const gl = cv.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
      if (!gl) { crayonGlState = { failed: true }; return null; }
      const mk = (t, src) => {
        const s = gl.createShader(t); gl.shaderSource(s, src); gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { gl.deleteShader(s); return null; }
        return s;
      };
      const vs = mk(gl.VERTEX_SHADER, RISO_VS), fs = mk(gl.FRAGMENT_SHADER, CRAYON_FS);
      if (!vs || !fs) { crayonGlState = { failed: true }; return null; }
      const pr = gl.createProgram();
      gl.attachShader(pr, vs); gl.attachShader(pr, fs);
      gl.bindAttribLocation(pr, 0, 'aPos');
      gl.linkProgram(pr);
      gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { crayonGlState = { failed: true }; return null; }

      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      const mkT = (unit) => {
        const t = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        return t;
      };
      const tCrayon = mkT(0), tWash = mkT(1);
      gl.activeTexture(gl.TEXTURE0);

      const names = ['uCrayon', 'uWash', 'uRes', 'uRs', 'uPaper', 'uWashCol', 'uCam', 'uResist', 'uGain', 'uSoft', 'uEdge', 'uGran', 'uEmboss', 'uToothScale', 'uSeed'];
      const u = {};
      for (const n of names) u[n] = gl.getUniformLocation(pr, n);
      crayonGlState = { canvas: cv, gl, pr, vbo, tCrayon, tWash, u };
      return crayonGlState;
    } catch (_) {
      crayonGlState = { failed: true };
      return null;
    }
  }

  function buildAutoWash(wx, pw, ph, sw, sh, R, p, dir, rgb, seed) {
    if (R !== 1) wx.save();
    wx.setTransform(1, 0, 0, 1, 0, 0);
    wx.globalCompositeOperation = 'source-over';
    wx.globalAlpha = 1;
    wx.clearRect(0, 0, pw, ph);
    if (p <= 0) { if (R !== 1) wx.restore(); return; }
    if (R !== 1) setBase(wx);

    const w = sw, h = sh;
    const colStr = `rgba(${rgb[0]},${rgb[1]},${rgb[2]},0.88)`;
    wx.fillStyle = colStr;
    if (p >= 1) {
      wx.fillRect(0, 0, w, h);
      if (R !== 1) wx.restore();
      return;
    }
    wx.beginPath();
    const tail = 38;
    if (dir === 'right' || dir === 'left') {
      const front = -tail + p * (w + tail * 2);
      wx.moveTo(dir === 'right' ? -20 : w + 20, -20);
      for (let y = -10; y <= h + 10; y += 8) {
        const wob = (vn2(y * 0.03, seed * 3.1, seed) * 0.7 + vn2(y * 0.11, seed * 7.7, seed) * 0.3) * tail;
        const fx = dir === 'right' ? (front - wob) : (w - front + wob);
        wx.lineTo(fx, y);
      }
      wx.lineTo(dir === 'right' ? -20 : w + 20, h + 20);
    } else {
      const front = -tail + p * (h + tail * 2);
      wx.moveTo(-20, dir === 'down' ? -20 : h + 20);
      for (let x = -10; x <= w + 10; x += 8) {
        const wob = (vn2(x * 0.03, seed * 3.1, seed) * 0.7 + vn2(x * 0.11, seed * 7.7, seed) * 0.3) * tail;
        const fy = dir === 'down' ? (front - wob) : (h - front + wob);
        wx.lineTo(x, fy);
      }
      wx.lineTo(w + 20, dir === 'down' ? -20 : h + 20);
    }
    wx.closePath();
    wx.fill();
    if (R !== 1) wx.restore();
  }

  function crayonResist(ctx, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('crayonResist: ctx must be a 2D canvas context');
    if (!opts.crayon) throw err('crayonResist: `crayon` layer (canvas or draw callback) is required');
    const R = rs();
    const sx0 = opts.x == null ? 0 : Math.round(+opts.x);
    const sy0 = opts.y == null ? 0 : Math.round(+opts.y);
    const sw = opts.w == null ? (R === 1 ? ctx.canvas.width - sx0 : Math.round(ctx.canvas.width / R) - sx0) : Math.round(+opts.w);
    const sh = opts.h == null ? (R === 1 ? ctx.canvas.height - sy0 : Math.round(ctx.canvas.height / R) - sy0) : Math.round(+opts.h);
    const x = R === 1 ? sx0 : Math.round(sx0 * R);
    const y = R === 1 ? sy0 : Math.round(sy0 * R);
    const w = R === 1 ? sw : (opts.w == null ? Math.max(1, ctx.canvas.width - x) : Math.max(1, Math.round(sw * R)));
    const h = R === 1 ? sh : (opts.h == null ? Math.max(1, ctx.canvas.height - y) : Math.max(1, Math.round(sh * R)));

    const crCv = getScratch('crayonSrc', w, h, ctx);
    const wsCv = getScratch('washSrc', w, h, ctx);
    const cx = crCv.getContext('2d'), wx = wsCv.getContext('2d');
    cx.setTransform(1, 0, 0, 1, 0, 0); cx.clearRect(0, 0, w, h);
    if (typeof opts.crayon === 'function') {
      if (R !== 1) { cx.save(); setBase(cx); }
      opts.crayon(cx, sw, sh);
      if (R !== 1) cx.restore();
    } else {
      cx.drawImage(opts.crayon, 0, 0, w, h);
    }

    const washRgb255 = parseRgb255(opts.washColor || '#2b6cb8', 'crayonResist');
    if (opts.wash) {
      wx.setTransform(1, 0, 0, 1, 0, 0); wx.clearRect(0, 0, w, h);
      if (typeof opts.wash === 'function') {
        if (R !== 1) { wx.save(); setBase(wx); }
        opts.wash(wx, sw, sh);
        if (R !== 1) wx.restore();
      } else {
        wx.drawImage(opts.wash, 0, 0, w, h);
      }
    } else {
      buildAutoWash(wx, w, h, sw, sh, R, clamp(opts.washProgress == null ? 1 : +opts.washProgress, 0, 1), opts.washDir || 'right', washRgb255, opts.seed == null ? 1 : +opts.seed);
    }

    const paper01 = parseRgb255(opts.paper || '#fbf6ea', 'crayonResist').map((v) => v / 255);
    const wash01 = washRgb255.map((v) => v / 255);
    const cam = Array.isArray(opts.cam) && opts.cam.length >= 3 ? [+opts.cam[0], +opts.cam[1], Math.max(0.08, +opts.cam[2])] : [0, 0, 1];
    const resist = clamp(opts.resist == null ? 0.93 : +opts.resist, 0, 1);
    const gain = opts.gain == null ? 1.0 : +opts.gain;
    const soft = opts.soft == null ? 0.14 : +opts.soft;
    const edge = opts.edge == null ? 0.42 : +opts.edge;
    const gran = opts.gran == null ? 0.55 : +opts.gran;
    const emboss = opts.emboss == null ? 0.45 : +opts.emboss;
    const toothScale = Math.max(0.2, opts.toothScale == null ? 1.0 : +opts.toothScale);
    const seed = opts.seed == null ? 1 : +opts.seed;

    const glSt = ensureCrayonGl(w, h, !!opts.force2D);
    if (glSt) {
      const gl = glSt.gl, u = glSt.u;
      gl.viewport(0, 0, w, h);
      gl.useProgram(glSt.pr);
      gl.bindBuffer(gl.ARRAY_BUFFER, glSt.vbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, glSt.tCrayon);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, crCv);

      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, glSt.tWash);
      gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, wsCv);
      gl.activeTexture(gl.TEXTURE0);

      gl.uniform1i(u.uCrayon, 0);
      gl.uniform1i(u.uWash, 1);
      gl.uniform2f(u.uRes, w, h);
      gl.uniform1f(u.uRs, R);
      gl.uniform3f(u.uPaper, paper01[0], paper01[1], paper01[2]);
      gl.uniform3f(u.uWashCol, wash01[0], wash01[1], wash01[2]);
      gl.uniform3f(u.uCam, cam[0], cam[1], cam[2]);
      gl.uniform1f(u.uResist, resist);
      gl.uniform1f(u.uGain, gain);
      gl.uniform1f(u.uSoft, soft);
      gl.uniform1f(u.uEdge, edge);
      gl.uniform1f(u.uGran, gran);
      gl.uniform1f(u.uEmboss, emboss);
      gl.uniform1f(u.uToothScale, toothScale);
      gl.uniform1f(u.uSeed, seed);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      ctx.save();
      if (R !== 1) ctx.scale(1 / R, 1 / R);
      ctx.drawImage(glSt.canvas, 0, 0, w, h, x, y, w, h);
      ctx.restore();
      return { backend: 'webgl' };
    }

    // Pure CPU fallback matching the crayon-resist shader
    const cData = cx.getImageData(0, 0, w, h).data;
    const wData = wx.getImageData(0, 0, w, h).data;
    const outImg = ctx.createImageData(w, h);
    const od = outImg.data;
    const h21f = (px0, py0) => {
      const mx = ((px0 % 64) + 64) % 64, my = ((py0 % 64) + 64) % 64;
      let x0 = Math.fround(mx * Math.fround(12.345)), y0 = Math.fround(my * Math.fround(45.678));
      x0 = Math.fround(x0 - Math.floor(x0)); y0 = Math.fround(y0 - Math.floor(y0));
      const d0 = Math.fround(Math.fround(x0 * Math.fround(x0 + Math.fround(19.19))) + Math.fround(y0 * Math.fround(y0 + Math.fround(19.19))));
      x0 = Math.fround(x0 + d0); y0 = Math.fround(y0 + d0);
      const p0 = Math.fround(x0 * y0);
      return p0 - Math.floor(p0);
    };
    const vnf = (px0, py0) => {
      const ix = Math.floor(px0), iy = Math.floor(py0);
      const fx = px0 - ix, fy = py0 - iy;
      const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
      return lerp(lerp(h21f(ix, iy), h21f(ix + 1, iy), ux), lerp(h21f(ix, iy + 1), h21f(ix + 1, iy + 1), ux), uy);
    };
    const toothRawCpu = (qx0, qy0) => {
      const tx = (qx0 + seed * 19.3) / toothScale, ty = (qy0 + seed * 19.3) / toothScale;
      let n = vnf(tx / 1.35, ty / 1.35) * 0.34 + vnf(tx / 2.9 + 17, ty / 2.9 + 17) * 0.33 + vnf(tx / 6.3 + 41, ty / 6.3 + 41) * 0.21;
      n += (vnf(tx / 10 + 7, ty / 1.9 + 7) - 0.5) * 0.22;
      n += (vnf(tx / 2.1 + 71, ty / 13 + 71) - 0.5) * 0.08;
      return n;
    };
    const Lz = Math.log(cam[2]) / Math.LN2;
    const kz = Math.floor(Lz), fz = smoothstep(0, 1, Lz - kz);
    const s0z = Math.pow(2, kz), s1z = s0z * 2;
    const toothCpu = (qx0, qy0) => lerp(toothRawCpu(qx0 * s0z, qy0 * s0z), toothRawCpu(qx0 * s1z + 37.1, qy0 * s1z + 37.1), fz);
    const invR = 1 / R;
    const d6 = Math.max(1, Math.round(6 * R));

    for (let py = 0; py < h; py++) {
      for (let px = 0; px < w; px++) {
        const qx = ((px + 0.5) * invR - sw * 0.5) / cam[2] + cam[0];
        const qy = ((py + 0.5) * invR - sh * 0.5) / cam[2] + cam[1];
        const mot = vnf(qx / 180, qy / 180) * 0.6 + vnf(qx / 60 + 9, qy / 60 + 9) * 0.4;
        const pf = 0.975 + 0.035 * mot;
        let r = paper01[0] * pf, g = paper01[1] * pf, b = paper01[2] * pf;

        const tRaw = toothCpu(qx, qy);
        const tooth = smoothstep(0.16, 0.86, tRaw + 0.06);
        const idx = (py * w + px) * 4;
        const crA = cData[idx + 3] / 255;
        let wax = 0;
        if (crA > 0.003) {
          const a = clamp(crA * gain, 0, 1);
          const thr = 1 - a * 1.22;
          wax = smoothstep(thr - soft, thr + soft, tooth) * smoothstep(0, 0.18, a);
          const dk = 1 - 0.10 * a * a;
          r = lerp(r, (cData[idx] / 255) * dk, wax);
          g = lerp(g, (cData[idx + 1] / 255) * dk, wax);
          b = lerp(b, (cData[idx + 2] / 255) * dk, wax);
        }

        const wd = wData[idx + 3] / 255;
        if (wd > 0.002) {
          const xl = Math.max(0, px - d6), xr = Math.min(w - 1, px + d6);
          const yu = Math.max(0, py - d6), yd = Math.min(h - 1, py + d6);
          const blur = (wData[(py * w + xl) * 4 + 3] + wData[(py * w + xr) * 4 + 3] + wData[(yu * w + px) * 4 + 3] + wData[(yd * w + px) * 4 + 3]) / (4 * 255);
          const tide = clamp(wd - blur, 0, 1) * edge * 2.2;
          const lo = vnf(qx / 160, qy / 160) * 0.5 + vnf(qx / 55 + 3, qy / 55 + 3) * 0.3 + vnf(qx / 19 + 8, qy / 19 + 8) * 0.2;
          const gr = 1 - smoothstep(0.05, 0.35, tooth);
          let dd = wd * (0.82 + 0.30 * lo) * (1 + gran * 0.45 * gr) + tide;
          const res = 1 - resist * smoothstep(0.12, 0.55, wax);
          dd = clamp(dd * res, 0, 1.25);
          const hasWCol = (wData[idx] + wData[idx + 1] + wData[idx + 2]) > 6;
          const wr = hasWCol ? wData[idx] / 255 : wash01[0];
          const wg = hasWCol ? wData[idx + 1] / 255 : wash01[1];
          const wb = hasWCol ? wData[idx + 2] / 255 : wash01[2];
          const over = lerp(1, 0.82, clamp(dd - 1, 0, 1) * 4);
          const dm = clamp(dd, 0, 1);
          r *= lerp(1, wr, dm) * over;
          g *= lerp(1, wg, dm) * over;
          b *= lerp(1, wb, dm) * over;
        }

        const gx = toothCpu(qx + 1 / cam[2], qy) - tRaw;
        const gy = toothCpu(qx, qy - 1 / cam[2]) - tRaw;
        const waxSmooth = 1 - 0.55 * wax;
        const lit = 1 + (-gx * 0.9 + gy * 0.9) * emboss * waxSmooth - (1 - tRaw) * 0.035 * waxSmooth;
        od[idx] = Math.round(clamp(r * lit + wax * 0.018, 0, 1) * 255);
        od[idx + 1] = Math.round(clamp(g * lit + wax * 0.018, 0, 1) * 255);
        od[idx + 2] = Math.round(clamp(b * lit + wax * 0.018, 0, 1) * 255);
        od[idx + 3] = 255;
      }
    }
    ctx.save();
    ctx.putImageData(outImg, x, y);
    ctx.restore();
    return { backend: 'cpu' };
  }

  // ============================================================================
  // 4. fx.foil (`stained-glass/demo/comp.js` TONE + `gilded-illumination/demo/lib.js`)
  // ============================================================================
  function foilTonemap(rgb, exposure = 1.0) {
    if (!Array.isArray(rgb) || rgb.length < 3) throw err('foilTonemap: rgb must be [r, g, b] in 0..1+');
    const hr = Math.max(0, +rgb[0] * exposure);
    const hg = Math.max(0, +rgb[1] * exposure);
    const hb = Math.max(0, +rgb[2] * exposure);
    const l = hr * 0.2126 + hg * 0.7152 + hb * 0.0722;
    const scaleHp = l > 1e-5 ? (1 - Math.exp(-l)) / l : 1;
    const hpr = Math.min(1, hr * scaleHp);
    const hpg = Math.min(1, hg * scaleHp);
    const hpb = Math.min(1, hb * scaleHp);
    const pcr = 1 - Math.exp(-hr);
    const pcg = 1 - Math.exp(-hg);
    const pcb = 1 - Math.exp(-hb);
    const burn = smoothstep(0.55, 1.6, Math.max(hr, hg, hb)) * 0.8;
    return [lerp(hpr, pcr, burn), lerp(hpg, pcg, burn), lerp(hpb, pcb, burn)];
  }

  function renderGoldLeafField(gx, w, h, sweepU, opts, R) {
    const S = Math.max(18, Math.round(opts.gridSize == null ? 96 : +opts.gridSize));
    const dim = clamp(opts.dim == null ? 0 : +opts.dim, 0, 1);
    const seed = opts.seed == null ? 1 : +opts.seed;
    const angRad = (opts.angle == null ? 24 : +opts.angle) * DEG;
    const ux = Math.cos(angRad), uy = Math.sin(angRad);
    const diag = Math.abs(w * ux) + Math.abs(h * uy);
    const bandW = Math.max(24, opts.bandWidth == null ? 260 : +opts.bandWidth);
    const sweepProj = lerp(-bandW * 1.1, diag + bandW * 1.1, clamp(sweepU, 0, 1));
    const intensity = opts.intensity == null ? 1.35 : +opts.intensity;
    const exposure = opts.exposure == null ? 1.0 : +opts.exposure;

    // Base warm gold body capped around ~82% at rest (`gilded-illumination`: gold at rest never hits white)
    const restCap = 1 - 0.30 * dim;
    if (R != null && R !== 1) gx.save();
    gx.setTransform(1, 0, 0, 1, 0, 0);
    if (R != null && R !== 1) setBase(gx);
    gx.fillStyle = `rgb(${Math.round(202 * restCap)},${Math.round(156 * restCap)},${Math.round(58 * restCap)})`;
    gx.fillRect(0, 0, w, h);

    const jMax = Math.ceil(h / S) + 1;
    const starPeaks = [];
    for (let j = -1; j <= jMax; j++) {
      const oy = j * S;
      const ox = h2int(j + seed * 13, 77) * S;
      const iMin = Math.floor(-ox / S) - 1;
      const iMax = Math.ceil((w + ox) / S) + 1;
      for (let i = iMin; i <= iMax; i++) {
        const sx = i * S - ox;
        const cxs = sx + S * 0.5, cys = oy + S * 0.5;
        const tone = h2int(i * 11 + 1 + seed, j * 5 + 9) - 0.5;
        const tilt = h2int(i * 7 + 3 + seed, j * 13 + 5) * TAU;

        // Per-square laid leaf response to the sweeping light beam
        const proj = Math.max(0, cxs) * ux + Math.max(0, cys) * uy;
        const beam = Math.exp(-Math.pow((proj - sweepProj) / (bandW * 0.55), 2));
        const align = 0.45 + 0.55 * Math.max(0, Math.cos(tilt - angRad));
        const glint = beam * align * intensity;

        const baseH = [
          (0.76 + tone * 0.14) * restCap + glint * 1.15,
          (0.58 + tone * 0.11) * restCap + glint * 0.96,
          (0.21 + tone * 0.06) * restCap + glint * 0.52,
        ];
        const tm = foilTonemap(baseH, exposure);
        gx.fillStyle = `rgb(${Math.round(tm[0] * 255)},${Math.round(tm[1] * 255)},${Math.round(tm[2] * 255)})`;
        gx.fillRect(sx, oy, S + 0.5, S + 0.5);

        // Soft directional burnish within the square
        const gr = gx.createLinearGradient(
          cxs - Math.cos(tilt) * S * 0.55, cys - Math.sin(tilt) * S * 0.55,
          cxs + Math.cos(tilt) * S * 0.55, cys + Math.sin(tilt) * S * 0.55
        );
        gr.addColorStop(0, 'rgba(255,244,200,0)');
        gr.addColorStop(0.55, `rgba(255,248,215,${clamp(0.08 + glint * 0.22, 0, 0.55).toFixed(3)})`);
        gr.addColorStop(1, 'rgba(80,44,6,0.08)');
        gx.fillStyle = gr;
        gx.fillRect(sx, oy, S, S);

        // Red Armenian bole showing where beaten leaf chipped at a corner (~15% of squares)
        if (opts.bole !== false && h2int(i * 3 + 7 + seed, j * 17 + 2) < 0.15) {
          const R = mulberry(i * 131 + j * 977 + seed * 19);
          const bx = sx + (R() < 0.5 ? 2 : S - 2);
          const by = oy + (R() < 0.5 ? 2 : S - 2);
          gx.fillStyle = 'rgba(136,48,26,0.52)';
          gx.beginPath();
          for (let k = 0; k < 6; k++) {
            const a = (k / 6) * TAU, rr = S * (0.04 + R() * 0.05);
            if (k === 0) gx.moveTo(bx + Math.cos(a) * rr, by + Math.sin(a) * rr);
            else gx.lineTo(bx + Math.cos(a) * rr, by + Math.sin(a) * rr);
          }
          gx.closePath();
          gx.fill();
        }

        if (opts.stars !== false && glint > 0.72 && cxs > 8 && cxs < w - 8 && cys > 8 && cys < h - 8) {
          starPeaks.push([cxs, cys, clamp((glint - 0.72) * 1.4, 0, 1)]);
        }
      }
    }

    // Vector overlap seams (dark seam + bright overlapping leaf ridge)
    for (const pass of [0, 1]) {
      const off = pass ? 1.5 : 0;
      gx.strokeStyle = pass ? 'rgba(255,244,198,0.42)' : 'rgba(88,48,6,0.58)';
      gx.lineWidth = pass ? 1.1 : 1.3;
      gx.beginPath();
      for (let j = 0; j <= jMax; j++) {
        const yLine = j * S + off;
        gx.moveTo(0, yLine); gx.lineTo(w, yLine);
        const ox = h2int(j + seed * 13, 77) * S;
        const iMin = Math.floor(-ox / S), iMax = Math.ceil((w + ox) / S);
        for (let i = iMin; i <= iMax; i++) {
          const xLine = i * S - ox + off;
          gx.moveTo(xLine, j * S); gx.lineTo(xLine, (j + 1) * S);
        }
      }
      gx.stroke();
    }

    // Continuous sweeping specular band across the foil surface (still masked strictly by `mask`!)
    if (sweepU > 0.01 && sweepU < 0.99) {
      const x0 = sweepProj * ux - bandW * ux, y0 = sweepProj * uy - bandW * uy;
      const x1 = sweepProj * ux + bandW * ux, y1 = sweepProj * uy + bandW * uy;
      const sg = gx.createLinearGradient(x0, y0, x1, y1);
      sg.addColorStop(0, 'rgba(255,248,210,0)');
      sg.addColorStop(0.5, `rgba(255,252,236,${clamp(0.42 * intensity, 0, 0.78).toFixed(3)})`);
      sg.addColorStop(1, 'rgba(255,248,210,0)');
      gx.fillStyle = sg;
      gx.fillRect(0, 0, w, h);
    }

    // 4-point star glints on squares aligned with the sweep
    for (let s = 0; s < Math.min(10, starPeaks.length); s++) {
      const [sx, sy, k] = starPeaks[s];
      const arm = (12 + 22 * k);
      gx.save();
      gx.translate(sx, sy);
      gx.fillStyle = `rgba(255,253,242,${(0.75 * k).toFixed(3)})`;
      for (let r = 0; r < 2; r++) {
        gx.beginPath();
        gx.moveTo(-arm, 0); gx.lineTo(0, -2.2 * k); gx.lineTo(arm, 0); gx.lineTo(0, 2.2 * k);
        gx.closePath(); gx.fill();
        gx.rotate(Math.PI * 0.5);
      }
      gx.restore();
    }
    if (R != null && R !== 1) gx.restore();
  }

  function foil(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('foil: ctx must be a 2D canvas context');
    if (!Number.isFinite(f)) throw err('foil: f must be a finite frame number');
    if (!opts.mask) throw err('foil: `mask` (gold-leaf silhouette canvas or draw callback) is required');

    const R = rs();
    const x = opts.x == null ? 0 : Math.round(+opts.x);
    const y = opts.y == null ? 0 : Math.round(+opts.y);
    const w = opts.w == null ? Math.round(ctx.canvas.width / R) - x : Math.round(+opts.w);
    const h = opts.h == null ? Math.round(ctx.canvas.height / R) - y : Math.round(+opts.h);

    const sweepU = opts.sweepPos != null
      ? clamp(+opts.sweepPos, 0, 1)
      : clamp((f - (opts.at == null ? 0 : +opts.at)) / Math.max(1, opts.dur == null ? 36 : +opts.dur), 0, 1);

    // Optional base scene with hue-preserving tonemap when `tonemapScene` or `exposure !== 1`
    if (opts.scene) {
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      ctx.translate(x, y);
      if (typeof opts.scene === 'function') opts.scene(ctx, f, w, h);
      else ctx.drawImage(opts.scene, 0, 0, w, h);
      ctx.restore();
    }

    const pw = R === 1 ? w : Math.max(1, Math.round(w * R));
    const ph = R === 1 ? h : Math.max(1, Math.round(h * R));
    const foilCv = getScratch('foilField', pw, ph, ctx);
    const maskCv = getScratch('foilMask', pw, ph, ctx);
    const fx = foilCv.getContext('2d'), mx = maskCv.getContext('2d');

    renderGoldLeafField(fx, w, h, sweepU, opts, R);

    mx.setTransform(1, 0, 0, 1, 0, 0);
    mx.globalCompositeOperation = 'source-over';
    mx.globalAlpha = 1;
    mx.clearRect(0, 0, pw, ph);
    if (typeof opts.mask === 'function') {
      if (R !== 1) { mx.save(); setBase(mx); }
      opts.mask(mx, f, w, h);
      if (R !== 1) mx.restore();
    } else {
      mx.drawImage(opts.mask, 0, 0, pw, ph);
    }

    // Clip gold leaf + light sweep STRICTLY to `mask` so non-gilded pigment areas never receive sweep light!
    fx.save();
    fx.setTransform(1, 0, 0, 1, 0, 0);
    fx.globalCompositeOperation = 'destination-in';
    fx.drawImage(maskCv, 0, 0, pw, ph);
    fx.restore();

    ctx.save();
    ctx.drawImage(foilCv, x, y, w, h);
    ctx.restore();
    return { sweepPos: sweepU };
  }

  T3.fx = Object.freeze(Object.assign({}, prevFx, {
    papercut: Object.freeze({
      rough,
      roughCached,
      piece,
      glyph: buildCutGlyph,
      text: papercutText,
      clearCache: clearPapercutCache,
    }),
    risoAt,
    riso,
    crayonResist,
    foilTonemap,
    foil,
  }));

  if (registry && Array.isArray(registry.modules)) {
    registry.modules.push('craft');
  }
})();
