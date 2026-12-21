// Player test: smoothness and frame mapping of rendered frames, and what the page alone can do, in a real Chrome
// driven over the DevTools protocol.
//   node test_player.mjs [--url http://localhost:4173/?p=linjiexian] [--spots 120,720,1300] [--secs 20] [--live-secs 8] [--json out.json]
// Run through scripts/run_queue.py web (it starts a Chrome). The studio server must be running, on a film that has a
// preview video: the Studio unpacks it into its frame cache, and this test plays the cache.
// Pass lines: at every spot the frames come from the cache, at most 1 % of them skipped between the first and the last
// one shown, the first within half a second, the clock on time; 40 random frames each show the frame of the same
// number in the preview video; exit 0 / 2. Each play starts from a settled pause: a frame the page is still drawing
// for the pause keeps the graphics card busy, and that is the film's cost, not the player's.
// --live-secs N also plays N seconds from the first spot as if nothing were rendered and reports how many frames a
// second the page drew and whether the clock kept time (reported, not judged: it is the film's own cost).
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const URL0 = opt('--url', 'http://localhost:4173/');
const SPOTS = opt('--spots', '120,720,1300').split(',').map(Number);
const SECS = +opt('--secs', 20), LIVE = +opt('--live-secs', 0);
import { CHROME } from '../_paths.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-'));
// --disable-audio-output: a fake sound output that keeps real time, so the test measures the Studio and not this machine's
// sound card.
const proc = spawn(CHROME, ['--headless=new', '--use-angle=d3d11', '--ignore-gpu-blocklist', '--mute-audio', '--disable-audio-output', '--autoplay-policy=no-user-gesture-required',
  `--user-data-dir=${prof}`, '--remote-debugging-port=0', '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });
let port = 0;
for (let i = 0; i < 150 && !port; i++) { try { port = +fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} if (!port) await sleep(100); }
const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let seq = 0; const pend = new Map(); const errors = [];
ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); } else if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.text); else if (m.method === 'Log.entryAdded' && m.params.entry.level === 'error') { if (!/favicon/.test(m.params.entry.url || '')) errors.push(m.params.entry.text + ' ' + (m.params.entry.url || '')); } };
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pend.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result.result.value; };
const until = async (expr, ms, every = 200) => { for (let t = 0; t < ms; t += every) { if (await ev(`return !!(${expr})`).catch(() => false)) return true; await sleep(every); } return false; };
/** play ms from frame f0 and return the frames that came on screen */
const playFrom = (f0, ms) => ev(`const T=__studioTest; T.pause(); await T.seekAndWait(${f0}); for (let i = 0; i < 900 && !T.settled(); i++) await new Promise(r=>setTimeout(r,100)); await new Promise(r=>setTimeout(r,400));
  T.record(true); const t0=performance.now(); T.play();
  await new Promise(r=>setTimeout(r,${ms})); const cur=__studio.cur, el=performance.now()-t0; T.pause(); const log=T.record(false); return { log, cur, el, firstMs: log.length ? Math.round(log[0].t - t0) : null }`);

