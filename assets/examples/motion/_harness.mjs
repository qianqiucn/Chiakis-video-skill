// _harness.mjs — loads the template's scripts into a Node vm context that stands in for the page, for the lib/motion tests.
// No browser: engine.js, GSAP and lib/motion only need `window` and timers at load. Node >= 22 only.
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const HERE = path.dirname(fileURLToPath(import.meta.url));
export const SKILL = path.resolve(HERE, '../../..');
export const TPL = path.join(SKILL, 'assets', 'template');
export const read = (rel) => fs.readFileSync(path.join(SKILL, rel), 'utf8');

// opts: which scripts to load, in the page's order (motion-library «Setup»)
export function page(opts = {}) {
  const o = Object.assign({ engine: true, gsap: true, customEase: true, bridge: true, motion: ['ez', 'probe', 'moves', 'cues', 'carry', 'glyphs', 'reveal', 'strokes', 'warp', 'brush', 'lyricbox', 'kaleido', 'cards', 'clocks', 'thread', 'papercam', 'halftone', 'plates', 'cuts', 'glow', 'inklayers', 'craft', 'boil', 'three_post', 'morph', 'retime', 'crt'] }, opts);
  const ctx = { console, performance, setTimeout: () => 0, clearTimeout: () => {}, setInterval: () => 0, clearInterval: () => {} };
  ctx.window = ctx; ctx.self = ctx; ctx.addEventListener = () => {};
  vm.createContext(ctx);
  const load = (rel) => vm.runInContext(fs.readFileSync(path.join(TPL, rel), 'utf8'), ctx, { filename: rel });
  ctx.__load = load;
  ctx.__loadFile = (rel) => vm.runInContext(fs.readFileSync(path.join(SKILL, rel), 'utf8'), ctx, { filename: rel });
  if (o.engine) load('engine.js');
  if (o.gsap) load('lib/gsap/gsap.min.js');
  if (o.customEase) load('lib/gsap/CustomEase.min.js');
  if (o.bridge && o.gsap && o.engine) load('lib/gsap-bridge.js');
  for (const m of o.motion) load(`lib/motion/${m}.js`);
  return ctx;
}

// a tiny checker: every check prints one line; done() prints the tally and sets the exit code
export function tally(title) {
  let pass = 0, fail = 0;
  console.log(`# ${title}`);
  return {
    ok(name, cond, detail = '') { if (cond) pass++; else fail++; console.log(`${cond ? 'ok  ' : 'FAIL'} ${name}${detail ? '  ' + detail : ''}`); return cond; },
    throws(name, fn, errName = 'T3MotionError') {
      let e = null; try { fn(); } catch (x) { e = x; }
      return this.ok(name, !!e && e.name === errName, e ? `${e.name}: ${String(e.message).slice(0, 110)}` : 'no error thrown');
    },
    done() { console.log(`# ${title}: ${pass} passed, ${fail} failed`); if (fail) process.exitCode = 1; return fail; },
    end() { return this.done(); },
  };
}

export const loadTemplate = () => page({ motion: ['ez', 'probe', 'moves', 'blur', 'timing', 'her2d', 'cues', 'carry', 'glyphs', 'reveal', 'strokes', 'warp', 'brush', 'lids', 'lyricbox', 'kaleido', 'cards', 'clocks', 'rig', 'thread', 'papercam', 'halftone', 'plates', 'cuts', 'glow', 'inklayers', 'craft', 'boil', 'three_post', 'morph', 'retime', 'crt'] });

// frames from a to b every step, plus extra exact frames; fractional frames are sub-frame samples
export function grid(a, b, step, extra = []) {
  const n = Math.round((b - a) / step), out = [];
  for (let i = 0; i <= n; i++) out.push(a + i * step);
  return out.concat(extra);
}

