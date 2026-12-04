// Library file under lib/ — must be skipped by S11 page scan.
function libCameraHelper(obj, cam) {
  obj.position.copy(cam.position);
  obj.quaternion.copy(cam.quaternion);
}
