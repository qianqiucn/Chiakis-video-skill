// Self-contained test suite for scripts/shots_check.mjs (J-1, J-2, --diff, --md, --page).
//
// How to run (pure Node, no Chrome/Blender needed):
//   node assets/examples/tools/shots_check/test_shots_check.mjs
//
// Covers:
//   1. J-1 invalid cases (duplicate id, overlapping frames, out-of-bounds, missing text ref,
//      out-of-bounds cue) -> each exits 2 with accurate error code; syntax error -> exits 1
//   2. J-1 valid files (fixture + assets/template/shots.js) -> exit 0; unknown keys allowed
//   3. J-2 byte-for-byte round-trip (standard JSON.parse -> JSON.stringify AND custom inline/CRLF
//      format with unknown keys & non-alphabetical / numeric-string key order) + live mutation proof
//   4. --diff <old.js> <new.js> (identical + structured changes across all sections & extra keys)
//   5. --md <shots.js> (Markdown table export)
//   6. --page <index.html> T3_CONFIG.cues cross-check (matching + comments ignored -> exit 0;
//      same-name different value/type -> exit 2 reporting cue name, page value, shots value)
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..', '..', '..', '..');
const CHECK = path.join(SKILL, 'scripts', 'shots_check.mjs');
const TEMPLATE_SHOTS = path.join(SKILL, 'assets', 'template', 'shots.js');

const mod = await import(pathToFileURL(CHECK).href);
const {
  parseShotsText,
  readShotsFile,
  serializeShots,
  validateShots,
  diffShots,
  parsePageConfigCues,
} = mod;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qcrv-shotscheck-test-'));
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

function runCli(args) {
  const r = spawnSync(process.execPath, [CHECK, ...args], {
    encoding: 'utf8',
    timeout: 30000,
  });
  return { status: r.status, stdout: r.stdout || '', stderr: r.stderr || '', out: (r.stdout || '') + (r.stderr || '') };
}

function writeTmp(name, content) {
  const p = path.join(tmpDir, name);
  fs.writeFileSync(p, content, 'utf8');
  return p;
}

function makeValidData() {
  return {
    version: 1,
    fps: 24,
    shots: [
      { id: 'S01', from: 0, to: 35, act: 'A', world: 'W1', kind: '3D', what: 'open', cut: 'hard', text: ['t1'], params: {} },
      { id: 'S02', from: 36, to: 71, act: 'A', world: 'W2', kind: '2D', what: 'card', cut: 'hard', text: ['t1'], params: {} },
    ],
    cues: { start: 0, drop: 36, beats: [0, 12, 24, 36], end: 72 },
    text: {
      t1: { str: '测试字幕', lang: 'zh', role: 'caption', from: 6, to: 65, src: '' },
    },
    tracks: {
      phrases: [{ id: 'P1', from: 0, to: 71, label: 'opening', params: {} }],
    },
  };
}

function toShotsJs(obj) {
  return `window.T3_SHOTS = ${JSON.stringify(obj, null, 2)};\n`;
}

