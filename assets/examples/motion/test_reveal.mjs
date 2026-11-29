// test_reveal.mjs — fx.sheen, fx.grow, and trans.ink in lib/motion/reveal.js.
// Verifies sheen alpha clipping (transparent pixels untouched) & boundaries, bloom front irregularity (>= 15 %),
// stroke arrival ordering, strict monotonicity of reveal in f, exact from/to endpoints of ink, memo caps, and purity.
// Run: node test_reveal.mjs   (exit 1 on any failure)
import { page, tally, grid, mockCanvas } from './_harness.mjs';

const T = tally('reveal.js (fx.sheen, fx.grow, trans.ink)');
const W = page(), mv = W.T3.mv;

function makeHeroCanvas(w = 200, h = 140) {
  const cv = mockCanvas(w, h), ctx = cv.getContext('2d');
  // Leave a wide transparent border; draw an opaque mid-tone hero badge in the centre
  ctx.fillStyle = '#305080';
  ctx.fillRect(50, 30, 100, 80);
  return { cv, ctx };
}

// 1. fx.sheen & T3.mv.sheenAt: boundaries and strict alpha clipping (transparent pixels never touched)
{
  const sBefore = mv.sheenAt(5, { at: 10, dur: 12, w: 200, h: 140 });
  const sMid = mv.sheenAt(16, { at: 10, dur: 12, w: 200, h: 140 });
  const sAfter = mv.sheenAt(25, { at: 10, dur: 12, w: 200, h: 140 });
  T.ok('sheenAt: off before at and after at + dur, on inside with 0 < p < 1',
    !sBefore.on && sMid.on && sMid.p > 0.5 && sMid.p < 1 && !sAfter.on);

  // Outside [at, at + dur], sheen leaves the canvas byte-identical
  const hOut = makeHeroCanvas();
  const baseSnap = new Uint8ClampedArray(hOut.cv._buf);
  mv.sheen(hOut.ctx, 9, { at: 10, dur: 10, key: 'hero1' });
  mv.sheen(hOut.ctx, 21, { at: 10, dur: 10, key: 'hero1' });
  T.ok('sheen: outside [at, at + dur] draws nothing at all',
    hOut.cv._buf.every((v, i) => v === baseSnap[i]));

  // Inside [at, at + dur]: lights opaque hero pixels, NEVER touches any transparent pixel (alpha === 0)
  let anyTransparentTouched = false, maxLitDelta = 0;
  for (const f of [11, 13, 15, 17, 19]) {
    const { cv, ctx } = makeHeroCanvas();
    mv.sheen(ctx, f, {
      at: 10, dur: 10, width: 60, angle: -24, key: 'hero1',
      bands: [{ at: 0, w: 1, color: '#ffffff', a: 0.7 }, { at: 0.9, w: 0.5, color: '#88ddff', a: 0.4 }],
    });
    const d = cv._buf;
    for (let i = 0; i < d.length; i += 4) {
      if (baseSnap[i + 3] === 0) {
        if (d[i] !== 0 || d[i + 1] !== 0 || d[i + 2] !== 0 || d[i + 3] !== 0) anyTransparentTouched = true;
      } else {
        maxLitDelta = Math.max(maxLitDelta, d[i] - baseSnap[i], d[i + 1] - baseSnap[i + 1], d[i + 2] - baseSnap[i + 2]);
      }
    }
  }
  T.ok('sheen: never touches a transparent pixel on any frame', !anyTransparentTouched);
  T.ok('sheen: brightens pixels inside the drawn hero shape', maxLitDelta >= 40, `max channel lift = +${maxLitDelta}`);
}

