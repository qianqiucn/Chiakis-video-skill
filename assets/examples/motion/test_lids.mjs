// test_lids.mjs — pure curve, crease-based upper/lower lid travel ratio (> 2x), lash/glint/leak envelopes, endpoints, and T3MotionError checks for lib/motion/lids.js.
// Full browser pixel checks live in assets/examples/tools/test_motion_r5_pixels.mjs.
// Run: node test_lids.mjs   (exit 1 on any failure)
import { loadTemplate, tally } from './_harness.mjs';

const T = tally('lids.js (her.eye-open)');
const { T3 } = loadTemplate();
const { eyeOpenAt, eyeOpen, eyes } = T3.her;

T.ok('lids.js coexists with her2d.js on T3.her', typeof eyes === 'function' && typeof eyeOpen === 'function' && typeof eyeOpenAt === 'function');

// 1. p curve, crease = 0.5 upper/lower lid trajectories, > 2x travel ratio, lashA, glintA, leakA, and endpoints
{
  const opts = {
    at: 100,
    dur: 25,
    eyes: [
      { cx: 520, cy: 400, w: 120, h: 60, tilt: 0 },
      { cx: 760, cy: 404, w: 116, h: 58, tilt: -4 },
    ],
    lash: { w: 5, color: '#1a1414', a: 0.85 },
    glint: { lead: 28, r: 6, a: 0.9 },
    leak: { color: '#bfefff', a: 0.5 },
  };

  const sPreLead = eyeOpenAt(72, opts); // at - lead = 72
  const sMidLead = eyeOpenAt(92, opts); // inside glint pre-lead
  const sAt = eyeOpenAt(100, opts);
  const sLeak = eyeOpenAt(108, opts);   // p ~ 0.20 inside [0.05, 0.4]
  const sMid = eyeOpenAt(113, opts);    // p > 0.5
  const sEnd = eyeOpenAt(125, opts);    // at + dur
  const sPast = eyeOpenAt(140, opts);

  T.ok('at f <= at - glint.lead all dynamic alphas and p are 0',
    sPreLead.p === 0 && sPreLead.lashA === 0 && sPreLead.glintA === 0 && sPreLead.leakA === 0);
  T.ok('glint rises ahead of at (between at - lead and at) while p stays 0',
    sMidLead.p === 0 && sMidLead.glintA > 0.5 && sAt.glintA === 0.9 && sAt.p === 0);
  T.ok('leak glows only during early slit opening p in (0.05, 0.4)',
    sLeak.p > 0.05 && sLeak.p < 0.4 && sLeak.leakA > 0.1 && sAt.leakA === 0 && sMid.leakA === 0 && sEnd.leakA === 0);
  T.ok('lash holds ~0.85 until p > 0.9 and fades completely to 0 at p >= 1',
    sMid.lashA === 0.85 && eyeOpenAt(117, opts).lashA === 0.85 && eyeOpenAt(123, opts).lashA < sMid.lashA && sEnd.lashA === 0);
  T.ok('at f >= at + dur: p = 1 and lashA = glintA = leakA = 0',
    sEnd.p === 1 && sEnd.lashA === 0 && sEnd.glintA === 0 && sEnd.leakA === 0 && sPast.p === 1);

  // Monotone lidY lifting upward (decreasing Y) and lowerY settling downward (increasing Y, arriving by p=0.4)
  const ys0 = [], ys1 = [], low0 = [];
  for (let f = 100; f <= 125; f++) {
    const st = eyeOpenAt(f, opts);
    ys0.push(st.lidY[0]);
    ys1.push(st.lidY[1]);
    low0.push(st.lowerY[0]);
  }
  const monoUp0 = ys0.every((y, i) => i === 0 || y <= ys0[i - 1] + 1e-9);
  const monoUp1 = ys1.every((y, i) => i === 0 || y <= ys1[i - 1] + 1e-9);
  const monoLow0 = low0.every((y, i) => i === 0 || y >= low0[i - 1] - 1e-9);
  // For eye 0: cy = 400, ry = 30, default crease = 0.5 -> closed y = 415, open top = 370 (travel 45 px), open bottom = 430 (travel 15 px)
  T.ok('lidY lifts monotonically from cy + crease*ry (415) to cy - ry (370), lowerY settles to cy + ry (430)',
    monoUp0 && monoUp1 && monoLow0 && Math.abs(ys0[0] - 415) < 1e-6 && Math.abs(ys0[ys0.length - 1] - 370) < 1e-6 && Math.abs(low0[0] - 415) < 1e-6 && Math.abs(low0[low0.length - 1] - 430) < 1e-6,
    `upper: ${ys0[0].toFixed(1)} -> ${ys0[ys0.length - 1].toFixed(1)}, lower: ${low0[0].toFixed(1)} -> ${low0[low0.length - 1].toFixed(1)}`);

  const upperTravel0 = Math.abs(ys0[ys0.length - 1] - ys0[0]);
  const lowerTravel0 = Math.abs(low0[low0.length - 1] - low0[0]);
  T.ok('upper lid displacement exceeds 2x lower lid displacement (3.0x with default crease = 0.5)',
    upperTravel0 > 2 * lowerTravel0,
    `upperTravel=${upperTravel0.toFixed(1)}px vs lowerTravel=${lowerTravel0.toFixed(1)}px (ratio ${(upperTravel0 / lowerTravel0).toFixed(2)}x)`);

  // Lower lid already settled at +1 once p >= 0.4
  T.ok('lower lid finishes settling by p >= 0.4 while upper lid continues lifting',
    sMid.p > 0.4 && Math.abs(sMid.lowerY[0] - 430) < 1e-6 && sMid.lidY[0] > 375);

  // Custom crease option works
  const sCustom = eyeOpenAt(100, Object.assign({}, opts, { crease: 0.4 }));
  T.ok('custom crease shifts closed slit position (cy + crease * ry)', Math.abs(sCustom.lidY[0] - 412) < 1e-6 && Math.abs(sCustom.lowerY[0] - 412) < 1e-6);

  // Purity
  const a = eyeOpenAt(111.25, opts), b = eyeOpenAt(111.25, opts);
  T.ok('eyeOpenAt is pure in fractional frame f', JSON.stringify(a) === JSON.stringify(b));
}

// 2. T3MotionError validation
T.throws('missing eyes throws T3MotionError', () => eyeOpenAt(10, { at: 0, eyes: [] }));
T.throws('invalid eye size throws T3MotionError', () => eyeOpenAt(10, { at: 0, eyes: [{ cx: 50, cy: 50, w: 0, h: 20 }] }));
T.throws('crease out of range throws T3MotionError', () => eyeOpenAt(10, { at: 0, eyes: [{ cx: 50, cy: 50, w: 40, h: 20 }], crease: 1.2 }));
T.throws('negative feather throws T3MotionError', () => eyeOpenAt(10, { at: 0, eyes: [{ cx: 50, cy: 50, w: 40, h: 20 }], feather: -1 }));
T.throws('eyeOpen without closed/open plates throws T3MotionError', () => eyeOpen({ canvas: { width: 100, height: 100 }, save() {} }, 10, { at: 0, eyes: [{ cx: 50, cy: 50, w: 40, h: 20 }] }));

T.done();
