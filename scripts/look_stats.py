"""一段片的「看得见的毛病」读数：停格、变化面积、常驻件、颜色、空黑。
用法: python -I -X utf8 scripts/look_stats.py 片.mp4 起帧 止帧 [每几格取样一次，默认 6]
帧号从 0 起，按这个文件自己的帧数（截出来的片不是整片帧号）。镜头和物体一起算，不分谁在动。
定义（缩到 640x360）：
  变化   与上一格相差 24 级以上的像素占全幅多少
  静格   变化不到 5% 的格
  常驻   1280x720 边缘图里，八成以上取样格都在原位的边，占单格边缘多少；一段里要有三次以上换镜才有意义
  浅平彩 饱和度 0.25–0.6、亮度 0.75 以上
  彩色   饱和度和亮度都 0.30 以上；同屏色数 = 占画面 3% 以上的色相有几种（七档）
  空黑   20 像素的小块里亮度低于 32、又没有细节的块占多少
"""
import sys
import cv2
import numpy as np

if len(sys.argv) < 4:
    sys.exit(__doc__)
src, a, b = sys.argv[1], int(sys.argv[2]), int(sys.argv[3])
step = int(sys.argv[4]) if len(sys.argv) > 4 else 6
cap, i, fr, ed = cv2.VideoCapture(src), 0, [], []
if not cap.isOpened():
    sys.exit('打不开: ' + src)
while i <= b:
    ok, f = cap.read()
    if not ok:
        break
    if i >= a:
        fr.append(cv2.resize(f, (640, 360), interpolation=cv2.INTER_AREA))
        if (i - a) % step == step // 2:
            g = cv2.cvtColor(cv2.resize(f, (1280, 720), interpolation=cv2.INTER_AREA), cv2.COLOR_BGR2GRAY)
            ed.append(cv2.dilate(cv2.Canny(g, 60, 140), np.ones((3, 3))) > 0)
    i += 1
if len(fr) < 2 or not ed:
    sys.exit('这一段不够两格，或一格都没取到样')

ch = np.array([(np.abs(y.astype(int) - x.astype(int)).max(2) > 24).mean() for x, y in zip(fr, fr[1:])])
best = cur = at = 0
for k, v in enumerate(ch):
    cur = cur + 1 if v < 0.05 else 0
    if cur > best:
        best, at = cur, a + k - cur + 2

ed = np.array(ed)
keep = (ed.mean(0) > 0.8).sum() / max(1, ed.reshape(len(ed), -1).sum(1).mean())

HUE = [(345, 45, '红橙'), (45, 70, '黄'), (70, 175, '绿'), (175, 195, '青'), (195, 240, '蓝'), (240, 290, '紫'), (290, 345, '品红')]
dark, light, col, nhue, blank, share = [], [], [], [], [], np.zeros(7)
for f in fr[::2]:
    h, s, v = [c.astype(float) for c in cv2.split(cv2.cvtColor(f, cv2.COLOR_BGR2HSV))]
    h, s, v = h * 2, s / 255, v / 255
    m = (s > 0.30) & (v > 0.30)
    each = np.array([((((h >= lo) | (h < hi)) if lo > hi else ((h >= lo) & (h < hi))) & m).mean() for lo, hi, _ in HUE])
    share += each
    nhue.append((each > 0.03).sum())
    dark.append((v < 0.22).mean())
    col.append(m.mean())
    light.append(((s > 0.25) & (s < 0.6) & (v > 0.75)).mean())
    g = cv2.cvtColor(f, cv2.COLOR_BGR2GRAY).astype(float).reshape(18, 20, 32, 20).transpose(0, 2, 1, 3).reshape(-1, 400)
    blank.append(((g.mean(1) < 32) & (g.std(1) < 4)).mean())
share /= len(dark)

p = lambda x: f'{np.mean(x) * 100:.0f}%'
print(f'{len(fr)} 格  变化中位 {np.median(ch) * 100:.0f}%  静格 {p(ch < 0.05)}  最长连着静 {best} 格' + (f'（第 {at} 格起）' if best else ''))
print(f'常驻边 {keep * 100:.0f}%（取样 {len(ed)} 格）')
print(f'近黑 {p(dark)}  空黑块 {p(blank)}  彩色 {p(col)}  浅平彩 {p(light)}  同屏色数 {np.mean(nhue):.1f}  ' +
      ' '.join(f'{HUE[k][2]}{share[k] * 100:.0f}' for k in range(7) if share[k] > 0.005))
