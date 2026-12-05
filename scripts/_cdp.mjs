// Shared helper: one persistent headless Chrome page, driven over the DevTools protocol.
// The page is loaded ONCE; each frame is just T3.seek(t) + a screenshot — no browser restart,
// no reload, no image re-decoding (the old per-frame `chrome --screenshot` launched Chrome
// for every single frame). Needs Node ≥ 22 (global fetch + WebSocket).
//
// Render errors. A segment's render(t) runs inside T3.seek, which the tools call through Runtime.evaluate; Chrome
// returns an exception thrown there in the evaluate reply, NOT as a Runtime.exceptionThrown event, so this helper
// used to drop it, and the frame came out with the broken layer half drawn and every layer above it (higher z)
// left as it was on the previous frame. Now a hook installed before the page's own scripts wraps each segment given
// to T3.register: a throw from its init or render is recorded with the segment id, the frame and file:line, then
// re-thrown, so the page behaves exactly as in the browser. Every seek the helper makes collects them:
//   pg.renderErrors  every record {seg, phase, frame, msg, where}
//   pg.errors        page errors (uncaught exceptions, console.error, a failed evaluate) plus ONE line per kind of
//                    render error, so any caller that prints pg.errors shows it
//   errorReport([pg, …]) / reportLines(rep)  the grouped report snap / render_fast / qa print (frames as runs)
//   pg.scan(f0, f1, fps)  seeks every frame without screenshots (qa.mjs --errors-only, or with --draft)
//
// Motion line (references/motion-library.md «Setup»). After the settle, every page that runs the T3 engine prints ONE
// line per process (render_fast's workers share it): strict or legacy, whether GSAP and T3.EZ are loaded, the static
// lint's FAIL / WARN / NOTE counts (WARN only when there is one; scripts/motion_lint.mjs, no browser, ~10 ms) and the
// command for the full check, e.g.
//   motion: strict page, GSAP ok, lint 0 fail / 2 notes (node <skill>/scripts/motion_lint.mjs …\web\index.html)
// It only prints: it is never a render or page error and changes no exit code (snap.mjs and render_fast.mjs exit as
// before); qa.mjs is the tool that fails on a FAIL (it passes motion: false and prints its own lint). pg.motion holds
// { res, rt, line } (null on a page without the engine, or with motion: false). If motion_lint.mjs is missing or throws,
// the line says so and the page works as before.
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { fileURLToPath } from 'node:url';

import { spawnSync } from 'node:child_process';

function detectChrome() {
  for (const env of [process.env.CHIAKI_CHROME, process.env.CHROME_PATH, process.env.QCRV_CHROME]) {
    if (env && fs.existsSync(env)) return env;
  }
  const candidates = process.platform === 'win32'
    ? [
        'C:/Program Files/Google/Chrome/Application/chrome.exe',
        'C:/Program Files (x86)/Google/Chrome/Application/chrome.exe',
        path.join(process.env.LOCALAPPDATA || '', 'Google/Chrome/Application/chrome.exe'),
        'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
        'C:/Program Files/Microsoft/Edge/Application/msedge.exe',
      ]
    : process.platform === 'darwin'
    ? [
        '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
        '/Applications/Chromium.app/Contents/MacOS/Chromium',
        '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
      ]
    : ['/usr/bin/google-chrome', '/usr/bin/google-chrome-stable', '/usr/bin/chromium', '/usr/bin/chromium-browser'];
  for (const p of candidates) if (p && fs.existsSync(p)) return p;
  for (const bin of ['google-chrome', 'chromium', 'chromium-browser', 'chrome']) {
    const r = spawnSync(process.platform === 'win32' ? 'where' : 'which', [bin], { encoding: 'utf8' });
    const hit = (r.stdout || '').split(/\r?\n/).map((s) => s.trim()).find((s) => s && fs.existsSync(s));
    if (hit) return hit;
  }
  return candidates[0];
}

export const CHROME = detectChrome();
export const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

