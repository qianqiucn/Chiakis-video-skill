/* lib/rs2k.js — 集中式像素比垫片：让整片页面里所有 1920×1080 的画布在 2K 出片时真有 2560×1440 个像素。各段代码一行不改。
 *
 * 为什么要它：render_fast --2k 是 Page.captureScreenshot 的 clip.scale = 4/3：DOM、文字、CSS 会按 4/3 重新栅格化（清楚），
 * 但 <canvas> 的像素是页面里建好的 1920×1080，被放大 4/3（发虚）。截图放大的过程页面读不到（devicePixelRatio 仍是 1），
 * 所以倍率由网址参数告诉页面：?rs=1.3333（或 ?rs=2k）。出片命令 `cut.py master` 自动带上（自己调 render_fast.mjs 时写 --2k --query "&rs=1.3333"）。没有这个参数 = 倍率 1，
 * 本文件什么都不装，页面行为和没有它时逐字节一样。
 *
 * 做了什么（RS > 1 时；只管「宽高被设成恰好 1920×1080」的画布，别的尺寸的画布——遮罩、分析用的小画布——保持原样）：
 *   1. HTMLCanvasElement.width / height：getter 一直返回逻辑值（1920 / 1080，各段照读），setter 把背后的像素设成逻辑值 × RS。
 *   2. getContext('2d')：拿到的上下文预先 scale(RS, RS)；willReadFrequently 的上下文（分析用）不放大。
 *      画布每次被重设尺寸（上下文被浏览器重置）后，垫片自动再补一次 scale。
 *   3. setTransform / resetTransform：各段常写 setTransform(1,0,0,1,0,0) 回到「单位矩阵」，垫片把它换成带 RS 的基矩阵，坐标系仍是 1920×1080。
 *   4. drawImage：来源是放大过的画布时——3 参写法补上逻辑宽高（否则按背后像素画大了 RS 倍）；9 参写法的取源矩形乘 RS。
 *   5. getImageData / putImageData：落在放大过的画布上时按逻辑尺寸读写（中间过一张原尺寸画布缩放），写进去的像素是 1080 的精度。
 *      当前有裁剪路径（clip）时 putImageData 会被裁住，和原生不同；在整幅画布上读像素又慢，分析还是用小画布。
 *   6. 三维画布（webgl / webgl2 / webgpu）不代管，保持库自己设的尺寸：没认 T3.RS 的库在 2K 里是 1080 放大的，位置和大小对；
 *      认 T3.RS 的库（setPixelRatio(T3.RS) 或 setSize(1920*T3.RS, …)）是真 2K。
 * T3.RS / T3.rs(px)：这里补上（engine.js 没有倍率），读过 ?rs= 的值。页面里嵌的 iframe 要把同一个 ?rs= 传过去。
 * 加载位置：engine.js 之后、stage_rs.js 和各段之前。模板 index.html 默认加载。
 */
