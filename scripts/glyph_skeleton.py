"""glyph_skeleton.py — offline font centre-line skeleton extractor for lib/motion/strokes.js (release R4).

Renders each distinct character of a TTF/OTF font with Pillow at `--px` pixels per em, binarizes it,
thins the bitmap to a 1-px medial skeleton using vectorized Zhang-Suen thinning in NumPy, traces the
skeleton graph into ordered strokes (starting at top-left-most endpoints, continuing straightest across
junctions, jumping to the nearest unvisited endpoint, breaking closed loops at their top-left point),
simplifies polylines with Ramer-Douglas-Peucker (tolerance in em), drops specks shorter than 0.03 em,
and orders strokes top-to-bottom, left-to-right.

Coordinates are in em units with y pointing down and (0, 0) at the glyph's left baseline, matching
HTML5 Canvas 2D `fillText(ch, x, y)` with `textBaseline = 'alphabetic'`.

Usage:
  python -X utf8 scripts/glyph_skeleton.py --font <ttf/otf> --text "…" --out glyphs.json [--px 256] [--simplify 0.006]
  python -X utf8 scripts/glyph_skeleton.py --font <ttf/otf> --text-file words.txt --out glyphs.json

House tooling, 2026-11-28; written from the behaviour described in the spec, no lifted source.
Tests: assets/examples/motion/test_glyph_skeleton.py.
"""
from __future__ import annotations

import argparse
import json
import math
import os
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw, ImageFont

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def zhang_suen_thin(binary: np.ndarray) -> np.ndarray:
    """Thin a 2D binary array (foreground > 0) to a 1-px skeleton via vectorized Zhang-Suen (1984)."""
    arr = np.pad((binary > 0).astype(np.uint8), 1, mode="constant", constant_values=0)
    while True:
        p1 = arr[1:-1, 1:-1]
        p2 = arr[:-2, 1:-1]
        p3 = arr[:-2, 2:]
        p4 = arr[1:-1, 2:]
        p5 = arr[2:, 2:]
        p6 = arr[2:, 1:-1]
        p7 = arr[2:, :-2]
        p8 = arr[1:-1, :-2]
        p9 = arr[:-2, :-2]

        b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9
        a = (
            ((p2 == 0) & (p3 == 1)).astype(np.uint8)
            + ((p3 == 0) & (p4 == 1)).astype(np.uint8)
            + ((p4 == 0) & (p5 == 1)).astype(np.uint8)
            + ((p5 == 0) & (p6 == 1)).astype(np.uint8)
            + ((p6 == 0) & (p7 == 1)).astype(np.uint8)
            + ((p7 == 0) & (p8 == 1)).astype(np.uint8)
            + ((p8 == 0) & (p9 == 1)).astype(np.uint8)
            + ((p9 == 0) & (p2 == 1)).astype(np.uint8)
        )
        m1 = (p1 == 1) & (b >= 2) & (b <= 6) & (a == 1) & ((p2 * p4 * p6) == 0) & ((p4 * p6 * p8) == 0)
        c1 = bool(np.any(m1))
        if c1:
            arr[1:-1, 1:-1][m1] = 0

        p1 = arr[1:-1, 1:-1]
        p2 = arr[:-2, 1:-1]
        p3 = arr[:-2, 2:]
        p4 = arr[1:-1, 2:]
        p5 = arr[2:, 2:]
        p6 = arr[2:, 1:-1]
        p7 = arr[2:, :-2]
        p8 = arr[1:-1, :-2]
        p9 = arr[:-2, :-2]

        b = p2 + p3 + p4 + p5 + p6 + p7 + p8 + p9
        a = (
            ((p2 == 0) & (p3 == 1)).astype(np.uint8)
            + ((p3 == 0) & (p4 == 1)).astype(np.uint8)
            + ((p4 == 0) & (p5 == 1)).astype(np.uint8)
            + ((p5 == 0) & (p6 == 1)).astype(np.uint8)
            + ((p6 == 0) & (p7 == 1)).astype(np.uint8)
            + ((p7 == 0) & (p8 == 1)).astype(np.uint8)
            + ((p8 == 0) & (p9 == 1)).astype(np.uint8)
            + ((p9 == 0) & (p2 == 1)).astype(np.uint8)
        )
        m2 = (p1 == 1) & (b >= 2) & (b <= 6) & (a == 1) & ((p2 * p4 * p8) == 0) & ((p2 * p6 * p8) == 0)
        c2 = bool(np.any(m2))
        if c2:
            arr[1:-1, 1:-1][m2] = 0

        if not c1 and not c2:
            break
    return arr[1:-1, 1:-1].copy()


