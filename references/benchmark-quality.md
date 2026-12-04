# Flagship Quality Benchmark — Quantitative Telemetry Reference (`benchmark-quality.md`)

> **Content-free engineering baseline**: every number below was measured directly from a finished 71 s (`30 fps`, 5-act, 2K FLAC) flagship kinetic PV render, its runtime curve export (`curves.json`), its audio master, and its segment choreography — stripped of all subject matter, branding, and lyrics. Use these bands as an **objective quality yardstick** during Stage 6 Build, Gate B1 Self-Check, Stage 9 Review, and Stage 11 Independent 7-Dimension Scoring (`score_brief.md`).

---

## 1. How to Scale This Benchmark by Genre

The flagship reference below represents a **high-energy, fast-cut commercial kinetic PV** (`30 fps`, ~77 cuts/min). Adapt the **pacing & cut-rate** targets to your declared genre while keeping **curve cleanliness, living-frame continuity, contrast, detail density, and mastering precision** strictly at flagship level:

| Genre / Form | Cut Rate Target | Median Shot Length | Curve Cleanliness & Living Frames |
|---|---|---|---|
| **Fast-Cut Kinetic PV / Lyric MV / Hype Promo** (baseline) | `55–90 cuts/min` | `0.35–0.70 s` | **100% identical to baseline below** |
| **Editorial / Product / Brand Opener** | `25–50 cuts/min` | `0.90–2.00 s` | Same curve cleanliness (`0 FAIL / 0 NOTE`), `≥ 92%` living frames |
| **Literary / Atmospheric / Lyrical MAD** | `15–35 cuts/min` | `1.50–3.50 s` | Softer `Q1 ∈ [0.60, 0.78]`, smooth breathing settle, zero dead freezes |

---

## 2. Motion Curve Telemetry (`scripts/motion_lint.mjs --curves`)

An award-grade motion film looks effortless because **zero** curve defects leak into the timeline.

| Metric | Flagship Measured Value | Recommended Target Band | Red Flag (Fix Before Sign-Off) |
|---|---|---|---|
| **Static Lint (`motion_lint.mjs`)** | `0 FAIL / 0 NOTE` (5/5 strict segments) | `0 FAIL`, `0` hand-rolled eases / linear hacks | Any hand-rolled ease, frame table, or `FAIL` |
| **Runtime Curve Defects (`curves.json`)** | `0` dead stops · `0` velocity corners · `0` constant-velocity runs · `0` R3 NOTEs | **`0` dead stops, `0` corners, `0` plateaus** | Any dead stop or unmotivated velocity corner |
| **Probe Coverage Density** | `22–24` probes across 5 acts (`4–6 / act`, `~3.4 / 10 s`) | `≥ 3 / segment` (flagship: `4–6 / act`) | `< 3` probes or probes detached from real `render()` |
| **Arrival `Q1` (First-Quarter Travel Share)** | `min 0.602` · `p25 0.629` · **`p50 0.650`** · `p75 0.795` · `max 0.881` | **`[0.60, 0.88]`** (median `0.64–0.75`) | `< 0.60` (sluggish/symmetric) or `> 0.90` over `≥ 16 f` (cliff + dead tail) |
| **Arrival Duration** | `min 10.3 f` · `p25 12.5 f` · **`p50 18.8 f`** · `p75 23.5 f` (@ 30 fps) | `10–26 f` @ 30 fps (`8–20 f` @ 24 fps) | `< 8 f` teleport snaps (except declared 1–2 f impact hits) |
| **Arrival Peak Position (`peakPos`)** | `p25 = 0.00` · `p50 = 0.00` · `p75 = 0.00` | `≤ 0.15` (front-loaded energy) | `0.30–0.70` (mushy PowerPoint ease-in-out on entrances) |
| **Exit End Velocity (`endV`)** | `min 1.00` · `p50 = 1.00` · `max 1.00` | **`≥ 0.85`** (accelerates cleanly into cut) | `< 0.70` (slowing down awkwardly before leaving frame) |

---

## 3. Editing Rhythm & 5-Act Energy Arc (`scripts/framediff.py`)

Flagship films never run at flat uniform speed. They sculpt an unmistakable **macro bell curve of intensity** with high shot-length contrast:

