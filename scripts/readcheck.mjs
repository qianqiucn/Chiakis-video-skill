// Reading check: is every text block on screen long enough to read, and big enough?
// Opens a template page at 1:1 (bare=1, still=1) over CDP, steps every frame in [from, to), and verifies
// that every readable text block (DOM or T3.read() canvas report) stays wholly inside the 1920x1080 stage
// at >= --opacity continuously for at least max(min, CJK/zh + otherNonSpace/other + pad) seconds.
//
// Usage (always run through scripts/run_queue.py web):
//   python -I scripts/run_queue.py web --lane <who> -- node scripts/readcheck.mjs <page.html>
//     [--from s] [--to s] [--zh 4.5] [--other 15] [--pad 1.5] [--min 1.5] [--opacity 0.6] [--min-px 43] [--main-px 65] [--json out.json]
//
// Size: must-read text (data-read="main" / { role: 'main' }) needs --main-px (65 px = 6 % of the height), any other
//   text --min-px (43 px = 4 %). 0 switches a size check off.
// Text drawn on a canvas is only seen when the segment reports it on every frame it draws it:
//   T3.read('id', 'text', [x0, y0, x1, y1], { fontPx, role })   (assets/template/engine.js)
//
// Exemptions:
//   data-read="texture" (DOM) / { role: 'texture' } (T3.read): listed in the report, never failed.
//   data-read="skip"    (DOM) / { role: 'skip' }    (T3.read): ignored completely.
//
// Exit codes:
//   0 = all non-texture blocks OK
//   1 = at least one block is SHORT, NEVER FULLY VISIBLE, or TOO SMALL
//   2 = no readable/listed text blocks found at all (never a silent pass)
import fs from 'node:fs';
import path from 'node:path';
import { openPage } from './_cdp_readcheck.mjs';

const args = process.argv.slice(2);
const has = (k) => args.includes(k);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 && i + 1 < args.length ? args[i + 1] : d; };

if (!args.length || has('-h') || has('--help') || args[0].startsWith('-')) {
  console.log(
    'usage: node scripts/readcheck.mjs <page.html> [--from s] [--to s] [--zh 4.5] [--other 15]\n' +
    '       [--pad 1.5] [--min 1.5] [--opacity 0.6] [--min-px 43] [--main-px 65] [--json out.json]'
  );
  process.exit(has('-h') || has('--help') ? 0 : 1);
}

const pageFile = args[0];
const zhRate = +opt('--zh', 4.5);
const otherRate = +opt('--other', 15);
const padS = +opt('--pad', 1.5);
const minS = +opt('--min', 1.5);
const opacityMin = +opt('--opacity', 0.6);
const minPx = +opt('--min-px', 43), mainPx = +opt('--main-px', 65);
const jsonOut = opt('--json', '');
const query = opt('--query', '');

if (
  !(zhRate > 0) || !(otherRate > 0) || !(minS >= 0) || !(padS >= 0) ||
  !(opacityMin >= 0 && opacityMin <= 1) ||
  !(minPx >= 0) || !(mainPx >= 0)
) {
  console.error('readcheck: invalid numeric option');
  process.exit(1);
}

// CJK = Han, Hiragana, Katakana (incl. prolonged sound mark U+30FC), Hangul
const CJK_RE = /\p{Script=Han}|\p{Script=Hiragana}|\p{Script=Katakana}|\p{Script=Hangul}|[\u30fc\uff66-\uff9f]/u;

export function countChars(text) {
  let cjk = 0, other = 0;
  for (const ch of String(text)) {
    if (/\s/u.test(ch)) continue;
    if (CJK_RE.test(ch)) cjk++;
    else other++;
  }
  return { cjk, other };
}

export function neededSeconds(text) {
  const { cjk, other } = countChars(text);
  return Math.max(minS, cjk / zhRate + other / otherRate + padS);
}

