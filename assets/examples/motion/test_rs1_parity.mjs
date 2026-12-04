// test_rs1_parity.mjs — RS = 1 call-sequence parity against pre-F baseline fixtures + FIX_F_1 checks.
// Compares the frozen pre-F baseline (./_fixtures_rs1_baseline/) against the working template (../../template/)
// in Node vm using a recording 2D + WebGL mock canvas (no browser, no paths outside this skill directory).
//
// Usage:
//   node assets/examples/motion/test_rs1_parity.mjs
// Output: one PASS / FAIL line per check; exits 0 iff every check passes.
import vm from 'node:vm';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const BASE_TPL = path.join(HERE, '_fixtures_rs1_baseline');
const WORK_TPL = path.resolve(HERE, '../../template');

let passCount = 0;
let failCount = 0;
function check(name, cond, detail = '') {
  if (cond) {
    passCount++;
    console.log(`PASS ${name}${detail ? '  ' + detail : ''}`);
  } else {
    failCount++;
    console.log(`FAIL ${name}${detail ? '  ' + detail : ''}`);
  }
  return cond;
}

function normNum(v) {
  if (typeof v !== 'number') return v;
  if (Object.is(v, -0)) return 0;
  return v;
}

function hashBytes(buf) {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < buf.length; i++) {
    h ^= buf[i];
    h = Math.imul(h, 16777619) >>> 0;
  }
  return h.toString(16).padStart(8, '0');
}

function toCanvasUint(v) {
  const n = Number(v);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.trunc(n) >>> 0;
}

function createMockGl(cv, kind, glLog) {
  let nextId = 1;
  const shaders = new Map();
  const uniforms = new Map();
  return {
    __kind: kind,
    canvas: cv,
    VERTEX_SHADER: 0x8b31,
    FRAGMENT_SHADER: 0x8b30,
    COMPILE_STATUS: 0x8b81,
    LINK_STATUS: 0x8b82,
    ARRAY_BUFFER: 0x8892,
    STATIC_DRAW: 0x88e4,
    FLOAT: 0x1406,
    TEXTURE_2D: 0x0de1,
    TEXTURE0: 0x84c0,
    TEXTURE1: 0x84c1,
    TEXTURE2: 0x84c2,
    TEXTURE3: 0x84c3,
    TEXTURE4: 0x84c4,
    TEXTURE5: 0x84c5,
    TEXTURE_MIN_FILTER: 0x2801,
    TEXTURE_MAG_FILTER: 0x2800,
    TEXTURE_WRAP_S: 0x2802,
    TEXTURE_WRAP_T: 0x2803,
    LINEAR: 0x2601,
    LINEAR_MIPMAP_LINEAR: 0x2703,
    CLAMP_TO_EDGE: 0x812f,
    RGBA: 0x1908,
    UNSIGNED_BYTE: 0x1401,
    UNPACK_FLIP_Y_WEBGL: 0x9240,
    FRAMEBUFFER: 0x8d40,
    COLOR_ATTACHMENT0: 0x8ce0,
    TRIANGLE_STRIP: 0x0005,
    isContextLost: () => false,
    createShader(type) {
      const id = { __shader: nextId++, type, src: '' };
      shaders.set(id, id);
      return id;
    },
    shaderSource(sh, src) {
      if (sh) sh.src = String(src);
      glLog.shaders.push({ type: sh ? sh.type : 0, src: String(src) });
    },
    compileShader() {},
    getShaderParameter: () => true,
    getShaderInfoLog: () => '',
    deleteShader() {},
    createProgram() { return { __prog: nextId++ }; },
    attachShader() {},
    bindAttribLocation() {},
    linkProgram() {},
    getProgramParameter: () => true,
    getProgramInfoLog: () => '',
    useProgram() {},
    createBuffer() { return { __buf: nextId++ }; },
    bindBuffer() {},
    bufferData() {},
    getAttribLocation: () => 0,
    enableVertexAttribArray() {},
    vertexAttribPointer() {},
    createTexture() { return { __tex: nextId++ }; },
    activeTexture() {},
    bindTexture() {},
    texParameteri() {},
    pixelStorei() {},
    texImage2D() {},
    generateMipmap() {},
    createFramebuffer() { return { __fb: nextId++ }; },
    bindFramebuffer() {},
    framebufferTexture2D() {},
    deleteTexture() {},
    deleteFramebuffer() {},
    getUniformLocation(pr, name) {
      const loc = { __loc: nextId++, name: String(name) };
      uniforms.set(loc, loc.name);
      return loc;
    },
    viewport(x, y, w, h) {
      glLog.calls.push(['viewport', normNum(x), normNum(y), normNum(w), normNum(h)]);
    },
    uniform1i(loc, v) {
      glLog.uniforms[uniforms.get(loc) || '?'] = [normNum(v)];
    },
    uniform1f(loc, v) {
      glLog.uniforms[uniforms.get(loc) || '?'] = [normNum(v)];
    },
    uniform2f(loc, a, b) {
      glLog.uniforms[uniforms.get(loc) || '?'] = [normNum(a), normNum(b)];
    },
    uniform3f(loc, a, b, c) {
      glLog.uniforms[uniforms.get(loc) || '?'] = [normNum(a), normNum(b), normNum(c)];
    },
    uniform4f(loc, a, b, c, d) {
      glLog.uniforms[uniforms.get(loc) || '?'] = [normNum(a), normNum(b), normNum(c), normNum(d)];
    },
    drawArrays(mode, first, count) {
      glLog.calls.push(['drawArrays', mode, first, count]);
    },
  };
}

