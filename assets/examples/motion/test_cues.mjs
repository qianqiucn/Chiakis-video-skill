// R3 time.cue: named frames, beat offsets and cue spans.
import { page, tally } from './_harness.mjs';

const T = tally('time.cue');
const near = (a, b, e = 1e-9) => Math.abs(a - b) <= e;
const make = (config) => { const W = page(); W.T3_CONFIG = config; return W; };

{
  const W = make({ fps: 24, bpm: 120, beatOffset: 0.01, cues: { drop: 72, rise: 24, title: 96 } });
  T.ok('cue: named frame, integer frames and half-beat offsets', W.T3.cue('rise') === 24 && W.T3.cue('rise', 0, -2) === 22 && W.T3.cue('rise', 1) === 36 && W.T3.cue('rise', 0.5) === 30);
  T.ok('cue: cueSpan returns an at/dur pair accepted by move options', JSON.stringify(W.T3.cueSpan('rise', 'drop')) === JSON.stringify({ at: 24, dur: 48 }) && W.T3.mv.arrive(24, Object.assign({ from: { x: -10 } }, W.T3.cueSpan('rise', 'drop'))).x === -10);
  T.ok('cueSpan: beat offsets are relative to their named cues', JSON.stringify(W.T3.cueSpan('rise', 'drop', { fromBeats: 1, toBeats: 0.5 })) === JSON.stringify({ at: 36, dur: 42 }));
  T.ok('cues: returns an immutable copy', Object.isFrozen(W.T3.cues()) && W.T3.cues().rise === 24 && W.T3.cues() !== W.T3_CONFIG.cues);
  T.ok('beat: floors to the film frame containing the beat', W.T3.beat(0) === 0 && W.T3.beat(1) === 12 && W.T3.beat(0.5) === 6);
}
{
  const W = make({ cues: { only: 9 }, bpm: 120 });
  T.ok('cue: fps defaults to 24 when absent', W.T3.cue('only', 0.5) === 15);
  W.T3_CONFIG = { cues: { only: 9 }, bpm: 120 };
  T.throws('beat: beatOffset is required', () => W.T3.beat(0));
}

const expectMessage = (name, config, fn, pattern) => {
  const W = make(config); let e = null;
  try { fn(W); } catch (x) { e = x; }
  T.ok(name, !!e && e.name === 'T3MotionError' && /cues\.js/.test(e.message) && pattern.test(e.message), e ? `${e.name}: ${e.message}` : 'no error');
};
expectMessage('cue: missing T3_CONFIG.cues names the fix', {}, (W) => W.T3.cue('x'), /T3_CONFIG\.cues/);
expectMessage('cue: unknown name lists known names sorted', { cues: { z: 3, alpha: 1 } }, (W) => W.T3.cue('nope'), /alpha, z/);
expectMessage('cue: a non-integer cue frame is rejected', { cues: { x: 1.5 } }, (W) => W.T3.cue('x'), /finite integer/);
expectMessage('cue: a non-finite cue frame is rejected', { cues: { x: Infinity } }, (W) => W.T3.cue('x'), /finite integer/);
expectMessage('cue: nonzero beats require bpm', { cues: { x: 1 } }, (W) => W.T3.cue('x', 1), /bpm is required/);
expectMessage('beat: bpm is required', { cues: { x: 1 }, beatOffset: 0 }, (W) => W.T3.beat(0), /bpm is required/);
expectMessage('cueSpan: nonpositive duration is rejected', { cues: { a: 10, b: 5 } }, (W) => W.T3.cueSpan('a', 'b'), /dur .* end cue/);
expectMessage('cue: fractional frame offsets are rejected to keep film frames integer', { cues: { x: 1 } }, (W) => W.T3.cue('x', 0, 0.5), /frames must be an integer/);

T.done();
