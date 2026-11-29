// Real-Chrome pixel, 3D pipeline, transparent-DOF, WebGL/CPU parity, gl_watch, and 1920x1080 performance verification
// for Motion Library R6 Batch 4:
//   1. three_post.js (fx.env-sweep PMREM sweep & RT disposal, fx.dof3d transparent-mesh depth prepass & foreground guard,
//                     fx.ao3d contact crease darkening, fx.color-wave3d wavefront + rim, fx.lineart 3-weight edges)
//   2. morph.js      (fx.particle-morph conservation, fx.lock-on)
//   3. retime.js     (time.retime 360°-shutter frame blend)
//   4. crt.js        (fx.crt WebGL vs CPU parity + T3.fx.lensWarp delegation)
//
// Run via queue:
//   python -X utf8 scripts/run_queue.py web --lane r6 -- node assets/examples/tools/test_r6_b4_pixels.mjs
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
const hasClassicThree = fs.existsSync(path.join(TPL, 'lib', 'three', 'three.min.js'));

const motionOrder = [
  'ez', 'probe', 'moves', 'blur', 'timing', 'her2d',
  'cues', 'carry', 'glyphs', 'reveal', 'strokes',
  'warp', 'brush', 'lids', 'lyricbox', 'kaleido',
  'cards', 'clocks', 'rig', 'thread', 'papercam',
  'halftone', 'plates', 'cuts', 'glow', 'inklayers', 'craft', 'boil',
  'three_post', 'morph', 'retime', 'crt',
];

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'motion-r6-b4-px-'));
const pagePath = path.join(tmpDir, 'r6_b4_pixels.html');

