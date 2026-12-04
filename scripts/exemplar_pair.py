"""exemplar_pair.py — time-paired OUR | EXEMPLAR side-by-side comparison sheets (full size + 1/3 phone size).

Compare our film (typically 24 fps) against a reference / exemplar video (e.g. 30 fps, passed via
--exemplar or CHIAKI_EXEMPLAR) by paired timestamp in seconds (never by frame number),
with identical crop boxes, outputting two PNG sheets whose filenames carry the gate tag:
  <out_dir>/<prefix>_<gate>_full.png   — full-size OUR (left) | EXEMPLAR (right)
  <out_dir>/<prefix>_<gate>_phone.png  — 1/3 width phone-size sheet (640 px per half for 1080p)

Optional spliced exemplar time mapping (--map splice, 30 fps, f525–f915 gap removed = 391 frames ≈ 13.03 s):
  exemplar  0.00–17.50 s  ==  orig f0–f524    (orig_sec = exemplar_sec)
  exemplar 17.50–26.23 s  ==  orig f916–f1177 (orig_sec = exemplar_sec + 391/30 ≈ +13.03 s)
  orig_sec in [17.50, 30.53) s falls inside the removed gap and raises an error.

Usage:
  python -I -X utf8 scripts/exemplar_pair.py --ours film.mp4 --exemplar ref.mp4 --pairs pairs.csv --gate GateB1 --out out_dir
  python -I -X utf8 scripts/exemplar_pair.py --ours frames_dir --our-fps 24 --exemplar ref.mp4 --pairs pairs.json --gate GateA --out out_dir
  python -I -X utf8 scripts/exemplar_pair.py --self-test [--out tmp_dir]

Pair table formats (--pairs):
  JSON: list of objects or {"pairs": [...]}
  CSV / TSV: header with columns:
    our_sec (or our / our_t / our_frame),
    exemplar_sec (or exemplar / exemplar_t / orig_sec / orig_frame),
    crop (optional: "x,y,w,h" in pixels or normalized 0..1; also accepts ";" or ":" separator),
    label (optional string).
"""

from __future__ import annotations

import argparse
import csv
import glob
import json
import math
import os
import re
import shutil
import subprocess
import sys
import tempfile
from typing import Any

try:
    from PIL import Image, ImageDraw, ImageFont
except ImportError:
    sys.exit(
        "Pillow (PIL) is required for exemplar_pair.py. "
        "Install Pillow (e.g. pip install Pillow) or run with your vision Python environment."
    )

DEFAULT_EXEMPLAR = os.environ.get("CHIAKI_EXEMPLAR", "")
EXEMPLAR_FPS = 30.0
EXEMPLAR_SPLICE_FRAME = 525
EXEMPLAR_SPLICE_SEC = EXEMPLAR_SPLICE_FRAME / EXEMPLAR_FPS  # 17.50 s
EXEMPLAR_GAP_FRAMES = 391  # orig f525..f915 removed (916 - 525)
EXEMPLAR_GAP_SEC = EXEMPLAR_GAP_FRAMES / EXEMPLAR_FPS  # 13.033333... s (~13.03 s)
EXEMPLAR_POST_START_ORIG_SEC = 30.53  # 17.50 + 13.03 (exact f916 = 30.5333... s)

VIDEO_EXTS = {".mp4", ".mov", ".mkv", ".webm", ".avi", ".m4v"}
IMAGE_EXTS = {".png", ".jpg", ".jpeg", ".webp", ".bmp"}
LANCZOS = getattr(Image, "Resampling", Image).LANCZOS


def _configure_stdio() -> None:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass


def find_ffmpeg() -> str:
    for env in ("CHIAKI_FFMPEG", "FFMPEG_PATH", "QCRV_FFMPEG"):
        p = os.environ.get(env)
        if p and os.path.exists(p):
            return p
    found = shutil.which("ffmpeg")
    if found:
        return found
    try:
        import imageio_ffmpeg

        p = imageio_ffmpeg.get_ffmpeg_exe()
        if p and os.path.exists(p):
            return p
    except Exception:
        pass
    sys.exit("ffmpeg not found (checked CHIAKI_FFMPEG, FFMPEG_PATH, PATH, and imageio-ffmpeg)")


def sanitize_tag(text: str, fallback: str = "Gate") -> str:
    s = re.sub(r"[^A-Za-z0-9._-]+", "_", (text or "").strip()).strip("_")
    return s or fallback


def exemplar_to_orig(t: float) -> tuple[float, int]:
    """Map exemplar timestamp (seconds, 30 fps) to (orig_sec, orig_frame).

    0.00 <= t < 17.50 s -> orig f0–f524 (same timestamp)
    t >= 17.50 s        -> orig f916–f1177 (orig_sec = t + 391/30 ≈ t + 13.03 s)
    """
    if t < -1e-9:
        raise ValueError(f"exemplar_sec must be >= 0, got {t}")
    t = max(0.0, float(t))
    ex_frame = int(math.floor(t * EXEMPLAR_FPS + 1e-2))
    if ex_frame < EXEMPLAR_SPLICE_FRAME:
        return (t, ex_frame)
    orig_sec = t + EXEMPLAR_GAP_SEC
    orig_frame = ex_frame + EXEMPLAR_GAP_FRAMES
    return (orig_sec, orig_frame)


