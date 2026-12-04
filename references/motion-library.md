# Motion library: one id per move, its code and the home of its rule
Sections: Setup · How to use · Motion sheet · Curve sheet · Samples · Entries (curve · move · type · her · cam · trans · fx · time) · Pending · Retired.

Read before any motion is designed or coded: by every craft that moves anything, by the director at the shot table (`script-writing.md` §5), and when polishing a sample. The index gives each technique a stable id and points to the one file holding its rule and numbers; `assets/template/lib/motion/` module headers mirror these defaults.

**Entry format** (read by `scripts/motion_lint.mjs`): a bullet whose first line is: the id in bold backticks · name · grade · reuse · owner craft · code.
- **id**: `<group>.<slug>`, lower case.
- **grade**: `A` house-verified standard · `B` proven inside accepted 2D motion templates · `H` house rule · `R` reference idiom · `P` experimental / pending (under «Pending»).
- **reuse**: `craft` (free in any film) · `signature` (reusable helper only, never copy the visual look).
- **owner craft**: `edit` (editor/compositor), `design` (graphic designer), `3d` (3D / depth engineer: page 3D, models from Blender), `all`.
- **code**: `LIB <module> <call>` (`assets/template/lib/motion/`) · `EXISTING <lib file> <call>` (`assets/template/lib/`) · `PROSE` (rule in its reference home).

## Setup
- **Loaded by the template** (`assets/template/index.html`), after `engine.js` and before any segment:
  `lib/gsap/gsap.min.js`, `CustomEase.min.js`, `SplitText.min.js`, `lib/gsap-bridge.js`, `lib/motion/ez.js`, `probe.js`, `moves.js`, `blur.js`, `timing.js`, `her2d.js`, and the R3 house tooling `cues.js` (time.cue), `carry.js` (move.arc, move.spring), `glyphs.js` (type.glyphs), the R4 house tooling `reveal.js` (fx.sheen, fx.grow, trans.ink) and `strokes.js` (type.write, type.neon, drawn from the stroke data of `scripts/glyph_skeleton.py`), with move.track in `carry.js` and type.flap in `glyphs.js`, the R5 house tooling `warp.js` (fx.swirl, fx.lens-warp, trans.ripple), `brush.js` (trans.brush), `lids.js` (her.eye-open), `lyricbox.js` (type.lyric-box), and `kaleido.js` (fx.kaleido), and the R6 house tooling `cards.js` (type.flash-card, fx.mono-invert, type.scramble), `clocks.js` (time.freeze, move.ratchet), `rig.js` (her.ik), `thread.js` (fx.thread), `papercam.js` (cam.paper, cam.look-lag), `halftone.js` (trans.dot-zoom, trans.halftone-wipe), `plates.js` (fx.plates, trans.squeegee), `cuts.js` (trans.panels-merge, trans.pip-push, trans.bayer, trans.center-gate, fx.color-wave), `glow.js` (fx.glow, fx.impact-cel), `inklayers.js` (fx.ink-layers), `craft.js` (fx.papercut-edge, fx.riso, fx.crayon-resist, fx.foil), `boil.js` (fx.boil), `three_post.js` (fx.env-sweep, fx.dof3d, fx.ao3d, fx.color-wave3d, fx.lineart), `morph.js` (fx.particle-morph, fx.lock-on), `retime.js` (time.retime), and `crt.js` (fx.crt). `ez.js` throws a named `T3MotionError` if GSAP or `CustomEase` is missing and sets `window.__T3_MOTION`.
  - Optional libs stay optional: `T3.her.warp2` requires `lib/meshwarp.js`; `T3.tail` with `{ v0, h }` requires `lib/choreo.js`; `T3.fx.kaleido.create` and `three_post.js` factories require Three.js (`window.THREE` or `window.THREE3.THREE`).
- **Mechanisms, not curves:** `T3.ease`, `T3.tab`, `T3.ramp`, `T3.lerp`, and `T3.clamp` (`engine.js`) map progress; easing shapes come from `T3.EZ`, and full moves come from their library entry («How to use»).
- **Static & runtime lint:** `scripts/motion_lint.mjs` (Node, no browser for static scan; `--curves` opens headless Chrome through `run_queue.py`):
  ```bash
  # Fast static scan (no browser, ~10 ms)
  node <sk>/scripts/motion_lint.mjs web/index.html [--segments segments/a.js,segments/b.js]

  # Runtime check + SVG curve sheet
  python -X utf8 <sk>/scripts/run_queue.py web --lane lint -- node <sk>/scripts/motion_lint.mjs web/index.html --curves
  ```
- **Strict by default.** `segments/example.js` is the starter house sample and passes the lint cleanly. Projects may only opt into note mode via `scripts/motion_legacy.json` or `T3_CONFIG.motionLegacy = '<reason>'` (director only).
- **Demo and tests:** `assets/examples/motion/` plays every `LIB` entry visually (`index.html`) and runs the full Node test suite (`node assets/examples/motion/run_tests.mjs`).

## How to use
**Look the move up here by id before writing it.** Use the entry's call (`LIB` / `EXISTING`) or prose method (`PROSE`) and cite its id in the segment header; only a move no entry covers is constructed from `T3.EZ`, with its reason noted in the motion sheet. `T3.EZ` alone times one number; an entry carries the whole move (parts, settle, blur, shake).
- **By group:** `curve` named curves & probes · `move` arrivals, exits, settles, staggers · `type` kinetic letters, words, counters · `her` 2D layered character motion · `cam` 2D/2.5D camera moves · `trans` cuts and carry-over transitions · `fx` motion blur, shake, flicker, accents · `time` clocks and sequence remapping.
- **Every segment starts with two header lines** within its first 15 lines:
  ```js
  // motion-sheet: work/motion_<key>.md
  // motion: move.arrive, move.settle, move.stagger, «shot-recipes: crash-zoom-punch», «mg-styles: 8 Morph»
  ```
  Every id resolves against this file, `**name**` in `shot-recipes.md`, or `**N Name**` in `mg-styles.md`.
- **Curves:** call `T3.EZ.<name>(k)`, `T3.EZ.at(f, f0, dur, name)`, or a custom Bezier via `T3.EZ.get('M0,0 C...')`; GSAP timelines (`T3.gsapTimeline`) accept the same names. Never hand-roll ad-hoc ease math, constant-speed arrivals, or per-frame value tables (`style-grammar.md` §6b).
- **Cycles** (a sway, a spin, a looped plate, a strobe) run on a continuous phase, `Math.sin(2π·f / period + φ)` or a phase that wraps where the value matches; a value driven by `f % N` jumps at every wrap and reads as a stutter.
- **Planned exceptions** carry an inline pragma with reason:
  `// motion-ok: <kind> <reason>` where `<kind>` is one of `steps`, `scan`, `typewriter`, `blink`, `flick`, `stepped`, `measured`, `hold`.

