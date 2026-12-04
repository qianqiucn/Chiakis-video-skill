# Style grammar — 2D editing, motion curves, transitions & cadence
Sections: §1 act structure · §2 rhythm · §3 cuts and transitions · §3a transitions by genre · §3b more families · §3c hand-offs · §6b motion curves · §6c where motion lives · §6d 2D staging · §6e stepped cadence (`Posterize Time`). (Titles, typography, colour, 5-layer framing, tagline cards, and helpers live in `graphic-design.md` §1–§7.)

Read before storyboarding the cut. `house-style.md` wins where they differ.

## 1. Act structure & pacing
A strong fast-cut 2D film balances tension and release across acts (typically 8–20 s per act or verse/chorus section):
- **Hook / Cold Open (1–3 s)**: establish visual medium, palette, and tempo immediately; open already moving.
- **Build / Development (4–12 s)**: escalate density through shorter cuts, layered graphic accents, or per-glyph lyric choreography toward the drop or chorus.
- **Drop / Climax**: mark the downbeat (`floor(onset_frame)` from `scripts/onsets.py`) with a deliberate carrier transition (§3c) or full-canvas visual shift.
- **Release / Button (1–3 s)**: let the final hero motif or end card settle gently (`move.settle`) without freezing dead.

## 2. Rhythm (24 fps)
| unit | frames | note |
|---|---|---|
| beat | 1440 / BPM (126 → 11.43); bar 46, 16-beat phrase 183 | tempo from `beats.py`, whose grid is only an estimate; phase and every drop frame from the measured downbeats (`onsets.py`; the fitted grid below; SKILL.md Pitfalls) |
| montage shot | 2 beats ≈ 23 | the backbone: fast-cut montages commonly anchor around 2-beat (~20–24 f) shots |
| burst cut | ½ / ¼ beat ≈ 6 / 3 | runs of 2–6-f cuts, e.g. accelerating into the drop; accelerate by halving the length (12 → 6 → 3) and stop at 3 f, because a shorter cut reads as a flash frame and is planned as one (§3b) |
| title shot (ours: the title moment) · logo card | ≈ 34 · ≈ 65 | the only long shots besides the breath |
| breath | ≈ 55 (2.3 s) | usually one passage (ink → dissolve → her reading) |
- **The backbone counts picture changes, not type changes.** A painting held for several beats while only its type
  animates reads as a slideshow, whatever the type does: the shot itself changes on the backbone (a new picture, a new
  framing of it, its action reaching a new phase), and the long holds are only the ones the table names. Holding a static picture for 1.5–2.5 s while only text moves reads sluggish; fast-cut hype sections typically refresh visual composition every ~0.5–1.0 s.
- **Neighbours differ**: two adjacent shots are opposed in at least one of screen direction, value (light ↔ dark) and
  geometry (scale, shape, axis). A match cut keeps one of them on purpose and changes another; two neighbours alike in
  all three read as one shot repeated. The camera's momentum is the exception: inside a camera sentence its speed and
  direction of travel carry across the cut (§6b).
- **Fit the grid to measured hits:** `onsets.py` downbeats at every drop plus 4–6 strong bars, then a least-squares
  t = t0 + n·T. Residuals ≤ ½ f: the grid holds; a trend: fix `bpm`; a step: a tempo change or a splice, fit per
  section. Half- or double-time is decided by data: the right grid puts the kicks on whole beats.
- **The picture's energy follows the music's, section by section.** Measure the track by the bar (loudness and onset
  density, `onsets.py`), then plan each plateau of energy so the picture keeps stepping up while the music holds: cuts
  every bar, then every half bar, then every quarter bar; the camera from the middle speed class to the fast one; an
  event on every strong beat; colour released at the highest point. A flat stretch of picture under a rising or
  held track reads as the film losing its nerve. A chorus is never filled by revisiting earlier worlds: returns go
  at section hand-offs only, and a world's appearances are capped (calibration: `script-writing.md` §2).
- **What drives what** (calibration): kick (< 150 Hz) → impacts, shakes; snare or clap (150–500 Hz + a 1–3 kHz crack)
  → swaps (cuts, card swaps); hats (6–14 kHz) → the density of micro-motion, dense where the hats run, sparse where
  they stop (never frozen: house-style §6). The hit list is a pool to choose from, never a trigger list.
- **Where each cut lands:** regular hard cuts on the fitted grid's beats, isolated accents (flashes, slams) on the
  measured transient, each on the frame that contains it (floor); start an arrival ~2 f early so the end of its fast
  head is the beat frame, its settle running on past the beat (§6b). On high-energy whip/zoom sequences, a hard cut
  itself may lead the beat by 2–4 f so the incoming motion blur or rack focus finishes sharp on the downbeat (fast-cut PV timing). The last hold lands on the last real transient where the RMS falls silent, not on a reverb tail.
  - **A beat is made by a local event** (a point of light, an object arriving, a push), not by a jump of the whole
    frame's brightness: a plan never asks for "the whole picture brighter by X in one frame". A whole-frame luma jump
    is the section's one big hit (§3e), kept for it. Why: a global jump on every beat strobes, and a local event reads
    as the music while the picture around it stays calm.
  Clips and samples align by their own peak: start = cut frame − the clip's peak frame (`measure.py` on the clip).
