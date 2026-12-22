"""library.py：素材库。转场件、光效叠层、纹理、音效、模型、字体都装在「包」里，一包一个 zip，用到哪包下哪包。

  python -X utf8 scripts/library.py source <index.json 的网址或路径>   再加一个素材库的地址；自带的那个不用加
  python -X utf8 scripts/library.py list                               有哪些包、装了没有、多大
  python -X utf8 scripts/library.py get <包名…|all> [--yes]            下载并装好；不带 --yes 只报要下多少
  python -X utf8 scripts/library.py update [--yes]                     有新版的包一起更新
  python -X utf8 scripts/library.py find "横着推走旧画面" [--kind transition] [--json]
  python -X utf8 scripts/library.py take <件号> <工程文件夹> [--size 960] [--start N --count N] [--resample]
  python -X utf8 scripts/library.py check <包文件夹>                   整理素材的人用：查清单写得对不对
  python -X utf8 scripts/library.py pack <包文件夹> --out <发布文件夹>  整理素材的人用：打成 zip，并写进 index.json

装在 ~/.chiaki-video/library（环境变量 CHIAKI_LIBRARY 或 _paths.py set library 可改）。清单怎么写见 references/素材库.md。
下载：断了接着下，下完核对 sha256，对不上就不装。zip 里只取清单写到的文件，路径跑到包外面的一律不要。"""
import argparse, hashlib, json, os, re, shutil, subprocess, sys, time, urllib.parse, urllib.request, zipfile
from pathlib import Path
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import _paths

LIB = _paths.folder("library", "library"); SOURCES = _paths.HOME / "library_sources.json"
OFFICIAL = "https://github.com/qianqiucn/Chiakis-video-skill/releases/download/library/index.json"   # 自带的地址；环境变量 CHIAKI_LIBRARY_SOURCE 可换，写 off 不连
KINDS = {"transition": "转场", "light": "光效", "texture": "纹理", "title": "标题件", "shape": "图形件", "particle": "粒子", "footage": "实拍", "image": "图片", "model": "3D 模型", "sfx": "音效", "music": "音乐", "font": "字体", "code": "代码件"}
VIDEO = {".mov", ".mp4", ".webm", ".mkv"}; NEED = ("id", "title", "kind", "file", "tags", "use", "license")
UA = {"User-Agent": "ChiakiVideo/1.0"}


def die(t): print(t, file=sys.stderr); sys.exit(1)
def load(p): return json.loads(Path(p).read_text("utf-8-sig"))
def size(n): return f"{n / 2**20:.1f} MB" if n < 2**30 else f"{n / 2**30:.2f} GB"
def is_url(s): return re.match(r"https?://", str(s)) is not None
def sha(p):
    h = hashlib.sha256()
    with open(p, "rb") as f:
        for b in iter(lambda: f.read(1 << 20), b""): h.update(b)
    return h.hexdigest()


def inside(root, rel):                                                        # 清单里的相对路径必须落在包里面
    if not rel or os.path.isabs(rel) or re.match(r"[A-Za-z]:", rel) or ".." in Path(rel.replace("\\", "/")).parts: return None
    return Path(root) / rel


def installed():
    out = {}
    for m in sorted(LIB.glob("*/library.json")):
        try: d = load(m); out[d["pack"]] = (m.parent, d)
        except (ValueError, KeyError, OSError) as e: print(f"读不出 {m}：{e}", file=sys.stderr)
    return out


def sources():
    own = os.environ.get("CHIAKI_LIBRARY_SOURCE", OFFICIAL).strip(); mine = load(SOURCES) if SOURCES.exists() else []
    return ([] if own in ("", "off") or own in mine else [own]) + mine                     # 同名的包，用户自己加的地址盖过自带的


def remote():
    out = {}
    for s in sources():
        try:
            d = json.loads(urllib.request.urlopen(urllib.request.Request(s, headers=UA), timeout=30).read().decode("utf-8-sig")) if is_url(s) else load(s)
        except Exception as e: print(f"连不上 {s}：{e}", file=sys.stderr); continue
        for p in d.get("packs", []): out[p["pack"]] = dict(p, _from=s)
    return out


