# Script Writing, Pitch & Storyboarding

## 0. Imagination First: The Pitch
Before writing a single line of animation code for any original PV, MV, or multi-act promo, run a structured pitch (`assets/workflows/pitch.js` or `assets/workflows_agy/pitch.py`) so the film does not collapse into generic slides or repetitive transitions:
- **Three distinct treatments** per film or major act:
  1. **媒介设计师 (`medium`)**: locks the whole piece inside one tactile visual medium (print editorial, film contact sheet, CRT/darkroom, kinetic poster, calligraphy scroll, oscilloscope, pixel console, risograph collage).
  2. **演出策划 (`stage`)**: frames the piece as a staged live event or dramatic crescendo (countdown, broadcast takeover, spotlight reveal, silent breath before the drop).
  3. **摄影指导 (`lens`)**: builds the piece around a bold 2D/2.5D camera premise (continuous lateral pan across linked posters, macro-to-wide scale jump, multi-plane tunnel, locked viewfinder frame with moving subject).
- **创意总监 (`choose`)** picks the boldest coherent form (or fuses at most one element from a runner-up) and states risks explicitly.
- **执行制片 (`slate`)** checks across all acts that visual mediums, colour arcs, hero typefaces, and hand-off transitions do not repeat back to back.

## 1. Matching Visual Genre to the Music
Choose one dominant motion grammar per act (`style-grammar.md` §6b) and keep an act ledger inside `<project>/work/STORYBOARD.md` so adjacent acts contrast in rhythm and palette:
- **Fast-Cut Hype / Promo**: front-loaded snaps (`T3.EZ.snap`, 10–16 f), punch-in cuts, bold display typography, polygon accents, crisp white flash / whip transitions.
- **Lyrical Fast-Cut PV / AE Bezier Collage**: cushioned overlapping Bezier glides (`Q1 ≈ 64–72 %`, 14–22 f), per-glyph kinetic lyric choreography, textured paper/grain/bokeh depth, intentional `Posterize Time` stepped cadence shifts where emotional pacing calls for them (`style-grammar.md` §6e).
- **Literary / Atmospheric MAD**: slow builds into cuts (`sine.inOut` / `power2.in`), 2D layered illustration staging (`T3.her.wave`, `T3.her.eyes`), light leaks, rack focus, restrained typography.
- **Graphic / Mechanical Chronicle**: grid-locked layouts, `steps(n)` / typewriter / scanline motion, crisp monospace labels, isometric or Bauhaus geometric morphs (`mg-styles.md`).
- **The anti-repeat check covers every earlier film**, not only the acts of this one: the act ledger above, plus `memory.py context --stage pitch` and any earlier film the client names, old versions and runs that were never recorded included. The check runs again each time a world or a texture technique is added, not once at the pitch, and a proposal's "avoid" is re-checked against every later spec, since it drifts (an original short's lamp line, spaced by the positions of a mathematical sequence, drifted out of its own avoid list).

## 2. What a Strong Act Is Made Of
- **Opening hook (0–2 s)**: instant medium & colour identity; already moving on frame 0.
- **Escalation & contrast**: alternate dense kinetic bursts (8–16 f cuts) with deliberate breathing holds (1.5–3 s with living micro-motion) so hits actually hit.
- **Hero typographic centerpiece**: one unforgettable title or chorus lyric climax designed specifically for this act (`graphic-design.md` §1–§2).
- **Motivated hand-off**: the closing 5–15 f of Act A physically launches Act B via shape-mask, match-cut, bloom, or velocity-matched exit (`style-grammar.md` §3c).
- **The plan climbs with the music's energy** (`style-grammar.md` §2): where the track's energy holds a plateau, the budget steps up inside it: shots from a bar to half a bar to a quarter, the camera from the middle speed class to the fast (`style-grammar.md` §6b), an event on every strong beat, colour released at the highest point. Released means a designed colour statement, planned in the shot table: a grade or a flood, a palette flip, silhouettes against it (`benchmark-quality.md`, the climax hue flip); naturalistic light alone is not one (one short's sunrise read as a skybox beside a reference's red flood over dish silhouettes). A chorus is never filled by revisiting worlds already shown (each world once there); a return goes at a section hand-off. Each world has a cap on its appearances, written into the budget. Calibration: an original short's first animatic returned to one world in 6 shots and to another in 4, and its chorus read as marking time; the rewritten chorus showed each world once.
- **3D share and shot length: a calibration, not a default** (an original short or a film that tells an event). Hero text and data pages stay 2D; a world that can be built as one place is built as 3D, since a place built as a flat page reads flat. Calibration: one short went from half 2D, which the client found too flat, to about 67 % of frames in 3D over 65 shots; the ranking-film opening is 42 % 3D at a mean shot of 1.17 s. Changing the medium still counts for more than adding 3D.

## 3. Logic Without a Plot
Not every 2D PV or MG edit needs a literal narrative plot, but every shot sequence needs **visual causality**:
- **Graphic rhyme**: a circle in shot 1 becomes the camera iris in shot 2; a horizontal lyric rule expands into the horizon line of shot 3.
- **Directional continuity**: if a swipe exits right at peak velocity, the next element enters from left or expands from the landing point.
- **Lyric anchoring (for MV / Lyric PV)**: every visual motif, colour shift, and typographic distortion ties directly to the exact sung word or metaphor at that timestamp.

