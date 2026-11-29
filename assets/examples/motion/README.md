# 2D Motion Library Demo & Unit Tests

Interactive visual showcase (`index.html`, `demo.js`) and standalone Node ≥ 22 unit tests (`run_tests.mjs`) covering every module in `assets/template/lib/motion/`.

## Visual Demo
Open `index.html` directly in any browser (or render via `scripts/snap.mjs`) to preview `move.rise`, `move.arrive`, `move.leave`, `move.settle`, `move.stagger`, `type.chars`, `type.roll`, `fx.shutter`, `fx.radial`, `fx.shake`, `trans.tail`, `time.twos`, and `her.wave` / `her.eyes` / `her.motes`; page 3 (frames 288–431) plays the R3 house tooling (`time.cue`, `move.arc`, `move.spring`, `type.glyphs`); page 4 (frames 432–575) plays R4 reveals (`fx.sheen`, `fx.grow` stroke & bloom fields, `trans.ink`); page 5 (frames 576–719) plays R4 lettering, split-flap, and tracks (`type.write` mask & line modes, `type.neon` tube & marquee bulbs, `type.flap`, `move.track`); page 6 (frames 720–863) plays the R5 ink-wash PV devices (`trans.brush`, `fx.swirl` / `vortex`, `fx.lens-warp`, `trans.ripple`, `her.eye-open`, `type.lyric-box`, `fx.kaleido`); pages 7–10 (frames 864–1439) play the R6 Lemo-Opuscar adaptations across pure 2D motion, print & transitions, paint/glow/craft, and Three.js / particle-morph / retime / CRT pipelines. `demo_glyphs.json` is generated from the bundled `assets/fonts/lxgw-marker-gothic/LXGWMarkerGothic-Regular.ttf` via `scripts/glyph_skeleton.py`. The page loads `../../template/`, so open it inside the skill folder.

