/* lib/motion/cues.js — named film moments and beat frames (motion library, release R3)
 *
 * Library ids: time.cue
 *   Index: references/motion-library.md; the rule is style-grammar §2, “Name the moments once”.
 *
 * API (defaults shown):
 *   T3.cue(name, beats = 0, frames = 0) → integer film frame; beats may be fractional.
 *   T3.cueSpan(a, b, { fromBeats = 0, toBeats = 0 } = {}) → { at, dur }.
 *   T3.beat(j) → integer frame containing beat j (j may be fractional).
 *   T3.cues() → frozen copy of T3_CONFIG.cues.
 *   T3_CONFIG.cues maps names to finite integer film frames; fps defaults to 24, bpm is beats per minute, and
 *   beatOffset is the timeline seconds of beat 0. One film frame is 1 / fps timeline seconds.
 * Units: f frames (fractional beat offsets are rounded down to the containing frame).
 * Load order: engine.js; this module needs no other motion module.
 * Source / approval: house tooling for style-grammar §2, 2026-11-28; written from the rule, no lifted source.
 * Tests: assets/examples/motion/test_cues.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/cues.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3;
  if (!T3) throw err('engine.js is not loaded; load it before lib/motion/cues.js');
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('cues')) throw err('module "cues" is already registered; load lib/motion/cues.js only once');
  for (const name of ['cue', 'cueSpan', 'beat', 'cues']) if (name in T3) throw err(`T3.${name} already exists; remove the conflicting definition before loading cues.js`);

  const config = () => {
    const c = window.T3_CONFIG;
    if (!c || !c.cues || typeof c.cues !== 'object') throw err('T3_CONFIG.cues is missing; add a name-to-film-frame table before the segment scripts');
    return c;
  };
  const fpsOf = (c) => {
    const fps = c.fps == null ? 24 : c.fps;
    if (!(Number.isFinite(fps) && fps > 0)) throw err('T3_CONFIG.fps must be a finite positive number; set the film frame rate');
    return fps;
  };
  const bpmOf = (c) => {
    if (!(Number.isFinite(c.bpm) && c.bpm > 0)) throw err('bpm is required and must be finite and positive when beats are used; set T3_CONFIG.bpm');
    return c.bpm;
  };
  const frameOf = (cues, name) => {
    if (!Object.prototype.hasOwnProperty.call(cues, name)) {
      const known = Object.keys(cues).sort();
      throw err(`unknown cue "${name}"; use one of: ${known.join(', ') || '(none)'}`);
    }
    const frame = cues[name];
    if (!Number.isFinite(frame) || !Number.isInteger(frame)) throw err(`cue "${name}" must be a finite integer film frame; set its frame number in T3_CONFIG.cues`);
    return frame;
  };
  function cue(name, beats = 0, frames = 0) {
    const c = config(), base = frameOf(c.cues, name);
    if (!Number.isFinite(beats)) throw err('beats must be finite; pass a number of beats from the named cue');
    if (!Number.isInteger(frames)) throw err('frames must be an integer; pass a whole-frame offset');
    if (beats === 0) return base + frames;
    const fpb = fpsOf(c) * 60 / bpmOf(c);
    return Math.floor(base + beats * fpb + 1e-6) + frames;
  }
  function cueSpan(a, b, options) {
    const { fromBeats = 0, toBeats = 0 } = options || {};
    const at = cue(a, fromBeats), end = cue(b, toBeats), dur = end - at;
    if (dur <= 0) throw err(`cueSpan("${a}", "${b}") has dur ${dur}; put the end cue after the start cue`);
    return { at, dur };
  }
  function beat(j) {
    const c = config();
    if (!Number.isFinite(j)) throw err('beat index j must be finite; pass the beat number');
    if (!Number.isFinite(c.beatOffset)) throw err('beatOffset is required and must be finite for T3.beat; set timeline seconds for beat 0');
    return Math.floor((c.beatOffset + j * 60 / bpmOf(c)) * fpsOf(c) + 1e-6);
  }
  function cues() {
    const c = config(), copy = {};
    for (const name of Object.keys(c.cues)) copy[name] = frameOf(c.cues, name);
    return Object.freeze(copy);
  }

  T3.cue = cue;
  T3.cueSpan = cueSpan;
  T3.beat = beat;
  T3.cues = cues;
  (window.__T3_MOTION || (window.__T3_MOTION = { lib: 1, gsap: !!window.gsap, modules: [] })).modules.push('cues');
})();
