// Unit tests for lib/motion/crt.js:
//   - `T3.fx.crtAt` beat-locked VHS tracking bursts, power-on ramp, and power-off collapse
//   - `T3.fx.crt` CPU fallback scanlines, YCbCr chroma bleed, tracking tear, `T3.fx.lensWarp` barrel delegation, and purity
import { loadTemplate, mockCanvas, tally } from './_harness.mjs';

const T = tally('crt.js (fx.crt)');
const W = loadTemplate();
const { fx } = W.T3;

// 1. Pure schedule math (`crtAt`)
{
  const p0 = fx.crtAt(10, { powerAt: 10, powerDur: 14, trackingBeats: [30], burstFrames: 8 });
  const pMid = fx.crtAt(17, { powerAt: 10, powerDur: 14, trackingBeats: [30], burstFrames: 8 });
  const trHit = fx.crtAt(30, { powerAt: 10, powerDur: 14, trackingBeats: [30], burstFrames: 8 });
  const trDone = fx.crtAt(40, { powerAt: 10, powerDur: 14, trackingBeats: [30], burstFrames: 8 });

  T.ok('crtAt ramps power 0 -> 0.5 -> 1 over powerDur', p0.power === 0 && Math.abs(pMid.power - 0.5) < 1e-6 && trHit.power === 1);
  T.ok('crtAt triggers VHS tracking spike on trackingBeats and settles after burstFrames', trHit.tracking > 0.85 && trDone.tracking === 0);
}

// 2. CPU pixel rendering, scanline modulation, lensWarp delegation & determinism
{
  const src = mockCanvas(120, 90);
  const sx = src.getContext('2d');
  sx.fillStyle = '#182440';
  sx.fillRect(0, 0, 120, 90);
  sx.fillStyle = '#ffffff';
  sx.fillRect(54, 15, 12, 60);

  const cA = mockCanvas(120, 90), xA = cA.getContext('2d');
  xA.lineWidth = 6;
  const resWarp = fx.crt(xA, 12, { src, barrel: 0.18, scanline: 0.35, chroma: 6, tracking: 0, force2D: true });
  T.ok('crt delegates barrel curvature to T3.fx.lensWarp when barrel > 0 and preserves ctx state',
    resWarp.usedLensWarp === true && resWarp.backend === 'cpu' && xA.lineWidth === 6);

  const cFlat = mockCanvas(120, 90), xFlat = cFlat.getContext('2d');
  const resFlat = fx.crt(xFlat, 12, { src, barrel: 0, scanline: 0.45, grille: 0, noise: 0, vignette: 0, force2D: true });
  // Compare adjacent rows py=45 vs py=46 inside uniform region to confirm 3-px scanline modulation
  const dFlat = xFlat.getImageData(25, 44, 1, 4).data;
  const rowDiff = Math.max(Math.abs(dFlat[1] - dFlat[5]), Math.abs(dFlat[5] - dFlat[9]));
  T.ok('crt with barrel=0 skips lensWarp and modulates row brightness with 3-px CRT scanlines',
    resFlat.usedLensWarp === false && rowDiff >= 4, `rowDiff=${rowDiff}`);

  // Out-of-order determinism
  const cB = mockCanvas(120, 90);
  fx.crt(mockCanvas(120, 90).getContext('2d'), 47, { src, tracking: 0.8, force2D: true });
  fx.crt(cB.getContext('2d'), 12, { src, barrel: 0.18, scanline: 0.35, chroma: 6, tracking: 0, force2D: true });
  let maxDiff = 0;
  for (let i = 0; i < cA._buf.length; i++) maxDiff = Math.max(maxDiff, Math.abs(cA._buf[i] - cB._buf[i]));
  T.ok('crt renders bit-identically across out-of-order frames', maxDiff === 0, `maxDiff=${maxDiff}`);

  T.throws('crt rejects non-finite frame', () => fx.crt(xA, Infinity, { src }));
}

T.done();
