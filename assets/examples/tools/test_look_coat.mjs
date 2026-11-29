// Pixel-level regression test for T3.look.coat() faceGuard blending in headless Chrome.
// Always dispatches headless Chrome through scripts/run_queue.py web.
// Run:
//   python -X utf8 scripts/run_queue.py web --lane look_coat -- node assets/examples/tools/test_look_coat.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SKILL = path.resolve(HERE, '..', '..', '..');
const QUEUE = path.join(SKILL, 'scripts', 'run_queue.py');

if (!process.env.CHIAKI_QUEUE_HELD) {
  const py = process.platform === 'win32' ? 'python' : 'python3';
  const r = spawnSync(py, ['-X', 'utf8', QUEUE, 'web', '--lane', 'test_look_coat', '--min-free-gb', '1.0', '--', process.execPath, fileURLToPath(import.meta.url)], {
    stdio: 'inherit',
    timeout: 120000,
  });
  process.exit(r.status ?? 1);
}

const { openPage } = await import(pathToFileURL(path.join(SKILL, 'scripts', '_cdp.mjs')).href);
const engineUrl = pathToFileURL(path.join(SKILL, 'assets', 'template', 'engine.js')).href;
const lookUrl = pathToFileURL(path.join(SKILL, 'assets', 'template', 'lib', 'look_fx.js')).href;

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chiaki-look-coat-'));
const pagePath = path.join(tmpDir, 'coat_test.html');