### 3a. Shot-Length Contrast (Fast-Cut PV Baseline)
- **Measured cuts (`MAD > 24`, min 6 f spacing)**: `91` cuts in `71.0 s` (**`76.9 cuts/min`**).
- **Distribution**: `min 0.20 s` (6 f micro-accent) · `p25 0.32 s` · **`median 0.47 s`** · `mean 0.77 s` · `p90 1.33 s` · `max 7.73 s` (intentional opening/outro structural anchor).
- **Contrast Rule**: maintain **≥ 6× dynamic ratio** between fast micro-cuts (`0.20–0.35 s`) and breathing hero holds (`1.3–4.0+ s`). Uniform `1.5 s` cuts read like an automated slideshow.

### 3b. Five-Quintile Macro Pacing & Visual Arc (Measured Baseline)

| Timeline Quintile | Role in Film Structure | Cuts / 10 s | Mean Luma | Luma Contrast (`std`) | Mean Saturation | Frame Motion (`MAD p50`) | Static Frames (`%`) |
|---|---|---:|---:|---:|---:|---:|---:|
| **Q1 (`0–20%`)** | **Hook & World Anchor** — crisp bright establish + signature hero card | `8.5` | `177.0` | `52.8` | `71.4` | `3.81` | `1.2%` |
| **Q2 (`20–40%`)** | **Verse Acceleration** — `2.2×` cut density + darker contrast tension | `18.3` | `123.1` | `58.8` | `76.2` | `8.67` | `3.8%` |
| **Q3 (`40–60%`)** | **Pre-Drop Vacuum → Chorus Climax** — peak cuts (`2.8×`), peak chroma, **0% static** | **`23.9`** | `125.7` | `58.5` | **`86.9`** | **`10.92`** | **`0.0%`** |
| **Q4 (`60–80%`)** | **Chorus Exhale & Bridge** — rhythmic release + brightness lift | `9.2` | `165.5` | `49.6` | `70.6` | `2.77` | `2.6%` |
| **Q5 (`80–100%`)** | **Locked-Container Outro & End Slate** — symmetry, calm chroma, clean resolve | `4.2` | `178.5` | `45.9` | `51.6` | `1.75` | `17.2%` *(fade-out)* |

> **Key Structural Pattern — The Pre-Drop Vacuum**: right before the Q3 peak explosion, drop visual density by ~80% for `0.6–1.2 s` (clean dark grid + single floating focal specimen + minimal level meter), so the very next frame's full-colour chorus eruption feels twice as big without louder effects.

---

## 4. Living-Frame Continuity & Optical Flow (`scripts/motion.py`, `scripts/cadence.py`)

| Metric | Flagship Measured Value | Target Standard | Diagnostic Meaning |
|---|---|---|---|
| **Living-Motion Frame Ratio** (`MAD ≥ 0.35`) | **`95.07%`** (`100%` in climax Q3) | **`≥ 92%`** (excl. final fade & declared stepped beats) | Every landed shot breathes (`move.settle` / subtle parallax / meter / border drift) |
| **High-Energy Action Ratio** (`MAD ≥ 8.0`) | **`35.79%`** | `20%–45%` (fast-cut) / `10%–25%` (editorial) | Balances kinetic hits (~1/3) with legible breathing holds (~2/3) |
| **Optical Flow Stratification** (720p `px/f`) | `p25 0.63` · **`p50 1.42`** · `p75 7.0` · `p90 20.6` · `p95 peak 53–370` | Clear 3-tier velocity ladder: settle (`0.5–2 px/f`), active (`5–15 px/f`), whip (`25+ px/f` + `T3.blur.shutter`) | Flat `0 px/f` = dead slides; constant `> 15 px/f` = exhausting visual soup |
| **Extreme Flash / Pure Black Restraint** | `72 / 2130` frames (**`3.4%`**, incl. fade-out) | **`≤ 4–5%`** of total frames | Reserves full-white flashes & blackouts strictly for musical peaks |

---

## 5. Visual Richness, Contrast & Colour Discipline (`scripts/look.py`)

