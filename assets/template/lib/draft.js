/* lib/draft.js — 制图和星轨的构图件 T3.draft：同心刻度环、转花、长尾弧线、贯穿斜线、取景框、切刀大字、小签。
 * 都是「画在 ctx 上、只看参数」的纯函数，u = 0..1 的进度，尺寸写 1920×1080 设计像素；c 是给颜色的函数 (alpha) => css 颜色，用 T3.draft.ink / paper 或自己写。
 *   T3.draft.rings(ctx, x, y, k, u, rot, c, { a, dot })      一套同心环，各自扫出来、各自转，三圈带刻度；k 整体放大
 *   T3.draft.rose(ctx, x, y, R, u, rot, c, a, { n, q, w })   一叠椭圆一条条转开，叠出花一样的曲线。要慢转，快了会糊没
 *   T3.draft.comet(ctx, x, y, R, head, len, w, color)        贴着圆弧甩过去的长尾，头粗尾细；head 是头的角度（弧度）
 *   T3.draft.rays(ctx, x, y, u, c, { a, angle })             从中心往两头射的大斜线
 *   T3.draft.brackets(ctx, x, y, w, h, L, color, lw)         取景框四角
 *   T3.draft.slab(ctx, text, x, y, size, color, u, { font, n, off, drift, dir, far, align })   大字横切几刀，每条从自己那边冲进来对齐，留一点错位、一直在挪
 *   T3.draft.tag(ctx, text, x, y, size, { font, bg, fg, align })   压在画面上的小签，自带底色
 *   T3.draft.go(u, { a, b, i, o })                           快—慢不停—快的进度：前 i 段走掉 a，中间慢慢走 b，最后加速走完
 * 用在版面骨架、片头、转场前后的空处。线宽 1–2 px 最像图纸；缩到手机大小看一眼，看不见就加深，不加粗。 */
