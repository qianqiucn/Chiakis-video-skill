// test_glow.mjs — unit tests for lib/motion/glow.js (fx.glow, fx.impact-cel)
import { loadTemplate, mockCanvas, tally } from './_harness.mjs';

const T = tally('glow.js (fx.glow, fx.impact-cel)');
const W = loadTemplate();
const { fx } = W.T3;

// 1. Soft-shoulder tonemap math
T.ok('glowShoulder is exact identity below knee', Math.abs(fx.glowShoulder(0.4, 0.78) - 0.4) < 1e-12);
T.ok('glowShoulder smoothly approaches 1 above knee without clipping hard', fx.glowShoulder(1.8, 0.78) > 0.78 && fx.glowShoulder(1.8, 0.78) < 1.0 && fx.glowShoulder(4.0, 0.78) > fx.glowShoulder(1.8, 0.78));

// 2. fx.glow silhouette occlusion + halation + determinism
{
  const cv = mockCanvas(80, 60), ctx = cv.getContext('2d');
  const cvNoSil = mockCanvas(80, 60), ctxNoSil = cvNoSil.getContext('2d');

  const drawScene = (sx, _f, w, h) => {
    sx.fillStyle = '#080810'; sx.fillRect(0, 0, w, h);
    sx.fillStyle = '#182030'; sx.fillRect(28, 16, 24, 28);
  };
  const drawEmissive = (ex) => {
    ex.fillStyle = '#4dffff'; ex.fillRect(24, 14, 32, 32);
  };
  const drawSil = (mx) => {
    mx.fillStyle = '#ffffff'; mx.fillRect(28, 16, 24, 28);
  };

  fx.glow(ctxNoSil, 10, { scene: drawScene, emissive: drawEmissive, bloom: 1.0, halation: 0.4, force2D: true });
  fx.glow(ctx, 10, {
    scene: drawScene, emissive: drawEmissive, silhouettes: [drawSil],
    ghosts: { steps: 2, dt: 1, decay: 0.5, draw: (gx, fr) => { gx.fillStyle = '#ff4488'; gx.fillRect(10 + Math.round(fr) % 4, 24, 8, 8); } },
    bloom: 1.0, halation: 0.4, occludeBloom: 0.9, force2D: true,
  });

  const midNoSil = ctxNoSil.getImageData(40, 30, 1, 1).data;
  const midSil = ctx.getImageData(40, 30, 1, 1).data;
  T.ok('silhouette stamps black on emissive and shields interior from glow bleed', midSil[1] < midNoSil[1] * 0.35, `shieldedG=${midSil[1]} vs unshieldedG=${midNoSil[1]}`);

  // Out-of-order determinism
  const cv2 = mockCanvas(80, 60), ctx2 = cv2.getContext('2d');
  fx.glow(ctx2, 25, { scene: drawScene, emissive: drawEmissive, silhouettes: [drawSil], force2D: true });
  fx.glow(ctx2, 10, {
    scene: drawScene, emissive: drawEmissive, silhouettes: [drawSil],
    ghosts: { steps: 2, dt: 1, decay: 0.5, draw: (gx, fr) => { gx.fillStyle = '#ff4488'; gx.fillRect(10 + Math.round(fr) % 4, 24, 8, 8); } },
    bloom: 1.0, halation: 0.4, occludeBloom: 0.9, force2D: true,
  });
  let maxD = 0;
  for (let i = 0; i < cv._buf.length; i++) maxD = Math.max(maxD, Math.abs(cv._buf[i] - cv2._buf[i]));
  T.ok('fx.glow is pixel-identical across out-of-order frames', maxD === 0, `maxDiff=${maxD}`);
}

// 3. celLightBands clips neon bands strictly inside cel alpha
{
  const cv = mockCanvas(64, 64), ctx = cv.getContext('2d');
  fx.celLightBands(
    ctx,
    (cx) => { cx.fillStyle = '#223355'; cx.fillRect(16, 16, 32, 32); },
    (bx) => { bx.fillStyle = '#ff55aa'; bx.fillRect(0, 24, 64, 16); }
  );
  const outside = ctx.getImageData(4, 30, 1, 1).data;
  const inside = ctx.getImageData(32, 30, 1, 1).data;
  T.ok('celLightBands clips neon sweep strictly inside cel silhouette', outside[3] === 0 && inside[0] > 200, `outA=${outside[3]} inR=${inside[0]}`);
}

// 4. fx.impact-cel 2-frame schedule, silhouette + speed lines, and flash ceiling
{
  const stPre = fx.impactCelAt(19, { at: 20, dur: 2 });
  const st0 = fx.impactCelAt(20, { at: 20, dur: 2 });
  const st1 = fx.impactCelAt(21, { at: 20, dur: 2 });
  const stPost = fx.impactCelAt(22, { at: 20, dur: 2 });
  T.ok('impactCelAt fires for exactly 2 frames and marks after=true from f=at+dur', !stPre.active && !stPre.after && st0.active && st0.localFrame === 0 && st1.active && st1.localFrame === 1 && !stPost.active && stPost.after);

  T.throws('impactCelAt enforces <= 3 flashes/s ceiling by default', () => fx.impactCelAt(10, { hits: [0, 5, 10, 15], fps: 24 }));
  const okStrobe = fx.impactCelAt(10, { hits: [0, 5, 10, 15], fps: 24, allowStrobe: true });
  T.ok('impactCelAt allows > 3 flashes/s when allowStrobe: true', okStrobe.active && okStrobe.hitIndex === 2);

  const cv = mockCanvas(80, 60), ctx = cv.getContext('2d');
  ctx.lineWidth = 7.5;
  ctx.strokeStyle = '#123456';
  fx.impactCel(ctx, 20, {
    at: 20, dur: 2, bg: '#0a0410', fg: '#ffffff', lineColor: '#ff2a3a', r0: 12,
    subject: (sx) => { sx.fillStyle = '#3388cc'; sx.fillRect(30, 20, 20, 20); },
  });
  const center = ctx.getImageData(40, 30, 1, 1).data;
  T.ok('impactCel renders flat white silhouette over stark ground and preserves ctx state', center[0] > 245 && center[1] > 245 && ctx.lineWidth === 7.5 && ctx.strokeStyle === '#123456');
}

T.throws('glow rejects invalid frame', () => fx.glow(mockCanvas(32, 32).getContext('2d'), NaN));
T.throws('impactCel rejects missing subject during hit', () => fx.impactCel(mockCanvas(32, 32).getContext('2d'), 5, { at: 5 }));

T.done();