// 2. fx.grow: bloom front irregularity (>= 15 % radius variation around a single source) & working resolution cap
{
  const big = mv.field.bloom(1920, 1080, { sources: [{ x: 960, y: 540, t: 0 }], wobble: 0.35, scale: 140, seed: 7 });
  T.ok('bloom field working resolution is <= 960 px wide and memoized',
    big.fw <= 960 && big === mv.field.bloom(1920, 1080, { sources: [{ x: 960, y: 540, t: 0 }], wobble: 0.35, scale: 140, seed: 7 }),
    `fw=${big.fw}, fh=${big.fh}`);

  // Measure arrival contour radius around (200, 200) on a 400×400 field at threshold tau = 0.28 across 36 rays
  const Wf = 400, Hf = 400, cx = 200, cy = 200;
  const bf = mv.field.bloom(Wf, Hf, { sources: [{ x: cx, y: cy, t: 0 }], wobble: 0.35, scale: 70, seed: 3 });
  const targetTau = 0.28, radii = [];
  for (let a = 0; a < 36; a++) {
    const th = (a / 36) * Math.PI * 2, ux = Math.cos(th), uy = Math.sin(th);
    let rCross = 0;
    for (let r = 2; r < 190; r += 1) {
      const px = Math.round(((cx + ux * r) / Wf) * (bf.fw - 1));
      const py = Math.round(((cy + uy * r) / Hf) * (bf.fh - 1));
      if (bf.times[py * bf.fw + px] <= targetTau) rCross = r;
    }
    radii.push(rCross);
  }
  const rMin = Math.min(...radii), rMax = Math.max(...radii), rMean = radii.reduce((s, v) => s + v, 0) / radii.length;
  const relSpread = (rMax - rMin) / Math.max(1, rMean);
  T.ok('bloom front is irregular and cauliflower-like (radius varies >= 15 % around 1 source)',
    rMin > 10 && relSpread >= 0.15, `rMin=${rMin}px, rMax=${rMax}px, spread=${(relSpread * 100).toFixed(1)}%`);

  // Memo cache cap check: > 64 distinct seeds do not grow unbounded or break determinism
  for (let s = 100; s < 175; s++) mv.field.bloom(64, 64, { seed: s });
  const bA = mv.field.bloom(64, 64, { seed: 42 }), bB = mv.field.bloom(64, 64, { seed: 42 });
  T.ok('bloom field memo cache stays bounded and deterministic after > 64 keys', bA === bB);

  // Smoothness check (no coarse-grid mosaic): upsampled 1920×1080 bilinear field samples vary smoothly pixel-to-pixel
  const upFld = mv.field.bloom(1920, 1080, { sources: [{ x: 480, y: 360, t: 0 }, { x: 1320, y: 680, t: 0.08 }], wobble: 0.36, scale: 140, seed: 9 });
  let maxAdjStep = 0, nonZeroSubSteps = 0, subStepCount = 0;
  for (let y = 200; y <= 600; y += 25) {
    let prev = mv.field.sample(upFld, 200, y);
    for (let x = 201; x <= 1000; x++) {
      const cur = mv.field.sample(upFld, x, y);
      const d = Math.abs(cur - prev);
      if (d > maxAdjStep) maxAdjStep = d;
      if (x % 2 === 1) { subStepCount++; if (d > 1e-6) nonZeroSubSteps++; }
      prev = cur;
    }
  }
  T.ok('bloom field bilinear sampling has bounded adjacent-pixel step and smooth sub-grid interpolation (no nearest-neighbour staircase)',
    maxAdjStep <= 0.008 && nonZeroSubSteps > subStepCount * 0.9,
    `maxAdjStep=${maxAdjStep.toFixed(5)}, subGridInterpolated=${nonZeroSubSteps}/${subStepCount}`);

  // Rendered rim smoothness check: upsampled 640×360 canvas from 320×180 field has smooth multi-pixel rim, never 0→255 step blocks
  const rimW = 640, rimH = 360;
  const rimFld = mv.field.bloom(rimW, rimH, { sources: [{ x: 160, y: 180, t: 0 }], wobble: 0.35, scale: 120, seed: 4 });
  const rimSrc = mockCanvas(rimW, rimH);
  rimSrc.getContext('2d').fillStyle = '#f09050';
  rimSrc.getContext('2d').fillRect(0, 0, rimW, rimH);
  const rimOut = mockCanvas(rimW, rimH);
  mv.reveal(rimOut.getContext('2d'), 11.5, { field: rimFld, src: rimSrc, at: 10, dur: 40, soft: 0.06, edge: null });
  let maxRimAlphaJump = 0, softRimPixels = 0;
  for (let y = 30; y < rimH - 30; y += 4) {
    for (let x = 1; x < rimW; x++) {
      const a0 = rimOut._buf[(y * rimW + x - 1) * 4 + 3];
      const a1 = rimOut._buf[(y * rimW + x) * 4 + 3];
      if (a1 >= 16 && a1 <= 240) softRimPixels++;
      maxRimAlphaJump = Math.max(maxRimAlphaJump, Math.abs(a1 - a0));
    }
  }
  T.ok('rendered bloom rim has smooth per-pixel alpha gradient (no blocky step jumps)',
    softRimPixels > 200 && maxRimAlphaJump > 0 && maxRimAlphaJump <= 95,
    `softRimPixels=${softRimPixels}, max 1-px alpha delta = ${maxRimAlphaJump}/255`);
}

