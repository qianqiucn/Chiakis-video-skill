/* lib/mgcut.js — MG 转场 T3.mg：库里「直接叠用」的 PNG 序列对齐切点播放，加三种自己画的换版（横带、竖栏、小形长成开口）。
 *
 * 做什么
 *   T3.mg.seq(layer, o)          素材库里直接叠用的件（002 003 006 007 009 011 013 015 023 027）拆成带透明的 PNG 后，
 *                                按切点对齐播放，范围外自动 display:none（库里的序列到头会停在最后一格，不会自己消失）
 *   T3.mg.band(ctx, f, o)        横带截住旧字 → 黑底小题签 → 色面从画底往上爬（先每格约 2 px，再 p3in 加速）把旧版整个推走
 *   T3.mg.columns(ctx, f, cols, o) 几根竖栏冲进来（旧景还在缝里）→ 合缝 → 带标题停读 → 再冲走
 *   T3.mg.aperture(ctx, f, o)    小形（六边形 / 圆 / 星 / 多边形）一路长成开口，里面是下一页
 *   T3.mg.match(inDist, inN, outN)  一件东西穿过切点：进段 p3in 加速、出段 p4out 减速，算出口段路程让切点两边每格同速
 *   T3.mg.sweep(f, o)            上面的位置函数（要自己画别的件时用）
 *   T3.mg.register(kind, id, o, meta)  在 init() 里登记：T3.part（组「开口换版」）+ T3.motionProbe；画的函数自己查 T3.partOff(o.id)
 *
 * 画布约定：ctx 是一张 1920×1080 的透明画布（放在 z −9 或 z 20，见下）；这里的函数只画不清，调用者每帧先 clearRect。
 * 所有数都是帧号 f（影片绝对格，T3.frame(t)）的纯函数；尺寸写设计像素，不碰 T3.RS（2K 由工程的 rs2k 垫片放大）。
 * 动作进度走 T3.at(id + '.xxx', …)，审片室能挪帧、换曲线。快的几格包 T3.blur.shutter（有 T3.blur 才包，没有就直画）。
 *
 *   名牌、角签、读数留着、只换后面的 3D → 换景层 z −9；连平面层一起换（换章、换世界、进下一段）→ z 20。
 *   她在 z 5.5：甲镜有她、乙镜没有时，z −9 挡不住她，放 z 20。
 *   盖要盖到画边：竖栏必须横向盖满 0–1920、竖向画到 0–1080，否则底图换的那一格从边上露出来（columns 会报错）。
 *   每个 plan(o) 都给出 swapAt：底图（镜头表）该在哪一格换。
 *
 *   · 图形接上一镜的方向和快慢；图形快时镜头慢，图形慢时镜头别停。
 *   · 不从零起步（横带先每格爬 2 px）；不刹到零（竖栏收尾 214 → 119 → 60 → 0，新标题落定后还漂 14、9、7、7 px）。
 *   · 进出两段要连上：用 T3.mg.match；竖栏「冲进来 p4out + 冲走 p3in」靠两段在切点两侧重叠，合拢那几格里仍在挪。
 *
 * 用哪几拍：甲（盖住）和乙（揭开）都是 0 拍转场——盖满那一格踩拍就别在紧接着又来一次同样重的亮；
 *           要藏就先盖满、让揭开那一格踩拍；要搬读位就在旧字被截住那一格踩拍，新字可在拍前就露头。
 * 哪些镜适合：横带 = 标题从中间搬到一侧、换栏目；竖栏 = 换标题同时换景（新标题怕读不清、两章颜色相反）；
 *             开口 = 从平面页进下一页、要让人看见「下一页已经开始了」。画面里有人正在做一个动作要看完时都不用。
 *
 *   · 竖栏（trans-02）：原片次序是合拢前两格就换底、缝里先漏出新景；「盖满再换」（seam:'closed'，默认）是安全的改编，
 *     照原片做用 seam:'open'（缝不合死，plan().swapAt = 切点 − 2）。
 *   · 横带（trans-01）：旧字先变色、往两边撤；色面上沿起步每格 0–2 px，后面 4 8 12 20 33 47 111（最后几格不是匀着加速）；
 *     小题签和两侧图带随色面一起往上走。
 *   · 开口：六边形边长倍数约 1.8、1.7、1.5、1.4、1.36，默认 radii 照它生成。
 *   · 25 fps 的库件格对格放进 24 fps 不重采样；30 fps 的件（022 137 139）要先按 24 fps 重出，再放进来。
 *   · 002 的切口格是 11（全不透明的是第 10、11 格）；PNG 文件名从 f001 起，render(10) 取到 f011.png。
 *
 */
