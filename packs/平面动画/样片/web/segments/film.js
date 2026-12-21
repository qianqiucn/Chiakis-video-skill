// motion-sheet: work/动效表.md
// motion: original.dot-carry, original.slab-cut, original.block-tiling
/* 一个句号：一句话的句号，带着观众走过五版，最后变成播放键。12 秒 24 拍，四拍一版。 */
(function () {
  const W = 1920, H = 1080, RS = +((/[?&]rs=([\d.]+)/.exec(location.search) || [])[1]) || 1, D = T3.draft, PI = Math.PI, TAU = PI * 2, INK = '#0d0f15', PAPER = '#ece9e1', RED = '#e4412b', N = 288, B = 12;
  const cl = (x, a = 0, b = 1) => Math.min(b, Math.max(a, x)), mix = (a, b, k) => a + (b - a) * k, seg = (t, a, b) => cl((t - a) / (b - a)), eo = (x, p = 3) => 1 - Math.pow(1 - cl(x), p), ei = (x, p = 3) => Math.pow(cl(x), p), eio = (x) => { x = cl(x); return x * x * (3 - 2 * x); };
  const SF = "900 $px 'Noto Serif SC'", MF = "400 $px 'IBM Plex Mono'", ink = D.ink, pap = (a) => `rgba(236,233,225,${cl(a)})`, red = (a) => `rgba(228,65,43,${cl(a)})`;
  T3.hold(Promise.all([document.fonts.load("900 200px 'Noto Serif SC'", '一句话听拆排动变成片'), document.fonts.load("400 20px 'IBM Plex Mono'", '0123')]));
  const L = {}, cv = (n) => { let c = L[n]; if (!c) { c = document.createElement('canvas'); c.width = Math.round(W * RS); c.height = Math.round(H * RS); L[n] = c; } const g = c.getContext('2d'); g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.globalCompositeOperation = 'source-over'; g.clearRect(0, 0, c.width, c.height); g.setTransform(RS, 0, 0, RS, 0, 0); return g; };
  const disc = (g, x, y, r, c) => { if (r <= 0) return; g.fillStyle = c; g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }, bg = (g, c) => { g.fillStyle = c; g.fillRect(0, 0, W, H); };
  const word = (g, s, x, y, z, c, al = 'center') => { g.fillStyle = c; g.font = SF.replace('$', z); g.textAlign = al; g.fillText(s, x, y); }, mono = (g, s, x, y, z, c, al = 'left') => { g.fillStyle = c; g.font = MF.replace('$', z); g.textAlign = al; g.fillText(s, x, y); };
  // 一  一句话。  句号砸下来，涨成下一版的底
  function s1(g, b) {
    bg(g, INK); const u = b / 4, sh = D.go(u, { a: 0.6, b: 0.2, i: 0.3, o: 0.7 }), X = 1500 - 60 * sh, Y = 720, z = 0.9 + 0.26 * D.go(u, { a: 0.25, b: 0.6, i: 0.2, o: 0.9 }); g.save(); g.translate(X, Y); g.scale(z, z); g.translate(-X, -Y);
    { const k = Math.exp(-(b % 1) * 4); g.strokeStyle = pap(0.3 * k); g.lineWidth = 60 * k; g.beginPath(); g.arc(X, Y, 200 + 900 * eo((b % 1), 2), 0, TAU); g.stroke(); }
    D.rays(g, X, Y, u * 1.3, pap, { a: 0.5 }); D.rings(g, X, Y, 1.25, u * 1.1, 0.4 + 1.2 * u, pap, { a: 0.42 });
    ['一', '句', '话'].forEach((ch, i) => D.slab(g, ch, 90 + i * 430 - 90 * sh, 760, 500, PAPER, (b + 0.42 - i * 0.5) / 2.2, { font: SF, n: 3, off: 10, drift: -190, dir: i % 2 ? 1 : -1 }));
    const d = eo((b - 1.5) / 0.55, 3), r = mix(900, 78, d) * (b >= 1.5 ? 1 : 0) * (1 + 0.1 * Math.max(0, 1 - Math.abs(b - 2.2) * 3)); if (r > 0) { g.globalAlpha = eo((b - 1.5) / 0.3); disc(g, X, mix(-300, Y, d), r, RED); g.globalAlpha = 1; }
    D.comet(g, X, Y, 190, 1 + 7 * sh, 2, 9, RED); D.comet(g, X, Y, 330, 4 - 5 * sh, 1.5, 5, PAPER);
    g.restore(); mono(g, 'FROM ONE SENTENCE', 96, 130, 26, pap(0.9)); mono(g, String(Math.floor(b * B)).padStart(3, '0') + ' / 288', 1824, 130, 26, pap(0.9), 'right');
    const o = ei(seg(b, 3.1, 4), 2.6); if (o > 0) disc(g, X, Y, 78 + 2100 * o, RED);
  }
  // 二  听  鼓面跟着拍子鼓，第三拍整屏反色
  function s2(g, b) {
    const inv = b >= 2, P = inv ? INK : PAPER, K = inv ? pap : ink, u = b / 4, k = Math.exp(-(b % 1) * 4.2), X = mix(1440, 1330, D.go(u)), Y = 560, R = 236 + 84 * k;
    bg(g, b < 0.9 ? RED : P); if (b < 0.9) { g.save(); g.beginPath(); g.arc(X, Y, 2100 * eo(b / 0.75, 2.2), 0, TAU); g.clip(); bg(g, P); }
    word(g, '听', mix(540, 480, D.go(u)), 900, 940, K(0.96)); D.rose(g, X, Y, 1050 + 120 * k, 0.3 + u, 0.12 * b, K, 0.4, { q: 0.46, n: 36 }); D.rings(g, X, Y, 0.95 + 0.14 * k, 0.4 + u, 0.9 * u, K, { a: 0.95, dot: P }); if (b < 0.9) g.restore();
    for (let i = 0; i < 4; i++) { const w = b - i; if (w > 0 && w < 1.3) { g.strokeStyle = K(0.85 * (1 - w / 1.3)); g.lineWidth = 26 * (1 - w / 1.3); g.beginPath(); g.arc(X, Y, 250 + 1100 * eo(w / 1.3, 2), 0, TAU); g.stroke(); } }
    disc(g, X, Y, R, RED); D.comet(g, X, Y, 420, -1 + 6 * D.go(u, { a: 0.5, b: 0.24 }), 2.2, 14, K(1));
    // 真波形：这一段鼓的四个起音
    g.strokeStyle = P; g.lineWidth = 7; g.beginPath(); for (let x = -R; x <= R; x += 3) { const e = Math.cos(x / R * PI / 2), y = Math.sin(x * 0.055 + b * 9) * (30 + 130 * k) * e; if (x === -R) g.moveTo(X + x, Y + y); else g.lineTo(X + x, Y + y); } g.stroke();
    mono(g, '120 BPM', 1824, 130, 26, K(0.95), 'right'); mono(g, 'BEAT ' + (Math.floor(b) + 5), 1824, 172, 26, K(0.95), 'right');
  }
  // 三  拆  288 格全在这里，亮到第几格就是现在这一格
  function s3(g, b) {
    const f = 96 + b * B, u = b / 4, z = mix(1.5, 1, eo(b / 1.1, 3)) * (1 + 0.05 * u + 1.9 * ei(seg(b, 3.05, 4), 2.6)), cx = 960, cy = 540, C = 24, w = 72, h = 72; bg(g, PAPER);
    const hc = Math.floor(f) % C, hr = Math.floor(f / C), hx = 960 + (hc - 11.5) * w, hy = 540 + (hr - 5.5) * h, fx = mix(cx, hx, 0.35 + 0.65 * ei(seg(b, 2.9, 4), 1.6)), fy = mix(cy, hy, 0.35 + 0.65 * ei(seg(b, 2.9, 4), 1.6));
    g.save(); g.translate(cx, cy); g.scale(z, z); g.translate(-fx, -fy);
    for (let i = 0; i < N; i++) { const c = i % C, r = (i / C) | 0, x = 960 + (c - 11.5) * w, y = 540 + (r - 5.5) * h, e = eo((b - (Math.abs(c - 11.5) + Math.abs(r - 5.5)) * 0.03) / 0.5, 3); if (e <= 0) continue; const on = i <= f, beat = c % B === 0, s = (w - 8) * e; g.fillStyle = on ? (beat ? RED : INK) : 'rgba(13,15,21,.1)'; g.fillRect(x - s / 2, y - s / 2, s, s); }
    disc(g, hx, hy, 50 + 14 * Math.exp(-(b % 1) * 5), RED); disc(g, hx, hy, 15, PAPER); g.restore();
    const S = [['12', '秒'], ['24', '拍'], ['288', '格']], i = Math.min(2, Math.floor(b)); if (b < 3.2) { const q = b - i, x0 = i % 2 ? 90 : 1830, al = i % 2 ? 'left' : 'right', e = eo(q / 0.4, 3), out = i === 2 ? ei(seg(b, 2.85, 3.2), 2) : ei(seg(q, 0.82, 1), 2); g.save(); g.translate((i % 2 ? -1 : 1) * ((1 - e) * 1300 + out * 1500) + (i % 2 ? 1 : -1) * 40 * q, 0); const wd = i === 2 ? 1010 : 800, bx = i % 2 ? 60 : 1860 - wd; g.fillStyle = INK; g.fillRect(bx, 300, wd, 480); g.fillStyle = PAPER; g.font = SF.replace('$', 420); g.textAlign = 'left'; g.fillText(S[i][0], bx + 40, 690); const tw = g.measureText(S[i][0]).width; g.font = SF.replace('$', 170); g.fillStyle = RED; g.fillText(S[i][1], bx + 60 + tw, 690); g.restore(); }
  }
  // 四  排  四块版面每拍重排一次，句号顺着边滚
  const LAY = [[[0, 0, 1240, 1080], [1240, 0, 680, 520], [1240, 520, 680, 560]], [[0, 0, 640, 1080], [640, 0, 1280, 640], [640, 640, 1280, 440]], [[0, 0, 1920, 420], [0, 420, 900, 660], [900, 420, 1020, 660]], [[1160, 0, 760, 1080], [0, 0, 1160, 380], [0, 380, 1160, 700]]];
  function s4(g, b) {
    const i = Math.min(3, Math.floor(b)), q = b - i, A = LAY[(i + 3) % 4], Z = LAY[i], e = eo(q / 0.62, 3.2), dr = 22 * q, C = [INK, PAPER, RED], R = Z.map((z, k) => z.map((v, j) => mix(A[(k + (i ? 0 : 1)) % 3][j], v, e))); bg(g, PAPER);
    R.forEach((r, k) => { g.fillStyle = C[k]; g.fillRect(r[0] - 1, r[1] - 1, r[2] + 2, r[3] + 2); });
    const o = ei(seg(b, 3.3, 4), 2.2), big = o > 0 ? R[0].map((v, j) => mix(v, [0, 0, W, H][j], o)) : R[0];
    const top = () => { g.fillStyle = INK; g.fillRect(big[0] - 1, big[1] - 1, big[2] + 2, big[3] + 2); }; if (!o) top();
    const zi = () => { g.save(); g.beginPath(); g.rect(...big); g.clip(); word(g, '排', big[0] + big[2] / 2 - 30 + dr, big[1] + big[3] / 2 + 400, 1150, pap(1 - eio(o * 1.6))); g.restore(); }; if (!o) zi();
    const p = R[1]; g.save(); g.beginPath(); g.rect(...p); g.clip(); word(g, '版', p[0] + p[2] / 2 + 40 - dr, p[1] + p[3] / 2 + 250, 720, INK); g.strokeStyle = ink(0.75); g.lineWidth = 2; for (let k = 0; k < 40; k++) { const y = p[1] + ((k * 34 + b * 60) % 1360); g.beginPath(); g.moveTo(p[0], y); g.lineTo(p[0] + 150, y); g.stroke(); } g.restore();
    const c = R[2]; g.save(); g.beginPath(); g.rect(...c); g.clip(); D.rose(g, c[0] + c[2] / 2, c[1] + c[3] / 2, 620, 1, 0.1 * b, ink, 0.55, { q: 0.42, n: 28, w: 2 }); g.restore();
    const px = R[2][0] + R[2][2] / 2, py = R[2][1] + R[2][3] / 2, r = 120 + 26 * Math.exp(-q * 5); disc(g, px, py, r, PAPER); disc(g, px, py, r * 0.42, INK); D.comet(g, px, py, r + 46, b * 2.4, 2.6, 12, PAPER);
    mono(g, `LAYOUT ${i + 1}/4`, R[2][0] + 36, R[2][1] + 56, 26, ink(0.95));
    if (o > 0) { top(); zi(); disc(g, mix(px, 960 + 452 * 0.72, eio(o)), mix(py, 540, eio(o)), mix(r * 0.6, 33, eio(o)), RED); }                       // 黑块吃掉整屏，句号留在下一版的起点
  }
  // 五  动  全都转起来，越转越快
  function s5(g, b) {
    const u = b / 4, sp = 0.5 * b + 0.32 * b * b, z = mix(0.72, 1, eo(b / 1.2)) * (1 + 1.5 * ei(seg(b, 3.1, 4), 2.6)), X = 960, Y = 540; bg(g, INK); g.save(); g.translate(X, Y); g.scale(z, z); g.translate(-X, -Y);
    D.rose(g, X, Y, 1150, 0.5 + u, 0.16 * b, pap, 0.36, { q: 0.4, n: 40 }); D.rings(g, X, Y, 1.02, 0.5 + u, 1.2 * u, pap, { a: 0.9, dot: INK });
    for (let i = 5; i >= 0; i--) { const a = sp * 0.55 - i * (0.05 + 0.05 * b); g.save(); g.translate(X, Y); g.rotate(Math.sin(a) * 0.42); g.globalAlpha = i ? 0.5 - i * 0.075 : 1; g.font = SF.replace('$', 720); g.textAlign = 'center'; if (i) { g.strokeStyle = i % 2 ? RED : PAPER; g.lineWidth = 3; g.strokeText('动', 0, 262); } else { g.fillStyle = PAPER; g.fillText('动', 0, 262); } g.restore(); }
    [[452, 1, 26, 3.0], [610, -0.8, 18, 2.4], [770, 0.6, 14, 2], [930, -0.45, 10, 1.7]].forEach(([R, v, w, l], i) => { const q = sp * v * 2 + i * 1.7; if (v > 0) D.comet(g, X, Y, R, q, l, w, i ? PAPER : RED); else { g.save(); g.translate(X, Y); g.scale(1, -1); g.translate(-X, -Y); D.comet(g, X, Y, R, -q, l, w, PAPER); g.restore(); } });
    const q = sp * 2; disc(g, X + Math.cos(q) * 452, Y + Math.sin(q) * 452, 46, RED); g.restore();
    const o = ei(seg(b, 3.2, 4), 2.4); if (o > 0) { const s = 1 - o; const x = mix(X + Math.cos(q) * 452 * z, 960, o), y = mix(Y + Math.sin(q) * 452 * z, 470, o); disc(g, x, y, 46 * z + 1900 * o * (1 - 0), RED); }
  }
  // 六  片  句号成了播放键
  function s6(g, b) {
    const u = b / 4, e = eo(b / 0.85, 3), r = mix(1900, 232, e) + 14 * Math.exp(-(b % 1) * 5) * (b > 1 ? 1 : 0) - 10 * u, X = 960, Y = 440; bg(g, PAPER); D.rays(g, X, Y, b / 1.4, ink, { a: 0.7 }); D.rose(g, X, Y, 1120, b / 2, 0.1 * b, ink, 0.34, { q: 0.46, n: 36 }); D.rings(g, X, Y, 0.86 + 0.05 * u, b / 1.6, 0.8 * D.go(u, { a: 0.4, b: 0.5, i: 0.3, o: 0.99 }), ink, { a: 1, dot: PAPER });
    disc(g, X, Y, r, RED); const t = eo((b - 0.55) / 0.5, 3), s = 118 * t + 4 * u; if (t > 0) { g.save(); g.translate(X + 16, Y); g.rotate((1 - t) * 2.4); g.fillStyle = PAPER; g.beginPath(); g.moveTo(-s * 0.6, -s); g.lineTo(s * 1.05, 0); g.lineTo(-s * 0.6, s); g.closePath(); g.fill(); g.restore(); }
    D.comet(g, X, Y, 330, 0.6 + 5 * D.go(u, { a: 0.5, b: 0.45, i: 0.3, o: 0.99 }), 2, 12, INK); D.comet(g, X, Y, 480, 3.6 + 4 * D.go(u, { a: 0.5, b: 0.45, i: 0.3, o: 0.99 }), 1.4, 7, RED);
    g.fillStyle = PAPER; g.globalAlpha = eo((b - 0.9) / 0.4) * 0.93; g.fillRect(0, 806, W, 200); g.globalAlpha = 1;
    [...'一句话，变成片'].forEach((ch, i) => { const k = eo((b - 1 - i * 0.07) / 0.5, 3.2); if (k <= 0) return; const th = (1 - k) * 0.7; g.save(); g.translate(960 + (i - 3) * 178 + Math.sin(th) * 900 - 14 * u, 968 - (1 - Math.cos(th)) * 1300); g.rotate(-th); word(g, ch, 0, 0, 172, i > 3 ? RED : INK); g.restore(); });
    D.brackets(g, 40, 40, W - 80, H - 80, 60 * eo(b / 0.6), INK, 3);
  }
  const S = [s1, s2, s3, s4, s5, s6], scene = (g, f) => { f = cl(f, 0, N - 0.001); const i = Math.min(5, Math.floor(f / 48)); g.save(); S[i](g, (f - i * 48) / B); g.restore(); };
  const NS = +((/[?&]ns=(\d+)/.exec(location.search) || [])[1]) || 8;
  T3.register({ id: 'film', start: 0, end: 12, z: 1,
    init(l) { const c = T3.el('canvas', { position: 'absolute', left: 0, top: 0, width: W + 'px', height: H + 'px' }, l); c.width = Math.round(W * RS); c.height = Math.round(H * RS); this.g = c.getContext('2d'); this.g.setTransform(RS, 0, 0, RS, 0, 0); },
    render(t) { const f = Math.round(t * 24), a = cv('acc'), g = this.g; for (let i = 0; i < NS; i++) { const h = cv('one'), q = Math.floor(f / 48) * 48; scene(h, Math.min(q + 47.999, f + i / NS * 0.5)); a.globalAlpha = 1 / (i + 1); a.drawImage(h.canvas, 0, 0, W, H); } g.drawImage(a.canvas, 0, 0, W, H); } });
})();
