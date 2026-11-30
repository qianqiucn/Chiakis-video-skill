"""curve_fit.py — fit a 1D motion curve to named easings from assets/template/lib/motion/ez.js.

Idea inspired by reanimate's easing.ts (MIT License, https://github.com/reanimate/reanimate);
implemented independently in pure Python + numpy against GSAP 3.15 ease definitions and CustomEase paths.

Run with python -X utf8 (or python -I -X utf8); needs numpy.

Usage:
  curve_fit.py <track.json> --channel x|y|s|r [--ez-js PATH] [--tol 1e-9] [--out fit.json]
  curve_fit.py <curve.csv>  [--ez-js PATH] [--tol 1e-9] [--out fit.json]
  curve_fit.py --self-test

Inputs (either format):
  - cam_track.py JSON list: [{"f": 118, "x": 0.0, "y": 0.0, "s": 1.0, "r": 0.0}, ...] with --channel x|y|s|r
  - Two-column CSV: frame,value (with or without a header row)

Outputs (stdout summary and optional --out JSON):
  - start/end value, active window delay (first changing frame) and duration (first to last change),
  - noise floor on the normalised active curve: RMS of (v - centred 5-point moving average),
  - overshoot percentage (verdict '弹簧或 back 类' when overshoot > 2%),
  - fit quality verdict against library #1 RMSE (起手值，未校准):
      rmse <= max(0.03, 1.5 * noise) -> 匹配
      rmse <= max(0.06, 2.5 * noise) -> 近似
      otherwise                      -> 库里没有合适的
  - explicit candidate list dynamically parsed from assets/template/lib/motion/ez.js,
  - top-3 closest named easings ranked by RMSE over the normalised active curve,
  - two non-library reference curves:
      1) linear (匀速参照，库里不准用匀速，只用来认出匀速推),
      2) deterministic coarse-to-fine least-squares cubic-bezier on x1,x2 in [0,1], y1,y2 in [-0.5,1.5]
         (M0,0 Cx1,y1 x2,y2 1,1; 判定不是匹配时，用它在 T3.EZ 里搭).
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import os
import re
import shutil
import sys
import tempfile
from typing import Callable

import numpy as np

SKILL_ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DEFAULT_EZ_JS = os.path.join(SKILL_ROOT, "assets", "template", "lib", "motion", "ez.js")

LINEAR_REF_LABEL = "匀速参照（库里不准用匀速，只用来认出匀速推）"
BEZIER_REF_LABEL = "判定不是匹配时，用它在 T3.EZ 里搭"


def _configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


# ---------------------------------------------------------------------------
# Pure-Python GSAP 3.15 + CustomEase curve evaluator
# ---------------------------------------------------------------------------

def _clamp01(k: float) -> float:
    return 0.0 if k <= 0.0 else (1.0 if k >= 1.0 else float(k))


def _invert_out(fn_in: Callable[[float], float]) -> Callable[[float], float]:
    return lambda t: 1.0 - fn_in(1.0 - t)


def _inout_from_in(fn_in: Callable[[float], float]) -> Callable[[float], float]:
    return lambda t: 0.5 * fn_in(2.0 * t) if t < 0.5 else 1.0 - 0.5 * fn_in(2.0 * (1.0 - t))


def _inout_from_out(fn_out: Callable[[float], float]) -> Callable[[float], float]:
    return lambda t: 0.5 * (1.0 - fn_out(1.0 - 2.0 * t)) if t < 0.5 else 0.5 + 0.5 * fn_out(2.0 * (t - 0.5))


def _make_power(exp: int, mode: str) -> Callable[[float], float]:
    fn_in = (lambda t: t) if exp == 1 else (lambda t, p=exp: t ** p)
    if mode == "in":
        return fn_in
    if mode == "out":
        return _invert_out(fn_in)
    if mode == "inOut":
        return _inout_from_in(fn_in)
    raise ValueError(f"unknown ease mode: {mode}")


def _make_sine(mode: str) -> Callable[[float], float]:
    fn_in = lambda t: 1.0 if t == 1.0 else 1.0 - math.cos(t * (math.pi * 0.5))
    if mode == "in":
        return fn_in
    if mode == "out":
        return _invert_out(fn_in)
    if mode == "inOut":
        return _inout_from_in(fn_in)
    raise ValueError(f"unknown ease mode: {mode}")


def _make_expo(mode: str) -> Callable[[float], float]:
    # GSAP 3.15 normalised expo (meets 0 and 1 exactly): 2^(10*(t-1))*t + t^6*(1-t)
    fn_in = lambda t: (2.0 ** (10.0 * (t - 1.0))) * t + (t ** 6) * (1.0 - t)
    if mode == "in":
        return fn_in
    if mode == "out":
        return _invert_out(fn_in)
    if mode == "inOut":
        return _inout_from_in(fn_in)
    raise ValueError(f"unknown ease mode: {mode}")


def _make_circ(mode: str) -> Callable[[float], float]:
    fn_in = lambda t: -(math.sqrt(max(0.0, 1.0 - t * t)) - 1.0)
    if mode == "in":
        return fn_in
    if mode == "out":
        return _invert_out(fn_in)
    if mode == "inOut":
        return _inout_from_in(fn_in)
    raise ValueError(f"unknown ease mode: {mode}")


def _bounce_out(t: float) -> float:
    b = 7.5625
    n = 1.0 / 2.75
    if t < n:
        return b * t * t
    if t < 2.0 * n:
        u = t - 1.5 * n
        return b * u * u + 0.75
    if t < 2.5 * n:
        u = t - 2.25 * n
        return b * u * u + 0.9375
    u = t - 2.625 * n
    return b * u * u + 0.984375


def _make_bounce(mode: str) -> Callable[[float], float]:
    if mode == "out":
        return _bounce_out
    if mode == "in":
        return lambda t: 1.0 - _bounce_out(1.0 - t)
    if mode == "inOut":
        return lambda t: 0.5 * (1.0 - _bounce_out(1.0 - 2.0 * t)) if t < 0.5 else 0.5 + 0.5 * _bounce_out(2.0 * t - 1.0)
    raise ValueError(f"unknown ease mode: {mode}")


def _make_back(mode: str, overshoot: float = 1.70158) -> Callable[[float], float]:
    r = float(overshoot)

    def _out(t: float) -> float:
        if t == 0.0:
            return 0.0
        u = t - 1.0
        return u * u * ((r + 1.0) * u + r) + 1.0

    if mode == "out":
        return _out
    if mode == "in":
        return lambda t: 1.0 - _out(1.0 - t)
    if mode == "inOut":
        return _inout_from_out(_out)
    raise ValueError(f"unknown ease mode: {mode}")


def _make_elastic(mode: str, amp: float | None = None, period: float | None = None) -> Callable[[float], float]:
    # Matches GSAP 3.15 Wb(direction, amp, period)
    two_pi = 2.0 * math.pi
    amp_in = 1.0 if amp is None else float(amp)
    i = amp_in if amp_in >= 1.0 else 1.0
    default_p = 0.3 if mode in ("in", "out") else 0.45
    p_base = default_p if period is None else float(period)
    n_raw = p_base / (amp_in if amp_in < 1.0 else 1.0)
    a = (n_raw / two_pi) * math.asin(1.0 / i)
    w = two_pi / n_raw

    def _out(t: float) -> float:
        if t == 1.0:
            return 1.0
        if t == 0.0:
            return 0.0
        return i * (2.0 ** (-10.0 * t)) * math.sin((t - a) * w) + 1.0

    if mode == "out":
        return _out
    if mode == "in":
        return lambda t: 1.0 - _out(1.0 - t)
    if mode == "inOut":
        return _inout_from_out(_out)
    raise ValueError(f"unknown ease mode: {mode}")


def _cubic_bezier_eval(x: float, x0: float, y0: float, x1: float, y1: float, x2: float, y2: float, x3: float, y3: float) -> float:
    if x <= x0:
        return y0
    if x >= x3:
        return y3
    lo, hi = 0.0, 1.0
    for _ in range(52):
        u = 0.5 * (lo + hi)
        omt = 1.0 - u
        bx = (omt ** 3) * x0 + 3.0 * (omt ** 2) * u * x1 + 3.0 * omt * (u ** 2) * x2 + (u ** 3) * x3
        if bx < x:
            lo = u
        else:
            hi = u
    u = 0.5 * (lo + hi)
    omt = 1.0 - u
    return (omt ** 3) * y0 + 3.0 * (omt ** 2) * u * y1 + 3.0 * omt * (u ** 2) * y2 + (u ** 3) * y3


def _make_svg_path_ease(path_str: str) -> Callable[[float], float]:
    """Parse an SVG ease path like 'M0,0 C0.05,0.9 0.1,1 1,1' (supports M, C, L segments)."""
    tokens = re.findall(r"[MCLmcl]|[-+]?(?:\d+\.?\d*|\.\d+)(?:[eE][-+]?\d+)?", path_str)
    if not tokens:
        raise ValueError(f"empty SVG ease path: {path_str!r}")
    idx = 0
    cmd = ""
    cx, cy = 0.0, 0.0
    segments: list[tuple[str, tuple[float, ...]]] = []

    def _num() -> float:
        nonlocal idx
        v = float(tokens[idx])
        idx += 1
        return v

    while idx < len(tokens):
        if re.fullmatch(r"[MCLmcl]", tokens[idx]):
            cmd = tokens[idx]
            idx += 1
        if cmd in ("M", "m"):
            x, y = _num(), _num()
            if cmd == "m":
                x += cx
                y += cy
            cx, cy = x, y
            cmd = "L" if cmd == "M" else "l"
        elif cmd in ("L", "l"):
            x, y = _num(), _num()
            if cmd == "l":
                x += cx
                y += cy
            segments.append(("L", (cx, cy, x, y)))
            cx, cy = x, y
        elif cmd in ("C", "c"):
            x1, y1, x2, y2, x3, y3 = _num(), _num(), _num(), _num(), _num(), _num()
            if cmd == "c":
                x1 += cx; y1 += cy
                x2 += cx; y2 += cy
                x3 += cx; y3 += cy
            segments.append(("C", (cx, cy, x1, y1, x2, y2, x3, y3)))
            cx, cy = x3, y3
        else:
            raise ValueError(f"unsupported SVG path command {cmd!r} in {path_str!r}")

    if not segments:
        raise ValueError(f"no curve segments parsed from SVG path: {path_str!r}")

    def _eval(k: float) -> float:
        x = _clamp01(k)
        if x <= 0.0:
            seg0 = segments[0][1]
            return seg0[1]
        if x >= 1.0:
            kind_last, p_last = segments[-1]
            return p_last[3] if kind_last == "L" else p_last[7]
        for kind, p in segments:
            if kind == "L":
                x0, y0, x1, y1 = p
                if x0 <= x <= x1 or x1 == x0:
                    return y0 if x1 == x0 else y0 + (y1 - y0) * ((x - x0) / (x1 - x0))
            else:
                x0, y0, x1, y1, x2, y2, x3, y3 = p
                if x0 <= x <= x3:
                    return _cubic_bezier_eval(x, x0, y0, x1, y1, x2, y2, x3, y3)
        kind_last, p_last = segments[-1]
        return p_last[3] if kind_last == "L" else p_last[7]

    return _eval


def build_ease(spec: str) -> Callable[[float], float]:
    """Compile a GSAP ease string, cubic-bezier(...), or CustomEase SVG path into a clamped callable."""
    s = spec.strip()
    if not s:
        raise ValueError("empty ease spec")

    if s[0] in ("M", "m"):
        fn = _make_svg_path_ease(s)
        return lambda k, f=fn: f(_clamp01(k))

    m_cb = re.fullmatch(
        r"cubic-bezier\(\s*([-+]?[\d.]+)\s*,\s*([-+]?[\d.]+)\s*,\s*([-+]?[\d.]+)\s*,\s*([-+]?[\d.]+)\s*\)",
        s, re.I,
    )
    if m_cb:
        x1, y1, x2, y2 = (float(m_cb.group(i)) for i in range(1, 5))
        return lambda k: _cubic_bezier_eval(_clamp01(k), 0.0, 0.0, x1, y1, x2, y2, 1.0, 1.0)

    # Parse GSAP ease string: family[.mode][(arg1, arg2, ...)]
    m = re.fullmatch(
        r"([a-zA-Z]+\d?)(?:\.(inOut|in|out|easeInOut|easeIn|easeOut|easeNone))?(?:\(([^)]*)\))?",
        s,
    )
    if not m:
        raise ValueError(f"unrecognised GSAP ease spec: {spec!r}")

    fam = m.group(1).lower()
    raw_mode = m.group(2) or "out"
    mode_map = {
        "in": "in", "easeIn": "in",
        "out": "out", "easeOut": "out",
        "inOut": "inOut", "easeInOut": "inOut",
        "easeNone": "in",
    }
    mode = mode_map[raw_mode]
    args_str = (m.group(3) or "").strip()
    params = [float(x.strip()) for x in args_str.split(",") if x.strip()] if args_str else []

    power_exps = {
        "none": 1, "linear": 1, "power0": 1,
        "power1": 2, "quad": 2,
        "power2": 3, "cubic": 3,
        "power3": 4, "quart": 4,
        "power4": 5, "quint": 5, "strong": 5,
    }
    if fam in power_exps:
        fn = _make_power(power_exps[fam], mode)
    elif fam == "sine":
        fn = _make_sine(mode)
    elif fam == "expo":
        fn = _make_expo(mode)
    elif fam == "circ":
        fn = _make_circ(mode)
    elif fam == "bounce":
        fn = _make_bounce(mode)
    elif fam == "back":
        overshoot = params[0] if params else 1.70158
        fn = _make_back(mode, overshoot)
    elif fam == "elastic":
        amp = params[0] if len(params) >= 1 else None
        period = params[1] if len(params) >= 2 else None
        fn = _make_elastic(mode, amp, period)
    else:
        raise ValueError(f"unsupported GSAP ease family {fam!r} in {spec!r}")

    return lambda k, f=fn: f(_clamp01(k))


# ---------------------------------------------------------------------------
# Noise floor, fit verdict, and deterministic reference curves
# ---------------------------------------------------------------------------

def compute_noise_floor(y: np.ndarray) -> float:
    """RMS of (v - centred 5-point moving average) on normalised active curve v; ends use available points."""
    n = len(y)
    if n == 0:
        return 0.0
    smooth = np.array([y[max(0, i - 2):min(n, i + 3)].mean() for i in range(n)], dtype=np.float64)
    diff = y - smooth
    return float(np.sqrt(np.mean(diff * diff)))


def classify_fit(best_rmse: float, noise: float) -> str:
    """Classify library #1 RMSE against noise floor (thresholds are initial uncalibrated values)."""
    if best_rmse <= max(0.03, 1.5 * noise):
        return "匹配"
    if best_rmse <= max(0.06, 2.5 * noise):
        return "近似"
    return "库里没有合适的"


