/* lib/motion/print.js — 印网：Ben-Day 圆点网（T3.fx.benDay）和 Riso 三鼓套色印刷（T3.fx.riso / T3.fx.risoAt）。
 * Library ids: fx.benday, fx.riso
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * 要留意（2K 是 lib/rs2k.js 在画布外放大，见 lib/look.js 文件头）：
 *   - 全部参数和坐标都是 1920×1080 舞台 px，不再乘除 T3.RS；缓冲大小按 T3.look.k(目标画布) 定，真实像素数取 gl.drawingBufferWidth。
 *   - 三个 WebGL 上下文并成一个（T3.look.gl()）；
 *   - 删掉了 CPU 回退（它要在整幅画布上 getImageData）。没有 WebGL 时直接抛 T3MotionError（出片会报成 RENDER ERRORS，不会悄悄少一个效果）。
 *   - risoAt 里的 mulberry 随机改成 T3.rand。
 * 依赖：engine.js、lib/look.js（要先加载）；riso 的 image 参数要 T3.look.bakePrint。T3.fx 是冻结对象，这里按 three_post.js 的写法重新冻结。
 *
 * API（默认值写在括号里；x/y/w/h/cx/cy/cell/jumpPx/period 都是舞台 px，角度度数，f 帧）：
 *   T3.fx.benDay(ctx, { src = null, cx, cy, zoom = 1, rot = 0, cell = 8, angle = 45, fadePx = [2.2, 4.5], paper = '#f8f2e2',
 *                       inks = { r:'#e4232b', y:'#ffd21f', b:'#1e62b0', k:'#141414' }, screenMix = 1, x = 0, y = 0, w, h })
 *       页面坐标 45° 圆点网印刷：把 src（canvas / Image / (ctx, w, h) => 画）或 ctx 自己的内容分成 青/品/黄 三版加黑版，
 *       按暗度改圆点大小，叠在纸色上。cx/cy/zoom/rot 是「相机」：圆点网贴在页面上，相机推近时点跟着变大，
 *       cell × zoom 小到 fadePx 以下时平滑过渡成平涂（防摩尔纹）。screenMix 0..1：0 = 原画，1 = 全网。
 *       输出不透明，盖满 (x, y, w, h)。
 *   T3.fx.risoAt(f, { beats = [], jumpPx = [8, 14], settleSec = 0.25, sweepAt = null, sweepDur = 14, stagger = 5,
 *                     baseOffsets = null, fps, seed = 1, w = 1920 })
 *       套色计划（纯函数）：三个版的对位偏移（平时 1.4–2.4 px 的小错位；重拍点上 8–14 px 弹开、0.25 s 内收回）和墨鼓从左到右扫过的 x。
 *       返回 { offsets, baseOffsets, jumpOffsets, sweep, activeBeat, jumpMag, settleFrames }。
 *   T3.fx.riso(ctx, f, { sep = null, plates = null, image = null, inks = ['#0078bf', '#ffe800', '#ff48b0'], paper = '#f6f1e6',
 *                        angles = [15, 0, 75], period = 7, grain = 0.85, boil = 0.3, sheet = 1, gate = [1, 1, 1], seed = 1,
 *                        beats, jumpPx, settleSec, sweepAt, sweepDur, stagger, fps, x = 0, y = 0, w, h })
 *       Riso 三鼓印刷：把「分色图」按版印成斑点圆点网，乘在带纤维和针孔的暖纸上，有竖向走纸纹、墨鼓扫过的墨带、重拍点错位。
 *       分色来源三选一：sep（canvas，R/G/B 三个通道各是一版的浓度，或 (ctx, f, w, h) => 画）、plates（三个 canvas / 画法，各自当一版，
 *       用 alpha）、image（一张立绘，自动 bakePrint 拆成 暗部/剪影/墨线 三版）。gate 是每版的开关（0 = 这版不印）。
 *       输出不透明，盖满 (x, y, w, h)。返回 { backend: 'webgl', ...risoAt 的状态 }。
 *
 * 用哪几拍：risoAt 的 beats 填重拍点（卡在音乐重音上）；sweepAt 填「版面成形」那一拍；benDay 配 zoom 做「从一个大圆点拉出整幅」的转场时，
 *   zoom 用 T3.EZ 曲线（不匀速）从大到 1。常驻不换的印网算质感底，不算平面动效；有起止、卡拍的才算。
 * 哪些镜适合：印刷品 / 报纸 / 波普风的立绘登场、档案翻页、整幅画面；
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/print.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3;
  if (!T3 || !T3.look || typeof T3.look.gl !== 'function') throw err('engine.js and lib/look.js are required; load them before print.js');
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('print')) throw err('module "print" is already registered; load lib/motion/print.js only once');
  const prevFx = T3.fx || {};
  for (const k of ['benDay', 'risoAt', 'riso']) if (k in prevFx) throw err(`T3.fx.${k} already exists; remove the conflicting definition before loading print.js`);

  const TAU = Math.PI * 2, DEG = Math.PI / 180;
  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;
  const warnNoGl = (api) => { throw err(api + ' needs WebGL and this page has none (a render-fast run then reports it as a render error instead of silently dropping the effect)'); };

  function resolveFps(v) {
    const n = v != null ? +v : (typeof T3.FPS === 'number' && T3.FPS > 0 ? T3.FPS : 24);
    if (!Number.isFinite(n) || n <= 0) throw err('fps must be a positive number');
    return n;
  }
  function rgb01(col, api) {
    if (Array.isArray(col) && col.length >= 3) { const mx = Math.max(+col[0], +col[1], +col[2]); const s = mx > 1.001 ? 1 / 255 : 1; return [+col[0] * s, +col[1] * s, +col[2] * s]; }
    const s = String(col || '').trim();
    let m = /^#([0-9a-f]{6})$/i.exec(s);
    if (m) { const n = parseInt(m[1], 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; }
    m = /^#([0-9a-f]{3})$/i.exec(s);
    if (m) { const a = m[1]; return [parseInt(a[0] + a[0], 16) / 255, parseInt(a[1] + a[1], 16) / 255, parseInt(a[2] + a[2], 16) / 255]; }
    throw err(`${api}: colour must be #rgb, #rrggbb, or [r,g,b] (got ${JSON.stringify(col)})`);
  }

  // 自己开的离屏画布（物理像素；不是 1920×1080 的尺寸，所以 rs2k 不会再放大它）
  const scratch = Object.create(null);
  function getScratch(name, pw, ph) {
    let c = scratch[name];
    if (!c) { c = document.createElement('canvas'); scratch[name] = c; }
    if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
    return c;
  }

  // 目标矩形（舞台 px）+ 倍率
  function rectOf(ctx, o, api) {
    const k = T3.look.k(ctx.canvas);
    const x = o.x == null ? 0 : Math.round(+o.x), y = o.y == null ? 0 : Math.round(+o.y);
    const w = o.w == null ? ctx.canvas.width - x : Math.round(+o.w), h = o.h == null ? ctx.canvas.height - y : Math.round(+o.h);
    if (!(w > 0 && h > 0)) throw err(`${api}: w and h must be > 0`);
    return { k, x, y, w, h, pw: Math.max(1, Math.round(w * k)), ph: Math.max(1, Math.round(h * k)) };
  }

  // 把「画法 / 画布 / 图」画进物理缓冲（舞台坐标）
  function paintInto(cv, pw, ph, k, srcOrFn, f, w, h) {
    const x = cv.getContext('2d');
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
    x.clearRect(0, 0, pw, ph);
    x.save();
    x.scale(k, k);
    if (typeof srcOrFn === 'function') srcOrFn(x, f, w, h);
    else x.drawImage(srcOrFn, 0, 0, w, h);
    x.restore();
    return cv;
  }

  // ======================================================================================================
  // 1. T3.fx.benDay
  // ======================================================================================================
  const BENDAY_FRAG = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uTex;',
    'uniform vec2 uRes, uCamCenter, uScreenCenter, uRotCS, uGridCS, uFadePx;',
    'uniform float uZoom, uCell, uScreenMix;',
    'uniform vec3 uPaper, uInkR, uInkY, uInkB, uInkK;',
    'float evalPlate(float d, vec2 q, float cellPx, vec2 fadePx) {',
    '  if (d <= 0.015) return 0.0;',
    '  if (d >= 0.985) return 1.0;',
    '  float fw = 0.85 / max(cellPx, 0.5);',
    '  float cov;',
    '  if (d <= 0.5) { vec2 g1 = fract(q) - 0.5; float r = sqrt(d / 3.14159265); cov = 1.0 - smoothstep(r - fw, r + fw, length(g1)); }',
    '  else { vec2 g2 = fract(q + 0.5) - 0.5; float r = sqrt((1.0 - d) / 3.14159265); cov = smoothstep(r - fw, r + fw, length(g2)); }',
    '  float blend = smoothstep(fadePx.x, fadePx.y, cellPx);',
    '  return mix(d, cov, blend);',
    '}',
    'void main() {',
    '  vec2 frag = vUv * uRes;',
    '  vec2 ds = (frag - uScreenCenter) / uZoom;',
    '  vec2 rotDs = vec2(ds.x * uRotCS.x + ds.y * uRotCS.y, -ds.x * uRotCS.y + ds.y * uRotCS.x);',
    '  vec2 pp = rotDs + uCamCenter;',
    '  vec3 srgb = texture2D(uTex, clamp(pp / uRes, vec2(0.0), vec2(1.0))).rgb;',
    '  float maxC = max(srgb.r, max(srgb.g, srgb.b));',
    '  float k = smoothstep(0.70, 0.94, 1.0 - maxC);',
    '  float invRem = 1.0 / max(1.0 - k * 0.85, 0.15);',
    '  float dr = clamp((1.0 - srgb.g - k * 0.85) * invRem, 0.0, 1.0);',
    '  float dy = clamp((1.0 - srgb.b - k * 0.85) * invRem, 0.0, 1.0);',
    '  float db = clamp((1.0 - srgb.r - k * 0.85) * invRem, 0.0, 1.0);',
    '  vec2 q0 = vec2(pp.x * uGridCS.x - pp.y * uGridCS.y, pp.x * uGridCS.y + pp.y * uGridCS.x) / uCell;',
    '  float cellPx = uCell * uZoom;',
    '  float rCov = evalPlate(dr, q0, cellPx, uFadePx);',
    '  float yCov = evalPlate(dy, q0 + vec2(0.5, 0.0), cellPx, uFadePx);',
    '  float bCov = evalPlate(db, q0 + vec2(0.5, 0.5), cellPx, uFadePx);',
    '  vec3 col = uPaper * mix(vec3(1.0), uInkR, rCov) * mix(vec3(1.0), uInkY, yCov) * mix(vec3(1.0), uInkB, bCov);',
    '  col = mix(col, uInkK, k);',
    '  gl_FragColor = vec4(mix(srgb, col, uScreenMix), 1.0);',
    '}',
  ].join('\n');
  const DEFAULT_INKS = Object.freeze({ r: '#e4232b', y: '#ffd21f', b: '#1e62b0', k: '#141414' });

  function benDay(ctx, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('benDay: ctx must be a 2D canvas context');
    const R = rectOf(ctx, opts, 'benDay');
    const zoom = opts.zoom == null ? 1 : +opts.zoom;
    if (!Number.isFinite(zoom) || zoom <= 0) throw err('benDay: zoom must be > 0');
    const cellStage = opts.cell == null ? 8 : +opts.cell;
    if (!Number.isFinite(cellStage) || cellStage <= 0) throw err('benDay: cell must be > 0');
    const fadeRaw = Array.isArray(opts.fadePx) && opts.fadePx.length >= 2 ? [+opts.fadePx[0], +opts.fadePx[1]] : [2.2, 4.5];
    if (!(fadeRaw[1] >= fadeRaw[0])) throw err('benDay: fadePx must be [lo, hi] with hi >= lo');
    const inks = Object.assign({}, DEFAULT_INKS, opts.inks || {});
    const cP = rgb01(opts.paper || '#f8f2e2', 'benDay'), cR = rgb01(inks.r, 'benDay'), cY = rgb01(inks.y, 'benDay'), cB = rgb01(inks.b, 'benDay'), cK = rgb01(inks.k, 'benDay');
    const L = T3.look.gl();
    if (!L) warnNoGl('benDay');
    const gl = L.gl;

    // 源：函数 → 画进缓冲；canvas / 图 → 直接当贴图；没给 → 取 ctx 自己的内容
    let tex = opts.src || null;
    if (typeof tex === 'function') { const fn = tex; tex = paintInto(getScratch('benSrc', R.pw, R.ph), R.pw, R.ph, R.k, (c, ff, w, h) => fn(c, w, h), 0, R.w, R.h); }
    else if (!tex) {
      if (R.x === 0 && R.y === 0 && R.w === ctx.canvas.width && R.h === ctx.canvas.height) tex = ctx.canvas;
      else {
        const sc = getScratch('benSrc', R.pw, R.ph), sx = sc.getContext('2d');
        sx.setTransform(1, 0, 0, 1, 0, 0); sx.clearRect(0, 0, R.pw, R.ph);
        sx.drawImage(ctx.canvas, R.x, R.y, R.w, R.h, 0, 0, R.pw, R.ph);   // 九参：源矩形写舞台坐标（rs2k 会替放大过的舞台画布乘倍率）
        tex = sc;
      }
    }
    L.size(R.pw, R.ph);
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight, kk = W / R.w;      // 真实倍率
    const P = L.prog('benDay', BENDAY_FRAG), U = (n) => L.u(P, n);
    const benTex = L.named('benDay');
    L.upload(benTex, tex);
    gl.viewport(0, 0, W, H);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, benTex);
    gl.uniform1i(U('uTex'), 0);
    gl.uniform2f(U('uRes'), W, H);
    gl.uniform2f(U('uCamCenter'), (opts.cx == null ? R.w * 0.5 : +opts.cx) * kk, (opts.cy == null ? R.h * 0.5 : +opts.cy) * kk);
    gl.uniform2f(U('uScreenCenter'), W * 0.5, H * 0.5);
    gl.uniform1f(U('uZoom'), zoom);
    const rot = (opts.rot == null ? 0 : +opts.rot) * DEG, ang = (opts.angle == null ? 45 : +opts.angle) * DEG;
    gl.uniform2f(U('uRotCS'), Math.cos(rot), Math.sin(rot));
    gl.uniform2f(U('uGridCS'), Math.cos(ang), Math.sin(ang));
    gl.uniform1f(U('uCell'), cellStage * kk);
    gl.uniform2f(U('uFadePx'), fadeRaw[0] * kk, fadeRaw[1] * kk);
    gl.uniform1f(U('uScreenMix'), clamp(opts.screenMix == null ? 1 : +opts.screenMix));
    gl.uniform3f(U('uPaper'), cP[0], cP[1], cP[2]);
    gl.uniform3f(U('uInkR'), cR[0], cR[1], cR[2]); gl.uniform3f(U('uInkY'), cY[0], cY[1], cY[2]);
    gl.uniform3f(U('uInkB'), cB[0], cB[1], cB[2]); gl.uniform3f(U('uInkK'), cK[0], cK[1], cK[2]);
    L.draw();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);                         // 带 rs2k 时是倍率基矩阵：下面全按舞台坐标
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(L.canvas, 0, 0, W, H, R.x, R.y, R.w, R.h);
    ctx.restore();
    return { backend: 'webgl' };
  }

  // ======================================================================================================
  // 2. T3.fx.risoAt / T3.fx.riso
  // ======================================================================================================
  function risoAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('risoAt: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const seed = opts.seed == null ? 1 : +opts.seed;
    const w = opts.w == null ? 1920 : +opts.w;
    const settle = Math.max(2, (opts.settleSec == null ? 0.25 : +opts.settleSec) * fps);
    const jr = Array.isArray(opts.jumpPx) ? [+opts.jumpPx[0], +opts.jumpPx[1]] : [8, 14];
    const beats = Array.isArray(opts.beats) ? opts.beats : [];
    const base = Array.isArray(opts.baseOffsets) && opts.baseOffsets.length >= 3 ? opts.baseOffsets
      : [0, 1, 2].map((i) => {
        const a = (i / 3) * TAU + 0.4 + (T3.rand(seed, 71, i, 0) - 0.5) * 0.4;
        const m = 1.4 + T3.rand(seed, 71, i, 1) * 1.0;
        return [Math.cos(a) * m, Math.sin(a) * m];
      });
    const jump = [[0, 0], [0, 0], [0, 0]];
    let activeBeat = -1, jumpMag = 0;
    for (let bi = 0; bi < beats.length; bi++) {
      const bf = +beats[bi];
      if (f >= bf && f < bf + settle) {
        const env = Math.pow(1 - (f - bf) / settle, 2.2);
        for (let p = 0; p < 3; p++) {
          const ang = (p / 3) * TAU + bi * 1.1 + (T3.rand(seed, 313, bi, p, 0) - 0.5) * 0.6;
          const mag = lerp(jr[0], jr[1], T3.rand(seed, 313, bi, p, 1)) * env;
          jump[p][0] += Math.cos(ang) * mag; jump[p][1] += Math.sin(ang) * mag;
          if (mag > jumpMag) jumpMag = mag;
        }
        activeBeat = bi;
      }
    }
    const offsets = [0, 1, 2].map((p) => [base[p][0] + jump[p][0], base[p][1] + jump[p][1]]);
    const sweepDur = Math.max(2, opts.sweepDur == null ? 14 : +opts.sweepDur);
    const stagger = opts.stagger == null ? 5 : +opts.stagger;
    const sweep = [0, 1, 2].map((p) => {
      if (opts.sweepAt == null) return w + 260;
      const u = clamp((f - (+opts.sweepAt + p * stagger)) / sweepDur, 0, 1);
      return lerp(-60, w + 240, u * u * (3 - 2 * u));
    });
    return { offsets, baseOffsets: base, jumpOffsets: jump, sweep, activeBeat, jumpMag, settleFrames: settle };
  }

  const RISO_FRAG = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uTex;',
    'uniform vec2 uRes;',
    'uniform float uRs;',
    'uniform vec2 uOff0, uOff1, uOff2;',
    'uniform vec3 uAng;',
    'uniform vec3 uInk0, uInk1, uInk2, uPaper, uSweep, uGate;',
    'uniform float uPeriod, uGrain, uSeed, uSheet, uBoil;',
    'float h21(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }',
    'float h21s(vec2 p, float s){ return h21(p + s * 17.13); }',
    'float vn(vec2 p, float s){',
    '  vec2 i = floor(p), f = fract(p), u = f * f * (3.0 - 2.0 * f);',
    '  return mix(mix(h21s(i, s), h21s(i + vec2(1.0, 0.0), s), u.x), mix(h21s(i + vec2(0.0, 1.0), s), h21s(i + vec2(1.0, 1.0), s), u.x), u.y);',
    '}',
    'vec2 rot2(vec2 v, float a){ float c = cos(a), s = sin(a); return vec2(c * v.x - s * v.y, s * v.x + c * v.y); }',
    'float plateCov(int idx, vec2 px, vec2 sRes, vec2 off, float ang, float sweep, float gate){',
    '  if (gate <= 0.001) return 0.0;',
    '  vec2 q = px - off;',
    '  vec4 smp = texture2D(uTex, clamp(q / sRes, 0.0, 1.0));',
    '  float d = idx == 0 ? smp.r : (idx == 1 ? smp.g : smp.b);',
    '  float reveal = 1.0 - smoothstep(-6.0, 6.0, px.x - sweep);',
    '  float band = exp(-pow((px.x - sweep) / 22.0, 2.0));',
    '  if (d < 0.002 && band < 0.01) return 0.0;',
    '  vec2 g = rot2(q, ang) / max(2.0, uPeriod);',
    '  float spot = 1.0 - (cos(6.2831853 * g.x) + cos(6.2831853 * g.y) + 2.0) * 0.25;',
    '  float fi = float(idx);',
    '  float n1 = mix(h21s(floor(q * 0.9), uSheet + fi * 3.1), h21s(floor(q * 0.9), uSeed + fi * 3.1), uBoil);',
    '  float n2 = vn(q * 0.33, uSheet * 0.7 + fi);',
    '  float thr = spot + (n1 - 0.5) * 0.16 * uGrain + (n2 - 0.5) * 0.12;',
    '  float cov = smoothstep(thr - 0.07, thr + 0.07, d * 1.06);',
    '  cov = max(cov, smoothstep(0.90, 1.0, d) * 0.96);',
    '  float sp = h21s(floor(q * 0.55), uSheet * 1.3 + fi * 7.7);',
    '  cov *= 1.0 - step(0.955 - 0.03 * uGrain, sp) * 0.75 * smoothstep(0.4, 1.0, d);',
    '  float streak = vn(vec2(q.x * 0.025, q.y * 0.0022), 11.0 + fi + uSheet * 0.37);',
    '  float blot = vn(q * 0.004, 5.0 + fi * 2.0 + uSheet * 0.13);',
    '  float k = clamp(0.80 + 0.14 * streak + 0.08 * blot, 0.0, 1.0);',
    '  return clamp(cov * k * reveal + band * 0.45 * smoothstep(0.0, 0.25, d), 0.0, 1.0) * gate;',
    '}',
    'void main(){',
    '  vec2 sRes = uRes / uRs;',
    '  vec2 px = vUv * sRes;',
    '  float fib = vn(px * vec2(0.9, 0.25), 7.0) * 0.5 + vn(px * 0.05, 9.0) * 0.5;',
    '  vec3 col = uPaper * (0.975 + 0.03 * fib);',
    '  col *= mix(vec3(1.0), uInk0, plateCov(0, px, sRes, uOff0, uAng.x, uSweep.x, uGate.x));',
    '  col *= mix(vec3(1.0), uInk1, plateCov(1, px, sRes, uOff1, uAng.y, uSweep.y, uGate.y));',
    '  col *= mix(vec3(1.0), uInk2, plateCov(2, px, sRes, uOff2, uAng.z, uSweep.z, uGate.z));',
    '  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);',
    '}',
  ].join('\n');

  const risoBake = new WeakMap();
  const CH = ['#ff0000', '#00ff00', '#0000ff'];
  // 分色画布（物理像素；R/G/B 通道各是一版的浓度）
  function buildSep(R, f, opts, sepCv) {
    const sx = sepCv.getContext('2d');
    sx.setTransform(1, 0, 0, 1, 0, 0);
    sx.globalCompositeOperation = 'source-over'; sx.globalAlpha = 1;
    sx.fillStyle = '#000'; sx.fillRect(0, 0, R.pw, R.ph);
    if (opts.sep) {
      sx.save(); sx.scale(R.k, R.k);
      if (typeof opts.sep === 'function') opts.sep(sx, f, R.w, R.h); else sx.drawImage(opts.sep, 0, 0, R.w, R.h);
      sx.restore();
      return;
    }
    const one = getScratch('risoOne', R.pw, R.ph), ox = one.getContext('2d');
    const addPlate = (i, drawFn) => {
      ox.setTransform(1, 0, 0, 1, 0, 0); ox.globalCompositeOperation = 'source-over'; ox.globalAlpha = 1;
      ox.clearRect(0, 0, R.pw, R.ph);
      drawFn();
      ox.setTransform(1, 0, 0, 1, 0, 0);
      ox.globalCompositeOperation = 'source-in'; ox.fillStyle = CH[i]; ox.fillRect(0, 0, R.pw, R.ph);
      sx.drawImage(one, 0, 0);
    };
    if (opts.image && T3.look && typeof T3.look.bakePrint === 'function') {
      let rec = risoBake.get(opts.image);
      if (!rec || rec.h !== R.h) { rec = { B: T3.look.bakePrint(opts.image, R.h), h: R.h }; risoBake.set(opts.image, rec); }
      const B = rec.B;
      if (B) {
        sx.save(); sx.globalCompositeOperation = 'lighter';
        [B.shd, B.sil, B.key].forEach((c, i) => c && addPlate(i, () => ox.drawImage(c, (R.pw - B.w) * 0.5, (R.ph - B.h) * 0.5, B.w, B.h)));
        sx.restore();
        return;
      }
    }
    if (Array.isArray(opts.plates)) {
      sx.save(); sx.globalCompositeOperation = 'lighter';
      for (let i = 0; i < Math.min(3, opts.plates.length); i++) {
        const p = opts.plates[i]; if (!p) continue;
        const src = typeof p === 'function' || typeof p.draw === 'function' ? (p.draw || p) : (p.tagName || p.width != null ? p : p.src);   // 画法 / { draw } / canvas·Image / { src }
        addPlate(i, () => { ox.save(); ox.scale(R.k, R.k); if (typeof src === 'function') src(ox, f, R.w, R.h); else ox.drawImage(src, 0, 0, R.w, R.h); ox.restore(); });
      }
      sx.restore();
    }
  }

  function riso(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('riso: ctx must be a 2D canvas context');
    if (!Number.isFinite(f)) throw err('riso: f must be a finite frame number');
    const R = rectOf(ctx, opts, 'riso');
    const stAt = risoAt(f, Object.assign({}, opts, { w: R.w }));
    const inks = (Array.isArray(opts.inks) && opts.inks.length >= 3 ? opts.inks : ['#0078bf', '#ffe800', '#ff48b0']).slice(0, 3).map((c) => rgb01(c, 'riso'));
    const paper = rgb01(opts.paper || '#f6f1e6', 'riso');
    const angs = (Array.isArray(opts.angles) && opts.angles.length >= 3 ? opts.angles : [15, 0, 75]).map((a) => +a * DEG);
    const gates = Array.isArray(opts.gate) && opts.gate.length >= 3 ? opts.gate.map((g) => +g) : [1, 1, 1];
    const fps = resolveFps(opts.fps);
    const seedStep = Math.floor((f / fps) * 12 + 1e-6) + (opts.seed == null ? 1 : +opts.seed);
    const L = T3.look.gl();
    if (!L) warnNoGl('riso');
    const gl = L.gl;
    const sepCv = getScratch('risoSep', R.pw, R.ph);
    buildSep(R, f, opts, sepCv);
    L.size(R.pw, R.ph);
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const P = L.prog('riso', RISO_FRAG), U = (n) => L.u(P, n);
    const risoTex = L.named('riso');
    L.upload(risoTex, sepCv);
    gl.viewport(0, 0, W, H);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, risoTex);
    gl.uniform1i(U('uTex'), 0);
    gl.uniform2f(U('uRes'), W, H);
    gl.uniform1f(U('uRs'), W / R.w);
    gl.uniform2f(U('uOff0'), stAt.offsets[0][0], stAt.offsets[0][1]);
    gl.uniform2f(U('uOff1'), stAt.offsets[1][0], stAt.offsets[1][1]);
    gl.uniform2f(U('uOff2'), stAt.offsets[2][0], stAt.offsets[2][1]);
    gl.uniform3f(U('uAng'), angs[0], angs[1], angs[2]);
    gl.uniform3f(U('uInk0'), inks[0][0], inks[0][1], inks[0][2]);
    gl.uniform3f(U('uInk1'), inks[1][0], inks[1][1], inks[1][2]);
    gl.uniform3f(U('uInk2'), inks[2][0], inks[2][1], inks[2][2]);
    gl.uniform3f(U('uPaper'), paper[0], paper[1], paper[2]);
    gl.uniform3f(U('uSweep'), stAt.sweep[0], stAt.sweep[1], stAt.sweep[2]);
    gl.uniform3f(U('uGate'), gates[0], gates[1], gates[2]);
    gl.uniform1f(U('uPeriod'), Math.max(2, opts.period == null ? 7 : +opts.period));
    gl.uniform1f(U('uGrain'), opts.grain == null ? 0.85 : +opts.grain);
    gl.uniform1f(U('uSeed'), seedStep);
    gl.uniform1f(U('uSheet'), opts.sheet == null ? 1 : +opts.sheet);
    gl.uniform1f(U('uBoil'), clamp(opts.boil == null ? 0.3 : +opts.boil));
    L.draw();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.drawImage(L.canvas, 0, 0, W, H, R.x, R.y, R.w, R.h);
    ctx.restore();
    return Object.assign({ backend: 'webgl' }, stAt);
  }

  T3.fx = Object.freeze(Object.assign({}, prevFx, { benDay, risoAt, riso }));
  if (registry && Array.isArray(registry.modules)) registry.modules.push('print');
})();
