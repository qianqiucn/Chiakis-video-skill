"""把一个视频切成 <= 19 MiB 的块放进 <输出目录>/p/，写 manifest.json、manifest.js 并复制 review.html 为 index.html。

用法：
  python -I -B -X utf8 make_review.py <输出目录> <视频.mp4> --fps 24 --title "…" [--shots shots.js]
  python -I -B -X utf8 make_review.py --self-test

输出目录结构：
  <输出目录>/
    index.html       (复制自同目录 review.html)
    manifest.json    (HTTP/HTTPS 页面按顺序取回各块拼成原文件)
    manifest.js      (window.T3_REVIEW_MANIFEST = ...; 支持本机 file:/// 直开)
    shots.js         (可选，传入 --shots 时复制)
    p/00.mp4, 01.mp4, ...  (每块 <= 19 MiB)
"""

import argparse
import hashlib
import json
import os
import re
import shutil
import sys
import tempfile

MAX_CHUNK_BYTES = 19 * 1024 * 1024  # 19 MiB 单块上限


def _strip_js_comments_leading(text: str) -> str:
    """去掉开头空白与 // 或 /* */ 注释。"""
    s = text.lstrip("\ufeff")
    i = 0
    n = len(s)
    while i < n:
        while i < n and s[i] in " \t\r\n":
            i += 1
        if i + 1 < n and s[i : i + 2] == "//":
            nl = s.find("\n", i + 2)
            i = n if nl < 0 else nl + 1
        elif i + 1 < n and s[i : i + 2] == "/*":
            end = s.find("*/", i + 2)
            if end < 0:
                raise ValueError("shots.js 块注释未闭合")
            i = end + 2
        else:
            break
    return s[i:]


def _extract_json_value(text: str) -> str:
    """从开头 '{' 或 '[' 按 JSON 字符串与括号配对提取完整 JSON 片段，忽略其后的分号与注释。"""
    s = text.lstrip()
    if not s or s[0] not in "{[":
        return s.rstrip().rstrip(";").rstrip()
    depth = 0
    in_str = False
    esc = False
    for i, ch in enumerate(s):
        if in_str:
            if esc:
                esc = False
            elif ch == "\\":
                esc = True
            elif ch == '"':
                in_str = False
        else:
            if ch == '"':
                in_str = True
            elif ch in "{[":
                depth += 1
            elif ch in "}]":
                depth -= 1
                if depth == 0:
                    return s[: i + 1]
    return s


def parse_shots_text(raw: str) -> dict:
    """解析 window.T3_SHOTS = { ... }; 或纯 JSON，返回规范字典 {version, fps, shots, raw}。"""
    s = _strip_js_comments_leading(raw)
    m = re.match(r"^(?:(?:var|let|const)\s+)?(?:window\.)?T3_SHOTS\s*=\s*", s)
    if m:
        s = s[m.end() :]
        s = _strip_js_comments_leading(s)
    s = _extract_json_value(s)
    data = json.loads(s)

    if isinstance(data, list):
        shots_raw = data
        version = 1
        fps = None
        raw_obj = {"version": 1, "shots": shots_raw}
    elif isinstance(data, dict):
        shots_raw = data.get("shots", [])
        if not isinstance(shots_raw, list):
            raise ValueError("shots.js 的 shots 字段必须是数组")
        version = data.get("version", 1)
        fps = data.get("fps")
        raw_obj = data
    else:
        raise ValueError("shots.js 根节点必须是对象或数组")

    canonical = []
    for idx, item in enumerate(shots_raw):
        if not isinstance(item, dict):
            raise ValueError(f"shots[{idx}] 必须是对象")
        sid = item.get("id")
        if not isinstance(sid, str) or not sid.strip():
            raise ValueError(f"shots[{idx}] 缺少有效的 id")
        fr = item.get("from")
        to = item.get("to")
        if not isinstance(fr, (int, float)) or isinstance(fr, bool):
            raise ValueError(f"shots[{idx}] ({sid}) 缺少数字 from")
        if not isinstance(to, (int, float)) or isinstance(to, bool):
            raise ValueError(f"shots[{idx}] ({sid}) 缺少数字 to")
        fr_i = int(round(fr))
        to_i = int(round(to))
        if to_i < fr_i:
            raise ValueError(f"shots[{idx}] ({sid}) 的 to ({to_i}) 小于 from ({fr_i})")
        entry = dict(item)
        entry["id"] = sid.strip()
        entry["from"] = fr_i
        entry["to"] = to_i
        canonical.append(entry)

    return {"version": version, "fps": fps, "shots": canonical, "raw": raw_obj}


