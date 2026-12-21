// Studio test, slice 2: review notes (real mouse events) and the live frame (the page's own drawing of the paused frame).
//   node test_studio.mjs [--url http://localhost:4173/?p=linjiexian] [--frames 761,607,1482] [--json out.json] [--shot out.png]
// Run through scripts/run_queue.py web (it starts a Chrome). The studio server must be running.
// The film must have a preview video: the Studio unpacks it into its frame cache, which this test compares against.
// Pass lines: the fix list matches its format exactly; the live page loads with 0 failed requests; at each frame the
// live picture correlates with the cached frame of the same number (>= 0.9) and more than with a frame 2 s away; exit 0 / 2.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const URL0 = opt('--url', 'http://localhost:4173/');
const FRAMES = opt('--frames', '761,607,1482').split(',').map(Number);
import { CHROME } from '../_paths.mjs';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-'));
  // --disable-audio-output: a fake sound output that keeps real time.
// (an <audio> reported playing while its time stood still), and the film's page then came up late or not at all.
const proc = spawn(CHROME, ['--headless=new', '--use-angle=d3d11', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--mute-audio', '--disable-audio-output', '--autoplay-policy=no-user-gesture-required',
  `--user-data-dir=${prof}`, '--remote-debugging-port=0', '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });
let port = 0;
for (let i = 0; i < 150 && !port; i++) { try { port = +fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch {} if (!port) await sleep(100); }
const tabs = await (await fetch(`http://127.0.0.1:${port}/json`)).json();
const ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
await new Promise((r) => { ws.onopen = r; });
let seq = 0; const pend = new Map(); const errors = [], failed = [];
ws.onmessage = (e) => {
  const m = JSON.parse(e.data);
  if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
  if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
  if (m.method === 'Network.loadingFailed' && !m.params.canceled) failed.push(`failed ${m.params.errorText} ${m.params.requestId}`);
  if (m.method === 'Network.responseReceived' && m.params.response.status >= 400 && !/favicon/.test(m.params.response.url)) failed.push(`${m.params.response.status} ${m.params.response.url}`);
};
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pend.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result.result.value; };
const mouse = (type, x, y, extra = {}) => send('Input.dispatchMouseEvent', { type, x, y, button: 'left', buttons: type === 'mouseReleased' ? 0 : 1, clickCount: 1, ...extra });
const key = async (k, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); };

let code = 0; const out = { url: URL0, notes: null, live: null, errors, failed };
try {
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL0 });
  for (let i = 0; i < 100; i++) { if (await ev(`return !!(window.__studio && __studio.frames && __studio.wave && __studioTest.cache().n)`).catch(() => false)) break; await sleep(100); }
  // the preview video is unpacked into the frame cache the first time the film is opened
  for (let i = 0; i < 1000; i++) { if (await ev(`const k = __studioTest.cache(); return k.none === 0 && !(k.unpack && k.unpack.running)`).catch(() => false)) break; await sleep(300); }
  const base = await ev(`const S=__studio; __studioTest.clearNotes(); return { frames:S.frames, fps:S.fps, shots:S.shots.length, fromTable:S.fromTable, texts:S.texts.length, name:S.proj.name, file:S.proj.preview.file.split('/').pop(), sha8:S.proj.preview.sha8 }`);
  out.base = base;

  // ---- notes: a click drops a pin, a drag circles a region; the fix list has one exact format
  const f0 = FRAMES[0];
  await ev(`await __studioTest.seekAndWait(${f0}); return 1`);
  const box = await ev(`const r=document.getElementById('marks').getBoundingClientRect(); return { x:r.left, y:r.top, w:r.width, h:r.height }`);
  const at = (px, py) => [box.x + box.w * px, box.y + box.h * py];
  let [x, y] = at(0.62, 0.31);
  await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y);
  await sleep(120);
  await send('Input.insertText', { text: '光晕太大' }); await key('Enter', 'Enter', 13);
  let [x1, y1] = at(0.55, 0.20), [x2, y2] = at(0.70, 0.40);
  await mouse('mousePressed', x1, y1); await mouse('mouseMoved', (x1 + x2) / 2, (y1 + y2) / 2); await mouse('mouseMoved', x2, y2); await mouse('mouseReleased', x2, y2);
  await sleep(120);
  await send('Input.insertText', { text: '这块太暗' }); await key('Enter', 'Enter', 13);
  [x, y] = at(0.10, 0.90);
  await mouse('mousePressed', x, y); await mouse('mouseReleased', x, y); await sleep(120); await key('Escape', 'Escape', 27);   // a dropped note leaves nothing
  const list = await ev(`return __studioTest.fixList()`);
  const shot = await ev(`const S=__studio; for (const s of S.shots) if (${f0} >= s.from && ${f0} <= s.to) return s.id; return ''`);
  const t = (f0 / base.fps).toFixed(2);
  const want = [`${base.name} ${base.file} ${base.sha8}`, `#1 f${f0}（${t} s，${shot}）位置 62%, 31%：光晕太大`, `#2 f${f0}（${t} s，${shot}）圈 55–70%, 20–40%：这块太暗`].join('\n');
  const marksOnFrame = await ev(`return document.querySelectorAll('#marks .pin').length + ':' + document.querySelectorAll('#marks .ring').length + ':' + document.querySelectorAll('#notes li').length`);
  out.notes = { ok: list === want && marksOnFrame === '2:1:2', got: list, want, marksOnFrame };
  if (!out.notes.ok) code = 2;
  if (opt('--shot', '')) { const png = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(opt('--shot', ''), Buffer.from(png.result.data, 'base64')); }
  await ev(`__studioTest.clearNotes(); return 1`);

  // ---- the live frame: the page's own drawing replaces the preview while paused
  const grab = async () => { const r = await ev(`const b=document.getElementById('pic').getBoundingClientRect(); return { x:b.left, y:b.top, width:b.width, height:b.height }`); return (await send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 320 / r.width } })).result.data; };
  const gridOf = (b64) => ev(`const im=new Image(); im.src='data:image/png;base64,${b64}'; await im.decode(); const c=document.createElement('canvas'); c.width=320; c.height=180; const x=c.getContext('2d'); x.drawImage(im,0,0,320,180); const d=x.getImageData(0,0,320,180).data, o=new Array(144).fill(0); for(let y=0;y<180;y++)for(let q=0;q<320;q++){const i=(y*320+q)*4;o[Math.floor(y/20)*16+Math.floor(q/20)]+=0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2];} return o.map(s=>s/400)`);
  const corr = (a, b) => { const n = a.length, ma = a.reduce((s, x) => s + x, 0) / n, mb = b.reduce((s, x) => s + x, 0) / n; let c = 0, va = 0, vb = 0; for (let i = 0; i < n; i++) { c += (a[i] - ma) * (b[i] - mb); va += (a[i] - ma) ** 2; vb += (b[i] - mb) ** 2; } return va && vb ? c / Math.sqrt(va * vb) : 0; };
  const hide = `document.getElementById('marks').style.visibility='hidden'; document.getElementById('src-tag').style.visibility='hidden';`;
  const tLoad = Date.now();
  const noLive = argv.includes('--no-live');   // a page with no film in it (the shot-table fixture) has no live frame to test
  if (!noLive) await ev(`__studioTest.setLive(true); return 1`);          // the page comes in when its drawing is wanted
  let state = noLive ? 'skipped' : 'off';
  for (let i = 0; i < 450 && (state === 'loading' || state === 'off'); i++) { await sleep(200); state = await ev(`return __studioTest.liveState()`); }
  out.live = { state, loadSeconds: +((Date.now() - tLoad) / 1000).toFixed(1), frames: [] };
  if (noLive) { /* nothing to compare */ }
  else if (state !== 'ready') code = 2;
  else {
    // the cached frame as the canvas holds it, whether or not the page's own frame covers it
    const canvasAt = (f) => ev(`const T=__studioTest; await T.seekAndWait(${f}); for (let i = 0; i < 200 && T.painted() !== ${f}; i++) await new Promise(q => setTimeout(q, 15)); return T.painted() === ${f} ? T.grid() : null`);
    for (const f of FRAMES) {
      await ev(`${hide} __studioTest.setLive(false); return 1`);
      const gfar = await canvasAt(Math.min(base.frames - 1, f + 48));
      const gv = await canvasAt(f);
      const t0 = Date.now();
      await ev(`__studioTest.setLive(true); for (let i = 0; i < 3600; i++) { const s = __studioTest.onScreen(); if (s.f === ${f} && s.src === 'live') break; await new Promise(q => setTimeout(q, 25)); } for (let i = 0; i < 4; i++) await new Promise(r => requestAnimationFrame(r)); return 1`);
      const gl = await gridOf(await grab());
      const row = { f, same: gv ? +corr(gl, gv).toFixed(3) : null, far: gfar ? +corr(gl, gfar).toFixed(3) : null, tag: await ev(`return document.getElementById('src-tag').textContent`), ms: Date.now() - t0 };
      out.live.frames.push(row);
      if (!(row.same >= 0.9 && row.same > row.far && row.tag === '当场算出 · 成片画质')) code = 2;
    }
    await ev(`__studioTest.setLive(false); return 1`);
  }
  if (failed.length) code = 2;
} catch (e) { out.fatal = String(e && e.message || e); code = 1; }
try { ws.close(); } catch {}
try { proc.kill(); } catch {}
await sleep(300); try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
if (opt('--json', '')) fs.writeFileSync(opt('--json', ''), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
process.exit(code);
