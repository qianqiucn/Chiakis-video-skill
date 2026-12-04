/* lib/motion/kaleido.js — two-mirror wedge kaleidoscope over a flat-walled polygonal tunnel in WebGL / Three.js (motion library, release R5)
 *
 * Library ids: fx.kaleido
 *   Index: references/motion-library.md; rules: references/style-grammar.md §3d.
 *
 * API (defaults shown):
 *   T3.fx.kaleido.create({
 *     panel, size = [1920, 1080], walls = 8, depth = 1.3, panelsU = 2,
 *     wallShift = 0.37, contrast = 0.45, gain = 0.62,
 *     fogColor = [0.84, 0.86, 0.90], fogDist = 0.22, fogAmt = 0.55,
 *     glowDist = 0.26, crossWidth = 0.03, crossDist = 0.5,
 *   }) -> { canvas, render(pose), dispose() }
 *       fx.kaleido: builds a dedicated offscreen WebGLRenderer + fullscreen shader quad folding screen rays into a
 *       mirror wedge of `sector` degrees (for `sector = 90`, two mirrors at right angles) and projecting onto a
 *       `walls`-sided flat-walled polygonal tunnel textured with `panel`. Resolves `window.THREE` (or
 *       `window.THREE3.THREE` for ESM `three_boot.mjs` pages) lazily at `create()` time; never touches Three.js at
 *       script load.
 *   inst.render({
 *     cx = W / 2, cy = H / 2, rs = H / 2, sector = 90, axis = 0,
 *     rollU = 0, travel = 0, glow = 0.6, cross = 0, off = [0, 0], turn = 0,
 *   } = {}) -> HTMLCanvasElement
 *       Stateless pure render of one pose onto `inst.canvas` (degrees for `sector`, `axis`, `turn`; stage px for
 *       `cx`, `cy`, `rs`, `size`). NOTE (RS > 1): `inst.canvas` is allocated at physical pixel dimensions
 *       `round(W * T3.RS) × round(H * T3.RS)` (CSS `W × H px`). When compositing onto a `T3.stageCanvas` (whose ctx
 *       carries `T3.baseTransform`), pass stage target size `ctx.drawImage(inst.canvas, 0, 0, W, H)` — never bare
 *       3-arg `drawImage(inst.canvas, 0, 0)` and never bare `ctx.setTransform(...m)` (which wipes `T3.RS`; use
 *       `T3.baseTransform(ctx); ctx.transform(...m);` instead).
 *   inst.dispose()
 *       Disposes texture, geometry, material, WebGLRenderer, and releases the underlying WebGL context via
 *       `WEBGL_lose_context`.
 *   T3.fx.kaleido.pose(f, {
 *     keys, glide = { travel: 0.12, rollU: 0.2, ease: 'sine' },
 *     at, dur, rsBase = 540, cx = 960, cy = 540, sector = 90, axis = 0,
 *     turnTo = 20, offBase = [0.24, 0.15], offAmp = 0.07, offPeriod = 48,
 *     glow = 0.6, cross = 0,
 *   }) -> pose
 *       Helper converting `move.track`-style `{ f, s }` zoom keyframes + smooth tunnel glide into `inst.render` pose.
 *
 * Units: f frames (fractional allowed), cx/cy/rs/size px, sector/axis/turn degrees, glow/cross/travel/rollU unitless.
 * Load order: engine.js, ez.js, moves.js, carry.js, then this module; load Three.js before calling `create()`.
 * Cost per frame at 1920 x 1080: ~0.3 ms WebGL shader (`gl.finish` + `readPixels` synced); ~3.4-8.2 ms incl. 2D canvas blit/readback.
 * Source / approval: lifted from a study replica's tunnel-kaleidoscope shot, 2026-11-29.
 * Tests: assets/examples/tools/test_motion_r5_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/kaleido.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV) {
    throw err('engine.js, ez.js, and moves.js are required; load them before kaleido.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('kaleido')) {
    throw err('module "kaleido" is already registered; load lib/motion/kaleido.js only once');
  }
  const FX = T3.fx || {};
  if ('kaleido' in FX) {
    throw err('T3.fx.kaleido already exists; remove the conflicting definition before loading kaleido.js');
  }

  const DEG = Math.PI / 180;
  const TAU = Math.PI * 2;
  const rs = () => (window.T3 && T3.RS) || 1;

  function resolveThree() {
    const TH = window.THREE || (window.THREE3 && window.THREE3.THREE);
    if (!TH || typeof TH.WebGLRenderer !== 'function') {
      throw err('T3.fx.kaleido.create: Three.js is not loaded; load lib/three/three.min.js or lib/three_boot.mjs before calling create()');
    }
    return TH;
  }

  const VERT_GLSL = 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0.0, 1.0); }';

  const FRAG_GLSL = [
    'uniform sampler2D uTex;',
    'uniform vec2 uSize, uCenter, uOff;',
    'uniform vec3 uFogColor;',
    'uniform float uRS, uSector, uAxis, uWallW, uWallShift, uRollU, uTravel, uDepth, uPanelsU;',
    'uniform float uGlow, uCross, uTurn, uContrast, uGain, uFogDist, uFogAmt, uGlowDist, uCrossWidth, uCrossDist;',
    'varying vec2 vUv;',
    'void main(){',
    '  vec2 p = vec2(vUv.x * uSize.x, (1.0 - vUv.y) * uSize.y);',
    '  vec2 d = (p - uCenter) / max(uRS, 1.0);',
    '  float r = max(length(d), 1e-4);',
    '  float th = atan(d.y, d.x) - uAxis;',
    '  float p2 = 2.0 * uSector;',
    '  float m = mod(th, p2);',
    '  float fold = m <= uSector ? m : p2 - m;',
    '  vec2 t = r * vec2(cos(fold), sin(fold)) + uOff;',
    '  float tr = max(length(t), 1e-4);',
    '  float ta = atan(t.y, t.x) + uTurn + 12.56637061;',
    '  float W = uWallW;',
    '  float wall = floor(ta / W);',
    '  float wa = ta - (wall + 0.5) * W;',
    '  float rp = max(tr * cos(wa), 1e-4);',
    '  float across = 0.5 + 0.5 * tan(wa) / tan(0.5 * W);',
    '  vec2 tuv = vec2(across * uPanelsU + wall * uWallShift + uRollU, uDepth / rp + uTravel);',
    '  vec3 col = texture2D(uTex, tuv).rgb;',
    '  col = mix(col, col * col * (3.0 - 2.0 * col), uContrast) * uGain;',
    '  col = mix(col, uFogColor, clamp(exp(-rp / max(uFogDist, 1e-4)) * uFogAmt, 0.0, 1.0));',
    '  float ca = cos(uAxis), sa = sin(uAxis);',
    '  vec2 da = vec2(ca * d.x + sa * d.y, -sa * d.x + ca * d.y);',
    '  float crossL = exp(-min(abs(da.x), abs(da.y)) / max(uCrossWidth, 1e-4)) * exp(-r / max(uCrossDist, 1e-4));',
    '  col += vec3(1.0, 1.0, 1.03) * (exp(-tr / max(uGlowDist, 1e-4)) * uGlow + crossL * uCross);',
    '  gl_FragColor = vec4(clamp(col, 0.0, 1.0), 1.0);',
    '}',
  ].join('\n');

  function create(opts) {
    const o = opts || {};
    const THREE = resolveThree();
    if (!o.panel) throw err('T3.fx.kaleido.create: opts.panel (canvas or image texture) is required');
    const pw = o.panel.naturalWidth || o.panel.videoWidth || o.panel.width || 0;
    const ph = o.panel.naturalHeight || o.panel.videoHeight || o.panel.height || 0;
    if (!(pw > 0 && ph > 0)) {
      throw err('T3.fx.kaleido.create: opts.panel must have positive pixel dimensions');
    }

    const size = o.size == null ? [1920, 1080] : o.size;
    if (!Array.isArray(size) || size.length !== 2 || !Number.isFinite(size[0]) || !Number.isFinite(size[1]) || size[0] <= 0 || size[1] <= 0) {
      throw err('T3.fx.kaleido.create: size must be [width, height] with positive finite numbers');
    }
    const W = Math.round(size[0]), H = Math.round(size[1]);
    const walls = o.walls == null ? 8 : o.walls;
    const depth = o.depth == null ? 1.3 : o.depth;
    const panelsU = o.panelsU == null ? 2 : o.panelsU;
    if (!Number.isFinite(walls) || walls < 3 || Math.round(walls) !== walls) {
      throw err('T3.fx.kaleido.create: walls must be an integer >= 3');
    }
    if (!Number.isFinite(depth) || depth <= 0 || !Number.isFinite(panelsU) || panelsU <= 0) {
      throw err('T3.fx.kaleido.create: depth (> 0) and panelsU (> 0) must be finite numbers');
    }

    const wallShift = o.wallShift == null ? 0.37 : o.wallShift;
    const contrast = o.contrast == null ? 0.45 : o.contrast;
    const gain = o.gain == null ? 0.62 : o.gain;
    const fogColor = o.fogColor == null ? [0.84, 0.86, 0.90] : o.fogColor;
    const fogDist = o.fogDist == null ? 0.22 : o.fogDist;
    const fogAmt = o.fogAmt == null ? 0.55 : o.fogAmt;
    const glowDist = o.glowDist == null ? 0.26 : o.glowDist;
    const crossWidth = o.crossWidth == null ? 0.03 : o.crossWidth;
    const crossDist = o.crossDist == null ? 0.5 : o.crossDist;
    if (!Array.isArray(fogColor) || fogColor.length < 3 || !fogColor.slice(0, 3).every(Number.isFinite)) {
      throw err('T3.fx.kaleido.create: fogColor must be [r, g, b] in 0..1');
    }

    const R = rs();
    const pW = Math.max(1, Math.round(W * R));
    const pH = Math.max(1, Math.round(H * R));
    const canvas = document.createElement('canvas');
    canvas.width = pW;
    canvas.height = pH;
    if (canvas.style) {
      canvas.style.width = W + 'px';
      canvas.style.height = H + 'px';
    }

    const renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,
      alpha: false,
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true,
    });
    renderer.setPixelRatio(R);
    renderer.setSize(W, H, false);
    if (canvas.width !== pW || canvas.height !== pH) {
      renderer.setPixelRatio(1);
      renderer.setSize(pW, pH, false);
    }

    const isCanvas = typeof HTMLCanvasElement !== 'undefined' && o.panel instanceof HTMLCanvasElement;
    const panelTex = isCanvas ? new THREE.CanvasTexture(o.panel) : new THREE.Texture(o.panel);
    panelTex.wrapS = THREE.RepeatWrapping;
    panelTex.wrapT = THREE.RepeatWrapping;
    panelTex.generateMipmaps = true;
    panelTex.minFilter = THREE.LinearMipmapLinearFilter;
    panelTex.magFilter = THREE.LinearFilter;
    if (renderer.capabilities && typeof renderer.capabilities.getMaxAnisotropy === 'function') {
      panelTex.anisotropy = renderer.capabilities.getMaxAnisotropy();
    }
    panelTex.needsUpdate = true;

    const uniforms = {
      uTex: { value: panelTex },
      uSize: { value: new THREE.Vector2(W, H) },
      uCenter: { value: new THREE.Vector2(W * 0.5, H * 0.5) },
      uRS: { value: H * 0.5 },
      uSector: { value: Math.PI * 0.5 },
      uAxis: { value: 0 },
      uWallW: { value: TAU / walls },
      uWallShift: { value: wallShift },
      uRollU: { value: 0 },
      uTravel: { value: 0 },
      uDepth: { value: depth },
      uPanelsU: { value: panelsU },
      uGlow: { value: 0.6 },
      uCross: { value: 0 },
      uOff: { value: new THREE.Vector2(0, 0) },
      uTurn: { value: 0 },
      uContrast: { value: contrast },
      uGain: { value: gain },
      uFogColor: { value: new THREE.Vector3(fogColor[0], fogColor[1], fogColor[2]) },
      uFogDist: { value: fogDist },
      uFogAmt: { value: fogAmt },
      uGlowDist: { value: glowDist },
      uCrossWidth: { value: crossWidth },
      uCrossDist: { value: crossDist },
    };

    const geom = new THREE.PlaneGeometry(2, 2);
    const mat = new THREE.ShaderMaterial({
      uniforms,
      vertexShader: VERT_GLSL,
      fragmentShader: FRAG_GLSL,
      depthTest: false,
      depthWrite: false,
    });
    const scene = new THREE.Scene();
    scene.add(new THREE.Mesh(geom, mat));
    const cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);

    let disposed = false;

    function render(poseObj) {
      if (disposed) throw err('T3.fx.kaleido: render() called on a disposed instance');
      const p = poseObj || {};
      const cx = p.cx == null ? W * 0.5 : p.cx;
      const cy = p.cy == null ? H * 0.5 : p.cy;
      const rs = p.rs == null ? H * 0.5 : p.rs;
      const sector = p.sector == null ? 90 : p.sector;
      const axis = p.axis == null ? 0 : p.axis;
      const rollU = p.rollU == null ? 0 : p.rollU;
      const travel = p.travel == null ? 0 : p.travel;
      const glow = p.glow == null ? 0.6 : p.glow;
      const cross = p.cross == null ? 0 : p.cross;
      const off = p.off == null ? [0, 0] : p.off;
      const turn = p.turn == null ? 0 : p.turn;

      if (![cx, cy, rs, sector, axis, rollU, travel, glow, cross, turn].every(Number.isFinite) || rs <= 0 || sector <= 0 || sector > 180) {
        throw err('T3.fx.kaleido.render: cx, cy, rs (>0), sector in (0, 180], axis, rollU, travel, glow, cross, and turn must be finite');
      }
      if (!Array.isArray(off) || off.length < 2 || !Number.isFinite(off[0]) || !Number.isFinite(off[1])) {
        throw err('T3.fx.kaleido.render: off must be [ox, oy] finite numbers');
      }

      uniforms.uCenter.value.set(cx, cy);
      uniforms.uRS.value = rs;
      uniforms.uSector.value = sector * DEG;
      uniforms.uAxis.value = axis * DEG;
      uniforms.uRollU.value = rollU;
      uniforms.uTravel.value = travel;
      uniforms.uGlow.value = glow;
      uniforms.uCross.value = cross;
      uniforms.uOff.value.set(off[0], off[1]);
      uniforms.uTurn.value = turn * DEG;

      renderer.setRenderTarget(null);
      renderer.render(scene, cam);
      return canvas;
    }

    function dispose() {
      if (disposed) return;
      disposed = true;
      const gl = renderer.getContext && renderer.getContext();
      panelTex.dispose();
      geom.dispose();
      mat.dispose();
      renderer.dispose();
      if (typeof renderer.forceContextLoss === 'function') renderer.forceContextLoss();
      const ext = gl && typeof gl.isContextLost === 'function' && !gl.isContextLost() && typeof gl.getExtension === 'function'
        ? gl.getExtension('WEBGL_lose_context')
        : null;
      if (ext && typeof ext.loseContext === 'function') ext.loseContext();
    }

    return Object.freeze({ canvas, render, dispose });
  }

  function pose(f, opts) {
    if (!Number.isFinite(f)) throw err('T3.fx.kaleido.pose: f must be a finite frame number');
    if (!opts || typeof opts !== 'object' || !Array.isArray(opts.keys) || opts.keys.length < 2) {
      throw err('T3.fx.kaleido.pose: opts.keys must be an array of at least 2 { f, s } keyframes');
    }
    if (typeof MV.track !== 'function') {
      throw err('T3.fx.kaleido.pose requires carry.js (T3.mv.track)');
    }
    const trk = MV.track(f, { keys: opts.keys });
    const zoom = Number.isFinite(trk.s) ? trk.s : 1;
    const rsBase = opts.rsBase == null ? 540 : opts.rsBase;
    const f0 = opts.at == null ? opts.keys[0].f : opts.at;
    const dur = opts.dur == null ? Math.max(1, opts.keys[opts.keys.length - 1].f - f0) : opts.dur;

    let travelTo = 0.12, rollUTo = 0.2, glideEase = 'sine';
    if (Array.isArray(opts.glide)) {
      travelTo = opts.glide[0] == null ? 0.12 : opts.glide[0];
      rollUTo = opts.glide[1] == null ? 0.2 : opts.glide[1];
    } else if (opts.glide && typeof opts.glide === 'object') {
      if (opts.glide.travel != null) travelTo = opts.glide.travel;
      if (opts.glide.rollU != null) rollUTo = opts.glide.rollU;
      if (opts.glide.ease != null) glideEase = opts.glide.ease;
    }

    const gl = MV.arrive(f, { at: f0, dur, from: { x: 0, y: 0 }, to: { x: travelTo, y: rollUTo }, ease: glideEase });
    const turnTo = opts.turnTo == null ? 20 : opts.turnTo;
    const rl = MV.arrive(f, { at: f0, dur, from: { r: 0 }, to: { r: turnTo }, ease: glideEase });

    const offBase = Array.isArray(opts.offBase) ? opts.offBase : [0.24, 0.15];
    const offAmp = opts.offAmp == null ? 0.07 : opts.offAmp;
    const offPeriod = opts.offPeriod == null ? 48 : opts.offPeriod;
    const ph = TAU * (f - f0) / Math.max(1, offPeriod);

    return {
      cx: opts.cx == null ? 960 : opts.cx,
      cy: opts.cy == null ? 540 : opts.cy,
      rs: rsBase * zoom,
      sector: opts.sector == null ? 90 : opts.sector,
      axis: opts.axis == null ? 0 : opts.axis,
      travel: gl.x,
      rollU: gl.y,
      turn: rl.r,
      off: [offBase[0] + offAmp * Math.sin(ph), offBase[1] + offAmp * Math.cos(ph)],
      glow: opts.glow == null ? 0.6 : opts.glow,
      cross: opts.cross == null ? 0 : opts.cross,
    };
  }

  const kaleido = Object.freeze({ create, pose });
  const nextFx = Object.create(Object.getPrototypeOf(FX), Object.getOwnPropertyDescriptors(FX));
  Object.defineProperty(nextFx, 'kaleido', { value: kaleido, enumerable: true });
  T3.fx = Object.freeze(nextFx);
  (window.__T3_MOTION || (window.__T3_MOTION = { lib: 1, gsap: !!window.gsap, modules: [] })).modules.push('kaleido');
})();
