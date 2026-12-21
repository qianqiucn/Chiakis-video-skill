"""Image prep for layered shots. Run with a Python that has the vision packages:
  python -I prep.py <command> ...   (PIL + numpy; calls depth.py / segment.py next to it)
  cover  <src> <dst.jpg>                         -> 1920x1080 cover-cropped JPEG
  bands  <src> <dstprefix> <q1,q2,...>           -> depth bands (far→near) as full-frame RGBA PNGs; each band is
                                                    opaque over its own depth range AND everything nearer (filled
                                                    with a push-pull blur) so nearer pieces can move without holes
  cut    <src> "<phrase.>" <dst.png> [--pick ...] -> text-prompted cut-out (Grounding DINO + SAM) as a full-frame
                                                    1920x1080 RGBA aligned with `cover`; prints the bbox (frame px)
  hole   <src> <mask.png> <dst.png> [grow]       -> full-frame RGBA with alpha 0 inside the mask (e.g. a window)
  split  <sheet.png> <dstprefix> <rows> <cols>   -> sprites from a transparent sheet, split along empty rows/cols
  ringhole <ringmask.png> <dst.png> [shrink]     -> SAM returns a window FRAME as a ring; this gives the opening inside
  layers <src> <prefix> "<maskA,..>" "<maskB,..>" -> semantic pop-up layers: _l0 backdrop (all filled), _l1 group A, _l2 group B…
                                                    (groups far→near; e.g. A = desk,chair,girl union, B = foreground books)
  mirror <src> <dst>                             -> left-right flip (keep screen direction consistent across shots)
  clean  <sprite.png> <dst.png>                  -> remove the speckled fringe around a transparent sprite (seen on some
                                                    image outputs)
  part   <src> <mask.png> <dst.png> [close 1]    -> a moving part as an RGBA layer aligned with <src> (its own size): the SAM
                                                    mask's pieces (fragments ≤ 2×close px apart joined) chosen by area — the
                                                    largest and every piece ≥ 1 % of it, smaller specks dropped; enclosed
                                                    holes filled (the largest are printed: one may be a real opening, look
                                                    at the preview), open gaps kept; writes the cleaned mask as
                                                    <dst>_mask.png (assets.py parts); prints the bbox and the area kept
                                                    against SAM's; exit 2 on an empty mask
  key    <src> <dst.png> [green|magenta]         -> a mover drawn alone on a flat screen colour -> RGBA: alpha from how far a
                                                    pixel leans to the screen colour, spill removed, the soft 1 px rim eaten
                                                    (solid lines from 2 px stay; 1–1.5 px anti-aliased ones still go);
                                                    prints the bbox, and a warning when the inside keys see-through (the
                                                    subject carries the screen colour: redraw it on the other screen);
                                                    exit 2 when the frame's edge holds no screen colour that keys out fully
                                                    (median lean < 110: a pale screen would stay as a veil over the frame)
                                                    or nothing / almost everything stays opaque. Glows and other
                                                    see-through effects can't be keyed: make them in the page (assets.py
                                                    "key"; magenta when the mover itself is green)
  grade  <k> <files...>                          -> in-place luminance-preserving desaturation (k=0.6 ≈ SAT 30 → 18)
  soften <depth.png> <dst.png>                   -> tear-free depth for blender/depth_relief.py: normalise, median 7, blur 5
  empty  <img> <x0,y0,x1,y1> [...] [--max-edges 0.01] [--max-std 22]
                                                 -> is each area empty enough for what code lays over it (exact empty
                                                    areas)? Boxes as fractions 0–1 of the width and height; per box the
                                                    share of edge pixels and the brightness spread, OK or BUSY; exit 0
                                                    all empty, 1 any BUSY, 2 bad arguments. PIL + numpy only: runs under
                                                    the ComfyUI Python too
  stage  <orig> <canvas.png> <WxH> <share> <cx,cy> [blur 28]
                                                 -> the staged outpaint (the fallback that keeps the original's pixels:
                                                    image editing), step 1: the original scaled to share × W wide,
                                                    its centre at (cx·W, cy·H), on a W×H canvas whose rest is its edge
                                                    stretched outward and blurred (the original itself stays sharp).
                                                    PIL + numpy only (sandbox too)
  opaste <orig> <cand> <out.png> [--feather 24] [--frame <share>,<cx>,<cy> --size <W>x<H>]
                                                 -> the staged outpaint, step 3: registers the original onto the drawn
                                                    candidate (SIFT + RANSAC similarity), warps the candidate into the
                                                    original's own scale and pastes the original 1:1, unresampled, its
                                                    border feathered in; --frame then crops and scales that canvas once
                                                    so the original is <share> of the width with its centre at (cx, cy)
                                                    -> <out>_framed.png. Exit 3 on ALIGN FAILED or NO-EXPANSION (nothing
                                                    written), 4 when the framing needs canvas the candidate never drew.
                                                    Needs OpenCV: the vision venv, outside the sandbox
Lessons: depth-quantile bands cut a room diorama in odd places — use `layers` with segment.py
unions for pop-up pieces; SAM "stage arch" filled the sky inside the arch — split sky/foreground by depth instead.
"""
import json, os, subprocess, sys
import numpy as np
from PIL import Image, ImageFilter
sys.stdout.reconfigure(encoding="utf-8")

