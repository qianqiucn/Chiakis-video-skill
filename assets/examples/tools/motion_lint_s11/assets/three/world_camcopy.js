// Project 3D world script under assets/three/ — MUST be scanned for S11 on default page scan.
function updateWorld(st, cam, camera, auxCam) {
  // Three unexempt camera copies: position, quaternion, rotation
  st.fgPropA.position.copy(cam.position);
  st.fgPropB.quaternion.copy(cam.quaternion);
  st.fgPropC.rotation.copy(camera.rotation);

  // Exempt via S11 pragma (sky)
  // motion-ok: sky sky dome centered on camera
  st.skyDome.position.copy(cam.position);

  // Camera-to-camera copy: skipped by S11
  auxCam.position.copy(cam.position);
}
