// test_gate.mjs — lib/gate.js pure functions: wins (keys → windows per frame), corners, d (path), isFull, and the errors.
// The picture side (matte / clip, 2K, iframe, WebGL, engine boot unchanged) is the demo page: see the header of lib/gate.js.
// Run: node scripts/test_gate.mjs   (exit 1 on any failure)
import { page, tally } from '../assets/examples/motion/_harness.mjs';
const T = tally('T3.gate pure functions');
const W = page();
W.__load('lib/gate.js');
const g = W.T3.gate, _ = g._, EZ = W.T3.EZ, near = (a, b, e = 1e-6) => Math.abs(a - b) <= e;

T.ok('full / bars / strips', g.full()[0].w === 1920 && g.bars(138)[0].h === 1080 - 276 && g.strips(4, 24).length === 4 && near(g.strips(4, 24)[3].x + g.strips(4, 24)[3].w, 1920));
const keys = [{ f: 0, wins: g.full() }, { f: 10, dur: 8, ease: 'sine', wins: g.bars(138) }, { f: 30, dur: 9, ease: 'expoOut', wins: g.full() },
  { f: 48, dur: 0, wins: [{ x: 640, y: 220, w: 640, h: 640 }] }, { f: 60, dur: 0, wins: g.strips(2, 0) }];
T.ok('before the first move: full', _.isFull(_.wins(keys, 5)));
T.ok('at the key start the value is the previous one', near(_.wins(keys, 10, 1)[0].y, 0));
const mid = _.wins(keys, 14)[0], k = EZ.at(14, 10, 8, 'sine');
T.ok('midway: eased between the two windows', near(mid.y, 138 * k) && near(mid.h, 1080 - 276 * k), `y ${mid.y.toFixed(2)} k ${k.toFixed(3)}`);
T.ok('held after the move', near(_.wins(keys, 20)[0].y, 138) && near(_.wins(keys, 29)[0].h, 804));
T.ok('opens back to full after 39', _.isFull(_.wins(keys, 39)) && !_.isFull(_.wins(keys, 35)));
T.ok('hard jump (dur 0): the frame before is old, the frame itself is new', _.isFull(_.wins(keys, 47)) && _.wins(keys, 48)[0].w === 640);
T.ok('window count grows: a new window grows from its own centre line', (() => { const w = _.wins(keys, 60); return w.length === 2 && w[0].w === 960; })());
const kg = [{ f: 0, wins: [{ x: 0, y: 0, w: 1000, h: 1080 }] }, { f: 10, dur: 10, ease: 'expoOut', wins: [{ x: 0, y: 0, w: 1000, h: 1080 }, { x: 1000, y: 0, w: 920, h: 1080 }] }];
T.ok('a window that did not exist starts as a zero-width line on its own centre', (() => { const w = _.wins(kg, 10); return w.length === 2 && w[1].w === 0 && w[1].x === 1460; })());
T.ok('...and has grown by the end', (() => { const w = _.wins(kg, 20)[1]; return near(w.w, 920) && near(w.x, 1000); })());
const kd = [{ f: 0, wins: [{ x: 0, y: 0, w: 100, h: 100 }] }, { f: 10, dur: 10, drift: { x: -4, w: 4 }, wins: [{ x: 500, y: 0, w: 100, h: 100 }] }];
T.ok('drift keeps going after the move ends (slow, never stopping)', near(_.wins(kd, 20)[0].x, 500) && near(_.wins(kd, 25)[0].x, 480) && near(_.wins(kd, 25)[0].w, 120));
T.ok('a move starting inside the drift of the one before starts from the drifted value', (() => {
  const kk = kd.concat([{ f: 30, dur: 5, ease: 'p3in', wins: [{ x: 0, y: 0, w: 1920, h: 1080 }] }]);
  const a = _.wins(kk, 30)[0]; return near(a.x, 500 - 4 * 10) && near(a.w, 100 + 4 * 10); })());
T.ok('isFull: bigger than the frame counts, rotated / rounded / skewed does not', _.isFull([{ x: -5, y: -5, w: 2000, h: 1100, r: 0, skew: 0, rot: 0 }]) && !_.isFull([{ x: 0, y: 0, w: 1920, h: 1080, r: 20, skew: 0, rot: 0 }]) && !_.isFull([{ x: 0, y: 0, w: 1920, h: 1080, r: 0, skew: 0, rot: 1 }]));
const c0 = _.corners({ x: 100, y: 200, w: 300, h: 100, r: 0, skew: 40, rot: 0 });
T.ok('corners: skew moves the top edge right, bottom stays', JSON.stringify(c0) === JSON.stringify([[140, 200], [440, 200], [400, 300], [100, 300]]));
const c90 = _.corners({ x: 0, y: 0, w: 200, h: 100, r: 0, skew: 0, rot: 90 });
T.ok('corners: rot 90 about the centre swaps width and height', near(c90[0][0], 150) && near(c90[0][1], -50) && near(c90[2][0], 50) && near(c90[2][1], 150), JSON.stringify(c90.map((p) => p.map(Math.round))));
T.ok('d: a plain window is a closed 4-point path; zero size is empty', _.d({ x: 0, y: 0, w: 10, h: 10, r: 0, skew: 0, rot: 0 }) === 'M0.00 0.00L10.00 0.00L10.00 10.00L0.00 10.00Z' && _.d({ x: 0, y: 0, w: 0, h: 50, r: 0, skew: 0, rot: 0 }) === '');
const circ = _.d({ x: 0, y: 0, w: 100, h: 100, r: 50, skew: 0, rot: 0 });
T.ok('d: a circle window (w = h = 2r) is four 50 px arcs', (circ.match(/A50\.00 50\.00/g) || []).length === 4, circ.slice(0, 80));
T.ok('d: the radius is capped at half the short side', /A25\.00 25\.00/.test(_.d({ x: 0, y: 0, w: 50, h: 300, r: 999, skew: 0, rot: 0 })));
const kh = [{ f: 0, wins: g.full() }, { f: 10, dur: 10, ease: 'p3in', wins: [{ x: 100, y: 100, w: 800, h: 600 }] }];
let moving = 0; for (let f = 0; f <= 25; f++) { const w = _.wins(kh, f)[0]; if (!(f <= 10 || f >= 20) && Number.isFinite(w.x)) moving++; }
T.ok('every frame gives finite numbers (no NaN while moving)', moving === 9);
T.ok('error: unknown group in at()', (() => { try { g.at('nope', 0); } catch (e) { return /unknown gate group "nope"/.test(e.message); } return false; })());
T.ok('error: a segment naming a group that does not exist', (() => { try { g.host({ id: 's', gate: 'B', z: 0 }, {}); } catch (e) { return /segment "s" says gate:'B'/.test(e.message); } return false; })());
T.ok('host: gate:null and no group → null (the page stays as it was)', g.host({ id: 's', gate: null, z: 0 }, {}) === null && g.host({ id: 's', z: 0 }, {}) === null);
T.ok('error: group without keys / wrong mode', (() => { let a = 0; try { g.group('x', {}); } catch (e) { a++; } try { g.group('x', { keys: [{ f: 0, wins: g.full() }], mode: 'oops' }); } catch (e) { a++; } return a === 2; })());
T.done();
