# `T3.film3d` Route A Demo & Tests

Standalone demonstration and automated tests for `assets/template/lib/film3d.js` (`T3.film3d`) and `assets/template/lib/film3d_boot.mjs`.

## Files
- `index.html` + `demo.js` — 48-frame (`f0..f47`, 24 fps) deterministic Route A scene with metallic PBR geometry + `RoomEnvironment`, fixed-seed `GTAOPass`, stage-locked `UnrealBloomPass` (area-average prepass at `T3.RS > 1`), optional `softKnee` (`?knee=1`, OFF by default), 16-subframe R2 AA / thin-lens DOF / 180° shutter with `clampSubframe([0, 48])`, and 96 moving fine highlights for 48-frame flicker measurement.
- `test_film3d.mjs` — Node-only unit test suite: static determinism/decoupling scan (`film3d.js`, `film3d_boot.mjs`, `project3d.js`, `relief3d.js`, `GTAOPass.js`), `clampSubframe` boundary tests, fixed `dt = 1/(T3.FPS||24)` & `softKnee` default-OFF integration checks, and `project3d`/`relief3d` tail-frame clamping verification.

## Commands
```powershell
# Unit tests (no browser required)
node assets/examples/film3d/test_film3d.mjs

# Native 2K verification (via run_queue.py)
python -I -B -X utf8 scripts/run_queue.py web --lane agy -- node scripts/native_check.mjs assets/examples/film3d/index.html 0,24,47 --scale 1.3333333
```
