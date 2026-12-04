// Self-contained test suite for scripts/text_audit.mjs.
//
// How to run (headless Chrome launches go through scripts/run_queue.py web --lane agy):
//   node assets/examples/tools/text_audit/test_text_audit.mjs
//
// Covers:
//   1. Split "Q.E.D." drawn via 6 separate fillText calls -> merged into line "Q.E.D." & flagged BANNED (exit 2)
//   2. All 4 text sources (fillText, strokeText, CanvasTexture, DOM) + out-of-sheet + --min-px 13 + negative controls
//   3. Clean page against --type-sheet (.txt) and --banned -> exit 0
//   4. Empty page (0 texts captured) without --allow-empty -> exit 1
//   5. Empty page (0 texts captured) with --allow-empty -> exit 0
//   6. --type-sheet shots_type_sheet.js (v1 schema with text.*.str + unknown keys) on clean_page.html -> exit 0
//   7. --type-sheet shots_type_sheet.js on audit_page.html -> exit 2, exact out-of-sheet parity with type_sheet.txt
//   8. Malformed shots.js syntax & invalid schema passed to --type-sheet -> explicit error & exit 1
//   9. Bare JSON (.json) shots type sheet + legacy `zh` fallback (with warning) -> exit 0
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..', '..', '..', '..');
const QUEUE = path.join(SKILL, 'scripts', 'run_queue.py');
const AUDIT = path.join(SKILL, 'scripts', 'text_audit.mjs');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcrv-textaudit-test-'));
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
  const toolArgs = [AUDIT, path.join(HERE, pageFile), ...extraArgs];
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
  // 1. Split Q.E.D. (6 fillText calls) with --banned "Q.E.D." ONLY
  const rSplit = runQueued('audit_page.html', ['0,6', '--banned', 'Q.E.D.', '--min-px', '0'], 'split_qed.json');
  const splitBanned = (rSplit.data && rSplit.data.violations && rSplit.data.violations.banned) || [];
  const qedMerged = splitBanned.find((r) => r.merged === true && r.text === 'Q.E.D.' && r.banned_matched.includes('Q.E.D.'));
  check(
    '1a. 6-call split Q.E.D. triggers BANNED and exits 2',
    rSplit.status === 2 && !!qedMerged && rSplit.out.includes('BANNED'),
    `status=${rSplit.status} banned=${JSON.stringify(splitBanned)}`
  );
  const rawCharsKept = (rSplit.data && rSplit.data.records || []).filter((r) => !r.merged && r.frame === 0 && r.text === 'Q').length > 0;
  check('1b. raw single-draw records preserved alongside merged line', rawCharsKept);

  // 2. Full audit: 4 sources + type sheet + banned file + min-px 13 + negative controls
  const rFull = runQueued(
    'audit_page.html',
    ['0,6', '--type-sheet', path.join(HERE, 'type_sheet.txt'), '--banned', path.join(HERE, 'banned.txt'), '--min-px', '13'],
    'full.json'
  );
  const bySrc = (rFull.data && rFull.data.summary && rFull.data.summary.by_source) || {};
  const allTexts = new Set(((rFull.data && rFull.data.records) || []).map((r) => r.text));
  const fullViol = (rFull.data && rFull.data.violations) || {};
  check(
    '2a. full audit exits 2 and captures all 4 sources',
    rFull.status === 2 && bySrc.fillText > 0 && bySrc.strokeText > 0 && bySrc.CanvasTexture > 0 && bySrc.DOM > 0,
    `status=${rFull.status} bySrc=${JSON.stringify(bySrc)}`
  );
  check(
    '2b. detects OUT_OF_SHEET (表外描边字 & Q.E.D.), BANNED (Q.E.D. & 已证明), TOO_SMALL (10px)',
    fullViol.out_of_sheet.some((r) => r.text === '表外描边字') &&
      fullViol.banned.some((r) => r.merged && r.text === 'Q.E.D.') &&
      fullViol.banned.some((r) => r.source === 'CanvasTexture' && r.text.includes('已证明')) &&
      fullViol.too_small.some((r) => r.text === '画布小字10px'),
    `violCounts=${JSON.stringify(rFull.data && rFull.data.summary && rFull.data.summary.violations)}`
  );
  check(
    '2c. negative controls excluded (detached canvas, hidden mesh, display:none DOM)',
    !allTexts.has('DETACHED_SHOULD_NOT_APPEAR') && !allTexts.has('HIDDEN_MESH_TEXT') && !allTexts.has('HIDDEN_DOM_TEXT')
  );

  // 3. Clean page -> exit 0
  const rClean = runQueued(
    'clean_page.html',
    ['0,6', '--type-sheet', path.join(HERE, 'type_sheet_clean.txt'), '--banned', 'Q.E.D.', '--min-px', '13'],
    'clean.json'
  );
  check('3. clean page exits 0 with 0 violations', rClean.status === 0 && rClean.data && rClean.data.exit_code === 0, rClean.out);

  // 4. Empty page without --allow-empty -> exit 1
  const rEmptyFail = runQueued('empty_page.html', ['0,6'], 'empty_fail.json');
  check(
    '4. empty page without --allow-empty exits 1',
    rEmptyFail.status === 1 && rEmptyFail.data && rEmptyFail.data.errors && rEmptyFail.data.errors.empty_capture === true,
    `status=${rEmptyFail.status}\n${rEmptyFail.out}`
  );

  // 5. Empty page with --allow-empty -> exit 0
  const rEmptyOk = runQueued('empty_page.html', ['0,6', '--allow-empty'], 'empty_ok.json');
  check(
    '5. empty page with --allow-empty exits 0',
    rEmptyOk.status === 0 && rEmptyOk.data && rEmptyOk.data.exit_code === 0,
    `status=${rEmptyOk.status}\n${rEmptyOk.out}`
  );

  // 6. Clean page with --type-sheet shots_type_sheet.js -> exit 0 (format=shots.js, count=5, 0 false positives)
  const shotsSheetPath = path.join(HERE, 'shots_type_sheet.js');
  const rShotsClean = runQueued(
    'clean_page.html',
    ['0,6', '--type-sheet', shotsSheetPath, '--banned', 'Q.E.D.', '--min-px', '13'],
    'shots_clean.json'
  );
  check(
    '6a. clean page with shots_type_sheet.js exits 0 (format=shots.js, count=5, 0 violations)',
    rShotsClean.status === 0 &&
      rShotsClean.data &&
      rShotsClean.data.exit_code === 0 &&
      rShotsClean.data.options.type_sheet_format === 'shots.js' &&
      rShotsClean.data.options.type_sheet_count === 5 &&
      rShotsClean.data.summary.violations.total_records === 0,
    `status=${rShotsClean.status} opts=${JSON.stringify(rShotsClean.data && rShotsClean.data.options)}\n${rShotsClean.out}`
  );
  check(
    '6b. plain text type sheets report format=text with exact entry counts',
    rFull.data &&
      rFull.data.options.type_sheet_format === 'text' &&
      rFull.data.options.type_sheet_count === 5 &&
      rClean.data &&
      rClean.data.options.type_sheet_format === 'text' &&
      rClean.data.options.type_sheet_count === 2,
    `fullOpts=${JSON.stringify(rFull.data && rFull.data.options)} cleanOpts=${JSON.stringify(rClean.data && rClean.data.options)}`
  );

  // 7. Audit page with --type-sheet shots_type_sheet.js -> exit 2, exact OUT_OF_SHEET parity with type_sheet.txt
  const rShotsAudit = runQueued(
    'audit_page.html',
    ['0,6', '--type-sheet', shotsSheetPath, '--banned', path.join(HERE, 'banned.txt'), '--min-px', '13'],
    'shots_audit.json'
  );
  const shotsViol = (rShotsAudit.data && rShotsAudit.data.violations) || {};
  const sig = (list) => (list || []).map((r) => `${r.frame}|${r.source}|${!!r.merged}|${r.text}`).sort();
  const txtOutSig = sig(fullViol.out_of_sheet);
  const shotsOutSig = sig(shotsViol.out_of_sheet);
  check(
    '7a. audit page with shots_type_sheet.js exits 2 (format=shots.js, count=5)',
    rShotsAudit.status === 2 &&
      rShotsAudit.data &&
      rShotsAudit.data.options.type_sheet_format === 'shots.js' &&
      rShotsAudit.data.options.type_sheet_count === 5,
    `status=${rShotsAudit.status} opts=${JSON.stringify(rShotsAudit.data && rShotsAudit.data.options)}`
  );
  check(
    '7b. shots.js OUT_OF_SHEET matches plain text type_sheet.txt identically',
    txtOutSig.length > 0 &&
      JSON.stringify(shotsOutSig) === JSON.stringify(txtOutSig) &&
      shotsViol.out_of_sheet.some((r) => r.text === '表外描边字') &&
      shotsViol.out_of_sheet.some((r) => r.merged && r.text === 'Q.E.D.'),
    `txt=${JSON.stringify(txtOutSig)} shots=${JSON.stringify(shotsOutSig)}`
  );

  // 8. Malformed shots.js syntax & invalid schema -> explicit error & exit 1
  const badSyntaxPath = path.join(tmpDir, 'bad_shots.js');
  fs.writeFileSync(badSyntaxPath, 'window.T3_SHOTS = { "version": 1, "text": { broken } };\n', 'utf8');
  const rBadSyntax = runQueued('clean_page.html', ['0', '--type-sheet', badSyntaxPath]);
  check(
    '8a. malformed shots.js syntax exits 1 with clear error',
    rBadSyntax.status === 1 && rBadSyntax.out.includes('invalid shots.js type sheet'),
    `status=${rBadSyntax.status}\n${rBadSyntax.out}`
  );

  const badSchemaPath = path.join(tmpDir, 'bad_schema_shots.js');
  fs.writeFileSync(badSchemaPath, 'window.T3_SHOTS = { "version": 1, "fps": 24, "shots": [] };\n', 'utf8');
  const rBadSchema = runQueued('clean_page.html', ['0', '--type-sheet', badSchemaPath]);
  check(
    '8b. shots.js missing "text" object exits 1 with clear error',
    rBadSchema.status === 1 && rBadSchema.out.includes('missing or invalid "text" object'),
    `status=${rBadSchema.status}\n${rBadSchema.out}`
  );

  // 9. Bare JSON (.json) shots sheet + legacy `zh` fallback with warning
  const bareJsonPath = path.join(tmpDir, 'bare_shots.json');
  fs.writeFileSync(
    bareJsonPath,
    JSON.stringify({
      version: 1,
      fps: 24,
      shots: [],
      text: {
        a: { str: '主标题：示例短片', lang: 'zh', role: 'title', from: 0, to: 11, src: '' },
        b: { str: 'DOM合规标题', lang: 'zh', role: 'caption', from: 0, to: 11, src: '' },
      },
    }),
    'utf8'
  );
  const rBareJson = runQueued('clean_page.html', ['0,6', '--type-sheet', bareJsonPath], 'bare_json.json');
  check(
    '9a. bare JSON (.json) shots type sheet exits 0 (format=shots.js, count=2)',
    rBareJson.status === 0 &&
      rBareJson.data &&
      rBareJson.data.options.type_sheet_format === 'shots.js' &&
      rBareJson.data.options.type_sheet_count === 2,
    `status=${rBareJson.status}\n${rBareJson.out}`
  );

  const legacyZhPath = path.join(tmpDir, 'legacy_zh_shots.js');
  fs.writeFileSync(
    legacyZhPath,
    'window.T3_SHOTS = ' +
      JSON.stringify({
        version: 1,
        fps: 24,
        shots: [],
        text: {
          a: { zh: '主标题：示例短片', role: 'title', from: 0, to: 11, src: '' },
          b: { str: 'DOM合规标题', zh: '应忽略旧字段', lang: 'zh', role: 'caption', from: 0, to: 11, src: '' },
        },
      }) +
      ';\n',
    'utf8'
  );
  const rLegacyZh = runQueued('clean_page.html', ['0,6', '--type-sheet', legacyZhPath], 'legacy_zh.json');
  check(
    '9b. legacy zh fallback (when str absent) warns and exits 0; str takes priority when both exist',
    rLegacyZh.status === 0 &&
      rLegacyZh.data &&
      rLegacyZh.data.options.type_sheet_format === 'shots.js' &&
      rLegacyZh.data.options.type_sheet_count === 2 &&
      rLegacyZh.out.includes('falling back to legacy "zh"'),
    `status=${rLegacyZh.status}\n${rLegacyZh.out}`
  );

  console.log(`\ntext_audit suite: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
