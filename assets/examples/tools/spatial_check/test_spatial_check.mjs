// Self-contained test suite for scripts/spatial_check.mjs (references/3d.md §5h).
//
// How to run (headless Chrome launches go through scripts/run_queue.py web --lane agy):
//   node assets/examples/tools/spatial_check/test_spatial_check.mjs
//
// Covers:
//   1. --self-test unit checks (defaults, exemption rules, unified exit codes)
//   2. Clean scene + 3d.md §5h default-exempt objects listed in report & JSON -> exit 0
//   3. 3 mm overlap/float defaults + 20 px screen projection filter + glued detection -> exit 2
//   4. --min-screen-px 0 exposes far 5 mm (< 20 px) float
//   5. No name-guessing for light/lamp/chandelier/pendant/base/wall or child propagation;
//      explicit --aerial and userData.aerial exemption + exempt_objects report -> exit 2 / 0
//   6. Zero-mesh Three.js scene -> exit 1 with "钩子没看到场景"
//   7. Invalid CLI / missing page -> exit 1
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..', '..', '..', '..');
const QUEUE = path.join(SKILL, 'scripts', 'run_queue.py');
const CHECKER = path.join(SKILL, 'scripts', 'spatial_check.mjs');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcrv-spatial-test-'));
let passed = 0;
let failed = 0;

function check(label, cond, detail = '') {
  if (cond) {
    passed++;
    console.log(`PASS  ${label}`);
  } else {
    failed++;
    console.error(`FAIL  ${label}${detail ? ' — ' + detail : ''}`);
  }
}

