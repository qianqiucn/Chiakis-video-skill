/* lib/motion/glyphs.js — shared glyphs move between words; split-flap tile changes (motion library, releases R3 and R4)
 *
 * Library ids: type.glyphs, type.flap
 *   Index: references/motion-library.md; the rule is graphic-design §2, “One word turning into another”.
 *
 * API (defaults shown):
 *   T3.mv.glyphs(f, { at, dur = 12, from, to, measure, ease = 'snap', align = 'left', split = 'chars',
 *                    fadeOut = 0.4, fadeIn = 0.4 }) → { items: [{ text, x, o, kept, side, i }], width }
 *   measure(str) returns the drawn string's width in px; split is 'chars', 'words', or a global RegExp.
 *   LCS ties choose the leftmost pairing: when remaining lengths tie, advance through the old (`from`) list first.
 *   Items keep old indices; added items use old length + their new index, making keys unique and stable for this pair.
 *   T3.mv.flapAt(f, { at, from, to, dur = 6, stagger = 2, flips = 'direct', charset, align })
 *       → [{ i, top, bottom, flap, phase, squash }, …]
 *   T3.mv.flap(ctx, f, { at, from, to, dur = 6, stagger = 2, flips = 'direct', charset, align,
 *                        x = 0, y = 0, w = 72, h = 96, gap = 6, font, color = '#f4f6f8', bg = '#141418',
 *                        seam = 2, radius = 6 }) → tiles array
 *       type.flap (R4): split-flap display tiles split across the middle; first half folds old upper half down
 *       (squash 1 → 0, darkening), second half unfolds new lower half over old lower half (squash 0 → 1);
 *       'direct' flips straight to new, 'cycle' steps through charset (capped at 12 flips); unchanged tiles stay still.
 * Units: f frames (fractional allowed), x/y/w/h/gap/seam/radius px, o/squash 0..1.
 * Load order: engine.js, ez.js, moves.js, then this module (T3.mv is the shared move namespace).
 * Cost per frame at 1920 × 1080: < 1 ms on CPU for 4–12 tiles.
 * Source / approval: house tooling, 2026-11-28; written from the behaviour described in the spec, no lifted source.
 * Tests: assets/examples/motion/test_glyphs.mjs, assets/examples/motion/test_flap.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/glyphs.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV) throw err('engine.js and ez.js are required; load them before glyphs.js');
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('glyphs')) throw err('module "glyphs" is already registered; load lib/motion/glyphs.js only once');
  for (const name of ['glyphs', 'flapAt', 'flap']) if (name in MV) throw err(`T3.mv.${name} already exists; remove the conflicting definition before loading glyphs.js`);

  const clamp = (x) => Math.min(1, Math.max(0, x)), layouts = new WeakMap();
  const isRegExp = (x) => x instanceof RegExp || Object.prototype.toString.call(x) === '[object RegExp]';
  function splitText(text, split) {
    if (split === 'chars') return [...text];
    if (split === 'words') return text.match(/[\p{L}\p{N}]+|\s+|[^\p{L}\p{N}\s]/gu) || [];
    if (!isRegExp(split) || !split.global) throw err('split must be "chars", "words", or a global RegExp; add the g flag to custom patterns');
    const re = new RegExp(split.source, split.flags), out = [];
    let end = 0, match;
    while ((match = re.exec(text))) {
      if (!match[0].length) { re.lastIndex += text.codePointAt(re.lastIndex) > 0xffff ? 2 : 1; continue; }
      if (match.index > end) out.push(text.slice(end, match.index));
      out.push(match[0]); end = match.index + match[0].length;
    }
    if (end < text.length) out.push(text.slice(end));
    return out;
  }
  function makeLayout(from, to, split, align, measure) {
    let byMeasure = layouts.get(measure);
    if (!byMeasure) { byMeasure = new Map(); layouts.set(measure, byMeasure); }
    const sp = isRegExp(split) ? ['regexp', split.source, split.flags] : split;
    const key = JSON.stringify([from, to, sp, align]);
    if (byMeasure.has(key)) return byMeasure.get(key);
    const old = splitText(from, split), next = splitText(to, split), m = old.length, n = next.length;
    const dp = Array.from({ length: m + 1 }, () => new Uint32Array(n + 1));
    for (let i = m - 1; i >= 0; i--) for (let j = n - 1; j >= 0; j--) dp[i][j] = old[i] === next[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
    const pairs = [], pairedOld = new Set(), pairedNew = new Set();
    let i = 0, j = 0;
    while (i < m && j < n) {
      if (old[i] === next[j]) { pairs.push([i, j]); pairedOld.add(i); pairedNew.add(j); i++; j++; }
      else if (dp[i + 1][j] >= dp[i][j + 1]) i++;
      else j++;
    }
    const prefixes = (units) => units.map((_, ix) => width(units.slice(0, ix).join(''))).concat(width(units.join('')));
    const width = (s) => {
      const value = measure(s);
      if (!Number.isFinite(value)) throw err('measure(str) must return a finite width in px; check the caller’s font and measureText result');
      return value;
    };
    const oldX = prefixes(old), newX = prefixes(next), oldWidth = width(from), newWidth = width(to);
    const result = { old, next, pairs, pairedOld, pairedNew, oldX, newX, oldWidth, newWidth };
    byMeasure.set(key, result);
    return result;
  }
  function glyphs(f, o) {
    if (!o || o.at == null) throw err('T3.mv.glyphs(f, { at, from, to, measure, … }): at is required; give the change frame');
    if (typeof o.from !== 'string' || typeof o.to !== 'string') throw err('T3.mv.glyphs: from and to must be strings; pass the two displayed words');
    if (typeof o.measure !== 'function') throw err('T3.mv.glyphs: measure(str) is required; pass the caller’s font measurement function');
    const dur = o.dur == null ? 12 : o.dur, fadeOut = o.fadeOut == null ? 0.4 : o.fadeOut, fadeIn = o.fadeIn == null ? 0.4 : o.fadeIn;
    if (!(Number.isFinite(fadeOut) && fadeOut >= 0 && Number.isFinite(fadeIn) && fadeIn >= 0)) throw err('fadeOut and fadeIn must be finite and non-negative; pass normalized fade lengths');
    const align = o.align == null ? 'left' : o.align;
    if (!['left', 'center', 'right'].includes(align)) throw err('align must be "left", "center", or "right"; choose the line anchor');
    const split = o.split == null ? 'chars' : o.split;
    const layout = makeLayout(o.from, o.to, split, align, o.measure);
    let ease;
    try { ease = EZ.get(o.ease == null ? 'snap' : o.ease); }
    catch (e) { throw err(`ease must be accepted by T3.EZ.get; choose a library ease (${e.message})`); }
    const k = dur > 0 ? clamp((f - o.at) / dur) : (f >= o.at ? 1 : 0), e = ease(k), width = layout.oldWidth + (layout.newWidth - layout.oldWidth) * e;
    const offset = align === 'center' ? -width / 2 : align === 'right' ? -width : 0;
    const out = [], oldIndex = new Map(layout.pairs.map(([a, b]) => [a, b]));
    for (let oi = 0; oi < layout.old.length; oi++) {
      const ni = oldIndex.get(oi), kept = ni != null, text = layout.old[oi];
      const oldPos = layout.oldX[oi] + offset;
      if (kept) {
        const newPos = layout.newX[ni] + offset;
        out.push({ text, x: oldPos + (newPos - oldPos) * e, o: 1, kept: true, side: 'both', i: oi });
      } else {
        const oFade = fadeOut > 0 ? 1 - clamp(k / fadeOut) : (k <= 0 ? 1 : 0);
        out.push({ text, x: oldPos, o: oFade, kept: false, side: 'from', i: oi });
      }
    }
    for (let ni = 0; ni < layout.next.length; ni++) if (!layout.pairedNew.has(ni)) {
      const opacity = fadeIn > 0 ? clamp((k - (1 - fadeIn)) / fadeIn) : (k >= 1 ? 1 : 0);
      out.push({ text: layout.next[ni], x: layout.newX[ni] + offset, o: opacity, kept: false, side: 'to', i: layout.old.length + ni });
    }
    return { items: out, width };
  }

  // ---- R4 type.flap: split-flap mechanical tile change ------------------------------------------------------------
  const DEFAULT_CHARSET = ' 0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ.-:';
  const flapSeqCache = new Map();

  function padUnits(units, len, align) {
    if (units.length >= len) return units;
    const pad = Array(len - units.length).fill(' ');
    return align === 'right' ? pad.concat(units) : units.concat(pad);
  }

  function isDigitsOnly(a, b) {
    const t = (a + b).replace(/\s+/g, '');
    return t.length > 0 && /^\d+$/.test(t);
  }

  function flapSequence(oldCh, newCh, flips, charset) {
    if (oldCh === newCh) return [oldCh];
    if (flips === 'direct') return [oldCh, newCh];
    const cs = Array.isArray(charset) ? charset.map(String) : [...String(charset == null ? DEFAULT_CHARSET : charset)];
    if (cs.length < 2) throw err('T3.mv.flap: charset for flips="cycle" must contain at least 2 characters');
    const key = JSON.stringify([oldCh, newCh, cs.join('')]);
    let seq = flapSeqCache.get(key);
    if (seq) return seq;
    const i0 = cs.indexOf(oldCh), i1 = cs.indexOf(newCh), seqOut = [oldCh];
    if (i0 >= 0 && i1 >= 0) {
      let cur = i0;
      while (cur !== i1 && seqOut.length < 12) {
        cur = (cur + 1) % cs.length;
        seqOut.push(cs[cur]);
      }
      if (seqOut[seqOut.length - 1] !== newCh) seqOut.push(newCh);
    } else {
      const start = i0 >= 0 ? i0 : 0;
      for (let s = 1; s < Math.min(6, cs.length); s++) seqOut.push(cs[(start + s) % cs.length]);
      seqOut.push(newCh);
    }
    if (seqOut.length > 13) seqOut.splice(12, seqOut.length - 13);
    seqOut[seqOut.length - 1] = newCh;
    seq = Object.freeze(seqOut);
    if (flapSeqCache.size >= 512) flapSeqCache.clear();
    flapSeqCache.set(key, seq);
    return seq;
  }

  function flapAt(f, o) {
    if (!Number.isFinite(f)) throw err('T3.mv.flapAt(f, opts): f must be a finite frame number');
    if (!o || o.at == null || !Number.isFinite(o.at)) throw err('T3.mv.flapAt(f, { at, from, to, … }): finite at is required');
    if (typeof o.from !== 'string' || typeof o.to !== 'string') throw err('T3.mv.flapAt: from and to must be strings');
    const dur = o.dur == null ? 6 : o.dur, stagger = o.stagger == null ? 2 : o.stagger;
    if (!(Number.isFinite(dur) && dur > 0)) throw err('T3.mv.flapAt: dur must be a positive number of frames');
    if (!(Number.isFinite(stagger) && stagger >= 0)) throw err('T3.mv.flapAt: stagger must be a non-negative number of frames');
    const flips = o.flips == null ? 'direct' : o.flips;
    if (flips !== 'direct' && flips !== 'cycle') throw err('T3.mv.flapAt: flips must be "direct" or "cycle"');
    const align = o.align == null ? (isDigitsOnly(o.from, o.to) ? 'right' : 'left') : o.align;
    if (align !== 'left' && align !== 'right') throw err('T3.mv.flapAt: align must be "left" or "right"');

    const rawA = [...o.from], rawB = [...o.to], n = Math.max(rawA.length, rawB.length);
    const A = padUnits(rawA, n, align), B = padUnits(rawB, n, align), out = [];
    for (let i = 0; i < n; i++) {
      const c0 = A[i], c1 = B[i];
      if (c0 === c1) {
        out.push({ i, top: c0, bottom: c0, flap: null, phase: 'idle', squash: 1 });
        continue;
      }
      const seq = flapSequence(c0, c1, flips, o.charset), steps = seq.length - 1;
      const tStart = o.at + i * stagger, tEnd = tStart + steps * dur;
      if (f <= tStart) {
        out.push({ i, top: c0, bottom: c0, flap: null, phase: 'before', squash: 1 });
        continue;
      }
      if (f >= tEnd) {
        out.push({ i, top: c1, bottom: c1, flap: null, phase: 'after', squash: 1 });
        continue;
      }
      const elapsed = f - tStart;
      const stepIdx = Math.min(steps - 1, Math.floor(elapsed / dur));
      const u = clamp((elapsed - stepIdx * dur) / dur);
      const oldCh = seq[stepIdx], newCh = seq[stepIdx + 1];
      const c = Math.cos(Math.PI * u);
      if (u < 0.5) {
        out.push({ i, top: newCh, bottom: oldCh, flap: oldCh, phase: 'top', squash: Math.max(0, c) });
      } else {
        out.push({ i, top: newCh, bottom: oldCh, flap: newCh, phase: 'bottom', squash: Math.max(0, -c) });
      }
    }
    return out;
  }

  function roundedRectPath(ctx, x, y, w, h, r) {
    const rr = Math.max(0, Math.min(r, w / 2, h / 2));
    ctx.beginPath();
    if (rr <= 0) { ctx.rect(x, y, w, h); return; }
    ctx.moveTo(x + rr, y);
    ctx.arcTo(x + w, y, x + w, y + h, rr);
    ctx.arcTo(x + w, y + h, x, y + h, rr);
    ctx.arcTo(x, y + h, x, y, rr);
    ctx.arcTo(x, y, x + w, y, rr);
    ctx.closePath();
  }

  function flap(ctx, f, o) {
    if (!ctx || typeof ctx.save !== 'function' || typeof ctx.fillRect !== 'function') {
      throw err('T3.mv.flap(ctx, f, opts): ctx must be a 2D canvas context');
    }
    const tiles = flapAt(f, o);
    const x0 = o.x == null ? 0 : o.x, y0 = o.y == null ? 0 : o.y;
    const w = o.w == null ? 72 : o.w, h = o.h == null ? 96 : o.h;
    const gap = o.gap == null ? 6 : o.gap, seam = o.seam == null ? 2 : o.seam, radius = o.radius == null ? 6 : o.radius;
    if (![x0, y0, w, h, gap, seam, radius].every(Number.isFinite) || w <= 0 || h <= 0 || seam < 0 || radius < 0) {
      throw err('T3.mv.flap: x, y, w (>0), h (>0), gap, seam (>=0) and radius (>=0) must be finite numbers');
    }
    const bg = o.bg == null ? '#141418' : o.bg;
    const color = o.color == null ? '#f4f6f8' : o.color;
    const font = o.font || `700 ${Math.round(h * 0.68)}px Consolas, "Segoe UI", monospace`;
    const halfH = h / 2;

    const drawHalf = (tx, ty, isTop, ch, vScale, shade) => {
      if (vScale <= 1e-4) return;
      const midY = ty + halfH;
      ctx.save();
      roundedRectPath(ctx, tx, ty, w, h, radius);
      ctx.clip();
      ctx.translate(0, midY);
      ctx.scale(1, vScale);
      ctx.beginPath();
      ctx.rect(tx, isTop ? -halfH : 0, w, halfH);
      ctx.clip();
      ctx.fillStyle = bg;
      ctx.fillRect(tx, -halfH, w, h);
      if (ch && ch !== ' ') {
        ctx.fillStyle = color;
        ctx.font = font;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(ch, tx + w / 2, 0);
      }
      if (shade > 0.002) {
        ctx.fillStyle = `rgba(0,0,0,${Math.min(0.85, shade).toFixed(3)})`;
        ctx.fillRect(tx, isTop ? -halfH : 0, w, halfH);
      }
      ctx.restore();
    };

    ctx.save();
    for (let k = 0; k < tiles.length; k++) {
      const t = tiles[k], tx = x0 + k * (w + gap), ty = y0;
      drawHalf(tx, ty, true, t.top, 1, 0);
      drawHalf(tx, ty, false, t.bottom, 1, t.phase === 'bottom' ? 0.25 * (1 - t.squash) : 0);
      if (t.phase === 'top' && t.flap != null) {
        drawHalf(tx, ty, true, t.flap, t.squash, 0.55 * (1 - t.squash));
      } else if (t.phase === 'bottom' && t.flap != null) {
        drawHalf(tx, ty, false, t.flap, t.squash, 0.45 * (1 - t.squash));
      }
      if (seam > 0) {
        ctx.fillStyle = '#050508';
        ctx.fillRect(tx, ty + halfH - seam / 2, w, seam);
      }
    }
    ctx.restore();
    return tiles;
  }

  const next = Object.create(Object.getPrototypeOf(MV), Object.getOwnPropertyDescriptors(MV));
  for (const [name, fn] of Object.entries({ glyphs, flapAt, flap })) Object.defineProperty(next, name, { value: fn, enumerable: false });
  T3.mv = Object.freeze(next);
  (window.__T3_MOTION || (window.__T3_MOTION = { lib: 1, gsap: !!window.gsap, modules: [] })).modules.push('glyphs');
})();
