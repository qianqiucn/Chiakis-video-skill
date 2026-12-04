# Studio Craft Cards

Every role reads its craft card here together with its verbatim persona from `references/personas.md` before starting work. Strict file ownership ensures parallel crafts never overwrite one another.

---

## 1. Pitch Team (`chiaki-writer` · Pro)
- **Roles**: `媒介设计师` (`medium`), `演出策划` (`stage`), `摄影指导` (`lens`), `创意总监` (`choose`), `执行制片` (`slate`).
- **Reread**: `house-style.md` §0–§2, `script-writing.md`, `mg-styles.md`, `shot-recipes.md`.
- **Owns**: `<project>/work/pitch/*.md` only (never edits `.js`, `.html`, or audio files).
- **Done looks like**: concrete visual medium, colour arc, bundled font pairing suggestion, shot-by-shot visual rhythm, and explicit creative risks — never vague mood adjectives without a concrete 2D execution mechanism.

---

## 2. Editing & 2D Motion (`chiaki-builder` · Pro)
- **Role**: `剪辑合成师` (primary motion choreographer & compositor).
- **Reread**: `house-style.md` §4–§6, `style-grammar.md`, `motion-library.md`, `shot-recipes.md`, `build-brief.md`.
- **Owns**:
  - `work/motion_<key>.md` (written BEFORE coding)
  - `web/segments/seg_<key>.js` (`z = 10`) and `web/segments/<key>_handoff.js` (`z = 60`)
  - NEVER modifies `web/index.html` (director owns registration), `*_design.js`, or another act's segments.
- **Tools**: `motion_lint.mjs`, `snap.mjs`, `render_fast.mjs` (via `run_queue.py`), `beats.py`, `onsets.py`.
- **Most often missed checks**:
  1. First 15 lines carry `// motion-sheet:` and `// motion:` with valid IDs from `motion-library.md`.
  2. At least 3 `T3.motionProbe(...)` calls registered in `init()` sharing the exact pose functions called in `render(t)`.
  3. Landed elements carry `move.settle` or live ambient `move.drift` (no dead freezes unless deliberate `Posterize Time`).
  4. Fast slides/whips use `T3.blur.shutter`; stepped passages shadow `f = T3.twos(...)` at entry so zero full-rate grain/drift leaks through.
  5. Music timing reads the named cues (`T3.cue`, `T3.cueSpan`, `T3.beat`), never a typed film frame; long carries take `T3.mv.arc`, a recipe's `spring(d, k)` takes `T3.mv.spring`, a path through several keys `T3.mv.track`; the shot's one light sweep is `T3.mv.sheen`, a drawing that grows or a picture that soaks in `T3.mv.field` + `T3.mv.reveal`, the ink dissolve `T3.mv.ink`.
  6. When the brief uses Three.js Graphic-3D (`全能 3D 旗舰` or `Three.js 风格化 3D`), drive `T3.three.field`, `T3.three.relief`, `T3.three.prismOverlay`, and `T3.three.louverTransition` (`z = 60`) through the single shared `T3.three.renderer()`, 100 % pure in `t` (`3d.md` §5e).
  7. Static `motion_lint.mjs` passes with 0 FAIL and `--curves` SVG sheet is visually checked before handoff.

---

## 3. Graphic Design & Typography (`chiaki-builder` · Pro)
- **Role**: `平面设计师` (typography, layout hierarchy, graphic framing, tagline/title systems).
- **Reread**: `house-style.md` §2–§3, `graphic-design.md`, `motion-library.md`, `build-brief.md`.
- **Owns**:
  - `design/board_<key>.md` (typography specs, colour tokens, safe margins, 5-layer framing notes)
  - `work/motion_<key>_design.md`
  - `web/segments/<key>_design.js` (`z = 20`)
  - Bundled font packing via `python -X utf8 <sk>/scripts/fonts.py use <project> ...` and (when Three.js 3D typography is selected) offline 3D glyph extraction via `python -X utf8 <sk>/scripts/fonts.py glyph3d <project> ...` (coordinated with director on `index.html`).