// Installed once inside the page; collects all visible DOM & canvas text blocks per frame in chunks.
function installPageCollector() {
  if (window.__qcrvReadCheck) return;
  const EPS = 0.5;
  const SKIP_IDS = new Set(['qcrv-label', 't3-bl', 't3-bn']);

  function domPath(el, root) {
    const parts = [];
    let cur = el;
    while (cur && cur !== root) {
      if (cur.dataset && cur.dataset.seg) {
        parts.unshift(`seg:${cur.dataset.seg}`);
        break;
      }
      if (cur.id) {
        parts.unshift(`#${cur.id}`);
        break;
      }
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
    return 'dom:' + parts.join('/');
  }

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
      const sp = cs.scale.trim().split(/\s+/).map((tok) => {
        if (tok.endsWith('%')) return parseFloat(tok) / 100;
        return parseFloat(tok);
      });
      if (sp.length >= 1 && Number.isFinite(sp[0])) {
        const scx = sp[0];
        const scy = sp.length >= 2 && Number.isFinite(sp[1]) ? sp[1] : scx;
        const scz = sp.length >= 3 && Number.isFinite(sp[2]) ? sp[2] : 1;
        m = m.scale(scx, scy, scz);
      }
    }
    if (cs.transform && cs.transform !== 'none') {
      try {
        m = m.multiply(new DOMMatrix(cs.transform));
      } catch {}
    }
    return m;
  }

  function renderedFontPx(el, st, sy) {
    const cs = st.cs;
    if (!cs) return null;
    const raw = parseFloat(cs.fontSize);
    if (!Number.isFinite(raw) || raw <= 0) return null;
    if (typeof SVGElement !== 'undefined' && el instanceof SVGElement && typeof el.getScreenCTM === 'function') {
      try {
        const ctm = el.getScreenCTM();
        if (ctm) return raw * (Math.hypot(ctm.c, ctm.d) / (sy || 1));
      } catch {}
    }
    const m = st.mat;
    if (!m) return raw;
    const vert = cs.writingMode && cs.writingMode.startsWith('vertical');
    const p0 = m.transformPoint(new DOMPoint(0, 0, 0, 1));
    const p1 = m.transformPoint(vert ? new DOMPoint(1, 0, 0, 1) : new DOMPoint(0, 1, 0, 1));
    const w0 = Math.abs(p0.w) > 1e-6 ? p0.w : 1;
    const w1 = Math.abs(p1.w) > 1e-6 ? p1.w : 1;
    const scale = Math.hypot(p1.x / w1 - p0.x / w0, p1.y / w1 - p0.y / w0);
    return Number.isFinite(scale) ? raw * scale : raw;
  }

  function collectOneFrame(opMin) {
    const stage = document.getElementById('stage');
    if (!stage) return [];
    const sr = stage.getBoundingClientRect();
    const sx = sr.width > 0 ? sr.width / 1920 : 1;
    const sy = sr.height > 0 ? sr.height / 1080 : 1;
    const stateCache = new Map();
    const idMat = new DOMMatrix();
    stateCache.set(stage, {
      displayNone: false,
      visible: true,
      opacity: 1,
      skip: false,
      role: 'normal',
      childClip: [0, 0, 1920, 1080],
      cs: null,
      mat: idMat,
    });

    function getState(el) {
      if (!el || !stage.contains(el)) {
        return { displayNone: true, visible: false, opacity: 0, skip: true, role: 'skip', childClip: [0, 0, 0, 0], cs: null, mat: idMat };
      }
      if (stateCache.has(el)) return stateCache.get(el);
      const ps = getState(el.parentElement);
      if (ps.displayNone || ps.skip || SKIP_IDS.has(el.id)) {
        const v = { displayNone: true, visible: false, opacity: 0, skip: ps.skip || SKIP_IDS.has(el.id), role: ps.role, childClip: ps.childClip, cs: null, mat: ps.mat };
        stateCache.set(el, v);
        return v;
      }
      const dr = el.getAttribute ? el.getAttribute('data-read') : null;
      if (dr === 'skip') {
        const v = { displayNone: false, visible: false, opacity: 0, skip: true, role: 'skip', childClip: ps.childClip, cs: null, mat: ps.mat };
        stateCache.set(el, v);
        return v;
      }
      const cs = getComputedStyle(el);
      if (cs.display === 'none') {
        const v = { displayNone: true, visible: false, opacity: 0, skip: false, role: dr === 'texture' || dr === 'main' ? dr : ps.role, childClip: ps.childClip, cs, mat: ps.mat };
        stateCache.set(el, v);
        return v;
      }
      const vis = cs.visibility !== 'hidden' && cs.visibility !== 'collapse';
      const opVal = parseFloat(cs.opacity);
      const opacity = ps.opacity * (Number.isFinite(opVal) ? opVal : 1);
      const role = dr === 'texture' || dr === 'main' ? dr : ps.role;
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
      const v = { displayNone: false, visible: vis, opacity, skip: false, role, childClip: [cx0, cy0, cx1, cy1], cs, mat };
      stateCache.set(el, v);
      return v;
    }

    function findBlockContainer(pEl) {
      // Explicit data-read-id on an ancestor inside the segment takes precedence
      let cur = pEl;
      while (cur && cur !== stage && !(cur.dataset && cur.dataset.seg)) {
        if (cur.hasAttribute && cur.hasAttribute('data-read-id')) return cur;
        cur = cur.parentElement;
      }
      cur = pEl;
      while (cur && cur.parentElement && cur.parentElement !== stage && !(cur.parentElement.dataset && cur.parentElement.dataset.seg)) {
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

    const groups = new Map();
    const range = document.createRange();
    const walker = document.createTreeWalker(stage, NodeFilter.SHOW_TEXT);
    let tn;
    while ((tn = walker.nextNode())) {
      const raw = tn.nodeValue;
      if (!raw) continue;
      const pEl = tn.parentElement;
      if (!pEl) continue;
      const tag = pEl.tagName;
      if (tag === 'SCRIPT' || tag === 'STYLE' || tag === 'NOSCRIPT') continue;
      const st = getState(pEl);
      if (st.displayNone || !st.visible || st.skip || st.opacity < opMin) continue;
      const blkEl = findBlockContainer(pEl);
      const blkSt = getState(blkEl);
      if (blkSt.skip) continue;
      let g = groups.get(blkEl);
      if (!g) {
        const explicitId = blkEl.getAttribute && blkEl.getAttribute('data-read-id');
        g = {
          id: explicitId ? 'dom:' + explicitId : domPath(blkEl, stage),
          role: [st.role, blkSt.role].includes('texture') ? 'texture' : [st.role, blkSt.role].includes('main') ? 'main' : 'normal',
          parts: [],
          hasNonSpace: false,
          minFontPx: Infinity,
          x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity,
          cx0: -Infinity, cy0: -Infinity, cx1: Infinity, cy1: Infinity,
        };
        groups.set(blkEl, g);
      }
      if (st.role === 'texture' || (st.role === 'main' && g.role === 'normal')) g.role = st.role;
      g.parts.push(raw);
      if (/\S/u.test(raw)) {
        range.selectNodeContents(tn);
        const r = range.getBoundingClientRect();
        if (r.width > 0.1 && r.height > 0.1) {
          g.hasNonSpace = true;
          const fpx = renderedFontPx(pEl, st, sy);
          if (fpx != null && Number.isFinite(fpx) && fpx < g.minFontPx) g.minFontPx = fpx;
          const x0 = (r.left - sr.left) / sx, y0 = (r.top - sr.top) / sy;
          const x1 = (r.right - sr.left) / sx, y1 = (r.bottom - sr.top) / sy;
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

    const out = [];
    for (const g of groups.values()) {
      const text = g.parts.join('').replace(/\s+/gu, ' ').trim();
      if (!text || !g.hasNonSpace) continue;
      const ix0 = Math.max(g.x0, g.cx0), iy0 = Math.max(g.y0, g.cy0);
      const ix1 = Math.min(g.x1, g.cx1), iy1 = Math.min(g.y1, g.cy1);
      const onScreen = ix1 > ix0 + EPS && iy1 > iy0 + EPS;
      const whollyInside = onScreen
        && g.x0 >= g.cx0 - EPS && g.y0 >= g.cy0 - EPS
        && g.x1 <= g.cx1 + EPS && g.y1 <= g.cy1 + EPS;
      if (!onScreen && !whollyInside) continue;
      out.push({
        id: g.id,
        text,
        role: g.role,
        onScreen,
        readable: whollyInside,
        minFontPx: Number.isFinite(g.minFontPx) ? +g.minFontPx.toFixed(2) : null,
      });
    }

    const T = window.T3 || (typeof T3 !== 'undefined' ? T3 : null);
    // one report per id and frame: text drawn inside T3.blur.shutter is painted, and reported, several times
    const cList = T && typeof T.readNow === 'function' ? [...new Map(T.readNow().filter(Boolean).map((r) => [String(r.id), r])).values()] : [];
    for (const item of cList) {
      if (!item || item.role === 'skip') continue;
      const rawText = String(item.text ?? '');
      const text = rawText.replace(/\s+/gu, ' ').trim();
      if (!text) continue;
      const [bx0, by0, bx1, by1] = item.box || [0, 0, 0, 0];
      const ix0 = Math.max(bx0, 0), iy0 = Math.max(by0, 0);
      const ix1 = Math.min(bx1, 1920), iy1 = Math.min(by1, 1080);
      const onScreen = bx1 > bx0 + EPS && by1 > by0 + EPS && ix1 > ix0 + EPS && iy1 > iy0 + EPS;
      const whollyInside = onScreen && bx0 >= -EPS && by0 >= -EPS && bx1 <= 1920 + EPS && by1 <= 1080 + EPS;
      if (!onScreen && !whollyInside) continue;
      const boxH = by1 - by0;
      const rawFontPx = (item.fontPx != null && item.fontPx !== '') ? Number(item.fontPx) : NaN;
      const hasFontPx = Number.isFinite(rawFontPx) && rawFontPx > 0;
      let cFontPx = null;
      let approx = false;
      if (hasFontPx) {
        cFontPx = +rawFontPx.toFixed(2);
      } else if (boxH > 0) {
        const lineCount = Math.max(1, rawText.trim().split(/\r?\n/).length);
        cFontPx = +(boxH / lineCount).toFixed(2);
        approx = true;
      }
      out.push({
        id: 'canvas:' + String(item.id),
        text,
        role: item.role === 'texture' || item.role === 'main' ? item.role : 'normal',
        onScreen,
        readable: whollyInside,
        minFontPx: cFontPx,
        approx,
      });
    }
    return out;
  }

  window.__qcrvReadCheck = {
    stepRange(f0, f1, fps, opMin) {
      const T = window.T3 || (typeof T3 !== 'undefined' ? T3 : null);
      const seek = (t) => (window.__qcrv ? window.__qcrv.seek(t) : T.seek(t));
      const frames = [];
      for (let f = f0; f <= f1; f++) {
        seek((f + 0.5) / fps);
        frames.push({ f, items: collectOneFrame(opMin) });
      }
      return frames;
    },
  };
}

const pg = await openPage(pageFile, { query, motion: false });
let meta;
try {
  meta = await pg.evaluate('(() => { const T = window.T3 || (typeof T3 !== "undefined" ? T3 : null); const C = window.T3_CONFIG || {}; return { fps: (T && T.FPS) || C.fps || 24, t0: (T && T.T0 != null) ? T.T0 : (C.start || 0), t1: (T && T.T1 != null) ? T.T1 : (C.end != null ? C.end : 10) }; })()');
  if (!meta) throw new Error('could not read T3 / T3_CONFIG from page');
  await pg.evaluate(`(${installPageCollector})()`);

  const fps = meta.fps;
  const fromS = opt('--from', null) !== null ? +opt('--from', 0) : meta.t0;
  const toS = opt('--to', null) !== null ? +opt('--to', 0) : meta.t1;
  const F0 = Math.round(fromS * fps);
  const F1 = Math.round(toS * fps) - 1;
  if (!Number.isFinite(F0) || !Number.isFinite(F1) || F1 < F0) {
    throw new Error(`invalid frame range ${fromS}..${toS}s at ${fps} fps (frames ${F0}..${F1})`);
  }

  // Per element id, collect raw episodes of constant text
  const byId = new Map();
  const CHUNK = 120;
  for (let a = F0; a <= F1; a += CHUNK) {
    const b = Math.min(F1, a + CHUNK - 1);
    const batch = await pg.evaluate(`window.__qcrvReadCheck.stepRange(${a}, ${b}, ${fps}, ${opacityMin})`, 60000);
    for (const { f, items } of batch || []) {
      for (const it of items) {
        let list = byId.get(it.id);
        if (!list) { list = []; byId.set(it.id, list); }
        const prev = list.length ? list[list.length - 1] : null;
        if (prev && prev.text === it.text && f === prev.lastSeenF + 1) {
          prev.lastSeenF = f;
          if (it.onScreen) prev.anyOnScreen = true;
          if (it.role === 'texture' || (it.role === 'main' && prev.role === 'normal')) prev.role = it.role;
          if (it.minFontPx != null && it.minFontPx < prev.minFontPx) {
            prev.minFontPx = it.minFontPx;
            prev.approx = !!it.approx;
          } else if (it.minFontPx != null && it.minFontPx === prev.minFontPx && it.approx) {
            prev.approx = true;
          }
          if (it.readable) {
            const rr = prev.readableRuns;
            if (rr.length && rr[rr.length - 1][1] === f - 1) rr[rr.length - 1][1] = f;
            else rr.push([f, f]);
          }
        } else {
          list.push({
            id: it.id,
            text: it.text,
            role: it.role,
            firstSeenF: f,
            lastSeenF: f,
            anyOnScreen: !!it.onScreen,
            minFontPx: it.minFontPx != null ? it.minFontPx : Infinity,
            approx: !!it.approx,
            readableRuns: it.readable ? [[f, f]] : [],
          });
        }
      }
    }
  }

  await pg.close();

  // Collapse progressive prefix runs (typed-out blocks) into their final text episode,
  // judged from the frame the final text became complete.
  const TYPING_GAP_MAX_F = Math.max(6, Math.round(fps * 0.5));
  const episodes = [];
  for (const list of byId.values()) {
    for (let i = 0; i < list.length; i++) {
      let cur = list[i];
      while (
        i + 1 < list.length &&
        list[i + 1].firstSeenF <= cur.lastSeenF + TYPING_GAP_MAX_F &&
        list[i + 1].text.length > cur.text.length &&
        list[i + 1].text.startsWith(cur.text)
      ) {
        const nxt = list[i + 1];
        if (cur.anyOnScreen && !nxt.anyOnScreen) nxt.anyOnScreen = true;
        cur = nxt;
        i++;
      }
      episodes.push(cur);
    }
  }

  episodes.sort((a, b) => a.firstSeenF - b.firstSeenF || a.id.localeCompare(b.id));

  const blocks = [];
  for (const ep of episodes) {
    const needed = neededSeconds(ep.text);
    let bestRun = null;
    for (const r of ep.readableRuns) {
      if (!bestRun || (r[1] - r[0]) > (bestRun[1] - bestRun[0])) bestRun = r;
    }
    const firstFrame = bestRun ? bestRun[0] : null;
    const lastFrame = bestRun ? bestRun[1] : null;
    const heldFrames = bestRun ? (bestRun[1] - bestRun[0] + 1) : 0;
    const heldS = heldFrames / fps;
    const blockMinPx = Number.isFinite(ep.minFontPx) ? +ep.minFontPx.toFixed(2) : null;
    const tooSmall = ep.role !== 'texture' && blockMinPx !== null && blockMinPx + 1e-3 < (ep.role === 'main' ? mainPx : minPx);
    let verdict;
    if (ep.role === 'texture') {
      verdict = 'OK';
    } else if (!bestRun) {
      if (!ep.anyOnScreen) continue;
      verdict = 'NEVER FULLY VISIBLE';
    } else {
      verdict = heldS + 1e-6 >= needed ? 'OK' : 'SHORT';
    }
    if (tooSmall) {
      verdict = verdict === 'OK' ? 'TOO SMALL' : `${verdict} + TOO SMALL`;
    }
    const shortText = ep.text.length > 40 ? ep.text.slice(0, 39) + '…' : ep.text;
    const blk = {
      id: ep.id,
      text: ep.text,
      display_text: shortText,
      role: ep.role,
      first_frame: firstFrame,
      last_frame: lastFrame,
      held_s: +heldS.toFixed(3),
      needed_s: +needed.toFixed(3),
      verdict,
    };
    blk.min_font_px = blockMinPx;
    if (ep.approx) blk.approx = true;
    blk.too_small = tooSmall;
    blocks.push(blk);
  }

  const exitCode = blocks.length === 0
    ? 2
    : blocks.some((b) => b.verdict !== 'OK') ? 1 : 0;

  if (jsonOut) {
    const absJson = path.resolve(jsonOut);
    fs.mkdirSync(path.dirname(absJson), { recursive: true });
    const optsOut = { zh: zhRate, other: otherRate, pad: padS, min: minS, opacity: opacityMin, min_px: minPx, main_px: mainPx };
    fs.writeFileSync(absJson, JSON.stringify({
      page: path.resolve(pageFile),
      fps,
      from_s: fromS,
      to_s: toS,
      frames: [F0, F1],
      options: optsOut,
      exit_code: exitCode,
      blocks,
    }, null, 2));
  }

  const minPxHdr = ` px>=${minPx} (main ${mainPx})`;
  console.log(`readcheck: ${path.basename(pageFile)}  f${F0}..f${F1} (${fromS}..${toS}s @ ${fps} fps)  [zh=${zhRate}/s other=${otherRate}/s pad=${padS}s min=${minS}s opacity>=${opacityMin}${minPxHdr}]`);
  if (blocks.length === 0) {
    console.log('  no readable text blocks found -> exit 2（画布上的字要在段落里用 T3.read 报，见本文件开头）');
    process.exit(2);
  }
  for (const b of blocks) {
    const span = b.first_frame != null ? `f${b.first_frame}–f${b.last_frame}`.padEnd(13) : 'never inside '.padEnd(13);
    const tag = b.role === 'normal' ? b.verdict : `${b.verdict} (${b.role})`;
    const pxText = b.min_font_px != null ? `${b.min_font_px.toFixed(1)}px${b.approx ? ' approx' : ''}` : 'n/a';
    const pxCol = `  ${pxText.padStart(14)}`;
    console.log(`  ${span} held ${b.held_s.toFixed(2).padStart(5)}s / need ${b.needed_s.toFixed(2).padStart(5)}s${pxCol}  ${tag.padEnd(20)} "${b.display_text}"  [${b.id}]`);
  }
  const fails = blocks.filter((b) => b.verdict !== 'OK').length;
  console.log(`readcheck: ${blocks.length} block(s), ${fails} failed -> exit ${exitCode}`);
  process.exit(exitCode);
} catch (err) {
  try { await pg.close(); } catch {}
  console.error('readcheck error:', err?.message || err);
  process.exit(1);
}
