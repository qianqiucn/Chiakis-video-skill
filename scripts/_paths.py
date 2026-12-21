"""本机的东西放在哪：环境变量 → ~/.chiaki-video/config.json → 常见位置。别处不写死路径，都来这里问。
python -X utf8 scripts/_paths.py            看现在各样东西找到了哪
python -X utf8 scripts/_paths.py set 键 值   写进 config.json（键见 KEYS）"""
import glob, json, os, shutil, sys
from pathlib import Path

HOME = Path.home() / ".chiaki-video"
CONFIG = HOME / "config.json"
KEYS = {"ffmpeg": "ffmpeg 程序", "chrome": "Chrome 或 Edge 程序", "blender": "Blender 程序", "vision_python": "装了抠图、深度这些包的 Python",
        "pylibs": "额外的 Python 包文件夹", "fonts": "字体库文件夹", "library": "素材库文件夹", "assets3d": "3D 素材文件夹",
        "media": "下载缓存文件夹", "footage": "自己的实拍素材文件夹", "hf_home": "模型缓存文件夹", "queue": "渲染排队用的锁文件夹"}


def conf():
    try: return json.loads(CONFIG.read_text("utf-8"))
    except (OSError, ValueError): return {}


def get(key, default=""):
    v = os.environ.get("CHIAKI_" + key.upper(), "").strip() or str(conf().get(key, "")).strip()
    return os.path.expanduser(v) if v else default


def folder(key, name):
    return Path(get(key) or HOME / name)


def pylibs():
    p = get("pylibs")
    if p and os.path.isdir(p) and p not in sys.path: sys.path.insert(0, p)
    return p


def ffmpeg(explicit=None, need=True):
    for p in (explicit, get("ffmpeg"), shutil.which("ffmpeg")):
        if p and os.path.exists(p): return p
    hits = glob.glob(os.path.join(get("pylibs") or "?", "imageio_ffmpeg", "binaries", "ffmpeg*"))
    if hits: return hits[0]
    try:
        import imageio_ffmpeg
        return imageio_ffmpeg.get_ffmpeg_exe()
    except Exception: pass
    if need: sys.exit("找不到 ffmpeg：装好放进 PATH，或运行 _paths.py set ffmpeg 完整路径")
    return ""


def blender():
    p = get("blender") or shutil.which("blender")
    if p: return p
    hits = sorted(glob.glob("C:/Program Files/Blender Foundation/Blender */blender.exe")) + glob.glob("/Applications/Blender.app/Contents/MacOS/Blender")
    return hits[-1] if hits else ""


if __name__ == "__main__":
    sys.stdout.reconfigure(encoding="utf-8")
    if len(sys.argv) == 4 and sys.argv[1] == "set":
        if sys.argv[2] not in KEYS: sys.exit("没有这个键，可用：" + "、".join(KEYS))
        c = conf(); c[sys.argv[2]] = sys.argv[3]; HOME.mkdir(exist_ok=True); CONFIG.write_text(json.dumps(c, ensure_ascii=False, indent=1), "utf-8")
    found = {"ffmpeg": ffmpeg(need=False), "blender": blender(), "fonts": folder("fonts", "fonts"), "library": folder("library", "library"), "assets3d": folder("assets3d", "assets3d"), "media": folder("media", "media")}
    for k, what in KEYS.items(): print(f"{k:14}{what:24}{found.get(k) or get(k) or ('没设，会自动找' if k == 'chrome' else '没设')}")
