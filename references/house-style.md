# House Style — 2D Video Creative Brief

This file sets the studio's creative standards. It overrides defaults in other reference files when they conflict.

## 0. Hierarchy of Decisions & Imagination First
1. **The client's explicit direction** wins over every house default.
2. **Imagination & visual concept**: every original film starts from one bold, memorable 2D visual form chosen in the pitch (`script-writing.md` §0) — a cohesive visual medium, typographic system, and transition language. Target quality is award-winning commercial motion design (Buck / ManvsMachine / top Bilibili/YouTube editorial & PV level).
3. **Fixed goals** (never break): deterministic frame accuracy, zero render/page errors, legible typography, beat-locked music/SFX sync, `-14 LUFS` clean audio master, local bundled fonts only (no remote web fonts), independent read-only review before delivery, and the **Host-Split Media Inspection Iron Rule** (**Gemini**: native multimodal `read_file` video/audio watching & listening; **Claude/Codex**: traditional spectrogram + contact sheets + SVG curves).
4. **Breakable defaults**: any house default below (shot lengths, palette counts, layer counts, transition cadence) may be broken **on purpose** when the chosen visual form calls for it — declare the departure and its reason in the storyboard / `REVIEW_BRIEF.md` so reviewers judge intent rather than flagging deliberate style choices as mistakes.

## 1. Format, Energy & Music
- **Resolution & FPS**: author on a `1920x1080` logical stage at native **24 fps** (cinematic / hype / editorial) or **30 fps** (lyric PV / UI / crisp web MG); review at 720p first when iterating fast, and deliver 1080p web MP4 plus optional **2K (`2560x1440`)** master with lossless 48 kHz FLAC audio (pass `--grain` to `render_fast.mjs` when tactile grain/paper overlays are prominent).
- **Music & vocal timing first (Host-Split Iron Rule)**: cut percussion hits to measured beat grids (`scripts/beats.py`) and broadband onsets (`scripts/onsets.py` — `floor(onset_frame)`). For **sung lyrics / vocal PVs**, NEVER rely on drum trackers alone:
  - **Gemini hosts**: slice micro-WAVs (`scripts/vocal_spec.py --wav-only`) and **listen directly via native multimodal `read_file` on `.wav`/`.mp3`** to lock sung syllables and emotional phrasing; use `beats.py`/`onsets.py` as frame-number cross-checks only.
  - **Claude / Codex hosts**: run `scripts/vocal_spec.py` (full mode) and inspect the frame-numbered 300 Hz–4 kHz vocal spectrograms (`spec_*.png`) + onset tables.
- **Sound strategy (`pure_song` vs `full_sfx` — declare explicitly in brief)**:
  - **Song PVs / Lyric MVs (default: `pure_song` clean master)**: preserve the finished vocal/musical recording cleanly mastered to **−14 LUFS integrated, true peak ≤ −1.1 dBTP, 48 kHz stereo** with **zero added whooshes/risers/glitches** unless the client explicitly asks for SFX accents — artificial swooshes fight vocal clarity and studio mastering.
  - **Promos / Openers / Trailers / Original Procedural Scores (default: `full_sfx` via `assets/mgaudio/` + optional `scripts/freesound.py`)**: real-world physical actions use recorded SFX where available; procedural `mgaudio.sfx` handles swooshes, risers, hits, UI clicks, glitches, paper, and tonal accents. Keep mixes uncrowded (≤ 3 concurrent SFX per frame), duck music ~3 dB on hero hits, keep stereo mono-compatible (`stereo_corr > 0.3`), and master to **−14 LUFS / ≤ −1.1 dBTP**.

## 2. Story, Clarity & Focal Hierarchy
- **One clear focal point per beat**: every shot has one primary read (hero title, lyric phrase, key illustration, or visual metaphor). Secondary typography, HUD accents, and graphic overlays support the hero rather than fighting it.
- **One hero title moment per act**: commit to a memorable, well-crafted typographic build (`graphic-design.md` §1–§2) rather than repeating five generic slide titles.
- **Safe margins & mobile readability**: verify hero text reads cleanly at phone size (720p contact sheet); keep critical copy inside a safe 5–8 % inner margin.
  - Floors at 1080p after camera scale: read text ≥ 6 % of frame height (≈ 65 px), labels ≥ 4 %. Type has two states: read (meets the floor, with contrast) or texture (visibly small, dimmed, blurred or cropped). Texture type carries nothing the viewer must read (micro labels, tape repeats, ghost words) and is exempt; half-legible fails.
