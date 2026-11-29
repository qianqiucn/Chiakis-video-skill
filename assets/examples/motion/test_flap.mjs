// test_flap.mjs — type.flap (T3.mv.flapAt, T3.mv.flap in lib/motion/glyphs.js).
// Checks split-flap phases, squash 1→0→1, direct vs cycle with 12-flip cap, alignment on unequal lengths,
// unchanged characters staying idle, drawn top/bottom halves and dark middle seam, errors, and purity.
// Run: node test_flap.mjs   (exit 1 on any failure)
import { page, tally, grid, mockCanvas } from './_harness.mjs';

const T = tally('type.flap (split-flap display)');
const W = page(), mv = W.T3.mv;
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;

// 1. Direct flip phases, halves, squash, stagger, and idle unchanged tiles
{
  const opts = { at: 10, from: '1428', to: '1938', dur: 8, stagger: 3 };
  const before = mv.flapAt(10, opts);
  T.ok('unchanged tiles stay idle across the entire move',
    before[0].phase === 'idle' && before[3].phase === 'idle'
    && mv.flapAt(14, opts)[0].phase === 'idle' && mv.flapAt(14, opts)[3].phase === 'idle');
  T.ok('at start frame: changing tiles hold old char in top & bottom',
    before[1].phase === 'before' && before[1].top === '4' && before[1].bottom === '4' && before[1].flap === null);

  // Tile 1 starts at f = 10 + 1*3 = 13, dur = 8 -> first half [13, 17), second half [17, 21)
  const q1 = mv.flapAt(15, opts)[1]; // u = 0.25 -> top half folding down
  T.ok('first half: old upper half folds down (flap=old, top=new behind, bottom=old)',
    q1.phase === 'top' && q1.top === '9' && q1.bottom === '4' && q1.flap === '4' && near(q1.squash, Math.cos(Math.PI * 0.25)));

  const mid = mv.flapAt(17, opts)[1]; // u = 0.5 -> squash hits 0 at the horizontal seam
  T.ok('mid-flip: squash reaches 0 and transitions to bottom half',
    mid.phase === 'bottom' && near(mid.squash, 0, 1e-9) && mid.flap === '9');

  const q3 = mv.flapAt(19, opts)[1]; // u = 0.75 -> new lower half unfolding over old lower half
  T.ok('second half: new lower half unfolds (flap=new, top=new, bottom=old)',
    q3.phase === 'bottom' && q3.top === '9' && q3.bottom === '4' && q3.flap === '9' && near(q3.squash, Math.cos(Math.PI * 0.25)));

  const end = mv.flapAt(25, opts);
  T.ok('after completion: all tiles display target characters cleanly',
    end.map((t) => t.top).join('') === '1938' && end.map((t) => t.bottom).join('') === '1938' && end.every((t) => t.flap === null));
}

// 2. Cycle mode through charset & 12-flip cap, plus digit right-alignment vs word left-alignment
{
  // '1' -> '4' in '0123456789' takes 3 flips ('1'->'2'->'3'->'4'), total 3 * 6 = 18 f
  const cycOpts = { at: 0, from: '1', to: '4', dur: 6, stagger: 0, flips: 'cycle', charset: '0123456789' };
  const s1 = mv.flapAt(2, cycOpts)[0];   // step 0 ('1' -> '2')
  const s2 = mv.flapAt(8, cycOpts)[0];   // step 1 ('2' -> '3')
  const s3 = mv.flapAt(14, cycOpts)[0];  // step 2 ('3' -> '4')
  const sEnd = mv.flapAt(18, cycOpts)[0];
  T.ok('cycle mode steps sequentially through charset one flip per dur',
    s1.top === '2' && s2.top === '3' && s3.top === '4' && sEnd.phase === 'after' && sEnd.bottom === '4');

  // Cap at 12 flips even when target is 24 steps away in alphabet
  const longCyc = { at: 0, from: 'A', to: 'Z', dur: 4, stagger: 0, flips: 'cycle', charset: 'ABCDEFGHIJKLMNOPQRSTUVWXYZ' };
  T.ok('cycle mode caps at <= 12 flips and lands on target',
    mv.flapAt(48, longCyc)[0].phase === 'after' && mv.flapAt(48, longCyc)[0].top === 'Z');

  // Unequal string lengths: digits align right ('99' -> '100' => ' 99' -> '100'), non-digits align left
  const dig = mv.flapAt(0, { at: 10, from: '99', to: '100' });
  const txt = mv.flapAt(0, { at: 10, from: 'GO', to: 'GONE' });
  T.ok('digits of unequal length align right by default; words align left',
    dig.map((t) => t.top).join('') === ' 99' && txt.map((t) => t.top).join('') === 'GO  ' && txt[0].phase === 'idle' && txt[1].phase === 'idle');
}

// 3. Canvas drawing: top/bottom halves, dark seam across middle, save/restore balance
{
  const cv = mockCanvas(240, 140), ctx = cv.getContext('2d');
  ctx.fillStyle = '#223044';
  ctx.fillRect(0, 0, 240, 140);
  ctx.save();
  ctx.fillStyle = '#abcdef';
  mv.flap(ctx, 13, { at: 10, from: '08', to: '19', dur: 6, stagger: 2, x: 20, y: 20, w: 80, h: 100, gap: 10, bg: '#181a22', color: '#ffffff', seam: 4 });
  T.ok('flap preserves caller ctx state (save/restore balanced)', ctx.fillStyle === '#abcdef');
  ctx.restore();

  const img = ctx.getImageData(0, 0, 240, 140).data;
  const px = (x, y) => { const i = (y * 240 + x) * 4; return [img[i], img[i + 1], img[i + 2]]; };
  const seamMid = px(60, 70);     // y = 20 + 50 = 70 is exact middle seam (#050508 -> [5,5,8])
  const tileUpper = px(26, 30);   // inside tile background away from glyph strokes
  T.ok('draws dark horizontal seam across the middle of each tile',
    seamMid[0] <= 8 && seamMid[1] <= 8 && seamMid[2] <= 12 && tileUpper[0] > seamMid[0]);
}

// 4. Purity & validation errors
{
  const F = grid(0, 30, 0.5);
  const o = { at: 4, from: '0042', to: '0108', dur: 6, stagger: 2, flips: 'cycle', charset: ' 0123456789' };
  const fwd = F.map((f) => JSON.stringify(mv.flapAt(f, o)));
  const rev = new Map([...F].reverse().map((f) => [f, JSON.stringify(mv.flapAt(f, o))]));
  T.ok('pure: forward and reverse frame orders produce identical tile states', F.every((f, i) => rev.get(f) === fwd[i]));

  T.throws('missing at throws', () => mv.flapAt(5, { from: '1', to: '2' }));
  T.throws('non-string from/to throws', () => mv.flapAt(5, { at: 0, from: 12, to: '20' }));
  T.throws('bad flips mode throws', () => mv.flapAt(5, { at: 0, from: '1', to: '2', flips: 'random' }));
  T.throws('non-positive dur throws', () => mv.flapAt(5, { at: 0, from: '1', to: '2', dur: 0 }));
  T.throws('bad ctx on flap throws', () => mv.flap(null, 5, { at: 0, from: '1', to: '2' }));
}

T.done();
