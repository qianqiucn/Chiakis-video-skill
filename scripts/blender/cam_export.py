"""cam_export.py — 把 Blender 里定好的摄影机逐帧导成 JSON，给页面里的 three.js 用（混合镜头：Blender 渲 3D，
three.js 画她的插画卡片，两边同一台摄影机，卡片才贴得住）。

用法（经排队）：
  python -I -B -X utf8 scripts/run_queue.py blender --lane <谁> -- <blender> -b 场景.blend --python scripts/blender/cam_export.py -- 输出.json [--camera 名字] [--from 1] [--to 250] [--step 1]

导出的东西（已换成 three.js 坐标：Blender (x, y, z) → three (x, z, -y)）：
  fps、width、height（含 resolution_percentage）、frames[]：每帧 f（Blender 帧号）、m（摄影机 matrixWorld，16 个数，按列排，
  直接给 Matrix4.fromArray）、fov（three 的竖直视角，度）、aspect、shift（[x, y]，Blender 原值）、sensorFit、near、far、
  focus（对焦距离，米；没开景深为 null）、fstop。
页面那头用 lib/blender_cam.js 读：T3.three.blenderCam(json).apply(camera, 项目帧, { offset })。
步长小于 1（--step 0.25）就导子帧，页面按子帧取样时更准；默认整帧，中间由页面插值。
"""
import bpy, json, math, sys
from mathutils import Matrix

argv = sys.argv[sys.argv.index('--') + 1:] if '--' in sys.argv else []
if not argv:
    raise SystemExit('cam_export.py: 给出输出的 json 路径')
out = argv[0]
def opt(k, d):
    return argv[argv.index(k) + 1] if k in argv else d

sc = bpy.context.scene
cam = bpy.data.objects[opt('--camera', '')] if opt('--camera', '') else sc.camera
if cam is None or cam.type != 'CAMERA':
    raise SystemExit('cam_export.py: 场景里没有摄影机（用 --camera 指定）')
f0 = float(opt('--from', sc.frame_start)); f1 = float(opt('--to', sc.frame_end)); step = float(opt('--step', 1))
r = sc.render
W = round(r.resolution_x * r.resolution_percentage / 100); H = round(r.resolution_y * r.resolution_percentage / 100)
px_aspect = (r.pixel_aspect_x / r.pixel_aspect_y)
aspect = W * px_aspect / H
# Blender 世界（Z 朝上）→ three 世界（Y 朝上）：three = A · blender
A = Matrix(((1, 0, 0, 0), (0, 0, 1, 0), (0, -1, 0, 0), (0, 0, 0, 1)))

frames = []
f = f0
while f <= f1 + 1e-9:
    fi = math.floor(f); sub = f - fi
    sc.frame_set(int(fi), subframe=sub)
    d = cam.data
    m = A @ cam.matrix_world.normalized()
    fit = d.sensor_fit
    if fit == 'AUTO':
        fit = 'HORIZONTAL' if aspect >= 1 else 'VERTICAL'
    if d.type == 'PERSP':
        if fit == 'HORIZONTAL':
            half_w = d.sensor_width / (2 * d.lens)          # tan(水平半角)
            half_h = half_w / aspect
        else:
            sens = d.sensor_height if d.sensor_fit == 'VERTICAL' else d.sensor_width
            half_h = sens / (2 * d.lens)
            half_w = half_h * aspect
        fov = math.degrees(2 * math.atan(half_h))
    else:
        raise SystemExit('cam_export.py: 只支持透视摄影机')
    dof = d.dof
    focus = None
    if dof.use_dof:
        if dof.focus_object is not None:
            focus = (cam.matrix_world.inverted() @ dof.focus_object.matrix_world.translation).length
        else:
            focus = dof.focus_distance
    frames.append({
        'f': round(f, 6),
        'm': [m[r_][c] for c in range(4) for r_ in range(4)],   # 按列排
        'fov': fov, 'aspect': aspect, 'halfW': half_w, 'halfH': half_h,
        'shift': [d.shift_x, d.shift_y], 'sensorFit': fit,
        'near': d.clip_start, 'far': d.clip_end,
        'focus': focus, 'fstop': dof.aperture_fstop if dof.use_dof else None,
    })
    f += step

doc = {'from': 'blender ' + bpy.app.version_string, 'camera': cam.name, 'fps': sc.render.fps / sc.render.fps_base,
       'width': W, 'height': H, 'axis': 'three = (bx, bz, -by)', 'frames': frames}
with open(out, 'w', encoding='utf-8') as fh:
    json.dump(doc, fh)
print(f'cam_export: {len(frames)} 帧 → {out}')
