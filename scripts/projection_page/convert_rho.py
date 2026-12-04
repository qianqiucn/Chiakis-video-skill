"""convert_rho.py — Deterministic 16-bit lossless converter from eng/rho_plate.npy for page camera projection.

The browser cannot read NumPy .npy directly. This script converts eng/rho_plate.npy (float32/float64, HxW)
into a lossless 16-bit PNG (eng/rho_plate_16.png) plus exact scale metadata (eng/rho_plate_meta.json),
preserving rho to ~1e-5 (sub-millimeter at D=10) with byte-identical deterministic output.

Usage (vision venv, -I):
  <vision-venv>/python -X utf8 -I convert_rho.py <eng_dir>
  <vision-venv>/python -X utf8 -I convert_rho.py --npy <rho.npy> --out-png <out.png> --out-meta <out.json>
"""
from __future__ import annotations

import argparse
import hashlib
import json
import os
import sys
from pathlib import Path

import cv2
import numpy as np


def convert_rho(npy_path: Path, out_png: Path, out_meta: Path) -> dict:
    raw_bytes = npy_path.read_bytes()
    src_sha = hashlib.sha256(raw_bytes).hexdigest()
    rho = np.load(str(npy_path)).astype(np.float64)
    if rho.ndim != 2:
        raise ValueError(f"Expected 2D rho array, got shape {rho.shape}")
    if not np.all(np.isfinite(rho)):
        raise ValueError("rho_plate.npy contains NaN or Inf values")

    h, w = int(rho.shape[0]), int(rho.shape[1])
    rmin = float(rho.min())
    rmax = float(rho.max())
    span = rmax - rmin if rmax > rmin else 1.0

    norm = np.clip((rho - rmin) / span, 0.0, 1.0)
    u16 = np.rint(norm * 65535.0).clip(0, 65535).astype(np.uint16)

    out_png.parent.mkdir(parents=True, exist_ok=True)
    ok = cv2.imwrite(str(out_png), u16, [cv2.IMWRITE_PNG_COMPRESSION, 3])
    if not ok:
        raise RuntimeError(f"Failed to write 16-bit PNG: {out_png}")

    # Verify lossless round-trip on disk
    readback = cv2.imread(str(out_png), cv2.IMREAD_UNCHANGED)
    if readback is None or readback.dtype != np.uint16 or readback.shape != (h, w):
        raise RuntimeError(f"16-bit PNG readback mismatch: shape={None if readback is None else readback.shape}")
    if not np.array_equal(readback, u16):
        raise RuntimeError("16-bit PNG round-trip mismatch")

    recon = rmin + (readback.astype(np.float64) / 65535.0) * span
    max_abs_err = float(np.max(np.abs(recon - rho)))
    png_sha = hashlib.sha256(out_png.read_bytes()).hexdigest()

    meta = {
        "width": w,
        "height": h,
        "min": rmin,
        "max": rmax,
        "span": span,
        "bits": 16,
        "png": out_png.name,
        "max_abs_error": max_abs_err,
        "source_sha256": src_sha,
        "png_sha256": png_sha,
    }
    out_meta.parent.mkdir(parents=True, exist_ok=True)
    out_meta.write_text(json.dumps(meta, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    return meta


def main() -> int:
    ap = argparse.ArgumentParser(description="Convert eng/rho_plate.npy to lossless 16-bit PNG + JSON metadata.")
    ap.add_argument("eng_dir", nargs="?", default=None, help="Directory containing rho_plate.npy")
    ap.add_argument("--npy", default=None, help="Explicit path to rho_plate.npy")
    ap.add_argument("--out-png", default=None, help="Output 16-bit PNG path")
    ap.add_argument("--out-meta", default=None, help="Output JSON metadata path")
    args = ap.parse_args()

    if args.npy:
        npy_path = Path(args.npy).resolve()
        eng_dir = npy_path.parent
    elif args.eng_dir:
        eng_dir = Path(args.eng_dir).resolve()
        npy_path = eng_dir / "rho_plate.npy"
    else:
        ap.error("Provide <eng_dir> or --npy <path>")

    out_png = Path(args.out_png).resolve() if args.out_png else (eng_dir / "rho_plate_16.png")
    out_meta = Path(args.out_meta).resolve() if args.out_meta else (eng_dir / "rho_plate_meta.json")
    meta = convert_rho(npy_path, out_png, out_meta)
    print(
        f"CONVERT_RHO {meta['width']}x{meta['height']} range=[{meta['min']:.6f}, {meta['max']:.6f}] "
        f"max_err={meta['max_abs_error']:.2e} sha256={meta['png_sha256'][:12]} -> {out_png}"
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
