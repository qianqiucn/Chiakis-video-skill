/* project3d.js — Deterministic in-page WebGL camera-projection dolly (Three.js r187).
 *
 * Shared plain <script> (NOT an ES module) usable by BOTH ESM three_boot.mjs (window.THREE3.THREE)
 * and Chiaki's-video-skill (classic global window.THREE). Attaches to window.T3.three.project3d.
 *
 * Geometry & shading mirror scripts/blender/projection/dolly_scene.py:
 *   - Original camera at world origin looking -Z (+Y in Blender, +X right, +Y up):
 *       Blender (bx, by, bz) -> Three.js (bx, bz, -by)
 *       ray(px, py, rho): z = rho * D, pos = ((px - W/2)/F * z, -(py - H/2)/F * z, -z)
 *   - Projective UV in fragment shader:
 *       u = (worldPos.x / -worldPos.z) * (F / W) + 0.5
 *       v = (worldPos.y / -worldPos.z) * (F / H) + 0.5
 *     so frame 1 reproduces the source painting pixel-for-pixel.
 *   - Proxy geometry:
 *       1) plate  : displaced grid (default 2-px step, 48-px margin) from lossless 16-bit rho_plate
 *       2) cards  : vertical-plane alpha cards (shelfL, shelfR, subject/girl) standing on the floor
 *                   (straight-alpha smooth blend + depth-only alpha>0.5 pass for exact dust occlusion)
 *       3) glow   : additive breathing window light card at yn = 0.975 (tex_win.b * wgain * glow)
 *       4) dust   : 3-layer fixed-seed (Mulberry32, seed=7) soft Gaussian quads settling linearly f0..f25
 *   - Camera travel:
 *       Interpolates design.travel (or quartic 0.1309 * (1 - (1 - (n-1)/28)^4)).
 *   - Motion blur:
 *       Deterministic subframe accumulation across Blender's START shutter [n, n + mblur] in
 *       HalfFloatType linear render targets (explicitly cleared every renderFrame() for strict
 *       render-order independence), encoded with exact IEC 61966-2-1 linear -> sRGB at output.
 *   - Passes:
 *       mode = 'beauty' (0) | 'mask' (1: R=shelves, G=subject/girl, B=window).
 *
 * API:
 *   const ctrl = T3.three.project3d.create({
 *     canvas, renderer?, width: 1920, height: 1080,
 *     design,                          // parsed eng/design.json
 *     rho16, rhoWidth, rhoHeight, rhoMin, rhoMax,  // Uint16Array from rho_plate_16.png + meta
 *     // or rhoFloat: Float32Array (W*H)
 *     textures: { plate, win, shelfL, shelfR, subject }, // HTMLImageElement / Canvas / THREE.Texture (subject or girl)
 *     cards?,                          // optional custom card list overriding default shelfL/shelfR/subject
 *     mblur: 0.25, steps: 8, grid: 2,
 *     dust: 180, dustGain: 1.0, dustSeed: 7,
 *     glow: 0.04, glowYn: 0.975,
 *     gains: [1,1,1,...],
 *   });
 *   ctrl.renderFrame(frame1, 'beauty' | 'mask'); // pure function of frame1 (1-based) & mode
 *   ctrl.dispose();
 *
 *   // Live timeline layer helper (holds T3.hold() until all assets & meshes are ready):
 *   const layer = T3.three.project3d.layer(container, {
 *     engUrl: 'assets/proj/eng',       // folder with design.json, rho_plate_16.png, rho_plate_meta.json, tex_*.png
 *     fps: 24, mode: 'beauty', ...opts
 *   });
 *   // Inside segment render(t): layer.draw(t);
 */
