/* lib/motion/prism3d.js — 实时色散玻璃棱镜条（T3.three.prismOverlay）：几根真 3D 的玻璃条竖在画面前，折射、分色（红绿蓝错位）、菲涅尔边、高光，
 * Library ids: fx.prism3d
 * 依赖：engine.js、lib/look.js（取倍率）、three r187（见上）。
 *
 * API（默认值写在括号里）：
 *   const p = T3.three.prismOverlay({ count = 3, bars = null, fov = 36, camZ = 6, refract = 0.048, chroma = 0.016, tint = '#dbeafe',
 *                                     opacity = 0.94, renderer = null })
 *       bars：自定义每根条 [{ w = 0.5, h = 4.6, d = 0.5, x, y, z, rotX, rotY, rotZ }]，不给就按 count 排三根（宽窄交替、斜 -0.22 rad）。
 *       返回 { scene, camera, bars, material, draw(ctx, source, state), dispose() }。
 *   p.draw(ctx, source = ctx 自己, { refract, chroma, opacity, each(mesh, i), fov, camX, camY, camZ, lookX, lookY, lookZ, roll, alpha, composite })
 *       source：被折射的画面（canvas / Image），不给就取 ctx 当前的内容（先把没有棱镜的画面画好再调）。
 *       state.each(bar, i)：每帧给每根条设位置 / 旋转 / 缩放（纯函数写法：由帧号算出来）。camX…roll 摆镜头。结果按 alpha / composite 盖在 ctx 上。
 *
 * 用哪几拍：棱镜条的位置和 refract 要有起止——卡在重音拍或转场拍上扫过（条从画外横移进来，refract 从大回到 0.048，走 T3.EZ 曲线）；
 *   不要常驻不动。要交代：条从哪来、去哪（出画面，或者收成一条竖线接下一镜的亮边）。
 * 哪些镜适合：硬金属 / 玻璃 / 晶体主题的镜头、转场前后的一两秒；平面海报式的镜头里放三根，扫过一遍就够。
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/prism3d.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3;
  if (!T3 || !T3.look) throw err('engine.js and lib/look.js are required; load them before prism3d.js');
  T3.three = T3.three || {};
  if ('prismOverlay' in T3.three) throw err('T3.three.prismOverlay already exists; remove the conflicting definition before loading prism3d.js');
  const registry = window.__T3_MOTION;
  const W0 = 1920, H0 = 1080;

  function getTHREE() {
    const T = window.THREE || (window.THREE_FILM3D && window.THREE_FILM3D.THREE) || (window.THREE_ADDONS && window.THREE_ADDONS.THREE) || (window.THREE3 && window.THREE3.THREE);
    if (!T || !T.WebGLRenderer) throw err('three r187 is not loaded (include lib/film3d_boot.mjs before the first prismOverlay call)');
    return T;
  }
  const kStage = () => T3.look.k({ width: W0, height: H0 });

  let ownRenderer = null;
  function sharedRenderer(THREE) {
    const k = kStage(), pw = Math.round(W0 * k), ph = Math.round(H0 * k);
    if (!ownRenderer) {
      ownRenderer = new THREE.WebGLRenderer({ alpha: true, antialias: true, preserveDrawingBuffer: true, powerPreference: 'high-performance' });
      ownRenderer.setPixelRatio(1);
      ownRenderer.toneMapping = THREE.NoToneMapping;
    }
    const s = ownRenderer.getSize(new THREE.Vector2());
    if (s.x !== pw || s.y !== ph) ownRenderer.setSize(pw, ph, false);
    return ownRenderer;
  }

  const VERT = [
    'varying vec3 vN, vV; varying vec4 vClip;',
    'void main(){ vec4 mv = modelViewMatrix * vec4(position, 1.0); vN = normalize(normalMatrix * normal); vV = normalize(-mv.xyz); vClip = projectionMatrix * mv; gl_Position = vClip; }',
  ].join('\n');
  const FRAG = [
    'uniform sampler2D uBg; uniform float uRefract, uChroma, uOpacity; uniform vec3 uTint;',
    'varying vec3 vN, vV; varying vec4 vClip;',
    'void main(){',
    '  vec2 suv = (vClip.xy / vClip.w) * 0.5 + 0.5;',                                      // CanvasTexture 默认 flipY，所以屏幕 NDC 直接当 uv
    '  vec3 N = normalize(vN), V = normalize(vV);',
    '  vec2 off = N.xy * uRefract;',
    '  float r = texture2D(uBg, clamp(suv + off + vec2(uChroma, 0.0), 0.002, 0.998)).r;',
    '  float g = texture2D(uBg, clamp(suv + off, 0.002, 0.998)).g;',
    '  float b = texture2D(uBg, clamp(suv + off - vec2(uChroma, 0.0), 0.002, 0.998)).b;',
    '  vec3 refr = vec3(r, g, b);',
    '  float fr = pow(1.0 - max(0.0, abs(dot(N, V))), 2.6);',
    '  float spec = pow(max(0.0, dot(reflect(-normalize(vec3(0.45, 0.75, 0.5)), N), V)), 28.0);',
    '  vec3 col = mix(refr, uTint, 0.12 + fr * 0.35) + vec3(1.0) * (spec * 0.95 + fr * 0.45);',
    '  gl_FragColor = vec4(col, uOpacity);',
    '}',
  ].join('\n');

  function prismOverlay(opts = {}) {
    const THREE = getTHREE();
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(opts.fov || 36, W0 / H0, 0.05, 200);
    camera.position.set(0, 0, opts.camZ != null ? opts.camZ : 6);
    camera.lookAt(0, 0, 0);
    const count = opts.count || 3;
    const bgCv = document.createElement('canvas'); bgCv.width = 4; bgCv.height = 4;
    const bgTex = new THREE.CanvasTexture(bgCv);
    bgTex.minFilter = THREE.LinearFilter; bgTex.magFilter = THREE.LinearFilter; bgTex.generateMipmaps = false;
    bgTex.colorSpace = THREE.NoColorSpace;                                              // 原样进、原样出
    const material = new THREE.ShaderMaterial({
      transparent: true,
      uniforms: {
        uBg: { value: bgTex },
        uRefract: { value: opts.refract != null ? opts.refract : 0.048 },
        uChroma: { value: opts.chroma != null ? opts.chroma : 0.016 },
        uTint: { value: new THREE.Color(opts.tint || '#dbeafe') },
        uOpacity: { value: opts.opacity != null ? opts.opacity : 0.94 },
      },
      vertexShader: VERT, fragmentShader: FRAG,
    });
    const shapes = opts.bars || Array.from({ length: count }, (_, i) => ({ w: 0.42 + (i % 2) * 0.22, h: 4.8, d: 0.42, x: (i - (count - 1) * 0.5) * 1.45, y: 0, z: 0.2 * (i % 2), rotZ: -0.22 }));
    const bars = [];
    for (const s of shapes) {
      const geo = new THREE.BoxGeometry(s.w || 0.5, s.h || 4.6, s.d || 0.5);
      const m = new THREE.Mesh(geo, material);
      m.position.set(s.x || 0, s.y || 0, s.z || 0);
      m.rotation.set(s.rotX || 0, s.rotY || 0, s.rotZ || 0);
      m.add(new THREE.LineSegments(new THREE.EdgesGeometry(geo), new THREE.LineBasicMaterial({ color: 0xffffff, transparent: true, opacity: 0.55 })));
      scene.add(m);
      bars.push(m);
    }

    const U = material.uniforms;
    function draw(ctx, source, state = {}) {
      if (!ctx || !ctx.canvas) throw err('prismOverlay.draw: ctx must be a 2D canvas context');
      const renderer = opts.renderer || sharedRenderer(THREE);
      const W = ctx.canvas.width, H = ctx.canvas.height;
      const k = T3.look.k(ctx.canvas);
      const pw = Math.max(1, Math.round(W * k)), ph = Math.max(1, Math.round(H * k));
      // 底图抄进物理像素中转画布（不是 1920×1080，rs2k 不会再放大它）
      if (bgCv.width !== pw || bgCv.height !== ph) { bgCv.width = pw; bgCv.height = ph; bgTex.dispose(); }
      const bx = bgCv.getContext('2d');
      bx.setTransform(1, 0, 0, 1, 0, 0); bx.clearRect(0, 0, pw, ph);
      bx.drawImage(source || ctx.canvas, 0, 0, pw, ph);
      bgTex.needsUpdate = true;
      if (state.refract != null) U.uRefract.value = state.refract;
      if (state.chroma != null) U.uChroma.value = state.chroma;
      if (state.opacity != null) U.uOpacity.value = state.opacity;
      if (typeof state.each === 'function') for (let i = 0; i < bars.length; i++) state.each(bars[i], i);
      if (state.fov != null && camera.fov !== state.fov) { camera.fov = state.fov; camera.updateProjectionMatrix(); }
      if (state.camX != null || state.camY != null || state.camZ != null) camera.position.set(state.camX != null ? state.camX : camera.position.x, state.camY != null ? state.camY : camera.position.y, state.camZ != null ? state.camZ : camera.position.z);
      camera.lookAt(state.lookX || 0, state.lookY || 0, state.lookZ || 0);
      if (state.roll) camera.rotateZ(state.roll);

      const oldTarget = renderer.getRenderTarget();
      renderer.setRenderTarget(null);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, true, true);
      renderer.render(scene, camera);
      renderer.setRenderTarget(oldTarget);
      const dom = renderer.domElement;
      ctx.save();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.globalAlpha = state.alpha != null ? state.alpha : 1;
      ctx.globalCompositeOperation = state.composite || 'source-over';
      ctx.drawImage(dom, 0, 0, dom.width, dom.height, 0, 0, W, H);     // 九参：源是渲染器画布的真实像素，目标是舞台坐标
      ctx.restore();
    }
    function dispose() {
      bgTex.dispose(); material.dispose();
      for (const m of bars) { m.geometry.dispose(); for (const c of m.children) { if (c.geometry) c.geometry.dispose(); if (c.material) c.material.dispose(); } }
    }
    return { scene, camera, bars, material, draw, dispose };
  }

  T3.three.prismOverlay = prismOverlay;
  if (registry && Array.isArray(registry.modules)) registry.modules.push('prism3d');
})();
