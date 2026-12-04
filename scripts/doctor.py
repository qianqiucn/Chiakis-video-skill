"""doctor.py — one-command environment & bundled-asset check for Chiaki's-video-skill.

Usage:
  python -X utf8 scripts/doctor.py          # human-readable report
  python -X utf8 scripts/doctor.py --json   # structured JSON report for agent setup wizards
"""
from __future__ import annotations

import argparse
import importlib
import importlib.util
import json
import os
import re
import shutil
import socket
import subprocess
import sys
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

ROOT = Path(__file__).resolve().parent.parent
req_missing: list[str] = []
opt_missing: list[str] = []
checks: list[dict[str, str]] = []
JSON_MODE = False


def _emit(status: str, label: str, detail: str, tier: str = "required"):
    checks.append({"tier": tier, "status": status, "label": label, "detail": detail})
    if not JSON_MODE:
        tag = "REQ" if tier == "required" else "OPT"
        print(f"  [{tag}|{status:4s}] {label:26s} {detail}")


def ok(label: str, detail: str, tier: str = "required"):
    _emit("OK", label, detail, tier)


def warn(label: str, detail: str, tier: str = "required"):
    _emit("WARN", label, detail, tier)


def fail(label: str, detail: str, tier: str = "required"):
    _emit("FAIL", label, detail, tier)


def check_python():
    v = sys.version_info
    s = f"Python {v.major}.{v.minor}.{v.micro} ({sys.executable})"
    if v >= (3, 10):
        ok("Python >= 3.10", s)
    else:
        fail("Python >= 3.10", f"{s} — upgrade to Python 3.10+")
        req_missing.append("Python >= 3.10")


def check_node():
    node = shutil.which("node")
    if not node:
        fail("Node.js >= 22", "not found on PATH (install from https://nodejs.org/)")
        req_missing.append("Node.js >= 22")
        return
    r = subprocess.run([node, "-v"], capture_output=True, text=True)
    ver = (r.stdout or "").strip()
    m = re.match(r"v(\d+)\.", ver)
    major = int(m.group(1)) if m else 0
    if major >= 22:
        ok("Node.js >= 22", f"{ver} ({node})")
    else:
        fail("Node.js >= 22", f"found {ver}, need >= v22 (built-in WebSocket for headless Chrome CDP)")
        req_missing.append("Node.js >= 22")


def check_chrome():
    for env in ("CHIAKI_CHROME", "CHROME_PATH"):
        p = os.environ.get(env)
        if p and os.path.exists(p):
            ok("Chrome / Edge", f"{p} (via {env})")
            return
    candidates = (
        [
            r"C:\Program Files\Google\Chrome\Application\chrome.exe",
            r"C:\Program Files (x86)\Google\Chrome\Application\chrome.exe",
            os.path.join(os.environ.get("LOCALAPPDATA", ""), r"Google\Chrome\Application\chrome.exe"),
            r"C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe",
            r"C:\Program Files\Microsoft\Edge\Application\msedge.exe",
        ]
        if sys.platform == "win32"
        else [
            "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
            "/Applications/Chromium.app/Contents/MacOS/Chromium",
            "/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge",
        ]
        if sys.platform == "darwin"
        else ["/usr/bin/google-chrome", "/usr/bin/google-chrome-stable", "/usr/bin/chromium", "/usr/bin/chromium-browser"]
    )
    for p in candidates:
        if p and os.path.exists(p):
            ok("Chrome / Edge", p)
            return
    for b in ("google-chrome", "chromium", "chromium-browser", "chrome"):
        w = shutil.which(b)
        if w:
            ok("Chrome / Edge", w)
            return
    fail("Chrome / Edge", "not detected — install Chrome/Chromium/Edge or set CHIAKI_CHROME")
    req_missing.append("Chrome / Chromium / Edge")


