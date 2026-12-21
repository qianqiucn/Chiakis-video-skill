// test_mgcut.mjs — lib/mgcut.js pure functions: match (checked against the real T3.EZ by finite difference at the cut), sweep, seqIndex,
// grow / radii / shape points, columns positions + cover check + plan, band edge, register (T3.part + T3.motionProbe).
// Run: node scripts/test_mgcut.mjs   (exit 1 on any failure)
import { page, tally } from '../assets/examples/motion/_harness.mjs';
const T = tally('T3.mg pure functions');
const W = page(); W.__load('lib/parts.js'); W.__load('lib/mgcut.js');
const mg = W.T3.mg, EZ = W.T3.EZ, near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

// ---- match: the exit leg's distance makes the speed equal on both sides of the cut (real p3in / p4out)
const in_ = { cut: 100, inDist: 600, inN: 8, outN: 12 }, od = mg.match(600, 8, 12);
T.ok('match = inDist·4·outN / (5·inN) for p3in → p4out (GSAP power3 is x^4, power4 is x^5)', near(od, 600 * 4 * 12 / (5 * 8), 0.05), `outDist ${od.toFixed(3)}`);
const e = 1e-4, vin = (mg.sweep(100, in_) - mg.sweep(100 - e, in_)) / e, vout = (mg.sweep(100 + e, in_) - mg.sweep(100, in_)) / e;
T.ok('sweep: speed just before the cut == speed just after (px/frame, finite difference of the real curves)', Math.abs(vin - vout) / vin < 0.01, `in ${vin.toFixed(2)} px/f, out ${vout.toFixed(2)} px/f`);
const per = []; for (let f = 90; f <= 114; f++) per.push(+(mg.sweep(f, in_) - mg.sweep(f - 1, in_)).toFixed(1));
console.log('     per-frame px, f 90..114 (cut 100):', per.join(' '));
T.ok('sweep continuous at the cut and ends at inDist + outDist', near(mg.sweep(100, in_), 600 + 2 * 8, 1e-6) && near(mg.sweep(112, in_), 600 + od + 2 * 20, 0.05) && mg.sweep(80, in_) === 0);
T.ok('sweep: creep keeps the speed above 0 at the very start and the very end (no dead start, no dead stop)', (() => { const a = mg.sweep(93, in_) - mg.sweep(92, in_), b = mg.sweep(112, in_) - mg.sweep(111, in_); return a >= 2 && b >= 2; })());
T.ok('match with other curves (expoIn → snap) still equalises the slopes', (() => { const o = { cut: 50, inDist: 300, inN: 6, outN: 9, inEase: 'expoIn', outEase: 'snap' }; const d = mg.match(300, 6, 9, o); const e2 = 1e-5;
  const a = (mg.sweep(50, { ...o, outDist: d }) - mg.sweep(50 - e2, { ...o, outDist: d })) / e2, b = (mg.sweep(50 + e2, { ...o, outDist: d }) - mg.sweep(50, { ...o, outDist: d })) / e2; return Math.abs(a - b) / a < 0.02; })());

// ---- seq
const so = { at: 200, cut: 11, count: 25 };
T.ok('seqIndex: cut frame lands on the cut; outside the range is −1', mg.seqIndex(200, so) === 11 && mg.seqIndex(189, so) === 0 && mg.seqIndex(188, so) === -1 && mg.seqIndex(213, so) === 24 && mg.seqIndex(214, so) === -1);
T.throws('seq without lib/sequence.js says so', () => mg.seq({}, { dir: 'x', count: 3, cut: 1, at: 5 }), 'Error');

