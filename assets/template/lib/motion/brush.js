/* lib/motion/brush.js — diagonal dry-brush stroke wipe transition built on T3.mv.field.strokes (motion library, release R5)
 *
 * Library ids: trans.brush
 *   Index: references/motion-library.md; rules: references/style-grammar.md §3d.
 *
 * API (defaults shown):
 *   T3.mv.brush(ctx, f, { at, dur = 12, from, to, angle = -35, strokes = 6, width = 'auto',
 *                         bristle = 0.35, cover = 0.8, cutAt = 0.5, ink = '#0b0b10',
 *                         seed = 1, ease = 'power2.inOut', x = 0, y = 0, w, h })
 *       trans.brush: sweeps `strokes` wide overlapping dry-brush strokes along `angle` degrees (built atop
 *       reveal.js's `T3.mv.field.strokes`), each with a full blunt-rounded start (`起笔`), mostly solid belly with
 *       sparse short hair splits, frayed side flanks, and a drying splayed tail (`收笔`), darkening where adjacent
 *       strokes overlap and carrying +-6-10 % low-frequency sumi wash + paper grain. Covers `from` up to calibrated
 *       peak `cover` (+-0.05) at `k = cutAt`, switches the underlying plate to `to`, then lifts stroke tails off
 *       toward the far corner. Exact `from` at `f <= at`; exact `to` (zero ink) at `f >= at + dur`.
 *   T3.mv.brushAt(f, opts) -> { phase: 'in' | 'out' | 'off', p, coverage }
 *       Pure state at frame `f` for probes and tests; `coverage` is estimated on a cached 1/8-scale grid.
 *
 * Units: f frames (fractional allowed), x/y/w/h/width px, angle degrees, bristle/cover/cutAt 0..1.
 * Load order: engine.js, ez.js, moves.js, reveal.js, then this module.
 * Cost per frame at 1920 x 1080: ~6 ms on CPU after one-time per-seed stroke/bristle bake (~28 ms).
 * Source / approval: house tooling for style-grammar §3d, 2026-11-29; written from the spec, no lifted source.
 * Tests: assets/examples/motion/test_brush.mjs, assets/examples/tools/test_motion_r5_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/brush.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV || typeof MV.arrive !== 'function' || !MV.field || typeof MV.field.strokes !== 'function') {
    throw err('engine.js, ez.js, moves.js, and reveal.js (T3.mv.field.strokes) are required; load them before brush.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('brush')) {
    throw err('module "brush" is already registered; load lib/motion/brush.js only once');
  }
  for (const name of ['brush', 'brushAt']) {
    if (name in MV) throw err(`T3.mv.${name} already exists; remove the conflicting definition before loading brush.js`);
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const mix = (a, b, t) => a + (b - a) * t;
  const smooth = (t) => { const u = clamp(t, 0, 1); return u * u * (3 - 2 * u); };
  const rs = () => (window.T3 && T3.RS) || 1;
  const DEG = Math.PI / 180;
  const TIME_SOFT = 0.024;

  function easeOf(name, api) {
    try { return EZ.get(name == null ? 'power2.inOut' : name); }
    catch (e) { throw err(`${api}: unknown ease; pass a name accepted by T3.EZ.get (${e.message})`); }
  }

  function hash32(x) {
    let h = (x | 0) ^ 0x9e3779b9;
    h = Math.imul(h ^ (h >>> 16), 0x85ebca6b);
    h = Math.imul(h ^ (h >>> 13), 0xc2b2ae35);
    return (h ^ (h >>> 16)) >>> 0;
  }

  function rand01(seedInt, idx) {
    return hash32((seedInt ^ Math.imul(idx + 1, 0x27d4eb2d)) | 0) / 4294967296;
  }

  function valNoise1(x, seedInt) {
    const ix = Math.floor(x), fx = x - ix;
    const u = fx * fx * (3 - 2 * fx);
    const a = (hash32((Math.imul(ix, 374761393) + seedInt) | 0) & 0xffff) / 32767.5 - 1;
    const b = (hash32((Math.imul(ix + 1, 374761393) + seedInt) | 0) & 0xffff) / 32767.5 - 1;
    return a + (b - a) * u;
  }

  function valNoise2(x, y, seedInt) {
    const ix = Math.floor(x), iy = Math.floor(y);
    const fx = x - ix, fy = y - iy;
    const ux = fx * fx * (3 - 2 * fx), uy = fy * fy * (3 - 2 * fy);
    const r0 = (Math.imul(iy, 668265263) + seedInt) | 0;
    const r1 = (Math.imul(iy + 1, 668265263) + seedInt) | 0;
    const x0 = Math.imul(ix, 374761393) | 0, x1 = Math.imul(ix + 1, 374761393) | 0;
    const v00 = (hash32((x0 + r0) | 0) & 0xffff) / 32767.5 - 1;
    const v10 = (hash32((x1 + r0) | 0) & 0xffff) / 32767.5 - 1;
    const v01 = (hash32((x0 + r1) | 0) & 0xffff) / 32767.5 - 1;
    const v11 = (hash32((x1 + r1) | 0) & 0xffff) / 32767.5 - 1;
    return (v00 + (v10 - v00) * ux) * (1 - uy) + (v01 + (v11 - v01) * ux) * uy;
  }

  function parseColor(col) {
    const s = String(col || '#0b0b10').trim();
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
    throw err(`invalid ink colour "${col}"`);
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

  function validateOpts(f, o, api, needImages) {
    if (!Number.isFinite(f)) throw err(`${api}: f must be a finite frame number`);
    if (!o || typeof o !== 'object' || !Number.isFinite(o.at)) {
      throw err(`${api}: opts.at is required and must be a finite frame`);
    }
    const dur = o.dur == null ? 12 : o.dur;
    const angle = o.angle == null ? -35 : o.angle;
    const strokes = o.strokes == null ? 6 : o.strokes;
    const width = o.width == null ? 'auto' : o.width;
    const bristle = o.bristle == null ? 0.35 : o.bristle;
    const cover = o.cover == null ? 0.8 : o.cover;
    const cutAt = o.cutAt == null ? 0.5 : o.cutAt;
    const ink = o.ink == null ? '#0b0b10' : o.ink;
    const seed = o.seed == null ? 1 : o.seed;
    if (!Number.isFinite(dur) || dur <= 0) throw err(`${api}: dur must be > 0`);
    if (!Number.isFinite(angle)) throw err(`${api}: angle must be a finite degree number`);
    if (!Number.isFinite(strokes) || strokes < 1 || Math.round(strokes) !== strokes) {
      throw err(`${api}: strokes must be a positive integer`);
    }
    if (width !== 'auto' && (!Number.isFinite(width) || width <= 0)) {
      throw err(`${api}: width must be 'auto' or a positive finite px number`);
    }
    if (!Number.isFinite(bristle) || bristle < 0 || bristle > 1) throw err(`${api}: bristle must be in [0, 1]`);
    if (!Number.isFinite(cover) || cover <= 0 || cover > 1) throw err(`${api}: cover must be in (0, 1]`);
    if (!Number.isFinite(cutAt) || cutAt <= 0 || cutAt >= 1) throw err(`${api}: cutAt must be in (0, 1)`);
    if (!Number.isFinite(seed)) throw err(`${api}: seed must be a finite number`);
    const inkRgb = parseColor(ink);
    const easeFn = easeOf(o.ease == null ? 'power2.inOut' : o.ease, api);
    if (needImages && (!o.from || !o.to)) {
      throw err(`${api}: opts.from and opts.to sources are required`);
    }
    return {
      at: o.at, dur, angle, strokes, width, bristle, cover, cutAt, ink, inkRgb, seed, easeFn,
    };
  }

  // Exact linear clipping of ray `p(u) = u * U + nVal * N` against `[0, w] x [0, h]`
  function clipChordU(nVal, ux, uy, nx, ny, w, h) {
    let t0 = -1e9, t1 = 1e9;
    const x0 = nVal * nx, y0 = nVal * ny;
    if (Math.abs(ux) > 1e-8) {
      const a = (0 - x0) / ux, b = (w - x0) / ux;
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
    } else if (x0 < 0 || x0 > w) return null;
    if (Math.abs(uy) > 1e-8) {
      const a = (0 - y0) / uy, b = (h - y0) / uy;
      t0 = Math.max(t0, Math.min(a, b));
      t1 = Math.min(t1, Math.max(a, b));
    } else if (y0 < 0 || y0 > h) return null;
    return t1 >= t0 ? [t0, t1] : null;
  }

  // ---- Coarse 1/8-res field + auto-calibrated dry-brush threshold (shared by brushAt and full-res brush) -----------
  const coarseCache = new Map();
  const covMemo = new Map();
  const fullBakeCache = new Map();

  function buildStrokeFields(w, h, v, seedInt, R = 1) {
    const rad = v.angle * DEG, ux = Math.cos(rad), uy = Math.sin(rad);
    const nx = -uy, ny = ux;
    const corners = [[0, 0], [w, 0], [0, h], [w, h]];
    let uMin = Infinity, uMax = -Infinity, nMin = Infinity, nMax = -Infinity;
    for (const [cx, cy] of corners) {
      const pu = cx * ux + cy * uy, pn = cx * nx + cy * ny;
      if (pu < uMin) uMin = pu;
      if (pu > uMax) uMax = pu;
      if (pn < nMin) nMin = pn;
      if (pn > nMax) nMax = pn;
    }
    const diag = Math.hypot(w, h);
    const spanN = Math.max(1, nMax - nMin);
    const stepN = spanN / v.strokes;
    // Wide strokes overlapping adjacent neighbours by ~16-22 % so all 6 strokes and their dark overlap seams read clearly
    const strokeW = v.width === 'auto' ? stepN * 1.22 : v.width * R;
    const halfW = strokeW * 0.5;
    const wristBow = (rand01(seedInt, 907) - 0.5) * 0.12 * stepN;

    const perStroke = [];
    for (let i = 0; i < v.strokes; i++) {
      const edgeWeight = (i === 0 || i === v.strokes - 1) ? 0.20 : 1.0;
      const nBase = nMin + (i + 0.5) * stepN + (rand01(seedInt, i * 17 + 3) - 0.5) * 0.05 * stepN * edgeWeight;
      const bowAmp = wristBow + (rand01(seedInt, i * 31 + 9) - 0.5) * 0.035 * stepN;
      const sAmp = (rand01(seedInt, i * 53 + 7) - 0.5) * 0.025 * stepN;

      // Find visible chord `[cIn, cOut]` of this stroke band across the canvas
      let cIn = Infinity, cOut = -Infinity;
      for (const frac of [-0.68, -0.34, 0, 0.34, 0.68]) {
        const hit = clipChordU(nBase + frac * halfW, ux, uy, nx, ny, w, h);
        if (hit) {
          if (hit[0] < cIn) cIn = hit[0];
          if (hit[1] > cOut) cOut = hit[1];
        }
      }
      if (!(cOut > cIn)) { cIn = uMin; cOut = uMax; }
      const chordLen = Math.max(strokeW * 1.4, cOut - cIn);

      // Stagger rounded start (`起笔`) inside incoming edge on interior strokes so blunt brush heads are clearly visible
      const isOuter = i === 0 || i === v.strokes - 1;
      const startInset = isOuter
        ? -0.03 - rand01(seedInt, i * 61 + 5) * 0.03
        : (i % 2 === 1 ? 0.055 : 0.015) + (rand01(seedInt, i * 61 + 5) - 0.4) * 0.05;
      const endOutset = 0.04 + rand01(seedInt, i * 71 + 13) * 0.14;
      const uStart = cIn + startInset * chordLen;
      const uEnd = cOut + endOutset * chordLen;
      const len = Math.max(strokeW * 1.2, uEnd - uStart);

      const pts = [];
      const segs = 6;
      for (let k = 0; k <= segs; k++) {
        const q = k / segs;
        const uCur = uStart + len * q;
        const nCur = nBase + bowAmp * Math.sin(Math.PI * q) + sAmp * Math.sin(2 * Math.PI * q);
        pts.push([uCur * ux + nCur * nx, uCur * uy + nCur * ny]);
      }

      const stagger = i === 0 ? 0 : (0.03 * (i % 3) + rand01(seedInt, i * 43 + 11) * 0.15);
      const fld = MV.field.strokes(w, h, [pts], { width: strokeW * 1.15, gap: 0 });
      perStroke.push({
        fld,
        stagger,
        nBase,
        bowAmp,
        sAmp,
        uStart,
        uEnd,
        len,
        halfW,
        capFrac: clamp((halfW * 0.68) / len, 0.055, 0.14),
        toneBias: (rand01(seedInt, i * 89 + 19) - 0.5) * 2, // [-1, 1] per-stroke ink wash concentration
        seedA: (seedInt ^ Math.imul(i + 3, 0x9e3779b1)) | 0,
        seedB: (seedInt ^ Math.imul(i + 7, 0x85ebca77)) | 0,
        seedC: (seedInt ^ Math.imul(i + 11, 0xc2b2ae3d)) | 0,
        seedD: (seedInt ^ Math.imul(i + 19, 0x27d4eb2f)) | 0,
      });
    }
    return { ux, uy, nx, ny, uMin, uMax, nMin, nMax, diag, strokeW, halfW, perStroke };
  }

  // Evaluate single stroke `ps` at projected coords `(u, n)` -> wetness score + longitudinal s + local ink density
  function evalSingleStroke(u, n, ps, effBristle) {
    const s = (u - ps.uStart) / ps.len;
    if (s < -0.01 || s > 1.05) return null;

    // Quick coarse reject before trig/noise
    const maxReach = ps.halfW * 1.25 + Math.abs(ps.bowAmp) + Math.abs(ps.sAmp);
    if (Math.abs(n - ps.nBase) > maxReach) return null;

    const q = clamp(s, 0, 1);
    const nCenter = ps.nBase + ps.bowAmp * Math.sin(Math.PI * q) + ps.sAmp * Math.sin(2 * Math.PI * q);

    // Width envelope: blunt-rounded `起笔` cap -> full press -> slight belly waist -> fanning dry `收笔` tail
    let widthEnv = 1.0;
    if (s < ps.capFrac) {
      if (s <= 0) return null;
      const uCap = (ps.capFrac - s) / ps.capFrac; // 1 at tip -> 0 at cap base
      widthEnv = Math.pow(Math.max(0, 1 - Math.pow(uCap, 2.35)), 0.44);
    } else if (s < 0.24) {
      widthEnv = 1.0 + 0.05 * Math.sin(((s - ps.capFrac) / Math.max(0.02, 0.24 - ps.capFrac)) * Math.PI);
    } else if (s < 0.56) {
      widthEnv = 1.0 - 0.04 * Math.sin(((s - 0.24) / 0.32) * Math.PI);
    } else {
      // Dry bristles fan slightly outward as the brush lifts off
      widthEnv = 1.0 + 0.09 * smooth((s - 0.56) / 0.44);
    }
    if (widthEnv <= 0.02) return null;

    const vRaw = (n - nCenter) / (ps.halfW * widthEnv);
    const edgeWobble = 0.055 * valNoise1(s * 5.2, ps.seedA) + 0.025 * valNoise1(s * 13.5, ps.seedB);
    const vNorm = vRaw + edgeWobble;
    const av = Math.abs(vNorm);
    if (av > 1.04) return null;

    // Normalized cross-stroke tuft coordinate (resolution-independent: ~15 main bristle tufts + fine hairs per stroke)
    const fanSpread = 1 + 0.11 * smooth((s - 0.48) / 0.52);
    const vTuft = (vNorm / fanSpread) + 0.035 * valNoise2(s * 2.8, vNorm * 3.5, ps.seedA);

    // 1) Blunt wet attack (`起笔` s < 0.15): rich solid ink; belly (`中段` 0.15..0.46): solid ink with rare short splits
    let bellySlit = 0;
    if (s > 0.13 && s < 0.58 && av < 0.80) {
      const ridge = 0.5 + 0.5 * valNoise2(s * 7.5, vTuft * 15.5, ps.seedC);
      const gate = 0.5 + 0.5 * valNoise2(s * 10.5 + 7.1, vTuft * 4.2, ps.seedD);
      const env = Math.sin(clamp((s - 0.13) / 0.45, 0, 1) * Math.PI);
      bellySlit = Math.pow(ridge, 5.5) * clamp((gate - 0.58) / 0.42, 0, 1) * env;
    }

    // 2) Lateral dry flanks (`两侧飞白` av > 0.70, after the wet attack head): broken streaks along stroke rims
    let flankDry = 0;
    if (s > 0.10 && av > 0.68) {
      const flankRamp = Math.pow(clamp((av - 0.68) / 0.34, 0, 1), 1.35) * smooth((s - 0.10) / 0.14);
      const flankTuft = 0.52 * (0.5 + 0.5 * valNoise2(s * 4.6, vTuft * 12.5, ps.seedB))
        + 0.48 * (0.5 + 0.5 * valNoise2(s * 11.0 + 3.7, vTuft * 26.0, ps.seedC));
      flankDry = flankRamp * flankTuft;
    }

    // 3) Drying splayed tail (`收笔` s > 0.44): short broken splits in mid-tail, lengthening & fanning toward `s -> 1`
    let tailDry = 0;
    if (s > 0.44) {
      const tp = clamp((s - 0.44) / 0.58, 0, 1);
      const tailRamp = Math.pow(tp, 1.38);
      const tuftMain = 0.5 + 0.5 * valNoise2(s * 2.6, vTuft * 7.5, ps.seedA);
      const tuftSub = 0.5 + 0.5 * valNoise2(s * 8.4 + 13.4, vTuft * 19.0, ps.seedB);
      const paperSkip = 0.5 + 0.5 * valNoise2(s * 13.5 - 4.2, vTuft * 8.5, ps.seedD);
      const fineHair = 0.5 + 0.5 * valNoise1(vTuft * 36.0 + valNoise1(s * 5.0, ps.seedD) * 0.7, ps.seedC);
      // Intermittent xuan-paper tooth keeps mid-tail streaks broken (< 25% diag) while tips (tp -> 1) fan open
      const skipGate = mix(clamp((paperSkip - 0.34) / 0.66, 0, 1), 1.0, smooth((tp - 0.58) / 0.40));
      const dryPattern = (0.46 * tuftMain + 0.36 * tuftSub + 0.18 * fineHair) * skipGate;
      tailDry = tailRamp * (0.20 + 1.30 * dryPattern);
    }

    // Base wet silhouette: crisp-soft 1.5-2 px outer bristle edge
    const rim = 1 - smooth((av - 0.87) / 0.16);
    const dryLoss = effBristle * (0.36 * bellySlit + 0.88 * flankDry + 1.42 * tailDry);
    const score = rim - dryLoss;

    // Time-sweep bristle lead/lag so advancing front & receding tail feather into hair tufts instead of a flat guillotine line
    const tipMod = 0.55 * valNoise1(vTuft * 14.0 + 3.1, ps.seedB) + 0.45 * valNoise1(vTuft * 31.0 - 5.7, ps.seedC);
    const tipLag = 0.048 * av * av + (0.045 + 0.055 * effBristle) * (0.5 - 0.5 * tipMod);

    // Wetness load for sumi shading: heaviest at `起笔` attack, lighter in dry `收笔` tail
    const wetLoad = clamp(1.18 - 0.42 * smooth((s - 0.18) / 0.75) - 0.25 * flankDry, 0.45, 1.25);
    return { score, s: q, av, wetLoad, tipLag, toneBias: ps.toneBias, ps };
  }

  function samplePixelModel(px, py, fIdx, geom, effBristle) {
    const { ux, uy, nx, ny, perStroke } = geom;
    const u = px * ux + py * uy, n = px * nx + py * ny;

    let bestScore = -2, secondScore = -2;
    let bestHit = null;

    for (let i = 0; i < perStroke.length; i++) {
      const ps = perStroke[i];
      const hit = evalSingleStroke(u, n, ps, effBristle);
      if (!hit) continue;
      if (hit.score > bestScore) {
        secondScore = bestScore;
        bestScore = hit.score;
        bestHit = hit;
      } else if (hit.score > secondScore) {
        secondScore = hit.score;
      }
    }

    // Where two adjacent strokes overlap, wet ink reinforces coverage slightly and deepens optical density
    let rawScore = bestScore;
    if (secondScore > -0.35) {
      rawScore += 0.16 * clamp((secondScore + 0.35) / 0.85, 0, 1);
    }

    let tVal = 0.5;
    if (bestHit) {
      const ps = bestHit.ps;
      const fldT = ps.fld.times[fIdx];
      const prog = fldT < 1.5 ? clamp(fldT / 0.96, 0, 1) : bestHit.s;
      const baseT = ps.stagger + prog * (0.84 - ps.stagger) + 0.025;
      tVal = clamp(baseT + bestHit.tipLag, 0.02, 0.975);
    }
    return { rawScore, secondScore, tVal, bestHit };
  }

  function getCoarseModel(w, h, v, R = 1) {
    const wInt = Math.max(1, Math.round(w)), hInt = Math.max(1, Math.round(h));
    const key = `${wInt}x${hInt}@${R}|${v.angle}|${v.strokes}|${v.width}|${v.bristle}|${v.cover}|${v.seed}`;
    const hit = coarseCache.get(key);
    if (hit) return hit;

    const seedInt = hash32(Math.round(v.seed * 100003) | 0);
    const geom = buildStrokeFields(wInt, hInt, v, seedInt, R);
    const cw = Math.max(20, Math.round((wInt / R) / 8));
    const ch = Math.max(20, Math.round((hInt / R) / 8));
    const nCells = cw * ch;
    const rawArr = new Float32Array(nCells);
    const tArr = new Float32Array(nCells);
    const effBristle = Math.max(0.06, 0.28 + 0.82 * v.bristle);
    const softB = 0.055;

    const { perStroke } = geom;
    const fw = perStroke[0].fld.fw, fh = perStroke[0].fld.fh;

    for (let cy = 0; cy < ch; cy++) {
      const py = ((cy + 0.5) / ch) * hInt;
      const fy = clamp(((py / hInt) * fh) - 0.5, 0, fh - 1);
      const gy = Math.round(fy) * fw;
      for (let cx = 0; cx < cw; cx++) {
        const px = ((cx + 0.5) / cw) * wInt;
        const fx = clamp(((px / wInt) * fw) - 0.5, 0, fw - 1);
        const fIdx = gy + Math.round(fx);
        const smp = samplePixelModel(px, py, fIdx, geom, effBristle);
        const idx = cy * cw + cx;
        rawArr[idx] = smp.rawScore;
        tArr[idx] = smp.tVal;
      }
    }

    // Calibrate tau by bisection so mean peak alpha at cutAt equals `v.cover`
    let tau = -10;
    if (v.cover < 0.999) {
      let lo = -2.0, hi = 1.6;
      for (let it = 0; it < 32; it++) {
        const mid = 0.5 * (lo + hi);
        let sum = 0;
        for (let i = 0; i < nCells; i++) {
          const a = (rawArr[i] - mid) / softB;
          sum += a <= 0 ? 0 : a >= 1 ? 1 : a;
        }
        if (sum / nCells > v.cover) lo = mid;
        else hi = mid;
      }
      tau = 0.5 * (lo + hi);
    }

    const peakAlpha = new Float32Array(nCells);
    for (let i = 0; i < nCells; i++) {
      peakAlpha[i] = clamp((rawArr[i] - tau) / softB, 0, 1);
    }

    const model = { key, wInt, hInt, cw, ch, rs: R, seedInt, effBristle, softB, tau, geom, peakAlpha, tArr };
    if (coarseCache.size >= 32) coarseCache.clear();
    coarseCache.set(key, model);
    return model;
  }

  function evalTimeAlpha(tVal, phase, p) {
    if (phase === 'in') {
      return clamp((p * (1 + TIME_SOFT) - tVal) / TIME_SOFT, 0, 1);
    }
    return clamp(((tVal + TIME_SOFT) - p * (1 + 2 * TIME_SOFT)) / TIME_SOFT, 0, 1);
  }

  function estimateCoverage(model, phase, p) {
    if (phase === 'off') return 0;
    const pQuant = Math.round(p * 2000) / 2000;
    const mKey = `${model.key}|${phase}|${pQuant}`;
    const hit = covMemo.get(mKey);
    if (hit !== undefined) return hit;

    const { peakAlpha, tArr } = model;
    const n = peakAlpha.length;
    let sum = 0;
    for (let i = 0; i < n; i++) {
      const ba = peakAlpha[i];
      if (ba <= 0) continue;
      sum += ba * evalTimeAlpha(tArr[i], phase, pQuant);
    }
    const cov = +(sum / n).toFixed(4);
    if (covMemo.size >= 512) covMemo.clear();
    covMemo.set(mKey, cov);
    return cov;
  }

  function brushAt(f, opts) {
    const v = validateOpts(f, opts, 'T3.mv.brushAt', false);
    const w = opts.w == null ? 1920 : opts.w;
    const h = opts.h == null ? 1080 : opts.h;
    if (!Number.isFinite(w) || !Number.isFinite(h) || w <= 0 || h <= 0) {
      throw err('T3.mv.brushAt: w and h must be positive finite numbers');
    }
    if (f <= v.at) return { phase: 'off', p: 0, coverage: 0 };
    if (f >= v.at + v.dur) return { phase: 'off', p: 1, coverage: 0 };

    const k = (f - v.at) / v.dur;
    const model = getCoarseModel(w, h, v);
    if (k <= v.cutAt) {
      const p = v.easeFn(clamp(k / v.cutAt, 0, 1));
      return { phase: 'in', p, coverage: p <= 0 ? 0 : estimateCoverage(model, 'in', p) };
    }
    const p = v.easeFn(clamp((k - v.cutAt) / (1 - v.cutAt), 0, 1));
    return { phase: 'out', p, coverage: p >= 1 ? 0 : estimateCoverage(model, 'out', p) };
  }

  function getFullBake(model, v, refCtx) {
    const bKey = `${model.key}|${v.ink}`;
    const hit = fullBakeCache.get(bKey);
    if (hit) return hit;

    const w = model.wInt, h = model.hInt, N = w * h;
    const { seedInt, effBristle, softB, tau, geom } = model;
    const { ux, uy, nx, ny, diag, perStroke } = geom;
    const fw = perStroke[0].fld.fw, fh = perStroke[0].fld.fh;
    const [ir, ig, ib] = v.inkRgb;
    const darkInk = Math.max(ir, ig, ib) < 96;

    const peakA8 = new Uint8Array(N);
    const tArr16 = new Uint16Array(N);
    const cv = makeCanvas(w, h, refCtx);
    const cx = cv.getContext('2d');
    const imgData = cx.createImageData(w, h);
    const data = imgData.data;

    const R = model.rs || 1;
    const scaleX = fw / w, scaleY = fh / h;
    const cloudSeed = (seedInt ^ 0x6c8e9cf5) | 0;
    const grainSeed1 = (seedInt ^ 0x517cc1b7) | 0;
    const grainSeed2 = (seedInt ^ 0xb5297a4d) | 0;
    const cloudFreq = 1 / Math.max(28 * R, diag * 0.13);

    for (let py = 0; py < h; py++) {
      const fy = Math.min(fh - 1, Math.max(0, Math.round((py + 0.5) * scaleY - 0.5)));
      const fRow = fy * fw;
      const rowOff = py * w;
      for (let px = 0; px < w; px++) {
        const fx = Math.min(fw - 1, Math.max(0, Math.round((px + 0.5) * scaleX - 0.5)));
        const fIdx = fRow + fx;

        const smp = samplePixelModel(px + 0.5, py + 0.5, fIdx, geom, effBristle);
        const aPeak = clamp((smp.rawScore - tau) / softB, 0, 1);
        const i = rowOff + px;
        peakA8[i] = (aPeak * 255 + 0.5) | 0;
        tArr16[i] = (smp.tVal * 65535 + 0.5) | 0;

        const di = i * 4;
        if (peakA8[i] === 0) {
          data[di] = ir; data[di + 1] = ig; data[di + 2] = ib; data[di + 3] = 0;
          continue;
        }

        // Sumi ink tonal modulation:
        //  - low-frequency wash clouds (+-8 % reflectance) + per-stroke ink concentration
        //  - fine xuan-paper grain along fibres
        //  - overlapping strokes (`overlapAmt > 0`) and `起笔` wet press pool noticeably darker (`重墨`)
        const spx = px / R, spy = py / R;
        const u = spx * ux + spy * uy, n = spx * nx + spy * ny;
        const lowCloud = valNoise2(px * cloudFreq, py * cloudFreq, cloudSeed);
        const fiberGrain = 0.62 * valNoise2(u * 0.14, n * 0.34, grainSeed1)
          + 0.38 * valNoise2(spx * 0.42, spy * 0.42, grainSeed2);
        const overlapAmt = clamp((smp.secondScore - (tau - 0.12)) / 0.26, 0, 1);
        const bh = smp.bestHit;
        const rimPool = bh ? clamp(1 - Math.abs(bh.av - 0.82) / 0.16, 0, 1) : 0;
        const wetLoad = bh ? bh.wetLoad : 1.0;
        const toneBias = bh ? bh.toneBias : 0;

        if (darkInk) {
          // Single-coat sumi charcoal sits warm-slate above pure black so overlaps & wash clouds read vividly
          const singleLift = 38 - 18 * clamp(wetLoad - 0.85, -0.35, 0.40) + 5.5 * toneBias;
          const overlapDeepen = -26 * overlapAmt - 5 * rimPool;
          const washDelta = 15.5 * lowCloud + 7.5 * fiberGrain;
          const lift = Math.max(-6, singleLift + overlapDeepen + washDelta);
          data[di] = clamp(Math.round(ir + lift * 0.96), 0, 255);
          data[di + 1] = clamp(Math.round(ig + lift * 0.98), 0, 255);
          data[di + 2] = clamp(Math.round(ib + lift * 1.06), 0, 255);
        } else {
          const factor = clamp(0.96 - 0.22 * overlapAmt - 0.06 * (wetLoad - 1) + 0.085 * lowCloud + 0.045 * fiberGrain + 0.03 * toneBias, 0.55, 1.18);
          data[di] = clamp(Math.round(ir * factor), 0, 255);
          data[di + 1] = clamp(Math.round(ig * factor), 0, 255);
          data[di + 2] = clamp(Math.round(ib * factor), 0, 255);
        }
        data[di + 3] = 0;
      }
    }

    const baked = { cv, cx, imgData, peakA8, tArr16 };
    if (fullBakeCache.size >= 6) fullBakeCache.clear();
    fullBakeCache.set(bKey, baked);
    return baked;
  }

  function brush(ctx, f, opts) {
    if (!ctx || !ctx.canvas || typeof ctx.save !== 'function') {
      throw err('T3.mv.brush(ctx, f, opts): ctx must be a 2D canvas rendering context');
    }
    const v = validateOpts(f, opts, 'T3.mv.brush', true);
    const R = rs();
    const sx = opts.x == null ? 0 : opts.x;
    const sy = opts.y == null ? 0 : opts.y;
    const sw = opts.w == null ? ctx.canvas.width / R : opts.w;
    const sh = opts.h == null ? ctx.canvas.height / R : opts.h;
    if (![sx, sy, sw, sh].every(Number.isFinite) || sw <= 0 || sh <= 0) {
      throw err('T3.mv.brush: x, y, w (>0), and h (>0) must be finite pixel numbers');
    }
    const x = sx * R, y = sy * R, w = sw * R, h = sh * R;

    if (f <= v.at) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.filter = 'none';
      ctx.drawImage(opts.from, x, y, w, h);
      ctx.restore();
      return;
    }
    if (f >= v.at + v.dur) {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.filter = 'none';
      ctx.drawImage(opts.to, x, y, w, h);
      ctx.restore();
      return;
    }

    const k = (f - v.at) / v.dur;
    const baseImg = k < v.cutAt ? opts.from : opts.to;
    const phase = k <= v.cutAt ? 'in' : 'out';
    const p = phase === 'in'
      ? v.easeFn(clamp(k / v.cutAt, 0, 1))
      : v.easeFn(clamp((k - v.cutAt) / (1 - v.cutAt), 0, 1));

    const model = getCoarseModel(w, h, v, R);
    const baked = getFullBake(model, v, ctx);
    const { peakA8, tArr16, imgData, cv, cx } = baked;
    const data = imgData.data;
    const N = peakA8.length;

    const invSoft = 65535 / TIME_SOFT;
    if (phase === 'in') {
      const thresh = p * (1 + TIME_SOFT) * 65535;
      for (let i = 0; i < N; i++) {
        const pa = peakA8[i];
        if (pa === 0) { data[i * 4 + 3] = 0; continue; }
        const dt = thresh - tArr16[i];
        if (dt <= 0) data[i * 4 + 3] = 0;
        else if (dt >= TIME_SOFT * 65535) data[i * 4 + 3] = pa;
        else data[i * 4 + 3] = (pa * ((dt * invSoft) / 65535) + 0.5) | 0;
      }
    } else {
      const shift = p * (1 + 2 * TIME_SOFT) * 65535 - TIME_SOFT * 65535;
      for (let i = 0; i < N; i++) {
        const pa = peakA8[i];
        if (pa === 0) { data[i * 4 + 3] = 0; continue; }
        const dt = tArr16[i] - shift;
        if (dt <= 0) data[i * 4 + 3] = 0;
        else if (dt >= TIME_SOFT * 65535) data[i * 4 + 3] = pa;
        else data[i * 4 + 3] = (pa * ((dt * invSoft) / 65535) + 0.5) | 0;
      }
    }
    cx.putImageData(imgData, 0, 0);

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.filter = 'none';
    ctx.drawImage(baseImg, x, y, w, h);
    ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(cv, x, y, w, h);
    ctx.restore();
  }

  const nextMv = Object.create(Object.getPrototypeOf(MV), Object.getOwnPropertyDescriptors(MV));
  for (const [name, fn] of Object.entries({ brush, brushAt })) {
    Object.defineProperty(nextMv, name, { value: fn, enumerable: false });
  }
  T3.mv = Object.freeze(nextMv);
  (window.__T3_MOTION || (window.__T3_MOTION = { lib: 1, gsap: !!window.gsap, modules: [] })).modules.push('brush');
})();