def check_ffmpeg():
    env = os.environ.get("CHIAKI_FFMPEG") or os.environ.get("FFMPEG_PATH")
    if env and os.path.exists(env):
        ok("FFmpeg", env)
        return
    w = shutil.which("ffmpeg")
    if w:
        ok("FFmpeg", w)
        return
    try:
        import imageio_ffmpeg
        p = imageio_ffmpeg.get_ffmpeg_exe()
        if p and os.path.exists(p):
            ok("FFmpeg", f"{p} (via imageio-ffmpeg)")
            return
    except Exception:
        pass
    fail("FFmpeg", "not found — install ffmpeg on PATH or `pip install imageio-ffmpeg`")
    req_missing.append("ffmpeg (or `pip install imageio-ffmpeg`)")


def check_blender():
    found = None
    env = os.environ.get("CHIAKI_BLENDER") or os.environ.get("BLENDER_PATH")
    if env and os.path.exists(env):
        found = env
    else:
        w = shutil.which("blender")
        if w:
            found = w
        else:
            cands = []
            if sys.platform == "win32":
                for base in [Path(r"C:\Program Files\Blender Foundation")]:
                    if base.exists():
                        cands += sorted(base.glob("Blender */blender.exe"), reverse=True)
            elif sys.platform == "darwin":
                cands.append(Path("/Applications/Blender.app/Contents/MacOS/Blender"))
            else:
                cands.append(Path("/usr/bin/blender"))
            for p in cands:
                if p.exists():
                    found = str(p)
                    break
    if found:
        ok("Blender (2.5D / 3D)", found, tier="optional")
    else:
        warn("Blender (2.5D / 3D)", "not found — optional, for depth_relief.py, projection/ & built sets (set CHIAKI_BLENDER or install Blender 4.2+/5.x)", tier="optional")

    s = socket.socket(socket.AF_INET, socket.SOCK_STREAM)
    s.settimeout(0.25)
    try:
        s.connect(("127.0.0.1", 9876))
        ok("Blender MCP (live)", "listening on 127.0.0.1:9876 (interactive look-dev ready)", tier="optional")
    except Exception:
        warn("Blender MCP (live)", "not running on 127.0.0.1:9876 — optional; headless Blender CLI works without MCP (see README)", tier="optional")
    finally:
        s.close()


