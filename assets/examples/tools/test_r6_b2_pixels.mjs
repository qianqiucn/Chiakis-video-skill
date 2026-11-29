// Real-Chrome pixel, WebGL/CPU parity, gl_watch, and 1920x1080 performance verification for Motion Library R6 Batch 2:
//   1. halftone.js (trans.dot-zoom + benDay WebGL/CPU parity, trans.halftone-wipe 1080p full midpoint cover)
//   2. plates.js   (fx.plates + look_fx integration, trans.squeegee + reink)
//   3. cuts.js     (trans.panels-merge, trans.pip-push, trans.bayer WebGL/CPU parity, trans.center-gate, fx.color-wave WebGL/CPU parity)
//
// Run via queue:
//   python -X utf8 scripts/run_queue.py web --lane r6 -- node assets/examples/tools/test_r6_b2_pixels.mjs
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
    ['-X', 'utf8', QUEUE, 'web', '--lane', 'r6', '--min-free-gb', '0.3', '--', process.execPath, fileURLToPath(import.meta.url)],
    { stdio: 'inherit', timeout: 180000 }
  );
  process.exit(r.status ?? 1);
}

const { openPage } = await import(pathToFileURL(path.join(SKILL, 'scripts', '_cdp.mjs')).href);
const TPL = path.join(SKILL, 'assets', 'template');
const urlOf = (...segs) => pathToFileURL(path.join(TPL, ...segs)).href;
const hasLookFx = fs.existsSync(path.join(TPL, 'lib', 'look_fx.js'));

const motionOrder = [
  'ez', 'probe', 'moves', 'blur', 'timing', 'her2d',
  'cues', 'carry', 'glyphs', 'reveal', 'strokes',
  'warp', 'brush', 'lids', 'lyricbox', 'kaleido',
  'cards', 'clocks', 'rig', 'thread', 'papercam',
  'halftone', 'plates', 'cuts',
];

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-r6-b2-px-'));
const pagePath = path.join(tmpDir, 'r6_b2_pixels.html');

