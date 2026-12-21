// Unit tests for lib/film3d.js, lib/film3d_boot.mjs, and subframe clamping in project3d.js / relief3d.js.
// Node-only (no browser required):
//   node assets/examples/film3d/test_film3d.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { tally } from '../motion/_harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..', '..', '..');
const TPL_LIB = path.join(ROOT, 'assets', 'template', 'lib');

const T = tally('film3d.js + film3d_boot.mjs + project3d/relief3d clampSubframe');

function stripComments(src) {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, '')
    .replace(/(^|[^:\\])\/\/[^\n]*/g, '$1');
}

// 1. Static determinism & decoupling scan
{
  const detFiles = [
    path.join(TPL_LIB, 'film3d.js'),
    path.join(TPL_LIB, 'film3d_boot.mjs'),
    path.join(TPL_LIB, 'project3d.js'),
    path.join(TPL_LIB, 'relief3d.js'),
    path.join(TPL_LIB, 'three', 'examples', 'jsm', 'postprocessing', 'GTAOPass.js'),
  ];
  for (const fp of detFiles) {
    const raw = fs.readFileSync(fp, 'utf8');
    const code = stripComments(raw);
    const rel = path.relative(ROOT, fp).replace(/\\/g, '/');
    const hasRandom = /\bMath\.random\b/.test(code);
    const hasDateNow = /\bDate\.now\b/.test(code);
    const hasClock = /\bTHREE\.Clock\b|\bnew\s+Clock\b/.test(code);
    T.ok(`${rel}: zero Math.random / Date.now / Clock`, !hasRandom && !hasDateNow && !hasClock,
      `random=${hasRandom} dateNow=${hasDateNow} clock=${hasClock}`);
  }

  const gtaoRaw = fs.readFileSync(path.join(TPL_LIB, 'three', 'examples', 'jsm', 'postprocessing', 'GTAOPass.js'), 'utf8');
  T.ok('GTAOPass.js retains fixed-seed Mulberry32 patch (_seed = 0x51a3c9e7)', gtaoRaw.includes('0x51a3c9e7'));

  const f3Code = stripComments(fs.readFileSync(path.join(TPL_LIB, 'film3d.js'), 'utf8'));
  const forbidden = ['RIEMANN_CFG', 'V2_ATMOS', 'V2_LUT_OFF', 'V2_CLAY_LIGHT', 'V2_ASSETS3D', 'p6before', 'devicePixelRatio', 'res=2k'];
  const hits = forbidden.filter((tok) => f3Code.includes(tok));
  T.ok('film3d.js has zero film-specific couplings or devicePixelRatio', hits.length === 0, hits.join(','));
}

// Helper to run classic scripts inside an isolated VM window
function makeSandbox({ rs = 1, fps = 24, search = '', mockThree = null, addons = null, devicePixelRatio = 2.5 } = {}) {
  const win = {
    devicePixelRatio,
    location: { search },
    URLSearchParams,
    console,
    performance: { now: () => 0 },
    T3: {
      RS: rs,
      FPS: fps,
      hold: (p) => p,
    },
  };
  if (mockThree) win.THREE = mockThree;
  if (addons) win.THREE_FILM3D = addons;
  win.window = win;
  win.globalThis = win;
  const ctx = vm.createContext(win);
  const load = (relPath) => {
    const fp = path.join(ROOT, relPath);
    vm.runInContext(fs.readFileSync(fp, 'utf8'), ctx, { filename: fp });
  };
  return { win, load };
}