fs.writeFileSync(
  pagePath,
  `<!doctype html><html><body>
<script src="${engineUrl}"></script>
<script src="${lookUrl}"></script>
<script>
function makeTex(w, h, fn) {
  const cv = document.createElement('canvas');
  cv.width = w; cv.height = h;
  const ctx = cv.getContext('2d');
  const im = ctx.createImageData(w, h);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      const [r, g, b, a] = fn(x, y);
      const i = (y * w + x) * 4;
      im.data[i] = r; im.data[i + 1] = g; im.data[i + 2] = b; im.data[i + 3] = a;
    }
  }
  ctx.putImageData(im, 0, 0);
  return cv;
}

const paper = makeTex(400, 320, (x, y) => {
  const v = 195 + ((x * 17 + y * 31) % 45);
  return [v, v - 6, v - 14, 255];
});
const grain = makeTex(450, 360, (x, y) => {
  const v = 70 + ((x * 73 ^ y * 41) & 159);
  return [v, v, v, 255];
});
const dust = makeTex(400, 320, (x, y) => {
  const sp = ((x * 97 + y * 53) % 61) === 0 ? 235 : 22;
  return [sp, sp, sp, 255];
});

const W = 320, H = 240;
function renderCase(bgHex, fgOpts) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = bgHex;
  ctx.fillRect(0, 0, W, H);
  const orig = new Uint8ClampedArray(ctx.getImageData(0, 0, W, H).data);
  T3.look.coat(ctx, 5, {
    width: W, height: H,
    paper, paperAlpha: 0.30,
    grain, grainAlpha: 0.24,
    dust, dustAlpha: 0.20,
    scanline: 0.12,
    faceGuard: fgOpts,
  });
  return { orig, out: ctx.getImageData(0, 0, W, H).data };
}

function maxDiffAll(a, b) {
  let m = 0;
  for (let i = 0; i < a.length; i++) m = Math.max(m, Math.abs(a[i] - b[i]));
  return m;
}

function evaluateGuard(bgHex, cx, cy, r, strength) {
  const base = renderCase(bgHex, null);
  const guarded = renderCase(bgHex, { x: cx, y: cy, r, strength });
  let maxOutsideDiff = 0;
  let coreSum = 0, coreN = 0;
  let outerSum = 0, outerN = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const i = (y * W + x) * 4;
      if (d >= r + 2) {
        for (let k = 0; k < 4; k++) {
          maxOutsideDiff = Math.max(maxOutsideDiff, Math.abs(guarded.out[i + k] - base.out[i + k]));
        }
        outerSum += (Math.abs(guarded.out[i] - guarded.orig[i]) + Math.abs(guarded.out[i + 1] - guarded.orig[i + 1]) + Math.abs(guarded.out[i + 2] - guarded.orig[i + 2])) / 3;
        outerN++;
      } else if (d <= r * 0.28) {
        coreSum += (Math.abs(guarded.out[i] - guarded.orig[i]) + Math.abs(guarded.out[i + 1] - guarded.orig[i + 1]) + Math.abs(guarded.out[i + 2] - guarded.orig[i + 2])) / 3;
        coreN++;
      }
    }
  }
  return {
    maxOutsideDiff,
    coreErrToOrig: +(coreSum / Math.max(1, coreN)).toFixed(3),
    outerErrToOrig: +(outerSum / Math.max(1, outerN)).toFixed(3),
  };
}

const blackNoFg = renderCase('#000000', null);
const blackOffFg = renderCase('#000000', { x: -400, y: -400, r: 90 });
const greyNoFg = renderCase('#808080', null);
const greyOffFg = renderCase('#808080', { x: -400, y: -400, r: 90 });

// Camera push/pan transform active on ctx when T3.look.coat() is called:
// outside-face pixels MUST still match no-faceGuard pixel-for-pixel, and ctx transform must be preserved!
function renderTransformedCase(fgOpts) {
  const cv = document.createElement('canvas');
  cv.width = W; cv.height = H;
  const ctx = cv.getContext('2d');
  ctx.fillStyle = '#243048';
  ctx.fillRect(0, 0, W, H);
  // Apply an active camera zoom + pan before drawing scene & calling T3.look.coat
  ctx.translate(-36, -22);
  ctx.scale(1.28, 1.28);
  ctx.fillStyle = '#e29658';
  ctx.fillRect(50, 40, 140, 90);
  ctx.fillStyle = '#4ec8d8';
  ctx.beginPath(); ctx.arc(155, 115, 48, 0, Math.PI * 2); ctx.fill();
  const orig = new Uint8ClampedArray(ctx.getImageData(0, 0, W, H).data);
  T3.look.coat(ctx, 5, {
    width: W, height: H,
    paper, paperAlpha: 0.30,
    grain, grainAlpha: 0.24,
    dust, dustAlpha: 0.20,
    scanline: 0.12,
    faceGuard: fgOpts,
  });
  const tf = ctx.getTransform();
  return {
    orig,
    out: ctx.getImageData(0, 0, W, H).data,
    tfPreserved: Math.abs(tf.a - 1.28) < 1e-5 && Math.abs(tf.d - 1.28) < 1e-5 && Math.abs(tf.e + 36) < 1e-5 && Math.abs(tf.f + 22) < 1e-5,
  };
}

function evaluateTransformedGuard(cx, cy, r, strength) {
  const base = renderTransformedCase(null);
  const guarded = renderTransformedCase({ x: cx, y: cy, r, strength });
  let maxOutsideDiff = 0, coreSum = 0, coreN = 0, outerSum = 0, outerN = 0;
  for (let y = 0; y < H; y++) {
    for (let x = 0; x < W; x++) {
      const d = Math.hypot(x + 0.5 - cx, y + 0.5 - cy);
      const i = (y * W + x) * 4;
      if (d >= r + 2) {
        for (let k = 0; k < 4; k++) {
          maxOutsideDiff = Math.max(maxOutsideDiff, Math.abs(guarded.out[i + k] - base.out[i + k]));
        }
        outerSum += (Math.abs(guarded.out[i] - guarded.orig[i]) + Math.abs(guarded.out[i + 1] - guarded.orig[i + 1]) + Math.abs(guarded.out[i + 2] - guarded.orig[i + 2])) / 3;
        outerN++;
      } else if (d <= r * 0.28) {
        coreSum += (Math.abs(guarded.out[i] - guarded.orig[i]) + Math.abs(guarded.out[i + 1] - guarded.orig[i + 1]) + Math.abs(guarded.out[i + 2] - guarded.orig[i + 2])) / 3;
        coreN++;
      }
    }
  }
  return {
    maxOutsideDiff,
    tfPreserved: guarded.tfPreserved && base.tfPreserved,
    coreErrToOrig: +(coreSum / Math.max(1, coreN)).toFixed(3),
    outerErrToOrig: +(outerSum / Math.max(1, outerN)).toFixed(3),
  };
}

window.__COAT_TEST = {
  blackCornerMaxDiff: maxDiffAll(blackNoFg.out, blackOffFg.out),
  greyCornerMaxDiff: maxDiffAll(greyNoFg.out, greyOffFg.out),
  blackCenterGuard85: evaluateGuard('#000000', 160, 120, 64, 0.85),
  greyCenterGuard85: evaluateGuard('#808080', 160, 120, 64, 0.85),
  greyCenterGuard100: evaluateGuard('#808080', 160, 120, 64, 1.0),
  transformedGuard90: evaluateTransformedGuard(160, 120, 60, 0.90),
};
</script>
</body></html>`,
  'utf8'
);