def orig_to_exemplar(orig_sec: float) -> float:
    """Map original reference timestamp (seconds, 30 fps) to spliced exemplar timestamp (seconds).

    Raises ValueError if orig_sec falls in the removed splice gap [17.50, 30.53) s.
    """
    if orig_sec < -1e-9:
        raise ValueError(f"orig_sec must be >= 0, got {orig_sec}")
    orig_sec = max(0.0, float(orig_sec))
    if orig_sec < EXEMPLAR_SPLICE_SEC - 1e-6:
        return orig_sec
    if orig_sec < EXEMPLAR_POST_START_ORIG_SEC - 1e-6:
        raise ValueError(
            f"orig_sec={orig_sec:.3f}s falls in the removed panel gap "
            f"(17.50–30.53 s / orig f525–f915)"
        )
    return max(EXEMPLAR_SPLICE_SEC, orig_sec - EXEMPLAR_GAP_SEC)


def parse_time_value(val: Any) -> float:
    """Parse seconds as float or MM:SS(.fff) / HH:MM:SS(.fff) string."""
    if isinstance(val, (int, float)):
        return float(val)
    s = str(val).strip()
    if s.lower().endswith("s"):
        s = s[:-1].strip()
    if ":" in s:
        parts = [float(p) for p in s.split(":")]
        if len(parts) == 2:
            return parts[0] * 60.0 + parts[1]
        if len(parts) == 3:
            return parts[0] * 3600.0 + parts[1] * 60.0 + parts[2]
        raise ValueError(f"invalid timecode: {val!r}")
    return float(s)


def parse_crop_spec(raw: Any) -> tuple[float, float, float, float] | None:
    """Parse crop box as (x, y, w, h) floats (pixels or normalized 0..1)."""
    if raw is None:
        return None
    if isinstance(raw, dict):
        return (float(raw["x"]), float(raw["y"]), float(raw["w"]), float(raw["h"]))
    if isinstance(raw, (list, tuple)):
        if len(raw) == 0:
            return None
        if len(raw) != 4:
            raise ValueError(f"crop needs 4 values (x,y,w,h), got {raw!r}")
        return tuple(float(v) for v in raw)  # type: ignore[return-value]
    s = str(raw).strip()
    if not s or s.lower() in ("none", "null", "full", "-"):
        return None
    parts = [p for p in re.split(r"[,;:\s]+", s) if p]
    if len(parts) != 4:
        raise ValueError(f"crop needs 4 values (x,y,w,h), got {raw!r}")
    return tuple(float(p) for p in parts)  # type: ignore[return-value]


def resolve_crop_pixels(
    crop: tuple[float, float, float, float] | None, width: int, height: int
) -> tuple[int, int, int, int] | None:
    """Convert (x, y, w, h) pixel or normalized [0..1] crop to clamped pixel (x, y, w, h)."""
    if crop is None:
        return None
    x, y, w, h = crop
    if x < 0 or y < 0 or w <= 0 or h <= 0:
        raise ValueError(f"invalid crop {crop}: x,y must be >=0 and w,h > 0")
    normalized = all(0.0 <= v <= 1.0 for v in (x, y, w, h))
    if normalized:
        px = int(round(x * width))
        py = int(round(y * height))
        pw = int(round(w * width))
        ph = int(round(h * height))
    else:
        px = int(round(x))
        py = int(round(y))
        pw = int(round(w))
        ph = int(round(h))
    x0 = max(0, min(px, width - 1))
    y0 = max(0, min(py, height - 1))
    x1 = max(x0 + 1, min(px + pw, width))
    y1 = max(y0 + 1, min(py + ph, height))
    return (x0, y0, x1 - x0, y1 - y0)


def probe_video(ff: str, path: str) -> dict[str, Any]:
    """Probe video width, height, fps, duration, and BT.709 color flag via ffmpeg -i."""
    r = subprocess.run(
        [ff, "-hide_banner", "-i", path],
        capture_output=True,
        text=True,
        encoding="utf-8",
        errors="ignore",
    )
    err = r.stderr or ""
    vlines = [ln for ln in err.splitlines() if "Video:" in ln]
    if not vlines:
        raise RuntimeError(f"cannot probe video stream in {path}: {err[-300:]}")
    vline = vlines[0]
    m_sz = re.search(r"\b(\d{2,5})x(\d{2,5})\b", vline)
    if not m_sz:
        raise RuntimeError(f"cannot parse video dimensions in {path}: {vline}")
    w, h = int(m_sz.group(1)), int(m_sz.group(2))

    m_fps = re.search(r"(\d+(?:\.\d+)?)\s*fps", vline) or re.search(r"(\d+(?:\.\d+)?)\s*tbr", vline)
    fps = float(m_fps.group(1)) if m_fps else 24.0

    m_dur = re.search(r"Duration:\s*(\d+):(\d+):(\d+(?:\.\d+)?)", err)
    dur = (
        int(m_dur.group(1)) * 3600 + int(m_dur.group(2)) * 60 + float(m_dur.group(3))
        if m_dur
        else None
    )

    vl_low = vline.lower()
    is_rgb = any(tok in vl_low for tok in ("rgb24", "bgr24", "rgba", "gbrp"))
    has_709 = "bt709" in vl_low
    has_601 = any(tok in vl_low for tok in ("bt470", "smpte170m", "bt601"))
    use_bt709 = (not is_rgb) and (has_709 or (not has_601 and h >= 720))
    return {
        "width": w,
        "height": h,
        "fps": fps,
        "duration": dur,
        "use_bt709": use_bt709,
        "vline": vline.strip(),
    }


def natural_key(path: str) -> list[Any]:
    base = os.path.basename(path)
    return [int(tok) if tok.isdigit() else tok.lower() for tok in re.split(r"(\d+)", base)]