| Metric | Flagship Measured Value | Target Band | Why It Separates Pro From Amateur |
|---|---|---|---|
| **Luminance Contrast (`luma_std`)** | `p25 42.4` · **`p50 56.8`** · `p75 64.0` · `mean 53.1` | **`42–68`** (median `≥ 50`) | Crisp figure-ground separation; `< 30` reads washed-out/muddy |
| **Graphic / Edge Detail Density** (Canny `%`) | `p25 10.7%` · **`p50 13.3%`** · `p75 16.0%` · `mean 12.8%` | **`9%–17%`** (sweet spot `11%–15%`) | `< 5%` = bare slides lacking 5-layer depth; `> 22%` = unreadable clutter |
| **Palette Discipline & Chroma** (`HSV S`) | `p25 46.7` · **`p50 65.0`** · `p90 115.5` · `max 204.7` | **3-token base palette** (1 clean ground + 1 ink + 1 signature accent) + **1 deliberate climax hue flip** | Cohesive art direction across 85% of runtime, with one unforgettable complementary inversion at peak climax |
| **Readable Luminance Range** (`luma_mean`) | `p10 78.6` · `p50 161.3` · `p90 207.1` | Distinct act-level light/dark polarity (`≥ 45` luma swing between light anchor acts and dark tension acts) | Prevents monotone lighting across a multi-act film |

---

## 6. Layering, Typography & Choreography Engineering Ratios

Quantitative anatomy of what a flagship codebase actually contains (pure structural ratios, independent of content):

1. **Five-Layer Collage / Staging Depth (every hero shot)**:
   - **L1 Living Substrate**: engineered coordinate grid, halftone dots, diagonal tape, perspective floor, or slow ghost micro-type (never flat untextured solid fill).
   - **L2 Graphic Container Chrome**: film sprockets, cropped frame windows, stamp borders, ribbon marquees, live waveform/VU meters, circular seals, or split panels.
   - **L3 Alpha-Cutout Hero Subject**: flagship ratio measured **`71%` alpha-transparent cutouts (`15` RGBA cutouts vs `6` full-bleed plates)** — cutouts unlock true Z-layering, text-behind-subject occlusion, and dynamic collage silhouettes without rectangular sticker boxes.
   - **L4 Per-Glyph Kinetic Typography**: **`~1.5` per-glyph draw passes/sec** (`108` across 71 s) — mixed scale hierarchy (large primary glyphs vs compact secondary particles), hollow-stroke preview flashes, diagonal contrast bars, arc/stepped layouts, and climax 3D Z-scatter.
   - **L5 Tactile Coat & Corner Telemetry**: paper/35mm grain (`z = 45` unified coat), soft vignette, corner registration crosshairs, and subtle timecode/frame ticks.
2. **Modular Kit + Per-Beat Choreography Density**:
   - **Shared Visual-Kit Module** (`~1,000–1,400` lines of reusable primitives: borders, grids, meters, kinetic type helpers, transition wipes) keeps visual grammar 100% unified across acts while preventing copy-paste bloat.
   - **Per-Act Bespoke Choreography**: measured **`~196 lines/sec` total (`2,200–2,970` lines per ~14 s act)**, **`2.6` `ctx.save()` state scopes/sec**, **`0.62` `.clip()` geometric mask passes/sec**, **`249` `T3.EZ` + `153` `T3.mv` calls** — proving flagship motion graphics cannot be faked by a 150-line generic slideshow loop.
3. **Typography System**:
   - **3–4 disciplined functional voices** (heavy condensed display + editorial serif + clean CJK/body sans + tabular mono/pixel for edge telemetry), locally subsetted into offline WOFF2 (`~1.0–1.8 MB` total payload, `0` remote font URLs).

---

## 7. Audio Mastering & Delivery Spec Benchmarks

