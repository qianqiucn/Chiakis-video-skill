"""这支片一个 Agent 做完，还是两个 Agent 分工。怎么选、怎么分、怎么交接，见 references/分工.md。

导演这边（跟用户说话的那个 Agent）：
  crew.py set "工程" --alone                                     一个 Agent 从头做完
  crew.py set "工程" --with 搭档 --split 想做分开                   导演想和验收，搭档动手
  crew.py set "工程" --with 搭档 --split 按工种 --give 三维 出图      只交点名的几样
  crew.py set "工程" --with 搭档 --split 按段落 --give 第二段 结尾     各做各的段
  crew.py default 同上的参数 ／ default --clear                    记成以后的默认 ／ 忘掉
  crew.py brief "工程" 三维 "要做出什么"                             写一份任务书（草稿）
  crew.py send 任务书                                            查过没有空着的地方再发，打印给搭档的那句话
  crew.py wait "工程"                                            等搭档交回（放后台）
  crew.py accept 任务书 ／ redo 任务书 "哪里不对"                    验收 ／ 退回去改
搭档那边（另一个 Agent）：
  crew.py wait "工程" --as 搭档                                   等任务书（放后台），来了就打印全文
  crew.py done 任务书                                            「交回」填好以后运行
两边都能看：crew.py show "工程"
两边只靠工程里的 work/搭档/ 传话，同一台电脑上的任何两个 Agent 都行。前面都是 python -X utf8 scripts/crew.py。"""
from pathlib import Path
import argparse, datetime, json, os, re, sys, time

SKILL = Path(__file__).resolve().parent.parent
REFS = SKILL / 'references'; PAGE = REFS / '分工.md'; CONFIG = Path.home() / '.chiaki-video/config.json'; ME = Path(__file__).resolve().as_posix()
SPLITS = ('想做分开', '按工种', '按段落'); BOSS = '导演'; WHOLE = '整段'; BLANK = '（填：'
ASK = '这支片谁来做：① 我一个 Agent 从头做完（默认）　② 两个 Agent 分工：另一个是谁（例如 Codex、反重力、Claude Code），怎么分（想做分开：我想、它做；按工种；按段落）'
DRAFT, SENT, DOING, BACK, REDO, OK = '草稿', '已发', '在做', '交回', '返修', '验收'


def cells(line): return [c.strip() for c in line.strip().strip('|').split('|')]


def table(text, first):
    """读一张以 first 开头的表，返回每行的字典"""
    L = text.splitlines(); at = next((i for i, l in enumerate(L) if l.startswith('|') and cells(l)[0] == first), None); out = []
    for l in L[at + 2:] if at is not None else []:
        if not l.startswith('|'): break
        out.append(dict(zip(cells(L[at]), cells(l))))
    return out


def cards(): return {r['工种']: r for r in table(PAGE.read_text('utf-8-sig'), '工种')}


def tiers(): return {r['档'].strip('*'): r['是什么样的'] for r in table((REFS / '开工与下限.md').read_text('utf-8-sig'), '档')}


def conf():
    try: return json.loads(CONFIG.read_text('utf-8-sig'))
    except FileNotFoundError: return {}


def default(): return conf().get('crew')


def save(p, text):
    """先写旁边再换名：另一边正好在读，也不会读到半份"""
    p.parent.mkdir(parents=True, exist_ok=True); t = p.with_name(p.name + '.tmp'); t.write_text(text, 'utf-8')
    for _ in range(20):
        try: return os.replace(t, p)
        except PermissionError: time.sleep(0.1)
    sys.exit(f'写不进 {p}：可能正被别的程序打开')


# ---- 谁做哪一块 ----
def plan(alone=False, partner=None, split=None, give=None):
    """把参数变成一份分法；写错就停"""
    give = list(dict.fromkeys(give or [])); C = cards(); jobs = [n for n in C if n != WHOLE]
    if alone or not (partner or split or give): return {'alone': True}
    if not partner: sys.exit('两个 Agent 分工要写另一个是谁：--with 名字')
    if partner.strip() in ('', BOSS): sys.exit(f'搭档的名字不能是「{partner}」')
    split = split or ('按工种' if give else '想做分开')
    if split not in SPLITS: sys.exit(f'没有「{split}」这种分法，可用：{"、".join(SPLITS)}')
    if split != '按段落':
        bad = [g for g in give if g not in jobs]
        if bad: sys.exit(f'没有「{"、".join(bad)}」这个工种，可用：{"、".join(jobs)}')
    if split == '按工种' and not give: sys.exit('按工种分要点名交哪几样：--give 三维 出图')
    if split == '想做分开': give = [n for n in jobs if C[n]['想做分开时'] == '搭档' or n in give]
    return {'partner': partner.strip(), 'split': split, 'give': give}