def index_frames_dir(folder: str) -> tuple[list[str], dict[int, str]]:
    files = []
    for entry in os.listdir(folder):
        ext = os.path.splitext(entry)[1].lower()
        if ext in IMAGE_EXTS:
            files.append(os.path.join(folder, entry))
    files.sort(key=natural_key)
    if not files:
        raise RuntimeError(f"no image frames found in directory: {folder}")
    by_num: dict[int, str] = {}
    all_have_nums = True
    for p in files:
        stem = os.path.splitext(os.path.basename(p))[0]
        nums = re.findall(r"\d+", stem)
        if nums:
            n = int(nums[-1])
            if n in by_num:
                all_have_nums = False
            else:
                by_num[n] = p
        else:
            all_have_nums = False
    return files, (by_num if all_have_nums else {})


class FrameSource:
    """Unified timestamp-based frame extractor for either a video file or a frames directory."""

    def __init__(self, path: str, fps_override: float | None, default_dir_fps: float, ff: str):
        self.path = os.path.abspath(path)
        self.ff = ff
        self.is_dir = os.path.isdir(self.path)
        if self.is_dir:
            self.files, self.by_num = index_frames_dir(self.path)
            self.fps = float(fps_override if fps_override is not None else default_dir_fps)
            with Image.open(self.files[0]) as im:
                self.width, self.height = im.size
            self.duration = len(self.files) / self.fps
            self.use_bt709 = False
        else:
            if not os.path.isfile(self.path):
                raise FileNotFoundError(f"source not found: {self.path}")
            ext = os.path.splitext(self.path)[1].lower()
            if ext in IMAGE_EXTS:
                # Single still image fallback (useful for Gate A style frames)
                self.is_still = True
                self.files = [self.path]
                self.by_num = {}
                self.fps = float(fps_override if fps_override is not None else default_dir_fps)
                with Image.open(self.path) as im:
                    self.width, self.height = im.size
                self.duration = 0.0
                self.use_bt709 = False
            else:
                self.is_still = False
                info = probe_video(ff, self.path)
                self.width = info["width"]
                self.height = info["height"]
                self.fps = float(fps_override if fps_override is not None else info["fps"])
                self.duration = info["duration"]
                self.use_bt709 = info["use_bt709"]

    def extract(self, sec: float, tmp_dir: str, tag: str) -> tuple[Image.Image, int]:
        if sec < -1e-9:
            raise ValueError(f"timestamp must be >= 0, got {sec} for {self.path}")
        sec = max(0.0, float(sec))
        fi = int(math.floor(sec * self.fps + 1e-2))

        if self.is_dir:
            if self.by_num and fi in self.by_num:
                chosen = self.by_num[fi]
            elif 0 <= fi < len(self.files):
                chosen = self.files[fi]
            else:
                avail = (
                    f"f{min(self.by_num)}..f{max(self.by_num)}"
                    if self.by_num
                    else f"0..{len(self.files) - 1}"
                )
                raise IndexError(
                    f"timestamp {sec:.3f}s (frame {fi} at {self.fps:g} fps) out of range "
                    f"for frames dir {self.path} ({avail})"
                )
            return Image.open(chosen).convert("RGB"), fi

        if getattr(self, "is_still", False):
            return Image.open(self.path).convert("RGB"), fi

        # Seek slightly before frame fi so ffmpeg -ss returns the exact frame fi (matches compare.ps1).
        ss = max(0.0, (fi - 0.25) / self.fps) if fi > 0 else 0.0
        out_png = os.path.join(tmp_dir, f"{tag}.png")
        vf = (
            "scale=in_color_matrix=bt709:flags=accurate_rnd+full_chroma_int,format=rgb24"
            if self.use_bt709
            else "format=rgb24"
        )
        cmd = [
            self.ff,
            "-hide_banner",
            "-loglevel",
            "error",
            "-y",
            "-ss",
            f"{ss:.6f}",
            "-i",
            self.path,
            "-frames:v",
            "1",
            "-vf",
            vf,
            out_png,
        ]
        res = subprocess.run(cmd, capture_output=True, text=True, encoding="utf-8", errors="ignore")
        if res.returncode != 0 or not os.path.isfile(out_png) or os.path.getsize(out_png) == 0:
            dur_str = f"{self.duration:.2f}s" if self.duration is not None else "unknown"
            raise RuntimeError(
                f"ffmpeg failed to extract t={sec:.3f}s (f{fi} at {self.fps:g} fps, "
                f"duration={dur_str}) from {self.path}: {(res.stderr or '').strip()}"
            )
        with Image.open(out_png) as im:
            rgb = im.convert("RGB")
        return rgb, fi


