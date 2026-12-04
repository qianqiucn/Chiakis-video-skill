// Self-contained static test suite for scripts/motion_lint.mjs rule S11 & pragma isolation.
//
// How to run (pure Node, no browser needed):
//   node assets/examples/tools/motion_lint_s11/test_motion_lint_s11.mjs
//
// Covers:
//   1. Default page scan checks non-lib/ scripts under assets/** for S11 (position, quaternion, rotation)
//   2. Skips scripts under lib/ and camera-to-camera copies; does not run S2/S8 segment checks on assets/**
//   3. All 5 S11 pragma kinds (sky, haze, dust, hud, cam-copy) exempt S11
//   4. S11 pragma kinds NEVER exempt S5, S6, or S7
//   5. Motion pragma kinds (e.g. steps) NEVER exempt S11
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..', '..', '..', '..');
const LINT = path.join(SKILL, 'scripts', 'motion_lint.mjs');
const PAGE = path.join(HERE, 'index.html');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcrv-lint-s11-test-'));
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

try {
  const jsonPath = path.join(tmpDir, 'lint.json');
  const outDir = path.join(tmpDir, 'out');
  const r = spawnSync(
    process.execPath,
    [LINT, PAGE, '--out', outDir, '--json', jsonPath],
    { encoding: 'utf8', timeout: 30000 }
  );
  const data = fs.existsSync(jsonPath) ? JSON.parse(fs.readFileSync(jsonPath, 'utf8')) : null;
  check('1. motion_lint ran and wrote JSON report', data !== null && !data.error, `rc=${r.status}\n${r.stdout}${r.stderr}`);

  const findings = (data && data.findings) || [];
  const assetS11 = findings.filter((f) => f.check === 'S11' && f.file === 'assets/three/world_camcopy.js');
  const assetNonS11 = findings.filter((f) => f.check !== 'S11' && f.file === 'assets/three/world_camcopy.js');
  const libFindings = findings.filter((f) => String(f.file).includes('fake_lib'));

  check(
    '2a. S11 scans assets/three/world_camcopy.js and catches exact 3 unexempt copies (position/quaternion/rotation)',
    assetS11.length === 3 &&
      assetS11.every((f) => f.level === 'WARN') &&
      assetS11.some((f) => f.msg.includes('fgPropA.position.copy')) &&
      assetS11.some((f) => f.msg.includes('fgPropB.quaternion.copy')) &&
      assetS11.some((f) => f.msg.includes('fgPropC.rotation.copy')),
    JSON.stringify(assetS11)
  );
  check(
    '2b. S11 skips // motion-ok: sky line and camera-to-camera copy in assets/three/world_camcopy.js',
    !assetS11.some((f) => f.msg.includes('skyDome') || f.msg.includes('auxCam'))
  );
  check('2c. assets/three/world_camcopy.js emits no segment-only S2/S8 findings', assetNonS11.length === 0, JSON.stringify(assetNonS11));
  check('2d. lib/fake_lib.js is completely excluded from S11 scan', libFindings.length === 0, JSON.stringify(libFindings));

  const segFindings = findings.filter((f) => f.file === 'seg_s11_pragmas.js');
  const segS11 = segFindings.filter((f) => f.check === 'S11');
  const segS5 = segFindings.filter((f) => f.check === 'S5');
  const segS6 = segFindings.filter((f) => f.check === 'S6');
  const segS7 = segFindings.filter((f) => f.check === 'S7');

  check(
    '3. all 5 S11 pragmas (sky/haze/dust/hud/cam-copy) exempt their S11 lines; motion pragma (steps) does NOT exempt S11',
    segS11.length === 1 && segS11[0].msg.includes('gluedProp.position.copy'),
    JSON.stringify(segS11)
  );
  check(
    '4a. S11 pragmas (sky/haze) do NOT exempt S5 (inline smoothstep + hand-written ease both reported)',
    segS5.some((f) => f.msg.includes('inline smoothstep')) && segS5.some((f) => f.msg.includes('badEase')),
    JSON.stringify(segS5)
  );
  check(
    '4b. S11 pragmas (dust/hud) do NOT exempt S6 (T3.ease.linear + ease none both reported)',
    segS6.some((f) => f.msg.includes('T3.ease.linear')) && segS6.some((f) => f.msg.includes("ease: 'none'")),
    JSON.stringify(segS6)
  );
  check(
    '4c. S11 pragma (cam-copy) does NOT exempt S7 (per-frame table reported)',
    segS7.length === 1 && segS7[0].msg.includes('per-frame table'),
    JSON.stringify(segS7)
  );

  console.log(`\nmotion_lint_s11 suite: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
