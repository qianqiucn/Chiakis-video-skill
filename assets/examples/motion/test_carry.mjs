// R3 move.arc and move.spring: path geometry, spring fitting and frame purity.
import { page, tally, grid } from './_harness.mjs';

const T = tally('move.arc and move.spring');
const W = page(), mv = W.T3.mv, EZ = W.T3.EZ;
const near = (a, b, e = 1e-8) => Math.abs(a - b) <= e;
const samePose = (a, b) => Object.keys(a).every((k) => near(a[k], b[k]));

// ---- arc
{
  const o = { at: 10, dur: 14, from: { x: -100, y: 40, r: 15, s: 1.2, o: 0.4 }, to: { x: 80, y: -20, r: 35, s: 1, o: 1 }, ease: 'p4out', bend: 0.2 };
  const a = mv.arc(10, o), b = mv.arc(24, o), before = mv.arc(0, o), after = mv.arc(90, o);
  T.ok('arc: starts at from, lands at to and holds after at + dur', near(a.x, -100) && near(a.y, 40) && near(b.x, 80) && near(b.y, -20) && near(after.x, 80) && near(after.y, -20) && near(before.x, -100) && near(before.y, 40));
  T.ok('arc: carries scale, rotation and opacity with the ease', near(a.s, 1.2) && near(a.r, 15) && near(a.o, 0.4) && near(b.s, 1) && near(b.r, 35) && near(b.o, 1));
  const straight = { at: 0, dur: 14, from: { x: -210, y: 30, s: 0.8, r: -4, o: 0.2 }, to: { x: 50, y: -70 }, bend: 0, ease: 'p4out' };
  T.ok('arc: bend 0 equals arrive for x and y', grid(0, 20, 0.25).every((f) => { const a0 = mv.arc(f, straight), b0 = mv.arrive(f, straight); return near(a0.x, b0.x) && near(a0.y, b0.y); }));
  const positive = mv.arc(7, { at: 0, dur: 14, from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, bend: 0.2, ease: 'none' });
  const negative = mv.arc(7, { at: 0, dur: 14, from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, bend: -0.2, ease: 'none' });
  T.ok('arc: positive bend bows to screen-left (up); negative bends the other way', positive.y < 0 && negative.y > 0 && near(positive.y, -negative.y));

  const bend = 0.28, ease = 'none', f = 4.9, k = f / 14, p = EZ.get(ease)(k), pose = mv.arc(f, { at: 0, dur: 14, from: { x: 0, y: 0 }, to: { x: 160, y: 20 }, bend, ease });
  const curve = (t) => ({ x: 160 * t, y: 20 * t - 160 * bend * 2 * t * (1 - t) });
  const samples = 20000, points = Array.from({ length: samples + 1 }, (_, i) => curve(i / samples));
  const lengths = [0]; for (let i = 1; i <= samples; i++) lengths.push(lengths[i - 1] + Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y));
  let nearest = 0, distance = Infinity;
  for (let i = 0; i <= samples; i++) { const d = Math.hypot(points[i].x - pose.x, points[i].y - pose.y); if (d < distance) { distance = d; nearest = i; } }
  T.ok('arc: ease value is arc-length fraction (within 0.5 %)', Math.abs(lengths[nearest] / lengths[samples] - p) < 0.005, `${(lengths[nearest] / lengths[samples]).toFixed(5)} vs ${p.toFixed(5)}`);

  const over = { at: 0, dur: 10, from: { x: 0, y: 0 }, to: { x: 100, y: 0 }, bend: 0, ease: 'back.out' }, kOver = 0.5, pOver = EZ.get(over.ease)(kOver), p0 = mv.arc(kOver * over.dur, over);
  T.ok('arc: back.out overshoot continues past the target along the end tangent', pOver > 1 && near(p0.x, 100 + (pOver - 1) * 100) && near(p0.y, 0));
  const turn = { at: 0, dur: 10, from: { x: 0, y: 0, r: 10 }, to: { x: 100, y: 0, r: 30 }, bend: 0.2, ease: 'none', turn: true };
  const middle = mv.arc(5, turn), end = mv.arc(10, turn);
  T.ok('arc: turn follows the current tangent and lands at to.r', middle.r < 10 && near(end.r, 30));
  const seq = [mv.arc(8.25, o), mv.arc(20.5, o), mv.arc(8.25, o)];
  T.ok('arc: same input is pure in any call order', samePose(seq[0], seq[2]));
  T.throws('arc: missing at names the fix', () => mv.arc(0, { from: { x: 1 } }));
}

