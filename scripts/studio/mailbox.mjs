#!/usr/bin/env node
// The project's own mailbox: how the client's review notes reach whatever agent is making the film.
// It is plain files inside the project folder, so any agent can use it with Node alone: no account, no server, no
// other program, and nothing outside the project (an agent shut in its workspace can still reach it).
//
//   <project>/work/review/<time>_<page>.md     the lists the client sent from the Studio (the record; never deleted)
//   <project>/work/mailbox/inbox/*.json        lists waiting to be taken: { id, to, created, file, name, count }
//   <project>/work/mailbox/taken/*.json        lists an agent took, with who and when (still readable)
//   <project>/work/mailbox/agents/<id>.json    agents waiting on this project: { id, app, title, pid, host, state, beat }
//
// An agent gets on the mailbox in one of two ways, and only the agent that directs the film does it (a helper or a
// swarm worker never takes the client's mail):
//   wait   node mailbox.mjs wait --project <folder> [--app "<your app>"] [--title "<this conversation>"] [--open] [--hours 12]
//          Run it in the background from the moment the conversation starts work on the project, and again after
//          each list: the client may open the Studio on their own at any time, and nothing outside a conversation
//          can put its agent on standby. It prints one line when it starts, then returns with the list the moment
//          the client sends one (exit 0), or after --hours with nothing (exit 2). While it runs, the Studio names
//          this agent as the one that is waiting. For a host that wakes its agent when a background command ends.
//          --open also puts the Studio on the client's screen first: for an agent that is not waiting yet, asking
//          the client to look and starting to wait are then one command. (A second wait of the same app and title
//          takes over from the first, which ends with {"event":"replaced"}, exit 0: an agent that is already
//          waiting uses `open` instead.)
//   open   node mailbox.mjs open --project <folder> [--app "<your app>" --title "<this conversation>"]
//          Puts the Studio on the client's screen and returns at once: how an agent that is already waiting asks
//          the client to look, and how a host that cannot wait opens it. It says whether the preview is missing or
//          stale, and, given --app, whether that agent's own wait is still running. A Studio already serving the
//          project is left running, with no second tab while its page is open; one this command starts outlives it.
//   check  node mailbox.mjs check --project <folder> [--app "<your app>"]
//          Prints any list not yet taken and returns at once (exit 0 either way). For a host that cannot be woken:
//          the client sends, then says 「看批注」 to the agent, and the agent runs this.
// Also:   status --project <folder> [--json]     who is waiting, how many lists are untaken
//          self-test                              exercises the mailbox in a temp folder; exit 0 / 2
// A list is taken once: by the agent it is addressed to, or by anyone when it is unaddressed or its addressee is gone.
// The Studio's server imports this file to list the waiting agents and to put a list in the inbox.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const BEAT_EVERY = 15e3, ALIVE_FOR = 50e3;
const dirOf = (project) => path.join(path.resolve(project), 'work', 'mailbox');
const sub = (project, name) => path.join(dirOf(project), name);
const nowIso = () => new Date().toISOString();
const pause = (ms) => { try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms); } catch { /* no shared memory: go on at once */ } };

function ensure(project) {
  for (const n of ['inbox', 'taken', 'agents']) fs.mkdirSync(sub(project, n), { recursive: true });
  const ig = path.join(dirOf(project), '.gitignore');
  if (!fs.existsSync(ig)) { try { fs.writeFileSync(ig, '# the mailbox is working state (heartbeats, taken marks): keep it out of the history\n*\n', 'utf8'); } catch { /* a read-only checkout: the mailbox still works */ } }
}
/** write a JSON file so that a reader never sees half of it */
function put(file, obj) {
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(3).toString('hex')}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1) + '\n', 'utf8');
  for (let i = 0; ; i++) { try { fs.renameSync(tmp, file); return; } catch (e) { if (i >= 8) { try { fs.rmSync(tmp, { force: true }); } catch { /* left behind */ } throw e; } pause(30); } }
}
const get = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const jsons = (dir) => { try { return fs.readdirSync(dir).filter((n) => n.endsWith('.json')).sort(); } catch { return []; } };
const pidAlive = (pid) => { try { process.kill(pid, 0); return true; } catch (e) { return e.code === 'EPERM'; } };

