# Third-Party Notices

Original documentation, scripts, workflows, and templates in **Chiaki's-video-skill** are released under the **MIT License** (see `LICENSE`).
The following third-party libraries, reference catalogues, textures, and fonts are bundled or adapted under their respective licences:

---

## 1. GSAP 3.15.1 (GreenSock Animation Platform)
- **Location**: `assets/template/lib/gsap/`
- **Copyright**: GreenSock / Webflow
- **License**: GSAP Standard "No Charge" License (see `assets/template/lib/gsap/LICENSE.txt`)
- **Notes**: UMD builds bundled for deterministic offline `file://` playback (`gsap`, `CustomEase`, `SplitText`, `DrawSVGPlugin`, `MorphSVGPlugin`, `MotionPathPlugin`, `Physics2DPlugin`, `TextPlugin`, `CustomBounce`, `CustomWiggle`). `ScrambleTextPlugin` is intentionally omitted for frame determinism.

## 2. mg-styles-15 (Procedural Audio Engine `mgaudio`, Style Catalogue, CC0 Textures)
- **Source**: https://github.com/Vincentwei1021/mg-styles-15
- **Copyright**: Copyright (c) 2026 Vincentwei1021
- **License**: MIT License (see `assets/mgaudio/LICENSE`)
- **Used in**:
  - `assets/mgaudio/` — 48 kHz procedural synth, SFX, mixing & `-14 LUFS` mastering engine
  - `references/mg-styles.md` — 15 motion-design style catalogue (adapted & pruned for 2D workflows)
  - `assets/textures/` — CC0 film grain, dust, paper, and washi overlays

## 3. video-shotcraft (124 Motion-Design Shot Recipes)
- **Source**: https://github.com/hch2025/video-shotcraft
- **Copyright**: Copyright (c) 2025–2026 hch2025
- **License**: Apache License, Version 2.0
- **Used in**: `references/shot-recipes.md` (124 named shot recipes, paraphrased into studio reference format)

## 4. Bundled Open-Source Font Library (`assets/fonts/`)
- **Location**: `assets/fonts/` (59 curated families across Latin, Display, Mono, Pixel, CJK, and Japanese categories)
- **Licenses**: **SIL Open Font License 1.1 (OFL-1.1)** and **Apache License 2.0** only (100% free for personal and commercial video production)
- **Full Attribution**: Each family folder in `assets/fonts/<slug>/` preserves its verbatim `OFL.txt` or `LICENSE.txt`. Machine-readable metadata and per-family designer/license credits are listed in `assets/fonts/catalog.json` and `assets/fonts/catalog.md`. Use `python -I scripts/fonts.py credits <project>` to generate end-credit lines automatically.
- **Template Sample Font**: `assets/template/lib/fonts/BodoniModaItalic_opsz6_w500.ttf` (Bodoni Moda, SIL Open Font License 1.1).

## 5. Self-Contained Anime 19-Part SemanticSam Loader (`scripts/vision/_l2dsam/`) & Optional Vision Weights
- **Location**: `scripts/vision/_l2dsam/`
- **Upstream Sources**:
  - `shitagaki-lab/see-through` (SIGGRAPH 2026 SemanticSam adapter): https://github.com/shitagaki-lab/see-through — **Apache License 2.0**
  - Meta Segment Anything (`segment-anything`) & HQ-SAM (`sam-hq`): **Apache License 2.0**
- **License**: Full verbatim Apache License 2.0 text is bundled at `scripts/vision/_l2dsam/LICENSE`. Modified files (`extend_sam.py`, `sam/build_sam.py`) carry adaptation notices per Apache-2.0 §4(b).
- **On-Demand HuggingFace Weights** (downloaded only when invoking `scripts/vision/cutout.py`, `part_cutout.py`, or `depth.py`):
  - `ZhengPeng7/BiRefNet_HR`, `ZhengPeng7/BiRefNet_HR-matting`, and `joelseytre/toonout` — **MIT License**
  - `24yearsold/l2d_sam_iter2` (`checkpoint-18000.pt`) and `depth-anything/Depth-Anything-V2-Small-hf` — **Apache License 2.0**
