// motion-sheet: inline
// motion: cam.orbit-crane, cam.insert-push, move.arrive, move.settle, move.drift
/* motion sheet · film3d_demo (3d/edit) · curve family: style-grammar §6b, product/calm · beat: none (48 f showcase & flicker testbed)
| moment | element | frames (start / length) | id | ease | stagger / settle | departure and reason |
|---|---|---|---|---|---|---|
| orbit push | perspective camera | -8 / 63 (visible 0..47) | cam.orbit-crane, cam.insert-push | T3.EZ.sine | padded 8 f each side so cut opens and exits moving | S-curve orbital dolly keeps focal plane at z=-0.2 across 48 f |
| hero turn | brass/steel rings + octahedron | 0 / 24 + settle 24..47 | move.arrive, move.settle | T3.EZ.p4out + settle | arrive 0→108° over 24 f, then T3.mv.settle drift (~17° over f24..47) | front-loaded arrival into continuous settle replaces constant angular speed |
| glint drift | 96 fine bright star flecks | -12 / 72 (visible 0..47) | move.drift | T3.EZ.sine | padded 12 f each side (~0.4-0.9 stage px/f) | non-uniform sine drift preserves subpixel moving-highlight flicker test across all 48 f |
Probes: film3d.cam.orbit, film3d.hero.arrive, film3d.stars.drift
*/
/* assets/examples/film3d/demo.js — 48-frame deterministic T3.film3d showcase & flicker testbed.
 *
 * Exercises:
 *   - Singleton WebGLRenderer following T3.RS (1080p at RS=1, native 2560x1440 at RS=4/3)
 *   - Metallic PBR geometry + RoomEnvironment PMREM + applyMetalEnvMap
 *   - Fixed-seed GTAOPass (final mode) + PCF soft shadows
 *   - Stage-locked UnrealBloomPass (with area-average prepass at RS > 1)
 *   - Optional C1 softKnee (?knee=1, OFF by default)
 *   - 16-subframe R2 AA + Shirley-Chiu thin-lens DOF + 180-deg shutter + clampSubframe([0, 48])
 *   - 96 moving fine bright highlights (0.8-2.2 stage px stars + water-like glint flecks) over 48 frames
 */