def newer(a, b):                                                              # 版本 a 比 b 新
    k = lambda v: [int(x) for x in re.findall(r"\d+", str(v))]
    return k(a) > k(b)


def fetch(url, base, to, want_bytes):
    full = urllib.parse.urljoin(base, url) if is_url(base) or is_url(url) else str(Path(base).parent / url)
    if not is_url(full): shutil.copyfile(full, to); return
    if urllib.parse.urlparse(full).scheme != "https" and urllib.parse.urlparse(full).hostname not in ("127.0.0.1", "localhost"): die("只从 https 地址下载：" + full)
    for k in range(5):
        have = to.stat().st_size if to.exists() else 0
        if want_bytes and have >= want_bytes: return
        try:
            req = urllib.request.Request(full, headers=dict(UA, **({"Range": f"bytes={have}-"} if have else {})))
            with urllib.request.urlopen(req, timeout=60) as r, open(to, "ab" if have and r.status == 206 else "wb") as f:
                got = have if r.status == 206 else 0; last = 0
                for b in iter(lambda: r.read(1 << 18), b""):
                    f.write(b); got += len(b)
                    if time.time() - last > 5: last = time.time(); print(f"  {size(got)}" + (f" / {size(want_bytes)}" if want_bytes else ""), flush=True)
            return
        except OSError as e: print(f"  断了，接着下（{e}）", file=sys.stderr); time.sleep(1 + k)
    die("下不动：" + full)


def install(zip_path, name):
    tmp = LIB / ("." + name + ".new"); shutil.rmtree(tmp, ignore_errors=True); tmp.mkdir(parents=True)
    with zipfile.ZipFile(zip_path) as z:
        top = next((n for n in z.namelist() if n.count("/") <= 1 and n.endswith("library.json")), None) or die("包里没有 library.json")
        root = top[:-len("library.json")]; d = json.loads(z.read(top).decode("utf-8-sig")); names = set(z.namelist())
        keep = {"library.json", *[x for i in d["items"] for x in (i.get("file"), i.get("preview"), *i.get("extra", [])) if x], *d.get("docs", [])}
        for rel in keep:
            to = inside(tmp, rel) or die(f"包里的路径不对：{rel}"); n = root + rel.replace("\\", "/")
            if n not in names: die(f"清单写了但包里没有：{rel}")
            to.parent.mkdir(parents=True, exist_ok=True)
            with z.open(n) as a, open(to, "wb") as b: shutil.copyfileobj(a, b)
    bad = problems(tmp)
    if bad: shutil.rmtree(tmp); die("这个包没装：\n" + "\n".join(bad))
    old = LIB / name; gone = LIB / ("." + name + ".old"); shutil.rmtree(gone, ignore_errors=True)
    if old.exists(): old.rename(gone)
    tmp.rename(old); shutil.rmtree(gone, ignore_errors=True)
    return d


def problems(folder):
    folder = Path(folder); bad = []
    try: d = load(folder / "library.json")
    except (OSError, ValueError) as e: return [f"library.json 读不出：{e}"]
    if not re.fullmatch(r"[a-z0-9][a-z0-9-]*", str(d.get("pack", ""))): bad.append("pack 只用小写字母、数字、短横线")
    for k in ("title", "version", "license"):
        if not d.get(k): bad.append(f"缺 {k}")
    seen = set()
    for i in d.get("items", []):
        n = i.get("id", "（没写 id）")
        for k in NEED:
            if not i.get(k): bad.append(f"{n}：缺 {k}")
        if n in seen: bad.append(f"{n}：id 重了")
        seen.add(n)
        if i.get("kind") not in KINDS: bad.append(f"{n}：kind 只能是 {'、'.join(KINDS)}")
        for k in ("file", "preview"):
            if not i.get(k): continue
            p = inside(folder, i[k])
            if p is None: bad.append(f"{n}：{k} 要写包里的相对路径")
            elif not p.exists(): bad.append(f"{n}：{k} 不存在 {i[k]}")
            elif k == "file" and i.get("sha256") and sha(p) != i["sha256"]: bad.append(f"{n}：sha256 对不上")
        if Path(str(i.get("file", ""))).suffix.lower() in VIDEO and i.get("alpha") not in ("straight", "premultiplied", "none"): bad.append(f"{n}：视频要写 alpha（straight、premultiplied、none）")
        if i.get("mask") not in (None, "alpha"): bad.append(f"{n}：mask 只能写 alpha")
        if not i.get("preview") and i.get("kind") not in ("sfx", "music", "code", "font"): bad.append(f"{n}：缺 preview，挑的时候看不见样子")
    if not d.get("items"): bad.append("items 是空的")
    return bad


