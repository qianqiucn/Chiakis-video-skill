/* lib/look.js — 画面处理的底座：印版（bakePrint / drawPrint）、每镜外衣（coat）、着色 tint、程序纹理，加上给 print.js / glow.js / tube.js 共用的一台 WebGL（T3.look.gl）。
 *
 * 2K 是 lib/rs2k.js 在画布外面统一放大——
 *   画布.width 读出来永远是 1920，setTransform(1,0,0,1,0,0) 被换成带倍率的基矩阵，drawImage 被包过；两套一起用会放大两次。
 *   所以这里：2D 全按舞台坐标画；要自己开的离屏画布，用 T3.look.k(目标画布) 取「背后像素 / 舞台像素」的倍率，只用来定缓冲大小，从不乘进几何尺寸。
 *   没有 rs2k（普通 1 倍出帧）时倍率恒为 1，行为不变。
 *
 * 加载（index.html 里 engine.js、lib/motion/ez.js 之后、lib/rs2k.js 之后，片段之前）：
 *   <script src="lib/look.js"></script>
 *   <script src="lib/motion/print.js"></script>   <!-- T3.fx.benDay / riso / risoAt -->
 *   <script src="lib/motion/glow.js"></script>    <!-- T3.fx.glow / T3.mv.sheen -->
 *   <script src="lib/motion/tube.js"></script>    <!-- T3.fx.crt / lensWarp -->
 *   <script src="lib/motion/prism3d.js"></script> <!-- T3.three.prismOverlay（要 three r187，见该文件头） -->
 *
 * API（默认值写在括号里）：
 *   T3.look.k(canvas) → 倍率：画布恰好是 1920×1080 且页面带 rs2k 的 ?rs= 时返回 rs2k 的倍率（如 4/3），否则 1。
 *   T3.look.gl() → 共用 WebGL 小工具 { canvas, gl, size(pw, ph), prog(key, fragSrc, flip = true), u(prog, name), tex(w, h), upload(tex, src), named(name), draw() } 或 null（没有 WebGL）。
 *        整页只开这一个上下文；vUv 原点在左上（flip = true），贴图按画布原样上传、不翻。
 *        用 gl.drawingBufferWidth / Height 当真实像素数，不要读 canvas.width。
 *   T3.look.tint(canvasOrImg, color) → 缓存好的「按 alpha 重新上色」画布。
 *   T3.look.makeTexture(kind, { w = 960, h = 540, seed = 1 }) → 程序生成的外衣纹理（缓存）。kind: 'grain'（中灰底、soft-light 用）、
 *        'dust'（黑底、稀疏白点和短纤维、screen 用）、'paper'（浅灰纸纤维、multiply 用）。没有素材图时给 coat 用。
 *   T3.look.bakePrint(img, h = 1080) → 印版 { key, sil, ls, shd, dotA, dotK, w, h }：把一张立绘拆成墨线、剪影、斜线网、暗部、两张圆点网。
 *        烘焙分辨率 = h × k（2K 下烘得更细），圆点间距按显示高度算，所以 1 倍和 2K 下点距的显示大小一样。读像素发生在
 *        willReadFrequently 画布上（rs2k 的免放大通道），不会读到被放大的 1920×1080 画布的左上 75%。
 *   T3.look.drawPrint(ctx, baked, mode, { a = '#1342FF', b = '#E81C4F', paper = '#F4EFE6', ink = '#111216',
 *        x = 960, y = 540, h = baked.h, rot = 0, flip = false, alpha = 1, off = 0, ang = -0.62, k = true, bAlpha = 0.92 })
 *        mode: 'screen'（套色 + 斜线网）| 'dots'（圆点网，k:false 去黑版）| 'neg'（反白）| 'sil'（剪影压色）| 'two'（双色斜线错位）| 其余 = 只画墨线。
 *        x / y 是立绘中心、h 是显示高度（舞台 px；默认 = 烘焙时给的 h），off 是 a / b 两版错位的像素数，ang 是错位方向（弧度）。
 *   T3.look.coat(ctx, f, { paper, paperAlpha = 0.26, paperBlend = 'multiply', grain, grainAlpha = 0.14, grainBlend = 'soft-light',
 *        dust, dustAlpha = 0.18, dustBlend = 'screen', scanline = 0, scanlineStep = 4, jitter = 8, faceGuard = null, width, height })
 *        每镜各调的外衣：纸纹 / 颗粒 / 灰尘 / 扫描线，每层 alpha 为 0（或不给图）就关；每帧随机抖位置（T3.rand(整数帧, 盐)）。
 *        paper / grain / dust 是图（canvas 或 Image，可用 makeTexture 生成）；faceGuard = { x, y, r, strength = 0.85 } 在脸上挖一个软圆不加外衣。
 *        贴在画幅上（不跟摄影机），放在这一镜所有内容之后、净层（片名、对白、编号）之前。
 *
 * 用哪几拍：coat 是质感底，一直挂着不算平面动效；每个镜头换一套配比才算「按段换」。
 *   drawPrint 的 off（错位）可以在撞击拍上给 8–14 px 再 6 帧内回零，那才是有起止的印版动作。
 * 哪些镜适合：立绘登场镜（印版）、硬板 / 档案感的段落（外衣 + 纸纹）、录像带回忆段（扫描线）。
 */