| Spec | Flagship Measured Value | Delivery Gate (`quality-bar.md` Gate B2) |
|---|---|---|
| **Integrated Loudness** | **`−14.0 LUFS`** | `−14.0 ± 1.0 LUFS` |
| **True Peak** | **`−1.8 dBTP`** | `≤ −1.1 dBTP` |
| **Stereo Phase Correlation** | **`+0.752`** | `> +0.30` (mono-safe) |
| **Crest Factor (Dynamic Punch)** | **`14.68 dB`** | `10–16 dB` (punchy, zero brickwall clipping) |
| **Archival Master (`--2k`)** | `2560×1440` `yuv420p` `bt709` `tv` progressive · `14.6 Mb/s` H.264 + `48 kHz / 24-bit FLAC` (`1.69 Mb/s`) | Native 2K BT.709 + lossless 48 kHz FLAC |
| **Review / Mobile Preview (720p)** | `1280×720` `bt709` `tv` · `~2–6 Mb/s` H.264 + `197 kb/s` 48 kHz AAC | Fast `< 25 MB` review clip (add `--grain` if heavy paper/35mm grain) |

---

## 8. Fast Diagnostic Mapping (Using This Benchmark in Review & Scoring)

When a reviewer or independent scorer (`score_brief.md`) evaluates a film, compare its measured telemetry against this baseline:

| Observed Telemetry Gap | Root Quality Deficit | Direct Craft Upgrade |
|---|---|---|
| `edge_density < 6%` or `luma_std < 35` | Flat single-layer slides; missing graphic chrome / contrast | Add L1 living substrate + L2 frame/grid chrome + L5 `z=45` tactile paper/grain (`prep_texture.py`) |
| `living_motion < 85%` or `flow_p50 < 0.3 px/f` | Dead static freezes between cuts | Add continuous `move.settle` / breathing scale / subtle L1 grid or meter motion on every held shot |
| Flat cut density across Q1–Q5 (no peak in Q3) | Monotone rhythm; no tension/release arc | Compress Q3 climax shot lengths (`0.25–0.50 s`), add a `0.8 s` pre-drop vacuum, and calm Q5 outro |
| `arrive Q1 < 0.60` or `> 0.90` (on `≥ 16 f`) | Sluggish symmetric ramps OR cliff-snap with dead tail | Re-curve with `T3.EZ.snap` / `T3.EZ.out3` / AE Soft Bezier (`style-grammar.md` §6b) so `Q1 ∈ [0.62, 0.85]` |
| `alpha cutouts < 30%` (all rectangular plates) | Boxy collage / no foreground-background depth | Cut out hero subjects & props (`scripts/vision/cutout.py --model toonout` for anime, `--model hr` for 2K props) for Z-sandwich typography and free silhouette staging |
| `exit endV < 0.75` or `deadStops > 0` | Elements brake awkwardly before cutting out | Drive exits with accelerating curves (`in3` / `inExpo`) peaking at the cut frame |

---

## 9. Measuring a Reference Film (Replica Targets, Original Calibration)

A replica matches its source; an original has none, so it borrows its targets from one or two films the client rates. In both cases the numbers come from measurement, and they become Gate A2 and B1 checks (`quality-bar.md`). A scorecard alone passed a study rebuild that the client then returned with eight faults, each of them visible in one of these measures.

- **Tools** (each runs `--self-test`):
  - `scripts/film_metrics.py`: a reference and a render side by side, overall, per shot (from a cut list) and per cut. It reports local motion and whole-frame camera travel (pan, roll, zoom) from optical flow, held frames, luma mean and spread, black and highlight shares, Lab chroma, and half-frame brightness. `--look` adds edge density, vignette (corners over centre), centre-to-edge focus, shadow and light tint (Lab a*, b*), flash and black frames; `--sections` and `--quintiles` summarise spans.
  - `scripts/cam_track.py`: a shot's whole-frame camera, cumulated and written as `T3.mv.track` keys about a pivot, for keying an impact or a measured move.
  - `scripts/mirror_axes.py`: mirror axes and rotational order per frame, for kaleidoscope and symmetry effects.
