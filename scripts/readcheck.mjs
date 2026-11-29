// Opt-in reading-time checker for lyric videos, intros, and title cards (never run by default).
// Opens a template page at 1:1 (bare=1, still=1) over CDP, steps every frame in [from, to), and verifies
// that every readable text block (DOM or T3.read() canvas report) stays wholly inside the 1920x1080 stage
// at >= --opacity continuously for at least max(min, CJK/zh + otherNonSpace/other + pad) seconds.
//
// Usage (always run through scripts/run_queue.py web):
//   python -X utf8 scripts/run_queue.py web --lane agy -- node scripts/readcheck.mjs <page.html>
//     [--from s] [--to s] [--zh 4.5] [--other 15] [--pad 1.5] [--min 1.5] [--opacity 0.6] [--json out.json]
//
// Exemptions:
//   data-read="texture" (DOM) / { role: 'texture' } (T3.read): listed in the report, never failed.
//   data-read="skip"    (DOM) / { role: 'skip' }    (T3.read): ignored completely.
//
// Exit codes:
//   0 = all non-texture blocks OK (or only texture blocks present)
//   1 = at least one block is SHORT or NEVER FULLY VISIBLE
//   2 = no readable/listed text blocks found at all (never a silent pass)
import fs from 'node:fs';
import path from 'node:path';
import { openPage } from './_cdp.mjs';

const args = process.argv.slice(2);
const has = (k) => args.includes(k);
const opt = (k, d) => { const i = args.indexOf(k); return i >= 0 && i + 1 < args.length ? args[i + 1] : d; };

if (!args.length || has('-h') || has('--help') || args[0].startsWith('-')) {
  console.log(
    'usage: node scripts/readcheck.mjs <page.html> [--from s] [--to s] [--zh 4.5] [--other 15]\n' +
    '       [--pad 1.5] [--min 1.5] [--opacity 0.6] [--json out.json]'
  );
  process.exit(has('-h') || has('--help') ? 0 : 1);
}

const pageFile = args[0];
const zhRate = +opt('--zh', 4.5);
const otherRate = +opt('--other', 15);
const padS = +opt('--pad', 1.5);
const minS = +opt('--min', 1.5);
const opacityMin = +opt('--opacity', 0.6);
const jsonOut = opt('--json', '');
const query = opt('--query', '');

