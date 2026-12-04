// Native-resolution checker (F.4): verifies that at a target capture scale (e.g. 2K at 4/3),
// every visible <canvas> inside #stage has a backing-store pixel ratio >= --scale (unless exempted
// by --allow), inventories visible <img> elements, and measures per-frame PSNR between the --scale
// capture and the 1x capture bilinearly upscaled via ffmpeg (PSNR >= 60 dB -> flagged "整帧等于放大").
//
// Always run through scripts/run_queue.py web (except --self-test / --help, which need no Chrome):
//   python -I -B -X utf8 scripts/run_queue.py web --lane agy -- node scripts/native_check.mjs \
//     <index.html> "<frames>" [--scale 1.3333333] [--query "&x=1"] [--allow "<seg|cls>"] \
//     [--fps 24] [--json out.json] [--cpu] [--settle 1200]
//   node scripts/native_check.mjs --self-test
//
// Two-pass capture (one Chrome instance open at a time):
//   Pass 1 (1x baseline): strips any rs= from --query so the page boots at RS = 1; captures 1x PNGs.
//   Pass 2 (scaled pass): passes withRsQuery(query, scale) so the page boots at RS = scale (unless
//     --query already carries rs=); per frame captures --scale PNG, inventories visible <canvas> and
//     <img> inside #stage, upscales the matching 1x PNG with ffmpeg (scale=W:H:flags=bilinear,format=rgb24),
//     decodes the --scale PNG to rgb24, and computes RGB PSNR = 10 * log10(255^2 / mse) (Infinity; 999 in JSON
//     when identical). Frames with PSNR >= 60 dB are flagged upscaledFrame=true ("整帧等于放大").
//
// Canvas threshold (strict on both axes, no 1px tolerance):
//   A visible canvas (cw > 0 && ch > 0) is considered below --scale when:
//     (bw / cw) + 1e-9 < scale || (bh / ch) + 1e-9 < scale
//   engine.js snaps rs to Math.round(v * 1920) / 1920 (e.g. 1.3333333 -> exact 4/3), so both axes of
//   native canvases meet --scale without tolerance; 1px-short buffers (e.g. 2559x1440 or 2560x1439) fail.
//
// Page opt-in inspection:
//   Reads Boolean(window.T3_CONFIG && window.T3_CONFIG.rsAware === true) and window.T3 ? window.T3.RS : null,
//   prints a dedicated "page rsAware=..., T3.RS=..." line, and records top-level rsAware & t3Rs in --json.
//
// SVG <img> handling:
//   Vector images (.svg after stripping query/hash, or data:image/svg+xml) have no raster scale requirement
//   and are excluded from imgsBelowScale / IMG SUMMARY reporting (marked svg: true, belowScale: false in JSON).
//
// --allow matching rules (comma-separated and/or repeatable --allow):
//   - Each entry is "<seg|cls>" (pair mode) or "<pat>" (either mode: matches seg OR cls).
//   - In "<seg|cls>", BOTH seg and cls must match. Either side left empty or "*" matches any value;
//     a bare "|" (both sides empty) is ignored. On the cls side, "-" also matches an empty className.
//   - Atom matching: "*" matches anything; patterns containing "*" act as anchored globs (^...$);
//     plain patterns match exact value, CSS class token, prefix, or substring (case-sensitive).
//
// Exit codes:
//   0 = every visible canvas across all frames meets --scale or matches --allow (and no page/GL errors)
//   2 = one or more visible canvases are below --scale and not in --allow (listed per frame)
//   1 = CLI usage error, missing file, Chrome/ffmpeg failure, page/render errors, or passive WebGL loss
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { openPage, parseFrames, withRsQuery, findFfmpeg, errorReport, reportLines } from './_cdp.mjs';

export const STAGE_W = 1920;
export const STAGE_H = 1080;
export const DEFAULT_SCALE = 4 / 3;
export const UPSCALED_PSNR_DB = 60;
export const RATIO_EPS = 1e-9;

const PAGE_RS_JS = `(() => {
  const cfg = window.T3_CONFIG;
  const eng = window.T3 || (typeof T3 !== 'undefined' ? T3 : null);
  const rsAware = Boolean(cfg && cfg.rsAware === true);
  const t3Rs = eng && typeof eng.RS === 'number' && Number.isFinite(eng.RS) ? eng.RS : null;
  return { rsAware, t3Rs };
})()`;

const USAGE = [
  'usage: python -I -B -X utf8 scripts/run_queue.py web --lane agy -- node scripts/native_check.mjs',
  '         <index.html> "<frames>" [--scale 1.3333333] [--query "..."] [--allow "<seg|cls>"]',
  '         [--fps 24] [--json out.json] [--cpu] [--settle 1200] [--self-test]',
  '  --allow  comma-separated and/or repeatable; entry is <seg>, <cls>, or <seg|cls>',
  '           (plain = exact/prefix/substring, * = glob, empty side = wildcard, cls "-" = empty className)',
  '  exit:    0 = all visible canvases >= --scale or allowed; 2 = below-scale unallowed canvas(es); 1 = error',
].join('\n');

