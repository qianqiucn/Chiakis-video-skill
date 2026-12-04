/* lib/motion/glow.js — layered 4-octave halation bloom with silhouette occlusion, ghost afterglow, soft-shoulder tonemap, and 2-frame cel impact (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: fx.glow, fx.impact-cel
 *   Index: references/motion-library.md; flash ceiling: references/house-style.md §6 (<= 3 full-frame flashes/s by default).
 *   Reuses T3.impact (`fx.impact` in lib/accents.js) when a DOM stage element is supplied.
 *
 * API (defaults shown):
 *   T3.fx.glow(ctx, f, { scene = null, emissive = null, silhouettes = null, ghosts = null,
 *                        bloom = 0.9, weights = [0.55, 0.60, 0.50, 0.40], halation = 0.34,
 *                        halationColor = '#ff5229', shoulderKnee = 0.78, whiteCore = 0.28,
 *                        dither = 1.6, occludeBloom = 0.72, seed = 1,
 *                        x = 0, y = 0, w, h, force2D = false } = {})
 *       fx.glow compositor (`styles/cel-anime-80s/demo/post.js` + `shots.js` `celLayer` + `styles/oscilloscope-math/demo/post.py`):
 *       1. Draws `emissive` (and optional pure-frame `ghosts`: `[{ draw, alpha }]` or `{ draw: (g, fSub) => ..., steps = 3, dt = 0.45, decay = 0.46 }`)
 *          onto an isolated black emissive buffer;
 *       2. Stamps every entry in `silhouettes` (`canvas` or `(g, w, h) => ...`) opaque `#000000` over the emissive buffer
 *          so background lights never shine through characters, and optionally shields interior bleed (`occludeBloom`);
 *       3. Builds a 4-level (`1/2, 1/4, 1/8, 1/16`) separable Gaussian pyramid, tinting the widest octave (`1/16`, plus subtle `1/8`)
 *          red-orange (`halationColor`) for film halation;
 *       4. Adds bloom + halation onto `scene`, applies white-core pile-up + soft-shoulder tonemap
 *          `x < k ? x : k + (1 - k) * (1 - exp(-(x - k) / (1 - k)))` (`k = shoulderKnee`), and adds deterministic
 *          hash dither (`±dither / 255`) to prevent 8-bit banding.
 *   T3.fx.glowShoulder(x, knee = 0.78) -> soft-shoulder tonemapped value in 0..1.
 *   T3.fx.celLightBands(ctx, celDraw, bandsDraw, { x = 0, y = 0, w, h } = {})
 *       Helper for character light bands (`cel-anime-80s/demo/scenes2.js` `bustShot`): draws `celDraw`, clips `bandsDraw`
 *       inside the cel alpha via `source-atop`, and returns the composited cel canvas + silhouette mask.
 *   T3.fx.impactCelAt(f, { at = null, hits = null, dur = 2, fps, allowStrobe = false, maxFlashesPerSec = 3 } = {})
 *       fx.impact-cel schedule -> `{ active, after, localFrame, dur, hitIndex, progress }`. Enforces `<= 3` hits/s by default.
 *   T3.fx.impactCel(ctx, f, { at = null, hits = null, dur = 2, before = null, after = null, subject,
 *                             polarity = 'dark', alternate = false, bg = null, fg = null, lineColor = '#ff2a3a',
 *                             cx = null, cy = null, lines = 84, r0 = 130, r1 = null, lineWidth = [1.8, 5.2],
 *                             seed = 61, stageEl = null, impactKind = 'invert', allowStrobe = false,
 *                             maxFlashesPerSec = 3, fps, x = 0, y = 0, w, h } = {})
 *       fx.impact-cel renderer (`cel-anime-80s/demo/scenes3.js` `jump`/`land` + `lib/accents.js` `T3.impact`):
 *       renders `before` prior to `at`, 2 stark inverted-silhouette frames + radial speed lines during `[at, at + dur)`,
 *       and cuts cleanly to `after` from `at + dur` onward.
 *
 * Units: f/at/dur in frames, x/y/w/h/cx/cy/r0/r1 in px, bloom/halation/shoulderKnee/occludeBloom in 0..1+.
 * Load order: engine.js, ez.js, moves.js, (optional accents.js), then this module.
 * Cost per frame at 1920 x 1080: fx.glow ~4.2 ms (WebGL pyramid) / ~24 ms (CPU fallback); fx.impact-cel ~0.9 ms.
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_glow.mjs, assets/examples/tools/test_r6_b3_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/glow.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ;
  if (!T3 || !EZ) {
    throw err('engine.js and ez.js are required; load them before glow.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('glow')) {
    throw err('module "glow" is already registered; load lib/motion/glow.js only once');
  }
  const prevFx = T3.fx || {};
  for (const k of ['glow', 'glowShoulder', 'celLightBands', 'impactCelAt', 'impactCel']) {
    if (k in prevFx) throw err(`T3.fx.${k} already exists; remove conflicting definition before loading glow.js`);
  }

  const TAU = Math.PI * 2;
  const rs = () => (window.T3 && T3.RS) || 1;
  const setBase = (c) => (window.T3 && T3.baseTransform ? T3.baseTransform(c) : c.setTransform(rs(), 0, 0, rs(), 0, 0));
  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);

  function resolveFps(fpsOpt) {
    const v = fpsOpt != null ? +fpsOpt : (typeof T3.FPS === 'number' && T3.FPS > 0 ? T3.FPS : 24);
    if (!Number.isFinite(v) || v <= 0) throw err('fps must be a positive number');
    return v;
  }

  function hash32(x) {
    let h = (x | 0) ^ 0x9e3779b9;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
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

  function parseHex01(hex, api) {
    if (Array.isArray(hex) && hex.length >= 3) {
      const mx = Math.max(+hex[0], +hex[1], +hex[2]);
      const sc = mx > 1.001 ? 1 / 255 : 1;
      return [+hex[0] * sc, +hex[1] * sc, +hex[2] * sc];
    }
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

  function glowShoulder(x, knee = 0.78) {
    const k = clamp(+knee, 0.05, 0.99);
    const v = +x;
    if (!(v > 0)) return 0;
    if (v <= k) return v;
    const span = 1 - k;
    return k + span * (1 - Math.exp(-(v - k) / span));
  }

  // Scratch 2D buffers for scene, emissive, silhouette mask, and cel work
  const scratch2d = Object.create(null);
  function getBuf(name, w, h, refCtx) {
    let c = scratch2d[name];
    if (!c) {
      c = makeCanvas(w, h, refCtx);
      scratch2d[name] = c;
    } else if (c.width !== w || c.height !== h) {
      c.width = w;
      c.height = h;
    }
    return c;
  }

  function resetCtx(x, w, h, clearFill) {
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalCompositeOperation = 'source-over';
    x.globalAlpha = 1;
    x.clearRect(0, 0, w, h);
    if (clearFill) {
      x.fillStyle = clearFill;
      x.fillRect(0, 0, w, h);
    }
  }

  function drawInto(x, srcOrFn, f, w, h) {
    if (!srcOrFn) return;
    x.save();
    if (typeof srcOrFn === 'function') {
      srcOrFn(x, f, w, h);
    } else {
      x.drawImage(srcOrFn, 0, 0, w, h);
    }
    x.restore();
  }

  function drawIntoOff(x, srcOrFn, f, pw, ph, sw, sh, R) {
    if (!srcOrFn) return;
    x.save();
    if (typeof srcOrFn === 'function') {
      if (R !== 1) setBase(x);
      srcOrFn(x, f, sw, sh);
    } else {
      x.drawImage(srcOrFn, 0, 0, pw, ph);
    }
    x.restore();
  }

  // ---- Dedicated lazy multi-FBO pyramid state on the shared _gl2d or standalone WebGL1 context ----
  let glowGlState = null;

  const GLOW_VS = 'attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }';
  const GLOW_DOWN_FS = [
    'precision mediump float;',
    'varying vec2 vUv;',
    'uniform sampler2D uSrc;',
    'uniform vec2 uPx;',
    'void main(){',
    '  vec3 c = texture2D(uSrc, vUv).rgb * 0.25 + (',
    '    texture2D(uSrc, vUv + uPx * vec2(1.0, 1.0)).rgb +',
    '    texture2D(uSrc, vUv + uPx * vec2(-1.0, 1.0)).rgb +',
    '    texture2D(uSrc, vUv + uPx * vec2(1.0, -1.0)).rgb +',
    '    texture2D(uSrc, vUv + uPx * vec2(-1.0, -1.0)).rgb) * 0.1875;',
    '  gl_FragColor = vec4(c, 1.0);',
    '}',
  ].join('\n');

  const GLOW_BLUR_FS = [
    'precision mediump float;',
    'varying vec2 vUv;',
    'uniform sampler2D uSrc;',
    'uniform vec2 uDir;',
    'void main(){',
    '  vec3 c = texture2D(uSrc, vUv).rgb * 0.227027;',
    '  c += (texture2D(uSrc, vUv + uDir * 1.5).rgb + texture2D(uSrc, vUv - uDir * 1.5).rgb) * 0.194595;',
    '  c += (texture2D(uSrc, vUv + uDir * 3.0).rgb + texture2D(uSrc, vUv - uDir * 3.0).rgb) * 0.121622;',
    '  c += (texture2D(uSrc, vUv + uDir * 4.5).rgb + texture2D(uSrc, vUv - uDir * 4.5).rgb) * 0.054054;',
    '  c += (texture2D(uSrc, vUv + uDir * 6.0).rgb + texture2D(uSrc, vUv - uDir * 6.0).rgb) * 0.016216;',
    '  gl_FragColor = vec4(c, 1.0);',
    '}',
  ].join('\n');

  const GLOW_COMP_FS = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uScene, uMask, uB0, uB1, uB2, uB3;',
    'uniform vec4 uWeights;',
    'uniform vec3 uHaloColor;',
    'uniform vec2 uRes;',
    'uniform float uBloom, uHalo, uKnee, uCore, uDither, uOccBloom, uHasMask, uSeedF;',
    'float h2(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeedF) * 43758.5453); }',
    'float sh1(float x, float k){',
    '  if (x <= 0.0) return 0.0;',
    '  if (x <= k) return x;',
    '  float sp = max(0.01, 1.0 - k);',
    '  return k + sp * (1.0 - exp(-(x - k) / sp));',
    '}',
    'void main(){',
    '  vec2 uvTop = vec2(vUv.x, 1.0 - vUv.y);',
    '  vec4 sc = texture2D(uScene, uvTop);',
    '  vec3 b0 = texture2D(uB0, uvTop).rgb;',
    '  vec3 b1 = texture2D(uB1, uvTop).rgb;',
    '  vec3 b2 = texture2D(uB2, uvTop).rgb;',
    '  vec3 b3 = texture2D(uB3, uvTop).rgb;',
    '  vec3 B = b0 * uWeights.x + b1 * uWeights.y + b2 * uWeights.z + b3 * uWeights.w;',
    '  vec3 Hh = (b2 * 0.35 + b3 * 1.35) * uHaloColor;',
    '  float shield = 1.0;',
    '  if (uHasMask > 0.5) {',
    '    float m = texture2D(uMask, uvTop).a;',
    '    shield = 1.0 - m * uOccBloom;',
    '  }',
    '  vec3 addLight = (B * uBloom + Hh * uHalo) * shield;',
    '  vec3 c = sc.rgb + addLight;',
    '  float lum = max(c.r, max(c.g, c.b));',
    '  c += max(lum - 0.90, 0.0) * uCore;',
    '  c = vec3(sh1(c.r, uKnee), sh1(c.g, uKnee), sh1(c.b, uKnee));',
    '  float dth = (h2(floor(vUv * uRes)) - 0.5) * (uDither / 255.0);',
    '  c = clamp(c + vec3(dth), 0.0, 1.0);',
    '  gl_FragColor = vec4(c, max(sc.a, clamp(max(addLight.r, max(addLight.g, addLight.b)), 0.0, 1.0)));',
    '}',
  ].join('\n');

  function ensureGlowGl(w, h, pyrW, pyrH, force2D) {
    if (force2D) return null;
    if (registry && registry.force2D) return null;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    if (glowGlState && glowGlState.failed) return null;
    if (glowGlState && glowGlState.gl && !glowGlState.gl.isContextLost()) {
      if (glowGlState.w !== w || glowGlState.h !== h || glowGlState.pyrW !== pyrW || glowGlState.pyrH !== pyrH) {
        glowGlState.resize(w, h, pyrW, pyrH);
      }
      return glowGlState;
    }

    try {
      const cv = document.createElement('canvas');
      cv.width = w;
      cv.height = h;
      const gl = cv.getContext('webgl', {
        alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true,
      });
      if (!gl) {
        glowGlState = { failed: true };
        return null;
      }

      const compile = (type, src) => {
        const s = gl.createShader(type);
        gl.shaderSource(s, src);
        gl.compileShader(s);
        if (!gl.getShaderParameter(s, gl.COMPILE_STATUS)) { gl.deleteShader(s); return null; }
        return s;
      };
      const link = (fsSrc) => {
        const vs = compile(gl.VERTEX_SHADER, GLOW_VS);
        const fs = compile(gl.FRAGMENT_SHADER, fsSrc);
        if (!vs || !fs) return null;
        const p = gl.createProgram();
        gl.attachShader(p, vs);
        gl.attachShader(p, fs);
        gl.bindAttribLocation(p, 0, 'aPos');
        gl.linkProgram(p);
        gl.deleteShader(vs);
        gl.deleteShader(fs);
        if (!gl.getProgramParameter(p, gl.LINK_STATUS)) { gl.deleteProgram(p); return null; }
        return p;
      };

      const pDown = link(GLOW_DOWN_FS);
      const pBlur = link(GLOW_BLUR_FS);
      const pComp = link(GLOW_COMP_FS);
      if (!pDown || !pBlur || !pComp) {
        glowGlState = { failed: true };
        return null;
      }

      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      const mkTex = (tw, th) => {
        const t = gl.createTexture();
        gl.bindTexture(gl.TEXTURE_2D, t);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
        gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
        if (tw && th) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, tw, th, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
        return t;
      };
      const mkFbo = (tw, th) => {
        const t = mkTex(tw, th);
        const fb = gl.createFramebuffer();
        gl.bindFramebuffer(gl.FRAMEBUFFER, fb);
        gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0);
        return { t, fb, w: tw, h: th };
      };

      const tScene = mkTex(0, 0);
      const tEmissive = mkTex(0, 0);
      const tMask = mkTex(0, 0);
      let levels = [];

      const allocLevels = (W, H) => {
        for (const lv of levels) {
          gl.deleteFramebuffer(lv.a.fb); gl.deleteTexture(lv.a.t);
          gl.deleteFramebuffer(lv.b.fb); gl.deleteTexture(lv.b.t);
        }
        levels = [2, 4, 8, 16].map((d) => {
          const lw = Math.max(2, Math.ceil(W / d));
          const lh = Math.max(2, Math.ceil(H / d));
          return { a: mkFbo(lw, lh), b: mkFbo(lw, lh), w: lw, h: lh };
        });
        gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      };
      allocLevels(pyrW, pyrH);

      glowGlState = {
        canvas: cv,
        gl,
        w,
        h,
        pyrW,
        pyrH,
        vbo,
        pDown,
        pBlur,
        pComp,
        tScene,
        tEmissive,
        tMask,
        get levels() { return levels; },
        resize(nw, nh, npw, nph) {
          cv.width = nw;
          cv.height = nh;
          glowGlState.w = nw;
          glowGlState.h = nh;
          if (glowGlState.pyrW !== npw || glowGlState.pyrH !== nph) {
            glowGlState.pyrW = npw;
            glowGlState.pyrH = nph;
            allocLevels(npw, nph);
          }
        },
        uDown: {
          uSrc: gl.getUniformLocation(pDown, 'uSrc'),
          uPx: gl.getUniformLocation(pDown, 'uPx'),
        },
        uBlur: {
          uSrc: gl.getUniformLocation(pBlur, 'uSrc'),
          uDir: gl.getUniformLocation(pBlur, 'uDir'),
        },
        uComp: {
          uScene: gl.getUniformLocation(pComp, 'uScene'),
          uMask: gl.getUniformLocation(pComp, 'uMask'),
          uB0: gl.getUniformLocation(pComp, 'uB0'),
          uB1: gl.getUniformLocation(pComp, 'uB1'),
          uB2: gl.getUniformLocation(pComp, 'uB2'),
          uB3: gl.getUniformLocation(pComp, 'uB3'),
          uWeights: gl.getUniformLocation(pComp, 'uWeights'),
          uHaloColor: gl.getUniformLocation(pComp, 'uHaloColor'),
          uRes: gl.getUniformLocation(pComp, 'uRes'),
          uBloom: gl.getUniformLocation(pComp, 'uBloom'),
          uHalo: gl.getUniformLocation(pComp, 'uHalo'),
          uKnee: gl.getUniformLocation(pComp, 'uKnee'),
          uCore: gl.getUniformLocation(pComp, 'uCore'),
          uDither: gl.getUniformLocation(pComp, 'uDither'),
          uOccBloom: gl.getUniformLocation(pComp, 'uOccBloom'),
          uHasMask: gl.getUniformLocation(pComp, 'uHasMask'),
          uSeedF: gl.getUniformLocation(pComp, 'uSeedF'),
        },
      };
      return glowGlState;
    } catch (_) {
      glowGlState = { failed: true };
      return null;
    }
  }

  // CPU separable Gaussian blur on Float32 RGB buffer (for force2D / CHIAKI_CPU=1 / Node VM tests)
  const KERNEL5 = [0.227027, 0.194595, 0.121622, 0.054054, 0.016216];

  function cpuDownsampleRGB(srcRGB, sw, sh, dw, dh) {
    const out = new Float32Array(dw * dh * 3);
    const rx = sw / dw, ry = sh / dh;
    for (let y = 0; y < dh; y++) {
      const sy0 = Math.min(sh - 1, Math.floor(y * ry));
      const sy1 = Math.min(sh - 1, Math.floor((y + 0.5) * ry));
      for (let x = 0; x < dw; x++) {
        const sx0 = Math.min(sw - 1, Math.floor(x * rx));
        const sx1 = Math.min(sw - 1, Math.floor((x + 0.5) * rx));
        const i00 = (sy0 * sw + sx0) * 3;
        const i10 = (sy0 * sw + sx1) * 3;
        const i01 = (sy1 * sw + sx0) * 3;
        const i11 = (sy1 * sw + sx1) * 3;
        const o = (y * dw + x) * 3;
        out[o] = (srcRGB[i00] + srcRGB[i10] + srcRGB[i01] + srcRGB[i11]) * 0.25;
        out[o + 1] = (srcRGB[i00 + 1] + srcRGB[i10 + 1] + srcRGB[i01 + 1] + srcRGB[i11 + 1]) * 0.25;
        out[o + 2] = (srcRGB[i00 + 2] + srcRGB[i10 + 2] + srcRGB[i01 + 2] + srcRGB[i11 + 2]) * 0.25;
      }
    }
    return out;
  }

  function cpuBlurRGB(buf, w, h) {
    const tmp = new Float32Array(w * h * 3);
    const out = new Float32Array(w * h * 3);
    for (let y = 0; y < h; y++) {
      const row = y * w;
      for (let x = 0; x < w; x++) {
        let r = buf[(row + x) * 3] * KERNEL5[0];
        let g = buf[(row + x) * 3 + 1] * KERNEL5[0];
        let b = buf[(row + x) * 3 + 2] * KERNEL5[0];
        for (let k = 1; k < 5; k++) {
          const xl = Math.max(0, x - Math.round(k * 1.5));
          const xr = Math.min(w - 1, x + Math.round(k * 1.5));
          const wk = KERNEL5[k];
          r += (buf[(row + xl) * 3] + buf[(row + xr) * 3]) * wk;
          g += (buf[(row + xl) * 3 + 1] + buf[(row + xr) * 3 + 1]) * wk;
          b += (buf[(row + xl) * 3 + 2] + buf[(row + xr) * 3 + 2]) * wk;
        }
        const o = (row + x) * 3;
        tmp[o] = r; tmp[o + 1] = g; tmp[o + 2] = b;
      }
    }
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        let r = tmp[(y * w + x) * 3] * KERNEL5[0];
        let g = tmp[(y * w + x) * 3 + 1] * KERNEL5[0];
        let b = tmp[(y * w + x) * 3 + 2] * KERNEL5[0];
        for (let k = 1; k < 5; k++) {
          const yu = Math.max(0, y - Math.round(k * 1.5));
          const yd = Math.min(h - 1, y + Math.round(k * 1.5));
          const wk = KERNEL5[k];
          r += (tmp[(yu * w + x) * 3] + tmp[(yd * w + x) * 3]) * wk;
          g += (tmp[(yu * w + x) * 3 + 1] + tmp[(yd * w + x) * 3 + 1]) * wk;
          b += (tmp[(yu * w + x) * 3 + 2] + tmp[(yd * w + x) * 3 + 2]) * wk;
        }
        const o = (y * w + x) * 3;
        out[o] = r; out[o + 1] = g; out[o + 2] = b;
      }
    }
    return out;
  }

  function sampleBilinearRGB(buf, bw, bh, u, v, dst, scale) {
    const fx = clamp(u * (bw - 1), 0, bw - 1);
    const fy = clamp(v * (bh - 1), 0, bh - 1);
    const x0 = fx | 0, y0 = fy | 0;
    const x1 = Math.min(bw - 1, x0 + 1), y1 = Math.min(bh - 1, y0 + 1);
    const tx = fx - x0, ty = fy - y0;
    const i00 = (y0 * bw + x0) * 3, i10 = (y0 * bw + x1) * 3;
    const i01 = (y1 * bw + x0) * 3, i11 = (y1 * bw + x1) * 3;
    for (let c = 0; c < 3; c++) {
      const a = buf[i00 + c] + (buf[i10 + c] - buf[i00 + c]) * tx;
      const b = buf[i01 + c] + (buf[i11 + c] - buf[i01 + c]) * tx;
      dst[c] += (a + (b - a) * ty) * scale;
    }
  }

  function glow(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('glow: ctx must be a 2D canvas context');
    if (!Number.isFinite(f)) throw err('glow: f must be a finite frame number');
    const R = rs();
    const sx0 = opts.x == null ? 0 : Math.round(+opts.x);
    const sy0 = opts.y == null ? 0 : Math.round(+opts.y);
    const sw = opts.w == null ? Math.round(ctx.canvas.width / R) - sx0 : Math.round(+opts.w);
    const sh = opts.h == null ? Math.round(ctx.canvas.height / R) - sy0 : Math.round(+opts.h);
    if (!(sw > 0 && sh > 0)) throw err('glow: width and height must be > 0');
    const x = Math.round(sx0 * R);
    const y = Math.round(sy0 * R);
    const w = opts.w == null ? Math.max(1, ctx.canvas.width - x) : Math.max(1, Math.round(sw * R));
    const h = opts.h == null ? Math.max(1, ctx.canvas.height - y) : Math.max(1, Math.round(sh * R));

    const bloomAmt = opts.bloom == null ? 0.90 : +opts.bloom;
    const halation = opts.halation == null ? 0.34 : +opts.halation;
    const haloRgb = parseHex01(opts.halationColor || '#ff5229', 'glow');
    const wts = Array.isArray(opts.weights) && opts.weights.length >= 4
      ? [+opts.weights[0], +opts.weights[1], +opts.weights[2], +opts.weights[3]]
      : [0.55, 0.60, 0.50, 0.40];
    const knee = clamp(opts.shoulderKnee == null ? 0.78 : +opts.shoulderKnee, 0.05, 0.99);
    const whiteCore = opts.whiteCore == null ? 0.28 : +opts.whiteCore;
    const dither = opts.dither == null ? 1.6 : +opts.dither;
    const occludeBloom = clamp(opts.occludeBloom == null ? 0.72 : +opts.occludeBloom, 0, 1);
    const seed = opts.seed == null ? 1 : +opts.seed;

    // 1. Materialize base scene
    const sceneCv = getBuf('scene', w, h, ctx);
    const emCv = getBuf('emissive', w, h, ctx);
    if (!sceneCv || !emCv) throw err('glow: unable to create scratch canvases');
    const sx = sceneCv.getContext('2d');
    resetCtx(sx, w, h, null);
    if (opts.scene) drawIntoOff(sx, opts.scene, f, w, h, sw, sh, R);
    else sx.drawImage(ctx.canvas, x, y, w, h, 0, 0, w, h);

    // 2. Materialize isolated emissive layer + ghost-drawn afterglow (`oscilloscope-math`: sub-frame ghost persistence)
    const ex = emCv.getContext('2d');
    resetCtx(ex, w, h, '#000000');

    if (opts.ghosts) {
      ex.save();
      ex.globalCompositeOperation = 'lighter';
      if (Array.isArray(opts.ghosts)) {
        for (const gh of opts.ghosts) {
          if (!gh || !gh.draw) continue;
          const a = clamp(gh.alpha == null ? 0.35 : +gh.alpha, 0, 1);
          if (a <= 0) continue;
          ex.save();
          ex.globalAlpha = a;
          drawIntoOff(ex, gh.draw, gh.f == null ? f : +gh.f, w, h, sw, sh, R);
          ex.restore();
        }
      } else if (typeof opts.ghosts === 'object' && typeof opts.ghosts.draw === 'function') {
        const steps = Math.max(1, Math.min(12, Math.round(opts.ghosts.steps == null ? 3 : +opts.ghosts.steps)));
        const dt = opts.ghosts.dt == null ? 0.45 : +opts.ghosts.dt;
        const decay = clamp(opts.ghosts.decay == null ? 0.48 : +opts.ghosts.decay, 0.05, 0.95);
        for (let s = steps; s >= 1; s--) {
          ex.save();
          if (R !== 1) setBase(ex);
          ex.globalAlpha = Math.pow(decay, s);
          opts.ghosts.draw(ex, f - s * dt, sw, sh);
          ex.restore();
        }
      }
      ex.restore();
    }

    if (opts.emissive) {
      ex.save();
      ex.globalCompositeOperation = 'lighter';
      drawIntoOff(ex, opts.emissive, f, w, h, sw, sh, R);
      ex.restore();
    }

    // 3. Character silhouette occlusion: stamp `#000000` over emissive BEFORE 4-level blur (`cel-anime-80s/demo/shots.js`)
    //    and retain the union mask to suppress interior bleed (`occludeBloom`).
    const silList = Array.isArray(opts.silhouettes)
      ? opts.silhouettes
      : (opts.silhouettes ? [opts.silhouettes] : []);
    let maskCv = null;
    if (silList.length > 0) {
      maskCv = getBuf('mask', w, h, ctx);
      const mx = maskCv.getContext('2d');
      resetCtx(mx, w, h, null);
      const oneSil = getBuf('silTmp', w, h, ctx);
      const ox = oneSil.getContext('2d');
      for (const sil of silList) {
        if (!sil) continue;
        resetCtx(ox, w, h, null);
        drawIntoOff(ox, sil, f, w, h, sw, sh, R);
        ox.globalCompositeOperation = 'source-in';
        ox.fillStyle = '#000000';
        ox.fillRect(0, 0, w, h);
        ox.globalCompositeOperation = 'source-over';
        mx.drawImage(oneSil, 0, 0, w, h);
      }
      // Stamp opaque black silhouette onto emissive buffer
      ex.save();
      ex.setTransform(1, 0, 0, 1, 0, 0);
      ex.globalCompositeOperation = 'source-over';
      ex.globalAlpha = 1;
      ex.drawImage(maskCv, 0, 0, w, h);
      ex.restore();
    }

    // 4. WebGL 4-octave downsample + separable Gaussian blur + halation + soft-shoulder composite
    //    Pyramid stays locked to stage dimensions (sw, sh) so bloom width is resolution-invariant across RS.
    const st = ensureGlowGl(w, h, sw, sh, !!opts.force2D);
    if (st) {
      const gl = st.gl;
      const upload2D = (tex, cvSrc) => {
        gl.bindTexture(gl.TEXTURE_2D, tex);
        gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, cvSrc);
      };
      upload2D(st.tScene, sceneCv);
      upload2D(st.tEmissive, emCv);
      if (maskCv) upload2D(st.tMask, maskCv);

      gl.bindBuffer(gl.ARRAY_BUFFER, st.vbo);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);

      const L = st.levels;
      for (let i = 0; i < 4; i++) {
        const lv = L[i];
        // Downsample
        gl.useProgram(st.pDown);
        gl.activeTexture(gl.TEXTURE0);
        gl.bindTexture(gl.TEXTURE_2D, i === 0 ? st.tEmissive : L[i - 1].a.t);
        gl.uniform1i(st.uDown.uSrc, 0);
        const pw = i === 0 ? sw : L[i - 1].w;
        const ph = i === 0 ? sh : L[i - 1].h;
        gl.uniform2f(st.uDown.uPx, 1 / pw, 1 / ph);
        gl.bindFramebuffer(gl.FRAMEBUFFER, lv.a.fb);
        gl.viewport(0, 0, lv.w, lv.h);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        // Separable blur H then V (note: first downsample flips Y once via uv, blur preserves orientation,
        // wait: uv = aPos*0.5+0.5 samples texture bottom-to-top without flip, which keeps texture orientation identical!)
        gl.useProgram(st.pBlur);
        gl.uniform1i(st.uBlur.uSrc, 0);
        gl.bindTexture(gl.TEXTURE_2D, lv.a.t);
        gl.uniform2f(st.uBlur.uDir, 1 / lv.w, 0);
        gl.bindFramebuffer(gl.FRAMEBUFFER, lv.b.fb);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);

        gl.bindTexture(gl.TEXTURE_2D, lv.b.t);
        gl.uniform2f(st.uBlur.uDir, 0, 1 / lv.h);
        gl.bindFramebuffer(gl.FRAMEBUFFER, lv.a.fb);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }

      // Final composite to default framebuffer
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      gl.viewport(0, 0, w, h);
      gl.useProgram(st.pComp);

      gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, st.tScene);
      gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, maskCv ? st.tMask : st.tScene);
      for (let i = 0; i < 4; i++) {
        gl.activeTexture(gl.TEXTURE2 + i);
        gl.bindTexture(gl.TEXTURE_2D, L[i].a.t);
      }
      const U = st.uComp;
      gl.uniform1i(U.uScene, 0);
      gl.uniform1i(U.uMask, 1);
      gl.uniform1i(U.uB0, 2);
      gl.uniform1i(U.uB1, 3);
      gl.uniform1i(U.uB2, 4);
      gl.uniform1i(U.uB3, 5);
      gl.uniform4f(U.uWeights, wts[0], wts[1], wts[2], wts[3]);
      gl.uniform3f(U.uHaloColor, haloRgb[0], haloRgb[1], haloRgb[2]);
      gl.uniform2f(U.uRes, w, h);
      gl.uniform1f(U.uBloom, bloomAmt);
      gl.uniform1f(U.uHalo, halation);
      gl.uniform1f(U.uKnee, knee);
      gl.uniform1f(U.uCore, whiteCore);
      gl.uniform1f(U.uDither, dither);
      gl.uniform1f(U.uOccBloom, occludeBloom);
      gl.uniform1f(U.uHasMask, maskCv ? 1 : 0);
      gl.uniform1f(U.uSeedF, ((Math.round(f * 100) * 0.17 + seed * 3.13) % 997));
      gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      gl.activeTexture(gl.TEXTURE0);

      ctx.save();
      if (R !== 1) ctx.scale(1 / R, 1 / R);
      ctx.clearRect(x, y, w, h);
      ctx.drawImage(st.canvas, 0, 0, w, h, x, y, w, h);
      ctx.restore();
      return { backend: 'webgl', levels: 4 };
    }

    // 5. Pure CPU 4-octave pyramid fallback (`force2D` / `CHIAKI_CPU=1` / Node VM)
    const scImg = sx.getImageData(0, 0, w, h);
    const emImg = ex.getImageData(0, 0, w, h);
    const mData = maskCv ? maskCv.getContext('2d').getImageData(0, 0, w, h).data : null;
    const sd = scImg.data, ed = emImg.data;

    const emFloat = new Float32Array(w * h * 3);
    for (let i = 0, p = 0; i < ed.length; i += 4, p += 3) {
      emFloat[p] = ed[i] / 255;
      emFloat[p + 1] = ed[i + 1] / 255;
      emFloat[p + 2] = ed[i + 2] / 255;
    }

    const pyr = [];
    for (let i = 0; i < 4; i++) {
      const ds = 2 << i;
      const lw = Math.max(2, Math.ceil(sw / ds));
      const lh = Math.max(2, Math.ceil(sh / ds));
      const prev = i === 0 ? emFloat : pyr[i - 1].buf;
      const pw = i === 0 ? w : pyr[i - 1].w;
      const ph = i === 0 ? h : pyr[i - 1].h;
      const down = cpuDownsampleRGB(prev, pw, ph, lw, lh);
      pyr.push({ w: lw, h: lh, buf: cpuBlurRGB(down, lw, lh) });
    }

    const bSum = [0, 0, 0], b2 = [0, 0, 0], b3 = [0, 0, 0];
    const frameSalt = Math.imul(Math.round(f * 100), 2246822519) ^ Math.imul(seed | 0, 3266489917);
    for (let py = 0; py < h; py++) {
      const v = h > 1 ? py / (h - 1) : 0;
      for (let px = 0; px < w; px++) {
        const u = w > 1 ? px / (w - 1) : 0;
        bSum[0] = bSum[1] = bSum[2] = 0;
        b2[0] = b2[1] = b2[2] = 0;
        b3[0] = b3[1] = b3[2] = 0;
        sampleBilinearRGB(pyr[0].buf, pyr[0].w, pyr[0].h, u, v, bSum, wts[0]);
        sampleBilinearRGB(pyr[1].buf, pyr[1].w, pyr[1].h, u, v, bSum, wts[1]);
        sampleBilinearRGB(pyr[2].buf, pyr[2].w, pyr[2].h, u, v, b2, 1);
        sampleBilinearRGB(pyr[3].buf, pyr[3].w, pyr[3].h, u, v, b3, 1);
        bSum[0] += b2[0] * wts[2] + b3[0] * wts[3];
        bSum[1] += b2[1] * wts[2] + b3[1] * wts[3];
        bSum[2] += b2[2] * wts[2] + b3[2] * wts[3];

        const idx = (py * w + px) * 4;
        const shield = mData ? (1 - (mData[idx + 3] / 255) * occludeBloom) : 1;
        const addR = (bSum[0] * bloomAmt + (b2[0] * 0.35 + b3[0] * 1.35) * haloRgb[0] * halation) * shield;
        const addG = (bSum[1] * bloomAmt + (b2[1] * 0.35 + b3[1] * 1.35) * haloRgb[1] * halation) * shield;
        const addB = (bSum[2] * bloomAmt + (b2[2] * 0.35 + b3[2] * 1.35) * haloRgb[2] * halation) * shield;

        let cr = sd[idx] / 255 + addR;
        let cg = sd[idx + 1] / 255 + addG;
        let cb = sd[idx + 2] / 255 + addB;
        const lum = Math.max(cr, cg, cb);
        const core = Math.max(0, lum - 0.90) * whiteCore;
        cr = glowShoulder(cr + core, knee);
        cg = glowShoulder(cg + core, knee);
        cb = glowShoulder(cb + core, knee);

        const hVal = (hash32((Math.imul(py, 73856093) ^ Math.imul(px, 19349663) ^ frameSalt) | 0) / 4294967296 - 0.5) * (dither / 255);
        sd[idx] = Math.round(clamp(cr + hVal, 0, 1) * 255);
        sd[idx + 1] = Math.round(clamp(cg + hVal, 0, 1) * 255);
        sd[idx + 2] = Math.round(clamp(cb + hVal, 0, 1) * 255);
        sd[idx + 3] = Math.max(sd[idx + 3], Math.round(clamp(Math.max(addR, addG, addB), 0, 1) * 255));
      }
    }
    ctx.save();
    ctx.putImageData(scImg, x, y);
    ctx.restore();
    return { backend: 'cpu', levels: 4 };
  }

  // Helper for neon light bands clipped inside a character cel (`cel-anime-80s/demo/scenes2.js` `bustShot`)
  function celLightBands(ctx, celDraw, bandsDraw, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('celLightBands: ctx must be a 2D canvas context');
    if (typeof celDraw !== 'function' && !celDraw) throw err('celLightBands: celDraw is required');
    const R = rs();
    const sx0 = opts.x == null ? 0 : Math.round(+opts.x);
    const sy0 = opts.y == null ? 0 : Math.round(+opts.y);
    const sw = opts.w == null ? (R === 1 ? ctx.canvas.width - sx0 : Math.round(ctx.canvas.width / R) - sx0) : Math.round(+opts.w);
    const sh = opts.h == null ? (R === 1 ? ctx.canvas.height - sy0 : Math.round(ctx.canvas.height / R) - sy0) : Math.round(+opts.h);
    const x = R === 1 ? sx0 : Math.round(sx0 * R);
    const y = R === 1 ? sy0 : Math.round(sy0 * R);
    const w = R === 1 ? sw : (opts.w == null ? Math.max(1, ctx.canvas.width - x) : Math.max(1, Math.round(sw * R)));
    const h = R === 1 ? sh : (opts.h == null ? Math.max(1, ctx.canvas.height - y) : Math.max(1, Math.round(sh * R)));

    const celCv = getBuf('celBands', w, h, ctx);
    const cx = celCv.getContext('2d');
    resetCtx(cx, w, h, null);
    drawIntoOff(cx, celDraw, opts.f || 0, w, h, sw, sh, R);
    if (bandsDraw) {
      cx.save();
      cx.globalCompositeOperation = 'source-atop';
      drawIntoOff(cx, bandsDraw, opts.f || 0, w, h, sw, sh, R);
      cx.restore();
    }
    ctx.save();
    if (R !== 1) ctx.scale(1 / R, 1 / R);
    ctx.drawImage(celCv, x, y, w, h);
    ctx.restore();
    return celCv;
  }

  // ---- 2. fx.impact-cel (`cel-anime-80s/demo/scenes3.js` L247-290 + `lib/accents.js` `T3.impact`) ----
  function checkFlashCeiling(starts, fps, maxFlashesPerSec, allowStrobe, api) {
    if (allowStrobe || starts.length <= 1) return;
    const winFrames = fps;
    for (let i = 0; i < starts.length; i++) {
      let count = 1;
      for (let j = i + 1; j < starts.length; j++) {
        if (starts[j] - starts[i] < winFrames) count++;
      }
      if (count > maxFlashesPerSec) {
        throw err(`${api}: ${count} full-frame impact flashes within 1s exceeds house-style §6 limit (${maxFlashesPerSec}/s); space hits apart or pass { allowStrobe: true }`);
      }
    }
  }

  function impactCelAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('impactCelAt: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const dur = opts.dur == null ? 2 : Math.round(+opts.dur);
    if (!Number.isFinite(dur) || dur < 1 || (dur > 6 && !opts.allowLong)) {
      throw err('impactCelAt: dur must be 1..6 frames (pass { allowLong: true } to exceed 6)');
    }
    const maxFlashesPerSec = opts.maxFlashesPerSec == null ? 3 : +opts.maxFlashesPerSec;
    const starts = Array.isArray(opts.hits)
      ? opts.hits.map((v) => +v).sort((a, b) => a - b)
      : (opts.at != null ? [+opts.at] : [0]);
    if (!starts.length || starts.some((v) => !Number.isFinite(v))) {
      throw err('impactCelAt: pass a finite `at` frame or non-empty `hits` array');
    }
    checkFlashCeiling(starts, fps, maxFlashesPerSec, !!opts.allowStrobe, 'impactCelAt');

    const fi = Math.floor(f + 1e-6);
    for (let i = 0; i < starts.length; i++) {
      const s = starts[i];
      if (fi >= s && fi < s + dur) {
        return {
          active: true,
          after: false,
          localFrame: fi - s,
          dur,
          hitIndex: i,
          progress: (fi - s) / dur,
        };
      }
    }
    const last = starts[starts.length - 1];
    return {
      active: false,
      after: fi >= last + dur,
      localFrame: -1,
      dur,
      hitIndex: -1,
      progress: fi >= last + dur ? 1 : 0,
    };
  }

  function drawRadialSpeedLines(ctx, cx, cy, opts) {
    const RS = rs();
    const n = Math.max(8, Math.round(opts.lines == null ? 84 : +opts.lines));
    const r0 = opts.r0 == null ? 130 : +opts.r0;
    const r1 = opts.r1 == null ? Math.hypot(ctx.canvas.width / RS, ctx.canvas.height / RS) * 0.72 : +opts.r1;
    const lwRange = Array.isArray(opts.lineWidth) ? opts.lineWidth : [1.8, 5.2];
    const R = mulberry(Math.round((opts.seed == null ? 61 : +opts.seed) * 197 + (opts.localFrame || 0) * 53));

    ctx.save();
    ctx.fillStyle = opts.color || '#ff2a3a';
    ctx.strokeStyle = opts.color || '#ff2a3a';
    for (let i = 0; i < n; i++) {
      const a = (i / n) * TAU + (R() - 0.5) * (TAU / n) * 0.85;
      const ri = r0 * (0.78 + R() * 0.55);
      const ro = r1 * (0.82 + R() * 0.35);
      const halfW = (lwRange[0] + R() * (lwRange[1] - lwRange[0])) / Math.max(40, ro);
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(a) * ri, cy + Math.sin(a) * ri);
      ctx.lineTo(cx + Math.cos(a - halfW) * ro, cy + Math.sin(a - halfW) * ro);
      ctx.lineTo(cx + Math.cos(a + halfW) * ro, cy + Math.sin(a + halfW) * ro);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }

  function impactCel(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('impactCel: ctx must be a 2D canvas context');
    const R = rs();
    const st = impactCelAt(f, opts);
    const x = opts.x == null ? 0 : Math.round(+opts.x);
    const y = opts.y == null ? 0 : Math.round(+opts.y);
    const w = opts.w == null ? Math.round(ctx.canvas.width / R) - x : Math.round(+opts.w);
    const h = opts.h == null ? Math.round(ctx.canvas.height / R) - y : Math.round(+opts.h);

    // Optional delegation to `T3.impact` (`fx.impact` in `lib/accents.js`) when a DOM stage element is provided
    if (opts.stageEl && typeof T3.impact === 'function') {
      T3.impact(opts.stageEl, st.active ? (opts.impactKind || 'invert') : null);
    }

    if (!st.active) {
      const target = st.after ? opts.after : opts.before;
      if (target) {
        ctx.save();
        ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
        ctx.translate(x, y);
        drawInto(ctx, target, f, w, h);
        ctx.restore();
      }
      return st;
    }

    if (!opts.subject) throw err('impactCel: `subject` (canvas or draw callback) is required for silhouette impact frames');

    const flip = opts.alternate && (st.localFrame % 2 === 1);
    const darkGround = (opts.polarity !== 'light') ? !flip : flip;
    const bg = opts.bg || (darkGround ? '#0a0410' : '#f4f0ff');
    const fg = opts.fg || (darkGround ? '#ffffff' : '#0a0612');
    const lineCol = opts.lineColor || (darkGround ? '#ff2a3a' : '#0a0612');
    const cx = opts.cx == null ? x + w * 0.5 : +opts.cx;
    const cy = opts.cy == null ? y + h * 0.48 : +opts.cy;

    const pw = R === 1 ? w : Math.max(1, Math.round(w * R));
    const ph = R === 1 ? h : Math.max(1, Math.round(h * R));
    const silCv = getBuf('impactSil', pw, ph, ctx);
    const sx = silCv.getContext('2d');
    resetCtx(sx, pw, ph, null);
    drawIntoOff(sx, opts.subject, f, pw, ph, w, h, R);
    sx.globalCompositeOperation = 'source-in';
    sx.fillStyle = fg;
    sx.fillRect(0, 0, pw, ph);
    sx.globalCompositeOperation = 'source-over';

    ctx.save();
    ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();
    ctx.fillStyle = bg;
    ctx.fillRect(x, y, w, h);
    drawRadialSpeedLines(ctx, cx, cy, {
      lines: opts.lines,
      r0: opts.r0,
      r1: opts.r1,
      lineWidth: opts.lineWidth,
      color: lineCol,
      seed: opts.seed == null ? 61 : +opts.seed,
      localFrame: st.localFrame,
    });
    ctx.drawImage(silCv, x, y, w, h);
    ctx.restore();
    return st;
  }

  T3.fx = Object.freeze(Object.assign({}, prevFx, {
    glow,
    glowShoulder,
    celLightBands,
    impactCelAt,
    impactCel,
  }));

  if (registry && Array.isArray(registry.modules)) {
    registry.modules.push('glow');
  }
})();