if (!(zhRate > 0) || !(otherRate > 0) || !(minS >= 0) || !(padS >= 0) || !(opacityMin >= 0 && opacityMin <= 1)) {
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
  if (window.__cvReadCheck) return;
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

  function collectOneFrame(opMin) {
    const stage = document.getElementById('stage');
    if (!stage) return [];
    const sr = stage.getBoundingClientRect();
    const sx = sr.width > 0 ? sr.width / 1920 : 1;
    const sy = sr.height > 0 ? sr.height / 1080 : 1;
    const stateCache = new Map();
    stateCache.set(stage, {
      displayNone: false,
      visible: true,
      opacity: 1,
      skip: false,
      role: 'normal',
      childClip: [0, 0, 1920, 1080],
      cs: null,
    });

    function getState(el) {
      if (!el || !stage.contains(el)) {
        return { displayNone: true, visible: false, opacity: 0, skip: true, role: 'skip', childClip: [0, 0, 0, 0], cs: null };
      }
      if (stateCache.has(el)) return stateCache.get(el);
      const ps = getState(el.parentElement);
      if (ps.displayNone || ps.skip || SKIP_IDS.has(el.id)) {
        const v = { displayNone: true, visible: false, opacity: 0, skip: ps.skip || SKIP_IDS.has(el.id), role: ps.role, childClip: ps.childClip, cs: null };
        stateCache.set(el, v);
        return v;
      }
      const dr = el.getAttribute ? el.getAttribute('data-read') : null;
      if (dr === 'skip') {
        const v = { displayNone: false, visible: false, opacity: 0, skip: true, role: 'skip', childClip: ps.childClip, cs: null };
        stateCache.set(el, v);
        return v;
      }
      const cs = getComputedStyle(el);
      if (cs.display === 'none') {
        const v = { displayNone: true, visible: false, opacity: 0, skip: false, role: dr === 'texture' ? 'texture' : ps.role, childClip: ps.childClip, cs };
        stateCache.set(el, v);
        return v;
      }
      const vis = cs.visibility !== 'hidden' && cs.visibility !== 'collapse';
      const opVal = parseFloat(cs.opacity);
      const opacity = ps.opacity * (Number.isFinite(opVal) ? opVal : 1);
      const role = dr === 'texture' ? 'texture' : ps.role;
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
      const v = { displayNone: false, visible: vis, opacity, skip: false, role, childClip: [cx0, cy0, cx1, cy1], cs };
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
          role: st.role === 'texture' || blkSt.role === 'texture' ? 'texture' : 'normal',
          parts: [],
          hasNonSpace: false,
          x0: Infinity, y0: Infinity, x1: -Infinity, y1: -Infinity,
          cx0: -Infinity, cy0: -Infinity, cx1: Infinity, cy1: Infinity,
        };
        groups.set(blkEl, g);
      }
      if (st.role === 'texture') g.role = 'texture';
      g.parts.push(raw);
      if (/\S/u.test(raw)) {
        range.selectNodeContents(tn);
        const r = range.getBoundingClientRect();
        if (r.width > 0.1 && r.height > 0.1) {
          g.hasNonSpace = true;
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
      out.push({ id: g.id, text, role: g.role, onScreen, readable: whollyInside });
    }

    const T = window.T3 || (typeof T3 !== 'undefined' ? T3 : null);
    const cList = T && typeof T.readNow === 'function' ? T.readNow() : [];
    for (const item of cList) {
      if (!item || item.role === 'skip') continue;
      const text = String(item.text ?? '').replace(/\s+/gu, ' ').trim();
      if (!text) continue;
      const [bx0, by0, bx1, by1] = item.box || [0, 0, 0, 0];
      const ix0 = Math.max(bx0, 0), iy0 = Math.max(by0, 0);
      const ix1 = Math.min(bx1, 1920), iy1 = Math.min(by1, 1080);
      const onScreen = bx1 > bx0 + EPS && by1 > by0 + EPS && ix1 > ix0 + EPS && iy1 > iy0 + EPS;
      const whollyInside = onScreen && bx0 >= -EPS && by0 >= -EPS && bx1 <= 1920 + EPS && by1 <= 1080 + EPS;
      if (!onScreen && !whollyInside) continue;
      out.push({
        id: 'canvas:' + String(item.id),
        text,
        role: item.role === 'texture' ? 'texture' : 'normal',
        onScreen,
        readable: whollyInside,
      });
    }
    return out;
  }

  window.__cvReadCheck = {
    stepRange(f0, f1, fps, opMin) {
      const T = window.T3 || (typeof T3 !== 'undefined' ? T3 : null);
      const seek = (t) => (window.__cv ? window.__cv.seek(t) : T.seek(t));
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
    const batch = await pg.evaluate(`window.__cvReadCheck.stepRange(${a}, ${b}, ${fps}, ${opacityMin})`, 60000);
    for (const { f, items } of batch || []) {
      for (const it of items) {
        let list = byId.get(it.id);
        if (!list) { list = []; byId.set(it.id, list); }
        const prev = list.length ? list[list.length - 1] : null;
        if (prev && prev.text === it.text && f === prev.lastSeenF + 1) {
          prev.lastSeenF = f;
          if (it.onScreen) prev.anyOnScreen = true;
          if (it.role === 'texture') prev.role = 'texture';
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
    let verdict;
    if (ep.role === 'texture') {
      verdict = 'OK';
    } else if (!bestRun) {
      if (!ep.anyOnScreen) continue;
      verdict = 'NEVER FULLY VISIBLE';
    } else {
      verdict = heldS + 1e-6 >= needed ? 'OK' : 'SHORT';
    }
    const shortText = ep.text.length > 40 ? ep.text.slice(0, 39) + '…' : ep.text;
    blocks.push({
      id: ep.id,
      text: ep.text,
      display_text: shortText,
      role: ep.role,
      first_frame: firstFrame,
      last_frame: lastFrame,
      held_s: +heldS.toFixed(3),
      needed_s: +needed.toFixed(3),
      verdict,
    });
  }

  const exitCode = blocks.length === 0
    ? 2
    : blocks.some((b) => b.verdict === 'SHORT' || b.verdict === 'NEVER FULLY VISIBLE') ? 1 : 0;

  if (jsonOut) {
    const absJson = path.resolve(jsonOut);
    fs.mkdirSync(path.dirname(absJson), { recursive: true });
    fs.writeFileSync(absJson, JSON.stringify({
      page: path.resolve(pageFile),
      fps,
      from_s: fromS,
      to_s: toS,
      frames: [F0, F1],
      options: { zh: zhRate, other: otherRate, pad: padS, min: minS, opacity: opacityMin },
      exit_code: exitCode,
      blocks,
    }, null, 2));
  }

  console.log(`readcheck: ${path.basename(pageFile)}  f${F0}..f${F1} (${fromS}..${toS}s @ ${fps} fps)  [zh=${zhRate}/s other=${otherRate}/s pad=${padS}s min=${minS}s opacity>=${opacityMin}]`);
  if (blocks.length === 0) {
    console.log('  no readable text blocks found -> exit 2');
    process.exit(2);
  }
  for (const b of blocks) {
    const span = b.first_frame != null ? `f${b.first_frame}–f${b.last_frame}`.padEnd(13) : 'never inside '.padEnd(13);
    const tag = b.role === 'texture' ? `${b.verdict} (texture)` : b.verdict;
    console.log(`  ${span} held ${b.held_s.toFixed(2).padStart(5)}s / need ${b.needed_s.toFixed(2).padStart(5)}s  ${tag.padEnd(20)} "${b.display_text}"  [${b.id}]`);
  }
  const fails = blocks.filter((b) => b.verdict !== 'OK').length;
  console.log(`readcheck: ${blocks.length} block(s), ${fails} failed -> exit ${exitCode}`);
  process.exit(exitCode);
} catch (err) {
  try { await pg.close(); } catch {}
  console.error('readcheck error:', err?.message || err);
  process.exit(1);
}
