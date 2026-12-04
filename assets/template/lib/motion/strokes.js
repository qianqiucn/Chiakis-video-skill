/* lib/motion/strokes.js — skeleton handwriting reveal, neon tube ignition, and marquee bulbs (motion library, release R4)
 *
 * Library ids: type.write, type.neon
 *   Index: references/motion-library.md; data extractor: scripts/glyph_skeleton.py.
 *
 * API (defaults shown):
 *   T3.mv.layout(data, text, { size, x = 0, y = 0, align = 'left', tracking = 0 })
 *       → { glyphs: [{ ch, i, x, y, adv, strokes, segLens, strokeLens, len, nib }], width, x0, y, size, len }
 *       Memoized glyph & stroke geometry in px from `glyph_skeleton.py` em data.
 *   T3.mv.strokeLen(data, text) → total skeleton arc length in em units for planning `dur`.
 *   T3.mv.write(ctx, f, { data, text, size, x = 0, y = 0, at, dur, font, color = '#fff',
 *                         mode = 'mask', nib = 0.11, align = 'left', tracking = 0, ease = 'sine' })
 *       type.write: handwriting reveal sharing time by stroke length across the whole string.
 *       mode 'mask' reveals the real `font` glyph through a moving round nib mask covering its full stroke weight;
 *       mode 'line' strokes the centre-line skeleton directly with a round pen of `nib` em.
 *   T3.mv.tube(ctx, f, { data, text, size, x = 0, y = 0, at, color = '#ff3b6b', core = '#fff',
 *                        width = 0.06, glow = 3, ignite = 'stutter', stagger = 2, align = 'left', tracking = 0 })
 *       type.neon: multi-pass neon glow + coloured tube + hot core with per-glyph ignition (`stagger` frames apart).
 *       `ignite`: 'stutter' (2 f 100%, 2 f 0%, 2 f 70%, 1 f 0%, 3 f ramp 0→1 at 24 fps, scaled by T3_CONFIG.fps),
 *       'instant', or [[frames, level], …]. Implemented directly rather than via T3.flick (lib/choreo.js is optional
 *       and T3.flick steps binary 0/1 at 18 Hz without FPS scaling, fractional levels, or the 3-frame continuous ramp).
 *   T3.mv.tubeAt(f, opts) → [level0, level1, …] per-glyph ignition levels in 0..1 (pure helper).
 *   T3.mv.bulbs(ctx, f, { data, text, size, x = 0, y = 0, at, spacing = 0.09, radius = 0.028,
 *                         color = '#ffd27a', chase = 1, align = 'left', tracking = 0 })
 *       type.neon: marquee bulbs at even arc-length spacing along the skeleton (strictly >= `spacing * size` apart,
 *       including across joins), lighting in order at `chase` bulbs/frame with a short warm turn-on flare.
 *   T3.mv.bulbsAt(f, opts) → [{ x, y, i, on, flare }, …] pure bulb states at frame f.
 *
 * Units: f frames (fractional allowed), size/x/y/tracking px, nib/width/spacing/radius em, opacity/level 0..1.
 * Load order: engine.js, ez.js, moves.js, then this module.
 * Cost per frame at 1920 × 1080: layout hit < 0.05 ms; write ~1–4 ms; tube / bulbs ~0.8–2.5 ms on CPU.
 * Source / approval: house tooling, 2026-11-28; written from the behaviour described in the spec, no lifted source.
 * Tests: assets/examples/motion/test_strokes.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/strokes.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV || typeof MV.arrive !== 'function') {
    throw err('engine.js, ez.js and moves.js are required; load them before strokes.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('strokes')) {
    throw err('module "strokes" is already registered; load lib/motion/strokes.js only once');
  }
  for (const name of ['layout', 'strokeLen', 'write', 'tube', 'tubeAt', 'bulbs', 'bulbsAt']) {
    if (name in MV) throw err(`T3.mv.${name} already exists; remove the conflicting definition before loading strokes.js`);
  }

  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const rs = () => (window.T3 && T3.RS) || 1;
  const setBase = (c) => (window.T3 && T3.baseTransform ? T3.baseTransform(c) : c.setTransform(rs(), 0, 0, rs(), 0, 0));
  const SPACE_FALLBACK = Object.freeze({ adv: 0.35, strokes: Object.freeze([]), len: 0, nib: 0.11 });

  function easeOf(name, api) {
    try { return EZ.get(name == null ? 'sine' : name); }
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

  const scratchMap = new Map();
  function getScratch(slot, w, h, refCtx) {
    const tag = refCtx && refCtx.canvas && refCtx.canvas.__mock ? 'mock' : 'dom';
    const key = `${tag}:${slot}`;
    let c = scratchMap.get(key);
    if (!c) {
      c = makeCanvas(w, h, refCtx);
      if (scratchMap.size >= 16) scratchMap.clear();
      scratchMap.set(key, c);
    }
    if (c.width !== w) c.width = w;
    if (c.height !== h) c.height = h;
    return c;
  }

  function parseColor(col) {
    const s = String(col || '#fff').trim();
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
    return [255, 255, 255];
  }

  function rgba(col, a) {
    const [r, g, b] = parseColor(col);
    return `rgba(${r},${g},${b},${clamp(a, 0, 1).toFixed(4)})`;
  }

  function validateData(data, api) {
    if (!data || typeof data !== 'object' || !data.glyphs || typeof data.glyphs !== 'object') {
      throw err(`${api}: data must be a glyph skeleton object { glyphs: { ... } } generated by scripts/glyph_skeleton.py`);
    }
  }

  function glyphEntry(data, ch, api) {
    const g = data.glyphs[ch];
    if (g) return g;
    if (/^\s$/.test(ch)) return SPACE_FALLBACK;
    throw err(`${api}: character "${ch}" is missing from skeleton data; re-run scripts/glyph_skeleton.py including "${ch}"`);
  }

  function strokeLen(data, text) {
    validateData(data, 'T3.mv.strokeLen');
    if (typeof text !== 'string') throw err('T3.mv.strokeLen(data, text): text must be a string');
    let total = 0;
    for (const ch of [...text]) {
      const g = glyphEntry(data, ch, 'T3.mv.strokeLen');
      if (Number.isFinite(g.len)) {
        total += g.len;
      } else if (Array.isArray(g.strokes)) {
        for (const s of g.strokes) {
          for (let i = 0; i < s.length - 1; i++) total += Math.hypot(s[i + 1][0] - s[i][0], s[i + 1][1] - s[i][1]);
        }
      }
    }
    return total;
  }

  const layoutMemo = new WeakMap();

  function layout(data, text, opts) {
    validateData(data, 'T3.mv.layout');
    if (typeof text !== 'string') throw err('T3.mv.layout(data, text, opts): text must be a string');
    if (!opts || typeof opts !== 'object' || !Number.isFinite(opts.size) || opts.size <= 0) {
      throw err('T3.mv.layout: opts.size (> 0 px) is required');
    }
    const size = opts.size;
    const x = opts.x == null ? 0 : opts.x, y = opts.y == null ? 0 : opts.y;
    const tracking = opts.tracking == null ? 0 : opts.tracking;
    const align = opts.align == null ? 'left' : opts.align;
    if (![x, y, tracking].every(Number.isFinite)) throw err('T3.mv.layout: x, y and tracking must be finite px numbers');
    if (!['left', 'center', 'right'].includes(align)) throw err('T3.mv.layout: align must be "left", "center", or "right"');

    let byKey = layoutMemo.get(data);
    if (!byKey) { byKey = new Map(); layoutMemo.set(data, byKey); }
    const key = JSON.stringify([text, size, x, y, align, tracking]);
    const hit = byKey.get(key);
    if (hit) return hit;

    const chars = [...text];
    const entries = chars.map((ch) => glyphEntry(data, ch, 'T3.mv.layout'));
    let width = 0;
    for (let i = 0; i < entries.length; i++) {
      const adv = Number.isFinite(entries[i].adv) ? entries[i].adv : 0.6;
      width += adv * size + (i < entries.length - 1 ? tracking : 0);
    }
    const x0 = align === 'center' ? x - width / 2 : align === 'right' ? x - width : x;

    let cursorX = x0, totalLenPx = 0;
    const glyphs = [];
    for (let i = 0; i < chars.length; i++) {
      const ch = chars[i], ge = entries[i];
      const advPx = (Number.isFinite(ge.adv) ? ge.adv : 0.6) * size;
      const strokesPx = [], segLens = [], strokeLens = [];
      let gLen = 0;
      const rawStrokes = Array.isArray(ge.strokes) ? ge.strokes : [];
      for (let si = 0; si < rawStrokes.length; si++) {
        const s = rawStrokes[si];
        if (!Array.isArray(s) || s.length < 1) continue;
        const pts = s.map((p) => [cursorX + p[0] * size, y + p[1] * size]);
        if (pts.length === 1) pts.push([pts[0][0], pts[0][1]]);
        const sls = [];
        let sl = 0;
        for (let k = 0; k < pts.length - 1; k++) {
          const d = Math.hypot(pts[k + 1][0] - pts[k][0], pts[k + 1][1] - pts[k][1]);
          sls.push(d);
          sl += d;
        }
        strokesPx.push(pts);
        segLens.push(sls);
        strokeLens.push(sl);
        gLen += sl;
      }
      totalLenPx += gLen;
      glyphs.push(Object.freeze({
        ch, i, x: cursorX, y, adv: advPx,
        strokes: Object.freeze(strokesPx),
        segLens: Object.freeze(segLens),
        strokeLens: Object.freeze(strokeLens),
        len: gLen,
        nib: Number.isFinite(ge.nib) ? ge.nib : null,
      }));
      cursorX += advPx + tracking;
    }

    const res = Object.freeze({ glyphs: Object.freeze(glyphs), width, x0, y, size, len: totalLenPx });
    if (byKey.size >= 256) byKey.clear();
    byKey.set(key, res);
    return res;
  }

  function strokePolylinePartial(ctx, pts, segLens, maxLen) {
    if (maxLen <= 0 || pts.length < 2) return;
    ctx.beginPath();
    ctx.moveTo(pts[0][0], pts[0][1]);
    let rem = maxLen;
    for (let i = 0; i < pts.length - 1; i++) {
      const seg = segLens[i];
      if (seg <= 1e-9) {
        ctx.lineTo(pts[i + 1][0], pts[i + 1][1]);
        continue;
      }
      if (rem >= seg) {
        ctx.lineTo(pts[i + 1][0], pts[i + 1][1]);
        rem -= seg;
      } else {
        const u = rem / seg;
        ctx.lineTo(pts[i][0] + (pts[i + 1][0] - pts[i][0]) * u, pts[i][1] + (pts[i + 1][1] - pts[i][1]) * u);
        break;
      }
    }
    ctx.stroke();
  }

  function strokeGlyphAll(ctx, g) {
    for (let s = 0; s < g.strokes.length; s++) {
      const pts = g.strokes[s];
      if (pts.length < 2) continue;
      ctx.beginPath();
      ctx.moveTo(pts[0][0], pts[0][1]);
      for (let k = 1; k < pts.length; k++) ctx.lineTo(pts[k][0], pts[k][1]);
      ctx.stroke();
    }
  }

  // ---- 1. type.write -------------------------------------------------------------------------------------------------
  function write(ctx, f, o) {
    if (!ctx || typeof ctx.save !== 'function') throw err('T3.mv.write(ctx, f, opts): ctx must be a 2D canvas context');
    if (!Number.isFinite(f)) throw err('T3.mv.write: f must be a finite frame number');
    if (!o || typeof o !== 'object') throw err('T3.mv.write: options object is required');
    if (!Number.isFinite(o.at) || !Number.isFinite(o.dur) || o.dur <= 0) {
      throw err('T3.mv.write: finite at and dur > 0 (in frames) are required');
    }
    const mode = o.mode == null ? 'mask' : o.mode;
    if (mode !== 'mask' && mode !== 'line') throw err('T3.mv.write: mode must be "mask" or "line"');
    if (mode === 'mask' && (typeof o.font !== 'string' || !o.font.trim())) {
      throw err('T3.mv.write: font (CSS font string) is required when mode is "mask"');
    }
    const nib = o.nib == null ? 0.11 : o.nib;
    if (!Number.isFinite(nib) || nib <= 0) throw err('T3.mv.write: nib must be a positive number in em units');
    const easeFn = easeOf(o.ease == null ? 'sine' : o.ease, 'T3.mv.write');
    const L = layout(o.data, o.text, o);
    const color = o.color == null ? '#fff' : o.color;

    if (f <= o.at || L.len <= 0) return;
    const k = clamp((f - o.at) / o.dur);
    const p = k >= 1 ? 1 : easeFn(k);
    if (p <= 0) return;
    const budget = p * L.len;

    if (mode === 'line') {
      ctx.save();
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      ctx.lineWidth = nib * L.size;
      ctx.strokeStyle = color;
      let rem = budget;
      for (const g of L.glyphs) {
        for (let s = 0; s < g.strokes.length && rem > 0; s++) {
          const sl = g.strokeLens[s];
          strokePolylinePartial(ctx, g.strokes[s], g.segLens[s], Math.min(rem, sl));
          rem -= sl;
        }
      }
      ctx.restore();
      return;
    }

    // mode === 'mask': reveal real font glyphs where the round nib has passed along the skeleton
    const R = rs();
    const W = (ctx.canvas && ctx.canvas.width) || Math.round(1920 * R), H = (ctx.canvas && ctx.canvas.height) || Math.round(1080 * R);
    const sc = getScratch('writeMask', W, H, ctx), sctx = sc.getContext('2d');
    const gc = getScratch('writeGlyph', W, H, ctx), gctx = gc.getContext('2d');

    sctx.save();
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalAlpha = 1;
    sctx.globalCompositeOperation = 'source-over';
    sctx.clearRect(0, 0, W, H);
    if (R !== 1) setBase(sctx);
    sctx.lineCap = 'round';
    sctx.lineJoin = 'round';
    sctx.strokeStyle = '#fff';
    sctx.fillStyle = '#fff';

    let rem = budget;
    for (const g of L.glyphs) {
      if (g.len <= 0) continue;
      if (rem <= 0) break;
      const gProg = clamp(rem / g.len);
      // Ensure the nib covers the glyph's full weight & serif tips as each glyph completes
      const baseEm = o.nib == null ? Math.max(nib, g.nib || 0.16, 0.16) : Math.max(nib, (g.nib || 0) * 0.9);
      const finishSwell = gProg > 0.82 ? ((gProg - 0.82) / 0.18) * Math.max(0.18, baseEm * 1.1) : 0;
      sctx.lineWidth = (baseEm + finishSwell) * L.size;
      if (p >= 1 || gProg >= 1) {
        // Completed glyph: cover its full typographic cell so 100% of serifs/diacritics are shown cleanly
        sctx.fillRect(g.x - L.size * 0.35, g.y - L.size * 1.35, g.adv + L.size * 0.7, L.size * 1.85);
        rem -= g.len;
      } else {
        for (let s = 0; s < g.strokes.length && rem > 0; s++) {
          const sl = g.strokeLens[s];
          strokePolylinePartial(sctx, g.strokes[s], g.segLens[s], Math.min(rem, sl));
          rem -= sl;
        }
      }
    }

    gctx.save();
    gctx.setTransform(1, 0, 0, 1, 0, 0);
    gctx.globalAlpha = 1;
    gctx.globalCompositeOperation = 'source-over';
    gctx.clearRect(0, 0, W, H);
    if (R !== 1) setBase(gctx);
    gctx.font = o.font;
    gctx.fillStyle = color;
    gctx.textAlign = 'left';
    gctx.textBaseline = 'alphabetic';
    for (const g of L.glyphs) {
      if (g.ch && !/^\s$/.test(g.ch)) gctx.fillText(g.ch, g.x, g.y);
    }
    gctx.restore();

    if (R !== 1) sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalCompositeOperation = 'source-in';
    sctx.drawImage(gc, 0, 0);
    sctx.restore();

    ctx.save();
    if (R !== 1) ctx.drawImage(sc, 0, 0, W / R, H / R);
    else ctx.drawImage(sc, 0, 0);
    ctx.restore();
  }

  // ---- 2. type.neon: tube ignition & marquee bulbs -------------------------------------------------------------------
  function evalIgnition(dfScaled, ignite) {
    if (dfScaled < 0) return 0;
    if (ignite === 'instant') return 1;
    if (ignite === 'stutter') {
      // 2 f 100%, 2 f 0%, 2 f 70%, 1 f 0%, then ramps 0 → 1 over 3 f (frames at 24 fps, scaled by T3_CONFIG.fps)
      if (dfScaled < 2) return 1;
      if (dfScaled < 4) return 0;
      if (dfScaled < 6) return 0.7;
      if (dfScaled < 7) return 0;
      if (dfScaled < 10) return (dfScaled - 7) / 3;
      return 1;
    }
    // Custom [[frames, level], …]
    let cur = 0;
    for (let i = 0; i < ignite.length; i++) {
      const span = ignite[i][0], lvl = ignite[i][1];
      if (dfScaled < cur + span) return lvl;
      cur += span;
    }
    return ignite[ignite.length - 1][1];
  }

  function validateIgnite(ignite, api) {
    if (ignite === 'stutter' || ignite === 'instant') return;
    if (!Array.isArray(ignite) || !ignite.length) {
      throw err(`${api}: ignite must be "stutter", "instant", or a non-empty [[frames, level], …] array`);
    }
    for (let i = 0; i < ignite.length; i++) {
      const p = ignite[i];
      if (!Array.isArray(p) || p.length < 2 || !Number.isFinite(p[0]) || p[0] <= 0 || !Number.isFinite(p[1]) || p[1] < 0 || p[1] > 1) {
        throw err(`${api}: ignite[${i}] must be [frames (> 0), level (0..1)]`);
      }
    }
  }

  function tubeAt(f, o) {
    if (!Number.isFinite(f)) throw err('T3.mv.tubeAt: f must be a finite frame number');
    if (!o || typeof o !== 'object' || !Number.isFinite(o.at)) throw err('T3.mv.tubeAt: finite opts.at is required');
    const stagger = o.stagger == null ? 2 : o.stagger;
    if (!Number.isFinite(stagger) || stagger < 0) throw err('T3.mv.tubeAt: stagger must be a finite number >= 0');
    const ignite = o.ignite == null ? 'stutter' : o.ignite;
    validateIgnite(ignite, 'T3.mv.tubeAt');
    const L = layout(o.data, o.text, o);
    const fpsScale = (((window.T3_CONFIG && window.T3_CONFIG.fps) || 24) / 24);
    return L.glyphs.map((g, idx) => {
      if (g.len <= 0) return 0;
      const df = (f - (o.at + idx * stagger)) / fpsScale;
      return clamp(evalIgnition(df, ignite));
    });
  }

  function tube(ctx, f, o) {
    if (!ctx || typeof ctx.save !== 'function') throw err('T3.mv.tube(ctx, f, opts): ctx must be a 2D canvas context');
    const width = o && o.width == null ? 0.06 : o && o.width;
    const glow = o && o.glow == null ? 3 : o && o.glow;
    if (!Number.isFinite(width) || width <= 0) throw err('T3.mv.tube: width must be a positive number in em units');
    if (!Number.isFinite(glow) || glow < 0) throw err('T3.mv.tube: glow must be a finite number >= 0');
    const levels = tubeAt(f, o);
    const L = layout(o.data, o.text, o);
    const color = o.color == null ? '#ff3b6b' : o.color;
    const core = o.core == null ? '#fff' : o.core;
    const tw = width * L.size;

    ctx.save();
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    for (let i = 0; i < L.glyphs.length; i++) {
      const lvl = levels[i];
      if (lvl <= 0.002) continue;
      const g = L.glyphs[i];
      if (glow > 0) {
        ctx.globalCompositeOperation = 'lighter';
        const passes = [
          [1 + glow * 1.4, 0.10 * lvl],
          [1 + glow * 0.8, 0.20 * lvl],
          [1 + glow * 0.35, 0.34 * lvl],
        ];
        for (const [mul, al] of passes) {
          ctx.lineWidth = tw * mul;
          ctx.strokeStyle = rgba(color, al);
          strokeGlyphAll(ctx, g);
        }
      }
      ctx.globalCompositeOperation = 'source-over';
      ctx.lineWidth = tw;
      ctx.strokeStyle = rgba(color, 0.94 * lvl);
      strokeGlyphAll(ctx, g);

      ctx.lineWidth = Math.max(1.2, tw * 0.38);
      ctx.strokeStyle = rgba(core, 0.96 * lvl * lvl);
      strokeGlyphAll(ctx, g);
    }
    ctx.restore();
    return levels;
  }

  const bulbSampleMemo = new WeakMap();

  function sampleBulbs(L, spacingEm) {
    let bySp = bulbSampleMemo.get(L);
    if (!bySp) { bySp = new Map(); bulbSampleMemo.set(L, bySp); }
    const hit = bySp.get(spacingEm);
    if (hit) return hit;

    const spPx = spacingEm * L.size;
    const minDist2 = spPx * spPx * 0.999999; // strict pairwise distance >= spPx across joins
    const step = Math.max(0.5, spPx * 0.05);
    const bulbs = [];

    const farEnough = (x, y) => {
      for (let i = bulbs.length - 1; i >= 0; i--) {
        const dx = x - bulbs[i].x, dy = y - bulbs[i].y;
        if (dx * dx + dy * dy < minDist2) return false;
      }
      return true;
    };

    for (const g of L.glyphs) {
      for (let s = 0; s < g.strokes.length; s++) {
        const pts = g.strokes[s], sls = g.segLens[s], total = g.strokeLens[s];
        if (total <= 1e-6 || pts.length < 2) continue;
        let nextArc = 0, walked = 0;
        for (let k = 0; k < pts.length - 1; k++) {
          const seg = sls[k];
          if (seg <= 1e-9) continue;
          const ax = pts[k][0], ay = pts[k][1], bx = pts[k + 1][0], by = pts[k + 1][1];
          let d = Math.max(0, nextArc - walked);
          while (d <= seg + 1e-9) {
            const u = clamp(d / seg);
            const px = ax + (bx - ax) * u, py = ay + (by - ay) * u;
            if (farEnough(px, py)) {
              bulbs.push(Object.freeze({ x: px, y: py, i: bulbs.length }));
              nextArc = walked + d + spPx;
              d = nextArc - walked;
            } else {
              d += step;
              nextArc = walked + d;
            }
          }
          walked += seg;
        }
      }
    }
    const frozen = Object.freeze(bulbs);
    bySp.set(spacingEm, frozen);
    return frozen;
  }

  function bulbsAt(f, o) {
    if (!Number.isFinite(f)) throw err('T3.mv.bulbsAt: f must be a finite frame number');
    if (!o || typeof o !== 'object' || !Number.isFinite(o.at)) throw err('T3.mv.bulbsAt: finite opts.at is required');
    const spacing = o.spacing == null ? 0.09 : o.spacing;
    const radius = o.radius == null ? 0.028 : o.radius;
    const chase = o.chase == null ? 1 : o.chase;
    if (!Number.isFinite(spacing) || spacing <= 0) throw err('T3.mv.bulbsAt: spacing must be a positive number in em units');
    if (!Number.isFinite(radius) || radius <= 0) throw err('T3.mv.bulbsAt: radius must be a positive number in em units');
    if (!Number.isFinite(chase) || chase <= 0) throw err('T3.mv.bulbsAt: chase must be a positive bulbs/frame rate');
    const L = layout(o.data, o.text, o);
    const pts = sampleBulbs(L, spacing);
    return pts.map((b) => {
      const tOn = o.at + b.i / chase;
      if (f < o.at || f < tOn) return { x: b.x, y: b.y, i: b.i, on: false, flare: 0 };
      const age = f - tOn;
      const fl = age < 4 ? Math.pow(1 - age / 4, 2) : 0;
      return { x: b.x, y: b.y, i: b.i, on: true, flare: fl };
    });
  }

  function bulbs(ctx, f, o) {
    if (!ctx || typeof ctx.save !== 'function') throw err('T3.mv.bulbs(ctx, f, opts): ctx must be a 2D canvas context');
    const states = bulbsAt(f, o);
    if (f < o.at || !states.length) return states;
    const L = layout(o.data, o.text, o);
    const rPx = (o.radius == null ? 0.028 : o.radius) * L.size;
    const color = o.color == null ? '#ffd27a' : o.color;
    const TAU = Math.PI * 2;

    ctx.save();
    for (let i = 0; i < states.length; i++) {
      const b = states[i];
      if (!b.on) continue;
      const fl = b.flare;
      const rad = rPx * (1 + 0.32 * fl);
      ctx.globalCompositeOperation = 'lighter';
      ctx.fillStyle = rgba(color, 0.24 + 0.42 * fl);
      ctx.beginPath();
      ctx.arc(b.x, b.y, rad * (2.1 + 1.1 * fl), 0, TAU);
      ctx.fill();

      ctx.globalCompositeOperation = 'source-over';
      ctx.fillStyle = rgba(color, 0.96);
      ctx.beginPath();
      ctx.arc(b.x, b.y, rad, 0, TAU);
      ctx.fill();

      ctx.fillStyle = rgba('#ffffff', 0.72 + 0.28 * fl);
      ctx.beginPath();
      ctx.arc(b.x, b.y, rad * 0.45, 0, TAU);
      ctx.fill();
    }
    ctx.restore();
    return states;
  }

  const next = Object.create(Object.getPrototypeOf(MV), Object.getOwnPropertyDescriptors(MV));
  for (const [name, fn] of Object.entries({ layout, strokeLen, write, tube, tubeAt, bulbs, bulbsAt })) {
    Object.defineProperty(next, name, { value: fn, enumerable: false });
  }
  T3.mv = Object.freeze(next);
  (window.__T3_MOTION || (window.__T3_MOTION = { lib: 1, gsap: !!window.gsap, modules: [] })).modules.push('strokes');
})();
