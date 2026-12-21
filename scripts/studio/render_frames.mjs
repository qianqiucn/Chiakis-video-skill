#!/usr/bin/env node
// T3 Studio's frame renderer: draws frames of one page into the Studio's frame cache, one JPEG a frame, in the order
// asked, so the Studio can show each frame the moment it lands and play whatever is already there.
//   node render_frames.mjs <page.html> <cache dir> --frames "120-300,0-119" [--fps 24] [--base 0]
//        [--scale 0.6667] [--quality 84] [--workers 2] [--frame-timeout 60] [--stop-on-stdin]
// The Studio's server starts it (POST /api/render), through scripts/run_queue.py web when that is there: it starts
// headless Chrome. By hand it works the same way. It drives Chrome with _cdp_frames.mjs beside it, not the skill's
// scripts/_cdp.mjs (see that file's header).
//   <cache dir>/f000123.jpg   frame 123 of the page, counted from the page's first frame; --base is the page's first
//                             frame on the engine's clock (round(T3_CONFIG.start * fps)), so the page is sought to
//                             (base + frame + 0.5) / fps, the middle of the frame, as render_fast.mjs does
//   --scale 0.6667            the page still draws at 1920x1080; the screenshot is taken at 1280x720
// A frame's file time is not when it was written: it is when the page that drew it began to load. The server compares
// it with the newest project file, so a frame drawn by a page loaded before an edit reads as out of date.
// Lines for the server start with @@ (anything else is for a person reading the log):
//   @@PAGE <ms>           a page begins to load; the frames it draws carry this time
//   @@READY               the first page is up: frames follow
//   @@F <frame> <ms>      that frame is in the cache
//   @@X <frame>           that frame is withdrawn (drawn while the WebGL context was lost); it is drawn again
//   @@E <text>            the page threw while drawing, one line per kind
//   @@DONE <frames> <seconds>   or   @@STOPPED <frames> <seconds>
// Exit 0 = done or stopped; 2 = done, and the page threw on some frames; 1 = could not finish.
import fs from 'node:fs';
import path from 'node:path';
import { openPage, parseFrames, workerCount, sleep } from './_cdp_frames.mjs';   // the Studio's own copy: see its header

const argv = process.argv.slice(2);
const flagsWithValue = new Set(['--frames', '--fps', '--base', '--scale', '--quality', '--workers', '--frame-timeout']);
const pos = [];
for (let i = 0; i < argv.length; i++) { if (flagsWithValue.has(argv[i])) i++; else if (!argv[i].startsWith('--')) pos.push(argv[i]); }
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] != null ? argv[i + 1] : d; };
const [page, dir] = pos;
if (!page || !dir || !opt('--frames', '')) {
  console.log('usage: node render_frames.mjs <page.html> <cache dir> --frames "120-300,0-119" [--fps 24] [--base 0] [--scale 0.6667] [--quality 84] [--workers 2] [--stop-on-stdin]');
  process.exit(1);
}
const fps = +opt('--fps', 24), base = Math.round(+opt('--base', 0)), scale = +opt('--scale', 0.6667);
const quality = Math.max(40, Math.min(100, Math.round(+opt('--quality', 84))));
const frameTimeoutMs = Math.max(5, +opt('--frame-timeout', 60)) * 1000;
let queue;
try { queue = parseFrames(opt('--frames', '')); } catch (e) { console.error('render_frames: ' + e.message); process.exit(1); }
if (!(fps > 0) || !queue.length || !fs.existsSync(page)) { console.error('render_frames: nothing to draw (page, fps or frames)'); process.exit(1); }
fs.mkdirSync(dir, { recursive: true });

const fileOf = (f) => path.join(dir, `f${String(f).padStart(6, '0')}.jpg`);
const say = (line) => process.stdout.write(line + '\n');
const total = queue.length, t0 = Date.now();
let wrote = 0, stopping = false, ready = false, fatal = null;
const kinds = new Set();
const onRenderError = (r, line) => { if (!kinds.has(line)) { kinds.add(line); say('@@E ' + line.replace(/\s+/g, ' ')); } };

function stop() { stopping = true; }
process.once('SIGINT', stop); process.once('SIGTERM', stop);
if (argv.includes('--stop-on-stdin')) {
  // the server's end of the pipe: a STOP line, or the pipe closing because the server is gone
  process.stdin.on('data', (d) => { if (/STOP/.test(String(d))) stop(); });
  process.stdin.on('end', stop); process.stdin.on('error', stop);
  process.stdin.resume();
}