(function () {
  'use strict';
  const T3 = window.T3;
  if (!T3) throw new Error('lib/look.js: load engine.js before lib/look.js');
  if (T3.look) throw new Error('lib/look.js: T3.look already exists; remove the conflicting definition before loading look.js');
  const W0 = 1920, H0 = 1080, PI = Math.PI;
  const clamp = (v, a = 0, b = 1) => (v < a ? a : v > b ? b : v);

  // ---- 倍率：背后像素 / 舞台像素，只用来定缓冲大小 ----
  const rs2k = () => (typeof window.__RS2K === 'number' && window.__RS2K > 1 ? window.__RS2K : (typeof T3.RS === 'number' && T3.RS > 1 ? T3.RS : 1));
  const kOf = (cv) => (cv && cv.width === W0 && cv.height === H0 ? rs2k() : 1);

  function mkCv(w, h, readable) {
    const c = document.createElement('canvas');
    c.width = Math.max(1, Math.round(w));
    c.height = Math.max(1, Math.round(h));
    if (readable) c.getContext('2d', { willReadFrequently: true });   // rs2k 的免放大通道：先开上下文，之后读写的就是真实像素
    return c;
  }
  const ctx2 = (c, readable) => (readable ? c.getContext('2d', { willReadFrequently: true }) : c.getContext('2d'));

  // ---- 共用 WebGL ----
  let G = null;
  const VS_FLIP = 'attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); gl_Position = vec4(aPos, 0.0, 1.0); }';
  const VS_RAW = 'attribute vec2 aPos; varying vec2 vUv; void main(){ vUv = aPos * 0.5 + 0.5; gl_Position = vec4(aPos, 0.0, 1.0); }';
  function gl2d() {
    if (G && G.fail) return null;
    if (G && !G.gl.isContextLost()) return G;
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 16; canvas.height = 16;
      const gl = canvas.getContext('webgl', { alpha: true, premultipliedAlpha: false, antialias: false, depth: false, stencil: false, preserveDrawingBuffer: true });
      if (!gl) { G = { fail: true }; return null; }
      const vbo = gl.createBuffer();
      gl.bindBuffer(gl.ARRAY_BUFFER, vbo);
      gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1, -1, 1, -1, -1, 1, 1, 1]), gl.STATIC_DRAW);
      gl.enableVertexAttribArray(0);
      gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
      const progs = Object.create(null);
      const st = {
        canvas, gl, vbo, progs, names: Object.create(null),
        size(pw, ph) { if (canvas.width !== pw || canvas.height !== ph) { canvas.width = pw; canvas.height = ph; } },
        prog(key, frag, flip = true) {
          const hit = progs[key];
          if (hit) { gl.useProgram(hit.p); gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0); return hit; }
          const mk = (t, s) => { const sh = gl.createShader(t); gl.shaderSource(sh, s); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) { const log = gl.getShaderInfoLog(sh); gl.deleteShader(sh); throw new Error('lib/look.js: shader "' + key + '" failed: ' + log); } return sh; };
          const vs = mk(gl.VERTEX_SHADER, flip ? VS_FLIP : VS_RAW), fs = mk(gl.FRAGMENT_SHADER, frag);
          const p = gl.createProgram();
          gl.attachShader(p, vs); gl.attachShader(p, fs);
          gl.bindAttribLocation(p, 0, 'aPos');
          gl.linkProgram(p);
          gl.deleteShader(vs); gl.deleteShader(fs);
          if (!gl.getProgramParameter(p, gl.LINK_STATUS)) throw new Error('lib/look.js: program "' + key + '" failed to link');
          const entry = { p, locs: Object.create(null) };
          progs[key] = entry;
          gl.useProgram(p);
          gl.bindBuffer(gl.ARRAY_BUFFER, vbo); gl.enableVertexAttribArray(0); gl.vertexAttribPointer(0, 2, gl.FLOAT, false, 0, 0);
          return entry;
        },
        u(entry, name) { if (!(name in entry.locs)) entry.locs[name] = gl.getUniformLocation(entry.p, name); return entry.locs[name]; },
        /** 新建一张线性、夹边的贴图（可选尺寸，null 数据） */
        tex(w, h) {
          const t = gl.createTexture();
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE);
          gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
          if (w && h) gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, w, h, 0, gl.RGBA, gl.UNSIGNED_BYTE, null);
          return t;
        },
        /** 把一张 2D 画布 / 图传进贴图（不翻转、不预乘） */
        upload(t, src) {
          gl.bindTexture(gl.TEXTURE_2D, t);
          gl.pixelStorei(gl.UNPACK_FLIP_Y_WEBGL, false);
          gl.pixelStorei(gl.UNPACK_PREMULTIPLY_ALPHA_WEBGL, false);
          gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGBA, gl.RGBA, gl.UNSIGNED_BYTE, src);
        },
        /** 按名字缓存的贴图：随上下文走（上下文丢了重开，旧贴图跟着作废，不会拿旧句柄去用） */
        named(name) { return (st.names[name] || (st.names[name] = st.tex())); },
        draw() { gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4); },
        vsRaw: VS_RAW,
      };
      G = st;
      return st;
    } catch (e) {
      if (e && /shader|program/.test(String(e.message))) throw e;
      G = { fail: true };
      return null;
    }
  }

  // ---- 1. tint ----
  const TINT_CACHE = new WeakMap();
  function tint(src, color) {
    let m = TINT_CACHE.get(src);
    if (!m) TINT_CACHE.set(src, (m = {}));
    if (m[color]) return m[color];
    const w = src.naturalWidth || src.width || 1, h = src.naturalHeight || src.height || 1;
    const o = mkCv(w, h), x = o.getContext('2d');
    x.drawImage(src, 0, 0, w, h);
    x.globalCompositeOperation = 'source-in';
    x.fillStyle = color;
    x.fillRect(0, 0, w, h);
    return (m[color] = o);
  }

  // ---- 2. 程序纹理（没有素材图时给 coat 用；整数哈希由 T3.rand(seed) 定种子，所以同种子永远同一张） ----
  const TEX_CACHE = new Map();
  function makeTexture(kind, opts = {}) {
    const w = Math.max(8, Math.round(opts.w || 960)), h = Math.max(8, Math.round(opts.h || 540)), seed = opts.seed == null ? 1 : +opts.seed;
    const key = `${kind}|${w}x${h}|${seed}`;
    if (TEX_CACHE.has(key)) return TEX_CACHE.get(key);
    const base = Math.floor(T3.rand(seed, 911, w) * 4294967295) | 0;
    const hash = (x, y, s) => {
      let n = (Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263) + Math.imul(s | 0, 2246822519) + base) | 0;
      n = Math.imul(n ^ (n >>> 13), 1274126177);
      return ((n ^ (n >>> 16)) >>> 0) / 4294967296;
    };
    const c = mkCv(w, h, true), x = c.getContext('2d', { willReadFrequently: true });
    const img = x.createImageData(w, h), d = img.data;
    if (kind === 'grain') {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const v = Math.round(128 + (hash(i, j, 1) + hash(i, j, 2) - 1) * 150);
        const o = (j * w + i) * 4; d[o] = d[o + 1] = d[o + 2] = clamp(v, 0, 255); d[o + 3] = 255;
      }
    } else if (kind === 'paper') {
      for (let j = 0; j < h; j++) for (let i = 0; i < w; i++) {
        const fib = hash(i >> 2, j, 3) * 0.5 + hash(i, j >> 3, 4) * 0.5;
        const v = Math.round(215 + 40 * fib - 14 * hash(i, j, 5));
        const o = (j * w + i) * 4; d[o] = v; d[o + 1] = v - 3; d[o + 2] = v - 10; d[o + 3] = 255;
      }
    } else if (kind === 'dust') {
      for (let i = 3; i < d.length; i += 4) d[i] = 255;
      x.putImageData(img, 0, 0);
      x.fillStyle = '#fff';
      const n = Math.round((w * h) / 2600);
      for (let k = 0; k < n; k++) {
        const px = hash(k, 1, 7) * w, py = hash(k, 2, 7) * h, r = 0.5 + hash(k, 3, 7) * 1.6, a = 0.25 + hash(k, 4, 7) * 0.75;
        x.globalAlpha = a;
        if (hash(k, 5, 7) < 0.3) { x.fillRect(px, py, 1 + hash(k, 6, 7) * 7, 0.7); } else { x.beginPath(); x.arc(px, py, r, 0, 2 * PI); x.fill(); }
      }
      x.globalAlpha = 1;
      TEX_CACHE.set(key, c);
      return c;
    } else {
      throw new Error('lib/look.js: makeTexture kind must be grain, dust or paper (got ' + kind + ')');
    }
    x.putImageData(img, 0, 0);
    TEX_CACHE.set(key, c);
    return c;
  }