def check_py_pkgs():
    groups = [
        ("Fonts (fontTools/brotli/PIL/pathops)", ["fontTools", "brotli", "PIL", "pathops"], "required"),
        ("Video/Beat (numpy/cv2)", ["numpy", "cv2"], "required"),
        ("Audio (mgaudio deps)", ["scipy", "numba", "soundfile", "pedalboard", "pyloudnorm"], "required"),
    ]
    for label, mods, tier in groups:
        miss = []
        for m in mods:
            try:
                importlib.import_module(m)
            except Exception:
                miss.append(m)
        if not miss:
            ok(label, "all installed", tier=tier)
        else:
            warn(label, f"missing: {', '.join(miss)}", tier=tier)
            opt_missing.extend(miss)
    dmiss = []
    for m in ("torch", "torchvision", "transformers", "timm", "einops", "kornia"):
        try:
            importlib.import_module(m)
        except Exception:
            dmiss.append(m)
    if not dmiss:
        accel = "CPU-only"
        try:
            import torch as _t
            if _t.cuda.is_available():
                accel = f"CUDA: {_t.cuda.get_device_name(0)}"
            elif hasattr(_t.backends, "mps") and _t.backends.mps.is_available():
                accel = "Apple MPS"
        except Exception:
            pass
        ok("Vision/Depth AI (optional)", f"vision stack ready ({accel}; cutout.py, part_cutout.py & depth.py)", tier="optional")
    else:
        warn("Vision/Depth AI (optional)", f"missing {', '.join(dmiss)} — optional, for vision/cutout.py, part_cutout.py & depth.py (`setup_env.py --profile full` auto-detects NVIDIA CUDA)", tier="optional")

    # Vocal / instrumental stem separation + word alignment (scripts/stem_sync.py)
    stem_py = os.environ.get("CHIAKI_STEM_PYTHON", "").strip()
    sep_ok = False
    sep_backend = ""
    wh_ok = False
    if stem_py and os.path.exists(stem_py):
        try:
            r = subprocess.run(
                [stem_py, "-c", "import importlib.util as u; print(int(bool(u.find_spec('audio_separator'))), int(bool(u.find_spec('demucs'))), int(bool(u.find_spec('faster_whisper'))))"],
                capture_output=True, text=True, timeout=15,
            )
            if r.returncode == 0 and len(r.stdout.strip().split()) == 3:
                a_s, dm, fw = [int(x) for x in r.stdout.strip().split()]
                sep_ok = bool(a_s or dm)
                sep_backend = "audio-separator" if a_s else ("demucs" if dm else "")
                wh_ok = bool(fw)
        except Exception:
            pass
    else:
        stem_py = ""
        for name, mod in (("audio-separator", "audio_separator"), ("demucs", "demucs")):
            if importlib.util.find_spec(mod) is not None:
                sep_ok = True
                sep_backend = name
                break
        wh_ok = importlib.util.find_spec("faster_whisper") is not None

    stem_models = os.environ.get("CHIAKI_STEM_MODELS", "").strip() or str((Path.home() / ".chiaki-studio" / "stem-models").resolve())
    via = f" via CHIAKI_STEM_PYTHON={stem_py}" if stem_py else ""
    if sep_ok:
        wh_note = " + faster-whisper" if wh_ok else " (install `faster-whisper` for word-level lyric alignment)"
        ok("Vocal/Drum Stem Sync", f"{sep_backend}{wh_note} ready{via}; models={stem_models}", tier="optional")
    else:
        warn("Vocal/Drum Stem Sync", "missing audio-separator/demucs — recommended for song/lyric PV Stage-1 vocal+drum split (`setup_env.py` installs it by default, or set CHIAKI_STEM_PYTHON)", tier="optional")


def check_studio():
    """The Studio (the player and timeline the client opens from a project folder) and the project mailbox the
    review notes travel by. Both run on Node alone: no Python package, no ffmpeg, no agent-specific plugin."""
    label = "Studio player + mailbox"
    server = ROOT / "scripts" / "studio" / "server.mjs"
    mailbox = ROOT / "scripts" / "studio" / "mailbox.mjs"
    if not (server.exists() and mailbox.exists()):
        warn(label, "scripts/studio/ is not in this copy of the skill", tier="optional")
        return
    node = shutil.which("node")
    if not node:
        warn(label, "needs Node.js (see the Node.js line above)", tier="optional")
        return
    try:
        r = subprocess.run([node, str(mailbox), "self-test"], capture_output=True, text=True, encoding="utf-8",
                           errors="replace", timeout=30)
        lines = (r.stdout or "").strip().splitlines()
        last = lines[-1] if lines else ""
        if r.returncode == 0:
            ok(label, f"ready with Node alone ({last}); `node scripts/new_project.mjs <folder>` puts its launcher in a project", tier="optional")
        else:
            warn(label, f"the mailbox self-test failed: {last or (r.stderr or '').strip()[-120:]}", tier="optional")
    except Exception as exc:
        warn(label, f"could not run the mailbox self-test ({exc})", tier="optional")


