// End-to-end verification for Task 1: WebGL loss watch in _cdp.mjs, render_fast.mjs, and snap.mjs.
// Every headless Chrome launch goes through scripts/run_queue.py web --lane agy.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..', '..', '..', '..');
const QUEUE = path.join(SKILL, 'scripts', 'run_queue.py');
const RENDER = path.join(SKILL, 'scripts', 'render_fast.mjs');
const SNAP = path.join(SKILL, 'scripts', 'snap.mjs');
const PAGE = path.join(HERE, 'index.html');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chiaki-glwatch-test-'));

function runQueued(nodeArgs) {
  const r = spawnSync('python', ['-X', 'utf8', QUEUE, 'web', '--lane', 'agy', '--', process.execPath, ...nodeArgs], {
    encoding: 'utf8',
    timeout: 180000,
  });
  return { status: r.status, out: (r.stdout || '') + (r.stderr || '') };
}

try {
  console.log('1) Clean render (0..1s, 24 frames):');
  const cleanMp4 = path.join(tmpDir, 'clean.mp4');
  const rClean = runQueued([RENDER, PAGE, '0', '1', cleanMp4, '--workers', '1']);
  console.log(rClean.out.trim());
  assert.equal(rClean.status, 0, 'clean render must exit 0');
  assert.ok(!/WebGL context lost/i.test(rClean.out), 'clean render must not report WebGL loss');
  assert.ok(fs.existsSync(cleanMp4), 'clean output MP4 written');

  console.log('\n2) Passive loss render (lose=6) -> discard, GPU respawn, CPU fallback recovery:');
  const loseMp4 = path.join(tmpDir, 'lose.mp4');
  const rLose = runQueued([RENDER, PAGE, '0', '1', loseMp4, '--workers', '1', '--query', '&lose=6']);
  console.log(rLose.out.trim());
  assert.equal(rLose.status, 0, 'lose=6 render must recover and exit 0');
  assert.match(rLose.out, /WebGL context lost on w0 .*canvas 1920x1080/i, 'must log worker, frame, and canvas size');
  assert.match(rLose.out, /respawning Chrome \(GPU\)/i, 'must try GPU respawn first');
  assert.match(rLose.out, /software fallback \(--disable-gpu\)/i, 'must fall back to CPU and recover');
  assert.ok(fs.existsSync(loseMp4), 'recovered output MP4 written');

  console.log('\n3) Deliberate loss render (forget=6 via WEBGL_lose_context.loseContext()) -> untouched:');
  const forgetMp4 = path.join(tmpDir, 'forget.mp4');
  const rForget = runQueued([RENDER, PAGE, '0', '1', forgetMp4, '--workers', '1', '--query', '&forget=6']);
  console.log(rForget.out.trim());
  assert.equal(rForget.status, 0, 'forget=6 render must exit 0 untouched');
  assert.ok(!/WebGL context lost/i.test(rForget.out), 'deliberate loseContext() must not count as passive loss');

  console.log('\n4) Unrecoverable passive loss (lose=6&lose_always=1) -> fails with exit 1 after fallback:');
  const failMp4 = path.join(tmpDir, 'fail.mp4');
  const rFail = runQueued([RENDER, PAGE, '0', '1', failMp4, '--workers', '1', '--query', '&lose=6&lose_always=1']);
  console.log(rFail.out.trim());
  assert.equal(rFail.status, 1, 'repeated loss after fallback must exit 1');
  assert.match(rFail.out, /after CPU fallback/i, 'must report failure after CPU fallback');

  console.log('\n5) snap.mjs on passive loss vs deliberate loss:');
  const snapLose = runQueued([SNAP, PAGE, path.join(tmpDir, 'snap_lose'), '0,6,12', '--query', '&lose=6']);
  console.log(snapLose.out.trim());
  assert.notEqual(snapLose.status, 0, 'snap.mjs must exit non-zero when passive loss > 0');
  assert.match(snapLose.out, /warning: WebGL context lost/i, 'snap.mjs must print warning line');

  const snapForget = runQueued([SNAP, PAGE, path.join(tmpDir, 'snap_forget'), '0,6,12', '--query', '&forget=6']);
  console.log(snapForget.out.trim());
  assert.equal(snapForget.status, 0, 'snap.mjs must exit 0 on deliberate loseContext()');

  console.log('\nALL gl_watch checks passed.');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
