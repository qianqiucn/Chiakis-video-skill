"""cam_track.py — extract 2D camera similarity keyframes (translate, rotate, scale) for T3.mv.track.

Run with python -X utf8; needs numpy, cv2, ffmpeg (on PATH, imageio-ffmpeg, or CHIAKI_FFMPEG).

Usage:
  cam_track.py <video.mp4> [--from F0] [--to F1] [--ref FREF] [--pivot X,Y]
               [--canvas W,H] [--crop-y y0,y1] [--mask-box x0,y0,x1,y1 ...]
               [--f-offset 0] [--step 1] [--name CAM_KEYS] [--out keys.js] [--json] [--self-test]

Decodes frames sequentially in one continuous rawvideo stream, estimates frame-to-frame
similarity transforms with ORB + RANSAC (excluding optional subtitle/overlay mask boxes),
accumulates them in target canvas coordinates, normalises relative to --ref, and converts
to pivot form:
  translate(pivX + x, pivY + y) * rotate(r deg) * scale(s) * translate(-pivX, -pivY)
ready to paste into a segment's T3.mv.track keyframe array.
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


def parse_pair(spec: str, dtype=float) -> tuple:
    vals = [dtype(v.strip()) for v in spec.split(",")]
    if len(vals) != 2:
        raise argparse.ArgumentTypeError(f"expected two comma-separated values: {spec}")
    return vals[0], vals[1]


def parse_crop_y(spec: str | None, height: int) -> tuple[int, int]:
    if not spec:
        return 0, height
    a, b = parse_pair(spec, float)
    if 0.0 <= a < b <= 1.0:
        y0, y1 = int(round(a * height)), int(round(b * height))
    else:
        y0, y1 = int(round(a)), int(round(b))
    y0 = max(0, min(y0, height - 2))
    y1 = max(y0 + 2, min(y1, height))
    return y0, y1


def parse_box(spec: str, canvas_w: float, canvas_h: float) -> tuple[float, float, float, float]:
    vals = [float(v.strip()) for v in spec.split(",")]
    if len(vals) != 4:
        raise argparse.ArgumentTypeError(f"expected x0,y0,x1,y1: {spec}")
    x0, y0, x1, y1 = vals
    if 0.0 <= x0 < x1 <= 1.0 and 0.0 <= y0 < y1 <= 1.0:
        return x0 * canvas_w, y0 * canvas_h, x1 * canvas_w, y1 * canvas_h
    if x0 >= x1 or y0 >= y1:
        raise argparse.ArgumentTypeError(f"invalid box bounds: {spec}")
    return x0, y0, x1, y1


def stream_gray_range(
    ff: str,
    path: str,
    f0: int,
    f1: int | None,
    src_w: int,
    y0_src: int,
    y1_src: int,
    work_w: int,
    work_h: int,
):
    act_h = y1_src - y0_src
    vf = []
    if f0 > 0 or f1 is not None:
        trim = f"trim=start_frame={f0}" + (f":end_frame={f1 + 1}" if f1 is not None else "")
        vf.append(trim + ",setpts=PTS-STARTPTS")
    vf.append(f"format=gray,crop={src_w}:{act_h}:0:{y0_src},scale={work_w}:{work_h}:flags=area")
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
            yield np.frombuffer(buf, dtype=np.uint8).reshape(work_h, work_w).copy()
        err = proc.stderr.read().decode("utf-8", errors="replace")
        rc = proc.wait()
        if rc != 0:
            raise RuntimeError(f"ffmpeg decode failed ({rc}) on {path}: {err[:300]}")


def track_camera(
    ff: str,
    path: str,
    f0: int = 0,
    f1: int | None = None,
    f_ref: int | None = None,
    pivot: tuple[float, float] = (960.0, 540.0),
    canvas_size: tuple[float, float] = (1920.0, 1080.0),
    crop_y_spec: str | None = None,
    mask_boxes_canvas: list[tuple[float, float, float, float]] | None = None,
    f_offset: int = 0,
    n_orb: int = 4000,
) -> list[dict]:
    src_w, src_h = probe_video_size(ff, path)
    cw, ch = canvas_size
    y0_src, y1_src = parse_crop_y(crop_y_spec, src_h)
    act_src_h = y1_src - y0_src

    # Isotropic work buffer (~960 wide) so rotation and scale remain unskewed in canvas space
    work_w = min(960, max(320, (src_w // 2) * 2))
    canvas_act_h = ch * (act_src_h / float(src_h))
    work_h = max(64, int(round((work_w * canvas_act_h / cw) / 2.0)) * 2)
    # p_canvas = [sx * p_work_x, sy * p_work_y] + O_canvas
    sx = cw / float(work_w)
    sy = canvas_act_h / float(work_h)
    D_inv = np.diag([sx, sy]).astype(np.float64)
    D_fwd = np.diag([1.0 / sx, 1.0 / sy]).astype(np.float64)
    y0_canvas = ch * (y0_src / float(src_h))
    O_canvas = np.array([0.0, y0_canvas], dtype=np.float64)

    mask = np.full((work_h, work_w), 255, dtype=np.uint8)
    for bx0, by0, bx1, by1 in (mask_boxes_canvas or []):
        wx0 = max(0, min(work_w, int(round(bx0 / sx))))
        wx1 = max(0, min(work_w, int(round(bx1 / sx))))
        wy0 = max(0, min(work_h, int(round((by0 - y0_canvas) / sy))))
        wy1 = max(0, min(work_h, int(round((by1 - y0_canvas) / sy))))
        if wx1 > wx0 and wy1 > wy0:
            mask[wy0:wy1, wx0:wx1] = 0

    orb = cv2.ORB_create(n_orb)
    matcher = cv2.BFMatcher(cv2.NORM_HAMMING, crossCheck=True)

    cum: dict[int, np.ndarray] = {}
    prev_kps = None
    prev_des = None
    prev_f = None

    for idx, gray in enumerate(stream_gray_range(ff, path, f0, f1, src_w, y0_src, y1_src, work_w, work_h)):
        f_cur = f0 + idx
        kps, des = orb.detectAndCompute(gray, mask)
        if prev_f is None:
            cum[f_cur] = np.eye(3, dtype=np.float64)
        else:
            step_mat = np.eye(3, dtype=np.float64)
            if prev_des is not None and des is not None and len(prev_kps) >= 6 and len(kps) >= 6:
                matches = sorted(matcher.match(prev_des, des), key=lambda m: m.distance)[:800]
                if len(matches) >= 6:
                    p1 = np.float32([prev_kps[m.queryIdx].pt for m in matches])
                    p2 = np.float32([kps[m.trainIdx].pt for m in matches])
                    M, _ = cv2.estimateAffinePartial2D(
                        p1, p2, method=cv2.RANSAC, ransacReprojThreshold=2.0, maxIters=4000
                    )
                    if M is not None:
                        A_w = M[:, :2].astype(np.float64)
                        t_w = M[:, 2].astype(np.float64)
                        A_c = D_inv @ A_w @ D_fwd
                        t_c = D_inv @ t_w + (np.eye(2) - A_c) @ O_canvas
                        step_mat[:2, :2] = A_c
                        step_mat[:2, 2] = t_c
            cum[f_cur] = step_mat @ cum[prev_f]
        prev_kps, prev_des, prev_f = kps, des, f_cur

    if not cum:
        raise RuntimeError(f"no frames decoded in requested range from: {path}")

    frames_sorted = sorted(cum.keys())
    ref = frames_sorted[0] if f_ref is None else f_ref
    if ref not in cum:
        raise ValueError(f"--ref frame {ref} outside decoded range [{frames_sorted[0]}..{frames_sorted[-1]}]")

    ref_inv = np.linalg.inv(cum[ref])
    piv = np.array(pivot, dtype=np.float64)
    keys: list[dict] = []
    for f_cur in frames_sorted:
        R = cum[f_cur] @ ref_inv
        A = R[:2, :2]
        t0 = R[:2, 2]
        s = float(np.hypot(A[0, 0], A[1, 0]))
        r = float(np.degrees(np.arctan2(A[1, 0], A[0, 0])))
        t_piv = t0 - (np.eye(2) - A) @ piv
        keys.append({
            "f": int(f_cur + f_offset),
            "x": round(float(t_piv[0]), 2) + 0.0,
            "y": round(float(t_piv[1]), 2) + 0.0,
            "s": round(s, 5) + 0.0,
            "r": round(r, 3) + 0.0,
        })
    return keys


def format_js_keys(keys: list[dict], var_name: str = "CAM_KEYS") -> str:
    body = "\n".join(
        f"  {{ f: {k['f']}, x: {k['x']}, y: {k['y']}, s: {k['s']}, r: {k['r']} }},"
        for k in keys
    )
    return f"const {var_name} = [\n{body}\n];"


def run_self_test() -> int:
    ff = find_ffmpeg()
    rng = np.random.default_rng(12345)
    # Build a textured reference canvas (1920x1080) with crisp multi-scale geometric features
    cw, ch = 1920, 1080
    base = np.full((ch, cw), 42, dtype=np.uint8)
    for _ in range(260):
        cx = int(rng.integers(140, cw - 140))
        cy = int(rng.integers(120, ch - 240))
        rad = int(rng.integers(10, 48))
        col = int(rng.integers(95, 245))
        if rng.random() < 0.5:
            cv2.circle(base, (cx, cy), rad, col, -1, lineType=cv2.LINE_AA)
        else:
            cv2.rectangle(base, (cx - rad, cy - rad), (cx + rad, cy + rad), col, 3)
    base = cv2.GaussianBlur(base, (3, 3), 0.7)

    piv = (960.0, 520.0)
    n_frames = 25
    f_ref = 10
    gt: list[dict] = []
    frames_gray: list[np.ndarray] = []

    for f in range(n_frames):
        dt = (f - f_ref) / 14.0
        tx = 36.0 * np.sin(dt * 1.3)
        ty = -22.0 * np.sin(dt * 0.9)
        s = 1.0 + 0.08 * dt
        r_deg = 4.5 * dt
        rad = np.deg2rad(r_deg)
        c_r, s_r = np.cos(rad) * s, np.sin(rad) * s
        A = np.array([[c_r, -s_r], [s_r, c_r]], dtype=np.float64)
        p = np.array(piv, dtype=np.float64)
        t0 = p + np.array([tx, ty]) - A @ p
        M = np.hstack([A, t0[:, None]]).astype(np.float32)
        warped = cv2.warpAffine(base, M, (cw, ch), flags=cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT, borderValue=42)
        # Add an opposing moving subtitle bar inside y=860..930 to verify --mask-box exclusion
        bar_x = 560 + f * 22
        warped[870:915, bar_x:bar_x + 320] = 250
        # Encode at 960x540 (half-res) to also verify half-res -> 1920x1080 coordinate scaling
        frames_gray.append(cv2.resize(warped, (960, 540), interpolation=cv2.INTER_AREA))
        gt.append({"f": f, "x": tx, "y": ty, "s": s, "r": r_deg})

    tmp = tempfile.mkdtemp(prefix="cam_track_test_")
    try:
        vid = os.path.join(tmp, "synth_cam.mp4")
        cmd = [
            ff, "-y", "-hide_banner", "-loglevel", "error",
            "-f", "rawvideo", "-pix_fmt", "gray", "-s", "960x540", "-r", "30", "-i", "-",
            "-c:v", "libx264", "-preset", "ultrafast", "-crf", "10", "-pix_fmt", "yuv420p", vid,
        ]
        raw = b"".join(g.tobytes() for g in frames_gray)
        r = subprocess.run(cmd, input=raw, capture_output=True)
        if r.returncode != 0:
            raise RuntimeError(f"self-test encode failed: {r.stderr.decode('utf-8', 'replace')[:300]}")

        est = track_camera(
            ff, vid, f0=0, f1=n_frames - 1, f_ref=f_ref,
            pivot=piv, canvas_size=(1920.0, 1080.0),
            mask_boxes_canvas=[(480.0, 845.0, 1440.0, 940.0)],
        )
        err_x = max(abs(e["x"] - g["x"]) for e, g in zip(est, gt))
        err_y = max(abs(e["y"] - g["y"]) for e, g in zip(est, gt))
        err_s = max(abs(e["s"] - g["s"]) for e, g in zip(est, gt))
        err_r = max(abs(e["r"] - g["r"]) for e, g in zip(est, gt))

        checks = [
            ("decoded all 25 frames", len(est) == n_frames, len(est)),
            ("reference frame identity", est[f_ref] == {"f": f_ref, "x": 0.0, "y": 0.0, "s": 1.0, "r": 0.0}, est[f_ref]),
            ("max |dx| < 1.5 px @1080p", err_x < 1.5, round(err_x, 3)),
            ("max |dy| < 1.5 px @1080p", err_y < 1.5, round(err_y, 3)),
            ("max |ds| < 0.004", err_s < 0.004, round(err_s, 5)),
            ("max |dr| < 0.15 deg", err_r < 0.15, round(err_r, 4)),
        ]
        failed = [c for c in checks if not c[1]]
        for label, ok_flag, val in checks:
            print(f"  [{'PASS' if ok_flag else 'FAIL'}] {label}: {val}")
        if failed:
            print(f"SELF-TEST FAILED ({len(failed)} check(s))")
            return 1
        print("SELF-TEST PASSED (cam_track.py)")
        return 0
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main() -> int:
    _configure_stdio()
    ap = argparse.ArgumentParser(
        description="Track 2D similarity camera motion (ORB + RANSAC) and emit T3.mv.track JS keyframes."
    )
    ap.add_argument("video", nargs="?", help="Input video path")
    ap.add_argument("--from", dest="f0", type=int, default=0, help="Start frame index (0-based, default 0)")
    ap.add_argument("--to", dest="f1", type=int, default=None, help="End frame index inclusive (default EOF)")
    ap.add_argument("--ref", dest="f_ref", type=int, default=None, help="Reference frame index where x=0,y=0,s=1,r=0 (default --from)")
    ap.add_argument("--pivot", default="960,540", help="Pivot X,Y in target canvas pixels (default 960,540)")
    ap.add_argument("--canvas", default="1920,1080", help="Target canvas W,H in pixels (default 1920,1080)")
    ap.add_argument("--crop-y", default="", help="Optional active vertical band y0,y1 in video pixels or 0..1 fractions")
    ap.add_argument("--mask-box", action="append", default=[], help="Exclude box x0,y0,x1,y1 (0..1 fractions or canvas px), repeatable")
    ap.add_argument("--f-offset", type=int, default=0, help="Frame offset added to output keyframe 'f' (default 0)")
    ap.add_argument("--step", type=int, default=1, help="Emit every Nth tracked frame plus endpoints (default 1)")
    ap.add_argument("--name", default="CAM_KEYS", help="JS constant name (default CAM_KEYS)")
    ap.add_argument("--out", default="", help="Optional output file path (.js or .json)")
    ap.add_argument("--json", action="store_true", help="Format output as JSON instead of JS array")
    ap.add_argument("--self-test", action="store_true", help="Run built-in synthetic camera motion self-test")
    args = ap.parse_args()

    if args.self_test:
        return run_self_test()
    if not args.video:
        ap.error("a video path is required unless --self-test is given")

    ff = find_ffmpeg()
    cw, ch = parse_pair(args.canvas, float)
    piv = parse_pair(args.pivot, float)
    masks = [parse_box(b, cw, ch) for b in args.mask_box]

    keys = track_camera(
        ff=ff,
        path=args.video,
        f0=args.f0,
        f1=args.f1,
        f_ref=args.f_ref,
        pivot=piv,
        canvas_size=(cw, ch),
        crop_y_spec=args.crop_y or None,
        mask_boxes_canvas=masks,
        f_offset=args.f_offset,
    )
    if args.step > 1 and len(keys) > 2:
        ref_out = (args.f0 if args.f_ref is None else args.f_ref) + args.f_offset
        keep = [
            k for idx, k in enumerate(keys)
            if idx == 0 or idx == len(keys) - 1 or idx % args.step == 0 or k["f"] == ref_out
        ]
        keys = keep

    text = json.dumps(keys, indent=2) if args.json else format_js_keys(keys, args.name)
    if args.out:
        out_dir = os.path.dirname(os.path.abspath(args.out))
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as fh:
            fh.write(text + "\n")
    print(text)
    return 0


if __name__ == "__main__":
    sys.exit(main())
