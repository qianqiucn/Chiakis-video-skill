"""spec.py 的检查：每种片都真的生成一份《本片要求》，看开工要问的一条不少、不重复。python -X utf8 scripts/test_spec.py

个人档换成临时的空文件夹，不受这台电脑上记过的默认分工和自己的片种包影响。"""
import json, os, re, subprocess as sp, sys, tempfile
from pathlib import Path
sys.stdout.reconfigure(encoding='utf-8'); HERE = Path(__file__).resolve().parent; sys.path.insert(0, str(HERE))
T = tempfile.TemporaryDirectory(); ROOT = Path(T.name); HOME = ROOT / 'home'; HOME.mkdir()
ENV = {**os.environ, 'USERPROFILE': str(HOME), 'HOME': str(HOME)}; n = 0


def ok(what, c, extra=''):
    global n; n += not c; print('过' if c else '没过', what, '' if c else extra)


def run(script, *a):
    r = sp.run([sys.executable, '-X', 'utf8', str(HERE / script), *map(str, a)], capture_output=True, text=True, encoding='utf-8', env=ENV)
    if r.returncode: sys.exit(f'{script} {a} 没跑起来：\n{r.stdout}{r.stderr}')


def asked(p):
    """《本片要求》里「先问用户」那一节的问题"""
    return re.findall(r'^- \[ \] (.+)$', p.read_text('utf-8').split('## 先问用户', 1)[1].split('\n做法看 ', 1)[0], re.M)


def new(name, kind, *crew):
    P = ROOT / name; P.mkdir()
    if crew: run('crew.py', 'set', P, *crew)
    run('spec.py', P, '--type', kind); return P, asked(P / 'work/本片要求.md')


# 每种片一定要问到的：一行一件事，写的是问题里该有的字
MUST = {
    '平面动画': ['时长', '用在哪', '记住', '首歌'],
    '概念短片': ['主题', '首歌', '先说镜头', '时长，收尾'],
    '讲事短片': ['哪件事', '资料来源', '给谁看', '旁白', '首歌'],
    'MV': ['首歌', '使用权', '歌词', '主角', '画风参考'],
    '复刻': ['参考片', '复刻哪一段', '用途', '哪些照原片、哪些换成自己的', '首歌'],
}
COMMON = ['哪几关', '在哪里发布']; WHO = '这支片谁来做'
PACKS = {d['name']: d.get('ask', []) for d in (json.loads(f.read_text('utf-8-sig')) for f in (HERE.parent / 'packs').glob('*/pack.json'))}
ok('自带的片种都查到了', set(PACKS) == set(MUST), f'{sorted(PACKS)} ／ {sorted(MUST)}')
for kind, own in PACKS.items():
    P, Q = new(kind, kind); text = '\n'.join(Q); print(f'{kind}：{len(Q)} 条')
    ok('　片种包的问题一条不少，排在最前', Q[:len(own)] == own, text)
    lost = [w for w in MUST.get(kind, []) + COMMON if w not in text]; ok('　该问的都在', not lost, f'少了 {lost}\n{text}')
    ok('　没有重复的', len(Q) == len(set(Q)) and text.count('首歌') == 1, text)
    ok('　尺子片：复刻不另问，别的都问', ('尺子片' in text) == (kind != '复刻'), text)
    ok('　分工没定，问一次', text.count(WHO) == 1, text)
for how, crew in (('一个人做', ['--alone']), ('两个人分工', ['--with', '搭档', '--split', '想做分开'])):
    for kind in PACKS:
        Q = new(f'{kind}_{how}', kind, *crew)[1]; before = asked(ROOT / kind / 'work/本片要求.md')
        ok(f'{kind}，定了{how}：不再问分工，别的一条不少', Q == [q for q in before if WHO not in q], '\n'.join(Q))
run('crew.py', 'default', '--alone'); ok('记过默认分工：不再问', WHO not in '\n'.join(new('记过默认', 'MV')[1])); run('crew.py', 'default', '--clear')

P = ROOT / 'MV'; page = P / 'work/本片要求.md'; page.write_text('用户改过的', 'utf-8'); run('spec.py', P, '--type', 'MV')
ok('用户改过的《本片要求》不覆盖，另存一份', page.read_text('utf-8') == '用户改过的' and len(list((P / 'work').glob('本片要求_新生成_*.md'))) == 1)

mine = HOME / '.chiaki-video/packs/我的片种'; mine.mkdir(parents=True); (mine / 'pack.json').write_text(json.dumps({'name': '我的片种', 'note': '测试', 'ask': ['给谁做的']}, ensure_ascii=False), 'utf-8')
Q = new('自己的包', '我的片种')[1]; ok('用户自己加的片种：自己的问题和通用的都在', Q[:1] == ['给谁做的'] and len(Q) == 6, '\n'.join(Q))
print('没过的', n); sys.exit(bool(n))