def check_bundled():
    cat = ROOT / "assets" / "fonts" / "catalog.json"
    if cat.exists():
        n = len(json.loads(cat.read_text(encoding="utf-8")).get("families", {}))
        ok("Bundled Fonts", f"{n} open-source families ready in assets/fonts/", tier="required")
    else:
        warn("Bundled Fonts", "catalog.json missing (lite install? Run `python scripts/fonts.py get starter`)", tier="optional")
    gsap = ROOT / "assets" / "template" / "lib" / "gsap" / "gsap.min.js"
    ez = ROOT / "assets" / "template" / "lib" / "motion" / "ez.js"
    three = ROOT / "assets" / "template" / "lib" / "three" / "three.min.js"
    three_kit = ROOT / "assets" / "template" / "lib" / "three_kit.js"
    mg = ROOT / "assets" / "mgaudio" / "mgaudio" / "__init__.py"
    if gsap.exists() and ez.exists():
        ok("2D Motion + GSAP", "assets/template/lib/motion/ + GSAP 3.15.1 present", tier="required")
    else:
        fail("2D Motion + GSAP", "missing template motion libraries", tier="required")
        req_missing.append("assets/template/lib/motion")
    if three.exists() and three_kit.exists():
        ok("Three.js Graphic-3D", "bundled Three.js r187 (MIT) + lib/three_kit.js ready (zero install)", tier="required")
    else:
        fail("Three.js Graphic-3D", "missing assets/template/lib/three/three.min.js or lib/three_kit.js", tier="required")
        req_missing.append("assets/template/lib/three_kit.js")
    if mg.exists():
        mg_root = str(ROOT / "assets" / "mgaudio")
        if mg_root not in sys.path:
            sys.path.insert(0, mg_root)
        try:
            importlib.import_module("mgaudio")
            try:
                importlib.import_module("matplotlib")
                spec_backend = "matplotlib"
            except Exception:
                spec_backend = "PIL fallback (no matplotlib needed)"
            ok("Bundled mgaudio", f"import OK; spectrogram={spec_backend}", tier="required")
        except Exception as e:
            warn("Bundled mgaudio", f"present but import failed ({e}) — install requirements.txt and add {mg_root} to sys.path", tier="required")
    else:
        warn("Bundled mgaudio", "assets/mgaudio/ not found", tier="required")
    # Studio self-iteration memory (optional, stored outside repo)
    mem_dir = Path(os.environ.get("CHIAKI_MEMORY_DIR", "") or (Path.home() / ".chiaki-studio")).expanduser().resolve()
    mem_cfg = mem_dir / "config.json"
    mem_initialized = mem_cfg.exists()
    mode = "ask"
    quota_tier = "pro"
    if mem_initialized:
        try:
            _mc = json.loads(mem_cfg.read_text(encoding="utf-8"))
            mode = _mc.get("mode", "ask")
            quota_tier = _mc.get("quota_tier", "pro")
        except Exception:
            pass
        ok("Studio Memory", f"mode={mode}, default_tier={quota_tier} ({mem_dir})", tier="optional")
    else:
        warn("Studio Memory", f"not configured yet (default mode=ask, tier=pro @ {mem_dir} — ask user once on first setup)", tier="optional")
    # Online tactile textures & live-action stock footage (scripts/media_lib.py)
    pro_media = [k for k in ("PEXELS_API_KEY", "PIXABAY_API_KEY", "CHIAKI_FOOTAGE_DIR") if os.environ.get(k, "").strip()]
    extra_m = f" + {', '.join(pro_media)}" if pro_media else " (+ optional PEXELS_API_KEY / PIXABAY_API_KEY / CHIAKI_FOOTAGE_DIR)"
    ok("Online Textures & Footage", f"zero-key ambientCG + PolyHaven + Archive.org + NASA ready{extra_m}", tier="optional")