def parse_shots_file(path: str) -> tuple[dict, str]:
    with open(path, "r", encoding="utf-8") as f:
        raw = f.read()
    return parse_shots_text(raw), raw


def _format_fps(fps: float):
    if abs(fps - round(fps)) < 1e-9:
        return int(round(fps))
    return float(fps)


def _safe_js_json(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, indent=1).replace("</", "<\\/")


def build_review(
    out_dir: str,
    video_path: str,
    fps: float | None = None,
    title: str | None = None,
    shots_path: str | None = None,
    chunk_bytes: int = MAX_CHUNK_BYTES,
    template_html: str | None = None,
) -> dict:
    if not os.path.isfile(video_path):
        raise FileNotFoundError(f"找不到视频文件：{video_path}")
    if chunk_bytes < 1 or chunk_bytes > MAX_CHUNK_BYTES:
        raise ValueError(f"分块大小必须在 1..{MAX_CHUNK_BYTES} 字节之间，收到：{chunk_bytes}")

    src_size = os.path.getsize(video_path)
    if src_size <= 0:
        raise ValueError(f"视频文件为空：{video_path}")

    shots_info = None
    shots_raw = None
    if shots_path:
        if not os.path.isfile(shots_path):
            raise FileNotFoundError(f"找不到镜头表文件：{shots_path}")
        shots_info, shots_raw = parse_shots_file(shots_path)

    if fps is None:
        if shots_info and isinstance(shots_info.get("fps"), (int, float)) and shots_info["fps"] > 0:
            fps = float(shots_info["fps"])
        else:
            fps = 24.0
    if fps <= 0:
        raise ValueError(f"fps 必须大于 0，收到：{fps}")

    if template_html is None:
        template_html = os.path.join(os.path.dirname(os.path.abspath(__file__)), "review.html")
    if not os.path.isfile(template_html):
        raise FileNotFoundError(f"找不到审片页模板：{template_html}")

    os.makedirs(out_dir, exist_ok=True)
    parts_dir = os.path.join(out_dir, "p")
    os.makedirs(parts_dir, exist_ok=True)

    # 清理旧块
    for entry in os.listdir(parts_dir):
        full = os.path.join(parts_dir, entry)
        if os.path.isfile(full):
            os.remove(full)

    # 分块写入并同步计算完整 SHA-256
    hasher = hashlib.sha256()
    parts = []
    written = 0
    with open(video_path, "rb") as fi:
        while True:
            buf = fi.read(chunk_bytes)
            if not buf:
                break
            hasher.update(buf)
            rel_name = "p/%02d.mp4" % len(parts)
            part_path = os.path.join(out_dir, rel_name)
            with open(part_path, "wb") as fo:
                fo.write(buf)
            parts.append({"path": rel_name, "size": len(buf)})
            written += len(buf)

    if written != src_size:
        raise RuntimeError(f"分块总字节数与原视频不一致：{written} != {src_size}")

    sha256_hex = hasher.hexdigest()
    fingerprint = sha256_hex[:8]
    filename = os.path.basename(video_path)
    final_title = title.strip() if isinstance(title, str) and title.strip() else os.path.splitext(filename)[0]

    manifest = {
        "version": 1,
        "title": final_title,
        "filename": filename,
        "size": written,
        "sha256": sha256_hex,
        "fingerprint": fingerprint,
        "fps": _format_fps(fps),
        "parts": parts,
    }

    dst_shots = os.path.join(out_dir, "shots.js")
    if shots_info is not None:
        manifest["shots"] = shots_info["shots"]
        manifest["shotsFile"] = "shots.js"
        # 复制 shots.js（若源文件是纯 JSON，则包装为 window.T3_SHOTS = ...; 以兼容 <script src="shots.js">）
        if os.path.abspath(shots_path) != os.path.abspath(dst_shots):
            stripped = _strip_js_comments_leading(shots_raw)
            if re.match(r"^(?:(?:var|let|const)\s+)?(?:window\.)?T3_SHOTS\s*=", stripped):
                shutil.copyfile(shots_path, dst_shots)
            else:
                with open(dst_shots, "w", encoding="utf-8", newline="\n") as fs:
                    fs.write("window.T3_SHOTS = " + _safe_js_json(shots_info["raw"]) + ";\n")
    else:
        if os.path.isfile(dst_shots):
            os.remove(dst_shots)

    # 写 manifest.json
    manifest_json_path = os.path.join(out_dir, "manifest.json")
    with open(manifest_json_path, "w", encoding="utf-8", newline="\n") as fm:
        json.dump(manifest, fm, ensure_ascii=False, indent=1)
        fm.write("\n")

    # 写 manifest.js（供 file:/// 直开）
    manifest_js_path = os.path.join(out_dir, "manifest.js")
    with open(manifest_js_path, "w", encoding="utf-8", newline="\n") as fjs:
        fjs.write("window.T3_REVIEW_MANIFEST = " + _safe_js_json(manifest) + ";\n")

    # 复制 review.html -> index.html
    dst_html = os.path.join(out_dir, "index.html")
    if os.path.abspath(template_html) != os.path.abspath(dst_html):
        shutil.copyfile(template_html, dst_html)

    return manifest