/** is this agent still waiting: its heartbeat is fresh, and on this machine its process exists */
export function alive(a, now = Date.now()) {
  if (!a || a.state !== 'waiting' || !a.beat || !(now - Date.parse(a.beat) < ALIVE_FOR)) return false;
  return a.host === os.hostname() && Number.isInteger(a.pid) ? pidAlive(a.pid) : true;
}
/** the agents on this project's mailbox: [{ id, app, title, state, waiting, seen }]; `waiting` ones can be addressed */
export function listAgents(project) {
  const out = [];
  for (const n of jsons(sub(project, 'agents'))) {
    const a = get(path.join(sub(project, 'agents'), n));
    if (!a || !a.id) continue;
    out.push({ id: String(a.id), app: String(a.app || 'Agent'), title: String(a.title || ''), state: a.state, waiting: alive(a), seen: a.beat || a.since || null });
  }
  return out.sort((x, y) => (y.waiting - x.waiting) || String(y.seen).localeCompare(String(x.seen)));
}
/** put a list in the inbox: `file` is the filed list, relative to the project; `to` an agent id, or null for anyone */
export function deliver(project, { to = null, file, name = '', count = 0 }) {
  ensure(project);
  const id = 'note_' + nowIso().replace(/[-:.TZ]/g, '').slice(0, 14) + '_' + crypto.randomBytes(3).toString('hex');
  put(path.join(sub(project, 'inbox'), id + '.json'), { v: 1, id, to: to || null, created: nowIso(), file, name, count });
  return id;
}
/** how many lists nobody has taken yet */
export const untaken = (project) => jsons(sub(project, 'inbox')).length;
/** the list taken most recently ({ file, takenBy, takenAt, ... }), or null: file names start with the time sent */
export function lastTaken(project) { const names = jsons(sub(project, 'taken')); return names.length ? get(path.join(sub(project, 'taken'), names[names.length - 1])) : null; }
/** take every list this agent may take: its own, the unaddressed, and those whose addressee is no longer waiting.
 *  A list is taken by moving its file, so two agents can never both get it. Returns [{ id, file, text, ... }]. */
export function take(project, me) {
  ensure(project);
  const waiting = new Set(listAgents(project).filter((a) => a.waiting).map((a) => a.id)), got = [];
  for (const n of jsons(sub(project, 'inbox'))) {
    const from = path.join(sub(project, 'inbox'), n), m = get(from);
    if (!m || (m.to && m.to !== me && waiting.has(m.to))) continue;
    const to = path.join(sub(project, 'taken'), n);
    let mine = false;
    for (let i = 0; i < 5 && !mine; i++) { try { fs.renameSync(from, to); mine = true; } catch (e) { if (e.code === 'ENOENT') break; pause(30); } }
    if (!mine) continue;                                   // another agent took it first
    const full = { ...m, takenBy: me, takenAt: nowIso() };
    try { put(to, full); } catch { /* the list is ours either way */ }
    let text = ''; try { text = fs.readFileSync(path.resolve(project, m.file), 'utf8'); } catch { text = `（清单文件读不到：${m.file}）`; }
    got.push({ ...full, text });
  }
  return got;
}
function register(project, a) { ensure(project); put(path.join(sub(project, 'agents'), a.id + '.json'), { v: 1, host: os.hostname(), pid: process.pid, ...a, beat: nowIso() }); }
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'agent';
const show = (lists) => lists.map((m, i) => `=== 审片室批注 ${i + 1}/${lists.length} · ${m.file} ===\n${m.text.trimEnd()}\n`).join('\n');