def _fmt_ctrl(val: float) -> str:
    s = f"{round(float(val), 4):.4f}".rstrip("0").rstrip(".")
    return "0" if s in ("", "-0") else s


def _solve_bezier_u_batch(t_row: np.ndarray, x1_col: np.ndarray, x2_col: np.ndarray) -> np.ndarray:
    """Vectorised monotonic bisection for Bx(u) = t over M pairs (x1, x2) in [0, 1]^2 and N samples."""
    lo = np.zeros((x1_col.shape[0], t_row.shape[1]), dtype=np.float64)
    hi = np.ones_like(lo)
    for _ in range(28):
        u = 0.5 * (lo + hi)
        omt = 1.0 - u
        bx = 3.0 * (omt * omt) * u * x1_col + 3.0 * omt * (u * u) * x2_col + u * u * u
        mask = bx < t_row
        lo = np.where(mask, u, lo)
        hi = np.where(mask, hi, u)
    u = 0.5 * (lo + hi)
    return np.where(t_row <= 0.0, 0.0, np.where(t_row >= 1.0, 1.0, u))


def _eval_bezier_pairs(
    t_grid: np.ndarray,
    y_norm: np.ndarray,
    x1_arr: np.ndarray,
    x2_arr: np.ndarray,
    lo_y: float = -0.5,
    hi_y: float = 1.5,
) -> tuple[np.ndarray, np.ndarray, np.ndarray]:
    """For each (x1, x2), compute exact box-constrained least-squares (y1, y2) in [lo_y, hi_y]^2 and RMSE."""
    t_row = t_grid[None, :]
    y_row = y_norm[None, :]
    u = _solve_bezier_u_batch(t_row, x1_arr[:, None], x2_arr[:, None])
    omt = 1.0 - u
    c1 = 3.0 * (omt * omt) * u
    c2 = 3.0 * omt * (u * u)
    rhs = y_row - u * u * u

    a11 = np.sum(c1 * c1, axis=1)
    a12 = np.sum(c1 * c2, axis=1)
    a22 = np.sum(c2 * c2, axis=1)
    b1 = np.sum(c1 * rhs, axis=1)
    b2 = np.sum(c2 * rhs, axis=1)
    r2 = np.sum(rhs * rhs, axis=1)
    det = a11 * a22 - a12 * a12

    safe_det = np.where(np.abs(det) > 1e-15, det, 1.0)
    safe_a11 = np.where(a11 > 1e-15, a11, 1.0)
    safe_a22 = np.where(a22 > 1e-15, a22, 1.0)

    # Exact KKT candidates on box [lo_y, hi_y]^2: unconstrained interior + 4 edges (edges include corners)
    y1_int = np.where(np.abs(det) > 1e-15, np.clip((a22 * b1 - a12 * b2) / safe_det, lo_y, hi_y), 0.0)
    y2_int = np.where(np.abs(det) > 1e-15, np.clip((a11 * b2 - a12 * b1) / safe_det, lo_y, hi_y), 1.0)

    lo_vec = np.full_like(a11, lo_y)
    hi_vec = np.full_like(a11, hi_y)
    cands = [
        (y1_int, y2_int),
        (lo_vec, np.where(a22 > 1e-15, np.clip((b2 - a12 * lo_y) / safe_a22, lo_y, hi_y), lo_y)),
        (hi_vec, np.where(a22 > 1e-15, np.clip((b2 - a12 * hi_y) / safe_a22, lo_y, hi_y), hi_y)),
        (np.where(a11 > 1e-15, np.clip((b1 - a12 * lo_y) / safe_a11, lo_y, hi_y), lo_y), lo_vec),
        (np.where(a11 > 1e-15, np.clip((b1 - a12 * hi_y) / safe_a11, lo_y, hi_y), hi_y), hi_vec),
    ]

    best_sse = np.full_like(a11, np.inf)
    best_y1 = np.zeros_like(a11)
    best_y2 = np.ones_like(a11)
    for cy1, cy2 in cands:
        sse = a11 * cy1 * cy1 + 2.0 * a12 * cy1 * cy2 + a22 * cy2 * cy2 - 2.0 * b1 * cy1 - 2.0 * b2 * cy2 + r2
        better = sse < best_sse
        best_sse = np.where(better, sse, best_sse)
        best_y1 = np.where(better, cy1, best_y1)
        best_y2 = np.where(better, cy2, best_y2)

    rmse = np.sqrt(np.maximum(0.0, best_sse) / float(len(t_grid)))
    return best_y1, best_y2, rmse


