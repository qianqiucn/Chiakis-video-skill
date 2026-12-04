// 720p preview renderer for the studio timeline and CLI (Task G / BRIEF_ADDENDUM_1):
// statically reads window.T3_CONFIG (start, end, fps, audio, audioOffset) from <index.html>,
// renders a 720p preview with audio via render_fast.mjs --scale 0.6667 (queued through
// run_queue.py web when CHIAKI_QUEUE_HELD / QCRV_QUEUE_HELD does not already hold web:), atomically commits the
// video to the exact <out.mp4> path, and writes metadata to <out.mp4>.json.
//
// Usage:
//   node scripts/preview.mjs <index.html> <out.mp4> [--dry] [--force]
//        [--start s] [--end s] [--fps 24] [--shot <id>] [--shots shots.js]
//        [--grain] [--query "&x=1"] [--lane agy] [--self-test]
//
// Output files:
//   - <out.mp4>       720p MP4 preview (atomically renamed onto exact target path)
//   - <out.mp4>.json  JSON metadata (page, frames, fps, renderSeconds, command, commandLine, start, end, out, sizeBytes)
//
// Safety & atomicity:
//   - Refuses to overwrite existing <out.mp4> unless --force is passed (exit 1).
//   - Never deletes unrelated files; cleans up only its own temporary render artifact on failure.
//   - --dry prints the exact command matching real execution without writing any file (exit 0).
//
// Exit codes:
//   0 = clean render & metadata written
//   2 = preview written, but page threw render/page errors (render_fast.mjs exit 2)
//   1 = usage/config error, missing input, refused overwrite, or render failure
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { resolveShotFromPage } from './_cdp.mjs';
import { resolveRenderPaths } from './render_fast.mjs';

const SCRIPTS_DIR = path.dirname(fileURLToPath(import.meta.url));
const NODE_BIN = process.execPath.replace(/\\/g, '/');
const PREVIEW_SCALE = 0.6667;

const USAGE = [
  'usage: node scripts/preview.mjs <index.html> <out.mp4> [--dry] [--force]',
  '         [--start s] [--end s] [--fps 24] [--shot <id>] [--shots shots.js]',
  '         [--grain] [--query "&x=1"] [--lane agy] [--self-test]',
  '  output: <out.mp4> and <out.mp4>.json',
  '  exit:   0 = clean; 2 = written with page errors; 1 = error / refused overwrite',
].join('\n');

export const toPosix = (p) => String(p).replace(/\\/g, '/');

/** Exact metadata path confirmed by the director: literally <out.mp4>.json. */
export function metaJsonPath(outMp4Abs) {
  return `${outMp4Abs}.json`;
}

