/* lib/motion/tube.js — 显像管 / 录像带：CRT 与 VHS 后期（T3.fx.crt、T3.fx.crtAt）和镜筒形弯边（T3.fx.lensWarp）。
 * Library ids: fx.crt, fx.lens-warp
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * 要留意（2K 是 lib/rs2k.js 在画布外放大，见 lib/look.js 文件头）：
 *   - 全部参数是 1920×1080 舞台 px，不乘除 T3.RS；缓冲大小按 T3.look.k(目标画布) 定，真实像素取 gl.drawingBufferWidth；
 *   - 一个共用 WebGL 上下文（T3.look.gl()）；去掉了 crt 的 CPU 回退。没有 WebGL 时直接抛 T3MotionError（出片会报成 RENDER ERRORS，不会悄悄少一个效果）。
 * 依赖：engine.js、lib/look.js（要先加载）。T3.fx 是冻结对象，这里按 three_post.js 的写法重新冻结。
 *
 * API（默认值写在括号里；chroma / redShift / x / y / w / h 是舞台 px，f 帧）：
 *   T3.fx.crtAt(f, { tracking = 0, trackingBeats = null, burstFrames = 8, powerAt = null, powerDur = 14, offAt = null, offDur = 14, power, off })
 *       纯状态 → { tracking, power, off }。trackingBeats 里的每一拍都顶出一阵走带撕裂（burstFrames 帧内衰减）；
 *       powerAt 开机（亮点 → 横线 → 全幅）、offAt 关机（全幅 → 横线 → 亮点）。
 *   T3.fx.crt(ctx, f, { src = null, scanline = 0.22, phosphor = 0.36, chroma = 5.0, redShift = 2.2, barrel = 0.14, barrelZoom = 'fit',
 *                       grille = 0.06, tracking = 0, trackingBeats, burstFrames, noise = 0.02, vignette = 0.28, flicker = 0.012,
 *                       power, powerAt, powerDur, off, offAt, offDur, seed = 1, x = 0, y = 0, w, h })
 *       NTSC / VHS 水平色度拖影（chroma px）+ 红通道右移（redShift）+ 荧光粉溢光（phosphor）+ 3 px 扫描线（亮处变窄）+ 竖向三色栅（grille）
 *       + 走带撕裂、滚动噪声条、底部 5% 磁头跳动（tracking）+ 开关机 + 弯边（barrel > 0 时交给 lensWarp）。
 *       src：要处理的画面（画法 (ctx, f, w, h) => 画 / canvas / Image），不给就取 ctx 自己的内容。结果写回 ctx 的 (x, y, w, h)，不透明。
 *       返回 { backend: 'webgl', usedLensWarp, tracking, power, off }。
 *   T3.fx.lensWarp(ctx, src, { k = 0.35, cx, cy, zoom = 'fit', x = 0, y = 0, w, h })
 *       桶形 / 鱼眼：把 src（canvas / Image）按 rho = r / 半对角线，源半径 rho_s = rho × (1 + k·rho²) / norm 重采样后写进 ctx 的 (x, y, w, h)。
 *       zoom = 'fit'（norm = 1 + k）时四个角对四个角，不露边；cx / cy 是弯曲中心（舞台 px，默认矩形中心）；k = 0 且 fit 时等于原样。
 *       边缘夹边取样，alpha 一起带过去。
 *
 * 用哪几拍：crtAt 的 trackingBeats 填重音拍（走带一抖）；powerAt 填「画面接通」那一拍、offAt 填「断电」那一拍，都要接着下一镜的第一帧
 *   （断电的亮点收在哪，下一镜就从哪里亮起来，才算交代）。一直挂着的扫描线 / 栅算质感底，不算平面动效。
 * 哪些镜适合：监控 / 录像带 / 旧电视的回忆段、数据终端段、「信号接入」类的转场；人物面部大特写慎用（色度拖影会糊脸）。
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/tube.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3;
  if (!T3 || !T3.look || typeof T3.look.gl !== 'function') throw err('engine.js and lib/look.js are required; load them before tube.js');
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('tube')) throw err('module "tube" is already registered; load lib/motion/tube.js only once');
  const prevFx = T3.fx || {};
  for (const k of ['crtAt', 'crt', 'lensWarp']) if (k in prevFx) throw err(`T3.fx.${k} already exists; remove the conflicting definition before loading tube.js`);

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const warnNoGl = (api) => { throw err(api + ' needs WebGL and this page has none (a render-fast run then reports it as a render error instead of silently dropping the effect)'); };
  const scratch = Object.create(null);
  function getBuf(name, pw, ph) {
    let c = scratch[name];
    if (!c) { c = document.createElement('canvas'); scratch[name] = c; }
    if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
    return c;
  }
  function rectOf(ctx, o, api) {
    const k = T3.look.k(ctx.canvas);
    const x = o.x == null ? 0 : Math.round(+o.x), y = o.y == null ? 0 : Math.round(+o.y);
    const w = o.w == null ? ctx.canvas.width - x : Math.round(+o.w), h = o.h == null ? ctx.canvas.height - y : Math.round(+o.h);
    if (!(w > 0 && h > 0)) throw err(`${api}: w and h must be > 0`);
    return { k, x, y, w, h, pw: Math.max(1, Math.round(w * k)), ph: Math.max(1, Math.round(h * k)) };
  }

  // ---- crtAt ----
  function crtAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('crtAt: f must be a finite frame number');
    let tracking = clamp(opts.tracking == null ? 0 : +opts.tracking, 0, 1.5);
    if (Array.isArray(opts.trackingBeats) && opts.trackingBeats.length > 0) {
      const bf = Math.max(2, Math.round(opts.burstFrames == null ? 8 : +opts.burstFrames));
      for (const b of opts.trackingBeats) { const dt = f - +b; if (dt >= 0 && dt < bf) tracking = Math.max(tracking, Math.sin((1 - dt / bf) * Math.PI * 0.5) * 0.92); }
    }
    let power = opts.power == null ? 1 : clamp(+opts.power);
    if (opts.powerAt != null) power = clamp((f - +opts.powerAt) / Math.max(2, opts.powerDur == null ? 14 : +opts.powerDur));
    let off = opts.off == null ? 0 : clamp(+opts.off);
    if (opts.offAt != null) off = clamp((f - +opts.offAt) / Math.max(2, opts.offDur == null ? 14 : +opts.offDur));
    return { tracking, power, off };
  }

// ---- crt 的着色器 ----
  const CRT_FS = [
    'precision highp float;',
    'varying vec2 vUv;',
    'uniform sampler2D uScene;',
    'uniform vec2 uRes;',
    'uniform float uRs;',
    'uniform float uFrame, uScan, uPhosphor, uChroma, uRedShift, uGrille, uTrack, uNoise, uVig, uFlick, uPower, uOff, uSeed;',
    'float h1(float n){ return fract(sin(n * 127.1 + 311.7 + uSeed * 13.7) * 43758.5453); }',
    'float h2(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeed * 7.3) * 43758.5453); }',
    'vec3 rgb2yc(vec3 c){ float Y = dot(c, vec3(0.299, 0.587, 0.114)); return vec3(Y, (c.b - Y) * 0.564, (c.r - Y) * 0.713); }',
    'vec3 yc2rgb(vec3 y){ return vec3(y.x + 1.403 * y.z, y.x - 0.344 * y.y - 0.714 * y.z, y.x + 1.773 * y.y); }',
    'vec3 sampleTape(vec2 q){',
    '  vec2 s = uRs / uRes;',
    '  vec3 c0 = texture2D(uScene, clamp(q, 0.0, 1.0)).rgb;',
    '  float Y = rgb2yc(c0).x;',
    '  float cb = 0.0, cr = 0.0, cnt = 0.0;',
    '  for (int i = -3; i <= 3; i++) {',
    '    float fi = float(i) * max(0.35, uChroma * 0.33);',
    '    cb += rgb2yc(texture2D(uScene, clamp(q + vec2(fi * s.x, 0.0), 0.0, 1.0)).rgb).y;',
    '    cr += rgb2yc(texture2D(uScene, clamp(q + vec2((fi - uRedShift) * s.x, 0.0), 0.0, 1.0)).rgb).z;',
    '    cnt += 1.0;',
    '  }',
    '  return clamp(yc2rgb(vec3(Y, cb / cnt, cr / cnt)), 0.0, 1.0);',
    '}',
    'void main(){',
    '  vec2 sRes = uRes / uRs;',
    '  vec2 q = vUv;',
    '  float sx = 1.0, sy = 1.0, boost = 0.0;',
    '  if (uPower < 1.0) { sx = max(0.002, smoothstep(0.0, 0.35, uPower)); sy = max(0.003, smoothstep(0.35, 1.0, uPower)); boost = pow(1.0 - sy, 3.0) * 1.35; }',
    '  if (uOff > 0.0) {',
    '    sy = min(sy, max(0.003, 1.0 - smoothstep(0.0, 0.45, uOff)));',
    '    sx = min(sx, max(0.002, 1.0 - smoothstep(0.45, 0.90, uOff)));',
    '    boost = max(boost, pow(1.0 - sy, 2.0) * 1.2);',
    '  }',
    '  q = vec2(0.5 + (q.x - 0.5) / sx, 0.5 + (q.y - 0.5) / sy);',
    '  float band = 0.0;',
    '  if (uTrack > 0.001) {',
    '    float by = fract(h1(floor(uFrame * 0.5)) * 0.72 + 0.14);',
    '    band = smoothstep(0.075, 0.0, abs(vUv.y - by));',
    '    float line = floor(vUv.y * sRes.y * 0.5);',
    '    q.x += (h1(line * 0.13 + floor(uFrame) * 7.1) - 0.5) * 0.016 * uTrack * (1.0 + band * 5.0);',
    '    q.x += band * uTrack * 0.035 * sin(uFrame * 2.7);',
    '    q.y += (h1(floor(uFrame) * 1.3) - 0.5) * 0.010 * uTrack;',
    '    if (vUv.y > 0.95) q.x += 0.035 * uTrack * (h1(floor(vUv.y * sRes.y) + floor(uFrame)) - 0.3);',
    '  }',
    '  bool outBounds = q.x < 0.0 || q.x > 1.0 || q.y < 0.0 || q.y > 1.0;',
    '  vec3 c = outBounds ? vec3(0.0) : sampleTape(q);',
    '  if (!outBounds && uPhosphor > 0.001) {',
    '    vec2 s = 1.0 / sRes;',
    '    vec3 ph = vec3(0.0);',
    '    ph += texture2D(uScene, clamp(q + vec2(4.0, 0.0) * s, 0.0, 1.0)).rgb;',
    '    ph += texture2D(uScene, clamp(q - vec2(4.0, 0.0) * s, 0.0, 1.0)).rgb;',
    '    ph += texture2D(uScene, clamp(q + vec2(0.0, 4.0) * s, 0.0, 1.0)).rgb;',
    '    ph += texture2D(uScene, clamp(q - vec2(0.0, 4.0) * s, 0.0, 1.0)).rgb;',
    '    ph += texture2D(uScene, clamp(q + vec2(10.0, 6.0) * s, 0.0, 1.0)).rgb * 0.6;',
    '    ph += texture2D(uScene, clamp(q - vec2(10.0, 6.0) * s, 0.0, 1.0)).rgb * 0.6;',
    '    ph += texture2D(uScene, clamp(q + vec2(10.0, -6.0) * s, 0.0, 1.0)).rgb * 0.6;',
    '    ph += texture2D(uScene, clamp(q - vec2(10.0, -6.0) * s, 0.0, 1.0)).rgb * 0.6;',
    '    ph /= 6.4;',
    '    c += uPhosphor * max(ph - 0.14, 0.0) * 1.35;',
    '  }',
    '  vec2 P = vUv * sRes;',
    '  c += (h2(floor(P) + floor(uFrame) * 17.0) - 0.5) * uNoise;',
    '  if (uTrack > 0.001 && band > 0.001) {',
    '    float nz = h2(vec2(floor(P.x / 3.0), floor(P.y / 2.0)) + floor(uFrame) * 31.0);',
    '    c = mix(c, vec3(nz), clamp(band * 0.78 * uTrack, 0.0, 1.0));',
    '  }',
    '  float L = dot(clamp(c, 0.0, 1.0), vec3(0.3, 0.59, 0.11));',
    '  float phLine = 0.5 - 0.5 * cos(6.2831853 * P.y / 3.0);',
    '  c *= 1.0 - uScan * phLine * (1.0 - 0.58 * L);',
    '  if (uRs <= 1.0001) {',
    '    float gx = mod(floor(P.x), 3.0);',
    '    vec3 m = vec3(1.0 - uGrille);',
    '    if (gx < 0.5) m.r = 1.0 + uGrille * 1.8; else if (gx < 1.5) m.g = 1.0 + uGrille * 1.8; else m.b = 1.0 + uGrille * 1.8;',
    '    c *= m;',
    '  } else {',
    '    float gxA = P.x - 0.5 / uRs;',
    '    float gx0 = floor(gxA);',
    '    float gw0 = clamp((gx0 + 1.0 - gxA) * uRs, 0.0, 1.0);',
    '    float g0 = mod(gx0, 3.0), g1 = mod(gx0 + 1.0, 3.0);',
    '    vec3 m0 = vec3(1.0 - uGrille);',
    '    if (g0 < 0.5) m0.r = 1.0 + uGrille * 1.8; else if (g0 < 1.5) m0.g = 1.0 + uGrille * 1.8; else m0.b = 1.0 + uGrille * 1.8;',
    '    vec3 m1 = vec3(1.0 - uGrille);',
    '    if (g1 < 0.5) m1.r = 1.0 + uGrille * 1.8; else if (g1 < 1.5) m1.g = 1.0 + uGrille * 1.8; else m1.b = 1.0 + uGrille * 1.8;',
    '    c *= mix(m1, m0, gw0);',
    '  }',
    '  vec2 u2 = (vUv - 0.5) * 2.0;',
    '  c *= 1.0 - uVig * (u2.x * u2.x * u2.y * u2.y * 1.6 + 0.25 * dot(u2, u2));',
    '  c *= 1.0 + (h1(floor(uFrame) * 0.73) - 0.5) * uFlick;',
    '  c = c * (1.0 + boost) + boost * vec3(0.88, 0.94, 1.0) * smoothstep(0.010, 0.0, abs(vUv.y - 0.5)) * step(abs(vUv.x - 0.5), sx * 0.5);',
    '  gl_FragColor = vec4(clamp(c, 0.0, 1.0), 1.0);',
    '}',
  ].join('\n');

  const LENS_FS = [
    'precision highp float; varying vec2 vUv; uniform sampler2D uSrc;',
    'uniform vec2 uSize, uC; uniform float uK, uInvNorm, uInvHalfDiag2;',
    'void main(){',
    '  vec2 P = vUv * uSize; vec2 d = P - uC;',
    '  float s = (1.0 + uK * dot(d, d) * uInvHalfDiag2) * uInvNorm;',
    '  gl_FragColor = texture2D(uSrc, clamp((uC + d * s) / uSize, 0.0, 1.0));',
    '}',
  ].join('\n');

  function lensWarp(ctx, src, opts) {
    const o = opts || {};
    if (!ctx || !ctx.canvas || !src) throw err('T3.fx.lensWarp: ctx and src are required');
    const R = rectOf(ctx, o, 'T3.fx.lensWarp');
    const kk = o.k == null ? 0.35 : +o.k;
    if (!Number.isFinite(kk)) throw err('T3.fx.lensWarp: k must be a finite number');
    const zoomOpt = o.zoom == null ? 'fit' : o.zoom;
    const norm = zoomOpt === 'fit' ? 1 + kk : +zoomOpt;
    if (!Number.isFinite(norm) || norm <= 1e-4) throw err('T3.fx.lensWarp: zoom must be "fit" (with 1 + k > 0) or a positive finite number');
    const L = T3.look.gl();
    if (!L) warnNoGl('lensWarp');
    const gl = L.gl;
    const cx = o.cx == null ? R.w * 0.5 : +o.cx - R.x, cy = o.cy == null ? R.h * 0.5 : +o.cy - R.y;
    const half2 = Math.max(1, 0.25 * (R.w * R.w + R.h * R.h));
    L.size(R.pw, R.ph);
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const P = L.prog('lensWarp', LENS_FS), U = (n) => L.u(P, n);
    const lensTex = L.named('lens');
    L.upload(lensTex, src);
    gl.viewport(0, 0, W, H);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, lensTex);
    gl.uniform1i(U('uSrc'), 0);
    gl.uniform2f(U('uSize'), R.w, R.h);
    gl.uniform2f(U('uC'), cx, cy);
    gl.uniform1f(U('uK'), kk);
    gl.uniform1f(U('uInvNorm'), 1 / norm);
    gl.uniform1f(U('uInvHalfDiag2'), 1 / half2);
    L.draw();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(R.x, R.y, R.w, R.h);
    ctx.drawImage(L.canvas, 0, 0, W, H, R.x, R.y, R.w, R.h);
    ctx.restore();
  }

  function crt(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('crt: ctx must be a 2D canvas context');
    if (!Number.isFinite(f)) throw err('crt: f must be a finite frame number');
    const R = rectOf(ctx, opts, 'crt');
    const st = crtAt(f, opts);
    const scanline = clamp(opts.scanline == null ? 0.22 : +opts.scanline), phosphor = clamp(opts.phosphor == null ? 0.36 : +opts.phosphor, 0, 1.5);
    const chroma = Math.max(0, opts.chroma == null ? 5 : +opts.chroma), redShift = opts.redShift == null ? 2.2 : +opts.redShift;
    const barrel = Math.max(0, opts.barrel == null ? 0.14 : +opts.barrel);
    const grille = clamp(opts.grille == null ? 0.06 : +opts.grille, 0, 0.5), noise = clamp(opts.noise == null ? 0.02 : +opts.noise, 0, 0.5);
    const vig = clamp(opts.vignette == null ? 0.28 : +opts.vignette), flick = clamp(opts.flicker == null ? 0.012 : +opts.flicker, 0, 0.2);
    const seed = opts.seed == null ? 1 : +opts.seed;
    const L = T3.look.gl();
    if (!L) warnNoGl('crt');
    const gl = L.gl;

    const srcCv = getBuf('crtSrc', R.pw, R.ph), sx = srcCv.getContext('2d');
    sx.setTransform(1, 0, 0, 1, 0, 0); sx.globalAlpha = 1; sx.globalCompositeOperation = 'source-over';
    sx.clearRect(0, 0, R.pw, R.ph);
    if (typeof opts.src === 'function') { sx.save(); sx.scale(R.k, R.k); opts.src(sx, f, R.w, R.h); sx.restore(); }
    else if (opts.src) sx.drawImage(opts.src, 0, 0, R.pw, R.ph);
    else sx.drawImage(ctx.canvas, R.x, R.y, R.w, R.h, 0, 0, R.pw, R.ph);   // 九参：源矩形写舞台坐标（rs2k 会替放大过的舞台画布乘倍率）

    L.size(R.pw, R.ph);
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    const P = L.prog('crt', CRT_FS), U = (n) => L.u(P, n);
    const crtTex = L.named('crt');
    L.upload(crtTex, srcCv);
    gl.viewport(0, 0, W, H);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, crtTex);
    gl.uniform1i(U('uScene'), 0);
    gl.uniform2f(U('uRes'), W, H);
    gl.uniform1f(U('uRs'), W / R.w);
    gl.uniform1f(U('uFrame'), f);
    gl.uniform1f(U('uScan'), scanline); gl.uniform1f(U('uPhosphor'), phosphor); gl.uniform1f(U('uChroma'), chroma);
    gl.uniform1f(U('uRedShift'), redShift); gl.uniform1f(U('uGrille'), grille); gl.uniform1f(U('uTrack'), st.tracking);
    gl.uniform1f(U('uNoise'), noise); gl.uniform1f(U('uVig'), vig); gl.uniform1f(U('uFlick'), flick);
    gl.uniform1f(U('uPower'), st.power); gl.uniform1f(U('uOff'), st.off); gl.uniform1f(U('uSeed'), seed);
    L.draw();

    let usedLensWarp = false;
    if (barrel > 0.001) {
      const outCv = getBuf('crtOut', R.pw, R.ph), ox = outCv.getContext('2d');
      ox.setTransform(1, 0, 0, 1, 0, 0); ox.clearRect(0, 0, R.pw, R.ph);
      ox.drawImage(L.canvas, 0, 0, W, H, 0, 0, R.pw, R.ph);
      lensWarp(ctx, outCv, { k: barrel, zoom: opts.barrelZoom == null ? 'fit' : opts.barrelZoom, x: R.x, y: R.y, w: R.w, h: R.h });
      usedLensWarp = true;
    } else {
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
      ctx.clearRect(R.x, R.y, R.w, R.h);
      ctx.drawImage(L.canvas, 0, 0, W, H, R.x, R.y, R.w, R.h);
      ctx.restore();
    }
    return Object.assign({ backend: 'webgl', usedLensWarp }, st);
  }

  T3.fx = Object.freeze(Object.assign({}, prevFx, { crtAt, crt, lensWarp }));
  if (registry && Array.isArray(registry.modules)) registry.modules.push('tube');
})();