// ---- spring fit
{
  const fit = mv.springFit(13, 150);
  T.ok('springFit(13, 150): zeta, overshoot and settle match the recipe', near(fit.zeta, 0.5307, 0.001) && fit.overshoot > 0.13 && fit.overshoot < 0.15 && fit.settleF >= 10.5 && fit.settleF <= 12 && fit.dur === 12, JSON.stringify(fit));
  T.ok('springFit(13, 150): back.out parameter matches spring overshoot', /^back\.out\(2\.\d\d\)$/.test(fit.ease) && Math.abs(Number(/\(([^)]+)\)/.exec(fit.ease)[1]) - 2.10) <= 0.05, fit.ease);
  const default15 = mv.springFit(15);
  T.ok('springFit(15): k defaults to 100 and zeta is 0.75', near(default15.zeta, 0.75));
  const over = mv.springFit(20, 95);
  T.ok('springFit(20, 95): overdamped recipe uses rest ease', over.zeta > 1 && over.ease === 'p4out');
  const critical = mv.springFit(20, 100), overdamped = mv.springFit(30, 100);

  function numericalSettle(d, k, m, fps, tol) {
    const dt = 1 / (fps * 128), steps = Math.ceil(60 / dt); let x = 0, v = 0, last = -1;
    const deriv = (a, b) => [b, (k * (1 - a) - d * b) / m];
    for (let i = 0; i <= steps; i++) {
      const t = i * dt;
      if (Math.abs(1 - x) > tol) last = t;
      const [a1, b1] = deriv(x, v), [a2, b2] = deriv(x + a1 * dt / 2, v + b1 * dt / 2), [a3, b3] = deriv(x + a2 * dt / 2, v + b2 * dt / 2), [a4, b4] = deriv(x + a3 * dt, v + b3 * dt);
      x += dt * (a1 + 2 * a2 + 2 * a3 + a4) / 6;
      v += dt * (b1 + 2 * b2 + 2 * b3 + b4) / 6;
    }
    return (last + dt) * fps;
  }
  for (const [name, params, result] of [['under-damped', [13, 150, 1], fit], ['ringing', [4, 100, 1], mv.springFit(4, 100)], ['critical', [20, 100, 1], critical], ['overdamped', [30, 100, 1], overdamped]]) {
    const numeric = numericalSettle(...params, 24, 0.02);
    T.ok(`springFit: ${name} settle matches independent RK4 integration within 1 frame`, Math.abs(result.settleF - numeric) <= 1, `${result.settleF.toFixed(3)} vs ${numeric.toFixed(3)} f`);
  }
  // back.out: the fitted s reproduces the spring's overshoot
  { const fb = mv.springFit(13, 150), fn = W.gsap.parseEase(fb.ease); let pk = 0; for (let i = 0; i <= 8192; i++) pk = Math.max(pk, fn(i / 8192) - 1);
    T.ok('springFit: back.out reproduces the spring overshoot within 0.5 percentage points', Math.abs(pk - fb.overshoot) <= 0.005, `${fb.ease}: ${pk.toFixed(4)} vs ${fb.overshoot.toFixed(4)}`); }
  // elastic.out: a ringing spring keeps its rhythm (first peak and the number of rings inside the settle)
  for (const [d, k] of [[4, 100], [3.4, 100], [6, 150], [8, 100]]) {
    const fe = mv.springFit(d, k), fn = W.gsap.parseEase(fe.ease), wd = Math.sqrt(k) * Math.sqrt(1 - fe.zeta ** 2), tpF = Math.PI / wd * 24;
    let pk = -1, pf = 0; for (let i = 0; i <= 8000; i++) { const f = i / 8000 * fe.dur, v = fn(i / 8000); if (f <= fe.settleF && v > pk) { pk = v; pf = f; } }
    const cross = (g) => { let n = 0, prev = -1; for (let i = 1; i <= 8000; i++) { const v = g(i / 8000 * fe.settleF) - 1; if (prev * v < 0) n++; prev = v; } return n; };
    const om = Math.sqrt(k), z = fe.zeta, q = z / Math.sqrt(1 - z * z);
    const sp = (f) => { const t = f / 24; return 1 - Math.exp(-z * om * t) * (Math.cos(wd * t) + q * Math.sin(wd * t)); };
    const cE = cross((f) => fn(f / fe.dur)), cS = cross(sp);
    T.ok(`springFit(${d}, ${k}): elastic first peak within 1.25 f of the spring's (GSAP's elastic lacks the spring's starting curve, so it peaks up to ~1 f early), rings match within 1`, /^elastic\.out/.test(fe.ease) && Math.abs(pf - tpF) <= 1.25 && Math.abs(cE - cS) <= 1 && Math.abs(pk - 1 - fe.overshoot) <= 0.05,
      `${fe.ease} dur ${fe.dur}: peak ${pf.toFixed(1)} vs ${tpF.toFixed(1)} f, crossings ${cE} vs ${cS}, overshoot ${(pk - 1).toFixed(3)} vs ${fe.overshoot.toFixed(3)}`);
  }
  const from = { x: -120, y: 32, s: 1.1, r: -6, o: 0.2 }, to = { x: 10, y: 4, s: 1, r: 0, o: 1 }, springOptions = { at: 30, d: 13, k: 150, from, to };
  const sf = mv.springFit(13, 150), expected = (f) => mv.arrive(f, { at: 30, dur: sf.dur, ease: sf.ease, from, to });
  T.ok('spring: equals arrive using springFit ease and dur', grid(20, 55, 0.25).every((f) => samePose(mv.spring(f, springOptions), expected(f))));
  T.throws('springFit: negative damping names valid range', () => mv.springFit(-1));
  T.throws('springFit: zero stiffness names valid range', () => mv.springFit(1, 0));
  T.throws('springFit: non-finite mass names valid range', () => mv.springFit(1, 100, Infinity));
  T.throws('springFit: a response that does not settle by 60 seconds throws', () => mv.springFit(0, 100));
  T.throws('spring: damping is required', () => mv.spring(0, { at: 0 }));
}

T.done();