const CENSUS_JS = `(() => {
  const st = document.getElementById('stage') || document.body;
  if (!st) return { hasStage: false, cv: [], im: [], txt: 0, bg: 0 };
  const hasStage = !!document.getElementById('stage');
  const vis = (e) => {
    if (!e || e.nodeType !== 1) return false;
    for (let x = e; x && x !== st; x = x.parentElement) {
      const c = getComputedStyle(x);
      if (c.display === 'none' || c.visibility === 'hidden' || parseFloat(c.opacity) <= 0) return false;
    }
    const sc = getComputedStyle(st);
    if (sc.display === 'none' || sc.visibility === 'hidden' || parseFloat(sc.opacity) <= 0) return false;
    return true;
  };
  const segOf = (e) => {
    for (let x = e; x && x !== st; x = x.parentElement) {
      if (x.dataset && x.dataset.seg) return x.dataset.seg;
    }
    return (st.dataset && st.dataset.seg) ? st.dataset.seg : '?';
  };
  const srcName = (i) => {
    const raw = i.currentSrc || i.getAttribute('src') || i.src || '';
    if (!raw) return '';
    if (/^data:/i.test(raw)) {
      const comma = raw.indexOf(',');
      return raw.slice(0, Math.min(32, comma > 0 ? comma : 32)) + '...';
    }
    if (/^blob:/i.test(raw)) return 'blob:...';
    const clean = raw.split(/[?#]/)[0].replace(/\\\\/g, '/');
    const base = clean.split('/').pop() || clean;
    try { return decodeURIComponent(base); } catch { return base; }
  };
  const cv = [...st.querySelectorAll('canvas')]
    .filter(vis)
    .map((c) => {
      const r = c.getBoundingClientRect();
      const cw = Math.round(r.width);
      const ch = Math.round(r.height);
      return {
        seg: segOf(c),
        cls: typeof c.className === 'string' ? c.className.trim() : '',
        bw: c.width,
        bh: c.height,
        cw,
        ch,
      };
    })
    .filter((c) => c.cw > 0 && c.ch > 0);
  const im = [...st.querySelectorAll('img')]
    .filter(vis)
    .map((i) => {
      const r = i.getBoundingClientRect();
      const cw = Math.round(r.width);
      const ch = Math.round(r.height);
      return {
        seg: segOf(i),
        src: srcName(i),
        nw: i.naturalWidth,
        nh: i.naturalHeight,
        cw,
        ch,
      };
    })
    .filter((i) => i.cw > 0 && i.ch > 0);
  let txt = 0;
  const w = document.createTreeWalker(st, NodeFilter.SHOW_TEXT);
  while (w.nextNode()) {
    const n = w.currentNode;
    const s = n.textContent.trim();
    if (s && vis(n.parentElement)) txt += s.length;
  }
  let bg = 0;
  for (const e of st.querySelectorAll('*')) {
    if (vis(e) && getComputedStyle(e).backgroundImage.includes('url(')) bg++;
  }
  return { hasStage, cv, im, txt, bg };
})()`;

export function parseScale(raw) {
  const s = String(raw ?? '').trim();
  const frac = /^(\d+(?:\.\d+)?)\s*\/\s*(\d+(?:\.\d+)?)$/.exec(s);
  if (frac) {
    const num = Number(frac[1]);
    const den = Number(frac[2]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0 && num > 0) return num / den;
    return NaN;
  }
  const v = Number(s);
  return Number.isFinite(v) && v > 0 ? v : NaN;
}

/** Remove any lowercase rs= parameter from a URL query fragment (case-sensitive, matching engine.js) so Pass 1 opens at RS = 1. */
export function stripRsQuery(query) {
  const q = query == null ? '' : String(query);
  if (!q || !/(?:^|[?&])rs=/.test(q)) return q;
  const leadQ = q.startsWith('?');
  const parts = q.replace(/^[?&]+/, '').split('&').filter((p) => p && !/^rs=/.test(p));
  if (!parts.length) return '';
  return (leadQ ? '?' : '&') + parts.join('&');
}

function escapeRegex(s) {
  return s.replace(/[.+?^${}()|[\]\\]/g, '\\$&');
}

function compileAtom(pat) {
  const p = String(pat ?? '').trim();
  if (!p || p === '*') return () => true;
  if (p.includes('*')) {
    const re = new RegExp('^' + p.split('*').map(escapeRegex).join('.*') + '$');
    return (val) => re.test(val);
  }
  return (val) => val.length > 0 && val.includes(p);
}

/** Parse one or more --allow strings (comma-separated) into rule objects. */
export function parseAllow(allowArgs) {
  const list = Array.isArray(allowArgs) ? allowArgs : (allowArgs ? [allowArgs] : []);
  const rules = [];
  for (const chunk of list) {
    for (const rawItem of String(chunk ?? '').split(',')) {
      const item = rawItem.trim();
      if (!item) continue;
      const pipe = item.indexOf('|');
      if (pipe >= 0) {
        const segPat = item.slice(0, pipe).trim();
        const clsPat = item.slice(pipe + 1).trim();
        if (!segPat && !clsPat) continue;
        const matchSeg = compileAtom(segPat || '*');
        const matchClsRaw = compileAtom(clsPat || '*');
        const matchCls = (cls) => (clsPat === '-' && cls === '') || matchClsRaw(cls);
        rules.push({ raw: item, mode: 'pair', segPat, clsPat, test: (seg, cls) => matchSeg(seg) && matchCls(cls) });
      } else {
        const matchAny = compileAtom(item);
        const testCls = (cls) => (item === '-' && cls === '') || matchAny(cls);
        rules.push({ raw: item, mode: 'either', pat: item, test: (seg, cls) => matchAny(seg) || testCls(cls) });
      }
    }
  }
  return rules;
}