// ---- 3. 印版烘焙与绘制 ----
  const PRINT_CACHE = new Map();
  function bakePrint(img, hTarget = 1080) {
    if (!img) return null;
    const nw = img.naturalWidth || img.width || 0, nh = img.naturalHeight || img.height || 0;
    if (!nw || !nh) return null;
    const k = rs2k();
    const ht = Math.round((hTarget || 1080) * k);
    const cacheKey = (img.src || '') + '@' + ht + ':' + nw + 'x' + nh;
    if (img.src && PRINT_CACHE.has(cacheKey)) return PRINT_CACHE.get(cacheKey);

    const sc = ht / nh, w = Math.max(1, Math.round(nw * sc)), h = ht;
    const src = mkCv(w, h, true), xs = ctx2(src, true);
    xs.drawImage(img, 0, 0, w, h);
    const S = xs.getImageData(0, 0, w, h).data, N = w * h;
    const L = new Float32Array(N), A = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const a = S[i * 4 + 3] / 255;
      A[i] = a;
      L[i] = a < 0.02 ? 1 : ((0.299 * S[i * 4] + 0.587 * S[i * 4 + 1] + 0.114 * S[i * 4 + 2]) / 255) * a + (1 - a);
    }
    // 连续灰度图，糊一下：斜线密度变成平滑的明暗
    const gl_ = mkCv(w, h, true), xg = ctx2(gl_, true), gd = xg.createImageData(w, h);
    for (let i = 0; i < N; i++) {
      const v = L[i] * 255;
      gd.data[i * 4] = gd.data[i * 4 + 1] = gd.data[i * 4 + 2] = v;
      gd.data[i * 4 + 3] = 255;
    }
    xg.putImageData(gd, 0, 0);
    const bl = mkCv(w, h, true), xb = ctx2(bl, true);
    xb.filter = `blur(${Math.max(1.6, ht / 380).toFixed(2)}px)`;
    xb.drawImage(gl_, 0, 0);
    const BD = xb.getImageData(0, 0, w, h).data;

    const mkLayer = () => { const c = mkCv(w, h, true), x = ctx2(c, true); return { c, x, d: x.createImageData(w, h) }; };
    const K = mkLayer(), SI = mkLayer(), LS = mkLayer(), SH = mkLayer();
    const per = Math.max(5.2, ht / 150), ca = Math.cos(PI / 3), sa = Math.sin(PI / 3);
    for (let i = 0; i < N; i++) {
      const a = A[i];
      if (a < 0.04) continue;
      const lum = L[i], tone = BD[i * 4] / 255;
      const kk = clamp((0.66 - lum) / 0.42) * a;
      if (kk > 0) { K.d.data[i * 4] = K.d.data[i * 4 + 1] = K.d.data[i * 4 + 2] = 255; K.d.data[i * 4 + 3] = kk * 255; }
      SI.d.data[i * 4] = SI.d.data[i * 4 + 1] = SI.d.data[i * 4 + 2] = 255;
      SI.d.data[i * 4 + 3] = clamp(a * 1.4) * 255;
      const xx = i % w, yy = (i / w) | 0;
      const u = (xx * ca + yy * sa) / per, fr = u - Math.floor(u), dist = Math.min(fr, 1 - fr) * per;
      const v = clamp((0.97 - tone) / 0.62), al = clamp(v * per * 0.55 - dist + 0.5) * a;
      if (al > 0) { LS.d.data[i * 4] = LS.d.data[i * 4 + 1] = LS.d.data[i * 4 + 2] = 255; LS.d.data[i * 4 + 3] = al * 255; }
      const sh = clamp((0.6 - tone) / 0.08) * a;
      if (sh > 0) { SH.d.data[i * 4] = SH.d.data[i * 4 + 1] = SH.d.data[i * 4 + 2] = 255; SH.d.data[i * 4 + 3] = sh * 255; }
    }
    K.x.putImageData(K.d, 0, 0); SI.x.putImageData(SI.d, 0, 0); LS.x.putImageData(LS.d, 0, 0); SH.x.putImageData(SH.d, 0, 0);

    const dotPlate = (angDeg, cell, valFn) => {
      const c = mkCv(w, h, true), x = ctx2(c, true);
      x.fillStyle = '#fff';
      x.beginPath();
      const c2 = Math.cos((angDeg * PI) / 180), s2 = Math.sin((angDeg * PI) / 180);
      const R = Math.hypot(w, h) / 2 + cell;
      for (let v = -R; v < R; v += cell) {
        for (let u = -R; u < R; u += cell) {
          const px = w / 2 + u * c2 - v * s2, py = h / 2 + u * s2 + v * c2;
          if (px < 0 || py < 0 || px >= w || py >= h) continue;
          const idx = (py | 0) * w + (px | 0);
          if (A[idx] < 0.3) continue;
          const tv = clamp(valFn(idx));
          if (tv < 0.04) continue;
          const rad = cell * 0.5 * Math.sqrt(tv) * 1.32;
          x.moveTo(px + rad, py);
          x.arc(px, py, rad, 0, 2 * PI);
        }
      }
      x.fill();
      return c;
    };
    const cell = Math.max(6, ht / 140);
    const dotA = dotPlate(15, cell, (i) => (0.98 - BD[i * 4] / 255) / 0.6);
    const dotK = dotPlate(45, cell, (i) => (0.5 - BD[i * 4] / 255) / 0.35);

    const out = { key: K.c, sil: SI.c, ls: LS.c, shd: SH.c, dotA, dotK, w, h, k };
    if (img.src) PRINT_CACHE.set(cacheKey, out);
    return out;
  }

  function drawPrint(ctx, B, mode, opts = {}) {
    if (!B) return;
    const a = opts.a || '#1342FF', b = opts.b || '#E81C4F', paper = opts.paper || '#F4EFE6', ink = opts.ink || '#111216';
    const hh = opts.h || B.h / (B.k || 1), ww = (B.w * hh) / B.h;              // 舞台 px
    const off = opts.off || 0, ang = opts.ang != null ? opts.ang : -0.62;
    const ox = Math.cos(ang) * off, oy = Math.sin(ang) * off;
    ctx.save();
    ctx.translate(opts.x != null ? opts.x : W0 / 2, opts.y != null ? opts.y : H0 / 2);
    if (opts.rot) ctx.rotate(opts.rot);
    if (opts.flip) ctx.scale(-1, 1);
    if (opts.alpha != null) ctx.globalAlpha *= opts.alpha;
    const x0 = -ww / 2, y0 = -hh / 2;
    const d = (c, dx = 0, dy = 0) => ctx.drawImage(c, x0 + dx, y0 + dy, ww, hh);

    if (mode === 'screen') {
      d(tint(B.sil, b), ox, oy);
      d(tint(B.sil, paper));
      d(tint(B.ls, a));
      d(tint(B.key, ink));
    } else if (mode === 'dots') {
      d(tint(B.sil, paper));
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      d(tint(B.dotA, b), ox, oy);
      d(tint(B.dotA, a));
      if (opts.k !== false) d(tint(B.dotK, ink));
      ctx.restore();
      d(tint(B.key, ink));
    } else if (mode === 'neg') {
      d(tint(B.sil, b), ox, oy);
      d(tint(B.sil, ink));
      d(tint(B.ls, a));
      d(tint(B.key, paper));
    } else if (mode === 'sil') {
      ctx.save();
      ctx.globalAlpha *= opts.bAlpha != null ? opts.bAlpha : 0.92;
      d(tint(B.sil, b), ox, oy);
      ctx.restore();
      d(tint(B.sil, a));
      d(tint(B.shd, ink));
      d(tint(B.key, paper));
    } else if (mode === 'two') {
      d(tint(B.sil, paper));
      ctx.save();
      ctx.globalCompositeOperation = 'multiply';
      d(tint(B.ls, b), ox, oy);
      d(tint(B.ls, a), -ox, -oy);
      ctx.restore();
      d(tint(B.key, ink));
    } else {
      d(tint(B.key, ink));
    }
    ctx.restore();
  }