def path(folder): return Path(folder) / 'work/分工.md'


def said(d):
    if d.get('alone'): return '一个 Agent 从头做完'
    return f'和 {d["partner"]} 分工，{d["split"]}。{d["partner"]} 做：{"、".join(d["give"]) or "还没定，分镜出来再点名"}；其余归导演'


def write(folder, d=None):
    """写 work/分工.md。没给分法就用记住的默认，再没有就一个人做，并标明用户还没选。"""
    chosen = d or default(); d = chosen or {'alone': True}; C = cards(); p = path(folder); p.parent.mkdir(parents=True, exist_ok=True)
    head = ['# 本片分工', '', f'做法：{said(d)}' + ('' if chosen else '（用户还没选，先照这个做）'), '']
    if not d.get('alone'):
        rows = [(BOSS, BOSS, '定方向、写分镜、验收、合片、跟用户说话')]
        rows += [(n, d['partner'], C[WHOLE]['干什么']) for n in d['give']] + [('其余各段', BOSS, '')] if d['split'] == '按段落' else [(n, d['partner'] if n in d['give'] else BOSS, C[n]['干什么']) for n in C if n != WHOLE]
        head += [f'导演是跟用户说话的那个 Agent，{d["partner"]} 是另一个。两边都看这张表，要改直接改。怎么交接见 `{PAGE.as_posix()}`。', '', '| 哪一块 | 谁做 | 干什么 |', '|---|---|---|', *[f'| {a} | {b} | {c} |' for a, b, c in rows], '']
    save(p, '\n'.join(head)); return d


def read(folder):
    p = path(folder)
    if not p.exists(): sys.exit(f'这个工程还没定谁来做：先运行 crew.py set "{Path(folder).as_posix()}" --alone，或 --with 搭档')
    t = p.read_text('utf-8-sig'); m = re.search(r'^做法：(.+)$', t, re.M); return m[1] if m else '', {r['哪一块']: r['谁做'] for r in table(t, '哪一块')}


def pending(folder): return path(folder).exists() and '还没选' in read(folder)[0]


# ---- 任务书 ----
def absolute(text):
    """卡片里相对本 skill 的链接换成完整地址：搭档不装这个 skill 也打得开"""
    return re.sub(r'\[([^\]]+)\]\((?![A-Za-z]+:)([^)\s]+)\)', lambda m: f'{m[1]}（`{(REFS / m[2].split("#")[0]).resolve().as_posix()}`）', text)


def state(p):
    t = p.read_text('utf-8-sig'); a, b = (re.search(rf'^{k}：([^（\n]+?)\s*(?:（|$)', t, re.M) for k in ('状态', '交给')); return a[1] if a else DRAFT, b[1] if b else ''


def mark(p, s, extra=''):
    t = p.read_text('utf-8-sig'); n = re.sub(r'^状态：.*$', f'状态：{s}（{datetime.datetime.now():%m-%d %H:%M}）', t, count=1, flags=re.M)
    if n == t and '状态：' not in t: sys.exit(f'{p.name} 不是任务书：里面没有「状态：」那一行')
    save(p, n + extra)


def briefs(folder): return sorted((Path(folder) / 'work/搭档').glob('*.md'))