// ------------------------------------------------------------------ opening the Studio for the client
// Which Studio this is. Another copy of the Studio can run beside it, on the same
// project even: it answers /api/ping with { studio: true }, this one with { room: ROOM } and never `studio`, so each
// takes the other for "something else on that port"; and their ports never meet (that one: 4200-4918 for a folder,
// 4173 for its list; this one: 5300-6018, 5188).
export const ROOM = 'chiaki-video';
/** a folder's own Studio port: the same folder always gets the same one (the server starts there, or just above) */
export function portOf(folder) {
  const h = crypto.createHash('sha1').update(path.resolve(folder).replace(/\\/g, '/').toLowerCase()).digest();
  return 5300 + (h.readUInt32BE(0) % 700);
}
const ping = async (port) => { try { const r = await fetch(`http://127.0.0.1:${port}/api/ping`, { signal: AbortSignal.timeout(800) }); return r.ok ? await r.json() : { other: true }; } catch (e) { return e && e.name === 'TimeoutError' ? { other: true } : null; } };
function openUrl(url) {
  const [bin, args] = process.platform === 'win32' ? ['cmd', ['/c', 'start', '', url]] : process.platform === 'darwin' ? ['open', [url]] : ['xdg-open', [url]];
  try { const c = spawn(bin, args, { stdio: 'ignore', detached: true, windowsHide: true }); c.on('error', () => {}); c.unref(); } catch { /* the address is printed */ }
}
/** Put this project's Studio on the client's screen. A Studio of this kind (ROOM) already serving the folder is left as
 *  it is, whatever copy of the skill started it: the browser is opened on it, unless a Studio page is open there
 *  already (another copy on the same folder is another kind: it is left alone and not used). Otherwise
 *  the server is started on its own, so that it outlives this command (a background command gets stopped from
 *  outside; the client's Studio must not go with it). Resolves { port, started, pageOpen }. */
export async function openStudio(project, { browser = true } = {}) {
  const root = path.resolve(project), want = root.split(path.sep).join('/').toLowerCase();
  const find = async () => { for (let port = portOf(root), i = 0; i < 20; i++, port++) { const who = await ping(port); if (!who) return null; if (who.room === ROOM && who.root && who.root.toLowerCase() === want) return { port, who }; } return null; };
  const up = await find();
  if (up) { if (browser && !up.who.page) openUrl(`http://localhost:${up.port}/`); return { port: up.port, started: false, pageOpen: !!up.who.page }; }
  const server = path.join(path.dirname(fileURLToPath(import.meta.url)), 'server.mjs');
  const args = [server, '--project', root, ...(browser ? ['--open'] : ['--no-browser'])];
  // Windows: through `start`, so the server is not a child of this command; elsewhere a detached process of its own session
  const c = process.platform === 'win32'
    ? spawn('cmd', ['/c', 'start', 'Chiaki Studio', '/min', process.execPath, ...args], { stdio: 'ignore', windowsHide: true })
    : spawn(process.execPath, args, { stdio: 'ignore', detached: true });
  c.on('error', () => {}); c.unref();
  for (let t = 0; t < 60; t++) { await sleep(150); const now = await find(); if (now) return { port: now.port, started: true, pageOpen: false }; }
  throw new Error('the Studio server did not answer');
}

