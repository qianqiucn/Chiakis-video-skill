/* lib/motion/light.js — 画面处理：漏光、玻璃砖、彩边、炫光拆件、粒子（2D 画布，逐帧确定）。
 * Library ids: fx.leak, fx.tiles, fx.fringe, fx.anamorphic, fx.motes
 *
 * API（五个函数，同一种写法）：T3.fx.xxx(ctx, f, o) 往 ctx 上画一帧，返回这一帧的数（没画就返回 null）；
 * T3.fx.xxx.at(f, o) 只算数不画，给 T3.motionProbe 和 node 测试用。
 *
 *   T3.fx.leak(ctx, f, o)        漏光：钉在画幅一侧的彩色带。贴画幅。
 *   T3.fx.tiles(ctx, f, o)       玻璃砖：砖缝钉在画幅上，里面的画面错开重画；给主体开一扇不折射的软边窗。贴画幅。
 *   T3.fx.fringe(ctx, f, o)      彩边：只给亮边和断口加红蓝错位；玻璃柱里可以放宽的彩带。贴物件的亮边。
 *   T3.fx.anamorphic(ctx, f, o)  炫光拆件：亮芯、横芒、虚影、彩环、棱彩，各自开关、各自进退。贴光源。
 *   T3.fx.motes(ctx, f, o)       粒子：大小从 1 到约 30 px 连续撒，小的多、大的少，越大越虚；可分主体后面和前面两遍。在空间里。
 *   T3.fx.camPoint(doc, f, p, { offset = 0 })  世界点投到屏幕 { x, y, d }：doc = cam_export.py 导出的那份 json，
 *                                p = Blender 世界坐标（米，Z 朝上），Blender 帧号 = f + offset。炫光的灯、粒子的来处用它现算，不写死。
 *                                整格和 lib/blender_cam.js 一样准；子帧是两格之间按屏幕点直线插，甩镜那种快的差 3 px 以内。
 *   three.js 的粒子在 lib/motion/motes3d.js（T3.three.motes，吃同一份 json）。
 *
 * ---- 五个函数都有的参数 ------------------------------------------------------------------------------------------
 *   amount  总强度，0 = 这一层不画。可以是：数；f => 数；键表 [[帧, 值, 曲线?], …]（曲线名见 T3.EZ，写在到达的那个键上，
 *           默认 sine；键表两头之外保持不动）；或 { a = 1, in: [起帧, 格数, 曲线], out: [起帧, 格数, 曲线] }。
 *           下面写着「曲线」的参数都收这四种写法。要在审片室里试早一点晚一点，写成 f => T3.at('动作名', f, 起帧, 格数, 曲线)。
 *   on      false = 整层关。 part：T3.part 登记过的层名，审片室把那一组关掉时这里也不画。
 *           网址 ?fxoff=leak,tiles 或 ?fxoff=all 也能整层关（截「有／没有」对比用）。
 *   segs    按段换参数：[{ f0, f1, …要改的参数 }, …]，f 落在哪段就用哪段的（f1 不含，可省；都不在就用外面的）。
 *           段与段之间是硬换，放在切镜的那一格。
 *   box     有效画面 [x, y, 宽, 高]，默认整幅 [0, 0, 1920, 1080]；也可以是 f => […]。画幅中途变的片子传当帧的框，
 *           漏光、砖缝就钉在框边上。
 *   seed    随机种子，全部走 T3.rand。
 *   坐标一律 1920×1080 设计像素，画在 ctx 当前的坐标系里：贴画幅的两个（leak、tiles）先回到画布本来的坐标系再调，
 *   不要带着镜头的缩放平移。画布不是这个设计尺寸时传 stage: [宽, 高]。
 *
 * ---- 放在哪一层 ---------------------------------------------------------------------------------------------------
 *   tiles、fringe 要读画面：o.src = 那一镜的画面（序列帧的 <img>，或这一段自己画的画布）；不传就拍一张 ctx 现在的样子。
 *   它们把处理过的部分盖回 ctx，所以 ctx 上要先有那张画面。字、读数放在上面的层，或者最后再画：不进格子，不带彩边。
 *   leak、anamorphic、motes 不读画面，可以画在最外面的透明画布上，用 CSS 混合模式叠：
 *     anamorphic、motes：一张 mixBlendMode 'screen' 的画布；
 *     leak：压色和发光是两遍，要两张画布：pass: 'press' 那张用 'multiply'，pass: 'light' 那张用 'screen'。
 *     直接画在有画面的 ctx 上就不用分（pass 默认 'all'）。
 *   顺序：底片 → 调色 → 印网 → 玻璃砖 → 漏光 → 炫光 → 粒子 → 彩边 → 字。
 *
 * ---- T3.fx.leak ---------------------------------------------------------------------------------------------------
 *   side    'left' | 'right' | 'top' | 'bottom'，默认 left。
 *   mode    'edge'：最靠边压到近黑，往里深青 → 青 → 黄绿 → 散掉。'wash'：同一种颜色、更淡、边缘不压黑。
 *           默认 edge；segs 里换了边又没写 mode 的那一段自动用 wash（原片换边时就是这样，不是照镜像抄）。
 *   palette 'teal'（默认）| 'amber' | 'violet'，或自己给 { press: [[位置 0–1, 颜色], …], light: […], wash: […] }。
 *           press 是乘上去的滤色（白 = 不动），light、wash 是 screen 加上去的光（黑 = 没有）。
 *   width   带宽占画宽（上下两侧是画高）的比例，曲线，默认 edge 0.36、wash 0.42。
 *   press   压色这一遍的强度，曲线，默认 edge 1、wash 0.22。 light：发光这一遍的强度，曲线，默认 edge 0.9、wash 0.8。
 *   fall    沿着边的三段强弱 [头, 中, 尾]，默认 edge [1, 0.85, 0.3]、wash [0.5, 1, 0.8]（左右两侧是上、中、下）。
 *   bow     边界往里鼓多少 px，默认 70；0 = 直的。 breathe：{ amp = 0.1, period = 96, drift = 20, phase = 0 }
 *           亮度慢慢起伏 ±amp、带宽来回 drift px，null 关。
 *   grain   带里的细砂，0–1，默认 0.5，跟漏光一起亮一起退。砂默认钉死不换；grainStep: n = 每 n 格换一张（两种都试）。
 *   用几拍  整镜挂着，按呼吸慢走；进用 4–8 格，或者切镜时直接在；换边放在切镜那一格。
 *   适合    黑白灰或单色的镜头要一点颜色；两镜之间要一样东西牵着。画面已经很彩、要看清的东西正好在那一侧，就不用。
 *
 * ---- T3.fx.tiles --------------------------------------------------------------------------------------------------
 *   src     见上。 cell：[宽, 高]，默认 [128, 120]（横 15 竖 9）；origin：格子从 box 左上角起的偏移，默认 [0, 0]。
 *   repeat  每过一道缝，缝这边的景在那边又出现多少 px：[横, 竖]，默认 [20, 45]。砖里的景不放大不变形，只是每块各挪了一段，
 *           离 anchor 越远挪得越多。 anchor：不挪的那一点，默认 box 正中，写成主体的位置更好。开了窗就从窗边算起：窗边不挪，往外越来越多，窗边不出重影。
 *   disperse 竖缝两旁红绿蓝错开多少 px，默认 9；砖中间没有，越靠竖缝越大，亮的地方出彩虹。0 = 不出彩、快三倍。
 *   seam    砖缝：{ a = 0.8, w = 1, warm = '#ff9a4a', cool = '#58b4ff' }，一条暖一条冷；只在后面亮的地方看得见。null = 不画。
 *   window  不折射的窗：{ x, y, rx, ry, soft = 0.45, open = 1 }，或数组。x、y、rx、ry、open 都收曲线；open 0 = 没有窗，
 *           1 = 全开；soft = 边缘多软（占半径的比例）。主体亮相时开、收尾时合，或者让 x 走开，折射就从另一侧漫回来。
 *           + mask：一张图或画布，有颜色（不透明）的地方不折射，maskBlur = 边缘多软（px，默认 24）。
 *   想要别的玻璃（默认都关，是我们加的，不是原片的样子）：zoom [横, 竖] 小于 1 把砖里的景拉长，像压花玻璃；
 *           lens 把景往砖的左右两边挤；smear 0–1 横向抹开；shift [横, 竖] 每块再随机错开，按格子编号定死，不随帧变。
 *   amount  砖的厚度：0 = 平玻璃什么都看不出，1 = 全折射；往 0 走时砖是「变平」，不是淡出。
 *   用几拍  窗开 12–20 格、合 10–15 格；砖本身整镜不动。
 *   适合    三维大场景转得快，想快而不晕；标题压在上面时给背景一个不用看清的理由。一定给主体开窗，不然主体一直看不清。
 *
 * ---- T3.fx.fringe -------------------------------------------------------------------------------------------------
 *   src     见上。 px：红蓝各错开多少，曲线，默认 2（1–3 是细亮边）。 angle：错开的方向，度，默认 0（左右）；
 *           'radial' = 从 center（默认画心）往外，越靠边越大。
 *   edge    哪里算亮边：{ lo = 0.3, hi = 0.6, gain = 4, grow = 1.6 }，亮度（0–1）低于 lo 的边不加，高于 hi 的全加；
 *           gain 大 = 反差小的边也算，grow = 往外带多宽。在 960×540 的小画布上用滤镜算，不读像素。show: 'mask' 把算出来的亮边画成白的，调的时候看。
 *   hit     撞击的一两格：{ at, px = 14, full = 1, fall = 2 }，或数组。那一格错开 px、整幅都错（full）；下一格就只剩亮边，错开约三分之一，第 fall 格回到平常。
 *   guard   不许动的地方（脸、读数）：[{ x, y, rx, ry, soft = 0.4 }, …]，撞击的整幅错色也绕开它。
 *   cuts    断口：[[x0, y0, x1, y1], …]，沿线一条暖一条冷的 1 px 细线，后面亮才看得见；cutA 强度，默认 0.9。
 *   bands   玻璃柱里的宽彩带：[{ x, y, w, h, ang = 0, a = 0.7 }, …]，几十 px 宽，乘上后面的亮度。
 *   用几拍  亮边整镜挂着；撞击 1 格满、下一格收。
 *   适合    玻璃的亮棱，切块的缝，失焦的亮点，撞击那一格。正文字不加（字在这之后画）。
 *
 * ---- T3.fx.anamorphic ---------------------------------------------------------------------------------------------
 *   x, y    灯在屏幕上的位置，曲线；或 pos: f => ({ x, y })（配 T3.fx.camPoint）。 at：亮起的那一格；out：开始收的那一格（可省）。
 *   scale   整套大小，默认 1。 center：虚影排在「灯 → 这一点 → 对侧」的线上，默认画心；灯离画心太近时线会缩成一点，给 dir（度）定方向。
 *   五件，每件都收 { on, a（强度，曲线）, in, rise, out, fall }；in、out 是相对 at、out 的格数。给 null 或 { on: false } 就关这一件。
 *     core    亮芯   in 0  rise 3 · out 4  fall 18   + r = 46, color, halo（外晕颜色）, keep = 0.35（给底下的黑线留多少；画在透明画布上、或套了 T3.blur.shutter 时底下没有画面，这一项不起作用）, rays = 12
 *     streak  横芒   in 1  rise 2 · out 2  fall 13   + len = 1（占画宽）, thick = 3, color, slant: { a = 0.5, deg = 7, color }（更淡的斜芒，null 关）
 *     ghosts  虚影   in 2  rise 4 · out 0  fall 11   + color, reach（最远离灯多少 px）, list: [{ t, h, w, a }, …]（越远越小越淡）
 *     ring    彩环   in 1  rise 2 · out 0  fall 4    + r = 170, w = 30
 *     chips   棱彩   in 3  rise 6 · out 40 fall 24   + n = 4, drift = [1.9, -0.8]（px/格）, list: [{ x, y, len, w, ang, a }, …]
 *   没给 at 就一直亮着。尘另用 T3.fx.motes，最后走。灯动得快的几格，外面套 T3.blur.shutter，子帧号传进来。
 *   用几拍  芯先亮，横芒、虚影依次错开 1–2 格，约 5 格涨满；收的时候虚影先（约 11 格）、横芒第二（约 14 格）、棱彩留到下一幅。
 *   适合    揭晓、点亮、爆开之前的一下。整幅另一端要够暗，亮才立得住。只为填空的闪光不要用。
 *
 * ---- T3.fx.motes --------------------------------------------------------------------------------------------------
 *   n       颗数，默认 90。 size：[最小, 最大] 直径 px，默认 [1, 30]，连续撒不分档。 falloff：幂律，数越大小点占得越多，默认 1.2；
 *   soft    越大越虚的程度 0–1，默认 1；0 = 全是硬点（平面的圆点）。 sharpTo：多大以下算实，默认 5 px。
 *   wind    风向，度（0 = 右，90 = 下），默认 -60。 spread：±度，默认 22。 speed：[慢, 快] px/格，默认 [1, 7]。
 *   order   'near'：大的近、走得快（空间里飘的灰，默认）；'small'：小的轻、走得快（往外崩的火星）。
 *   trail   拖影长短，1 = 按快门的真实位移（shutter 默认 0.5 格），火星可以给 2–3。 wobble：左右晃 px，默认 5。
 *   cam     镜头：T3.her.cam 的返回值 { s, x, y, cx, cy }，或 f => 那个。 parallax：[远, 近] 跟镜头走的倍数，默认 [0.5, 1.8]
 *           （1 = 和画面一起走；给负数就和画面反着走）。
 *   color   颜色或几种颜色的数组，默认 ['#ffb066', '#ff8a3c', '#ffd9a0']。 hot：芯子往暖白靠多少，默认 0.75。 a：单颗不透明度，默认 1。
 *   pass    'all'（默认）| 'back' | 'front'。front：走在主体前面的比例，默认 0.16，偏近、偏大。主体自己画的镜头：
 *           先 back、再画主体、再 front，两次用同一套参数。
 *   occluder 画面已经合好、分不开前后时用：主体的图或画布（不透明的地方 = 主体），或 g => 画出主体；后面那一遍会被它挡住。
 *   guard   避开脸和字：[{ x, y, rx, ry, k = 0.85 }, …]。 blend：默认 'screen'，灰尘落在亮底上用 'source-over'。
 *   emit    从一点崩出来：{ at, x, y, r = 20, speed = [14, 60], life = [14, 40], drag = 0.11, grav = 0.35, dir = -90, spread = 70, over = 2 }。
 *           给了 emit 就不再满屏飘；小的还是多的、飞得远的。
 *   amount  往 0 走时是一颗一颗没的，不是整层一起淡。
 *   用几拍  飘的整镜；崩的 14–40 格，是最后走的那样东西。
 *   适合    插画、卡片、平面构成的镜头要有空气；砸落、点燃之后的余势。正在读小字、已经有规则印网的区域不放。
 *
 * 加载：engine.js、gsap、lib/motion/ez.js 之后（T3.at、T3.partOff 在 lib/parts.js，没载也能用）。画面是帧号的纯函数：
 *   不读时钟，不用 Math.random；缓存的只有烘好的小图。不在大画布上读像素。
 * 2K：只认画布自己的尺寸，不读 T3.RS，不会重复放大。工程带 lib/rs2k.js、网址 ?rs=1.3333 时画布背后是 2560×1440，
 *   这里的临时画布跟着一起变大；没有垫片就是 1920×1080。
 */
