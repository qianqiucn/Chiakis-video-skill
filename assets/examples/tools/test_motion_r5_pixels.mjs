// Real-Chrome pixel & 1920x1080 performance verification for Motion Library R5:
//   1. warp.js      (fx.swirl, fx.lens-warp, trans.ripple, vortex)
//   2. brush.js     (trans.brush)
//   3. lids.js      (her.eye-open)
//   4. lyricbox.js  (type.lyric-box)
//   5. kaleido.js   (fx.kaleido — works with both classic three.min.js and ESM three_boot.mjs)
//
// Run via queue:
//   python -X utf8 scripts/run_queue.py web --lane motion_r5 -- node assets/examples/tools/test_motion_r5_pixels.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..', '..', '..');
const QUEUE = path.join(SKILL, 'scripts', 'run_queue.py');

if (!process.env.CHIAKI_QUEUE_HELD && !process.env.QCRV_QUEUE_HELD) {
  const py = process.platform === 'win32' ? 'python' : 'python3';
  const r = spawnSync(
    py,
    ['-X', 'utf8', QUEUE, 'web', '--lane', 'motion_r5', '--min-free-gb', '0.3', '--', process.execPath, fileURLToPath(import.meta.url)],
    { stdio: 'inherit', timeout: 180000 }
  );
  process.exit(r.status ?? 1);
}

const { openPage } = await import(pathToFileURL(path.join(SKILL, 'scripts', '_cdp.mjs')).href);
const TPL = path.join(SKILL, 'assets', 'template');
const urlOf = (...segs) => pathToFileURL(path.join(TPL, ...segs)).href;

const threeClassic = path.join(TPL, 'lib', 'three', 'three.min.js');
const hasClassicThree = fs.existsSync(threeClassic);

const motionOrder = [
  'ez', 'probe', 'moves', 'blur', 'timing', 'her2d',
  'cues', 'carry', 'glyphs', 'reveal', 'strokes',
  'warp', 'brush', 'lids', 'lyricbox', 'kaleido',
];

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-r5-px-'));
const pagePath = path.join(tmpDir, 'r5_pixels.html');

const html = `<!doctype html>
<html><head><meta charset="utf-8">
${ hasClassicThree ? '' : `<script type="importmap">${JSON.stringify({
  imports: {
    three: urlOf('lib', 'three', 'build', 'three.module.min.js'),
    'three/addons/': urlOf('lib', 'three', 'examples', 'jsm') + '/',
  },
})}</script>` }
<script>window.T3_CONFIG = { fps: 24, start: 0, end: 5 };</script>
</head><body>
<div id="wrap"><div id="stage"></div></div>
<div id="bar"><button id="t3-play">Play</button><input id="t3-seek" type="range"><span id="t3-time"></span></div>
<script src="${urlOf('engine.js')}"></script>
<script src="${urlOf('lib', 'gsap', 'gsap.min.js')}"></script>
<script src="${urlOf('lib', 'gsap', 'CustomEase.min.js')}"></script>
<script src="${urlOf('lib', 'gsap-bridge.js')}"></script>
${motionOrder.map((m) => `<script src="${urlOf('lib', 'motion', m + '.js')}"></script>`).join('\n')}
${hasClassicThree
  ? `<script src="${urlOf('lib', 'three', 'three.min.js')}"></script>`
  : `<script>T3.hold(new Promise((res, rej) => { window.T3_THREE_OK = res; setTimeout(() => rej(new Error('three_boot timeout')), 9000); }));</script>