- **Three.js (`r187`, npm `three@0.187.0`)** (`assets/template/lib/three/three.min.js`, `assets/template/lib/three/LICENSE`) — **MIT License**, Copyright (c) 2010–2026 three.js authors (a classic-script `file://` conversion of the official, unminified `build/three.core.js` and `build/three.module.js`, produced by `scripts/tools/esm_to_classic.py`).
  - The r187 add-ons `examples/jsm/loaders/GLTFLoader.js`, `examples/jsm/utils/BufferGeometryUtils.js` and `examples/jsm/utils/SkeletonUtils.js` are bundled unchanged under `assets/template/lib/three/examples/jsm/`, same MIT License. `assets/template/lib/three/GLTFLoader.classic.js` is a mechanical classic-script conversion of them (SkeletonUtils' `clone` inlined), produced by `scripts/tools/esm_to_classic.py` and not edited by hand.
  - The official r187 ESM core files (`assets/template/lib/three/build/three.core.js`, `three.module.js`, `three.module.min.js`) and additional `examples/jsm/` add-ons (`environments/RoomEnvironment.js`, `loaders/HDRLoader.js`, `math/SimplexNoise.js`, `postprocessing/{EffectComposer,MaskPass,OutputPass,Pass,RenderPass,ShaderPass,UnrealBloomPass}.js`, `shaders/{CopyShader,GTAOShader,LuminosityHighPassShader,OutputShader,PoissonDenoiseShader}.js`) are bundled unchanged under the same MIT License. **`examples/jsm/postprocessing/GTAOPass.js` is modified** from upstream: its per-pixel noise generation replaces `Math.random()` with a deterministic fixed-seed PRNG so every render frame is bit-reproducible.

## 6. Motion Canvas (named cues, arc travel, code morph, trim paths)
- **Source**: https://github.com/motion-canvas/motion-canvas
- **Copyright**: Copyright (c) 2022 motion-canvas
- **License**: MIT License
- **Used in**: `references/style-grammar.md` §2 (named cues, after its time events) and §6b (arc travel), `references/graphic-design.md` §2 (the shared-glyph word change, after its code morph), `references/mg-styles.md` 2 Line Art (both trims moving, the tip riding the end). Ideas only; no source files are copied.

## 7. Lemo-Opuscar (Motion Library R6 Adaptations)
- **Source**: https://github.com/lemomo-ai/lemo-opuscar
- **Copyright**: Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab
- **License**: MIT License (code only; prose documentation in upstream `*.md` is CC BY-NC 4.0 and is not copied)
- **Adapted in**:
  - `assets/template/lib/motion/cards.js` (`type.flash-card`, `fx.mono-invert`, `type.scramble`)
  - `assets/template/lib/motion/clocks.js` (`time.freeze`, `move.ratchet`)
  - `assets/template/lib/motion/rig.js` (`her.ik`)
  - `assets/template/lib/motion/thread.js` (`fx.thread`)
  - `assets/template/lib/motion/papercam.js` (`cam.paper`, `cam.look-lag`)
  - `assets/template/lib/motion/halftone.js` (`trans.dot-zoom`, `trans.halftone-wipe`)
  - `assets/template/lib/motion/plates.js` (`fx.plates`, `trans.squeegee`)
  - `assets/template/lib/motion/cuts.js` (`trans.panels-merge`, `trans.pip-push`, `trans.bayer`, `trans.center-gate`, `fx.color-wave`)
  - `assets/template/lib/motion/glow.js` (`fx.glow`, `fx.impact-cel`)
  - `assets/template/lib/motion/inklayers.js` (`fx.ink-layers`)
  - `assets/template/lib/motion/craft.js` (`fx.papercut-edge`, `fx.riso`, `fx.crayon-resist`, `fx.foil`)
  - `assets/template/lib/motion/boil.js` (`fx.boil`)
  - `assets/template/lib/motion/three_post.js` (`fx.env-sweep`, `fx.dof3d`, `fx.ao3d`, `fx.color-wave3d`, `fx.lineart`)
  - `assets/template/lib/motion/morph.js` (`fx.particle-morph`, `fx.lock-on`)
  - `assets/template/lib/motion/retime.js` (`time.retime`)
  - `assets/template/lib/motion/crt.js` (`fx.crt`)
- **Full MIT License Text**:
  ```text
  MIT License

  Copyright (c) 2026 SecondFirst Pty Ltd, trading as LemoLab

  Permission is hereby granted, free of charge, to any person obtaining a copy of this software and associated documentation files (the "Software"), to deal in the Software without restriction, including without limitation the rights to use, copy, modify, merge, publish, distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the Software is furnished to do so, subject to the following conditions:

  The above copyright notice and this permission notice (including the next paragraph) shall be included in all copies or substantial portions of the Software.

  THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY, FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM, OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE SOFTWARE.
  ```

## 8. reanimate (easing fit idea)
- **Source**: https://github.com/reanimate/reanimate
- **License**: MIT License
- **Used in**: `scripts/curve_fit.py` takes the idea of matching a measured curve against named easings from reanimate's `easing.ts`; the code is written independently in Python against this skill's own `lib/motion/ez.js` eases. Ideas only; no source files are copied.

## 9. Poly Haven demo model (`assets/examples/gltf_demo/model/`)
- **Asset**: Korean Fire Extinguisher 01 (`korean_fire_extinguisher_01`, 1K glTF), by UM JOORIN
- **Source**: https://polyhaven.com/a/korean_fire_extinguisher_01
- **License**: CC0 1.0 Universal (public domain dedication); the notice is kept in `assets/examples/gltf_demo/model/LICENSE.txt`.
