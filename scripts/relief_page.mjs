#!/usr/bin/env node
// scripts/relief_page.mjs — Headless Chrome + Three.js r187 depth-relief renderer (Chiaki classic global THREE).
//
// Usage (run through scripts/run_queue.py web):
//   python -X utf8 -I <skill>/scripts/run_queue.py web --lane <who> -- \
//     node <skill>/scripts/relief_page.mjs --image K.png --depth K_depth_soft.png --out <out_dir>/K --frames 30 \
//       [--fps 24] [--push 0.35] [--truck 0.12] [--strength 0.35] [--dof 0] [--orbit 0] [--crane 0] \
//       [--target-uv 0.5,0.5] [--target-depth auto] [--overscan 1.15] [--subdiv 10] [--res 1920x1080] [--samples 32] \
//       [--mask K_mask.png --mask-out <out_dir>/K_mask] [--jpg] [--frame-list 1,15,30] [--cpu]
//
// Batch mode (one Chrome session for multiple relief jobs; renders color + mask in the same pass):
//   python -X utf8 -I <skill>/scripts/run_queue.py web --lane relief -- \
//     node <skill>/scripts/relief_page.mjs --batch work/page_relief_batch.json [--cpu]
//
// Determinism & raster-path rules:
//   - Single Chrome process per invocation/batch; verifies WebGL renderer string & zero context loss
//     before and after every job (never falls back GPU -> CPU mid-sequence).
//   - Fails non-zero on any console warning, console error, uncaught exception, or WebGL context loss.
//   - Supports 8-bit and lossless 16-bit grayscale depth PNGs.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { spawn } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..');
const TPL = path.join(SKILL, 'assets', 'template');
const { openPage, findFfmpeg } = await import(pathToFileURL(path.join(HERE, '_cdp.mjs')).href);

// ---- Minimal lossless PNG 16-bit grayscale detector/decoder (Node built-in zlib only) ----
function paeth(a, b, c) {
  const p = a + b - c;
  const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
  return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
}

function read16BitDepthPngIfNeeded(filePath) {
  const buf = fs.readFileSync(filePath);
  if (buf.length < 33 || buf.readUInt32BE(0) !== 0x89504e47) return null;
  let off = 8;
  let width = 0, height = 0, bitDepth = 0, colorType = 0;
  const idats = [];
  while (off + 12 <= buf.length) {
    const len = buf.readUInt32BE(off);
    const type = buf.toString('ascii', off + 4, off + 8);
    const data = buf.subarray(off + 8, off + 8 + len);
    if (type === 'IHDR') {
      width = data.readUInt32BE(0);
      height = data.readUInt32BE(4);
      bitDepth = data[8];
      colorType = data[9];
      if (bitDepth !== 16) return null; // 8-bit PNG loads losslessly through browser Image
    } else if (type === 'IDAT') {
      idats.push(data);
    } else if (type === 'IEND') {
      break;
    }
    off += 12 + len;
  }
  if (bitDepth !== 16 || !width || !height) return null;
  const ch = colorType === 0 ? 1 : colorType === 2 ? 3 : colorType === 4 ? 2 : colorType === 6 ? 4 : 0;
  if (!ch) return null;
  const bpp = ch * 2;
  const stride = width * bpp;
  const raw = zlib.inflateSync(Buffer.concat(idats));
  const recon = Buffer.alloc(height * stride);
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
    u16[i] = recon.readUInt16BE(i * bpp);
  }
  return {
    width,
    height,
    b64: Buffer.from(u16.buffer).toString('base64'),
  };
}

