// test_halftone.mjs — unit tests for halftone.js (trans.dot-zoom, trans.halftone-wipe, T3.fx.benDay)
import { page, tally, mockCanvas } from './_harness.mjs';

const T = tally('halftone.js (trans.dot-zoom, trans.halftone-wipe)');
const W = page({ motion: ['ez', 'probe', 'moves', 'halftone'] });
const { T3 } = W;

function pixelDiff(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > m) m = d; }
  return m;
}

// 1. dotZoomAt log-space zoom interpolation & anti-moire cellPx blend
{
  const linear = (u) => u;
  const mid = T3.trans.dotZoomAt(10, { at: 0, dur: 20, mode: 'pull', zoomFrom: 81, zoomTo: 1, cell: 8, ease: linear });
  T.ok('dotZoomAt: log-space midpoint zoom(0.5) === sqrt(81 * 1) = 9', Math.abs(mid.zoom - 9) < 1e-9, `zoom=${mid.zoom}`);

  const tiny = T3.trans.dotZoomAt(20, { at: 0, dur: 20, mode: 'pull', zoomFrom: 80, zoomTo: 0.2, cell: 8, fadePx: [2.2, 4.5] });
  T.ok('dotZoomAt: cellPx = 1.6 (< 2.2 px) fades dotBlend to 0 (flat tint)', Math.abs(tiny.cellPx - 1.6) < 1e-9 && tiny.dotBlend === 0, `cellPx=${tiny.cellPx} blend=${tiny.dotBlend}`);

  const huge = T3.trans.dotZoomAt(0, { at: 0, dur: 20, mode: 'pull', zoomFrom: 80, zoomTo: 1, cell: 8, fadePx: [2.2, 4.5] });
  T.ok('dotZoomAt: cellPx = 640 (> 4.5 px) keeps full Ben-Day dotBlend = 1', huge.dotBlend === 1);
}

// 2. benDay CPU anti-moire flat tint vs zoomed Ben-Day dots
{
  const src = mockCanvas(80, 60);
  const sx = src.getContext('2d');
  sx.fillStyle = '#d07070';
  sx.fillRect(0, 0, 80, 60);

  const flatCv = mockCanvas(80, 60), fx = flatCv.getContext('2d');
  T3.fx.benDay(fx, { src, zoom: 0.2, cell: 8, fadePx: [2.2, 4.5], force2D: true });
  const fd = fx.getImageData(0, 0, 80, 60).data;
  let varFlat = 0;
  for (let i = 4; i < fd.length; i += 4) varFlat = Math.max(varFlat, Math.abs(fd[i] - fd[0]), Math.abs(fd[i + 1] - fd[1]));
  T.ok('benDay: sub-2px cellPx renders uniform moire-free flat tint (max pixel spread === 0)', varFlat === 0, `spread=${varFlat}`);

  const dotCv = mockCanvas(80, 60), dx = dotCv.getContext('2d');
  T3.fx.benDay(dx, { src, zoom: 3.0, cell: 8, fadePx: [2.2, 4.5], force2D: true });
  const dd = dx.getImageData(0, 0, 80, 60).data;
  let minG = 255, maxG = 0;
  for (let i = 0; i < dd.length; i += 4) { minG = Math.min(minG, dd[i + 1]); maxG = Math.max(maxG, dd[i + 1]); }
  T.ok('benDay: zoomed cellPx=24 renders distinct ink dots on paper (contrast > 100)', maxG - minG > 100, `minG=${minG} maxG=${maxG}`);
}

// 3. halftoneWipe endpoints, ~0.44s default duration, 100% solid midpoint cover, and ctx state preservation
{
  const stDef = T3.trans.halftoneWipeAt(5, { at: 0, fps: 24 });
  T.ok('halftoneWipeAt: default duration is ~0.44s (11 frames at 24 fps)', stDef.dur === 11, `dur=${stDef.dur}`);

  const cFrom = mockCanvas(160, 96), cTo = mockCanvas(160, 96);
  cFrom.getContext('2d').fillStyle = '#102030'; cFrom.getContext('2d').fillRect(0, 0, 160, 96);
  cTo.getContext('2d').fillStyle = '#d04050'; cTo.getContext('2d').fillRect(0, 0, 160, 96);

  const out = mockCanvas(160, 96), ox = out.getContext('2d');

  T3.trans.halftoneWipe(ox, 0, { from: cFrom, to: cTo, at: 10, dur: 12, step: 40, color: '#ffd21f' });
  const p0 = ox.getImageData(80, 48, 1, 1).data;
  T.ok('halftoneWipe: f <= at renders exact `from`', p0[0] === 0x10 && p0[1] === 0x20 && p0[2] === 0x30);

  T3.trans.halftoneWipe(ox, 16, { from: cFrom, to: cTo, at: 10, dur: 12, step: 40, color: '#ffd21f' });
  const midData = ox.getImageData(0, 0, 160, 96).data;
  let allYellow = true;
  for (let i = 0; i < midData.length; i += 4) {
    if (midData[i] !== 0xff || midData[i + 1] !== 0xd2 || midData[i + 2] !== 0x1f) { allYellow = false; break; }
  }
  T.ok('halftoneWipe: u = 0.5 achieves 100% solid wipe-colour coverage with zero leaks', allYellow);

  T3.trans.halftoneWipe(ox, 22, { from: cFrom, to: cTo, at: 10, dur: 12, step: 40, color: '#ffd21f' });
  const p1 = ox.getImageData(80, 48, 1, 1).data;
  T.ok('halftoneWipe: f >= at + dur renders exact `to`', p1[0] === 0xd0 && p1[1] === 0x40 && p1[2] === 0x50);

  ox.globalAlpha = 0.77;
  ox.fillStyle = '#123456';
  T3.trans.halftoneWipe(ox, 14, { from: cFrom, to: cTo, at: 10, dur: 12, step: 40, color: '#ffd21f' });
  T.ok('halftoneWipe: preserves ctx globalAlpha and fillStyle', Math.abs(ox.globalAlpha - 0.77) < 1e-9 && ox.fillStyle === '#123456');

  // Out-of-order determinism
  const d1 = mockCanvas(120, 72), d2 = mockCanvas(120, 72);
  T3.trans.dotZoom(d1.getContext('2d'), 14, { to: cTo, at: 10, dur: 20, force2D: true });
  T3.trans.dotZoom(d2.getContext('2d'), 25, { to: cTo, at: 10, dur: 20, force2D: true });
  T3.trans.dotZoom(d2.getContext('2d'), 14, { to: cTo, at: 10, dur: 20, force2D: true });
  T.ok('dotZoom: out-of-order renders are pixel-identical', pixelDiff(d1._buf, d2._buf) === 0);
}

// 4. Error checks
T.throws('dotZoomAt rejects dur <= 0', () => T3.trans.dotZoomAt(0, { dur: 0 }));
T.throws('dotZoomAt rejects invalid mode', () => T3.trans.dotZoomAt(0, { mode: 'spin' }));
T.throws('benDay rejects zoom <= 0', () => T3.fx.benDay(mockCanvas(32, 32).getContext('2d'), { zoom: 0 }));
T.throws('halftoneWipe rejects missing sources', () => T3.trans.halftoneWipe(mockCanvas(32, 32).getContext('2d'), 5, { from: null }));
T.throws('duplicate halftone.js load throws T3MotionError', () => W.__load('lib/motion/halftone.js'));

T.done();