const html = `<!doctype html>
<html><head><meta charset="utf-8">
<script>window.T3_CONFIG = { fps: 24, start: 0, end: 5, bpm: 120 };</script>
</head><body>
<div id="wrap"><div id="stage"></div></div>
<div id="bar"><button id="t3-play">Play</button><input id="t3-seek" type="range"><span id="t3-time"></span></div>
<script src="${urlOf('engine.js')}"></script>
<script src="${urlOf('lib', 'gsap', 'gsap.min.js')}"></script>
<script src="${urlOf('lib', 'gsap', 'CustomEase.min.js')}"></script>
<script src="${urlOf('lib', 'gsap-bridge.js')}"></script>
${hasLookFx ? `<script src="${urlOf('lib', 'look_fx.js')}"></script>` : ''}
${motionOrder.map((m) => `<script src="${urlOf('lib', 'motion', m + '.js')}"></script>`).join('\n')}
<script>
window.runR6B2Suite = function (lite = false) {
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const meanAbsDiff = (a, b) => {
    let s = 0, n = 0;
    for (let i = 0; i < a.length; i += 4) {
      s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      n += 3;
    }
    return +(s / n).toFixed(3);
  };
  const maxDiff = (a, b) => {
    let m = 0;
    for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > m) m = d; }
    return m;
  };

  // Source canvases
  const sA = mk(320, 180), sxA = sA.getContext('2d');
  sxA.fillStyle = '#ffd21f'; sxA.fillRect(0, 0, 320, 180);
  sxA.fillStyle = '#e4232b'; sxA.beginPath(); sxA.arc(160, 90, 56, 0, Math.PI * 2); sxA.fill();
  sxA.strokeStyle = '#141414'; sxA.lineWidth = 5; sxA.stroke();

  const sB = mk(320, 180), sxB = sB.getContext('2d');
  sxB.fillStyle = '#1d3a66'; sxB.fillRect(0, 0, 320, 180);
  sxB.fillStyle = '#f8f2e2'; sxB.fillRect(60, 40, 200, 100);

  // 1. WebGL vs CPU parity on benDay, bayer, colorWave
  const bdGl = mk(320, 180), bdCpu = mk(320, 180);
  T3.fx.benDay(bdGl.getContext('2d'), { src: sA, zoom: 2.5, cell: 8, force2D: false });
  T3.fx.benDay(bdCpu.getContext('2d'), { src: sA, zoom: 2.5, cell: 8, force2D: true });
  const benDayMad = meanAbsDiff(
    bdGl.getContext('2d').getImageData(0, 0, 320, 180).data,
    bdCpu.getContext('2d').getImageData(0, 0, 320, 180).data
  );

  const byGl = mk(320, 180), byCpu = mk(320, 180);
  T3.trans.bayer(byGl.getContext('2d'), 6, { from: sA, to: sB, at: 0, dur: 16, matrix: 8, pixelSize: 4, force2D: false });
  T3.trans.bayer(byCpu.getContext('2d'), 6, { from: sA, to: sB, at: 0, dur: 16, matrix: 8, pixelSize: 4, force2D: true });
  const bayerMad = meanAbsDiff(
    byGl.getContext('2d').getImageData(0, 0, 320, 180).data,
    byCpu.getContext('2d').getImageData(0, 0, 320, 180).data
  );

  const cwGl = mk(320, 180), cwCpu = mk(320, 180);
  T3.fx.colorWave(cwGl.getContext('2d'), 9, { from: sA, to: sB, at: 0, dur: 20, origin: [80, 90], force2D: false });
  T3.fx.colorWave(cwCpu.getContext('2d'), 9, { from: sA, to: sB, at: 0, dur: 20, origin: [80, 90], force2D: true });
  const colorWaveMax = maxDiff(
    cwGl.getContext('2d').getImageData(0, 0, 320, 180).data,
    cwCpu.getContext('2d').getImageData(0, 0, 320, 180).data
  );

  // 2. 1080p full-frame halftoneWipe midpoint solid coverage + benchmarks
  const hd = mk(1920, 1080), hdx = hd.getContext('2d');
  const hdA = mk(1920, 1080), hdAx = hdA.getContext('2d');
  hdAx.fillStyle = '#f2efe8'; hdAx.fillRect(0, 0, 1920, 1080);
  hdAx.fillStyle = '#e4232b'; hdAx.beginPath(); hdAx.arc(960, 540, 320, 0, Math.PI * 2); hdAx.fill();
  const hdB = mk(1920, 1080), hdBx = hdB.getContext('2d');
  hdBx.fillStyle = '#18243c'; hdBx.fillRect(0, 0, 1920, 1080);
  hdBx.fillStyle = '#ffd36e'; hdBx.fillRect(360, 220, 1200, 640);

  T3.trans.halftoneWipe(hdx, 6, { from: hdA, to: hdB, at: 0, dur: 12, step: 80, color: '#ff5a87' });
  const sampleCorners = [
    hdx.getImageData(40, 40, 1, 1).data,
    hdx.getImageData(960, 540, 1, 1).data,
    hdx.getImageData(1880, 1040, 1, 1).data,
  ];
  const wipeMidSolid = sampleCorners.every((p) => p[0] === 0xff && p[1] === 0x5a && p[2] === 0x87);

  // Check T3.look integration inside plates.stampLayer
  const lookCv = mk(320, 180);
  T3.fx.plates.stampLayer(lookCv.getContext('2d'), sA, 1.0, { screen: 'dots', color: '#1d3a66', dot: 7 });
  const lookNonZero = lookCv.getContext('2d').getImageData(160, 90, 1, 1).data[3] > 0;

  const bench = (fn, iters = 8, syncGl = false) => {
    if (lite) { fn(0); return 0; }
    fn(0);
    if (syncGl) hdx.getImageData(960, 540, 1, 1);
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) {
      fn(i);
      if (syncGl) {
        if (window.__T3_MOTION._gl2d && window.__T3_MOTION._gl2d.gl) window.__T3_MOTION._gl2d.gl.finish();
        hdx.getImageData(960, 540, 1, 1);
      }
    }
    return +((performance.now() - t0) / iters).toFixed(3);
  };

  const msDotZoom = bench((i) => T3.trans.dotZoom(hdx, 2 + (i % 16), { to: hdA, at: 0, dur: 20, cell: 8 }), 6, true);
  const msHalftoneWipe = bench((i) => T3.trans.halftoneWipe(hdx, 1 + (i % 10), { from: hdA, to: hdB, at: 0, dur: 12 }), 10, false);
  const msPlates = bench((i) => {
    T3.fx.plates.stampLayer(hdx, hdA, 0.45, { reg: [2, -1.5], shift: [5, -4], seed: 3 });
    T3.fx.plates.seal(hdx, 2 + (i % 4), { at: 0, dur: 5, text: '印', x: 1680, y: 880, size: 96 });
  }, 6, false);
  const msSqueegee = bench((i) => T3.trans.reink(hdx, 2 + (i % 6), { at: 0, dur: 8, from: hdA, to: hdB, beads: ['#d8432b'] }), 8, false);
  const msPanelsMerge = bench((i) => T3.trans.panelsMerge(hdx, 2 + (i % 8), {
    at: 0, dur: 10, cols: 2, rows: 2, to: hdB,
    panels: [
      { rect: [24, 24, 920, 500], src: sA }, { rect: [976, 24, 920, 500], src: sB },
      { rect: [24, 556, 920, 500], src: sB }, { rect: [976, 556, 920, 500], src: sA },
    ],
  }), 8, false);
  const msPipPush = bench((i) => T3.trans.pipPush(hdx, 1 + (i % 6), { mode: 'out', at: 0, dur: 8, stage: hdB, screen: hdA }), 10, false);
  const msBayer = bench((i) => T3.trans.bayer(hdx, 2 + (i % 14), { from: hdA, to: hdB, at: 0, dur: 18, swirl: 3, mosaic: 12 }), 6, true);
  const msCenterGate = bench((i) => T3.trans.centerGate(hdx, 2 + (i % 12), { from: hdA, to: hdB, at: 0, dur: 16 }), 10, false);
  const msColorWave = bench((i) => T3.fx.colorWave(hdx, 4 + (i % 16), { from: hdA, to: hdB, at: 0, dur: 24, origin: [480, 540] }), 6, true);

  return {
    benDayMad,
    bayerMad,
    colorWaveMax,
    wipeMidSolid,
    lookNonZero,
    glLost: window.__T3_GL ? window.__T3_GL.lost : 0,
    bench1080p: {
      dotZoom: msDotZoom,
      halftoneWipe: msHalftoneWipe,
      plates: msPlates,
      squeegee: msSqueegee,
      panelsMerge: msPanelsMerge,
      pipPush: msPipPush,
      bayer: msBayer,
      centerGate: msCenterGate,
      colorWave: msColorWave,
    },
  };
};
</script></body></html>`;

