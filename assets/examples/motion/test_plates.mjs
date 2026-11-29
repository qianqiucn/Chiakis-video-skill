// test_plates.mjs — unit tests for plates.js (fx.plates, trans.squeegee, trans.reink)
import { page, tally, mockCanvas } from './_harness.mjs';

const T = tally('plates.js (fx.plates, trans.squeegee, trans.reink)');
const W = page({ motion: ['ez', 'probe', 'moves', 'timing', 'plates'] });
const { T3 } = W;

function pixelDiff(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > m) m = d; }
  return m;
}

// 1. fx.plates.offsets: 1.5..2.5 px magnitude, distinct directions, deterministic
{
  const offs = T3.fx.plates.offsets(4, { radius: [1.5, 2.5], seed: 7 });
  const offs2 = T3.fx.plates.offsets(4, { radius: [1.5, 2.5], seed: 7 });
  const magsOk = offs.every(([dx, dy]) => {
    const m = Math.hypot(dx, dy);
    return m >= 1.499 && m <= 2.501;
  });
  const angles = offs.map(([dx, dy]) => Math.atan2(dy, dx));
  let sepOk = true;
  for (let i = 0; i < angles.length; i++) {
    for (let j = i + 1; j < angles.length; j++) {
      let diff = Math.abs(angles[i] - angles[j]);
      if (diff > Math.PI) diff = Math.PI * 2 - diff;
      if (diff < 0.4) sepOk = false;
    }
  }
  T.ok('plates.offsets: all magnitudes within [1.5, 2.5] px and directions well-separated', magsOk && sepOk, JSON.stringify(offs));
  T.ok('plates.offsets: deterministic in seed', JSON.stringify(offs) === JSON.stringify(offs2));
}

// 2. fx.plates.bandSteps: progressively thinning stripes + ctx state preservation
{
  const cv = mockCanvas(120, 100), gx = cv.getContext('2d');
  gx.globalAlpha = 0.82;
  const res = T3.fx.plates.bandSteps(gx, { x: 10, y0: 10, w: 100, y1: 90, n: 5, colorA: '#f5c978', colorB: '#e8866a' });
  T.ok('plates.bandSteps: returns 5 progressively thinning bands', res.bands.length === 5 && res.bands[0].thickness > res.bands[4].thickness);
  T.ok('plates.bandSteps: preserves ctx globalAlpha', Math.abs(gx.globalAlpha - 0.82) < 1e-9);
}

// 3. fx.plates.stampLayer + seal
{
  const cv = mockCanvas(120, 80), gx = cv.getContext('2d');
  const s0 = T3.fx.plates.stampLayer(gx, (c) => { c.fillStyle = '#1d3a66'; c.fillRect(10, 10, 80, 50); }, 0.2, { reg: [2, -1], shift: [5, -4] });
  const s1 = T3.fx.plates.stampLayer(gx, (c) => { c.fillStyle = '#1d3a66'; c.fillRect(10, 10, 80, 50); }, 1.0, { reg: [2, -1], shift: [5, -4] });
  T.ok('plates.stampLayer: slides from shift [5,-4] toward reg [2,-1] onto exact register at reveal=1', s0.ox > 2.5 && s0.oy < -1.5 && s1.ox === 2 && s1.oy === -1, `ox0=${s0.ox} ox1=${s1.ox}`);

  const slPre = T3.fx.plates.seal(gx, 9, { at: 10, dur: 5, text: '印' });
  const slHit = T3.fx.plates.seal(gx, 10, { at: 10, dur: 5, text: '印', shakeAmp: 8, flashAlpha: 0.25 });
  const slDone = T3.fx.plates.seal(gx, 16, { at: 10, dur: 5, text: '印', shakeAmp: 8 });
  T.ok('plates.seal: inactive before `at`, 1.35 scale + flash + shake on hit, settles to 1.0', !slPre.active && Math.abs(slHit.scale - 1.35) < 1e-6 && slHit.flash > 0.2 && Math.hypot(slHit.dx, slHit.dy) > 0 && slDone.landed && slDone.scale === 1.0);
}

// 4. trans.squeegee (constant velocity + 0.5-beat accent lag + 26px ragged wipe) & trans.reink (~0.35s)
{
  const sq = T3.trans.squeegeeAt(6, { at: 0, dur: 12, bpm: 120, fps: 24, accentLagBeats: 0.5 });
  // At 120 BPM, 1 beat = 0.5s = 12f => 0.5 beat lag = 6f! So at f=6, mainP = 0.5 and accentP = 0!
  const sq2 = T3.trans.squeegeeAt(12, { at: 0, dur: 12, bpm: 120, fps: 24, accentLagBeats: 0.5 });
  T.ok('squeegeeAt: constant linear velocity and exact 0.5-beat (6f @ 120bpm) accent lag', Math.abs(sq.mainP - 0.5) < 1e-9 && sq.accentP === 0 && sq.lagFrames === 6 && sq2.mainP === 1 && Math.abs(sq2.accentP - 0.5) < 1e-9);

  const wp = T3.trans.wipePoints([0, 0, 200, 120], 'down', 0.5, 3, 26, 5);
  const ys = wp.poly.slice(1, -1).map((p) => p[1]);
  const spanY = Math.max(...ys) - Math.min(...ys);
  T.ok('wipePoints: ragged squeegee front spans ~26 units of streak depth', spanY > 8 && spanY <= 26.01, `spanY=${spanY.toFixed(2)}`);

  // reink endpoints & out-of-order determinism
  const rA = mockCanvas(120, 72), rB = mockCanvas(120, 72);
  const drawS = (col) => (c, w, h) => { c.fillStyle = col; c.fillRect(0, 0, w, h); };
  T3.trans.reink(rA.getContext('2d'), 10, { at: 10, dur: 8, from: drawS('#112233'), to: drawS('#dd4422') });
  const pStart = rA.getContext('2d').getImageData(60, 36, 1, 1).data;
  T3.trans.reink(rA.getContext('2d'), 18, { at: 10, dur: 8, from: drawS('#112233'), to: drawS('#dd4422') });
  const pEnd = rA.getContext('2d').getImageData(60, 36, 1, 1).data;
  T.ok('reink: exact `from` at f <= at and exact `to` at f >= at + dur', pStart[0] === 0x11 && pEnd[0] === 0xdd);

  T3.trans.reink(rA.getContext('2d'), 14, { at: 10, dur: 8, from: drawS('#112233'), to: drawS('#dd4422') });
  T3.trans.reink(rB.getContext('2d'), 17, { at: 10, dur: 8, from: drawS('#112233'), to: drawS('#dd4422') });
  T3.trans.reink(rB.getContext('2d'), 14, { at: 10, dur: 8, from: drawS('#112233'), to: drawS('#dd4422') });
  T.ok('reink: out-of-order renders are pixel-identical', pixelDiff(rA._buf, rB._buf) === 0);
}

// 5. Error checks
T.throws('plates.offsets rejects count < 1', () => T3.fx.plates.offsets(0));
T.throws('squeegee rejects invalid dir', () => T3.trans.squeegee(mockCanvas(32, 32).getContext('2d'), 0, { dir: 'diagonal' }));
T.throws('reink rejects missing from/to', () => T3.trans.reink(mockCanvas(32, 32).getContext('2d'), 0, { from: null }));

T.done();