(function () {
  'use strict';

  const SHOT_F0 = 0;
  const SHOT_F1 = 48;

  function hash01(i, salt) {
    let h = Math.imul(i ^ (salt * 374761393), 668265263);
    h = Math.imul(h ^ (h >>> 13), 1274126177);
    return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
  }

  T3.register({
    id: 'film3d_demo',
    start: 0,
    end: 2,
    z: 10,
    init(layer) {
      const THREE = window.THREE;
      const F3 = T3.film3d;
      const params = new URLSearchParams(location.search);
      const kneeOn = params.get('knee') === '1';
      const starsOn = params.get('stars') !== '0';
      const subOverride = params.has('subframes') ? parseInt(params.get('subframes'), 10) : null;

      const stageCv = T3.stageCanvas({ w: 1920, h: 1080, parent: layer, z: 1 });
      stageCv.canvas.className = 'film3d-stage-canvas';

      const scene = new THREE.Scene();
      const envTex = F3.roomEnv();
      if (envTex) {
        scene.environment = envTex;
        scene.environmentIntensity = 0.55;
      }

      const camera = new THREE.PerspectiveCamera(38, 1920 / 1080, 0.1, 80);

      // Lighting: warm key shadow caster + cool rim + subtle ambient fill
      const hemi = new THREE.HemisphereLight(0x88a8dd, 0x1a1410, 0.45);
      scene.add(hemi);

      const keyLight = new THREE.DirectionalLight(0xffe6c4, 2.4);
      keyLight.position.set(5.5, 8.2, 6.0);
      keyLight.castShadow = true;
      keyLight.shadow.mapSize.set(2048, 2048);
      keyLight.shadow.camera.near = 1;
      keyLight.shadow.camera.far = 26;
      keyLight.shadow.camera.left = -7;
      keyLight.shadow.camera.right = 7;
      keyLight.shadow.camera.top = 5;
      keyLight.shadow.camera.bottom = -5;
      keyLight.shadow.bias = -0.0005;
      scene.add(keyLight);

      const rimLight = new THREE.PointLight(0x52c8ff, 14.0, 22, 1.6);
      rimLight.position.set(-4.2, 2.6, -2.5);
      scene.add(rimLight);

      // Matte architectural plinth & stepped blocks (strong GTAO contact crevices)
      const stoneMat = new THREE.MeshStandardMaterial({ color: 0x202838, roughness: 0.78, metalness: 0.08 });
      const plinth = new THREE.Mesh(new THREE.BoxGeometry(16, 0.6, 12), stoneMat);
      plinth.position.set(0, -1.9, -1.0);
      plinth.receiveShadow = true;
      scene.add(plinth);

      const step1 = new THREE.Mesh(new THREE.BoxGeometry(5.2, 0.45, 3.6), stoneMat);
      step1.position.set(0, -1.375, -0.4);
      step1.castShadow = true;
      step1.receiveShadow = true;
      scene.add(step1);

      const backWall = new THREE.Mesh(new THREE.BoxGeometry(18, 8.5, 0.4), stoneMat);
      backWall.position.set(0, 2.1, -6.2);
      backWall.receiveShadow = true;
      scene.add(backWall);

      for (let i = -2; i <= 2; i++) {
        if (i === 0) continue;
        const pillar = new THREE.Mesh(new THREE.BoxGeometry(0.65, 2.2 + Math.abs(i) * 0.45, 0.65), stoneMat);
        pillar.position.set(i * 1.9, -0.5 + Math.abs(i) * 0.225, -2.4 - Math.abs(i) * 0.25);
        pillar.castShadow = true;
        pillar.receiveShadow = true;
        scene.add(pillar);
      }

      // Metallic hero centerpiece (exercises r187 applyMetalEnvMap + RoomEnvironment reflections)
      const brassMat = new THREE.MeshStandardMaterial({ color: 0xd9a85c, roughness: 0.18, metalness: 0.94 });
      const steelMat = new THREE.MeshStandardMaterial({ color: 0x9ab4d4, roughness: 0.22, metalness: 0.90 });

      const heroGroup = new THREE.Group();
      heroGroup.position.set(0, 0.25, -0.2);

      const outerRing = new THREE.Mesh(new THREE.TorusGeometry(1.55, 0.11, 24, 96), brassMat);
      outerRing.castShadow = true;
      outerRing.receiveShadow = true;
      heroGroup.add(outerRing);

      const innerRing = new THREE.Mesh(new THREE.TorusGeometry(1.10, 0.08, 20, 72), steelMat);
      innerRing.rotation.x = Math.PI * 0.35;
      innerRing.castShadow = true;
      heroGroup.add(innerRing);

      const coreOcta = new THREE.Mesh(new THREE.OctahedronGeometry(0.58, 0), brassMat);
      coreOcta.castShadow = true;
      heroGroup.add(coreOcta);

      // Emissive filaments & side accent bars (drive stageBloom)
      const coreGlowMat = new THREE.MeshBasicMaterial({
        color: new THREE.Color('#ffd484').multiplyScalar(2.4),
        toneMapped: false,
      });
      const coreOrb = new THREE.Mesh(new THREE.SphereGeometry(0.28, 32, 24), coreGlowMat);
      coreOrb.userData.isLightSource = true;
      heroGroup.add(coreOrb);
      scene.add(heroGroup);

      const leftBar = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 2.8, 0.16),
        new THREE.MeshBasicMaterial({ color: new THREE.Color('#66e4ff').multiplyScalar(2.1), toneMapped: false })
      );
      leftBar.position.set(-3.4, 0.15, -0.9);
      leftBar.userData.isLightSource = true;
      scene.add(leftBar);

      const rightBar = new THREE.Mesh(
        new THREE.BoxGeometry(0.16, 2.8, 0.16),
        new THREE.MeshBasicMaterial({ color: new THREE.Color('#ff9248').multiplyScalar(2.2), toneMapped: false })
      );
      rightBar.position.set(3.4, 0.15, -0.9);
      rightBar.userData.isLightSource = true;
      scene.add(rightBar);

      // Foreground out-of-focus column (exercises thin-lens DOF)
      const fgPost = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.19, 3.6, 24), steelMat);
      fgPost.position.set(-2.35, -0.35, 3.4);
      fgPost.castShadow = true;
      scene.add(fgPost);

      // 96 moving fine bright highlights (0.8-2.2 stage px stars + glint band for 48-frame flicker check)
      let starGroup = null;
      const starSeeds = [];
      if (starsOn) {
        starGroup = new THREE.Group();
        const starGeo = new THREE.SphereGeometry(1, 10, 8);
        const STAR_COUNT = 96;
        for (let i = 0; i < STAR_COUNT; i++) {
          const sx = (hash01(i, 1) - 0.5) * 11.4;
          const sy = (hash01(i, 2) - 0.5) * 5.8 + 0.35;
          const sz = -1.8 - hash01(i, 3) * 3.6;
          const sr = 0.011 + hash01(i, 4) * 0.016; // ~0.8 to 2.2 stage px radius
          const gain = 1.65 + hash01(i, 5) * 1.75;
          const tint = hash01(i, 6) < 0.5 ? '#d8eeff' : '#ffe8c0';
          const mat = new THREE.MeshBasicMaterial({
            color: new THREE.Color(tint).multiplyScalar(gain),
            toneMapped: false,
          });
          const m = new THREE.Mesh(starGeo, mat);
          m.position.set(sx, sy, sz);
          m.scale.setScalar(sr);
          m.userData.isLightSource = true;
          m.userData.__gtaoSkip = true;
          starGroup.add(m);
          starSeeds.push({ mesh: m, x0: sx, y0: sy, z0: sz, phase: hash01(i, 7) * Math.PI * 2 });
        }
        scene.add(starGroup);
      }

      if (envTex) F3.applyMetalEnvMap(scene, envTex, { minMetalness: 0.30 });
      F3.compile(scene, camera);

      const DEG2RAD = Math.PI / 180;
      const STAR_K0 = T3.EZ.at(0, -12, 72, 'sine');
      const STAR_K1 = T3.EZ.at(47, -12, 72, 'sine');

      const camPose = (fSub) => {
        const k = T3.EZ.at(fSub, -8, 63, 'sine');
        return {
          x: -0.45 + 0.90 * k,
          y: 0.55 - 0.16 * k,
          z: 8.4 - 0.70 * k,
        };
      };

      const heroPose = (fSub) => {
        const a = T3.mv.arrive(fSub, { at: 0, dur: 24, ease: 'p4out', from: { r: 0 }, to: { r: 108 } });
        const st = T3.mv.settle(fSub, 24, { dir: [1, 0], pxPerSec: 22, scale: 0 });
        return { r: a.r + st.x };
      };

      const starPose = (fSub) => {
        const k = T3.EZ.at(fSub, -12, 72, 'sine');
        const u = (k - STAR_K0) / (STAR_K1 - STAR_K0);
        const yArc = T3.EZ.at(fSub, -4, 28, 'sine') - T3.EZ.at(fSub, 24, 28, 'sine');
        return {
          x: 0.40 * u,
          y: 0.14 * yArc,
        };
      };

      T3.motionProbe('film3d.cam.orbit', 0, 47, (f) => {
        const c = camPose(f);
        return { x: c.x * 200, y: c.y * 200 };
      }, { kind: 'camera', seg: 'film3d_demo' });
      T3.motionProbe('film3d.hero.arrive', 0, 47, heroPose, { kind: 'arrive', seg: 'film3d_demo' });
      T3.motionProbe('film3d.stars.drift', 0, 47, (f) => {
        const s = starPose(f);
        return { x: s.x * 160, y: s.y * 160 };
      }, { kind: 'other', seg: 'film3d_demo' });

      const updateScene = (fSub) => {
        const c = camPose(fSub);
        camera.position.set(c.x, c.y, c.z);
        camera.lookAt(0, 0.05, -0.35);

        const rad = heroPose(fSub).r * DEG2RAD;
        outerRing.rotation.x = 0.38 + rad * 0.667;
        outerRing.rotation.y = 0.20 + rad * 1.000;
        innerRing.rotation.y = -0.30 - rad * 1.146;
        innerRing.rotation.z = 0.15 + rad * 0.500;
        coreOcta.rotation.y = rad * 1.354;
        coreOcta.rotation.x = rad * 0.583;

        if (starGroup) {
          // Non-uniform sine drift (~0.4-0.9 stage px/frame) across all 48 frames
          const sp = starPose(fSub);
          starGroup.position.x = sp.x;
          starGroup.position.y = sp.y;
        }
      };

      this._state = {
        stageCv,
        scene,
        camera,
        updateScene,
        kneeOn,
        subOverride,
      };
    },
    render(t) {
      const f = T3.frame(t);
      const st = this._state;
      const F3 = T3.film3d;

      let sfMin = Infinity;
      let sfMax = -Infinity;
      let sfCount = 0;

      const renderOpts = {
        frame: f,
        shotRange: [SHOT_F0, SHOT_F1],
        shutter: 0.50,
        clearColor: 0x050812,
        clearAlpha: 1,
        shadows: true,
        gtao: { radius: 0.45, distanceExponent: 1.8, thickness: 0.65, scale: 1.35, samples: 16, blendIntensity: 0.95 },
        bloom: { strength: 0.52, radius: 0.40, threshold: 0.85 },
        softKnee: st.kneeOn ? { start: 0.88, cap: 1.22 } : false,
        dof: { focusDist: 8.2, aperture: 0.035 },
        exposure: 1.0,
        vignetteCorner: 0.36,
        shotTag: 'film3d_demo',
        onSubframe(fSub) {
          if (fSub < sfMin) sfMin = fSub;
          if (fSub > sfMax) sfMax = fSub;
          sfCount++;
          st.updateScene(fSub);
        },
      };
      if (st.subOverride != null && Number.isFinite(st.subOverride)) {
        renderOpts.subframes = st.subOverride;
      }

      F3.render(st.stageCv.ctx, st.scene, st.camera, renderOpts);

      const sz = F3.size();
      const p = F3._pipe();
      const ctm = st.stageCv.ctx.getTransform();
      window.__FILM3D_DEMO_INFO = {
        frame: f,
        rs: F3.rs(),
        mode: F3.getMode(),
        size: sz,
        stageCanvas: [st.stageCv.canvas.width, st.stageCv.canvas.height],
        ctmA: +ctm.a.toFixed(6),
        ctmD: +ctm.d.toFixed(6),
        bloomBright: p && p.bloomPass ? [p.bloomPass.renderTargetBright.width, p.bloomPass.renderTargetBright.height] : null,
        bloomLocked: !!(p && p.bloomPass && p.bloomPass.userData && p.bloomPass.userData.stageLocked),
        softKneeEnabled: !!(p && p.softKneePass && p.softKneePass.enabled),
        subframeCount: sfCount,
        subframeMin: sfMin,
        subframeMax: sfMax,
        stats: F3.stats(),
      };
    },
  });
})();
