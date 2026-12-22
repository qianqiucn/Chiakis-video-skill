"""Text-prompted cut-outs (the reference's Grounding DINO + SAM 2.1 combo): Grounding DINO finds each
thing you name, SAM 2.1 masks it to the pixel. Use for parallax layers, occlusion (UI passing behind
her head), and as the masks a clean plate is pasted back inside (assets.py parts).

Usage (a Python that has torch and transformers; the models are downloaded the first time):
  python -I segment.py <image> "girl. sleep mask. tail." <outdir>
        [--box 0.30] [--text 0.25] [--feather 1.2] [--all] [--pick whole|best]
Tested on CPU: ~4.5 s detect + ~1 s mask per image. Clean on plain/soft backgrounds (a
full character with hair); on busy dark scenes a whole-frame "girl" box swallows background, and
part-vs-whole is ambiguous (default --pick whole fixed "eye mask" returning only its lace trim).
Always look at preview.jpg; rephrase or tighten thresholds if a box is wrong.
Prompt: lowercase English phrases, each ending with "." (Grounding DINO's format).
Writes per phrase (best-scoring box; --all = every box): <name>_mask.png (L, soft edge), <name>.png
(RGBA cut-out), plus union_mask.png, preview.jpg (coloured overlay + boxes) and boxes.json.
Models live in the Hugging Face cache (HF_HOME); runs offline once downloaded.
"""
import argparse, json, os, re, sys, time
sys.path.insert(0, os.path.dirname(os.path.dirname(os.path.abspath(__file__)))); import _paths; _paths.get("hf_home") and os.environ.setdefault("HF_HOME", _paths.get("hf_home"))
sys.stdout.reconfigure(encoding="utf-8")
import numpy as np
import torch
from PIL import Image, ImageDraw, ImageFilter
from transformers import AutoModelForZeroShotObjectDetection, AutoProcessor, Sam2Model, Sam2Processor

GD = "IDEA-Research/grounding-dino-tiny"
SAM = "facebook/sam2.1-hiera-tiny"
COLOURS = [(255, 80, 80), (80, 200, 255), (255, 200, 60), (120, 255, 120), (220, 120, 255), (255, 140, 200)]

def slug(s):
    return re.sub(r"[^a-z0-9]+", "_", s.lower()).strip("_") or "obj"

