/* lib/motion/cuts.js — multi-panel merge, PIP push/pull, Bayer dither dissolve, Art-Deco center gate, and 2D colour wavefront (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: trans.panels-merge, trans.pip-push, trans.bayer, trans.center-gate, fx.color-wave
 *   Index: references/motion-library.md; transition rules: references/style-grammar.md §3;
 *   flash restraint: references/house-style.md §6.
 *
 * API (defaults shown):
 *   T3.trans.panelsMergeAt(f, { at = 0, dur = null, fps, tau = 0.11, flashPeak = 0.7 } = {})
 *       trans.panels-merge state (`countdown/demo/index.html`, `0.42 s` = `10` f @ 24 fps default) ->
 *       `{ active, done, u, mergeK, toAlpha, borderAlpha, flashAlpha, dur }`.
 *   T3.trans.panelsMerge(ctx, f, { panels = [], to, at = 0, dur = null, fps, cols = null, rows = null,
 *                                  bg = '#06080a', borderColor = 'rgba(222,232,238,0.28)', borderWidth = 1.5,
 *                                  tau = 0.11, flashPeak = 0.7, flashColor = '#fff8ec', x = 0, y = 0, w, h })
 *       trans.panels-merge renderer: `N` grid cells glide to their gapless full-screen partition while cross-fading
 *       into `to`; borders vanish in the first half (`u < 0.48`); warm-white flash decays with `tau = 0.11 s`.
 *   T3.trans.pipPushAt(f, { at = 0, mode = 'in', dur = null, fps, pip = { cx: 960, cy: 500, w: 768, h: 432 },
 *                           vw = 1920, vh = 1080, stampHold = 10 } = {})
 *       trans.pip-push state (`microgame/demo/film.js` + `stage.js`: `0.25 s` push-in, `0.33 s` pull-out + stamp) ->
 *       `{ active, done, mode, u, zoom, tx, ty, stampActive, stampScale }`.
 *   T3.trans.pipPush(ctx, f, { mode = 'in', at = 0, dur = null, fps, stage, screen,
 *                              pip = { cx: 960, cy: 500, w: 768, h: 432 }, stamp = true, stampOk = true,
 *                              stampText = null, stampColor = null, x = 0, y = 0, w, h })
 *       trans.pip-push renderer: transforms the host stage + inset `screen` between `u = 0` (stage view) and `u = 1`
 *       (PIP screen fills frame), slamming a result stamp onto the PIP corner at the end of `'out'`.
 *   T3.trans.bayerAt(f, { at = 0, dur = 18, cutAt = 0.5, swirl = 0, mosaic = 0 } = {})
 *       trans.bayer state (`pixel-rpg/demo/px.js` + `main.js`) -> `{ active, done, u, which, whiteLevel, swirlRad, blockPx }`.
 *   T3.trans.bayer(ctx, f, { from, to, at = 0, dur = 18, cutAt = 0.5, matrix = 8, pixelSize = 6, color = '#ffffff',
 *                            swirl = 0, pull = 0.32, mosaic = 0, mode = 'to-white', x = 0, y = 0, w, h, force2D = false })
 *       trans.bayer renderer: ordered `4x4` or `8x8` Bayer threshold dissolve to white (`mode = 'to-white'`) or direct
 *       cross-dither (`'direct'`), optionally stacked with polar swirl twist (`swirl` rad) and block `mosaic`.
 *   T3.trans.centerGateAt(f, { at = 0, dur = 16, close = false } = {})
 *       trans.center-gate state (`art-deco/demo/film.js` `splitOpen`) -> `{ active, done, u, openFrac, seamGlow }`.
 *   T3.trans.centerGate(ctx, f, { from, to, at = 0, dur = 16, close = false, trimColor = '#f3cf7a', trimWidth = 3,
 *                                 glowColor = '#ffd8a0', shade = 0.55, x = 0, y = 0, w, h })
 *       trans.center-gate renderer: splits outgoing `from` down the vertical centre seam with a warm Art-Deco gleam
 *       and foreshortens both hinged leaves outward (`x = 0` / `x = w`) to reveal `to`.
 *   T3.fx.colorWaveAt(f, { at = 0, dur = 36, origin = [960, 540], maxRadius = null, radius = null, feather = 18,
 *                          rimWidth = 64, rimColor = '#ffffff', rimMix = 0.58, ease = 'power2.out', w = 1920, h = 1080 } = {})
 *       fx.color-wave state (shared parameter schema with the Three.js 3D colour-wave material pass) ->
 *       `{ active, done, progress, radius, maxRadius, feather, rimWidth, rimColor, rimMix, origin, sample(px, py) }`.
 *   T3.fx.colorWaveColor(px, py, colA, colB, waveState) -> `#rrggbb` per-object colour with bright leading rim.
 *   T3.fx.colorWave(ctx, f, { from, to, ...waveOpts, x = 0, y = 0, w, h, force2D = false })
 *       fx.color-wave 2D pass: sweeps a circular wavefront from `origin` replacing `from` (old state) with `to`
 *       (new state) behind a bright leading rim (`precise-mechanism` + `memphis-diorama`).
 *
 * Units: f/at/dur in frames, coordinates/radius/feather/rimWidth/pixelSize/mosaic in px, swirl in radians, tau in seconds.
 * Load order: engine.js, ez.js, moves.js, then this module.
 * Cost per frame at 1920 x 1080: panelsMerge ~1.2 ms; pipPush ~0.6 ms; centerGate ~0.8 ms; bayer ~3.8 ms (WebGL) / ~22 ms (CPU);
 *   colorWave ~3.4 ms (WebGL) / ~18 ms (CPU).
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_cuts.mjs, assets/examples/tools/test_r6_b2_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/cuts.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV || typeof MV.arrive !== 'function') {
    throw err('engine.js, ez.js and moves.js are required; load them before cuts.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('cuts')) {
    throw err('module "cuts" is already registered; load lib/motion/cuts.js only once');
  }
  const prevFx = T3.fx || {};
  for (const k of ['colorWaveAt', 'colorWave', 'colorWaveColor']) {
    if (k in prevFx) throw err(`T3.fx.${k} already exists; remove conflicting definition before loading cuts.js`);
  }
  const prevTrans = T3.trans || {};
  for (const k of ['panelsMergeAt', 'panelsMerge', 'pipPushAt', 'pipPush', 'bayerAt', 'bayer', 'centerGateAt', 'centerGate']) {
    if (k in prevTrans) throw err(`T3.trans.${k} already exists; remove conflicting definition before loading cuts.js`);
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const eio = (t) => { const u = clamp(t, 0, 1); return u < 0.5 ? 4 * u * u * u : 1 - Math.pow(-2 * u + 2, 3) * 0.5; };
  const eo = (t) => { const u = clamp(t, 0, 1); return 1 - Math.pow(1 - u, 3); };
  const ei = (t) => { const u = clamp(t, 0, 1); return u * u * u; };
  const smoothstep = (e0, e1, x) => {
    if (e1 <= e0) return x >= e1 ? 1 : 0;
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const TAU = Math.PI * 2;
  const rs = () => (window.T3 && T3.RS) || 1;
  const setBase = (c) => (window.T3 && T3.baseTransform ? T3.baseTransform(c) : c.setTransform(rs(), 0, 0, rs(), 0, 0));

  // Exact 4x4 & 8x8 Bayer threshold matrices from styles/pixel-rpg/demo/px.js
  const B4 = new Float32Array([
    0, 8, 2, 10,
    12, 4, 14, 6,
    3, 11, 1, 9,
    15, 7, 13, 5,
  ].map((v) => (v + 0.5) / 16));

  const B8 = new Float32Array([
    0, 32, 8, 40, 2, 34, 10, 42,
    48, 16, 56, 24, 50, 18, 58, 26,
    12, 44, 4, 36, 14, 46, 6, 38,
    60, 28, 52, 20, 62, 30, 54, 22,
    3, 35, 11, 43, 1, 33, 9, 41,
    51, 19, 59, 27, 49, 17, 57, 25,
    15, 47, 7, 39, 13, 45, 5, 37,
    63, 31, 55, 23, 61, 29, 53, 21,
  ].map((v) => (v + 0.5) / 64));

  function resolveFps(fpsOpt) {
    const v = fpsOpt != null ? +fpsOpt : (typeof T3.FPS === 'number' && T3.FPS > 0 ? T3.FPS : 24);
    if (!Number.isFinite(v) || v <= 0) throw err('fps must be a positive number');
    return v;
  }

  function parseHexRgb(hex, api) {
    if (Array.isArray(hex) && hex.length >= 3) return [+hex[0], +hex[1], +hex[2]];
    const s = String(hex || '').trim();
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
    throw err(`${api}: colour must be #rgb, #rrggbb, or [r,g,b] (got ${JSON.stringify(hex)})`);
  }

  function rgbToHex(r, g, b) {
    const h = (v) => Math.round(clamp(v, 0, 255)).toString(16).padStart(2, '0');
    return '#' + h(r) + h(g) + h(b);
  }

  function easeOf(name, fallback, api) {
    if (typeof name === 'function') return name;
    try { return EZ.get(name == null ? fallback : name); }
    catch (e) { throw err(`${api}: unknown ease (${e.message})`); }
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

  const scratchSlots = [null, null, null];
  function getScratch(slot, w, h, refCtx) {
    if (!scratchSlots[slot]) scratchSlots[slot] = makeCanvas(w, h, refCtx);
    const c = scratchSlots[slot];
    if (c && (c.width !== w || c.height !== h)) { c.width = w; c.height = h; }
    return c;
  }

  function materializeSource(srcOrFn, slot, pw, ph, refCtx, sw, sh, R) {
    if (!srcOrFn) return null;
    if (typeof srcOrFn !== 'function') return srcOrFn;
    const c = getScratch(slot, pw, ph, refCtx);
    if (!c) return null;
    const x = c.getContext('2d');
    const rScale = R == null ? 1 : R;
    const drawW = sw == null ? pw : sw;
    const drawH = sh == null ? ph : sh;
    x.save();
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalAlpha = 1;
    x.globalCompositeOperation = 'source-over';
    x.clearRect(0, 0, pw, ph);
    if (rScale !== 1) setBase(x);
    srcOrFn(x, drawW, drawH);
    x.restore();
    return c;
  }

  function drawSrcRect(ctx, srcOrFn, x, y, w, h) {
    if (!srcOrFn) return;
    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    if (typeof srcOrFn === 'function') {
      ctx.translate(x, y);
      srcOrFn(ctx, w, h);
    } else {
      ctx.drawImage(srcOrFn, x, y, w, h);
    }
    ctx.restore();
  }

  // ---- Shared lazy offscreen 2D WebGL helper with optional second texture unit `texB` ----
  function getSharedGl2d(force2D) {
    if (force2D) return null;
    if (registry && registry.force2D) return null;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    let st = registry && registry._gl2d;
    if (st) {
      if (st.failed) return null;
      if (st.gl && !st.gl.isContextLost()) {
        if (!st.texB) {
          const gl = st.gl;
          const tB = gl.createTexture();
          gl.activeTexture(gl.TEXTURE1);
          gl.bindTexture(gl.TEXTURE_2D, tB);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.activeTexture(gl.TEXTURE0);
          st.texB = tB;
        }
        return st;
      }
    }
    st = { canvas: null, gl: null, vbo: null, tex: null, texB: null, programs: Object.create(null), failed: false };
    try {
      const cv = document.createElement('canvas');
      cv.width = 16; cv.height = 16;
      const gl = cv.getContext('webgl', {
        alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true,
      });
      if (!gl) { st.failed = true; return null; }
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      const mkTex = (unit) => {
        const t = gl.createTexture();
        gl.activeTexture(gl.TEXTURE0 + unit);
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        return t;
      };
      st.tex = mkTex(0);
      st.texB = mkTex(1);
      gl.activeTexture(gl.TEXTURE0);
      st.canvas = cv; st.gl = gl; st.vbo = vbo;
      st.getProgram = function (key, fragSrc) {
        if (st.programs[key]) return st.programs[key];
        const vsSrc = 'attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); gl_Position = vec4(aPos, 0.0, 1.0); }';
        const mk = (type, src) => {
          const s = gl.createShader(type);
          gl.shaderSource(s, src);
          gl.compileShader(s);
          if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { gl.deleteShader(s); return null; }
          return s;
        };
        const vs = mk(gl.VERTEX_SHADER, vsSrc);
        const fs = mk(gl.FRAGMENT_SHADER, fragSrc);
        if (!vs || !fs) return null;
        const prog = gl.createProgram();
        gl.attachShader(prog, vs); gl.attachShader(prog, fs); gl.linkProgram(prog);
        gl.deleteShader(vs); gl.deleteShader(fs);
        if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) { gl.deleteProgram(prog); return null; }
        const entry = { prog, aPos: gl.getAttribLocation(prog, 'aPos'), uniforms: Object.create(null) };
        st.programs[key] = entry;
        return entry;
      };
      st.uLoc = function (entry, name) {
        if (!(name in entry.uniforms)) entry.uniforms[name] = gl.getUniformLocation(entry.prog, name);
        return entry.uniforms[name];
      };
      if (registry) registry._gl2d = st;
      return st;
    } catch (_) {
      st.failed = true;
      return null;
    }
  }

  // ---- 1. trans.panels-merge (`countdown/demo/index.html` L538-617) ----
  function panelsMergeAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('panelsMergeAt: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const at = opts.at == null ? 0 : +opts.at;
    const dur = opts.dur == null ? Math.max(4, Math.round(0.42 * fps)) : +opts.dur;
    const tau = opts.tau == null ? 0.11 : +opts.tau;
    const flashPeak = clamp(opts.flashPeak == null ? 0.70 : +opts.flashPeak, 0, 1);
    if (!Number.isFinite(at) || !Number.isFinite(dur) || dur <= 0 || !(tau > 0)) {
      throw err('panelsMergeAt: require finite at, dur > 0, and tau > 0');
    }
    const uRaw = (f - at) / dur;
    const u = clamp(uRaw, 0, 1);
    const active = uRaw > 0 && uRaw < 1;
    const done = uRaw >= 1;
    const mergeK = eio(u);
    const toAlpha = eio(clamp(u / 0.80, 0, 1));
    // Borders disappear in the first half (`countdown`: `!(L.merge && mergeK > .45)`)
    const borderAlpha = active ? 1 - clamp(u / 0.48, 0, 1) : (done ? 0 : 1);
    let flashAlpha = 0;
    if (active && flashPeak > 0) {
      const dtSec = Math.max(0, (f - at) / fps);
      flashAlpha = flashPeak * Math.exp(-dtSec / tau) * (1 - smoothstep(0.90, 1.0, u));
    }
    return { active, done, u, mergeK, toAlpha, borderAlpha, flashAlpha, dur };
  }

  function inferTargetRect(rect, idx, total, w, h, colsOpt, rowsOpt) {
    if (colsOpt && rowsOpt) {
      const cols = Math.max(1, Math.round(+colsOpt));
      const rows = Math.max(1, Math.round(+rowsOpt));
      const cw = w / cols, ch = h / rows;
      const cx = rect[0] + rect[2] * 0.5, cy = rect[1] + rect[3] * 0.5;
      const col = clamp(Math.floor((cx / w) * cols), 0, cols - 1);
      const row = clamp(Math.floor((cy / h) * rows), 0, rows - 1);
      const spanX = clamp(Math.round(rect[2] / cw), 1, cols - col);
      const spanY = clamp(Math.round(rect[3] / ch), 1, rows - row);
      return [col * cw, row * ch, cw * spanX, ch * spanY];
    }
    // Proportional expansion from bounding box of panels onto [0, 0, w, h]
    return null;
  }

  function panelsMerge(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('panelsMerge: ctx must be a 2D canvas context');
    if (!opts.to) throw err('panelsMerge: `to` full-screen target is required');
    const panels = Array.isArray(opts.panels) ? opts.panels : [];
    if (!panels.length) throw err('panelsMerge: `panels` must be a non-empty array');
    const R = rs();
    const st = panelsMergeAt(f, opts);
    const x = opts.x == null ? 0 : Math.round(+opts.x);
    const y = opts.y == null ? 0 : Math.round(+opts.y);
    const w = opts.w == null ? Math.round(ctx.canvas.width / R) - x : Math.round(+opts.w);
    const h = opts.h == null ? Math.round(ctx.canvas.height / R) - y : Math.round(+opts.h);

    if (st.done) {
      drawSrcRect(ctx, opts.to, x, y, w, h);
      return st;
    }

    const pw = R === 1 ? w : Math.max(1, Math.round(w * R));
    const ph = R === 1 ? h : Math.max(1, Math.round(h * R));
    const toCv = materializeSource(opts.to, 0, pw, ph, ctx, w, h, R);

    // Compute bounding envelope of input panels for clean gapless auto-target mapping
    let bx0 = Infinity, by0 = Infinity, bx1 = -Infinity, by1 = -Infinity;
    for (const p of panels) {
      const r = p.rect;
      if (!Array.isArray(r) || r.length < 4) throw err('panelsMerge: every panel needs rect: [x, y, w, h]');
      if (r[0] < bx0) bx0 = r[0];
      if (r[1] < by0) by0 = r[1];
      if (r[0] + r[2] > bx1) bx1 = r[0] + r[2];
      if (r[1] + r[3] > by1) by1 = r[1] + r[3];
    }
    const bw = Math.max(1, bx1 - bx0), bh = Math.max(1, by1 - by0);

    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.fillStyle = opts.bg || '#06080a';
    ctx.fillRect(x, y, w, h);

    for (let i = 0; i < panels.length; i++) {
      const p = panels[i];
      const a = p.rect;
      let b = p.targetRect || inferTargetRect(a, i, panels.length, w, h, opts.cols, opts.rows);
      if (!b) {
        const tx0 = ((a[0] - bx0) / bw) * w;
        const ty0 = ((a[1] - by0) / bh) * h;
        const tx1 = ((a[0] + a[2] - bx0) / bw) * w;
        const ty1 = ((a[1] + a[3] - by0) / bh) * h;
        b = [tx0, ty0, tx1 - tx0, ty1 - ty0];
      }
      const rx = x + lerp(a[0], b[0], st.mergeK);
      const ry = y + lerp(a[1], b[1], st.mergeK);
      const rw = lerp(a[2], b[2], st.mergeK);
      const rh = lerp(a[3], b[3], st.mergeK);
      if (rw < 0.5 || rh < 0.5) continue;

      ctx.save();
      ctx.beginPath(); ctx.rect(rx, ry, rw, rh); ctx.clip();
      const srcOrFn = p.draw || p.src;
      if (typeof srcOrFn === 'function') srcOrFn(ctx, [rx, ry, rw, rh], st.u);
      else if (srcOrFn) ctx.drawImage(srcOrFn, rx, ry, rw, rh);

      if (toCv && st.toAlpha > 0) {
        const tw = toCv.naturalWidth || toCv.width || 0;
        const th = toCv.naturalHeight || toCv.height || 0;
        const swSrc = R === 1 ? w : (tw > 0 ? Math.min(pw, tw) : pw);
        const shSrc = R === 1 ? h : (th > 0 ? Math.min(ph, th) : ph);
        ctx.globalAlpha *= st.toAlpha;
        ctx.drawImage(toCv, 0, 0, swSrc, shSrc, x, y, w, h);
      }
      ctx.restore();

      if (st.borderAlpha > 0.005) {
        ctx.save();
        ctx.globalAlpha *= st.borderAlpha;
        ctx.strokeStyle = p.borderColor || opts.borderColor || 'rgba(222,232,238,0.32)';
        ctx.lineWidth = opts.borderWidth == null ? 1.5 : +opts.borderWidth;
        ctx.strokeRect(rx + 0.5, ry + 0.5, Math.max(0, rw - 1), Math.max(0, rh - 1));
        ctx.restore();
      }
    }

    if (st.flashAlpha > 0.002) {
      const fc = parseHexRgb(opts.flashColor || '#fff8ec', 'panelsMerge');
      ctx.fillStyle = `rgba(${fc[0]},${fc[1]},${fc[2]},${st.flashAlpha.toFixed(4)})`;
      ctx.fillRect(x, y, w, h);
    }
    ctx.restore();
    return st;
  }

  // ---- 2. trans.pip-push (`microgame/demo/film.js` + `stage.js` + `hud.js`) ----
  function pipPushAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('pipPushAt: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const mode = opts.mode || 'in';
    if (mode !== 'in' && mode !== 'out') throw err(`pipPushAt: mode must be 'in' or 'out' (got ${JSON.stringify(mode)})`);
    const at = opts.at == null ? 0 : +opts.at;
    const dur = opts.dur == null
      ? Math.max(3, Math.round((mode === 'in' ? 0.25 : 0.33) * fps))
      : +opts.dur;
    if (!Number.isFinite(at) || !Number.isFinite(dur) || dur <= 0) {
      throw err('pipPushAt: require finite at and dur > 0');
    }
    const vw = opts.vw == null ? 1920 : +opts.vw;
    const vh = opts.vh == null ? 1080 : +opts.vh;
    const pip = Object.assign({ cx: vw * 0.5, cy: vh * 0.463, w: vw * 0.4, h: vh * 0.4 }, opts.pip || {});
    const maxZ = vw / Math.max(1, pip.w);

    const pRaw = (f - at) / dur;
    const p = clamp(pRaw, 0, 1);
    const u = mode === 'in' ? ei(p) : 1 - eo(p);
    const zoom = lerp(1, maxZ, u);
    const py = lerp(pip.cy, vh * 0.5, u);
    const tx = pip.cx - pip.cx * zoom;
    const ty = py - pip.cy * zoom;

    // Result stamp on pull-out (`lt > tin * 0.6`, 2.2 -> 0.95 -> 1.0)
    let stampActive = false, stampScale = 1;
    if (mode === 'out' && opts.stamp !== false) {
      const stampStart = at + dur * 0.6;
      const stampHold = opts.stampHold == null ? Math.round(0.6 * fps) : +opts.stampHold;
      if (f >= stampStart && f <= stampStart + stampHold) {
        stampActive = true;
        const ltSec = (f - stampStart) / fps;
        stampScale = ltSec < 0.10
          ? lerp(2.2, 0.95, eo(ltSec / 0.10))
          : ltSec < 0.18 ? lerp(0.95, 1.0, (ltSec - 0.10) / 0.08) : 1.0;
      }
    }
    return {
      active: pRaw > 0 && pRaw < 1,
      done: pRaw >= 1,
      mode,
      p,
      u,
      zoom,
      tx,
      ty,
      pip,
      stampActive,
      stampScale,
      dur,
    };
  }

  function pipPush(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('pipPush: ctx must be a 2D canvas context');
    const R = rs();
    const x = opts.x == null ? 0 : Math.round(+opts.x);
    const y = opts.y == null ? 0 : Math.round(+opts.y);
    const w = opts.w == null ? Math.round(ctx.canvas.width / R) - x : Math.round(+opts.w);
    const h = opts.h == null ? Math.round(ctx.canvas.height / R) - y : Math.round(+opts.h);
    const st = pipPushAt(f, Object.assign({ vw: w, vh: h }, opts));
    const pip = st.pip;

    if (st.u >= 0.9999 && opts.screen) {
      drawSrcRect(ctx, opts.screen, x, y, w, h);
      return st;
    }

    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.translate(x + st.tx, y + st.ty);
    ctx.scale(st.zoom, st.zoom);

    if (opts.stage) {
      if (typeof opts.stage === 'function') opts.stage(ctx, w, h, st);
      else ctx.drawImage(opts.stage, 0, 0, w, h);
    } else {
      ctx.fillStyle = '#14082c';
      ctx.fillRect(0, 0, w, h);
    }

    if (opts.screen) {
      const sx = pip.cx - pip.w * 0.5, sy = pip.cy - pip.h * 0.5;
      ctx.save();
      ctx.beginPath(); ctx.rect(sx, sy, pip.w, pip.h); ctx.clip();
      if (typeof opts.screen === 'function') {
        ctx.translate(sx, sy);
        ctx.scale(pip.w / w, pip.h / h);
        opts.screen(ctx, w, h);
      } else {
        ctx.drawImage(opts.screen, sx, sy, pip.w, pip.h);
      }
      ctx.restore();
    }

    if (st.stampActive) {
      const ok = opts.stampOk !== false;
      const col = opts.stampColor || (ok ? '#2bb673' : '#e03b44');
      const label = opts.stampText || (ok ? 'OK!' : 'MISS');
      const r = Math.min(pip.w, pip.h) * 0.22;
      const scx = pip.cx + pip.w * 0.36, scy = pip.cy + pip.h * 0.32;
      ctx.save();
      ctx.translate(scx, scy);
      ctx.scale(st.stampScale, st.stampScale);
      ctx.rotate(ok ? -0.12 : 0.10);
      ctx.fillStyle = col;
      ctx.strokeStyle = '#121018';
      ctx.lineWidth = Math.max(3, r * 0.11);
      ctx.beginPath(); ctx.arc(0, 0, r, 0, TAU); ctx.fill(); ctx.stroke();
      ctx.strokeStyle = 'rgba(255,255,255,0.75)';
      ctx.lineWidth = Math.max(2, r * 0.05);
      ctx.beginPath(); ctx.arc(0, 0, r * 0.80, 0, TAU); ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = `900 ${Math.round(r * 0.72)}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, 0, r * 0.04);
      ctx.restore();
    }

    ctx.restore();
    return st;
  }

  // ---- 3. trans.bayer (`pixel-rpg/demo/px.js` + `main.js`) ----
  const BAYER_FRAG = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uTex;',
    'uniform sampler2D uTexB;',
    'uniform vec2 uRes;',
    'uniform float uMode;',       // 0 = to-white, 1 = direct
    'uniform float uWhich;',      // 0 = from, 1 = to
    'uniform float uThreshold;',  // 0..1 dither progress
    'uniform float uPixelSize;',
    'uniform float uMatSize;',    // 4 or 8
    'uniform float uSwirl;',      // twist radians
    'uniform float uPull;',
    'uniform float uBlock;',
    'uniform vec3 uColor;',
    'float bayer4(vec2 p) {',
    '  vec2 c = mod(floor(p), 4.0);',
    '  int idx = int(c.y * 4.0 + c.x + 0.5);',
    '  float v = 0.0;',
    '  if (idx == 0) v = 0.0; else if (idx == 1) v = 8.0; else if (idx == 2) v = 2.0; else if (idx == 3) v = 10.0;',
    '  else if (idx == 4) v = 12.0; else if (idx == 5) v = 4.0; else if (idx == 6) v = 14.0; else if (idx == 7) v = 6.0;',
    '  else if (idx == 8) v = 3.0; else if (idx == 9) v = 11.0; else if (idx == 10) v = 1.0; else if (idx == 11) v = 9.0;',
    '  else if (idx == 12) v = 15.0; else if (idx == 13) v = 7.0; else if (idx == 14) v = 13.0; else v = 5.0;',
    '  return (v + 0.5) / 16.0;',
    '}',
    'float bayer8(vec2 p) {',
    '  vec2 c = mod(floor(p), 8.0);',
    '  vec2 lo = mod(c, 4.0);',
    '  vec2 hi = floor(c / 4.0);',
    '  float b4 = floor(bayer4(lo) * 16.0 - 0.5);',
    '  float q = 0.0;',
    '  if (hi.x > 0.5 && hi.y > 0.5) q = 1.0;',
    '  else if (hi.x > 0.5) q = 2.0;',
    '  else if (hi.y > 0.5) q = 3.0;',
    '  return (4.0 * b4 + q + 0.5) / 64.0;',
    '}',
    'vec2 sampleWarp(vec2 frag) {',
    '  vec2 c = uRes * 0.5;',
    '  vec2 p = frag;',
    '  if (uBlock > 1.001) {',
    '    vec2 ox = mod(c, uBlock);',
    '    p = floor((p - ox) / uBlock) * uBlock + ox + 0.5 * uBlock;',
    '  }',
    '  if (abs(uSwirl) > 1e-4 || abs(uPull) > 1e-4) {',
    '    vec2 d = p - c;',
    '    float r = length(d);',
    '    float halfD = length(c);',
    '    float a = atan(d.y, d.x) + uSwirl * max(0.0, 1.2 - r / max(halfD * 0.65, 1.0));',
    '    float nr = r * max(0.05, 1.0 - uPull);',
    '    p = c + vec2(cos(a), sin(a)) * nr;',
    '  }',
    '  return clamp(p / uRes, vec2(0.0), vec2(1.0));',
    '}',
    'void main() {',
    '  vec2 frag = vUv * uRes;',
    '  vec2 cell = floor(frag / max(1.0, uPixelSize));',
    '  float thr = uMatSize > 6.0 ? bayer8(cell) : bayer4(cell);',
    '  vec2 uv = sampleWarp(frag);',
    '  if (uMode > 0.5) {',
    '    vec3 a = texture2D(uTex, uv).rgb;',
    '    vec3 b = texture2D(uTexB, uv).rgb;',
    '    gl_FragColor = vec4(thr < uThreshold ? b : a, 1.0);',
    '    return;',
    '  }',
    '  vec3 base = uWhich < 0.5 ? texture2D(uTex, uv).rgb : texture2D(uTexB, uv).rgb;',
    '  vec3 col = thr < uThreshold ? uColor : base;',
    '  gl_FragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  function bayerAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('bayerAt: f must be a finite frame number');
    const at = opts.at == null ? 0 : +opts.at;
    const dur = opts.dur == null ? 18 : +opts.dur;
    if (!Number.isFinite(at) || !Number.isFinite(dur) || dur <= 0) {
      throw err('bayerAt: require finite at and dur > 0');
    }
    const cutAt = clamp(opts.cutAt == null ? 0.5 : +opts.cutAt, 0.15, 0.85);
    const swirlMax = opts.swirl == null ? 0 : +opts.swirl;
    const pullMax = opts.pull == null ? 0.32 : +opts.pull;
    const mosaicMax = opts.mosaic == null ? 0 : Math.max(0, +opts.mosaic);

    const uRaw = (f - at) / dur;
    const u = clamp(uRaw, 0, 1);
    const active = uRaw > 0 && uRaw < 1;
    const done = uRaw >= 1;
    if (!active) {
      return {
        active: false, done, u, which: done ? 'to' : 'from',
        whiteLevel: 0, swirlRad: 0, pullAmt: 0, blockPx: 1,
      };
    }
    const mode = opts.mode || 'to-white';
    if (mode === 'direct') {
      const env = Math.sin(u * Math.PI);
      return {
        active: true, done: false, u, which: u < cutAt ? 'from' : 'to',
        whiteLevel: u,
        swirlRad: swirlMax * env,
        pullAmt: swirlMax !== 0 ? pullMax * env * 0.5 : 0,
        blockPx: mosaicMax > 1 ? 1 + Math.round(mosaicMax * env) : 1,
      };
    }
    if (u < cutAt) {
      const p = u / cutAt;
      const s = Math.pow(p, 1.5);
      // Ramp ordered Bayer threshold to full 1.0 right before cutAt (`pixel-rpg` L198-200)
      const whiteLevel = clamp((p - 0.12) / 0.88, 0, 1);
      return {
        active: true, done: false, u, which: 'from',
        whiteLevel,
        swirlRad: swirlMax * s,
        pullAmt: swirlMax !== 0 ? pullMax * s : 0,
        blockPx: mosaicMax > 1 ? 1 + Math.round(mosaicMax * s) : 1,
      };
    }
    const p = (u - cutAt) / (1 - cutAt);
    const s = Math.pow(1 - p, 1.5);
    const whiteLevel = clamp(1 - p / 0.88, 0, 1);
    return {
      active: true, done: false, u, which: 'to',
      whiteLevel,
      swirlRad: -swirlMax * s,
      pullAmt: swirlMax !== 0 ? pullMax * s : 0,
      blockPx: mosaicMax > 1 ? 1 + Math.round(mosaicMax * s) : 1,
    };
  }

  function bayer(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('bayer: ctx must be a 2D canvas context');
    if (!opts.from || !opts.to) throw err('bayer: both `from` and `to` sources are required');
    const R = rs();
    const st = bayerAt(f, opts);
    const sx0 = opts.x == null ? 0 : Math.round(+opts.x);
    const sy0 = opts.y == null ? 0 : Math.round(+opts.y);
    const sw = opts.w == null ? Math.round(ctx.canvas.width / R) - sx0 : Math.round(+opts.w);
    const sh = opts.h == null ? Math.round(ctx.canvas.height / R) - sy0 : Math.round(+opts.h);

    if (!st.active) {
      drawSrcRect(ctx, st.done ? opts.to : opts.from, sx0, sy0, sw, sh);
      return st;
    }

    const x = Math.round(sx0 * R);
    const y = Math.round(sy0 * R);
    const w = opts.w == null ? Math.max(1, ctx.canvas.width - x) : Math.max(1, Math.round(sw * R));
    const h = opts.h == null ? Math.max(1, ctx.canvas.height - y) : Math.max(1, Math.round(sh * R));

    const matSize = (opts.matrix == null ? 8 : +opts.matrix) === 4 ? 4 : 8;
    const pixelSize = Math.max(1, Math.round(opts.pixelSize == null ? 6 : +opts.pixelSize));
    const pixelSizePx = pixelSize * R;
    const blockPxScaled = st.blockPx > 1 ? st.blockPx * R : 1;
    const colRgb = parseHexRgb(opts.color || '#ffffff', 'bayer');
    const isDirect = (opts.mode || 'to-white') === 'direct';

    const cvA = materializeSource(opts.from, 0, w, h, ctx, sw, sh, R);
    const cvB = materializeSource(opts.to, 1, w, h, ctx, sw, sh, R);
    const glState = getSharedGl2d(!!opts.force2D);

    if (glState && cvA && cvB) {
      const { gl } = glState;
      const prog = glState.getProgram('bayer', BAYER_FRAG);
      if (prog) {
        if (glState.canvas.width !== w || glState.canvas.height !== h) {
          glState.canvas.width = w; glState.canvas.height = h;
        }
        gl.viewport(0, 0, w, h);
        gl.useProgram(prog.prog);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, glState.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cvA);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, glState.texB);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cvB);
        gl.activeTexture(gl.TEXTURE0);

        gl.uniform1i(glState.uLoc(prog, 'uTex'), 0);
        gl.uniform1i(glState.uLoc(prog, 'uTexB'), 1);
        gl.uniform2f(glState.uLoc(prog, 'uRes'), w, h);
        gl.uniform1f(glState.uLoc(prog, 'uMode'), isDirect ? 1 : 0);
        gl.uniform1f(glState.uLoc(prog, 'uWhich'), st.which === 'to' ? 1 : 0);
        gl.uniform1f(glState.uLoc(prog, 'uThreshold'), st.whiteLevel);
        gl.uniform1f(glState.uLoc(prog, 'uPixelSize'), pixelSizePx);
        gl.uniform1f(glState.uLoc(prog, 'uMatSize'), matSize);
        gl.uniform1f(glState.uLoc(prog, 'uSwirl'), st.swirlRad);
        gl.uniform1f(glState.uLoc(prog, 'uPull'), st.pullAmt);
        gl.uniform1f(glState.uLoc(prog, 'uBlock'), blockPxScaled);
        gl.uniform3f(glState.uLoc(prog, 'uColor'), colRgb[0] / 255, colRgb[1] / 255, colRgb[2] / 255);

        gl.bindBuffer(gl.ARRAY_BUFFER, glState.vbo);
        gl.enableVertexAttribArray(prog.aPos);
        gl.vertexAttribPointer(prog.aPos, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (!gl.isContextLost()) {
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.drawImage(glState.canvas, x, y, w, h);
          ctx.restore();
          return st;
        }
      }
    }

    // 2D CPU fallback
    const getBytes = (cv, slot) => {
      const sc = getScratch(slot, w, h, ctx);
      const sx = sc.getContext('2d');
      sx.setTransform(1, 0, 0, 1, 0, 0);
      sx.clearRect(0, 0, w, h);
      sx.drawImage(cv, 0, 0, w, h);
      return sx.getImageData(0, 0, w, h).data;
    };
    const dA = cvA ? getBytes(cvA, 0) : null;
    const dB = cvB ? getBytes(cvB, 1) : null;
    const outImg = ctx.createImageData(w, h);
    const od = outImg.data;
    const cx = w * 0.5, cy = h * 0.5;
    const halfD = Math.hypot(cx, cy) * 0.65 || 1;
    const blk = blockPxScaled;
    const ox = cx % blk, oy = cy % blk;
    const tbl = matSize === 4 ? B4 : B8;
    const mask = matSize - 1;

    for (let py = 0; py < h; py++) {
      const cellY = Math.floor(py / pixelSizePx) & mask;
      for (let px = 0; px < w; px++) {
        const cellX = Math.floor(px / pixelSizePx) & mask;
        const thr = tbl[cellY * matSize + cellX];
        const oi = (py * w + px) * 4;
        if (!isDirect && thr < st.whiteLevel) {
          od[oi] = colRgb[0]; od[oi + 1] = colRgb[1]; od[oi + 2] = colRgb[2]; od[oi + 3] = 255;
          continue;
        }
        let sx = px + 0.5, sy = py + 0.5;
        if (blk > 1) {
          sx = Math.floor((sx - ox) / blk) * blk + ox + 0.5 * blk;
          sy = Math.floor((sy - oy) / blk) * blk + oy + 0.5 * blk;
        }
        if (Math.abs(st.swirlRad) > 1e-4 || Math.abs(st.pullAmt) > 1e-4) {
          const dx = sx - cx, dy = sy - cy;
          const r = Math.hypot(dx, dy);
          const a = Math.atan2(dy, dx) + st.swirlRad * Math.max(0, 1.2 - r / halfD);
          const nr = r * Math.max(0.05, 1 - st.pullAmt);
          sx = cx + Math.cos(a) * nr;
          sy = cy + Math.sin(a) * nr;
        }
        const ix = clamp(sx | 0, 0, w - 1), iy = clamp(sy | 0, 0, h - 1);
        const si = (iy * w + ix) * 4;
        const src = isDirect ? (thr < st.whiteLevel ? dB : dA) : (st.which === 'to' ? dB : dA);
        if (src) {
          od[oi] = src[si]; od[oi + 1] = src[si + 1]; od[oi + 2] = src[si + 2]; od[oi + 3] = 255;
        }
      }
    }
    ctx.putImageData(outImg, x, y);
    return st;
  }

  // ---- 4. trans.center-gate (`art-deco/demo/film.js` `splitOpen`) ----
  function centerGateAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('centerGateAt: f must be a finite frame number');
    const at = opts.at == null ? 0 : +opts.at;
    const dur = opts.dur == null ? 16 : +opts.dur;
    if (!Number.isFinite(at) || !Number.isFinite(dur) || dur <= 0) {
      throw err('centerGateAt: require finite at and dur > 0');
    }
    const close = !!opts.close;
    const uRaw = (f - at) / dur;
    const u = clamp(uRaw, 0, 1);
    const active = uRaw > 0 && uRaw < 1;
    const done = uRaw >= 1;
    const e = close ? 1 - eio(u) : eio(clamp((u - 0.10) / 0.90, 0, 1));
    const seamGlow = active ? (close ? clamp((u - 0.65) / 0.35, 0, 1) : 1 - clamp(u / 0.36, 0, 1)) : 0;
    return { active, done, u, openFrac: e, seamGlow, close };
  }

  function centerGate(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('centerGate: ctx must be a 2D canvas context');
    if (!opts.from || !opts.to) throw err('centerGate: both `from` and `to` sources are required');
    const R = rs();
    const st = centerGateAt(f, opts);
    const x = opts.x == null ? 0 : Math.round(+opts.x);
    const y = opts.y == null ? 0 : Math.round(+opts.y);
    const w = opts.w == null ? Math.round(ctx.canvas.width / R) - x : Math.round(+opts.w);
    const h = opts.h == null ? Math.round(ctx.canvas.height / R) - y : Math.round(+opts.h);

    if (!st.active) {
      drawSrcRect(ctx, st.done ? opts.to : opts.from, x, y, w, h);
      return st;
    }

    const underSrc = st.close ? opts.from : opts.to;
    const pw = R === 1 ? w : Math.max(1, Math.round(w * R));
    const ph = R === 1 ? h : Math.max(1, Math.round(h * R));
    const leafSrc = materializeSource(st.close ? opts.to : opts.from, 0, pw, ph, ctx, w, h, R);
    drawSrcRect(ctx, underSrc, x, y, w, h);

    const hw = w * 0.5;
    const tw = (leafSrc && (leafSrc.naturalWidth || leafSrc.width)) || 0;
    const th = (leafSrc && (leafSrc.naturalHeight || leafSrc.height)) || 0;
    const srcW = R === 1 ? w : (tw > 0 ? Math.min(pw, tw) : pw);
    const srcH = R === 1 ? h : (th > 0 ? Math.min(ph, th) : ph);
    const shw = srcW * 0.5;
    const leafW = hw * (1 - st.openFrac);
    const shadeMax = clamp(opts.shade == null ? 0.55 : +opts.shade, 0, 1);
    const trimCol = opts.trimColor || '#f3cf7a';
    const trimW = opts.trimWidth == null ? 3 : +opts.trimWidth;

    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();

    if (leafSrc && leafW >= 0.75) {
      // Left leaf hinged at outer left edge `x`
      ctx.save();
      ctx.beginPath(); ctx.rect(x, y, leafW, h); ctx.clip();
      ctx.translate(x, y);
      ctx.scale(1 - st.openFrac, 1);
      ctx.drawImage(leafSrc, 0, 0, shw, srcH, 0, 0, hw, h);
      ctx.restore();

      // Right leaf hinged at outer right edge `x + w`
      ctx.save();
      ctx.beginPath(); ctx.rect(x + w - leafW, y, leafW, h); ctx.clip();
      ctx.translate(x + w, y);
      ctx.scale(1 - st.openFrac, 1);
      ctx.drawImage(leafSrc, shw, 0, shw, srcH, -hw, 0, hw, h);
      ctx.restore();

      // Progressive foreshortening shade + metallic Art-Deco trim on inner door edges
      for (const side of [-1, 1]) {
        const edgeX = side < 0 ? x + leafW : x + w - leafW;
        const hingeX = side < 0 ? x : x + w;
        if (typeof ctx.createLinearGradient === 'function') {
          const gr = ctx.createLinearGradient(hingeX, y, edgeX, y);
          gr.addColorStop(0, 'rgba(0,0,0,0)');
          gr.addColorStop(1, `rgba(0,0,0,${(shadeMax * st.openFrac).toFixed(4)})`);
          ctx.fillStyle = gr;
          ctx.fillRect(side < 0 ? x : edgeX, y, leafW, h);
        }
        if (trimW > 0) {
          ctx.strokeStyle = trimCol;
          ctx.lineWidth = trimW;
          ctx.beginPath();
          ctx.moveTo(edgeX, y);
          ctx.lineTo(edgeX, y + h);
          ctx.stroke();
        }
      }
    }

    if (st.seamGlow > 0.005) {
      const mx = x + hw, my = y + h * 0.5;
      const gc = parseHexRgb(opts.glowColor || '#ffd8a0', 'centerGate');
      if (typeof ctx.createRadialGradient === 'function') {
        const rg = ctx.createRadialGradient(mx, my, 4, mx, my, Math.max(w, h) * 0.36);
        rg.addColorStop(0, `rgba(${gc[0]},${gc[1]},${gc[2]},${(0.46 * st.seamGlow).toFixed(4)})`);
        rg.addColorStop(1, `rgba(${gc[0]},${gc[1]},${gc[2]},0)`);
        ctx.fillStyle = rg;
        ctx.fillRect(x, y, w, h);
      }
      ctx.strokeStyle = `rgba(${gc[0]},${gc[1]},${gc[2]},${st.seamGlow.toFixed(4)})`;
      ctx.lineWidth = Math.max(2, trimW + 1);
      ctx.beginPath();
      ctx.moveTo(mx, y);
      ctx.lineTo(mx, y + h);
      ctx.stroke();
    }

    ctx.restore();
    return st;
  }

  // ---- 5. fx.color-wave (shared parameter schema with the Three.js 3D colour-wave pass) ----
  const COLORWAVE_FRAG = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uTex;',
    'uniform sampler2D uTexB;',
    'uniform vec2 uRes;',
    'uniform vec2 uOrigin;',
    'uniform float uRadius;',
    'uniform float uFeather;',
    'uniform float uRimWidth;',
    'uniform vec3 uRimColor;',
    'uniform float uRimMix;',
    'void main() {',
    '  vec2 frag = vUv * uRes;',
    '  float dd = distance(frag, uOrigin);',
    '  float k = 1.0 - smoothstep(uRadius - uFeather, uRadius + uFeather, dd);',
    '  float rim = smoothstep(uRadius - uFeather - uRimWidth, uRadius - uFeather * 0.35, dd) * k * uRimMix;',
    '  vec3 colA = texture2D(uTex, vUv).rgb;',
    '  vec3 colB = texture2D(uTexB, vUv).rgb;',
    '  vec3 col = mix(colA, colB, k);',
    '  col = mix(col, min(colB * 0.35 + uRimColor * 0.85, vec3(1.0)), clamp(rim, 0.0, 1.0));',
    '  gl_FragColor = vec4(col, 1.0);',
    '}',
  ].join('\n');

  function colorWaveAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('colorWaveAt: f must be a finite frame number');
    const w = opts.w == null ? 1920 : +opts.w;
    const h = opts.h == null ? 1080 : +opts.h;
    const rawOrigin = Array.isArray(opts.origin) && opts.origin.length >= 2 ? [+opts.origin[0], +opts.origin[1]] : [w * 0.5, h * 0.5];
    const feather = Math.max(0.5, opts.feather == null ? 18 : +opts.feather);
    const rimWidth = Math.max(1, opts.rimWidth == null ? 64 : +opts.rimWidth);
    const rimMix = clamp(opts.rimMix == null ? 0.58 : +opts.rimMix, 0, 1);
    const rimColor = opts.rimColor || '#ffffff';
    const rimRgb = parseHexRgb(rimColor, 'colorWaveAt');

    // Auto maxRadius reaches the farthest screen corner plus feather + rimWidth so progress=1 cleanly completes
    const farCorner = Math.max(
      Math.hypot(rawOrigin[0], rawOrigin[1]),
      Math.hypot(w - rawOrigin[0], rawOrigin[1]),
      Math.hypot(rawOrigin[0], h - rawOrigin[1]),
      Math.hypot(w - rawOrigin[0], h - rawOrigin[1])
    );
    const maxRadius = opts.maxRadius == null ? farCorner + feather + rimWidth + 8 : +opts.maxRadius;

    let radius, progress, active, done;
    if (opts.radius != null) {
      radius = +opts.radius;
      if (!Number.isFinite(radius)) throw err('colorWaveAt: radius must be finite');
      progress = clamp(radius / Math.max(1, maxRadius), 0, 1);
      active = radius > -feather && radius < maxRadius;
      done = radius >= maxRadius;
    } else {
      const at = opts.at == null ? 0 : +opts.at;
      const dur = opts.dur == null ? 36 : +opts.dur;
      if (!Number.isFinite(at) || !Number.isFinite(dur) || dur <= 0) {
        throw err('colorWaveAt: require finite at and dur > 0');
      }
      const easeFn = easeOf(opts.ease, 'power2.out', 'colorWaveAt');
      const uRaw = (f - at) / dur;
      progress = clamp(uRaw, 0, 1);
      active = uRaw > 0 && uRaw < 1;
      done = uRaw >= 1;
      radius = !active ? (done ? maxRadius : -feather * 2) : easeFn(progress) * maxRadius;
    }

    const sample = (px, py) => {
      const dd = Math.hypot(px - rawOrigin[0], py - rawOrigin[1]);
      const k = 1 - smoothstep(radius - feather, radius + feather, dd);
      const rim = smoothstep(radius - feather - rimWidth, radius - feather * 0.35, dd) * k * rimMix;
      return { mix: k, rim: clamp(rim, 0, 1), dist: dd };
    };

    return {
      active,
      done,
      progress,
      radius,
      maxRadius,
      feather,
      rimWidth,
      rimColor,
      rimRgb,
      rimMix,
      origin: rawOrigin,
      sample,
    };
  }

  function colorWaveColor(px, py, colA, colB, waveState) {
    if (!waveState || typeof waveState.sample !== 'function') {
      throw err('colorWaveColor: waveState must come from T3.fx.colorWaveAt');
    }
    const A = parseHexRgb(colA, 'colorWaveColor');
    const B = parseHexRgb(colB, 'colorWaveColor');
    const R = waveState.rimRgb || [255, 255, 255];
    const s = waveState.sample(px, py);
    let r = lerp(A[0], B[0], s.mix);
    let g = lerp(A[1], B[1], s.mix);
    let b = lerp(A[2], B[2], s.mix);
    if (s.rim > 1e-4) {
      r = lerp(r, Math.min(255, B[0] * 0.35 + R[0] * 0.85), s.rim);
      g = lerp(g, Math.min(255, B[1] * 0.35 + R[1] * 0.85), s.rim);
      b = lerp(b, Math.min(255, B[2] * 0.35 + R[2] * 0.85), s.rim);
    }
    return rgbToHex(r, g, b);
  }

  function colorWave(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('colorWave: ctx must be a 2D canvas context');
    if (!opts.from || !opts.to) throw err('colorWave: both `from` and `to` sources are required');
    const RS = rs();
    const sx0 = opts.x == null ? 0 : Math.round(+opts.x);
    const sy0 = opts.y == null ? 0 : Math.round(+opts.y);
    const sw = opts.w == null ? Math.round(ctx.canvas.width / RS) - sx0 : Math.round(+opts.w);
    const sh = opts.h == null ? Math.round(ctx.canvas.height / RS) - sy0 : Math.round(+opts.h);
    const st = colorWaveAt(f, Object.assign({ w: sw, h: sh }, opts));

    if (!st.active) {
      drawSrcRect(ctx, st.done ? opts.to : opts.from, sx0, sy0, sw, sh);
      return st;
    }

    const x = Math.round(sx0 * RS);
    const y = Math.round(sy0 * RS);
    const w = opts.w == null ? Math.max(1, ctx.canvas.width - x) : Math.max(1, Math.round(sw * RS));
    const h = opts.h == null ? Math.max(1, ctx.canvas.height - y) : Math.max(1, Math.round(sh * RS));
    const ox = st.origin[0] * RS, oy = st.origin[1] * RS;
    const radPx = st.radius * RS, fthPx = st.feather * RS, rwPx = st.rimWidth * RS;

    const cvA = materializeSource(opts.from, 0, w, h, ctx, sw, sh, RS);
    const cvB = materializeSource(opts.to, 1, w, h, ctx, sw, sh, RS);
    const glState = getSharedGl2d(!!opts.force2D);

    if (glState && cvA && cvB) {
      const { gl } = glState;
      const prog = glState.getProgram('colorWave', COLORWAVE_FRAG);
      if (prog) {
        if (glState.canvas.width !== w || glState.canvas.height !== h) {
          glState.canvas.width = w; glState.canvas.height = h;
        }
        gl.viewport(0, 0, w, h);
        gl.useProgram(prog.prog);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, glState.tex);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cvA);
        gl.activeTexture(gl.TEXTURE1);
        gl.bindTexture(gl.TEXTURE_2D, glState.texB);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cvB);
        gl.activeTexture(gl.TEXTURE0);

        gl.uniform1i(glState.uLoc(prog, 'uTex'), 0);
        gl.uniform1i(glState.uLoc(prog, 'uTexB'), 1);
        gl.uniform2f(glState.uLoc(prog, 'uRes'), w, h);
        gl.uniform2f(glState.uLoc(prog, 'uOrigin'), ox, oy);
        gl.uniform1f(glState.uLoc(prog, 'uRadius'), radPx);
        gl.uniform1f(glState.uLoc(prog, 'uFeather'), fthPx);
        gl.uniform1f(glState.uLoc(prog, 'uRimWidth'), rwPx);
        gl.uniform3f(glState.uLoc(prog, 'uRimColor'), st.rimRgb[0] / 255, st.rimRgb[1] / 255, st.rimRgb[2] / 255);
        gl.uniform1f(glState.uLoc(prog, 'uRimMix'), st.rimMix);

        gl.bindBuffer(gl.ARRAY_BUFFER, glState.vbo);
        gl.enableVertexAttribArray(prog.aPos);
        gl.vertexAttribPointer(prog.aPos, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (!gl.isContextLost()) {
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.drawImage(glState.canvas, x, y, w, h);
          ctx.restore();
          return st;
        }
      }
    }

    // 2D CPU fallback
    const getBytes = (cv, slot) => {
      const sc = getScratch(slot, w, h, ctx);
      const sx = sc.getContext('2d');
      sx.setTransform(1, 0, 0, 1, 0, 0);
      sx.clearRect(0, 0, w, h);
      sx.drawImage(cv, 0, 0, w, h);
      return sx.getImageData(0, 0, w, h).data;
    };
    const dA = cvA ? getBytes(cvA, 0) : null;
    const dB = cvB ? getBytes(cvB, 1) : null;
    const outImg = ctx.createImageData(w, h);
    const od = outImg.data;
    const R = radPx, fth = fthPx, rw = rwPx, rm = st.rimMix;
    const rc = st.rimRgb;

    for (let py = 0; py < h; py++) {
      const dy = py + 0.5 - oy;
      for (let px = 0; px < w; px++) {
        const dx = px + 0.5 - ox;
        const dd = Math.hypot(dx, dy);
        const k = 1 - smoothstep(R - fth, R + fth, dd);
        const rim = clamp(smoothstep(R - fth - rw, R - fth * 0.35, dd) * k * rm, 0, 1);
        const i = (py * w + px) * 4;
        const ar = dA ? dA[i] : 0, ag = dA ? dA[i + 1] : 0, ab = dA ? dA[i + 2] : 0;
        const br = dB ? dB[i] : 255, bg = dB ? dB[i + 1] : 255, bb = dB ? dB[i + 2] : 255;
        let cr = lerp(ar, br, k), cg = lerp(ag, bg, k), cb = lerp(ab, bb, k);
        if (rim > 1e-4) {
          cr = lerp(cr, Math.min(255, br * 0.35 + rc[0] * 0.85), rim);
          cg = lerp(cg, Math.min(255, bg * 0.35 + rc[1] * 0.85), rim);
          cb = lerp(cb, Math.min(255, bb * 0.35 + rc[2] * 0.85), rim);
        }
        od[i] = Math.round(cr);
        od[i + 1] = Math.round(cg);
        od[i + 2] = Math.round(cb);
        od[i + 3] = 255;
      }
    }
    ctx.putImageData(outImg, x, y);
    return st;
  }

  T3.fx = Object.freeze(Object.assign({}, prevFx, {
    colorWaveAt,
    colorWave,
    colorWaveColor,
  }));

  T3.trans = Object.freeze(Object.assign({}, prevTrans, {
    panelsMergeAt,
    panelsMerge,
    pipPushAt,
    pipPush,
    bayerAt,
    bayer,
    centerGateAt,
    centerGate,
  }));

  if (registry && Array.isArray(registry.modules)) {
    registry.modules.push('cuts');
  }
})();