export function quoteArg(arg) {
  const s = String(arg);
  if (s === '') return '""';
  if (/^[A-Za-z0-9_./:=,+\-@]+$/.test(s)) return s;
  return '"' + s.replace(/(["\\])/g, '\\$1') + '"';
}

export function formatCmd(argv) {
  return argv.map(quoteArg).join(' ');
}

function skipJsStringOrComment(s, i) {
  const c = s[i];
  if (c === "'" || c === '"') {
    let j = i + 1;
    while (j < s.length && s[j] !== c) j += s[j] === '\\' ? 2 : 1;
    return Math.min(s.length, j + 1);
  }
  if (c === '`') {
    let j = i + 1;
    while (j < s.length && s[j] !== '`') j += s[j] === '\\' ? 2 : 1;
    return Math.min(s.length, j + 1);
  }
  if (s.startsWith('//', i)) {
    const nl = s.indexOf('\n', i);
    return nl < 0 ? s.length : nl + 1;
  }
  if (s.startsWith('/*', i)) {
    const end = s.indexOf('*/', i + 2);
    return end < 0 ? s.length : end + 2;
  }
  return -1;
}

/** Pure recursive-descent arithmetic evaluator (+, -, *, /, unary +/-, parentheses, numbers). */
export function evalNumericExpr(expr) {
  const src = String(expr || '').trim();
  if (!src) throw new Error('empty numeric expression');
  let pos = 0;
  const skipWs = () => { while (pos < src.length && /\s/.test(src[pos])) pos++; };

  function parseExpr() {
    let val = parseTerm();
    while (true) {
      skipWs();
      if (src[pos] === '+') { pos++; val += parseTerm(); }
      else if (src[pos] === '-') { pos++; val -= parseTerm(); }
      else break;
    }
    return val;
  }

  function parseTerm() {
    let val = parseUnary();
    while (true) {
      skipWs();
      if (src[pos] === '*') { pos++; val *= parseUnary(); }
      else if (src[pos] === '/') {
        pos++;
        const d = parseUnary();
        if (d === 0) throw new Error(`division by zero in "${src}"`);
        val /= d;
      } else break;
    }
    return val;
  }

  function parseUnary() {
    skipWs();
    if (src[pos] === '+') { pos++; return parseUnary(); }
    if (src[pos] === '-') { pos++; return -parseUnary(); }
    return parsePrimary();
  }

  function parsePrimary() {
    skipWs();
    if (src[pos] === '(') {
      pos++;
      const v = parseExpr();
      skipWs();
      if (src[pos] !== ')') throw new Error(`missing ')' in "${src}"`);
      pos++;
      return v;
    }
    const rest = src.slice(pos);
    const m = /^(?:\d+(?:\.\d*)?|\.\d+)(?:[eE][+-]?\d+)?/.exec(rest);
    if (!m) throw new Error(`unexpected token at "${rest.slice(0, 16)}" in "${src}"`);
    pos += m[0].length;
    return Number(m[0]);
  }

  const out = parseExpr();
  skipWs();
  if (pos !== src.length) throw new Error(`trailing tokens "${src.slice(pos)}" in "${src}"`);
  if (!Number.isFinite(out)) throw new Error(`non-finite value in "${src}"`);
  return out;
}

/** Parse a single- or double-quoted JS string literal cleanly. */
export function parseStringLiteral(expr) {
  const s = String(expr || '').trim();
  if (s === 'null' || s === 'undefined' || s === '""' || s === "''") return '';
  const q = s[0];
  if ((q !== "'" && q !== '"') || s[s.length - 1] !== q) {
    throw new Error(`not a string literal: ${s}`);
  }
  let out = '';
  for (let i = 1; i < s.length - 1; i++) {
    if (s[i] === '\\' && i + 1 < s.length - 1) {
      const n = s[++i];
      if (n === 'n') out += '\n';
      else if (n === 'r') out += '\r';
      else if (n === 't') out += '\t';
      else if (n === '\\' || n === "'" || n === '"') out += n;
      else out += n;
    } else {
      out += s[i];
    }
  }
  return out;
}

/** Extract top-level key -> raw expression string from a JS object literal "{ ... }". */
function extractTopLevelProps(objLiteral) {
  const props = new Map();
  let i = 1; // skip opening '{'
  const end = objLiteral.length - 1; // before closing '}'
  const skipWsAndComments = () => {
    while (i < end) {
      if (/\s/.test(objLiteral[i])) { i++; continue; }
      const next = skipJsStringOrComment(objLiteral, i);
      if (next > i && (objLiteral.startsWith('//', i) || objLiteral.startsWith('/*', i))) { i = next; continue; }
      break;
    }
  };

  while (i < end) {
    skipWsAndComments();
    if (i >= end) break;
    if (objLiteral[i] === ',') { i++; continue; }

    // Parse key (identifier or quoted string)
    let key = '';
    if (objLiteral[i] === "'" || objLiteral[i] === '"') {
      const j = skipJsStringOrComment(objLiteral, i);
      key = parseStringLiteral(objLiteral.slice(i, j));
      i = j;
    } else {
      const m = /^[A-Za-z_$][\w$]*/.exec(objLiteral.slice(i, end));
      if (!m) break;
      key = m[0];
      i += m[0].length;
    }

    skipWsAndComments();
    if (objLiteral[i] !== ':') break;
    i++; // skip ':'
    skipWsAndComments();

    // Scan value expression up to top-level ',' or '}'
    const valStart = i;
    let depth = 0;
    while (i < end) {
      const next = skipJsStringOrComment(objLiteral, i);
      if (next > i) { i = next; continue; }
      const c = objLiteral[i];
      if (c === '{' || c === '[' || c === '(') depth++;
      else if (c === '}' || c === ']' || c === ')') depth--;
      else if (c === ',' && depth === 0) break;
      i++;
    }
    const rawVal = stripComments(objLiteral.slice(valStart, i)).trim();
    props.set(key, rawVal);
    if (objLiteral[i] === ',') i++;
  }
  return props;
}

function stripComments(js) {
  let out = '';
  let i = 0;
  while (i < js.length) {
    if (js.startsWith('//', i) || js.startsWith('/*', i)) {
      i = skipJsStringOrComment(js, i);
      out += ' ';
      continue;
    }
    if (js[i] === "'" || js[i] === '"' || js[i] === '`') {
      const j = skipJsStringOrComment(js, i);
      out += js.slice(i, j);
      i = j;
      continue;
    }
    out += js[i++];
  }
  return out;
}

/** Extract <base href="..."> from HTML (ignoring HTML comments). */
export function parseBaseHref(html) {
  const noComments = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
  const m = /<base\b[^>]*\bhref\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(noComments);
  return m ? (m[1] ?? m[2] ?? '') : '';
}

/** Statically parse window.T3_CONFIG from an HTML page. */
export function parseT3Config(html) {
  const noComments = String(html || '').replace(/<!--[\s\S]*?-->/g, '');
  const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let objLiteral = null;
  let m;
  while ((m = scriptRe.exec(noComments))) {
    const attrs = m[1] || '';
    if (/\bsrc\s*=/i.test(attrs)) continue;
    const typeM = /\btype\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))/i.exec(attrs);
    const typeVal = (typeM && (typeM[1] || typeM[2] || typeM[3]) || '').toLowerCase();
    if (typeVal && typeVal !== 'text/javascript' && typeVal !== 'application/javascript' && typeVal !== 'module') continue;

    const code = m[2];
    let i = 0;
    while (i < code.length) {
      const next = skipJsStringOrComment(code, i);
      if (next > i) { i = next; continue; }
      const hit = /^(?:window\s*\.\s*)?T3_CONFIG\s*=\s*\{/.exec(code.slice(i));
      if (hit) {
        const braceStart = i + hit[0].length - 1;
        let j = braceStart + 1;
        let depth = 1;
        while (j < code.length && depth > 0) {
          const skip = skipJsStringOrComment(code, j);
          if (skip > j) { j = skip; continue; }
          if (code[j] === '{') depth++;
          else if (code[j] === '}') depth--;
          j++;
        }
        if (depth === 0) {
          objLiteral = code.slice(braceStart, j);
          break;
        }
      }
      i++;
    }
    if (objLiteral) break;
  }

  if (!objLiteral) {
    return { found: false, fps: 24, start: 0, end: null, audio: '', audioOffset: 0 };
  }

  const props = extractTopLevelProps(objLiteral);
  const fps = props.has('fps') ? evalNumericExpr(props.get('fps')) : 24;
  const start = props.has('start') ? evalNumericExpr(props.get('start')) : 0;
  const end = props.has('end') ? evalNumericExpr(props.get('end')) : 10;
  const audio = props.has('audio') ? parseStringLiteral(props.get('audio')) : '';
  const audioOffset = props.has('audioOffset') ? evalNumericExpr(props.get('audioOffset')) : 0;
  return { found: true, fps, start, end, audio, audioOffset };
}

export function resolvePageResource(relOrUrl, pageAbs, baseHref = '') {
  if (!relOrUrl) return null;
  if (/^file:\/\//i.test(relOrUrl)) {
    return fileURLToPath(relOrUrl);
  }
  if (path.isAbsolute(relOrUrl)) {
    return path.resolve(relOrUrl);
  }
  const pageDir = path.dirname(pageAbs);
  if (baseHref && /^file:\/\//i.test(baseHref)) {
    try {
      const basePath = fileURLToPath(baseHref);
      const baseDir = baseHref.endsWith('/') ? basePath : path.dirname(basePath);
      const fromBase = path.resolve(baseDir, relOrUrl);
      if (fs.existsSync(fromBase)) return fromBase;
    } catch {}
  }
  return path.resolve(pageDir, relOrUrl);
}

/** Find and parse window.T3_SHOTS for --shot <id> via shared scripts/_cdp.mjs helper. */
export function loadShotFromShotsJs(pageAbs, _html, shotId, explicitShotsPath = '') {
  return resolveShotFromPage(pageAbs, shotId, explicitShotsPath);
}

export function buildPreviewPlan({
  pageAbs,
  outAbs,
  start,
  end,
  fps,
  audioAbs,
  audioStart,
  grain = false,
  query = '',
  lane = 'agy',
  queueHeld = /(^|,)web:/.test(process.env.CHIAKI_QUEUE_HELD || process.env.QCRV_QUEUE_HELD || ''),
}) {
  const outDir = path.dirname(outAbs);
  const baseStem = path.basename(outAbs, path.extname(outAbs));
  const tmpArg = path.join(outDir, `.preview_${baseStem}.tmp.mp4`);
  const { smallAbs: rfProduced, smallTmp: rfPart } = resolveRenderPaths(tmpArg, { k2: false });

  const rfArgs = [
    toPosix(path.join(SCRIPTS_DIR, 'render_fast.mjs')),
    toPosix(pageAbs),
    String(start),
    String(end),
    toPosix(tmpArg),
    '--fps', String(fps),
    '--scale', String(PREVIEW_SCALE),
  ];
  if (audioAbs) {
    rfArgs.push('--audio', toPosix(audioAbs), '--audio-start', String(audioStart));
  }
  if (grain) rfArgs.push('--grain');
  if (query) rfArgs.push('--query', query);

  const argv = queueHeld
    ? [NODE_BIN, ...rfArgs]
    : ['python', '-I', '-B', '-X', 'utf8', toPosix(path.join(SCRIPTS_DIR, 'run_queue.py')), 'web', '--lane', lane, '--', NODE_BIN, ...rfArgs];

  return {
    outAbs,
    jsonAbs: metaJsonPath(outAbs),
    tmpArg,
    rfProduced,
    rfPart,
    argv,
    commandLine: formatCmd(argv),
    queueHeld,
  };
}

function parseCli(argv) {
  const opts = {
    page: null,
    out: null,
    dry: false,
    force: false,
    start: null,
    end: null,
    fps: null,
    shot: null,
    shotsFile: '',
    grain: false,
    query: '',
    lane: 'agy',
    help: false,
    selfTest: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`missing value for ${a}`);
      return argv[++i];
    };
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--self-test') opts.selfTest = true;
    else if (a === '--dry') opts.dry = true;
    else if (a === '--force') opts.force = true;
    else if (a === '--grain') opts.grain = true;
    else if (a === '--start') opts.start = Number(next());
    else if (a === '--end') opts.end = Number(next());
    else if (a === '--fps') opts.fps = Number(next());
    else if (a === '--shot') opts.shot = next();
    else if (a === '--shots') opts.shotsFile = next();
    else if (a === '--query') opts.query = next();
    else if (a === '--lane') opts.lane = next();
    else if (a.startsWith('-')) throw new Error(`unknown option: ${a}`);
    else if (!opts.page) opts.page = a;
    else if (!opts.out) opts.out = a;
    else throw new Error(`unexpected argument: ${a}`);
  }
  return opts;
}

