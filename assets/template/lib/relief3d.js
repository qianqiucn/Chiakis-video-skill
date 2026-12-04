/* lib/relief3d.js — Deterministic Three.js r187 depth-displaced 2.5D relief renderer (plain script).
 *
 * Parity target: scripts/blender/depth_relief.py (exact scene scale, camera intrinsics, SINE ease-in-out,
 * orbit/crane/push/truck poses, target_uv/target_depth pivot, sRGB Standard color pass-through, and
 * physical thin-lens DOF via fixed-sequence Halton subframe accumulation).
 *
 * Compatibility:
 *   - Plain <script> (no ES import/export); resolves THREE lazily from window.THREE (chiaki) or
 *     window.THREE3.THREE (quickcut lib/three_boot.mjs).
 *   - Exposes window.T3.three.relief3d (no collision with chiaki T3.three.relief or T3.three.loadGLB).
 *   - Pure function of frame index / t: zero Math.random, Date.now, performance.now, THREE.Clock,
 *     or stateful RNG across frames. Every renderFrame() clears accumulation targets before drawing,
 *     guaranteeing identical pixels regardless of render order (single / sequential / random-access).
 *
 * Thin-lens DOF calibration vs Blender depth_relief.py:
 *   - Camera lens = 50 mm, sensor_width = 36 mm (Blender 1 scene unit = 1 m; plane width = 2 units,
 *     base camera distance D = (50 / 36) * 2 = 2.7777778 units).
 *   - Blender aperture diameter in scene units: D_ap = (lens_mm * 1e-3) / fstop = 0.050 / dof.
 *   - Aperture radius used for concentric Halton(2,3) disk sampling: R = 0.025 / dof.
 *   - Focal distance: in orbit/crane mode, signed distance from camera to pivot along camera forward (-Z),
 *     matching Blender dof.focus_object = pivot; in push/truck mode, (-y_blender) - strength * 0.6.
 *   - Subframe count when dof > 0: default 32 (>= 16 required), with Shirley-Chiu concentric disk mapping
 *     on Halton(2, 3) + subpixel AA jitter on Halton(5, 7), accumulated in linear HalfFloatType RT and
 *     encoded with IEC 61966-2-1 linear->sRGB (NoToneMapping, matching Blender Standard view transform).
 *   - When dof <= 0: single direct sRGB-in / sRGB-out pass (zero tone mapping, zero color transform).
 *
 * API:
 *   1. Low-level controller (used by scripts/relief_page.mjs and batch renders):
 *        const ctrl = T3.three.relief3d.create({ width: 1920, height: 1080, canvas? });
 *        ctrl.setAssets({
 *          colorImage,                // HTMLImageElement / HTMLCanvasElement
 *          depthImage?,               // HTMLImageElement / HTMLCanvasElement (8-bit fallback)
 *          depthData?,                // { data: Float32Array (top-down 0..1), width, height } (exact 16-bit/8-bit)
 *          maskImage?,                // optional HTMLImageElement / HTMLCanvasElement
 *        });
 *        ctrl.setParams({
 *          frames: 30, push: null, truck: 0.12, strength: 0.35, dof: 0,
 *          orbit: 0, crane: 0, target_uv: '0.5,0.5', target_depth: 'auto',
 *          overscan: 1.15, subdiv: 10, samples: 32,
 *        });
 *        ctrl.renderFrame(frame1Based, 'color' | 'mask'); // frame in [1..frames]
 *        ctrl.getInfo(); // { pivot, targetDepth, push, dist, fovY, segs, samples, aspect, hasMask }
 *        ctrl.dispose();
 *
 *   2. Direct T3 page layer (holds engine via T3.hold until images load):
 *        const r = T3.three.relief3d.layer(layerEl, {
 *          image: 'assets/img/G01.png', depth: 'assets/img/G01_depth_soft.png',
 *          mask?: 'assets/img/G01_mask.png', width: 1920, height: 1080,
 *          frames: 30, fps: 24, orbit: -6, strength: 0.35, dof: 0, ...
 *        });
 *        // inside segment render(t): r.render(t)  // or r.renderFrame(f1Based, 'color')
 */
