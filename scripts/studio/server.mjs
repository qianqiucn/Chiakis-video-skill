#!/usr/bin/env node
// T3 Studio server: a local server for watching a film, reading its timeline and sending its review notes.
// It plays the way an editing program does: a frame that has been rendered plays from the frame cache, smoothly; a
// frame that has not is drawn by the film's own page while it plays, as fast as the page can (measured 2026-12-04: 4-11 fps on a
// 70 s short, 2-5 fps on heavy pages), and the sound keeps time. The client renders from inside the Studio:
// the frames land in the cache one by one and the page shows each as it lands.
//   the frame cache   one 1280x720 JPEG a frame, f000123.jpg, counted from the page's first frame. Folder mode keeps
//                     it in the project, <project>/out/preview/.frames/<page>/; list mode keeps it outside the film,
//                     under the system's temp folder (STUDIO_CACHE names another place). A frame is fresh while no
//                     source file of the page is newer than the page load that drew it; otherwise it is kept and
//                     shown as out of date.
//   a preview video   one that cut.py preview rendered (see folder mode below) is unpacked into the cache the
//                     first time it is seen, so an agent's render ahead of a review still plays at once.
//   rendering         POST /api/render starts scripts/studio/render_frames.mjs on the frames that are not fresh
//                     (with stale: true, only those rendered before the last edit: the page's 「改了就自动重渲」)
//                     (through scripts/run_queue.py web when Python and that file are there), one job at a time.
//
// Another copy of the Studio can run beside this one: it calls itself
// ROOM (mailbox.mjs) where that one says `studio`, uses its own ports (5300-6018 a folder, 5188 the list) and its own
// cache folder, so neither ever finds, replaces or opens the other. A project keeps T3_CONFIG in web/timeline.js:
// the page's config is read from the scripts it loads before engine.js as well as from inline ones (readConfig).
//
// Two ways to start it:
//   list mode    node server.mjs [--port 5188] [--projects projects.json] [--open]
//                the films listed in projects.json:
//                [{ "id", "name", "root", "page" (relative to root), "preview" (relative; omit = newest out/*_720p.mp4),
//                   "shots" (relative; omit = shots.js beside the page) }]
//   folder mode  node server.mjs --project <project folder> [--open] [--no-browser] [--print-port]
//                one project folder, the way its launcher (打开审片室.cmd, written by cut.py new / cut.py studio) starts it:
//                - pages: studio.json's "pages" in the folder, else every page under web/ (or the folder) that sets
//                  T3_CONFIG, index.html first;
//                - preview of a page: the newest <video>.mp4 under out/ whose sidecar <video>.mp4.json (written by
//                  cut.py preview) names that page and starts where the page starts (a preview of one shot is
//                  not the page's; one that runs to the page's end wins over a shorter one); never guessed from a
//                  file name;
//                - port: fixed per folder (5300-5999, from the folder's path), so a second click finds the first
//                  server and only opens the browser; --open opens the browser, --no-browser suppresses it.
// The project folder comes from the command line only, never from a request.
// Binds 127.0.0.1 only and answers only to its own name (Host). No dependencies.
// It writes in two places only:
//   - the frame cache above: rendering, on the client's click, and unpacking a preview video when a page is opened;
//   - POST /api/send, on the client's 「发送给 Agent」 and confirmation. That files the review notes under <project>/work/review/ and
//     hands them to the agent through the project's own mailbox (mailbox.mjs), or, for the two apps it joins,
//     through the Antigravity <-> Claude Code bridge on a machine that has it (see «sending the review notes»
//     below for the routes and for what a request must carry).
// Both POSTs must come from this server's own page (the token and Origin check below).
import { findFfmpeg } from '../_paths.mjs';
import http from 'node:http';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import vm from 'node:vm';
import crypto from 'node:crypto';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { listAgents as mailAgents, deliver as mailDeliver, untaken as mailUntaken, portOf, ROOM } from './mailbox.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] ? argv[i + 1] : d; };
const has = (k) => argv.includes(k);
const FOLDER = opt('--project', '') ? path.resolve(opt('--project', '')) : null;
const REG = path.resolve(opt('--projects', path.join(HERE, 'projects.json')));

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8', '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.webp': 'image/webp', '.svg': 'image/svg+xml',
  '.mp4': 'video/mp4', '.webm': 'video/webm', '.wav': 'audio/wav', '.flac': 'audio/flac', '.m4a': 'audio/mp4', '.mp3': 'audio/mpeg',
  '.woff2': 'font/woff2', '.woff': 'font/woff', '.ttf': 'font/ttf', '.otf': 'font/otf', '.glb': 'model/gltf-binary', '.hdr': 'application/octet-stream', '.wasm': 'application/wasm' };

const FF = findFfmpeg();
// which copy of the skill this server runs from (several copies can be installed side by side), and when a Studio
// page last asked who is waiting (it asks every few seconds while it is open; a tab in the background is slowed
// down by the browser to about once a minute, hence the 90 s the mark is kept)
const HOME = process.env.STUDIO_HOME || HERE.split(path.sep).join('/');
let PAGE_SEEN = 0;
// what this copy of the Studio is made of: a launcher that finds an older build serving its folder replaces it
const BUILD = process.env.STUDIO_BUILD || (() => { const h = crypto.createHash('sha1'); for (const f of ['server.mjs', 'mailbox.mjs', 'detect_agents.py', 'render_frames.mjs', '_cdp_frames.mjs', 'ui/index.html', 'ui/studio.js', 'ui/studio.css', 'ui/bridge.js']) { try { h.update(fs.readFileSync(path.join(HERE, f))); } catch { h.update(f); } } return h.digest('hex').slice(0, 8); })();
const slash = (p) => p.split(path.sep).join('/');

/** The scripts that run before the engine, in page order: { code } inline, { file } a script of the page's own folder
 *  tree (a project's web/timeline.js); an address on the web or an absolute one is not read. */