<script type="module" src="${urlOf('lib', 'three_boot.mjs')}"></script>`}
<script>
const __r5GlList = [];
{
  const origGetCtx = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, attrs) {
    const ctx = origGetCtx.call(this, type, attrs);
    if (ctx && (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') && !__r5GlList.includes(ctx)) {
      __r5GlList.push(ctx);
    }
    return ctx;
  };
}
window.runR5PixelSuite = function () {
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const maxDiff = (a, b) => {
    let m = 0;
    for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > m) m = d; }
    return m;
  };
  const meanDiff = (a, b) => {
    let s = 0;
    for (let i = 0; i < a.length; i++) s += Math.abs(a[i] - b[i]);
    return s / a.length;
  };

  // ---- 1. warp.js pixel checks + 1920x1080 benchmark ----
  const W = 240, H = 180;
  const srcPat = mk(W, H), sx = srcPat.getContext('2d');
  for (let y = 0; y < H; y += 12) {
    for (let x = 0; x < W; x += 12) {
      sx.fillStyle = ((x / 12 + y / 12) & 1) ? '#dce8f8' : '#1b2c44';
      sx.fillRect(x, y, 12, 12);
    }
  }
  // Distinct solid 8x8 corner patches and 8x8 centre patch for lensWarp fit test
  sx.fillStyle = '#ff2020'; sx.fillRect(0, 0, 8, 8);
  sx.fillStyle = '#20ff40'; sx.fillRect(W - 8, 0, 8, 8);
  sx.fillStyle = '#2060ff'; sx.fillRect(0, H - 8, 8, 8);
  sx.fillStyle = '#ffe020'; sx.fillRect(W - 8, H - 8, 8, 8);
  sx.fillStyle = '#ff40ff'; sx.fillRect(W / 2 - 4, H / 2 - 4, 8, 8);
  const srcBytes = sx.getImageData(0, 0, W, H).data;

  const altPat = mk(W, H), ax = altPat.getContext('2d');
  ax.fillStyle = '#e87830'; ax.fillRect(0, 0, W, H);
  ax.fillStyle = '#201830'; ax.fillRect(40, 30, W - 80, H - 60);
  const altBytes = ax.getImageData(0, 0, W, H).data;

  const evalCanvas = (fn) => {
    const c = mk(W, H), x = c.getContext('2d');
    fn(x);
    return x.getImageData(0, 0, W, H).data;
  };

  const swirlIdDiff = maxDiff(srcBytes, evalCanvas((x) => T3.fx.swirl(x, srcPat, { angle: 0, zoom: 1 })));
  const lensIdDiff = maxDiff(srcBytes, evalCanvas((x) => T3.fx.lensWarp(x, srcPat, { k: 0, zoom: 'fit' })));
  const ripIdDiff = maxDiff(srcBytes, evalCanvas((x) => T3.fx.ripple(x, srcPat, { amp: 0 })));

  const swOut = evalCanvas((x) => T3.fx.swirl(x, srcPat, { cx: W / 2, cy: H / 2, radius: 55, angle: 200, zoom: 1 }));
  let swirlOutsideMax = 0, swirlInsideMax = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const r = Math.hypot(x - W / 2, y - H / 2), i = (y * W + x) * 4;
      const d = Math.max(Math.abs(swOut[i] - srcBytes[i]), Math.abs(swOut[i + 1] - srcBytes[i + 1]), Math.abs(swOut[i + 2] - srcBytes[i + 2]));
      if (r >= 57) swirlOutsideMax = Math.max(swirlOutsideMax, d);
      else if (r < 42) swirlInsideMax = Math.max(swirlInsideMax, d);
    }
  }

  const lwFit = evalCanvas((x) => T3.fx.lensWarp(x, srcPat, { k: 0.45, zoom: 'fit' }));
  const pxDiffAt = (bufA, bufB, px, py) => {
    const i = (py * W + px) * 4;
    return Math.max(Math.abs(bufA[i] - bufB[i]), Math.abs(bufA[i + 1] - bufB[i + 1]), Math.abs(bufA[i + 2] - bufB[i + 2]));
  };
  const lensCornersMax = Math.max(
    pxDiffAt(lwFit, srcBytes, 0, 0),
    pxDiffAt(lwFit, srcBytes, W - 1, 0),
    pxDiffAt(lwFit, srcBytes, 0, H - 1),
    pxDiffAt(lwFit, srcBytes, W - 1, H - 1)
  );
  const lensCenterDiff = pxDiffAt(lwFit, srcBytes, W / 2, H / 2);

  const vortexStartDiff = maxDiff(srcBytes, evalCanvas((x) => T3.mv.vortex(x, 10, { at: 10, dur: 24, src: srcPat })));
  const vEnd1 = evalCanvas((x) => T3.mv.vortex(x, 34, { at: 10, dur: 24, src: srcPat }));
  const vEnd2 = evalCanvas((x) => T3.mv.vortex(x, 50, { at: 10, dur: 24, src: srcPat }));
  const vortexEndHoldDiff = maxDiff(vEnd1, vEnd2);

  const ripStartDiff = maxDiff(srcBytes, evalCanvas((x) => T3.mv.ripple(x, 20, { at: 20, dur: 6, from: srcPat, to: altPat })));
  const ripEndDiff = maxDiff(altBytes, evalCanvas((x) => T3.mv.ripple(x, 26, { at: 20, dur: 6, from: srcPat, to: altPat })));

  // 1920x1080 benchmarks
  const hdSrc = mk(1920, 1080), hdSrcCtx = hdSrc.getContext('2d');
  hdSrcCtx.fillStyle = '#1d2b44'; hdSrcCtx.fillRect(0, 0, 1920, 1080);
  hdSrcCtx.fillStyle = '#e8c468'; hdSrcCtx.fillRect(300, 180, 1320, 720);
  const hdAlt = mk(1920, 1080), hdAltCtx = hdAlt.getContext('2d');
  hdAltCtx.fillStyle = '#ebe4d6'; hdAltCtx.fillRect(0, 0, 1920, 1080);
  const hdOut = mk(1920, 1080), hdCtx = hdOut.getContext('2d');

  const bench = (fn, reps = 3) => {
    fn(); // warm up scratch buffers
    const t0 = performance.now();
    for (let i = 0; i < reps; i++) fn();
    return +((performance.now() - t0) / reps).toFixed(2);
  };
  const msSwirl1080p = bench(() => T3.fx.swirl(hdCtx, hdSrc, { angle: 160, zoom: 0.82 }));
  const msLens1080p = bench(() => T3.fx.lensWarp(hdCtx, hdSrc, { k: 0.35, zoom: 'fit' }));
  const msRipple1080p = bench(() => T3.fx.ripple(hdCtx, hdSrc, { amp: 12, phase: 1.5 }));

  // ---- 2. brush.js pixel checks + long-gap ratio + tonal variation + 1920x1080 benchmark ----
  const clearCv = mk(W, H);
  const whiteCv = mk(W, H); whiteCv.getContext('2d').fillStyle = '#ffffff'; whiteCv.getContext('2d').fillRect(0, 0, W, H);
  const whiteBytes = whiteCv.getContext('2d').getImageData(0, 0, W, H).data;
  const cyanCv = mk(W, H); cyanCv.getContext('2d').fillStyle = '#e8f8ff'; cyanCv.getContext('2d').fillRect(0, 0, W, H);
  const cyanBytes = cyanCv.getContext('2d').getImageData(0, 0, W, H).data;

  const measureInkCoverage = (f, seed = 5, cover = 0.8) => {
    const buf = evalCanvas((x) => T3.mv.brush(x, f, {
      at: 10, dur: 12, from: clearCv, to: clearCv, cover, cutAt: 0.5, bristle: 0.35, ink: '#0b0b10', seed,
    }));
    let sum = 0;
    const n = W * H;
    for (let i = 0; i < buf.length; i += 4) sum += buf[i + 3] / 255;
    return sum / n;
  };
  const brushCovSeries = [];
  for (let f = 10; f <= 22; f++) brushCovSeries.push(+measureInkCoverage(f, 5, 0.8).toFixed(4));
  const brushCutCov80 = brushCovSeries[6]; // f = 16 = at + dur * 0.5
  const brushCutCov65 = +measureInkCoverage(16, 7, 0.65).toFixed(4);
  const brushMonoIn = brushCovSeries.slice(0, 7).every((v, i, a) => i === 0 || v >= a[i - 1] - 0.003);
  const brushMonoOut = brushCovSeries.slice(6).every((v, i, a) => i === 0 || v <= a[i - 1] + 0.003);
  const brushStartDiff = maxDiff(whiteBytes, evalCanvas((x) => T3.mv.brush(x, 10, { at: 10, dur: 12, from: whiteCv, to: cyanCv })));
  const brushEndDiff = maxDiff(cyanBytes, evalCanvas((x) => T3.mv.brush(x, 22, { at: 10, dur: 12, from: whiteCv, to: cyanCv })));
  const bSeed1A = evalCanvas((x) => T3.mv.brush(x, 14, { at: 10, dur: 12, from: whiteCv, to: cyanCv, seed: 1 }));
  const bSeed1B = evalCanvas((x) => T3.mv.brush(x, 14, { at: 10, dur: 12, from: whiteCv, to: cyanCv, seed: 1 }));
  const bSeed2 = evalCanvas((x) => T3.mv.brush(x, 14, { at: 10, dur: 12, from: whiteCv, to: cyanCv, seed: 2 }));
  const brushSameSeedDiff = maxDiff(bSeed1A, bSeed1B);
  const brushDiffSeedMean = meanDiff(bSeed1A, bSeed2);

  // Measure long diagonal gaps (> 30% of canvas diagonal along stroke angle) & sumi tonal spread at cut frame
  const measureLongGapAndTone = (tw, th, seed = 1) => {
    const tc = mk(tw, th), tClear = mk(tw, th);
    const tx = tc.getContext('2d');
    T3.mv.brush(tx, 16, { at: 10, dur: 12, from: tClear, to: tClear, angle: -35, strokes: 6, bristle: 0.35, cover: 0.8, cutAt: 0.5, ink: '#0b0b10', seed });
    const d = tx.getImageData(0, 0, tw, th).data;
    const diag = Math.hypot(tw, th), minRun = 0.30 * diag;
    const rad = -35 * Math.PI / 180, ux = Math.cos(rad), uy = Math.sin(rad), nx = -uy, ny = ux;
    const corners = [[0, 0], [tw, 0], [0, th], [tw, th]];
    let uMin = Infinity, uMax = -Infinity, nMin = Infinity, nMax = -Infinity;
    for (const [cx, cy] of corners) {
      const pu = cx * ux + cy * uy, pn = cx * nx + cy * ny;
      if (pu < uMin) uMin = pu; if (pu > uMax) uMax = pu;
      if (pn < nMin) nMin = pn; if (pn > nMax) nMax = pn;
    }
    let totalSamples = 0, longGapSamples = 0;
    for (let n = Math.ceil(nMin); n <= Math.floor(nMax); n++) {
      let run = 0;
      for (let u = Math.ceil(uMin); u <= Math.floor(uMax); u++) {
        const px = Math.round(u * ux + n * nx), py = Math.round(u * uy + n * ny);
        if (px < 0 || px >= tw || py < 0 || py >= th) continue;
        totalSamples++;
        const isGap = d[(py * tw + px) * 4 + 3] < 128;
        if (isGap) {
          run++;
        } else {
          if (run > minRun) longGapSamples += run;
          run = 0;
        }
      }
      if (run > minRun) longGapSamples += run;
    }
    // Also measure sumi luminance std-dev and range across opaque inked pixels
    const lumas = [];
    for (let i = 0; i < d.length; i += 4) {
      if (d[i + 3] >= 250) lumas.push(0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2]);
    }
    const meanL = lumas.reduce((a, b) => a + b, 0) / Math.max(1, lumas.length);
    let varL = 0, minL = 255, maxL = 0;
    for (const l of lumas) {
      varL += (l - meanL) * (l - meanL);
      if (l < minL) minL = l;
      if (l > maxL) maxL = l;
    }
    return {
      longGapShare: +(longGapSamples / Math.max(1, totalSamples)).toFixed(5),
      inkLumaStd: +Math.sqrt(varL / Math.max(1, lumas.length)).toFixed(2),
      inkLumaSpan: +(maxL - minL).toFixed(1),
    };
  };
  const brushPanelStats = measureLongGapAndTone(418, 340, 1);
  const brushHdGapShare = measureLongGapAndTone(960, 540, 3).longGapShare;
  const msBrush1080p = bench(() => T3.mv.brush(hdCtx, 15, { at: 10, dur: 12, from: hdSrc, to: hdAlt, seed: 3 }));

  // ---- 3. lids.js pixel checks + upper/lower displacement > 2x + 1920x1080 benchmark ----
  const lidClosed = mk(W, H), lcx = lidClosed.getContext('2d');
  lcx.fillStyle = '#e8c4b0'; lcx.fillRect(0, 0, W, H);
  const closedBytes = lcx.getImageData(0, 0, W, H).data;

  const lidOpen = mk(W, H), lox = lidOpen.getContext('2d');
  lox.fillStyle = '#e8c4b0'; lox.fillRect(0, 0, W, H);
  lox.fillStyle = '#182030'; lox.fillRect(70, 60, 100, 60);
  const openBytes = lox.getImageData(0, 0, W, H).data;

  const lidOpts = {
    at: 40, dur: 20, crease: 0.5, closed: lidClosed, open: lidOpen,
    eyes: [{ cx: 120, cy: 90, w: 96, h: 52, tilt: 0 }],
    lash: null, feather: 2, glint: { lead: 16, x: 120, y: 103, r: 5, a: 0.85 }, leak: null,
  };
  const lidPreLeadDiff = maxDiff(closedBytes, evalCanvas((x) => T3.her.eyeOpen(x, 24, lidOpts)));
  let lidOutsideMax = 0;
  const pupilDarkness = [];
  for (let f = 40; f <= 60; f += 2) {
    const buf = evalCanvas((x) => T3.her.eyeOpen(x, f, Object.assign({}, lidOpts, { lash: { w: 4, color: '#1a1414', a: 0.85 }, leak: { color: '#bfefff', a: 0.45 } })));
    for (let y = 0; y < H; y++) {
      for (let x = 0; x < W; x++) {
        if (x < 52 || x > 188 || y < 44 || y > 136) {
          const i = (y * W + x) * 4;
          lidOutsideMax = Math.max(lidOutsideMax, Math.abs(buf[i] - closedBytes[i]), Math.abs(buf[i + 1] - closedBytes[i + 1]), Math.abs(buf[i + 2] - closedBytes[i + 2]));
        }
      }
    }
    const cleanBuf = evalCanvas((x) => T3.her.eyeOpen(x, f, lidOpts));
    let darkCount = 0;
    for (let y = 64; y < 116; y++) {
      for (let x = 72; x < 168; x++) {
        const i = (y * W + x) * 4;
        darkCount += (232 - cleanBuf[i]) / 208;
      }
    }
    pupilDarkness.push(+darkCount.toFixed(2));
  }
  const lidPupilMonotone = pupilDarkness.every((v, i, a) => i === 0 || v >= a[i - 1] - 0.5);

  // Measure upper-lid vs lower-lid displacement both in state (eyeOpenAt) and on rendered pixels along x = cx = 120
  const stEye0 = T3.her.eyeOpenAt(40, lidOpts), stEye1 = T3.her.eyeOpenAt(60, lidOpts);
  const lidUpperDisp = +(stEye0.lidY[0] - stEye1.lidY[0]).toFixed(2);
  const lidLowerDisp = +(stEye1.lowerY[0] - stEye0.lowerY[0]).toFixed(2);
  const lidDispRatio = +(lidUpperDisp / Math.max(1e-6, lidLowerDisp)).toFixed(2);
  const scanSlitBounds = (f) => {
    const b = evalCanvas((x) => T3.her.eyeOpen(x, f, Object.assign({}, lidOpts, { feather: 0, glint: null })));
    let yTop = H, yBot = -1;
    for (let y = 55; y <= 125; y++) {
      if (b[(y * W + 120) * 4] < 150) {
        if (y < yTop) yTop = y;
        if (y > yBot) yBot = y;
      }
    }
    return [yTop, yBot];
  };
  const [yTopEarly, yBotEarly] = scanSlitBounds(44);
  const [yTopFull, yBotFull] = scanSlitBounds(60);
  const lidPxDispRatio = +((yTopEarly - yTopFull) / Math.max(1, yBotFull - yBotEarly)).toFixed(2);

  const lidEndBuf = evalCanvas((x) => T3.her.eyeOpen(x, 60, Object.assign({}, lidOpts, { lash: { w: 4, color: '#1a1414', a: 0.85 }, leak: { color: '#bfefff', a: 0.5 } })));
  let lidEndCoreDiff = 0;
  for (let y = 80; y <= 100; y++) {
    for (let x = 96; x <= 144; x++) {
      const i = (y * W + x) * 4;
      lidEndCoreDiff = Math.max(lidEndCoreDiff, Math.abs(lidEndBuf[i] - openBytes[i]));
    }
  }
  const msLids1080p = bench(() => T3.her.eyeOpen(hdCtx, 50, {
    at: 40, dur: 25, closed: hdSrc, open: hdAlt,
    eyes: [{ cx: 760, cy: 480, w: 180, h: 90, tilt: -3 }, { cx: 1160, cy: 480, w: 180, h: 90, tilt: 3 }],
    glint: { lead: 24, r: 8, a: 0.9 }, leak: { color: '#bfefff', a: 0.5 },
  }));

  // ---- 4. lyricbox.js pixel checks + 1920x1080 benchmark ----
  const lbBgHex = '#3a4658';
  const lbOpts = {
    box: { x: 20, y: 50, w: 200, h: 80 },
    size: 32,
    fonts: { a: '700 Arial, sans-serif' },
    lines: [{ text: '████', at: 10, end: 90, reveal: 'blur', charDur: 1, charStagger: 0 }],
    key: [{ at: 0, ground: 'dark' }, { at: 50, ground: 'light' }],
    ink: { dark: '#f4f1ea', light: '#121212' },
    hide: [[70, 75]],
    drawBox(c, { ground }) {
      c.fillStyle = ground === 'dark' ? '#14161c' : '#efeae0';
      c.fillRect(20, 50, 200, 80);
    },
  };
  const renderLb = (f) => evalCanvas((x) => {
    x.fillStyle = lbBgHex; x.fillRect(0, 0, W, H);
    T3.type.lyricBox(x, f, lbOpts);
  });
  const bgOnlyBytes = evalCanvas((x) => { x.fillStyle = lbBgHex; x.fillRect(0, 0, W, H); });
  const lbF49 = renderLb(49); // dark ground -> bright glyphs
  const lbF50 = renderLb(50); // 1-f flip -> light ground -> dark glyphs
  const lbF72 = renderLb(72); // inside hide [70, 75] -> equals background

  // Measure glyph extremes inside box interior (40..180, 70..110)
  let maxLum49 = 0, minLum50 = 255;
  for (let y = 70; y < 110; y++) {
    for (let x = 40; x < 180; x++) {
      const i = (y * W + x) * 4;
      const l49 = (lbF49[i] + lbF49[i + 1] + lbF49[i + 2]) / 3;
      const l50 = (lbF50[i] + lbF50[i + 1] + lbF50[i + 2]) / 3;
      if (l49 > maxLum49) maxLum49 = l49;
      if (l50 < minLum50) minLum50 = l50;
    }
  }
  const lbHideDiff = maxDiff(bgOnlyBytes, lbF72);
  const msLyric1080p = bench(() => T3.type.lyricBox(hdCtx, 16, {
    box: { x: 460, y: 900, w: 1000, h: 88 },
    size: 36,
    fonts: { a: '600 "Microsoft YaHei", sans-serif' },
    lines: [{ text: '乾坤一掷破迷局', at: 10, reveal: 'blur' }],
    key: 'dark',
  }));

  // ---- 5. kaleido.js pixel symmetry, determinism, travel shift, 1080p benchmark, and dispose ----
  const pan = mk(512, 512), px2 = pan.getContext('2d');
  px2.fillStyle = '#d8cbb4'; px2.fillRect(0, 0, 512, 512);
  px2.strokeStyle = '#1c1a18'; px2.lineWidth = 6;
  for (let i = 0; i <= 8; i++) {
    const p = i * 64;
    px2.beginPath(); px2.moveTo(p, 0); px2.lineTo(p, 512); px2.stroke();
    px2.beginPath(); px2.moveTo(0, p); px2.lineTo(512, p); px2.stroke();
  }
  for (let r = 0; r < 8; r++) {
    for (let c = 0; c < 8; c++) {
      if ((r * 3 + c * 5) % 4 === 0) {
        px2.fillStyle = ((r + c) & 1) ? '#141418' : '#f7f5f0';
        px2.beginPath(); px2.arc(c * 64 + 32, r * 64 + 32, 20, 0, Math.PI * 2); px2.fill();
      }
    }
  }

  const KW = 320, KH = 240;
  const kal = T3.fx.kaleido.create({ panel: pan, size: [KW, KH], walls: 8, depth: 1.3, panelsU: 2 });
  const grabKal = (pose) => {
    const out = kal.render(pose);
    const c = mk(KW, KH), cx = c.getContext('2d');
    cx.drawImage(out, 0, 0);
    return cx.getImageData(0, 0, KW, KH).data;
  };
  const poseA = { cx: KW / 2, cy: KH / 2, rs: KH / 2, sector: 90, axis: 0, travel: 0.1, rollU: 0.05, off: [0.18, 0.12], turn: 12, glow: 0.5, cross: 0.25 };
  const poseB = Object.assign({}, poseA, { travel: 0.55 });
  const kBuf1 = grabKal(poseA);
  const kBufTravel = grabKal(poseB);
  const kBuf2 = grabKal(poseA);
  const kalSamePoseDiff = maxDiff(kBuf1, kBuf2);
  const kalTravelMeanDiff = +meanDiff(kBuf1, kBufTravel).toFixed(3);

  // Compute mirror NCC across horizontal axis (0 deg: y <-> KH - y) and vertical axis (90 deg: x <-> KW - x) inside disc r <= 96
  const luma = new Float64Array(KW * KH);
  for (let i = 0; i < KW * KH; i++) {
    luma[i] = 0.299 * kBuf1[i * 4] + 0.587 * kBuf1[i * 4 + 1] + 0.114 * kBuf1[i * 4 + 2];
  }
  const mirrorNcc = (horiz) => {
    const valsA = [], valsB = [];
    for (let y = 4; y < KH - 4; y++) {
      for (let x = 4; x < KW - 4; x++) {
        if (Math.hypot(x - KW / 2, y - KH / 2) > 96) continue;
        const rx = horiz ? x : KW - 1 - x;
        const ry = horiz ? KH - 1 - y : y;
        if (rx < 0 || rx >= KW || ry < 0 || ry >= KH) continue;
        valsA.push(luma[y * KW + x]);
        valsB.push(luma[ry * KW + rx]);
      }
    }
    const meanA = valsA.reduce((a, b) => a + b, 0) / valsA.length;
    const meanB = valsB.reduce((a, b) => a + b, 0) / valsB.length;
    let num = 0, da = 0, db = 0;
    for (let i = 0; i < valsA.length; i++) {
      const a = valsA[i] - meanA, b = valsB[i] - meanB;
      num += a * b; da += a * a; db += b * b;
    }
    return +(num / (Math.sqrt(da * db) + 1e-9)).toFixed(5);
  };
  const kalNcc0 = mirrorNcc(true);
  const kalNcc90 = mirrorNcc(false);
  kal.dispose();

  // 1920x1080 kaleido GPU-synchronized benchmark (gl.finish + readPixels) + dispose check
  const kalHd = T3.fx.kaleido.create({ panel: pan, size: [1920, 1080], walls: 8, depth: 1.3, panelsU: 2 });
  const glHd = kalHd.canvas.getContext('webgl2') || kalHd.canvas.getContext('webgl');
  const syncPx = new Uint8Array(4);
  // Warm up shader compilation + first GPU upload before timing steady-state per-frame GPU cost
  kalHd.render({ cx: 960, cy: 540, rs: 540, sector: 90, travel: 0.1, off: [0.2, 0.12] });
  if (glHd) { glHd.finish(); glHd.readPixels(960, 540, 1, 1, glHd.RGBA, glHd.UNSIGNED_BYTE, syncPx); }

  let kIter = 0;
  const msKaleidoGpuOnly1080p = bench(() => {
    kIter++;
    kalHd.render({ cx: 960, cy: 540, rs: 540, sector: 90, travel: 0.12 + 0.03 * kIter, off: [0.2, 0.12] });
    if (glHd) {
      glHd.finish();
      glHd.readPixels(960, 540, 1, 1, glHd.RGBA, glHd.UNSIGNED_BYTE, syncPx);
    }
  }, 10);
  const msKaleido1080p = bench(() => {
    kIter++;
    const c = kalHd.render({ cx: 960, cy: 540, rs: 540, sector: 90, travel: 0.12 + 0.03 * kIter, off: [0.2, 0.12] });
    if (glHd) {
      glHd.finish();
      glHd.readPixels(960, 540, 1, 1, glHd.RGBA, glHd.UNSIGNED_BYTE, syncPx);
    }
    hdCtx.drawImage(c, 0, 0);
    hdCtx.getImageData(960, 540, 1, 1);
  }, 10);
  kalHd.dispose();

  let postDisposeThrew = false;
  try { kalHd.render({}); } catch (e) { postDisposeThrew = e && e.name === 'T3MotionError'; }

  return {
    warp: { swirlIdDiff, lensIdDiff, ripIdDiff, swirlOutsideMax, swirlInsideMax, lensCornersMax, lensCenterDiff, vortexStartDiff, vortexEndHoldDiff, ripStartDiff, ripEndDiff },
    brush: {
      brushCutCov80,
      brushCutCov65,
      brushMonoIn,
      brushMonoOut,
      brushStartDiff,
      brushEndDiff,
      brushSameSeedDiff,
      brushDiffSeedMean: +brushDiffSeedMean.toFixed(2),
      brushLongGapShare: brushPanelStats.longGapShare,
      brushHdGapShare,
      brushInkLumaStd: brushPanelStats.inkLumaStd,
      brushInkLumaSpan: brushPanelStats.inkLumaSpan,
      brushCovSeries,
    },
    lids: { lidPreLeadDiff, lidOutsideMax, lidPupilMonotone, lidEndCoreDiff, lidUpperDisp, lidLowerDisp, lidDispRatio, lidPxDispRatio, pupilDarkness },
    lyricbox: { maxLum49: +maxLum49.toFixed(1), minLum50: +minLum50.toFixed(1), lbHideDiff },
    kaleido: {
      kalNcc0,
      kalNcc90,
      kalSamePoseDiff,
      kalTravelMeanDiff,
      postDisposeThrew,
      glCreated: __r5GlList.length,
      glActiveRemaining: __r5GlList.filter((g) => !g.isContextLost()).length,
    },
    perf1080pMs: {
      swirl: msSwirl1080p,
      lensWarp: msLens1080p,
      ripple: msRipple1080p,
      brush: msBrush1080p,
      eyeOpen: msLids1080p,
      lyricBox: msLyric1080p,
      kaleidoGpuSync: msKaleidoGpuOnly1080p,
      kaleido: msKaleido1080p,
    },
  };
};
</script>
</body></html>`;

