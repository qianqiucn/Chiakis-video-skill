// Fast frame-by-frame render: N persistent headless Chrome pages (scripts/_cdp.mjs) pull frames from a shared
// queue; finished frames are re-ordered in memory and piped straight into ONE ffmpeg that writes the 1080p MP4 and
// the 720p MP4 in the same pass (GPU NVENC when the ffmpeg build has it, else libx264). No frame files on disk unless
// --disk / --keep / --patch-frames is set.
//
// Resilience & Observability (v1.7.1):
//   - Per-worker stage heartbeat (frame, stage: boot/seek+raf/capture/wait-reorder/encode, fps) every 24 frames or 10 s.
//   - Per-frame CDP timeout (--frame-timeout, default 30 s) with automatic Chrome respawn & GPU->CPU software fallback.
//   - No-progress stall watchdog (--stall-timeout, default 60 s): logs exact stuck worker/frame/stage, kills Chrome &
//     ffmpeg cleanly, leaves incomplete output as *.part.mp4 (never corrupts existing deliverables), and exits 1 so
//     scripts/run_queue.py releases its web slot immediately.
//   - Atomic output rename: ffmpeg writes to <out>.part.mp4 and renames to <out> ONLY after ffmpeg exits 0.
//   - Partial revision support: --patch-frames "120-180,500-540" (implies --disk --keep) deletes only those cached
//     frames, re-renders them, and re-encodes; --encode-only re-encodes existing cached frames without launching Chrome.
//
// Page errors: exit 0 = clean, 2 = written but the page threw (NOT deliverable), 1 = failed / stalled.
// Render scale (&rs=): 审片的缩小图（720p、半尺寸）和成片必须来自同一次 1080p 绘制，因此 scale <= 1 时不改 RS
//   （页面保持 RS = 1，仅缩小截图）；scale > 1（如 --2k）自动在页面 query 后附 &rs=<7位小数>（用户 --query 已有 rs= 则不重复加）。
// Output naming: strips trailing _720p / _2k (case-insensitive) before .mp4 -> writes <stem>.mp4 (1080p) and
//   <stem>_720p.mp4 (or <stem>_2k.mp4 with --2k); passing out/v2_720p.mp4 writes out/v2_720p.mp4, never v2_720p_720p.mp4.
// Usage:
//   node render_fast.mjs <index.html> <start s> <end s> <out.mp4> [--audio a.wav] [--audio-start 0]
//        [--workers 2] [--fps 24] [--scale 1 | --2k [--max-mb 480]] [--grain] [--cpu] [--disk] [--png] [--keep]
//        [--patch-frames "120-180"] [--encode-only] [--frame-timeout 30] [--stall-timeout 60] [--retries 2]
//        [--progress-every 24] [--no-cpu-fallback] [--query "&x=1"] [--errors-json f] [--self-test]
//   node render_fast.mjs <index.html> --shot <id> <out.mp4> [--shots shots.js] [same options...]
//        (--shot <id> renders inclusive frames [from, to] = to - from + 1 frames from shots.js; uses shots.js fps unless --fps is given)
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawn, spawnSync } from 'node:child_process';
import { openPage, parseFrames, withRsQuery, parseShotsText, resolveShotFromPage, findFfmpeg, encoderWorks, sleep, errorReport, reportLines, failKey, workerCount } from './_cdp.mjs';

export function resolveRenderPaths(outPath, { k2 = false } = {}) {
  const rawAbs = path.resolve(outPath);
  const stemAbs = rawAbs.replace(/\.mp4$/i, '').replace(/(?:_(?:720p|2k))+$/i, '');
  const outAbs = stemAbs + '.mp4';
  const smallAbs = stemAbs + (k2 ? '_2k.mp4' : '_720p.mp4');
  const outTmp = stemAbs + '.part.mp4';
  const smallTmp = smallAbs.replace(/\.mp4$/i, '') + '.part.mp4';
  return { stemAbs, outAbs, smallAbs, outTmp, smallTmp };
}

const FLAG_TAKES_VAL = new Set([
  '--audio', '--audio-start', '--workers', '--fps', '--scale', '--max-mb',
  '--patch-frames', '--frame-timeout', '--stall-timeout', '--retries',
  '--progress-every', '--query', '--errors-json', '--shot', '--shots',
]);

export function parseRenderCli(argv) {
  const has = (k) => argv.includes(k);
  const opt = (k, d) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : d; };
  const pos = [];
  for (let i = 0; i < argv.length; i++) {
    const tok = argv[i];
    if (FLAG_TAKES_VAL.has(tok)) {
      if (i + 1 >= argv.length) throw new Error(`missing value for ${tok}`);
      i++;
      continue;
    }
    if (tok.startsWith('--') || tok === '-h') continue;
    pos.push(tok);
  }
  const shotId = has('--shot') ? opt('--shot', '') : null;
  const shotsFile = opt('--shots', '');
  let page, startS, endS, out;
  if (shotId !== null) {
    if (pos.length !== 2) {
      return { page: pos[0], startS: undefined, endS: undefined, out: undefined, shotId, shotsFile, conflict: pos.length > 2 };
    }
    [page, out] = pos;
  } else {
    [page, startS, endS, out] = pos;
  }
  return { page, startS, endS, out, shotId, shotsFile, conflict: false };
}

