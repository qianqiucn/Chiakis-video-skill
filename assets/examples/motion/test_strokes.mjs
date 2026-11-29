// test_strokes.mjs — type.write and type.neon in lib/motion/strokes.js.
// Checks layout & strokeLen, write (line & mask modes, 100% glyph coverage at completion), tube ignition patterns
// ('stutter' at 24 fps & 48 fps, 'instant', custom pairs, stagger), bulbs minimum join spacing & chase flare, and purity.
// Run: node test_strokes.mjs   (exit 1 on any failure)
import { page, tally, grid, mockCanvas } from './_harness.mjs';

const T = tally('strokes.js (type.write, type.neon)');
const W = page(), mv = W.T3.mv;
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;

// Synthetic baseline-anchored glyph dataset (including a T-junction glyph to test bulb join spacing)
const DATA = {
  font: 'TestSans',
  px: 256,
  glyphs: {
    T: {
      adv: 0.62,
      len: 1.24,
      nib: 0.16,
      strokes: [
        [[0.08, -0.72], [0.54, -0.72]],
        [[0.31, -0.72], [0.31, -0.04]],
      ],
    },
    L: {
      adv: 0.58,
      len: 1.10,
      nib: 0.16,
      strokes: [
        [[0.14, -0.72], [0.14, -0.04], [0.50, -0.04]],
      ],
    },
    十: {
      adv: 1.0,
      len: 1.60,
      nib: 0.18,
      strokes: [
        [[0.10, -0.40], [0.90, -0.40]],
        [[0.50, -0.80], [0.50, 0.0]],
      ],
    },
  },
};

// 1. strokeLen & memoized layout
{
  const len = mv.strokeLen(DATA, 'TL 十');
  T.ok('strokeLen sums em lengths across glyphs and ignores spaces', near(len, 1.24 + 1.10 + 1.60, 1e-6));

  const L1 = mv.layout(DATA, 'TL', { size: 100, x: 200, y: 120, align: 'center', tracking: 10 });
  const L2 = mv.layout(DATA, 'TL', { size: 100, x: 200, y: 120, align: 'center', tracking: 10 });
  const expectedW = 0.62 * 100 + 10 + 0.58 * 100; // 130 px
  T.ok('layout computes centered x0, tracking, and memoizes by options',
    L1 === L2 && near(L1.width, expectedW) && near(L1.x0, 200 - expectedW / 2));
}

// 2. type.write: boundaries, line progression, and 100 % real-glyph coverage in mask mode at completion
{
  const Wc = 220, Hc = 120, font = '700 72px sans-serif';
  const cBefore = mockCanvas(Wc, Hc);
  mv.write(cBefore.getContext('2d'), 10, { data: DATA, text: 'TL', size: 72, x: 24, y: 92, at: 10, dur: 20, font, mode: 'mask' });
  T.ok('write: before/at `at` draws nothing', cBefore._buf.every((v) => v === 0));

  // Line mode grows stroke pixels monotonically
  const cMidLine = mockCanvas(Wc, Hc), cEndLine = mockCanvas(Wc, Hc);
  mv.write(cMidLine.getContext('2d'), 18, { data: DATA, text: 'TL', size: 72, x: 24, y: 92, at: 10, dur: 20, mode: 'line', nib: 0.12 });
  mv.write(cEndLine.getContext('2d'), 30, { data: DATA, text: 'TL', size: 72, x: 24, y: 92, at: 10, dur: 20, mode: 'line', nib: 0.12 });
  const countLit = (buf) => { let n = 0; for (let i = 3; i < buf.length; i += 4) if (buf[i] > 0) n++; return n; };
  T.ok('write (line mode): reveals skeleton progressively from 0 to full',
    countLit(cMidLine._buf) > 20 && countLit(cEndLine._buf) > countLit(cMidLine._buf));

  // Mask mode: compare end of reveal (f = 30) against direct fillText at each layout glyph anchor
  const ref = mockCanvas(Wc, Hc), rctx = ref.getContext('2d');
  const L = mv.layout(DATA, 'TL', { size: 72, x: 24, y: 92 });
  rctx.font = font; rctx.fillStyle = '#ffeeaa'; rctx.textAlign = 'left'; rctx.textBaseline = 'alphabetic';
  for (const g of L.glyphs) rctx.fillText(g.ch, g.x, g.y);

  const cMidMask = mockCanvas(Wc, Hc), cEndMask = mockCanvas(Wc, Hc);
  mv.write(cMidMask.getContext('2d'), 16, { data: DATA, text: 'TL', size: 72, x: 24, y: 92, at: 10, dur: 20, font, color: '#ffeeaa', mode: 'mask' });
  mv.write(cEndMask.getContext('2d'), 30, { data: DATA, text: 'TL', size: 72, x: 24, y: 92, at: 10, dur: 20, font, color: '#ffeeaa', mode: 'mask' });

  let refPx = 0, coveredPx = 0, spilledPx = 0;
  for (let i = 3; i < ref._buf.length; i += 4) {
    if (ref._buf[i] > 0) {
      refPx++;
      if (cEndMask._buf[i] === ref._buf[i]) coveredPx++;
    } else if (cEndMask._buf[i] > 0) {
      spilledPx++;
    }
  }
  T.ok('write (mask mode): covers 100 % of the real glyph at completion and never spills outside it',
    refPx > 50 && coveredPx === refPx && spilledPx === 0 && countLit(cMidMask._buf) > 0 && countLit(cMidMask._buf) < refPx,
    `covered ${coveredPx}/${refPx}, mid=${countLit(cMidMask._buf)}`);
}

