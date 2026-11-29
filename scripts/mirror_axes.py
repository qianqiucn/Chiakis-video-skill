"""mirror_axes.py — measure mirror reflection axes, rotational symmetry order and hub centre per frame.

Run with python -X utf8; needs numpy, cv2, ffmpeg (on PATH, imageio-ffmpeg, or CHIAKI_FFMPEG).

Usage:
  mirror_axes.py <video.mp4> [--from F0] [--to F1] [--step 1] [--f-offset 0]
                 [--crop-y y0,y1] [--mask-box x0,y0,x1,y1 ...] [--scale 0.25]
                 [--radius PX] [--search-px 64] [--min-score 0.35] [--out sym.json] [--self-test]

Decodes frames sequentially in one continuous rawvideo stream (no per-frame seeking).
For each selected frame:
  1. Searches a grid around the active-picture centre for the symmetry hub;
  2. Sweeps reflection lines at 0..179 deg through the hub and extracts local NCC peaks
     inside a circular disc (excluding any --mask-box overlays);
  3. Scores rotational symmetry of orders k = 2..8 (rotation by 360 / k deg about the hub).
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


def probe_video_size(ff: str, path: str) -> tuple[int, int]:
    r = subprocess.run(
        [ff, "-hide_banner", "-i", path],
        capture_output=True, text=True, encoding="utf-8", errors="replace",
    )
    for line in (r.stderr or "").splitlines():
        if "Video:" in line:
            m = re.search(r"(?<!0x)\b(\d{2,5})x(\d{2,5})\b", line)
            if m:
                return int(m.group(1)), int(m.group(2))
    raise RuntimeError(f"cannot parse video dimensions from: {path}")


def parse_crop_y(spec: str | None, height: int) -> tuple[int, int]:
    if not spec:
        return 0, height
    vals = [float(v.strip()) for v in spec.split(",")]
    if len(vals) != 2:
        raise argparse.ArgumentTypeError(f"expected y0,y1 crop bounds: {spec}")
    a, b = vals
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
        raise argparse.ArgumentTypeError(f"expected x0,y0,x1,y1 in [0,1]: {spec}")
    return vals[0], vals[1], vals[2], vals[3]


def ncc(a: np.ndarray, b: np.ndarray, mask: np.ndarray) -> float:
    av = a[mask]
    bv = b[mask]
    if av.size < 16:
        return 0.0
    av = av - av.mean()
    bv = bv - bv.mean()
    denom = float(np.sqrt(float((av * av).sum()) * float((bv * bv).sum()))) + 1e-6
    return float((av * bv).sum() / denom)


def reflect_img(img: np.ndarray, centre: tuple[float, float], deg: float) -> np.ndarray:
    rad = np.deg2rad(deg)
    d = np.array([np.cos(rad), np.sin(rad)], dtype=np.float64)
    # Reflection across line through centre with direction d: R = 2 d d^T - I
    rm = 2.0 * np.outer(d, d) - np.eye(2)
    c = np.array(centre, dtype=np.float64)
    mat = np.hstack([rm, (c - rm @ c)[:, None]]).astype(np.float32)
    return cv2.warpAffine(
        img, mat, (img.shape[1], img.shape[0]), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT
    )


def rotate_img(img: np.ndarray, centre: tuple[float, float], deg: float) -> np.ndarray:
    mat = cv2.getRotationMatrix2D((float(centre[0]), float(centre[1])), float(deg), 1.0)
    return cv2.warpAffine(
        img, mat, (img.shape[1], img.shape[0]), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_REFLECT
    )


def extract_circular_peaks(curve: np.ndarray, min_score: float, min_sep_deg: int = 4) -> list[list[float | int]]:
    n = len(curve)
    cands = []
    for th in range(n):
        v = float(curve[th])
        if v < min_score:
            continue
        if (
            v >= curve[(th - 1) % n]
            and v >= curve[(th + 1) % n]
            and v >= curve[(th - 3) % n]
            and v >= curve[(th + 3) % n]
        ):
            cands.append((v, th))
    cands.sort(reverse=True)
    chosen: list[int] = []
    for _, th in cands:
        if all(min((th - p) % n, (p - th) % n) > min_sep_deg for p in chosen):
            chosen.append(th)
    chosen.sort()
    return [[int(th), round(float(curve[th]), 3)] for th in chosen]


def stream_scaled_gray(
    ff: str,
    path: str,
    f0: int,
    f1: int | None,
    src_w: int,
    y0: int,
    y1: int,
    work_w: int,
    work_h: int,
):
    act_h = y1 - y0
    vf = []
    if f0 > 0 or f1 is not None:
        trim = f"trim=start_frame={f0}" + (f":end_frame={f1 + 1}" if f1 is not None else "")
        vf.append(trim + ",setpts=PTS-STARTPTS")
    vf.append(f"format=gray,crop={src_w}:{act_h}:0:{y0},scale={work_w}:{work_h}:flags=area")
    cmd = [
        ff, "-hide_banner", "-loglevel", "error", "-i", path,
        "-map", "0:v:0", "-an", "-vf", ",".join(vf),
        "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "gray", "-",
    ]
    frame_bytes = work_w * work_h
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE) as proc:
        assert proc.stdout is not None
        assert proc.stderr is not None
        while True:
            buf = proc.stdout.read(frame_bytes)
            if len(buf) < frame_bytes:
                break
            yield np.frombuffer(buf, dtype=np.uint8).reshape(work_h, work_w).astype(np.float32)
        err = proc.stderr.read().decode("utf-8", errors="replace")
        rc = proc.wait()
        if rc != 0:
            raise RuntimeError(f"ffmpeg decode failed ({rc}) on {path}: {err[:300]}")


def analyse_video(
    ff: str,
    path: str,
    f0: int = 0,
    f1: int | None = None,
    step: int = 1,
    f_offset: int = 0,
    crop_y_spec: str | None = None,
    mask_boxes: list[tuple[float, float, float, float]] | None = None,
    scale: float = 0.25,
    radius_px: float | None = None,
    search_px: float = 64.0,
    min_score: float = 0.35,
) -> list[dict]:
    src_w, src_h = probe_video_size(ff, path)
    y0, y1 = parse_crop_y(crop_y_spec, src_h)
    act_h = y1 - y0

    eff_scale = max(min(scale, 1.0), 96.0 / float(min(src_w, act_h)))
    work_w = max(96, int(round((src_w * eff_scale) / 2.0)) * 2)
    work_h = max(96, int(round((act_h * eff_scale) / 2.0)) * 2)
    sx = work_w / float(src_w)
    sy = work_h / float(act_h)
    s_mean = 0.5 * (sx + sy)

    nat_r = radius_px if (radius_px is not None and radius_px > 0) else 0.38 * float(min(src_w, act_h))
    r_work = max(16.0, nat_r * s_mean)
    half_search = max(0, int(round(search_px * s_mean)))

    yy, xx = np.mgrid[0:work_h, 0:work_w]
    valid = np.ones((work_h, work_w), dtype=bool)
    for bx0, by0, bx1, by1 in (mask_boxes or []):
        valid[int(round(by0 * work_h)):int(round(by1 * work_h)), int(round(bx0 * work_w)):int(round(bx1 * work_w))] = False

    results: list[dict] = []
    step = max(1, int(step))
    coarse_step = max(2, half_search // 6) if half_search > 0 else 2

    for idx, g in enumerate(stream_scaled_gray(ff, path, f0, f1, src_w, y0, y1, work_w, work_h)):
        if idx % step != 0:
            continue
        f_num = f0 + idx + f_offset

        # Stage 1: coarse grid search + 1-px local refinement around active centre.
        # A single mirror line constrains only the coordinate perpendicular to it, so hub scoring
        # rewards simultaneous multi-axis / rotational agreement plus a tiny centre tie-breaker.
        probe_axes = (0.0, 30.0, 45.0, 60.0, 90.0, 120.0, 135.0, 150.0)
        probe_rots = (180.0, 120.0, 90.0)

        def hub_score(cx: float, cy: float) -> float:
            c_pt = (cx, cy)
            mask_c = (((xx - cx) ** 2 + (yy - cy) ** 2) <= r_work * r_work) & valid
            ax_s = [ncc(g, reflect_img(g, c_pt, a), mask_c) for a in probe_axes]
            rt_s = [ncc(g, rotate_img(g, c_pt, r_deg), mask_c) for r_deg in probe_rots]
            best_1 = max(max(ax_s), max(rt_s))
            multi = sum(max(0.0, s - 0.25) for s in ax_s) + 0.5 * sum(max(0.0, r_v - 0.25) for r_v in rt_s)
            dist2 = ((cx - cx0) ** 2 + (cy - cy0) ** 2) / (r_work * r_work)
            return best_1 + 0.35 * multi - 0.002 * dist2

        cx0, cy0 = work_w * 0.5, work_h * 0.5
        best_score = -10.0
        best_c = (cx0, cy0)
        offsets = range(-half_search, half_search + 1, coarse_step) if half_search > 0 else [0]
        for dx in offsets:
            for dy in offsets:
                sc = hub_score(cx0 + dx, cy0 + dy)
                if sc > best_score:
                    best_score = sc
                    best_c = (cx0 + dx, cy0 + dy)

        if half_search > 0:
            for radius_step in (max(1, coarse_step // 2), 1):
                rcx, rcy = best_c
                for dx in (-radius_step, 0, radius_step):
                    for dy in (-radius_step, 0, radius_step):
                        if dx == 0 and dy == 0:
                            continue
                        sc = hub_score(rcx + dx, rcy + dy)
                        if sc > best_score:
                            best_score = sc
                            best_c = (rcx + dx, rcy + dy)

        m = (((xx - best_c[0]) ** 2 + (yy - best_c[1]) ** 2) <= r_work * r_work) & valid
        curve = np.array([ncc(g, reflect_img(g, best_c, float(th)), m) for th in range(180)], dtype=np.float64)
        peaks = extract_circular_peaks(curve, min_score=min_score, min_sep_deg=4)

        rot_scores = {int(k): round(ncc(g, rotate_img(g, best_c, 360.0 / k), m), 3) for k in range(2, 9)}
        best_k = max(rot_scores, key=lambda k: rot_scores[k])
        full_centre = [round(float(best_c[0] / sx), 1), round(float(best_c[1] / sy + y0), 1)]

        results.append({
            "f": int(f_num),
            "centre_px": full_centre,
            "axes": peaks,
            "rot": rot_scores,
            "best_rot_order": int(best_k),
            "best_rot_score": float(rot_scores[best_k]),
            "axis_curve_max": round(float(curve.max()), 3),
        })
    return results


def run_self_test() -> int:
    ff = find_ffmpeg()
    w, h = 640, 360
    hub_x, hub_y = 336.0, 172.0  # deliberately shifted off (320, 180) to test hub search
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    u = np.abs(xx - hub_x)
    v = np.abs(yy - hub_y)

    # Pattern A (frames 0..5): 4-pane horizontal+vertical mirror (u vs v strongly asymmetric -> axes ONLY at 0 and 90 deg)
    pat_hv = (
        125.0
        + 65.0 * np.sin(u * 0.085) * np.cos(v * 0.032)
        + 40.0 * np.cos(u * 0.041 + 0.7) * np.sin(v * 0.115 + 0.4)
    )
    frame_hv = np.clip(pat_hv, 0, 255).astype(np.uint8)

    # Pattern B (frames 6..11): 4-fold dihedral kaleidoscope (symmetric under u <-> v as well -> 0, 45, 90, 135 deg + order 4)
    p_min = np.minimum(u, v)
    p_max = np.maximum(u, v)
    pat_d4 = 120.0 + 70.0 * np.sin(p_max * 0.09) * np.cos(p_min * 0.05) + 35.0 * np.cos((p_max - p_min) * 0.12)
    frame_d4 = np.clip(pat_d4, 0, 255).astype(np.uint8)

    frames = [frame_hv] * 6 + [frame_d4] * 6
    tmp = tempfile.mkdtemp(prefix="mirror_axes_test_")
    try:
        vid = os.path.join(tmp, "synth_mirror.mp4")
        cmd = [
            ff, "-y", "-hide_banner", "-loglevel", "error",
            "-f", "rawvideo", "-pix_fmt", "gray", "-s", f"{w}x{h}", "-r", "30", "-i", "-",
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "10", "-pix_fmt", "yuv420p", vid,
        ]
        raw = b"".join(f.tobytes() for f in frames)
        r = subprocess.run(cmd, input=raw, capture_output=True)
        if r.returncode != 0:
            raise RuntimeError(f"self-test encode failed: {r.stderr.decode('utf-8', 'replace')[:300]}")

        res = analyse_video(ff, vid, f0=0, f1=11, step=1, scale=0.5, search_px=48.0, min_score=0.55)
        r_hv = res[2]
        r_d4 = res[8]
        hv_angles = [a[0] for a in r_hv["axes"]]
        d4_angles = [a[0] for a in r_d4["axes"]]

        def has_angle(angles: list[int], target: int, tol: int = 2) -> bool:
            return any(min((a - target) % 180, (target - a) % 180) <= tol for a in angles)

        cx_err = abs(r_hv["centre_px"][0] - hub_x)
        cy_err = abs(r_hv["centre_px"][1] - hub_y)
        checks = [
            ("decoded all 12 frames continuously", len(res) == 12, len(res)),
            ("4-pane mirror finds 0 deg and 90 deg", has_angle(hv_angles, 0) and has_angle(hv_angles, 90) and len(hv_angles) == 2, r_hv["axes"]),
            ("hub centre accuracy <= 4 px", cx_err <= 4.0 and cy_err <= 4.0, r_hv["centre_px"]),
            ("D4 kaleidoscope finds 0, 45, 90, 135 deg", all(has_angle(d4_angles, a) for a in (0, 45, 90, 135)), r_d4["axes"]),
            ("D4 rotational order 4 score > 0.90", r_d4["rot"][4] > 0.90, r_d4["rot"]),
        ]
        failed = [c for c in checks if not c[1]]
        for label, ok_flag, val in checks:
            print(f"  [{'PASS' if ok_flag else 'FAIL'}] {label}: {val}")
        if failed:
            print(f"SELF-TEST FAILED ({len(failed)} check(s))")
            return 1
        print("SELF-TEST PASSED (mirror_axes.py)")
        return 0
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main() -> int:
    _configure_stdio()
    ap = argparse.ArgumentParser(
        description="Detect per-frame mirror reflection axes (0..179 deg), rotational symmetry order (2..8), and hub centre."
    )
    ap.add_argument("video", nargs="?", help="Input video path")
    ap.add_argument("--from", dest="f0", type=int, default=0, help="Start frame index (0-based, default 0)")
    ap.add_argument("--to", dest="f1", type=int, default=None, help="End frame index inclusive (default EOF)")
    ap.add_argument("--step", type=int, default=1, help="Analyse every Nth frame while decoding continuously (default 1)")
    ap.add_argument("--f-offset", type=int, default=0, help="Frame offset added to reported frame number (default 0)")
    ap.add_argument("--crop-y", default="", help="Optional active vertical band y0,y1 in pixels or 0..1 fractions")
    ap.add_argument("--mask-box", action="append", default=[], help="Exclude x0,y0,x1,y1 (0..1 active-frame fractions), repeatable")
    ap.add_argument("--scale", type=float, default=0.25, help="Analysis scale factor relative to source (default 0.25)")
    ap.add_argument("--radius", type=float, default=None, help="Scoring disc radius in source pixels (default 0.38 * min(w,h))")
    ap.add_argument("--search-px", type=float, default=64.0, help="Half-range around active centre to search hub in source px (default 64)")
    ap.add_argument("--min-score", type=float, default=0.35, help="Minimum NCC peak score to report a mirror axis (default 0.35)")
    ap.add_argument("--out", default="", help="Optional path to write JSON array")
    ap.add_argument("--self-test", action="store_true", help="Run built-in synthetic mirror & rotational symmetry self-test")
    args = ap.parse_args()

    if args.self_test:
        return run_self_test()
    if not args.video:
        ap.error("a video path is required unless --self-test is given")

    ff = find_ffmpeg()
    masks = [parse_box_frac(b) for b in args.mask_box]
    out = analyse_video(
        ff=ff,
        path=args.video,
        f0=args.f0,
        f1=args.f1,
        step=args.step,
        f_offset=args.f_offset,
        crop_y_spec=args.crop_y or None,
        mask_boxes=masks,
        scale=args.scale,
        radius_px=args.radius,
        search_px=args.search_px,
        min_score=args.min_score,
    )
    for row in out:
        print(json.dumps(row, ensure_ascii=False))
    if args.out:
        out_dir = os.path.dirname(os.path.abspath(args.out))
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(out, fh, ensure_ascii=False, indent=2)
    return 0


if __name__ == "__main__":
    sys.exit(main())