function runSelfTest() {
  // 1. Arithmetic expression evaluator
  assert.equal(evalNumericExpr('24'), 24);
  assert.ok(Math.abs(evalNumericExpr('2638 / 24') - 2638 / 24) < 1e-12);
  assert.equal(evalNumericExpr('(10 + 2) * 3 / 4'), 9);
  assert.equal(evalNumericExpr('-1.5 + 2.5'), 1);
  assert.throws(() => evalNumericExpr('1 / 0'));
  assert.throws(() => evalNumericExpr('process.exit(1)'));

  // 2. Static T3_CONFIG parser (including nested cues.end and expression values)
  const html1 = `
    <!DOCTYPE html><head>
    <!-- <script>window.T3_CONFIG = { fps: 99, start: 9, end: 99 };</script> -->
    <base href="file:///tmp/sample_film/web/">
    <script>
      window.T3_CONFIG = {
        fps: 24,
        start: 0,
        end: 2638 / 24, // expression
        audio: '../work/sample_master.wav',
        audioOffset: 12 / 24,
        cues: { drop: 199, end: 9999 }
      };
    </script></head>`;
  const cfg1 = parseT3Config(html1);
  assert.equal(cfg1.found, true);
  assert.equal(cfg1.fps, 24);
  assert.equal(cfg1.start, 0);
  assert.ok(Math.abs(cfg1.end - 2638 / 24) < 1e-12, 'must read top-level end, not cues.end');
  assert.equal(cfg1.audio, '../work/sample_master.wav');
  assert.equal(cfg1.audioOffset, 0.5);
  assert.equal(parseBaseHref(html1), 'file:///tmp/sample_film/web/');

  // 3. Exact metadata JSON path (<out.mp4>.json)
  assert.equal(metaJsonPath('E:/out/clip.mp4'), 'E:/out/clip.mp4.json');
  assert.equal(metaJsonPath('E:/out/clip_720p.mp4'), 'E:/out/clip_720p.mp4.json');

  // 4. Plan builder: queued vs already-held
  const planQueued = buildPreviewPlan({
    pageAbs: path.resolve('web/index.html'),
    outAbs: path.resolve('out/demo.mp4'),
    start: 0,
    end: 3,
    fps: 24,
    audioAbs: path.resolve('work/master.wav'),
    audioStart: 0,
    queueHeld: false,
  });
  assert.equal(planQueued.argv[0], 'python');
  assert.ok(planQueued.argv.includes('run_queue.py') || planQueued.argv.some((x) => x.endsWith('/run_queue.py')));
  assert.ok(planQueued.rfProduced.endsWith('.preview_demo.tmp_720p.mp4'));
  assert.equal(planQueued.jsonAbs, path.resolve('out/demo.mp4') + '.json');

  const planHeld = buildPreviewPlan({
    pageAbs: path.resolve('web/index.html'),
    outAbs: path.resolve('out/demo.mp4'),
    start: 0,
    end: 3,
    fps: 24,
    audioAbs: null,
    audioStart: 0,
    queueHeld: true,
  });
  assert.equal(planHeld.argv[0], NODE_BIN);
  assert.ok(!planHeld.argv.includes('--audio'));

  // 5. Shared --shot resolver (resolveShotFromPage / loadShotFromShotsJs)
  const tmpShotsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chiaki-preview-shot-'));
  try {
    const pHtml = path.join(tmpShotsDir, 'index.html');
    const pShots = path.join(tmpShotsDir, 'shots.js');
    fs.writeFileSync(pHtml, '<!doctype html><script>window.T3_CONFIG={fps:24,start:0,end:5};</script>', 'utf8');
    fs.writeFileSync(pShots, 'window.T3_SHOTS = {"version":1,"fps":24,"shots":[{"id":"S02","from":12,"to":23}]};\n', 'utf8');
    const r = loadShotFromShotsJs(pHtml, '', 'S02');
    assert.equal(r.from, 12);
    assert.equal(r.to, 23);
    assert.equal(r.fps, 24);
    assert.throws(() => loadShotFromShotsJs(pHtml, '', 'NO_SUCH'), /NO_SUCH/);
  } finally {
    fs.rmSync(tmpShotsDir, { recursive: true, force: true });
  }

  console.log('SELF-TEST PASSED (preview.mjs: expr eval, T3_CONFIG parser, <out.mp4>.json path, queue plan, --shot)');
}