def _build_skeleton_graph(skel: np.ndarray) -> tuple[dict[tuple[int, int], list[tuple[int, int]]], set[tuple[tuple[int, int], tuple[int, int]]]]:
    """Build an m-connected pixel graph (4-neighbours, plus diagonals only when no shared 4-neighbour is on)."""
    ys, xs = np.nonzero(skel)
    nodes = set(zip(ys.tolist(), xs.tolist()))
    adj: dict[tuple[int, int], list[tuple[int, int]]] = {p: [] for p in nodes}
    edges: set[tuple[tuple[int, int], tuple[int, int]]] = set()

    for r, c in nodes:
        for dr, dc in ((-1, 0), (0, 1), (1, 0), (0, -1)):
            q = (r + dr, c + dc)
            if q in nodes:
                e = ( (r, c), q ) if (r, c) < q else ( q, (r, c) )
                if e not in edges:
                    edges.add(e)
                    adj[(r, c)].append(q)
                    adj[q].append((r, c))
        for dr, dc in ((-1, -1), (-1, 1), (1, -1), (1, 1)):
            q = (r + dr, c + dc)
            if q in nodes and (r + dr, c) not in nodes and (r, c + dc) not in nodes:
                e = ( (r, c), q ) if (r, c) < q else ( q, (r, c) )
                if e not in edges:
                    edges.add(e)
                    adj[(r, c)].append(q)
                    adj[q].append((r, c))
    return adj, edges


def _edge_key(a: tuple[int, int], b: tuple[int, int]) -> tuple[tuple[int, int], tuple[int, int]]:
    return (a, b) if a < b else (b, a)


def _branch_dir(
    start: tuple[int, int],
    first_step: tuple[int, int],
    adj: dict[tuple[int, int], list[tuple[int, int]]],
    lookahead: int = 4,
) -> tuple[float, float]:
    """Follow a skeleton branch up to `lookahead` pixels to estimate a smooth unit tangent (dx, dy)."""
    prev, cur = start, first_step
    for _ in range(lookahead - 1):
        nxts = [n for n in adj[cur] if n != prev]
        if len(nxts) != 1:
            break
        prev, cur = cur, nxts[0]
    dy = float(cur[0] - start[0])
    dx = float(cur[1] - start[1])
    norm = math.hypot(dx, dy) or 1.0
    return dx / norm, dy / norm