(function () {
  'use strict';
  const T3 = window.T3;
  const m = /(?:^|[?&])rs=([^&]*)/.exec(location.search);
  let RS = 1;
  if (m) { const v = m[1] === '2k' ? 4 / 3 : parseFloat(m[1]); if (v >= 1 && v <= 4) RS = Math.round(v * 1920) / 1920; }
  if (T3 && T3.RS == null) { Object.defineProperty(T3, 'RS', { value: RS, writable: false, configurable: false, enumerable: true }); T3.rs = (px) => px * RS; }
  window.__RS2K = RS;
  if (RS === 1) return;

  const W0 = 1920, H0 = 1080;
  const cProto = HTMLCanvasElement.prototype, xProto = CanvasRenderingContext2D.prototype;
  const dW = Object.getOwnPropertyDescriptor(cProto, 'width'), dH = Object.getOwnPropertyDescriptor(cProto, 'height');
  const gc = cProto.getContext, nSet = xProto.setTransform, nReset = xProto.resetTransform, nDraw = xProto.drawImage;   // 原生方法先存好（基矩阵必须用原生的 setTransform，不能走下面包过的）
  const css = document.createElement('style'); css.textContent = ':where(canvas[data-rs2k]) { width: 1920px; height: 1080px; }'; document.head.appendChild(css);   // :where = 优先级 0，各段自己写的宽高照旧生效
  const st = new WeakMap();                       // canvas → { lw, lh, on, ctx }
  const S = (c) => { let s = st.get(c); if (!s) { s = { lw: dW.get.call(c), lh: dH.get.call(c), on: false, ctx: null }; st.set(c, s); } return s; };

  function apply(c, s) {                          // 按逻辑尺寸定背后像素；放大过的上下文补基矩阵
    const on = s.lw === W0 && s.lh === H0 && !s.noScale;
    s.on = on;
    dW.set.call(c, on ? Math.round(s.lw * RS) : s.lw); dH.set.call(c, on ? Math.round(s.lh * RS) : s.lh);
    if (on !== !!s.tag) { s.tag = on; if (on) c.setAttribute('data-rs2k', ''); else c.removeAttribute('data-rs2k'); }   // 没写 CSS 宽高的画布，显示大小跟着背后像素走，会大 4/3：用下面的样式钉回 1920×1080
    if (on && s.ctx) nSet.call(s.ctx, RS, 0, 0, RS, 0, 0);
  }
  Object.defineProperty(cProto, 'width', { configurable: true, enumerable: true, get() { return S(this).lw; }, set(v) { const s = S(this); s.lw = Math.max(0, Math.floor(+v) || 0); apply(this, s); } });
  Object.defineProperty(cProto, 'height', { configurable: true, enumerable: true, get() { return S(this).lh; }, set(v) { const s = S(this); s.lh = Math.max(0, Math.floor(+v) || 0); apply(this, s); } });
  cProto.getContext = function (type, opts) {
    if (/^(webgl2?|experimental-webgl|webgpu)$/.test(type)) { const s = S(this); if (!s.noScale) { s.noScale = true; if (s.on) apply(this, s); } return gc.call(this, type, opts); }   // 三维画布不代管：背后像素和 gl.viewport 必须由库自己配成一对，代管会把画面缩成四分之三
    const ctx = gc.call(this, type, opts);
    if (type === '2d' && ctx) {
      const s = S(this);
      if (opts && opts.willReadFrequently && !s.ctx) { s.noScale = true; apply(this, s); }   // 分析用：不放大
      s.ctx = ctx;
      if (s.on) nSet.call(ctx, RS, 0, 0, RS, 0, 0);
    }
    return ctx;
  };

  const on = (c) => { const s = c && st.get(c); return !!(s && s.on); };
  const base = (ctx) => on(ctx.canvas);
  xProto.setTransform = function (a, b, c, d, e, f) {
    if (!base(this)) return nSet.apply(this, arguments);
    if (a && typeof a === 'object') { const M = a; return nSet.call(this, M.a * RS, M.b * RS, M.c * RS, M.d * RS, M.e * RS, M.f * RS); }
    return nSet.call(this, a * RS, b * RS, c * RS, d * RS, e * RS, f * RS);
  };
// getTransform 也要给逻辑矩阵（不带 RS）：各段写 c2.setTransform(c1.getTransform())，不改这里就会多乘一次，字和形大三分之一
  const nGetT = xProto.getTransform;
  xProto.getTransform = function () { const m = nGetT.call(this); return base(this) ? new DOMMatrix([m.a / RS, m.b / RS, m.c / RS, m.d / RS, m.e / RS, m.f / RS]) : m; };
  xProto.resetTransform = function () { return base(this) ? nSet.call(this, RS, 0, 0, RS, 0, 0) : nReset.call(this); };
  xProto.drawImage = function (img, ...a) {
    if (on(img)) {
      const s = st.get(img);
      if (a.length === 2) return nDraw.call(this, img, a[0], a[1], s.lw, s.lh);
      if (a.length === 8) return nDraw.call(this, img, a[0] * RS, a[1] * RS, a[2] * RS, a[3] * RS, a[4], a[5], a[6], a[7]);
    }
    return nDraw.call(this, img, ...a);
  };
  // 读写像素：各段按 1920×1080 的格子算，背后是 2560×1440。中间过一张原尺寸的小画布，缩放由这里做，坐标和张量大小都照逻辑尺寸。
  const nGet = xProto.getImageData, nPut = xProto.putImageData;
  const temp = (w, h) => { const c = document.createElement('canvas'); S(c).noScale = true; c.width = w; c.height = h; return gc.call(c, '2d', { willReadFrequently: true }); };
  xProto.getImageData = function (x, y, w, h, ...r) {
    if (!base(this)) return nGet.call(this, x, y, w, h, ...r);
    const t = temp(w, h); nDraw.call(t, this.canvas, x * RS, y * RS, w * RS, h * RS, 0, 0, w, h); return nGet.call(t, 0, 0, w, h, ...r);
  };
  xProto.putImageData = function (im, x, y, ...r) {
    if (!base(this)) return nPut.call(this, im, x, y, ...r);
    const t = temp(im.width, im.height); nPut.call(t, im, 0, 0);
    const [dx, dy, dw, dh] = r.length === 4 ? r : [0, 0, im.width, im.height];
    this.save(); nSet.call(this, RS, 0, 0, RS, 0, 0);
    this.globalAlpha = 1; this.filter = 'none'; this.shadowColor = 'transparent'; this.globalCompositeOperation = 'source-over';
    this.clearRect(x + dx, y + dy, dw, dh); nDraw.call(this, t.canvas, dx, dy, dw, dh, x + dx, y + dy, dw, dh); this.restore();
  };
})();
