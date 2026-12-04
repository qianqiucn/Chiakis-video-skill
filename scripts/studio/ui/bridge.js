// T3 Studio's bridge. The Studio's server adds this script to the film's page when the Studio shows that page in its
// own frame (…?studio=1). That frame is loaded under the server's other local name (127.0.0.1 beside localhost), so a
// browser that isolates sites gives it a process of its own and a heavy frame never freezes the Studio; the two talk
// by message. All it ever does to the page is seek it, and choose the 3D library's mode for that seek.
//   Studio -> page   { t3: 'ping' }                    answered { re: 'ready', fps, t0, t1, lite } once the engine has booted
//                    { t3: 'seek', id, t, fast }       T3.seek(t); answered { re: 'done', id, ms, err, time, lite }: at
//                                                      once when fast (playing), else after the frame had its turn to paint
//                    { t3: 'time', id }                answered { re: 'time', id, time, mode }
// A frame drawn while the film plays is drawn in the 3D library's own preview mode where the page has one
// (T3.film3d.setMode('preview'): ambient occlusion off, fewer subframes; lib/film3d.js); a frame asked for while it
// is paused is drawn in 'final'. `lite` says so: on 'ready', that the page has that mode; on 'done', that this frame
// used it. Nothing outside this frame is affected: a render (render_frames.mjs, preview.mjs, render_fast.mjs) loads
// the page without this script, in 'final'.
(() => {
  'use strict';
  const mine = (o) => { try { const u = new URL(o); return u.protocol === location.protocol && u.port === location.port && (u.hostname === 'localhost' || u.hostname === '127.0.0.1'); } catch { return false; } };
  const eng = () => window.T3 || (typeof T3 !== 'undefined' ? T3 : null);   // eslint-disable-line no-undef
  const lib3d = () => { const e = eng(), f = e && e.film3d; return f && typeof f.setMode === 'function' ? f : null; };
  let fonts = !(document.fonts && document.fonts.ready);
  if (!fonts) { document.fonts.ready.then(() => { fonts = true; }, () => { fonts = true; }); setTimeout(() => { fonts = true; }, 8000); }
  const ready = () => window.T3_READY === true && document.readyState === 'complete' && fonts && !!eng() && typeof eng().seek === 'function';
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== window.parent || !m || typeof m !== 'object' || !mine(e.origin)) return;
    const reply = (o) => { try { e.source.postMessage(Object.assign({ t3: 1 }, o), e.origin); } catch { /* the Studio went away */ } };
    if (m.t3 === 'ping') { if (ready()) reply({ re: 'ready', fps: eng().FPS, t0: eng().T0, t1: eng().T1, lite: !!lib3d() }); return; }
    if (m.t3 === 'time') {
      let mode = null; try { const f = ready() && lib3d(); if (f && typeof f.getMode === 'function') mode = f.getMode(); } catch { /* no mode to tell */ }
      reply({ re: 'time', id: m.id, time: ready() ? eng().time : null, mode }); return;
    }
    if (m.t3 !== 'seek' || !ready()) return;
    const a = performance.now(); let err = null, lite = false;
    try {
      const f = lib3d();
      if (f) { f.setMode(m.fast ? 'preview' : 'final'); lite = !!m.fast; }
      eng().seek(+m.t);
    } catch (x) { err = String((x && x.message) || x); }
    const ms = performance.now() - a;
    let told = false;
    const fin = () => { if (!told) { told = true; reply({ re: 'done', id: m.id, ms, err, time: eng().time, lite }); } };
    if (m.fast) return fin();
    requestAnimationFrame(() => requestAnimationFrame(fin)); setTimeout(fin, 150);
  });
})();