PY = sys.executable
SKV = os.path.dirname(os.path.abspath(__file__)).replace("\\", "/")
W, H = 1920, 1080

def cover_img(im, resample=Image.LANCZOS):
    s = max(W / im.width, H / im.height)
    nw, nh = round(im.width * s), round(im.height * s)
    im = im.resize((nw, nh), resample)
    x0, y0 = (nw - W) // 2, (nh - H) // 2
    return im.crop((x0, y0, x0 + W, y0 + H)), s, x0, y0

def pool(a):
    h, w = a.shape[:2]
    if h % 2: a = np.concatenate([a, a[-1:]], 0)
    if w % 2: a = np.concatenate([a, a[:, -1:]], 1)
    return 0.25 * (a[0::2, 0::2] + a[1::2, 0::2] + a[0::2, 1::2] + a[1::2, 1::2])

def box3(a):
    p = np.pad(a, ((1, 1), (1, 1)) + ((0, 0),) * (a.ndim - 2), mode="edge")
    return sum(p[i:i + a.shape[0], j:j + a.shape[1]] for i in range(3) for j in range(3)) / 9.0

def pushpull(rgb, valid):
    """fill pixels where valid==0 from their surroundings (smooth pyramid fill)."""
    C, Wt = [rgb * valid[..., None]], [valid.astype(np.float64)]
    while min(C[-1].shape[:2]) > 2:
        C.append(pool(C[-1])); Wt.append(pool(Wt[-1]))
    col = C[-1] / np.maximum(Wt[-1], 1e-6)[..., None]
    for l in range(len(C) - 2, -1, -1):
        h, w = C[l].shape[:2]
        up = np.repeat(np.repeat(col, 2, 0), 2, 1)[:h, :w]
        up = box3(up)
        col = C[l] + (1 - Wt[l])[..., None] * up
    return col

def save_rgba(rgb, alpha, path):
    a = np.clip(alpha * 255, 0, 255).astype(np.uint8)
    out = np.dstack([np.clip(rgb, 0, 255).astype(np.uint8), a])
    Image.fromarray(out, "RGBA").save(path)

def bbox(m):
    ys, xs = np.nonzero(m)
    return dict(x=int(xs.min()), y=int(ys.min()), w=int(np.ptp(xs) + 1), h=int(np.ptp(ys) + 1)) if len(xs) else None

def blobs(fg):
    """4-connected pieces of a bool mask -> (labels, areas): pieces labelled 2.., 0 elsewhere; areas indexed by label."""
    from PIL import ImageDraw
    lab = Image.fromarray(fg.astype(np.int32)).copy(); px = lab.load(); k = 1      # copy: floodfill ignores array-backed images
    ys, xs = np.nonzero(fg & ~np.pad(fg, ((0, 0), (1, 0)))[:, :-1])                 # the first pixel of every run
    for y, x in zip(ys.tolist(), xs.tolist()):
        if px[x, y] == 1: k += 1; ImageDraw.floodfill(lab, (x, y), k)
    lab = np.asarray(lab)
    return lab, np.bincount(lab.ravel(), minlength=k + 1)

def cmd_cover(src, dst):
    im, *_ = cover_img(Image.open(src).convert("RGB"))
    im.save(dst, quality=90)
    print("cover", dst)

