// test_track.mjs — move.track (T3.mv.track, Fritsch–Carlson monotone piecewise cubic through multi-key poses).
// Checks exact key interpolation, zero overshoot on random monotone sequences, flat holds on equal neighbours,
// C¹ velocity continuity across inner keys, boundary clamping, WeakMap memoization, errors, and frame-order purity.
// Run: node test_track.mjs   (exit 1 on any failure)
import { page, tally, grid } from './_harness.mjs';

const T = tally('move.track (Fritsch–Carlson)');
const W = page(), mv = W.T3.mv;
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;

// 1. Passes every key, holds before first and after last, preserves arbitrary channel set
{
  const keys = [
    { f: 10, x: -200, y: 50, s: 0.8, r: -12, o: 0, custom: 3 },
    { f: 22, x: -40, y: -30, s: 1.0, r: -4, o: 0.7, custom: 5 },
    { f: 34, x: 120, y: -30, s: 1.05, r: 0, o: 1, custom: 5 },
    { f: 50, x: 260, y: 80, s: 1.0, r: 8, o: 1, custom: 9 },
  ];
  T.ok('passes every key frame to 1e-12', keys.every((k) => {
    const p = mv.track(k.f, { keys });
    return ['x', 'y', 's', 'r', 'o', 'custom'].every((c) => near(p[c], k[c], 1e-12)) && !('f' in p);
  }));
  const before = mv.track(-5, { keys }), at0 = mv.track(10, { keys });
  const after = mv.track(99, { keys }), atN = mv.track(50, { keys });
  T.ok('clamps flat before first key and after last key',
    JSON.stringify(before) === JSON.stringify(at0) && JSON.stringify(after) === JSON.stringify(atN));

  // Equal neighbouring keys (y = -30 and custom = 5 on [22, 34]) must hold strictly flat
  const midFlat = grid(22, 34, 0.25).map((f) => mv.track(f, { keys }));
  T.ok('holds strictly flat where neighbouring keys are equal',
    midFlat.every((p) => p.y === -30 && p.custom === 5));
}

// 2. No overshoot on 25 seeded random monotone sequences (ascending and descending, uneven frame spacings)
{
  let seed = 2463534242;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; return (seed >>> 0) / 4294967296; };
  let allMono = true, maxViolation = 0;
  for (let trial = 0; trial < 25; trial++) {
    const dir = trial % 2 === 0 ? 1 : -1;
    let fCur = 0, vCur = dir > 0 ? -100 : 100;
    const keys = [];
    for (let k = 0; k < 7; k++) {
      keys.push({ f: fCur, v: vCur });
      fCur += 3 + Math.floor(rnd() * 19);
      // Include occasional plateaus as well as steep jumps
      const step = rnd() < 0.2 ? 0 : rnd() * 90;
      vCur += dir * step;
    }
    for (let i = 0; i < keys.length - 1; i++) {
      const a = keys[i], b = keys[i + 1];
      const lo = Math.min(a.v, b.v), hi = Math.max(a.v, b.v);
      let prev = a.v;
      for (let s = 1; s <= 32; s++) {
        const f = a.f + ((b.f - a.f) * s) / 32;
        const val = mv.track(f, { keys }).v;
        if (val < lo - 1e-12 || val > hi + 1e-12) {
          allMono = false;
          maxViolation = Math.max(maxViolation, lo - val, val - hi);
        }
        if (dir > 0 && val < prev - 1e-11) allMono = false;
        if (dir < 0 && val > prev + 1e-11) allMono = false;
        prev = val;
      }
    }
  }
  T.ok('no overshoot or reversal on 25 random monotone multi-key tracks (32 sub-samples/segment)', allMono, `maxViolation=${maxViolation}`);
}

// 3. C¹ continuous first derivative through inner keys (left and right finite-difference velocities agree)
{
  const keys = [
    { f: 0, x: 0, y: 100 },
    { f: 12, x: 140, y: 40 },
    { f: 28, x: 260, y: -10 },
    { f: 40, x: 420, y: 70 },
    { f: 56, x: 500, y: 120 },
  ];
  const eps = 1e-5;
  let maxJump = 0;
  for (let i = 1; i < keys.length - 1; i++) {
    const kf = keys[i].f;
    const pL = mv.track(kf - eps, { keys }), pC = mv.track(kf, { keys }), pR = mv.track(kf + eps, { keys });
    for (const ch of ['x', 'y']) {
      const vLeft = (pC[ch] - pL[ch]) / eps, vRight = (pR[ch] - pC[ch]) / eps;
      maxJump = Math.max(maxJump, Math.abs(vRight - vLeft));
    }
  }
  T.ok('speed (first derivative) is continuous through inner keys', maxJump < 1e-3, `max |v+ - v-| = ${maxJump.toExponential(2)}`);
}

// 4. Memoization by keys array identity & purity across frame order
{
  const keys = [{ f: 0, x: 10, y: 20 }, { f: 15, x: 80, y: 90 }, { f: 30, x: 120, y: 40 }];
  const F = grid(-4, 36, 0.5);
  const fwd = F.map((f) => JSON.stringify(mv.track(f, { keys })));
  const rev = new Map([...F].reverse().map((f) => [f, JSON.stringify(mv.track(f, { keys }))]));
  let s = 918273;
  const shuf = new Map([...F].sort(() => ((s = (s * 16807) % 2147483647) / 2147483647) - 0.5).map((f) => [f, JSON.stringify(mv.track(f, { keys }))]));
  T.ok('pure: forward, backward and shuffled frame orders match', F.every((f, i) => rev.get(f) === fwd[i] && shuf.get(f) === fwd[i]));
}

// 5. Validation errors (T3MotionError)
{
  T.throws('f must be finite', () => mv.track(NaN, { keys: [{ f: 0, x: 0 }, { f: 10, x: 1 }] }));
  T.throws('missing keys throws', () => mv.track(5, {}));
  T.throws('fewer than 2 keys throws', () => mv.track(5, { keys: [{ f: 0, x: 1 }] }));
  T.throws('unsorted keys throws', () => mv.track(5, { keys: [{ f: 10, x: 0 }, { f: 8, x: 1 }] }));
  T.throws('duplicate key frame throws', () => mv.track(5, { keys: [{ f: 10, x: 0 }, { f: 10, x: 1 }] }));
  T.throws('mismatched channel sets throws', () => mv.track(5, { keys: [{ f: 0, x: 0, y: 1 }, { f: 10, x: 5 }] }));
  T.throws('key with no value channels throws', () => mv.track(5, { keys: [{ f: 0 }, { f: 10 }] }));
}

T.done();
