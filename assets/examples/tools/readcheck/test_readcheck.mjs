// End-to-end Node test for Task 2: scripts/readcheck.mjs across all 7 test pages.
// Each headless Chrome run goes through scripts/run_queue.py web --lane agy.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..', '..', '..', '..');
const QUEUE = path.join(SKILL, 'scripts', 'run_queue.py');
const READCHECK = path.join(SKILL, 'scripts', 'readcheck.mjs');

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chiaki-readcheck-test-'));

function runCase(pageName) {
  const jsonPath = path.join(tmpDir, pageName.replace(/\.html$/, '.json'));
  const r = spawnSync(
    'python',
    ['-X', 'utf8', QUEUE, 'web', '--lane', 'agy', '--', process.execPath, READCHECK, path.join(HERE, pageName), '--json', jsonPath],
    { encoding: 'utf8', timeout: 120000 }
  );
  const data = fs.existsSync(jsonPath) ? JSON.parse(fs.readFileSync(jsonPath, 'utf8')) : null;
  return { status: r.status, out: (r.stdout || '') + (r.stderr || ''), data };
}

try {
  const cases = [
    {
      file: 'ok.html',
      exit: 0,
      check(d) {
        assert.equal(d.blocks.length, 1);
        assert.equal(d.blocks[0].verdict, 'OK');
        assert.ok(d.blocks[0].held_s >= d.blocks[0].needed_s);
      },
    },
    {
      file: 'short.html',
      exit: 1,
      check(d) {
        assert.equal(d.blocks.length, 1);
        assert.equal(d.blocks[0].verdict, 'SHORT');
        assert.ok(d.blocks[0].held_s < d.blocks[0].needed_s);
      },
    },
    {
      file: 'typed.html',
      exit: 0,
      check(d) {
        assert.equal(d.blocks.length, 1, 'typed-out line must collapse into a single block');
        assert.equal(d.blocks[0].text, 'BRIGHT LIGHT');
        assert.equal(d.blocks[0].first_frame, 22, 'judged from the frame the final text became complete (f22)');
        assert.equal(d.blocks[0].last_frame, 95);
        assert.equal(d.blocks[0].verdict, 'OK');
      },
    },
    {
      file: 'texture.html',
      exit: 0,
      check(d) {
        assert.equal(d.blocks.length, 1, 'texture block is listed, not dropped');
        assert.equal(d.blocks[0].role, 'texture');
        assert.equal(d.blocks[0].verdict, 'OK');
      },
    },
    {
      file: 'offscreen.html',
      exit: 1,
      check(d) {
        assert.equal(d.blocks.length, 1);
        assert.equal(d.blocks[0].verdict, 'NEVER FULLY VISIBLE');
        assert.equal(d.blocks[0].first_frame, null);
      },
    },
    {
      file: 'canvas.html',
      exit: 0,
      check(d) {
        assert.equal(d.blocks.length, 1);
        assert.equal(d.blocks[0].id, 'canvas:hero-sub');
        assert.equal(d.blocks[0].text, 'CANVAS LYRIC LINE');
        assert.equal(d.blocks[0].verdict, 'OK');
      },
    },
    {
      file: 'empty.html',
      exit: 2,
      check(d) {
        assert.equal(d.blocks.length, 0);
      },
    },
  ];

  for (const c of cases) {
    console.log(`\n--- ${c.file} (expect exit ${c.exit}) ---`);
    const res = runCase(c.file);
    console.log(res.out.trim());
    assert.equal(res.status, c.exit, `${c.file}: expected exit ${c.exit}, got ${res.status}`);
    assert.ok(res.data, `${c.file}: JSON output must be written`);
    assert.equal(res.data.exit_code, c.exit);
    c.check(res.data);
  }

  console.log('\nALL 7 readcheck pages verified.');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