def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("image"); ap.add_argument("prompt"); ap.add_argument("outdir")
    ap.add_argument("--box", type=float, default=0.30, help="box score threshold")
    ap.add_argument("--text", type=float, default=0.25, help="text match threshold")
    ap.add_argument("--feather", type=float, default=1.2, help="mask edge blur radius, px")
    ap.add_argument("--all", action="store_true", help="keep every detected box, not only the best per phrase")
    ap.add_argument("--pick", default="whole", choices=("whole", "best"),
                    help="whole = largest confident SAM candidate (whole object, default); best = highest score (often a part)")
    a = ap.parse_args()
    os.makedirs(a.outdir, exist_ok=True)
    prompt = a.prompt.strip().lower()
    if not prompt.endswith("."): prompt += "."
    t0 = time.time()
    img = Image.open(a.image).convert("RGB")
    W, H = img.size

    gp = AutoProcessor.from_pretrained(GD)
    gm = AutoModelForZeroShotObjectDetection.from_pretrained(GD).eval()
    inp = gp(images=img, text=prompt, return_tensors="pt")
    with torch.no_grad():
        out = gm(**inp)
    res = gp.post_process_grounded_object_detection(out, inp.input_ids, threshold=a.box, text_threshold=a.text,
                                                    target_sizes=[(H, W)])[0]
    labels = res.get("text_labels", res.get("labels"))
    dets = [(str(l), float(s), [float(v) for v in b]) for l, s, b in zip(labels, res["scores"], res["boxes"])]
    t1 = time.time()
    if not a.all:
        best = {}
        for l, s, b in dets:
            if l not in best or s > best[l][1]: best[l] = (l, s, b)
        dets = list(best.values())
    if not dets:
        print("no objects found — lower --box/--text or rephrase the prompt"); return

    sp = Sam2Processor.from_pretrained(SAM)
    sm = Sam2Model.from_pretrained(SAM).eval()
    sin = sp(images=img, input_boxes=[[d[2] for d in dets]], return_tensors="pt")
    with torch.no_grad():
        so = sm(**sin, multimask_output=True)          # 3 candidates per box; keep the one SAM rates best
    allm = sp.post_process_masks(so.pred_masks.cpu(), sin["original_sizes"])[0]     # (n, 3, H, W)
    iou = so.iou_scores.cpu()[0]                                                    # (n, 3)
    if a.pick == "best":
        pick = iou.argmax(-1)
    else:  # "whole": the largest candidate SAM is still confident about (best − 0.08) — box prompts are
        #     ambiguous between a part (the lace trim) and the whole object (the eye mask); usually we want the whole
        area = allm.flatten(2).float().mean(-1)                                     # (n, 3)
        ok = iou >= (iou.max(-1, keepdim=True).values - 0.08)
        pick = torch.where(ok, area, torch.full_like(area, -1)).argmax(-1)
    masks = torch.stack([allm[k, pick[k]] for k in range(len(dets))]).unsqueeze(1)  # (n, 1, H, W)
    sam_scores = [float(iou[k, pick[k]]) for k in range(len(dets))]
    t2 = time.time()

    rgba = np.array(img.convert("RGBA"))
    union = np.zeros((H, W), np.uint8)
    prev = img.convert("RGBA")
    over = Image.new("RGBA", img.size, (0, 0, 0, 0))
    draw = ImageDraw.Draw(over)
    info, used = [], {}
    for k, (label, score, box) in enumerate(dets):
        m = masks[k, 0].numpy().astype(np.uint8) * 255
        mi = Image.fromarray(m, "L")
        if a.feather > 0: mi = mi.filter(ImageFilter.GaussianBlur(a.feather))
        name = slug(label); used[name] = used.get(name, 0) + 1
        if used[name] > 1: name = f"{name}_{used[name]}"
        mi.save(os.path.join(a.outdir, f"{name}_mask.png"))
        cut = rgba.copy(); cut[..., 3] = np.array(mi)
        Image.fromarray(cut, "RGBA").save(os.path.join(a.outdir, f"{name}.png"))
        union = np.maximum(union, np.array(mi))
        c = COLOURS[k % len(COLOURS)]
        tint = Image.new("RGBA", img.size, c + (0,)); tint.putalpha(mi.point(lambda v: int(v * 0.45)))
        over = Image.alpha_composite(over, tint); draw = ImageDraw.Draw(over)
        draw.rectangle(box, outline=c + (255,), width=4); draw.text((box[0] + 6, box[1] + 4), f"{label} {score:.2f}", fill=c + (255,))
        info.append({"name": name, "label": label, "score": round(score, 3), "sam": round(sam_scores[k], 3),
                     "box": [round(v) for v in box], "area": round(float((np.array(mi) > 127).mean()), 4)})
    Image.fromarray(union, "L").save(os.path.join(a.outdir, "union_mask.png"))
    Image.alpha_composite(prev, over).convert("RGB").save(os.path.join(a.outdir, "preview.jpg"), quality=88)
    with open(os.path.join(a.outdir, "boxes.json"), "w", encoding="utf-8") as f:
        json.dump(info, f, ensure_ascii=False, indent=1)
    for d in info: print(f"  {d['name']:<18} find {d['score']:.2f}  mask {d['sam']:.2f}  box {d['box']}  area {d['area']:.3f}")
    print(f"{len(info)} cut-outs -> {a.outdir}  (detect {t1 - t0:.1f} s, segment {t2 - t1:.1f} s)")

if __name__ == "__main__":
    main()