// 3. fx.grow: stroke field + T3.mv.reveal boundaries, grain support, and strict monotonicity in f
{
  const Wc = 120, Hc = 80;
  const strokes = [[[12, 20], [108, 20]], [[12, 60], [108, 60]]];
  const sf = mv.field.strokes(Wc, Hc, strokes, { width: 10, gap: 0.05 });

  const src = mockCanvas(Wc, Hc), sctx = src.getContext('2d');
  sctx.strokeStyle = '#ff9944'; sctx.lineWidth = 8; sctx.lineCap = 'round';
  for (const st of strokes) { sctx.beginPath(); sctx.moveTo(st[0][0], st[0][1]); sctx.lineTo(st[1][0], st[1][1]); sctx.stroke(); }

  const grain = mockCanvas(Wc, Hc), gctx = grain.getContext('2d');
  for (let y = 0; y < Hc; y += 4) for (let x = 0; x < Wc; x += 4) {
    gctx.fillStyle = (x + y) % 8 === 0 ? '#d0d0d0' : '#404040';
    gctx.fillRect(x, y, 4, 4);
  }

  // Before and at `at`: nothing drawn
  const c0 = mockCanvas(Wc, Hc);
  mv.reveal(c0.getContext('2d'), 10, { field: sf, src, at: 10, dur: 16, grain });
  T.ok('reveal: before/at `at` draws nothing', c0._buf.every((v) => v === 0));

  // After `at + dur`: exact plain `src`
  const cEnd = mockCanvas(Wc, Hc);
  mv.reveal(cEnd.getContext('2d'), 26, { field: sf, src, at: 10, dur: 16, grain });
  T.ok('reveal: at/after `at + dur` equals plain `src` pixel for pixel',
    cEnd._buf.every((v, i) => v === src._buf[i]));

  // Monotonicity across f = 10..26: every pixel's alpha never decreases as f advances
  let prevAlpha = new Uint8Array(Wc * Hc), mono = true, midCounts = [];
  for (let f = 10; f <= 26; f += 2) {
    const cf = mockCanvas(Wc, Hc);
    mv.reveal(cf.getContext('2d'), f, { field: sf, src, at: 10, dur: 16, grain });
    let shown = 0;
    for (let p = 0; p < Wc * Hc; p++) {
      const a = cf._buf[p * 4 + 3];
      if (a > 0) shown++;
      if (a < prevAlpha[p]) { if (mono) console.log(`  mono drop at f=${f} px=${p}: ${prevAlpha[p]} -> ${a}`); mono = false; }
      prevAlpha[p] = a;
    }
    midCounts.push(shown);
  }
  T.ok('reveal: strictly monotone in f (a pixel once shown stays shown)',
    mono && midCounts[0] === 0 && midCounts[1] > 0 && midCounts[midCounts.length - 1] > midCounts[1],
    `shown pixels: ${midCounts.join(' -> ')}`);
}

// 4. trans.ink: exact `from` at `at`, exact `to` at `at + dur`, blot transition + purity
{
  const Wi = 96, Hi = 64;
  const fromCv = mockCanvas(Wi, Hi), toCv = mockCanvas(Wi, Hi);
  fromCv.getContext('2d').fillStyle = '#1e3a5f';
  fromCv.getContext('2d').fillRect(0, 0, Wi, Hi);
  toCv.getContext('2d').fillStyle = '#e26d5c';
  toCv.getContext('2d').fillRect(0, 0, Wi, Hi);

  const aCv = mockCanvas(Wi, Hi), bCv = mockCanvas(Wi, Hi), mCv = mockCanvas(Wi, Hi), mCv2 = mockCanvas(Wi, Hi);
  mv.ink(aCv.getContext('2d'), 20, { at: 20, dur: 18, from: fromCv, to: toCv, seed: 5 });
  mv.ink(bCv.getContext('2d'), 38, { at: 20, dur: 18, from: fromCv, to: toCv, seed: 5 });
  T.ok('ink: at `at` picture equals `from` byte-for-byte', aCv._buf.every((v, i) => v === fromCv._buf[i]));
  T.ok('ink: at `at + dur` picture equals `to` byte-for-byte', bCv._buf.every((v, i) => v === toCv._buf[i]));

  mv.ink(mCv.getContext('2d'), 21.5, { at: 20, dur: 18, from: fromCv, to: toCv, seed: 5 });
  // Run out-of-order frames in between, then re-render f = 21.5
  mv.ink(mockCanvas(Wi, Hi).getContext('2d'), 35, { at: 20, dur: 18, from: fromCv, to: toCv, seed: 5 });
  mv.ink(mCv2.getContext('2d'), 21.5, { at: 20, dur: 18, from: fromCv, to: toCv, seed: 5 });
  let sawFrom = false, sawTo = false;
  for (let i = 0; i < mCv._buf.length; i += 4) {
    if (mCv._buf[i] === 0x1e && mCv._buf[i + 2] === 0x5f) sawFrom = true;
    if (mCv._buf[i] > 180) sawTo = true;
  }
  T.ok('ink: mid-transition contains both plates and is pure across call order',
    sawFrom && sawTo && mCv._buf.every((v, i) => v === mCv2._buf[i]));
}

// 5. Validation errors (T3MotionError)
{
  const dummyCv = mockCanvas(32, 32), dctx = dummyCv.getContext('2d');
  T.throws('sheen without at throws', () => mv.sheen(dctx, 5, { dur: 10 }));
  T.throws('sheen with > 3 bands throws', () => mv.sheenAt(5, { at: 0, bands: [{}, {}, {}, {}] }));
  T.throws('sheen with unknown ease throws', () => mv.sheenAt(5, { at: 0, ease: 'notAnEase' }));
  T.throws('field.strokes with negative width throws', () => mv.field.strokes(100, 100, [], { width: -2 }));
  T.throws('field.bloom with empty sources throws', () => mv.field.bloom(100, 100, { sources: [] }));
  T.throws('reveal with invalid field throws', () => mv.reveal(dctx, 5, { field: {}, src: dummyCv, at: 0, dur: 10 }));
  T.throws('ink without from/to throws', () => mv.ink(dctx, 5, { at: 0, dur: 10, from: dummyCv }));
}

T.done();