function createRecordingCanvas(width, height, env, tag = 'canvas') {
  let W = toCanvasUint(width);
  let H = toCanvasUint(height);
  let buf = new Uint8ClampedArray(W * H * 4);
  const calls = [];
  const sizeWrites = [];
  const glLog = { shaders: [], calls: [], uniforms: {} };
  let mat = [1, 0, 0, 1, 0, 0];
  const stack = [];
  const style = {};

  const cv = {
    __tag: tag,
    style,
    dataset: {},
    ownerDocument: env.document,
    get width() { return W; },
    set width(v) {
      sizeWrites.push(['width', normNum(v), toCanvasUint(v)]);
      W = toCanvasUint(v);
      buf = new Uint8ClampedArray(W * H * 4);
    },
    get height() { return H; },
    set height(v) {
      sizeWrites.push(['height', normNum(v), toCanvasUint(v)]);
      H = toCanvasUint(v);
      buf = new Uint8ClampedArray(W * H * 4);
    },
    get _buf() { return buf; },
    _calls: calls,
    _sizeWrites: sizeWrites,
    _glLog: glLog,
  };

  const describeImg = (src) => {
    if (!src) return 'null';
    const sw = src.naturalWidth || src.width || 0;
    const sh = src.naturalHeight || src.height || 0;
    return `${src.__tag || src.tagName || 'img'}(${sw}x${sh})`;
  };

  const ctx2d = {
    canvas: cv,
    fillStyle: '#000',
    strokeStyle: '#000',
    globalAlpha: 1,
    globalCompositeOperation: 'source-over',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    shadowColor: 'rgba(0,0,0,0)',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    filter: 'none',
    imageSmoothingEnabled: true,
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',

    save() {
      calls.push(['save']);
      stack.push({
        mat: [...mat],
        fillStyle: this.fillStyle,
        strokeStyle: this.strokeStyle,
        globalAlpha: this.globalAlpha,
        globalCompositeOperation: this.globalCompositeOperation,
        lineWidth: this.lineWidth,
        shadowBlur: this.shadowBlur,
        shadowOffsetX: this.shadowOffsetX,
        shadowOffsetY: this.shadowOffsetY,
        filter: this.filter,
      });
    },
    restore() {
      calls.push(['restore']);
      const s = stack.pop();
      if (!s) return;
      mat = s.mat;
      this.fillStyle = s.fillStyle;
      this.strokeStyle = s.strokeStyle;
      this.globalAlpha = s.globalAlpha;
      this.globalCompositeOperation = s.globalCompositeOperation;
      this.lineWidth = s.lineWidth;
      this.shadowBlur = s.shadowBlur;
      this.shadowOffsetX = s.shadowOffsetX;
      this.shadowOffsetY = s.shadowOffsetY;
      this.filter = s.filter;
    },
    setTransform(a, b, c, d, e, f) {
      calls.push(['setTransform', normNum(a), normNum(b), normNum(c), normNum(d), normNum(e), normNum(f)]);
      mat = [a, b, c, d, e, f];
    },
    transform(a, b, c, d, e, f) {
      calls.push(['transform', normNum(a), normNum(b), normNum(c), normNum(d), normNum(e), normNum(f)]);
      const [m0, m1, m2, m3, m4, m5] = mat;
      mat = [
        m0 * a + m2 * b,
        m1 * a + m3 * b,
        m0 * c + m2 * d,
        m1 * c + m3 * d,
        m0 * e + m2 * f + m4,
        m1 * e + m3 * f + m5,
      ];
    },
    getTransform() {
      return { a: mat[0], b: mat[1], c: mat[2], d: mat[3], e: mat[4], f: mat[5] };
    },
    translate(x, y) {
      calls.push(['translate', normNum(x), normNum(y)]);
      mat = [mat[0], mat[1], mat[2], mat[3], mat[0] * x + mat[2] * y + mat[4], mat[1] * x + mat[3] * y + mat[5]];
    },
    scale(sx, sy) {
      calls.push(['scale', normNum(sx), normNum(sy)]);
      mat = [mat[0] * sx, mat[1] * sx, mat[2] * sy, mat[3] * sy, mat[4], mat[5]];
    },
    rotate(rad) {
      calls.push(['rotate', normNum(rad)]);
      const c = Math.cos(rad), s = Math.sin(rad);
      mat = [mat[0] * c + mat[2] * s, mat[1] * c + mat[3] * s, mat[0] * -s + mat[2] * c, mat[1] * -s + mat[3] * c, mat[4], mat[5]];
    },
    clearRect(x, y, w, h) {
      calls.push(['clearRect', normNum(x), normNum(y), normNum(w), normNum(h)]);
      buf.fill(0);
    },
    fillRect(x, y, w, h) {
      calls.push(['fillRect', normNum(x), normNum(y), normNum(w), normNum(h), String(this.fillStyle), normNum(this.globalAlpha)]);
      // Paint deterministic non-zero alpha inside clamped rect so getImageData/CPU paths have signal
      const x0 = Math.max(0, Math.min(W, Math.floor(x)));
      const y0 = Math.max(0, Math.min(H, Math.floor(y)));
      const x1 = Math.max(0, Math.min(W, Math.ceil(x + w)));
      const y1 = Math.max(0, Math.min(H, Math.ceil(y + h)));
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const i = (py * W + px) * 4;
          buf[i] = 180; buf[i + 1] = 110; buf[i + 2] = 70; buf[i + 3] = 255;
        }
      }
    },
    strokeRect(x, y, w, h) {
      calls.push(['strokeRect', normNum(x), normNum(y), normNum(w), normNum(h), normNum(this.lineWidth)]);
    },
    beginPath() { calls.push(['beginPath']); },
    moveTo(x, y) { calls.push(['moveTo', normNum(x), normNum(y)]); },
    lineTo(x, y) { calls.push(['lineTo', normNum(x), normNum(y)]); },
    rect(x, y, w, h) { calls.push(['rect', normNum(x), normNum(y), normNum(w), normNum(h)]); },
    arc(cx, cy, r, a0 = 0, a1 = Math.PI * 2) { calls.push(['arc', normNum(cx), normNum(cy), normNum(r), normNum(a0), normNum(a1)]); },
    closePath() { calls.push(['closePath']); },
    clip() { calls.push(['clip']); },
    fill() { calls.push(['fill', String(this.fillStyle), normNum(this.globalAlpha)]); },
    stroke() { calls.push(['stroke', String(this.strokeStyle), normNum(this.lineWidth), normNum(this.shadowBlur), normNum(this.globalAlpha)]); },
    fillText(str, x, y) { calls.push(['fillText', String(str), normNum(x), normNum(y)]); },
    measureText(str) { return { width: String(str).length * 10 }; },
    createLinearGradient(x0, y0, x1, y1) {
      const g = { __grad: true, stops: [], addColorStop(t, c) { this.stops.push([normNum(t), String(c)]); } };
      calls.push(['createLinearGradient', normNum(x0), normNum(y0), normNum(x1), normNum(y1)]);
      return g;
    },
    createRadialGradient(x0, y0, r0, x1, y1, r1) {
      const g = { __grad: true, stops: [], addColorStop(t, c) { this.stops.push([normNum(t), String(c)]); } };
      calls.push(['createRadialGradient', normNum(x0), normNum(y0), normNum(r0), normNum(x1), normNum(y1), normNum(r1)]);
      return g;
    },
    drawImage(src, ...rest) {
      calls.push(['drawImage', describeImg(src), ...rest.map(normNum), 'ctm', ...mat.map((v) => +v.toFixed(6))]);
    },
    createImageData(w, h) {
      // HTML5 Canvas 2D spec: width and height must be non-zero positive integers (throws IndexSizeError/RangeError)
      const iw = Math.trunc(Number(w));
      const ih = Math.trunc(Number(h));
      if (!Number.isFinite(iw) || !Number.isFinite(ih) || iw <= 0 || ih <= 0) {
        throw new RangeError(`createImageData: invalid dimensions ${w}x${h}`);
      }
      calls.push(['createImageData', iw, ih]);
      return { width: iw, height: ih, data: new Uint8ClampedArray(iw * ih * 4) };
    },
    getImageData(x, y, w, h) {
      const iw = Math.trunc(Number(w));
      const ih = Math.trunc(Number(h));
      if (!Number.isFinite(iw) || !Number.isFinite(ih) || iw <= 0 || ih <= 0) {
        throw new RangeError(`getImageData: invalid dimensions ${w}x${h}`);
      }
      const out = new Uint8ClampedArray(iw * ih * 4);
      for (let r = 0; r < ih; r++) {
        const sy = Math.trunc(y) + r;
        if (sy < 0 || sy >= H) continue;
        for (let c = 0; c < iw; c++) {
          const sx = Math.trunc(x) + c;
          if (sx < 0 || sx >= W) continue;
          const si = (sy * W + sx) * 4;
          const di = (r * iw + c) * 4;
          out[di] = buf[si]; out[di + 1] = buf[si + 1]; out[di + 2] = buf[si + 2]; out[di + 3] = buf[si + 3];
        }
      }
      return { width: iw, height: ih, data: out };
    },
    putImageData(img, dx, dy) {
      calls.push(['putImageData', img.width, img.height, normNum(dx), normNum(dy), hashBytes(img.data)]);
      for (let r = 0; r < img.height; r++) {
        const ty = Math.trunc(dy) + r;
        if (ty < 0 || ty >= H) continue;
        for (let c = 0; c < img.width; c++) {
          const tx = Math.trunc(dx) + c;
          if (tx < 0 || tx >= W) continue;
          const si = (r * img.width + c) * 4;
          const di = (ty * W + tx) * 4;
          buf[di] = img.data[si]; buf[di + 1] = img.data[si + 1]; buf[di + 2] = img.data[si + 2]; buf[di + 3] = img.data[si + 3];
        }
      }
    },
  };

  let glCtx = null;
  cv.getContext = (kind) => {
    if (kind === '2d') return ctx2d;
    if (env.enableWebGL && (kind === 'webgl' || kind === 'webgl2')) {
      if (!glCtx) glCtx = createMockGl(cv, kind, glLog);
      return glCtx;
    }
    return null;
  };
  return cv;
}

