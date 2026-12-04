/* lib/motion/cards.js — accelerating flash-cut title cards, monochrome accent inversion, and 16th-note scramble digits (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: type.flash-card, fx.mono-invert, type.scramble
 *   Index: references/motion-library.md; flash restraint: references/house-style.md §6 (<= 3 full-frame flashes/flips per second by default).
 *
 * API (defaults shown):
 *   T3.type.flashCardAt(f, { at = 0, cards = [], texts = null, art = null, lengths = [9, 6, 4, 3], slam = [1.08, 1.02, 1.0],
 *                            jitterIn = [10, 14], jitterHold = [1, 3], seed = 1, fps, allowStrobe = false, maxFlashesPerSec = 3 } = {})
 *       type.flash-card lookup: pure schedule & frame state -> { active, index, localFrame, len, startFrame, endFrame,
 *       progress, kind, scale, jx, jy, inv, bg, fg, card, totalFrames }. Cut lengths step down 9 -> 6 -> 4 -> 3 f by default;
 *       scale slams 1.08 -> 1.02 -> 1.0 across the first 3 card frames; jx/jy are deterministic integer-pixel hash offsets
 *       (10..14 px on frames 0..1, 1..3 px thereafter). Enforces <= maxFlashesPerSec polarity flips/s unless allowStrobe: true.
 *   T3.type.flashCard(ctx, f, opts)
 *       type.flash-card draw: renders the active text or art card into (x = 0, y = 0, w, h), preserving ctx state.
 *   T3.fx.monoInvertAt(f, { at = null, hits = null, dur = 2, fps, allowStrobe = false, maxFlashesPerSec = 3, allowLong = false } = {})
 *       fx.mono-invert schedule -> { active, localFrame, dur, hitIndex, progress } over 1..6 f windows; enforces <= 3 hits/s by default.
 *   T3.fx.monoInvert(ctx, { src = null, color = '#d4162b', contrast = 5, amount = 1, x = 0, y = 0, w, h, force2D = false } = {})
 *       fx.mono-invert pass: grayscale -> contrast boost -> invert -> multiply accent colour (white -> black, black -> accent,
 *       never RGB invert cyan). Uses shared lazy offscreen WebGL shader with pixel-matched 2D LUT fallback.
 *   T3.mv.monoInvert(ctx, f, opts)
 *       Frame-driven wrapper applying monoInvert when monoInvertAt(f, opts).active is true.
 *   T3.type.scrambleAt(f, { text, at = 0, bpm, fps, locks = null, seed = 1, allChars = false,
 *                           charset = '0123456789#%/*+=<>?$&@ABCDEFXZ' } = {})
 *       type.scramble state: locks one digit per 16th note (beat length from T3_CONFIG.bpm unless passed); unlocked slots pick a
 *       deterministic glyph per frame with 3 ghost trails (alpha 0.85 / 0.30 / 0.14, dy -9% * k); locked slots bounce with
 *       dyNorm = -0.12 * exp(-14 * d) * cos(40 * d) where d is seconds since lock.
 *   T3.type.scramble(ctx, f, { text, x = 0, y = 0, size = 120, weight = 700, family = 'sans-serif', font = null,
 *                              color = '#e8eaf0', colorOf = null, align = 'left', tracking = -0.02, ...stateOpts })
 *       type.scramble draw: renders the rolling/locked characters and ghost trails onto ctx, returning { width, slots }.
 *   T3.type.steps(t, a = 0, b = 1, n = 4, ease = null)
 *       Stepped climb over [a, b] in n equal steps using cubic-bezier(0.7, 0, 0.2, 1) per step by default (or a T3.EZ ease).
 *
 * Units: f/at/dur/lengths in frames, x/y/w/h/size/jx/jy in px, contrast dimensionless, amount/progress 0..1, bpm beats/min.
 * Load order: engine.js, ez.js, moves.js, then this module.
 * Cost per frame at 1920 x 1080: flashCard ~0.5 ms; scramble ~0.4 ms; monoInvert ~1.4 ms (WebGL) / ~6.5 ms (2D LUT fallback).
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_cards.mjs, assets/examples/tools/test_r6_b1_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/cards.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV || typeof MV.arrive !== 'function') {
    throw err('engine.js, ez.js and moves.js are required; load them before cards.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('cards')) {
    throw err('module "cards" is already registered; load lib/motion/cards.js only once');
  }
  const prevType = T3.type || {};
  const prevFx = T3.fx || {};
  for (const k of ['flashCardAt', 'flashCard', 'scrambleAt', 'scramble', 'steps']) {
    if (k in prevType) throw err(`T3.type.${k} already exists; remove conflicting definition before loading cards.js`);
  }
  for (const k of ['monoInvertAt', 'monoInvert']) {
    if (k in prevFx) throw err(`T3.fx.${k} already exists; remove conflicting definition before loading cards.js`);
  }
  if ('monoInvert' in MV) throw err('T3.mv.monoInvert already exists; remove conflicting definition before loading cards.js');

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const rs = () => (window.T3 && T3.RS) || 1;
  const DEFAULT_GLYPHS = '0123456789#%/*+=<>?$&@ABCDEFXZ';
  const DEFAULT_LADDER = [9, 6, 4, 3];
  const TRAIL_ALPHAS = [0.85, 0.30, 0.14];

  function hash01(n) {
    const s = Math.sin(n * 127.1 + 311.7) * 43758.5453123;
    return s - Math.floor(s);
  }

  function resolveFps(fpsOpt) {
    const v = fpsOpt ?? (window.T3_CONFIG && window.T3_CONFIG.fps) ?? T3.FPS ?? 24;
    if (!Number.isFinite(v) || v <= 0) throw err('fps must be a positive finite number');
    return v;
  }

  function parseColorRGB(col, api) {
    if (Array.isArray(col) && col.length >= 3) {
      return [clamp(+col[0], 0, 255), clamp(+col[1], 0, 255), clamp(+col[2], 0, 255)];
    }
    const s = String(col || '').trim();
    let m;
    if ((m = /^#([0-9a-f]{3})$/i.exec(s))) {
      const h = m[1];
      return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)];
    }
    if ((m = /^#([0-9a-f]{6})$/i.exec(s))) {
      const h = m[1];
      return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
    }
    if ((m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(s))) {
      return [clamp(+m[1], 0, 255), clamp(+m[2], 0, 255), clamp(+m[3], 0, 255)];
    }
    throw err(`${api}: unsupported color "${col}"; pass #RGB, #RRGGBB, rgb(r,g,b), or [r,g,b]`);
  }

  function relLuma(rgb) {
    return (0.2126 * rgb[0] + 0.7152 * rgb[1] + 0.0722 * rgb[2]) / 255;
  }

  function enforceRateCeiling(eventFrames, fps, maxPerSec, allowStrobe, api) {
    if (allowStrobe) return;
    const cap = maxPerSec == null ? 3 : maxPerSec;
    if (!Number.isFinite(cap) || cap < 1) throw err(`${api}: maxFlashesPerSec must be >= 1`);
    const sorted = eventFrames.slice().sort((a, b) => a - b);
    for (let i = 0; i < sorted.length; i++) {
      let count = 1;
      for (let j = i + 1; j < sorted.length && sorted[j] - sorted[i] < fps - 1e-6; j++) count++;
      if (count > cap) {
        throw err(`${api}: ${count} full-frame flashes/polarity flips within 1s (${fps}f) exceeds house-style §6 default limit (${cap}/s); space events apart or pass allowStrobe: true for a declared strobe exception`);
      }
    }
  }

  // ---- Shared lazy offscreen 2D WebGL quad helper on window.__T3_MOTION._gl2d ----
  function getSharedGl2D() {
    if (!registry) return null;
    if (registry.force2D || window.CHIAKI_CPU === 1 || window.CHIAKI_CPU === '1') return null;
    if (typeof location !== 'undefined' && /[?&]cpu2d=1\b/.test(location.search || '')) return null;
    let state = registry._gl2d;
    if (state && state.disabled) return null;
    if (state && state.gl && !state.gl.isContextLost()) return state;
    if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
    const canvas = document.createElement('canvas');
    if (canvas.__mock) return null;
    canvas.width = 64;
    canvas.height = 64;
    let gl = null;
    try {
      gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
    } catch { gl = null; }
    if (!gl) {
      registry._gl2d = { disabled: true };
      return null;
    }
    const vsSrc = 'attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); gl_Position = vec4(aPos, 0.0, 1.0); }';
    const vs = gl.createShader(gl.VERTEX_SHADER);
    gl.shaderSource(vs, vsSrc);
    gl.compileShader(vs);
    if (!gl.getShaderParameter(vs, gl.COMPILE_STATUS)) {
      registry._gl2d = { disabled: true };
      return null;
    }
    const vbo = gl.createBuffer();
    gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
    gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
    const tex = gl.createTexture();
    gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);

    state = {
      canvas,
      gl,
      vs,
      vbo,
      tex,
      programs: new Map(),
      compile(key, fsSrc) {
        if (this.programs.has(key)) return this.programs.get(key);
        const g = this.gl;
        const fs = g.createShader(g.FRAGMENT_SHADER);
        g.shaderSource(fs, fsSrc);
        g.compileShader(fs);
        if (!g.getShaderParameter(fs, g.COMPILE_STATUS)) {
          g.deleteShader(fs);
          return null;
        }
        const prog = g.createProgram();
        g.attachShader(prog, this.vs);
        g.attachShader(prog, fs);
        g.linkProgram(prog);
        if (!g.getProgramParameter(prog, g.LINK_STATUS)) {
          g.deleteProgram(prog);
          g.deleteShader(fs);
          return null;
        }
        const entry = { prog, aPos: g.getAttribLocation(prog, 'aPos'), uniforms: new Map() };
        this.programs.set(key, entry);
        return entry;
      },
      uLoc(entry, name) {
        if (!entry.uniforms.has(name)) entry.uniforms.set(name, this.gl.getUniformLocation(entry.prog, name));
        return entry.uniforms.get(name);
      },
    };
    canvas.addEventListener('webglcontextlost', () => { state.programs.clear(); }, false);
    registry._gl2d = state;
    return state;
  }

  function makeScratchCanvas(w, h, refCtx) {
    const doc = (refCtx && refCtx.canvas && refCtx.canvas.ownerDocument)
      || (typeof document !== 'undefined' ? document : null);
    if (doc && typeof doc.createElement === 'function') {
      const c = doc.createElement('canvas');
      c.width = w;
      c.height = h;
      return c;
    }
    if (typeof OffscreenCanvas !== 'undefined') return new OffscreenCanvas(w, h);
    throw err('no HTMLCanvasElement or OffscreenCanvas available');
  }

  let scratch2D = null;
  function getScratch2D(w, h, refCtx) {
    const isMock = !!(refCtx && refCtx.canvas && refCtx.canvas.__mock);
    if (!scratch2D || scratch2D.isMock !== isMock) {
      scratch2D = { isMock, cv: makeScratchCanvas(w, h, refCtx) };
    }
    if (scratch2D.cv.width !== w) scratch2D.cv.width = w;
    if (scratch2D.cv.height !== h) scratch2D.cv.height = h;
    return scratch2D.cv;
  }

  // ---- 1. type.flash-card ----
  function normalizeCardList(opts, api) {
    let raw = opts.cards;
    if ((!raw || !raw.length) && Array.isArray(opts.texts) && opts.texts.length) {
      raw = [];
      const arts = Array.isArray(opts.art) ? opts.art : (opts.art ? [opts.art] : []);
      for (let i = 0; i < opts.texts.length; i++) {
        raw.push({ kind: 'text', text: String(opts.texts[i]) });
        if (arts.length && i < opts.texts.length - 1) {
          const a = arts[i % arts.length];
          raw.push(typeof a === 'function' ? { kind: 'art', draw: a } : Object.assign({ kind: 'art' }, a));
        }
      }
    }
    if (!Array.isArray(raw) || raw.length === 0) {
      throw err(`${api}: pass a non-empty cards array (or texts array)`);
    }
    const ladder = Array.isArray(opts.lengths) && opts.lengths.length ? opts.lengths : DEFAULT_LADDER;
    return raw.map((item, idx) => {
      const baseLen = ladder[Math.min(idx, ladder.length - 1)];
      let c;
      if (typeof item === 'string') c = { kind: 'text', text: item };
      else if (typeof item === 'function') c = { kind: 'art', draw: item };
      else if (item && typeof item === 'object') c = Object.assign({}, item);
      else throw err(`${api}: cards[${idx}] must be a string, draw function, or card object`);
      if (!c.kind) c.kind = (c.draw || c.src) && c.text == null ? 'art' : 'text';
      const len = c.len == null ? baseLen : c.len;
      if (!Number.isFinite(len) || len < 1) throw err(`${api}: card[${idx}] length must be >= 1 frame`);
      // Default dark/crimson palette avoids >3/s light<->dark full-frame polarity strobes out of the box
      const bg = c.bg || (idx % 2 === 0 ? '#0a0a0c' : '#1b161c');
      const fg = c.fg || (idx % 3 === 1 ? '#d4162b' : '#f2efe8');
      return Object.assign(c, { len: Math.round(len), bg, fg, inv: !!c.inv });
    });
  }

  function intBandJitter(frameInt, rangeOrAmp, seed, salt) {
    let lo, hi;
    if (Array.isArray(rangeOrAmp)) {
      lo = Math.min(+rangeOrAmp[0], +rangeOrAmp[1]);
      hi = Math.max(+rangeOrAmp[0], +rangeOrAmp[1]);
    } else {
      const a = Math.abs(+rangeOrAmp);
      lo = Math.max(0, Math.round(a * 0.75));
      hi = Math.round(a);
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) return [0, 0];
    const magX = Math.round(lo + hash01(frameInt * 7.13 + seed * 3.7 + salt) * (hi - lo));
    const magY = Math.round(lo + hash01(frameInt * 3.31 + seed * 5.9 + salt + 19) * (hi - lo));
    const sx = hash01(frameInt * 11.7 + seed * 1.9 + salt + 3) < 0.5 ? -1 : 1;
    const sy = hash01(frameInt * 17.3 + seed * 2.3 + salt + 9) < 0.5 ? -1 : 1;
    return [sx * magX, sy * magY];
  }

  function flashCardAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('flashCardAt: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const at = opts.at == null ? 0 : opts.at;
    if (!Number.isFinite(at)) throw err('flashCardAt: at must be a finite frame number');
    const cards = normalizeCardList(opts, 'flashCardAt');
    const slam = Array.isArray(opts.slam) && opts.slam.length >= 3 ? opts.slam : [1.08, 1.02, 1.0];
    const jitterIn = opts.jitterIn == null ? [10, 14] : opts.jitterIn;
    const jitterHold = opts.jitterHold == null ? [1, 3] : opts.jitterHold;
    const seed = opts.seed == null ? 1 : +opts.seed;

    // Build schedule & check full-frame polarity flip rate (luma swing >= 0.45 or explicit inv toggle)
    let cursor = at;
    const spans = [];
    const flipFrames = [];
    let prevPol = null;
    for (let i = 0; i < cards.length; i++) {
      const c = cards[i];
      const effBg = c.inv ? c.fg : c.bg;
      const lum = relLuma(parseColorRGB(effBg, 'flashCardAt'));
      const pol = lum >= 0.5 ? 1 : 0;
      if (prevPol !== null && pol !== prevPol) flipFrames.push(cursor);
      else if (c.inv) flipFrames.push(cursor);
      prevPol = pol;
      spans.push({ start: cursor, end: cursor + c.len, card: c });
      cursor += c.len;
    }
    enforceRateCeiling(flipFrames, fps, opts.maxFlashesPerSec, !!opts.allowStrobe, 'flashCardAt');

    const totalFrames = cursor - at;
    if (f < at - 1e-6 || f >= cursor - 1e-6) {
      return {
        active: false, index: -1, localFrame: -1, len: 0,
        startFrame: at, endFrame: cursor, progress: f < at ? 0 : 1,
        kind: null, scale: 1, jx: 0, jy: 0, inv: false, bg: null, fg: null, card: null, totalFrames,
      };
    }

    let idx = spans.length - 1;
    for (let i = 0; i < spans.length; i++) {
      if (f >= spans[i].start - 1e-6 && f < spans[i].end - 1e-6) { idx = i; break; }
    }
    const sp = spans[idx];
    const c = sp.card;
    const lf = Math.max(0, Math.floor(f - sp.start + 1e-6));
    const scale = lf === 0 ? +slam[0] : lf === 1 ? +slam[1] : +slam[2];
    const fInt = Math.floor(f + 1e-6);
    const [jx, jy] = intBandJitter(fInt, lf < 2 ? jitterIn : jitterHold, seed, idx * 13);
    const bg = c.inv ? c.fg : c.bg;
    const fg = c.inv ? c.bg : c.fg;
    return {
      active: true,
      index: idx,
      localFrame: lf,
      len: c.len,
      startFrame: sp.start,
      endFrame: sp.end,
      progress: clamp((f - sp.start) / Math.max(1, c.len)),
      kind: c.kind,
      scale,
      jx,
      jy,
      inv: c.inv,
      bg,
      fg,
      card: c,
      totalFrames,
    };
  }

  function flashCard(ctx, f, opts = {}) {
    if (!ctx || typeof ctx.save !== 'function') throw err('flashCard: ctx must be a 2D canvas context');
    const st = flashCardAt(f, opts);
    if (!st.active) return st;
    const R = rs();
    const x = opts.x == null ? 0 : +opts.x;
    const y = opts.y == null ? 0 : +opts.y;
    const w = opts.w == null ? ctx.canvas.width / R : +opts.w;
    const h = opts.h == null ? ctx.canvas.height / R : +opts.h;
    const c = st.card;

    ctx.save();
    ctx.beginPath();
    ctx.rect(x, y, w, h);
    ctx.clip();
    ctx.fillStyle = st.bg;
    ctx.fillRect(x, y, w, h);

    if (st.kind === 'art') {
      ctx.save();
      ctx.translate(x + st.jx, y + st.jy);
      if (typeof c.draw === 'function') {
        c.draw(ctx, Object.assign({ x: 0, y: 0, w, h }, st));
      } else if (c.src) {
        const sw = c.src.naturalWidth || c.src.width || w;
        const sh = c.src.naturalHeight || c.src.height || h;
        const sc = Math.max(w / Math.max(1, sw), h / Math.max(1, sh)) * st.scale;
        ctx.drawImage(c.src, (w - sw * sc) * 0.5, (h - sh * sc) * 0.5, sw * sc, sh * sc);
      }
      ctx.restore();
    } else {
      const txt = String(c.text == null ? '' : c.text);
      const size = c.size == null ? Math.round(Math.min(w, h) * 0.52) : +c.size;
      const weight = c.weight == null ? 900 : c.weight;
      const family = c.family || opts.family || 'serif';
      const font = c.font || `${weight} ${size}px ${family}`;
      const tx = c.x == null ? x + w * 0.5 : x + c.x;
      const ty = c.y == null ? y + h * 0.5 : y + c.y;
      ctx.save();
      ctx.translate(tx + st.jx, ty + st.jy);
      ctx.scale(st.scale, st.scale);
      ctx.font = font;
      ctx.fillStyle = st.fg;
      if (c.vertical) {
        const chars = [...txt];
        const lead = c.lead == null ? 1.0 : +c.lead;
        const totalH = chars.length * size * lead;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'alphabetic';
        for (let i = 0; i < chars.length; i++) {
          const ch = chars[i];
          const gx = -size * 0.5;
          const gy = -totalH * 0.5 + i * size * lead + size * 0.84;
          if ('。，、'.includes(ch)) ctx.fillText(ch, gx + size * 0.55, gy - size * 0.55);
          else ctx.fillText(ch, gx, gy);
        }
      } else {
        ctx.textAlign = c.align || 'center';
        ctx.textBaseline = c.baseline || 'middle';
        ctx.fillText(txt, 0, 0);
      }
      ctx.restore();
      if (c.rule) {
        const rk = EZ.at(st.localFrame, 0, Math.min(3, st.len), 'power3.out');
        ctx.fillStyle = c.ruleColor || st.fg;
        ctx.fillRect(x, y + h * 0.84, w * 0.78 * rk, Math.max(4, Math.round(h * 0.013)));
      }
    }
    ctx.restore();
    return st;
  }

  // ---- 2. fx.mono-invert ----
  const MONO_FS = [
    'precision mediump float;',
    'varying vec2 vUv;',
    'uniform sampler2D uTex;',
    'uniform vec3 uAccent;',
    'uniform float uContrast;',
    'uniform float uAmount;',
    'void main() {',
    '  vec4 s = texture2D(uTex, vUv);',
    '  float l = dot(s.rgb, vec3(0.2126, 0.7152, 0.0722));',
    '  float c = clamp((l - 0.5) * uContrast + 0.5, 0.0, 1.0);',
    '  float inv = 1.0 - c;',
    '  vec3 m = uAccent * inv;',
    '  gl_FragColor = vec4(mix(s.rgb, m, uAmount), s.a);',
    '}',
  ].join('\n');

  function monoInvertAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('monoInvertAt: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const dur = opts.dur == null ? 2 : Math.round(+opts.dur);
    if (!Number.isFinite(dur) || dur < 1 || (dur > 6 && !opts.allowLong)) {
      throw err('monoInvertAt: dur must be in 1..6 frames (pass allowLong: true only if longer is intended)');
    }
    let list;
    if (Array.isArray(opts.hits)) list = opts.hits.slice();
    else if (opts.at != null) list = [opts.at];
    else list = [];
    const starts = list.map((h, i) => {
      const s = typeof h === 'number' ? h : (h && h.at);
      const d = (typeof h === 'object' && h && h.dur != null) ? Math.round(+h.dur) : dur;
      if (!Number.isFinite(s)) throw err(`monoInvertAt: hits[${i}] must be a frame number or { at, dur }`);
      if (!Number.isFinite(d) || d < 1 || (d > 6 && !opts.allowLong)) {
        throw err(`monoInvertAt: hits[${i}].dur must be in 1..6 frames`);
      }
      return { at: s, dur: d };
    });
    // Each inversion window creates at most 2 polarity transitions (entry + exit); rate-check hit starts against <= 3/s
    enforceRateCeiling(starts.map((s) => s.at), fps, opts.maxFlashesPerSec, !!opts.allowStrobe, 'monoInvertAt');

    for (let i = 0; i < starts.length; i++) {
      const s = starts[i];
      if (f >= s.at - 1e-6 && f < s.at + s.dur - 1e-6) {
        const lf = Math.max(0, Math.floor(f - s.at + 1e-6));
        return { active: true, localFrame: lf, dur: s.dur, hitIndex: i, progress: clamp((f - s.at) / s.dur) };
      }
    }
    return { active: false, localFrame: -1, dur, hitIndex: -1, progress: 0 };
  }

  function monoInvert(ctx, opts = {}) {
    if (!ctx || !ctx.canvas || typeof ctx.save !== 'function') {
      throw err('monoInvert: ctx must be a 2D canvas context');
    }
    const R = rs();
    const sx0 = opts.x == null ? 0 : +opts.x;
    const sy0 = opts.y == null ? 0 : +opts.y;
    const sw = opts.w == null ? Math.round(ctx.canvas.width / R) - sx0 : +opts.w;
    const sh = opts.h == null ? Math.round(ctx.canvas.height / R) - sy0 : +opts.h;
    const x = Math.round(sx0 * R);
    const y = Math.round(sy0 * R);
    const w = Math.round(sw * R);
    const h = Math.round(sh * R);
    if (!(w > 0 && h > 0)) throw err('monoInvert: w and h must be > 0');
    const contrast = opts.contrast == null ? 5 : +opts.contrast;
    if (!Number.isFinite(contrast) || contrast <= 0) throw err('monoInvert: contrast must be > 0');
    const amount = opts.amount == null ? 1 : clamp(+opts.amount, 0, 1);
    const rgb = parseColorRGB(opts.color == null ? '#d4162b' : opts.color, 'monoInvert');
    const src = opts.src || null;

    if (amount <= 0) {
      if (src) {
        ctx.save();
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.drawImage(src, x, y, w, h);
        ctx.restore();
      }
      return;
    }

    const glState = opts.force2D ? null : getSharedGl2D();
    if (glState && !(ctx.canvas && ctx.canvas.__mock)) {
      const prog = glState.compile('monoInvert', MONO_FS);
      if (prog) {
        const gl = glState.gl;
        if (glState.canvas.width !== w) glState.canvas.width = w;
        if (glState.canvas.height !== h) glState.canvas.height = h;
        let texSrc = src;
        if (!texSrc || x !== 0 || y !== 0 || (texSrc.width || texSrc.naturalWidth) !== w || (texSrc.height || texSrc.naturalHeight) !== h) {
          const sc = getScratch2D(w, h, ctx);
          const sx = sc.getContext('2d');
          sx.setTransform(1, 0, 0, 1, 0, 0);
          sx.clearRect(0, 0, w, h);
          if (src) sx.drawImage(src, 0, 0, w, h);
          else sx.drawImage(ctx.canvas, x, y, w, h, 0, 0, w, h);
          texSrc = sc;
        }
        gl.viewport(0, 0, w, h);
        gl.useProgram(prog.prog);
        gl.bindTexture(gl.TEXTURE_2D, glState.tex);
        gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
        gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, texSrc);
        gl.uniform1i(glState.uLoc(prog, 'uTex'), 0);
        gl.uniform3f(glState.uLoc(prog, 'uAccent'), rgb[0] / 255, rgb[1] / 255, rgb[2] / 255);
        gl.uniform1f(glState.uLoc(prog, 'uContrast'), contrast);
        gl.uniform1f(glState.uLoc(prog, 'uAmount'), amount);
        gl.bindBuffer(gl.ARRAY_BUFFER, glState.vbo);
        gl.enableVertexAttribArray(prog.aPos);
        gl.vertexAttribPointer(prog.aPos, 2, gl.FLOAT, false, 0, 0);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
        if (!gl.isContextLost()) {
          ctx.save();
          ctx.setTransform(1, 0, 0, 1, 0, 0);
          ctx.globalCompositeOperation = 'copy';
          ctx.drawImage(glState.canvas, x, y, w, h);
          ctx.restore();
          return;
        }
      }
    }

    // 2D CPU LUT fallback (works identically in Node mockCanvas and CHIAKI_CPU=1)
    let readCtx = ctx;
    let rx = x, ry = y;
    if (src) {
      const sc = getScratch2D(w, h, ctx);
      const sx = sc.getContext('2d');
      sx.setTransform(1, 0, 0, 1, 0, 0);
      sx.clearRect(0, 0, w, h);
      sx.drawImage(src, 0, 0, w, h);
      readCtx = sx;
      rx = 0; ry = 0;
    }
    const img = readCtx.getImageData(rx, ry, w, h);
    const d = img.data;
    const keep = 1 - amount;
    const ar = rgb[0], ag = rgb[1], ab = rgb[2];
    for (let i = 0; i < d.length; i += 4) {
      const sr = d[i], sg = d[i + 1], sb = d[i + 2];
      const l = (0.2126 * sr + 0.7152 * sg + 0.0722 * sb) / 255;
      const inv = 1 - clamp((l - 0.5) * contrast + 0.5, 0, 1);
      const mr = ar * inv, mg = ag * inv, mb = ab * inv;
      if (amount >= 0.9999) {
        d[i] = Math.round(mr);
        d[i + 1] = Math.round(mg);
        d[i + 2] = Math.round(mb);
      } else {
        d[i] = Math.round(sr * keep + mr * amount);
        d[i + 1] = Math.round(sg * keep + mg * amount);
        d[i + 2] = Math.round(sb * keep + mb * amount);
      }
    }
    ctx.putImageData(img, x, y);
  }

  function mvMonoInvert(ctx, f, opts = {}) {
    const st = monoInvertAt(f, opts);
    if (st.active) monoInvert(ctx, opts);
    else if (opts.src) {
      const R = rs();
      const sx0 = opts.x == null ? 0 : +opts.x;
      const sy0 = opts.y == null ? 0 : +opts.y;
      const sw = opts.w == null ? ctx.canvas.width / R - sx0 : +opts.w;
      const sh = opts.h == null ? ctx.canvas.height / R - sy0 : +opts.h;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.drawImage(opts.src, sx0 * R, sy0 * R, sw * R, sh * R);
      ctx.restore();
    }
    return st;
  }

  // ---- 3. type.scramble + steps(t, a, b, n) ----
  function swissCubic(u) {
    // cubic-bezier(0.7, 0, 0.2, 1) from swiss-motion/demo/ease.js
    if (u <= 0) return 0;
    if (u >= 1) return 1;
    let lo = 0, hi = 1, s = u;
    for (let i = 0; i < 28; i++) {
      const om = 1 - s;
      const bx = 3 * om * om * s * 0.7 + 3 * om * s * s * 0.2 + s * s * s;
      if (Math.abs(bx - u) < 1e-6) break;
      if (bx < u) lo = s; else hi = s;
      s = 0.5 * (lo + hi);
    }
    const om = 1 - s;
    return 3 * om * s * s + s * s * s;
  }

  function steps(t, a = 0, b = 1, n = 4, ease = null) {
    if (!Number.isFinite(t) || !Number.isFinite(a) || !Number.isFinite(b) || b <= a) {
      throw err('steps: t, a, and b (b > a) must be finite numbers');
    }
    const count = Math.round(+n);
    if (!Number.isFinite(count) || count < 1) throw err('steps: n must be an integer >= 1');
    const easeFn = ease == null ? swissCubic : (typeof ease === 'function' ? ease : EZ.get(ease));
    const u = clamp((t - a) / (b - a), 0, 1);
    const p = u * count;
    const i = Math.floor(p);
    if (i >= count) return 1;
    return (i + easeFn(p - i)) / count;
  }

  function scrambleAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('scrambleAt: f must be a finite frame number');
    if (opts.text == null) throw err('scrambleAt: text is required');
    const chars = [...String(opts.text)];
    const fps = resolveFps(opts.fps);
    const at = opts.at == null ? 0 : +opts.at;
    if (!Number.isFinite(at)) throw err('scrambleAt: at must be a finite frame number');
    const seed = opts.seed == null ? 1 : +opts.seed;
    const charset = String(opts.charset || DEFAULT_GLYPHS);
    if (!charset.length) throw err('scrambleAt: charset must be non-empty');

    const hasDigits = chars.some((c) => /[0-9]/.test(c));
    const shouldRoll = (ch) => (opts.allChars ? !/^\s$/.test(ch) : (hasDigits ? /[0-9]/.test(ch) : !/^\s$/.test(ch)));

    let lockFrames;
    if (Array.isArray(opts.locks) && opts.locks.length) {
      lockFrames = chars.map((_, i) => +opts.locks[Math.min(i, opts.locks.length - 1)]);
    } else {
      const bpm = opts.bpm ?? (window.T3_CONFIG && window.T3_CONFIG.bpm);
      if (!Number.isFinite(bpm) || bpm <= 0) {
        throw err('scrambleAt: bpm is required (set window.T3_CONFIG.bpm or pass { bpm } so each digit locks on a 16th note)');
      }
      const sixteenthFrames = (15 / bpm) * fps;
      lockFrames = new Array(chars.length);
      let slotIdx = 0;
      for (let i = 0; i < chars.length; i++) {
        if (shouldRoll(chars[i])) {
          slotIdx++;
          lockFrames[i] = at + slotIdx * sixteenthFrames;
        } else {
          // Non-rolling punctuation appears as soon as the surrounding slot locks (or at first slot)
          lockFrames[i] = at + Math.max(1, slotIdx) * sixteenthFrames;
        }
      }
    }

    const fi = Math.floor(f + 1e-6);
    const slots = chars.map((ch, i) => {
      const lk = lockFrames[i];
      const rolls = shouldRoll(ch);
      if (f < at - 1e-6) {
        return { index: i, target: ch, char: ch, visible: false, locked: false, lockFrame: lk, dyNorm: 0, alpha: 0, trails: [] };
      }
      if (f < lk - 1e-6) {
        if (!rolls) {
          return { index: i, target: ch, char: ch, visible: false, locked: false, lockFrame: lk, dyNorm: 0, alpha: 0, trails: [] };
        }
        const gIdx = Math.floor(hash01(fi * 13.7 + i * 91.3 + seed * 17.1) * charset.length) % charset.length;
        const gch = charset[gIdx];
        const trails = TRAIL_ALPHAS.map((a, k) => ({ char: gch, alpha: a, dyNorm: -0.09 * k }));
        return { index: i, target: ch, char: gch, visible: true, locked: false, lockFrame: lk, dyNorm: 0, alpha: TRAIL_ALPHAS[0], trails };
      }
      const d = Math.max(0, (f - lk) / fps);
      const dyNorm = d < 0.35 ? -0.12 * Math.exp(-14 * d) * Math.cos(40 * d) : 0;
      const alpha = clamp(d * 30 + 0.4, 0, 1);
      return { index: i, target: ch, char: ch, visible: true, locked: true, lockFrame: lk, dyNorm, alpha, trails: [] };
    });

    const allLocked = slots.every((s) => s.locked || !s.visible && f >= at);
    return { slots, lockFrames, allLocked: slots.every((s) => f >= s.lockFrame - 1e-6), fps, at };
  }

  function scramble(ctx, f, opts = {}) {
    if (!ctx || typeof ctx.save !== 'function') throw err('scramble: ctx must be a 2D canvas context');
    const st = scrambleAt(f, opts);
    const size = opts.size == null ? 120 : +opts.size;
    if (!Number.isFinite(size) || size <= 0) throw err('scramble: size must be > 0');
    const x = opts.x == null ? 0 : +opts.x;
    const y = opts.y == null ? 0 : +opts.y;
    const weight = opts.weight == null ? 700 : opts.weight;
    const family = opts.family || 'sans-serif';
    const fontStr = opts.font || `${weight} ${size}px ${family}`;
    const tracking = opts.tracking == null ? -0.02 : +opts.tracking;
    const color = opts.color || '#e8eaf0';
    const colorOf = typeof opts.colorOf === 'function' ? opts.colorOf : null;
    const align = opts.align || 'left';

    ctx.save();
    ctx.font = fontStr;
    ctx.textAlign = 'left';
    ctx.textBaseline = opts.baseline || 'alphabetic';

    const widths = st.slots.map((s) => ctx.measureText(s.target).width);
    const trackPx = tracking * size;
    const advances = widths.map((w) => w + trackPx);
    const totalW = advances.length ? advances.reduce((a, b) => a + b, 0) - trackPx : 0;
    let cx = align === 'center' ? x - totalW * 0.5 : align === 'right' ? x - totalW : x;
    const baseAlpha = ctx.globalAlpha;

    for (let i = 0; i < st.slots.length; i++) {
      const slot = st.slots[i];
      if (slot.visible) {
        ctx.fillStyle = colorOf ? colorOf(i, slot) : color;
        if (!slot.locked && slot.trails.length) {
          const gw = ctx.measureText(slot.char).width;
          const gx = cx + (widths[i] - gw) * 0.5;
          for (let k = 0; k < slot.trails.length; k++) {
            const tr = slot.trails[k];
            ctx.globalAlpha = baseAlpha * tr.alpha;
            ctx.fillText(tr.char, gx, y + tr.dyNorm * size);
          }
        } else {
          ctx.globalAlpha = baseAlpha * slot.alpha;
          ctx.fillText(slot.char, cx, y + slot.dyNorm * size);
        }
      }
      cx += advances[i];
    }
    ctx.restore();
    return { width: totalW, slots: st.slots, lockFrames: st.lockFrames, allLocked: st.allLocked };
  }

  const nextType = Object.create(Object.getPrototypeOf(prevType), Object.getOwnPropertyDescriptors(prevType));
  nextType.flashCardAt = flashCardAt;
  nextType.flashCard = flashCard;
  nextType.scrambleAt = scrambleAt;
  nextType.scramble = scramble;
  nextType.steps = steps;
  T3.type = Object.freeze(nextType);

  const nextFx = Object.create(Object.getPrototypeOf(prevFx), Object.getOwnPropertyDescriptors(prevFx));
  nextFx.monoInvertAt = monoInvertAt;
  nextFx.monoInvert = monoInvert;
  T3.fx = Object.freeze(nextFx);

  const nextMv = Object.create(Object.getPrototypeOf(MV), Object.getOwnPropertyDescriptors(MV));
  Object.defineProperty(nextMv, 'monoInvert', { value: mvMonoInvert, enumerable: false });
  T3.mv = Object.freeze(nextMv);

  if (registry && Array.isArray(registry.modules)) registry.modules.push('cards');
})();