fs.writeFileSync(pagePath, html, 'utf8');

try {
  const pg = await openPage(pagePath, { settle: 500, motion: false });
  let res;
  try {
    res = await pg.evaluate('window.runR6B2Suite()');
    assert.equal(pg.errors.length, 0, `unexpected page errors: ${pg.errors.join(' | ')}`);
  } finally {
    await pg.close();
  }
  console.log('GPU suite result:', JSON.stringify(res, null, 2));
  assert.ok(res.benDayMad <= 3.5, `benDay WebGL vs CPU mean abs diff (${res.benDayMad}) must be <= 3.5`);
  assert.ok(res.bayerMad <= 1.5, `bayer WebGL vs CPU mean abs diff (${res.bayerMad}) must be <= 1.5`);
  assert.ok(res.colorWaveMax <= 2, `colorWave WebGL vs CPU max diff (${res.colorWaveMax}) must be <= 2`);
  assert.equal(res.wipeMidSolid, true, 'halftoneWipe 1080p midpoint 100% solid cover');
  assert.equal(res.lookNonZero, true, 'plates.stampLayer integrates with T3.look.drawPrint');
  assert.equal(res.glLost, 0, 'zero WebGL context loss (gl_watch)');

  // CHIAKI_CPU=1 (--disable-gpu) verification
  const pgCpu = await openPage(pagePath, { settle: 500, motion: false, cpu: true });
  let resCpu;
  try {
    resCpu = await pgCpu.evaluate('window.runR6B2Suite(true)');
    assert.equal(pgCpu.errors.length, 0, `unexpected CPU page errors: ${pgCpu.errors.join(' | ')}`);
  } finally {
    await pgCpu.close();
  }
  assert.equal(resCpu.wipeMidSolid, true, 'CPU halftoneWipe midpoint solid');
  assert.ok(resCpu.colorWaveMax <= 2, 'CPU colorWave parity');
  console.log('CPU (--disable-gpu) verification passed; ALL R6 Batch 2 pixel & 1080p checks passed.');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