(function () {
  'use strict';
  const err = (msg) => Object.assign(new Error('lib/motion/light.js: ' + msg), { name: 'T3MotionError' });
  const T3 = window.T3;
  if (!T3) throw err('engine.js is not loaded: load it first');
  if (!T3.EZ) throw err('ez.js is not loaded: load lib/motion/ez.js first');
  const registry = window.__T3_MOTION;
  if (registry && registry.modules && registry.modules.includes('light')) throw err('module "light" is already registered; load it only once');
  const prevFx = T3.fx || {};
  for (const k of ['leak', 'tiles', 'fringe', 'anamorphic', 'motes', 'camPoint']) if (k in prevFx) throw err(`T3.fx.${k} already exists`);

  const TAU = Math.PI * 2, D2R = Math.PI / 180;
  const cl = (x, a = 0, b = 1) => (x < a ? a : x > b ? b : x);
  const lerp = (a, b, k) => a + (b - a) * k;
  const sm = (x) => { x = cl(x); return x * x * (3 - 2 * x); };
  const def = (v, d) => (v == null ? d : v);
  const R = (...n) => T3.rand(...n);

  // ---- 取值：数、函数、键表、进出 -----------------------------------------------------------------------------------
  function num(v, f, d, name) {
    if (v == null) return d;
    if (typeof v === 'number') return v;
    if (typeof v === 'function') { const r = v(f); if (!Number.isFinite(r)) throw err(`${name || '参数'}: 函数在 f ${f} 返回了 ${r}`); return r; }
    if (Array.isArray(v)) {
      if (!v.length || !Array.isArray(v[0])) throw err(`${name || '参数'}: 键表写成 [[帧, 值, 曲线?], …]`);
      if (f <= v[0][0]) return v[0][1];
      for (let i = 1; i < v.length; i++) if (f < v[i][0]) { const a = v[i - 1], b = v[i]; return lerp(a[1], b[1], T3.EZ.at(f, a[0], b[0] - a[0], b[2] || 'sine')); }
      return v[v.length - 1][1];
    }
    if (typeof v === 'object') return def(v.a, 1) * inout(f, v.in, v.out);
    throw err(`${name || '参数'}: 不认得的写法`);
  }
  function inout(f, i, o) {
    const a = i ? T3.EZ.at(f, i[0], i[1], i[2] || 'snap') : 1, b = o ? T3.EZ.at(f, o[0], o[1], o[2] || 'p4out') : 0;
    return a * (1 - b);
  }
  const pick = (o, f) => {
    o = o || {};
    if (!o.segs) return o;
    let s = null;
    for (const g of o.segs) if (f >= g.f0 && (g.f1 == null || f < g.f1)) s = g;
    return s ? Object.assign({}, o, s) : o;
  };
  const OFF = (() => { const m = /[?&]fxoff=([^&]*)/.exec((window.location && window.location.search) || ''); return new Set(m ? m[1].split(',') : []); })();
  const dead = (name, o) => o.on === false || OFF.has('all') || OFF.has(name) || !!(o.part && T3.partOff && T3.partOff(o.part));
  const stageOf = (o) => o.stage || [1920, 1080];
  const boxOf = (o, f) => { const b = typeof o.box === 'function' ? o.box(f) : o.box; if (b) return b; const s = stageOf(o); return [0, 0, s[0], s[1]]; };

  const HEX = new Map();
  function rgb(c) {
    if (Array.isArray(c)) return c;
    let v = HEX.get(c);
    if (!v) {
      const m = /^#([0-9a-f]{6})$/i.exec(c);
      if (!m) throw err(`颜色写成 '#rrggbb' 或 [r, g, b]，不是 ${c}`);
      const n = parseInt(m[1], 16); v = [n >> 16, (n >> 8) & 255, n & 255]; HEX.set(c, v);
    }
    return v;
  }
  const css = (c, a = 1) => { const v = rgb(c); return `rgba(${Math.round(v[0])},${Math.round(v[1])},${Math.round(v[2])},${a.toFixed(4)})`; };
  const mixc = (a, b, k) => { a = rgb(a); b = rgb(b); return [lerp(a[0], b[0], k), lerp(a[1], b[1], k), lerp(a[2], b[2], k)]; };

  // ---- 画布 ---------------------------------------------------------------------------------------------------------
  const pool = new Map();
  function mk(key, w, h) {
    let c = pool.get(key);
    if (!c) { c = window.document.createElement('canvas'); c.width = w; c.height = h; pool.set(key, c); }
    return c;
  }
  function wipe(g) { g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.filter = 'none'; g.imageSmoothingEnabled = true; g.clearRect(0, 0, g.canvas.width, g.canvas.height); }
  /** 和 ctx 的画布一样多像素的临时画布，坐标系换成设计像素 */
  function scratch(role, ctx, st) {
    const w = ctx.canvas.width, h = ctx.canvas.height, c = mk(`${role}:${w}x${h}`, w, h), g = c.getContext('2d');
    wipe(g); g.setTransform(w / st[0], 0, 0, h / st[1], 0, 0);
    return g;
  }
  /** 小画布（固定尺寸，垫片不放大），坐标系也换成设计像素 */
  function small(role, w, h, st) { const c = mk(`${role}:s${w}x${h}`, w, h), g = c.getContext('2d'); wipe(g); if (st) g.setTransform(w / st[0], 0, 0, h / st[1], 0, 0); return g; }
  const sizeOk = (im) => (im.naturalWidth != null ? im.complete !== false && im.naturalWidth > 0 : im.width > 0);
  function checkCtx(ctx, fn) { if (!ctx || !ctx.canvas || typeof ctx.drawImage !== 'function') throw err(`${fn}(ctx, f, o): ctx 要是 2D 画布的上下文`); }
  /** 画面拍到临时画布上；图还没载好返回 null */
  function grab(role, ctx, src, st) {
    const im = src == null ? ctx.canvas : src;
    if (im !== ctx.canvas && !sizeOk(im)) return null;
    const g = scratch(role, ctx, st); g.drawImage(im, 0, 0, st[0], st[1]); return g;
  }
  /** 从临时画布取一块（设计像素）画到 g：画布像素比设计像素多时，取源矩形跟着乘 */
  function cut(g, S, st, sx, sy, sw, sh, dx, dy, dw, dh) { const kx = S.width / st[0], ky = S.height / st[1]; g.drawImage(S, sx * kx, sy * ky, sw * kx, sh * ky, dx, dy, dw, dh); }
  function ellipse(g, x, y, rx, ry, soft, op, a = 1) {      // 软边椭圆遮罩：中间实到 1 − soft，往外按平滑曲线到 0
    if (!(rx > 0.5) || !(ry > 0.5)) return;
    g.save(); g.globalCompositeOperation = op; g.translate(x, y); g.scale(1, ry / rx);
    const gr = g.createRadialGradient(0, 0, 0, 0, 0, rx), s0 = cl(1 - soft);
    gr.addColorStop(0, `rgba(0,0,0,${a})`);
    for (let i = 0; i <= 8; i++) gr.addColorStop(cl(lerp(s0, 1, i / 8)), `rgba(0,0,0,${(a * (1 - sm(i / 8))).toFixed(4)})`);
    g.fillStyle = gr; g.fillRect(-rx, -rx, 2 * rx, 2 * rx); g.restore();
  }
  function lumToAlpha() {                                    // 和 sequence.js 同一个滤镜：亮度变不透明度
    const d = window.document;
    if (d.getElementById('t3-l2a')) return;
    const svg = d.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('width', '0'); svg.setAttribute('height', '0'); svg.style.position = 'absolute';
    svg.innerHTML = '<filter id="t3-l2a" color-interpolation-filters="sRGB"><feColorMatrix type="luminanceToAlpha"/></filter>';
    d.body.appendChild(svg);
  }
  const SPECTRUM = [[0, [40, 60, 255]], [0.22, [30, 170, 255]], [0.42, [70, 230, 120]], [0.6, [255, 226, 70]], [0.78, [255, 130, 30]], [1, [235, 30, 40]]];
  function spectrumStops(gr, a0 = 0.12, a1 = 0.88, a = 1) {  // 光谱放进渐变的 a0–a1，两头软
    gr.addColorStop(0, css(SPECTRUM[0][1], 0)); gr.addColorStop(1, css(SPECTRUM[5][1], 0));
    for (const [p, c] of SPECTRUM) gr.addColorStop(lerp(a0, a1, p), css(c, a * (p === 0 || p === 1 ? 0.55 : 1)));
  }

  // ================================================================ 漏光
  const PAL = {
    teal: {
      press: [[0, [4, 1, 3]], [0.1, [9, 6, 12]], [0.18, [44, 52, 70]], [0.27, [28, 84, 108]], [0.36, [64, 134, 150]], [0.45, [126, 184, 180]], [0.6, [208, 232, 206]], [0.74, [246, 246, 196]], [0.84, [255, 252, 214]], [1, [255, 255, 255]]],
      light: [[0, [0, 0, 0]], [0.1, [5, 5, 11]], [0.18, [8, 24, 38]], [0.27, [6, 56, 78]], [0.36, [22, 88, 102]], [0.45, [40, 94, 94]], [0.55, [60, 92, 70]], [0.66, [70, 78, 42]], [0.77, [52, 50, 25]], [0.88, [23, 21, 11]], [0.95, [7, 6, 4]], [1, [0, 0, 0]]],
      wash: [[0, [56, 124, 138]], [0.16, [62, 122, 130]], [0.34, [74, 112, 102]], [0.54, [82, 84, 58]], [0.76, [36, 34, 22]], [1, [0, 0, 0]]],
    },
    amber: {
      press: [[0, [5, 1, 1]], [0.1, [14, 5, 4]], [0.2, [78, 26, 16]], [0.32, [150, 58, 26]], [0.46, [214, 122, 58]], [0.62, [246, 196, 130]], [0.8, [255, 240, 208]], [1, [255, 255, 255]]],
      light: [[0, [0, 0, 0]], [0.1, [12, 3, 2]], [0.2, [62, 14, 6]], [0.32, [122, 38, 10]], [0.46, [128, 66, 18]], [0.62, [92, 66, 26]], [0.8, [34, 26, 12]], [1, [0, 0, 0]]],
      wash: [[0, [150, 74, 36]], [0.2, [138, 78, 40]], [0.45, [96, 70, 38]], [0.72, [36, 28, 16]], [1, [0, 0, 0]]],
    },
    violet: {
      press: [[0, [3, 1, 6]], [0.1, [8, 5, 18]], [0.2, [44, 32, 96]], [0.32, [84, 70, 168]], [0.46, [140, 132, 222]], [0.62, [204, 192, 244]], [0.8, [244, 232, 252]], [1, [255, 255, 255]]],
      light: [[0, [0, 0, 0]], [0.1, [6, 3, 14]], [0.2, [30, 16, 74]], [0.32, [58, 42, 128]], [0.46, [78, 72, 136]], [0.62, [86, 62, 92]], [0.8, [34, 22, 30]], [1, [0, 0, 0]]],
      wash: [[0, [92, 80, 156]], [0.2, [90, 80, 142]], [0.45, [78, 62, 92]], [0.72, [32, 24, 34]], [1, [0, 0, 0]]],
    },
  };
  /** 色站之间走平滑曲线（Catmull-Rom），不然渐变里会看出一道道折线 */
  const fine = new Map();
  function smoothStops(S, N = 30) {
    const key = JSON.stringify(S); let out = fine.get(key); if (out) return out;
    const n = S.length, C = S.map((q) => (typeof q[1] === 'number' ? [q[1]] : rgb(q[1]))), slope = (i, c) => (i === 0 || i === n - 1 ? 0 : (C[i + 1][c] - C[i - 1][c]) / (S[i + 1][0] - S[i - 1][0]));
    out = [];
    for (let j = 0; j <= N; j++) {
      const x = lerp(S[0][0], S[n - 1][0], j / N); let i = 0; while (i < n - 2 && x > S[i + 1][0]) i++;
      const h = S[i + 1][0] - S[i][0], t = cl((x - S[i][0]) / h), t2 = t * t, t3 = t2 * t;
      out.push([x, C[i].map((a, c) => cl((2 * t3 - 3 * t2 + 1) * a + (t3 - 2 * t2 + t) * h * slope(i, c) + (3 * t2 - 2 * t3) * C[i + 1][c] + (t3 - t2) * h * slope(i + 1, c), 0, 255))]);
    }
    fine.set(key, out); return out;
  }
  const LEAK = { edge: { width: 0.36, press: 1, light: 0.9, fall: [1, 0.85, 0.3] }, wash: { width: 0.42, press: 0.22, light: 0.8, fall: [0.5, 1, 0.8] } };
  const BREATHE = { amp: 0.1, period: 96, drift: 20, phase: 0 };
  const SIDES = ['left', 'right', 'top', 'bottom'];
  function leakAt(f, o0) {
    o0 = o0 || {};
    const o = pick(o0, f), side = def(o.side, 'left'), first = o0.side || (o0.segs && o0.segs[0] && o0.segs[0].side) || 'left';
    if (!SIDES.includes(side)) throw err(`leak: side 只能是 ${SIDES.join('、')}`);
    const mode = def(o.mode, side === first ? 'edge' : 'wash'), D = LEAK[mode];
    if (!D) throw err("leak: mode 只能是 'edge' 或 'wash'");
    const b = o.breathe === null || o.breathe === false ? null : Object.assign({}, BREATHE, o.breathe), box = boxOf(o, f);
    const w1 = b ? Math.sin(TAU * (f / b.period + b.phase)) : 0, w2 = b ? Math.sin(TAU * (f / (b.period * 1.37) + b.phase + 0.21)) : 0;
    const a = Math.max(0, num(o.amount, f, 1, 'leak.amount')) * (b ? 1 + b.amp * w1 : 1), len = side === 'left' || side === 'right' ? box[2] : box[3];
    return { a, side, mode, w: num(o.width, f, D.width, 'leak.width') * len + (b ? b.drift * w2 : 0), press: cl(num(o.press, f, D.press, 'leak.press') * Math.min(1, a)), light: cl(num(o.light, f, D.light, 'leak.light') * a), fall: def(o.fall, D.fall), box };
  }
  function grainTile(seed) {                                 // 192×192 的砂：一半加亮、一半扣掉，存成两张
    const N = 192, out = [];
    for (const s of [0, 1]) {
      const key = `grain:${seed}:${s}`, had = pool.has(key), c = mk(key, N, N);
      if (!had) {
        const g = c.getContext('2d'), im = g.createImageData(N, N);
        for (let i = 0; i < N * N; i++) { const r = R(seed, s, i); im.data[i * 4] = im.data[i * 4 + 1] = im.data[i * 4 + 2] = 255; im.data[i * 4 + 3] = Math.round(255 * Math.pow(r, 5)); }
        g.putImageData(im, 0, 0);
      }
      out.push(c);
    }
    return out;
  }
  function leak(ctx, f, o0) {
    checkCtx(ctx, 'T3.fx.leak');
    const o = pick(o0, f);
    if (dead('leak', o)) return null;
    const s = leakAt(f, o0); if (!(s.a > 0.002)) return null;
    const st = stageOf(o), P = typeof o.palette === 'object' && o.palette ? Object.assign({}, PAL.teal, o.palette) : PAL[def(o.palette, 'teal')], pass = def(o.pass, 'all');
    if (!P) throw err(`leak: 没有叫 ${o.palette} 的配色（${Object.keys(PAL).join('、')}）`);
    const [bx, by, bw, bh] = s.box, horiz = s.side === 'left' || s.side === 'right', flip = s.side === 'right' || s.side === 'bottom';
    const L = horiz ? bw : bh, B = horiz ? bh : bw, w = Math.max(2, s.w), bow = def(o.bow, 70);
    // 本地坐标：u 从边往里，v 沿着边
    const place = (g) => { g.translate(flip && horiz ? bx + bw : bx, flip && !horiz ? by + bh : by); if (horiz) g.scale(flip ? -1 : 1, 1); else { g.transform(0, 1, 1, 0, 0, 0); if (flip) g.scale(-1, 1); } };
    const ramp = (g, stops, fn) => {
      let gr;
      if (bow > 0.5) { const rr = B * B / (8 * bow), cu = -rr, cv = B * 0.46; gr = g.createRadialGradient(cu, cv, rr, cu, cv, rr + w); } else gr = g.createLinearGradient(0, 0, w, 0);
      for (const [p, c] of smoothStops(stops)) gr.addColorStop(p, fn(c)); return gr;
    };
    const along = (g, fn) => { const gr = g.createLinearGradient(0, 0, 0, B); for (let i = 0; i <= 8; i++) { const k = i / 8, v = k < 0.5 ? lerp(s.fall[0], s.fall[1], sm(k * 2)) : lerp(s.fall[1], s.fall[2], sm(k * 2 - 1)); gr.addColorStop(k, fn(cl(v))); } return gr; };
    const full = (g) => g.fillRect(0, 0, L, B);
    const lay = (g, op, a) => { ctx.save(); ctx.globalCompositeOperation = op; ctx.globalAlpha = a; ctx.drawImage(g.canvas, 0, 0, st[0], st[1]); ctx.restore(); };
    if (pass !== 'light' && s.press > 0.002) {               // 压色：乘上去的滤色；强弱不到的地方往白靠
      const g = scratch('leak', ctx, st); g.save(); place(g);
      g.fillStyle = ramp(g, P.press, (c) => css(s.mode === 'wash' ? mixc(c, [255, 255, 255], 1 - (c[0] + c[1] + c[2]) / 765) : c)); full(g);   // wash 的滤色不带近黑那段
      g.fillStyle = along(g, (v) => `rgba(255,255,255,${(1 - v).toFixed(4)})`); full(g); g.restore();
      lay(g, 'multiply', s.press);
    }
    if (pass !== 'press' && s.light > 0.002) {               // 发光：彩带 + 细砂，screen 加
      const g = scratch('leak', ctx, st); g.save(); place(g);
      g.fillStyle = ramp(g, s.mode === 'wash' ? P.wash : P.light, (c) => css(c)); full(g);
      const gA = num(o.grain, f, 0.5, 'leak.grain');
      if (gA > 0) {
        const step = def(o.grainStep, 0), seat = step > 0 ? Math.floor(f / step) : 0, seed = def(o.seed, 1), T = grainTile(seed);
        // 砂只撒在带里：先做一张「砂 × 带的范围」再加上去
        const n = scratch('leakgrain', ctx, st); n.save(); n.translate(Math.floor(R(seed, 7, seat) * 192) - 192, Math.floor(R(seed, 8, seat) * 192) - 192);
        n.fillStyle = n.createPattern(T[0], 'repeat'); n.fillRect(0, 0, st[0] + 192, st[1] + 192); n.restore();
        n.globalCompositeOperation = 'source-in'; n.fillStyle = css(P.light[4] ? mixc(P.light[4][1], [255, 255, 255], 0.35) : [150, 170, 180]); n.fillRect(0, 0, st[0], st[1]);
        n.save(); n.globalCompositeOperation = 'destination-in'; place(n); n.fillStyle = ramp(n, [[0, 0.75], [0.3, 1], [0.6, 0.5], [1, 0]], (v) => `rgba(0,0,0,${cl(v[0]).toFixed(4)})`); full(n); n.restore();
        g.save(); g.setTransform(g.canvas.width / st[0], 0, 0, g.canvas.height / st[1], 0, 0); g.globalCompositeOperation = 'lighter'; g.globalAlpha = 0.55 * gA; g.drawImage(n.canvas, 0, 0, st[0], st[1]);
        g.globalCompositeOperation = 'multiply'; g.globalAlpha = 0.5 * gA;
        const d = scratch('leakgrain', ctx, st); d.fillStyle = '#fff'; d.fillRect(0, 0, st[0], st[1]); d.globalCompositeOperation = 'destination-out'; d.translate(-Math.floor(R(seed, 9, seat) * 192), -Math.floor(R(seed, 10, seat) * 192)); d.fillStyle = d.createPattern(T[1], 'repeat'); d.fillRect(0, 0, st[0] + 192, st[1] + 192);
        d.setTransform(1, 0, 0, 1, 0, 0); d.globalCompositeOperation = 'destination-over'; d.fillStyle = '#000'; d.fillRect(0, 0, d.canvas.width, d.canvas.height);
        g.drawImage(d.canvas, 0, 0, st[0], st[1]); g.restore();
      }
      g.globalCompositeOperation = 'destination-in'; g.fillStyle = along(g, (v) => `rgba(0,0,0,${v.toFixed(4)})`); full(g); g.restore();
      lay(g, 'screen', s.light);
    }
    return s;
  }

  // ================================================================ 玻璃砖
  const wins = (o) => (o.window ? (Array.isArray(o.window) ? o.window : [o.window]) : []);
  function tilesAt(f, o0) {
    const o = pick(o0, f), [cw, ch] = def(o.cell, [128, 120]), or = def(o.origin, [0, 0]), box = boxOf(o, f), seed = def(o.seed, 3);
    if (!(cw >= 8) || !(ch >= 8)) throw err('tiles: cell 至少 8 px');
    const a = cl(num(o.amount, f, 1, 'tiles.amount')), rp = def(o.repeat, [20, 45]), sh = def(o.shift, [0, 0]), an = def(o.anchor, [box[0] + box[2] / 2, box[1] + box[3] / 2]);
    const win = wins(o).map((w) => { const k = cl(num(w.open, f, 1, 'tiles.window.open')); return { x: num(w.x, f, 960, 'window.x'), y: num(w.y, f, 540, 'window.y'), rx: num(w.rx, f, 420, 'window.rx') * k, ry: num(w.ry, f, 420, 'window.ry') * k, soft: def(w.soft, 0.45), k }; });
    // 离窗多远：窗的实心部分里 0，出了窗从 0 慢慢长起来，所以窗边上清楚的和折射的对得上，不出重影
    const clear = (x, y) => { let k = 1; for (const w of win) if (w.k > 0.001) { const e = Math.hypot((x - w.x) / w.rx, (y - w.y) / w.ry), c = 1 - 0.7 * w.soft; k = Math.min(k, e <= c ? 0 : 1 - c / e); } return k; };
    const i0 = Math.floor(-or[0] / cw), j0 = Math.floor(-or[1] / ch), tiles = [];
    for (let j = j0; or[1] + j * ch < box[3]; j++) for (let i = i0; or[0] + i * cw < box[2]; i++) {
      const x = box[0] + or[0] + i * cw, y = box[1] + or[1] + j * ch, k = clear(x + cw / 2, y + ch / 2);                // 每块把取样挪向 anchor：隔一块多挪 repeat，缝两边就正好重复 repeat
      tiles.push({ i, j, x, y, k, ox: k * ((an[0] - x - cw / 2) / cw * rp[0] + sh[0] * (2 * R(seed, i + 64, j + 64, 2) - 1)), oy: k * ((an[1] - y - ch / 2) / ch * rp[1] + sh[1] * (2 * R(seed, i + 64, j + 64, 3) - 1)) });
    }
    return { a, cw, ch, box, tiles, win };
  }
  const NS = 8;                                              // 每块砖横着分几条，条与条之间取样连续
  /** 一块砖横着的取样边界（占砖宽的比例）：zx 拉长，lens 往两边挤，ds 只在靠竖缝的地方错开（给红蓝用） */
  function lensEdges(zx, lens, ds) { const e = []; for (let n = 0; n <= NS; n++) { const u = n / NS - 0.5, v = 2 * u; e.push(zx * u * (1 + lens * v * v) + ds * v * v * v * v * Math.sign(v)); } return e; }
  /** 沿线的一暖一冷两条细线，只在后面亮的地方看得见：线的不透明度 = 后面的亮度。lines: { x0, y0, x1, y1, flip 暖冷对调, a 强弱 } */
  function glowLines(ctx, st, S, lines, o, mask) {
    lumToAlpha();
    const g = scratch('seam', ctx, st);
    for (const q of lines) {
      const dx = q.x1 - q.x0, dy = q.y1 - q.y0, l = Math.hypot(dx, dy); if (l < 0.5) continue;
      g.save(); g.translate(q.x0, q.y0); g.rotate(Math.atan2(dy, dx)); g.globalAlpha = def(q.a, 1);
      g.fillStyle = css(q.flip ? o.cool : o.warm); g.fillRect(0, -o.w, l, o.w); g.fillStyle = css(q.flip ? o.warm : o.cool); g.fillRect(0, 0, l, o.w); g.restore();
    }
    g.globalCompositeOperation = 'destination-in'; g.filter = 'grayscale(1) contrast(1.35) url(#t3-l2a)'; g.drawImage(S.canvas, 0, 0, st[0], st[1]); g.filter = 'none';
    if (mask) mask(g);
    ctx.save(); ctx.globalAlpha = o.a; ctx.drawImage(g.canvas, 0, 0, st[0], st[1]); ctx.restore();
  }
  function tiles(ctx, f, o0) {
    checkCtx(ctx, 'T3.fx.tiles');
    const o = pick(o0, f); if (dead('tiles', o)) return null;
    const s = tilesAt(f, o0); if (!(s.a > 0.002)) return null;
    const st = stageOf(o), S = grab('tsrc', ctx, o.src, st); if (!S) return null;
    const [bx, by, bw, bh] = s.box, smear = cl(num(o.smear, f, 0, 'tiles.smear')) * s.a;
    if (smear > 0.01) {                                      // 横向抹开：压成 160 px 宽再拉回来
      const q = small('smear', 160, 540, st); q.drawImage(S.canvas, 0, 0, st[0], st[1]);
      S.globalAlpha = smear; S.imageSmoothingQuality = 'high'; S.drawImage(q.canvas, 0, 0, st[0], st[1]); S.globalAlpha = 1;
    }
    const z = def(o.zoom, [1, 1]), LN = def(o.lens, 0), disp = num(o.disperse, f, 9, 'tiles.disperse');
    const hole = (g) => {                                    // 窗和主体遮罩：这里不折射、不画缝
      for (const w of s.win) if (w.k > 0.001) ellipse(g, w.x, w.y, w.rx, w.ry, w.soft, 'destination-out');
      if (o.mask && sizeOk(o.mask)) { const m = small('tmask', 480, 270, st), bl = def(o.maskBlur, 24) * 480 / st[0]; m.filter = `blur(${bl.toFixed(2)}px)`; m.drawImage(o.mask, 0, 0, st[0], st[1]); m.filter = 'none'; g.save(); g.globalCompositeOperation = 'destination-out'; g.drawImage(m.canvas, 0, 0, st[0], st[1]); g.restore(); }
    };
    const inWin = (t) => s.win.some((w) => { if (w.k <= 0.001) return false; const c = 1 - w.soft, X = Math.max(Math.abs(t.x - w.x), Math.abs(t.x + s.cw - w.x)) / (w.rx * c || 1), Y = Math.max(Math.abs(t.y - w.y), Math.abs(t.y + s.ch - w.y)) / (w.ry * c || 1); return X * X + Y * Y < 1; });
    const list = s.tiles.filter((t) => !inWin(t));           // 整块都在窗里的砖不用画
    for (const t of list) { const q = s.a * sm(t.k / 0.3); t.E = {}; for (const d of disp > 0.05 ? [1, 0, -1] : [0]) t.E[d] = lensEdges(lerp(1, z[0], q), LN * q, d * disp * q / s.cw); t.h = s.ch * lerp(1, z[1], q); }      // 彩虹和变形也从窗边长起来
    const layer = (g, d) => {
      g.save(); g.beginPath(); g.rect(bx, by, bw, bh); g.clip();
      for (const t of list) {
        const E = t.E[d], cx = t.x + s.cw / 2 + t.ox * s.a, h = t.h, sy = cl(t.y + s.ch / 2 + t.oy * s.a - h / 2, by, by + bh - h), half = Math.max(E[NS], -E[0]);
        const c0 = cl(cx, bx + half * s.cw, bx + bw - half * s.cw);                  // 取样不出画面，出去会露底
        for (let n = 0; n < NS; n++) cut(g, S.canvas, st, c0 + E[n] * s.cw, sy, (E[n + 1] - E[n]) * s.cw, h, t.x + n * s.cw / NS, t.y, s.cw / NS + (n < NS - 1 ? 0.75 : 0), s.ch);
      }
      g.restore();
    };
    const G = scratch('tiles', ctx, st);
    if (disp > 0.05) {
      G.globalCompositeOperation = 'lighter';
      for (const [c, d] of [['#ff0000', 1], ['#00ff00', 0], ['#0000ff', -1]]) { const t = scratch('tch', ctx, st); layer(t, d); t.globalCompositeOperation = 'multiply'; t.fillStyle = c; t.fillRect(bx, by, bw, bh); G.drawImage(t.canvas, 0, 0, st[0], st[1]); }
      G.globalCompositeOperation = 'source-over';
    } else layer(G, 0);
    hole(G);
    ctx.save(); ctx.globalAlpha = sm(s.a / 0.3); ctx.drawImage(G.canvas, 0, 0, st[0], st[1]); ctx.restore();
    if (o.seam !== null && o.seam !== false) {
      const q = Object.assign({ a: 0.8, w: 1, warm: '#ff9a4a', cool: '#58b4ff' }, o.seam), seed = def(o.seed, 3), lines = [];
      for (const t of list) {                                // 每块砖画自己的上沿和左沿，强弱各不相同
        const x0 = Math.max(bx, t.x), y0 = Math.max(by, t.y), x1 = Math.min(bx + bw, t.x + s.cw), y1 = Math.min(by + bh, t.y + s.ch);
        if (t.y > by + 1) lines.push({ x0, y0: t.y, x1, y1: t.y, flip: R(seed, t.j + 64, 5) < 0.4, a: lerp(0.35, 1, R(seed, t.i + 64, t.j + 64, 6)) });
        if (t.x > bx + 1) lines.push({ x0: t.x, y0, x1: t.x, y1, flip: R(seed, t.i + 64, 7) < 0.4, a: lerp(0.2, 0.8, R(seed, t.i + 64, t.j + 64, 8)) });
      }
      glowLines(ctx, st, S, lines, Object.assign({}, q, { a: cl(q.a * s.a) }), hole);
    }
    return s;
  }

  // ================================================================ 彩边
  function fringeAt(f, o0) {
    const o = pick(o0, f), a = cl(num(o.amount, f, 1, 'fringe.amount'));
    let px = num(o.px, f, 2, 'fringe.px'), full = 0;
    for (const h of o.hit ? [].concat(o.hit) : []) { const t = f - h.at; if (t < 0) continue; const k = t < 1 ? 1 : 1 - T3.EZ.at(t, 0, def(h.fall, 2), 'power1.out'); px = Math.max(px, lerp(px, def(h.px, 14), k)); if (t < 1) full = Math.max(full, def(h.full, 1)); }
    return { a, px, full };
  }
  function fringe(ctx, f, o0) {
    checkCtx(ctx, 'T3.fx.fringe');
    const o = pick(o0, f); if (dead('fringe', o)) return null;
    const s = fringeAt(f, o0); if (!(s.a > 0.002)) return null;
    const st = stageOf(o), W = st[0], H = st[1], box = boxOf(o, f), S = grab('fsrc', ctx, o.src, st); if (!S) return null;
    if (s.px > 0.05) {
      lumToAlpha();
      const mw = 960, mh = Math.round(960 * H / W), e = Object.assign({ lo: 0.3, hi: 0.6, gain: 4, grow: 1.6 }, o.edge);
      // 亮边 = |画面 − 虚化的画面| × 够不够亮
      const b = small('fblur', mw, mh, st); b.filter = 'grayscale(1) blur(3px)'; b.drawImage(S.canvas, 0, 0, W, H); b.filter = 'none';
      const m = small('fedge', mw, mh, st); m.filter = 'grayscale(1)'; m.drawImage(S.canvas, 0, 0, W, H); m.filter = 'none'; m.globalCompositeOperation = 'difference'; m.drawImage(b.canvas, 0, 0, W, H);
      const l = small('flit', mw, mh, st), br = 1 / (e.lo + e.hi), ct = (e.lo + e.hi) / Math.max(0.02, e.hi - e.lo);
      l.filter = `grayscale(1) blur(1px) brightness(${br.toFixed(4)}) contrast(${ct.toFixed(4)})`; l.drawImage(S.canvas, 0, 0, W, H); l.filter = 'none';      // lo 以下 0、hi 以上 1
      const t = small('fmul', mw, mh, st); t.filter = `brightness(${e.gain})`; t.drawImage(m.canvas, 0, 0, W, H); t.filter = 'none'; t.globalCompositeOperation = 'multiply'; t.drawImage(l.canvas, 0, 0, W, H);
      const A = small('falpha', mw, mh, st); A.filter = `url(#t3-l2a) blur(${e.grow}px)`; A.drawImage(t.canvas, 0, 0, W, H); A.filter = 'none';
      A.globalCompositeOperation = 'lighter'; for (let i = 0; i < 2; i++) A.drawImage(A.canvas, 0, 0, W, H); A.globalCompositeOperation = 'source-over';      // 往外虚一圈会变淡，翻两次倍补回来
      if (s.full > 0) { A.fillStyle = `rgba(0,0,0,${cl(s.full).toFixed(4)})`; A.fillRect(0, 0, W, H); }
      for (const g of o.guard || []) ellipse(A, g.x, g.y, g.rx, g.ry, def(g.soft, 0.4), 'destination-out');
      if (o.show === 'mask') { A.globalCompositeOperation = 'source-in'; A.fillStyle = '#fff'; A.fillRect(0, 0, W, H); ctx.save(); ctx.fillStyle = '#000'; ctx.fillRect(0, 0, W, H); ctx.drawImage(A.canvas, 0, 0, W, H); ctx.restore(); return s; }
      // 错位的画面：红往一边、蓝往另一边，绿不动
      const C = scratch('fsplit', ctx, st), rad = o.angle === 'radial', c = def(o.center, [box[0] + box[2] / 2, box[1] + box[3] / 2]), an = rad ? 0 : def(o.angle, 0) * D2R, far = Math.hypot(W, H) / 2;
      C.fillStyle = '#000'; C.fillRect(0, 0, W, H);
      for (const [col, d] of [['#ff0000', s.px], ['#00ff00', 0], ['#0000ff', -s.px]]) {
        const q = scratch('fch', ctx, st); q.drawImage(S.canvas, 0, 0, W, H);                                                    // 先垫原画面，错开露出的边不黑
        if (d) { if (rad) { const z = 1 + d / far; q.save(); q.translate(c[0] * (1 - z), c[1] * (1 - z)); q.scale(z, z); q.drawImage(S.canvas, 0, 0, W, H); q.restore(); } else q.drawImage(S.canvas, d * Math.cos(an), d * Math.sin(an), W, H); }
        q.globalCompositeOperation = 'multiply'; q.fillStyle = col; q.fillRect(0, 0, W, H);
        C.globalCompositeOperation = 'lighter'; C.drawImage(q.canvas, 0, 0, W, H);
      }
      C.globalCompositeOperation = 'destination-in'; C.drawImage(A.canvas, 0, 0, W, H);
      ctx.save(); ctx.beginPath(); ctx.rect(box[0], box[1], box[2], box[3]); ctx.clip(); ctx.globalAlpha = s.a; ctx.drawImage(C.canvas, 0, 0, W, H); ctx.restore();
    }
    const guardOut = (g) => { for (const q of o.guard || []) ellipse(g, q.x, q.y, q.rx, q.ry, def(q.soft, 0.4), 'destination-out'); };
    if (o.cuts && o.cuts.length) glowLines(ctx, st, S, o.cuts.map((q, i) => ({ x0: q[0], y0: q[1], x1: q[2], y1: q[3], flip: i % 2 === 1 })), { a: cl(def(o.cutA, 0.9) * s.a), w: 1, warm: '#ff9a4a', cool: '#58b4ff' }, guardOut);
    if (o.bands && o.bands.length) {
      const g = scratch('seam', ctx, st); g.fillStyle = '#000'; g.fillRect(0, 0, W, H);
      for (const q of o.bands) {
        g.save(); g.globalCompositeOperation = 'lighter'; g.globalAlpha = def(q.a, 0.7); g.translate(q.x + q.w / 2, q.y + q.h / 2); g.rotate(def(q.ang, 0) * D2R);
        const gr = g.createLinearGradient(-q.w / 2, 0, q.w / 2, 0); spectrumStops(gr); g.fillStyle = gr; g.fillRect(-q.w / 2, -q.h / 2, q.w, q.h); g.restore();
      }
      g.globalCompositeOperation = 'multiply'; g.filter = 'grayscale(1) contrast(1.5) brightness(1.25)'; g.drawImage(S.canvas, 0, 0, W, H); g.filter = 'none'; guardOut(g);
      ctx.save(); ctx.globalCompositeOperation = 'screen'; ctx.globalAlpha = s.a; ctx.drawImage(g.canvas, 0, 0, W, H); ctx.restore();
    }
    return s;
  }

  // ================================================================ 炫光拆件
  const PART = {
    core: { in: 0, rise: 3, out: 4, fall: 18, r: 46, color: '#fff3df', halo: '#7c96ff', keep: 0.35, rays: 12 },
    streak: { in: 1, rise: 2, out: 2, fall: 13, len: 1, thick: 3, color: '#86a6ff', slant: { a: 0.5, deg: 7, color: '#ff5f7c' } },
    ghosts: { in: 2, rise: 4, out: 0, fall: 11, color: '#e8304a', reach: null, list: null },
    ring: { in: 1, rise: 2, out: 0, fall: 4, r: 170, w: 30 },
    chips: { in: 3, rise: 6, out: 40, fall: 24, n: 4, drift: [1.9, -0.8], list: null },
  };
  const GHOSTS = [{ t: 0.5, h: 400, w: 120, a: 1 }, { t: 0.61, h: 380, w: 130, a: 0.62 }, { t: 0.72, h: 280, w: 74, a: 0.42 }, { t: 0.82, h: 230, w: 62, a: 0.32 }, { t: 0.95, h: 170, w: 46, a: 0.2 }];
  function flareAt(f, o0) {
    const o = pick(o0, f), st = stageOf(o), A = Math.max(0, num(o.amount, f, 1, 'anamorphic.amount')), sc = num(o.scale, f, 1, 'anamorphic.scale');
    const p = typeof o.pos === 'function' ? o.pos(f) : { x: num(o.x, f, st[0] / 2, 'anamorphic.x'), y: num(o.y, f, st[1] / 2, 'anamorphic.y') };
    const out = { a: A, x: p.x, y: p.y, scale: sc };
    for (const k of Object.keys(PART)) {
      if (o[k] === null || o[k] === false) { out[k] = { a: 0 }; continue; }
      const q = Object.assign({}, PART[k], o[k]);
      let a = q.on === false ? 0 : A * num(q.a, f, 1, `anamorphic.${k}.a`);
      if (a > 0 && o.at != null) a *= T3.EZ.at(f, o.at + q.in, q.rise, 'p4out');
      if (a > 0 && o.out != null) a *= 1 - T3.EZ.at(f, o.out + q.out, q.fall, 'power2.out');
      out[k] = Object.assign(q, { a });
    }
    // 虚影的线：灯 → 中心 → 对侧
    const c = def(o.center, [st[0] / 2, st[1] / 2]), dx = c[0] - p.x, dy = c[1] - p.y, d = Math.hypot(dx, dy);
    const ux = o.dir != null ? Math.cos(o.dir * D2R) : d > 60 ? dx / d : p.x > st[0] / 2 ? -1 : 1, uy = o.dir != null ? Math.sin(o.dir * D2R) : d > 60 ? dy / d : 0;
    const reach = def(out.ghosts.reach, Math.max(st[0] * 0.5, d * 1.9));
    out.axis = { ux, uy };
    out.ghosts.items = (out.ghosts.list || GHOSTS).map((g, i) => ({ x: p.x + ux * reach * g.t, y: p.y + uy * reach * g.t, h: g.h * sc, w: g.w * sc, a: out.ghosts.a * g.a, i }));
    const seed = def(o.seed, 5), t = f - def(o.at, 0);
    out.chips.items = (out.chips.list || chipList(seed, out.chips.n || 0, st)).map((q) => ({ x: q.x + (out.chips.drift ? out.chips.drift[0] * t * def(q.k, 1) : 0), y: q.y + (out.chips.drift ? out.chips.drift[1] * t * def(q.k, 1) : 0), len: q.len * sc, w: q.w * sc, ang: def(q.ang, 60), a: out.chips.a * def(q.a, 0.8), flip: !!q.flip }));
    for (const q of out.chips.items) q.a *= sm((Math.hypot(q.x - p.x, q.y - p.y) - 240) / 180);      // 不贴着灯：棱彩是镜头前的碎光，不从芯里出来
    return out;
  }
  function chipList(seed, n, st) {                           // 没给位置：轮着放四个角，离中间远
    const at = [[0.14, 0.26], [0.83, 0.74], [0.88, 0.2], [0.1, 0.78]], L = [];
    for (let i = 0; i < n; i++) { const c = at[i % 4]; L.push({ x: (c[0] + 0.1 * (R(seed, i, 1) - 0.5)) * st[0], y: (c[1] + 0.14 * (R(seed, i, 2) - 0.5)) * st[1], len: lerp(70, 190, R(seed, i, 3)), w: lerp(10, 34, R(seed, i, 4)), ang: lerp(35, 75, R(seed, i, 5)), a: lerp(0.55, 0.95, R(seed, i, 6)), k: lerp(0.6, 1.2, R(seed, i, 7)), flip: R(seed, i, 8) < 0.5 }); }
    return L;
  }
  // 烘好的小图（和帧号无关）
  const sprites = new Map();
  function sprite(key, w, h, draw) {
    let c = sprites.get(key);
    if (!c) { if (sprites.size > 300) sprites.clear(); c = window.document.createElement('canvas'); c.width = w; c.height = h; draw(c.getContext('2d'), w, h); sprites.set(key, c); }
    return c;
  }
  const gauss = (col, pow = 4.5) => sprite(`g:${rgb(col)}:${pow}`, 256, 256, (g) => {
    const gr = g.createRadialGradient(128, 128, 0, 128, 128, 128), e = Math.exp(-pow); for (let i = 0; i <= 16; i++) { const r = i / 16; gr.addColorStop(r, css(col, (Math.exp(-pow * r * r) - e) / (1 - e))); } g.fillStyle = gr; g.fillRect(0, 0, 256, 256);
  });
  const bar = (col, sharp) => sprite(`b:${rgb(col)}:${sharp}`, 1024, 64, (g) => {                                              // 横芒：横向长尾，竖向高斯
    const gr = g.createLinearGradient(0, 0, 1024, 0); for (let i = 0; i <= 32; i++) { const u = Math.abs(i / 16 - 1); gr.addColorStop(i / 32, css(mixc([255, 255, 255], col, cl(u * 4)), (0.62 * Math.exp(-u * 2.6) + 0.38 * Math.exp(-u * 14)) * sm((1 - u) / 0.35))); }
    g.fillStyle = gr; g.fillRect(0, 0, 1024, 64); g.globalCompositeOperation = 'destination-in';
    const v = g.createLinearGradient(0, 0, 0, 64); for (let i = 0; i <= 16; i++) { const u = i / 8 - 1; v.addColorStop(i / 16, `rgba(0,0,0,${cl((Math.exp(-sharp * u * u) - Math.exp(-sharp)) / (1 - Math.exp(-sharp))).toFixed(4)})`); } g.fillStyle = v; g.fillRect(0, 0, 1024, 64);
  });
  // 虚影：失焦的月牙，往背灯那面微微鼓。两张：红的身子、中间更亮的一道（越近灯越亮，远的几乎没有）
  const crescent = (col, hot) => sprite(`c:${rgb(col)}:${hot}`, 256, 512, (g) => {
    const [x, y0, y1, o, i, bl] = hot ? [104, 92, 420, 190, 116, 10] : [88, 48, 464, 262, 84, 20];
    g.filter = `blur(${bl}px)`; g.fillStyle = css(hot ? mixc(col, [255, 226, 214], 0.72) : col, hot ? 0.95 : 0.88);
    g.beginPath(); g.moveTo(x, y0); g.quadraticCurveTo(o, 256, x, y1); g.quadraticCurveTo(i, 256, x, y0); g.fill(); g.filter = 'none';
  });
  const rainbowRing = (seed, r, w) => sprite(`r:${seed}:${r}:${w}`, 512, 512, (g) => {                                         // 彩环：里紫外红，一圈上有断有续
    const k = 200 / r, a = cl((200 - w * k / 2) / 256), b = cl((200 + w * k / 2) / 256), gr = g.createRadialGradient(256, 256, 0, 256, 256, 256); gr.addColorStop(0, 'rgba(0,0,0,0)'); gr.addColorStop(a, css(SPECTRUM[0][1], 0));
    for (const [p, c] of SPECTRUM) gr.addColorStop(lerp(lerp(a, b, 0.14), lerp(a, b, 0.86), p), css(c, p === 0 || p === 1 ? 0.5 : 0.9)); gr.addColorStop(b, css(SPECTRUM[5][1], 0)); g.fillStyle = gr; g.fillRect(0, 0, 512, 512);
    g.globalCompositeOperation = 'destination-in'; const cg = g.createConicGradient(0, 256, 256), N = 24, v = []; for (let i = 0; i < N; i++) v.push(0.25 + 0.75 * Math.pow(R(seed, i, 41), 1.6)); for (let i = 0; i <= N; i++) cg.addColorStop(i / N, `rgba(0,0,0,${v[i % N].toFixed(3)})`); g.fillStyle = cg; g.fillRect(0, 0, 512, 512);
  });
  const chip = (flip) => sprite(`p:${flip}`, 256, 64, (g) => {                                                                 // 棱彩：一小片细长的光谱，两头收尖
    const gr = g.createLinearGradient(flip ? 256 : 0, 0, flip ? 0 : 256, 0); spectrumStops(gr, 0.1, 0.9); g.fillStyle = gr; g.fillRect(0, 0, 256, 64); g.globalCompositeOperation = 'destination-in'; g.translate(128, 32); g.scale(4, 1);
    const m = g.createRadialGradient(0, 0, 0, 0, 0, 32); m.addColorStop(0, 'rgba(0,0,0,1)'); m.addColorStop(0.45, 'rgba(0,0,0,0.8)'); m.addColorStop(1, 'rgba(0,0,0,0)'); g.fillStyle = m; g.fillRect(-32, -32, 64, 64);
  });
  function anamorphic(ctx, f, o0) {
    checkCtx(ctx, 'T3.fx.anamorphic');
    const o = pick(o0, f); if (dead('anamorphic', o)) return null;
    const s = flareAt(f, o0); if (!(s.a > 0.002)) return null;
    const st = stageOf(o), box = boxOf(o, f), k = s.scale, put = (im, x, y, w, h, a, ang) => { if (!(a > 0.002) || w < 0.2 || h < 0.2) return; ctx.save(); ctx.globalAlpha = cl(a); ctx.translate(x, y); if (ang) ctx.rotate(ang); ctx.drawImage(im, -w / 2, -h / 2, w, h); ctx.restore(); };
    ctx.save(); ctx.beginPath(); ctx.rect(box[0], box[1], box[2], box[3]); ctx.clip(); ctx.globalCompositeOperation = 'screen';
    const c = s.core, th = Math.atan2(s.axis.uy, s.axis.ux), gh = s.ghosts;
    if (gh.a > 0.002) {                                      // 虚影在最底下，外面一团很淡的同色
      const m = gh.items[Math.min(1, gh.items.length - 1)]; if (m) put(gauss(gh.color, 3), m.x, m.y, m.h * 2.1, m.h * 2.6, gh.a * 0.26, th);
      for (const g of gh.items) { put(crescent(gh.color, false), g.x, g.y, g.w * 1.6, g.h, g.a, th); put(crescent(gh.color, true), g.x, g.y, g.w * 1.6, g.h, g.a * g.a, th); }
    }
    if (c.a > 0.002) {
      const b = Math.sqrt(c.a); put(gauss(c.halo, 3), s.x, s.y, c.r * 22 * k * lerp(0.7, 1, b), c.r * 22 * k * lerp(0.7, 1, b), c.a * 0.4);
      put(gauss(mixc(c.color, c.halo, 0.35), 4), s.x, s.y, c.r * 9 * k * b, c.r * 9 * k * b, c.a * 0.6);
    }
    const r = s.ring; if (r.a > 0.002) { const sz = r.r * 2.56 * k; put(rainbowRing(def(o.seed, 5), r.r, r.w), s.x, s.y, sz, sz, r.a * 0.75); }
    const q = s.streak;
    if (q.a > 0.002) {                                       // 横芒：越亮越长，收的时候往灯缩
      const len = 2 * st[0] * q.len * lerp(0.35, 1, Math.sqrt(q.a)); put(bar(q.color, 5), s.x, s.y, len, 90 * k, q.a * 0.42); put(bar(q.color, 5), s.x, s.y, len, q.thick * 4 * k, q.a); put(bar('#ffffff', 5), s.x, s.y, len * 0.5, q.thick * 2 * k, q.a);
      if (q.slant) put(bar(q.slant.color || '#ff5f7c', 5), s.x, s.y, len * 0.9, q.thick * 4 * k, q.a * def(q.slant.a, 0.5), def(q.slant.deg, 7) * D2R);
    }
    if (c.a > 0.002) {
      for (let i = 0; i < c.rays; i++) { const sd = def(o.seed, 5), an = (i + 0.7 * R(sd, i, 21)) / c.rays * TAU; put(bar(mixc(c.color, c.halo, 0.4), 5), s.x, s.y, c.r * lerp(5, 15, Math.pow(R(sd, i, 22), 2)) * k * Math.sqrt(c.a), c.r * 0.14 * k, c.a * lerp(0.25, 0.7, R(sd, i, 23)), an); }
      const D = c.r * 4.4 * k * Math.sqrt(c.a), keep = cl(c.keep); put(gauss(c.color, 4), s.x, s.y, D, D, c.a * (1 - keep)); put(gauss('#ffffff', 5), s.x, s.y, D * 0.55, D * 0.55, c.a * (1 - keep));
      if (keep > 0) { ctx.globalCompositeOperation = 'color-dodge'; put(gauss(c.color, 4), s.x, s.y, D, D, c.a * keep); ctx.globalCompositeOperation = 'screen'; }        // 减淡：底下的黑线还是黑的
    }
    for (const p of s.chips.a > 0.002 ? s.chips.items : []) { put(chip(p.flip), p.x, p.y, p.len, p.w, p.a, p.ang * D2R); put(chip(p.flip), p.x, p.y, p.len * 1.5, p.w * 2.6, p.a * 0.22, p.ang * D2R); }
    ctx.restore();
    return s;
  }

  // ================================================================ 粒子
  /** 幂律：均匀的 r 变成直径，连续、小的多 */
  function powerSize(r, lo, hi, k) { if (Math.abs(k - 1) < 1e-6) return lo * Math.pow(hi / lo, r); const p = 1 - k; return Math.pow(Math.pow(lo, p) + r * (Math.pow(hi, p) - Math.pow(lo, p)), 1 / p); }
  /** 撒一把：和帧号无关的那部分（2D 和 three.js 两版共用） */
  function motesField(o) {
    const n = def(o.n, 90), [lo, hi] = def(o.size, [1, 30]), kf = def(o.falloff, 1.2), seed = def(o.seed, 11), front = def(o.front, 0.16), L = [];
    if (!(n >= 0) || !(lo > 0) || !(hi >= lo)) throw err('motes: n ≥ 0，size 写成 [小, 大] 且都大于 0');
    const sp = def(o.speed, [1, 7]), wind = def(o.wind, -60), spr = def(o.spread, 22), sh = def(o.sharpTo, 5), cols = [].concat(def(o.color, ['#ffb066', '#ff8a3c', '#ffd9a0']));
    if (typeof o.color !== 'string' && Array.isArray(o.color) && typeof o.color[0] === 'number') { cols.length = 0; cols.push(o.color); }
    for (let i = 0; i < n; i++) {
      const q = (m) => R(seed, i, m), d = hi > lo ? powerSize(q(1), lo, hi, kf) : lo, rank = hi > lo ? Math.sqrt((d - lo) / (hi - lo)) : 0.5;
      const u = cl(0.72 * rank + 0.42 * q(2) - 0.07);        // 近远：大的多半近，不是死对应
      const v = lerp(sp[0], sp[1], cl((o.order === 'small' ? 1 - rank : u) * 0.8 + 0.2 * q(3))), an = (wind + spr * (2 * q(4) - 1)) * D2R;
      L.push({ i, d, u, rank, soft: cl(def(o.soft, 1)) * sm((d - sh) / Math.max(1, 30 - sh)), rx: q(5), ry: q(6), rz: q(7), vx: Math.cos(an) * v, vy: Math.sin(an) * v, wp: lerp(40, 95, q(8)), wo: q(9), ord: q(10), tw: q(11), front: q(12) < front * (0.35 + 1.5 * u), col: cols[Math.floor(q(13) * cols.length) % cols.length], al: lerp(0.7, 1, q(14)) });
    }
    return L;
  }
  let memo = { key: '', L: [] };
  const KEYS = ['n', 'size', 'falloff', 'seed', 'front', 'speed', 'wind', 'spread', 'sharpTo', 'color', 'soft', 'order'];
  function fieldOf(o) { const key = JSON.stringify(KEYS.map((k) => def(o[k], null))); if (memo.key !== key) memo = { key, L: motesField(o) }; return memo.L; }
  function motesAt(f, o0) {
    const o = pick(o0, f), A = cl(num(o.amount, f, 1, 'motes.amount')); if (!(A > 0)) return [];
    const L = fieldOf(o), box = boxOf(o, f), hi = def(o.size, [1, 30])[1], pad = def(o.pad, hi * 2 + 60), bw = box[2] + 2 * pad, bh = box[3] + 2 * pad, sh = def(o.shutter, 0.5), tr = def(o.trail, 1), wb = def(o.wobble, 5), a0 = def(o.a, 1), px = def(o.parallax, [0.5, 1.8]), out = [];
    const camAt = (x) => (typeof o.cam === 'function' ? o.cam(x) : o.cam) || null, cs = [camAt(f - sh / 2), camAt(f), camAt(f + sh / 2)], E = o.emit, seed = def(o.seed, 11);
    const mod = (a, b) => a - Math.floor(a / b) * b;
    for (const p of L) {
      const shown = cl((A * 1.2 - p.ord) / 0.2); if (shown <= 0) continue;                                                      // 强度往下走：一颗一颗没
      let at, life = 1;
      if (E) {
        const t0 = def(E.at, 0) + def(E.over, 2) * p.rx, sp = def(E.speed, [14, 60]), v = lerp(sp[0], sp[1], cl(0.75 * (1 - p.rank) + 0.35 * p.ry)), an = (def(E.dir, -90) + def(E.spread, 70) * (2 * p.rz - 1)) * D2R, lf = def(E.life, [14, 40]), T = lerp(lf[0], lf[1], p.tw), dr = def(E.drag, 0.11), gr = def(E.grav, 0.35), r0 = def(E.r, 20) * Math.sqrt(p.wo);
        const t = f - t0; if (t < 0 || t > T) continue; life = sm(t / 1.2) * sm((T - t) / (T * 0.45));
        at = (x) => { const tt = Math.max(0, x - t0), e = (1 - Math.exp(-dr * tt)) / dr; return [E.x + Math.cos(an) * (r0 + v * e) + Math.sin(TAU * (tt / p.wp + p.wo)) * wb * cl(tt / 12), E.y + Math.sin(an) * (r0 + v * e) + gr * (tt - e) / dr]; };
      } else {
        const pk = lerp(px[0], px[1], p.u), raw = (x, c) => [p.rx * bw + p.vx * x + Math.sin(TAU * (x / p.wp + p.wo)) * wb + (c ? c.x * pk : 0), p.ry * bh + p.vy * x + Math.cos(TAU * (x / (p.wp * 1.3) + p.wo)) * wb * 0.6 + (c ? c.y * pk : 0)];
        const c = raw(f, cs[1]), wx = mod(c[0], bw) - c[0], wy = mod(c[1], bh) - c[1];                                          // 三个子帧用同一圈，绕回去的那格不会拉出长条
        at = (x, cc) => { const q = raw(x, cc); let X = box[0] - pad + q[0] + wx, Y = box[1] - pad + q[1] + wy; if (cc && cc.s != null) { const z = 1 + (cc.s - 1) * pk, cx = def(cc.cx, 960), cy = def(cc.cy, 540); X = cx + (X - cx) * z; Y = cy + (Y - cy) * z; } return [X, Y]; };
      }
      const a = at(f - sh / 2, cs[0]), m = at(f, cs[1]), b = at(f + sh / 2, cs[2]), dx = (b[0] - a[0]) * tr, dy = (b[1] - a[1]) * tr, len = Math.hypot(dx, dy);
      const z = !E && cs[1] && cs[1].s != null ? 1 + (cs[1].s - 1) * lerp(px[0], px[1], p.u) : 1, d = p.d * Math.max(0.2, z);
      let al = a0 * p.al * shown * life * lerp(1, 0.78, p.soft) * (1 - 0.24 * (0.5 + 0.5 * Math.sin(TAU * (f / (p.wp * 0.55) + p.tw)))) * (d < 1.6 ? d / 1.6 : 1) * (d / (d + 0.45 * len));
      for (const g of o.guard || []) { const e = Math.hypot((m[0] - g.x) / g.rx, (m[1] - g.y) / g.ry); al *= 1 - def(g.k, 0.85) * (1 - sm((e - 0.75) / 0.5)); }
      const rr = d + len; if (!(al > 0.004) || m[0] < box[0] - rr || m[0] > box[0] + box[2] + rr || m[1] < box[1] - rr || m[1] > box[1] + box[3] + rr) continue;
      out.push({ i: p.i, x: m[0], y: m[1], d: Math.max(1.6, d), len, ang: Math.atan2(dy, dx), soft: p.soft, a: al, u: p.u, front: p.front, col: p.col });
    }
    return out;
  }
  const dot = (col, lv, hot) => sprite(`d:${rgb(col)}:${lv}:${hot}`, 96, 96, (g) => {                                           // 一颗：硬的有实心和窄边，虚的是一团
    const s = lv / 8, core = mixc(col, [255, 240, 188], hot * (1 - s)), gr = g.createRadialGradient(48, 48, 0, 48, 48, 48);
    for (let i = 0; i <= 14; i++) { const r = i / 14, hard = 1 - sm((r - 0.52) / 0.46), bl = 0.9 * (1 - sm(r * 1.02)) ; gr.addColorStop(r, css(mixc(core, col, sm(r * 1.25)), cl(lerp(hard, bl, s)))); }
    g.fillStyle = gr; g.fillRect(0, 0, 96, 96);
  });
  function drawMotes(g, list, o) {
    const hot = def(o.hot, 0.75);
    for (const p of list) {
      const im = dot(p.col, Math.round(p.soft * 8), hot), d = p.d * lerp(1.12, 1.5, p.soft); g.globalAlpha = cl(p.a);             // 虚的一团外圈很淡，画大一点看起来才是这么大
      if (p.len < 0.6) { g.drawImage(im, p.x - d / 2, p.y - d / 2, d, d); continue; }
      g.save(); g.translate(p.x, p.y); g.rotate(p.ang); const h = p.len / 2;                                                    // 拖影：两个半圆中间拉直
      g.drawImage(im, 0, 0, 48, 96, -h - d / 2, -d / 2, d / 2, d); g.drawImage(im, 47, 0, 2, 96, -h, -d / 2, p.len, d); g.drawImage(im, 48, 0, 48, 96, h, -d / 2, d / 2, d); g.restore();
    }
    g.globalAlpha = 1;
  }
  function motes(ctx, f, o0) {
    checkCtx(ctx, 'T3.fx.motes');
    const o = pick(o0, f); if (dead('motes', o)) return null;
    const L = motesAt(f, o0); if (!L.length) return null;
    const st = stageOf(o), box = boxOf(o, f), pass = def(o.pass, 'all'), back = pass === 'front' ? [] : L.filter((p) => !p.front), fr = pass === 'back' ? [] : L.filter((p) => p.front);
    ctx.save(); ctx.beginPath(); ctx.rect(box[0], box[1], box[2], box[3]); ctx.clip(); ctx.globalCompositeOperation = def(o.blend, 'screen');
    const oc = o.occluder;
    if (back.length && oc) {
      const g = scratch('motes', ctx, st); g.globalCompositeOperation = 'lighter'; drawMotes(g, back, o); g.globalCompositeOperation = 'destination-out'; g.globalAlpha = 1;
      if (typeof oc === 'function') oc(g); else if (sizeOk(oc)) g.drawImage(oc, 0, 0, st[0], st[1]);
      ctx.drawImage(g.canvas, 0, 0, st[0], st[1]);
    } else drawMotes(ctx, back, o);
    drawMotes(ctx, fr, o); ctx.restore();
    return { n: back.length + fr.length, back: back.length, front: fr.length };
  }

  // ================================================================ 世界点投到屏幕
  const CAMS = new WeakMap();
  function camPoint(doc, f, p, o) {
    if (!doc || !Array.isArray(doc.frames) || !doc.frames.length) throw err('camPoint: doc 不是 cam_export.py 导出的摄影机 json');
    let fr = CAMS.get(doc); if (!fr) { fr = doc.frames.slice().sort((a, b) => a.f - b.f); CAMS.set(doc, fr); }
    const st = (o && o.stage) || [1920, 1080], x = cl(f + ((o && o.offset) || 0), fr[0].f, fr[fr.length - 1].f);
    let i = 0; while (i < fr.length - 2 && fr[i + 1].f <= x) i++;
    const one = (k) => {
      const X = p[0] - k.m[12], Y = p[2] - k.m[13], Z = -p[1] - k.m[14], m = k.m, cx = m[0] * X + m[1] * Y + m[2] * Z, cy = m[4] * X + m[5] * Y + m[6] * Z, d = -(m[8] * X + m[9] * Y + m[10] * Z), t = Math.tan(k.fov * Math.PI / 360), un = k.sensorFit === 'VERTICAL' ? st[1] : st[0], s = k.shift || [0, 0];
      return { x: (cx / (d * t * k.aspect) + 1) / 2 * st[0] - s[0] * un, y: (1 - cy / (d * t)) / 2 * st[1] + s[1] * un, d };
    };
    const a = one(fr[i]), b = fr[i + 1]; if (!b) return a; const w = (x - fr[i].f) / (b.f - fr[i].f); if (!(w > 0)) return a;
    const c = one(b); return { x: lerp(a.x, c.x, w), y: lerp(a.y, c.y, w), d: lerp(a.d, c.d, w) };
  }

  leak.at = leakAt; leak.palettes = Object.keys(PAL); tiles.at = tilesAt; fringe.at = fringeAt; anamorphic.at = flareAt; motes.at = motesAt; motes.field = motesField; motes.powerSize = powerSize; motes.num = num;
  for (const fn of [leak, tiles, fringe, anamorphic, motes]) Object.freeze(fn);
  T3.fx = Object.freeze(Object.assign({}, prevFx, { leak, tiles, fringe, anamorphic, motes, camPoint }));
  if (registry && Array.isArray(registry.modules)) registry.modules.push('light');
})();
