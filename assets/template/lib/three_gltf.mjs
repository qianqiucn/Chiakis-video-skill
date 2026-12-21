// lib/three_gltf.mjs — Deterministic Three.js r187 glTF/GLB loader bound onto T3.three.loadGLB.
// Companion ESM module to lib/three_boot.mjs (never edits locked lib/three_boot.mjs or lib/gl_three.js).
// Requires an importmap mapping "three" and "three/addons/" -> "./lib/three/examples/jsm/".
//
// API:
//   T3.three.loadGLB(url, { onReady, share } = {}) -> Promise<THREE.Group>
//     - Registers every call with T3.hold() so engine boot and frame 0 wait until geometry and all
//       material textures are fully decoded (zero blank/black-texture frame 0).
//     - Caches by resolved URL so each asset is fetched and parsed once; repeat calls for the same
//       URL return a cloned scene graph (sharing GPU geometries/textures) to avoid reparent conflicts
//       unless { share: true } is explicitly passed.
//     - Strictly deterministic: no Math.random, Date.now, performance.now, or THREE.Clock.
//
// Loading sequence:
//   Load after engine.js (and importmap):
//     <script type="module" src="lib/three_gltf.mjs"></script>
//   Once evaluated, calls window.T3_GLTF_OK() if defined and sets window.T3_GLTF_LOADED = true.
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const TEXTURE_KEYS = [
  'map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap',
  'alphaMap', 'bumpMap', 'displacementMap', 'clearcoatMap', 'clearcoatNormalMap',
  'clearcoatRoughnessMap', 'sheenColorMap', 'sheenRoughnessMap', 'specularMap',
  'specularColorMap', 'specularIntensityMap', 'transmissionMap', 'thicknessMap',
  'iridescenceMap', 'iridescenceThicknessMap', 'anisotropyMap', 'envMap', 'lightMap',
];

function waitImage(img) {
  if (!img || typeof img !== 'object') return Promise.resolve();
  const isHtmlImg = (typeof HTMLImageElement !== 'undefined' && img instanceof HTMLImageElement) ||
    ('complete' in img && typeof img.addEventListener === 'function');
  if (!isHtmlImg) return Promise.resolve();
  const ready = img.complete
    ? Promise.resolve()
    : new Promise((resolve) => {
        img.addEventListener('load', resolve, { once: true });
        img.addEventListener('error', resolve, { once: true });
      });
  return ready.then(() => (typeof img.decode === 'function' ? img.decode().catch(() => {}) : undefined));
}

function waitTextures(root) {
  if (!root || typeof root.traverse !== 'function') return Promise.resolve();
  const seen = new Set();
  const tasks = [];
  root.traverse((obj) => {
    const mats = Array.isArray(obj.material) ? obj.material : obj.material ? [obj.material] : [];
    for (const mat of mats) {
      if (!mat || typeof mat !== 'object') continue;
      for (const k of TEXTURE_KEYS) {
        const tex = mat[k];
        if (!tex || seen.has(tex)) continue;
        seen.add(tex);
        const img = tex.image || (tex.source && tex.source.data);
        tasks.push(waitImage(img).then(() => { tex.needsUpdate = true; }));
      }
    }
  });
  return Promise.all(tasks);
}

function resolveKey(url) {
  try {
    return new URL(String(url), document.baseURI).href;
  } catch {
    return String(url);
  }
}

const _loader = new GLTFLoader();
const _cache = new Map();

function loadGLB(url, opts = {}) {
  if (!url) throw new Error('T3.three.loadGLB: url is required');
  const key = resolveKey(url);
  let basePromise = _cache.get(key);
  if (!basePromise) {
    basePromise = new Promise((resolve, reject) => {
      _loader.load(
        url,
        (gltf) => {
          waitTextures(gltf.scene).then(() => resolve({ gltf, claimed: false }), reject);
        },
        undefined,
        reject
      );
    }).catch((err) => {
      _cache.delete(key);
      throw err;
    });
    _cache.set(key, basePromise);
  }

  const p = basePromise.then(async (entry) => {
    let group;
    if (!entry.claimed || (opts && opts.share === true)) {
      entry.claimed = true;
      group = entry.gltf.scene;
    } else {
      group = entry.gltf.scene.clone(true);
    }
    if (opts && typeof opts.onReady === 'function') {
      await opts.onReady(group, entry.gltf);
    }
    return group;
  });

  if (window.T3 && typeof window.T3.hold === 'function') {
    window.T3.hold(p);
  }
  return p;
}

window.T3 = window.T3 || {};
window.T3.three = window.T3.three || {};
window.T3.three.loadGLB = loadGLB;

if (window.THREE3 && !window.THREE3.GLTFLoader) {
  window.THREE3.GLTFLoader = GLTFLoader;
}
window.T3_GLTF_LOADED = true;
if (typeof window.T3_GLTF_OK === 'function') {
  window.T3_GLTF_OK();
}
