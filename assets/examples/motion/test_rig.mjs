// test_rig.mjs — unit tests for lib/motion/rig.js (her.ik, liftShadow, withLiftShadow)
import { loadTemplate, mockCanvas, tally } from './_harness.mjs';

const T = tally('rig.js (her.ik & height-linked shadow)');
const W = loadTemplate();
const { ik, liftShadow, withLiftShadow } = W.T3.her;

// 1. 2-bone analytic IK reach, bone length preservation, bend flip, and unreachable straight stretch
{
  const S = [100, 100], Tg = [220, 150], L1 = 90, L2 = 80;
  const solPos = ik(S, Tg, L1, L2, 1);
  const solNeg = ik(S, Tg, L1, L2, -1);

  const d1 = Math.hypot(solPos.elbow[0] - S[0], solPos.elbow[1] - S[1]);
  const d2 = Math.hypot(solPos.hand[0] - solPos.elbow[0], solPos.hand[1] - solPos.elbow[1]);
  T.ok('reachable target: hand lands on exact target and preserves L1 & L2 bone lengths',
    !solPos.stretched &&
    Math.hypot(solPos.hand[0] - Tg[0], solPos.hand[1] - Tg[1]) < 1e-6 &&
    Math.abs(d1 - L1) < 1e-6 && Math.abs(d2 - L2) < 1e-6);
  T.ok('bend=+1 vs bend=-1 mirrors elbow across shoulder->target line',
    Math.hypot(solPos.elbow[0] - solNeg.elbow[0], solPos.elbow[1] - solNeg.elbow[1]) > 40);

  // Unreachable target beyond L1 + L2
  const far = ik([0, 0], [300, 400], 100, 80, 1); // dist = 500 > 180
  T.ok('unreachable target stretches straight toward target (stretched=true, ua == fa, reach == L1+L2)',
    far.stretched &&
    Math.abs(far.upperAngle - far.foreAngle) < 1e-9 &&
    Math.abs(far.hand[0] - 180 * 0.6) < 1e-6 &&
    Math.abs(far.hand[1] - 180 * 0.8) < 1e-6);

  T.throws('ik rejects non-positive bone lengths', () => ik([0, 0], [50, 50], 0, 80, 1));
}

// 2. Height-linked drop-shadow (3..4 px landed -> 30..45 px airborne) & ctx preservation
{
  const sh0 = liftShadow(0);
  const sh1 = liftShadow(1);
  T.ok('landed shadow (lift=0) has 3..4 px offset',
    sh0.offsetX >= 3 && sh0.offsetX <= 4 && sh0.offsetY >= 3 && sh0.offsetY <= 4);
  T.ok('airborne shadow (lift=1) has 30..45 px offset and softer lower alpha',
    sh1.offsetX >= 30 && sh1.offsetX <= 45 && sh1.offsetY >= 30 && sh1.offsetY <= 45 && sh1.alpha < sh0.alpha);

  const cv = mockCanvas(120, 120), ctx = cv.getContext('2d');
  ctx.shadowColor = 'transparent';
  ctx.fillStyle = '#224466';
  withLiftShadow(ctx, 0.8, (c) => { c.fillRect(20, 20, 40, 40); });
  T.ok('withLiftShadow restores ctx shadow & fill state cleanly',
    ctx.shadowColor === 'transparent' && ctx.fillStyle === '#224466');
}

T.done();