## Motion sheet
One sheet per craft per act/sample, written before code (`work/motion_<key>.md` for Edit, `work/motion_<key>_design.md` for Design; `// motion-sheet: inline` only for very short standalone samples). Never share one sheet between parallel crafts.
```markdown
# Motion sheet <key> (<craft>) · curve family: <style-grammar §6b row> · beat: <frames per beat>
| moment | element | frames (start / length) | id | ease | stagger / settle | departure and reason |
|---|---|---|---|---|---|---|
| title in | lead word | 12 / 14 | move.arrive | T3.EZ.snap | 2 f stagger; settle 0.5 % | — |
Probes: <ids, at least 3>
```
- Every id in `// motion:` appears in the sheet; frames align to the beat grid (`beats.py` / `onsets.py`), written as a named cue plus beats or frames (style-grammar §2 «Name the moments once»).

## Curve sheet
- **Probes:** register at least three probes per segment in `init()` via `T3.motionProbe(id, f0, f1, f => ({ x, y, s, r, o }))` on the exact pure pose functions `render()` draws with (at least an arrival, an exit, and a camera or transition move).
- **Plot:** run `motion_lint.mjs --curves` to write `lint.txt`, `curves.svg`, and `curves.json` (in `--out <dir>`, never sharing one output folder across parallel lanes).
- **Read the curve sheet** against `style-grammar.md` §6b before sharing any preview: confirm front-loaded (or cushioned AE-Bezier) arrivals, accelerating exits into cuts, non-zero settle after landing, and zero unintended flat plateaus or velocity corners.

## Samples
Even a short preview sample follows the same workflow: template `lib/motion` loaded, library ids cited, motion sheet written, static `motion_lint` clean (0 FAIL), and curve sheet inspected before sending to the client.

## Entries

### curve
- **`curve.house`** · named house curves · H · craft · all · LIB ez.js T3.EZ
  Look: genre curve families (`snap`, `expoOut`, `p4out`, `quintOut`, `p3in`, `expoIn`, `back`, `elastic`, `sine`, `roll`, `fly`, `bump`), clamped, GSAP underneath · Timing: → `style-grammar.md` §6b; custom AE Bezier paths via `T3.EZ.get('M0,0 C...')`.
- **`curve.probe`** · curve probe and curve sheet · H · craft · edit · LIB probe.js T3.motionProbe
  Look: samples position, scale, rotation, and opacity every ¼ f and plots velocity/progress · Timing: → «Curve sheet».

### move
- **`move.rise`** · crisp editorial rise in, sink out · A · craft · edit, design · LIB moves.js T3.mv.rise
  Look: fade, short rise, and soft-to-sharp de-blur in; shorter lift and blur out; zero overshoot · When: clean titles, labels, and refined UI (not hype slams).
- **`move.arrive`** · snap arrival, fast head and long settle · H · craft · edit, design · LIB moves.js T3.mv.arrive
  Look: front-loaded travel into place with a smooth braking tail · Timing: → `style-grammar.md` §6b (swap `ease` to soft AE Bezier path for lyrical PVs).
- **`move.leave`** · accelerating exit into the cut · H · craft · edit, design · LIB moves.js T3.mv.leave
  Look: speed rises to peak on the cut frame · Timing: → `style-grammar.md` §6b, §3c.
- **`move.settle`** · after-landing drift and scale creep · H · craft · edit, design · LIB moves.js T3.mv.settle
  Look: landed elements retain subtle drift (1–3 px/s) or 0.5 % scale creep so frames never freeze dead · Timing: → `style-grammar.md` §6b.
- **`move.stagger`** · shrinking-interval stagger · H · craft · edit, design · LIB moves.js T3.mv.stagger
  Look: batch items dealt or revealed with geometrically tightening gaps (e.g. `8 -> 3 f`) · Timing: → `style-grammar.md` §6b.
- **`move.decay`** · landing without bounce · H · craft · edit, design · EXISTING choreo.js T3.decay
  Timing: → `graphic-design.md` §7.
- **`move.pop`** · back or elastic pop · R · craft · edit, design · LIB ez.js T3.EZ.back
  Timing: → `style-grammar.md` §6b (`T3.EZ.elastic` sparingly on heavy objects).
- **`move.drift`** · sine drift for backgrounds and calm shots · H · craft · edit, design · LIB ez.js T3.EZ.sine
  Timing: → `style-grammar.md` §6b (backgrounds & calm/atmospheric shots only; never for arrivals).
- **`move.arc`** · a long carry on a bent path · H · craft · edit, design · LIB carry.js T3.mv.arc
  Look: a thing thrown, swung or flung across the frame travels a curve that bends one way, its speed along the path on a house curve, turned along its path when it points where it goes · When: long carries (not for: type, labels, dealt cards and short entrances, which take `move.arrive`; mechanisms and interface) · Timing: → `style-grammar.md` §6b · Preview: `assets/examples/motion/` page 3 · Approved: house rule, 2026-11-28; no film has used it yet.
- **`move.spring`** · a recipe's spring played as an arrival · H · craft · edit, design · LIB carry.js T3.mv.spring, T3.mv.springFit
  Look: a shot-recipes `spring(d, k)` turned into an arrival on GSAP's `back.out` or `elastic.out`, matched to its overshoot and lasting its settle · Timing: → `style-grammar.md` §6b · Preview: `assets/examples/motion/` page 3 · Approved: house tooling, 2026-11-28.
- **`move.track`** · a smooth path through several keys · H · craft · edit, design · LIB carry.js T3.mv.track
  Look: one thing passes through three or more set poses without swinging past any of them, slowing and speeding smoothly through the inner ones and holding still where two keys match · When: a flight or fall through set points, a value curve through several levels (not for: an entrance or a landing, `move.arrive`; a throw, `move.arc`) · Timing: → `style-grammar.md` §6b · Preview: `assets/examples/motion/` page 5 · Approved: house tooling, 2026-11-28; no film has used it yet.
- **`move.ratchet`** · ratcheted axis and range rescaling · R · craft · edit, design · LIB clocks.js T3.mv.ratchet
  Look: when a plotted value bursts past the current ceiling at `at`, the range holds frozen for half a beat (`holdBeats = 0.5`) so the frame break reads clearly, then steps onto the new range `to` on `power3.out` (`stepBeats = 0.25`, 1 or N ratchet clicks) · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 7 · Approved: house tooling, 2026-11-29; no film has used it yet.

### type
- **`type.slam`** · title slam · R · craft · design · PROSE
  Timing: → `graphic-design.md` §1, `T3.EZ.snap` + `move.settle` (`style-grammar.md` §6b).
- **`type.reveal`** · word and line reveals · H · craft · design · PROSE
  Look: default `move.rise`; genre options include «shot-recipes: blur-slide», per-letter de-blur (`graphic-design.md` §6), and per-glyph kinetic typography (`graphic-design.md` §5).