def load_pairs(
    pairs_path: str,
    our_fps: float,
    default_crop: tuple[float, float, float, float] | None = None,
) -> list[dict[str, Any]]:
    """Load pair definitions from JSON, CSV, or TSV."""
    if not os.path.isfile(pairs_path):
        raise FileNotFoundError(f"pairs file not found: {pairs_path}")
    raw_text = open(pairs_path, "r", encoding="utf-8-sig").read()
    ext = os.path.splitext(pairs_path)[1].lower()

    stripped = raw_text.lstrip()
    if ext == ".json" or stripped.startswith("{") or stripped.startswith("["):
        data = json.loads(raw_text)
        if isinstance(data, dict):
            if "pairs" not in data or not isinstance(data["pairs"], list):
                raise ValueError("JSON pairs object must contain a 'pairs' list")
            raw_rows = data["pairs"]
        elif isinstance(data, list):
            raw_rows = data
        else:
            raise ValueError("JSON pairs file must be a list or an object with 'pairs'")
    else:
        lines = [ln for ln in raw_text.splitlines() if ln.strip() and not ln.lstrip().startswith("#")]
        if not lines:
            raise ValueError(f"pairs file is empty: {pairs_path}")
        if ext == ".tsv" or ("\t" in lines[0] and "," not in lines[0]):
            delim = "\t"
        else:
            delim = ","
        reader = csv.DictReader(lines, delimiter=delim)
        raw_rows = []
        for row in reader:
            clean = {
                (k.strip().lower() if k is not None else ""): (v.strip() if isinstance(v, str) else v)
                for k, v in row.items()
                if k is not None and k.strip() != ""
            }
            if any(v not in (None, "") for v in clean.values()):
                raw_rows.append(clean)

    if not raw_rows:
        raise ValueError(f"no pair rows parsed from {pairs_path}")

    parsed: list[dict[str, Any]] = []
    for idx, row in enumerate(raw_rows, 1):
        norm = {str(k).strip().lower(): v for k, v in row.items()}

        # Resolve our_sec
        our_sec = None
        for key in ("our_sec", "our", "our_t", "ours_sec", "ours"):
            if norm.get(key) not in (None, ""):
                our_sec = parse_time_value(norm[key])
                break
        if our_sec is None and norm.get("our_frame") not in (None, ""):
            our_frame_val = float(norm["our_frame"])
            our_sec = our_frame_val / our_fps
        if our_sec is None:
            raise ValueError(
                f"row {idx}: missing our timestamp (expected our_sec / our / our_frame): {row}"
            )

        # Resolve exemplar_sec (direct or converted from orig_sec / orig_frame)
        ex_sec = None
        from_orig = False
        for key in ("exemplar_sec", "exemplar", "exemplar_t", "ex_sec"):
            if norm.get(key) not in (None, ""):
                ex_sec = parse_time_value(norm[key])
                break
        if ex_sec is None and norm.get("orig_sec") not in (None, ""):
            orig_s = parse_time_value(norm["orig_sec"])
            ex_sec = orig_to_exemplar(orig_s)
            from_orig = True
        elif ex_sec is None and norm.get("orig_frame") not in (None, ""):
            orig_s = float(norm["orig_frame"]) / EXEMPLAR_FPS
            ex_sec = orig_to_exemplar(orig_s)
            from_orig = True
        if ex_sec is None:
            raise ValueError(
                f"row {idx}: missing exemplar timestamp "
                f"(expected exemplar_sec / exemplar / orig_sec / orig_frame): {row}"
            )

        crop_val = parse_crop_spec(norm.get("crop"))
        if crop_val is None:
            crop_val = default_crop

        label = str(norm.get("label") or f"pair_{idx:02d}").strip()
        parsed.append(
            {
                "index": idx,
                "label": label,
                "our_sec": our_sec,
                "exemplar_sec": ex_sec,
                "from_orig": from_orig,
                "crop": crop_val,
            }
        )
    return parsed


def load_font(px: int) -> ImageFont.FreeTypeFont | ImageFont.ImageFont:
    candidates = (
        "C:/Windows/Fonts/msyhbd.ttc",
        "C:/Windows/Fonts/msyh.ttc",
        "C:/Windows/Fonts/simhei.ttf",
        "C:/Windows/Fonts/arialbd.ttf",
        "C:/Windows/Fonts/arial.ttf",
    )
    for p in candidates:
        if os.path.exists(p):
            try:
                return ImageFont.truetype(p, px)
            except Exception:
                pass
    return ImageFont.load_default()


def match_pair_dimensions(
    our_im: Image.Image, ex_im: Image.Image, target_height: int | None
) -> tuple[Image.Image, Image.Image]:
    """Scale both full frames to identical dimensions before applying identical crop."""
    ow, oh = our_im.size
    ew, eh = ex_im.size
    if target_height is not None:
        th = max(1, int(target_height))
    else:
        th = max(oh, eh)

    # Compute target widths preserving aspect ratios; align exact width when aspects match.
    tw_our = max(1, int(round(ow * (th / oh))))
    tw_ex = max(1, int(round(ew * (th / eh))))
    if abs((ow / oh) - (ew / eh)) < 0.015:
        tw = max(tw_our, tw_ex)
        tw_our = tw_ex = tw

    if our_im.size != (tw_our, th):
        our_im = our_im.resize((tw_our, th), LANCZOS)
    if ex_im.size != (tw_ex, th):
        ex_im = ex_im.resize((tw_ex, th), LANCZOS)
    return our_im, ex_im