def fit_cubic_bezier(
    t_grid: np.ndarray,
    y_norm: np.ndarray,
    lo_y: float = -0.5,
    hi_y: float = 1.5,
) -> dict:
    """Deterministic coarse-to-fine least-squares cubic-bezier fit on x1,x2 in [0,1], y1,y2 in [-0.5,1.5]."""
    # Round 0: coarse 11x11 grid over [0, 1]^2
    g0 = np.linspace(0.0, 1.0, 11)
    gx1, gx2 = np.meshgrid(g0, g0, indexing="ij")
    x1_all = gx1.ravel()
    x2_all = gx2.ravel()
    y1_all, y2_all, rmse_all = _eval_bezier_pairs(t_grid, y_norm, x1_all, x2_all, lo_y, hi_y)

    # Deterministic multi-round refinement around top-K distinct centres
    schedule = [
        (4, 0.10, 7),
        (4, 0.035, 7),
        (3, 0.012, 7),
        (2, 0.004, 7),
        (2, 0.0014, 7),
        (1, 0.0005, 7),
    ]
    for top_k, half_w, n_pts in schedule:
        order = np.lexsort((x2_all, x1_all, rmse_all))
        centres: list[tuple[float, float]] = []
        for idx in order:
            cx1, cx2 = float(x1_all[idx]), float(x2_all[idx])
            if all(max(abs(cx1 - px1), abs(cx2 - px2)) > half_w * 0.25 for px1, px2 in centres):
                centres.append((cx1, cx2))
                if len(centres) >= top_k:
                    break
        px1_list: list[np.ndarray] = []
        px2_list: list[np.ndarray] = []
        for cx1, cx2 in centres:
            a1 = np.linspace(max(0.0, cx1 - half_w), min(1.0, cx1 + half_w), n_pts)
            a2 = np.linspace(max(0.0, cx2 - half_w), min(1.0, cx2 + half_w), n_pts)
            m1, m2 = np.meshgrid(a1, a2, indexing="ij")
            px1_list.append(m1.ravel())
            px2_list.append(m2.ravel())
        x1_cand = np.concatenate(px1_list)
        x2_cand = np.concatenate(px2_list)
        y1_cand, y2_cand, rmse_cand = _eval_bezier_pairs(t_grid, y_norm, x1_cand, x2_cand, lo_y, hi_y)
        x1_all = np.concatenate([x1_all, x1_cand])
        x2_all = np.concatenate([x2_all, x2_cand])
        y1_all = np.concatenate([y1_all, y1_cand])
        y2_all = np.concatenate([y2_all, y2_cand])
        rmse_all = np.concatenate([rmse_all, rmse_cand])

    best_idx = int(np.lexsort((x2_all, x1_all, rmse_all))[0])
    bx1 = round(float(np.clip(x1_all[best_idx], 0.0, 1.0)), 4)
    by1 = round(float(np.clip(y1_all[best_idx], lo_y, hi_y)), 4)
    bx2 = round(float(np.clip(x2_all[best_idx], 0.0, 1.0)), 4)
    by2 = round(float(np.clip(y2_all[best_idx], lo_y, hi_y)), 4)

    path = f"M0,0 C{_fmt_ctrl(bx1)},{_fmt_ctrl(by1)} {_fmt_ctrl(bx2)},{_fmt_ctrl(by2)} 1,1"
    fn = build_ease(path)
    pred = np.array([fn(float(k)) for k in t_grid], dtype=np.float64)
    err = y_norm - pred
    return {
        "label": BEZIER_REF_LABEL,
        "path": path,
        "params": {"x1": bx1, "y1": by1, "x2": bx2, "y2": by2},
        "rmse": round(float(np.sqrt(np.mean(err * err))), 6),
        "max_abs_err": round(float(np.max(np.abs(err))), 6),
    }


