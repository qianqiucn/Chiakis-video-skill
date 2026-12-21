// test_look_lib.mjs — pure-logic tests for the picture-treatment libs (no browser): lib/look.js, lib/motion/print.js, lib/motion/glow.js, lib/motion/tube.js.
// Covers what runs without a canvas: T3.look.k, T3.fx.risoAt, T3.fx.glowShoulder, T3.mv.sheenAt, T3.fx.crtAt, and the load guards (a second load throws).
// Usage: node scripts/test_look_lib.mjs
import fs from 'node:fs';
import vm from 'node:vm';
import path from 'node:path';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const LIB = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../assets/template/lib');
let pass = 0;
const t = (name, fn) => { fn(); pass++; console.log('ok  ' + name); };

function sandbox(rs2k) {
  const T3 = {
    FPS: 24,
    rand: (...n) => { let h = 2166136261; for (const v of n) { h = Math.imul(h ^ Math.floor(v * 1000), 16777619); h ^= h >>> 13; } return ((h >>> 0) % 100000) / 100000; },
    EZ: { get: (name) => (name === 'snap' ? (k) => 1 - (1 - k) * (1 - k) : (k) => k) },
    mv: Object.freeze({ arrive() {} }),
  };
  const win = { T3, __T3_MOTION: { modules: [] }, __RS2K: rs2k };
  const ctx = vm.createContext({ window: win, T3, console, document: { createElement: () => ({ getContext: () => null }) }, Math, Object, Array, Number, Float32Array, WeakMap, Map, Error, Date, DOMMatrix: class {} });
  const run = (f) => vm.runInContext(fs.readFileSync(path.join(LIB, f), 'utf8'), ctx, { filename: f });
  return { T3, run, win };
}

const S = sandbox(undefined);
['look.js', 'motion/print.js', 'motion/glow.js', 'motion/tube.js'].forEach((f) => S.run(f));
const { T3 } = S;

t('modules register', () => assert.deepEqual(S.win.__T3_MOTION.modules, ['look', 'print', 'glow', 'tube']));
t('a second load throws', () => { assert.throws(() => S.run('look.js'), /already exists/); assert.throws(() => S.run('motion/print.js'), /already registered/); });
t('fx / mv names present and frozen', () => {
  for (const k of ['benDay', 'risoAt', 'riso', 'glow', 'glowShoulder', 'crtAt', 'crt', 'lensWarp']) assert.equal(typeof T3.fx[k], 'function', k);
  for (const k of ['sheen', 'sheenAt']) assert.equal(typeof T3.mv[k], 'function', k);
  assert.ok(Object.isFrozen(T3.fx) && Object.isFrozen(T3.mv));
  for (const k of ['k', 'gl', 'tint', 'makeTexture', 'bakePrint', 'drawPrint', 'coat']) assert.equal(typeof T3.look[k], 'function', k);
});

t('look.k: 1 without rs2k; the rs2k factor only for a 1920x1080 canvas', () => {
  assert.equal(T3.look.k({ width: 1920, height: 1080 }), 1);
  const R = sandbox(4 / 3); R.run('look.js');
  assert.ok(Math.abs(R.T3.look.k({ width: 1920, height: 1080 }) - 4 / 3) < 1e-9);
  assert.equal(R.T3.look.k({ width: 1280, height: 720 }), 1);
  assert.equal(R.T3.look.k({ width: 2560, height: 1440 }), 1);
});

