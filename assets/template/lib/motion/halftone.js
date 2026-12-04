/* lib/motion/halftone.js — page-anchored 45° Ben-Day dot-zoom transition and diagonal halftone-dot wipe (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: trans.dot-zoom, trans.halftone-wipe
 *   Index: references/motion-library.md; transition rules: references/style-grammar.md §3.
 *
 * API (defaults shown):
 *   T3.fx.benDay(ctx, { src = null, cx, cy, zoom = 1, rot = 0, cell = 8, angle = 45, fadePx = [2.2, 4.5],
 *                       paper = '#f8f2e2', inks = null, rough = 0.06, seed = 1, screenMix = 1,
 *                       x = 0, y = 0, w, h, force2D = false } = {})
 *       Page-space 45° Ben-Day halftone print pass (`styles/pop-art/demo/engine/pop.js`). Maps screen pixels through
 *       inverse camera `(cx, cy, zoom, rot)` onto a page-anchored dot lattice of size `cell` page units. As `zoom`
 *       increases, dots grow in screen space; when `cell * zoom` shrinks below `fadePx` (`2.2..4.5` screen px),
 *       dot coverage blends smoothly to flat plate density (`mix(d, cov, smoothstep(fadePx[0], fadePx[1], cellPx))`)
 *       to eliminate moiré. Uses shared lazy offscreen WebGL shader with float-matched 2D CPU fallback.
 *   T3.trans.dotZoomAt(f, { at = 0, dur = 20, mode = 'pull', zoomFrom = 90, zoomTo = 1, zoomPeak = 96,
 *                           cutAt = 0.5, cell = 8, fadePx = [2.2, 4.5], ease = 'power3.inOut' } = {})
 *       trans.dot-zoom state: interpolates camera zoom in logarithmic space (`exp(lerp(log(z0), log(z1), e))`) ->
 *       `{ active, done, phase, u, zoom, cellPx, dotBlend, which }`.
 *   T3.trans.dotZoom(ctx, f, { from = null, to, at = 0, dur = 20, mode = 'pull', anchor = null,
 *                              zoomFrom = 90, zoomTo = 1, zoomPeak = 96, cutAt = 0.5, cell = 8, angle = 45,
 *                              fadePx = [2.2, 4.5], paper = '#f8f2e2', inks = null, unscreenEnd = false,
 *                              ease = 'power3.inOut', x = 0, y = 0, w, h, force2D = false })
 *       trans.dot-zoom renderer: pulls out from a single giant Ben-Day dot to the full wall (`mode = 'pull'`),
 *       pushes into a dot (`'push'`), or bridges `from -> dot -> to` (`'inout'`). Preserves `ctx` state.
 *   T3.trans.halftoneWipeAt(f, { at = 0, dur = null, fps, cutAt = 0.5, stagger = 0.35 } = {})
 *       trans.halftone-wipe state (`styles/halftone-dossier/demo/index.html`, ~0.44 s = 11 f @ 24 fps default) ->
 *       `{ active, done, u, dur, which, minRadiusFrac }`.
 *   T3.trans.halftoneWipe(ctx, f, { from, to, at = 0, dur = null, fps, step = 80, maxR = null, color = '#ffd21f',
 *                                   stagger = 0.35, dir = [0.6, 0.4], cutAt = 0.5, x = 0, y = 0, w, h })
 *       trans.halftone-wipe renderer: circular dots on a `step` px grid grow diagonally across the frame until
 *       100 % solid coverage at `u = cutAt` (`maxR = step * 1.08`), swap `from -> to` invisibly under full cover,
 *       and shrink back out. Exact `from` at `f <= at`; exact `to` at `f >= at + dur`.
 *
 * Units: f/at/dur in frames, x/y/w/h/cx/cy/cell/step/maxR/fadePx in px (or page units at zoom=1), rot/angle in degrees, zoom > 0.
 * Load order: engine.js, ez.js, moves.js, then this module.
 * Cost per frame at 1920 x 1080: benDay / dotZoom ~4.8 ms (WebGL) / ~28 ms (2D CPU); halftoneWipe ~0.35 ms.
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_halftone.mjs, assets/examples/tools/test_r6_b2_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/halftone.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV || typeof MV.arrive !== 'function') {
    throw err('engine.js, ez.js and moves.js are required; load them before halftone.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('halftone')) {
    throw err('module "halftone" is already registered; load lib/motion/halftone.js only once');
  }
  const prevFx = T3.fx || {};
  if ('benDay' in prevFx) throw err('T3.fx.benDay already exists; remove conflicting definition before loading halftone.js');
  const prevTrans = T3.trans || {};
  for (const k of ['dotZoomAt', 'dotZoom', 'halftoneWipeAt', 'halftoneWipe']) {
    if (k in prevTrans) throw err(`T3.trans.${k} already exists; remove conflicting definition before loading halftone.js`);
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const smoothstep = (e0, e1, x) => {
    if (e1 <= e0) return x >= e1 ? 1 : 0;
    const t = clamp((x - e0) / (e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };
  const DEG = Math.PI / 180;
  const PI = Math.PI;
  const TAU = Math.PI * 2;
  const rs = () => (window.T3 && T3.RS) || 1;
  const setBase = (c) => (window.T3 && T3.baseTransform ? T3.baseTransform(c) : c.setTransform(rs(), 0, 0, rs(), 0, 0));

  const DEFAULT_INKS = Object.freeze({
    r: '#e4232b',
    y: '#ffd21f',
    b: '#1e62b0',
    k: '#141414',
  });

  function resolveFps(fpsOpt) {
    const v = fpsOpt != null ? +fpsOpt : (typeof T3.FPS === 'number' && T3.FPS > 0 ? T3.FPS : 24);
    if (!Number.isFinite(v) || v <= 0) throw err('fps must be a positive number');
    return v;
  }

  function parseHexRgb(hex, api) {
    if (Array.isArray(hex) && hex.length >= 3) return [+hex[0] / 255, +hex[1] / 255, +hex[2] / 255];
    const s = String(hex || '').trim();
    const m6 = /^#([0-9a-f]{6})$/i.exec(s);
    if (m6) {
      const n = parseInt(m6[1], 16);
      return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255];
    }
    const m3 = /^#([0-9a-f]{3})$/i.exec(s);
    if (m3) {
      const a = m3[1];
      return [parseInt(a[0] + a[0], 16) / 255, parseInt(a[1] + a[1], 16) / 255, parseInt(a[2] + a[2], 16) / 255];
    }
    throw err(`${api}: colour must be #rgb, #rrggbb, or [r,g,b] (got ${JSON.stringify(hex)})`);
  }

  function easeOf(name, fallback, api) {
    if (typeof name === 'function') return name;
    try { return EZ.get(name == null ? fallback : name); }
    catch (e) { throw err(`${api}: unknown ease (${e.message})`); }
  }

  // ---- Shared lazy offscreen 2D WebGL helper (compatible with cards.js _gl2d) ----
  function getSharedGl2d(force2D) {
    if (force2D) return null;
    if (registry && registry.force2D) return null;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    if (registry && registry._gl2d) {
      const st = registry._gl2d;
      if (st.failed) return null;
      if (st.gl && !st.gl.isContextLost()) return st;
    }
    const st = { canvas: null, gl: null, vbo: null, tex: null, programs: Object.create(null), failed: false };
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
      const tex = gl.createTexture();
      gl.bindTexture(gl.TEXTURE_2D, tex);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
      gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
      st.canvas = cv; st.gl = gl; st.vbo = vbo; st.tex = tex;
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

  const BENDAY_FRAG = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uTex;',
    'uniform vec2 uRes;',
    'uniform vec2 uCamCenter;',
    'uniform vec2 uScreenCenter;',
    'uniform float uZoom;',
    'uniform vec2 uRotCS;',
    'uniform vec2 uGridCS;',
    'uniform float uCell;',
    'uniform vec2 uFadePx;',
    'uniform float uScreenMix;',
    'uniform vec3 uPaper;',
    'uniform vec3 uInkR;',
    'uniform vec3 uInkY;',
    'uniform vec3 uInkB;',
    'uniform vec3 uInkK;',
    'float evalPlate(float d, vec2 q, float cellPx, vec2 fadePx) {',
    '  if (d <= 0.015) return 0.0;',
    '  if (d >= 0.985) return 1.0;',
    '  float fw = 0.85 / max(cellPx, 0.5);',
    '  float cov;',
    '  if (d <= 0.5) {',
    '    vec2 g1 = fract(q) - 0.5;',
    '    float r = sqrt(d / 3.14159265);',
    '    cov = 1.0 - smoothstep(r - fw, r + fw, length(g1));',
    '  } else {',
    '    vec2 g2 = fract(q + 0.5) - 0.5;',
    '    float r = sqrt((1.0 - d) / 3.14159265);',
    '    cov = smoothstep(r - fw, r + fw, length(g2));',
    '  }',
    '  float blend = smoothstep(fadePx.x, fadePx.y, cellPx);',
    '  return mix(d, cov, blend);',
    '}',
    'void main() {',
    '  vec2 frag = vUv * uRes;',
    '  vec2 ds = (frag - uScreenCenter) / uZoom;',
    '  vec2 rotDs = vec2(ds.x * uRotCS.x + ds.y * uRotCS.y, -ds.x * uRotCS.y + ds.y * uRotCS.x);',
    '  vec2 pp = rotDs + uCamCenter;',
    '  vec2 pUv = clamp(pp / uRes, vec2(0.0), vec2(1.0));',
    '  vec4 src = texture2D(uTex, pUv);',
    '  vec3 srgb = src.rgb;',
    '  float maxC = max(srgb.r, max(srgb.g, srgb.b));',
    '  float k = smoothstep(0.70, 0.94, 1.0 - maxC);',
    '  float invRem = 1.0 / max(1.0 - k * 0.85, 0.15);',
    '  float dr = clamp((1.0 - srgb.g - k * 0.85) * invRem, 0.0, 1.0);',
    '  float dy = clamp((1.0 - srgb.b - k * 0.85) * invRem, 0.0, 1.0);',
    '  float db = clamp((1.0 - srgb.r - k * 0.85) * invRem, 0.0, 1.0);',
    '  vec2 q0 = vec2(pp.x * uGridCS.x - pp.y * uGridCS.y, pp.x * uGridCS.y + pp.y * uGridCS.x) / uCell;',
    '  float cellPx = uCell * uZoom;',
    '  float rCov = evalPlate(dr, q0, cellPx, uFadePx);',
    '  float yCov = evalPlate(dy, q0 + vec2(0.5, 0.0), cellPx, uFadePx);',
    '  float bCov = evalPlate(db, q0 + vec2(0.5, 0.5), cellPx, uFadePx);',
    '  vec3 col = uPaper * mix(vec3(1.0), uInkR, rCov) * mix(vec3(1.0), uInkY, yCov) * mix(vec3(1.0), uInkB, bCov);',
    '  col = mix(col, uInkK, k);',
    '  vec3 outCol = mix(srgb, col, uScreenMix);',
    '  gl_FragColor = vec4(outCol, 1.0);',
    '}',
  ].join('\n');

  let scratchA = null, scratchB = null;
  function makeCanvasLike(w, h, refCtx) {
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

  function getScratch(slot, w, h, refCtx) {
    let cv = slot === 0 ? scratchA : scratchB;
    if (!cv) {
      cv = makeCanvasLike(w, h, refCtx);
      if (slot === 0) scratchA = cv; else scratchB = cv;
    }
    if (cv && (cv.width !== w || cv.height !== h)) { cv.width = w; cv.height = h; }
    return cv;
  }

  function drawSourceInto(ctx, src, x, y, w, h) {
    if (!src) return;
    ctx.save();
    if (typeof src === 'function') {
      ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
      src(ctx, w, h);
    } else {
      const R = rs();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(src, Math.round(x * R), Math.round(y * R), Math.round(w * R), Math.round(h * R));
    }
    ctx.restore();
  }

  function evalPlateCpu(d, qx, qy, cellPx, f0, f1) {
    if (d <= 0.015) return 0;
    if (d >= 0.985) return 1;
    const fw = 0.85 / Math.max(cellPx, 0.5);
    let cov;
    if (d <= 0.5) {
      const gx = (qx - Math.floor(qx)) - 0.5;
      const gy = (qy - Math.floor(qy)) - 0.5;
      const r = Math.sqrt(d / PI);
      cov = 1 - smoothstep(r - fw, r + fw, Math.hypot(gx, gy));
    } else {
      const u = qx + 0.5, v = qy + 0.5;
      const gx = (u - Math.floor(u)) - 0.5;
      const gy = (v - Math.floor(v)) - 0.5;
      const r = Math.sqrt((1 - d) / PI);
      cov = smoothstep(r - fw, r + fw, Math.hypot(gx, gy));
    }
    return lerp(d, cov, smoothstep(f0, f1, cellPx));
  }

  // ---- 1a. T3.fx.benDay ----
  function benDay(ctx, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('benDay: ctx must be a 2D canvas context');
    const R = rs();
    const sx0 = opts.x == null ? 0 : Math.round(+opts.x);
    const sy0 = opts.y == null ? 0 : Math.round(+opts.y);
    const sw = opts.w == null ? Math.round(ctx.canvas.width / R) - sx0 : Math.round(+opts.w);
    const sh = opts.h == null ? Math.round(ctx.canvas.height / R) - sy0 : Math.round(+opts.h);
    if (!(sw > 0 && sh > 0)) throw err('benDay: w and h must be > 0');
    const x = Math.round(sx0 * R);
    const y = Math.round(sy0 * R);
    const w = opts.w == null ? Math.max(1, ctx.canvas.width - x) : Math.max(1, Math.round(sw * R));
    const h = opts.h == null ? Math.max(1, ctx.canvas.height - y) : Math.max(1, Math.round(sh * R));

    const zoom = opts.zoom == null ? 1 : +opts.zoom;
    if (!Number.isFinite(zoom) || zoom <= 0) throw err('benDay: zoom must be > 0');
    const cellStage = opts.cell == null ? 8 : +opts.cell;
    if (!Number.isFinite(cellStage) || cellStage <= 0) throw err('benDay: cell must be > 0');
    const cell = cellStage * R;
    const cx = opts.cx == null ? w * 0.5 : +opts.cx * R;
    const cy = opts.cy == null ? h * 0.5 : +opts.cy * R;
    const rotRad = (opts.rot == null ? 0 : +opts.rot) * DEG;
    const gridRad = (opts.angle == null ? 45 : +opts.angle) * DEG;
    const fadePxRaw = Array.isArray(opts.fadePx) && opts.fadePx.length >= 2 ? [+opts.fadePx[0], +opts.fadePx[1]] : [2.2, 4.5];
    if (!Number.isFinite(fadePxRaw[0]) || !Number.isFinite(fadePxRaw[1]) || fadePxRaw[1] < fadePxRaw[0]) {
      throw err('benDay: fadePx must be [lo, hi] with hi >= lo');
    }
    const fadePx = [fadePxRaw[0] * R, fadePxRaw[1] * R];
    const screenMix = clamp(opts.screenMix == null ? 1 : +opts.screenMix, 0, 1);

    const cPaper = parseHexRgb(opts.paper || '#f8f2e2', 'benDay');
    const inks = Object.assign({}, DEFAULT_INKS, opts.inks || {});
    const cR = parseHexRgb(inks.r, 'benDay');
    const cY = parseHexRgb(inks.y, 'benDay');
    const cB = parseHexRgb(inks.b, 'benDay');
    const cK = parseHexRgb(inks.k, 'benDay');

    let srcCanvas = opts.src || null;
    if (typeof srcCanvas === 'function') {
      const sc = getScratch(0, w, h, ctx);
      if (sc) {
        const sx = sc.getContext('2d');
        sx.setTransform(1, 0, 0, 1, 0, 0);
        sx.clearRect(0, 0, w, h);
        if (R !== 1) setBase(sx);
        srcCanvas(sx, sw, sh);
        if (R !== 1) sx.setTransform(1, 0, 0, 1, 0, 0);
        srcCanvas = sc;
      }
    }

    const rCos = Math.cos(rotRad), rSin = Math.sin(rotRad);
    const gCos = Math.cos(gridRad), gSin = Math.sin(gridRad);

    const glState = getSharedGl2d(!!opts.force2D);
    const texSrc = srcCanvas || (x === 0 && y === 0 && w === ctx.canvas.width && h === ctx.canvas.height ? ctx.canvas : null);
    if (glState && texSrc) {
      const { gl } = glState;
      const prog = glState.getProgram('benDay', BENDAY_FRAG);
      if (prog) {
        if (glState.canvas.width !== w || glState.canvas.height !== h) {
          glState.canvas.width = w; glState.canvas.height = h;
        }
        gl.viewport(0, 0, w, h);
        gl.useProgram(prog.prog);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, glState.tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texSrc);
        gl.uniform1i(glState.uLoc(prog, 'uTex'), 0);
        gl.uniform2f(glState.uLoc(prog, 'uRes'), w, h);
        gl.uniform2f(glState.uLoc(prog, 'uCamCenter'), cx, cy);
        gl.uniform2f(glState.uLoc(prog, 'uScreenCenter'), w * 0.5, h * 0.5);
        gl.uniform1f(glState.uLoc(prog, 'uZoom'), zoom);
        gl.uniform2f(glState.uLoc(prog, 'uRotCS'), rCos, rSin);
        gl.uniform2f(glState.uLoc(prog, 'uGridCS'), gCos, gSin);
        gl.uniform1f(glState.uLoc(prog, 'uCell'), cell);
        gl.uniform2f(glState.uLoc(prog, 'uFadePx'), fadePx[0], fadePx[1]);
        gl.uniform1f(glState.uLoc(prog, 'uScreenMix'), screenMix);
        gl.uniform3f(glState.uLoc(prog, 'uPaper'), cPaper[0], cPaper[1], cPaper[2]);
        gl.uniform3f(glState.uLoc(prog, 'uInkR'), cR[0], cR[1], cR[2]);
        gl.uniform3f(glState.uLoc(prog, 'uInkY'), cY[0], cY[1], cY[2]);
        gl.uniform3f(glState.uLoc(prog, 'uInkB'), cB[0], cB[1], cB[2]);
        gl.uniform3f(glState.uLoc(prog, 'uInkK'), cK[0], cK[1], cK[2]);
        gl.bindBuffer(gl.ARRAY_BUFFER, glState.vbo);
        gl.enableVertexAttribArray(prog.aPos);
        gl.vertexAttribPointer(prog.aPos, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (!gl.isContextLost()) {
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.drawImage(glState.canvas, x, y, w, h);
          ctx.restore();
          return;
        }
      }
    }

    // 2D CPU fallback (bilinear source read + identical Ben-Day lattice equations)
    let readCtx = ctx, rx = x, ry = y;
    if (srcCanvas && srcCanvas !== ctx.canvas) {
      const sc = getScratch(1, w, h, ctx);
      if (sc) {
        const sx = sc.getContext('2d');
        sx.setTransform(1, 0, 0, 1, 0, 0);
        sx.clearRect(0, 0, w, h);
        sx.drawImage(srcCanvas, 0, 0, w, h);
        readCtx = sx; rx = 0; ry = 0;
      }
    }
    const srcImg = readCtx.getImageData(rx, ry, w, h);
    const sd = srcImg.data;
    const outImg = ctx.createImageData(w, h);
    const od = outImg.data;
    const cellPx = cell * zoom;
    const invZoom = 1 / zoom;
    const invCell = 1 / cell;
    const scx = w * 0.5, scy = h * 0.5;
    const f0 = fadePx[0], f1 = fadePx[1];

    for (let py = 0; py < h; py++) {
      const dsy = (py + 0.5 - scy) * invZoom;
      for (let px = 0; px < w; px++) {
        const dsx = (px + 0.5 - scx) * invZoom;
        const ppx = dsx * rCos + dsy * rSin + cx;
        const ppy = -dsx * rSin + dsy * rCos + cy;

        // Bilinear sample from sd
        const sxF = clamp(ppx - 0.5, 0, w - 1);
        const syF = clamp(ppy - 0.5, 0, h - 1);
        const x0 = sxF | 0, y0 = syF | 0;
        const x1 = x0 + 1 < w ? x0 + 1 : x0;
        const y1 = y0 + 1 < h ? y0 + 1 : y0;
        const fx = sxF - x0, fy = syF - y0;
        const i00 = (y0 * w + x0) * 4, i10 = (y0 * w + x1) * 4;
        const i01 = (y1 * w + x0) * 4, i11 = (y1 * w + x1) * 4;
        const w00 = (1 - fx) * (1 - fy), w10 = fx * (1 - fy), w01 = (1 - fx) * fy, w11 = fx * fy;
        const sr = (sd[i00] * w00 + sd[i10] * w10 + sd[i01] * w01 + sd[i11] * w11) / 255;
        const sg = (sd[i00 + 1] * w00 + sd[i10 + 1] * w10 + sd[i01 + 1] * w01 + sd[i11 + 1] * w11) / 255;
        const sb = (sd[i00 + 2] * w00 + sd[i10 + 2] * w10 + sd[i01 + 2] * w01 + sd[i11 + 2] * w11) / 255;

        const maxC = Math.max(sr, sg, sb);
        const k = smoothstep(0.70, 0.94, 1 - maxC);
        const invRem = 1 / Math.max(1 - k * 0.85, 0.15);
        const dr = clamp((1 - sg - k * 0.85) * invRem, 0, 1);
        const dy = clamp((1 - sb - k * 0.85) * invRem, 0, 1);
        const db = clamp((1 - sr - k * 0.85) * invRem, 0, 1);

        const qx = (ppx * gCos - ppy * gSin) * invCell;
        const qy = (ppx * gSin + ppy * gCos) * invCell;
        const rCov = evalPlateCpu(dr, qx, qy, cellPx, f0, f1);
        const yCov = evalPlateCpu(dy, qx + 0.5, qy, cellPx, f0, f1);
        const bCov = evalPlateCpu(db, qx + 0.5, qy + 0.5, cellPx, f0, f1);

        let cr = cPaper[0] * lerp(1, cR[0], rCov) * lerp(1, cY[0], yCov) * lerp(1, cB[0], bCov);
        let cg = cPaper[1] * lerp(1, cR[1], rCov) * lerp(1, cY[1], yCov) * lerp(1, cB[1], bCov);
        let cb = cPaper[2] * lerp(1, cR[2], rCov) * lerp(1, cY[2], yCov) * lerp(1, cB[2], bCov);
        cr = lerp(cr, cK[0], k);
        cg = lerp(cg, cK[1], k);
        cb = lerp(cb, cK[2], k);

        const oi = (py * w + px) * 4;
        od[oi] = Math.round(lerp(sr, cr, screenMix) * 255);
        od[oi + 1] = Math.round(lerp(sg, cg, screenMix) * 255);
        od[oi + 2] = Math.round(lerp(sb, cb, screenMix) * 255);
        od[oi + 3] = 255;
      }
    }
    ctx.putImageData(outImg, x, y);
  }

  // ---- 1b. trans.dot-zoom ----
  function dotZoomAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('dotZoomAt: f must be a finite frame number');
    const at = opts.at == null ? 0 : +opts.at;
    const dur = opts.dur == null ? 20 : +opts.dur;
    if (!Number.isFinite(at) || !Number.isFinite(dur) || dur <= 0) {
      throw err('dotZoomAt: at must be finite and dur must be > 0');
    }
    const mode = opts.mode || 'pull';
    if (mode !== 'pull' && mode !== 'push' && mode !== 'inout') {
      throw err(`dotZoomAt: mode must be 'pull', 'push', or 'inout' (got ${JSON.stringify(mode)})`);
    }
    const cell = opts.cell == null ? 8 : +opts.cell;
    if (!Number.isFinite(cell) || cell <= 0) throw err('dotZoomAt: cell must be > 0');
    const fadePx = Array.isArray(opts.fadePx) && opts.fadePx.length >= 2 ? [+opts.fadePx[0], +opts.fadePx[1]] : [2.2, 4.5];
    const easeFn = easeOf(opts.ease, 'power3.inOut', 'dotZoomAt');

    const uRaw = (f - at) / dur;
    const u = clamp(uRaw, 0, 1);
    const active = uRaw > 0 && uRaw < 1;
    const done = uRaw >= 1;

    let zoom, which, phase;
    if (mode === 'pull') {
      const z0 = opts.zoomFrom == null ? 90 : +opts.zoomFrom;
      const z1 = opts.zoomTo == null ? 1 : +opts.zoomTo;
      if (!(z0 > 0 && z1 > 0)) throw err('dotZoomAt: zoomFrom and zoomTo must be > 0');
      const e = easeFn(u);
      zoom = Math.exp(lerp(Math.log(z0), Math.log(z1), e));
      which = uRaw <= 0 && opts.from ? 'from' : 'to';
      phase = !active ? (done ? 'done' : 'idle') : 'pull';
    } else if (mode === 'push') {
      const z0 = opts.zoomFrom == null ? 1 : +opts.zoomFrom;
      const z1 = opts.zoomTo == null ? 90 : +opts.zoomTo;
      if (!(z0 > 0 && z1 > 0)) throw err('dotZoomAt: zoomFrom and zoomTo must be > 0');
      const e = easeFn(u);
      zoom = Math.exp(lerp(Math.log(z0), Math.log(z1), e));
      which = done ? 'to' : 'from';
      phase = !active ? (done ? 'done' : 'idle') : 'push';
    } else {
      const cutAt = clamp(opts.cutAt == null ? 0.5 : +opts.cutAt, 0.05, 0.95);
      const zPeak = opts.zoomPeak == null ? 96 : +opts.zoomPeak;
      const z0 = opts.zoomFrom == null ? 1 : +opts.zoomFrom;
      const z1 = opts.zoomTo == null ? 1 : +opts.zoomTo;
      if (!(zPeak > 0 && z0 > 0 && z1 > 0)) throw err('dotZoomAt: zoom values must be > 0');
      if (u < cutAt) {
        const p = easeFn(u / cutAt);
        zoom = Math.exp(lerp(Math.log(z0), Math.log(zPeak), p));
        which = 'from';
        phase = active ? 'push' : 'idle';
      } else {
        const p = easeFn((u - cutAt) / (1 - cutAt));
        zoom = Math.exp(lerp(Math.log(zPeak), Math.log(z1), p));
        which = 'to';
        phase = active ? 'pull' : 'done';
      }
    }
    const cellPx = cell * zoom;
    const dotBlend = smoothstep(fadePx[0], fadePx[1], cellPx);
    return { active, done, phase, u, zoom, cellPx, dotBlend, which };
  }

  function dotZoom(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('dotZoom: ctx must be a 2D canvas context');
    const R = rs();
    const st = dotZoomAt(f, opts);
    const x = opts.x == null ? 0 : Math.round(+opts.x);
    const y = opts.y == null ? 0 : Math.round(+opts.y);
    const w = opts.w == null ? Math.round(ctx.canvas.width / R) - x : Math.round(+opts.w);
    const h = opts.h == null ? Math.round(ctx.canvas.height / R) - y : Math.round(+opts.h);
    const anchor = Array.isArray(opts.anchor) && opts.anchor.length >= 2 ? [+opts.anchor[0], +opts.anchor[1]] : [w * 0.5, h * 0.5];
    const unscreenEnd = !!opts.unscreenEnd;

    if (!st.active) {
      const endSrc = st.done ? (opts.to || opts.from) : (opts.from || opts.to);
      if (unscreenEnd || (st.which === 'from' && opts.from && (opts.mode || 'pull') === 'pull')) {
        drawSourceInto(ctx, endSrc, x, y, w, h);
      } else if (endSrc) {
        benDay(ctx, {
          src: endSrc, cx: anchor[0], cy: anchor[1], zoom: st.zoom, rot: opts.rot || 0,
          cell: opts.cell == null ? 8 : opts.cell, angle: opts.angle == null ? 45 : opts.angle,
          fadePx: opts.fadePx, paper: opts.paper, inks: opts.inks, screenMix: unscreenEnd ? 0 : 1,
          x, y, w, h, force2D: opts.force2D,
        });
      }
      return st;
    }

    const plate = st.which === 'from' ? (opts.from || opts.to) : (opts.to || opts.from);
    if (!plate) throw err('dotZoom: at least `to` (or `from`) source is required');
    let screenMix = 1;
    if (unscreenEnd) {
      if ((opts.mode || 'pull') === 'pull') screenMix = 1 - smoothstep(0.78, 1.0, st.u);
      else if (opts.mode === 'inout') {
        screenMix = st.u < 0.2 ? smoothstep(0, 0.2, st.u) : st.u > 0.8 ? 1 - smoothstep(0.8, 1, st.u) : 1;
      }
    }
    benDay(ctx, {
      src: plate, cx: anchor[0], cy: anchor[1], zoom: st.zoom, rot: opts.rot || 0,
      cell: opts.cell == null ? 8 : opts.cell, angle: opts.angle == null ? 45 : opts.angle,
      fadePx: opts.fadePx, paper: opts.paper, inks: opts.inks, screenMix,
      x, y, w, h, force2D: opts.force2D,
    });
    return st;
  }

  // ---- 2. trans.halftone-wipe ----
  function halftoneWipeAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('halftoneWipeAt: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const at = opts.at == null ? 0 : +opts.at;
    const dur = opts.dur == null ? Math.max(4, Math.round(0.44 * fps)) : +opts.dur;
    if (!Number.isFinite(at) || !Number.isFinite(dur) || dur <= 0) {
      throw err('halftoneWipeAt: at must be finite and dur must be > 0');
    }
    const cutAt = clamp(opts.cutAt == null ? 0.5 : +opts.cutAt, 0.2, 0.8);
    const stagger = clamp(opts.stagger == null ? 0.35 : +opts.stagger, 0, 0.75);
    const uRaw = (f - at) / dur;
    const u = clamp(uRaw, 0, 1);
    const active = uRaw > 0 && uRaw < 1;
    const done = uRaw >= 1;
    const which = u < cutAt ? 'from' : 'to';
    const span = 1 - stagger;
    const pEarly = clamp(u / span, 0, 1);
    const pLate = clamp((u - stagger) / span, 0, 1);
    const minRadiusFrac = active ? Math.min(Math.sin(pEarly * PI), Math.sin(pLate * PI)) : 0;
    return { active, done, u, dur, which, stagger, minRadiusFrac };
  }

  function halftoneWipe(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('halftoneWipe: ctx must be a 2D canvas context');
    if (!opts.from || !opts.to) throw err('halftoneWipe: both `from` and `to` sources are required');
    const R = rs();
    const st = halftoneWipeAt(f, opts);
    const x = opts.x == null ? 0 : Math.round(+opts.x);
    const y = opts.y == null ? 0 : Math.round(+opts.y);
    const w = opts.w == null ? Math.round(ctx.canvas.width / R) - x : Math.round(+opts.w);
    const h = opts.h == null ? Math.round(ctx.canvas.height / R) - y : Math.round(+opts.h);
    if (!(w > 0 && h > 0)) throw err('halftoneWipe: w and h must be > 0');

    const step = opts.step == null ? 80 : +opts.step;
    if (!Number.isFinite(step) || step < 8) throw err('halftoneWipe: step must be >= 8 px');
    // Default maxR = step * 1.08 guarantees minRadius >= step / sqrt(2) across all staggered delays at u = 0.5
    const maxR = opts.maxR == null ? step * 1.08 : +opts.maxR;
    if (!Number.isFinite(maxR) || maxR <= 0) throw err('halftoneWipe: maxR must be > 0');

    const base = !st.active ? (st.done ? opts.to : opts.from) : (st.which === 'from' ? opts.from : opts.to);
    drawSourceInto(ctx, base, x, y, w, h);
    if (!st.active) return st;

    const dir = Array.isArray(opts.dir) && opts.dir.length >= 2 ? [+opts.dir[0], +opts.dir[1]] : [0.6, 0.4];
    const dSum = Math.abs(dir[0]) + Math.abs(dir[1]) || 1;
    const wx = dir[0] / dSum, wy = dir[1] / dSum;
    const span = Math.max(1e-4, 1 - st.stagger);

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = opts.color || '#ffd21f';
    for (let gy = 0; gy <= h + step; gy += step) {
      const ny = wy >= 0 ? (gy / h) * wy : (1 - gy / h) * (-wy);
      for (let gx = 0; gx <= w + step; gx += step) {
        const nx = wx >= 0 ? (gx / w) * wx : (1 - gx / w) * (-wx);
        const delay = clamp(nx + ny, 0, 1) * st.stagger;
        const p = clamp((st.u - delay) / span, 0, 1);
        if (p <= 0 || p >= 1) continue;
        const r = Math.sin(p * PI) * maxR;
        if (r <= 0.15) continue;
        const cx = x + gx, cy = y + gy;
        ctx.beginPath();
        ctx.arc(cx, cy, r, 0, TAU);
        ctx.fill();
      }
    }
    ctx.restore();
    return st;
  }

  T3.fx = Object.freeze(Object.assign({}, prevFx, { benDay }));
  T3.trans = Object.freeze(Object.assign({}, prevTrans, {
    dotZoomAt,
    dotZoom,
    halftoneWipeAt,
    halftoneWipe,
  }));

  if (registry && Array.isArray(registry.modules)) {
    registry.modules.push('halftone');
  }
})();
