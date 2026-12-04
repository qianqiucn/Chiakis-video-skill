// Runtime 3D spatial checker for Three.js pages (references/3d.md §5h).
// Opens a page over CDP (scripts/_cdp.mjs), hooks Scene.prototype.onAfterRender/onBeforeRender
// and WebGLRenderer.prototype.render (plus window.__cvSpatialScenes / T3 fallbacks — never
// modifies locked template files), sweeps frames, and reports three classes of spatial issues:
//   1. overlap — 3D AABB interpenetration depth >= --overlap-mm (default 3 mm) and >= --min-screen-px (default 20 px)
//   2. float   — vertical gap above nearest XZ-overlapping surface >= --float-mm (default 3 mm) and >= --min-screen-px (default 20 px)
//   3. glued   — mesh pose fixed in camera-local space across >= --glued-frames camera-moving frames and >= --min-screen-px
//
// Usage (always run through scripts/run_queue.py web):
//   python -I -B -X utf8 scripts/run_queue.py web --lane agy -- node scripts/spatial_check.mjs <page.html>
//     [--from f] [--to f] [--step 1] [--unit-mm 1000] [--overlap-mm 3] [--float-mm 3] [--min-screen-px 20]
//     [--glued-frames 6] [--aerial "name1,name2"] [--whitelist regex] [--json out.json]
//   node scripts/spatial_check.mjs --self-test
//
// Optional flags:
//   --fps <n>           override frame rate (default: T3.FPS / T3_CONFIG.fps / 24)
//   --min-screen-px <n> minimum projected screen size in 1080p px to report (default: 20; 3d.md §5h)
//   --aerial <csv>      comma-separated exact mesh names exempt from float check (repeatable)
//   --whitelist <regex> extra regex for full exemption (repeatable)
//   --check-same-group  also check interpenetration between meshes sharing userData.spatialGroup
//   --query <str>       extra URL query params (e.g. "&dbg=1")
//   --cpu / --gpu       force software or hardware rasterizer
//
// Exclusions (strictly 3d.md §5h — never guessed from light/lamp/base/wall names, never inherited by name):
//   Default full exemptions (3 classes only):
//     1. layout layer (版式层): name tokens layout, hud
//     2. haze & dust  (雾和尘): name tokens haze, fog, dust, particle, particles (and Points/Sprite objects)
//     3. sky dome     (天空球): name tokens sky, skydome, skybox
//   Plus explicit userData.spatialIgnore === true and --whitelist <regex>.
//   Floating check skips ONLY objects explicitly declared aerial via --aerial "<name>,<name>" or
//   obj.userData.aerial === true; support surfaces are determined strictly geometrically (closest real surface below).
//   Every exempted object is listed with its reason at the end of the report and in JSON (`exempt_objects`).
//
// Exit codes (unified with text_audit.mjs and measure.py --grid):
//   0 = clean (0 findings, at least one Three.js scene and >= 1 inspected mesh)
//   2 = spatial findings detected
//   1 = usage / runtime error, no Three.js scene, or 0 inspected meshes (钩子没看到场景)
import fs from 'node:fs';
import path from 'node:path';
import { openPage, errorReport, reportLines } from './_cdp.mjs';

const USAGE =
  'usage: python -I -B -X utf8 scripts/run_queue.py web --lane agy -- node scripts/spatial_check.mjs <page.html>\n' +
  '       [--from f] [--to f] [--step 1] [--unit-mm 1000] [--overlap-mm 3] [--float-mm 3] [--min-screen-px 20]\n' +
  '       [--glued-frames 6] [--aerial "name1,name2"] [--whitelist regex] [--json out.json]\n' +
  '       [--fps n] [--check-same-group] [--query str] [--cpu] | --self-test';

function parseCli(argv) {
  const opts = {
    page: null,
    from: null,
    to: null,
    step: 1,
    fps: null,
    unitMm: 1000,
    overlapMm: 3,
    floatMm: 3,
    minScreenPx: 20,
    gluedFrames: 6,
    aerial: [],
    whitelist: [],
    checkSameGroup: false,
    json: '',
    query: '',
    cpu: null,
    selfTest: false,
    help: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    const next = () => {
      if (i + 1 >= argv.length) throw new Error(`missing value for ${a}`);
      return argv[++i];
    };
    if (a === '-h' || a === '--help') { opts.help = true; }
    else if (a === '--self-test') { opts.selfTest = true; }
    else if (a === '--from') opts.from = parseInt(next(), 10);
    else if (a === '--to') opts.to = parseInt(next(), 10);
    else if (a === '--step') opts.step = parseInt(next(), 10);
    else if (a === '--fps') opts.fps = parseFloat(next());
    else if (a === '--unit-mm') opts.unitMm = parseFloat(next());
    else if (a === '--overlap-mm') opts.overlapMm = parseFloat(next());
    else if (a === '--float-mm') opts.floatMm = parseFloat(next());
    else if (a === '--min-screen-px') opts.minScreenPx = parseFloat(next());
    else if (a === '--glued-frames') opts.gluedFrames = parseInt(next(), 10);
    else if (a === '--aerial') {
      for (const part of String(next()).split(',')) {
        const trimmed = part.trim();
        if (trimmed) opts.aerial.push(trimmed);
      }
    }
    else if (a === '--whitelist') opts.whitelist.push(next());
    else if (a === '--check-same-group') opts.checkSameGroup = true;
    else if (a === '--json') opts.json = next();
    else if (a === '--query') opts.query = next();
    else if (a === '--cpu') opts.cpu = true;
    else if (a === '--gpu') opts.cpu = false;
    else if (a.startsWith('-')) throw new Error(`unknown option: ${a}`);
    else if (!opts.page) opts.page = a;
    else throw new Error(`unexpected argument: ${a}`);
  }
  return opts;
}

const LAYOUT_TOKENS = new Set(['layout', 'hud']);
const HAZE_DUST_TOKENS = new Set(['haze', 'fog', 'dust', 'particle', 'particles']);
const SKY_TOKENS = new Set(['sky', 'skydome', 'skybox']);

