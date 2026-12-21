/* lib/film3d.js — Deterministic Route A Three.js r187 Film Pipeline (window.T3.film3d)
 *
 * Generic template 3D film renderer extracted from Route A:
 *   RenderPass (HalfFloat 4x MSAA)
 *     -> fixed-seed GTAOPass (final mode, optional)
 *     -> optional C1 Soft-Knee Pass (OFF by default; uses T3.fx.softKnee when enabled)
 *     -> stage-locked UnrealBloomPass (1920x1080 pyramid + area-average prepass at RS > 1; uses T3.fx.stageBloom)
 *     -> N-subframe deterministic linear-HDR accumulation (R2 AA jitter + Shirley-Chiu thin-lens DOF + 180-deg shutter)
 *     -> OutputPass (AgX tone mapping + sRGB encoding ONCE after accumulation)
 *     -> optional T3.three.card3d display-space composite (depth-occluded cutout cards bypass AgX & Bloom)
 *     -> optional custom opts.finishPass(renderer, inputRT, outputTarget, info)
 *     -> 2D canvas blit (CTM-safe under T3.baseTransform & T3.RS)
 *
 * ============================================================================
 * 1. How to load (in index.html, BEFORE segment scripts)
 * ============================================================================
 *   <script>
 *     T3.hold(new Promise((res, rej) => {
 *       window.T3_FILM3D_OK = res;
 *       setTimeout(() => rej(new Error('film3d_boot.mjs did not load')), 12000);
 *     }));
 *   </script>
 *   <script type="importmap">
 *     { "imports": {
 *       "three": "./lib/three/build/three.module.min.js",
 *       "three/addons/": "./lib/three/examples/jsm/"
 *     } }
 *   </script>
 *   <script type="module" src="lib/film3d_boot.mjs"></script>
 *   <!-- Optional: load lib/motion/ez.js + lib/motion/three_post.js for shared T3.fx.stageBloom / T3.fx.softKnee -->
 *   <script src="lib/film3d.js"></script>
 *
 *   Note: lib/film3d_boot.mjs is an independent ESM bootstrap that leaves the locked lib/three_boot.mjs untouched.
 *   T3.film3d also recognizes addons already mounted on window.THREE_ADDONS or window.THREE3.
 *
 * ============================================================================
 * 2. How to build a scene & render each frame
 * ============================================================================
 *   // Inside segment init(layer):
 *   const { canvas, ctx } = T3.stageCanvas({ parent: layer });
 *   const scene = new THREE.Scene();
 *   const camera = new THREE.PerspectiveCamera(40, 1920 / 1080, 0.1, 200);
 *   scene.environment = T3.film3d.roomEnv(); // or await T3.film3d.loadHDRI('assets/env.hdr')
 *   // ... build meshes & lights ...
 *   T3.film3d.applyMetalEnvMap(scene, scene.environment);
 *   T3.film3d.compile(scene, camera);
 *
 *   // Inside segment render(t, lt):
 *   const f = T3.frame(t);
 *   T3.film3d.render(ctx, scene, camera, {
 *     frame: f,
 *     shotRange: [f0, f1],        // clamps every subframe timestamp to [f0, f1 - 1e-4]
 *     subframes: 16,
 *     shutter: 0.50,              // 180-degree centered shutter
 *     gtao: { radius: 0.4, samples: 16, blendIntensity: 1.0 },
 *     bloom: { strength: 0.42, radius: 0.36, threshold: 0.86 },
 *     softKnee: false,            // OFF by default; pass true or { start: 0.88, cap: 1.22 } to enable
 *     dof: { focusDist: 10.0, aperture: 0.004 },
 *     onSubframe(fSub, s) { updateCameraAndMeshes(fSub); },
 *   });
 *
 * ============================================================================
 * 3. Options table for T3.film3d.render(ctx, scene, camera, opts)
 * ============================================================================
 *   mode           : 'final' | 'preview' (alias 'animatic') | default T3.film3d.getMode() ('final' or ?mode=)
 *   frame          : number  (default 0)        — base frame index; seeds deterministic sampling
 *   shotRange      : [f0, f1] (optional)        — clamps subframe time via clampSubframe(baseFrame + dtSub, f0, f1)
 *   f0, f1         : number  (optional)         — shorthand alternative to shotRange
 *   subframes      : number  (final: 16; preview: 8 clamped to [1, 12])
 *   shutter        : number  (default 0.50)     — shutter opening in frames (0.50 = 180 deg, +/-0.25f)
 *   onSubframe     : (subFrame, s) => void      — per-subframe pose/animation callback (pure function of subFrame)
 *   clearColor     : number|Color (default 0x000000 neutral black)
 *   clearAlpha     : number  (default 0)
 *   shadows        : boolean (default true)     — PCF shadow map enable
 *   previewShadows : boolean (default false)    — shadow map toggle for 1-subframe fastPreview / clay branch
 *   fastPreview    : boolean (default false)    — when true in preview mode, uses 1-subframe fast path (no GTAO/Bloom)
 *   toneMapping    : THREE.ToneMapping (default THREE.AgXToneMapping)
 *   exposure       : number  (default 1.0)
 *   gtao           : false | object (final mode only; defaults: radius 0.4, distanceExponent 1.8,
 *                    thickness max(0.004, radius*1.5), scale 1.35, samples 16, distanceFallOff 0.9, blendIntensity 1.0)
 *   bloom          : false | object (default { strength: 0.42, radius: 0.36, threshold: 0.86 };
 *                    when object given, radius defaults to 0.35, threshold defaults to 0.82)
 *   softKnee       : false (DEFAULT) | true | { start: 0.88, cap: 1.22, enabled?: true }
 *   dof            : null | { aperture, focusDist } (active when aperture > 1e-6)
 *   card3d         : null | T3.three.card3d instance (display-space cutout cards composited after OutputPass)
 *   finishPass     : null | (renderer, inputRT, outputTarget, info) => boolean
 *                    Optional display-space post pass run after OutputPass (+ card3d). Return false to fall back.
 *   vignetteCorner : false | number in [0.05, 0.99] (2D fallback vignette when finishPass did not run)
 *   vignetteColor  : [r, g, b] (default [0, 0, 0] neutral black)
 *   clayLight      : boolean (default false, or ?clay=1 / T3.film3d.setClay(true))
 *   autoMetalEnvMap: boolean (default true)     — r187 explicit envMap guard for metallic PBR materials
 *   shotTag        : string  (optional)         — key in T3.film3d.stats().perShot
 *
 * ============================================================================
 * 4. Preview mode & Subframe clamping
 * ============================================================================
 *   Preview mode: T3.film3d.setMode('preview') (or URL ?mode=preview; alias 'animatic') turns off GTAO and caps
 *   subframes to 8..12 (or 1 when opts.fastPreview === true) while keeping lighting, shadows, Bloom, DOF, and
 *   motion blur aligned with 'final'.
 *   Subframe clamping: T3.film3d.clampSubframe(frame, f0, f1) clamps any subframe time into [f0, f1 - 1e-4]
 *   so 180-degree shutter samples at shot boundaries never leak past the cut. Shared with project3d.js & relief3d.js.
 *
 * ============================================================================
 * 5. Determinism & Single-context contract
 * ============================================================================
 *   - One singleton WebGLRenderer per page (T3.film3d.renderer()).
 *   - Resolution scale strictly follows T3.RS (never reads window.devicePixelRatio or legacy ?res=2k).
 *   - Zero unseeded RNG, zero wall-clock time, zero THREE Clock; fixed composer dt = 1 / (T3.FPS || 24).
 *   - Fixed-seed GTAOPass (Mulberry32 0x51a3c9e7) + explicit ping-pong overwrite at s = 0 -> order-independent frames.
 */