- **`type.lyric-line`** · distinct choreography per sung lyric line, or one designed lyric box · A · craft · design · PROSE
  Timing: → `graphic-design.md` §2 «Lyrics» and §5 (per-glyph kinetic rules); its module: `type.lyric-box`.
- **`type.stencil`** · stencil plate and knock-out halo · R · craft · design · EXISTING choreo.js T3.stencil
  Timing: → `graphic-design.md` §7 (`T3.stencil`, `T3.knockHalo`).
- **`type.chars`** · per-character rise and prefix-preserving word swap · B · craft · design · LIB moves.js T3.mv.chars, T3.mv.swap
  Look: characters rise sequentially (1 f per char); on a word swap the shared prefix holds completely still while differing suffixes exit and enter cleanly · When (not for: glyphs shared beyond the prefix: `type.glyphs`).
- **`type.roll`** · instrument-like tabular value roll · B · craft · design · LIB moves.js T3.mv.roll
  Look: quadratic ease-out onto target value over 12–24 f with tabular digits (`font-variant-numeric: tabular-nums`) and preserved decimals.
- **`type.glyphs`** · a word change that keeps every shared glyph · H · craft · design · LIB glyphs.js T3.mv.glyphs
  Look: the glyphs two strings share slide to their new places, the rest fade out first and in last · When: a version number or a word changing in place (not for: a change that keeps only a shared prefix, the `type.chars` swap) · Timing: → `graphic-design.md` §2 · Preview: `assets/examples/motion/` page 3 · Approved: house rule, 2026-11-28; no film has used it yet.
- **`type.write`** · handwriting reveal along a font's skeleton · H · craft · design · LIB strokes.js T3.mv.write, T3.mv.layout, T3.mv.strokeLen
  Look: a word written stroke by stroke in writing order, the real letterforms uncovered behind a round nib, or the pen line alone (`mode: 'line'`) · When: a lyric or a note that reads as written by hand, a signature, a calligraphic title (not for: captions and labels that must read at once) · Timing: → `graphic-design.md` §2 · Preview: `assets/examples/motion/` page 5 · Approved: house tooling, 2026-11-28; no film has used it yet.
- **`type.neon`** · neon tube and marquee bulb lettering along a skeleton · H · craft · design · LIB strokes.js T3.mv.tube, T3.mv.bulbs
  Look: letters bent from glass tube (a hot core inside a coloured tube and its glow) igniting letter by letter in a stutter, or a row of bulbs chasing along each stroke · When: a sign in the scene, a night or arcade title, a countdown lit up (not for: every title; a glow is never the default, `graphic-design.md` §2) · Timing: → `graphic-design.md` §2 · Preview: `assets/examples/motion/` page 5 · Approved: house tooling, 2026-11-28; no film has used it yet.
- **`type.flap`** · split-flap change · H · craft · design · LIB glyphs.js T3.mv.flap, T3.mv.flapAt
  Look: a station board: each character's tile folds at the middle, the old top half dropping over the new and the new bottom half unfolding, tile after tile · When: a short count, code or score changing in place (not for: a value that rolls on a dial, `type.roll`) · Timing: → `graphic-design.md` §2 · Preview: `assets/examples/motion/` page 5 · Approved: house tooling, 2026-11-28; no film has used it yet.
- **`type.lyric-box`** · designed world-object lyric box · R · craft · design · LIB lyricbox.js T3.type.lyricBox
  Look: one world-anchored box (drawn by `drawBox`) holds every lyric line of an act in place, cutting cleanly in 1 f on each new `at` and flipping dark/light ink (`#f4f1ea` / `#121212`) in 1 f on `key` changes while hiding during `hide` spans. Each line reveals either by per-character Gaussian blur clearing left to right (`charDur = 10` f, `charStagger = 2` f, `blur0 = 8` px, `power2.out`) or by a centre-outward light bar (`barDur = 10` f + 6-f fade) · Timing: → `style-grammar.md` §3d, `graphic-design.md` §2 «Lyrics» · Preview: `assets/examples/motion/` page 6 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`type.flash-card`** · accelerating flash-cut title and art cards · R · craft · edit, design · LIB cards.js T3.type.flashCard, T3.type.flashCardAt
  Look: alternating typography and art insert cards along a tightening `9 → 6 → 4 → 3` f cut ladder; glyphs slam `1.08 → 1.02 → 1.0` over the first 3 frames with integer-pixel hash jitter (`10–14` px on frames 0–1, `1–3` px thereafter). Enforces `house-style.md` §6 (`<= 3` full-frame polarity flips/s) by default unless `allowStrobe: true` is declared · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 7 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`type.scramble`** · 16th-note digit scramble lock and stepped climb · R · craft · design · LIB cards.js T3.type.scramble, T3.type.scrambleAt, T3.type.steps
  Look: unlocked slots cycle deterministic glyphs every frame with 3 upward ghost trails (`alpha` `0.85 / 0.30 / 0.14`, `-9 %` size each), locking one digit per 16th note (`T3_CONFIG.bpm`) with damped bounce `dy = -0.12 * size * exp(-14 * d) * cos(40 * d)`; paired with `T3.type.steps(t, a, b, n)` stepped precision climbs · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 7 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`type.3d-extrude`** · true 3D extruded CJK/JP/Latin vector glyph geometry (`fonts.py glyph3d`) · H · craft · design, 3d · EXISTING three_kit.js T3.three.extrudeText
  Look: real beveled 3D vector typography with `flat` / `toon` (+ inverted-hull ink) / `glass` / `wire` shading and per-glyph camera-locked motion · Timing: → `3d.md` §5e, `graphic-design.md` §5 (e).
- **`type.3d-ring`** · 360° cylindrical 3D lyric ribbon with Z-sandwich back/front split · H · craft · design, edit · EXISTING three_kit.js T3.three.textRing
  Look: crisp `T3.fonts` typography wrapped around a 3D tilted cylinder; draw `drawBack` behind a character cutout and `drawFront` across their torso for real depth occlusion · Timing: → `3d.md` §5e.
- **`type.3d-corridor`** · 3D kinetic typography corridor / flying lyric poster slabs · H · craft · design, edit · EXISTING three_kit.js T3.three.textCorridor
  Look: camera flying past angled 3D poster typography slabs in perspective Z-space (ideal for lyric PV bridges & drops) · Timing: → `3d.md` §5e.

### her
- **`her.wave`** · rooted travelling wave for 2D hair, ribbons, and veils (two-pass alpha warp) · A · craft · edit · LIB her2d.js T3.her.wave, T3.her.warp2
  Look: hair and translucent veil layers bend root-to-tip in a travelling wave; warped as two opaque passes (`multiply` + `lighter`) via `lib/meshwarp.js` so soft alpha edges never seam · Timing: → `style-grammar.md` §6d.
