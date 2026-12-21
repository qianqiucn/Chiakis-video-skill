/* lib/motion/motes3d.js — 空间里的粒子，three.js（r187）Points 版。2D 画布版是 lib/motion/light.js 的 T3.fx.motes。
 * Library ids: fx.motes3d
 *
 * 镜头真的绕进去、穿过去的时候用这一版：粒子有世界坐标，近大远小、近快远慢、虚实都由镜头自己算；
 * 读 Blender 导出的摄影机 json，和 Blender 渲的序列帧对得上。镜头不动或者只平移缩放的，用 2D 版更省。
 *
 * API:
 *   const m = T3.three.motes(o)      造一把粒子 → { points, update, dispose, uniforms, n }。points 加进自己的场景（film3d 等），
 *                                    会被场景里先写了深度的东西挡住。
 *     m.update(f, { camera, cam, offset = 0, H = 1080, rs, amount }) 每帧渲之前调一次。
 *         camera  这一帧要用的 PerspectiveCamera。 cam：T3.three.blenderCam(json) 或那份 json 本身：给了就由它摆好 camera，
 *                 并按快门前后两个子帧算拖影；没给就当镜头不动，只有粒子自己的拖影。Blender 帧号 = f + offset。
 *   const L = T3.three.motesLayer(parent, o)   省事版：自带渲染器和透明画布（CSS screen 叠），盖在序列帧上面 → { canvas, render, scene, motes, dispose }
 *     L.render(f, amount = 1)        o.cam 给 json，o.offset 给帧差，o.amount 可以给强度曲线（和传进来的 amount 相乘）。L.scene 里可以加挡东西的简模（材质 colorWrite: false）：主体前后就分开了。
 *     o.blend 画布的 mixBlendMode，默认 screen；o.z 层级。
 *
 * 参数 o（和 2D 版同名的意思一样，撒法共用 T3.fx.motes.field）
 *   n = 240, seed, falloff = 1.2, order, color, hot = 0.75, a = 1
 *   box     [[x0, y0, z0], [x1, y1, z1]]，粒子活动的盒子，世界坐标，出了盒子从对面绕回来。 blender = true：box、wind 按 Blender 的
 *           坐标写（Z 朝上），这里换成 three 的 (x, z, −y)；false 就直接是 three 坐标。
 *   size    [小, 大] 世界单位（米）的直径，连续撒，默认 [0.0006, 0.005]，按场景大小自己定。
 *   px      [1, 30] 屏幕直径夹在这个范围（1080 高的设计像素）；近处虚掉的一团最大也只到这里。
 *   wind    [x, y, z] 世界单位/格，整体的风。 spread = 0.6 每颗偏离风向和快慢的程度。 wobble = 0.004 晃的幅度（世界单位）。
 *   dof     { focus, k = 0.05 }：焦点距离（世界单位），离焦点越远越虚；k = 光圈（直径 px = k · 1080 · |1 − 焦点/距离|）。
 *           focus 不给：cam 里有焦点用它的，没有就整盒都实。
 *   shutter 0.5 格。 trail 1，拖影按几倍画。 fadeNear / fadeFar：离镜头多近开始淡掉、多远淡没（世界单位），默认 0.02 / 不淡。
 *   amount  曲线写法和 2D 版一样；往 0 走时一颗一颗没。 on / part / ?fxoff=motes3d 整层关。
 * 用几拍    整镜飘着；amount 用 6–12 格进，退场最后走。
 * 适合      三维镜头推、绕、穿过去的时候要有空气；Blender 序列帧上面补灰。
 * 加载      three（importmap + lib/film3d_boot.mjs 或 three_boot.mjs，或 window.THREE）、lib/blender_cam.js、ez.js、light.js 之后。THREE 到调用时才找。
 * 2K        motesLayer 的像素比取 T3.RS（没有就是 1）：rs2k.js 只放大恰好 1920×1080 的画布，这里直接给 2560×1440，不会重复放大。
 *           自己渲的场景把渲染目标的倍率传给 update 的 rs（默认也取 T3.RS）。
 * 已知      中心出了画面的那颗会整颗不见（GL 的规矩），最大 30 px 的在画边会闪掉半颗，镜头快的时候看不出。
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/motes3d.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3;
  if (!T3) throw err('engine.js is not loaded: load it first');
  if (!T3.fx || !T3.fx.motes || !T3.fx.motes.field) throw err('light.js is not loaded: load lib/motion/light.js first');
  const registry = window.__T3_MOTION;
  if (T3.three && T3.three.motes) throw err('T3.three.motes already exists');
  const getTHREE = () => window.THREE || (window.THREE3 && window.THREE3.THREE) || (window.THREE_FILM3D && window.THREE_FILM3D.THREE);
  const def = (v, d) => (v == null ? d : v);
  const toThree = (p, bl) => (bl ? [p[0], p[2], -p[1]] : p);

  const VERT = `
    attribute vec3 aVel; attribute vec4 aRnd; attribute vec4 aLook; attribute vec3 aCol;
    uniform float uF, uSh, uTrail, uWob, uPxH, uFocus, uK, uAmount, uNear, uFar, uA; uniform vec2 uRange, uRes; uniform vec3 uMin, uSize; uniform mat4 uVP0, uVP1;
    varying float vD, vSize, vSoft, vA; varying vec2 vL; varying vec3 vCol;
    vec3 wob(float f) { return uWob * vec3(sin(6.2832 * (f / aRnd.x + aRnd.y)), sin(6.2832 * (f / (aRnd.x * 1.3) + aRnd.z)), cos(6.2832 * (f / (aRnd.x * 1.17) + aRnd.y))); }
    void main() {
      vec3 raw = position * uSize + aVel * uF + wob(uF), w = mod(raw, uSize), off = w - raw;          // 两个子帧用同一圈，绕回去的那格不拉长条
      vec3 pa = uMin + position * uSize + aVel * (uF - uSh * .5) + wob(uF - uSh * .5) + off, pb = uMin + position * uSize + aVel * (uF + uSh * .5) + wob(uF + uSh * .5) + off;
      vec4 c = projectionMatrix * viewMatrix * vec4(uMin + w, 1.), ca = uVP0 * vec4(pa, 1.), cb = uVP1 * vec4(pb, 1.);
      float dist = max(c.w, 1e-5), real = aLook.x * uPxH / dist;
      float coc = uFocus > 0. ? uK * uRes.y * abs(1. - uFocus / dist) : 0.;
      float d = clamp(sqrt(real * real + coc * coc), uRange.x, uRange.y);
      vSoft = clamp(coc / max(d, 1e-3), 0., 1.) * smoothstep(uRange.x * 2., uRange.x * 8., d);
      vL = (ca.w > 1e-4 && cb.w > 1e-4) ? (cb.xy / cb.w - ca.xy / ca.w) * .5 * uRes * uTrail : vec2(0.);
      float L = length(vL); if (L > 400.) { vL *= 400. / L; L = 400.; }
      vD = d * mix(1.12, 1.5, vSoft); vSize = vD + L + 2.; gl_PointSize = vSize; gl_Position = c;
      float shown = clamp((uAmount * 1.2 - aLook.y) / .2, 0., 1.), thin = min(1., real / uRange.x) ;
      vA = uA * aLook.z * shown * mix(.35, 1., thin) * mix(1., .6, vSoft) * (d / (d + .45 * L)) * (1. - .28 * (.5 + .5 * sin(6.2832 * (uF / (aRnd.x * .55) + aRnd.w))))
         * smoothstep(uNear * .5, uNear * 1.5 + 1e-5, dist) * (uFar > 0. ? 1. - smoothstep(uFar * .7, uFar, dist) : 1.);
      vCol = aCol;
      if (vA < .003 || c.w <= 0.) { gl_Position = vec4(2., 2., 2., 1.); gl_PointSize = 1.; }
    }`;
  const FRAG = `
    precision highp float; uniform float uHot; varying float vD, vSize, vSoft, vA; varying vec2 vL; varying vec3 vCol;
    void main() {
      vec2 p = (gl_PointCoord - .5) * vSize; p.y = -p.y;
      float L = length(vL); vec2 u = L > .01 ? vL / L : vec2(1., 0.); float t = clamp(dot(p, u), -L * .5, L * .5), r = length(p - u * t) / (vD * .5);
      if (r >= 1.) discard;
      float hard = 1. - smoothstep(.52, .98, r), soft = .9 * (1. - smoothstep(0., .98, r)), a = mix(hard, soft, vSoft) * vA;
      vec3 c = mix(mix(vCol, vec3(1., .94, .74), uHot * (1. - vSoft)), vCol, smoothstep(0., .8, r));
      gl_FragColor = vec4(c * a, a);
    }`;

  function motes(o) {
    o = o || {};
    const THREE = getTHREE(); if (!THREE) throw err('three.js 没有加载（importmap + lib/film3d_boot.mjs，或 window.THREE）');
    const bl = def(o.blender, true), b = def(o.box, [[-1, -1, 0], [1, 1, 1]]), p0 = toThree(b[0], bl), p1 = toThree(b[1], bl), mn = p0.map((v, i) => Math.min(v, p1[i])), sz = p0.map((v, i) => Math.abs(v - p1[i]));
    if (!sz.every((v) => v > 0)) throw err('motes: box 三个方向都要有厚度');
    const n = def(o.n, 240), sr = def(o.size, [0.0006, 0.005]), K = 1000 / sr[1];                       // 大小借 2D 的撒法：先放大到好算的数，再缩回世界单位
    const F = T3.fx.motes.field({ n, seed: def(o.seed, 11), size: [sr[0] * K, sr[1] * K], falloff: o.falloff, order: o.order, color: o.color });
    const wd = toThree(def(o.wind, [0.0006, 0, 0.0012]), bl), wl = Math.hypot(...wd) || 1e-9, spr = def(o.spread, 0.6), R = T3.rand, sd = def(o.seed, 11);
    const pos = new Float32Array(n * 3), vel = new Float32Array(n * 3), rnd = new Float32Array(n * 4), look = new Float32Array(n * 4), col = new Float32Array(n * 3);
    const hex = (c) => (Array.isArray(c) ? c.map((v) => v / 255) : [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16) / 255));
    F.forEach((q, i) => {
      const k = o.order === 'small' ? 1.5 - q.rank : 0.6 + 0.8 * R(sd, i, 31);
      pos.set([q.rx, q.ry, q.rz], i * 3);
      vel.set(wd.map((v, j) => v * k + wl * spr * (2 * R(sd, i, 32 + j) - 1)), i * 3);
      rnd.set([q.wp, q.wo, R(sd, i, 35), q.tw], i * 4); look.set([q.d / K, q.ord, q.al, 0], i * 4); col.set(hex(q.col), i * 3);
    });
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3)); g.setAttribute('aVel', new THREE.BufferAttribute(vel, 3)); g.setAttribute('aRnd', new THREE.BufferAttribute(rnd, 4)); g.setAttribute('aLook', new THREE.BufferAttribute(look, 4)); g.setAttribute('aCol', new THREE.BufferAttribute(col, 3));
    const U = { uF: 0, uSh: def(o.shutter, 0.5), uTrail: def(o.trail, 1), uWob: def(o.wobble, 0.004), uPxH: 1, uFocus: -1, uK: 0, uAmount: 1, uNear: def(o.fadeNear, 0.02), uFar: def(o.fadeFar, -1), uA: def(o.a, 1), uHot: def(o.hot, 0.75), uRange: new THREE.Vector2(1, 30), uRes: new THREE.Vector2(1920, 1080), uMin: new THREE.Vector3(...mn), uSize: new THREE.Vector3(...sz), uVP0: new THREE.Matrix4(), uVP1: new THREE.Matrix4() };
    const uniforms = {}; for (const k in U) uniforms[k] = { value: U[k] };
    const mat = new THREE.ShaderMaterial({ uniforms, vertexShader: VERT, fragmentShader: FRAG, transparent: true, depthWrite: false, depthTest: true, blending: THREE.CustomBlending, blendEquation: THREE.AddEquation, blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor, blendSrcAlpha: THREE.OneFactor, blendDstAlpha: THREE.OneFactor });
    const points = new THREE.Points(g, mat); points.frustumCulled = false; points.renderOrder = 10;
    const tmp = new THREE.PerspectiveCamera(), px = def(o.px, [1, 30]);
    const vp = (c, out) => { c.matrixWorldInverse.copy(c.matrixWorld).invert(); return out.multiplyMatrices(c.projectionMatrix, c.matrixWorldInverse); };
    let bc = null, bcOf = null;
    return {
      points, uniforms, n,
      update(f, q) {
        q = q || {}; const cam = q.camera, H = def(q.H, 1080), rs = def(q.rs, T3.RS || 1); if (!cam) throw err('motes.update(f, { camera }): 要给这一帧的 camera');
        const src = def(q.cam, o.cam); if (src && src !== bcOf) { if (typeof src.apply === 'function') bc = src; else { if (!T3.three.blenderCam) throw err('lib/blender_cam.js 没有加载'); bc = T3.three.blenderCam(src); } bcOf = src; }
        const of = { offset: def(q.offset, def(o.offset, 0)), W: H * (cam.aspect || 16 / 9), H }, sh = uniforms.uSh.value; let focus = o.dof ? o.dof.focus : null;
        if (src) { const r = bc.apply(cam, f, of); if (focus == null && o.dof !== null) focus = r.focus; bc.apply(tmp, f - sh / 2, of); vp(tmp, uniforms.uVP0.value); bc.apply(tmp, f + sh / 2, of); vp(tmp, uniforms.uVP1.value); }
        else { cam.updateMatrixWorld(); vp(cam, uniforms.uVP0.value); uniforms.uVP1.value.copy(uniforms.uVP0.value); }
        uniforms.uF.value = f; uniforms.uAmount.value = def(q.amount, 1); uniforms.uFocus.value = def(focus, -1); uniforms.uK.value = o.dof ? def(o.dof.k, 0.05) : 0.05;
        uniforms.uRes.value.set(of.W * rs, H * rs); uniforms.uRange.value.set(px[0] * rs, px[1] * rs); uniforms.uPxH.value = H * rs / 2 / Math.tan(cam.fov * Math.PI / 360);
      },
      dispose() { g.dispose(); mat.dispose(); },
    };
  }

  function motesLayer(parent, o) {
    o = o || {};
    const THREE = getTHREE(); if (!THREE) throw err('three.js 没有加载（importmap + lib/film3d_boot.mjs，或 window.THREE）');
    if (!o.cam) throw err('motesLayer: o.cam 要给 cam_export.py 导出的摄影机 json（或 T3.three.blenderCam 的返回值）');
    const W = 1920, H = 1080, rs = T3.RS || 1, canvas = document.createElement('canvas');
    const r = new THREE.WebGLRenderer({ canvas, alpha: true, antialias: true, premultipliedAlpha: true, preserveDrawingBuffer: true });
    r.setPixelRatio(rs); r.setSize(W, H, false); r.setClearColor(0x000000, 0);
    Object.assign(canvas.style, { position: 'absolute', left: 0, top: 0, width: W + 'px', height: H + 'px', pointerEvents: 'none', mixBlendMode: def(o.blend, 'screen') }); if (o.z != null) canvas.style.zIndex = o.z;
    if (parent) parent.appendChild(canvas);
    const scene = new THREE.Scene(), camera = new THREE.PerspectiveCamera(40, W / H, 0.01, 100), m = motes(o); scene.add(m.points);
    const off = /[?&]fxoff=([^&]*)/.exec(window.location.search || ''), dead = !!off && off[1].split(',').some((k) => k === 'all' || k === 'motes3d');
    return {
      canvas, scene, camera, motes: m,
      render(f, amount) {
        const a = def(amount, 1) * T3.fx.motes.num(o.amount, f, 1, 'motesLayer.amount'), hide = dead || o.on === false || !(a > 0.002) || (o.part && T3.partOff && T3.partOff(o.part));
        canvas.style.visibility = hide ? 'hidden' : 'visible'; if (hide) return null;
        m.update(f, { camera, offset: def(o.offset, 0), H, rs, amount: a }); r.render(scene, camera); return { n: m.n };
      },
      dispose() { m.dispose(); r.dispose(); canvas.remove(); },
    };
  }
  T3.three = T3.three || {};
  if (Object.isExtensible(T3.three)) { T3.three.motes = motes; T3.three.motesLayer = motesLayer; } else T3.three = Object.assign({}, T3.three, { motes, motesLayer });
  if (registry && Array.isArray(registry.modules)) registry.modules.push('motes3d');
})();