function put(f, buf, stamp) {
  const dst = fileOf(f), tmp = dst + '.part', s = stamp / 1000;
  fs.writeFileSync(tmp, buf);
  fs.utimesSync(tmp, s, s);
  for (let i = 0; ; i++) { try { fs.renameSync(tmp, dst); break; } catch (e) { if (i >= 5) throw e; const until = Date.now() + 40; while (Date.now() < until) { /* the file is being read: a moment */ } } }
  wrote++;
  say(`@@F ${f} ${stamp}`);
}

async function worker(w) {
  let pg = null, stamp = 0, cpu = null, lost = 0, gpuRetries = 0, fails = 0;
  const unchecked = [];                    // frames written since the page's WebGL was last seen whole
  const mine = [];                         // frames to draw again, before anything from the shared queue
  const open = async () => {
    stamp = Date.now(); say(`@@PAGE ${stamp}`);
    pg = await openPage(page, { onRenderError, callTimeout: frameTimeoutMs, motion: false, cpu });
    lost = 0;
    if (!ready) { ready = true; say('@@READY'); }
  };
  const shut = async () => { const p = pg; pg = null; if (p) { try { await p.close(); } catch { /* gone */ } } };
  const check = async () => {
    if (!unchecked.length || !pg) return;
    const gl = await pg.glState(frameTimeoutMs), now = gl ? gl.lost || 0 : 0;
    if (now > lost) {
      // every frame since the last clean check may have been drawn blank: take them back and draw them again
      for (const f of unchecked) { try { fs.rmSync(fileOf(f), { force: true }); } catch { /* next */ } wrote--; say(`@@X ${f}`); }
      mine.unshift(...unchecked.splice(0));
      await shut();
      if (++gpuRetries > 1) { if (cpu) throw new Error(`WebGL context lost again on the software path (worker ${w})`); cpu = true; }
      console.error(`[render_frames] WebGL context lost on worker ${w}: drawing ${mine.length} frame(s) again${cpu ? ' on the software path' : ''}`);
      await open();
      return;
    }
    lost = now; unchecked.length = 0;
  };
  try {
    await open();
    let lastCheck = Date.now();
    while (!stopping && !fatal) {
      const f = mine.length ? mine.shift() : queue.shift();
      if (f == null) { if (unchecked.length) { await check(); if (mine.length) continue; } break; }
      try {
        if (!pg || pg.isDead()) await open();
        const buf = await pg.shot((base + f + 0.5) / fps, { format: 'jpeg', quality, scale, timeoutMs: frameTimeoutMs });
        put(f, buf, stamp); unchecked.push(f); fails = 0;
      } catch (e) {
        console.error(`[render_frames] worker ${w} f${f}: ${e.message || e}`);
        // the page is gone, so the frames it wrote since its last clean check cannot be vouched for either
        for (const g of unchecked) { try { fs.rmSync(fileOf(g), { force: true }); } catch { /* next */ } wrote--; say(`@@X ${g}`); }
        mine.unshift(...unchecked.splice(0), f);
        await shut();
        if (++fails > 2) throw new Error(`frame ${f} failed ${fails} times: ${e.message || e}`);
        if (fails === 2) cpu = true;       // the last try goes without the GPU
        await sleep(300);
        continue;
      }
      if (unchecked.length >= 24 || Date.now() - lastCheck > 5000) { await check(); lastCheck = Date.now(); }
    }
    if (!fatal) await check();
  } catch (e) {
    fatal = fatal || e;
  } finally {
    await shut();
  }
}

const W = Math.min(workerCount(opt('--workers', 2)), total);
console.log(`[render_frames] ${total} frame(s) of ${page} -> ${dir}, ${W} worker(s), scale ${scale}, jpeg ${quality}`);
await Promise.all(Array.from({ length: W }, (_, i) => worker(i)));
const secs = ((Date.now() - t0) / 1000).toFixed(1);
if (fatal) { console.error('[render_frames] ' + (fatal.message || fatal)); say(`@@FAILED ${String(fatal.message || fatal).replace(/\s+/g, ' ').slice(0, 300)}`); process.exit(1); }
say(`${stopping && queue.length ? '@@STOPPED' : '@@DONE'} ${wrote} ${secs}`);
process.exit(kinds.size ? 2 : 0);
