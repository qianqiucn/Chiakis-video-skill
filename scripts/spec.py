"""把一句话展开成《本片要求》：通用要求 + 片种包 + 用户自己的要求，再加上只有用户能定的几个问题。

  python -X utf8 scripts/spec.py "工程文件夹" --type 平面动画 [--wish "用户原话"]
  python -X utf8 scripts/spec.py --list            有哪些片种
cut.py new 带 --type 会自动生成。片种由导演定，不猜。"""
from pathlib import Path
import argparse, datetime, json, re, sys
sys.path.insert(0, str(Path(__file__).resolve().parent))
import crew

SKILL = Path(__file__).resolve().parent.parent
HOME = Path.home() / '.chiaki-video'
LIB = SKILL / 'references/要求库.md'; MINE = HOME / '我的要求.md'; TASTE = HOME / '我的品味.md'
CATS = ['质量线', '必有', '禁止', '关卡', '流程', '花费', '分工', '交付']
ASK = ['用哪首歌、截哪一段（或由我挑几首给你选）；没有歌就先定时长', '这次你要看哪几关（默认：方向、带声粗样、整段、交付）', '有没有一支你想追上的片子（当尺子片，各关拿它并排比）；没有就由我挑一支同类的给你看', '在哪里发布，有没有大小、时长的限制（成片固定 16:9 横屏、24 fps，做不了竖屏）']
SAME = [('首歌', '首歌'), ('尺子片', '参考片')]   # （通用问题里的字，片种包问题里的字）：两边都有就是同一件事，通用那条不再问
RULE = re.compile(r'^- 〔([^〕]+)〕〔([^〕]+)〕\s*(.+)$')


def packs():
    """片种名 → (文件夹, pack.json)；用户自己的同名包盖过自带的"""
    out = {}
    for root in (SKILL / 'packs', HOME / 'packs'):
        for f in sorted(root.glob('*/pack.json')):
            d = json.loads(f.read_text('utf-8-sig')); out[d['name']] = (f.parent, d)
    return out


def rules(path):
    if not path.exists(): return []
    if path == MINE:                                                            # 用户自己的要求写错格式会被漏掉，说一声
        for l in path.read_text('utf-8-sig').splitlines():
            if re.match(r'[-*·〔]|\d+[.、)]', l.strip()) and not RULE.match(l.strip()): print(f'{MINE.as_posix()} 里这一行没照「- 〔范围〕〔类别〕 内容」写，没算进来：{l.strip()}', file=sys.stderr)
    return [([s.strip() for s in m[1].split('、')], m[2].strip(), m[3].strip()) for m in map(RULE.match, map(str.strip, path.read_text('utf-8-sig').splitlines())) if m]


def build(kind, wish='', ask=()):
    folder, d = packs()[kind]; scopes = {'全部', '交付', kind, *d.get('with', [])}
    link = lambda t: re.sub(r'\]\((?![A-Za-z]+:|#)([^)\s]+\.md)', lambda m: f']({(SKILL / "references").as_posix()}/{m[1]}', t)
    pick = lambda path: [r for r in rules(path) if set(r[0]) & scopes]
    out = [f'# 本片要求（{kind}）', '', f'生成：{datetime.date.today().isoformat()}。这是本片的合同：做片、派活、审片都对着它。用户划掉或补的地方直接改本文件，改过的以本文件为准。文中的 `references/`、`scripts/` 都在 `{SKILL.as_posix()}` 里。', '']
    if wish: out += ['## 用户原话', '', wish, '']
    own = d.get('ask', []); twice = lambda q: any(k in q and any(j in x for x in own) for k, j in SAME)
    out += ['## 先问用户（只问这些，其余导演定）', ''] + [f'- [ ] {q}' for q in [*own, *ask, *(q for q in ASK if not twice(q))]]   # 只有通用问题会被去掉，片种包的和分工的一条不少
    out += ['', f'做法看 `{(folder / "做法.md").as_posix()}`' + (f'；用户的品味看 `{TASTE.as_posix()}`，提案、挑版、交稿前都读' if TASTE.exists() else '') + '。']
    out += ['', f'一个 Agent 做，还是两个分工，写在同一个文件夹的 `分工.md`；做法看 `{crew.PAGE.as_posix()}`。']
    for title, rows in ((f'{kind}专有的', pick(folder / '要求.md')), ('用户自己定的（和别处冲突时以这里为准）', pick(MINE)), ('每支片都守的', pick(LIB))):
        if not rows: continue
        out += ['', f'## {title}（{len(rows)} 条）']
        for cat in CATS + sorted({r[1] for r in rows} - set(CATS)):
            R = [r for r in rows if r[1] == cat]
            if R: out += ['', f'**{cat}**', ''] + [f'- {link(t)}' for _, _, t in R]
    out += ['', '## 导演这次的取舍', '', '- 尺子片：（哪一支，各段对它的哪一处）', '- 风格：（字体、主色、材料，为什么是这样）', '- 不能用的：（以前发过的片里用过的记号、字体、机制）', '- 花费估计：（出图张数、帮手数量、要下载多大的素材）', '']
    return '\n'.join(out)


def write(folder, kind, wish='', force=False):
    folder = Path(folder); path = folder / 'work/本片要求.md'
    if path.exists() and not force:                                            # 用户改过的合同不覆盖：另存一份新稿
        path = folder / f'work/本片要求_新生成_{datetime.datetime.now():%m%d_%H%M}.md'
    if not wish and (folder / 'wish.txt').exists(): wish = (folder / 'wish.txt').read_text('utf-8').strip()
    if not crew.path(folder).exists(): crew.write(folder)
    text = build(kind, wish, [crew.ASK] if crew.pending(folder) else []); path.parent.mkdir(parents=True, exist_ok=True); path.write_text(text, 'utf-8')
    return path, text


def main():
    p = argparse.ArgumentParser(description='把一句话展开成《本片要求》'); P = packs()
    p.add_argument('folder', type=Path, nargs='?'); p.add_argument('--type', choices=list(P)); p.add_argument('--wish', default=''); p.add_argument('--list', action='store_true')
    p.add_argument('--force', action='store_true', help='覆盖已有的 work/本片要求.md（默认另存新稿）')
    a = p.parse_args()
    if a.list or not a.type or not a.folder:
        print('\n'.join(f'{k}：{d["note"]}' for k, (_, d) in P.items())); sys.exit(0 if a.list else 2)
    path, text = write(a.folder, a.type, a.wish, a.force); print(text); print(f'\n已写入 {path.as_posix()}')


if __name__ == '__main__': main()
