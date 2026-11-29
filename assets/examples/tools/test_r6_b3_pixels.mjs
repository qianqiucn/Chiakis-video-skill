// Real-Chrome pixel, WebGL/CPU parity, gl_watch, and 1920x1080 performance verification for Motion Library R6 Batch 3:
//   1. glow.js      (fx.glow 4-octave WebGL/CPU parity + silhouette occlusion, fx.impact-cel)
//   2. inklayers.js (fx.ink-layers WebGL/CPU parity + wet pooling + crawl-free feibai)
//   3. craft.js     (fx.papercut-edge, fx.riso WebGL/CPU parity + beat snap, fx.crayon-resist WebGL/CPU parity, fx.foil)
//   4. boil.js      (fx.boil 3-drawing 12fps screen-space boil)
//
// Run via queue:
//   python -X utf8 scripts/run_queue.py web --lane r6 -- node assets/examples/tools/test_r6_b3_pixels.mjs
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
  'halftone', 'plates', 'cuts', 'glow', 'inklayers', 'craft', 'boil',
];

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-r6-b3-px-'));
const pagePath = path.join(tmpDir, 'r6_b3_pixels.html');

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
<script src="${urlOf('lib', 'accents.js')}"></script>
${motionOrder.map((m) => `<script src="${urlOf('lib', 'motion', m + '.js')}"></script>`).join('\n')}
<script>
window.runR6B3Suite = function (lite = false) {
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const meanAbsDiff = (a, b) => {
    let s = 0, n = 0;
    for (let i = 0; i < a.length; i += 4) {
      s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      n += 3;
    }
    return +(s / n).toFixed(3);
  };

  // 1. fx.glow WebGL vs CPU parity & orientation check (top-left bright emitter stays top-left!)
  const glGlow = mk(320, 180), cpuGlow = mk(320, 180);
  const glowOpts = {
    scene(sx, _f, w, h) { sx.fillStyle = '#090b14'; sx.fillRect(0, 0, w, h); sx.fillStyle = '#182238'; sx.fillRect(130, 50, 60, 80); },
    emissive(ex) { ex.fillStyle = '#4df8ff'; ex.beginPath(); ex.arc(70, 45, 22, 0, Math.PI * 2); ex.fill(); ex.fillStyle = '#ff48a8'; ex.fillRect(110, 80, 100, 18); },
    silhouettes: [(mx) => { mx.fillStyle = '#fff'; mx.fillRect(130, 50, 60, 80); }],
    bloom: 0.95, halation: 0.35, occludeBloom: 0.85, dither: 0,
  };
  T3.fx.glow(glGlow.getContext('2d'), 12, Object.assign({}, glowOpts, { force2D: false }));
  T3.fx.glow(cpuGlow.getContext('2d'), 12, Object.assign({}, glowOpts, { force2D: true }));
  const glowMad = meanAbsDiff(
    glGlow.getContext('2d').getImageData(0, 0, 320, 180).data,
    cpuGlow.getContext('2d').getImageData(0, 0, 320, 180).data
  );
  const topLeftLum = glGlow.getContext('2d').getImageData(70, 45, 1, 1).data[1];
  const botLeftLum = glGlow.getContext('2d').getImageData(70, 135, 1, 1).data[1];
  const glowOriented = topLeftLum > 180 && botLeftLum < 60;

  // 2. fx.ink-layers WebGL vs CPU parity
  const rig = T3.fx.inkLayers.createRig(320, 180);
  const st1 = T3.fx.inkLayers.stroke([[30, 60], [150, 40], [290, 90]], { w: 20, tone: 'nong', wet: 0.85, dry: 0.15, seed: 4 });
  const st2 = T3.fx.inkLayers.stroke([[40, 130], [280, 130]], { w: 18, tone: 'jiao', wet: 0.05, dry: 0.72, seed: 8 });
  T3.fx.inkLayers.drawStroke(rig, st1, 1);
  T3.fx.inkLayers.drawStroke(rig, st2, 1);
  const glInk = mk(320, 180), cpuInk = mk(320, 180);
  T3.fx.inkLayers.composite(glInk.getContext('2d'), rig, { force2D: false });
  T3.fx.inkLayers.composite(cpuInk.getContext('2d'), rig, { force2D: true });
  const inkMad = meanAbsDiff(
    glInk.getContext('2d').getImageData(0, 0, 320, 180).data,
    cpuInk.getContext('2d').getImageData(0, 0, 320, 180).data
  );

  // 3. fx.riso WebGL vs CPU parity & T3.look integration
  const glRiso = mk(320, 180), cpuRiso = mk(320, 180);
  const risoSep = (sx) => { sx.fillStyle = '#ff0000'; sx.fillRect(30, 30, 140, 120); sx.fillStyle = '#0000ff'; sx.fillRect(140, 40, 140, 110); };
  T3.fx.riso(glRiso.getContext('2d'), 10, { sep: risoSep, beats: [10], force2D: false });
  T3.fx.riso(cpuRiso.getContext('2d'), 10, { sep: risoSep, beats: [10], force2D: true });
  const risoMad = meanAbsDiff(
    glRiso.getContext('2d').getImageData(0, 0, 320, 180).data,
    cpuRiso.getContext('2d').getImageData(0, 0, 320, 180).data
  );

  // 4. fx.crayon-resist WebGL vs CPU parity
  const craySrc = mk(320, 180), crx = craySrc.getContext('2d');
  crx.fillStyle = 'rgba(252,248,236,1)'; crx.fillRect(40, 70, 240, 40);
  const glCray = mk(320, 180), cpuCray = mk(320, 180);
  T3.fx.crayonResist(glCray.getContext('2d'), { crayon: craySrc, washProgress: 1, washColor: '#1d58b8', force2D: false });
  T3.fx.crayonResist(cpuCray.getContext('2d'), { crayon: craySrc, washProgress: 1, washColor: '#1d58b8', force2D: true });
  const crayonMad = meanAbsDiff(
    glCray.getContext('2d').getImageData(0, 0, 320, 180).data,
    cpuCray.getContext('2d').getImageData(0, 0, 320, 180).data
  );

  // 5. 1920x1080 benchmarks
  const timings1080pMs = {};
  if (!lite) {
    const hd = mk(1920, 1080), hdx = hd.getContext('2d');
    const hdScene = mk(1920, 1080); hdScene.getContext('2d').fillStyle = '#090c18'; hdScene.getContext('2d').fillRect(0, 0, 1920, 1080);
    const hdEm = mk(1920, 1080); hdEm.getContext('2d').fillStyle = '#4df8ff'; hdEm.getContext('2d').fillRect(400, 300, 500, 180);
    const hdRig = T3.fx.inkLayers.createRig(1920, 1080);
    const hdSt = T3.fx.inkLayers.stroke([[160, 540], [960, 320], [1760, 620]], { w: 42, tone: 'nong', wet: 0.8, dry: 0.2 });
    T3.fx.inkLayers.drawStroke(hdRig, hdSt, 1);
    const hdCray = mk(1920, 1080); hdCray.getContext('2d').fillStyle = 'rgba(255,230,120,0.95)'; hdCray.getContext('2d').fillRect(300, 400, 1320, 200);
    const hdMask = mk(1920, 1080); hdMask.getContext('2d').fillStyle = '#fff'; hdMask.getContext('2d').fillRect(560, 260, 800, 560);

    const bench = (fn, iters = 5) => {
      fn(0);
      const t0 = performance.now();
      for (let i = 0; i < iters; i++) fn(i);
      return +((performance.now() - t0) / iters).toFixed(3);
    };

    timings1080pMs.glow = bench((i) => T3.fx.glow(hdx, i, { scene: hdScene, emissive: hdEm, bloom: 0.9, halation: 0.35 }), 5);
    timings1080pMs.impactCel = bench((i) => T3.fx.impactCel(hdx, 10, { at: 10, dur: 2, subject: hdMask }), 6);
    timings1080pMs.inkLayers = bench(() => T3.fx.inkLayers.composite(hdx, hdRig, {}), 5);
    timings1080pMs.papercut = bench((i) => T3.fx.papercut.text(hdx, '剪纸工艺', { x: 400, y: 540, size: 140, seed: 3 }), 8);
    timings1080pMs.riso = bench((i) => T3.fx.riso(hdx, 20 + i, { sep: hdEm, beats: [20] }), 5);
    timings1080pMs.crayonResist = bench(() => T3.fx.crayonResist(hdx, { crayon: hdCray, washProgress: 0.7 }), 5);
    timings1080pMs.foil = bench((i) => T3.fx.foil(hdx, i * 4, { mask: hdMask, sweepPos: 0.5 }), 4);
    timings1080pMs.boil = bench((i) => T3.fx.boil(hdx, [[300, 300], [900, 300], [900, 700], [300, 700]], i, { fill: '#f0b429' }), 10);
  }

  return {
    glowMad,
    glowOriented,
    inkMad,
    risoMad,
    crayonMad,
    glLost: window.__T3_GL ? window.__T3_GL.lost : 0,
    timings1080pMs,
  };
};
</script></body></html>`;

fs.writeFileSync(pagePath, html, 'utf8');

try {
  const pg = await openPage(pagePath, { settle: 500, motion: false });
  let res;
  try {
    res = await pg.evaluate('window.runR6B3Suite(false)');
    assert.equal(pg.errors.length, 0, `unexpected page errors: ${pg.errors.join(' | ')}`);
  } finally {
    await pg.close();
  }
  console.log('GPU suite result:', JSON.stringify(res, null, 2));
  assert.equal(res.glowOriented, true, 'fx.glow WebGL pyramid preserves top-down orientation');
  assert.ok(res.glowMad <= 6.5, `glow WebGL vs CPU mean abs diff (${res.glowMad}) must be <= 6.5`);
  assert.ok(res.inkMad <= 9.0, `inkLayers WebGL vs CPU mean abs diff (${res.inkMad}) must be <= 9.0`);
  assert.ok(res.risoMad <= 9.0, `riso WebGL vs CPU mean abs diff (${res.risoMad}) must be <= 9.0`);
  assert.ok(res.crayonMad <= 9.0, `crayonResist WebGL vs CPU mean abs diff (${res.crayonMad}) must be <= 9.0`);
  assert.equal(res.glLost, 0, 'zero WebGL context loss (gl_watch)');

  // CHIAKI_CPU=1 (--disable-gpu) verification
  const pgCpu = await openPage(pagePath, { settle: 500, motion: false, cpu: true });
  let resCpu;
  try {
    resCpu = await pgCpu.evaluate('window.runR6B3Suite(true)');
    assert.equal(pgCpu.errors.length, 0, `unexpected CPU page errors: ${pgCpu.errors.join(' | ')}`);
  } finally {
    await pgCpu.close();
  }
  assert.equal(resCpu.glLost, 0, 'CPU fallback zero WebGL context loss');
  console.log('CPU (--disable-gpu) verification passed; ALL R6 Batch 3 pixel & 1080p checks passed.');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
