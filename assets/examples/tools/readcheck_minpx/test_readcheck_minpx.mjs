// Self-contained test suite for scripts/readcheck.mjs --min-px & T3.read fontPx / multiline approx.
//
// How to run (headless Chrome launches go through scripts/run_queue.py web --lane agy):
//   node assets/examples/tools/readcheck_minpx/test_readcheck_minpx.mjs
//
// Covers:
//   1. T3.read with explicit fontPx (both small 10 px in 80 px box -> TOO SMALL, and ok 24 px -> OK)
//   2. T3.read without fontPx multiline (\n-separated): estimates boxH / lineCount and marks approx: true
//      (40 px / 4 lines = 10 px -> TOO SMALL; 60 px / 2 lines = 30 px -> OK) and prints "approx" in stdout
//   3. Without --min-px: JSON output & stdout match the pre---min-px original schema byte-for-byte
//      (no min_font_px, no too_small, no approx, no options.min_px)
//   4. DOM clean page with and without --min-px 13 -> exit 0
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..', '..', '..', '..');
const QUEUE = path.join(SKILL, 'scripts', 'run_queue.py');
const READCHECK = path.join(SKILL, 'scripts', 'readcheck.mjs');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcrv-readcheck-minpx-'));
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

function runQueued(pageFile, extraArgs = [], jsonName = '') {
  const jsonPath = jsonName ? path.join(tmpDir, jsonName) : '';
  const toolArgs = [READCHECK, path.join(HERE, pageFile), ...extraArgs];
  if (jsonPath) toolArgs.push('--json', jsonPath);
  const r = spawnSync(
    'python',
    ['-I', '-B', '-X', 'utf8', QUEUE, 'web', '--lane', 'agy', '--', process.execPath, ...toolArgs],
    { encoding: 'utf8', timeout: 120000 }
  );
  const rawJson = jsonPath && fs.existsSync(jsonPath) ? fs.readFileSync(jsonPath, 'utf8') : null;
  const data = rawJson ? JSON.parse(rawJson) : null;
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', rawJson, data };
}

try {
  // 1. canvas_fontpx.html WITH --min-px 13
  const rMin = runQueued('canvas_fontpx.html', ['--min-px', '13'], 'canvas_minpx13.json');
  const byId = new Map(((rMin.data && rMin.data.blocks) || []).map((b) => [b.id, b]));
  const bExpSmall = byId.get('canvas:explicit_small');
  const bExpOk = byId.get('canvas:explicit_ok');
  const bApproxSmall = byId.get('canvas:multiline_approx_small');
  const bApproxOk = byId.get('canvas:multiline_approx_ok');

  check('1a. canvas_fontpx.html --min-px 13 exits 1', rMin.status === 1, `status=${rMin.status}\n${rMin.stdout}${rMin.stderr}`);
  check(
    '1b. explicit fontPx=10 in 80px box uses 10px (not approx) -> TOO SMALL',
    bExpSmall && bExpSmall.min_font_px === 10 && !bExpSmall.approx && bExpSmall.too_small === true && bExpSmall.verdict === 'TOO SMALL',
    JSON.stringify(bExpSmall)
  );
  check(
    '1c. explicit fontPx=24 -> 24px (not approx) -> OK',
    bExpOk && bExpOk.min_font_px === 24 && !bExpOk.approx && bExpOk.too_small === false && bExpOk.verdict === 'OK',
    JSON.stringify(bExpOk)
  );
  check(
    '1d. multiline 4 lines in 40px box without fontPx -> 10px + approx:true -> TOO SMALL',
    bApproxSmall && bApproxSmall.min_font_px === 10 && bApproxSmall.approx === true && bApproxSmall.too_small === true && bApproxSmall.verdict === 'TOO SMALL',
    JSON.stringify(bApproxSmall)
  );
  check(
    '1e. multiline 2 lines in 60px box without fontPx -> 30px + approx:true -> OK',
    bApproxOk && bApproxOk.min_font_px === 30 && bApproxOk.approx === true && bApproxOk.too_small === false && bApproxOk.verdict === 'OK',
    JSON.stringify(bApproxOk)
  );
  check(
    '1f. stdout labels approx estimates clearly',
    rMin.stdout.includes('10.0px approx') && rMin.stdout.includes('30.0px approx'),
    rMin.stdout
  );

  // 2. canvas_fontpx.html WITHOUT --min-px: exact pre---min-px contract
  const rDef = runQueued('canvas_fontpx.html', [], 'canvas_default.json');
  const ORIG_OPT_KEYS = ['zh', 'other', 'pad', 'min', 'opacity'];
  const ORIG_BLK_KEYS = ['id', 'text', 'display_text', 'role', 'first_frame', 'last_frame', 'held_s', 'needed_s', 'verdict'];
  const optKeys = rDef.data ? Object.keys(rDef.data.options) : [];
  const allBlkKeysExact =
    rDef.data &&
    rDef.data.blocks.length === 4 &&
    rDef.data.blocks.every((b) => JSON.stringify(Object.keys(b)) === JSON.stringify(ORIG_BLK_KEYS));
  check('2a. canvas_fontpx.html without --min-px exits 0', rDef.status === 0, `status=${rDef.status}`);
  check(
    '2b. JSON without --min-px has exact original keys (no min_font_px/approx/too_small/min_px)',
    JSON.stringify(optKeys) === JSON.stringify(ORIG_OPT_KEYS) && allBlkKeysExact,
    `optKeys=${JSON.stringify(optKeys)} blk0=${JSON.stringify(rDef.data && rDef.data.blocks[0])}`
  );
  check(
    '2c. stdout without --min-px has no min-px header and no px/approx column',
    !rDef.stdout.includes('min-px>=') && !/\b\d+\.\d+px\b/.test(rDef.stdout) && !rDef.stdout.includes('px approx'),
    rDef.stdout
  );

  // 3. dom_clean.html without --min-px: exact byte-for-byte JSON match with original schema
  const rDomDef = runQueued('dom_clean.html', [], 'dom_default.json');
  const expectedDomJson = JSON.stringify(
    {
      page: path.resolve(path.join(HERE, 'dom_clean.html')),
      fps: 24,
      from_s: 0,
      to_s: 3,
      frames: [0, 71],
      options: { zh: 4.5, other: 15, pad: 1.5, min: 1.5, opacity: 0.6 },
      exit_code: 0,
      blocks: [
        {
          id: 'dom:headline',
          text: 'READABLE LINE',
          display_text: 'READABLE LINE',
          role: 'normal',
          first_frame: 0,
          last_frame: 67,
          held_s: 2.833,
          needed_s: 2.3,
          verdict: 'OK',
        },
      ],
    },
    null,
    2
  );
  check(
    '3a. dom_clean.html without --min-px matches original JSON byte-for-byte (exit 0)',
    rDomDef.status === 0 && rDomDef.rawJson === expectedDomJson,
    `got:\n${rDomDef.rawJson}\nexpected:\n${expectedDomJson}`
  );

  const rDomMin = runQueued('dom_clean.html', ['--min-px', '13'], 'dom_minpx13.json');
  check(
    '3b. dom_clean.html with --min-px 13 exits 0 with min_font_px=20',
    rDomMin.status === 0 && rDomMin.data && rDomMin.data.blocks[0].min_font_px === 20 && !rDomMin.data.blocks[0].approx,
    JSON.stringify(rDomMin.data && rDomMin.data.blocks[0])
  );

  console.log(`\nreadcheck_minpx suite: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