// 2. clampSubframe exact edge cases & rs/size/mode/clay contract
{
  const { win, load } = makeSandbox({ rs: 4 / 3, fps: 30, devicePixelRatio: 3.0 });
  load('assets/template/lib/film3d.js');
  const F = win.T3.film3d;

  T.ok('T3.film3d exports all required API methods',
    typeof F.renderer === 'function' &&
    typeof F.size === 'function' &&
    typeof F.rs === 'function' &&
    typeof F.clampSubframe === 'function' &&
    typeof F.render === 'function' &&
    typeof F.setMode === 'function' &&
    typeof F.getMode === 'function' &&
    typeof F.roomEnv === 'function' &&
    typeof F.loadHDRI === 'function' &&
    typeof F.applyMetalEnvMap === 'function' &&
    typeof F.compile === 'function' &&
    typeof F.createCard3d === 'function' &&
    typeof F.setClay === 'function' &&
    typeof F.getClay === 'function' &&
    typeof F.vignette === 'function' &&
    typeof F.stats === 'function' &&
    typeof F.resetStats === 'function');

  // clampSubframe tests
  T.ok('clampSubframe keeps interior values unchanged', F.clampSubframe(12.25, 10, 20) === 12.25);
  T.ok('clampSubframe clamps below f0 to f0', F.clampSubframe(9.75, 10, 20) === 10);
  T.ok('clampSubframe clamps at/above f1 to f1 - 1e-4',
    Math.abs(F.clampSubframe(20, 10, 20) - (20 - 1e-4)) < 1e-12 &&
    Math.abs(F.clampSubframe(20.25, 10, 20) - (20 - 1e-4)) < 1e-12);
  T.ok('clampSubframe handles degenerate f1 <= f0 safely by returning f0',
    F.clampSubframe(10.5, 10, 10) === 10 && F.clampSubframe(10.5, 10, 8) === 10);
  T.ok('clampSubframe passes through when f0/f1 omitted or non-finite',
    F.clampSubframe(15.2, null, 20) === 15.2 &&
    F.clampSubframe(15.2, 10, undefined) === 15.2 &&
    F.clampSubframe(15.2, NaN, 20) === 15.2);

  // rs & size ignore devicePixelRatio (3.0) and strictly honor T3.RS (4/3 -> 2560x1440)
  const sz = F.size();
  T.ok('T3.film3d.rs() honors T3.RS and ignores devicePixelRatio', Math.abs(F.rs() - 4 / 3) < 1e-9);
  T.ok('T3.film3d.size() computes exact 2560x1440 at RS=4/3',
    sz.width === 2560 && sz.height === 1440 && sz.stageWidth === 1920 && sz.stageHeight === 1080);

  // Mode & clay toggles
  T.ok('default mode is final; animatic maps to preview',
    F.getMode() === 'final' && F.setMode('preview') === 'preview' &&
    F.setMode('animatic') === 'preview' && F.setMode('final') === 'final');
  T.ok('clay toggle round-trips cleanly', F.getClay() === false && F.setClay(true) === true && F.setClay(false) === false);
}

