"""把 Chiaki Video 装进你的 Agent。

  python -X utf8 scripts/install.py claude          Claude Code：~/.claude/skills/chiaki-video
  python -X utf8 scripts/install.py codex           Codex：~/.codex/skills/chiaki-video
  python -X utf8 scripts/install.py antigravity     Antigravity：~/.gemini/config/plugins/chiaki-video
  python -X utf8 scripts/install.py <文件夹>         别的 Agent：装到 <文件夹>/chiaki-video
  …  --dry-run                                       只说要装到哪，不动磁盘
  python -X utf8 scripts/install.py --check         只看这台电脑缺什么

可以一次写几个。每次都先把上一次装的 chiaki-video 换掉，别的技能不碰。你自己的设置、要求、素材库都在 ~/.chiaki-video，重装不会动。"""
from pathlib import Path
import argparse, json, re, shutil, subprocess, sys

ROOT = Path(__file__).resolve().parent.parent; NAME = 'chiaki-video'; OLD = 'chiakis-video-skill'; H = Path.home()
VERSION = (ROOT / 'VERSION').read_text('utf-8').strip()
WHAT = ('SKILL.md', 'VERSION', 'LICENSE', 'THIRD_PARTY_NOTICES.md', 'requirements.txt', 'references', 'scripts', 'assets', 'packs')
HOSTS = {'claude': ('Claude Code', H / '.claude/skills'), 'codex': ('Codex', H / '.codex/skills'), 'antigravity': ('Antigravity', H / '.gemini/config/plugins')}
OLD_PLACES = {'claude': [f'skills/{OLD}', 'commands/chiaki.md', *[f'agents/chiaki-{r}.md' for r in ('writer', 'builder', 'reviewer')]], 'codex': [f'skills/{OLD}', 'skills/chiaki'], 'antigravity': [f'config/plugins/{OLD}']}


def put(host, dry):
    if host not in HOSTS and not re.search(r'[\\/~.:]', host) and not Path(host).is_dir(): sys.exit(f'不认识「{host}」：可用 claude、codex、antigravity；要装到别的文件夹，写完整路径')
    title, base = HOSTS.get(host) or (host, Path(host).expanduser().resolve()); box = base / NAME; to = box / 'skills' / NAME if host == 'antigravity' else box
    if box.resolve() == ROOT or ROOT.is_relative_to(box.resolve()): sys.exit(f'你正在运行的就是 {box} 这一份，请从下载的文件夹里装')
    print(f'{title}：{"会装到" if dry else "装到"} {to}')
    if not dry:
        new = base / f'.{NAME}.new'; shutil.rmtree(new, ignore_errors=True); inner = new / to.relative_to(box)
        for w in WHAT:                                                                      # 先拷到旁边，全好了再换上去
            s = ROOT / w; d = inner / w; d.parent.mkdir(parents=True, exist_ok=True)
            shutil.copytree(s, d, ignore=shutil.ignore_patterns('__pycache__')) if s.is_dir() else shutil.copy2(s, d)
        if host == 'antigravity': (new / 'plugin.json').write_text(json.dumps({'name': NAME, 'displayName': 'Chiaki Video', 'version': VERSION, 'description': 'Turn one sentence into a film: written as code, rendered frame by frame.', 'license': 'MIT'}, ensure_ascii=False, indent=2) + '\n', 'utf-8')
        shutil.rmtree(box, ignore_errors=False) if box.exists() else None; new.rename(box)
    old = [p for p in (H / {'claude': '.claude', 'codex': '.codex', 'antigravity': '.gemini'}[host] / r for r in OLD_PLACES[host]) if p.exists()] if host in OLD_PLACES else []
    if old: print('  这里还有 2.x 的旧版，两份都在时 Agent 可能认错。不用了就自己挪走：\n' + '\n'.join(f'    {p}' for p in old))


def check():
    """缺什么，去哪装。不装任何东西。"""
    sys.path.insert(0, str(ROOT / 'scripts')); import _paths
    rows = [('Python 3.10+', sys.version_info >= (3, 10), sys.version.split()[0], 'https://www.python.org')]
    node = shutil.which('node'); v = subprocess.run([node, '--version'], capture_output=True, text=True).stdout.strip() if node else ''
    rows.append(('Node.js 22+', bool(v) and int(re.sub(r'\D.*', '', v[1:]) or 0) >= 22, v or '没有', 'https://nodejs.org'))
    r = subprocess.run([node, '--input-type=module', '-e', f"const p = await import({json.dumps((ROOT / 'scripts/_paths.mjs').as_uri())}); console.log(p.CHROME)"], capture_output=True, text=True, encoding='utf-8').stdout.strip() if node else ''
    rows.append(('Chrome 或 Edge', bool(r) and Path(r).exists(), r if r and Path(r).exists() else '没找到' if node else '装好 Node.js 才能查', 'https://www.google.com/chrome'))
    f = _paths.ffmpeg(need=False); rows.append(('FFmpeg', bool(f), f or '没找到', '装 requirements.txt 就有，或自己装好放进 PATH'))
    lack = [m for m, n in (('numpy', 'numpy'), ('scipy', 'scipy'), ('cv2', 'opencv-python'), ('PIL', 'Pillow'), ('fontTools', 'fonttools')) if not _has(m, _paths.pylibs())]
    rows.append(('Python 包', not lack, '齐了' if not lack else '缺 ' + '、'.join(lack), f'python -m pip install -r "{ROOT / "requirements.txt"}"'))
    for n, ok, got, how in rows: print(f'  {"有" if ok else "缺"}　{n}　{got}' + ('' if ok else f'\n　　　{how}'))
    b = _paths.blender(); print(f'  {"有" if b else "没装"}　Blender（可选，要实体质感的 3D 才用）' + (f'　{b}' if b else '')); return all(r[1] for r in rows)


def _has(mod, _=None):
    import importlib.util; return importlib.util.find_spec(mod) is not None


def main():
    for s in (sys.stdout, sys.stderr): s.reconfigure(encoding='utf-8', errors='replace')
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); ap.add_argument('where', nargs='*', help='claude、codex、antigravity，或一个文件夹'); ap.add_argument('--dry-run', action='store_true'); ap.add_argument('--check', action='store_true'); a = ap.parse_args()
    if not a.where and not a.check: ap.print_help(); sys.exit(2)
    print(f'Chiaki Video {VERSION}')
    for w in a.where: put(w, a.dry_run)
    print('这台电脑：'); ok = check()
    if a.where and not a.dry_run: print('\n装好了。新开一个对话，直接说你想做什么片子。' if ok else '\n技能装好了，上面缺的补齐就能做片。Agent 也会先问你再帮你装。')


if __name__ == '__main__': main()
