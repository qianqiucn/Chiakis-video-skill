"""cam_speed.py — Camera speed curve, smoothness/jitter, entry-impulse, and cut-momentum analyzer.

Consolidates the camera-motion measurement pipeline referenced in
`references/style-grammar.md` (§6b «Measuring») and `references/benchmark-quality.md` (§2b):
  - Optical-flow frame-pair similarity estimation (DIS dense flow + Tukey IRLS primary,
    Shi-Tomasi + forward-backward LK + RANSAC secondary cross-check);
  - Per-shot speed curves in %W/s (raw + 0.2 s Savitzky-Golay smooth), jitter J and J/mean,
    step ratio, relative frame change, easing shape, t50/t70/t90, half-life, totals, wobble;
  - Entry peak / rest speed (both DIS and LK) and decay-to-10 frames;
  - Cut-boundary momentum: before/after speed (k-frame means), speed ratio, velocity direction
    angle, same-direction flags, share of cuts >= 20 %W/s on both sides, still-to-rush cuts
    (A < 6 -> B >= 20), and braking cuts (A >= 20 -> B < 6);
  - Estimator noise-floor check (--noise-floor VIDEO FRAME) and self-contained verification
    (--self-test).

Run with the vision venv (`python -I -X utf8`); needs cv2, numpy, scipy, ffmpeg.

Examples:
  # Analyze a video (auto-detects cuts unless --cuts is provided)
  python -I -X utf8 scripts/cam_speed.py film.mp4 --from-s 0 --to-s 17.5 --json out.json --plot out.png

  # Analyze with explicit cut list (comma-separated frames or cuts.txt / JSON file)
  python -I -X utf8 scripts/cam_speed.py film.mp4 --from 0 --to 524 --cuts 20,34,50,69,102 --save-probe probe.json

  # Re-analyze a saved probe JSON without recomputing optical flow
  python -I -X utf8 scripts/cam_speed.py --from-probe probe.json --json report.json --plot curves.png

  # Measure estimator noise floor on a frame of a video at its bitrate
  python -I -X utf8 scripts/cam_speed.py --noise-floor film.mp4 118 --bitrate 3.8M

  # Self-contained synthetic test (noise floor, static clip, multi-cut accuracy)
  python -I -X utf8 scripts/cam_speed.py --self-test
"""
from __future__ import annotations

import argparse
from collections import Counter
import copy
import glob
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile

import cv2
import numpy as np
from scipy.signal import savgol_filter

# RMS displacement factor on a uniform 16:9 grid under unit scale or rotation (mlib.py).
RGRID = math.sqrt((1.0 + 0.5625 ** 2) / 12.0)  # ~0.33123

# Reference ranges from references/benchmark-quality.md §2b (factual calibration, not hard gates).
BENCHMARK_REF = {
    "calm_exemplar_3d": {
        "label": "Calm (exemplar 3D opening, 30 fps)",
        "entry_speed": "15-30 %W/s",
        "slow_part": "3-8 %W/s (her/coda 1.5-3; last 3f >= 1)",
        "rush": "last 6-8 f, x1.2-1.6/f, to 15-30 (60 accent)",
        "peak_over_mean": ">= 2.5 (<=20 f shots: >= 2.0)",
        "entry_peak_over_rest": "n/a",
        "cut_speed_ratio": "0.5-2.0 (3D cuts: 0.42-3.6, med 1.14)",
        "cut_direction": "15-30 deg apart",
        "fast_to_fast_share": "n/a",
        "still_to_rush": "planned accents only",
        "braking_cuts": "0 / 12",
        "jitter_over_mean": "0.013-0.019 (rule: <= 0.03)",
        "step_ratio": "1.25 steady, 1.6 rushing",
    },
    "emotional_yi": {
        "label": "Emotional (Yi PV chorus/drop, 30 fps)",
        "entry_speed": "40-100 %W/s (up to 140 accent)",
        "slow_part": "1-3 %W/s, never 0 (1.4-1.9)",
        "rush": "last 3-6 f, x1.4-2.0/f, to >= 20 (40-120 accent)",
        "peak_over_mean": "4.6-9.9",
        "entry_peak_over_rest": ">= 10 (med 39 LK / 94 DIS)",
        "cut_speed_ratio": "0.6-2.0 (fast-to-fast med 1.28)",
        "cut_direction": "15/22 same-dir (<= 45 deg or same push/roll sign)",
        "fast_to_fast_share": ">= 33% (34-39% at >= 20 both sides)",
        "still_to_rush": "12 / 64 (drop/chorus/hit accents)",
        "braking_cuts": "1-2 / 64 (> 20 to < 6)",
        "jitter_over_mean": "not measured (rule: <= 0.03)",
        "step_ratio": "up to 2.0 around a cut",
    },
}


def _configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


# --- BEGIN FFMPEG LOOKUP ---
def find_ffmpeg() -> str:
    for env in ("CHIAKI_FFMPEG", "FFMPEG_PATH", "QCRV_FFMPEG"):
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
    raise FileNotFoundError("ffmpeg not found (set CHIAKI_FFMPEG / FFMPEG_PATH, install imageio-ffmpeg, or add ffmpeg to PATH)")
# --- END FFMPEG LOOKUP ---


def _clean_float(val):
    if val is None:
        return None
    if isinstance(val, (np.floating, float)):
        f = float(val)
        return None if (math.isnan(f) or math.isinf(f)) else f
    if isinstance(val, (np.integer, int)):
        return int(val)
    if isinstance(val, (np.bool_, bool)):
        return bool(val)
    return val


def _sanitize_json(obj):
    if isinstance(obj, dict):
        return {str(k): _sanitize_json(v) for k, v in obj.items()}
    if isinstance(obj, (list, tuple)):
        return [_sanitize_json(v) for v in obj]
    if isinstance(obj, np.ndarray):
        return [_sanitize_json(v) for v in obj.tolist()]
    return _clean_float(obj)


# ---------------------------------------------------------------------------
# Video probing, parsing, and decoding
# ---------------------------------------------------------------------------

def probe_video_info(ff: str, path: str) -> tuple[int, int, float, float | None]:
    """Return (width, height, fps, duration_s_or_none) via ffmpeg -i."""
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
    dur_s = None
    md = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", err)
    if md:
        dur_s = int(md.group(1)) * 3600.0 + int(md.group(2)) * 60.0 + float(md.group(3))
    return w, h, fps, dur_s


def parse_crop_y(spec: str | None, height: int) -> tuple[int, int]:
    if not spec:
        return 0, height
    parts = [float(v.strip()) for v in spec.split(",")]
    if len(parts) != 2:
        raise ValueError(f"expected y0,y1 crop bounds: {spec}")
    a, b = parts
    if 0.0 <= a < b <= 1.0:
        y0, y1 = int(round(a * height)), int(round(b * height))
    else:
        y0, y1 = int(round(a)), int(round(b))
    y0 = max(0, min(y0, height - 2))
    y1 = max(y0 + 2, min(y1, height))
    return y0, y1


def parse_mask_box(spec: str, src_w: int, src_h: int) -> tuple[float, float, float, float]:
    vals = [float(v.strip()) for v in spec.split(",")]
    if len(vals) != 4:
        raise ValueError(f"expected x0,y0,x1,y1 mask box: {spec}")
    x0, y0, x1, y1 = vals
    if 0.0 <= x0 < x1 <= 1.0 and 0.0 <= y0 < y1 <= 1.0:
        return x0 * src_w, y0 * src_h, x1 * src_w, y1 * src_h
    if x0 >= x1 or y0 >= y1:
        raise ValueError(f"invalid mask box bounds: {spec}")
    return x0, y0, x1, y1


def parse_frame_ranges(specs: list[str] | str | None) -> set[int]:
    """Parse 'a-b,c,d-e' or list of such strings into a set of frame indices."""
    out: set[int] = set()
    if not specs:
        return out
    items = [specs] if isinstance(specs, str) else list(specs)
    for s in items:
        if not s:
            continue
        for part in s.split(","):
            part = part.strip()
            if not part:
                continue
            if "-" in part:
                a_s, b_s = part.split("-", 1)
                out.update(range(int(a_s), int(b_s) + 1))
            else:
                out.add(int(part))
    return out


def parse_cuts_arg(spec: str | None) -> tuple[list[int] | None, bool]:
    """Parse --cuts argument.

    Returns (cuts_list_or_None, explicit_flag):
      - None, False -> not provided (auto-detect cuts)
      - [], True    -> '--cuts none' (force single shot, no cuts)
      - [...], True -> explicit cut frames from CSV list or file (JSON, cuts.txt, TSV)
    """
    if spec is None or spec == "":
        return None, False
    low = spec.strip().lower()
    if low in ("none", "off", "0shot", "single"):
        return [], True
    if os.path.isfile(spec):
        with open(spec, encoding="utf-8", errors="replace") as fh:
            txt = fh.read()
        cuts: list[int] = []
        # Try JSON first
        stripped = txt.lstrip()
        if stripped.startswith("[") or stripped.startswith("{"):
            try:
                data = json.loads(txt)
                if isinstance(data, list):
                    for item in data:
                        if isinstance(item, (int, float)):
                            cuts.append(int(item))
                        elif isinstance(item, dict):
                            for key in ("cut", "f", "frame", "start"):
                                if key in item:
                                    cuts.append(int(item[key]))
                                    break
                elif isinstance(data, dict):
                    if "cuts" in data and isinstance(data["cuts"], list):
                        for item in data["cuts"]:
                            if isinstance(item, (int, float)):
                                cuts.append(int(item))
                            elif isinstance(item, dict) and "cut" in item:
                                cuts.append(int(item["cut"]))
                    elif "shots" in data and isinstance(data["shots"], list):
                        for sh in data["shots"][1:]:
                            if isinstance(sh, dict):
                                for key in ("start", "f0"):
                                    if key in sh:
                                        cuts.append(int(sh[key]))
                                        break
                return sorted(set(cuts)), True
            except json.JSONDecodeError:
                pass
        # Text / scan.ps1 cuts.txt / TSV format
        for line in txt.splitlines():
            line = line.strip()
            if not line or line.startswith("#"):
                continue
            m = re.search(r"\b(?:frame|f)\s*(\d+)\b", line, re.IGNORECASE)
            if m:
                cuts.append(int(m.group(1)))
                continue
            # Otherwise take comma/tab/whitespace separated leading int(s)
            m2 = re.match(r"^(\d+)(?:[\s,\t]|$)", line)
            if m2:
                cuts.append(int(m2.group(1)))
            else:
                for tok in re.split(r"[,\s]+", line):
                    if tok.isdigit():
                        cuts.append(int(tok))
        return sorted(set(cuts)), True
    # Comma-separated ints
    cuts = []
    for part in spec.split(","):
        part = part.strip()
        if part:
            cuts.append(int(part))
    return sorted(set(cuts)), True


def stream_gray_frames(
    ff: str,
    path: str,
    f0: int,
    f1: int | None,
    src_w: int,
    y0: int,
    y1: int,
    ww: int,
    wh: int,
):
    """Stream grayscale frames [f0..f1] inclusive (or to EOF if f1 is None) via ffmpeg."""
    trim = f"trim=start_frame={f0}" + (f":end_frame={f1 + 1}" if f1 is not None else "")
    vf = f"{trim},setpts=PTS-STARTPTS,format=gray,crop={src_w}:{y1 - y0}:0:{y0},scale={ww}:{wh}:flags=area"
    cmd = [
        ff, "-hide_banner", "-loglevel", "error", "-i", path, "-map", "0:v:0", "-an",
        "-vf", vf, "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "gray", "-",
    ]
    nb = ww * wh
    with subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as proc:
        assert proc.stdout is not None
        while True:
            buf = proc.stdout.read(nb)
            if len(buf) < nb:
                break
            yield np.frombuffer(buf, np.uint8).reshape(wh, ww).copy()


def detect_cuts_mad(
    ff: str,
    path: str,
    f0: int,
    f1: int | None,
    src_w: int,
    y0: int,
    y1: int,
    thresh: float = 24.0,
    min_gap: int = 6,
) -> tuple[list[int], int]:
    """Fast 320-wide grayscale pass to auto-detect hard cuts (MAD > thresh, >= min_gap apart).

    Matches benchmark-quality.md §3a ("frame difference > 24, at least 6 f apart") using
    greedy peak suppression within min_gap frames so multi-frame transition spikes yield
    a single cut at the highest MAD peak.
    Returns (cuts_list, total_decoded_frames).
    """
    dw = 320
    dh = max(2, int(round((y1 - y0) * dw / src_w / 2)) * 2)
    prev = None
    mads: list[tuple[int, float]] = []
    n_frames = 0
    for fr in stream_gray_frames(ff, path, f0, f1, src_w, y0, y1, dw, dh):
        fidx = f0 + n_frames
        if prev is not None:
            mad = float(np.abs(fr.astype(np.int16) - prev.astype(np.int16)).mean())
            mads.append((fidx, mad))
        prev = fr
        n_frames += 1

    # Candidate frames above threshold; keep local peaks separated by >= min_gap
    cand = [(f, m) for f, m in mads if m > thresh]
    cand.sort(key=lambda x: (-x[1], x[0]))
    selected: list[int] = []
    for f, _m in cand:
        if all(abs(f - c) >= min_gap for c in selected):
            selected.append(f)
    selected.sort()
    return selected, n_frames


# ---------------------------------------------------------------------------
# Optical-flow camera motion probe (exact motion_probe.py formulas)
# ---------------------------------------------------------------------------

def sim_from_affine(M: np.ndarray, cx: float, cy: float) -> tuple[float, float, float, float]:
    a, b = float(M[0, 0]), float(M[1, 0])
    s = float(np.hypot(a, b))
    th = float(np.degrees(np.arctan2(b, a)))
    tc = M @ np.array([cx, cy, 1.0]) - np.array([cx, cy])
    return float(tc[0]), float(tc[1]), s, th


def fit_sim_irls(p: np.ndarray, d: np.ndarray, cx: float, cy: float, iters: int = 8) -> np.ndarray:
    """Robust Tukey-biweight IRLS similarity fit mapping p -> p + d around pivot (cx, cy)."""
    x = p[:, 0] - cx
    y = p[:, 1] - cy
    n = len(x)
    # unknowns: A = a - 1, B = b, tx, ty; u = A*x - B*y + tx; v = B*x + A*y + ty
    G = np.zeros((2 * n, 4), dtype=np.float64)
    G[:n, 0] = x
    G[:n, 1] = -y
    G[:n, 2] = 1.0
    G[n:, 0] = y
    G[n:, 1] = x
    G[n:, 3] = 1.0
    rhs = np.concatenate([d[:, 0], d[:, 1]])
    w = np.ones(2 * n, dtype=np.float64)
    sol = np.zeros(4, dtype=np.float64)
    for _ in range(iters):
        sw = np.sqrt(w)
        sol, *_ = np.linalg.lstsq(G * sw[:, None], rhs * sw, rcond=None)
        r = rhs - G @ sol
        rr = np.hypot(r[:n], r[n:])
        c = max(1.4826 * float(np.median(rr)), 0.05) * 2.5
        wt = np.where(rr < c, (1.0 - (rr / c) ** 2) ** 2, 0.0)
        w = np.concatenate([wt, wt]) + 1e-6
    A, B, tcx, tcy = sol
    a = 1.0 + A
    M = np.array([[a, -B, 0.0], [B, a, 0.0]], dtype=np.float64)
    c_vec = np.array([cx, cy], dtype=np.float64)
    M[:, 2] = c_vec - M[:, :2] @ c_vec + np.array([tcx, tcy], dtype=np.float64)
    return M