// 3. Mock-Three integration test for film3d.render(): fixed dt = 1/FPS, softKnee default OFF, shotRange clamping, RS 1px nudge
{
  const records = { pr: null, size: null, composerDt: [], softKneeOn: [], subFrames: [], drawCalls: [] };

  class Vec2 {
    constructor(x = 0, y = 0) { this.x = x; this.y = y; }
    set(x, y) { this.x = x; this.y = y; return this; }
  }
  class Vec3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    addScaledVector(v, s) { this.x += v.x * s; this.y += v.y * s; this.z += v.z * s; return this; }
    applyQuaternion() { return this; }
  }
  class Quat {
    copy() { return this; }
  }
  class Color {
    constructor(v = 0) { this.v = v; }
    set(v) { this.v = v; return this; }
  }
  class RT {
    constructor(w, h) { this.width = w; this.height = h; this.texture = { uuid: 'rt_' + w + 'x' + h }; }
    setSize(w, h) { this.width = w; this.height = h; }
  }
  class MockWebGLRenderer {
    constructor() {
      this.shadowMap = { enabled: false, type: 0 };
      this.domElement = { width: 1920, height: 1080, addEventListener() {} };
      this._pr = 1;
      this._w = 1920;
      this._h = 1080;
      this.capabilities = { isWebGL2: true };
    }
    setPixelRatio(p) { this._pr = p; records.pr = p; }
    getPixelRatio() { return this._pr; }
    setSize(w, h) {
      this._w = w;
      this._h = h;
      this.domElement.width = Math.floor(w * this._pr);
      this.domElement.height = Math.floor(h * this._pr);
      records.size = [this.domElement.width, this.domElement.height];
    }
    getDrawingBufferSize(out) { out.set(this.domElement.width, this.domElement.height); return out; }
    setClearColor() {}
    setRenderTarget() {}
    clear() {}
    compile() {}
    render() {}
  }
  class MockComposer {
    constructor(r, rt) { this.renderer = r; this.readBuffer = rt; this.passes = []; this._pixelRatio = r.getPixelRatio(); this._width = rt.width; this._height = rt.height; }
    addPass(p) { this.passes.push(p); if (p.setSize) p.setSize(this._width * this._pixelRatio, this._height * this._pixelRatio); }
    render(dt) {
      records.composerDt.push(dt);
      const sk = this.passes.find((x) => x.isMockSoftKnee);
      if (sk) records.softKneeOn.push(!!sk.enabled);
    }
  }
  class MockPass {
    constructor() { this.enabled = true; this.uniforms = { uStart: { value: 0.88 }, uCap: { value: 1.22 }, uEnabled: { value: 0 } }; }
    setSize(w, h) { this._w = w; this._h = h; }
    render() {}
  }
  class MockGTAO extends MockPass {
    constructor(s, c, w, h) { super(); this._w = w; this._h = h; this._visibilityCache = []; }
    _overrideVisibility() {}
    updateGtaoMaterial() {}
    updatePdMaterial() {}
  }
  MockGTAO.OUTPUT = { Default: 0 };
  class MockBloom extends MockPass {
    constructor(res, st, rad, thr) {
      super();
      this.resolution = res;
      this.strength = st;
      this.radius = rad;
      this.threshold = thr;
      this.renderTargetBright = { width: Math.round(res.x / 2), height: Math.round(res.y / 2) };
    }
    setSize(w, h) {
      this._w = w; this._h = h;
      this.renderTargetBright = { width: Math.round(w / 2), height: Math.round(h / 2) };
    }
  }
  class MockShaderPass extends MockPass {
    constructor(desc) { super(); this.isMockSoftKnee = true; this.uniforms = desc.uniforms; }
  }

  const mockTHREE = {
    WebGLRenderer: MockWebGLRenderer,
    WebGLRenderTarget: RT,
    Vector2: Vec2,
    Vector3: Vec3,
    Quaternion: Quat,
    Color,
    Scene: class { constructor() { this.userData = {}; } add() {} traverse() {} },
    PerspectiveCamera: class {
      constructor() { this.position = new Vec3(); this.quaternion = new Quat(); this.up = new Vec3(0, 1, 0); }
      updateMatrixWorld() {}
      lookAt() {}
      setViewOffset() {}
      clearViewOffset() {}
    },
    OrthographicCamera: class {},
    PlaneGeometry: class {},
    Mesh: class {},
    ShaderMaterial: class { constructor(o) { this.uniforms = o.uniforms; } },
    HalfFloatType: 1,
    UnsignedByteType: 2,
    LinearFilter: 3,
    PCFShadowMap: 4,
    SRGBColorSpace: 5,
    AgXToneMapping: 6,
    NoBlending: 7,
  };
  const addons = {
    THREE: mockTHREE,
    EffectComposer: MockComposer,
    RenderPass: MockPass,
    GTAOPass: MockGTAO,
    UnrealBloomPass: MockBloom,
    OutputPass: MockPass,
    ShaderPass: MockShaderPass,
  };

  const { win, load } = makeSandbox({ rs: 1.3333333, fps: 30, mockThree: mockTHREE, addons });
  load('assets/template/lib/film3d.js');
  const F = win.T3.film3d;

  const mockCtx = {
    canvas: { width: 2560, height: 1440 },
    save() {},
    restore() {},
    setTransform() {},
    drawImage(_src, _x, _y, w, h) { records.drawCalls.push([w, h]); },
  };
  const scene = new mockTHREE.Scene();
  const cam = new mockTHREE.PerspectiveCamera();

  // Render at last frame of shot [10, 20] with default softKnee (OFF)
  F.render(mockCtx, scene, cam, {
    frame: 20,
    shotRange: [10, 20],
    subframes: 4,
    shutter: 0.5,
    autoMetalEnvMap: false,
    onSubframe(fSub) { records.subFrames.push(fSub); },
  });

  // Render with softKnee explicitly enabled
  F.render(mockCtx, scene, cam, {
    frame: 10,
    shotRange: [10, 20],
    subframes: 2,
    shutter: 0.5,
    softKnee: { start: 0.85, cap: 1.25 },
    autoMetalEnvMap: false,
    onSubframe(fSub) { records.subFrames.push(fSub); },
  });

  T.ok('1px truncation guard produces exact 2560x1440 buffer at RS=1.3333333',
    records.size && records.size[0] === 2560 && records.size[1] === 1440,
    JSON.stringify(records.size));
  T.ok('composer.render receives fixed dt = 1 / T3.FPS (1/30)',
    records.composerDt.length === 6 && records.composerDt.every((d) => Math.abs(d - 1 / 30) < 1e-12),
    `dt=${records.composerDt[0]}`);
  T.ok('softKnee is OFF by default and turns ON only when opts.softKnee is passed',
    records.softKneeOn.slice(0, 4).every((v) => v === false) &&
    records.softKneeOn.slice(4, 6).every((v) => v === true),
    JSON.stringify(records.softKneeOn));
  T.ok('onSubframe times at shot boundaries are strictly clamped to [10, 20 - 1e-4]',
    records.subFrames.length === 6 &&
    records.subFrames.every((v) => v >= 10 && v <= 20 - 1e-4 + 1e-12),
    JSON.stringify(records.subFrames));
  T.ok('GTAOPass receives physical 2560x1440 (no RS^2 double scaling) and bloom stays 960x540',
    F._pipe().gtaoPass._w === 2560 && F._pipe().gtaoPass._h === 1440 &&
    F._pipe().bloomPass.renderTargetBright.width === 960 && F._pipe().bloomPass.renderTargetBright.height === 540,
    `gtao=${F._pipe().gtaoPass._w}x${F._pipe().gtaoPass._h} bright=${F._pipe().bloomPass.renderTargetBright.width}x${F._pipe().bloomPass.renderTargetBright.height}`);
  T.ok('2D blit draws exact physical canvas size (2560x1440)',
    records.drawCalls.length === 2 && records.drawCalls[0][0] === 2560 && records.drawCalls[0][1] === 1440);
}