## 4. Cuts That Connect
Write the **cut motivation** on every row of the shot table (`on beat / broadband onset`, `velocity hand-off`, `shape match-cut`, `lyric verb`, `breath release`). If a cut has no reason other than "time ran out", tighten or redesign the transition.

## 5. Storyboard Process (Step-by-Step)
1. **Measure audio first**: run `scripts/beats.py` + `scripts/onsets.py` to lock exact beat and drop frame numbers at target `FPS`, and name them in the film's cue table, `T3_CONFIG.cues` (`style-grammar.md` §2).
2. **Pitch**: run `pitch` workflow (or manual `chiaki-writer` roles with `references/personas.md`) and confirm the chosen concept, palette, and font pairing.
3. **Declare departures**: list any house defaults broken intentionally for this visual form (`house-style.md` §0).
4. **Build the Shot Table** (`work/STORYBOARD.md`):
   - Exact rational bounds (`f0 / FPS` – `f1 / FPS`), frame count, lyric/copy text
   - **Type sheet**: every word that will appear on screen, text on props and pages included, written letter for letter by the director, wording no stronger than its source; builders add none (`production.md` §7)
   - Visual layers & asset sources (code-native Canvas/SVG, bundled `assets/textures/`, supplied PNG plates)
   - Motion IDs from `references/motion-library.md` (plus any `shot-recipes.md` / `mg-styles.md` citations)
   - A 3D camera is written as camera sentences: one line across the neighbouring shots that share a move (direction, entry and exit speed, section class), not once per shot; each shot's own curve is then fast – slow – fast (`style-grammar.md` §6b)
   - Incoming & outgoing transitions (`style-grammar.md` §3–§3c)
   - Sound cue summary (exported to `work/cues.csv` for the sound designer)
   - **Targets from a reference film**: an original takes its numbers from one or two films the client rates, measured with `scripts/film_metrics.py`. These cover shot-length spread, per-shot motion and camera travel, the share of cuts entered moving, the chroma band, highlights and blacks. They calibrate the table and Gates A2/B1; nothing is copied (`benchmark-quality.md` §9).
   - **One motif that also carries the cuts**: what recurs in the world also makes the transitions. In the measured chorus study, ink is in every shot and makes most hand-offs (an ink band covering the frame, an ink wave); its 6–7 transition kinds include no dissolve.
   - **Which shots share a painting**, listed before any plate is drawn (`art-pipeline.md` §5).
5. **Pass Gate A** (`quality-bar.md`), then build the motion animatic (§5b) before any shot's plate is generated. What does not hang on a shot's framing (character sheets, textures, footage, fonts) can start at once.

## 5b. Motion Animatic (动态预演): motion locked before the shots' pictures
A code-only cut of the new shots, at full length, on the real track. Flat shapes, silhouettes and simple three.js geometry stand in for the plates; timing, camera paths, transitions, type and lyric timing are the final ones. The same segment files grow into the film: plates replace the shapes when they land, and the timing and moves stay.
- **Why**: timing, camera and layout faults cost least before anything is drawn or billed, and a plate drawn after the animatic already has its size, framing and motion settled. On a 26-s replica study (2026-11-28), the animatic and its builders' measured questions caught about fifteen wrong estimates in the briefs, plus six motion faults, before a single plate was paid for.
- **Where it applies**: every shot whose motion is designed for this film: openings, lyric and PV shots, new transitions, 3D camera moves, kinetic type. It does not apply to a template the film reuses unchanged, where only data or text changes, or to a one-shot fix on a delivered film.
- **How it is built** (builders: `build-brief.md` «Motion Animatic»):
  - Shapes only: no image files, no paid generation, no 3D renders (a 3D shot is three.js primitives with flat or toon fills).
  - **Every render pass is on.** Bloom, shadows, sub-frame motion blur and depth of field run at their final settings, and each world's texture and finishing layers (its spec columns: `house-style.md` §4) are present, made in code (grain, haze, light shafts, star and dust particles, vignette) over the stand-in shapes. Lamps and the sun glow, metal catches light. The client decides mood and texture from the animatic, and a cut with the passes off shows lamps that do not glow and a film with no surface (an original short's lamps and sun, dark in its animatic, read as no texture at all). Only the plates stay stand-ins: still no image files and no paid generation.
  - Values: a handful of greys, each picked to match the brightness the shot will have at that place (the reference's, for a replica), so the value structure already reads. Figures are flat silhouettes traced from the storyboard or the character sheet, with a small id; every shot carries its number in a corner.
  - Motion from the library at its final settings: curves, settles, transition frame counts, type moves, cues on the measured grid (`motion-library.md`).
  - Builders measure against the frames they match (the reference's for a replica, the storyboard's for an original), and ask the director when the brief and the picture disagree, never guessing. Numbers a brief estimated from text yield to measured ones; method and motion ids stay the brief's.
- **What is judged** (Gate A2, `quality-bar.md`): cuts on their frames, camera paths and curves, subjects' place and size, transitions, type and lyric timing, no dead frames, and that every pass above is switched on. Likeness, how well anything is drawn and how readable a silhouette is belong to the plates and are not judged. Do not polish an animatic.
- **What it delivers**: the 720p cut with the track, shown to the client; for a replica, a side-by-side with frame numbers burned into both halves. Then one fix round, and the art manifest is finalised from it.
- **Rounds**: the build pass, then one fix round. Timed once: a 26-s passage, five builders in parallel, about 40 min to build and 30 min to fix.