function makeEnv(tplDir, { rs = 1, enableWebGL = false, libs = [], rsAware = false } = {}) {
  const createdCanvases = [];
  const createdImages = [];
  const elements = new Map();

  function makeEl(tag) {
    if (tag === 'canvas') {
      const c = createRecordingCanvas(300, 150, env, `created#${createdCanvases.length}`);
      createdCanvases.push(c);
      return c;
    }
    const el = {
      tagName: tag.toUpperCase(),
      style: {},
      children: [],
      attributes: {},
      innerHTML: '',
      complete: true,
      naturalWidth: 640,
      naturalHeight: 360,
      width: 640,
      height: 360,
      appendChild(ch) { this.children.push(ch); return ch; },
      setAttribute(k, v) { this.attributes[k] = v; },
      addEventListener() {},
    };
    if (tag === 'img') createdImages.push(el);
    return el;
  }

  class MockImage {
    constructor() {
      this.tagName = 'IMG';
      this.complete = true;
      this.naturalWidth = 640;
      this.naturalHeight = 360;
      this.width = 640;
      this.height = 360;
      this._src = '';
    }
    get src() { return this._src; }
    set src(v) {
      this._src = v;
      if (typeof this.onload === 'function') this.onload();
    }
    addEventListener() {}
  }

  const document = {
    body: { children: [], appendChild(ch) { this.children.push(ch); return ch; } },
    createElement: (tag) => makeEl(tag),
    createElementNS: (_ns, tag) => makeEl(tag),
    getElementById: (id) => elements.get(id) || null,
  };

  const env = {
    enableWebGL,
    document,
    createdCanvases,
    createdImages,
    makeCanvas(w, h, tag = 'stage') {
      return createRecordingCanvas(w, h, env, tag);
    },
  };

  const search = rs !== 1 ? `?rs=${rs}` : '';
  const ctx = {
    console,
    performance,
    document,
    Image: MockImage,
    location: { search },
    T3_CONFIG: rsAware ? { fps: 24, start: 0, end: 10, rsAware: true } : { fps: 24, start: 0, end: 10 },
    setTimeout: () => 0,
    clearTimeout: () => {},
    setInterval: () => 0,
    clearInterval: () => {},
    addEventListener: () => {},
  };
  ctx.window = ctx;
  ctx.self = ctx;
  vm.createContext(ctx);

  const loadFrom = (dir, rel) => {
    const full = path.join(dir, rel);
    vm.runInContext(fs.readFileSync(full, 'utf8'), ctx, { filename: full });
  };

  // Load engine from tplDir (baseline engine for BASE_TPL, work engine for WORK_TPL)
  loadFrom(tplDir, 'engine.js');
  // Support libs (always from WORK_TPL — untouched by FIX_F_1 — for ez/moves/gsap)
  loadFrom(WORK_TPL, 'lib/gsap/gsap.min.js');
  loadFrom(WORK_TPL, 'lib/gsap/CustomEase.min.js');
  loadFrom(WORK_TPL, 'lib/gsap-bridge.js');
  loadFrom(WORK_TPL, 'lib/motion/ez.js');
  loadFrom(WORK_TPL, 'lib/motion/probe.js');
  loadFrom(WORK_TPL, 'lib/motion/moves.js');

  for (const rel of libs) {
    loadFrom(tplDir, rel);
  }

  return { ctx, env };
}

