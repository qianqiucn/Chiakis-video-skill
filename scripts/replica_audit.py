"""replica_audit.py — per-frame audit, contact sheets, and final quantification for side-by-side compare videos.

Run with python -X utf8 (or python -I -X utf8); needs numpy, cv2.

Usage:
  replica_audit.py audit  <compare.mp4> [--shots shots.json] [--crop-top 0.07] [--mask-cells ""] [--out audit.json]
  replica_audit.py sheets <compare.mp4> [--from 0] [--to END] [--step 3] --out DIR
  replica_audit.py score  <compare.mp4> [--shots shots.json] [--to F] [--crop-top 0.07] [--mask-cells ""] [--out score.json]
  replica_audit.py --self-test

Input is a side-by-side compare video (left = source, right = replica, frame-locked, e.g. 2560x720).
Every subcommand decodes sequentially in a single stream (never frame-by-frame seeking).

Subcommands:
  audit   Per-frame 32x18 layout Pearson correlation (with optional boolean-filtered --mask-cells),
          18x8 HSV HS histogram correlation (L2-normalised, HISTCMP_CORREL), per-side luma, and
          adjacent-frame 192x108 greyscale MAD activity. Prints per-shot medians and anomaly flags,
          and writes per-frame + per-shot JSON.
  sheets  Exports 3-column x 6-row contact sheets (640x180 tiles, top-left fN label, JPEG q=85).
  score   Computes overall (f0..--to) and per-shot SSIM (192x108, Gaussian 7x7 sigma=1.5),
          layout correlation, HS colour correlation, mean luma error, per-shot motion ratio and
          motion-curve correlation, plus 4 full-resolution (post --crop-top) look stats per side:
          black_pct (< 20), highlight_pct (> 220), CIE Lab chroma mean, and Canny(60,160) edge_pct.
"""
from __future__ import annotations

import argparse
import json
import os
import re
import shutil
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


def parse_mask_cells(spec: str | None) -> np.ndarray:
    """Parse --mask-cells spec like '0:28-30,17:0-2' into an (18, 32) boolean keep-mask."""
    keep = np.ones((18, 32), dtype=bool)
    if not spec or not spec.strip():
        return keep
    for part in spec.split(","):
        token = part.strip()
        if not token:
            continue
        m = re.fullmatch(r"(\d+)\s*:\s*(\d+)(?:\s*-\s*(\d+))?", token)
        if not m:
            raise argparse.ArgumentTypeError(
                f"invalid --mask-cells item {token!r}; expected 'row:c0-c1' or 'row:c' (e.g. '0:28-30')"
            )
        row = int(m.group(1))
        c0 = int(m.group(2))
        c1 = int(m.group(3)) if m.group(3) is not None else c0
        if not (0 <= row < 18 and 0 <= c0 <= c1 < 32):
            raise argparse.ArgumentTypeError(
                f"--mask-cells item {token!r} out of 32x18 bounds (row 0..17, col 0..31)"
            )
        keep[row, c0:c1 + 1] = False
    if int(keep.sum()) < 2:
        raise argparse.ArgumentTypeError("--mask-cells masked out almost the entire 32x18 grid")
    return keep


def load_shots(path: str | None) -> list[dict]:
    if not path:
        return []
    with open(path, "r", encoding="utf-8") as fh:
        raw = json.load(fh)
    if not isinstance(raw, list):
        raise ValueError(f"--shots JSON must be a list of {{name, f0, f1}}: {path}")
    shots: list[dict] = []
    for idx, item in enumerate(raw):
        if not isinstance(item, dict) or not all(k in item for k in ("name", "f0", "f1")):
            raise ValueError(f"--shots entry #{idx} missing name/f0/f1: {item!r}")
        name = str(item["name"])
        f0 = int(item["f0"])
        f1 = int(item["f1"])
        if f0 > f1:
            raise ValueError(f"--shots entry {name!r} has f0 ({f0}) > f1 ({f1})")
        shots.append({"name": name, "f0": f0, "f1": f1})
    return shots