(function (root) {
  'use strict';

  const STAGE_W = 1920;
  const STAGE_H = 1080;

  // R2 quasirandom 2D sequence constants (Roberts 2018, plastic constant phi_2 = 1.324717957244746)
  const R2_A1 = 0.7548776662466927;
  const R2_A2 = 0.5698402909980532;

  const FALLBACK_BLOOM_DEFAULTS = Object.freeze({ strength: 0.42, radius: 0.36, threshold: 0.86 });
  const FALLBACK_KNEE_DEFAULTS = Object.freeze({ start: 0.88, cap: 1.22 });

  const AREA_VS = 'varying vec2 vUv; void main() { vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }';
  const AREA_FS = [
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

  const FALLBACK_KNEE_FS = [
    'varying vec2 vUv;',
    'uniform sampler2D tDiffuse;',
    'uniform float uStart;',
    'uniform float uCap;',
    'uniform float uEnabled;',
    'void main() {',
    '  vec4 texel = texture2D(tDiffuse, vUv);',
    '  if (uEnabled < 0.5) { gl_FragColor = texel; return; }',
    '  float lum = dot(texel.rgb, vec3(0.299, 0.587, 0.114));',
    '  if (lum <= uStart) { gl_FragColor = texel; return; }',
    '  float span = uCap - uStart;',
    '  float compL = span <= 0.0 ? uStart : (uStart + span * ((lum - uStart) / ((lum - uStart) + span)));',
    '  gl_FragColor = vec4(texel.rgb * (compL / max(lum, 1e-4)), texel.a);',
    '}',
  ].join('\n');

  let sharedRenderer = null;
  let pipe = null;
  let roomEnvTex = null;
  let contextLostCount = 0;
  const hdriCache = Object.create(null);
  const hdriPromises = Object.create(null);
  const modelCache = Object.create(null);
  const modelPromises = Object.create(null);
  const compiledScenes = new WeakSet();

  // ---- Deterministic integer hash, Fisher-Yates permutation & Shirley-Chiu disk ----
  function hashU32(x) {
    let h = x >>> 0;
    h ^= h >>> 16;
    h = Math.imul(h, 0x7feb352d) >>> 0;
    h ^= h >>> 15;
    h = Math.imul(h, 0x846ca68b) >>> 0;
    h ^= h >>> 16;
    return h >>> 0;
  }

  function hash01(seed, salt) {
    return (hashU32((seed * 747796405 + salt * 2891336453) >>> 0) + 0.5) / 4294967296;
  }

  function makePerm(n, seed) {
    const arr = new Array(n);
    for (let i = 0; i < n; i++) arr[i] = i;
    for (let i = n - 1; i > 0; i--) {
      const j = hashU32((seed + i * 2654435761) >>> 0) % (i + 1);
      const tmp = arr[i];
      arr[i] = arr[j];
      arr[j] = tmp;
    }
    return arr;
  }

  function concentricDisk(u1, u2) {
    const sx = 2 * u1 - 1;
    const sy = 2 * u2 - 1;
    if (sx === 0 && sy === 0) return [0, 0];
    let r, theta;
    if (Math.abs(sx) > Math.abs(sy)) {
      r = sx;
      theta = (Math.PI / 4) * (sy / sx);
    } else {
      r = sy;
      theta = (Math.PI / 2) - (Math.PI / 4) * (sx / sy);
    }
    return [r * Math.cos(theta), r * Math.sin(theta)];
  }

  // ---- Shared subframe timestamp clamping ----
  function clampSubframe(frame, f0, f1) {
    if (f0 == null || f1 == null || !Number.isFinite(f0) || !Number.isFinite(f1)) return frame;
    const hi = f1 - 1e-4;
    if (hi <= f0) return f0;
    return Math.max(f0, Math.min(hi, frame));
  }

  // ---- URL query helper ----
  function queryParam(name) {
    try {
      const loc = root.location;
      if (!loc || typeof loc.search !== 'string' || !loc.search) return null;
      if (typeof URLSearchParams === 'function') {
        return new URLSearchParams(loc.search).get(name);
      }
    } catch (_) {}
    return null;
  }

  // ---- Mode management ('final' | 'preview'; accepts 'animatic' as alias for 'preview') ----
  function normalizeMode(m) {
    if (m === 'preview' || m === 'animatic') return 'preview';
    return 'final';
  }

  let currentMode = (() => {
    const qm = queryParam('mode');
    if (qm === 'preview' || qm === 'animatic') return 'preview';
    if (qm === 'final') return 'final';
    return 'final';
  })();

  function setMode(mode) {
    currentMode = normalizeMode(mode);
    statsState.mode = currentMode;
    return currentMode;
  }

  function getMode() {
    return currentMode;
  }

  // ---- Three.js & addon resolution (film3d_boot.mjs, THREE_ADDONS, THREE3) ----
  function getTHREE() {
    const T = root.THREE ||
      (root.THREE_FILM3D && root.THREE_FILM3D.THREE) ||
      (root.THREE_ADDONS && root.THREE_ADDONS.THREE) ||
      (root.THREE3 && root.THREE3.THREE);
    if (!T || !T.WebGLRenderer) {
      throw new Error('film3d.js: Three.js r187 not loaded (include lib/film3d_boot.mjs)');
    }
    return T;
  }

  function pickAddon(name) {
    if (root.THREE_FILM3D && root.THREE_FILM3D[name]) return root.THREE_FILM3D[name];
    if (root.THREE_ADDONS && root.THREE_ADDONS[name]) return root.THREE_ADDONS[name];
    if (root.THREE3 && root.THREE3[name]) return root.THREE3[name];
    return null;
  }

  // ---- Resolution scale (strictly T3.RS; never devicePixelRatio or ?res=2k) ----
  function getRs() {
    const v = root.T3 && root.T3.RS;
    return (typeof v === 'number' && Number.isFinite(v) && v >= 1 && v <= 4) ? v : 1;
  }

  function getFps() {
    const v = root.T3 && root.T3.FPS;
    return (typeof v === 'number' && Number.isFinite(v) && v > 0) ? v : 24;
  }

  function effPR(w, h, scale) {
    if (!(scale > 1)) return 1;
    const tw = Math.max(1, Math.round(w * scale));
    const th = Math.max(1, Math.round(h * scale));
    const nudge =
      (tw - w * scale > 0 && tw - w * scale < 1e-3) ||
      (th - h * scale > 0 && th - h * scale < 1e-3);
    return nudge ? (scale + 1e-6) : scale;
  }

  function getSize() {
    const rs = getRs();
    if (sharedRenderer) {
      const THREE = getTHREE();
      const db = new THREE.Vector2();
      sharedRenderer.getDrawingBufferSize(db);
      return {
        width: Math.max(1, Math.round(db.x)),
        height: Math.max(1, Math.round(db.y)),
        stageWidth: STAGE_W,
        stageHeight: STAGE_H,
        rs,
      };
    }
    return {
      width: Math.max(1, Math.round(STAGE_W * rs)),
      height: Math.max(1, Math.round(STAGE_H * rs)),
      stageWidth: STAGE_W,
      stageHeight: STAGE_H,
      rs,
    };
  }

  // ---- Singleton WebGLRenderer (one WebGL context per page) ----
  function getRenderer() {
    if (sharedRenderer) return sharedRenderer;
    const THREE = getTHREE();
    const rs = getRs();
    const r = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      preserveDrawingBuffer: true,
      powerPreference: 'high-performance',
    });
    r.setPixelRatio(effPR(STAGE_W, STAGE_H, rs));
    r.setSize(STAGE_W, STAGE_H, false);
    r.shadowMap.enabled = true;
    r.shadowMap.type = THREE.PCFShadowMap;
    r.outputColorSpace = THREE.SRGBColorSpace;
    r.toneMapping = THREE.AgXToneMapping;
    r.toneMappingExposure = 1.0;
    if (r.domElement && typeof r.domElement.addEventListener === 'function') {
      r.domElement.addEventListener('webglcontextlost', (e) => {
        contextLostCount++;
        console.error('film3d.js: webglcontextlost #' + contextLostCount, e);
      }, false);
    }
    sharedRenderer = r;
    return r;
  }

  // ---- Environment maps (RoomEnvironment & HDRI with T3.hold) ----
  function getRoomEnv() {
    if (roomEnvTex) return roomEnvTex;
    const THREE = getTHREE();
    const RoomEnvironment = pickAddon('RoomEnvironment');
    if (!RoomEnvironment) return null;
    const r = getRenderer();
    const pmrem = new THREE.PMREMGenerator(r);
    const envScene = new RoomEnvironment();
    const rt = pmrem.fromScene(envScene, 0.04);
    roomEnvTex = rt.texture;
    envScene.dispose();
    pmrem.dispose();
    return roomEnvTex;
  }

  function loadHDRIEnv(url) {
    if (!url) return Promise.resolve(null);
    if (hdriCache[url]) return Promise.resolve(hdriCache[url]);
    if (hdriPromises[url]) return hdriPromises[url];
    const THREE = getTHREE();
    const HDRLoader = pickAddon('HDRLoader');
    if (!HDRLoader) return Promise.resolve(getRoomEnv());
    const loader = new HDRLoader();
    const p = new Promise((resolve) => {
      loader.load(
        url,
        (tex) => {
          try {
            const r = getRenderer();
            const pmrem = new THREE.PMREMGenerator(r);
            if (typeof pmrem.compileEquirectangularShader === 'function') {
              pmrem.compileEquirectangularShader();
            }
            const envTex = pmrem.fromEquirectangular(tex).texture;
            tex.dispose();
            pmrem.dispose();
            hdriCache[url] = envTex;
            resolve(envTex);
          } catch (e) {
            console.warn('film3d.js: PMREM failed for HDRI', url, e);
            resolve(getRoomEnv());
          }
        },
        undefined,
        (err) => {
          console.warn('film3d.js: loadHDRI failed', url, err);
          resolve(getRoomEnv());
        }
      );
    });
    hdriPromises[url] = p;
    if (root.T3 && typeof root.T3.hold === 'function') {
      root.T3.hold(p);
    }
    return p;
  }

  // Three.js r187 metallic PBR envMap guard (prevents scene.environmentIntensity from muting metal reflections)
  function applyMetalEnvMap(rootObj, envTex, opts) {
    if (!rootObj || !envTex) return 0;
    const o = opts || {};
    const minMetal = o.minMetalness != null ? o.minMetalness : 0.30;
    let count = 0;
    const touchMat = (m) => {
      if (!m || !(m.isMeshStandardMaterial || m.isMeshPhysicalMaterial)) return;
      const isMetal = o.force || (typeof m.metalness === 'number' && m.metalness >= minMetal);
      if (!isMetal) return;
      m.envMap = envTex;
      if (o.intensity != null) {
        m.envMapIntensity = o.intensity;
      } else if (m.envMapIntensity == null || m.envMapIntensity < 0.65) {
        m.envMapIntensity = 0.95;
      }
      m.needsUpdate = true;
      count++;
    };
    if (rootObj.isMaterial) {
      touchMat(rootObj);
    } else if (typeof rootObj.traverse === 'function') {
      rootObj.traverse((obj) => {
        if (!obj.isMesh || !obj.material) return;
        if (Array.isArray(obj.material)) obj.material.forEach(touchMat);
        else touchMat(obj.material);
      });
    }
    return count;
  }

  // ---- Generic GLTF/GLB normalization & cached loader (zero film-specific manifests) ----
  // A skinning-safe deep clone (the logic of three's SkeletonUtils.clone): Object3D.clone(true) copies the bones, but each
  // cloned SkinnedMesh stays bound to the ORIGINAL skeleton, so posing the clone's bones moved nothing (a rigged hand could
  // only be posed as rigid parts). Here every cloned SkinnedMesh is re-bound to the cloned bones.
  // a glb's animation clips by its loaded scene (not in userData: Object3D.clone deep-copies userData through JSON)
  const gltfAnims = new WeakMap();
  function cloneSkinned(source) {
    const srcOf = new Map(), cloneOf = new Map();
    const copy = source.clone(true);
    (function walk(a, b) {
      srcOf.set(b, a); cloneOf.set(a, b);
      for (let i = 0; i < a.children.length; i++) walk(a.children[i], b.children[i]);
    })(source, copy);
    copy.traverse((node) => {
      if (!node.isSkinnedMesh) return;
      const src = srcOf.get(node);
      const sk = src.skeleton.clone();
      sk.bones = src.skeleton.bones.map((bone) => cloneOf.get(bone));
      node.bindMatrix.copy(src.bindMatrix);
      node.bind(sk, node.bindMatrix);
      node.frustumCulled = false;            // skinned bounds follow the bind pose, not the posed fingers
    });
    return copy;
  }

  function normalizeModel(baseScene, opts) {
    if (!baseScene) return null;
    const THREE = getTHREE();
    const o = opts || {};
    const clone = o.clone === false ? baseScene : cloneSkinned(baseScene);
    clone.traverse((obj) => {
      if (!obj.isMesh) return;
      obj.castShadow = o.castShadow !== false;
      obj.receiveShadow = o.receiveShadow !== false;
      const fixMat = (m) => {
        if (!m) return m;
        if (m.isMeshBasicMaterial && o.convertBasic !== false) {
          return new THREE.MeshStandardMaterial({
            color: m.color ? m.color.clone() : new THREE.Color(0xffffff),
            map: m.map || null,
            roughness: o.roughness != null ? o.roughness : 0.58,
            metalness: o.metalness != null ? o.metalness : 0.35,
          });
        }
        const cm = m.clone();
        if (o.metalness != null && 'metalness' in cm) cm.metalness = o.metalness;
        if (o.roughness != null && 'roughness' in cm) cm.roughness = o.roughness;
        return cm;
      };
      if (Array.isArray(obj.material)) obj.material = obj.material.map(fixMat);
      else obj.material = fixMat(obj.material);
    });

    clone.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(clone);
    const sz = new THREE.Vector3();
    const ctr = new THREE.Vector3();
    box.getSize(sz);
    box.getCenter(ctr);

    const wrapper = new THREE.Group();
    if (o.name) wrapper.name = String(o.name);
    clone.position.x -= ctr.x;
    clone.position.z -= ctr.z;
    clone.position.y -= (o.alignBottomY !== false) ? box.min.y : ctr.y;
    wrapper.add(clone);

    let sc = 1.0;
    if (o.targetHeight && sz.y > 1e-6) sc = o.targetHeight / sz.y;
    else if (o.targetWidth && sz.x > 1e-6) sc = o.targetWidth / sz.x;
    else if (o.targetDepth && sz.z > 1e-6) sc = o.targetDepth / sz.z;
    else if (o.targetMaxDim) {
      const md = Math.max(sz.x, sz.y, sz.z);
      if (md > 1e-6) sc = o.targetMaxDim / md;
    }
    if (o.scale != null) sc *= o.scale;
    wrapper.scale.setScalar(sc);
    wrapper.userData.rawSize = [sz.x, sz.y, sz.z];
    wrapper.userData.appliedScale = sc;
    // the file's animation clips (e.g. a posed hand's finger taps), for a THREE.AnimationMixer on wrapper; drive it as a
    // pure function of time: mixer.setTime(t) every subframe, never mixer.update(dt)
    wrapper.userData.animations = gltfAnims.get(baseScene) || [];
    // bones by name, for posing joint by joint (bones['index_02_r'].rotation.x = ...)
    const bones = {};
    clone.traverse((obj) => { if (obj.isBone && obj.name) bones[obj.name] = obj; });
    wrapper.userData.bones = bones;
    return wrapper;
  }

  function loadModel(url, opts) {
    if (!url) return Promise.resolve(null);
    const GLTFLoader = pickAddon('GLTFLoader');
    if (!GLTFLoader) return Promise.resolve(null);

    let baseP = modelPromises[url];
    if (!baseP) {
      const loader = new GLTFLoader();
      baseP = new Promise((resolve) => {
        loader.load(
          url,
          (gltf) => {
            gltfAnims.set(gltf.scene, gltf.animations || []);
            modelCache[url] = gltf.scene;
            resolve(gltf.scene);
          },
          undefined,
          (err) => {
            console.warn('film3d.js: loadModel failed', url, err);
            resolve(null);
          }
        );
      });
      modelPromises[url] = baseP;
      if (root.T3 && typeof root.T3.hold === 'function') root.T3.hold(baseP);
    }

    const p = baseP.then((baseScene) => (baseScene ? normalizeModel(baseScene, opts) : null));
    if (root.T3 && typeof root.T3.hold === 'function') root.T3.hold(p);
    return p;
  }

  // ---- Shader precompilation & card3d helper ----
  function compile(scene, camera) {
    if (!scene || !camera || compiledScenes.has(scene)) return;
    try {
      const r = getRenderer();
      r.compile(scene, camera);
      compiledScenes.add(scene);
    } catch (e) {
      console.warn('film3d.js: renderer.compile warning', e);
    }
  }

  function createCard3d() {
    if (!root.T3 || !root.T3.three || !root.T3.three.card3d) {
      throw new Error('film3d.js: T3.three.card3d not loaded (include lib/card3d.js)');
    }
    const r = getRenderer();
    const sz = getSize();
    return root.T3.three.card3d.create({
      renderer: r,
      width: sz.width,
      height: sz.height,
    });
  }

  // ---- Standalone fallback stage-bloom lock (used only if lib/motion/three_post.js is not loaded) ----
  function lockBloomStandalone(THREE, bloomPass, stageW, stageH) {
    const origSetSize = bloomPass.setSize.bind(bloomPass);
    const origRender = bloomPass.render;
    const state = { areaRT: null, areaMat: null, dirX: new THREE.Vector2(1, 0), dirY: new THREE.Vector2(0, 1) };

    if (bloomPass.resolution && typeof bloomPass.resolution.set === 'function') {
      bloomPass.resolution.set(stageW, stageH);
    }
    origSetSize(stageW, stageH);
    bloomPass.setSize = function lockedNoop() {};
    bloomPass.userData = Object.assign(bloomPass.userData || {}, {
      stageLocked: true, stageW, stageH, areaPrepass: true,
    });

    bloomPass.render = function film3dStageBloomRender(renderer, writeBuffer, readBuffer, deltaTime, maskActive) {
      const srcW = readBuffer && readBuffer.width ? Math.floor(readBuffer.width) : stageW;
      const srcH = readBuffer && readBuffer.height ? Math.floor(readBuffer.height) : stageH;
      if (!readBuffer || !readBuffer.texture || (srcW <= stageW && srcH <= stageH)) {
        return origRender.call(this, renderer, writeBuffer, readBuffer, deltaTime, maskActive);
      }
      if (!state.areaMat) {
        state.areaMat = new THREE.ShaderMaterial({
          uniforms: {
            tSrc: { value: null },
            uSrcSize: { value: new THREE.Vector2(srcW, srcH) },
            uDstSize: { value: new THREE.Vector2(stageW, stageH) },
          },
          vertexShader: AREA_VS,
          fragmentShader: AREA_FS,
          depthTest: false,
          depthWrite: false,
          transparent: false,
          blending: THREE.NoBlending,
          toneMapped: false,
        });
      }
      if (!state.areaRT) {
        const fType = (renderer.capabilities && renderer.capabilities.isWebGL2 && THREE.HalfFloatType)
          ? THREE.HalfFloatType
          : THREE.UnsignedByteType;
        state.areaRT = new THREE.WebGLRenderTarget(stageW, stageH, {
          type: fType,
          minFilter: THREE.LinearFilter,
          magFilter: THREE.LinearFilter,
          depthBuffer: false,
          stencilBuffer: false,
        });
        state.areaRT.texture.generateMipmaps = false;
      }

      renderer.getClearColor(this._oldClearColor);
      this._oldClearAlpha = renderer.getClearAlpha();
      const oldAutoClear = renderer.autoClear;
      renderer.autoClear = false;
      renderer.setClearColor(this.clearColor, 0);
      if (maskActive) renderer.state.buffers.stencil.setTest(false);

      if (this.renderToScreen) {
        this._fsQuad.material = this._basic;
        this._basic.map = readBuffer.texture;
        renderer.setRenderTarget(null);
        renderer.clear();
        this._fsQuad.render(renderer);
      }

      state.areaMat.uniforms.tSrc.value = readBuffer.texture;
      state.areaMat.uniforms.uSrcSize.value.set(srcW, srcH);
      state.areaMat.uniforms.uDstSize.value.set(stageW, stageH);
      this._fsQuad.material = state.areaMat;
      renderer.setRenderTarget(state.areaRT);
      renderer.clear();
      this._fsQuad.render(renderer);

      this.highPassUniforms['tDiffuse'].value = state.areaRT.texture;
      this.highPassUniforms['luminosityThreshold'].value = this.threshold;
      this._fsQuad.material = this.materialHighPassFilter;
      renderer.setRenderTarget(this.renderTargetBright);
      renderer.clear();
      this._fsQuad.render(renderer);

      let inputRT = this.renderTargetBright;
      for (let i = 0; i < this.nMips; i++) {
        const bm = this.separableBlurMaterials[i];
        this._fsQuad.material = bm;
        bm.uniforms['colorTexture'].value = inputRT.texture;
        bm.uniforms['direction'].value = state.dirX;
        renderer.setRenderTarget(this.renderTargetsHorizontal[i]);
        renderer.clear();
        this._fsQuad.render(renderer);

        bm.uniforms['colorTexture'].value = this.renderTargetsHorizontal[i].texture;
        bm.uniforms['direction'].value = state.dirY;
        renderer.setRenderTarget(this.renderTargetsVertical[i]);
        renderer.clear();
        this._fsQuad.render(renderer);
        inputRT = this.renderTargetsVertical[i];
      }

      this._fsQuad.material = this.compositeMaterial;
      this.compositeMaterial.uniforms['bloomStrength'].value = this.strength;
      this.compositeMaterial.uniforms['bloomRadius'].value = this.radius;
      this.compositeMaterial.uniforms['bloomTintColors'].value = this.bloomTintColors;
      renderer.setRenderTarget(this.renderTargetsHorizontal[0]);
      renderer.clear();
      this._fsQuad.render(renderer);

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

    return bloomPass;
  }

  // ---- Lazy Route A HDR postprocessing pipeline ----
  function getPipe() {
    if (pipe) return pipe;
    const THREE = getTHREE();
    const EffectComposer = pickAddon('EffectComposer');
    const RenderPass = pickAddon('RenderPass');
    const GTAOPass = pickAddon('GTAOPass');
    const UnrealBloomPass = pickAddon('UnrealBloomPass');
    const OutputPass = pickAddon('OutputPass');
    const ShaderPass = pickAddon('ShaderPass');
    if (!EffectComposer || !RenderPass || !GTAOPass || !UnrealBloomPass || !OutputPass) {
      return null;
    }

    const r = getRenderer();
    const sz = getSize();
    const W = sz.width;
    const H = sz.height;
    const dummyScene = new THREE.Scene();
    const dummyCam = new THREE.PerspectiveCamera(45, W / H, 0.1, 100);

    // Linear HDR composer (HalfFloat, 4x MSAA) at exact physical dimensions (W x H).
    // Lock composer._pixelRatio = 1 because rt is already sized in physical pixels (avoids RS^2 double scaling in addPass).
    const rt = new THREE.WebGLRenderTarget(W, H, {
      type: THREE.HalfFloatType,
      samples: 4,
    });
    const composer = new EffectComposer(r, rt);
    composer._pixelRatio = 1;
    composer._width = W;
    composer._height = H;
    composer.renderToScreen = false;

    const renderPass = new RenderPass(dummyScene, dummyCam);
    renderPass.clear = true;
    renderPass.clearAlpha = 0;
    composer.addPass(renderPass);

    const gtaoPass = new GTAOPass(dummyScene, dummyCam, W, H);
    gtaoPass.output = GTAOPass.OUTPUT.Default;
    // Exclude card3d contact-shadow decals & opt-out decals from GTAO opaque depth/normal override pass
    const origGtaoOverrideVis = gtaoPass._overrideVisibility.bind(gtaoPass);
    gtaoPass._overrideVisibility = function () {
      origGtaoOverrideVis();
      const cache = this._visibilityCache;
      this.scene.traverse(function (object) {
        if (object.visible && object.userData && (object.userData.__card3dSkip || object.userData.__gtaoSkip)) {
          object.visible = false;
          cache.push(object);
        }
      });
    };
    composer.addPass(gtaoPass);

    // Optional C1 rational highlight soft knee (OFF by default; enabled only when opts.softKnee is explicitly requested)
    let softKneePass = null;
    if (ShaderPass) {
      if (root.T3 && root.T3.fx && root.T3.fx.softKnee && typeof root.T3.fx.softKnee.createPass === 'function') {
        softKneePass = root.T3.fx.softKnee.createPass(ShaderPass, {
          start: FALLBACK_KNEE_DEFAULTS.start,
          cap: FALLBACK_KNEE_DEFAULTS.cap,
          enabled: false,
        });
      } else {
        softKneePass = new ShaderPass({
          name: 'T3Film3dSoftKneeShader',
          uniforms: {
            tDiffuse: { value: null },
            uStart: { value: FALLBACK_KNEE_DEFAULTS.start },
            uCap: { value: FALLBACK_KNEE_DEFAULTS.cap },
            uEnabled: { value: 0.0 },
          },
          vertexShader: AREA_VS,
          fragmentShader: FALLBACK_KNEE_FS,
        });
      }
      softKneePass.enabled = false;
      composer.addPass(softKneePass);
    }

    // Stage-locked UnrealBloomPass (1920x1080 pyramid + area-average prepass at RS > 1; zero overhead at RS = 1)
    let bloomPass;
    if (root.T3 && root.T3.fx && root.T3.fx.stageBloom && typeof root.T3.fx.stageBloom.create === 'function') {
      bloomPass = root.T3.fx.stageBloom.create(UnrealBloomPass, {
        stageW: STAGE_W,
        stageH: STAGE_H,
        strength: 0.55,
        radius: 0.35,
        threshold: 0.82,
      });
    } else {
      bloomPass = new UnrealBloomPass(new THREE.Vector2(STAGE_W, STAGE_H), 0.55, 0.35, 0.82);
      lockBloomStandalone(THREE, bloomPass, STAGE_W, STAGE_H);
    }
    bloomPass.renderToScreen = false;
    composer.addPass(bloomPass);

    // OutputPass applies AgX tone mapping + sRGB encoding ONCE after linear HDR accumulation
    const outputPass = new OutputPass();
    outputPass.renderToScreen = true;

    // Ping-pong linear HDR accumulation render targets
    const accOpts = {
      type: THREE.HalfFloatType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    const accA = new THREE.WebGLRenderTarget(W, H, accOpts);
    const accB = new THREE.WebGLRenderTarget(W, H, accOpts);

    // Display-space RTs used when card3d or opts.finishPass composites over the OutputPass result
    const dispOpts = {
      type: THREE.UnsignedByteType,
      minFilter: THREE.LinearFilter,
      magFilter: THREE.LinearFilter,
      depthBuffer: false,
      stencilBuffer: false,
    };
    const dispRT = new THREE.WebGLRenderTarget(W, H, dispOpts);
    const finishInRT = new THREE.WebGLRenderTarget(W, H, dispOpts);

    const accMat = new THREE.ShaderMaterial({
      uniforms: {
        tPrev: { value: null },
        tCurr: { value: null },
        uWeight: { value: 1.0 },
      },
      vertexShader: 'varying vec2 vUv; void main() { vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }',
      fragmentShader: [
        'uniform sampler2D tPrev;',
        'uniform sampler2D tCurr;',
        'uniform float uWeight;',
        'varying vec2 vUv;',
        'void main() {',
        '  vec4 curr = texture2D(tCurr, vUv);',
        '  if (uWeight >= 0.999) {',
        '    gl_FragColor = curr;',
        '  } else {',
        '    vec4 prev = texture2D(tPrev, vUv);',
        '    gl_FragColor = mix(prev, curr, uWeight);',
        '  }',
        '}',
      ].join('\n'),
      depthTest: false,
      depthWrite: false,
    });
    const quadScene = new THREE.Scene();
    const quadCam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
    quadScene.add(new THREE.Mesh(new THREE.PlaneGeometry(2, 2), accMat));

    pipe = {
      W, H,
      composer, renderPass, gtaoPass, softKneePass, bloomPass, outputPass,
      accA, accB, dispRT, finishInRT,
      accMat, quadScene, quadCam,
      lastGtaoKey: '',
      tmpClearColor: new THREE.Color(),
      tmpBasePos: new THREE.Vector3(),
      tmpBaseQuat: new THREE.Quaternion(),
      tmpBaseUp: new THREE.Vector3(),
      tmpRight: new THREE.Vector3(),
      tmpUp: new THREE.Vector3(),
      tmpFwd: new THREE.Vector3(),
      tmpFocus: new THREE.Vector3(),
    };
    return pipe;
  }

  // ---- Stats ----
  const statsState = {
    mode: currentMode,
    totalFrames: 0,
    totalMs: 0,
    maxMs: 0,
    perShot: Object.create(null),
  };

  function recordTiming(ms, shotTag, mode) {
    statsState.mode = mode;
    statsState.totalFrames++;
    statsState.totalMs += ms;
    if (ms > statsState.maxMs) statsState.maxMs = ms;
    if (shotTag) {
      const st = statsState.perShot[shotTag] || (statsState.perShot[shotTag] = { n: 0, ms: 0, max: 0 });
      st.n++;
      st.ms += ms;
      if (ms > st.max) st.max = ms;
    }
  }

  function getStats() {
    const sz = getSize();
    const out = {
      res: `${sz.width}x${sz.height}`,
      stageRes: `${STAGE_W}x${STAGE_H}`,
      rs: sz.rs,
      mode: statsState.mode,
      contextLost: contextLostCount,
      totalFrames: statsState.totalFrames,
      avgMs: statsState.totalFrames ? +(statsState.totalMs / statsState.totalFrames).toFixed(1) : 0,
      maxMs: +statsState.maxMs.toFixed(1),
      perShot: {},
    };
    for (const k of Object.keys(statsState.perShot)) {
      const v = statsState.perShot[k];
      out.perShot[k] = { n: v.n, avgMs: +(v.ms / v.n).toFixed(1), maxMs: +v.max.toFixed(1) };
    }
    return out;
  }

  function resetStats() {
    statsState.totalFrames = 0;
    statsState.totalMs = 0;
    statsState.maxMs = 0;
    statsState.perShot = Object.create(null);
  }

  // ---- 2D display-space radial vignette (neutral black default; CTM-safe under T3.RS) ----
  function applyVignette(ctx, cornerRatio, opts) {
    if (!ctx || cornerRatio == null || cornerRatio === false || cornerRatio >= 0.999) return;
    const o = opts || {};
    const c = Math.max(0.05, Math.min(0.99, Number(cornerRatio)));
    const edgeAlpha = 1.0 - c;
    const col = Array.isArray(o.color) && o.color.length >= 3 ? o.color : [0, 0, 0];
    const edgeCol = Array.isArray(o.edgeColor) && o.edgeColor.length >= 3 ? o.edgeColor : col;
    const rMax = Math.hypot(STAGE_W * 0.5, STAGE_H * 0.5);
    const sx = (ctx.canvas && ctx.canvas.width) ? (ctx.canvas.width / STAGE_W) : getRs();
    const sy = (ctx.canvas && ctx.canvas.height) ? (ctx.canvas.height / STAGE_H) : getRs();
    ctx.save();
    ctx.setTransform(sx, 0, 0, sy, 0, 0);
    const vg = ctx.createRadialGradient(STAGE_W * 0.5, STAGE_H * 0.5, rMax * 0.30, STAGE_W * 0.5, STAGE_H * 0.5, rMax);
    vg.addColorStop(0.0, `rgba(${col[0]},${col[1]},${col[2]},0)`);
    vg.addColorStop(0.62, `rgba(${col[0]},${col[1]},${col[2]},${(edgeAlpha * 0.36).toFixed(4)})`);
    vg.addColorStop(1.0, `rgba(${edgeCol[0]},${edgeCol[1]},${edgeCol[2]},${edgeAlpha.toFixed(4)})`);
    ctx.fillStyle = vg;
    ctx.fillRect(0, 0, STAGE_W, STAGE_H);
    ctx.restore();
  }

  // ---- CTM-safe 2D canvas blit (works identically at RS = 1 and RS > 1 without mutating caller CTM) ----
  function blitTo2D(ctx, srcCanvas) {
    if (!ctx || !srcCanvas) return;
    const cw = ctx.canvas ? ctx.canvas.width : STAGE_W;
    const ch = ctx.canvas ? ctx.canvas.height : STAGE_H;
    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.drawImage(srcCanvas, 0, 0, cw, ch);
    ctx.restore();
  }

  // ---- Clay-light debug override ----
  let clayEnabled = queryParam('clay') === '1';
  let clayMatFront = null;
  let clayMatDouble = null;

  function setClay(flag) {
    clayEnabled = !!flag;
    return clayEnabled;
  }

  function getClay() {
    return !!clayEnabled;
  }

  function applyClayOverride(scene) {
    const THREE = getTHREE();
    if (!clayMatFront) {
      clayMatFront = new THREE.MeshStandardMaterial({ color: 0x808080, roughness: 0.72, metalness: 0.0, envMapIntensity: 0.35 });
      clayMatDouble = new THREE.MeshStandardMaterial({ color: 0x808080, roughness: 0.72, metalness: 0.0, envMapIntensity: 0.35, side: THREE.DoubleSide });
    }
    const saved = [];
    scene.traverse((obj) => {
      if (!obj.isMesh || !obj.material) return;
      if (obj.userData && (obj.userData.isLightSource || obj.userData.keepInClay)) return;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      const isPureLightOrFog = mats.every((m) =>
        !m ||
        m.blending === THREE.AdditiveBlending ||
        (m.transparent && m.opacity < 0.35 && !m.transmission) ||
        (m.emissiveIntensity != null && m.emissiveIntensity >= 1.8)
      );
      if (isPureLightOrFog) return;
      const isDouble = mats.some((m) => m && m.side === THREE.DoubleSide);
      saved.push({ obj, material: obj.material, instanceColor: obj.isInstancedMesh ? obj.instanceColor : undefined });
      obj.material = isDouble ? clayMatDouble : clayMatFront;
      if (obj.isInstancedMesh && obj.instanceColor) obj.instanceColor = null;
    });
    return saved;
  }

  function restoreClayOverride(saved) {
    if (!saved) return;
    for (let i = 0; i < saved.length; i++) {
      const s = saved[i];
      s.obj.material = s.material;
      if (s.instanceColor !== undefined) s.obj.instanceColor = s.instanceColor;
    }
  }

  // ---- Resolve optional shot range [f0, f1] for subframe clamping ----
  function resolveRange(o) {
    if (Array.isArray(o.shotRange) && o.shotRange.length >= 2) {
      return [o.shotRange[0], o.shotRange[1]];
    }
    if (o.f0 != null && o.f1 != null) {
      return [o.f0, o.f1];
    }
    return null;
  }

  // ---- Main deterministic Route A render entry ----
  function render(ctx, scene, camera, opts) {
    const t0 = typeof performance !== 'undefined' ? performance.now() : 0;
    const THREE = getTHREE();
    const r = getRenderer();
    const o = opts || {};
    const mode = o.mode != null ? normalizeMode(o.mode) : currentMode;
    const isPreview = mode === 'preview';
    const dtFixed = 1 / getFps();
    const curRs = getRs();

    const wantClay = !!(o.clayLight || getClay());
    const claySaved = wantClay ? applyClayOverride(scene) : null;
    try {
      // Three.js r187 metallic PBR envMap guard
      if (o.autoMetalEnvMap !== false) {
        const envForMetal = scene.environment || getRoomEnv();
        const envKey = envForMetal ? envForMetal.uuid : '';
        if (envForMetal && scene.userData.__film3dMetalEnvKey !== envKey) {
          applyMetalEnvMap(scene, envForMetal, { minMetalness: 0.30 });
          scene.userData.__film3dMetalEnvKey = envKey;
        }
      }
      compile(scene, camera);

      const clearCol = o.clearColor != null ? o.clearColor : 0x000000;
      const clearAlpha = o.clearAlpha != null ? o.clearAlpha : 0;
      const baseFrame = o.frame != null ? o.frame : 0;
      const range = resolveRange(o);
      const hasFinishFn = !wantClay && typeof o.finishPass === 'function';
      const vignetteOpts = o.vignetteColor ? { color: o.vignetteColor } : undefined;

      // Fast 1-subframe path when explicitly requested in preview mode (fastPreview) or clay preview
      if (isPreview && (o.fastPreview === true || wantClay)) {
        const p = getPipe();
        r.shadowMap.enabled = o.previewShadows === true || o.animaticShadows === true;
        r.toneMapping = o.toneMapping != null ? o.toneMapping : THREE.AgXToneMapping;
        r.toneMappingExposure = o.exposure != null ? o.exposure : 1.0;
        r.setClearColor(clearCol, clearAlpha);

        const sf0 = range ? clampSubframe(baseFrame, range[0], range[1]) : baseFrame;
        if (o.onSubframe) o.onSubframe(sf0, 0);
        camera.clearViewOffset();
        camera.updateMatrixWorld(true);

        if (p && !wantClay) {
          p.renderPass.scene = scene;
          p.renderPass.camera = camera;
          p.tmpClearColor.set(clearCol);
          p.renderPass.clearColor = p.tmpClearColor;
          p.renderPass.clearAlpha = clearAlpha;
          p.gtaoPass.enabled = false;
          if (p.softKneePass) p.softKneePass.enabled = false;
          p.bloomPass.enabled = false;
          p.composer.render(dtFixed);
          if (o.card3d) {
            p.outputPass.renderToScreen = false;
            p.outputPass.render(r, p.dispRT, p.composer.readBuffer);
            o.card3d.accumulateSubframe(scene, camera, 0, 1, {});
            o.card3d.composite({ sceneDisplayRT: p.dispRT, targetRT: null });
          } else {
            p.outputPass.renderToScreen = true;
            p.outputPass.render(r, null, p.composer.readBuffer);
          }
          r.setRenderTarget(null);
          blitTo2D(ctx, r.domElement);
          if (o.vignetteCorner) applyVignette(ctx, o.vignetteCorner, vignetteOpts);
          recordTiming((typeof performance !== 'undefined' ? performance.now() : 0) - t0, o.shotTag, mode);
          return;
        }

        r.setRenderTarget(null);
        r.clear(true, true, true);
        r.render(scene, camera);
        blitTo2D(ctx, r.domElement);
        if (o.vignetteCorner && !wantClay) applyVignette(ctx, o.vignetteCorner, vignetteOpts);
        recordTiming((typeof performance !== 'undefined' ? performance.now() : 0) - t0, o.shotTag, mode);
        return;
      }

      // ---- UNIFIED LINEAR-HDR MULTI-SUBFRAME ROUTE A PIPELINE ----
      const p = getPipe();
      r.shadowMap.enabled = o.shadows !== false;
      r.toneMapping = o.toneMapping != null ? o.toneMapping : THREE.AgXToneMapping;
      r.toneMappingExposure = o.exposure != null ? o.exposure : 1.0;
      r.setClearColor(clearCol, clearAlpha);

      if (!p) {
        r.setRenderTarget(null);
        r.render(scene, camera);
        blitTo2D(ctx, r.domElement);
        if (o.vignetteCorner) applyVignette(ctx, o.vignetteCorner, vignetteOpts);
        recordTiming((typeof performance !== 'undefined' ? performance.now() : 0) - t0, o.shotTag, mode);
        return;
      }

      const W = p.W, H = p.H;
      p.renderPass.scene = scene;
      p.renderPass.camera = camera;
      p.tmpClearColor.set(clearCol);
      p.renderPass.clearColor = p.tmpClearColor;
      p.renderPass.clearAlpha = clearAlpha;

      // 1. Fixed-seed GTAO (final mode only)
      if (!isPreview && o.gtao) {
        p.gtaoPass.enabled = true;
        p.gtaoPass.scene = scene;
        p.gtaoPass.camera = camera;
        p.gtaoPass.blendIntensity = o.gtao.blendIntensity != null ? o.gtao.blendIntensity : 1.0;
        const rad = o.gtao.radius != null ? o.gtao.radius : 0.4;
        const gtaoParams = {
          radius: rad,
          distanceExponent: o.gtao.distanceExponent != null ? o.gtao.distanceExponent : 1.8,
          thickness: o.gtao.thickness != null ? o.gtao.thickness : Math.max(0.004, rad * 1.5),
          scale: o.gtao.scale != null ? o.gtao.scale : 1.35,
          samples: o.gtao.samples != null ? o.gtao.samples : 16,
          distanceFallOff: o.gtao.distanceFallOff != null ? o.gtao.distanceFallOff : 0.9,
        };
        const gKey = `${gtaoParams.radius}|${gtaoParams.distanceExponent}|${gtaoParams.thickness}|${gtaoParams.scale}|${gtaoParams.samples}|${gtaoParams.distanceFallOff}`;
        if (gKey !== p.lastGtaoKey) {
          p.gtaoPass.updateGtaoMaterial(gtaoParams);
          p.gtaoPass.updatePdMaterial({
            lumaPhi: 8, depthPhi: 2, normalPhi: 3, radius: 4, rings: 2, samples: 12,
          });
          p.lastGtaoKey = gKey;
        }
      } else {
        p.gtaoPass.enabled = false;
      }

      // 2. Optional C1 Soft-Knee Pass (STRICTLY OFF by default; enabled only when opts.softKnee is truthy)
      if (p.softKneePass) {
        const skOpt = o.softKnee;
        const skOn = !wantClay && (
          skOpt === true ||
          (typeof skOpt === 'object' && skOpt !== null && skOpt.enabled !== false)
        );
        if (skOn) {
          const skObj = (typeof skOpt === 'object' && skOpt) ? skOpt : {};
          p.softKneePass.enabled = true;
          p.softKneePass.uniforms.uStart.value = skObj.start != null ? +skObj.start : FALLBACK_KNEE_DEFAULTS.start;
          p.softKneePass.uniforms.uCap.value = skObj.cap != null ? +skObj.cap : FALLBACK_KNEE_DEFAULTS.cap;
          p.softKneePass.uniforms.uEnabled.value = 1.0;
        } else {
          p.softKneePass.enabled = false;
          p.softKneePass.uniforms.uEnabled.value = 0.0;
        }
      }

      // 3. Stage-locked UnrealBloomPass (1920x1080 pyramid + area-average prepass at RS > 1)
      const effBloom = (o.bloom && typeof o.bloom === 'object' && o.bloom.strength > 0.001)
        ? o.bloom
        : (o.bloom === false || o.bloom === null ? null : FALLBACK_BLOOM_DEFAULTS);
      if (!wantClay && effBloom && effBloom.strength > 0.001) {
        p.bloomPass.enabled = true;
        p.bloomPass.strength = effBloom.strength;
        p.bloomPass.radius = effBloom.radius != null ? effBloom.radius : 0.35;
        p.bloomPass.threshold = effBloom.threshold != null ? effBloom.threshold : 0.82;
      } else {
        p.bloomPass.enabled = false;
      }

      // 4. Deterministic N-subframe linear HDR accumulation (AA + thin-lens DOF + 180-deg shutter)
      const reqSub = o.subframes != null ? Math.floor(o.subframes) : (isPreview ? 8 : 16);
      const subframes = isPreview ? Math.max(1, Math.min(12, reqSub)) : Math.max(1, reqSub);
      const shutter = o.shutter != null ? o.shutter : 0.50;
      const frameSeed = Math.round(baseFrame * 100) + 1;
      const dof = (o.dof && o.dof.aperture > 1e-6) ? o.dof : null;
      const card3d = o.card3d || null;

      const permT = subframes > 1 ? makePerm(subframes, frameSeed * 193 + 17) : null;
      const permAA = subframes > 1 ? makePerm(subframes, frameSeed * 389 + 53) : null;
      const permDOF = subframes > 1 ? makePerm(subframes, frameSeed * 769 + 97) : null;
      const aaOffX = hash01(frameSeed, 11);
      const aaOffY = hash01(frameSeed, 23);
      const dofOffU = hash01(frameSeed, 37);
      const dofOffV = hash01(frameSeed, 59);

// Zero-mean sample sets: a finite R2 set has a non-zero centroid, which shifts the
      // blurred image by centroid x CoC (1.7 px at N 48 vs 96 on a 30 px CoC) and the time blur
      // by up to 0.5 / N of the shutter. Subtracting each set's mean keeps every N centred on
      // the pinhole image and on the frame time, so N vs 2N differ only by sampling noise.
      let dofMX = 0, dofMY = 0, aaMX = 0, aaMY = 0, dtMean = 0;
      if (subframes > 1) {
        for (let s = 0; s < subframes; s++) {
          if (dof) {
            const kD = permDOF[s] + 1;
            const d = concentricDisk((dofOffU + kD * R2_A1) % 1, (dofOffV + kD * R2_A2) % 1);
            dofMX += d[0]; dofMY += d[1];
          }
          const kA = permAA[s] + 1;
          aaMX += ((aaOffX + kA * R2_A1) % 1) - 0.5;
          aaMY += ((aaOffY + kA * R2_A2) % 1) - 0.5;
          dtMean += ((permT[s] + hash01(frameSeed * 31 + s, 71)) / subframes - 0.5) * shutter;
        }
        dofMX /= subframes; dofMY /= subframes; aaMX /= subframes; aaMY /= subframes; dtMean /= subframes;
      }

      let readAcc = p.accA;
      let writeAcc = p.accB;

      for (let s = 0; s < subframes; s++) {
        let dtSub = 0.0;
        if (subframes > 1) {
          const stratum = permT[s];
          const uT = hash01(frameSeed * 31 + s, 71);
          dtSub = ((stratum + uT) / subframes - 0.5) * shutter - dtMean;
        }
        const rawSubFrame = baseFrame + dtSub;
        const subFrame = range ? clampSubframe(rawSubFrame, range[0], range[1]) : rawSubFrame;
        if (o.onSubframe) {
          o.onSubframe(subFrame, s);
        }

        camera.updateMatrixWorld(true);
        p.tmpBasePos.copy(camera.position);
        p.tmpBaseQuat.copy(camera.quaternion);
        p.tmpBaseUp.copy(camera.up);

        // Thin-lens physical DOF via decorrelated R2 + Shirley-Chiu concentric disk
        if (dof && subframes > 1) {
          const fDist = Math.max(0.01, dof.focusDist);
          p.tmpRight.set(1, 0, 0).applyQuaternion(p.tmpBaseQuat);
          p.tmpUp.set(0, 1, 0).applyQuaternion(p.tmpBaseQuat);
          p.tmpFwd.set(0, 0, -1).applyQuaternion(p.tmpBaseQuat);
          p.tmpFocus.copy(p.tmpBasePos).addScaledVector(p.tmpFwd, fDist);
          const kD = permDOF[s] + 1;
          const u1 = (dofOffU + kD * R2_A1) % 1;
          const u2 = (dofOffV + kD * R2_A2) % 1;
          const [dx0, dy0] = concentricDisk(u1, u2);
          const dx = dx0 - dofMX, dy = dy0 - dofMY;
          camera.up.copy(p.tmpUp);
          camera.position.copy(p.tmpBasePos)
            .addScaledVector(p.tmpRight, dx * dof.aperture)
            .addScaledVector(p.tmpUp, dy * dof.aperture);
          camera.lookAt(p.tmpFocus);
        }

        // Decorrelated R2 subpixel AA jitter
        if (subframes > 1) {
          const kA = permAA[s] + 1;
          const jx = ((aaOffX + kA * R2_A1) % 1) - 0.5 - aaMX;
          const jy = ((aaOffY + kA * R2_A2) % 1) - 0.5 - aaMY;
          camera.setViewOffset(W, H, jx, jy, W, H);
        }
        camera.updateMatrixWorld(true);

        // Explicit fixed time step 1 / (T3.FPS || 24)
        p.composer.render(dtFixed);

        if (card3d) {
          card3d.accumulateSubframe(scene, camera, s, subframes, { sceneRT: p.composer.readBuffer });
        }

        // Linear HDR GPU running-average accumulation (s = 0 overwrites directly: order-independent)
        p.accMat.uniforms.tPrev.value = readAcc.texture;
        p.accMat.uniforms.tCurr.value = p.composer.readBuffer.texture;
        p.accMat.uniforms.uWeight.value = 1.0 / (s + 1);
        r.setRenderTarget(writeAcc);
        r.render(p.quadScene, p.quadCam);

        const sw = readAcc;
        readAcc = writeAcc;
        writeAcc = sw;

        // Restore clean camera pose
        camera.position.copy(p.tmpBasePos);
        camera.quaternion.copy(p.tmpBaseQuat);
        camera.up.copy(p.tmpBaseUp);
        camera.clearViewOffset();
      }

      // 5. OutputPass (AgX + sRGB) ONCE -> optional card3d -> optional custom finishPass
      let finishAppliedFinal = false;
      const finishInfo = {
        width: W,
        height: H,
        stageWidth: STAGE_W,
        stageHeight: STAGE_H,
        rs: curRs,
        frame: baseFrame,
        quadCam: p.quadCam,
        mode,
      };
      if (card3d) {
        p.outputPass.renderToScreen = false;
        p.outputPass.render(r, p.dispRT, readAcc);
        if (hasFinishFn) {
          card3d.composite({ sceneDisplayRT: p.dispRT, targetRT: p.finishInRT });
          finishAppliedFinal = o.finishPass(r, p.finishInRT, null, finishInfo) !== false;
          if (!finishAppliedFinal) {
            card3d.composite({ sceneDisplayRT: p.dispRT, targetRT: null });
          }
        } else {
          card3d.composite({ sceneDisplayRT: p.dispRT, targetRT: null });
        }
      } else if (hasFinishFn) {
        p.outputPass.renderToScreen = false;
        p.outputPass.render(r, p.finishInRT, readAcc);
        finishAppliedFinal = o.finishPass(r, p.finishInRT, null, finishInfo) !== false;
        if (!finishAppliedFinal) {
          p.outputPass.renderToScreen = true;
          p.outputPass.render(r, null, readAcc);
        }
      } else {
        p.outputPass.renderToScreen = true;
        p.outputPass.render(r, null, readAcc);
      }
      r.setRenderTarget(null);

      // 6. CTM-safe blit onto 2D canvas
      blitTo2D(ctx, r.domElement);

      // 7. Optional 2D fallback radial vignette if finishPass did not run
      if (!finishAppliedFinal && !wantClay && o.vignetteCorner) {
        applyVignette(ctx, o.vignetteCorner, vignetteOpts);
      }

      recordTiming((typeof performance !== 'undefined' ? performance.now() : 0) - t0, o.shotTag, mode);
    } finally {
      if (claySaved) restoreClayOverride(claySaved);
    }
  }

  const T3 = (root.T3 = root.T3 || {});
  T3.film3d = {
    renderer: getRenderer,
    size: getSize,
    rs: getRs,
    clampSubframe,
    render,
    setMode,
    getMode,
    roomEnv: getRoomEnv,
    loadHDRI: loadHDRIEnv,
    applyMetalEnvMap,
    compile,
    createCard3d,
    setClay,
    getClay,
    vignette: applyVignette,
    normalizeModel,
    cloneSkinned,
    loadModel,
    stats: getStats,
    resetStats,
    _pipe: () => pipe,
  };
})(typeof window !== 'undefined' ? window : globalThis);