function diffCalls(baseCalls, workCalls) {
  const n = Math.max(baseCalls.length, workCalls.length);
  for (let i = 0; i < n; i++) {
    const a = JSON.stringify(baseCalls[i]);
    const b = JSON.stringify(workCalls[i]);
    if (a !== b) {
      return `step ${i} (len ${baseCalls.length} vs ${workCalls.length}): base=${a} | work=${b}`;
    }
  }
  return null;
}

function makePatternCanvas(env, w, h, tag) {
  const c = env.makeCanvas(w, h, tag);
  const b = c._buf;
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const i = (y * w + x) * 4;
      b[i] = (x * 7 + y * 3) & 255;
      b[i + 1] = (x * 5 + y * 11) & 255;
      b[i + 2] = (x * 13 + y * 2) & 255;
      b[i + 3] = 255;
    }
  }
  return c;
}

function compareRs1(name, libs, runFn, { enableWebGL = false } = {}) {
  const A = makeEnv(BASE_TPL, { rs: 1, enableWebGL, libs });
  const B = makeEnv(WORK_TPL, { rs: 1, enableWebGL, libs });
  const rA = runFn(A.ctx, A.env);
  const rB = runFn(B.ctx, B.env);
  const err = diffCalls(rA.calls, rB.calls);
  const extraErr = rA.extra && rB.extra && JSON.stringify(rA.extra) !== JSON.stringify(rB.extra)
    ? `extra: base=${JSON.stringify(rA.extra)} | work=${JSON.stringify(rB.extra)}`
    : null;
  const msg = [err, extraErr].filter(Boolean).join(' ; ');
  check(name, !msg, msg || `(${rA.calls.length} calls identical)`);
}

// ============================================================================
// GROUP 1: Item 1 — Caller ctx.translate(40, 20); ctx.scale(0.8, 0.8) parity at RS=1
//          + caller transform preservation (no setTransform identity reset) at RS=4/3
// ============================================================================
compareRs1(
  'Item1 craft.riso WebGL RS=1 parity under caller translate+scale',
  ['lib/motion/craft.js'],
  (W, env) => {
    const cv = env.makeCanvas(320, 180, 'target');
    const ctx = cv.getContext('2d');
    ctx.translate(40, 20);
    ctx.scale(0.8, 0.8);
    W.T3.fx.riso(ctx, 12, {
      x: 10, y: 12, w: 120, h: 80, seed: 3,
      sep: (g, _f, w, h) => { g.fillStyle = '#ff0000'; g.fillRect(4, 4, w - 8, h - 8); },
    });
    return { calls: cv._calls, extra: { finalCtm: ctx.getTransform() } };
  },
  { enableWebGL: true }
);

compareRs1(
  'Item1 craft.crayonResist WebGL RS=1 parity under caller translate+scale',
  ['lib/motion/craft.js'],
  (W, env) => {
    const cv = env.makeCanvas(320, 180, 'target');
    const ctx = cv.getContext('2d');
    ctx.translate(40, 20);
    ctx.scale(0.8, 0.8);
    W.T3.fx.crayonResist(ctx, {
      x: 10, y: 12, w: 120, h: 80, seed: 4, washProgress: 0.7,
      crayon: (g, w, h) => { g.fillStyle = '#f5d24a'; g.fillRect(8, 8, w - 16, h - 16); },
    });
    return { calls: cv._calls, extra: { finalCtm: ctx.getTransform() } };
  },
  { enableWebGL: true }
);

compareRs1(
  'Item1 crt.crt WebGL (barrel=0) RS=1 parity under caller translate+scale',
  ['lib/motion/crt.js'],
  (W, env) => {
    const cv = env.makeCanvas(320, 180, 'target');
    const ctx = cv.getContext('2d');
    ctx.translate(40, 20);
    ctx.scale(0.8, 0.8);
    W.T3.fx.crt(ctx, 14, {
      x: 10, y: 12, w: 120, h: 80, barrel: 0,
      src: (g, _f, w, h) => { g.fillStyle = '#66aaee'; g.fillRect(0, 0, w, h); },
    });
    return { calls: cv._calls, extra: { finalCtm: ctx.getTransform() } };
  },
  { enableWebGL: true }
);