def _split_halves(frame: np.ndarray, crop_top: float) -> tuple[np.ndarray, np.ndarray]:
    h, w = frame.shape[:2]
    h2 = w // 2
    top = int(h * crop_top)
    if top >= h - 1 or h2 < 2:
        raise ValueError(f"invalid frame dimensions {w}x{h} for --crop-top {crop_top}")
    return frame[top:, :h2], frame[top:, h2:2 * h2]


def _hs_hist(bgr: np.ndarray) -> np.ndarray:
    h = cv2.calcHist([cv2.cvtColor(bgr, cv2.COLOR_BGR2HSV)], [0, 1], None, [18, 8], [0, 180, 0, 256])
    return cv2.normalize(h, h).flatten()


def _layout_corr(gl: np.ndarray, gr: np.ndarray, keep_mask: np.ndarray) -> float:
    tl = cv2.resize(gl, (32, 18)).astype(np.float32)[keep_mask]
    tr = cv2.resize(gr, (32, 18)).astype(np.float32)[keep_mask]
    if tl.std() > 1.0 and tr.std() > 1.0:
        val = float(np.corrcoef(tl, tr)[0, 1])
        return val if np.isfinite(val) else 0.0
    return 0.0


def _ssim(a: np.ndarray, b: np.ndarray) -> float:
    af = a.astype(np.float32)
    bf = b.astype(np.float32)
    c1, c2 = 6.5025, 58.5225
    ma = cv2.GaussianBlur(af, (7, 7), 1.5)
    mb = cv2.GaussianBlur(bf, (7, 7), 1.5)
    sa = cv2.GaussianBlur(af * af, (7, 7), 1.5) - ma ** 2
    sb = cv2.GaussianBlur(bf * bf, (7, 7), 1.5) - mb ** 2
    sab = cv2.GaussianBlur(af * bf, (7, 7), 1.5) - ma * mb
    return float((((2.0 * ma * mb + c1) * (2.0 * sab + c2)) / ((ma ** 2 + mb ** 2 + c1) * (sa + sb + c2))).mean())


def _look_stats(bgr: np.ndarray) -> dict[str, float]:
    gray = cv2.cvtColor(bgr, cv2.COLOR_BGR2GRAY)
    black_pct = float((gray < 20).mean() * 100.0)
    highlight_pct = float((gray > 220).mean() * 100.0)
    lab = cv2.cvtColor(bgr, cv2.COLOR_BGR2LAB)
    da = lab[:, :, 1].astype(np.float32) - 128.0
    db = lab[:, :, 2].astype(np.float32) - 128.0
    chroma = float(np.sqrt(da * da + db * db).mean())
    edge_pct = float((cv2.Canny(gray, 60, 160) > 0).mean() * 100.0)
    return {
        "black_pct": black_pct,
        "highlight_pct": highlight_pct,
        "chroma": chroma,
        "edge_pct": edge_pct,
    }


def _open_capture(path: str) -> cv2.VideoCapture:
    if not os.path.isfile(path):
        raise FileNotFoundError(f"compare video not found: {path}")
    cap = cv2.VideoCapture(path)
    if not cap.isOpened():
        raise RuntimeError(f"failed to open compare video: {path}")
    return cap


def _write_json(path: str, payload: object) -> None:
    out_dir = os.path.dirname(os.path.abspath(path))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    with open(path, "w", encoding="utf-8") as fh:
        json.dump(payload, fh, ensure_ascii=False, indent=2)