// ---- Deterministic software RGBA 2D canvas stand-in for Node pixel tests (no browser required) ----------------------
function parseCssColor(str) {
  if (str && typeof str === 'object' && str.__grad) return str;
  const s = String(str || '#000').trim();
  let m;
  if ((m = /^#([0-9a-f]{3})$/i.exec(s))) {
    const h = m[1];
    return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16), 1];
  }
  if ((m = /^#([0-9a-f]{6})$/i.exec(s))) {
    const h = m[1];
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16), 1];
  }
  if ((m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/i.exec(s))) {
    return [+m[1], +m[2], +m[3], m[4] == null ? 1 : +m[4]];
  }
  return [255, 255, 255, 1];
}

function blendPixel(dst, idx, sr, sg, sb, sa, op) {
  if (op === 'copy') {
    dst[idx] = Math.round(sr); dst[idx + 1] = Math.round(sg); dst[idx + 2] = Math.round(sb); dst[idx + 3] = Math.round(sa * 255);
    return;
  }
  const da = dst[idx + 3] / 255;
  if (op === 'destination-in') {
    dst[idx + 3] = Math.round(da * sa * 255);
    if (dst[idx + 3] === 0) { dst[idx] = 0; dst[idx + 1] = 0; dst[idx + 2] = 0; }
    return;
  }
  if (op === 'destination-out') {
    dst[idx + 3] = Math.round(da * (1 - sa) * 255);
    if (dst[idx + 3] === 0) { dst[idx] = 0; dst[idx + 1] = 0; dst[idx + 2] = 0; }
    return;
  }
  if (op === 'source-in') {
    const outA = da * sa;
    if (outA <= 1e-6) { dst[idx] = 0; dst[idx + 1] = 0; dst[idx + 2] = 0; dst[idx + 3] = 0; return; }
    dst[idx] = Math.round(sr); dst[idx + 1] = Math.round(sg); dst[idx + 2] = Math.round(sb); dst[idx + 3] = Math.round(outA * 255);
    return;
  }
  if (op === 'source-atop') {
    if (da <= 1e-6 || sa <= 1e-6) return;
    const dr0 = dst[idx], dg0 = dst[idx + 1], db0 = dst[idx + 2];
    dst[idx] = Math.round(sr * sa + dr0 * (1 - sa));
    dst[idx + 1] = Math.round(sg * sa + dg0 * (1 - sa));
    dst[idx + 2] = Math.round(sb * sa + db0 * (1 - sa));
    return;
  }
  if (sa <= 1e-6) return;
  const dr = dst[idx] / 255, dg = dst[idx + 1] / 255, db = dst[idx + 2] / 255;
  const sR = sr / 255, sG = sg / 255, sB = sb / 255;

  if (op === 'lighter') {
    const outA = Math.min(1, sa + da);
    if (outA <= 1e-6) return;
    const pr = Math.min(1, sR * sa + dr * da), pg = Math.min(1, sG * sa + dg * da), pb = Math.min(1, sB * sa + db * da);
    dst[idx] = Math.round((pr / outA) * 255);
    dst[idx + 1] = Math.round((pg / outA) * 255);
    dst[idx + 2] = Math.round((pb / outA) * 255);
    dst[idx + 3] = Math.round(outA * 255);
    return;
  }

  const outA = sa + da * (1 - sa);
  if (outA <= 1e-6) { dst[idx] = 0; dst[idx + 1] = 0; dst[idx + 2] = 0; dst[idx + 3] = 0; return; }
  let br = sR, bg = sG, bb = sB;
  if (op === 'screen') {
    br = sR + dr - sR * dr; bg = sG + dg - sG * dg; bb = sB + db - sB * db;
  } else if (op === 'multiply') {
    br = sR * dr; bg = sG * dg; bb = sB * db;
  }
  const pr = sR * sa * (1 - da) + dr * da * (1 - sa) + br * sa * da;
  const pg = sG * sa * (1 - da) + dg * da * (1 - sa) + bg * sa * da;
  const pb = sB * sa * (1 - da) + db * da * (1 - sa) + bb * sa * da;
  dst[idx] = Math.round(Math.min(1, Math.max(0, pr / outA)) * 255);
  dst[idx + 1] = Math.round(Math.min(1, Math.max(0, pg / outA)) * 255);
  dst[idx + 2] = Math.round(Math.min(1, Math.max(0, pb / outA)) * 255);
  dst[idx + 3] = Math.round(outA * 255);
}