// 4. project3d.js tail-frame clamping unit test (delegates to T3.film3d.clampSubframe)
{
  let clampCalls = 0;
  class Vec2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; } }
  class Vec3 { constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; } set(x, y, z) { this.x = x; this.y = y; this.z = z; } }
  const mockTHREE = {
    WebGLRenderer: class {
      constructor() { this.domElement = { width: 1920, height: 1080 }; this._pr = 1; }
      setPixelRatio(p) { this._pr = p; }
      setSize(w, h) { this.domElement.width = Math.floor(w * this._pr); this.domElement.height = Math.floor(h * this._pr); }
      getDrawingBufferSize(o) { o.set(this.domElement.width, this.domElement.height); return o; }
      setClearColor() {}
      setRenderTarget() {}
      clear() {}
      render() {}
      dispose() {}
    },
    WebGLRenderTarget: class { constructor(w, h) { this.width = w; this.height = h; this.texture = {}; } dispose() {} },
    Vector2: Vec2,
    Vector3: Vec3,
    PerspectiveCamera: class {
      constructor() { this.position = new Vec3(); this.rotation = new Vec3(); }
      updateMatrixWorld() {}
      updateProjectionMatrix() {}
      setViewOffset() {}
      clearViewOffset() {}
    },
    OrthographicCamera: class {},
    Scene: class { add() {} },
    BufferGeometry: class { setAttribute() {} setIndex() {} dispose() {} },
    BufferAttribute: class {},
    ShaderMaterial: class { constructor(o) { this.uniforms = o.uniforms; } dispose() {} },
    Mesh: class { constructor() {} },
    Texture: class { constructor() { this.isTexture = true; } dispose() {} },
    DoubleSide: 2,
    HalfFloatType: 1,
    RGBAFormat: 2,
    NearestFilter: 3,
    LinearFilter: 4,
    ClampToEdgeWrapping: 5,
    NoToneMapping: 6,
    LinearSRGBColorSpace: 7,
    SRGBColorSpace: 8,
    AdditiveBlending: 9,
    NormalBlending: 10,
  };

  const { win, load } = makeSandbox({ rs: 1, mockThree: mockTHREE });
  load('assets/template/lib/film3d.js');
  const origClamp = win.T3.film3d.clampSubframe;
  win.T3.film3d.clampSubframe = (f, a, b) => { clampCalls++; return origClamp(f, a, b); };
  load('assets/template/lib/project3d.js');

  const travel23 = Array.from({ length: 23 }, (_, i) => (i / 22) * 0.13);
  const rhoFloat = new Float32Array(16 * 9).fill(0.8);
  const ctrl = win.T3.three.project3d.create({
    canvas: { width: 1920, height: 1080 },
    width: 16,
    height: 9,
    grid: 4,
    margin: 0,
    dust: 0,
    glow: 0,
    mblur: 0.25,
    steps: 8,
    design: { F: 20, travel: travel23 },
    rhoFloat,
    rhoWidth: 16,
    rhoHeight: 9,
    textures: { plate: new mockTHREE.Texture() },
  });

  const resTail = ctrl.renderFrame(23, 'beauty');
  const resCustom = ctrl.renderFrame(10, 'beauty', { shotRange: [5, 10] });
  const resLow = ctrl.renderFrame(0.2, 'beauty');

  T.ok('project3d delegates subframe clamping to T3.film3d.clampSubframe', clampCalls >= 32, `calls=${clampCalls}`);
  T.ok('project3d tail frame 23 no longer overflows past 23 - 1e-4',
    resTail.subframeRange[0] >= 1 && resTail.subframeRange[1] <= 23 - 1e-4 + 1e-12,
    JSON.stringify(resTail.subframeRange));
  T.ok('project3d respects explicit shotRange [5, 10] on renderFrame',
    resCustom.subframeRange[0] >= 5 && resCustom.subframeRange[1] <= 10 - 1e-4 + 1e-12,
    JSON.stringify(resCustom.subframeRange));
  T.ok('project3d clamps sub-1 frame up to 1',
    resLow.subframeRange[0] >= 1, JSON.stringify(resLow.subframeRange));
}

