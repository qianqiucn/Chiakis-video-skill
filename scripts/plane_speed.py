"""平面段的速度：画面上的东西平均走多快（%W/s）。平面动画里各块各走各的，cam_speed / nf_flow 按整幅拟合，对不上；这里只取有纹理处的光流大小求平均。
  python -I -X utf8 scripts/plane_speed.py 片.mp4 起帧 止帧 [--off 片子第 0 格是整片第几格] [--json 出.json]      用视觉环境的 python（cv2）
每行十格；后面列出连着三格以上低于 2.5 的地方 = 停住了。快门糊掉的格、整版硬切的格读数不准，只看走势和有没有停。"""
import argparse, json
import cv2, numpy as np
def run(path, a, b, off=0, W=640):
    c = cv2.VideoCapture(path); fps = c.get(cv2.CAP_PROP_FPS); c.set(cv2.CAP_PROP_POS_FRAMES, max(0, a - 1 - off)); out, p = {}, None
    flow = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    for f in range(max(a - 1, off), b):
        ok, im = c.read()
        if not ok: break
        g = cv2.cvtColor(cv2.resize(im, (W, round(W * im.shape[0] / im.shape[1])), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
        if p is not None:
            v = flow.calc(p, g, None); e = cv2.dilate((np.abs(cv2.Laplacian(g, cv2.CV_32F)) > 25).astype(np.uint8), np.ones((3, 3))) > 0
            out[f] = round(float(np.hypot(v[..., 0], v[..., 1])[e].mean()) / W * 100 * fps, 1) if e.sum() > 500 else None
        p = g
    return out
if __name__ == '__main__':
    k = argparse.ArgumentParser(); k.add_argument('film'); k.add_argument('a', type=int); k.add_argument('b', type=int); k.add_argument('--off', type=int, default=0); k.add_argument('--json'); o = k.parse_args()
    d = run(o.film, o.a, o.b, o.off)
    for s in range(o.a, o.b, 10): print(s, ' '.join('   -- ' if d.get(f) is None else f'{d[f]:6.1f}' for f in range(s, min(s + 10, o.b))))
    runs, cur = [], []
    for f in sorted(d) + [10 ** 9]:
        if f in d and d[f] is not None and d[f] < 2.5: cur.append(f)
        else:
            if len(cur) >= 3: runs.append((cur[0], cur[-1]))
            cur = []
    print('停住的地方：' + ('、'.join(f'F{x}–{y}（{y - x + 1} 格）' for x, y in runs) if runs else '没有'))
    if o.json: json.dump(d, open(o.json, 'w', encoding='utf8'))