def trace_skeleton(skel: np.ndarray) -> list[list[tuple[float, float]]]:
    """Trace a thinned 1-px skeleton into polylines of (x_col, y_row) points.

    - Starts at endpoints (degree 1), top-left-most first;
    - At junctions (degree >= 3) continues in the straightest direction;
    - Jumps to the nearest unvisited endpoint when a stroke ends;
    - Breaks pure loops at their top-left point (min r + c, then r, then c).
    """
    adj, all_edges = _build_skeleton_graph(skel)
    if not adj:
        return []
    if not all_edges:
        # Isolated single-pixel dots
        return [[(float(c), float(r)), (float(c), float(r))] for r, c in sorted(adj.keys())]

    unused = set(all_edges)
    deg = {p: len(ns) for p, ns in adj.items()}

    def has_unused(p: tuple[int, int]) -> bool:
        return any(_edge_key(p, q) in unused for q in adj[p])

    def tl_key(p: tuple[int, int]) -> tuple[int, int, int]:
        return (p[0] + p[1], p[0], p[1])

    strokes: list[list[tuple[float, float]]] = []
    last_end: tuple[int, int] | None = None

    while unused:
        endpoints = [p for p, d in deg.items() if d == 1 and has_unused(p)]
        if endpoints:
            if last_end is None:
                start = min(endpoints, key=tl_key)
            else:
                start = min(endpoints, key=lambda p: (math.hypot(p[0] - last_end[0], p[1] - last_end[1]), tl_key(p)))
        else:
            junctions = [p for p, d in deg.items() if d >= 3 and has_unused(p)]
            if junctions:
                if last_end is None:
                    start = min(junctions, key=tl_key)
                else:
                    start = min(junctions, key=lambda p: (math.hypot(p[0] - last_end[0], p[1] - last_end[1]), tl_key(p)))
            else:
                loop_nodes = [p for p in adj if has_unused(p)]
                start = min(loop_nodes, key=tl_key)

        # Pick initial outgoing edge: prefer writer-natural right/down direction
        first_cands = [q for q in adj[start] if _edge_key(start, q) in unused]
        first_cands.sort(key=lambda q: (-(q[0] - start[0] + q[1] - start[1]), q[0], q[1]))
        nxt = first_cands[0]
        unused.remove(_edge_key(start, nxt))
        path = [start, nxt]

        while True:
            cur = path[-1]
            if cur == path[0] and len(path) > 2:
                # Closed loop completed back at its top-left break point
                break
            cands = [q for q in adj[cur] if _edge_key(cur, q) in unused]
            if not cands:
                break
            if deg[cur] == 2 and len(cands) == 1:
                q = cands[0]
                unused.remove(_edge_key(cur, q))
                path.append(q)
                continue

            # Junction (deg >= 3) or multi-choice: pick straightest continuation
            anchor = path[max(0, len(path) - 5)]
            in_dx = float(cur[1] - anchor[1])
            in_dy = float(cur[0] - anchor[0])
            in_len = math.hypot(in_dx, in_dy) or 1.0
            in_ux, in_uy = in_dx / in_len, in_dy / in_len

            best_q = None
            best_cos = -2.0
            for q in cands:
                oux, ouy = _branch_dir(cur, q, adj)
                cos_val = in_ux * oux + in_uy * ouy
                if cos_val > best_cos:
                    best_cos = cos_val
                    best_q = q

            # Continue across the junction only if reasonably aligned (< ~68 deg turn);
            # sharp T-stem arrivals terminate cleanly at the bar intersection.
            if best_q is not None and best_cos >= 0.38:
                unused.remove(_edge_key(cur, best_q))
                path.append(best_q)
            else:
                break

        last_end = path[-1]
        strokes.append([(float(c), float(r)) for r, c in path])

    return strokes


def rdp(points: list[tuple[float, float]], epsilon: float) -> list[tuple[float, float]]:
    """Ramer-Douglas-Peucker polyline simplification; preserves closed loops by splitting at farthest vertex."""
    n = len(points)
    if n <= 2 or epsilon <= 0:
        return list(points)

    # Closed loop: split at the point farthest from points[0], simplify both arcs, and rejoin
    if n >= 4 and math.hypot(points[0][0] - points[-1][0], points[0][1] - points[-1][1]) <= 1e-9:
        x0, y0 = points[0]
        far_i = max(range(1, n - 1), key=lambda i: math.hypot(points[i][0] - x0, points[i][1] - y0))
        if math.hypot(points[far_i][0] - x0, points[far_i][1] - y0) > epsilon:
            left = rdp(points[: far_i + 1], epsilon)
            right = rdp(points[far_i:], epsilon)
            return left[:-1] + right

    def _rdp_open(pts: list[tuple[float, float]]) -> list[tuple[float, float]]:
        if len(pts) <= 2:
            return list(pts)
        ax, ay = pts[0]
        bx, by = pts[-1]
        dx, dy = bx - ax, by - ay
        seg_len2 = dx * dx + dy * dy
        max_d = -1.0
        idx = 0
        for i in range(1, len(pts) - 1):
            px, py = pts[i]
            if seg_len2 <= 1e-18:
                d = math.hypot(px - ax, py - ay)
            else:
                t = max(0.0, min(1.0, ((px - ax) * dx + (py - ay) * dy) / seg_len2))
                proj_x, proj_y = ax + t * dx, ay + t * dy
                d = math.hypot(px - proj_x, py - proj_y)
            if d > max_d:
                max_d = d
                idx = i
        if max_d > epsilon:
            left = _rdp_open(pts[: idx + 1])
            right = _rdp_open(pts[idx:])
            return left[:-1] + right
        return [pts[0], pts[-1]]

    return _rdp_open(points)