(function (root) {
  'use strict';

  const DEFAULT_GAINS = [
    1, 1, 1, 1, 1, 1.3, 1.19, 0.775, 1, 1, 1.3, 1.3, 1, 0.775, 0.775, 1, 1, 1, 1, 1, 1, 1, 1,
  ];
  const D_DEFAULT = 10.0;

  function getTHREE() {
    const T = (root.THREE && root.THREE.WebGLRenderer)
      ? root.THREE
      : ((root.THREE_FILM3D && root.THREE_FILM3D.THREE) || (root.THREE3 && root.THREE3.THREE));
    if (!T) {
      throw new Error('project3d: Three.js not found (expected window.THREE, window.THREE_FILM3D.THREE, or window.THREE3.THREE)');
    }
    return T;
  }

  function clampSub(frame, f0, f1) {
    if (root.T3 && root.T3.film3d && typeof root.T3.film3d.clampSubframe === 'function') {
      return root.T3.film3d.clampSubframe(frame, f0, f1);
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

  function quarticTravel(n) {
    const u = 1.0 - (n - 1.0) / 28.0;
    return 0.1309 * (1.0 - u * u * u * u);
  }

  function makeTravelFn(design) {
    const arr = (design && Array.isArray(design.travel) && design.travel.length >= 2)
      ? design.travel.map(Number)
      : null;
    if (!arr) return quarticTravel;
    // Detect whether design.travel matches the canonical quartic curve for clean extrapolation past frame 23
    const matchesQuartic = Math.abs(arr[0] - quarticTravel(1)) < 1e-6 &&
      Math.abs(arr[1] - quarticTravel(2)) < 1e-6 &&
      Math.abs(arr[arr.length - 1] - quarticTravel(arr.length)) < 1e-5;
    return function travelAt(n) {
      const idx = n - 1.0;
      if (idx >= 0 && idx <= arr.length - 1) {
        const i0 = Math.floor(idx);
        const i1 = Math.min(i0 + 1, arr.length - 1);
        const f = idx - i0;
        return arr[i0] * (1.0 - f) + arr[i1] * f;
      }
      if (matchesQuartic) return quarticTravel(n);
      if (idx < 0) return arr[0] + (arr[1] - arr[0]) * idx;
      const last = arr.length - 1;
      return arr[last] + (arr[last] - arr[last - 1]) * (idx - last);
    };
  }

  function parseGains(gainsOpt) {
    if (Array.isArray(gainsOpt) && gainsOpt.length) return gainsOpt.map(Number);
    if (typeof gainsOpt === 'string' && gainsOpt.trim()) {
      return gainsOpt.split(',').map((s) => parseFloat(s.trim())).filter(Number.isFinite);
    }
    return DEFAULT_GAINS.slice();
  }

  // Deterministic Halton low-discrepancy sequence (subpixel AA across motion-blur subframes)
  function halton(index, base) {
    let f = 1.0, r = 0.0, i = index;
    while (i > 0) {
      f /= base;
      r += f * (i % base);
      i = Math.floor(i / base);
    }
    return r;
  }

  // Deterministic Mulberry32 PRNG (purely seed-driven, zero Math.random)
  function mulberry32(seed) {
    let a = (seed >>> 0) || 1;
    return function rand() {
      a = (a + 0x6D2B79F5) >>> 0;
      let t = Math.imul(a ^ (a >>> 15), 1 | a);
      t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
      return ((t ^ (t >>> 14)) >>> 0) / 4294967296.0;
    };
  }

  function randNormal(rng) {
    const u1 = Math.max(rng(), 1e-12);
    const u2 = rng();
    return Math.sqrt(-2.0 * Math.log(u1)) * Math.cos(2.0 * Math.PI * u2);
  }

  function makeTexture(THREE, src) {
    if (!src) return null;
    if (src.isTexture) {
      src.wrapS = THREE.ClampToEdgeWrapping;
      src.wrapT = THREE.ClampToEdgeWrapping;
      src.minFilter = THREE.LinearFilter;
      src.magFilter = THREE.LinearFilter;
      src.generateMipmaps = false;
      src.colorSpace = THREE.NoColorSpace;
      src.needsUpdate = true;
      return src;
    }
    const tex = new THREE.Texture(src);
    tex.flipY = true;
    tex.wrapS = THREE.ClampToEdgeWrapping;
    tex.wrapT = THREE.ClampToEdgeWrapping;
    tex.minFilter = THREE.LinearFilter;
    tex.magFilter = THREE.LinearFilter;
    tex.generateMipmaps = false;
    tex.colorSpace = THREE.NoColorSpace;
    tex.needsUpdate = true;
    return tex;
  }

  function buildRhoFloat(opts, W, H) {
    if (opts.rhoFloat && opts.rhoFloat.length) {
      return { data: opts.rhoFloat, w: opts.rhoWidth || W, h: opts.rhoHeight || H };
    }
    if (!opts.rho16 || !opts.rho16.length) {
      throw new Error('project3d: missing rho16 (Uint16Array) or rhoFloat');
    }
    const rw = opts.rhoWidth || W;
    const rh = opts.rhoHeight || H;
    const rmin = Number(opts.rhoMin);
    const rmax = Number(opts.rhoMax);
    const span = (rmax > rmin) ? (rmax - rmin) : 1.0;
    const out = new Float64Array(rw * rh);
    const u16 = opts.rho16;
    const scale = span / 65535.0;
    for (let i = 0; i < rw * rh; i++) {
      out[i] = rmin + u16[i] * scale;
    }
    return { data: out, w: rw, h: rh };
  }

  const GLSL_SRGB_HELPERS = `
    vec3 srgbToLinear(vec3 c) {
      vec3 lo = c / 12.92;
      vec3 hi = pow(max((c + 0.055) / 1.055, vec3(0.0)), vec3(2.4));
      return mix(lo, hi, step(vec3(0.04045), c));
    }
    vec3 linearToSrgb(vec3 c) {
      c = clamp(c, 0.0, 1.0);
      vec3 lo = c * 12.92;
      vec3 hi = 1.055 * pow(max(c, vec3(0.0)), vec3(1.0 / 2.4)) - 0.055;
      return mix(lo, hi, step(vec3(0.0031308), c));
    }
  `;

  const PROJ_VERT = `
    varying vec3 vWorldPos;
    void main() {
      vec4 wp = modelMatrix * vec4(position, 1.0);
      vWorldPos = wp.xyz;
      gl_Position = projectionMatrix * viewMatrix * wp;
    }
  `;

  const PLATE_FRAG = `
    uniform sampler2D uPlate;
    uniform sampler2D uWin;
    uniform float uHasWin;
    uniform float uF;
    uniform float uW;
    uniform float uH;
    uniform float uMode;
    uniform float uWgain;
    varying vec3 vWorldPos;
    ${GLSL_SRGB_HELPERS}
    void main() {
      float depth = max(-vWorldPos.z, 1e-5);
      vec2 uv = vec2(
        (vWorldPos.x / depth) * (uF / uW) + 0.5,
        (vWorldPos.y / depth) * (uF / uH) + 0.5
      );
      vec3 pLin = srgbToLinear(texture2D(uPlate, uv).rgb);
      vec3 wRaw = (uHasWin > 0.5) ? texture2D(uWin, uv).rgb : vec3(0.0);
      float k = 1.0 + (uWgain - 1.0) * wRaw.g;
      vec3 lit = pLin * k;
      vec3 maskc = vec3(0.0, 0.0, wRaw.r);
      vec3 col = mix(lit, maskc, uMode);
      gl_FragColor = vec4(col, 1.0);
    }
  `;

  const CARD_FRAG = `
    uniform sampler2D uMap;
    uniform float uF;
    uniform float uW;
    uniform float uH;
    uniform float uMode;
    uniform vec3 uMaskColor;
    varying vec3 vWorldPos;
    ${GLSL_SRGB_HELPERS}
    void main() {
      float depth = max(-vWorldPos.z, 1e-5);
      vec2 uv = vec2(
        (vWorldPos.x / depth) * (uF / uW) + 0.5,
        (vWorldPos.y / depth) * (uF / uH) + 0.5
      );
      vec4 texel = texture2D(uMap, uv);
      if (texel.a <= 0.0005) discard;
      vec3 cLin = srgbToLinear(texel.rgb);
      vec3 col = mix(cLin, uMaskColor, uMode);
      gl_FragColor = vec4(col, texel.a);
    }
  `;

  const CARD_DEPTH_FRAG = `
    uniform sampler2D uMap;
    uniform float uF;
    uniform float uW;
    uniform float uH;
    varying vec3 vWorldPos;
    void main() {
      float depth = max(-vWorldPos.z, 1e-5);
      vec2 uv = vec2(
        (vWorldPos.x / depth) * (uF / uW) + 0.5,
        (vWorldPos.y / depth) * (uF / uH) + 0.5
      );
      if (texture2D(uMap, uv).a < 0.5) discard;
      gl_FragColor = vec4(0.0);
    }
  `;

  const GLOW_FRAG = `
    uniform sampler2D uWin;
    uniform float uF;
    uniform float uW;
    uniform float uH;
    uniform float uMode;
    uniform float uWgain;
    uniform float uGlow;
    varying vec3 vWorldPos;
    void main() {
      float depth = max(-vWorldPos.z, 1e-5);
      vec2 uv = vec2(
        (vWorldPos.x / depth) * (uF / uW) + 0.5,
        (vWorldPos.y / depth) * (uF / uH) + 0.5
      );
      float wB = texture2D(uWin, uv).b;
      float inten = wB * uWgain * (1.0 - uMode) * uGlow;
      gl_FragColor = vec4(vec3(1.0, 0.93, 0.82) * inten, 1.0);
    }
  `;

  const DUST_VERT = `
    attribute vec3 aMove;
    attribute vec3 aCol;
    uniform float uSettle;
    varying vec2 vUv;
    varying vec3 vCol;
    void main() {
      vUv = uv;
      vCol = aCol;
      vec3 p = position + aMove * uSettle;
      gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
    }
  `;

  const DUST_FRAG = `
    uniform float uMode;
    varying vec2 vUv;
    varying vec3 vCol;
    void main() {
      vec2 d = vUv * 2.0 - 1.0;
      float fall = exp(-4.5 * dot(d, d));
      float st = fall * (1.0 - uMode);
      gl_FragColor = vec4(vCol * st, 1.0);
    }
  `;

  const QUAD_VERT = `
    varying vec2 vUv;
    void main() {
      vUv = uv;
      gl_Position = vec4(position.xy, 0.0, 1.0);
    }
  `;

  const ACCUM_FRAG = `
    uniform sampler2D uPrev;
    uniform sampler2D uSample;
    varying vec2 vUv;
    void main() {
      gl_FragColor = texture2D(uPrev, vUv) + texture2D(uSample, vUv);
    }
  `;

  const BLIT_SRGB_FRAG = `
    uniform sampler2D uAccum;
    uniform float uInvCount;
    varying vec2 vUv;
    ${GLSL_SRGB_HELPERS}
    void main() {
      vec3 lin = texture2D(uAccum, vUv).rgb * uInvCount;
      gl_FragColor = vec4(linearToSrgb(lin), 1.0);
    }
  `;

  function create(opts) {
    const THREE = getTHREE();
    const design = opts.design || {};
    const W = Number(opts.width || 1920);
    const H = Number(opts.height || 1080);
    const D = Number(opts.D || D_DEFAULT);
    const F = Number(design.F || 1159.0);
    const pitchDeg = Number(design.pitch_deg || 0.0);
    const TAN = Math.tan(pitchDeg * Math.PI / 180.0);
    const grid = Math.max(1, parseInt(opts.grid == null ? 2 : opts.grid, 10));
    const margin = Number(opts.margin == null ? 48 : opts.margin);
    const mblur = Number(opts.mblur == null ? 0.25 : opts.mblur);
    const steps = Math.max(1, parseInt(opts.steps == null ? 8 : opts.steps, 10));
    const subframes = mblur > 0 ? Math.max(16, steps * 2) : 1;
    const dustCount = Math.max(0, parseInt(opts.dust == null ? 180 : opts.dust, 10));
    const dustGain = Number(opts.dustGain == null ? 1.0 : opts.dustGain);
    const dustSeed = parseInt(opts.dustSeed == null ? 7 : opts.dustSeed, 10);
    const glowStrength = Number(opts.glow == null ? 0.04 : opts.glow);
    const glowYn = Number(opts.glowYn == null ? 0.975 : opts.glowYn);
    const gains = parseGains(opts.gains);
    const travelAt = makeTravelFn(design);
    const defaultShotRange = opts.clampSubframe === false
      ? null
      : resolveShotRange(
          opts,
          (design && Array.isArray(design.travel) && design.travel.length >= 2)
            ? [1, design.travel.length]
            : (opts.frames != null ? [1, Number(opts.frames)] : null)
        );

    function rowfactor(y) {
      return 1.0 / (1.0 + (y - H * 0.5) * TAN / F);
    }
    function ray(px, py, rho) {
      const z = rho * D;
      return [(px - W * 0.5) / F * z, -(py - H * 0.5) / F * z, -z];
    }

    // Renderer setup
    let renderer = opts.renderer || null;
    let ownsRenderer = false;
    if (!renderer) {
      if (!opts.canvas) throw new Error('project3d.create: canvas or renderer required');
      renderer = new THREE.WebGLRenderer({
        canvas: opts.canvas,
        antialias: false,
        alpha: false,
        depth: true,
        stencil: false,
        preserveDrawingBuffer: true,
        powerPreference: 'high-performance',
      });
      ownsRenderer = true;
    }
    const rs = (root.T3 && root.T3.RS) || 1;
    const targetPW = Math.max(1, Math.round(W * rs));
    const targetPH = Math.max(1, Math.round(H * rs));
    const pr = (rs > 1 && (
      (targetPW - W * rs > 0 && targetPW - W * rs < 1e-3) ||
      (targetPH - H * rs > 0 && targetPH - H * rs < 1e-3)
    )) ? (rs + 1e-6) : rs;
    renderer.setPixelRatio(pr);
    renderer.setSize(W, H, false);
    const _db = new THREE.Vector2();
    renderer.getDrawingBufferSize(_db);
    const PW = Math.max(1, _db.x || targetPW);
    const PH = Math.max(1, _db.y || targetPH);
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.autoClear = false;
    renderer.sortObjects = true;

    const fovY = 2.0 * Math.atan((H * 0.5) / F) * 180.0 / Math.PI;
    const camera = new THREE.PerspectiveCamera(fovY, W / H, 0.05, 200.0);
    camera.position.set(0, 0, 0);
    camera.rotation.set(0, 0, 0);
    camera.updateMatrixWorld(true);
    camera.updateProjectionMatrix();

    const scene = new THREE.Scene();
    const disposables = [];
    const textures = opts.textures || {};
    const tPlate = makeTexture(THREE, textures.plate);
    const tWin = makeTexture(THREE, textures.win);
    const tShelfL = makeTexture(THREE, textures.shelfL);
    const tShelfR = makeTexture(THREE, textures.shelfR);
    const tSubject = makeTexture(THREE, textures.subject || textures.girl);
    for (const t of [tPlate, tWin, tShelfL, tShelfR, tSubject]) {
      if (t) disposables.push(t);
    }

    const sharedUniforms = {
      uF: { value: F },
      uW: { value: W },
      uH: { value: H },
      uMode: { value: 0.0 },
      uWgain: { value: 1.0 },
      uSettle: { value: 0.0 },
    };

    // 1. Displaced plate mesh (matches dolly_scene.py:230-244)
    const rhoInfo = buildRhoFloat(opts, W, H);
    const rhoData = rhoInfo.data;
    const rW = rhoInfo.w;
    const rH = rhoInfo.h;
    const xs = [];
    for (let x = -margin; x <= W + margin; x += grid) xs.push(x);
    const ys = [];
    for (let y = -margin; y <= H + margin; y += grid) ys.push(y);
    const nx = xs.length;
    const ny = ys.length;
    const positions = new Float32Array(nx * ny * 3);
    const scaleX = rW / W;
    const scaleY = rH / H;
    let pOff = 0;
    for (let j = 0; j < ny; j++) {
      const py = ys[j];
      const fy = Math.min(Math.max(py * scaleY - 0.5, 0.0), rH - 1.001);
      const y0 = Math.floor(fy);
      const ay = fy - y0;
      const row0 = y0 * rW;
      const row1 = (y0 + 1) * rW;
      for (let i = 0; i < nx; i++) {
        const px = xs[i];
        const fx = Math.min(Math.max(px * scaleX - 0.5, 0.0), rW - 1.001);
        const x0 = Math.floor(fx);
        const ax = fx - x0;
        const r = rhoData[row0 + x0] * (1.0 - ax) * (1.0 - ay) +
                  rhoData[row0 + x0 + 1] * ax * (1.0 - ay) +
                  rhoData[row1 + x0] * (1.0 - ax) * ay +
                  rhoData[row1 + x0 + 1] * ax * ay;
        const z = r * D;
        positions[pOff++] = (px - W * 0.5) / F * z;
        positions[pOff++] = -(py - H * 0.5) / F * z;
        positions[pOff++] = -z;
      }
    }
    const quadCount = (nx - 1) * (ny - 1);
    const indices = new Uint32Array(quadCount * 6);
    let iOff = 0;
    for (let j = 0; j < ny - 1; j++) {
      const r0 = j * nx;
      const r1 = (j + 1) * nx;
      for (let i = 0; i < nx - 1; i++) {
        const a = r0 + i;
        const b = r0 + i + 1;
        const c = r1 + i + 1;
        const d = r1 + i;
        indices[iOff++] = a;
        indices[iOff++] = d;
        indices[iOff++] = c;
        indices[iOff++] = a;
        indices[iOff++] = c;
        indices[iOff++] = b;
      }
    }
    const plateGeo = new THREE.BufferGeometry();
    plateGeo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    plateGeo.setIndex(new THREE.BufferAttribute(indices, 1));
    disposables.push(plateGeo);

    const plateMat = new THREE.ShaderMaterial({
      uniforms: {
        uPlate: { value: tPlate },
        uWin: { value: tWin || tPlate },
        uHasWin: { value: tWin ? 1.0 : 0.0 },
        uF: sharedUniforms.uF,
        uW: sharedUniforms.uW,
        uH: sharedUniforms.uH,
        uMode: sharedUniforms.uMode,
        uWgain: sharedUniforms.uWgain,
      },
      vertexShader: PROJ_VERT,
      fragmentShader: PLATE_FRAG,
      side: THREE.DoubleSide,
      depthTest: true,
      depthWrite: true,
      transparent: false,
    });
    disposables.push(plateMat);
    const plateMesh = new THREE.Mesh(plateGeo, plateMat);
    plateMesh.frustumCulled = false;
    plateMesh.renderOrder = 0;
    scene.add(plateMesh);

    function makeVPlaneGeo(yn, x0, x1, y0, y1) {
      const pts = [
        ray(x0, y0, yn * rowfactor(y0)),
        ray(x1, y0, yn * rowfactor(y0)),
        ray(x1, y1, yn * rowfactor(y1)),
        ray(x0, y1, yn * rowfactor(y1)),
      ];
      const v = new Float32Array([
        pts[0][0], pts[0][1], pts[0][2],
        pts[1][0], pts[1][1], pts[1][2],
        pts[2][0], pts[2][1], pts[2][2],
        pts[3][0], pts[3][1], pts[3][2],
      ]);
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.BufferAttribute(v, 3));
      geo.setIndex([0, 3, 2, 0, 2, 1]);
      disposables.push(geo);
      return geo;
    }

    // 2. Additive window glow card (yn = 0.975, between far wall and subject)
    if (tWin && glowStrength > 0) {
      const glowGeo = makeVPlaneGeo(glowYn, -70, W + 70, -70, H + 70);
      const glowMat = new THREE.ShaderMaterial({
        uniforms: {
          uWin: { value: tWin },
          uF: sharedUniforms.uF,
          uW: sharedUniforms.uW,
          uH: sharedUniforms.uH,
          uMode: sharedUniforms.uMode,
          uWgain: sharedUniforms.uWgain,
          uGlow: { value: glowStrength },
        },
        vertexShader: PROJ_VERT,
        fragmentShader: GLOW_FRAG,
        side: THREE.DoubleSide,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthTest: true,
        depthWrite: false,
      });
      disposables.push(glowMat);
      const glowMesh = new THREE.Mesh(glowGeo, glowMat);
      glowMesh.frustumCulled = false;
      glowMesh.renderOrder = 1;
      scene.add(glowMesh);
    }

    // 3. Vertical alpha cards (sorted far -> near so smooth alpha compositing matches depth order,
    //    followed by depth-only alpha>0.5 pass so 3D dust behind each card is occluded accurately)
    const ynShelf = Number(design.yn_shelf != null ? design.yn_shelf : 0.5718);
    const ynSub = Number(design.yn_subject != null ? design.yn_subject : (design.yn_her != null ? design.yn_her : 0.9447));
    const cardSpecs = Array.isArray(opts.cards) ? opts.cards.slice() : [
      { name: 'subject', yn: ynSub, box: [860, 1070, 585, 905], tex: tSubject, maskColor: [0, 1, 0] },
      { name: 'shelfL', yn: ynShelf, box: [-70, 600, -70, 1000], tex: tShelfL, maskColor: [1, 0, 0] },
      { name: 'shelfR', yn: ynShelf, box: [1320, 1990, -70, 1000], tex: tShelfR, maskColor: [1, 0, 0] },
    ];
    // Sort back-to-front (largest yn first)
    cardSpecs.sort((a, b) => Number(b.yn) - Number(a.yn));

    let curOrder = 2;
    for (const c of cardSpecs) {
      const tex = c.tex ? makeTexture(THREE, c.tex) : null;
      if (!tex) continue;
      if (tex !== c.tex) disposables.push(tex);
      const [x0, x1, y0, y1] = c.box;
      const geo = makeVPlaneGeo(Number(c.yn), x0, x1, y0, y1);
      const mc = c.maskColor || [1, 0, 0];

      const matColor = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: tex },
          uF: sharedUniforms.uF,
          uW: sharedUniforms.uW,
          uH: sharedUniforms.uH,
          uMode: sharedUniforms.uMode,
          uMaskColor: { value: new THREE.Vector3(mc[0], mc[1], mc[2]) },
        },
        vertexShader: PROJ_VERT,
        fragmentShader: CARD_FRAG,
        side: THREE.DoubleSide,
        transparent: true,
        blending: THREE.NormalBlending,
        depthTest: true,
        depthWrite: false,
      });
      disposables.push(matColor);
      const meshColor = new THREE.Mesh(geo, matColor);
      meshColor.frustumCulled = false;
      meshColor.renderOrder = curOrder++;
      scene.add(meshColor);

      const matDepth = new THREE.ShaderMaterial({
        uniforms: {
          uMap: { value: tex },
          uF: sharedUniforms.uF,
          uW: sharedUniforms.uW,
          uH: sharedUniforms.uH,
        },
        vertexShader: PROJ_VERT,
        fragmentShader: CARD_DEPTH_FRAG,
        side: THREE.DoubleSide,
        colorWrite: false,
        depthTest: true,
        depthWrite: true,
      });
      disposables.push(matDepth);
      const meshDepth = new THREE.Mesh(geo, matDepth);
      meshDepth.frustumCulled = false;
      meshDepth.renderOrder = curOrder++;
      scene.add(meshDepth);
    }

    // 4. Three-layer fixed-seed settling dust quads (exact recipe from dolly_scene.py:261-303)
    if (dustCount > 0) {
      const rng = mulberry32(dustSeed);
      const layers = [
        [0.60, 0.70],
        [0.70, 0.82],
        [0.82, 0.95],
      ];
      const dv = new Float32Array(dustCount * 4 * 3);
      const dmove = new Float32Array(dustCount * 4 * 3);
      const duv = new Float32Array(dustCount * 4 * 2);
      const dcol = new Float32Array(dustCount * 4 * 3);
      const didx = new Uint32Array(dustCount * 6);
      const corners = [
        [-1, -1, 0, 0],
        [1, -1, 1, 0],
        [1, 1, 1, 1],
        [-1, 1, 0, 1],
      ];
      for (let i = 0; i < dustCount; i++) {
        const u = rng();
        const [lo, hi] = u < 0.22 ? layers[0] : (u < 0.55 ? layers[1] : layers[2]);
        const rr = lo + rng() * (hi - lo);
        const zz = rr * D;
        const sx = -40.0 + rng() * (W + 80.0);
        const sy = -40.0 + rng() * (H + 80.0);
        const big = rng() < 0.10;
        const dpx = big
          ? (5.0 + rng() * 7.0)
          : Math.min(3.6, Math.max(1.4, Math.exp(Math.log(2.3) + 0.28 * randNormal(rng))));
        const peak = (big ? (0.025 + rng() * 0.035) : (0.09 + rng() * 0.13)) * dustGain;
        const half = 1.28 * dpx * zz / F;
        const [cx, cy, cz] = ray(sx, sy, rr);
        const vyPx = 0.15 + rng() * 0.30;
        const vxPx = -0.12 + rng() * 0.24;
        const mvx = vxPx * zz / F * 25.0;
        const mvy = -vyPx * zz / F * 25.0; // downward in screen = -Y in Three.js
        const baseV = i * 4;
        for (let k = 0; k < 4; k++) {
          const [qx, qy, uu, vv] = corners[k];
          const vi3 = (baseV + k) * 3;
          const vi2 = (baseV + k) * 2;
          dv[vi3] = cx + qx * half;
          dv[vi3 + 1] = cy + qy * half;
          dv[vi3 + 2] = cz;
          dmove[vi3] = mvx;
          dmove[vi3 + 1] = mvy;
          dmove[vi3 + 2] = 0.0;
          duv[vi2] = uu;
          duv[vi2 + 1] = vv;
          dcol[vi3] = peak * 1.0;
          dcol[vi3 + 1] = peak * 0.95;
          dcol[vi3 + 2] = peak * 0.86;
        }
        const bi = i * 6;
        didx[bi] = baseV;
        didx[bi + 1] = baseV + 1;
        didx[bi + 2] = baseV + 2;
        didx[bi + 3] = baseV;
        didx[bi + 4] = baseV + 2;
        didx[bi + 5] = baseV + 3;
      }
      const dustGeo = new THREE.BufferGeometry();
      dustGeo.setAttribute('position', new THREE.BufferAttribute(dv, 3));
      dustGeo.setAttribute('aMove', new THREE.BufferAttribute(dmove, 3));
      dustGeo.setAttribute('uv', new THREE.BufferAttribute(duv, 2));
      dustGeo.setAttribute('aCol', new THREE.BufferAttribute(dcol, 3));
      dustGeo.setIndex(new THREE.BufferAttribute(didx, 1));
      disposables.push(dustGeo);

      const dustMat = new THREE.ShaderMaterial({
        uniforms: {
          uSettle: sharedUniforms.uSettle,
          uMode: sharedUniforms.uMode,
        },
        vertexShader: DUST_VERT,
        fragmentShader: DUST_FRAG,
        side: THREE.DoubleSide,
        transparent: true,
        blending: THREE.AdditiveBlending,
        depthTest: true,
        depthWrite: false,
      });
      disposables.push(dustMat);
      const dustMesh = new THREE.Mesh(dustGeo, dustMat);
      dustMesh.frustumCulled = false;
      dustMesh.renderOrder = curOrder++;
      scene.add(dustMesh);
    }

    // 5. Linear HalfFloat subframe accumulation + final IEC linear->sRGB blit
    const rtOpts = {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: true,
      stencilBuffer: false,
    };
    const sampleRT = new THREE.WebGLRenderTarget(PW, PH, rtOpts);
    const accumOpts = {
      type: THREE.HalfFloatType,
      format: THREE.RGBAFormat,
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    let accumA = new THREE.WebGLRenderTarget(PW, PH, accumOpts);
    let accumB = new THREE.WebGLRenderTarget(PW, PH, accumOpts);
    disposables.push(sampleRT, accumA, accumB);

    const quadGeo = new THREE.BufferGeometry();
    quadGeo.setAttribute('position', new THREE.BufferAttribute(new Float32Array([
      -1, -1, 0,  1, -1, 0,  1, 1, 0,
      -1, -1, 0,  1,  1, 0, -1, 1, 0,
    ]), 3));
    quadGeo.setAttribute('uv', new THREE.BufferAttribute(new Float32Array([
      0, 0,  1, 0,  1, 1,
      0, 0,  1, 1,  0, 1,
    ]), 2));
    disposables.push(quadGeo);

    const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    const accumMat = new THREE.ShaderMaterial({
      uniforms: { uPrev: { value: null }, uSample: { value: sampleRT.texture } },
      vertexShader: QUAD_VERT,
      fragmentShader: ACCUM_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    const accumScene = new THREE.Scene();
    accumScene.add(new THREE.Mesh(quadGeo, accumMat));
    disposables.push(accumMat);

    const blitMat = new THREE.ShaderMaterial({
      uniforms: { uAccum: { value: null }, uInvCount: { value: 1.0 } },
      vertexShader: QUAD_VERT,
      fragmentShader: BLIT_SRGB_FRAG,
      depthTest: false,
      depthWrite: false,
    });
    const blitScene = new THREE.Scene();
    blitScene.add(new THREE.Mesh(quadGeo, blitMat));
    disposables.push(blitMat);

    function gainAt(frameNum) {
      const idx = Math.min(Math.max(Math.floor(frameNum), 1), gains.length) - 1;
      return gains[idx];
    }

    function renderFrame(frame1, mode, rangeOpts) {
      const isMask = (mode === 'mask' || mode === 1 || mode === true);
      sharedUniforms.uMode.value = isMask ? 1.0 : 0.0;
      const activeRange = (rangeOpts && rangeOpts.clampSubframe === false)
        ? null
        : resolveShotRange(rangeOpts, defaultShotRange);

      // Always clear BOTH accumulation buffers before every frame -> strict render-order independence
      renderer.setClearColor(0x000000, 0.0);
      renderer.setRenderTarget(accumA);
      renderer.clear(true, false, false);
      renderer.setRenderTarget(accumB);
      renderer.clear(true, false, false);

      let prevRT = accumA;
      let nextRT = accumB;
      let sfMin = Infinity;
      let sfMax = -Infinity;
      for (let s = 0; s < subframes; s++) {
        // Blender START motion blur shutter: [frame1, frame1 + mblur], clamped via shared clampSubframe
        const sfRaw = subframes === 1
          ? frame1
          : (frame1 + ((s + 0.5) / subframes) * mblur);
        const sf = activeRange ? clampSub(sfRaw, activeRange[0], activeRange[1]) : sfRaw;
        if (sf < sfMin) sfMin = sf;
        if (sf > sfMax) sfMax = sf;
        const camY = D * travelAt(sf);
        camera.position.set(0.0, 0.0, -camY);
        if (subframes > 1) {
          const jx = halton(s + 1, 2) - 0.5;
          const jy = halton(s + 1, 3) - 0.5;
          camera.setViewOffset(PW, PH, jx, jy, PW, PH);
        } else {
          camera.clearViewOffset();
        }
        camera.updateMatrixWorld(true);

        sharedUniforms.uWgain.value = gainAt(sf);
        sharedUniforms.uSettle.value = Math.min(Math.max(sf / 25.0, 0.0), 1.0);

        renderer.setRenderTarget(sampleRT);
        renderer.setClearColor(0x000000, 1.0);
        renderer.clear(true, true, false);
        renderer.render(scene, camera);

        accumMat.uniforms.uPrev.value = prevRT.texture;
        accumMat.uniforms.uSample.value = sampleRT.texture;
        renderer.setRenderTarget(nextRT);
        renderer.render(accumScene, quadCam);

        const tmp = prevRT;
        prevRT = nextRT;
        nextRT = tmp;
      }
      camera.clearViewOffset();

      blitMat.uniforms.uAccum.value = prevRT.texture;
      blitMat.uniforms.uInvCount.value = 1.0 / subframes;
      renderer.setRenderTarget(null);
      renderer.setClearColor(0x000000, 1.0);
      renderer.clear(true, false, false);
      renderer.render(blitScene, quadCam);

      const clampedFrame = activeRange ? clampSub(frame1, activeRange[0], activeRange[1]) : frame1;
      return {
        frame: frame1,
        mode: isMask ? 'mask' : 'beauty',
        camY: D * travelAt(clampedFrame),
        wgain: gainAt(clampedFrame),
        subframes,
        subframeRange: [sfMin, sfMax],
      };
    }

    function dispose() {
      for (const d of disposables) {
        if (d && typeof d.dispose === 'function') d.dispose();
      }
      if (ownsRenderer && renderer) renderer.dispose();
    }

    return {
      renderFrame,
      dispose,
      renderer,
      scene,
      camera,
      info: {
        width: W,
        height: H,
        F,
        pitchDeg,
        D,
        grid,
        mblur,
        subframes,
        dustCount,
        plateVerts: nx * ny,
        plateQuads: quadCount,
      },
    };
  }

  // Minimal 16-bit grayscale PNG decoder for browser use (for live layer() without Node)
  async function fetchTextJson(url) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(`project3d: fetch failed ${res.status} ${url}`);
    return res.json();
  }

  function loadImage(url) {
    return new Promise((resolve, reject) => {
      const im = new Image();
      im.crossOrigin = 'anonymous';
      im.onload = () => resolve(im);
      im.onerror = () => reject(new Error(`project3d: image load failed ${url}`));
      im.src = url;
    });
  }

  async function tryLoadImage(url) {
    try { return await loadImage(url); } catch { return null; }
  }

  function decode16BitPngBuffer(buf) {
    const u8 = new Uint8Array(buf);
    const dv = new DataView(buf);
    let pos = 8;
    let width = 0, height = 0, bitDepth = 0, colorType = 0;
    const chunks = [];
    while (pos < u8.length) {
      const len = dv.getUint32(pos, false);
      const type = String.fromCharCode(u8[pos + 4], u8[pos + 5], u8[pos + 6], u8[pos + 7]);
      const start = pos + 8;
      if (type === 'IHDR') {
        width = dv.getUint32(start, false);
        height = dv.getUint32(start + 4, false);
        bitDepth = u8[start + 8];
        colorType = u8[start + 9];
      } else if (type === 'IDAT') {
        chunks.push(u8.subarray(start, start + len));
      } else if (type === 'IEND') {
        break;
      }
      pos += 12 + len;
    }
    if (bitDepth !== 16 || colorType !== 0) {
      throw new Error(`project3d: rho_plate_16.png must be 16-bit grayscale (got depth=${bitDepth}, type=${colorType})`);
    }
    const total = chunks.reduce((s, c) => s + c.length, 0);
    const joined = new Uint8Array(total);
    let off = 0;
    for (const c of chunks) { joined.set(c, off); off += c.length; }
    const ds = new DecompressionStream('deflate');
    const writer = ds.writable.getWriter();
    writer.write(joined);
    writer.close();
    return new Response(ds.readable).arrayBuffer().then((rawBuf) => {
      const raw = new Uint8Array(rawBuf);
      const bpp = 2;
      const stride = width * bpp;
      const recon = new Uint8Array(height * stride);
      function paeth(a, b, c) {
        const p = a + b - c;
        const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c);
        return (pa <= pb && pa <= pc) ? a : (pb <= pc ? b : c);
      }
      for (let y = 0; y < height; y++) {
        const f = raw[y * (stride + 1)];
        const srcRow = y * (stride + 1) + 1;
        const dstRow = y * stride;
        for (let x = 0; x < stride; x++) {
          const v = raw[srcRow + x];
          const a = x >= bpp ? recon[dstRow + x - bpp] : 0;
          const b = y > 0 ? recon[dstRow - stride + x] : 0;
          const c = (x >= bpp && y > 0) ? recon[dstRow - stride + x - bpp] : 0;
          let out = v;
          if (f === 1) out = (v + a) & 0xff;
          else if (f === 2) out = (v + b) & 0xff;
          else if (f === 3) out = (v + ((a + b) >> 1)) & 0xff;
          else if (f === 4) out = (v + paeth(a, b, c)) & 0xff;
          recon[dstRow + x] = out;
        }
      }
      const rdv = new DataView(recon.buffer, recon.byteOffset, recon.byteLength);
      const u16 = new Uint16Array(width * height);
      for (let i = 0; i < width * height; i++) u16[i] = rdv.getUint16(i * 2, false);
      return { width, height, u16 };
    });
  }

  function layer(container, opts) {
    const o = Object.assign({ width: 1920, height: 1080, fps: 24, mode: 'beauty' }, opts);
    const rs = (root.T3 && root.T3.RS) || 1;
    const canvas = document.createElement('canvas');
    canvas.width = rs === 1 ? o.width : Math.max(1, Math.round(o.width * rs));
    canvas.height = rs === 1 ? o.height : Math.max(1, Math.round(o.height * rs));
    canvas.style.cssText = 'position:absolute;left:0;top:0;width:100%;height:100%;display:block;';
    if (container) container.appendChild(canvas);

    let ctrl = null;
    const base = String(o.engUrl || '').replace(/\/+$/, '');
    const release = (root.T3 && typeof root.T3.hold === 'function') ? root.T3.hold('project3d') : null;

    const ready = (async () => {
      try {
        const [design, meta, rhoRes, plate, win, shelfL, shelfR, subA, subB] = await Promise.all([
          o.design ? Promise.resolve(o.design) : fetchTextJson(`${base}/design.json`),
          o.rhoMeta ? Promise.resolve(o.rhoMeta) : fetchTextJson(`${base}/rho_plate_meta.json`),
          o.rho16 ? Promise.resolve(null) : fetch(`${base}/rho_plate_16.png`).then((r) => {
            if (!r.ok) throw new Error(`project3d: rho_plate_16.png ${r.status}`);
            return r.arrayBuffer();
          }),
          loadImage(`${base}/tex_plate.png`),
          tryLoadImage(`${base}/tex_win.png`),
          tryLoadImage(`${base}/tex_shelfL.png`),
          tryLoadImage(`${base}/tex_shelfR.png`),
          tryLoadImage(`${base}/tex_subject.png`),
          tryLoadImage(`${base}/tex_girl.png`),
        ]);
        const dec = rhoRes ? await decode16BitPngBuffer(rhoRes) : {
          width: meta.width, height: meta.height, u16: o.rho16,
        };
        ctrl = create(Object.assign({}, o, {
          canvas,
          design,
          rho16: dec.u16,
          rhoWidth: dec.width,
          rhoHeight: dec.height,
          rhoMin: meta.min,
          rhoMax: meta.max,
          textures: {
            plate,
            win,
            shelfL,
            shelfR,
            subject: subA || subB,
          },
        }));
      } finally {
        if (typeof release === 'function') release();
      }
      return ctrl;
    })();

    return {
      canvas,
      ready,
      draw(t, modeOverride, rangeOpts) {
        if (!ctrl) return null;
        const frame1 = 1.0 + t * o.fps;
        return ctrl.renderFrame(frame1, modeOverride != null ? modeOverride : o.mode, rangeOpts);
      },
      drawFrame(frame1, modeOverride, rangeOpts) {
        if (!ctrl) return null;
        return ctrl.renderFrame(frame1, modeOverride != null ? modeOverride : o.mode, rangeOpts);
      },
      dispose() {
        if (ctrl) ctrl.dispose();
        if (canvas.parentNode) canvas.parentNode.removeChild(canvas);
      },
    };
  }

  const T3 = (root.T3 = root.T3 || {});
  T3.three = T3.three || {};
  T3.three.project3d = {
    create,
    layer,
    quarticTravel,
    DEFAULT_GAINS: DEFAULT_GAINS.slice(),
  };
})(typeof window !== 'undefined' ? window : globalThis);
