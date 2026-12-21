// Studio test: playing the way an editing program does. Frames that are not rendered are drawn by the page while it
// plays; 「渲染」 renders into the frame cache; rendered frames play from the cache; an edit of the page's files turns
// them out of date; a preview video is unpacked into the cache.
//   node test_realtime.mjs [--cut <cut.py> | --new-project <new_project.mjs> --preview <preview.mjs>] [--json out.json] [--shots <folder>] [--keep]

// preview by cut.py preview (which writes the note beside the video that the Studio reads). --new-project and --preview

// Self-contained: it scaffolds a scratch project in a temp folder, gives it a page whose every frame names itself (one
// white block, column f % 16, row floor(f / 16) % 9 of a 16x9 grid) and a short sound, and starts its own Studio
// server on it. Run through run_queue.py web (it starts a Chrome, and the Studio's renders run under the same slot).
// Pass lines:
//   - nothing rendered: the page's own frame is on screen paused, steps frame by frame, and plays in time with the sound;
//   - a page that takes 60 ms a frame plays with frames skipped and the clock still on time;
//   - a page whose 3D library has a preview mode (lib/film3d.js) is drawn in it while it plays and in final when
//     paused, the frame it stopped on included; a render stays final; only the Studio's frame gets the bridge script;
//   - a render without the page's token is refused;
//   - rendering one shot fills exactly that shot, the playhead follows it, and each cached frame is the frame it says;
//   - in and out points (I, O) are what Enter renders; Shift+I goes to the in point, Alt+X clears both;
//   - playing across rendered and unrendered frames changes source at the right frames;
//   - with everything rendered, 5 s play from the cache at >= 97 % of the frames;
//   - the keys: L forward and again for 2x, K stop, J backward, K held with L one frame, Shift+arrow five, X the
//     shot as in and out, = and \ the timeline's zoom;
//   - an edit turns every frame out of date and the page's own frame shows the new state; a render stopped part-way
//     keeps what it rendered;
//   - a preview video made by scripts/preview.mjs is unpacked into the cache without being asked.
// Exit 0 / 2 (1 = could not run).
import fs from 'node:fs';
import os from 'node:os';
import http from 'node:http';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { CHROME } from '../_cdp.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
const NEWPROJ = opt('--new-project', '') ? path.resolve(opt('--new-project', '')) : '';
const PREVIEW = path.resolve(opt('--preview', path.join(HERE, '..', 'preview.mjs')));
const CUT = path.resolve(opt('--cut', path.join(HERE, '..', 'cut.py')));
const PY = process.platform === 'win32' ? 'python' : 'python3';
const SERVER = path.join(HERE, 'server.mjs');
const SHOTS = opt('--shots', '');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-realtime-'));
const project = path.join(tmp, 'realtime test'), web = path.join(project, 'web');
const FPS = 24, SECS = 12, N = FPS * SECS, COST = 60;
const out = { checks: [], errors: [] };
let code = 0;
const check = (name, ok, got) => { out.checks.push({ name, ok: !!ok, got }); if (!ok) code = 2; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : '  ' + JSON.stringify(got)}`); };
const kids = [];

const CONFIG = `window.T3_CONFIG = { fps: ${FPS}, start: 0, end: ${SECS}, audio: '../music/tone.wav', audioOffset: 0.5, bpm: 120, cues: { a: 0, b: 96, c: 144, d: 240 } };`;
const PAGE = `<!DOCTYPE html>
<html lang="zh-CN"><head><meta charset="utf-8"><title>probe</title>
<style>html,body{margin:0;height:100%;background:#000;overflow:hidden}#wrap{position:relative;margin:0 auto;overflow:hidden}
#stage{position:absolute;left:0;top:0;width:1920px;height:1080px;transform-origin:0 0;background:#000;overflow:hidden}
#bar{height:56px}body.bare #bar{display:none}</style>
${NEWPROJ ? `<script>${CONFIG}</script>` : '<script src="timeline.js"></script>'}
</head><body>
<div id="wrap"><div id="stage"></div></div>
<div id="bar"><button id="t3-play">播放</button><input id="t3-seek" type="range"><span id="t3-time"></span></div>
<script src="engine.js"></script>
<script src="cost.js"></script>
<script src="segments/probe.js"></script>
</body></html>
`;
const PROBE = `// every frame names itself: one white block, column f % 16, row floor(f / 16) % 9; the last cell's shade is the page's version
T3.register({ id: 'probe', start: 0, end: ${SECS}, z: 1,
  init(layer) { const c = document.createElement('canvas'); c.width = 1920; c.height = 1080; layer.appendChild(c); this.x = c.getContext('2d'); },
  render(t) {
    const f = T3.frame(t), x = this.x, until = performance.now() + (window.PROBE_COST || 0), lib = T3.film3d || null;
    if (lib) lib.drawn = lib.m;
    while (performance.now() < until) { /* a page that is heavy to draw */ }
    x.fillStyle = '#000'; x.fillRect(0, 0, 1920, 1080);
    x.fillStyle = 'rgb(' + [window.PROBE_SHADE, window.PROBE_SHADE, window.PROBE_SHADE].join(',') + ')'; x.fillRect(1800, 960, 120, 120);
    x.fillStyle = '#fff'; x.fillRect((f % 16) * 120, (Math.floor(f / 16) % 9) * 120, 120, 120);
    if (lib && lib.m === 'preview') x.fillRect(1680, 960, 120, 120);   // cell 142: this frame was drawn in the preview mode
  } });
`;
// a stand-in for lib/film3d.js: the mode the Studio's bridge sets, and (getMode) the mode of the last frame drawn
const STUB = `T3.film3d = { m: 'final', drawn: null, setMode(x) { this.m = x === 'preview' ? 'preview' : 'final'; return this.m; }, getMode() { return this.drawn; } };\n`;
const costJs = (cost, shade) => `window.PROBE_COST = ${cost}; window.PROBE_SHADE = ${shade};\n`;
/** 13 s of quiet beeps, 8 kHz mono 16-bit */
function wav(file, secs) {
  const rate = 8000, n = rate * secs, b = Buffer.alloc(44 + n * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + n * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(n * 2, 40);
  for (let i = 0; i < n; i++) { const t = i / rate, on = t % 0.5 < 0.08; b.writeInt16LE(on ? Math.round(6000 * Math.sin(2 * Math.PI * 880 * t)) : 0, 44 + i * 2); }
  fs.writeFileSync(file, b);
}

function startServer() {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [SERVER, '--project', project, '--no-browser'], { env: { ...process.env, STUDIO_BRIDGE_CLI: 'none' }, stdio: ['ignore', 'pipe', 'pipe'] });
    kids.push(c); let buf = '';
    const t = setTimeout(() => reject(new Error('server did not start: ' + buf)), 15000);
    c.stdout.on('data', (d) => { buf += d; const m = /http:\/\/localhost:(\d+)\//.exec(buf); if (m) { clearTimeout(t); resolve({ proc: c, port: +m[1] }); } });
    c.stderr.on('data', (d) => { buf += d; });
  });
}
const raw = (port, { method = 'GET', pathName, headers = {}, body = '' }) => new Promise((resolve) => {
  const req = http.request({ host: '127.0.0.1', port, method, path: pathName, headers: { ...headers, ...(body ? { 'Content-Length': Buffer.byteLength(body) } : {}) } }, (res) => { let s = ''; res.on('data', (d) => { s += d; }); res.on('end', () => resolve({ status: res.statusCode, body: s })); });
  req.on('error', (e) => resolve({ status: 0, body: String(e.message) })); req.end(body);
});

let chrome, ws, prof;
try {
  const np = NEWPROJ ? spawnSync(process.execPath, [NEWPROJ, project, '--name', '实时测试', '--agent', 'claude'], { encoding: 'utf8' })
    : spawnSync(PY, ['-I', '-X', 'utf8', CUT, 'new', project, '实时测试', '--agent', 'claude', '--name', '实时测试'], { encoding: 'utf8' });
  if (np.status !== 0) throw new Error('scaffold failed: ' + np.stderr + np.stdout);
  fs.writeFileSync(path.join(web, 'index.html'), PAGE);
  if (!NEWPROJ) fs.writeFileSync(path.join(web, 'timeline.js'), CONFIG + '\n');
  fs.mkdirSync(path.join(project, 'music'), { recursive: true });
  fs.writeFileSync(path.join(web, 'segments', 'probe.js'), PROBE);
  fs.writeFileSync(path.join(web, 'cost.js'), costJs(0, 40));
  fs.rmSync(path.join(web, 'shots.js'), { force: true });           // the probe page has no shot table: shots come from its cues
  wav(path.join(project, 'music', 'tone.wav'), SECS + 1);
  const frames = path.join(project, 'out', 'preview', '.frames', 'index');
  const onDisk = () => { try { return fs.readdirSync(frames).filter((n) => /^f\d{6}\.jpg$/.test(n)).length; } catch { return 0; } };

  const srv = await startServer();
  const base = `http://localhost:${srv.port}`, own = { Host: `localhost:${srv.port}` };

  prof = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-'));
  // --disable-audio-output: a fake sound output that keeps real time. Without it the test measures this machine's sound

  // froze on it); the Studio now carries the picture on the wall clock when that happens (studio.js clock()).
  chrome = spawn(CHROME, ['--headless=new', '--use-angle=d3d11', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--mute-audio', '--disable-audio-output', '--autoplay-policy=no-user-gesture-required',
    `--user-data-dir=${prof}`, '--remote-debugging-port=0', '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });
  let dport = 0;
  for (let i = 0; i < 150 && !dport; i++) { try { dport = +fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* not yet */ } if (!dport) await sleep(100); }
  const tabs = await (await fetch(`http://127.0.0.1:${dport}/json`)).json();
  ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let seq = 0; const pend = new Map(); const failed = [];
  ws.onmessage = (e) => {
    const m = JSON.parse(e.data);
    if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') out.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text);
    if (m.method === 'Network.responseReceived' && m.params.response.status >= 400 && !/favicon|\/frame\//.test(m.params.response.url)) failed.push(`${m.params.response.status} ${m.params.response.url}`);
  };
  const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pend.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result.result.value; };
  const CTRL = 2, ALT = 1, SHIFT = 8;
  const keyDown = (k, c, vk, mods = 0) => send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: c, windowsVirtualKeyCode: vk, modifiers: mods });
  const keyUp = (k, c, vk, mods = 0) => send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: c, windowsVirtualKeyCode: vk, modifiers: mods });
  const key = async (k, c, vk, mods = 0) => { await keyDown(k, c, vk, mods); await keyUp(k, c, vk, mods); };
  const until = async (expr, ms = 20000, every = 120) => { for (let t = 0; t < ms; t += every) { if (await ev(`return !!(${expr})`).catch(() => false)) return true; await sleep(every); } return false; };
  const T = (expr) => ev(`return ${expr}`);
  const cache = () => T('__studioTest.cache()');
  const badge = () => T(`document.getElementById('stale').textContent`);
  const tag = () => T(`document.getElementById('src-tag').textContent`);
  let shotNo = 0;
  const shot = async (name) => { if (!SHOTS) return; fs.mkdirSync(SHOTS, { recursive: true }); const png = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(path.join(SHOTS, `${String(++shotNo).padStart(2, '0')}_${name}.png`), Buffer.from(png.result.data, 'base64')); };
  /** the 16x9 grid of what is on screen in the picture box (a screenshot, so the page's own frame counts too) */
  const screenGrid = async () => {
    const r = await ev(`document.getElementById('marks').style.visibility='hidden'; document.getElementById('src-tag').style.visibility='hidden'; await new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))); const b=document.getElementById('pic').getBoundingClientRect(); return { x:b.left, y:b.top, width:b.width, height:b.height }`);
    const b64 = (await send('Page.captureScreenshot', { format: 'png', clip: { ...r, scale: 320 / r.width } })).result.data;
    await ev(`document.getElementById('marks').style.visibility=''; document.getElementById('src-tag').style.visibility=''; return 1`);
    return ev(`const im=new Image(); im.src='data:image/png;base64,${b64}'; await im.decode(); const c=document.createElement('canvas'); c.width=320; c.height=180; const x=c.getContext('2d'); x.drawImage(im,0,0,320,180); const d=x.getImageData(0,0,320,180).data, o=new Array(144).fill(0); for(let y=0;y<180;y++)for(let q=0;q<320;q++){const i=(y*320+q)*4;o[Math.floor(y/20)*16+Math.floor(q/20)]+=0.2126*d[i]+0.7152*d[i+1]+0.0722*d[i+2];} return o.map(s=>Math.round(s/400))`);
  };
  const brightest = (grid) => grid.indexOf(Math.max(...grid));
  /** pause on frame f and wait until its picture is on screen from the given source */
  const goto = async (f, src) => { await ev(`__studioTest.pause(); await __studioTest.seekAndWait(${f}); return 1`); return until(`(() => { const s = __studioTest.onScreen(); return s.f === ${f} && s.src === '${src}'; })()`, 15000, 60); };
  /** play for ms from frame f and return what was put on screen */
  const playFrom = async (f, ms) => ev(`const Tt=__studioTest; Tt.pause(); await Tt.seekAndWait(${f}); await new Promise(r=>setTimeout(r,300)); Tt.record(true); const t0=performance.now(); Tt.play();
    await new Promise(r=>setTimeout(r,${Math.round(ms / 2)})); const au=document.getElementById('au'); const mid={ cur:__studio.cur, paused:au.paused, at:au.currentTime, readout:document.getElementById('r-drop').textContent };
    await new Promise(r=>setTimeout(r,${Math.round(ms / 2)})); const cur=__studio.cur, el=performance.now()-t0; Tt.pause(); return { log:Tt.record(false), cur, el, mid }`);
  const distinct = (log) => [...new Set(log.map((x) => x.f))];

  await send('Runtime.enable'); await send('Page.enable'); await send('Network.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await send('Page.navigate', { url: base + '/' });
  await until('window.__studio && __studio.proj && window.__studioTest && __studioTest.cache().n');
  await ev(`__studioTest.setAuto(false); return 1`);           // the manual render first; 「改了就自动重渲」 has its own steps (7b)

  // ---- 1. nothing rendered: the page's own frame
  let c = await cache();
  check('a page with nothing rendered: every frame reads as not rendered', c.n === N && c.none === N && c.fresh === 0 && c.stale === 0, { n: c.n, none: c.none });
  check('it says so, and play and render are both there', /还没渲过/.test(await badge()) && !(await T(`document.getElementById('b-play').disabled`)) && (await T(`document.getElementById('b-render').textContent`)) === '渲染全片', await badge());
  check("the film's own page loads under the other local name", await until(`__studioTest.liveState() === 'ready'`, 40000) && /^http:\/\/127\.0\.0\.1:/.test(await T(`document.getElementById('live').src`)), await T(`document.getElementById('live').src`));
  check('paused on a frame that is not rendered, the page draws it', await goto(37, 'live') && brightest(await screenGrid()) === 37 && (await tag()) === '当场算出 · 成片画质', { tag: await tag(), cell: brightest(await screenGrid()) });
  for (let i = 0; i < 3; i++) { await key('ArrowRight', 'ArrowRight', 39); await sleep(60); }
  await until(`__studioTest.onScreen().f === 40 && __studioTest.onScreen().src === 'live'`, 8000, 60);
  const pageTime = await T('__studioTest.liveTime()');
  check('→ steps one frame: the page is at the middle of that frame', (await T('__studio.cur')) === 40 && Math.floor(pageTime * FPS + 1e-6) === 40 && brightest(await screenGrid()) === 40, { pageTime });
  await shot('没渲过_网页现算');

  // ---- 2. a render must come from the page
  const token = JSON.parse((await raw(srv.port, { pathName: '/api/info', headers: own })).body).token;
  const good = { ...own, Origin: base, 'Content-Type': 'application/json', 'X-Studio-Token': token };
  const body = JSON.stringify({ id: 'index', from: 0, to: 10 });
  const refused = [['no token', { ...good, 'X-Studio-Token': '' }, 403], ['another Origin', { ...good, Origin: 'http://evil.example' }, 403], ['another Host', { ...good, Host: 'evil.example:' + srv.port }, 403], ['text/plain', { ...good, 'Content-Type': 'text/plain' }, 415]];
  for (const [name, headers, wantCode] of refused) { const r = await raw(srv.port, { method: 'POST', pathName: '/api/render', headers, body }); check(`refused: a render with ${name}`, r.status === wantCode, r.status); }
  check('the refused renders started nothing', onDisk() === 0 && (await cache()).render === null, onDisk());

  // ---- 3. playing what is not rendered: the page draws while the sound keeps time
  let p = await playFrom(0, 3000);
  check('unrendered frames play from the page', p.log.length > 0 && p.log.every((x) => x.src === 'live'), p.log.slice(0, 3));
  check('with a light page nearly every frame comes out', distinct(p.log).length >= 72 * 0.8, { shown: distinct(p.log).length, of: 72 });
  check('the clock is the sound', !p.mid.paused && Math.abs((p.mid.at - 0.5) * FPS - p.mid.cur) <= 3 && Math.abs(p.cur - (p.el / 1000) * FPS) <= 8, { mid: p.mid, cur: p.cur, el: Math.round(p.el) });
  // a page that takes COST ms a frame
  fs.writeFileSync(path.join(web, 'cost.js'), costJs(COST, 40));
  check('an edit reloads the page by itself', await until(`__studioTest.liveState() === 'loading'`, 8000, 60) && await until(`__studioTest.liveState() === 'ready'`, 40000), await T('__studioTest.liveState()'));
  p = await playFrom(0, 3000);
  const shown = distinct(p.log).length;
  check(`a page that takes ${COST} ms a frame: frames are skipped`, shown >= 8 && shown <= 72 * 0.75, { shown });
  check('and the clock still keeps time', Math.abs(p.cur - (p.el / 1000) * FPS) <= 8 && /当场算/.test(p.mid.readout), { cur: p.cur, el: Math.round(p.el), readout: p.mid.readout });

  // ---- 3b. a page whose 3D library has a preview mode: playing draws in it, a pause draws the frame again in final
  const reloaded = async () => { await until(`__studioTest.liveState() === 'loading'`, 8000, 60); return until(`__studioTest.liveState() === 'ready'`, 40000); };
  fs.writeFileSync(path.join(web, 'cost.js'), costJs(0, 40) + STUB);
  await reloaded();
  const okL = await goto(20, 'live'); let lm = await T('__studioTest.liveMode()'), gL = await screenGrid();
  check('a page with a preview mode: paused, its frame is drawn in final', okL && lm && lm.lite === true && lm.mode === 'final' && gL[20] > 150 && gL[142] < 60, { lm, frame: gL[20], mark: gL[142] });
  const midL = await ev(`const Tt = __studioTest; Tt.play(); await new Promise((r) => setTimeout(r, 1200)); const tag = document.getElementById('src-tag').textContent, m = await Tt.liveMode(); Tt.pause(); return { tag, m, cur: __studio.cur }`);
  check('playing, the page draws in its preview mode and the tag says so', midL.tag === '当场算 · 预览画质' && midL.m && midL.m.mode === 'preview', midL);
  const okP = await until(`(() => { const s = __studioTest.onScreen(), m = __studioTest.liveNow(); return s.f === __studio.cur && s.src === 'live' && m.at === __studio.cur && !m.atLite; })()`, 15000, 60);
  await sleep(200); lm = await T('__studioTest.liveMode()'); gL = await screenGrid();
  const curL = await T('__studio.cur');
  check('paused again, the frame it stopped on is drawn again in final', okP && lm && lm.mode === 'final' && lm.at === curL && gL[curL % 144] > 150 && gL[142] < 60 && (await tag()) === '当场算出 · 成片画质', { lm, curL, frame: gL[curL % 144], mark: gL[142], tag: await tag() });
  const pageUrl = await T('__studio.proj.liveUrl');
  const asFrame = await raw(srv.port, { pathName: pageUrl + '?studio=1', headers: own }), asFile = await raw(srv.port, { pathName: pageUrl, headers: own });
  check("only the Studio's own frame gets the bridge script", asFrame.status === 200 && /\/ui\/bridge\.js/.test(asFrame.body) && asFile.status === 200 && !/bridge\.js/.test(asFile.body), { frame: asFrame.status, file: asFile.status });
  fs.writeFileSync(path.join(web, 'cost.js'), costJs(COST, 40));
  await reloaded();

  // ---- 4. rendering one shot
  await ev(`__studioTest.pause(); await __studioTest.seekAndWait(100); return 1`);
  await key('l', 'KeyL', 76, CTRL);
  check('with a shot looped (Ctrl+L) the button renders that shot', (await T('__studio.loop')) === true && (await T(`document.getElementById('b-render').textContent`)) === '渲染这个镜头', await T(`document.getElementById('b-render').textContent`));
  await key('Enter', 'Enter', 13);
  check('Enter starts the render', await until(`(() => { const r = __studioTest.cache().render; return r && r.running; })()`, 10000, 60), (await cache()).render);
  let followed = false, said = false;
  for (let i = 0; i < 600; i++) {
    const s = await ev(`const r = __studioTest.cache().render; return { running: !!(r && r.running), done: r ? r.done : 0, cur: __studio.cur, follow: __studioTest.following(), badge: document.getElementById('stale').textContent, on: __studioTest.onScreen() }`);
    if (s.running && s.done > 2 && s.follow && s.cur >= 96 && s.cur <= 143 && s.on.src === 'cache') followed = true;
    if (/正在渲染 \d+ \/ 48 帧/.test(s.badge)) said = true;
    if (i === 30) await shot('正在渲染一个镜头');
    if (!s.running && s.done) break;
    await sleep(100);
  }
  c = await cache();
  check('the render finishes', c.render && c.render.state === 'done' && c.render.done === 48, c.render);
  check('while it renders the playhead rides it and the line counts the frames', followed && said, { followed, said });
  check('exactly that shot is rendered', c.fresh === 48 && c.none === N - 48 && /^0{96}2{48}0+$/.test(c.state) && onDisk() === 48, { fresh: c.fresh, disk: onDisk() });
  const wrong = [];
  for (const f of [96, 100, 123, 143]) { if (!(await goto(f, 'cache')) || brightest(await T('__studioTest.grid()')) !== f % 144) wrong.push(f); }
  check('each cached frame is the frame it says', wrong.length === 0, wrong);
  check('a rendered frame is shown from the cache, and says so', (await tag()) === '已渲好 · 720p', await tag());
  await shot('一个镜头渲完');

  // ---- 5. playing across rendered and unrendered frames
  // ---- 4b. in and out points: what Enter renders
  await key('L', 'KeyL', 76, SHIFT);
  check('Shift+L turns the loop off again', (await T('__studio.loop')) === false && (await T(`document.getElementById('b-render').textContent`)) === '渲染全片', await T('__studio.loop'));
  await ev(`await __studioTest.seekAndWait(150); return 1`); await key('i', 'KeyI', 73);
  await ev(`await __studioTest.seekAndWait(161); return 1`); await key('o', 'KeyO', 79);
  let io = await ev(`return { a: __studio.in, b: __studio.out, button: document.getElementById('b-render').textContent, text: document.getElementById('r-io').textContent }`);
  check('I and O set the in and out points', io.a === 150 && io.b === 161 && io.button === '渲染这一段' && /^入0:06\.25 → 出0:06\.71 · 这一段 0\.5 秒，12 帧$/.test(io.text), io);
  await shot('入点出点');
  await key('Enter', 'Enter', 13);
  await until(`(() => { const r = __studioTest.cache().render; return r && r.running; })()`, 10000, 60);
  await until(`(() => { const r = __studioTest.cache().render; return r && !r.running; })()`, 60000, 100);
  c = await cache();
  check('Enter renders in to out and nothing else', c.render.done === 12 && c.fresh === 60 && /^0{96}2{48}0{6}2{12}0+$/.test(c.state), { done: c.render.done, fresh: c.fresh });
  await key('I', 'KeyI', 73, SHIFT);
  check('Shift+I goes to the in point', (await T('__studio.cur')) === 150, await T('__studio.cur'));
  await key('x', 'KeyX', 88, ALT);
  io = await ev(`return { a: __studio.in, b: __studio.out, button: document.getElementById('b-render').textContent, text: document.getElementById('r-io').textContent }`);
  check('Alt+X clears both', io.a === null && io.b === null && io.button === '渲染全片' && /^没有入点出点/.test(io.text), io);
  p = await playFrom(84, 4200);
  const inShot = p.log.filter((x) => x.f >= 96 && x.f <= 143), before = p.log.filter((x) => x.f < 96), after = p.log.filter((x) => x.f > 143);
  check('before the rendered shot the page draws, inside it the cache plays, after it the page again',
    before.length > 0 && before.every((x) => x.src === 'live') && inShot.every((x) => x.src === 'cache') && after.length > 0 && after.every((x) => x.src === (x.f >= 150 && x.f <= 161 ? 'cache' : 'live')), { before: before.length, inShot: inShot.length, after: after.length });
  check('inside the rendered shot nearly every frame comes out, heavy page or not', distinct(inShot).length >= 44, distinct(inShot).length);

  // ---- 6. everything rendered
  await ev(`__studioTest.pause(); await __studioTest.seekAndWait(0); return 1`);
  await key('Enter', 'Enter', 13);
  await until(`(() => { const r = __studioTest.cache().render; return r && r.running; })()`, 10000, 60);
  check('the rest renders', await until(`(() => { const k = __studioTest.cache(); return k.render && !k.render.running && k.fresh === ${N}; })()`, 180000, 250), (await cache()).render);
  check('the line says the whole film is rendered', /全片都渲过/.test(await badge()), await badge());
  p = await playFrom(0, 5000);
  const d = distinct(p.log); let skipped = 0; for (let i = 1; i < d.length; i++) if (d[i] - d[i - 1] > 1) skipped += d[i] - d[i - 1] - 1;
  out.smooth = { shown: d.length, skipped, cur: p.cur, el: Math.round(p.el), readout: p.mid.readout };
  check('rendered frames play from the cache', p.log.every((x) => x.src === 'cache'), p.log.find((x) => x.src !== 'cache'));
  check('and smoothly: at least 97 % of the frames, on time', d.length >= 120 * 0.97 && skipped <= 2 && Math.abs(p.cur - (p.el / 1000) * FPS) <= 6, out.smooth);
  await shot('全片渲完');

  // ---- 6b. the keys of an editing program
  await ev(`__studioTest.pause(); await __studioTest.seekAndWait(40); return 1`);
  const st0 = () => ev(`return { playing: __studioTest.playing(), sh: __studioTest.shuttle(), cur: __studio.cur, src: __studioTest.onScreen().src, readout: document.getElementById('r-drop').textContent }`);
  await key('l', 'KeyL', 76); await sleep(1000);
  const l1 = await st0();
  await key('l', 'KeyL', 76); const a2 = await T('__studio.cur'); await sleep(1500);
  const l2 = await st0(); l2.adv = l2.cur - a2;
  check('L plays forward; L again plays at 2x', l1.playing && l1.sh === 1 && l1.cur > 50 && l2.playing && l2.sh === 2 && Math.abs(l2.adv - 72) <= 14, { l1, l2 });
  await key('k', 'KeyK', 75);
  const k1 = await st0();
  check('K stops', !k1.playing && k1.sh === 1, k1);
  await key('j', 'KeyJ', 74); await sleep(1500);
  const j1 = await st0(); j1.back = k1.cur - j1.cur;
  check('J plays backward, from the cache', j1.playing && j1.sh === -1 && Math.abs(j1.back - 36) <= 8 && j1.src === 'cache' && /倒放/.test(j1.readout), j1);
  await key('k', 'KeyK', 75);
  const k0 = await T('__studio.cur');
  await keyDown('k', 'KeyK', 75); await key('l', 'KeyL', 76); await keyUp('k', 'KeyK', 75);
  check('K held, a tap of L steps one frame', (await T('__studio.cur')) === k0 + 1 && !(await T('__studioTest.playing()')), { from: k0, to: await T('__studio.cur') });
  await key('ArrowRight', 'ArrowRight', 39, SHIFT);
  check('Shift+→ steps five frames', (await T('__studio.cur')) === k0 + 6, await T('__studio.cur'));
  await key('x', 'KeyX', 88);
  const xs = await ev(`const S = __studio, s = S.shots.find((q) => S.cur >= q.from && S.cur <= q.to); return { a: S.in, b: S.out, from: s.from, to: s.to }`);
  check('X marks the shot under the playhead as in and out', xs.a === xs.from && xs.b === xs.to, xs);
  const z0 = await T('__studio.ppf'); await key('=', 'Equal', 187); const z1 = await T('__studio.ppf'); await key('\\', 'Backslash', 220); const z2 = await T('__studio.ppf');
  check('= zooms the timeline in, \\ shows the whole film again', z1 > z0 * 1.2 && Math.abs(z2 - z0) < 1e-9, { z0, z1, z2 });
  await key('x', 'KeyX', 88, ALT);

  // ---- 7. an edit, and a render stopped part-way
  fs.writeFileSync(path.join(web, 'cost.js'), costJs(0, 200));
  check('an edit turns every frame out of date', await until(`__studioTest.cache().stale === ${N}`, 10000, 100), { stale: (await cache()).stale });
  await until(`__studioTest.liveState() === 'ready'`, 40000);
  check('the line says so', /没渲好（文件改过）/.test(await badge()), await badge());
  const ok7 = await goto(50, 'live'); const g7 = await screenGrid();
  check("paused, the page's own frame shows the new state", ok7 && brightest(g7) === 50 && g7[143] > 120, { cell: brightest(g7), shade: g7[143] });
  await shot('文件改过_变黄');
  await key('Enter', 'Enter', 13);
  await until(`(() => { const r = __studioTest.cache().render; return r && r.running && r.done >= 20; })()`, 60000, 60);
  await key('Enter', 'Enter', 13);
  check('Enter again stops the render', await until(`(() => { const r = __studioTest.cache().render; return r && !r.running; })()`, 12000, 100) && (await cache()).render.state === 'stopped', (await cache()).render);
  c = await cache();
  check('what it had rendered stays', c.fresh >= 20 && c.fresh < N && c.stale === N - c.fresh, { fresh: c.fresh, stale: c.stale });

  // ---- 7b. 「改了就自动重渲」: what was rendered before the edit renders again with no key; a stop by hand holds it until the next edit
  await ev(`__studioTest.setAuto(true); return 1`);
  check('with it on, the frames rendered before the edit render again by themselves', await until(`(() => { const r = __studioTest.cache().render; return r && r.running && r.done >= 10 && __studioTest.autoRendering(); })()`, 30000, 100), await cache().then((k) => k.render));
  check('the line says the changed parts are rendering again', /自动重渲/.test(await badge()), await badge());
  await key('Enter', 'Enter', 13);
  await until(`(() => { const r = __studioTest.cache().render; return r && !r.running; })()`, 12000, 100);
  await sleep(6000);
  check('stopped by hand, it does not start again before the next edit', !((await cache()).render || {}).running, (await cache()).render);
  fs.writeFileSync(path.join(web, 'cost.js'), costJs(0, 200) + '\n// touched\n');
  check('the next edit starts it again, once the files rest', await until(`(() => { const r = __studioTest.cache().render; return r && r.running && __studioTest.autoRendering(); })()`, 30000, 100), await cache().then((k) => k.render));
  await key('Enter', 'Enter', 13);
  await until(`(() => { const r = __studioTest.cache().render; return r && !r.running; })()`, 12000, 100);
  await ev(`__studioTest.setAuto(false); return 1`);

  // ---- 8. a preview video is unpacked into the cache
  const pv = NEWPROJ ? spawnSync(process.execPath, [PREVIEW, path.join(web, 'index.html'), path.join(project, 'out', 'preview', 'index.mp4'), '--force'], { encoding: 'utf8', timeout: 240000 })
    : spawnSync(PY, ['-I', '-X', 'utf8', CUT, 'preview', project, 'index', '--silent'], { encoding: 'utf8', timeout: 400000 });
  const sidecar = NEWPROJ ? path.join(project, 'out', 'preview', 'index.mp4.json') : path.join(project, 'out', 'index_720p.mp4.json');
  check(NEWPROJ ? 'scripts/preview.mjs renders the page' : 'cut.py preview renders the page and writes the note the Studio reads', pv.status === 0 && fs.existsSync(sidecar), (pv.stderr || pv.stdout || '').slice(-300));
  check('the Studio unpacks it without being asked: every frame is fresh', await until(`(() => { const k = __studioTest.cache(); return k.fresh === ${N} && !(k.unpack && k.unpack.running); })()`, 60000, 250), await cache().then((k) => ({ fresh: k.fresh, stale: k.stale, unpack: k.unpack })));
  const wrong8 = [];
  for (const f of [5, 77, 150, 287]) { if (!(await goto(f, 'cache')) || brightest(await T('__studioTest.grid()')) !== f % 144) wrong8.push(f); }
  check('each unpacked frame is the frame it says', wrong8.length === 0, wrong8);

  // ---- 9. the notes still name the frame
  await ev(`__studioTest.clearNotes(); __studioTest.addNote({ f: 100, x: 0.5, y: 0.5, text: '试一条' }); return 1`);
  const list = await T('__studioTest.fixList()');
  check('a note names its frame and shot', /^实时测试 index(_720p)?\.mp4 [0-9a-f]{8}\n#1 f100（4\.17 s，b）位置 50%, 50%：试一条$/.test(list), list);
  await ev(`__studioTest.clearNotes(); return 1`);

  // ---- 10. a render of a page that has a preview mode stays final (the renderer loads the page without the bridge)
  fs.writeFileSync(path.join(web, 'cost.js'), costJs(0, 200) + STUB);
  await until(`__studioTest.cache().stale === ${N}`, 10000, 100);
  await ev(`__studioTest.pause(); await __studioTest.seekAndWait(10); return 1`); await key('i', 'KeyI', 73);
  await ev(`await __studioTest.seekAndWait(12); return 1`); await key('o', 'KeyO', 79);
  await key('Enter', 'Enter', 13);
  await until(`(() => { const r = __studioTest.cache().render; return r && r.running; })()`, 10000, 60);
  await until(`(() => { const r = __studioTest.cache().render; return r && !r.running; })()`, 60000, 100);
  c = await cache();
  const lit = [];
  for (const f of [10, 11, 12]) { const okF = await goto(f, 'cache'); const g = await T('__studioTest.grid()'); if (!okF || g[f] < 150 || g[142] > 60) lit.push({ f, frame: g[f], mark: g[142] }); }
  check('a render of that page is drawn in final', c.render && c.render.done === 3 && lit.length === 0, { done: c.render && c.render.done, lit });
  await key('x', 'KeyX', 88, ALT);

  check('no request failed and the page threw nothing', failed.length === 0 && out.errors.length === 0, { failed: failed.slice(0, 5), errors: out.errors.slice(0, 3) });
} catch (e) { out.fatal = String((e && e.stack) || e); code = 1; console.log('FATAL ' + out.fatal); }
try { ws && ws.close(); } catch { /* gone */ }
try { chrome && chrome.kill(); } catch { /* gone */ }
for (const k of kids) { try { k.kill(); } catch { /* gone */ } }
await sleep(1200);
if (prof) { try { fs.rmSync(prof, { recursive: true, force: true }); } catch { /* next run's temp cleanup */ } }
if (!argv.includes('--keep')) { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* a frame file still open */ } } else console.log('kept ' + tmp);
out.passed = out.checks.filter((x) => x.ok).length; out.total = out.checks.length;
if (opt('--json', '')) fs.writeFileSync(opt('--json', ''), JSON.stringify(out, null, 1));
console.log(`${out.passed}/${out.total} passed`);
process.exit(code);
