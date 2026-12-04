// Studio test, folder mode: a project opened from its own folder, before anything of it is rendered.
//   node scripts/studio/test_folder.mjs --url http://localhost:<port>/ [--json out.json] [--shot out.png] [--expect-empty]
// The folder's server must be running (its launcher, or `node scripts/studio/server.mjs --project <folder>`); run through run_queue.py web.
// Pass lines: nothing rendered -> play is there, the page's own frame is on screen and steps frame by frame, the line at
// the top says nothing is rendered yet, 0 failed requests; --expect-empty: a folder with no page shows the plain notice
// instead. Exit 0 / 2.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { CHROME } from '../_cdp.mjs';

const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const URL0 = opt('--url', '');
if (!URL0) { console.log('usage: node scripts/studio/test_folder.mjs --url http://localhost:<port>/ [--json out.json] [--shot out.png] [--expect-empty]'); process.exit(1); }
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const prof = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-'));
const proc = spawn(CHROME, ['--headless=new', '--use-angle=d3d11', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--mute-audio',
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
  if (m.method === 'Network.loadingFailed' && !m.params.canceled) failed.push(`failed ${m.params.errorText}`);
  if (m.method === 'Network.responseReceived' && m.params.response.status >= 400) failed.push(`${m.params.response.status} ${m.params.response.url}`);
};
const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pend.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result.result.value; };
const key = async (k, code, vk) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code, windowsVirtualKeyCode: vk }); };

let code = 0; const out = { url: URL0, errors, failed };
try {
  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: URL0 });
  await sleep(1500);
  if (argv.includes('--expect-empty')) {
    out.empty = await ev(`const n=document.getElementById('novideo'); return { shown: !n.hidden, text: n.textContent, picHidden: document.getElementById('pic').hidden }`);
    if (!(out.empty.shown && out.empty.picHidden && /还没有可以打开的页面/.test(out.empty.text))) code = 2;
  } else {
    for (let i = 0; i < 60; i++) { if (await ev(`return !!(window.__studio && __studio.proj && __studioTest.cache().n)`).catch(() => false)) break; await sleep(100); }
    let state = 'off';                                        // nothing is rendered, so the page's own frame is wanted at once
    for (let i = 0; i < 300 && (state === 'loading' || state === 'off'); i++) { await sleep(200); state = await ev(`return __studioTest.liveState()`); }
    // the page's own frame comes on screen by itself: nothing is rendered, so there is nothing else to show
    for (let i = 0; i < 100; i++) { if (await ev(`const s=__studioTest.onScreen(); return s.f === __studio.cur && s.src === 'live'`)) break; await sleep(100); }
    const before = await ev(`const S=__studio, k=__studioTest.cache(); return { name:S.proj.name, page:S.proj.page, preview:S.proj.preview, frames:S.frames, shots:S.shots.length, cur:S.cur, none:k.none, n:k.n,
      playDisabled:document.getElementById('b-play').disabled, notice:document.getElementById('stale').textContent, tag:document.getElementById('src-tag').textContent,
      on:__studioTest.onScreen(), picShown:!document.getElementById('pic').hidden }`);
    for (let i = 0; i < 3; i++) { await key('ArrowRight', 'ArrowRight', 39); await sleep(250); }
    for (let i = 0; i < 100; i++) { if (await ev(`const s=__studioTest.onScreen(); return s.f === __studio.cur && s.src === 'live'`)) break; await sleep(100); }
    const after = await ev(`return { cur: __studio.cur, pageTime: await __studioTest.liveTime(), fps: __studio.fps, base: __studio.proj.base }`);
    out.state = state; out.before = before; out.after = after;
    const ok = state === 'ready' && before.preview === null && before.none === before.n && before.n > 0 && !before.playDisabled && before.on.src === 'live' && before.picShown && /还没渲过/.test(before.notice)
      && after.cur === before.cur + 3 && after.pageTime != null && Math.floor(after.pageTime * after.fps + 1e-6) === after.base + after.cur;   // the page is sought to the middle of the frame
    if (!ok) code = 2;
  }
  if (failed.length) code = 2;
  if (opt('--shot', '')) { const png = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(opt('--shot', ''), Buffer.from(png.result.data, 'base64')); }
} catch (e) { out.fatal = String(e && e.message || e); code = 1; }
try { ws.close(); } catch {}
try { proc.kill(); } catch {}
await sleep(300); try { fs.rmSync(prof, { recursive: true, force: true }); } catch {}
if (opt('--json', '')) fs.writeFileSync(opt('--json', ''), JSON.stringify(out, null, 1));
console.log(JSON.stringify(out, null, 1));
process.exit(code);
