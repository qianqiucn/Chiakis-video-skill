"""补量尺：渐白、虚焦帧也量得出画面速度。先把每处的明暗对比拉平，再算稠密光流，拟合整幅的平移、推拉、滚转。
cam_speed.py 在白场和虚焦里大片无效，而最快的几格常藏在那里；只拿它填这些空，和主尺分开列。
用法：
  python -I -X utf8 scripts/nf_flow.py 片.mp4 起帧 止帧 补量.json [--crop 上,下]
    --crop 0.12,0.88 只量画高的 12%–88%（有黑边时）。帧号从 F0 起，按片子自己的帧率。
  python -I -X utf8 scripts/speed_shape.py cam.json 补量.json
- 每格：V 整幅速度、vx vy 平移、vz 推拉、vr 滚转（都是 %W/s）、cov 能用的面积、inl 对得上的点、luma 亮度。cov < 0.3 或 inl < 0.5 的别信。
- 绝对值常比主尺低一到三成，形状一致；失焦帧上的高数只说明「很快」，别当准数。齿轮自转、飞散的碎片都会算进去。
"""
import argparse
import json
import math

import cv2
import numpy as np

W = 960                                        # 量的时候缩到这个宽
R = math.sqrt((1 + .5625 ** 2) / 12)           # 推拉、滚转换成整幅平均位移的系数（16:9）


def flatten(g):
    """局部对比度拉平：去掉大片明暗，按各处的起伏归一。返回 8 位图和起伏量。"""
    g = g.astype(np.float32)
    m = cv2.GaussianBlur(g, (0, 0), 14)
    s = np.sqrt(np.maximum(cv2.GaussianBlur((g - m) ** 2, (0, 0), 14), 0))
    return np.clip(128 + 48 * (g - m) / (s + 1.2), 0, 255).astype(np.uint8), s


def fit(flow, mask):
    """抗差拟合：平移 2 个、推拉 1 个、滚转 1 个。→ (参数, 对得上的比例) 或 None"""
    h, w = flow.shape[:2]
    st = 8
    ys, xs = np.mgrid[st // 2:h:st, st // 2:w:st]
    m = mask[ys, xs] > 0
    x, y = (xs[m] - w / 2) / w, (ys[m] - h / 2) / w
    if len(x) < 60:
        return None
    u, v = flow[ys, xs, 0][m] / w, flow[ys, xs, 1][m] / w
    A = np.zeros((2 * len(x), 4))
    A[0::2, 0] = 1; A[1::2, 1] = 1; A[0::2, 2] = x; A[1::2, 2] = y; A[0::2, 3] = -y; A[1::2, 3] = x
    B = np.empty(2 * len(x)); B[0::2] = u; B[1::2] = v
    ww = np.ones(len(x))
    for _ in range(30):
        q = np.repeat(np.sqrt(ww), 2)
        p, *_ = np.linalg.lstsq(A * q[:, None], B * q, rcond=None)
        r = (B - A @ p).reshape(-1, 2)
        e = np.hypot(r[:, 0], r[:, 1])
        s = 1.4826 * np.median(e) + 1e-5
        c = 4.685 * s
        ww = np.where(e < c, (1 - (e / c) ** 2) ** 2, 0)
    return p, float((e < max(3 * s, .002)).mean())


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument('film'); ap.add_argument('f0', type=int); ap.add_argument('f1', type=int); ap.add_argument('out')
    ap.add_argument('--crop', default='0,1')
    a = ap.parse_args()
    top, bot = (float(x) for x in a.crop.split(','))
    cap = cv2.VideoCapture(a.film)
    if not cap.isOpened():
        ap.error(f'打不开 {a.film}')
    fps = cap.get(cv2.CAP_PROP_FPS)
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)
    dis.setFinestScale(1)
    i, prev, rows = -1, None, []
    while i < a.f1:                             # 从头顺序解码，帧号才准；不用 seek
        ok, f = cap.read()
        if not ok:
            break
        i += 1
        if i < a.f0 - 1:
            continue
        h = int(f.shape[0] * W / f.shape[1])
        g = cv2.cvtColor(cv2.resize(f, (W, h), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)[int(top * h):int(bot * h)]
        n, s = flatten(g)
        if prev is not None:
            fw, bw = dis.calc(prev[0], n, None), dis.calc(n, prev[0], None)
            gx, gy = np.meshgrid(np.arange(g.shape[1], dtype=np.float32), np.arange(g.shape[0], dtype=np.float32))
            back = cv2.remap(bw, gx + fw[..., 0], gy + fw[..., 1], cv2.INTER_LINEAR, borderValue=999)
            err, mag = np.hypot(*(fw + back).transpose(2, 0, 1)), np.hypot(fw[..., 0], fw[..., 1])
            mask = ((err < 1 + .15 * mag) & (prev[1] > .8) & (s > .8)).astype(np.uint8)   # 来回对得上、两帧都有纹理的才用
            r = dict(f=i, luma=round(float(g.mean()), 1), cov=round(float(mask.mean()), 2))
            q = fit(fw, mask)
            if q:
                vx, vy, vz, vr = [float(t) * fps * 100 for t in q[0]]
                vz, vr = vz * R, vr * R
                r.update(vx=round(vx, 1), vy=round(vy, 1), vz=round(vz, 1), vr=round(vr, 1),
                         V=round(math.sqrt(vx * vx + vy * vy + vz * vz + vr * vr), 1), inl=round(q[1], 2))
            rows.append(r)
        prev = (n, s)
    json.dump(rows, open(a.out, 'w', encoding='utf8'))
    for r in rows:
        print(f"F{r['f']}  V {r.get('V', '—')}  平移 {r.get('vx', '—')},{r.get('vy', '—')}  推拉 {r.get('vz', '—')}  滚转 {r.get('vr', '—')}  "
              f"cov {r['cov']}  inl {r.get('inl', '—')}  亮 {r['luma']}")


if __name__ == '__main__':
    main()