def cmd_get(a):
    R, H = remote(), installed()
    want = [n for n in (R if a.what == ["all"] else a.what)]
    miss = [n for n in want if n not in R]
    if miss: die("没有这个包：" + "、".join(miss) + "。先 list 看看，或用 source 加地址")
    todo = [n for n in want if n not in H or newer(R[n].get("version", 0), H[n][1].get("version", 0))]
    if not todo: return print("都是最新的，不用下")
    for n in todo: print(f"{n}  {R[n].get('title', '')}  {R[n].get('version', '')}  {size(R[n].get('bytes', 0))}  授权：{R[n].get('license', '没写')}")
    print(f"一共 {size(sum(R[n].get('bytes', 0) for n in todo))}，装到 {LIB}")
    if not a.yes: return print("先问用户，点头了再加 --yes 下载")
    LIB.mkdir(parents=True, exist_ok=True)
    for n in todo:
        p = R[n]; part = LIB / f".{n}-{p.get('version', '0')}.part"; print("下", n, flush=True)
        if not p.get("sha256"): die(f"{n} 没写 sha256，不装")
        fetch(p["url"], p["_from"], part, p.get("bytes", 0))
        if sha(part) != p["sha256"]: part.unlink(); die(f"{n} 下回来的和说好的不一样（sha256 对不上），没装")
        d = install(part, n); part.unlink(); print(f"装好 {n}：{len(d['items'])} 件")


def grams(s): s = re.sub(r"\s+", "", str(s).lower()); return {s[i:i + 2] for i in range(len(s) - 1)} | set(re.findall(r"[a-z0-9]+", str(s).lower()))


def cmd_find(a):
    if not installed(): return print('还没装任何包，所以找不到。先 library.py list 看有哪些包、多大，挑一包报给用户，他点头后 get 包名 --yes，再来 find')
    q = grams(a.words); R = []
    for pack, (root, d) in installed().items():
        for i in d["items"]:
            if a.kind and i["kind"] != a.kind: continue
            s = 3 * len(q & grams(" ".join(i["tags"]))) + 2 * len(q & grams(i["title"])) + len(q & grams(i["use"])) + len(q & grams(d.get("title", ""))) - 2 * len(q & grams(i.get("avoid", "")))
            if s > 0: R.append((s, pack, root, i))
    R.sort(key=lambda r: -r[0]); R = R[:a.top]
    if a.json: return print(json.dumps([dict(i, pack=p, score=s, path=str(root / i["file"]), previewPath=str(root / i["preview"]) if i.get("preview") else None) for s, p, root, i in R], ensure_ascii=False, indent=1))
    if not R: return print("没找到。换个说法，或 list 看还有哪些包没装；真没有就自己画")
    for s, p, root, i in R: print(f"{i['id']}  {KINDS[i['kind']]}  {i['title']}\n    用：{i['use']}" + (f"\n    别用：{i['avoid']}" if i.get("avoid") else "") + (f"\n    看：{root / i['preview']}" if i.get("preview") else ""))


