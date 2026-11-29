// test_cards.mjs — unit tests for lib/motion/cards.js (type.flash-card, fx.mono-invert, type.scramble, steps)
import { loadTemplate, mockCanvas, tally } from './_harness.mjs';

const T = tally('cards.js (type.flash-card, fx.mono-invert, type.scramble)');
const W = loadTemplate();
const { flashCardAt, flashCard, scrambleAt, scramble, steps } = W.T3.type;
const { monoInvertAt, monoInvert } = W.T3.fx;

// 1. type.flash-card ladder 9 -> 6 -> 4 -> 3, 3-frame slam 1.08 -> 1.02 -> 1.0, integer jitter, flash rate guard
{
  const cards = ['一', () => {}, '二', () => {}, '三'];
  const s0 = flashCardAt(10, { at: 10, cards });
  const s1 = flashCardAt(11, { at: 10, cards });
  const s2 = flashCardAt(12, { at: 10, cards });
  T.ok('flashCardAt ladder defaults to 9 -> 6 -> 4 -> 3 -> 3 frames (total 25f)',
    s0.totalFrames === 25 && s0.len === 9 && flashCardAt(19, { at: 10, cards }).len === 6 &&
    flashCardAt(25, { at: 10, cards }).len === 4 && flashCardAt(29, { at: 10, cards }).len === 3);
  T.ok('flashCardAt 3-frame slam scales 1.08 -> 1.02 -> 1.0',
    s0.scale === 1.08 && s1.scale === 1.02 && s2.scale === 1.0);
  T.ok('flashCardAt jitter is integer-px, 10..14 px on first 2 frames and 1..3 px after',
    Number.isInteger(s0.jx) && Number.isInteger(s0.jy) &&
    Math.abs(s0.jx) >= 10 && Math.abs(s0.jx) <= 14 &&
    Math.abs(s2.jx) >= 1 && Math.abs(s2.jx) <= 3);
  T.ok('flashCardAt alternates text / art / text kinds',
    s0.kind === 'text' && flashCardAt(19, { at: 10, cards }).kind === 'art' && flashCardAt(25, { at: 10, cards }).kind === 'text');
  T.ok('flashCardAt is pure across repeated and out-of-order calls',
    JSON.stringify(flashCardAt(26, { at: 10, cards })) === JSON.stringify(flashCardAt(26, { at: 10, cards })));

  // Rapid light/dark strobe (> 3 flips/sec) blocked by default, permitted with allowStrobe: true
  const strobeCards = [
    { text: 'A', bg: '#ffffff', fg: '#000000', len: 3 },
    { text: 'B', bg: '#000000', fg: '#ffffff', len: 3 },
    { text: 'C', bg: '#ffffff', fg: '#000000', len: 3 },
    { text: 'D', bg: '#000000', fg: '#ffffff', len: 3 },
    { text: 'E', bg: '#ffffff', fg: '#000000', len: 3 },
  ];
  T.throws('flashCardAt rejects >3/s full-frame polarity flips without allowStrobe', () => {
    flashCardAt(12, { at: 10, cards: strobeCards, fps: 24 });
  });
  const okStrobe = flashCardAt(12, { at: 10, cards: strobeCards, fps: 24, allowStrobe: true });
  T.ok('flashCardAt allows >3/s flips when allowStrobe: true is explicit', okStrobe.active && okStrobe.index === 0);

  const cv = mockCanvas(240, 140), ctx = cv.getContext('2d');
  ctx.fillStyle = '#123456'; ctx.globalAlpha = 0.77;
  flashCard(ctx, 10, { at: 10, cards, w: 240, h: 140 });
  T.ok('flashCard preserves ctx state (fillStyle & globalAlpha)', ctx.fillStyle === '#123456' && Math.abs(ctx.globalAlpha - 0.77) < 1e-6);
}

