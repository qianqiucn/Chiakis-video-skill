/* lib/motion/carry.js — bent carries, spring-fitted arrivals, and multi-key monotone tracks (motion library, releases R3 and R4)
 *
 * Library ids: move.arc, move.spring, move.track
 *   Index: references/motion-library.md; rules are style-grammar §6b.
 *
 * API (defaults shown):
 *   T3.mv.arc(f, { at, dur = 14, from, to, bend = 0.18, ease = 'snap', turn = false, turnOffset = 0 }) → { x, y, s, r, o }
 *   T3.mv.springFit(d, k = 100, m = 1, { fps = T3_CONFIG.fps || 24, tol = 0.02, rest = 'p4out' } = {})
 *       → { zeta, omega, overshoot, settleF, ease, dur }
 *   settleF: frames until the closed-form unit-step response stays within ±tol of 1 for good, sampled at 64 points
 *   a frame (exact to 1/64 f for under-, critically and over-damped springs; the 8/d s envelope overstates it).
 *   ease and dur: zeta ≥ 0.8 → rest over settleF; 0.45 ≤ zeta < 0.8 → back.out(s), s fitted to the overshoot, over
 *   settleF; zeta < 0.45 (it rings) → elastic.out(1, p) matched on the spring's decay rate and ringing frequency, over
 *   10·ln2/(zeta·omega) s, longer than settleF (the tail stays inside ±tol); its first peak lands up to ~1 f early,
 *   since GSAP's elastic has no term for the spring's starting curve. Check settleF, not dur, against the beat.
 *   T3.mv.spring(f, { at, d, k = 100, m = 1, from, to, ease, dur }) → { x, y, s, r, o }
 *   T3.mv.track(f, { keys: [{ f, x, y, s, r, o, ... }, …] }) → pose with every channel present in the keys
 *       move.track (R4): Fritsch–Carlson monotone piecewise cubic per channel across sorted distinct key frames;
 *       passes every key, never overshoots between adjacent keys, stays flat on equal neighbours, C¹ continuous
 *       through inner keys, held outside [first, last]; tangents memoized by keys array identity.
 * Units: f frames (fractional allowed), x/y px, s scale, r degrees, o opacity 0..1; d damping, k stiffness,
 *   m mass, fps frames/second, tol unit-step response error.
 * Load order: engine.js, ez.js, moves.js, then this module.
 * Cost per frame at 1920 × 1080: < 0.05 ms on CPU (pure pose arithmetic, no pixel work).
 * Source / approval: house tooling, 2026-11-28; written from the behaviour described in the spec, no lifted source.
 * Tests: assets/examples/motion/test_carry.mjs, assets/examples/motion/test_track.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/carry.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV || typeof MV.arrive !== 'function') throw err('engine.js, ez.js and moves.js are required; load them before carry.js');
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('carry')) throw err('module "carry" is already registered; load lib/motion/carry.js only once');
  for (const name of ['arc', 'springFit', 'spring', 'track']) if (name in MV) throw err(`T3.mv.${name} already exists; remove the conflicting definition before loading carry.js`);

  const REST = { x: 0, y: 0, s: 1, r: 0, o: 1 };
  const clamp = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x));
  const mix = (a, b, p) => ({ x: a.x + (b.x - a.x) * p, y: a.y + (b.y - a.y) * p, s: a.s + (b.s - a.s) * p, r: a.r + (b.r - a.r) * p, o: a.o + (b.o - a.o) * p });
  function easeOf(name, api) {
    try { return EZ.get(name); }
    catch (e) { throw err(`${api}: unknown ease; use a name accepted by T3.EZ.get (${e.message})`); }
  }
  function pose(o) {
    const to = Object.assign({}, REST, o.to), from = Object.assign({}, to, o.from);
    return { from, to };
  }

  // Arc-length tables are geometry-only; frame and ease never enter the cache key.
  const paths = new Map();
  function pathFor(a, b, bend) {
    const key = JSON.stringify([a.x, a.y, b.x, b.y, bend]);
    let path = paths.get(key);
    if (path) return path;
    const dx = b.x - a.x, dy = b.y - a.y, chord = Math.hypot(dx, dy), cx = (a.x + b.x) / 2 + dy * bend, cy = (a.y + b.y) / 2 - dx * bend;
    const point = (t) => {
      const u = 1 - t;
      return { x: u * u * a.x + 2 * u * t * cx + t * t * b.x, y: u * u * a.y + 2 * u * t * cy + t * t * b.y };
    };
    const tangent = (t) => {
      let x = 2 * ((1 - t) * (cx - a.x) + t * (b.x - cx));
      let y = 2 * ((1 - t) * (cy - a.y) + t * (b.y - cy));
      if (Math.hypot(x, y) < 1e-12) { x = dx || 1; y = dy; }
      const n = Math.hypot(x, y) || 1;
      return { x: x / n, y: y / n, angle: Math.atan2(y, x) * 180 / Math.PI };
    };
    if (!chord || !bend) {
      path = { length: chord, point: (p) => ({ x: a.x + dx * p, y: a.y + dy * p }), tangent, tangentAt: (p) => tangent(clamp(p)) };
    } else {
      const samples = 256, table = [{ t: 0, d: 0, p: point(0) }];
      let length = 0, prev = table[0].p;
      for (let i = 1; i <= samples; i++) {
        const t = i / samples, p = point(t);
        length += Math.hypot(p.x - prev.x, p.y - prev.y);
        table.push({ t, d: length, p }); prev = p;
      }
      const pointAtLength = (fraction) => {
        const target = fraction * length;
        let lo = 0, hi = table.length - 1;
        while (lo + 1 < hi) { const mid = (lo + hi) >> 1; if (table[mid].d < target) lo = mid; else hi = mid; }
        const a0 = table[lo], b0 = table[hi], span = b0.d - a0.d;
        const t = a0.t + (b0.t - a0.t) * (span ? (target - a0.d) / span : 0);
        return { point: point(t), t };
      };
      path = {
        length,
        tangent,
        point(p) {
          if (p < 0) { const t = tangent(0); return { x: a.x + t.x * p * length, y: a.y + t.y * p * length }; }
          if (p > 1) { const t = tangent(1); return { x: b.x + t.x * (p - 1) * length, y: b.y + t.y * (p - 1) * length }; }
          return pointAtLength(p).point;
        },
        tangentAt(p) { return tangent(p < 0 ? 0 : p > 1 ? 1 : pointAtLength(p).t); },
      };
    }
    if (paths.size >= 512) paths.clear();   // a carry whose endpoints move every frame must not grow the memo without end
    paths.set(key, path);
    return path;
  }
  function arc(f, o) {
    if (!o || o.at == null) throw err('T3.mv.arc(f, { at, … }): at is required; give its start frame');
    const dur = o.dur == null ? 14 : o.dur, k = dur > 0 ? clamp((f - o.at) / dur) : (f >= o.at ? 1 : 0);
    const p = easeOf(o.ease == null ? 'snap' : o.ease, 'T3.mv.arc')(k), { from, to } = pose(o);
    const path = pathFor(from, to, o.bend == null ? 0.18 : o.bend), xy = path.point(p);
    const out = mix(from, to, p); out.x = xy.x; out.y = xy.y;
    if (o.turn) {
      const angle = path.tangentAt(p).angle, end = path.tangent(1).angle;
      out.r += angle - end + (o.turnOffset || 0);
    }
    return out;
  }

  const fits = new Map();
  function response(t, zeta, omega) {
    if (zeta < 1) {
      const wd = omega * Math.sqrt(1 - zeta * zeta), q = zeta / Math.sqrt(1 - zeta * zeta);
      return 1 - Math.exp(-zeta * omega * t) * (Math.cos(wd * t) + q * Math.sin(wd * t));
    }
    if (Math.abs(zeta - 1) < 1e-10) return 1 - (1 + omega * t) * Math.exp(-omega * t);
    const root = Math.sqrt(zeta * zeta - 1), r1 = -omega * (zeta - root), r2 = -omega * (zeta + root);
    return 1 - (-r2 * Math.exp(r1 * t) + r1 * Math.exp(r2 * t)) / (r1 - r2);
  }
  function maxOvershoot(easeText) {
    const gsap = window.gsap;
    if (!gsap || typeof gsap.parseEase !== 'function') throw err('T3.mv.springFit needs gsap.parseEase; load GSAP before carry.js');
    let fn;
    try { fn = gsap.parseEase(easeText); } catch (e) { throw err(`cannot measure ${easeText} with gsap.parseEase; use the bundled GSAP ease names (${e.message})`); }
    let peak = 0;
    for (let i = 0; i <= 8192; i++) peak = Math.max(peak, fn(i / 8192) - 1);
    return peak;
  }
  function fitBack(target) {
    let lo = 0, hi = 10;
    for (let i = 0; i < 48; i++) {
      const mid = (lo + hi) / 2;
      if (maxOvershoot(`back.out(${mid})`) < target) lo = mid; else hi = mid;
    }
    let s = +(((lo + hi) / 2).toFixed(2));
    const around = [Math.max(0, s - 0.01), s, s + 0.01];
    s = around.reduce((best, v) => Math.abs(maxOvershoot(`back.out(${v})`) - target) < Math.abs(maxOvershoot(`back.out(${best})`) - target) ? v : best, around[0]);
    return `back.out(${s.toFixed(2)})`;
  }
  function springFit(d, k = 100, m = 1, options) {
    options = options || {};
    const { fps = (window.T3_CONFIG && window.T3_CONFIG.fps) || 24, tol = 0.02, rest = 'p4out' } = options;
    if (![d, k, m, fps, tol].every(Number.isFinite) || d < 0 || k <= 0 || m <= 0 || fps <= 0 || tol <= 0) {
      throw err('T3.mv.springFit needs finite d ≥ 0, k > 0, m > 0, fps > 0 and tol > 0; correct those inputs');
    }
    const key = JSON.stringify([d, k, m, fps, tol, rest]);
    if (fits.has(key)) return fits.get(key);
    const omega = Math.sqrt(k / m), zeta = d / (2 * Math.sqrt(k * m));
    const overshoot = zeta < 1 ? Math.exp(-zeta * Math.PI / Math.sqrt(1 - zeta * zeta)) : 0;
    const stepsPerFrame = 64, dt = 1 / (fps * stepsPerFrame), maxTime = 60;
    let lastOutside = -1;
    for (let i = 0; i <= maxTime * fps * stepsPerFrame; i++) {
      const t = i * dt;
      if (Math.abs(1 - response(t, zeta, omega)) > tol) lastOutside = t;
    }
    if (lastOutside < 0) lastOutside = 0;
    else if (lastOutside >= maxTime - dt) throw err('spring response does not settle within 60 seconds; increase damping or stiffness');
    const settleF = Math.max(0, (lastOutside + dt) * fps);
    let ease, durF = settleF;
    if (zeta >= 0.8) {
      try { EZ.get(rest); } catch (e) { throw err(`rest must be a name accepted by T3.EZ.get; fix rest (${e.message})`); }
      ease = rest;
    } else if (zeta >= 0.45) ease = fitBack(overshoot);
    else {
      // A ringing spring is matched by its rhythm, not its first overshoot: GSAP's elastic.out(1, p) is
      // 1 − 2^(−10k)·cos(2πk/p), so over T = 10·ln2 / (ζω) seconds it decays at the spring's rate and with
      // p = 2π / (ω_d·T) it rings at the spring's frequency (first peak within a frame of π/ω_d). dur is then T,
      // longer than settleF; the part after settleF stays inside ±tol.
      const T = 10 * Math.LN2 / (zeta * omega), wd = omega * Math.sqrt(1 - zeta * zeta);
      ease = `elastic.out(1, ${(2 * Math.PI / (wd * T)).toFixed(4)})`;
      durF = T * fps;
    }
    const result = Object.freeze({ zeta, omega, overshoot, settleF, ease, dur: Math.max(6, Math.ceil(durF)) });
    fits.set(key, result);
    return result;
  }
  function spring(f, o) {
    if (!o || o.at == null) throw err('T3.mv.spring(f, { at, d, … }): at is required; give its start frame');
    if (o.d == null) throw err('T3.mv.spring: d is required; pass the recipe damping');
    const fit = springFit(o.d, o.k == null ? 100 : o.k, o.m == null ? 1 : o.m);
    const ease = o.ease == null ? fit.ease : o.ease;
    easeOf(ease, 'T3.mv.spring');
    return MV.arrive(f, Object.assign({}, o, { ease, dur: o.dur == null ? fit.dur : o.dur }));
  }

  // ---- R4 move.track: Fritsch–Carlson monotone piecewise cubic through keys -----------------------------------------
  const trackMemo = new WeakMap();
  function buildTrack(keys) {
    let cached = trackMemo.get(keys);
    if (cached) return cached;
    const n = keys.length;
    if (n < 2) throw err('T3.mv.track(f, { keys }): keys must be an array of at least 2 key objects');
    for (let i = 0; i < n; i++) {
      if (!keys[i] || typeof keys[i] !== 'object') throw err(`T3.mv.track: keys[${i}] must be an object { f, ...channels }`);
      if (!Number.isFinite(keys[i].f)) throw err(`T3.mv.track: keys[${i}].f must be a finite frame number`);
      if (i > 0 && !(keys[i].f > keys[i - 1].f)) {
        throw err(`T3.mv.track: keys must be strictly sorted by ascending f (keys[${i - 1}].f=${keys[i - 1].f}, keys[${i}].f=${keys[i].f}); sort distinct frames first`);
      }
    }
    const channels = Object.keys(keys[0]).filter((k) => k !== 'f').sort();
    if (!channels.length) throw err('T3.mv.track: keys must include at least one numeric channel alongside f (e.g. x, y, s, r, o)');
    for (let i = 0; i < n; i++) {
      const ks = Object.keys(keys[i]).filter((k) => k !== 'f').sort();
      if (ks.length !== channels.length || ks.some((k, j) => k !== channels[j])) {
        throw err(`T3.mv.track: every key must have the identical channel set [${channels.join(', ')}] (mismatch at keys[${i}])`);
      }
      for (const ch of channels) {
        if (!Number.isFinite(keys[i][ch])) throw err(`T3.mv.track: keys[${i}].${ch} must be a finite number`);
      }
    }
    const ts = new Float64Array(n), hs = new Float64Array(n - 1);
    for (let i = 0; i < n; i++) ts[i] = keys[i].f;
    for (let i = 0; i < n - 1; i++) hs[i] = ts[i + 1] - ts[i];

    const splines = {};
    for (const ch of channels) {
      const ys = new Float64Array(n), d = new Float64Array(n - 1), m = new Float64Array(n);
      for (let i = 0; i < n; i++) ys[i] = keys[i][ch];
      for (let i = 0; i < n - 1; i++) d[i] = (ys[i + 1] - ys[i]) / hs[i];
      if (n === 2) {
        m[0] = d[0];
        m[1] = d[0];
      } else {
        for (let i = 1; i < n - 1; i++) {
          if (d[i - 1] === 0 || d[i] === 0 || (d[i - 1] > 0) !== (d[i] > 0)) {
            m[i] = 0;
          } else {
            const w1 = 2 * hs[i] + hs[i - 1], w2 = hs[i] + 2 * hs[i - 1];
            m[i] = (w1 + w2) / (w1 / d[i - 1] + w2 / d[i]);
          }
        }
        // Shape-preserving 3-point endpoint slopes
        let m0 = ((2 * hs[0] + hs[1]) * d[0] - hs[0] * d[1]) / (hs[0] + hs[1]);
        if (d[0] === 0 || (m0 > 0) !== (d[0] > 0)) m0 = 0;
        else if (Math.abs(m0) > 3 * Math.abs(d[0])) m0 = 3 * d[0];
        m[0] = m0;

        const k = n - 2;
        let mn = ((2 * hs[k] + hs[k - 1]) * d[k] - hs[k] * d[k - 1]) / (hs[k] + hs[k - 1]);
        if (d[k] === 0 || (mn > 0) !== (d[k] > 0)) mn = 0;
        else if (Math.abs(mn) > 3 * Math.abs(d[k])) mn = 3 * d[k];
        m[n - 1] = mn;

        // Fritsch–Carlson circle condition (alpha^2 + beta^2 <= 9) on each interval
        for (let i = 0; i < n - 1; i++) {
          if (d[i] === 0) {
            m[i] = 0;
            m[i + 1] = 0;
          } else {
            let a = m[i] / d[i], b = m[i + 1] / d[i];
            if (a < 0) { m[i] = 0; a = 0; }
            if (b < 0) { m[i + 1] = 0; b = 0; }
            const r2 = a * a + b * b;
            if (r2 > 9) {
              const tau = 3 / Math.sqrt(r2);
              m[i] = tau * a * d[i];
              m[i + 1] = tau * b * d[i];
            }
          }
        }
      }
      splines[ch] = { ys, m };
    }
    cached = { n, ts, hs, channels, splines };
    trackMemo.set(keys, cached);
    return cached;
  }

  function track(f, o) {
    if (!Number.isFinite(f)) throw err('T3.mv.track(f, { keys }): f must be a finite frame number');
    if (!o || !Array.isArray(o.keys)) throw err('T3.mv.track(f, { keys }): pass { keys: [{ f, ... }, ...] }');
    const S = buildTrack(o.keys), { n, ts, hs, channels, splines } = S, out = {};
    if (f <= ts[0]) {
      for (const ch of channels) out[ch] = splines[ch].ys[0];
      return out;
    }
    if (f >= ts[n - 1]) {
      for (const ch of channels) out[ch] = splines[ch].ys[n - 1];
      return out;
    }
    let lo = 0, hi = n - 1;
    while (lo + 1 < hi) {
      const mid = (lo + hi) >> 1;
      if (ts[mid] <= f) lo = mid; else hi = mid;
    }
    const h = hs[lo], u = (f - ts[lo]) / h, u2 = u * u, u3 = u2 * u;
    const h00 = 2 * u3 - 3 * u2 + 1, h10 = u3 - 2 * u2 + u, h01 = -2 * u3 + 3 * u2, h11 = u3 - u2;
    for (const ch of channels) {
      const { ys, m } = splines[ch], y0 = ys[lo], y1 = ys[lo + 1];
      if (y0 === y1) { out[ch] = y0; continue; }
      const v = h00 * y0 + h10 * h * m[lo] + h01 * y1 + h11 * h * m[lo + 1];
      out[ch] = y0 < y1 ? Math.min(y1, Math.max(y0, v)) : Math.min(y0, Math.max(y1, v));
    }
    return out;
  }

  const next = Object.create(Object.getPrototypeOf(MV), Object.getOwnPropertyDescriptors(MV));
  for (const [name, fn] of Object.entries({ arc, springFit, spring, track })) Object.defineProperty(next, name, { value: fn, enumerable: false });
  T3.mv = Object.freeze(next);
  (window.__T3_MOTION || (window.__T3_MOTION = { lib: 1, gsap: !!window.gsap, modules: [] })).modules.push('carry');
})();
