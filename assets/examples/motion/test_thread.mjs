// test_thread.mjs — unit tests for lib/motion/thread.js (fx.thread)
import { loadTemplate, mockCanvas, tally } from './_harness.mjs';

const T = tally('thread.js (fx.thread)');
const W = loadTemplate();
W.T3_CONFIG = { fps: 24, bpm: 120 };
const TH = W.T3.fx.thread;

// 1. Arc-length SVG sampler + tangent-continuous Hermite connector
{
  const pts = TH.sampleD('M 0 0 L 100 0 L 100 100', {}, 1.0);
  T.ok('sampleD resamples L-corner path to ~200 px arc length',
    pts.length >= 199 && pts.length <= 202 &&
    Math.hypot(pts[0][0], pts[0][1]) < 1e-6 &&
    Math.hypot(pts[pts.length - 1][0] - 100, pts[pts.length - 1][1] - 100) < 1e-6);

  const c = TH.connector([0, 0], [1, 0], [100, 50], [1, 0], 1.0);
  T.ok('connector inserts smooth interior Hermite curve points when D >= 1.2',
    c.length > 50 && c[0][1] > 0 && c[0][1] < 2);
}

// 2. Curvature slowdown, beat marks pinned via move.track, speed -> width 0.66 + 0.8 * exp(-v/300), and draw purity
{
  const path = TH.build([
    {
      id: 's1',
      frames: [0, 48],
      slowK: 2.5,
      width: 4.0,
      marks: [{ f: 0.5, t: 30 }], // Pin midpoint to frame 30
      parts: [{ d: 'M 20 80 L 120 80 L 120 20 L 220 20' }],
    },
    {
      id: 's2',
      frames: [48, 72],
      slowK: 2.0,
      width: 4.0,
      parts: [{ d: 'M 260 60 C 300 10, 340 110, 380 60' }],
    },
  ], { fps: 24 });

  const pStart = TH.at(path, 0);
  const pMark = TH.at(path, 30);
  const pEnd = TH.at(path, 72);

  T.ok('thread starts at progress 0 and finishes at progress 1',
    pStart.progress === 0 && Math.abs(pEnd.progress - 1) < 1e-6);
  // First segment length is 100 + 60 + 100 = 260 px -> 0.5 of s1 is 130 px along s1
  T.ok('marks: [{ f: 0.5, t: 30 }] pins midpoint of segment 1 to frame 30',
    Math.abs(pMark.arcLength - 130) < 3.5, `arcLength=${pMark.arcLength.toFixed(2)}`);

  // Verify faster speed => smaller pressure factor 0.66 + 0.8 * exp(-v/300), and width ratio on same path matches multiplier formula range
  let minV = Infinity, maxV = -Infinity, prAtMinV = 0, prAtMaxV = 0, wAtMinV = 0, wAtMaxV = 0;
  for (let i = 5; i < path.N - 5; i++) {
    if (path.V[i] < minV) { minV = path.V[i]; prAtMinV = path.PRESSURE[i]; wAtMinV = path.WID[i]; }
    if (path.V[i] > maxV) { maxV = path.V[i]; prAtMaxV = path.PRESSURE[i]; wAtMaxV = path.WID[i]; }
  }
  T.ok('pressure formula 0.66 + 0.8*exp(-v/300) makes faster strokes thinner than slower turns',
    maxV > minV + 50 && prAtMaxV < prAtMinV, `minV=${minV.toFixed(1)}(pr=${prAtMinV.toFixed(2)}) maxV=${maxV.toFixed(1)}(pr=${prAtMaxV.toFixed(2)})`);

  // Default baseWidth = 4 at 1080p -> width in [4*0.66, 4*1.46] = [2.64, 5.84] px, and slowest/fastest width ratio matches multiplier formula
  const defPath = TH.build([
    {
      id: 'varSpeed',
      frames: [0, 48],
      slowK: 3.5,
      marks: [{ f: 0.35, t: 8 }, { f: 0.55, t: 38 }], // fast straight [0..0.35] in 8f, slow tight hairpin [0.35..0.55] in 30f
      parts: [{ d: 'M 100 540 L 820 540 C 890 540, 910 460, 840 440 C 770 420, 770 500, 850 510 L 1600 510' }],
    },
  ], { fps: 24 });
  let slowV = Infinity, fastV = -Infinity, wSlow = 0, wFast = 0;
  for (let i = 10; i < defPath.N - 10; i++) {
    if (defPath.V[i] < slowV) { slowV = defPath.V[i]; wSlow = defPath.WID[i]; }
    if (defPath.V[i] > fastV) { fastV = defPath.V[i]; wFast = defPath.WID[i]; }
  }
  const actualRatio = wSlow / wFast;
  const formulaRatio = (0.66 + 0.8 * Math.exp(-slowV / 300)) / (0.66 + 0.8 * Math.exp(-fastV / 300));
  const maxPossibleRatio = (0.66 + 0.8) / 0.66;
  T.ok('default 1080p baseWidth=4 gives ~2.64..5.84 px and slowest/fastest width ratio matches multiplier formula bounds',
    wFast >= 4 * 0.66 - 1e-6 && wSlow <= 4 * 1.46 + 1e-6 &&
    actualRatio > 1.4 && actualRatio <= maxPossibleRatio + 1e-6 &&
    Math.abs(actualRatio - formulaRatio) < 1e-6,
    `wFast=${wFast.toFixed(2)}px(v=${fastV.toFixed(0)}) wSlow=${wSlow.toFixed(2)}px(v=${slowV.toFixed(0)}) ratio=${actualRatio.toFixed(3)} formula=${formulaRatio.toFixed(3)}`);

  // Follow camera via T3.mv.track
  const fc = TH.followCam(path, 36, { zoom: 1.2 });
  T.ok('followCam returns finite camera coordinates riding T3.mv.track',
    Number.isFinite(fc.x) && Number.isFinite(fc.y) && Math.abs(fc.zoom - 1.2) < 1e-6);

  // Draw determinism & ctx state preservation
  const cv = mockCanvas(420, 140), ctx = cv.getContext('2d');
  ctx.fillStyle = '#335577'; ctx.globalAlpha = 0.85;
  TH.draw(ctx, path, 44);
  const bufA = cv._buf.slice();
  T.ok('thread.draw paints non-empty ribbon and preserves ctx state',
    bufA.some((v) => v > 0) && ctx.fillStyle === '#335577' && Math.abs(ctx.globalAlpha - 0.85) < 1e-6);
  ctx.clearRect(0, 0, 420, 140);
  TH.draw(ctx, path, 70);
  ctx.clearRect(0, 0, 420, 140);
  TH.draw(ctx, path, 44);
  const bufB = cv._buf.slice();
  T.ok('thread.draw is pixel-identical across out-of-order frame seeks',
    bufA.every((v, i) => v === bufB[i]));
}

T.done();