def run_self_test() -> int:
    """内置自测：验证分块、拼回字节核对、SHA-256 指纹、shots.js（JS 赋值与纯 JSON）、manifest.json/js 与 index.html。"""
    with tempfile.TemporaryDirectory(prefix="chiaki_make_review_test_") as tmp:
        src_video = os.path.join(tmp, "sample_clip.mp4")
        # 构造 100 KiB 伪二进制测试数据，按 32 KiB 切成 4 块
        payload = bytes((i * 31 + 17) & 0xFF for i in range(100 * 1024 + 123))
        with open(src_video, "wb") as f:
            f.write(payload)
        expected_sha = hashlib.sha256(payload).hexdigest()

        # 1) 测试第 1 版定稿 window.T3_SHOTS = {...}; 格式（含 cues 数组、text、tracks、trans、未知键、同行尾注释与逐字节保留）
        shots_js = os.path.join(tmp, "shots.js")
        shots_js_src = (
            "// test shots v1\n"
            "window.T3_SHOTS = {\n"
            '  "version": 1, "fps": 24, "z_unknown_top": {"keep": true},\n'
            '  "shots": [\n'
            '    {"id": "A01", "from": 0, "to": 29, "act": "A", "world": "W0", "kind": "2D", "what": "开场", "cut": "hard", "custom_k": 7},\n'
            '    {"id": "B22", "from": 30, "to": 60, "act": "B", "world": "B10", "kind": "3D", "what": "栈桥起点，夜海", "cut": "hard",\n'
            '     "trans": {"kind": "fade", "from": 58, "to": 60}, "text": ["b22_caption"], "params": {"pushIn": 0.12}}\n'
            "  ],\n"
            '  "cues": {"drop": 19, "c01_beats": [30, 38, 46, 54]},\n'
            '  "text": {"b22_caption": {"str": "整份证明，一共 175,187 个文件。", "lang": "zh", "role": "caption", "from": 32, "to": 58, "src": "https://example.com/a/*b*/"}},\n'
            '  "tracks": {"phrases": [{"id": "P7", "from": 30, "to": 60, "label": "", "params": {}}]}\n'
            "}; // trailing inline comment }\n"
        )
        with open(shots_js, "w", encoding="utf-8", newline="\n") as f:
            f.write(shots_js_src)

        out1 = os.path.join(tmp, "out1")
        # 预置一个旧残留块，确认会被清理
        os.makedirs(os.path.join(out1, "p"), exist_ok=True)
        with open(os.path.join(out1, "p", "99.mp4"), "wb") as f:
            f.write(b"stale")

        m1 = build_review(
            out_dir=out1,
            video_path=src_video,
            fps=24,
            title="测试成片",
            shots_path=shots_js,
            chunk_bytes=32 * 1024,
        )
        assert not os.path.exists(os.path.join(out1, "p", "99.mp4")), "旧分块未被清理"
        assert len(m1["parts"]) == 4, f"期望 4 块，实得 {len(m1['parts'])}"
        assert m1["sha256"] == expected_sha
        assert m1["fingerprint"] == expected_sha[:8]
        assert m1["size"] == len(payload)
        assert m1["fps"] == 24
        assert m1["title"] == "测试成片"
        assert m1["filename"] == "sample_clip.mp4"
        assert len(m1["shots"]) == 2 and m1["shots"][1]["id"] == "B22"

        # 核对拼回字节与原文件逐字节一致
        rebuilt = bytearray()
        for p in m1["parts"]:
            with open(os.path.join(out1, p["path"]), "rb") as fp:
                chunk = fp.read()
                assert len(chunk) == p["size"]
                rebuilt.extend(chunk)
        assert bytes(rebuilt) == payload, "分块拼回与原文件字节不一致"
        assert os.path.isfile(os.path.join(out1, "index.html"))
        assert os.path.isfile(os.path.join(out1, "manifest.json"))
        assert os.path.isfile(os.path.join(out1, "manifest.js"))
        assert os.path.isfile(os.path.join(out1, "shots.js"))
        with open(os.path.join(out1, "shots.js"), "rb") as f:
            assert f.read() == open(shots_js, "rb").read(), "copied shots.js 未逐字节原样保留"
        assert m1["shots"][0]["custom_k"] == 7, "manifest.shots 丢失了未知键"

        # 核对 manifest.js 去掉前缀后等于 manifest.json
        with open(os.path.join(out1, "manifest.js"), "r", encoding="utf-8") as f:
            js_text = f.read().strip()
        assert js_text.startswith("window.T3_REVIEW_MANIFEST = ") and js_text.endswith(";")
        m1_from_js = json.loads(js_text[len("window.T3_REVIEW_MANIFEST = ") : -1])
        assert m1_from_js == m1

        # 2) 测试纯 JSON 格式 shots + 单块
        shots_json = os.path.join(tmp, "shots.json")
        with open(shots_json, "w", encoding="utf-8") as f:
            json.dump({"version": 1, "fps": 30, "shots": [{"id": "S01", "from": 0, "to": 10}]}, f)
        out2 = os.path.join(tmp, "out2")
        m2 = build_review(out_dir=out2, video_path=src_video, fps=None, title="纯JSON镜头表", shots_path=shots_json)
        assert len(m2["parts"]) == 1
        assert m2["fps"] == 30
        assert len(m2["shots"]) == 1 and m2["shots"][0]["id"] == "S01"
        with open(os.path.join(out2, "shots.js"), "r", encoding="utf-8") as f:
            s2_txt = f.read()
        assert s2_txt.startswith("window.T3_SHOTS = ")

    print("make_review.py --self-test: OK (chunking, reassembly, sha256, shots.js/json, manifest.json/js, index.html)")
    return 0