# ---------------------------------------------------------------------------
# Dynamic parser for assets/template/lib/motion/ez.js
# ---------------------------------------------------------------------------

def load_ez_candidates(ez_js_path: str = DEFAULT_EZ_JS) -> list[dict]:
    """Parse T3.EZ named easings from assets/template/lib/motion/ez.js into Python callables."""
    if not os.path.isfile(ez_js_path):
        raise FileNotFoundError(f"ez.js not found: {ez_js_path}")
    with open(ez_js_path, "r", encoding="utf-8") as fh:
        src = fh.read()

    m_tbl = re.search(r"const\s+table\s*=\s*\{(.*?)\};", src, re.S)
    if not m_tbl:
        raise RuntimeError(f"could not locate `const table = {{ ... }};` in {ez_js_path}")
    body = m_tbl.group(1)

    candidates: list[dict] = []
    by_name: dict[str, Callable[[float], float]] = {}

    entry_re = re.compile(
        r"(\w+)\s*:\s*(?:pe\(\s*['\"]([^'\"]+)['\"]\s*\)|ce\(\s*['\"][^'\"]+['\"]\s*,\s*['\"]([^'\"]+)['\"]\s*\))"
    )
    for m in entry_re.finditer(body):
        name = m.group(1)
        spec = m.group(2) if m.group(2) is not None else m.group(3)
        fn = build_ease(spec)
        by_name[name] = fn
        candidates.append({"name": name, "spec": spec, "fn": fn, "kind": "transition"})

    # Derived difference curves like `table.bump = wrap((k) => table.back(k) - table.p4out(k));`
    diff_re = re.compile(
        r"table\.(\w+)\s*=\s*wrap\(\s*\(\s*\w+\s*\)\s*=>\s*table\.(\w+)\(\s*\w+\s*\)\s*-\s*table\.(\w+)\(\s*\w+\s*\)\s*\)"
    )
    for m in diff_re.finditer(src):
        name, a_nm, b_nm = m.group(1), m.group(2), m.group(3)
        if a_nm in by_name and b_nm in by_name:
            fa, fb = by_name[a_nm], by_name[b_nm]
            fn = lambda k, _a=fa, _b=fb: _a(_clamp01(k)) - _b(_clamp01(k))
            by_name[name] = fn
            candidates.append({
                "name": name,
                "spec": f"{a_nm} - {b_nm}",
                "fn": fn,
                "kind": "impulse",
            })

    if not candidates:
        raise RuntimeError(f"parsed 0 candidate easings from {ez_js_path}")
    return candidates