// ---- aperture
const g = mg.grow(97, [1.81, 1.67, 1.53, 1.42, 1.36]), meas = [97, 176, 294, 451, 641, 872];
T.ok('grow reproduces the measured radii within 1.5 %', g.every((r, i) => Math.abs(r / meas[i] - 1) < 0.015), g.map(Math.round).join(' '));
const ao = { cut: 100, shape: 'hex', cx: 1180, cy: 470 }, pl = mg.aperture.plan(ao), R = mg.aperture.radii(ao);
T.ok('default radii are increasing, start at 0, and the inner circle covers the far corner at plan().swapAt', R[0] === 0 && R.every((r, i) => !i || r > R[i - 1]) && R[R.length - 1] * 0.5 >= pl.far, `${R.length} radii, far ${pl.far.toFixed(0)}, swapAt ${pl.swapAt}`);
T.ok('radius is 0 before the first frame, last radius after, geometric between', mg.aperture.radius(90, ao) === 0 && mg.aperture.radius(500, ao) === R[R.length - 1] && near(mg.aperture.radius(100 - 6 + 2.5, ao), Math.sqrt(R[2] * R[3]), 1e-6));
T.ok('shape points: hex 6, star 10 (alternating radii), poly(sides 7) 7, circle null', mg.shapePoints('hex', 0, 0, 10).length === 6 && mg.shapePoints('star', 0, 0, 10).length === 10 && mg.shapePoints('poly', 0, 0, 10, { sides: 7 }).length === 7 && mg.shapePoints('circle', 0, 0, 10) === null);
const sp = mg.shapePoints('star', 0, 0, 10, { innerRatio: 0.4 });
T.ok('star: outer points at r, inner at r·ratio, first point straight up', near(Math.hypot(...sp[0]), 10) && near(Math.hypot(...sp[1]), 4) && near(sp[0][1], -10));
T.throws('unknown shape', () => mg.shapePoints('blob', 0, 0, 1), 'Error');
T.throws('radii that never cover the corner', () => mg.aperture.plan({ cut: 0, cx: 0, cy: 0, radii: [0, 10, 20] }), 'Error');

T.ok('coverUnit: circle 1, hex 0.866, pentagon 0.809 (edge distance, not the vertex circle)', near(mg.coverUnit('circle', {}), 1) && near(mg.coverUnit('hex', {}), Math.cos(Math.PI / 6), 1e-9) && near(mg.coverUnit('poly', { sides: 5 }), Math.cos(Math.PI / 5), 1e-9));
T.ok('hex plan covers the far corner by the INSCRIBED circle (swapAt is later than the vertex-circle one)', (() => { const h = mg.aperture.plan(ao), c = mg.aperture.plan({ ...ao, shape: 'circle' }); const r = mg.aperture.radii(ao); return r[h.full] * 0.5 * Math.cos(Math.PI / 6) >= h.far && (h.full >= c.full); })());
T.ok('star / poly / circle default plans also cover the frame', ['star', 'poly', 'circle'].every((sh) => { const o = { ...ao, shape: sh }, p = mg.aperture.plan(o), r = mg.aperture.radii(o); return r[p.full] * 0.5 * mg.coverUnit(sh, o) >= p.far; }));

