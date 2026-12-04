// Studio test: 「发送给 Agent」, who it goes to, the confirm step, and what a send needs to be accepted.
//   node scripts/studio/test_send.mjs [--new-project <new_project.mjs>] [--json out.json] [--shot-one a.png] [--shot-many b.png] [--pics <folder>] [--keep]
// Self-contained and harmless to the real mailboxes: it scaffolds a scratch project in a temp folder, starts its own
// Studio server on it, points the bridge at a scratch database (AGY_CLAUDE_BRIDGE_DIR) and feeds the detection from a
// fixture file (STUDIO_AGENTS_FIXTURE), so nothing reaches an agent. Run through run_queue.py web (it starts a Chrome).
// Pass lines:
//   - a send without the token, from another Origin, under another Host, as text/plain, oversize, or naming a
//     recipient the server never offered is refused, and none of them files or sends anything;
//   - the dialog opens with focus on 取消, the film's shortcuts are off behind it, Esc closes it, nothing is sent;
//   - one agent detected: it is named and there is no select box; the list goes to that session alone, and only
//     that session's hook hands it over;
//   - several agents: a select box, confirm disabled until one is chosen; the choice is remembered, so the next
//     dialog names it without a box, and 「换一个」 brings the box back;
//   - the remembered session gone: the app's only agent is used silently, several ask again;
//   - a listener alive on the project's mailbox is that app's one entry and wakes at the send; an app chosen earlier
//     still wins over another app's listener;
//   - nothing running: the app the project names, or one choice between the apps, kept;
//   - a newer build started on the same folder replaces the older server;
//   - with no bridge the same button files the list and says so;
//   - a picture goes with each note: the frames the notes sit on are rendered first, each picture is a 1280x720
//     JPEG filed beside the list under a name the server makes, and the list names it; bytes that are not a JPEG,
//     a picture for a note the list does not have and a file name of the page's own are not filed; a request
//     without pictures says nothing about them (--pics copies the pictures out to look at).
// A machine without the bridge runs the first, second and last groups only. Exit 0 / 2 (1 = could not run).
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
const NEWPROJ = path.resolve(opt('--new-project', path.join(HERE, '..', 'new_project.mjs')));
const SERVER = path.join(HERE, 'server.mjs');
const BRIDGE = path.join(os.homedir(), '.gemini', 'config', 'plugins', 'claude-bridge', 'bridge');
const PY = process.platform === 'win32' ? 'python' : 'python3';
const HAS_BRIDGE = fs.existsSync(path.join(BRIDGE, 'cli.py')) && spawnSync(PY, ['-c', 'print(1)'], { encoding: 'utf8' }).status === 0;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-send-'));
const project = path.join(tmp, 'send test'), bridgeDir = path.join(tmp, 'bridge'), fixture = path.join(tmp, 'agents.json');
fs.mkdirSync(bridgeDir);
const ENV = { ...process.env, AGY_CLAUDE_BRIDGE_DIR: bridgeDir, STUDIO_AGENTS_FIXTURE: fixture };
const setAgents = (claude, antigravity) => fs.writeFileSync(fixture, JSON.stringify({ claude, antigravity }), 'utf8');
const C1 = { session: 'c1c1c1c1-0000-4000-8000-000000000001', title: '做片的会话', status: 'idle' };
const C2 = { session: 'c2c2c2c2-0000-4000-8000-000000000002', title: '另一个会话', status: 'busy' };
const A1 = { session: 'a1a1a1a1-0000-4000-8000-000000000001', title: '反重力对话甲' };
const A2 = { session: 'a2a2a2a2-0000-4000-8000-000000000002', title: '反重力对话乙' };
const A3 = { session: 'a3a3a3a3-0000-4000-8000-000000000003', title: '反重力对话丙' };
setAgents([], []);
const out = { hasBridge: HAS_BRIDGE, checks: [], errors: [] };
let code = 0;
const check = (name, ok, got) => { out.checks.push({ name, ok: !!ok, got }); if (!ok) code = 2; };
const kids = [];
const py = (script, args, input) => spawnSync(PY, ['-X', 'utf8', path.join(BRIDGE, script), ...args], { encoding: 'utf8', env: ENV, input: input || '' });
const inbox = (peer) => { const r = py('cli.py', ['inbox', '--for', peer, '--all', '--limit', '50']); try { return JSON.parse(r.stdout).messages; } catch { return null; } };
const hookClaude = (session) => py('hook_claude.py', [], JSON.stringify({ session_id: session, hook_event_name: 'UserPromptSubmit', cwd: project })).stdout;
const hookAgy = (conv) => py('hook_antigravity.py', [], JSON.stringify({ conversationId: conv, cwd: project, hookEventName: 'PreInvocation' })).stdout;
const review = () => { const d = path.join(project, 'work', 'review'); return fs.existsSync(d) ? fs.readdirSync(d).filter((n) => n !== 'README.md' && /\.md$/.test(n)) : []; };   // the lists (their pictures sit in folders beside them)

