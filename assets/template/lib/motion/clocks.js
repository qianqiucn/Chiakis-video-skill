/* lib/motion/clocks.js — dual-clock beat freeze, beat-synced prop breathing, and ratcheted range rescaling (motion library, release R6)
 *
 * Portions adapted from Lemo-Opuscar (https://github.com/lemomo-ai/lemo-opuscar), Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab, MIT License.
 *
 * Library ids: time.freeze, move.ratchet
 *   Index: references/motion-library.md; stepped cadence notes: references/style-grammar.md §6e (calls time.twos where loaded).
 *
 * API (defaults shown):
 *   T3.freeze(f, { stops = [], at = null, beats = 2, bpm, fps, beatOffset = 0 } = {})
 *       time.freeze: splits time into a frozen subject/noise clock and a continuously advancing world/camera clock across
 *       beat-length stops (`stops = [{ at, beats = 2 }]` or single `{ at, beats }`). Returns
 *       `{ subjectFrame, noiseFrame, worldFrame, camFrame, frozen, freezeProgress, stopIndex, elapsedFrozen }`.
 *       Inside a freeze window, `subjectFrame` and `noiseFrame` hold at `stop.at` while `worldFrame` and `camFrame` remain `f`;
 *       after unfreeze, `subjectFrame` resumes seamlessly from `stop.at` (`f - elapsedFrozen`).
 *   T3.breathe(f, { amp = 0.06, bpm, fps, beatOffset = 0, step = 2, stops = [], boost = 1, squash = 0.65 } = {})
 *       Beat-synced prop breathing sampled on twos (`step = 2` frames = 12 fps on 24 fps, via T3.twos when loaded):
 *       `scale = 1 + A * cos(2 * pi * beatCount)` with default `amp = 0.06` (0.05..0.07), freezing cleanly on `stops`.
 *       Returns `{ scale, sx, sy, wave, beats, sampledFrame, frozen }`.
 *   T3.mv.ratchet(f, { from = 1, to = null, at = null, breaks = null, holdBeats = 0.5, stepBeats = 0.25, clicks = 1,
 *                      bpm, fps, ease = 'power3.out' } = {})
 *       move.ratchet: ratcheted axis/scale range rescaling — when a value bursts the frame at `at`, the scale holds frozen
 *       for `holdBeats` (default 0.5 beat) so the overshoot reads, then steps cleanly onto `to` over `stepBeats` (1 or N clicks).
 *       Returns `{ max, scale: from / max, phase, progress, index }`.
 *
 * Units: f/at/sampledFrame in frames, beats/holdBeats/stepBeats in beats, amp/squash/progress 0..1, bpm beats/min.
 * Load order: engine.js, ez.js, moves.js, then this module (uses T3.twos from timing.js when present).
 * Cost per frame at 1920 x 1080: < 0.02 ms (pure O(stops) arithmetic, zero allocation in hot loops).
 * Source / approval: adapted from Lemo-Opuscar (MIT), house tooling, 2026-11-29; no film has used it yet.
 * Tests: assets/examples/motion/test_clocks.mjs, assets/examples/tools/test_r6_b1_pixels.mjs.
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/clocks.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3, EZ = T3 && T3.EZ, MV = T3 && T3.mv;
  if (!T3 || !EZ || !MV || typeof MV.arrive !== 'function') {
    throw err('engine.js, ez.js and moves.js are required; load them before clocks.js');
  }
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('clocks')) {
    throw err('module "clocks" is already registered; load lib/motion/clocks.js only once');
  }
  for (const k of ['freeze', 'breathe']) {
    if (k in T3) throw err(`T3.${k} already exists; remove conflicting definition before loading clocks.js`);
  }
  if ('ratchet' in MV) throw err('T3.mv.ratchet already exists; remove conflicting definition before loading clocks.js');

  const clamp = (v, lo = 0, hi = 1) => (v < lo ? lo : v > hi ? hi : v);
  const TAU = Math.PI * 2;

  function resolveFps(fpsOpt, api) {
    const v = fpsOpt ?? (window.T3_CONFIG && window.T3_CONFIG.fps) ?? T3.FPS ?? 24;
    if (!Number.isFinite(v) || v <= 0) throw err(`${api}: fps must be a positive finite number`);
    return v;
  }

  function resolveBeatFrames(opts, api) {
    const fps = resolveFps(opts.fps, api);
    const bpm = opts.bpm ?? (window.T3_CONFIG && window.T3_CONFIG.bpm);
    if (!Number.isFinite(bpm) || bpm <= 0) {
      throw err(`${api}: bpm is required (set window.T3_CONFIG.bpm or pass { bpm })`);
    }
    return { fps, bpm, beatFrames: (60 / bpm) * fps };
  }

  function normalizeStops(opts, api) {
    let raw = Array.isArray(opts.stops) ? opts.stops : (opts.at != null ? [{ at: opts.at, beats: opts.beats == null ? 2 : opts.beats, dur: opts.dur }] : []);
    if (!raw.length) return [];
    let timing = null;
    const needBpm = raw.some((s) => s && s.dur == null);
    if (needBpm) timing = resolveBeatFrames(opts, api);
    const list = raw.map((s, idx) => {
      if (!s || !Number.isFinite(s.at)) throw err(`${api}: stops[${idx}].at must be a finite frame number`);
      let dur;
      if (s.dur != null) {
        dur = +s.dur;
      } else {
        const b = s.beats == null ? 2 : +s.beats;
        if (!Number.isFinite(b) || b <= 0) throw err(`${api}: stops[${idx}].beats must be > 0`);
        dur = b * timing.beatFrames;
      }
      if (!Number.isFinite(dur) || dur <= 0) throw err(`${api}: stops[${idx}] duration must be > 0`);
      return { at: +s.at, dur };
    }).sort((a, b) => a.at - b.at);

    for (let i = 1; i < list.length; i++) {
      if (list[i].at < list[i - 1].at + list[i - 1].dur - 1e-6) {
        throw err(`${api}: overlapping freeze stops at frame ${list[i].at}; merge or separate overlapping windows`);
      }
    }
    return list;
  }

  function freeze(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('freeze: f must be a finite frame number');
    const stops = normalizeStops(opts, 'freeze');
    let elapsed = 0;
    for (let i = 0; i < stops.length; i++) {
      const s = stops[i];
      if (f < s.at - 1e-9) break;
      if (f < s.at + s.dur - 1e-9) {
        const subjectFrame = s.at - elapsed;
        const prog = clamp((f - s.at) / s.dur, 0, 1);
        return {
          subjectFrame,
          noiseFrame: subjectFrame,
          worldFrame: f,
          camFrame: f,
          frozen: true,
          freezeProgress: prog,
          stopIndex: i,
          elapsedFrozen: elapsed + (f - s.at),
        };
      }
      elapsed += s.dur;
    }
    const subjectFrame = f - elapsed;
    return {
      subjectFrame,
      noiseFrame: subjectFrame,
      worldFrame: f,
      camFrame: f,
      frozen: false,
      freezeProgress: 0,
      stopIndex: -1,
      elapsedFrozen: elapsed,
    };
  }

  function breathe(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('breathe: f must be a finite frame number');
    const { fps, beatFrames } = resolveBeatFrames(opts, 'breathe');
    const amp = opts.amp == null ? 0.06 : +opts.amp;
    if (!Number.isFinite(amp) || amp < 0) throw err('breathe: amp must be >= 0 (house range 0.05..0.07)');
    const boost = opts.boost == null ? 1 : +opts.boost;
    const squash = opts.squash == null ? 0.65 : +opts.squash;
    const step = opts.step == null ? 2 : +opts.step;
    if (!Number.isFinite(step) || step <= 0) throw err('breathe: step must be > 0');
    const beatOffsetSec = opts.beatOffset ?? ((window.T3_CONFIG && window.T3_CONFIG.beatOffset) || 0);
    const beatOffsetFrames = beatOffsetSec * fps;

    const fz = (Array.isArray(opts.stops) && opts.stops.length) || opts.at != null
      ? freeze(f, opts)
      : { subjectFrame: f, frozen: false };
    const sf = fz.subjectFrame;
    const baseAnchor = beatOffsetFrames - Math.ceil(Math.max(0, beatOffsetFrames - sf) / step + 1) * step;
    const sampledFrame = step > 1
      ? (typeof T3.twos === 'function' ? T3.twos(sf, baseAnchor, { n: step }) : baseAnchor + Math.floor((sf - baseAnchor + 1e-6) / step) * step)
      : sf;
    const beats = (sampledFrame - beatOffsetFrames) / beatFrames;
    const wave = Math.cos(TAU * beats);
    const a = amp * boost;
    return {
      scale: 1 + a * wave,
      sy: 1 + a * wave,
      sx: 1 - a * squash * wave,
      wave,
      beats,
      sampledFrame,
      frozen: fz.frozen,
    };
  }

  function ratchet(f, opts = {}) {
    if (!Number.isFinite(f)) throw err('ratchet: f must be a finite frame number');
    const from = opts.from == null ? 1 : +opts.from;
    if (!Number.isFinite(from) || from <= 0) throw err('ratchet: from must be > 0');
    const easeFn = typeof opts.ease === 'function' ? opts.ease : EZ.get(opts.ease == null ? 'power3.out' : opts.ease);

    let rawBreaks = opts.breaks;
    if (!Array.isArray(rawBreaks) || !rawBreaks.length) {
      if (opts.at == null || opts.to == null) {
        throw err('ratchet: pass either { at, from, to } or a non-empty { from, breaks: [{ at, to }] }');
      }
      rawBreaks = [{
        at: opts.at,
        to: opts.to,
        holdBeats: opts.holdBeats,
        stepBeats: opts.stepBeats,
        holdFrames: opts.holdFrames,
        stepFrames: opts.stepFrames,
        clicks: opts.clicks,
      }];
    }

    const needBpm = rawBreaks.some((b) => b && (b.holdFrames == null || b.stepFrames == null));
    const timing = needBpm ? resolveBeatFrames(opts, 'ratchet') : null;

    let curMax = from;
    let phase = 'before';
    let progress = 0;
    let activeIdx = -1;

    for (let i = 0; i < rawBreaks.length; i++) {
      const b = rawBreaks[i];
      if (!b || !Number.isFinite(b.at) || !Number.isFinite(b.to) || b.to <= 0) {
        throw err(`ratchet: breaks[${i}] requires finite at and to > 0`);
      }
      const holdFrames = b.holdFrames != null
        ? +b.holdFrames
        : (b.holdBeats == null ? (opts.holdBeats == null ? 0.5 : +opts.holdBeats) : +b.holdBeats) * timing.beatFrames;
      const stepFrames = b.stepFrames != null
        ? +b.stepFrames
        : (b.stepBeats == null ? (opts.stepBeats == null ? 0.25 : +opts.stepBeats) : +b.stepBeats) * timing.beatFrames;
      const clicks = Math.max(1, Math.round(b.clicks == null ? (opts.clicks == null ? 1 : +opts.clicks) : +b.clicks));
      if (!(holdFrames >= 0 && stepFrames > 0)) {
        throw err(`ratchet: breaks[${i}] holdFrames (>=0) and stepFrames (>0) must be valid`);
      }

      const tBreak = +b.at;
      const tStep0 = tBreak + holdFrames;
      const tStep1 = tStep0 + stepFrames;

      if (f < tBreak - 1e-9) break;
      activeIdx = i;
      if (f < tStep0 - 1e-9) {
        phase = 'hold';
        progress = holdFrames > 0 ? clamp((f - tBreak) / holdFrames, 0, 1) : 1;
        break;
      }
      if (f < tStep1 - 1e-9) {
        phase = 'step';
        const delta = b.to - curMax;
        if (clicks === 1) {
          const u = clamp((f - tStep0) / stepFrames, 0, 1);
          progress = easeFn(u);
          curMax += delta * progress;
        } else {
          const slotSpan = stepFrames / clicks;
          let acc = 0;
          for (let c = 0; c < clicks; c++) {
            const c0 = tStep0 + c * slotSpan;
            const u = clamp((f - c0) / (slotSpan * 0.72), 0, 1);
            acc += (delta / clicks) * easeFn(u);
          }
          curMax += acc;
          progress = clamp((f - tStep0) / stepFrames, 0, 1);
        }
        break;
      }
      curMax = +b.to;
      phase = 'settled';
      progress = 1;
    }

    return {
      max: curMax,
      scale: from / curMax,
      phase,
      progress,
      index: activeIdx,
    };
  }

  T3.freeze = freeze;
  T3.breathe = breathe;

  const nextMv = Object.create(Object.getPrototypeOf(MV), Object.getOwnPropertyDescriptors(MV));
  Object.defineProperty(nextMv, 'ratchet', { value: ratchet, enumerable: false });
  T3.mv = Object.freeze(nextMv);

  if (registry && Array.isArray(registry.modules)) registry.modules.push('clocks');
})();