// ------------------------------------------------------------------ the commands
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
/** tell the agent, in the command's own output, what the client will see when the Studio opens */
async function describeStudio(project, o) {
  let st;
  try { st = await openStudio(project, { browser: !o.noBrowser }); }
  catch (e) { st = { port: 0, error: String((e && e.message) || e) }; }
  if (!st.port) {
    console.log(`studio: could not be started from here (${st.error || 'no answer'}). Ask the client to double-click the launcher in the project folder; this command keeps waiting either way.`);
    return;
  }
  console.log(`studio: http://localhost:${st.port}/ (${st.started ? 'started for the client' : st.pageOpen ? 'already open on the client\'s screen: no new tab' : o.noBrowser ? 'already running' : 'already running: opened in the browser'})`);
  try {
    const get = async (p) => (await fetch(`http://127.0.0.1:${st.port}${p}`, { signal: AbortSignal.timeout(20000) })).json();
    for (const p of await get('/api/projects')) {
      const d = await get('/api/project?id=' + encodeURIComponent(p.id)), pv = d.preview, sh = d.shots;
      console.log(pv ? `preview of ${d.page}: ${pv.file}${pv.changed && pv.changed.length ? ` (${pv.changed.length}${pv.changed.length >= 40 ? '+' : ''} project files changed since it was rendered: render it again before the client looks)` : ' (up to date)'}`
        : `preview of ${d.page}: none. The client can still play it (the page draws while it plays, skipping frames where it is heavy) and can render it inside the Studio; rendering the whole film ahead with "cut.py preview <project> <name>" lets it play smoothly from the first click`);
      const n = sh && sh.data && Array.isArray(sh.data.shots) ? sh.data.shots.length : 0;
      console.log(n ? `shots of ${d.page}: ${n} (${sh.file})`
        : `shots of ${d.page}: ${!sh ? 'no shot table' : sh.sample ? "the template's sample, not the film's (" + sh.file + ')' : sh.error ? 'unreadable (' + sh.file + ')' : 'an empty table (' + sh.file + ')'}. The Studio cuts its timeline at T3_CONFIG.cues meanwhile (one block when there are none); a shot table beside the page (shots.js: window.T3_SHOTS) names the shots on V1 and in the 镜头 tab`);
    }
  } catch { /* the page list is a courtesy */ }
}
async function cmdWait(o) {
  const project = path.resolve(o.project), id = o.id || `${slug(o.app)}-${crypto.randomBytes(3).toString('hex')}`;
  const me = { id, app: o.app, title: o.title, state: 'waiting', since: nowIso() };
  const file = path.join(sub(project, 'agents'), id + '.json');
  const leave = (state) => { try { put(file, { v: 1, host: os.hostname(), pid: process.pid, ...me, state, beat: nowIso() }); } catch { /* the folder is gone */ } };
  for (const sig of ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => { leave('left'); process.exit(130); });
  // one wait per conversation: an earlier wait of the same app and title on this project hands over to this one
  ensure(project);
  for (const n of jsons(sub(project, 'agents'))) {
    const f = path.join(sub(project, 'agents'), n), a = get(f);
    if (a && a.id !== id && alive(a) && a.app === o.app && (a.title || '') === (o.title || '')) { try { put(f, { ...a, state: 'replaced', by: id }); } catch { /* it will time out by itself */ } }
  }
  register(project, me);
  console.log(JSON.stringify({ event: 'waiting', id, app: o.app, project: project.split(path.sep).join('/'), until: new Date(Date.now() + o.hours * 3600e3).toISOString() }));
  if (o.open) await describeStudio(project, o);
  const end = Date.now() + o.hours * 3600e3; let beat = Date.now();
  while (Date.now() < end) {
    const mine = get(file);
    // handed over to a newer wait of the same conversation: not a list and not an error, so it ends as a success
    // (a host that reports a non-zero exit as a failed task invites its agent to start waiting again, which would
    // take over from the newer wait in turn)
    if (mine && mine.state === 'replaced') { console.log(JSON.stringify({ event: 'replaced', id, by: mine.by || null, note: 'your newer wait on this project took over from this one. This is not a list and not an error: do not run wait again because of it.' })); return 0; }
    const lists = take(project, id);
    if (lists.length) { leave('seen'); console.log(show(lists)); return 0; }
    if (Date.now() - beat >= BEAT_EVERY) { register(project, me); beat = Date.now(); }
    await sleep(o.poll * 1000);
  }
  leave('seen');
  console.log(JSON.stringify({ event: 'timeout', id }));
  return 2;
}
async function cmdOpen(o) {
  const project = path.resolve(o.project);
  await describeStudio(project, o);
  const w = listAgents(project).filter((a) => a.waiting), label = (a) => a.app + (a.title ? ' · ' + a.title : '');
  // With --app (and --title) the answer is about the caller itself, and it is the last line printed: is its own wait
  // still running. The app is compared loosely ("claude code" = "Claude Code"); a wait of the same app under another
  // title is named rather than overlooked, since a conversation may have worded its title differently the first time
  // and a second wait would show the client two entries for one agent.
  const key = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9一-鿿]+/g, '');
  const sameApp = o.appGiven ? w.filter((a) => key(a.app) === key(o.app)) : [];
  const mine = sameApp.filter((a) => !o.title || a.title === o.title);
  const others = w.filter((a) => !sameApp.includes(a));
  if (others.length) console.log(`${o.appGiven ? 'also waiting' : 'waiting'} on this project: ${others.map(label).join(', ')}`);
  else if (!o.appGiven) console.log('nobody is waiting on this project: the client will have to say 「看批注」 after sending (or run `wait` in the background)');
  if (o.appGiven) {
    console.log(mine.length ? `your wait (${label(mine[0])}) is running: the client's list will come back through it`
      : sameApp.length ? `${sameApp[0].app} is already waiting on this project as 「${sameApp.map((a) => a.title || '没有标题').join('」「')}」: if that is this conversation, do not wait again; if it is another conversation, run \`wait\` in the background now`
        : 'you are not waiting on this project: run `wait` in the background now, or the client will have to say 「看批注」 after sending');
  }
  return 0;
}
function cmdCheck(o) {
  const project = path.resolve(o.project), id = o.id || `${slug(o.app)}-check`;
  const lists = take(project, id);
  try { put(path.join(sub(project, 'agents'), id + '.json'), { v: 1, host: os.hostname(), pid: process.pid, id, app: o.app, title: o.title, state: 'seen', since: nowIso(), beat: nowIso() }); } catch { /* read-only: the lists were still printed */ }
  if (lists.length) { console.log(show(lists)); return 0; }
  console.log('没有新的批注。');
  // A list may have been sent all the same: a wait takes it out of the inbox, and on a host that did not wake its
  // agent the list was never read. So the last list taken is named, for the agent to read if it has not handled it.
  const last = lastTaken(project);
  if (last) console.log(`最近一份已经被取走：${last.file}（${last.takenAt ? new Date(last.takenAt).toLocaleString('zh-CN', { hour12: false }) : '时间不明'}，由 ${last.takenBy || '不明'} 取走）。如果这个对话还没有处理过它，直接读这个文件。`);
  return 0;
}
function cmdStatus(o) {
  const project = path.resolve(o.project), agents = listAgents(project), n = untaken(project);
  if (o.json) { console.log(JSON.stringify({ project: project.split(path.sep).join('/'), untaken: n, agents }, null, 1)); return 0; }
  console.log(`工程信箱：${project.split(path.sep).join('/')}`);
  console.log(`还没被取走的批注：${n} 份`);
  for (const a of agents) console.log(`${a.waiting ? '正在等' : '来过  '}  ${a.app}${a.title ? ' · ' + a.title : ''}  （${a.id}，${a.seen || ''}）`);
  if (!agents.length) console.log('还没有 Agent 上过这个信箱。');
  return 0;
}
function selfTest() {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "mailbox test 信箱 o'k-")), checks = [];
  const ok = (name, cond, got) => { checks.push([name, !!cond]); console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${cond ? '' : '  -> ' + JSON.stringify(got)}`); };
  try {
    const list = (n) => { const rel = `work/review/list_${n}.md`; fs.mkdirSync(path.join(tmp, 'work', 'review'), { recursive: true }); fs.writeFileSync(path.join(tmp, rel), `【审片室批注】第 ${n} 份\n#1 f3 位置 50%, 50%：测试 ${n}\n`, 'utf8'); return rel; };
    ok('an empty project has no agents and no lists', listAgents(tmp).length === 0 && untaken(tmp) === 0);
    deliver(tmp, { file: list(1), name: 't', count: 1 });
    ok('a list sent to nobody waits in the inbox', untaken(tmp) === 1);
    let got = take(tmp, 'agent-a');
    ok('the first agent to check takes it, with its text', got.length === 1 && got[0].text.includes('测试 1') && got[0].takenBy === 'agent-a', got);
    ok('it is taken once', take(tmp, 'agent-b').length === 0 && untaken(tmp) === 0);
    ok('a taken list stays readable', jsons(sub(tmp, 'taken')).length === 1 && fs.existsSync(path.join(tmp, 'work/review/list_1.md')));
    ok('the last list taken can be named, with who took it', (lastTaken(tmp) || {}).file === 'work/review/list_1.md' && lastTaken(tmp).takenBy === 'agent-a', lastTaken(tmp));
    register(tmp, { id: 'agent-w', app: 'Some Agent', title: '第一次试用', state: 'waiting', since: nowIso() });
    let who = listAgents(tmp);
    ok('a waiting agent is listed under the name it gave', who.length === 1 && who[0].waiting && who[0].app === 'Some Agent' && who[0].title === '第一次试用', who);
    deliver(tmp, { to: 'agent-w', file: list(2), count: 1 });
    ok('a list addressed to a waiting agent is not taken by another', take(tmp, 'agent-b').length === 0 && untaken(tmp) === 1);
    got = take(tmp, 'agent-w');
    ok('its addressee takes it', got.length === 1 && got[0].text.includes('测试 2'), got);
    deliver(tmp, { to: 'agent-w', file: list(3), count: 1 });
    put(path.join(sub(tmp, 'agents'), 'agent-w.json'), { v: 1, id: 'agent-w', app: 'Some Agent', host: os.hostname(), pid: process.pid, state: 'seen', beat: nowIso() });
    ok('an agent that stopped waiting is no longer an address', !listAgents(tmp)[0].waiting);
    got = take(tmp, 'agent-b');
    ok('a list whose addressee is gone can be taken by whoever checks', got.length === 1 && got[0].text.includes('测试 3'), got);
    put(path.join(sub(tmp, 'agents'), 'agent-old.json'), { v: 1, id: 'agent-old', app: 'Old', host: os.hostname(), pid: process.pid, state: 'waiting', beat: new Date(Date.now() - 5 * 60e3).toISOString() });
    ok('a stale heartbeat is not waiting', !listAgents(tmp).find((a) => a.id === 'agent-old').waiting);
    put(path.join(sub(tmp, 'agents'), 'agent-dead.json'), { v: 1, id: 'agent-dead', app: 'Dead', host: os.hostname(), pid: 2 ** 22 + 12345, state: 'waiting', beat: nowIso() });
    ok('a fresh heartbeat from a process that is gone is not waiting', !listAgents(tmp).find((a) => a.id === 'agent-dead').waiting);
    ok('the mailbox keeps itself out of git', fs.readFileSync(path.join(dirOf(tmp), '.gitignore'), 'utf8').includes('*'));
  } catch (e) { ok('no exception', false, String(e && e.stack || e)); }
  try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* left in the temp folder */ }
  const bad = checks.filter((c) => !c[1]).length;
  console.log(`mailbox self-test: ${checks.length - bad}/${checks.length} ok`);
  return bad ? 2 : 0;
}