// 3. type.neon: T3.mv.tube & T3.mv.tubeAt ignition patterns ('stutter', FPS scaling, 'instant', custom pairs)
{
  const base = { data: DATA, text: 'TL', size: 80, at: 20, stagger: 3, ignite: 'stutter' };
  // Glyph 0 starts at f=20; at 24 fps: [20,22)->1, [22,24)->0, [24,26)->0.7, [26,27)->0, [27,30)->ramp 0..1, >=30->1
  const samples = [19, 20, 21.5, 22, 23.5, 24, 25.5, 26.2, 27.75, 28.5, 30].map((f) => mv.tubeAt(f, base)[0]);
  const expected = [0, 1, 1, 0, 0, 0.7, 0.7, 0, 0.25, 0.5, 1];
  T.ok('tube stutter ignition matches 2f on, 2f off, 2f 70%, 1f off, 3f ramp at 24 fps',
    samples.every((v, i) => near(v, expected[i], 1e-9)), samples.map((v) => v.toFixed(2)).join(','));

  // Glyph 1 starts stagger=3 frames later (at f = 23)
  T.ok('tube staggers subsequent glyphs by `stagger` frames',
    mv.tubeAt(22, base)[1] === 0 && mv.tubeAt(23, base)[1] === 1 && mv.tubeAt(25, base)[1] === 0);

  // At 48 fps, frame durations double cleanly
  const W48 = page(); W48.T3_CONFIG = { fps: 48 };
  T.ok('tube scales stutter frame counts by T3_CONFIG.fps / 24',
    W48.T3.mv.tubeAt(23, base)[0] === 1 && W48.T3.mv.tubeAt(25, base)[0] === 0 && near(W48.T3.mv.tubeAt(37, base)[0], 0.5));

  // Instant and custom [[frames, level], …] pairs + drawing check
  const cust = { data: DATA, text: 'T', size: 80, at: 10, ignite: [[3, 0.4], [2, 0], [1, 1]] };
  T.ok('tube supports custom [frames, level] pairs and instant mode',
    near(mv.tubeAt(11, cust)[0], 0.4) && mv.tubeAt(14, cust)[0] === 0 && mv.tubeAt(15.5, cust)[0] === 1
    && mv.tubeAt(10, { ...cust, ignite: 'instant' })[0] === 1);

  const tubeCv = mockCanvas(160, 120);
  mv.tube(tubeCv.getContext('2d'), 32, { data: DATA, text: 'T', size: 80, x: 20, y: 90, at: 20 });
  T.ok('tube draws glowing tube + bright core onto 2D context', tubeCv._buf.some((v, i) => i % 4 === 3 && v > 200));
}

// 4. type.neon: T3.mv.bulbs & T3.mv.bulbsAt — strict minimum spacing across joins & sequential chase flare
{
  const bOpts = { data: DATA, text: '十T', size: 100, x: 10, y: 90, at: 10, spacing: 0.10, chase: 2 };
  const minPx = 0.10 * 100;
  const states0 = mv.bulbsAt(9, bOpts);
  const statesMid = mv.bulbsAt(12, bOpts); // (12 - 10) * 2 = 4 -> bulbs 0..4 lit, bulb 4 just turned on (flare = 1)
  let minPair = Infinity;
  for (let i = 0; i < statesMid.length; i++) {
    for (let j = i + 1; j < statesMid.length; j++) {
      minPair = Math.min(minPair, Math.hypot(statesMid[i].x - statesMid[j].x, statesMid[i].y - statesMid[j].y));
    }
  }
  T.ok('bulbs: no two bulbs closer than spacing * size, even across stroke junctions',
    statesMid.length >= 12 && minPair >= minPx - 1e-3, `${statesMid.length} bulbs, minPair=${minPair.toFixed(2)}px vs ${minPx}px`);
  T.ok('bulbs: chase lights bulbs in order with decaying turn-on flare',
    states0.every((b) => !b.on) && statesMid[0].on && statesMid[4].on && !statesMid[5].on && statesMid[4].flare > statesMid[0].flare);

  const bCv = mockCanvas(200, 120);
  mv.bulbs(bCv.getContext('2d'), 25, bOpts);
  T.ok('bulbs: draws lit marquee bulbs onto 2D context', bCv._buf.some((v, i) => i % 4 === 3 && v > 200));
}

// 5. Purity & validation errors
{
  const F = grid(5, 35, 0.5);
  const o = { data: DATA, text: 'TL', size: 80, at: 10, stagger: 2 };
  const fwd = F.map((f) => JSON.stringify([mv.tubeAt(f, o), mv.bulbsAt(f, o)]));
  const rev = new Map([...F].reverse().map((f) => [f, JSON.stringify([mv.tubeAt(f, o), mv.bulbsAt(f, o)])]));
  T.ok('pure: tubeAt and bulbsAt match in forward and reverse frame order', F.every((f, i) => rev.get(f) === fwd[i]));

  const dctx = mockCanvas(32, 32).getContext('2d');
  T.throws('missing glyph in skeleton data throws naming glyph_skeleton.py', () => mv.strokeLen(DATA, 'Z'));
  T.throws('write mask mode without font throws', () => mv.write(dctx, 15, { data: DATA, text: 'T', size: 40, at: 0, dur: 10, mode: 'mask' }));
  T.throws('tube with bad ignite throws', () => mv.tubeAt(10, { data: DATA, text: 'T', size: 40, at: 0, ignite: 'blink' }));
  T.throws('bulbs with non-positive spacing throws', () => mv.bulbsAt(10, { data: DATA, text: 'T', size: 40, at: 0, spacing: 0 }));
}

T.done();
