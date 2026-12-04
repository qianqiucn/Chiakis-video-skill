#!/usr/bin/env node
/**
 * dolly_page.mjs — Headless Chrome Three.js r187 driver for page camera projection.
 * Drop-in page replacement for scripts/blender/projection/dolly_scene.py, usable identically
 * in both quickcut-rank-video (ESM three_boot.mjs) and Chiaki's-video-skill (classic three.min.js).
 *
 * Usage (via run_queue.py web):
 *   node scripts/projection_page/dolly_page.mjs --eng <eng_dir> --out <out_dir>
 *     [--frames 1-23] [--passes beauty,mask] [--mblur 0.25] [--steps 8] [--grid 2]
 *     [--dust 180] [--dust-gain 1.0] [--dust-seed 7] [--glow 0.04] [--gains 1,1,...]
 *     [--res 1920x1080] [--jpg] [--cpu | --gpu]
 *
 * Output formats:
 *   Default (PNG, parity with dolly_scene.py):
 *     <out>/beauty/b_0001.png ... and <out>/mask/m_0001.png ...
 *   With --jpg (b3d page sequence format):
 *     <out>/f001.jpg ... (-q:v 2) and <out>_mask/f001.jpg ... (-q:v 2)
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { openPage, findFfmpeg } from '../_cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SK = path.resolve(HERE, '..', '..');
const TPL = path.join(SK, 'assets', 'template');
const CONVERT_PY = path.join(HERE, 'convert_rho.py');
function findVisionPython() {
  for (const env of [process.env.CHIAKI_VISION_PYTHON, process.env.VISION_PYTHON, process.env.QCRV_VISION_PYTHON]) {
    if (env && fs.existsSync(env)) return env;
  }
  return 'python';
}

// ---- Lossless 16-bit grayscale PNG decoder (exact Uint16Array for rho_plate_16.png) ----
function read16BitGrayPng(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) {
    throw new Error(`Not a valid PNG: ${filePath}`);
  }
  let pos = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idats = [];
  while (pos < buf.length) {
    const len = buf.readUInt32BE(pos);
    const type = buf.toString('ascii', pos + 4, pos + 8);
    const start = pos + 8;
    if (type === 'IHDR') {
      width = buf.readUInt32BE(start);
      height = buf.readUInt32BE(start + 4);
      bitDepth = buf[start + 8];
      colorType = buf[start + 9];
    } else if (type === 'IDAT') {
      idats.push(buf.subarray(start, start + len));
    } else if (type === 'IEND') {
      break;
    }
    pos += 12 + len;
  }
  if (bitDepth !== 16 || colorType !== 0) {
    throw new Error(`Expected 16-bit grayscale PNG, got bitDepth=${bitDepth} colorType=${colorType}: ${filePath}`);
  }
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const bpp = 2;
  const stride = width * bpp;
  const recon = Buffer.allocUnsafe(height * stride);
  const paeth = (a, b, c) => {
    const p = a + b - c;
    const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
    return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
  };
  for (let y = 0; y < height; y++) {
    const f = raw[y * (stride + 1)];
    const srcRow = y * (stride + 1) + 1;
    const dstRow = y * stride;
    for (let x = 0; x < stride; x++) {
      const v = raw[srcRow + x];
      const a = x >= bpp ? recon[dstRow + x - bpp] : 0;
      const b = y > 0 ? recon[dstRow - stride + x] : 0;
      const c = (x >= bpp && y > 0) ? recon[dstRow - stride + x - bpp] : 0;
      let out = v;
      if (f === 1) out = (v + a) & 0xff;
      else if (f === 2) out = (v + b) & 0xff;
      else if (f === 3) out = (v + ((a + b) >> 1)) & 0xff;
      else if (f === 4) out = (v + paeth(a, b, c)) & 0xff;
      recon[dstRow + x] = out;
    }
  }
  const u16 = new Uint16Array(width * height);
  for (let i = 0; i < width * height; i++) {
    u16[i] = recon.readUInt16BE(i * 2);
  }
  return { width, height, b64: Buffer.from(u16.buffer).toString('base64') };
}

function parseFrames(spec) {
  const out = [];
  for (const part of String(spec).split(',')) {
    const p = part.trim();
    if (!p) continue;
    if (p.includes('-')) {
      const [s0, s1] = p.split('-').map((x) => parseInt(x.trim(), 10));
      for (let f = s0; f <= s1; f++) out.push(f);
    } else {
      out.push(parseInt(p, 10));
    }
  }
  if (!out.length || out.some((n) => !Number.isFinite(n))) {
    throw new Error(`Invalid --frames specification: ${spec}`);
  }
  return out;
}

function parseArgs(argv) {
  const opts = {
    eng: null,
    out: null,
    frames: '1-23',
    passes: 'beauty,mask',
    mblur: 0.25,
    steps: 8,
    grid: 2,
    dust: 180,
    dustGain: 1.0,
    dustSeed: 7,
    glow: 0.04,
    gains: '1,1,1,1,1,1.3,1.19,0.775,1,1,1.3,1.3,1,0.775,0.775,1,1,1,1,1,1,1,1',
    res: '1920x1080',
    jpg: false,
    cpu: null,
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${k}`);
      return argv[++i];
    };
    if (k === '--eng') opts.eng = next();
    else if (k === '--out') opts.out = next();
    else if (k === '--frames' || k === '--frame-list') opts.frames = next();
    else if (k === '--passes') opts.passes = next();
    else if (k === '--mblur') opts.mblur = parseFloat(next());
    else if (k === '--steps') opts.steps = parseInt(next(), 10);
    else if (k === '--grid') opts.grid = parseInt(next(), 10);
    else if (k === '--dust') opts.dust = parseInt(next(), 10);
    else if (k === '--dust-gain') opts.dustGain = parseFloat(next());
    else if (k === '--dust-seed') opts.dustSeed = parseInt(next(), 10);
    else if (k === '--glow') opts.glow = parseFloat(next());
    else if (k === '--gains') opts.gains = next();
    else if (k === '--res') opts.res = next();
    else if (k === '--samples' || k === '--filter' || k === '--save-blend') next(); // Blender CLI parity
    else if (k === '--jpg') opts.jpg = true;
    else if (k === '--cpu') opts.cpu = true;
    else if (k === '--gpu') opts.cpu = false;
    else throw new Error(`Unknown flag: ${k}`);
  }
  if (!opts.eng || !opts.out) {
    throw new Error('Required: --eng <dir> --out <dir>');
  }
  return opts;
}

function ensureRho16(engDir) {
  const npy = path.join(engDir, 'rho_plate.npy');
  const png = path.join(engDir, 'rho_plate_16.png');
  const meta = path.join(engDir, 'rho_plate_meta.json');
  const needConvert = !fs.existsSync(png) || !fs.existsSync(meta) ||
    (fs.existsSync(npy) && fs.statSync(npy).mtimeMs > fs.statSync(png).mtimeMs);
  if (needConvert) {
    if (!fs.existsSync(npy)) {
      throw new Error(`Missing both rho_plate_16.png and rho_plate.npy in ${engDir}`);
    }
    const py = findVisionPython();
    const r = spawnSync(py, ['-X', 'utf8', '-I', CONVERT_PY, engDir], { encoding: 'utf8' });
    if (r.status !== 0) {
      throw new Error(`convert_rho.py failed (${r.status}): ${(r.stdout || '')} ${(r.stderr || '')}`);
    }
    if (r.stdout && r.stdout.trim()) console.log(r.stdout.trim());
  }
  const metaObj = JSON.parse(fs.readFileSync(meta, 'utf8'));
  const rho16 = read16BitGrayPng(png);
  return { meta: metaObj, rho16 };
}

function buildHostHtml(width, height) {
  const urlOf = (...segs) => pathToFileURL(path.join(TPL, ...segs)).href;
  const hasEsmBoot = fs.existsSync(path.join(TPL, 'lib', 'three_boot.mjs'));
  const hasClassicThree = fs.existsSync(path.join(TPL, 'lib', 'three', 'three.min.js'));
  let threeHead = '';
  let waitReadyJs = '';
  if (hasEsmBoot) {
    const importMap = JSON.stringify({
      imports: {
        three: urlOf('lib', 'three', 'build', 'three.module.min.js'),
        'three/addons/': urlOf('lib', 'three', 'examples', 'jsm') + '/',
      },
    });
    threeHead = `<script type="importmap">${importMap}</script>\n<script type="module" src="${urlOf('lib', 'three_boot.mjs')}"></script>`;
    waitReadyJs = `
      let tries = 0;
      while (!(window.THREE3 && window.THREE3.THREE) && tries < 200) {
        await new Promise((r) => setTimeout(r, 10));
        tries++;
      }
      if (!(window.THREE3 && window.THREE3.THREE)) throw new Error('THREE3 boot timed out');
    `;
  } else if (hasClassicThree) {
    threeHead = `<script src="${urlOf('lib', 'three', 'three.min.js')}"></script>`;
    waitReadyJs = `if (!window.THREE) throw new Error('window.THREE missing');`;
  } else {
    throw new Error(`No Three.js r187 found under ${path.join(TPL, 'lib')}`);
  }

  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>dolly_page host</title>
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #000; }
  #cv { position: fixed; left: 0; top: 0; display: block; }
</style>
<script>
window.T3 = window.T3 || {};
if (typeof window.T3.register !== 'function') window.T3.register = function () {};
if (typeof window.T3.seek !== 'function') window.T3.seek = function () {};
window.__PROJ_WARNS = [];
window.__PROJ_ERRS = [];
(function () {
  const ow = console.warn, oe = console.error;
  console.warn = function (...a) {
    window.__PROJ_WARNS.push(a.map((x) => (typeof x === 'string' ? x : String(x))).join(' '));
    return ow.apply(console, a);
  };
  console.error = function (...a) {
    window.__PROJ_ERRS.push(a.map((x) => (typeof x === 'string' ? x : String(x))).join(' '));
    return oe.apply(console, a);
  };
})();
</script>
${threeHead}
<script src="${urlOf('lib', 'project3d.js')}"></script>
</head>
<body>
<canvas id="cv" width="${width}" height="${height}"></canvas>
<script>
window.__PROJ_HOST = (function () {
  let ctrl = null;
  let glLost = 0;
  let initRenderer = '';
  const cv = document.getElementById('cv');
  cv.addEventListener('webglcontextlost', (e) => { glLost++; e.preventDefault(); });

  function getGlRenderer() {
    if (!ctrl || !ctrl.renderer) return '';
    const gl = ctrl.renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  }

  function loadImg(url) {
    if (!url) return Promise.resolve(null);
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('Failed to load image: ' + url));
      im.src = url;
    });
  }

  function b64ToU16(b64) {
    const bin = atob(b64);
    const u8 = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i);
    return new Uint16Array(u8.buffer);
  }

  async function setup(spec) {
    ${waitReadyJs}
    if (ctrl) { ctrl.dispose(); ctrl = null; }
    cv.width = spec.width;
    cv.height = spec.height;
    cv.style.width = spec.width + 'px';
    cv.style.height = spec.height + 'px';

    const [plate, win, shelfL, shelfR, subject] = await Promise.all([
      loadImg(spec.urls.plate),
      loadImg(spec.urls.win),
      loadImg(spec.urls.shelfL),
      loadImg(spec.urls.shelfR),
      loadImg(spec.urls.subject),
    ]);
    const rho16 = b64ToU16(spec.rho16.b64);

    ctrl = window.T3.three.project3d.create({
      canvas: cv,
      width: spec.width,
      height: spec.height,
      design: spec.design,
      rho16,
      rhoWidth: spec.rho16.width,
      rhoHeight: spec.rho16.height,
      rhoMin: spec.rhoMeta.min,
      rhoMax: spec.rhoMeta.max,
      textures: { plate, win, shelfL, shelfR, subject },
      mblur: spec.params.mblur,
      steps: spec.params.steps,
      grid: spec.params.grid,
      dust: spec.params.dust,
      dustGain: spec.params.dustGain,
      dustSeed: spec.params.dustSeed,
      glow: spec.params.glow,
      gains: spec.params.gains,
    });
    initRenderer = getGlRenderer();
    const T = (window.THREE && window.THREE.REVISION) ? window.THREE : window.THREE3.THREE;
    return {
      rev: T ? T.REVISION : '?',
      threeMode: (window.THREE && window.THREE.WebGLRenderer) ? 'classic' : 'esm',
      glRenderer: initRenderer,
      glLost,
      info: ctrl.info,
    };
  }

  function draw(frame1, mode) {
    const r = ctrl.renderFrame(frame1, mode);
    const gl = ctrl.renderer.getContext();
    gl.finish();
    return Object.assign(r, { glLost, curRenderer: getGlRenderer(), lostNow: gl.isContextLost() });
  }

  function status() {
    return {
      warns: window.__PROJ_WARNS.slice(),
      errs: window.__PROJ_ERRS.slice(),
      glLost,
      initRenderer,
      curRenderer: getGlRenderer(),
    };
  }

  return { setup, draw, status };
})();
window.T3_READY = true;
</script>
</body>
</html>`;
}

function startJpgPipe(ffmpegBin, outDir, vfArgs, startNum = 1) {
  fs.mkdirSync(outDir, { recursive: true });
  const args = [
    '-hide_banner', '-loglevel', 'error', '-y',
    '-f', 'image2pipe', '-vcodec', 'png', '-i', '-',
    ...vfArgs,
    '-start_number', String(startNum),
    path.join(outDir, 'f%03d.jpg'),
  ];
  const proc = spawn(ffmpegBin, args, { stdio: ['pipe', 'ignore', 'pipe'] });
  let stderr = '';
  proc.stderr.on('data', (d) => { stderr += d.toString('utf8'); });
  const done = new Promise((res, rej) => {
    proc.on('error', rej);
    proc.on('exit', (code) => {
      if (code === 0) res();
      else rej(new Error(`ffmpeg exited ${code}: ${stderr.trim()}`));
    });
  });
  return {
    async writePng(buf) {
      if (!proc.stdin.write(buf)) {
        await new Promise((r) => proc.stdin.once('drain', r));
      }
    },
    async finish() {
      proc.stdin.end();
      await done;
    },
  };
}

async function main() {
  const t0 = Date.now();
  const opts = parseArgs(process.argv.slice(2));
  const engDir = path.resolve(opts.eng);
  const outDir = path.resolve(opts.out);
  const [width, height] = opts.res.toLowerCase().split('x').map((x) => parseInt(x, 10));
  const frames = parseFrames(opts.frames);
  const passes = opts.passes.split(',').map((s) => s.trim()).filter(Boolean);

  const designPath = path.join(engDir, 'design.json');
  if (!fs.existsSync(designPath)) throw new Error(`Missing design.json in ${engDir}`);
  const design = JSON.parse(fs.readFileSync(designPath, 'utf8'));
  const { meta: rhoMeta, rho16 } = ensureRho16(engDir);

  const optFile = (...names) => {
    for (const nm of names) {
      const p = path.join(engDir, nm);
      if (fs.existsSync(p)) return pathToFileURL(p).href;
    }
    return null;
  };
  const urls = {
    plate: optFile('tex_plate.png'),
    win: optFile('tex_win.png'),
    shelfL: optFile('tex_shelfL.png'),
    shelfR: optFile('tex_shelfR.png'),
    subject: optFile('tex_subject.png', 'tex_girl.png'),
  };
  if (!urls.plate) throw new Error(`Missing tex_plate.png in ${engDir}`);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'page-proj-'));
  const hostFile = path.join(tmpDir, 'host.html');
  fs.writeFileSync(hostFile, buildHostHtml(width, height), 'utf8');

  const ffmpegBin = opts.jpg ? findFfmpeg() : null;
  let pg = null;
  try {
    pg = await openPage(hostFile, {
      width,
      height,
      settle: 200,
      motion: false,
      cpu: opts.cpu,
      callTimeout: 60000,
    });
    if (!pg.ready) throw new Error('dolly_page host did not reach T3_READY');

    const setupSpec = {
      width,
      height,
      design,
      rhoMeta,
      rho16,
      urls,
      params: {
        mblur: opts.mblur,
        steps: opts.steps,
        grid: opts.grid,
        dust: opts.dust,
        dustGain: opts.dustGain,
        dustSeed: opts.dustSeed,
        glow: opts.glow,
        gains: opts.gains,
      },
    };
    const setupRes = await pg.evaluate(`window.__PROJ_HOST.setup(${JSON.stringify(setupSpec)})`, 60000);
    if (!setupRes || !setupRes.info) throw new Error(`setup failed: ${pg.errors.join(' | ')}`);
    const initRenderer = setupRes.glRenderer;
    const clip = { x: 0, y: 0, width, height, scale: 1 };
    const sequentialFrom1 = frames.every((f, idx) => f === idx + 1);

    for (const ps of passes) {
      const isMask = ps === 'mask';
      let dir = null;
      let jpgPipe = null;
      if (opts.jpg && sequentialFrom1) {
        dir = isMask ? `${outDir}_mask` : outDir;
        jpgPipe = startJpgPipe(ffmpegBin, dir, ['-q:v', '2'], 1);
      } else {
        dir = path.join(outDir, ps);
        fs.mkdirSync(dir, { recursive: true });
      }
      const tt = [];
      for (const n of frames) {
        const tf0 = Date.now();
        const st = await pg.evaluate(`window.__PROJ_HOST.draw(${n}, ${JSON.stringify(ps)})`, 60000);
        if (!st || st.lostNow || st.glLost > 0 || st.curRenderer !== initRenderer) {
          throw new Error(`WebGL raster drift/loss at ${ps} f${n}: ${JSON.stringify(st)}`);
        }
        await pg.evaluate('new Promise(r => requestAnimationFrame(() => r(1)))', 15000);
        const cap = await pg.send('Page.captureScreenshot', { format: 'png', clip }, 60000);
        const buf = Buffer.from(cap.data, 'base64');
        if (jpgPipe) {
          await jpgPipe.writePng(buf);
        } else {
          const prefix = ps[0];
          fs.writeFileSync(path.join(dir, `${prefix}_${String(n).padStart(4, '0')}.png`), buf);
        }
        const dt = (Date.now() - tf0) / 1000;
        tt.push(dt);
        console.log(`${ps} frame ${n} cam_y ${st.camY.toFixed(4)} gain ${st.wgain.toFixed(3)} ${dt.toFixed(2)}s`);
      }
      if (jpgPipe) await jpgPipe.finish();
      const total = tt.reduce((a, b) => a + b, 0);
      console.log(`PASS ${ps}: ${frames.length} frames, first ${tt[0].toFixed(2)}s, avg ${(total / frames.length).toFixed(2)}s, total ${total.toFixed(2)}s -> ${dir}`);
    }

    const st = await pg.evaluate('window.__PROJ_HOST.status()', 15000);
    if (st.warns.length || st.errs.length || pg.errors.length || pg.renderErrors.length) {
      throw new Error(`Console/render errors: warns=${JSON.stringify(st.warns)} errs=${JSON.stringify(st.errs)} cdp=${JSON.stringify(pg.errors)}`);
    }
    const wall = (Date.now() - t0) / 1000;
    console.log(
      `PROJECTION engine=page three=r${setupRes.rev}(${setupRes.threeMode}) device="${pg.cpu ? 'CPU' : 'GPU'} (${initRenderer})" ` +
      `plate=${setupRes.info.plateVerts}v/${setupRes.info.plateQuads}q subframes=${setupRes.info.subframes} total=${wall.toFixed(2)}s`
    );
  } finally {
    if (pg) await pg.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error('dolly_page.mjs FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
