"""measure.py — numbers before pictures: luma, saturation, frame-to-frame change, and 16x9 cell-grid jump audit.
Run with Python: python -X utf8 scripts/measure.py ...

  measure.py <video.mp4 | frames dir | image ...> [--box x0,y0,x1,y1] [--mask m.png] [--frames 0-387:1] [--csv out.csv]
  measure.py <video.mp4 | frames dir | image ...> --grid 16x9 [--frames 0-100:1] [--threshold 15]
             [--exclude x0,y0,x1,y1 ...] [--exclude-cells c,r ...] [--heatmap out.png] [--csv out.csv] [--json out.json]

Region mode (default):
  Per frame or image: Y mean and Y p95 (Rec.709 luma, 0–255), saturation mean (HSV S, 0–100), and ΔY against the previous
  one. Then a summary: min / max / mean of Y and the largest jump with its frame. Typical uses: is the radar area dark
  enough, does a run of cuts rise monotonically (adjacent ≤ 1 %), how bright is the white flash, how saturated is a shot.
  Frames are 0-based, as qa.mjs / snap.mjs / look.py count them. The mask (white = measured) is scaled to the frame.

Grid mode (--grid CxR, e.g. --grid 16x9; quality-bar Gate B1):
  Streams frames keeping only the adjacent pair in memory (safe for full 2K videos without --frames), splits each
  frame into C × R cells, and computes each cell's mean R, G, and B (0–255). For every adjacent pair of frames,
  measures per-cell max(|ΔR|, |ΔG|, |ΔB|) and |ΔY|, excluding any cell overlapping --exclude pixel boxes (x0,y0,x1,y1; or
  normalized 0..1 coords) or listed in --exclude-cells (c,r or c0-c1,r0-r1). Reports the worst cell and value per pair,
  optionally writes a visual heatmap PNG only when --heatmap <out.png> is passed (no heatmap is written by default),
  and exits:
    0 = all non-excluded cells ≤ threshold (default 15.0)
    2 = one or more frame pairs exceeded threshold
    1 = input or runtime error
"""
import argparse, csv, glob, json, os, re, shutil, subprocess, sys
import numpy as np
from PIL import Image, ImageDraw, ImageFont


def ffmpeg():
    for env in ("CHIAKI_FFMPEG", "FFMPEG_PATH", "QCRV_FFMPEG"):
        v = os.environ.get(env)
        if v and os.path.exists(v):
            return v
    w = shutil.which("ffmpeg")
    if w:
        return w
    try:
        import imageio_ffmpeg
        p = imageio_ffmpeg.get_ffmpeg_exe()
        if p and os.path.exists(p):
            return p
    except Exception:
        pass
    sys.exit("ffmpeg not found: install ffmpeg on PATH or `pip install imageio-ffmpeg`, or set CHIAKI_FFMPEG")


def parse_frames(spec):
    out = []
    for part in spec.split(","):
        rng, _, step = part.strip().partition(":")
        a_, _, b_ = rng.partition("-")
        a0 = int(a_)
        b0 = int(b_) if b_ else a0
        out += list(range(a0, b0 + 1, int(step) if step else 1))
    return sorted(set(out))


def video_size(path):
    r = subprocess.run([ffmpeg(), "-hide_banner", "-i", path], capture_output=True, text=True, errors="ignore").stderr
    m = re.search(r"Video:.*?(\d{3,5})x(\d{3,5})", r)
    return (int(m.group(1)), int(m.group(2))) if m else sys.exit("can't read the video size")


def stats(rgb, mask):
    f = rgb.astype(np.float32)
    y = 0.2126 * f[..., 0] + 0.7152 * f[..., 1] + 0.0722 * f[..., 2]
    mx, mn = f.max(axis=2), f.min(axis=2)
    s = np.where(mx > 0, (mx - mn) / np.maximum(mx, 1e-6), 0) * 100
    if mask is not None:
        y, s = y[mask], s[mask]
    return float(y.mean()), float(np.percentile(y, 95)), float(s.mean())


