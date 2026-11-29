// test_craft.mjs — unit tests for lib/motion/craft.js (fx.papercut-edge, fx.riso, fx.crayon-resist, fx.foil)
import { loadTemplate, mockCanvas, tally } from './_harness.mjs';

const T = tally('craft.js (papercut, riso, crayon-resist, foil)');
const W = loadTemplate();
const { papercut, risoAt, riso, crayonResist, foilTonemap, foil } = W.T3.fx;

// 1. fx.papercut-edge: local contour cache & per-glyph independent cuts
{
  const sq = [[0, 0], [80, 0], [80, 80], [0, 80]];
  const c1 = papercut.roughCached('unit_sq', sq, { seed: 7, amp: 1.5 });
  const c2 = papercut.roughCached('unit_sq', [[0, 0], [10, 10]], { seed: 99 });
  T.ok('roughCached returns exact cached local polygon without recomputing', c1 === c2 && c1.length > 16);

  const cv = mockCanvas(180, 90), ctx = cv.getContext('2d');
  const res = papercut.text(ctx, 'AA', { x: 20, y: 45, size: 48, seed: 5 });
  T.ok('papercut.text cuts and caches each glyph index independently', res.glyphs.length === 2 && res.glyphs[0].canvas !== res.glyphs[1].canvas);
}

// 2. fx.riso: beat misregistration jump (8-14 px) + ~0.25 s settle + spot composite
{
  const rest = risoAt(10, { beats: [20], jumpPx: [8, 14], settleSec: 0.25, fps: 24 });
  const hit = risoAt(20, { beats: [20], jumpPx: [8, 14], settleSec: 0.25, fps: 24 });
  const mid = risoAt(23, { beats: [20], jumpPx: [8, 14], settleSec: 0.25, fps: 24 });
  const settled = risoAt(27, { beats: [20], jumpPx: [8, 14], settleSec: 0.25, fps: 24 });
  T.ok('risoAt jumps 8..14 px on beat and settles back within 0.25s (6f @ 24fps)', rest.jumpMag === 0 && hit.jumpMag >= 8 && hit.jumpMag <= 14 && mid.jumpMag > 0 && mid.jumpMag < hit.jumpMag && settled.jumpMag === 0, `hit=${hit.jumpMag.toFixed(2)}`);

  const cv = mockCanvas(96, 64), ctx = cv.getContext('2d');
  const out = riso(ctx, 20, {
    beats: [20], force2D: true,
    sep(sx) { sx.fillStyle = '#ff0000'; sx.fillRect(16, 12, 64, 40); },
  });
  const pPaper = ctx.getImageData(2, 2, 1, 1).data;
  const pBlue = ctx.getImageData(48, 32, 1, 1).data;
  T.ok('riso renders spot ink over warm paper', out.backend === 'cpu' && pPaper[0] > 225 && pBlue[2] > pBlue[0] + 40);
}

// 3. fx.crayon-resist: pale wax repels watercolour wash
{
  const cr = mockCanvas(80, 60), cx = cr.getContext('2d');
  // Thick pale cream wax bar across y = 22..38
  cx.fillStyle = 'rgba(252,248,238,1)';
  cx.fillRect(10, 22, 60, 16);

  const outCv = mockCanvas(80, 60), ox = outCv.getContext('2d');
  crayonResist(ox, { crayon: cr, washProgress: 1.0, washColor: '#1848a8', resist: 0.95, soft: 0.08, gain: 1.3, force2D: true });

  // Measure average red channel in washed bare paper (y=8..14) vs wax-protected band (y=26..34)
  let bareR = 0, waxR = 0, n = 0;
  for (let x = 20; x < 60; x++) {
    bareR += ox.getImageData(x, 10, 1, 1).data[0];
    waxR += ox.getImageData(x, 30, 1, 1).data[0];
    n++;
  }
  bareR /= n; waxR /= n;
  T.ok('wax crayon resists dark blue watercolour wash (wax band stays much brighter in R)', waxR > bareR + 55, `waxR=${waxR.toFixed(1)} bareR=${bareR.toFixed(1)}`);
}

// 4. fx.foil: hue-preserving tonemap + gold-masked light sweep
{
  const cobalt = foilTonemap([0.08, 0.20, 0.85], 1.0);
  const sunCore = foilTonemap([3.2, 2.6, 1.8], 1.0);
  T.ok('foilTonemap preserves rich cobalt hue at normal exposure and burns intense highlights toward white', cobalt[2] > cobalt[0] * 4 && sunCore[0] > 0.88 && sunCore[1] > 0.84 && sunCore[2] > 0.75);

  const cv = mockCanvas(96, 64), ctx = cv.getContext('2d');
  foil(ctx, 18, {
    sweepPos: 0.5,
    scene: (sx, _f, w, h) => { sx.fillStyle = '#142458'; sx.fillRect(0, 0, w, h); },
    mask: (mx) => { mx.fillStyle = '#ffffff'; mx.fillRect(32, 16, 32, 32); },
  });
  const nonFoil = ctx.getImageData(8, 32, 1, 1).data;
  const onFoil = ctx.getImageData(48, 32, 1, 1).data;
  T.ok('foil restricts gold leaf & light sweep strictly inside mask (non-foil scene pixel untouched)', nonFoil[0] === 0x14 && nonFoil[2] === 0x58 && onFoil[0] > 180 && onFoil[1] > 130);
}

T.throws('papercut.rough rejects < 2 points', () => papercut.rough([[0, 0]]));
T.throws('crayonResist rejects missing crayon', () => crayonResist(mockCanvas(32, 32).getContext('2d'), {}));
T.throws('foil rejects missing mask', () => foil(mockCanvas(32, 32).getContext('2d'), 0, {}));

T.done();