- **Brand marks are the official files**, outline, proportions and colours unchanged; the idea lives in their material, construction and entrance (`graphic-design.md` §1–§2). The one change of colour: on a page of many brands (a leaderboard, a chart legend) every mark takes one shared tint, so that a dozen brand colours do not fight the palette (`graphic-design.md` §3). Use the maker's own one-colour version when it publishes one; otherwise fill the official file with the tint, outline untouched.

## 3. Typography & Bundled Local Fonts
- **Zero remote fonts**: never load Google Fonts `<link>` or remote URLs in `index.html`; offline headless rendering and portability break. Always pack local commercial-safe fonts (OFL-1.1 / Apache-2.0) from `assets/fonts/` via `scripts/fonts.py use`.
- **Match typeface to mood**: pair at most 2–3 disciplined families per film (1 expressive display/serif/calligraphy voice + 1 crisp sans/CJK body + 1 tabular monospace for technical details).
- **Per-glyph kinetic typography**: in fast-cut vocal/lyric PVs, avoid sliding whole multi-character sentences as rigid bricks; animate per-glyph staggered arrivals, baseline waves, optical blurs, or expressive size hierarchies (`graphic-design.md` §5).

## 4. 2D Motion Blur, Layering & Visual Depth
- **Motion blur belongs on fast motion only**: use `T3.blur.shutter` (180° 5-tap or 360° 10-tap opaque) on whip pans, fast camera slides, and rapid throws; keep held frames and landing subjects crisp.
- **Every shot moves; big motion reads through shutter and reference, never through added effects** (calibration: a measured ink-wash PV chorus study, `benchmark-quality.md` §9):
  - **The motion has a cause**: the shot's own camera gesture or the world acting in it (fog, ink, light, debris, cloth). A flash, shake or particle burst added to fill a still frame is not motion (§6).
  - **A fast move carries a shutter**: blur along the path in proportion to the per-frame travel. A fast passage whose picture stays crisp reads as a slideshow.
  - **Speed needs a reference at another depth**: something passing the camera at its own speed (a foreground occluder, debris, streaming ink or cloud, the ground's texture, a parallax layer). A sharp figure over a plain backdrop reads as still, however fast its move.
  - **A flash cut stays in motion to its cut**: a 7–10-f shot keeps the camera travelling with blur for its whole length; it never whips in and holds.
  - **Cuts are entered moving**: most cuts leave a frame still travelling; a shot brakes before its cut only when the stop is the beat. A fast run cut into a near-static shot is a declared accent (`style-grammar.md` §3d «Speed to stillness»).
  - **An impact cut lands as a camera gesture**: it arrives oversized or rolled, settles, rolls back, then drifts. Where such a gesture carries a shot, key it from the reference with `scripts/cam_track.py`, not a curve fitted by eye.
- **An object that turns, opens, comes apart or changes material is real 3D** (`3d.md` §2, rendered in the page: §5f); a relief can only push. In any 3D mode, a film has at least one shot whose 3D object is itself the idea (a GPU spreading into its layers), and its hero passage carries one camera move through a change of material (`3d.md` §5f). Painted characters stay painted: a card in a built set (`3d.md` §5c).
- **3D renders share the film's palette, dust and post chain**, or they read as CG. Their blacks follow `3d.md` §5f (about a third of the frame near black, dark corners); a lifted-black grade chosen for painted pictures does not carry over to 3D.
- **Five-layer 2D depth (`graphic-design.md` §5)**: build depth from (1) moving/parallax base, (2) translucent graphic/texture materials (`assets/textures/` grain, dust, paper, washi), (3) hero subject or kinetic typography, (4) sparse high-contrast accent marks (`lib/accents.js`), and (5) unified atmosphere/vignette/grade.
  - **Figures and world share one grade**: a figure plate painted on a flat ground is graded into its shot's chroma band (darkened, cooled, rim-lit) before compositing, never left in its own colour; bright figures in a grey world read as stickers. A high-contrast form keeps real highlights (light layers, white glazes, glints). Targets and measurement: `benchmark-quality.md` §9.
- **Dual-3D Flagship Standard (Client-Selectable in `docs/PROMPT_TEMPLATE.md`)**: **Three.js Stylized Graphic-3D** (`lib/three_kit.js` + `fonts.py glyph3d`: 3D extruded CJK/JP/Latin typography, character Z-sandwich lyric rings, 3D typography corridors, graphic-3D monolith/grid stages, real-time chromatic prism overlays, `z=60` 3D louver transitions) and **Blender Cinematic 3D** (`depth_relief.py`, `projection/`, built sets, `AL.anime_look`) are **both hard flagship-quality standards**, not fallbacks for each other. Honor the client's chosen engine mode (`全能双 3D 旗舰` / `Three.js 风格化 3D` / `Blender 电影级 3D` / `纯 2D`): in **`全能双 3D 旗舰`** (default when Blender is installed), purposefully deploy **both** — Three.js for 2D-native graphic/typographic/refractive 3D moments and Blender for cinematic spaces/DOF — rather than leaving Three.js unused.
- **2D character/illustration plates**: animate separated PNG layers gently with `T3.her.wave` + `T3.her.warp2` (`lib/meshwarp.js`), `T3.her.eyes`, `T3.multiplane`, or `T3.depth3d`; never inflate camera moves to disguise a dead static frame.

## 5. Curves & Determinism
- Every segment `render(t)` must be **100 % pure in `t`** (zero `Math.random()`, `Date.now()`, `performance.now()`, or accumulated frame-to-frame mutable state). Seeking backward or to any arbitrary frame must produce identical pixels.
- Use `lib/motion` (`T3.EZ`, `T3.mv`, `T3.blur`, `T3.twos`, `T3.her`) and register `T3.motionProbe` curves checked via `scripts/motion_lint.mjs --curves` (`motion-library.md`).

## 6. Restraint Budget (Avoid Visual Noise)
- **No dead freezes**: landed elements carry subtle `move.settle` (1–3 px/s drift or 0.5 % scale creep) or ambient air (`move.drift`), unless a deliberate `Posterize Time` stepped cadence is declared (`style-grammar.md` §6e).
- **Budget impacts and shakes**: reserve full-frame flashes, impact frames (`T3.impact`), and heavy shakes (`T3.shake`) for true musical accents (typically 1–3 hero hits per 15 s act), never every cut. When one lands, its shake, flash and sound start on the same frame; spread over two frames they read as three small events.
- **Things appear by being made**: an element enters by being drawn, printed, lit or built (`type.write`, a stamp, `fx.flick`, `fx.grow`), not by a plain opacity fade-in; a fade is kept for light and atmosphere.
- **Flash rate**: rapid full-frame flashing is harsh and a photosensitivity risk. By default, no more than 3 full-frame flashes or polarity flips happen in any second.
  - **The declared exception**: a polarity strobe that carries the film's theme (black ↔ white, negative ↔ positive), declared in its shot-table row.
    - Keep it short and moderate. A measured ink-wash PV alternates every frame for 11 f, with the mean luma swinging only about 50 ↔ 95 of 255, then holds 6 f.
    - The delivery note says the film contains flashing.
- **One sheen per shot**: avoid stacking competing lens flares, heavy glows, and neon strokes on top of each other.

## 7. Studio Division of Labor (Section 10 Mirror)
## 10. Studio Roles & Sign-off
- **总导演兼制片人 (Main Thread)**: owns creative direction, storyboard, schedule, integration (`index.html`), and final sign-off. Never acts as its own final reviewer or independent scorer.
- **提案会团队**: three competing creative treatments (`媒介设计师`, `演出策划`, `摄影指导`) → `创意总监` picks → `执行制片` checks act-to-act variety.
- **制作工种**: separate **剪辑合成师** (`segments/seg_*.js`, `*_handoff.js` at `z = 10 / 60`), **平面设计师** (`design/board.md`, fonts, `segments/*_design.js` at `z = 20`), and **声音设计师** (`work/make_audio.py`, `work/master.wav`).
- **独立审片与评分团 (read-only by prompt)**: `执行导演` (first-cut dailies), 3-lens final review (`规矩`, `技术`, `剪辑感`) + 3 independent verifiers, `质检` (recheck after fixes), and `独立成片评分员` (7-dimension scorecard).