compareRs1(
  'Item1 crt.crt (barrel>0, no lensWarp fallback) RS=1 parity under caller translate+scale',
  ['lib/motion/crt.js'],
  (W, env) => {
    const cv = env.makeCanvas(320, 180, 'target');
    const ctx = cv.getContext('2d');
    ctx.translate(40, 20);
    ctx.scale(0.8, 0.8);
    W.T3.fx.crt(ctx, 14, {
      x: 10, y: 12, w: 120, h: 80, barrel: 0.14,
      src: (g, _f, w, h) => { g.fillStyle = '#66aaee'; g.fillRect(0, 0, w, h); },
    });
    return { calls: cv._calls, extra: { finalCtm: ctx.getTransform() } };
  },
  { enableWebGL: true }
);

compareRs1(
  'Item1 glow.glow WebGL RS=1 parity under caller translate+scale',
  ['lib/motion/glow.js'],
  (W, env) => {
    const cv = env.makeCanvas(320, 180, 'target');
    const ctx = cv.getContext('2d');
    ctx.translate(40, 20);
    ctx.scale(0.8, 0.8);
    W.T3.fx.glow(ctx, 12, {
      x: 10, y: 12, w: 120, h: 80,
      scene: (g, _f, w, h) => { g.fillStyle = '#223344'; g.fillRect(0, 0, w, h); },
      emissive: (g, _f, w, h) => { g.fillStyle = '#ffffff'; g.fillRect(20, 20, 30, 30); },
    });
    return { calls: cv._calls, extra: { finalCtm: ctx.getTransform() } };
  },
  { enableWebGL: true }
);

compareRs1(
  'Item1 glow.celLightBands RS=1 parity under caller translate+scale',
  ['lib/motion/glow.js'],
  (W, env) => {
    const cv = env.makeCanvas(320, 180, 'target');
    const ctx = cv.getContext('2d');
    ctx.translate(40, 20);
    ctx.scale(0.8, 0.8);
    W.T3.fx.celLightBands(
      ctx,
      (g, _f, w, h) => { g.fillStyle = '#334455'; g.fillRect(0, 0, w, h); },
      (g, _f, w, h) => { g.fillStyle = '#ffeeaa'; g.fillRect(0, 10, w, 12); },
      { x: 10, y: 12, w: 120, h: 80 }
    );
    return { calls: cv._calls, extra: { finalCtm: ctx.getTransform() } };
  }
);

compareRs1(
  'Item1 inklayers.composite WebGL RS=1 parity under caller translate+scale',
  ['lib/motion/inklayers.js'],
  (W, env) => {
    const cv = env.makeCanvas(320, 180, 'target');
    const ctx = cv.getContext('2d');
    const rig = W.T3.fx.inkLayers.createRig(120, 80, ctx);
    ctx.translate(40, 20);
    ctx.scale(0.8, 0.8);
    W.T3.fx.inkLayers.composite(ctx, rig, { x: 10, y: 12, w: 120, h: 80 });
    return { calls: cv._calls, extra: { finalCtm: ctx.getTransform() } };
  },
  { enableWebGL: true }
);

// Item 1 RS > 1 check: none of the 7 blit sites may call setTransform(1,0,0,1,0,0) on caller ctx;
// instead each must compose scale(1/R, 1/R) on top of caller CTM (baseTransform(R) * translate(40,20) * scale(0.8,0.8)).
{
  const checkRsGt1TransformPreserved = (name, libs, invoke) => {
    const { ctx: W, env } = makeEnv(WORK_TPL, { rs: 1.3333333, rsAware: true, enableWebGL: true, libs });
    const R = W.T3.RS;
    const cv = env.makeCanvas(Math.round(320 * R), Math.round(180 * R), 'target');
    const c2d = cv.getContext('2d');
    W.T3.baseTransform(c2d);
    c2d.translate(40, 20);
    c2d.scale(0.8, 0.8);
    const beforeLen = cv._calls.length;
    invoke(W, c2d, cv);
    const added = cv._calls.slice(beforeLen);
    const hasIdentityReset = added.some((c) => c[0] === 'setTransform' && c[1] === 1 && c[4] === 1 && c[5] === 0 && c[6] === 0);
    const drawCall = added.find((c) => c[0] === 'drawImage');
    // Expected CTM during drawImage: S(R) * T(40,20) * S(0.8) * S(1/R) => a=0.8, d=0.8, e=40*R, f=20*R
    let ctmOk = false;
    if (drawCall) {
      const ci = drawCall.indexOf('ctm');
      const [a, b, c, d, e, f] = drawCall.slice(ci + 1);
      ctmOk = Math.abs(a - 0.8) < 1e-4 && Math.abs(b) < 1e-4 && Math.abs(c) < 1e-4
        && Math.abs(d - 0.8) < 1e-4 && Math.abs(e - 40 * R) < 1e-3 && Math.abs(f - 20 * R) < 1e-3;
    }
    const endM = c2d.getTransform();
    const restoredOk = Math.abs(endM.a - 0.8 * R) < 1e-4 && Math.abs(endM.e - 40 * R) < 1e-3;
    check(
      `Item1 RS=4/3 ${name} preserves caller transform without setTransform identity reset`,
      !hasIdentityReset && ctmOk && restoredOk,
      `identityReset=${hasIdentityReset} ctmOk=${ctmOk} restoredOk=${restoredOk} draw=${JSON.stringify(drawCall)}`
    );
  };

  checkRsGt1TransformPreserved('craft.riso', ['lib/motion/craft.js'], (W, c2d) => {
    W.T3.fx.riso(c2d, 12, { x: 10, y: 12, w: 120, h: 80, sep: (g, _f, w, h) => g.fillRect(0, 0, w, h) });
  });
  checkRsGt1TransformPreserved('craft.crayonResist', ['lib/motion/craft.js'], (W, c2d) => {
    W.T3.fx.crayonResist(c2d, { x: 10, y: 12, w: 120, h: 80, crayon: (g, w, h) => g.fillRect(0, 0, w, h) });
  });
  checkRsGt1TransformPreserved('crt.crt (barrel=0)', ['lib/motion/crt.js'], (W, c2d) => {
    W.T3.fx.crt(c2d, 14, { x: 10, y: 12, w: 120, h: 80, barrel: 0, src: (g, _f, w, h) => g.fillRect(0, 0, w, h) });
  });
  checkRsGt1TransformPreserved('crt.crt (barrel>0 no lensWarp)', ['lib/motion/crt.js'], (W, c2d) => {
    W.T3.fx.crt(c2d, 14, { x: 10, y: 12, w: 120, h: 80, barrel: 0.14, src: (g, _f, w, h) => g.fillRect(0, 0, w, h) });
  });
  checkRsGt1TransformPreserved('glow.glow', ['lib/motion/glow.js'], (W, c2d) => {
    W.T3.fx.glow(c2d, 12, { x: 10, y: 12, w: 120, h: 80, scene: (g, _f, w, h) => g.fillRect(0, 0, w, h), emissive: (g) => g.fillRect(5, 5, 10, 10) });
  });
  checkRsGt1TransformPreserved('glow.celLightBands', ['lib/motion/glow.js'], (W, c2d) => {
    W.T3.fx.celLightBands(c2d, (g, _f, w, h) => g.fillRect(0, 0, w, h), (g, _f, w) => g.fillRect(0, 0, w, 10), { x: 10, y: 12, w: 120, h: 80 });
  });
  checkRsGt1TransformPreserved('inklayers.composite', ['lib/motion/inklayers.js'], (W, c2d) => {
    const rig = W.T3.fx.inkLayers.createRig(120, 80, c2d);
    W.T3.fx.inkLayers.composite(c2d, rig, { x: 10, y: 12, w: 120, h: 80 });
  });
}