function startServer(env) {
  return new Promise((resolve, reject) => {
    const c = spawn(process.execPath, [SERVER, '--project', project, '--no-browser'], { env, stdio: ['ignore', 'pipe', 'pipe'] });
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
  const np = spawnSync(process.execPath, [NEWPROJ, project, '--name', '发送测试', '--agent', 'claude'], { encoding: 'utf8' });
  if (np.status !== 0) throw new Error('new_project failed: ' + np.stderr + np.stdout);
  const meta = JSON.parse(fs.readFileSync(path.join(project, 'studio.json'), 'utf8'));
  check('the scaffold records the agent and a mailbox', meta.agent && meta.agent.peer === 'claude' && /^studio-[0-9a-f]{8}$/.test(meta.agent.mailbox), meta.agent);

  let srv = await startServer(HAS_BRIDGE ? ENV : { ...ENV, STUDIO_BRIDGE_CLI: 'none' });
  let base = `http://localhost:${srv.port}`;
  const own = { Host: `localhost:${srv.port}` };
  const token = JSON.parse((await raw(srv.port, { pathName: '/api/info', headers: own })).body).token;
  const good = { ...own, Origin: base, 'Content-Type': 'application/json', 'X-Studio-Token': token };
  const one = '发送测试 无预览\n#1 f3（0.13 s，S01）位置 50%, 50%：不该发出去';
  const payload = JSON.stringify({ id: 'index', agent: 'app:claude', list: one });

  // ---- 1. what a send must carry
  const refused = [
    ['no token', { ...good, 'X-Studio-Token': '' }, payload, 403],
    ['a wrong token', { ...good, 'X-Studio-Token': 'x'.repeat(32) }, payload, 403],
    ['another Origin', { ...good, Origin: 'http://evil.example' }, payload, 403],
    ['no Origin', (() => { const h = { ...good }; delete h.Origin; return h; })(), payload, 403],
    ['another Host', { ...good, Host: 'evil.example:' + srv.port }, payload, 403],
    ['text/plain', { ...good, 'Content-Type': 'text/plain' }, payload, 415],
    ['an oversize body', good, JSON.stringify({ id: 'index', agent: 'app:claude', list: '#1 ' + 'x'.repeat(70000) }), 413],
    ['an unknown app', good, JSON.stringify({ id: 'index', agent: 'app:someone', list: one }), 400],
    ['a session the server never offered', good, JSON.stringify({ id: 'index', agent: 'session:claude:made-up-by-the-page', list: one }), 400],
    ['a list with no notes', good, JSON.stringify({ id: 'index', agent: 'app:claude', list: 'only a title' }), 400],
  ];
  for (const [name, headers, body, want] of refused) { const r = await raw(srv.port, { method: 'POST', pathName: '/api/send', headers, body }); check(`refused: ${name}`, r.status === want || (want === 413 && r.status === 0), r.status); }
  const rebinding = await raw(srv.port, { pathName: '/api/info', headers: { Host: 'evil.example:' + srv.port } });
  check('another Host reads nothing (no token)', rebinding.status === 403 && !rebinding.body.includes(token), rebinding.status);
  check('the refused sends filed nothing', review().length === 0, review());
  if (HAS_BRIDGE) check('the refused sends sent nothing', (inbox('claude') || []).length === 0 && (inbox('antigravity') || []).length === 0, [inbox('claude'), inbox('antigravity')]);

  // ---- the page
  prof = fs.mkdtempSync(path.join(os.tmpdir(), 'studio-test-'));
  chrome = spawn(CHROME, ['--headless=new', '--use-angle=d3d11', '--enable-gpu-rasterization', '--ignore-gpu-blocklist', '--mute-audio', `--user-data-dir=${prof}`, '--remote-debugging-port=0', '--window-size=1600,1000', 'about:blank'], { stdio: 'ignore' });
  let dport = 0;
  for (let i = 0; i < 150 && !dport; i++) { try { dport = +fs.readFileSync(path.join(prof, 'DevToolsActivePort'), 'utf8').split('\n')[0]; } catch { /* not yet */ } if (!dport) await sleep(100); }
  const tabs = await (await fetch(`http://127.0.0.1:${dport}/json`)).json();
  ws = new WebSocket(tabs.find((t) => t.type === 'page').webSocketDebuggerUrl);
  await new Promise((r) => { ws.onopen = r; });
  let seq = 0; const pend = new Map();
  ws.onmessage = (e) => { const m = JSON.parse(e.data); if (m.id && pend.has(m.id)) { pend.get(m.id)(m); pend.delete(m.id); return; } if (m.method === 'Runtime.exceptionThrown') out.errors.push(m.params.exceptionDetails.exception?.description || m.params.exceptionDetails.text); };
  const send = (method, params = {}) => new Promise((res) => { const id = ++seq; pend.set(id, res); ws.send(JSON.stringify({ id, method, params })); });
  const ev = async (expr) => { const r = await send('Runtime.evaluate', { expression: `(async()=>{${expr}})()`, awaitPromise: true, returnByValue: true }); if (r.result.exceptionDetails) throw new Error(r.result.exceptionDetails.exception?.description || r.result.exceptionDetails.text); return r.result.result.value; };
  const key = async (k, c, vk) => { await send('Input.dispatchKeyEvent', { type: 'keyDown', key: k, code: c, windowsVirtualKeyCode: vk }); await send('Input.dispatchKeyEvent', { type: 'keyUp', key: k, code: c, windowsVirtualKeyCode: vk }); };
  const state = () => ev('return __studioTest.sendState()');
  const until = async (expr, ms = 20000) => { for (let t = 0; t < ms; t += 150) { if (await ev(`return !!(${expr})`).catch(() => false)) return true; await sleep(150); } return false; };
  let noteNo = 0;
  const open = async (url) => {
    await send('Page.navigate', { url });
    await until('window.__studio && __studio.proj && window.__studioTest');
    await ev(`__studioTest.sendPics(false); __studioTest.clearNotes(); __studioTest.addNote({ f: 3, x: 0.62, y: 0.31, text: '光晕太大' }); __studioTest.addNote({ f: 40, x: 0.55, y: 0.2, x2: 0.7, y2: 0.4, text: '这块太暗' });`);
  };
  const openDialog = async () => { await ev(`document.getElementById('b-send').click()`); await until('__studioTest.sendState().info'); return state(); };
  const confirm = async () => { await ev(`document.getElementById('dlg-ok').click()`); await until('__studioTest.sendState().done', 30000); return state(); };
  const close = () => ev(`document.getElementById('dlg-cancel').click()`);
  const shot = async (file) => { if (file) { const png = await send('Page.captureScreenshot', { format: 'png' }); fs.writeFileSync(file, Buffer.from(png.result.data, 'base64')); } };
  /** a note of its own for each send, so every message can be told apart */
  const mark = async () => { noteNo++; await ev(`__studioTest.addNote({ f: ${60 + noteNo}, x: 0.3, y: 0.6, text: '第 ${noteNo} 次' })`); return `第 ${noteNo} 次`; };
  const got = (text, word) => typeof text === 'string' && text.includes(word);
  await send('Runtime.enable'); await send('Page.enable');
  await send('Emulation.setDeviceMetricsOverride', { width: 1600, height: 1000, deviceScaleFactor: 1, mobile: false });
  await open(base + '/');
  const list = await ev('return __studioTest.fixList()');

  // ---- 2. the confirm step
  if (HAS_BRIDGE) setAgents([C1], []);
  let s = await openDialog();
  check('the dialog opens with the exact list', s.open && s.list === list, s.list);
  check('focus is on 取消, not on 确认发送', s.focus === 'dlg-cancel', s.focus);
  const cur0 = await ev('return __studio.cur');
  await key('ArrowRight', 'ArrowRight', 39); await sleep(200);
  check('the film does not move behind the dialog', (await ev('return __studio.cur')) === cur0 && (await state()).open, await ev('return __studio.cur'));
  await shot(opt('--shot-one', ''));
  await key('Escape', 'Escape', 27); await sleep(200);
  s = await state();
  check('Esc closes it and nothing is filed', !s.open && review().length === 0, review());
  if (HAS_BRIDGE) check('Esc sends nothing', (inbox('claude') || []).length === 0, inbox('claude'));

  if (HAS_BRIDGE) {
    // ---- 3. one agent detected: named, nothing to choose, and only that session receives it
    let word = await mark();
    s = await openDialog();
    check('one agent: it is named, with no select box', s.toName === 'Claude Code · 做片的会话' && !s.selectShown && !s.okDisabled && s.key === 'session:claude:' + C1.session, [s.toName, s.selectShown, s.key]);
    check('one agent: the other app is still reachable through 换一个', s.changeShown, s.changeShown);
    s = await confirm();
    let box = inbox('claude') || [];
    const sentList = await ev('return __studioTest.fixList()');
    check('sent to that session alone: from user, kind studio-notes', s.last && s.last.sent && s.last.addressed === 'session' && box.length === 1 && box[0].from_peer === 'user' && box[0].kind === 'studio-notes' && box[0].to_session === C1.session, box.map((m) => [m.from_peer, m.kind, m.to_session]));
    check('the message carries the header and the exact list', box[0] && box[0].content.startsWith('【剪辑台批注】') && box[0].content.includes(sentList) && box[0].content.includes(project.split(path.sep).join('/')) && box[0].content.includes('收件人 Claude Code · 做片的会话'), box[0] && box[0].content.slice(0, 160));
    const filed = review(), fileText = filed.length ? fs.readFileSync(path.join(project, 'work', 'review', filed[0]), 'utf8') : '';
    check('the list is filed with its result', filed.length === 1 && fileText.includes(sentList) && /发送结果：已发给 Claude Code · 做片的会话/.test(fileText), filed);
    check('after a send the dialog shows the result alone', await ev(`return getComputedStyle(document.getElementById('dlg-body')).display === 'none' && getComputedStyle(document.getElementById('dlg-ok')).display === 'none' && getComputedStyle(document.getElementById('dlg-result')).display !== 'none'`), null);
    check('the dialog says when that session will see it, and the notes carry a sent mark', /下次在那个会话里说话/.test(s.result || '') && /已发送给 Claude Code · 做片的会话/.test(s.sent), [s.result, s.sent]);
    check('a send that was not chosen by hand is not remembered', !s.memory.peer, s.memory);
    await close();
    check('another Claude Code session\'s hook does not get it', !got(hookClaude(C2.session), word), null);
    check('that session\'s own hook hands it over', got(hookClaude(C1.session), word), null);

    // ---- 4. several agents: a select box, once
    setAgents([C1, C2], [A1]);
    await ev('__studioTest.forget()');
    word = await mark();
    s = await openDialog();
    check('two sessions of the project\'s app: a select box, confirm disabled', s.selectShown && s.okDisabled && s.key === null && s.options.length === 4, s.options);
    check('the box lists both sessions and the other app\'s conversation by name, then the project\'s inbox', s.options.map((o) => o.text).join('|') === 'Claude Code · 做片的会话|Claude Code · 另一个会话|反重力 · 反重力对话甲|工程信箱（等 Agent 来取）', s.options.map((o) => o.text));
    await shot(opt('--shot-many', ''));
    await ev(`__studioTest.pick('session:antigravity:${A1.session}')`); await sleep(150);
    s = await state();
    check('a choice enables confirm and says how that conversation receives it', !s.okDisabled && s.key === 'session:antigravity:' + A1.session && /只发给这一个对话/.test(s.state), s.state);
    s = await confirm();
    box = inbox('antigravity') || [];
    check('it goes to that Antigravity conversation alone', s.last.sent && box.length === 1 && box[0].to_session === A1.session && box[0].from_peer === 'user', box.map((m) => [m.from_peer, m.to_session]));
    check('the choice is remembered: the app and the conversation', s.memory.peer === 'antigravity' && s.memory.session === A1.session, s.memory);
    await close();
    check('another Antigravity conversation\'s hook does not get it', !got(hookAgy(A2.session), word), null);
    const handed = hookAgy(A1.session);
    check('that conversation\'s own hook hands it over', handed.includes('injectSteps') && got(handed, word), handed.slice(0, 120));
    s = await openDialog();
    check('next time: no box, the remembered agent is named, 换一个 is there', !s.selectShown && s.toName === '反重力 · 反重力对话甲' && s.changeShown && !s.okDisabled, [s.selectShown, s.toName]);
    await ev(`document.getElementById('dlg-change').click()`); await sleep(150);
    s = await state();
    check('换一个 brings the box back with the current agent selected', s.selectShown && s.options.length === 4 && s.key === 'session:antigravity:' + A1.session, s.options);
    await close();

    // ---- 5. the remembered session is gone
    setAgents([C1, C2], [A2]);
    s = await openDialog();
    check('the remembered conversation gone, one left in that app: used without asking', !s.selectShown && s.toName === '反重力 · 反重力对话乙', [s.selectShown, s.toName]);
    await close();
    setAgents([C1, C2], [A2, A3]);
    s = await openDialog();
    check('the remembered conversation gone, several in that app: asked again', s.selectShown && s.okDisabled, [s.selectShown, s.options]);
    await close();

    // ---- 6. a listener alive on the project's mailbox
    const lis = spawn(PY, ['-X', 'utf8', path.join(BRIDGE, 'standby.py'), '--for', 'claude', '--name', meta.agent.mailbox, '--hours', '0.05', '--poll', '0.5'], { env: ENV, stdio: ['ignore', 'pipe', 'pipe'] });
    kids.push(lis); let lisOut = ''; lis.stdout.setEncoding('utf8'); lis.stdout.on('data', (d) => { lisOut += d; });
    const lisDone = new Promise((r) => lis.on('close', r));
    for (let t = 0; t < 10000 && !/"armed"/.test(lisOut); t += 100) await sleep(100);
    setAgents([C1, C2], [A1]);
    s = await openDialog();
    check('an app chosen earlier wins over another app\'s listener', !s.selectShown && s.toName === '反重力 · 反重力对话甲', [s.selectShown, s.toName]);
    await close();
    await ev('__studioTest.forget()');
    s = await openDialog();
    check('with nothing remembered the listener is named, and Claude Code is one entry, the listener', !s.selectShown && s.toName === 'Claude Code（正在待命）' && /正在等这个工程的批注/.test(s.state) && s.info.agents.filter((a) => a.peer === 'claude').length === 1, [s.toName, s.info.agents.map((a) => a.key)]);
    await ev(`document.getElementById('dlg-change').click()`); await sleep(150);
    check('its box offers the listener and the other app\'s conversation, not Claude Code\'s sessions', (await state()).options.map((o) => o.text).join('|') === 'Claude Code（正在待命）|反重力 · 反重力对话甲|工程信箱（等 Agent 来取）', (await state()).options);
    word = await mark(); await close(); s = await openDialog();
    s = await confirm();
    const exit = await Promise.race([lisDone, sleep(15000).then(() => 'timeout')]);
    check('the list is addressed to the mailbox and wakes the listener', s.last.sent && s.last.listening && s.last.route === 'bridge' && s.last.addressed === 'mailbox' && exit === 0 && lisOut.includes(s.last.messageId), [s.last, exit]);
    await close();

    // ---- 7. nothing running
    setAgents([], []);
    s = await openDialog();
    check('nothing running: the app the project names, as a plain inbox, without asking', !s.selectShown && s.key === 'app:claude' && /没有检测到正在运行的 Claude Code/.test(s.state) && s.changeShown, [s.key, s.state]);
    check('a list already sent is flagged before sending again', await ev(`return !document.getElementById('dlg-warn').hidden`), null);
    await ev(`document.getElementById('dlg-change').click()`); await sleep(150);
    await ev(`__studioTest.pick('app:antigravity')`); await sleep(150);
    word = await mark(); await close(); s = await openDialog();
    await ev(`document.getElementById('dlg-change').click()`); await sleep(150);
    await ev(`__studioTest.pick('app:antigravity')`); await sleep(150);
    s = await confirm();
    box = (inbox('antigravity') || []).filter((m) => m.content.includes(word));
    check('choosing the other app sends unaddressed to its inbox', s.last.sent && s.last.kind === 'app' && box.length === 1 && !box[0].to_session, box.map((m) => m.to_session));
    await close();
    s = await openDialog();
    check('that choice of app is kept while nothing is running', !s.selectShown && s.key === 'app:antigravity', s.key);
    await close();

    // ---- 7b. an agent of a bridged app waiting on the project's own mailbox is that app's one entry
    {
      setAgents([C1, C2], [A1]);
      await ev('__studioTest.forget()');
      const c = spawn(process.execPath, [path.join(HERE, 'mailbox.mjs'), 'wait', '--project', project, '--app', 'Claude Code', '--title', '做片的会话', '--hours', '0.05', '--poll', '0.3'], { stdio: ['ignore', 'pipe', 'pipe'] });
      kids.push(c); let o = ''; c.stdout.setEncoding('utf8'); c.stdout.on('data', (d) => { o += d; });
      const done = new Promise((r) => c.on('close', r));
      for (let t = 0; t < 8000 && !/"waiting"/.test(o); t += 100) await sleep(100);
      await sleep(400);
      word = await mark();
      s = await openDialog();
      check('a Claude Code agent waiting on the mailbox is named, and its other sessions are not listed beside it', !s.selectShown && s.toName === 'Claude Code · 做片的会话（正在待命）' && s.info.agents.filter((a) => a.peer === 'claude').length === 1, [s.toName, s.info.agents.map((a) => a.key)]);
      s = await confirm();
      const x = await Promise.race([done, sleep(12000).then(() => 'timeout')]);
      check('it goes by the mailbox alone and wakes that agent', s.last.sent && s.last.route === 'mailbox' && s.last.listening && x === 0 && o.includes(word) && !(inbox('claude') || []).some((m) => m.content.includes(word)), [s.last, x]);
      await close();
    }

    // ---- 8. a page loaded before this build still sends `peer`
    const legacy = await raw(srv.port, { method: 'POST', pathName: '/api/send', headers: good, body: JSON.stringify({ id: 'index', peer: 'claude', list: one.replace('不该发出去', '旧页面') }) });
    check('an older page\'s send is still accepted', legacy.status === 200 && JSON.parse(legacy.body).sent, legacy.status);

    // ---- 9. a newer build on the same folder replaces the older server
    const pid0 = JSON.parse((await raw(srv.port, { pathName: '/api/ping', headers: own })).body).pid;
    const newer = await startServer({ ...ENV, STUDIO_BUILD: 'newer-build' });
    const ping1 = JSON.parse((await raw(newer.port, { pathName: '/api/ping', headers: { Host: `localhost:${newer.port}` } })).body);
    check('a newer build takes the folder\'s port from the older server', newer.port === srv.port && ping1.pid !== pid0 && ping1.build === 'newer-build', [srv.port, newer.port, pid0, ping1]);
    srv = newer;
    // a launcher from another copy of the skill finds this Studio and leaves it running
    const other = await startServer({ ...ENV, STUDIO_BUILD: 'another-copy-build', STUDIO_HOME: 'X:/another/copy/scripts/studio' });
    await sleep(400);
    const ping2 = JSON.parse((await raw(srv.port, { pathName: '/api/ping', headers: { Host: `localhost:${srv.port}` } })).body);
    check('a launcher from another copy of the skill leaves the running Studio alone', other.port === srv.port && ping2.pid === ping1.pid && ping2.build === 'newer-build', [other.port, ping2.pid, ping1.pid]);
  }

  // ---- 10. the project's own mailbox: what every agent has, on a machine with no bridge at all
  if (HAS_BRIDGE) { srv.proc.kill(); await sleep(600); srv = await startServer({ ...ENV, STUDIO_BRIDGE_CLI: 'none' }); base = `http://localhost:${srv.port}`; }
  const MAILBOX = path.join(HERE, 'mailbox.mjs');
  const mail = (...args) => spawnSync(process.execPath, [MAILBOX, ...args, '--project', project], { encoding: 'utf8' });
  const waiter = (app, title) => {
    const c = spawn(process.execPath, [MAILBOX, 'wait', '--project', project, '--app', app, '--title', title, '--hours', '0.05', '--poll', '0.3'], { stdio: ['ignore', 'pipe', 'pipe'] });
    kids.push(c); const w = { proc: c, out: '', code: null, done: null };
    c.stdout.setEncoding('utf8'); c.stdout.on('data', (d) => { w.out += d; });
    w.done = new Promise((r) => c.on('close', (x) => { w.code = x; r(x); }));
    return w;
  };
  const armed = async (w) => { for (let t = 0; t < 8000 && !/"waiting"/.test(w.out); t += 100) await sleep(100); await sleep(400); };
  const before = review().length;
  await open(base + '/');
  await ev('__studioTest.forget()');
  let word2 = await mark();
  s = await openDialog();
  check('nobody waiting: the project\'s inbox, named without a box, and said to need 「看批注」', !s.selectShown && s.key === 'inbox' && /工程信箱/.test(s.toName || '') && /看批注/.test(s.state) && s.okText === '确认发送' && !s.okDisabled, [s.key, s.toName, s.state]);
  await close();
  check('the page says, before anything is sent, that no agent is waiting', /没有 Agent 在等批注/.test(await ev('return await __studioTest.refreshWaiting()')), await ev(`return document.getElementById('agent-state').textContent`));
  // the server is restarted under the open tab (a launcher replaced it, or the machine slept): the tab must still send
  { const port0 = srv.port; srv.proc.kill(); await sleep(700); srv = await startServer({ ...ENV, STUDIO_BRIDGE_CLI: 'none' }); check('the restarted server is on the same port', srv.port === port0, [port0, srv.port]); }
  s = await openDialog();
  s = await confirm();
  check('a tab opened before the server restarted still sends: filed, left in the inbox, and the dialog says how the agent gets it', s.last.saved && s.last.sent && s.last.route === 'mailbox' && !s.last.listening && review().length === before + 1 && /已放进工程信箱/.test(s.result || '') && /看批注/.test(s.result || ''), [s.last, s.result]);
  await close();
  let chk = mail('check', '--app', 'Some Agent');
  check('an agent told 「看批注」 gets the list with one command', chk.status === 0 && chk.stdout.includes(word2) && chk.stdout.includes('【剪辑台批注】'), chk.stdout.slice(0, 200));
  const second = mail('check', '--app', 'Some Agent').stdout;
  check('the list is handed over once, and a later check names the list already taken', !second.includes(word2) && /没有新的批注/.test(second) && /最近一份已经被取走：work\/review\/.+_index\.md/.test(second), second.slice(0, 200));

  let w1 = waiter('Some Agent', '做片的对话'); await armed(w1);
  check('the page says who is waiting, before anything is sent', /Some Agent · 做片的对话 正在待命/.test(await ev('return await __studioTest.refreshWaiting()')), await ev(`return document.getElementById('agent-state').textContent`));
  { // the same conversation waits again (it re-arms, or asks the client to look): the older wait hands over
    const again = waiter('Some Agent', '做片的对话'); await armed(again);
    const x = await Promise.race([w1.done, sleep(8000).then(() => 'timeout')]);
    const now = JSON.parse(mail('status', '--json').stdout).agents.filter((a) => a.waiting);
    check('a newer wait of the same conversation takes over: the older one ends as a success that says so, one agent is waiting', x === 0 && /"replaced"/.test(w1.out) && /do not run wait again/.test(w1.out) && now.length === 1, [x, now.map((a) => a.id)]);
    w1 = again;
    const mine = mail('open', '--no-browser', '--app', 'Some Agent', '--title', '做片的对话'), notMine = mail('open', '--no-browser', '--app', 'Another Agent');
    const lastLine = (t) => t.trim().split('\n').pop();
    check('an agent that is already waiting asks the client to look with `open`, whose last line tells it its wait is running', mine.status === 0 && /^your wait \(Some Agent · 做片的对话\) is running/.test(lastLine(mine.stdout)) && /^you are not waiting on this project/.test(lastLine(notMine.stdout)) && /also waiting on this project: Some Agent/.test(notMine.stdout), [mine.stdout, notMine.stdout]);
    const reworded = mail('open', '--no-browser', '--app', 'some agent', '--title', '换了说法的标题');
    check('asked under another title or spelling, it names the wait already running instead of saying none', /^Some Agent is already waiting on this project as 「做片的对话」: if that is this conversation, do not wait again/.test(lastLine(reworded.stdout)), reworded.stdout);
  }
  word2 = await mark();
  s = await openDialog();
  check('one agent waiting: it is named under the name it gave, with no box', !s.selectShown && s.toName === 'Some Agent · 做片的对话（正在待命）' && /正在等这个工程的批注/.test(s.state), [s.selectShown, s.toName, s.state]);
  s = await confirm();
  let exit2 = await Promise.race([w1.done, sleep(12000).then(() => 'timeout')]);
  check('the waiting agent\'s command returns with the list at once', s.last.sent && s.last.listening && exit2 === 0 && w1.out.includes(word2), [s.last, exit2, w1.out.slice(-200)]);
  check('the dialog says it has started', /现在就会开始处理/.test(s.result || ''), s.result);
  await close();

  w1 = waiter('Agent 甲', '第一位'); const w2 = waiter('Agent 乙', '第二位'); await armed(w1); await armed(w2);
  word2 = await mark();
  s = await openDialog();
  check('two agents waiting: a select box, confirm disabled', s.selectShown && s.okDisabled && s.options.filter((o) => /正在待命/.test(o.text)).length === 2, s.options);
  const keyB = (s.options.find((o) => /Agent 乙/.test(o.text)) || {}).key;
  await ev(`__studioTest.pick(${JSON.stringify(keyB || '')})`); await sleep(150);
  s = await confirm();
  exit2 = await Promise.race([w2.done, sleep(12000).then(() => 'timeout')]);
  check('only the chosen agent gets the list; the other keeps waiting', exit2 === 0 && w2.out.includes(word2) && w1.code === null && !w1.out.includes(word2), [exit2, w1.code]);
  await close();
  s = await openDialog();
  check('the chosen app is remembered, and with it gone its agent is no longer named', !s.toName || !/Agent 乙/.test(s.toName), s.toName);
  await close();
  try { w1.proc.kill(); } catch { /* gone */ }
  check('no page errors', out.errors.length === 0, out.errors);

  // ---- 11. `wait --open`: asking the client to look and waiting are one command, and the Studio outlives it
  {
    srv.proc.kill(); await sleep(700);
    const E2 = { ...ENV, STUDIO_BRIDGE_CLI: 'none' };
    const c = spawn(process.execPath, [MAILBOX, 'wait', '--project', project, '--app', 'Some Agent', '--title', '请用户看', '--open', '--no-browser', '--hours', '0.05', '--poll', '0.3'], { env: E2, stdio: ['ignore', 'pipe', 'pipe'] });
    kids.push(c); let o = ''; c.stdout.setEncoding('utf8'); c.stdout.on('data', (d) => { o += d; });
    for (let t = 0; t < 15000 && !/studio: /.test(o); t += 100) await sleep(100);
    await sleep(600);
    const m = /studio: http:\/\/localhost:(\d+)\/ \(started for the client\)/.exec(o), port = m ? +m[1] : 0;
    const pingA = port ? JSON.parse((await raw(port, { pathName: '/api/ping', headers: { Host: `localhost:${port}` } })).body || '{}') : {};
    check('wait --open starts the Studio for the client and says what they will see', !!port && pingA.studio && /preview of web\/index\.html: none/.test(o), o.slice(0, 400));
    c.kill(); await sleep(1200);
    const pingB = port ? await raw(port, { pathName: '/api/ping', headers: { Host: `localhost:${port}` } }) : { status: 0, body: '{}' };
    check('the Studio it started outlives the command', pingB.status === 200 && JSON.parse(pingB.body).pid === pingA.pid, [pingB.status, pingA.pid]);
    const again = spawnSync(process.execPath, [MAILBOX, 'open', '--project', project, '--no-browser'], { env: E2, encoding: 'utf8' });
    check('asked again, it finds that Studio and starts no second one', again.status === 0 && /already running|already open/.test(again.stdout) && /nobody is waiting/.test(again.stdout), again.stdout.slice(0, 300));
    if (port) {
      await open(`http://localhost:${port}/`);
      await ev('return await __studioTest.refreshWaiting()');
      const third = spawnSync(process.execPath, [MAILBOX, 'open', '--project', project], { env: E2, encoding: 'utf8' });
      check('with a Studio page open on the project, no second tab is opened', third.status === 0 && /already open on the client's screen: no new tab/.test(third.stdout), third.stdout.slice(0, 200));
    }
    try { if (pingA.pid) process.kill(pingA.pid); } catch { /* gone */ }
  }

  // ---- 12. a picture goes with each note: its frame from the frame cache, with the mark on it
  {
    const s2 = await startServer({ ...ENV, STUDIO_BRIDGE_CLI: 'none' }), base2 = `http://localhost:${s2.port}`, own2 = { Host: `localhost:${s2.port}` };
    const dirR = path.join(project, 'work', 'review');
    const jpegSize = (buf) => { for (let i = 2; i + 9 < buf.length;) { if (buf[i] !== 0xff) return null; const k = buf[i + 1], len = buf.readUInt16BE(i + 2); if (k >= 0xc0 && k <= 0xc3) return [buf.readUInt16BE(i + 7), buf.readUInt16BE(i + 5)]; i += 2 + len; } return null; };
    await open(base2 + '/');                       // the two notes: a point on frame 3, a ring on frame 40
    await ev('__studioTest.forget(); __studioTest.sendPics(true)');
    const mdBefore = review();
    s = await openDialog();
    const fileLine = await ev(`return document.getElementById('dlg-file').textContent`);
    check('the dialog says a picture goes with each note and that two frames are rendered first', /每条批注附一张带标记的截图/.test(fileLine) && /有 2 帧/.test(fileLine), fileLine);
    await ev(`document.getElementById('dlg-ok').click()`); await until('__studioTest.sendState().done', 150000); s = await state();
    const md = review().filter((n) => !mdBefore.includes(n)), stem = md.length === 1 ? md[0].replace(/\.md$/, '') : '';
    const text = stem ? fs.readFileSync(path.join(dirR, md[0]), 'utf8') : '', picDir = path.join(dirR, stem), names = stem && fs.existsSync(picDir) ? fs.readdirSync(picDir).sort() : [];
    check('the send carries a picture for each note', s.last && s.last.saved && s.last.sent && s.last.pics === 2 && s.last.picDir === 'work/review/' + stem && /截图：2 张/.test(s.result || ''), [s.last && s.last.pics, s.last && s.last.picDir, s.result]);
    check('the pictures are filed beside the list under names the server makes', names.join() === 'n01_f000003.jpg,n02_f000040.jpg', names);
    const bufs = names.map((n) => fs.readFileSync(path.join(picDir, n)));
    check('each is a 1280x720 JPEG', bufs.length === 2 && bufs.every((b) => b[0] === 0xff && b[1] === 0xd8 && b.length > 3000 && String(jpegSize(b)) === '1280,720'), bufs.map((b) => [b.length, jpegSize(b)]));
    const abs = (n) => path.join(picDir, n).split(path.sep).join('/');
    check('the list the agent gets names each picture', /截图：每条批注一张/.test(text) && text.includes('#1 ' + abs('n01_f000003.jpg')) && text.includes('#2 ' + abs('n02_f000040.jpg')) && !/没有截图/.test(text), text.slice(-400));
    const k = await ev('return __studioTest.cache()');
    check('only the frames the notes sit on were rendered for them', k.fresh === 2 && /^0{3}20{36}20*$/.test(k.state), { fresh: k.fresh });
    if (opt('--pics', '')) { fs.mkdirSync(opt('--pics', ''), { recursive: true }); names.forEach((n, i) => fs.writeFileSync(path.join(opt('--pics', ''), n), bufs[i])); }
    await close();

    // what the server takes from a request, whatever page wrote it
    const tok2 = JSON.parse((await raw(s2.port, { pathName: '/api/info', headers: own2 })).body).token;
    const good2 = { ...own2, Origin: base2, 'Content-Type': 'application/json', 'X-Studio-Token': tok2 };
    const post = async (body) => { const r = await raw(s2.port, { method: 'POST', pathName: '/api/send', headers: good2, body: JSON.stringify(body) }); let j = null; try { j = JSON.parse(r.body); } catch { /* not JSON */ } return { status: r.status, j }; };
    const real = bufs[0] ? bufs[0].toString('base64') : '', listR = '发送测试 无预览\n#1 f3（0.13 s，S01）位置 50%, 50%：甲\n#2 f40（1.67 s，S01）位置 50%, 50%：乙';
    const dirsBefore = fs.readdirSync(dirR);
    const r1 = await post({ id: 'index', agent: 'inbox', list: listR, pics: [
      { n: 1, f: 3, jpeg: Buffer.from('not a picture at all '.repeat(40)).toString('base64') },   // not a JPEG
      { n: 7, f: 3, jpeg: real },                                                               // a note the list does not have
      { n: 2, f: 40, name: '../../evil.jpg', file: '../evil.jpg', jpeg: real },                  // a name of the page's own
      { n: 2, f: 40, jpeg: real }] });                                                          // a second one for the same note
    const d1 = fs.readdirSync(dirR).filter((n) => !dirsBefore.includes(n)), dir1 = d1.find((n) => !/\.md$/.test(n)), md1 = d1.find((n) => /\.md$/.test(n));
    const in1 = dir1 ? fs.readdirSync(path.join(dirR, dir1)) : [], text1 = md1 ? fs.readFileSync(path.join(dirR, md1), 'utf8') : '';
    const strays = [path.join(project, 'evil.jpg'), path.join(project, 'work', 'evil.jpg'), path.join(dirR, 'evil.jpg'), path.join(tmp, 'evil.jpg')].filter((f) => fs.existsSync(f));
    check('bytes that are not a JPEG, a picture for a note that is not there and a second one for a note are not filed', r1.status === 200 && r1.j && r1.j.saved && r1.j.pics === 1 && in1.join() === 'n02_f000040.jpg', [r1.status, r1.j && r1.j.pics, in1]);
    check("a file name of the page's own is never used", strays.length === 0 && d1.length === 2, { strays, d1 });
    check('a note without a picture is listed as having none', /#1 没有截图/.test(text1) && /写着「没有截图」的/.test(text1) && /#2 .*n02_f000040\.jpg/.test(text1), text1.slice(-300));
    const r2 = await post({ id: 'index', agent: 'inbox', list: listR });
    const md2 = fs.readdirSync(dirR).filter((n) => !dirsBefore.includes(n) && !d1.includes(n)), text2 = md2.length === 1 ? fs.readFileSync(path.join(dirR, md2[0]), 'utf8') : '';
    check('a request without pictures files the list and says nothing about pictures', r2.status === 200 && r2.j && r2.j.pics === null && md2.length === 1 && text2.includes('#2 f40') && !/截图/.test(text2), [r2.status, md2]);
    const r3 = await post({ id: 'index', agent: 'inbox', list: listR, pics: [{ n: 1, f: 3, jpeg: 'A'.repeat(25 << 20) }] });
    check('a body over the cap is refused', r3.status === 413 || r3.status === 0, r3.status);
    s2.proc.kill();
  }
} catch (e) { out.fatal = String((e && e.stack) || e); code = 1; }

try { ws && ws.close(); } catch { /* closed */ }
try { chrome && chrome.kill(); } catch { /* gone */ }
for (const k of kids) { try { k.kill(); } catch { /* gone */ } }
await sleep(500);
if (!argv.includes('--keep')) { for (const d of [prof, tmp]) { try { d && fs.rmSync(d, { recursive: true, force: true }); } catch { /* a file still held: left in the temp folder */ } } }
else out.kept = tmp;
out.passed = out.checks.filter((c) => c.ok).length; out.total = out.checks.length;
if (opt('--json', '')) fs.writeFileSync(opt('--json', ''), JSON.stringify(out, null, 1));
for (const c of out.checks) console.log(`${c.ok ? 'ok  ' : 'FAIL'} ${c.name}${c.ok ? '' : '  -> ' + JSON.stringify(c.got)}`);
if (out.fatal) console.log('fatal: ' + out.fatal);
console.log(`${out.passed}/${out.total} passed`);
process.exit(code);