t('risoAt: deterministic, base registration 1.4..2.4 px, beat jump 8..14 px then settles', () => {
  const a = T3.fx.risoAt(3, { seed: 4 }), b = T3.fx.risoAt(3, { seed: 4 });
  assert.deepEqual(a.offsets, b.offsets);
  for (const o of a.baseOffsets) { const m = Math.hypot(o[0], o[1]); assert.ok(m >= 1.39 && m <= 2.41, 'base ' + m); }
  const at = T3.fx.risoAt(20, { beats: [20], seed: 4 });
  assert.equal(at.activeBeat, 0);
  assert.ok(at.jumpMag >= 8 && at.jumpMag <= 14.001, 'jump ' + at.jumpMag);
  const after = T3.fx.risoAt(20 + at.settleFrames + 1, { beats: [20], seed: 4 });
  assert.equal(after.activeBeat, -1);
  assert.deepEqual(after.offsets, after.baseOffsets);
  assert.equal(T3.fx.risoAt(0, {}).sweep[0], 1920 + 260);                  // no sweepAt: the drum is already past the page
  const s0 = T3.fx.risoAt(10, { sweepAt: 10 }).sweep, s1 = T3.fx.risoAt(18, { sweepAt: 10 }).sweep;
  assert.ok(s0[0] < s1[0] && s0[0] <= -59);
});

t('glowShoulder: identity below the knee, monotone, below 1', () => {
  assert.equal(T3.fx.glowShoulder(0.5, 0.78), 0.5);
  assert.equal(T3.fx.glowShoulder(-1), 0);
  let prev = 0;
  for (let v = 0; v <= 4; v += 0.05) { const y = T3.fx.glowShoulder(v); assert.ok(y >= prev - 1e-12 && y < 1.0000001, 'v ' + v); prev = y; }
  assert.ok(Math.abs(T3.fx.glowShoulder(0.78) - 0.78) < 1e-12);
});

t('sheenAt: off before and after the window, p runs 0..1, band travels along the angle', () => {
  const o = { at: 10, dur: 10, angle: 0, width: 100, ease: 'linear', bounds: [0, 0, 1000, 500] };
  assert.equal(T3.mv.sheenAt(9, o).on, false);
  assert.equal(T3.mv.sheenAt(21, o).on, false);
  const p0 = T3.mv.sheenAt(10, o), p1 = T3.mv.sheenAt(15, o), p2 = T3.mv.sheenAt(20, o);
  assert.equal(p0.p, 0); assert.equal(p2.p, 1); assert.ok(p1.p > 0 && p1.p < 1);
  assert.ok(p0.x0 < p1.x0 && p1.x0 < p2.x0);                              // angle 0: moves left to right
  assert.ok(Math.abs((p1.x1 - p1.x0) - 100) < 1e-9);                      // the band is `width` long along its axis
  assert.throws(() => T3.mv.sheenAt(0, { at: 1, bands: [] }), /bands/);
  assert.throws(() => T3.mv.sheenAt(0, {}), /opts\.at/);
});

t('crtAt: tracking bursts decay, power-on and power-off ramp', () => {
  const o = { trackingBeats: [10], burstFrames: 8 };
  assert.equal(T3.fx.crtAt(9, o).tracking, 0);
  const a = T3.fx.crtAt(10, o).tracking, b = T3.fx.crtAt(14, o).tracking, c = T3.fx.crtAt(18, o).tracking;
  assert.ok(a > b && b > c - 1e-9 && a <= 0.92 + 1e-9 && c === 0);
  assert.equal(T3.fx.crtAt(0, { powerAt: 10, powerDur: 14 }).power, 0);
  assert.equal(T3.fx.crtAt(24, { powerAt: 10, powerDur: 14 }).power, 1);
  assert.equal(T3.fx.crtAt(10, { offAt: 10, offDur: 14 }).off, 0);
  assert.equal(T3.fx.crtAt(30, { offAt: 10, offDur: 14 }).off, 1);
  assert.equal(T3.fx.crtAt(5, {}).power, 1);
});

t('no WebGL: benDay / riso / glow / crt / lensWarp throw instead of silently dropping the effect', () => {
  const ctx = { canvas: { width: 1920, height: 1080 } };
  for (const [name, call] of [['benDay', () => T3.fx.benDay(ctx, {})], ['riso', () => T3.fx.riso(ctx, 0, {})], ['glow', () => T3.fx.glow(ctx, 0, {})], ['crt', () => T3.fx.crt(ctx, 0, {})], ['lensWarp', () => T3.fx.lensWarp(ctx, {}, {})]]) {
    assert.throws(call, /needs WebGL/, name);
  }
});

console.log(`${pass} tests passed`);