// 5. relief3d.js tail-frame clamping unit test (delegates to T3.film3d.clampSubframe)
{
  const seenClamps = [];
  class Vec2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } set(x, y) { this.x = x; this.y = y; } }
  class Vec3 {
    constructor(x = 0, y = 0, z = 0) { this.x = x; this.y = y; this.z = z; }
    set(x, y, z) { this.x = x; this.y = y; this.z = z; return this; }
    copy(v) { this.x = v.x; this.y = v.y; this.z = v.z; return this; }
    subVectors(a, b) { this.x = a.x - b.x; this.y = a.y - b.y; this.z = a.z - b.z; return this; }
    normalize() { return this; }
    dot() { return 1; }
    applyQuaternion() { return this; }
  }
  class Quat { identity() { return this; } copy() { return this; } }
  class Mat4 {
    constructor() { this.elements = new Float32Array(16); }
    copy() { return this; }
    invert() { return this; }
  }
  const mockTHREE = {
    WebGLRenderer: class {
      constructor() { this.domElement = { width: 1920, height: 1080 }; this._pr = 1; }
      setPixelRatio(p) { this._pr = p; }
      setSize(w, h) { this.domElement.width = Math.floor(w * this._pr); this.domElement.height = Math.floor(h * this._pr); }
      getDrawingBufferSize(o) { o.set(this.domElement.width, this.domElement.height); return o; }
      setViewport() {}
      setScissorTest() {}
      setClearColor() {}
      setRenderTarget() {}
      clear() {}
      render() {}
      dispose() {}
    },
    WebGLRenderTarget: class { constructor(w, h) { this.width = w; this.height = h; this.texture = {}; this.viewport = { set() {} }; } dispose() {} },
    Vector2: Vec2,
    Vector3: Vec3,
    Quaternion: Quat,
    Matrix4: Mat4,
    PerspectiveCamera: class {
      constructor() {
        this.position = new Vec3();
        this.quaternion = new Quat();
        this.up = new Vec3(0, 1, 0);
        this.projectionMatrix = new Mat4();
        this.projectionMatrixInverse = new Mat4();
      }
      lookAt() {}
      updateMatrixWorld() {}
      updateProjectionMatrix() {}
    },
    OrthographicCamera: class {},
    Scene: class { add() {} },
    BufferGeometry: class { dispose() {} },
    PlaneGeometry: class { dispose() {} },
    ShaderMaterial: class { constructor(o) { this.uniforms = o.uniforms; } dispose() {} },
    Mesh: class { constructor(g, m) { this.geometry = g; this.material = m; } },
    Texture: class { constructor() {} dispose() {} },
    DataTexture: class { constructor() {} dispose() {} },
    DoubleSide: 2,
    HalfFloatType: 1,
    RGBAFormat: 2,
    RedFormat: 3,
    FloatType: 4,
    LinearFilter: 5,
    ClampToEdgeWrapping: 6,
    NoColorSpace: 7,
    NoToneMapping: 8,
    CustomBlending: 9,
    AddEquation: 10,
    OneFactor: 11,
  };

  const { win, load } = makeSandbox({ rs: 1, mockThree: mockTHREE });
  load('assets/template/lib/film3d.js');
  const origClamp = win.T3.film3d.clampSubframe;
  win.T3.film3d.clampSubframe = (f, a, b) => {
    const out = origClamp(f, a, b);
    seenClamps.push({ inF: f, f0: a, f1: b, out });
    return out;
  };
  load('assets/template/lib/relief3d.js');

  const ctrl = win.T3.three.relief3d.create({ width: 16, height: 9, canvas: { width: 16, height: 9, style: {} } });
  ctrl.setAssets({
    colorImage: { width: 16, height: 9 },
    depthData: { data: new Float32Array(16 * 9).fill(0.5), width: 16, height: 9 },
  });
  ctrl.setParams({ frames: 30, dof: 0, subdiv: 2 });
  ctrl.renderFrame(30.4, 'color');
  ctrl.renderFrame(0.0, 'color');
  ctrl.renderFrame(15.5, 'color', { shotRange: [5, 12] });

  T.ok('relief3d delegates frame clamping to T3.film3d.clampSubframe', seenClamps.length === 3, `calls=${seenClamps.length}`);
  T.ok('relief3d clamps overflow tail frame 30.4 to 30 - 1e-4',
    Math.abs(seenClamps[0].out - (30 - 1e-4)) < 1e-12, JSON.stringify(seenClamps[0]));
  T.ok('relief3d clamps underflow frame 0.0 to 1', seenClamps[1].out === 1, JSON.stringify(seenClamps[1]));
  T.ok('relief3d honors explicit shotRange [5, 12]',
    Math.abs(seenClamps[2].out - (12 - 1e-4)) < 1e-12, JSON.stringify(seenClamps[2]));
}