def run_audit(
    video: str,
    shots: list[dict],
    crop_top: float,
    mask_cells: str,
    out_path: str = "",
) -> dict:
    keep_mask = parse_mask_cells(mask_cells)
    cap = _open_capture(video)
    rows: list[dict] = []
    pl: np.ndarray | None = None
    pr: np.ndarray | None = None
    i = 0
    try:
        while True:
            ok, fr = cap.read()
            if not ok:
                break
            left, right = _split_halves(fr, crop_top)
            gl = cv2.cvtColor(cv2.resize(left, (192, 108)), cv2.COLOR_BGR2GRAY)
            gr = cv2.cvtColor(cv2.resize(right, (192, 108)), cv2.COLOR_BGR2GRAY)
            gl_f = gl.astype(np.float32)
            gr_f = gr.astype(np.float32)
            lay = _layout_corr(gl, gr, keep_mask)
            col = float(cv2.compareHist(_hs_hist(left), _hs_hist(right), cv2.HISTCMP_CORREL))
            al = float(np.abs(gl_f - pl).mean()) if pl is not None else 0.0
            ar = float(np.abs(gr_f - pr).mean()) if pr is not None else 0.0
            rows.append({
                "f": i,
                "lay": lay,
                "col": col,
                "lumL": float(gl_f.mean()),
                "lumR": float(gr_f.mean()),
                "actL": al,
                "actR": ar,
            })
            pl, pr = gl_f, gr_f
            i += 1
    finally:
        cap.release()

    if not rows:
        raise RuntimeError(f"decoded 0 frames from: {video}")

    eff_shots = shots if shots else [{"name": "ALL", "f0": 0, "f1": rows[-1]["f"]}]
    shot_summaries: list[dict] = []
    for sh in eff_shots:
        name, a, b = sh["name"], sh["f0"], sh["f1"]
        seg = [r for r in rows if a <= r["f"] <= b]
        if not seg:
            continue
        lay_arr = np.array([r["lay"] for r in seg], dtype=np.float64)
        col_arr = np.array([r["col"] for r in seg], dtype=np.float64)
        dl_arr = np.array([r["lumR"] - r["lumL"] for r in seg], dtype=np.float64)
        lay_med = float(np.median(lay_arr))
        lay_min = float(lay_arr.min())
        col_med = float(np.median(col_arr))
        dl_med = float(np.median(dl_arr))
        flags: list[str] = []
        for r in seg:
            if r["lay"] < lay_med - 0.25:
                flags.append(f"f{r['f']}:lay{r['lay']:.2f}")
            if abs(r["actL"] - r["actR"]) > 25.0 and r["f"] != a:
                flags.append(f"f{r['f']}:act{r['actL']:.0f}/{r['actR']:.0f}")
            if abs(r["lumR"] - r["lumL"]) > 35.0:
                flags.append(f"f{r['f']}:lum{r['lumL']:.0f}/{r['lumR']:.0f}")
        shot_summaries.append({
            "name": name,
            "f0": a,
            "f1": b,
            "frames": len(seg),
            "lay_med": round(lay_med, 4),
            "lay_min": round(lay_min, 4),
            "col_med": round(col_med, 4),
            "dlum_med": round(dl_med, 2),
            "flags": flags,
        })
        flag_str = " ".join(flags[:14]) + (f" (+{len(flags) - 14})" if len(flags) > 14 else "")
        print(
            f"{name:5s} lay med {lay_med:.2f} min {lay_min:.2f} | "
            f"col med {col_med:.2f} | dLum med {dl_med:+.0f} | {flag_str}"
        )

    result = {
        "meta": {
            "video": video,
            "frames": len(rows),
            "crop_top": crop_top,
            "mask_cells": mask_cells,
            "masked_count": int((~keep_mask).sum()),
            "cv2_version": cv2.__version__,
            "numpy_version": np.__version__,
            "python_executable": sys.executable,
        },
        "shots": shot_summaries,
        "frames": rows,
    }
    if out_path:
        _write_json(out_path, result)
        print(f"JSON written -> {out_path}")
    return result