let _ffCache = null;
export function findFfmpeg() {
  if (_ffCache) return _ffCache;
  for (const env of [process.env.CHIAKI_FFMPEG, process.env.FFMPEG_PATH, process.env.QCRV_FFMPEG]) {
    if (env && fs.existsSync(env)) return (_ffCache = env);
  }
  const probe = spawnSync(process.platform === 'win32' ? 'where' : 'which', ['ffmpeg'], { encoding: 'utf8' });
  const inPath = (probe.stdout || '').split(/\r?\n/).map((s) => s.trim()).find((s) => s && fs.existsSync(s));
  if (inPath) return (_ffCache = inPath);
  // the Python the skill's packages were installed into, as setup_env.py recorded it: a shell that has not
  // activated that venv still finds the ffmpeg that came with imageio-ffmpeg
  let rec = {}; try { rec = JSON.parse(fs.readFileSync(path.join(os.homedir(), '.chiaki-studio', 'env.json'), 'utf8')) || {}; } catch { /* no record */ }
  if (rec.ffmpeg && fs.existsSync(rec.ffmpeg)) return (_ffCache = rec.ffmpeg);
  for (const py of [rec.python, ...(process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'])].filter(Boolean)) {
    const r = spawnSync(py, ['-c', 'import imageio_ffmpeg; print(imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' });
    const hit = (r.stdout || '').trim();
    if (r.status === 0 && hit && fs.existsSync(hit)) return (_ffCache = hit);
  }
  return (_ffCache = 'ffmpeg');
}

// Whether this ffmpeg can really encode with these video options on this computer. `ffmpeg -encoders` lists what the
// build contains, not what the hardware runs: the ffmpeg that comes with imageio-ffmpeg lists h264_nvenc and
// hevc_nvenc on a computer with no NVIDIA card, and every encode with them then fails. One black frame encoded to
// null answers it (a fraction of a second); the answer is kept for the run.
const _encCache = new Map();
export function encoderWorks(ff, videoArgs) {
  const key = [ff, ...videoArgs].join('\u0000');
  if (!_encCache.has(key)) {
    const r = spawnSync(ff, ['-hide_banner', '-loglevel', 'error', '-f', 'lavfi', '-i', 'color=c=black:s=640x360:r=24',
      '-frames:v', '1', ...videoArgs, '-f', 'null', '-'], { encoding: 'utf8', timeout: 30000 });
    _encCache.set(key, !r.error && r.status === 0);
  }
  return _encCache.get(key);
}

/** frames spec "0-100:2,410-434,600" → [0,2,…,100,410,…,434,600] */
export function parseFrames(spec) {
  const out = [];
  for (const part of String(spec).split(',')) {
    const m = /^\s*(\d+)(?:-(\d+))?(?::(\d+))?\s*$/.exec(part);
    if (!m) throw new Error('bad frame spec: ' + part);
    const a = +m[1], b = m[2] ? +m[2] : a, s = m[3] ? +m[3] : 1;
    for (let f = a; f <= b; f += s) out.push(f);
  }
  return out;
}

/** Auto-pass &rs=<scale> (F.2): when capture scale > 1 (e.g. --2k at 4/3) and query does not already specify rs=
 *  (case-sensitive, matching URLSearchParams.get('rs') in engine.js), append &rs=<scale.toFixed(7)>. When scale <= 1
 *  (720p / half-size review shots), leave query unchanged so the page stays at RS = 1 and downscaled review outputs
 *  come from the exact same 1080p render as the master. */
export function withRsQuery(query, scale) {
  const q = query == null ? '' : String(query);
  if (!(Number.isFinite(scale) && scale > 1)) return q;
  if (/(?:^|[?&])rs=/.test(q)) return q;
  return `${q}&rs=${scale.toFixed(7)}`;
}

/** render_fast's worker count: --workers (2 when missing, not a number or below 1), at most CHIAKI_MAX_WORKERS / QCRV_MAX_WORKERS (the cap
 *  run_queue.py sets for one web slot; ignored unless >= 1); never below 1, so a render always has a worker */
export function workerCount(arg, capEnv = process.env.CHIAKI_MAX_WORKERS || process.env.QCRV_MAX_WORKERS) {
  const c = Math.floor(+capEnv), cap = c >= 1 ? c : Infinity;
  const w = Math.floor(+arg), want = Number.isFinite(w) && w >= 1 ? w : 2;
  return Math.max(1, Math.min(want, cap));
}

function stripLeadingJsComments(s) {
  let i = 0;
  while (i < s.length) {
    if (/\s/.test(s[i])) { i++; continue; }
    if (s.startsWith('//', i)) {
      const nl = s.indexOf('\n', i);
      i = nl < 0 ? s.length : nl + 1;
      continue;
    }
    if (s.startsWith('/*', i)) {
      const end = s.indexOf('*/', i + 2);
      if (end < 0) throw new Error('shots.js: unterminated block comment');
      i = end + 2;
      continue;
    }
    break;
  }
  return s.slice(i);
}

/** Parse window.T3_SHOTS = <JSON>; strictly (Task J). Preserves all keys and key order. */
export function parseShotsText(raw) {
  const text = stripLeadingJsComments(String(raw ?? '').replace(/^\uFEFF/, ''));
  const m = /^(?:window\s*\.\s*)?T3_SHOTS\s*=\s*/.exec(text);
  if (!m) {
    throw new Error('shots.js 缺少 "window.T3_SHOTS = " 前缀 (missing window.T3_SHOTS assignment)');
  }
  const jsonBody = text.slice(m[0].length).trim().replace(/;\s*$/, '').trim();
  let data;
  try {
    data = JSON.parse(jsonBody);
  } catch (err) {
    throw new Error(`shots.js JSON 解析失败 (invalid JSON): ${err.message}`);
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error('shots.js 顶层必须是 JSON 对象 (top-level must be an object)');
  }
  if (!Array.isArray(data.shots)) {
    throw new Error('shots.js 缺少 "shots" 数组 (missing "shots" array)');
  }
  return data;
}

function resolveHtmlRelativeResource(relOrUrl, pageAbs, baseHref = '') {
  const clean = String(relOrUrl || '').split(/[?#]/)[0].trim();
  if (!clean) return null;
  if (/^file:\/\//i.test(clean)) return fileURLToPath(clean);
  if (path.isAbsolute(clean)) return path.resolve(clean);
  const pageDir = path.dirname(pageAbs);
  if (baseHref) {
    const bClean = String(baseHref).split(/[?#]/)[0].trim();
    if (/^file:\/\//i.test(bClean)) {
      try {
        const basePath = fileURLToPath(bClean);
        const baseDir = bClean.endsWith('/') ? basePath : path.dirname(basePath);
        const candidate = path.resolve(baseDir, clean);
        if (fs.existsSync(candidate)) return candidate;
      } catch {}
    } else if (bClean && !/^[a-z][a-z0-9+.-]*:/i.test(bClean)) {
      const baseDir = bClean.endsWith('/') ? path.resolve(pageDir, bClean) : path.dirname(path.resolve(pageDir, bClean));
      const candidate = path.resolve(baseDir, clean);
      if (fs.existsSync(candidate)) return candidate;
    }
  }
  return path.resolve(pageDir, clean);
}

/** Locate shots.js for pageFile and resolve exact shot id (Task J).
 *  Lookup order:
 *    1) explicit shotsPathOpt (if non-empty)
 *    2) <script src="...shots.js"> inside <index.html> (resolved against <base href> or page dir)
 *    3) sibling shots.js in the same directory as <index.html>
 *  Returns { shot, from, to, fps, shotsPath, data }. */
export function resolveShotFromPage(pageFile, shotId, shotsPathOpt = '') {
  const id = String(shotId ?? '').trim();
  if (!id) throw new Error('--shot 缺少镜头 id (empty shot id)');
  const pageAbs = path.resolve(pageFile);
  if (!fs.existsSync(pageAbs) || !fs.statSync(pageAbs).isFile()) {
    throw new Error(`页面文件不存在 (page not found): ${pageAbs}`);
  }

  let shotsPath = '';
  if (shotsPathOpt) {
    shotsPath = path.resolve(shotsPathOpt);
  } else {
    const html = fs.readFileSync(pageAbs, 'utf8').replace(/<!--[\s\S]*?-->/g, '');
    const baseM = /<base\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(html);
    const baseHref = baseM ? (baseM[1] ?? baseM[2] ?? '') : '';
    const scriptRe = /<script\b[^>]*\bsrc\s*=\s*(?:"([^"]*)"|'([^']*)')/gi;
    let sm;
    while ((sm = scriptRe.exec(html))) {
      const src = sm[1] ?? sm[2] ?? '';
      if (/(?:^|[\\/])shots\.js(?:[?#]|$)/i.test(src.trim())) {
        shotsPath = resolveHtmlRelativeResource(src, pageAbs, baseHref) || '';
        break;
      }
    }
    if (!shotsPath) {
      shotsPath = path.join(path.dirname(pageAbs), 'shots.js');
    }
  }

  if (!shotsPath || !fs.existsSync(shotsPath) || !fs.statSync(shotsPath).isFile()) {
    throw new Error(`找不到镜头表 shots.js (shots.js not found for --shot "${id}"): ${shotsPath || '(unknown)'}`);
  }

  const raw = fs.readFileSync(shotsPath, 'utf8');
  let data;
  try {
    data = parseShotsText(raw);
  } catch (err) {
    throw new Error(`${shotsPath}: ${err.message}`);
  }

  const shot = data.shots.find((s) => s && typeof s === 'object' && s.id === id);
  if (!shot) {
    throw new Error(`在 ${shotsPath} 中找不到镜头 "${id}" (shot "${id}" not found)`);
  }
  if (typeof shot.from !== 'number' || !Number.isInteger(shot.from) || shot.from < 0 ||
      typeof shot.to !== 'number' || !Number.isInteger(shot.to) || shot.from > shot.to) {
    throw new Error(`镜头 "${id}" 的帧范围无效 (invalid from/to: ${shot.from}..${shot.to}) in ${shotsPath}`);
  }
  const fps = data.fps != null ? Number(data.fps) : 24;
  if (!Number.isFinite(fps) || fps <= 0) {
    throw new Error(`shots.js 中的 fps 无效 (invalid fps: ${data.fps}) in ${shotsPath}`);
  }
  return { shot, from: shot.from, to: shot.to, fps, shotsPath, data };
}

// Runs in the page before any of its scripts (Page.addScriptToEvaluateOnNewDocument). Changes nothing the page does:
// every wrapped call re-throws what it caught.
function pageHook() {
  if (window.__cv) return;
  const Q = (window.__cv = { fails: [], hooked: false, seen: undefined });
  // the engine as the page sees it: window.T3, or a top-level let/const T3 (not on window, so the setter below never
  // sees it and its segments go unwrapped, but seek still works)
  const T3of = () => window.T3 || (typeof T3 !== 'undefined' ? T3 : undefined);
  const fps = () => (T3of() && T3of().FPS) || (window.T3_CONFIG && window.T3_CONFIG.fps) || 24;
  const frameOf = (t) => (typeof t === 'number' && isFinite(t) ? Math.floor(t * fps() + 1e-6) : null);
  const where = (e) => {
    for (const s of String((e && e.stack) || '').split('\n').slice(1)) {
      if (s.includes('<anonymous>')) continue;
      const m = /([^\s()]+):(\d+):(\d+)\)?\s*$/.exec(s);
      if (!m) continue;
      let f = m[1]; try { f = decodeURI(f); } catch {}
      return f.split(/[\\/]/).slice(-2).join('/') + ':' + m[2] + ':' + m[3];
    }
    return '';
  };
  const record = (e, seg, phase, t) => {
    if (Q.fails.length > 20000) return;                  // a page broken on every frame of a long film: enough said
    const msg = e && typeof e === 'object' && 'message' in e ? (e.name || 'Error') + ': ' + e.message : 'throw ' + String(e);
    Q.fails.push({ seg: String(seg), phase, frame: frameOf(t), msg, where: where(e) });
    Q.seen = e;
  };
  const wrapSeg = (s) => {
    if (!s || typeof s !== 'object') return;
    for (const k of ['init', 'render']) {
      const fn = s[k];
      if (typeof fn !== 'function' || fn.__cvWrap) continue;
      const w = function (t) {
        try { return fn.apply(this, arguments); }
        catch (e) { if (e !== Q.seen) record(e, s.id == null ? '?' : s.id, k, k === 'render' ? t : null); throw e; }
      };
      w.__cvWrap = 1;
      try { s[k] = w; } catch {}
    }
  };
  const hookT3 = (x) => {
    if (!x || typeof x !== 'object' || typeof x.register !== 'function' || x.register.__cvWrap) return;
    const reg = x.register;
    const r = function (s) { wrapSeg(s); return reg.apply(this, arguments); };
    r.__cvWrap = 1;
    try { x.register = r; Q.hooked = true; } catch {}
  };
  let v;
  try { Object.defineProperty(window, 'T3', { configurable: true, enumerable: true, get() { return v; }, set(x) { v = x; hookT3(x); } }); } catch {}
  Q.seek = (t) => {
    Q.seen = undefined;
    try { T3of().seek(t); } catch (e) { if (e !== Q.seen) record(e, '(engine)', 'seek', t); }
    Q.seen = undefined;
  };
  Q.drain = () => Q.fails.splice(0);
  Q.scan = (f0, f1, rate) => { for (let f = f0; f <= f1; f++) Q.seek((f + 0.5) / rate); return Q.drain(); };

  if (!window.__T3_GL) {
    const G = (window.__T3_GL = { lost: 0, restored: 0, deliberate: 0, last: null });
    const delib = new WeakSet();
    const wrapGlProto = (Ctor) => {
      const p = Ctor && Ctor.prototype;
      if (!p || typeof p.getExtension !== 'function' || p.getExtension.__cvGl) return;
      const origExt = p.getExtension;
      const getExt = function (name) {
        const ext = origExt.apply(this, arguments);
        if (ext && typeof name === 'string' && name.toLowerCase() === 'webgl_lose_context' && typeof ext.loseContext === 'function' && !ext.loseContext.__cvGl) {
          const ctx = this;
          const origLose = ext.loseContext;
          const lose = function () {
            if (ctx && ctx.canvas) delib.add(ctx.canvas);
            return origLose.apply(this, arguments);
          };
          lose.__cvGl = 1;
          try { Object.defineProperty(ext, 'loseContext', { value: lose, configurable: true, writable: true }); }
          catch { try { ext.loseContext = lose; } catch {} }
        }
        return ext;
      };
      getExt.__cvGl = 1;
      try { p.getExtension = getExt; } catch {}
    };
    wrapGlProto(window.WebGLRenderingContext);
    wrapGlProto(window.WebGL2RenderingContext);
    window.addEventListener('webglcontextlost', (ev) => {
      const c = ev && ev.target;
      const eng = T3of();
      const tNow = eng && typeof eng.time === 'number' ? eng.time : Math.round(performance.now()) / 1000;
      G.last = { width: (c && c.width) || 0, height: (c && c.height) || 0, time: tNow };
      if (c && delib.has(c)) G.deliberate++;
      else G.lost++;
    }, true);
    window.addEventListener('webglcontextrestored', (ev) => {
      const c = ev && ev.target;
      if (c) delib.delete(c);
      G.restored++;
    }, true);
  }
}

export const failKey = (r) => `${r.seg}|${r.phase}|${r.msg}|${r.where}`;
function failLine(r) {
  const who = r.seg === '(engine)' ? 'T3.seek threw outside any segment (engine)' : `segment "${r.seg}" ${r.phase === 'init' ? 'init(layer)' : 'render(t)'} threw`;
  return `${who}, ${r.frame == null ? 'at load' : 'first at f' + r.frame}: ${r.msg}${r.where ? '  @ ' + r.where : ''}`;
}
/** frame numbers → "f24–71, f100" */
export function frameRuns(frames, max = 12) {
  const fs_ = [...new Set(frames)].sort((a, b) => a - b), out = [];
  for (let i = 0; i < fs_.length; i++) {
    let j = i; while (j + 1 < fs_.length && fs_[j + 1] === fs_[j] + 1) j++;
    out.push(i === j ? `f${fs_[i]}` : `f${fs_[i]}–${fs_[j]}`); i = j;
  }
  return out.length > max ? out.slice(0, max).join(', ') + `, … (${out.length - max} more runs)` : out.join(', ');
}

/** Group the errors of one or more pages (open or closed; also the plain objects render_fast --errors-json writes).
 *  → { render: [{seg, phase, msg, where, frames}], page: [text], renderFrames, count } */
export function errorReport(pages) {
  const groups = new Map(), lines = new Set(), msgs = new Set(), errs = []; let notReady = 0;
  for (const p of pages) {
    for (const r of p.renderErrors || []) {
      const k = failKey(r);
      if (!groups.has(k)) groups.set(k, { seg: r.seg, phase: r.phase, msg: r.msg, where: r.where, frames: [] });
      if (r.frame != null) groups.get(k).frames.push(r.frame);
      msgs.add(r.msg);
    }
    for (const l of p.renderLines || []) lines.add(l);
    errs.push(...(p.errors || []));
    if (p.ready === false) notReady++;
  }
  const render = [...groups.values()];
  render.forEach((g) => { g.frames = [...new Set(g.frames)].sort((a, b) => a - b); });
  const page = [...new Set(errs)].filter((e) => !lines.has(e) && !msgs.has(String(e).split('\n')[0].replace(/^Uncaught\s+/, '').trim()));
  if (notReady) page.push('T3_READY never became true within 15 s: boot threw or a T3.hold() is stuck — frames may be blank or fall back');
  const renderFrames = new Set(render.flatMap((g) => g.frames)).size;
  return { render, page, renderFrames, count: render.length + page.length };
}
/** the report as printable lines (empty when clean) */
export function reportLines(rep) {
  const out = [];
  if (rep.render.length) {
    out.push(`RENDER ERRORS: ${rep.render.length} kind(s)${rep.renderFrames ? ` on ${rep.renderFrames} frame(s)` : ''} — on those frames that layer stopped part-way and every layer above it (higher z) was not drawn:`);
    for (const g of rep.render) {
      const who = g.seg === '(engine)' ? 'engine (T3.seek, outside any segment)' : `segment "${g.seg}" ${g.phase === 'init' ? 'init(layer)' : 'render(t)'}`;
      out.push(`  ${who}: ${g.msg}${g.where ? '  @ ' + g.where : ''}`);
      out.push(`      ${g.frames.length ? frameRuns(g.frames) + ` (${g.frames.length} frame${g.frames.length > 1 ? 's' : ''})` : 'at load'}`);
    }
  }
  if (rep.page.length) { out.push('PAGE ERRORS:'); rep.page.forEach((e) => out.push('  ' + e)); }
  return out;
}

// ---- the motion line (header «Motion line»): printing only, never an error, never an exit code
let lintMod = null;
const LINT = fileURLToPath(new URL('./motion_lint.mjs', import.meta.url)).split(path.sep).join('/');
const motionOnce = new Map();                           // page path → Promise<{ res, rt, line } | null>, one line per process
const firstLine = (e) => String((e && e.message) || e).split('\n')[0].slice(0, 160);
async function motionStatus(pageFile, quietEval) {
  // only a page that runs the T3 engine (not fonts.py's specimen sheets)
  if (!(await quietEval('!!(window.T3 || (typeof T3 !== "undefined" && T3))'))) return null;
  const page = path.resolve(pageFile);
  let line, res = null, rt = null;
  try {
    lintMod ||= import('./motion_lint.mjs');
    const L = await lintMod;
    res = L.staticScan(page);                           // synchronous, never throws
    rt = await L.runtimeState({ evaluate: quietEval });
    line = res.error ? `motion: the lint could not finish (${firstLine(res.error)}); run node ${LINT} ${page}` : L.motionLine(res, rt);
  } catch (e) {
    line = `motion: not checked, scripts/motion_lint.mjs did not load (${firstLine(e)})`;
  }
  console.log(line);
  return { res, rt, line };
}

export async function openPage(pageFile, { query = '', settle = 1200, width = 1920, height = 1080, onRenderError = null, motion = true, callTimeout = +(process.env.CHIAKI_CDP_TIMEOUT_MS || 25000), cpu = null } = {}) {
  const held = process.env.CHIAKI_QUEUE_HELD || process.env.QCRV_QUEUE_HELD || '';
  if (!/(^|,)web:/.test(held)) console.error('[_cdp] headless Chrome started outside scripts/run_queue.py web: run the command through it (references/production.md §2)');
  const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'chiaki-cdp-'));
  // GPU raster/compositing by default (D3D11 ANGLE on Windows); CHIAKI_CPU=1 or { cpu: true } forces software (--disable-gpu).
  const useCpu = cpu !== null ? !!cpu : (process.env.CHIAKI_CPU === '1' || process.env.QCRV_CPU === '1');
  const gpu = useCpu ? ['--disable-gpu']
    : process.platform === 'win32'
    ? ['--use-angle=d3d11', '--enable-gpu-rasterization', '--ignore-gpu-blocklist']
    : ['--enable-gpu-rasterization', '--ignore-gpu-blocklist'];
  const proc = spawn(CHROME, ['--headless=new', ...gpu, '--hide-scrollbars', '--mute-audio',
    `--user-data-dir=${prof}`, '--allow-file-access-from-files', '--remote-debugging-port=0', '--disable-lcd-text',
    `--window-size=${width},${height}`, 'about:blank'], { stdio: 'ignore' });
  let port = 0;
  for (let i = 0; i < 150 && !port; i++) {
    if (proc.exitCode !== null) break;
    try { port = +fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {}
    if (!port) await sleep(100);
  }
  if (!port) { try { proc.kill(); } catch {} try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} throw new Error('Chrome did not start'); }
  let wsUrl = null;
  for (let i = 0; i < 100 && !wsUrl; i++) {
    if (proc.exitCode !== null) break;
    try { const j = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); const p = j.find((x) => x.type === 'page'); if (p) wsUrl = p.webSocketDebuggerUrl; } catch {}
    if (!wsUrl) await sleep(100);
  }
  if (!wsUrl) { try { proc.kill(); } catch {} try { fs.rmSync(prof, { recursive: true, force: true }); } catch {} throw new Error('Chrome CDP endpoint did not appear'); }
  const ws = new WebSocket(wsUrl);
  await new Promise((res, rej) => {
    const t = setTimeout(() => rej(new Error('Chrome CDP WebSocket open timeout')), 15000);
    ws.onopen = () => { clearTimeout(t); res(); };
    ws.onerror = (e) => { clearTimeout(t); rej(new Error('Chrome CDP WebSocket error: ' + (e?.message || 'failed'))); };
  });
  let id = 0, dead = null, stage = 'boot', closing = false;
  const pend = new Map(); const errors = [];
  const renderErrors = [], renderLines = new Set(), seenKinds = new Set();
  const failAll = (reason) => {
    if (dead) return;
    dead = reason;
    for (const [k, p] of pend) { clearTimeout(p.timer); p.rej(new Error(reason)); }
    pend.clear();
  };
  ws.onclose = () => { if (!closing) failAll(`Chrome CDP socket closed unexpectedly during ${stage}`); };
  ws.onerror = () => { if (!closing) failAll(`Chrome CDP socket error during ${stage}`); };
  proc.on('exit', (code, sig) => { if (!closing) failAll(`Chrome process exited (${code ?? sig}) during ${stage}`); });
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pend.has(m.id)) {
      const p = pend.get(m.id); pend.delete(m.id); clearTimeout(p.timer);
      m.error ? p.rej(new Error(m.error.message)) : p.res(m.result);
      return;
    }
    if (m.method === 'Inspector.targetCrashed') failAll(`Chrome target crashed during ${stage}`);
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Runtime.consoleAPICalled' && m.params.type === 'error') errors.push(m.params.args.map((a) => a.value ?? a.description).join(' '));
  };
  const send = (method, params = {}, timeoutMs = callTimeout) => new Promise((res, rej) => {
    if (dead) return rej(new Error(dead));
    if (ws.readyState !== 1) return rej(new Error(`Chrome CDP socket not open (state=${ws.readyState}) during ${stage}`));
    const i = ++id;
    const timer = timeoutMs > 0 ? setTimeout(() => {
      if (pend.has(i)) { pend.delete(i); rej(new Error(`CDP timeout after ${timeoutMs}ms during ${stage} (${method})`)); }
    }, timeoutMs) : null;
    pend.set(i, { res, rej, timer });
    try { ws.send(JSON.stringify({ id: i, method, params })); }
    catch (e) { pend.delete(i); if (timer) clearTimeout(timer); rej(e); }
  });
  const rawEval = (expression, timeoutMs = callTimeout) => send('Runtime.evaluate', { expression, awaitPromise: true, returnByValue: true }, timeoutMs);
  function addFails(list) {
    for (const r of Array.isArray(list) ? list : []) {
      renderErrors.push(r);
      const k = failKey(r);
      if (seenKinds.has(k)) continue;
      seenKinds.add(k);
      const line = failLine(r); renderLines.add(line); errors.push(line);
      if (onRenderError) onRenderError(r, line);
    }
  }
  const drain = async () => addFails((await rawEval('window.__cv ? window.__cv.drain() : []')).result?.value);
  // an exception inside the expression comes back in the reply, never as an event: record it (with the segment
  // records it produced, when it came from a seek) instead of returning undefined in silence
  const evaluate = async (expression, timeoutMs = callTimeout) => {
    const r = await rawEval(expression, timeoutMs);
    if (r.exceptionDetails) {
      const before = renderErrors.length;
      await drain();
      if (renderErrors.length === before) errors.push('evaluate threw: ' + (r.exceptionDetails.exception?.description || r.exceptionDetails.text));
      return undefined;
    }
    return r.result?.value;
  };

  await send('Runtime.enable'); await send('Page.enable');
  await send('Page.addScriptToEvaluateOnNewDocument', { source: `(${pageHook})();` });
  await send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: false });
  const url = 'file:///' + path.resolve(pageFile).replace(/\\/g, '/') + '?still=1&bare=1' + query;
  stage = 'navigate';
  await send('Page.navigate', { url });
  stage = 'ready-wait';
  let ready = false;
  for (let i = 0; i < 300; i++) { if (await evaluate('window.T3_READY===true && document.readyState==="complete"')) { ready = true; break; } await sleep(50); }
  // DOM images + fonts; images created in code (new Image(), textures) get the settle time
  stage = 'assets-wait';
  await evaluate('Promise.all([...document.images].map(i=>i.complete?0:new Promise(r=>{i.addEventListener("load",r);i.addEventListener("error",r);}))).then(()=>document.fonts.ready).then(()=>1)');
  await sleep(settle);
  await drain();                                        // init() and the first draw at boot
  // the motion line: rawEval, so nothing it asks can land in errors (which would change snap's or render_fast's exit code)
  let motionInfo = null;
  if (motion !== false) {
    stage = 'motion-status';
    const quietEval = async (x) => { try { const r = await rawEval(x); return r.exceptionDetails ? undefined : r.result?.value; } catch { return undefined; } };
    const key = path.resolve(pageFile).toLowerCase();
    if (!motionOnce.has(key)) motionOnce.set(key, motionStatus(pageFile, quietEval).catch(() => null));
    motionInfo = await motionOnce.get(key);
  }
  stage = 'idle';

  /** seek to time t without taking a screenshot (fast, zero rAF/readback overhead — used by qa.mjs text audit) */
  async function seekOnly(t, timeoutMs = callTimeout) {
    stage = 'seek';
    addFails(await evaluate(`(window.__cv?window.__cv.seek(${t}):T3.seek(${t}));window.__cv?window.__cv.drain():[]`, timeoutMs));
    stage = 'idle';
  }

  async function shot(t, { format = 'jpeg', quality = 95, scale = 1, label = null, rafTimeout = 200, timeoutMs = callTimeout } = {}) {
    const lab = label == null ? '' : `;(function(){let d=document.getElementById('qcrv-label');if(!d){d=document.createElement('div');d.id='qcrv-label';d.style.cssText='position:fixed;left:8px;top:6px;z-index:99999;font:700 30px Consolas,monospace;color:#ff0;background:rgba(0,0,0,.6);padding:2px 8px';document.body.appendChild(d);}d.textContent=${JSON.stringify(String(label))};})()`;
    stage = 'seek+raf';
    // Race double-rAF against a bounded fallback timer so headless Windows Chrome D3D11/compositor throttling can never deadlock shot().
    addFails(await evaluate(`(window.__cv?window.__cv.seek(${t}):T3.seek(${t}))${lab};new Promise(r=>{let done=false;const fin=()=>{if(!done){done=true;r(window.__cv?window.__cv.drain():[]);}};setTimeout(fin,${Math.max(50, rafTimeout)});requestAnimationFrame(()=>requestAnimationFrame(fin));})`, timeoutMs));
    const p = { format, captureBeyondViewport: false };
    if (format === 'jpeg') p.quality = quality;
    if (scale !== 1) p.clip = { x: 0, y: 0, width, height, scale };
    stage = 'capture';
    const data = (await send('Page.captureScreenshot', p, timeoutMs)).data;
    stage = 'idle';
    return Buffer.from(data, 'base64');
  }
  /** seek every frame f0..f1 (no paint, no screenshot) and collect render errors; returns the frame count */
  async function scan(f0, f1, fps = 24, chunk = 240, timeoutMs = Math.max(callTimeout, 60000)) {
    stage = 'scan';
    for (let a = f0; a <= f1; a += chunk) addFails(await evaluate(`window.__cv.scan(${a}, ${Math.min(f1, a + chunk - 1)}, ${fps})`, timeoutMs));
    stage = 'idle';
    return Math.max(0, f1 - f0 + 1);
  }
  async function glState(timeoutMs = callTimeout) {
    const r = await rawEval('window.__T3_GL || null', timeoutMs);
    return r.exceptionDetails ? null : (r.result?.value || null);
  }
  async function close() {
    closing = true;
    for (const [, p] of pend) { clearTimeout(p.timer); }
    pend.clear();
    try { ws.close(); } catch {}
    try { proc.kill(); } catch {}
    await sleep(300);
    if (proc.exitCode === null) { try { proc.kill('SIGKILL'); } catch {} await sleep(150); }
    try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
  }
  const hooked = !!(await evaluate('!!(window.__cv && window.__cv.hooked)'));
  if (ready && !hooked) errors.push('render-error hook not installed (T3.register not seen): render errors are reported without their segment');
  return { send, evaluate, seekOnly, shot, scan, drain, glState, errors, renderErrors, renderLines, ready, hooked, close, motion: motionInfo, getStage: () => stage, isDead: () => !!dead, cpu: useCpu };
}