// 6. FIX_F_1 #4: project3d.layer() preserves percentage CSS ('width:100%;height:100%') & exact RS=1 sizing
{
  const created = [];
  const { win, load } = makeSandbox({ rs: 1 });
  win.document = {
    createElement(tag) {
      const el = { tag, width: 0, height: 0, style: { cssText: '' }, parentNode: null };
      created.push(el);
      return el;
    },
  };
  win.fetch = () => new Promise(() => {});
  win.Image = class { set src(_) {} };
  load('assets/template/lib/project3d.js');
  const container = { appendChild(el) { el.parentNode = container; } };
  const lyr = win.T3.three.project3d.layer(container, { width: 800, height: 453.6, engUrl: 'dummy' });
  lyr.ready.catch(() => {});
  T.ok('project3d.layer() uses percentage CSS width:100%;height:100%',
    lyr.canvas.style.cssText.includes('width:100%') &&
    lyr.canvas.style.cssText.includes('height:100%') &&
    !lyr.canvas.style.cssText.includes('800px'),
    lyr.canvas.style.cssText);
  T.ok('project3d.layer() preserves raw o.height assignment at RS=1 (no Math.round drift)',
    lyr.canvas.width === 800 && lyr.canvas.height === 453.6,
    `${lyr.canvas.width}x${lyr.canvas.height}`);
}

