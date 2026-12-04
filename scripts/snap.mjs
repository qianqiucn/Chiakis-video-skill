// Fast review screenshots + contact sheet from ONE persistent Chrome page (scripts/_cdp.mjs).
// Usage:
//   node snap.mjs <index.html> <outDir> "<frames>" [--sheet name] [--cols 6] [--scale 0.5] [--query "&beats=1"] [--fps 24] [--png]
//   node snap.mjs <index.html> <outDir> --shot <id> [--shots shots.js] [--sheet name] [--cols 6] [--scale 0.5] [--query "&beats=1"] [--fps 24] [--png]
//   frames: "0-120:4,286,410-420"  (frame numbers count at --fps (24 unless given; never read from the page): frame f is shot at (f + 0.5) / fps s; label burned into each shot)
//   --shot <id>: resolves inclusive frame range [from, to] from shots.js (via --shots, <script src="...shots.js">, or sibling shots.js); uses shots.js fps unless --fps is explicitly given.
// Writes f<NNNNNN>.jpg per frame (half size by default) and, with --sheet, <outDir>/<name>.jpg tiled.
// Render scale (&rs=): 审片的缩小图（720p、半尺寸）和成片必须来自同一次 1080p 绘制，因此 scale <= 1 时不改 RS
//   （页面保持 RS = 1，仅缩小截图）；scale > 1（如 --scale 1.3333333）自动附 &rs=<7位小数>（用户 --query 已有 rs= 则不重复加）。
// Prints the page's errors: RENDER ERRORS (a segment's render(t) threw: which segment, which frames, the message and
// file:line) and PAGE ERRORS. Exit code 0 = clean, 2 = shots written but the page threw (fix that before judging the
// shots: the layer that threw is half drawn and the layers above it were not drawn), 1 = usage or Chrome failure.
// Use this in the build/review loop for fast deterministic preview frames and contact sheets.
// Run it through scripts/run_queue.py web (production.md Toolkit «Rules»).
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { openPage, parseFrames, withRsQuery, resolveShotFromPage, findFfmpeg, errorReport, reportLines } from './_cdp.mjs';

const USAGE =
  'usage: node snap.mjs <index.html> <outDir> "<frames>" [--sheet name] [--cols 6] [--scale 0.5] [--query "&beats=1"] [--fps 24] [--png]\n' +
  '   or: node snap.mjs <index.html> <outDir> --shot <id> [--shots shots.js] [--sheet name] [--cols 6] [--scale 0.5] [--query "&beats=1"] [--fps 24] [--png]';

const a = process.argv.slice(2);
const has = (k) => a.includes(k);
const opt = (k, d) => { const i = a.indexOf(k); return i >= 0 ? a[i + 1] : d; };
if (has('-h') || has('--help')) { console.log(USAGE); process.exit(0); }

const flagTakesVal = new Set(['--sheet', '--cols', '--scale', '--query', '--fps', '--shot', '--shots']);
const pos = [];
for (let i = 0; i < a.length; i++) {
  if (flagTakesVal.has(a[i])) {
    if (i + 1 >= a.length) { console.error(`snap: missing value for ${a[i]}`); process.exit(1); }
    i++;
    continue;
  }
  if (a[i].startsWith('-')) continue;
  pos.push(a[i]);
}

const [page, outArg, specArg] = pos;
const shotId = has('--shot') ? opt('--shot', '') : null;
const shotsFile = opt('--shots', '');
if (!page || !outArg || (!specArg && shotId === null)) { console.log(USAGE); process.exit(1); }
if (specArg && shotId !== null) {
  console.error('snap: cannot pass both "<frames>" and --shot <id>');
  process.exit(1);
}

let spec = specArg;
let shotInfo = null;
if (shotId !== null) {
  try {
    shotInfo = resolveShotFromPage(page, shotId, shotsFile);
  } catch (err) {
    console.error('snap:', err.message);
    process.exit(1);
  }
  spec = `${shotInfo.from}-${shotInfo.to}`;
}

const outDir = path.resolve(outArg);   // absolute: ffmpeg's concat list resolves entries relative to itself
const fps = has('--fps') ? +opt('--fps', 24) : (shotInfo ? shotInfo.fps : 24);
const scale = +opt('--scale', 0.5), cols = +opt('--cols', 6), sheet = opt('--sheet', '');
const png = has('--png');
let frames;
try {
  frames = parseFrames(spec);
  if (!frames.length) throw new Error('empty frame list');
} catch (err) {
  console.error(`snap.mjs: invalid frame spec "${spec}" (${err.message || err}).`);
  console.error('Hint: argument order is: node snap.mjs <index.html> <outDir> "<frames>" [--sheet name] [--cols 6] [--scale 0.5] [--fps 24]');
  process.exit(1);
}
fs.mkdirSync(outDir, { recursive: true });
const t0 = Date.now();
const pg = await openPage(page, { query: withRsQuery(opt('--query', ''), scale) });
const files = [];
for (const f of frames) {
  const buf = await pg.shot((f + 0.5) / fps, { format: png ? 'png' : 'jpeg', quality: 90, scale, label: 'f' + f });
  const file = path.join(outDir, `f${String(f).padStart(6, '0')}.${png ? 'png' : 'jpg'}`);
  fs.writeFileSync(file, buf); files.push(file);
}
const gl = await pg.glState();
await pg.close();
const rep = errorReport([pg]);
reportLines(rep).forEach((l) => console.log(l));
console.log(`${frames.length} shots in ${((Date.now() - t0) / 1000).toFixed(1)} s -> ${outDir}`);
if (sheet) {
  const list = path.join(outDir, '_sheet_list.txt');
  fs.writeFileSync(list, files.map((f) => `file '${f.replace(/\\/g, '/')}'\nduration 1`).join('\n') + `\nfile '${files[files.length - 1].replace(/\\/g, '/')}'\n`);
  const rows = Math.ceil(files.length / cols);
  const r = spawnSync(findFfmpeg(), ['-hide_banner', '-loglevel', 'error', '-y', '-f', 'concat', '-safe', '0', '-i', list,
    '-vf', `scale=${Math.min(480, Math.round(1920 / cols))}:-2,tile=${cols}x${rows}`, '-frames:v', '1', path.join(outDir, sheet + '.jpg')], { stdio: 'inherit' });
  fs.rmSync(list, { force: true });
  if (!r.status) console.log('sheet ->', path.join(outDir, sheet + '.jpg'));
}
if (rep.count) { console.log(`snap: the page threw (${rep.count} kind(s), above): exit 2`); process.exitCode = 2; }
if (gl && gl.lost > 0) {
  const sz = gl.last && (gl.last.width || gl.last.height) ? ` (${gl.last.width}x${gl.last.height})` : '';
  console.warn(`snap: warning: WebGL context lost (${gl.lost} passive loss(es)${sz}) — captured shot(s) may be blank or stale; exit 1`);
  if (!process.exitCode) process.exitCode = 1;
}