# ---------------------------------------------------------------------------
# Input loaders (cam_track.py JSON or 2-column CSV)
# ---------------------------------------------------------------------------

def _is_float(s: str) -> bool:
    try:
        float(s)
        return True
    except ValueError:
        return False


def load_curve_input(path: str, channel: str = "") -> tuple[np.ndarray, np.ndarray, str]:
    if not os.path.isfile(path):
        raise FileNotFoundError(f"input curve file not found: {path}")
    with open(path, "r", encoding="utf-8-sig") as fh:
        text = fh.read().strip()
    if not text:
        raise ValueError(f"input file is empty: {path}")

    is_json = path.lower().endswith(".json") or text[0] in ("[", "{")
    if is_json:
        data = json.loads(text)
        if isinstance(data, dict) and "keys" in data and isinstance(data["keys"], list):
            data = data["keys"]
        if not isinstance(data, list) or not data or not isinstance(data[0], dict):
            raise ValueError(f"expected JSON list of {{f, x, y, s, r}} objects: {path}")
        if not channel:
            raise ValueError("--channel (e.g. x, y, s, r) is required for cam_track.py JSON input")
        frames: list[float] = []
        values: list[float] = []
        for idx, row in enumerate(data):
            if "f" not in row or channel not in row:
                raise KeyError(f"JSON row #{idx} missing 'f' or channel {channel!r}")
            frames.append(float(row["f"]))
            values.append(float(row[channel]))
        return np.array(frames, dtype=np.float64), np.array(values, dtype=np.float64), f"json:{channel}"

    # Two-column CSV (with or without header)
    frames = []
    values = []
    reader = csv.reader(text.splitlines())
    for row_idx, row in enumerate(reader):
        cols = [c.strip() for c in row if c.strip() != ""]
        if not cols or cols[0].startswith("#"):
            continue
        if len(cols) < 2:
            raise ValueError(f"CSV line {row_idx + 1} has fewer than 2 columns: {row!r}")
        if row_idx == 0 and (not _is_float(cols[0]) or not _is_float(cols[1])):
            continue  # skip header row
        frames.append(float(cols[0]))
        values.append(float(cols[1]))
    if not frames:
        raise ValueError(f"no numeric rows parsed from CSV: {path}")
    return np.array(frames, dtype=np.float64), np.array(values, dtype=np.float64), "csv"


# ---------------------------------------------------------------------------
# Curve analysis & RMSE fitting
# ---------------------------------------------------------------------------