try {
  // -------------------------------------------------------------------------
  // 1. J-1: 5 mandatory invalid cases (exit 2) + syntax error (exit 1) + valid (exit 0)
  // -------------------------------------------------------------------------

  // 1a. Duplicate shot id
  const dDup = makeValidData();
  dDup.shots[1].id = 'S01';
  const rDup = runCli([writeTmp('bad_dup.js', toShotsJs(dDup))]);
  check(
    'J-1a duplicate shot id exits 2 and reports DUPLICATE_SHOT_ID',
    rDup.status === 2 && rDup.out.includes('DUPLICATE_SHOT_ID'),
    `status=${rDup.status}\n${rDup.out}`
  );

  // 1b. Overlapping shot frames (inclusive closed boundary: 0..35 and 35..71 overlap at f35)
  const dOv = makeValidData();
  dOv.shots[1].from = 35;
  const rOv = runCli([writeTmp('bad_overlap.js', toShotsJs(dOv))]);
  check(
    'J-1b overlapping shot frames exits 2 and reports SHOT_OVERLAP',
    rOv.status === 2 && rOv.out.includes('SHOT_OVERLAP'),
    `status=${rOv.status}\n${rOv.out}`
  );

  // 1c. Out-of-bounds frames (negative shot frame + text/trans/track > maxFrame)
  const dOobShot = makeValidData();
  dOobShot.shots[0].from = -1;
  const rOobShot = runCli([writeTmp('bad_oob_shot.js', toShotsJs(dOobShot))]);
  check(
    'J-1c(i) negative shot.from exits 2 and reports OUT_OF_BOUNDS',
    rOobShot.status === 2 && rOobShot.out.includes('OUT_OF_BOUNDS'),
    `status=${rOobShot.status}\n${rOobShot.out}`
  );

  const dOobText = makeValidData();
  dOobText.text.t1.to = 99;
  dOobText.shots[0].trans = { kind: 'wipe', from: 30, to: 80 };
  dOobText.tracks.phrases[0].to = 75;
  const rOobText = runCli([writeTmp('bad_oob_refs.js', toShotsJs(dOobText))]);
  const oobMatches = (rOobText.out.match(/OUT_OF_BOUNDS/g) || []).length;
  check(
    'J-1c(ii) out-of-bounds text/trans/track exits 2 with 3 OUT_OF_BOUNDS errors',
    rOobText.status === 2 && oobMatches === 3,
    `status=${rOobText.status} matches=${oobMatches}\n${rOobText.out}`
  );

  // 1d. Reference to non-existent text id
  const dMissingTxt = makeValidData();
  dMissingTxt.shots[0].text = ['t1', 'ghost_caption'];
  const rMissingTxt = runCli([writeTmp('bad_missing_text.js', toShotsJs(dMissingTxt))]);
  check(
    'J-1d missing text reference exits 2 and reports MISSING_TEXT_REF',
    rMissingTxt.status === 2 && rMissingTxt.out.includes('MISSING_TEXT_REF') && rMissingTxt.out.includes('ghost_caption'),
    `status=${rMissingTxt.status}\n${rMissingTxt.out}`
  );

  // 1e. Out-of-bounds cues (single > totalFrames, single < 0, array element > totalFrames)
  const dBadCue = makeValidData();
  dBadCue.cues.tooLate = 73; // totalFrames = 72, so 72 is valid sentinel, 73 is OOB
  dBadCue.cues.neg = -2;
  dBadCue.cues.beats = [0, 12, 999];
  const rBadCue = runCli([writeTmp('bad_cue.js', toShotsJs(dBadCue))]);
  const cueOobCount = (rBadCue.out.match(/CUE_OUT_OF_BOUNDS/g) || []).length;
  check(
    'J-1e out-of-bounds single & array cues exit 2 with 3 CUE_OUT_OF_BOUNDS errors',
    rBadCue.status === 2 && cueOobCount === 3,
    `status=${rBadCue.status} count=${cueOobCount}\n${rBadCue.out}`
  );

  // 1f. Broken JSON / missing header -> exit 1
  const rBadSyntax = runCli([writeTmp('bad_syntax.js', 'window.T3_SHOTS = { "version": 1, };\n')]);
  check('J-1f JSON syntax error exits 1', rBadSyntax.status === 1, `status=${rBadSyntax.status}`);

  // 1g. Valid fixture + sentinel cue end === totalFrames + assets/template/shots.js -> exit 0
  const validPath = writeTmp('valid.js', toShotsJs(makeValidData()));
  const rValid = runCli([validPath]);
  check('J-1g(i) valid fixture (incl. end === totalFrames sentinel) exits 0', rValid.status === 0, rValid.out);

  const rTpl = runCli([TEMPLATE_SHOTS]);
  check('J-1g(ii) assets/template/shots.js exits 0', rTpl.status === 0, rTpl.out);

  // -------------------------------------------------------------------------
  // 2. J-2: Byte-for-byte round-trip (NO raw cache cheating!)
  // -------------------------------------------------------------------------

  // 2a. Standard 2-space JSON with unknown keys at every level & non-alphabetical key order:
  //     Verify BOTH full readShotsFile->serializeShots AND pure JSON.parse->JSON.stringify (no layout!)
  const stdWeirdRaw =
    'window.T3_SHOTS = {\n' +
    '  "zebraTop": "stay-at-top",\n' +
    '  "version": 1,\n' +
    '  "fps": 24,\n' +
    '  "alphaTop": {\n' +
    '    "k9": 9,\n' +
    '    "k1": 1\n' +
    '  },\n' +
    '  "shots": [\n' +
    '    {\n' +
    '      "shotUnknownFirst": "x",\n' +
    '      "id": "B22",\n' +
    '      "from": 0,\n' +
    '      "to": 35,\n' +
    '      "act": "B",\n' +
    '      "world": "B10",\n' +
    '      "kind": "3D",\n' +
    '      "what": "栈桥起点，夜海",\n' +
    '      "cut": "hard",\n' +
    '      "text": [\n' +
    '        "b22_caption"\n' +
    '      ],\n' +
    '      "params": {\n' +
    '        "zParam": 2,\n' +
    '        "aParam": 1\n' +
    '      },\n' +
    '      "shotUnknownLast": true\n' +
    '    }\n' +
    '  ],\n' +
    '  "cues": {\n' +
    '    "drop": 12,\n' +
    '    "c01_beats": [\n' +
    '      0,\n' +
    '      12,\n' +
    '      24\n' +
    '    ]\n' +
    '  },\n' +
    '  "text": {\n' +
    '    "b22_caption": {\n' +
    '      "textUnknown": "keep-me",\n' +
    '      "str": "整份证明，一共 175,187 个文件。",\n' +
    '      "lang": "zh",\n' +
    '      "role": "caption",\n' +
    '      "from": 0,\n' +
    '      "to": 35,\n' +
    '      "src": ""\n' +
    '    }\n' +
    '  },\n' +
    '  "tracks": {\n' +
    '    "phrases": [\n' +
    '      {\n' +
    '        "trackUnknown": 7,\n' +
    '        "id": "P7",\n' +
    '        "from": 0,\n' +
    '        "to": 35,\n' +
    '        "label": "",\n' +
    '        "params": {}\n' +
    '      }\n' +
    '    ]\n' +
    '  }\n' +
    '};\n';
  const stdWeirdPath = writeTmp('j2_std_weird.js', stdWeirdRaw);
  const stdOrigBuf = fs.readFileSync(stdWeirdPath);
  const stdParsed = readShotsFile(stdWeirdPath);
  check('J-2a(i) unknown keys at all 4 levels pass validation', validateShots(stdParsed.data).ok);
  check(
    'J-2a(ii) parsed JS object retains unknown keys & exact non-alphabetical key order',
    Object.keys(stdParsed.data).join(',') === 'zebraTop,version,fps,alphaTop,shots,cues,text,tracks' &&
      Object.keys(stdParsed.data.shots[0])[0] === 'shotUnknownFirst' &&
      Object.keys(stdParsed.data.text.b22_caption)[0] === 'textUnknown' &&
      Object.keys(stdParsed.data.tracks.phrases[0])[0] === 'trackUnknown'
  );
  // Real JSON.parse -> JSON.stringify round-trip with NO layout cache!
  const pureRoundtripStr = serializeShots(
    {
      data: JSON.parse(JSON.stringify(stdParsed.data)),
      meta: {
        prefix: stdParsed.meta.prefix,
        suffix: stdParsed.meta.suffix,
        indent: stdParsed.meta.indent,
        eol: stdParsed.meta.eol,
      },
    },
    { format: 'standard' }
  );
  check(
    'J-2a(iii) pure JSON.parse -> serializeShots(standard) byte-for-byte identical (Buffer.compare === 0)',
    Buffer.compare(Buffer.from(pureRoundtripStr, 'utf8'), stdOrigBuf) === 0
  );

  // 2b. Custom hand-formatted inline style + CRLF + comments + non-ascending numeric-string keys
  const customRaw = [
    '// Custom header comment (must survive round-trip)',
    'window.T3_SHOTS = {',
    '  "version": 1, "fps": 24, "customTop": "preserve",',
    '  "shots": [',
    '    { "uShot": 42, "id": "B22", "from": 0, "to": 35, "act": "B", "world": "B10", "kind": "3D", "what": "栈桥", "cut": "hard", "text": ["b22_caption"], "params": {} }',
    '  ],',
    '  "cues": { "drop": 12, "10": 10, "2": 2 },',
    '  "text": { "b22_caption": { "uTxt": 1, "str": "字幕", "lang": "zh", "role": "caption", "from": 0, "to": 35, "src": "" } },',
    '  "tracks": { "phrases": [ { "uTrk": "ok", "id": "P7", "from": 0, "to": 35, "label": "", "params": {} } ] }',
    '}; // trailing comment',
    '',
  ].join('\r\n');
  const customPath = writeTmp('j2_custom.js', customRaw);
  const customOutPath = path.join(tmpDir, 'j2_custom_out.js');
  const rWrite = runCli(['--write', customOutPath, customPath]);
  check(
    'J-2b(i) --write custom inline/CRLF/numeric-key file is byte-for-byte identical',
    rWrite.status === 0 && Buffer.compare(fs.readFileSync(customOutPath), fs.readFileSync(customPath)) === 0,
    rWrite.out
  );
  const rRtCustom = runCli(['--roundtrip', customPath]);
  check('J-2b(ii) --roundtrip custom file exits 0', rRtCustom.status === 0, rRtCustom.out);

  // 2c. Live mutation proof (proves serializeShots genuinely reads parsed.data!)
  const mutParsed = readShotsFile(customPath);
  mutParsed.data.customTop = 'mutated-value';
  mutParsed.data.shots[0].what = '栈桥改版';
  mutParsed.data.shots[0].addedField = 777;
  delete mutParsed.data.shots[0].uShot;
  const mutStr = serializeShots(mutParsed);
  const reParsed = parseShotsText(mutStr);
  check(
    'J-2c live mutations (edit/add/delete) reflected cleanly while untouched unknown keys survive',
    reParsed.data.customTop === 'mutated-value' &&
      reParsed.data.shots[0].what === '栈桥改版' &&
      reParsed.data.shots[0].addedField === 777 &&
      !Object.prototype.hasOwnProperty.call(reParsed.data.shots[0], 'uShot') &&
      reParsed.data.text.b22_caption.uTxt === 1 &&
      reParsed.data.tracks.phrases[0].uTrk === 'ok' &&
      mutStr.includes('"10": 10, "2": 2')
  );

  // 2d. Template round-trip
  const rRtTpl = runCli(['--roundtrip', TEMPLATE_SHOTS]);
  check('J-2d assets/template/shots.js --roundtrip exits 0', rRtTpl.status === 0, rRtTpl.out);

  // -------------------------------------------------------------------------
  // 3. --diff <old.js> <new.js>
  // -------------------------------------------------------------------------
  const rDiffSame = runCli(['--diff', validPath, validPath]);
  check(
    '3a --diff identical files exits 0 and prints No differences.',
    rDiffSame.status === 0 && rDiffSame.stdout.includes('No differences.'),
    rDiffSame.out
  );

  const dNew = makeValidData();
  dNew.fps = 30;
  dNew.shots[0].what = 'open-v2';
  dNew.shots.push({ id: 'S03', from: 72, to: 95, act: 'B', world: 'W3', kind: '3D', what: 'added', cut: 'hard', params: {} });
  dNew.cues.drop = 38;
  dNew.cues.newCue = 80;
  dNew.text.t1.str = '修改后字幕';
  dNew.tracks.phrases[0].label = 'opening-v2';
  dNew.extraNote = 'v2';
  const newPath = writeTmp('valid_v2.js', toShotsJs(dNew));
  const rDiff = runCli(['--diff', validPath, newPath]);
  check(
    '3b --diff lists meta, shots, cues, text, tracks, extra changes and exits 0',
    rDiff.status === 0 &&
      rDiff.stdout.includes('[meta] fps') &&
      rDiff.stdout.includes('[shots] S01') &&
      rDiff.stdout.includes('+ [shots] S03') &&
      rDiff.stdout.includes('[cues] drop') &&
      rDiff.stdout.includes('+ [cues] newCue') &&
      rDiff.stdout.includes('[text] t1') &&
      rDiff.stdout.includes('[tracks] phrases.P1') &&
      rDiff.stdout.includes('+ [extra] extraNote'),
    rDiff.out
  );
  const diffObj = diffShots(makeValidData(), dNew);
  check('3c diffShots structured summary totals match changes.length', diffObj.summary.total === diffObj.changes.length && diffObj.summary.total === 8);

  // -------------------------------------------------------------------------
  // 4. --md <shots.js>
  // -------------------------------------------------------------------------
  const rMd1 = runCli(['--md', TEMPLATE_SHOTS]);
  const rMd2 = runCli([TEMPLATE_SHOTS, '--md']);
  check(
    '4 --md outputs Markdown tables (both flag orders) and exits 0',
    rMd1.status === 0 &&
      rMd2.status === 0 &&
      rMd1.stdout === rMd2.stdout &&
      rMd1.stdout.includes('| id | 帧 | 帧数 | act | world | kind | what | cut | text |') &&
      rMd1.stdout.includes('| S01 |') &&
      rMd1.stdout.includes('## 卡点（cues）') &&
      rMd1.stdout.includes('## 字表（text）') &&
      rMd1.stdout.includes('## 轨道（tracks）'),
    rMd1.out.slice(0, 300)
  );

  // -------------------------------------------------------------------------
  // 5. --page <index.html> T3_CONFIG.cues conflict check
  // -------------------------------------------------------------------------
  const pageMatchPath = writeTmp(
    'page_match.html',
    `<!DOCTYPE html><html><head>
<!-- <script>window.T3_CONFIG = { cues: { drop: 9999 } };</script> -->
<script>
// window.T3_CONFIG = { cues: { drop: 8888 } };
window.T3_CONFIG = {
  fps: 24,
  /* cues: { drop: 7777 }, */
  cues: {
    start: 0,
    drop: 24 + 12, // equals 36
    beats: [0, 12, 24, 36],
    pageOnlyCue: 50,
    end: 72,
  }
};
</script>
</head><body></body></html>`
  );
  const rPageMatch = runCli([validPath, '--page', pageMatchPath]);
  check(
    '5a --page matching cues (incl. simple expr & ignored comments & one-sided keys) exits 0',
    rPageMatch.status === 0,
    `status=${rPageMatch.status}\n${rPageMatch.out}`
  );

  const pageConflictPath = writeTmp(
    'page_conflict.html',
    `<!DOCTYPE html><html><head><script>
window.T3_CONFIG = {
  fps: 24,
  cues: {
    start: 0,
    drop: 40,
    beats: 12,
    end: 72
  }
};
</script></head><body></body></html>`
  );
  const rPageConflict = runCli([validPath, '--page', pageConflictPath]);
  check(
    '5b --page conflicting cues exits 2 and reports cue name, page value, and shots value',
    rPageConflict.status === 2 &&
      rPageConflict.out.includes('CUE_PAGE_CONFLICT') &&
      rPageConflict.out.includes('drop') &&
      rPageConflict.out.includes('page=40') &&
      rPageConflict.out.includes('shots=36') &&
      rPageConflict.out.includes('beats') &&
      rPageConflict.out.includes('page=12') &&
      rPageConflict.out.includes('shots=[0,12,24,36]'),
    `status=${rPageConflict.status}\n${rPageConflict.out}`
  );

  const pageNoCuesPath = writeTmp(
    'page_nocues.html',
    `<!DOCTYPE html><html><head><script>window.T3_CONFIG = { fps: 24, start: 0, end: 3 };</script></head></html>`
  );
  const rPageNoCues = runCli([validPath, '--page', pageNoCuesPath]);
  check('5c --page with no T3_CONFIG.cues exits 0', rPageNoCues.status === 0, rPageNoCues.out);

  const parsedExprCues = parsePageConfigCues(fs.readFileSync(pageMatchPath, 'utf8'));
  check('5d parsePageConfigCues evaluates arithmetic expression accurately', parsedExprCues && parsedExprCues.drop === 36);

  console.log(`\nshots_check test suite: ${passed} passed, ${failed} failed`);
  process.exit(failed === 0 ? 0 : 1);
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