- **Name the moments once; the code reads the names** (Motion Canvas's time events work this way). The director
  writes the film's measured moments as named film frames in `T3_CONFIG.cues` (index.html), beside the fitted grid
  (`bpm`, `beatOffset`): each drop, section start, title hit and breath, and every sound a shot is built on, each on its
  frame by the rules above. Segments place everything as a cue plus a count of beats or frames, never as a film frame
  typed in, and a move that fills a passage takes its length from the gap between its two cues (a build from `rise1`
  to `drop1`), so it stretches with them. The calls are `time.cue`'s: `T3.cue(name, beats, frames)`, `T3.cueSpan(a,
  b)` (an `{ at, dur }` for any `T3.mv` move) and `T3.beat(j)` for a cut on the grid; a misspelt name stops the page
  with its name.
  - Why: a moved drop, a refitted grid or a new song in mid-build is then one edit of the table that every shot
    follows, instead of a hunt through the segments for numbers.
  - A builder who needs a moment asks the director for its cue. A passage with many generated times (word landings, a
    pulse list) keeps them in its own generated table file, read the same way.
  - A delivered film re-cut to a new song keeps the beat-remapped wrapper below, which leaves its approved code
    untouched.
- Music window: work back from the drop (= the drop slam). A 50 ms RMS scan (ffmpeg → s16le → Python) shows where the breaks are; the hit frames come from the downbeat (SKILL.md Pitfalls). 
- **Re-cutting to a new song** with every asset reused (beat-remapped wrapper pattern):
  - **Measure first.** Get the new song's tempo, its downbeats and the build-up → drop arcs, then tell the client how far the song is from the old one and which parts need care.
  - **Map beats, not seconds.** Each intro's old beat k goes to the new beat k. A wrapper around `T3.register` hands every intro layer its original time, so the approved segment code stays untouched; the drops simply take the new drop, switch and off frames.
  - **Place the extra frames with the picture in mind** when the song is slower:
    - put the repeats where the approved render moves least (rounding the map evenly put repeats into fast motion);
    - pin hard cuts, shot starts and drops to beats, and never repeat a shot's first or last two frames;
    - segments that can take a fractional frame (camera pushes, image-sequence crossfades, pose blends) draw real in-betweens; mechanical motion (ratchets, flash frames, card swaps) keeps whole frames;
    - a blink keeps the sample's four frames instead of stretching with the song;
    - a faster song is the same problem in reverse: drop frames where the picture is stillest.
  - **Fit the song to the film where it lacks arcs.** A song with fewer build-ups into a drop than the film needs (one per major act or drop) is rearranged by bars . Each splice sits at the same relative position inside identical stop bars, with a crossfade of a few milliseconds, and nobody can hear it; the spliced song stays float until the master (production.md «Splicing the soundtrack»).
    - A few-ms crossfade hides a splice only between matching bars. Where the energy or a tail differs (an 808 tail cut into a sparse opening), use an equal-power crossfade of about 0.5 s with a gradual low-pass on the outgoing side, keep the drop frames where they were, and re-check them with `onsets.py`.
  - **Shorten in whole shots, by beats, and check what a dropped shot carried** (a layer's only home: house-style §5).
  - **Line up the sound cues again.** Each intro had moments built on a specific sound, such as a stop, a whisper or a heavy hit. Find the nearest matching sound in the new song, or the nearest strong beat.

## 3. Cuts and transitions (measured)
| name | frames | how |
|---|---|---|
| hard cut | 0 | most cuts; the new shot often starts defocused and sharpens in 2 f |
| fade-up from black | 2 | intro start after a cut to black (15 % → 60 % → 100 %) |
| white flash | 6 + 2–3 | light blooms out of a bright area to flat #F2F4F4, hard cut, the next shot dark and defocused for 2–3 f |
| overexposure bloom | 8 + 9 | a leak burns one side of the frame to white, hard cut on the peak, the next shot clears from a light-grey fog (into the drop; measured: §3c) |
| whip push | 4 + 1 black | accelerating push with motion blur into an object (the inkwell), then one pure-black frame |
| ink dissolve | 12 | ink-in-water footage on black, crossfade; the ink lingers as a fading red tint on the next shot. Coded: `T3.mv.ink` grows the next shot out of ink blots with a dark waterline (`trans.ink`) |
| foreground wipe | 9 | a huge defocused, rim-lit object (a petal) sweeps across; the cut hides behind it |
| fade to black | 4 + 4 black + 2 up | before a section change |
| letterbox close | ~31 | 2.35:1 bars (132 px each) close into a glowing horizontal line; hard cut |
| glitch montage | 21 | 1-f cuts: white, side shot, magenta noise, 9 posterised frames with translucent bars jumping each frame (tint pink → icy white), 4 dark frames |
| shape-mask reveal | 3–5 | the logo shape opens as a hole in black onto the next shot (measured: §3c) |
| line → dot → shape | ~10 | the tagline collapses into a line, then a dot, then the logo shape (→ mask reveal; measured: §3c) |
| mosaic resolve | 3 | 30–40 px blocks → clear |
| ASCII swap | 1 + 1–3 | the new shape appears as random glyphs for 1–3 f, then resolves |

## 3a. Transitions belong to the genre
| genre | transitions (the three intros share almost none) | feel |
|---|---|---|
| idol PV / hype / fast-cut | spotlights switching on in pairs (one pair per frame, centre outward), overexposure flash cuts, letterbox close, glitch montage, ink-shadow sweep to black, line → dot → star, star-mask reveal into the drop | punchy, light- and glitch-driven |
| mechanical / graphic chronicle (ASCII, HUD, print) | every scene swapped within a frame through 1–3 f of glyph noise; the logo fades in inside a glyph ring; the ASCII layer fades out over the drop | never leaves the medium; no plain crossfades |
| literary MAD / atmospheric | 2-f fade-up, tumbling letters, white flash + defocus-in, whip push + 1 black, ink dissolve, petal wipe, fade 4 + 4, overexposure into the drop | soft, object-based (focus, ink, petals from her world); no glitch |
- **A big transition has something that crosses the cut.** One continuous thing runs through both sides: the same
  motion, the same line, an event already under way, so the cut changes the world and not the action. Do not let the
  energy fall away before the cut (a line of lights dimming to nothing before the hand-off reads as the film stopping).
  A climax is one unbroken movement plus a match cut, not a back-and-forth between two worlds. Watching the
  transition frame by frame is a review job (`quality-bar.md` Gate B1).
- **Every transition has a material**: light, footage, glyph noise, an object of her world, the medium itself. A flat
  colour pattern wiped across the frame (solid diamonds, plain bars) reads as a presentation template, not an edit
  (avoid slide-deck wipes).
- Take the set from the entry's genre and vary within it (a transition from another genre needs a story reason). Per intro: 3–4 families besides hard cuts, none more than ~3×; the motif about 3 times (plant, build, payoff); one signature transition, once, at the climax.
- Across major act/drop boundaries: pick one carrier transition (§3c) that matches the piece's visual medium.

## 3b. More families (for originals — keep to the genre)
| family | frames | how |
|---|---|---|
| match cut | 0 | B starts with A's last shape at the same place, size and colour (ideally the same motion) |
| zoom-through | 6–10 | push fast into a dark or bright area of A (multiplane z ↑, blur), emerge from B's centre |
| whip pan | 4–6 | both shots slide 1920 px with directional blur |
| light leak | 6–12 | light-leak overlay sequence (`lib/sequence.js`) or bundled textures (`assets/textures/`) screen-blended, its peak hiding the cut; at full speed it strobes — half speed, warm grade, opacity ≈ 0.4 → 0.12, one burst on the downbeat |
| luma wipe | 8–12 | B shows where a grey map (ink footage, clouds, scanlines) passes a rising threshold |
| shape mask | 4–8 | the logo/emblem shape grows as a hole — the signature one |
| object wipe | 6–10 | a foreground object (fish school, page, cable) crosses the lens; cut behind it |
| glitch slice | 3–8 | bands of A and B offset and swapped, RGB split, settle |
| flash frame | 1–2 | one white or colour frame on an accent |
| speed ramp | 6–12 | the camera accelerates (`expo.in`) into the cut, B decelerates out |
| page curl | 8–12 | A curls from a corner along a moving fold (paper back, curl highlight, shadow on B); a full-frame rotateY leaves the frame at 90° |
| particle dissolve | 10–16 | A breaks into particles (precomputed colour grid) that re-form as B |
| implode → dot → mark *ours* | ≈ 10–12 | graphic-design §7 |
| monotone bridge (red-sandwich) | 2–10 | last 1–2 f of A and first 1–2 f of B share one duotone grade (e.g. crimson/burgundy + LED dot mesh → directional smear → white/dark peak), stitching clashing palettes across a cut |
| center-circle anchor morph | 4–8 | a circular disc stays locked at frame centre across a rotational spin-flash cut, swapping only its interior art and surrounding layout so the eye never jumps |
| dark black-hole breather | 3 | three static matte charcoal frames with a central black void dropped mid-burst on a beat to reset visual density before the next slam |
| continuous 2.5D table pan | 4–6 | camera glides diagonally or vertically across one connected collage surface with linear directional shutter blur (`panBlurX/Y`) rather than spinning isolated title cards |
| pixel-locked object / anchor match cut | 0 | hero prop (flower, centre card of a 3-beat deck, or outro CRT) stays locked to identical `(x, y, scale, rot)` pixels across a hard cut while the surrounding world snaps on beat 1 (apply identical soft circular/edge clip on both sides of the cut so cropped sprite edges never peek; never spin a locked-anchor match cut) |
| foreground framing anchor | 0 + 4 out | foreground character/hands/viewfinder stay stably anchored in the outer frame while only an inner UI window rotates/stacks on beats, saving a tight 4-f whip-spin for the exit |
| vacuum contraction → blinding drop | 8–10 + 3 | drop all colour and noise to near-black (`#09080C`) with a single razor-thin white wave/whisper for 8–10 f, sweep a 3-f foreground wipe, then explode into a blinding high-key chorus — cutting loud pink into loud pink flattens the drop |

