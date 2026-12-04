/* lib/motion/crt.js — CRT & VHS videotape post-process (scanlines, phosphor persistence, chroma bleed, tracking noise bar, and barrel warp via fx.lens-warp) (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: fx.crt
 *   Index: references/motion-library.md; delegates barrel curvature to `T3.fx.lensWarp` (`fx.lens-warp` in lib/motion/warp.js) when loaded.
 *
 * API (defaults shown):
 *   T3.fx.crtAt(f, { tracking = 0, trackingBeats = null, burstFrames = 8, powerAt = null, powerDur = 14,
 *                    offAt = null, offDur = 14 } = {})
 *       Pure frame state -> `{ tracking, power, off }`.
 *   T3.fx.crt(ctx, f, { src = null, scanline = 0.22, phosphor = 0.36, chroma = 5.0, redShift = 2.2,
 *                       barrel = 0.14, barrelZoom = 'fit', grille = 0.06, tracking = 0.0, trackingBeats = null,
 *                       burstFrames = 8, noise = 0.02, vignette = 0.28, flicker = 0.012, power = 1.0,
 *                       powerAt = null, powerDur = 14, seed = 1, x = 0, y = 0, w, h, force2D = false } = {})
 *       fx.crt (`styles/cel-anime-80s/demo/post.js` + `styles/ascii-crt/demo/crt.js`):
 *       - NTSC/VHS horizontal YCbCr chroma smear (`chroma` px) + red right-shift (`redShift` px);
 *       - Phosphor bloom spill (`phosphor`);
 *       - 3-px CRT scanlines narrowing in bright areas (`scanline`) + RGB vertical shadow-mask grille (`grille`);
 *       - VHS tape tracking tearing, rolling horizontal static noise bar, and bottom 5% head-switching jitter (`tracking`);
 *       - Power-on dot -> horizontal line -> full raster (`power`);
 *       - Curved CRT glass barrel distortion delegated to `T3.fx.lensWarp` (`fx.lens-warp` in `warp.js`) when `barrel > 0`.
 *
 * Units: f/burstFrames/powerDur in frames, chroma/redShift in px, scanline/phosphor/barrel/tracking/power in 0..1.
 * Load order: engine.js, ez.js, moves.js, warp.js (`T3.fx.lensWarp`), then this module.
 * Cost per frame at 1920 x 1080: ~4.9 ms (WebGL + lensWarp) / ~29 ms (CPU fallback).
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_crt.mjs, assets/examples/tools/test_r6_b4_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/crt.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ;
  if (!T3 || !EZ) {
    throw err('engine.js and ez.js are required; load them before crt.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('crt')) {
    throw err('module "crt" is already registered; load lib/motion/crt.js only once');
  }
  const prevFx = T3.fx || {};
  for (const k of ['crtAt', 'crt']) {
    if (k in prevFx) throw err(`T3.fx.${k} already exists; remove conflicting definition before loading crt.js`);
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const rs = () => (window.T3 && T3.RS) || 1;
  const setBase = (c) => (window.T3 && T3.baseTransform ? T3.baseTransform(c) : c.setTransform(rs(), 0, 0, rs(), 0, 0));
  const smoothstep = (e0, e1, x) => {
    const t = clamp((x - e0) / Math.max(1e-6, e1 - e0), 0, 1);
    return t * t * (3 - 2 * t);
  };

  function hash1(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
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

  let srcScratch = null, outScratch = null;
  function getSrcScratch(w, h, refCtx) {
    if (!srcScratch) srcScratch = makeCanvas(w, h, refCtx);
    else if (srcScratch.width !== w || srcScratch.height !== h) { srcScratch.width = w; srcScratch.height = h; }
    return srcScratch;
  }
  function getOutScratch(w, h, refCtx) {
    if (!outScratch) outScratch = makeCanvas(w, h, refCtx);
    else if (outScratch.width !== w || outScratch.height !== h) { outScratch.width = w; outScratch.height = h; }
    return outScratch;
  }

  function crtAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('crtAt: f must be a finite frame number');
    let tracking = clamp(opts.tracking == null ? 0 : +opts.tracking, 0, 1.5);
    if (Array.isArray(opts.trackingBeats) && opts.trackingBeats.length > 0) {
      const bfDur = Math.max(2, Math.round(opts.burstFrames == null ? 8 : +opts.burstFrames));
      for (const b of opts.trackingBeats) {
        const dt = f - (+b);
        if (dt >= 0 && dt < bfDur) {
          tracking = Math.max(tracking, Math.sin((1 - dt / bfDur) * Math.PI * 0.5) * 0.92);
        }
      }
    }
    let power = opts.power == null ? 1.0 : clamp(+opts.power, 0, 1);
    if (opts.powerAt != null) {
      const pDur = Math.max(2, opts.powerDur == null ? 14 : +opts.powerDur);
      power = clamp((f - (+opts.powerAt)) / pDur, 0, 1);
    }
    let off = opts.off == null ? 0.0 : clamp(+opts.off, 0, 1);
    if (opts.offAt != null) {
      const oDur = Math.max(2, opts.offDur == null ? 14 : +opts.offDur);
      off = clamp((f - (+opts.offAt)) / oDur, 0, 1);
    }
    return { tracking, power, off };
  }

  let crtGlState = null;
  const CRT_VS = 'attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); gl_Position = vec4(aPos, 0.0, 1.0); }';
  const CRT_FS = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uScene;',
    'uniform vec2 uRes;',
    'uniform float uRs;',
    'uniform float uFrame, uScan, uPhosphor, uChroma, uRedShift, uGrille, uTrack, uNoise, uVig, uFlick, uPower, uOff, uSeed;',
    'float h1(float n){ return fract(sin(n * 127.1 + 311.7 + uSeed * 13.7) * 43758.5453); }',
    'float h2(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeed * 7.3) * 43758.5453); }',
    'vec3 rgb2yc(vec3 c){ float Y = dot(c, vec3(0.299, 0.587, 0.114)); return vec3(Y, (c.b - Y) * 0.564, (c.r - Y) * 0.713); }',
    'vec3 yc2rgb(vec3 y){ return vec3(y.x + 1.403 * y.z, y.x - 0.344 * y.y - 0.714 * y.z, y.x + 1.773 * y.y); }',
    'vec3 sampleTape(vec2 q){',
    '  vec2 s = uRs / uRes;',
    '  vec3 c0 = texture2D(uScene, clamp(q, 0.0, 1.0)).rgb;',
    '  float Y = rgb2yc(c0).x;',
    '  float cb = 0.0, cr = 0.0, cnt = 0.0;',
    '  for (int i = -3; i <= 3; i++) {',
    '    float fi = float(i) * max(0.35, uChroma * 0.33);',
    '    cb += rgb2yc(texture2D(uScene, clamp(q + vec2(fi * s.x, 0.0), 0.0, 1.0)).rgb).y;',
    '    cr += rgb2yc(texture2D(uScene, clamp(q + vec2((fi - uRedShift) * s.x, 0.0), 0.0, 1.0)).rgb).z;',
    '    cnt += 1.0;',
    '  }',
    '  return clamp(yc2rgb(vec3(Y, cb / cnt, cr / cnt)), 0.0, 1.0);',
    '}',
    'void main(){',
    '  vec2 sRes = uRes / uRs;',
    '  vec2 q = vUv;',
    '  float sx = 1.0, sy = 1.0, boost = 0.0;',
    '  if (uPower < 1.0) {',
    '    sx = max(0.002, smoothstep(0.0, 0.35, uPower));',
    '    sy = max(0.003, smoothstep(0.35, 1.0, uPower));',
    '    boost = pow(1.0 - sy, 3.0) * 1.35;',
    '  }',
    '  if (uOff > 0.0) {',
    '    sy = min(sy, max(0.003, 1.0 - smoothstep(0.0, 0.45, uOff)));',
    '    sx = min(sx, max(0.002, 1.0 - smoothstep(0.45, 0.90, uOff)));',
    '    boost = max(boost, pow(1.0 - sy, 2.0) * 1.2);',
    '  }',
    '  q = vec2(0.5 + (q.x - 0.5) / sx, 0.5 + (q.y - 0.5) / sy);',
    '  float band = 0.0;',
    '  if (uTrack > 0.001) {',
    '    float by = fract(h1(floor(uFrame * 0.5)) * 0.72 + 0.14);',
    '    band = smoothstep(0.075, 0.0, abs(vUv.y - by));',
    '    float line = floor(vUv.y * sRes.y * 0.5);',
    '    q.x += (h1(line * 0.13 + floor(uFrame) * 7.1) - 0.5) * 0.016 * uTrack * (1.0 + band * 5.0);',
    '    q.x += band * uTrack * 0.035 * sin(uFrame * 2.7);',
    '    q.y += (h1(floor(uFrame) * 1.3) - 0.5) * 0.010 * uTrack;',
    '    if (vUv.y > 0.95) q.x += 0.035 * uTrack * (h1(floor(vUv.y * sRes.y) + floor(uFrame)) - 0.3);',
    '  }',
    '  bool outBounds = q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0;',
    '  vec3 c = outBounds ? vec3(0.0) : sampleTape(q);',
    '  if (!outBounds && uPhosphor > 0.001) {',
    '    vec2 s = 1.0 / sRes;',
    '    vec3 ph = vec3(0.0);',
    '    ph += texture2D(uScene, clamp(q + vec2(4.0, 0.0) * s, 0.0, 1.0)).rgb;',
    '    ph += texture2D(uScene, clamp(q - vec2(4.0, 0.0) * s, 0.0, 1.0)).rgb;',
    '    ph += texture2D(uScene, clamp(q + vec2(0.0, 4.0) * s, 0.0, 1.0)).rgb;',
    '    ph += texture2D(uScene, clamp(q - vec2(0.0, 4.0) * s, 0.0, 1.0)).rgb;',
    '    ph += texture2D(uScene, clamp(q + vec2(10.0, 6.0) * s, 0.0, 1.0)).rgb * 0.6;',
    '    ph += texture2D(uScene, clamp(q - vec2(10.0, 6.0) * s, 0.0, 1.0)).rgb * 0.6;',
    '    ph += texture2D(uScene, clamp(q + vec2(10.0, -6.0) * s, 0.0, 1.0)).rgb * 0.6;',
    '    ph += texture2D(uScene, clamp(q - vec2(10.0, -6.0) * s, 0.0, 1.0)).rgb * 0.6;',
    '    ph /= 6.4;',
    '    c += uPhosphor * max(ph - 0.14, 0.0) * 1.35;',
    '  }',
    '  vec2 P = vUv * sRes;',
    '  c += (h2(floor(P) + floor(uFrame) * 17.0) - 0.5) * uNoise;',
    '  if (uTrack > 0.001 && band > 0.001) {',
    '    float nz = h2(vec2(floor(P.x / 3.0), floor(P.y / 2.0)) + floor(uFrame) * 31.0);',
    '    c = mix(c, vec3(nz), clamp(band * 0.78 * uTrack, 0.0, 1.0));',
    '  }',
    '  float L = dot(clamp(c, 0.0, 1.0), vec3(0.3, 0.59, 0.11));',
    '  float phLine = 0.5 - 0.5 * cos(6.2831853 * P.y / 3.0);',
    '  c *= 1.0 - uScan * phLine * (1.0 - 0.58 * L);',
    '  if (uRs <= 1.0001) {',
    '    float gx = mod(floor(P.x), 3.0);',
    '    vec3 m = vec3(1.0 - uGrille);',
    '    if (gx < 0.5) m.r = 1.0 + uGrille * 1.8;',
    '    else if (gx < 1.5) m.g = 1.0 + uGrille * 1.8;',
    '    else m.b = 1.0 + uGrille * 1.8;',
    '    c *= m;',
    '  } else {',
    '    float gxA = P.x - 0.5 / uRs;',
    '    float gx0 = floor(gxA);',
    '    float gw0 = clamp((gx0 + 1.0 - gxA) * uRs, 0.0, 1.0);',
    '    float g0 = mod(gx0, 3.0);',
    '    float g1 = mod(gx0 + 1.0, 3.0);',
    '    vec3 m0 = vec3(1.0 - uGrille);',
    '    if (g0 < 0.5) m0.r = 1.0 + uGrille * 1.8;',
    '    else if (g0 < 1.5) m0.g = 1.0 + uGrille * 1.8;',
    '    else m0.b = 1.0 + uGrille * 1.8;',
    '    vec3 m1 = vec3(1.0 - uGrille);',
    '    if (g1 < 0.5) m1.r = 1.0 + uGrille * 1.8;',
    '    else if (g1 < 1.5) m1.g = 1.0 + uGrille * 1.8;',
    '    else m1.b = 1.0 + uGrille * 1.8;',
    '    c *= mix(m1, m0, gw0);',
    '  }',
    '  vec2 u2 = (vUv - 0.5) * 2.0;',
    '  c *= 1.0 - uVig * (u2.x * u2.x * u2.y * u2.y * 1.6 + 0.25 * dot(u2, u2));',
    '  c *= 1.0 + (h1(floor(uFrame) * 0.73) - 0.5) * uFlick;',
    '  c = c * (1.0 + boost) + boost * vec3(0.88, 0.94, 1.0) * smoothstep(0.010, 0.0, abs(vUv.y - 0.5)) * step(abs(vUv.x - 0.5), sx * 0.5);',
    '  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);',
    '}',
  ].join('\n');

  function ensureCrtGl(w, h, force2D) {
    if (force2D) return null;
    if (registry && registry.force2D) return null;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    if (crtGlState && crtGlState.failed) return null;
    if (crtGlState && crtGlState.gl && !crtGlState.gl.isContextLost()) {
      if (crtGlState.canvas.width !== w || crtGlState.canvas.height !== h) {
        crtGlState.canvas.width = w; crtGlState.canvas.height = h;
      }
      return crtGlState;
    }
    try {
      const cv = document.createElement('canvas');
      cv.width = w; cv.height = h;
      const gl = cv.getContext('webgl', { alpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
      if (!gl) { crtGlState = { failed: true }; return null; }
      const mk = (t, s) => {
        const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh);
        if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { gl.deleteShader(sh); return null; }
        return sh;
      };
      const vs = mk(gl.VERTEX_SHADER, CRT_VS), fs = mk(gl.FRAGMENT_SHADER, CRT_FS);
      if (!vs || !fs) { crtGlState = { failed: true }; return null; }
      const pr = gl.createProgram();
      gl.attachShader(pr, vs); gl.attachShader(pr, fs);
      gl.bindAttribLocation(pr, 0, 'aPos');
      gl.linkProgram(pr);
      gl.deleteShader(vs); gl.deleteShader(fs);
      if (!gl.getProgramParameter(pr, gl.LINK_STATUS)) { crtGlState = { failed: true }; return null; }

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

      const names = ['uScene', 'uRes', 'uRs', 'uFrame', 'uScan', 'uPhosphor', 'uChroma', 'uRedShift', 'uGrille', 'uTrack', 'uNoise', 'uVig', 'uFlick', 'uPower', 'uOff', 'uSeed'];
      const u = {};
      for (const n of names) u[n] = gl.getUniformLocation(pr, n);
      crtGlState = { canvas: cv, gl, pr, vbo, tex, u };
      return crtGlState;
    } catch (_) {
      crtGlState = { failed: true };
      return null;
    }
  }

  function crt(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('crt: ctx must be a 2D canvas context');
    if (!Number.isFinite(f)) throw err('crt: f must be a finite frame number');
    const R = rs();
    const sx0 = opts.x == null ? 0 : Math.round(+opts.x);
    const sy0 = opts.y == null ? 0 : Math.round(+opts.y);
    const sw = opts.w == null ? (R === 1 ? ctx.canvas.width - sx0 : Math.round(ctx.canvas.width / R) - sx0) : Math.round(+opts.w);
    const sh = opts.h == null ? (R === 1 ? ctx.canvas.height - sy0 : Math.round(ctx.canvas.height / R) - sy0) : Math.round(+opts.h);
    const x = R === 1 ? sx0 : Math.round(sx0 * R);
    const y = R === 1 ? sy0 : Math.round(sy0 * R);
    const w = R === 1 ? sw : (opts.w == null ? Math.max(1, ctx.canvas.width - x) : Math.max(1, Math.round(sw * R)));
    const h = R === 1 ? sh : (opts.h == null ? Math.max(1, ctx.canvas.height - y) : Math.max(1, Math.round(sh * R)));

    const stAt = crtAt(f, opts);
    const scanline = clamp(opts.scanline == null ? 0.22 : +opts.scanline, 0, 1);
    const phosphor = clamp(opts.phosphor == null ? 0.36 : +opts.phosphor, 0, 1.5);
    const chroma = Math.max(0, opts.chroma == null ? 5.0 : +opts.chroma);
    const redShift = opts.redShift == null ? 2.2 : +opts.redShift;
    const barrel = Math.max(0, opts.barrel == null ? 0.14 : +opts.barrel);
    const grille = clamp(opts.grille == null ? 0.06 : +opts.grille, 0, 0.5);
    const noise = clamp(opts.noise == null ? 0.02 : +opts.noise, 0, 0.5);
    const vignette = clamp(opts.vignette == null ? 0.28 : +opts.vignette, 0, 1);
    const flicker = clamp(opts.flicker == null ? 0.012 : +opts.flicker, 0, 0.2);
    const seed = opts.seed == null ? 1 : +opts.seed;

    const srcCv = getSrcScratch(w, h, ctx);
    const sx = srcCv.getContext('2d');
    sx.setTransform(1, 0, 0, 1, 0, 0);
    sx.clearRect(0, 0, w, h);
    if (typeof opts.src === 'function') {
      if (R !== 1) setBase(sx);
      opts.src(sx, f, sw, sh);
      if (R !== 1) sx.setTransform(1, 0, 0, 1, 0, 0);
    } else if (opts.src) sx.drawImage(opts.src, 0, 0, w, h);
    else sx.drawImage(ctx.canvas, -x, -y);

    const stageCv = barrel > 0.001 ? getOutScratch(w, h, ctx) : null;
    const targetCtx = stageCv ? stageCv.getContext('2d') : ctx;
    const tx = stageCv ? 0 : x;
    const ty = stageCv ? 0 : y;

    const glSt = ensureCrtGl(w, h, !!opts.force2D);
    let backend = 'cpu';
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
      gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, srcCv);

      gl.uniform1i(u.uScene, 0);
      gl.uniform2f(u.uRes, w, h);
      gl.uniform1f(u.uRs, R);
      gl.uniform1f(u.uFrame, f);
      gl.uniform1f(u.uScan, scanline);
      gl.uniform1f(u.uPhosphor, phosphor);
      gl.uniform1f(u.uChroma, chroma);
      gl.uniform1f(u.uRedShift, redShift);
      gl.uniform1f(u.uGrille, grille);
      gl.uniform1f(u.uTrack, stAt.tracking);
      gl.uniform1f(u.uNoise, noise);
      gl.uniform1f(u.uVig, vignette);
      gl.uniform1f(u.uFlick, flicker);
      gl.uniform1f(u.uPower, stAt.power);
      gl.uniform1f(u.uOff, stAt.off);
      gl.uniform1f(u.uSeed, seed);
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

      targetCtx.save();
      if (!stageCv && R !== 1) targetCtx.scale(1 / R, 1 / R);
      targetCtx.clearRect(tx, ty, w, h);
      targetCtx.drawImage(glSt.canvas, tx, ty, w, h);
      targetCtx.restore();
      backend = 'webgl';
    } else {
      // Pure CPU fallback (`force2D` / `CHIAKI_CPU=1` / Node VM) matching CRT_FS YCbCr & phosphor math
      const sd = sx.getImageData(0, 0, w, h).data;
      const outImg = targetCtx.createImageData(w, h);
      const od = outImg.data;
      const fi = Math.floor(f);
      const swStage = w / R, shStage = h / R;
      const h1s = (n) => {
        const s = Math.sin(n * 127.1 + 311.7 + seed * 13.7) * 43758.5453;
        return s - Math.floor(s);
      };
      const h2s = (px, py) => {
        const s = Math.sin(px * 12.9898 + py * 78.233 + seed * 7.3) * 43758.5453;
        return s - Math.floor(s);
      };
      const by = (h1s(Math.floor(f * 0.5)) * 0.72 + 0.14) % 1;
      const flickMul = 1 + (h1s(fi * 0.73) - 0.5) * flicker;
      let sxPow = 1, syPow = 1, boost = 0;
      if (stAt.power < 1) {
        sxPow = Math.max(0.002, smoothstep(0, 0.35, stAt.power));
        syPow = Math.max(0.003, smoothstep(0.35, 1.0, stAt.power));
        boost = Math.pow(1 - syPow, 3) * 1.35;
      }
      if (stAt.off > 0) {
        syPow = Math.min(syPow, Math.max(0.003, 1 - smoothstep(0, 0.45, stAt.off)));
        sxPow = Math.min(sxPow, Math.max(0.002, 1 - smoothstep(0.45, 0.90, stAt.off)));
        boost = Math.max(boost, Math.pow(1 - syPow, 2) * 1.2);
      }

      const smpRgb = (qx, qy) => {
        const ix = clamp(Math.floor(clamp(qx, 0, 1) * w), 0, w - 1);
        const iy = clamp(Math.floor(clamp(qy, 0, 1) * h), 0, h - 1);
        const idx = (iy * w + ix) * 4;
        return [sd[idx] / 255, sd[idx + 1] / 255, sd[idx + 2] / 255];
      };
      const stepCh = Math.max(0.35, chroma * 0.33);

      for (let py = 0; py < h; py++) {
        const v = (py + 0.5) / h;
        const spY = (py + 0.5) / R;
        const band = stAt.tracking > 0.001 ? (1 - smoothstep(0, 0.075, Math.abs(v - by))) : 0;
        const lineIdx = Math.floor(v * shStage * 0.5);
        const lineTear = stAt.tracking > 0.001
          ? ((h1s(lineIdx * 0.13 + fi * 7.1) - 0.5) * 0.016 * stAt.tracking * (1 + band * 5)
            + band * stAt.tracking * 0.035 * Math.sin(f * 2.7)
            + (v > 0.95 ? 0.035 * stAt.tracking * (h1s(Math.floor(v * shStage) + fi) - 0.3) : 0))
          : 0;
        const trackY = stAt.tracking > 0.001 ? (h1s(fi * 1.3) - 0.5) * 0.010 * stAt.tracking : 0;
        const qy = 0.5 + (v - 0.5) / syPow + trackY;
        const phLine = 0.5 - 0.5 * Math.cos((6.2831853 * spY) / 3);

        for (let px = 0; px < w; px++) {
          const u = (px + 0.5) / w;
          const spX = (px + 0.5) / R;
          const qx = 0.5 + (u - 0.5) / sxPow + lineTear;
          let r = 0, g = 0, b = 0;
          if (qx >= 0 && qx <= 1 && qy >= 0 && qy <= 1) {
            const c0 = smpRgb(qx, qy);
            const Y = c0[0] * 0.299 + c0[1] * 0.587 + c0[2] * 0.114;
            let cb = 0, cr = 0;
            for (let k = -3; k <= 3; k++) {
              const fiOff = k * stepCh;
              const cB = smpRgb(qx + fiOff / swStage, qy);
              const yB = cB[0] * 0.299 + cB[1] * 0.587 + cB[2] * 0.114;
              cb += (cB[2] - yB) * 0.564;
              const cR = smpRgb(qx + (fiOff - redShift) / swStage, qy);
              const yR = cR[0] * 0.299 + cR[1] * 0.587 + cR[2] * 0.114;
              cr += (cR[0] - yR) * 0.713;
            }
            cb /= 7; cr /= 7;
            r = clamp(Y + 1.403 * cr, 0, 1);
            g = clamp(Y - 0.344 * cb - 0.714 * cr, 0, 1);
            b = clamp(Y + 1.773 * cb, 0, 1);

            if (phosphor > 0.001) {
              const taps = [[4, 0, 1], [-4, 0, 1], [0, 4, 1], [0, -4, 1], [10, 6, 0.6], [-10, 6, 0.6], [10, -6, 0.6], [-10, -6, 0.6]];
              let pr = 0, pg = 0, pb = 0;
              for (let ti = 0; ti < 8; ti++) {
                const tp = taps[ti];
                const sc = smpRgb(qx + tp[0] / swStage, qy + tp[1] / shStage);
                pr += sc[0] * tp[2]; pg += sc[1] * tp[2]; pb += sc[2] * tp[2];
              }
              pr /= 6.4; pg /= 6.4; pb /= 6.4;
              r += phosphor * Math.max(0, pr - 0.14) * 1.35;
              g += phosphor * Math.max(0, pg - 0.14) * 1.35;
              b += phosphor * Math.max(0, pb - 0.14) * 1.35;
            }
          }
          const nz = (h2s(Math.floor(spX) + fi * 17, Math.floor(spY) + fi * 17) - 0.5) * noise;
          r += nz; g += nz; b += nz;
          if (band > 0.001 && stAt.tracking > 0.001) {
            const sn = h2s(Math.floor(spX / 3) + fi * 31, Math.floor(spY / 2) + fi * 31);
            const bm = clamp(band * 0.78 * stAt.tracking, 0, 1);
            r = r + (sn - r) * bm; g = g + (sn - g) * bm; b = b + (sn - b) * bm;
          }
          const L = clamp(r * 0.3 + g * 0.59 + b * 0.11, 0, 1);
          const scMul = 1 - scanline * phLine * (1 - 0.58 * L);
          r *= scMul; g *= scMul; b *= scMul;
          if (R === 1) {
            const gx = px % 3;
            r *= gx === 0 ? (1 + grille * 1.8) : (1 - grille);
            g *= gx === 1 ? (1 + grille * 1.8) : (1 - grille);
            b *= gx === 2 ? (1 + grille * 1.8) : (1 - grille);
          } else {
            const gxA = spX - 0.5 / R;
            const gx0 = Math.floor(gxA);
            const gw0 = clamp((gx0 + 1 - gxA) * R, 0, 1);
            const g0 = ((gx0 % 3) + 3) % 3;
            const g1 = (g0 + 1) % 3;
            const gHi = 1 + grille * 1.8, gLo = 1 - grille;
            const mr = (g0 === 0 ? gHi : gLo) * gw0 + (g1 === 0 ? gHi : gLo) * (1 - gw0);
            const mg = (g0 === 1 ? gHi : gLo) * gw0 + (g1 === 1 ? gHi : gLo) * (1 - gw0);
            const mb = (g0 === 2 ? gHi : gLo) * gw0 + (g1 === 2 ? gHi : gLo) * (1 - gw0);
            r *= mr; g *= mg; b *= mb;
          }
          const u2x = (u - 0.5) * 2, u2y = (v - 0.5) * 2;
          const vMul = (1 - vignette * (u2x * u2x * u2y * u2y * 1.6 + 0.25 * (u2x * u2x + u2y * u2y))) * flickMul;
          r = r * vMul * (1 + boost);
          g = g * vMul * (1 + boost);
          b = b * vMul * (1 + boost);
          if (boost > 0.001 && Math.abs(v - 0.5) < 0.01 && Math.abs(u - 0.5) <= sxPow * 0.5) {
            const bl = 1 - smoothstep(0, 0.01, Math.abs(v - 0.5));
            r += boost * 0.88 * bl; g += boost * 0.94 * bl; b += boost * bl;
          }
          const oi = (py * w + px) * 4;
          od[oi] = Math.round(clamp(r, 0, 1) * 255);
          od[oi + 1] = Math.round(clamp(g, 0, 1) * 255);
          od[oi + 2] = Math.round(clamp(b, 0, 1) * 255);
          od[oi + 3] = 255;
        }
      }
      targetCtx.putImageData(outImg, tx, ty);
    }

    // Delegate barrel distortion to `T3.fx.lensWarp` (`fx.lens-warp` in `lib/motion/warp.js`)!
    let usedLensWarp = false;
    if (barrel > 0.001 && stageCv) {
      if (T3.fx && typeof T3.fx.lensWarp === 'function') {
        T3.fx.lensWarp(ctx, stageCv, {
          k: barrel,
          zoom: opts.barrelZoom == null ? 'fit' : opts.barrelZoom,
          cx: sx0 + sw * 0.5,
          cy: sy0 + sh * 0.5,
          x: sx0, y: sy0, w: sw, h: sh,
        });
        usedLensWarp = true;
      } else {
        ctx.save();
        if (R !== 1) ctx.scale(1 / R, 1 / R);
        ctx.drawImage(stageCv, x, y, w, h);
        ctx.restore();
      }
    }

    return Object.assign({ backend, usedLensWarp }, stAt);
  }

  T3.fx = Object.freeze(Object.assign({}, prevFx, {
    crtAt,
    crt,
  }));

  if (registry && Array.isArray(registry.modules)) {
    registry.modules.push('crt');
  }
})();