def build_sheet(
    rows: list[dict[str, Any]],
    out_path: str,
    title: str,
    scale: float,
    exemplar_left: bool,
    show_orig_map: bool,
) -> tuple[int, int]:
    """Render side-by-side comparison sheet PNG at the given scale (1.0 = full, 1/3 = phone)."""
    is_phone = scale < 0.6
    pad_x = 12 if is_phone else 20
    pad_y = 12 if is_phone else 18
    gap_mid = 4 if is_phone else 8
    row_gap = 12 if is_phone else 22
    title_h = 34 if is_phone else 50
    hdr_font_px = 13 if is_phone else 21
    title_font_px = 14 if is_phone else 22
    f_hdr = load_font(hdr_font_px)
    f_title = load_font(title_font_px)

    prepared = []
    for r in rows:
        im_our = r["our_img"]
        im_ex = r["ex_img"]
        if abs(scale - 1.0) > 1e-6:
            im_our = im_our.resize(
                (max(1, int(round(im_our.width * scale))), max(1, int(round(im_our.height * scale)))),
                LANCZOS,
            )
            im_ex = im_ex.resize(
                (max(1, int(round(im_ex.width * scale))), max(1, int(round(im_ex.height * scale)))),
                LANCZOS,
            )

        our_txt = f"[{r['label']}] OUR t={r['our_sec']:.2f}s (f{r['our_frame']})"
        if r["crop_px"]:
            cx, cy, cw, ch = r["crop_px"]
            our_txt += f"  crop={cx},{cy},{cw}x{ch}"

        if show_orig_map:
            ex_txt = (
                f"EXEMPLAR t={r['exemplar_sec']:.2f}s "
                f"(orig-equiv t={r['orig_sec']:.2f}s / f{r['orig_frame']})"
            )
        else:
            ex_txt = f"EXEMPLAR t={r['exemplar_sec']:.2f}s (f{r['ex_frame']})"

        if exemplar_left:
            left_im, right_im = im_ex, im_our
            left_txt, right_txt = ex_txt, our_txt
            left_col, right_col = (145, 220, 255), (255, 225, 115)
        else:
            left_im, right_im = im_our, im_ex
            left_txt, right_txt = our_txt, ex_txt
            left_col, right_col = (255, 225, 115), (145, 220, 255)

        row_w = left_im.width + gap_mid + right_im.width
        row_h = max(left_im.height, right_im.height)
        prepared.append(
            {
                "left_im": left_im,
                "right_im": right_im,
                "left_txt": left_txt,
                "right_txt": right_txt,
                "left_col": left_col,
                "right_col": right_col,
                "row_w": row_w,
                "row_h": row_h,
            }
        )

    # Measure text to check whether any row needs a 2-line header strip
    probe_draw = ImageDraw.Draw(Image.new("RGB", (16, 16)))
    max_content_w = max(p["row_w"] for p in prepared)
    title_w = int(math.ceil(probe_draw.textlength(title, font=f_title))) + 16
    content_w = max(max_content_w, min(title_w, max_content_w))
    canvas_w = content_w + 2 * pad_x

    line_h = hdr_font_px + (8 if is_phone else 12)
    row_hdr_heights = []
    for p in prepared:
        lw = probe_draw.textlength(p["left_txt"], font=f_hdr)
        rw = probe_draw.textlength(p["right_txt"], font=f_hdr)
        need_two_lines = (lw + 16 > p["left_im"].width) or (rw + 16 > p["right_im"].width)
        p["two_lines"] = need_two_lines
        row_hdr_heights.append((line_h * 2 + 6) if need_two_lines else (line_h + 6))

    total_h = (
        title_h
        + pad_y
        + sum(hh + p["row_h"] for hh, p in zip(row_hdr_heights, prepared))
        + row_gap * max(0, len(prepared) - 1)
        + pad_y
    )

    canvas = Image.new("RGB", (canvas_w, total_h), (18, 19, 22))
    draw = ImageDraw.Draw(canvas)

    # Top title banner
    draw.rectangle([0, 0, canvas_w, title_h], fill=(28, 30, 36))
    draw.line([(0, title_h - 1), (canvas_w, title_h - 1)], fill=(65, 70, 82), width=1)
    draw.text((pad_x, (title_h - title_font_px) // 2 - 1), title, fill=(238, 240, 246), font=f_title)

    y = title_h + pad_y
    for p, hh in zip(prepared, row_hdr_heights):
        x_start = pad_x + (content_w - p["row_w"]) // 2
        x_left = x_start
        x_right = x_start + p["left_im"].width + gap_mid

        # Row header strip (above the pictures so zero frame pixels are obscured)
        draw.rectangle([x_left, y, x_left + p["row_w"] - 1, y + hh - 1], fill=(32, 34, 42))
        if p["two_lines"]:
            draw.text((x_left + 8, y + 3), p["left_txt"], fill=p["left_col"], font=f_hdr)
            draw.text((x_left + 8, y + 3 + line_h), p["right_txt"], fill=p["right_col"], font=f_hdr)
        else:
            ty = y + (hh - hdr_font_px) // 2 - 1
            draw.text((x_left + 8, ty), p["left_txt"], fill=p["left_col"], font=f_hdr)
            draw.text((x_right + 8, ty), p["right_txt"], fill=p["right_col"], font=f_hdr)
            # Subtle divider notch inside header
            div_x = x_left + p["left_im"].width + gap_mid // 2
            draw.line([(div_x, y + 4), (div_x, y + hh - 4)], fill=(78, 84, 98), width=1)

        img_y = y + hh
        canvas.paste(p["left_im"], (x_left, img_y))
        canvas.paste(p["right_im"], (x_right, img_y))
        # Subtle divider bar between left and right frame
        draw.rectangle(
            [x_left + p["left_im"].width, img_y, x_right - 1, img_y + p["row_h"] - 1],
            fill=(52, 56, 66),
        )
        y = img_y + p["row_h"] + row_gap

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    canvas.save(out_path, format="PNG", optimize=False)
    return canvas.size


def generate_pair_sheets(
    ours_path: str,
    exemplar_path: str,
    pairs_path: str,
    out_dir: str,
    gate: str = "GateB1",
    prefix: str = "pair",
    our_fps: float | None = None,
    exemplar_fps: float | None = None,
    target_height: int | None = None,
    phone_scale: float = 1.0 / 3.0,
    default_crop: tuple[float, float, float, float] | None = None,
    exemplar_left: bool = False,
    show_orig_map: bool = True,
    json_out: str | None = None,
) -> dict[str, Any]:
    ff = find_ffmpeg()
    our_src = FrameSource(ours_path, our_fps, 24.0, ff)
    ex_src = FrameSource(exemplar_path, exemplar_fps, EXEMPLAR_FPS, ff)
    pair_specs = load_pairs(pairs_path, our_src.fps, default_crop=default_crop)

    gate_clean = sanitize_tag(gate, "Gate")
    prefix_clean = sanitize_tag(prefix, "pair")
    os.makedirs(out_dir, exist_ok=True)
    full_path = os.path.join(out_dir, f"{prefix_clean}_{gate_clean}_full.png")
    phone_path = os.path.join(out_dir, f"{prefix_clean}_{gate_clean}_phone.png")

    tmp_dir = tempfile.mkdtemp(prefix="exemplar_pair_")
    rows = []
    meta_rows = []
    try:
        for spec in pair_specs:
            idx = spec["index"]
            our_im, our_f = our_src.extract(spec["our_sec"], tmp_dir, f"our_{idx:03d}")
            ex_im, ex_f = ex_src.extract(spec["exemplar_sec"], tmp_dir, f"ex_{idx:03d}")

            our_im, ex_im = match_pair_dimensions(our_im, ex_im, target_height)
            crop_px = resolve_crop_pixels(spec["crop"], our_im.width, our_im.height)
            if crop_px is not None:
                cx, cy, cw, ch = crop_px
                box = (cx, cy, cx + cw, cy + ch)
                our_im = our_im.crop(box)
                ex_im = ex_im.crop(box)

            orig_sec, orig_frame = exemplar_to_orig(spec["exemplar_sec"])
            rows.append(
                {
                    "index": idx,
                    "label": spec["label"],
                    "our_sec": spec["our_sec"],
                    "our_frame": our_f,
                    "exemplar_sec": spec["exemplar_sec"],
                    "ex_frame": ex_f,
                    "orig_sec": orig_sec,
                    "orig_frame": orig_frame,
                    "crop_px": crop_px,
                    "our_img": our_im,
                    "ex_img": ex_im,
                }
            )
            meta_rows.append(
                {
                    "index": idx,
                    "label": spec["label"],
                    "our_sec": round(spec["our_sec"], 4),
                    "our_frame": our_f,
                    "exemplar_sec": round(spec["exemplar_sec"], 4),
                    "exemplar_frame": ex_f,
                    "orig_equiv_sec": round(orig_sec, 4),
                    "orig_equiv_frame": orig_frame,
                    "crop_px": list(crop_px) if crop_px else None,
                    "tile_size_full": [our_im.width, our_im.height],
                }
            )
    finally:
        shutil.rmtree(tmp_dir, ignore_errors=True)

    order_txt = "EXEMPLAR | OUR" if exemplar_left else "OUR | EXEMPLAR"
    our_name = os.path.basename(our_src.path)
    ex_name = os.path.basename(ex_src.path)

    full_title = (
        f"{gate_clean} · FULL (1:1) · {order_txt} · "
        f"OUR={our_name} ({our_src.fps:g} fps) · EXEMPLAR={ex_name} ({ex_src.fps:g} fps)"
    )
    phone_title = (
        f"{gate_clean} · PHONE (1/3 = {phone_scale:.3f}x) · {order_txt} · "
        f"OUR={our_name} ({our_src.fps:g} fps) · EXEMPLAR={ex_name} ({ex_src.fps:g} fps)"
    )

    full_size = build_sheet(
        rows,
        full_path,
        full_title,
        scale=1.0,
        exemplar_left=exemplar_left,
        show_orig_map=show_orig_map,
    )
    phone_size = build_sheet(
        rows,
        phone_path,
        phone_title,
        scale=phone_scale,
        exemplar_left=exemplar_left,
        show_orig_map=show_orig_map,
    )

    summary = {
        "gate": gate_clean,
        "prefix": prefix_clean,
        "ours": our_src.path,
        "our_fps": our_src.fps,
        "exemplar": ex_src.path,
        "exemplar_fps": ex_src.fps,
        "pairs_count": len(rows),
        "full_sheet": full_path,
        "full_size": list(full_size),
        "phone_sheet": phone_path,
        "phone_size": list(phone_size),
        "phone_scale": phone_scale,
        "pairs": meta_rows,
    }
    if json_out:
        os.makedirs(os.path.dirname(os.path.abspath(json_out)), exist_ok=True)
        with open(json_out, "w", encoding="utf-8") as f:
            json.dump(summary, f, ensure_ascii=False, indent=2)

    print(
        f"[{gate_clean}] {len(rows)} pairs "
        f"(OUR {our_src.fps:g} fps vs EXEMPLAR {ex_src.fps:g} fps)"
    )
    for m in meta_rows:
        crop_s = f" crop={m['crop_px']}" if m["crop_px"] else ""
        print(
            f"  #{m['index']:02d} {m['label']}: "
            f"OUR t={m['our_sec']:.2f}s (f{m['our_frame']}) | "
            f"EXEMPLAR t={m['exemplar_sec']:.2f}s "
            f"(orig-equiv t={m['orig_equiv_sec']:.2f}s / f{m['orig_equiv_frame']}){crop_s}"
        )
    print(f"full  -> {full_path} ({full_size[0]}x{full_size[1]})")
    print(f"phone -> {phone_path} ({phone_size[0]}x{phone_size[1]})")
    return summary


def run_self_test(out_dir: str | None = None) -> int:
    """Synthesize 24 fps & 30 fps BT.709 videos, test CSV/JSON pairs, time mapping, and sheets."""
    ff = find_ffmpeg()
    created_tmp = out_dir is None
    work = tempfile.mkdtemp(prefix="exemplar_pair_selftest_") if created_tmp else os.path.abspath(out_dir)
    os.makedirs(work, exist_ok=True)
    try:
        # 1. Verify exemplar_to_orig & orig_to_exemplar mapping math + gap error
        o0, f0 = exemplar_to_orig(0.0)
        assert abs(o0 - 0.0) < 1e-6 and f0 == 0, f"unexpected (0.0): {(o0, f0)}"
        o1, f1 = exemplar_to_orig(17.4667)
        assert f1 == 524, f"expected f524 at 17.4667s, got {f1}"
        o2, f2 = exemplar_to_orig(17.50)
        assert f2 == 916 and abs(o2 - (17.50 + 391.0 / 30.0)) < 1e-6, f"unexpected 17.50s: {(o2, f2)}"
        o3, f3 = exemplar_to_orig(26.20)
        assert f3 == 1177, f"expected f1177 at 26.20s, got {f3}"
        assert abs(orig_to_exemplar(10.0) - 10.0) < 1e-6
        assert abs(orig_to_exemplar(30.533333) - 17.50) < 1e-4
        assert abs(orig_to_exemplar(35.0) - (35.0 - 391.0 / 30.0)) < 1e-5
        gap_raised = False
        try:
            orig_to_exemplar(22.0)
        except ValueError:
            gap_raised = True
        assert gap_raised, "orig_to_exemplar(22.0) must fail in removed panel gap 17.50–30.53 s"

        # 2. Synthesize 24 fps OUR video (2 s: 0..1s red, 1..2s blue) & 30 fps EXEMPLAR video (20 s: 0..10s green, 10..20s yellow)
        # Keep short & fast: 24 fps 2.0 s (1920x1080) and 30 fps 19.0 s (1920x1080, fast solid colors) so we can test orig_sec > 30.53 too!
        our_mp4 = os.path.join(work, "syn_our_24fps.mp4")
        ex_mp4 = os.path.join(work, "syn_exemplar_30fps.mp4")

        def make_two_color_mp4(dst: str, fps: int, w: int, h: int, d1: float, c1: str, d2: float, c2: str) -> None:
            cmd = [
                ff,
                "-hide_banner",
                "-loglevel",
                "error",
                "-y",
                "-f",
                "lavfi",
                "-i",
                f"color=c={c1}:s={w}x{h}:r={fps}:d={d1}",
                "-f",
                "lavfi",
                "-i",
                f"color=c={c2}:s={w}x{h}:r={fps}:d={d2}",
                "-filter_complex",
                "[0:v][1:v]concat=n=2:v=1:a=0,scale=out_color_matrix=bt709:out_range=tv",
                "-c:v",
                "libx264",
                "-preset",
                "ultrafast",
                "-crf",
                "18",
                "-pix_fmt",
                "yuv420p",
                "-color_range",
                "tv",
                "-colorspace",
                "bt709",
                "-color_primaries",
                "bt709",
                "-color_trc",
                "bt709",
                dst,
            ]
            subprocess.run(cmd, check=True)

        make_two_color_mp4(our_mp4, 24, 1920, 1080, 1.0, "0xC83232", 1.0, "0x3250C8")
        make_two_color_mp4(ex_mp4, 30, 1920, 1080, 17.5, "0x2E9E4B", 1.5, "0xD8B42A")

        # 3. Write CSV pair table (full frame + pixel crop) and JSON pair table (orig_sec + normalized crop)
        csv_path = os.path.join(work, "pairs_test.csv")
        with open(csv_path, "w", newline="", encoding="utf-8") as f:
            w = csv.writer(f)
            w.writerow(["our_sec", "exemplar_sec", "crop", "label"])
            w.writerow(["0.50", "0.50", "", "opening_red_vs_green"])
            w.writerow(["1.50", "18.00", "480,270,960,540", "late_blue_vs_yellow_crop"])

        json_path = os.path.join(work, "pairs_test.json")
        with open(json_path, "w", encoding="utf-8") as f:
            json.dump(
                {
                    "pairs": [
                        {"our_sec": 0.50, "orig_sec": 0.50, "label": "json_opening"},
                        {
                            "our_frame": 36,
                            "orig_sec": 31.0333,
                            "crop": [0.25, 0.25, 0.5, 0.5],
                            "label": "json_post_gap_norm_crop",
                        },
                    ]
                },
                f,
                indent=2,
            )

        out_csv = os.path.join(work, "out_csv")
        res_csv = generate_pair_sheets(
            ours_path=our_mp4,
            exemplar_path=ex_mp4,
            pairs_path=csv_path,
            out_dir=out_csv,
            gate="GateB1",
            prefix="pair",
            show_orig_map=True,
        )
        assert os.path.basename(res_csv["full_sheet"]) == "pair_GateB1_full.png"
        assert os.path.basename(res_csv["phone_sheet"]) == "pair_GateB1_phone.png"
        assert os.path.isfile(res_csv["full_sheet"]) and os.path.isfile(res_csv["phone_sheet"])
        # Expected width for full: 1920*2 + 8 (gap) + 20*2 (pad) = 3888
        assert res_csv["full_size"][0] == 1920 * 2 + 8 + 40, f"unexpected full width: {res_csv['full_size']}"
        # Expected width for phone (1/3): 640*2 + 4 (gap) + 12*2 (pad) = 1308
        assert res_csv["phone_size"][0] == 640 * 2 + 4 + 24, f"unexpected phone width: {res_csv['phone_size']}"

        # Verify pixel colors on row 1 of full sheet (left=reddish, right=greenish)
        with Image.open(res_csv["full_sheet"]) as im:
            px_l = im.getpixel((200, 300))
            px_r = im.getpixel((20 + 1920 + 8 + 200, 300))
            assert px_l[0] > 160 and px_l[1] < 90, f"expected red on OUR left, got {px_l}"
            assert px_r[1] > 120 and px_r[0] < 90, f"expected green on EXEMPLAR right, got {px_r}"

        out_json = os.path.join(work, "out_json")
        res_json = generate_pair_sheets(
            ours_path=our_mp4,
            exemplar_path=ex_mp4,
            pairs_path=json_path,
            out_dir=out_json,
            gate="GateA2",
            prefix="pair",
            show_orig_map=True,
        )
        assert os.path.basename(res_json["full_sheet"]) == "pair_GateA2_full.png"
        assert os.path.basename(res_json["phone_sheet"]) == "pair_GateA2_phone.png"
        assert res_json["pairs"][1]["our_frame"] == 36
        assert res_json["pairs"][1]["exemplar_frame"] == 540
        assert res_json["pairs"][1]["orig_equiv_frame"] == 931
        assert res_json["pairs"][1]["crop_px"] == [480, 270, 960, 540]

        print("SELF-TEST PASS:")
        print(f"  mapping: exemplar 17.50s -> orig {o2:.2f}s (f{f2}); gap 22.0s -> ValueError OK")
        print(f"  CSV  full={res_csv['full_size']} phone={res_csv['phone_size']} ({res_csv['full_sheet']})")
        print(f"  JSON full={res_json['full_size']} phone={res_json['phone_size']} ({res_json['full_sheet']})")
        return 0
    finally:
        if created_tmp:
            shutil.rmtree(work, ignore_errors=True)


def main(argv: list[str] | None = None) -> int:
    _configure_stdio()
    ap = argparse.ArgumentParser(
        description="Build time-paired OUR | EXEMPLAR full-size and 1/3 phone-size comparison sheets."
    )
    ap.add_argument("--ours", help="Our video file or frames directory")
    ap.add_argument(
        "--exemplar",
        help="Exemplar video file or frames directory (or set CHIAKI_EXEMPLAR)",
    )
    ap.add_argument("--pairs", help="Pair table file (.json, .csv, or .tsv)")
    ap.add_argument("--gate", default="GateB1", help="Gate tag baked into filenames (e.g. GateA, GateA2, GateB1, 2K)")
    ap.add_argument("--out", default=".", help="Output directory (default: current directory)")
    ap.add_argument("--prefix", default="pair", help="Output filename prefix (default: pair)")
    ap.add_argument("--our-fps", type=float, default=None, help="Our FPS (auto-probed for video; default 24 for dir)")
    ap.add_argument(
        "--exemplar-fps",
        type=float,
        default=None,
        help="Exemplar FPS (auto-probed for video; default 30 for dir)",
    )
    ap.add_argument(
        "--height",
        type=int,
        default=None,
        help="Match both full frames to this height before cropping (default: max of the two)",
    )
    ap.add_argument(
        "--phone-scale",
        type=float,
        default=1.0 / 3.0,
        help="Linear scale for phone sheet (default: 0.3333 = 1/3 width, 640 px per half at 1080p)",
    )
    ap.add_argument(
        "--crop",
        default=None,
        help="Default crop box x,y,w,h (pixels or normalized 0..1) for rows without their own crop",
    )
    ap.add_argument(
        "--exemplar-left",
        action="store_true",
        help="Put EXEMPLAR on the left and OUR on the right (default: OUR left | EXEMPLAR right)",
    )
    ap.add_argument(
        "--map",
        choices=("splice", "none"),
        default="none",
        help="Show orig-equiv timestamp/frame in header using spliced exemplar map (default: none)",
    )
    ap.add_argument("--json", dest="json_out", default=None, help="Optional JSON metadata summary output path")
    ap.add_argument(
        "--self-test",
        action="store_true",
        help="Run built-in synthetic 24fps vs 30fps self-test (writes to --out if provided, else temp dir)",
    )
    args = ap.parse_args(argv)

    if args.self_test:
        test_out = args.out if args.out != "." else None
        return run_self_test(out_dir=test_out)

    if not args.ours or not args.pairs:
        ap.error("--ours and --pairs are required (or pass --self-test)")

    exemplar_path = args.exemplar or DEFAULT_EXEMPLAR
    if not exemplar_path:
        sys.exit("exemplar not specified; pass --exemplar <video.mp4> or set CHIAKI_EXEMPLAR")
    if not os.path.exists(exemplar_path):
        sys.exit(f"exemplar not found at {exemplar_path}; pass --exemplar <video.mp4> or set CHIAKI_EXEMPLAR")

    generate_pair_sheets(
        ours_path=args.ours,
        exemplar_path=exemplar_path,
        pairs_path=args.pairs,
        out_dir=args.out,
        gate=args.gate,
        prefix=args.prefix,
        our_fps=args.our_fps,
        exemplar_fps=args.exemplar_fps,
        target_height=args.height,
        phone_scale=args.phone_scale,
        default_crop=parse_crop_spec(args.crop),
        exemplar_left=args.exemplar_left,
        show_orig_map=(args.map == "splice"),
        json_out=args.json_out,
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