def brief(folder, job, what=''):
    folder = Path(folder).resolve(); A = read(folder)[1]; C = cards(); who = A.get(job)
    if not A: sys.exit('这支片是一个 Agent 做，不用任务书。要分工先运行 crew.py set … --with 搭档')
    if who is None: sys.exit(f'work/分工.md 里没有「{job}」这一块，现有：{"、".join(k for k in A if k != BOSS)}')
    if who == BOSS: sys.exit(f'「{job}」归导演自己做。要交出去，先改 work/分工.md 那张表')
    c = C.get(job) or C[WHOLE]; see = job == '查片'; wish = folder / 'wish.txt'
    name = re.sub(r'[\\/:*?"<>|\s]+', '_', f'{job}_{who}'); p = folder / f'work/搭档/{name}.md'; k = 2
    while p.exists(): p = folder / f'work/搭档/{name}_{k}.md'; k += 1
    out = [f'# 任务书：{job}', '', f'状态：{DRAFT}', f'交给：{who}', '', '你看不到导演和用户的对话，需要知道的都写在这里。不清楚的先问导演，不猜。', '', '## 这支片', '', f'- 工程：`{folder.as_posix()}`']
    if see: out += [f'- 看哪个文件：{BLANK}成片或抽帧拼图的完整地址）', '- 先不看分镜、方案和代码。写完「第一眼」再向导演要分镜来对。']
    else: out += [f'- 用户的话：{wish.read_text("utf-8").strip()}' if wish.exists() else f'- 用户的话：{BLANK}原话）', f'- 必须守的：`{(folder / "work/本片要求.md").as_posix()}`', f'- 谁做哪一块：`{path(folder).as_posix()}`']
    out += ['', '## 你做什么', '', what.strip() or ('看一遍，告诉导演观众会怎么看。' if see else f'{BLANK}一两句，要做出什么）'), '']
    if see: out += ['第一眼：看见了什么，记住了什么，在第几格跟丢了。写完再逐条列问题。', '']
    else: out += [f'- 用在哪几格：{BLANK}起止帧号）', f'- 照着哪张图、哪一段：{BLANK}完整地址和帧号）', f'- 必须有的、至少做到多少：{BLANK}能数的写数）', f'- 不能动的、不能出现的：{BLANK}没有就写没有）', f'- 哪些由你自己定：{BLANK}没有就写没有）', '', '## 先读', '', absolute(c['先读']), '']
    out += ['## 用哪档模型', '', f'{c["用哪档"]}：{tiers()[c["用哪档"]]}。各家名字不同，照意思对你自己的；不能挑就用现在的。', '']
    out += ['## 只动这里', '', f'{c["只动哪里"]}。别的文件只读' + ('' if c is C[WHOLE] else '，尤其是 `web/index.html`、`web/timeline.js` 和导演的段落') + '。', '', '## 交回什么', '', c['交回什么'], '', '## 怎么算过', '', absolute(c['怎么算过']), '', '## 规矩', '',
        '- 有更好的主意就提，写在「自己定的事」里；要改方向，先问导演。', '- 花钱、下载、删除、对外发布，只做这份任务书里写明「用户同意」和数目的；别的写在交回里，由导演去问用户。',
        f'- 浏览器和 Blender 的渲染都经 `{(SKILL / "scripts/run_queue.py").as_posix()}` 排队，两个 Agent 共用一条队；停进程只停自己开的。', '- 做不到的照实写，不拿占位的东西充数。',
        f'- 做完把下面四行填好，运行：`python -X utf8 "{ME}" done "{p.as_posix()}"`', '', '## 交回（搭档填，没有就写没有）', '', '- 改了、加了哪些文件：', '- 在哪看、看哪几格：', '- 自己定的事：', '- 没做到的、没查过的：', '']
    save(p, '\n'.join(out)); return p


def send(p):
    n = p.read_text('utf-8-sig').count(BLANK); s, who = state(p)
    if n: sys.exit(f'还有 {n} 处「{BLANK}…）」空着，对方看不到这段对话，填完再发')
    if s in (BACK, OK): sys.exit(f'这份已经是「{s}」；要退回去改用 redo')
    mark(p, SENT); folder = p.resolve().parents[2].as_posix()
    print(f'发了。{who} 已经在等的话会自己收到；没在等，就请用户把这句话贴给 {who}：\n\n读 {p.resolve().as_posix()} ，照着做，做完按里面写的命令交回。\n\n能在后台等命令的 Agent，让它挂着这一条，以后不用再贴：\npython -X utf8 "{ME}" wait "{folder}" --as "{who}"')


def done(p):
    s = state(p)[0]
    if s not in (SENT, DOING, REDO): sys.exit(f'这份现在是「{s}」' + ('，导演还没发' if s == DRAFT else '，不用再交'))
    t = p.read_text('utf-8-sig'); back = t[t.rfind('\n## 交回（'):]
    empty = re.findall(r'^- ([^：\n]+)：[ \t]*$(?!\n[ \t]+\S)', back, re.M)
    if empty: sys.exit('「交回」还有空着的，没有就写没有：' + '、'.join(empty))
    mark(p, BACK); print('交回了，等导演验收。')


def wait(folder, who, hours):
    """导演等「交回」，搭档等「已发、返修」；搭档拿到就标成在做"""
    end = time.time() + hours * 3600; want = (SENT, REDO) if who else (BACK,)
    print(f'在等：{"给 " + who + " 的任务书" if who else "搭档交回"}（最多 {hours:g} 小时）', flush=True)
    while True:
        got = [p for p in briefs(folder) if (lambda s: s[0] in want and (not who or s[1] == who))(state(p))]
        if got:
            for p in got:
                print(f'\n==== {p.resolve().as_posix()}\n' + p.read_text('utf-8-sig'))
                if who: mark(p, DOING)
            print('\n做完一份，再运行一次 wait 等下一份。' if who else '\n先看画面再验收：accept 任务书，或 redo 任务书 "哪里不对"。验完再运行一次 wait。'); return
        if time.time() > end: print('到时间了，没有新的。还要等就再运行一次。'); return
        time.sleep(2)