def run_sheets(
    video: str,
    frame_from: int,
    frame_to: int | None,
    step: int,
    out_dir: str,
) -> dict:
    if step < 1:
        raise ValueError("--step must be >= 1")
    if frame_from < 0:
        raise ValueError("--from must be >= 0")
    if frame_to is not None and frame_to < frame_from:
        raise ValueError(f"--to ({frame_to}) must be >= --from ({frame_from})")

    os.makedirs(out_dir, exist_ok=True)
    cap = _open_capture(video)
    tiles: list[np.ndarray] = []
    i = 0
    try:
        while True:
            ok, fr = cap.read()
            if not ok or (frame_to is not None and i > frame_to):
                break
            if i >= frame_from and (i - frame_from) % step == 0:
                tile = cv2.resize(fr, (640, 180))
                label = f"f{i}"
                box_w = max(52, 8 + 9 * len(label))
                cv2.rectangle(tile, (0, 0), (box_w, 16), (0, 0, 0), -1)
                cv2.putText(tile, label, (2, 12), cv2.FONT_HERSHEY_SIMPLEX, 0.42, (0, 255, 255), 1)
                tiles.append(tile)
            i += 1
    finally:
        cap.release()

    if not tiles:
        raise RuntimeError(f"no frames collected in [{frame_from}, {frame_to}] with step {step} from: {video}")

    per_sheet = 18  # 3 columns x 6 rows
    written: list[str] = []
    for k in range(0, len(tiles), per_sheet):
        chunk = list(tiles[k:k + per_sheet])
        while len(chunk) % 3 != 0:
            chunk.append(np.zeros_like(tiles[0]))
        grid_rows = [np.hstack(chunk[j:j + 3]) for j in range(0, len(chunk), 3)]
        sheet_img = np.vstack(grid_rows)
        out_file = os.path.join(out_dir, f"cs_{frame_from}_{k // per_sheet + 1:02d}.jpg")
        ok_w = cv2.imwrite(out_file, sheet_img, [cv2.IMWRITE_JPEG_QUALITY, 85])
        if not ok_w:
            raise RuntimeError(f"failed to write contact sheet: {out_file}")
        written.append(out_file)

    print(f"tiles={len(tiles)} sheets={len(written)} -> {out_dir}")
    for p in written:
        print(f"  {p}")
    return {"tiles": len(tiles), "sheets": written}


def _agg_look(rows: list[dict], side_key: str) -> dict[str, float]:
    if not rows:
        return {"black_pct": 0.0, "highlight_pct": 0.0, "chroma": 0.0, "edge_pct": 0.0}
    return {
        k: round(float(np.mean([r[side_key][k] for r in rows])), 2)
        for k in ("black_pct", "highlight_pct", "chroma", "edge_pct")
    }


