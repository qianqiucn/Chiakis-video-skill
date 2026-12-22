"""Motion-curve check: how much the picture moves per frame, and its shape inside shots.

Compares a build against the reference genre so motion follows the style.
Usage:  python -I motion.py <video> <start> <dur> [<video2> <start2> <dur2> ...]
Prints per range: mean in-shot motion, variation (CV), front/back ratio (>1 = snaps in then
settles, <1 = starts still then builds), and an ASCII sparkline (cuts = tall spikes).
Metric: mean |frame_n − frame_n−1| luma at 320 px wide (ffmpeg tblend difference + signalstats).
Reference values from two finished films: mean change 7.8 and 7.9, CV 0.94 and 0.77. 10–14 with CV 0.5 reads busy and flat.
"""
import glob, os, shutil, statistics as st, subprocess, sys

sys.stdout.reconfigure(encoding="utf-8")


sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _paths


def ffmpeg():
    return _paths.ffmpeg()


def series(ff, src, t0, dur):
    out = subprocess.run([ff, "-hide_banner", "-ss", str(t0), "-t", str(dur), "-i", src, "-vf",
                          "scale=320:-1,format=gray,tblend=all_mode=difference,signalstats,metadata=print:key=lavfi.signalstats.YAVG:file=-",
                          "-an", "-f", "null", "-"], capture_output=True, text=True, encoding="utf-8", errors="ignore").stdout
    return [float(l.split("=")[1]) for l in out.splitlines() if "YAVG=" in l]


def report(name, v):
    if not v: sys.exit(f'读不出 {name}：文件不在，或这一段没有画面')
    s = sorted(v); thr = s[int(len(s) * 0.94)]
    runs, cur = [], []
    for x in v:
        if x >= thr:
            if len(cur) > 6: runs.append(cur)
            cur = []
        else:
            cur.append(x)
    if len(cur) > 6: runs.append(cur)
    inner = [x for r in runs for x in r] or v
    ratios = [sum(r[:len(r) // 3]) / max(1e-6, sum(r[-(len(r) // 3):])) for r in runs] or [1]
    cv = st.pstdev(inner) / max(1e-6, st.mean(inner))
    print(f"{name}: in-shot motion {st.mean(inner):5.2f} | CV {cv:.2f} | front/back {st.median(ratios):.2f} | shots {len(runs)}")
    bars = " .:-=+*#%@"; mx = s[int(len(s) * 0.97)] or 1
    print("   " + "".join(bars[min(9, int(min(x, mx) / mx * 9.99))] for x in v[:150]))


if __name__ == "__main__":
    a = sys.argv[1:]
    if len(a) < 3 or len(a) % 3:
        sys.exit(__doc__)
    ff = ffmpeg()
    for i in range(0, len(a), 3):
        report(f"{os.path.basename(a[i])}@{a[i+1]}+{a[i+2]}", series(ff, a[i], a[i + 1], a[i + 2]))