def accept(p):
    s = state(p)[0]
    if s != BACK: sys.exit(f'这份现在是「{s}」，还没交回，没有东西可验')
    mark(p, OK); print('验收了。')


def redo(p, why):
    s, who = state(p)
    if s not in (BACK, OK): sys.exit(f'这份现在是「{s}」，还没交回，不用退')
    n = p.read_text('utf-8-sig').count('\n## 返修 ') + 1
    mark(p, REDO, f'\n## 返修 {n}\n\n{why.strip()}\n\n没点到的不动。改完把下面填好，再运行一次 done。\n\n## 交回（第 {n} 次返修）\n\n- 改了哪些文件：\n- 改前改后看哪几格：\n- 没做到的：\n')
    print(f'退回去了，第 {n} 次。' + (f'\n已经退过两次：再不对就收回来自己改（在 work/分工.md 把这一块改成{BOSS}）。' if n >= 2 else ''))


def show(folder):
    how, A = read(folder); print(f'做法：{how}'); [print(f'  {k}：{v}') for k, v in A.items()]
    for p in briefs(folder):
        t = p.read_text('utf-8-sig'); n = t.count(BLANK); m = re.search(r'^状态：(.+)$', t, re.M); print(f'  {p.name}　{m[1] if m else ""}' + (f'　还有 {n} 处没填' if n else ''))


def options(p):
    p.add_argument('--alone', action='store_true', help='一个 Agent 从头做完'); p.add_argument('--with', dest='partner', metavar='搭档', help='另一个 Agent 的名字')
    p.add_argument('--split', choices=SPLITS); p.add_argument('--give', nargs='+', action='extend', default=[], metavar='哪一块', help='交给搭档的工种或段落')


def chosen(a):
    """命令行没写分法时返回 None"""
    return plan(a.alone, a.partner, a.split, a.give) if a.alone or a.partner or a.split or a.give else None


def main():
    sys.stdout.reconfigure(encoding='utf-8'); sys.stderr.reconfigure(encoding='utf-8')
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter); S = ap.add_subparsers(dest='do', required=True)
    p = S.add_parser('set'); p.add_argument('folder', type=Path); options(p)
    p = S.add_parser('default'); options(p); p.add_argument('--clear', action='store_true')
    p = S.add_parser('brief'); p.add_argument('folder', type=Path); p.add_argument('job'); p.add_argument('what', nargs='?', default='')
    p = S.add_parser('wait'); p.add_argument('folder', type=Path); p.add_argument('--as', dest='who'); p.add_argument('--hours', type=float, default=8)
    p = S.add_parser('show'); p.add_argument('folder', type=Path)
    for k in ('send', 'done', 'accept', 'redo'):
        p = S.add_parser(k); p.add_argument('file', type=Path)
        if k == 'redo': p.add_argument('why')
    a = ap.parse_args()
    if hasattr(a, 'folder') and not a.folder.is_dir(): sys.exit(f'没有这个工程：{a.folder}')
    if hasattr(a, 'file') and not a.file.is_file(): sys.exit(f'没有这份任务书：{a.file}')
    if a.do == 'set': d = chosen(a) or sys.exit('要写 --alone，或 --with 搭档'); print(said(write(a.folder, d)) + f'\n已写进 {path(a.folder).as_posix()}')
    elif a.do == 'default':
        c = conf(); d = None if a.clear else chosen(a) or sys.exit('要写 --alone，或 --with 搭档；忘掉默认用 --clear')
        if d and d.get('split') == '按段落': d['give'] = []                                   # 段落每支片不一样，不记
        c.pop('crew', None); c.update({'crew': d} if d else {}); save(CONFIG, json.dumps(c, ensure_ascii=False, indent=1)); print('以后默认：' + said(d) if d else '忘掉了，下次开片会再问')
    elif a.do == 'brief': p = brief(a.folder, a.job, a.what); print(f'{p.as_posix()}\n还有 {p.read_text("utf-8").count(BLANK)} 处「{BLANK}…）」，填完用 send 发出去')
    elif a.do == 'send': send(a.file)
    elif a.do == 'done': done(a.file)
    elif a.do == 'accept': accept(a.file)
    elif a.do == 'redo': redo(a.file, a.why)
    elif a.do == 'wait': wait(a.folder, a.who, a.hours)
    elif a.do == 'show': show(a.folder)


if __name__ == '__main__': main()
