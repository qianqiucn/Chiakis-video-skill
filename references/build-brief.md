# Builder Brief Template (2D Studio Build)

Copy this template into `<project>/work/brief_<key>.md` and fill in the bracketed fields before launching an Edit or Design craft subagent.

```markdown
# Build Brief — <project> / <act or key>
- **Skill root (`<sk>`)**: <absolute path to Chiaki's-video-skill>
- **Project root (`<proj>`)**: <absolute path to project>
- **Craft**: <Edit / Motion | Graphic Design | Sound>
- **Time span**: <start_s>s – <end_s>s (frames <f0>–<f1> at <FPS> fps; write segment bounds as exact rationals `f0 / FPS`)
- **Visual concept & medium**: <chosen pitch summary, palette hex tokens, curve family from style-grammar.md §6b>
- **Bundled fonts already packed**: <list font families available via T3.fonts.use(...)>
- **Type sheet**: <every word that appears on screen, text on props and pages included, letter for letter; you add none (`production.md` §7)>
- **Per 3D world**: <its pass line, «0 clipping, 0 floating, 0 stuck to the camera, models at real-world size» (`3d.md` §5h), and a spec table with one column per texture layer: background, light, air, star-dust particles, finishing layer (`house-style.md` §4); a layer with no column gets left out>

## Files You Own (edit ONLY these)
- Motion sheet (write BEFORE code): `<proj>/work/motion_<key>.md` (or `motion_<key>_design.md`)
- Segment file(s): `<proj>/web/segments/<owned_file>.js`
- Do NOT edit `web/index.html`, `engine.js`, or another craft's segment files.

## Available Local Assets
- 2D textures: `<proj>/web/assets/tex/` (copied from `<sk>/assets/textures/`)
- Client plates / illustrations / audio: `<proj>/web/assets/`

## Ready-to-Run CLI Commands (run without asking)
- Static motion lint (fast, no browser):
  `node "<sk>/scripts/motion_lint.mjs" "<proj>/web/index.html" --segments <your_file.js>`
- Curve sheet + runtime lint (queued):
  `python -X utf8 "<sk>/scripts/run_queue.py" web --lane <key> -- node "<sk>/scripts/motion_lint.mjs" "<proj>/web/index.html" --segments <your_file.js> --curves --out "<proj>/work/motion_<key>"`
- Contact sheet screenshots (queued):
  `python -X utf8 "<sk>/scripts/run_queue.py" web --lane <key> -- node "<sk>/scripts/snap.mjs" "<proj>/web/index.html" "<proj>/work/snaps_<key>" "<f0>-<f1>:6" --sheet preview --fps <FPS>`

## Motion Animatic (your first pass, before any plate exists: `script-writing.md` §5b)
- **What you hand in first**:
  - code-only shapes, silhouettes and three.js primitives on the real track;
  - final timing, camera paths, transitions, type and lyric timing;
  - plates will replace your shapes later, and your timing and moves stay.
- **Not allowed**: image files, paid generation, 3D renders.
- **Render passes all on**: bloom, shadows, sub-frame motion blur and depth of field at their final settings, and each world's texture and finishing layers made in code over the shapes (`house-style.md` §4); lamps and the sun glow, metal catches light. The client decides mood and texture from this cut, and with the passes off it sees lamps that do not glow and a film with no surface.
- **Values**: a few greys, each matched to the brightness the shot will have at that place (the reference's, for a replica).
- **Figures**: flat silhouettes traced from the storyboard or character sheet, with a small id.
- **Shot number** in a corner of every shot.
- **Measure** against the frames you match (the reference's for a replica, the storyboard's for an original):
  - subjects' place and size within 3 % of frame width; horizons and grid lines within 2°;
  - when a number estimated from text in this brief disagrees with the frame, the measured one wins; method and motion ids stay the brief's; the measuring command and its parameters are the look spec's, never your own; a coordinate the film hangs on (an origin, a centre, a direction) that you measured goes to the director for a spot-check before you build on it;
  - ask the director when unsure, never guess.
- **Not judged now**: likeness, how well anything is drawn, how readable a silhouette is; the passes above must be on.
- **Report**: add a table per shot to your self-check: frame, reference box, ours, difference.

## Replica: the per-shot look spec (`benchmark-quality.md` §9)
- Before each shot, read its section of the look spec (filled in from `assets/workflows/look_spec.md`): reference frames, measured numbers, structure count, motion, pass line, the measuring command. Hand the shot in only once its pass line checks out.
- Never change the look to move a number: add nothing the source lacks; never turn off a shutter, depth of field or grain.
- A pass line still missed after 5 rounds: stop and report the gap and the cause you see.
- Removing or swapping out structure a model already has (a fine mesh, inset panels, parts) is a design decision: ask first.
- Every progress report and delivery carries three columns: questions asked; decisions made that the brief did not; numbers measured from the source.

## Hard Rules
1. `render(t)` MUST be 100 % pure in `t` (no `Math.random()`, `Date.now()`, `performance.now()`, or mutable frame state).
2. First 15 lines MUST contain `// motion-sheet: ...` and `// motion: ...` citing valid IDs from `references/motion-library.md`.
3. Never hand-roll easing math; use `T3.EZ.*`, `T3.mv.*`, `T3.blur.*`, `T3.twos`, `T3.her.*`, or `T3.EZ.get('M0,0 C...')`.
4. Register ≥ 3 `T3.motionProbe(...)` calls in `init()` sharing the exact pose functions used in `render(t)`.
5. Zero remote fonts (`https://`); use `T3.fonts.use('Family', 'sans-serif')` only.
6. Every landed element needs subtle `move.settle` or live ambient `move.drift` (no frozen frames unless deliberate `Posterize Time` stepping is declared in this brief).
7. Every headless Chrome command MUST go through `scripts/run_queue.py web`.
8. Music timing comes from the named cues in `T3_CONFIG.cues` plus beats or frames, never a film frame typed in: `T3.cue('<name>', <beats>)`, `T3.cueSpan('<from>', '<to>')`, `T3.beat(j)` (`time.cue`); ask the director for a missing cue (`style-grammar.md` §2 «Name the moments once»). The R4 calls come from their entries too: `T3.mv.track`, `T3.mv.sheen`, `T3.mv.field` + `T3.mv.reveal`, `T3.mv.ink`, `T3.mv.flap`, `T3.mv.write` / `tube` / `bulbs` (`motion-library.md`).
9. Every word on screen, props and pages included, is in the type sheet; you add none. A prop with no entry carries an unreadable texture, not invented text. Wording is no stronger than its source. Hand in a runtime capture of every string the page drew, read against the sheet (`production.md` §7).
10. Before a 3D world is handed in, it passes its own pass line (0 clipping, 0 floating, 0 stuck to the camera, real-world size: `3d.md` §5h), and every texture layer has something in it.

## Self-Check & Handoff Report
No clock: hand in when your pass line passes. The same pass line missed 5 rounds running stops you: report where it differs and what you think the cause is.
Before reporting done:
1. Run static `motion_lint.mjs` → **0 FAIL**.
2. Generate SVG curve sheet (`--curves`) and inspect `curves.svg` + `lint.txt`.
3. Capture contact sheet via `snap.mjs --sheet` covering **every transition frame pair (`cut-1, cut, cut+1`) AND every subtitle/caption hold midpoint** → **0 render errors, 0 page errors**, visually confirm no black wipe corners, no subtitle-over-foreground collisions, legible emblem contrast, and balanced peak brightness before handing in.
4. Report back with: files touched, motion sheet path, curve sheet path, contact sheet path, any declared departures, and any open issues.
```
