"""film_metrics.py — compare motion, tonal balance, colour and cut momentum across clips.

Run with python -X utf8; needs numpy, cv2, ffmpeg (on PATH, imageio-ffmpeg, or CHIAKI_FFMPEG).

Usage:
  film_metrics.py <film.mp4> [--ref ref.mp4] [--start 0] [--ref-start 0] [--frames 0]
                  [--crop-y y0,y1] [--ref-crop-y y0,y1] [--f0 0] [--cuts f0,f1,...]
                  [--exclude-box x0,y0,x1,y1] [--out report.json] [--self-test]

Decodes each video in a single continuous rawvideo stream (never frame-by-frame seeking)
and measures per frame on the active picture:
  - Dense Farneback optical flow -> least-squares similarity fit (camera translate, rotate,
    zoom) + residual local motion, reported in 1080p pixels per frame;
  - Held frames (adjacent frame greyscale MAD < 0.35);
  - Luma mean, contrast (luma std), dark (< 20) %, highlight (> 235) %;
  - HSV saturation (0..1) and CIE Lab chroma;
  - Half-frame luma balance: left, right, top, bottom means.
Summarises at three levels: whole clip, per shot (between cut frames), and per cut
(mean total flow 2 frames before vs 2 frames after each internal cut).
"""
from __future__ import annotations

import argparse
import glob
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile

import cv2
import numpy as np


def _configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


# --- BEGIN FFMPEG LOOKUP ---
def find_ffmpeg() -> str:
    for env in ("CHIAKI_FFMPEG", "FFMPEG_PATH"):
        p = os.environ.get(env)
        if p and os.path.exists(p):
            return p
    w = shutil.which("ffmpeg")
    if w:
        return w
    try:
        import imageio_ffmpeg
        p = imageio_ffmpeg.get_ffmpeg_exe()
        if p and os.path.exists(p):
            return p
    except Exception:
        pass
    raise FileNotFoundError(
        "ffmpeg not found (install ffmpeg on PATH, `pip install imageio-ffmpeg`, or set CHIAKI_FFMPEG)"
    )
# --- END FFMPEG LOOKUP ---