- **Decode sequentially.** A per-frame seek (`-ss` per frame) lands on duplicate frames and reports holds the source does not have; one study rebuilt a false 20-fps step from it.
- **Don't take an automatic cut list as the cuts.** On one 4.5-min PV, 51 of 153 scene-detect candidates were false (crash pulls, objects passing the lens) and 43 real cuts were missing (dark into dark, dissolves). Confirm each cut on the frame sheet around it.
- **Lock a side-by-side frame for frame**: `settb=1/30,setpts=N` on both inputs, then `hstack`, `-fps_mode passthrough`, and no `-r`. Retimed inputs drift by a frame and fake an early or late cut.
- **Read a tracked curve next to the frames.** Camera tracking loses a heavily blurred frame and can freeze on a dark one. A jump on the first frame of a crash pull, or one value repeated for many frames, is the tracker and not the camera.
- **Read the sequence before the shots.** Track features across each cut (`cam_track.py` over the frames on both sides). Where the tracks run on along the same path, the cut is one camera move with a change of material, and it is built as one camera (`3d.md` §5f, `style-grammar.md` §3e).
- **Measure camera motion as a similarity**: scale, rotation and translation together (`cam_track.py`, `film_metrics.py`), with static HUD masked (`--mask-box`, `--exclude-box`).
  - Phase correlation reads translation only: it read a push-in as a still camera.
  - On a render of our own, a static HUD can hold the tracker at zero, so check the frames.
  - `scripts/curve_fit.py` names the library ease closest to a tracked channel, and says whether it fits (matched, close, or none against the track's own noise). When none fits it gives a fitted cubic Bézier to build with `T3.EZ` and a constant-speed reference line, which flags a steady push (one replica's push: nearest library ease 0.147 off, fitted Bézier 0.011).
- **A look spec per shot before a replica's build** (`assets/workflows/look_spec.md`, filled in by the director):
  - the source frames, the measured numbers, the structure count (`3d.md` §5f), the motion and the pass line;
  - the measuring command, frozen with its parameters. Targets and results come from that one script on one side-by-side (`scripts/replica_audit.py score`), and the executor never chooses a measuring parameter.
  - A brief that named the tools and not the look once left a replica's 3D shots almost four hours without one locked. The executor's own detector and histogram settings voided every pass verdict.
- **No metric gaming.** Never add what the source lacks to move a number; never turn off a shutter, depth of field or grain to win one. A pass line still missed after 5 rounds stops the work: report the gap and its cause.
- **Audit every frame before each gate**: `replica_audit.py audit` plus its `sheets` every 3 f (`quality-bar.md` Gate A2, B1, B2).
- **Spot-check what an executor measured** before building on it. A coordinate (an origin, a centre, a direction) is checked on a luma and a chroma heat map and by eye on at least 3 frames: a misread origin once ran a colour bloom backwards.
- **Use the numbers as calibration, not as a template**: no shot, framing or design is copied from a reference film.

**Camera momentum** (the rules: `style-grammar.md` §6b). Speed in %W/s, picture travel as a share of frame width a second; measured at 24 fps on 2K output, the estimators' noise floor read first (re-compress a known smooth move at the film's bitrate and measure it). Calibration for original films and PV-like edits. The ranking-film opening is the calm scale, the ink-wash PV chorus and drop (measured at 30 fps) the emotional one:

| quantity | calm passages (ranking-film opening, 3D) | emotional passages (ink-wash chorus) |
|---|---|---|
| entry speed | 15–30 (shots at 30, 14, 6.5) | 40–100; first 2 frames may pass 47 (over 50 px a frame), 140 at most on an accent |
| fall | halves in 10–14 f (26 → 13 in 0.6 s, 13 → 6.8 in 0.5 s) | × 0.6–0.8 a frame, under 10 within about a beat (median 9–11 f at 30 fps) |
| slow part | 3–8; character shots and a coda 1.5–3; last 3 frames at 1 or more | 1–3, never 0 (1.4–1.9) |
| rush | last 6–8 f, × 1.2–1.6 a frame, to 15–30 (60 into an accent) | last 3–6 f, × 1.4–2.0 a frame, to 20 or more (40–120 on an accent) |
| peak ÷ mean, per shot | 2.5 or more (short shots of 20 f or less: 2.0) | chorus 4.6–9.9 |
| entry peak ÷ rest speed | n/a | 10 or more (median 39 on one estimator, 94 on the other) |
| cut speed ratio (after ÷ before) | 0.5–2 (3D cuts: 0.42–3.6, median 1.14) | 0.6–2.0 (fast-to-fast median 1.28) |
| cut direction | 15–30° apart | same-direction share 15 of 22 fast-to-fast cuts (translation within 45°, or push or roll of one sign) |
| cuts fast on both sides | n/a | at least a third at 20 or more (34–39 %); the faster side's median 72–121 in the drop, 15–89 in the choruses |
| still-to-rush starts | planned accents only | 12 of 64 cuts, nearly all on the drop, the chorus entry, a hit |
| braking cuts (over 20 to under 6) | 0 of 12 | 1–2 of 64 |
| jitter ÷ mean on continuous moves | 0.013–0.019 (at the noise floor) | not measured |
| adjacent-frame ratio | 1.25 steady, 1.6 rushing | up to 2.0 around a cut |