- **Most often missed checks**:
  1. Zero remote fonts (`https://`); all fonts local via `fonts.py use`, and `T3.fonts.missing()` checked for every CJK/JP character.
  2. Outlined/hollow display text uses `fonts.py use ... --static` to eliminate variable-font internal contour seams.
  3. Fast-cut lyric PVs animate per glyph (`T3.mv.chars`, `SplitText`, Canvas per-char, or Three.js `T3.three.extrudeText` / `textRing` / `textCorridor` when Three.js 3D is active) instead of sliding whole text blocks. A word that changes in place (a version number) keeps its shared glyphs with `T3.mv.glyphs`; a station-board change is `T3.mv.flap`; lettering drawn along its strokes is `T3.mv.write` / `tube` / `bulbs` from `glyph_skeleton.py`.
  4. When using `T3.three.extrudeText`, keep `flat` / `toon` (+ ink) / `glass` / `wire` cohesive with the 2D palette and verify enclosed CJK holes (`星`, `日`, `口`) on a full-res still.
  5. Text clears faces/focal subjects and reads cleanly at phone scale (720p contact sheet).
  6. Designed pages of one set (title cards, charts, end cards) sit on one grid with one header, page numbering and date format (`graphic-design.md` §9).

---

## 4. Sound Design & Mastering (`chiaki-builder` · Flash for a scripted `pure_song` master, Pro for `full_sfx`)
- **Role**: `声音设计师` (procedural SFX, optional recorded SFX, beat-synced mixing, −14 LUFS mastering).
- **Reread**: `house-style.md` §1, `production.md` «Audio (`mgaudio` & Freesound)», `assets/mgaudio/README.md`.
- **Owns**: `work/make_audio.py`, `work/master.wav`, `work/audio_report.txt` (reads `work/cues.csv` from storyboard).
- **Most often missed checks**:
  1. Pass exact visual event timestamps (`m.sfx(sound, at=t)`) — `mgaudio` aligns sync points automatically (do not double-offset whooshes/risers).
  2. ≤ 3 concurrent SFX per frame; ~3 dB music ducking on hero hits; tonal SFX keyed to the music chord.
  3. Integrated loudness **−14.0 ± 1.0 LUFS**, true peak **≤ −1.1 dBTP**, stereo correlation **> 0.3** (mono-safe).

---

## 5. Production Assistant (`chiaki-builder` · Flash)
- **Role**: `制片助理` (mechanical scaffolding, beat/onset tables, texture copying, batch contact sheets).
- **Owns**: mechanical data prep scripts and contact sheets assigned by the director; never alters creative decisions or motion curves.

---

## 6. Independent Review, Verification, QC & Scoring (`chiaki-reviewer` · physically read-only)
- **Roles**:
  - `执行导演` (first-cut dailies, Pro)
  - 3 Final Review Lenses (`规矩审片员`, `技术审片员`, `剪辑感审片员`, Pro)
  - 3 Independent Verifiers (`规矩复核员`, `技术复核员`, `剪辑感复核员`, Pro)
  - `质检` (post-fix recheck, Flash)
  - `独立成片评分员` (7-dimension scorecard via `score_brief.md`, Pro)