def probe_video(ff: str, path: str) -> tuple[int, int, float]:
    r = subprocess.run(
        [ff, "-hide_banner", "-i", path],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    err = r.stderr or ""
    w, h = 0, 0
    for line in err.splitlines():
        if "Video:" in line:
            m = re.search(r"(?<!0x)\b(\d{2,5})x(\d{2,5})\b", line)
            if m:
                w, h = int(m.group(1)), int(m.group(2))
                break
    if w <= 0 or h <= 0:
        raise RuntimeError(f"cannot parse video dimensions from: {path}")
    fps = 30.0
    mf = re.search(r",\s*([0-9]+(?:\.[0-9]+)?)\s*fps\b", err) or re.search(
        r",\s*([0-9]+(?:\.[0-9]+)?)\s*tbr\b", err
    )
    if mf:
        try:
            fps = float(mf.group(1))
        except ValueError:
            pass
    return w, h, fps


def parse_crop_y(spec: str | None, height: int) -> tuple[int, int]:
    if not spec:
        return 0, height
    parts = [float(v.strip()) for v in spec.split(",")]
    if len(parts) != 2:
        raise argparse.ArgumentTypeError(f"expected y0,y1 crop bounds: {spec}")
    a, b = parts
    if 0.0 <= a < b <= 1.0:
        y0, y1 = int(round(a * height)), int(round(b * height))
    else:
        y0, y1 = int(round(a)), int(round(b))
    y0 = max(0, min(y0, height - 2))
    y1 = max(y0 + 2, min(y1, height))
    return y0, y1


def parse_box_frac(spec: str) -> tuple[float, float, float, float]:
    vals = [float(v.strip()) for v in spec.split(",")]
    if len(vals) != 4 or not all(0.0 <= v <= 1.0 for v in vals) or vals[0] >= vals[2] or vals[1] >= vals[3]:
        raise argparse.ArgumentTypeError(f"expected x0,y0,x1,y1 in [0,1] with x0<x1, y0<y1: {spec}")
    return vals[0], vals[1], vals[2], vals[3]


def parse_cuts(spec: str | None) -> list[int]:
    if not spec:
        return []
    out = []
    for part in spec.split(","):
        part = part.strip()
        if part:
            out.append(int(part))
    return sorted(set(out))


def stream_active_frames(
    ff: str,
    path: str,
    start_s: float,
    max_frames: int,
    src_w: int,
    src_h: int,
    y0: int,
    y1: int,
    tonal_w: int,
    tonal_h: int,
):
    act_h = y1 - y0
    vf = [f"format=rgb24,crop={src_w}:{act_h}:0:{y0},scale={tonal_w}:{tonal_h}:flags=area"]
    cmd = [ff, "-hide_banner", "-loglevel", "error"]
    if start_s > 0:
        cmd += ["-ss", f"{start_s:.6f}"]
    cmd += ["-i", path]
    if max_frames > 0:
        cmd += ["-frames:v", str(max_frames)]
    cmd += ["-map", "0:v:0", "-an", "-vf", ",".join(vf), "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
    frame_bytes = tonal_w * tonal_h * 3
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as proc:
        assert proc.stdout is not None
        assert proc.stderr is not None
        while True:
            buf = proc.stdout.read(frame_bytes)
            if len(buf) < frame_bytes:
                break
            yield np.frombuffer(buf, dtype=np.uint8).reshape(tonal_h, tonal_w, 3).copy()
        err = proc.stderr.read().decode("utf-8", errors="replace")
        rc = proc.wait()
        if rc != 0:
            raise RuntimeError(f"ffmpeg decode failed ({rc}) on {path}: {err[:300]}")


def build_flow_solver(flow_w: int, flow_h: int, exclude_boxes: list[tuple[float, float, float, float]]):
    yy, xx = np.mgrid[0:flow_h, 0:flow_w].astype(np.float32)
    X = xx - flow_w * 0.5
    Y = yy - flow_h * 0.5
    ok = np.ones((flow_h, flow_w), dtype=bool)
    for x0, y0, x1, y1 in exclude_boxes:
        ok[int(round(y0 * flow_h)):int(round(y1 * flow_h)), int(round(x0 * flow_w)):int(round(x1 * flow_w))] = False
    if int(ok.sum()) < 64:
        ok[:, :] = True
    xk = X[ok]
    yk = Y[ok]
    M = np.zeros((2 * xk.size, 4), dtype=np.float32)
    M[0::2, 0] = 1.0
    M[0::2, 2] = xk
    M[0::2, 3] = -yk
    M[1::2, 1] = 1.0
    M[1::2, 2] = yk
    M[1::2, 3] = xk
    mtm = M.T @ M
    return X, Y, ok, M, mtm


def fit_camera_and_local(
    fl: np.ndarray,
    X: np.ndarray,
    Y: np.ndarray,
    ok: np.ndarray,
    M: np.ndarray,
    mtm: np.ndarray,
    px_scale_1080p: float,
) -> dict[str, float]:
    u = fl[..., 0][ok]
    v = fl[..., 1][ok]
    rhs = np.empty(2 * u.size, dtype=np.float32)
    rhs[0::2] = u
    rhs[1::2] = v
    p = np.linalg.solve(mtm, M.T @ rhs)
    tx, ty, a, b = float(p[0]), float(p[1]), float(p[2]), float(p[3])
    pu = tx + a * X - b * Y
    pv = ty + b * X + a * Y
    res = np.hypot(fl[..., 0] - pu, fl[..., 1] - pv)[ok]
    tot = np.hypot(fl[..., 0], fl[..., 1])[ok]
    return {
        "tr": float(np.hypot(tx, ty) * px_scale_1080p),
        "dx": float(tx * px_scale_1080p),
        "dy": float(ty * px_scale_1080p),
        "rot": float(np.degrees(b)),
        "zoom": float(a * 100.0),
        "local": float(res.mean() * px_scale_1080p),
        "total": float(tot.mean() * px_scale_1080p),
    }


def analyse_clip(
    ff: str,
    path: str,
    start_s: float,
    max_frames: int,
    crop_y_spec: str | None,
    f0: int,
    exclude_boxes: list[tuple[float, float, float, float]],
) -> tuple[list[dict], dict]:
    src_w, src_h, fps = probe_video(ff, path)
    y0, y1 = parse_crop_y(crop_y_spec, src_h)
    act_h = y1 - y0
    tonal_w = 960
    tonal_h = max(64, int(round((tonal_w * act_h / src_w) / 2.0)) * 2)
    flow_w = tonal_w // 2
    flow_h = max(32, tonal_h // 2)
    # 1080p height represented by the cropped band is 1080 * (act_h / src_h)
    px_scale_1080p = (1080.0 * (act_h / src_h)) / float(flow_h)

    X, Y, ok, M, mtm = build_flow_solver(flow_w, flow_h, exclude_boxes)
    per: list[dict] = []
    prev_small: np.ndarray | None = None
    mid_x = tonal_w // 2
    mid_y = tonal_h // 2

    for i, rgb in enumerate(stream_active_frames(ff, path, start_s, max_frames, src_w, src_h, y0, y1, tonal_w, tonal_h)):
        g = cv2.cvtColor(rgb, cv2.COLOR_RGB2GRAY)
        hsv = cv2.cvtColor(rgb, cv2.COLOR_RGB2HSV)
        lab = cv2.cvtColor(rgb, cv2.COLOR_RGB2LAB).astype(np.float32)
        chroma = np.hypot(lab[..., 1] - 128.0, lab[..., 2] - 128.0)
        small = cv2.resize(g, (flow_w, flow_h), interpolation=cv2.INTER_AREA)

        row: dict[str, float | int | bool] = {
            "f": f0 + i,
            "luma": float(g.mean()),
            "std": float(g.std()),
            "black": float((g < 20).mean() * 100.0),
            "white": float((g > 235).mean() * 100.0),
            "sat": float(hsv[..., 1].mean() / 255.0),
            "chroma": float(chroma.mean()),
            "luma_left": float(g[:, :mid_x].mean()),
            "luma_right": float(g[:, mid_x:].mean()),
            "luma_top": float(g[:mid_y, :].mean()),
            "luma_bottom": float(g[mid_y:, :].mean()),
        }
        if prev_small is not None:
            fl = cv2.calcOpticalFlowFarneback(prev_small, small, None, 0.5, 4, 21, 5, 7, 1.5, 0)
            row.update(fit_camera_and_local(fl, X, Y, ok, M, mtm, px_scale_1080p))
            mad = float(np.abs(small.astype(np.float32) - prev_small.astype(np.float32))[ok].mean())
            row["mad"] = mad
            row["held"] = bool(mad < 0.35)
        prev_small = small
        per.append(row)

    if len(per) < 2:
        raise RuntimeError(f"decoded fewer than 2 frames from: {path}")
    meta = {
        "path": path,
        "src_size": [src_w, src_h],
        "fps": round(fps, 3),
        "start_s": start_s,
        "crop_y": [y0, y1],
        "frames": len(per),
        "f0": f0,
    }
    return per, meta


def normalise_cuts(cuts_in: list[int], f_start: int, f_end_excl: int) -> list[int]:
    pts = [c for c in cuts_in if f_start <= c <= f_end_excl]
    if not pts or pts[0] != f_start:
        pts = [f_start] + pts
    if pts[-1] != f_end_excl:
        pts.append(f_end_excl)
    return sorted(set(pts))


def summarise_clip(per: list[dict], cuts_in: list[int]) -> tuple[dict, dict, dict]:
    f_start = int(per[0]["f"])
    f_end_excl = int(per[-1]["f"]) + 1
    bounds = normalise_cuts(cuts_in, f_start, f_end_excl)
    cut_set = set(bounds)

    m = [p for p in per[1:] if int(p["f"]) not in cut_set and "local" in p]
    if not m:
        m = [p for p in per[1:] if "local" in p]
    arr = lambda k: np.array([float(p[k]) for p in m], dtype=np.float64)
    arr_all = lambda k: np.array([float(p[k]) for p in per], dtype=np.float64)

    summary = {
        "frames": int(len(per)),
        "local_motion_mean": float(arr("local").mean()),
        "local_motion_p90": float(np.percentile(arr("local"), 90)),
        "cam_translate_mean": float(arr("tr").mean()),
        "cam_rot_mean_deg": float(np.abs(arr("rot")).mean()),
        "cam_zoom_mean_pct": float(np.abs(arr("zoom")).mean()),
        "total_flow_mean": float(arr("total").mean()),
        "held_pct": float((arr("mad") < 0.35).mean() * 100.0),
        "held_frames": int((arr("mad") < 0.35).sum()),
        "luma_mean": float(arr_all("luma").mean()),
        "contrast_std": float(arr_all("std").mean()),
        "black_pct": float(arr_all("black").mean()),
        "white_pct": float(arr_all("white").mean()),
        "sat_mean": float(arr_all("sat").mean()),
        "lab_chroma_mean": float(arr_all("chroma").mean()),
        "luma_left_mean": float(arr_all("luma_left").mean()),
        "luma_right_mean": float(arr_all("luma_right").mean()),
        "luma_top_mean": float(arr_all("luma_top").mean()),
        "luma_bottom_mean": float(arr_all("luma_bottom").mean()),
    }

    shots: dict[str, dict] = {}
    for idx in range(len(bounds) - 1):
        s_name = f"S{idx + 1:02d}"
        s0, s1 = bounds[idx], bounds[idx + 1]
        q_all = [p for p in per if s0 <= int(p["f"]) < s1]
        q_mot = [p for p in per if s0 < int(p["f"]) < s1 and "local" in p]
        if not q_all:
            continue
        shots[s_name] = {
            "start_f": int(s0),
            "end_f": int(s1),
            "len": int(s1 - s0),
            "local": float(np.mean([p["local"] for p in q_mot])) if q_mot else 0.0,
            "cam": float(np.mean([p["tr"] for p in q_mot])) if q_mot else 0.0,
            "rot": float(np.mean([abs(p["rot"]) for p in q_mot])) if q_mot else 0.0,
            "zoom": float(np.mean([abs(p["zoom"]) for p in q_mot])) if q_mot else 0.0,
            "held_pct": float(np.mean([p["mad"] < 0.35 for p in q_mot]) * 100.0) if q_mot else 0.0,
            "luma": float(np.mean([p["luma"] for p in q_all])),
            "std": float(np.mean([p["std"] for p in q_all])),
            "black_pct": float(np.mean([p["black"] for p in q_all])),
            "white_pct": float(np.mean([p["white"] for p in q_all])),
            "sat": float(np.mean([p["sat"] for p in q_all])),
            "lab_chroma": float(np.mean([p["chroma"] for p in q_all])),
            "luma_left": float(np.mean([p["luma_left"] for p in q_all])),
            "luma_right": float(np.mean([p["luma_right"] for p in q_all])),
            "luma_top": float(np.mean([p["luma_top"] for p in q_all])),
            "luma_bottom": float(np.mean([p["luma_bottom"] for p in q_all])),
        }

    by_f = {int(p["f"]): p for p in per}
    cuts: dict[str, dict] = {}
    for c in bounds[1:-1]:
        bef_vals = [float(by_f[f]["total"]) for f in (c - 2, c - 1) if f in by_f and "total" in by_f[f] and f not in cut_set]
        aft_vals = [float(by_f[f]["total"]) for f in (c + 1, c + 2) if f in by_f and "total" in by_f[f] and f not in cut_set]
        cuts[str(c)] = {
            "frame": int(c),
            "before": float(np.mean(bef_vals)) if bef_vals else 0.0,
            "after": float(np.mean(aft_vals)) if aft_vals else 0.0,
        }

    return summary, shots, cuts


def print_tables(results: dict[str, dict]) -> None:
    names = list(results.keys())
    metric_keys = [
        "frames",
        "local_motion_mean",
        "local_motion_p90",
        "cam_translate_mean",
        "cam_rot_mean_deg",
        "cam_zoom_mean_pct",
        "total_flow_mean",
        "held_pct",
        "luma_mean",
        "contrast_std",
        "black_pct",
        "white_pct",
        "sat_mean",
        "lab_chroma_mean",
        "luma_left_mean",
        "luma_right_mean",
        "luma_top_mean",
        "luma_bottom_mean",
    ]
    print("== whole clip (active picture; motion in px/frame at 1080p) ==")
    print(f"{'metric':22s}" + "".join(f"{n:>12s}" for n in names))
    for k in metric_keys:
        if k == "frames":
            print(f"{k:22s}" + "".join(f"{int(results[n]['summary'][k]):12d}" for n in names))
        else:
            print(f"{k:22s}" + "".join(f"{results[n]['summary'][k]:12.2f}" for n in names))

    shot_ids = list(results[names[0]]["shots"].keys())
    print("\n== per shot ==")
    for sid in shot_ids:
        parts = []
        length = results[names[0]]["shots"][sid]["len"]
        s0 = results[names[0]]["shots"][sid]["start_f"]
        s1 = results[names[0]]["shots"][sid]["end_f"]
        for n in names:
            sh = results[n]["shots"].get(sid)
            if not sh:
                continue
            parts.append(
                f"{n} loc {sh['local']:5.1f} cam {sh['cam']:5.1f} rot {sh['rot']:4.2f} "
                f"zoom {sh['zoom']:4.2f} held {sh['held_pct']:5.1f}% luma {sh['luma']:5.1f} "
                f"std {sh['std']:4.1f} blk {sh['black_pct']:4.1f}% sat {sh['sat']:.2f} chr {sh['lab_chroma']:4.1f}"
            )
        print(f"{sid} [f{s0}..{s1}, {length:3d}f] | " + " | ".join(parts))

    cut_ids = list(results[names[0]]["cuts"].keys())
    if cut_ids:
        print("\n== momentum across each cut: mean total flow 2f before -> 2f after (px/f @1080p) ==")
        for cid in cut_ids:
            parts = []
            for n in names:
                cu = results[n]["cuts"].get(cid)
                if cu:
                    parts.append(f"{n} {cu['before']:6.1f} -> {cu['after']:6.1f}")
            print(f"f{cid}: " + " | ".join(parts))


def _encode_raw_mp4(ff: str, frames_rgb: list[np.ndarray], out_path: str, fps: int = 30) -> None:
    h, w, _ = frames_rgb[0].shape
    cmd = [
        ff, "-y", "-hide_banner", "-loglevel", "error",
        "-f", "rawvideo", "-pix_fmt", "rgb24", "-s", f"{w}x{h}", "-r", str(fps), "-i", "-",
        "-c:v", "libx264", "-preset", "ultrafast", "-crf", "10", "-pix_fmt", "yuv444p", out_path,
    ]
    raw = b"".join(f.astype(np.uint8).tobytes() for f in frames_rgb)
    r = subprocess.run(cmd, input=raw, capture_output=True)
    if r.returncode != 0:
        # Fallback to yuv420p if yuv444p is unsupported by minimal builds
        cmd[-2] = "yuv420p"
        r2 = subprocess.run(cmd, input=raw, capture_output=True)
        if r2.returncode != 0:
            raise RuntimeError(f"self-test encode failed: {r2.stderr.decode('utf-8', 'replace')[:300]}")


def run_self_test() -> int:
    ff = find_ffmpeg()
    rng = np.random.default_rng(42)
    w, h = 640, 360  # 1/3 of 1920x1080 -> 1 px shift here = 3.0 px at 1080p
    # Rich multi-frequency texture for Shot 1 camera translation (+4 px/f -> +12 px/f @1080p)
    big_w = w + 120
    noise = rng.integers(35, 220, size=(h // 4, big_w // 4), dtype=np.uint8)
    tex = cv2.resize(noise, (big_w, h), interpolation=cv2.INTER_CUBIC)
    frames: list[np.ndarray] = []

    # Shot 1 (f0..f9, 10 frames): pure horizontal pan +4 px/frame, brighter right half
    for i in range(10):
        x0 = 60 - i * 4  # image content shifts left by 4 px/frame => flow dx = -4 px => 12 px/f @1080p
        patch = tex[:, x0:x0 + w].copy()
        patch[:, w // 2:] = np.clip(patch[:, w // 2:].astype(np.int16) + 30, 0, 255).astype(np.uint8)
        frames.append(np.dstack([patch, patch, patch]))

    # Shot 2 (f10..f19, 10 frames, hard cut at f10): completely static colorful pattern (9 held intra-shot pairs)
    yy, xx = np.mgrid[0:h, 0:w]
    r_ch = np.clip(180 + 60 * np.sin(xx * 0.05), 0, 255).astype(np.uint8)
    g_ch = np.clip(60 + 50 * np.cos(yy * 0.05), 0, 255).astype(np.uint8)
    b_ch = np.full((h, w), 40, dtype=np.uint8)
    still_rgb = np.dstack([r_ch, g_ch, b_ch])
    for _ in range(10):
        frames.append(still_rgb.copy())

    # Shot 3 (f20..f29, 10 frames, hard cut at f20): dark scene with moving bright block (local motion)
    base_dark = rng.integers(4, 16, size=(h // 4, w // 4), dtype=np.uint8)
    base_dark = cv2.resize(base_dark, (w, h), interpolation=cv2.INTER_LINEAR)
    for i in range(10):
        fr = np.dstack([base_dark, base_dark, base_dark])
        bx = 100 + i * 14
        fr[110:230, bx:bx + 120] = [245, 245, 245]
        frames.append(fr)

    tmp = tempfile.mkdtemp(prefix="film_metrics_test_")
    try:
        vid = os.path.join(tmp, "synth.mp4")
        _encode_raw_mp4(ff, frames, vid, fps=30)
        per, _ = analyse_clip(ff, vid, 0.0, 0, None, 0, [])
        summary, shots, cuts = summarise_clip(per, [0, 10, 20, 30])

        s1, s2, s3 = shots["S01"], shots["S02"], shots["S03"]
        c10, c20 = cuts["10"], cuts["20"]
        checks = [
            ("total frames == 30", summary["frames"] == 30, summary["frames"]),
            ("S01 cam translate ~ 12 px/f @1080p", 9.5 <= s1["cam"] <= 14.5, round(s1["cam"], 2)),
            ("S01 held_pct == 0%", s1["held_pct"] == 0.0, s1["held_pct"]),
            ("S01 right brighter than left", s1["luma_right"] - s1["luma_left"] > 15.0, round(s1["luma_right"] - s1["luma_left"], 2)),
            ("S02 static shot held_pct == 100%", s2["held_pct"] >= 99.0, s2["held_pct"]),
            ("S02 colourful chroma > 35", s2["lab_chroma"] > 35.0 and s2["sat"] > 0.5, (round(s2["lab_chroma"], 2), round(s2["sat"], 3))),
            ("S03 dark black_pct > 75%", s3["black_pct"] > 75.0, round(s3["black_pct"], 1)),
            ("S03 local motion > 2.5 px/f", s3["local"] > 2.5 and s3["held_pct"] == 0.0, round(s3["local"], 2)),
            ("cut f10 momentum drops into hold", c10["before"] > 9.0 and c10["after"] < 0.5, (round(c10["before"], 2), round(c10["after"], 2))),
            ("cut f20 momentum rises out of hold", c20["before"] < 0.5 and c20["after"] > 2.0, (round(c20["before"], 2), round(c20["after"], 2))),
        ]
        failed = [c for c in checks if not c[1]]
        for label, ok_flag, val in checks:
            print(f"  [{'PASS' if ok_flag else 'FAIL'}] {label}: {val}")
        if failed:
            print(f"SELF-TEST FAILED ({len(failed)} check(s))")
            return 1
        print("SELF-TEST PASSED (film_metrics.py)")
        return 0
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main() -> int:
    _configure_stdio()
    ap = argparse.ArgumentParser(
        description="Quantify optical-flow camera/local motion, held frames, tonal/colour balance, and cut momentum."
    )
    ap.add_argument("film", nargs="?", help="Target video path")
    ap.add_argument("--ref", default="", help="Optional reference video path for side-by-side comparison")
    ap.add_argument("--start", type=float, default=0.0, help="Start time in seconds for target video (default 0)")
    ap.add_argument("--ref-start", type=float, default=0.0, help="Start time in seconds for --ref video (default 0)")
    ap.add_argument("--frames", type=int, default=0, help="Number of frames to decode (0 = all available)")
    ap.add_argument("--crop-y", default="", help="Active vertical band y0,y1 in pixels or 0..1 fractions for target video")
    ap.add_argument("--ref-crop-y", default="", help="Active vertical band y0,y1 in pixels or 0..1 fractions for --ref video")
    ap.add_argument("--f0", type=int, default=0, help="Timeline frame number of first decoded frame (default 0)")
    ap.add_argument("--cuts", default="", help="Comma-separated cut frame numbers in --f0 timeline numbering")
    ap.add_argument("--exclude-box", action="append", default=[], help="Exclude x0,y0,x1,y1 (0..1 active-frame fractions) from flow")
    ap.add_argument("--label", default="", help="Label for target video (default FILM or stem)")
    ap.add_argument("--ref-label", default="REF", help="Label for --ref video (default REF)")
    ap.add_argument("--out", default="", help="Optional path to write JSON report")
    ap.add_argument("--per-frame", action="store_true", help="Include per-frame arrays inside --out JSON")
    ap.add_argument("--self-test", action="store_true", help="Run built-in synthetic video self-test")
    args = ap.parse_args()

    if args.self_test:
        return run_self_test()
    if not args.film:
        ap.error("a video path is required unless --self-test is given")

    ff = find_ffmpeg()
    excl = [parse_box_frac(b) for b in args.exclude_box]
    cuts_in = parse_cuts(args.cuts)

    film_label = args.label or ("FILM" if args.ref else os.path.splitext(os.path.basename(args.film))[0])
    results: dict[str, dict] = {}

    if args.ref:
        ref_crop = args.ref_crop_y
        if not ref_crop and args.crop_y:
            # Map pixel crop proportionally when --ref has a different resolution (e.g. 1080p ref vs 720p render)
            _, film_h, _ = probe_video(ff, args.film)
            fy0, fy1 = parse_crop_y(args.crop_y, film_h)
            ref_crop = f"{fy0 / film_h:.6f},{fy1 / film_h:.6f}"
        r_per, r_meta = analyse_clip(ff, args.ref, args.ref_start, args.frames, ref_crop or None, args.f0, excl)
        f_per, f_meta = analyse_clip(ff, args.film, args.start, args.frames, args.crop_y or None, args.f0, excl)
        if args.frames <= 0 and len(r_per) != len(f_per):
            n_common = min(len(r_per), len(f_per))
            r_per, f_per = r_per[:n_common], f_per[:n_common]
            r_meta["frames"] = f_meta["frames"] = n_common
        r_sum, r_shots, r_cuts = summarise_clip(r_per, cuts_in)
        f_sum, f_shots, f_cuts = summarise_clip(f_per, cuts_in)
        results[args.ref_label] = {"meta": r_meta, "summary": r_sum, "shots": r_shots, "cuts": r_cuts}
        results[film_label] = {"meta": f_meta, "summary": f_sum, "shots": f_shots, "cuts": f_cuts}
        if args.per_frame:
            results[args.ref_label]["per_frame"] = r_per
            results[film_label]["per_frame"] = f_per
    else:
        f_per, f_meta = analyse_clip(ff, args.film, args.start, args.frames, args.crop_y or None, args.f0, excl)
        f_sum, f_shots, f_cuts = summarise_clip(f_per, cuts_in)
        results[film_label] = {"meta": f_meta, "summary": f_sum, "shots": f_shots, "cuts": f_cuts}
        if args.per_frame:
            results[film_label]["per_frame"] = f_per

    print_tables(results)
    if args.out:
        out_dir = os.path.dirname(os.path.abspath(args.out))
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(results, fh, ensure_ascii=False, indent=2)
        print(f"\nJSON written -> {args.out}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
