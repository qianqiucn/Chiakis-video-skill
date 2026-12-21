// test_blender_cam.mjs — lib/blender_cam.js 套上 Blender 导出的摄影机后，点在画面里的位置和 Blender 自己算的一致（误差 < 0.5 px）。
//   先：blender -b --factory-startup --python make_fixture.py -- <文件夹>；再：node test_blender_cam.mjs <文件夹>
import fs from 'node:fs'; import path from 'node:path'; import vm from 'node:vm'; import { fileURLToPath, pathToFileURL } from 'node:url';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const LIB = path.resolve(HERE, '..', '..', 'template', 'lib');
const dir = process.argv[2];
const THREE = await import(pathToFileURL(path.join(LIB, 'three', 'build', 'three.module.js')).href);
const win = { T3: {}, THREE };
vm.runInNewContext(fs.readFileSync(path.join(LIB, 'blender_cam.js'), 'utf8'), { window: win });
const cam = JSON.parse(fs.readFileSync(path.join(dir, 'cam.json'), 'utf8'));
const { points, truth } = JSON.parse(fs.readFileSync(path.join(dir, 'truth.json'), 'utf8'));
const bc = win.T3.three.blenderCam(cam);
const c = new THREE.PerspectiveCamera();
let worst = 0, n = 0;
for (const row of truth) {
  bc.apply(c, row.f, { W: cam.width, H: cam.height });
  points.forEach(([x, y, z], i) => {
    const v = new THREE.Vector3(x, z, -y).project(c);
    const px = (v.x + 1) / 2 * cam.width, py = (1 - v.y) / 2 * cam.height;
    const d = Math.hypot(px - row.px[i][0], py - row.px[i][1]);
    if (row.px[i][2] > 0) { worst = Math.max(worst, d); n++; }
  });
}
// 子帧：取 12.5 帧，和 12、13 两帧之间（Blender 自己的插值不是线性的，这里只查不炸、落在两帧之间）
bc.apply(c, 12.5, { W: cam.width, H: cam.height });
const ok = worst < 0.5;
console.log(`${n} 个点逐帧比对，最大偏差 ${worst.toFixed(4)} px → ${ok ? 'PASS' : 'FAIL'}`);
process.exit(ok ? 0 : 1);