// ---- CLI parser ----
function parseArgs(argv) {
  const opts = {
    batch: null,
    image: null,
    depth: null,
    out: null,
    mask: null,
    maskOut: null,
    frames: 48,
    fps: 24,
    push: null,
    truck: 0.12,
    strength: 0.35,
    dof: 0.0,
    orbit: 0.0,
    crane: 0.0,
    targetUv: '0.5,0.5',
    targetDepth: 'auto',
    overscan: 1.15,
    subdiv: 8,
    res: '1920x1080',
    samples: 32,
    jpg: false,
    frameList: null,
    cpu: null,
    engine: 'page', // accepted for CLI parity with depth_relief.py
  };
  for (let i = 0; i < argv.length; i++) {
    const k = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`Missing value for ${k}`);
      return argv[++i];
    };
    if (k === '--batch') opts.batch = next();
    else if (k === '--image') opts.image = next();
    else if (k === '--depth') opts.depth = next();
    else if (k === '--out') opts.out = next();
    else if (k === '--mask') opts.mask = next();
    else if (k === '--mask-out') opts.maskOut = next();
    else if (k === '--frames') opts.frames = parseInt(next(), 10);
    else if (k === '--fps') opts.fps = parseInt(next(), 10);
    else if (k === '--push') opts.push = parseFloat(next());
    else if (k === '--truck') opts.truck = parseFloat(next());
    else if (k === '--strength') opts.strength = parseFloat(next());
    else if (k === '--dof') opts.dof = parseFloat(next());
    else if (k === '--orbit') opts.orbit = parseFloat(next());
    else if (k === '--crane') opts.crane = parseFloat(next());
    else if (k === '--target-uv') opts.targetUv = next();
    else if (k === '--target-depth') opts.targetDepth = next();
    else if (k === '--overscan') opts.overscan = parseFloat(next());
    else if (k === '--subdiv') opts.subdiv = parseInt(next(), 10);
    else if (k === '--res') opts.res = next();
    else if (k === '--samples') opts.samples = parseInt(next(), 10);
    else if (k === '--engine') opts.engine = next();
    else if (k === '--jpg') opts.jpg = true;
    else if (k === '--frame-list') opts.frameList = next().split(',').map((s) => parseInt(s.trim(), 10)).filter((n) => Number.isFinite(n) && n >= 1);
    else if (k === '--cpu') opts.cpu = true;
    else if (k === '--gpu') opts.cpu = false;
    else throw new Error(`Unknown flag: ${k}`);
  }
  return opts;
}

function parseRes(res) {
  const parts = String(res || '1920x1080').toLowerCase().split('x');
  const w = parseInt(parts[0], 10) || 1920;
  const h = parseInt(parts[1], 10) || 1080;
  return [w, h];
}

