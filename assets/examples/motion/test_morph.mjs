// Unit tests for lib/motion/morph.js:
//   - fx.particle-morph (`T3.fx.particleMorph` strict particle conservation, Morton Z-order pairing, canvas/shape sampling, purity)
//   - fx.lock-on (`T3.fx.lockOnAt` / `lockOn` synchronized scale->1 + rot->0 + flash, <= 3/s ceiling, state preservation)
import { loadTemplate, mockCanvas, tally } from './_harness.mjs';

const T = tally('morph.js (fx.particle-morph, fx.lock-on)');
const W = loadTemplate();
const { fx } = W.T3;

// 1. fx.particle-morph conservation, Morton Z-order pairing & purity
{
  const cv = mockCanvas(320, 180);
  const ctx = cv.getContext('2d');

  const pool = fx.particleMorph.createPool({
    count: 240,
    w: 320,
    h: 180,
    seed: 7,
    refCtx: ctx,
    states: [
      { shapes: [{ kind: 'circle', cx: 80, cy: 90, r: 34, color: '#59d8ff' }] },
      { shapes: [{ kind: 'rect', x: 180, y: 50, w: 90, h: 80, color: '#ffc25c' }] },
      (sx, w, h) => {
        sx.fillStyle = '#ff6bb5';
        sx.fillRect(110, 40, 100, 100);
      },
    ],
  });

  T.ok('createPool builds exact conserved particle count across all 3 states',
    pool.count === 240 && pool.states.length === 3 && pool.states.every((s) => s.length === 240));

  const transitions = [
    { from: 0, to: 1, at: 10, dur: 24 },
    { from: 1, to: 2, at: 44, dur: 24 },
  ];
  const countsOk = [0, 10, 17, 22, 34, 44, 56, 68, 80].every((f) => fx.particleMorph.at(pool, f, { transitions }).points.length === 240);
  T.ok('particleMorph.at strictly conserves particle count at every frame before, during, and after morphs', countsOk);

  // Verify Morton Z-order spatial coherence: two vertically separated blobs translated right keep top->top & bottom->bottom pairing
  const splitPool = fx.particleMorph.createPool({
    count: 100, w: 400, h: 400, seed: 3,
    states: [
      Array.from({ length: 100 }, (_, i) => (i < 50 ? [60 + (i % 10) * 3, 50 + Math.floor(i / 10) * 3, 255, 255, 255] : [60 + (i % 10) * 3, 330 + Math.floor((i - 50) / 10) * 3, 255, 255, 255])),
      // Deliberately reverse input order in state B: Morton sort must still pair top cluster with top cluster!
      Array.from({ length: 100 }, (_, j) => {
        const i = 99 - j;
        return i < 50 ? [280 + (i % 10) * 3, 50 + Math.floor(i / 10) * 3, 255, 255, 255] : [280 + (i % 10) * 3, 330 + Math.floor((i - 50) / 10) * 3, 255, 255, 255];
      }),
    ],
  });
  let maxDeltaY = 0;
  for (let i = 0; i < 100; i++) {
    maxDeltaY = Math.max(maxDeltaY, Math.abs(splitPool.states[0][i][1] - splitPool.states[1][i][1]));
  }
  T.ok('Morton Z-order pairing keeps top/bottom clusters paired without cross-screen tangles despite reversed input order',
    maxDeltaY < 30, `maxDeltaY=${maxDeltaY.toFixed(1)}px`);

  // Out-of-order frame purity + mockCanvas draw & state preservation
  const s1 = fx.particleMorph.at(pool, 21, { transitions });
  fx.particleMorph.at(pool, 62, { transitions });
  const s2 = fx.particleMorph.at(pool, 21, { transitions });
  T.ok('particleMorph.at is bit-identical out of order', JSON.stringify(s1.points[17]) === JSON.stringify(s2.points[17]));

  ctx.lineWidth = 5;
  ctx.strokeStyle = '#123456';
  fx.particleMorph.draw(ctx, pool, 22, { transitions });
  const buf = cv._buf;
  let litPx = 0;
  for (let i = 0; i < buf.length; i += 4) if (buf[i] + buf[i + 1] + buf[i + 2] > 30) litPx++;
  T.ok('particleMorph.draw renders glowing particles and preserves ctx state',
    litPx > 80 && ctx.lineWidth === 5 && ctx.strokeStyle === '#123456', `litPx=${litPx}`);
}

// 2. fx.lock-on simultaneous convergence & flash ceiling
{
  const pre = fx.lockOnAt(9, { at: 10, dur: 5, fps: 24 });
  const start = fx.lockOnAt(10, { at: 10, dur: 5, fps: 24 });
  const mid = fx.lockOnAt(12, { at: 10, dur: 5, fps: 24 });
  const lock = fx.lockOnAt(15, { at: 10, dur: 5, flashFrames: 3, fps: 24 });
  const afterFlash = fx.lockOnAt(19, { at: 10, dur: 5, flashFrames: 3, fps: 24 });

  T.ok('lockOnAt starts at scale=1.9, rotDeg=45 with flash=0', !pre.active && start.active && Math.abs(start.scale - 1.9) < 1e-6 && Math.abs(start.rotDeg - 45) < 1e-6 && start.flash === 0);
  T.ok('lockOnAt mid-snap interpolates scale & rotation without premature flash', mid.scale < 1.5 && mid.scale > 1.0 && mid.rotDeg > 0 && mid.flash === 0);
  T.ok('lockOnAt converges scale->1, rotDeg->0, and white flash->1 at the exact same lock instant',
    lock.locked && Math.abs(lock.scale - 1.0) < 1e-6 && Math.abs(lock.rotDeg) < 1e-6 && Math.abs(lock.flash - 1.0) < 1e-6 && afterFlash.flash === 0,
    `s=${lock.scale} rot=${lock.rotDeg} flash=${lock.flash}`);

  // Flash ceiling (house-style §6: <= 3 flashes/s by default)
  T.throws('lockOnAt rejects 4 target locks within 1 second by default', () => {
    fx.lockOnAt(20, { hits: [0, 5, 10, 15], fps: 24 });
  });
  const allowed = fx.lockOnAt(20, { hits: [0, 5, 10, 15], fps: 24, allowStrobe: true });
  T.ok('lockOnAt permits >3 locks/s only when allowStrobe: true is explicitly passed', allowed.active);

  const cv = mockCanvas(320, 180);
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#040810';
  ctx.fillRect(0, 0, 320, 180);
  ctx.lineWidth = 4;
  fx.lockOn(ctx, 15, {
    at: 10, dur: 5, box: [90, 50, 180, 130], tag: 'LOCK-01',
    leader: { elbow: [215, 42], to: [295, 42] },
    plate: { x: 215, y: 48, w: 88, h: 36 },
  });
  T.ok('lockOn draws reticle, flash, leader, and plate while preserving ctx.lineWidth', ctx.lineWidth === 4);
}

T.done();
