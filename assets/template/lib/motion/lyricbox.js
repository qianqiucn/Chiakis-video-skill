/* lib/motion/lyricbox.js — world-object lyric box with shot-key ground flip, hide spans, and blur/lightbar line reveals (motion library, release R5)
 *
 * Library ids: type.lyric-box
 *   Index: references/motion-library.md; rules: references/graphic-design.md §2 «Lyrics» («designed lyric box»),
 *   references/style-grammar.md §3d.
 *
 * API (defaults shown):
 *   T3.type.lyricBox(ctx, f, {
 *     box: { x, y, w, h }, size, fonts: { a, b }, tracking = 0,
 *     lines: [{ text, at, end, font = 'a', reveal }],
 *     key = 'dark',                                    // [{ at, ground: 'dark'|'light' }] or (f) => 'dark'|'light'
 *     ink = { dark: '#f4f1ea', light: '#121212' },
 *     hide = [],                                       // [[f0, f1], ...] inclusive 1-f hard-cut hide windows
 *     reveal = 'blur',                                 // 'blur' (charDur=10, charStagger=2, blur0=8, 'power2.out')
 *                                                      // or 'lightbar' (barDur=10 centre-out clip + 6-f bar fade)
 *     drawBox = null,                                  // optional (ctx, { ground, o, f }) => void, skipped when hidden
 *   })
 *       type.lyric-box: draws the caller's custom ornament frame (`drawBox`) and renders code-point-split lyrics
 *       inside `box`, flipping ink colour in 1 f on `key`, cutting cleanly in 1 f between consecutive lines, and
 *       yielding the screen completely during `hide` intervals.
 *   T3.type.lyricBoxAt(f, opts) -> { visible, ground, lineIndex, text, chars: [{ ch, x, o, blur }], bar: { on, half, o } }
 *       Pure frame state (touches no canvas) for probes, tests, and DOM overlays (`x` uses `opts.measure(str)` when
 *       supplied, else `null`).
 *
 * Units: f frames (fractional allowed), x/y/w/h/size/tracking/blur/half px, o 0..1.
 * Load order: engine.js, ez.js, then this module.
 * Cost per frame at 1920 x 1080: ~0.1-1.5 ms on 2D canvas (per-glyph filter blur only while a line is sharpening).
 * Source / approval: house tooling for style-grammar §3d, 2026-11-29; written from the spec, no lifted source.
 * Tests: assets/examples/motion/test_lyricbox.mjs, assets/examples/tools/test_motion_r5_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/lyricbox.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ;
  if (!T3 || !EZ) {
    throw err('engine.js and ez.js are required; load them before lyricbox.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('lyricbox')) {
    throw err('module "lyricbox" is already registered; load lib/motion/lyricbox.js only once');
  }
  const TYPE = T3.type || {};
  for (const name of ['lyricBox', 'lyricBoxAt']) {
    if (name in TYPE) throw err(`T3.type.${name} already exists; remove the conflicting definition before loading lyricbox.js`);
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const rs = () => (window.T3 && T3.RS) || 1;
  const rpx = (v) => (window.T3 && T3.rs ? T3.rs(v) : v * rs());
  const DEFAULT_INK = Object.freeze({ dark: '#f4f1ea', light: '#121212' });

  function resolveFontCss(spec, size) {
    const s = String(spec || '').trim();
    if (!s) throw err('font specification must be a non-empty CSS font string');
    if (/\b\d+(?:\.\d+)?px\b/i.test(s)) return s;
    const m = /^((?:(?:italic|oblique|normal|bold|bolder|lighter|\d{3})\s+)*)(.+)$/i.exec(s);
    const prefix = m ? m[1] : '';
    const family = m ? m[2] : s;
    return `${prefix}${size}px ${family}`;
  }

  function validateAndNormalise(f, o, api) {
    if (!Number.isFinite(f)) throw err(`${api}: f must be a finite frame number`);
    if (!o || typeof o !== 'object') throw err(`${api}: opts object is required`);
    const b = o.box;
    if (!b || typeof b !== 'object' || ![b.x, b.y, b.w, b.h].every(Number.isFinite) || b.w <= 0 || b.h <= 0) {
      throw err(`${api}: opts.box must be { x, y, w (>0), h (>0) } in px`);
    }
    const size = o.size;
    if (!Number.isFinite(size) || size <= 0) throw err(`${api}: opts.size must be a positive finite px number`);
    const tracking = o.tracking == null ? 0 : o.tracking;
    if (!Number.isFinite(tracking)) throw err(`${api}: tracking must be a finite px number`);

    const fonts = o.fonts;
    if (!fonts || typeof fonts !== 'object' || typeof fonts.a !== 'string' || !fonts.a.trim()) {
      throw err(`${api}: opts.fonts must provide at least { a: '<css font>' }`);
    }

    const defaultReveal = o.reveal == null ? 'blur' : o.reveal;
    if (defaultReveal !== 'blur' && defaultReveal !== 'lightbar') {
      throw err(`${api}: reveal must be "blur" or "lightbar"`);
    }

    if (!Array.isArray(o.lines)) throw err(`${api}: opts.lines must be an array of { text, at, end?, font?, reveal? }`);
    const lines = [];
    for (let i = 0; i < o.lines.length; i++) {
      const ln = o.lines[i];
      if (!ln || typeof ln !== 'object' || typeof ln.text !== 'string' || !Number.isFinite(ln.at)) {
        throw err(`${api}: lines[${i}] requires string text and finite at frame`);
      }
      if (i > 0 && ln.at < o.lines[i - 1].at) {
        throw err(`${api}: lines must be sorted in non-decreasing order of at (lines[${i}].at < lines[${i - 1}].at)`);
      }
      if (ln.end != null && (!Number.isFinite(ln.end) || ln.end < ln.at)) {
        throw err(`${api}: lines[${i}].end must be >= at`);
      }
      const fKey = ln.font == null ? 'a' : ln.font;
      if (typeof fonts[fKey] !== 'string' || !fonts[fKey].trim()) {
        throw err(`${api}: lines[${i}] references missing font key "${fKey}" in opts.fonts`);
      }
      const rev = ln.reveal == null ? defaultReveal : ln.reveal;
      if (rev !== 'blur' && rev !== 'lightbar') {
        throw err(`${api}: lines[${i}].reveal must be "blur" or "lightbar"`);
      }
      lines.push({ text: ln.text, at: ln.at, end: ln.end, fontKey: fKey, fontCss: resolveFontCss(fonts[fKey], size), reveal: rev });
    }

    // Resolve ground ('dark' | 'light') at frame f
    let ground = 'dark';
    if (o.key == null || o.key === 'dark' || o.key === 'light') {
      ground = o.key || 'dark';
    } else if (typeof o.key === 'function') {
      ground = o.key(f);
      if (ground !== 'dark' && ground !== 'light') {
        throw err(`${api}: opts.key(f) must return "dark" or "light", got "${ground}"`);
      }
    } else if (Array.isArray(o.key)) {
      if (!o.key.length) throw err(`${api}: opts.key array must not be empty`);
      for (let i = 0; i < o.key.length; i++) {
        const k = o.key[i];
        if (!k || !Number.isFinite(k.at) || (k.ground !== 'dark' && k.ground !== 'light')) {
          throw err(`${api}: key[${i}] requires finite at and ground ("dark" | "light")`);
        }
        if (i > 0 && k.at < o.key[i - 1].at) {
          throw err(`${api}: key entries must be sorted by ascending at`);
        }
      }
      ground = o.key[0].ground;
      for (let i = 0; i < o.key.length; i++) {
        if (f >= o.key[i].at) ground = o.key[i].ground;
        else break;
      }
    } else {
      throw err(`${api}: opts.key must be [{ at, ground }] or a function (f) => "dark"|"light"`);
    }

    const hide = o.hide == null ? [] : o.hide;
    if (!Array.isArray(hide)) throw err(`${api}: opts.hide must be an array of [f0, f1] pairs`);
    let hidden = false;
    for (let i = 0; i < hide.length; i++) {
      const pair = hide[i];
      if (!Array.isArray(pair) || pair.length < 2 || !Number.isFinite(pair[0]) || !Number.isFinite(pair[1]) || pair[1] < pair[0]) {
        throw err(`${api}: hide[${i}] must be [f0, f1] with finite f0 <= f1`);
      }
      if (f >= pair[0] && f <= pair[1]) hidden = true;
    }

    const inkObj = o.ink == null ? DEFAULT_INK : o.ink;
    if (!inkObj || typeof inkObj !== 'object' || !inkObj.dark || !inkObj.light) {
      throw err(`${api}: opts.ink must provide { dark, light } colours`);
    }

    const charDur = o.charDur == null ? 10 : o.charDur;
    const charStagger = o.charStagger == null ? 2 : o.charStagger;
    const blur0 = o.blur0 == null ? 8 : o.blur0;
    const barDur = o.barDur == null ? 10 : o.barDur;
    const barFade = o.barFade == null ? 6 : o.barFade;
    if (![charDur, charStagger, blur0, barDur, barFade].every(Number.isFinite) || charDur <= 0 || charStagger < 0 || blur0 < 0 || barDur <= 0 || barFade <= 0) {
      throw err(`${api}: charDur (>0), charStagger (>=0), blur0 (>=0), barDur (>0), and barFade (>0) must be finite`);
    }

    if (o.measure != null && typeof o.measure !== 'function') {
      throw err(`${api}: opts.measure must be a function (str) => widthPx when provided`);
    }
    if (o.drawBox != null && typeof o.drawBox !== 'function') {
      throw err(`${api}: opts.drawBox must be a function when provided`);
    }

    return {
      box: b, size, tracking, lines, ground, visible: !hidden, ink: inkObj,
      charDur, charStagger, blur0, barDur, barFade,
      measure: o.measure || null, drawBox: o.drawBox || null,
    };
  }

  function computeState(f, v, measureFn) {
    if (!v.visible) {
      return {
        visible: false,
        ground: v.ground,
        lineIndex: -1,
        text: '',
        chars: [],
        bar: { on: false, half: 0, o: 0 },
      };
    }

    let lineIndex = -1;
    for (let i = 0; i < v.lines.length; i++) {
      const ln = v.lines[i];
      const nextAt = i + 1 < v.lines.length ? v.lines[i + 1].at : Infinity;
      const endF = ln.end == null ? nextAt : Math.min(ln.end, nextAt);
      if (f >= ln.at && f < endF) {
        lineIndex = i;
        break;
      }
    }

    if (lineIndex < 0) {
      return {
        visible: true,
        ground: v.ground,
        lineIndex: -1,
        text: '',
        chars: [],
        bar: { on: false, half: 0, o: 0 },
      };
    }

    const ln = v.lines[lineIndex];
    const codepoints = Array.from(ln.text);
    let xs = null;
    if (measureFn) {
      const widths = codepoints.map((ch) => {
        const w = +measureFn(ch, ln.fontCss, v.size);
        return Number.isFinite(w) && w >= 0 ? w : v.size;
      });
      const totalW = widths.reduce((a, b) => a + b, 0) + v.tracking * Math.max(0, codepoints.length - 1);
      let curX = v.box.x + (v.box.w - totalW) * 0.5;
      xs = [];
      for (let i = 0; i < codepoints.length; i++) {
        xs.push(+curX.toFixed(3));
        curX += widths[i] + v.tracking;
      }
    }

    let bar = { on: false, half: 0, o: 0 };
    const chars = [];

    if (ln.reveal === 'blur') {
      for (let i = 0; i < codepoints.length; i++) {
        const p = EZ.at(f, ln.at + i * v.charStagger, v.charDur, 'power2.out');
        chars.push({
          ch: codepoints[i],
          x: xs ? xs[i] : null,
          o: +clamp(p, 0, 1).toFixed(6),
          blur: +(v.blur0 * (1 - clamp(p, 0, 1))).toFixed(4),
        });
      }
    } else {
      const df = f - ln.at;
      const pBar = EZ.at(f, ln.at, v.barDur, 'power2.out');
      const half = +(v.box.w * 0.5 * clamp(pBar, 0, 1)).toFixed(4);
      let barO = 0, barOn = false;
      if (df >= 0 && df <= v.barDur) {
        barO = 1;
        barOn = true;
      } else if (df > v.barDur && df < v.barDur + v.barFade) {
        barO = +(1 - EZ.at(f, ln.at + v.barDur, v.barFade, 'power2.out')).toFixed(6);
        barOn = barO > 0.001;
      }
      bar = { on: barOn, half, o: barO };
      for (let i = 0; i < codepoints.length; i++) {
        chars.push({
          ch: codepoints[i],
          x: xs ? xs[i] : null,
          o: df >= 0 ? 1 : 0,
          blur: 0,
        });
      }
    }

    return {
      visible: true,
      ground: v.ground,
      lineIndex,
      text: ln.text,
      chars,
      bar,
    };
  }

  function lyricBoxAt(f, opts) {
    const v = validateAndNormalise(f, opts, 'T3.type.lyricBoxAt');
    return computeState(f, v, v.measure);
  }

  function lyricBox(ctx, f, opts) {
    if (!ctx || !ctx.canvas || typeof ctx.save !== 'function') {
      throw err('T3.type.lyricBox(ctx, f, opts): ctx must be a 2D canvas rendering context');
    }
    const v = validateAndNormalise(f, opts, 'T3.type.lyricBox');
    if (!v.visible) return;

    ctx.save();
    if (v.drawBox) {
      ctx.save();
      v.drawBox(ctx, { ground: v.ground, o: 1, f });
      ctx.restore();
    }

    // Find active line first so ctx.font can be configured accurately before measureText
    let activeLine = null;
    for (let i = 0; i < v.lines.length; i++) {
      const ln = v.lines[i];
      const nextAt = i + 1 < v.lines.length ? v.lines[i + 1].at : Infinity;
      const endF = ln.end == null ? nextAt : Math.min(ln.end, nextAt);
      if (f >= ln.at && f < endF) { activeLine = ln; break; }
    }
    if (!activeLine) {
      ctx.restore();
      return;
    }

    ctx.font = activeLine.fontCss;
    const measureCtx = v.measure || ((str) => ctx.measureText(str).width);
    const st = computeState(f, v, measureCtx);
    const inkColor = v.ground === 'light' ? v.ink.light : v.ink.dark;
    const midX = v.box.x + v.box.w * 0.5;
    const midY = v.box.y + v.box.h * 0.5;
    const baseAlpha = ctx.globalAlpha;

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = inkColor;

    if (activeLine.reveal === 'lightbar') {
      if (st.bar.half > 0.25) {
        ctx.save();
        ctx.beginPath();
        ctx.rect(midX - st.bar.half, v.box.y, st.bar.half * 2, v.box.h);
        ctx.clip();
        ctx.filter = 'none';
        for (const ch of st.chars) {
          if (ch.o <= 0.002 || ch.x == null) continue;
          ctx.globalAlpha = baseAlpha * ch.o;
          ctx.fillText(ch.ch, ch.x, midY);
        }
        ctx.restore();
      }
      if (st.bar.on && st.bar.o > 0.001) {
        const halfSpan = Math.max(2, st.bar.half);
        const barH = Math.max(2, Math.round(v.size * 0.08));
        ctx.save();
        ctx.filter = 'none';
        ctx.globalAlpha = baseAlpha * st.bar.o;
        ctx.fillStyle = v.ground === 'light' ? '#121212' : '#ffffff';
        ctx.fillRect(midX - halfSpan, midY - barH * 0.5, halfSpan * 2, barH);
        ctx.restore();
      }
    } else {
      ctx.save();
      // Allow slight padding around box for Gaussian blur fringe while keeping text anchored inside box
      const pad = v.blur0 * 2 + 4;
      ctx.beginPath();
      ctx.rect(v.box.x - pad, v.box.y - pad, v.box.w + pad * 2, v.box.h + pad * 2);
      ctx.clip();
      for (const ch of st.chars) {
        if (ch.o <= 0.002 || ch.x == null) continue;
        ctx.globalAlpha = baseAlpha * ch.o;
        ctx.filter = ch.blur > 0.06 ? `blur(${rpx(ch.blur).toFixed(2)}px)` : 'none';
        ctx.fillText(ch.ch, ch.x, midY);
      }
      ctx.restore();
    }

    ctx.restore();
  }

  const nextType = Object.create(Object.getPrototypeOf(TYPE), Object.getOwnPropertyDescriptors(TYPE));
  for (const [name, fn] of Object.entries({ lyricBox, lyricBoxAt })) {
    Object.defineProperty(nextType, name, { value: fn, enumerable: true });
  }
  T3.type = Object.freeze(nextType);
  (window.__T3_MOTION || (window.__T3_MOTION = { lib: 1, gsap: !!window.gsap, modules: [] })).modules.push('lyricbox');
})();
