// test_cuts.mjs — unit tests for cuts.js (trans.panels-merge, trans.pip-push, trans.bayer, trans.center-gate, fx.color-wave)
import { page, tally, mockCanvas } from './_harness.mjs';

const T = tally('cuts.js (panels-merge, pip-push, bayer, center-gate, color-wave)');
const W = page({ motion: ['ez', 'probe', 'moves', 'cuts'] });
const { T3 } = W;

function pixelDiff(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > m) m = d; }
  return m;
}

const cFrom = mockCanvas(160, 96), cTo = mockCanvas(160, 96);
cFrom.getContext('2d').fillStyle = '#182438'; cFrom.getContext('2d').fillRect(0, 0, 160, 96);
cTo.getContext('2d').fillStyle = '#d85428'; cTo.getContext('2d').fillRect(0, 0, 160, 96);

// 1. trans.panels-merge: 0.42s default (10f @ 24fps), first-half border disappearance, tau=0.11s flash decay
{
  const pm0 = T3.trans.panelsMergeAt(1, { at: 0, fps: 24 });
  const pmHalf = T3.trans.panelsMergeAt(5, { at: 0, fps: 24 });
  T.ok('panelsMergeAt: default dur = 10f (0.42s @ 24fps) and borders vanish by u >= 0.5', pm0.dur === 10 && pm0.borderAlpha > 0.7 && pmHalf.borderAlpha === 0, `dur=${pm0.dur} bHalf=${pmHalf.borderAlpha}`);
  T.ok('panelsMergeAt: warm-white flash decays exponentially with tau=0.11s', pm0.flashAlpha > pmHalf.flashAlpha && pmHalf.flashAlpha > 0, `f1=${pm0.flashAlpha.toFixed(3)} f5=${pmHalf.flashAlpha.toFixed(3)}`);

  const out = mockCanvas(160, 96), ox = out.getContext('2d');
  T3.trans.panelsMerge(ox, 10, {
    at: 0, dur: 10, to: cTo,
    panels: [{ rect: [4, 4, 72, 88], src: cFrom }, { rect: [84, 4, 72, 88], src: cFrom }],
  });
  const px = ox.getImageData(80, 48, 1, 1).data;
  T.ok('panelsMerge: exact `to` at f >= at + dur', px[0] === 0xd8 && px[1] === 0x54 && px[2] === 0x28);
}

// 2. trans.pip-push: 0.25s push-in (6f), 0.33s pull-out (8f) + stamp
{
  const pIn = T3.trans.pipPushAt(3, { at: 0, mode: 'in', fps: 24 });
  const pOut = T3.trans.pipPushAt(7, { at: 0, mode: 'out', fps: 24 });
  T.ok('pipPushAt: 0.25s push-in (6f) and 0.33s pull-out (8f) with end stamp active', pIn.dur === 6 && pOut.dur === 8 && pOut.stampActive && pOut.stampScale >= 0.95);
}

// 3. trans.bayer: ordered dither to white + swirl + mosaic + endpoints
{
  const out = mockCanvas(160, 96), ox = out.getContext('2d');
  T3.trans.bayer(ox, 0, { from: cFrom, to: cTo, at: 10, dur: 16, force2D: true });
  const p0 = ox.getImageData(40, 40, 1, 1).data;
  T3.trans.bayer(ox, 18, { from: cFrom, to: cTo, at: 10, dur: 16, swirl: 3, mosaic: 8, force2D: true });
  const pMid = ox.getImageData(40, 40, 1, 1).data;
  T3.trans.bayer(ox, 26, { from: cFrom, to: cTo, at: 10, dur: 16, force2D: true });
  const p1 = ox.getImageData(40, 40, 1, 1).data;
  T.ok('bayer: exact `from` at start, pure white at cutAt=0.5, exact `to` at end', p0[0] === 0x18 && pMid[0] === 255 && pMid[1] === 255 && pMid[2] === 255 && p1[0] === 0xd8);
}

// 4. trans.center-gate: symmetric split from centre seam + endpoints
{
  const out = mockCanvas(160, 96), ox = out.getContext('2d');
  T3.trans.centerGate(ox, 18, { from: cFrom, to: cTo, at: 10, dur: 16 });
  const centerPx = ox.getImageData(80, 48, 1, 1).data;
  const edgePx = ox.getImageData(6, 48, 1, 1).data;
  T.ok('centerGate: centre seam opens onto `to` while outer hinged edges still hold `from`', centerPx[0] > 160 && edgePx[0] < 60, `centerR=${centerPx[0]} edgeR=${edgePx[0]}`);
}

// 5. fx.color-wave: shared param schema, bright leading rim, per-item colorWaveColor, out-of-order determinism
{
  const st = T3.fx.colorWaveAt(18, { at: 0, dur: 36, origin: [0, 0], maxRadius: 200, feather: 10, rimWidth: 40, rimColor: '#ffffff', rimMix: 0.6, ease: (u) => u });
  // radius = 100: inside at x=20 (mix=1, rim=0), rim zone at x=75 (mix>0.9, rim>0.2), outside at x=150 (mix=0)
  const sIn = st.sample(20, 0);
  const sRim = st.sample(75, 0);
  const sOut = st.sample(150, 0);
  T.ok('colorWaveAt: inside=new, leading rim=bright, outside=old', sIn.mix === 1 && sIn.rim === 0 && sRim.mix > 0.9 && sRim.rim > 0.25 && sOut.mix === 0, JSON.stringify({ sIn, sRim, sOut }));

  const cIn = T3.fx.colorWaveColor(20, 0, '#202020', '#2060c0', st);
  const cRim = T3.fx.colorWaveColor(75, 0, '#202020', '#2060c0', st);
  const cOut = T3.fx.colorWaveColor(150, 0, '#202020', '#2060c0', st);
  T.ok('colorWaveColor: outside=colA, inside=colB, rim brighter than colB', cOut === '#202020' && cIn === '#2060c0' && parseInt(cRim.slice(1, 3), 16) > 0x40, `${cOut} -> ${cRim} -> ${cIn}`);

  const w1 = mockCanvas(120, 72), w2 = mockCanvas(120, 72);
  T3.fx.colorWave(w1.getContext('2d'), 15, { from: cFrom, to: cTo, at: 10, dur: 20, force2D: true });
  T3.fx.colorWave(w2.getContext('2d'), 24, { from: cFrom, to: cTo, at: 10, dur: 20, force2D: true });
  T3.fx.colorWave(w2.getContext('2d'), 15, { from: cFrom, to: cTo, at: 10, dur: 20, force2D: true });
  T.ok('colorWave: out-of-order renders are pixel-identical', pixelDiff(w1._buf, w2._buf) === 0);
}

// 6. Error checks
T.throws('panelsMerge rejects empty panels', () => T3.trans.panelsMerge(mockCanvas(32, 32).getContext('2d'), 0, { to: cTo, panels: [] }));
T.throws('pipPushAt rejects invalid mode', () => T3.trans.pipPushAt(0, { mode: 'sideways' }));
T.throws('bayer rejects missing sources', () => T3.trans.bayer(mockCanvas(32, 32).getContext('2d'), 0, { from: cFrom }));
T.throws('centerGate rejects dur <= 0', () => T3.trans.centerGateAt(0, { dur: 0 }));
T.throws('colorWaveColor rejects invalid waveState', () => T3.fx.colorWaveColor(0, 0, '#000', '#fff', {}));

T.done();