// ---- columns (the trial's four columns)
const cols = [{ c: '#5b8794', x: -20, w: 240, in0: -10, out: 2 }, { c: '#3b6d86', x: 220, w: 600, in0: -9, out: 2 }, { c: '#5b8794', x: 820, w: 850, in0: -8, out: 3 }, { c: '#3b6d86', x: 1670, w: 420, in0: -7, out: 3 }];
const co = { cut: 100, id: 'cut_cols' }, L = (c, f) => mg.columns.left(c, f, co, cols);
T.ok('columns start off-screen right and rest at x', cols.every((c) => near(L(c, 100 + c.in0), 1920, 1e-6)) && cols.every((c) => near(L(c, 100 + c.out), c.x, 100)));
const lead = []; for (let f = 88; f <= 112; f++) lead.push(+(L(cols[0], f) - L(cols[0], f - 1)).toFixed(1));
console.log('     leading column per-frame px, f 88..112 (cut 100):', lead.join(' '));
T.ok('never a dead stop through the cut: the first column moves every frame from cut−1 to cut+2', [99, 100, 101, 102].every((f) => Math.abs(L(cols[0], f) - L(cols[0], f - 1)) > 2), `|px/f| ${[99, 100, 101, 102].map((f) => Math.abs(L(cols[0], f) - L(cols[0], f - 1)).toFixed(1)).join(' ')}`);
T.ok('after the gaps shut, no hairline between neighbouring columns (shared drift clock): gap < 1 px at cut+2 and cut+3', [102, 103].every((f) => Math.abs(L(cols[1], f) - (L(cols[0], f) + cols[0].w)) < 1), [102, 103].map((f) => (L(cols[1], f) - (L(cols[0], f) + cols[0].w)).toFixed(2)).join(' '));
T.ok('columns are gone (off the left edge) by plan().f1', cols.every((c) => L(c, mg.columns.plan(co, cols).f1) + c.w < 0));
T.ok('plan: closed seam swaps at the cut and shuts the gaps; open seam swaps 2 frames earlier and does not', (() => { const a = mg.columns.plan(co, cols), b = mg.columns.plan({ ...co, seam: 'open' }, cols); return a.swapAt === 100 && a.shut[0] === 99 && b.swapAt === 98 && b.shut === null; })());
T.throws('a column set that leaves a hole is refused (the base would show through)', () => mg.columns({}, 100, [{ c: '#000', x: 0, w: 900, in0: -5, out: 2 }, { c: '#000', x: 1000, w: 920, in0: -5, out: 2 }], co), 'Error');
T.throws('a column set short of the right edge is refused', () => mg.columns({}, 100, [{ c: '#000', x: 0, w: 1800, in0: -5, out: 2 }], co), 'Error');
const lo = { ...co, dir: 'left' };
T.ok('dir:left mirrors the start (off-screen left) and rests at the same x', near(mg.columns.left(cols[1], 100 + cols[1].in0, lo, cols), -cols[1].w, 1e-6));

// ---- band
const bo = { cut: 100 }, be = (f) => mg.band.edge(f, bo);
T.ok('band edge: at the bottom until riseAt, off the top (−over) at riseEnd', be(80) === 1080 && be(81) === 1080 && near(be(mg.band.plan(bo).riseEnd), -40, 1e-6));
const bs = []; for (let f = 81; f <= 101; f++) bs.push(+(be(f - 1) - be(f)).toFixed(1));
console.log('     band edge rise per frame, f 81..101:', bs.join(' '));
T.ok('band starts slow (first frames ≈ creep 2 px, not 0) and speeds up', bs[1] > 1.5 && bs[1] < 5 && bs[bs.length - 2] > bs[2] * 20, `first ${bs.slice(0, 4).join(', ')}  late ${bs.slice(-4).join(', ')}`);
T.ok('band plan: swapAt at the black frame (cut−22), line frame at cut−23', mg.band.plan(bo).swapAt === 78 && mg.band.plan(bo).f0 === 77);

// ---- register: part + probe
mg.register('columns', 'cut_cols', co, { cols, seg: 'demo', name: '竖栏' });
mg.register('band', 'cut_band', bo, { seg: 'demo', name: '横带' });
mg.register('aperture', 'cut_ap', ao, { seg: 'demo', name: '开口' });
const info = W.T3.partsInfo(), ids = info.parts.filter((p) => p.group === '开口换版').map((p) => p.id);
T.ok('register: three parts in group 开口换版', ids.join() === 'cut_cols,cut_band,cut_ap', ids.join());
const S = W.T3.motionProbe.sample('cut_cols', 1);
T.ok('register: the probe samples finite numbers over its whole range', S.length > 10 && S.every((q) => Number.isFinite(q.x)), `${S.length} samples`);
T.ok('register: band and aperture probes sample too', W.T3.motionProbe.sample('cut_band', 1).every((q) => Number.isFinite(q.y)) && W.T3.motionProbe.sample('cut_ap', 1).every((q) => Number.isFinite(q.s)));
T.ok('partOff true makes a draw return false without touching ctx', (() => { W.__T3_OFF = new Set(['开口换版']); const r = mg.columns(null, 100, cols, co) === false && mg.band(null, 100, bo) === false && mg.aperture(null, 100, { ...ao, id: 'cut_ap' }) === false; W.__T3_OFF = null; return r; })());
T.done();