(function (global) {
  'use strict';

  const T3 = (global.T3 = global.T3 || {});
  T3.three = T3.three || {};

  const LENS_MM = 50.0;
  const SENSOR_W_MM = 36.0;
  const BASE_DIST = (LENS_MM / SENSOR_W_MM) * 2.0; // 2.7777777777777777

  function getTHREE() {
    const T = global.THREE ||
      (global.THREE_FILM3D && global.THREE_FILM3D.THREE) ||
      (global.THREE3 && global.THREE3.THREE) ||
      null;
    if (!T) {
      throw new Error('T3.three.relief3d: Three.js not loaded (load lib/three/three.min.js, lib/film3d_boot.mjs, or lib/three_boot.mjs first)');
    }
    return T;
  }

  function clampSub(frame, f0, f1) {
    if (global.T3 && global.T3.film3d && typeof global.T3.film3d.clampSubframe === 'function') {
      return global.T3.film3d.clampSubframe(frame, f0, f1);
    }
    if (f0 == null || f1 == null || !Number.isFinite(f0) || !Number.isFinite(f1)) return frame;
    const hi = f1 - 1e-4;
    if (hi <= f0) return f0;
    return Math.max(f0, Math.min(hi, frame));
  }

  function resolveShotRange(obj, fallbackRange) {
    if (Array.isArray(obj) && obj.length >= 2) return [obj[0], obj[1]];
    if (obj && typeof obj === 'object') {
      if (Array.isArray(obj.shotRange) && obj.shotRange.length >= 2) return [obj.shotRange[0], obj.shotRange[1]];
      if (obj.f0 != null && obj.f1 != null) return [obj.f0, obj.f1];
    }
    return fallbackRange || null;
  }

  function halton(index, base) {
    let f = 1.0;
    let r = 0.0;
    let i = index;
    while (i > 0) {
      f /= base;
      r += f * (i % base);
      i = Math.floor(i / base);
    }
    return r;
  }

  // Shirley-Chiu concentric mapping from [0,1)^2 -> unit disk
  function concentricDisk(u1, u2) {
    const sx = 2.0 * u1 - 1.0;
    const sy = 2.0 * u2 - 1.0;
    if (sx === 0.0 && sy === 0.0) return [0.0, 0.0];
    let r, theta;
    if (Math.abs(sx) > Math.abs(sy)) {
      r = sx;
      theta = (Math.PI / 4.0) * (sy / sx);
    } else {
      r = sy;
      theta = (Math.PI / 2.0) - (Math.PI / 4.0) * (sx / sy);
    }
    return [r * Math.cos(theta), r * Math.sin(theta)];
  }

  function parseTargetUV(uv) {
    if (Array.isArray(uv) && uv.length >= 2) return [Number(uv[0]), Number(uv[1])];
    const parts = String(uv == null ? '0.5,0.5' : uv).replace(/，/g, ',').split(',');
    const tu = Number(parts[0]);
    const tv = Number(parts[1]);
    return [Number.isFinite(tu) ? tu : 0.5, Number.isFinite(tv) ? tv : 0.5];
  }

  // Exact port of depth_relief.py:orbit_pose (Blender coordinates: X right, Y forward, Z up)
  function orbitPoseBlender(u, deg, push, dist, pivot, aim0, crane) {
    const th = (deg * (u - 0.5) * Math.PI) / 180.0;
    const ph = (crane * (u - 0.5) * Math.PI) / 180.0;
    const px = pivot[0], py = pivot[1], pz = pivot[2];
    const cPh = Math.cos(ph), sPh = Math.sin(ph);
    const cTh = Math.cos(th), sTh = Math.sin(th);
    function swing(x, y, z) {
      const dx = x - px;
      const dy0 = y - py;
      const dz0 = z - pz;
      const dy = dy0 * cPh + dz0 * sPh;
      const dz = dz0 * cPh - dy0 * sPh;
      return [
        px + dx * cTh - dy * sTh,
        py + dx * sTh + dy * cTh,
        pz + dz,
      ];
    }
    const c = swing(0.0, -dist, 0.0);
    const a = swing(aim0[0], aim0[1], aim0[2]);
    const vx = px - c[0], vy = py - c[1], vz = pz - c[2];
    const norm = Math.max(Math.hypot(vx, vy, vz), 1e-9);
    const k = (push * u) / norm;
    return {
      cam: [c[0] + vx * k, c[1] + vy * k, c[2] + vz * k],
      aim: [a[0] + vx * k, a[1] + vy * k, a[2] + vz * k],
    };
  }

  // Exact port of depth_relief.py auto target-depth median around target_uv
  function computeAutoTargetDepth(depthData, tu, tv) {
    if (!depthData || !depthData.data || !depthData.width || !depthData.height) return 0.7;
    const dw = depthData.width;
    const dh = depthData.height;
    const arr = depthData.data; // top-down row-major float32 in [0,1]
    // In depth_relief.py, d2 is bottom-up, r0 = int((1 - tv) * (dh - 1)), rr = max(2, dw // 100)
    // Slice bottom-up rows [max(0, r0 - rr) .. min(dh - 1, r0 + rr)]
    const r0 = Math.floor((1.0 - tv) * (dh - 1));
    const c0 = Math.floor(tu * (dw - 1));
    const rr = Math.max(2, Math.floor(dw / 100));
    const rLo = Math.max(0, r0 - rr);
    const rHi = Math.min(dh - 1, r0 + rr);
    const cLo = Math.max(0, c0 - rr);
    const cHi = Math.min(dw - 1, c0 + rr);
    const vals = [];
    for (let r = rLo; r <= rHi; r++) {
      const topRow = (dh - 1) - r;
      const base = topRow * dw;
      for (let c = cLo; c <= cHi; c++) {
        vals.push(arr[base + c]);
      }
    }
    if (!vals.length) return 0.7;
    vals.sort((a, b) => a - b);
    const mid = Math.floor(vals.length / 2);
    return vals.length % 2 ? vals[mid] : 0.5 * (vals[mid - 1] + vals[mid]);
  }

  function extractDepthFloatFromImage(img) {
    const w = img.naturalWidth || img.width;
    const h = img.naturalHeight || img.height;
    const cv = document.createElement('canvas');
    cv.width = w;
    cv.height = h;
    const ctx = cv.getContext('2d', { willReadFrequently: true });
    ctx.drawImage(img, 0, 0, w, h);
    const px = ctx.getImageData(0, 0, w, h).data;
    const out = new Float32Array(w * h);
    for (let i = 0; i < w * h; i++) out[i] = px[i * 4] / 255.0;
    return { data: out, width: w, height: h };
  }

  function makeBottomUpFloatTexture(THREE, depthData) {
    const w = depthData.width;
    const h = depthData.height;
    const src = depthData.data;
    const flipped = new Float32Array(w * h);
    for (let y = 0; y < h; y++) {
      const srcOff = (h - 1 - y) * w;
      const dstOff = y * w;
      flipped.set(src.subarray(srcOff, srcOff + w), dstOff);
    }
    const tex = new THREE.DataTexture(flipped, w, h, THREE.RedFormat, THREE.FloatType);
    tex.flipY = false;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  function makeRawImageTexture(THREE, img) {
    const tex = new THREE.Texture(img);
    tex.flipY = true;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.generateMipmaps = false;
    tex.anisotropy = 1;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  // Shaders: exact IEC 61966-2-1 sRGB <-> linear for optical DOF accumulation; raw pass-through when dof == 0
  const RELIEF_VS = `
    uniform sampler2D uDepth;
    uniform float uStrength;
    varying vec2 vUv;
    void main() {
      vUv = uv;
      float d = texture2D(uDepth, uv).r;
      vec3 p = position;
      p.z += uStrength * d;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }
  `;

  const RELIEF_FS = `
    uniform sampler2D uMap;
    uniform float uLinearize;
    uniform float uGrayscale;
    varying vec2 vUv;
    vec3 srgbToLinear(vec3 c) {
      vec3 lo = c / 12.92;
      vec3 hi = pow((c + 0.055) / 1.055, vec3(2.4));
      return mix(lo, hi, step(vec3(0.04045), c));
    }
    void main() {
      vec3 c = texture2D(uMap, vUv).rgb;
      if (uGrayscale > 0.5) {
        c = vec3(c.r);
      }
      if (uLinearize > 0.5) {
        c = srgbToLinear(clamp(c, 0.0, 1.0));
      }
      gl_FragColor = vec4(c, 1.0);
    }
  `;

  const QUAD_VS = `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `;

  const ACCUM_FS = `
    uniform sampler2D uSrc;
    uniform float uWeight;
    varying vec2 vUv;
    void main() {
      gl_FragColor = vec4(texture2D(uSrc, vUv).rgb * uWeight, 1.0);
    }
  `;

  const BLIT_FS = `
    uniform sampler2D uAcc;
    varying vec2 vUv;
    vec3 linearToSrgb(vec3 c) {
      vec3 cl = clamp(c, 0.0, 1.0);
      vec3 lo = cl * 12.92;
      vec3 hi = 1.055 * pow(cl, vec3(1.0 / 2.4)) - 0.055;
      return mix(lo, hi, step(vec3(0.0031308), cl));
    }
    void main() {
      vec3 rgb = linearToSrgb(texture2D(uAcc, vUv).rgb);
      gl_FragColor = vec4(rgb, 1.0);
    }
  `;

  function computeFovYDeg(W, H) {
    // Blender sensor_fit = 'AUTO': sensor_width applies to larger dimension
    const halfTan = (SENSOR_W_MM * 0.5) / LENS_MM; // 0.36
    const halfTanY = W >= H ? halfTan / (W / H) : halfTan;
    return (2.0 * Math.atan(halfTanY) * 180.0) / Math.PI;
  }

  function create(opts) {
    const THREE = getTHREE();
    const o = opts || {};
    let W = Math.max(1, Math.round(o.width || 1920));
    let H = Math.max(1, Math.round(o.height || 1080));
    const rs = (global.T3 && global.T3.RS) || 1;
    function effPR(w, h) {
      const tw = Math.max(1, Math.round(w * rs));
      const th = Math.max(1, Math.round(h * rs));
      return (rs > 1 && (
        (tw - w * rs > 0 && tw - w * rs < 1e-3) ||
        (th - h * rs > 0 && th - h * rs < 1e-3)
      )) ? (rs + 1e-6) : rs;
    }
    let PW = Math.max(1, Math.round(W * rs));
    let PH = Math.max(1, Math.round(H * rs));

    const ownCanvas = !o.canvas;
    const canvas = o.canvas || document.createElement('canvas');
    canvas.width = PW;
    canvas.height = PH;

    const renderer = o.renderer || new THREE.WebGLRenderer({
      canvas,
      alpha: false,
      antialias: false,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    const ownRenderer = !o.renderer;
    const _db = new THREE.Vector2();
    renderer.setPixelRatio(effPR(W, H));
    renderer.setSize(W, H, false);
    renderer.getDrawingBufferSize(_db);
    PW = Math.max(1, _db.x || PW);
    PH = Math.max(1, _db.y || PH);
    renderer.setClearColor(0x000000, 1);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.autoClear = false;

    const scene = new THREE.Scene();
    const cam = new THREE.PerspectiveCamera(computeFovYDeg(W, H), W / H, 0.05, 100.0);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uDepth: { value: null },
        uMap: { value: null },
        uStrength: { value: 0.35 },
        uLinearize: { value: 0.0 },
        uGrayscale: { value: 0.0 },
      },
      vertexShader: RELIEF_VS,
      fragmentShader: RELIEF_FS,
      depthTest: true,
      depthWrite: true,
      side: THREE.DoubleSide,
      toneMapped: false,
    });

    const mesh = new THREE.Mesh(new THREE.BufferGeometry(), mat);
    mesh.frustumCulled = false;
    scene.add(mesh);

    // Fullscreen post quads for thin-lens DOF accumulation
    const quadGeo = new THREE.PlaneGeometry(2, 2);
    const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const accMat = new THREE.ShaderMaterial({
      uniforms: { uSrc: { value: null }, uWeight: { value: 1.0 } },
      vertexShader: QUAD_VS,
      fragmentShader: ACCUM_FS,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
      blendSrcAlpha: THREE.OneFactor,
      blendDstAlpha: THREE.OneFactor,
      toneMapped: false,
    });
    const accScene = new THREE.Scene();
    accScene.add(new THREE.Mesh(quadGeo, accMat));

    const blitMat = new THREE.ShaderMaterial({
      uniforms: { uAcc: { value: null } },
      vertexShader: QUAD_VS,
      fragmentShader: BLIT_FS,
      depthTest: false,
      depthWrite: false,
      toneMapped: false,
    });
    const blitScene = new THREE.Scene();
    blitScene.add(new THREE.Mesh(quadGeo, blitMat));

    let subRT = null;
    let accRT = null;
    function ensureRTs() {
      if (subRT && subRT.width === PW && subRT.height === PH) return;
      if (subRT) subRT.dispose();
      if (accRT) accRT.dispose();
      subRT = new THREE.WebGLRenderTarget(PW, PH, {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: true,
        stencilBuffer: false,
      });
      accRT = new THREE.WebGLRenderTarget(PW, PH, {
        type: THREE.HalfFloatType,
        format: THREE.RGBAFormat,
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        depthBuffer: false,
        stencilBuffer: false,
      });
      accMat.uniforms.uSrc.value = subRT.texture;
      blitMat.uniforms.uAcc.value = accRT.texture;
    }

    let colorTex = null;
    let maskTex = null;
    let depthTex = null;
    let depthData = null;
    let imgAspect = 9.0 / 16.0;

    let geoKey = '';
    const params = {
      frames: 30,
      push: null,
      truck: 0.12,
      strength: 0.35,
      dof: 0.0,
      orbit: 0.0,
      crane: 0.0,
      target_uv: '0.5,0.5',
      target_depth: 'auto',
      overscan: 1.15,
      subdiv: 10,
      samples: 32,
      shotRange: null,
    };

    let resolved = {
      push: 0.35,
      tu: 0.5,
      tv: 0.5,
      td: 0.7,
      pivotB: [0, -0.245, 0],
      pivotT: new THREE.Vector3(0, 0, 0.245),
      segs: 1024,
    };

    function rebuildGeometryIfNeeded() {
      const subdiv = Math.max(1, Math.min(10, Math.round(params.subdiv || 8)));
      const segs = 1 << subdiv;
      const key = `${params.overscan.toFixed(6)}:${imgAspect.toFixed(6)}:${segs}`;
      resolved.segs = segs;
      if (key === geoKey) return;
      geoKey = key;
      const pw = 2.0 * params.overscan;
      const ph = 2.0 * imgAspect * params.overscan;
      const oldGeo = mesh.geometry;
      mesh.geometry = new THREE.PlaneGeometry(pw, ph, segs, segs);
      if (oldGeo) oldGeo.dispose();
    }

    function recomputeDerived() {
      const hasOrbit = Math.abs(params.orbit) > 1e-9 || Math.abs(params.crane) > 1e-9;
      resolved.push = params.push == null ? (hasOrbit ? 0.08 : 0.35) : Number(params.push);
      const uv = parseTargetUV(params.target_uv);
      resolved.tu = uv[0];
      resolved.tv = uv[1];
      if (params.target_depth == null || String(params.target_depth).trim().toLowerCase() === 'auto') {
        resolved.td = computeAutoTargetDepth(depthData, resolved.tu, resolved.tv);
      } else {
        resolved.td = Number(params.target_depth);
      }
      const px = (resolved.tu - 0.5) * 2.0 * params.overscan;
      const py = -params.strength * resolved.td;
      const pz = (0.5 - resolved.tv) * 2.0 * params.overscan * imgAspect;
      resolved.pivotB = [px, py, pz];
      resolved.pivotT.set(px, pz, -py);
      mat.uniforms.uStrength.value = params.strength;
      rebuildGeometryIfNeeded();
    }

    function setSize(w, h) {
      const nw = Math.max(1, Math.round(w));
      const nh = Math.max(1, Math.round(h));
      if (nw === W && nh === H) return;
      W = nw;
      H = nh;
      renderer.setPixelRatio(effPR(W, H));
      renderer.setSize(W, H, false);
      renderer.getDrawingBufferSize(_db);
      PW = Math.max(1, _db.x || Math.max(1, Math.round(W * rs)));
      PH = Math.max(1, _db.y || Math.max(1, Math.round(H * rs)));
      cam.fov = computeFovYDeg(W, H);
      cam.aspect = W / H;
      cam.updateProjectionMatrix();
    }

    function setAssets(a) {
      if (colorTex) { colorTex.dispose(); colorTex = null; }
      if (maskTex) { maskTex.dispose(); maskTex = null; }
      if (depthTex) { depthTex.dispose(); depthTex = null; }

      if (a.colorImage) {
        const iw = a.colorImage.naturalWidth || a.colorImage.width;
        const ih = a.colorImage.naturalHeight || a.colorImage.height;
        imgAspect = ih / iw;
        colorTex = makeRawImageTexture(THREE, a.colorImage);
      }
      if (a.maskImage) {
        maskTex = makeRawImageTexture(THREE, a.maskImage);
      }
      if (a.depthData) {
        depthData = a.depthData;
        depthTex = makeBottomUpFloatTexture(THREE, depthData);
      } else if (a.depthImage) {
        depthData = extractDepthFloatFromImage(a.depthImage);
        depthTex = makeBottomUpFloatTexture(THREE, depthData);
      } else {
        throw new Error('relief3d.setAssets: depthData or depthImage is required');
      }
      mat.uniforms.uDepth.value = depthTex;
      mat.uniforms.uMap.value = colorTex;
      recomputeDerived();
    }

    function setParams(p) {
      if (!p) return;
      if (p.frames != null) params.frames = Math.max(1, Math.round(Number(p.frames)));
      if ('push' in p) params.push = p.push === null || p.push === undefined || p.push === '' ? null : Number(p.push);
      if (p.truck != null) params.truck = Number(p.truck);
      if (p.strength != null) params.strength = Number(p.strength);
      if (p.dof != null) params.dof = Number(p.dof);
      if (p.orbit != null) params.orbit = Number(p.orbit);
      if (p.crane != null) params.crane = Number(p.crane);
      if (p.target_uv != null) params.target_uv = p.target_uv;
      if (p.target_depth != null) params.target_depth = p.target_depth;
      if (p.overscan != null) params.overscan = Number(p.overscan);
      if (p.subdiv != null) params.subdiv = Number(p.subdiv);
      if (p.samples != null) params.samples = Math.max(16, Math.round(Number(p.samples)));
      if ('shotRange' in p || ('f0' in p && 'f1' in p)) {
        params.shotRange = p.shotRange === null ? null : resolveShotRange(p, null);
      }
      recomputeDerived();
    }

    const _basePos = new THREE.Vector3();
    const _baseAim = new THREE.Vector3();
    const _baseQuat = new THREE.Quaternion();
    const _right = new THREE.Vector3();
    const _up = new THREE.Vector3();
    const _fwd = new THREE.Vector3();
    const _tmp = new THREE.Vector3();
    const _baseProj = new THREE.Matrix4();

    function computeCameraPose(frame1Based, rangeOpts) {
      const range = resolveShotRange(rangeOpts, params.shotRange) || [1, params.frames];
      const f = clampSub(frame1Based, range[0], range[1]);
      const u = (1.0 - Math.cos((Math.PI * (f - 1)) / Math.max(1, params.frames - 1))) * 0.5;
      const hasOrbit = Math.abs(params.orbit) > 1e-9 || Math.abs(params.crane) > 1e-9;
      let focusDist;
      if (hasOrbit) {
        const aim0B = [0.0, resolved.pivotB[1], 0.0];
        const pose = orbitPoseBlender(u, params.orbit, resolved.push, BASE_DIST, resolved.pivotB, aim0B, params.crane);
        _basePos.set(pose.cam[0], pose.cam[2], -pose.cam[1]);
        _baseAim.set(pose.aim[0], pose.aim[2], -pose.aim[1]);
        cam.up.set(0, 1, 0);
        cam.position.copy(_basePos);
        cam.lookAt(_baseAim);
        cam.updateMatrixWorld(true);
        _baseQuat.copy(cam.quaternion);
        _fwd.subVectors(_baseAim, _basePos).normalize();
        focusDist = Math.max(0.05, _tmp.subVectors(resolved.pivotT, _basePos).dot(_fwd));
      } else {
        const xB = params.truck * (u - 0.5);
        const yB = -BASE_DIST + resolved.push * u;
        _basePos.set(xB, 0.0, -yB);
        _baseAim.set(xB, 0.0, -yB - 1.0);
        cam.up.set(0, 1, 0);
        cam.position.copy(_basePos);
        cam.quaternion.identity();
        cam.updateMatrixWorld(true);
        _baseQuat.identity();
        focusDist = Math.max(0.05, (-yB) - params.strength * 0.6);
      }
      _right.set(1, 0, 0).applyQuaternion(_baseQuat);
      _up.set(0, 1, 0).applyQuaternion(_baseQuat);
      cam.fov = computeFovYDeg(W, H);
      cam.aspect = W / H;
      cam.updateProjectionMatrix();
      _baseProj.copy(cam.projectionMatrix);
      return { u, focusDist };
    }

    function renderFrame(frame1Based, mode, rangeOpts) {
      const isMask = mode === 'mask';
      if (isMask && !maskTex) throw new Error('relief3d.renderFrame: mask mode requested but no maskImage set');
      if (!isMask && !colorTex) throw new Error('relief3d.renderFrame: no colorImage set');

      mat.uniforms.uMap.value = isMask ? maskTex : colorTex;
      mat.uniforms.uGrayscale.value = isMask ? 1.0 : 0.0;

      const { focusDist } = computeCameraPose(frame1Based, rangeOpts);
      const useDof = params.dof > 0.0;

      if (!useDof) {
        mat.uniforms.uLinearize.value = 0.0;
        cam.position.copy(_basePos);
        cam.quaternion.copy(_baseQuat);
        cam.projectionMatrix.copy(_baseProj);
        cam.projectionMatrixInverse.copy(_baseProj).invert();
        cam.updateMatrixWorld(true);

        renderer.setRenderTarget(null);
        renderer.setViewport(0, 0, W, H);
        renderer.setScissorTest(false);
        renderer.setClearColor(0x000000, 1);
        renderer.clear(true, true, false);
        renderer.render(scene, cam);
        return;
      }

      // Thin-lens DOF: deterministic Halton subframe accumulation in linear HalfFloat RT
      ensureRTs();
      const nSub = Math.max(16, Math.round(params.samples || 32));
      const R = (LENS_MM * 0.001) / (2.0 * params.dof); // 0.025 / dof
      mat.uniforms.uLinearize.value = 1.0;
      accMat.uniforms.uWeight.value = 1.0 / nSub;

      // Clear accumulation buffer completely on EVERY call -> strict render-order independence
      accRT.viewport.set(0, 0, PW, PH);
      renderer.setRenderTarget(accRT);
      renderer.setScissorTest(false);
      renderer.setClearColor(0x000000, 0);
      renderer.clear(true, false, false);

      const m0 = _baseProj.elements[0];
      const m5 = _baseProj.elements[5];

      for (let k = 0; k < nSub; k++) {
        const idx = k + 1;
        const disk = concentricDisk(halton(idx, 2), halton(idx, 3));
        const dx = disk[0];
        const dy = disk[1];
        const jx = ((halton(idx, 5) - 0.5) * 2.0) / PW;
        const jy = ((halton(idx, 7) - 0.5) * 2.0) / PH;

        cam.position.copy(_basePos)
          .addScaledVector(_right, R * dx)
          .addScaledVector(_up, R * dy);
        cam.quaternion.copy(_baseQuat);
        cam.updateMatrixWorld(true);

        cam.projectionMatrix.copy(_baseProj);
        cam.projectionMatrix.elements[8] = -(m0 * R * dx) / focusDist + jx;
        cam.projectionMatrix.elements[9] = -(m5 * R * dy) / focusDist + jy;
        cam.projectionMatrixInverse.copy(cam.projectionMatrix).invert();

        subRT.viewport.set(0, 0, PW, PH);
        renderer.setRenderTarget(subRT);
        renderer.setClearColor(0x000000, 1);
        renderer.clear(true, true, false);
        renderer.render(scene, cam);

        renderer.setRenderTarget(accRT);
        renderer.render(accScene, quadCam);
      }

      renderer.setRenderTarget(null);
      renderer.setViewport(0, 0, W, H);
      renderer.setClearColor(0x000000, 1);
      renderer.clear(true, false, false);
      renderer.render(blitScene, quadCam);
    }

    function getInfo() {
      return {
        width: W,
        height: H,
        aspect: imgAspect,
        dist: BASE_DIST,
        fovY: computeFovYDeg(W, H),
        push: resolved.push,
        targetUV: [resolved.tu, resolved.tv],
        targetDepth: resolved.td,
        pivotBlender: resolved.pivotB.slice(),
        pivotThree: [resolved.pivotT.x, resolved.pivotT.y, resolved.pivotT.z],
        segs: resolved.segs,
        samples: params.dof > 0 ? Math.max(16, Math.round(params.samples || 32)) : 1,
        hasMask: !!maskTex,
      };
    }

    function dispose() {
      if (colorTex) colorTex.dispose();
      if (maskTex) maskTex.dispose();
      if (depthTex) depthTex.dispose();
      if (subRT) subRT.dispose();
      if (accRT) accRT.dispose();
      mesh.geometry.dispose();
      mat.dispose();
      quadGeo.dispose();
      accMat.dispose();
      blitMat.dispose();
      if (ownRenderer) renderer.dispose();
      if (ownCanvas && canvas.parentNode) canvas.parentNode.removeChild(canvas);
    }

    return {
      canvas,
      renderer,
      setSize,
      setAssets,
      setParams,
      renderFrame,
      getInfo,
      dispose,
    };
  }

  // Direct T3 timeline helper: loads assets under T3.hold() and renders purely from t
  function loadImage(url) {
    return new Promise((res, rej) => {
      const im = new Image();
      im.onload = () => res(im);
      im.onerror = () => rej(new Error('relief3d: failed to load image ' + url));
      im.src = url;
    });
  }

  function layer(layerEl, opts) {
    const o = opts || {};
    const W = o.width || 1920;
    const H = o.height || 1080;
    const fps = o.fps || (global.T3_CONFIG && global.T3_CONFIG.fps) || 24;
    const frames = Math.max(1, Math.round(o.frames || 30));
    const startSec = o.start || 0;
    const rs = (global.T3 && global.T3.RS) || 1;
    const cv = document.createElement('canvas');
    cv.width = Math.max(1, Math.round(W * rs));
    cv.height = Math.max(1, Math.round(H * rs));
    Object.assign(cv.style, {
      position: 'absolute', left: '0px', top: '0px',
      width: W + 'px', height: H + 'px', display: 'block',
    });
    if (layerEl) layerEl.appendChild(cv);

    let ctrl = null;
    let ready = false;

    const p = Promise.all([
      loadImage(o.image),
      loadImage(o.depth),
      o.mask ? loadImage(o.mask) : Promise.resolve(null),
    ]).then(([colorImage, depthImage, maskImage]) => {
      ctrl = create({ width: W, height: H, canvas: cv });
      ctrl.setAssets({ colorImage, depthImage, maskImage });
      ctrl.setParams(o);
      ready = true;
    });

    if (typeof T3.hold === 'function') T3.hold(p);

    return {
      canvas: cv,
      ready: p,
      renderFrame(f1, mode, rangeOpts) {
        if (!ready || !ctrl) return;
        ctrl.renderFrame(f1, mode || 'color', rangeOpts);
      },
      render(t, mode, rangeOpts) {
        if (!ready || !ctrl) return;
        const range = resolveShotRange(rangeOpts, resolveShotRange(o, [1, frames]));
        const f1 = clampSub(Math.round((t - startSec) * fps) + 1, range[0], range[1]);
        ctrl.renderFrame(f1, mode || 'color', range);
      },
      getInfo() { return ctrl ? ctrl.getInfo() : null; },
      dispose() { if (ctrl) ctrl.dispose(); },
    };
  }

  T3.three.relief3d = {
    create,
    layer,
    orbitPoseBlender,
    computeFovYDeg,
    BASE_DIST,
  };
})(typeof window !== 'undefined' ? window : globalThis);