let code = 0; const out = { url: URL0, smooth: [], mapping: null, live: null, errors };
try {
  await send('Runtime.enable'); await send('Log.enable'); await send('Page.enable');
  await send('Page.navigate', { url: URL0 });
  await until(`window.__studio && __studio.frames && __studio.wave && __studioTest.cache().n`, 20000, 100);
  // the preview video is unpacked into the frame cache the first time the film is opened
  const tU = Date.now();
  await until(`(() => { const k = __studioTest.cache(); return k.none === 0 && !(k.unpack && k.unpack.running); })()`, 300000, 300);
  const base = await ev(`const S=__studio, k=__studioTest.cache(); return { frames:S.frames, fps:S.fps, shots:S.shots.length, id:S.proj.id, hidden:document.hidden, sound:S.proj.audio && S.proj.audio.from, cache:{ none:k.none, stale:k.stale, fresh:k.fresh, where:k.where } }`);
  base.unpackSeconds = +((Date.now() - tU) / 1000).toFixed(1);
  out.base = base;
  if (base.cache.none) throw new Error(`the cache is not full: ${base.cache.none} frame(s) missing (does the film have a preview video?)`);
  for (const f0 of SPOTS) {
    const p = await playFrom(f0, SECS * 1000);
    const seen = [...new Set(p.log.map((x) => x.f))]; let skipped = 0; for (let i = 1; i < seen.length; i++) if (seen[i] - seen[i - 1] > 1) skipped += seen[i] - seen[i - 1] - 1;
    const span = seen.length ? seen[seen.length - 1] - seen[0] + 1 : 0;
    const r = { from: f0, seconds: +(p.el / 1000).toFixed(2), presented: seen.length, span, first: seen[0], last: seen[seen.length - 1], firstMs: p.firstMs, skipped, fromCache: p.log.every((x) => x.src === 'cache'),
      fps: +(seen.length / (p.el / 1000)).toFixed(2), clockOff: +(p.cur - f0 - (p.el / 1000) * base.fps).toFixed(1) };
    r.dropPct = +(100 * skipped / Math.max(1, span)).toFixed(2);
    r.gaps = p.log.map((x, i) => (i && x.f - p.log[i - 1].f > 1 ? `f${p.log[i - 1].f}→f${x.f}` : '')).filter(Boolean).slice(0, 8);
    out.smooth.push(r);
    if (!r.fromCache || !span || r.dropPct > 1 || r.firstMs > 500 || span < Math.min((p.el / 1000) * base.fps, base.frames - f0) * 0.95 || (p.cur < base.frames - 1 && Math.abs(r.clockOff) > 8)) code = 2;
  }
  // frame mapping: the frame the player shows at f is frame f of the preview video, not a neighbour
  const id = base.id; let rnd = 12345; const next = () => (rnd = (rnd * 1103515245 + 12345) >>> 0) / 4294967296;
  const picks = []; while (picks.length < 40) { const f = 2 + Math.floor(next() * (base.frames - 4)); if (!picks.includes(f)) picks.push(f); }
  // ffmpeg's grey comes out full range, like the RGB the page reads
  const grid = async (f) => { for (let i = 0; ; i++) { try { return (await (await fetch(`${new URL(URL0).origin}/api/framegrid?id=${id}&f=${f}`)).json()).grid; } catch (e) { if (i >= 3) throw new Error(`framegrid f${f}: ${e.message} ${(e.cause && (e.cause.code || e.cause.message)) || ''}`); await sleep(300); } } };
  // residual of the page's grid against a decoded frame's grid after the best gain and offset: brightness range and
  // transfer differ between the browser and ffmpeg, the picture's pattern does not
  const resid = (p, c) => { const n = p.length, mp = p.reduce((s, x) => s + x, 0) / n, mc = c.reduce((s, x) => s + x, 0) / n; let cov = 0, vc = 0; for (let i = 0; i < n; i++) { cov += (p[i] - mp) * (c[i] - mc); vc += (c[i] - mc) ** 2; } const g = vc > 1e-6 ? cov / vc : 0; let r = 0; for (let i = 0; i < n; i++) r += (p[i] - mp - g * (c[i] - mc)) ** 2; return r; };
  const rows = [];
  for (const f of picks) {
    const got = await ev(`const T=__studioTest; const r = await T.seekAndWait(${f}); for (let i = 0; i < 200 && T.painted() !== ${f}; i++) await new Promise(q => setTimeout(q, 15)); return { cur: r.cur, painted: T.painted(), grid: T.grid() }`);
    const d = [resid(got.grid, await grid(f - 1)), resid(got.grid, await grid(f)), resid(got.grid, await grid(f + 1))];
    const sorted = [...d].sort((x, y) => x - y);
    const distinct = sorted[0] < 0.6 * sorted[1];   // only a clear winner can tell which frame is on screen
    rows.push({ f, counter: got.cur, shown: got.painted, sad: d.map((x) => Math.round(x)), best: f - 1 + d.indexOf(sorted[0]), distinct });
  }
  const judged = rows.filter((r) => r.distinct);
  out.mapping = { picked: rows.length, judged: judged.length, right: judged.filter((r) => r.best === r.f).length, counterRight: rows.filter((r) => r.counter === r.f && r.shown === r.f).length, rows };
  if (out.mapping.right !== judged.length || out.mapping.counterRight !== rows.length) code = 2;
  // what the page alone can do, on this film and this machine
  if (LIVE > 0) {
    await ev(`__studioTest.pause(); __studioTest.blind(true); return 1`);       // nothing counts as rendered: the page comes in
    const ready = await until(`__studioTest.liveState() === 'ready'`, 120000);
    const p = ready ? await playFrom(SPOTS[0], LIVE * 1000) : { log: [], cur: SPOTS[0], el: 1 };
    await ev(`__studioTest.blind(false); return 1`);
    const seen = [...new Set(p.log.map((x) => x.f))];
    out.live = { ready, from: SPOTS[0], seconds: +(p.el / 1000).toFixed(2), drawn: seen.length, fps: +(seen.length / (p.el / 1000)).toFixed(1), fromPage: p.log.every((x) => x.src === 'live'), clockOff: +(p.cur - SPOTS[0] - (p.el / 1000) * base.fps).toFixed(1) };
  }
} catch (e) { out.fatal = String(e && e.message || e); code = 1; }
try { ws.close(); } catch {}
try { proc.kill(); } catch {}
await sleep(300); try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
if (opt('--json', '')) fs.writeFileSync(opt('--json', ''), JSON.stringify(out, null, 1));
console.log(JSON.stringify({ ...out, mapping: out.mapping && { ...out.mapping, rows: undefined } }, null, 1));
process.exit(code);