(function () {
  'use strict';
  const T3 = window.T3, W = 1920, H = 1080, GROUP = '开口换版';
  if (!T3) throw new Error('lib/mgcut.js: engine.js is not loaded: load it first');
  const err = (m) => new Error('lib/mgcut.js: ' + m);
  const need = () => { if (!T3.EZ) throw err('load gsap + lib/motion/ez.js first (T3.EZ)'); };
  const at = (id, f, f0, dur, ease) => { need(); return T3.at ? T3.at(id, f, f0, dur, ease) : T3.EZ.at(f, f0, dur, ease); };
  const off = (id) => !!(id && T3.partOff && T3.partOff(id));
  const mg = (T3.mg = {});

  // ---- 速度相接 ----------------------------------------------------------------------------------------------
  const slope = (ease, end) => { need(); const e = T3.EZ.get(ease), h = 1e-5; return end ? (e(1) - e(1 - h)) / h : (e(h) - e(0)) / h; };
  /** 进段 inDist 走 inN 格（inEase，默认 p3in）、出段走 outN 格（outEase，默认 p4out）：返回出段路程，使切点两侧每格同速。
   *  p3in 末端斜率 4、p4out 起端斜率 5 → outDist = inDist·4·outN / (5·inN)；斜率用 T3.EZ 现算，换曲线也对。 */
  mg.match = (inDist, inN, outN, o) => { o = o || {}; return inDist * slope(o.inEase || 'p3in', true) * outN / (inN * slope(o.outEase || 'p4out', false)); };
  /** 沿路径的位置：切点前 inN 格 inEase 走 inDist，切点后 outN 格 outEase 再走 outDist（默认 match 的值）。o: { cut, inDist, inN, outN, outDist?, inEase?, outEase?, creep（默认 2 px/格，起步和收尾都不为 0）, id? }。
   *  横带和竖栏自己的曲线（起步每格爬 creep、p4out 冲进、两段重叠的 p3in 冲走）不调它；sweep / match 给「一件东西穿过切点」的自画件（斜条、放射线、被甩过去的字带）用。 */
  mg.sweep = (f, o) => {
    const id = o.id || 'cut.sweep', outD = o.outDist != null ? o.outDist : mg.match(o.inDist, o.inN, o.outN, o), cr = o.creep == null ? 2 : o.creep;
    const p = f < o.cut ? o.inDist * at(id + '.in', f, o.cut - o.inN, o.inN, o.inEase || 'p3in') : o.inDist + outD * at(id + '.out', f, o.cut, o.outN, o.outEase || 'p4out');
    return p + cr * Math.max(0, Math.min(f, o.cut + o.outN) - (o.cut - o.inN));          // creep：整段每格再均匀走 cr px，起步不从零、收尾不刹到零；切点两侧同加，速度仍相接
  };

  // ---- 序列 ---------------------------------------------------------------------------------------------------
  /** 影片第 f 格对应序列第几格（0 起）；不在范围内 −1。at = 切点（影片格），cut = 序列里的切口格（002 是 11）。 */
  mg.seqIndex = (f, o) => { const m = f - (o.at - o.cut); return m >= 0 && m < o.count ? m : -1; };
  /** o: { dir:'assets/trans/dot002', count:25, cut:11, at:切点, ext:'png', blend:'normal', id, name, seg, opacity, filter }；返回 { canvas, render(f), index(f) } */
  mg.seq = (layer, o) => {
    if (!T3.sequence) throw err('T3.mg.seq needs lib/sequence.js (load it after engine.js)');
    for (const k of ['dir', 'count', 'cut', 'at']) if (o[k] == null) throw err(`T3.mg.seq: option "${k}" is missing`);
    const s = T3.sequence(layer, Object.assign({ ext: 'png', blend: 'normal' }, o)); s.canvas.style.display = 'none';
    if (o.id && T3.part) T3.part(o.id, { group: GROUP, name: o.name || '转场序列', seg: o.seg, el: s.canvas });
    return { canvas: s.canvas, index: (f) => mg.seqIndex(f, o),
      render(f) { const m = mg.seqIndex(f, o), hide = m < 0 || off(o.id); s.canvas.style.display = hide ? 'none' : 'block'; if (!hide) s.render(m); return hide ? -1 : m; } };
  };

  // ---- 登记 ---------------------------------------------------------------------------------------------------
  /** kind: 'band' | 'columns' | 'aperture'；o 是同一份选项（要有 cut、id）；meta: { name, seg, el, does, role } */
  mg.register = (kind, id, o, meta) => {
    meta = meta || {}; const k = mg[kind]; if (!k || !k.plan) throw err(`T3.mg.register: unknown kind "${kind}"`);
    o = Object.assign({}, o, { id }); const p = k.plan(o, meta.cols);
    if (T3.part) T3.part(id, { group: GROUP, name: meta.name || kind, seg: meta.seg, el: meta.el });
    if (T3.motionProbe) T3.motionProbe(id, p.f0, p.f1, (f) => k.pose(f, o, meta.cols), { kind: 'transition', seg: meta.seg || id, part: id, name: meta.name || kind,
      does: meta.does || { band: '横带推走旧版', columns: '竖栏冲进、合缝读标题、冲走', aperture: '小形长成开口' }[kind], role: meta.role || '交接' });
    return id;
  };

  const shutterDraw = (ctx, f, fast, draw) => { if (T3.blur && T3.blur.shutter) T3.blur.shutter(ctx, f, draw, { samples: fast ? 5 : 1 }); else draw(ctx, f); };

  // ---- 竖栏 ---------------------------------------------------------------------------------------------------
  const cd = (o) => Object.assign({ cut: 0, dir: 'right', inDur: 14, outDur: 6, inEase: 'p4out', outEase: 'p3in', exit: W + 400, drift: 5, driftFrom: -10, shut: [-1, 2], seam: 'closed', id: 'cut_cols', deco: true, shutter: true, titleAt: -1 }, o);
  const driftAt = (f, o) => (o.dir === 'left' ? 1 : -1) * o.drift * Math.max(0, Math.min(f - (o.cut + o.driftFrom), 40));   // 全体栏共用一个钟：停住后的位置整体往前漂，栏缝不会漂开
  function checkCover(cols, o) {                                   // 停住时：栏缝不留洞（合缝那几格由 shut 补上），外沿带着漂移也要盖到画边
    const s = cols.slice().sort((a, b) => a.x - b.x); let cur = 0;
    for (const c of s) { if (c.x > cur + 0.5) throw err(`T3.mg.columns: no column covers x ${cur.toFixed(0)}–${c.x.toFixed(0)} when they rest: cover the frame (0–1920) or the base shows through at the cut`); cur = Math.max(cur, c.x + c.w); }
    const lo = s[0], hi = s[s.length - 1], l = lo.x + driftAt(o.cut + lo.out, o), r = hi.x + hi.w + driftAt(o.cut + hi.out, o);
    if (l > 0.5 || r < W - 0.5) throw err(`T3.mg.columns: with drift ${o.drift} px/frame the outer edges end at x ${l.toFixed(0)} and ${r.toFixed(0)}: they must still cover 0–1920 (widen the end columns)`);
  }
  const colLeft = (c, f, o) => {                                   // S 起点（画外）→ 停住的 x → E 冲走的终点；在影片格 f
    const S = o.dir === 'left' ? -c.w : W, E = c.x + (o.dir === 'left' ? o.exit : -o.exit);
    const a = at(o.id + '.in', f, o.cut + c.in0, o.inDur, o.inEase), b = at(o.id + '.out', f, o.cut + c.out, o.outDur, o.outEase);
    return S + (c.x - S) * a + (E - c.x) * b + (o.drift ? driftAt(f, o) - driftAt(o.cut + c.in0, o) * (1 - a) : 0);
  };
  function decoDraw(x, c, L) {
    x.fillStyle = 'rgba(240,235,215,.8)'; x.fillRect(L + c.w - 60, 300, 14, 3); x.fillRect(L + c.w - 54, 294, 3, 14); x.fillRect(L + 24, 880, 60, 3);
  }
  /** cols: [{ c 颜色, x 停住（漂移前）的左沿, w, in0 起步格（相对切点，负）, out 开始冲走的格, deco?(x, col, L, f) }]
   *  o: { cut, id, dir:'right'|'left'（从哪边进）, inDur 14, outDur 6, inEase 'p4out', outEase 'p3in', exit（冲走路程，默认 2320）,
   *       seam:'closed'（盖满再换：shut 范围内把栏缝合死，底图在切点换）|'open'（原片次序：缝不合死，底图在切点 −2 换）,
   *       shut:[−1, 2]（相对切点，合缝的格范围）, deco:true, shutter:true,
   *       title: { lines:['…'], x, y, lineH:80, font, fill, dx:40, dxDur:12 } | function(ctx, f, dx)（新标题，从 titleAt 起画到栏走净）, titleAt:−1 } */
  mg.columns = (ctx, f, cols, o) => {
    o = cd(o); if (off(o.id)) return false; checkCover(cols, o);
    const p = mg.columns.plan(o, cols); if (f < p.f0 || f > p.f1) return false;
    const L = (c, ff) => colLeft(c, ff, o), sorted = cols.slice().sort((a, b) => a.x - b.x);
    const drawAll = (x, ff) => {
      const g = ff - o.cut, shut = o.seam === 'closed' && g >= o.shut[0] && g < o.shut[1];
      sorted.forEach((c, i) => {
        if (ff <= o.cut + c.in0 || ff > o.cut + c.out + o.outDur + 1) return;
        const l = L(c, ff), n = sorted[i + 1], r = shut && n ? L(n, ff) + 1 : l + c.w;
        x.fillStyle = c.c; x.fillRect(l, 0, r - l, H);
        if (c.deco) c.deco(x, c, l, ff); else if (o.deco && c.w >= 120) decoDraw(x, c, l);
      });
    };
    let fast = false; for (const c of cols) if (Math.abs(L(c, f) - L(c, f - 1)) > 12) fast = true;
    if (o.shutter) shutterDraw(ctx, f, fast, drawAll); else drawAll(ctx, f);
    if (o.title && f >= o.cut + o.titleAt) {
      const t = o.title, dx = (t.dx == null ? 40 : t.dx) * at(o.id + '.title', f, o.cut + o.titleAt, t.dxDur || 12, 'p4out');
      if (typeof t === 'function') t(ctx, f, dx);
      else { ctx.save(); ctx.fillStyle = t.fill || '#efe8d2'; ctx.font = t.font || '700 88px "Segoe UI", sans-serif'; t.lines.forEach((s, i) => ctx.fillText(s, t.x + dx, t.y + i * (t.lineH || 80))); ctx.restore(); }
    }
    return true;
  };
  /** 各关键格（影片绝对格）：f0 第一格有东西、f1 最后一格、swapAt 底图该在哪一格换、shut 合缝范围 */
  mg.columns.plan = (o, cols) => {
    o = cd(o); cols = cols || o.cols; if (!cols) throw err('T3.mg.columns.plan needs the cols array');
    return { f0: o.cut + Math.min(...cols.map((c) => c.in0)) + 1, f1: o.cut + Math.max(...cols.map((c) => c.out)) + o.outDur + 1, swapAt: o.cut - (o.seam === 'open' ? 2 : 0),
      shut: o.seam === 'closed' ? [o.cut + o.shut[0], o.cut + o.shut[1]] : null };
  };
  mg.columns.pose = (f, o, cols) => { o = cd(o); cols = cols || o.cols; return { x: Math.min(...cols.map((c) => colLeft(c, f, o))), y: 0 }; };
  mg.columns.left = (c, f, o) => colLeft(c, f, cd(o));

  // ---- 横带 ---------------------------------------------------------------------------------------------------
  const bd = (o) => Object.assign({ cut: 0, id: 'cut_band', lineAt: -23, darkAt: -22, riseAt: -19, riseN: 20, creep: 2, over: 40, tail: 1, sliver: 10, dark: '#0b0b0e', face: '#6f8fa0',
    line: { y: 492, h1: 28, h2: 132, c1: '#2b2f36', c2: '#efe8d2' }, ease: 'p3in', shutter: true }, o);
  const bandEdge = (f, o) => {                                       // 色面上沿的 y（H = 还在画底）
    const k = f - (o.cut + o.riseAt); if (k <= 0) return H;
    const D = H + o.over - o.creep * o.riseN, e = at(o.id + '.rise', f, o.cut + o.riseAt, o.riseN, o.ease);
    return H - o.creep * Math.min(k, o.riseN) - D * e;
  };
  /** o: { cut, id, line:{ y, h1, h2, c1, c2 }（切点 −23 那一格的双色横带）, dark（−22 起的底色）, tag: function(ctx, dy, f) | { text, x, y, font, fill }（小题签，随色面往上走 dy）,
   *       side: function(ctx, dy, f)（两侧图带等，同样往上走）, face: 颜色 | function(ctx, yTop, f)（色面里画什么；放下一镜「后面几秒」的画面、提亮一点，画在 yTop 以下已裁好）,
   *       lip: 色面只画上沿这么厚（其余透明、露出底图；默认整面）, riseAt −19, riseN 20, creep 2（起步每格爬多少 px）, over 40, tail 1 + sliver 10（走净后在画底留一条薄片的格数和厚）, shutter:true }
   *  旧字的变色和往两边撤（−25 起 1–2 格）由调用者画。 */
  mg.band = (ctx, f, o) => {
    o = bd(o); if (off(o.id)) return false; const p = mg.band.plan(o); if (f < p.f0 || f > p.f1) return false;
    const g = f - o.cut, ln = o.line;
    if (g !== o.lineAt && g < o.darkAt) return false;
    if (g === o.lineAt) { ctx.fillStyle = ln.c1; ctx.fillRect(0, ln.y, W, ln.h1); ctx.fillStyle = ln.c2; ctx.fillRect(0, ln.y + ln.h1, W, ln.h2); return true; }
    const draw = (x, ff) => {
      const y = bandEdge(ff, o), dy = y - H;
      if (ff >= p.riseEnd) { if (ff < p.riseEnd + o.tail) { x.fillStyle = typeof o.face === 'string' ? o.face : '#000'; x.fillRect(0, H - o.sliver, W, o.sliver); } return; }
      const top = Math.max(0, y);
      x.fillStyle = o.dark; x.fillRect(0, 0, W, o.lip == null ? H : Math.max(0, top));   // 没有 lip 时黑底铺满整幅：只铺到色面上沿会在接缝透出 1 px 底图
      if (o.side) o.side(x, dy, ff);
      const t = o.tag; if (typeof t === 'function') t(x, dy, ff); else if (t) { x.fillStyle = t.fill || '#efe8d2'; x.font = t.font || '700 34px "Segoe UI", sans-serif'; x.fillText(t.text, t.x, t.y + dy); }
      const lipH = o.lip == null ? H : o.lip;
      x.save(); x.beginPath(); x.rect(0, top, W, Math.min(lipH, H - top)); x.clip();
      if (typeof o.face === 'function') o.face(x, y, ff); else { x.fillStyle = o.face; x.fillRect(0, top, W, H - top); }
      x.restore();
    };
    const fast = bandEdge(f - 1, o) - bandEdge(f, o) > 12;
    if (o.shutter) shutterDraw(ctx, f, fast, draw); else draw(ctx, f);
    return true;
  };
  mg.band.plan = (o) => { o = bd(o); const re = o.cut + o.riseAt + o.riseN; return { f0: o.cut + o.lineAt, f1: re + o.tail - 1, riseEnd: re, swapAt: o.cut + o.darkAt, rise0: o.cut + o.riseAt }; };
  mg.band.pose = (f, o) => ({ y: bandEdge(f, bd(o)) });
  mg.band.edge = (f, o) => bandEdge(f, bd(o));

  // ---- 开口 ---------------------------------------------------------------------------------------------------
  /** 半径一格一格乘一个越来越小的倍数：grow(97, [1.81, 1.67, 1.53, 1.42, 1.36]) → [97, 176, 294, 451, 641, 872] */
  mg.grow = (r0, ratios) => { const o = [r0]; for (const k of ratios) o.push(o[o.length - 1] * k); return o; };
  const RATIOS = [1.81, 1.67, 1.53, 1.42, 1.36, 1.3, 1.25, 1.22, 1.2, 1.2, 1.2, 1.2];
  const far = (cx, cy) => Math.max(Math.hypot(cx, cy), Math.hypot(W - cx, cy), Math.hypot(cx, H - cy), Math.hypot(W - cx, H - cy));
  /** 形状每单位半径的内切半径（心到最近一条边的距离）：圆 1、六边形 0.866、五边形 0.809、星 = 到内凹边的距离。「盖满」按它算，不按顶点的外接圆算 */
  const coverUnit = (shape, o) => {
    const p = mg.shapePoints(shape, 0, 0, 1, o); if (!p) return 1; let m = Infinity;
    for (let i = 0; i < p.length; i++) {
      const a = p[i], b = p[(i + 1) % p.length], dx = b[0] - a[0], dy = b[1] - a[1], k = Math.max(0, Math.min(1, -(a[0] * dx + a[1] * dy) / (dx * dx + dy * dy)));
      m = Math.min(m, Math.hypot(a[0] + dx * k, a[1] + dy * k));
    }
    return m;
  };
  mg.coverUnit = (shape, o) => coverUnit(shape, o);
  const ad = (o) => {
    o = Object.assign({ cut: 0, shape: 'hex', cx: W / 2, cy: H / 2, start: -6, inner: 0.5, id: 'cut_aperture', shutter: true, points: 5, innerRatio: 0.45, sides: 5, rot: 0,
      rings: [[1, '#17161b'], [0.74, '#f2602f']] }, o);
    if (!o.radii) {                                                  // 第 0 格半径 0，往后照实测倍数长，直到里圈盖住最远的角
      const r = [0].concat(mg.grow(97, RATIOS.slice(0, 5))), F = far(o.cx, o.cy); let i = 5;
      const cv = coverUnit(o.shape, o); while (r[r.length - 1] * o.inner * cv < F && i < 60) { r.push(r[r.length - 1] * RATIOS[Math.min(i++, RATIOS.length - 1)]); }
      r.push(r[r.length - 1] * RATIOS[Math.min(i, RATIOS.length - 1)]);       // 再多长一格：快门取的前半格子样半径也要盖满，最后一格才不露环
      o.radii = r;
    }
    return o;
  };
  /** 影片第 f 格的外圈半径（可以是小数格，快门用）；相邻两项之间取几何插值（0 起的第一段线性） */
  const radiusAt = (f, o) => {
    const x = f - (o.cut + o.start), R = o.radii; if (x <= 0) return 0; if (x >= R.length - 1) return R[R.length - 1];
    const i = Math.floor(x), k = x - i, a = R[i], b = R[i + 1]; return a > 0 ? a * Math.pow(b / a, k) : b * k;
  };
  /** 形状顶点（设计像素）；圆返回 null。shape: 'hex' | 'circle' | 'star' | 'poly'；star 用 points、innerRatio，poly 用 sides，rot 度 */
  mg.shapePoints = (shape, cx, cy, r, o) => {
    o = o || {}; const rot = (o.rot || 0) * Math.PI / 180, pts = [];
    if (shape === 'circle') return null;
    if (shape === 'hex') { for (let i = 0; i < 6; i++) { const a = rot + i * Math.PI / 3; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } return pts; }
    if (shape === 'star') { const n = o.points || 5, ir = o.innerRatio == null ? 0.45 : o.innerRatio; for (let i = 0; i < 2 * n; i++) { const a = rot - Math.PI / 2 + i * Math.PI / n, q = i % 2 ? r * ir : r; pts.push([cx + q * Math.cos(a), cy + q * Math.sin(a)]); } return pts; }
    if (shape === 'poly') { const n = o.sides || 5; if (n < 3) throw err('T3.mg.aperture: poly needs sides >= 3'); for (let i = 0; i < n; i++) { const a = rot - Math.PI / 2 + i * 2 * Math.PI / n; pts.push([cx + r * Math.cos(a), cy + r * Math.sin(a)]); } return pts; }
    throw err(`T3.mg.aperture: shape is hex | circle | star | poly, not "${shape}"`);
  };
  function shapePath(x, shape, cx, cy, r, o) {
    x.beginPath(); const p = mg.shapePoints(shape, cx, cy, r, o);
    if (!p) { x.arc(cx, cy, r, 0, Math.PI * 2); return; }
    p.forEach((q, i) => x[i ? 'lineTo' : 'moveTo'](q[0], q[1])); x.closePath();
  }
  /** o: { cut, shape, cx, cy（开口的心：画面上本来就有的小件，一个点、一颗星、一枚图标）, radii（不写 = 照默认倍数长到盖满）, start −6（半径第 0 项在切点前第几格）,
   *       rings:[[倍数, 颜色]…]（外圈压住旧版、中圈是下一页主色；默认黑、橙）, inner 0.5（里圈的倍数，里面露 src）, src: 画布 | 图 | function(ctx, f)（下一页；先自己调序列的 render 再传 .canvas）,
   *       points / innerRatio / sides / rot, shutter:true（半径每格走得多就取 5 个子格） }
   *  里圈盖住最远的角以后才把底图换掉（plan().swapAt），不然最后一格会跳。甲尾要多渲 8 格左右（洞外旧画还在）。 */
  mg.aperture = (ctx, f, o) => {
    o = ad(o); if (off(o.id)) return false; const p = mg.aperture.plan(o); if (f < p.f0 || f > p.f1) return false;
    const draw = (x, ff) => {
      const r = radiusAt(ff, o); if (r <= 0) return;
      for (const [k, c] of o.rings) { shapePath(x, o.shape, o.cx, o.cy, r * k, o); x.fillStyle = c; x.fill(); }
      if (o.src) { x.save(); shapePath(x, o.shape, o.cx, o.cy, r * o.inner, o); x.clip(); if (typeof o.src === 'function') o.src(x, ff); else x.drawImage(o.src, 0, 0, W, H); x.restore(); }
    };
    const fast = radiusAt(f, o) - radiusAt(f - 1, o) > 60;
    if (o.shutter) shutterDraw(ctx, f, fast, draw); else draw(ctx, f);
    return true;
  };
  mg.aperture.plan = (o) => {
    o = ad(o); const F = far(o.cx, o.cy), cv = coverUnit(o.shape, o); let full = o.radii.length - 1;
    for (let i = 0; i < o.radii.length; i++) if (o.radii[i] * o.inner * cv >= F) { full = i; break; }
    if (o.radii[o.radii.length - 1] * o.inner * cv < F) throw err(`T3.mg.aperture: the last radius ${o.radii[o.radii.length - 1].toFixed(0)} × inner ${o.inner} × shape cover ${cv.toFixed(3)} does not reach the far corner (${F.toFixed(0)} px): the inner shape never covers the frame`);
    const f0 = o.cut + o.start + 1; return { f0, f1: o.cut + o.start + o.radii.length - 1, swapAt: o.cut + o.start + full, far: F, full };
  };
  mg.aperture.pose = (f, o) => ({ s: radiusAt(f, ad(o)) });
  mg.aperture.radius = (f, o) => radiusAt(f, ad(o));
  mg.aperture.radii = (o) => ad(o).radii;
})();