function configScripts(pageFile) {
  let html; try { html = fs.readFileSync(pageFile, 'utf8'); } catch { return null; }
  const out = [], dir = path.dirname(pageFile);
  for (const m of html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)) {
    const type = /(?:^|\s)type\s*=\s*["']?([^"'\s>]+)/i.exec(m[1]);
    if (type && !/javascript|ecmascript/i.test(type[1])) continue;   // a module, an import map, data: not a classic script
    const src = /(?:^|\s)src\s*=\s*["']?([^"'\s>]+)/i.exec(m[1]);
    if (!src) { out.push({ code: m[2] }); continue; }
    const s = src[1].split(/[?#]/)[0];
    if (/(^|\/)engine\.js$/i.test(s)) break;                    // T3_CONFIG is read by the engine as it loads: nothing after it counts
    if (/^[a-z][a-z0-9+.-]*:/i.test(s) || /^[\\/]/.test(s)) continue;
    let f; try { f = path.resolve(dir, decodeURIComponent(s)); } catch { continue; }
    if (inside(dir, f) && /\.m?js$/i.test(f)) out.push({ file: f });
  }
  return out;
}
/** the files T3_CONFIG comes from (the page, and the scripts above), for memo keys: a change to any is a new config */
function configStamp(pageFile) {
  let m = 0; try { m = fs.statSync(pageFile).mtimeMs; } catch { return '0'; }
  const files = memo(`cfgfiles|${pageFile}|${m}`, () => (configScripts(pageFile) || []).filter((x) => x.file).map((x) => x.file));
  return [m, ...files.map((f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } })].join(',');
}
/** T3_CONFIG is a JS literal (`2638 / 24`, comments, a table it is computed from), not JSON. It is set by a script that
 *  runs before engine.js: inline in the page, or a file the page loads (a cut.py
 *  project's web/timeline.js, which may compute it from data it sets first). Those scripts run, in page order, in one
 *  empty context whose `window` is the context itself, until T3_CONFIG is there. */
function readConfig(pageFile) {
  const list = configScripts(pageFile);
  if (!list) return null;
  const box = vm.createContext({}); box.window = box;
  for (const s of list) {
    let code = s.code;
    if (s.file) { try { code = fs.readFileSync(s.file, 'utf8'); } catch { continue; } }
    if (!code || !code.trim()) continue;
    try { vm.runInContext(code, box, { timeout: 500 }); } catch { /* a later statement may need the page; the config may already be set */ }
    if (box.T3_CONFIG && typeof box.T3_CONFIG === 'object') return box.T3_CONFIG;
  }
  return null;
}

// ------------------------------------------------------------------ the projects this server shows
/** folder mode: one entry per page of the project */
function folderProjects(root) {
  let meta = {};
  try { meta = JSON.parse(fs.readFileSync(path.join(root, 'studio.json'), 'utf8')); } catch { /* optional */ }
  const name = meta.name || path.basename(root);
  let pages = Array.isArray(meta.pages) ? meta.pages.filter((p) => fs.existsSync(path.join(root, p))) : null;
  if (!pages || !pages.length) {
    pages = [];
    for (const dir of ['web', '.']) {
      const d = path.join(root, dir);
      if (!fs.existsSync(d)) continue;
      for (const f of fs.readdirSync(d)) {
        if (!/\.html?$/i.test(f)) continue;
        let txt = ''; try { txt = fs.readFileSync(path.join(d, f), 'utf8'); } catch { continue; }
        if (/T3_CONFIG\s*=/.test(txt) || readConfig(path.join(d, f))) pages.push(dir === '.' ? f : `${dir}/${f}`);   // inline, or in a script it loads (web/timeline.js)
      }
      if (pages.length) break;
    }
    const m = (p) => fs.statSync(path.join(root, p)).mtimeMs;
    pages.sort((a, b) => (/(^|\/)index\.html$/i.test(b) - /(^|\/)index\.html$/i.test(a)) || m(b) - m(a));
  }
  const seen = new Map();
  return pages.map((page) => {
    let id = path.basename(page).replace(/\.html?$/i, '');
    seen.set(id, (seen.get(id) || 0) + 1); if (seen.get(id) > 1) id += '-' + seen.get(id);
    return { id, name: pages.length > 1 ? `${name} · ${path.basename(page)}` : name, root, page, folder: true, shots: meta.shots && meta.shots[page] };
  });
}
// a project's root may be written relative to projects.json (the bundled fixture is)
const listProjects = () => JSON.parse(fs.readFileSync(REG, 'utf8')).map((p) => ({ ...p, root: path.resolve(path.dirname(REG), p.root) }));
const projects = () => (FOLDER ? folderProjects(FOLDER) : listProjects());
const proj = (id) => { const p = projects().find((x) => x.id === id); if (!p) throw Object.assign(new Error('unknown project ' + id), { code: 404 }); return p; };

/** folder mode: the newest video under out/ whose sidecar (scripts/preview.mjs writes <video>.mp4.json) names this page */
const pvSeen = new Map();   // page file -> { at, video }: the walk below runs at most every 2 s (the player asks in ranges)
function previewBySidecar(p) {
  const pageFile = path.resolve(p.root, p.page), pageAbs = pageFile.toLowerCase(), out = path.join(p.root, 'out'), hits = [];
  const seen = pvSeen.get(pageAbs);
  if (seen && Date.now() - seen.at < 2000 && (!seen.video || fs.existsSync(seen.video))) return seen.video;
  const cfg = readConfig(pageFile) || {}, fps = cfg.fps || 24, s0 = cfg.start || 0, e0 = cfg.end != null ? cfg.end : null;
  const near = (a, b) => Math.abs(a - b) < 0.5 / fps;
  const walk = (dir, depth) => {
    let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { if (depth < 2 && !e.name.startsWith('_deliver')) walk(f, depth + 1); continue; }
      if (!/\.mp4\.json$/i.test(e.name)) continue;
      const video = f.slice(0, -5);
      try {
        const j = JSON.parse(fs.readFileSync(f, 'utf8'));
        if (!j.page || path.resolve(j.page).toLowerCase() !== pageAbs || !fs.existsSync(video)) continue;
        if (j.shot || (j.start != null && !near(j.start, s0))) continue;   // one shot, or a range that does not begin where the page does: its frame 0 is not the page's
        hits.push({ video, whole: e0 == null || j.end == null || near(j.end, e0), m: fs.statSync(video).mtimeMs });
      } catch { /* not a sidecar */ }
    }
  };
  walk(out, 0);
  hits.sort((a, b) => (b.whole - a.whole) || b.m - a.m);   // a preview of the whole page before a shorter one, then the newest
  const video = hits[0] ? hits[0].video : null;
  pvSeen.set(pageAbs, { at: Date.now(), video });
  return video;
}
function previewOf(p) {
  if (p.preview) { const f = path.resolve(p.root, p.preview); return fs.existsSync(f) ? f : null; }
  if (p.folder) return previewBySidecar(p);
  const out = path.join(p.root, 'out');
  if (!fs.existsSync(out)) return null;
  const c = fs.readdirSync(out).filter((n) => /_720p\.mp4$/i.test(n)).map((n) => path.join(out, n)).sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return c[0] || null;
}

/** the page's shot table (shots.js: `window.T3_SHOTS = <strict JSON>;`), when the film has one */
function shotsOf(p, pageFile) {
  const f = p.shots ? path.resolve(p.root, p.shots) : path.join(path.dirname(pageFile), 'shots.js');
  if (!fs.existsSync(f)) return null;
  const out = { file: slash(path.relative(p.root, f)), mtime: fs.statSync(f).mtimeMs, data: null, error: null, sample: false };
  try { const t = fs.readFileSync(f, 'utf8'); out.data = JSON.parse(t.slice(t.indexOf('=') + 1).trim().replace(/;$/, '')); } catch (e) { out.error = String(e.message || e); }
  // the template's table as new_project.mjs left it in the project: not the film's shots, so it is not handed on as such
  if (out.data && out.data.sample === true) { out.sample = true; out.data = null; }
  return out;
}

function videoInfo(file) {
  const r = spawnSync(FF, ['-hide_banner', '-i', file], { encoding: 'utf8' });
  const s = r.stderr || '';
  const d = /Duration: (\d+):(\d+):([\d.]+)/.exec(s), f = /, ([\d.]+) fps/.exec(s), wh = /, (\d{3,5})x(\d{3,5})[, ]/.exec(s);
  const dur = d ? +d[1] * 3600 + +d[2] * 60 + +d[3] : 0, fps = f ? +f[1] : 0;
  return { duration: dur, fps, frames: Math.round(dur * fps), width: wh ? +wh[1] : 0, height: wh ? +wh[2] : 0, audio: /Audio:/.test(s) };
}

/** project files changed after the preview was rendered (whole-film granularity) */
function staleSince(p, pageFile, since) {
  const root = path.dirname(pageFile), hits = [];
  const walk = (dir, depth) => {
    if (depth > 6) return;
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'out') continue;
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { if (!/[\\/]lib[\\/]three$/.test(f)) walk(f, depth + 1); continue; }
      if (!/\.(js|mjs|html|css|json)$/i.test(e.name)) continue;
      const m = fs.statSync(f).mtimeMs;
      if (m > since) hits.push({ file: slash(path.relative(p.root, f)), mtime: m });
    }
  };
  walk(root, 0);
  return hits.sort((a, b) => b.mtime - a.mtime);
}

const cache = new Map();   // key -> value, keyed by file + mtime
function memo(key, make) { if (!cache.has(key)) cache.set(key, make()); return cache.get(key); }

/** peaks of `seconds` of sound from `from` (seconds into the file); both 0 = the whole file */
function waveform(file, n, from = 0, seconds = 0) {
  const key = `wave|${file}|${fs.statSync(file).mtimeMs}|${n}|${from}|${seconds}`;
  return memo(key, () => new Promise((resolve, reject) => {
    const ff = spawn(FF, ['-hide_banner', '-loglevel', 'error', ...(from > 0 ? ['-ss', String(from)] : []), ...(seconds > 0 ? ['-t', String(seconds)] : []), '-i', file, '-vn', '-ac', '1', '-ar', '8000', '-f', 's16le', '-'], { stdio: ['ignore', 'pipe', 'ignore'] });
    const chunks = [];
    ff.stdout.on('data', (b) => chunks.push(b));
    ff.on('error', reject);
    ff.on('close', () => {
      const buf = Buffer.concat(chunks), total = buf.length >> 1, peaks = new Array(n).fill(0);
      for (let i = 0; i < total; i++) { const v = Math.abs(buf.readInt16LE(i * 2)); const k = Math.min(n - 1, Math.floor((i / total) * n)); if (v > peaks[k]) peaks[k] = v; }
      resolve({ n, seconds: total / 8000, peaks: peaks.map((v) => Math.round((v / 32768) * 255)) });
    });
  }));
}

/** test aid: the 16x9 mean-luma grid of frame f, decoded by ffmpeg (the player checks its own frame mapping against it) */
function frameGrid(file, f) {
  const r = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', `select=eq(n\\,${f}),scale=16:9:flags=area,format=gray`, '-frames:v', '1', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20 });
  return Array.from(r.stdout || []);
}