def run_probe(
    video: str,
    ff: str,
    f0: int = 0,
    f1: int | None = None,
    cuts: list[int] | None = None,
    auto_cuts: bool = True,
    cut_thresh: float = 24.0,
    cut_min_gap: int = 6,
    crop_y_spec: str | None = None,
    fps_override: float | None = None,
    work_w: int = 960,
    mask_boxes: list[str] | None = None,
    bad_frames: set[int] | None = None,
    no_automask: bool = False,
    quiet: bool = False,
) -> dict:
    """Run motion_probe (both DIS and LK) across [f0..f1] inclusive and return probe dict."""
    sw, sh, src_fps, _dur_s = probe_video_info(ff, video)
    fps = float(fps_override) if fps_override else src_fps
    y0, y1 = parse_crop_y(crop_y_spec, sh)
    ww = int(work_w)
    wh = max(2, int(round((y1 - y0) * ww / sw / 2)) * 2)
    scale_k = ww / sw
    cx, cy = (ww - 1) / 2.0, (wh - 1) / 2.0
    bad = set(bad_frames or ())

    cut_source = "explicit"
    if cuts is None and auto_cuts:
        detected, n_dec = detect_cuts_mad(ff, video, f0, f1, sw, y0, y1, thresh=cut_thresh, min_gap=cut_min_gap)
        cuts_list = detected
        cut_source = f"auto(mad>{cut_thresh:g},gap>={cut_min_gap})"
        if f1 is None and n_dec > 0:
            f1 = f0 + n_dec - 1
    else:
        cuts_list = sorted(set(cuts or []))
        if cuts is None:
            cut_source = "none"

    manual = np.ones((wh, ww), np.uint8)
    for spec in mask_boxes or []:
        bx0, by0, bx1, by1 = parse_mask_box(spec, sw, sh)
        X0, X1 = int(bx0 * scale_k), int(np.ceil(bx1 * scale_k))
        Y0, Y1 = int((by0 - y0) * scale_k), int(np.ceil((by1 - y0) * scale_k))
        manual[max(0, Y0):max(0, Y1), max(0, X0):max(0, X1)] = 0

    lap_grid = (3, 3)
    dis = cv2.DISOpticalFlow_create(cv2.DISOPTICAL_FLOW_PRESET_MEDIUM)

    def process_shot(frames: list[np.ndarray], s0: int) -> tuple[dict, list[dict]]:
        n = len(frames)
        st = np.stack(frames).astype(np.float32)
        mean = st.mean(0)
        std = st.std(0)
        gx = cv2.Sobel(mean, cv2.CV_32F, 1, 0, ksize=3)
        gy = cv2.Sobel(mean, cv2.CV_32F, 0, 1, ksize=3)
        gmag = np.hypot(gx, gy) / 4.0
        overlay = ((std < 3.0) & (gmag > 12.0)).astype(np.uint8)
        overlay = cv2.dilate(overlay, np.ones((7, 7), np.uint8))
        textured = (gmag > 6.0) | (std > 3.0)
        frac = float((overlay > 0).sum()) / max(1, int(textured.sum()))
        use_auto = (not no_automask) and n >= 3 and frac < 0.7
        mask = manual.copy()
        if use_auto:
            mask[overlay > 0] = 0
        info = {
            "start": int(s0),
            "end": int(s0 + n - 1),
            "auto_mask": bool(use_auto),
            "overlay_frac": round(frac, 3),
            "masked_pct": round(100.0 * float((mask == 0).mean()), 1),
        }
        recs: list[dict] = []
        ys_grid, xs_grid = np.mgrid[4:wh:8, 4:ww:8]
        ys_flat = ys_grid.ravel()
        xs_flat = xs_grid.ravel()
        mask_grid = mask[ys_flat, xs_flat] > 0

        for i in range(1, n):
            f = s0 + i
            p_img, n_img = frames[i - 1], frames[i]
            mad = float(np.abs(n_img.astype(np.int16) - p_img.astype(np.int16)).mean())
            r: dict = {"f": int(f), "mad": round(mad, 3), "luma": round(float(n_img.mean()), 2)}
            lap = cv2.Laplacian(n_img, cv2.CV_32F)
            gh, gw = lap_grid
            cells = []
            for yy in range(gh):
                for xx in range(gw):
                    c_patch = lap[yy * wh // gh:(yy + 1) * wh // gh, xx * ww // gw:(xx + 1) * ww // gw]
                    cells.append(round(float(c_patch.var()), 1))
            r["lapv"] = cells
            held = mad < 0.35
            r["held"] = bool(held)

            # LK + RANSAC estimator
            pts = cv2.goodFeaturesToTrack(
                p_img, maxCorners=2000, qualityLevel=0.003, minDistance=5, mask=mask, blockSize=7
            )
            ok = False
            if pts is not None and len(pts) >= 20:
                lk_params = dict(
                    winSize=(21, 21),
                    maxLevel=4,
                    criteria=(cv2.TERM_CRITERIA_EPS | cv2.TERM_CRITERIA_COUNT, 40, 0.01),
                )
                p1, s1, _ = cv2.calcOpticalFlowPyrLK(p_img, n_img, pts, None, **lk_params)
                p0b, s2, _ = cv2.calcOpticalFlowPyrLK(n_img, p_img, p1, None, **lk_params)
                fb = np.linalg.norm((pts - p0b).reshape(-1, 2), axis=1)
                good = (s1.ravel() == 1) & (s2.ravel() == 1) & (fb < 0.3)
                P0 = pts.reshape(-1, 2)[good]
                P1 = p1.reshape(-1, 2)[good]
                r["n_pts"] = int(good.sum())
                if len(P0) >= 20:
                    M, inl = cv2.estimateAffinePartial2D(
                        P0, P1, method=cv2.RANSAC, ransacReprojThreshold=0.6,
                        maxIters=4000, confidence=0.999, refineIters=30,
                    )
                    if M is not None:
                        inl_b = inl.ravel().astype(bool)
                        tx, ty, s_val, th = sim_from_affine(M, cx, cy)
                        r.update(
                            tx=100.0 * tx / ww,
                            ty=100.0 * ty / ww,
                            zoom=100.0 * (s_val - 1.0),
                            rot=th,
                            inl=round(float(inl_b.mean()), 3),
                            n_inl=int(inl_b.sum()),
                        )
                        D = P1 - P0
                        pred = (P0 @ M[:, :2].T + M[:, 2]) - P0
                        res = np.linalg.norm(D - pred, axis=1)
                        mag = np.linalg.norm(D, axis=1)
                        pm = np.linalg.norm(pred, axis=1)
                        r["res_med"] = 100.0 * float(np.median(res)) / ww
                        r["res_p90"] = 100.0 * float(np.percentile(res, 90)) / ww
                        r["fit_rms_pts"] = 100.0 * float(np.sqrt((pm ** 2).mean())) / ww
                        r["mag_p10"] = 100.0 * float(np.percentile(mag, 10)) / ww
                        r["mag_p50"] = 100.0 * float(np.percentile(mag, 50)) / ww
                        r["mag_p90"] = 100.0 * float(np.percentile(mag, 90)) / ww
                        bands = []
                        for bi in range(3):
                            sel_b = (P0[:, 1] >= bi * wh / 3) & (P0[:, 1] < (bi + 1) * wh / 3)
                            if sel_b.sum() >= 10:
                                bands.append([
                                    100.0 * float(np.median(D[sel_b, 0])) / ww,
                                    100.0 * float(np.median(D[sel_b, 1])) / ww,
                                    100.0 * float(np.median(mag[sel_b])) / ww,
                                    int(sel_b.sum()),
                                ])
                            else:
                                bands.append(None)
                        r["bands"] = bands
                        rr = np.hypot(P0[:, 0] - cx, P0[:, 1] - cy) / ww
                        for nm, sel_r in (("inner", rr < 0.2), ("outer", rr >= 0.3)):
                            r[nm] = (
                                [100.0 * float(np.median(mag[sel_r])) / ww, int(sel_r.sum())]
                                if sel_r.sum() >= 10 else None
                            )
                        ok = True

            # DIS dense optical flow + Tukey IRLS similarity fit
            flow = dis.calc(p_img, n_img, None)
            gsel = cv2.Sobel(p_img, cv2.CV_32F, 1, 0) ** 2 + cv2.Sobel(p_img, cv2.CV_32F, 0, 1) ** 2
            sel = mask_grid & (gsel[ys_flat, xs_flat] > 400.0)
            if int(sel.sum()) > 50:
                P = np.stack([xs_flat[sel], ys_flat[sel]], axis=1).astype(np.float64)
                Dd = flow[ys_flat[sel], xs_flat[sel]].astype(np.float64)
                M2 = fit_sim_irls(P, Dd, cx, cy)
                tx2, ty2, s2_val, th2 = sim_from_affine(M2, cx, cy)
                r.update(
                    dis_tx=100.0 * tx2 / ww,
                    dis_ty=100.0 * ty2 / ww,
                    dis_zoom=100.0 * (s2_val - 1.0),
                    dis_rot=th2,
                )

            r["valid"] = bool(ok and not held and f not in bad and r.get("n_inl", 0) >= 20)
            r["bad"] = bool(f in bad)
            recs.append(r)
        return info, recs

    # Filter cuts inside [f0+1 .. f1] (or > f0 if f1 is unknown)
    active_cuts = [c for c in cuts_list if c > f0 and (f1 is None or c <= f1)]
    cut_set = set(active_cuts)

    records: list[dict] = []
    mad_all: list[list] = []
    shot_info: list[dict] = []
    prev_global = None
    fidx = f0
    buf: list[np.ndarray] = []
    shot_start = f0

    for fr in stream_gray_frames(ff, video, f0, f1, sw, y0, y1, ww, wh):
        if prev_global is not None:
            mad_all.append([int(fidx), float(np.abs(fr.astype(np.int16) - prev_global.astype(np.int16)).mean())])
        # Flush previous shot right when a cut frame arrives
        if fidx in cut_set and buf:
            info, recs = process_shot(buf, shot_start)
            shot_info.append(info)
            records.extend(recs)
            if not quiet:
                print(
                    f"[probe] shot f{shot_start}-{fidx - 1}: {len(recs)} pairs, "
                    f"automask={info['auto_mask']} masked={info['masked_pct']}%",
                    file=sys.stderr,
                )
            buf = []
            shot_start = fidx
        prev_global = fr
        buf.append(fr)
        fidx += 1

    if buf:
        info, recs = process_shot(buf, shot_start)
        shot_info.append(info)
        records.extend(recs)
        if not quiet:
            print(
                f"[probe] shot f{shot_start}-{fidx - 1}: {len(recs)} pairs, "
                f"automask={info['auto_mask']} masked={info['masked_pct']}%",
                file=sys.stderr,
            )

    actual_f1 = max(f0, fidx - 1)
    active_cuts = [c for c in active_cuts if f0 < c <= actual_f1]
    return {
        "video": video,
        "fps": fps,
        "work_w": ww,
        "work_h": wh,
        "src_w": sw,
        "src_h": sh,
        "crop_y": [y0, y1],
        "range": [f0, actual_f1],
        "cuts": active_cuts,
        "cut_source": cut_source,
        "shots": shot_info,
        "records": records,
        "mad_all": mad_all,
    }


# ---------------------------------------------------------------------------
# Core metric calculations (exact mlib.py, final_stats.py, shotan.py, entry2.py, cutan.py, summ.py)
# ---------------------------------------------------------------------------

def sg_window(fps: float) -> int:
    w = int(round(0.21 * fps))
    if w % 2 == 0:
        w += 1
    return max(5, w)


def runs(mask: np.ndarray) -> list[tuple[int, int]]:
    idx = np.flatnonzero(mask)
    if len(idx) == 0:
        return []
    out: list[tuple[int, int]] = []
    start = int(idx[0])
    prev = int(idx[0])
    for i in idx[1:]:
        ii = int(i)
        if ii != prev + 1:
            out.append((start, prev))
            start = ii
        prev = ii
    out.append((start, prev))
    return out


def build_series(probe: dict, f0: int, f1: int, est: str = "dis", recs_map: dict | None = None) -> dict:
    """Exact port of mlib.series(probe, f0, f1, est)."""
    fps = float(probe["fps"])
    recs = recs_map if recs_map is not None else {int(r["f"]): r for r in probe["records"]}
    fs = np.arange(f0 + 1, f1 + 1, dtype=np.int64)
    keys = (
        "tx", "ty", "zoom", "rot", "res_med", "fit_rms_pts",
        "mag_p10", "mag_p50", "mag_p90", "inl", "luma", "mad",
    )
    out = {k: np.full(len(fs), np.nan, dtype=np.float64) for k in keys}
    valid = np.zeros(len(fs), dtype=bool)
    held = np.zeros(len(fs), dtype=bool)
    bad = np.zeros(len(fs), dtype=bool)
    for i, f in enumerate(fs):
        r = recs.get(int(f))
        if not r:
            continue
        for k in keys:
            key = ("dis_" + k) if (est == "dis" and k in ("tx", "ty", "zoom", "rot")) else k
            if key in r and r[key] is not None:
                out[k][i] = float(r[key])
        if est == "dis":
            valid[i] = ("dis_tx" in r and r["dis_tx"] is not None) and not r.get("held", False) and not r.get("bad", False)
        else:
            valid[i] = bool(r.get("valid", False))
        held[i] = bool(r.get("held", False))
        bad[i] = bool(r.get("bad", False))

    vx = out["tx"] * fps
    vy = out["ty"] * fps
    vz = out["zoom"] * RGRID * fps
    vr = np.radians(out["rot"]) * RGRID * 100.0 * fps
    V = np.sqrt(vx ** 2 + vy ** 2 + vz ** 2 + vr ** 2)
    return dict(f=fs, valid=valid, held=held, bad=bad, vx=vx, vy=vy, vz=vz, vr=vr, V=V, fps=fps, **out)


def smooth_speed_02s(V: np.ndarray, valid: np.ndarray, fps: float) -> np.ndarray:
    """0.2 s Savitzky-Golay (polyorder 2) smoothed speed curve over contiguous valid runs."""
    w = sg_window(fps)
    out = np.full(len(V), np.nan, dtype=np.float64)
    ok = valid & np.isfinite(V)
    for a, b in runs(ok):
        seg = V[a:b + 1]
        if len(seg) >= w:
            out[a:b + 1] = np.maximum(savgol_filter(seg, w, 2, mode="interp"), 0.0)
        else:
            out[a:b + 1] = seg
    return out


def compute_jitter(d: dict) -> dict | None:
    """Exact port of mlib.jitter(d): RMS residual of 4 velocity components minus 0.2 s SG smooth."""
    fps = d["fps"]
    w = sg_window(fps)
    res = []
    jumps = []
    ok = d["valid"] & np.isfinite(d["V"])
    for a, b in runs(ok):
        if b - a + 1 < w + 2:
            continue
        comp = []
        for k in ("vx", "vy", "vz", "vr"):
            v = d[k][a:b + 1]
            sm = savgol_filter(v, w, 2, mode="interp")
            comp.append(v - sm)
        r = np.sqrt(np.sum(np.stack(comp) ** 2, axis=0))
        res.append(r)
        dv = np.sqrt(sum(np.diff(d[k][a:b + 1]) ** 2 for k in ("vx", "vy", "vz", "vr")))
        jumps.append(dv)
    if not res:
        return None
    allr = np.concatenate(res)
    allj = np.concatenate(jumps) if jumps else np.array([np.nan])
    return {
        "J": float(np.sqrt(np.mean(allr ** 2))),
        "J_p95": float(np.percentile(allr, 95)),
        "jump_max": float(np.nanmax(allj)),
        "jump_p90": float(np.nanpercentile(allj, 90)),
        "n": int(len(allr)),
    }


def fill_invalid(d: dict, keys: tuple[str, ...] = ("tx", "ty", "zoom", "rot")) -> dict[str, np.ndarray]:
    """Exact port of mlib.fill_invalid(d): interpolate interior gaps only; zero ends."""
    out: dict[str, np.ndarray] = {}
    n = len(d["f"])
    if n == 0:
        return {k: np.zeros(0, dtype=np.float64) for k in keys}
    x = np.arange(n, dtype=np.float64)
    ok = d["valid"] & np.isfinite(d["tx"])
    idx = np.flatnonzero(ok)
    for k in keys:
        v = d[k].copy()
        if int(ok.sum()) >= 2:
            v = np.interp(x, x[ok], v[ok])
            v[:idx[0]] = 0.0
            v[idx[-1] + 1:] = 0.0
        else:
            v = np.where(np.isfinite(v) & ok, v, 0.0)
        out[k] = v
    return out


def compute_totals(d: dict) -> dict:
    """Exact port of mlib.totals(d)."""
    fl = fill_invalid(d)
    fps = d["fps"]
    s = float(np.prod(1.0 + fl["zoom"] / 100.0)) if len(fl["zoom"]) else 1.0
    rot = float(np.sum(fl["rot"]))
    tx = float(np.sum(fl["tx"]))
    ty = float(np.sum(fl["ty"]))
    vx, vy = fl["tx"] * fps, fl["ty"] * fps
    vz = fl["zoom"] * RGRID * fps
    vr = np.radians(fl["rot"]) * RGRID * 100.0 * fps
    V = np.sqrt(vx ** 2 + vy ** 2 + vz ** 2 + vr ** 2)
    path = float(np.sum(V) / fps)
    return {"scale": s, "rot": rot, "tx": tx, "ty": ty, "path": path}


def rel_change(d: dict) -> np.ndarray:
    """Exact port of final_stats.rel_change(d): |V_t - V_{t-1}| / ((V_t + V_{t-1})/2)."""
    out = []
    ok = d["valid"] & np.isfinite(d["V"])
    for a, b in runs(ok):
        V = d["V"][a:b + 1]
        if len(V) < 2:
            continue
        m = (V[1:] + V[:-1]) / 2.0
        out.append(np.abs(np.diff(V)) / np.maximum(m, 1e-6))
    return np.concatenate(out) if out else np.array([np.nan])


def edge_vec(d: dict, which: str, k: int = 3) -> dict | None:
    """Exact port of mlib.edge_vec(d, which, k)."""
    ok = np.flatnonzero(d["valid"] & np.isfinite(d["V"]))
    if len(ok) == 0:
        return None
    sel = ok[-k:] if which == "end" else ok[:k]
    v = {c: float(np.mean(d[c][sel])) for c in ("vx", "vy", "vz", "vr", "V")}
    v["frames"] = [int(d["f"][i]) for i in sel]
    return v


def _pair_speed(r: dict, prefix: str, fps: float) -> float | None:
    try:
        x = r[prefix + "tx"]
        y = r[prefix + "ty"]
        z = r[prefix + "zoom"] * RGRID
        o = math.radians(r[prefix + "rot"]) * RGRID * 100.0
        if x is None or y is None or z is None or o is None:
            return None
        return math.sqrt(x * x + y * y + z * z + o * o) * fps
    except (KeyError, TypeError):
        return None


def agree_pair(r: dict, fps: float) -> bool:
    """Exact port of shotan.agree_pair(r): DIS & LK agree within 35% + 2 %W/s and LK n_inl >= 20."""
    vd = _pair_speed(r, "dis_", fps)
    vl = _pair_speed(r, "", fps)
    return (
        vd is not None
        and vl is not None
        and r.get("n_inl", 0) >= 20
        and abs(vd - vl) <= 0.35 * max(vd, vl) + 2.0
    )


def apply_autoflag(
    probe: dict,
    blurk: float = 0.40,
    flash: float = 22.0,
    extra_bad: set[int] | None = None,
    edge_check: bool = True,
    enabled: bool = True,
) -> tuple[dict, dict[int, str]]:
    """Exact port of shotan.py bad-frame flagging (blur, flash, manual, edge DIS/LK agreement).

    Operates on a deep copy of probe so callers keep the original untouched.
    """
    p = copy.deepcopy(probe)
    fps = float(p["fps"])
    recs = {int(r["f"]): r for r in p["records"]}
    autobad: dict[int, str] = {}

    if enabled:
        for sh in p["shots"]:
            fs = [f for f in range(sh["start"] + 1, sh["end"] + 1) if f in recs]
            if not fs:
                continue
            lap_vals = [float(np.mean(recs[f]["lapv"])) for f in fs if recs[f].get("lapv")]
            med = float(np.median(lap_vals)) if lap_vals else 0.0
            for f in fs:
                r = recs[f]
                why = ""
                if med > 0 and r.get("lapv"):
                    lv = float(np.mean(r["lapv"]))
                    if lv < blurk * med and not agree_pair(r, fps):
                        why += "糊"
                pl = recs.get(f - 1, {}).get("luma")
                if pl is not None and r.get("luma") is not None and abs(r["luma"] - pl) > flash:
                    why += "闪"
                if why:
                    autobad[f] = why

    for f in sorted(extra_bad or ()):
        autobad[f] = "手标"

    for f, _why in autobad.items():
        if f in recs:
            recs[f]["bad"] = True

    if enabled and edge_check:
        for sh in p["shots"]:
            fs = [
                f for f in range(sh["start"] + 1, sh["end"] + 1)
                if f in recs and not recs[f].get("bad") and not recs[f].get("held")
            ]
            for seq in (fs, fs[::-1]):
                good = 0
                for f in seq[:6]:
                    if agree_pair(recs[f], fps):
                        good += 1
                        if good >= 3:
                            break
                    else:
                        recs[f]["bad"] = True
                        autobad[f] = "首尾不一致"

    return p, autobad


def _beat_off(fr: int, fps: float, grid: tuple[float, float] | None, bar: int = 8):
    if not grid:
        return None
    hb, anc = grid
    t = fr / fps
    n = round((t - anc) / hb)
    off = (t - (anc + n * hb)) * fps
    kind = "小节" if n % bar == 0 else ("拍" if n % 2 == 0 else "半拍")
    return [round(off, 1), kind]


def _entry_metrics(d: dict) -> dict | None:
    """Exact port of entry2.py entry impulse metrics for one estimator series."""
    ok = d["valid"] & np.isfinite(d["V"])
    idx = np.flatnonzero(ok)
    if len(idx) < 6:
        return None
    V = d["V"]
    n = len(V)
    first = idx[:3]
    pk_i = int(first[int(np.argmax(V[first]))])
    pk = float(V[pk_i])
    v1 = float(V[idx[0]])
    late_idx = idx[idx >= n // 2]
    late = float(np.median(V[late_idx])) if len(late_idx) else float("nan")
    half = next((int(k - pk_i) for k in idx[idx > pk_i] if V[k] <= pk / 2.0), None)
    s10 = next((int(k - idx[0] + 1) for k in idx[idx > pk_i] if V[k] <= 10.0), None)
    contrast = float(pk / max(late, 0.05)) if np.isfinite(late) else None
    return {
        "v1": v1,
        "entry_peak": pk,
        "entry_peak_f": int(d["f"][pk_i]),
        "half_f": half,
        "to10_f": s10,
        "rest_speed": late if np.isfinite(late) else None,
        "peak_over_rest": contrast,
    }


def _wobble_metrics(d: dict) -> dict:
    """Exact port of entry2.py lateral damped wobble detector on first 0.6 s."""
    fl = fill_invalid(d)
    n = len(d["f"])
    win = min(n, int(0.6 * d["fps"]))
    wob = {}
    for k in ("tx", "ty"):
        pos = np.cumsum(fl[k][:win])
        if len(pos) < 12:
            continue
        ker = 9
        sm = np.convolve(np.pad(pos, ker // 2, mode="edge"), np.ones(ker) / ker, mode="valid")
        res = pos - sm
        res = res[3:]
        if len(res) < 2:
            continue
        zc = np.flatnonzero(np.diff(np.sign(res)) != 0)
        pp = float(res.max() - res.min())
        per = float(2.0 * np.mean(np.diff(zc))) if len(zc) >= 2 else None
        wob[k] = {"peak_to_peak_pctW": pp, "zero_crossings": int(len(zc)), "period_f": per}
    return wob


def analyze_probe(
    probe: dict,
    est: str = "dis",
    cuts_override: list[int] | None = None,
    shot_specs: list[tuple[str, int, int]] | None = None,
    autobad: dict[int, str] | None = None,
    k_edge: int = 3,
    grid: tuple[float, float] | None = None,
    bar: int = 8,
    devices: dict[int, str] | None = None,
) -> dict:
    """Compute full curves, per-shot metrics, cut momentum metrics, and summary."""
    fps = float(probe["fps"])
    recs_map = {int(r["f"]): r for r in probe["records"]}
    f_start, f_end = int(probe["range"][0]), int(probe["range"][1])
    autobad = autobad or {}
    devices = devices or {}

    cuts = sorted(
        c for c in (cuts_override if cuts_override is not None else probe.get("cuts", []))
        if f_start < c <= f_end
    )

    # Determine shot list
    if shot_specs:
        shots_iter = shot_specs
    else:
        bounds = [f_start] + cuts + [f_end + 1]
        shots_iter = [
            (f"S{i + 1}", bounds[i], bounds[i + 1] - 1)
            for i in range(len(bounds) - 1)
            if bounds[i] <= bounds[i + 1] - 1
        ]

    shot_rows: list[dict] = []
    curve_frames: list[dict] = []
    shot_series_cache: list[tuple[dict, dict, dict]] = []  # (row, d_primary, d_lk)

    for nm, f0, f1 in shots_iter:
        d = build_series(probe, f0, f1, est=est, recs_map=recs_map)
        d_dis = d if est == "dis" else build_series(probe, f0, f1, est="dis", recs_map=recs_map)
        d_lk = d if est == "lk" else build_series(probe, f0, f1, est="lk", recs_map=recs_map)
        n = len(d["f"])
        ok = d["valid"] & np.isfinite(d["V"])
        idx = np.flatnonzero(ok)

        V_sm02 = smooth_speed_02s(d["V"], d["valid"], fps)
        # shotan.py 5-frame SG smoothing for peak / decay / U-shape
        Vs = np.full(n, np.nan, dtype=np.float64)
        for x0, x1 in runs(ok):
            seg = d["V"][x0:x1 + 1]
            Vs[x0:x1 + 1] = savgol_filter(seg, 5, 2) if len(seg) >= 6 else seg
        Vs = np.maximum(Vs, 0.0)

        # Export per-frame curve points for this shot
        for i in range(n):
            fr = int(d["f"][i])
            vx_i, vy_i = d["vx"][i], d["vy"][i]
            dir_deg = None
            if np.isfinite(vx_i) and np.isfinite(vy_i) and math.hypot(vx_i, vy_i) > 1e-6:
                dir_deg = math.degrees(math.atan2(vy_i, vx_i))
            r_raw = recs_map.get(fr, {})
            curve_frames.append({
                "shot": nm,
                "f": fr,
                "t_s": round(fr / fps, 4),
                "V": _clean_float(d["V"][i]),
                "V_smooth_02s": _clean_float(V_sm02[i]),
                "V_dis": _clean_float(d_dis["V"][i]),
                "V_lk": _clean_float(d_lk["V"][i]),
                "vx": _clean_float(vx_i),
                "vy": _clean_float(vy_i),
                "vz": _clean_float(d["vz"][i]),
                "vr": _clean_float(d["vr"][i]),
                "dir_deg": _clean_float(dir_deg),
                "valid": bool(ok[i]),
                "valid_lk": bool(d_lk["valid"][i]),
                "held": bool(d["held"][i]),
                "bad": bool(d["bad"][i]),
                "bad_reason": autobad.get(fr, ""),
                "luma": _clean_float(d["luma"][i]),
                "mad": _clean_float(d["mad"][i]),
                "inl": _clean_float(r_raw.get("inl")),
                "n_inl": r_raw.get("n_inl"),
            })

        row: dict = {
            "name": nm,
            "f0": int(f0),
            "f1": int(f1),
            "t0_s": round(f0 / fps, 3),
            "t1_s": round(f1 / fps, 3),
            "dur_f": int(f1 - f0 + 1),
            "dur_s": round((f1 - f0 + 1) / fps, 3),
            "n_pairs": int(n),
            "n_valid": int(ok.sum()),
            "n_held": int(d["held"].sum()),
            "bad_frames": sorted(f for f in autobad if f0 < f <= f1),
            "cut_beat": _beat_off(f0, fps, grid, bar),
        }

        if int(ok.sum()) < 4:
            shot_rows.append(row)
            shot_series_cache.append((row, d, d_lk))
            continue

        V = d["V"]
        mean = float(np.nanmean(V[ok]))
        med = float(np.nanmedian(V[ok]))
        pk_i = int(np.nanargmax(Vs))
        pk = float(Vs[pk_i])
        s3 = float(np.mean(V[idx[:3]]))
        e3 = float(np.mean(V[idx[-3:]]))

        # Jitter (exact mlib.jitter)
        jit = compute_jitter(d)
        J_val = jit["J"] if jit else None
        J_over_mean = (J_val / mean) if (J_val is not None and mean > 0) else None

        # Relative frame-to-frame speed change (exact final_stats.rel_change)
        rc = rel_change(d)
        rc_fin = rc[np.isfinite(rc)]
        rc_p95 = float(np.percentile(rc_fin, 95)) if len(rc_fin) else None
        rc_max = float(np.max(rc_fin)) if len(rc_fin) else None

        # Adjacent-frame speed step ratio (exact shotan.py lines 209-216)
        ratios: list[float] = []
        for x0, x1 in runs(ok):
            seg_v = V[x0:x1 + 1]
            if len(seg_v) >= 2:
                r_step = np.maximum(seg_v[1:], 1e-3) / np.maximum(seg_v[:-1], 1e-3)
                ratios.extend(np.maximum(r_step, 1.0 / r_step).tolist())
        step_p95 = float(np.percentile(ratios, 95)) if ratios else None
        step_max = float(np.max(ratios)) if ratios else None

        # Dead stops and sudden jumps (exact mlib.easing lines 179-185)
        dead = int(np.sum(V[ok] < 0.15 * med)) if med > 0 else 0
        jumps = 0
        for x0, x1 in runs(ok):
            if x1 > x0:
                jumps += int(np.sum(np.abs(np.diff(V[x0:x1 + 1])) > 0.5 * med))

        # Totals & cumulative distance fractions t50/t70/t90 (exact shotan.py lines 171-184)
        tot = compute_totals(d)
        fl = fill_invalid(d)
        vx_f, vy_f = fl["tx"] * fps, fl["ty"] * fps
        vz_f = fl["zoom"] * RGRID * fps
        vr_f = np.radians(fl["rot"]) * RGRID * 100.0 * fps
        Vf = np.sqrt(vx_f ** 2 + vy_f ** 2 + vz_f ** 2 + vr_f ** 2)
        cum = np.cumsum(Vf) / fps
        t50 = t70 = t90 = None
        t70_f = t90_f = None
        if len(cum) > 0 and cum[-1] > 0:
            def _tfrac(q: float) -> float:
                k_idx = int(np.searchsorted(cum, q * cum[-1]))
                return (k_idx + 1) / n
            t50, t70, t90 = _tfrac(0.5), _tfrac(0.7), _tfrac(0.9)
            t70_f, t90_f = int(round(t70 * n)), int(round(t90 * n))

        # Half-life, quarter-life, rise, exponential half-life (exact shotan.py lines 185-207)
        hl = q4 = None
        for k_i in range(pk_i, n):
            if not np.isfinite(Vs[k_i]):
                continue
            if hl is None and Vs[k_i] <= pk / 2.0:
                hl = k_i - pk_i
            if Vs[k_i] <= pk / 4.0:
                q4 = k_i - pk_i
                break
        rise = None
        for k_i in range(pk_i, -1, -1):
            if np.isfinite(Vs[k_i]) and Vs[k_i] <= pk / 4.0:
                rise = pk_i - k_i
                break
        seg_exp = [(k_i - pk_i, Vs[k_i]) for k_i in range(pk_i, n) if np.isfinite(Vs[k_i]) and Vs[k_i] > 0.12 * pk]
        exp_half_f = None
        if len(seg_exp) >= 5 and pk_i < n - 5:
            tt = np.array([s[0] for s in seg_exp], dtype=np.float64)
            vv = np.log(np.array([s[1] for s in seg_exp], dtype=np.float64))
            sl = float(np.polyfit(tt, vv, 1)[0])
            exp_half_f = float(math.log(2.0) / -sl) if sl < 0 else None

        # Component excursion & overshoot/back_ratio (exact shotan.py lines 217-230)
        comps = {
            "tx": fl["tx"],
            "ty": fl["ty"],
            "zoom": np.log1p(np.maximum(fl["zoom"] / 100.0, -0.99)) * 100.0,
            "rot": fl["rot"],
        }
        scale_edge = {"tx": 1.0, "ty": 1.0, "zoom": RGRID, "rot": math.radians(1.0) * RGRID * 100.0}
        comp = {}
        for ck, cv in comps.items():
            pos = np.cumsum(cv)
            ext_i = int(np.argmax(np.abs(pos)))
            ext = float(pos[ext_i])
            fin = float(pos[-1])
            absm = float(np.sum(np.abs(cv)))
            comp[ck] = {
                "final": fin,
                "extreme": ext,
                "extreme_f": int(d["f"][ext_i]),
                "absmove": absm,
                "edge_path": absm * scale_edge[ck],
                "back": abs(ext - fin),
                "back_ratio": (abs(ext - fin) / abs(ext)) if abs(ext) > 1e-6 else 0.0,
            }
        dom = max(comp, key=lambda ck: comp[ck]["edge_path"])

        # Alternating shake count (exact shotan.py lines 231-248)
        shake = 0
        for sk in ("tx", "ty"):
            sv = d[sk]
            for x0, x1 in runs(ok):
                s_run = sv[x0:x1 + 1]
                if len(s_run) < 7:
                    continue
                r_sh = s_run - savgol_filter(s_run, 7, 1)
                sg = np.sign(r_sh) * (np.abs(r_sh) > 0.12)
                run_c = 0
                for j_i in range(1, len(sg)):
                    if sg[j_i] != 0 and sg[j_i] == -sg[j_i - 1]:
                        run_c += 1
                    else:
                        shake = max(shake, run_c)
                        run_c = 0
                shake = max(shake, run_c)

        # Thirds and shape classification (exact shotan.py lines 249-275)
        thirds = []
        for t3 in range(3):
            sel3 = idx[(idx >= t3 * n / 3.0) & (idx < (t3 + 1) * n / 3.0)]
            thirds.append(float(np.mean(V[sel3])) if len(sel3) else float("nan"))
        thirds_rel = [t / mean if (mean > 0 and np.isfinite(t)) else None for t in thirds]

        pp = pk_i / max(1, n - 1)
        shape = "混合"
        fin_thirds = [t for t in thirds if np.isfinite(t)]
        if fin_thirds:
            mx_t, mn_t = max(fin_thirds), min(fin_thirds)
            if mn_t > 0 and mx_t / mn_t < 1.35 and (mean > 0 and pk / mean < 1.8):
                shape = "匀速漂移"
            elif pp <= 0.3 and hl is not None and hl <= 0.35 * n:
                shape = "冲进-落定"
            elif pp >= 0.75 and e3 >= 1.8 * mean:
                shape = "加速冲切"
            elif 0.25 < pp < 0.75 and s3 < 0.6 * pk and e3 < 0.6 * pk:
                shape = "S 曲线"
            elif pp <= 0.3:
                shape = "长缓出"
        if n > 8:
            mid_seg = Vs[int(n * 0.25):int(n * 0.75)]
            mid = float(np.nanmin(mid_seg)) if np.isfinite(mid_seg).any() else float("nan")
            if np.isfinite(mid) and mid > 0 and s3 > 2.5 * mid and e3 > 2.5 * mid:
                shape = "U 形"
        rc_rot = comp["rot"]
        if abs(rc_rot["extreme"]) > 3.0 and rc_rot["back_ratio"] > 0.6:
            shape += "+转后回正"

        # Entry peak / rest speed (exact entry2.py, both primary & LK)
        entry_pri = _entry_metrics(d)
        entry_lk = _entry_metrics(d_lk)
        wobble = _wobble_metrics(d_dis)

        # Parallax summary when LK metrics are present
        parallax = None
        if np.isfinite(d["inl"][ok]).any():
            parallax = {
                "res_over_fit": _clean_float(
                    np.nanmedian(d["res_med"][ok] / np.maximum(d["fit_rms_pts"][ok], 1e-4))
                ),
                "p90_over_p10": _clean_float(
                    np.nanmedian(d["mag_p90"][ok] / np.maximum(d["mag_p10"][ok], 1e-4))
                ),
                "inl_median": _clean_float(np.nanmedian(d["inl"][ok])),
            }

        row.update({
            "mean": mean,
            "median": med,
            "start3": s3,
            "end3": e3,
            "peak": pk,
            "peak_f": int(d["f"][pk_i]),
            "peak_pos": pp,
            "peak_mean": (pk / mean) if mean > 0 else None,
            "first_valid_f": int(d["f"][idx[0]]),
            "last_valid_f": int(d["f"][idx[-1]]),
            "thirds_rel": thirds_rel,
            "jitter": jit,
            "J": J_val,
            "J_over_mean": J_over_mean,
            "rel_change_p95": rc_p95,
            "rel_change_max": rc_max,
            "step_ratio_p95": step_p95,
            "step_ratio_max": step_max,
            "dead_frames": dead,
            "jump_frames": jumps,
            "t50": t50,
            "t70": t70,
            "t90": t90,
            "t70_f": t70_f,
            "t90_f": t90_f,
            "half_f": hl,
            "quarter_f": q4,
            "rise_f": rise,
            "exp_half_f": exp_half_f,
            "entry": entry_pri,
            "entry_lk": entry_lk,
            "wobble": wobble,
            "totals": tot,
            "dominant": dom,
            "comp": comp,
            "shake_alt": shake,
            "shape": shape,
            "parallax": parallax,
            "peak_beat": _beat_off(int(d["f"][pk_i]), fps, grid, bar),
        })
        if hl is not None:
            half_f_abs = int(d["f"][min(n - 1, pk_i + hl)])
            row["half_at_f"] = half_f_abs
            row["half_beat"] = _beat_off(half_f_abs, fps, grid, bar)

        shot_rows.append(row)
        shot_series_cache.append((row, d, d_lk))

    # -----------------------------------------------------------------------
    # Cut momentum analysis (exact cutan.py + summ.py formulas)
    # -----------------------------------------------------------------------
    allc = [f_start] + cuts + [f_end + 1]
    cut_rows: list[dict] = []

    def _domc(v: dict) -> str:
        c4 = {"x": abs(v["vx"]), "y": abs(v["vy"]), "z": abs(v["vz"]), "r": abs(v["vr"])}
        return max(c4, key=c4.get)

    for i in range(1, len(allc) - 1):
        a0, c, b1 = allc[i - 1], allc[i], allc[i + 1] - 1
        da = build_series(probe, a0, c - 1, est=est, recs_map=recs_map)
        db = build_series(probe, c, b1, est=est, recs_map=recs_map)
        va = edge_vec(da, "end", k_edge)
        vb = edge_vec(db, "start", k_edge)
        crow: dict = {
            "cut": int(c),
            "t_s": round(c / fps, 3),
            "device": devices.get(c, ""),
            "beat": _beat_off(c, fps, grid, bar),
        }
        if not va or not vb:
            crow["cls"] = "量不到"
            crow["measurable"] = False
            cut_rows.append(crow)
            continue

        gap = vb["frames"][0] - va["frames"][-1] - 1
        dv = []
        for f in range(va["frames"][-1] + 1, vb["frames"][0]):
            r = recs_map.get(f)
            if r and r.get("bad") and r.get("dis_tx") is not None:
                x = r["dis_tx"] * fps
                y = r["dis_ty"] * fps
                z = r["dis_zoom"] * RGRID * fps
                o = math.radians(r["dis_rot"]) * RGRID * 100.0 * fps
                dv.append(math.sqrt(x * x + y * y + z * z + o * o))
        crow["device_flow"] = float(np.median(dv)) if dv else None

        ta = np.array([va["vx"], va["vy"]], dtype=np.float64)
        tb = np.array([vb["vx"], vb["vy"]], dtype=np.float64)
        na = float(np.linalg.norm(ta))
        nb = float(np.linalg.norm(tb))
        ang = float(np.degrees(np.arccos(np.clip(float(ta @ tb) / (na * nb), -1.0, 1.0)))) if (na > 3.0 and nb > 3.0) else None
        zs = (np.sign(va["vz"]) == np.sign(vb["vz"])) if (abs(va["vz"]) > 3.0 and abs(vb["vz"]) > 3.0) else None
        rs = (np.sign(va["vr"]) == np.sign(vb["vr"])) if (abs(va["vr"]) > 3.0 and abs(vb["vr"]) > 3.0) else None

        A, B = float(va["V"]), float(vb["V"])
        ratio = (B / A) if A > 1e-6 else float("inf")
        domA, domB = _domc(va), _domc(vb)

        same_dir: list[str] = []
        if ang is not None and ang <= 45.0:
            same_dir.append(f"平移同向{ang:.0f}°")
        if zs:
            same_dir.append("推拉同号")
        if rs:
            same_dir.append("滚转同号")
        opp: list[str] = []
        if ang is not None and ang >= 135.0:
            opp.append(f"平移反向{ang:.0f}°")
        if zs is False:
            opp.append("推拉反号")
        if rs is False:
            opp.append("滚转反号")

        if A < 6.0 and B < 6.0:
            cls = "静接静"
        elif A >= 20.0 and B < 6.0:
            cls = "急刹"
        elif A < 6.0 and B >= 20.0:
            cls = "重音重置(静→冲)"
        elif A < 6.0 or B < 6.0:
            cls = "弱接"
        elif same_dir and 0.4 <= ratio <= 3.6:
            cls = "带势(同向)"
        elif same_dir and ratio > 3.6:
            cls = "加速接(同向、后更快)"
        elif same_dir and ratio < 0.4:
            cls = "减速接(同向、后更慢)"
        elif opp and B > A and domB == "z":
            cls = "过冲回弹(后镜反向落定)"
        elif opp:
            cls = "换向"
        else:
            cls = "换种(动→动、运动种类不同)"

        crow.update({
            "measurable": True,
            "gap": int(gap),
            "A": A,
            "B": B,
            "ratio": ratio,
            "ang": ang,
            "zsame": None if zs is None else bool(zs),
            "rsame": None if rs is None else bool(rs),
            "cls": cls,
            "va": va,
            "vb": vb,
            "same": same_dir,
            "opp": opp,
            "domA": domA,
            "domB": domB,
        })
        cut_rows.append(crow)

    # -----------------------------------------------------------------------
    # Clip-level summary (exact summ.py + benchmark-quality.md §2b metrics)
    # -----------------------------------------------------------------------
    measured_shots = [s for s in shot_rows if "mean" in s]
    moving_shots = [s for s in measured_shots if s["mean"] >= 3.0]
    impulse_shots = [s for s in moving_shots if s["peak_pos"] <= 0.15]
    rush_shots = [s for s in moving_shots if s["peak_pos"] >= 0.85]

    j_shots = [s for s in measured_shots if s.get("J_over_mean") is not None]
    j_mov = [s for s in moving_shots if s.get("J_over_mean") is not None]

    def _med_iqr(vals: list[float]) -> dict | None:
        arr = [float(v) for v in vals if v is not None and np.isfinite(v)]
        if not arr:
            return None
        return {
            "median": float(np.median(arr)),
            "p25": float(np.percentile(arr, 25)),
            "p75": float(np.percentile(arr, 75)),
            "min": float(np.min(arr)),
            "max": float(np.max(arr)),
            "n": len(arr),
        }

    mc = [c for c in cut_rows if c.get("measurable")]
    ff_cuts = [c for c in mc if c["A"] >= 20.0 and c["B"] >= 20.0]
    still_to_rush = [c for c in mc if c["A"] < 6.0 and c["B"] >= 20.0]
    braking = [c for c in mc if c["A"] >= 20.0 and c["B"] < 6.0]
    mid_to_mid = [c for c in mc if 6.0 <= c["A"] < 20.0 and 6.0 <= c["B"] < 20.0]
    still_to_still = [c for c in mc if c["A"] < 6.0 and c["B"] < 6.0]
    weak_restart = [c for c in mc if c["A"] < 6.0 and 6.0 <= c["B"] < 20.0]
    both_moving = [c for c in mc if c["A"] >= 6.0 and c["B"] >= 6.0]

    def _short_cut_entry(c: dict) -> dict:
        return {
            "cut": c["cut"],
            "t_s": c["t_s"],
            "A": round(c["A"], 2),
            "B": round(c["B"], 2),
            "ratio": _clean_float(c["ratio"]),
            "ang": _clean_float(c["ang"]),
            "domA": c["domA"],
            "domB": c["domB"],
            "gap": c["gap"],
            "device": c["device"],
            "beat": c["beat"],
        }

    summary = {
        "n_shots_total": len(shot_rows),
        "n_shots_measured": len(measured_shots),
        "n_shots_moving": len(moving_shots),
        "n_shots_impulse": len(impulse_shots),
        "n_shots_rush_out": len(rush_shots),
        "shape_counts": dict(Counter(s["shape"].split("+")[0] for s in moving_shots)),
        "mean_speed": _med_iqr([s["mean"] for s in moving_shots]),
        "peak_over_mean": _med_iqr([s["peak_mean"] for s in moving_shots]),
        "t70": _med_iqr([s["t70"] for s in moving_shots if s.get("t70") is not None]),
        "jitter_J": _med_iqr([s["J"] for s in j_shots]),
        "jitter_over_mean_all": _med_iqr([s["J_over_mean"] for s in j_shots]),
        "jitter_over_mean_moving": _med_iqr([s["J_over_mean"] for s in j_mov]),
        "step_ratio_p95": _med_iqr([s["step_ratio_p95"] for s in moving_shots if s.get("step_ratio_p95") is not None]),
        "step_ratio_max": _med_iqr([s["step_ratio_max"] for s in moving_shots if s.get("step_ratio_max") is not None]),
        "entry_peak_over_rest_moving": _med_iqr([
            s["entry"]["peak_over_rest"] for s in moving_shots
            if s.get("entry") and s["entry"].get("peak_over_rest") is not None
        ]),
        "entry_peak_over_rest_moving_lk": _med_iqr([
            s["entry_lk"]["peak_over_rest"] for s in moving_shots
            if s.get("entry_lk") and s["entry_lk"].get("peak_over_rest") is not None
        ]),
        "entry_peak_over_rest_impulse": _med_iqr([
            s["entry"]["peak_over_rest"] for s in impulse_shots
            if s.get("entry") and s["entry"].get("peak_over_rest") is not None
        ]),
        "entry_peak_over_rest_impulse_lk": _med_iqr([
            s["entry_lk"]["peak_over_rest"] for s in impulse_shots
            if s.get("entry_lk") and s["entry_lk"].get("peak_over_rest") is not None
        ]),
        "impulse_entry_peak": _med_iqr([
            s["entry"]["entry_peak"] for s in impulse_shots
            if s.get("entry") and s["entry"].get("entry_peak") is not None
        ]),
        "impulse_rest_speed": _med_iqr([
            s["entry"]["rest_speed"] for s in impulse_shots
            if s.get("entry") and s["entry"].get("rest_speed") is not None
        ]),
        "impulse_half_s": _med_iqr([
            s["half_f"] / fps for s in impulse_shots if s.get("half_f") is not None
        ]),
        "impulse_to10_f": _med_iqr([
            s["entry"]["to10_f"] for s in impulse_shots
            if s.get("entry") and s["entry"].get("to10_f") is not None
        ]),
        "n_cuts_total": len(cut_rows),
        "n_cuts_measurable": len(mc),
        "cut_class_counts": dict(Counter(c["cls"] for c in mc)),
        "fast_to_fast_count": len(ff_cuts),
        "fast_to_fast_share": (len(ff_cuts) / len(mc)) if mc else None,
        "fast_to_fast_pct": (100.0 * len(ff_cuts) / len(mc)) if mc else None,
        "fast_to_fast_same_dir_count": sum(1 for c in ff_cuts if c["same"]),
        "fast_to_fast_ratio": _med_iqr([c["ratio"] for c in ff_cuts]),
        "both_moving_count": len(both_moving),
        "both_moving_same_dir_count": sum(1 for c in both_moving if c["same"]),
        "both_moving_ratio": _med_iqr([c["ratio"] for c in both_moving]),
        "both_moving_angle_deg": _med_iqr([c["ang"] for c in both_moving if c["ang"] is not None]),
        "pre_cut_moving_ge6_count": sum(1 for c in mc if c["A"] >= 6.0),
        "pre_cut_fast_ge20_count": sum(1 for c in mc if c["A"] >= 20.0),
        "faster_side_speed": _med_iqr([max(c["A"], c["B"]) for c in mc]),
        "pre_cut_speed": _med_iqr([c["A"] for c in mc]),
        "post_cut_speed": _med_iqr([c["B"] for c in mc]),
        "still_to_rush_count": len(still_to_rush),
        "still_to_rush_cuts": [_short_cut_entry(c) for c in still_to_rush],
        "braking_count": len(braking),
        "braking_cuts": [_short_cut_entry(c) for c in braking],
        "weak_restart_count": len(weak_restart),
        "weak_restart_cuts": [_short_cut_entry(c) for c in weak_restart],
        "mid_to_mid_count": len(mid_to_mid),
        "still_to_still_count": len(still_to_still),
    }

    return {
        "meta": {
            "video": probe.get("video", ""),
            "fps": fps,
            "src_w": probe.get("src_w"),
            "src_h": probe.get("src_h"),
            "work_w": probe.get("work_w"),
            "work_h": probe.get("work_h"),
            "crop_y": probe.get("crop_y"),
            "range": [f_start, f_end],
            "cuts": cuts,
            "cut_source": probe.get("cut_source", "probe"),
            "est": est,
            "k_edge": k_edge,
            "sg_window_f": sg_window(fps),
            "sg_window_s": round(sg_window(fps) / fps, 3),
            "grid": list(grid) if grid else None,
        },
        "summary": summary,
        "benchmarks": BENCHMARK_REF,
        "shots": shot_rows,
        "cuts": cut_rows,
        "curves": curve_frames,
        "autobad": {str(k): v for k, v in sorted(autobad.items())},
        "_cache": shot_series_cache,
    }


# ---------------------------------------------------------------------------
# Terminal report formatting
# ---------------------------------------------------------------------------

def _fmt_num(val, fmt: str = ".2f", fallback: str = "-") -> str:
    if val is None or (isinstance(val, float) and (math.isnan(val) or math.isinf(val))):
        return fallback
    return format(val, fmt)


def print_report(res: dict, show_frames: bool = False) -> None:
    meta = res["meta"]
    sm = res["summary"]
    fps = meta["fps"]
    f0, f1 = meta["range"]
    print(
        f"=== cam_speed | {meta['video']} | f{f0}-{f1} ({(f1 - f0 + 1) / fps:.2f}s @ {fps:.3g} fps) "
        f"| est={meta['est']} | SG={meta['sg_window_f']}f ({meta['sg_window_s']:.2f}s) "
        f"| cuts={len(meta['cuts'])} ({meta['cut_source']}) ==="
    )

    # 1. Summary vs benchmark-quality.md §2b
    print("\n--- Summary vs benchmark-quality.md §2b ---")
    jm_m = sm["jitter_over_mean_moving"] or sm["jitter_over_mean_all"]
    pm_m = sm["peak_over_mean"]
    er_imp = sm["entry_peak_over_rest_impulse"]
    er_mov = sm["entry_peak_over_rest_moving"]
    er_lk = sm["entry_peak_over_rest_impulse_lk"] or sm["entry_peak_over_rest_moving_lk"]
    br = sm["both_moving_ratio"]
    ffr = sm["fast_to_fast_ratio"]
    ang_s = sm["both_moving_angle_deg"]

    def _med_str(stat, fmt=".2f"):
        if not stat:
            return "-"
        return f"med {stat['median']:{fmt}} (IQR {stat['p25']:{fmt}}-{stat['p75']:{fmt}}, n={stat['n']})"

    print(f"  Shots: {sm['n_shots_total']} total | {sm['n_shots_measured']} measured | {sm['n_shots_moving']} moving (mean>=3) | {sm['n_shots_impulse']} impulse (pk<=0.15) | {sm['n_shots_rush_out']} rush-out (pk>=0.85)")
    if sm["shape_counts"]:
        print("  Shapes: " + ", ".join(f"{k} {v}" for k, v in sorted(sm["shape_counts"].items(), key=lambda x: -x[1])))
    print(f"  Jitter (J/mean):        {_med_str(jm_m, '.3f')}   [ref: calm 0.013-0.019; continuous <= 0.03]")
    print(f"  Peak / mean (moving):   {_med_str(pm_m, '.2f')}   [ref: calm >= 2.5; Yi chorus 4.6-9.9]")
    print(f"  t70 (moving):           {_med_str(sm['t70'], '.2f')}   [ref: expo.out ~0.17, power4 ~0.26, uniform 0.70]")
    print(f"  Entry peak / rest:      impulse {_med_str(er_imp, '.1f')} | all-mov {_med_str(er_mov, '.1f')} | LK {_med_str(er_lk, '.1f')}   [ref: Yi >= 10, med 39 LK / 94 DIS]")
    print(f"  Step ratio p95 / max:   p95 {_med_str(sm['step_ratio_p95'], '.2f')} | max {_med_str(sm['step_ratio_max'], '.2f')}   [ref: 1.25 steady, 1.6 rush, <= 2.0 near cut]")

    if sm["n_cuts_total"] > 0:
        ff_pct = f"{sm['fast_to_fast_pct']:.1f}%" if sm["fast_to_fast_pct"] is not None else "-"
        print(f"  Cuts measurable:        {sm['n_cuts_measurable']}/{sm['n_cuts_total']} (pre>=6: {sm['pre_cut_moving_ge6_count']}, pre>=20: {sm['pre_cut_fast_ge20_count']})")
        print(f"  Cuts >=20 both sides:   {sm['fast_to_fast_count']}/{sm['n_cuts_measurable']} ({ff_pct}; same-dir {sm['fast_to_fast_same_dir_count']}/{sm['fast_to_fast_count']})   [ref: Yi >= 33% (34-39%)]")
        print(f"  Cut speed ratio (B/A):  both-mov {_med_str(br, '.2f')} | fast->fast {_med_str(ffr, '.2f')}   [ref: calm 0.42-3.6 med 1.14; Yi 0.6-2.0 med 1.28]")
        print(f"  Cut direction angle:    {_med_str(ang_s, '.1f')} deg (same-dir {sm['both_moving_same_dir_count']}/{sm['both_moving_count']} both-mov)   [ref: calm 15-30 deg; Yi <=45 deg 15/22]")
        print(f"  Still-to-rush (<6->20): {sm['still_to_rush_count']}/{sm['n_cuts_measurable']}   [ref: planned accents only; Yi 12/64]")
        print(f"  Braking cuts (20-><6):  {sm['braking_count']}/{sm['n_cuts_measurable']}   [ref: calm 0/12; Yi 1-2/64]")
        print(f"  Weak restarts (<6->6-20): {sm['weak_restart_count']}/{sm['n_cuts_measurable']} | Mid->Mid: {sm['mid_to_mid_count']} | Still->Still: {sm['still_to_still_count']}")
        if sm["cut_class_counts"]:
            print("  Cut classes: " + ", ".join(f"{k} {v}" for k, v in sorted(sm["cut_class_counts"].items(), key=lambda x: -x[1])))

    # 2. Per-shot table
    print("\n--- Per-Shot Metrics (%W/s) ---")
    print(
        f"{'Shot':<6} {'Frames':<11} {'Sec':>5} {'Val':>6} {'Mean':>6} {'S3':>6} {'E3':>6} "
        f"{'Peak@pos':>11} {'Pk/M':>5} {'Pk/Rst':>6} {'J':>5} {'J/M':>6} {'Stp95':>5} {'t70':>4} {'Scale':>6} {'Rot':>6} {'Shape'}"
    )
    for s in res["shots"]:
        rng = f"f{s['f0']}-{s['f1']}"
        if "mean" not in s:
            print(f"{s['name']:<6} {rng:<11} {s['dur_s']:5.2f} {s['n_valid']:2d}/{s['n_pairs']:<3d} (insufficient valid frames)")
            continue
        pk_str = f"{s['peak']:5.1f}@{s['peak_pos']:.2f}"
        ep_r = s["entry"]["peak_over_rest"] if (s.get("entry") and s["entry"].get("peak_over_rest") is not None) else None
        tot = s["totals"]
        print(
            f"{s['name']:<6} {rng:<11} {s['dur_s']:5.2f} {s['n_valid']:2d}/{s['n_pairs']:<3d} "
            f"{s['mean']:6.1f} {s['start3']:6.1f} {s['end3']:6.1f} {pk_str:>11} "
            f"{_fmt_num(s['peak_mean'], '.1f'):>5} {_fmt_num(ep_r, '.1f'):>6} "
            f"{_fmt_num(s['J'], '.2f'):>5} {_fmt_num(s['J_over_mean'], '.3f'):>6} "
            f"{_fmt_num(s['step_ratio_p95'], '.2f'):>5} {_fmt_num(s['t70'], '.2f'):>4} "
            f"x{tot['scale']:.3f} {tot['rot']:+5.1f} {s['shape']}"
        )

    # 3. Per-cut table
    if res["cuts"]:
        print("\n--- Per-Cut Momentum ---")
        print(f"{'Cut':<7} {'Time':>6} {'Before(d)':>10} {'After(d)':>10} {'Ratio':>6} {'Ang':>6} {'Gap':>3} {'Dir/Flags':<20} {'Class'}")
        for c in res["cuts"]:
            if not c.get("measurable"):
                print(f"f{c['cut']:<6d} {c['t_s']:6.2f} {'-':>10} {'-':>10} {'-':>6} {'-':>6} {'-':>3} {'-':<20} {c['cls']}")
                continue
            flags = " ".join(c["same"] + c["opp"]) or "-"
            ang_s_c = f"{c['ang']:5.1f}" if c["ang"] is not None else "    -"
            rat_s = f"{c['ratio']:6.2f}" if (c["ratio"] is not None and math.isfinite(c["ratio"])) else "   inf"
            dev_s = f" [{c['device']}]" if c["device"] else ""
            dfl_s = f" (trans_flow {c['device_flow']:.0f})" if c.get("device_flow") is not None else ""
            print(
                f"f{c['cut']:<6d} {c['t_s']:6.2f} {c['A']:6.1f}({c['domA']}) {c['B']:6.1f}({c['domB']}) "
                f"{rat_s} {ang_s_c} {c['gap']:3d} {flags:<20} {c['cls']}{dev_s}{dfl_s}"
            )

    # 4. Explicit still-to-rush & braking cut lists
    print("\n--- Still-to-Rush Cuts (A < 6 -> B >= 20 %W/s) ---")
    if sm["still_to_rush_cuts"]:
        for c in sm["still_to_rush_cuts"]:
            print(
                f"  f{c['cut']} ({c['t_s']:.2f}s): {c['A']:.1f}({c['domA']}) -> {c['B']:.1f}({c['domB']}) "
                f"ratio={_fmt_num(c['ratio'], '.2f')} gap={c['gap']}f"
                + (f" device={c['device']}" if c["device"] else "")
                + (f" beat={c['beat']}" if c["beat"] else "")
            )
    else:
        print("  (none)")

    print("\n--- Braking Cuts (A >= 20 -> B < 6 %W/s) ---")
    if sm["braking_cuts"]:
        for c in sm["braking_cuts"]:
            print(
                f"  f{c['cut']} ({c['t_s']:.2f}s): {c['A']:.1f}({c['domA']}) -> {c['B']:.1f}({c['domB']}) "
                f"ratio={_fmt_num(c['ratio'], '.2f')} gap={c['gap']}f"
                + (f" device={c['device']}" if c["device"] else "")
                + (f" beat={c['beat']}" if c["beat"] else "")
            )
    else:
        print("  (none)")

    if show_frames:
        print("\n--- Per-Frame Curves ---")
        for r in res["curves"]:
            st = "ok " if r["valid"] else ("hld" if r["held"] else "bad")
            print(
                f"  {r['shot']:<4} f{r['f']:5d} ({r['t_s']:6.2f}s) {st} "
                f"V={_fmt_num(r['V'], '6.2f')} sm={_fmt_num(r['V_smooth_02s'], '6.2f')} "
                f"lk={_fmt_num(r['V_lk'], '6.2f')} vx={_fmt_num(r['vx'], '+6.2f')} "
                f"vy={_fmt_num(r['vy'], '+6.2f')} vz={_fmt_num(r['vz'], '+6.2f')} "
                f"vr={_fmt_num(r['vr'], '+6.2f')} dir={_fmt_num(r['dir_deg'], '+6.1f')}"
                + (f" [{r['bad_reason']}]" if r["bad_reason"] else "")
            )


# ---------------------------------------------------------------------------
# Plotting (pure OpenCV — zero matplotlib dependency)
# ---------------------------------------------------------------------------

def _draw_dashed_line(img, pt1, pt2, color, thickness=1, dash=6, gap=4):
    x1, y1 = pt1
    x2, y2 = pt2
    dist = math.hypot(x2 - x1, y2 - y1)
    if dist < 1:
        return
    dx, dy = (x2 - x1) / dist, (y2 - y1) / dist
    pos = 0.0
    while pos < dist:
        end = min(pos + dash, dist)
        p_a = (int(round(x1 + dx * pos)), int(round(y1 + dy * pos)))
        p_b = (int(round(x1 + dx * end)), int(round(y1 + dy * end)))
        cv2.line(img, p_a, p_b, color, thickness, cv2.LINE_AA)
        pos += dash + gap


def render_plot(res: dict, out_path: str, cols: int = 2) -> str:
    """Render timeline speed curve + cuts + 20 %W/s line + per-shot detail grid to PNG."""
    meta = res["meta"]
    fps = meta["fps"]
    f0, f1 = meta["range"]
    curves = res["curves"]
    cuts = res["cuts"]
    shots = res["shots"]
    cache = res.get("_cache", [])

    # Layout dimensions
    cw, ch = 640, 195
    W = cw * cols
    top_h = 280
    n_shots = len(cache)
    rows_grid = (n_shots + cols - 1) // cols if n_shots > 0 else 0
    H = top_h + rows_grid * ch + 16

    img = np.full((H, W, 3), 255, np.uint8)
    font = cv2.FONT_HERSHEY_SIMPLEX

    # --- Top timeline panel ---
    L, R, T, B = 64, W - 20, 44, top_h - 38
    sm = res["summary"]
    ff_txt = f"F2F {sm['fast_to_fast_count']}/{sm['n_cuts_measurable']}" if sm["n_cuts_measurable"] else "0 cuts"
    title = (
        f"cam_speed ({meta['est'].upper()})  f{f0}-{f1} @ {fps:.3g}fps  |  {ff_txt}  "
        f"S->R {sm['still_to_rush_count']}  Brake {sm['braking_count']}"
    )
    cv2.putText(img, title, (L, 20), font, 0.52, (20, 20, 20), 1, cv2.LINE_AA)
    # Legend
    lx = L
    for lbl, col in (("DIS/Pri", (30, 30, 220)), ("0.2s SG", (15, 15, 130)), ("LK", (210, 100, 20)), ("Bad/Held", (165, 165, 165))):
        cv2.line(img, (lx, 34), (lx + 16, 34), col, 2, cv2.LINE_AA)
        cv2.putText(img, lbl, (lx + 20, 38), font, 0.36, (50, 50, 50), 1, cv2.LINE_AA)
        lx += 95
    for lbl, col in (("Cut F2F/Carry", (40, 150, 50)), ("Cut S->R", (0, 145, 240)), ("Cut Brake", (180, 0, 180)), ("Cut Other", (160, 160, 160))):
        cv2.line(img, (lx, 30), (lx, 39), col, 2, cv2.LINE_AA)
        cv2.putText(img, lbl, (lx + 6, 38), font, 0.36, (50, 50, 50), 1, cv2.LINE_AA)
        lx += 118

    valid_vals = [c["V"] for c in curves if c["valid"] and c["V"] is not None]
    lk_vals = [c["V_lk"] for c in curves if c["valid_lk"] and c["V_lk"] is not None]
    all_v = valid_vals + lk_vals
    vmax = max(25.0, float(np.percentile(all_v, 99)) * 1.15) if all_v else 30.0
    if all_v and max(all_v) <= vmax * 1.4:
        vmax = max(25.0, max(all_v) * 1.08)

    cv2.rectangle(img, (L, T), (R, B), (180, 180, 180), 1)
    span_f = max(1, f1 - f0)

    def _fx(fr: float) -> int:
        return int(round(L + (R - L) * (fr - f0) / span_f))

    def _fy(v: float, ym: float, top_y: int, bot_y: int) -> int:
        return int(round(bot_y - (bot_y - top_y) * min(max(v, 0.0), ym) / max(ym, 1e-6)))

    # Horizontal grid + 20 %W/s and 6 %W/s reference lines
    for frac in (0.25, 0.5, 0.75, 1.0):
        yy = _fy(vmax * frac, vmax, T, B)
        cv2.line(img, (L, yy), (R, yy), (236, 236, 236), 1)
        cv2.putText(img, f"{vmax * frac:5.0f}", (8, yy + 4), font, 0.36, (90, 90, 90), 1, cv2.LINE_AA)
    cv2.putText(img, "%W/s", (8, T - 4), font, 0.36, (80, 80, 80), 1, cv2.LINE_AA)

    for ref_v, ref_col, ref_lbl in ((20.0, (0, 120, 210), "20"), (6.0, (130, 130, 130), "6")):
        if ref_v < vmax:
            yy = _fy(ref_v, vmax, T, B)
            _draw_dashed_line(img, (L, yy), (R, yy), ref_col, 1, dash=7, gap=5)
            cv2.putText(img, ref_lbl, (R - 22, yy - 3), font, 0.35, ref_col, 1, cv2.LINE_AA)

    # Time ticks on x-axis
    dur_s = span_f / fps
    step_s = 1.0 if dur_s <= 15 else (2.0 if dur_s <= 35 else 5.0)
    t_tick = 0.0
    while t_tick <= dur_s + 1e-6:
        xx = _fx(f0 + t_tick * fps)
        cv2.line(img, (xx, B), (xx, B + 4), (60, 60, 60), 1)
        cv2.putText(img, f"{t_tick:.0f}s", (xx - 8, B + 17), font, 0.35, (60, 60, 60), 1, cv2.LINE_AA)
        t_tick += step_s

    # Vertical cut lines
    for c in cuts:
        xx = _fx(c["cut"])
        cls = c.get("cls", "")
        if c.get("measurable") and c["A"] >= 20.0 and c["B"] >= 20.0:
            ccol = (40, 150, 50)
        elif cls == "急刹":
            ccol = (180, 0, 180)
        elif cls == "重音重置(静→冲)":
            ccol = (0, 145, 240)
        elif "带势" in cls:
            ccol = (70, 170, 80)
        else:
            ccol = (170, 170, 170)
        _draw_dashed_line(img, (xx, T), (xx, B), ccol, 1, dash=4, gap=3)
        cv2.putText(img, f"f{c['cut']}", (xx + 2, T + 11), font, 0.31, ccol, 1, cv2.LINE_AA)

    # Plot curves per shot (so lines don't bridge across cuts)
    for row, d_pri, d_lk in cache:
        V_sm = smooth_speed_02s(d_pri["V"], d_pri["valid"], fps)
        # LK thin blue
        pts_lk = []
        for k_i in range(len(d_lk["f"])):
            v = d_lk["V"][k_i]
            if not np.isfinite(v):
                continue
            pt = (_fx(int(d_lk["f"][k_i])), _fy(float(v), vmax, T, B))
            if d_lk["valid"][k_i]:
                pts_lk.append(pt)
            else:
                if len(pts_lk) > 1:
                    cv2.polylines(img, [np.array(pts_lk)], False, (215, 130, 60), 1, cv2.LINE_AA)
                pts_lk = []
        if len(pts_lk) > 1:
            cv2.polylines(img, [np.array(pts_lk)], False, (215, 130, 60), 1, cv2.LINE_AA)

        # Primary raw red + bad gray dots
        pts_pri = []
        pts_sm = []
        for k_i in range(len(d_pri["f"])):
            fr = int(d_pri["f"][k_i])
            v = d_pri["V"][k_i]
            if np.isfinite(v):
                pt = (_fx(fr), _fy(float(v), vmax, T, B))
                if d_pri["valid"][k_i]:
                    pts_pri.append(pt)
                else:
                    cv2.circle(img, pt, 2, (165, 165, 165), -1, cv2.LINE_AA)
                    if len(pts_pri) > 1:
                        cv2.polylines(img, [np.array(pts_pri)], False, (70, 70, 235), 1, cv2.LINE_AA)
                    pts_pri = []
            vs = V_sm[k_i]
            if np.isfinite(vs):
                pts_sm.append((_fx(fr), _fy(float(vs), vmax, T, B)))
            else:
                if len(pts_sm) > 1:
                    cv2.polylines(img, [np.array(pts_sm)], False, (15, 15, 140), 2, cv2.LINE_AA)
                pts_sm = []
        if len(pts_pri) > 1:
            cv2.polylines(img, [np.array(pts_pri)], False, (70, 70, 235), 1, cv2.LINE_AA)
        if len(pts_sm) > 1:
            cv2.polylines(img, [np.array(pts_sm)], False, (15, 15, 140), 2, cv2.LINE_AA)

    # --- Per-shot grid panels ---
    for i, (row, d_pri, d_lk) in enumerate(cache):
        ox = (i % cols) * cw
        oy = top_h + (i // cols) * ch
        sL, sR, sT, sB = ox + 52, ox + cw - 12, oy + 24, oy + ch - 24
        f_a, f_b = row["f0"], row["f1"]
        dur = max((f_b - f_a) / fps, 1e-6)
        vals_s = np.concatenate([
            d_pri["V"][d_pri["valid"] & np.isfinite(d_pri["V"])],
            d_lk["V"][d_lk["valid"] & np.isfinite(d_lk["V"])],
        ])
        s_vmax = float(np.nanmax(vals_s)) * 1.10 if len(vals_s) else 10.0
        s_vmax = max(s_vmax, 5.0)
        cv2.rectangle(img, (sL, sT), (sR, sB), (195, 195, 195), 1)

        if "mean" in row:
            ep_r = row["entry"]["peak_over_rest"] if (row.get("entry") and row["entry"].get("peak_over_rest") is not None) else None
            hdr = (
                f"{row['name']} f{f_a}-{f_b} | m={row['mean']:.1f} pk={row['peak']:.1f} "
                f"J/m={_fmt_num(row['J_over_mean'], '.3f')} pk/r={_fmt_num(ep_r, '.1f')}"
            )
        else:
            hdr = f"{row['name']} f{f_a}-{f_b} | n_val={row['n_valid']}"
        cv2.putText(img, hdr, (sL, oy + 16), font, 0.39, (25, 25, 25), 1, cv2.LINE_AA)

        # Time ticks
        dt_tick = 0.5 if dur <= 3.0 else 1.0
        s_t = 0.0
        while s_t <= dur + 1e-6:
            xx = int(round(sL + (sR - sL) * s_t / dur))
            cv2.line(img, (xx, sB), (xx, sB + 4), (70, 70, 70), 1)
            cv2.putText(img, f"{s_t:.1f}", (xx - 8, sB + 15), font, 0.32, (70, 70, 70), 1, cv2.LINE_AA)
            s_t += dt_tick

        for frac in (0.25, 0.5, 0.75):
            yy = _fy(s_vmax * frac, s_vmax, sT, sB)
            cv2.line(img, (sL, yy), (sR, yy), (238, 238, 238), 1)
            cv2.putText(img, f"{s_vmax * frac:4.0f}", (ox + 6, yy + 4), font, 0.32, (95, 95, 95), 1, cv2.LINE_AA)

        if 20.0 < s_vmax:
            yy20 = _fy(20.0, s_vmax, sT, sB)
            _draw_dashed_line(img, (sL, yy20), (sR, yy20), (0, 120, 210), 1, dash=5, gap=4)

        V_sm = smooth_speed_02s(d_pri["V"], d_pri["valid"], fps)
        for d_cur, col, draw_dots in ((d_lk, (205, 100, 25), False), (d_pri, (30, 30, 220), True)):
            pts = []
            for k_i in range(len(d_cur["f"])):
                v = d_cur["V"][k_i]
                if not np.isfinite(v):
                    continue
                t_rel = (int(d_cur["f"][k_i]) - f_a) / fps
                xx = int(round(sL + (sR - sL) * t_rel / dur))
                yy = _fy(float(v), s_vmax, sT, sB)
                if d_cur["valid"][k_i]:
                    pts.append((xx, yy))
                    if draw_dots:
                        cv2.circle(img, (xx, yy), 2, col, -1, cv2.LINE_AA)
                else:
                    if draw_dots:
                        cv2.circle(img, (xx, yy), 2, (170, 170, 170), -1, cv2.LINE_AA)
                    if len(pts) > 1:
                        cv2.polylines(img, [np.array(pts)], False, col, 1, cv2.LINE_AA)
                    pts = []
            if len(pts) > 1:
                cv2.polylines(img, [np.array(pts)], False, col, 1, cv2.LINE_AA)

        # Smoothed 0.2 s overlay
        pts_sm = []
        for k_i in range(len(d_pri["f"])):
            vs = V_sm[k_i]
            if np.isfinite(vs):
                t_rel = (int(d_pri["f"][k_i]) - f_a) / fps
                xx = int(round(sL + (sR - sL) * t_rel / dur))
                yy = _fy(float(vs), s_vmax, sT, sB)
                pts_sm.append((xx, yy))
            else:
                if len(pts_sm) > 1:
                    cv2.polylines(img, [np.array(pts_sm)], False, (10, 10, 130), 2, cv2.LINE_AA)
                pts_sm = []
        if len(pts_sm) > 1:
            cv2.polylines(img, [np.array(pts_sm)], False, (10, 10, 130), 2, cv2.LINE_AA)

    parent = os.path.dirname(os.path.abspath(out_path))
    if parent:
        os.makedirs(parent, exist_ok=True)
    ok, buf = cv2.imencode(".png", img)
    if not ok:
        raise RuntimeError(f"failed to encode plot PNG: {out_path}")
    with open(out_path, "wb") as fh:
        fh.write(buf.tobytes())
    return out_path


# ---------------------------------------------------------------------------
# Noise-floor benchmark (exact synth_floor.py + floor_report.py) & --self-test
# ---------------------------------------------------------------------------

def _grab_frame_bgr(ff: str, video: str, frame: int) -> np.ndarray:
    sw, sh, _fps, _dur = probe_video_info(ff, video)
    cmd = [
        ff, "-hide_banner", "-loglevel", "error", "-i", video,
        "-vf", f"select=eq(n\\,{frame})", "-frames:v", "1",
        "-f", "rawvideo", "-pix_fmt", "bgr24", "-",
    ]
    raw = subprocess.run(cmd, capture_output=True, check=True).stdout
    if len(raw) < sw * sh * 3:
        raise RuntimeError(f"failed to grab frame {frame} from {video}")
    return np.frombuffer(raw[:sw * sh * 3], np.uint8).reshape(sh, sw, 3).copy()


def _encode_bgr_frames(ff: str, frames: list[np.ndarray], out_mp4: str, fps: float, bitrate: str = "6M") -> None:
    h, w = frames[0].shape[:2]
    cmd = [
        ff, "-hide_banner", "-loglevel", "error", "-y",
        "-f", "rawvideo", "-pix_fmt", "bgr24", "-s", f"{w}x{h}", "-r", str(fps), "-i", "-",
        "-c:v", "libx264", "-preset", "medium", "-b:v", bitrate, "-maxrate", bitrate, "-bufsize", "8M",
        "-pix_fmt", "yuv420p", out_mp4,
    ]
    proc = subprocess.Popen(cmd, stdin=subprocess.PIPE, stderr=subprocess.PIPE)
    assert proc.stdin is not None
    for fr in frames:
        proc.stdin.write(fr.tobytes())
    proc.stdin.close()
    err = proc.stderr.read() if proc.stderr else b""
    rc = proc.wait()
    if rc != 0:
        raise RuntimeError(f"ffmpeg encode failed (rc={rc}): {err.decode('utf-8', 'replace')}")


def _warp_smooth_bell(
    img: np.ndarray,
    n_frames: int = 45,
    peak: dict | None = None,
    init_scale: float = 1.18,
) -> tuple[list[np.ndarray], list[dict]]:
    """Exact synth_floor.py center-pivot sinusoidal-bell warp generator."""
    peak = peak or {"zoom": 0.40, "tx": 0.25, "ty": -0.10, "rot": 0.08}
    h, w = img.shape[:2]
    cx, cy = (w - 1) / 2.0, (h - 1) / 2.0
    S, R, TX, TY = float(init_scale), 0.0, 0.0, 0.0
    truth: list[dict] = []
    frames: list[np.ndarray] = []
    for i in range(n_frames):
        if i > 0:
            k = math.sin(math.pi * i / n_frames)
            dz = peak["zoom"] * k
            dtx = peak["tx"] * k
            dty = peak["ty"] * k
            dr = peak["rot"] * k
            truth.append({"f": i, "zoom": dz, "tx": dtx, "ty": dty, "rot": dr})
            S *= 1.0 + dz / 100.0
            R += dr
            th = math.radians(dr)
            c_v = math.cos(th) * (1.0 + dz / 100.0)
            s_v = math.sin(th) * (1.0 + dz / 100.0)
            TX, TY = (
                c_v * TX - s_v * TY + dtx / 100.0 * w,
                s_v * TX + c_v * TY + dty / 100.0 * w,
            )
        th = math.radians(R)
        A = np.array([[S * math.cos(th), -S * math.sin(th)], [S * math.sin(th), S * math.cos(th)]], dtype=np.float64)
        t = np.array([cx, cy], dtype=np.float64) - A @ np.array([cx, cy], dtype=np.float64) + np.array([TX, TY], dtype=np.float64)
        M = np.hstack([A, t[:, None]])
        frames.append(cv2.warpAffine(img, M, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REFLECT))
    return frames, truth


def evaluate_floor_against_truth(probe: dict, truth: list[dict], fps: float, n_frames: int) -> dict:
    """Exact port of floor_report.py comparing measured DIS & LK against ground truth."""
    T = {int(t["f"]): t for t in truth}
    recs = {int(r["f"]): r for r in probe["records"]}
    tv = []
    for t in truth:
        vx, vy = t["tx"] * fps, t["ty"] * fps
        vz = t["zoom"] * RGRID * fps
        vr = math.radians(t["rot"]) * RGRID * 100.0 * fps
        tv.append(math.sqrt(vx * vx + vy * vy + vz * vz + vr * vr))
    true_mean_V = float(np.mean(tv))

    out = {"fps": fps, "n": n_frames, "true_meanV": true_mean_V}
    for est in ("dis", "lk"):
        d = build_series(probe, 0, n_frames - 1, est=est, recs_map=recs)
        errs = {k: [] for k in ("tx", "ty", "zoom", "rot")}
        for f in d["f"]:
            fi = int(f)
            if fi not in T:
                continue
            r = recs.get(fi, {})
            for k in errs:
                key = ("dis_" + k) if est == "dis" else k
                if key in r and r[key] is not None:
                    errs[k].append(float(r[key]) - T[fi][k])
        rms_err = {k: (float(np.sqrt(np.mean(np.square(v)))) if v else None) for k, v in errs.items()}
        j = compute_jitter(d)
        ok = d["valid"] & np.isfinite(d["V"])
        meas_mean_V = float(np.nanmean(d["V"][ok])) if ok.any() else None
        rel_err = abs(meas_mean_V - true_mean_V) / true_mean_V if (meas_mean_V is not None and true_mean_V > 0) else None
        out[est] = {
            "rms_err_per_frame": rms_err,
            "valid": int(ok.sum()),
            "n": len(d["f"]),
            "jitter": j,
            "J_over_mean": (j["J"] / meas_mean_V) if (j and meas_mean_V and meas_mean_V > 0) else None,
            "meas_meanV": meas_mean_V,
            "meanV_rel_err": rel_err,
        }
    return out


def run_noise_floor(
    video: str,
    frame: int,
    ff: str,
    fps_override: float | None = None,
    bitrate: str = "3.8M",
    n_frames: int = 45,
    crop_y_spec: str | None = None,
    work_w: int = 960,
) -> dict:
    """Measure estimator noise floor on a frame grabbed from a real video."""
    _sw, _sh, src_fps, _dur = probe_video_info(ff, video)
    fps = float(fps_override) if fps_override else src_fps
    img = _grab_frame_bgr(ff, video, frame)
    frames, truth = _warp_smooth_bell(img, n_frames=n_frames)
    with tempfile.TemporaryDirectory(prefix="cam_speed_floor_") as tmp:
        mp4 = os.path.join(tmp, f"synth_{frame}.mp4")
        _encode_bgr_frames(ff, frames, mp4, fps=fps, bitrate=bitrate)
        probe = run_probe(
            mp4, ff, f0=0, f1=n_frames - 1, cuts=[], auto_cuts=False,
            crop_y_spec=crop_y_spec, fps_override=fps, work_w=work_w,
            no_automask=True, quiet=True,
        )
    rep = evaluate_floor_against_truth(probe, truth, fps, n_frames)
    rep["source_video"] = video
    rep["source_frame"] = frame
    rep["bitrate"] = bitrate
    return rep


def _make_textured_canvas(w: int, h: int, seed: int, palette: tuple[int, int, int]) -> np.ndarray:
    """Generate a richly textured, non-aliasing procedural BGR canvas for synthetic tests."""
    rng = np.random.default_rng(seed)
    yy, xx = np.mgrid[0:h, 0:w].astype(np.float32)
    base = np.zeros((h, w, 3), dtype=np.float32)
    # Multi-scale smooth wave background
    for ch in range(3):
        b0 = float(palette[ch])
        w1 = 22.0 * np.sin(xx * (2.0 * math.pi / (170 + 30 * ch)) + rng.uniform(0, 6.28))
        w2 = 18.0 * np.cos(yy * (2.0 * math.pi / (130 + 25 * ch)) + rng.uniform(0, 6.28))
        w3 = 14.0 * np.sin((xx * 0.7 + yy * 0.6) * (2.0 * math.pi / 95.0) + rng.uniform(0, 6.28))
        base[:, :, ch] = np.clip(b0 + w1 + w2 + w3, 18, 238)
    img = base.astype(np.uint8)
    # Rich geometric shapes (strong corners + edges across the whole canvas)
    for _ in range(180):
        col = tuple(int(np.clip(palette[c] + rng.integers(-85, 85), 10, 245)) for c in range(3))
        x0 = int(rng.integers(0, w))
        y0 = int(rng.integers(0, h))
        rad = int(rng.integers(14, 72))
        kind = int(rng.integers(0, 3))
        if kind == 0:
            cv2.circle(img, (x0, y0), rad, col, -1, cv2.LINE_AA)
            cv2.circle(img, (x0, y0), rad, (240 - col[0], 240 - col[1], 240 - col[2]), 2, cv2.LINE_AA)
        elif kind == 1:
            x1 = min(w - 1, x0 + int(rng.integers(24, 120)))
            y1 = min(h - 1, y0 + int(rng.integers(24, 120)))
            cv2.rectangle(img, (x0, y0), (x1, y1), col, -1)
            cv2.rectangle(img, (x0, y0), (x1, y1), (255 - col[0], 255 - col[1], 255 - col[2]), 2)
        else:
            ang = float(rng.uniform(0, 2 * math.pi))
            pts = np.array([
                [x0 + int(rad * math.cos(ang + a)), y0 + int(rad * math.sin(ang + a))]
                for a in (0.0, 2.1, 4.2)
            ], dtype=np.int32)
            cv2.fillConvexPoly(img, pts, col, cv2.LINE_AA)
    # Add slightly blurred fine grain so dense optical flow has clean gradients everywhere
    noise = rng.normal(0.0, 14.0, (h, w, 3)).astype(np.float32)
    noise = cv2.GaussianBlur(noise, (5, 5), 1.0)
    img = np.clip(img.astype(np.float32) + noise, 0, 255).astype(np.uint8)
    return img


def _render_pan_shot_from_canvas(
    canvas: np.ndarray,
    out_w: int,
    out_h: int,
    dx_list_pctW: list[float],
    dy_list_pctW: list[float],
) -> list[np.ndarray]:
    """Render frames of size (out_w, out_h) by shifting the viewport inside a larger canvas.

    Positive dx_pctW = content moves right by dx_pctW % of out_w (so viewport shifts left).
    """
    ch, cw = canvas.shape[:2]
    x_pos = (cw - out_w) / 2.0
    y_pos = (ch - out_h) / 2.0
    frames = []
    # Frame 0
    M0 = np.array([[1.0, 0.0, -x_pos], [0.0, 1.0, -y_pos]], dtype=np.float64)
    frames.append(cv2.warpAffine(canvas, M0, (out_w, out_h), flags=cv2.INTER_CUBIC))
    for dx_pct, dy_pct in zip(dx_list_pctW, dy_list_pctW):
        x_pos -= (dx_pct / 100.0) * out_w
        y_pos -= (dy_pct / 100.0) * out_w
        M = np.array([[1.0, 0.0, -x_pos], [0.0, 1.0, -y_pos]], dtype=np.float64)
        frames.append(cv2.warpAffine(canvas, M, (out_w, out_h), flags=cv2.INTER_CUBIC))
    return frames


def run_self_test(ff: str) -> dict:
    """Self-contained synthetic test covering noise floor, static clip, and multi-cut pipeline."""
    with tempfile.TemporaryDirectory(prefix="cam_speed_selftest_") as tmp:
        # 1. Smooth known-motion bell clip (exact synth_floor.py profile)
        fps1 = 30.0
        n1 = 45
        base_img = _make_textured_canvas(960, 540, seed=101, palette=(120, 130, 145))
        frames1, truth1 = _warp_smooth_bell(base_img, n_frames=n1)
        mp4_bell = os.path.join(tmp, "bell.mp4")
        _encode_bgr_frames(ff, frames1, mp4_bell, fps=fps1, bitrate="6M")
        probe1 = run_probe(
            mp4_bell, ff, f0=0, f1=n1 - 1, cuts=[], auto_cuts=False,
            fps_override=fps1, work_w=960, no_automask=True, quiet=True,
        )
        floor1 = evaluate_floor_against_truth(probe1, truth1, fps1, n1)

        # Assertions on Test 1 (smooth known motion & noise floor)
        for est in ("dis", "lk"):
            er = floor1[est]
            assert er["valid"] >= n1 - 4, f"bell {est} valid frames too low: {er['valid']}"
            assert er["meanV_rel_err"] is not None and er["meanV_rel_err"] < 0.03, (
                f"bell {est} meanV rel err too high: {er['meanV_rel_err']}"
            )
            assert er["J_over_mean"] is not None and er["J_over_mean"] < 0.025, (
                f"bell {est} noise floor J/mean too high: {er['J_over_mean']}"
            )
            for comp_k in ("tx", "ty", "zoom", "rot"):
                c_err = er["rms_err_per_frame"][comp_k]
                assert c_err is not None and c_err < 0.05, f"bell {est} {comp_k} rms err too high: {c_err}"

        # 2. Static (zero-speed) clip noise floor
        fps2 = 30.0
        n2 = 30
        mp4_static = os.path.join(tmp, "static.mp4")
        _encode_bgr_frames(ff, [base_img] * n2, mp4_static, fps=fps2, bitrate="6M")
        probe2 = run_probe(
            mp4_static, ff, f0=0, f1=n2 - 1, cuts=[], auto_cuts=False,
            fps_override=fps2, work_w=960, no_automask=True, quiet=True,
        )
        held_frac = float(np.mean([r["held"] for r in probe2["records"]]))
        raw_dis_V = [
            _pair_speed(r, "dis_", fps2) for r in probe2["records"]
            if r.get("dis_tx") is not None
        ]
        static_max_V = float(max(raw_dis_V)) if raw_dis_V else 0.0
        assert held_frac >= 0.95, f"static clip held_frac too low: {held_frac}"
        assert static_max_V < 0.25, f"static clip raw DIS speed too high: {static_max_V}"

        # 3. Multi-shot synthetic clip with known cuts, entry decay, and all cut classes
        fps3 = 24.0
        ow, oh = 960, 540
        cw, ch = 2600, 1600
        # Distinct dark/bright palettes so hard cuts are unmistakable in grayscale (MAD >> 24)
        c0 = _make_textured_canvas(cw, ch, seed=201, palette=(45, 50, 140))
        c1 = _make_textured_canvas(cw, ch, seed=202, palette=(215, 200, 165))
        c2 = _make_textured_canvas(cw, ch, seed=203, palette=(50, 75, 45))
        c3 = _make_textured_canvas(cw, ch, seed=204, palette=(200, 175, 225))

        # Shot 0 (f0..29, 29 pairs): slow start -> rush to ~30 %W/s rightward before cut f30
        v0 = [3.0] * 20 + [3.0 * (10.0 ** ((i + 1) / 9.0)) for i in range(9)]
        sh0 = _render_pan_shot_from_canvas(c0, ow, oh, [v / fps3 for v in v0], [0.0] * 29)

        # Shot 1 (f30..59, 29 pairs): enters at ~34 %W/s rightward (fast-to-fast same-dir with S0),
        # exponentially decays to ~1.5 %W/s rest speed (entry peak / rest >= 15!) -> still before cut f60
        v1 = [1.5 + 34.0 * math.exp(-i / 2.8) for i in range(29)]
        sh1 = _render_pan_shot_from_canvas(c1, ow, oh, [v / fps3 for v in v1], [0.0] * 29)

        # Shot 2 (f60..89, 29 pairs): still-to-rush entry at ~36 %W/s (diag), decays to ~3 %W/s,
        # then accelerates to ~30 %W/s before cut f90
        v2 = [3.0 + 35.0 * math.exp(-i / 3.0) for i in range(20)] + [
            3.0 * (10.0 ** ((i + 1) / 9.0)) for i in range(9)
        ]
        sh2 = _render_pan_shot_from_canvas(
            c2, ow, oh,
            [(v * 0.8) / fps3 for v in v2],
            [(v * 0.6) / fps3 for v in v2],
        )

        # Shot 3 (f90..119, 29 pairs): braking cut into ~2.5 %W/s steady drift
        v3 = [2.5] * 29
        sh3 = _render_pan_shot_from_canvas(c3, ow, oh, [v / fps3 for v in v3], [0.0] * 29)

        all_frames3 = sh0 + sh1 + sh2 + sh3
        mp4_multi = os.path.join(tmp, "multi.mp4")
        _encode_bgr_frames(ff, all_frames3, mp4_multi, fps=fps3, bitrate="8M")

        # Run full pipeline with AUTO cut detection
        probe3 = run_probe(
            mp4_multi, ff, f0=0, f1=len(all_frames3) - 1, cuts=None, auto_cuts=True,
            fps_override=fps3, work_w=960, no_automask=True, quiet=True,
        )
        assert probe3["cuts"] == [30, 60, 90], f"auto-detected cuts mismatch: {probe3['cuts']} != [30, 60, 90]"

        flagged3, autobad3 = apply_autoflag(probe3, edge_check=True, enabled=True)
        res3 = analyze_probe(flagged3, est="dis", autobad=autobad3, k_edge=3)
        sm3 = res3["summary"]

        # Verify cut metrics
        assert sm3["n_cuts_measurable"] == 3, f"expected 3 measurable cuts, got {sm3['n_cuts_measurable']}"
        assert sm3["fast_to_fast_count"] == 1, f"expected 1 fast-to-fast cut, got {sm3['fast_to_fast_count']}"
        assert abs(sm3["fast_to_fast_pct"] - (100.0 / 3.0)) < 0.1
        c_f30, c_f60, c_f90 = res3["cuts"]
        assert c_f30["cls"] == "带势(同向)", f"cut f30 expected 带势(同向), got {c_f30['cls']}"
        assert c_f30["ang"] is not None and c_f30["ang"] < 10.0, f"cut f30 angle too high: {c_f30['ang']}"
        assert 0.5 <= c_f30["ratio"] <= 1.8, f"cut f30 ratio out of range: {c_f30['ratio']}"
        assert [c["cut"] for c in sm3["still_to_rush_cuts"]] == [60], f"still-to-rush mismatch: {sm3['still_to_rush_cuts']}"
        assert [c["cut"] for c in sm3["braking_cuts"]] == [90], f"braking mismatch: {sm3['braking_cuts']}"

        # Verify entry peak / rest on Shot 1
        s1_entry = res3["shots"][1]["entry"]
        assert s1_entry is not None and s1_entry["peak_over_rest"] >= 10.0, (
            f"shot 1 entry peak/rest expected >= 10, got {s1_entry}"
        )

        # Verify --json, --plot, and --from-probe round-trip
        probe_path = os.path.join(tmp, "probe3.json")
        json_path = os.path.join(tmp, "report3.json")
        plot_path = os.path.join(tmp, "plot3.png")
        with open(probe_path, "w", encoding="utf-8") as fh:
            json.dump(_sanitize_json(probe3), fh, ensure_ascii=False)
        out_json = {k: v for k, v in res3.items() if k != "_cache"}
        with open(json_path, "w", encoding="utf-8") as fh:
            json.dump(_sanitize_json(out_json), fh, ensure_ascii=False)
        render_plot(res3, plot_path)
        assert os.path.getsize(plot_path) > 5000, "plot PNG unexpectedly small"

        # Reload probe JSON and verify identical summary numbers
        reloaded = json.load(open(probe_path, encoding="utf-8"))
        flagged_r, autobad_r = apply_autoflag(reloaded, edge_check=True, enabled=True)
        res_r = analyze_probe(flagged_r, est="dis", autobad=autobad_r, k_edge=3)
        assert res_r["summary"]["fast_to_fast_count"] == sm3["fast_to_fast_count"]
        assert abs(res_r["shots"][1]["mean"] - res3["shots"][1]["mean"]) < 1e-9

        return {
            "passed": True,
            "bell_floor": floor1,
            "static_floor": {"held_frac": held_frac, "max_raw_dis_V": static_max_V},
            "multi_cut": {
                "detected_cuts": probe3["cuts"],
                "fast_to_fast_count": sm3["fast_to_fast_count"],
                "fast_to_fast_pct": round(sm3["fast_to_fast_pct"], 2),
                "cut_f30_ratio": round(c_f30["ratio"], 3),
                "cut_f30_ang_deg": round(c_f30["ang"], 2),
                "cut_f30_cls": c_f30["cls"],
                "still_to_rush_cuts": [c["cut"] for c in sm3["still_to_rush_cuts"]],
                "braking_cuts": [c["cut"] for c in sm3["braking_cuts"]],
                "shot1_entry_peak_over_rest": round(s1_entry["peak_over_rest"], 2),
                "shot3_J_over_mean": _clean_float(res3["shots"][3]["J_over_mean"]),
                "plot_bytes": os.path.getsize(plot_path),
            },
        }


# ---------------------------------------------------------------------------
# Probe loader (--from-probe supporting both motion_probe.py and cam_speed.py JSON)
# ---------------------------------------------------------------------------

def load_probe_json(path: str) -> dict:
    with open(path, encoding="utf-8") as fh:
        data = json.load(fh)
    if "records" in data and "fps" in data:
        # Standard motion_probe.py / cam_speed.py --save-probe schema
        if "range" not in data and data["records"]:
            fs = [int(r["f"]) for r in data["records"]]
            data["range"] = [min(fs) - 1, max(fs)]
        if "shots" not in data or not data["shots"]:
            f0, f1 = int(data["range"][0]), int(data["range"][1])
            cuts = sorted(c for c in data.get("cuts", []) if f0 < c <= f1)
            bounds = [f0] + cuts + [f1 + 1]
            data["shots"] = [{"start": bounds[i], "end": bounds[i + 1] - 1} for i in range(len(bounds) - 1)]
        return data
    if "probe" in data and isinstance(data["probe"], dict) and "records" in data["probe"]:
        return load_probe_json_dict(data["probe"])
    raise ValueError(f"unrecognized probe JSON format (missing 'records'/'fps'): {path}")


def load_probe_json_dict(data: dict) -> dict:
    if "range" not in data and data.get("records"):
        fs = [int(r["f"]) for r in data["records"]]
        data["range"] = [min(fs) - 1, max(fs)]
    if ("shots" not in data or not data["shots"]) and data.get("range"):
        f0, f1 = int(data["range"][0]), int(data["range"][1])
        cuts = sorted(c for c in data.get("cuts", []) if f0 < c <= f1)
        bounds = [f0] + cuts + [f1 + 1]
        data["shots"] = [{"start": bounds[i], "end": bounds[i + 1] - 1} for i in range(len(bounds) - 1)]
    return data


# ---------------------------------------------------------------------------
# CLI entry point
# ---------------------------------------------------------------------------

def build_arg_parser() -> argparse.ArgumentParser:
    ap = argparse.ArgumentParser(
        description="Camera speed curve, jitter, entry-impulse, and cut-momentum analyzer (style-grammar §6b)."
    )
    ap.add_argument("video", nargs="?", help="Input video file (omit with --from-probe, --self-test, or --noise-floor)")
    ap.add_argument("--from-probe", metavar="PROBE.json", help="Re-analyze a saved probe JSON without recomputing flow")
    ap.add_argument("--self-test", action="store_true", help="Run synthetic noise-floor and multi-cut verification suite")
    ap.add_argument("--noise-floor", nargs=2, metavar=("VIDEO", "FRAME"), help="Measure noise floor on VIDEO at FRAME")
    ap.add_argument("--bitrate", default="3.8M", help="Target bitrate for --noise-floor re-encoding (default 3.8M)")
    ap.add_argument("--n", type=int, default=45, help="Frame count for --noise-floor synthetic clip (default 45)")

    # Range selection
    ap.add_argument("--from", dest="from_f", type=int, default=None, help="Start frame (0-based inclusive)")
    ap.add_argument("--to", dest="to_f", type=int, default=None, help="End frame (0-based inclusive)")
    ap.add_argument("--from-s", type=float, default=None, help="Start time in seconds")
    ap.add_argument("--to-s", type=float, default=None, help="End time in seconds")
    ap.add_argument("--range", nargs=2, type=int, metavar=("F0", "F1"), help="Alias for --from F0 --to F1")

    # Cuts & probe parameters
    ap.add_argument("--cuts", default=None, help="Cut frames CSV, file path (cuts.txt/JSON/TSV), or 'none' (default: auto-detect)")
    ap.add_argument("--cut-thresh", type=float, default=24.0, help="Auto-cut MAD threshold (default 24.0)")
    ap.add_argument("--cut-min-gap", type=int, default=6, help="Min frames between auto-detected cuts (default 6)")
    ap.add_argument("--crop-y", default=None, help="Vertical active crop y0,y1 (pixels or 0..1)")
    ap.add_argument("--mask-box", action="append", default=[], help="Static mask box x0,y0,x1,y1 (pixels or 0..1, repeatable)")
    ap.add_argument("--no-automask", action="store_true", help="Disable per-shot static overlay auto-mask")
    ap.add_argument("--fps", type=float, default=None, help="Override video FPS")
    ap.add_argument("--work-w", type=int, default=960, help="Optical-flow working width (default 960)")

    # Analysis & bad-frame flagging parameters
    ap.add_argument("--est", choices=("dis", "lk"), default="dis", help="Primary estimator (default dis)")
    ap.add_argument("--bad", action="append", default=[], help="Manual bad frame ranges a-b,c (repeatable)")
    ap.add_argument("--blurk", type=float, default=0.40, help="Blur bad-frame Laplacian ratio threshold (default 0.40)")
    ap.add_argument("--flash", type=float, default=22.0, help="Flash bad-frame |delta luma| threshold (default 22.0)")
    ap.add_argument("--no-edge-check", action="store_true", help="Disable DIS/LK agreement check at shot start/end (DIS upper-bound mode)")
    ap.add_argument("--no-autoflag", action="store_true", help="Disable all automatic blur/flash/edge bad-frame flagging")
    ap.add_argument("--k", type=int, default=3, help="Edge valid frame-pair count for cut momentum (default 3)")
    ap.add_argument("--grid", default=None, help="Optional beat grid 'halfbeat_s,anchor_s'")
    ap.add_argument("--bar", type=int, default=8, help="Half-beats per bar for --grid (default 8)")
    ap.add_argument("--dev", default=None, help="Optional TSV file mapping 'cut_frame<TAB>transition_device'")
    ap.add_argument("--shots", nargs="+", default=None, help="Optional custom shot sub-ranges 'Name:f0-f1' ...")

    # Outputs
    ap.add_argument("--save-probe", metavar="PROBE.json", help="Write raw optical-flow probe JSON (reusable with --from-probe)")
    ap.add_argument("--json", dest="json_out", metavar="OUT.json", help="Write full JSON report (curves, shots, cuts, summary)")
    ap.add_argument("--plot", metavar="OUT.png", help="Write speed-curve chart PNG (timeline + per-shot panels)")
    ap.add_argument("--cols", type=int, default=2, help="Per-shot panel columns in --plot (default 2)")
    ap.add_argument("--frames", action="store_true", help="Print per-frame curve rows to stdout")
    ap.add_argument("--quiet", action="store_true", help="Suppress probe progress messages on stderr")
    return ap


def main(argv: list[str] | None = None) -> int:
    _configure_stdio()
    ap = build_arg_parser()
    a = ap.parse_args(argv)

    # Mode 1: --self-test
    if a.self_test:
        ff = find_ffmpeg()
        res = run_self_test(ff)
        bf = res["bell_floor"]
        sf = res["static_floor"]
        mc = res["multi_cut"]
        print("=== cam_speed.py --self-test PASS ===")
        print(
            f"  [1] Known smooth bell ({bf['n']}f @ {bf['fps']:.0f}fps, true meanV={bf['true_meanV']:.3f} %W/s):"
        )
        for est in ("dis", "lk"):
            er = bf[est]
            rm = er["rms_err_per_frame"]
            print(
                f"      {est.upper()}: meas meanV={er['meas_meanV']:.3f} (err {100.0 * er['meanV_rel_err']:.3f}%) | "
                f"noise J={er['jitter']['J']:.4f} %W/s (J/mean={er['J_over_mean']:.4f}) | "
                f"rms/f tx={rm['tx']:.4f} ty={rm['ty']:.4f} zoom={rm['zoom']:.4f} rot={rm['rot']:.4f}"
            )
        print(f"  [2] Static clip: held={100.0 * sf['held_frac']:.1f}%, max raw DIS V={sf['max_raw_dis_V']:.4f} %W/s")
        print(
            f"  [3] Multi-cut clip: auto cuts={mc['detected_cuts']} | F2F={mc['fast_to_fast_count']}/3 ({mc['fast_to_fast_pct']:.1f}%) | "
            f"f30 ratio={mc['cut_f30_ratio']} ang={mc['cut_f30_ang_deg']}deg ({mc['cut_f30_cls']}) | "
            f"S->R={mc['still_to_rush_cuts']} | Brake={mc['braking_cuts']} | "
            f"S1 entry pk/rest={mc['shot1_entry_peak_over_rest']} | S3 J/m={_fmt_num(mc['shot3_J_over_mean'], '.4f')} | "
            f"plot={mc['plot_bytes']} B"
        )
        if a.json_out:
            os.makedirs(os.path.dirname(os.path.abspath(a.json_out)), exist_ok=True)
            with open(a.json_out, "w", encoding="utf-8") as fh:
                json.dump(_sanitize_json(res), fh, ensure_ascii=False, indent=2)
        return 0

    # Mode 2: --noise-floor VIDEO FRAME
    if a.noise_floor:
        ff = find_ffmpeg()
        vid_nf, fr_nf = a.noise_floor[0], int(a.noise_floor[1])
        rep = run_noise_floor(
            vid_nf, fr_nf, ff, fps_override=a.fps, bitrate=a.bitrate,
            n_frames=a.n, crop_y_spec=a.crop_y, work_w=a.work_w,
        )
        print(f"=== cam_speed.py --noise-floor | {vid_nf} f{fr_nf} ({rep['bitrate']}, {rep['n']}f @ {rep['fps']:.3g}fps) ===")
        print(f"  true meanV = {rep['true_meanV']:.3f} %W/s")
        for est in ("dis", "lk"):
            er = rep[est]
            rm = er["rms_err_per_frame"]
            jv = er["jitter"]["J"] if er["jitter"] else None
            print(
                f"  {est.upper()}: meas meanV={_fmt_num(er['meas_meanV'], '.3f')} "
                f"(err {_fmt_num(100.0 * er['meanV_rel_err'] if er['meanV_rel_err'] is not None else None, '.3f')}%) | "
                f"J={_fmt_num(jv, '.4f')} %W/s (J/mean={_fmt_num(er['J_over_mean'], '.4f')}) | "
                f"rms/f tx={_fmt_num(rm['tx'], '.4f')} ty={_fmt_num(rm['ty'], '.4f')} "
                f"zoom={_fmt_num(rm['zoom'], '.4f')} rot={_fmt_num(rm['rot'], '.4f')}"
            )
        if a.json_out:
            os.makedirs(os.path.dirname(os.path.abspath(a.json_out)), exist_ok=True)
            with open(a.json_out, "w", encoding="utf-8") as fh:
                json.dump(_sanitize_json(rep), fh, ensure_ascii=False, indent=2)
        return 0

    # Mode 3 & 4: --from-probe OR video input
    cuts_parsed, cuts_explicit = parse_cuts_arg(a.cuts)
    manual_bad = parse_frame_ranges(a.bad)

    if a.from_probe:
        probe = load_probe_json(a.from_probe)
        if a.fps:
            probe["fps"] = float(a.fps)
        # Allow slicing a probe with --from/--to/--range if specified
        f0_slice = a.range[0] if a.range else a.from_f
        f1_slice = a.range[1] if a.range else a.to_f
        if a.from_s is not None and f0_slice is None:
            f0_slice = int(round(a.from_s * probe["fps"]))
        if a.to_s is not None and f1_slice is None:
            f1_slice = int(round(a.to_s * probe["fps"]))
        if f0_slice is not None or f1_slice is not None:
            p0, p1 = int(probe["range"][0]), int(probe["range"][1])
            nf0 = max(p0, f0_slice) if f0_slice is not None else p0
            nf1 = min(p1, f1_slice) if f1_slice is not None else p1
            probe["range"] = [nf0, nf1]
            probe["cuts"] = [c for c in probe.get("cuts", []) if nf0 < c <= nf1]
            bounds = [nf0] + probe["cuts"] + [nf1 + 1]
            probe["shots"] = [{"start": bounds[i], "end": bounds[i + 1] - 1} for i in range(len(bounds) - 1)]
        if cuts_explicit:
            nf0, nf1 = int(probe["range"][0]), int(probe["range"][1])
            probe["cuts"] = [c for c in (cuts_parsed or []) if nf0 < c <= nf1]
            probe["cut_source"] = "explicit"
            bounds = [nf0] + probe["cuts"] + [nf1 + 1]
            probe["shots"] = [{"start": bounds[i], "end": bounds[i + 1] - 1} for i in range(len(bounds) - 1)]
    else:
        if not a.video:
            ap.error("provide VIDEO, --from-probe PROBE.json, --noise-floor VIDEO FRAME, or --self-test")
        if not os.path.exists(a.video):
            raise FileNotFoundError(f"video not found: {a.video}")
        ff = find_ffmpeg()
        _sw, _sh, src_fps, _dur_s = probe_video_info(ff, a.video)
        eff_fps = float(a.fps) if a.fps else src_fps

        f0 = a.range[0] if a.range else a.from_f
        f1 = a.range[1] if a.range else a.to_f
        if a.from_s is not None and f0 is None:
            f0 = int(round(a.from_s * eff_fps))
        if a.to_s is not None and f1 is None:
            f1 = int(round(a.to_s * eff_fps))
        if f0 is None:
            f0 = 0

        probe = run_probe(
            video=a.video,
            ff=ff,
            f0=f0,
            f1=f1,
            cuts=cuts_parsed if cuts_explicit else None,
            auto_cuts=not cuts_explicit,
            cut_thresh=a.cut_thresh,
            cut_min_gap=a.cut_min_gap,
            crop_y_spec=a.crop_y,
            fps_override=a.fps,
            work_w=a.work_w,
            mask_boxes=a.mask_box,
            bad_frames=manual_bad,
            no_automask=a.no_automask,
            quiet=a.quiet,
        )

    if a.save_probe:
        parent = os.path.dirname(os.path.abspath(a.save_probe))
        if parent:
            os.makedirs(parent, exist_ok=True)
        with open(a.save_probe, "w", encoding="utf-8") as fh:
            json.dump(_sanitize_json(probe), fh, ensure_ascii=False)
        if not a.quiet:
            print(f"[probe] saved raw probe -> {a.save_probe}", file=sys.stderr)

    # Apply shotan.py auto-flagging (unless --no-autoflag)
    flagged_probe, autobad = apply_autoflag(
        probe,
        blurk=a.blurk,
        flash=a.flash,
        extra_bad=manual_bad,
        edge_check=not a.no_edge_check,
        enabled=not a.no_autoflag,
    )

    grid = None
    if a.grid:
        hb_s, anc_s = [float(v.strip()) for v in a.grid.split(",")]
        grid = (hb_s, anc_s)

    devices: dict[int, str] = {}
    if a.dev:
        with open(a.dev, encoding="utf-8", errors="replace") as fh:
            for line in fh:
                if line.strip() and not line.startswith("#"):
                    parts = line.rstrip("\n").split("\t", 1)
                    if len(parts) == 2 and parts[0].strip().isdigit():
                        devices[int(parts[0].strip())] = parts[1].strip()

    shot_specs = None
    if a.shots:
        shot_specs = []
        for spec in a.shots:
            nm, rng = spec.split(":", 1)
            sa, sb = [int(v) for v in rng.split("-", 1)]
            shot_specs.append((nm, sa, sb))

    res = analyze_probe(
        flagged_probe,
        est=a.est,
        cuts_override=cuts_parsed if cuts_explicit else None,
        shot_specs=shot_specs,
        autobad=autobad,
        k_edge=a.k,
        grid=grid,
        bar=a.bar,
        devices=devices,
    )

    print_report(res, show_frames=a.frames)

    if a.json_out:
        parent = os.path.dirname(os.path.abspath(a.json_out))
        if parent:
            os.makedirs(parent, exist_ok=True)
        export = {k: v for k, v in res.items() if k != "_cache"}
        with open(a.json_out, "w", encoding="utf-8") as fh:
            json.dump(_sanitize_json(export), fh, ensure_ascii=False, indent=2)
        if not a.quiet:
            print(f"[out] json -> {a.json_out}", file=sys.stderr)

    if a.plot:
        render_plot(res, a.plot, cols=a.cols)
        if not a.quiet:
            print(f"[out] plot -> {a.plot}", file=sys.stderr)

    return 0


if __name__ == "__main__":
    raise SystemExit(main())