def cmd_take(a):
    hit = next(((root, d, i) for root, d in installed().values() for i in d["items"] if i["id"] == a.id), None) or die(f"没有 {a.id}，先 find")
    root, d, i = hit; src = root / i["file"]; prj = Path(a.project)
    if not (prj / "web").is_dir(): die(f"{prj} 不是工程文件夹（里面没有 web）")
    out = prj / "web/assets/fx" / re.sub(r"[^\w-]+", "_", a.id); out.mkdir(parents=True, exist_ok=True); rel = f"assets/fx/{out.name}"
    if src.suffix.lower() in VIDEO and i["kind"] not in ("footage",):
        for f in out.glob("f*.png"): f.unlink()
        vf = []; end = a.start + a.count - 1 if a.count else 10**9
        if a.start or a.count: vf.append(f"select='between(n\\,{a.start}\\,{end})',setpts=N/FRAME_RATE/TB")
        if a.resample: vf.append("fps=24")
        if i.get("alpha") == "premultiplied": vf.append("unpremultiply=inplace=1")
        if a.size: vf.append(f"scale={a.size}:-2:flags=lanczos")
        r = subprocess.run([_paths.ffmpeg(), "-v", "error", "-y", "-i", str(src), *(["-vf", ",".join(vf)] if vf else []), *([] if a.resample else ["-fps_mode", "passthrough"]), "-pix_fmt", "rgb24" if i.get("alpha") == "none" else "rgba", str(out / "f%03d.png")], capture_output=True)
        n = len(list(out.glob("f*.png")))
        if r.returncode or not n: die("解不出来：" + r.stderr.decode("utf-8", "replace")[-400:])
        if n > 999: die("太长了，用 --start、--count 切短")
        fps = float(i.get("fps") or 24); cut = i.get("cut"); cut = None if cut is None else round((cut - a.start) * (24 / fps if a.resample else 1)); blend = i.get("blend") or ("screen" if i.get("alpha") == "none" else "normal")
        use = f"T3.sequence(layer, {{dir:'{rel}', count:{n}, ext:'png', pad:3, blend:'{blend}', loop:'none'}})"
        mask = i.get("mask") == "alpha"
        if mask: use = f"后镜是序列：T3.sequence(layer, {{dir:'后镜的序列', count:{n}, ext:'png', pad:3, blend:'normal', loop:'none', mask:'{rel}'}})\n后镜当场画：m = T3.sequence(layer, {{dir:'{rel}', count:{n}, ext:'png', pad:3, blend:'normal', loop:'none'}})，m.canvas 藏起来；每格先 m.render(k)，画完后镜再 ctx.globalCompositeOperation='destination-in'; ctx.drawImage(m.canvas,0,0,1920,1080)，然后改回 'source-over'"
        info = dict(id=a.id, title=i["title"], frames=n, srcFps=fps, playFps=24, cut=cut, blend=blend, mask=mask, how=i.get("how", ""), usage=use)
        (out / "seq.json").write_text(json.dumps(info, ensure_ascii=False, indent=1), "utf-8")
        print(f"{n} 张放进 {out}\n" + ("这是遮罩：前后两镜一直同时在，白的地方看见后镜；它自己不要显示出来\n" if mask else "") + use + ("" if cut is None else f"\n第 {cut} 格起后镜全露出来，前镜可以撤" if mask else f"\n换画面的那一格是第 {cut} 格：从切点前 {cut} 格开始放") + (f"\n逐格照放，比原速{'慢' if fps > 24 else '快'} {abs(1 - 24 / fps):.0%}；要原时长就加 --resample" if fps != 24 and not a.resample else ""))
    else:
        for x in [i["file"], *i.get("extra", [])]: shutil.copyfile(root / x, out / Path(x).name)
        print(f"放进 {out}\n页面里写 {rel}/{src.name}")
    if i.get("how"): print("怎么摆：" + i["how"])
    note = prj / "work/素材来源.md"; note.parent.mkdir(exist_ok=True); line = f"- {a.id}　{i['title']}　授权：{i['license']}" + (f"　来源：{i['source']}" if i.get("source") else "") + (f"　署名：{i.get('credit') or d.get('credit')}" if i.get("credit") or d.get("credit") else "") + "\n"
    old = note.read_text("utf-8") if note.exists() else "# 素材来源（片尾署名照这里写）\n\n"
    if line not in old: note.write_text(old + line, "utf-8")


