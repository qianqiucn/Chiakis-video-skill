"""pasteback.py — pixel-aligned clean plate & surgical edit composite.

Takes an edited image ONLY inside a feathered mask and preserves every pixel outside the mask
from the original plate. Because alignment stays locked to the original, overlays, occlusion masks,
and Blender 2.5D relief camera rigs keep working without shifting shot timing.

Usage:
  python -X utf8 scripts/vision/pasteback.py <original.png> <edit.png> <mask> <out.png>
        [--grow 7] [--feather 10] [--region x0,y0,x1,y1 ...] [--min-area 400] [--align] [--lf 40]
  python -X utf8 scripts/vision/pasteback.py --self-test

Mask modes:
  <mask.png>             grayscale mask file (white = take from edit, e.g. part_cutout.py --mask)
  diff / diff:<thresh>   auto-mask where edit differs from original (default thresh 24 after 2px blur)
  box                    fill the --region x0,y0,x1,y1 boxes directly (use --grow 0 --feather 8)
  ellipse                fill ellipses inscribed in the --region boxes (ideal for eyes/mouths)

Alignment & colour matching:
  --align     register edit onto original via SIFT (outside --region) + RANSAC similarity transform;
              prints matched inliers, scale, and pixel shift so drift is caught before compositing.
  --lf SIGMA  match edit's low-frequency colour/exposure to original (Gaussian sigma px, e.g. 40)
              so seam brightness/hue shifts vanish while crisp local marks stay intact.
"""
from __future__ import annotations

import argparse
import os
import shutil
import subprocess
import sys
import tempfile

import numpy as np
from PIL import Image, ImageChops, ImageDraw, ImageFilter

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass


def run_self_test() -> int:
    rng = np.random.default_rng(7)
    ow, oh = 960, 720  # 4:3 = 1.3333
    canvas = Image.new("RGB", (ow, oh), (38, 38, 38))
    dr = ImageDraw.Draw(canvas)
    for _ in range(320):
        cx = int(rng.integers(40, ow - 40))
        cy = int(rng.integers(40, oh - 40))
        rad = int(rng.integers(8, 36))
        col = tuple(int(x) for x in rng.integers(70, 245, size=3))
        if rng.random() < 0.5:
            dr.ellipse([cx - rad, cy - rad, cx + rad, cy + rad], fill=col)
        else:
            dr.rectangle([cx - rad, cy - rad, cx + rad, cy + rad], outline=col, width=2)
    orig = canvas.filter(ImageFilter.GaussianBlur(0.6))

    full_edit = orig.copy()
    edr = ImageDraw.Draw(full_edit)
    edr.rectangle([430, 310, 510, 390], fill=(235, 65, 50))
    edr.ellipse([448, 328, 492, 372], fill=(250, 225, 70))

    # Crop 800x450 (16:9 = 1.7778, +33.3% aspect difference vs 4:3) and scale to 1280x720
    edit_16x9 = full_edit.crop((80, 120, 880, 570)).resize((1280, 720), Image.BICUBIC)
    # Same-aspect 4:3 half-res copy
    edit_4x3 = full_edit.resize((480, 360), Image.BICUBIC)

    tmp = tempfile.mkdtemp(prefix="pasteback_test_")
    try:
        orig_p = os.path.join(tmp, "orig.png")
        fe_p = os.path.join(tmp, "full_edit.png")
        e16_p = os.path.join(tmp, "edit_16x9.png")
        e43_p = os.path.join(tmp, "edit_4x3.png")
        gt_p = os.path.join(tmp, "gt.png")
        out_bad = os.path.join(tmp, "out_bad.png")
        out_same_ar = os.path.join(tmp, "out_same_ar.png")
        out_aligned = os.path.join(tmp, "out_aligned.png")

        orig.save(orig_p)
        full_edit.save(fe_p)
        edit_16x9.save(e16_p)
        edit_4x3.save(e43_p)

        py_cmd = [sys.executable] + (["-I"] if sys.flags.isolated else ["-X", "utf8"]) + [os.path.abspath(__file__)]
        base_flags = ["box", "--region", "420,300,520,400", "--grow", "0", "--feather", "6"]

        def run_sub(extra: list[str]):
            return subprocess.run(py_cmd + extra, capture_output=True, text=True, encoding="utf-8", errors="replace")

        # Ground truth from uncropped full_edit
        r_gt = run_sub([orig_p, fe_p, "box", gt_p, "--region", "420,300,520,400", "--grow", "0", "--feather", "6"])
        assert r_gt.returncode == 0, f"ground truth run failed: {r_gt.stderr}"
        gt_arr = np.asarray(Image.open(gt_p).convert("RGB"), dtype=np.float32)

        # 1) Mismatched aspect ratio WITHOUT --align must fail loudly
        r_no = run_sub([orig_p, e16_p, "box", out_bad, "--region", "420,300,520,400"])
        err_no = ((r_no.stdout or "") + "\n" + (r_no.stderr or "")).strip()

        # 2) Same aspect ratio WITHOUT --align still scales cleanly
        r_same = run_sub([orig_p, e43_p, base_flags[0], out_same_ar] + base_flags[1:])

        # 3) Mismatched aspect ratio WITH --align registers without pre-squashing
        r_al = run_sub([orig_p, e16_p, base_flags[0], out_aligned] + base_flags[1:] + ["--align"])
        roi_mae = 999.0
        full_mae = 999.0
        if r_al.returncode == 0 and os.path.exists(out_aligned):
            al_arr = np.asarray(Image.open(out_aligned).convert("RGB"), dtype=np.float32)
            roi_mae = float(np.abs(al_arr[300:400, 420:520] - gt_arr[300:400, 420:520]).mean())
            full_mae = float(np.abs(al_arr - gt_arr).mean())

        checks = [
            ("aspect mismatch without --align exits non-zero", r_no.returncode != 0 and "--align" in err_no, (r_no.returncode, err_no[:120])),
            ("matching aspect without --align exits 0", r_same.returncode == 0, r_same.returncode),
            ("--align on cropped 16:9 edit onto 4:3 orig exits 0", r_al.returncode == 0, r_al.stdout.strip().splitlines()[:1]),
            ("aligned ROI MAE < 2.5 / 255", roi_mae < 2.5, round(roi_mae, 3)),
            ("aligned full-frame MAE < 0.15 / 255", full_mae < 0.15, round(full_mae, 4)),
        ]
        failed = [c for c in checks if not c[1]]
        for label, ok_flag, val in checks:
            print(f"  [{'PASS' if ok_flag else 'FAIL'}] {label}: {val}")
        if failed:
            print(f"SELF-TEST FAILED ({len(failed)} check(s))")
            return 1
        print("SELF-TEST PASSED (pasteback.py)")
        return 0
    finally:
        shutil.rmtree(tmp, ignore_errors=True)