async function main() {
  let cli;
  try {
    cli = parseCli(process.argv.slice(2));
  } catch (err) {
    console.error('preview:', err.message);
    console.log(USAGE);
    process.exit(1);
  }
  if (cli.selfTest) {
    runSelfTest();
    process.exit(0);
  }
  if (cli.help) {
    console.log(USAGE);
    process.exit(0);
  }
  if (!cli.page || !cli.out) {
    console.error('preview: missing <index.html> or <out.mp4>');
    console.log(USAGE);
    process.exit(1);
  }

  const pageAbs = path.resolve(cli.page);
  if (!fs.existsSync(pageAbs) || !fs.statSync(pageAbs).isFile()) {
    console.error(`preview: page not found: ${pageAbs}`);
    process.exit(1);
  }
  const outAbs = path.resolve(cli.out);
  const jsonAbs = metaJsonPath(outAbs);

  if (!cli.dry && !cli.force && fs.existsSync(outAbs)) {
    console.error(`preview: refusing to overwrite existing output (pass --force to overwrite): ${outAbs}`);
    process.exit(1);
  }

  const html = fs.readFileSync(pageAbs, 'utf8');
  const baseHref = parseBaseHref(html);
  let cfg;
  try {
    cfg = parseT3Config(html);
  } catch (err) {
    console.error(`preview: failed to parse T3_CONFIG in ${pageAbs}: ${err.message}`);
    process.exit(1);
  }

  let fps = cli.fps != null ? cli.fps : cfg.fps;
  let start = cli.start != null ? cli.start : cfg.start;
  let end = cli.end != null ? cli.end : cfg.end;
  let shotInfo = null;

  if (cli.shot != null) {
    try {
      shotInfo = resolveShotFromPage(pageAbs, cli.shot, cli.shotsFile);
    } catch (err) {
      console.error(`preview: ${err.message}`);
      process.exit(1);
    }
    if (cli.fps == null && shotInfo.data && shotInfo.data.fps != null) fps = shotInfo.fps;
    start = shotInfo.from / fps;
    end = (shotInfo.to + 1) / fps;
  }

  if (!Number.isFinite(fps) || fps <= 0) {
    console.error(`preview: invalid fps (${fps})`);
    process.exit(1);
  }
  if (!Number.isFinite(start) || !Number.isFinite(end) || end <= start) {
    console.error(`preview: invalid time range start=${start} end=${end} (T3_CONFIG found=${cfg.found})`);
    process.exit(1);
  }
  const frames = Math.round(end * fps) - Math.round(start * fps);
  if (!(frames > 0)) {
    console.error(`preview: range produces 0 frames (start=${start}, end=${end}, fps=${fps})`);
    process.exit(1);
  }

  let audioAbs = null;
  let audioStart = null;
  if (cfg.audio) {
    audioAbs = resolvePageResource(cfg.audio, pageAbs, baseHref);
    if (!audioAbs || !fs.existsSync(audioAbs)) {
      console.error(`preview: configured T3_CONFIG.audio not found: ${cfg.audio} (resolved: ${audioAbs})`);
      process.exit(1);
    }
    audioStart = Math.max(0, +(cfg.audioOffset + (start - cfg.start)).toFixed(6));
  }

  const plan = buildPreviewPlan({
    pageAbs,
    outAbs,
    start,
    end,
    fps,
    audioAbs,
    audioStart,
    grain: cli.grain,
    query: cli.query,
    lane: cli.lane,
  });

  if (cli.dry) {
    console.log('# preview.mjs --dry (no files written)');
    console.log(`cmd: ${plan.commandLine}`);
    console.log(`out: ${toPosix(outAbs)}`);
    console.log(`json: ${toPosix(jsonAbs)}`);
    process.exit(0);
  }

  fs.mkdirSync(path.dirname(outAbs), { recursive: true });
  const t0 = Date.now();
  const [bin, ...args] = plan.argv;
  const r = spawnSync(bin, args, { stdio: 'inherit' });
  const renderSeconds = +((Date.now() - t0) / 1000).toFixed(3);

  const cleanupTmp = () => {
    for (const p of [plan.rfProduced, plan.rfPart]) {
      try { if (fs.existsSync(p)) fs.rmSync(p, { force: true }); } catch {}
    }
  };

  if (r.error) {
    cleanupTmp();
    console.error(`preview: failed to launch ${bin}: ${r.error.message}`);
    process.exit(1);
  }

  const rc = r.status ?? 1;
  if (rc !== 0 && rc !== 2) {
    cleanupTmp();
    console.error(`preview: render failed with exit ${rc}`);
    process.exit(1);
  }

  if (!fs.existsSync(plan.rfProduced) || fs.statSync(plan.rfProduced).size === 0) {
    cleanupTmp();
    console.error(`preview: expected rendered file missing: ${plan.rfProduced}`);
    process.exit(1);
  }

  // Atomically commit MP4 to exact <out.mp4> path, then atomically write <out.mp4>.json
  const outPart = `${outAbs}.part`;
  const jsonPart = `${jsonAbs}.part`;
  try {
    fs.renameSync(plan.rfProduced, outPart);
    fs.renameSync(outPart, outAbs);
    const sizeBytes = fs.statSync(outAbs).size;

    const meta = {
      page: toPosix(pageAbs),
      out: toPosix(outAbs),
      sizeBytes,
      start,
      end,
      fps,
      frames,
      audio: audioAbs ? toPosix(audioAbs) : null,
      audioStart,
      scale: PREVIEW_SCALE,
      shot: cli.shot ?? null,
      renderSeconds,
      command: plan.argv,
      commandLine: plan.commandLine,
      exitCode: rc,
      pageErrors: rc === 2,
    };
    fs.writeFileSync(jsonPart, JSON.stringify(meta, null, 2) + '\n', 'utf8');
    fs.renameSync(jsonPart, jsonAbs);

    console.log(`preview: ok -> ${toPosix(outAbs)} (${(sizeBytes / 1048576).toFixed(2)} MiB, ${frames} f, ${renderSeconds} s)`);
    console.log(`preview: meta -> ${toPosix(jsonAbs)}`);
    process.exitCode = rc;
  } catch (err) {
    for (const p of [outPart, jsonPart]) {
      try { if (fs.existsSync(p)) fs.rmSync(p, { force: true }); } catch {}
    }
    cleanupTmp();
    console.error(`preview: commit failed: ${err?.message || String(err)}`);
    process.exit(1);
  }
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main();
}
