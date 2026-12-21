"""Depth map for an illustration with Depth Anything V2 (the model the reference video credits).
Aligned to the image pixel for pixel (unlike model-drawn depth maps); white = near, black = far.

Usage (the vision venv on D:):
  python -I depth.py <image> <out.png> [--bits 8|16] [--model small]
Then pack for lib/depth3d.js:  scripts/texjs.ps1 -Src out.png -Name X_depth -Dst web/assets/tex -Gray
Models live in the Hugging Face cache (HF_HOME); runs offline once downloaded.
"""
import argparse, os, sys, time
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); import _paths; _paths.get("hf_home") and os.environ.setdefault("HF_HOME", _paths.get("hf_home"))
os.environ.setdefault("HF_HUB_OFFLINE", "1")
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
    print(f"depth {img.size[0]}x{img.size[1]} -> {a.out}  (load {t1 - t0:.1f} s, infer {time.time() - t1:.1f} s)")

if __name__ == "__main__":
    main()