def parse_grid(spec):
    m = re.fullmatch(r"\s*(\d+)\s*[xX×]\s*(\d+)\s*", spec)
    if not m:
        sys.exit(f"invalid --grid '{spec}' (expected CxR, e.g. 16x9)")
    cols, rows = int(m.group(1)), int(m.group(2))
    if cols < 1 or rows < 1:
        sys.exit("grid dimensions must be >= 1")
    return cols, rows


def cell_edges(length, count):
    return [int(round(i * length / count)) for i in range(count + 1)]


def grid_cell_means(rgb, cols, rows):
    h, w = rgb.shape[:2]
    xs = cell_edges(w, cols)
    ys = cell_edges(h, rows)
    out = np.zeros((rows, cols, 3), dtype=np.float32)
    for r in range(rows):
        y0, y1 = ys[r], ys[r + 1]
        for c in range(cols):
            x0, x1 = xs[c], xs[c + 1]
            patch = rgb[y0:y1, x0:x1]
            if patch.size:
                out[r, c] = patch.mean(axis=(0, 1))
    return out


def build_excluded_mask(w, h, cols, rows, exclude_boxes, exclude_cells):
    excl = np.zeros((rows, cols), dtype=bool)
    xs = cell_edges(w, cols)
    ys = cell_edges(h, rows)
    for raw in (exclude_boxes or []):
        parts = [float(v.strip()) for v in raw.split(",")]
        if len(parts) != 4:
            sys.exit(f"invalid --exclude '{raw}' (expected x0,y0,x1,y1)")
        x0, y0, x1, y1 = parts
        if max(abs(x0), abs(y0), abs(x1), abs(y1)) <= 1.0:
            x0, x1 = x0 * w, x1 * w
            y0, y1 = y0 * h, y1 * h
        if x1 < x0:
            x0, x1 = x1, x0
        if y1 < y0:
            y0, y1 = y1, y0
        for r in range(rows):
            cy0, cy1 = ys[r], ys[r + 1]
            if cy1 <= y0 or cy0 >= y1:
                continue
            for c in range(cols):
                cx0, cx1 = xs[c], xs[c + 1]
                if cx1 <= x0 or cx0 >= x1:
                    continue
                excl[r, c] = True
    for raw in (exclude_cells or []):
        for tok in raw.split(";"):
            tok = tok.strip()
            if not tok:
                continue
            c_part, sep, r_part = tok.partition(",")
            if not sep:
                sys.exit(f"invalid --exclude-cells token '{tok}' (expected c,r or c0-c1,r0-r1)")
            c0, _, c1 = c_part.strip().partition("-")
            r0, _, r1 = r_part.strip().partition("-")
            ci0, ci1 = int(c0), int(c1) if c1 else int(c0)
            ri0, ri1 = int(r0), int(r1) if r1 else int(r0)
            for r in range(max(0, ri0), min(rows - 1, ri1) + 1):
                for c in range(max(0, ci0), min(cols - 1, ci1) + 1):
                    excl[r, c] = True
    return excl


def heat_color(val, threshold):
    """Map delta value [0, >=2*threshold] to dark-navy -> amber -> bright-red RGB."""
    ratio = float(val) / max(float(threshold), 1e-6)
    if ratio <= 0.5:
        t = ratio / 0.5
        return (int(18 + 28 * t), int(26 + 56 * t), int(48 + 42 * t))
    if ratio <= 1.0:
        t = (ratio - 0.5) / 0.5
        return (int(46 + 184 * t), int(82 + 94 * t), int(90 - 52 * t))
    t = min(1.0, (ratio - 1.0) / 1.0)
    return (int(230 + 25 * t), int(176 - 134 * t), int(38 - 18 * t))


def load_ui_font(size=13):
    for fp in (
        r"C:\Windows\Fonts\msyh.ttc",
        r"C:\Windows\Fonts\simhei.ttf",
        r"C:\Windows\Fonts\segoeui.ttf",
        r"C:\Windows\Fonts\arial.ttf",
    ):
        if os.path.isfile(fp):
            try:
                return ImageFont.truetype(fp, size)
            except OSError:
                pass
    return ImageFont.load_default()