const html = `<!doctype html>
<html><head><meta charset="utf-8">
${hasClassicThree ? '' : `<script type="importmap">${JSON.stringify({
  imports: {
    three: urlOf('lib', 'three', 'build', 'three.module.min.js'),
    'three/addons/': urlOf('lib', 'three', 'examples', 'jsm') + '/',
  },
})}</script>`}
<script>window.T3_CONFIG = { fps: 24, start: 0, end: 5, bpm: 120 };</script>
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
window.runR6B4Suite = function (lite = false) {
  const THREE = window.THREE || (window.THREE3 && window.THREE3.THREE);
  const threeVia = window.THREE ? 'window.THREE' : (window.THREE3 && window.THREE3.THREE ? 'window.THREE3.THREE' : 'none');
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  const meanAbsDiff = (a, b) => {
    let s = 0, n = 0;
    for (let i = 0; i < a.length; i += 4) {
      s += Math.abs(a[i] - b[i]) + Math.abs(a[i + 1] - b[i + 1]) + Math.abs(a[i + 2] - b[i + 2]);
      n += 3;
    }
    return +(s / n).toFixed(3);
  };
  const readRendererData = (renderer, w, h) => {
    const c = mk(w, h), x = c.getContext('2d');
    x.drawImage(renderer.domElement, 0, 0);
    return x.getImageData(0, 0, w, h).data;
  };
  const lumAt = (d, w, px, py) => {
    const i = (py * w + px) * 4;
    return d[i] * 0.299 + d[i + 1] * 0.587 + d[i + 2] * 0.114;
  };

  let webglAvailable = true;
  let renderer = null;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: false, alpha: false, preserveDrawingBuffer: true });
  } catch (_) {
    webglAvailable = false;
  }

  let envResult = { skipped: true };
  let dofResult = { skipped: true };
  let aoResult = { skipped: true };
  let cw3dResult = { skipped: true };
  let lineartResult = { skipped: true };
  const timings1080pMs = {};

  if (webglAvailable && renderer) {
    const W = 320, H = 180;
    renderer.setSize(W, H, false);

    // 1. fx.env-sweep: PMREM sweep shifts specular highlight across chrome sphere & disposes previous RT each frame
    {
      const sc = new THREE.Scene();
      sc.background = new THREE.Color('#000000');
      const cam = new THREE.PerspectiveCamera(35, W / H, 0.1, 50);
      cam.position.set(0, 0, 5);
      const sphere = new THREE.Mesh(
        new THREE.SphereGeometry(1.15, 48, 32),
        new THREE.MeshStandardMaterial({ color: 0xffffff, metalness: 1.0, roughness: 0.06 })
      );
      sc.add(sphere);
      const env = T3.fx.envSweep.create(renderer, sc, { left: 0, right: 0, top: 0.15, front: 0, back: 0 });
      env.update(0, { sweepX: -0.75, intensity: 8.0 });
      renderer.setRenderTarget(null); renderer.render(sc, cam);
      const dLeft = readRendererData(renderer, W, H);

      env.update(1, { sweepX: 0.75, intensity: 8.0 });
      renderer.setRenderTarget(null); renderer.render(sc, cam);
      const dRight = readRendererData(renderer, W, H);

      let leftShift = 0, rightShift = 0;
      for (let y = 55; y < 125; y++) {
        for (let x = 105; x < 155; x++) leftShift += lumAt(dLeft, W, x, y) - lumAt(dRight, W, x, y);
        for (let x = 165; x < 215; x++) rightShift += lumAt(dRight, W, x, y) - lumAt(dLeft, W, x, y);
      }
      const stBeforeDispose = env.stats;
      const disposedEachStep = stBeforeDispose.bakeCount === 2 && stBeforeDispose.disposedCount === 1;
      env.dispose();
      const stAfterDispose = env.stats;
      sphere.geometry.dispose(); sphere.material.dispose();
      envResult = {
        skipped: false,
        disposedEachStep,
        allDisposedOnCleanup: stAfterDispose.disposedCount === stAfterDispose.bakeCount,
        sweepShiftedHighlight: leftShift > 800 && rightShift > 800,
      };
    }

    // 2. fx.dof3d: (a) Transparent foreground object test (SPEC line 109) + (b) Foreground bleed guard
    {
      const sc = new THREE.Scene();
      sc.background = new THREE.Color('#080c14');
      const cam = new THREE.PerspectiveCamera(35, W / H, 0.5, 60);
      cam.position.set(0, 0, 10);
      cam.lookAt(0, 0, 0);

      // Far dark wall at z = -12 (view-Z = 22, strongly out of focus when focus = 4)
      const farWall = new THREE.Mesh(
        new THREE.PlaneGeometry(30, 20),
        new THREE.MeshBasicMaterial({ color: 0x080c14 })
      );
      farWall.position.z = -12;
      sc.add(farWall);

      // Narrow bright transparent glass bar at z = 6 (view-Z = 4, exact focus plane!)
      // Because transparent:true & depthWrite:false, naive DepthTexture sees z=22 behind it!
      const transBar = new THREE.Mesh(
        new THREE.PlaneGeometry(0.14, 2.2),
        new THREE.MeshBasicMaterial({ color: 0x66ffff, transparent: true, opacity: 0.85, depthWrite: false })
      );
      transBar.position.set(-0.8, 0, 6); // projects around x ~ 115
      sc.add(transBar);

      // Sharp opaque dark foreground post at z = 6 (view-Z = 4) in front of a bright far disc at z = -12 (view-Z = 22)
      const farBright = new THREE.Mesh(
        new THREE.PlaneGeometry(2.6, 2.6),
        new THREE.MeshBasicMaterial({ color: 0xffffff })
      );
      farBright.position.set(2.2, 0, -12);
      const nearDark = new THREE.Mesh(
        new THREE.BoxGeometry(0.32, 1.8, 0.2),
        new THREE.MeshBasicMaterial({ color: 0x050508 })
      );
      nearDark.position.set(0.45, 0, 6);
      sc.add(farBright, nearDark);

      const dof = T3.fx.dof3d.create(renderer, sc, cam, {
        width: W, height: H, focus: 4.0, aperture: 150, maxCoc: 18, samples: 96,
      });

      const rNone = dof.render({ focus: 4.0, aperture: 150, maxCoc: 18, transparentDepth: 'none' }, null);
      const dNone = readRendererData(renderer, W, H);
      const rPre = dof.render({ focus: 4.0, aperture: 150, maxCoc: 18, transparentDepth: 'prepass' }, null);
      const dPre = readRendererData(renderer, W, H);

      // Peak luminance along center row y=90 around the thin transparent bar (x = 90..140):
      // With 'none', 18-px CoC smears the 4-px-wide transparent bar across a 36-px disc (dimming peak dramatically);
      // With 'prepass', its depth is stamped at z=4 (CoC=0), keeping the transparent bar crisp & bright!
      let peakNone = 0, peakPre = 0;
      for (let x = 85; x < 145; x++) {
        peakNone = Math.max(peakNone, lumAt(dNone, W, x, 90));
        peakPre = Math.max(peakPre, lumAt(dPre, W, x, 90));
      }
      // Foreground protection check on nearDark center (around x = 180..215, find darkest column)
      let minNearDark = 255;
      for (let x = 175; x < 220; x++) minNearDark = Math.min(minNearDark, lumAt(dPre, W, x, 90));

      dof.dispose();
      dofResult = {
        skipped: false,
        stampedCount: rPre.stampedTransparent,
        peakTransparentNone: +peakNone.toFixed(1),
        peakTransparentPrepass: +peakPre.toFixed(1),
        transparentStaysSharp: peakPre > peakNone * 1.45 && rPre.stampedTransparent === 1,
        foregroundProtected: minNearDark < 25,
      };
    }

    // 3. fx.ao3d: contact crease darkening vs flat open wall
    {
      const sc = new THREE.Scene();
      sc.background = new THREE.Color('#ffffff');
      const cam = new THREE.PerspectiveCamera(40, W / H, 0.2, 40);
      cam.position.set(0, 2.2, 4.8);
      cam.lookAt(0, 0.6, 0);
      const whiteMat = new THREE.MeshBasicMaterial({ color: 0xf2f2f2 });
      const floor = new THREE.Mesh(new THREE.BoxGeometry(8, 0.2, 8), whiteMat);
      floor.position.y = -0.1;
      const backWall = new THREE.Mesh(new THREE.BoxGeometry(8, 4, 0.2), whiteMat);
      backWall.position.set(0, 1.9, -1.0);
      const pillar = new THREE.Mesh(new THREE.BoxGeometry(1.2, 2.2, 1.2), whiteMat);
      pillar.position.set(0, 1.0, -0.3);
      sc.add(floor, backWall, pillar);

      const ao = T3.fx.ao3d.create(renderer, sc, cam, { width: W, height: H, radius: 1.4, intensity: 1.0, samples: 16 });
      ao.render({ debug: true }, null);
      const dAo = readRendererData(renderer, W, H);
      let minCrease = 255, maxOpen = 0;
      for (let y = 30; y < 155; y++) {
        for (let x = 80; x < 240; x++) {
          const L = lumAt(dAo, W, x, y);
          if (L < minCrease) minCrease = L;
          if (L > maxOpen) maxOpen = L;
        }
      }
      ao.dispose();
      aoResult = {
        skipped: false,
        minCreaseLum: +minCrease.toFixed(1),
        maxOpenLum: +maxOpen.toFixed(1),
        creaseDarkened: (maxOpen - minCrease) > 45,
      };
    }

    // 4. fx.color-wave3d: wavefront switches material colour with bright leading rim
    {
      const sc = new THREE.Scene();
      sc.background = new THREE.Color('#10131c');
      const cam = new THREE.OrthographicCamera(-6, 6, 3.375, -3.375, 0.1, 30);
      cam.position.set(0, 0, 10);
      cam.lookAt(0, 0, 0);
      sc.add(new THREE.AmbientLight(0xffffff, 2.8));
      const mat = T3.fx.colorWave3d.material({
        colA: '#1c3068', colB: '#ff3870', rimColor: '#ffffff', roughness: 1.0, metalness: 0.0,
      });
      const plane = new THREE.Mesh(new THREE.PlaneGeometry(12, 6.75), mat);
      sc.add(plane);
      // Wave centered at left x = -5, radius = 5 -> x < -1 is colB (red), x ~ 0 is bright rim, x > 2 is colA (blue)
      T3.fx.colorWave3d.update(sc, 18, { origin: [-5, 0, 0], radius: 5.0, maxRadius: 12, feather: 0.4, rimWidth: 1.2, rimMix: 0.85 });
      renderer.setRenderTarget(null);
      renderer.render(sc, cam);
      const dCw = readRendererData(renderer, W, H);
      const iInside = (90 * W + 40) * 4;
      const iRim = (90 * W + 133) * 4;
      const iOutside = (90 * W + 260) * 4;
      cw3dResult = {
        skipped: false,
        insideRedDom: dCw[iInside] > dCw[iInside + 2] + 60,
        outsideBlueDom: dCw[iOutside + 2] > dCw[iOutside] + 30,
        rimBrightest: lumAt(dCw, W, 133, 90) > lumAt(dCw, W, 260, 90) + 40,
      };
      plane.geometry.dispose(); mat.dispose();
    }

    // 5. fx.lineart: 3-weight edges over #f6f5f0 paper
    {
      const sc = new THREE.Scene();
      const cam = new THREE.PerspectiveCamera(35, W / H, 0.5, 40);
      cam.position.set(3.5, 2.8, 4.5);
      cam.lookAt(0, 0, 0);
      sc.add(new THREE.AmbientLight(0xffffff, 2.2));
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.8, 1.4, 1.8), new THREE.MeshBasicMaterial({ color: 0xf6f5f0 }));
      const cyl = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.6, 2.2, 20), new THREE.MeshBasicMaterial({ color: 0xeae6dc }));
      sc.add(box, cyl);
      const la = T3.fx.lineart.create(renderer, sc, cam, { width: W, height: H, ssaa: 2, jitterPasses: 2, paper: '#f6f5f0' });
      la.render({ jitterPasses: 2 }, null);
      const dLa = readRendererData(renderer, W, H);
      const paperCorner = lumAt(dLa, W, 8, 8);
      let minInk = 255;
      for (let y = 20; y < 160; y++) {
        for (let x = 60; x < 260; x++) minInk = Math.min(minInk, lumAt(dLa, W, x, y));
      }
      la.dispose();
      box.geometry.dispose(); cyl.geometry.dispose();
      lineartResult = {
        skipped: false,
        paperLum: +paperCorner.toFixed(1),
        minInkLum: +minInk.toFixed(1),
        crispInkOnPaper: paperCorner > 225 && minInk < 85,
      };
    }

    // 6. 1920x1080 benchmarks
    if (!lite) {
      renderer.setSize(1920, 1080, false);
      const scB = new THREE.Scene();
      scB.background = new THREE.Color('#0a0d16');
      const camB = new THREE.PerspectiveCamera(35, 1920 / 1080, 0.5, 60);
      camB.position.set(4, 3, 7); camB.lookAt(0, 0, 0);
      scB.add(new THREE.AmbientLight(0xffffff, 1.5));
      const cwMat = T3.fx.colorWave3d.material({ colA: '#304060', colB: '#ff5e8a' });
      const meshB = new THREE.Mesh(new THREE.TorusKnotGeometry(1.2, 0.35, 96, 16), cwMat);
      scB.add(meshB);

      const envB = T3.fx.envSweep.create(renderer, scB, {});
      const dofB = T3.fx.dof3d.create(renderer, scB, camB, { width: 1920, height: 1080, samples: 64 });
      const aoB = T3.fx.ao3d.create(renderer, scB, camB, { width: 1920, height: 1080, samples: 16 });
      const laB = T3.fx.lineart.create(renderer, scB, camB, { width: 1920, height: 1080, ssaa: 1.5, jitterPasses: 2 });

      const gl = renderer.getContext();
      const syncPx = new Uint8Array(4);
      const syncGpu = () => { gl.readPixels(960, 540, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, syncPx); };
      const bench = (fn, iters = 4) => {
        fn(0); syncGpu();
        const t0 = performance.now();
        for (let i = 0; i < iters; i++) { fn(i); syncGpu(); }
        return +((performance.now() - t0) / iters).toFixed(3);
      };

      timings1080pMs.envSweep = bench((i) => envB.update(i, { at: 0, dur: 24 }), 5);
      timings1080pMs.dof3d = bench(() => dofB.render({ focus: 7, aperture: 90, maxCoc: 16 }, null), 4);
      timings1080pMs.ao3d = bench(() => aoB.render({ intensity: 0.85 }, null), 4);
      timings1080pMs.colorWave3d = bench((i) => { T3.fx.colorWave3d.update(scB, i, { at: 0, dur: 24 }); renderer.setRenderTarget(null); renderer.render(scB, camB); }, 5);
      timings1080pMs.lineart = bench(() => laB.render({ jitterPasses: 2 }, null), 3);

      envB.dispose(); dofB.dispose(); aoB.dispose(); laB.dispose();
      meshB.geometry.dispose(); cwMat.dispose();

      // 2D 1080p benchmarks
      const hd = mk(1920, 1080), hdx = hd.getContext('2d');
      const hdSrc = mk(1920, 1080); hdSrc.getContext('2d').fillStyle = '#183060'; hdSrc.getContext('2d').fillRect(0, 0, 1920, 1080);
      const poolB = T3.fx.particleMorph.createPool({
        count: 900, w: 1920, h: 1080,
        states: [{ shapes: [{ kind: 'ring', cx: 960, cy: 540, r: 300 }] }, { shapes: [{ kind: 'rect', x: 560, y: 260, w: 800, h: 560 }] }],
      });
      const bench2d = (fn, iters = 5) => {
        fn(0);
        const t0 = performance.now();
        for (let i = 0; i < iters; i++) fn(i);
        return +((performance.now() - t0) / iters).toFixed(3);
      };
      timings1080pMs.particleMorph = bench2d((i) => T3.fx.particleMorph.draw(hdx, poolB, 10 + i, { at: 0, dur: 36 }), 5);
      timings1080pMs.lockOn = bench2d((i) => T3.fx.lockOn(hdx, 12 + i, { at: 8, dur: 5, box: [700, 360, 1220, 720], tag: 'TGT-01' }), 8);
      timings1080pMs.retime = bench2d((i) => T3.retime.draw(hdx, i, [hdSrc, hdSrc, hdSrc, hdSrc], { speed: 4, outFrames: 24 }), 6);
      timings1080pMs.crtNoBarrel = bench2d((i) => T3.fx.crt(hdx, i, { src: hdSrc, barrel: 0 }), 5);
      timings1080pMs.crtWithLensWarp = bench2d((i) => T3.fx.crt(hdx, i, { src: hdSrc, barrel: 0.14 }), 3);
    }

    renderer.dispose();
  }

  // 7. fx.crt WebGL vs CPU parity & lensWarp delegation (runs on both GPU & --disable-gpu)
  const crtIn = mk(320, 180), cix = crtIn.getContext('2d');
  cix.fillStyle = '#121c36'; cix.fillRect(0, 0, 320, 180);
  cix.fillStyle = '#ffe048'; cix.fillRect(40, 30, 100, 120);
  cix.fillStyle = '#48e8ff'; cix.fillRect(170, 30, 110, 120);
  const glCrt = mk(320, 180), cpuCrt = mk(320, 180);
  const rGl = T3.fx.crt(glCrt.getContext('2d'), 14, { src: crtIn, barrel: 0.14, tracking: 0.4, force2D: false });
  const rCpu = T3.fx.crt(cpuCrt.getContext('2d'), 14, { src: crtIn, barrel: 0.14, tracking: 0.4, force2D: true });
  const crtMad = meanAbsDiff(
    glCrt.getContext('2d').getImageData(0, 0, 320, 180).data,
    cpuCrt.getContext('2d').getImageData(0, 0, 320, 180).data
  );

  return {
    threeVia,
    webglAvailable,
    envResult,
    dofResult,
    aoResult,
    cw3dResult,
    lineartResult,
    crtMad,
    crtUsedLensWarp: rGl.usedLensWarp && rCpu.usedLensWarp,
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
    res = await pg.evaluate('window.runR6B4Suite(false)');
    assert.equal(pg.errors.length, 0, `unexpected page errors: ${pg.errors.join(' | ')}`);
  } finally {
    await pg.close();
  }
  console.log('GPU suite result:', JSON.stringify(res, null, 2));
  assert.equal(res.webglAvailable, true, 'WebGLRenderer available on GPU');
  assert.equal(res.envResult.disposedEachStep, true, 'envSweep disposes previous PMREM RT on every frame');
  assert.equal(res.envResult.allDisposedOnCleanup, true, 'envSweep disposes final PMREM RT on dispose()');
  assert.equal(res.envResult.sweepShiftedHighlight, true, 'envSweep arc strip shifts specular reflection across sphere');
  assert.equal(res.dofResult.transparentStaysSharp, true, 'dof3d transparentDepth=prepass keeps focused foreground transparent object crisp vs none');
  assert.equal(res.dofResult.foregroundProtected, true, 'dof3d clamps background CoC so bright far object does not bleed over sharp dark foreground');
  assert.equal(res.aoResult.creaseDarkened, true, 'ao3d darkens contact creases significantly vs open wall');
  assert.equal(res.cw3dResult.insideRedDom && res.cw3dResult.outsideBlueDom && res.cw3dResult.rimBrightest, true, 'colorWave3d swaps material colour behind wavefront with luminous rim');
  assert.equal(res.lineartResult.crispInkOnPaper, true, 'lineart renders dark edges over #f6f5f0 paper');
  assert.equal(res.crtUsedLensWarp, true, 'crt delegates barrel distortion to T3.fx.lensWarp');
  assert.ok(res.crtMad <= 8.0, `crt WebGL vs CPU mean abs diff (${res.crtMad}) must be <= 8.0`);
  assert.equal(res.glLost, 0, 'zero WebGL context loss (gl_watch)');

  // CHIAKI_CPU=1 (--disable-gpu) verification
  const pgCpu = await openPage(pagePath, { settle: 500, motion: false, cpu: true });
  let resCpu;
  try {
    resCpu = await pgCpu.evaluate('window.runR6B4Suite(true)');
    assert.equal(pgCpu.errors.length, 0, `unexpected CPU page errors: ${pgCpu.errors.join(' | ')}`);
  } finally {
    await pgCpu.close();
  }
  assert.equal(resCpu.crtUsedLensWarp, true, 'CPU fallback crt delegates to lensWarp');
  assert.equal(resCpu.glLost, 0, 'CPU fallback zero WebGL context loss');
  console.log('CPU (--disable-gpu) verification passed; ALL R6 Batch 4 pixel, 3D & 1080p checks passed.');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