function sendFile(req, res, file, extra = {}) {
  let st; try { st = fs.statSync(file); } catch { res.writeHead(404); return res.end('not found'); }
  if (!st.isFile()) { res.writeHead(404); return res.end('not found'); }
  const type = MIME[path.extname(file).toLowerCase()] || 'application/octet-stream';
  const head = { 'Content-Type': type, 'Accept-Ranges': 'bytes', 'Cache-Control': 'no-cache', 'Last-Modified': st.mtime.toUTCString(), ...extra };
  const range = /^bytes=(\d*)-(\d*)$/.exec(req.headers.range || '');
  if (range) {
    let a = range[1] === '' ? Math.max(0, st.size - +range[2]) : +range[1], b = range[1] !== '' && range[2] !== '' ? Math.min(+range[2], st.size - 1) : st.size - 1;
    if (a > b || a >= st.size) { res.writeHead(416, { 'Content-Range': `bytes */${st.size}` }); return res.end(); }
    res.writeHead(206, { ...head, 'Content-Range': `bytes ${a}-${b}/${st.size}`, 'Content-Length': b - a + 1 });
    return fs.createReadStream(file, { start: a, end: b }).pipe(res);
  }
  res.writeHead(200, { ...head, 'Content-Length': st.size });
  fs.createReadStream(file).pipe(res);
}
const json = (res, obj, code = 200) => { const s = JSON.stringify(obj); res.writeHead(code, { 'Content-Type': MIME['.json'], 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' }); res.end(s); };
const fail = (code, msg) => Object.assign(new Error(msg), { code });
const inside = (root, f) => { const r = path.resolve(root), x = path.resolve(f); return x === r || x.startsWith(r + path.sep); };

function describe(p) {
  const pageFile = path.resolve(p.root, p.page);
  const cfg = readConfig(pageFile) || {};
  const fps = cfg.fps || 24, start = cfg.start || 0, end = cfg.end != null ? cfg.end : 0;
  const pv = previewOf(p);
  let preview = null;
  if (pv) {
    const st = fs.statSync(pv), info = memo(`info|${pv}|${st.mtimeMs}`, () => videoInfo(pv));
    const sha8 = memo(`sha|${pv}|${st.mtimeMs}`, () => crypto.createHash('sha256').update(fs.readFileSync(pv)).digest('hex').slice(0, 8));
    preview = { file: slash(path.relative(p.root, pv)), sha8, url: `/media/${encodeURIComponent(p.id)}/preview`, mtime: st.mtimeMs, size: st.size, ...info, changed: staleSince(p, pageFile, st.mtimeMs).slice(0, 40) };
  }
  const a = audioOf(p);
  return { id: p.id, name: p.name, page: p.page, fps, start, end, frames: Math.round((end - start) * fps), bpm: cfg.bpm || null, beatOffset: cfg.beatOffset || 0,
    accents: (cfg.accents || []).map((s) => Math.round(s * fps)), cues: cfg.cues || {}, preview, shots: shotsOf(p, pageFile),
    // the first frame on the engine's clock, and the sound the Studio's own clock runs on (offset: seconds into the file at frame 0)
    base: Math.round(start * fps), audio: a ? { url: `/media/${encodeURIComponent(p.id)}/audio?m=${Math.round(fs.statSync(a.file).mtimeMs)}`, mtime: Math.round(fs.statSync(a.file).mtimeMs), offset: a.offset, from: a.from, name: path.basename(a.file) } : null,
    liveUrl: `/p/${encodeURIComponent(p.id)}/${p.page.split('/').map(encodeURIComponent).join('/')}` };
}

// ------------------------------------------------------------------ the frame cache, and rendering into it
// See the header for what the cache is. Per page, in memory: each frame's time (0 = not there) and a version number
// that goes up with every frame written or withdrawn, so the page can ask what changed since it last looked.
const SCRIPTS = process.env.STUDIO_SCRIPTS ? path.resolve(process.env.STUDIO_SCRIPTS) : path.dirname(HERE);   // run_queue.py lives there
const CACHE_HOME = process.env.STUDIO_CACHE ? path.resolve(process.env.STUDIO_CACHE) : path.join(os.tmpdir(), 'chiaki-video-studio-cache');
const FR = new Map();     // page file, lower case -> { key, dir, n, mt, seq, ver, scanned, imp, change }
let JOB = null;           // the one render this server runs at a time
const frameName = (f) => `f${String(f).padStart(6, '0')}.jpg`;
const safeName = (s) => String(s).replace(/[\\/:*?"<>|\s]+/g, '_').slice(0, 80) || 'page';
const clampN = (x, a, b) => Math.min(b, Math.max(a, x));
/** closed runs [a, b] of the frames 0..n-1 that pass the test */
function ranges(n, test) {
  const out = []; let a = -1;
  for (let f = 0; f <= n; f++) { const on = f < n && test(f); if (on && a < 0) a = f; else if (!on && a >= 0) { out.push([a, f - 1]); a = -1; } }
  return out;
}
/** what the page's T3_CONFIG says about time and sound (read again only when the page or a script it is set in changes) */
function timing(pageFile) {
  return memo(`cfg|${pageFile}|${configStamp(pageFile)}`, () => {
    const cfg = readConfig(pageFile) || {}, fps = cfg.fps || 24, start = cfg.start || 0, end = cfg.end != null ? cfg.end : 0;
    return { fps, start, end, n: Math.max(0, Math.round((end - start) * fps)), base: Math.round(start * fps), audio: typeof cfg.audio === 'string' ? cfg.audio : '', audioOffset: +cfg.audioOffset || 0 };
  });
}
/** the film's sound, for the Studio's clock and the timeline's waveform: the page's own file (T3_CONFIG.audio, with
 *  audioOffset), else the sound track of its preview video */
function audioOf(p) {
  const pageFile = path.resolve(p.root, p.page), T = timing(pageFile);
  if (T.audio && !/^[a-z][a-z0-9+.-]+:\/\//i.test(T.audio)) {
    const f = path.resolve(path.dirname(pageFile), T.audio.split(/[?#]/)[0]);
    if (fs.existsSync(f) && fs.statSync(f).isFile()) return { file: f, offset: T.audioOffset, from: 'page' };
  }
  const pv = previewOf(p);
  if (pv && memo(`info|${pv}|${fs.statSync(pv).mtimeMs}`, () => videoInfo(pv)).audio) return { file: pv, offset: 0, from: 'preview' };
  return null;
}
function cacheOf(p) {
  const pageFile = path.resolve(p.root, p.page), key = pageFile.toLowerCase(), T = timing(pageFile);
  let c = FR.get(key);
  if (!c || c.n !== T.n) {
    const dir = p.folder ? path.join(p.root, 'out', 'preview', '.frames', safeName(p.id)) : path.join(CACHE_HOME, crypto.createHash('sha1').update(key).digest('hex').slice(0, 12));
    c = { key, dir, n: T.n, mt: new Float64Array(T.n), seq: new Uint32Array(T.n), ver: 1, scanned: 0, imp: null, unpacked: '', change: { at: 0, t: 0, restAt: 0, rest: 0 } };
    FR.set(key, c);
  }
  if (!c.scanned) { scanCache(c); if (!p.folder) { try { const now = new Date(); fs.utimesSync(c.dir, now, now); } catch { /* no cache yet */ } } }
  return c;
}
/** list mode keeps its caches outside the films: one that no Studio has opened for a month is dropped (it is only a
 *  cache: opening the film again unpacks its preview video again) */
function pruneCaches() {
  let list; try { list = fs.readdirSync(CACHE_HOME, { withFileTypes: true }); } catch { return; }
  for (const e of list) {
    if (!e.isDirectory() || !/^[0-9a-f]{12}$/.test(e.name)) continue;
    const d = path.join(CACHE_HOME, e.name);
    try { if (Date.now() - fs.statSync(d).mtimeMs > 30 * 86400e3) fs.rmSync(d, { recursive: true, force: true }); } catch { /* in use */ }
  }
}
function scanCache(c) {
  c.scanned = Date.now();
  let list; try { list = fs.readdirSync(c.dir); } catch { return; }
  for (const name of list) {
    const m = /^f(\d{6})\.jpg$/.exec(name), f = m ? +m[1] : -1;
    if (f < 0 || f >= c.n) continue;
    try { const st = fs.statSync(path.join(c.dir, name)); if (st.size && st.mtimeMs !== c.mt[f]) { c.mt[f] = st.mtimeMs; c.seq[f] = ++c.ver; } } catch { /* went away */ }
  }
}
const mark = (c, f, t) => { if (f >= 0 && f < c.n) { c.mt[f] = t; c.seq[f] = ++c.ver; } };
/** the newest date among what the page is made of: its code (the files staleSince lists, looked at every 1.5 s at
 *  most) and everything else under its folder, pictures, models, fonts, film (every 5 s: there can be thousands) */
function lastChange(p, pageFile, c) {
  const now = Date.now(), ch = c.change;
  if (now - ch.at >= 1500) { ch.at = now; ch.t = 0; try { const hits = staleSince(p, pageFile, 0); ch.t = hits.length ? hits[0].mtime : 0; } catch { /* unreadable folder */ } }
  if (now - ch.restAt >= 5000) { ch.restAt = now; ch.rest = newestOther(path.dirname(pageFile)); }
  return Math.max(ch.t, ch.rest);
}
function newestOther(root) {
  let t = 0;
  const walk = (dir, depth) => {
    if (depth > 6) return;
    let list; try { list = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const e of list) {
      if (e.name.startsWith('.') || e.name === 'node_modules' || e.name === 'out') continue;
      const f = path.join(dir, e.name);
      if (e.isDirectory()) { if (!/[\\/]lib[\\/]three$/.test(f)) walk(f, depth + 1); continue; }
      if (/\.(js|mjs|html|css|json)$/i.test(e.name)) continue;      // the code: the other half of lastChange
      try { const m = fs.statSync(f).mtimeMs; if (m > t) t = m; } catch { /* went away */ }
    }
  };
  walk(root, 0);
  return t;
}
/** what the page draws its render bar from, and what it needs to follow a render */
function cacheState(p, since) {
  const pageFile = path.resolve(p.root, p.page), c = cacheOf(p), t = lastChange(p, pageFile, c);
  unpack(p);                                               // a preview video rendered while the Studio is open
  let pvAt = 0, soundAt = 0;
  try { const pv = previewOf(p); if (pv) pvAt = Math.round(fs.statSync(pv).mtimeMs); const a = audioOf(p); if (a) soundAt = Math.round(fs.statSync(a.file).mtimeMs); } catch { /* it went away */ }
  const j = JOB && JOB.key === c.key ? JOB : null;
  if (j && j.running && t > j.changeAtStart) { j.why = 'changed'; stopRender(); }   // frames from a page loaded before the edit would land already out of date
  const secs = j ? ((j.tEnd || Date.now()) - (j.tReady || j.t0)) / 1000 : 0;
  return { n: c.n, ver: c.ver, lastChange: t, preview: pvAt, sound: soundAt,
    have: ranges(c.n, (f) => c.mt[f] > 0), fresh: ranges(c.n, (f) => c.mt[f] > 0 && c.mt[f] >= t),
    changed: !since ? [] : since > c.ver ? (c.n ? [[0, c.n - 1]] : []) : ranges(c.n, (f) => c.seq[f] > since),
    render: j ? { state: j.state, running: j.running, total: j.total, done: j.done, last: j.last, from: j.from, to: j.to, queued: j.queued, seconds: +secs.toFixed(1),
      fps: j.tReady && secs > 0.5 ? +(j.done / secs).toFixed(1) : 0, note: j.note, errors: j.errors, why: j.why || null, fail: j.fail || null } : null,
    busy: JOB && JOB.running && JOB.key !== c.key ? JOB.name : null,
    unpack: c.imp ? { running: c.imp.running, done: c.imp.done, total: c.imp.total } : null,
    where: p.folder ? slash(path.relative(p.root, c.dir)) : slash(c.dir), inProject: !!p.folder };
}
/** a preview video of this page (scripts/preview.mjs made it, or projects.json names it) is unpacked into the cache
 *  once per video file; a frame the Studio rendered after that video keeps its place */
function unpack(p) {
  const pv = previewOf(p); if (!pv) return;
  const c = cacheOf(p); if (!c.n || (c.imp && c.imp.running)) return;
  let st; try { st = fs.statSync(pv); } catch { return; }
  const want = { video: slash(pv), mtime: st.mtimeMs, size: st.size }, noteFile = path.join(c.dir, 'unpacked.json'), id = `${want.video}|${want.mtime}|${want.size}`;
  if (c.unpacked === id) return;                           // this very file was dealt with already, unpacked or not
  c.unpacked = id;
  try { const got = JSON.parse(fs.readFileSync(noteFile, 'utf8')); if (got.video === want.video && got.mtime === want.mtime && got.size === want.size) return; } catch { /* not unpacked yet */ }
  // the frames are as old as the render that made the video: its start, when the sidecar tells how long it took
  let stamp = st.mtimeMs; try { const j = JSON.parse(fs.readFileSync(pv + '.json', 'utf8')); if (j.renderSeconds > 0) stamp -= j.renderSeconds * 1000; } catch { /* no sidecar */ }
  const tmp = path.join(c.dir, '.unpack');
  try { fs.rmSync(tmp, { recursive: true, force: true }); fs.mkdirSync(tmp, { recursive: true }); } catch { return; }
  // the video is BT.709 TV range; a JPEG is read back as BT.601 full range
  const vf = "scale=w='min(1280,iw)':h=-2:in_color_matrix=bt709:out_color_matrix=bt601:in_range=tv:out_range=pc,format=yuvj420p";
  const imp = c.imp = { running: true, done: 0, total: c.n };
  let ff; try { ff = spawn(FF, ['-hide_banner', '-loglevel', 'error', '-i', pv, '-an', '-vf', vf, '-q:v', '4', '-start_number', '0', path.join(tmp, 'i%06d.jpg')], { stdio: 'ignore', windowsHide: true }); } catch { imp.running = false; return; }
  const take = (all) => {
    let list; try { list = fs.readdirSync(tmp).filter((x) => /^i\d{6}\.jpg$/.test(x)).sort(); } catch { return; }
    if (!all) list.pop();                                  // the newest file may still be being written
    for (const name of list) {
      const f = +name.slice(1, 7), src = path.join(tmp, name);
      try {
        if (f < c.n && c.mt[f] < stamp) { fs.utimesSync(src, stamp / 1000, stamp / 1000); fs.renameSync(src, path.join(c.dir, frameName(f))); mark(c, f, stamp); }
        else fs.rmSync(src, { force: true });
      } catch { try { fs.rmSync(src, { force: true }); } catch { /* next */ } }
      imp.done++;
    }
  };
  const timer = setInterval(() => take(false), 300);
  const end = (ok) => { clearInterval(timer); take(true); try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* next time */ } imp.running = false; if (ok) { try { fs.writeFileSync(noteFile, JSON.stringify(want)); } catch { /* unpacked again next time */ } } };
  ff.on('error', () => end(false));
  ff.on('close', (code) => end(code === 0));
}
function killTree(child) {
  if (!child || child.exitCode !== null) return;
  if (process.platform === 'win32') { try { spawnSync('taskkill', ['/PID', String(child.pid), '/T', '/F'], { windowsHide: true, timeout: 8000 }); } catch { /* fall through */ } }
  try { child.kill(); } catch { /* gone */ }
}
/** start drawing the frames of [from, to] that are not fresh, beginning at `at` (the playhead) and wrapping round;
 *  or, given `frames` (the frames the review notes sit on, for their pictures), just those of them that are not fresh */
function startRender(p, body) {
  const pageFile = path.resolve(p.root, p.page), c = cacheOf(p), T = timing(pageFile);
  if (JOB && JOB.running) { if (JOB.key === c.key) return { started: false, why: 'running' }; throw fail(409, 'another page of this Studio is rendering'); }
  if (!c.n) throw fail(400, 'the page has no frames');
  if (!fs.existsSync(path.join(HERE, '_cdp_frames.mjs'))) throw fail(500, 'scripts/studio/_cdp_frames.mjs is missing: the Studio cannot render');
  c.change.at = 0; c.change.restAt = 0; const t = lastChange(p, pageFile, c);
  const int = (v, d) => (v != null && Number.isFinite(+v) ? Math.round(+v) : d);
  const need = (f) => !(c.mt[f] > 0 && c.mt[f] >= t);
  let from, to, order;
  if (Array.isArray(body.frames)) {
    const list = [...new Set(body.frames.slice(0, 64).map((v) => int(v, -1)).filter((f) => f >= 0 && f < c.n))].sort((a, b) => a - b).filter(need);
    from = list.length ? list[0] : 0; to = list.length ? list[list.length - 1] : 0;
    order = list.map((f) => [f, f]);
  } else {
    from = clampN(int(body.from, 0), 0, c.n - 1); to = clampN(int(body.to, c.n - 1), from, c.n - 1);
    const at = clampN(int(body.at, from), from, to);
    const want = body.stale ? (f) => c.mt[f] > 0 && c.mt[f] < t : need;      // stale: only the frames rendered before the last edit (「改了就自动重渲」)
    const part = (a, b) => ranges(b - a + 1, (i) => want(a + i)).map(([x, y]) => [a + x, a + y]);
    order = [...part(at, to), ...(at > from ? part(from, at - 1) : [])];
  }
  const total = order.reduce((s, [a, b]) => s + b - a + 1, 0);
  if (!total) return { started: false, why: 'nothing' };
  const spec = order.map(([a, b]) => (a === b ? `${a}` : `${a}-${b}`)).join(',');
  const worker = [process.execPath, path.join(HERE, 'render_frames.mjs'), pageFile, c.dir, '--frames', spec, '--fps', String(T.fps), '--base', String(T.base), '--stop-on-stdin'];
  // headless Chrome goes through the machine's queue when there is one; inside a slot already held, it runs under it
  const queue = path.join(SCRIPTS, 'run_queue.py'), held = /(^|,)web:/.test(process.env.CHIAKI_QUEUE_HELD || process.env.CHIAKI_QUEUE_HELD || '');
  const py = !held && fs.existsSync(queue) ? findPython() : null;
  const cmd = py ? [py, '-I', '-B', '-X', 'utf8', queue, 'web', '--lane', 'studio', '--', ...worker] : worker;
  fs.mkdirSync(c.dir, { recursive: true });
  const child = spawn(cmd[0], cmd.slice(1), { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true });
  const j = JOB = { key: c.key, id: p.id, name: p.name, child, running: true, state: 'starting', total, done: 0, last: -1, from, to, t0: Date.now(), tReady: 0, tEnd: 0,
    note: '', errors: [], stopped: false, queued: !!py, changeAtStart: t, why: null, fail: null };
  const onLine = (line) => {
    const m = /^@@(\w+)\s*(.*)$/.exec(line);
    if (!m) { const s = tidy(line).trim(); if (s) j.note = s.slice(-240); return; }
    const k = m[1], rest = m[2];
    if (k === 'READY') { j.state = 'rendering'; j.tReady = Date.now(); j.note = ''; }
    else if (k === 'F') { const [f, stamp] = rest.split(' ').map(Number); if (Number.isInteger(f) && stamp > 0) { mark(c, f, stamp); j.done++; j.last = f; } }
    else if (k === 'X') { const f = +rest; if (Number.isInteger(f)) { mark(c, f, 0); j.done = Math.max(0, j.done - 1); } }
    else if (k === 'E') { if (j.errors.length < 8) j.errors.push(rest.slice(0, 300)); }
    else if (k === 'FAILED') j.fail = rest.slice(0, 300);
  };
  for (const s of [child.stdout, child.stderr]) { let buf = ''; s.setEncoding('utf8'); s.on('data', (d) => { buf += d; let i; while ((i = buf.indexOf('\n')) >= 0) { onLine(buf.slice(0, i).replace(/\r$/, '')); buf = buf.slice(i + 1); } }); }
  child.stdin.on('error', () => {});
  const over = (code, err) => {
    if (!j.running) return;
    j.running = false; j.tEnd = Date.now();
    j.state = j.stopped ? 'stopped' : code === 0 || code === 2 ? 'done' : 'error';
    if (j.state === 'error' && !j.fail) j.fail = err || j.note || `exit ${code}`;
  };
  child.on('error', (e) => over(1, String(e.message || e)));
  child.on('close', (code) => over(code));
  return { started: true, total, from, to, queued: !!py };
}
function stopRender() {
  const j = JOB; if (!j || !j.running) return false;
  j.stopped = true;
  try { j.child.stdin.write('STOP\n'); } catch { /* the pipe is gone: the kill below */ }
  setTimeout(() => { if (j.running) killTree(j.child); }, 4000).unref();
  return true;
}
process.on('exit', () => { if (JOB && JOB.running) killTree(JOB.child); });
for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => process.exit(0));
/** the page for the Studio's own frame: the film's page with the Studio's bridge script added (ui/bridge.js) */
function sendPage(res, file) {
  let html; try { html = fs.readFileSync(file, 'utf8'); } catch { res.writeHead(404); return res.end('not found'); }
  const tag = '<script src="/ui/bridge.js"></script>', i = html.toLowerCase().lastIndexOf('</body>');
  res.writeHead(200, { 'Content-Type': MIME['.html'], 'Cache-Control': 'no-store' });
  res.end(i >= 0 ? html.slice(0, i) + tag + html.slice(i) : html + tag);
}
/** test aid: the 16x9 mean-luma grid of one cached frame */
function cacheGrid(file) {
  const r = spawnSync(FF, ['-hide_banner', '-loglevel', 'error', '-i', file, '-vf', 'scale=16:9:flags=area,format=gray', '-frames:v', '1', '-f', 'rawvideo', '-'], { maxBuffer: 1 << 20 });
  return Array.from(r.stdout || []);
}

// ------------------------------------------------------------------ sending the review notes to the agent
// The one thing this server writes and the one thing it sends, on the client's own click and confirmation:
//   1. the fix list is filed in the project, <root>/work/review/<time>_<page>.md (the record, whatever happens next),
//      and beside it, in a folder of the same name, one picture a note: the note's frame with the client's mark on it;
//   2. it goes to one agent, by one route.
// The route every agent has is the project's own mailbox (mailbox.mjs: plain files under <root>/work/mailbox/, Node
// alone). An agent that is waiting there is named in the dialog and gets the list at once; with nobody waiting the
// list stays in the project's inbox until an agent checks it (the client says 「看批注」).
// A machine that also has the Antigravity <-> Claude Code bridge gets a second route for those two apps
// (detect_agents.py and the bridge's CLI): their running sessions are listed, and a list can be addressed to one
// session, whose own hook hands it over the next time it runs. An app with an agent waiting is one entry, that agent.
// The page is handed keys; a send names a key and the address is looked up here, so nothing a request carries is
// ever used as an address:
//      mail:<id>          an agent waiting on the project's mailbox      -> the mailbox, addressed: it returns at once
//      inbox              the project's inbox                            -> the mailbox, unaddressed: whoever checks
//      listener:<app>     (bridge) a standby listener on studio.json's mailbox name -> the bridge, addressed
//      session:<app>:<id> (bridge) one running session                   -> the bridge, addressed to that session
//      app:<app>          (bridge) the app's inbox                       -> the bridge, unaddressed
// A browser page can thereby put text in front of an AI, so a send must come from this page: a token minted at start
// and readable only same-origin (no CORS headers are ever sent), carried in a custom header; a JSON body; Host and
// Origin naming this server; a size cap. The header of the message is written here and states facts only.
// The pictures are bytes the page drew (a frame of the cache and the mark): each is checked to be a JPEG of a sane
// size, and its file name is made here from the note's number and frame, never taken from the request.
const TOKEN = crypto.randomBytes(16).toString('hex');
const PEERS = { claude: 'Claude Code', antigravity: '反重力' };           // the two apps the bridge joins
/** the app an agent named, as one of the bridge's two when it is one of them: 'Claude Code' -> claude */
const appKey = (name) => { const s = String(name || '').toLowerCase().replace(/[^a-z0-9一-鿿]+/g, ''); return /^claude/.test(s) ? 'claude' : /antigravity|^agy|反重力/.test(s) ? 'antigravity' : s.slice(0, 40) || 'agent'; };
// the bridge's CLI: STUDIO_BRIDGE_CLI names another copy, or `none` turns the bridge off
const BRIDGE_CLI = process.env.STUDIO_BRIDGE_CLI === 'none' ? null
  : [process.env.STUDIO_BRIDGE_CLI, path.join(os.homedir(), '.gemini', 'config', 'plugins', 'claude-bridge', 'bridge', 'cli.py')].filter(Boolean).find((f) => fs.existsSync(f)) || null;
const BRIDGE_ROOT = BRIDGE_CLI ? path.dirname(path.dirname(BRIDGE_CLI)) : null;
let PY;   // looked for on first use, and only when the bridge is there
function findPython() {
  if (PY !== undefined) return PY;
  const names = [process.env.STUDIO_PYTHON, ...(process.platform === 'win32' ? ['python', 'py'] : ['python3', 'python'])].filter(Boolean);
  for (const bin of names) {
    try { const r = spawnSync(bin, ['-c', 'import sys;print(sys.version_info[0])'], { encoding: 'utf8', timeout: 8000, windowsHide: true }); if (r.status === 0 && r.stdout.trim() === '3') return (PY = bin); } catch { /* next */ }
  }
  return (PY = null);
}
/** run the bridge's Python with these arguments; resolves { ok, data } (its JSON) or { ok: false, why: 'no-bridge' | 'no-python' | 'failed', error } */
function runPy(pyArgs, input = '') {
  return new Promise((resolve) => {
    const py = BRIDGE_CLI && findPython();
    if (!py) return resolve({ ok: false, why: BRIDGE_CLI ? 'no-python' : 'no-bridge' });
    let c; try { c = spawn(py, ['-X', 'utf8', ...pyArgs], { stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true }); } catch (e) { return resolve({ ok: false, why: 'failed', error: String(e.message || e) }); }
    let out = '', err = ''; const t = setTimeout(() => { try { c.kill(); } catch { /* gone */ } }, 20000);
    c.stdout.setEncoding('utf8'); c.stderr.setEncoding('utf8');
    c.stdout.on('data', (d) => { out += d; }); c.stderr.on('data', (d) => { err += d; });
    c.on('error', (e) => { clearTimeout(t); resolve({ ok: false, why: 'failed', error: String(e.message || e) }); });
    c.on('close', (code) => { clearTimeout(t); let data = null; try { data = JSON.parse(out); } catch { /* not JSON */ } resolve(code === 0 && data ? { ok: true, data } : { ok: false, why: 'failed', error: (err || out).trim().slice(-400) || `exit ${code}` }); });
    c.stdin.on('error', () => {}); c.stdin.end(input, 'utf8');
  });
}
/** the bridge's CLI */
const bridge = (args, input = '') => runPy([BRIDGE_CLI, ...args], input);
/** the bridge's registered sessions: the 100 most recent through its own module (`status` shows 15, and a busy swarm
 *  pushes a waiting listener out of those within its one-minute heartbeat); `status` is the fallback */
const SESSIONS_PY = 'import sys, json; sys.path.insert(0, sys.argv[1]); from bridge import core; print(json.dumps(core.list_sessions(include_live_claude=False, limit=100)))';
async function sessions() {
  let r = BRIDGE_CLI ? await runPy(['-c', SESSIONS_PY, BRIDGE_ROOT]) : { ok: false };
  if (!r.ok) r = await bridge(['status', '--no-live']);
  return r.ok ? (r.data.registered_sessions || []) : [];
}
/** everything the bridge route needs in one run: the sessions above, plus each app's running agents (null = unknown) */
async function detect() {
  const r = BRIDGE_CLI ? await runPy([path.join(HERE, 'detect_agents.py'), BRIDGE_ROOT]) : { ok: false };
  if (r.ok && Array.isArray(r.data.sessions)) return { sessions: r.data.sessions, claude: r.data.claude, antigravity: r.data.antigravity };
  return { sessions: await sessions(), claude: null, antigravity: null };
}
/** the agent a project names in its studio.json: the app that directs the film ({ peer, app, mailbox }) */
function agentOf(p) {
  try {
    const a = JSON.parse(fs.readFileSync(path.join(p.root, 'studio.json'), 'utf8')).agent;
    if (a && (a.peer || a.app)) return { peer: appKey(a.peer || a.app), app: tidy(a.app || PEERS[a.peer] || a.peer).slice(0, 40), mailbox: typeof a.mailbox === 'string' && /^[\w.:-]{1,64}$/.test(a.mailbox) ? a.mailbox : null };
  } catch { /* no file, or no agent in it */ }
  return null;
}
/** (bridge) is a standby listener alive on this mailbox name: its heartbeat (one a minute) is fresh and its process
 *  exists. The bridge's own flag is not enough: it stays true after a listener is killed. */
function alive(list, peer, mailbox) {
  if (!mailbox) return false;
  const s = list.find((x) => x.peer === peer && x.session_id === mailbox), m = s && s.metadata;
  if (!m || m.standby !== true || !m.beat_at || !(Date.now() - Date.parse(m.beat_at) < 150e3)) return false;
  try { process.kill(m.pid, 0); return true; } catch (e) { return e.code === 'EPERM'; }
}
const OFFERED = new Map();   // project id -> key -> agent: what the last dialog on that project was offered
/** the agents this project's list can go to now, each under a key the page sends back */
async function agents(p) {
  const mine = agentOf(p), usable = !!(BRIDGE_CLI && findPython());
  const out = { project: mine, agents: [], apps: [], seen: [], bridge: usable, untaken: 0, dir: 'work/review' };
  // the project's own mailbox: the agents waiting on it are addresses; the ones that only came by are shown as news
  let mail = []; try { mail = mailAgents(p.root); out.untaken = mailUntaken(p.root); } catch { /* no mailbox folder yet */ }
  for (const a of mail) {
    if (a.waiting) out.agents.push({ key: 'mail:' + a.id, peer: appKey(a.app), kind: 'listener', route: 'mailbox', id: a.id, label: tidy(a.app).slice(0, 40), title: tidy(a.title).slice(0, 60) });
    else if (a.state === 'seen' && a.seen && Date.now() - Date.parse(a.seen) < 12 * 3600e3) out.seen.push({ app: tidy(a.app).slice(0, 40), title: tidy(a.title).slice(0, 60), at: a.seen });
  }
  const waitingApps = new Set(out.agents.map((a) => a.peer));
  if (usable) {
    const d = await detect();
    for (const peer of Object.keys(PEERS)) {
      if (waitingApps.has(peer)) continue;        // an app with an agent waiting is one entry, that agent
      if (mine && mine.peer === peer && alive(d.sessions, peer, mine.mailbox)) { out.agents.push({ key: 'listener:' + peer, peer, kind: 'listener', route: 'bridge', label: PEERS[peer], title: '' }); continue; }
      for (const s of Array.isArray(d[peer]) ? d[peer] : []) {
        if (!s || !/^[\w.:-]{1,80}$/.test(String(s.session || ''))) continue;
        out.agents.push({ key: `session:${peer}:${s.session}`, peer, kind: 'session', route: 'bridge', session: String(s.session), label: PEERS[peer], title: tidy(s.title || '').slice(0, 60), status: String(s.status || '') });
      }
    }
    // where a list can go when an app has nothing running: that app's own inbox on the bridge
    for (const peer of Object.keys(PEERS)) out.apps.push({ key: 'app:' + peer, peer, kind: 'app', route: 'bridge', label: PEERS[peer] });
  }
  // and always: the project's inbox, which any agent can check
  out.apps.push({ key: 'inbox', peer: '', kind: 'inbox', route: 'mailbox', label: '工程信箱' });
  OFFERED.set(p.id, new Map([...out.agents, ...out.apps].map((a) => [a.key, a])));
  return out;
}
const two = (n) => String(n).padStart(2, '0');
const dayTime = (d) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())} ${two(d.getHours())}:${two(d.getMinutes())}:${two(d.getSeconds())}`;
const tidy = (s) => String(s).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]/g, '');
const nameOf = (a) => (a.kind === 'inbox' ? '工程信箱（等 Agent 来取）' : a.kind === 'session' ? `${a.label} · ${a.title || '没有标题'}` : a.kind === 'listener' ? `${a.label}${a.title ? ' · ' + a.title : ''}（正在待命）` : a.label);
const PIC_MAX = 60, PIC_BYTES = 2 << 20, LIST_CHARS = 60000;
/** the pictures a send carries, by note number: { f, buf }. null when the request has no `pics` at all (a page from
 *  before pictures: nothing is said about them). One that is not a JPEG, is too large, or names a note the list does
 *  not have is left out, and the list then says that note has no picture. */
function takePics(body, lines) {
  if (!Array.isArray(body.pics)) return null;
  const frameOf = new Map();
  for (const l of lines) { const m = /^#(\d+) f(\d+)/.exec(l); if (m) frameOf.set(+m[1], +m[2]); }
  const out = new Map();
  for (const pic of body.pics.slice(0, PIC_MAX)) {
    const n = pic && Number.isInteger(pic.n) ? pic.n : 0;
    if (!frameOf.has(n) || out.has(n) || typeof pic.jpeg !== 'string' || pic.jpeg.length > PIC_BYTES * 1.4 || !/^[A-Za-z0-9+/]+=*$/.test(pic.jpeg)) continue;
    const buf = Buffer.from(pic.jpeg, 'base64'), z = buf.length;
    if (z < 200 || z > PIC_BYTES || buf[0] !== 0xff || buf[1] !== 0xd8 || buf[2] !== 0xff || buf[z - 2] !== 0xff || buf[z - 1] !== 0xd9) continue;
    out.set(n, { f: frameOf.get(n), buf });
  }
  return out;
}
async function sendNotes(p, body) {
  // the recipient: a key from the last dialog. An empty key is the project's inbox. A page loaded before agents were
  // detected still sends `peer`: that app's inbox on the bridge, and its listener when one is alive.
  const legacy = !body.agent && body.peer ? String(body.peer) : '';
  const key = legacy ? 'app:' + legacy : String(body.agent || 'inbox');
  const offered = OFFERED.get(p.id);
  const to = (offered && offered.get(key)) || (key === 'inbox' ? { key, peer: '', kind: 'inbox', route: 'mailbox', label: '工程信箱' } : null)
    || (/^app:/.test(key) && PEERS[key.slice(4)] && BRIDGE_CLI ? { key, peer: key.slice(4), kind: 'app', route: 'bridge', label: PEERS[key.slice(4)] } : null);
  if (!to) throw fail(400, 'unknown recipient: open the send dialog again');
  if (String(body.list || '').length > LIST_CHARS) throw fail(413, 'too large');
  const list = tidy(body.list || '').trim(), lines = list.split('\n').filter((l) => /^#\d+ /.test(l)), count = lines.length;
  if (!count) throw fail(400, 'no notes in the list');
  const info = describe(p), pv = info.preview, now = new Date();
  const dir = path.join(p.root, 'work', 'review');
  const stem0 = `${dayTime(now).replace(' ', '_').replace(/:/g, '')}_${p.id.replace(/[^\w-]/g, '_')}`;
  let stem = stem0; for (let i = 2; fs.existsSync(path.join(dir, stem + '.md')) || fs.existsSync(path.join(dir, stem)); i++) stem = `${stem0}_${i}`;   // a second send in the same second
  const file = path.join(dir, stem + '.md'), picDir = path.join(dir, stem);
  const rel = slash(path.relative(p.root, file));
  // the pictures first: a note whose picture could not be written is listed as having none
  const pics = takePics(body, lines), picName = (n, f) => `n${two(n)}_${frameName(f)}`;
  fs.mkdirSync(dir, { recursive: true });
  if (pics && pics.size) {
    fs.mkdirSync(picDir, { recursive: true });
    for (const [n, pic] of [...pics]) { try { fs.writeFileSync(path.join(picDir, picName(n, pic.f)), pic.buf); } catch { pics.delete(n); } }
  }
  const picLines = !pics ? [] : [
    `截图：每条批注一张，是那一帧现在的画面，上面画的点、圈、框、箭头或笔迹（颜色是他自己选的）是他标的位置${pics.size < count ? '；写着「没有截图」的，是那一帧没能渲出来' : ''}。改之前先看图。`,
    ...lines.map((l) => { const n = +/^#(\d+)/.exec(l)[1], pic = pics.get(n); return `#${n} ${pic ? slash(path.join(picDir, picName(n, pic.f))) : '没有截图'}`; }), ''];
  const text = [
    '【审片室批注】发信人是用户本人：他在审片室里点了「发送给 Agent」并确认过。' + (to.route === 'bridge' ? '这不是另一方 AI 的消息；在桥上回信会发给另一方 AI，到不了用户。' : '它经工程自己的信箱送到，没有回信通道。'),
    `工程：${slash(p.root)}`,
    `片名：${p.name}`,
    `页面：${p.page}`,
    pv ? `预览：${pv.file}（指纹 ${pv.sha8}，${dayTime(new Date(pv.mtime))} 渲${pv.changed.length ? `；之后有 ${pv.changed.length}${pv.changed.length >= 40 ? '+' : ''} 个工程文件改过` : ''}）` : '预览：没有，批注写在网页现算的画面上',
    `发出：${dayTime(now)}，收件人 ${nameOf(to)}`,
    `存档：${slash(file)}`,
    `共 ${count} 条。下面第一行是片名、预览文件名和指纹；位置是画面宽、高的百分比。`,
    '', list, '', ...picLines,
  ].join('\n');
  fs.writeFileSync(file, text, 'utf8');
  // one send, one route
  let sent = false, live = false, how = '', id = null, why = null, error = null, addressed = null;
  if (to.route === 'mailbox') {
    try {
      live = to.kind === 'listener' && mailAgents(p.root).some((a) => a.id === to.id && a.waiting);   // checked again: it may have gone
      id = mailDeliver(p.root, { to: to.kind === 'listener' ? to.id : null, file: rel, name: p.name, count });
      sent = true; addressed = live ? 'agent' : null;
      how = live ? '它正在等，马上收到' : to.kind === 'listener' ? '它刚才还在等，现在不在了：清单留在工程信箱，等 Agent 来取' : '放进工程信箱，等 Agent 来取';
    } catch (e) { why = 'failed'; error = String(e.message || e); }
  } else {
    const mine = agentOf(p);
    live = !!((to.kind === 'listener' || legacy) && mine && mine.peer === to.peer && alive(await sessions(), to.peer, mine.mailbox));
    const address = to.kind === 'session' ? to.session : live ? mine.mailbox : null;
    const r = await bridge(['send', '--from', 'user', '--to', to.peer, '--kind', 'studio-notes', '--subject', `审片室批注：${p.name}（${count} 条）`, ...(address ? ['--to-session', address] : [])], text);
    sent = !!(r.ok && r.data && r.data.id); id = sent ? r.data.id : null; why = sent ? null : (r.why || 'failed'); error = sent ? null : (r.error || null);
    addressed = !sent ? null : live ? 'mailbox' : to.kind === 'session' ? 'session' : null;
    how = live ? `它在待命，信箱 ${mine.mailbox}` : to.kind === 'session' ? `只发给这一个${to.peer === 'claude' ? '会话' : '对话'}，它下一次运行时收到` : '没有写收件会话，它下次有会话开口时收到';
  }
  const result = sent
    ? `发送结果：已发给 ${nameOf(to)}（消息 ${id}；${how}）`
    : `发送结果：没有发出去（${why === 'no-bridge' ? '这台机器上没有这条通道' : why === 'no-python' ? '没有找到 Python，这条通道用不了' : (error || '出错')}）`;
  try { fs.appendFileSync(file, result + '\n', 'utf8'); } catch { /* the list itself is already on disk */ }
  return { saved: true, file: rel, count, pics: pics ? pics.size : null, picDir: pics && pics.size ? slash(path.relative(p.root, picDir)) : null, sent, why, error, route: to.route, key: to.key, peer: to.peer || null, kind: to.kind, label: to.label, title: to.title || '', name: nameOf(to),
    listening: sent && live, addressed, messageId: id };
}
const readBody = (req, cap) => new Promise((resolve, reject) => {
  let n = 0; const parts = [];
  req.on('data', (d) => { n += d.length; if (n > cap) { reject(fail(413, 'too large')); req.destroy(); } else parts.push(d); });
  req.on('end', () => resolve(Buffer.concat(parts).toString('utf8'))); req.on('error', reject);
});
/** this server's own name and port, as a browser on this machine writes them */
const ownHost = (h) => { const m = /^(localhost|127\.0\.0\.1):(\d+)$/i.exec(h || ''); return !!m && +m[2] === server.address().port; };
function guardSend(req) {
  let origin = ''; try { const o = new URL(req.headers.origin || ''); origin = o.protocol === 'http:' ? o.host : ''; } catch { /* missing or malformed */ }
  if (!ownHost(origin)) throw fail(403, 'forbidden: origin');
  if (req.headers['x-studio-token'] !== TOKEN) throw fail(403, 'forbidden: token');
  if (!/^application\/json\b/i.test(req.headers['content-type'] || '')) throw fail(415, 'json only');
}

const server = http.createServer(async (req, res) => {
  try {
    const u = new URL(req.url, 'http://127.0.0.1');
    const seg = u.pathname.split('/').filter(Boolean).map(decodeURIComponent);
    if (!ownHost(req.headers.host)) throw fail(403, 'forbidden: host');   // reached under another name (DNS rebinding): nothing is served
    if (req.method === 'POST' && u.pathname === '/api/send') {
      guardSend(req);
      let body; try { body = JSON.parse(await readBody(req, 24 << 20)); } catch (e) { throw e.code ? e : fail(400, 'bad json'); }   // the list is capped in sendNotes; the room is for the pictures
      return json(res, await sendNotes(proj(String(body.id || '')), body));
    }
    if (req.method === 'POST' && u.pathname === '/api/render') {      // the client's 「渲染」 or 「停止」: the command is built here, the request only names frames
      guardSend(req);
      let body; try { body = JSON.parse(await readBody(req, 4 * 1024)); } catch (e) { throw e.code ? e : fail(400, 'bad json'); }
      const p = proj(String(body.id || ''));
      return json(res, body.stop ? { stopped: stopRender() } : startRender(p, body));
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') { res.writeHead(405); return res.end(); }
    if (u.pathname === '/') return sendFile(req, res, path.join(HERE, 'ui', 'index.html'));
    if (u.pathname === '/favicon.ico') { res.writeHead(204); return res.end(); }
    if (seg[0] === 'ui') { const f = path.join(HERE, 'ui', ...seg.slice(1)); if (!inside(path.join(HERE, 'ui'), f)) throw Object.assign(new Error('forbidden'), { code: 403 }); return sendFile(req, res, f); }
    if (u.pathname === '/api/ping') return json(res, { room: ROOM, mode: FOLDER ? 'folder' : 'list', root: FOLDER ? slash(FOLDER) : null, pid: process.pid, build: BUILD, home: HOME, page: Date.now() - PAGE_SEEN < 90e3 });   // never `studio`: see the header
    if (u.pathname === '/api/info') return json(res, { mode: FOLDER ? 'folder' : 'list', folder: FOLDER ? slash(FOLDER) : null, name: FOLDER ? path.basename(FOLDER) : null, pages: projects().length, token: TOKEN });
    if (u.pathname === '/api/agents') return json(res, await agents(proj(u.searchParams.get('id'))));
    if (u.pathname === '/api/waiting') {               // for the page's status line: the mailbox's files only, nothing is run
      const p = proj(u.searchParams.get('id'));
      if (u.searchParams.get('bye')) { PAGE_SEEN = 0; return json(res, {}); }      // the page is closing
      PAGE_SEEN = Date.now();
      let mail = [], n = 0; try { mail = mailAgents(p.root); n = mailUntaken(p.root); } catch { /* no mailbox folder yet */ }
      return json(res, { waiting: mail.filter((a) => a.waiting).map((a) => ({ app: tidy(a.app).slice(0, 40), title: tidy(a.title).slice(0, 60) })),
        seen: mail.filter((a) => !a.waiting && a.state === 'seen' && a.seen && Date.now() - Date.parse(a.seen) < 12 * 3600e3).map((a) => ({ app: tidy(a.app).slice(0, 40), at: a.seen })), untaken: n });
    }
    if (u.pathname === '/api/projects') return json(res, projects().map((p) => ({ id: p.id, name: p.name })));
    if (u.pathname === '/api/project') return json(res, describe(proj(u.searchParams.get('id'))));
    if (u.pathname === '/api/cache') return json(res, cacheState(proj(u.searchParams.get('id')), +u.searchParams.get('since') || 0));
    if (u.pathname === '/api/waveform') {
      const p = proj(u.searchParams.get('id')), a = audioOf(p), T = timing(path.resolve(p.root, p.page));
      if (!a) return json(res, { n: 0, peaks: [] });
      return json(res, await waveform(a.file, Math.min(20000, +u.searchParams.get('n') || 4000), a.from === 'page' ? a.offset : 0, a.from === 'page' && T.n ? T.n / T.fps : 0));
    }
    if (u.pathname === '/api/framegrid') {                  // test aid: ?src=cache reads the cached frame, else the preview video's
      const p = proj(u.searchParams.get('id')), f = +u.searchParams.get('f');
      if (u.searchParams.get('src') === 'cache') { const c = cacheOf(p), file = path.join(c.dir, frameName(f)); return json(res, { f, grid: f >= 0 && f < c.n && fs.existsSync(file) ? cacheGrid(file) : [] }); }
      const pv = previewOf(p); return json(res, { f, grid: pv ? frameGrid(pv, f) : [] });
    }
    if (seg[0] === 'frame') {                               // one cached frame: /frame/<id>/<n>.jpg
      const c = cacheOf(proj(seg[1])), f = /^\d{1,7}\.jpg$/.test(seg[2] || '') ? parseInt(seg[2], 10) : -1;
      if (f < 0 || f >= c.n || !(c.mt[f] > 0)) { res.writeHead(404); return res.end('not rendered'); }
      return sendFile(req, res, path.join(c.dir, frameName(f)), { 'Cache-Control': 'no-store' });
    }
    if (seg[0] === 'media' && seg[2] === 'preview') { const pv = previewOf(proj(seg[1])); if (!pv) { res.writeHead(404); return res.end('no preview'); } return sendFile(req, res, pv); }
    if (seg[0] === 'media' && seg[2] === 'audio') { const a = audioOf(proj(seg[1])); if (!a) { res.writeHead(404); return res.end('no sound'); } return sendFile(req, res, a.file); }
    if (seg[0] === 'p') {
      const p = proj(seg[1]); const f = path.join(p.root, ...seg.slice(2)); if (!inside(p.root, f)) throw Object.assign(new Error('forbidden'), { code: 403 });
      if (u.searchParams.has('studio') && path.resolve(f).toLowerCase() === path.resolve(p.root, p.page).toLowerCase()) return sendPage(res, f);
      return sendFile(req, res, f);
    }
    res.writeHead(404); res.end('not found');
  } catch (e) {
    json(res, { error: String((e && e.message) || e) }, (e && e.code) || 500);
  }
});

const openBrowser = (url) => {
  if (has('--no-browser')) return;
  const [bin, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { const c = spawn(bin, args, { stdio: 'ignore', detached: true, windowsHide: true }); c.on('error', () => {}); c.unref(); } catch { /* the address is printed */ }
};
const ping = async (port) => { try { const r = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(800) }); return r.ok ? await r.json() : { other: true }; } catch (e) { return e && e.name === 'TimeoutError' ? { other: true } : null; } };
const listen = (port) => new Promise((resolve) => { server.once('error', () => resolve(false)); server.listen(port, '127.0.0.1', () => resolve(true)); });

const LIST_PORT = 5189;
if (has('--print-port')) { console.log(FOLDER ? portOf(FOLDER) : +opt('--port', LIST_PORT)); process.exit(0); }
if (!FOLDER) {
  const PORT = +opt('--port', process.env.PORT || LIST_PORT);
  pruneCaches();
  // an older build of this copy on the port goes, as in folder mode: its page files on disk are already the new ones
  let up = await listen(PORT);
  if (!up) {
    let who = await ping(PORT);
    if (who && who.room === ROOM && who.build === BUILD) { console.log(`Chiaki Studio already running: http://localhost:${PORT}/`); if (has('--open')) openBrowser(`http://localhost:${PORT}/`); process.exit(0); }
    if (who && who.room === ROOM && who.mode === 'list' && (!who.home || who.home === HOME)) {
      console.log('Chiaki Studio: replacing an older copy on this port');
      try { process.kill(who.pid); } catch { /* already gone */ }
      for (let k = 0; k < 40 && (who = await ping(PORT)); k++) await new Promise((r) => setTimeout(r, 150));
      up = await listen(PORT);
    }
  }
  if (!up) { console.error(`Chiaki Studio: port ${PORT} is taken by something else`); process.exit(1); }
  console.log(`Chiaki Studio  http://localhost:${PORT}/   (projects: ${REG}, ffmpeg: ${FF})`);
  if (has('--open')) openBrowser(`http://localhost:${PORT}/`);
} else {
  if (!fs.existsSync(FOLDER)) { console.error('Chiaki Studio: no such folder ' + FOLDER); process.exit(1); }
  // the folder's own port; a Studio already serving this folder there only gets the browser opened
  let port = portOf(FOLDER), up = false;
  for (let i = 0; i < 20 && !up; i++, port++) {
    let who = await ping(port);
    if (who && who.room === ROOM && who.root && who.root.toLowerCase() === slash(FOLDER).toLowerCase()) {
      if (who.build === BUILD || (who.home && who.home !== HOME)) { console.log(`Chiaki Studio already running for this folder: http://localhost:${port}/`); if (has('--open')) openBrowser(`http://localhost:${port}/`); process.exit(0); }
      // an older build of this copy serves the folder: its page files on disk are already the new ones, so it goes
      // (a Studio started from another copy of the skill has its own page files, and stays)
      console.log('Chiaki Studio: replacing an older copy that serves this folder');
      try { process.kill(who.pid); } catch { /* already gone */ }
      for (let k = 0; k < 40 && (who = await ping(port)); k++) await new Promise((r) => setTimeout(r, 150));
    }
    if (who) continue;                      // something else lives here
    up = await listen(port);
    if (up) { console.log(`Chiaki Studio  http://localhost:${port}/   (folder: ${FOLDER}, ffmpeg: ${FF})`); if (has('--open')) openBrowser(`http://localhost:${port}/`); break; }
  }
  if (!up) { console.error('Chiaki Studio: no free port near ' + portOf(FOLDER)); process.exit(1); }
}
