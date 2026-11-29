// R3 type.glyphs: shared units, layout, fades and anchors.
import { page, tally } from './_harness.mjs';

const T = tally('type.glyphs');
const W = page(), glyphs = W.T3.mv.glyphs;
const near = (a, b, e = 1e-8) => Math.abs(a - b) <= e;
const mono = (s) => [...s].length * 10;
const call = (extra = {}) => Object.assign({ at: 0, dur: 10, from: 'GPT-5', to: 'GPT-5.5', measure: mono, ease: 'none' }, extra);

{
  const p = glyphs(-1, call()), middle = glyphs(5, call()), fadeAt = glyphs(8, call()), end = glyphs(10, call());
  T.ok('chars: GPT-5 prefix is kept and .5 is added', p.items.filter((x) => x.side === 'both').map((x) => x.text).join('') === 'GPT-5' && p.items.filter((x) => x.side === 'to').map((x) => x.text).join('') === '.5' && middle.items.filter((x) => x.side === 'both').length === 5);
  T.ok('chars: added units fade in over the last 0.4 of k', p.items.filter((x) => x.side === 'to').every((x) => x.o === 0) && middle.items.filter((x) => x.side === 'to').every((x) => x.o === 0) && fadeAt.items.filter((x) => x.side === 'to').every((x) => near(x.o, 0.5)) && end.items.filter((x) => x.side === 'to').every((x) => x.o === 1));
  T.ok('chars: before and after frames show their respective layouts', p.width === mono('GPT-5') && end.width === mono('GPT-5.5') && end.items.every((x) => x.side !== 'from'));

  const gem = { at: 0, dur: 10, from: 'Gemini 3 Pro', to: 'Gemini 3.5 Pro', measure: mono, ease: 'none' };
  const g0 = glyphs(0, gem), g5 = glyphs(5, gem), pro0 = g0.items.find((x) => x.text === 'P'), pro5 = g5.items.find((x) => x.text === 'P');
  T.ok('chars: Gemini 3.5 keeps “ Pro” and slides it right', g0.items.filter((x) => x.side === 'both').some((x) => x.text === 'P') && pro5.x > pro0.x && near(pro5.x - pro0.x, 10));
  T.ok('words: Claude Opus 4 to 5 keeps words and changes the final token', (() => {
    const r = glyphs(5, { at: 0, dur: 10, from: 'Claude Opus 4', to: 'Claude Opus 5', measure: mono, split: 'words', ease: 'none' });
    return r.items.filter((x) => x.side === 'both').map((x) => x.text).join('') === 'Claude Opus ' && r.items.some((x) => x.side === 'from' && x.text === '4') && r.items.some((x) => x.side === 'to' && x.text === '5');
  })());
  const cjk = glyphs(5, { at: 0, dur: 10, from: '通义千问 2', to: '通义千问 3', measure: mono, ease: 'none' });
  T.ok('chars: CJK code points stay shared', cjk.items.filter((x) => x.side === 'both').map((x) => x.text).join('') === '通义千问 ');
  const fade = glyphs(3, { at: 0, dur: 10, from: 'A', to: 'B', measure: mono, ease: 'none', fadeOut: 0.5, fadeIn: 0.5 });
  T.ok('fade windows: outgoing is linear and incoming waits for the last half', near(fade.items.find((x) => x.side === 'from').o, 0.4) && fade.items.find((x) => x.side === 'to').o === 0);
  const fadeLate = glyphs(8, { at: 0, dur: 10, from: 'A', to: 'B', measure: mono, ease: 'none', fadeOut: 0.5, fadeIn: 0.5 });
  T.ok('fade windows: incoming reaches half opacity halfway through its window', near(fadeLate.items.find((x) => x.side === 'to').o, 0.6));
}
{
  const centred = call({ align: 'center' }), cp = glyphs(0, centred), half = glyphs(5, centred);
  T.ok('alignment: centre subtracts half of the current lerped line width', near(cp.items[0].x, -mono('GPT-5') / 2) && near(half.items[0].x, -half.width / 2));
  const right = glyphs(0, call({ align: 'right' }));
  T.ok('alignment: right subtracts full line width', near(right.items[0].x, -mono('GPT-5')));
  const proportional = (s) => [...s].reduce((w, c) => w + (c === 'i' ? 3 : c === 'W' ? 13 : 8), 0);
  const prop = glyphs(0, call({ from: 'Wi', to: 'Wii', measure: proportional, align: 'center' }));
  T.ok('layout: uses the caller’s proportional measurement function', prop.width === proportional('Wi') && near(prop.items[0].x, -proportional('Wi') / 2));
  const regex = glyphs(5, call({ from: 'A12B', to: 'A12.5B', split: /\d+/g }));
  T.ok('split RegExp: matched units and intervening gaps are retained', regex.items.map((x) => x.text).join('') === 'A12B.5');
  const keys = glyphs(5, call()).items.map((x) => x.i);
  T.ok('items: stable key indices are unique for kept, dropped and added units', new Set(keys).size === keys.length);
  let measures = 0; const countMeasure = (s) => { measures++; return mono(s); };
  const cached = call({ measure: countMeasure }); glyphs(5, cached); const first = measures; glyphs(6, cached);
  T.ok('layout: memoized by the measure function and input pair', measures === first);
}

const expect = (name, options, pattern) => {
  let e = null; try { glyphs(0, options); } catch (x) { e = x; }
  T.ok(name, !!e && e.name === 'T3MotionError' && /glyphs\.js/.test(e.message) && pattern.test(e.message), e ? `${e.name}: ${e.message}` : 'no error');
};
expect('errors: measure is required', { at: 0, from: 'a', to: 'b' }, /measure/);
expect('errors: from/to must be strings', { at: 0, from: 'a', to: 2, measure: mono }, /strings/);
expect('errors: custom RegExp needs global flag', call({ split: /\d+/ }), /global RegExp/);
expect('errors: align must be supported', call({ align: 'middle' }), /left.*center.*right/);
expect('errors: measure must return finite px width', call({ measure: () => NaN }), /finite width/);
expect('errors: at is required', { from: 'a', to: 'b', measure: mono }, /at is required/);

T.done();
