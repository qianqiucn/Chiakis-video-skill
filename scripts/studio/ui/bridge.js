// T3 Studio's bridge. The Studio's server adds this script to the film's page when the Studio shows that page in its
// own frame (…?studio=1). That frame is loaded under the server's other local name (127.0.0.1 beside localhost), so a
// browser that isolates sites gives it a process of its own and a heavy frame never freezes the Studio; the two talk
// by message. All it ever does to the page is seek it, choose the 3D library's mode for that seek, and (平面 page)
// hide part groups or segments in this frame only.
//   Studio -> page   { t3: 'ping' }                    answered { re: 'ready', fps, t0, t1, lite } once the engine has booted
//                    { t3: 'seek', id, t, fast }       T3.seek(t); answered { re: 'done', id, ms, err, time, lite }: at
//                                                      once when fast (playing), else after the frame had its turn to paint
//                    { t3: 'time', id }                answered { re: 'time', id, time, mode }
//                    { t3: 'layout', id }              answered { re: 'layout', id, layout: { parts, keys, tracks, segs,
//                                                      registered } }: what the page reports for the 平面 page
//                                                      (lib/parts.js; tracks are the curve probes, film frames from 0)
//                    { t3: 'hide', id, groups, segs }  answered { re: 'hidden', id }: try the cut without those part
//                                                      groups / segments; [] and [] bring everything back
//                    { t3: 'tune', id, tune }          answered { re: 'tuned', id }: try moves earlier / later / on another
//                                                      curve ({ moveId: { shift, ease } }, {} for none): window.__T3_TUNE,
//                                                      read by T3.at / T3.tune (lib/parts.js); layout.live lists the moves
//                                                      that read it, so only those change in the picture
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
  // ---- the 平面 page (12-15): what the page reports, and trying the cut without some of it. Only this frame changes:
  // a part's group switched off marks its elements (data-t3-off, held down by one !important rule, so a segment that
  // writes its own style each frame cannot bring it back) and sets window.__T3_OFF for T3.partOff(); a segment
  // switched off is its layer marked the same way. Renders never load this script, so they never hide anything.
  const num = (v) => (Number.isFinite(+v) ? +v : null);
  function layout() {
    const e = eng(), info = e && typeof e.partsInfo === 'function' ? e.partsInfo() : { parts: [], keys: null };
    const probes = window.__T3_PROBES || {}, tracks = [];
    for (const id of Object.keys(probes)) {
      const p = probes[id], m = p.meta || {};
      tracks.push({ id, f0: num(p.f0), f1: num(p.f1), kind: m.kind || '', seg: m.seg || '', part: m.part || '', name: m.name || '', does: m.does || '', role: m.role || '' });
    }
    const segs = [...document.querySelectorAll('[data-seg]')].map((el) => el.dataset.seg);
    const k = info.keys || null;
    return { live: info.live || [], eases: info.eases || {}, parts: info.parts || [], keys: k && { hit: num(k.hit), land: num(k.land), read: num(k.read), why: k.why ? String(k.why) : '' }, tracks, segs, registered: !!(e && e.partsInfo) };
  }
  function hide(groups, segs) {
    if (!document.getElementById('t3-off-style')) {
      const st = document.createElement('style'); st.id = 't3-off-style';
      st.textContent = '[data-t3-off]{opacity:0 !important}';
      document.head.appendChild(st);
    }
    const g = Array.isArray(groups) ? groups.map(String) : [], s = new Set(Array.isArray(segs) ? segs.map(String) : []);
    window.__T3_OFF = g.length ? new Set(g) : null;
    for (const el of document.querySelectorAll('[data-t3-off]')) el.removeAttribute('data-t3-off');
    const e = eng();
    if (e && typeof e.partEls === 'function') for (const el of e.partEls(g)) if (el && el.setAttribute) el.setAttribute('data-t3-off', '');
    for (const el of document.querySelectorAll('[data-seg]')) if (s.has(el.dataset.seg)) el.setAttribute('data-t3-off', '');
  }
  window.addEventListener('message', (e) => {
    const m = e.data;
    if (e.source !== window.parent || !m || typeof m !== 'object' || !mine(e.origin)) return;
    const reply = (o) => { try { e.source.postMessage(Object.assign({ t3: 1 }, o), e.origin); } catch { /* the Studio went away */ } };
    if (m.t3 === 'ping') { if (ready()) reply({ re: 'ready', fps: eng().FPS, t0: eng().T0, t1: eng().T1, lite: !!lib3d() }); return; }
    if (m.t3 === 'time') {
      let mode = null; try { const f = ready() && lib3d(); if (f && typeof f.getMode === 'function') mode = f.getMode(); } catch { /* no mode to tell */ }
      reply({ re: 'time', id: m.id, time: ready() ? eng().time : null, mode }); return;
    }
    if (m.t3 === 'layout') { if (ready()) reply({ re: 'layout', id: m.id, layout: layout() }); return; }
    if (m.t3 === 'hide') { if (ready()) { hide(m.groups, m.segs); reply({ re: 'hidden', id: m.id }); } return; }
    if (m.t3 === 'tune') {
      if (!ready()) return;
      const t = m.tune && typeof m.tune === 'object' ? m.tune : {}, out = {};
      for (const k of Object.keys(t)) { const v = t[k] || {}; const sh = Number.isFinite(+v.shift) ? +v.shift : 0; if (sh || v.ease) out[k] = { shift: sh, ease: v.ease ? String(v.ease) : null }; }
      window.__T3_TUNE = Object.keys(out).length ? out : null;
      reply({ re: 'tuned', id: m.id }); return;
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