- **`her.eyes`** · eased eye states: blink, gaze, glance · A · craft · edit · LIB her2d.js T3.her.eyes
  Look: 4-frame opacity-blended blink (`50 / 100 / 100 / 50 %`) and smooth direct gaze blends · Timing: → `style-grammar.md` §6d.
- **`her.camera`** · cosine 2D group camera still moving at the cut · A · craft · edit · LIB her2d.js T3.her.cam
  Timing: → `style-grammar.md` §6d.
- **`her.motes`** · drifting dust motes with 5-tap sub-frame shutter blur · A · craft · edit · LIB her2d.js T3.her.motes
  Timing: ~8 wind-driven motes (1–9 px/f, 4-f fades, 2.2 px wobble, 5 sub-frame samples over ±¼ f).
- **`her.eye-open`** · slow layered eye-opening from shut lid to catchlight · R · craft · edit · LIB lids.js T3.her.eyeOpen
  Look: opens from a closed-eye slit at `crease = 0.5` (halfway from eye midline `cy` to the bottom socket rim, `dur = 25` f, `power2.inOut`): the upper lid lifts all the way from `crease` to `-1` as the main motion while the lower lid settles gently to `+1` by `p = 0.4`, feathered by `feather = 3` px over `open`. A dark tapered `lash` band (`w = 5` px, `a = 0.85`) rides the rising upper lid and fades past `p > 0.9`, with optional pre-open `glint` (`lead = 28` f, `r = 6` px) and slit `leak` (`a = 0.5` over `p = 0.05..0.4`) · Timing: → `style-grammar.md` §3d · Preview: `assets/examples/motion/` page 6 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`her.ik`** · 2-bone analytic cutout IK and height-linked drop shadow · R · craft · edit · LIB rig.js T3.her.ik, T3.her.liftShadow, T3.her.withLiftShadow
  Look: solves shoulder-elbow-hand angles for layered 2D part rigs (`ik(shoulder, target, L1, L2, bend)`), stretching straight toward `target` when beyond `L1 + L2`, paired with height-linked paper drop shadows (`3–4` px landed → `33–45` px airborne) · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 7 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`her.hand`** · rigid layered hand/prop slide · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §6d.
- **`her.stepped-fall`** · figure floating along a smooth path through a stepped world · R · craft · edit · PROSE
  When: deliberate stepped / `Posterize Time` passages only · Timing: → `style-grammar.md` §6e.

### cam
- **`cam.her-hold`** · subject moves while 2D camera nearly holds · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §6c.
- **`cam.insert-push`** · gentle S-curve push or pull on an insert · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §6c.
- **`cam.orbit-crane`** · 2.5D depth-relief orbit or crane in the page · H · craft · 3d · PROSE
  Timing: → `3d.md` §3.2 (`scripts/relief_page.mjs` + `scripts/vision/depth.py --soften`).
- **`cam.projection`** · camera projection dolly into an intricate painted space · A · craft · 3d · PROSE
  Timing: → `3d.md` §3.6, §5c (design `scripts/blender/projection/`, dolly `scripts/projection_page/`, quartic ease-out; play frame-for-frame, no `T3.relX`).
- **`cam.punch`** · crash-zoom punch at the cut · R · craft · edit · PROSE
  Timing: → «shot-recipes: crash-zoom-punch».
- **`cam.multiplane`** · layered 2D planes at CSS-3D depths · H · craft · edit · EXISTING multiplane.js T3.multiplane
  Timing: → `style-grammar.md` §6d (`lib/multiplane.js` header).
- **`cam.depth3d`** · single illustration + depth map gentle WebGL2 parallax · H · craft · edit · EXISTING depth3d.js T3.depth3d
  Timing: → `lib/depth3d.js` header (keep camera angles gentle to avoid edge stretch).
- **`cam.emblem`** · layered CSS-3D emblem standing up on the beat · H · craft · design · EXISTING emblem3d.js T3.standUp
  Timing: → `graphic-design.md` §7 (`T3.emblem3d`, `T3.standUp`).
- **`cam.three-relief`** · real-time Three.js 2.5D depth-map displacement mesh orbit/crane · H · craft · 3d, edit · EXISTING three_kit.js T3.three.relief
  Look: zero-Blender WebGL 2.5D depth-map mesh displaced on GPU (`depth.py --soften`), unlit `SRGBColorSpace` illustration colours · Timing: → `3d.md` §5e.
- **`cam.three-field`** · stylized graphic-3D perspective grid, instanced monoliths & orbital halo · H · craft · 3d, edit · EXISTING three_kit.js T3.three.field
  Look: stylized 2D-native 3D geometric horizon / architectural pillar space matching flat/cel/editorial art without photoreal PBR clutter · Timing: → `3d.md` §5e.
- **`cam.paper`** · 2D paper camera with world/screen mapping and pinned annotations · R · craft · edit, design · LIB papercam.js T3.cam.paper
  Look: pans, log-zooms, and rolls over a 2D sheet (`{ x, y, zoom, roll, sx, sy }`) with exact `w2s` / `s2w` / `viewRect` transforms and data-pinned ring + curved leader + label annotations (`T3.cam.paper.annotate`) · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 7 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`cam.look-lag`** · pure frame-deterministic look-direction smoothing with lag · R · craft · edit, 3d · LIB papercam.js T3.cam.lookLag
  Look: smooths normalized 2D/3D gaze directions with closed-form critically-damped or exponential lag (`tau` in frames) over `keys` or pure `target(f)` callbacks — zero whip on near targets and zero mutable frame-to-frame state · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 7 · Approved: house tooling, 2026-11-29; no film has used it yet.

### trans
- **`trans.flash`** · white flash · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §3.
- **`trans.whip`** · whip push and whip pan · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §3, §3b.
- **`trans.ink`** · ink dissolve · R · craft · edit · LIB reveal.js T3.mv.ink
  Look: the next picture grows out of a few ink blots that spread with a wobbling front and a dark waterline riding it, until it fills the frame · Timing: → `style-grammar.md` §3 · Preview: `assets/examples/motion/` page 4 · Approved: the call is house tooling, 2026-11-28; no film has used it yet.