// ============================================================================
// GROUP 2: Item 2 — Fractional width/height (incl. 453.6 from layers/demo.js:13)
// ============================================================================
const FRAC_W = 1920 * 0.42; // 806.4
const FRAC_H = 1080 * 0.42; // 453.6

compareRs1(
  'Item2 meshwarp.js fractional 806.4x453.6 RS=1 size (trunc 806x453) & full call sequence parity',
  ['lib/meshwarp.js'],
  (W, env) => {
    const layer = env.document.createElement('div');
    const img = makePatternCanvas(env, 400, 300, 'srcImg');
    const mw = W.T3.meshwarp(layer, { img, width: FRAC_W, height: FRAC_H, cols: 3, rows: 3, seam: 1.2 });
    mw.render(W.T3.meshwarp.sway({ t: 0.4, root: [0.5, 0.2], dir: [1, 0.1], amp: 30, speed: 0.45, lag: 1.0 }));
    return {
      calls: mw.canvas._calls,
      extra: { w: mw.canvas.width, h: mw.canvas.height, writes: mw.canvas._sizeWrites },
    };
  }
);

compareRs1(
  'Item2 accents.js fractional 806.4x453.6 RS=1 size (trunc 806x453) & full call sequence parity',
  ['lib/accents.js'],
  (W, env) => {
    const layer = env.document.createElement('div');
    const acc = W.T3.accents(layer, { W: FRAC_W, H: FRAC_H, family: 'mix', seed: 7, count: 4 });
    acc.render(12, { on: true, wash: 0.25 });
    return {
      calls: acc.canvas._calls,
      extra: { w: acc.canvas.width, h: acc.canvas.height, writes: acc.canvas._sizeWrites },
    };
  }
);

compareRs1(
  'Item2 depth3d.js fractional 806.4x453.6 RS=1 size (trunc 806x453) & viewport parity',
  ['lib/depth3d.js'],
  (W, env) => {
    const layer = env.document.createElement('div');
    const d3 = W.T3.depth3d(layer, { width: FRAC_W, height: FRAC_H, color: 'c.png', depth: 'd.png' });
    d3.render({ x: 0.02, y: -0.01, dolly: 0.05, dof: 0.8 });
    return {
      calls: d3.canvas._glLog.calls,
      extra: { w: d3.canvas.width, h: d3.canvas.height, writes: d3.canvas._sizeWrites },
    };
  },
  { enableWebGL: true }
);

compareRs1(
  'Item2 sequence.js fractional 806.4x453.6 RS=1 size (trunc 806x453) & full call sequence parity',
  ['lib/sequence.js'],
  (W, env) => {
    const layer = env.document.createElement('div');
    const seq = W.T3.sequence(layer, { dir: 'seq', mask: 'msk', count: 3, width: FRAC_W, height: FRAC_H, frac: true });
    seq.render(0.5);
    return {
      calls: seq.canvas._calls,
      extra: {
        w: seq.canvas.width,
        h: seq.canvas.height,
        writes: seq.canvas._sizeWrites,
        mcSizes: env.createdCanvases.slice(1).map((c) => [c.width, c.height, c._sizeWrites]),
      },
    };
  }
);

// ============================================================================
// GROUP 3: Item 3 — cuts.js source size (640x360) != target rect (x=50,y=30,w=320,h=180)
// ============================================================================
compareRs1(
  'Item3 cuts.panelsMerge 640x360 source into 320x180 rect RS=1 9-arg drawImage parity',
  ['lib/motion/cuts.js'],
  (W, env) => {
    const cv = env.makeCanvas(640, 360, 'target');
    const ctx = cv.getContext('2d');
    const srcA = makePatternCanvas(env, 640, 360, 'srcA');
    const srcB = makePatternCanvas(env, 640, 360, 'srcB');
    W.T3.trans.panelsMerge(ctx, 7, {
      panels: [
        { rect: [0, 0, 160, 180], src: srcA },
        { rect: [160, 0, 160, 180], src: srcB },
      ],
      to: srcB,
      at: 0, dur: 10,
      x: 50, y: 30, w: 320, h: 180,
    });
    return { calls: cv._calls };
  }
);

