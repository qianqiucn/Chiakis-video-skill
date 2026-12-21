"""Point-prompted SAM 2.1 mask: when a text prompt can't tell parts of one colour mass apart (white hair over a white
dress), click it: positive points on the thing, negative points on what must stay out.

Usage (vision venv):
  python -I segment_points.py <image> <out_mask.png> "+x,y +x,y -x,y ..." [--preview p.jpg] [--pick best|largest|smallest]
        [--dilate px] [--feather px]
Every point is in the image's own pixels. SAM returns 3 candidates; --pick best (default) = highest IoU score.
Writes an L mask (0/255, optional dilate + feather) and, with --preview, a red overlay with the points drawn.
"""
import argparse, os, sys
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); import _paths; _paths.get("hf_home") and os.environ.setdefault("HF_HOME", _paths.get("hf_home"))
os.environ.setdefault("HF_HUB_OFFLINE", "1")
sys.stdout.reconfigure(encoding="utf-8")
import numpy as np
import torch
from PIL import Image, ImageDraw, ImageFilter
from transformers import Sam2Model, Sam2Processor

SAM = "facebook/sam2.1-hiera-tiny"


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("image"); ap.add_argument("out"); ap.add_argument("points")
    ap.add_argument("--preview", default="")
    ap.add_argument("--pick", default="best", choices=("best", "largest", "smallest"))
    ap.add_argument("--dilate", type=int, default=0)
    ap.add_argument("--feather", type=float, default=0)
    a = ap.parse_args()
    img = Image.open(a.image).convert("RGB")
    pts, lab = [], []
    for tok in a.points.split():
        sgn, xy = tok[0], tok[1:]
        x, y = (float(v) for v in xy.split(","))
        pts.append([x, y]); lab.append(1 if sgn == "+" else 0)
    sp = Sam2Processor.from_pretrained(SAM)
    sm = Sam2Model.from_pretrained(SAM).eval()
    sin = sp(images=img, input_points=[[pts]], input_labels=[[lab]], return_tensors="pt")
    with torch.no_grad():
        so = sm(**sin, multimask_output=True)
    allm = sp.post_process_masks(so.pred_masks.cpu(), sin["original_sizes"])[0][0]   # (3, H, W)
    iou = so.iou_scores.cpu()[0][0]                                                 # (3,)
    area = allm.flatten(1).float().mean(-1)
    k = int(iou.argmax()) if a.pick == "best" else int(area.argmax()) if a.pick == "largest" else int(area.argmin())
    m = Image.fromarray(allm[k].numpy().astype(np.uint8) * 255, "L")
    if a.dilate > 0: m = m.filter(ImageFilter.MaxFilter(2 * a.dilate + 1))
    if a.feather > 0: m = m.filter(ImageFilter.GaussianBlur(a.feather))
    m.save(a.out)
    print(f"candidates iou {[round(float(v), 3) for v in iou]} area {[round(float(v), 3) for v in area]} -> picked {k}")
    if a.preview:
        arr = np.asarray(img).astype(float); mm = np.asarray(m).astype(float)[..., None] / 255
        o = Image.fromarray((arr * (1 - 0.55 * mm) + 0.55 * mm * np.array([255, 60, 60])).clip(0, 255).astype("uint8"))
        d = ImageDraw.Draw(o)
        for (x, y), l in zip(pts, lab):
            c = (60, 255, 60) if l else (60, 120, 255)
            d.ellipse([x - 9, y - 9, x + 9, y + 9], outline=c, width=4)
        o.save(a.preview, quality=88)


if __name__ == "__main__":
    main()
