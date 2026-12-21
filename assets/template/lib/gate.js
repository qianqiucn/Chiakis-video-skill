/* lib/gate.js — 画幅框 T3.gate：整组画面逐帧裁成任意几扇窗，边外可放平面件（黑边、压暗、白纸、描边、角标）。
 *
 * 做什么
 *   片中把画幅换一下：黑边压进来 / 张开、一扇小窗踩拍跳、裂成几格、圆窗、竖窗、小窗撑满。
 *   裁的是装着所有层的外框，或在最上面盖一张按窗挖洞的板（逐层裁会让 3D 画面中间整片变黑）。
 *
 * 加载（只在要换画幅的片里加；不加载时 engine.js 一字不变）
 *   engine.js、gsap、ez.js 之后，所有段落之前：<script src="lib/gate.js"></script>，
 *   再加一个段落文件（如 segments/gate_film.js）写 T3.gate.group(...)。
 *   engine.js 的 boot 里建段落层那一行，父级已是 (T3.gate && T3.gate.host && T3.gate.host(s, stage)) || stage。
 *
 * API（尺寸都是设计像素 1920×1080；本文件不碰 T3.RS，2K 由工程的 rs2k 垫片放大）
 *   窗  { x, y, w, h, r 圆角, skew 上边比下边往右错的 px, rot 角度 }；圆窗 = w == h == 2r。
 *   键  { f 第几格起, dur 走几格（0 = 这一格硬跳）, ease T3.EZ 名或 GSAP 名（默认 expoOut）,
 *         wins:[窗…], drift:{ x|y|w|h… 每格再走多少 } }
 *       每一键都从「上一键此刻的值」走到「这一键的目标」，上一键的慢漂不停 → 打断、重叠、慢而不停都接得住。
 *       窗数变多变少也行，多出来的从自己的中线长出、少掉的收回中线。
 *   T3.gate.full()                   → 满幅一扇窗
 *   T3.gate.bars(px)                 → 上下黑边各 px 的一扇宽窗
 *   T3.gate.strips(c, gap, each)     → c 个竖格，缝 gap px；each(i) 给每格补字段（y、h、skew…）
 *   T3.gate.at(id, f)                → 组 id 在第 f 格的窗数组（裁切标、标签、字幕带跟着它画）
 *   T3.gate.path(wins)               → Path2D（描边、花边用；和裁口是同一条，永远对得齐）
 *   T3.gate.group(id, o)             → 建组。o：
 *       z:[低,高]       收哪些层（默认 [-Infinity, 899]）；named:true 的组只收写了 gate:'<id>' 的段落
 *       mode:'matte'    盖板：在最上面按窗挖洞。边外可黑、半透明黑（压暗，a<1）、白、自己画纸（out().paint）。能带快门软边
 *            'clip'     真裁：给外框 clip-path，边外是透明，露出更底下的层或另一组画；不能软边
 *       keys            键数组（至少一键）
 *       out(f, wins)    → { c:'#000', a:1, paint?(ctx, f, wins) }，盖板模式的边外
 *       shutter         0 关；0.5 = 边动得快的那几格带拖影（前半格取 8 个位置求平均）；硬跳的那一格不拖
 *       move(f, wins)   → { x, y, s } 窗里的画整体跟着移 / 缩（真裁模式，两幅画同屏用）
 *       draw(ctx, f, wins, path)  边上和边外的件
 *       edgeZ           盖板层的 z（默认 900）；film_fade（999）留在框外照旧盖住一切
 *   写了 gate:null 的段落不进任何框（字幕、越界的件）；写了 gate:'B' 的进名为 B 的组。
 *   T3.gate._ = { wins, corners, d, isFull, mix, line }  纯函数，给 scripts/test_gate.mjs 测
 *
 * 用哪几拍：边落在音乐的拍点或切点上；踩拍硬跳（dur:0）用于「小窗踩着鼓点跳」；张开 7–9 格 expoOut，收窗 8–10 格 sine。
 * 常见用法（A8 以后的还没进过成片）：
 *   · 黑边压进来再张开（A1 A2）：129→54→29→17→10→4→0、129→61→40→28→18→12→7→3→0。
 *     张开后常接人物大画或片名主视觉，别写成准数。
 *   · 一级一级收窗，最后剩一条（A6）；压成细条再长出（A7：旧景没有被压窄，是一格切黑、只留一条带，别多做一段挤压）。
 *   · 小窗踩拍跳（A8）、空框先跳三下（A9）、圆窗（A12）。一条缝再整个打开（A10：横缝先慢裂、中间冲开；竖缝是往右单边开，不是从中线往两边长）。
 *   · 裂成几格、分格线接力（A11）：慢段每格仍走 3–5 px，用横线做；竖线容易有几格几乎停住。
 *     「先硬换成无缝几格再张缝」没进过成片，先试一格。
 *
 * 坑
 *   · 框里的层 z 要连着：一个不进框的层若 z 夹在中间，会被排到整组上面。要么进框，要么 z 提到盖板之上（>900）。
 *   · iframe 建好就不能搬父节点（会重载）：进哪个框在建页面时定，不在播放中挪。
 *   · 斜格不留缝时会露一条发丝线：裂开前的「没缝几格」用直边，斜切从张缝那一键才开始。
 *   · 同一格里先硬换再补间：两条键 f 写一样，硬换的写前面。
 *   · 3D 镜头渲的是满幅，收窄不用重渲；两幅画同屏要在交接处各多渲十几到二十几格。
 *   · 没测：rot 旋转、paint 画纸、整片真工程的渲染耗时。
 *
 */