def render_heatmap(out_path, peak_grid, excl_mask, pair_rows, cols, rows, threshold, title):
    cell_w = max(56, min(96, int(1152 / cols)))
    cell_h = max(44, min(72, int(540 / rows)))
    pad = 24
    header_h = 56
    grid_w = cols * cell_w
    grid_h = rows * cell_h
    bar_h = 160
    footer_h = 34
    W = max(720, grid_w + pad * 2)
    H = header_h + grid_h + pad + bar_h + footer_h
    gx0 = (W - grid_w) // 2
    gy0 = header_h

    im = Image.new("RGB", (W, H), (14, 15, 19))
    dr = ImageDraw.Draw(im)
    font = load_ui_font(12)
    font_hdr = load_ui_font(14)

    worst_all = max((r["max_delta"] for r in pair_rows), default=0.0)
    over_pairs = sum(1 for r in pair_rows if r["exceeded"])
    dr.text((pad, 10), f"{title}  |  grid {cols}x{rows}  |  threshold={threshold:.1f}  |  pairs={len(pair_rows)}  |  over={over_pairs}  |  peak={worst_all:.2f}",
            fill=(236, 232, 224), font=font_hdr)
    dr.text((pad, 32), "Top: per-cell max(|dR|,|dG|,|dB|) across all pairs (hatched=excluded, red border=>threshold). Bottom: worst-cell delta per pair.",
            fill=(165, 168, 178), font=font)

    for r in range(rows):
        for c in range(cols):
            x0 = gx0 + c * cell_w
            y0 = gy0 + r * cell_h
            x1 = x0 + cell_w - 1
            y1 = y0 + cell_h - 1
            val = float(peak_grid[r, c])
            if excl_mask[r, c]:
                dr.rectangle([x0, y0, x1, y1], fill=(34, 36, 42), outline=(72, 76, 86))
                dr.line([x0, y0, x1, y1], fill=(90, 94, 104), width=1)
                dr.line([x0, y1, x1, y0], fill=(90, 94, 104), width=1)
                dr.text((x0 + 4, y0 + 4), f"{c},{r}", fill=(130, 134, 144), font=font)
                dr.text((x0 + 4, y0 + 18), "EXCL", fill=(130, 134, 144), font=font)
            else:
                bg = heat_color(val, threshold)
                exceed = val > threshold
                outline = (255, 72, 72) if exceed else (32, 36, 44)
                dr.rectangle([x0, y0, x1, y1], fill=bg, outline=outline, width=2 if exceed else 1)
                fg = (12, 12, 14) if (0.299 * bg[0] + 0.587 * bg[1] + 0.114 * bg[2]) > 140 else (242, 240, 236)
                dr.text((x0 + 4, y0 + 4), f"{c},{r}", fill=fg, font=font)
                dr.text((x0 + 4, y0 + 18), f"{val:.1f}", fill=fg, font=font)

    # Timeline bar chart
    bx0, by0 = pad, gy0 + grid_h + pad
    bx1, by1 = W - pad, by0 + bar_h - 22
    dr.rectangle([bx0, by0, bx1, by1], fill=(22, 24, 30), outline=(58, 62, 74))
    y_max = max(threshold * 1.5, worst_all * 1.12, 1.0)
    ty = by1 - int(round((threshold / y_max) * (by1 - by0 - 8)))
    for x in range(bx0 + 2, bx1 - 2, 10):
        dr.line([x, ty, min(x + 5, bx1 - 2), ty], fill=(235, 86, 68), width=1)
    dr.text((bx0 + 6, max(by0 + 2, ty - 12)), f"thr {threshold:.1f}", fill=(245, 118, 98), font=font)

    n = len(pair_rows)
    if n > 0:
        inner_w = max(1, bx1 - bx0 - 8)
        for i, row in enumerate(pair_rows):
            px0 = bx0 + 4 + int(i * inner_w / n)
            px1 = max(px0 + 1, bx0 + 4 + int((i + 1) * inner_w / n) - 1)
            bh = int(round((row["max_delta"] / y_max) * (by1 - by0 - 8)))
            col = (240, 74, 62) if row["exceeded"] else (92, 178, 214)
            dr.rectangle([px0, by1 - bh, px1, by1 - 1], fill=col)
        dr.text((bx0 + 4, by1 + 4), pair_rows[0]["pair"], fill=(170, 174, 184), font=font)
        if n > 1:
            end_lbl = pair_rows[-1]["pair"]
            dr.text((bx1 - max(80, len(end_lbl) * 6 + 8), by1 + 4), end_lbl, fill=(170, 174, 184), font=font)

    os.makedirs(os.path.dirname(os.path.abspath(out_path)), exist_ok=True)
    im.save(out_path)