- **`trans.brush`** · diagonal dry-brush stroke wipe · R · craft · edit · LIB brush.js T3.mv.brush
  Look: 6 wide overlapping dry-brush strokes (`dur = 12` f, `angle = -35`°, `bristle = 0.35`, `power2.inOut`) sweep across `from` up to calibrated ink coverage `cover = 0.8` — each stroke opening with a full blunt-rounded start, solid mid-belly, frayed flanks, and a drying splayed tail, darkening where strokes overlap with ±6–10 % sumi wash and paper grain. At `cutAt = 0.5` the underlying shot cuts to `to` while the strokes recede tail-last toward the far corner · Timing: → `style-grammar.md` §3d · Preview: `assets/examples/motion/` page 6 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`trans.ripple`** · concentric water-ripple refraction transition · R · craft · edit · LIB warp.js T3.mv.ripple
  Look: concentric sine rings (`dur = 6` f, `wavelength = 48` px, `amp = 14` px, `speed = 2` turns) radiate from `(cx, cy)` with `exp(-0.002 * r)` radial decay, crest/trough slope shading (`shade = 0.25`), and `amp * sin(pi * k)` envelope. The source swaps from `from` to `to` at `at + dur / 2` while both endpoints match the unwarped plates · Timing: → `style-grammar.md` §3d · Preview: `assets/examples/motion/` page 6 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`trans.wipe-fg`** · foreground or object wipe · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §3, §3b.
- **`trans.shape-mask`** · shape-mask reveal · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §3, §3b, §3c.
- **`trans.bloom`** · overexposure bloom · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §3, §3c.
- **`trans.glitch`** · glitch montage and glitch slice · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §3, §3b.
- **`trans.letterbox`** · letterbox close · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §3.
- **`trans.light-leak`** · light leak over the cut · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §3b.
- **`trans.match-cut`** · match cut · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §3b, §3c.
- **`trans.page-curl`** · page curl along a moving fold · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §3b.
- **`trans.handoff`** · cross-act hand-off carried by one transforming element · R · craft · edit · PROSE
  Timing: → `style-grammar.md` §3c (5–15 f).
- **`trans.implode`** · implode to dot or mark · R · craft · design · EXISTING choreo.js T3.implode
  Timing: → `graphic-design.md` §7; `style-grammar.md` §3b.
- **`trans.tail`** · carry-over afterimage / afterglow across the cut · B · craft · edit · LIB timing.js T3.tail
  Look: outgoing frame or highlight lingers across frames 0–3 of the incoming shot (`afterimage`: 38 / 16 / 5 / 2 %, `afterglow`: 30 / 14 / 6 / 2 %) · Timing: → `style-grammar.md` §3c.
- **`trans.3d-louver`** · `z = 60` 3D flipping louver blinds transition · H · craft · edit · EXISTING three_kit.js T3.three.louverTransition
  Look: physical 3D vertical/horizontal slats flipping 180° in wave stagger across a cut, replacing flat 2D wipes · Timing: → `3d.md` §5e.
- **`trans.ground-walk`** · background colour walked smoothly in OKLCH across a cut · H · craft · edit · EXISTING look_fx.js T3.look.okMix
  Look: perceptual OKLCH colour interpolation with optional midpoint chroma lift starting 2–4 f ahead of a cut so palettes shift richly without muddy RGB grey · Timing: → `graphic-design.md` §8.
- **`trans.luma-matte`** · live-action footage luminance-matte transition · H · craft · edit · EXISTING look_fx.js T3.look.lumaMatte
  Look: converts real 4K ink bloom, smoke, or film-burn footage (`media_lib.py`) into a physical alpha matte revealing the incoming shot · Timing: → `art-pipeline.md` §4.
- **`trans.dot-zoom`** · page-anchored 45° Ben-Day dot-zoom transition · R · craft · edit, design · LIB halftone.js T3.trans.dotZoom, T3.trans.dotZoomAt, T3.fx.benDay
  Look: anchors a 45° Ben-Day halftone lattice in page space and interpolates camera zoom in logarithmic space (`zoomFrom = 90 → zoomTo = 1`) from one giant dot out to the full page (or in/out across two shots), fading dot coverage smoothly to flat plate tint below `2.2–4.5` screen px to prevent moiré · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 8 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`trans.halftone-wipe`** · diagonal staggered halftone-dot wipe · R · craft · edit, design · LIB halftone.js T3.trans.halftoneWipe, T3.trans.halftoneWipeAt
  Look: circular dots on an `80` px grid grow diagonally across the frame over `~0.44` s (`11` f @ 24 fps, `stagger = 0.35`), reach 100 % solid coverage at `u = 0.5` where `from` swaps invisibly to `to`, and shrink away along the same diagonal · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 8 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`trans.squeegee`** · ragged squeegee pull reveal and whole-sheet re-ink · R · craft · edit, design · LIB plates.js T3.trans.squeegee, T3.trans.squeegeeAt, T3.trans.reink, T3.trans.drawSqueegee
  Look: pulls main ink at constant velocity behind a `26`-unit ragged front topped by a rubber squeegee blade and rolling wet ink bead, with accent ink trailing half a beat (`accentLagBeats = 0.5`); `T3.trans.reink` sweeps a wide angled blade across the frame in `~0.35` s to swap ink colours while keeping geometry locked · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 8 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`trans.panels-merge`** · multi-cell grid merge with warm-white flash · R · craft · edit, design · LIB cuts.js T3.trans.panelsMerge, T3.trans.panelsMergeAt
  Look: `N` split-screen cells glide into their gapless full-screen partition over `0.42` s (`10` f @ 24 fps) while cross-fading into a unified full-screen picture; cell borders vanish in the first half (`u < 0.48`) and a warm-white flash (`#fff8ec`) decays with `tau = 0.11` s · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 8 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`trans.pip-push`** · picture-in-picture push-in, pull-out, and result stamp · R · craft · edit · LIB cuts.js T3.trans.pipPush, T3.trans.pipPushAt
  Look: pushes camera into an on-stage PIP monitor over `0.25` s (`6` f @ 24 fps) until the inset fills the frame, or pulls back over `0.33` s (`8` f @ 24 fps) and slams a result stamp (`2.2 → 0.95 → 1.0`) onto the monitor corner · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 8 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`trans.bayer`** · ordered Bayer threshold dissolve to white with optional swirl and mosaic · R · craft · edit · LIB cuts.js T3.trans.bayer, T3.trans.bayerAt
  Look: dissolves `from` to white (or cross-dithers directly to `to`) through an `8×8` / `4×4` Bayer threshold matrix (`pixelSize = 6` px), optionally stacked with polar twist (`swirl`) and centre-aligned block `mosaic` · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 8 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`trans.center-gate`** · symmetric Art-Deco centre-seam split gate · R · craft · edit, design · LIB cuts.js T3.trans.centerGate, T3.trans.centerGateAt
  Look: parts outgoing `from` down the vertical centre seam with a warm brass gleam (`#ffd8a0`), foreshortening both outer-hinged door leaves (`x = 0` / `x = W`) with depth shading and metallic edge trim to reveal `to` · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 8 · Approved: house tooling, 2026-11-29; no film has used it yet.

### fx
- **`fx.shutter`** · sub-frame 2D motion blur · A · craft · edit · LIB blur.js T3.blur.shutter
  Look: averages moving elements across sub-frame taps (180° shutter: 5 centred taps ±¼ f; 360° opaque shutter: 10 trailing taps ending on `f`, backed by `destination-over`) · Timing: → `house-style.md` §4.
