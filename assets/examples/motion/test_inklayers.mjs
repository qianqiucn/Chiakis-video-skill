// test_inklayers.mjs — unit tests for lib/motion/inklayers.js (fx.ink-layers)
import { loadTemplate, mockCanvas, tally } from './_harness.mjs';

const T = tally('inklayers.js (fx.ink-layers)');
const W = loadTemplate();
const { inkLayers } = W.T3.fx;

// 1. Five traditional ink tones exact opacities
T.ok(
  'TONE defines 5 exact ink tones (0.96, 0.82, 0.60, 0.34, 0.16)',
  inkLayers.TONE.jiao === 0.96 && inkLayers.TONE.nong === 0.82 && inkLayers.TONE.zhong === 0.60 && inkLayers.TONE.dan === 0.34 && inkLayers.TONE.qing === 0.16
);

// 2. Three-canvas rig split (wet, dry, col)
{
  const host = mockCanvas(120, 80), hx = host.getContext('2d');
  const rig = inkLayers.createRig(120, 80, hx);
  const sWet = inkLayers.stroke([[10, 20], [110, 20]], { w: 14, tone: 'nong', wet: 1.0, dry: 0.0, bristle: 0, seed: 2 });
  const sDry = inkLayers.stroke([[10, 45], [110, 45]], { w: 14, tone: 'jiao', wet: 0.0, dry: 0.75, seed: 3 });
  const sCol = inkLayers.stroke([[10, 68], [110, 68]], { w: 12, tone: 'zhong', color: '#c83228', seed: 4 });

  inkLayers.drawStroke(rig, sWet, 1);
  inkLayers.drawStroke(rig, sDry, 1);
  inkLayers.drawStroke(rig, sCol, 1);

  const sumA = (cv) => { let s = 0; for (let i = 3; i < cv._buf.length; i += 4) s += cv._buf[i]; return s; };
  T.ok('strokes route ink into wet, dry, and col canvases respectively', sumA(rig.wet) > 500 && sumA(rig.dry) > 500 && sumA(rig.col) > 500);

  // 3. Feibai bristle gaps do NOT crawl as progress increases (`u * gapLen` invariance)
  const rigHalf = inkLayers.createRig(120, 80, hx);
  const rigFull = inkLayers.createRig(120, 80, hx);
  const fei = inkLayers.stroke([[12, 40], [108, 40]], { w: 16, tone: 'jiao', wet: 0, dry: 0.68, body: 0, nb: 12, seed: 11, gapLen: 100 });
  inkLayers.drawStroke(rigHalf, fei, 0.55);
  inkLayers.drawStroke(rigFull, fei, 1.0);
  // In the safe early third x = 16..46 (well behind the 0.55 tip), dry bristle pixels must match identically!
  let crawlDiff = 0;
  for (let y = 20; y < 60; y++) {
    for (let x = 16; x < 46; x++) {
      const i = (y * 120 + x) * 4 + 3;
      crawlDiff += Math.abs(rigHalf.dry._buf[i] - rigFull.dry._buf[i]);
    }
  }
  T.ok('feibai bristle gaps stay locked to paper (zero crawl between progress=0.55 and 1.0)', crawlDiff === 0, `crawlDiff=${crawlDiff}`);

  // 4. Xuan-paper compositor (`composite`): wet pooling + mineral soak + determinism
  inkLayers.composite(hx, rig, { bleed: 4.5, rim: 0.85, paper: '#f3ece0', force2D: true });
  const pxPaper = hx.getImageData(4, 4, 1, 1).data;
  const pxWet = hx.getImageData(60, 20, 1, 1).data;
  const pxCol = hx.getImageData(60, 68, 1, 1).data;
  T.ok('Xuan compositor renders warm paper, dark wet ink, and soaked cinnabar red', pxPaper[0] > 220 && pxWet[0] < 130 && pxCol[0] > pxCol[2] + 35);

  const host2 = mockCanvas(120, 80), hx2 = host2.getContext('2d');
  inkLayers.composite(hx2, rig, { bleed: 4.5, rim: 0.85, paper: '#f3ece0', force2D: true });
  let maxD = 0;
  for (let i = 0; i < host._buf.length; i++) maxD = Math.max(maxD, Math.abs(host._buf[i] - host2._buf[i]));
  T.ok('composite is deterministic across repeated calls', maxD === 0);
}

T.throws('stroke rejects < 2 points', () => inkLayers.stroke([[10, 10]]));
T.throws('stroke rejects unknown tone name', () => inkLayers.stroke([[0, 0], [20, 20]], { tone: 'neon' }));
T.throws('composite rejects missing rig', () => inkLayers.composite(mockCanvas(32, 32).getContext('2d'), null));

T.done();
