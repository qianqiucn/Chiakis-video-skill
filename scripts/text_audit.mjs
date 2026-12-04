// Runtime on-screen text auditor (references/production.md «Antigravity as a film's executor»,
// references/quality-bar.md Gate B1).
//
// Reuses scripts/_cdp.mjs to drive headless Chrome, injects a lightweight deterministic hook via
// Page.addScriptToEvaluateOnNewDocument BEFORE any page script runs, steps the requested frames,
// and captures all 4 on-screen text sources:
//   1. fillText      — Canvas 2D ctx.fillText (transformed coords, fontPx * scaleY -> 1080p stage px)
//   2. strokeText    — Canvas 2D ctx.strokeText (same)
//   3. CanvasTexture — Three.js CanvasTexture / canvas-backed Texture on visible in-frustum 3D meshes/sprites
//   4. DOM           — visible DOM text (TreeWalker; skips display:none/visibility:hidden/opacity:0/0-size;
//                      computes fontSize * ancestor transform scale in 1080p stage px)
//
// Usage (always run through scripts/run_queue.py web):
//   python -I -B -X utf8 scripts/run_queue.py web --lane agy -- node scripts/text_audit.mjs <page.html> ["<frames>"]
//     [--frames "0-120:4,286"] [--from s] [--to s] [--step 1] [--fps 24]
//     [--type-sheet sheet.txt|shots.js] [--banned "proved,Q.E.D." | banned.txt] [--min-px 13]
//     [--allow-empty] [--out report.md|.csv|.json] [--json report.json] [--query "&k=v"] [--opacity 0.01] [--cpu]
//
// Line merging:
//   Same-frame, same-source/target draws on a shared baseline (|y_a - y_b| <= 0.5 * max(fontPx_a, fontPx_b))
//   that are horizontally adjacent are sorted by x ascending and stitched into synthetic line records
//   (`merged: true`) in addition to the raw draw records; merged lines are checked against --banned and --type-sheet.
//
// Type sheet format (--type-sheet):
//   1. shots.js / JSON (extension .js/.json, or trimmed content starting with window.T3_SHOTS / T3_SHOTS / {):
//      Strips optional `window.T3_SHOTS = ` prefix and trailing `;`, parses strict JSON, and reads each
//      non-empty `str` field from `data.text` (falls back to legacy `zh` with a warning if `str` is absent).
//      Unknown keys are ignored; syntax or schema errors exit 1.
//   2. Plain UTF-8 text file (.txt, etc.):
//      One allowed on-screen string per line (blank lines and # comment lines ignored).
//
// Banned words (--banned):
//   Path to a plain text file (one term per line, blank/# ignored) OR a comma-separated list of terms;
//   may be passed multiple times. Case-insensitive substring match.
//
// Exit codes:
//   0 = clean (0 out-of-sheet strings, 0 banned-word hits, 0 texts < --min-px, >= 1 text captured or --allow-empty, 0 errors)
//   2 = violations detected (out-of-sheet, banned words, or < --min-px)
//   1 = CLI usage error, 0 texts captured without --allow-empty (hook may not have attached), runtime/CDP failure, WebGL context loss, or page/render errors
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { openPage, parseFrames, frameRuns, errorReport, reportLines, sleep } from './_cdp.mjs';

const USAGE =
  'usage: python -I -B -X utf8 scripts/run_queue.py web --lane agy -- node scripts/text_audit.mjs <page.html> ["<frames>"]\n' +
  '       [--frames "0-120:4,286"] [--from s] [--to s] [--step 1] [--fps 24]\n' +
  '       [--type-sheet sheet.txt|shots.js] [--banned "term1,term2"|file.txt] [--min-px 13] [--allow-empty]\n' +
  '       [--out file.md|.csv|.json] [--json file.json] [--query "&k=v"] [--opacity 0.01] [--cpu]\n' +
  '       (--type-sheet accepts both shots.js / JSON with a `text` table and plain text .txt, one string per line)';

function parseCli(argv) {
  const opts = {
    page: null,
    framesSpec: null,
    from: null,
    to: null,
    step: 1,
    fps: null,
    typeSheet: '',
    bannedArgs: [],
    minPx: 13,
    allowEmpty: false,
    out: '',
    json: '',
    query: '',
    opacity: 0.01,
    settle: 800,
    cpu: null,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`missing value for ${a}`);
      return argv[++i];
    };
    if (a === '-h' || a === '--help') opts.help = true;
    else if (a === '--allow-empty') opts.allowEmpty = true;
    else if (a === '--frames') opts.framesSpec = next();
    else if (a === '--from') opts.from = parseFloat(next());
    else if (a === '--to') opts.to = parseFloat(next());
    else if (a === '--step') opts.step = parseInt(next(), 10);
    else if (a === '--fps') opts.fps = parseFloat(next());
    else if (a === '--type-sheet') opts.typeSheet = next();
    else if (a === '--banned') opts.bannedArgs.push(next());
    else if (a === '--min-px') opts.minPx = parseFloat(next());
    else if (a === '--out') opts.out = next();
    else if (a === '--json') opts.json = next();
    else if (a === '--query') opts.query = next();
    else if (a === '--opacity') opts.opacity = parseFloat(next());
    else if (a === '--settle') opts.settle = parseInt(next(), 10);
    else if (a === '--cpu') opts.cpu = true;
    else if (a === '--gpu') opts.cpu = false;
    else if (a.startsWith('-')) throw new Error(`unknown option: ${a}`);
    else if (!opts.page) opts.page = a;
    else if (opts.framesSpec === null) opts.framesSpec = a;
    else throw new Error(`unexpected argument: ${a}`);
  }
  return opts;
}

function normalizeText(s) {
  return String(s ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
}

function parsePlainLines(rawNoBom) {
  const list = [];
  for (const line of rawNoBom.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const norm = normalizeText(trimmed);
    if (norm) list.push(norm);
  }
  return list;
}

function loadPlainLines(filePath) {
  const raw = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  return parsePlainLines(raw);
}

function stripLeadingJsComments(text) {
  let i = 0;
  const n = text.length;
  while (i < n) {
    while (i < n && (text[i] === ' ' || text[i] === '\t' || text[i] === '\r' || text[i] === '\n')) i++;
    if (i + 1 < n && text[i] === '/' && text[i + 1] === '/') {
      const nl = text.indexOf('\n', i + 2);
      i = nl < 0 ? n : nl + 1;
    } else if (i + 1 < n && text[i] === '/' && text[i + 1] === '*') {
      const end = text.indexOf('*/', i + 2);
      if (end < 0) throw new Error('unterminated block comment');
      i = end + 2;
    } else {
      break;
    }
  }
  return text.slice(i);
}

function stripTrailingJsCommentsAndSemi(text) {
  let s = text.trimEnd();
  let changed = true;
  while (changed) {
    changed = false;
    const trimmed = s.trimEnd();
    if (trimmed !== s) { s = trimmed; changed = true; }
    if (s.endsWith(';')) {
      s = s.slice(0, -1).trimEnd();
      changed = true;
    } else if (s.endsWith('*/')) {
      const start = s.lastIndexOf('/*');
      if (start >= 0) {
        s = s.slice(0, start).trimEnd();
        changed = true;
      }
    } else {
      const lastNl = s.lastIndexOf('\n');
      const tail = lastNl >= 0 ? s.slice(lastNl + 1) : s;
      if (tail.trimStart().startsWith('//')) {
        s = (lastNl >= 0 ? s.slice(0, lastNl) : '').trimEnd();
        changed = true;
      }
    }
  }
  return s;
}

function isShotsTypeSheet(filePath, rawNoBom) {
  const ext = path.extname(filePath).toLowerCase();
  if (ext === '.js' || ext === '.json') return true;
  const trimmedStart = rawNoBom.trimStart();
  if (/^(?:(?:var|let|const)\s+)?(?:window\.)?T3_SHOTS\b/.test(trimmedStart)) return true;
  if (trimmedStart.startsWith('{')) return true;
  try {
    const noComments = stripLeadingJsComments(rawNoBom);
    if (/^(?:(?:var|let|const)\s+)?(?:window\.)?T3_SHOTS\s*=/.test(noComments)) return true;
  } catch {}
  return false;
}

function parseShotsTypeSheet(filePath, rawNoBom) {
  const ext = path.extname(filePath).toLowerCase();
  let body;
  try {
    body = stripLeadingJsComments(rawNoBom);
  } catch (err) {
    throw new Error(`invalid shots.js type sheet (${filePath}): ${err.message}`);
  }
  const prefixRe = /^(?:(?:var|let|const)\s+)?(?:window\.)?T3_SHOTS\s*=\s*/;
  const hasPrefix = prefixRe.test(body);
  if (hasPrefix) {
    body = body.replace(prefixRe, '');
    try {
      body = stripLeadingJsComments(body);
    } catch (err) {
      throw new Error(`invalid shots.js type sheet (${filePath}): ${err.message}`);
    }
    body = stripTrailingJsCommentsAndSemi(body);
  } else if (ext === '.js') {
    body = stripTrailingJsCommentsAndSemi(body);
  } else {
    body = body.trim();
  }

  let data;
  try {
    data = JSON.parse(body);
  } catch (err) {
    throw new Error(`invalid shots.js type sheet (${filePath}): JSON parse error — ${err.message}`);
  }

  if (!data || typeof data !== 'object' || Array.isArray(data)) {
    throw new Error(`invalid shots.js type sheet (${filePath}): root value must be a JSON object`);
  }
  if (!Object.prototype.hasOwnProperty.call(data, 'text') || !data.text || typeof data.text !== 'object' || Array.isArray(data.text)) {
    throw new Error(`invalid shots.js type sheet (${filePath}): missing or invalid "text" object`);
  }

  const lines = [];
  const warnings = [];
  for (const [id, entry] of Object.entries(data.text)) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new Error(`invalid shots.js type sheet (${filePath}): text.${id} must be an object`);
    }
    let rawStr = null;
    if (Object.prototype.hasOwnProperty.call(entry, 'str') && entry.str !== undefined && entry.str !== null) {
      if (typeof entry.str !== 'string') {
        throw new Error(`invalid shots.js type sheet (${filePath}): text.${id}.str must be a string`);
      }
      rawStr = entry.str;
    } else if (Object.prototype.hasOwnProperty.call(entry, 'zh') && entry.zh !== undefined && entry.zh !== null) {
      if (typeof entry.zh !== 'string') {
        throw new Error(`invalid shots.js type sheet (${filePath}): text.${id}.zh must be a string`);
      }
      rawStr = entry.zh;
      warnings.push(`shots.js type sheet (${path.basename(filePath)}): text.${id} missing "str"; falling back to legacy "zh"`);
    } else {
      warnings.push(`shots.js type sheet (${path.basename(filePath)}): text.${id} missing "str" (skipped)`);
      continue;
    }
    const norm = normalizeText(rawStr);
    if (norm) lines.push(norm);
  }

  return {
    file: path.resolve(filePath),
    format: 'shots.js',
    lines,
    set: new Set(lines),
    warnings,
  };
}

function loadTypeSheet(filePath) {
  if (!filePath) return null;
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    throw new Error(`type sheet not found: ${filePath}`);
  }
  const rawNoBom = fs.readFileSync(filePath, 'utf8').replace(/^\uFEFF/, '');
  if (isShotsTypeSheet(filePath, rawNoBom)) {
    return parseShotsTypeSheet(filePath, rawNoBom);
  }
  const lines = parsePlainLines(rawNoBom);
  return {
    file: path.resolve(filePath),
    format: 'text',
    lines,
    set: new Set(lines),
    warnings: [],
  };
}

