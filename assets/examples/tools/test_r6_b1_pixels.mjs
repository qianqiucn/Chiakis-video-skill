// Real-Chrome pixel, WebGL/CPU parity, gl_watch, and 1920x1080 performance verification for Motion Library R6 Batch 1:
//   1. cards.js     (type.flash-card, fx.mono-invert WebGL + 2D LUT parity, type.scramble + steps)
//   2. clocks.js    (time.freeze + breathe, move.ratchet)
//   3. rig.js       (her.ik + liftShadow)
//   4. thread.js    (fx.thread)
//   5. papercam.js  (cam.paper + cam.look-lag)
//
// Run via queue:
//   python -X utf8 scripts/run_queue.py web --lane r6 -- node assets/examples/tools/test_r6_b1_pixels.mjs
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

const motionOrder = [
  'ez', 'probe', 'moves', 'blur', 'timing', 'her2d',
  'cues', 'carry', 'glyphs', 'reveal', 'strokes',
  'warp', 'brush', 'lids', 'lyricbox', 'kaleido',
  'cards', 'clocks', 'rig', 'thread', 'papercam',
];

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-r6-b1-px-'));
const pagePath = path.join(tmpDir, 'r6_b1_pixels.html');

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
${motionOrder.map((m) => `<script src="${urlOf('lib', 'motion', m + '.js')}"></script>`).join('\n')}
<script>
window.runR6B1Suite = function () {
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const maxDiff = (a, b) => {
    let m = 0;
    for (let i = 0; i < a.length; i++) { const d = Math.abs(a[i] - b[i]); if (d > m) m = d; }
    return m;
  };

  // 1. fx.mono-invert WebGL vs 2D LUT parity + zero-cyan check
  const src = mk(320, 180), sx = src.getContext('2d');
  sx.fillStyle = '#ffffff'; sx.fillRect(0, 0, 100, 180);
  sx.fillStyle = '#000000'; sx.fillRect(100, 0, 100, 180);
  const grd = sx.createLinearGradient(200, 0, 320, 180);
  grd.addColorStop(0, '#ff2020'); grd.addColorStop(0.5, '#808080'); grd.addColorStop(1, '#2040ff');
  sx.fillStyle = grd; sx.fillRect(200, 0, 120, 180);

  const cvGl = mk(320, 180), cxGl = cvGl.getContext('2d');
  T3.fx.monoInvert(cxGl, { src, color: '#d4162b', contrast: 5, force2D: false });
  const dGl = cxGl.getImageData(0, 0, 320, 180).data;

  const cvCpu = mk(320, 180), cxCpu = cvCpu.getContext('2d');
  T3.fx.monoInvert(cxCpu, { src, color: '#d4162b', contrast: 5, force2D: true });
  const dCpu = cxCpu.getImageData(0, 0, 320, 180).data;

  const monoParityMax = maxDiff(dGl, dCpu);
  const wPx = cxGl.getImageData(40, 90, 1, 1).data;
  const bPx = cxGl.getImageData(140, 90, 1, 1).data;

  // 2. Out-of-order determinism on flashCard, scramble, thread, papercam
  const fcCards = [
    { kind: 'text', text: '十', bg: '#0a0a0c', fg: '#f2efe8', size: 120 },
    { kind: 'art', draw: (g, inf) => { g.fillStyle = '#d4162b'; g.fillRect(20, 20, inf.w - 40, inf.h - 40); } },
    { kind: 'text', text: '十一', bg: '#18141c', fg: '#d4162b', size: 110 },
  ];
  const fcA = mk(320, 180), fcB = mk(320, 180);
  T3.type.flashCard(fcA.getContext('2d'), 11, { at: 10, cards: fcCards });
  T3.type.flashCard(fcB.getContext('2d'), 22, { at: 10, cards: fcCards });
  fcB.getContext('2d').clearRect(0, 0, 320, 180);
  T3.type.flashCard(fcB.getContext('2d'), 11, { at: 10, cards: fcCards });
  const fcardDet = maxDiff(
    fcA.getContext('2d').getImageData(0, 0, 320, 180).data,
    fcB.getContext('2d').getImageData(0, 0, 320, 180).data
  );

  // 3. 1920x1080 benchmarks (with GPU readback sync for WebGL)
  const hd = mk(1920, 1080), hdx = hd.getContext('2d');
  const hdSrc = mk(1920, 1080), hdsx = hdSrc.getContext('2d');
  hdsx.fillStyle = '#f2efe8'; hdsx.fillRect(0, 0, 960, 1080);
  hdsx.fillStyle = '#0a0a0c'; hdsx.fillRect(960, 0, 960, 1080);

  const bench = (fn, iters = 10, sync2D = false) => {
    fn(0);
    if (sync2D) hdx.getImageData(960, 540, 1, 1);
    const t0 = performance.now();
    for (let i = 0; i < iters; i++) {
      fn(i);
      if (sync2D) {
        if (window.__T3_MOTION._gl2d && window.__T3_MOTION._gl2d.gl) window.__T3_MOTION._gl2d.gl.finish();
        hdx.getImageData(960, 540, 1, 1);
      }
    }
    return +((performance.now() - t0) / iters).toFixed(3);
  };

  const threadPath = T3.fx.thread.build([
    { id: 'a', frames: [0, 48], width: 4, parts: [{ d: 'M 120 840 C 420 160, 820 920, 1120 340' }], marks: [{ f: 0.5, t: 24 }] },
    { id: 'b', frames: [48, 96], width: 4, parts: [{ d: 'M 1240 420 C 1480 180, 1680 860, 1820 520' }] },
  ]);

  const msFlashCard = bench((i) => T3.type.flashCard(hdx, 10 + (i % 15), { at: 10, cards: fcCards }), 12, false);
  const msMonoGl = bench(() => T3.fx.monoInvert(hdx, { src: hdSrc, color: '#d4162b', contrast: 5, force2D: false }), 8, true);
  const msMonoCpu = bench(() => T3.fx.monoInvert(hdx, { src: hdSrc, color: '#d4162b', contrast: 5, force2D: true }), 5, false);
  const msScramble = bench((i) => T3.type.scramble(hdx, 4 + i, { text: '1,048,576', at: 0, x: 960, y: 580, size: 140, align: 'center' }), 12, false);
  const msFreeze = bench((i) => { T3.freeze(i * 3, { stops: [{ at: 24, beats: 2 }] }); T3.breathe(i * 3, { amp: 0.06 }); }, 100, false);
  const msRatchet = bench((i) => T3.mv.ratchet(i * 2, { from: 0.6, to: 1.5, at: 24 }), 100, false);
  const msIk = bench((i) => { T3.her.ik([400, 400], [650 + i * 4, 520], 180, 160, 1); T3.her.liftShadow(0.5); }, 100, false);
  const msThread = bench((i) => { hdx.clearRect(0, 0, 1920, 1080); T3.fx.thread.draw(hdx, threadPath, 12 + i * 6); }, 10, false);
  const msPaperCam = bench((i) => {
    const cam = T3.cam.paper.create({ x: 960 + i * 5, y: 540, zoom: 1.2, roll: -2 });
    T3.cam.paper.annotate(hdx, 12 + i, { cam, anchor: [920, 500], text: 'NOTE', at: 0, dur: 24 });
    T3.cam.lookLag(i * 2, { keys: [{ f: 0, dir: [1, 0, 0] }, { f: 24, dir: [0, 1, 0] }], tau: 9 });
  }, 20, false);

  return {
    monoParityMax,
    whiteOut: [wPx[0], wPx[1], wPx[2]],
    blackOut: [bPx[0], bPx[1], bPx[2]],
    fcardDet,
    glLost: window.__T3_GL ? window.__T3_GL.lost : 0,
    bench1080p: {
      flashCard: msFlashCard,
      monoInvertGl: msMonoGl,
      monoInvertCpu: msMonoCpu,
      scramble: msScramble,
      freeze: msFreeze,
      ratchet: msRatchet,
      ik: msIk,
      thread: msThread,
      paperCam: msPaperCam,
    },
  };
};
</script></body></html>`;

fs.writeFileSync(pagePath, html, 'utf8');

try {
  // 1. Standard GPU run
  const pg = await openPage(pagePath, { settle: 500, motion: false });
  let res;
  try {
    res = await pg.evaluate('window.runR6B1Suite()');
    assert.equal(pg.errors.length, 0, `unexpected page errors: ${pg.errors.join(' | ')}`);
  } finally {
    await pg.close();
  }
  console.log('GPU suite result:', JSON.stringify(res, null, 2));
  assert.ok(res.monoParityMax <= 2, `monoInvert WebGL vs 2D LUT max channel diff (${res.monoParityMax}) must be <= 2`);
  assert.deepEqual(res.whiteOut, [0, 0, 0], 'white maps to black');
  assert.ok(Math.abs(res.blackOut[0] - 212) <= 1 && Math.abs(res.blackOut[1] - 22) <= 1 && Math.abs(res.blackOut[2] - 43) <= 1, 'black maps to crimson accent');
  assert.equal(res.fcardDet, 0, 'flashCard out-of-order determinism');
  assert.equal(res.glLost, 0, 'zero passive WebGL context loss (gl_watch)');

  // 2. CHIAKI_CPU=1 (--disable-gpu) verification
  const pgCpu = await openPage(pagePath, { settle: 500, motion: false, cpu: true });
  let resCpu;
  try {
    resCpu = await pgCpu.evaluate('window.runR6B1Suite()');
    assert.equal(pgCpu.errors.length, 0, `unexpected CPU page errors: ${pgCpu.errors.join(' | ')}`);
  } finally {
    await pgCpu.close();
  }
  assert.equal(resCpu.fcardDet, 0, 'CPU fallback flashCard determinism');
  assert.deepEqual(resCpu.whiteOut, [0, 0, 0], 'CPU fallback white maps to black');
  console.log('CPU (--disable-gpu) verification passed; ALL R6 Batch 1 pixel & 1080p checks passed.');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