def cmd_pack(a):
    folder = Path(a.folder).resolve(); bad = problems(folder)
    if bad: die("先改好再打包：\n" + "\n".join(bad))
    d = load(folder / "library.json"); out = Path(a.out); out.mkdir(parents=True, exist_ok=True); z = out / f"{d['pack']}-{d['version']}.zip"
    files = {"library.json", *[x for i in d["items"] for x in (i["file"], i.get("preview"), *i.get("extra", [])) if x], *d.get("docs", [])}
    with zipfile.ZipFile(z, "w") as f:
        for x in sorted(files): f.write(folder / x, x, zipfile.ZIP_STORED if Path(x).suffix.lower() in VIDEO | {".png", ".jpg", ".webp", ".glb", ".mp3", ".flac"} else zipfile.ZIP_DEFLATED)
    ix = out / "index.json"; I = load(ix) if ix.exists() else {"title": "素材库", "packs": []}
    I["packs"] = [p for p in I["packs"] if p["pack"] != d["pack"]] + [dict(pack=d["pack"], title=d["title"], version=d["version"], items=len(d["items"]), license=d["license"], bytes=z.stat().st_size, sha256=sha(z), url=z.name)]
    I["packs"].sort(key=lambda p: p["pack"]); ix.write_text(json.dumps(I, ensure_ascii=False, indent=1), "utf-8"); print(f"{z.name}  {size(z.stat().st_size)}  {len(d['items'])} 件，已写进 {ix}")


def main():
    sys.stdout.reconfigure(encoding="utf-8"); sys.stderr.reconfigure(encoding="utf-8")
    ap = argparse.ArgumentParser(description="素材库", formatter_class=argparse.RawDescriptionHelpFormatter, epilog=__doc__); S = ap.add_subparsers(dest="do", required=True)
    p = S.add_parser("source"); p.add_argument("where"); S.add_parser("list")
    p = S.add_parser("get"); p.add_argument("what", nargs="+"); p.add_argument("--yes", action="store_true"); p = S.add_parser("update"); p.add_argument("--yes", action="store_true")
    p = S.add_parser("find"); p.add_argument("words"); p.add_argument("--kind", choices=list(KINDS)); p.add_argument("--top", type=int, default=6); p.add_argument("--json", action="store_true")
    p = S.add_parser("take"); p.add_argument("id"); p.add_argument("project"); p.add_argument("--size", type=int); p.add_argument("--start", type=int, default=0); p.add_argument("--count", type=int, default=0); p.add_argument("--resample", action="store_true")
    p = S.add_parser("check"); p.add_argument("folder"); p = S.add_parser("pack"); p.add_argument("folder"); p.add_argument("--out", required=True)
    a = ap.parse_args()
    if a.do == "source":
        w = a.where if is_url(a.where) else str(Path(a.where).resolve()); L = load(SOURCES) if SOURCES.exists() else []
        if w not in L: L.append(w); _paths.HOME.mkdir(exist_ok=True); SOURCES.write_text(json.dumps(L, ensure_ascii=False, indent=1), "utf-8")
        print("素材库地址：\n" + "\n".join(L)); a.do = "list"
    if a.do == "list":
        H, R = installed(), remote()
        for n in sorted({*H, *R}):
            r, h = R.get(n), H.get(n); print(f"{n:24}{(r or h[1]).get('title', '')}  " + (f"装了 {h[1].get('version')}，{len(h[1]['items'])} 件" if h else f"没装，{size(r.get('bytes', 0))}") + (f"，有新版 {r['version']}" if r and h and newer(r.get('version', 0), h[1].get('version', 0)) else ""))
        if not H and not R: print("没连上素材库，也没装过。联网再试，用 source 加别的地址，或把包文件夹直接放进 " + str(LIB))
    elif a.do == "get": cmd_get(a)
    elif a.do == "update": a.what = [n for n in installed() if n in remote()]; cmd_get(a) if a.what else print("没有可更新的包")
    elif a.do == "find": cmd_find(a)
    elif a.do == "take": cmd_take(a)
    elif a.do == "check":
        bad = problems(a.folder); print("\n".join(bad) if bad else "没问题"); sys.exit(1 if bad else 0)
    elif a.do == "pack": cmd_pack(a)


if __name__ == "__main__": main()