compareRs1(
  'Item3 cuts.centerGate 640x360 source into 320x180 rect RS=1 9-arg drawImage parity',
  ['lib/motion/cuts.js'],
  (W, env) => {
    const cv = env.makeCanvas(640, 360, 'target');
    const ctx = cv.getContext('2d');
    const srcA = makePatternCanvas(env, 640, 360, 'srcA');
    const srcB = makePatternCanvas(env, 640, 360, 'srcB');
    W.T3.trans.centerGate(ctx, 6, {
      from: srcA, to: srcB,
      at: 0, dur: 16,
      x: 50, y: 30, w: 320, h: 180,
    });
    return { calls: cv._calls };
  }
);

// ============================================================================
// GROUP 4: Item 5 — crt.js fractional region { x: 10.4, y: 20.6, w: 100.5, h: 70.5 }
// ============================================================================
compareRs1(
  'Item5 crt.crt fractional region {10.4, 20.6, 100.5, 70.5} callback [101,71] & lensWarp opts parity',
  ['lib/motion/crt.js'],
  (W, env) => {
    const cv = env.makeCanvas(320, 180, 'target');
    const ctx = cv.getContext('2d');
    const cbArgs = [];
    const warpArgs = [];
    // Attach a recording stub lensWarp on T3.fx (clone frozen T3.fx first)
    W.T3.fx = Object.assign({}, W.T3.fx, {
      lensWarp(_ctx, src, opts) {
        warpArgs.push({ srcW: src.width, srcH: src.height, opts });
      },
    });
    W.T3.fx.crt(ctx, 14, {
      x: 10.4, y: 20.6, w: 100.5, h: 70.5, barrel: 0.14, force2D: true,
      src: (g, f, w, h) => {
        cbArgs.push([f, w, h]);
        g.fillStyle = '#cc8844';
        g.fillRect(0, 0, w, h);
      },
    });
    return { calls: cv._calls, extra: { cbArgs, warpArgs } };
  }
);

// ============================================================================
// GROUP 5: Item 6 — inklayers.js width <= 0 throws (matches baseline spec behavior)
// ============================================================================
{
  const runThrowCheck = (tplDir, opts) => {
    const { ctx: W, env } = makeEnv(tplDir, { rs: 1, libs: ['lib/motion/inklayers.js'] });
    const cv = env.makeCanvas(120, 80, 'target');
    const ctx = cv.getContext('2d');
    const rig = W.T3.fx.inkLayers.createRig(120, 80, ctx);
    try {
      W.T3.fx.inkLayers.composite(ctx, rig, Object.assign({ force2D: true }, opts));
      return { threw: false };
    } catch (e) {
      return { threw: true, name: e.name, message: e.message };
    }
  };
  for (const [label, opts] of [
    ['w=0', { w: 0, h: 40 }],
    ['w=-5', { w: -5, h: 40 }],
    ['x>=canvas.width', { x: 140 }],
  ]) {
    const b = runThrowCheck(BASE_TPL, opts);
    const w = runThrowCheck(WORK_TPL, opts);
    check(
      `Item6 inklayers.composite throws on ${label} (baseline=${b.threw}, work=${w.threw})`,
      b.threw && w.threw,
      `base=${JSON.stringify(b)} work=${JSON.stringify(w)}`
    );
  }
}

// ============================================================================
// GROUP 6: Items 9, 11, 12 — CRT grille branch, card3d stage units, depth3d log2(RS), reveal.ink from.width
// ============================================================================

// Item 9: CRT WebGL shader has explicit RS<=1.0001 branch with original mod(floor(P.x), 3.0) + RS>1 box integral
{
  const { ctx: W, env } = makeEnv(WORK_TPL, { rs: 1, enableWebGL: true, libs: ['lib/motion/crt.js'] });
  const cv = env.makeCanvas(64, 48, 'target');
  const ctx = cv.getContext('2d');
  W.T3.fx.crt(ctx, 5, { barrel: 0, src: (g, _f, w, h) => g.fillRect(0, 0, w, h) });
  const glCv = env.createdCanvases.find((c) => c._glLog.shaders.length > 0);
  const fsSrc = glCv ? (glCv._glLog.shaders.find((s) => s.type === 0x8b30) || {}).src || '' : '';
  const hasGuard = /if\s*\(\s*uRs\s*<=\s*1\.0001\s*\)/.test(fsSrc);
  const hasOrigGrille = fsSrc.includes('float gx = mod(floor(P.x), 3.0);');
  const hasBoxIntegral = fsSrc.includes('P.x - 0.5 / uRs');
  check(
    'Item9 crt.js WebGL CRT_FS uses verbatim mod(floor(P.x), 3.0) for uRs<=1.0001 and box-integral for uRs>1',
    hasGuard && hasOrigGrille && hasBoxIntegral,
    `hasGuard=${hasGuard} hasOrigGrille=${hasOrigGrille} hasBoxIntegral=${hasBoxIntegral}`
  );
}

// Item 9 CPU RS=1 pixel-for-pixel parity with baseline
compareRs1(
  'Item9 crt.js CPU fallback RS=1 pixel-exact parity with baseline',
  ['lib/motion/crt.js'],
  (W, env) => {
    const cv = env.makeCanvas(60, 40, 'target');
    const ctx = cv.getContext('2d');
    const src = makePatternCanvas(env, 60, 40, 'src');
    W.T3.fx.crt(ctx, 9, { src, barrel: 0, grille: 0.2, scanline: 0.25, force2D: true });
    return { calls: cv._calls, extra: { hash: hashBytes(cv._buf) } };
  }
);