export function matchesAllow(canvas, rules) {
  if (!rules || !rules.length) return false;
  const seg = String(canvas?.seg ?? '');
  const cls = String(canvas?.cls ?? '').trim();
  return rules.some((r) => r.test(seg, cls));
}

/** Vector <img> check: .svg path (after stripping query/hash, case-insensitive) or data:image/svg+xml. */
export function isSvgImg(src) {
  const s = String(src ?? '').trim();
  if (!s) return false;
  if (/^data:image\/svg\+xml(?:[;,.\s]|$)/i.test(s)) return true;
  const clean = s.split(/[?#]/)[0];
  return /\.svg$/i.test(clean);
}

/** Strict both-axis scale check (no 1px tolerance): fails if width ratio OR height ratio is below scale. */
export function isCanvasBelowScale(bw, bh, cw, ch, scale) {
  if (!(cw > 0 && ch > 0)) return false;
  return (bw / cw) + RATIO_EPS < scale || (bh / ch) + RATIO_EPS < scale;
}

export function evaluateFrameCanvases(frame, canvases, scale, allowRules) {
  const evaluated = [];
  const violations = [];
  const allowedBelow = [];
  for (const c of canvases || []) {
    const cw = Math.max(0, Number(c.cw) || 0);
    const ch = Math.max(0, Number(c.ch) || 0);
    if (cw <= 0 || ch <= 0) continue;
    const bw = Number(c.bw) || 0;
    const bh = Number(c.bh) || 0;
    const ratio = bw / cw;
    const ratioY = bh / ch;
    const area = (cw * ch) / (STAGE_W * STAGE_H);
    const belowScale = isCanvasBelowScale(bw, bh, cw, ch, scale);
    const allowed = matchesAllow(c, allowRules);
    const rec = {
      seg: String(c.seg ?? '?'),
      cls: String(c.cls ?? '').trim(),
      bw,
      bh,
      cw,
      ch,
      ratio: +ratio.toFixed(6),
      ratioY: +ratioY.toFixed(6),
      area: +area.toFixed(6),
      belowScale,
      allowed,
    };
    evaluated.push(rec);
    if (belowScale) {
      const entry = { frame, ...rec };
      if (allowed) allowedBelow.push(entry);
      else violations.push(entry);
    }
  }
  return { evaluated, violations, allowedBelow };
}

export function evaluateFrameImgs(imgs, scale) {
  const out = [];
  for (const im of imgs || []) {
    const cw = Math.max(0, Number(im.cw) || 0);
    const ch = Math.max(0, Number(im.ch) || 0);
    if (cw <= 0 || ch <= 0) continue;
    const src = String(im.src ?? '');
    const svg = isSvgImg(src);
    const nw = Number(im.nw) || 0;
    const nh = Number(im.nh) || 0;
    const ratio = nw / cw;
    const ratioY = nh / ch;
    out.push({
      seg: String(im.seg ?? '?'),
      src,
      svg,
      nw,
      nh,
      cw,
      ch,
      ratio: +ratio.toFixed(6),
      ratioY: +ratioY.toFixed(6),
      belowScale: svg ? false : isCanvasBelowScale(nw, nh, cw, ch, scale),
    });
  }
  return out;
}

export function readPngSize(buf) {
  if (!Buffer.isBuffer(buf) || buf.length < 24) throw new Error('invalid PNG buffer (too short)');
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  if (!buf.subarray(0, 8).equals(sig) || buf.toString('ascii', 12, 16) !== 'IHDR') {
    throw new Error('invalid PNG signature or missing IHDR');
  }
  const w = buf.readUInt32BE(16);
  const h = buf.readUInt32BE(20);
  if (!(w > 0 && h > 0)) throw new Error(`invalid PNG dimensions: ${w}x${h}`);
  return { w, h };
}

/** Exact RGB24 PSNR: 10 * log10(255^2 / mse); returns Infinity when identical. */
export function computePsnrRgb24(bufA, bufB) {
  if (!Buffer.isBuffer(bufA) || !Buffer.isBuffer(bufB)) {
    throw new TypeError('computePsnrRgb24 expects two Buffers');
  }
  if (bufA.length !== bufB.length || bufA.length === 0) {
    throw new Error(`RGB24 buffer size mismatch: ${bufA.length} vs ${bufB.length}`);
  }
  let sumSq = 0;
  for (let i = 0; i < bufA.length; i++) {
    const d = bufA[i] - bufB[i];
    sumSq += d * d;
  }
  if (sumSq === 0) return Infinity;
  const mse = sumSq / bufA.length;
  return 10 * Math.log10((255 * 255) / mse);
}

export function psnrToJson(psnr) {
  return Number.isFinite(psnr) ? +psnr.toFixed(4) : 999;
}

export function decideExitCode({ violationsCount, pageErrorCount, glLostCount }) {
  if (pageErrorCount > 0 || glLostCount > 0) return 1;
  if (violationsCount > 0) return 2;
  return 0;
}

function decodePngToRgb24(ff, pngPath, targetW, targetH, upscaleBilinear) {
  const expected = targetW * targetH * 3;
  const vf = upscaleBilinear
    ? `scale=${targetW}:${targetH}:flags=bilinear,format=rgb24`
    : 'format=rgb24';
  const r = spawnSync(
    ff,
    ['-hide_banner', '-loglevel', 'error', '-i', pngPath, '-vf', vf, '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-'],
    { maxBuffer: expected + 4 * 1024 * 1024 }
  );
  if (r.error) throw new Error(`ffmpeg decode error (${pngPath}): ${r.error.message}`);
  if (r.status !== 0) {
    const msg = (r.stderr ? r.stderr.toString('utf8') : '').trim();
    throw new Error(`ffmpeg exited ${r.status} decoding ${pngPath}${msg ? ': ' + msg : ''}`);
  }
  if (!Buffer.isBuffer(r.stdout) || r.stdout.length !== expected) {
    throw new Error(`ffmpeg RGB24 size mismatch for ${pngPath}: got ${r.stdout?.length ?? 0}, expected ${expected}`);
  }
  return r.stdout;
}

function parseCli(argv) {
  const opts = {
    page: null,
    framesSpec: null,
    scale: DEFAULT_SCALE,
    scaleRaw: String(DEFAULT_SCALE),
    query: '',
    allowArgs: [],
    fps: 24,
    json: '',
    settle: 1200,
    cpu: null,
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
    else if (a === '--scale') {
      opts.scaleRaw = next();
      opts.scale = parseScale(opts.scaleRaw);
    } else if (a === '--query') opts.query = next();
    else if (a === '--allow') opts.allowArgs.push(next());
    else if (a === '--fps') opts.fps = parseFloat(next());
    else if (a === '--json') opts.json = next();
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

function summarizeImgs(frameRows) {
  const map = new Map();
  for (const row of frameRows) {
    for (const im of row.imgs) {
      if (im.svg) continue; // vector SVG images have no raster scale requirement
      const k = `${im.seg}|${im.src}|${im.nw}x${im.nh}`;
      let g = map.get(k);
      if (!g) {
        g = { seg: im.seg, src: im.src, nw: im.nw, nh: im.nh, frames: 0, minRatio: Infinity, maxCw: 0, belowFrames: 0 };
        map.set(k, g);
      }
      g.frames++;
      const minAxisRatio = Math.min(im.ratio, im.ratioY ?? im.ratio);
      if (minAxisRatio < g.minRatio) g.minRatio = minAxisRatio;
      if (im.cw > g.maxCw) g.maxCw = im.cw;
      if (im.belowScale) g.belowFrames++;
    }
  }
  return [...map.values()].map((g) => ({ ...g, minRatio: +g.minRatio.toFixed(4) }));
}

function formatRsVal(v) {
  if (v == null || !Number.isFinite(v)) return 'null';
  return Number.isInteger(v) ? String(v) : v.toFixed(7);
}

function runSelfTest() {
  // 1. Injected page scripts syntax validity
  assert.doesNotThrow(() => new Function(`return (${CENSUS_JS});`), 'CENSUS_JS syntax must be valid');
  assert.doesNotThrow(() => new Function(`return (${PAGE_RS_JS});`), 'PAGE_RS_JS syntax must be valid');

  // 2. stripRsQuery (case-sensitive, matching engine.js & withRsQuery) & parseScale
  assert.equal(stripRsQuery(''), '');
  assert.equal(stripRsQuery('&beats=1'), '&beats=1');
  assert.equal(stripRsQuery('&rs=1.3333333'), '');
  assert.equal(stripRsQuery('&beats=1&rs=2'), '&beats=1');
  assert.equal(stripRsQuery('&rs=2&beats=1'), '&beats=1');
  assert.equal(stripRsQuery('&a=1&rs=1.5&b=2'), '&a=1&b=2');
  assert.equal(stripRsQuery('&a=1&RS=1.5&b=2'), '&a=1&RS=1.5&b=2', 'uppercase RS= preserved (case-sensitive)');
  assert.equal(stripRsQuery('&bars=1&rs=2'), '&bars=1');
  assert.equal(stripRsQuery('?rs=2&x=1'), '?x=1');
  assert.ok(Math.abs(parseScale('4/3') - 4 / 3) < 1e-12);
  assert.ok(Math.abs(parseScale('1.3333333') - 1.3333333) < 1e-12);
  assert.ok(Number.isNaN(parseScale('0')));
  assert.ok(Number.isNaN(parseScale('-1')));
  assert.ok(Number.isNaN(parseScale('abc')));

  // 3. --allow parsing and matching
  const rules = parseAllow(['opening,panel_*|glow*,|soft-blur,legacy|-', 'solo_seg|', '|']);
  assert.equal(rules.length, 5, 'bare "|" ignored');
  assert.equal(matchesAllow({ seg: 'opening', cls: 'main' }, rules), true, 'plain seg match');
  assert.equal(matchesAllow({ seg: 'main', cls: 'fx opening-bg' }, rules), true, 'plain substring match on cls');
  assert.equal(matchesAllow({ seg: 'panel_main', cls: 'glow-1x' }, rules), true, 'glob pair match');
  assert.equal(matchesAllow({ seg: 'panel_main', cls: 'sharp' }, rules), false, 'glob pair cls mismatch');
  assert.equal(matchesAllow({ seg: 'other', cls: 'glow-1x' }, rules), false, 'glob pair seg mismatch');
  assert.equal(matchesAllow({ seg: 'any', cls: 'layer soft-blur' }, rules), true, 'empty seg wildcard in pair');
  assert.equal(matchesAllow({ seg: 'soft-blur', cls: 'sharp' }, rules), false, 'pair |cls does not match seg');
  assert.equal(matchesAllow({ seg: 'legacy', cls: '' }, rules), true, 'pair seg|- matches empty className');
  assert.equal(matchesAllow({ seg: 'legacy', cls: 'named' }, rules), false, 'pair seg|- does not match non-empty cls');
  assert.equal(matchesAllow({ seg: 'solo_seg', cls: 'anything' }, rules), true, 'pair seg| matches any cls');
  assert.equal(matchesAllow({ seg: 'other', cls: 'solo_seg' }, rules), false, 'pair seg| does not match cls');

  // 4. Canvas below-scale threshold (strict on both width & height, no 1px tolerance)
  assert.equal(isCanvasBelowScale(2560, 1440, 1920, 1080, 4 / 3), false, 'exact 2K native passes vs 4/3');
  assert.equal(isCanvasBelowScale(2560, 1440, 1920, 1080, 1.3333333), false, 'exact 2K native passes vs 1.3333333');
  assert.equal(isCanvasBelowScale(160, 160, 120, 120, 4 / 3), false, 'exact 160/120 = 4/3 passes');
  assert.equal(isCanvasBelowScale(1920, 1080, 1920, 1080, 4 / 3), true, 'full-stage 1x fails');
  assert.equal(isCanvasBelowScale(2559, 1440, 1920, 1080, 4 / 3), true, '2559x1440 (width 1px short) fails strictly');
  assert.equal(isCanvasBelowScale(2559, 1440, 1920, 1080, 1.3333333), true, '2559x1440 fails vs 1.3333333');
  assert.equal(isCanvasBelowScale(2560, 1439, 1920, 1080, 4 / 3), true, '2560x1439 (height 1px short) fails strictly');
  assert.equal(isCanvasBelowScale(2560, 1439, 1920, 1080, 1.3333333), true, '2560x1439 fails vs 1.3333333');
  assert.equal(isCanvasBelowScale(2560, 1080, 1920, 1080, 4 / 3), true, 'width ok but height 1x fails');
  assert.equal(isCanvasBelowScale(1920, 1440, 1920, 1080, 4 / 3), true, 'height ok but width 1x fails');
  assert.equal(isCanvasBelowScale(133, 133, 100, 100, 4 / 3), true, '133/100=1.33 < 4/3 fails without 1px tolerance');
  assert.equal(isCanvasBelowScale(0, 1440, 1920, 1080, 4 / 3), true, '0px width fails');
  assert.equal(isCanvasBelowScale(2560, 0, 1920, 1080, 4 / 3), true, '0px height fails');

  // 4b. SVG <img> detection & exclusion from imgsBelowScale / IMG SUMMARY
  assert.equal(isSvgImg('logo.svg'), true);
  assert.equal(isSvgImg('assets/LOGO.SVG?v=2#mark'), true);
  assert.equal(isSvgImg('data:image/svg+xml,%3Csvg%3E'), true);
  assert.equal(isSvgImg('data:image/svg+xml;base64,PHN2Zz4='), true);
  assert.equal(isSvgImg('data:image/svg+xml...'), true);
  assert.equal(isSvgImg('hero.png'), false);
  assert.equal(isSvgImg('logo.svg.png'), false);
  assert.equal(isSvgImg('data:image/png;base64,iVBOR'), false);
  assert.equal(isSvgImg(''), false);

  const imgEv = evaluateFrameImgs(
    [
      { seg: 's1', src: 'brand.svg?v=1', nw: 24, nh: 24, cw: 100, ch: 100 },
      { seg: 's1', src: 'data:image/svg+xml...', nw: 24, nh: 24, cw: 100, ch: 100 },
      { seg: 's1', src: 'lowres.png', nw: 100, nh: 100, cw: 100, ch: 100 },
      { seg: 's1', src: 'short_h.png', nw: 200, nh: 100, cw: 100, ch: 100 },
      { seg: 's1', src: 'hires.png', nw: 200, nh: 200, cw: 100, ch: 100 },
    ],
    4 / 3
  );
  assert.equal(imgEv[0].svg, true);
  assert.equal(imgEv[0].belowScale, false, 'file .svg never flagged belowScale');
  assert.equal(imgEv[1].svg, true);
  assert.equal(imgEv[1].belowScale, false, 'data:image/svg+xml never flagged belowScale');
  assert.equal(imgEv[2].svg, false);
  assert.equal(imgEv[2].belowScale, true, '1x raster png flagged belowScale');
  assert.equal(imgEv[3].belowScale, true, 'raster png with height below scale flagged belowScale');
  assert.equal(imgEv[4].belowScale, false, '2x raster png passes');
  const sumImgs = summarizeImgs([{ imgs: imgEv }]);
  assert.equal(sumImgs.length, 3, 'SVG images excluded from IMG SUMMARY');
  assert.equal(sumImgs.some((g) => isSvgImg(g.src)), false, 'no SVG in IMG SUMMARY');

  // 5. PSNR calculation & >= 60 dB upscaled threshold
  const a = Buffer.alloc(3000, 128);
  const bSame = Buffer.alloc(3000, 128);
  assert.equal(computePsnrRgb24(a, bSame), Infinity, 'identical buffers -> Infinity');
  assert.equal(psnrToJson(Infinity), 999, 'Infinity serializes to 999 in JSON');
  assert.equal(computePsnrRgb24(a, bSame) >= UPSCALED_PSNR_DB, true);

  const bDiff1 = Buffer.alloc(3000, 129); // every byte +1 -> MSE = 1 -> 10*log10(65025) ≈ 48.1308 dB
  const psnr1 = computePsnrRgb24(a, bDiff1);
  assert.ok(Math.abs(psnr1 - 10 * Math.log10(65025)) < 1e-9, `expected ~48.1308 dB, got ${psnr1}`);
  assert.equal(psnr1 >= UPSCALED_PSNR_DB, false);

  const bTiny = Buffer.from(a);
  bTiny[0] = 129; // MSE = 1/3000 -> 10*log10(65025 * 3000) ≈ 82.90 dB >= 60
  const psnrTiny = computePsnrRgb24(a, bTiny);
  assert.ok(psnrTiny >= UPSCALED_PSNR_DB, `expected >= 60 dB, got ${psnrTiny}`);

  const bMax = Buffer.alloc(3000, 0);
  const aMax = Buffer.alloc(3000, 255);
  assert.ok(Math.abs(computePsnrRgb24(aMax, bMax) - 0) < 1e-9, 'max diff -> 0 dB');
  assert.throws(() => computePsnrRgb24(Buffer.alloc(3), Buffer.alloc(6)), /mismatch/);

  // 6. PNG IHDR reader
  const fakePng = Buffer.alloc(24);
  Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(fakePng, 0);
  fakePng.writeUInt32BE(13, 8);
  fakePng.write('IHDR', 12, 'ascii');
  fakePng.writeUInt32BE(2560, 16);
  fakePng.writeUInt32BE(1440, 20);
  assert.deepEqual(readPngSize(fakePng), { w: 2560, h: 1440 });
  assert.throws(() => readPngSize(Buffer.from('not a png')), /invalid PNG/);

  // 7. Frame evaluation & exit code logic
  const evClean = evaluateFrameCanvases(
    0,
    [
      { seg: 's1', cls: 'native', bw: 2560, bh: 1440, cw: 1920, ch: 1080 },
      { seg: 'legacy', cls: '', bw: 1920, bh: 1080, cw: 1920, ch: 1080 },
    ],
    4 / 3,
    parseAllow(['legacy|-'])
  );
  assert.equal(evClean.violations.length, 0);
  assert.equal(evClean.allowedBelow.length, 1);
  assert.equal(decideExitCode({ violationsCount: evClean.violations.length, pageErrorCount: 0, glLostCount: 0 }), 0);

  const evFail = evaluateFrameCanvases(
    24,
    [
      { seg: 's2', cls: 'fixed-1x', bw: 1920, bh: 1080, cw: 1920, ch: 1080 },
      { seg: 's3', cls: 'short-height', bw: 2560, bh: 1439, cw: 1920, ch: 1080 },
    ],
    4 / 3,
    []
  );
  assert.equal(evFail.violations.length, 2);
  assert.equal(evFail.violations[0].area, 1);
  assert.equal(evFail.violations[0].ratio, 1);
  assert.equal(evFail.violations[1].cls, 'short-height');
  assert.equal(decideExitCode({ violationsCount: evFail.violations.length, pageErrorCount: 0, glLostCount: 0 }), 2);
  assert.equal(decideExitCode({ violationsCount: 0, pageErrorCount: 1, glLostCount: 0 }), 1);
  assert.equal(decideExitCode({ violationsCount: 1, pageErrorCount: 0, glLostCount: 1 }), 1);

  console.log('SELF-TEST PASSED (native_check.mjs: census/rs syntax, stripRsQuery, parseScale, allow, strict W&H threshold, SVG img, PSNR, PNG header, exit codes)');
}

async function main() {
  let cli;
  try {
    cli = parseCli(process.argv.slice(2));
  } catch (err) {
    console.error('native_check:', err.message);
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

  if (!cli.page || cli.framesSpec === null) {
    console.error('native_check: missing <index.html> or "<frames>"');
    console.log(USAGE);
    process.exit(1);
  }

  if (!fs.existsSync(cli.page)) {
    console.error(`native_check: page not found: ${cli.page}`);
    process.exit(1);
  }

  if (!Number.isFinite(cli.scale) || cli.scale <= 0) {
    console.error(`native_check: invalid --scale "${cli.scaleRaw}"`);
    process.exit(1);
  }

  if (!Number.isFinite(cli.fps) || cli.fps <= 0) {
    console.error(`native_check: invalid --fps "${cli.fps}"`);
    process.exit(1);
  }

  let frames;
  try {
    frames = [...new Set(parseFrames(cli.framesSpec))];
    if (!frames.length) throw new Error('empty frame spec');
  } catch (err) {
    console.error(`native_check: invalid frame spec "${cli.framesSpec}" (${err.message})`);
    process.exit(1);
  }

  const allowRules = parseAllow(cli.allowArgs);
  const baseQuery = stripRsQuery(cli.query);
  const scaledQuery = withRsQuery(cli.query, cli.scale);
  const ff = findFfmpeg();
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chiaki-native-'));
  const openedPages = [];
  let glLostTotal = 0;

  try {
    // ---- Pass 1: 1x baseline (RS = 1) ----
    const baseFiles = new Map();
    const baseSizes = new Map();
    const pg1 = await openPage(cli.page, { query: baseQuery, settle: cli.settle, cpu: cli.cpu });
    openedPages.push(pg1);
    try {
      for (const f of frames) {
        const buf = await pg1.shot((f + 0.5) / cli.fps, { format: 'png', scale: 1 });
        baseSizes.set(f, readPngSize(buf));
        const p1 = path.join(tmpDir, `f${String(f).padStart(6, '0')}_1x.png`);
        fs.writeFileSync(p1, buf);
        baseFiles.set(f, p1);
      }
      const gl1 = await pg1.glState();
      if (gl1 && gl1.lost > 0) glLostTotal += gl1.lost;
    } finally {
      await pg1.close();
    }

    // ---- Pass 2: target scale (RS = scale) + DOM census + PSNR ----
    const frameRows = [];
    const allViolations = [];
    const allAllowedBelow = [];
    let pageRsAware = false;
    let pageT3Rs = null;
    const pg2 = await openPage(cli.page, { query: scaledQuery, settle: cli.settle, cpu: cli.cpu, motion: false });
    openedPages.push(pg2);
    try {
      const rsInfo = await pg2.evaluate(PAGE_RS_JS);
      if (rsInfo && typeof rsInfo === 'object') {
        pageRsAware = Boolean(rsInfo.rsAware);
        pageT3Rs = typeof rsInfo.t3Rs === 'number' && Number.isFinite(rsInfo.t3Rs) ? rsInfo.t3Rs : null;
      }
      for (const f of frames) {
        const t = (f + 0.5) / cli.fps;
        const scaledBuf = await pg2.shot(t, { format: 'png', scale: cli.scale });
        const census = await pg2.evaluate(CENSUS_JS);
        if (!census || typeof census !== 'object') {
          throw new Error(`DOM census returned empty result on frame f${f}`);
        }
        const scaledSize = readPngSize(scaledBuf);
        const baseSize = baseSizes.get(f);
        const p1 = baseFiles.get(f);
        const pS = path.join(tmpDir, `f${String(f).padStart(6, '0')}_sc.png`);
        fs.writeFileSync(pS, scaledBuf);
        let psnr;
        try {
          const raw1xUp = decodePngToRgb24(ff, p1, scaledSize.w, scaledSize.h, true);
          const rawSc = decodePngToRgb24(ff, pS, scaledSize.w, scaledSize.h, false);
          psnr = computePsnrRgb24(raw1xUp, rawSc);
        } finally {
          fs.rmSync(p1, { force: true });
          fs.rmSync(pS, { force: true });
        }

        const { evaluated: canvases, violations, allowedBelow } = evaluateFrameCanvases(f, census.cv, cli.scale, allowRules);
        const imgs = evaluateFrameImgs(census.im, cli.scale);
        allViolations.push(...violations);
        allAllowedBelow.push(...allowedBelow);

        frameRows.push({
          frame: f,
          t: +t.toFixed(6),
          baseSize,
          scaledSize,
          psnrDb: psnrToJson(psnr),
          identical: !Number.isFinite(psnr),
          upscaledFrame: psnr >= UPSCALED_PSNR_DB,
          canvases,
          imgs,
          domTextChars: census.txt || 0,
          cssBgImages: census.bg || 0,
        });
      }
      const gl2 = await pg2.glState();
      if (gl2 && gl2.lost > 0) glLostTotal += gl2.lost;
    } finally {
      await pg2.close();
    }

    const rep = errorReport(openedPages);
    const exitCode = decideExitCode({
      violationsCount: allViolations.length,
      pageErrorCount: rep.count,
      glLostCount: glLostTotal,
    });
    const upscaledFrames = frameRows.filter((r) => r.upscaledFrame).length;
    const psnrVals = frameRows.map((r) => r.psnrDb);
    const imgSummary = summarizeImgs(frameRows);
    const imgTotal = frameRows.reduce((s, r) => s + r.imgs.filter((i) => !i.svg).length, 0);
    const imgSvg = frameRows.reduce((s, r) => s + r.imgs.filter((i) => i.svg).length, 0);
    const imgBelowScale = frameRows.reduce((s, r) => s + r.imgs.filter((i) => !i.svg && i.belowScale).length, 0);

    const reportObj = {
      page: path.resolve(cli.page),
      fps: cli.fps,
      scale: cli.scale,
      rsParam: cli.scale > 1 ? cli.scale.toFixed(7) : null,
      rsAware: pageRsAware,
      t3Rs: pageT3Rs,
      baseQuery,
      scaledQuery,
      allow: allowRules.map((r) => r.raw),
      psnrThresholdDb: UPSCALED_PSNR_DB,
      exitCode,
      summary: {
        frameCount: frameRows.length,
        canvasViolations: allViolations.length,
        canvasAllowedBelow: allAllowedBelow.length,
        upscaledFrames,
        minPsnrDb: psnrVals.length ? Math.min(...psnrVals) : null,
        maxPsnrDb: psnrVals.length ? Math.max(...psnrVals) : null,
        imgTotal,
        imgSvg,
        imgBelowScale,
        pageErrors: rep.page.length,
        renderErrors: rep.render.length,
        glLost: glLostTotal,
      },
      violations: allViolations,
      allowedBelow: allAllowedBelow,
      frames: frameRows,
      imgSummary,
      errors: {
        render: rep.render,
        page: rep.page,
        glLost: glLostTotal,
      },
    };

    if (cli.json) {
      const jsonPath = path.resolve(cli.json);
      fs.mkdirSync(path.dirname(jsonPath), { recursive: true });
      fs.writeFileSync(jsonPath, JSON.stringify(reportObj, null, 2), 'utf8');
    }

    // ---- Human-readable summary ----
    console.log(
      `native_check: ${path.resolve(cli.page)} | ${frameRows.length} frame(s) @ fps=${cli.fps} | ` +
      `scale=${cli.scale.toFixed(7)} | 1x="${baseQuery}" -> scaled="${scaledQuery}"` +
      (allowRules.length ? ` | allow=[${allowRules.map((r) => r.raw).join(', ')}]` : '')
    );
    console.log(`page rsAware=${pageRsAware}, T3.RS=${formatRsVal(pageT3Rs)}`);
    console.log('FRAME   SIZE        CANVASES  BELOW(ALLOW)  IMGS(BELOW)  PSNR_DB    STATUS');
    for (const r of frameRows) {
      const belowUnallowed = r.canvases.filter((c) => c.belowScale && !c.allowed).length;
      const belowAllow = r.canvases.filter((c) => c.belowScale && c.allowed).length;
      const rasterImgs = r.imgs.filter((i) => !i.svg);
      const imgBelow = rasterImgs.filter((i) => i.belowScale).length;
      const psnrStr = r.identical ? 'Inf' : r.psnrDb.toFixed(2);
      const status = r.upscaledFrame ? '整帧等于放大 (>=60dB)' : 'native';
      console.log(
        `${('f' + r.frame).padEnd(7)} ` +
        `${`${r.scaledSize.w}x${r.scaledSize.h}`.padEnd(11)} ` +
        `${String(r.canvases.length).padEnd(9)} ` +
        `${`${belowUnallowed}(${belowAllow})`.padEnd(13)} ` +
        `${`${rasterImgs.length}(${imgBelow})`.padEnd(12)} ` +
        `${psnrStr.padEnd(10)} ${status}`
      );
    }

    if (allViolations.length > 0) {
      console.log(`\nBELOW-SCALE CANVASES (${allViolations.length} unallowed entry(ies), target >= ${cli.scale.toFixed(4)}x):`);
      console.log('  帧      · 段落             · 类名                 · 像素宽/CSS宽 (倍率)      · 占舞台面积比');
      for (const v of allViolations) {
        const clsDisp = v.cls || '-';
        const bwCw = `${v.bw}/${v.cw} (${v.ratio.toFixed(3)}x, h:${v.bh}/${v.ch} ${v.ratioY.toFixed(3)}x)`;
        const areaPct = `${(v.area * 100).toFixed(1)}%`;
        console.log(
          `  ${('f' + v.frame).padEnd(7)} · ${v.seg.padEnd(16)} · ${clsDisp.padEnd(20)} · ${bwCw.padEnd(32)} · ${areaPct}`
        );
      }
    }

    if (allAllowedBelow.length > 0) {
      console.log(`\nALLOWED BELOW-SCALE CANVASES (${allAllowedBelow.length} exempted by --allow):`);
      for (const a of allAllowedBelow) {
        const clsDisp = a.cls || '-';
        console.log(
          `  f${a.frame} · seg=${a.seg} · cls=${clsDisp} · ${a.bw}/${a.cw} (${a.ratio.toFixed(3)}x) · area=${(a.area * 100).toFixed(1)}%`
        );
      }
    }

    if (imgSummary.length > 0) {
      console.log(`\nIMG SUMMARY (${imgSummary.length} group(s), ${imgBelowScale}/${imgTotal} below scale):`);
      for (const g of imgSummary) {
        console.log(
          `  seg=${g.seg} | ${g.src || '(no-src)'} | ${g.nw}x${g.nh} | maxCw=${g.maxCw} | minRatio=${g.minRatio.toFixed(3)}x | belowFrames=${g.belowFrames}/${g.frames}`
        );
      }
    }

    const errLines = reportLines(rep);
    if (errLines.length) {
      console.log('');
      errLines.forEach((l) => console.log(l));
    }
    if (glLostTotal > 0) {
      console.warn(`native_check: WebGL context lost (${glLostTotal} passive loss(es))`);
    }

    if (cli.json) {
      console.log(`json -> ${path.resolve(cli.json)}`);
    }

    if (exitCode === 0) {
      console.log(`native_check: PASS (0 below-scale unallowed canvas(es), ${upscaledFrames}/${frameRows.length} frame(s) flagged 整帧等于放大); exit 0`);
    } else if (exitCode === 2) {
      const violFrames = new Set(allViolations.map((v) => v.frame)).size;
      console.log(`native_check: FAIL (${allViolations.length} below-scale unallowed canvas entry(ies) across ${violFrames} frame(s)); exit 2`);
    } else {
      console.log(`native_check: ERROR (page/render/GL errors detected: ${rep.count} error kind(s), glLost=${glLostTotal}); exit 1`);
    }
    process.exitCode = exitCode;
  } catch (err) {
    console.error('native_check: fatal error:', err?.message || String(err));
    process.exitCode = 1;
  } finally {
    try { fs.rmSync(tmpDir, { recursive: true, force: true }); } catch {}
  }
}

const isMain = Boolean(process.argv[1]) && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);
if (isMain) {
  await main();
}