function loadBannedTerms(argsList) {
  const terms = [];
  const seen = new Set();
  const add = (t) => {
    const norm = normalizeText(t);
    if (!norm) return;
    const key = norm.toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      terms.push({ raw: norm, lower: key });
    }
  };
  for (const arg of argsList) {
    if (!arg) continue;
    let isFile = false;
    try { isFile = fs.existsSync(arg) && fs.statSync(arg).isFile(); } catch {}
    if (isFile) {
      for (const line of loadPlainLines(arg)) add(line);
    } else {
      for (const part of String(arg).split(',')) add(part);
    }
  }
  return terms;
}

let cli;
try {
  cli = parseCli(process.argv.slice(2));
} catch (err) {
  console.error('text_audit:', err.message);
  console.log(USAGE);
  process.exit(1);
}

if (cli.help || !cli.page) {
  console.log(USAGE);
  process.exit(cli.help ? 0 : 1);
}

if (!fs.existsSync(cli.page)) {
  console.error(`text_audit: page not found: ${cli.page}`);
  process.exit(1);
}

if (
  !(Number.isInteger(cli.step) && cli.step >= 1) ||
  !(Number.isFinite(cli.minPx) && cli.minPx >= 0) ||
  !(Number.isFinite(cli.opacity) && cli.opacity >= 0 && cli.opacity <= 1) ||
  !(Number.isFinite(cli.settle) && cli.settle >= 0) ||
  (cli.fps !== null && !(Number.isFinite(cli.fps) && cli.fps > 0)) ||
  (cli.from !== null && !Number.isFinite(cli.from)) ||
  (cli.to !== null && !Number.isFinite(cli.to))
) {
  console.error('text_audit: invalid numeric option');
  process.exit(1);
}

let parsedExplicitFrames = null;
if (cli.framesSpec !== null) {
  try {
    parsedExplicitFrames = parseFrames(cli.framesSpec);
    if (!parsedExplicitFrames.length) throw new Error('empty frame spec');
  } catch (err) {
    console.error('text_audit:', err.message);
    process.exit(1);
  }
}

let typeSheet = null;
let bannedTerms = [];
try {
  typeSheet = loadTypeSheet(cli.typeSheet);
  bannedTerms = loadBannedTerms(cli.bannedArgs);
} catch (err) {
  console.error('text_audit:', err.message);
  process.exit(1);
}
if (typeSheet && typeSheet.warnings.length) {
  for (const w of typeSheet.warnings) console.error(`text_audit warning: ${w}`);
}

