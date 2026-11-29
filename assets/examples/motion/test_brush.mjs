// test_brush.mjs — pure state, coverage calibration, monotonicity, determinism, and T3MotionError checks for lib/motion/brush.js.
// Full browser pixel checks live in assets/examples/tools/test_motion_r5_pixels.mjs.
// Run: node test_brush.mjs   (exit 1 on any failure)
import { page, tally } from './_harness.mjs';

const T = tally('brush.js (trans.brush)');
const W = page();
const { brushAt, brush } = W.T3.mv;

// 1. Phase & p segmentation, endpoints, and peak coverage calibration
{
  const base = { at: 100, dur: 12, cover: 0.8, cutAt: 0.5, bristle: 0.35, strokes: 6, angle: -35, seed: 3, w: 640, h: 360 };
  const sBefore = brushAt(100, base);
  const sEarly = brushAt(102, base);
  const sCut = brushAt(106, base);
  const sLate = brushAt(109, base);
  const sAfter = brushAt(112, base);

  T.ok('f <= at is phase "off", p = 0, coverage = 0', sBefore.phase === 'off' && sBefore.p === 0 && sBefore.coverage === 0);
  T.ok('f >= at + dur is phase "off", p = 1, coverage = 0', sAfter.phase === 'off' && sAfter.p === 1 && sAfter.coverage === 0);
  T.ok('in-segment has phase "in" and out-segment has phase "out"', sEarly.phase === 'in' && sCut.phase === 'in' && sLate.phase === 'out');
  T.ok('cut frame coverage lands within cover +- 0.05 (0.80 +- 0.05)',
    Math.abs(sCut.coverage - 0.8) <= 0.05, `coverage=${sCut.coverage}`);

  // Also test another target cover = 0.65
  const s65 = brushAt(106, Object.assign({}, base, { cover: 0.65, seed: 9 }));
  T.ok('auto-calibrates cover = 0.65 within +- 0.05', Math.abs(s65.coverage - 0.65) <= 0.05, `coverage=${s65.coverage}`);

  // Monotone non-decreasing in [at, cut] and non-increasing in [cut, at + dur]
  const inCovs = [100, 101, 102, 103, 104, 105, 106].map((f) => brushAt(f, base).coverage);
  const outCovs = [106, 107, 108, 109, 110, 111, 112].map((f) => brushAt(f, base).coverage);
  const monoIn = inCovs.every((v, i) => i === 0 || v >= inCovs[i - 1] - 1e-6);
  const monoOut = outCovs.every((v, i) => i === 0 || v <= outCovs[i - 1] + 1e-6);
  T.ok('brushAt coverage rises monotonically on "in" and falls monotonically on "out"',
    monoIn && monoOut, `in=[${inCovs.join(',')}], out=[${outCovs.join(',')}]`);

  // Determinism & seed sensitivity
  const rep1 = brushAt(103.5, base), rep2 = brushAt(103.5, base);
  const diffSeed = brushAt(102.5, Object.assign({}, base, { seed: 42 }));
  const baseMid = brushAt(102.5, base);
  T.ok('identical inputs return identical state (pure in f)',
    rep1.phase === rep2.phase && rep1.p === rep2.p && rep1.coverage === rep2.coverage);
  T.ok('changing seed changes stroke timing/coverage distribution',
    diffSeed.coverage !== baseMid.coverage || brushAt(104.2, Object.assign({}, base, { seed: 42 })).coverage !== brushAt(104.2, base).coverage);
}

// 2. T3MotionError validation
{
  const ok = { at: 10, dur: 12, w: 320, h: 180 };
  T.throws('non-finite f throws T3MotionError', () => brushAt(NaN, ok));
  T.throws('missing at throws T3MotionError', () => brushAt(10, { dur: 12 }));
  T.throws('dur <= 0 throws T3MotionError', () => brushAt(10, Object.assign({}, ok, { dur: 0 })));
  T.throws('strokes < 1 throws T3MotionError', () => brushAt(10, Object.assign({}, ok, { strokes: 0 })));
  T.throws('cutAt outside (0, 1) throws T3MotionError', () => brushAt(10, Object.assign({}, ok, { cutAt: 1 })));
  T.throws('cover outside (0, 1] throws T3MotionError', () => brushAt(10, Object.assign({}, ok, { cover: 0 })));
  T.throws('bristle outside [0, 1] throws T3MotionError', () => brushAt(10, Object.assign({}, ok, { bristle: 1.5 })));
  T.throws('unknown ease throws T3MotionError', () => brushAt(10, Object.assign({}, ok, { ease: 'bogusEase' })));
  T.throws('brush without from/to throws T3MotionError', () => brush({ canvas: { width: 64, height: 64 }, save() {} }, 12, { at: 10 }));
}

T.done();