const mockDoc = { createElement: () => mockCanvas(300, 150) };

export function mockCanvas(width = 300, height = 150) {
  let W = Math.max(1, Math.round(width)), H = Math.max(1, Math.round(height));
  let buf = new Uint8ClampedArray(W * H * 4);
  const cv = {
    __mock: true,
    ownerDocument: mockDoc,
    get width() { return W; },
    set width(v) { W = Math.max(1, Math.round(v)); buf = new Uint8ClampedArray(W * H * 4); },
    get height() { return H; },
    set height(v) { H = Math.max(1, Math.round(v)); buf = new Uint8ClampedArray(W * H * 4); },
    get _buf() { return buf; },
  };

  let mat = [1, 0, 0, 1, 0, 0];
  let clipBox = null;
  const stack = [];
  let subpaths = [], curSub = null;

  const txPt = (x, y) => [mat[0] * x + mat[2] * y + mat[4], mat[1] * x + mat[3] * y + mat[5]];

  const ctx = {
    canvas: cv,
    fillStyle: '#000',
    strokeStyle: '#000',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    imageSmoothingEnabled: true,
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',

    save() {
      stack.push({
        mat: [...mat], clipBox: clipBox ? [...clipBox] : null,
        fillStyle: this.fillStyle, strokeStyle: this.strokeStyle,
        globalAlpha: this.globalAlpha, globalCompositeOperation: this.globalCompositeOperation,
        lineWidth: this.lineWidth, lineCap: this.lineCap, lineJoin: this.lineJoin,
        imageSmoothingEnabled: this.imageSmoothingEnabled,
        font: this.font, textAlign: this.textAlign, textBaseline: this.textBaseline,
      });
    },
    restore() {
      const s = stack.pop();
      if (!s) return;
      mat = s.mat; clipBox = s.clipBox;
      this.fillStyle = s.fillStyle; this.strokeStyle = s.strokeStyle;
      this.globalAlpha = s.globalAlpha; this.globalCompositeOperation = s.globalCompositeOperation;
      this.lineWidth = s.lineWidth; this.lineCap = s.lineCap; this.lineJoin = s.lineJoin;
      this.imageSmoothingEnabled = s.imageSmoothingEnabled;
      this.font = s.font; this.textAlign = s.textAlign; this.textBaseline = s.textBaseline;
    },
    setTransform(a, b, c, d, e, f) { mat = [a, b, c, d, e, f]; },
    getTransform() { return { a: mat[0], b: mat[1], c: mat[2], d: mat[3], e: mat[4], f: mat[5] }; },
    translate(x, y) { mat = [mat[0], mat[1], mat[2], mat[3], mat[0] * x + mat[2] * y + mat[4], mat[1] * x + mat[3] * y + mat[5]]; },
    scale(sx, sy) { mat = [mat[0] * sx, mat[1] * sx, mat[2] * sy, mat[3] * sy, mat[4], mat[5]]; },
    rotate(rad) {
      const c = Math.cos(rad), s = Math.sin(rad);
      mat = [mat[0] * c + mat[2] * s, mat[1] * c + mat[3] * s, mat[0] * -s + mat[2] * c, mat[1] * -s + mat[3] * c, mat[4], mat[5]];
    },
    createLinearGradient(x0, y0, x1, y1) {
      const stops = [];
      return {
        __grad: true, x0, y0, x1, y1, stops,
        addColorStop(t, col) { stops.push([t, parseCssColor(col)]); stops.sort((a, b) => a[0] - b[0]); },
        sample(x, y) {
          if (!stops.length) return [0, 0, 0, 0];
          const dx = x1 - x0, dy = y1 - y0, d2 = dx * dx + dy * dy;
          const u = d2 > 1e-9 ? Math.min(1, Math.max(0, ((x - x0) * dx + (y - y0) * dy) / d2)) : 0;
          if (u <= stops[0][0]) return stops[0][1];
          if (u >= stops[stops.length - 1][0]) return stops[stops.length - 1][1];
          for (let i = 0; i < stops.length - 1; i++) {
            const [t0, c0] = stops[i], [t1, c1] = stops[i + 1];
            if (u <= t1) {
              const k = t1 > t0 ? (u - t0) / (t1 - t0) : 0;
              return [c0[0] + (c1[0] - c0[0]) * k, c0[1] + (c1[1] - c0[1]) * k, c0[2] + (c1[2] - c0[2]) * k, c0[3] + (c1[3] - c0[3]) * k];
            }
          }
          return stops[stops.length - 1][1];
        },
      };
    },
    createImageData(w, h) { return { width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }; },
    getImageData(x, y, w, h) {
      const out = new Uint8ClampedArray(w * h * 4);
      for (let r = 0; r < h; r++) {
        const sy = y + r;
        if (sy < 0 || sy >= H) continue;
        for (let c = 0; c < w; c++) {
          const sx = x + c;
          if (sx < 0 || sx >= W) continue;
          const si = (sy * W + sx) * 4, di = (r * w + c) * 4;
          out[di] = buf[si]; out[di + 1] = buf[si + 1]; out[di + 2] = buf[si + 2]; out[di + 3] = buf[si + 3];
        }
      }
      return { width: w, height: h, data: out };
    },
    putImageData(img, dx, dy) {
      for (let r = 0; r < img.height; r++) {
        const ty = dy + r;
        if (ty < 0 || ty >= H) continue;
        for (let c = 0; c < img.width; c++) {
          const tx = dx + c;
          if (tx < 0 || tx >= W) continue;
          const si = (r * img.width + c) * 4, di = (ty * W + tx) * 4;
          buf[di] = img.data[si]; buf[di + 1] = img.data[si + 1]; buf[di + 2] = img.data[si + 2]; buf[di + 3] = img.data[si + 3];
        }
      }
    },
    clearRect(x, y, w, h) {
      const p0 = txPt(x, y), p1 = txPt(x + w, y + h);
      let x0 = Math.max(0, Math.floor(Math.min(p0[0], p1[0]))), x1 = Math.min(W, Math.ceil(Math.max(p0[0], p1[0])));
      let y0 = Math.max(0, Math.floor(Math.min(p0[1], p1[1]))), y1 = Math.min(H, Math.ceil(Math.max(p0[1], p1[1])));
      if (clipBox) { x0 = Math.max(x0, clipBox[0]); y0 = Math.max(y0, clipBox[1]); x1 = Math.min(x1, clipBox[2]); y1 = Math.min(y1, clipBox[3]); }
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const i = (py * W + px) * 4;
          buf[i] = 0; buf[i + 1] = 0; buf[i + 2] = 0; buf[i + 3] = 0;
        }
      }
    },
    fillRect(x, y, w, h) {
      this.beginPath(); this.rect(x, y, w, h); this.fill();
    },
    strokeRect(x, y, w, h) {
      this.beginPath(); this.rect(x, y, w, h); this.stroke();
    },
    beginPath() { subpaths = []; curSub = null; },
    moveTo(x, y) { curSub = { pts: [txPt(x, y)], closed: false }; subpaths.push(curSub); },
    lineTo(x, y) { if (!curSub) this.moveTo(x, y); else curSub.pts.push(txPt(x, y)); },
    rect(x, y, w, h) {
      const s = { pts: [txPt(x, y), txPt(x + w, y), txPt(x + w, y + h), txPt(x, y + h)], closed: true };
      subpaths.push(s); curSub = s;
    },
    arc(cx, cy, r, a0 = 0, a1 = Math.PI * 2) {
      const steps = Math.max(16, Math.ceil(Math.abs(a1 - a0) * Math.max(4, r * 0.5)));
      for (let i = 0; i <= steps; i++) {
        const a = a0 + (a1 - a0) * (i / steps);
        const px = cx + Math.cos(a) * r, py = cy + Math.sin(a) * r;
        if (i === 0 && !curSub) this.moveTo(px, py); else this.lineTo(px, py);
      }
    },
    arcTo(x1, y1, x2, y2) { this.lineTo(x1, y1); this.lineTo(x2, y2); },
    closePath() { if (curSub) curSub.closed = true; },
    clip() {
      const all = subpaths.flatMap((s) => s.pts);
      if (!all.length) return;
      const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
      const nb = [Math.max(0, Math.floor(Math.min(...xs))), Math.max(0, Math.floor(Math.min(...ys))), Math.min(W, Math.ceil(Math.max(...xs))), Math.min(H, Math.ceil(Math.max(...ys)))];
      clipBox = clipBox ? [Math.max(clipBox[0], nb[0]), Math.max(clipBox[1], nb[1]), Math.min(clipBox[2], nb[2]), Math.min(clipBox[3], nb[3])] : nb;
    },
    fill() {
      const all = subpaths.flatMap((s) => s.pts);
      if (!all.length) return;
      const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
      let x0 = Math.max(0, Math.floor(Math.min(...xs))), x1 = Math.min(W, Math.ceil(Math.max(...xs)));
      let y0 = Math.max(0, Math.floor(Math.min(...ys))), y1 = Math.min(H, Math.ceil(Math.max(...ys)));
      if (clipBox) { x0 = Math.max(x0, clipBox[0]); y0 = Math.max(y0, clipBox[1]); x1 = Math.min(x1, clipBox[2]); y1 = Math.min(y1, clipBox[3]); }
      const style = parseCssColor(this.fillStyle), ga = this.globalAlpha, op = this.globalCompositeOperation;
      const polys = subpaths.filter((s) => s.pts.length >= 3);
      if (!polys.length) return;
      for (let py = y0; py < y1; py++) {
        const cy = py + 0.5;
        for (let px = x0; px < x1; px++) {
          const cx = px + 0.5;
          let inside = false;
          for (const poly of polys) {
            const pts = poly.pts;
            for (let i = 0, j = pts.length - 1; i < pts.length; j = i++) {
              const xi = pts[i][0], yi = pts[i][1], xj = pts[j][0], yj = pts[j][1];
              if (((yi > cy) !== (yj > cy)) && (cx < ((xj - xi) * (cy - yi)) / (yj - yi) + xi)) inside = !inside;
            }
          }
          if (!inside) continue;
          const col = style.__grad ? style.sample(cx, cy) : style;
          blendPixel(buf, (py * W + px) * 4, col[0], col[1], col[2], col[3] * ga, op);
        }
      }
    },
    stroke() {
      const style = parseCssColor(this.strokeStyle), ga = this.globalAlpha, op = this.globalCompositeOperation;
      const scaleAvg = 0.5 * (Math.hypot(mat[0], mat[1]) + Math.hypot(mat[2], mat[3]));
      const rad = Math.max(0.6, 0.5 * this.lineWidth * scaleAvg), rad2 = rad * rad;
      const touched = new Set();
      for (const s of subpaths) {
        const pts = s.closed && s.pts.length > 2 ? s.pts.concat([s.pts[0]]) : s.pts;
        for (let i = 0; i < pts.length - 1; i++) {
          const ax = pts[i][0], ay = pts[i][1], bx = pts[i + 1][0], by = pts[i + 1][1];
          const dx = bx - ax, dy = by - ay, d2 = dx * dx + dy * dy;
          let x0 = Math.max(0, Math.floor(Math.min(ax, bx) - rad - 1)), x1 = Math.min(W, Math.ceil(Math.max(ax, bx) + rad + 1));
          let y0 = Math.max(0, Math.floor(Math.min(ay, by) - rad - 1)), y1 = Math.min(H, Math.ceil(Math.max(ay, by) + rad + 1));
          if (clipBox) { x0 = Math.max(x0, clipBox[0]); y0 = Math.max(y0, clipBox[1]); x1 = Math.min(x1, clipBox[2]); y1 = Math.min(y1, clipBox[3]); }
          for (let py = y0; py < y1; py++) {
            const cy = py + 0.5;
            for (let px = x0; px < x1; px++) {
              const idx = py * W + px;
              if (touched.has(idx)) continue;
              const cx = px + 0.5;
              const u = d2 > 1e-12 ? Math.min(1, Math.max(0, ((cx - ax) * dx + (cy - ay) * dy) / d2)) : 0;
              const qx = ax + u * dx, qy = ay + u * dy;
              if ((cx - qx) * (cx - qx) + (cy - qy) * (cy - qy) <= rad2) {
                touched.add(idx);
                const col = style.__grad ? style.sample(cx, cy) : style;
                blendPixel(buf, idx * 4, col[0], col[1], col[2], col[3] * ga, op);
              }
            }
          }
        }
      }
    },
    measureText(str) {
      const m = /(\d+(?:\.\d+)?)px/.exec(this.font);
      const sz = m ? +m[1] : 16;
      return { width: [...String(str)].reduce((a, ch) => a + (ch.charCodeAt(0) > 255 ? sz : sz * 0.6), 0) };
    },
    fillText(str, x, y) {
      // Deterministic vector-stroke glyph stamp inside standard typographic cell for Node mask/flap pixel tests
      const m = /(\d+(?:\.\d+)?)px/.exec(this.font);
      const sz = m ? +m[1] : 24;
      const chars = [...String(str)];
      const totalW = this.measureText(str).width;
      let startX = x;
      if (this.textAlign === 'center') startX -= totalW * 0.5;
      else if (this.textAlign === 'right') startX -= totalW;
      let baseY = y;
      if (this.textBaseline === 'middle') baseY += sz * 0.34;
      else if (this.textBaseline === 'top') baseY += sz * 0.8;

      const prevLW = this.lineWidth, prevStroke = this.strokeStyle, prevCap = this.lineCap;
      this.strokeStyle = this.fillStyle;
      this.lineWidth = Math.max(2, sz * 0.11);
      this.lineCap = 'round';
      for (const ch of chars) {
        const adv = ch.charCodeAt(0) > 255 ? sz : sz * 0.6;
        if (!/^\s$/.test(ch)) {
          const code = ch.codePointAt(0) || 65;
          const xL = startX + adv * 0.16, xR = startX + adv * 0.84, xM = 0.5 * (xL + xR);
          const yT = baseY - sz * 0.72, yB = baseY - sz * 0.04, yM = 0.5 * (yT + yB);
          this.beginPath();
          // Characteristic strokes varied by codepoint so distinct characters produce distinct top/bottom pixel patterns
          if (code & 1) { this.moveTo(xL, yT); this.lineTo(xR, yT); }
          if (code & 2) { this.moveTo(xL, yM); this.lineTo(xR, yM); }
          if (code & 4) { this.moveTo(xL, yB); this.lineTo(xR, yB); }
          this.moveTo((code & 8) ? xL : xM, yT);
          this.lineTo((code & 16) ? xR : xM, yB);
          this.stroke();
        }
        startX += adv;
      }
      this.lineWidth = prevLW; this.strokeStyle = prevStroke; this.lineCap = prevCap;
    },
    drawImage(src, dx = 0, dy = 0, dw = src.width, dh = src.height) {
      if (!src || !src._buf) return;
      const sW = src.width, sH = src.height, sBuf = src._buf;
      const p0 = txPt(dx, dy), p1 = txPt(dx + dw, dy + dh);
      const rx0 = Math.min(p0[0], p1[0]), ry0 = Math.min(p0[1], p1[1]);
      const rw = Math.max(1e-6, Math.abs(p1[0] - p0[0])), rh = Math.max(1e-6, Math.abs(p1[1] - p0[1]));
      let x0 = Math.max(0, Math.floor(rx0)), x1 = Math.min(W, Math.ceil(rx0 + rw));
      let y0 = Math.max(0, Math.floor(ry0)), y1 = Math.min(H, Math.ceil(ry0 + rh));
      if (clipBox) { x0 = Math.max(x0, clipBox[0]); y0 = Math.max(y0, clipBox[1]); x1 = Math.min(x1, clipBox[2]); y1 = Math.min(y1, clipBox[3]); }
      const ga = this.globalAlpha, op = this.globalCompositeOperation, smooth = this.imageSmoothingEnabled && (sW !== Math.round(rw) || sH !== Math.round(rh));

      for (let py = y0; py < y1; py++) {
        const v = ((py + 0.5 - ry0) / rh) * sH - 0.5;
        for (let px = x0; px < x1; px++) {
          const u = ((px + 0.5 - rx0) / rw) * sW - 0.5;
          let sr, sg, sb, sa;
          if (!smooth) {
            const sx = Math.min(sW - 1, Math.max(0, Math.round(u))), sy = Math.min(sH - 1, Math.max(0, Math.round(v)));
            const si = (sy * sW + sx) * 4;
            sr = sBuf[si]; sg = sBuf[si + 1]; sb = sBuf[si + 2]; sa = (sBuf[si + 3] / 255) * ga;
          } else {
            const xA = Math.min(sW - 1, Math.max(0, Math.floor(u))), xB = Math.min(sW - 1, Math.max(0, xA + 1));
            const yA = Math.min(sH - 1, Math.max(0, Math.floor(v))), yB = Math.min(sH - 1, Math.max(0, yA + 1));
            const fu = Math.min(1, Math.max(0, u - Math.floor(u))), fv = Math.min(1, Math.max(0, v - Math.floor(v)));
            const i00 = (yA * sW + xA) * 4, i10 = (yA * sW + xB) * 4, i01 = (yB * sW + xA) * 4, i11 = (yB * sW + xB) * 4;
            const w00 = (1 - fu) * (1 - fv), w10 = fu * (1 - fv), w01 = (1 - fu) * fv, w11 = fu * fv;
            const a00 = sBuf[i00 + 3] / 255, a10 = sBuf[i10 + 3] / 255, a01 = sBuf[i01 + 3] / 255, a11 = sBuf[i11 + 3] / 255;
            const aMix = w00 * a00 + w10 * a10 + w01 * a01 + w11 * a11;
            sa = aMix * ga;
            if (aMix > 1e-6) {
              sr = (w00 * sBuf[i00] * a00 + w10 * sBuf[i10] * a10 + w01 * sBuf[i01] * a01 + w11 * sBuf[i11] * a11) / aMix;
              sg = (w00 * sBuf[i00 + 1] * a00 + w10 * sBuf[i10 + 1] * a10 + w01 * sBuf[i01 + 1] * a01 + w11 * sBuf[i11 + 1] * a11) / aMix;
              sb = (w00 * sBuf[i00 + 2] * a00 + w10 * sBuf[i10 + 2] * a10 + w01 * sBuf[i01 + 2] * a01 + w11 * sBuf[i11 + 2] * a11) / aMix;
            } else {
              sr = 0; sg = 0; sb = 0;
            }
          }
          blendPixel(buf, (py * W + px) * 4, sr, sg, sb, sa, op);
        }
      }
    },
  };

  cv.getContext = (kind) => (kind === '2d' ? ctx : null);
  return cv;
}