def run_score(
    video: str,
    shots: list[dict],
    frame_to: int | None,
    crop_top: float,
    mask_cells: str,
    out_path: str = "",
) -> dict:
    keep_mask = parse_mask_cells(mask_cells)
    cap = _open_capture(video)
    rows: list[dict] = []
    pl: np.ndarray | None = None
    pr: np.ndarray | None = None
    i = 0
    try:
        while frame_to is None or i <= frame_to:
            ok, fr = cap.read()
            if not ok:
                break
            left, right = _split_halves(fr, crop_top)
            gl = cv2.cvtColor(cv2.resize(left, (192, 108)), cv2.COLOR_BGR2GRAY)
            gr = cv2.cvtColor(cv2.resize(right, (192, 108)), cv2.COLOR_BGR2GRAY)
            lay = _layout_corr(gl, gr, keep_mask)
            gl_i16 = gl.astype(np.int16)
            gr_i16 = gr.astype(np.int16)
            rows.append({
                "f": i,
                "ss": _ssim(gl, gr),
                "lay": lay,
                "col": float(cv2.compareHist(_hs_hist(left), _hs_hist(right), cv2.HISTCMP_CORREL)),
                "aL": float(np.abs(gl_i16 - pl).mean()) if pl is not None else 0.0,
                "aR": float(np.abs(gr_i16 - pr).mean()) if pr is not None else 0.0,
                "lL": float(gl.mean()),
                "lR": float(gr.mean()),
                "src": _look_stats(left),
                "rep": _look_stats(right),
            })
            pl, pr = gl_i16, gr_i16
            i += 1
    finally:
        cap.release()

    if not rows:
        raise RuntimeError(f"decoded 0 frames from: {video}")

    last_f = rows[-1]["f"]
    arr = lambda k, seg: np.array([r[k] for r in seg], dtype=np.float64)

    out: dict[str, dict] = {
        "meta": {
            "video": video,
            "frames": len(rows),
            "to": last_f,
            "crop_top": crop_top,
            "mask_cells": mask_cells,
            "masked_count": int((~keep_mask).sum()),
            "cv2_version": cv2.__version__,
            "numpy_version": np.__version__,
            "python_executable": sys.executable,
        },
        "opening": {
            "f0": 0,
            "f1": last_f,
            "ssim": round(float(arr("ss", rows).mean()), 3),
            "layout": round(float(arr("lay", rows).mean()), 3),
            "colour": round(float(arr("col", rows).mean()), 3),
            "luma_err": round(float(np.abs(arr("lR", rows) - arr("lL", rows)).mean()), 1),
            "src": _agg_look(rows, "src"),
            "rep": _agg_look(rows, "rep"),
        },
    }

    for sh in shots:
        name, a, b = sh["name"], sh["f0"], sh["f1"]
        seg = [r for r in rows if a <= r["f"] <= b]
        if not seg:
            continue
        mot_seg = [r for r in seg if r["f"] >= a + 1]
        if mot_seg:
            aL = arr("aL", mot_seg)
            aR = arr("aR", mot_seg)
            motion_ratio = round(float(aR.mean() / max(aL.mean(), 1e-3)), 2)
            if len(aL) >= 2 and aL.std() > 0.05 and aR.std() > 0.05:
                mc = float(np.corrcoef(aL, aR)[0, 1])
                mcorr: float | None = round(mc, 2) if np.isfinite(mc) else None
            else:
                mcorr = None
        else:
            motion_ratio = 0.0
            mcorr = None

        out[name] = {
            "f0": a,
            "f1": min(b, last_f),
            "ssim": round(float(arr("ss", seg).mean()), 3),
            "layout": round(float(arr("lay", seg).mean()), 3),
            "colour": round(float(arr("col", seg).mean()), 3),
            "motion": motion_ratio,
            "mcorr": mcorr,
            "luma_err": round(float(np.abs(arr("lR", seg) - arr("lL", seg)).mean()), 1),
            "src": _agg_look(seg, "src"),
            "rep": _agg_look(seg, "rep"),
        }

    # Print instrument line and readable table
    print(f"instrument: OpenCV {cv2.__version__} · {sys.executable}")
    hdr = (
        f"{'shot':7s} {'range':9s} {'ssim':>5s} {'lay':>5s} {'col':>5s} {'mot':>5s} {'mcor':>5s} {'dLum':>5s} | "
        f"{'blk L/R%':>11s} {'hi L/R%':>11s} {'chr L/R':>11s} {'edge L/R%':>11s}"
    )
    print(hdr)
    print("-" * len(hdr))
    for key, d in out.items():
        if key == "meta":
            continue
        rng_s = f"{d['f0']}-{d['f1']}"
        mot_s = f"{d['motion']:5.2f}" if "motion" in d else "    -"
        mcor_s = f"{d['mcorr']:5.2f}" if d.get("mcorr") is not None else "    -"
        sl, sr = d["src"], d["rep"]
        print(
            f"{key:7s} {rng_s:9s} {d['ssim']:5.3f} {d['layout']:5.3f} {d['colour']:5.3f} {mot_s} {mcor_s} {d['luma_err']:5.1f} | "
            f"{sl['black_pct']:5.1f}/{sr['black_pct']:5.1f} {sl['highlight_pct']:5.1f}/{sr['highlight_pct']:5.1f} "
            f"{sl['chroma']:5.1f}/{sr['chroma']:5.1f} {sl['edge_pct']:5.1f}/{sr['edge_pct']:5.1f}"
        )

    if out_path:
        _write_json(out_path, out)
        print(f"JSON written -> {out_path}")
    return out


