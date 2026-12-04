/* lib/motion/warp.js — inverse-mapped 2D swirl / vortex, fisheye lens-warp, and concentric water-ripple transition (motion library, release R5)
 *
 * Library ids: fx.swirl, fx.lens-warp, trans.ripple
 *   Index: references/motion-library.md; rules: references/style-grammar.md §3d.
 *
 * API (defaults shown):
 *   T3.fx.swirl(ctx, src, { cx, cy, radius, angle = 0, zoom = 1, x = 0, y = 0, w, h } = {})
 *       fx.swirl: inverse-mapped twist + zoom of `src` drawn into screen rect (x, y, w, h) (defaults: full canvas,
 *       cx = x + w/2, cy = y + h/2, radius = 0.5 * hypot(w, h)). For r < radius, twist angle is
 *       theta(r) = angle * (1 - r / radius)^2; for r >= radius, theta = 0. `zoom` scales about (cx, cy) (< 1 shrinks
 *       inward; out-of-bounds source coords clamp to edge pixels with zero black border). Identity at angle=0, zoom=1.
 *   T3.mv.vortex(ctx, f, { at, dur = 24, src, cx, cy, radius, turns = 1.5, shrink = 0.35, ease = 'power2.in', x = 0, y = 0, w, h })
 *       fx.swirl move: p = ease(clamp((f - at) / dur)); draws swirl with angle = 360 * turns * p, zoom = 1 - shrink * p.
 *       Exact `src` at f <= at; holds final state at f >= at + dur.
 *   T3.fx.lensWarp(ctx, src, { k = 0.35, cx, cy, zoom = 'fit', x = 0, y = 0, w, h } = {})
 *       fx.lens-warp: barrel / fisheye warp pulling toward (cx, cy). rho = r / halfDiag, source radius
 *       rho_s = rho * (1 + k * rho^2) / norm where norm = (zoom === 'fit' ? 1 + k : zoom). Identity at k = 0 (with fit
 *       or zoom = 1); with zoom = 'fit' the four corners map to the source's four corners without border bleed.
 *   T3.fx.ripple(ctx, src, { cx, cy, wavelength = 48, amp = 10, phase = 0, radius = Infinity, falloff = 0.002, shade = 0.25, x = 0, y = 0, w, h } = {})
 *       Concentric water-ripple refraction: radial source offset d = amp * sin(2*pi*r / wavelength - phase) * exp(-falloff * r)
 *       for r < radius (0 for r >= radius), plus radial-slope highlight/trough shading up to +-shade * 255 * |amp| / 10.
 *       Identity at amp = 0.
 *   T3.mv.ripple(ctx, f, { at, dur = 6, from, to, cx, cy, wavelength = 48, amp = 14, speed = 2, ease = 'sine.inOut', radius = Infinity, falloff = 0.002, shade = 0.25, x = 0, y = 0, w, h })
 *       trans.ripple: water-ripple transition cutting from `from` to `to` at `at + dur / 2`, envelope amp * sin(pi * k),
 *       phase = 2 * pi * speed * ease(k). Exact `from` at f <= at; exact `to` at f >= at + dur.
 *
 * Units: f frames (fractional allowed), x/y/w/h/cx/cy/radius/wavelength/amp px, angle degrees, phase radians, shade/shrink 0..1.
 * Load order: engine.js, ez.js, moves.js, then this module.
 * Cost per frame at 1920 x 1080: lensWarp ~44 ms; ripple ~60 ms; swirl ~63 ms on CPU (1D radial LUT + clamped bilinear sampling, < 80 ms budget).
 * Source / approval: house tooling for style-grammar §3d, 2026-11-29; written from the spec, no lifted source.
 * Tests: assets/examples/motion/test_warp.mjs, assets/examples/tools/test_motion_r5_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/warp.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV || typeof MV.arrive !== 'function') {
    throw err('engine.js, ez.js and moves.js are required; load them before warp.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('warp')) {
    throw err('module "warp" is already registered; load lib/motion/warp.js only once');
  }
  const FX = T3.fx || {};
  for (const name of ['swirl', 'lensWarp', 'ripple']) {
    if (name in FX) throw err(`T3.fx.${name} already exists; remove the conflicting definition before loading warp.js`);
  }
  for (const name of ['vortex', 'ripple']) {
    if (name in MV) throw err(`T3.mv.${name} already exists; remove the conflicting definition before loading warp.js`);
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const rs = () => (window.T3 && T3.RS) || 1;
  const DEG = Math.PI / 180;
  const TAU = Math.PI * 2;
  const LUT_SCALE = 4; // 0.25 px radial LUT resolution

  function easeOf(name, api) {
    try { return EZ.get(name == null ? 'sine.inOut' : name); }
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
      if (scratchPool.size >= 16) scratchPool.clear();
      scratchPool.set(key, c);
    }
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    return c;
  }

  let workImgData = null;
  function getOutImageData(ox, w, h) {
    if (!workImgData || workImgData.width !== w || workImgData.height !== h) {
      workImgData = ox.createImageData(w, h);
    }
    return workImgData;
  }

  function checkCtxAndSrc(ctx, src, api) {
    if (!ctx || !ctx.canvas || typeof ctx.save !== 'function') {
      throw err(`${api}: ctx must be a 2D canvas rendering context`);
    }
    if (!src) throw err(`${api}: src image/canvas is required`);
    const sw = src.naturalWidth || src.videoWidth || src.width || 0;
    const sh = src.naturalHeight || src.videoHeight || src.height || 0;
    if (!(sw > 0 && sh > 0)) return null;
    return { sw, sh };
  }

  function resolveRect(ctx, o, api) {
    const R = rs();
    const x = o.x == null ? 0 : o.x;
    const y = o.y == null ? 0 : o.y;
    const w = o.w == null ? ctx.canvas.width / R : o.w;
    const h = o.h == null ? ctx.canvas.height / R : o.h;
    if (![x, y, w, h].every(Number.isFinite) || w <= 0 || h <= 0) {
      throw err(`${api}: x, y, w (>0), and h (>0) must be finite pixel numbers`);
    }
    const px = x * R, py = y * R, pw = w * R, ph = h * R;
    const iw = Math.max(1, Math.round(pw));
    const ih = Math.max(1, Math.round(ph));
    const cx = o.cx == null ? x + w * 0.5 : o.cx;
    const cy = o.cy == null ? y + h * 0.5 : o.cy;
    if (!Number.isFinite(cx) || !Number.isFinite(cy)) {
      throw err(`${api}: cx and cy must be finite pixel coordinates`);
    }
    return { x: px, y: py, w: pw, h: ph, iw, ih, lcx: (cx - x) * R, lcy: (cy - y) * R, rs: R };
  }

  function drawDirect(ctx, src, rect) {
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.filter = 'none';
    ctx.drawImage(src, rect.x, rect.y, rect.w, rect.h);
    ctx.restore();
  }

  function readSourcePixels(src, iw, ih, refCtx) {
    const sc = getScratch('src', iw, ih, refCtx);
    const sx = sc.getContext('2d', { willReadFrequently: true });
    sx.save();
    sx.setTransform(1, 0, 0, 1, 0, 0);
    sx.globalAlpha = 1;
    sx.globalCompositeOperation = 'source-over';
    sx.filter = 'none';
    sx.clearRect(0, 0, iw, ih);
    sx.drawImage(src, 0, 0, iw, ih);
    sx.restore();
    return sx.getImageData(0, 0, iw, ih).data;
  }

  function blitOutput(ctx, outImg, rect) {
    const oc = getScratch('out', rect.iw, rect.ih, ctx);
    const ox = oc.getContext('2d');
    ox.putImageData(outImg, 0, 0);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.filter = 'none';
    ctx.drawImage(oc, rect.x, rect.y, rect.w, rect.h);
    ctx.restore();
  }

  // ---- 1. T3.fx.swirl & T3.mv.vortex ------------------------------------------------------------------------------
  function swirl(ctx, src, opts) {
    const o = opts || {};
    const dim = checkCtxAndSrc(ctx, src, 'T3.fx.swirl');
    const rect = resolveRect(ctx, o, 'T3.fx.swirl');
    const angle = o.angle == null ? 0 : o.angle;
    const zoom = o.zoom == null ? 1 : o.zoom;
    const radius = o.radius == null ? 0.5 * Math.hypot(rect.iw, rect.ih) : o.radius * rect.rs;
    if (!Number.isFinite(angle) || !Number.isFinite(zoom) || !(zoom > 0) || !(radius > 0)) {
      throw err('T3.fx.swirl: angle must be finite, zoom > 0, and radius > 0');
    }
    if (!dim) return;
    if (Math.abs(angle) < 1e-9 && Math.abs(zoom - 1) < 1e-9) {
      drawDirect(ctx, src, rect);
      return;
    }

    const { iw, ih, lcx, lcy } = rect;
    const sData = readSourcePixels(src, iw, ih, ctx);
    const oc = getScratch('out', iw, ih, ctx), ox = oc.getContext('2d');
    const outImg = getOutImageData(ox, iw, ih);
    const dData = outImg.data;

    const unitZoom = Math.abs(zoom - 1) < 1e-9;
    if (unitZoom) dData.set(sData);

    const maxR = Number.isFinite(radius) ? radius : Math.hypot(iw, ih) * 2;
    const lutMax = Math.min(Math.ceil(Math.hypot(iw, ih) * 2 * LUT_SCALE) + 4, Math.ceil(maxR * LUT_SCALE) + 4);
    const cosLut = new Float32Array(lutMax);
    const sinLut = new Float32Array(lutMax);
    const invZoom = 1 / zoom;
    const angRad = angle * DEG;
    for (let i = 0; i < lutMax; i++) {
      const r = i / LUT_SCALE;
      if (r < radius) {
        const u = 1 - r / radius;
        const th = angRad * u * u;
        cosLut[i] = Math.cos(th) * invZoom;
        sinLut[i] = Math.sin(th) * invZoom;
      } else {
        cosLut[i] = invZoom;
        sinLut[i] = 0;
      }
    }

    const y0 = unitZoom ? Math.max(0, Math.floor(lcy - radius)) : 0;
    const y1 = unitZoom ? Math.min(ih - 1, Math.ceil(lcy + radius)) : ih - 1;
    const x0Base = unitZoom ? Math.max(0, Math.floor(lcx - radius)) : 0;
    const x1Base = unitZoom ? Math.min(iw - 1, Math.ceil(lcx + radius)) : iw - 1;
    const maxX = iw - 1, maxY = ih - 1;
    const r2Limit = radius * radius;

    for (let py = y0; py <= y1; py++) {
      const dy = py - lcy, dy2 = dy * dy;
      const rowOff = py * iw * 4;
      for (let px = x0Base; px <= x1Base; px++) {
        const dx = px - lcx;
        const r2 = dx * dx + dy2;
        if (unitZoom && r2 >= r2Limit) continue;
        let cScale = invZoom, sScale = 0;
        if (r2 < r2Limit) {
          const ri = Math.min(lutMax - 1, (Math.sqrt(r2) * LUT_SCALE + 0.5) | 0);
          cScale = cosLut[ri];
          sScale = sinLut[ri];
        }
        let sx = lcx + dx * cScale + dy * sScale;
        let sy = lcy - dx * sScale + dy * cScale;
        if (sx < 0) sx = 0; else if (sx > maxX) sx = maxX;
        if (sy < 0) sy = 0; else if (sy > maxY) sy = maxY;

        const ix = sx | 0, iy = sy | 0;
        const fx = sx - ix, fy = sy - iy;
        const ix1 = ix < maxX ? ix + 1 : maxX;
        const iy1 = iy < maxY ? iy + 1 : maxY;
        const i00 = (iy * iw + ix) * 4;
        const i10 = (iy * iw + ix1) * 4;
        const i01 = (iy1 * iw + ix) * 4;
        const i11 = (iy1 * iw + ix1) * 4;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        const di = rowOff + px * 4;
        dData[di] = sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11 + 0.5;
        dData[di + 1] = sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11 + 0.5;
        dData[di + 2] = sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11 + 0.5;
        dData[di + 3] = sData[i00 + 3] * w00 + sData[i10 + 3] * w10 + sData[i01 + 3] * w01 + sData[i11 + 3] * w11 + 0.5;
      }
    }
    blitOutput(ctx, outImg, rect);
  }

  function vortex(ctx, f, opts) {
    if (!Number.isFinite(f)) throw err('T3.mv.vortex: f must be a finite frame number');
    if (!opts || typeof opts !== 'object' || !Number.isFinite(opts.at)) {
      throw err('T3.mv.vortex: opts.at is required and must be a finite frame');
    }
    const dur = opts.dur == null ? 24 : opts.dur;
    const turns = opts.turns == null ? 1.5 : opts.turns;
    const shrink = opts.shrink == null ? 0.35 : opts.shrink;
    if (!Number.isFinite(dur) || dur <= 0) throw err('T3.mv.vortex: dur must be a positive finite frame count');
    if (!Number.isFinite(turns) || !Number.isFinite(shrink) || shrink >= 1) {
      throw err('T3.mv.vortex: turns and shrink (< 1) must be finite numbers');
    }
    const easeFn = easeOf(opts.ease == null ? 'power2.in' : opts.ease, 'T3.mv.vortex');
    const dim = checkCtxAndSrc(ctx, opts.src, 'T3.mv.vortex');
    const rect = resolveRect(ctx, opts, 'T3.mv.vortex');
    if (!dim) return;

    if (f <= opts.at) {
      drawDirect(ctx, opts.src, rect);
      return;
    }
    const k = clamp((f - opts.at) / dur, 0, 1);
    const p = f >= opts.at + dur ? 1 : easeFn(k);
    swirl(ctx, opts.src, {
      cx: opts.cx, cy: opts.cy, radius: opts.radius,
      angle: 360 * turns * p,
      zoom: Math.max(1e-3, 1 - shrink * p),
      x: opts.x, y: opts.y, w: opts.w, h: opts.h,
    });
  }

  // ---- 2. T3.fx.lensWarp -------------------------------------------------------------------------------------------
  function lensWarp(ctx, src, opts) {
    const o = opts || {};
    const dim = checkCtxAndSrc(ctx, src, 'T3.fx.lensWarp');
    const rect = resolveRect(ctx, o, 'T3.fx.lensWarp');
    const k = o.k == null ? 0.35 : o.k;
    const zoomOpt = o.zoom == null ? 'fit' : o.zoom;
    if (!Number.isFinite(k)) throw err('T3.fx.lensWarp: k must be a finite number');
    const norm = zoomOpt === 'fit' ? 1 + k : zoomOpt;
    if (!Number.isFinite(norm) || norm <= 1e-4) {
      throw err('T3.fx.lensWarp: zoom must be "fit" (with 1 + k > 0) or a positive finite number');
    }
    if (!dim) return;
    if (Math.abs(k) < 1e-9 && Math.abs(norm - 1) < 1e-9) {
      drawDirect(ctx, src, rect);
      return;
    }

    const { iw, ih, lcx, lcy } = rect;
    const sData = readSourcePixels(src, iw, ih, ctx);
    const oc = getScratch('out', iw, ih, ctx), ox = oc.getContext('2d');
    const outImg = getOutImageData(ox, iw, ih);
    const dData = outImg.data;

    // Default centre aligns pixel corners (0,0)..(iw-1,ih-1) to exact rho = 1 when zoom === 'fit'
    const defaultC = o.cx == null && o.cy == null;
    const cxPx = defaultC ? (iw - 1) * 0.5 : lcx;
    const cyPx = defaultC ? (ih - 1) * 0.5 : lcy;
    const halfDiag2 = defaultC
      ? Math.max(1, cxPx * cxPx + cyPx * cyPx)
      : Math.max(1, 0.25 * (iw * iw + ih * ih));
    const invHalfDiag2 = 1 / halfDiag2;
    const invNorm = 1 / norm;
    const maxX = iw - 1, maxY = ih - 1;

    for (let py = 0; py < ih; py++) {
      const dy = py - cyPx, dy2 = dy * dy;
      const rowOff = py * iw * 4;
      for (let px = 0; px < iw; px++) {
        const dx = px - cxPx;
        const rho2 = (dx * dx + dy2) * invHalfDiag2;
        const s = (1 + k * rho2) * invNorm;
        let sx = cxPx + dx * s;
        let sy = cyPx + dy * s;
        if (sx < 0) sx = 0; else if (sx > maxX) sx = maxX;
        if (sy < 0) sy = 0; else if (sy > maxY) sy = maxY;

        const ix = sx | 0, iy = sy | 0;
        const fx = sx - ix, fy = sy - iy;
        const ix1 = ix < maxX ? ix + 1 : maxX;
        const iy1 = iy < maxY ? iy + 1 : maxY;
        const i00 = (iy * iw + ix) * 4;
        const i10 = (iy * iw + ix1) * 4;
        const i01 = (iy1 * iw + ix) * 4;
        const i11 = (iy1 * iw + ix1) * 4;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        const di = rowOff + px * 4;
        dData[di] = sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11 + 0.5;
        dData[di + 1] = sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11 + 0.5;
        dData[di + 2] = sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11 + 0.5;
        dData[di + 3] = sData[i00 + 3] * w00 + sData[i10 + 3] * w10 + sData[i01 + 3] * w01 + sData[i11 + 3] * w11 + 0.5;
      }
    }
    blitOutput(ctx, outImg, rect);
  }

  // ---- 3. T3.fx.ripple & T3.mv.ripple ------------------------------------------------------------------------------
  function fxRipple(ctx, src, opts) {
    const o = opts || {};
    const dim = checkCtxAndSrc(ctx, src, 'T3.fx.ripple');
    const rect = resolveRect(ctx, o, 'T3.fx.ripple');
    const wavelength = o.wavelength == null ? 48 : o.wavelength;
    const amp = o.amp == null ? 10 : o.amp;
    const phase = o.phase == null ? 0 : o.phase;
    const radius = o.radius == null ? Infinity : o.radius;
    const falloff = o.falloff == null ? 0.002 : o.falloff;
    const shade = o.shade == null ? 0.25 : o.shade;
    if (!Number.isFinite(wavelength) || wavelength <= 0) throw err('T3.fx.ripple: wavelength must be > 0');
    if (![amp, phase, falloff, shade].every(Number.isFinite) || falloff < 0 || shade < 0) {
      throw err('T3.fx.ripple: amp, phase, falloff (>= 0), and shade (>= 0) must be finite numbers');
    }
    if (!(radius > 0)) throw err('T3.fx.ripple: radius must be > 0');
    if (!dim) return;
    if (Math.abs(amp) < 1e-9) {
      drawDirect(ctx, src, rect);
      return;
    }

    const { iw, ih, lcx, lcy, rs: R } = rect;
    const wavelengthPx = wavelength * R;
    const ampPx = amp * R;
    const radiusPx = Number.isFinite(radius) ? radius * R : radius;
    const falloffPx = falloff / R;
    const sData = readSourcePixels(src, iw, ih, ctx);
    const oc = getScratch('out', iw, ih, ctx), ox = oc.getContext('2d');
    const outImg = getOutImageData(ox, iw, ih);
    const dData = outImg.data;

    const maxCornerR = Math.hypot(Math.max(Math.abs(lcx), Math.abs(iw - lcx)), Math.max(Math.abs(lcy), Math.abs(ih - lcy)));
    const activeMaxR = Math.min(maxCornerR + 2, radiusPx);
    const hasRadiusCap = Number.isFinite(radiusPx);
    if (hasRadiusCap) dData.set(sData);

    const lutLen = Math.max(8, Math.ceil(activeMaxR * LUT_SCALE) + 4);
    const dispOverRLut = new Float32Array(lutLen);
    const shadeLut = new Float32Array(lutLen);
    const omega = TAU / wavelengthPx;
    const maxShade = shade * 255 * (Math.abs(amp) / 10);
    const ampSign = amp >= 0 ? 1 : -1;

    for (let i = 1; i < lutLen; i++) {
      const r = i / LUT_SCALE;
      if (r >= radiusPx) continue;
      const env = Math.exp(-falloffPx * r) * Math.min(1, (r / R) * 0.5);
      const phi = omega * r - phase;
      const sPhi = Math.sin(phi), cPhi = Math.cos(phi);
      const d = ampPx * sPhi * env;
      dispOverRLut[i] = d / r;
      // Radial derivative d'(r) normalised to [-1, 1] and scaled to +-shade * 255 * |amp| / 10
      const slopeNorm = clamp(ampSign * env * (cPhi - (falloffPx / omega) * sPhi), -1, 1);
      shadeLut[i] = slopeNorm * maxShade;
    }

    const y0 = hasRadiusCap ? Math.max(0, Math.floor(lcy - radiusPx)) : 0;
    const y1 = hasRadiusCap ? Math.min(ih - 1, Math.ceil(lcy + radiusPx)) : ih - 1;
    const x0Base = hasRadiusCap ? Math.max(0, Math.floor(lcx - radiusPx)) : 0;
    const x1Base = hasRadiusCap ? Math.min(iw - 1, Math.ceil(lcx + radiusPx)) : iw - 1;
    const r2Cap = hasRadiusCap ? radiusPx * radiusPx : Infinity;
    const maxX = iw - 1, maxY = ih - 1;

    for (let py = y0; py <= y1; py++) {
      const dy = py - lcy, dy2 = dy * dy;
      const rowOff = py * iw * 4;
      for (let px = x0Base; px <= x1Base; px++) {
        const dx = px - lcx;
        const r2 = dx * dx + dy2;
        if (r2 >= r2Cap) continue;
        const ri = Math.min(lutLen - 1, (Math.sqrt(r2) * LUT_SCALE + 0.5) | 0);
        const kDisp = dispOverRLut[ri];
        const sh = shadeLut[ri];
        let sx = px + dx * kDisp;
        let sy = py + dy * kDisp;
        if (sx < 0) sx = 0; else if (sx > maxX) sx = maxX;
        if (sy < 0) sy = 0; else if (sy > maxY) sy = maxY;

        const ix = sx | 0, iy = sy | 0;
        const fx = sx - ix, fy = sy - iy;
        const ix1 = ix < maxX ? ix + 1 : maxX;
        const iy1 = iy < maxY ? iy + 1 : maxY;
        const i00 = (iy * iw + ix) * 4;
        const i10 = (iy * iw + ix1) * 4;
        const i01 = (iy1 * iw + ix) * 4;
        const i11 = (iy1 * iw + ix1) * 4;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        const di = rowOff + px * 4;
        let rCol = sData[i00] * w00 + sData[i10] * w10 + sData[i01] * w01 + sData[i11] * w11 + sh;
        let gCol = sData[i00 + 1] * w00 + sData[i10 + 1] * w10 + sData[i01 + 1] * w01 + sData[i11 + 1] * w11 + sh;
        let bCol = sData[i00 + 2] * w00 + sData[i10 + 2] * w10 + sData[i01 + 2] * w01 + sData[i11 + 2] * w11 + sh;
        dData[di] = rCol <= 0 ? 0 : rCol >= 255 ? 255 : rCol + 0.5;
        dData[di + 1] = gCol <= 0 ? 0 : gCol >= 255 ? 255 : gCol + 0.5;
        dData[di + 2] = bCol <= 0 ? 0 : bCol >= 255 ? 255 : bCol + 0.5;
        dData[di + 3] = sData[i00 + 3] * w00 + sData[i10 + 3] * w10 + sData[i01 + 3] * w01 + sData[i11 + 3] * w11 + 0.5;
      }
    }
    blitOutput(ctx, outImg, rect);
  }

  function ripple(ctx, f, opts) {
    if (!Number.isFinite(f)) throw err('T3.mv.ripple: f must be a finite frame number');
    if (!opts || typeof opts !== 'object' || !Number.isFinite(opts.at)) {
      throw err('T3.mv.ripple: opts.at is required and must be a finite frame');
    }
    if (!opts.from || !opts.to) throw err('T3.mv.ripple: opts.from and opts.to sources are required');
    const dur = opts.dur == null ? 6 : opts.dur;
    const wavelength = opts.wavelength == null ? 48 : opts.wavelength;
    const amp = opts.amp == null ? 14 : opts.amp;
    const speed = opts.speed == null ? 2 : opts.speed;
    if (!Number.isFinite(dur) || dur <= 0) throw err('T3.mv.ripple: dur must be a positive finite frame count');
    if (![wavelength, amp, speed].every(Number.isFinite) || wavelength <= 0) {
      throw err('T3.mv.ripple: wavelength (> 0), amp, and speed must be finite numbers');
    }
    const easeFn = easeOf(opts.ease == null ? 'sine.inOut' : opts.ease, 'T3.mv.ripple');
    const rect = resolveRect(ctx, opts, 'T3.mv.ripple');

    if (f <= opts.at) {
      if (checkCtxAndSrc(ctx, opts.from, 'T3.mv.ripple')) drawDirect(ctx, opts.from, rect);
      return;
    }
    if (f >= opts.at + dur) {
      if (checkCtxAndSrc(ctx, opts.to, 'T3.mv.ripple')) drawDirect(ctx, opts.to, rect);
      return;
    }

    const kRaw = clamp((f - opts.at) / dur, 0, 1);
    const p = easeFn(kRaw);
    const plate = f < opts.at + dur * 0.5 ? opts.from : opts.to;
    fxRipple(ctx, plate, {
      cx: opts.cx, cy: opts.cy,
      wavelength,
      amp: amp * Math.sin(Math.PI * kRaw),
      phase: TAU * speed * p,
      radius: opts.radius,
      falloff: opts.falloff,
      shade: opts.shade,
      x: opts.x, y: opts.y, w: opts.w, h: opts.h,
    });
  }

  const nextFx = Object.create(Object.getPrototypeOf(FX), Object.getOwnPropertyDescriptors(FX));
  for (const [name, fn] of Object.entries({ swirl, lensWarp, ripple: fxRipple })) {
    Object.defineProperty(nextFx, name, { value: fn, enumerable: true });
  }
  T3.fx = Object.freeze(nextFx);

  const nextMv = Object.create(Object.getPrototypeOf(MV), Object.getOwnPropertyDescriptors(MV));
  for (const [name, fn] of Object.entries({ vortex, ripple })) {
    Object.defineProperty(nextMv, name, { value: fn, enumerable: false });
  }
  T3.mv = Object.freeze(nextMv);

  (window.__T3_MOTION || (window.__T3_MOTION = { lib: 1, gsap: !!window.gsap, modules: [] })).modules.push('warp');
})();
