"""anime_parts.py — split an anime character into parts (hair / skin / face / clothes / accessory) with AnimeSeg
(suzukimain/AnimeSeg, Mask2Former; pip anime_seg; weights download to the Hugging Face cache (HF_HOME) once; no licence stated, fine for
this non-commercial channel). Grounding DINO + SAM can't tell white hair from a white dress; this model was trained on
anime characters part by part. The model squashes its input to a 768 square, so the character is cut out square first
(--crop, or the bounding box of --sil, a silhouette mask), run, and pasted back into a full-size mask.

Usage (its own venv: AnimeSeg's checkpoint loads under transformers 4.46 only, the vision venv has 5.x):
  python -I anime_parts.py <image> <outdir> [--sil her_mask.jpg] [--crop x0,y0,x1,y1] [--pad 40]
      [--cut [--ground R,G,B] [--tol 40] [--band 2]]
  (setup once: python -m venv <folder>; pip install torch (cpu) "transformers==4.46.3" "huggingface_hub<0.30"
   "peft==0.13.2" safetensors scipy opencv-python pillow numpy; pip install --no-deps anime_seg)
Writes <outdir>/<part>_mask.png (L, 0/255, full image size) for every part and preview.jpg (parts tinted).
--cut also writes her cut-out for compositing (image-prompts «Cutting her out»): cut.png (RGBA), cut_mask.png and
cut_preview.jpg (over dark grey: look at it at full size). The five parts are merged. Holes in the merged mask are
filled, because the parts leave her eyes, mouth and brows unlabelled, except a gap where the ground shows through
(a hair loop: 50 px or more, at least 60 % ground-coloured, bordered by hair or clothes rather than face). Then the
mask's stair-stepped edge (the model's 768 square scaled up) is smoothed and pulled in by 1 px. Last, the ground
left along her hair is dropped: pixels within --tol (RGB distance) of the ground colour, labelled hair or in the
outer --band px next to it, that reach the outside through more such pixels (the pale fringe and the slivers between
strands the model took for hair). Never along a white dress or pale skin, whose edge is the ground's colour too:
dropping there nibbles her. The ground colour is the median of the picture 10 px or more outside her, or --ground.
"""
import argparse, os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); import _paths; _paths.get("hf_home") and os.environ.setdefault("HF_HOME", _paths.get("hf_home"))
sys.stdout.reconfigure(encoding="utf-8")
import numpy as np
from PIL import Image