function buildHostHtml(width, height) {
  const urlOf = (...segs) => pathToFileURL(path.join(TPL, ...segs)).href;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>relief_page host</title>
<style>
  html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #000; }
  #cv { position: fixed; left: 0; top: 0; display: block; }
  #wrap, #bar { display: none; }
</style>
<script>
window.__RELIEF_WARNS = [];
window.__RELIEF_ERRS = [];
(function () {
  const ow = console.warn, oe = console.error;
  console.warn = function (...a) {
    window.__RELIEF_WARNS.push(a.map((x) => (typeof x === 'string' ? x : String(x))).join(' '));
    return ow.apply(console, a);
  };
  console.error = function (...a) {
    window.__RELIEF_ERRS.push(a.map((x) => (typeof x === 'string' ? x : String(x))).join(' '));
    return oe.apply(console, a);
  };
})();
window.T3_CONFIG = { fps: 24, start: 0, end: 1 };
</script>
</head>
<body>
<div id="wrap"><div id="stage"></div></div>
<div id="bar"><button id="t3-play">Play</button><input id="t3-seek" type="range"><span id="t3-time"></span></div>
<canvas id="cv" width="${width}" height="${height}" style="width:${width}px;height:${height}px"></canvas>
<script src="${urlOf('engine.js')}"></script>
<script src="${urlOf('lib', 'three', 'three.min.js')}"></script>
<script src="${urlOf('lib', 'relief3d.js')}"></script>
<script>
T3.register({ id: 'relief_host', start: 0, end: 1, z: 1, init() {}, render() {} });
window.__RELIEF_HOST = (function () {
  let ctrl = null;
  let glLost = 0;
  let initRenderer = '';
  const cv = document.getElementById('cv');
  cv.addEventListener('webglcontextlost', () => { glLost++; }, false);

  function loadImg(url) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('loadImg failed: ' + url));
      im.src = url;
    });
  }

  function decodeU16B64(b64, width, height) {
    const bin = atob(b64);
    const bytes = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
    const u16 = new Uint16Array(bytes.buffer);
    const out = new Float32Array(u16.length);
    for (let i = 0; i < u16.length; i++) out[i] = u16[i] / 65535.0;
    return { data: out, width, height };
  }

  function getGlRenderer() {
    if (!ctrl) return '';
    const gl = ctrl.renderer.getContext();
    const dbg = gl.getExtension('WEBGL_debug_renderer_info');
    return dbg ? String(gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL)) : String(gl.getParameter(gl.RENDERER));
  }

  async function setupJob(spec) {
    const W = spec.width || 1920;
    const H = spec.height || 1080;
    cv.style.width = W + 'px';
    cv.style.height = H + 'px';
    if (!ctrl) {
      ctrl = T3.three.relief3d.create({ width: W, height: H, canvas: cv });
      initRenderer = getGlRenderer();
    } else {
      ctrl.setSize(W, H);
    }
    const [colorImage, depthImage, maskImage] = await Promise.all([
      loadImg(spec.imageUrl),
      spec.depth16 ? Promise.resolve(null) : loadImg(spec.depthUrl),
      spec.maskUrl ? loadImg(spec.maskUrl) : Promise.resolve(null),
    ]);
    const depthData = spec.depth16
      ? decodeU16B64(spec.depth16.b64, spec.depth16.width, spec.depth16.height)
      : null;
    ctrl.setAssets({ colorImage, depthImage, depthData, maskImage });
    ctrl.setParams(spec.params);
    return {
      info: ctrl.getInfo(),
      glRenderer: getGlRenderer(),
      initRenderer,
      glLost,
      rev: window.THREE ? window.THREE.REVISION : null,
    };
  }

  function draw(frame1, mode) {
    ctrl.renderFrame(frame1, mode);
    const gl = ctrl.renderer.getContext();
    gl.finish();
    return { glLost, curRenderer: getGlRenderer(), lostNow: gl.isContextLost() };
  }

  function status() {
    return {
      warns: window.__RELIEF_WARNS.slice(),
      errs: window.__RELIEF_ERRS.slice(),
      glLost,
      initRenderer,
      curRenderer: getGlRenderer(),
    };
  }

  return { setupJob, draw, status };
})();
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
  async function writePng(buf) {
    if (!proc.stdin.write(buf)) {
      await new Promise((r) => proc.stdin.once('drain', r));
    }
  }
  async function finish() {
    proc.stdin.end();
    await done;
  }
  return { writePng, finish };
}