// 2. fx.mono-invert: white -> black, black -> accent, zero cyan on red/white/black input, 1..6f guard, <=3/s guard
{
  const cv = mockCanvas(60, 30), ctx = cv.getContext('2d');
  ctx.fillStyle = '#ffffff'; ctx.fillRect(0, 0, 20, 30);   // white third
  ctx.fillStyle = '#000000'; ctx.fillRect(20, 0, 20, 30);  // black third
  ctx.fillStyle = '#ff0000'; ctx.fillRect(40, 0, 20, 30);  // bright red third (RGB invert would turn this #00ffff cyan!)
  monoInvert(ctx, { color: '#d4162b', contrast: 5 });
  const pxW = ctx.getImageData(10, 15, 1, 1).data;
  const pxB = ctx.getImageData(30, 15, 1, 1).data;
  const pxR = ctx.getImageData(50, 15, 1, 1).data;
  T.ok('monoInvert turns pure white into pure black (0,0,0)', pxW[0] === 0 && pxW[1] === 0 && pxW[2] === 0);
  T.ok('monoInvert turns pure black into accent #d4162b (212,22,43)',
    Math.abs(pxB[0] - 212) <= 1 && Math.abs(pxB[1] - 22) <= 1 && Math.abs(pxB[2] - 43) <= 1, `${pxB[0]},${pxB[1]},${pxB[2]}`);
  T.ok('monoInvert never produces cyan (G/B stay <= accent G/B even on red input)',
    pxR[1] <= 23 && pxR[2] <= 44, `${pxR[0]},${pxR[1]},${pxR[2]}`);

  T.throws('monoInvertAt rejects dur > 6 frames by default', () => monoInvertAt(10, { at: 10, dur: 8, fps: 24 }));
  T.throws('monoInvertAt rejects > 3 hits within 1 second by default', () => {
    monoInvertAt(10, { hits: [0, 4, 8, 12], dur: 2, fps: 24 });
  });
  T.ok('monoInvertAt accepts 3 hits within 1 second', monoInvertAt(8, { hits: [0, 8, 16], dur: 2, fps: 24 }).active);
}

// 3. type.scramble + steps(t, a, b, n)
{
  // Without T3_CONFIG.bpm and without { bpm }, scrambleAt throws T3MotionError
  delete W.T3_CONFIG;
  T.throws('scrambleAt throws when neither T3_CONFIG.bpm nor opts.bpm is set', () => {
    scrambleAt(10, { text: '1024', at: 0 });
  });

  // At 120 BPM, 24 fps: 1 beat = 12f, 1 sixteenth = 3f -> digits lock at 3, 6, 9, 12
  W.T3_CONFIG = { fps: 24, bpm: 120 };
  const st5 = scrambleAt(5, { text: '1024', at: 0 });
  T.ok('scrambleAt locks 1 digit per 16th note (3f at 120 BPM / 24 fps)',
    st5.lockFrames.join(',') === '3,6,9,12' && st5.slots[0].locked && !st5.slots[1].locked);
  T.ok('unlocked slot carries 3 ghost trails with alpha 0.85 / 0.30 / 0.14 and -9% step',
    st5.slots[1].trails.length === 3 &&
    st5.slots[1].trails[0].alpha === 0.85 &&
    st5.slots[1].trails[1].alpha === 0.30 &&
    st5.slots[1].trails[2].alpha === 0.14 &&
    Math.abs(st5.slots[1].trails[1].dyNorm - (-0.09)) < 1e-9 &&
    Math.abs(st5.slots[1].trails[2].dyNorm - (-0.18)) < 1e-9);
  const stLock = scrambleAt(3, { text: '1024', at: 0 });
  T.ok('at exact lock frame (d=0), dyNorm = -0.12', Math.abs(stLock.slots[0].dyNorm - (-0.12)) < 1e-9);

  // steps(t, a, b, n)
  T.ok('steps(t, 0, 12, 4) climbs monotonically in 4 steps from 0 to 1',
    steps(0, 0, 12, 4) === 0 &&
    Math.abs(steps(3, 0, 12, 4) - 0.25) < 1e-6 &&
    Math.abs(steps(6, 0, 12, 4) - 0.50) < 1e-6 &&
    steps(12, 0, 12, 4) === 1);

  const cv = mockCanvas(320, 120), ctx = cv.getContext('2d');
  ctx.fillStyle = '#abcdef';
  const rA = scramble(ctx, 5, { text: '1024', at: 0, x: 20, y: 80, size: 48 });
  const snapA = cv._buf.slice();
  ctx.clearRect(0, 0, 320, 120);
  scramble(ctx, 19, { text: '1024', at: 0, x: 20, y: 80, size: 48 });
  ctx.clearRect(0, 0, 320, 120);
  scramble(ctx, 5, { text: '1024', at: 0, x: 20, y: 80, size: 48 });
  const snapB = cv._buf.slice();
  T.ok('scramble renders deterministically after out-of-order seek and preserves ctx',
    rA.width > 0 && ctx.fillStyle === '#abcdef' && snapA.every((v, i) => v === snapB[i]));
}

T.done();
