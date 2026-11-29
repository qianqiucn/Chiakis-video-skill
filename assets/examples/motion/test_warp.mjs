// test_warp.mjs — pure math, state preservation, determinism, and T3MotionError validation for lib/motion/warp.js.
// Full browser pixel & 1920x1080 timing checks live in assets/examples/tools/test_motion_r5_pixels.mjs.
// Run: node test_warp.mjs   (exit 1 on any failure)
import { page, tally, mockCanvas } from './_harness.mjs';

const T = tally('warp.js (fx.swirl, fx.lens-warp, trans.ripple)');
const W = page();
const { fx, mv } = W.T3;

function makeChecker(w = 64, h = 48) {
  const cv = mockCanvas(w, h), ctx = cv.getContext('2d');
  for (let y = 0; y < h; y += 8) {
    for (let x = 0; x < w; x += 8) {
      ctx.fillStyle = ((x / 8 + y / 8) & 1) ? '#e0ecf8' : '#182436';
      ctx.fillRect(x, y, 8, 8);
    }
  }
  return cv;
}

function makeSolid(w, h, hex) {
  const cv = mockCanvas(w, h), ctx = cv.getContext('2d');
  ctx.fillStyle = hex;
  ctx.fillRect(0, 0, w, h);
  return cv;
}

function maxBufDiff(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

// 1. Identity & radius boundary on deterministic Node buffer
{
  const src = makeChecker(64, 48);
  const outId = mockCanvas(64, 48);
  fx.swirl(outId.getContext('2d'), src, { angle: 0, zoom: 1 });
  T.ok('swirl(angle=0, zoom=1) is exact identity', maxBufDiff(outId._buf, src._buf) <= 1);

  const outLensId = mockCanvas(64, 48);
  fx.lensWarp(outLensId.getContext('2d'), src, { k: 0, zoom: 'fit' });
  T.ok('lensWarp(k=0, zoom="fit") is exact identity', maxBufDiff(outLensId._buf, src._buf) <= 1);

  const outRipId = mockCanvas(64, 48);
  fx.ripple(outRipId.getContext('2d'), src, { amp: 0 });
  T.ok('fx.ripple(amp=0) is exact identity', maxBufDiff(outRipId._buf, src._buf) <= 1);

  const outRad = mockCanvas(64, 48);
  fx.swirl(outRad.getContext('2d'), src, { cx: 32, cy: 24, radius: 14, angle: 180, zoom: 1 });
  let maxOut = 0, maxIn = 0;
  for (let y = 0; y < 48; y++) {
    for (let x = 0; x < 64; x++) {
      const r = Math.hypot(x - 32, y - 24);
      const i = (y * 64 + x) * 4;
      const d = Math.abs(outRad._buf[i] - src._buf[i]);
      if (r >= 15) maxOut = Math.max(maxOut, d);
      else if (r < 10) maxIn = Math.max(maxIn, d);
    }
  }
  T.ok('swirl leaves pixels outside radius unchanged while twisting interior', maxOut === 0 && maxIn > 20, `out=${maxOut}, in=${maxIn}`);
}

// 2. vortex and mv.ripple endpoints + frame purity + ctx state preservation
{
  const fromCv = makeSolid(48, 36, '#204080');
  const toCv = makeSolid(48, 36, '#e07030');
  const checker = makeChecker(48, 36);

  const v0 = mockCanvas(48, 36);
  mv.vortex(v0.getContext('2d'), 10, { at: 10, dur: 24, src: checker });
  T.ok('vortex at f <= at matches src', maxBufDiff(v0._buf, checker._buf) === 0);

  const vEndA = mockCanvas(48, 36), vEndB = mockCanvas(48, 36);
  mv.vortex(vEndA.getContext('2d'), 34, { at: 10, dur: 24, src: checker, turns: 1.5, shrink: 0.35 });
  mv.vortex(vEndB.getContext('2d'), 50, { at: 10, dur: 24, src: checker, turns: 1.5, shrink: 0.35 });
  T.ok('vortex holds terminal state cleanly for f >= at + dur', maxBufDiff(vEndA._buf, vEndB._buf) === 0);

  const rBefore = mockCanvas(48, 36), rAfter = mockCanvas(48, 36);
  mv.ripple(rBefore.getContext('2d'), 20, { at: 20, dur: 6, from: fromCv, to: toCv });
  mv.ripple(rAfter.getContext('2d'), 26, { at: 20, dur: 6, from: fromCv, to: toCv });
  T.ok('mv.ripple f <= at equals from and f >= at + dur equals to',
    maxBufDiff(rBefore._buf, fromCv._buf) === 0 && maxBufDiff(rAfter._buf, toCv._buf) === 0);

  const stCv = mockCanvas(48, 36), stCtx = stCv.getContext('2d');
  stCtx.globalAlpha = 0.42;
  stCtx.globalCompositeOperation = 'screen';
  fx.lensWarp(stCtx, checker, { k: 0.35 });
  T.ok('ctx state (globalAlpha, composite op) preserved across draw',
    Math.abs(stCtx.globalAlpha - 0.42) < 1e-9 && stCtx.globalCompositeOperation === 'screen');
}

// 3. T3MotionError parameter checks
T.throws('swirl zoom <= 0 throws T3MotionError', () => fx.swirl(mockCanvas(16, 16).getContext('2d'), makeSolid(16, 16, '#fff'), { zoom: 0 }));
T.throws('swirl radius <= 0 throws T3MotionError', () => fx.swirl(mockCanvas(16, 16).getContext('2d'), makeSolid(16, 16, '#fff'), { radius: -5 }));
T.throws('lensWarp norm <= 0 throws T3MotionError', () => fx.lensWarp(mockCanvas(16, 16).getContext('2d'), makeSolid(16, 16, '#fff'), { k: -1.2, zoom: 'fit' }));
T.throws('fx.ripple wavelength <= 0 throws T3MotionError', () => fx.ripple(mockCanvas(16, 16).getContext('2d'), makeSolid(16, 16, '#fff'), { wavelength: 0 }));
T.throws('vortex missing at throws T3MotionError', () => mv.vortex(mockCanvas(16, 16).getContext('2d'), 5, { src: makeSolid(16, 16, '#fff') }));
T.throws('mv.ripple unknown ease throws T3MotionError', () => mv.ripple(mockCanvas(16, 16).getContext('2d'), 5, { at: 0, from: makeSolid(16, 16, '#000'), to: makeSolid(16, 16, '#fff'), ease: 'notAnEase' }));

T.done();