## Unit Tests (Node ≥ 22 + Python, zero browser required)
```bash
node assets/examples/motion/run_tests.mjs
python -X utf8 assets/examples/motion/test_glyph_skeleton.py
```
- `test_ez.mjs`: named GSAP / CustomEase curves (`T3.EZ`) clamping, monotonicity, and custom Bezier parsing.
- `test_moves.mjs`: `arrive`, `leave`, `settle`, `stagger`, `css`, `motionProbe`, and determinism.
- `test_rise.mjs`: `T3.mv.rise` entrance/exit math, exponential/quadratic defaults, custom ease overrides, and purity.
- `test_type.mjs`: `T3.mv.chars`, `T3.mv.swap` (shared prefix lock), and `T3.mv.roll` (tabular decimals).
- `test_blur.mjs`: `T3.blur.shutter` (180° / 360° opaque sub-frame taps) and `T3.blur.radial` / `push`.
- `test_timing.mjs`: `T3.twos` (fractional `Posterize Time` stepping & landing re-anchors), `T3.relX`, `T3.shake`, and `T3.tail`.
- `test_her2d.mjs`: `T3.her.wave`, `T3.her.warp2` (two-pass alpha warp), `T3.her.eyes`, `T3.her.cam`, and `T3.her.motes`.
- `test_cues.mjs`: `T3.cue`, `T3.cueSpan`, `T3.beat` (named cues, beat offsets, the floor rule) and every named error.
- `test_carry.mjs`: `T3.mv.arc` (bend side, arc-length speed, overshoot past the end, `turn`) and `T3.mv.springFit` / `spring` (overshoot fit through `gsap.parseEase`, settle against an independent RK4 integration).
- `test_track.mjs`: `T3.mv.track` Fritsch–Carlson multi-key cubic interpolation, zero overshoot on monotone sequences, flat equal keys, and continuous inner velocity.
- `test_glyphs.mjs`: `T3.mv.glyphs` (LCS pairing, fade windows, alignment, chars / words / RegExp splits, CJK).
- `test_flap.mjs`: `T3.mv.flap` / `flapAt` split-flap phases, squash 1→0→1, direct vs cycle (12-flip cap), alignment, seam, and purity.
- `test_reveal.mjs`: `T3.mv.sheen`, `field.strokes`, `field.bloom`, `reveal`, and `ink` pixel-level checks via `mockCanvas`.
- `test_strokes.mjs`: `T3.mv.layout`, `strokeLen`, `write` (`line` and `mask`), `tube` ignition, and `bulbs` arc-length spacing via `mockCanvas`.
- `test_warp.mjs`: `T3.fx.swirl`, `T3.mv.vortex`, `T3.fx.lensWarp`, `T3.fx.ripple`, and `T3.mv.ripple` identities, radius bounds, endpoints, state preservation, and `T3MotionError` checks.
- `test_brush.mjs`: `T3.mv.brushAt` / `brush` phase boundaries, auto-calibrated `cover` threshold, monotone in/out coverage, seed determinism, and `T3MotionError` checks.
- `test_lids.mjs`: `T3.her.eyeOpenAt` / `eyeOpen` monotone `lidY` trajectory, `glint` / `leak` / `lash` envelopes, endpoints, and coexistence with `her2d.js`.
- `test_lyricbox.mjs`: `T3.type.lyricBoxAt` / `lyricBox` 1-f line cuts, `blur` & `lightbar` reveals, `key` flips, `hide` intervals, CJK/JP/emoji code-point splitting, and `T3MotionError` checks.
- `test_cards.mjs`: `T3.type.flashCardAt` / `flashCard` (`9 -> 6 -> 4 -> 3` f ladder, 3-f slam, integer jitter, flash rate ceiling), `T3.fx.monoInvert` (luma -> contrast -> invert -> accent, zero cyan), and `T3.type.scramble` / `steps` (16th-note locks, 3 ghost trails, damped bounce).
- `test_clocks.mjs`: `T3.freeze` (subject/noise frozen vs world/camera advancing), `T3.breathe` (twos-sampled beat cosine), and `T3.mv.ratchet` (half-beat freeze then stepped range rescale).
- `test_rig.mjs`: `T3.her.ik` (2-bone analytic IK, bend sides, unreachable straight stretch) and `T3.her.liftShadow` (`3-4` px landed -> `33-45` px airborne).
- `test_thread.mjs`: `T3.fx.thread` (pure-JS SVG/polyline arc-length resampler, Hermite connectors, curvature slowdown, `marks` pinned via `move.track`, speed-linked width).
- `test_papercam.mjs`: `T3.cam.paper` (`w2s` / `s2w` / `viewRect` / `annotate`) and `T3.cam.lookLag` (closed-form critical/exponential lag, pure frame-order independence).
- `test_halftone.mjs`: `T3.fx.benDay`, `T3.trans.dotZoomAt` / `dotZoom` (log-space zoom, `< 2.2..4.5` px anti-moiré tint fade), and `T3.trans.halftoneWipe` (100 % solid midpoint cover).
- `test_plates.mjs`: `T3.fx.plates` (`1.5..2.5` px registration offsets, `bandSteps`, noisy diagonal `stampLayer` sliding from `[5, -4]`, `seal` `1.35 -> 1.0` + shake/flash) and `T3.trans.squeegee` / `reink` (`26`-unit ragged front, half-beat accent lag, angled re-ink).
- `test_cuts.mjs`: `T3.trans.panelsMerge` (`0.42` s merge, first-half border fade, `tau = 0.11` s warm-white flash), `pipPush` (`0.25` s in / `0.33` s out + stamp), `bayer` (`4x4`/`8x8` dither + swirl + mosaic), `centerGate`, and `T3.fx.colorWave`.
- `test_glow.mjs`: `T3.fx.glow` (4-level halation pyramid, silhouette occlusion, ghost afterglow, soft-shoulder tonemap, dither) and `T3.fx.impactCel` (2-f inverted cel silhouette + radial speed lines + flash ceiling).
- `test_inklayers.mjs`: `T3.fx.inkLayers` (5 ink tones `0.96..0.16`, `{ wet, dry, col }` canvases, crawl-free `u * gapLen` feibai breaks, wet rim pooling, mineral soak).
- `test_craft.mjs`: `T3.fx.papercut` (local-space cached contours & per-glyph cut edges), `T3.fx.riso` (3-plate spot screen + `8-14` px beat snap & `0.25` s settle), `T3.fx.crayonResist` (wax tooth adhesion + watercolour resist), and `T3.fx.foil` (hue-preserving tonemap + gold-masked glint sweep).
- `test_boil.mjs`: `T3.fx.boil` / `boilPoints` / `boilIndex` (3 drawings at 12 fps via `T3.twos`, `<= 2` px normal displacement, zoom-invariant screen-space stroke).
- `test_three_post.mjs`: `T3.fx.envSweep.at`, `T3.fx.colorWave3d.at` (exact parameter parity with 2D `colorWaveAt`), lazy `window.THREE` resolution, and `T3MotionError` guards.
- `test_morph.mjs`: `T3.fx.particleMorph` (strict particle count conservation, 2D Morton Z-order pairing, frame-order purity) and `T3.fx.lockOnAt` / `lockOn` (`0.20` s `1.9 -> 1` + `45° -> 0°` + `3`-f lock flash convergence, `<= 3/s` flash ceiling).
- `test_retime.mjs`: `T3.retime` trapezoidal speed-curve integration, 360°-shutter `blend` window averaging on speed-ups, and 2-frame crossfade on slow motion.
- `test_crt.mjs`: `T3.fx.crtAt` / `crt` scanlines, YCbCr chroma bleed, VHS tracking bursts, power-on beam, and `T3.fx.lensWarp` barrel delegation.
- `test_glyph_skeleton.py`: Zhang–Suen thinning (bar, ring, L, T), junction-aware stroke tracing, RDP, and bundled font skeleton extraction.
- `test_load.mjs`: load order guards, error handling, and `scripts/motion_lint.mjs` integration.
- `_harness.mjs`: loads the template's scripts into a Node `vm` context and provides `mockCanvas` for deterministic RGBA pixel assertions in Node.