function normalizeJob(raw) {
  const [width, height] = parseRes(raw.res || '1920x1080');
  const frames = Math.max(1, parseInt(raw.frames ?? 30, 10));
  const frameList = Array.isArray(raw.frameList) && raw.frameList.length
    ? raw.frameList
    : Array.from({ length: frames }, (_, i) => i + 1);
  return {
    id: raw.id || path.basename(raw.out || 'relief'),
    image: path.resolve(raw.image),
    depth: path.resolve(raw.depth),
    out: path.resolve(raw.out),
    mask: raw.mask ? path.resolve(raw.mask) : null,
    maskOut: raw.maskOut || raw.mask_out ? path.resolve(raw.maskOut || raw.mask_out) : null,
    jpg: !!raw.jpg,
    width,
    height,
    frames,
    frameList,
    params: {
      frames,
      push: raw.push === undefined ? null : raw.push,
      truck: raw.truck == null ? 0.12 : Number(raw.truck),
      strength: raw.strength == null ? 0.35 : Number(raw.strength),
      dof: raw.dof == null ? 0.0 : Number(raw.dof),
      orbit: raw.orbit == null ? 0.0 : Number(raw.orbit),
      crane: raw.crane == null ? 0.0 : Number(raw.crane),
      target_uv: raw.target_uv ?? raw.targetUv ?? '0.5,0.5',
      target_depth: raw.target_depth ?? raw.targetDepth ?? 'auto',
      overscan: raw.overscan == null ? 1.15 : Number(raw.overscan),
      subdiv: raw.subdiv == null ? 10 : parseInt(raw.subdiv, 10),
      samples: raw.samples == null ? 32 : parseInt(raw.samples, 10),
    },
  };
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  let jobs = [];
  if (opts.batch) {
    const raw = JSON.parse(fs.readFileSync(opts.batch, 'utf8'));
    const list = Array.isArray(raw) ? raw : raw.jobs;
    if (!Array.isArray(list) || !list.length) throw new Error('Batch file has no jobs');
    jobs = list.map(normalizeJob);
  } else {
    if (!opts.image || !opts.depth || !opts.out) {
      throw new Error('Required: --image, --depth, --out (or --batch <file>)');
    }
    jobs = [normalizeJob({
      image: opts.image,
      depth: opts.depth,
      out: opts.out,
      mask: opts.mask,
      maskOut: opts.maskOut,
      jpg: opts.jpg,
      res: opts.res,
      frames: opts.frames,
      frameList: opts.frameList,
      push: opts.push,
      truck: opts.truck,
      strength: opts.strength,
      dof: opts.dof,
      orbit: opts.orbit,
      crane: opts.crane,
      target_uv: opts.targetUv,
      target_depth: opts.targetDepth,
      overscan: opts.overscan,
      subdiv: opts.subdiv,
      samples: opts.samples,
    })];
  }

  const maxW = Math.max(...jobs.map((j) => j.width));
  const maxH = Math.max(...jobs.map((j) => j.height));
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chiaki-relief-page-'));
  const hostFile = path.join(tmpDir, 'host.html');
  fs.writeFileSync(hostFile, buildHostHtml(maxW, maxH), 'utf8');

  const ffmpegBin = findFfmpeg();
  const tAll0 = Date.now();
  let pg = null;
  let initialRenderer = '';

  try {
    pg = await openPage(hostFile, {
      width: maxW,
      height: maxH,
      settle: 200,
      motion: false,
      cpu: opts.cpu,
      callTimeout: 60000,
    });
    if (!pg.ready) throw new Error('relief_page host did not reach T3_READY');

    for (const job of jobs) {
      const tJob0 = Date.now();
      const depth16 = read16BitDepthPngIfNeeded(job.depth);
      if (job.width !== maxW || job.height !== maxH) {
        await pg.send('Emulation.setDeviceMetricsOverride', {
          width: job.width, height: job.height, deviceScaleFactor: 1, mobile: false,
        });
      }
      const spec = {
        width: job.width,
        height: job.height,
        imageUrl: pathToFileURL(job.image).href,
        depthUrl: pathToFileURL(job.depth).href,
        depth16,
        maskUrl: job.mask ? pathToFileURL(job.mask).href : null,
        params: job.params,
      };
      const setup = await pg.evaluate(`window.__RELIEF_HOST.setupJob(${JSON.stringify(spec)})`, 60000);
      if (!setup || !setup.info) throw new Error(`setupJob failed for ${job.id}: ${pg.errors.join(' | ')}`);
      if (!initialRenderer) initialRenderer = setup.glRenderer;
      if (setup.glLost > 0 || setup.glRenderer !== initialRenderer) {
        throw new Error(`Raster path changed or WebGL context lost for ${job.id}: init=${initialRenderer} cur=${setup.glRenderer} lost=${setup.glLost}`);
      }

      fs.mkdirSync(job.out, { recursive: true });
      const doMask = !!(job.mask && job.maskOut);
      if (doMask) fs.mkdirSync(job.maskOut, { recursive: true });

      const sequentialFrom1 = job.frameList.length === job.frames && job.frameList.every((f, idx) => f === idx + 1);
      const useJpgPipe = job.jpg && sequentialFrom1;
      const colorPipe = useJpgPipe ? startJpgPipe(ffmpegBin, job.out, ['-q:v', '2'], 1) : null;
      const maskPipe = (useJpgPipe && doMask) ? startJpgPipe(ffmpegBin, job.maskOut, ['-vf', 'format=gray', '-q:v', '3'], 1) : null;

      const clip = { x: 0, y: 0, width: job.width, height: job.height, scale: 1 };
      const frameTimes = [];

      for (const f of job.frameList) {
        const tf0 = Date.now();
        // Color pass
        const stC = await pg.evaluate(`window.__RELIEF_HOST.draw(${f}, 'color')`, 60000);
        if (!stC || stC.lostNow || stC.glLost > 0 || stC.curRenderer !== initialRenderer) {
          throw new Error(`WebGL raster drift/loss at ${job.id} f${f} (color): ${JSON.stringify(stC)}`);
        }
        await pg.evaluate('new Promise(r => requestAnimationFrame(() => r(1)))', 15000);
        const capC = await pg.send('Page.captureScreenshot', { format: 'png', clip }, 60000);
        const bufC = Buffer.from(capC.data, 'base64');
        if (colorPipe) {
          await colorPipe.writePng(bufC);
        } else {
          fs.writeFileSync(path.join(job.out, `f${String(f).padStart(3, '0')}.png`), bufC);
        }

        // Mask pass in the exact same browser pass (same geometry, same camera, same DOF)
        if (doMask) {
          const stM = await pg.evaluate(`window.__RELIEF_HOST.draw(${f}, 'mask')`, 60000);
          if (!stM || stM.lostNow || stM.glLost > 0 || stM.curRenderer !== initialRenderer) {
            throw new Error(`WebGL raster drift/loss at ${job.id} f${f} (mask): ${JSON.stringify(stM)}`);
          }
          await pg.evaluate('new Promise(r => requestAnimationFrame(() => r(1)))', 15000);
          const capM = await pg.send('Page.captureScreenshot', { format: 'png', clip }, 60000);
          const bufM = Buffer.from(capM.data, 'base64');
          if (maskPipe) {
            await maskPipe.writePng(bufM);
          } else {
            fs.writeFileSync(path.join(job.maskOut, `f${String(f).padStart(3, '0')}.png`), bufM);
          }
        }
        frameTimes.push((Date.now() - tf0) / 1000);
      }

      if (colorPipe) await colorPipe.finish();
      if (maskPipe) await maskPipe.finish();

      const st = await pg.evaluate('window.__RELIEF_HOST.status()', 15000);
      if (st.warns.length || st.errs.length || pg.errors.length || pg.renderErrors.length) {
        throw new Error(
          `Console/render issues on ${job.id}: warns=${JSON.stringify(st.warns)} errs=${JSON.stringify(st.errs)} cdpErrs=${JSON.stringify(pg.errors)}`
        );
      }

      const dtJob = (Date.now() - tJob0) / 1000;
      const firstT = frameTimes[0] || 0;
      const avgRest = frameTimes.length > 1
        ? frameTimes.slice(1).reduce((a, b) => a + b, 0) / (frameTimes.length - 1)
        : firstT;
      const piv = setup.info.pivotBlender;
      if (Math.abs(job.params.orbit) > 1e-9 || Math.abs(job.params.crane) > 1e-9) {
        console.log(
          `ORBIT ${job.params.orbit} deg CRANE ${job.params.crane} deg around (${piv[0].toFixed(3)}, ${piv[1].toFixed(3)}, ${piv[2].toFixed(3)}) ` +
          `depth ${setup.info.targetDepth.toFixed(2)}, push ${setup.info.push}`
        );
      }
      console.log(
        `RELIEF engine=page three=r${setup.rev} device="${pg.cpu ? 'CPU' : 'GPU'} (${initialRenderer})" ` +
        `${job.width}x${job.height} frames=${job.frameList.length}${doMask ? '+mask' : ''} ` +
        `samples=${setup.info.samples} subdiv=${job.params.subdiv} first=${firstT.toFixed(2)}s avg_rest=${avgRest.toFixed(2)}s ` +
        `total=${dtJob.toFixed(2)}s -> ${job.out}`
      );
    }

    if (jobs.length > 1) {
      const dtAll = (Date.now() - tAll0) / 1000;
      console.log(`RELIEF_BATCH jobs=${jobs.length} total=${dtAll.toFixed(2)}s device="${pg.cpu ? 'CPU' : 'GPU'} (${initialRenderer})"`);
    }
  } finally {
    if (pg) await pg.close();
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

main().catch((err) => {
  console.error('relief_page.mjs FAILED:', err && err.stack ? err.stack : err);
  process.exit(1);
});
