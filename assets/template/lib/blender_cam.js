/* lib/blender_cam.js — 读 scripts/blender/cam_export.py 导出的摄影机，逐帧套到 three.js 的 PerspectiveCamera 上。
 * 用在混合镜头：3D 由 Blender（Cycles）渲成序列帧，她的插画卡片在页面里用 three.js 画，两边同一台摄影机。
 *
 *   const bc = T3.three.blenderCam(json);           // json = cam_export.py 写的对象（fetch 来或内嵌）
 *   bc.apply(camera, f, { offset = 0, W = 1920, H = 1080 })
 *       f = 项目帧（可带小数，子帧照样取）；Blender 帧号 = f + offset。
 *       两帧之间：位置线性插值、朝向球面插值、视角线性插值；超出范围取两端。
 *       设好 matrixWorld（matrixAutoUpdate 关掉）、fov、aspect、near、far；有 shift 用 setViewOffset 实现。
 *       返回这一帧的 { focus, fstop }（没开景深是 null），给 film3d 的景深用。
 *   bc.range → [第一帧, 最后一帧]（Blender 帧号）
 * 坐标：导出时已换成 three 的（Blender (x, y, z) → three (x, z, -y)），场景里别的东西用同一换法。
 * 纯函数：同一个 f 永远同一结果，不读时钟、不用随机数。需要 window.THREE 或 window.THREE3.THREE / THREE_FILM3D.THREE。
 */
(function () {
  'use strict';
  const T3 = window.T3;
  if (!T3) throw new Error('lib/blender_cam.js: engine.js is not loaded: load it first');
  T3.three = T3.three || {};
  const getTHREE = () => window.THREE || (window.THREE3 && window.THREE3.THREE) || (window.THREE_FILM3D && window.THREE_FILM3D.THREE);

  T3.three.blenderCam = function (doc) {
    if (!doc || !Array.isArray(doc.frames) || !doc.frames.length) throw new Error('blenderCam: 不是 cam_export.py 导出的 json');
    const fr = doc.frames.slice().sort((a, b) => a.f - b.f);
    let cache = null;
    function decomposed(THREE) {
      if (cache) return cache;
      cache = fr.map((k) => {
        const m = new THREE.Matrix4().fromArray(k.m), p = new THREE.Vector3(), q = new THREE.Quaternion(), s = new THREE.Vector3();
        m.decompose(p, q, s);
        return { k, p, q };
      });
      return cache;
    }
    function at(bf) {
      if (bf <= fr[0].f) return [0, 0, 0];
      const n = fr.length - 1;
      if (bf >= fr[n].f) return [n, n, 0];
      let lo = 0, hi = n;
      while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (fr[mid].f <= bf) lo = mid; else hi = mid; }
      return [lo, hi, (bf - fr[lo].f) / (fr[hi].f - fr[lo].f)];
    }
    return {
      range: [fr[0].f, fr[fr.length - 1].f],
      apply(camera, f, { offset = 0, W = 1920, H = 1080 } = {}) {
        const THREE = getTHREE();
        if (!THREE) throw new Error('blenderCam: three.js 没有加载');
        const D = decomposed(THREE);
        const [i, j, u] = at(f + offset);
        const A = D[i], B = D[j], ka = A.k, kb = B.k;
        const p = A.p.clone().lerp(B.p, u), q = A.q.clone().slerp(B.q, u);
        const lerp = (a, b) => a + (b - a) * u;
        camera.matrixAutoUpdate = false;
        camera.position.copy(p); camera.quaternion.copy(q); camera.scale.set(1, 1, 1);
        camera.matrix.compose(p, q, new THREE.Vector3(1, 1, 1));
        camera.matrixWorld.copy(camera.matrix);
        camera.matrixWorldInverse.copy(camera.matrixWorld).invert();
        camera.fov = lerp(ka.fov, kb.fov);
        camera.aspect = ka.aspect;
        camera.near = ka.near; camera.far = ka.far;
        const sx = lerp(ka.shift[0], kb.shift[0]), sy = lerp(ka.shift[1], kb.shift[1]);
        if (sx || sy) {
          // Blender 的 shift 以「适配那条边」的长度为单位：横向适配按画宽，竖向适配按画高
          const unit = ka.sensorFit === 'VERTICAL' ? H : W;
          camera.setViewOffset(W, H, sx * unit, -sy * unit, W, H);
        } else if (camera.view && camera.view.enabled) camera.clearViewOffset();
        camera.updateProjectionMatrix();
        const fa = ka.focus, fb = kb.focus;
        return { focus: fa == null || fb == null ? (fa ?? fb ?? null) : lerp(fa, fb), fstop: ka.fstop ?? null };
      },
    };
  };
})();