PARTS = {"skin": (255, 220, 180), "face": (100, 150, 255), "hair": (255, 0, 0), "clothes": (180, 0, 255), "accessory": (128, 128, 0)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("image"); ap.add_argument("outdir")
    ap.add_argument("--sil", default=""); ap.add_argument("--crop", default=""); ap.add_argument("--pad", type=int, default=40)
    ap.add_argument("--cut", action="store_true"); ap.add_argument("--ground", default="")
    ap.add_argument("--tol", type=float, default=40); ap.add_argument("--band", type=int, default=2)
    a = ap.parse_args()
    os.makedirs(a.outdir, exist_ok=True)
    img = Image.open(a.image).convert("RGB"); W, H = img.size
    if a.crop:
        x0, y0, x1, y1 = (int(v) for v in a.crop.split(","))
    elif a.sil:
        s = np.asarray(Image.open(a.sil).convert("L").resize((W, H))) > 100
        ys, xs = np.where(s); x0, x1, y0, y1 = xs.min(), xs.max(), ys.min(), ys.max()
    else:
        x0, y0, x1, y1 = 0, 0, W, H
    side = max(x1 - x0, y1 - y0) + 2 * a.pad                       # a square around her (the model works on a square)
    cx, cy = (x0 + x1) // 2, (y0 + y1) // 2
    bx0, by0 = cx - side // 2, cy - side // 2
    sq = Image.new("RGB", (side, side), (255, 255, 255)); sq.paste(img, (-bx0, -by0))
    from anime_seg import AnimeSegPipeline
    pipe = AnimeSegPipeline.from_mask2former()
    lab = np.asarray(pipe(sq).convert("RGB"))
    prev = np.asarray(img).astype(float)
    parts = {}
    for name, col in PARTS.items():
        m = np.all(lab == np.array(col), -1)
        full = Image.new("L", (W, H), 0); full.paste(Image.fromarray((m * 255).astype(np.uint8)), (bx0, by0))
        full.save(os.path.join(a.outdir, f"{name}_mask.png"))
        parts[name] = np.asarray(full) > 127
        f = np.asarray(full).astype(float)[..., None] / 255
        prev = prev * (1 - 0.5 * f) + 0.5 * f * np.array(col)
        print(f"  {name:10s} {float(np.asarray(full).mean() / 255):.3f} of the frame")
    Image.fromarray(prev.clip(0, 255).astype(np.uint8)).save(os.path.join(a.outdir, "preview.jpg"), quality=88)
    if a.cut:
        cut(img, parts, a, side / 768)
    print("->", a.outdir)


def cut(img, parts, a, scale):
    """Merged parts -> her holes filled, ground gaps kept -> edge smoothed -> pulled in 1 px -> ground-coloured
    pixels along the hair dropped -> RGBA."""
    from PIL import ImageFilter
    from scipy import ndimage as ndi
    rgb = np.asarray(img).astype(float)
    union = np.logical_or.reduce(list(parts.values()))
    um = Image.fromarray((union * 255).astype(np.uint8))
    if a.ground:
        g = np.array([float(v) for v in a.ground.split(",")])
    else:
        far = np.asarray(um.filter(ImageFilter.MaxFilter(21))) < 128   # 10 px or more outside her
        g = np.median(rgb[far], 0) if far.any() else np.array([255.0, 255.0, 255.0])
    near = np.linalg.norm(rgb - g, axis=-1) < a.tol
    lab, n = ndi.label(~union)
    outside = set(np.unique(np.r_[lab[0], lab[-1], lab[:, 0], lab[:, -1]]).tolist())
    filled, kept, holes = union.copy(), 0, 0
    for i, sl in enumerate(ndi.find_objects(lab), 1):
        if sl is None or i in outside:
            continue
        sl = tuple(slice(max(s.start - 3, 0), s.stop + 3) for s in sl)
        h = lab[sl] == i; holes += 1
        ring = ndi.binary_dilation(h, iterations=2) & ~h
        face = int((parts["face"][sl] & ring).sum() + (parts["skin"][sl] & ring).sum())
        rest = int(sum((parts[p][sl] & ring).sum() for p in ("hair", "clothes", "accessory")))
        if h.sum() >= 50 and near[sl][h].mean() >= 0.6 and rest > face:
            kept += 1                                               # the ground showing through a gap: stays open
        else:
            filled[sl] |= h                                         # an eye, a mouth, a brow: part of her
    filled = ndi.gaussian_filter(filled.astype(np.float32), max(1.0, 0.8 * scale)) > 0.5   # round off the steps
    fm = Image.fromarray((filled * 255).astype(np.uint8))
    m1 = fm.filter(ImageFilter.MinFilter(3))                        # pull the mask in by 1 px
    inner = np.asarray(m1.filter(ImageFilter.MinFilter(2 * a.band + 1))) > 127
    m1 = np.asarray(m1) > 127
    hair = parts["hair"] | (ndi.binary_dilation(parts["hair"], iterations=a.band + 2) & ~inner)
    drop = ndi.binary_propagation(~m1, mask=~m1 | (near & hair)) & m1   # ground reached from outside via ground
    keep = m1 & ~drop
    alpha = (keep * 255).astype(np.uint8)
    Image.fromarray(alpha).save(os.path.join(a.outdir, "cut_mask.png"))
    Image.fromarray(np.dstack([np.asarray(img), alpha])).save(os.path.join(a.outdir, "cut.png"))
    k = keep[..., None]
    Image.fromarray((rgb * k + np.array([64.0, 66.0, 72.0]) * (1 - k)).astype(np.uint8)).save(
        os.path.join(a.outdir, "cut_preview.jpg"), quality=92)
    print(f"  cut: ground {tuple(int(v) for v in g)}, {holes - kept} holes filled, {kept} ground gaps "
          f"kept open, {int(drop.sum())} edge px dropped, {float(keep.mean()):.3f} of the frame kept -> cut.png")


if __name__ == "__main__":
    main()