def polyline_length(pts: list[tuple[float, float]] | list[list[float]]) -> float:
    return sum(math.hypot(pts[i + 1][0] - pts[i][0], pts[i + 1][1] - pts[i][1]) for i in range(len(pts) - 1))


def order_strokes_writer(strokes: list[list[list[float]]]) -> list[list[list[float]]]:
    """Orient non-loop strokes from top-left toward bottom-right and order strokes top-to-bottom, left-to-right."""
    oriented: list[list[list[float]]] = []
    for s in strokes:
        pts = [list(p) for p in s]
        is_loop = len(pts) >= 3 and math.hypot(pts[0][0] - pts[-1][0], pts[0][1] - pts[-1][1]) <= 0.02
        if not is_loop:
            score_start = pts[0][1] + 0.65 * pts[0][0]
            score_end = pts[-1][1] + 0.65 * pts[-1][0]
            if score_end + 0.03 < score_start:
                pts.reverse()
        oriented.append(pts)

    # Quantize vertical start into ~0.12 em rows so side-by-side strokes at similar height go left-to-right
    oriented.sort(key=lambda s: (round(s[0][1] / 0.12), s[0][0], s[0][1]))
    return oriented


def _extend_stroke_tips(
    pts_px: list[tuple[float, float]], mask: np.ndarray, max_ext: float
) -> list[tuple[float, float]]:
    """Extend open stroke endpoints halfway toward the glyph contour so Zhang-Suen end-erosion is recovered."""
    if len(pts_px) < 2 or max_ext <= 0:
        return pts_px
    if math.hypot(pts_px[0][0] - pts_px[-1][0], pts_px[0][1] - pts_px[-1][1]) <= 1.5:
        return pts_px
    h, w = mask.shape
    out = list(pts_px)

    for end_idx, ref_idx in ((0, min(3, len(out) - 1)), (-1, max(0, len(out) - 4))):
        ex, ey = out[end_idx]
        rx, ry = out[ref_idx]
        dx, dy = ex - rx, ey - ry
        L = math.hypot(dx, dy)
        if L < 1e-6:
            continue
        ux, uy = dx / L, dy / L
        reach = 0.0
        step = 0.5
        d = step
        while d <= max_ext:
            cx, cy = int(round(ex + ux * d)), int(round(ey + uy * d))
            if 0 <= cy < h and 0 <= cx < w and mask[cy, cx]:
                reach = d
                d += step
            else:
                break
        if reach > 1.0:
            # Stop half a cap-radius inside the contour edge so a round nib never pokes past the glyph outline
            ext = max(0.0, reach * 0.55)
            if ext > 0.5:
                out[end_idx] = (ex + ux * ext, ey + uy * ext)
    return out


