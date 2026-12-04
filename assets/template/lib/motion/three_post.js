/* lib/motion/three_post.js — Three.js light-strip PMREM sweep, physical/tilt-shift DOF, screen-space hemisphere AO, 3D colour wavefront, and 3-weight live line-art pipeline (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: fx.env-sweep, fx.dof3d, fx.ao3d, fx.color-wave3d, fx.lineart, fx.stage-bloom, fx.soft-knee
 *   Index: references/motion-library.md; classic script using `window.THREE` (`assets/template/lib/three/three.min.js`, zero `examples/jsm` imports).
 *   Loads cleanly without Three.js present; throws `T3MotionError` naming `lib/three/three.min.js` only when a 3D factory is invoked.
 *
 * API (defaults shown):
 *   T3.fx.envSweep.at(f, { at = 0, dur = 24, beats = null, sweepSec = 0.75, fps, azimuth = 0, arc = 2.7,
 *                          intensity = 6.5, tilt = 0.12, ease = 'power2.inOut' } = {})
 *       Pure sweep state -> `{ active, sweepX, angle, intensity, tilt }`.
 *   T3.fx.envSweep.create(renderer, scene, { left = 3.2, right = 3.2, top = 1.1, front = 0.18, back = 1.4,
 *                                            key = 0, radius = 170 } = {})
 *       fx.env-sweep (`styles/glass-product/demo/studio.js` `makeStudio` / `updateEnv`): black studio scene with emissive
 *       strip planes. `inst.update(f, sweepOpts)` moves the sweep strip along an arc, bakes `PMREMGenerator.fromScene`,
 *       assigns `scene.environment`, and disposes the previous PMREM render target every frame.
 *   T3.fx.dof3d.create(renderer, scene, camera, { width = 1920, height = 1080, ssaa = 1, samples = 96,
 *                                                 focus = 10, aperture = 4, maxCoc = 18, bandMix = 0,
 *                                                 bandY = 0.5, bandW = 0.08, bandAmp = 24, bandTilt = 0,
 *                                                 transparentDepth = 'prepass' } = {})
 *       fx.dof3d (`core/three/post.js` + `styles/tilt-shift/demo/post.js`): writes signed CoC into alpha, runs a
 *       per-pixel randomly rotated Golden-angle spiral gather (`samples`), and clamps farther samples' CoC
 *       (`if (s.a > c0.a) sa = min(sa, max(a0, 0.0))`) so background blur never bleeds onto sharp foreground objects.
 *       Handles transparent objects (`transparent: true` does not write depth by default) via a colour-masked depth
 *       prepass (`transparentDepth = 'prepass'`) after colour rendering so foreground glass/holo meshes receive true CoC.
 *   T3.fx.ao3d.create(renderer, scene, camera, { width = 1920, height = 1080, scale = 0.5, radius = 1.6,
 *                                                thickness = 1.8, bias = 0.04, intensity = 0.85, samples = 16,
 *                                                depthPhi = 12, normalPhi = 4 } = {})
 *       fx.ao3d: self-contained classic-script screen-space hemisphere contact AO (no external `GTAOPass`): renders
 *       view-space normal + linear depth, samples a per-pixel rotated 3D hemisphere with depth-difference & thickness
 *       falloff, denoises via two-pass separable depth+normal bilateral blur, and composites or exposes `aoTexture`.
 *   T3.fx.colorWave3d.{ at, material, update }
 *       fx.color-wave3d (`styles/memphis-diorama/demo/memphis.js` + `styles/precise-mechanism/demo/film.js`): shares the
 *       EXACT parameter schema of 2D `fx.color-wave` (`at, dur, origin, maxRadius, radius, feather, rimWidth, rimColor, rimMix, ease`),
 *       sweeping a 3D spherical (`origin = [x,y,z]`) or ground-ring (`origin = [x,z]`) wavefront across dual-colour materials.
 *   T3.fx.lineart.create(renderer, scene, camera, { width = 1920, height = 1080, ssaa = 2, jitterPasses = 4,
 *                                                   paper = '#f6f5f0', silhouetteInk = '#141414',
 *                                                   occlusionInk = '#1c1c1c', creaseInk = '#424240',
 *                                                   rSilhouette = 2.5, rOcclusion = 1.6, rCrease = 1.05 } = {})
 *       fx.lineart (`styles/hardcore-info/demo/main.js` `edgeMat` + `renderView`): live normal + linear-depth 3-weight
 *       line-art pipeline (silhouette heaviest, layer occlusion medium, normal/depth creases finest) with sub-pixel
 *       jitter accumulation for anti-flicker lines.
 *   T3.fx.stageBloom.lock(bloomPass, { stageW = 1920, stageH = 1080 } = {})
 *   T3.fx.stageBloom.create(UnrealBloomPassCtor, { stageW = 1920, stageH = 1080, strength = 0.42, radius = 0.36, threshold = 0.86 } = {})
 *       Fixes an UnrealBloomPass internal bright/mip pyramid to stage dimensions (default 1920 x 1080) and locks its
 *       setSize to a no-op so EffectComposer.setSize / setPixelRatio under T3.RS > 1 never narrows halo width in stage
 *       units. Preserves `_stageBloomSetStageSize(w, h)` for explicit stage-size updates and writes `userData`.
 *   T3.fx.softKnee.{ scalar, rgb, shader, createPass, glsl }  (defaults: start = 0.88, cap = 1.22)
 *       C1 rational highlight soft knee (`start + span * (ex / (ex + span))` above `start`, asymptotic cap `cap`,
 *       clamped to `start` when `cap <= start`) preserving RGB hue via luminance ratio (`0.299, 0.587, 0.114`).
 *       `shader(opts)` returns a ShaderPass descriptor (`tDiffuse, uStart, uCap, uEnabled`; pass-through at `uEnabled = 0`);
 *       `createPass(ShaderPassCtor, opts)` constructs a configured ShaderPass; `glsl()` returns inline GLSL helpers.
 *
 * Resolution scale (T3.RS): dof3d, ao3d (colour RT only; half-res AO buffers stay at stage scale), and lineart read
 * `opts.rs ?? T3.RS ?? 1` so physical RTs and stage-unit radii (maxCoc, rSilhouette/rOcclusion/rCrease) stay invariant.
 * Units: f/at/dur in frames, width/height/maxCoc/rSilhouette in stage px, focus/radius/thickness in world units.
 * Load order: engine.js, ez.js, moves.js, cuts.js (optional shared colorWaveAt), then this module; load `lib/three/three.min.js` before calling 3D factories.
 * Cost per frame at 1920 x 1080 (GPU): envSweep ~0.9 ms; dof3d ~2.8 ms; ao3d ~2.1 ms; colorWave3d ~0.2 ms; lineart ~3.6 ms (4x jitter).
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_three_post.mjs, assets/examples/tools/test_r6_b4_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/three_post.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ;
  if (!T3 || !EZ) {
    throw err('engine.js and ez.js are required; load them before three_post.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('three_post')) {
    throw err('module "three_post" is already registered; load lib/motion/three_post.js only once');
  }
  const prevFx = T3.fx || {};
  for (const k of ['envSweep', 'dof3d', 'ao3d', 'colorWave3d', 'lineart', 'stageBloom', 'softKnee']) {
    if (k in prevFx) throw err(`T3.fx.${k} already exists; remove conflicting definition before loading three_post.js`);
  }

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const lerp = (a, b, t) => a + (b - a) * t;

  function resolveRs(rsOpt) {
    const v = rsOpt != null ? +rsOpt : ((window.T3 && window.T3.RS) || 1);
    return Number.isFinite(v) && v > 0 ? v : 1;
  }

  function resolveStageDim(val, fallback, api, name) {
    const v = val == null ? fallback : +val;
    if (!Number.isFinite(v) || v < 2) throw err(`${api}: ${name} must be a finite number >= 2`);
    return Math.round(v);
  }

  function resolveFps(fpsOpt) {
    const v = fpsOpt != null ? +fpsOpt : (typeof T3.FPS === 'number' && T3.FPS > 0 ? T3.FPS : 24);
    if (!Number.isFinite(v) || v <= 0) throw err('fps must be a positive number');
    return v;
  }

  function easeOf(name, fallback, api) {
    if (typeof name === 'function') return name;
    try { return EZ.get(name == null ? fallback : name); }
    catch (e) { throw err(`${api}: unknown ease (${e.message})`); }
  }

  function requireTHREE(api) {
    const THREE = window.THREE || (window.THREE3 && window.THREE3.THREE);
    if (!THREE || !THREE.WebGLRenderer) {
      throw err(`${api}: Three.js (window.THREE) is not loaded; add <script src="lib/three/three.min.js"></script> before segment scripts`);
    }
    return THREE;
  }

  function rtFloatType(THREE, renderer) {
    return (renderer && renderer.capabilities && renderer.capabilities.isWebGL2 && THREE.HalfFloatType)
      ? THREE.HalfFloatType
      : THREE.UnsignedByteType;
  }

  // Fullscreen quad helper without `examples/jsm/postprocessing/Pass.js`
  function makeQuadRig(THREE, material) {
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    const geo = new THREE.PlaneGeometry(2, 2);
    const mesh = new THREE.Mesh(geo, material);
    mesh.frustumCulled = false;
    const sc = new THREE.Scene();
    sc.add(mesh);
    return {
      cam,
      geo,
      mesh,
      scene: sc,
      render(renderer, matOverride, target) {
        if (matOverride) mesh.material = matOverride;
        renderer.setRenderTarget(target === undefined ? null : target);
        renderer.render(sc, cam);
      },
      dispose() {
        geo.dispose();
      },
    };
  }

  // ============================================================================
  // 1. fx.env-sweep (`styles/glass-product/demo/studio.js`)
  // ============================================================================
  function envSweepAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('envSweep.at: f must be a finite frame number');
    const fps = resolveFps(opts.fps);
    const az = opts.azimuth == null ? 0 : +opts.azimuth;
    const arc = opts.arc == null ? 2.7 : +opts.arc;
    const peakI = opts.intensity == null ? 6.5 : +opts.intensity;
    const tilt = opts.tilt == null ? 0.12 : +opts.tilt;
    const ease = easeOf(opts.ease, 'power2.inOut', 'envSweep.at');

    if (opts.sweepX != null) {
      const sx = clamp(+opts.sweepX, -1, 1);
      return { active: peakI > 0, sweepX: sx, angle: az + sx * (arc * 0.5), intensity: peakI, tilt, u: (sx + 1) * 0.5 };
    }

    if (Array.isArray(opts.beats) && opts.beats.length > 0) {
      const durF = Math.max(2, Math.round((opts.sweepSec == null ? 0.75 : +opts.sweepSec) * fps));
      for (let i = opts.beats.length - 1; i >= 0; i--) {
        const bf = +opts.beats[i];
        const halfLead = Math.round(durF * 0.35);
        const startF = bf - halfLead;
        if (f >= startF && f <= startF + durF) {
          const uRaw = (f - startF) / durF;
          const e = ease(clamp(uRaw, 0, 1));
          const dir = (i % 2 === 0) ? 1 : -1;
          const sx = dir * lerp(-1, 1, e);
          const bell = Math.sin(clamp(uRaw, 0, 1) * Math.PI);
          return { active: true, sweepX: sx, angle: az + sx * (arc * 0.5), intensity: peakI * bell, tilt: tilt * dir, u: e };
        }
      }
      return { active: false, sweepX: -1, angle: az - arc * 0.5, intensity: 0, tilt, u: 0 };
    }

    const at = opts.at == null ? 0 : +opts.at;
    const dur = Math.max(1, opts.dur == null ? 24 : +opts.dur);
    const uRaw = (f - at) / dur;
    if (uRaw <= 0 || uRaw >= 1) {
      const sx = uRaw <= 0 ? -1 : 1;
      return { active: false, sweepX: sx, angle: az + sx * (arc * 0.5), intensity: 0, tilt, u: clamp(uRaw, 0, 1) };
    }
    const e = ease(uRaw);
    const sx = lerp(-1, 1, e);
    const bell = Math.sin(uRaw * Math.PI);
    return { active: true, sweepX: sx, angle: az + sx * (arc * 0.5), intensity: peakI * (0.35 + 0.65 * bell), tilt, u: e };
  }

  function createEnvSweep(renderer, scene, opts = {}) {
    const THREE = requireTHREE('envSweep.create');
    if (!renderer || !scene) throw err('envSweep.create: renderer and scene are required');

    const envScene = new THREE.Scene();
    envScene.background = new THREE.Color('#000000');
    const geos = [], mats = [];

    const mkStrip = (w, h, intensity, hex) => {
      const g = new THREE.PlaneGeometry(w, h);
      const baseCol = new THREE.Color(hex || '#ffffff');
      const m = new THREE.MeshBasicMaterial({
        color: baseCol.clone().multiplyScalar(intensity),
        side: THREE.DoubleSide,
        toneMapped: false,
      });
      const mesh = new THREE.Mesh(g, m);
      envScene.add(mesh);
      geos.push(g); mats.push(m);
      return { mesh, baseColor: baseCol, baseI: intensity };
    };

    const faceOrigin = (s, pos) => { s.mesh.position.set(pos[0], pos[1], pos[2]); s.mesh.lookAt(0, 0, 0); };
    const R = opts.radius == null ? 170 : +opts.radius;
    const strips = {
      left: mkStrip(22, 170, opts.left == null ? 3.2 : +opts.left, '#f4f8ff'),
      right: mkStrip(22, 170, opts.right == null ? 3.2 : +opts.right, '#fffaf2'),
      top: mkStrip(160, 70, opts.top == null ? 1.1 : +opts.top, '#ffffff'),
      front: mkStrip(160, 50, opts.front == null ? 0.18 : +opts.front, '#ffffff'),
      back: mkStrip(260, 14, opts.back == null ? 1.4 : +opts.back, '#e8f0ff'),
      key: mkStrip(150, 60, opts.key == null ? 0.0 : +opts.key, '#ffffff'),
      aura: mkStrip(140, 140, 0, opts.auraColor || '#62dcff'),
      sweep: mkStrip(opts.sweepWidth || 28, opts.sweepHeight || 240, 0, opts.sweepColor || '#ffffff'),
    };
    faceOrigin(strips.left, [-150, 40, -60]);
    faceOrigin(strips.right, [150, 40, -70]);
    faceOrigin(strips.top, [0, 170, 10]);
    faceOrigin(strips.front, [0, 10, 170]);
    faceOrigin(strips.back, [0, 20, -190]);
    faceOrigin(strips.key, [0, 150, 120]);
    faceOrigin(strips.aura, [0, -60, 120]);

    const pmrem = new THREE.PMREMGenerator(renderer);
    if (typeof pmrem.compileEquirectangularShader === 'function') pmrem.compileEquirectangularShader();

    let envRT = null;
    let bakeCount = 0;
    let disposedCount = 0;

    function update(f, sweepOpts = {}) {
      const st = envSweepAt(f, sweepOpts);
      for (const k of ['left', 'right', 'top', 'front', 'back', 'key']) {
        const mul = sweepOpts[k] == null ? 1 : +sweepOpts[k];
        strips[k].mesh.material.color.copy(strips[k].baseColor).multiplyScalar(strips[k].baseI * mul);
        strips[k].mesh.visible = (strips[k].baseI * mul) > 0.001;
      }

      strips.sweep.mesh.visible = st.intensity > 0.001;
      if (st.intensity > 0.001) {
        const y = 30 + (sweepOpts.y || 0);
        strips.sweep.mesh.position.set(Math.sin(st.angle) * R, y, Math.cos(st.angle) * R);
        strips.sweep.mesh.lookAt(0, 0, 0);
        strips.sweep.mesh.rotateZ(st.tilt);
        const sCol = sweepOpts.sweepColor ? new THREE.Color(sweepOpts.sweepColor) : strips.sweep.baseColor;
        strips.sweep.mesh.material.color.copy(sCol).multiplyScalar(st.intensity);
      }

      const auraI = sweepOpts.auraIntensity == null ? 0 : +sweepOpts.auraIntensity;
      strips.aura.mesh.visible = auraI > 0.001;
      if (auraI > 0.001) {
        const aCol = sweepOpts.auraColor ? new THREE.Color(sweepOpts.auraColor) : strips.aura.baseColor;
        strips.aura.mesh.material.color.copy(aCol).multiplyScalar(auraI);
      }

      const prevTarget = renderer.getRenderTarget();
      const rt = pmrem.fromScene(envScene, 0, 1, 1000);
      renderer.setRenderTarget(prevTarget);
      scene.environment = rt.texture;
      bakeCount++;
      if (envRT) {
        envRT.dispose();
        disposedCount++;
      }
      envRT = rt;
      return Object.assign({ texture: rt.texture, bakeCount, disposedCount }, st);
    }

    function dispose() {
      if (envRT) { envRT.dispose(); envRT = null; disposedCount++; }
      if (scene.environment) scene.environment = null;
      pmrem.dispose();
      for (const g of geos) g.dispose();
      for (const m of mats) m.dispose();
    }

    return {
      envScene,
      strips,
      update,
      dispose,
      get stats() { return { bakeCount, disposedCount }; },
    };
  }

  // ============================================================================
  // 2. fx.dof3d (`core/three/post.js` + `styles/tilt-shift/demo/post.js`)
  // ============================================================================
  const DOF_VS = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';
  const DOF_COC_FS = [
    'varying vec2 vUv;',
    'uniform sampler2D tColor, tDepth, tAO;',
    'uniform vec2 srcRes;',
    'uniform float focus, aper, maxCoc, near, far, isOrtho, aoAmt, hasAO, uRs;',
    'uniform float bandY, bandW, bandAmp, bandMix, bandTilt, bandPow;',
    'float viewZFromDepth(float d){',
    '  if (isOrtho > 0.5) return mix(near, far, d);',
    '  float ndc = d * 2.0 - 1.0;',
    '  return (2.0 * near * far) / max(1e-5, (far + near - ndc * (far - near)));',
    '}',
    'float cocAt(vec2 q){',
    '  float d = texture2D(tDepth, q).x;',
    '  float z = viewZFromDepth(d);',
    '  return (aper * uRs) * (1.0 / max(1e-4, focus) - 1.0 / max(1e-4, z));',
    '}',
    'void main(){',
    '  vec2 h = 0.5 / srcRes;',
    '  float cp = 0.25 * (cocAt(vUv + vec2(-h.x, -h.y)) + cocAt(vUv + vec2(h.x, -h.y)) +',
    '                     cocAt(vUv + vec2(-h.x, h.y)) + cocAt(vUv + vec2(h.x, h.y)));',
    '  float y = vUv.y + bandTilt * (vUv.x - 0.5);',
    '  float dy = y - bandY;',
    '  float sgn = dy < 0.0 ? -1.0 : 1.0;',
    '  float cb = sgn * (bandAmp * uRs) * pow(max(0.0, abs(dy) - bandW) / 0.5, bandPow);',
    '  float effMaxCoc = maxCoc * uRs;',
    '  float c = clamp(mix(cp, cb, bandMix), -effMaxCoc, effMaxCoc);',
    '  vec3 col = texture2D(tColor, vUv).rgb;',
    '  if (hasAO > 0.5 && aoAmt > 0.0) {',
    '    col *= mix(1.0, pow(clamp(texture2D(tAO, vUv).r, 0.0, 1.0), 1.5), aoAmt);',
    '  }',
    '  float packed = 0.5 + 0.5 * (c / max(0.5, effMaxCoc));',
    '  gl_FragColor = vec4(col, clamp(packed, 0.0, 1.0));',
    '}',
  ].join('\n');

  const DOF_GATHER_FS = [
    'varying vec2 vUv;',
    'uniform sampler2D tIn;',
    'uniform vec2 res;',
    'uniform float maxCoc, uRs;',
    'uniform int uSamples;',
    'float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }',
    'float unpackCoc(float a){ return (a * 2.0 - 1.0) * (maxCoc * uRs); }',
    'void main(){',
    '  vec4 s0 = texture2D(tIn, vUv);',
    '  float effMaxCoc = maxCoc * uRs;',
    '  if (effMaxCoc < 0.5) { gl_FragColor = vec4(s0.rgb, 1.0); return; }',
    '  float c0 = unpackCoc(s0.a);',
    '  float a0 = abs(c0);',
    '  vec3 acc = s0.rgb / (a0 * a0 + 1.0);',
    '  float wsum = 1.0 / (a0 * a0 + 1.0);',
    '  float rot = h12(gl_FragCoord.xy) * 6.2831853;',
    '  float fN = float(uSamples);',
    '  for (int i = 0; i < 128; i++) {',
    '    if (i >= uSamples) break;',
    '    float r = effMaxCoc * sqrt((float(i) + 0.5) / fN);',
    '    float th = float(i) * 2.3999632 + rot;',
    '    vec2 off = vec2(cos(th), sin(th)) * r / res;',
    '    vec4 smp = texture2D(tIn, clamp(vUv + off, 0.0, 1.0));',
    '    float sc = unpackCoc(smp.a);',
    '    float sa = abs(sc);',
    '    // Farther background samples must NOT blur over nearer sharp foreground objects',
    '    if (sc > c0) sa = min(sa, max(a0, 0.0));',
    '    float w = smoothstep(r - 1.5, r + 0.5, sa) / (sa * sa + 1.0);',
    '    acc += smp.rgb * w;',
    '    wsum += w;',
    '  }',
    '  gl_FragColor = vec4(acc / max(1e-5, wsum), 1.0);',
    '  #include <tonemapping_fragment>',
    '  #include <colorspace_fragment>',
    '}',
  ].join('\n');

  function createDof3d(renderer, scene, camera, opts = {}) {
    const THREE = requireTHREE('dof3d.create');
    if (!renderer || !scene || !camera) throw err('dof3d.create: renderer, scene, and camera are required');

    const rs = resolveRs(opts.rs);
    const stageW = Math.max(2, Math.round(opts.width == null ? 1920 : +opts.width));
    const stageH = Math.max(2, Math.round(opts.height == null ? 1080 : +opts.height));
    const w = Math.max(2, Math.round(stageW * rs));
    const h = Math.max(2, Math.round(stageH * rs));
    const ssaa = Math.max(1, opts.ssaa == null ? 1 : +opts.ssaa);
    const W = Math.round(w * ssaa), H = Math.round(h * ssaa);
    const fType = rtFloatType(THREE, renderer);

    const depthTex = new THREE.DepthTexture(W, H);
    if (renderer.capabilities && renderer.capabilities.isWebGL2 && THREE.FloatType) {
      depthTex.type = THREE.FloatType;
    }
    const rtScene = new THREE.WebGLRenderTarget(W, H, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: fType,
      depthTexture: depthTex,
    });
    const rtCoc = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      type: fType,
      depthBuffer: false,
    });

    const depthOnlyMat = new THREE.MeshBasicMaterial({
      colorWrite: false,
      depthWrite: true,
      depthTest: true,
      side: THREE.FrontSide,
    });

    const cocMat = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: rtScene.texture },
        tDepth: { value: depthTex },
        tAO: { value: null },
        srcRes: { value: new THREE.Vector2(W, H) },
        focus: { value: opts.focus == null ? 10 : +opts.focus },
        aper: { value: opts.aperture == null ? 4 : +opts.aperture },
        maxCoc: { value: opts.maxCoc == null ? 18 : +opts.maxCoc },
        near: { value: camera.near || 0.1 },
        far: { value: camera.far || 1000 },
        isOrtho: { value: camera.isOrthographicCamera ? 1 : 0 },
        aoAmt: { value: opts.aoAmt == null ? 0 : +opts.aoAmt },
        hasAO: { value: 0 },
        uRs: { value: rs },
        bandY: { value: opts.bandY == null ? 0.5 : +opts.bandY },
        bandW: { value: opts.bandW == null ? 0.08 : +opts.bandW },
        bandAmp: { value: opts.bandAmp == null ? 24 : +opts.bandAmp },
        bandMix: { value: opts.bandMix == null ? 0 : +opts.bandMix },
        bandTilt: { value: opts.bandTilt == null ? 0 : +opts.bandTilt },
        bandPow: { value: opts.bandPow == null ? 1.3 : +opts.bandPow },
      },
      vertexShader: DOF_VS,
      fragmentShader: DOF_COC_FS,
      depthTest: false,
      depthWrite: false,
    });

    const gatherMat = new THREE.ShaderMaterial({
      uniforms: {
        tIn: { value: rtCoc.texture },
        res: { value: new THREE.Vector2(w, h) },
        maxCoc: { value: opts.maxCoc == null ? 18 : +opts.maxCoc },
        uRs: { value: rs },
        uSamples: { value: clamp(Math.round(opts.samples == null ? 96 : +opts.samples), 8, 128) },
      },
      vertexShader: DOF_VS,
      fragmentShader: DOF_GATHER_FS,
      depthTest: false,
      depthWrite: false,
      toneMapped: true,
    });

    const quad = makeQuadRig(THREE, cocMat);
    const defaultTransMode = opts.transparentDepth == null ? 'prepass' : opts.transparentDepth;

    // Stamp depth of foreground transparent meshes AFTER colour pass so DepthTexture holds their real view-Z
    function stampTransparentDepth() {
      const candidates = [];
      scene.traverseVisible((obj) => {
        if (!obj.isMesh || !obj.material) return;
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        const isTrans = mats.some((m) => m && (m.transparent || (m.transmission && m.transmission > 0)) && !m.depthWrite);
        if ((isTrans && obj.userData.dofDepth !== false) || obj.userData.dofDepth === true) {
          candidates.push(obj);
        }
      });
      if (!candidates.length) return 0;

      const savedVis = new Map();
      const savedMat = new Map();
      const keepAncestors = new Set();
      for (const c of candidates) {
        let p = c;
        while (p) { keepAncestors.add(p); p = p.parent; }
      }
      scene.traverse((obj) => {
        if (obj === scene) return;
        if (obj.isMesh && !candidates.includes(obj)) {
          savedVis.set(obj, obj.visible);
          obj.visible = false;
        } else if (candidates.includes(obj)) {
          savedMat.set(obj, obj.material);
          obj.material = depthOnlyMat;
        }
      });

      const prevAutoClear = renderer.autoClear;
      const prevBg = scene.background;
      scene.background = null;
      renderer.autoClear = false;
      renderer.setRenderTarget(rtScene);
      renderer.render(scene, camera);
      renderer.autoClear = prevAutoClear;
      scene.background = prevBg;

      for (const [obj, m] of savedMat) obj.material = m;
      for (const [obj, v] of savedVis) obj.visible = v;
      return candidates.length;
    }

    function render(over = {}, outTarget = null) {
      const focus = over.focus != null ? +over.focus : cocMat.uniforms.focus.value;
      const aper = over.aperture != null ? +over.aperture : cocMat.uniforms.aper.value;
      const maxCoc = over.maxCoc != null ? +over.maxCoc : cocMat.uniforms.maxCoc.value;
      const transMode = over.transparentDepth != null ? over.transparentDepth : defaultTransMode;

      renderer.setRenderTarget(rtScene);
      renderer.clear();
      renderer.render(scene, camera);

      let stampedTransparent = 0;
      if (transMode === 'prepass') {
        stampedTransparent = stampTransparentDepth();
      }

      const u = cocMat.uniforms;
      u.focus.value = focus;
      u.aper.value = aper;
      u.maxCoc.value = maxCoc;
      u.near.value = camera.near || 0.1;
      u.far.value = camera.far || 1000;
      u.isOrtho.value = camera.isOrthographicCamera ? 1 : 0;
      if (over.bandMix != null) u.bandMix.value = +over.bandMix;
      if (over.bandY != null) u.bandY.value = +over.bandY;
      if (over.bandW != null) u.bandW.value = +over.bandW;
      if (over.bandAmp != null) u.bandAmp.value = +over.bandAmp;
      if (over.bandTilt != null) u.bandTilt.value = +over.bandTilt;
      if (over.aoTexture !== undefined) {
        u.tAO.value = over.aoTexture;
        u.hasAO.value = over.aoTexture ? 1 : 0;
      }
      if (over.aoAmt != null) u.aoAmt.value = +over.aoAmt;

      quad.render(renderer, cocMat, rtCoc);

      gatherMat.uniforms.maxCoc.value = maxCoc;
      if (over.samples != null) gatherMat.uniforms.uSamples.value = clamp(Math.round(+over.samples), 8, 128);
      quad.render(renderer, gatherMat, outTarget);

      return { stampedTransparent, focus, aperture: aper, maxCoc };
    }

    function dispose() {
      rtScene.dispose();
      depthTex.dispose();
      rtCoc.dispose();
      depthOnlyMat.dispose();
      cocMat.dispose();
      gatherMat.dispose();
      quad.dispose();
    }

    return { render, dispose, rtScene, rtCoc, cocMat, gatherMat };
  }

  // ============================================================================
  // 3. fx.ao3d (Custom classic-script screen-space hemisphere AO + bilateral blur)
  // ============================================================================
  const AO_ND_VS = [
    'varying vec3 vVN;',
    'varying float vVZ;',
    'void main(){',
    '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
    '  vVN = normalize(normalMatrix * normal);',
    '  vVZ = -mv.z;',
    '  gl_Position = projectionMatrix * mv;',
    '}',
  ].join('\n');
  const AO_ND_FS = [
    'uniform float far;',
    'varying vec3 vVN;',
    'varying float vVZ;',
    'void main(){',
    '  vec3 n = normalize(vVN);',
    '  if (!gl_FrontFacing) n = -n;',
    '  gl_FragColor = vec4(n * 0.5 + 0.5, clamp(vVZ / far, 0.0, 1.0));',
    '}',
  ].join('\n');

  const AO_RAW_FS = [
    'varying vec2 vUv;',
    'uniform sampler2D tND;',
    'uniform vec2 res, projScale, invFocal;',
    'uniform float far, radius, thickness, bias;',
    'uniform int uSamples;',
    'float h12(vec2 p){ vec3 p3 = fract(vec3(p.xyx) * 0.1031); p3 += dot(p3, p3.yzx + 33.33); return fract((p3.x + p3.y) * p3.z); }',
    'vec3 viewPos(vec2 uv, float zPos){',
    '  vec2 ndc = uv * 2.0 - 1.0;',
    '  return vec3(ndc.x * invFocal.x * zPos, ndc.y * invFocal.y * zPos, -zPos);',
    '}',
    'void main(){',
    '  vec4 nd0 = texture2D(tND, vUv);',
    '  if (nd0.a <= 0.0002 || nd0.a >= 0.9995) { gl_FragColor = vec4(1.0); return; }',
    '  float z0 = nd0.a * far;',
    '  vec3 n0 = normalize(nd0.xyz * 2.0 - 1.0);',
    '  vec3 p0 = viewPos(vUv, z0);',
    '  vec2 screenR = clamp((radius / max(0.05, z0)) * projScale, vec2(1.5 / res.x, 1.5 / res.y), vec2(0.18));',
    '  float rot = h12(gl_FragCoord.xy) * 6.2831853;',
    '  float occ = 0.0;',
    '  float fN = float(uSamples);',
    '  for (int i = 0; i < 32; i++) {',
    '    if (i >= uSamples) break;',
    '    float frac = (float(i) + 0.5) / fN;',
    '    float r = sqrt(frac);',
    '    float th = float(i) * 2.3999632 + rot;',
    '    vec2 uvS = clamp(vUv + vec2(cos(th), sin(th)) * r * screenR, 0.001, 0.999);',
    '    vec4 ndS = texture2D(tND, uvS);',
    '    if (ndS.a <= 0.0002) continue;',
    '    float zS = ndS.a * far;',
    '    vec3 pS = viewPos(uvS, zS);',
    '    vec3 diff = pS - p0;',
    '    float dist = length(diff);',
    '    if (dist < 1e-4) continue;',
    '    vec3 dir = diff / dist;',
    '    float hemi = max(0.0, dot(n0, dir) - bias);',
    '    float rangeFall = 1.0 - smoothstep(radius * 0.25, radius * 1.25, dist);',
    '    float dz = z0 - zS;',
    '    float thickGate = 1.0 - smoothstep(thickness, thickness * 2.4, abs(dz));',
    '    occ += hemi * rangeFall * thickGate;',
    '  }',
    '  float ao = clamp(1.0 - (occ / fN) * 2.6, 0.0, 1.0);',
    '  gl_FragColor = vec4(vec3(ao), 1.0);',
    '}',
  ].join('\n');

  const AO_BLUR_FS = [
    'varying vec2 vUv;',
    'uniform sampler2D tAO, tND;',
    'uniform vec2 dir;',
    'uniform float depthPhi, normalPhi;',
    'void main(){',
    '  vec4 nd0 = texture2D(tND, vUv);',
    '  float c0 = texture2D(tAO, vUv).r;',
    '  if (nd0.a <= 0.0002) { gl_FragColor = vec4(1.0); return; }',
    '  vec3 n0 = normalize(nd0.xyz * 2.0 - 1.0);',
    '  float sum = c0, wsum = 1.0;',
    '  for (int k = -3; k <= 3; k++) {',
    '    if (k == 0) continue;',
    '    vec2 q = clamp(vUv + dir * float(k) * 1.5, 0.001, 0.999);',
    '    vec4 nd = texture2D(tND, q);',
    '    if (nd.a <= 0.0002) continue;',
    '    vec3 n = normalize(nd.xyz * 2.0 - 1.0);',
    '    float wz = exp(-abs(nd.a - nd0.a) * depthPhi * 40.0);',
    '    float wn = pow(max(0.0, dot(n0, n)), normalPhi);',
    '    float wg = exp(-float(k * k) / 8.0);',
    '    float w = wz * wn * wg;',
    '    sum += texture2D(tAO, q).r * w;',
    '    wsum += w;',
    '  }',
    '  gl_FragColor = vec4(vec3(sum / max(1e-5, wsum)), 1.0);',
    '}',
  ].join('\n');

  const AO_COMP_FS = [
    'varying vec2 vUv;',
    'uniform sampler2D tColor, tAO;',
    'uniform float intensity, debugAO;',
    'void main(){',
    '  vec4 col = texture2D(tColor, vUv);',
    '  float ao = pow(clamp(texture2D(tAO, vUv).r, 0.0, 1.0), 1.35);',
    '  if (debugAO > 0.5) { gl_FragColor = vec4(vec3(ao), 1.0); return; }',
    '  gl_FragColor = vec4(col.rgb * mix(1.0, ao, intensity), col.a);',
    '  #include <tonemapping_fragment>',
    '  #include <colorspace_fragment>',
    '}',
  ].join('\n');

  function createAo3d(renderer, scene, camera, opts = {}) {
    const THREE = requireTHREE('ao3d.create');
    if (!renderer || !scene || !camera) throw err('ao3d.create: renderer, scene, and camera are required');

    const rs = resolveRs(opts.rs);
    const stageW = Math.max(2, Math.round(opts.width == null ? 1920 : +opts.width));
    const stageH = Math.max(2, Math.round(opts.height == null ? 1080 : +opts.height));
    const w = Math.max(2, Math.round(stageW * rs));
    const h = Math.max(2, Math.round(stageH * rs));
    const sc = clamp(opts.scale == null ? 0.5 : +opts.scale, 0.25, 1.0);
    // Half-res AO buffers are soft masks: keep at stage scale so bilateral blur width stays invariant under T3.RS > 1
    const aw = Math.max(2, Math.round(stageW * sc)), ah = Math.max(2, Math.round(stageH * sc));
    const fType = rtFloatType(THREE, renderer);

    const rtColor = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const rtND = new THREE.WebGLRenderTarget(aw, ah, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: fType });
    const rtRaw = new THREE.WebGLRenderTarget(aw, ah, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const rtBlurA = new THREE.WebGLRenderTarget(aw, ah, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });

    const ndOverrideMat = new THREE.ShaderMaterial({
      uniforms: { far: { value: camera.far || 100 } },
      vertexShader: AO_ND_VS,
      fragmentShader: AO_ND_FS,
      side: THREE.DoubleSide,
    });

    const rawMat = new THREE.ShaderMaterial({
      uniforms: {
        tND: { value: rtND.texture },
        res: { value: new THREE.Vector2(aw, ah) },
        projScale: { value: new THREE.Vector2(1, 1) },
        invFocal: { value: new THREE.Vector2(1, 1) },
        far: { value: camera.far || 100 },
        radius: { value: opts.radius == null ? 1.6 : +opts.radius },
        thickness: { value: opts.thickness == null ? 1.8 : +opts.thickness },
        bias: { value: opts.bias == null ? 0.04 : +opts.bias },
        uSamples: { value: clamp(Math.round(opts.samples == null ? 16 : +opts.samples), 4, 32) },
      },
      vertexShader: DOF_VS,
      fragmentShader: AO_RAW_FS,
      depthTest: false,
      depthWrite: false,
    });

    const blurMat = new THREE.ShaderMaterial({
      uniforms: {
        tAO: { value: rtRaw.texture },
        tND: { value: rtND.texture },
        dir: { value: new THREE.Vector2(1 / aw, 0) },
        depthPhi: { value: opts.depthPhi == null ? 12 : +opts.depthPhi },
        normalPhi: { value: opts.normalPhi == null ? 4 : +opts.normalPhi },
      },
      vertexShader: DOF_VS,
      fragmentShader: AO_BLUR_FS,
      depthTest: false,
      depthWrite: false,
    });

    const compMat = new THREE.ShaderMaterial({
      uniforms: {
        tColor: { value: rtColor.texture },
        tAO: { value: rtRaw.texture },
        intensity: { value: opts.intensity == null ? 0.85 : +opts.intensity },
        debugAO: { value: opts.debug ? 1 : 0 },
      },
      vertexShader: DOF_VS,
      fragmentShader: AO_COMP_FS,
      depthTest: false,
      depthWrite: false,
      toneMapped: true,
    });

    const quad = makeQuadRig(THREE, rawMat);

    function computeAO(over = {}) {
      camera.updateProjectionMatrix();
      const far = camera.far || 100;
      const p00 = camera.projectionMatrix.elements[0] || 1;
      const p11 = camera.projectionMatrix.elements[5] || 1;

      ndOverrideMat.uniforms.far.value = far;
      const prevOverride = scene.overrideMaterial;
      const prevClear = renderer.getClearColor(new THREE.Color());
      const prevClearA = renderer.getClearAlpha();

      scene.overrideMaterial = ndOverrideMat;
      renderer.setRenderTarget(rtND);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();
      renderer.render(scene, camera);
      scene.overrideMaterial = prevOverride;
      renderer.setClearColor(prevClear, prevClearA);

      rawMat.uniforms.far.value = far;
      rawMat.uniforms.projScale.value.set(p00 * 0.5, p11 * 0.5);
      rawMat.uniforms.invFocal.value.set(1 / p00, 1 / p11);
      if (over.radius != null) rawMat.uniforms.radius.value = +over.radius;
      if (over.thickness != null) rawMat.uniforms.thickness.value = +over.thickness;
      if (over.bias != null) rawMat.uniforms.bias.value = +over.bias;
      quad.render(renderer, rawMat, rtRaw);

      // Two-pass separable bilateral blur (`rtRaw -> rtBlurA -> rtRaw`)
      blurMat.uniforms.tAO.value = rtRaw.texture;
      blurMat.uniforms.dir.value.set(1 / aw, 0);
      quad.render(renderer, blurMat, rtBlurA);

      blurMat.uniforms.tAO.value = rtBlurA.texture;
      blurMat.uniforms.dir.value.set(0, 1 / ah);
      quad.render(renderer, blurMat, rtRaw);

      return rtRaw.texture;
    }

    function render(over = {}, outTarget = null) {
      computeAO(over);
      renderer.setRenderTarget(rtColor);
      renderer.clear();
      renderer.render(scene, camera);

      if (over.intensity != null) compMat.uniforms.intensity.value = +over.intensity;
      if (over.debug != null) compMat.uniforms.debugAO.value = over.debug ? 1 : 0;
      compMat.uniforms.tAO.value = rtRaw.texture;
      quad.render(renderer, compMat, outTarget);
      return { aoTexture: rtRaw.texture };
    }

    function dispose() {
      rtColor.dispose(); rtND.dispose(); rtRaw.dispose(); rtBlurA.dispose();
      ndOverrideMat.dispose(); rawMat.dispose(); blurMat.dispose(); compMat.dispose();
      quad.dispose();
    }

    return { computeAO, render, dispose, get aoTexture() { return rtRaw.texture; } };
  }

  // ============================================================================
  // 4. fx.color-wave3d (Shares exact parameter schema with Batch 2 `fx.color-wave`)
  // ============================================================================
  function colorWave3dAt(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('colorWave3d.at: f must be a finite frame number');
    const originRaw = Array.isArray(opts.origin) ? opts.origin : [0, 0, 0];
    const is2DPlane = originRaw.length === 2;
    const origin3 = is2DPlane ? [+originRaw[0], 0, +originRaw[1]] : [+originRaw[0], +originRaw[1], +originRaw[2]];
    const feather = Math.max(0.01, opts.feather == null ? 1.2 : +opts.feather);
    const rimWidth = Math.max(0, opts.rimWidth == null ? 3.5 : +opts.rimWidth);
    const rimMix = clamp(opts.rimMix == null ? 0.58 : +opts.rimMix, 0, 1);
    const rimColor = opts.rimColor || '#ffffff';
    const maxR = opts.maxRadius == null ? 40 : +opts.maxRadius;

    if (opts.radius != null) {
      const r = Math.max(0, +opts.radius);
      return { active: r > 0 && r < maxR + rimWidth + feather, done: r >= maxR + rimWidth + feather, progress: clamp(r / Math.max(1e-4, maxR), 0, 1), radius: r, maxRadius: maxR, feather, rimWidth, rimColor, rimMix, origin: origin3, planeXZ: is2DPlane };
    }

    const at = opts.at == null ? 0 : +opts.at;
    const dur = Math.max(1, opts.dur == null ? 36 : +opts.dur);
    const ease = easeOf(opts.ease, 'power2.out', 'colorWave3d.at');
    const uRaw = (f - at) / dur;
    const u = clamp(uRaw, 0, 1);
    const e = ease(u);
    const totalSpan = maxR + rimWidth + feather * 2;
    const r = uRaw <= 0 ? -(rimWidth + feather * 2) : e * totalSpan;
    return {
      active: uRaw > 0 && uRaw < 1,
      done: uRaw >= 1,
      progress: u,
      radius: r,
      maxRadius: maxR,
      feather,
      rimWidth,
      rimColor,
      rimMix,
      origin: origin3,
      planeXZ: is2DPlane,
    };
  }

  function createColorWaveMaterial(opts = {}) {
    const THREE = requireTHREE('colorWave3d.material');
    const colA = new THREE.Color(opts.fromColor || opts.colA || '#bfc5d0');
    const colB = new THREE.Color(opts.toColor || opts.colB || '#ff5e8a');
    const rimC = new THREE.Color(opts.rimColor || '#fff8dc');
    const roughness = opts.roughness == null ? 0.42 : +opts.roughness;
    const metalness = opts.metalness == null ? 0.08 : +opts.metalness;

    const uniforms = {
      uColA: { value: colA },
      uColB: { value: colB },
      uRimCol: { value: rimC },
      uOrigin: { value: new THREE.Vector3(0, 0, 0) },
      uRadius: { value: -999 },
      uFeather: { value: opts.feather == null ? 1.2 : +opts.feather },
      uRimWidth: { value: opts.rimWidth == null ? 3.5 : +opts.rimWidth },
      uRimMix: { value: opts.rimMix == null ? 0.65 : +opts.rimMix },
      uPlaneXZ: { value: opts.planeXZ ? 1 : 0 },
    };

    const mat = new THREE.MeshStandardMaterial({
      color: 0xffffff,
      roughness,
      metalness,
    });
    mat.userData.colorWaveUniforms = uniforms;

    mat.onBeforeCompile = (shader) => {
      Object.assign(shader.uniforms, uniforms);
      shader.vertexShader = 'varying vec3 vCwWorldPos;\n' + shader.vertexShader.replace(
        '#include <worldpos_vertex>',
        '#include <worldpos_vertex>\n  vCwWorldPos = (modelMatrix * vec4(transformed, 1.0)).xyz;'
      );
      shader.fragmentShader = [
        'uniform vec3 uColA, uColB, uRimCol, uOrigin;',
        'uniform float uRadius, uFeather, uRimWidth, uRimMix, uPlaneXZ;',
        'varying vec3 vCwWorldPos;',
      ].join('\n') + '\n' + shader.fragmentShader.replace(
        '#include <color_fragment>',
        [
          '#include <color_fragment>',
          'float cwDist = uPlaneXZ > 0.5 ? distance(vCwWorldPos.xz, uOrigin.xz) : distance(vCwWorldPos, uOrigin);',
          'float cwInside = 1.0 - smoothstep(uRadius - uFeather, uRadius + uFeather, cwDist);',
          'vec3 cwBase = mix(uColA, uColB, cwInside);',
          'float cwRim = uRimWidth > 0.001 ? exp(-pow((cwDist - uRadius) / max(0.01, uRimWidth * 0.45), 2.0)) * uRimMix : 0.0;',
          'diffuseColor.rgb *= mix(cwBase, uRimCol, clamp(cwRim, 0.0, 1.0));',
        ].join('\n')
      );
    };
    mat.customProgramCacheKey = () => 't3_color_wave3d_v1';
    return mat;
  }

  function updateColorWave3d(target, f, waveOpts = {}) {
    const THREE = requireTHREE('colorWave3d.update');
    const st = colorWave3dAt(f, waveOpts);
    const applyToMat = (m) => {
      if (!m || !m.userData || !m.userData.colorWaveUniforms) return;
      const u = m.userData.colorWaveUniforms;
      u.uOrigin.value.set(st.origin[0], st.origin[1], st.origin[2]);
      u.uRadius.value = st.radius;
      u.uFeather.value = st.feather;
      u.uRimWidth.value = st.rimWidth;
      u.uRimMix.value = st.rimMix;
      u.uPlaneXZ.value = st.planeXZ ? 1 : 0;
      if (waveOpts.rimColor) u.uRimCol.value.set(waveOpts.rimColor);
    };

    if (Array.isArray(target)) {
      for (const item of target) {
        if (item && item.isMaterial) applyToMat(item);
        else if (item && item.material) applyToMat(item.material);
      }
    } else if (target && typeof target.traverse === 'function') {
      target.traverse((o) => {
        if (!o.material) return;
        if (Array.isArray(o.material)) o.material.forEach(applyToMat);
        else applyToMat(o.material);
      });
    } else if (target && target.isMaterial) {
      applyToMat(target);
    }
    return st;
  }

  // ============================================================================
  // 5. fx.lineart (`styles/hardcore-info/demo/main.js` 3-weight live line-art)
  // ============================================================================
  const LA_EDGE_FS = [
    'varying vec2 vUv;',
    'uniform sampler2D tC, tN;',
    'uniform vec2 px;',
    'uniform float rS, rO, rC, thD, thO, thN, far;',
    'uniform vec3 paperCol, inkS, inkO, inkC;',
    'float invZ(vec4 s){ return s.a > 0.0002 ? 1.0 / (s.a * far) : 0.0; }',
    'void main(){',
    '  vec4 c = texture2D(tC, vUv);',
    '  vec4 n0 = texture2D(tN, vUv);',
    '  bool f0 = n0.a > 0.0002;',
    '  float z0 = invZ(n0);',
    '  vec3 vn0 = f0 ? normalize(n0.xyz * 2.0 - 1.0) : vec3(0.0, 0.0, 1.0);',
    '  float dS = 99.0;',
    '  for (int i = 0; i < 16; i++) {',
    '    float a = float(i) * 0.3926991;',
    '    vec2 d = vec2(cos(a), sin(a));',
    '    for (int k = 1; k <= 4; k++) {',
    '      float r = float(k) * rS * 0.30;',
    '      vec4 s = texture2D(tN, clamp(vUv + d * px * r, 0.001, 0.999));',
    '      if ((s.a > 0.0002) != f0) dS = min(dS, r);',
    '    }',
    '  }',
    '  float eS = 1.0 - smoothstep(rS * 0.58, rS * 1.12, dS);',
    '  float eO = 0.0, eC = 0.0;',
    '  for (int i = 0; i < 4; i++) {',
    '    vec2 dir = i == 0 ? vec2(1.0, 0.0) : (i == 1 ? vec2(0.0, 1.0) : (i == 2 ? vec2(0.7071, 0.7071) : vec2(0.7071, -0.7071)));',
    '    vec4 a = texture2D(tN, clamp(vUv + dir * px * rO, 0.001, 0.999));',
    '    vec4 b = texture2D(tN, clamp(vUv - dir * px * rO, 0.001, 0.999));',
    '    if (f0 && a.a > 0.0002 && b.a > 0.0002) {',
    '      float za = invZ(a), zb = invZ(b), m = max(z0, max(za, zb));',
    '      eO = max(eO, smoothstep(thO, thO * 1.85, abs(za + zb - 2.0 * z0) / max(1e-5, m)));',
    '    }',
    '    vec4 a2 = texture2D(tN, clamp(vUv + dir * px * rC, 0.001, 0.999));',
    '    vec4 b2 = texture2D(tN, clamp(vUv - dir * px * rC, 0.001, 0.999));',
    '    if (f0 && a2.a > 0.0002 && b2.a > 0.0002) {',
    '      float za = invZ(a2), zb = invZ(b2), m = max(z0, max(za, zb));',
    '      vec3 vna = normalize(a2.xyz * 2.0 - 1.0), vnb = normalize(b2.xyz * 2.0 - 1.0);',
    '      eC = max(eC, smoothstep(thD, thD * 2.2, abs(za + zb - 2.0 * z0) / max(1e-5, m)));',
    '      eC = max(eC, smoothstep(thN, thN * 1.85, 1.0 - dot(vn0, vna)));',
    '      eC = max(eC, smoothstep(thN, thN * 1.85, 1.0 - dot(vn0, vnb)));',
    '    }',
    '  }',
    '  float wS = eS, wO = eO * 0.95, wC = eC * 0.78;',
    '  float e = max(wS, max(wO, wC));',
    '  vec3 ink = wS >= max(wO, wC) ? inkS : (wO >= wC ? inkO : inkC);',
    '  vec3 base = f0 ? c.rgb : paperCol;',
    '  gl_FragColor = vec4(mix(base, ink, e), 1.0);',
    '}',
  ].join('\n');

  const LA_DOWN_FS = [
    'varying vec2 vUv;',
    'uniform sampler2D tE;',
    'uniform vec2 px;',
    'uniform float w;',
    'void main(){',
    '  vec4 s = texture2D(tE, vUv + px * vec2(0.5, 0.5)) + texture2D(tE, vUv + px * vec2(-0.5, 0.5)) +',
    '           texture2D(tE, vUv + px * vec2(0.5, -0.5)) + texture2D(tE, vUv + px * vec2(-0.5, -0.5));',
    '  gl_FragColor = vec4(s.rgb * 0.25 * w, w);',
    '}',
  ].join('\n');

  const JOFF = [
    [-0.125, -0.375], [0.375, -0.125], [0.125, 0.375], [-0.375, 0.125],
    [0, 0], [0.25, 0.25], [-0.25, 0.25], [0.25, -0.25],
  ];

  function createLineart(renderer, scene, camera, opts = {}) {
    const THREE = requireTHREE('lineart.create');
    if (!renderer || !scene || !camera) throw err('lineart.create: renderer, scene, and camera are required');

    const rs = resolveRs(opts.rs);
    const stageW = Math.max(2, Math.round(opts.width == null ? 1920 : +opts.width));
    const stageH = Math.max(2, Math.round(opts.height == null ? 1080 : +opts.height));
    const w = Math.max(2, Math.round(stageW * rs));
    const h = Math.max(2, Math.round(stageH * rs));
    const ss = clamp(opts.ssaa == null ? 2 : +opts.ssaa, 1, 2);
    const W = Math.round(w * ss), H = Math.round(h * ss);
    const fType = rtFloatType(THREE, renderer);

    const rtC = new THREE.WebGLRenderTarget(W, H, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const rtN = new THREE.WebGLRenderTarget(W, H, { minFilter: THREE.NearestFilter, magFilter: THREE.NearestFilter, type: fType });
    const rtE = new THREE.WebGLRenderTarget(W, H, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter });
    const rtAcc = new THREE.WebGLRenderTarget(w, h, { minFilter: THREE.LinearFilter, magFilter: THREE.LinearFilter, type: fType });

    const ndMat = new THREE.ShaderMaterial({
      uniforms: { far: { value: camera.far || 200 } },
      vertexShader: AO_ND_VS,
      fragmentShader: AO_ND_FS,
      side: THREE.DoubleSide,
    });

    const paperColor = new THREE.Color(opts.paper || '#f6f5f0');
    const edgeMat = new THREE.ShaderMaterial({
      uniforms: {
        tC: { value: rtC.texture },
        tN: { value: rtN.texture },
        px: { value: new THREE.Vector2(1 / W, 1 / H) },
        rS: { value: (opts.rSilhouette == null ? 2.5 : +opts.rSilhouette) * (ss / 2) * 2 * rs },
        rO: { value: (opts.rOcclusion == null ? 1.6 : +opts.rOcclusion) * (ss / 2) * 2 * rs },
        rC: { value: (opts.rCrease == null ? 1.05 : +opts.rCrease) * (ss / 2) * 2 * rs },
        thD: { value: opts.thDepth == null ? 0.0022 : +opts.thDepth },
        thO: { value: opts.thOcclusion == null ? 0.014 : +opts.thOcclusion },
        thN: { value: opts.thNormal == null ? 0.14 : +opts.thNormal },
        far: { value: camera.far || 200 },
        paperCol: { value: paperColor },
        inkS: { value: new THREE.Color(opts.silhouetteInk || '#141414') },
        inkO: { value: new THREE.Color(opts.occlusionInk || '#222220') },
        inkC: { value: new THREE.Color(opts.creaseInk || '#585854') },
      },
      vertexShader: DOF_VS,
      fragmentShader: LA_EDGE_FS,
      depthTest: false,
      depthWrite: false,
    });

    const downMat = new THREE.ShaderMaterial({
      uniforms: { tE: { value: rtE.texture }, px: { value: new THREE.Vector2(1 / W, 1 / H) }, w: { value: 1 } },
      vertexShader: DOF_VS,
      fragmentShader: LA_DOWN_FS,
      depthTest: false,
      depthWrite: false,
      transparent: true,
      blending: THREE.CustomBlending,
      blendEquation: THREE.AddEquation,
      blendSrc: THREE.OneFactor,
      blendDst: THREE.OneFactor,
    });

    const copyMat = new THREE.MeshBasicMaterial({ map: rtAcc.texture, depthTest: false, depthWrite: false });
    const quad = makeQuadRig(THREE, edgeMat);
    const defaultJitter = clamp(Math.round(opts.jitterPasses == null ? 4 : +opts.jitterPasses), 1, 8);

    function render(over = {}, outTarget = null) {
      const jit = clamp(Math.round(over.jitterPasses == null ? defaultJitter : +over.jitterPasses), 1, 8);
      const far = camera.far || 200;
      ndMat.uniforms.far.value = far;
      edgeMat.uniforms.far.value = far;

      const prevOverride = scene.overrideMaterial;
      const prevAutoClear = renderer.autoClear;
      const prevClear = renderer.getClearColor(new THREE.Color());
      const prevClearA = renderer.getClearAlpha();

      renderer.setRenderTarget(rtAcc);
      renderer.setClearColor(0x000000, 0);
      renderer.clear();

      for (let k = 0; k < jit; k++) {
        const j = jit > 1 ? JOFF[k % JOFF.length] : [0, 0];
        if (camera.setViewOffset && jit > 1) {
          camera.setViewOffset(W, H, j[0], j[1], W, H);
        } else {
          camera.updateProjectionMatrix();
        }

        // 1. Normal + linear depth pass
        scene.overrideMaterial = ndMat;
        renderer.autoClear = true;
        renderer.setRenderTarget(rtN);
        renderer.setClearColor(0x000000, 0);
        renderer.clear();
        renderer.render(scene, camera);

        // 2. Tone / accent colour pass
        scene.overrideMaterial = prevOverride;
        renderer.setRenderTarget(rtC);
        renderer.setClearColor(paperColor, 0);
        renderer.clear();
        renderer.render(scene, camera);

        // 3. 3-weight edge extraction -> accumulate into `rtAcc`
        quad.render(renderer, edgeMat, rtE);

        downMat.uniforms.w.value = 1 / jit;
        renderer.autoClear = false;
        quad.render(renderer, downMat, rtAcc);
      }

      if (camera.clearViewOffset) camera.clearViewOffset();
      scene.overrideMaterial = prevOverride;
      renderer.autoClear = prevAutoClear;
      renderer.setClearColor(prevClear, prevClearA);

      quad.render(renderer, copyMat, outTarget);
      return { jitterPasses: jit };
    }

    function dispose() {
      rtC.dispose(); rtN.dispose(); rtE.dispose(); rtAcc.dispose();
      ndMat.dispose(); edgeMat.dispose(); downMat.dispose(); copyMat.dispose();
      quad.dispose();
    }

    return { render, dispose, edgeMat };
  }

  // ============================================================================
  // 6. T3.fx.stageBloom — stage-resolution locked UnrealBloomPass wrapper (D.4)
  // ============================================================================
  const STAGE_BLOOM_DEFAULTS = Object.freeze({
    stageW: 1920,
    stageH: 1080,
    strength: 0.42,
    radius: 0.36,
    threshold: 0.86,
  });

  const STAGE_BLOOM_AREA_VS = [
    'varying vec2 vUv;',
    'void main() {',
    '  vUv = uv;',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
    '}',
  ].join('\n');

  const STAGE_BLOOM_AREA_FS = [
    'uniform sampler2D tSrc;',
    'uniform vec2 uSrcSize;',
    'uniform vec2 uDstSize;',
    'void main() {',
    '  vec2 dstCoord = clamp(floor(gl_FragCoord.xy), vec2(0.0), uDstSize - 1.0);',
    '  vec2 scale = uSrcSize / uDstSize;',
    '  vec2 s0 = dstCoord * scale;',
    '  vec2 s1 = (dstCoord + 1.0) * scale;',
    '  vec2 iMin = max(vec2(0.0), floor(s0));',
    '  vec2 iMax = min(uSrcSize - 1.0, ceil(s1) - 1.0);',
    '  vec4 acc = vec4(0.0);',
    '  float wSum = 0.0;',
    '  for (int oy = 0; oy < 6; oy++) {',
    '    float iy = iMin.y + float(oy);',
    '    if (iy > iMax.y) break;',
    '    float wy = max(0.0, min(iy + 1.0, s1.y) - max(iy, s0.y));',
    '    if (wy <= 0.0) continue;',
    '    float uvY = (iy + 0.5) / uSrcSize.y;',
    '    for (int ox = 0; ox < 6; ox++) {',
    '      float ix = iMin.x + float(ox);',
    '      if (ix > iMax.x) break;',
    '      float wx = max(0.0, min(ix + 1.0, s1.x) - max(ix, s0.x));',
    '      if (wx <= 0.0) continue;',
    '      float uvX = (ix + 0.5) / uSrcSize.x;',
    '      float w = wx * wy;',
    '      acc += texture2D(tSrc, vec2(uvX, uvY)) * w;',
    '      wSum += w;',
    '    }',
    '  }',
    '  gl_FragColor = acc / max(wSum, 1e-6);',
    '}',
  ].join('\n');

  function resolveAnyTHREE() {
    return window.THREE ||
      (window.THREE3 && window.THREE3.THREE) ||
      (window.THREE_FILM3D && window.THREE_FILM3D.THREE) ||
      (window.THREE_ADDONS && window.THREE_ADDONS.THREE) ||
      null;
  }

  function lockStageBloom(bloomPass, opts = {}) {
    if (!bloomPass || typeof bloomPass.setSize !== 'function') {
      throw err('stageBloom.lock: valid UnrealBloomPass instance with setSize() is required');
    }
    const stageW = resolveStageDim(opts.stageW, STAGE_BLOOM_DEFAULTS.stageW, 'stageBloom.lock', 'stageW');
    const stageH = resolveStageDim(opts.stageH, STAGE_BLOOM_DEFAULTS.stageH, 'stageBloom.lock', 'stageH');
    const origSetSize = typeof bloomPass._stageBloomOrigSetSize === 'function'
      ? bloomPass._stageBloomOrigSetSize
      : bloomPass.setSize.bind(bloomPass);
    bloomPass._stageBloomOrigSetSize = origSetSize;

    const state = bloomPass._stageBloomAreaState || (bloomPass._stageBloomAreaState = {
      stageW,
      stageH,
      areaRT: null,
      areaMat: null,
      dirX: null,
      dirY: null,
    });

    function ensureAreaResources(THREE, renderer, w, h) {
      if (!state.areaMat) {
        state.areaMat = new THREE.ShaderMaterial({
          uniforms: {
            tSrc: { value: null },
            uSrcSize: { value: new THREE.Vector2(w, h) },
            uDstSize: { value: new THREE.Vector2(w, h) },
          },
          vertexShader: STAGE_BLOOM_AREA_VS,
          fragmentShader: STAGE_BLOOM_AREA_FS,
          depthTest: false,
          depthWrite: false,
          transparent: false,
          blending: THREE.NoBlending,
          toneMapped: false,
        });
        state.dirX = new THREE.Vector2(1.0, 0.0);
        state.dirY = new THREE.Vector2(0.0, 1.0);
      }
      if (!state.areaRT) {
        state.areaRT = new THREE.WebGLRenderTarget(w, h, {
          type: rtFloatType(THREE, renderer),
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: false,
          stencilBuffer: false,
        });
        state.areaRT.texture.name = 'T3StageBloom.areaStage';
        state.areaRT.texture.generateMipmaps = false;
      } else if (state.areaRT.width !== w || state.areaRT.height !== h) {
        state.areaRT.setSize(w, h);
      }
      return state;
    }

    function applyStageSize(w, h) {
      const nw = resolveStageDim(w, stageW, 'stageBloom._stageBloomSetStageSize', 'stageW');
      const nh = resolveStageDim(h, stageH, 'stageBloom._stageBloomSetStageSize', 'stageH');
      state.stageW = nw;
      state.stageH = nh;
      if (state.areaRT && (state.areaRT.width !== nw || state.areaRT.height !== nh)) {
        state.areaRT.setSize(nw, nh);
      }
      if (bloomPass.resolution && typeof bloomPass.resolution.set === 'function') {
        bloomPass.resolution.set(nw, nh);
      }
      origSetSize(nw, nh);
      bloomPass.userData = Object.assign(bloomPass.userData || {}, {
        stageLocked: true,
        stageW: nw,
        stageH: nh,
        areaPrepass: true,
      });
      return bloomPass;
    }

    if (typeof bloomPass.render === 'function' && !bloomPass._stageBloomOrigRender) {
      const origRender = bloomPass.render;
      bloomPass._stageBloomOrigRender = origRender;
      bloomPass.render = function stageBloomAreaRender(renderer, writeBuffer, readBuffer, deltaTime, maskActive) {
        const curW = state.stageW;
        const curH = state.stageH;
        const srcW = readBuffer && readBuffer.width ? Math.floor(readBuffer.width) : curW;
        const srcH = readBuffer && readBuffer.height ? Math.floor(readBuffer.height) : curH;
        // Bypass completely at RS <= 1 (bit-identical to stock UnrealBloomPass)
        if (!readBuffer || !readBuffer.texture || (srcW <= curW && srcH <= curH)) {
          return origRender.call(this, renderer, writeBuffer, readBuffer, deltaTime, maskActive);
        }
        const THREE = resolveAnyTHREE();
        if (!THREE || !this.renderTargetBright || !this.highPassUniforms || !this.materialHighPassFilter ||
            !this.separableBlurMaterials || !this.renderTargetsHorizontal || !this.renderTargetsVertical ||
            !this.compositeMaterial || !this.blendMaterial || !this._fsQuad) {
          return origRender.call(this, renderer, writeBuffer, readBuffer, deltaTime, maskActive);
        }

        ensureAreaResources(THREE, renderer, curW, curH);

        renderer.getClearColor(this._oldClearColor);
        this._oldClearAlpha = renderer.getClearAlpha();
        const oldAutoClear = renderer.autoClear;
        renderer.autoClear = false;

        renderer.setClearColor(this.clearColor, 0);
        if (maskActive) renderer.state.buffers.stencil.setTest(false);

        // Preserve original high-resolution readBuffer when rendering direct to screen
        if (this.renderToScreen) {
          this._fsQuad.material = this._basic;
          this._basic.map = readBuffer.texture;
          renderer.setRenderTarget(null);
          renderer.clear();
          this._fsQuad.render(renderer);
        }

        // 0. Exact box-area downsample from physical readBuffer (srcW x srcH) to stage (curW x curH)
        state.areaMat.uniforms.tSrc.value = readBuffer.texture;
        state.areaMat.uniforms.uSrcSize.value.set(srcW, srcH);
        state.areaMat.uniforms.uDstSize.value.set(curW, curH);
        this._fsQuad.material = state.areaMat;
        renderer.setRenderTarget(state.areaRT);
        renderer.clear();
        this._fsQuad.render(renderer);

        // 1. Extract Bright Areas from stage-area texture (exact 2x bilinear -> 100% area coverage)
        this.highPassUniforms['tDiffuse'].value = state.areaRT.texture;
        this.highPassUniforms['luminosityThreshold'].value = this.threshold;
        this._fsQuad.material = this.materialHighPassFilter;
        renderer.setRenderTarget(this.renderTargetBright);
        renderer.clear();
        this._fsQuad.render(renderer);

        // 2. Blur All the mips progressively
        let inputRenderTarget = this.renderTargetBright;
        for (let i = 0; i < this.nMips; i++) {
          const blurMat = this.separableBlurMaterials[i];
          this._fsQuad.material = blurMat;

          blurMat.uniforms['colorTexture'].value = inputRenderTarget.texture;
          blurMat.uniforms['direction'].value = state.dirX;
          renderer.setRenderTarget(this.renderTargetsHorizontal[i]);
          renderer.clear();
          this._fsQuad.render(renderer);

          blurMat.uniforms['colorTexture'].value = this.renderTargetsHorizontal[i].texture;
          blurMat.uniforms['direction'].value = state.dirY;
          renderer.setRenderTarget(this.renderTargetsVertical[i]);
          renderer.clear();
          this._fsQuad.render(renderer);

          inputRenderTarget = this.renderTargetsVertical[i];
        }

        // 3. Composite All the mips
        this._fsQuad.material = this.compositeMaterial;
        this.compositeMaterial.uniforms['bloomStrength'].value = this.strength;
        this.compositeMaterial.uniforms['bloomRadius'].value = this.radius;
        this.compositeMaterial.uniforms['bloomTintColors'].value = this.bloomTintColors;
        renderer.setRenderTarget(this.renderTargetsHorizontal[0]);
        renderer.clear();
        this._fsQuad.render(renderer);

        // 4. Blend bloom additively back onto original high-resolution readBuffer (or screen)
        this._fsQuad.material = this.blendMaterial;
        this.copyUniforms['tDiffuse'].value = this.renderTargetsHorizontal[0].texture;
        if (maskActive) renderer.state.buffers.stencil.setTest(true);
        if (this.renderToScreen) {
          renderer.setRenderTarget(null);
          this._fsQuad.render(renderer);
        } else {
          renderer.setRenderTarget(readBuffer);
          this._fsQuad.render(renderer);
        }

        renderer.setClearColor(this._oldClearColor, this._oldClearAlpha);
        renderer.autoClear = oldAutoClear;
      };
    }

    if (typeof bloomPass.dispose === 'function' && !bloomPass._stageBloomOrigDispose) {
      const origDispose = bloomPass.dispose;
      bloomPass._stageBloomOrigDispose = origDispose;
      bloomPass.dispose = function stageBloomAreaDispose() {
        if (state.areaRT) { state.areaRT.dispose(); state.areaRT = null; }
        if (state.areaMat) { state.areaMat.dispose(); state.areaMat = null; }
        return origDispose.call(this);
      };
    }

    applyStageSize(stageW, stageH);
    bloomPass._stageBloomSetStageSize = applyStageSize;
    const lockedSetSize = function stageBloomLockedSetSize() {};
    lockedSetSize._stageLocked = true;
    bloomPass.setSize = lockedSetSize;
    return bloomPass;
  }

  function createStageBloom(UnrealBloomPassCtor, opts = {}) {
    const Ctor = typeof UnrealBloomPassCtor === 'function'
      ? UnrealBloomPassCtor
      : (UnrealBloomPassCtor == null
        ? ((window.THREE3 && typeof window.THREE3.UnrealBloomPass === 'function' && window.THREE3.UnrealBloomPass) ||
           (window.THREE_FILM3D && typeof window.THREE_FILM3D.UnrealBloomPass === 'function' && window.THREE_FILM3D.UnrealBloomPass) ||
           (window.THREE_ADDONS && typeof window.THREE_ADDONS.UnrealBloomPass === 'function' && window.THREE_ADDONS.UnrealBloomPass) ||
           null)
        : null);
    if (!Ctor) {
      throw err('stageBloom.create: UnrealBloomPass constructor is required (import from three/addons/postprocessing/UnrealBloomPass.js or load lib/three_boot.mjs)');
    }
    const stageW = resolveStageDim(opts.stageW, STAGE_BLOOM_DEFAULTS.stageW, 'stageBloom.create', 'stageW');
    const stageH = resolveStageDim(opts.stageH, STAGE_BLOOM_DEFAULTS.stageH, 'stageBloom.create', 'stageH');
    const strength = opts.strength == null ? STAGE_BLOOM_DEFAULTS.strength : +opts.strength;
    const radius = opts.radius == null ? STAGE_BLOOM_DEFAULTS.radius : +opts.radius;
    const threshold = opts.threshold == null ? STAGE_BLOOM_DEFAULTS.threshold : +opts.threshold;
    if (!Number.isFinite(strength) || !Number.isFinite(radius) || !Number.isFinite(threshold)) {
      throw err('stageBloom.create: strength, radius, and threshold must be finite numbers');
    }
    const THREE = resolveAnyTHREE();
    const res = (THREE && typeof THREE.Vector2 === 'function')
      ? new THREE.Vector2(stageW, stageH)
      : { x: stageW, y: stageH };
    const bloomPass = new Ctor(res, strength, radius, threshold);
    return lockStageBloom(bloomPass, { stageW, stageH });
  }

  // ============================================================================
  // 7. T3.fx.softKnee — C1 rational highlight soft knee (D.4, calibrated b10_pier)
  // ============================================================================
  const SOFT_KNEE_DEFAULTS = Object.freeze({
    start: 0.88,
    cap: 1.22,
  });

  function resolveSoftKneeOpts(opts, api) {
    const o = opts || {};
    const start = o.start == null ? SOFT_KNEE_DEFAULTS.start : +o.start;
    const cap = o.cap == null ? SOFT_KNEE_DEFAULTS.cap : +o.cap;
    if (!Number.isFinite(start) || !Number.isFinite(cap)) {
      throw err(`${api}: start and cap must be finite numbers`);
    }
    return { start, cap, enabled: o.enabled == null ? true : !!o.enabled };
  }

  function softKneeScalar(x, opts = {}) {
    const v = +x;
    if (!Number.isFinite(v)) throw err('softKnee.scalar: x must be a finite number');
    const { start, cap } = resolveSoftKneeOpts(opts, 'softKnee.scalar');
    if (v <= start) return v;
    const span = cap - start;
    if (span <= 0) return start;
    const ex = v - start;
    return start + span * (ex / (ex + span));
  }

  function softKneeRgb(r, g, b, opts = {}) {
    const rr = +r, gg = +g, bb = +b;
    if (!Number.isFinite(rr) || !Number.isFinite(gg) || !Number.isFinite(bb)) {
      throw err('softKnee.rgb: r, g, b must be finite numbers');
    }
    const { start, cap } = resolveSoftKneeOpts(opts, 'softKnee.rgb');
    const lum = 0.299 * rr + 0.587 * gg + 0.114 * bb;
    if (lum <= start) return [rr, gg, bb];
    const compL = softKneeScalar(lum, { start, cap });
    const s = compL / Math.max(lum, 1e-4);
    return [rr * s, gg * s, bb * s];
  }

  const SOFT_KNEE_GLSL = [
    'float t3SoftKneeScalar(float x, float kneeStart, float kneeCap) {',
    '  if (x <= kneeStart) return x;',
    '  float span = kneeCap - kneeStart;',
    '  if (span <= 0.0) return kneeStart;',
    '  float ex = x - kneeStart;',
    '  return kneeStart + span * (ex / (ex + span));',
    '}',
    'vec3 t3SoftKneeRgb(vec3 col, float kneeStart, float kneeCap) {',
    '  float lum = dot(col, vec3(0.299, 0.587, 0.114));',
    '  if (lum <= kneeStart) return col;',
    '  float compL = t3SoftKneeScalar(lum, kneeStart, kneeCap);',
    '  return col * (compL / max(lum, 1e-4));',
    '}',
    'vec3 t3SoftKneeRgbMasked(vec3 col, float kneeStart, float kneeCap, float mask) {',
    '  if (mask <= 0.0001) return col;',
    '  float lum = dot(col, vec3(0.299, 0.587, 0.114));',
    '  if (lum <= kneeStart) return col;',
    '  float compL = t3SoftKneeScalar(lum, kneeStart, kneeCap);',
    '  return col * mix(1.0, compL / max(lum, 1e-4), clamp(mask, 0.0, 1.0));',
    '}',
  ].join('\n');

  const SOFT_KNEE_VS = [
    'varying vec2 vUv;',
    'void main() {',
    '  vUv = uv;',
    '  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);',
    '}',
  ].join('\n');

  const SOFT_KNEE_FS = [
    'varying vec2 vUv;',
    'uniform sampler2D tDiffuse;',
    'uniform float uStart;',
    'uniform float uCap;',
    'uniform float uEnabled;',
    SOFT_KNEE_GLSL,
    'void main() {',
    '  vec4 texel = texture2D(tDiffuse, vUv);',
    '  if (uEnabled < 0.5) {',
    '    gl_FragColor = texel;',
    '    return;',
    '  }',
    '  gl_FragColor = vec4(t3SoftKneeRgb(texel.rgb, uStart, uCap), texel.a);',
    '}',
  ].join('\n');

  function softKneeGlsl() {
    return SOFT_KNEE_GLSL;
  }

  function softKneeShader(opts = {}) {
    const { start, cap, enabled } = resolveSoftKneeOpts(opts, 'softKnee.shader');
    return {
      name: 'T3SoftKneeShader',
      uniforms: {
        tDiffuse: { value: null },
        uStart: { value: start },
        uCap: { value: cap },
        uEnabled: { value: enabled ? 1.0 : 0.0 },
      },
      vertexShader: SOFT_KNEE_VS,
      fragmentShader: SOFT_KNEE_FS,
    };
  }

  function createSoftKneePass(ShaderPassCtor, opts = {}) {
    const Ctor = typeof ShaderPassCtor === 'function'
      ? ShaderPassCtor
      : (ShaderPassCtor == null && window.THREE3 && typeof window.THREE3.ShaderPass === 'function'
        ? window.THREE3.ShaderPass
        : null);
    if (!Ctor) {
      throw err('softKnee.createPass: ShaderPass constructor is required (import from three/addons/postprocessing/ShaderPass.js)');
    }
    const desc = softKneeShader(opts);
    const pass = new Ctor(desc);
    pass.userData = Object.assign(pass.userData || {}, {
      softKnee: true,
      start: desc.uniforms.uStart.value,
      cap: desc.uniforms.uCap.value,
      enabled: desc.uniforms.uEnabled.value > 0.5,
    });
    return pass;
  }

  T3.fx = Object.freeze(Object.assign({}, prevFx, {
    envSweep: Object.freeze({ at: envSweepAt, create: createEnvSweep }),
    dof3d: Object.freeze({ create: createDof3d }),
    ao3d: Object.freeze({ create: createAo3d }),
    colorWave3d: Object.freeze({ at: colorWave3dAt, material: createColorWaveMaterial, update: updateColorWave3d }),
    lineart: Object.freeze({ create: createLineart }),
    stageBloom: Object.freeze({
      create: createStageBloom,
      lock: lockStageBloom,
      DEFAULTS: STAGE_BLOOM_DEFAULTS,
    }),
    softKnee: Object.freeze({
      scalar: softKneeScalar,
      rgb: softKneeRgb,
      shader: softKneeShader,
      createPass: createSoftKneePass,
      glsl: softKneeGlsl,
      DEFAULTS: SOFT_KNEE_DEFAULTS,
    }),
  }));

  if (registry && Array.isArray(registry.modules)) {
    registry.modules.push('three_post');
  }
})();
