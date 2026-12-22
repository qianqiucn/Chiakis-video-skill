"""速度曲线的不对称：每一次「加速—保持—减速」各用几帧。
用法: python -X utf8 scripts/speed_asym.py cam_speed.json [突出度=6]
- 曲线: cam_speed 的 V_smooth_02s（%W/s），按镜分开，不跨切点
- 峰: scipy find_peaks(prominence>=突出度)；左右谷底取到相邻峰之间的最低点（相邻两次推不互相吞）
- 起势 = 左谷底往上 10% → 90% 的帧数；保持 = 高于 90% 的帧数；
  回落 = 90% → 右谷底往上 10% 的帧数（10%、90% 都按各自那一侧的落差算）
- 镜尾还在升的（冲进切点）单列「冲切」，回落记 0
- 镜头一开场就是最快、往后减速的，单列「冲进落定」：从开场速度落到（开场−谷底）的 10% 用几帧
- 回落/起势 > 1.3 记「快起慢落」，< 0.77 记「慢起快落」，其余「近对称」
"""
import sys, json
import numpy as np
from scipy.signal import find_peaks
if len(sys.argv) < 2 or sys.argv[1] in ('-h', '--help'): sys.exit(__doc__)
d = json.load(open(sys.argv[1], encoding="utf8")); prom = float(sys.argv[2]) if len(sys.argv) > 2 else 6
by = {}
for c in d["curves"]:
    if c["V_smooth_02s"] is not None: by.setdefault(c["shot"], []).append((c["f"], c["V_smooth_02s"]))
for shot, pts in by.items():
    f = np.array([p[0] for p in pts]); v = np.array([p[1] for p in pts]); n = len(v)
    if n >= 4 and v[0] >= v[1] and v[0] - v.min() >= prom and v[0] >= .5 * v.max():
        m = int(np.argmin(v)); lo = v[m] + .1 * (v[0] - v[m]); e = next(k for k in range(0, m + 1) if v[k] <= lo)
        print(f"{shot} F{int(f[0])} 开场{v[0]:.0f} → F{int(f[e])} {v[e]:.0f}  冲进落定：{int(f[e]-f[0])} 帧落到一成（谷底 {v[m]:.0f} @F{int(f[m])}）")
    pk, pr = find_peaks(np.r_[v, -1e9], prominence=prom)  # 末尾补一个低点，镜尾冲切也能成峰
    for j, i in enumerate(pk):
        lb = int(np.argmin(v[:i + 1])) if j == 0 else int(pk[j-1] + np.argmin(v[pk[j-1]:i + 1]))
        rb = min(pr["right_bases"][j], n - 1) if j == len(pk) - 1 else int(i + np.argmin(v[i:pk[j+1] + 1]))
        if j == len(pk) - 1 and i < n - 1: rb = int(i + np.argmin(v[i:]))
        vp, vl, vr = v[i], v[lb], v[rb]
        lo_l, hi_l = vl + .1 * (vp - vl), vl + .9 * (vp - vl)
        a = next(k for k in range(lb, i + 1) if v[k] >= lo_l); b = next(k for k in range(lb, i + 1) if v[k] >= hi_l)
        rise = int(f[b] - f[a])
        if i == n - 1:
            print(f"{shot} F{int(f[a])}–{int(f[i])} 峰{vp:.0f}  起势{rise}帧 → 冲切（到顶即切）"); continue
        hi_r, lo_r = vr + .9 * (vp - vr), vr + .1 * (vp - vr)
        c = next(k for k in range(i, rb + 1) if v[k] < hi_r) if any(v[i:rb + 1] < hi_r) else rb
        e = next((k for k in range(c, rb + 1) if v[k] <= lo_r), rb)
        hold, fall = int(f[c] - f[b]), int(f[e] - f[c])
        r = fall / max(rise, 1)
        kind = "快起慢落" if r > 1.3 else ("慢起快落" if r < 0.77 else "近对称")
        print(f"{shot} F{int(f[a])}–{int(f[e])} 峰{vp:.0f}@F{int(f[i])}  起势{rise} / 保持{hold} / 回落{fall} 帧  回落÷起势={r:.1f}  {kind}")