// ============================================================================
// Injected BEFORE any page script executes (Page.addScriptToEvaluateOnNewDocument).
// Deterministic and side-effect-free with respect to page rendering.
// ============================================================================
function preDocumentHook(cfg) {
  if (window.__cvTextAudit) return;

  const STAGE_W = 1920;
  const STAGE_H = 1080;
  const OPACITY_MIN = typeof cfg.opacityMin === 'number' ? cfg.opacityMin : 0.01;
  const SKIP_IDS = new Set(['cv-label', 'qcrv-label', 't3-bl', 't3-bn', 'bar']);
  const SKIP_TAGS = new Set(['SCRIPT', 'STYLE', 'NOSCRIPT', 'TEMPLATE', 'TITLE']);

  const canvasMap = new WeakMap();        // Canvas -> { entries: [...], seq: number }
  const glTexUploads = new WeakMap();     // WebGL canvas -> Set<sourceCanvas>
  const glLastScenes = new WeakMap();     // WebGL canvas -> [{ renderer, scene, camera }]
  const hookedRenderers = new WeakSet();  // WebGLRenderer.prototype already wrapped
  let globalSeq = 0;

  const state = {
    curFrame: -1,
    capturing: false,
    frameThreeRecords: [],
    frameThreeSeen: new Set(),
    frameRenderedGlCanvases: new Set(),
    frameGlBlits: new Map(), // glCanvas -> { dstCanvas, dx, dy, dw, dh, m }
    hookErrors: [],
    hookedThreeMods: 0,
  };

  function normText(s) {
    return String(s ?? '').normalize('NFC').replace(/\s+/gu, ' ').trim();
  }

  function getCanvasState(cv) {
    if (!cv || (typeof cv !== 'object')) return null;
    let st = canvasMap.get(cv);
    if (!st) {
      st = { entries: [], seq: 0 };
      canvasMap.set(cv, st);
    }
    return st;
  }

  function isCanvasLike(obj) {
    if (!obj || typeof obj !== 'object') return false;
    if (typeof HTMLCanvasElement !== 'undefined' && obj instanceof HTMLCanvasElement) return true;
    if (typeof OffscreenCanvas !== 'undefined' && obj instanceof OffscreenCanvas) return true;
    return obj.tagName === 'CANVAS' && typeof obj.width === 'number' && typeof obj.height === 'number';
  }

  function parseFontSizePx(fontStr) {
    const s = String(fontStr || '');
    const m = /(?:^|\s)(\d+(?:\.\d+)?|\.\d+)(px|pt|rem|em|vw|vh|q|mm|cm|in)(?=\s|\/|$)/i.exec(s);
    if (!m) return 10;
    const val = parseFloat(m[1]);
    if (!Number.isFinite(val) || val <= 0) return 10;
    const unit = m[2].toLowerCase();
    if (unit === 'px') return val;
    if (unit === 'pt') return val * (96 / 72);
    if (unit === 'in') return val * 96;
    if (unit === 'cm') return val * (96 / 2.54);
    if (unit === 'mm') return val * (96 / 25.4);
    if (unit === 'q') return val * (96 / 101.6);
    if (unit === 'rem' || unit === 'em') {
      let base = 16;
      try {
        const fs = parseFloat(getComputedStyle(document.documentElement).fontSize);
        if (Number.isFinite(fs) && fs > 0) base = fs;
      } catch {}
      return val * base;
    }
    if (unit === 'vw') return val * (STAGE_W / 100);
    if (unit === 'vh') return val * (STAGE_H / 100);
    return val;
  }

  function parseColorAlpha(style) {
    if (typeof style !== 'string') return 1; // gradient / pattern
    const s = style.trim().toLowerCase();
    if (!s || s === 'transparent') return 0;
    let m = /^#([0-9a-f]{4})$/i.exec(s);
    if (m) return parseInt(m[1][3] + m[1][3], 16) / 255;
    m = /^#([0-9a-f]{8})$/i.exec(s);
    if (m) return parseInt(m[1].slice(6, 8), 16) / 255;
    m = /^rgba?\(([^)]+)\)$/i.exec(s);
    if (m) {
      const inner = m[1].trim();
      if (inner.includes('/')) {
        const aPart = inner.split('/')[1].trim();
        return aPart.endsWith('%') ? parseFloat(aPart) / 100 : parseFloat(aPart);
      }
      const parts = inner.split(',');
      if (parts.length === 4) {
        const aPart = parts[3].trim();
        return aPart.endsWith('%') ? parseFloat(aPart) / 100 : parseFloat(aPart);
      }
      return 1;
    }
    m = /^hsla?\(([^)]+)\)$/i.exec(s);
    if (m) {
      const inner = m[1].trim();
      if (inner.includes('/')) {
        const aPart = inner.split('/')[1].trim();
        return aPart.endsWith('%') ? parseFloat(aPart) / 100 : parseFloat(aPart);
      }
      const parts = inner.split(',');
      if (parts.length === 4) {
        const aPart = parts[3].trim();
        return aPart.endsWith('%') ? parseFloat(aPart) / 100 : parseFloat(aPart);
      }
      return 1;
    }
    return 1;
  }

  function isOpaqueFillStyle(style) {
    if (typeof style !== 'string') return false;
    const a = parseColorAlpha(style);
    return Number.isFinite(a) && a >= 0.99;
  }

  function rectBoundsTransformed(x, y, w, h, m) {
    const pts = [
      [x, y],
      [x + w, y],
      [x, y + h],
      [x + w, y + h],
    ];
    let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
    for (const [px, py] of pts) {
      const tx = m.a * px + m.c * py + m.e;
      const ty = m.b * px + m.d * py + m.f;
      if (tx < x0) x0 = tx;
      if (ty < y0) y0 = ty;
      if (tx > x1) x1 = tx;
      if (ty > y1) y1 = ty;
    }
    return [x0, y0, x1, y1];
  }

  function clearCanvasEntriesByRect(cv, rx, ry, rw, rh, m) {
    const st = canvasMap.get(cv);
    if (!st || !st.entries.length) return;
    const cw = cv.width || 0, ch = cv.height || 0;
    if (cw <= 0 || ch <= 0) {
      st.entries.length = 0;
      return;
    }
    const [x0, y0, x1, y1] = rectBoundsTransformed(rx, ry, rw, rh, m);
    const ix0 = Math.max(0, x0), iy0 = Math.max(0, y0);
    const ix1 = Math.min(cw, x1), iy1 = Math.min(ch, y1);
    const covered = Math.max(0, ix1 - ix0) * Math.max(0, iy1 - iy0);
    if (covered >= 0.9 * cw * ch) {
      st.entries.length = 0;
      return;
    }
    if (covered <= 0) return;
    st.entries = st.entries.filter((e) => !(e.cx >= x0 && e.cx <= x1 && e.cy >= y0 && e.cy <= y1));
  }

  function wrap2DContext(Proto) {
    if (!Proto || Proto.__cvTextAuditWrapped) return;
    Proto.__cvTextAuditWrapped = true;

    const origFillText = Proto.fillText;
    const origStrokeText = Proto.strokeText;
    const origClearRect = Proto.clearRect;
    const origFillRect = Proto.fillRect;
    const origDrawImage = Proto.drawImage;
    const origMeasureText = Proto.measureText;

    function recordTextCall(ctx, method, text, x, y, maxWidth) {
      try {
        const cv = ctx.canvas;
        if (!cv) return;
        const clean = normText(text);
        if (!clean) return;
        const gAlpha = typeof ctx.globalAlpha === 'number' ? ctx.globalAlpha : 1;
        if (!(gAlpha > 1e-3)) return;
        const paint = method === 'strokeText' ? ctx.strokeStyle : ctx.fillStyle;
        const pAlpha = parseColorAlpha(paint);
        if (!(pAlpha > 1e-3)) return;
        if (method === 'strokeText' && !(ctx.lineWidth > 0)) return;
        const nx = Number(x), ny = Number(y);
        if (!Number.isFinite(nx) || !Number.isFinite(ny)) return;
        const m = typeof ctx.getTransform === 'function'
          ? ctx.getTransform()
          : { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
        const cx = m.a * nx + m.c * ny + m.e;
        const cy = m.b * nx + m.d * ny + m.f;
        const scaleX = Math.hypot(m.a, m.b);
        const scaleY = Math.hypot(m.c, m.d);
        if (!(scaleY > 1e-4)) return;
        const rawPx = parseFontSizePx(ctx.font);
        const canvasFontPx = rawPx * scaleY;

        let tw = rawPx * clean.length * 0.6;
        try {
          if (typeof origMeasureText === 'function') {
            const mt = origMeasureText.call(ctx, String(text));
            if (mt && Number.isFinite(mt.width)) tw = mt.width;
          }
        } catch {}
        if (typeof maxWidth === 'number' && Number.isFinite(maxWidth) && maxWidth > 0) {
          tw = Math.min(tw, maxWidth);
        }
        const twPx = tw * scaleX;
        const align = ctx.textAlign || 'start';
        let bx0 = cx, bx1 = cx + twPx;
        if (align === 'center') { bx0 = cx - twPx * 0.5; bx1 = cx + twPx * 0.5; }
        else if (align === 'right' || align === 'end') { bx0 = cx - twPx; bx1 = cx; }

        const bl = ctx.textBaseline || 'alphabetic';
        let by0 = cy - canvasFontPx * 0.85, by1 = cy + canvasFontPx * 0.25;
        if (bl === 'top' || bl === 'hanging') { by0 = cy; by1 = cy + canvasFontPx; }
        else if (bl === 'middle') { by0 = cy - canvasFontPx * 0.5; by1 = cy + canvasFontPx * 0.5; }
        else if (bl === 'bottom' || bl === 'ideographic') { by0 = cy - canvasFontPx; by1 = cy; }

        const st = getCanvasState(cv);
        if (st.entries.length < 4000) {
          st.entries.push({
            seq: ++globalSeq,
            method,
            text: clean,
            cx,
            cy,
            bx0,
            by0,
            bx1,
            by1,
            canvasFontPx,
            canvasW: cv.width || 0,
            canvasH: cv.height || 0,
          });
        }
      } catch (err) {
        if (state.hookErrors.length < 20) state.hookErrors.push('2d-hook: ' + (err?.message || err));
      }
    }

    if (typeof origFillText === 'function') {
      Proto.fillText = function (text, x, y, maxWidth) {
        recordTextCall(this, 'fillText', text, x, y, maxWidth);
        return origFillText.apply(this, arguments);
      };
    }

    if (typeof origStrokeText === 'function') {
      Proto.strokeText = function (text, x, y, maxWidth) {
        recordTextCall(this, 'strokeText', text, x, y, maxWidth);
        return origStrokeText.apply(this, arguments);
      };
    }

    if (typeof origClearRect === 'function') {
      Proto.clearRect = function (x, y, w, h) {
        try {
          if (this.canvas) {
            const m = typeof this.getTransform === 'function'
              ? this.getTransform()
              : { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
            clearCanvasEntriesByRect(this.canvas, Number(x) || 0, Number(y) || 0, Number(w) || 0, Number(h) || 0, m);
          }
        } catch {}
        return origClearRect.apply(this, arguments);
      };
    }

    if (typeof origFillRect === 'function') {
      Proto.fillRect = function (x, y, w, h) {
        try {
          const cv = this.canvas;
          if (
            cv &&
            canvasMap.has(cv) &&
            (typeof this.globalAlpha !== 'number' || this.globalAlpha >= 0.99) &&
            (!this.globalCompositeOperation || this.globalCompositeOperation === 'source-over' || this.globalCompositeOperation === 'copy') &&
            isOpaqueFillStyle(this.fillStyle)
          ) {
            const m = typeof this.getTransform === 'function'
              ? this.getTransform()
              : { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
            const cw = cv.width || 0, ch = cv.height || 0;
            if (cw > 0 && ch > 0) {
              const [x0, y0, x1, y1] = rectBoundsTransformed(Number(x) || 0, Number(y) || 0, Number(w) || 0, Number(h) || 0, m);
              const ix0 = Math.max(0, x0), iy0 = Math.max(0, y0);
              const ix1 = Math.min(cw, x1), iy1 = Math.min(ch, y1);
              if (Math.max(0, ix1 - ix0) * Math.max(0, iy1 - iy0) >= 0.95 * cw * ch) {
                canvasMap.get(cv).entries.length = 0;
              }
            }
          }
        } catch {}
        return origFillRect.apply(this, arguments);
      };
    }

    if (typeof origDrawImage === 'function') {
      Proto.drawImage = function (img) {
        try {
          const dst = this.canvas;
          if (dst && isCanvasLike(img) && (typeof this.globalAlpha !== 'number' || this.globalAlpha > 1e-3)) {
            const m = typeof this.getTransform === 'function'
              ? this.getTransform()
              : { a: 1, b: 0, c: 0, d: 1, e: 0, f: 0 };
            let sx = 0, sy = 0, sw = img.width || 0, sh = img.height || 0;
            let dx = 0, dy = 0, dw = sw, dh = sh;
            if (arguments.length === 3) {
              dx = Number(arguments[1]) || 0; dy = Number(arguments[2]) || 0;
            } else if (arguments.length === 5) {
              dx = Number(arguments[1]) || 0; dy = Number(arguments[2]) || 0;
              dw = Number(arguments[3]) || 0; dh = Number(arguments[4]) || 0;
            } else if (arguments.length >= 9) {
              sx = Number(arguments[1]) || 0; sy = Number(arguments[2]) || 0;
              sw = Number(arguments[3]) || 0; sh = Number(arguments[4]) || 0;
              dx = Number(arguments[5]) || 0; dy = Number(arguments[6]) || 0;
              dw = Number(arguments[7]) || 0; dh = Number(arguments[8]) || 0;
            }
            if (state.capturing && sw > 0 && sh > 0 && dw > 0 && dh > 0) {
              state.frameGlBlits.set(img, { dstCanvas: dst, dx, dy, dw, dh, m: { a: m.a, b: m.b, c: m.c, d: m.d, e: m.e, f: m.f } });
            }
            const srcSt = canvasMap.get(img);
            if (srcSt && srcSt.entries.length && sw > 0 && sh > 0 && dw > 0 && dh > 0) {
              const dstSt = getCanvasState(dst);
              const scaleX = Math.hypot(m.a, m.b) * Math.abs(dw / sw);
              const scaleY = Math.hypot(m.c, m.d) * Math.abs(dh / sh);
              for (const e of srcSt.entries) {
                if (e.bx1 < sx || e.bx0 > sx + sw || e.by1 < sy || e.by0 > sy + sh) continue;
                const lx = dx + ((e.cx - sx) / sw) * dw;
                const ly = dy + ((e.cy - sy) / sh) * dh;
                const nx = m.a * lx + m.c * ly + m.e;
                const ny = m.b * lx + m.d * ly + m.f;
                const lbx0 = dx + ((e.bx0 - sx) / sw) * dw;
                const lby0 = dy + ((e.by0 - sy) / sh) * dh;
                const lbx1 = dx + ((e.bx1 - sx) / sw) * dw;
                const lby1 = dy + ((e.by1 - sy) / sh) * dh;
                const [nbx0, nby0, nbx1, nby1] = rectBoundsTransformed(lbx0, lby0, lbx1 - lbx0, lby1 - lby0, m);
                if (dstSt.entries.length < 4000) {
                  dstSt.entries.push({
                    seq: ++globalSeq,
                    method: e.method,
                    text: e.text,
                    cx: nx,
                    cy: ny,
                    bx0: nbx0,
                    by0: nby0,
                    bx1: nbx1,
                    by1: nby1,
                    canvasFontPx: e.canvasFontPx * scaleY,
                    canvasW: dst.width || 0,
                    canvasH: dst.height || 0,
                  });
                }
              }
            }
          }
        } catch {}
        return origDrawImage.apply(this, arguments);
      };
    }
  }

  wrap2DContext(window.CanvasRenderingContext2D && window.CanvasRenderingContext2D.prototype);
  wrap2DContext(window.OffscreenCanvasRenderingContext2D && window.OffscreenCanvasRenderingContext2D.prototype);

  // Clear stored text entries whenever canvas.width / canvas.height is reassigned (common buffer-reset idiom).
  for (const prop of ['width', 'height']) {
    try {
      const desc = Object.getOwnPropertyDescriptor(HTMLCanvasElement.prototype, prop);
      if (desc && typeof desc.set === 'function' && typeof desc.get === 'function') {
        Object.defineProperty(HTMLCanvasElement.prototype, prop, {
          configurable: true,
          enumerable: desc.enumerable,
          get() { return desc.get.call(this); },
          set(v) {
            const st = canvasMap.get(this);
            if (st) st.entries.length = 0;
            return desc.set.call(this, v);
          },
        });
      }
    } catch {}
  }

  // Passive fallback tracker for WebGL texImage2D / texSubImage2D canvas uploads
  // (used only if WebGLRenderer.render / Scene.onAfterRender wasn't seen for that WebGL canvas)
  function wrapGlTexUploads(Ctor) {
    const p = Ctor && Ctor.prototype;
    if (!p) return;
    const findCanvasArg = (args) => {
      for (let i = args.length - 1; i >= 0; i--) {
        if (isCanvasLike(args[i])) return args[i];
      }
      return null;
    };
    for (const mName of ['texImage2D', 'texSubImage2D']) {
      if (typeof p[mName] !== 'function' || p[mName].__cvTextAudit) continue;
      const orig = p[mName];
      const wrapped = function () {
        try {
          const src = findCanvasArg(arguments);
          if (src && this.canvas) {
            let set = glTexUploads.get(this.canvas);
            if (!set) { set = new Set(); glTexUploads.set(this.canvas, set); }
            set.add(src);
          }
        } catch {}
        return orig.apply(this, arguments);
      };
      wrapped.__cvTextAudit = true;
      try { p[mName] = wrapped; } catch {}
    }
  }
  wrapGlTexUploads(window.WebGLRenderingContext);
  wrapGlTexUploads(window.WebGL2RenderingContext);

  // ---- DOM / CSS transform matrix helpers (1920x1080 stage coordinates) ----
  function parseCssAngleDeg(tok) {
    const m = /^([+-]?(?:\d+(?:\.\d+)?|\.\d+))(deg|rad|grad|turn)$/i.exec(String(tok || '').trim());
    if (!m) return null;
    const v = +m[1];
    const u = m[2].toLowerCase();
    if (u === 'deg') return v;
    if (u === 'rad') return v * 180 / Math.PI;
    if (u === 'grad') return v * 0.9;
    if (u === 'turn') return v * 360;
    return null;
  }

  function composeElementMatrix(parentMat, parentCs, cs) {
    let m = parentMat;
    if (parentCs && parentCs.perspective && parentCs.perspective !== 'none') {
      const p = parseFloat(parentCs.perspective);
      if (Number.isFinite(p) && p > 0) {
        m = m.multiply(new DOMMatrix([1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, -1 / p, 0, 0, 0, 1]));
      }
    }
    const zm = parseFloat(cs.zoom);
    if (Number.isFinite(zm) && zm > 0 && Math.abs(zm - 1) > 1e-6) {
      m = m.scale(zm, zm, 1);
    }
    if (cs.rotate && cs.rotate !== 'none') {
      const parts = cs.rotate.trim().split(/\s+/);
      if (parts.length === 1) {
        const deg = parseCssAngleDeg(parts[0]);
        if (deg != null) m = m.rotate(0, 0, deg);
      } else if (parts.length === 2) {
        const deg = parseCssAngleDeg(parts[1]);
        const ax = parts[0].toLowerCase();
        if (deg != null) {
          if (ax === 'x') m = m.rotateAxisAngle(1, 0, 0, deg);
          else if (ax === 'y') m = m.rotateAxisAngle(0, 1, 0, deg);
          else if (ax === 'z') m = m.rotateAxisAngle(0, 0, 1, deg);
        }
      } else if (parts.length === 4) {
        const deg = parseCssAngleDeg(parts[3]);
        const ax = +parts[0], ay = +parts[1], az = +parts[2];
        if (deg != null && Number.isFinite(ax) && Number.isFinite(ay) && Number.isFinite(az)) {
          m = m.rotateAxisAngle(ax, ay, az, deg);
        }
      }
    }
    if (cs.scale && cs.scale !== 'none') {
      const sp = cs.scale.trim().split(/\s+/).map((tok) => (
        tok.endsWith('%') ? parseFloat(tok) / 100 : parseFloat(tok)
      ));
      if (sp.length >= 1 && Number.isFinite(sp[0])) {
        const scx = sp[0];
        const scy = sp.length >= 2 && Number.isFinite(sp[1]) ? sp[1] : scx;
        const scz = sp.length >= 3 && Number.isFinite(sp[2]) ? sp[2] : 1;
        m = m.scale(scx, scy, scz);
      }
    }
    if (cs.transform && cs.transform !== 'none') {
      try { m = m.multiply(new DOMMatrix(cs.transform)); } catch {}
    }
    return m;
  }

  function matrixAxisScale(m, vertical) {
    if (!m) return 1;
    const p0 = m.transformPoint(new DOMPoint(0, 0, 0, 1));
    const p1 = m.transformPoint(vertical ? new DOMPoint(1, 0, 0, 1) : new DOMPoint(0, 1, 0, 1));
    const w0 = Math.abs(p0.w) > 1e-6 ? p0.w : 1;
    const w1 = Math.abs(p1.w) > 1e-6 ? p1.w : 1;
    return Math.hypot(p1.x / w1 - p0.x / w0, p1.y / w1 - p0.y / w0);
  }

  function stageInfo() {
    const stage = document.getElementById('stage');
    if (stage) {
      const sr = stage.getBoundingClientRect();
      return {
        root: stage,
        sr,
        sx: sr.width > 0 ? sr.width / STAGE_W : 1,
        sy: sr.height > 0 ? sr.height / STAGE_H : 1,
      };
    }
    return {
      root: document.body || document.documentElement,
      sr: { left: 0, top: 0, width: window.innerWidth || STAGE_W, height: window.innerHeight || STAGE_H },
      sx: 1,
      sy: 1,
    };
  }

  function makeDomStateGetter(info) {
    const { root, sr, sx, sy } = info;
    const cache = new Map();
    const idMat = new DOMMatrix();
    cache.set(root, {
      displayNone: false,
      visible: true,
      opacity: 1,
      skip: false,
      childClip: [0, 0, STAGE_W, STAGE_H],
      cs: null,
      mat: idMat,
    });

    function getState(el) {
      if (!el || !root || !root.contains(el)) {
        return { displayNone: true, visible: false, opacity: 0, skip: true, childClip: [0, 0, 0, 0], cs: null, mat: idMat };
      }
      if (cache.has(el)) return cache.get(el);
      const ps = getState(el.parentElement);
      if (ps.displayNone || ps.skip || SKIP_IDS.has(el.id)) {
        const v = { displayNone: true, visible: false, opacity: 0, skip: true, childClip: ps.childClip, cs: null, mat: ps.mat };
        cache.set(el, v);
        return v;
      }
      const cs = getComputedStyle(el);
      if (cs.display === 'none') {
        const v = { displayNone: true, visible: false, opacity: 0, skip: false, childClip: ps.childClip, cs, mat: ps.mat };
        cache.set(el, v);
        return v;
      }
      const vis = cs.visibility !== 'hidden' && cs.visibility !== 'collapse';
      const opVal = parseFloat(cs.opacity);
      const opacity = ps.opacity * (Number.isFinite(opVal) ? opVal : 1);
      let [cx0, cy0, cx1, cy1] = ps.childClip;
      const clipX = cs.overflowX === 'hidden' || cs.overflowX === 'clip' || cs.overflowX === 'scroll' || cs.overflowX === 'auto';
      const clipY = cs.overflowY === 'hidden' || cs.overflowY === 'clip' || cs.overflowY === 'scroll' || cs.overflowY === 'auto';
      if (clipX || clipY) {
        const r = el.getBoundingClientRect();
        const ex0 = (r.left - sr.left) / sx, ey0 = (r.top - sr.top) / sy;
        const ex1 = (r.right - sr.left) / sx, ey1 = (r.bottom - sr.top) / sy;
        if (clipX) { cx0 = Math.max(cx0, ex0); cx1 = Math.min(cx1, ex1); }
        if (clipY) { cy0 = Math.max(cy0, ey0); cy1 = Math.min(cy1, ey1); }
      }
      const mat = composeElementMatrix(ps.mat, ps.cs, cs);
      const v = { displayNone: false, visible: vis, opacity, skip: false, childClip: [cx0, cy0, cx1, cy1], cs, mat };
      cache.set(el, v);
      return v;
    }

    return getState;
  }

  function domPath(el, root) {
    const parts = [];
    let cur = el;
    while (cur && cur !== root) {
      if (cur.dataset && cur.dataset.seg) { parts.unshift(`seg:${cur.dataset.seg}`); break; }
      if (cur.id) { parts.unshift(`#${cur.id}`); break; }
      const p = cur.parentElement;
      let idx = 0;
      if (p) {
        for (let sib = p.firstElementChild; sib && sib !== cur; sib = sib.nextElementSibling) {
          if (sib.tagName === cur.tagName) idx++;
        }
      }
      parts.unshift(`${cur.tagName.toLowerCase()}[${idx}]`);
      cur = p;
    }
    return parts.join('/') || (el.tagName ? el.tagName.toLowerCase() : 'el');
  }

  function elementStageRect(el, info, getState) {
    if (!el || !info.root || !info.root.contains(el)) return null;
    const st = getState(el);
    if (st.displayNone || !st.visible || st.skip || st.opacity < OPACITY_MIN) return null;
    const r = el.getBoundingClientRect();
    if (!(r.width > 0.5 && r.height > 0.5)) return null;
    const x0 = (r.left - info.sr.left) / info.sx;
    const y0 = (r.top - info.sr.top) / info.sy;
    const x1 = (r.right - info.sr.left) / info.sx;
    const y1 = (r.bottom - info.sr.top) / info.sy;
    const [cx0, cy0, cx1, cy1] = st.childClip;
    const ix0 = Math.max(x0, cx0), iy0 = Math.max(y0, cy0);
    const ix1 = Math.min(x1, cx1), iy1 = Math.min(y1, cy1);
    if (!(ix1 > ix0 + 0.5 && iy1 > iy0 + 0.5)) return null;
    return { x0, y0, x1, y1, w: x1 - x0, h: y1 - y0, clip: [cx0, cy0, cx1, cy1], st };
  }

  // ---- Pure column-major 4x4 matrix & clip projection for Three.js meshes ----
  function mulMat4(a, b) {
    const out = new Float64Array(16);
    for (let col = 0; col < 4; col++) {
      const b0 = b[col * 4], b1 = b[col * 4 + 1], b2 = b[col * 4 + 2], b3 = b[col * 4 + 3];
      out[col * 4 + 0] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
      out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
      out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return out;
  }

  function toClip(p, m) {
    return [
      m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
      m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
      m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
      m[3] * p[0] + m[7] * p[1] + m[11] * p[2] + m[15],
    ];
  }

  function clipToViewport(c, vpRect) {
    const invW = 1 / c[3];
    const nx = c[0] * invW;
    const ny = c[1] * invW;
    return [
      vpRect.x0 + (nx * 0.5 + 0.5) * vpRect.w,
      vpRect.y0 + (0.5 - ny * 0.5) * vpRect.h,
    ];
  }

  function clipEdgeNearFar(c0, c1) {
    let a = c0.slice(), b = c1.slice();
    const planes = [
      (c) => c[2] + c[3],
      (c) => c[3] - c[2],
      (c) => c[3] - 1e-5,
    ];
    for (const fn of planes) {
      const da = fn(a), db = fn(b);
      if (da < 0 && db < 0) return null;
      if (da < 0) {
        const t = da / (da - db);
        a = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
      } else if (db < 0) {
        const t = da / (da - db);
        b = [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t, a[3] + (b[3] - a[3]) * t];
      }
    }
    return [a, b];
  }

  const BOX_EDGES = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  function projectMeshBox(obj, vp, vpRect) {
    const wm = obj.matrixWorld && obj.matrixWorld.elements;
    if (!wm) return null;

    let corners = null;
    if (obj.isSprite) {
      const cx = wm[12], cy = wm[13], cz = wm[14];
      const sx = Math.hypot(wm[0], wm[1], wm[2]) || 1;
      const sy = Math.hypot(wm[4], wm[5], wm[6]) || 1;
      // Approximate world box around sprite center
      const r = Math.max(sx, sy) * 0.5;
      corners = [
        [cx - r, cy - r, cz - r], [cx + r, cy - r, cz - r],
        [cx - r, cy + r, cz - r], [cx + r, cy + r, cz - r],
        [cx - r, cy - r, cz + r], [cx + r, cy - r, cz + r],
        [cx - r, cy + r, cz + r], [cx + r, cy + r, cz + r],
      ];
    } else {
      const geo = obj.geometry;
      if (!geo) return null;
      if (!geo.boundingBox && typeof geo.computeBoundingBox === 'function') {
        try { geo.computeBoundingBox(); } catch {}
      }
      const lb = geo.boundingBox;
      if (!lb || lb.isEmpty()) return null;
      const xs = [lb.min.x, lb.max.x], ys = [lb.min.y, lb.max.y], zs = [lb.min.z, lb.max.z];
      corners = [];
      for (let ix = 0; ix < 2; ix++) {
        for (let iy = 0; iy < 2; iy++) {
          for (let iz = 0; iz < 2; iz++) {
            const x = xs[ix], y = ys[iy], z = zs[iz];
            corners.push([
              wm[0] * x + wm[4] * y + wm[8] * z + wm[12],
              wm[1] * x + wm[5] * y + wm[9] * z + wm[13],
              wm[2] * x + wm[6] * y + wm[10] * z + wm[14],
            ]);
          }
        }
      }
    }

    const cs = corners.map((p) => toClip(p, vp));
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let any = false;
    for (const [i, j] of BOX_EDGES) {
      const seg = clipEdgeNearFar(cs[i], cs[j]);
      if (!seg) continue;
      any = true;
      const p0 = clipToViewport(seg[0], vpRect);
      const p1 = clipToViewport(seg[1], vpRect);
      if (p0[0] < minX) minX = p0[0];
      if (p0[1] < minY) minY = p0[1];
      if (p0[0] > maxX) maxX = p0[0];
      if (p0[1] > maxY) maxY = p0[1];
      if (p1[0] < minX) minX = p1[0];
      if (p1[1] < minY) minY = p1[1];
      if (p1[0] > maxX) maxX = p1[0];
      if (p1[1] > maxY) maxY = p1[1];
    }
    if (!any) return null;
    const ix0 = Math.max(vpRect.x0, Math.max(0, minX));
    const iy0 = Math.max(vpRect.y0, Math.max(0, minY));
    const ix1 = Math.min(vpRect.x1, Math.min(STAGE_W, maxX));
    const iy1 = Math.min(vpRect.y1, Math.min(STAGE_H, maxY));
    if (!(ix1 > ix0 + 0.5 && iy1 > iy0 + 0.5)) return null;
    return { x0: minX, y0: minY, x1: maxX, y1: maxY, w: maxX - minX, h: maxY - minY };
  }

  function isMaterialVisible(mat) {
    if (!mat) return false;
    if (mat.visible === false) return false;
    if (mat.colorWrite === false) return false;
    if (mat.isShadowMaterial) return false;
    if (mat.transparent && typeof mat.opacity === 'number' && mat.opacity <= 1e-3) return false;
    return true;
  }

  function collectMaterialCanvasTextures(mat) {
    const out = [];
    if (!mat) return out;
    const mats = Array.isArray(mat) ? mat : [mat];
    const seen = new Set();
    const visitTex = (tex, slot) => {
      if (!tex || typeof tex !== 'object' || !tex.isTexture || seen.has(tex)) return;
      seen.add(tex);
      const img = tex.image;
      if (img && isCanvasLike(img)) {
        const st = canvasMap.get(img);
        if (st && st.entries.length) out.push({ tex, slot, entries: st.entries, canvas: img });
      }
    };
    for (const m of mats) {
      if (!isMaterialVisible(m)) continue;
      for (const k of Object.keys(m)) {
        if (k === 'uniforms') continue;
        const v = m[k];
        if (v && typeof v === 'object' && v.isTexture) visitTex(v, k);
      }
      if (m.uniforms && typeof m.uniforms === 'object') {
        for (const [uk, uv] of Object.entries(m.uniforms)) {
          const val = uv && uv.value;
          if (val && typeof val === 'object' && val.isTexture) visitTex(val, `uniform:${uk}`);
          else if (Array.isArray(val)) {
            for (const el of val) {
              if (el && typeof el === 'object' && el.isTexture) visitTex(el, `uniform:${uk}`);
            }
          }
        }
      }
    }
    return out;
  }

  function inspectThreeScene(renderer, scene, camera, info, getState) {
    if (!scene || !scene.isScene || !camera || !camera.isCamera) return;
    if (camera.isCubeCamera) return;
    if (scene.overrideMaterial) return; // shadow / depth-only pass
    try {
      const rt = renderer && typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
      if (rt && rt.isWebGLCubeRenderTarget) return;
    } catch {}

    const domEl = renderer && renderer.domElement;
    let vpRect = domEl ? elementStageRect(domEl, info, getState) : null;
    if (!vpRect && domEl && state.frameGlBlits.has(domEl)) {
      const blit = state.frameGlBlits.get(domEl);
      vpRect = elementStageRect(blit.dstCanvas, info, getState);
    }
    if (!vpRect) return;

    if (!camera.projectionMatrix || !camera.matrixWorldInverse) return;
    const vp = mulMat4(camera.projectionMatrix.elements, camera.matrixWorldInverse.elements);

    let meshIdx = 0;
    function walk(obj, parentName) {
      if (!obj || obj.visible === false) return;
      const myName = obj.name || parentName || '';
      if (obj.isMesh || obj.isSprite) {
        const textures = collectMaterialCanvasTextures(obj.material);
        if (textures.length) {
          const box = projectMeshBox(obj, vp, vpRect);
          if (box) {
            const label = obj.name || (myName ? `${myName}/${obj.type}[${++meshIdx}]` : `${obj.type}[${++meshIdx}]`);
            const wm = obj.matrixWorld && obj.matrixWorld.elements;
            const isPlane = !obj.isSprite && obj.geometry && obj.geometry.type === 'PlaneGeometry' && obj.geometry.parameters;
            const mvp = isPlane && wm ? mulMat4(vp, wm) : null;
            const pw = isPlane ? (obj.geometry.parameters.width || 1) : 0;
            const ph = isPlane ? (obj.geometry.parameters.height || 1) : 0;

            for (const { tex, slot, entries, canvas } of textures) {
              const cw = canvas.width || 1;
              const ch = canvas.height || 1;
              const rx = (tex.repeat && Number.isFinite(tex.repeat.x) && Math.abs(tex.repeat.x) > 1e-6) ? tex.repeat.x : 1;
              const ry = (tex.repeat && Number.isFinite(tex.repeat.y) && Math.abs(tex.repeat.y) > 1e-6) ? tex.repeat.y : 1;
              const ox = (tex.offset && Number.isFinite(tex.offset.x)) ? tex.offset.x : 0;
              const oy = (tex.offset && Number.isFinite(tex.offset.y)) ? tex.offset.y : 0;
              const flipY = tex.flipY !== false;

              for (const e of entries) {
                const dedupKey = `${obj.uuid || label}|${tex.uuid || slot}|${e.seq}`;
                if (state.frameThreeSeen.has(dedupKey)) continue;
                state.frameThreeSeen.add(dedupKey);

                const u = e.cx / cw;
                const vTop = e.cy / ch;
                let sx = box.x0 + u * box.w;
                let sy = box.y0 + vTop * box.h;
                let screenFontPx = e.canvasFontPx * (box.h / ch);

                if (mvp && pw > 0 && ph > 0) {
                  const gu = (u - ox) / rx;
                  const cy2 = e.cy >= e.canvasFontPx ? (e.cy - e.canvasFontPx) : (e.cy + e.canvasFontPx);
                  const gv = flipY ? ((1 - vTop) - oy) / ry : (vTop - oy) / ry;
                  const gv2 = flipY ? ((1 - cy2 / ch) - oy) / ry : ((cy2 / ch) - oy) / ry;
                  const c0 = toClip([(gu - 0.5) * pw, (gv - 0.5) * ph, 0], mvp);
                  const c1 = toClip([(gu - 0.5) * pw, (gv2 - 0.5) * ph, 0], mvp);
                  if (c0[3] > 1e-5 && c1[3] > 1e-5) {
                    const p0 = clipToViewport(c0, vpRect);
                    const p1 = clipToViewport(c1, vpRect);
                    sx = p0[0];
                    sy = p0[1];
                    const dist = Math.hypot(p1[0] - p0[0], p1[1] - p0[1]);
                    if (Number.isFinite(dist) && dist > 0) screenFontPx = dist;
                  }
                }

                // Skip text point far outside stage bounds when mesh itself extends way past viewport
                if (sx < -STAGE_W || sx > STAGE_W * 2 || sy < -STAGE_H || sy > STAGE_H * 2) continue;

                state.frameThreeRecords.push({
                  source: 'CanvasTexture',
                  text: e.text,
                  x: +sx.toFixed(1),
                  y: +sy.toFixed(1),
                  font_px: +screenFontPx.toFixed(2),
                  tex_font_px: +e.canvasFontPx.toFixed(2),
                  target: `${label}.${slot}`,
                  _bx0: +(box.x0 + (e.bx0 / cw) * box.w).toFixed(1),
                  _bx1: +(box.x0 + (e.bx1 / cw) * box.w).toFixed(1),
                });
              }
            }
          }
        }
      }
      if (obj.children && obj.children.length) {
        for (const ch of obj.children) walk(ch, myName);
      }
    }

    walk(scene, '');
  }

  function onThreeRenderDone(renderer, scene, camera) {
    try {
      const domEl = renderer && renderer.domElement;
      if (domEl && scene && scene.isScene && camera && camera.isCamera && !camera.isCubeCamera && !scene.overrideMaterial) {
        let list = glLastScenes.get(domEl);
        if (!list) { list = []; glLastScenes.set(domEl, list); }
        const idx = list.findIndex((it) => it.scene === scene);
        const item = { renderer, scene, camera };
        if (idx >= 0) list[idx] = item; else list.push(item);
      }
      if (state.capturing && domEl) {
        state.frameRenderedGlCanvases.add(domEl);
        const info = stageInfo();
        const getState = makeDomStateGetter(info);
        inspectThreeScene(renderer, scene, camera, info, getState);
      }
    } catch (err) {
      if (state.hookErrors.length < 20) state.hookErrors.push('three-hook: ' + (err?.message || err));
    }
  }

  function wrapRenderFn(origRender) {
    if (typeof origRender !== 'function' || origRender.__cvTextAudit) return origRender;
    const wrapped = function (scene, camera) {
      const res = origRender.apply(this, arguments);
      onThreeRenderDone(this, scene, camera);
      return res;
    };
    wrapped.__cvTextAudit = true;
    return wrapped;
  }

  function attachThree(mod) {
    if (!mod || typeof mod !== 'object') return false;
    let attached = false;

    // 1. Hook WebGLRenderer.prototype.render (both prototype method and own-property setter for Three.js constructors
    //    that assign `this.render = function(scene, camera) { ... }` inside the constructor).
    const R = mod.WebGLRenderer;
    const rProto = R && R.prototype;
    if (rProto && !hookedRenderers.has(rProto)) {
      hookedRenderers.add(rProto);
      attached = true;
      if (typeof rProto.render === 'function') {
        try { rProto.render = wrapRenderFn(rProto.render); } catch {}
      } else {
        try {
          Object.defineProperty(rProto, 'render', {
            configurable: true,
            enumerable: false,
            get() { return undefined; },
            set(fn) {
              Object.defineProperty(this, 'render', {
                value: wrapRenderFn(fn),
                writable: true,
                configurable: true,
                enumerable: true,
              });
            },
          });
        } catch {}
      }
    }

    // 2. Also hook Scene.prototype.onAfterRender so even a WebGLRenderer constructed before discoverThree() ran
    //    (e.g. an inline ESM module that didn't expose window.THREE) still triggers scene inspection on every render.
    const S = mod.Scene;
    const sProto = S && S.prototype;
    if (sProto && !hookedRenderers.has(sProto)) {
      hookedRenderers.add(sProto);
      attached = true;
      const origAfter = sProto.onAfterRender;
      const wrappedAfter = function (renderer, scene, camera) {
        if (typeof origAfter === 'function') origAfter.apply(this, arguments);
        if (this && this.isScene && scene === this) {
          onThreeRenderDone(renderer, scene, camera);
        }
      };
      wrappedAfter.__cvTextAudit = true;
      try { sProto.onAfterRender = wrappedAfter; } catch {}
    }

    if (attached) state.hookedThreeMods++;
    return attached;
  }

  // Trap window.THREE / window.THREE3 assignments so Three.js is hooked even during boot/init()
  function trapGlobal(name, extract) {
    if (window[name]) {
      attachThree(extract(window[name]));
      return;
    }
    let val;
    try {
      Object.defineProperty(window, name, {
        configurable: true,
        enumerable: true,
        get() { return val; },
        set(x) {
          val = x;
          try { attachThree(extract(x)); } catch {}
        },
      });
    } catch {}
  }
  trapGlobal('THREE', (x) => x);
  trapGlobal('THREE3', (x) => x && x.THREE);

  async function discoverThree() {
    attachThree(window.THREE);
    attachThree(window.THREE3 && window.THREE3.THREE);
    attachThree(window.T3 && window.T3.THREE);
    const urls = new Set();
    for (const sc of document.querySelectorAll('script[type="importmap"]')) {
      try {
        const map = JSON.parse(sc.textContent || '{}');
        if (map && map.imports) {
          if (map.imports.three) urls.add('three');
          for (const [k, v] of Object.entries(map.imports)) {
            if (k === 'three' || /three(?:\.module)?(?:\.min)?\.m?js/i.test(String(v))) {
              try { urls.add(new URL(v, document.baseURI).href); } catch {}
            }
          }
        }
      } catch {}
    }
    try {
      for (const e of performance.getEntriesByType('resource')) {
        if (/three(?:\.module)?(?:\.min)?\.m?js(?:[?#]|$)/i.test(e.name)) urls.add(e.name);
      }
    } catch {}
    for (const sc of document.querySelectorAll('script[type="module"]')) {
      const txt = sc.textContent || '';
      for (const m of txt.matchAll(/from\s+['"]([^'"]*three[^'"]*)['"]/g)) {
        if (m[1] === 'three') urls.add('three');
        else { try { urls.add(new URL(m[1], document.baseURI).href); } catch {} }
      }
    }
    for (const u of urls) {
      try { attachThree(await import(u)); } catch {}
    }
    return { hookedThreeMods: state.hookedThreeMods };
  }

  function collectCanvas2DRecords(info, getState) {
    const out = [];
    const root = info.root;
    if (!root) return out;
    const seenFrame = new Set();
    const canvases = root.querySelectorAll('canvas');
    for (const cv of canvases) {
      const cState = canvasMap.get(cv);
      if (!cState || !cState.entries.length) continue;
      const rect = elementStageRect(cv, info, getState);
      if (!rect) continue;
      const cw = cv.width || 1, ch = cv.height || 1;
      const cssW = cv.clientWidth || parseFloat(rect.st.cs.width) || cw;
      const cssH = cv.clientHeight || parseFloat(rect.st.cs.height) || ch;
      const elScaleY = matrixAxisScale(rect.st.mat, false);
      const stageScaleY = (cssH / ch) * elScaleY;
      const unrotated = Math.abs(rect.st.mat.b) < 1e-4 && Math.abs(rect.st.mat.c) < 1e-4;
      const cxMid = (rect.x0 + rect.x1) * 0.5;
      const cyMid = (rect.y0 + rect.y1) * 0.5;
      const target = domPath(cv, root);
      const [clipX0, clipY0, clipX1, clipY1] = rect.clip;

      for (const e of cState.entries) {
        let sx, sy;
        if (unrotated) {
          sx = rect.x0 + (e.cx / cw) * rect.w;
          sy = rect.y0 + (e.cy / ch) * rect.h;
        } else {
          const lx = (e.cx / cw - 0.5) * cssW;
          const ly = (e.cy / ch - 0.5) * cssH;
          const d0 = rect.st.mat.transformPoint(new DOMPoint(0, 0, 0, 1));
          const d1 = rect.st.mat.transformPoint(new DOMPoint(lx, ly, 0, 1));
          const w0 = Math.abs(d0.w) > 1e-6 ? d0.w : 1;
          const w1 = Math.abs(d1.w) > 1e-6 ? d1.w : 1;
          sx = cxMid + (d1.x / w1 - d0.x / w0);
          sy = cyMid + (d1.y / w1 - d0.y / w0);
        }
        // Approximate text box intersection with visible canvas clip
        const bx0 = rect.x0 + (e.bx0 / cw) * rect.w;
        const by0 = rect.y0 + (e.by0 / ch) * rect.h;
        const bx1 = rect.x0 + (e.bx1 / cw) * rect.w;
        const by1 = rect.y0 + (e.by1 / ch) * rect.h;
        if (unrotated && (bx1 < clipX0 - 2 || bx0 > clipX1 + 2 || by1 < clipY0 - 2 || by0 > clipY1 + 2)) {
          continue;
        }
        const fontPx = e.canvasFontPx * stageScaleY;
        const rx = +sx.toFixed(1), ry = +sy.toFixed(1), rf = +fontPx.toFixed(2);
        const dedup = `${e.method}|${e.text}|${rx}|${ry}|${rf}|${target}`;
        if (seenFrame.has(dedup)) continue;
        seenFrame.add(dedup);
        out.push({
          source: e.method,
          text: e.text,
          x: rx,
          y: ry,
          font_px: rf,
          target,
          _bx0: +bx0.toFixed(1),
          _bx1: +bx1.toFixed(1),
        });
      }
    }
    return out;
  }

  function collectDomRecords(info, getState) {
    const out = [];
    const root = info.root;
    if (!root) return out;

    function findBlockContainer(pEl) {
      let cur = pEl;
      while (cur && cur !== root && !(cur.dataset && cur.dataset.seg)) {
        if (cur.hasAttribute && cur.hasAttribute('data-read-id')) return cur;
        cur = cur.parentElement;
      }
      cur = pEl;
      while (cur && cur.parentElement && cur.parentElement !== root && !(cur.parentElement.dataset && cur.parentElement.dataset.seg)) {
        const st = getState(cur);
        const cs = st.cs || getComputedStyle(cur);
        const disp = cs.display || '';
        const pos = cs.position || '';
        const isInline = disp.startsWith('inline') || disp === 'contents' || disp.startsWith('ruby');
        const isAbs = pos === 'absolute' || pos === 'fixed';
        if (isInline && !isAbs) cur = cur.parentElement;
        else break;
      }
      return cur;
    }

    function nodeFontPx(pEl, st) {
      const cs = st.cs;
      if (!cs) return null;
      const raw = parseFloat(cs.fontSize);
      if (!Number.isFinite(raw) || raw <= 0) return null;
      if (typeof SVGElement !== 'undefined' && pEl instanceof SVGElement && typeof pEl.getScreenCTM === 'function') {
        try {
          const ctm = pEl.getScreenCTM();
          if (ctm) return raw * (Math.hypot(ctm.c, ctm.d) / (info.sy || 1));
        } catch {}
      }
      const vert = cs.writingMode && cs.writingMode.startsWith('vertical');
      return raw * matrixAxisScale(st.mat, vert);
    }

    const groups = new Map();
    const range = document.createRange();
    const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
    let node;
    while ((node = walker.nextNode())) {
      if (node.nodeType === Node.ELEMENT_NODE) {
        if (node.tagName === 'BR') {
          const pEl = node.parentElement;
          if (pEl) {
            const blkEl = findBlockContainer(pEl);
            const g = groups.get(blkEl);
            if (g) g.parts.push(' ');
          }
        }
        continue;
      }
      const raw = node.nodeValue;
      if (!raw) continue;
      const pEl = node.parentElement;
      if (!pEl || SKIP_TAGS.has(pEl.tagName)) continue;
      const st = getState(pEl);
      if (st.displayNone || !st.visible || st.skip || st.opacity < OPACITY_MIN) continue;
      const blkEl = findBlockContainer(pEl);
      const blkSt = getState(blkEl);
      if (blkSt.skip || blkSt.displayNone) continue;

      let g = groups.get(blkEl);
      if (!g) {
        g = {
          target: domPath(blkEl, root),
          parts: [],
          hasNonSpace: false,
          minFontPx: Infinity,
          x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity,
          cx0: -Infinity, cy0: -Infinity, cx1: Infinity, cy1: Infinity,
        };
        groups.set(blkEl, g);
      }
      g.parts.push(raw);
      if (/\S/u.test(raw)) {
        range.selectNodeContents(node);
        const r = range.getBoundingClientRect();
        if (r.width > 0.1 && r.height > 0.1) {
          g.hasNonSpace = true;
          const fpx = nodeFontPx(pEl, st);
          if (fpx != null && Number.isFinite(fpx) && fpx < g.minFontPx) g.minFontPx = fpx;
          const x0 = (r.left - info.sr.left) / info.sx;
          const y0 = (r.top - info.sr.top) / info.sy;
          const x1 = (r.right - info.sr.left) / info.sx;
          const y1 = (r.bottom - info.sr.top) / info.sy;
          if (x0 < g.x0) g.x0 = x0;
          if (y0 < g.y0) g.y0 = y0;
          if (x1 > g.x1) g.x1 = x1;
          if (y1 > g.y1) g.y1 = y1;
          const [cx0, cy0, cx1, cy1] = st.childClip;
          if (cx0 > g.cx0) g.cx0 = cx0;
          if (cy0 > g.cy0) g.cy0 = cy0;
          if (cx1 < g.cx1) g.cx1 = cx1;
          if (cy1 < g.cy1) g.cy1 = cy1;
        }
      }
    }

    for (const g of groups.values()) {
      const text = normText(g.parts.join(''));
      if (!text || !g.hasNonSpace) continue;
      const ix0 = Math.max(g.x0, g.cx0), iy0 = Math.max(g.y0, g.cy0);
      const ix1 = Math.min(g.x1, g.cx1), iy1 = Math.min(g.y1, g.cy1);
      if (!(ix1 > ix0 + 0.5 && iy1 > iy0 + 0.5)) continue;
      out.push({
        source: 'DOM',
        text,
        x: +g.x0.toFixed(1),
        y: +g.y0.toFixed(1),
        font_px: Number.isFinite(g.minFontPx) ? +g.minFontPx.toFixed(2) : null,
        target: g.target,
      });
    }
    return out;
  }

  function collectFallbackThreeRecords(info, getState) {
    // 1. Re-inspect any static Three.js scene that rendered in init() but did not re-render on this seek
    // 2. Fall back to texImage2D uploads ONLY for visible WebGL canvases where WebGLRenderer.render was never seen
    const root = info.root;
    if (!root) return;
    const canvases = root.querySelectorAll('canvas');
    for (const cv of canvases) {
      if (state.frameRenderedGlCanvases.has(cv)) continue;
      const rect = elementStageRect(cv, info, getState);
      if (!rect) continue;
      const lastList = glLastScenes.get(cv);
      if (lastList && lastList.length) {
        for (const it of lastList) inspectThreeScene(it.renderer, it.scene, it.camera, info, getState);
        continue;
      }
      const uploads = glTexUploads.get(cv);
      if (!uploads || !uploads.size) continue;
      const target = domPath(cv, root);
      for (const srcCv of uploads) {
        const cState = canvasMap.get(srcCv);
        if (!cState || !cState.entries.length) continue;
        const cw = srcCv.width || 1, ch = srcCv.height || 1;
        for (const e of cState.entries) {
          const key = `tex2d|${target}|${e.seq}`;
          if (state.frameThreeSeen.has(key)) continue;
          state.frameThreeSeen.add(key);
          state.frameThreeRecords.push({
            source: 'CanvasTexture',
            text: e.text,
            x: +(rect.x0 + (e.cx / cw) * rect.w).toFixed(1),
            y: +(rect.y0 + (e.cy / ch) * rect.h).toFixed(1),
            font_px: +(e.canvasFontPx * (rect.h / ch)).toFixed(2),
            tex_font_px: +e.canvasFontPx.toFixed(2),
            target: `${target}(texImage2D)`,
            _bx0: +(rect.x0 + (e.bx0 / cw) * rect.w).toFixed(1),
            _bx1: +(rect.x0 + (e.bx1 / cw) * rect.w).toFixed(1),
          });
        }
      }
    }
  }

  function seekPage(frame, fps) {
    const t = (frame + 0.5) / fps;
    const T = window.T3 || (typeof T3 !== 'undefined' ? T3 : null);
    const cv = window.__cv || window.__qcrv;
    if (cv && typeof cv.seek === 'function' && T && typeof T.seek === 'function') {
      cv.seek(t);
      return;
    }
    if (T && typeof T.seek === 'function') {
      T.seek(t);
      return;
    }
    if (typeof window.renderAt === 'function') {
      window.renderAt(frame, t);
      return;
    }
    if (typeof window.__go === 'function') {
      window.__go(frame);
    }
  }

  function stepBatch(frames, fps) {
    const out = [];
    for (const f of frames) {
      state.curFrame = f;
      state.frameThreeRecords = [];
      state.frameThreeSeen = new Set();
      state.frameRenderedGlCanvases = new Set();
      state.frameGlBlits = new Map();
      state.capturing = true;
      try {
        seekPage(f, fps);
      } finally {
        state.capturing = false;
      }
      const info = stageInfo();
      const getState = makeDomStateGetter(info);
      collectFallbackThreeRecords(info, getState);
      const canvasRecs = collectCanvas2DRecords(info, getState);
      const domRecs = collectDomRecords(info, getState);
      const records = [];
      for (const r of canvasRecs) records.push(Object.assign({ frame: f }, r));
      for (const r of state.frameThreeRecords) records.push(Object.assign({ frame: f }, r));
      for (const r of domRecs) records.push(Object.assign({ frame: f }, r));
      out.push({ frame: f, records });
    }
    return { batch: out, hookErrors: state.hookErrors.splice(0) };
  }

  window.__cvTextAudit = {
    discoverThree,
    stepBatch,
  };
}

// ============================================================================
// Reporting & Export Helpers
// ============================================================================
function csvEscape(v) {
  const s = v == null ? '' : String(v);
  if (/[",\r\n]/.test(s)) return `"${s.replace(/"/g, '""')}"`;
  return s;
}

function mdEscape(v) {
  return String(v ?? '').replace(/\|/g, '\\|').replace(/\r?\n/g, ' ');
}

function buildMergedLineRecords(rawRecords) {
  const buckets = new Map();
  for (const r of rawRecords) {
    if (r.source !== 'fillText' && r.source !== 'strokeText' && r.source !== 'CanvasTexture') continue;
    const key = `${r.frame}|${r.source}|${r.target}`;
    let list = buckets.get(key);
    if (!list) { list = []; buckets.set(key, list); }
    list.push(r);
  }

  const merged = [];
  for (const list of buckets.values()) {
    if (list.length < 2) continue;
    // Cluster into same-baseline bands: |y_a - y_b| <= 0.5 * max(fontPx_a, fontPx_b)
    const byY = list.slice().sort((a, b) => a.y - b.y || ((a._bx0 ?? a.x) - (b._bx0 ?? b.x)));
    const bands = [];
    for (const item of byY) {
      const fpx = item.font_px != null && item.font_px > 0 ? item.font_px : 10;
      let placed = false;
      for (const band of bands) {
        const tol = 0.5 * Math.max(band.maxFontPx, fpx);
        if (Math.abs(item.y - band.meanY) <= tol + 1e-6) {
          band.items.push(item);
          band.sumY += item.y;
          band.meanY = band.sumY / band.items.length;
          if (fpx > band.maxFontPx) band.maxFontPx = fpx;
          placed = true;
          break;
        }
      }
      if (!placed) {
        bands.push({ items: [item], sumY: item.y, meanY: item.y, maxFontPx: fpx });
      }
    }

    for (const band of bands) {
      if (band.items.length < 2) continue;
      // Sort ascending by left edge (_bx0) / draw x
      const sorted = band.items.slice().sort((a, b) => ((a._bx0 ?? a.x) - (b._bx0 ?? b.x)) || (a.x - b.x));
      // Split into horizontally adjacent runs (separate distant columns on the same baseline)
      const runs = [[sorted[0]]];
      for (let i = 1; i < sorted.length; i++) {
        const cur = sorted[i];
        const run = runs[runs.length - 1];
        const prev = run[run.length - 1];
        const maxF = Math.max(prev.font_px || 10, cur.font_px || 10);
        const gap = (cur._bx0 != null && prev._bx1 != null)
          ? (cur._bx0 - prev._bx1)
          : (cur.x - prev.x - (prev.font_px || 10) * prev.text.length * 0.6);
        if (gap <= 2.0 * maxF) {
          run.push(cur);
        } else {
          runs.push([cur]);
        }
      }

      for (const run of runs) {
        if (run.length < 2) continue;
        let joined = run[0].text;
        for (let k = 1; k < run.length; k++) {
          const prev = run[k - 1];
          const cur = run[k];
          const maxF = Math.max(prev.font_px || 10, cur.font_px || 10);
          const gap = (cur._bx0 != null && prev._bx1 != null) ? (cur._bx0 - prev._bx1) : 0;
          const tight = gap <= 0.25 * maxF || (prev.text.length === 1 && cur.text.length === 1 && gap <= 1.5 * maxF);
          joined += (tight ? '' : ' ') + cur.text;
        }
        const mergedText = normalizeText(joined);
        if (!mergedText) continue;
        const fontVals = run.map((r) => r.font_px).filter((v) => v != null && Number.isFinite(v));
        const minFont = fontVals.length ? Math.min(...fontVals) : null;
        merged.push({
          frame: run[0].frame,
          source: run[0].source,
          text: mergedText,
          x: run[0].x,
          y: +(run.reduce((s, r) => s + r.y, 0) / run.length).toFixed(1),
          font_px: minFont != null ? +minFont.toFixed(2) : null,
          target: run[0].target,
          merged: true,
          merged_count: run.length,
          _parts: run,
        });
      }
    }
  }
  return merged;
}

function groupByKey(items) {
  const map = new Map();
  for (const r of items) {
    const key = `${r.source}|${r.merged ? 'merged' : 'raw'}|${r.text}|${r.target}`;
    let g = map.get(key);
    if (!g) {
      g = {
        source: r.source,
        merged: !!r.merged,
        mergedCount: r.merged_count || 0,
        text: r.text,
        target: r.target,
        frames: [],
        sampleX: r.x,
        sampleY: r.y,
        minFontPx: r.font_px != null ? r.font_px : Infinity,
        maxFontPx: r.font_px != null ? r.font_px : -Infinity,
        bannedMatched: new Set(),
      };
      map.set(key, g);
    }
    g.frames.push(r.frame);
    if (r.font_px != null) {
      if (r.font_px < g.minFontPx) g.minFontPx = r.font_px;
      if (r.font_px > g.maxFontPx) g.maxFontPx = r.font_px;
    }
    for (const m of r.banned_matched || []) g.bannedMatched.add(m);
  }
  return [...map.values()];
}

function writeCsv(outPath, records) {
  const lines = ['frame,source,merged,text,x,y,font_px,target,violations'];
  for (const r of records) {
    const vTags = [];
    if (r.out_of_sheet) vTags.push('OUT_OF_SHEET');
    if (r.banned_matched && r.banned_matched.length) vTags.push(`BANNED(${r.banned_matched.join(';')})`);
    if (r.too_small) vTags.push(`TOO_SMALL(<${cli.minPx}px)`);
    lines.push([
      r.frame,
      r.source,
      r.merged ? `line(${r.merged_count})` : '',
      r.text,
      r.x,
      r.y,
      r.font_px != null ? r.font_px : '',
      r.target,
      vTags.join('|') || 'OK',
    ].map(csvEscape).join(','));
  }
  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, lines.join('\n') + '\n', 'utf8');
}

function writeMarkdown(outPath, report) {
  const lines = [];
  lines.push(`# Text Audit Report — ${path.basename(report.page)}`);
  lines.push('');
  lines.push(`- Page: \`${report.page}\``);
  lines.push(`- Frames: ${report.frames.length} (${frameRuns(report.frames)}) @ ${report.fps} fps`);
  lines.push(`- Type sheet: ${report.options.type_sheet ? `\`${report.options.type_sheet}\` (${report.options.type_sheet_format}, ${report.options.type_sheet_count} entries)` : 'none'}`);
  lines.push(`- Banned terms: ${report.options.banned.length ? report.options.banned.join(', ') : 'none'}`);
  lines.push(`- Min font size: ${report.options.min_px} px (1080p stage)`);
  lines.push(`- Captured: ${report.summary.raw_records} raw record(s) + ${report.summary.merged_lines} merged line(s) — fillText: ${report.summary.by_source.fillText}, strokeText: ${report.summary.by_source.strokeText}, CanvasTexture: ${report.summary.by_source.CanvasTexture}, DOM: ${report.summary.by_source.DOM}`);
  lines.push(`- Violations: ${report.summary.violations.out_of_sheet} out-of-sheet, ${report.summary.violations.banned} banned, ${report.summary.violations.too_small} too-small`);
  lines.push(`- Exit code: \`${report.exit_code}\``);
  lines.push('');

  const addViolSection = (title, items) => {
    lines.push(`## ${title} (${items.length} record(s))`);
    lines.push('');
    if (!items.length) {
      lines.push('None.');
      lines.push('');
      return;
    }
    lines.push('| 帧范围 | 来源 | 字 | 位置 (x, y) | 字号 (px) | 目标 | 说明 |');
    lines.push('|---|---|---|---|---|---|---|');
    for (const g of groupByKey(items)) {
      const fpx = Number.isFinite(g.minFontPx)
        ? (g.minFontPx === g.maxFontPx ? `${g.minFontPx}` : `${g.minFontPx}–${g.maxFontPx}`)
        : 'n/a';
      const srcCol = g.merged ? `${g.source} (merged×${g.mergedCount})` : g.source;
      const note = g.bannedMatched.size ? `banned: ${[...g.bannedMatched].join(', ')}` : '';
      lines.push(`| ${frameRuns(g.frames)} | ${srcCol} | ${mdEscape(g.text)} | (${g.sampleX}, ${g.sampleY}) | ${fpx} | ${mdEscape(g.target)} | ${mdEscape(note)} |`);
    }
    lines.push('');
  };

  addViolSection('表外字 (Out-of-Sheet)', report.violations.out_of_sheet);
  addViolSection('禁词 (Banned)', report.violations.banned);
  addViolSection(`过小字 (< ${report.options.min_px} px)`, report.violations.too_small);

  lines.push('## 全量逐帧清单 (All Captured Records)');
  lines.push('');
  lines.push('| 帧 | 来源 | 字 | 位置 (x, y) | 字号 (px) | 目标 | 状态 |');
  lines.push('|---|---|---|---|---|---|---|');
  for (const r of report.records) {
    const tags = [];
    if (r.merged) tags.push(`合成行×${r.merged_count}`);
    if (r.out_of_sheet) tags.push('表外字');
    if (r.banned_matched && r.banned_matched.length) tags.push(`禁词:${r.banned_matched.join(',')}`);
    if (r.too_small) tags.push(`<${report.options.min_px}px`);
    lines.push(`| f${r.frame} | ${r.source} | ${mdEscape(r.text)} | (${r.x}, ${r.y}) | ${r.font_px != null ? r.font_px : 'n/a'} | ${mdEscape(r.target)} | ${tags.length ? mdEscape(tags.join('; ')) : 'OK'} |`);
  }
  lines.push('');

  fs.mkdirSync(path.dirname(outPath), { recursive: true });
  fs.writeFileSync(outPath, lines.join('\n'), 'utf8');
}

// ============================================================================
// Main CDP Runner (reusing scripts/_cdp.mjs without modifying it)
// ============================================================================
const bootDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chiaki-textaudit-boot-'));
const bootFile = path.join(bootDir, 'boot.html');
fs.writeFileSync(
  bootFile,
  '<!doctype html><html><head><meta charset="utf-8"></head><body><script>window.T3={register(){}};window.T3_READY=true;</script></body></html>',
  'utf8'
);

let pg = null;
try {
  pg = await openPage(bootFile, { motion: false, settle: 0, cpu: cli.cpu });

  // Reset bootstrap diagnostics and install our pre-document hook before navigating to the target page
  pg.errors.length = 0;
  pg.renderErrors.length = 0;
  pg.renderLines.clear();

  await pg.send('Page.addScriptToEvaluateOnNewDocument', {
    source: `(${preDocumentHook})(${JSON.stringify({ opacityMin: cli.opacity })});`,
  });

  let normQuery = cli.query || '';
  if (normQuery) {
    if (normQuery.startsWith('?')) normQuery = '&' + normQuery.slice(1);
    else if (!normQuery.startsWith('&')) normQuery = '&' + normQuery;
  }
  const targetUrl = 'file:///' + path.resolve(cli.page).replace(/\\/g, '/') + '?still=1&bare=1' + normQuery;
  await pg.send('Page.navigate', { url: targetUrl });

  let ready = false;
  for (let i = 0; i < 300; i++) {
    const st = await pg.evaluate('({ ready: window.T3_READY === true, state: document.readyState, hasT3: !!(window.T3 || (typeof T3 !== "undefined" && T3)) })');
    if (st && st.state === 'complete' && (st.ready || (!st.hasT3 && i >= 10))) {
      ready = true;
      break;
    }
    await sleep(50);
  }
  if (!ready) {
    pg.errors.push('T3_READY never became true within 15 s: boot threw or a T3.hold() is stuck');
  }
  await pg.evaluate('Promise.all([...document.images].map(i=>i.complete?0:new Promise(r=>{i.addEventListener("load",r);i.addEventListener("error",r);}))).then(()=>document.fonts.ready).then(()=>1)');
  if (cli.settle > 0) await sleep(cli.settle);
  await pg.drain();

  await pg.evaluate('window.__cvTextAudit ? window.__cvTextAudit.discoverThree() : { hookedThreeMods: 0 }');

  const meta = await pg.evaluate('(() => { const T = window.T3 || (typeof T3 !== "undefined" ? T3 : null); const C = window.T3_CONFIG || {}; return { fps: (T && T.FPS) || C.fps || 24, t0: (T && T.T0 != null) ? T.T0 : (C.start != null ? C.start : 0), t1: (T && T.T1 != null) ? T.T1 : (C.end != null ? C.end : 1) }; })()');
  const fps = cli.fps !== null ? cli.fps : (meta && meta.fps ? meta.fps : 24);

  let frames;
  if (parsedExplicitFrames) {
    frames = parsedExplicitFrames;
  } else {
    const fromS = cli.from !== null ? cli.from : (meta ? meta.t0 : 0);
    const toS = cli.to !== null ? cli.to : (meta ? meta.t1 : 1);
    const F0 = Math.round(fromS * fps);
    const F1 = Math.round(toS * fps) - 1;
    if (!Number.isFinite(F0) || !Number.isFinite(F1) || F1 < F0) {
      throw new Error(`invalid frame range ${fromS}..${toS}s at ${fps} fps (frames ${F0}..${F1})`);
    }
    frames = [];
    for (let f = F0; f <= F1; f += cli.step) frames.push(f);
  }

  const allRecords = [];
  const hookErrors = [];
  const CHUNK = 60;
  for (let i = 0; i < frames.length; i += CHUNK) {
    const slice = frames.slice(i, i + CHUNK);
    const res = await pg.evaluate(`window.__cvTextAudit.stepBatch(${JSON.stringify(slice)}, ${fps})`, 60000);
    await pg.drain();
    if (!res || !Array.isArray(res.batch)) {
      throw new Error('text_audit page collector returned invalid batch');
    }
    for (const hErr of res.hookErrors || []) hookErrors.push(hErr);
    for (const { records } of res.batch) {
      for (const r of records) allRecords.push(r);
    }
  }

  const gl = await pg.glState();
  const rep = errorReport([{
    errors: [...pg.errors, ...hookErrors],
    renderErrors: pg.renderErrors,
    renderLines: pg.renderLines,
    ready,
  }]);
  await pg.close();
  pg = null;
  fs.rmSync(bootDir, { recursive: true, force: true });

  // Build same-baseline merged line records (preserving all raw single-draw records)
  const rawRecords = allRecords.slice();
  const mergedLines = buildMergedLineRecords(rawRecords);
  if (typeSheet) {
    for (const m of mergedLines) {
      if (typeSheet.set.has(m.text)) {
        for (const p of m._parts) p._coveredBySheetLine = true;
      } else if (m._parts.every((p) => typeSheet.set.has(p.text))) {
        m._partsAllInSheet = true;
      }
    }
  }
  for (const m of mergedLines) allRecords.push(m);

  // Audit every captured record (raw + merged lines) against --type-sheet, --banned, and --min-px
  const bySource = { fillText: 0, strokeText: 0, CanvasTexture: 0, DOM: 0 };
  const uniqueTexts = new Set();
  const outOfSheet = [];
  const bannedHits = [];
  const tooSmall = [];

  for (const r of allRecords) {
    if (!r.merged && r.source in bySource) bySource[r.source]++;
    uniqueTexts.add(r.text);

    let isOut = false;
    if (typeSheet) {
      if (r.merged) {
        isOut = !typeSheet.set.has(r.text) && !r._partsAllInSheet;
      } else {
        isOut = !typeSheet.set.has(r.text) && !r._coveredBySheetLine;
      }
    }
    const lower = r.text.toLowerCase();
    const matched = [];
    for (const bt of bannedTerms) {
      if (lower.includes(bt.lower)) matched.push(bt.raw);
    }
    const isSmall = !r.merged && cli.minPx > 0 && r.font_px != null && r.font_px + 1e-3 < cli.minPx;

    delete r._bx0;
    delete r._bx1;
    delete r._parts;
    delete r._coveredBySheetLine;
    delete r._partsAllInSheet;

    r.out_of_sheet = isOut;
    r.banned_matched = matched;
    r.too_small = isSmall;

    if (isOut) outOfSheet.push(r);
    if (matched.length) bannedHits.push(r);
    if (isSmall) tooSmall.push(r);
  }

  const hasGlLoss = !!(gl && gl.lost > 0);
  const isEmptyCapture = rawRecords.length === 0 && !cli.allowEmpty;
  const hasRuntimeErr = rep.count > 0 || hasGlLoss;
  const hasViolations = outOfSheet.length > 0 || bannedHits.length > 0 || tooSmall.length > 0;
  const exitCode = (hasRuntimeErr || isEmptyCapture) ? 1 : (hasViolations ? 2 : 0);

  const violRecordCount = allRecords.filter((r) => r.out_of_sheet || r.banned_matched.length || r.too_small).length;
  const report = {
    page: path.resolve(cli.page),
    fps,
    frames,
    options: {
      type_sheet: typeSheet ? typeSheet.file : null,
      type_sheet_format: typeSheet ? typeSheet.format : null,
      type_sheet_count: typeSheet ? typeSheet.lines.length : 0,
      banned: bannedTerms.map((b) => b.raw),
      min_px: cli.minPx,
      allow_empty: cli.allowEmpty,
      query: cli.query,
      opacity: cli.opacity,
    },
    summary: {
      raw_records: rawRecords.length,
      merged_lines: mergedLines.length,
      total_records: allRecords.length,
      by_source: bySource,
      unique_texts: uniqueTexts.size,
      empty_capture: isEmptyCapture,
      violations: {
        out_of_sheet: outOfSheet.length,
        banned: bannedHits.length,
        too_small: tooSmall.length,
        total_records: violRecordCount,
      },
    },
    exit_code: exitCode,
    records: allRecords,
    violations: {
      out_of_sheet: outOfSheet,
      banned: bannedHits,
      too_small: tooSmall,
    },
    errors: {
      render: rep.render,
      page: rep.page,
      gl_lost: gl ? gl.lost : 0,
      empty_capture: isEmptyCapture,
    },
  };

  if (cli.out) {
    const absOut = path.resolve(cli.out);
    const ext = path.extname(absOut).toLowerCase();
    if (ext === '.json') {
      fs.mkdirSync(path.dirname(absOut), { recursive: true });
      fs.writeFileSync(absOut, JSON.stringify(report, null, 2) + '\n', 'utf8');
    } else if (ext === '.csv') {
      writeCsv(absOut, allRecords);
    } else {
      writeMarkdown(absOut, report);
    }
  }
  if (cli.json) {
    const absJson = path.resolve(cli.json);
    fs.mkdirSync(path.dirname(absJson), { recursive: true });
    fs.writeFileSync(absJson, JSON.stringify(report, null, 2) + '\n', 'utf8');
  }

  // Console report
  reportLines(rep).forEach((l) => console.error(l));
  if (hasGlLoss) {
    const sz = gl.last && (gl.last.width || gl.last.height) ? ` (${gl.last.width}x${gl.last.height})` : '';
    console.error(`text_audit: WebGL context lost (${gl.lost} passive loss(es)${sz})`);
  }

  const sheetTag = typeSheet ? `${path.basename(typeSheet.file)}[${typeSheet.format}:${typeSheet.lines.length}]` : 'none';
  console.log(
    `text_audit: ${path.basename(cli.page)}  ${frames.length} frame(s) (${frameRuns(frames)}) @ ${fps} fps  ` +
    `[min-px=${cli.minPx} type-sheet=${sheetTag} banned=${bannedTerms.length}${cli.allowEmpty ? ' allow-empty' : ''}]`
  );
  console.log(
    `  captured: ${rawRecords.length} raw record(s) + ${mergedLines.length} merged line(s) ` +
    `(fillText=${bySource.fillText}, strokeText=${bySource.strokeText}, CanvasTexture=${bySource.CanvasTexture}, DOM=${bySource.DOM}), ` +
    `${uniqueTexts.size} unique string(s)`
  );

  if (isEmptyCapture) {
    console.error('text_audit: 0 text records captured (钩子可能未挂上或页面无上屏字；若确认应为空请加 --allow-empty) -> exit 1');
    process.exit(1);
  }

  const printGroup = (heading, list, extraFn) => {
    if (!list.length) return;
    const grouped = groupByKey(list);
    console.log(`  ${heading} (${list.length} record(s), ${grouped.length} item(s)):`);
    for (const g of grouped) {
      const fpx = Number.isFinite(g.minFontPx)
        ? (g.minFontPx === g.maxFontPx ? `${g.minFontPx}px` : `${g.minFontPx}–${g.maxFontPx}px`)
        : 'n/a';
      const srcTag = g.merged ? `${g.source}(line×${g.mergedCount})` : g.source;
      const extra = extraFn ? extraFn(g) : '';
      console.log(
        `    ${frameRuns(g.frames).padEnd(12)} ${srcTag.padEnd(18)} (${g.sampleX}, ${g.sampleY})  ${fpx.padStart(9)}  "${g.text}"  [${g.target}]${extra}`
      );
    }
  };

  printGroup('OUT-OF-SHEET', outOfSheet);
  printGroup('BANNED', bannedHits, (g) => `  matched=[${[...g.bannedMatched].join(', ')}]`);
  printGroup(`TOO SMALL (< ${cli.minPx}px)`, tooSmall);

  if (cli.out) console.log(`  wrote -> ${path.resolve(cli.out)}`);
  if (cli.json) console.log(`  json  -> ${path.resolve(cli.json)}`);
  console.log(
    `text_audit: ${outOfSheet.length} out-of-sheet, ${bannedHits.length} banned, ${tooSmall.length} too-small` +
    `${hasRuntimeErr ? `, ${rep.count + (hasGlLoss ? 1 : 0)} error(s)` : ''} -> exit ${exitCode}`
  );
  process.exit(exitCode);
} catch (err) {
  if (pg) { try { await pg.close(); } catch {} }
  try { fs.rmSync(bootDir, { recursive: true, force: true }); } catch {}
  console.error('text_audit error:', err?.message || err);
  process.exit(1);
}
