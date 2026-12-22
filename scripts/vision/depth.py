"""Depth map for an illustration with Depth Anything V2 (the model the reference video credits).
Aligned to the image pixel for pixel (unlike model-drawn depth maps); white = near, black = far.

Usage (a Python that has torch, transformers and Pillow; about 100 MB is downloaded the first time):
  python -I depth.py <image> <out.png> [--bits 8|16] [--model small]
For lib/depth3d.js add  --tex <project>/web/assets/tex/X : writes X.tex.js (the picture) and X_depth.tex.js (the map) there.
Models live in the Hugging Face cache (HF_HOME). No network once downloaded: set HF_HUB_OFFLINE=1.
"""
import argparse, base64, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); import _paths; _paths.get("hf_home") and os.environ.setdefault("HF_HOME", _paths.get("hf_home"))
sys.stdout.reconfigure(encoding="utf-8")
import torch
from PIL import Image
from transformers import AutoImageProcessor, AutoModelForDepthEstimation

MODELS = {"small": "depth-anything/Depth-Anything-V2-Small-hf", "base": "depth-anything/Depth-Anything-V2-Base-hf"}

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("image"); ap.add_argument("out")
    ap.add_argument("--bits", type=int, default=8, choices=(8, 16))
    ap.add_argument("--model", default="small", choices=tuple(MODELS))
    ap.add_argument("--tex", default="", help="folder/name: also pack picture and depth for lib/depth3d.js")
    a = ap.parse_args()
    t0 = time.time()
    img = Image.open(a.image).convert("RGB")
    proc = AutoImageProcessor.from_pretrained(MODELS[a.model])
    model = AutoModelForDepthEstimation.from_pretrained(MODELS[a.model]).eval()
    t1 = time.time()
    with torch.no_grad():
        pred = model(**proc(images=img, return_tensors="pt")).predicted_depth   # relative inverse depth: bigger = nearer
    pred = torch.nn.functional.interpolate(pred.unsqueeze(1), size=img.size[::-1], mode="bicubic", align_corners=False)[0, 0]
    d = (pred - pred.min()) / (pred.max() - pred.min() + 1e-8)
    os.makedirs(os.path.dirname(os.path.abspath(a.out)), exist_ok=True)
    if a.bits == 16:
        Image.fromarray((d * 65535).round().clamp(0, 65535).to(torch.int32).numpy().astype("uint16")).save(a.out)
    else:
        Image.fromarray((d * 255).round().clamp(0, 255).to(torch.uint8).numpy(), mode="L").save(a.out)
    if a.tex:
        d0, name = os.path.split(os.path.abspath(a.tex)); os.makedirs(d0, exist_ok=True)
        for src, n in ((a.image, name), (a.out, name + "_depth")):
            kind = "jpeg" if src.lower().endswith((".jpg", ".jpeg")) else "webp" if src.lower().endswith(".webp") else "png"
            with open(src, "rb") as f: uri = f"data:image/{kind};base64," + base64.b64encode(f.read()).decode()
            with open(os.path.join(d0, n + ".tex.js"), "w", encoding="utf-8") as f: f.write(f"(window.TEX = window.TEX || {{}})[{n!r}] = {uri!r};\n")
    print(f"depth {img.size[0]}x{img.size[1]} -> {a.out}  (load {t1 - t0:.1f} s, infer {time.time() - t1:.1f} s)")

if __name__ == "__main__":
    main()