- **`fx.radial`** · decaying radial push blur after a cut · A · craft · edit · LIB blur.js T3.blur.radial
  Look: 10 scaled copies (`1 .. 1 + spread`) at `1/(i + 1)` alpha, `spread = 0.22 * exp(-0.55 * k)` over 9 f; pairs with `T3.blur.push`.
- **`fx.shake`** · decaying hit shake · B · craft · edit · LIB timing.js T3.shake
  Look: `amp * (1 - k)^2` over 7 f alternating sides with deterministic per-frame hash jitter (`T3.rand`) · How many per act: → `house-style.md` §6.
- **`fx.flick`** · power-on flicker · H · craft · design · EXISTING choreo.js T3.flick
  Timing: → `graphic-design.md` §7.
- **`fx.preglow`** · light rising ahead of an arrival · H · craft · design · EXISTING choreo.js T3.preglow
  Timing: → `graphic-design.md` §7.
- **`fx.impact`** · impact frames · R · craft · design · EXISTING accents.js T3.impact
  Timing: → `graphic-design.md` §5; impact frame restraint budget in `house-style.md` §6.
- **`fx.sheen`** · a light band across the hero, clipped to it · H · craft · edit, design · LIB reveal.js T3.mv.sheen, T3.mv.sheenAt
  Look: one to three soft parallel bands of light travel across the hero and light only its own pixels · When: a character picture, an emblem or a title, once per shot · Timing: → `graphic-design.md` §2 · Preview: `assets/examples/motion/` page 4 · Approved: house tooling, 2026-11-28; no film has used it yet.
- **`fx.grow`** · line art drawing itself; colour soaking out from points · H · craft · edit, design · LIB reveal.js T3.mv.reveal, T3.mv.field
  Look: a whole line drawing grows stroke by stroke from one call (`T3.mv.field.strokes`), or a painted plate soaks out of one or more points with an irregular front and a damp dark edge (`T3.mv.field.bloom`) · When: a drawing or diagram building itself, a picture arriving where a fade would · Timing: → `mg-styles.md` 2 Line Art · Preview: `assets/examples/motion/` page 4 · Approved: house tooling, 2026-11-28; no film has used it yet.
- **`fx.polygons`** · fast-cut polygon accents · R · craft · design · EXISTING accents.js T3.accents
  Timing: → `graphic-design.md` §5; polygon strobe accent restraint in `house-style.md` §6.
- **`fx.3d-prism`** · real-time 3D chromatic glass prism bars refracting the live 2D scene · H · craft · edit, design · EXISTING three_kit.js T3.three.prismOverlay
  Look: bevelled WebGL glass prism rods with RGB chromatic dispersion, specular sheen, and fresnel rim sweeping across a live 2D canvas · Timing: → `3d.md` §5e.
- **`fx.print-plate`** · cached 2D print/halftone/negative/two-plate stylization engine · H · craft · edit, design · EXISTING look_fx.js T3.look.drawPrint
  Look: bakes any illustration or line-art plate once (`T3.look.bakePrint`) into 6 cohesive graphic treatments (`screen` 60° line screen, `dots` duotone halftone, `neg` negative on ink, `sil` two-plate silhouette, `two` misregistered multiply overprint, `key` ink line) · Timing: → `graphic-design.md` §8.
