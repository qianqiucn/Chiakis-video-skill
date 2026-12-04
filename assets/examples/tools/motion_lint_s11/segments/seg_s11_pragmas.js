// motion-sheet: inline
// motion: curve.house
/* motion sheet
| moment | element | frames | id | ease | stagger/settle | departure |
|---|---|---|---|---|---|---|
| test | prop | 0-24 | curve.house | T3.EZ.snap | none | cut |
*/
function segTest(f, t, st, cam) {
  const k = T3.EZ.snap(t);
  T3.motionProbe('p1', 0, 24, () => ({ x: k }));
  T3.motionProbe('p2', 0, 24, () => ({ y: k }));
  T3.motionProbe('p3', 0, 24, () => ({ s: 1 + k }));

  // --- A. All 5 S11 pragma kinds exempt S11 ---
  // motion-ok: sky sky dome follows camera
  st.sky.position.copy(cam.position);
  // motion-ok: haze atmosphere shell centered on camera
  st.haze.position.copy(cam.position);
  // motion-ok: dust ambient dust volume around camera
  st.dust.position.copy(cam.position);
  // motion-ok: hud 3D reticle aligned to camera
  st.hud.quaternion.copy(cam.quaternion);
  // motion-ok: cam-copy approved lens-flare anchor
  st.flare.rotation.copy(cam.rotation);

  // --- B. S11 pragma kinds MUST NOT exempt S5, S6, or S7 ---
  // motion-ok: sky trying to hide S5 inline smoothstep
  const badS5Sky = t * t * (3 - 2 * t);
  // motion-ok: haze trying to hide S5 hand-written ease
  const badEase = (u) => 1 - Math.pow(1 - u, 3);
  const badS5Haze = badEase(t);
  // motion-ok: dust trying to hide S6 linear
  const badS6Dust = T3.ease.linear(t);
  // motion-ok: hud trying to hide S6 gsap none
  const badS6Hud = { ease: 'none' };
  // motion-ok: cam-copy trying to hide S7 per-frame table
  const badS7CamCopy = [0.0, 0.4, 0.8, 1.0][f];

  // --- C. Motion pragma (steps) MUST NOT exempt S11 ---
  // motion-ok: steps mechanical cadence does not justify camera glue
  st.gluedProp.position.copy(cam.position);

  return [badS5Sky, badS5Haze, badS6Dust, badS6Hud, badS7CamCopy];
}
