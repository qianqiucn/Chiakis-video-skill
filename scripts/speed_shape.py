"""速度形状三读数：每镜首、谷、末各多快，判「有没有初速 / 中段停没停 / 镜尾加没加速」，再列每个切点两边的速度。
用法（先用 cam_speed.py 出 json，渐白、虚焦帧另用 nf_flow.py 补）：
  python -I -X utf8 scripts/cam_speed.py 片.mp4 --cuts 帧号,帧号 --json cam.json
  python -I -X utf8 scripts/speed_shape.py cam.json [补量.json]
- cam.json 是主尺；补量.json 只填主尺量不到的格，另列一栏，两把尺不混算（补量的绝对值常低一到三成）。
- 首、末 = 镜头最前、最后 3 个有效帧的平均；谷 = 去掉首末各 1 帧后，3 帧滑动中位的最小值。单位 %W/s，帧号按片子自己的帧率。
- 有初速：首 ≥ 1.5×谷 且 ≥ 10。不停：谷 ≥ 1。镜尾加：末 ≥ 1.3×谷、多出 ≥ 2、谷底在末 3 帧之前。几条线只用来分类，不是过关线。
- 读数是整幅的：物体自己动、版面层大动、四周拉丝都会算进来。判「合格」前跟踪一个不动的东西再核一次。
- 从最快落到一成用几帧看 speed_asym.py。
"""
import json
import sys

import numpy as np


def read3(fr, v):
    v = np.array(v, float)
    if len(v) < 5:
        return None
    m = np.array([np.median(v[max(0, i - 1):i + 2]) for i in range(len(v))])
    i = 1 + int(np.argmin(m[1:-1]))
    a, z, g = v[:3].mean(), v[-3:].mean(), m[i]
    return dict(a=a, g=g, z=z, gf=fr[i], start=a >= 1.5 * g and a >= 10, moving=g >= 1,
                end=z >= 1.3 * g and z - g >= 2 and i < len(v) - 3)


def line(r):
    if r is None:
        return '有效帧不够，量不了'
    return (f"{r['a']:.0f} / {r['g']:.1f}@F{r['gf']} / {r['z']:.0f}  "
            f"{'有初速' if r['start'] else '无初速'}·{'不停' if r['moving'] else '停'}·{'镜尾加' if r['end'] else '镜尾不加'}")


def main():
    if len(sys.argv) < 2:
        sys.exit(__doc__)
    d = json.load(open(sys.argv[1], encoding='utf8'))
    nf = {x['f']: x for x in json.load(open(sys.argv[2], encoding='utf8'))} if len(sys.argv) > 2 else None
    print('镜    帧          有效格   首 / 谷@帧 / 末')
    for s in d['shots']:
        c = [x for x in d['curves'] if x['shot'] == s['name'] and x['valid']]
        out = f"{s['name']:4} F{s['f0']}-{s['f1']}  {len(c)}/{s['f1'] - s['f0']}  {line(read3([x['f'] for x in c], [x['V'] for x in c]))}"
        if nf:
            q = [f for f in range(s['f0'] + 1, s['f1'] + 1) if f in nf and nf[f]['cov'] >= .3 and nf[f].get('inl', 0) >= .5]
            out += f"   | 补量({len(q)}) {line(read3(q, [nf[f]['V'] for f in q]))}"
        print(out)
    cuts = [f"F{c['cut']} {c['A']:.0f}→{c['B']:.0f}" for c in d['cuts'] if c.get('measurable')]
    print(f"切点两边（末 3 → 首 3，{len(cuts)}/{len(d['cuts'])} 个量得到）：" + '；'.join(cuts))


if __name__ == '__main__':
    main()
