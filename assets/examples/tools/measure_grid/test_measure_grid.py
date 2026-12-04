"""Self-contained test suite for scripts/measure.py --grid (streaming + opt-in heatmap).

How to run (vision venv with numpy, Pillow, and ffmpeg):
  python -I -B -X utf8 assets/examples/tools/measure_grid/test_measure_grid.py

Covers:
  1. Frames directory --grid 16x9 without --heatmap: detects localized spike, exits 2, writes 0 files in cwd
  2. Frames directory --exclude covering spike (with --json/--csv, no --heatmap): exits 0, writes NO heatmap anywhere
  3. Frames directory with explicit --heatmap <path>: exits 2 and writes a valid PNG heatmap at <path>
  4. Streaming multi-frame .mp4 without --frames and without --heatmap: streams via pipe, detects spike (exit 2),
     clean with --exclude (exit 0), writes 0 files in cwd
  5. Default region mode regression (no --grid): exits 0
  6. Single-frame --grid error: exits 1
"""
import glob
import json
import os
import shutil
import subprocess
import sys
import tempfile
import numpy as np
from PIL import Image

HERE = os.path.dirname(os.path.abspath(__file__))
SKILL = os.path.abspath(os.path.join(HERE, "..", "..", "..", ".."))
MEASURE = os.path.join(SKILL, "scripts", "measure.py")

passed = 0
failed = 0


def check(label, cond, detail=""):
    global passed, failed
    if cond:
        passed += 1
        print(f"PASS  {label}")
    else:
        failed += 1
        print(f"FAIL  {label}{(' — ' + detail) if detail else ''}", file=sys.stderr)


def find_ffmpeg():
    for env in ("CHIAKI_FFMPEG", "FFMPEG_PATH", "QCRV_FFMPEG"):
        v = os.environ.get(env)
        if v and os.path.exists(v):
            return v
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg
        p = imageio_ffmpeg.get_ffmpeg_exe()
        if p and os.path.exists(p):
            return p
    except Exception:
        pass
    return None


def run_measure(args, cwd):
    cmd = [sys.executable, "-I", "-B", "-X", "utf8", MEASURE] + args
    r = subprocess.run(cmd, cwd=cwd, capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=120)
    return r.returncode, (r.stdout or "") + (r.stderr or "")