- An original short's first animatic ran at one speed of 6–15 and a peak ÷ mean of 1.6 (a conveyor); its entry peak ÷ rest speed was 3 against the chorus's 39–94. Its rewrite was planned to the table above.
- Near-object speed: a passing foreground at 5–10 times the subject's (30–60 in a calm shot whose subject moves at 3). Motion blur trail 0.2–0.5 of a frame's travel, a rough measure (±50 %).
- A held shot is not a still one: the moving hold is 1–2 %W/s, 1.5–3 for a character.
- The same shape in both films, so the section's energy sets only the depth of the U (`style-grammar.md` §6b).

**One measured example**: an ink-wash PV chorus, 26 s, 16 shots, 30 fps, 1080p active picture.

| Measure | Value |
|---|---|
| Shot lengths | 7–91 f, median 55; a four-shot flash run of 7–10 f between breathing shots of 60–90 f |
| Local motion (px/f) | mean 13.7; per shot 1.3 (a held inverted frame) to 41 (a fly-through) |
| Camera travel | mean 6.1 px/f, 0.15°/f roll, 1.0 %/f zoom |
| Flash run | 27–36 px/f local and 12–25 px/f camera travel per shot; still paintings carried by a travelling, blurred camera and streaming ink |
| Cuts entered moving | 9 of 15 cuts over 20 px/f in the 2 frames before the cut |
| Held frames | none |
| Grade | Lab chroma 4.6–6.9 in every shot (mean 6.0); highlights (luma > 235) 5.0 %; blacks (< 20) 12.7 %; luma std 64 |
| Structure | the kaleidoscope: two mirrors at right angles, unfolding about 2.5 %/f and pulling back into the cut; 9 figure paintings served 12 figure shots |

**Gaps a first rebuild showed, and their fixes:**

| Gap | Fix |
|---|---|
| Flash shots at a third of the reference's motion | Keep the camera travelling with `T3.blur.shutter` and a passing layer through each flash shot (`house-style.md` §4) |
| Cuts entered moving: 4 of 15 against 9 | Let the outgoing move run into the cut; brake only on a stop beat |
| Figures at chroma 6–10 in a world at 2–4 | Grade the plates into the shot's band before compositing (`house-style.md` §4) |
| Highlights 2 % against 5 % | Add light layers, white glazes and glints, not overall brightness |

**Replica similarity baselines** (`scripts/replica_audit.py score` on the side-by-side, source left, ours right). The recipe:
- SSIM on 192×108 grey;
- layout: 32×18 grey Pearson, watermark cells masked;
- colour: HS histogram, 18 × 8 bins, CORREL;
- mean luma error.

They are calibration: a new replica reports its numbers beside the latest row and names each shot below its look-spec line. The ranking-film opening row was measured with OpenCV 5.0.0; OpenCV 5.1.0 decodes the same side-by-side's colour differently (the ranking-film opening scores 0.613, not 0.645), so compare only numbers measured with the same OpenCV, and write its version beside them.

| replica | span | SSIM | layout | colour | luma error |
|---|---|---|---|---|---|
| an ink-wash PV chorus | 16 shots, 26 s, 30 fps | 0.276 | 0.45 | 0.50 | — |
| a ranking-film opening | 15 shots, 17 s, rebuilt at 24 fps | 0.309 | 0.633 | 0.645 | 6.2 |

The second replica's gains from its first cut to its last (layout 0.49 → 0.63, luma error 15.9 → 6.2) came from timing, luma jumps, texture layers and the camera, not from new pictures.