try {
  const pg = await openPage(pagePath, { motion: false });
  let r;
  try {
    r = await pg.evaluate('window.__COAT_TEST');
  } finally {
    await pg.close();
  }
  console.log(JSON.stringify(r, null, 2));

  assert.ok(r.blackCornerMaxDiff <= 1, `black offscreen faceGuard must match no-faceGuard <=1/255, got ${r.blackCornerMaxDiff}`);
  assert.ok(r.greyCornerMaxDiff <= 1, `mid-grey offscreen faceGuard must match no-faceGuard <=1/255, got ${r.greyCornerMaxDiff}`);
  assert.ok(r.blackCenterGuard85.maxOutsideDiff <= 1, `black outside-face pixels must match no-faceGuard <=1/255, got ${r.blackCenterGuard85.maxOutsideDiff}`);
  assert.ok(r.greyCenterGuard85.maxOutsideDiff <= 1, `grey outside-face pixels must match no-faceGuard <=1/255, got ${r.greyCenterGuard85.maxOutsideDiff}`);
  assert.ok(
    r.blackCenterGuard85.coreErrToOrig < r.blackCenterGuard85.outerErrToOrig * 0.25,
    `black face centre (${r.blackCenterGuard85.coreErrToOrig}) must stay much closer to original than outer coat (${r.blackCenterGuard85.outerErrToOrig})`
  );
  assert.ok(
    r.greyCenterGuard85.coreErrToOrig < r.greyCenterGuard85.outerErrToOrig * 0.25,
    `grey face centre (${r.greyCenterGuard85.coreErrToOrig}) must stay much closer to original than outer coat (${r.greyCenterGuard85.outerErrToOrig})`
  );
  assert.ok(r.greyCenterGuard100.coreErrToOrig <= 1.0, `strength=1.0 face centre must preserve original <=1/255, got ${r.greyCenterGuard100.coreErrToOrig}`);
  assert.equal(r.transformedGuard90.tfPreserved, true, 'ctx scale+translate transform must be preserved after T3.look.coat()');
  assert.ok(r.transformedGuard90.maxOutsideDiff <= 1, `transformed ctx outside-face pixels must match no-faceGuard <=1/255, got ${r.transformedGuard90.maxOutsideDiff}`);
  assert.ok(
    r.transformedGuard90.coreErrToOrig < r.transformedGuard90.outerErrToOrig * 0.25,
    `transformed ctx face centre (${r.transformedGuard90.coreErrToOrig}) must stay much closer to original than outer coat (${r.transformedGuard90.outerErrToOrig})`
  );
  console.log('ALL look_fx.coat faceGuard checks passed.');
} finally {
  fs.rmSync(tmpDir, { recursive: true, force: true });
}
