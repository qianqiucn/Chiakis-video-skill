/* lib/parts.js — what a page tells the Studio's 平面 page: its layers, its key frames, and (through T3.motionProbe) its moves.
 *
 * Only a register. A render never changes because of it: nothing is hidden unless the Studio, in its own frame, asks
 * (window.__T3_OFF, set by the Studio's bridge). render_frames, preview and snap load the page without the bridge.
 *
 *   T3.part(id, { group, name, el, seg }) → id
 *     group: what the layer does on the page. The ten house groups :
 *       出镜主体 · 巨字与引形 · 标尺与中线 · 开口换版 · 版面与网格 · 环带与节拍 · 信息条 · 主副标题 · 印刷质感 · 余动换色
 *       and: 3D 物件 · 读数面板. Any other string is kept as it is.
 *     name: what it is, in a few words (「标题条」「推理树」).  seg: the segment id it belongs to (optional).
 *     el: a DOM element, or an array of them, the Studio may hide while the cut is tried without this group.
 *   T3.partOff(id) → true while the Studio has the part's group switched off. Canvas and three.js layers have no element
 *     to hide: their draw code asks this and skips the layer (and must not cache a picture across the switch).
 *   T3.keys({ hit, land, read, why }) → the cut's three key frames, film frames from 0 (the Studio's frame numbers):
 *     hit 主落点, land 揭晓, read 留读 (from when it holds for reading); why: what set the hit (「音乐起音」「指定落点」).
 *
 * Moves are the curve probes (lib/motion/probe.js): add to the meta what the 平面 page lists for each move —
 *   T3.motionProbe('title.drop', 46, 64, fn, { kind: 'arrive', seg: 'poster', part: 'title', name: '标题落字',
 *                                              does: '逐字落下，最后一字加压', role: '识别' })
 *   role, the move's job in the reveal: 交接 · 识别 · 构图 · 主体 · 揭晓 · 对应 · 停读. f0 / f1 are film frames from 0.
 *
 * through T3.at can be tried live in the Studio's frame; any other move still goes on the fix list, just not live.
 *   T3.at(id, f, f0, dur, ease = 'snap') → T3.EZ.at(f − shift, f0, dur, ease′): k in [0, 1] for move `id`
 *     (use the probe's id). shift (frames) and ease′ come from window.__T3_TUNE[id], set only by the Studio's bridge;
 *     with nothing set it is exactly T3.EZ.at(f, f0, dur, ease), so renders never change.
 *   T3.tune(id) → { shift, ease } as the Studio set it ({ 0, null } otherwise), for a segment that times itself.
 *
 * T3.partsInfo() → { parts: [{ id, group, name, seg, dom }], keys, live: [ids read through T3.at / T3.tune],
 *   eases: { name: [k samples] } } (JSON-safe; the bridge sends it to the Studio).
 * T3.partEls(groups) → the elements of every part in those groups (the bridge marks them).
 */
(function () {
  'use strict';
  const T3 = window.T3;
  if (!T3) throw new Error('lib/parts.js: load engine.js first');
  const parts = new Map();
  let keys = null;
  T3.part = function (id, o) {
    o = o || {};
    if (typeof id !== 'string' || !id) throw new Error('T3.part: id must be a non-empty string');
    parts.set(id, { id, group: String(o.group || '其他'), name: String(o.name || id), seg: String(o.seg || ''), els: [].concat(o.el || []).filter(Boolean) });
    return id;
  };
  T3.partOff = function (id) {
    const off = window.__T3_OFF, p = parts.get(id);
    return !!(off && p && off.has(p.group));
  };
  T3.keys = function (k) {
    keys = Object.assign({}, keys || {}, k || {});
    return keys;
  };
  const live = new Set();
  T3.tune = function (id) {
    live.add(id);
    const t = window.__T3_TUNE && window.__T3_TUNE[id];
    return { shift: t && Number.isFinite(+t.shift) ? +t.shift : 0, ease: t && t.ease ? String(t.ease) : null };
  };
  T3.at = function (id, f, f0, dur, ease) {
    const t = T3.tune(id);
    if (!T3.EZ || typeof T3.EZ.at !== 'function') throw new Error('T3.at: load lib/motion/ez.js first');
    return T3.EZ.at(f - t.shift, f0, dur, t.ease || ease || 'snap');
  };
  function easeTable() {
    const E = T3.EZ, out = {};
    if (!E || !Array.isArray(E.names)) return out;
    for (const n of E.names) {
      try { const g = E.get(n), row = []; for (let i = 0; i <= 24; i++) row.push(Math.round(g(i / 24) * 1000) / 1000); out[n] = row; } catch (e) { /* not a curve */ }
    }
    return out;
  }
  T3.partsInfo = function () {
    return { parts: [...parts.values()].map((p) => ({ id: p.id, group: p.group, name: p.name, seg: p.seg, dom: p.els.length > 0 })), keys, live: [...live], eases: easeTable() };
  };
  T3.partEls = function (groups) {
    const want = new Set(groups || []), out = [];
    for (const p of parts.values()) if (want.has(p.group)) out.push(...p.els);
    return out;
  };
})();
