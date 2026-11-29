// test_papercam.mjs — unit tests for lib/motion/papercam.js (cam.paper, cam.look-lag)
import { loadTemplate, mockCanvas, tally } from './_harness.mjs';

const T = tally('papercam.js (cam.paper, cam.look-lag)');
const W = loadTemplate();
const { paper, lookLag } = W.T3.cam;

// 1. cam.paper w2s <-> s2w roundtrip, log-zoom mix, viewRect, and pinned annotation
{
  const cam = paper.create({ x: 420, y: -85, zoom: 1.85, roll: -14, sx: 8, sy: -5, vw: 1920, vh: 1080 });
  const sc = paper.w2s(cam, 512.5, 33.25);
  const wd = paper.s2w(cam, sc[0], sc[1]);
  T.ok('w2s and s2w are exact inverses under translation, zoom, roll, and shake',
    Math.abs(wd[0] - 512.5) < 1e-7 && Math.abs(wd[1] - 33.25) < 1e-7, `${wd[0]}, ${wd[1]}`);

  const vr = paper.viewRect(cam, 0);
  T.ok('viewRect encloses camera center (x, y)',
    vr[0] < cam.x && cam.x < vr[2] && vr[1] < cam.y && cam.y < vr[3]);

  const mMid = paper.mix({ x: 0, y: 0, zoom: 1 }, { x: 100, y: 50, zoom: 4 }, 0.5);
  T.ok('paper.mix interpolates zoom in log space (geometric mean sqrt(1*4) = 2)',
    Math.abs(mMid.zoom - 2) < 1e-9 && Math.abs(mMid.x - 50) < 1e-9);

  const p = paper.pin(cam, [500, 20], { dx: 30, dy: -20 });
  const expectedDot = paper.w2s(cam, 500, 20);
  T.ok('paper.pin tracks world point onto exact screen coordinates',
    Math.hypot(p.dotScreen[0] - expectedDot[0], p.dotScreen[1] - expectedDot[1]) < 1e-9);

  const cv = mockCanvas(320, 180), ctx = cv.getContext('2d');
  ctx.fillStyle = '#445566';
  paper.annotate(ctx, 24, { cam: { x: 160, y: 90, zoom: 1.2, vw: 320, vh: 180 }, anchor: [140, 90], text: '1998', at: 0, dur: 20 });
  T.ok('paper.annotate draws non-empty pixels and preserves ctx state',
    cv._buf.some((v) => v > 0) && ctx.fillStyle === '#445566');
}

// 2. cam.look-lag: closed-form critical/exponential lag, zero overshoot, order independence (pure in f)
{
  const keys = [
    { f: 0, dir: [1, 0, 0] },
    { f: 0.001, dir: [0, 1, 0] },
  ];
  const at0 = lookLag(0, { keys, tau: 10, mode: 'critical' });
  const atMid = lookLag(8, { keys, tau: 10, mode: 'critical' });
  const atLate = lookLag(80, { keys, tau: 10, mode: 'critical' });
  const atMidAgain = lookLag(8, { keys, tau: 10, mode: 'critical' });

  T.ok('lookLag starts at initial direction, lags smoothly at f=8, and converges to [0,1,0] at f=80',
    Math.abs(at0.dir[0] - 1) < 1e-4 &&
    atMid.dir[0] > 0.15 && atMid.dir[1] > 0.15 &&
    Math.abs(atLate.dir[1] - 1) < 1e-4);
  T.ok('lookLag(keys) is 100% pure in f (calling f=80 then f=8 returns identical vector)',
    atMid.dir.every((v, i) => v === atMidAgain.dir[i]));

  // Critically damped response must stay in first quadrant (zero negative overshoot!)
  let overshoot = false;
  for (let f = 0; f <= 60; f += 0.5) {
    const r = lookLag(f, { keys, tau: 10, mode: 'critical' });
    if (r.dir[0] < -1e-6 || r.dir[1] < -1e-6) overshoot = true;
  }
  T.ok('critically-damped lookLag has zero overshoot across entire transition', !overshoot);

  // Callback target(f) mode also pure across reverse frame order
  const targetFn = (u) => [Math.cos(u * 0.08) * 100, Math.sin(u * 0.08) * 100];
  const fnA = lookLag(42.25, { target: targetFn, eye: [0, 0], tau: 6, mode: 'exp' });
  lookLag(120, { target: targetFn, eye: [0, 0], tau: 6, mode: 'exp' });
  lookLag(3, { target: targetFn, eye: [0, 0], tau: 6, mode: 'exp' });
  const fnB = lookLag(42.25, { target: targetFn, eye: [0, 0], tau: 6, mode: 'exp' });
  T.ok('lookLag(targetFn) is order-independent across arbitrary forward/backward seeks',
    fnA.dir.every((v, i) => Math.abs(v - fnB.dir[i]) < 1e-12));
}

T.done();