export function resolveFrameRange({ startS, endS, fps, fpsExplicit = false, shotInfo = null }) {
  if (shotInfo) {
    const effFps = fpsExplicit ? fps : shotInfo.fps;
    const F0 = shotInfo.from;
    const F1 = shotInfo.to;
    return { fps: effFps, F0, F1, N: F1 - F0 + 1 };
  }
  const F0 = Math.round(+startS * fps);
  const F1 = Math.round(+endS * fps) - 1;
  return { fps, F0, F1, N: F1 - F0 + 1 };
}

function runSelfTest() {
  const d = path.resolve('out');
  const cases = [
    ['out/v2.mp4', false, path.join(d, 'v2.mp4'), path.join(d, 'v2_720p.mp4')],
    ['out/v2_720p.mp4', false, path.join(d, 'v2.mp4'), path.join(d, 'v2_720p.mp4')],
    ['out/V2_720P.MP4', false, path.join(d, 'V2.mp4'), path.join(d, 'V2_720p.mp4')],
    ['out/v2.mp4', true, path.join(d, 'v2.mp4'), path.join(d, 'v2_2k.mp4')],
    ['out/v2_2k.mp4', true, path.join(d, 'v2.mp4'), path.join(d, 'v2_2k.mp4')],
    ['out/v2_2K.MP4', true, path.join(d, 'v2.mp4'), path.join(d, 'v2_2k.mp4')],
    ['out/v2_720p.mp4', true, path.join(d, 'v2.mp4'), path.join(d, 'v2_2k.mp4')],
    ['out/dir_720p/clip.mp4', false, path.join(d, 'dir_720p', 'clip.mp4'), path.join(d, 'dir_720p', 'clip_720p.mp4')],
  ];
  for (const [inp, k2Flag, expOut, expSmall] of cases) {
    const r = resolveRenderPaths(inp, { k2: k2Flag });
    assert.equal(r.outAbs, expOut, `${inp} (k2=${k2Flag}) outAbs`);
    assert.equal(r.smallAbs, expSmall, `${inp} (k2=${k2Flag}) smallAbs`);
    assert.notEqual(r.outTmp, r.smallTmp, `${inp} (k2=${k2Flag}) temp paths must not collide`);
    console.log(`  [PASS] ${inp} (k2=${k2Flag}) -> 1080p=${path.basename(r.outAbs)}, sub=${path.basename(r.smallAbs)}`);
  }
  const rsCases = [
    ['', 4 / 3, '&rs=1.3333333', '2K empty query appends 7-decimal rs'],
    ['', 1, '', 'scale=1 keeps query unchanged'],
    ['', 0.6667, '', 'scale<1 (720p) keeps query unchanged'],
    ['&beats=1', 0.5, '&beats=1', 'scale<1 with query keeps query unchanged'],
    ['&beats=1', 1, '&beats=1', 'scale=1 with query keeps query unchanged'],
    ['&beats=1', 4 / 3, '&beats=1&rs=1.3333333', 'scale>1 appends &rs after existing query'],
    ['&rs=2', 4 / 3, '&rs=2', 'existing lowercase &rs= not duplicated'],
    ['&RS=1.5&beats=1', 4 / 3, '&RS=1.5&beats=1&rs=1.3333333', 'case-sensitive: uppercase RS= is not rs=, appends &rs='],
    ['&Rs=1.5', 4 / 3, '&Rs=1.5&rs=1.3333333', 'case-sensitive: mixed-case Rs= is not rs=, appends &rs='],
    ['rs=2', 4 / 3, 'rs=2', 'leading rs= not duplicated'],
    ['?rs=2', 4 / 3, '?rs=2', '?rs= not duplicated'],
    ['&bars=1', 4 / 3, '&bars=1&rs=1.3333333', 'param ending in rs= (bars=) not misread as rs='],
    [undefined, 2, '&rs=2.0000000', 'undefined query at scale=2'],
    ['&beats=1', NaN, '&beats=1', 'NaN scale leaves query unchanged'],
  ];
  for (const [q, sc, exp, desc] of rsCases) {
    const got = withRsQuery(q, sc);
    assert.equal(got, exp, `withRsQuery(${JSON.stringify(q)}, ${sc}): ${desc}`);
    console.log(`  [PASS] withRsQuery(${JSON.stringify(q)}, ${sc}) -> ${JSON.stringify(got)}`);
  }

  // parseShotsText + resolveShotFromPage + parseRenderCli + resolveFrameRange (Task J)
  const sampleShotsJs = '// header comment mentioning window.T3_SHOTS = fake\nwindow.T3_SHOTS = {\n' +
    '  "version": 1, "fps": 24,\n' +
    '  "shots": [\n' +
    '    { "id": "S01", "from": 0, "to": 11, "customKey": "keep" },\n' +
    '    { "id": "S02", "from": 12, "to": 23 }\n' +
    '  ],\n' +
    '  "cues": { "drop": 12 }\n' +
    '};\n';
  const parsedShots = parseShotsText(sampleShotsJs);
  assert.equal(parsedShots.version, 1);
  assert.equal(parsedShots.fps, 24);
  assert.equal(parsedShots.shots.length, 2);
  assert.equal(parsedShots.shots[0].customKey, 'keep');
  assert.throws(() => parseShotsText('const x = {};'), /T3_SHOTS/);
  assert.throws(() => parseShotsText('window.T3_SHOTS = { bad json };'), /JSON/);

  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcrv-shots-test-'));
  try {
    const subDir = path.join(tmpDir, 'sub');
    fs.mkdirSync(subDir, { recursive: true });
    const siblingPage = path.join(tmpDir, 'index.html');
    const siblingShots = path.join(tmpDir, 'shots.js');
    const linkedPage = path.join(tmpDir, 'linked.html');
    const subShots = path.join(subDir, 'shots.js');
    fs.writeFileSync(siblingPage, '<!doctype html><html><body></body></html>', 'utf8');
    fs.writeFileSync(siblingShots, sampleShotsJs, 'utf8');
    fs.writeFileSync(linkedPage, '<!doctype html><script src="sub/shots.js?v=1"></script>', 'utf8');
    fs.writeFileSync(subShots, 'window.T3_SHOTS = { "version": 1, "fps": 30, "shots": [{ "id": "B22", "from": 728, "to": 760 }] };', 'utf8');

    // Lookup order: (3) sibling shots.js when HTML has no <script src="...shots.js">
    const rSib = resolveShotFromPage(siblingPage, 'S02');
    assert.equal(rSib.from, 12);
    assert.equal(rSib.to, 23);
    assert.equal(rSib.fps, 24);
    assert.equal(rSib.shotsPath, siblingShots);

    // Lookup order: (2) <script src="sub/shots.js?v=1">
    const rLink = resolveShotFromPage(linkedPage, 'B22');
    assert.equal(rLink.from, 728);
    assert.equal(rLink.to, 760);
    assert.equal(rLink.fps, 30);
    assert.equal(rLink.shotsPath, subShots);

    // Lookup order: (1) explicit --shots overrides script tag
    const rExp = resolveShotFromPage(linkedPage, 'S01', siblingShots);
    assert.equal(rExp.from, 0);
    assert.equal(rExp.to, 11);
    assert.equal(rExp.shotsPath, siblingShots);

    // Unknown shot & missing file throw
    assert.throws(() => resolveShotFromPage(siblingPage, 'NO_SUCH'), /NO_SUCH/);
    assert.throws(() => resolveShotFromPage(siblingPage, 'S01', path.join(tmpDir, 'missing.js')), /shots\.js/);

    // CLI shapes + inclusive frame count
    const c1 = parseRenderCli(['web/index.html', '--shot', 'S02', 'out/s02.mp4', '--workers', '1']);
    assert.equal(c1.page, 'web/index.html');
    assert.equal(c1.out, 'out/s02.mp4');
    assert.equal(c1.shotId, 'S02');
    assert.equal(c1.conflict, false);
    const c2 = parseRenderCli(['web/index.html', 'out/s02.mp4', '--shot', 'S02']);
    assert.equal(c2.page, 'web/index.html');
    assert.equal(c2.out, 'out/s02.mp4');
    assert.equal(c2.shotId, 'S02');
    const cLegacy = parseRenderCli(['web/index.html', '0', '2.5', 'out/clip.mp4', '--2k']);
    assert.equal(cLegacy.shotId, null);
    assert.equal(cLegacy.startS, '0');
    assert.equal(cLegacy.endS, '2.5');
    assert.equal(cLegacy.out, 'out/clip.mp4');
    const cConf = parseRenderCli(['web/index.html', '0', '2', 'out/clip.mp4', '--shot', 'S02']);
    assert.equal(cConf.conflict, true);

    assert.deepEqual(resolveFrameRange({ fps: 24, fpsExplicit: false, shotInfo: rSib }), { fps: 24, F0: 12, F1: 23, N: 12 });
    assert.deepEqual(resolveFrameRange({ fps: 24, fpsExplicit: false, shotInfo: rLink }), { fps: 30, F0: 728, F1: 760, N: 33 });
    assert.deepEqual(resolveFrameRange({ fps: 60, fpsExplicit: true, shotInfo: rLink }), { fps: 60, F0: 728, F1: 760, N: 33 });
    assert.deepEqual(resolveFrameRange({ startS: '0', endS: '0.5', fps: 24, fpsExplicit: false, shotInfo: null }), { fps: 24, F0: 0, F1: 11, N: 12 });
    console.log('  [PASS] parseShotsText + resolveShotFromPage (explicit/script/sibling) + --shot CLI & frame range');
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
  console.log('SELF-TEST PASSED (render_fast.mjs resolveRenderPaths + withRsQuery + --shot)');
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
const a = process.argv.slice(2);
const opt = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
const has = (k) => a.includes(k);
if (has('--self-test')) {
  runSelfTest();
  process.exit(0);
}
const USAGE =
  'usage: node render_fast.mjs <index.html> <start> <end> <out.mp4> [--audio f] [--audio-start s]\n' +
  '   or: node render_fast.mjs <index.html> --shot <id> <out.mp4> [--shots shots.js] [--audio f] [--audio-start s]\n' +
  '       [--workers 2] [--fps 24] [--scale 1 | --2k [--max-mb 480]] [--grain] [--cpu]\n' +
  '       [--disk] [--png] [--keep] [--patch-frames "120-180,500-540"] [--encode-only]\n' +
  '       [--frame-timeout 30] [--stall-timeout 60] [--retries 2] [--progress-every 24]\n' +
  '       [--no-cpu-fallback] [--query q] [--errors-json f] [--self-test]\n' +
  '       output naming: strips trailing _720p/_2k before .mp4 -> <stem>.mp4 (1080p) + <stem>_720p.mp4 (--2k -> <stem>_2k.mp4)';
if (has('-h') || has('--help')) {
  console.log(USAGE);
  process.exit(0);
}
let cli;
try {
  cli = parseRenderCli(a);
} catch (err) {
  console.error(`render_fast: ${err.message}`);
  console.log(USAGE);
  process.exit(1);
}
if (cli.conflict) {
  console.error('render_fast: cannot pass both <start> <end> and --shot <id>');
  console.log(USAGE);
  process.exit(1);
}
const { page, startS, endS, out, shotId, shotsFile } = cli;
if (!page || !out) {
  console.log(USAGE);
  process.exit(1);
}

let shotInfo = null;
if (shotId !== null) {
  try {
    shotInfo = resolveShotFromPage(page, shotId, shotsFile);
  } catch (err) {
    console.error(`render_fast: ${err.message}`);
    process.exit(1);
  }
}

const k2 = has('--2k');
const grain = has('--grain');
const fpsExplicit = has('--fps');
const rawFps = +opt('--fps', 24);
const W = workerCount(opt('--workers', 2));
const scale = k2 ? 4 / 3 : +opt('--scale', 1);
const query = opt('--query', '');
const pageQuery = withRsQuery(query, scale);
const patchSpec = opt('--patch-frames', '');
const encodeOnly = has('--encode-only');
const disk = has('--disk') || has('--keep') || has('--png') || !!patchSpec || encodeOnly;
const keepFrames = has('--keep') || !!patchSpec || encodeOnly;
const fmt = has('--png') ? 'png' : 'jpeg';
const ext = fmt === 'png' ? 'png' : 'jpg';
const frameTimeoutMs = Math.max(5, +opt('--frame-timeout', 30)) * 1000;
const stallTimeoutMs = Math.max(10, +opt('--stall-timeout', 60)) * 1000;
const maxRetries = Math.max(0, Math.floor(+opt('--retries', 2)));
const progressEvery = Math.max(1, Math.floor(+opt('--progress-every', 24)));
const allowCpuFallback = !has('--no-cpu-fallback');
const forceChromeCpu = process.env.CHIAKI_CPU === '1' || process.env.QCRV_CPU === '1';

const { fps, F0, F1, N } = resolveFrameRange({ startS, endS, fps: rawFps, fpsExplicit, shotInfo });
if (!Number.isFinite(fps) || fps <= 0 || !Number.isFinite(N) || N <= 0) {
  console.error(`render_fast: invalid frame range ${shotInfo ? `shot=${shotId} (${F0}..${F1})` : `start=${startS} end=${endS}`} fps=${fps} (N=${N})`);
  process.exit(1);
}

const ff = findFfmpeg();
if (spawnSync(ff, ['-version'], { encoding: 'utf8' }).error) {
  console.error('render_fast: ffmpeg was not found, so no video can be written. Install the skill\'s Python packages '
    + '(python -X utf8 scripts/setup_env.py --profile 2d --venv <folder> --no-stems, or pip install imageio-ffmpeg), '
    + 'or put ffmpeg on PATH, or set CHIAKI_FFMPEG. `python -X utf8 scripts/doctor.py` lists what is missing.');
  process.exit(1);
}
// NVENC only where a one-frame test encode on it succeeds (the encoder list names it on machines without the card)
const nvenc = !has('--cpu') && encoderWorks(ff, ['-c:v', 'h264_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-pix_fmt', 'yuv420p']);
const { outAbs, smallAbs, outTmp, smallTmp } = resolveRenderPaths(out, { k2 });
fs.mkdirSync(path.dirname(outAbs), { recursive: true });
const audio = opt('--audio', '');
const dur = (N / fps).toFixed(4);
const aIn = audio ? ['-ss', opt('--audio-start', '0'), '-t', dur, '-i', audio] : [];
const vEnc = (q, big) => nvenc
  ? ['-c:v', 'h264_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-cq', String(q), '-b:v', '0', '-maxrate', big ? (grain ? '50M' : '40M') : (grain ? '18M' : '12M'), '-bufsize', big ? (grain ? '100M' : '80M') : (grain ? '36M' : '24M'), '-pix_fmt', 'yuv420p']
  : ['-c:v', 'libx264', '-preset', 'medium', '-crf', String(grain ? q : q + 1), '-pix_fmt', 'yuv420p'];
const aEnc = (br) => (audio ? ['-map', '1:a', '-c:a', 'aac', '-b:a', br, '-shortest'] : []);
// HD colour: JPEG screenshots decode as BT.601 full-range -> accurately map to BT.709 TV range.
const tag = ['-color_range', 'tv', '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709'];
const cm = 'in_color_matrix=bt601:out_color_matrix=bt709:flags=bicubic+accurate_rnd+full_chroma_int';
const sp = 'setparams=range=tv:color_primaries=bt709:color_trc=bt709:colorspace=bt709';

// Encode to temporary *.part.mp4 paths first; rename atomically only when ffmpeg succeeds.
const outputs = [];
function encodeArgs(vin) {
  outputs.length = 0;
  if (k2) {
    outputs.push([smallTmp, smallAbs]);
    const mbps = Math.min(grain ? 22 : 15, (+opt('--max-mb', 480) * 8) / +dur - 0.25);
    const rate = [`${mbps.toFixed(2)}M`, `${(2 * mbps).toFixed(2)}M`];
    const enc = nvenc
      ? ['-c:v', 'h264_nvenc', '-preset', 'p6', '-tune', 'hq', '-rc', 'vbr', '-cq', grain ? '16' : '19', '-b:v', rate[0], '-maxrate', rate[0], '-bufsize', rate[1], '-pix_fmt', 'yuv420p']
      : ['-c:v', 'libx264', '-preset', 'medium', '-crf', grain ? '16' : '18', '-maxrate', rate[0], '-bufsize', rate[1], '-pix_fmt', 'yuv420p'];
    return [...vin, ...aIn, '-map', '0:v', ...aEnc('192k'), '-vf', `scale=2560:-2:in_range=pc:out_range=tv:${cm},format=yuv420p,${sp}`, ...enc, ...tag, '-movflags', '+faststart', smallTmp];
  }
  if (scale !== 1) {
    outputs.push([smallTmp, smallAbs]);
    return [...vin, ...aIn, '-map', '0:v', ...aEnc('192k'), '-vf', `scale=1280:-2:in_range=pc:out_range=tv:${cm},format=yuv420p,${sp}`, ...vEnc(grain ? 18 : 24, false), ...tag, '-movflags', '+faststart', smallTmp];
  }
  outputs.push([outTmp, outAbs], [smallTmp, smallAbs]);
  return [...vin, ...aIn, '-filter_complex', `[0:v]scale=in_range=pc:out_range=tv:${cm},format=yuv420p,${sp},split=2[big][s];[s]scale=1280:-2:flags=lanczos[sm]`,
    '-map', '[big]', ...aEnc('192k'), ...vEnc(grain ? 17 : 21, true), ...tag, '-movflags', '+faststart', outTmp,
    '-map', '[sm]', ...aEnc('192k'), ...vEnc(grain ? 20 : 27, false), ...tag, '-movflags', '+faststart', smallTmp];
}

console.log(
  `frames ${F0}..${F1} (${N}), workers ${W}, ${disk ? 'disk ' + fmt : 'pipe'}, ${nvenc ? 'NVENC' : 'libx264'}` +
  `${forceChromeCpu ? ', chrome=CPU' : ', chrome=GPU'}` +
  `${scale !== 1 ? ', scale ' + scale : ''}${grain ? ', grain' : ''}` +
  ` (frameTimeout=${frameTimeoutMs / 1000}s, stallTimeout=${stallTimeoutMs / 1000}s)`
);

const t0 = Date.now();
const pages = [];          // every Chrome page opened (for complete error reporting even across respawns)
const livePages = new Set();
const told = new Set();
const onRenderError = (r, line) => { const k = failKey(r); if (!told.has(k)) { told.add(k); console.log('RENDER ERROR ' + line); } };

let next = 0, done = 0, wrote = 0;
let lastProgressAt = Date.now();
let aborted = false, abortReason = '';
let globalPhase = 'init';
let encProc = null;
const workerStates = [];

const elapsedS = () => ((Date.now() - t0) / 1000).toFixed(1);
const fmtWorkers = () => workerStates.map((w) => {
  const st = w.pg ? `${w.stage}:${w.pg.getStage()}` : w.stage;
  const age = ((Date.now() - w.since) / 1000).toFixed(1);
  return `w${w.id}[${w.cpu ? 'cpu' : 'gpu'} f${w.frame ?? '-'} ${st} ${age}s last=f${w.lastDone ?? '-'}]`;
}).join(' ');

function logProgress(tagStr = 'progress') {
  const sec = Math.max(0.05, (Date.now() - t0) / 1000);
  const pct = ((done / Math.max(1, N)) * 100).toFixed(1);
  console.log(`[render_fast +${elapsedS()}s ${tagStr}] ${done}/${N} (${pct}%)${!disk ? ` wrote=${wrote}` : ''} ${(done / sec).toFixed(1)} fps | phase=${globalPhase} | ${fmtWorkers()}`);
}

const markProgress = (w, frame) => {
  done++;
  lastProgressAt = Date.now();
  if (w) { w.lastDone = frame; w.lastDoneAt = lastProgressAt; }
  if (done % progressEvery === 0 || done === N) logProgress();
};

async function openWorkerPage(w, useCpu) {
  w.stage = 'boot'; w.since = Date.now(); w.cpu = useCpu;
  const pg = await openPage(page, { query: pageQuery, onRenderError, callTimeout: frameTimeoutMs, cpu: useCpu });
  pages.push(pg);
  livePages.add(pg);
  w.pg = pg;
  w.framesOnPage = 0;
  w.glLost = 0;
  w.lastGlCheckAt = Date.now();
  return pg;
}

async function closeWorkerPage(w) {
  const pg = w.pg;
  w.pg = null;
  if (!pg) return;
  livePages.delete(pg);
  try { await pg.close(); } catch {}
}

async function captureWithRetry(w, frame, shotOpts) {
  let attempt = 0;
  let lastErr = null;
  while (attempt <= maxRetries && !aborted) {
    try {
      if (!w.pg || w.pg.isDead()) await openWorkerPage(w, w.cpu);
      w.frame = frame; w.stage = 'shot'; w.since = Date.now();
      const buf = await w.pg.shot((frame + 0.5) / fps, { ...shotOpts, timeoutMs: frameTimeoutMs });
      w.framesOnPage = (w.framesOnPage || 0) + 1;
      return { buf, retried: attempt > 0 };
    } catch (err) {
      lastErr = err;
      const stuckStage = w.pg ? w.pg.getStage() : w.stage;
      console.error(`[render_fast +${elapsedS()}s] w${w.id} f${frame} failed on attempt ${attempt + 1}/${maxRetries + 1} (stage=${stuckStage}, cpu=${w.cpu}): ${err.message || err}`);
      if (w.unverified && w.unverified.length) {
        const drop = w.unverified.map((x) => x.frame);
        w.unverified.length = 0;
        w.retryQueue.unshift(...drop);
      }
      await closeWorkerPage(w);
      attempt++;
      if (attempt <= maxRetries && !aborted) {
        if (!w.cpu && allowCpuFallback) {
          w.cpu = true;
          w.glFellBackToCpu = true;
          console.error(`[render_fast +${elapsedS()}s] w${w.id} respawning with software fallback (--disable-gpu) for f${frame}`);
        } else {
          console.error(`[render_fast +${elapsedS()}s] w${w.id} respawning Chrome for f${frame}`);
        }
        await sleep(300);
      }
    }
  }
  throw new Error(`w${w.id} failed at f${frame} after ${maxRetries + 1} attempt(s): ${lastErr?.message || lastErr}`);
}

const GL_CHECK_EVERY = Math.min(24, progressEvery);
function shouldCheckGl(w, retried) {
  return retried
    || w.framesOnPage === 1
    || w.unverified.length >= GL_CHECK_EVERY
    || (w.framesOnPage % 24 === 0)
    || (Date.now() - (w.lastGlCheckAt || 0) >= 5000);
}

async function verifyAndCommitGl(w, triggerFrame, commitFrame) {
  if (!w.unverified.length) return true;
  w.stage = 'gl-check'; w.since = Date.now();
  const gl = w.pg ? await w.pg.glState(frameTimeoutMs) : null;
  w.lastGlCheckAt = Date.now();
  const lostNow = gl ? (gl.lost || 0) : 0;
  if (lostNow > (w.glLost || 0)) {
    const discarded = w.unverified.map((x) => x.frame);
    w.unverified.length = 0;
    const sz = gl && gl.last && (gl.last.width || gl.last.height) ? `${gl.last.width}x${gl.last.height}` : `${Math.round(1920 * scale)}x${Math.round(1080 * scale)}`;
    const span = discarded.length > 1 ? `f${discarded[0]}..f${discarded[discarded.length - 1]} (${discarded.length} frames)` : `f${discarded[0] ?? triggerFrame}`;
    console.error(`[render_fast +${elapsedS()}s] WebGL context lost on w${w.id} at f${triggerFrame} (canvas ${sz}); discarding ${span} since last clean check`);
    await closeWorkerPage(w);
    if (w.glFellBackToCpu || w.cpu) {
      throw new Error(`WebGL context loss repeated on w${w.id} at f${triggerFrame} (canvas ${sz}) after CPU fallback (--disable-gpu)`);
    }
    w.glGpuRetries = (w.glGpuRetries || 0) + 1;
    if (w.glGpuRetries === 1) {
      console.error(`[render_fast +${elapsedS()}s] w${w.id} respawning Chrome (GPU) to re-render ${span}`);
    } else if (allowCpuFallback) {
      w.cpu = true;
      w.glFellBackToCpu = true;
      console.error(`[render_fast +${elapsedS()}s] w${w.id} respawning Chrome with software fallback (--disable-gpu) to re-render ${span}`);
    } else {
      throw new Error(`WebGL context loss repeated on w${w.id} at f${triggerFrame} (canvas ${sz}) after GPU respawn (--no-cpu-fallback)`);
    }
    await sleep(300);
    await openWorkerPage(w, w.cpu);
    w.retryQueue.unshift(...discarded);
    return false;
  }
  w.glLost = lostNow;
  for (const item of w.unverified) commitFrame(item.frame, item.buf);
  w.unverified.length = 0;
  if (w.retryQueue.length === 0) w.glGpuRetries = 0;
  return true;
}

async function cleanupAll(reason) {
  if (aborted) return;
  aborted = true;
  abortReason = reason;
  console.error(`[render_fast +${elapsedS()}s ABORT] ${reason}`);
  console.error(`[render_fast +${elapsedS()}s STATE] done=${done}/${N} wrote=${wrote} phase=${globalPhase} | ${fmtWorkers()}`);
  const partials = outputs.map(([tmp]) => tmp).filter((p) => fs.existsSync(p));
  if (partials.length) console.error(`[render_fast +${elapsedS()}s PARTIAL] incomplete temp output(s) preserved (deliverable untouched): ${partials.join(', ')}`);
  if (encProc && encProc.exitCode === null) {
    try { encProc.stdin.destroy(); } catch {}
    try { encProc.kill(); } catch {}
  }
  await Promise.all([...livePages].map((pg) => pg.close().catch(() => {})));
  livePages.clear();
}

const heartbeat = setInterval(() => {
  if (aborted) return;
  const idleMs = Date.now() - lastProgressAt;
  logProgress(idleMs >= 15000 ? `heartbeat idle=${(idleMs / 1000).toFixed(0)}s` : 'heartbeat');
  if (globalPhase === 'render' && idleMs >= stallTimeoutMs) {
    cleanupAll(`no new frame completed for ${(idleMs / 1000).toFixed(1)}s (stall-timeout=${stallTimeoutMs / 1000}s)`).finally(() => process.exit(1));
  }
}, 5000);
heartbeat.unref();

const onSignal = (sig) => { cleanupAll(`received ${sig}`).finally(() => process.exit(1)); };
process.once('SIGINT', onSignal);
process.once('SIGTERM', onSignal);

try {
  if (!disk) {
    // ---- pipe mode -----------------------------------------------------------------------------------------
    globalPhase = 'render';
    const enc = spawn(ff, ['-hide_banner', '-loglevel', 'error', '-y', ...encodeArgs(['-f', 'image2pipe', '-framerate', String(fps), '-c:v', 'mjpeg', '-i', '-'])], { stdio: ['pipe', 'inherit', 'inherit'] });
    encProc = enc;
    let encErr = null;
    enc.on('error', (e) => { encErr = e; aborted = true; });
    enc.stdin.on('error', (e) => { if (!aborted) { encErr = e; aborted = true; } });
    const encDone = new Promise((res) => enc.on('close', (code) => {
      if (code && !aborted && wrote < N) { encErr = new Error(`ffmpeg exited early (${code}) at wrote=${wrote}/${N}`); aborted = true; }
      res(code);
    }));

    const ready = new Map();
    let writing = false;
    async function flush() {
      if (writing || aborted) return;
      writing = true;
      try {
        while (!aborted && ready.has(F0 + wrote)) {
          const b = ready.get(F0 + wrote);
          ready.delete(F0 + wrote);
          wrote++;
          if (!enc.stdin.write(b)) {
            await new Promise((r) => {
              const doneDrain = () => { enc.off('close', doneDrain); enc.stdin.off('error', doneDrain); r(); };
              enc.stdin.once('drain', doneDrain);
              enc.once('close', doneDrain);
              enc.stdin.once('error', doneDrain);
            });
          }
        }
      } finally {
        writing = false;
      }
    }

    const nWorkers = Math.min(W, N);
    for (let id = 0; id < nWorkers; id++) workerStates.push({ id, frame: null, stage: 'init', since: Date.now(), lastDone: null, lastDoneAt: t0, cpu: forceChromeCpu, pg: null, unverified: [], retryQueue: [], glGpuRetries: 0, glFellBackToCpu: forceChromeCpu });

    const commitPipe = (f, b) => {
      ready.set(f, b);
      markProgress(null, f);
    };

    async function worker(w) {
      await openWorkerPage(w, forceChromeCpu);
      while (!aborted) {
        let frame;
        const fromRetry = w.retryQueue.length > 0;
        if (fromRetry) {
          frame = w.retryQueue.shift();
        } else if (next < N) {
          frame = F0 + (next++);
        } else if (w.unverified.length > 0) {
          const ok = await verifyAndCommitGl(w, w.unverified[w.unverified.length - 1].frame, (f, b) => { ready.set(f, b); markProgress(w, f); });
          if (ok) { w.stage = 'flush'; w.since = Date.now(); flush(); }
          continue;
        } else {
          break;
        }
        if (!aborted && frame - F0 - wrote > 240 && w.unverified.length > 0) {
          const ok = await verifyAndCommitGl(w, w.unverified[w.unverified.length - 1].frame, (f, b) => { ready.set(f, b); markProgress(w, f); });
          if (ok) { w.stage = 'flush'; w.since = Date.now(); flush(); }
          if (!ok) { w.retryQueue.push(frame); continue; }
        }
        while (!aborted && frame - F0 - wrote > 240) {
          w.frame = frame; w.stage = 'wait-reorder'; w.since = Date.now();
          await sleep(20);
        }
        if (aborted) break;
        const { buf, retried } = await captureWithRetry(w, frame, { format: 'jpeg', quality: 95, scale });
        if (aborted) break;
        w.unverified.push({ frame, buf });
        if (shouldCheckGl(w, retried) || (fromRetry && w.retryQueue.length === 0)) {
          const ok = await verifyAndCommitGl(w, frame, (f, b) => { ready.set(f, b); markProgress(w, f); });
          if (ok) { w.stage = 'flush'; w.since = Date.now(); flush(); }
        }
      }
      w.stage = 'closing'; w.since = Date.now();
      await closeWorkerPage(w);
      w.stage = 'done';
    }

    await Promise.all(workerStates.map(worker));
    if (encErr) throw encErr;
    if (aborted) throw new Error(abortReason || 'aborted');
    globalPhase = 'encode-drain';
    lastProgressAt = Date.now();
    while (!aborted && wrote < N) { await flush(); await sleep(10); }
    enc.stdin.end();
    const code = await encDone;
    if (code) throw new Error('ffmpeg failed (' + code + ')');
  } else {
    // ---- disk mode (resumable & --patch-frames / --encode-only) --------------------------------------------
    const dir = path.join(path.dirname(outAbs), '_frames_' + path.basename(outAbs, path.extname(outAbs)));
    fs.mkdirSync(dir, { recursive: true });
    const fileOf = (f) => path.join(dir, `f${String(f).padStart(6, '0')}.${ext}`);

    if (patchSpec) {
      const patchList = parseFrames(patchSpec).filter((f) => f >= F0 && f <= F1);
      for (const f of patchList) fs.rmSync(fileOf(f), { force: true });
      console.log(`[render_fast] --patch-frames cleared ${patchList.length} frame(s) in ${dir}`);
    }

    const todo = [];
    for (let f = F0; f <= F1; f++) if (!fs.existsSync(fileOf(f)) || fs.statSync(fileOf(f)).size === 0) todo.push(f);
    const reused = N - todo.length;
    done = reused;
    if (reused > 0) console.log(`  ${reused}/${N} frames already on disk: reused${todo.length ? ` (${todo.length} to render)` : ' (encoding directly)'}`);

    if (encodeOnly && todo.length > 0) {
      throw new Error(`--encode-only requested, but ${todo.length} frame(s) are missing in ${dir} (first missing: f${todo[0]})`);
    }

    if (todo.length > 0) {
      globalPhase = 'render';
      const nWorkers = Math.min(W, todo.length);
      for (let id = 0; id < nWorkers; id++) workerStates.push({ id, frame: null, stage: 'init', since: Date.now(), lastDone: null, lastDoneAt: t0, cpu: forceChromeCpu, pg: null, unverified: [], retryQueue: [], glGpuRetries: 0, glFellBackToCpu: forceChromeCpu });

      const commitDisk = (w) => (f, b) => {
        const dst = fileOf(f);
        const tmp = dst + '.part';
        fs.writeFileSync(tmp, b);
        fs.renameSync(tmp, dst);
        markProgress(w, f);
      };

      async function worker(w) {
        await openWorkerPage(w, forceChromeCpu);
        while (!aborted) {
          let f;
          const fromRetry = w.retryQueue.length > 0;
          if (fromRetry) {
            f = w.retryQueue.shift();
          } else if (next < todo.length) {
            f = todo[next++];
          } else if (w.unverified.length > 0) {
            await verifyAndCommitGl(w, w.unverified[w.unverified.length - 1].frame, commitDisk(w));
            continue;
          } else {
            break;
          }
          const { buf, retried } = await captureWithRetry(w, f, { format: fmt, scale });
          if (aborted) break;
          w.unverified.push({ frame: f, buf });
          if (shouldCheckGl(w, retried) || (fromRetry && w.retryQueue.length === 0)) {
            await verifyAndCommitGl(w, f, commitDisk(w));
          }
        }
        w.stage = 'closing'; w.since = Date.now();
        await closeWorkerPage(w);
        w.stage = 'done';
      }

      await Promise.all(workerStates.map(worker));
      if (aborted) throw new Error(abortReason || 'aborted');
    }

    globalPhase = 'encode';
    lastProgressAt = Date.now();
    console.log(`[render_fast +${elapsedS()}s] encoding ${N} disk frames -> temporary MP4 ...`);
    const encTimeoutMs = Math.max(120000, N * 500);
    const r = spawnSync(ff, ['-hide_banner', '-loglevel', 'error', '-y', ...encodeArgs(['-framerate', String(fps), '-start_number', String(F0), '-i', path.join(dir, `f%06d.${ext}`)])], { stdio: 'inherit', timeout: encTimeoutMs });
    if (r.error) throw new Error(`ffmpeg encode error: ${r.error.message}`);
    if (r.status) throw new Error(`ffmpeg failed (${r.status})`);
    if (!keepFrames) fs.rmSync(dir, { recursive: true, force: true });
  }

  // Atomic commit: replace deliverables only after clean encode exit 0
  globalPhase = 'commit';
  for (const [tmp, dst] of outputs) {
    if (!fs.existsSync(tmp) || fs.statSync(tmp).size === 0) throw new Error(`missing encoded output ${tmp}`);
    fs.renameSync(tmp, dst);
  }
} catch (err) {
  clearInterval(heartbeat);
  await cleanupAll(err?.message || String(err));
  process.exit(1);
}

clearInterval(heartbeat);
const secs = (Date.now() - t0) / 1000;
for (const [, f] of outputs) if (fs.existsSync(f)) console.log(f, (fs.statSync(f).size / 1048576).toFixed(1) + ' MB');
console.log(`total ${secs.toFixed(1)} s (${(N / Math.max(0.05, secs)).toFixed(1)} frames/s incl. encoding)`);
const rep = errorReport(pages);
reportLines(rep).forEach((l) => console.log(l));
if (opt('--errors-json', '')) fs.writeFileSync(opt('--errors-json'), JSON.stringify(pages.map((p) => ({ renderErrors: p.renderErrors, errors: p.errors, renderLines: [...p.renderLines], ready: p.ready }))));
if (rep.count) { console.log(`render_fast: the page threw (${rep.count} kind(s), above): video written, NOT deliverable; exit 2`); process.exitCode = 2; }
}