- **`fx.swirl`** · polar swirl warp and spin-in vortex · R · craft · edit · LIB warp.js T3.fx.swirl, T3.mv.vortex
  Look: twists pixels around `(cx, cy)` inside `radius` (`0.5 * hypot(w, h)`) with quadratic `angle * (1 - r / radius)^2` falloff so pixels at `r >= radius` stay fixed while the core winds up. `T3.mv.vortex` drives `360 * turns * p` twist and `1 - shrink * p` zoom over `dur = 24` f (`turns = 1.5`, `shrink = 0.35`, `power2.in`) · Timing: → `style-grammar.md` §3d · Preview: `assets/examples/motion/` page 6 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.lens-warp`** · barrel fisheye lens warp · R · craft · edit · LIB warp.js T3.fx.lensWarp
  Look: stretches the frame toward `(cx, cy)` under barrel distortion `rho_s = rho * (1 + k * rho^2) / norm` (`k = 0.35` default, `rho = r / halfDiag`). With `zoom = 'fit'` (`norm = 1 + k`) all four frame corners map to the source corners with zero edge bleed; numeric `zoom` sets `norm` directly · Timing: → `style-grammar.md` §3d · Preview: `assets/examples/motion/` page 6 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.kaleido`** · two-mirror wedge kaleidoscope over a polygonal tunnel · R · craft · edit · LIB kaleido.js T3.fx.kaleido
  Look: folds an unlit polygonal prism corridor (`walls = 8`, `depth = 1.3`, `panelsU = 2`, `fogAmt = 0.55`) across a `sector = 90`° two-mirror wedge on an offscreen WebGL canvas, adding depth fog, centre glow (`glow = 0.6`), and optional cross flare (`cross`) around `(cx, cy, axis)`. `T3.fx.kaleido.pose` maps `move.track`-style zoom keys into `{ rs, travel }` · Timing: → `style-grammar.md` §3d · Preview: `assets/examples/motion/` page 6 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.mono-invert`** · monochrome contrast-boosted accent inversion · R · craft · edit, design · LIB cards.js T3.fx.monoInvert, T3.fx.monoInvertAt, T3.mv.monoInvert
  Look: converts luminance through high contrast (`contrast = 5`), inverts (`1 - c`), and multiplies by a single accent colour (`#d4162b` default) over `1–6` f so whites become black and blacks become pure accent without RGB-invert cyan; enforces `<= 3` hits/s (`house-style.md` §6) unless `allowStrobe: true` · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 7 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.thread`** · continuous one-line thread with Hermite connectors and beat marks · R · craft · edit, design · LIB thread.js T3.fx.thread
  Look: samples SVG/polyline segments by arc length (`step = 0.6` px), joins segments with tangent-continuous cubic Hermite curves, weights time by `1 + K * turn` pinned to `marks: [{ f, t }]` via `move.track`, and scales `baseWidth` (`4` px default at 1080p, scaled proportionally by canvas height) by pressure multiplier `0.66 + 0.8 * exp(-v / 300)` (`~2.6–5.8` px at 1080p: fast straights pull thin, slow turns swell thick + ink pool) · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 7 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.plates`** · multi-plate colour registration reveal, stepped bands, and vermilion seal · R · craft · edit, design · LIB plates.js T3.fx.plates
  Look: assigns each plate a fixed `1.5–2.5` px misregistration vector in distinct directions, reveals plates over `~0.3` s with a noisy diagonal ink-take wipe while sliding from `[5, -4]` into register (`T3.fx.plates.stampLayer` / `run`, delegating halftone/two-plate stylization to `fx.print-plate` when `look_fx.js` is loaded), builds stepped screenprint gradients (`bandSteps`), and stamps a vermilion seal (`1.35 → 1.0` in `0.2` s) with same-frame shake and flash · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 8 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.color-wave`** · expanding 2D wavefront palette swap with bright leading rim · R · craft · edit, design · LIB cuts.js T3.fx.colorWave, T3.fx.colorWaveAt, T3.fx.colorWaveColor
  Look: sweeps an expanding circular wavefront from `origin` (`feather = 18` px, `rimWidth = 64` px), switching elements or full plates from old state `colA`/`from` to new state `colB`/`to` behind a luminous leading rim; shares identical parameters with the 3D colour-wave material pass · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 8 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.glow`** · 4-octave halation bloom with silhouette occlusion, ghost afterglow, and soft-shoulder tonemap · R · craft · edit, design · LIB glow.js T3.fx.glow, T3.fx.glowShoulder, T3.fx.celLightBands
  Look: isolates background light emitters onto a dedicated layer, stamps foreground silhouettes solid `#000` over emitters and suppresses interior bleed (`occludeBloom = 0.72`) so glow never washes over characters, blurs 4 downsample octaves (`1/2..1/16`) with red-orange film halation (`#ff5229`) on the widest level, accumulates pure-frame `ghosts` afterglow, applies soft-shoulder tonemapping (`knee = 0.78`), and dithers `±1.6/255` against 8-bit banding · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 9 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.impact-cel`** · 2-frame inverted cel silhouette + radial speed lines · R · craft · edit · LIB glow.js T3.fx.impactCel, T3.fx.impactCelAt
  Look: holds `dur = 2` frames of stark flat-ink silhouette (`source-in`) over dark or light ground with tapered radial speed lines (`r0 = 130` px clear core) before cutting to the result shot; delegates stage filter hits to `fx.impact` (`T3.impact`) when a DOM stage element is supplied and enforces `<= 3` hits/s (`house-style.md` §6) unless `allowStrobe: true` · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 9 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.ink-layers`** · Xuan-paper 3-layer ink-wash strokes (wet bleed + pooling, dry feibai, mineral colour) · R · craft · edit, design · LIB inklayers.js T3.fx.inkLayers
  Look: splits brushwork into `{ wet, dry, col }` canvases across 5 traditional ink tones (`0.96 / 0.82 / 0.60 / 0.34 / 0.16`); wet strokes soak outward via ~5 px noise-warped 12-tap Poisson blur with dark rim pooling (`max(0, smallBlur - largeBlur)`) and Xuan grain; dry feibai gaps are indexed by `u * gapLen` (fixed per stroke so breaks never crawl across frames); mineral/cinnabar colour soaks unevenly into paper fibres · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 9 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.papercut-edge`** · local-space cached scissor-rough contours and per-glyph cut paper · R · craft · design, edit · LIB craft.js T3.fx.papercut
  Look: cuts polygons and individual glyphs once in local coordinates (`T3.fx.papercut.roughCached`, `T3.fx.papercut.text`) with sharp corners (`w = 0.25`), low-frequency scissor wobble, occasional `1.6 * amp` blade nicks, cut-edge paper bevel, and drop shadow so moving or rotating shapes/letters carry rigid cut edges without boiling · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 9 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.riso`** · 3-drum Risograph spot-colour halftone print with beat misregistration snap · R · craft · edit, design · LIB craft.js T3.fx.riso, T3.fx.risoAt
  Look: multiplies spot-colour plates (`#0078bf` Blue, `#ffe800` Yellow, `#ff48b0` Fluorescent Pink at `15° / 0° / 75°`) over fibrous `#f6f1e6` paper with white pinholes, vertical paper-feed streaks, and left-to-right drum inking reveal; on heavy `beats`, plates jump out of register by `8–14` px and settle back over `~0.25` s (delegates single-image separation to `fx.print-plate` when `look_fx.js` is loaded) · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 9 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.crayon-resist`** · paper-tooth wax crayon and watercolour resist reveal · R · craft · edit, design · LIB craft.js T3.fx.crayonResist
  Look: adheres wax crayon strokes (`RGB` colour, `A` pressure) onto octave-crossfaded raised paper tooth (`thr = 1 - 1.22 * p`), then sweeps watercolour wash with tide-mark edges and pit granulation that is repelled by wax (`res = 1 - 0.93 * smoothstep(0.12, 0.55, wax)`), revealing pale or coloured crayon drawings underneath · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 9 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.foil`** · hue-preserving highlight tonemap and masked gold-leaf glint sweep · R · craft · design, edit · LIB craft.js T3.fx.foil, T3.fx.foilTonemap
  Look: combines hue-preserving tonemapping (`h * (1 - exp(-l)) / l` burning to white only above `0.55..1.6`) with row-shifted laid gold-leaf squares, bole corner chips, and a directional specular light sweep + 4-point star glints strictly restricted inside the gold `mask` · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 9 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.boil`** · 3-drawing 12 fps screen-space cartoon line boil · R · craft · edit, design · LIB boil.js T3.fx.boil, T3.fx.boilPoints, T3.fx.boilIndex
  Look: transforms contours to screen space first for zoom-invariant line weight, resamples every `~7` px, and displaces normals by `<= 1–2` px (`amp = 1.2`) cycling deterministically across `3` drawings at `12` fps via `time.twos` (`T3.twos`) · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 9 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.env-sweep`** · studio light-strip PMREM environment sweep · R · craft · 3d, edit · LIB three_post.js T3.fx.envSweep
  Look: builds an all-black studio box holding emissive strip planes, sweeps a specular light strip along an arc (lockable to `beats` or `at/dur`), rebakes `PMREMGenerator.fromScene` onto `scene.environment` each frame, and disposes the previous PMREM render target every frame · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 10 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.dof3d`** · Three.js physical and tilt-shift depth of field with foreground guard · R · craft · 3d, edit · LIB three_post.js T3.fx.dof3d
  Look: classic-script port on `window.THREE` packing signed circle-of-confusion into alpha (`focus`, `aperture`, `maxCoc`, optional tilt-shift `bandMix`), sampling a per-pixel randomly rotated Golden-angle spiral (`samples = 96`), clamping farther samples (`if (sc > c0) sa = min(sa, max(a0, 0))`) so background blur never bleeds over sharp foreground, and stamping foreground transparent-mesh depth via a colour-masked depth prepass (`transparentDepth = 'prepass'`) · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 10 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.ao3d`** · screen-space hemisphere contact ambient occlusion with bilateral blur · R · craft · 3d, edit · LIB three_post.js T3.fx.ao3d
  Look: self-contained classic-script contact AO (zero external `GTAOPass`) rendering view-space normal + linear depth, sampling a per-pixel rotated 3D hemisphere with depth-difference and thickness falloff, denoising with a two-pass separable depth+normal bilateral blur, and compositing or exposing `aoTexture` · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 10 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.color-wave3d`** · expanding 3D wavefront material swap with luminous rim · R · craft · 3d, edit · LIB three_post.js T3.fx.colorWave3d
  Look: patches `MeshStandardMaterial` (`onBeforeCompile`) to sweep a 3D spherical (`origin = [x, y, z]`) or ground-ring (`origin = [x, z]`) wavefront using the exact parameter schema of 2D `fx.color-wave` (`at, dur, origin, maxRadius, radius, feather, rimWidth, rimColor, rimMix, ease`) · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 10 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.lineart`** · live 3-weight normal-and-depth line-art pipeline · R · craft · 3d, edit, design · LIB three_post.js T3.fx.lineart
  Look: traces 3D geometry live over paper ground (`#f6f5f0`) in three distinct ink weights — exterior silhouette heaviest (`rSilhouette = 2.5`), inter-layer depth occlusion medium (`rOcclusion = 1.6`), and normal/depth creases finest (`rCrease = 1.05`) — accumulated across sub-pixel camera jitter passes (`jitterPasses = 4`) against line shimmer · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 10 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.stage-bloom`** · bloom computed at stage size: the same glow at any render scale · H · craft · 3d, edit · LIB three_post.js T3.fx.stageBloom
  Look: averages the frame down to 1920×1080 before `UnrealBloomPass`'s bright pass and keeps its mip chain there, so a page
  drawn at `T3.RS` above 1 keeps the glow's width (a star field at 4/3: worst 16 × 9 cell 1.6, flicker within 1 %).
  Origin: house tooling; `T3.film3d` uses it.