def extract_glyph(
    font: ImageFont.FreeTypeFont, ch: str, px: int = 256, simplify: float = 0.006, min_len: float = 0.03
) -> dict:
    adv_px = float(font.getlength(ch))
    adv_em = round(adv_px / px, 5)
    if not ch.strip():
        return {"adv": adv_em, "strokes": [], "len": 0.0}

    pad = int(round(px * 0.6))
    ox = pad
    oy = int(round(px * 1.35))
    W = max(int(math.ceil(adv_px)) + pad * 2, px * 2)
    H = int(round(px * 2.2))

    im = Image.new("L", (W, H), 0)
    dr = ImageDraw.Draw(im)
    dr.text((ox, oy), ch, fill=255, font=font, anchor="ls")
    arr = np.asarray(im, dtype=np.uint8)
    mask = arr >= 112
    if not np.any(mask):
        return {"adv": adv_em, "strokes": [], "len": 0.0}

    # Crop tight bounding box (+2 px border) so Zhang-Suen runs only on the active glyph area
    ys, xs = np.nonzero(mask)
    r0, r1 = max(0, int(ys.min()) - 2), min(H, int(ys.max()) + 3)
    c0, c1 = max(0, int(xs.min()) - 2), min(W, int(xs.max()) + 3)
    sub_mask = mask[r0:r1, c0:c1]

    skel = zhang_suen_thin(sub_mask)
    raw_strokes = trace_skeleton(skel)

    # Estimate max local half-thickness in px (upper bound for endpoint recovery & mask nib sizing)
    fg_area = float(np.count_nonzero(sub_mask))
    skel_px = max(1.0, float(np.count_nonzero(skel)))
    est_width_em = min(0.28, max(0.04, (fg_area / skel_px) / px))

    em_strokes: list[list[list[float]]] = []
    for s_px in raw_strokes:
        ext_px = _extend_stroke_tips(s_px, sub_mask, max_ext=px * 0.14)
        pts_em = [((x + c0 - ox) / px, (y + r0 - oy) / px) for x, y in ext_px]
        simp = rdp(pts_em, simplify)
        slen = polyline_length(simp)
        if slen >= min_len:
            em_strokes.append([[round(x, 5), round(y, 5)] for x, y in simp])

    ordered = order_strokes_writer(em_strokes)
    total_len = round(sum(polyline_length(s) for s in ordered), 5)
    return {
        "adv": adv_em,
        "strokes": ordered,
        "len": total_len,
        "nib": round(est_width_em * 1.45, 4),
    }


def build_font_skeletons(
    font_path: str, text: str, px: int = 256, simplify: float = 0.006, verbose: bool = True
) -> dict:
    if not os.path.exists(font_path):
        raise FileNotFoundError(f"Font file not found: {font_path}")
    font = ImageFont.truetype(font_path, size=px)
    fam, style = font.getname()
    font_name = " ".join(x for x in (fam, style) if x and x.lower() != "regular") or fam or Path(font_path).stem

    seen: set[str] = set()
    chars: list[str] = []
    for ch in text:
        if ch in ("\r", "\n", "\t"):
            continue
        if ch not in seen:
            seen.add(ch)
            chars.append(ch)

    glyphs: dict[str, dict] = {}
    for ch in chars:
        g = extract_glyph(font, ch, px=px, simplify=simplify)
        glyphs[ch] = g
        if verbose:
            print(f"  '{ch}' (U+{ord(ch):04X}): {len(g['strokes']):2d} stroke(s), len={g['len']:.3f} em, adv={g['adv']:.3f} em")

    return {"font": font_name, "px": px, "glyphs": glyphs}


def main(argv: list[str] | None = None) -> int:
    ap = argparse.ArgumentParser(description="Extract centre-line glyph skeletons from a TTF/OTF font into JSON")
    ap.add_argument("--font", required=True, help="Path to TTF or OTF font file")
    grp = ap.add_mutually_exclusive_group(required=True)
    grp.add_argument("--text", help="Characters/words to extract")
    grp.add_argument("--text-file", help="UTF-8 file containing text to extract")
    ap.add_argument("--out", required=True, help="Output JSON file path")
    ap.add_argument("--px", type=int, default=256, help="Rasterization pixels per em (default: 256)")
    ap.add_argument("--simplify", type=float, default=0.006, help="RDP tolerance in em (default: 0.006)")
    args = ap.parse_args(argv)

    if args.px < 32:
        sys.exit("--px must be >= 32")
    if args.simplify < 0:
        sys.exit("--simplify must be >= 0")

    text = args.text if args.text is not None else Path(args.text_file).read_text(encoding="utf-8")
    data = build_font_skeletons(args.font, text, px=args.px, simplify=args.simplify, verbose=True)
    out_p = Path(args.out)
    out_p.parent.mkdir(parents=True, exist_ok=True)
    out_p.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
    print(f"wrote {len(data['glyphs'])} glyph(s) for '{data['font']}' -> {out_p}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