// ---- 4. 每镜外衣 coat ----
  const SCAN_CACHE = new Map();
  function scanPattern(ctx, step) {
    const kk = Math.max(2, Math.round(step));
    const k = kOf(ctx.canvas);
    const key = kk + '@' + k;
    if (SCAN_CACHE.has(key)) return SCAN_CACHE.get(key);
    const pw = Math.max(1, Math.round(4 * k)), ph = Math.max(1, Math.round(kk * k));
    const c = mkCv(pw, ph), x = c.getContext('2d');
    x.fillStyle = 'rgba(10, 12, 18, 0.85)';
    x.fillRect(0, 0, pw, (ph * Math.max(1, Math.floor(kk / 3))) / kk);          // 暗线厚度占一周期的 floor(step/3)/step，和 1 倍一致
    const p = ctx.createPattern(c, 'repeat');
    if (p && p.setTransform) p.setTransform(new DOMMatrix().scale(kk / ph));    // 一个周期恰好 step 个舞台 px（花纹按背后像素画，周期取整后再拉回来）
    SCAN_CACHE.set(key, p);
    return p;
  }

  let coatBuf = null;
  function coat(ctx, f, opts = {}) {
    const w = opts.width || ctx.canvas.width || W0;
    const h = opts.height || ctx.canvas.height || H0;
    const fi = Math.floor(f || 0);
    const jit = opts.jitter != null ? opts.jitter : 8;
    const fg = opts.faceGuard;
    const ready = (img) => img && ((img.naturalWidth || img.width || 0) > 0);
    const drawLayer = (tc) => {
      tc.save();
      tc.setTransform(1, 0, 0, 1, 0, 0);
      const pa = opts.paperAlpha == null ? 0.26 : opts.paperAlpha;
      if (opts.paper && pa > 0.004 && ready(opts.paper)) {
        const ox = Math.floor((T3.rand(fi, 23) - 0.5) * jit * 2), oy = Math.floor((T3.rand(fi, 29) - 0.5) * jit * 2);
        tc.save(); tc.globalCompositeOperation = opts.paperBlend || 'multiply'; tc.globalAlpha = pa;
        tc.drawImage(opts.paper, ox - jit, oy - jit, w + jit * 2, h + jit * 2); tc.restore();
      }
      const ga = opts.grainAlpha == null ? 0.14 : opts.grainAlpha;
      if (opts.grain && ga > 0.004 && ready(opts.grain)) {
        const gx = Math.floor(T3.rand(fi, 11) * 96), gy = Math.floor(T3.rand(fi, 17) * 96);
        tc.save(); tc.globalCompositeOperation = opts.grainBlend || 'soft-light'; tc.globalAlpha = ga;
        tc.drawImage(opts.grain, -gx, -gy, w + 96, h + 96); tc.restore();
      }
      const da = opts.dustAlpha == null ? 0.18 : opts.dustAlpha;
      if (opts.dust && da > 0.004 && ready(opts.dust)) {
        const dx = Math.floor((T3.rand(fi, 37) - 0.5) * 40), dy = Math.floor((T3.rand(fi, 41) - 0.5) * 40);
        tc.save(); tc.globalCompositeOperation = opts.dustBlend || 'screen'; tc.globalAlpha = da;
        tc.drawImage(opts.dust, dx - 20, dy - 20, w + 40, h + 40); tc.restore();
      }
      if (opts.scanline && opts.scanline > 0.004) {
        const pat = scanPattern(tc, opts.scanlineStep || 4);
        if (pat) { tc.save(); tc.globalAlpha = opts.scanline; tc.fillStyle = pat; tc.fillRect(0, 0, w, h); tc.restore(); }
      }
      tc.restore();
    };
    if (!fg) { drawLayer(ctx); return; }
    // 带 faceGuard：先把当前画面抄进缓冲，外衣画在缓冲上（混合模式要对着真画面），脸上挖掉，再整张盖回去
    if (!coatBuf || coatBuf.width !== w || coatBuf.height !== h) coatBuf = mkCv(w, h);
    const bx = coatBuf.getContext('2d');
    bx.save(); bx.setTransform(1, 0, 0, 1, 0, 0); bx.globalAlpha = 1; bx.globalCompositeOperation = 'copy';
    bx.drawImage(ctx.canvas, 0, 0, w, h); bx.restore();
    drawLayer(bx);
    const r = Math.max(1, fg.r || 160), str = clamp(fg.strength != null ? fg.strength : 0.85);
    if (str > 0) {
      bx.save(); bx.setTransform(1, 0, 0, 1, 0, 0); bx.globalAlpha = 1; bx.globalCompositeOperation = 'destination-out';
      const gr = bx.createRadialGradient(fg.x, fg.y, r * 0.35, fg.x, fg.y, r);
      gr.addColorStop(0, `rgba(0,0,0,${str})`); gr.addColorStop(1, 'rgba(0,0,0,0)');
      bx.fillStyle = gr;
      const x0 = Math.max(0, Math.floor(fg.x - r - 2)), y0 = Math.max(0, Math.floor(fg.y - r - 2));
      const x1 = Math.min(w, Math.ceil(fg.x + r + 2)), y1 = Math.min(h, Math.ceil(fg.y + r + 2));
      if (x1 > x0 && y1 > y0) bx.fillRect(x0, y0, x1 - x0, y1 - y0);
      bx.restore();
    }
    ctx.save(); ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(coatBuf, 0, 0, w, h); ctx.restore();
  }

  T3.look = Object.freeze({ k: kOf, gl: gl2d, tint, makeTexture, bakePrint, drawPrint, coat });
  if (window.__T3_MOTION && Array.isArray(window.__T3_MOTION.modules)) window.__T3_MOTION.modules.push('look');
})();
