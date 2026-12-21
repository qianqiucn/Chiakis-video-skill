// test_load.mjs — lib/motion fails loudly when its setup is wrong, and reports a good load in window.__T3_MOTION
// (motion-library «Setup»): ez.js throws T3MotionError at load without engine.js, GSAP or CustomEase; probe.js without
// engine.js; moves.js without ez.js. The template's default tags load every module with no side effect beyond its own
// names. Run: node test_load.mjs   (exit 1 on any failure)
import fs from 'node:fs';
import path from 'node:path';
import { page, tally, TPL } from './_harness.mjs';

const T = tally('lib/motion load order');
// ---- the template's default tags (assets/template/index.html, comments stripped), in their order
{
  const html = fs.readFileSync(path.join(TPL, 'index.html'), 'utf8').replace(/<!--[\s\S]*?-->/g, '');
  const order = [...html.matchAll(/<script\s+src="lib\/motion\/([\w-]+)\.js"/g)].map((m) => m[1]);
  T.ok('template index.html loads lib/motion ez, probe, moves, blur, timing, her2d by default', order.join(',') === 'ez,probe,moves,blur,timing,her2d', order.join(','));
  let e = null, W = null; try { W = page({ motion: order }); } catch (x) { e = x; }
  T.ok('the template order loads with no error, no clash; __T3_MOTION.modules lists every module once', !e && W.__T3_MOTION.modules.join(',') === order.join(',') && !W.__T3_MOTION.clash && !W.__T3_MOTION.error, e ? `${e.name}: ${e.message}` : W.__T3_MOTION.modules.join(','));
  // side effects of the R2 modules at load: only their own T3 names, nothing else touched
  const B = page(), before = new Map(Object.keys(B.T3).map((k) => [k, B.T3[k]])), globals = new Set(Object.keys(B)), mods = B.__T3_MOTION.modules.join(',');
  for (const m of ['blur', 'timing', 'her2d']) B.__load(`lib/motion/${m}.js`);
  const added = Object.keys(B.T3).filter((k) => !before.has(k)).sort();
  T.ok('blur, timing, her2d add only T3.blur, T3.her, T3.relX, T3.shake, T3.tail, T3.twos', added.join(',') === 'blur,her,relX,shake,tail,twos', added.join(','));
  T.ok('… and leave every earlier T3 property as it was', [...before].every(([k, v]) => B.T3[k] === v));
  T.ok('… add no global and only append to __T3_MOTION.modules', Object.keys(B).every((k) => globals.has(k)) && B.__T3_MOTION.modules.join(',') === mods + ',blur,timing,her2d');
  // meshwarp.js stays optional: without it her2d loads, and only T3.her.warp2 throws when called
  let w = null; try { B.T3.her.warp2({}, {}, {}, null); } catch (x) { w = x; }
  T.ok('without lib/meshwarp.js her2d loads, and T3.her.warp2 throws T3MotionError when called', !B.T3.meshwarp && !!w && w.name === 'T3MotionError', w ? w.message : 'no error');
}
const attempt = (opts) => { let e = null, W = null; try { W = page(opts); } catch (x) { e = x; } return { e, W }; };
const named = (r) => !!r.e && r.e.name === 'T3MotionError';

{
  const W = page();
  T.ok('full page: __T3_MOTION = { lib: 1, gsap: true, modules: ez, probe, moves }', W.__T3_MOTION.lib === 1 && W.__T3_MOTION.gsap === true && W.__T3_MOTION.modules.join(',') === 'ez,probe,moves' && !W.__T3_MOTION.error);
  T.ok('full page: T3.EZ, T3.motionProbe, T3.mv and the bridge all present', !!(W.T3.EZ && W.T3.motionProbe && W.T3.mv && W.T3.gsapSeek && W.gsap && W.CustomEase));
}
{
  const W = page({ bridge: false });
  T.ok('works without gsap-bridge.js too (ez.js only needs gsap + CustomEase)', W.__T3_MOTION.gsap === true && W.T3.EZ.snap(1) === 1);
}
for (const [label, opts, msg] of [
  ['no GSAP', { gsap: false, motion: ['ez'] }, /GSAP is not loaded/],
  ['no CustomEase', { customEase: false, motion: ['ez'] }, /CustomEase is not loaded/],
  ['no engine.js', { engine: false, motion: ['ez'] }, /engine\.js is not loaded/],
]) {
  const r = attempt(opts);
  T.ok(`ez.js, ${label}: throws T3MotionError at load`, named(r) && msg.test(r.e.message), r.e ? `${r.e.name}: ${r.e.message}` : 'no error');
  // the context's window is gone with the throw, so re-run the load by hand to read the flag it left
  if (label !== 'no engine.js') {
    const W = page(Object.assign({}, opts, { motion: [] }));
    let e = null; try { W.__load('lib/motion/ez.js'); } catch (x) { e = x; }
    T.ok(`ez.js, ${label}: leaves __T3_MOTION = { lib: 1, gsap: false, error }`, !!e && W.__T3_MOTION && W.__T3_MOTION.gsap === false && W.__T3_MOTION.lib === 1 && /not loaded/.test(W.__T3_MOTION.error) && !W.T3.EZ);
  }
}
{
  const r = attempt({ motion: ['moves'] });
  T.ok('moves.js without ez.js: throws T3MotionError', named(r) && /ez\.js first/.test(r.e.message), r.e && r.e.message);
  const r2 = attempt({ engine: false, gsap: false, customEase: false, motion: ['probe'] });
  T.ok('probe.js without engine.js: throws T3MotionError', named(r2), r2.e && r2.e.message);
  const r3 = attempt({ motion: ['ez', 'moves', 'probe'] });
  T.ok('probe.js may load before or after moves.js', !r3.e && r3.W.__T3_MOTION.modules.join(',') === 'ez,moves,probe');
}
T.done();
