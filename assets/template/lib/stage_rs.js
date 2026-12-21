/* lib/stage_rs.js — 给 3D 库（film3d、card3d、project3d、relief3d、three_post）
 * 提供它们要的 T3.RS、T3.rs、T3.baseTransform、T3.stageCanvas。
 *
 * engine.js 没有渲染倍率：页面一律 1920×1080 出帧，2K 靠截图放大。所以这里 RS 固定为 1，
 * 函数照旧版 engine.js 原样写（旧版第 160–178 行），只是倍率恒为 1。engine.js 已有这些名字时不覆盖。
 * 用法：在 engine.js 之后、任何 3D 库之前加载 <script src="lib/stage_rs.js"></script>。
 */
(function () {
  'use strict';
  const T3 = window.T3;
  if (!T3) throw new Error('lib/stage_rs.js: engine.js is not loaded: load it first');
  if (T3.RS == null) Object.defineProperty(T3, 'RS', { value: 1, writable: false, configurable: false, enumerable: true });
  const RS = T3.RS;
  if (!T3.rs) T3.rs = (px) => px * RS;

  //   原来自己放大到 2560，各段里写 setTransform(1,0,0,1,0,0) 回「单位矩阵」就丢了倍率，整幅缩到左上角四分之三。
  const SHIM = (window.__RS2K || 1) > 1, managed = (c) => SHIM && c && c.hasAttribute && c.hasAttribute('data-rs2k');
  if (!T3.baseTransform) T3.baseTransform = function (ctx) {
    if (ctx) { const k = managed(ctx.canvas) ? 1 : RS; ctx.setTransform(k, 0, 0, k, 0, 0); }
    return ctx;
  };
  if (!T3.stageCanvas) T3.stageCanvas = function ({ w = 1920, h = 1080, parent = null, z = null } = {}) {
    const canvas = document.createElement('canvas');
    const style = { position: 'absolute', left: 0, top: 0, width: w + 'px', height: h + 'px' };
    if (z != null) style.zIndex = z;
    Object.assign(canvas.style, style);
    const own = SHIM && w === 1920 && h === 1080 ? 1 : RS;
    canvas.width = Math.max(1, Math.round(w * own));
    canvas.height = Math.max(1, Math.round(h * own));
    if (parent) parent.appendChild(canvas);
    const ctx = canvas.getContext('2d');
    if (ctx) T3.baseTransform(ctx);
    return { canvas, ctx, rs: RS };
  };
})();