(function () {
  const T3 = window.T3, TAU = Math.PI * 2; if (!T3) throw new Error('lib/draft.js: load engine.js first');
  const cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), eo = (x, p = 3) => 1 - Math.pow(1 - cl(x), p), ei = (x, p = 3) => Math.pow(cl(x), p), mix = (a, b, k) => a + (b - a) * k;
  const back = (x, s = 1.5) => { x = cl(x); if (x <= 0) return 0; x -= 1; return x * x * ((s + 1) * x + s) + 1; };
  const arc = (g, x, y, r, a0, a1, c, w) => { if (r <= 0 || a1 <= a0) return; g.strokeStyle = c; g.lineWidth = w; g.beginPath(); g.arc(x, y, r, a0, a1); g.stroke(); };
  const RR = [[118, 1.1, 0.62], [148, 1, 0.34], [226, 1.4, 0.55], [236, 1, 0.3], [318, 1, 0.42], [420, 1.2, 0.5], [432, 1, 0.24], [560, 1, 0.4], [700, 1.3, 0.42], [860, 1, 0.3], [1040, 1.2, 0.34], [1240, 1, 0.24]];
  const D = {
    ink: (a) => `rgba(11,13,19,${cl(a)})`, paper: (a) => `rgba(255,255,255,${cl(a)})`,
    go(u, { a = 0.74, b = 0.1, i = 0.38, o = 0.76 } = {}) { return u <= 0 ? 0 : u < i ? a * eo(u / i, 2.8) : u < o ? a + b * (u - i) / (o - i) : u < 1 ? a + b + (1 - a - b) * ei((u - o) / (1 - o), 2.1) : 1; },
    rings(g, x, y, k, u, rot, c, o = {}) {
      const al = o.a == null ? 1 : o.a; if (al <= 0.01) return; g.save();
      RR.forEach(([r, w, a], i) => { const e = eo((u - i * 0.022) / 0.5), a0 = rot * (i % 2 ? -1 : 0.7) + i * 0.9; if (e > 0) arc(g, x, y, r * k, a0, a0 + TAU * e, c(a * al), w); });
      for (const [r, n, l, m] of [[226, 60, 9, 5], [420, 120, 11, 10], [700, 180, 14, 10]]) {
        const e = eo((u - 0.08) / 0.6), rr = rot * (r === 420 ? -1.3 : 0.8); g.strokeStyle = c(0.5 * al); g.lineWidth = 1; g.beginPath();
        for (let i = 0; i < n * e; i++) { const q = rr + i / n * TAU, L = i % m ? l : l * 2.3, cs = Math.cos(q), sn = Math.sin(q); g.moveTo(x + cs * r * k, y + sn * r * k); g.lineTo(x + cs * (r * k + L), y + sn * (r * k + L)); } g.stroke();
      }
      [[318, 0.9, 7, 1.2], [560, 0.55, 5, -0.9], [860, 0.4, 8, 0.7], [1040, 0.32, 5, -0.6]].forEach(([r, len, w, v], i) => { const e = eo((u - 0.1 - i * 0.04) / 0.5), q = rot * v * 1.7 + i * 1.8; arc(g, x, y, r * k, q, q + len * e, c(0.86 * al), w); });
      if (o.dot) [[226, 0.7], [420, 2.4], [560, 4.1], [700, 5.3], [860, 1.2]].forEach(([r, a], i) => {
        const e = back((u - 0.16 - i * 0.03) / 0.3); if (e <= 0) return; const q = a + rot * (i % 2 ? 1.6 : -1.1), px = x + Math.cos(q) * r * k, py = y + Math.sin(q) * r * k;
        g.fillStyle = o.dot; g.strokeStyle = c(0.95 * al); g.lineWidth = 1.6; g.beginPath(); g.arc(px, py, 6 * e, 0, TAU); g.fill(); g.stroke(); arc(g, px, py, 14 * e, 0, TAU, c(0.4 * al), 1);
      });
      g.restore();
    },
    rose(g, x, y, R, u, rot, c, a, o = {}) {
      const n = o.n || 30, q = o.q || 0.4, e = eo(u / 0.62, 2.6); if (e <= 0 || a <= 0.005) return; g.save(); g.lineWidth = o.w || 1.5;
      for (let i = 0; i < n; i++) { const k = i / n, rr = R * (0.94 + 0.06 * Math.sin(k * TAU * 3)) * mix(0.5, 1, e); g.strokeStyle = c(a * (i % 5 ? 1 : 2.2)); g.beginPath(); g.ellipse(x, y, rr, rr * q, rot + k * Math.PI * e, 0, TAU); g.stroke(); }
      g.restore();
    },
    comet(g, x, y, R, head, len, w, col) { g.save(); g.strokeStyle = col; g.lineCap = 'round'; const n = 26, A = g.globalAlpha; for (let i = 0; i < n; i++) { const a = head - len * (1 - i / n), k = (i + 1) / n; g.globalAlpha = A * Math.pow(k, 1.4); g.lineWidth = w * (0.12 + 0.88 * k); g.beginPath(); g.arc(x, y, R, a, a + len / n + 0.004); g.stroke(); } g.restore(); },
    rays(g, x, y, u, c, o = {}) {
      const A = o.angle == null ? -32 * Math.PI / 180 : o.angle, al = o.a == null ? 1 : o.a; g.save();
      [[A, 1.8, 0.6, 0], [-A, 1, 0.34, 0], [A + Math.PI / 2, 1, 0.3, 0], [0, 1, 0.4, 0], [Math.PI / 2, 1, 0.3, 0], [A, 1, 0.26, 46], [A, 1, 0.22, -260], [-A, 1, 0.2, 260]].forEach(([a, w, k, d], i) => {
        const e = eo((u - i * 0.025) / 0.42) * 2300, nx = -Math.sin(a) * d, ny = Math.cos(a) * d, cs = Math.cos(a), sn = Math.sin(a); if (e <= 0) return; g.strokeStyle = c(k * al); g.lineWidth = w; g.beginPath(); g.moveTo(x + nx - cs * e, y + ny - sn * e); g.lineTo(x + nx + cs * e, y + ny + sn * e); g.stroke();
      }); g.restore();
    },
    brackets(g, x, y, w, h, L, c, lw = 2) { g.save(); g.strokeStyle = c; g.lineWidth = lw; for (const [a, b, p, q] of [[x, y, 1, 1], [x + w, y, -1, 1], [x, y + h, 1, -1], [x + w, y + h, -1, -1]]) { g.beginPath(); g.moveTo(a + p * L, b); g.lineTo(a, b); g.lineTo(a, b + q * L); g.stroke(); } g.restore(); },
    slab(g, s, x, y, z, col, u, o = {}) {
      const n = o.n || 3, h = z * 1.12, y0 = y - z * 0.92, dir = o.dir || 1; g.save(); g.fillStyle = col; g.font = o.font ? o.font.replace('$', z) : `900 ${z}px sans-serif`; g.textAlign = o.align || 'left';
      for (let i = 0; i < n; i++) { const e = eo((u - i * 0.05) / 0.42, 3.4), sd = i % 2 ? -1 : 1; if (e <= 0) continue; const dx = sd * dir * (1 - e) * (o.far || 1500) + sd * (o.off == null ? 11 : o.off) + (o.drift || 0) * u; g.save(); g.beginPath(); g.rect(-3000, y0 + h * i / n, 9000, h / n + 0.6); g.clip(); g.fillText(s, x + dx, y); g.restore(); }
      g.restore();
    },
    tag(g, s, x, y, z, o = {}) { g.save(); g.font = o.font ? o.font.replace('$', z) : `400 ${z}px monospace`; g.letterSpacing = '0.8px'; const w = g.measureText(s).width, X = o.align === 'right' ? x - w : x; g.fillStyle = o.bg || '#0b0d13'; g.fillRect(X - 10, y - z * 0.98, w + 20, z * 1.42); g.fillStyle = o.fg || '#fff'; g.fillText(s, X, y); g.restore(); },
  };
  T3.draft = Object.freeze(D);
})();
