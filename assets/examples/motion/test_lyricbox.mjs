// test_lyricbox.mjs — pure state, 1-f line switching, blur/lightbar modes, key flip, hide spans, CJK/JP/emoji splitting, and T3MotionError checks.
// Full browser pixel checks live in assets/examples/tools/test_motion_r5_pixels.mjs.
// Run: node test_lyricbox.mjs   (exit 1 on any failure)
import { page, tally } from './_harness.mjs';

const T = tally('lyricbox.js (type.lyric-box)');
const W = page();
const { lyricBoxAt, lyricBox } = W.T3.type;

const fakeMeasure = (ch, _font, size) => ([...ch][0].codePointAt(0) > 255 ? size : size * 0.6);

const baseOpts = {
  box: { x: 460, y: 880, w: 1000, h: 96 },
  size: 36,
  tracking: 4,
  fonts: { a: '600 "Microsoft YaHei", sans-serif', b: '700 Georgia, serif' },
  lines: [
    { text: '落子无悔', at: 20, reveal: 'blur' },
    { text: '星影の彼方✨', at: 60, font: 'b', reveal: 'lightbar' },
    { text: '破局之时', at: 100, end: 130, reveal: 'blur' },
  ],
  key: [
    { at: 0, ground: 'dark' },
    { at: 50, ground: 'light' },
    { at: 90, ground: 'dark' },
  ],
  hide: [[40, 44], [115, 120]],
  measure: fakeMeasure,
};

// 1. 1-frame line switching & end cutoff
{
  const pre = lyricBoxAt(19, baseOpts);
  const l0End = lyricBoxAt(59, baseOpts);
  const l1Start = lyricBoxAt(60, baseOpts);
  const l2Last = lyricBoxAt(129, baseOpts);
  const l2After = lyricBoxAt(130, baseOpts);

  T.ok('before first line: visible=true, lineIndex=-1, empty chars', pre.visible && pre.lineIndex === -1 && pre.chars.length === 0);
  T.ok('previous line cuts in 1 frame right on next line at=60', l0End.lineIndex === 0 && l0End.text === '落子无悔' && l1Start.lineIndex === 1 && l1Start.text === '星影の彼方✨');
  T.ok('last line clears on its explicit end frame', l2Last.lineIndex === 2 && l2After.lineIndex === -1);
}

// 2. Blur mode: left-to-right stagger sharpening (charDur=10, charStagger=2, blur0=8)
{
  const s20 = lyricBoxAt(20, baseOpts);
  const s25 = lyricBoxAt(25, baseOpts);
  const s38 = lyricBoxAt(38, baseOpts);
  T.ok('at line start f=20 all blur chars start at o=0, blur=8', s20.chars.every((c) => c.o === 0 && c.blur === 8));
  T.ok('mid-reveal f=25 left glyphs are sharper and more opaque than right glyphs',
    s25.chars[0].o > s25.chars[1].o && s25.chars[1].o > s25.chars[2].o && s25.chars[0].blur < s25.chars[2].blur,
    s25.chars.map((c) => `${c.ch}:o=${c.o.toFixed(2)},b=${c.blur.toFixed(1)}`).join(' '));
  T.ok('settled f=38 all glyphs reach o=1, blur=0 with finite x positions',
    s38.chars.every((c) => c.o === 1 && c.blur === 0 && Number.isFinite(c.x)));

  const noMeas = lyricBoxAt(25, Object.assign({}, baseOpts, { measure: null }));
  T.ok('without opts.measure, lyricBoxAt sets char.x = null', noMeas.chars.every((c) => c.x === null));
}

// 3. Lightbar mode + CJK / Japanese / surrogate-pair emoji codepoint splitting
{
  // '星影の彼方✨' = 6 code points; testing surrogate pair '𠀋' (U+2000B) too
  const emojiOpts = Object.assign({}, baseOpts, {
    lines: [{ text: '𠀋星のかなた✨', at: 60, reveal: 'lightbar' }],
  });
  const b0 = lyricBoxAt(60, emojiOpts);
  const b5 = lyricBoxAt(65, emojiOpts);
  const b10 = lyricBoxAt(70, emojiOpts);
  const b13 = lyricBoxAt(73, emojiOpts);
  const b17 = lyricBoxAt(77, emojiOpts);

  T.ok('splits CJK extension-B surrogate pair, Japanese kana, and emoji by code point (7 glyphs)',
    b0.chars.map((c) => c.ch).join('|') === '𠀋|星|の|か|な|た|✨', `got ${b0.chars.length}`);
  T.ok('lightbar half expands from 0 to box.w / 2 (500 px) over barDur=10 f, then fades over 6 f',
    b0.bar.on && b0.bar.half === 0 && b5.bar.half > 250 && b5.bar.half < 500 && b10.bar.half === 500 && b13.bar.on && b13.bar.o < 1 && !b17.bar.on && b17.bar.o === 0,
    `half: ${b0.bar.half} -> ${b5.bar.half} -> ${b10.bar.half}, fade o=${b13.bar.o}`);
}

// 4. Key flips (array form & function form) + hide windows
{
  T.ok('array key flips dark -> light in 1 frame at f=50 and back to dark at f=90',
    lyricBoxAt(49, baseOpts).ground === 'dark' && lyricBoxAt(50, baseOpts).ground === 'light' && lyricBoxAt(89, baseOpts).ground === 'light' && lyricBoxAt(90, baseOpts).ground === 'dark');

  const fnOpts = Object.assign({}, baseOpts, { key: (f) => (f >= 75 ? 'light' : 'dark') });
  T.ok('function key(f) flips in 1 frame at f=75',
    lyricBoxAt(74, fnOpts).ground === 'dark' && lyricBoxAt(75, fnOpts).ground === 'light');

  T.ok('hide intervals [40, 44] and [115, 120] cut visible=false in 1 frame',
    lyricBoxAt(39, baseOpts).visible && !lyricBoxAt(40, baseOpts).visible && !lyricBoxAt(44, baseOpts).visible && lyricBoxAt(45, baseOpts).visible && !lyricBoxAt(118, baseOpts).visible);
}

// 5. T3MotionError validation
T.throws('unsorted lines throws T3MotionError', () => lyricBoxAt(10, Object.assign({}, baseOpts, { lines: [{ text: 'a', at: 30 }, { text: 'b', at: 20 }] })));
T.throws('missing font key throws T3MotionError', () => lyricBoxAt(10, Object.assign({}, baseOpts, { lines: [{ text: 'a', at: 0, font: 'c' }] })));
T.throws('invalid key ground throws T3MotionError', () => lyricBoxAt(10, Object.assign({}, baseOpts, { key: () => 'blue' })));
T.throws('invalid hide range throws T3MotionError', () => lyricBoxAt(10, Object.assign({}, baseOpts, { hide: [[50, 40]] })));
T.throws('lyricBox invalid ctx throws T3MotionError', () => lyricBox(null, 10, baseOpts));

T.done();