- **Transition discipline (Canvas 2D PV best practices):**
  - Never put the same full-frame whip-spin on every cut ("centrifuge fatigue"): vary across the families above, keep full-frame spins to 4–5 f on high-torque accents only, and never break locked-centre match cuts (card decks, outro TV sequences) by spinning the anchor.
  - Stage lyric/headline cards cumulatively every 4–6 f on vocal syllables instead of slamming a finished 4-word card that sits frozen for 20+ frames; evolve multi-beat stages (e.g. a timeline with 3 diamond frames) in place rather than smash-cutting mid-phrase.
  - Never leave a solid opaque white blank frame (`#FFFFFF`) on a soft release cut: cap translucent blush/white release veils at `alpha ≤ 0.50` decaying via `expoOut` so the incoming figure already breathes through frame 2.

## 3c. Why strong cross-act hand-offs read as one movement
A great hand-off into a chorus, drop, or new act is **one continuous motion carried by a single element** — never an arbitrary screen wipe pasted on top of a cut:
1. **Shape morph / mask reveal**: a hero emblem, aperture, or frame in shot A expands or rotates over 5–15 f so shot B opens *inside* that shape (`trans.shape-mask`).
2. **Pre-laid geometry**: the closing shot already aligns a grid, horizon, or typography baseline that shot B locks straight onto (`trans.match-cut`).
3. **Overexposure bloom / atmospheric veil**: highlights bloom across the downbeat and clear over 3–6 f of shot B via `T3.tail(f, fCut, 'afterimage' | 'afterglow')` (`trans.tail`, `trans.bloom`).
4. **Hard cut inside peak velocity**: the outgoing element accelerates (`T3.EZ.expoIn`) so the cut falls on its fastest frame, and the incoming element opens already in motion (`move.leave` → `move.arrive`).

Avoid covering wipes that merely sweep across and hide the cut without connecting the motifs of shot A and shot B. A wipe carries when its object belongs to the outgoing world and its shape or motion goes on in the next shot (§3d «Wipes that carry»).

## 3d. Devices from an ink-wash lyric PV (for PV remakes and original PVs)
Analysed shot by shot from a reference ink-wash Go PV (30 fps), whose first chorus was then rebuilt 1:1 as a study.
**Study, never copy**: rebuild a device in the film's own idea.
**Numbers:** a figure marked *measured* was checked on frames, decoded in sequence. The rest are estimates from the
analysis text, and about fifteen such estimates proved wrong in the rebuilt chorus, so measure the passage before
copying a number (`benchmark-quality.md` §9).

