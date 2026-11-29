// test_clocks.mjs — unit tests for lib/motion/clocks.js (time.freeze, breathe, move.ratchet)
import { loadTemplate, tally } from './_harness.mjs';

const T = tally('clocks.js (time.freeze, breathe, move.ratchet)');
const W = loadTemplate();
W.T3_CONFIG = { fps: 24, bpm: 120, beatOffset: 0 };
const { freeze, breathe } = W.T3;
const { ratchet } = W.T3.mv;

// 1. time.freeze: subject/noise clock freezes for beat count while world/cam clock continues
{
  const stops = [{ at: 24, beats: 2 }, { at: 72, beats: 1 }]; // 24..48 (24f) and 72..84 (12f)
  const pre = freeze(20, { stops });
  const mid1 = freeze(36, { stops });
  const post1 = freeze(60, { stops });
  const mid2 = freeze(78, { stops });
  const post2 = freeze(96, { stops });

  T.ok('before freeze: subjectFrame == worldFrame, frozen=false',
    !pre.frozen && pre.subjectFrame === 20 && pre.worldFrame === 20);
  T.ok('inside 2-beat freeze: subjectFrame & noiseFrame hold at 24 while worldFrame & camFrame advance to 36',
    mid1.frozen && mid1.subjectFrame === 24 && mid1.noiseFrame === 24 && mid1.worldFrame === 36 && mid1.camFrame === 36 && Math.abs(mid1.freezeProgress - 0.5) < 1e-9);
  T.ok('after 1st unfreeze: subjectFrame resumes seamlessly from 24 (60 - 24 = 36)',
    !post1.frozen && post1.subjectFrame === 36 && post1.worldFrame === 60);
  T.ok('inside 2nd freeze (72..84): subjectFrame holds at 72 - 24 = 48',
    mid2.frozen && mid2.subjectFrame === 48 && mid2.stopIndex === 1);
  T.ok('after 2nd unfreeze: cumulative frozen offset is 36f (96 - 36 = 60)',
    !post2.frozen && post2.subjectFrame === 60);
  T.throws('overlapping freeze stops throw T3MotionError', () => {
    freeze(30, { stops: [{ at: 20, beats: 2 }, { at: 30, beats: 1 }] });
  });
}

// 2. breathe: 1 + A * cos(2*pi*beats) sampled on twos, freezing on stops
{
  const bBeat = breathe(0, { amp: 0.06, step: 2 });
  const bOff = breathe(6, { amp: 0.06, step: 2 }); // half beat at 120 BPM / 24 fps (1 beat = 12f)
  const bOdd = breathe(1, { amp: 0.06, step: 2 }); // twos holds frame 0 on frame 1!
  T.ok('breathe peaks at 1 + A on the beat and 1 - A on the offbeat',
    Math.abs(bBeat.scale - 1.06) < 1e-9 && Math.abs(bOff.scale - 0.94) < 1e-9);
  T.ok('breathe samples on twos (frame 1 matches frame 0)',
    bOdd.sampledFrame === 0 && bOdd.scale === bBeat.scale);
  const fzA = breathe(26, { amp: 0.06, step: 2, stops: [{ at: 24, beats: 2 }] });
  const fzB = breathe(42, { amp: 0.06, step: 2, stops: [{ at: 24, beats: 2 }] });
  T.ok('breathe freezes flat during band stops', fzA.frozen && fzB.frozen && fzA.scale === fzB.scale);
}

// 3. move.ratchet: freezes half a beat on frame break, then steps cleanly onto new range
{
  // 120 BPM, 24 fps -> 1 beat = 12f -> holdBeats=0.5 is 6f (f 40..46), stepBeats=0.25 is 3f (f 46..49)
  const opts = { from: 0.6, to: 1.2, at: 40, holdBeats: 0.5, stepBeats: 0.25 };
  const rPre = ratchet(39, opts);
  const rHold0 = ratchet(40, opts);
  const rHold5 = ratchet(45.5, opts);
  const rStepMid = ratchet(47.5, opts);
  const rDone = ratchet(50, opts);

  T.ok('ratchet before break: max == from (0.6), phase="before"',
    rPre.phase === 'before' && Math.abs(rPre.max - 0.6) < 1e-9 && rPre.scale === 1);
  T.ok('ratchet holds flat for full half-beat [40, 46) before rescaling',
    rHold0.phase === 'hold' && rHold5.phase === 'hold' && Math.abs(rHold5.max - 0.6) < 1e-9);
  T.ok('ratchet steps smoothly upward during step window and settles cleanly at to (1.2)',
    rStepMid.phase === 'step' && rStepMid.max > 0.6 && rStepMid.max < 1.2 &&
    rDone.phase === 'settled' && Math.abs(rDone.max - 1.2) < 1e-9 && Math.abs(rDone.scale - 0.5) < 1e-9);
}

T.done();
