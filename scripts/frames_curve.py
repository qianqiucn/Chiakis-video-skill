"""逐帧基础曲线：亮度、相邻帧差（找切点）、低频音量。
用法: python -X utf8 scripts/frames_curve.py 视频 输出.csv
- 亮度: 缩到 320x180 灰度均值 (0-255)
- 帧差: 与上一帧 320x180 灰度平均绝对差
- 直方图差: 与上一帧 HSV(H,S) 直方图巴氏距离, 切点更稳
- 低频音量: 150 Hz 低通、单声道 48k, 每帧一段的 RMS（按视频帧率切，30 fps 为 1600 采样）
"""
import sys, subprocess, csv
import cv2, numpy as np
import shutil
import os; sys.path.insert(0, os.path.dirname(os.path.abspath(__file__))); import _paths; FF = _paths.ffmpeg()
if len(sys.argv) < 3: sys.exit(__doc__)
src, out = sys.argv[1], sys.argv[2]
cap = cv2.VideoCapture(src); prev = None; ph = None; rows = []
while True:
    ok, f = cap.read()
    if not ok: break
    s = cv2.resize(f, (320, 180), interpolation=cv2.INTER_AREA)
    g = cv2.cvtColor(s, cv2.COLOR_BGR2GRAY).astype(np.float32)
    hsv = cv2.cvtColor(s, cv2.COLOR_BGR2HSV)
    h = cv2.calcHist([hsv], [0, 1], None, [30, 32], [0, 180, 0, 256]); cv2.normalize(h, h)
    d = float(np.abs(g - prev).mean()) if prev is not None else 0.0
    hd = float(cv2.compareHist(ph, h, cv2.HISTCMP_BHATTACHARYYA)) if ph is not None else 0.0
    rows.append([len(rows), round(float(g.mean()), 2), round(d, 2), round(hd, 3)])
    prev, ph = g, h
spf = int(round(48000 / (cv2.VideoCapture(src).get(cv2.CAP_PROP_FPS) or 30)))
raw = subprocess.run([FF, "-v", "error", "-i", src, "-vn", "-af", "lowpass=f=150", "-ac", "1", "-ar", "48000", "-f", "s16le", "-"], capture_output=True).stdout
a = np.frombuffer(raw, dtype=np.int16).astype(np.float64)
for r in rows:
    seg = a[r[0] * spf:(r[0] + 1) * spf]
    r.append(int(np.sqrt((seg ** 2).mean())) if len(seg) else 0)
with open(out, "w", newline="", encoding="utf-8") as fh:
    w = csv.writer(fh); w.writerow(["frame", "luma", "diff", "histdiff", "lowband_rms"]); w.writerows(rows)
print(len(rows), "frames ->", out)