**Camera**
- **Crash pull-out entrance**, the film's signature on figure shots (about 10 of its last 52 shots).
  - The shot opens on a macro detail of its subject (hair, a hem, an eye, a gear's core). It pulls out fast under
    heavy zoom blur, then eases into a slow pull for the rest of the shot.
  - *Measured* on an eye close-up: scale 1 → 0.72 in the first 8 f and → 0.60 by the 33rd, then a slight drift back.
    On a second shot the next 13 f ease 0.55 → 0.43 after an untracked first frame.
  - The macro start needs its own high-resolution detail layer or a projection (`3d.md` §3.6). A pull that opens a
    space is real 3D (`3d.md` §1).
  - Build: the scale on `move.track` keys or a `T3.EZ` expo-out, with `fx.radial` blur scaled by each frame's change.
- **Roll carried across a cut**: the outgoing shot rolls (25° → 55°) while pulling back and dips to near black for
  1 f; the incoming shot opens on one smear frame at the same angle, then unrolls 45° → 0° over ~10 f while flying
  forward. The angle and its speed carry, so the cut reads as one motion. Long takes roll slowly inside a push too:
  a push spiralling into a 6-f collapse to the centre, or a corridor's wide left–right swings with creatures passing
  the lens on the drum hits.
- **One take chasing a guide**: the camera follows one element through several places (an ink ribbon from a board
  canyon to mountains, a gate, bamboo, rooftops; a stone riding an S-shaped ink stroke). Cuts hide behind a pillar or
  a beam while the guide stays locked on screen, and a place may come back as its colour-inverted twin. The guide is
  the speed reference (`house-style.md` §4). Real 3D (`3d.md` §5c).
- **A 180° pitch flip in one take**: a top-down dive pitches up until the city hangs overhead like a ceiling and a sea
  of stones rises below; it skims the stones and punches into white in 3 f. Real 3D only.
- **Speed to stillness**: a run of extreme motion (≈ 2 s of horizontal-blur data stream) hard-cuts into a near-static
  macro whose next move is cued to a sung line. The declared exception to carrying a fast move's momentum into the
  next shot (`house-style.md` §4): the stop is the accent.
- **A continuous pull across scales**: one 4-s pull with no pause, from an iris macro out to a giant eye in space;
  time it on a log scale so each doubling of the view takes the same time.

**Cuts and transitions** (families beyond §3b)
- **Negative-to-positive entry**: the new shot opens as its own negative, then settles. *Measured*: 2 f inverted
  (correlation with the settled frame −0.27, −0.13), blended into the positive over about 3 f. A transition of
  brightness alone, at home in ink and print worlds. Build: the `fx.print-plate` negative crossfaded out, or a white
  `difference` fill over the shot at alpha 1, 1, 0.66, 0.33, 0.
- **Mirrored pair joined by an inversion**: the last frame of A is shown fully inverted (subject, calligraphy, lyric
  box) for 1 f, then B is the mirrored composition in the opposite key, subject and text on the other side. A split
  screen can come from one render too: the top half the same render turned 180° and inverted, both halves drifting.
  Two shots and a hit from one picture idea (`art-pipeline.md` §5).
- **Match dissolve** (1–15 f): A and B overlap where their shapes coincide, such as a sphere cluster collapsing at
  frame centre as an iris fades in around it, ending inside the pupil. The film keeps dissolves for the passage where
  the music halves its time, after an interlude of hard cuts within ±1.5 f of the beat.
- **Zoom dissolve between two framings of one moment** (≈ 8 f): the close-up shrinks while the wider framing fades
  in at matching scale, two sizes of one hand overlapping briefly. A soft cut between two paintings, with no 3D move.
- **Wipes that carry**: the wiping object belongs to A's world, and its shape or motion goes on in B, with the mask
  riding its trailing edge.
  - A bamboo trunk sweeps across and becomes B's towers; black blocks rising keep rising as B's towers.
  - An ink band covers the frame for 3 f and tears open onto a close-up that arrives blurred.
  - A band's remains flip colour in B and break into blade lines that thin out over ≈ 12 f.
  - A wipe that only covers and moves away still doesn't carry (§3c).
- **Dry-brush stroke wipe**, the film's main transition family (five times in its middle two minutes): dry-brush
  strokes sweep diagonally, the cut sits under peak coverage (≈ 70–85 %), then the strokes pull off toward the far
  corner. Library move: `trans.brush` (its `cover` is the coverage at the cut).
- **Stutter into a build**: for ≈ 23 f the previous shot flashes back into the current one, 1 f at a time, with some
  50 % double exposures and two single black frames, and no glitch noise. Then black, a 50 % fade-in, a held frame,
  3 f where only the background turns into a high-contrast ink plate while the subject stays, a 1-f light pillar, the
  drop. Made entirely of shots already built.
- **Medium switch inside a held shot**: on a drum fill the shot turns from colour to ink monochrome in 1 f, its
  composition unchanged; ink then spreads from one edge while the push accelerates into the cut. Colour can come back
  on a character beat instead, on the frame the eyes open. An accent made of the medium, not a flash.
- **An impact that flips the light for good**: a warning frame (a black dot in the white stone), one pure-black frame,
  the burst; the sky flips from dark to paper white and stays, with no cut, on the loudest peak.
- **The drop for a chorus**: white, white, a black frame holding one cross-star glint, then a brush-textured
  shockwave ring that opens the next world in 2 f, starting 3–4 f before the downbeat. Before a slam, one clean frame
  of the empty scene.
- **Lights on in layers from black**: three black frames, then the statue, the eaves, and the board flaring on the
  sung entry, 17 f in all.
- **A touch sets off a wave**: a stone touches the board on the beat and a 5-f radial light wave runs out to
  overexposure, turning the board into a star map (`fx.grow` from the touch point, with a light edge for its ink one).
- **Ripple into the next geometry** (6 f): concentric water-ripple refraction covers a crash pull and crosses into a
  shot of concentric arches, so the effect rhymes with what comes next (`trans.ripple`).
- **Spin into a vortex**: the board spins and shrinks into an ink vortex; a brush stroke curls round it into an eye
  outline; the vortex slows and its strokes become lashes and brow; colour soaks in over 6 f (the spin: `T3.mv.vortex`
  of `fx.swirl`; the colour: `fx.grow`).
- **A 1-f lens-warp exit**: the last frame stretched like a fisheye toward the centre, then a hard cut on the music's
  breath (`fx.lens-warp`).

**Set and structure**
- **Locked frame, one bar per variation**: a set built once (a moon gate) whose swappable layers (far view, the
  opponent's silhouette, the floor's tint) change one group per bar, through a different seam each time (ink 7 f, leaf
  10 f, crossfade 19 f, brush 12 f). Plan the swappable layers with the pictures (`art-pipeline.md` §5).
- **Grid escalation**: one shot becomes 2×2, then 3×3 copies, cutting every two beats. One procedural module fills
  every panel with offset seeds and phases; the 3×3 is fully loaded on its first frame. At the end the panels contract
  to their cores and a hard cut lands on a concrete shot (a hand placing a stone). It reads as computing power scaling.
- **One object multiplying a generation per frame**: a stone flips and hovers ≈ 11 f, then splits 1 → 3 → 5 → 3×3 →
  … → 9×9 in 7 f, each generation smaller, grid lines appearing; it flickers ≈ 0.9 s and hard-cuts.
- **Inflate, hold, collapse on the drop**: a giant stone tumbles in and inflates over ≈ 10 f, holds with a small bob,
  then collapses in 2–3 f on the drop (an exponential decay, measured in the rebuilt chorus).
- **Ink double-exposure portrait**: a profile silhouette filled with drifting ink cloud and stones, in a white-ground
  and a black-ground version, defocused stones in front and a very slow push. One plate, footage and particles, and no
  face detail to redraw.
- **An object as the exit**: a disc floating among 3D spheres shows the scene behind it inverted; the camera pushes
  evenly toward it, then crashes into it in the last 4 f, cutting on white.
- **2D ink between 3D layers**: smoke and ink sit both in front of and behind a 3D swarm, rendered as front, middle
  and back passes (or with a depth pass) so the footage sits inside it rather than on top.
- **Towers on the cut's motion**: towers rise from the ground, continuing the last shot's upward motion, then charge
  up on the accent (a lit grid, beams shooting up).

**Figures and type**
- **Few faces**: the characters are carried mostly by hands (24 shots), silhouettes and far figures, backs and eye
  close-ups, with few frontal close-ups. Fewer redraws and less identity drift across 146 shots.
- **A tiny figure for scale**: a minimal silhouette small in a vast scene (a person under a giant AI); across a cut it
  holds the same screen spot while the world changes.
- **A slow eye-opening on a vocal phrase**: a glint shows inside the closed lid, the lid lifts over ≈ 25 f with the
  iris light leaking first, then a locked stare. A blend of two edits can't do this (§6d): `her.eye-open` lifts the
  lid between the closed edit and the open picture, with the glint and the leak.
- **The lyric box**: `graphic-design.md` §2 «Lyrics» (`type.lyric-box`).
- **A calligraphy title**: brush strokes write it over a spinning smoke vortex (≈ 21 f, `type.write`); at full size a
  1-f flip from black ink to glowing white; an ease-out shrink to its final size over ≈ 6 f; a board of lit stones
  appears behind; a slow push.
- **Opening credits inside the establishing shots**: vertical name columns in small badges, set in each shot's empty
  side, one group and then the other ≈ 2 s later, the last fading as the shot collapses. No title card stops the film.

**Ending and colour**
- **The ending**: lyrics clear 5 f before the title. The glyph that opened the film returns and slams 3 f after the
  last full-band hit, with a 12-f radial settle. About 2.5 s of slow drift and a 21-f fade follow, then black held
  until the audio is fully silent (4.3 s).
- **A colour plan for a monochrome film**: long ink and blue stretches broken by inversions, one full-colour passage
  (the locked-frame seasons above), and the only warm/cool pair saved for the finale's last long take.

**The chorus's kaleidoscope** (two mirrors at right angles over a polygonal tunnel): `fx.kaleido`. A device here
with a library id is built through it; the rest are built in their segment and listed in its motion sheet as built
by hand (`motion-library.md` «How to use»).

## 3e. Devices from a ranking-film opening (a 2026 opening, rebuilt 1:1 as a study)
Measured on the source at 30 fps, frames given at the replica's 24 fps. **Study, never copy**: an original rebuilds a device in its own idea, and never the opening's whole run.

**One world, three materials**
- **One take, one camera, the shader swapped** (S6 → S8, 3.4 s). The camera pushes, rolls and finally dives into a 90° top-down shot. Meanwhile the hall's material changes:
  - glowing copper wireframe, edge density 13.7 %;
  - a 3-f dissolve in dark cells about 12 px wide;
  - a sand-coloured sketch pass, 10–12 f;
  - a 4-f feathered swipe from the top right at about −40°;
  - a low-chroma lit set, chroma 9.
  - It reads as one world changing its skin, not three shots. It fits a «concept → thing» or evolution idea. The camera: `3d.md` §5f.
- **The sketch pass** is what keeps the middle stage from reading as an untextured model. It takes graphite outlines at about 50 % opacity, ambient occlusion, fine floor-tile lines and a warm haze that clears within a frame. Lines at 12 % under a thick haze read as a white model.
- **Two shaders in one frame through a dither window** (S5): the same model and camera render twice, a dark glowing hologram and a paper-white solid CAD look. A 16-px 4×4 Bayer mask pushes the second in from the right over 5–6 f, and the labels flip to the inverse colour with it. It fits a teardown, a before/after or a double persona.
- **Stacked glow lines turn white.** Copper lines drawn over each other tone-map to pink-white. Lower their opacity, raise their saturation and let the faces glow; never brighten the lines.

**Cuts carried by a prop**
- **A prop fills the frame and becomes the next shot's ground** (S14 → S15). A tilted paper strip in a dark formula page accelerates over its last 3 f to about ×3.4 with shutter drag, and its lines drift off to the lower left. The paper is the next shot's parchment. Luma 71 → 101 → 148 → 220. Start the move 3 f early so the full frame lands on the beat.
- **A white sheet as a matte** (S5): a sheet pushed in from the right reveals the X-ray version where it passes.
- **Short wipes for joins:** a 2-f horizontal scan wipe (y 38 % → 82 %), or two vertical light curtains opening in 2 f, in place of a fade.
- **A white-out hides a change of place** (S12 → S13). The last 4–5 f push the highlights to luma > 200, and the next shot's plate swaps on the brightest frame. A cold white haze then clears over 3 f (88 → 65 → 15 → 0 %), and a 3-f radial rush blur leaves.

**Colour, flash and grain**
- **Colour from the far side, the protagonist last** (S15 into the next panel). The line art colours in place. Colour spreads first from the upper left of the centre, through 16-px Bayer cells modulated by the 12-petal star, and takes a big step 3 f before the hand-off. The protagonist is coloured in the last frames, and the panel follows at once. Colouring the protagonist first spends the reveal early (the replica's first cut did, from a misread origin).
- **Impact is a luma jump, not a white frame** (the film's one big hit; smaller beats take a local event, §2).
  - The source's drop raised the mean luma from 53 to 83. Our first cut's 163 read as a white flash.
  - Its S12 ending is one hard flash, 64 → 137, into an overexposure.
  - Take a flash's strength from the source's jump: about +30 is a lift, about +80 a hard flash. Full white is a choice, not the default.
- **A one-frame negative on the first transient** (S1) shows the HUD, then 3 f of a geometric chart cut in.
- **A toner layer that boils** (S1): photocopy paper with steel-blue snow along about 10 % of each edge, toner holes in the type and the logo, and grain that changes every frame. It keeps a still title card breathing. A smoke plate that keeps turning does the same in a screen (S2: luma 44 → 65). Our first S2 without it moved at 14 % of the source.
- **Neutral grey has a temperature.** The source's screen greys are warm (R = G > B) and ours were cyan (G = B > R). The eye barely sees it, but colour correlation was 0.16 until a warm multiply raised it to 0.85.

**Scale and release**
- **Layered cards for a vast distance** (S10):
  - four 2K cards split by depth (sky, far dishes, mid tower, near dish) truck slowly sideways in three.js;
  - black steel trusses wipe across the lens with a 180° shutter for 4 f at each end;
  - on the half-beat mid-phrase a white-hot core ignites and an anamorphic flare 1734 px wide floods the cold sky red.
  - Frame the cards as far as the source does: ours came out nearer and larger, and the array lost its scale. Cards only for distant lateral moves (`3d.md` §5f).
- **A held dossier wall, then the letterbox drops** (S9 → S11).
  - A dense, nearly still poster wall holds for 1.5–2 s before the drop: +2.5 % push, 12 px drift. Its big type carries a shadow cast from the spotlight's direction, so it sits on the wall instead of floating like a sticker.
  - Then the 2.20:1 bars that framed the first 8 s vanish on the first frame of the protagonist's close-up, and the full 16:9 opens as the release.
- **Timing:** the accent lands on the frame after the cut; a moving transition starts 3–5 f early so its peak meets the beat; after the drop, two beats a shot within ±1 f. Our 15 cuts all landed within 1 f. Timing inside a shot is what read as rushed or late: colour 2 f early, an overexposure 1 f late, a reveal 6 f slow.

## 6b. Motion curves follow the genre (`scripts/motion.py`; eases are GSAP names; moves: motion-library.md «How to use»)
In-shot motion is the mean absolute frame-to-frame luma difference at 320 px wide (`motion.py`), 0–255 scale; the
numbers below are in that unit.

| genre | in-shot motion | shape | curves |
|---|---|---|---|
| idol PV / hype / fast-cut | ≈ 7.8, CV ≈ 0.9 | front/back ≈ 1.8: slams in, brakes, holds | arrivals `expo.out` / `power4.out` / `CustomEase "M0,0 C0.05,0.9 0.1,1 1,1"` over 10–16 f, 70–80 % of the travel in the first 2–3 f (the reference's visible 2–6-f snap is that head; the settle runs on under it); exits `power3.in` / `expo.in`, accelerating into the cut; pops `back.out(1.7)`, `elastic.out(1,0.45)` sparingly on heavy things; punch-in zoom at the cut; whip pans; motion blur on the fast part |
| lyrical fast-cut PV / AE Bezier collage | smooth, overlapping | Q1 ≈ 64–72 %: cushioned long glide | avoid harsh HUD `snap` cliffs (`Q1 ≈ 89–96 %`) and dead-start `expo.in`: arrivals `CustomEase "M0,0 C0.22,0.72 0.36,1 1,1"` (`Q1 ≈ 64 %`) / `"M0,0 C0.20,0.78 0.34,1 1,1"` (`Q1 ≈ 69 %`) over `14–22 f` with 2–3 f overlapping stagger; early-leaning exits `"M0,0 C0.42,0 0.78,0.30 1,1"` (`endV = 1.0`); gentle micro-overshoot pops `"M0,0 C0.22,1.22 0.38,1 1,1"`; camera glides `"M0,0 C0.62,0 0.38,1 1,1"` (keep any `settle` light enough that `Q1 ≥ 60 %` on probes) |
| literary MAD / atmospheric | ≈ 7.9, CV ≈ 0.8 | front/back ≈ 0.6: starts nearly still, builds into the cut | `sine.inOut` drifts, or accelerating `power2.in` / `sine.in` / `CustomEase "M0,0 C0.6,0 0.9,0.6 1,1"`; long dissolves, rack focus, blooming light; no overshoot, no in-shot shake (hit shakes: house-style §6) |
| mechanical / graphic chronicle | mechanical | discrete | `steps(n)`, per-frame glyph flips, linear scans, typewriter cadence |
| calm / cozy (only if the client asks) | ≥ 5 (3.0 read as frozen) | slow, never stopped | long `sine.inOut` drifts overlapping the cut, ±1–2 % breathing, dust and light, her hair and veil wave (§6d); ≤ 1 sharp accent |
- Total in-shot motion ≈ 8 (10–14 reads busy, nothing hits); contrast still and fast. Never a symmetric in-out ease on an arrival, nor one ease for every shot (zero velocity at every cut = slideshow). Hype: shot B starts already moving; MAD: the slow build carries into the cut. Landing without bounce: `T3.decay` (graphic-design §7).
- Nothing travels at constant speed but a mechanism or a medium's cadence (steps, scans, typewriter). A batch (cards,
  letters, glyph rows) staggers on a shrinking interval (e.g. 8 → 3 f) with a physical cause (dealt, poured, stamped),
  then settles in ≈ 12 f while the other layers keep moving; an even stagger reads as a slide deck.
- Taking a thing apart is slow and putting it together is fast: layers separate one after another, 0.15–0.2 s apart,
  and close in one quick move, with a small mechanical reaction on the last layer (a click back, a 1–2 px recoil).
  The slow half shows how it is built; the fast half lands on the beat.
- **Nothing stops dead after it lands** : a landed element keeps a settle of 1–3 px/s or a
  0.5 % scale creep, the parts of one move (letters, stroke, shadow, ink, label) land 1–2 f apart, and the next shot
  comes in already moving. A move that dashes in over 3–6 f and parks reads as stiff, whatever its curve.
- **A long carried move may bend into an arc.** `move.arrive` eases every channel on one curve, so its path is
  straight: right for type, labels, dealt cards and short entrances. A thing thrown, swung or flung a long way across
  the frame (a card tossed onto a table, a swinging emblem, a comet) reads as having weight when its path bends one
  way; a long straight carry reads as a slide. It is `move.arc` (`T3.mv.arc`): the path is a curve bent to one side
  by `bend` (a share of the carry's length; about 0.1–0.25 reads as a throw, more as a swing), the speed along it on
  the shot's arrival curve, and `turn` points the object along its travel. Mechanisms and interface (HUD panels,
  sliding rows, scan bars) stay straight.
- **A recipe's spring is played as `move.spring`** (`T3.mv.spring`, with `T3.mv.springFit(d, k)` for its numbers).
  shot-recipes writes springs as `spring(d, k)` (mass 1, seconds; a one-number `spring(d)` keeps its source's default
  k = 100, Remotion's). A segment never simulates one (stepped state breaks `render(t)`, and `T3.EZ` takes GSAP curves
  only): the call turns it into an arrival on `back.out` or `elastic.out` matched to the spring's overshoot, lasting
  its settle. Read `springFit`'s `settleF` against the gap to the next hit; a spring that settles later is too soft for
  that beat. An overshoot above about 20 % (`elastic.out`) is for heavy things and used sparingly.
- **A path through several set points is `move.track`** (`T3.mv.track`): keys at cue frames, each channel on a
  monotone cubic, so it passes every key, never swings past one, holds where two neighbouring keys are equal and keeps
  its speed continuous through the inner keys. Chaining `move.arrive` calls instead stops dead at every key. For a
  camera it serves flight and fall shots; a change of place is still told by the cut.
- **The 3D camera carries momentum: one camera that keeps flying, every shot fast – slow – fast** (3D, relief and
  projected shots; original films and PV-like edits; calibrated on a ranking-film opening and an ink-wash PV chorus,
  numbers and the section scales in `benchmark-quality.md` §9 «Camera momentum»). Speed is in %W/s, the share of the
  frame width the picture travels per second (1 %W/s ≈ 1.07 px a frame at 2560 wide, 24 fps). A camera that restarts
  at every cut reads as reset, and a camera at one even speed reads as a conveyor; the rules below fix both.
  - **Momentum crosses the cut.** At a cut inside a camera sentence the speed after is near the speed before (ratio of
    3-frame means near 1; the calm calibration's median 1.14) and the direction of travel turns by 15–30° at most.
    Momentum changes only between sentences, on a bar line or an accent, and a transition or a push covers it (§3).
    Breaks are designed and few, each named in the plan (an original short had two: a white flash, a line splitting the
    frame). Braking before a cut (over 20 %W/s straight to under 6) is a break too: slow down inside the shot, then cut.
  - **Write the camera in sentences, not shot by shot.** Neighbouring shots that share a move are one camera sentence:
    one motion and one direction of travel, set once across their cuts (the shots still differ in material, value
    and geometry, §2). Changing the kind of move at a cut (push to orbit to roll) needs a carrier that takes the
    speed across: a whip blur, a foreground object sweeping by, ink, white (2–5 frames). The same kind repeating is not
    the fault; restarting is.
  - **Each shot is fast – slow – fast.** In: it takes the previous shot's exit speed in the same direction and is
    fastest in its first frames. Fall: an exponential decay, not a straight ramp; the main axis is critically damped
    with no overshoot (a small sideways settle wobble is optional on a slam or a landing). Slow: low, never zero (a
    moving hold of 1–2 %W/s; the last 3 frames stay at 1 or more). Rush: the last few frames accelerate
    exponentially, in the direction of the next shot. A still-to-rush start (last 3 frames under 6, first 3 after
    over 20) is only for a planned accent: the drop, the chorus entry, a hit. Anywhere else a slow-to-slow start is a
    weak restart. Every other cut exits at 20 or more and at no less than half the next shot's entry speed.
  - **The depth of the U follows the music's energy.** Calm passages (before the drop, a character's shots, breaths,
    the coda) use the ranking-film opening's numbers: a gentle U, entry 15–30, slow part 3–8. Emotional passages (after
    the drop, chorus, climax) use the ink-wash chorus's: entry 40–100, falling to 1–3 within about a beat, rush to 20 or
    more, and at least a third of the cuts fast on both sides. Same shape, different depth.
  - **The Bezier must be visible.** Never a flat speed, and no cap on peak ÷ mean speed: the calm calibration's shots
    run 2.5 or more, the chorus's 4.6–9.9, and a ceiling flattens the curve. What is limited is the jump: the speed
    ratio of adjacent frames at most 1.6 (1.25 on steady and falling parts; emotional entries up to 2.0 in the 3
    frames after a cut and the 5 before it), no ×4 step, no reversal in one frame, and jitter (the speed minus its
    0.2 s smoothing, RMS, over the mean) at most 0.03 on continuous moves. "Smooth" means no shake, no jump and no
    stateful smoothing (`damp`, a per-frame lerp: every value is a closed form of t), not even speed.
  - **Build it as the library does.** Take path points by arc length; one ease over the whole move, never each key
    easing in and out (that stops the camera at every key; `move.track` above); springs in closed form; a hand-held
    feel shakes the rotation only. A moving shot reads as fast when something near passes at 5–10 times the subject's
    speed in its first and last 3–5 frames; a push is paired with a turn of 5–20° a second. Blur trails 0.2–0.5 of a
    frame's displacement; where one frame moves more than 50 px at 2560 wide, lower the speed before adding blur.
  - **A note that the camera "repeats"** is first asked which it means: the kind of move, or a fresh start at each
    cut. The fixes are opposite; say it back in one line, then fix that one.
  - **Measuring.** `cam_track.py` gives a shot's camera as similarity keys (translate, rotate, scale) per frame;
    `film_metrics.py` gives the flow 2 frames either side of each cut (px/f at 1080p; ×1.25 is %W/s at 24 fps). The
    speed-curve checks (jitter, peak ÷ rest, share of fast-to-fast cuts, the still-to-rush list) have no tool in
    `scripts/` yet.
- **No per-frame value tables** outside drawn states (a blink, a flicker) and mechanisms: hand-keyed values play as
  jumps; values come from a named curve, and an exception is declared in the code (motion-library «How to use»).
- **The curve sheet decides, not the thumbnail** (motion-library «Curve sheet»): the probed moves are plotted before a
  sample goes out and before delivery, and read for front-loaded arrivals, exits accelerating into the cut, a settle
  after landing, and no straight runs or corners. Stiffness is invisible on a contact sheet.
- A low number is fixed with moving layers, never with camera moves inflated against the genre. Check: `python -X utf8 scripts/motion.py our.mp4 t dur ref.mp4 t dur` (mean, front/back ratio, per shot too).

## 6c. Where the motion lives (2D character & insert proportions)
- Character shots: the subject moves and the camera nearly holds (drift ≈ 2–6 px/f).
  - The motion is secondary and small: hair and veil streaming in wind, ribbons drifting across the foreground, a walk away from camera.
  - On the hand insert the hand glides over the book (its numbers: §6d) while the whole frame zooms 9 %; in the reading shot only hair, veil, a blink and drifting specks move.
  - Separate moving layers (hair, cloth, eyes, props) + `lib/meshwarp.js`; subject motion is worth more than inflated camera parallax.
- Inserts (props, still lifes): the prop stays rigid; the camera drifts on an S-curve (slow → 4–13 px/f → slow) or accelerates into the cut, often opening on a rack focus. Stage insert depth in 2D multiplane (`lib/multiplane.js`) or gentle depth displacement (`lib/depth3d.js`).
- Every shot carries small ambient motion: flickering light shafts, falling dust, embers or petals, a glint running along a hair strand, a 2–3-f specular flash on the hero prop (the reference's list; ours keeps one sheen per
  shot, house-style §6). The accents are light, not movement.
- Calibration for a soft genre only: an intro's own idea sets how its motion is spread (house-style §0); hype and medium-driven intros spread it differently (§6b).
- **A process is told across cuts** (every genre and form): a change in her or the things
  around her that runs on (a slide down, a threat closing in, a tilt growing) is a run of shots, each holding one
  state. In each, she and the things in the picture keep their place (how high, how near, how tilted) while the camera
  holds or makes one slow push; the next cut finds them a step on: lower, nearer, more tilted. Inside a shot that place
  never steps (held a few frames, then moved on) nor creeps forward in small jerks: both read as crawling, however
  striking in stills; nor is the run one continuous move carried across the cuts.
  - Held is not frozen: their own life goes on (her hair's slow wave, a blink, a breath, cloth: §6d), the air keeps
    moving (fog, dust, a flame) and a push is still moving at the cut (§6b), so no shot reads near-still (house-style
    §6, quality-bar Gate B1). An action shot carries one whole action and stops.
  - Cuts and their tools stay: hard cuts, impact frames, flashes, jump-cut push-ins.
  - A camera journey through spaces (house-style §0) and a fall or flight built in full keep their continuous move:
    that is travel, not a process. Stepped motion only where §6e allows it.

## 6d. Staging layered 2D character & scene motion (`lib/motion/her2d.js`)
Layered 2D compositing works on still illustrations or separated PNG plates: every move fits a similarity transform (no perspective change), and each moving thing is its own layer.
- Camera: one image or a stack of layers zoomed, panned and rotated as a group on smoothstep or cosine curves (a 9 % zoom; a 201-px pan peaking at 13 px/f; a −4.5° turn with a 7 % pull-out), often still decelerating when it is cut.
- Depth without 3D: layers slide at their own share of the pan (back wall 0.98×, shelf 1×, a prop 1.08×, out-of-focus foreground 1.14×); a prop pops toward the lens by scaling 4–5 % about its own centre on an ease-out; a raised emblem reads as raised because a light band sweeps across the shiny parts with a one-frame white peak, not because anything turns.
- Her, part by part:
  - a hand and sleeve slide as one rigid layer (≈ 17 px, cubic ease-out, fingers never bend);
  - hair and veil bend in a slow wave from root to tip: peak to peak 3–4 px near the root, 6–7 px mid-length, 12–14 px on a few strands; each 100 px further out lags 3–4 f sideways, while the vertical part, ≈ 0.4 × the sideways one, travels faster; period ≈ 1.3–1.4 s (hair 33 f, veil 31 f);
  - a blink is four frames: an aligned closed-eyes edit laid over the open eyes at 50 %, 100 %, 100 %, 50 % opacity (`T3.her.eyes`);
  - anything worn on her head or hair rides what holds it: in a hair sway or a moved part, a bow, pin or clip follows its root's warp or transform (the approved sample animates its bow as its own layer); left on the plate it reads as pasted on.
- **Eye states ease in; they are not swapped.** A blink, a raised gaze or a glance changes by blending an aligned edit over the eyes, as the approved sample does; that ease is the house way, because frame-by-frame swaps of drawn states read as jumps, even with a drawn half-closed frame between them .
  - The edit is pasted back , so it differs from the picture only around the eyes, and drawing the whole edit at partial opacity changes only the eyes.
  - **Gaze changes blend the two end states directly** (looking up, a glance), with no drawn middle state. Call `her.eyes` (motion-library); its blend runs over one 50 % frame for a quick move or 2–3 frames for a slow one. A paused in-between frame shows two pupils; in motion it plays as a blur.
  - **A state the shot holds is its own drawn edit**, such as sleepy half-closed eyes kept for a beat. Never fake it with a long dissolve, which shows doubled lashes and a pupil through the lid. A slow opening over 20–30 f lifts the lid between the two edits instead (`her.eye-open`, §3d). Prepare clean aligned end-state PNG layers (open eyes, closed eyes, alternate gaze) before compositing so blending affects only the eyes.
- Speed and accents: a dive into a prop is a 2D zoom accelerating to ×5.8 with a two-sample motion blur (doubled images at ¼ frame apart), darkening to black; a focus pull clears in ~8 f at the head of a shot; flames flicker in brightness only; a few specks drift on their own layer.
- Our tools for each: `T3.sequence` / `T3.multiplane` for depth planes, client-supplied or pre-split PNG layers, the approved sample's rooted wave for hair and veil (`her.wave`, motion-library; `T3.meshwarp.sway` is a plain sine from one root, for tails, ribbons and cloth), aligned eye-state layers for blinks (`T3.her.eyes`), and procedural Canvas light sweeps.
  - The sample's own motion is in the template as code (motion-library group `her`, `lib/motion/her2d.js`): the wave and the two-pass warp below (`her.wave`), the eye-state opacities of the blink, gaze and glance (`her.eyes`), the group camera (`her.camera`) and the dust (`her.motes`). Build her shots on these calls; the figures here stay the reference they reproduce.
- **Reference 2D composite recipe** (verified with `lib/motion/her2d.js`):
  - Asset prep: generate the single-layer hair RGBA + outer-background zero-ghosting clean plate + 1080p rig boxes in one shot via `scripts/vision/part_cutout.py <in.png> <hair.png> --part hair --clean-plate <clean.png> --json <rig.json>` (`art-pipeline.md` §4), and align closed-eye/gaze edits via `scripts/vision/pasteback.py --align --lf 40`.
  - Layers: clean plate + closed-eyes patch + hair + static front trim + veil + bow, dust on its own canvas.
  - Camera: group zoom × 1.0755 and pan 88.6 px on cosine curves, still moving at the cut; the plate over-scaled 2 % so no edge shows.
  - What made it hold up at 1:1:
    - a semi-transparent layer is warped as two opaque images (premultiplied colour, and 1 − alpha) recombined with multiply + lighter, because meshwarp's overlapping triangles draw seams on soft edges;
    - the veil's plate is softened (σ ≈ 4 px) under it, so its matte carries no sliding ghost;
    - the hair gets a 12 px difference-matte fringe for soft strands;
    - the inpainted plate under split strands shows only where a strand really moves off it, never under the feathered edge, which would smear;
    - edges in front of the hair (cape, hem trim) return as a static layer cut from the original pixels, or they wobble with it.
  - Measure the result with the same tracker as the reference (`scripts/measure.py`).

## 6e. Stepped cadence & AE `Posterize Time` (limited animation at 6–12 fps)
**Only where the reference steps** : a PV remake's own stepped passage, restaged as the
original does it. Never invented for a shot of ours, nor a default a form may break (house-style §0): an invented
stepped slide in the MV, praised by the review, was turned down as crawling (§6c, lessons.md). It covers a figure or
a world travelling in held steps (a slide, a fall, an approach); a medium's own cadence (`steps(n)` glyph flips, a
typewriter, pixel sprites, cut-out stop-motion: §6b, mg-styles.md) is not this.
Stepped motion sells a fall when the world travels in long, distinct steps, softened by a short blur along the fall, and the figure keeps one smooth path and stays sharp (below); a figure that jumps reads as shake (lessons.md, MV 匙ノ咒).
- **The whole frame steps together,** 12 times a second: on twos at our 24 fps (the reference, at 30 fps, alternates exactly 2, 3, 2, 3 frames). A held frame repeats the one before it: one stepped clock drives every layer and effect, grain included, so the steps read as a cadence, not as dropped frames. Each step changes about 42 % of the frame (median; 34–52 %; 480 × 270 grey, a change over 24 levels).
- **The world travels on every step,** each layer in its own way, all on the shared steps (px at 1080p):
  - the lit layer (light columns, glyph plates, orbs) rises straight up on every step, about 330 px a step (≈ 4000 px/s; the reference alternates ≈ 260 and ≈ 400), faster in the first 1.5 s (400–550 px, the first step ≈ 700); each element lives 2–4 steps on screen;
  - one glitch band (≈ 90 px solid, ≈ 106 px with its soft edge) rises an even 335 px a step and wraps from the top to the bottom;
  - the rain lines are re-dealt, not moved: a new layout on every step at one side, on every second step at the other;
  - a handwritten string crosses diagonally, up and to the left (one sample).
  - The world behind her takes a short vertical motion blur along the fall (about 9–17 px at 1080p, longer in the fast first 1.5 s and on the nearer, outer layers) and a layered depth of field: the nearer and farther from centre an element sits, the softer, while she and the centre stay sharp. Keep the hero subject sharp while blurring background travel layers along the fall direction.
- **She keeps one smooth path and floats on it.** Centred, she drops in from the top in about 0.8 s, fast then slowing, then drifts down about 15 px/s while shrinking to about 0.6× over 9.5 s, fastest at first, so she falls away from the lens. Per step she moves at most 5 px sideways and −5 to +8 px down, along that path (her residual after a 0.5 s smoothing: RMS ≈ 3–5 px); no random offset per step, no tilt, no bob. The float comes from her dress and hair: about 5 drawings, round once every 10 steps, the body still; with one drawing of her, warp the hem and the hair ends into those states (`lib/meshwarp.js`), never the body, face or hands. Avoid adding synthetic tilt/bob jitter to a falling subject — keep the figure's path smooth and let cloth/hair carry secondary motion.
- **Cadence alternation, exact `Posterize Time`, layered stepping, and melt** (generalized for 24 fps and 30 fps Canvas 2D timelines):
  - **Exact step size (`n = T3.FPS / targetFps`)**: `T3.twos(f, anchor, { n: T3.FPS / targetFps, end })` accepts fractional `n > 0` and reproduces AE `Posterize Time(targetFps)` exactly. On a 30 fps timeline, **12 fps is `n: 2.5`** (alternating `[3, 2, 3, 2]`, never `n: 2`, which is 15 fps `[2, 2, 2]`), **10 fps is `n: 3`** (`[3, 3, 3]`), **7 fps is `n: 30 / 7`** (`[5, 4, 4, 5, 4]`), and **6 fps is `n: 5`** (`[5, 5, 5]`). On a 24 fps timeline, 12 / 8 / 6 fps are `n: 2 / 3 / 4`.
  - **Whole-frame stepping — zero 30 fps leakage**: contrasting whole-frame rates across adjacent shots marks emotional shifts without extra effects (e.g. 12 fps darkroom, 6 fps plunge, 7 fps REC viewfinder, 10 fps shutter sequence, 12 fps CRT outro, punctuated by sudden full-rate 30 fps breakouts on an eye opening or breathing hold). Quantise the clock **at the shot entry** (`drawShot(ctx, T3.twos(f, anchor, { n: T3.FPS / fps, end }))`) so the shot body never receives raw `f`; passing raw `f` alongside `fStep` leaks 30 fps grain, bokeh drift, breathing scale, shake, or per-glyph lyrics and destroys the held-frame cadence.
  - **Layered stepping (30 fps camera / drift + 12 fps subject)**: distinct from accidental leakage, a shot may run smooth 30 fps camera/backdrop drift beneath a strictly 12 fps (`n: 2.5`) stepped subject and collage layer (e.g. slow atmospheric pan behind a 12 fps cut-out collage). Split clocks explicitly into `camF = f` (camera/bokeh/drift only) and `stepF = T3.twos(f, anchor, { n: T3.FPS / 12, end })` (figure, props, kinetic type) so each layer's cadence is intentional. Put the steps on the beat grid: pick `n` so a beat is a whole number of steps, or re-anchor each run of steps on its beat, so the subject's jumps land with the music.
  - **Stepped-to-smooth melt (抽帧化开)**: hold a fall on coarse steps (e.g. 6 fps, `T3.twos` `n: 5`), then over the final ~0.5 s before a major cut blend `fMix = fStep + (f - fStep) * T3.EZ.at(f, fMelt, dur, 'expoIn')` so the chop dissolves smoothly into a full-rate dive into impact.
- Name the stepped passage in REVIEW_BRIEF (house-style §0), since the review lenses look for stalls, stutter, shakes and missing blur.
- Check against the reference: `python -X utf8 scripts/cadence.py ours.mp4 t dur --track BOX --subject BOX:dark --ref ref.mp4 t dur --ref-track BOX --ref-subject BOX:dark --snap DIR` (the step rhythm, each tracked element's steps, her path and residual). Track a part that keeps one drawing (face, shoes, a glyph), never a centre of colour, which a cycled dress drags; look at the `--snap` sheets before trusting a number. Before delivery on any film with multiple stepped passages, also scan frame-to-frame grayscale MAD across the rendered MP4 (`MAD < 0.45` = held frame) to confirm every whole-frame stepped zone hits its exact run-length pattern (`[3,2,3,2]`, `[3,3,3]`, `[5,4,4,5,4]`, `[5,5,5]`) with zero 30 fps leaks and every layered zone shows periodic 12 fps diff spikes.