def run_self_test() -> int:
    rng = np.random.default_rng(2026)
    half_w, half_h = 320, 180
    full_w, full_h = half_w * 2, half_h

    # Base textured colourful background for synthetic pairs
    yy, xx = np.mgrid[0:half_h, 0:half_w].astype(np.float32)
    base_b = np.clip(60 + 50 * np.sin(xx * 0.04) + 30 * np.cos(yy * 0.05), 25, 210)
    base_g = np.clip(95 + 45 * np.cos(xx * 0.03 + yy * 0.03), 25, 210)
    base_r = np.clip(140 + 55 * np.sin(yy * 0.045), 25, 210)
    base = np.dstack([base_b, base_g, base_r]).astype(np.uint8)
    # Add crisp shapes for edges & layout structure
    cv2.rectangle(base, (40, 40), (140, 140), (240, 240, 240), -1)
    cv2.circle(base, (230, 100), 34, (10, 10, 10), -1)

    frames: list[np.ndarray] = []
    # Shot 1 (f0..f11, 12 frames): matched horizontal shift (+4 px/f), right side +12 luma brighter,
    # plus a bright watermark on left side in top-right (row 0, cols 28-30 of cropped 32x18 grid)
    top_px = int(half_h * 0.07)
    wm_y0 = top_px
    wm_y1 = top_px + max(8, (half_h - top_px) // 18)
    wm_x0 = int(half_w * 28 / 32)
    wm_x1 = int(half_w * 31 / 32)

    for i in range(12):
        dx = i * 4
        left = np.roll(base, dx, axis=1).copy()
        right = np.clip(left.astype(np.int16) + 12, 0, 255).astype(np.uint8)
        # Watermark ONLY on left side in row 0 cols 28-30
        left[wm_y0:wm_y1, wm_x0:wm_x1] = (255, 255, 255)
        # Inject one obvious luma flash anomaly on f6 right side (+70 luma)
        if i == 6:
            right = np.clip(right.astype(np.int16) + 70, 0, 255).astype(np.uint8)
        frames.append(np.hstack([left, right]))

    # Shot 2 (f12..f23, 12 frames): dark high-contrast scene on left moving horizontally,
    # right side shifted spatially by 100px + darker (-45 luma) -> lower layout & luma anomaly
    dark = np.full((half_h, half_w, 3), 8, dtype=np.uint8)
    for k in range(12):
        left = dark.copy()
        bx = 30 + k * 14
        cv2.rectangle(left, (bx, 50), (bx + 70, 130), (240, 235, 230), -1)
        # Right matches motion at half speed and shifted down/right
        right = dark.copy()
        rx = 120 + k * 7
        cv2.rectangle(right, (rx, 70), (rx + 70, 150), (190, 185, 180), -1)
        frames.append(np.hstack([left, right]))

    _ = rng.integers(0, 1)

    tmp = tempfile.mkdtemp(prefix="replica_audit_test_")
    try:
        vid = os.path.join(tmp, "synth_compare.mp4")
        writer = cv2.VideoWriter(vid, cv2.VideoWriter_fourcc(*"mp4v"), 24.0, (full_w, full_h))
        if not writer.isOpened():
            raise RuntimeError("cv2.VideoWriter failed to open mp4v in self-test")
        for fr in frames:
            writer.write(fr)
        writer.release()

        shots = [{"name": "S1", "f0": 0, "f1": 11}, {"name": "S2", "f0": 12, "f1": 23}]
        shots_path = os.path.join(tmp, "shots.json")
        _write_json(shots_path, shots)

        audit_json = os.path.join(tmp, "audit.json")
        audit_nomask_json = os.path.join(tmp, "audit_nomask.json")
        sheets_dir = os.path.join(tmp, "sheets")
        score_json = os.path.join(tmp, "score.json")

        a_masked = run_audit(vid, shots, 0.07, "0:28-30", audit_json)
        a_nomask = run_audit(vid, shots, 0.07, "", audit_nomask_json)
        sh_res = run_sheets(vid, 0, 23, 2, sheets_dir)
        sc_res = run_score(vid, shots, 23, 0.07, "0:28-30", score_json)

        s1_aud = a_masked["shots"][0]
        s1_aud_nm = a_nomask["shots"][0]
        s1_sc = sc_res["S1"]
        s2_sc = sc_res["S2"]

        with open(audit_json, "r", encoding="utf-8") as fh:
            aud_disk = json.load(fh)
        with open(score_json, "r", encoding="utf-8") as fh:
            sc_disk = json.load(fh)
        meta_ok = all(
            isinstance(doc.get("meta", {}).get(k), str) and bool(doc["meta"][k].strip())
            for doc in (aud_disk, sc_disk)
            for k in ("cv2_version", "numpy_version", "python_executable")
        )

        sheet_img = cv2.imread(sh_res["sheets"][0])
        checks = [
            ("audit decoded 24 frames", a_masked["meta"]["frames"] == 24, a_masked["meta"]["frames"]),
            ("mask-cells masked 3 cells", a_masked["meta"]["masked_count"] == 3, a_masked["meta"]["masked_count"]),
            ("S1 masked layout med > unmasked", s1_aud["lay_med"] > s1_aud_nm["lay_med"], (s1_aud["lay_med"], s1_aud_nm["lay_med"])),
            ("S1 layout med > 0.90", s1_aud["lay_med"] > 0.90, s1_aud["lay_med"]),
            ("S1 detects f6 luma anomaly", any(fl.startswith("f6:lum") for fl in s1_aud["flags"]), s1_aud["flags"]),
            ("sheets wrote 12 tiles in 1 sheet", sh_res["tiles"] == 12 and len(sh_res["sheets"]) == 1, (sh_res["tiles"], len(sh_res["sheets"]))),
            ("sheet image size == 1920x720 (3x4 rows)", sheet_img is not None and sheet_img.shape[:2] == (720, 1920), None if sheet_img is None else sheet_img.shape[:2]),
            ("score opening ssim in (0.4, 0.99)", 0.4 < sc_res["opening"]["ssim"] < 0.99, sc_res["opening"]["ssim"]),
            ("score S1 layout > 0.90", s1_sc["layout"] > 0.90, s1_sc["layout"]),
            ("score S1 colour > 0.70", s1_sc["colour"] > 0.70, s1_sc["colour"]),
            ("score S1 luma_err in [10, 25]", 10.0 <= s1_sc["luma_err"] <= 25.0, s1_sc["luma_err"]),
            ("score S2 dark src black_pct > 70%", s2_sc["src"]["black_pct"] > 70.0, s2_sc["src"]["black_pct"]),
            ("score S2 bright box src highlight_pct > 5%", s2_sc["src"]["highlight_pct"] > 5.0, s2_sc["src"]["highlight_pct"]),
            ("score S1 colourful src chroma > 15", s1_sc["src"]["chroma"] > 15.0, s1_sc["src"]["chroma"]),
            ("score S1 edges src edge_pct > 1%", s1_sc["src"]["edge_pct"] > 1.0, s1_sc["src"]["edge_pct"]),
            ("score S2 motion ratio < 0.9", s2_sc["motion"] < 0.9, s2_sc["motion"]),
            ("JSON files written", all(os.path.isfile(p) for p in (audit_json, score_json)), True),
            ("audit & score JSON contain non-empty meta.cv2_version/numpy_version/python_executable", meta_ok, (aud_disk["meta"]["cv2_version"], sc_disk["meta"]["cv2_version"])),
        ]
        failed = [c for c in checks if not c[1]]
        for label, ok_flag, val in checks:
            print(f"  [{'PASS' if ok_flag else 'FAIL'}] {label}: {val}")
        if failed:
            print(f"SELF-TEST FAILED ({len(failed)} check(s))")
            return 1
        print("SELF-TEST PASSED (replica_audit.py)")
        return 0
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main() -> int:
    _configure_stdio()
    ap = argparse.ArgumentParser(
        description="Per-frame audit, contact sheets, and final quantification for side-by-side compare videos."
    )
    ap.add_argument("--self-test", action="store_true", help="Run built-in synthetic compare-video self-test")
    sub = ap.add_subparsers(dest="cmd")

    p_aud = sub.add_parser("audit", help="Per-frame layout/colour/luma/activity audit with shot anomaly flags")
    p_aud.add_argument("video", help="Side-by-side compare video path (left=source, right=replica)")
    p_aud.add_argument("--shots", default="", help='Shots JSON: [{"name":"S1","f0":0,"f1":15}, ...]')
    p_aud.add_argument("--crop-top", type=float, default=0.07, help="Top fraction cropped off each half (default 0.07)")
    p_aud.add_argument("--mask-cells", default="", help='32x18 cells to exclude via boolean mask, e.g. "0:28-30,17:0-2" (default "")')
    p_aud.add_argument("--out", default="", help="Optional output JSON path")

    p_sh = sub.add_parser("sheets", help="Export 3x6 contact sheets (640x180 tiles, JPEG q=85)")
    p_sh.add_argument("video", help="Side-by-side compare video path")
    p_sh.add_argument("--from", dest="frame_from", type=int, default=0, help="First frame index inclusive (default 0)")
    p_sh.add_argument("--to", dest="frame_to", type=int, default=None, help="Last frame index inclusive (default EOF)")
    p_sh.add_argument("--step", type=int, default=3, help="Sample every Nth frame (default 3)")
    p_sh.add_argument("--out", required=True, help="Output directory for contact sheet JPEGs")

    p_sc = sub.add_parser("score", help="Overall + per-shot SSIM, layout, colour, motion, luma error, and 4 look stats")
    p_sc.add_argument("video", help="Side-by-side compare video path (left=source, right=replica)")
    p_sc.add_argument("--shots", default="", help='Shots JSON: [{"name":"S1","f0":0,"f1":15}, ...]')
    p_sc.add_argument("--to", dest="frame_to", type=int, default=None, help="Last frame index inclusive (default EOF)")
    p_sc.add_argument("--crop-top", type=float, default=0.07, help="Top fraction cropped off each half (default 0.07)")
    p_sc.add_argument("--mask-cells", default="", help='32x18 cells to exclude via boolean mask, e.g. "0:28-30" (default "")')
    p_sc.add_argument("--out", default="", help="Optional output JSON path")

    args = ap.parse_args()
    if args.self_test:
        return run_self_test()
    if not args.cmd:
        ap.error("a subcommand (audit, sheets, score) is required unless --self-test is given")

    if args.cmd == "audit":
        shots = load_shots(args.shots)
        run_audit(args.video, shots, args.crop_top, args.mask_cells, args.out)
        return 0
    if args.cmd == "sheets":
        run_sheets(args.video, args.frame_from, args.frame_to, args.step, args.out)
        return 0
    if args.cmd == "score":
        shots = load_shots(args.shots)
        run_score(args.video, shots, args.frame_to, args.crop_top, args.mask_cells, args.out)
        return 0
    ap.error(f"unknown subcommand: {args.cmd}")
    return 2


if __name__ == "__main__":
    sys.exit(main())