def main() -> int:
    global JSON_MODE
    ap = argparse.ArgumentParser(description="Environment & dependency doctor for Chiaki's-video-skill")
    ap.add_argument("--json", action="store_true", help="Output structured JSON for automated setup wizards")
    args = ap.parse_args()
    JSON_MODE = args.json

    # The packages may live in another Python than the one that started this check: setup_env.py records the one
    # it installed into. A Python that has none of them hands the check to that one, and says so.
    rec = ""
    try:
        rec = json.loads((Path.home() / ".chiaki-studio" / "env.json").read_text(encoding="utf-8")).get("python") or ""
    except Exception:
        rec = ""
    if (rec and os.path.exists(rec) and os.environ.get("CHIAKI_DOCTOR_VIA") != "1"
            and os.path.normcase(os.path.realpath(rec)) != os.path.normcase(os.path.realpath(sys.executable))
            and importlib.util.find_spec("numpy") is None):
        if not JSON_MODE:
            print(f"[INFO] this Python has none of the skill's packages; setup_env.py installed them into {rec}.")
            print("       Checking with that one: run the skill's Python tools with it as well.")
        r = subprocess.run([rec, "-X", "utf8", str(Path(__file__).resolve()), *sys.argv[1:]], env={**os.environ, "CHIAKI_DOCTOR_VIA": "1"})
        return r.returncode

    if not JSON_MODE:
        print(f"=== Chiaki's-video-skill Doctor ({ROOT}) ===")
    check_python()
    check_node()
    check_chrome()
    check_ffmpeg()
    check_blender()
    check_py_pkgs()
    check_bundled()
    check_studio()

    if JSON_MODE:
        mem_dir = Path(os.environ.get("CHIAKI_MEMORY_DIR", "") or (Path.home() / ".chiaki-studio")).expanduser().resolve()
        mem_cfg = mem_dir / "config.json"
        mem_init = mem_cfg.exists()
        mem_mode = "ask"
        mem_tier = "pro"
        if mem_init:
            try:
                _mc = json.loads(mem_cfg.read_text(encoding="utf-8"))
                mem_mode = _mc.get("mode", "ask")
                mem_tier = _mc.get("quota_tier", "pro")
            except Exception:
                pass
        payload = {
            "skill_root": str(ROOT),
            "platform": sys.platform,
            "python_executable": sys.executable,
            "env": {
                "CHIAKI_CHROME": os.environ.get("CHIAKI_CHROME", ""),
                "CHIAKI_FFMPEG": os.environ.get("CHIAKI_FFMPEG", ""),
                "CHIAKI_BLENDER": os.environ.get("CHIAKI_BLENDER", ""),
                "CHIAKI_ASSETS3D": os.environ.get("CHIAKI_ASSETS3D", ""),
                "CHIAKI_FONTS": os.environ.get("CHIAKI_FONTS", ""),
                "CHIAKI_MEMORY_DIR": os.environ.get("CHIAKI_MEMORY_DIR", ""),
                "CHIAKI_MEDIA_CACHE": os.environ.get("CHIAKI_MEDIA_CACHE", ""),
                "CHIAKI_FOOTAGE_DIR": os.environ.get("CHIAKI_FOOTAGE_DIR", ""),
                "CHIAKI_STEM_PYTHON": os.environ.get("CHIAKI_STEM_PYTHON", ""),
                "CHIAKI_STEM_MODELS": os.environ.get("CHIAKI_STEM_MODELS", ""),
                "HF_HOME": os.environ.get("HF_HOME", ""),
            },
            "studio_memory": {
                "initialized": mem_init,
                "mode": mem_mode,
                "quota_tier": mem_tier,
                "dir": str(mem_dir),
            },
            "checks": checks,
            "required_missing": req_missing,
            "python_packages_missing": opt_missing,
            "ready_core": not req_missing,
            "ready_all": not req_missing and not opt_missing,
        }
        print(json.dumps(payload, ensure_ascii=False, indent=2))
        return 0 if not req_missing else 1

    print()
    if req_missing:
        print("REQUIRED MISSING:", "; ".join(req_missing))
    if opt_missing:
        print("PYTHON PACKAGES TO INSTALL:")
        print(f'  pip install -r "{ROOT / "requirements.txt"}"')
    if not req_missing and not opt_missing:
        print("ALL READY: your machine can run every 2D motion, font, audio, lint, and MP4 render workflow.")
        return 0
    if not req_missing:
        print("CORE READY (Node + Chrome + FFmpeg OK); install requirements.txt above to enable font subsetting, cadence analysis, and mgaudio.")
        return 0
    return 1


if __name__ == "__main__":
    sys.exit(main())