// 7. FIX_F_1 #10: three_post.js dof3d honors direct cocMat.uniforms mutations and scales via read-only uRs in shader
{
  class Vec2 { constructor(x = 0, y = 0) { this.x = x; this.y = y; } }
  const mockTHREE = {
    WebGLRenderer: class {},
    DepthTexture: class { constructor(w, h) { this.w = w; this.h = h; } dispose() {} },
    WebGLRenderTarget: class { constructor(w, h) { this.width = w; this.height = h; this.texture = {}; } dispose() {} },
    MeshBasicMaterial: class { dispose() {} },
    ShaderMaterial: class { constructor(o) { this.uniforms = o.uniforms; this.fragmentShader = o.fragmentShader; } dispose() {} },
    OrthographicCamera: class {},
    PlaneGeometry: class { dispose() {} },
    Mesh: class { constructor(g, m) { this.geometry = g; this.material = m; } },
    Scene: class { add() {} traverseVisible() {} traverse() {} },
    Vector2: Vec2,
    LinearFilter: 1,
    HalfFloatType: 2,
    FloatType: 3,
    FrontSide: 4,
  };
  const { win, load } = makeSandbox({ rs: 4 / 3, mockThree: mockTHREE });
  win.T3.EZ = { get: () => (k) => k };
  load('assets/template/lib/motion/three_post.js');

  const renderer = {
    capabilities: { isWebGL2: true },
    setRenderTarget() {},
    clear() {},
    render() {},
  };
  const scene = new mockTHREE.Scene();
  const camera = { near: 0.1, far: 100, isOrthographicCamera: false };
  const dof = win.T3.fx.dof3d.create(renderer, scene, camera, {
    width: 1920, height: 1080, focus: 8, aperture: 4, maxCoc: 18, bandAmp: 24, transparentDepth: 'none',
  });

  // Initial uniforms must remain in stage units while uRs carries RS
  const initOk =
    dof.cocMat.uniforms.maxCoc.value === 18 &&
    dof.cocMat.uniforms.aper.value === 4 &&
    dof.cocMat.uniforms.bandAmp.value === 24 &&
    Math.abs(dof.cocMat.uniforms.uRs.value - 4 / 3) < 1e-12 &&
    Math.abs(dof.gatherMat.uniforms.uRs.value - 4 / 3) < 1e-12 &&
    dof.cocMat.fragmentShader.includes('aper * uRs') &&
    dof.gatherMat.fragmentShader.includes('maxCoc * uRs');
  T.ok('dof3d stores stage-unit uniforms and passes read-only uRs to both shaders', initOk);

  // Direct mutation on cocMat.uniforms must take effect on next render() without closure overwrite
  dof.cocMat.uniforms.maxCoc.value = 11;
  dof.cocMat.uniforms.aper.value = 6.5;
  dof.cocMat.uniforms.bandAmp.value = 15;
  dof.cocMat.uniforms.focus.value = 12.5;
  const res = dof.render({}, null);
  T.ok('dof3d.render() honors direct cocMat.uniforms edits (no closure overwrite) and syncs gatherMat.maxCoc',
    dof.cocMat.uniforms.maxCoc.value === 11 &&
    dof.gatherMat.uniforms.maxCoc.value === 11 &&
    dof.cocMat.uniforms.aper.value === 6.5 &&
    dof.cocMat.uniforms.bandAmp.value === 15 &&
    dof.cocMat.uniforms.focus.value === 12.5 &&
    res.maxCoc === 11 && res.aperture === 6.5 && res.focus === 12.5,
    JSON.stringify(res));
  dof.dispose();
}

T.done();