def fit_curve(
    frames: np.ndarray,
    values: np.ndarray,
    candidates: list[dict],
    tol: float = 1e-9,
) -> dict:
    if len(frames) < 2 or len(frames) != len(values):
        raise ValueError(f"need at least 2 matching (frame, value) samples; got {len(frames)} and {len(values)}")

    order = np.argsort(frames, kind="mergesort")
    f = np.asarray(frames, dtype=np.float64)[order]
    v = np.asarray(values, dtype=np.float64)[order]

    v_start = float(v[0])
    v_end = float(v[-1])
    delta = v_end - v_start
    v_min = float(v.min())
    v_max = float(v.max())
    span = v_max - v_min

    cand_list = [{"name": c["name"], "spec": c["spec"]} for c in candidates]
    if span <= 1e-12:
        return {
            "sample_count": int(len(f)),
            "frame_from": float(f[0]),
            "frame_to": float(f[-1]),
            "start_value": v_start,
            "end_value": v_end,
            "delta": 0.0,
            "active_start_frame": float(f[0]),
            "first_change_frame": None,
            "last_change_frame": None,
            "delay_frames": 0.0,
            "duration_frames": 0.0,
            "curve_mode": "static",
            "noise": 0.0,
            "overshoot_pct": 0.0,
            "overshoot_verdict": "静止/无变化",
            "fit_verdict": "静止/无变化",
            "fit_hint": "",
            "candidates": cand_list,
            "top3": [],
            "all_fits": [],
            "references": None,
        }

    eps = max(float(tol) * span, 1e-12)
    changed_from_start = np.flatnonzero(np.abs(v - v_start) > eps)
    i_first = int(changed_from_start[0]) if len(changed_from_start) else 1
    i_start = max(0, i_first - 1)

    step_diffs = np.abs(np.diff(v))
    changed_steps = np.flatnonzero(step_diffs > eps)
    i_last = int(changed_steps[-1] + 1) if len(changed_steps) else len(f) - 1
    if i_last <= i_start:
        i_start = 0
        i_last = len(f) - 1

    active_start_f = float(f[i_start])
    first_change_f = float(f[i_first])
    last_change_f = float(f[i_last])
    delay_frames = active_start_f - float(f[0])
    duration_frames = last_change_f - active_start_f
    if duration_frames <= 0.0:
        active_start_f = float(f[0])
        last_change_f = float(f[-1])
        delay_frames = 0.0
        duration_frames = last_change_f - active_start_f

    f_act = f[i_start:i_last + 1]
    v_act = v[i_start:i_last + 1]
    t_grid = (f_act - active_start_f) / duration_frames

    is_impulse = abs(delta) <= 1e-6 * span
    if not is_impulse:
        curve_mode = "transition"
        y_norm = (v_act - v_start) / delta
        over_hi = max(0.0, float(np.max(y_norm)) - 1.0)
        over_lo = max(0.0, -float(np.min(y_norm)))
        overshoot_pct = max(over_hi, over_lo) * 100.0
    else:
        curve_mode = "impulse"
        dev = v_act - v_start
        peak_idx = int(np.argmax(np.abs(dev)))
        peak_signed = float(dev[peak_idx])
        y_norm = dev / peak_signed
        overshoot_pct = max(0.0, -float(np.min(y_norm))) * 100.0

    noise = compute_noise_floor(y_norm)
    verdict = "弹簧或 back 类" if overshoot_pct > 2.0 else "单调/无显著过冲"

    scored: list[dict] = []
    for idx, c in enumerate(candidates):
        pred = np.array([c["fn"](float(k)) for k in t_grid], dtype=np.float64)
        if is_impulse and c["kind"] == "impulse":
            p_abs = float(np.max(np.abs(pred)))
            if p_abs > 1e-12:
                pred = pred / p_abs
        err = y_norm - pred
        rmse = float(np.sqrt(np.mean(err * err)))
        max_err = float(np.max(np.abs(err)))
        scored.append({
            "_order": idx,
            "_rmse_raw": rmse,
            "name": c["name"],
            "spec": c["spec"],
            "rmse": round(rmse, 6),
            "max_abs_err": round(max_err, 6),
        })

    scored.sort(key=lambda item: (item["_rmse_raw"], item["_order"]))
    all_fits = []
    for rank, item in enumerate(scored, 1):
        all_fits.append({
            "rank": rank,
            "name": item["name"],
            "spec": item["spec"],
            "rmse": item["rmse"],
            "max_abs_err": item["max_abs_err"],
        })

    best_rmse = scored[0]["_rmse_raw"]
    best_name = scored[0]["name"]
    fit_verdict = classify_fit(best_rmse, noise)
    fit_hint = (
        ""
        if fit_verdict == "匹配"
        else f"最好的库曲线是 {best_name}；要么用上面的自定义贝塞尔，要么先查原片这段是不是匀速或分段"
    )

    # Two non-library reference curves: linear and deterministic least-squares cubic-bezier
    lin_err = y_norm - t_grid
    linear_ref = {
        "label": LINEAR_REF_LABEL,
        "rmse": round(float(np.sqrt(np.mean(lin_err * lin_err))), 6),
        "max_abs_err": round(float(np.max(np.abs(lin_err))), 6),
    }
    bezier_ref = fit_cubic_bezier(t_grid, y_norm)

    return {
        "sample_count": int(len(f)),
        "frame_from": float(f[0]),
        "frame_to": float(f[-1]),
        "start_value": round(v_start, 6),
        "end_value": round(v_end, 6),
        "delta": round(delta, 6),
        "active_start_frame": active_start_f,
        "first_change_frame": first_change_f,
        "last_change_frame": last_change_f,
        "delay_frames": delay_frames,
        "duration_frames": duration_frames,
        "curve_mode": curve_mode,
        "noise": round(noise, 6),
        "overshoot_pct": round(overshoot_pct, 3),
        "overshoot_verdict": verdict,
        "fit_verdict": fit_verdict,
        "fit_hint": fit_hint,
        "candidates": cand_list,
        "top3": all_fits[:3],
        "all_fits": all_fits,
        "references": {
            "linear": linear_ref,
            "cubic_bezier": bezier_ref,
        },
    }


def _fmt_f(val: float | None) -> str:
    if val is None:
        return "-"
    return str(int(val)) if abs(val - round(val)) < 1e-9 else f"{val:.3f}"