function tokenizeNameHost(name) {
  return String(name || '')
    .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

function classifyExemptHost(obj, userRegexes = [], parentExplicitIgnore = false) {
  if (parentExplicitIgnore) return 'userData.spatialIgnore (ancestor)';
  if (obj && obj.userData && obj.userData.spatialIgnore === true) return 'userData.spatialIgnore';
  if (obj && (obj.isPoints || obj.type === 'Points')) return 'haze/dust (Points)';
  if (obj && (obj.isSprite || obj.type === 'Sprite')) return 'haze/dust (Sprite)';
  if (obj && (obj.isLine || obj.isLineSegments || obj.isLineLoop)) return 'non-mesh (Line)';
  const nm = (obj && obj.name) || '';
  if (nm) {
    const toks = tokenizeNameHost(nm);
    for (const t of toks) {
      if (LAYOUT_TOKENS.has(t)) return 'layout (版式层)';
      if (HAZE_DUST_TOKENS.has(t)) return 'haze/dust (雾和尘)';
      if (SKY_TOKENS.has(t)) return 'sky (天空球)';
    }
    for (const re of userRegexes) {
      if (re.test(nm)) return '--whitelist';
    }
  }
  return null;
}

function classifyAerialHost(obj, aerialLowerSet) {
  if (obj && obj.userData && obj.userData.aerial === true) return 'aerial (userData.aerial)';
  const nm = (obj && obj.name) || '';
  if (nm && aerialLowerSet.has(nm.toLowerCase())) return 'aerial (--aerial)';
  return null;
}

function computeExitCode(seenScenesCount, seenMeshesCount, spanCount) {
  if (seenScenesCount === 0 || seenMeshesCount === 0) return 1;
  return spanCount > 0 ? 2 : 0;
}

let cli;
try {
  cli = parseCli(process.argv.slice(2));
} catch (err) {
  console.error('spatial_check:', err.message);
  console.log(USAGE);
  process.exit(1);
}

if (cli.selfTest) {
  let failed = 0;
  const check = (name, cond, detail = '') => {
    if (cond) console.log(`PASS  ${name}`);
    else { failed++; console.error(`FAIL  ${name}${detail ? ': ' + detail : ''}`); }
  };
  const d = parseCli(['dummy.html']);
  check('default thresholds: overlap=3mm, float=3mm, minScreenPx=20px', d.overlapMm === 3 && d.floatMm === 3 && d.minScreenPx === 20);
  const aCli = parseCli(['dummy.html', '--aerial', 'lamp_a, lamp_b', '--aerial', 'ceiling_fan']);
  check('--aerial parses comma-separated and repeatable names', aCli.aerial.join('|') === 'lamp_a|lamp_b|ceiling_fan');
  check('default exempt: layout/hud -> layout', classifyExemptHost({ name: 'hud_layout_frame' }) === 'layout (版式层)');
  check('default exempt: fog/haze/dust -> haze/dust', classifyExemptHost({ name: 'fog_haze_plane' }) === 'haze/dust (雾和尘)');
  check('default exempt: sky/skydome -> sky', classifyExemptHost({ name: 'sky_dome' }) === 'sky (天空球)');
  check('no name-guessing for light/lamp/chandelier/pendant', ['light_1', 'desk_lamp', 'chandelier', 'pendant_a'].every((n) => !classifyExemptHost({ name: n }) && !classifyAerialHost({ name: n }, new Set())));
  check('no name-guessing for base/wall/floor/plate/backdrop', ['base_stand', 'wall_north', 'floor_main', 'ceramic_plate', 'backdrop_wall'].every((n) => !classifyExemptHost({ name: n })));
  check('explicit aerial via --aerial or userData.aerial', classifyAerialHost({ name: 'lamp_a' }, new Set(['lamp_a'])) === 'aerial (--aerial)' && classifyAerialHost({ name: 'pendant_b', userData: { aerial: true } }, new Set()) === 'aerial (userData.aerial)');
  check('exit codes unified: 0 clean, 2 findings, 1 zero-scene/zero-mesh', computeExitCode(1, 3, 0) === 0 && computeExitCode(1, 3, 1) === 2 && computeExitCode(0, 0, 0) === 1 && computeExitCode(1, 0, 0) === 1);
  console.log(`spatial_check --self-test: ${failed === 0 ? 'ALL PASSED' : `${failed} FAILED`}`);
  process.exit(failed === 0 ? 0 : 1);
}

if (cli.help || !cli.page) {
  console.log(USAGE);
  process.exit(cli.help ? 0 : 1);
}

if (!fs.existsSync(cli.page)) {
  console.error(`spatial_check: page not found: ${cli.page}`);
  process.exit(1);
}

if (
  !(Number.isInteger(cli.step) && cli.step >= 1) ||
  !(Number.isFinite(cli.unitMm) && cli.unitMm > 0) ||
  !(Number.isFinite(cli.overlapMm) && cli.overlapMm >= 0) ||
  !(Number.isFinite(cli.floatMm) && cli.floatMm >= 0) ||
  !(Number.isFinite(cli.minScreenPx) && cli.minScreenPx >= 0) ||
  !(Number.isInteger(cli.gluedFrames) && cli.gluedFrames >= 1) ||
  (cli.fps !== null && !(Number.isFinite(cli.fps) && cli.fps > 0)) ||
  (cli.from !== null && !Number.isInteger(cli.from)) ||
  (cli.to !== null && !Number.isInteger(cli.to))
) {
  console.error('spatial_check: invalid numeric option');
  process.exit(1);
}

for (const pat of cli.whitelist) {
  try {
    new RegExp(pat, 'i');
  } catch (e) {
    console.error(`spatial_check: invalid --whitelist regex "${pat}": ${e.message}`);
    process.exit(1);
  }
}

// Installed inside the browser page once after openPage() returns.
// Hooks Three.js WebGLRenderer.prototype.render across window.THREE, window.THREE3.THREE,
// T3.THREE, importmap 'three', and loaded module resources; also supports explicit
// window.__cvSpatialScenes / window.__cvSpatialHook / window.T3 fallbacks.
async function installPageSpatialInspector(cfg) {
  const STAGE_W = 1920;
  const STAGE_H = 1080;

  // Strictly 3d.md §5h three default exemption categories (never guessed from light/lamp/base/wall)
  const LAYOUT_TOKENS = new Set(['layout', 'hud']);
  const HAZE_DUST_TOKENS = new Set(['haze', 'fog', 'dust', 'particle', 'particles']);
  const SKY_TOKENS = new Set(['sky', 'skydome', 'skybox']);
  const userRegexes = (cfg.whitelist || []).map((p) => new RegExp(p, 'i'));
  const aerialLowerSet = new Set((cfg.aerial || []).map((s) => String(s).trim().toLowerCase()).filter(Boolean));

  function tokenizeName(name) {
    return String(name || '')
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean);
  }

  function classifyFullExempt(obj, parentExplicitIgnore) {
    if (parentExplicitIgnore) return 'userData.spatialIgnore (ancestor)';
    if (obj.userData && obj.userData.spatialIgnore === true) return 'userData.spatialIgnore';
    if (obj.isPoints || obj.type === 'Points') return 'haze/dust (Points)';
    if (obj.isSprite || obj.type === 'Sprite') return 'haze/dust (Sprite)';
    if (obj.isLine || obj.isLineSegments || obj.isLineLoop) return 'non-mesh (Line)';
    const nm = obj.name || '';
    if (nm) {
      const toks = tokenizeName(nm);
      for (const t of toks) {
        if (LAYOUT_TOKENS.has(t)) return 'layout (版式层)';
        if (HAZE_DUST_TOKENS.has(t)) return 'haze/dust (雾和尘)';
        if (SKY_TOKENS.has(t)) return 'sky (天空球)';
      }
      for (const re of userRegexes) {
        if (re.test(nm)) return '--whitelist';
      }
    }
    return null;
  }

  function classifyAerial(obj, displayName) {
    if (obj.userData && obj.userData.aerial === true) return 'aerial (userData.aerial)';
    const nm = obj.name || '';
    if (nm && aerialLowerSet.has(nm.toLowerCase())) return 'aerial (--aerial)';
    if (displayName && aerialLowerSet.has(String(displayName).toLowerCase())) return 'aerial (--aerial)';
    return null;
  }

  function isMaterialVisible(mat) {
    if (!mat) return true;
    if (Array.isArray(mat)) return mat.some((m) => isMaterialVisible(m));
    if (mat.visible === false) return false;
    if (mat.colorWrite === false) return false;
    if (mat.isShadowMaterial) return false;
    if (mat.transparent && typeof mat.opacity === 'number' && mat.opacity <= 1e-4) return false;
    return true;
  }

  // ---- Pure column-major 4x4 matrix / Box3 / Quaternion / projection helpers ----
  function mulMat4(a, b) {
    const out = new Float64Array(16);
    for (let col = 0; col < 4; col++) {
      const b0 = b[col * 4], b1 = b[col * 4 + 1], b2 = b[col * 4 + 2], b3 = b[col * 4 + 3];
      out[col * 4 + 0] = a[0] * b0 + a[4] * b1 + a[8] * b2 + a[12] * b3;
      out[col * 4 + 1] = a[1] * b0 + a[5] * b1 + a[9] * b2 + a[13] * b3;
      out[col * 4 + 2] = a[2] * b0 + a[6] * b1 + a[10] * b2 + a[14] * b3;
      out[col * 4 + 3] = a[3] * b0 + a[7] * b1 + a[11] * b2 + a[15] * b3;
    }
    return out;
  }

  function transformBox3(bmin, bmax, m) {
    let minX = Infinity, minY = Infinity, minZ = Infinity;
    let maxX = -Infinity, maxY = -Infinity, maxZ = -Infinity;
    const xs = [bmin.x, bmax.x], ys = [bmin.y, bmax.y], zs = [bmin.z, bmax.z];
    for (let ix = 0; ix < 2; ix++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let iz = 0; iz < 2; iz++) {
          const x = xs[ix], y = ys[iy], z = zs[iz];
          const wx = m[0] * x + m[4] * y + m[8] * z + m[12];
          const wy = m[1] * x + m[5] * y + m[9] * z + m[13];
          const wz = m[2] * x + m[6] * y + m[10] * z + m[14];
          if (wx < minX) minX = wx;
          if (wy < minY) minY = wy;
          if (wz < minZ) minZ = wz;
          if (wx > maxX) maxX = wx;
          if (wy > maxY) maxY = wy;
          if (wz > maxZ) maxZ = wz;
        }
      }
    }
    if (!Number.isFinite(minX) || !Number.isFinite(maxX)) return null;
    return { min: [minX, minY, minZ], max: [maxX, maxY, maxZ] };
  }

  function transformPoint(p, m) {
    return [
      m[0] * p[0] + m[4] * p[1] + m[8] * p[2] + m[12],
      m[1] * p[0] + m[5] * p[1] + m[9] * p[2] + m[13],
      m[2] * p[0] + m[6] * p[1] + m[10] * p[2] + m[14],
    ];
  }

  function decomposePosQuat(m) {
    const pos = [m[12], m[13], m[14]];
    let sx = Math.hypot(m[0], m[1], m[2]) || 1;
    const sy = Math.hypot(m[4], m[5], m[6]) || 1;
    const sz = Math.hypot(m[8], m[9], m[10]) || 1;
    const det =
      m[0] * (m[5] * m[10] - m[6] * m[9]) -
      m[4] * (m[1] * m[10] - m[2] * m[9]) +
      m[8] * (m[1] * m[6] - m[2] * m[5]);
    if (det < 0) sx = -sx;
    const m11 = m[0] / sx, m21 = m[1] / sx, m31 = m[2] / sx;
    const m12 = m[4] / sy, m22 = m[5] / sy, m32 = m[6] / sy;
    const m13 = m[8] / sz, m23 = m[9] / sz, m33 = m[10] / sz;
    const trace = m11 + m22 + m33;
    let qx, qy, qz, qw;
    if (trace > 0) {
      const s = 0.5 / Math.sqrt(trace + 1.0);
      qw = 0.25 / s;
      qx = (m32 - m23) * s;
      qy = (m13 - m31) * s;
      qz = (m21 - m12) * s;
    } else if (m11 > m22 && m11 > m33) {
      const s = 2.0 * Math.sqrt(Math.max(0, 1.0 + m11 - m22 - m33)) || 1;
      qw = (m32 - m23) / s;
      qx = 0.25 * s;
      qy = (m12 + m21) / s;
      qz = (m13 + m31) / s;
    } else if (m22 > m33) {
      const s = 2.0 * Math.sqrt(Math.max(0, 1.0 + m22 - m11 - m33)) || 1;
      qw = (m13 - m31) / s;
      qx = (m12 + m21) / s;
      qy = 0.25 * s;
      qz = (m23 + m32) / s;
    } else {
      const s = 2.0 * Math.sqrt(Math.max(0, 1.0 + m33 - m11 - m22)) || 1;
      qw = (m21 - m12) / s;
      qx = (m13 + m31) / s;
      qy = (m23 + m32) / s;
      qz = 0.25 * s;
    }
    const ql = Math.hypot(qx, qy, qz, qw) || 1;
    return { pos, quat: [qx / ql, qy / ql, qz / ql, qw / ql] };
  }

  function quatInvMul(camQ, meshQ) {
    // camQ^-1 * meshQ for unit quaternions
    const ax = -camQ[0], ay = -camQ[1], az = -camQ[2], aw = camQ[3];
    const bx = meshQ[0], by = meshQ[1], bz = meshQ[2], bw = meshQ[3];
    const x = ax * bw + aw * bx + ay * bz - az * by;
    const y = ay * bw + aw * by + az * bx - ax * bz;
    const z = az * bw + aw * bz + ax * by - ay * bx;
    const w = aw * bw - ax * bx - ay * by - az * bz;
    const l = Math.hypot(x, y, z, w) || 1;
    return [x / l, y / l, z / l, w / l];
  }

  function toClip(p, vp) {
    return [
      vp[0] * p[0] + vp[4] * p[1] + vp[8] * p[2] + vp[12],
      vp[1] * p[0] + vp[5] * p[1] + vp[9] * p[2] + vp[13],
      vp[2] * p[0] + vp[6] * p[1] + vp[10] * p[2] + vp[14],
      vp[3] * p[0] + vp[7] * p[1] + vp[11] * p[2] + vp[15],
    ];
  }

  function clipEdgeNearFar(c0, c1) {
    let a = c0.slice(), b = c1.slice();
    const planes = [
      (c) => c[2] + c[3],         // z >= -w (near)
      (c) => c[3] - c[2],         // z <=  w (far)
      (c) => c[3] - 1e-5,         // w > 0
    ];
    for (const fn of planes) {
      const da = fn(a), db = fn(b);
      if (da < 0 && db < 0) return null;
      if (da < 0) {
        const t = da / (da - db);
        a = [
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
          a[3] + (b[3] - a[3]) * t,
        ];
      } else if (db < 0) {
        const t = da / (da - db);
        b = [
          a[0] + (b[0] - a[0]) * t,
          a[1] + (b[1] - a[1]) * t,
          a[2] + (b[2] - a[2]) * t,
          a[3] + (b[3] - a[3]) * t,
        ];
      }
    }
    return [a, b];
  }

  function clipToScreen(c) {
    const invW = 1 / c[3];
    return [
      (c[0] * invW * 0.5 + 0.5) * STAGE_W,
      (0.5 - c[1] * invW * 0.5) * STAGE_H,
    ];
  }

  // Liang-Barsky 2D segment clip against [0, W] x [0, H]
  function clip2DSegment(x0, y0, x1, y1, W, H) {
    let t0 = 0, t1 = 1;
    const dx = x1 - x0, dy = y1 - y0;
    const tests = [
      [-dx, x0],
      [dx, W - x0],
      [-dy, y0],
      [dy, H - y0],
    ];
    for (const [p, q] of tests) {
      if (Math.abs(p) < 1e-12) {
        if (q < 0) return null;
      } else {
        const r = q / p;
        if (p < 0) {
          if (r > t1) return null;
          if (r > t0) t0 = r;
        } else {
          if (r < t0) return null;
          if (r < t1) t1 = r;
        }
      }
    }
    return [x0 + dx * t0, y0 + dy * t0, x0 + dx * t1, y0 + dy * t1];
  }

  const BOX_EDGES = [
    [0, 1], [2, 3], [4, 5], [6, 7],
    [0, 2], [1, 3], [4, 6], [5, 7],
    [0, 4], [1, 5], [2, 6], [3, 7],
  ];

  function projectBoxScreenPx(bmin, bmax, vp) {
    const cs = [];
    for (let ix = 0; ix < 2; ix++) {
      for (let iy = 0; iy < 2; iy++) {
        for (let iz = 0; iz < 2; iz++) {
          cs.push(toClip([ix ? bmax[0] : bmin[0], iy ? bmax[1] : bmin[1], iz ? bmax[2] : bmin[2]], vp));
        }
      }
    }
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
    let any = false;
    for (const [i, j] of BOX_EDGES) {
      const seg = clipEdgeNearFar(cs[i], cs[j]);
      if (!seg) continue;
      any = true;
      const p0 = clipToScreen(seg[0]);
      const p1 = clipToScreen(seg[1]);
      if (p0[0] < minX) minX = p0[0];
      if (p0[1] < minY) minY = p0[1];
      if (p0[0] > maxX) maxX = p0[0];
      if (p0[1] > maxY) maxY = p0[1];
      if (p1[0] < minX) minX = p1[0];
      if (p1[1] < minY) minY = p1[1];
      if (p1[0] > maxX) maxX = p1[0];
      if (p1[1] > maxY) maxY = p1[1];
    }
    if (!any) return 0;
    const vx0 = Math.max(0, minX), vy0 = Math.max(0, minY);
    const vx1 = Math.min(STAGE_W, maxX), vy1 = Math.min(STAGE_H, maxY);
    const vw = Math.max(0, vx1 - vx0);
    const vh = Math.max(0, vy1 - vy0);
    return +(Math.max(vw, vh)).toFixed(1);
  }

  function projectSegScreenPx(p0, p1, vp) {
    const seg = clipEdgeNearFar(toClip(p0, vp), toClip(p1, vp));
    if (!seg) return 0;
    const s0 = clipToScreen(seg[0]);
    const s1 = clipToScreen(seg[1]);
    const clipped = clip2DSegment(s0[0], s0[1], s1[0], s1[1], STAGE_W, STAGE_H);
    if (!clipped) return 0;
    return +(Math.hypot(clipped[2] - clipped[0], clipped[3] - clipped[1])).toFixed(1);
  }

  function isPostQuadScene(renderer, scene, camera) {
    if (!scene || !scene.isScene || !camera || !camera.isCamera) return true;
    if (scene.userData && scene.userData.spatialIgnore === true) return true;
    if (camera.isCubeCamera) return true;
    try {
      const rt = renderer && typeof renderer.getRenderTarget === 'function' ? renderer.getRenderTarget() : null;
      if (rt && rt.isWebGLCubeRenderTarget) return true;
    } catch {}
    if (
      camera.isOrthographicCamera &&
      Math.abs(camera.left + 1) < 1e-4 &&
      Math.abs(camera.right - 1) < 1e-4 &&
      Math.abs(camera.top - 1) < 1e-4 &&
      Math.abs(camera.bottom + 1) < 1e-4 &&
      scene.children && scene.children.length <= 1
    ) {
      return true;
    }
    return false;
  }

  function activeShotLabel(renderer, scene, frame) {
    if (scene && scene.userData && (scene.userData.shot || scene.userData.seg || scene.userData.name)) {
      return String(scene.userData.shot || scene.userData.seg || scene.userData.name);
    }
    if (scene && scene.name) return String(scene.name);
    try {
      const el = renderer && renderer.domElement;
      const segEl = el && typeof el.closest === 'function' ? el.closest('[data-seg]') : null;
      if (segEl && segEl.dataset && segEl.dataset.seg) return String(segEl.dataset.seg);
    } catch {}
    const T = window.T3 || (typeof T3 !== 'undefined' ? T3 : null);
    if (T && (T.currentShot || T.shot)) return String(T.currentShot || T.shot);
    const stage = document.getElementById('stage');
    if (stage) {
      const vis = [];
      for (const ch of stage.children) {
        if (ch.dataset && ch.dataset.seg && ch.style.display !== 'none') vis.push(ch.dataset.seg);
      }
      if (vis.length) return vis.join('+');
    }
    return `f${frame}`;
  }

  function meshDisplayName(mesh, parentNamed, idx) {
    if (mesh.name) return mesh.name;
    const gType = (mesh.geometry && mesh.geometry.type) || 'Mesh';
    return parentNamed ? `${parentNamed}/${gType}#${idx}` : `${gType}#${mesh.id != null ? mesh.id : idx}`;
  }

  function snapshotScene(renderer, scene, camera, frame) {
    scene.updateMatrixWorld(true);
    camera.updateMatrixWorld(true);
    if (camera.matrixWorldInverse && typeof camera.matrixWorldInverse.copy === 'function') {
      camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
    }
    const camWorldEl = camera.matrixWorld.elements;
    const camInvEl = camera.matrixWorldInverse.elements;
    const camProjEl = camera.projectionMatrix.elements;
    const vp = mulMat4(camProjEl, camInvEl);
    const camPose = decomposePosQuat(camWorldEl);

    const meshes = [];
    const exempts = [];
    const nameCounts = new Map();
    let whitelistedCount = 0;
    let unnamedIdx = 0;

    function walk(obj, ancestors, parentExplicitIgnore, parentGroup, parentNamed) {
      if (!obj || !obj.visible) return;
      const fullExemptReason = classifyFullExempt(obj, parentExplicitIgnore);
      const nextExplicitIgnore = parentExplicitIgnore || !!(obj.userData && obj.userData.spatialIgnore === true);
      const group = (obj.userData && obj.userData.spatialGroup != null) ? String(obj.userData.spatialGroup) : parentGroup;
      const nm = obj.name || '';
      const named = nm || parentNamed;

      if (obj.isMesh) {
        if (fullExemptReason) {
          whitelistedCount++;
          const exName = meshDisplayName(obj, parentNamed, ++unnamedIdx);
          exempts.push({ name: exName, scope: 'all', reason: fullExemptReason });
        } else if (isMaterialVisible(obj.material)) {
          const geo = obj.geometry;
          const posAttr = geo && geo.attributes && geo.attributes.position;
          if (posAttr && posAttr.count > 0) {
            if (!geo.boundingBox || obj._cvPosVer !== posAttr.version) {
              geo.computeBoundingBox();
              obj._cvPosVer = posAttr.version;
            }
            const lb = geo.boundingBox;
            if (lb && !lb.isEmpty()) {
              const baseName = meshDisplayName(obj, parentNamed, ++unnamedIdx);
              if (obj.isInstancedMesh && typeof obj.count === 'number') {
                if (obj.count > 0 && obj.count <= 128 && obj.instanceMatrix && obj.instanceMatrix.array) {
                  const arr = obj.instanceMatrix.array;
                  const instGroup = group || `inst:${obj.uuid}`;
                  for (let k = 0; k < obj.count; k++) {
                    const im = arr.subarray(k * 16, k * 16 + 16);
                    const wm = mulMat4(obj.matrixWorld.elements, im);
                    const wb = transformBox3(lb.min, lb.max, wm);
                    if (!wb) continue;
                    const pose = decomposePosQuat(wm);
                    const localPos = transformPoint(pose.pos, camInvEl);
                    const localQuat = quatInvMul(camPose.quat, pose.quat);
                    const rawName = `${baseName}#${k}`;
                    const cnt = (nameCounts.get(rawName) || 0) + 1;
                    nameCounts.set(rawName, cnt);
                    const instName = cnt > 1 ? `${rawName}[${cnt}]` : rawName;
                    const aerialReason = classifyAerial(obj, instName);
                    if (aerialReason) exempts.push({ name: instName, scope: 'float', reason: aerialReason });
                    meshes.push({
                      uid: `${obj.uuid}#${k}`,
                      name: instName,
                      ancestors: ancestors.slice(),
                      spatialGroup: instGroup,
                      aerialReason,
                      min: wb.min,
                      max: wb.max,
                      worldPos: pose.pos,
                      worldQuat: pose.quat,
                      localPos,
                      localQuat,
                      screenPx: projectBoxScreenPx(wb.min, wb.max, vp),
                    });
                  }
                } else {
                  whitelistedCount++;
                  exempts.push({ name: baseName, scope: 'all', reason: 'instanced(>128)' });
                }
              } else {
                const wm = obj.matrixWorld.elements;
                let wb;
                if (obj.isSkinnedMesh && typeof obj.computeBoundingBox === 'function') {
                  obj.computeBoundingBox();
                  wb = obj.boundingBox && !obj.boundingBox.isEmpty()
                    ? transformBox3(obj.boundingBox.min, obj.boundingBox.max, wm)
                    : transformBox3(lb.min, lb.max, wm);
                } else {
                  wb = transformBox3(lb.min, lb.max, wm);
                }
                if (wb) {
                  const pose = decomposePosQuat(wm);
                  const localPos = transformPoint(pose.pos, camInvEl);
                  const localQuat = quatInvMul(camPose.quat, pose.quat);
                  const cnt = (nameCounts.get(baseName) || 0) + 1;
                  nameCounts.set(baseName, cnt);
                  const meshName = cnt > 1 ? `${baseName}[${cnt}]` : baseName;
                  const aerialReason = classifyAerial(obj, meshName);
                  if (aerialReason) exempts.push({ name: meshName, scope: 'float', reason: aerialReason });
                  meshes.push({
                    uid: obj.uuid,
                    name: meshName,
                    ancestors: ancestors.slice(),
                    spatialGroup: group,
                    aerialReason,
                    min: wb.min,
                    max: wb.max,
                    worldPos: pose.pos,
                    worldQuat: pose.quat,
                    localPos,
                    localQuat,
                    screenPx: projectBoxScreenPx(wb.min, wb.max, vp),
                  });
                }
              }
            }
          }
        }
      } else if (
        fullExemptReason &&
        (obj.isPoints || obj.type === 'Points' || obj.isSprite || obj.type === 'Sprite' || obj.isLine || obj.isLineSegments || obj.isLineLoop)
      ) {
        whitelistedCount++;
        const exName = nm || `${obj.type || 'Object'}#${obj.id != null ? obj.id : ++unnamedIdx}`;
        exempts.push({ name: exName, scope: 'all', reason: fullExemptReason });
      }

      if (obj.children && obj.children.length) {
        const nextAnc = obj.uuid ? ancestors.concat(obj.uuid) : ancestors;
        for (const ch of obj.children) {
          walk(ch, nextAnc, nextExplicitIgnore, group, named);
        }
      }
    }

    walk(scene, [], false, null, '');

    // Compute per-frame Check 1 (overlap) and Check 2 (float) immediately while vp is live
    const unitMm = cfg.unitMm;
    const overlapWorld = cfg.overlapMm / unitMm;
    const floatWorld = cfg.floatMm / unitMm;
    const minScreenPx = Number.isFinite(cfg.minScreenPx) ? cfg.minScreenPx : 20;
    const ovThresh = overlapWorld > 0 ? Math.max(1e-6, overlapWorld - 1e-7) : 1e-6;
    const flThresh = floatWorld > 0 ? Math.max(1e-6, floatWorld - 1e-7) : 1e-6;
    const checkSameGroup = !!cfg.checkSameGroup;
    const shot = activeShotLabel(renderer, scene, frame);
    const ancSets = meshes.map((m) => new Set(m.ancestors));

    const overlaps = [];
    for (let i = 0; i < meshes.length; i++) {
      const a = meshes[i];
      for (let j = i + 1; j < meshes.length; j++) {
        const b = meshes[j];
        if (ancSets[i].has(b.uid) || ancSets[j].has(a.uid)) continue;
        if (!checkSameGroup && a.spatialGroup != null && a.spatialGroup === b.spatialGroup) continue;

        const ix0 = Math.max(a.min[0], b.min[0]), ix1 = Math.min(a.max[0], b.max[0]);
        const iy0 = Math.max(a.min[1], b.min[1]), iy1 = Math.min(a.max[1], b.max[1]);
        const iz0 = Math.max(a.min[2], b.min[2]), iz1 = Math.min(a.max[2], b.max[2]);
        const ix = ix1 - ix0, iy = iy1 - iy0, iz = iz1 - iz0;

        let depthWorld = 0;
        let ibMin = null, ibMax = null;
        if (ix > ovThresh && iy > ovThresh && iz > ovThresh) {
          depthWorld = Math.min(ix, iy, iz);
          ibMin = [ix0, iy0, iz0];
          ibMax = [ix1, iy1, iz1];
        } else {
          // Handle a solid mesh piercing a zero-thickness flat plane (e.g., PlaneGeometry floor or wall)
          const aSz = [a.max[0] - a.min[0], a.max[1] - a.min[1], a.max[2] - a.min[2]];
          const bSz = [b.max[0] - b.min[0], b.max[1] - b.min[1], b.max[2] - b.min[2]];
          const pairs = [[a, aSz, b, bSz], [b, bSz, a, aSz]];
          for (const [pl, pSz, sol, sSz] of pairs) {
            if (depthWorld > 0) break;
            for (let ax = 0; ax < 3; ax++) {
              const o1 = (ax + 1) % 3, o2 = (ax + 2) % 3;
              if (pSz[ax] < 1e-6 && pSz[o1] > 1e-3 && pSz[o2] > 1e-3 && sSz[ax] > ovThresh * 2) {
                const ov1 = Math.min(pl.max[o1], sol.max[o1]) - Math.max(pl.min[o1], sol.min[o1]);
                const ov2 = Math.min(pl.max[o2], sol.max[o2]) - Math.max(pl.min[o2], sol.min[o2]);
                if (ov1 > ovThresh && ov2 > ovThresh) {
                  const pCoord = (pl.min[ax] + pl.max[ax]) * 0.5;
                  const penLo = pCoord - sol.min[ax];
                  const penHi = sol.max[ax] - pCoord;
                  if (penLo > ovThresh && penHi > ovThresh) {
                    depthWorld = Math.min(penLo, penHi, ov1, ov2);
                    ibMin = [Math.max(a.min[0], b.min[0]), Math.max(a.min[1], b.min[1]), Math.max(a.min[2], b.min[2])];
                    ibMax = [Math.min(a.max[0], b.max[0]), Math.min(a.max[1], b.max[1]), Math.min(a.max[2], b.max[2])];
                    ibMin[ax] = pCoord - depthWorld * 0.5;
                    ibMax[ax] = pCoord + depthWorld * 0.5;
                    break;
                  }
                }
              }
            }
          }
        }

        if (depthWorld > ovThresh && ibMin && ibMax) {
          const mm = +(depthWorld * unitMm).toFixed(2);
          const screenPx = projectBoxScreenPx(ibMin, ibMax, vp);
          if (screenPx >= minScreenPx - 1e-6) {
            const [objA, objB] = a.name <= b.name ? [a.name, b.name] : [b.name, a.name];
            overlaps.push({ shot, frame, kind: 'overlap', objA, objB, mm, screen_px: screenPx });
          }
        }
      }
    }

    // Check 2 — Floating (support surface determined strictly geometrically: closest real surface directly below)
    const eps = Math.max(overlapWorld, 0.002);
    const floats = [];
    for (let i = 0; i < meshes.length; i++) {
      const m = meshes[i];
      if (m.aerialReason) continue;

      let embedded = false;
      let nearest = null;
      for (let j = 0; j < meshes.length; j++) {
        if (i === j) continue;
        const o = meshes[j];
        if (ancSets[i].has(o.uid) || ancSets[j].has(m.uid)) continue;
        // XZ AABB overlap
        const ox = Math.min(m.max[0], o.max[0]) - Math.max(m.min[0], o.min[0]);
        const oz = Math.min(m.max[2], o.max[2]) - Math.max(m.min[2], o.min[2]);
        if (ox <= 1e-6 || oz <= 1e-6) continue;
        // If m's bottom is sunk inside a thicker lower object or m pierces a zero-thickness plane, it is intersecting (Check 1), not floating
        const oThick = o.max[1] - o.min[1];
        if (
          (o.min[1] < m.min[1] - eps && o.max[1] > m.min[1] + eps) ||
          (oThick < 1e-5 && o.min[1] > m.min[1] + eps && o.max[1] < m.max[1] - eps)
        ) {
          embedded = true;
          break;
        }
        if (o.max[1] <= m.min[1] + eps) {
          if (!nearest || o.max[1] > nearest.max[1]) nearest = o;
        }
      }
      if (embedded || !nearest) continue;
      const gapWorld = m.min[1] - nearest.max[1];
      if (gapWorld > flThresh) {
        const cx = (Math.max(m.min[0], nearest.min[0]) + Math.min(m.max[0], nearest.max[0])) * 0.5;
        const cz = (Math.max(m.min[2], nearest.min[2]) + Math.min(m.max[2], nearest.max[2])) * 0.5;
        const screenPx = projectSegScreenPx([cx, nearest.max[1], cz], [cx, m.min[1], cz], vp);
        if (screenPx >= minScreenPx - 1e-6) {
          floats.push({
            shot,
            frame,
            kind: 'float',
            objA: m.name,
            objB: nearest.name,
            mm: +(gapWorld * unitMm).toFixed(2),
            screen_px: screenPx,
          });
        }
      }
    }

    return {
      sceneId: scene.uuid || shot,
      shot,
      cameraName: camera.name || 'camera',
      camPos: camPose.pos,
      camQuat: camPose.quat,
      meshCount: meshes.length,
      whitelistedCount,
      exempts,
      overlaps,
      floats,
      poses: meshes.map((m) => ({
        uid: m.uid,
        name: m.name,
        worldPos: m.worldPos,
        worldQuat: m.worldQuat,
        localPos: m.localPos,
        localQuat: m.localQuat,
        screenPx: m.screenPx,
      })),
    };
  }

  const S = (window.__cvSpatial = {
    capturing: false,
    curFrame: 0,
    frameCaptures: new Map(),
    hookedMods: 0,
    hookErrors: [],
    attachThree(mod) {
      if (!mod || typeof mod !== 'object') return false;
      let hookedAny = false;

      const recordRender = (renderer, scene, camera, phase) => {
        if (!S.capturing || !scene || !scene.isScene || !camera || !camera.isCamera) return;
        if (isPostQuadScene(renderer, scene, camera)) return;
        try {
          const sid = scene.uuid || 'scene';
          const prev = S.frameCaptures.get(sid);
          const isOverride = scene.overrideMaterial != null;
          const upgradeFromBefore = prev && prev.phase === 'before' && phase === 'after' && (!isOverride || prev.isOverride);
          if (!prev || (prev.isOverride && !isOverride) || upgradeFromBefore) {
            const snap = snapshotScene(renderer, scene, camera, S.curFrame);
            snap.isOverride = isOverride;
            snap.phase = phase;
            S.frameCaptures.set(sid, snap);
          }
        } catch (e) {
          S.hookErrors.push(String((e && e.message) || e));
        }
      };

      // Primary hook: Scene.prototype.onAfterRender (+ onBeforeRender fallback).
      // In Three.js r128..r187+, WebGLRenderer sets `this.render` as an own instance property
      // inside its constructor (not on WebGLRenderer.prototype), whereas `WebGLRenderer.render()`
      // always invokes `scene.onBeforeRender(_this, scene, camera, _currentRenderTarget)` and
      // `scene.onAfterRender(_this, scene, camera)` on Scene.prototype — catching already-created
      // module-scoped renderers and scenes without modifying any template file.
      if (mod.Scene && mod.Scene.prototype) {
        const sp = mod.Scene.prototype;
        if (!sp.onAfterRender || !sp.onAfterRender.__cvSpatialWrap) {
          const origAfter = typeof sp.onAfterRender === 'function' ? sp.onAfterRender : null;
          const wrappedAfter = function (renderer, scene, camera) {
            const ret = origAfter ? origAfter.apply(this, arguments) : undefined;
            recordRender(renderer, scene || this, camera, 'after');
            return ret;
          };
          wrappedAfter.__cvSpatialWrap = 1;
          sp.onAfterRender = wrappedAfter;
          hookedAny = true;
        }
        if (!sp.onBeforeRender || !sp.onBeforeRender.__cvSpatialWrap) {
          const origBefore = typeof sp.onBeforeRender === 'function' ? sp.onBeforeRender : null;
          const wrappedBefore = function (renderer, scene, camera) {
            const ret = origBefore ? origBefore.apply(this, arguments) : undefined;
            recordRender(renderer, scene || this, camera, 'before');
            return ret;
          };
          wrappedBefore.__cvSpatialWrap = 1;
          sp.onBeforeRender = wrappedBefore;
          hookedAny = true;
        }
      }

      // Secondary hook: WebGLRenderer.prototype.render (for builds or custom renderers that put render on prototype)
      if (mod.WebGLRenderer && mod.WebGLRenderer.prototype) {
        const proto = mod.WebGLRenderer.prototype;
        if (typeof proto.render === 'function' && !proto.render.__cvSpatialWrap) {
          const origRender = proto.render;
          const wrapped = function (scene, camera) {
            const ret = origRender.apply(this, arguments);
            recordRender(this, scene, camera, 'after');
            return ret;
          };
          wrapped.__cvSpatialWrap = 1;
          proto.render = wrapped;
          hookedAny = true;
        }
      }

      if (hookedAny) S.hookedMods++;
      return hookedAny;
    },
  });

  // Discover Three.js modules from globals, importmap, resource list, and inline module imports
  S.attachThree(window.THREE);
  S.attachThree(window.THREE3 && window.THREE3.THREE);
  S.attachThree(window.T3 && window.T3.THREE);

  const candidateUrls = new Set();
  for (const sc of document.querySelectorAll('script[type="importmap"]')) {
    try {
      const map = JSON.parse(sc.textContent || '{}');
      if (map && map.imports) {
        if (map.imports.three) candidateUrls.add('three');
        for (const [k, v] of Object.entries(map.imports)) {
          if (k === 'three' || /three(?:\.(?:module|core))?(?:\.min)?\.m?js/i.test(String(v))) {
            try { candidateUrls.add(new URL(v, document.baseURI).href); } catch {}
          }
        }
      }
    } catch {}
  }
  try {
    for (const e of performance.getEntriesByType('resource')) {
      if (/three(?:\.(?:module|core))?(?:\.min)?\.m?js(?:[?#]|$)/i.test(e.name)) candidateUrls.add(e.name);
    }
  } catch {}
  for (const sc of document.querySelectorAll('script[type="module"]')) {
    const txt = sc.textContent || '';
    for (const m of txt.matchAll(/from\s+['"]([^'"]*three[^'"]*)['"]/g)) {
      if (m[1] === 'three') candidateUrls.add('three');
      else { try { candidateUrls.add(new URL(m[1], document.baseURI).href); } catch {} }
    }
  }
  for (const u of candidateUrls) {
    try { S.attachThree(await import(u)); } catch {}
  }

  // Fallback traps if a lazy script assigns window.THREE or window.THREE3 during seek
  if (!window.THREE) {
    let val;
    try {
      Object.defineProperty(window, 'THREE', {
        configurable: true, enumerable: true,
        get() { return val; },
        set(x) { val = x; S.attachThree(x); },
      });
    } catch {}
  }
  if (!window.THREE3) {
    let val3;
    try {
      Object.defineProperty(window, 'THREE3', {
        configurable: true, enumerable: true,
        get() { return val3; },
        set(x) { val3 = x; if (x && x.THREE) S.attachThree(x.THREE); },
      });
    } catch {}
  }

  function collectFallbackScenes(frame) {
    const list = [];
    const pushItem = (it) => {
      if (!it || typeof it !== 'object') return;
      if (it.scene && it.scene.isScene && it.camera && it.camera.isCamera) list.push(it);
    };
    const reg = window.__cvSpatialScenes || window.__qcrvSpatialScenes;
    if (typeof reg === 'function') {
      const r = reg(frame);
      if (Array.isArray(r)) r.forEach(pushItem); else pushItem(r);
    } else if (Array.isArray(reg)) {
      reg.forEach(pushItem);
    } else if (reg) {
      pushItem(reg);
    }
    const hk = window.__cvSpatialHook || window.__qcrvSpatialHook;
    if (hk && typeof hk.getScenes === 'function') {
      const r = hk.getScenes(frame);
      if (Array.isArray(r)) r.forEach(pushItem); else pushItem(r);
    }
    const T = window.T3 || (typeof T3 !== 'undefined' ? T3 : null);
    if (T && T.spatialScenes) {
      const r = typeof T.spatialScenes === 'function' ? T.spatialScenes(frame) : T.spatialScenes;
      if (Array.isArray(r)) r.forEach(pushItem); else pushItem(r);
    }
    if (!list.length && window.scene && window.scene.isScene && window.camera && window.camera.isCamera) {
      list.push({ scene: window.scene, camera: window.camera, renderer: window.renderer || null });
    }
    for (const it of list) {
      const sid = it.scene.uuid || it.name || 'fallback';
      if (!S.frameCaptures.has(sid)) {
        const snap = snapshotScene(it.renderer || null, it.scene, it.camera, frame);
        if (it.shot || it.name) snap.shot = String(it.shot || it.name);
        S.frameCaptures.set(sid, snap);
      }
    }
  }

  function seekPage(frame, fps) {
    const t = (frame + 0.5) / fps;
    const T = window.T3 || (typeof T3 !== 'undefined' ? T3 : null);
    const cv = window.__cv || window.__qcrv;
    if (cv && typeof cv.seek === 'function' && T && typeof T.seek === 'function') {
      cv.seek(t);
      return 'T3.seek';
    }
    if (T && typeof T.seek === 'function') {
      T.seek(t);
      return 'T3.seek';
    }
    if (typeof window.renderAt === 'function') {
      window.renderAt(frame, t);
      return 'renderAt';
    }
    if (typeof window.__go === 'function') {
      window.__go(frame);
      return '__go';
    }
    return 'none';
  }

  S.stepBatch = function (frames, fps) {
    const out = [];
    for (const f of frames) {
      S.curFrame = f;
      S.frameCaptures = new Map();
      S.capturing = true;
      let driver = 'none';
      try {
        driver = seekPage(f, fps);
      } finally {
        S.capturing = false;
      }
      if (S.frameCaptures.size === 0) collectFallbackScenes(f);
      const scenes = [];
      for (const snap of S.frameCaptures.values()) {
        delete snap.isOverride;
        delete snap.phase;
        scenes.push(snap);
      }
      out.push({ frame: f, driver, scenes });
    }
    return { batch: out, hookErrors: S.hookErrors.splice(0) };
  };

  return { hookedMods: S.hookedMods };
}

// ---- Host-side analysis & reporting ----
function vecDist(a, b) {
  return Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
}

function quatAngle(a, b) {
  const dot = Math.min(1, Math.abs(a[0] * b[0] + a[1] * b[1] + a[2] * b[2] + a[3] * b[3]));
  return 2 * Math.acos(dot);
}

function summarizeOverlapFloatSpans(perFrameList, step) {
  const byKey = new Map();
  for (const r of perFrameList) {
    const k = `${r.shot}|${r.kind}|${r.objA}|${r.objB}`;
    let arr = byKey.get(k);
    if (!arr) { arr = []; byKey.set(k, arr); }
    arr.push(r);
  }
  const spans = [];
  for (const arr of byKey.values()) {
    arr.sort((a, b) => a.frame - b.frame);
    let cur = null;
    const flush = () => { if (cur) spans.push(cur); cur = null; };
    for (const r of arr) {
      if (cur && r.frame <= cur.frame_end + step) {
        cur.frame_end = r.frame;
        cur.frame_count++;
        if (r.mm > cur.max_mm) cur.max_mm = r.mm;
        if (r.screen_px > cur.worst_screen_px || (r.screen_px === cur.worst_screen_px && r.mm > cur.worst_mm)) {
          cur.worst_frame = r.frame;
          cur.worst_mm = r.mm;
          cur.worst_screen_px = r.screen_px;
        }
      } else {
        flush();
        cur = {
          shot: r.shot,
          kind: r.kind,
          objA: r.objA,
          objB: r.objB,
          frame_start: r.frame,
          frame_end: r.frame,
          frame_count: 1,
          worst_frame: r.frame,
          worst_mm: r.mm,
          max_mm: r.mm,
          worst_screen_px: r.screen_px,
        };
      }
    }
    flush();
  }
  return spans;
}

function analyzeGluedToCamera(sceneHistory, { gluedFrames, unitMm, minScreenPx = 20 }) {
  // sceneHistory: Map<sceneKey, Array<{ frame, shot, cameraName, camPos, camQuat, poses }>>
  // Detects two forms of camera-glued meshes while rejecting world-static meshes on slow camera moves:
  //   1. local-pose: fixed in camera-local space (position + orientation, e.g. camera child or pos+quat copy)
  //   2. pos-copy:   fixed world offset from camera while camera translates (e.g. position.copy(cam.position) without quat copy)
  const spans = [];
  const perFrame = [];
  const CAM_POS_EPS = 1e-4;
  const CAM_ROT_EPS = 1e-4;
  const LOCAL_POS_EPS = 1e-3;
  const LOCAL_ROT_EPS = 1e-3;
  const MIN_CAM_TRAVEL = 5 * LOCAL_POS_EPS;
  const MIN_CAM_ROT = 5 * LOCAL_ROT_EPS;
  const minMoveSteps = Math.max(1, gluedFrames - 1);

  const subVec = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];

  for (const entries of sceneHistory.values()) {
    entries.sort((a, b) => a.frame - b.frame);
    const localSpansByUid = new Map(); // uid -> Array<[f0, f1]>

    // ---- Pass 1: camera-local rigid attachment (position + orientation) ----
    const active = new Map(); // uid -> run state
    const makeRun = (cur, p) => ({
      name: p.name,
      shot: cur.shot,
      cameraName: cur.cameraName,
      frameStart: cur.frame,
      frameEnd: cur.frame,
      frameCount: 1,
      camMoveSteps: 0,
      camTravel: 0,
      camRotTravel: 0,
      meshWorldTravel: 0,
      meshWorldRot: 0,
      maxLocalPos: 0,
      maxLocalRot: 0,
      worstFrame: cur.frame,
      worstScreenPx: p.screenPx,
      anchorPose: p,
      lastPose: p,
      frameHits: [{ frame: cur.frame, shot: cur.shot, localPosDelta: 0, screenPx: p.screenPx }],
    });

    const finalizeLocal = (uid, run) => {
      active.delete(uid);
      if (run.frameCount < gluedFrames || run.camMoveSteps < minMoveSteps) return;
      const camMovedEnough = run.camTravel >= MIN_CAM_TRAVEL || run.camRotTravel >= MIN_CAM_ROT;
      if (!camMovedEnough) return;
      const meshMovedWithCam =
        (run.camTravel >= MIN_CAM_TRAVEL && run.meshWorldTravel >= Math.max(2 * LOCAL_POS_EPS, 0.25 * run.camTravel)) ||
        (run.camRotTravel >= MIN_CAM_ROT && (
          run.meshWorldRot >= Math.max(2 * LOCAL_ROT_EPS, 0.25 * run.camRotTravel) ||
          run.meshWorldTravel >= 2 * LOCAL_POS_EPS
        ));
      if (!meshMovedWithCam) return;
      const driftSmallVsCam =
        (run.camTravel < MIN_CAM_TRAVEL || run.maxLocalPos <= 0.1 * run.camTravel) &&
        (run.camRotTravel < MIN_CAM_ROT || run.maxLocalRot <= 0.1 * run.camRotTravel);
      if (!driftSmallVsCam) return;
      if (run.worstScreenPx < minScreenPx - 1e-6) return;

      const driftMm = +(run.maxLocalPos * unitMm).toFixed(2);
      spans.push({
        shot: run.shot,
        kind: 'glued',
        glued_mode: 'local_pose',
        objA: run.name,
        objB: run.cameraName,
        frame_start: run.frameStart,
        frame_end: run.frameEnd,
        frame_count: run.frameCount,
        cam_move_steps: run.camMoveSteps,
        cam_travel_mm: +(run.camTravel * unitMm).toFixed(1),
        worst_frame: run.worstFrame,
        worst_mm: driftMm,
        max_mm: driftMm,
        max_local_rot_rad: +run.maxLocalRot.toFixed(6),
        worst_screen_px: run.worstScreenPx,
      });
      if (!localSpansByUid.has(uid)) localSpansByUid.set(uid, []);
      localSpansByUid.get(uid).push([run.frameStart, run.frameEnd]);
      for (const fHit of run.frameHits) {
        perFrame.push({
          shot: fHit.shot,
          frame: fHit.frame,
          kind: 'glued',
          objA: run.name,
          objB: run.cameraName,
          mm: +(fHit.localPosDelta * unitMm).toFixed(2),
          screen_px: fHit.screenPx,
        });
      }
    };

    let prevEntry = null;
    for (const cur of entries) {
      const curPoses = new Map(cur.poses.map((p) => [p.uid, p]));
      if (!prevEntry) {
        for (const p of cur.poses) active.set(p.uid, makeRun(cur, p));
        prevEntry = cur;
        continue;
      }

      const camDeltaPos = vecDist(cur.camPos, prevEntry.camPos);
      const camDeltaRot = quatAngle(cur.camQuat, prevEntry.camQuat);
      const camMoved = camDeltaPos > CAM_POS_EPS || camDeltaRot > CAM_ROT_EPS;

      for (const [uid, run] of [...active.entries()]) {
        if (!curPoses.has(uid)) finalizeLocal(uid, run);
      }

      for (const p of cur.poses) {
        const run = active.get(p.uid);
        if (!run) {
          active.set(p.uid, makeRun(cur, p));
          continue;
        }
        const dLocalPos = vecDist(p.localPos, run.lastPose.localPos);
        const dLocalRot = quatAngle(p.localQuat, run.lastPose.localQuat);
        const cumLocalPos = vecDist(p.localPos, run.anchorPose.localPos);
        const cumLocalRot = quatAngle(p.localQuat, run.anchorPose.localQuat);

        if (dLocalPos < LOCAL_POS_EPS && dLocalRot < LOCAL_ROT_EPS && cumLocalPos < LOCAL_POS_EPS * 2 && cumLocalRot < LOCAL_ROT_EPS * 2) {
          if (camMoved) {
            const dWorldPos = vecDist(p.worldPos, run.lastPose.worldPos);
            const dWorldRot = quatAngle(p.worldQuat, run.lastPose.worldQuat);
            run.frameEnd = cur.frame;
            run.frameCount++;
            run.camMoveSteps++;
            run.camTravel += camDeltaPos;
            run.camRotTravel += camDeltaRot;
            run.meshWorldTravel += dWorldPos;
            run.meshWorldRot += dWorldRot;
            const effPos = Math.max(dLocalPos, cumLocalPos);
            const effRot = Math.max(dLocalRot, cumLocalRot);
            if (effPos > run.maxLocalPos) run.maxLocalPos = effPos;
            if (effRot > run.maxLocalRot) run.maxLocalRot = effRot;
            if (p.screenPx > run.worstScreenPx) {
              run.worstScreenPx = p.screenPx;
              run.worstFrame = cur.frame;
            }
            run.frameHits.push({ frame: cur.frame, shot: cur.shot, localPosDelta: dLocalPos, screenPx: p.screenPx });
          } else if (run.camMoveSteps === 0) {
            Object.assign(run, makeRun(cur, p));
          } else {
            run.frameEnd = cur.frame;
            run.frameHits.push({ frame: cur.frame, shot: cur.shot, localPosDelta: dLocalPos, screenPx: p.screenPx });
          }
          run.lastPose = p;
        } else {
          finalizeLocal(p.uid, run);
          active.set(p.uid, makeRun(cur, p));
        }
      }

      prevEntry = cur;
    }
    for (const [uid, run] of [...active.entries()]) finalizeLocal(uid, run);

    // ---- Pass 2: world-offset position lock (position.copy(cam.position) without quaternion copy) ----
    const activeOff = new Map();
    const makeOffRun = (cur, p, off) => ({
      name: p.name,
      shot: cur.shot,
      cameraName: cur.cameraName,
      frameStart: cur.frame,
      frameEnd: cur.frame,
      frameCount: 1,
      camMoveSteps: 0,
      camTravel: 0,
      meshWorldTravel: 0,
      maxOffDrift: 0,
      worstFrame: cur.frame,
      worstScreenPx: p.screenPx,
      anchorOff: off,
      lastOff: off,
      lastWorldPos: p.worldPos,
      frameHits: [{ frame: cur.frame, shot: cur.shot, offDelta: 0, screenPx: p.screenPx }],
    });

    const finalizeOff = (uid, run) => {
      activeOff.delete(uid);
      if (run.frameCount < gluedFrames || run.camMoveSteps < minMoveSteps) return;
      if (run.camTravel < MIN_CAM_TRAVEL) return;
      if (run.meshWorldTravel < Math.max(2 * LOCAL_POS_EPS, 0.5 * run.camTravel)) return;
      if (run.maxOffDrift > 0.1 * run.camTravel) return;
      const covered = (localSpansByUid.get(uid) || []).some(
        ([s0, s1]) => run.frameStart <= s1 && run.frameEnd >= s0
      );
      if (covered) return;
      if (run.worstScreenPx < minScreenPx - 1e-6) return;

      const driftMm = +(run.maxOffDrift * unitMm).toFixed(2);
      spans.push({
        shot: run.shot,
        kind: 'glued',
        glued_mode: 'pos_copy',
        objA: run.name,
        objB: run.cameraName,
        frame_start: run.frameStart,
        frame_end: run.frameEnd,
        frame_count: run.frameCount,
        cam_move_steps: run.camMoveSteps,
        cam_travel_mm: +(run.camTravel * unitMm).toFixed(1),
        worst_frame: run.worstFrame,
        worst_mm: driftMm,
        max_mm: driftMm,
        max_local_rot_rad: null,
        worst_screen_px: run.worstScreenPx,
      });
      for (const fHit of run.frameHits) {
        perFrame.push({
          shot: fHit.shot,
          frame: fHit.frame,
          kind: 'glued',
          objA: run.name,
          objB: run.cameraName,
          mm: +(fHit.offDelta * unitMm).toFixed(2),
          screen_px: fHit.screenPx,
        });
      }
    };

    prevEntry = null;
    for (const cur of entries) {
      const curPoses = new Map(cur.poses.map((p) => [p.uid, p]));
      if (!prevEntry) {
        for (const p of cur.poses) activeOff.set(p.uid, makeOffRun(cur, p, subVec(p.worldPos, cur.camPos)));
        prevEntry = cur;
        continue;
      }
      const camDeltaPos = vecDist(cur.camPos, prevEntry.camPos);
      const camTranslated = camDeltaPos > CAM_POS_EPS;

      for (const [uid, run] of [...activeOff.entries()]) {
        if (!curPoses.has(uid)) finalizeOff(uid, run);
      }

      for (const p of cur.poses) {
        const off = subVec(p.worldPos, cur.camPos);
        const run = activeOff.get(p.uid);
        if (!run) {
          activeOff.set(p.uid, makeOffRun(cur, p, off));
          continue;
        }
        const dOff = vecDist(off, run.lastOff);
        const cumOff = vecDist(off, run.anchorOff);
        if (dOff < LOCAL_POS_EPS && cumOff < LOCAL_POS_EPS * 2) {
          if (camTranslated) {
            const dWorldPos = vecDist(p.worldPos, run.lastWorldPos);
            run.frameEnd = cur.frame;
            run.frameCount++;
            run.camMoveSteps++;
            run.camTravel += camDeltaPos;
            run.meshWorldTravel += dWorldPos;
            const effOff = Math.max(dOff, cumOff);
            if (effOff > run.maxOffDrift) run.maxOffDrift = effOff;
            if (p.screenPx > run.worstScreenPx) {
              run.worstScreenPx = p.screenPx;
              run.worstFrame = cur.frame;
            }
            run.frameHits.push({ frame: cur.frame, shot: cur.shot, offDelta: dOff, screenPx: p.screenPx });
          } else if (run.camMoveSteps === 0) {
            Object.assign(run, makeOffRun(cur, p, off));
          } else {
            run.frameEnd = cur.frame;
            run.frameHits.push({ frame: cur.frame, shot: cur.shot, offDelta: dOff, screenPx: p.screenPx });
          }
          run.lastOff = off;
          run.lastWorldPos = p.worldPos;
        } else {
          finalizeOff(p.uid, run);
          activeOff.set(p.uid, makeOffRun(cur, p, off));
        }
      }

      prevEntry = cur;
    }
    for (const [uid, run] of [...activeOff.entries()]) finalizeOff(uid, run);
  }

  return { spans, perFrame };
}

function formatTable(rows) {
  const headers = ['shot', 'frame', 'kind', 'objA', 'objB', 'mm', 'screen_px'];
  const cells = rows.map((r) => [
    String(r.shot),
    r.frame_start === r.frame_end ? `f${r.frame_start}` : `f${r.frame_start}-f${r.frame_end} (w:f${r.worst_frame})`,
    String(r.kind),
    String(r.objA),
    String(r.objB),
    Number(r.worst_mm).toFixed(2),
    Number(r.worst_screen_px).toFixed(1),
  ]);
  const widths = headers.map((h, i) => Math.max(h.length, ...cells.map((c) => c[i].length)));
  const alignRight = new Set([5, 6]);
  const pad = (s, w, i) => (alignRight.has(i) ? s.padStart(w) : s.padEnd(w));
  const lines = [
    headers.map((h, i) => pad(h, widths[i], i)).join(' | '),
    widths.map((w) => '-'.repeat(w)).join('-|-'),
    ...cells.map((c) => c.map((v, i) => pad(v, widths[i], i)).join(' | ')),
  ];
  return lines;
}

// ---- Main execution ----
let pg = null;
try {
  pg = await openPage(cli.page, { query: cli.query, motion: false, cpu: cli.cpu });

  const meta = await pg.evaluate(
    '(() => { const T = window.T3 || (typeof T3 !== "undefined" ? T3 : null); const C = window.T3_CONFIG || {}; ' +
    'return { fps: (T && T.FPS) || C.fps || 24, t0: (T && T.T0 != null) ? T.T0 : (C.start || 0), ' +
    't1: (T && T.T1 != null) ? T.T1 : (C.end != null ? C.end : 1) }; })()'
  );
  if (!meta) throw new Error('could not read timeline metadata from page');

  const fps = cli.fps !== null ? cli.fps : meta.fps;
  const F0 = cli.from !== null ? cli.from : Math.round(meta.t0 * fps);
  const F1 = cli.to !== null ? cli.to : Math.max(F0, Math.round(meta.t1 * fps) - 1);
  if (!Number.isFinite(F0) || !Number.isFinite(F1) || F1 < F0) {
    throw new Error(`invalid frame range f${F0}..f${F1}`);
  }

  const hookCfg = {
    unitMm: cli.unitMm,
    overlapMm: cli.overlapMm,
    floatMm: cli.floatMm,
    minScreenPx: cli.minScreenPx,
    aerial: cli.aerial,
    whitelist: cli.whitelist,
    checkSameGroup: cli.checkSameGroup,
  };
  await pg.evaluate(`(${installPageSpatialInspector})(${JSON.stringify(hookCfg)})`, 30000);

  const frames = [];
  for (let f = F0; f <= F1; f += cli.step) frames.push(f);

  const perFrameOverlaps = [];
  const perFrameFloats = [];
  const sceneHistory = new Map(); // sceneId -> entries[]
  const seenScenes = new Set();
  const seenMeshes = new Set();
  const exemptMap = new Map(); // name|scope|reason -> { name, scope, reason }
  let maxWhitelisted = 0;
  const hookErrors = [];

  const CHUNK = 30;
  for (let i = 0; i < frames.length; i += CHUNK) {
    const slice = frames.slice(i, i + CHUNK);
    const res = await pg.evaluate(`window.__cvSpatial.stepBatch(${JSON.stringify(slice)}, ${fps})`, 120000);
    if (!res || !Array.isArray(res.batch)) throw new Error('spatial batch evaluation returned no data');
    if (res.hookErrors && res.hookErrors.length) hookErrors.push(...res.hookErrors);
    for (const item of res.batch) {
      for (const sc of item.scenes || []) {
        seenScenes.add(sc.sceneId);
        if (sc.whitelistedCount > maxWhitelisted) maxWhitelisted = sc.whitelistedCount;
        for (const ex of sc.exempts || []) {
          const ek = `${ex.name}|${ex.scope}|${ex.reason}`;
          if (!exemptMap.has(ek)) exemptMap.set(ek, { name: ex.name, scope: ex.scope, reason: ex.reason });
        }
        for (const p of sc.poses || []) seenMeshes.add(p.uid);
        for (const o of sc.overlaps || []) perFrameOverlaps.push(o);
        for (const fl of sc.floats || []) perFrameFloats.push(fl);
        let hist = sceneHistory.get(sc.sceneId);
        if (!hist) { hist = []; sceneHistory.set(sc.sceneId, hist); }
        hist.push({
          frame: item.frame,
          shot: sc.shot,
          cameraName: sc.cameraName,
          camPos: sc.camPos,
          camQuat: sc.camQuat,
          poses: sc.poses,
        });
      }
    }
  }

  const rep = errorReport([pg]);
  await pg.close();
  pg = null;

  const overlapSpans = summarizeOverlapFloatSpans(perFrameOverlaps, cli.step);
  const floatSpans = summarizeOverlapFloatSpans(perFrameFloats, cli.step);
  const glued = analyzeGluedToCamera(sceneHistory, {
    gluedFrames: cli.gluedFrames,
    unitMm: cli.unitMm,
    minScreenPx: cli.minScreenPx,
  });

  const allSpans = [...overlapSpans, ...floatSpans, ...glued.spans].sort(
    (a, b) => a.frame_start - b.frame_start || a.kind.localeCompare(b.kind) || a.objA.localeCompare(b.objA) || a.objB.localeCompare(b.objB)
  );
  const allPerFrame = [...perFrameOverlaps, ...perFrameFloats, ...glued.perFrame].sort(
    (a, b) => a.frame - b.frame || a.kind.localeCompare(b.kind) || a.objA.localeCompare(b.objA) || a.objB.localeCompare(b.objB)
  );
  const exemptObjects = [...exemptMap.values()].sort(
    (a, b) => a.scope.localeCompare(b.scope) || a.name.localeCompare(b.name) || a.reason.localeCompare(b.reason)
  );

  const noSceneOrMesh = seenScenes.size === 0 || seenMeshes.size === 0;
  const exitCode = computeExitCode(seenScenes.size, seenMeshes.size, allSpans.length);

  if (cli.json) {
    const absJson = path.resolve(cli.json);
    fs.mkdirSync(path.dirname(absJson), { recursive: true });
    fs.writeFileSync(
      absJson,
      JSON.stringify(
        {
          page: path.resolve(cli.page),
          fps,
          frames: [F0, F1],
          step: cli.step,
          options: {
            unit_mm: cli.unitMm,
            overlap_mm: cli.overlapMm,
            float_mm: cli.floatMm,
            min_screen_px: cli.minScreenPx,
            glued_frames: cli.gluedFrames,
            aerial: cli.aerial,
            whitelist: cli.whitelist,
            check_same_group: cli.checkSameGroup,
          },
          stats: {
            sampled_frames: frames.length,
            scenes_captured: seenScenes.size,
            meshes_inspected: seenMeshes.size,
            meshes_whitelisted_max: maxWhitelisted,
            exempt_objects_count: exemptObjects.length,
          },
          exit_code: exitCode,
          hook_errors: hookErrors,
          page_errors: rep.page,
          exempt_objects: exemptObjects,
          spans: allSpans,
          per_frame: allPerFrame,
        },
        null,
        2
      )
    );
  }

  console.log(
    `spatial_check: ${path.basename(cli.page)}  f${F0}..f${F1} (step ${cli.step}, ${fps} fps)  ` +
    `[unit=${cli.unitMm}mm overlap>=${cli.overlapMm}mm float>=${cli.floatMm}mm min-px>=${cli.minScreenPx} glued>=${cli.gluedFrames}f]`
  );
  console.log(
    `  scenes: ${seenScenes.size}, sampled: ${frames.length} frame(s), meshes: ${seenMeshes.size} inspected (${maxWhitelisted} whitelisted/frame max)`
  );
  if (rep.count) reportLines(rep).forEach((l) => console.log('  ' + l));
  if (hookErrors.length) console.log(`  hook errors (${hookErrors.length}): ${hookErrors[0]}`);

  if (allSpans.length > 0) {
    console.log('');
    for (const line of formatTable(allSpans)) console.log('  ' + line);
    console.log('');
  }

  if (exemptObjects.length > 0) {
    console.log(`  exempt objects (${exemptObjects.length}):`);
    for (const ex of exemptObjects) {
      console.log(`    - ${ex.name}  [${ex.scope}: ${ex.reason}]`);
    }
  } else {
    console.log('  exempt objects (0): none');
  }

  if (noSceneOrMesh) {
    console.log(`spatial_check: 钩子没看到场景 (scenes=${seenScenes.size}, meshes=${seenMeshes.size}) -> exit 1`);
    process.exit(1);
  }

  console.log(
    `spatial_check: ${allSpans.length} span(s) (overlap=${overlapSpans.length}, float=${floatSpans.length}, glued=${glued.spans.length}; ` +
    `${allPerFrame.length} frame hit(s)) -> exit ${exitCode}`
  );
  process.exit(exitCode);
} catch (err) {
  if (pg) { try { await pg.close(); } catch {} }
  console.error('spatial_check error:', err?.message || err);
  process.exit(1);
}
