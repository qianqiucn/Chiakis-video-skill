// Unit tests for lib/motion/retime.js:
//   - `T3.retime.curve` trapezoidal integration accuracy on constant, keyframe, and callback speed curves
//   - `T3.retime.weights` 360°-shutter `blend` window on speed-ups and 2-frame crossfade on slow motion
//   - `T3.retime.draw` exact arithmetic mean pixel blending (`w_k / sum_{j<=k} w_j`) and purity
import { loadTemplate, mockCanvas, tally } from './_harness.mjs';

const T = tally('retime.js (time.retime)');
const W = loadTemplate();
const { retime } = W.T3;

// 1. Trapezoidal curve integration
{
  const cConst = retime.curve(3.0, 24, { fps: 24 });
  T.ok('constant 3x speed over 24 frames @ 24fps integrates to exact 3.0s source span',
    cConst.length === 25 && Math.abs(cConst[0]) < 1e-9 && Math.abs(cConst[24] - 3.0) < 1e-6, `end=${cConst[24]}`);

  const cKeys = retime.curve([[0, 1], [1, 5]], 24, { fps: 24 });
  // Symmetric smoothstep from 1 to 5 over [0, 1] has exact integral = (1 + 5)/2 * 1 = 3.0!
  T.ok('smoothstep keyframe speed [[0,1],[1,5]] over 1s integrates to 3.0s',
    Math.abs(cKeys[24] - 3.0) < 1e-3, `end=${cKeys[24].toFixed(5)}`);

  const cFn = retime.curve((t) => 2 * t, 24, { fps: 24 });
  // Integral of 2*t from 0 to 1 is 1.0
  T.ok('callback speed (t)=>2t over 1s integrates to 1.0s',
    Math.abs(cFn[24] - 1.0) < 1e-4, `end=${cFn[24].toFixed(5)}`);
}

// 2. 360°-shutter speed-up window vs slow-motion crossfade
{
  const fast6 = retime.weights(2, { speed: 6, outFrames: 12, fps: 24, srcFps: 24, blend: 24 });
  const sum6 = fast6.samples.reduce((a, s) => a + s.weight, 0);
  T.ok('6x speed-up averages all 6 source frames in the 360° shutter window equally',
    fast6.samples.length === 6 && Math.abs(sum6 - 1.0) < 1e-9 && fast6.samples.every((s) => Math.abs(s.weight - 1 / 6) < 1e-9),
    `n=${fast6.samples.length}`);

  const hyper = retime.weights(1, { speed: 60, outFrames: 10, fps: 24, srcFps: 24, blend: 16 });
  T.ok('60x timelapse caps blended samples at `blend = 16` evenly spaced across window',
    hyper.samples.length === 16 && Math.abs(hyper.samples[0].weight - 1 / 16) < 1e-9);

  const slow = retime.weights(1, { speed: 0.25, outFrames: 24, fps: 24, srcFps: 24, mixSlow: true });
  const slowNearest = retime.weights(1, { speed: 0.25, outFrames: 24, fps: 24, srcFps: 24, mixSlow: false });
  T.ok('0.25x slow motion crossfades 2 adjacent source frames when mixSlow=true and picks 1 when mixSlow=false',
    slow.samples.length === 2 && Math.abs(slow.samples[0].weight + slow.samples[1].weight - 1) < 1e-9 && slowNearest.samples.length === 1);
}

// 3. Exact arithmetic mean pixel blending in `retime.draw`
{
  const mkSolid = (r, g, b) => {
    const c = mockCanvas(32, 32);
    const x = c.getContext('2d');
    x.fillStyle = `rgb(${r},${g},${b})`;
    x.fillRect(0, 0, 32, 32);
    return c;
  };
  const frames = [mkSolid(240, 0, 0), mkSolid(0, 240, 0), mkSolid(0, 0, 240)];
  const dst = mockCanvas(32, 32);
  const dx = dst.getContext('2d');
  dx.lineWidth = 7;
  retime.draw(dx, 0, frames, { speed: 3, outFrames: 4, fps: 24, srcFps: 24 });
  const px = dx.getImageData(16, 16, 1, 1).data;
  T.ok('3-frame 360° shutter blend produces exact [80, 80, 80] arithmetic mean (unbiased source-over weights)',
    Math.abs(px[0] - 80) <= 1 && Math.abs(px[1] - 80) <= 1 && Math.abs(px[2] - 80) <= 1 && dx.lineWidth === 7,
    `rgb=[${px[0]},${px[1]},${px[2]}]`);

  T.throws('negative constant speed throws T3MotionError', () => retime.curve(-1, 10));
}

T.done();