def print_report(res: dict, source_label: str = "") -> None:
    if source_label:
        print(f"input: {source_label} ({res['sample_count']} samples, f{_fmt_f(res['frame_from'])}..f{_fmt_f(res['frame_to'])})")
    print(f"values: start={res['start_value']} -> end={res['end_value']} (delta={res['delta']:+.6g}, mode={res['curve_mode']})")
    print(
        f"timing: delay={_fmt_f(res['delay_frames'])}f "
        f"(active_start=f{_fmt_f(res['active_start_frame'])}, first_change=f{_fmt_f(res['first_change_frame'])}, "
        f"last_change=f{_fmt_f(res['last_change_frame'])}), duration={_fmt_f(res['duration_frames'])}f"
    )
    print(f"noise: {res['noise']:.6f}")
    print(f"overshoot: {res['overshoot_pct']:.3f}% -> {res['overshoot_verdict']}")
    print(f"fit_verdict: {res['fit_verdict']}（阈值起手值，未校准）")
    print("candidates (" + str(len(res["candidates"])) + "): " + ", ".join(c["name"] for c in res["candidates"]))
    print("top 3 easings (by RMSE):")
    for row in res["top3"]:
        print(f"  #{row['rank']} {row['name']:10s}  RMSE={row['rmse']:.6f}  max_err={row['max_abs_err']:.6f}  ({row['spec']})")
    refs = res.get("references")
    if refs:
        lin = refs["linear"]
        bez = refs["cubic_bezier"]
        print("references (not library candidates):")
        print(f"  linear       RMSE={lin['rmse']:.6f}  max_err={lin['max_abs_err']:.6f}  {lin['label']}")
        print(f"  cubic-bezier RMSE={bez['rmse']:.6f}  max_err={bez['max_abs_err']:.6f}  {bez['path']}  {bez['label']}")
    if res.get("fit_hint"):
        print(res["fit_hint"])


def run_self_test() -> int:
    candidates = load_ez_candidates(DEFAULT_EZ_JS)
    cand_names = [c["name"] for c in candidates]
    by_name = {c["name"]: c["fn"] for c in candidates}

    checks: list[tuple[str, bool, object]] = []
    expected_names = ["snap", "expoOut", "p4out", "quintOut", "p3in", "expoIn", "back", "elastic", "sine", "roll", "fly", "bump"]
    checks.append(("ez.js parsed all 12 T3.EZ names", cand_names == expected_names, cand_names))

    # Cross-check key GSAP 3.15 ease formulas at k=0.25 and k=0.5
    gsap_refs = [
        ("power1.in", 0.5, 0.25),
        ("power2.out", 0.5, 0.875),
        ("power3.inOut", 0.25, 0.03125),
        ("power4.out", 0.5, 0.96875),
        ("quint.out", 0.5, 0.96875),
        ("sine.in", 0.5, 0.2928932188),
        ("sine.inOut", 0.25, 0.1464466094),
        ("expo.in", 0.5, 0.0234375),
        ("expo.out", 0.5, 0.9765625),
        ("expo.inOut", 0.25, 0.01171875),
        ("back.out(1.7)", 0.5, 1.0875),
        ("back.in(1.7)", 0.5, -0.0875),
        ("elastic.out(1,0.45)", 0.25, 1.1661157561),
    ]
    max_gsap_err = 0.0
    for spec, k_val, want in gsap_refs:
        got = build_ease(spec)(k_val)
        max_gsap_err = max(max_gsap_err, abs(got - want))
    checks.append(("GSAP 3.15 formulas match reference <= 1e-8", max_gsap_err <= 1e-8, f"{max_gsap_err:.2e}"))

    # Test recovering every distinct ez.js curve (quintOut is exact alias of p4out so p4out wins tie)
    distinct = ["snap", "expoOut", "p4out", "p3in", "expoIn", "back", "elastic", "sine", "roll", "fly", "bump"]
    for nm in distinct:
        fn = by_name[nm]
        f0, dur = 5, 24
        fs = np.arange(0, 36, dtype=np.float64)
        # Generate with leading hold (0..5) and trailing hold (29..35), plus non-trivial scale/offset
        if nm == "bump":
            vs = np.array([100.0 + 50.0 * fn((x - f0) / dur) for x in fs], dtype=np.float64)
        else:
            # Mix ascending and descending to verify direction-invariance
            scale = -80.0 if nm in ("p3in", "fly") else 120.0
            vs = np.array([20.0 + scale * fn((x - f0) / dur) for x in fs], dtype=np.float64)
        res = fit_curve(fs, vs, candidates)
        top1 = res["top3"][0]
        ok_rank = top1["name"] == nm and top1["rmse"] < 1e-6 and res["fit_verdict"] == "匹配"
        ok_time = (res["delay_frames"] == 5.0 and res["duration_frames"] == 24.0)
        if nm in ("back", "elastic", "bump"):
            ok_over = res["overshoot_pct"] > 2.0 and res["overshoot_verdict"] == "弹簧或 back 类"
        else:
            ok_over = res["overshoot_pct"] <= 2.0
        checks.append((
            f"recover {nm} as #1 (delay=5, dur=24)",
            ok_rank and ok_time and ok_over,
            (top1["name"], top1["rmse"], res["delay_frames"], res["duration_frames"], res["overshoot_pct"], res["overshoot_verdict"]),
        ))

    # Test JSON (--channel) and CSV (with & without header) loaders round-trip
    tmp = tempfile.mkdtemp(prefix="curve_fit_test_")
    try:
        json_p = os.path.join(tmp, "track.json")
        csv_hdr_p = os.path.join(tmp, "curve_hdr.csv")
        csv_nohdr_p = os.path.join(tmp, "curve_nohdr.csv")

        keys = [
            {"f": i, "x": 0.0, "y": 0.0, "s": 1.0 + 0.5 * by_name["back"](i / 20.0), "r": 0.0}
            for i in range(21)
        ]
        with open(json_p, "w", encoding="utf-8") as fh:
            json.dump(keys, fh)

        with open(csv_hdr_p, "w", encoding="utf-8", newline="") as fh:
            w = csv.writer(fh)
            w.writerow(["frame", "value"])
            for i in range(21):
                w.writerow([10 + i, 200.0 * by_name["expoOut"](i / 20.0)])

        with open(csv_nohdr_p, "w", encoding="utf-8", newline="") as fh:
            w = csv.writer(fh)
            for i in range(21):
                w.writerow([i, 50.0 + 100.0 * by_name["sine"](i / 20.0)])

        jf, jv, _ = load_curve_input(json_p, "s")
        jres = fit_curve(jf, jv, candidates)
        checks.append(("JSON --channel s recovers back", jres["top3"][0]["name"] == "back" and jres["overshoot_verdict"] == "弹簧或 back 类", jres["top3"][0]))

        cf1, cv1, _ = load_curve_input(csv_hdr_p)
        cres1 = fit_curve(cf1, cv1, candidates)
        checks.append(("CSV with header recovers expoOut", cres1["top3"][0]["name"] == "expoOut", cres1["top3"][0]))

        cf2, cv2, _ = load_curve_input(csv_nohdr_p)
        cres2 = fit_curve(cf2, cv2, candidates)
        checks.append(("CSV without header recovers sine", cres2["top3"][0]["name"] == "sine", cres2["top3"][0]))
    finally:
        shutil.rmtree(tmp, ignore_errors=True)

    # New check (17): synthetic cubic-bezier(0.3, 0.1, 0.2, 1) -> custom cubic-bezier RMSE < 0.005
    cb_fn = build_ease("cubic-bezier(0.3, 0.1, 0.2, 1)")
    cb_f = np.arange(0, 41, dtype=np.float64)
    cb_v = np.array([10.0 + 90.0 * cb_fn(k / 40.0) for k in cb_f], dtype=np.float64)
    cb_res = fit_curve(cb_f, cb_v, candidates)
    cb_ref = cb_res["references"]["cubic_bezier"]
    checks.append((
        "custom cubic-bezier fits cubic-bezier(0.3,0.1,0.2,1) RMSE < 0.005",
        cb_ref["rmse"] < 0.005,
        (cb_ref["path"], cb_ref["rmse"]),
    ))

    # New check (18): pure linear + deterministic +/-0.01 jitter -> not 匹配, linear ref RMSE beats all library candidates
    lin_f = np.arange(0, 41, dtype=np.float64)
    lin_t = lin_f / 40.0
    jitter = np.array([0.0 if i in (0, 40) else (0.01 if i % 2 == 1 else -0.01) for i in range(41)], dtype=np.float64)
    lin_v = 100.0 + 200.0 * (lin_t + jitter)
    lin_res = fit_curve(lin_f, lin_v, candidates)
    lin_ref_rmse = lin_res["references"]["linear"]["rmse"]
    lib_min_rmse = min(row["rmse"] for row in lin_res["all_fits"])
    checks.append((
        "linear +/-0.01 jitter: not 匹配 & linear ref RMSE < all library",
        lin_res["fit_verdict"] != "匹配" and lin_ref_rmse < lib_min_rmse,
        (lin_res["fit_verdict"], lin_res["noise"], lin_ref_rmse, lib_min_rmse),
    ))

    # New check (19): noise floor & non-match hint formatting
    want_hint = f"最好的库曲线是 {lin_res['top3'][0]['name']}；要么用上面的自定义贝塞尔，要么先查原片这段是不是匀速或分段"
    checks.append((
        "noise floor > 0 & non-match hint matches required wording",
        0.004 < lin_res["noise"] < 0.015 and lin_res["fit_hint"] == want_hint,
        (lin_res["noise"], lin_res["fit_hint"]),
    ))

    failed = [c for c in checks if not c[1]]
    for label, ok_flag, val in checks:
        print(f"  [{'PASS' if ok_flag else 'FAIL'}] {label}: {val}")
    if failed:
        print(f"SELF-TEST FAILED ({len(failed)} check(s))")
        return 1
    print(f"SELF-TEST PASSED (curve_fit.py, {len(checks)}/{len(checks)})")
    return 0