fs.writeFileSync(pagePath, html, 'utf8');

try {
  const pg = await openPage(pagePath, { settle: 400, motion: false });
  let res;
  try {
    if (pg.errors.length) throw new Error('page load errors: ' + pg.errors.join(' | '));
    res = await pg.evaluate('window.runR5PixelSuite()', 60000);
  } finally {
    await pg.close();
  }
  console.log(JSON.stringify(res, null, 2));

  // 1. warp assertions
  assert.ok(res.warp.swirlIdDiff <= 1, `swirl identity <=1, got ${res.warp.swirlIdDiff}`);
  assert.ok(res.warp.lensIdDiff <= 1, `lensWarp identity <=1, got ${res.warp.lensIdDiff}`);
  assert.ok(res.warp.ripIdDiff <= 1, `fx.ripple identity <=1, got ${res.warp.ripIdDiff}`);
  assert.equal(res.warp.swirlOutsideMax, 0, 'swirl pixels outside radius must be unchanged');
  assert.ok(res.warp.swirlInsideMax > 30, 'swirl interior must twist');
  assert.ok(res.warp.lensCornersMax <= 1, `lensWarp fit corners must match source corners <=1, got ${res.warp.lensCornersMax}`);
  assert.ok(res.warp.lensCenterDiff <= 1, `lensWarp centre must stay unchanged <=1, got ${res.warp.lensCenterDiff}`);
  assert.equal(res.warp.vortexStartDiff, 0, 'vortex f <= at must equal src');
  assert.equal(res.warp.vortexEndHoldDiff, 0, 'vortex f >= at + dur must hold terminal frame');
  assert.equal(res.warp.ripStartDiff, 0, 'mv.ripple f <= at must equal from');
  assert.equal(res.warp.ripEndDiff, 0, 'mv.ripple f >= at + dur must equal to');

  // 2. brush assertions
  assert.ok(Math.abs(res.brush.brushCutCov80 - 0.8) <= 0.05, `brush cut coverage must be 0.80 +- 0.05, got ${res.brush.brushCutCov80}`);
  assert.ok(Math.abs(res.brush.brushCutCov65 - 0.65) <= 0.05, `brush cut coverage must be 0.65 +- 0.05, got ${res.brush.brushCutCov65}`);
  assert.equal(res.brush.brushMonoIn, true, 'brush coverage must rise monotonically on in-phase');
  assert.equal(res.brush.brushMonoOut, true, 'brush coverage must fall monotonically on out-phase');
  assert.equal(res.brush.brushStartDiff, 0, 'brush f <= at must equal from');
  assert.equal(res.brush.brushEndDiff, 0, 'brush f >= at + dur must equal to');
  assert.equal(res.brush.brushSameSeedDiff, 0, 'same seed must render identical pixels');
  assert.ok(res.brush.brushDiffSeedMean > 5, 'different seed must produce distinct stroke pattern');
  assert.ok(res.brush.brushLongGapShare < 0.02, `long gap (>30% diag) share at cut must be < 0.02, got ${res.brush.brushLongGapShare}`);
  assert.ok(res.brush.brushHdGapShare < 0.02, `HD long gap (>30% diag) share at cut must be < 0.02, got ${res.brush.brushHdGapShare}`);
  assert.ok(res.brush.brushInkLumaStd > 5 && res.brush.brushInkLumaSpan > 20, `sumi ink must have tonal variation + darker overlaps, got std=${res.brush.brushInkLumaStd}, span=${res.brush.brushInkLumaSpan}`);

  // 3. lids assertions
  assert.equal(res.lids.lidPreLeadDiff, 0, 'eyeOpen f <= at - glint.lead must equal closed');
  assert.equal(res.lids.lidOutsideMax, 0, 'eyeOpen pixels outside eye socket must equal closed on every frame');
  assert.equal(res.lids.lidPupilMonotone, true, 'exposed pupil area must grow monotonically');
  assert.equal(res.lids.lidEndCoreDiff, 0, 'eyeOpen f >= at + dur eye core must equal open with lash/glint/leak faded');
  assert.ok(res.lids.lidDispRatio > 2.0, `upper lid displacement must exceed 2x lower lid displacement, got ${res.lids.lidDispRatio}x`);
  assert.ok(res.lids.lidPxDispRatio > 2.0, `rendered pixel upper-lid travel must exceed 2x lower-lid travel, got ${res.lids.lidPxDispRatio}x`);

  // 4. lyricbox assertions
  assert.ok(res.lyricbox.maxLum49 > 220, `dark ground must draw light glyphs, got ${res.lyricbox.maxLum49}`);
  assert.ok(res.lyricbox.minLum50 < 30, `1-f key flip to light ground must draw dark glyphs, got ${res.lyricbox.minLum50}`);
  assert.equal(res.lyricbox.lbHideDiff, 0, 'hide window must leave background untouched');

  // 5. kaleido assertions
  assert.ok(res.kaleido.kalNcc0 > 0.98, `sector=90 horizontal mirror NCC must exceed 0.98, got ${res.kaleido.kalNcc0}`);
  assert.ok(res.kaleido.kalNcc90 > 0.98, `sector=90 vertical mirror NCC must exceed 0.98, got ${res.kaleido.kalNcc90}`);
  assert.equal(res.kaleido.kalSamePoseDiff, 0, 'same pose rendered twice must be pixel-identical');
  assert.ok(res.kaleido.kalTravelMeanDiff > 5, `changing travel must shift wall texture, got ${res.kaleido.kalTravelMeanDiff}`);
  assert.equal(res.kaleido.postDisposeThrew, true, 'render() after dispose() must throw T3MotionError');
  assert.equal(res.kaleido.glCreated, 2, 'two kaleido instances must allocate two WebGL contexts');
  assert.equal(res.kaleido.glActiveRemaining, 0, 'dispose() must leave 0 active WebGL contexts');

  // 6. 1920x1080 CPU frame budget (< 80 ms)
  for (const [k, ms] of Object.entries(res.perf1080pMs)) {
    assert.ok(ms < 80, `${k} 1920x1080 per-frame cost (${ms} ms) must be < 80 ms`);
  }

  console.log('ALL R5 pixel & 1920x1080 performance checks passed.');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