(function () {
  'use strict';
  const T3 = window.T3, W = 1920, H = 1080, G = {}, SUB = 8, n = (v, d) => (v == null ? d : v);
  if (!T3) throw new Error('lib/gate.js: engine.js is not loaded: load it first');
  const norm = (w) => ({ x: w.x, y: w.y, w: w.w, h: w.h, r: n(w.r, 0), skew: n(w.skew, 0), rot: n(w.rot, 0) });
  const mix = (a, b, k) => { const o = {}; for (const p in b) o[p] = a[p] + (b[p] - a[p]) * k; return o; };
  const line = (w) => Object.assign({}, w, w.w >= w.h ? { y: w.y + w.h / 2, h: 0 } : { x: w.x + w.w / 2, w: 0 });   // 多出来 / 少掉的窗：从自己的中线长出、收回
  function wins(keys, f, i = keys.length - 1) {
    while (i > 0 && f < keys[i].f) i--;
    const K = keys[i], end = K.f + n(K.dur, 0), d = K.drift || {};
    const to = K.wins.map((w) => { const o = norm(w); for (const p in d) o[p] += d[p] * (f - end); return o; });
    if (i === 0 || !K.dur) return to;
    const e = T3.EZ.at(f, K.f, K.dur, K.ease || 'expoOut'); if (f >= end) return to;
    const from = wins(keys, f, i - 1), out = [];
    for (let j = 0; j < Math.max(from.length, to.length); j++) out.push(mix(from[j] || line(to[j]), to[j] || line(from[j]), e));
    return out;
  }
  const corners = (w) => {
    const cx = w.x + w.w / 2, cy = w.y + w.h / 2, a = w.rot * Math.PI / 180, c = Math.cos(a), s = Math.sin(a);
    return [[w.x + w.skew, w.y], [w.x + w.w + w.skew, w.y], [w.x + w.w, w.y + w.h], [w.x, w.y + w.h]].map(([x, y]) => [cx + (x - cx) * c - (y - cy) * s, cy + (x - cx) * s + (y - cy) * c]);
  };
  function d(w) {                                                          // 一扇窗 → SVG 路径串；裁口、盖板、描边都用它
    if (w.w <= 0 || w.h <= 0) return '';
    const q = corners(w), r = Math.min(w.r, w.w / 2, w.h / 2), s = [];
    q.forEach((p, i) => {
      if (r < 0.5) { s.push((i ? 'L' : 'M') + p[0].toFixed(2) + ' ' + p[1].toFixed(2)); return; }
      const a = q[(i + 3) % 4], b = q[(i + 1) % 4], la = Math.hypot(a[0] - p[0], a[1] - p[1]), lb = Math.hypot(b[0] - p[0], b[1] - p[1]);
      const cs = ((a[0] - p[0]) * (b[0] - p[0]) + (a[1] - p[1]) * (b[1] - p[1])) / (la * lb), t = r / Math.tan(Math.acos(cs) / 2);
      const u = [p[0] + (a[0] - p[0]) * t / la, p[1] + (a[1] - p[1]) * t / la], v = [p[0] + (b[0] - p[0]) * t / lb, p[1] + (b[1] - p[1]) * t / lb];
      s.push((i ? 'L' : 'M') + u.map((x) => x.toFixed(2)).join(' '), `A${r.toFixed(2)} ${r.toFixed(2)} 0 0 1 ${v.map((x) => x.toFixed(2)).join(' ')}`);
    });
    return s.join('') + 'Z';
  }
  const isFull = (ws) => ws.length === 1 && ws[0].x <= 0 && ws[0].y <= 0 && ws[0].x + ws[0].w >= W && ws[0].y + ws[0].h >= H && !ws[0].rot && !ws[0].skew && !ws[0].r;
  const box = (p) => T3.el('div', { position: 'absolute', left: 0, top: 0, width: W + 'px', height: H + 'px', transformOrigin: '0 0' }, p);
  const err = (m) => new Error('lib/gate.js: ' + m);
  const grp = (id) => { if (!G[id]) throw err(`unknown gate group "${id}" (T3.gate.group('${id}', …) must run before it is used)`); return G[id]; };
  const gate = (T3.gate = {
    full: () => [{ x: 0, y: 0, w: W, h: H }],
    bars: (px) => [{ x: 0, y: px, w: W, h: H - 2 * px }],                  // 上下黑边各 px
    strips: (c, gap = 0, each = () => ({})) => Array.from({ length: c }, (_, i) => { const w = (W - gap * (c - 1)) / c; return Object.assign({ x: i * (w + gap), y: 0, w, h: H }, each(i)); }),
    at: (id, f) => wins(grp(id).keys, f),                                  // 别的层（裁切标、标签、字幕带）问它边在哪
    path: (ws) => new Path2D(ws.map((w) => d(norm(w))).join('')),
    host(s, stage) {
      if (typeof s.gate === 'string' && !G[s.gate]) throw err(`segment "${s.id}" says gate:'${s.gate}', but no such group exists (T3.gate.group runs before the page boots)`);
      const g = s.gate === null ? null : s.gate ? G[s.gate] : Object.values(G).find((q) => !q.named && s.z >= q.z[0] && s.z <= q.z[1]);
      if (!g) return null;
      if (!g.clip) { g.clip = box(stage); g.clip.dataset.gate = g.id; g.pic = box(g.clip); }
      return g.pic;
    },
    group(id, o) {
      if (!o || !Array.isArray(o.keys) || !o.keys.length) throw err(`group "${id}": keys must be a non-empty array`);
      if (o.mode && o.mode !== 'matte' && o.mode !== 'clip') throw err(`group "${id}": mode is 'matte' or 'clip', not "${o.mode}"`);
      const g = (G[id] = Object.assign({ id, z: [-Infinity, 899], mode: 'matte', out: () => ({ c: '#000', a: 1 }) }, o)), tmp = document.createElement('canvas'); tmp.width = W; tmp.height = H;
      const fs = g.keys.map((K) => K.f), f1 = Math.max(...g.keys.map((K) => K.f + n(K.dur, 0)));
      if (T3.part) T3.part('gate_' + id, { group: '开口换版', name: '画幅边', seg: 'gate_' + id });
      if (T3.motionProbe && f1 > Math.min(...fs)) {                        // 窗一的位置登记成动作：审片室和曲线表看得见
        T3.motionProbe('gate.' + id, Math.min(...fs), f1, (f) => { const w = wins(g.keys, f)[0] || { x: 0, y: 0, w: 0, h: 0 }; return { x: w.x, y: w.y, w: w.w, h: w.h }; },
          { kind: 'transition', seg: 'gate_' + id, part: 'gate_' + id, name: '画幅边', does: '整组画面按窗裁，边外放平面件', role: '交接' });
      }
      T3.register({ id: 'gate_' + id, gate: null, z: n(o.edgeZ, 900), start: T3.T0, end: T3.T1 + 1,
        init(l) { const c = (this.c = T3.el('canvas', { position: 'absolute', left: 0, top: 0, width: W + 'px', height: H + 'px', pointerEvents: 'none' }, l)); c.width = W; c.height = H; },
        render(t) {
          const f = T3.frame(t), ws = wins(g.keys, f), open = isFull(ws), c = this.c.getContext('2d'), P = g.move && g.move(f, ws);
          const hidden = !!(T3.partOff && T3.partOff('gate_' + id));        // 审片室关掉这一组：不裁、不画盖板和边上的件（clip 也不留）
          if (g.clip) { g.clip.style.clipPath = !hidden && g.mode === 'clip' && !open ? `path('${ws.map(d).join('') || 'M0 0Z'}')` : 'none'; g.pic.style.transform = !hidden && P ? `translate(${P.x}px,${P.y}px) scale(${P.s})` : 'none'; }
          c.setTransform(1, 0, 0, 1, 0, 0); c.clearRect(0, 0, W, H);
          if (hidden) return;
          const o2 = g.out(f, ws), N = g.shutter ? SUB : 1, cut = g.keys.reduce((m, K) => (!K.dur && K.f <= f ? K.f : m), 0);   // 快门不跨硬跳的那一格
          if (g.mode === 'matte' && o2.a > 0 && !(open && (!g.shutter || isFull(wins(g.keys, Math.max(cut, f - g.shutter)))))) {
            const k = tmp.getContext('2d'); c.save(); c.globalCompositeOperation = 'lighter'; c.globalAlpha = o2.a / N;
            for (let i = 0; i < N; i++) {                                   // 快门：前半格里取 8 个边的位置求平均
              k.globalCompositeOperation = 'source-over'; k.clearRect(0, 0, W, H); if (o2.paint) o2.paint(k, f, ws); else { k.fillStyle = o2.c; k.fillRect(0, 0, W, H); }
              k.globalCompositeOperation = 'destination-out'; k.fillStyle = '#000'; wins(g.keys, Math.max(cut, f - (g.shutter || 0) * i / N)).forEach((w) => k.fill(new Path2D(d(w))));
              c.drawImage(tmp, 0, 0);
            }
            c.restore();
          }
          if (g.draw) g.draw(c, f, ws, gate.path(ws));                      // 描边、花边、角标、边外的件
        } });
      return g;
    },
  });
  gate._ = Object.freeze({ wins, corners, d, isFull, mix, line });
})();
