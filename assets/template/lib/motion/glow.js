/* lib/motion/glow.js — 平面光：四层泛光 + 光晕 + 软肩色调映射（T3.fx.glow），和贴着已画像素扫过的光带（T3.mv.sheen / sheenAt）。
 * Library ids: fx.glow, fx.sheen
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * 要留意（2K 是 lib/rs2k.js 在画布外放大，见 lib/look.js 文件头）：
 *   - 全部参数是 1920×1080 舞台 px，不乘除 T3.RS；缓冲大小按 T3.look.k(目标画布) 定，真实像素取 gl.drawingBufferWidth。
 *   - glow 的金字塔锁在舞台尺寸（1/2、1/4、1/8、1/16 of 1920×1080），所以泛光宽度在 1 倍和 2K 下一样。
 *   - 去掉了 glow 的 CPU 回退（整幅 getImageData）。没有 WebGL 时直接抛 T3MotionError（出片会报成 RENDER ERRORS，不会悄悄少一个效果）。
 *   - sheen 不再整幅 getImageData 找内容范围：给 bounds 就直接用，不给就把画面缩成 192×108 的小图再找（够找矩形，不够找细节）。
 * 依赖：engine.js、lib/look.js、lib/motion/ez.js、lib/motion/moves.js（要先加载）。T3.fx、T3.mv 都是冻结对象，这里按 three_post.js 的写法重新冻结。
 *
 * API（默认值写在括号里）：
 *   T3.fx.glow(ctx, f, { scene = null, emissive = null, silhouettes = null, ghosts = null, bloom = 0.9,
 *                        weights = [0.55, 0.60, 0.50, 0.40], halation = 0.34, halationColor = '#ff5229',
 *                        shoulderKnee = 0.78, whiteCore = 0.28, dither = 1.6, occludeBloom = 0.72, seed = 1,
 *                        x = 0, y = 0, w, h })
 *       注意：glow 只给「发光层 emissive」加泛光，不会自己从场景的亮处取光。没有 emissive（和 ghosts）就等于只做软肩色调映射 + 抖动。
 *       scene：底图（画法 (ctx, f, w, h) => 画 或 canvas），不给就取 ctx 自己的内容。emissive：只画发光的东西（黑底），同样是画法或 canvas。
 *       silhouettes：人物剪影（canvas 或画法，或数组）——先在发光层上盖成不透明黑，背景灯光不会透进人物，并按 occludeBloom 挡掉人物内部的溢光。
 *       ghosts：余辉。数组 [{ draw, alpha, f? }]，或 { draw: (ctx, fSub, w, h) => 画, steps = 3, dt = 0.45, decay = 0.48 }，按帧倒推叠几层淡的旧样子。
 *       bloom 总量；weights 四个档（1/2 · 1/4 · 1/8 · 1/16）的权重；halation / halationColor 是最宽两档染的红橙色片光晕；
 *       shoulderKnee 是软肩的膝点（亮处不爆白）；whiteCore 是极亮处再加白芯；dither 是 ±n/255 的抖动防色带。
 *       返回 { backend: 'webgl', levels: 4 }。结果直接写回 ctx 的 (x, y, w, h)。
 *   T3.fx.glowShoulder(x, knee = 0.78) → 软肩色调映射后的值 0..1（纯函数，测试用）。
 *   T3.mv.sheen(ctx, f, { at, dur = 10, angle = -24, width = 160, bands = [{ at: 0, w: 1, color: '#fff', a: 0.55 }],
 *                         from = 'auto', to = 'auto', ease = 'snap', blend = 'screen', key, bounds })
 *       1–3 条平行的软光带从已经画好的内容上扫过，只落在有像素（alpha > 0）的地方，空处不碰。dur 帧之外不画。
 *       from / to = 'auto'：光带从内容矩形的一头扫到另一头；bounds = [x0, y0, x1, y1]（舞台 px）可直接给内容矩形，省掉自动找；
 *       key：给同一张内容起个名字，自动找到的矩形按名字缓存。
 *   T3.mv.sheenAt(f, opts) → { on, p, x0, y0, x1, y1 }  纯状态（DOM 叠层或测试用），opts 同上，bounds 同上。
 *
 * 用哪几拍：sheen 卡在登场落定那一拍（at = 落定帧，dur 8–12，ease 'snap'）或重音拍；glow 的 emissive 要有「亮」的来由：
 *   灯、激光、数据线、重音拍的闪；ghosts 用在快动的亮线上做余辉。常驻泛光算质感底，不算平面动效。
 * 哪些镜适合：夜景 / 暗底 / 光效镜、硬金属和玻璃的高光划过、立绘落定后的一道光；
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/glow.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !T3.look || typeof T3.look.gl !== 'function') throw err('engine.js and lib/look.js are required; load them before glow.js');
  if (!EZ || !MV || typeof MV.arrive !== 'function') throw err('lib/motion/ez.js and lib/motion/moves.js are required; load them before glow.js');
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('glow')) throw err('module "glow" is already registered; load lib/motion/glow.js only once');
  const prevFx = T3.fx || {};
  for (const k of ['glow', 'glowShoulder']) if (k in prevFx) throw err(`T3.fx.${k} already exists; remove the conflicting definition before loading glow.js`);
  for (const k of ['sheen', 'sheenAt']) if (k in MV) throw err(`T3.mv.${k} already exists; remove the conflicting definition before loading glow.js`);

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const warnNoGl = () => { throw err('T3.fx.glow needs WebGL and this page has none (a render-fast run then reports it as a render error instead of silently dropping the effect)'); };

  function parseHex01(hex, api) {
    if (Array.isArray(hex) && hex.length >= 3) { const mx = Math.max(+hex[0], +hex[1], +hex[2]); const s = mx > 1.001 ? 1 / 255 : 1; return [+hex[0] * s, +hex[1] * s, +hex[2] * s]; }
    const s = String(hex || '').trim();
    let m = /^#([0-9a-f]{6})$/i.exec(s);
    if (m) { const n = parseInt(m[1], 16); return [((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255]; }
    m = /^#([0-9a-f]{3})$/i.exec(s);
    if (m) { const a = m[1]; return [parseInt(a[0] + a[0], 16) / 255, parseInt(a[1] + a[1], 16) / 255, parseInt(a[2] + a[2], 16) / 255]; }
    throw err(`${api}: colour must be #rgb, #rrggbb, or [r,g,b] (got ${JSON.stringify(hex)})`);
  }
  function glowShoulder(x, knee = 0.78) {
    const k = clamp(+knee, 0.05, 0.99), v = +x;
    if (!(v > 0)) return 0;
    if (v <= k) return v;
    const span = 1 - k;
    return k + span * (1 - Math.exp(-(v - k) / span));
  }

  const scratch = Object.create(null);
  function getBuf(name, pw, ph) {
    let c = scratch[name];
    if (!c) { c = document.createElement('canvas'); scratch[name] = c; }
    if (c.width !== pw || c.height !== ph) { c.width = pw; c.height = ph; }
    return c;
  }
  function resetBuf(x, pw, ph, fill) {
    x.setTransform(1, 0, 0, 1, 0, 0);
    x.globalCompositeOperation = 'source-over'; x.globalAlpha = 1;
    x.clearRect(0, 0, pw, ph);
    if (fill) { x.fillStyle = fill; x.fillRect(0, 0, pw, ph); }
  }
  // 往物理缓冲里画「画法或画布」（画法按舞台坐标，所以先 scale(k)；画布铺满）
  function drawInto(x, srcOrFn, f, pw, ph, k, sw, sh) {
    if (!srcOrFn) return;
    x.save();
    if (typeof srcOrFn === 'function') { x.scale(k, k); srcOrFn(x, f, sw, sh); } else { x.drawImage(srcOrFn, 0, 0, pw, ph); }
    x.restore();
  }

  // ======================================================================================================
  // 1. T3.fx.glow
  // ======================================================================================================
  const DOWN_FS = [
    'precision mediump float; varying vec2 vUv; uniform sampler2D uSrc; uniform vec2 uPx;',
    'void main(){ vec3 c = texture2D(uSrc, vUv).rgb * 0.25 + (',
    '  texture2D(uSrc, vUv + uPx * vec2(1.0, 1.0)).rgb + texture2D(uSrc, vUv + uPx * vec2(-1.0, 1.0)).rgb +',
    '  texture2D(uSrc, vUv + uPx * vec2(1.0, -1.0)).rgb + texture2D(uSrc, vUv + uPx * vec2(-1.0, -1.0)).rgb) * 0.1875;',
    '  gl_FragColor = vec4(c, 1.0); }',
  ].join('\n');
  const BLUR_FS = [
    'precision mediump float; varying vec2 vUv; uniform sampler2D uSrc; uniform vec2 uDir;',
    'void main(){ vec3 c = texture2D(uSrc, vUv).rgb * 0.227027;',
    '  c += (texture2D(uSrc, vUv + uDir * 1.5).rgb + texture2D(uSrc, vUv - uDir * 1.5).rgb) * 0.194595;',
    '  c += (texture2D(uSrc, vUv + uDir * 3.0).rgb + texture2D(uSrc, vUv - uDir * 3.0).rgb) * 0.121622;',
    '  c += (texture2D(uSrc, vUv + uDir * 4.5).rgb + texture2D(uSrc, vUv - uDir * 4.5).rgb) * 0.054054;',
    '  c += (texture2D(uSrc, vUv + uDir * 6.0).rgb + texture2D(uSrc, vUv - uDir * 6.0).rgb) * 0.016216;',
    '  gl_FragColor = vec4(c, 1.0); }',
  ].join('\n');
  const COMP_FS = [
    'precision highp float; varying vec2 vUv;',
    'uniform sampler2D uScene, uMask, uB0, uB1, uB2, uB3;',
    'uniform vec4 uWeights; uniform vec3 uHaloColor; uniform vec2 uRes;',
    'uniform float uBloom, uHalo, uKnee, uCore, uDither, uOccBloom, uHasMask, uSeedF;',
    'float h2(vec2 p){ return fract(sin(dot(p, vec2(12.9898, 78.233)) + uSeedF) * 43758.5453); }',
    'float sh1(float x, float k){ if (x <= 0.0) return 0.0; if (x <= k) return x; float sp = max(0.01, 1.0 - k); return k + sp * (1.0 - exp(-(x - k) / sp)); }',
    'void main(){',
    '  vec2 uvTop = vec2(vUv.x, 1.0 - vUv.y);',
    '  vec4 sc = texture2D(uScene, uvTop);',
    '  vec3 b0 = texture2D(uB0, uvTop).rgb, b1 = texture2D(uB1, uvTop).rgb, b2 = texture2D(uB2, uvTop).rgb, b3 = texture2D(uB3, uvTop).rgb;',
    '  vec3 B = b0 * uWeights.x + b1 * uWeights.y + b2 * uWeights.z + b3 * uWeights.w;',
    '  vec3 Hh = (b2 * 0.35 + b3 * 1.35) * uHaloColor;',
    '  float shield = 1.0;',
    '  if (uHasMask > 0.5) shield = 1.0 - texture2D(uMask, uvTop).a * uOccBloom;',
    '  vec3 addLight = (B * uBloom + Hh * uHalo) * shield;',
    '  vec3 c = sc.rgb + addLight;',
    '  float lum = max(c.r, max(c.g, c.b));',
    '  c += max(lum - 0.90, 0.0) * uCore;',
    '  c = vec3(sh1(c.r, uKnee), sh1(c.g, uKnee), sh1(c.b, uKnee));',
    '  float dth = (h2(floor(vUv * uRes)) - 0.5) * (uDither / 255.0);',
    '  c = clamp(c + vec3(dth), 0.0, 1.0);',
    '  gl_FragColor = vec4(c, max(sc.a, clamp(max(addLight.r, max(addLight.g, addLight.b)), 0.0, 1.0)));',
    '}',
  ].join('\n');

  let GS = null;     // { lost, tScene, tEmissive, tMask, levels, sw, sh }
  function ensureGlow(L, sw, sh) {
    const gl = L.gl;
    if (!GS || GS.lost !== L) GS = { lost: L, tScene: L.tex(), tEmissive: L.tex(), tMask: L.tex(), levels: [], sw: 0, sh: 0 };
    if (GS.sw !== sw || GS.sh !== sh) {
      for (const lv of GS.levels) { gl.deleteFramebuffer(lv.a.fb); gl.deleteTexture(lv.a.t); gl.deleteFramebuffer(lv.b.fb); gl.deleteTexture(lv.b.t); }
      const mkFbo = (tw, th) => { const t = L.tex(tw, th); const fb = gl.createFramebuffer(); gl.bindFramebuffer(gl.FRAMEBUFFER, fb); gl.framebufferTexture2D(gl.FRAMEBUFFER, gl.COLOR_ATTACHMENT0, gl.TEXTURE_2D, t, 0); return { t, fb }; };
      GS.levels = [2, 4, 8, 16].map((d) => { const lw = Math.max(2, Math.ceil(sw / d)), lh = Math.max(2, Math.ceil(sh / d)); return { a: mkFbo(lw, lh), b: mkFbo(lw, lh), w: lw, h: lh }; });
      gl.bindFramebuffer(gl.FRAMEBUFFER, null);
      GS.sw = sw; GS.sh = sh;
    }
    return GS;
  }

  function glow(ctx, f, opts = {}) {
    if (!ctx || !ctx.canvas) throw err('glow: ctx must be a 2D canvas context');
    if (!Number.isFinite(f)) throw err('glow: f must be a finite frame number');
    const k = T3.look.k(ctx.canvas);
    const x = opts.x == null ? 0 : Math.round(+opts.x), y = opts.y == null ? 0 : Math.round(+opts.y);
    const sw = opts.w == null ? ctx.canvas.width - x : Math.round(+opts.w), sh = opts.h == null ? ctx.canvas.height - y : Math.round(+opts.h);
    if (!(sw > 0 && sh > 0)) throw err('glow: width and height must be > 0');
    const pw = Math.max(1, Math.round(sw * k)), ph = Math.max(1, Math.round(sh * k));
    const bloomAmt = opts.bloom == null ? 0.9 : +opts.bloom;
    const halation = opts.halation == null ? 0.34 : +opts.halation;
    const haloRgb = parseHex01(opts.halationColor || '#ff5229', 'glow');
    const wts = Array.isArray(opts.weights) && opts.weights.length >= 4 ? opts.weights.slice(0, 4).map(Number) : [0.55, 0.6, 0.5, 0.4];
    const knee = clamp(opts.shoulderKnee == null ? 0.78 : +opts.shoulderKnee, 0.05, 0.99);
    const whiteCore = opts.whiteCore == null ? 0.28 : +opts.whiteCore;
    const dither = opts.dither == null ? 1.6 : +opts.dither;
    const occ = clamp(opts.occludeBloom == null ? 0.72 : +opts.occludeBloom);
    const seed = opts.seed == null ? 1 : +opts.seed;
    const L = T3.look.gl();
    if (!L) warnNoGl();

    // 1. 底图
    const sceneCv = getBuf('scene', pw, ph), sx = sceneCv.getContext('2d');
    resetBuf(sx, pw, ph, null);
    if (opts.scene) drawInto(sx, opts.scene, f, pw, ph, k, sw, sh);
    else sx.drawImage(ctx.canvas, x, y, sw, sh, 0, 0, pw, ph);        // 九参：源矩形写舞台坐标（rs2k 会替放大过的舞台画布乘倍率）

    // 2. 发光层 + 余辉
    const emCv = getBuf('emissive', pw, ph), ex = emCv.getContext('2d');
    resetBuf(ex, pw, ph, '#000000');
    if (opts.ghosts) {
      ex.save(); ex.globalCompositeOperation = 'lighter';
      if (Array.isArray(opts.ghosts)) {
        for (const gh of opts.ghosts) {
          if (!gh || !gh.draw) continue;
          const a = clamp(gh.alpha == null ? 0.35 : +gh.alpha);
          if (a <= 0) continue;
          ex.save(); ex.globalAlpha = a; drawInto(ex, gh.draw, gh.f == null ? f : +gh.f, pw, ph, k, sw, sh); ex.restore();
        }
      } else if (typeof opts.ghosts === 'object' && typeof opts.ghosts.draw === 'function') {
        const steps = Math.max(1, Math.min(12, Math.round(opts.ghosts.steps == null ? 3 : +opts.ghosts.steps)));
        const dt = opts.ghosts.dt == null ? 0.45 : +opts.ghosts.dt;
        const decay = clamp(opts.ghosts.decay == null ? 0.48 : +opts.ghosts.decay, 0.05, 0.95);
        for (let s = steps; s >= 1; s--) {
          ex.save(); ex.scale(k, k); ex.globalAlpha = Math.pow(decay, s); opts.ghosts.draw(ex, f - s * dt, sw, sh); ex.restore();
        }
      }
      ex.restore();
    }
    if (opts.emissive) { ex.save(); ex.globalCompositeOperation = 'lighter'; drawInto(ex, opts.emissive, f, pw, ph, k, sw, sh); ex.restore(); }

    // 3. 人物剪影：先在发光层盖黑，再留一张并集遮罩挡内部溢光
    const silList = Array.isArray(opts.silhouettes) ? opts.silhouettes : (opts.silhouettes ? [opts.silhouettes] : []);
    let maskCv = null;
    if (silList.length > 0) {
      maskCv = getBuf('mask', pw, ph);
      const mx = maskCv.getContext('2d');
      resetBuf(mx, pw, ph, null);
      const one = getBuf('silTmp', pw, ph), ox = one.getContext('2d');
      for (const sil of silList) {
        if (!sil) continue;
        resetBuf(ox, pw, ph, null);
        drawInto(ox, sil, f, pw, ph, k, sw, sh);
        ox.globalCompositeOperation = 'source-in'; ox.fillStyle = '#000000'; ox.fillRect(0, 0, pw, ph);
        ox.globalCompositeOperation = 'source-over';
        mx.drawImage(one, 0, 0);
      }
      ex.save(); ex.setTransform(1, 0, 0, 1, 0, 0); ex.globalCompositeOperation = 'source-over'; ex.globalAlpha = 1; ex.drawImage(maskCv, 0, 0); ex.restore();
    }

    // 4. WebGL：四档降采样 + 可分离高斯 + 光晕 + 软肩合成
    const gl = L.gl;
    const st = ensureGlow(L, sw, sh);
    L.size(pw, ph);
    const W = gl.drawingBufferWidth, H = gl.drawingBufferHeight;
    gl.activeTexture(gl.TEXTURE0);
    L.upload(st.tScene, sceneCv); L.upload(st.tEmissive, emCv); if (maskCv) L.upload(st.tMask, maskCv);
    const Pd = L.prog('glowDown', DOWN_FS, false), Pb = L.prog('glowBlur', BLUR_FS, false), Pc = L.prog('glowComp', COMP_FS, false);
    const lv = st.levels;
    for (let i = 0; i < 4; i++) {
      const cur = lv[i];
      L.prog('glowDown', DOWN_FS, false);
      gl.activeTexture(gl.TEXTURE0);
      gl.bindTexture(gl.TEXTURE_2D, i === 0 ? st.tEmissive : lv[i - 1].a.t);
      gl.uniform1i(L.u(Pd, 'uSrc'), 0);
      gl.uniform2f(L.u(Pd, 'uPx'), 1 / (i === 0 ? sw : lv[i - 1].w), 1 / (i === 0 ? sh : lv[i - 1].h));
      gl.bindFramebuffer(gl.FRAMEBUFFER, cur.a.fb); gl.viewport(0, 0, cur.w, cur.h); L.draw();
      L.prog('glowBlur', BLUR_FS, false);
      gl.uniform1i(L.u(Pb, 'uSrc'), 0);
      gl.bindTexture(gl.TEXTURE_2D, cur.a.t); gl.uniform2f(L.u(Pb, 'uDir'), 1 / cur.w, 0);
      gl.bindFramebuffer(gl.FRAMEBUFFER, cur.b.fb); L.draw();
      gl.bindTexture(gl.TEXTURE_2D, cur.b.t); gl.uniform2f(L.u(Pb, 'uDir'), 0, 1 / cur.h);
      gl.bindFramebuffer(gl.FRAMEBUFFER, cur.a.fb); L.draw();
    }
    gl.bindFramebuffer(gl.FRAMEBUFFER, null);
    gl.viewport(0, 0, W, H);
    L.prog('glowComp', COMP_FS, false);
    gl.activeTexture(gl.TEXTURE0); gl.bindTexture(gl.TEXTURE_2D, st.tScene);
    gl.activeTexture(gl.TEXTURE1); gl.bindTexture(gl.TEXTURE_2D, maskCv ? st.tMask : st.tScene);
    for (let i = 0; i < 4; i++) { gl.activeTexture(gl.TEXTURE2 + i); gl.bindTexture(gl.TEXTURE_2D, lv[i].a.t); }
    const U = (n) => L.u(Pc, n);
    gl.uniform1i(U('uScene'), 0); gl.uniform1i(U('uMask'), 1);
    gl.uniform1i(U('uB0'), 2); gl.uniform1i(U('uB1'), 3); gl.uniform1i(U('uB2'), 4); gl.uniform1i(U('uB3'), 5);
    gl.uniform4f(U('uWeights'), wts[0], wts[1], wts[2], wts[3]);
    gl.uniform3f(U('uHaloColor'), haloRgb[0], haloRgb[1], haloRgb[2]);
    gl.uniform2f(U('uRes'), W, H);
    gl.uniform1f(U('uBloom'), bloomAmt); gl.uniform1f(U('uHalo'), halation); gl.uniform1f(U('uKnee'), knee);
    gl.uniform1f(U('uCore'), whiteCore); gl.uniform1f(U('uDither'), dither); gl.uniform1f(U('uOccBloom'), occ);
    gl.uniform1f(U('uHasMask'), maskCv ? 1 : 0);
    gl.uniform1f(U('uSeedF'), (Math.round(f * 100) * 0.17 + seed * 3.13) % 997);
    L.draw();
    gl.activeTexture(gl.TEXTURE0);
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.globalAlpha = 1; ctx.globalCompositeOperation = 'source-over';
    ctx.clearRect(x, y, sw, sh);
    ctx.drawImage(L.canvas, 0, 0, W, H, x, y, sw, sh);
    ctx.restore();
    return { backend: 'webgl', levels: 4 };
  }

  // ======================================================================================================
  // 2. T3.mv.sheen / sheenAt
  // ======================================================================================================
  const DEFAULT_BANDS = Object.freeze([Object.freeze({ at: 0, w: 1, color: '#fff', a: 0.55 })]);
  function parseCss(col) {
    const s = String(col || '#000').trim();
    let m;
    if ((m = /^#([0-9a-f]{3})$/i.exec(s))) { const h = m[1]; return [parseInt(h[0] + h[0], 16), parseInt(h[1] + h[1], 16), parseInt(h[2] + h[2], 16)]; }
    if ((m = /^#([0-9a-f]{6}|[0-9a-f]{8})$/i.exec(s))) { const h = m[1]; return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)]; }
    if ((m = /^rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)/i.exec(s))) return [clamp(Math.round(+m[1]), 0, 255), clamp(Math.round(+m[2]), 0, 255), clamp(Math.round(+m[3]), 0, 255)];
    return [0, 0, 0];
  }
  const rgbaA = (color, a) => { const [r, g, b] = parseCss(color); return `rgba(${r},${g},${b},${clamp(a).toFixed(4)})`; };
  const easeOf = (name, api) => { try { return EZ.get(name == null ? 'snap' : name); } catch (e) { throw err(`${api}: unknown ease; pass a name accepted by T3.EZ.get (${e.message})`); } };

  // 找内容矩形：缩成小图再扫（不在整幅画布上读像素）。返回舞台 px 的 [x0, y0, x1, y1]
  const SMALL_W = 192, SMALL_H = 108;
  let smallCv = null;
  const boundsByKey = new Map();
  function contentBounds(ctx, key) {
    const W = ctx.canvas.width, H = ctx.canvas.height;
    const ck = key != null ? `${String(key)}@${W}x${H}` : null;
    if (ck && boundsByKey.has(ck)) return boundsByKey.get(ck);
    if (!smallCv) { smallCv = document.createElement('canvas'); smallCv.width = SMALL_W; smallCv.height = SMALL_H; smallCv.getContext('2d', { willReadFrequently: true }); }
    const sx = smallCv.getContext('2d', { willReadFrequently: true });
    sx.setTransform(1, 0, 0, 1, 0, 0); sx.clearRect(0, 0, SMALL_W, SMALL_H);
    sx.drawImage(ctx.canvas, 0, 0, SMALL_W, SMALL_H);                    // 五参写法：舞台画布被 rs2k 放大时也读整张
    const d = sx.getImageData(0, 0, SMALL_W, SMALL_H).data;
    let x0 = SMALL_W, y0 = SMALL_H, x1 = -1, y1 = -1;
    for (let j = 0; j < SMALL_H; j++) for (let i = 0; i < SMALL_W; i++) if (d[(j * SMALL_W + i) * 4 + 3] > 0) { if (i < x0) x0 = i; if (i > x1) x1 = i; if (j < y0) y0 = j; if (j > y1) y1 = j; }
    const sxF = W / SMALL_W, syF = H / SMALL_H;
    const box = x1 < x0 ? [0, 0, W, H] : [Math.max(0, (x0 - 1) * sxF), Math.max(0, (y0 - 1) * syF), Math.min(W, (x1 + 2) * sxF), Math.min(H, (y1 + 2) * syF)];
    if (ck && x1 >= x0) { if (boundsByKey.size >= 128) boundsByKey.clear(); boundsByKey.set(ck, box); }
    return box;
  }

  function validateSheen(f, o, api) {
    if (!Number.isFinite(f)) throw err(`${api}: f must be a finite frame number`);
    if (!o || typeof o !== 'object' || !Number.isFinite(o.at)) throw err(`${api}: opts.at is required and must be a finite frame`);
    const dur = o.dur == null ? 10 : o.dur;
    if (!Number.isFinite(dur) || dur <= 0) throw err(`${api}: dur must be a positive finite number of frames`);
    const angle = o.angle == null ? -24 : o.angle;
    if (!Number.isFinite(angle)) throw err(`${api}: angle must be a finite degree number`);
    const width = o.width == null ? 160 : o.width;
    if (!Number.isFinite(width) || width <= 0) throw err(`${api}: width must be a positive finite px number`);
    const bands = o.bands == null ? DEFAULT_BANDS : o.bands;
    if (!Array.isArray(bands) || bands.length < 1 || bands.length > 3) throw err(`${api}: bands must be an array of 1 to 3 band descriptors`);
    bands.forEach((b, i) => {
      if (!b || typeof b !== 'object') throw err(`${api}: bands[${i}] must be an object`);
      const bat = b.at == null ? 0 : b.at, bw = b.w == null ? 1 : b.w, ba = b.a == null ? 0.55 : b.a;
      if (![bat, bw, ba].every(Number.isFinite) || bw <= 0 || ba < 0 || ba > 1) throw err(`${api}: bands[${i}] needs finite at, w > 0, and 0 <= a <= 1`);
    });
    if (o.from != null && o.from !== 'auto' && !Number.isFinite(o.from)) throw err(`${api}: from must be 'auto' or a finite px offset`);
    if (o.to != null && o.to !== 'auto' && !Number.isFinite(o.to)) throw err(`${api}: to must be 'auto' or a finite px offset`);
    const blend = o.blend == null ? 'screen' : o.blend;
    if (typeof blend !== 'string' || !blend) throw err(`${api}: blend must be a composite operation string`);
    return { at: o.at, dur, angle, width, bands, from: o.from == null ? 'auto' : o.from, to: o.to == null ? 'auto' : o.to, blend, easeFn: easeOf(o.ease, api) };
  }
  function sheenGeom(f, v, box) {
    const rad = (v.angle * Math.PI) / 180, ux = Math.cos(rad), uy = Math.sin(rad);
    const [bx0, by0, bx1, by1] = box;
    const mx = 0.5 * (bx0 + bx1), my = 0.5 * (by0 + by1);
    const c = [bx0 * ux + by0 * uy, bx1 * ux + by0 * uy, bx0 * ux + by1 * uy, bx1 * ux + by1 * uy];
    const pMin = Math.min(...c), pMax = Math.max(...c);
    let frontExt = 0, backExt = 0;
    for (const b of v.bands) { const bat = b.at == null ? 0 : b.at, hw = 0.5 * (b.w == null ? 1 : b.w) * v.width; frontExt = Math.max(frontExt, -bat * v.width + hw); backExt = Math.max(backExt, bat * v.width + hw); }
    const sFrom = v.from === 'auto' ? pMin - frontExt - 2 : v.from, sTo = v.to === 'auto' ? pMax + backExt + 2 : v.to;
    const on = f >= v.at && f <= v.at + v.dur;
    const kk = f <= v.at ? 0 : f >= v.at + v.dur ? 1 : (f - v.at) / v.dur;
    const p = on ? v.easeFn(clamp(kk)) : (f < v.at ? 0 : 1);
    const s = sFrom + (sTo - sFrom) * p, mProj = mx * ux + my * uy;
    const cx = mx + (s - mProj) * ux, cy = my + (s - mProj) * uy, half = 0.5 * v.width;
    return { on, p, s, ux, uy, mx, my, mProj, x0: cx - half * ux, y0: cy - half * uy, x1: cx + half * ux, y1: cy + half * uy };
  }
  function sheenAt(f, opts) {
    const v = validateSheen(f, opts, 'T3.mv.sheenAt');
    const box = Array.isArray(opts.bounds) && opts.bounds.length === 4 ? opts.bounds : [0, 0, opts.w == null ? 1920 : opts.w, opts.h == null ? 1080 : opts.h];
    const g = sheenGeom(f, v, box);
    return { on: g.on, p: g.p, x0: g.x0, y0: g.y0, x1: g.x1, y1: g.y1 };
  }
  function sheen(ctx, f, opts) {
    if (!ctx || !ctx.canvas || typeof ctx.save !== 'function') throw err('T3.mv.sheen(ctx, f, opts): ctx must be a 2D canvas context');
    const v = validateSheen(f, opts, 'T3.mv.sheen');
    if (f < v.at || f > v.at + v.dur) return;
    const k = T3.look.k(ctx.canvas), W = ctx.canvas.width, H = ctx.canvas.height;
    if (W <= 0 || H <= 0) return;
    const pw = Math.max(1, Math.round(W * k)), ph = Math.max(1, Math.round(H * k));
    let box;
    if (Array.isArray(opts.bounds) && opts.bounds.length === 4) box = opts.bounds;
    else if (v.from === 'auto' || v.to === 'auto') box = contentBounds(ctx, opts.key);
    else box = [0, 0, W, H];
    const g = sheenGeom(f, v, box);
    const span = Math.hypot(W, H) + v.width * 4, nx = -g.uy, ny = g.ux;
    const sc = getBuf('sheen', pw, ph), sctx = sc.getContext('2d');
    sctx.save();
    sctx.setTransform(1, 0, 0, 1, 0, 0); sctx.globalAlpha = 1; sctx.globalCompositeOperation = 'source-over';
    sctx.clearRect(0, 0, pw, ph);
    sctx.scale(k, k);                                                      // 以下按舞台坐标
    const STOPS = [-1, -0.75, -0.5, -0.25, 0, 0.25, 0.5, 0.75, 1];
    for (const b of v.bands) {
      const bat = b.at == null ? 0 : b.at, bw = (b.w == null ? 1 : b.w) * v.width, ba = b.a == null ? 0.55 : b.a;
      if (ba <= 0) continue;
      const sb = g.s - bat * v.width, hw = 0.5 * bw;
      const bx = g.mx + (sb - g.mProj) * g.ux, by = g.my + (sb - g.mProj) * g.uy;
      const gx0 = bx - hw * g.ux, gy0 = by - hw * g.uy, gx1 = bx + hw * g.ux, gy1 = by + hw * g.uy;
      const grad = sctx.createLinearGradient(gx0, gy0, gx1, gy1);
      for (const u of STOPS) grad.addColorStop(0.5 + 0.5 * u, rgbaA(b.color == null ? '#fff' : b.color, ba * 0.5 * (1 + Math.cos(Math.PI * u))));
      sctx.fillStyle = grad;
      sctx.beginPath();
      sctx.moveTo(gx0 - nx * span, gy0 - ny * span); sctx.lineTo(gx1 - nx * span, gy1 - ny * span);
      sctx.lineTo(gx1 + nx * span, gy1 + ny * span); sctx.lineTo(gx0 + nx * span, gy0 + ny * span);
      sctx.closePath(); sctx.fill();
    }
    sctx.setTransform(1, 0, 0, 1, 0, 0);
    sctx.globalCompositeOperation = 'destination-in';
    sctx.drawImage(ctx.canvas, 0, 0, pw, ph);                              // 五参：把（可能被 rs2k 放大的）舞台画布整张读成物理像素
    sctx.restore();
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0); ctx.globalAlpha = 1; ctx.globalCompositeOperation = v.blend;
    ctx.drawImage(sc, 0, 0, W, H);
    ctx.restore();
  }

  T3.fx = Object.freeze(Object.assign({}, prevFx, { glow, glowShoulder }));
  T3.mv = Object.freeze(Object.assign({}, MV, { sheen, sheenAt }));
  if (registry && Array.isArray(registry.modules)) registry.modules.push('glow');
})();
