"""Unit tests for scripts/glyph_skeleton.py: Zhang-Suen thinning, junction-aware tracing, and RDP."""
import importlib.util
import math
import os
import sys
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
SKILL = HERE.parents[2]
MOD_PATH = SKILL / "scripts" / "glyph_skeleton.py"

spec = importlib.util.spec_from_file_location("glyph_skeleton", str(MOD_PATH))
assert spec and spec.loader
GS = importlib.util.module_from_spec(spec)
spec.loader.exec_module(GS)


def _graph_stats(skel: np.ndarray):
    adj, edges = GS._build_skeleton_graph(skel)
    degs = [len(v) for v in adj.values()]
    endpoints = sum(1 for d in degs if d == 1)
    junctions = sum(1 for d in degs if d >= 3)
    # Connected components via BFS
    unvisited = set(adj.keys())
    comps = 0
    while unvisited:
        comps += 1
        q = [unvisited.pop()]
        while q:
            u = q.pop()
            for v in adj[u]:
                if v in unvisited:
                    unvisited.remove(v)
                    q.append(v)
    return {"nodes": len(adj), "edges": len(edges), "endpoints": endpoints, "junctions": junctions, "comps": comps}


def test_thick_bar():
    img = np.zeros((80, 160), dtype=np.uint8)
    img[32:48, 20:140] = 1  # 16 px thick horizontal bar
    skel = GS.zhang_suen_thin(img)
    st = _graph_stats(skel)
    assert st["comps"] == 1 and st["endpoints"] == 2 and st["junctions"] == 0, f"bar stats: {st}"
    strokes = GS.trace_skeleton(skel)
    assert len(strokes) == 1, f"expected 1 stroke for bar, got {len(strokes)}"
    simp = GS.rdp(strokes[0], 1.5)
    assert len(simp) == 2, f"bar should simplify to 2 points, got {len(simp)}"
    print("ok   thick bar -> single 1-px line, 2 endpoints, simplifies to 2 points")


def test_ring():
    im = Image.new("L", (160, 160), 0)
    dr = ImageDraw.Draw(im)
    dr.ellipse([24, 24, 136, 136], fill=255)
    dr.ellipse([44, 44, 116, 116], fill=0)  # 20 px thick ring
    skel = GS.zhang_suen_thin(np.asarray(im) > 127)
    st = _graph_stats(skel)
    assert st["comps"] == 1 and st["endpoints"] == 0 and st["junctions"] == 0, f"ring stats: {st}"
    # Euler characteristic for single cycle: edges == nodes
    assert st["edges"] == st["nodes"], f"ring must be a single cycle: {st}"
    strokes = GS.trace_skeleton(skel)
    assert len(strokes) == 1, f"ring should trace as 1 closed loop, got {len(strokes)}"
    p0, p1 = strokes[0][0], strokes[0][-1]
    assert math.hypot(p0[0] - p1[0], p0[1] - p1[1]) <= 1e-6, "ring stroke must close back on its start"
    simp = GS.rdp(strokes[0], 2.0)
    assert len(simp) >= 8 and math.hypot(simp[0][0] - simp[-1][0], simp[0][1] - simp[-1][1]) <= 1e-6
    print("ok   thick ring -> closed 1-px loop (0 endpoints, V==E), traced & simplified cleanly")


def test_L_and_T():
    # Thick L: vertical leg + bottom horizontal foot
    L = np.zeros((140, 140), dtype=np.uint8)
    L[20:120, 24:40] = 1
    L[104:120, 24:120] = 1
    skel_L = GS.zhang_suen_thin(L)
    st_L = _graph_stats(skel_L)
    assert st_L["comps"] == 1 and st_L["endpoints"] == 2, f"L stats: {st_L}"
    strokes_L = GS.trace_skeleton(skel_L)
    assert len(strokes_L) == 1, f"L should stay connected as 1 bent stroke, got {len(strokes_L)}"
    simp_L = GS.rdp(strokes_L[0], 2.5)
    assert len(simp_L) == 3, f"L should simplify to 3 corner/end points, got {len(simp_L)}"

    # Thick T: top horizontal cap + vertical central stem
    T = np.zeros((140, 140), dtype=np.uint8)
    T[20:36, 20:120] = 1
    T[20:120, 62:78] = 1
    skel_T = GS.zhang_suen_thin(T)
    st_T = _graph_stats(skel_T)
    assert st_T["comps"] == 1 and st_T["endpoints"] == 3 and st_T["junctions"] >= 1, f"T stats: {st_T}"
    strokes_T = GS.trace_skeleton(skel_T)
    assert len(strokes_T) == 2, f"T should trace into 2 strokes (top bar + stem), got {len(strokes_T)}"
    print("ok   thick L and thick T -> connected skeletons, T keeps 3-way junction & traces into 2 strokes")


def test_rdp():
    # Collinear points collapse to 2 endpoints; a sharp peak > epsilon is preserved
    line_pts = [(float(i), float(i) * 0.5) for i in range(25)]
    assert GS.rdp(line_pts, 0.01) == [line_pts[0], line_pts[-1]]
    hat_pts = [(0.0, 0.0), (0.5, 0.26), (1.0, 0.5), (1.5, 0.24), (2.0, 0.0)]
    out_hi = GS.rdp(hat_pts, 0.05)
    assert out_hi == [(0.0, 0.0), (1.0, 0.5), (2.0, 0.0)], f"got {out_hi}"
    out_lo = GS.rdp(hat_pts, 0.6)
    assert out_lo == [(0.0, 0.0), (2.0, 0.0)]
    print("ok   RDP simplification preserves peaks > tol and collapses collinear runs")


def test_font_cjk_and_latin():
    font_path = SKILL / "assets" / "fonts" / "lxgw-marker-gothic" / "LXGWMarkerGothic-Regular.ttf"
    if not font_path.exists():
        print(f"skip font check (bundled font absent: {font_path.relative_to(SKILL)})")
        return
    data = GS.build_font_skeletons(str(font_path), "光NEON ", px=192, simplify=0.006, verbose=False)
    assert set(data["glyphs"].keys()) == {"光", "N", "E", "O", " "}
    assert data["glyphs"][" "]["strokes"] == [] and data["glyphs"][" "]["adv"] > 0
    for ch in ("光", "N", "E", "O"):
        g = data["glyphs"][ch]
        assert len(g["strokes"]) >= 1 and g["len"] > 0.5 and g["adv"] > 0.2
    print("ok   font extraction (LXGW Marker Gothic CJK + Latin) produces valid baseline-anchored em strokes")


def main() -> int:
    print("# test_glyph_skeleton.py")
    test_thick_bar()
    test_ring()
    test_L_and_T()
    test_rdp()
    test_font_cjk_and_latin()
    print("# test_glyph_skeleton.py: 5 passed, 0 failed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
