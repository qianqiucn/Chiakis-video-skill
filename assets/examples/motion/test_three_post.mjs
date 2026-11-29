// Unit tests for lib/motion/three_post.js:
//   - fx.env-sweep (`T3.fx.envSweep.at` pure sweep math, beat lock, alternating directions)
//   - fx.color-wave3d (`T3.fx.colorWave3d.at` parameter parity with 2D `fx.color-wave`, 2D XZ ring vs 3D sphere)
//   - Lazy `window.THREE` guard (`T3MotionError` naming Three.js when `create()`/`material()`/`update()` called without THREE)
import { loadTemplate, page, tally } from './_harness.mjs';

const T = tally('three_post.js (fx.env-sweep, fx.dof3d, fx.ao3d, fx.color-wave3d, fx.lineart)');
const W = loadTemplate();
const { fx } = W.T3;

// 1. fx.env-sweep pure schedule math
{
  const sBefore = fx.envSweep.at(5, { at: 10, dur: 20, azimuth: 0, arc: 2.4, intensity: 6 });
  const sMid = fx.envSweep.at(20, { at: 10, dur: 20, azimuth: 0, arc: 2.4, intensity: 6 });
  const sAfter = fx.envSweep.at(35, { at: 10, dur: 20, azimuth: 0, arc: 2.4, intensity: 6 });
  T.ok('envSweep.at inactive before `at` and after `at + dur`', !sBefore.active && sBefore.intensity === 0 && !sAfter.active && sAfter.intensity === 0);
  T.ok('envSweep.at peaks at midpoint with sweepX near 0', sMid.active && Math.abs(sMid.sweepX) < 0.05 && sMid.intensity > 5.5, `sweepX=${sMid.sweepX.toFixed(3)} I=${sMid.intensity.toFixed(2)}`);

  const b0Start = fx.envSweep.at(16, { beats: [20, 48], sweepSec: 0.5, fps: 24 });
  const b0End = fx.envSweep.at(27, { beats: [20, 48], sweepSec: 0.5, fps: 24 });
  const b1Start = fx.envSweep.at(44, { beats: [20, 48], sweepSec: 0.5, fps: 24 });
  const b1End = fx.envSweep.at(55, { beats: [20, 48], sweepSec: 0.5, fps: 24 });
  T.ok('envSweep.at beat mode alternates arc direction across consecutive beats',
    b0Start.sweepX < b0End.sweepX && b1Start.sweepX > b1End.sweepX,
    `b0:${b0Start.sweepX.toFixed(2)}->${b0End.sweepX.toFixed(2)}, b1:${b1Start.sweepX.toFixed(2)}->${b1End.sweepX.toFixed(2)}`);

  const a = fx.envSweep.at(18, { at: 10, dur: 24 });
  fx.envSweep.at(99, { beats: [90, 110] });
  const b = fx.envSweep.at(18, { at: 10, dur: 24 });
  T.ok('envSweep.at is pure across out-of-order calls', JSON.stringify(a) === JSON.stringify(b));
}

// 2. fx.color-wave3d parameter parity with 2D fx.color-wave
{
  const shared = {
    at: 20, dur: 40, origin: [12, -8], maxRadius: 50,
    feather: 2.5, rimWidth: 6.0, rimColor: '#fff4cc', rimMix: 0.62, ease: 'power2.out',
  };
  const w2 = fx.colorWaveAt(36, shared);
  const w3 = fx.colorWave3d.at(36, shared);
  T.ok('colorWave3d.at accepts exact same parameter schema as 2D colorWaveAt',
    w3.active === w2.active && Math.abs(w3.progress - w2.progress) < 1e-9 &&
    w3.feather === shared.feather && w3.rimWidth === shared.rimWidth &&
    w3.rimColor === shared.rimColor && Math.abs(w3.rimMix - shared.rimMix) < 1e-9,
    `p2=${w2.progress} p3=${w3.progress}`);
  T.ok('colorWave3d.at maps 2-element origin [x, z] to ground ring (planeXZ=true) and 3-element [x, y, z] to 3D sphere',
    w3.planeXZ === true && w3.origin[0] === 12 && w3.origin[1] === 0 && w3.origin[2] === -8 &&
    fx.colorWave3d.at(36, { origin: [1, 2, 3] }).planeXZ === false);
}

// 3. Lazy Three.js resolution & error guards
{
  T.throws('envSweep.create without window.THREE throws T3MotionError', () => fx.envSweep.create({}, {}));
  T.throws('dof3d.create without window.THREE throws T3MotionError', () => fx.dof3d.create({}, {}, {}));
  T.throws('ao3d.create without window.THREE throws T3MotionError', () => fx.ao3d.create({}, {}, {}));
  T.throws('colorWave3d.material without window.THREE throws T3MotionError', () => fx.colorWave3d.material({}));
  T.throws('colorWave3d.update without window.THREE throws T3MotionError', () => fx.colorWave3d.update([], 0, {}));
  T.throws('lineart.create without window.THREE throws T3MotionError', () => fx.lineart.create({}, {}, {}));
  T.throws('envSweep.at non-finite frame throws T3MotionError', () => fx.envSweep.at(NaN, {}));

  const P2 = page({ motion: ['ez', 'probe', 'moves', 'three_post'] });
  T.throws('duplicate three_post load throws T3MotionError', () => P2.__load('lib/motion/three_post.js'));
}

T.done();