def main() -> int:
    ap = argparse.ArgumentParser(description="Pixel-aligned clean plate & surgical edit composite")
    ap.add_argument("orig", nargs="?", help="Original reference image")
    ap.add_argument("edit", nargs="?", help="Edited image to composite inside mask")
    ap.add_argument("mask", nargs="?", help="Mask image path, or 'diff' / 'diff:<thresh>' / 'box' / 'ellipse'")
    ap.add_argument("out", nargs="?", help="Output PNG path (also writes <out>_mask.png)")
    ap.add_argument("--grow", type=int, default=7, help="Dilate mask in px (default 7)")
    ap.add_argument("--feather", type=float, default=10.0, help="Feather mask edge in px (default 10)")
    ap.add_argument("--region", action="append", default=[], help="x0,y0,x1,y1 in original pixels (repeatable)")
    ap.add_argument("--min-area", type=int, default=400, help="Drop diff specks smaller than this area in px")
    ap.add_argument("--align", action="store_true", help="Register edit onto original via SIFT + RANSAC")
    ap.add_argument("--lf", type=float, default=0.0, help="Match edit low-frequency colour to original (sigma px, e.g. 40)")
    ap.add_argument("--self-test", action="store_true", help="Run built-in aspect-ratio & SIFT alignment self-test")
    a = ap.parse_args()

    if a.self_test:
        return run_self_test()
    if not (a.orig and a.edit and a.mask and a.out):
        ap.error("the following arguments are required: orig, edit, mask, out")

    o = Image.open(a.orig).convert("RGB")
    e = Image.open(a.edit).convert("RGB")
    ow, oh = o.size
    ew, eh = e.size
    ar_o = ow / float(oh)
    ar_e = ew / float(eh)
    ar_diff = abs(ar_e - ar_o) / ar_o

    if not a.align:
        if ar_diff > 0.01:
            sys.exit(
                f"aspect ratio mismatch: orig {ow}x{oh} ({ar_o:.4f}) vs edit {ew}x{eh} ({ar_e:.4f}, "
                f"diff {ar_diff:.1%} > 1.0%) — pass --align or crop edit to the same aspect ratio first"
            )
        if e.size != o.size:
            e = e.resize(o.size, Image.LANCZOS)

    def region_boxes():
        for r in a.region:
            x0, y0, x1, y1 = [int(float(v)) for v in r.split(",")]
            yield max(0, x0), max(0, y0), x1, y1

    def align_img(orig_img: Image.Image, edit_img: Image.Image):
        try:
            import cv2
        except ImportError:
            return None, "opencv-python not installed (`pip install opencv-python`)"
        g1 = cv2.cvtColor(np.asarray(orig_img), cv2.COLOR_RGB2GRAY)
        g2 = cv2.cvtColor(np.asarray(edit_img), cv2.COLOR_RGB2GRAY)
        feat = np.full(g1.shape, 255, np.uint8)
        for x0, y0, x1, y1 in region_boxes():
            feat[y0:y1, x0:x1] = 0
        sift = cv2.SIFT_create(8000)
        k1, d1 = sift.detectAndCompute(g1, feat)
        k2, d2 = sift.detectAndCompute(g2, feat)
        if d1 is None or d2 is None:
            return None, "no feature points"
        good = [
            p[0]
            for p in cv2.BFMatcher().knnMatch(d2, d1, k=2)
            if len(p) == 2 and p[0].distance < 0.7 * p[1].distance
        ]
        if len(good) < 12:
            return None, f"only {len(good)} matching points"
        p2 = np.float32([k2[x.queryIdx].pt for x in good])
        p1 = np.float32([k1[x.trainIdx].pt for x in good])
        M, inl = cv2.estimateAffinePartial2D(p2, p1, method=cv2.RANSAC, ransacReprojThreshold=1.5)
        if M is None:
            return None, "no transform"
        print(
            f"align: {len(good)} matches, {int(inl.sum())} inliers, "
            f"scale {np.hypot(M[0, 0], M[1, 0]):.4f}, shift {M[0, 2]:+.1f},{M[1, 2]:+.1f} px"
        )
        warped = cv2.warpAffine(
            np.asarray(edit_img), M, orig_img.size, flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE
        )
        return Image.fromarray(warped), ""

    if a.align:
        warped, why = align_img(o, e)
        if warped is None:
            if ar_diff > 0.01:
                sys.exit(
                    f"ALIGN FAILED ({why}) and aspect ratio differs ({ow}x{oh} vs {ew}x{eh}, diff {ar_diff:.1%} > 1.0%)"
                )
            print(f"ALIGN FAILED ({why}): pasted unaligned — inspect seam for doubled edges")
            if e.size != o.size:
                e = e.resize(o.size, Image.LANCZOS)
        else:
            e = warped

    if a.lf > 0:
        try:
            import cv2
        except ImportError:
            sys.exit("--lf requires opencv-python (`pip install opencv-python`)")
        of, ef = np.asarray(o, np.float32), np.asarray(e, np.float32)
        bo, be = cv2.GaussianBlur(of, (0, 0), a.lf), cv2.GaussianBlur(ef, (0, 0), a.lf)
        gain = (bo + 1.0) / (be + 1.0)
        print(
            f"lf: sigma {a.lf:g}, mean gain R {gain[..., 0].mean():.3f} "
            f"G {gain[..., 1].mean():.3f} B {gain[..., 2].mean():.3f}"
        )
        e = Image.fromarray(np.clip(ef * gain, 0, 255).round().astype(np.uint8))

    def boxes(shape):
        keep = np.zeros(shape, bool)
        for x0, y0, x1, y1 in region_boxes():
            keep[y0:y1, x0:x1] = True
        return keep

    if a.mask == "ellipse":
        if not a.region:
            sys.exit("ellipse needs --region x0,y0,x1,y1 (the box each ellipse fills)")
        mask = Image.new("L", o.size, 0)
        dr = ImageDraw.Draw(mask)
        for x0, y0, x1, y1 in region_boxes():
            dr.ellipse([x0, y0, x1, y1], fill=255)
        print(f"ellipse mask: {len(a.region)} ellipse(s), {np.asarray(mask).mean() / 255:.1%} of the frame")
    elif a.mask == "box":
        if not a.region:
            sys.exit("box needs --region x0,y0,x1,y1")
        m = boxes((o.size[1], o.size[0]))
        mask = Image.fromarray((m * 255).astype(np.uint8), "L")
        print(f"box mask: {len(a.region)} region(s), {m.mean():.1%} of the frame")
    elif a.mask.startswith("diff"):
        thr = float(a.mask.split(":", 1)[1]) if ":" in a.mask else 24.0
        ob = np.asarray(o.filter(ImageFilter.GaussianBlur(2)), np.int16)
        eb = np.asarray(e.filter(ImageFilter.GaussianBlur(2)), np.int16)
        m = np.abs(eb - ob).max(axis=2) > thr
        if a.region:
            m &= boxes(m.shape)
        try:
            from scipy import ndimage
            if a.align:
                m = ndimage.binary_opening(m, iterations=2)
            m = ndimage.binary_closing(m, iterations=2)
            lab, n = ndimage.label(m)
            if n:
                area = ndimage.sum(m, lab, range(1, n + 1))
                m = np.isin(lab, [i + 1 for i, s in enumerate(area) if s >= a.min_area])
            m = ndimage.binary_fill_holes(m)
        except ImportError:
            pass
        mask = Image.fromarray((m * 255).astype(np.uint8), "L")
        print(f"diff mask: threshold {thr:g}, regions {len(a.region) or 'whole frame'}, {m.mean():.1%} of the frame")
    else:
        mask = Image.open(a.mask).convert("L").resize(o.size, Image.LANCZOS)

    if a.grow > 0:
        mask = mask.filter(ImageFilter.MaxFilter(2 * a.grow + 1))
    mask_used = mask
    if a.feather > 0:
        mask = mask.filter(ImageFilter.GaussianBlur(a.feather))

    out_dir = os.path.dirname(os.path.abspath(a.out))
    if out_dir:
        os.makedirs(out_dir, exist_ok=True)
    Image.composite(e, o, mask).save(a.out)
    mask_used.save(os.path.splitext(a.out)[0] + "_mask.png")

    d = ImageChops.difference(Image.open(a.out).convert("RGB"), o).convert("L")
    outside = Image.composite(Image.new("L", o.size, 0), d, mask.point(lambda v: 255 if v > 0 else 0))
    print(
        "pasteback ->",
        a.out,
        "| changed bbox:",
        d.point(lambda v: 255 if v > 3 else 0).getbbox(),
        "| max change outside mask:",
        max(outside.getdata()) if outside.getbbox() else 0,
    )
    return 0


if __name__ == "__main__":
    sys.exit(main())