// Item 11: card3d.js explicit width/height scaled by RS; omitted width/height uses drawingBufferSize without double-scaling
{
  const makeMockThree = () => ({
    UnsignedIntType: 1, NearestFilter: 2, RGBAFormat: 3, UnsignedByteType: 4, HalfFloatType: 5,
    CustomBlending: 6, AddEquation: 7, OneFactor: 8, OneMinusSrcAlphaFactor: 9,
    WebGLRenderer: class {},
    Vector2: class { constructor(x = 0, y = 0) { this.x = x; this.y = y; } },
    Vector3: class { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } },
    Vector4: class { constructor(x = 0, y = 0, z = 0, w = 0) { this.x = x; this.y = y; this.z = z; this.w = w; } },
    Color: class { constructor(c = 0) { this.r = 0; this.g = 0; this.b = 0; this.c = c; } },
    Scene: class { constructor() { this.children = []; } add(o) { this.children.push(o); } },
    DepthTexture: class { constructor(w, h) { this.width = w; this.height = h; } dispose() {} },
    WebGLRenderTarget: class { constructor(w, h) { this.width = w; this.height = h; this.texture = {}; } dispose() {} },
    BufferGeometry: class { setAttribute() {} dispose() {} },
    BufferAttribute: class {},
    OrthographicCamera: class {},
    ShaderMaterial: class { constructor(o) { this.uniforms = (o && o.uniforms) || {}; } dispose() {} },
    RawShaderMaterial: class { constructor(o) { this.uniforms = (o && o.uniforms) || {}; } dispose() {} },
    Mesh: class { constructor(g, m) { this.geometry = g; this.material = m; } },
  });

  const { ctx: W } = makeEnv(WORK_TPL, { rs: 1.3333333, rsAware: true, libs: ['lib/card3d.js'] });
  W.THREE = makeMockThree();
  const mockRenderer = {
    domElement: { width: 2560, height: 1440 },
    getDrawingBufferSize(v) { v.x = 2560; v.y = 1440; return v; },
  };
  const explicit = W.T3.three.card3d.create({ renderer: mockRenderer, width: 1920, height: 1080 });
  const omitted = W.T3.three.card3d.create({ renderer: mockRenderer });
  check(
    'Item11 card3d.create({ width: 1920, height: 1080 }) scales by RS=4/3 to 2560x1440',
    explicit.depthRT.width === 2560 && explicit.depthRT.height === 1440,
    `got ${explicit.depthRT.width}x${explicit.depthRT.height}`
  );
  check(
    'Item11 card3d.create({ renderer }) (omitted width/height) uses getDrawingBufferSize 2560x1440',
    omitted.depthRT.width === 2560 && omitted.depthRT.height === 1440,
    `got ${omitted.depthRT.width}x${omitted.depthRT.height}`
  );
}

// Item 12: depth3d.js shader includes log2(RS) LOD bias on both D (line 33) and C (line 48)
{
  const { ctx: W, env } = makeEnv(WORK_TPL, { rs: 1.3333333, rsAware: true, enableWebGL: true, libs: ['lib/depth3d.js'] });
  const layer = env.document.createElement('div');
  const d3 = W.T3.depth3d(layer, { width: 1920, height: 1080, color: 'c.png', depth: 'd.png' });
  d3.render({ x: 0.01, dof: 0.8 });
  const fsSrc = (d3.canvas._glLog.shaders.find((s) => s.type === 0x8b30) || {}).src || '';
  const logMatches = fsSrc.match(/log2\s*\(/g) || [];
  const hasDlodBias = /texture\(\s*D\s*,\s*s\s*,\s*dlod\s*\+\s*log2\(/.test(fsSrc);
  const hasColBias = /texture\(\s*C\s*,\s*clamp\([^)]+\)\s*,\s*blur\s*\+\s*log2\(/.test(fsSrc);
  const uRsVal = d3.canvas._glLog.uniforms.uRs && d3.canvas._glLog.uniforms.uRs[0];
  check(
    'Item12 depth3d.js FS adds log2(uRs) to both depthAt and color texture LOD bias',
    hasDlodBias && hasColBias && Math.abs((uRsVal || 0) - W.T3.RS) < 1e-6,
    `logMatches=${logMatches.length} hasDlodBias=${hasDlodBias} hasColBias=${hasColBias} uRs=${uRsVal}`
  );
}

// Item 12: reveal.js T3.mv.ink respects from.width/height at RS > 1 + RS = 1 parity
compareRs1(
  'Item12 reveal.js T3.mv.ink RS=1 parity when from.width < ctx.canvas.width',
  ['lib/motion/reveal.js'],
  (W, env) => {
    const cv = env.makeCanvas(1920, 1080, 'target');
    const ctx = cv.getContext('2d');
    const fromCv = makePatternCanvas(env, 640, 360, 'fromCv');
    const toCv = makePatternCanvas(env, 640, 360, 'toCv');
    W.T3.mv.ink(ctx, 0, { from: fromCv, to: toCv, at: 5, dur: 12 });
    return { calls: cv._calls };
  }
);

{
  const { ctx: W, env } = makeEnv(WORK_TPL, { rs: 1.3333333, rsAware: true, libs: ['lib/motion/reveal.js'] });
  const R = W.T3.RS;
  const cv = env.makeCanvas(Math.round(1920 * R), Math.round(1080 * R), 'target');
  const ctx = cv.getContext('2d');
  W.T3.baseTransform(ctx);
  // 640x360 stageCanvas has physical backing 853x480 and CSS 640px x 360px
  const fromSc = W.T3.stageCanvas({ w: 640, h: 360 });
  const toSc = W.T3.stageCanvas({ w: 640, h: 360 });
  W.T3.mv.ink(ctx, 0, { from: fromSc.canvas, to: toSc.canvas, at: 5, dur: 12 });
  const drawCall = cv._calls.find((c) => c[0] === 'drawImage');
  // drawImage(o.from, 0, 0, W, H) => args indices 2,3,4,5 should be 0, 0, 640, 360 (NOT 1920, 1080)
  const okStage = !!drawCall && drawCall[4] === 640 && drawCall[5] === 360;
  check(
    'Item12 reveal.js T3.mv.ink respects from.width/height at RS=4/3 (640x360, not 1920x1080)',
    okStage,
    `draw=${JSON.stringify(drawCall)}`
  );
}

console.log(`# test_rs1_parity: ${passCount} passed, ${failCount} failed`);
process.exitCode = failCount ? 1 : 0;
