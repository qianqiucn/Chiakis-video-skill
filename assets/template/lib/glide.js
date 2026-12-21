/* lib/glide.js — 空间镜头的默认速度形状 T3.glide（动效索引 move.glide）：带初速进 → 慢慢减到谷底（不归零）→ 慢慢加速冲出。
 * 一条缓动曲线写不出「有头有尾、中间不停」（会在谷底停死），所以位置写成三项相加：
 *   一直匀速走的底（谷底速度）＋ 开头多出来的一份（power2.out）＋ 结尾多出来的一份（power2.in）。
 *   位置走三次方，对应速度按平方放掉、按平方抬起。什么时候用、给什么数：references/分镜与运镜.md「默认速度形状」。
 *
 * 加载：engine.js、gsap、ez.js 之后，用它的段落之前：<script src="lib/glide.js"></script>
 * 也能在 node 里算机位键交给 Blender：const { glide } = require('<skill>/assets/template/lib/glide.js')
 *
 *   const g = T3.glide({ f0: 388, n: 55, v0: 62, vm: 2.6, v1: 58, t1: 25, t3: 24 });
 *     f0 起帧（工程绝对帧）；n 整句几格；v0 首速、vm 谷底、v1 末速，单位 %W/s（画面每秒走画宽的百分之几），只算机位；
 *     t1 减速几格、t3 加速几格，中间 n − t1 − t3 格停在谷底速度；写 0 = 没有那一半（只减不加、只加不减）；fps 默认 24
 *   g.x(f)   从 f0 起走过的 %W；f 可以是小数（快门子帧照取）；出了 f0 … f0+n 按谷底速度接着走
 *   g.v(f)   这一刻的速度，%W/s
 *   g.dist   一共走多远，%W。先看它，再定构图
 * 换成画面上的动（要看的那个主体的速度当准）：
 *   横移 px  = g.x(f) / 100 * 1920
 *   推近     机位到主体的距离 = d0 * Math.exp(-g.x(f) / 33.1)；平面放大 = Math.exp(g.x(f) / 33.1)。别直接拿距离套曲线
 *   滚转 度  = g.x(f) * 1.73
 *   斜着走   几种分量同时有时，画面速度约等于各分量平方和开方，别每个分量都给满
 * 几镜合走一次：建一个 g，切前切后的镜头都用同一个 g、同一个绝对帧 f，切点两边速度自然相同；
 *   新机位从 g.x(f) - g.x(切点) 起算。
 * 句中再推一把：两个 glide 接在最快处，前一个只加（t1: 0）、后一个只减（t3: 0），后一个的路程加上前一个的 dist。
 * 纯函数：同一个 f 永远同一结果。测试：node scripts/test_glide.mjs
 */
(function (root) {
  'use strict';
  const inPage = typeof module === 'undefined';
  if (inPage && !root.T3) throw new Error('lib/glide.js: engine.js is not loaded: load it first');
  const cl = (k) => Math.min(1, Math.max(0, k));

  function glide(o) {
    const { f0, n, v0, vm, v1, t1, t3, fps = 24 } = o || {};
    for (const [k, v] of Object.entries({ f0, n, v0, vm, v1, t1, t3, fps })) if (!Number.isFinite(v)) throw new Error(`T3.glide: ${k} 没给或不是数`);
    if (n <= 0 || t1 < 0 || t3 < 0 || t1 + t3 > n) throw new Error(`T3.glide: 减速 ${t1} + 加速 ${t3} 比整句 ${n} 格还长（或格数不对）`);
    if (inPage && !root.T3.EZ) throw new Error('T3.glide: lib/motion/ez.js is not loaded: load it first');
    const out = inPage ? root.T3.EZ.get('power2.out') : (k) => 1 - Math.pow(1 - k, 3);
    const inn = inPage ? root.T3.EZ.get('power2.in') : (k) => k * k * k;
    const A = (v0 - vm) / fps * t1 / 3, B = (v1 - vm) / fps * t3 / 3, s3 = n - t3;   // 两头各多走多少 %W
    const x = (f) => { const t = f - f0; return vm / fps * t + (t1 ? A * out(cl(t / t1)) : 0) + (t3 ? B * inn(cl((t - s3) / t3)) : 0); };
    const v = (f) => {
      const t = f - f0, a = t1 && t >= 0 ? 1 - cl(t / t1) : 0, b = t3 && t <= n ? cl((t - s3) / t3) : 0;
      return vm + (v0 - vm) * a * a + (v1 - vm) * b * b;
    };
    return { x, v, dist: vm / fps * n + A + B };
  }

  if (inPage) root.T3.glide = glide; else module.exports = { glide };
})(typeof window !== 'undefined' ? window : globalThis);

/* T3.flow — 一句运动按「速度」来写：给几个节点 [第几格, 这一刻的速度]，位置由它积分出来，所以快、慢、快中间不会停死，也不会突然起步。
 *   const g = T3.flow([[507.7, 792], [516.2, 10, 'out', 3], [523, 900, 'in']])
 *   第三项是从上一个节点走到这里怎么变：'out' 先快后缓（刹车的长尾，默认）、'in' 先缓后快（起步，头几格几乎看不出）；第四项是次数，默认 2，越大越集中在快的那头。
 *   g.x(f) 走了多远（出了头尾按头、尾的速度接着走） · g.k(f) 0–1 的进度（头尾夹住） · g.v(f) 这一刻每格走多少 · g.dist 一共多远 · g.f0 / g.f1
 * 和 T3.glide 同一套算法（速度按次方放掉、抬起），glide 是它三段的特例。纯函数。 */
(function (root) {
  'use strict';
  function flow(nodes) {
    if (!Array.isArray(nodes) || nodes.length < 2) throw new Error('T3.flow: 至少两个节点 [格, 速度]');
    const S = []; let sum = 0;
    for (let i = 1; i < nodes.length; i++) {
      const [a, v0] = nodes[i - 1], [b, v1, how = 'out', p = 2] = nodes[i], d = b - a;
      if (!(d > 0) || ![a, b, v0, v1, p].every(Number.isFinite)) throw new Error('T3.flow: 节点要按格数往后排，速度要是数');
      const x = how === 'in' ? (u) => d * (v0 * u + (v1 - v0) * Math.pow(u, p + 1) / (p + 1)) : (u) => d * (v1 * u + (v0 - v1) * (1 - Math.pow(1 - u, p + 1)) / (p + 1));
      const v = how === 'in' ? (u) => v0 + (v1 - v0) * Math.pow(u, p) : (u) => v1 + (v0 - v1) * Math.pow(1 - u, p);
      S.push({ a, b, d, x, v, x0: sum }); sum += x(1);
    }
    const f0 = nodes[0][0], f1 = nodes[nodes.length - 1][0], va = nodes[0][1], vb = nodes[nodes.length - 1][1], seg = (f) => S.find((s) => f < s.b) || S[S.length - 1];
    const x = (f) => { if (f <= f0) return va * (f - f0); if (f >= f1) return sum + vb * (f - f1); const s = seg(f); return s.x0 + s.x((f - s.a) / s.d); };
    const v = (f) => { if (f <= f0) return va; if (f >= f1) return vb; const s = seg(f); return s.v((f - s.a) / s.d); };
    return { x, v, k: (f) => (f <= f0 ? 0 : f >= f1 ? 1 : x(f) / sum), dist: sum, f0, f1 };
  }
  if (typeof module !== 'undefined') module.exports.flow = flow; else { if (!root.T3) throw new Error('T3.flow: load engine.js first'); root.T3.flow = flow; }
})(typeof window !== 'undefined' ? window : globalThis);
