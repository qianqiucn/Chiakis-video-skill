"""crew.py 的检查：两个进程对着跑一遍发、收、交回、返修、验收。python -X utf8 scripts/test_crew.py"""
import re, subprocess as sp, sys, tempfile
from pathlib import Path
C=[sys.executable,'-X','utf8',str(Path(__file__).with_name('crew.py'))]; T=tempfile.TemporaryDirectory(); P=Path(T.name)/'片'; P.mkdir(); (P/'work').mkdir(exist_ok=True); (P/'wish.txt').write_text('一只纸船过河','utf-8')
def run(*a):
    r=sp.run([*C,*map(str,a)],capture_output=True,text=True,encoding='utf-8'); return r.returncode,(r.stdout+r.stderr).strip()
def bg(*a): return sp.Popen([*C,*map(str,a)],stdout=sp.PIPE,stderr=sp.STDOUT,text=True,encoding='utf-8')
n=0
def ok(what,c,extra=''):
    global n; n+=not c; print('过' if c else '没过',what,'' if c else extra)
st=lambda b: re.search(r'^状态：([^（\n]+)',b.read_text('utf-8'),re.M)[1]
run('set',P,'--with','Claude Code','--give','三维'); r,o=run('brief',P,'三维','纸船模型'); B=next((P/'work/搭档').glob('*.md'))
ok('草稿不能交回',run('done',B)[0]==1); ok('有空不能发',run('send',B)[0]==1)
w=bg('wait',P,'--as','Claude Code','--hours','0.01'); other=bg('wait',P,'--as','别人','--hours','0.001')
B.write_text(re.sub(r'（填：[^）]*）','已填',B.read_text('utf-8')),'utf-8'); r,o=run('send',B); ok('发出去',r==0 and '--as "Claude Code"' in o,o)
o=w.communicate(timeout=20)[0]; ok('搭档自己收到全文','纸船模型' in o and '# 任务书：三维' in o,o); ok('名字不对的收不到','纸船模型' not in other.communicate(timeout=20)[0]); ok('标成在做',st(B)=='在做',st(B))
ok('没交回不能验收',run('accept',B)[0]==1); ok('没交回不能退',run('redo',B,'x')[0]==1); ok('交回空着不让交',run('done',B)[0]==1)
w=bg('wait',P,'--hours','0.01'); t=B.read_text('utf-8')
for a,b in (('加了哪些文件：','加了哪些文件：\n  - web/assets/boat/boat.glb'),('看哪几格：','看哪几格：0、40'),('自己定的事：\n','自己定的事：没有\n'),('没查过的：','没查过的：没有')): t=t.replace(a,b)
B.write_text(t,'utf-8'); r,o=run('done',B); ok('交回',r==0,o); ok('导演自己收到','boat.glb' in w.communicate(timeout=20)[0])
for k in (1,2):
    r,o=run('redo',B,f'第 {k} 处不对'); ok(f'退第 {k} 次',r==0 and (('收回来' in o)==(k>=2)),o)
    o=bg('wait',P,'--as','Claude Code','--hours','0.01').communicate(timeout=20)[0]; ok('搭档收到返修',f'第 {k} 处不对' in o); ok('返修没填不让交',run('done',B)[0]==1)
    t=B.read_text('utf-8'); i=t.rfind('## 交回（'); B.write_text(t[:i]+re.sub(r'：$','：没有',t[i:],flags=re.M),'utf-8'); ok('返修交回',run('done',B)[0]==0)
ok('验收',run('accept',B)[0]==0 and st(B)=='验收'); ok('验收后不再重复送到',"到时间了" in bg('wait',P,'--hours','0.001').communicate(timeout=20)[0]); print('没过的',n); sys.exit(bool(n))