def _read_exact(stream, n):
    chunks = []
    rem = n
    while rem > 0:
        chunk = stream.read(rem)
        if not chunk:
            break
        chunks.append(chunk)
        rem -= len(chunk)
    if rem != 0:
        return None
    return chunks[0] if len(chunks) == 1 else b"".join(chunks)


def iter_frames(a, box):
    """Stream (label, rgb_ndarray) one frame at a time without buffering the whole video in memory."""
    src0 = a.src[0]
    if len(a.src) == 1 and os.path.splitext(src0)[1].lower() in (".mp4", ".mov", ".mkv", ".webm"):
        if not os.path.isfile(src0):
            sys.exit(f"video not found: {src0}")
        W, H = video_size(src0)
        x0, y0, x1, y1 = box or (0, 0, W, H)
        w, h = x1 - x0, y1 - y0
        nums = parse_frames(a.frames) if a.frames else None
        vf = ["format=rgb24", f"crop={w}:{h}:{x0}:{y0}"]   # crop after rgb24: on yuv420 an odd size gets rounded
        if nums:
            runs = []                                  # consecutive frames → one between() each
            for n in nums:
                if runs and n == runs[-1][1] + 1:
                    runs[-1][1] = n
                else:
                    runs.append([n, n])
            vf.insert(0, "select='" + "+".join(f"between(n\\,{lo}\\,{hi})" for lo, hi in runs) + "'")
        cmd = [ffmpeg(), "-hide_banner", "-loglevel", "error", "-i", src0, "-vf", ",".join(vf),
               "-fps_mode", "passthrough", "-f", "rawvideo", "-pix_fmt", "rgb24", "-"]
        proc = subprocess.Popen(cmd, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        fs = w * h * 3
        k = 0
        err_txt = ""
        try:
            while True:
                raw = _read_exact(proc.stdout, fs)
                if raw is None:
                    break
                rgb = np.frombuffer(raw, np.uint8).reshape(h, w, 3)
                yield (f"f{nums[k] if nums else k}", rgb)
                k += 1
        finally:
            if proc.stdout:
                proc.stdout.close()
            if proc.stderr:
                try:
                    err_txt = proc.stderr.read().decode("utf-8", errors="replace").strip()
                except OSError:
                    err_txt = ""
                proc.stderr.close()
            rc = proc.wait()
        if nums and k != len(nums):
            print(f"warning: asked {len(nums)} frames, got {k} (past the end?)")
        if k == 0 and rc != 0:
            sys.exit(f"ffmpeg failed ({rc}): {err_txt or src0}")
    else:
        paths = []
        for s in a.src:
            if os.path.isdir(s):
                paths += sorted(glob.glob(os.path.join(s, "*.png")) + glob.glob(os.path.join(s, "*.jpg")))
            elif os.path.isfile(s):
                paths.append(s)
            else:
                sys.exit(f"input not found: {s}")
        if a.frames:
            idxs = parse_frames(a.frames)
            paths = [paths[i] for i in idxs if 0 <= i < len(paths)]
        for pth in paths:
            with Image.open(pth) as raw_im:
                im = raw_im.convert("RGB")
                if box:
                    im = im.crop(box)
                arr = np.asarray(im)
            yield (os.path.basename(pth), arr)


def run_grid_mode(frame_iter, cols, rows, a):
    excl_mask = None
    w = h = 0
    peak_grid = np.zeros((rows, cols), dtype=np.float32)
    pair_rows = []
    chs = ("R", "G", "B")

    prev_lab = None
    prev_frame = None
    prev_means = None
    frame_count = 0

    for lab, curr_frame in frame_iter:
        frame_count += 1
        if excl_mask is None:
            h, w = curr_frame.shape[:2]
            excl_mask = build_excluded_mask(w, h, cols, rows, a.exclude, a.exclude_cells)
            if excl_mask.all():
                sys.exit("all grid cells are excluded; nothing to measure")
            prev_lab = lab
            prev_frame = curr_frame
            prev_means = grid_cell_means(prev_frame, cols, rows)
            continue

        curr_means = grid_cell_means(curr_frame, cols, rows)
        diff = curr_means - prev_means           # (rows, cols, 3) signed
        abs_diff = np.abs(diff)
        cell_max = abs_diff.max(axis=2)          # (rows, cols)
        cell_ch = abs_diff.argmax(axis=2)        # (rows, cols)
        peak_grid = np.maximum(peak_grid, cell_max)

        masked_max = np.where(excl_mask, -1.0, cell_max)
        flat_idx = int(np.argmax(masked_max))
        wr, wc = divmod(flat_idx, cols)
        val = float(cell_max[wr, wc])
        ch = chs[int(cell_ch[wr, wc])]
        dr_, dg_, db_ = [float(x) for x in diff[wr, wc]]
        dy_ = 0.2126 * dr_ + 0.7152 * dg_ + 0.0722 * db_
        over_cnt = int(np.sum((~excl_mask) & (cell_max > a.threshold)))
        pair_rows.append({
            "prev": prev_lab,
            "curr": lab,
            "pair": f"{prev_lab}->{lab}",
            "worst_col": int(wc),
            "worst_row": int(wr),
            "max_delta": val,
            "channel": ch,
            "dR": dr_,
            "dG": dg_,
            "dB": db_,
            "dY": dy_,
            "over_count": over_cnt,
            "exceeded": val > a.threshold,
        })
        prev_lab = lab
        prev_frame = curr_frame
        prev_means = curr_means

    if frame_count == 0:
        sys.exit("nothing measured")
    if frame_count < 2:
        sys.exit("grid mode needs at least 2 frames to compare adjacent changes")

    print(f"{'pair':>18} {'cell':>7} {'max|dRGB|':>10} {'ch':>3} {'dR':>7} {'dG':>7} {'dB':>7} {'dY':>7} {'over':>5} {'status':>6}")
    for row in pair_rows:
        st = "FAIL" if row["exceeded"] else "PASS"
        cell_s = f"({row['worst_col']},{row['worst_row']})"
        print(f"{row['pair']:>18} {cell_s:>7} {row['max_delta']:10.2f} {row['channel']:>3} "
              f"{row['dR']:+7.2f} {row['dG']:+7.2f} {row['dB']:+7.2f} {row['dY']:+7.2f} {row['over_count']:5d} {st:>6}")

    worst = max(pair_rows, key=lambda r: r["max_delta"])
    over_pairs = [r for r in pair_rows if r["exceeded"]]
    excl_cnt = int(excl_mask.sum())
    print(f"summary: {len(pair_rows)} pairs ({cols}x{rows} grid, {excl_cnt} excluded cell(s)), "
          f"threshold={a.threshold:.1f}, worst={worst['max_delta']:.2f} ({worst['channel']}) "
          f"at {worst['pair']} cell ({worst['worst_col']},{worst['worst_row']}), "
          f"exceeded={len(over_pairs)}/{len(pair_rows)}")

    if a.csv:
        os.makedirs(os.path.dirname(os.path.abspath(a.csv)), exist_ok=True)
        with open(a.csv, "w", newline="", encoding="utf-8") as f:
            w_ = csv.writer(f)
            w_.writerow(["prev", "curr", "worst_col", "worst_row", "max_delta", "channel", "dR", "dG", "dB", "dY", "over_count", "exceeded"])
            for r in pair_rows:
                w_.writerow([r["prev"], r["curr"], r["worst_col"], r["worst_row"], f"{r['max_delta']:.4f}",
                             r["channel"], f"{r['dR']:.4f}", f"{r['dG']:.4f}", f"{r['dB']:.4f}", f"{r['dY']:.4f}",
                             r["over_count"], int(r["exceeded"])])

    if a.json:
        os.makedirs(os.path.dirname(os.path.abspath(a.json)), exist_ok=True)
        with open(a.json, "w", encoding="utf-8") as f:
            json.dump({
                "grid": {"cols": cols, "rows": rows},
                "frame_size": {"width": w, "height": h},
                "threshold": a.threshold,
                "excluded_cells": [[int(c), int(r)] for r in range(rows) for c in range(cols) if excl_mask[r, c]],
                "worst": worst,
                "exceeded_pairs": len(over_pairs),
                "total_pairs": len(pair_rows),
                "peak_grid": [[round(float(peak_grid[r, c]), 4) for c in range(cols)] for r in range(rows)],
                "pairs": pair_rows,
            }, f, ensure_ascii=False, indent=2)

    if a.heatmap:
        title = os.path.basename(a.src[0])
        render_heatmap(a.heatmap, peak_grid, excl_mask, pair_rows, cols, rows, a.threshold, title)
        print(f"heatmap: {a.heatmap}")

    return 2 if over_pairs else 0


def main():
    sys.stdout.reconfigure(encoding="utf-8", errors="replace")
    ap = argparse.ArgumentParser(description="Measure frame luma/saturation or CxR cell-grid adjacent RGB changes.")
    ap.add_argument("src", nargs="+", help="Video file, frames directory, or image path(s)")
    ap.add_argument("--box", help="Crop box x0,y0,x1,y1 before measuring")
    ap.add_argument("--mask", help="White=measured mask image (region mode)")
    ap.add_argument("--frames", help="0-based frame spec, e.g. 0-387:1 or 10-20,50-60:2")
    ap.add_argument("--csv", help="Write measurements to CSV")
    ap.add_argument("--json", help="Write grid measurements to JSON (--grid mode)")
    ap.add_argument("--grid", help="Cell grid CxR for adjacent RGB jump check, e.g. 16x9")
    ap.add_argument("--threshold", type=float, default=15.0, help="Max allowed cell |dR/dG/dB| per adjacent pair (default 15)")
    ap.add_argument("--exclude", action="append", default=[], help="Exclude box x0,y0,x1,y1 (pixels or 0..1 normalized); repeatable")
    ap.add_argument("--exclude-cells", action="append", default=[], help="Exclude cell coords c,r or c0-c1,r0-r1 (;-separated); repeatable")
    ap.add_argument("--heatmap", help="Optional output PNG path for grid heatmap (not written unless passed)")
    ap.add_argument("--no-heatmap", action="store_true", help=argparse.SUPPRESS)
    a = ap.parse_args()

    box = tuple(int(float(v)) for v in a.box.split(",")) if a.box else None
    frame_iter = iter_frames(a, box)

    if a.grid:
        cols, rows = parse_grid(a.grid)
        sys.exit(run_grid_mode(frame_iter, cols, rows, a))

    mask = None
    rows_out, prev = [], None
    for lab, rgb in frame_iter:
        if a.mask and mask is None:
            mh, mw = rgb.shape[:2]
            mask = np.asarray(Image.open(a.mask).convert("L").resize((mw, mh))) > 127
        ym, yp, sm = stats(rgb, mask)
        dy = None if prev is None else ym - prev
        rows_out.append((lab, ym, yp, sm, dy))
        prev = ym
    if not rows_out:
        sys.exit("nothing measured")
    print(f"{'frame':>12} {'Y mean':>7} {'Y p95':>7} {'Sat':>6} {'ΔY':>7}")
    for lab, ym, yp, sm, dy in rows_out:
        print(f"{lab:>12} {ym:7.1f} {yp:7.1f} {sm:6.1f} {'' if dy is None else f'{dy:+7.1f}'}")
    ys = [r[1] for r in rows_out]
    j = max(range(1, len(rows_out)), key=lambda i: abs(rows_out[i][4]), default=None)
    print(f"summary: {len(rows_out)} measured, Y min {min(ys):.1f} max {max(ys):.1f} mean {sum(ys)/len(ys):.1f}"
          + (f", largest jump {rows_out[j][4]:+.1f} at {rows_out[j][0]}" if j else ""))
    if a.csv:
        os.makedirs(os.path.dirname(os.path.abspath(a.csv)), exist_ok=True)
        with open(a.csv, "w", newline="", encoding="utf-8") as f:
            w_ = csv.writer(f)
            w_.writerow(["frame", "y_mean", "y_p95", "sat", "dy"])
            w_.writerows(rows_out)


if __name__ == "__main__":
    main()