def make_frames(frames_dir, count=6, spike_idx=3):
    os.makedirs(frames_dir, exist_ok=True)
    w, h = 320, 180
    for i in range(count):
        base = 40 + i * 4
        arr = np.full((h, w, 3), base, dtype=np.uint8)
        if i == spike_idx:
            # Cell (11, 4) in 16x9 grid on 320x180 -> x=[220,240), y=[80,100): +40 R spike (+44 total vs prev)
            arr[80:100, 220:240, 0] = min(255, base + 40)
        Image.fromarray(arr, mode="RGB").save(os.path.join(frames_dir, f"f{i:03d}.png"))


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    with tempfile.TemporaryDirectory(prefix="qcrv-measure-grid-") as tmp:
        frames_dir = os.path.join(tmp, "frames")
        cwd_probe = os.path.join(tmp, "cwd_probe")
        out_dir = os.path.join(tmp, "out")
        os.makedirs(cwd_probe, exist_ok=True)
        os.makedirs(out_dir, exist_ok=True)

        make_frames(frames_dir, count=6, spike_idx=3)

        # 1. Frames dir without --heatmap -> exit 2, NO grid_heatmap.png in cwd
        rc1, out1 = run_measure([frames_dir, "--grid", "16x9", "--threshold", "15"], cwd=cwd_probe)
        cwd_files_1 = os.listdir(cwd_probe)
        check("1a. frames dir spike exits 2", rc1 == 2, f"rc={rc1}\n{out1}")
        check("1b. reports cell (11,4) and 44.00 (R)", "(11,4)" in out1 and "44.00" in out1, out1)
        check("1c. no heatmap written to cwd when --heatmap omitted", len(cwd_files_1) == 0, f"cwd={cwd_files_1}")

        # 2. Frames dir with --exclude + --json + --csv, still NO --heatmap -> exit 0, NO heatmap created anywhere
        json_p = os.path.join(out_dir, "pass.json")
        csv_p = os.path.join(out_dir, "pass.csv")
        rc2, out2 = run_measure(
            [frames_dir, "--grid", "16x9", "--threshold", "15", "--exclude", "220,80,240,100", "--json", json_p, "--csv", csv_p],
            cwd=cwd_probe,
        )
        data2 = json.load(open(json_p, encoding="utf-8")) if os.path.isfile(json_p) else None
        out_pngs = [f for f in os.listdir(out_dir) if f.lower().endswith(".png")]
        check("2a. excluded spike exits 0", rc2 == 0 and data2 is not None and data2["exceeded_pairs"] == 0, f"rc={rc2}\n{out2}")
        check("2b. worst delta <= 4.1 after exclude", data2 is not None and data2["worst"]["max_delta"] <= 4.1, str(data2 and data2["worst"]))
        check("2c. no heatmap written in cwd or beside --json/--csv when --heatmap omitted", len(os.listdir(cwd_probe)) == 0 and len(out_pngs) == 0, f"cwd={os.listdir(cwd_probe)} pngs={out_pngs}")

        # 3. Explicit --heatmap writes valid PNG
        hm_p = os.path.join(out_dir, "explicit_heatmap.png")
        rc3, out3 = run_measure([frames_dir, "--grid", "16x9", "--threshold", "15", "--heatmap", hm_p], cwd=cwd_probe)
        hm_ok = False
        if os.path.isfile(hm_p):
            with Image.open(hm_p) as im:
                hm_ok = im.size[0] >= 720 and im.size[1] >= 400
        check("3. explicit --heatmap writes valid PNG (exit 2)", rc3 == 2 and hm_ok and len(os.listdir(cwd_probe)) == 0, f"rc={rc3} hm_ok={hm_ok}")

        # 4. Streaming multi-frame .mp4 without --frames and without --heatmap
        ff = find_ffmpeg()
        if ff:
            vframes = os.path.join(tmp, "vframes")
            make_frames(vframes, count=12, spike_idx=6)
            mp4 = os.path.join(tmp, "synth_stream.mp4")
            enc = subprocess.run(
                [ff, "-hide_banner", "-loglevel", "error", "-y", "-framerate", "24",
                 "-i", os.path.join(vframes, "f%03d.png"),
                 "-c:v", "libx264", "-crf", "0", "-pix_fmt", "yuv444p", mp4],
                capture_output=True, text=True,
            )
            if enc.returncode != 0:
                # Fallback to standard yuv420p if lossless profile unavailable
                enc = subprocess.run(
                    [ff, "-hide_banner", "-loglevel", "error", "-y", "-framerate", "24",
                     "-i", os.path.join(vframes, "f%03d.png"),
                     "-c:v", "libx264", "-crf", "10", "-pix_fmt", "yuv420p", mp4],
                    capture_output=True, text=True,
                )
            check("4a. synthetic 12-frame .mp4 encoded", enc.returncode == 0 and os.path.isfile(mp4), enc.stderr)
            vjson = os.path.join(out_dir, "stream.json")
            rc4, out4 = run_measure([mp4, "--grid", "16x9", "--threshold", "15", "--json", vjson], cwd=cwd_probe)
            vdata = json.load(open(vjson, encoding="utf-8")) if os.path.isfile(vjson) else None
            check(
                "4b. streaming .mp4 (no --frames) compares all 11 pairs, exits 2, writes no heatmap in cwd",
                rc4 == 2 and vdata is not None and vdata["total_pairs"] == 11 and len(os.listdir(cwd_probe)) == 0,
                f"rc={rc4} pairs={vdata and vdata['total_pairs']} cwd={os.listdir(cwd_probe)}",
            )
            rc4_ex, out4_ex = run_measure([mp4, "--grid", "16x9", "--threshold", "15", "--exclude", "220,80,240,100"], cwd=cwd_probe)
            check(
                "4c. streaming .mp4 with --exclude exits 0 and writes no heatmap in cwd",
                rc4_ex == 0 and len(os.listdir(cwd_probe)) == 0,
                f"rc={rc4_ex}\n{out4_ex}",
            )
        else:
            check("4. ffmpeg available for streaming .mp4 test", False, "ffmpeg not found")

        # 5. Default region mode regression
        rc5, out5 = run_measure([frames_dir], cwd=cwd_probe)
        check("5. region mode (no --grid) exits 0", rc5 == 0 and "6 measured" in out5, f"rc={rc5}\n{out5}")

        # 6. Single frame error in --grid mode -> exit 1
        rc6, out6 = run_measure([os.path.join(frames_dir, "f000.png"), "--grid", "16x9"], cwd=cwd_probe)
        check("6. single frame in --grid mode exits 1", rc6 == 1, f"rc={rc6}\n{out6}")

    print(f"\nmeasure_grid suite: {passed} passed, {failed} failed")
    sys.exit(0 if failed == 0 else 1)


if __name__ == "__main__":
    main()