const real = (p) => { try { return fs.realpathSync.native(p).toLowerCase(); } catch { return ''; } };   // also through a junction or a symlink
if (process.argv[1] && real(process.argv[1]) === real(fileURLToPath(import.meta.url))) {
  const argv = process.argv.slice(2), cmd = argv[0];
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 && argv[i + 1] !== undefined && !argv[i + 1].startsWith('--') ? argv[i + 1] : d; };
  const o = { project: opt('--project', ''), app: opt('--app', 'Agent'), title: opt('--title', ''), id: opt('--id', ''), hours: Math.max(0.001, +opt('--hours', 12) || 12), poll: Math.max(0.2, +opt('--poll', 1) || 1), json: argv.includes('--json'),
    open: argv.includes('--open'), noBrowser: argv.includes('--no-browser'), appGiven: argv.includes('--app') };
  if (o.id && !/^[\w.-]{1,64}$/.test(o.id)) { console.error('--id: letters, digits, . - _ only'); process.exit(1); }
  const usage = () => { console.log('usage: node mailbox.mjs wait --project <project folder> [--app "<your app>"] [--title "<this conversation>"] [--open] [--hours 12]\n       node mailbox.mjs check|open|status --project <project folder> [--app "<your app>"] [--json]\n       node mailbox.mjs self-test'); return 1; };
  let code;
  if (cmd === 'self-test') code = selfTest();
  else if (!['wait', 'check', 'open', 'status'].includes(cmd) || !o.project) code = usage();
  else if (!fs.existsSync(o.project)) { console.error('no such project folder: ' + o.project); code = 1; }
  else code = cmd === 'wait' ? await cmdWait(o) : cmd === 'open' ? await cmdOpen(o) : cmd === 'check' ? cmdCheck(o) : cmdStatus(o);
  process.exit(code);
}