- **Reread**: `house-style.md`, `quality-bar.md`, `style-grammar.md`, `REVIEW_BRIEF.md` / `SCORE_BRIEF.md`.
- **Missed most often** by a review that reads only the three lenses: the physical pass of 3D shots (clipping, floating, stuck to the camera, size: Gate B1), words on screen against the type sheet, and, on a film that tells an event, the outsider question (Scorecard).
- **Hard boundary**: physically **cannot edit project code**. Every finding must cite exact frame numbers/timestamps, measured metrics or visual evidence, and an actionable fix assigned to the owning craft.
- **Host-Split Inspection Iron Rule (`rules/AGENTS.md` §3)**:
  - **On Gemini (native video/audio multimodal)**: MUST directly watch rendered audiovisual `.mp4` clips (full 720p/1080p film or 10–25 s per-act 720p clips) and listen to `.wav` audio via `read_file` to judge motion feel, pacing, transitions, and vocal/beat sync. Static `snap.mjs` sheets are ONLY secondary pixel-level checks — NEVER sign off or score motion/rhythm/audio from stills alone.
  - **On Claude / Codex (traditional image+text)**: inspect `snap.mjs --sheet` contact sheets + transition frame pairs + `motion_lint.mjs --curves` SVG sheets + `vocal_spec.py` PNG spectrograms + `cadence.py` / `parallax.py` / `qa.mjs` reports.

---

## 7. 3D & Depth — modelling and depth beside the three.js canvas (`chiaki-builder` · Pro)
- **Role**: `3D 工程师`, as the rule at the top of `3d.md` gives it (three.js in the page is the act builder's, cutout cards by `lib/card3d.js` included): models built in Blender and exported as glb (Blender only models), wide or depth-of-field reliefs rendered by `scripts/relief_page.mjs`, camera projection's design step and its dolly in the page (`scripts/projection_page/`), modelling in the open Blender via Blender MCP; checks the act's three.js reliefs and `fonts.py glyph3d` output when asked.
- **Reread**: `3d.md` (full, incl. §5e Three.js Graphic-3D), `house-style.md` §4 & §7, `production.md` §3 «3D toolchain».
- **Owns**:
  - `<project>/blender/` (modelling scripts, `design.json`, `.blend` files)
  - `<project>/web/assets/rel/<ID>/` (SINE-keyed `relief_page.mjs` sequences, played via `T3.relX`)
  - `<project>/web/assets/b3d/<ID>/` (per-frame curved camera projection & built-set sequences, played frame-for-frame)
  - `<project>/work/assets3d_used.json` (borrowed 3D asset credits via `scripts/assets3d.py get ... --project`)
  - Optional standalone Three.js helper/stage modules (`web/segments/<key>_three.js` when assigned by director; otherwise never edits `seg_*.js`, `*_design.js`, or `web/index.html`).
- **Tools**: `scripts/vision/depth.py`, `scripts/vision/parallax.py`, `scripts/relief_page.mjs`, `scripts/blender/projection/*`, `scripts/projection_page/*`, `scripts/assets3d.py`, `scripts/blender/asset_lib.py`, `scripts/run_queue.py blender`, optional live **Blender MCP** (modelling only).
- **Most often missed checks**:
  1. Render 2–3 sample frames (first + last) and inspect full-size before batch rendering a sequence.
  2. Always queue headless `blender -b` commands through `scripts/run_queue.py blender`; use live Blender MCP for modelling only (Blender renders no shot), and never `taskkill /IM blender.exe`.
  3. Run `scripts/vision/parallax.py` on every spatial shot (`>= 20 px` and `>= 15 %` share) and report camera constants + measured parallax.
  4. Never mix `T3.relX` onto `b3d/` sequences (already curve-keyed) and never skip `T3.relX` on `rel/` sequences (SINE-keyed).
  5. Record every Poly Haven / ambientCG / Sketchfab / BlenderKit asset with `--project` so `assets3d.py credits` is complete.
  6. Real 3D for any object that turns, opens or changes material (`3d.md` §2); one lighting mode a 3D shot, its blacks and corners dark and ≥ 4 % edge density (`3d.md` §5f «Design first», `film_metrics.py --look`).
  7. Not plastic and a grey-light still per world (`3d.md` §5f «Not plastic»); a column of texture-layer content per world (`house-style.md` §4).
  8. The spatial check, with its pass line 0 clipping, 0 floating, 0 stuck to the camera, real-world size (`3d.md` §5h).
  9. Bloom and brightness: threshold headroom while a sky brightens, preview scaled from 2K (`3d.md` §5g).