def main() -> int:
    _configure_stdio()
    ap = argparse.ArgumentParser(
        description=(
            "Fit a 1D motion curve (cam_track.py JSON or 2-column CSV) to named easings in ez.js,\n"
            "with noise-floor estimation, fit-quality verdict, and linear / cubic-bezier references."
        ),
        epilog=(
            "Fit-quality thresholds against library #1 RMSE (起手值，未校准):\n"
            "  rmse <= max(0.03, 1.5 * noise) -> 匹配\n"
            "  rmse <= max(0.06, 2.5 * noise) -> 近似\n"
            "  otherwise                      -> 库里没有合适的"
        ),
        formatter_class=argparse.RawDescriptionHelpFormatter,
    )
    ap.add_argument("input", nargs="?", help="Input path: cam_track.py JSON list or 2-column CSV (frame,value)")
    ap.add_argument("--channel", default="", help="Channel name for cam_track.py JSON input (x|y|s|r)")
    ap.add_argument("--ez-js", default=DEFAULT_EZ_JS, help="Path to ez.js easing table (default: skill's assets/template/lib/motion/ez.js)")
    ap.add_argument("--tol", type=float, default=1e-9, help="Relative threshold for detecting first/last changing frame (default 1e-9)")
    ap.add_argument("--out", default="", help="Optional output JSON report path")
    ap.add_argument("--self-test", action="store_true", help="Run built-in synthetic curve-fitting self-test")
    args = ap.parse_args()

    if args.self_test:
        return run_self_test()
    if not args.input:
        ap.error("an input JSON or CSV file is required unless --self-test is given")

    candidates = load_ez_candidates(args.ez_js)
    frames, values, fmt = load_curve_input(args.input, args.channel)
    res = fit_curve(frames, values, candidates, tol=args.tol)
    res["meta"] = {
        "input": args.input,
        "format": fmt,
        "ez_js": args.ez_js,
    }
    if args.out:
        out_dir = os.path.dirname(os.path.abspath(args.out))
        if out_dir:
            os.makedirs(out_dir, exist_ok=True)
        with open(args.out, "w", encoding="utf-8") as fh:
            json.dump(res, fh, ensure_ascii=False, indent=2)
    print_report(res, f"{args.input} [{fmt}]")
    return 0


if __name__ == "__main__":
    sys.exit(main())