- **`fx.soft-knee`** · a soft knee for highlights ahead of the bloom threshold · H · craft · 3d, edit · LIB three_post.js T3.fx.softKnee
  Look: compresses the brights above a knee (start 0.88, ceiling 1.22, both adjustable) and keeps their hue, so a
  brightening sky does not pop through the threshold in blocks; as a scalar, an RGB function, a `ShaderPass` or GLSL.
  Off unless a shot asks for it; kept clear of the threshold itself.
  Origin: house tooling.
- **`fx.particle-morph`** · conserved-pool particle morphing with Morton Z-order pairing · R · craft · edit, design · LIB morph.js T3.fx.particleMorph
  Look: samples arbitrary canvases or geometric/typographic shapes into a strictly conserved `count`-particle pool sorted by 2D Morton Z-order keys for tangle-free spatial pairing, flying between states on staggered quintic curves with normal arcs, 180°-shutter velocity streaks, and settled breathing · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 10 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.lock-on`** · HUD target lock-on with synchronized snap, rotation, and flash · R · craft · design, edit · LIB morph.js T3.fx.lockOn, T3.fx.lockOnAt, T3.fx.lockOnPlate, T3.fx.lockOnLeader
  Look: converges corner reticle scale (`1.9 → 1.0`), rotation (`45° → 0°`), and a `3`-frame white lock flash onto the exact same landing frame (`dur ≈ 0.20` s cubic-out), paired with elbow leader lines and dark backing plates; enforces `<= 3` lock flashes/s (`house-style.md` §6) unless `allowStrobe: true` · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 10 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`fx.crt`** · CRT and VHS videotape post-process with lens-warp curvature · R · craft · edit, design · LIB crt.js T3.fx.crt, T3.fx.crtAt
  Look: combines NTSC/VHS horizontal YCbCr chroma smear (`chroma = 5` px) + red right-shift, phosphor bloom spill, 3-px CRT scanlines + RGB shadow-mask grille, VHS tracking line tearing + rolling static band + bottom head-switching jitter, power-on beam, and curved glass barrel distortion delegated to `fx.lens-warp` (`T3.fx.lensWarp`) · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 10 · Approved: house tooling, 2026-11-29; no film has used it yet.

### time
- **`time.twos`** · stepped clock (`Posterize Time`) with optional landing re-anchors · A · craft · edit · LIB timing.js T3.twos
  When: deliberate stepped / `Posterize Time` passages or PV remakes (`n = T3.FPS / targetFps`, e.g. `2.5` for 12 fps on 30 fps) · Timing: → `style-grammar.md` §6e.
- **`time.relief`** · relief sequence playback remapper undoing the relief's SINE ease · B · craft · edit · LIB timing.js T3.relX
  Look: maps progress `s` via `(n - 1) * acos(1 - 2s) / pi` so relief sequences (`relief_page.mjs`) play on any `T3.EZ` curve through `T3.sequence({ frac: true })` · Timing: → `3d.md` §6.
- **`time.cue`** · the film's named moments, and beats counted from them · H · craft · all · LIB cues.js T3.cue, T3.cueSpan, T3.beat
  Look: a frame asked for by name (`T3_CONFIG.cues`) plus beats or frames; an unknown name stops the page with its name · Timing: → `style-grammar.md` §2 «Name the moments once» · Approved: house tooling, 2026-11-28.
- **`time.freeze`** · dual-clock beat freeze and beat-synced prop breathing · R · craft · edit · LIB clocks.js T3.freeze, T3.breathe
  Look: freezes subject and noise clocks flat for `beats` while `worldFrame` (sky, sun, lighting) and `camFrame` continue advancing (`T3.freeze`), plus twos-sampled prop breathing `1 + A * cos(2 * pi * beats)` (`A = 0.05..0.07`, `T3.breathe`) that halts on stops · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 7 · Approved: house tooling, 2026-11-29; no film has used it yet.
- **`time.retime`** · footage speed-curve integration and 360°-shutter frame-blend retiming · R · craft · edit · LIB retime.js T3.retime
  Look: integrates constant, callback, or `[[tSec, speed], ...]` speed curves via trapezoidal rule (`T3.retime.curve`) and blends up to `blend = 24` source frames equally across each output frame window for speed-ups (360° shutter turning moving lights into continuous ribbons, distinct from procedural `fx.shutter`) while cross-fading adjacent frames on slow motion · Origin: adapted from Lemo-Opuscar (MIT) · Preview: `assets/examples/motion/` page 10 · Approved: house tooling, 2026-11-29; no film has used it yet.

## Pending
- **`trans.sheet`** · shared-plane rotation transition · P · signature · edit · PROSE
- **`fx.loupe`** · live scene-redrawing 2D magnifier lens · P · craft · edit · PROSE
- **`type.letter-land`** · letter landing with bump + ink splash · P · craft · design · PROSE

## Retired
- `T3.meshwarp.sway` for human hair or translucent veils: use `her.wave` (`T3.her.wave` + `T3.her.warp2`); reserve plain `meshwarp.sway` for tails, flags, and ribbons.