def cmd_bands(src, prefix, qs):
    im, *_ = cover_img(Image.open(src).convert("RGB"))
    tmp = prefix + "_depth.png"
    subprocess.run([PY, "-I", f"{SKV}/depth.py", src, tmp], check=True)
    d, *_ = cover_img(Image.open(tmp).convert("L"), Image.BILINEAR)
    d = np.asarray(d, np.float64) / 255.0           # white = near
    d = np.asarray(Image.fromarray((d * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(5)), np.float64) / 255
    rgb = np.asarray(im, np.float64)
    th = [np.quantile(d, float(q)) for q in qs.split(",")]
    edges = [-1.0] + th + [2.0]
    prev = np.zeros((H, W, 3))
    for k in range(len(edges) - 1):
        lo, hi = edges[k], edges[k + 1]
        own = (d >= lo) & (d < hi)
        nearer = d >= hi
        alpha = (own | nearer).astype(np.float64)
        filled = pushpull(rgb, own.astype(np.float64)) if nearer.any() else rgb
        out = np.where(own[..., None], rgb, filled)
        a = np.asarray(Image.fromarray((alpha * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(1.2)), np.float64) / 255
        if k == 0: a[:] = 1.0                       # the farthest band is the complete backdrop
        save_rgba(out, a, f"{prefix}_b{k + 1}.png")
        print(f"band {k + 1}: depth [{lo:.2f},{hi:.2f}) own {own.mean() * 100:.0f}% -> {prefix}_b{k + 1}.png")
    # preview: bands tinted
    tint = np.zeros((H, W, 3)); cols = [(60, 90, 200), (60, 200, 120), (230, 180, 60), (230, 80, 80), (200, 80, 220)]
    for k in range(len(edges) - 1):
        m = (d >= edges[k]) & (d < edges[k + 1]); tint[m] = cols[k % 5]
    Image.fromarray((0.55 * rgb + 0.45 * tint).astype(np.uint8)).resize((960, 540)).save(prefix + "_bands_preview.jpg", quality=85)

def cmd_cut(src, phrase, dst, extra):
    outdir = dst + "_seg"
    subprocess.run([PY, "-I", f"{SKV}/segment.py", src, phrase, outdir] + extra, check=True)
    name = phrase.strip().rstrip(".").strip().lower()
    name = "".join(c if c.isalnum() else "_" for c in name).strip("_")
    m = Image.open(f"{outdir}/{name}_mask.png").convert("L")
    im = Image.open(src).convert("RGB")
    imc, s, x0, y0 = cover_img(im)
    mc, *_ = cover_img(m, Image.BILINEAR)
    rgb = np.asarray(imc, np.float64); a = np.asarray(mc, np.float64) / 255
    save_rgba(rgb, a, dst)
    ys, xs = np.nonzero(a > 0.5)
    bb = dict(x=int(xs.min()), y=int(ys.min()), w=int(xs.max() - xs.min() + 1), h=int(ys.max() - ys.min() + 1)) if len(xs) else None
    mc.save(dst.replace(".png", "_mask.png"))
    print("cut", dst, "bbox", json.dumps(bb))

def cmd_hole(src, mask, dst, grow=0):
    im, *_ = cover_img(Image.open(src).convert("RGB"))
    m = Image.open(mask).convert("L")
    if m.size != (W, H):
        m, *_ = cover_img(m, Image.BILINEAR)
    if grow: m = m.filter(ImageFilter.MaxFilter(int(grow) * 2 + 1))
    a = 1 - np.asarray(m.filter(ImageFilter.GaussianBlur(1.0)), np.float64) / 255
    save_rgba(np.asarray(im, np.float64), a, dst)
    print("hole", dst)

def runs(v):
    out, on, s = [], False, 0
    for i, x in enumerate(list(v) + [False]):
        if x and not on: on, s = True, i
        if not x and on: on = False; out.append((s, i))
    return out

def cmd_split(sheet, prefix, rows, cols):
    im = Image.open(sheet).convert("RGBA"); a = np.asarray(im)[..., 3] > 24
    rr = [r for r in runs(a.any(1)) if r[1] - r[0] > 20]
    n = 0
    for (r0, r1) in rr:
        cc = [c for c in runs(a[r0:r1].any(0)) if c[1] - c[0] > 20]
        for (c0, c1) in cc:
            sub = a[r0:r1, c0:c1]; ys = np.nonzero(sub.any(1))[0]
            n += 1; pad = 6
            box = (max(c0 - pad, 0), max(r0 + ys[0] - pad, 0), min(c1 + pad, im.width), min(r0 + ys[-1] + 1 + pad, im.height))
            im.crop(box).save(f"{prefix}{n}.png")
            print(f"sprite {n}: box {box} -> {prefix}{n}.png")
    print("rows", len(rr), "sprites", n, "(expected", int(rows) * int(cols), ")")

def cmd_ringhole(ringmask, dst, shrink=3):
    """a window FRAME mask (ring) -> mask of the opening inside it (row-wise between the outer runs)."""
    m = np.asarray(Image.open(ringmask).convert("L")) > 127
    out = np.zeros_like(m)
    for y in range(m.shape[0]):
        r = runs(m[y])
        if len(r) >= 2:
            out[y, r[0][1]:r[-1][0]] = True
    im = Image.fromarray((out * 255).astype(np.uint8))
    if shrink: im = im.filter(ImageFilter.MinFilter(int(shrink) * 2 + 1))
    im.save(dst)
    ys, xs = np.nonzero(np.asarray(im) > 127)
    print("opening", dst, json.dumps(dict(x=int(xs.min()), y=int(ys.min()), w=int(np.ptp(xs) + 1), h=int(np.ptp(ys) + 1))))

def cmd_layers(src, prefix, *maskgroups):
    """semantic pop-up layers: each arg = comma list of mask PNGs (frame-sized) for one layer, far→near after the
    backdrop. Writes <prefix>_l0.png (backdrop, everything filled) .. <prefix>_lN.png (each group, nearer groups filled)."""
    im, *_ = cover_img(Image.open(src).convert("RGB"))
    rgb = np.asarray(im, np.float64)
    groups = []
    for g in maskgroups:
        acc = np.zeros((H, W))
        for p in g.split(","):
            mm = Image.open(p).convert("L")
            if mm.size != (W, H): mm, *_ = cover_img(mm, Image.BILINEAR)
            acc = np.maximum(acc, np.asarray(mm, np.float64) / 255)
        groups.append(acc)
    n = len(groups)
    for k in range(n + 1):
        own = np.ones((H, W)) if k == 0 else groups[k - 1]
        nearer = np.zeros((H, W))
        for j in range(k, n): nearer = np.maximum(nearer, groups[j])
        validown = (own > 0.5) & (nearer < 0.5) if k < n else own > 0.5
        fill = pushpull(rgb, validown.astype(np.float64)) if (k < n and nearer.max() > 0.5) else rgb
        out = np.where(validown[..., None], rgb, fill)
        alpha = np.maximum(own, nearer) if k > 0 else np.ones((H, W))
        save_rgba(out, alpha, f"{prefix}_l{k}.png")
        print(f"layer {k} -> {prefix}_l{k}.png")

def cmd_mirror(src, dst):
    Image.open(src).transpose(Image.FLIP_LEFT_RIGHT).save(dst); print("mirror", dst)

def cmd_clean(src, dst):
    """sprite alpha cleanup: kill the speckled fringe, erode 1 px, soften."""
    im = Image.open(src).convert("RGBA"); a = np.asarray(im)[..., 3].astype(np.float64) / 255
    a = np.clip((a - 0.4) / 0.3, 0, 1)
    ai = Image.fromarray((a * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(3)).filter(ImageFilter.GaussianBlur(0.8))
    im.putalpha(ai); im.save(dst); print("clean", dst)

def cmd_part(src, mask, dst, close=1):
    """SAM mask -> clean aligned layer: SAM leaves specks, stray fragments and holes. Pieces go by area, not thickness (a
    thin wand beside a thick speck): the largest and every piece ≥ 1 % of it stay (a mover SAM split in two stays one
    layer, and the plate repaints both pieces), smaller specks go. Only enclosed holes are filled: open gaps (between fingers, under an
    arm) stay open, or the layer would carry the background along; an enclosed opening (sky through a loop of hair) is
    filled too, so the largest holes are printed for a look at the preview."""
    from PIL import ImageDraw
    im = Image.open(src).convert("RGB"); m = Image.open(mask).convert("L").resize(im.size, Image.BILINEAR)
    k = int(close) * 2 + 1
    b = m.point(lambda v: 255 if v > 127 else 0)
    if k > 1: b = b.filter(ImageFilter.MaxFilter(k)).filter(ImageFilter.MinFilter(k))   # joins fragments k px apart
    lab, area = blobs(np.asarray(b) == 255)
    if len(area) < 3: print("part: empty mask"); sys.exit(2)
    big = area[2:] >= area[2:].max() / 100
    piece = np.isin(lab, np.flatnonzero(big) + 2)
    out_ = Image.fromarray(np.pad(np.where(piece, 255, 0), 1).astype(np.uint8)).copy()
    ImageDraw.floodfill(out_, (0, 0), 128)                              # everything outside them, reached from the border
    keep = np.asarray(out_)[1:-1, 1:-1] != 128                          # the pieces + their enclosed holes
    hl, ha = blobs(keep & ~piece)
    holes = ", ".join(f"{ha[i]} px at {json.dumps(bbox(hl == i))}" for i in sorted(range(2, len(ha)), key=lambda i: -ha[i])[:3])
    keep = Image.fromarray((keep * 255).astype(np.uint8))
    inner = np.asarray(keep.filter(ImageFilter.MinFilter(3)), np.float64)
    edge = np.asarray(keep.filter(ImageFilter.MaxFilter(3)).filter(ImageFilter.GaussianBlur(1)), np.float64) / 255
    a = np.maximum(np.asarray(m, np.float64), inner) * edge            # SAM's soft edge kept, holes solid, specks gone
    out = Image.fromarray(a.astype(np.uint8)); out.save(dst.replace(".png", "_mask.png"))
    im.putalpha(out); im.save(dst)
    print("part", dst, "bbox", json.dumps(bbox(a > 127)), f"kept {int((a > 127).sum())} px of SAM's {int((np.asarray(m) > 127).sum())}"
          f" ({int(big.sum())} of {len(big)} pieces); holes filled: {holes or 'none'}")

def cmd_key(src, dst, screen="green"):
    """flat green (or magenta) background -> RGBA. A pixel's lean = how much its screen channel(s) exceed the others:
    ~255 on the screen, <= 0 on a neutral or warm subject; alpha falls from 1 to 0 between leans 25 and 110."""
    a = np.asarray(Image.open(src).convert("RGB"), np.float64); r, g, b = a[..., 0], a[..., 1], a[..., 2]
    if screen == "magenta":
        lean = np.minimum(r, b) - g
        sp = np.clip(lean, 0, None); rgb = np.stack([r - sp, g, b - sp], -1)          # pink spill off, over the whole picture
    else:
        lean = g - np.maximum(r, b)
        rgb = np.stack([r, np.minimum(g, np.maximum(r, b)), b], -1)                   # green spill off, over the whole picture
    rim = np.median(np.concatenate([lean[:6].ravel(), lean[-6:].ravel(), lean[:, :6].ravel(), lean[:, -6:].ravel()]))
    if rim < 110: print(f"key: no flat {screen} screen at the frame's edge (median lean {rim:.0f}; below 110 the screen itself stays see-through)"); sys.exit(2)
    a0 = np.clip(1 - (lean - 25) / 85, 0, 1)
    er = np.asarray(Image.fromarray((a0 * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(3)), np.float64) / 255
    a1 = np.where(a0 >= 0.999, a0, np.minimum(a0, er))                            # only the soft rim is eaten
    al = np.asarray(Image.fromarray((a1 * 255).astype(np.uint8)).filter(ImageFilter.GaussianBlur(0.6)), np.float64) / 255
    cover = (al > 0.5).mean()
    if not 0 < cover <= 0.95: print(f"key: {cover:.1%} of the frame stays opaque (nothing drawn, or no screen behind it)"); sys.exit(2)
    save_rgba(np.clip(rgb, 0, 255), al, dst)
    inside = np.asarray(Image.fromarray(((a0 >= 0.05) * 255).astype(np.uint8)).filter(ImageFilter.MinFilter(7))) > 0
    see = (a0[inside] < 0.9).mean() if inside.any() else 0.0           # 3 px in from every edge; true openings (α≈0) left out
    print("key", dst, "bbox", json.dumps(bbox(al > 0.5)))
    if see > 0.005:
        print(f"key warning: {see:.1%} of the mover's inside keyed see-through: it carries the screen colour; redraw it on "
              f"{'green' if screen == 'magenta' else 'magenta'} (or keep that colour off it)")

def cmd_soften(src, dst):
    """8- or 16-bit depth map -> 8-bit, MedianFilter(7) then GaussianBlur(5): no rubber tears at silhouettes."""
    a = np.asarray(Image.open(src)).astype(np.float64)
    if a.ndim == 3: a = a[..., 0]
    Image.fromarray((a / max(a.max(), 1) * 255).astype(np.uint8)).filter(ImageFilter.MedianFilter(7)) \
        .filter(ImageFilter.GaussianBlur(5)).save(dst); print("soft", dst)

# empty: first settings from the cut-1 test picture (2026-11-21), each between its two readings: a smooth gradient with
# σ 2 noise read edges 0.0 %, std 5.1; the middle of a painted picture of her edges 2.8 %, std 69.5. Painted
# art has few hard edges, so the edge share stays low even on a face: max-edges 0.01, max-std 22. Recalibrate on a real
# empty sky (a tall sky gradient alone may pass 22: pass --max-std for it).
EMPTY_GRAD = 24          # a pixel is an edge when its brightness gradient (after a 1 px blur) exceeds this
def cmd_empty(img, *args):
    boxes, o, rest = [], {"max-edges": 0.01, "max-std": 22.0}, list(args)
    while rest:
        a = rest.pop(0)
        if a.startswith("--"):
            k = a[2:]
            if k not in o or not rest: print(f"empty: unknown option or missing value: {a} (--max-edges, --max-std)"); sys.exit(2)
            o[k] = float(rest.pop(0))
        else:
            try: b = [float(v) for v in a.split(",")]
            except ValueError: b = []
            if len(b) != 4 or not (0 <= b[0] < b[2] <= 1 and 0 <= b[1] < b[3] <= 1):
                print(f"empty: box {a!r}: x0,y0,x1,y1 as fractions 0–1 of the width and height, x0 < x1, y0 < y1"); sys.exit(2)
            boxes.append(b)
    if not boxes: print("empty: give at least one box x0,y0,x1,y1"); sys.exit(2)
    L = np.asarray(Image.open(img).convert("L").filter(ImageFilter.GaussianBlur(1)), np.float64)
    h, w = L.shape; ok = 0
    for k, (x0, y0, x1, y1) in enumerate(boxes, 1):
        a = L[int(round(y0 * h)):int(round(y1 * h)), int(round(x0 * w)):int(round(x1 * w))]
        gx, gy = np.diff(a, axis=1)[:-1, :], np.diff(a, axis=0)[:, :-1]
        e = float((np.hypot(gx, gy) > EMPTY_GRAD).mean()) if gx.size else 0.0
        s = float(a.std())
        fine = e <= o["max-edges"] and s <= o["max-std"]; ok += fine
        print(f"empty {k} {x0:g},{y0:g},{x1:g},{y1:g}: edges {e * 100:.1f}% std {s:.1f} -> {'OK' if fine else 'BUSY'}")
    print(f"empty: {ok}/{len(boxes)} areas empty")
    sys.exit(0 if ok == len(boxes) else 1)

def cmd_stage(orig, canvas, size, share, centre, blur=28):
    """the original scaled to share × W, its centre at (cx·W, cy·H); the rest of the canvas its edge pixels stretched
    outward (np.pad edge) and blurred, the original pasted back sharp over it."""
    try:
        W_, H_ = (int(v) for v in size.lower().split("x")); cx, cy = (float(v) for v in centre.split(","))
        share, blur = float(share), float(blur)
    except ValueError:
        print(f"stage: <WxH> <share> <cx,cy> [blur]: got {size} {share} {centre} {blur} (e.g. 2560x1440 0.33 0.5,0.5)"); sys.exit(2)
    im = Image.open(orig).convert("RGB"); nw = max(1, round(share * W_)); nh = max(1, round(im.height * nw / im.width))
    im = im.resize((nw, nh), Image.LANCZOS)
    x, y = round(cx * W_ - nw / 2), round(cy * H_ - nh / 2)
    a = np.asarray(im)
    # the window of the canvas that the scaled original covers, and the edge padding that fills the rest
    sx0, sy0, sx1, sy1 = max(0, -x), max(0, -y), min(nw, W_ - x), min(nh, H_ - y)
    if sx0 >= sx1 or sy0 >= sy1: print(f"stage: the original at {x},{y} ({nw}x{nh}) lies outside the {W_}x{H_} canvas"); sys.exit(2)
    sub = a[sy0:sy1, sx0:sx1]
    px0, py0 = x + sx0, y + sy0
    padded = np.pad(sub, ((py0, H_ - (py0 + sub.shape[0])), (px0, W_ - (px0 + sub.shape[1])), (0, 0)), mode="edge")
    c = Image.fromarray(padded).filter(ImageFilter.GaussianBlur(blur))
    c.paste(Image.fromarray(sub), (px0, py0))
    c.save(canvas)
    print(f"stage: the original {nw}x{nh} at {x},{y} on {W_}x{H_} (share {share:g})")
    if x < 0 or y < 0 or x + nw > W_ or y + nh > H_:
        print(f"stage: WARN the original runs off the canvas (its part outside is cut, nothing to register there): "
              f"the canvas shows {sx1 - sx0}x{sy1 - sy0} of {nw}x{nh}")

def cmd_opaste(orig, cand, out, *args):
    """the original registered onto the candidate (SIFT 8000, ratio 0.7, RANSAC similarity 2 px, original -> candidate),
    the candidate warped into the original's own scale (the canvas = the candidate's corners mapped back, the offset
    an integer), the original pasted 1:1 at the offset, its alpha rising from 0 at its border to 1 at feather px in.
    Prints the scale and place the candidate drew it at, and how much of its centre was repainted (pixels > 25 levels
    off the original, 20 px in from its border, compared at the candidate's scale). Where the candidate shows only part
    of the original (cut off at its edge), the canvas still holds the original whole, which stands alone there."""
    try:
        import cv2
    except ImportError:
        print("opaste: needs OpenCV: run it with python"); sys.exit(2)
    o = {"feather": "24", "frame": None, "size": None}; rest = list(args)
    while rest:
        k = rest.pop(0).lstrip("-")
        if k not in o or not rest: print(f"opaste: unknown option or missing value: --{k} (--feather, --frame, --size)"); sys.exit(2)
        o[k] = rest.pop(0)
    if bool(o["frame"]) != bool(o["size"]): print("opaste: --frame and --size go together"); sys.exit(2)
    fe = float(o["feather"])
    A = np.asarray(Image.open(orig).convert("RGB")); B = np.asarray(Image.open(cand).convert("RGB"))
    oh, ow = A.shape[:2]; ch, cw = B.shape[:2]
    sift = cv2.SIFT_create(8000)
    k1, d1 = sift.detectAndCompute(cv2.cvtColor(A, cv2.COLOR_RGB2GRAY), None)
    k2, d2 = sift.detectAndCompute(cv2.cvtColor(B, cv2.COLOR_RGB2GRAY), None)
    def failed(why): print(f"opaste: ALIGN FAILED ({why})"); sys.exit(3)
    if d1 is None or d2 is None: failed("no feature points")
    good = [p[0] for p in cv2.BFMatcher().knnMatch(d1, d2, k=2) if len(p) == 2 and p[0].distance < 0.7 * p[1].distance]
    if len(good) < 12: failed(f"only {len(good)} matching points")
    p1 = np.float32([k1[m.queryIdx].pt for m in good]); p2 = np.float32([k2[m.trainIdx].pt for m in good])
    M, inl = cv2.estimateAffinePartial2D(p1, p2, method=cv2.RANSAC, ransacReprojThreshold=2.0)   # original -> candidate
    if M is None: failed("no transform")
    s = float(np.hypot(M[0, 0], M[1, 0]))
    foot = np.float32([[0, 0], [ow, 0], [0, oh], [ow, oh]]) @ M[:, :2].T + M[:, 2]          # the original on the candidate
    fw = min(foot[:, 0].max(), cw) - max(foot[:, 0].min(), 0); fh = min(foot[:, 1].max(), ch) - max(foot[:, 1].min(), 0)
    cover = max(fw / cw, fh / ch)
    if cover >= 0.9:
        print(f"opaste: NO-EXPANSION: the original covers {cover * 100:.0f}% of the candidate's {'width' if fw / cw >= fh / ch else 'height'}")
        sys.exit(3)
    Mi = cv2.invertAffineTransform(M)                                                       # candidate -> original
    back = np.float32([[0, 0], [cw, 0], [0, ch], [cw, ch]]) @ Mi[:, :2].T + Mi[:, 2]
    ox, oy = int(np.ceil(-min(back[:, 0].min(), 0))), int(np.ceil(-min(back[:, 1].min(), 0)))   # the canvas holds the
    CW = int(np.ceil(max(back[:, 0].max(), ow))) + ox; CH = int(np.ceil(max(back[:, 1].max(), oh))) + oy   # original whole
    if max(CW, CH) > 12000: print(f"opaste: canvas {CW}x{CH} past 12000 px a side (the candidate drew the original at {s:.3f})"); sys.exit(2)
    T = Mi.copy(); T[0, 2] += ox; T[1, 2] += oy
    big = cv2.warpAffine(B, T, (CW, CH), flags=cv2.INTER_LANCZOS4, borderMode=cv2.BORDER_REPLICATE)
    # centre repainted: the original brought to the candidate's scale against the candidate there, 20 px in
    small = cv2.warpAffine(A, M, (cw, ch), flags=cv2.INTER_AREA)
    inside = cv2.warpAffine(np.ones((oh, ow), np.uint8), M, (cw, ch), flags=cv2.INTER_NEAREST)
    inside = cv2.erode(inside, np.ones((41, 41), np.uint8)) > 0
    diff = np.abs(cv2.GaussianBlur(small, (0, 0), 1).astype(np.int16) - cv2.GaussianBlur(B, (0, 0), 1).astype(np.int16)).max(2)
    rep = float((diff[inside] > 25).mean()) if inside.any() else 0.0
    print(f"opaste: {len(good)} matches, {int(inl.sum())} inliers; the original drawn at {s:.4f} of its size at "
          f"{M[0, 2]:.1f},{M[1, 2]:.1f} on the candidate; centre repainted {rep * 100:.1f}%")
    yy, xx = np.mgrid[0:oh, 0:ow]
    d = np.minimum(np.minimum(xx, ow - 1 - xx), np.minimum(yy, oh - 1 - yy)).astype(np.float64)
    al = np.clip(d / fe, 0, 1)[..., None] if fe > 0 else np.ones((oh, ow, 1))
    have = cv2.warpAffine(np.full((ch, cw), 255, np.uint8), T, (CW, CH), flags=cv2.INTER_NEAREST, borderValue=0)
    al = np.where(have[oy:oy + oh, ox:ox + ow, None] > 0, al, 1.0)     # no candidate behind: the original itself
    win = big[oy:oy + oh, ox:ox + ow].astype(np.float64)
    big[oy:oy + oh, ox:ox + ow] = np.where(al >= 1, A, np.round(A * al + win * (1 - al))).astype(np.uint8)
    Image.fromarray(big).save(out)
    print(f"opaste: canvas {CW}x{CH}, the original 1:1 at {ox},{oy} -> {out}")
    if o["frame"]:
        S, FX, FY = (float(v) for v in o["frame"].split(",")); OW, OH = (int(v) for v in o["size"].lower().split("x"))
        k = S * OW / ow                                                                     # output px per canvas px
        x0 = ox + ow / 2 - FX * OW / k; y0 = oy + oh / 2 - FY * OH / k; x1, y1 = x0 + OW / k, y0 + OH / k
        if x0 < 0 or y0 < 0 or x1 > CW or y1 > CH:
            print(f"opaste: framing out of reach: the crop needs {x0:.0f},{y0:.0f},{x1:.0f},{y1:.0f} on a {CW}x{CH} canvas"); sys.exit(4)
        fr = os.path.splitext(out)[0] + "_framed.png"
        Image.fromarray(big).resize((OW, OH), Image.LANCZOS, box=(x0, y0, x1, y1)).save(fr)
        print(f"opaste: framed {OW}x{OH} (the original resampled once, x{k:.3f}) -> {fr}")

if __name__ == "__main__":
    c, args = sys.argv[1], sys.argv[2:]
    if c == "empty": cmd_empty(*args)
    if c == "stage": cmd_stage(*args); sys.exit()
    if c == "opaste": cmd_opaste(*args); sys.exit()
    if c == "soften": cmd_soften(*args); sys.exit()
    if c == "ringhole": cmd_ringhole(*args); sys.exit()
    if c == "layers": cmd_layers(*args); sys.exit()
    if c == "mirror": cmd_mirror(*args); sys.exit()
    if c == "clean": cmd_clean(*args); sys.exit()
    if c == "part": cmd_part(*args); sys.exit()
    if c == "key": cmd_key(*args); sys.exit()
    if c == "grade":
        k = float(args[0])
        for f in args[1:]:
            im = Image.open(f); mode = "RGBA" if im.mode == "RGBA" else "RGB"
            a = np.asarray(im.convert(mode)).astype(np.float64); rgb = a[..., :3]
            lum = (rgb * [0.2126, 0.7152, 0.0722]).sum(2, keepdims=True)
            a[..., :3] = np.clip(lum + k * (rgb - lum), 0, 255)
            o = Image.fromarray(a.astype(np.uint8), mode)
            o.save(f, quality=92) if f.lower().endswith(".jpg") else o.save(f)
            print("graded", f, "k =", k)
        sys.exit()
    if c == "cover": cmd_cover(*args)
    elif c == "bands": cmd_bands(*args)
    elif c == "cut": cmd_cut(args[0], args[1], args[2], args[3:])
    elif c == "hole": cmd_hole(*args)
    elif c == "split": cmd_split(*args)
    else: print(__doc__)
