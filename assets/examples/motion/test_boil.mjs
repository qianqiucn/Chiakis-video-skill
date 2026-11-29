// test_boil.mjs — unit tests for lib/motion/boil.js (fx.boil)
import { loadTemplate, mockCanvas, tally } from './_harness.mjs';

const T = tally('boil.js (fx.boil via T3.twos)');
const W = loadTemplate();
const { boilIndex, boilPoints, boil } = W.T3.fx;

// 1. 3 drawings cycling at 12 fps on twos (24 fps -> 2 frames per drawing)
{
  const seq = [0, 1, 2, 3, 4, 5, 6, 7].map((f) => boilIndex(f, { anchor: 0, fps: 24, rate: 12, drawings: 3 }));
  T.ok('boilIndex holds twos and cycles 3 drawings (0,0,1,1,2,2,0,0)', seq.join(',') === '0,0,1,1,2,2,0,0', seq.join(','));
}

// 2. Displacement bounded <= maxDisp (default 2 px) and fixed seed repeats every 6 frames
{
  const rect = [[20, 20], [120, 20], [120, 80], [20, 80]];
  const base = boilPoints(rect, 0, { amp: 0, step: 7 });
  const b0 = boilPoints(rect, 0, { amp: 1.4, maxDisp: 2.0, step: 7, seed: 5 });
  const b1 = boilPoints(rect, 1, { amp: 1.4, maxDisp: 2.0, step: 7, seed: 5 });
  const b2 = boilPoints(rect, 2, { amp: 1.4, maxDisp: 2.0, step: 7, seed: 5 });
  const b6 = boilPoints(rect, 6, { amp: 1.4, maxDisp: 2.0, step: 7, seed: 5 });

  let maxShift = 0, diff02 = 0, diff01 = 0, diff06 = 0;
  for (let i = 0; i < base.length; i++) {
    const d = Math.hypot(b0[i][0] - base[i][0], b0[i][1] - base[i][1]);
    if (d > maxShift) maxShift = d;
    diff01 += Math.hypot(b0[i][0] - b1[i][0], b0[i][1] - b1[i][1]);
    diff02 += Math.hypot(b0[i][0] - b2[i][0], b0[i][1] - b2[i][1]);
    diff06 += Math.hypot(b0[i][0] - b6[i][0], b0[i][1] - b6[i][1]);
  }
  T.ok('boilPoints displacement never exceeds maxDisp (2 px)', maxShift > 0.1 && maxShift <= 2.0001, `maxShift=${maxShift.toFixed(3)}`);
  T.ok('held twos frame (f=0 vs f=1) is identical, next step (f=2) differs, and 3-drawing cycle (f=6) repeats exactly', diff01 === 0 && diff02 > 1 && diff06 < 1e-9);
}

// 3. Screen-space transformation & ctx state preservation
{
  const cv = mockCanvas(160, 120), ctx = cv.getContext('2d');
  ctx.save();
  ctx.translate(80, 60);
  ctx.scale(2, 2);
  ctx.globalAlpha = 0.8;
  const pts = boil(ctx, [[-20, -15], [20, -15], [20, 15], [-20, 15]], 4, { fill: '#ffcc44', stroke: '#111111', lineWidth: 4, seed: 3 });
  const m = ctx.getTransform();
  T.ok('boil transforms to screen space and restores caller ctx transform & globalAlpha', pts.some((p) => p[0] > 115) && m.a === 2 && m.e === 80 && Math.abs(ctx.globalAlpha - 0.8) < 1e-9);
  ctx.restore();
}

T.throws('boilPoints rejects < 2 points', () => boilPoints([[10, 10]], 0));
T.throws('boilIndex rejects NaN frame', () => boilIndex(NaN));

T.done();
