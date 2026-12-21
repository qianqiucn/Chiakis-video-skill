// test_glide.mjs — lib/glide.js: distance, speed = slope of the position, the valley never stops, halves, errors, node = page.
// Run: node scripts/test_glide.mjs   (exit 1 on any failure)
import path from 'node:path';
import { createRequire } from 'node:module';
import { page, tally, TPL } from '../assets/examples/motion/_harness.mjs';
const T = tally('T3.glide');
const W = page(); W.__load('lib/glide.js');
const G = W.T3.glide, near = (a, b, e) => Math.abs(a - b) <= e;
const node = createRequire(import.meta.url)(path.join(TPL, 'lib', 'glide.js')).glide;

const o = { f0: 100, n: 42, v0: 55, vm: 4, v1: 50, t1: 20, t3: 16 }, g = G(o);
T.ok('42 f, 55/4/50, 20/16: 31.4 %W, 2.58x as a push-in', near(g.dist, 31.4, 0.05) && near(Math.exp(g.dist / 33.1), 2.58, 0.01), `${g.dist.toFixed(2)} %W, ${Math.exp(g.dist / 33.1).toFixed(2)}x`);
T.ok('x starts at 0 and ends at dist', near(g.x(100), 0, 1e-9) && near(g.x(142), g.dist, 1e-9));
let worst = 0; for (let f = 100.5; f < 142; f += 0.5) worst = Math.max(worst, Math.abs((g.x(f + 1e-4) - g.x(f - 1e-4)) / 2e-4 * 24 - g.v(f)));
T.ok('v(f) is the slope of x(f), sub-frames included', worst < 0.02, `worst ${worst.toExponential(1)} %W/s`);
T.ok('entry / valley / exit speeds are the ones asked for', near(g.v(100), 55, 1e-9) && near(g.v(122), 4, 1e-9) && near(g.v(142), 50, 1e-9));
let lo = 1e9; for (let f = 100; f <= 142; f += 0.25) lo = Math.min(lo, (g.x(f + 0.25) - g.x(f)) / 0.25 * 24);
T.ok('never stops', lo > 3.99, `slowest ${lo.toFixed(2)} %W/s`);
let d = 0; const p = node(o); for (let f = 100; f <= 142; f += 0.5) d = Math.max(d, Math.abs(p.x(f) - g.x(f)));
T.ok('node (keys for Blender) = page (GSAP ease)', d < 1e-6, `max diff ${d.toExponential(1)} %W`);
const a = G({ f0: 0, n: 20, v0: 60, vm: 6, v1: 6, t1: 20, t3: 0 }), b = G({ f0: 0, n: 20, v0: 6, vm: 6, v1: 60, t1: 0, t3: 14 });
T.ok('only the first half / only the second half', near(a.v(0), 60, 1e-9) && near(a.v(20), 6, 1e-9) && near(b.v(0), 6, 1e-9) && near(b.v(20), 60, 1e-9) && Number.isFinite(a.x(7)) && Number.isFinite(b.x(7)));
const up = G({ f0: 0, n: 13, v0: 6, vm: 6, v1: 45, t1: 0, t3: 13 }), down = G({ f0: 13, n: 29, v0: 45, vm: 5, v1: 5, t1: 29, t3: 0 });
T.ok('two glides joined at the fastest frame: same speed, position continues', near(up.v(13), down.v(13), 1e-9) && near(up.x(13), up.dist + down.x(13), 1e-9));
const bad = (name, x) => T.throws(name, () => G(x), 'Error');
bad('slow-down + speed-up longer than the phrase', { ...o, t1: 30 }); bad('a missing number', { f0: 0, n: 20, v0: 50, vm: 4, t1: 8, t3: 8 });

const FL = W.T3.flow, q = FL([[10, 40], [20, 3, 'out', 3], [26, 3], [34, 30, 'in']]); let fw = 0, fl = 1e9; for (let f = 10.1; f < 34; f += 0.1) { const v = (q.x(f + 1e-4) - q.x(f - 1e-4)) / 2e-4; fw = Math.max(fw, Math.abs(v - q.v(f))); fl = Math.min(fl, v); }
T.ok('flow: v is the slope of x, never below the valley, no jump at the nodes', fw < 0.05 && fl > 2.99 && near(q.v(19.999), q.v(20.001), 0.01), `worst ${fw.toExponential(1)}, slowest ${fl.toFixed(2)}`);
T.ok('flow: k runs 0 → 1, x goes on at the end speed', near(q.k(10), 0, 1e-9) && near(q.k(34), 1, 1e-9) && near(q.x(35) - q.x(34), 30, 1e-9));
T.throws('flow: nodes out of order', () => FL([[10, 1], [8, 1]]), 'Error');

console.log('\n路程表（24 fps，只算机位）');
for (const [n, v0, vm, v1, t1, t3] of [[24, 50, 5, 45, 12, 10], [42, 55, 4, 50, 20, 16], [55, 62, 2.6, 58, 25, 24], [72, 50, 3, 45, 26, 18]]) {
  const q = G({ f0: 0, n, v0, vm, v1, t1, t3 }); console.log(`  ${n} 格  ${v0}/${vm}/${v1}  减${t1} 加${t3}  →  ${q.dist.toFixed(1)} %W  推近 ${Math.exp(q.dist / 33.1).toFixed(1)} 倍`);
}
T.done();
