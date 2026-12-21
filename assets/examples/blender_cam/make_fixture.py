"""在 Blender 里搭一台会动、会变焦、带 shift 的摄影机，导出它（cam_export.py），并用 Blender 自己的投影算几个点的像素位置，
给 test_blender_cam.mjs 对答案。运行：blender -b --factory-startup --python make_fixture.py -- <输出文件夹>"""
import bpy, json, sys, os, runpy
from mathutils import Vector
from bpy_extras.object_utils import world_to_camera_view
out = sys.argv[sys.argv.index('--') + 1]
os.makedirs(out, exist_ok=True)
sc = bpy.context.scene
sc.render.resolution_x, sc.render.resolution_y, sc.render.resolution_percentage = 1920, 1080, 100
sc.render.fps = 24; sc.frame_start, sc.frame_end = 1, 48
cd = bpy.data.cameras.new('cam'); cam = bpy.data.objects.new('cam', cd); sc.collection.objects.link(cam); sc.camera = cam
cd.sensor_width = 36; cd.clip_start = 0.1; cd.clip_end = 500
keys = [(1, (0, -12, 3), (80, 0, 0), 35, 0, 0), (24, (6, -8, 5), (70, 0, 35), 50, 0.12, -0.06), (48, (-4, -5, 2), (85, 10, -25), 24, -0.05, 0.08)]
for f, loc, rot, lens, sx, sy in keys:
    cam.location = loc; cam.rotation_euler = [v * 3.14159265 / 180 for v in rot]; cd.lens = lens; cd.shift_x = sx; cd.shift_y = sy
    cam.keyframe_insert('location', frame=f); cam.keyframe_insert('rotation_euler', frame=f)
    cd.keyframe_insert('lens', frame=f); cd.keyframe_insert('shift_x', frame=f); cd.keyframe_insert('shift_y', frame=f)
pts = [Vector(p) for p in [(0, 0, 0), (2, 3, 1), (-3, 1, 2.5), (1, -2, 0.5), (4, 6, 3)]]
truth = []
for f in range(1, 49):
    sc.frame_set(f)
    row = []
    for p in pts:
        v = world_to_camera_view(sc, cam, p)
        row.append([v.x * 1920, (1 - v.y) * 1080, v.z])
    truth.append({'f': f, 'px': row})
json.dump({'points': [list(p) for p in pts], 'truth': truth}, open(os.path.join(out, 'truth.json'), 'w'))
here = os.path.dirname(os.path.abspath(__file__))
sys.argv = ['cam_export.py', '--', os.path.join(out, 'cam.json')]
runpy.run_path(os.path.join(here, '..', '..', '..', 'scripts', 'blender', 'cam_export.py'), run_name='__main__')