function runDirect(args) {
  const r = spawnSync(process.execPath, [CHECKER, ...args], { encoding: 'utf8', timeout: 30000 });
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

function runQueued(pageFile, extraArgs = [], jsonName = '') {
  const jsonPath = jsonName ? path.join(tmpDir, jsonName) : '';
  const toolArgs = [CHECKER, path.join(HERE, pageFile), ...extraArgs];
  if (jsonPath) toolArgs.push('--json', jsonPath);
  const r = spawnSync(
    'python',
    ['-I', '-B', '-X', 'utf8', QUEUE, 'web', '--lane', 'agy', '--', process.execPath, ...toolArgs],
    { encoding: 'utf8', timeout: 120000 }
  );
  const data = jsonPath && fs.existsSync(jsonPath) ? JSON.parse(fs.readFileSync(jsonPath, 'utf8')) : null;
  return { status: r.status, out: (r.stdout || '') + (r.stderr || ''), data };
}

try {
  // 1. Built-in --self-test
  const rSelf = runDirect(['--self-test']);
  check('1. spatial_check --self-test exits 0', rSelf.status === 0, `got ${rSelf.status}\n${rSelf.out}`);

  // 2. Clean scene + §5h exempt list
  const rClean = runQueued('scene_clean.html', [], 'clean.json');
  check('2a. clean scene exits 0', rClean.status === 0, `got ${rClean.status}\n${rClean.out}`);
  check('2b. clean scene has 0 spans', rClean.data && rClean.data.spans.length === 0);
  const cleanEx = (rClean.data && rClean.data.exempt_objects) || [];
  const cleanExNames = new Set(cleanEx.map((e) => e.name));
  check(
    '2c. clean scene lists all 4 §5h exempt objects in JSON & stdout',
    ['sky_dome', 'fog_haze_plane', 'hud_layout_frame', 'dust_particles'].every((n) => cleanExNames.has(n)) &&
      /exempt objects \(4\):/.test(rClean.out),
    `exempts=${JSON.stringify(cleanEx)}`
  );

  // 3. 3 mm defaults + 20 px filter + glued
  const rThr = runQueued('scene_thresholds.html', [], 'thresholds.json');
  check('3a. thresholds scene exits 2', rThr.status === 2, `got ${rThr.status}\n${rThr.out}`);
  const spans = (rThr.data && rThr.data.spans) || [];
  const hasFloat4 = spans.some((s) => s.kind === 'float' && s.objA === 'float_4mm' && s.objB === 'macro_slab');
  const hasFloat2 = spans.some((s) => s.kind === 'float' && s.objA === 'float_2mm');
  const hasOv4 = spans.some((s) => s.kind === 'overlap' && s.objA === 'ov4_a' && s.objB === 'ov4_b');
  const hasOv2 = spans.some((s) => s.kind === 'overlap' && (s.objA === 'ov2_a' || s.objB === 'ov2_b'));
  const hasFarDefault = spans.some((s) => s.kind === 'float' && s.objA === 'float_far_5mm');
  const hasGlued = spans.some((s) => s.kind === 'glued' && s.objA === 'glued_bar');
  check('3b. catches 4 mm float (>= 3 mm, >= 20 px)', hasFloat4, JSON.stringify(spans));
  check('3c. ignores 2 mm float (< 3 mm default)', !hasFloat2, JSON.stringify(spans));
  check('3d. catches 4 mm overlap (>= 3 mm, >= 20 px)', hasOv4, JSON.stringify(spans));
  check('3e. ignores 2 mm overlap (< 3 mm default)', !hasOv2, JSON.stringify(spans));
  check('3f. filters out far 5 mm float (< 20 px default)', !hasFarDefault, JSON.stringify(spans));
  check('3g. catches camera-glued mesh', hasGlued, JSON.stringify(spans));

  // 4. --min-screen-px 0 exposes far 5 mm float
  const rPx0 = runQueued('scene_thresholds.html', ['--min-screen-px', '0'], 'thresholds_px0.json');
  const hasFarPx0 = ((rPx0.data && rPx0.data.spans) || []).some((s) => s.kind === 'float' && s.objA === 'float_far_5mm');
  check('4. --min-screen-px 0 catches far 5 mm (< 20 px) float (exit 2)', rPx0.status === 2 && hasFarPx0);

  // 5. No name guessing + explicit --aerial and userData.aerial
  const rEx1 = runQueued('scene_exempt.html', [], 'exempt_none.json');
  const ex1Spans = (rEx1.data && rEx1.data.spans) || [];
  const ex1FloatNames = new Set(ex1Spans.filter((s) => s.kind === 'float').map((s) => s.objA));
  const ex1ExemptNames = new Set(((rEx1.data && rEx1.data.exempt_objects) || []).map((e) => e.name));
  check(
    '5a. without --aerial: pendant_lamp, floating_wall_child, chandelier_declared all flagged (exit 2)',
    rEx1.status === 2 &&
      ex1FloatNames.has('pendant_lamp') &&
      ex1FloatNames.has('floating_wall_child') &&
      ex1FloatNames.has('chandelier_declared') &&
      !ex1FloatNames.has('light_userdata_aerial'),
    `status=${rEx1.status} floats=${[...ex1FloatNames].join(',')}`
  );
  check(
    '5b. userData.aerial=true exempted and listed in exempt_objects',
    ex1ExemptNames.has('light_userdata_aerial'),
    `exempts=${[...ex1ExemptNames].join(',')}`
  );

  const rEx2 = runQueued(
    'scene_exempt.html',
    ['--aerial', 'pendant_lamp,chandelier_declared,floating_wall_child'],
    'exempt_all.json'
  );
  const ex2ExemptNames = new Set(((rEx2.data && rEx2.data.exempt_objects) || []).map((e) => e.name));
  check(
    '5c. with --aerial naming all 3 floating meshes -> exit 0 and all 4 aerials listed',
    rEx2.status === 0 &&
      ['pendant_lamp', 'chandelier_declared', 'floating_wall_child', 'light_userdata_aerial'].every((n) =>
        ex2ExemptNames.has(n)
      ),
    `status=${rEx2.status} exempts=${[...ex2ExemptNames].join(',')}`
  );

  // 6. Zero meshes -> exit 1 + "钩子没看到场景"
  const rZero = runQueued('scene_zero_mesh.html', [], 'zero.json');
  check(
    '6. zero-mesh scene exits 1 with "钩子没看到场景"',
    rZero.status === 1 && rZero.out.includes('钩子没看到场景') && rZero.data && rZero.data.exit_code === 1,
    `status=${rZero.status}\n${rZero.out}`
  );

  // 7. Missing page -> exit 1
  const rMiss = runDirect([path.join(HERE, 'does_not_exist.html')]);
  check('7. missing page exits 1', rMiss.status === 1, `got ${rMiss.status}`);

  console.log(`\nspatial_check suite: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