def main(argv=None) -> int:
    parser = argparse.ArgumentParser(
        prog="make_review.py",
        description="把视频切成 <= 19 MiB 分块并生成单文件中文审片页包（manifest.json / manifest.js / index.html）。",
    )
    parser.add_argument("out_dir", nargs="?", help="输出目录（生成 index.html、manifest.json、manifest.js、p/*.mp4）")
    parser.add_argument("video", nargs="?", help="源视频 .mp4 路径")
    parser.add_argument("--fps", type=float, default=None, help="视频帧率（默认 24；未指定时优先读 shots.js 的 fps）")
    parser.add_argument("--title", type=str, default=None, help="片名（显示在页面顶部与修改单第一行）")
    parser.add_argument("--shots", type=str, default=None, help="可选镜头表路径（shots.js 或纯 JSON）")
    parser.add_argument(
        "--chunk-bytes",
        type=int,
        default=MAX_CHUNK_BYTES,
        help=f"单块最大字节数（默认 {MAX_CHUNK_BYTES} = 19 MiB，上限 19 MiB）",
    )
    parser.add_argument("--self-test", action="store_true", help="运行内置自测并退出")

    args = parser.parse_args(argv)
    if args.self_test:
        return run_self_test()

    if not args.out_dir or not args.video:
        parser.error("需要提供 <输出目录> 和 <视频.mp4>（或使用 --self-test）")

    manifest = build_review(
        out_dir=args.out_dir,
        video_path=args.video,
        fps=args.fps,
        title=args.title,
        shots_path=args.shots,
        chunk_bytes=args.chunk_bytes,
    )
    shots_msg = f", shots={len(manifest['shots'])}" if "shots" in manifest else ""
    print(
        f"review ready: {len(manifest['parts'])} part(s), {manifest['size']} bytes, "
        f"fps={manifest['fps']}, sha256={manifest['fingerprint']}{shots_msg} -> {args.out_dir}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
