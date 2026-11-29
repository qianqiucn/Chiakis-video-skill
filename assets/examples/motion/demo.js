// motion-sheet: inline
// motion: move.rise, move.arrive, move.leave, move.settle, move.stagger, curve.house, curve.probe, type.chars, type.roll, her.wave, her.eyes, her.camera, her.motes, fx.shutter, fx.radial, fx.shake, trans.tail, time.twos, time.relief, time.cue, move.arc, move.spring, type.glyphs, fx.sheen, fx.grow, trans.ink, type.write, type.neon, type.flap, move.track, trans.brush, fx.swirl, fx.lens-warp, trans.ripple, her.eye-open, type.lyric-box, fx.kaleido, type.flash-card, fx.mono-invert, type.scramble, time.freeze, her.ik, fx.thread, cam.paper, cam.look-lag, move.ratchet, trans.dot-zoom, trans.halftone-wipe, fx.plates, trans.squeegee, trans.panels-merge, trans.pip-push, trans.bayer, trans.center-gate, fx.color-wave, fx.glow, fx.impact-cel, fx.ink-layers, fx.papercut-edge, fx.riso, fx.crayon-resist, fx.foil, fx.boil, fx.env-sweep, fx.dof3d, fx.ao3d, fx.color-wave3d, fx.lineart, fx.particle-morph, fx.lock-on, time.retime, fx.crt
/* motion sheet · demo of lib/motion R1 (f 0–143), R2 (f 144–287), R3 (f 288–431), R4 (f 432–719), R5 (f 720–863), R6 B1 (f 864–1007), R6 B2 (f 1008–1151), R6 B3 (f 1152–1295) and R6 B4 (f 1296–1439) · 24 fps, 1440 f · curve family: style-grammar §6b hype row
| moment      | element                | frames (start / len) | id                         | ease                    | stagger / settle                    | departure and reason |
|-------------|------------------------|----------------------|----------------------------|-------------------------|-------------------------------------|----------------------|
| R6 envdof   | PMREM sweep + glass DOF| envsw (1304) / 120   | fx.env-sweep, fx.dof3d     | power2.inOut / sine     | beat sweeps + transparent prepass   | arc sweep on metallic/glass + rack focus |
| R6 aocw3d   | contact AO + 3D wave   | cw3d (1306) / 116    | fx.ao3d, fx.color-wave3d   | power2.out              | 16-tap hemisphere AO + rimWidth 2.2 | bilateral crease AO + spherical wave |
| R6 lineart  | 3-weight cutaway ink   | lart (1302) / 132    | fx.lineart                 | sine.inOut              | rS=2.5, rO=1.6, rC=1.05, 4x jitter  | silhouette / occlusion / crease weights |
| R6 pmorph   | 900-pt Morton morph    | pmorph (1308) / 116  | fx.particle-morph          | quintic inOut           | stagger 0.28, breathe 0.22          | strict 900-pt conservation across 3 states |
| R6 lockrt   | 360° retime + HUD lock | lock0 (1310) / 120   | fx.lock-on, time.retime    | cubic-out / speed curve | 0.20s snap + 3f flash, blend=24     | 1.9→1 + 45°→0° + flash <=3/s over retimed trails |
| R6 crt      | CRT + VHS + lensWarp   | crt0 (1298) / 138    | fx.crt                     | power-on + beat bursts  | barrel=0.14 via fx.lens-warp        | scanline + YCbCr bleed + tracking noise |
| R6 glowcel  | 4-oct bloom + 2f cel   | glow0 (1160) / 120, icel (1188) / 2 | fx.glow, fx.impact-cel | soft shoulder k=0.78 | halation #ff5229, <=3/s hit   | silhouette shield + ghost trail + 2-f impact |
| R6 inklay   | wet/dry/col Xuan ink   | inkl (1158) / 108    | fx.ink-layers              | arc-length drawSeq      | 5 tones 0.96..0.16, u*gapLen feibai | ~5px Poisson bleed + rim pooling |
| R6 papboil  | cut glyphs + 12fps boil| pcut (1162) / 120    | fx.papercut-edge, fx.boil  | local cut + T3.twos     | 3 drawings @ 12fps, <=1.4px         | per-glyph rigid cut vs cartoon boil |
| R6 riso     | 3-drum spot + beat snap| riso0 (1160) / 120   | fx.riso                    | smooth sweep + beat jump| 8–14px jump, 0.25s settle           | 15°/0°/75° spot halftone + pinholes |
| R6 crayon   | wax tooth + wash resist| cray (1164) / 96     | fx.crayon-resist           | smoothstep wash sweep   | resist=0.93, thr=1-1.22*p           | pale wax repels cobalt wash |
| R6 foil     | gold squares + sweep   | foil0 (1162) / 112   | fx.foil                    | hue-preserving tonemap  | row-shifted squares, masked glint   | sweep restricted strictly inside mask |
| R6 dotzoom  | 45° Ben-Day + wipe     | dzoom (1016) / 36, hwipe (1096) / 14 | trans.dot-zoom, trans.halftone-wipe | power3.inOut / sine | log zoom 85→1, 80px grid | fades to flat tint <2.2–4.5px |
| R6 plates   | 3-plate reg + seal     | plt (1014) / 28, 1068 / 6 | fx.plates             | smoothstep ink-take     | reg 1.5–2.5px, shift [5,-4], seal   | includes bandSteps & 1.35→1 seal |
| R6 squeegee | ragged pull + re-ink   | sqg (1020) / 24, 1084 / 10 | trans.squeegee       | linear pull / -5° sweep | 26px tail, 0.5-beat accent lag      | pull reveal then angled re-ink |
| R6 mergepip | 4-cell merge + PIP     | pmerge (1030) / 12, 1088 / 16 | trans.panels-merge, trans.pip-push | cubic inOut / in-out | borders <0.48, tau=0.11s, stamp | 4-cell merge then PIP pull-out+OK |
| R6 bayer    | 8x8 dither + gate      | bayer (1032) / 22, cgate (1092) / 20 | trans.bayer, trans.center-gate | Bayer 8x8 + eio    | swirl+mosaic / brass seam gleam     | ordered dissolve then Art-Deco split |
| R6 colwave  | 2D wavefront + rim     | cwave (1018) / 44, 1086 / 44 | fx.color-wave      | power2.out              | feather 14px, rimWidth 48px         | sweeps warm->cool->warm with bright rim |
| R6 fcard    | 9→6→4→3f card ladder   | fcard (872) / 34, 932 / 34 | type.flash-card      | 3-f slam 1.08→1.02→1    | int jitter 10–14px / 1–3px          | alternates text & geometric art within <=3/s flip cap |
| R6 minvert  | crimson accent hit     | minv (880) / 4, 940 / 4 | fx.mono-invert          | contrast 5 -> accent    | <= 3 hits/s                         | white -> black, black -> crimson, zero cyan |
| R6 scramble | 16th-note digit lock   | scram (874) / 36, 940 / 36 | type.scramble        | 16th-note lock + steps  | 3 ghost trails, damped bounce       | paired with 6-step climb bar |
| R6 freeze   | dual-clock & breathe   | frz (896) / 24       | time.freeze                | 2-beat subject freeze   | breathe A=0.06 on twos              | world sun & camera advance during stop |
| R6 ik       | 2-bone arm & shadow    | ik0 (870) / 120      | her.ik                     | cosine target orbit     | shadow 3–4px -> 33–45px             | includes full-stretch unreachable arc |
| R6 thread   | 1-line Hermite ribbon  | thrd (868) / 128     | fx.thread                  | 1+2.2*turn + move.track | marks pinned to beats               | width 0.66+0.8*exp(-v/300) |
| R6 papercam | dot-grid chart + lag   | pcam (866) / 136     | cam.paper, cam.look-lag, move.ratchet | log-zoom + critical lag | 0.5-beat ratchet hold -> step  | data-pinned ring+leader annotation |
| R5 brush    | grid → dot brush wipe  | brush (732) / 28, 804 / 12 | trans.brush            | power2.inOut            | 6 strokes, cover 0.80, bristle 0.35 | 28 f first pass to inspect bristles, then 12 f default |
| R5 vortex   | checkerboard swirl     | vortex (728) / 56    | fx.swirl                   | power2.in               | turns 1.5, shrink 0.35              | 56 f slow build so spiral core is inspectable |
| R5 lens     | twin checkerboard k    | 720 / 144            | fx.lens-warp               | zoom 'fit'              | k = 0.35 and k = 0.70               | static side-by-side calibration of both k tiers |
| R5 ripple   | rings → arches cut     | ripple (744) / 18, 816 / 6 | trans.ripple           | sine.inOut              | λ = 36 px, amp = 14, speed = 2      | 18 f inspectable pass + 6 f default cut |
| R5 eyeOpen  | synthetic lid + pupil  | eye (748) / 54       | her.eye-open               | power2.inOut            | crease 0.5, glint 26f, leak 0.55    | 54 f slow opening so upper-lid lift & lash band read clearly |
| R5 lyricBox | Go-board lyric frame   | lbox (726) / 132     | type.lyric-box             | power2.out              | 2 CN blur + 1 JP lightbar, hide 10f | key flip at 776 & 816, hide [766,775] |
| R5 kaleido  | 8-wall board tunnel    | kal (724) / 132      | fx.kaleido                 | Fritsch–Carlson + sine  | sector 90°, walls 8, panelsU 2      | continuous rs track + tunnel travel |
| R4 sheen    | drawn hero silhouette  | sheen (440) / 24     | fx.sheen                   | T3.EZ.snap              | twin band, clipped to hero alpha    | one sweep on the hero (house-style) |
| R4 strokes  | emblem line-art        | strokes (452) / 64   | fx.grow                    | T3.EZ.snap              | gap 0.025 between strokes           | 64 f so multi-stroke order reads clearly |
| R4 bloom    | sunset mountain plate  | bloom (472) / 56     | fx.grow                    | T3.EZ.snap              | 2 sources (t=0, 0.10)               | 56 f to show cauliflower front & damp edge |
| R4 ink      | dusk → lantern cut     | ink (504) / 32       | trans.ink                  | T3.EZ.snap              | 3 auto blots, waterline 6 px        | 32 f demo dissolve so blot front is inspectable |
| R4 write    | mask + line lettering  | write (584) / 72     | type.write                 | T3.EZ.sine              | stroke-length share                 | CJK + Latin in LXGW Marker Gothic |
| R4 neon     | tube + marquee bulbs   | neon (604), bulbs (620) | type.neon               | stutter / 1.6 bulbs/f   | tube stagger 5 f                    | stutter ignition + sequential bulb chase |
| R4 flap     | 4-digit split-flap     | flap1 (600) / 10, flap2 (660) / 6 | type.flap     | cosine fold             | stagger 3 f (direct), 2 f (cycle)   | two changes: direct then cycle |
| R4 track    | dot across 5 keys      | track0 (584) / 112   | move.track                 | Fritsch–Carlson         | —                                   | 5 keys with flat plateau & C¹ turns |
| R3 cues     | beat strip, block, flash | 300 / 72           | time.cue                   | named beats             | —                                   | rise 300, hold 336, drop 372; flash at drop + 2 beats |
| R3 carry    | 3 cards                | 300 / 36              | move.arc                   | snap                    | —                                   | bends 0.12, 0.25, -0.2; last turns |
| R3 spring   | 3 squares              | 304 / fit              | move.spring                | springFit               | —                                   | d/k 13/150, 14/130, 20/95 |
| R3 words    | 3 word changes         | 300 / 18 each         | type.glyphs                | snap                    | —                                   | second line centred; third split by words |
| lines in    | 5 text lines           | 10 / 12              | move.rise                  | house default (classic expo) | 1 f apart                      | — |
| lines out   | 5 text lines           | 112 / 6              | move.rise (out)            | house default (k²)      | 0.5 f apart                         | — |
| title in    | block, rule, tag       | 12 / 12              | move.arrive                | T3.EZ.snap              | parts 1 f apart; move.settle 2 px/s | — |
| title out   | block, rule, tag       | 116 / 8              | move.leave                 | T3.EZ.expoIn            | 1 f apart                           | — |
| deal        | 8 cards                | 14 / 12 each         | move.arrive, move.stagger  | T3.EZ.snap              | 8 → 3 f; move.settle 0.5 % scale    | — |
| cards out   | 8 cards                | 108 / 8              | move.leave                 | T3.EZ.p3in              | 1 f apart                           | — |
| exit to cut | 3 bars, shot A         | 60 / 8               | move.leave                 | T3.EZ.expoIn            | 1 f apart                           | — |
| next shot   | 3 bars, shot B         | 67 / 14              | move.arrive                | T3.EZ.snap              | 1 f apart; move.settle 2 px/s       | starts 1 f before the cut at 68, so it enters already moving |
| curves      | 12 dots on curve plots | every 36 f           | curve.house                | each T3.EZ curve        | —                                   | the dot's x is the plot's time axis (scan) |
| curve sheet | probe plot             | whole                | curve.probe                | —                       | —                                   | the playhead is the clock (scan) |
R2 page (frames below are local: page frame − 144)
| name chain  | 3 words, per character | 8 / 12, swaps 50, 90; out 128 | type.chars           | house rise (classic expo) | in 1 f a character; out 0.5 f (swap), 0.4 f (plain); prefix held | — |
| word swap   | 2 words                | swap at 70           | type.chars (T3.mv.swap)    | house rise              | perOut 0.5, perIn 1, lead 2         | — |
| values      | 4 values, tabular      | 10 / 18; changes 60, 100 | type.roll              | quad-out (q2o)          | rows 4 f apart                      | a date ↔ dash change fades 3 f out, 4 f in |
| her shot    | hair layer             | whole                | her.wave                   | the sample's wave       | —                                   | gain 3, so the wave reads at panel size |
| her shot    | eye edits              | gaze 36, blink 64, glance back 96, blink 120 | her.eyes | the sample's blink, smoothstep gaze | —                     | — |
| her shot    | whole picture          | 4 → 150              | her.camera                 | the sample's cosine     | —                                   | longer than the sample's 5 → 40.5, so it is still moving at the page's end |
| her shot    | dust                   | whole                | her.motes                  | the sample's wobble and shutter | —                           | seeded placement (her2d's own), not the sample's eight |
| fast pass   | 3 balls                | 12 / 12 in, 60 / 10 out, 90 / 12 in, 130 / 10 out | fx.shutter | T3.EZ.snap, T3.EZ.expoIn | —                     | lane 1 unblurred for comparison |
| cut A → B   | shot B                 | cut 48, k 0–8        | fx.radial                  | the source's decay      | push 7 % (T3.blur.push)             | — |
| cut A → B   | shot A carried over    | 48 / 4               | trans.tail                 | afterimage table        | —                                   | — |
| cut B → A   | glow at the focus      | 96 / 4               | trans.tail                 | afterglow table         | —                                   | — |
| hits        | whole panel            | 72 / 7, 120 / 7      | fx.shake                   | house hit decay         | —                                   | amp 14 (30 px is typical for a full-frame drop) |
| stepped     | 2 dots                 | runs from 8 and 76   | time.twos                  | T3.EZ.sine path         | —                                   | a demo of the clock; the house use is PV remakes only |
| relief      | 24-frame strip         | whole                | time.relief                | T3.EZ.sine keys undone  | —                                   | — |
probes: demo.rise (arrive), demo.rise.out (exit), demo.arrive (arrive), demo.deal (arrive), demo.leave (exit), demo.cut (transition),
        demo2.chars (arrive), demo2.cam (camera), demo2.pass (arrive), demo2.shake (other), demo3.cue (arrive), demo3.arc (arrive), demo3.spring (arrive),
        demo4.sheen (other), demo4.grow (arrive), demo4.ink (transition), demo5.write (arrive), demo5.flap (other), demo5.track (camera),
        demo6.brush (transition), demo6.vortex (exit), demo6.ripple (transition), demo6.eye (arrive), demo6.lyric (arrive), demo6.kal (camera),
        demo7.fcard (arrive), demo7.scram (other), demo7.ik (other), demo7.thread (arrive), demo7.pcam (camera), demo7.ratch (other),
        demo8.dzoom (transition), demo8.plates (arrive), demo8.sqg (transition), demo8.merge (transition), demo8.bayer (transition), demo8.cwave (other),
        demo9.glow (other), demo9.ink (arrive), demo9.boil (other), demo9.riso (other), demo9.crayon (arrive), demo9.foil (other),
        demo10.envdof (camera), demo10.aocw (other), demo10.lineart (arrive), demo10.morph (transition), demo10.lockrt (arrive), demo10.crt (other)
*/
/* demo.js — every lib/motion entry on placeholder shapes (no project art), one panel each, on five pages:
 *   R1 (f 0–143): move.rise (DOM, through T3.mv.css) · move.arrive + move.settle · move.stagger · move.leave and the
 *   next shot · curve.house (the T3.EZ table) · curve.probe (the R1 probes, sampled every ¼ f, with the playhead).
 *   R2 (f 144–287): type.chars and the swap · type.roll (DOM, tabular digits) · her shot (her.wave through warp2,
 *   her.eyes, her.camera, her.motes on drawn placeholder layers) · fx.shutter · fx.radial + trans.tail + fx.shake ·
 *   time.twos + time.relief.
 *   R3 (f 288–431): time.cue · move.arc · move.spring · type.glyphs, on placeholder cards and drawn type.
 *   R4 (f 432–719): fx.sheen · fx.grow (strokes & bloom) · trans.ink · type.write · type.neon (tube & bulbs) · type.flap · move.track.
 * Every pose is a pure function of the frame; render() and the probes call the same functions.
 * Open assets/examples/motion/index.html in Chrome; the tests beside it need no browser (node run_tests.mjs).
 */
(function () {
  const FPS = T3.FPS, END = 144, CUT = 68;
  const P = [[40, 96], [660, 96], [1280, 96], [40, 590], [660, 590], [1280, 590]], PW = 600, PH = 460;
  const C = { bg: '#0c0f15', panel: '#141922', line: '#2a3242', text: '#e8edf5', dim: '#8792a6', cyan: '#59d8ff', pink: '#ff6bb5', amber: '#ffc25c', green: '#7dffa8', violet: '#b49bff', red: '#ff7a6b' };
  const UI = (w, px) => `${w} ${px}px "Segoe UI", Arial, sans-serif`;

  // ---- poses (frame → pose); the probes below sample these same functions
  const lineAt = (i) => 10 + i;
  const line = (i) => (f) => T3.mv.rise(f, { at: lineAt(i), out: { at: 112 + 0.5 * i } });
  const title = (i) => (f) => {
    const at = 12 + T3.mv.stagger(i, 3, { from: 1, to: 1 });
    const a = T3.mv.arrive(f, { at, from: { x: -380, s: 1.12, o: 0 } }), st = T3.mv.settle(f, at + 12, { dir: [1, 0] }), l = T3.mv.leave(f, { at: 116 + i, to: { x: 760 } });
    return { x: a.x + st.x + l.x, y: a.y + st.y, s: a.s * st.s, r: 0, o: a.o };
  };
  const card = (i) => (f) => {
    const at = 14 + T3.mv.stagger(i, 8);   // dealt: gaps 8 → 3 f
    const a = T3.mv.arrive(f, { at, from: { y: -300, r: -10 + 3 * i, o: 0 } }), st = T3.mv.settle(f, at + 12), l = T3.mv.leave(f, { at: 108 + i, to: { y: 420 }, ease: 'p3in' });
    return { x: 0, y: a.y + l.y, s: st.s, r: a.r, o: a.o };
  };
  const barA = (i) => (f) => {
    const a = T3.mv.arrive(f, { at: 6 + i, from: { x: -520 } }), st = T3.mv.settle(f, 18 + i, { dir: [1, 0] }), l = T3.mv.leave(f, { at: 60 + i, to: { x: 640 } });
    return { x: a.x + st.x + l.x, y: 0, s: 1, r: 0, o: 1 };
  };
  const barB = (i) => (f) => {
    const a = T3.mv.arrive(f, { at: CUT - 1 + i, dur: 14, from: { x: -520 } }), st = T3.mv.settle(f, CUT + 13 + i, { dir: [1, 0] }), l = T3.mv.leave(f, { at: 116 + i, to: { x: 640 }, ease: 'p3in' });
    return { x: a.x + st.x + l.x, y: 0, s: 1, r: 0, o: 1 };
  };
  const shotAB = (f) => (f < CUT ? barA(0)(f) : barB(0)(f));

  T3.motionProbe('demo.rise', 8, 30, line(0), { kind: 'arrive', seg: 'motion_demo' });
  T3.motionProbe('demo.rise.out', 110, 122, line(0), { kind: 'exit', seg: 'motion_demo' });
  T3.motionProbe('demo.arrive', 10, 60, title(0), { kind: 'arrive', seg: 'motion_demo' });
  T3.motionProbe('demo.deal', 30, 62, card(4), { kind: 'arrive', seg: 'motion_demo' });
  T3.motionProbe('demo.leave', 56, CUT, barA(0), { kind: 'exit', seg: 'motion_demo' });
  T3.motionProbe('demo.cut', 56, 96, shotAB, { kind: 'transition', seg: 'motion_demo' });

  // ---- drawing helpers
  let cv, g, lines = [], sheet = null;
  function panel(n, id, note, bg) {
    const [x, y] = P[n];
    g.fillStyle = bg || C.panel; g.fillRect(x, y, PW, PH);
    g.strokeStyle = C.line; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, PW - 1, PH - 1);
    g.fillStyle = C.cyan; g.font = UI(700, 24); g.textBaseline = 'alphabetic'; g.fillText(id, x + 20, y + 38);
    g.fillStyle = C.dim; g.font = UI(400, 16); g.fillText(note, x + 20, y + 62);
  }
  function withPose(p, cx, cy, draw) {
    if (!(p.o > 0.003)) return;
    g.save(); g.globalAlpha = Math.min(1, p.o); g.translate(cx + p.x, cy + p.y); g.rotate((p.r || 0) * Math.PI / 180); g.scale(p.s, p.s); draw(); g.restore();
  }
  function rrect(x, y, w, h, r) { g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath(); }
  function clipPanel(n) { const [x, y] = P[n]; g.save(); g.beginPath(); g.rect(x + 1, y + 72, PW - 2, PH - 73); g.clip(); }

  // ---- the curve sheet of this page's probes: sampled once (they are pure), drawn under a moving playhead
  function buildSheet() {
    const cols = [C.cyan, C.pink, C.amber, C.green, C.violet, C.red];
    return T3.motionProbe.ids().filter((id) => id.startsWith('demo.')).map((id, i) => {
      const rows = T3.motionProbe.sample(id), ch = ['x', 'y', 's', 'o'].map((c) => {
        const v = rows.map((r) => r[c]).filter((u) => u != null); return { c, lo: Math.min(...v), hi: Math.max(...v) };
      }).filter((q) => Number.isFinite(q.lo)).sort((a, b) => (b.hi - b.lo) - (a.hi - a.lo))[0];
      const span = ch.hi - ch.lo || 1;
      return { id, col: cols[i % cols.length], ch: ch.c, pts: rows.map((r) => [r.f, (r[ch.c] - ch.lo) / span]) };
    });
  }

  T3.register({
    id: 'motion_demo', start: 0, end: END / FPS, z: 0,
    init(layer) {
      cv = T3.el('canvas', { position: 'absolute', left: 0, top: 0, width: '1920px', height: '1080px' }, layer); cv.width = 1920; cv.height = 1080; g = cv.getContext('2d');
      const box = T3.el('div', { position: 'absolute', left: P[0][0] + 'px', top: P[0][1] + 'px', width: PW + 'px', height: PH + 'px', overflow: 'hidden' }, layer);
      lines = ['ENTRY NAME', 'A SECOND LINE OF SET TYPE', 'LABEL · 03', 'SMALL CAPTION TEXT', '00.0 / 100'].map((s, i) => {
        const e = T3.el('div', { position: 'absolute', left: '40px', top: 96 + i * 66 + 'px', font: UI(i === 0 ? 700 : 600, i === 0 ? 44 : 30), color: i === 0 ? C.text : '#c6cfdc', letterSpacing: '1px', whiteSpace: 'nowrap', visibility: 'hidden' }, box, s);
        return e;
      });
      sheet = buildSheet();
    },
    render(t) {
      const f = Math.round(t * FPS);
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.fillStyle = C.bg; g.fillRect(0, 0, 1920, 1080);
      g.fillStyle = C.text; g.font = UI(700, 30); g.fillText('lib/motion · page 1 · release R1 · every entry on placeholder shapes', 40, 58);
      g.fillStyle = C.dim; g.font = UI(400, 22); g.fillText(`frame ${f} / ${3 * END}   ·   24 fps   ·   assets/examples/motion`, 1290, 58);

      // 1 · move.rise: DOM lines through T3.mv.css
      panel(0, 'move.rise', 'Editorial rise: lines 1 f apart, out 0.5 f apart (T3.mv.rise + T3.mv.css)');
      lines.forEach((e, i) => T3.mv.css(e, line(i)(f)));

      // 2 · move.arrive + move.settle, then move.leave
      panel(1, 'move.arrive + move.settle', 'snap 12 f, parts 1 f apart, then the after-push');
      clipPanel(1);
      { const [x, y] = P[1];
        withPose(title(0)(f), x + 300, y + 230, () => { g.fillStyle = C.cyan; rrect(-200, -60, 400, 120, 16); g.fill(); g.fillStyle = '#081018'; g.font = UI(800, 64); g.textAlign = 'center'; g.fillText('TITLE', 0, 22); g.textAlign = 'left'; });
        withPose(title(1)(f), x + 300, y + 320, () => { g.fillStyle = C.text; g.fillRect(-200, -4, 400, 8); });
        withPose(title(2)(f), x + 300, y + 372, () => { g.fillStyle = C.pink; rrect(-90, -22, 180, 44, 22); g.fill(); g.fillStyle = '#1a0812'; g.font = UI(700, 22); g.textAlign = 'center'; g.fillText('TAG', 0, 8); g.textAlign = 'left'; }); }
      g.restore();

      // 3 · move.stagger: a dealt row
      panel(2, 'move.stagger', 'eight cards dealt, gaps 8 → 3 f, each on snap; out on p3in');
      clipPanel(2);
      { const [x, y] = P[2];
        for (let i = 0; i < 8; i++) withPose(card(i)(f), x + 72 + i * 65, y + 270, () => { g.fillStyle = i % 2 ? C.amber : C.green; rrect(-28, -44, 56, 88, 8); g.fill(); g.fillStyle = '#10130c'; g.font = UI(800, 30); g.textAlign = 'center'; g.fillText(String(i + 1), 0, 11); g.textAlign = 'left'; }); }
      g.restore();

      // 4 · move.leave into a cut, the next shot already moving
      const shotB = f >= CUT;
      panel(3, 'move.leave → cut → move.arrive', 'expoIn into the cut at f 68; shot B enters mid-move', shotB ? '#1b1626' : C.panel);
      clipPanel(3);
      { const [x, y] = P[3], bar = shotB ? barB : barA;
        for (let i = 0; i < 3; i++) withPose(bar(i)(f), x + 300, y + 170 + i * 90, () => { g.fillStyle = shotB ? C.violet : C.cyan; rrect(-220, -26, 440, 52, 26); g.fill(); });
        g.fillStyle = C.dim; g.font = UI(600, 18); g.fillText(shotB ? 'SHOT B' : 'SHOT A', x + 20, y + PH - 20); }
      g.restore();

      // 5 · curve.house: each T3.EZ curve with a dot running along it
      panel(4, 'curve.house', 'T3.EZ: GSAP curves, k clamped; dot cycles every 36 f');
      { const [x0, y0] = P[4], cw = 140, chh = 120;
        T3.EZ.names.forEach((nm, i) => {
          const cx = x0 + 20 + (i % 4) * (cw + 5), cy = y0 + 80 + Math.floor(i / 4) * (chh + 7), mag = nm === 'bump' ? 5 : 1;
          const X = (k) => cx + 10 + k * (cw - 20), Y = (v) => cy + chh - 22 - ((v * mag + 0.2) / 1.5) * (chh - 40);
          g.strokeStyle = C.line; g.strokeRect(cx + 0.5, cy + 0.5, cw - 1, chh - 1);
          g.beginPath(); g.strokeStyle = C.cyan; g.lineWidth = 2;
          for (let s = 0; s <= 60; s++) { const k = s / 60; if (s) g.lineTo(X(k), Y(T3.EZ[nm](k))); else g.moveTo(X(k), Y(T3.EZ[nm](k))); }
          g.stroke(); g.lineWidth = 1;
          const k = Math.min(1, (f % 36) / 24);   // motion-ok: scan the dot's x is the plot's time axis
          g.fillStyle = C.pink; g.beginPath(); g.arc(X(k), Y(T3.EZ[nm](k)), 5, 0, Math.PI * 2); g.fill();
          g.fillStyle = C.text; g.font = UI(600, 15); g.fillText(nm + (mag > 1 ? ' ×5' : ''), cx + 8, cy + chh - 6);
        }); }

      // 6 · curve.probe: this page's probes, normalised, against the frame
      panel(5, 'curve.probe', 'T3.motionProbe.sample, ¼ f; each probe on its widest channel');
      { const [x0, y0] = P[5], L = x0 + 30, R = x0 + PW - 30, top = y0 + 90, bot = y0 + PH - 120;
        const X = (fr) => L + (fr / END) * (R - L), Y = (v) => bot - v * (bot - top);
        g.strokeStyle = C.line; g.strokeRect(L + 0.5, top + 0.5, R - L, bot - top);
        sheet.forEach((s, i) => {
          g.beginPath(); g.strokeStyle = s.col; g.lineWidth = 2;
          s.pts.forEach(([fr, v], j) => (j ? g.lineTo(X(fr), Y(v)) : g.moveTo(X(fr), Y(v)))); g.stroke(); g.lineWidth = 1;
          g.fillStyle = s.col; g.font = UI(600, 15); g.fillText(`${s.id} (${s.ch})`, x0 + 30 + (i % 3) * 185, y0 + PH - 80 + Math.floor(i / 3) * 24);
        });
        g.strokeStyle = C.text; g.beginPath(); g.moveTo(X(f) + 0.5, top); g.lineTo(X(f) + 0.5, bot); g.stroke();   // motion-ok: scan the playhead is the clock
        g.fillStyle = C.dim; g.font = UI(400, 14); g.fillText('f 0', L, bot + 18); g.fillText(`f ${END}`, R - 34, bot + 18); }
    },
  });
})();

// ---- page 3 · release R3: cues, carries, spring fits and glyph changes --------------------------------------------
(function () {
  const FPS = T3.FPS, F0 = 288, LEN = 144, SEG = 'motion_demo_r3';
  const W = 900, H = 460, P = [[40, 96], [980, 96], [40, 590], [980, 590]];
  const C = { bg: '#0c0f15', panel: '#141922', line: '#2a3242', text: '#e8edf5', dim: '#8792a6', cyan: '#59d8ff', pink: '#ff6bb5', amber: '#ffc25c', green: '#7dffa8', violet: '#b49bff', red: '#ff7a6b' };
  const UI = (weight, px) => `${weight} ${px}px "Segoe UI", Arial, sans-serif`;
  const SPAN = T3.cueSpan('rise', 'drop'), FLASH = T3.cue('drop', 2);
  const cueMove = (f) => T3.mv.arrive(f, { ...SPAN, from: { x: -330 }, to: { x: 330 } });
  const ARCS = [
    { at: 300, dur: 32, from: { x: -520, y: -120, r: -12 }, to: { x: 240, y: 0 }, bend: 0.12, ease: 'snap' },
    { at: 306, dur: 36, from: { x: -520, y: 0, r: 0 }, to: { x: 240, y: 0 }, bend: 0.25, ease: 'snap' },
    { at: 312, dur: 30, from: { x: -520, y: 120, r: 12 }, to: { x: 240, y: 0 }, bend: -0.2, ease: 'snap', turn: true },
  ];
  const SPRINGS = [
    { label: 'card-stack', d: 13, k: 150, x: 165 },
    { label: 'brace-expand', d: 14, k: 130, x: 450 },
    { label: 'card-stack fan', d: 20, k: 95, x: 735 },
  ].map((s) => Object.assign(s, { at: 304, fit: T3.mv.springFit(s.d, s.k) }));
  const WORDS = [
    { from: 'GPT-5', to: 'GPT-5.5', at: 300, dur: 24, split: 'chars', align: 'left', x: 65, y: 190 },
    { from: 'Gemini 3 Pro', to: 'Gemini 3.5 Pro', at: 324, dur: 24, split: 'chars', align: 'center', x: 450, y: 290 },
    { from: 'Claude Opus 4', to: 'Claude Opus 5', at: 348, dur: 24, split: 'words', align: 'left', x: 65, y: 390 },
  ];
  const measure = (s) => g.measureText(s).width;

  T3.motionProbe('demo3.cue', SPAN.at, SPAN.at + SPAN.dur, cueMove, { kind: 'arrive', seg: SEG });
  T3.motionProbe('demo3.arc', ARCS[0].at, ARCS[0].at + ARCS[0].dur, (f) => T3.mv.arc(f, ARCS[0]), { kind: 'arrive', seg: SEG });
  T3.motionProbe('demo3.spring', SPRINGS[0].at, SPRINGS[0].at + SPRINGS[0].fit.dur + 4, (f) => T3.mv.spring(f, SPRINGS[0]), { kind: 'arrive', seg: SEG });

  let cv, g;
  const panel = (i, id, note) => {
    const [x, y] = P[i];
    g.fillStyle = C.panel; g.fillRect(x, y, W, H);
    g.strokeStyle = C.line; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, W - 1, H - 1);
    g.fillStyle = C.cyan; g.font = UI(700, 24); g.textBaseline = 'alphabetic'; g.fillText(id, x + 22, y + 38);
    g.fillStyle = C.dim; g.font = UI(400, 15); g.fillText(note, x + 22, y + 62);
  };
  const rounded = (x, y, w, h, r) => {
    g.beginPath(); g.moveTo(x + r, y); g.arcTo(x + w, y, x + w, y + h, r); g.arcTo(x + w, y + h, x, y + h, r); g.arcTo(x, y + h, x, y, r); g.arcTo(x, y, x + w, y, r); g.closePath();
  };
  function drawCard(cx, cy, p, color, alpha, label) {
    if (!(p.o > 0.003)) return;
    g.save(); g.globalAlpha = alpha * p.o; g.translate(cx + p.x, cy + p.y); g.rotate((p.r || 0) * Math.PI / 180);
    g.fillStyle = color; rounded(-54, -38, 108, 76, 10); g.fill();
    g.fillStyle = '#0c0f15'; g.font = UI(700, 16); g.textAlign = 'center'; g.fillText(label, 0, 6); g.textAlign = 'left'; g.restore();
  }
  function springPose(f, s) { return T3.mv.spring(f, { at: s.at, d: s.d, k: s.k, from: { y: -150, s: 0.72 }, to: { y: 0, s: 1 } }); }
  function glyphsAt(f, word) {
    g.font = UI(700, 38); g.textBaseline = 'alphabetic';
    return T3.mv.glyphs(f, { at: word.at, dur: word.dur, from: word.from, to: word.to, measure, split: word.split, align: word.align });
  }

  T3.register({
    id: SEG, start: F0 / FPS, end: (F0 + LEN) / FPS, z: 0,
    init(layer) {
      cv = T3.el('canvas', { position: 'absolute', left: 0, top: 0, width: '1920px', height: '1080px' }, layer);
      cv.width = 1920; cv.height = 1080; g = cv.getContext('2d');
    },
    render(t) {
      const f = Math.round(t * FPS);
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      g.fillStyle = C.bg; g.fillRect(0, 0, 1920, 1080);
      g.fillStyle = C.text; g.font = UI(700, 30); g.fillText('lib/motion · page 3 · release R3 · placeholder shapes', 40, 58);
      g.fillStyle = C.dim; g.font = UI(400, 22); g.fillText(`frame ${f} / ${F0 + LEN}   ·   ${FPS} fps   ·   assets/examples/motion`, 1290, 58);

      // time.cue: one beat grid, named cue pins, the cueSpan move and a named flash.
      panel(0, 'time.cue', "cues rise=300, hold=336, drop=372f · 120 bpm · flash at T3.cue('drop', 2)=396f");
      {
        const [x, y] = P[0], left = x + 70, right = x + W - 70, lineY = y + 175, spanX = right - left;
        g.strokeStyle = C.line; g.lineWidth = 3; g.beginPath(); g.moveTo(left, lineY); g.lineTo(right, lineY); g.stroke(); g.lineWidth = 1;
        for (let j = 24; j <= 35; j++) {
          const bf = T3.beat(j), bx = left + ((bf - F0) / LEN) * spanX;
          g.strokeStyle = j % 2 ? C.line : '#536078'; g.beginPath(); g.moveTo(bx, lineY - 12); g.lineTo(bx, lineY + 12); g.stroke();
          g.fillStyle = C.dim; g.font = UI(400, 12); g.fillText(String(j), bx - 7, lineY + 31);
        }
        for (const name of ['rise', 'hold', 'drop']) {
          const cf = T3.cue(name), cx = left + ((cf - F0) / LEN) * spanX;
          g.strokeStyle = name === 'drop' ? C.pink : C.cyan; g.beginPath(); g.moveTo(cx, lineY - 36); g.lineTo(cx, lineY + 15); g.stroke();
          g.fillStyle = C.text; g.font = UI(700, 14); g.fillText(`${name} ${cf}`, cx - 22, lineY - 43);
        }
        const p = cueMove(f), blockX = x + W / 2 + p.x;
        g.fillStyle = C.green; rounded(blockX - 18, lineY - 20, 36, 40, 7); g.fill();
        const flash = Math.max(0, 1 - Math.abs(f - FLASH) / 4);
        if (flash > 0) { g.globalAlpha = flash; g.fillStyle = '#fff'; g.fillRect(left, lineY - 62, spanX, 5); g.globalAlpha = 1; }
        g.fillStyle = C.dim; g.font = UI(400, 14); g.fillText(`cueSpan rise → drop: at ${SPAN.at}f / dur ${SPAN.dur}f · beat frames ${T3.beat(24)}–${T3.beat(35)}`, x + 28, y + H - 28);
      }

      // move.arc: three placeholder cards share one landing; old frame positions leave a faint path trail.
      panel(1, 'move.arc', 'from off-frame left → same spot · bends 0.12 / 0.25 / −0.20 · last card turns');
      {
        const [x, y] = P[1], cx = x + 450, cy = y + 265, colors = [C.cyan, C.amber, C.pink];
        g.save(); g.beginPath(); g.rect(x, y, W, H); g.clip();   // the cards enter from this panel's own left edge
        ARCS.forEach((o, i) => {
          for (let ago = 18; ago >= 2; ago -= 2) {
            const tf = f - ago; if (tf < o.at) continue;
            drawCard(cx, cy, T3.mv.arc(tf, o), colors[i], 0.018 + (18 - ago) * 0.002, `b ${o.bend}`);
          }
          drawCard(cx, cy, T3.mv.arc(f, o), colors[i], 1, i === 2 ? 'turn' : `b ${o.bend}`);
        });
        g.restore();
        g.fillStyle = C.dim; g.font = UI(400, 14); g.fillText('at/dur: 300/32f · 306/36f · 312/30f · arrival: x 240, y 0', x + 28, y + H - 28);
      }

      // move.spring: the recipe parameters and their fitted damping / overshoot / ease / duration.
      panel(2, 'move.spring', 'card-stack spring(13, 150) · brace-expand spring(14, 130) · fan spring(20, 95)');
      {
        const [x, y] = P[2];
        SPRINGS.forEach((s, i) => {
          const p = springPose(f, s), cx = x + s.x, cy = y + 250;
          g.save(); g.globalAlpha = p.o; g.translate(cx, cy + p.y); g.scale(p.s, p.s);
          g.fillStyle = i === 1 ? '#31394b' : '#293446'; rounded(-51, -45, 102, 90, 9); g.fill();
          g.fillStyle = [C.cyan, C.amber, C.pink][i]; rounded(-46, -51, 92, 88, 8); g.fill();
          g.fillStyle = '#0c0f15'; g.font = UI(800, 28); g.textAlign = 'center'; g.fillText(String(i + 1), 0, 8); g.textAlign = 'left'; g.restore();
          g.fillStyle = C.text; g.font = UI(700, 17); g.fillText(`${s.label} · d ${s.d}, k ${s.k}`, x + s.x - 112, y + 333);
          g.fillStyle = C.dim; g.font = '12px Consolas, monospace';
          g.fillText(`ζ ${s.fit.zeta.toFixed(2)} · over ${(s.fit.overshoot * 100).toFixed(1)}%`, x + s.x - 125, y + 356);
          g.fillText(`${s.fit.ease} · dur ${s.fit.dur}f`, x + s.x - 125, y + 376);
        });
        g.fillStyle = C.dim; g.font = UI(400, 14); g.fillText('all land at f 304 · each label shows springFit output', x + 28, y + H - 20);
      }

      // type.glyphs: the real page font supplies measureText; Gemini holds the centre anchor, Claude splits words.
      panel(3, 'type.glyphs', 'drawn in Segoe UI · GPT-5 → GPT-5.5 · Gemini 3 Pro → Gemini 3.5 Pro (centre) · Claude Opus 4 → 5 (words)');
      {
        const [x, y] = P[3];
        WORDS.forEach((word) => {
          g.fillStyle = C.dim; g.font = UI(400, 14); g.fillText(`${word.from} → ${word.to} · ${word.split} · ${word.align} · at ${word.at}f / dur ${word.dur}f`, x + 28, y + word.y - 28);
          g.font = UI(700, 38); const p = glyphsAt(f, word);
          for (const item of p.items) {
            if (!(item.o > 0.003)) continue;
            g.save(); g.globalAlpha = item.o; g.fillStyle = C.text; g.fillText(item.text, x + word.x + item.x, y + word.y); g.restore();
          }
        });
      }
    },
  });
})();

// ---- page 2 · release R2: type motion, her 2D shot, blur and timing (lf = page frame − 144) --------------------------
(function () {
  const FPS = T3.FPS, F0 = 144, LEN = 144, EZ = T3.EZ;
  const P = [[40, 96], [660, 96], [1280, 96], [40, 590], [660, 590], [1280, 590]], PW = 600, PH = 460, IH = PH - 72;
  const C = { bg: '#0c0f15', panel: '#141922', line: '#2a3242', text: '#e8edf5', dim: '#8792a6', cyan: '#59d8ff', pink: '#ff6bb5', amber: '#ffc25c', green: '#7dffa8', violet: '#b49bff', red: '#ff7a6b' };
  const UI = (w, px) => `${w} ${px}px "Segoe UI", Arial, sans-serif`;
  const SEG = 'motion_demo_r2';

  // ---- poses (local frame → pose); the probes call the same functions
  // type.chars: a name chain, each word arriving by one swap and leaving by the next; and one T3.mv.swap
  const W0 = 'MODEL ONE', W1 = 'MODEL ONE MAX', W2 = 'MODEL TWO';
  const chain = (lf) => [
    [W0, T3.mv.chars(lf, W0, { at: 8, out: { at: 50, hold: W1 } })],
    [W1, T3.mv.chars(lf, W1, { at: 50, hold: W0, out: { at: 90, hold: W2 } })],
    [W2, T3.mv.chars(lf, W2, { at: 90, hold: W1, out: { at: 128 } })],
  ];
  const round = (lf) => T3.mv.swap(lf, 'ROUND 1', 'ROUND 2', { at: 70 });
  // type.roll: each row rolls for the latest change that has begun
  const ROWS = [
    { label: 'SCORE', steps: [[10, null, '87.4'], [60, '87.4', '91.2']] },
    { label: 'LATENCY', steps: [[14, null, '1.80 s'], [100, '1.80 s', '0.95 s']] },
    { label: 'CHANGE', steps: [[18, null, '-4.2%'], [60, '-4.2%', '3.1%']] },
    { label: 'RELEASE', steps: [[22, null, '2025.08.07'], [100, '2025.08.07', '—']] },
  ];
  const rowRoll = (row, lf) => {
    let s = row.steps[0];
    for (const st of row.steps) if (st[0] <= lf) s = st;
    return T3.mv.roll(lf, s[1] == null ? { at: s[0], to: s[2] } : { at: s[0], from: s[1], to: s[2] });
  };
  const rowPose = (i, lf) => T3.mv.rise(lf, { at: ROWS[i].steps[0][0] - 2, out: { at: 132 + i } });
  // her shot: placeholder layers drawn in init; the rig, the camera and the eye events
  const RIG = { root: [[792, 470], [838, 372], [960, 322], [1082, 372], [1128, 470]], fan: [960, 470] };
  const HAIR_BOX = [600, 290, 1320, 1010];
  const camAt = (lf) => T3.her.cam(lf, 4, 150);
  const GAZE = [{ gaze: 36, dur: 3 }, { glance: 96, to: 0 }], BLINK = [{ blink: 64 }, { blink: 120 }];
  const MOTES = { seed: 5, n: 12, span: [0, LEN] };
  // fx.shutter: one ball passing right, then left, then right again, on house curves
  const passX = (lf) => 70 + 460 * (EZ.at(lf, 12, 12, 'snap') - EZ.at(lf, 60, 10, 'expoIn') + EZ.at(lf, 90, 12, 'snap') - EZ.at(lf, 130, 10, 'expoIn'));
  // fx.radial, trans.tail, fx.shake: cut A → B at 48 and B → A at 96, two hits
  const CUT1 = 48, CUT2 = 96, HITS = [72, 120];
  const shakeAt = (lf) => HITS.map((h) => T3.shake(lf, h, { amp: 14 })).reduce((a, s) => ({ x: a.x + s.x, y: a.y + s.y, r: a.r + s.r }), { x: 0, y: 0, r: 0 });
  // time.twos: the same path on the smooth clock and on twos and threes, runs restarting at 8 and 76
  const swing = (fr) => EZ.at(fr, 8, 60, 'sine') - EZ.at(fr, 76, 60, 'sine');
  const RUNS = [8, 76];

  T3.motionProbe('demo2.chars', F0 + 6, F0 + 30, (f) => { const p = chain(f - F0)[0][1][0]; return { y: p.y, o: p.o }; }, { kind: 'arrive', seg: SEG });
  T3.motionProbe('demo2.cam', F0, F0 + LEN, (f) => { const c = camAt(f - F0); return { x: c.x, s: c.s }; }, { kind: 'camera', seg: SEG });
  T3.motionProbe('demo2.pass', F0 + 8, F0 + 40, (f) => ({ x: passX(f - F0) }), { kind: 'arrive', seg: SEG });
  T3.motionProbe('demo2.shake', F0 + 70, F0 + 82, (f) => shakeAt(f - F0), { kind: 'other', seg: SEG });

  // ---- placeholder art (drawn once, no files): a plate with three eye states, a soft-alpha hair layer
  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  function drawPlate(c, eyes) {
    const x = c.getContext('2d'), TAU = Math.PI * 2;
    const bg = x.createLinearGradient(0, 0, 0, 1080); bg.addColorStop(0, '#1d2340'); bg.addColorStop(1, '#3a2a35');
    x.fillStyle = bg; x.fillRect(0, 0, 1920, 1080);
    x.fillStyle = 'rgba(255,214,160,0.10)'; x.beginPath(); x.moveTo(1300, 0); x.lineTo(1700, 0); x.lineTo(1500, 1080); x.lineTo(1100, 1080); x.fill();
    x.fillStyle = '#2b3550'; x.beginPath(); x.ellipse(960, 1180, 560, 330, 0, 0, TAU); x.fill();
    x.fillStyle = '#e9c6b0'; x.fillRect(910, 700, 100, 160); x.beginPath(); x.ellipse(960, 540, 165, 205, 0, 0, TAU); x.fill();
    x.strokeStyle = '#a8645a'; x.lineWidth = 5; x.beginPath(); x.arc(960, 640, 26, 0.2 * Math.PI, 0.8 * Math.PI); x.stroke();
    for (const ex of [893, 1027]) {
      if (eyes === 'closed') { x.strokeStyle = '#3a2430'; x.lineWidth = 6; x.beginPath(); x.arc(ex, 528, 32, 0.18 * Math.PI, 0.82 * Math.PI); x.stroke(); continue; }
      const dx = eyes === 'up' ? 7 : 0, dy = eyes === 'up' ? -7 : 0;
      x.fillStyle = '#fbf7f2'; x.beginPath(); x.ellipse(ex, 545, 36, 19, 0, 0, TAU); x.fill();
      x.fillStyle = '#4a6fa5'; x.beginPath(); x.arc(ex + dx, 545 + dy, 14, 0, TAU); x.fill();
      x.fillStyle = '#10131c'; x.beginPath(); x.arc(ex + dx, 545 + dy, 6.5, 0, TAU); x.fill();
      x.fillStyle = '#ffffff'; x.beginPath(); x.arc(ex + dx + 5, 540 + dy, 3.5, 0, TAU); x.fill();
      x.strokeStyle = '#3a2430'; x.lineWidth = 4; x.beginPath(); x.ellipse(ex, 545, 37, 20, 0, Math.PI * 1.05, Math.PI * 1.95); x.stroke();
    }
  }
  function drawHair(c) {
    const x = c.getContext('2d');
    x.fillStyle = 'rgba(52,36,70,0.96)'; x.beginPath(); x.ellipse(960, 430, 190, 130, 0, Math.PI, Math.PI * 2); x.fill();
    x.lineCap = 'round';
    for (let i = 0; i < 46; i++) {
      const u = i / 45, side = u < 0.5 ? -1 : 1, a = Math.abs(u - 0.5) * 2;   // a: 0 at the parting, 1 at the temples
      const rx = 960 + side * (40 + 150 * a), ry = 330 + 120 * a * a;
      const tx = 960 + side * (200 + 70 * a + 18 * ((i * 7) % 5)), ty = 820 + 30 * ((i * 3) % 4);
      const gr = x.createLinearGradient(rx, ry, tx, ty);
      gr.addColorStop(0, 'rgba(52,36,70,0.95)'); gr.addColorStop(0.7, 'rgba(70,48,92,0.75)'); gr.addColorStop(1, 'rgba(90,64,118,0)');
      x.strokeStyle = gr; x.lineWidth = 14 + 6 * ((i * 5) % 3);
      x.beginPath(); x.moveTo(rx, ry); x.bezierCurveTo(rx + side * 120, ry + 40, tx - side * 10, ty - 260, tx, ty); x.stroke();
    }
  }
  function ball(c, x, y, col) { c.fillStyle = col; c.beginPath(); c.arc(x, y, 28, 0, Math.PI * 2); c.fill(); c.fillStyle = '#0c0f15'; c.fillRect(x - 4, y - 28, 8, 56); }
  function scene(c, lf) {                    // the cut panel's two shots; A pushes in toward the cut, B carries the push
    c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.globalCompositeOperation = 'source-over';
    const B = lf >= CUT1 && lf < CUT2, cx = PW / 2, cy = IH / 2;
    const s = lf < CUT1 ? 1 + 0.3 * EZ.at(lf, 24, 24, 'expoIn') : B ? T3.blur.push(lf - CUT1) : 1;
    c.fillStyle = B ? '#2a1a12' : '#0f1a26'; c.fillRect(0, 0, PW, IH);
    c.setTransform(s, 0, 0, s, cx - s * cx, cy - s * cy);
    if (B) {
      for (let r = 0; r < 4; r++) for (let q = 0; q < 6; q++) { c.fillStyle = (r + q) % 2 ? C.amber : C.red; c.fillRect(60 + q * 82, 50 + r * 76, 70, 64); }
    } else {
      c.lineWidth = 10; [150, 110, 70, 30].forEach((r, i) => { c.strokeStyle = i % 2 ? C.violet : C.cyan; c.beginPath(); c.arc(cx, cy, r, 0, Math.PI * 2); c.stroke(); });
    }
    c.setTransform(1, 0, 0, 1, 0, 0); c.fillStyle = C.text; c.font = UI(700, 20); c.fillText(B ? 'SHOT B' : 'SHOT A', 16, IH - 16);
  }

  let cv, g, shot, plate, plateUp, plateShut, hair, pc, pcB, pcA, rowEls = [];
  function panel(n, id, note) {
    const [x, y] = P[n];
    g.fillStyle = C.panel; g.fillRect(x, y, PW, PH);
    g.strokeStyle = C.line; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, PW - 1, PH - 1);
    g.fillStyle = C.cyan; g.font = UI(700, 24); g.textBaseline = 'alphabetic'; g.fillText(id, x + 20, y + 38);
    g.fillStyle = C.dim; g.font = UI(400, 16); g.fillText(note, x + 20, y + 62);
  }
  function word(chars, poses, x0, y0, px, col) {         // x measured on the whole word, so its spacing holds
    g.font = UI(800, px); g.fillStyle = col;
    for (let i = 0; i < chars.length; i++) {
      const p = poses[i];
      if (!(p.o > 0.003)) continue;
      g.save(); g.globalAlpha = Math.min(1, p.o); g.filter = p.blur > 0.05 ? `blur(${p.blur.toFixed(2)}px)` : 'none';
      g.translate(x0 + g.measureText(chars.slice(0, i).join('')).width + p.x, y0 + p.y); g.scale(p.s, p.s); g.fillText(chars[i], 0, 0); g.restore();
    }
  }

  T3.register({
    id: SEG, start: F0 / FPS, end: (F0 + LEN) / FPS, z: 0,
    init(layer) {
      cv = T3.el('canvas', { position: 'absolute', left: 0, top: 0, width: '1920px', height: '1080px' }, layer); cv.width = 1920; cv.height = 1080; g = cv.getContext('2d');
      shot = mk(1920, 1080); plate = mk(1920, 1080); plateUp = mk(1920, 1080); plateShut = mk(1920, 1080); hair = mk(1920, 1080);
      drawPlate(plate, 'open'); drawPlate(plateUp, 'up'); drawPlate(plateShut, 'closed'); drawHair(hair);
      pc = mk(PW, IH); pcB = mk(PW, IH); pcA = mk(PW, IH);
      const box = T3.el('div', { position: 'absolute', left: P[1][0] + 'px', top: P[1][1] + 72 + 'px', width: PW + 'px', height: IH + 'px', overflow: 'hidden' }, layer);
      rowEls = ROWS.map((r, i) => {
        const row = T3.el('div', { position: 'absolute', left: '40px', top: 30 + i * 84 + 'px', width: '520px', height: '60px', visibility: 'hidden' }, box);
        T3.el('div', { position: 'absolute', left: 0, top: '16px', font: UI(600, 22), color: C.dim, letterSpacing: '2px' }, row, r.label);
        const v = T3.el('div', { position: 'absolute', right: 0, top: 0, font: UI(700, 44), color: C.text, fontVariantNumeric: 'tabular-nums', textAlign: 'right', whiteSpace: 'nowrap' }, row, '');
        return { row, v, text: null };
      });
    },
    render(t) {
      const f = Math.round(t * FPS), lf = f - F0;
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.filter = 'none'; g.fillStyle = C.bg; g.fillRect(0, 0, 1920, 1080);
      g.fillStyle = C.text; g.font = UI(700, 30); g.fillText('lib/motion · page 2 · release R2 · placeholder art, no project files', 40, 58);
      g.fillStyle = C.dim; g.font = UI(400, 22); g.fillText(`frame ${f} / ${3 * LEN}   ·   24 fps   ·   assets/examples/motion`, 1290, 58);

      // 1 · type.chars: the chain and one swap
      panel(0, 'type.chars', 'in 1 f a letter; the shared prefix holds (T3.mv.chars, T3.mv.swap)');
      { const [x, y] = P[0];
        for (const [w, poses] of chain(lf)) word([...w], poses, x + 40, y + 200, 52, C.text);
        const r = round(lf);
        word([...'ROUND 1'], r.prev, x + 40, y + 330, 40, C.amber); word([...'ROUND 2'], r.next, x + 40, y + 330, 40, C.amber);
        g.fillStyle = C.dim; g.font = UI(400, 15); g.fillText('chain: swaps at 50 and 90, plain exit at 128 · swap: at 70', x + 40, y + PH - 24); }

      // 2 · type.roll: DOM rows with tabular digits
      panel(1, 'type.roll', 'quad-out onto the value; a word change fades 3 f out, 4 f in');
      rowEls.forEach((e, i) => {
        const ok = T3.mv.css(e.row, rowPose(i, lf)), r = rowRoll(ROWS[i], lf);
        if (ok && e.text !== r.text) { e.v.textContent = r.text; e.text = r.text; }
        e.v.style.opacity = r.o;
      });

      // 3 · her shot: plate and eye edits under the camera, the hair through the two-pass warp, the motes
      panel(2, 'her.wave · her.eyes · her.camera · her.motes', 'drawn placeholder layers; wave at gain 3 to read at this size');
      { const x = shot.getContext('2d'), c = camAt(lf);
        x.setTransform(1, 0, 0, 1, 0, 0); x.globalAlpha = 1; x.globalCompositeOperation = 'source-over'; x.fillStyle = '#000'; x.fillRect(0, 0, 1920, 1080);
        x.setTransform(...T3.her.cam.matrix(c)); x.drawImage(plate, 0, 0);
        const up = T3.her.eyes(lf, GAZE), shut = T3.her.eyes(lf, BLINK);
        if (up > 0) { x.globalAlpha = up; x.drawImage(plateUp, 0, 0); }
        if (shut > 0) { x.globalAlpha = shut; x.drawImage(plateShut, 0, 0); }
        x.globalAlpha = 1; x.setTransform(1, 0, 0, 1, 0, 0);
        T3.her.warp2(x, hair, { box: HAIR_BOX, cols: 24, rows: 22, cam: c }, T3.her.wave(RIG, lf, { gain: 3 }));
        T3.her.motes(x, lf, Object.assign({ cam: c }, MOTES));
        const [px, py] = P[2]; g.drawImage(shot, px + 1, py + 72 + (IH - 337.5) / 2, PW - 2, 337.5);
        g.fillStyle = C.dim; g.font = UI(400, 15); g.fillText(`eye edits: gaze ${up.toFixed(2)} · closed ${shut.toFixed(2)} · camera ×${(c.s / 1.02).toFixed(4)}`, px + 20, py + PH - 12); }

      // 4 · fx.shutter: no blur, 180° (5 samples about f), 360° (10 samples ending on f)
      panel(3, 'fx.shutter', 'lanes: none · 180° 5 samples · 360° 10 samples, trailing');
      { const c = pc.getContext('2d'), moving = Math.abs(passX(lf + 0.5) - passX(lf - 0.5)) > 0.25;
        c.setTransform(1, 0, 0, 1, 0, 0); c.globalAlpha = 1; c.clearRect(0, 0, PW, IH);
        ball(c, passX(lf), 70, C.cyan);
        T3.blur.shutter(c, lf, (s, fs) => ball(s, passX(fs), 190, C.pink), { samples: moving ? 5 : 1 });
        T3.blur.shutter(c, lf, (s, fs) => ball(s, passX(fs), 310, C.amber), { shutter: 360, samples: moving ? 10 : 1 });
        const [x, y] = P[3]; g.drawImage(pc, x, y + 72); }

      // 5 · fx.radial + trans.tail + fx.shake: a cut, its push blur and carried-over picture, then two hits
      panel(4, 'fx.radial · trans.tail · fx.shake', 'cuts at 48 and 96: radial blur, afterimage, afterglow; hits at 72, 120');
      { const c = pcB.getContext('2d');
        scene(c, lf);
        if (lf >= CUT1 && lf < CUT2) {
          T3.blur.radial(c, null, { cx: PW / 2, cy: IH / 2, k: lf - CUT1 });
          const a = T3.tail(lf, CUT1, 'afterimage');
          if (a > 0) { scene(pcA.getContext('2d'), CUT1 - 1); c.globalAlpha = a; c.drawImage(pcA, 0, 0); c.globalAlpha = 1; }
        }
        if (lf >= CUT2) {
          const a = T3.tail(lf, CUT2, 'afterglow');
          if (a > 0) { const gl = c.createRadialGradient(PW / 2, IH / 2, 0, PW / 2, IH / 2, 220); gl.addColorStop(0, `rgba(255,214,160,${a})`); gl.addColorStop(1, 'rgba(255,214,160,0)'); c.globalCompositeOperation = 'screen'; c.fillStyle = gl; c.fillRect(0, 0, PW, IH); c.globalCompositeOperation = 'source-over'; }
        }
        const [x, y] = P[4], sh = shakeAt(lf);
        g.save(); g.beginPath(); g.rect(x + 1, y + 72, PW - 2, IH - 1); g.clip();
        g.translate(x + PW / 2 + sh.x, y + 72 + IH / 2 + sh.y); g.rotate(sh.r * Math.PI / 180); g.drawImage(pcB, -PW / 2, -IH / 2); g.restore(); }

      // 6 · time.twos + time.relief
      panel(5, 'time.twos · time.relief', 'one path on 1s, 2s, 3s · a sine-keyed strip played back even');
      { const [x0, y0] = P[5], L = x0 + 50, Wd = PW - 100;
        const dots = [[lf, '1s', C.cyan], [T3.twos(lf, RUNS), '2s', C.pink], [T3.twos(lf, RUNS, { n: 3 }), '3s', C.amber]];
        dots.forEach(([fr, nm, col], i) => {
          const yy = y0 + 110 + i * 50;
          g.strokeStyle = C.line; g.beginPath(); g.moveTo(L, yy); g.lineTo(L + Wd, yy); g.stroke();
          g.fillStyle = col; g.beginPath(); g.arc(L + swing(fr) * Wd, yy, 12, 0, Math.PI * 2); g.fill();
          g.fillStyle = C.dim; g.font = UI(600, 15); g.fillText(nm, x0 + 16, yy + 5);
        });
        const n = 24, s = EZ.at(lf, 0, LEN - 1, 'sine'), even = T3.relX(s, n), keyed = s * (n - 1), cw = Wd / n;
        [[even, 'relX', 300], [keyed, 'keys', 360]].forEach(([ix, nm, yy]) => {
          const i0 = Math.floor(ix), fr = ix - i0;
          for (let i = 0; i < n; i++) {
            const lit = i === i0 ? 1 - fr : i === i0 + 1 ? fr : 0;
            g.fillStyle = C.line; g.fillRect(L + i * cw + 1, y0 + yy, cw - 2, 34);
            if (lit > 0) { g.globalAlpha = lit; g.fillStyle = C.green; g.fillRect(L + i * cw + 1, y0 + yy, cw - 2, 34); g.globalAlpha = 1; }
          }
          g.fillStyle = C.dim; g.font = UI(600, 15); g.fillText(nm, x0 + 8, y0 + yy + 22);
        });
        g.fillStyle = C.dim; g.font = UI(400, 15); g.fillText(`s ${s.toFixed(3)} → relX ${even.toFixed(2)} (even) · raw keys ${keyed.toFixed(2)}`, L, y0 + PH - 24); }
    },
  });
})();

// ---- page 4 · release R4a: fx.sheen, fx.grow (strokes + bloom), trans.ink (f 432–575) ------------------------------
(function () {
  const FPS = T3.FPS, F0 = 432, LEN = 144, SEG = 'motion_demo_r4';
  const W = 900, H = 460, IH = H - 72, P = [[40, 96], [980, 96], [40, 590], [980, 590]];
  const C = { bg: '#0c0f15', panel: '#141922', line: '#2a3242', text: '#e8edf5', dim: '#8792a6', cyan: '#59d8ff', pink: '#ff6bb5', amber: '#ffc25c', green: '#7dffa8', violet: '#b49bff', red: '#ff7a6b' };
  const UI = (weight, px) => `${weight} ${px}px "Segoe UI", Arial, sans-serif`;

  const AT_SHEEN = T3.cue('sheen'), DUR_SHEEN = 24;
  const AT_STROKES = T3.cue('strokes'), DUR_STROKES = 64;
  const AT_BLOOM = T3.cue('bloom'), DUR_BLOOM = 56;
  const AT_INK = T3.cue('ink'), DUR_INK = 32;

  const SHEEN_BANDS = [
    { at: 0, w: 1.0, color: '#ffffff', a: 0.72 },
    { at: 0.85, w: 0.45, color: '#7de4ff', a: 0.45 },
  ];
  const SHEEN_OPTS = { at: AT_SHEEN, dur: DUR_SHEEN, angle: -24, width: 150, bands: SHEEN_BANDS, ease: 'snap', key: 'demo4_hero' };

  // Ordered vector strokes for the self-drawing line-art emblem in panel 1 (W × IH = 900 × 388)
  const LINE_STROKES = (() => {
    const out = [], cx = 450, cy = 192;
    const ring = (r, n, a0) => {
      const pts = [];
      for (let i = 0; i <= n; i++) {
        const a = a0 + (i / n) * Math.PI * 2;
        pts.push([+(cx + Math.cos(a) * r).toFixed(1), +(cy + Math.sin(a) * r).toFixed(1)]);
      }
      return pts;
    };
    out.push(ring(138, 48, -Math.PI / 2));
    out.push([[cx - 190, cy], [cx + 190, cy]]);
    out.push([[cx, cy - 160], [cx, cy + 160]]);
    // Compass star & architectural arch lines
    out.push([[cx, cy - 132], [cx + 42, cy - 42], [cx + 132, cy], [cx + 42, cy + 42], [cx, cy + 132], [cx - 42, cy + 42], [cx - 132, cy], [cx - 42, cy - 42], [cx, cy - 132]]);
    out.push(ring(68, 36, Math.PI / 4));
    out.push([[150, 310], [290, 120], [450, 260], [610, 120], [750, 310]]);
    out.push([[130, 336], [770, 336]]);
    return out;
  })();

  const BLOOM_SOURCES = [{ x: 250, y: 170, t: 0 }, { x: 665, y: 235, t: 0.10 }];

  T3.motionProbe('demo4.sheen', AT_SHEEN, AT_SHEEN + DUR_SHEEN, (f) => {
    const s = T3.mv.sheenAt(f, Object.assign({ w: W, h: IH }, SHEEN_OPTS));
    return { x: s.x0, y: s.y0, o: s.on ? 1 : 0 };
  }, { kind: 'other', seg: SEG });
  T3.motionProbe('demo4.grow', AT_STROKES, AT_STROKES + DUR_STROKES, (f) => ({
    x: 840 * T3.EZ.at(f, AT_STROKES, DUR_STROKES, 'snap'), o: 1,
  }), { kind: 'arrive', seg: SEG });
  T3.motionProbe('demo4.ink', AT_INK, AT_INK + DUR_INK, (f) => ({
    x: 840 * T3.EZ.at(f, AT_INK, DUR_INK, 'snap'), o: 1,
  }), { kind: 'transition', seg: SEG });

  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  let cv, g, heroBase, heroWork, linePlate, bloomPlate, grainCv, inkFrom, inkTo, panelWork, strokeField, bloomField;

  function drawHeroBase(c) {
    const x = c.getContext('2d'), TAU = Math.PI * 2;
    x.clearRect(0, 0, W, IH);
    // Stylised bust + cape + geometric halo drawn strictly on transparent background so alpha clipping shows clearly
    x.fillStyle = '#253559';
    x.beginPath(); x.moveTo(270, 372); x.quadraticCurveTo(330, 210, 450, 206); x.quadraticCurveTo(570, 210, 630, 372); x.closePath(); x.fill();
    x.strokeStyle = '#5bc8ff'; x.lineWidth = 6;
    x.beginPath(); x.arc(450, 152, 118, 0, TAU); x.stroke();
    // Hair & silhouette
    x.fillStyle = '#362758';
    x.beginPath(); x.ellipse(450, 156, 92, 102, 0, 0, TAU); x.fill();
    x.beginPath(); x.moveTo(360, 150); x.quadraticCurveTo(332, 290, 310, 355); x.lineTo(392, 340); x.closePath(); x.fill();
    x.beginPath(); x.moveTo(540, 150); x.quadraticCurveTo(568, 290, 590, 355); x.lineTo(508, 340); x.closePath(); x.fill();
    // Face & collar
    x.fillStyle = '#ecc9b4';
    x.fillRect(430, 210, 40, 48);
    x.beginPath(); x.ellipse(450, 160, 62, 74, 0, 0, TAU); x.fill();
    // Visor / Bangs / Emblem
    x.fillStyle = '#ff6bb5';
    x.beginPath(); x.moveTo(382, 146); x.lineTo(518, 132); x.lineTo(510, 168); x.lineTo(390, 178); x.closePath(); x.fill();
    x.fillStyle = '#ffc25c';
    x.beginPath(); x.moveTo(450, 250); x.lineTo(482, 286); x.lineTo(450, 322); x.lineTo(418, 286); x.closePath(); x.fill();
  }

  function drawLineArt(c) {
    const x = c.getContext('2d');
    x.clearRect(0, 0, W, IH);
    x.lineCap = 'round'; x.lineJoin = 'round';
    const cols = [C.cyan, C.amber, C.amber, C.pink, C.green, C.violet, C.text];
    LINE_STROKES.forEach((pts, idx) => {
      x.strokeStyle = cols[idx % cols.length];
      x.lineWidth = idx === 3 ? 5.5 : 4.5;
      x.beginPath();
      pts.forEach((p, j) => (j ? x.lineTo(p[0], p[1]) : x.moveTo(p[0], p[1])));
      x.stroke();
    });
  }

  function drawBloomPlate(c) {
    const x = c.getContext('2d'), TAU = Math.PI * 2;
    const sky = x.createLinearGradient(0, 0, W, IH);
    sky.addColorStop(0, '#ff7a59'); sky.addColorStop(0.52, '#ffb347'); sky.addColorStop(1, '#3b2667');
    x.fillStyle = sky; x.fillRect(0, 0, W, IH);
    x.fillStyle = '#fff3c4'; x.beginPath(); x.arc(280, 130, 58, 0, TAU); x.fill();
    // Layered mountain ridges & water reflection
    x.fillStyle = '#5c346e';
    x.beginPath(); x.moveTo(0, 280); x.lineTo(180, 165); x.lineTo(350, 248); x.lineTo(560, 138); x.lineTo(740, 232); x.lineTo(W, 175); x.lineTo(W, IH); x.lineTo(0, IH); x.closePath(); x.fill();
    x.fillStyle = '#261a3b';
    x.beginPath(); x.moveTo(0, 320); x.lineTo(240, 230); x.lineTo(440, 295); x.lineTo(680, 210); x.lineTo(W, 285); x.lineTo(W, IH); x.lineTo(0, IH); x.closePath(); x.fill();
    x.fillStyle = 'rgba(255, 224, 150, 0.55)';
    for (let i = 0; i < 6; i++) x.fillRect(210 + i * 12, 325 + i * 9, 130 - i * 16, 4);
  }

  function drawGrain(c) {
    // Smooth multi-scale paper-fibre luminance map at full panel resolution (zero blocky fillRect grid)
    const x = c.getContext('2d'), gw = c.width, gh = c.height;
    const img = x.createImageData(gw, gh), d = img.data;
    const h2 = (ix, iy) => {
      let h = (Math.imul(ix, 374761393) + Math.imul(iy, 668265263) + 0x27d4eb2d) | 0;
      h = Math.imul(h ^ (h >>> 15), 0x85ebca6b);
      return ((h ^ (h >>> 13)) >>> 0) / 4294967295;
    };
    const vNoise = (px, py, per) => {
      const gx = px / per, gy = py / per, x0 = Math.floor(gx), y0 = Math.floor(gy);
      const ux = gx - x0, uy = gy - y0;
      const a = h2(x0, y0) + (h2(x0 + 1, y0) - h2(x0, y0)) * ux;
      const b = h2(x0, y0 + 1) + (h2(x0 + 1, y0 + 1) - h2(x0, y0 + 1)) * ux;
      return a + (b - a) * uy;
    };
    for (let r = 0, i = 0; r < gh; r++) {
      for (let q = 0; q < gw; q++, i += 4) {
        const v = Math.round(80 + 96 * (0.62 * vNoise(q, r, 11) + 0.38 * vNoise(q + 31, r + 17, 3.5)));
        d[i] = v; d[i + 1] = v; d[i + 2] = v; d[i + 3] = 255;
      }
    }
    x.putImageData(img, 0, 0);
  }

  function drawInkPlates(a, b) {
    const xa = a.getContext('2d'), xb = b.getContext('2d'), TAU = Math.PI * 2;
    // Plate A: cool blueprint dusk city
    const ga = xa.createLinearGradient(0, 0, 0, IH);
    ga.addColorStop(0, '#10253e'); ga.addColorStop(1, '#1d4d6b');
    xa.fillStyle = ga; xa.fillRect(0, 0, W, IH);
    xa.strokeStyle = 'rgba(120, 215, 255, 0.22)'; xa.lineWidth = 1;
    for (let gx = 60; gx < W; gx += 60) { xa.beginPath(); xa.moveTo(gx, 0); xa.lineTo(gx, IH); xa.stroke(); }
    for (let i = 0; i < 9; i++) {
      const bw = 68, bx = 55 + i * 92, bh = 110 + ((i * 53) % 150);
      xa.fillStyle = '#0a1829'; xa.fillRect(bx, IH - bh, bw, bh);
      xa.fillStyle = '#59d8ff';
      for (let wy = IH - bh + 18; wy < IH - 20; wy += 26) xa.fillRect(bx + 14, wy, 14, 10);
    }
    xa.fillStyle = '#bfefff'; xa.font = UI(800, 28); xa.fillText('PLATE A · BLUEPRINT DUSK', 32, 52);

    // Plate B: warm vermilion & gold courtyard
    const gb = xb.createLinearGradient(0, 0, W, IH);
    gb.addColorStop(0, '#4a1228'); gb.addColorStop(0.6, '#b8334a'); gb.addColorStop(1, '#f29f4b');
    xb.fillStyle = gb; xb.fillRect(0, 0, W, IH);
    xb.fillStyle = '#ffe29a'; xb.beginPath(); xb.arc(690, 125, 74, 0, TAU); xb.fill();
    for (let i = 0; i < 4; i++) {
      const lx = 150 + i * 190, ly = 110 + (i % 2) * 35;
      xb.strokeStyle = '#ffd27a'; xb.lineWidth = 3; xb.beginPath(); xb.moveTo(lx, 0); xb.lineTo(lx, ly - 26); xb.stroke();
      xb.fillStyle = '#ff5744'; xb.beginPath(); xb.ellipse(lx, ly, 30, 38, 0, 0, TAU); xb.fill();
      xb.fillStyle = '#fff4c2'; xb.beginPath(); xb.ellipse(lx, ly, 12, 22, 0, 0, TAU); xb.fill();
    }
    xb.fillStyle = '#240b15'; xb.fillRect(0, IH - 64, W, 64);
    xb.fillStyle = '#fff3d6'; xb.font = UI(800, 28); xb.fillText('PLATE B · LANTERN COURT', 32, 52);
  }

  const panel = (i, id, note) => {
    const [x, y] = P[i];
    g.fillStyle = C.panel; g.fillRect(x, y, W, H);
    g.strokeStyle = C.line; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, W - 1, H - 1);
    g.fillStyle = C.cyan; g.font = UI(700, 24); g.textBaseline = 'alphabetic'; g.fillText(id, x + 22, y + 38);
    g.fillStyle = C.dim; g.font = UI(400, 15); g.fillText(note, x + 22, y + 62);
  };

  T3.register({
    id: SEG, start: F0 / FPS, end: (F0 + LEN) / FPS, z: 0,
    init(layer) {
      cv = T3.el('canvas', { position: 'absolute', left: 0, top: 0, width: '1920px', height: '1080px' }, layer);
      cv.width = 1920; cv.height = 1080; g = cv.getContext('2d');
      heroBase = mk(W, IH); heroWork = mk(W, IH);
      linePlate = mk(W, IH); bloomPlate = mk(W, IH); grainCv = mk(W, IH);
      inkFrom = mk(W, IH); inkTo = mk(W, IH); panelWork = mk(W, IH);
      drawHeroBase(heroBase); drawLineArt(linePlate); drawBloomPlate(bloomPlate);
      drawGrain(grainCv); drawInkPlates(inkFrom, inkTo);
      strokeField = T3.mv.field.strokes(W, IH, LINE_STROKES, { width: 10, gap: 0.025 });
      bloomField = T3.mv.field.bloom(W, IH, { sources: BLOOM_SOURCES, reach: 0.55, speed: 0.9, slow: 0.35, wobble: 0.36, scale: 110, seed: 7 });
    },
    render(t) {
      const f = Math.round(t * FPS);
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      g.fillStyle = C.bg; g.fillRect(0, 0, 1920, 1080);
      g.fillStyle = C.text; g.font = UI(700, 30); g.fillText('lib/motion · page 4 · release R4 · reveals & ink dissolve', 40, 58);
      g.fillStyle = C.dim; g.font = UI(400, 22); g.fillText(`frame ${f} / 720   ·   ${FPS} fps   ·   assets/examples/motion`, 1290, 58);

      // 0 · fx.sheen: placeholder hero figure on her own canvas -> sheen clipped strictly to her alpha
      panel(0, 'fx.sheen', `cue sheen=${AT_SHEEN}f / dur ${DUR_SHEEN}f · 2 soft bands at −24°, clipped strictly to hero alpha`);
      {
        const [px, py] = P[0], hc = heroWork.getContext('2d');
        // Subtle checkerboard in the panel background proves transparent hero pixels never catch the sheen
        for (let r = 0; r < IH; r += 28) for (let q = 0; q < W; q += 28) {
          if (((r + q) / 28) % 2 === 0) { g.fillStyle = '#181e2a'; g.fillRect(px + q, py + 72 + r, Math.min(28, W - q), Math.min(28, IH - r)); }
        }
        hc.clearRect(0, 0, W, IH);
        hc.drawImage(heroBase, 0, 0);
        T3.mv.sheen(hc, f, SHEEN_OPTS);
        g.drawImage(heroWork, px, py + 72);
        const st = T3.mv.sheenAt(f, Object.assign({ w: W, h: IH }, SHEEN_OPTS));
        g.fillStyle = C.dim; g.font = UI(400, 14);
        g.fillText(`sheenAt: on=${st.on} · p=${st.p.toFixed(3)} · one sweep on the hero`, px + 22, py + H - 16);
      }

      // 1 · fx.grow (field.strokes + reveal): line-art emblem drawing itself stroke after stroke
      panel(1, 'fx.grow · field.strokes', `cue strokes=${AT_STROKES}f / dur ${DUR_STROKES}f · ${LINE_STROKES.length} strokes by arc length, gap 0.025`);
      {
        const [px, py] = P[1], wc = panelWork.getContext('2d');
        wc.clearRect(0, 0, W, IH);
        T3.mv.reveal(wc, f, { field: strokeField, src: linePlate, at: AT_STROKES, dur: DUR_STROKES, soft: 0.03, edge: { w: 0.04, color: '#ffffff', a: 0.25 } });
        g.drawImage(panelWork, px, py + 72);
      }

      // 2 · fx.grow (field.bloom + reveal): colour plate soaking out of two points with cauliflower front & grain
      panel(2, 'fx.grow · field.bloom', `cue bloom=${AT_BLOOM}f / dur ${DUR_BLOOM}f · 2 sources, fractal wobble 0.36, damp waterline`);
      {
        const [px, py] = P[2], wc = panelWork.getContext('2d');
        g.fillStyle = '#1b1d26'; g.fillRect(px + 1, py + 72, W - 2, IH - 1);
        wc.clearRect(0, 0, W, IH);
        T3.mv.reveal(wc, f, { field: bloomField, src: bloomPlate, at: AT_BLOOM, dur: DUR_BLOOM, soft: 0.045, edge: { w: 0.06, color: '#12081c', a: 0.55 }, grain: grainCv });
        g.drawImage(panelWork, px, py + 72);
        for (const s of BLOOM_SOURCES) {
          g.strokeStyle = 'rgba(255,255,255,0.45)'; g.beginPath(); g.arc(px + s.x, py + 72 + s.y, 6, 0, Math.PI * 2); g.stroke();
        }
      }

      // 3 · trans.ink: ink blot dissolve from Plate A to Plate B
      panel(3, 'trans.ink', `cue ink=${AT_INK}f / dur ${DUR_INK}f · 3 seeded blots at thirds, 6 px waterline`);
      {
        const [px, py] = P[3], wc = panelWork.getContext('2d');
        wc.clearRect(0, 0, W, IH);
        T3.mv.ink(wc, f, { at: AT_INK, dur: DUR_INK, from: inkFrom, to: inkTo, blots: 'auto', seed: 11, waterline: { w: 7, color: '#0b0b10', a: 0.72 }, feather: 4 });
        g.drawImage(panelWork, px, py + 72);
      }
    },
  });
})();

// ---- page 5 · release R4b: type.write, type.neon (tube + bulbs), type.flap, move.track (f 576–719) ------------------
(function () {
  const FPS = T3.FPS, F0 = 576, LEN = 144, SEG = 'motion_demo_r5';
  const W = 900, H = 460, IH = H - 72, P = [[40, 96], [980, 96], [40, 590], [980, 590]];
  const C = { bg: '#0c0f15', panel: '#141922', line: '#2a3242', text: '#e8edf5', dim: '#8792a6', cyan: '#59d8ff', pink: '#ff6bb5', amber: '#ffc25c', green: '#7dffa8', violet: '#b49bff', red: '#ff7a6b' };
  const UI = (weight, px) => `${weight} ${px}px "Segoe UI", Arial, sans-serif`;

  const AT_WRITE = T3.cue('write'), DUR_WRITE = 72;
  const AT_NEON = T3.cue('neon'), AT_BULBS = T3.cue('bulbs');
  const AT_FLAP1 = T3.cue('flap1'), AT_FLAP2 = T3.cue('flap2');
  const AT_TRACK = T3.cue('track0');

  const TRACK_KEYS = [
    { f: AT_TRACK, x: 90, y: 300, s: 0.85, o: 1 },
    { f: AT_TRACK + 28, x: 270, y: 120, s: 1.15, o: 1 },
    { f: AT_TRACK + 56, x: 470, y: 120, s: 1.15, o: 1 },
    { f: AT_TRACK + 84, x: 660, y: 285, s: 0.95, o: 1 },
    { f: AT_TRACK + 112, x: 810, y: 155, s: 1.05, o: 1 },
  ];

  // Load demo_glyphs.json + bundled LXGW Marker Gothic font asynchronously when running in a browser;
  // if missing (or in Node harness), falls back cleanly without blocking boot.
  let glyphData = null;
  let glyphFontFamily = '"LXGW Marker Gothic", "Microsoft YaHei", sans-serif';
  if (typeof XMLHttpRequest !== 'undefined' && typeof T3.hold === 'function') {
    T3.hold(new Promise((resolve) => {
      const doneFont = () => {
        if (typeof FontFace !== 'undefined' && typeof document !== 'undefined' && document.fonts) {
          const ff = new FontFace('DemoMarkerGothic', 'url("../../fonts/lxgw-marker-gothic/LXGWMarkerGothic-Regular.ttf")');
          ff.load().then((loaded) => { document.fonts.add(loaded); glyphFontFamily = '"DemoMarkerGothic", "LXGW Marker Gothic", sans-serif'; resolve(); }).catch(() => resolve());
        } else {
          resolve();
        }
      };
      try {
        const xhr = new XMLHttpRequest();
        xhr.open('GET', 'demo_glyphs.json', true);
        xhr.onload = () => {
          if (xhr.status === 200 || (xhr.status === 0 && xhr.responseText)) {
            try { glyphData = JSON.parse(xhr.responseText); } catch {}
          }
          doneFont();
        };
        xhr.onerror = () => doneFont();
        xhr.send();
      } catch {
        doneFont();
      }
    }));
  }

  const flapOptsFor = (f) => (f < AT_FLAP2
    ? { at: AT_FLAP1, from: '0428', to: '1984', dur: 10, stagger: 3, flips: 'direct' }
    : { at: AT_FLAP2, from: '1984', to: '2026', dur: 6, stagger: 2, flips: 'cycle', charset: '0123456789' });

  T3.motionProbe('demo5.write', AT_WRITE, AT_WRITE + DUR_WRITE, (f) => ({
    x: 760 * T3.EZ.at(f, AT_WRITE, DUR_WRITE, 'sine'), o: 1,
  }), { kind: 'arrive', seg: SEG });
  T3.motionProbe('demo5.flap', AT_FLAP1, AT_FLAP1 + 22, (f) => {
    const tiles = T3.mv.flapAt(f, { at: AT_FLAP1, from: '0428', to: '1984', dur: 10, stagger: 3, flips: 'direct' });
    return { y: tiles[0].squash * 100, o: 1 };
  }, { kind: 'other', seg: SEG });
  T3.motionProbe('demo5.track', AT_TRACK, AT_TRACK + 112, (f) => T3.mv.track(f, { keys: TRACK_KEYS }), { kind: 'camera', seg: SEG });

  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  let cv, g, writeCv;

  const panel = (i, id, note) => {
    const [x, y] = P[i];
    g.fillStyle = C.panel; g.fillRect(x, y, W, H);
    g.strokeStyle = C.line; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, W - 1, H - 1);
    g.fillStyle = C.cyan; g.font = UI(700, 24); g.textBaseline = 'alphabetic'; g.fillText(id, x + 22, y + 38);
    g.fillStyle = C.dim; g.font = UI(400, 15); g.fillText(note, x + 22, y + 62);
  };

  function drawMissingGlyphPlaceholder(px, py) {
    g.strokeStyle = C.amber; g.setLineDash([6, 6]); g.strokeRect(px + 40, py + 115, W - 80, IH - 90); g.setLineDash([]);
    g.fillStyle = C.amber; g.font = UI(700, 24);
    g.fillText('run glyph_skeleton.py to generate demo_glyphs.json', px + 72, py + 235);
    g.fillStyle = C.dim; g.font = '15px Consolas, monospace';
    g.fillText('python -X utf8 scripts/glyph_skeleton.py --font assets/fonts/lxgw-marker-gothic/LXGWMarkerGothic-Regular.ttf ...', px + 72, py + 272);
  }

  T3.register({
    id: SEG, start: F0 / FPS, end: (F0 + LEN) / FPS, z: 0,
    init(layer) {
      cv = T3.el('canvas', { position: 'absolute', left: 0, top: 0, width: '1920px', height: '1080px' }, layer);
      cv.width = 1920; cv.height = 1080; g = cv.getContext('2d');
      writeCv = mk(W, IH);
    },
    render(t) {
      const f = Math.round(t * FPS);
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      g.fillStyle = C.bg; g.fillRect(0, 0, 1920, 1080);
      g.fillStyle = C.text; g.font = UI(700, 30); g.fillText('lib/motion · page 5 · release R4 · stroke lettering, split-flap & track', 40, 58);
      g.fillStyle = C.dim; g.font = UI(400, 22); g.fillText(`frame ${f} / 720   ·   ${FPS} fps   ·   assets/examples/motion`, 1290, 58);

      // 0 · type.write: same word in mask mode (true font) and line mode (centre-line skeleton)
      panel(0, 'type.write', `cue write=${AT_WRITE}f / dur ${DUR_WRITE}f · LXGW Marker Gothic · top: mode "mask" · bottom: mode "line"`);
      {
        const [px, py] = P[0];
        if (!glyphData) {
          drawMissingGlyphPlaceholder(px, py);
        } else {
          const wc = writeCv.getContext('2d');
          wc.clearRect(0, 0, W, IH);
          T3.mv.write(wc, f, {
            data: glyphData, text: '光影 Write', size: 108, x: 56, y: 148,
            at: AT_WRITE, dur: DUR_WRITE, font: `400 108px ${glyphFontFamily}`, color: '#f3f6fc', mode: 'mask',
          });
          T3.mv.write(wc, f, {
            data: glyphData, text: '光影 Write', size: 108, x: 56, y: 312,
            at: AT_WRITE, dur: DUR_WRITE, mode: 'line', nib: 0.065, color: C.cyan,
          });
          g.drawImage(writeCv, px, py + 72);
          const totalEm = T3.mv.strokeLen(glyphData, '光影 Write');
          g.fillStyle = C.dim; g.font = UI(400, 14);
          g.fillText(`mask (real glyph) vs line (skeleton) · total strokeLen = ${totalEm.toFixed(2)} em`, px + 26, py + H - 16);
        }
      }

      // 1 · type.neon: neon tube stutter ignition + marquee bulbs chasing
      panel(1, 'type.neon · tube & bulbs', `cues neon=${AT_NEON}f (stutter, stagger 5f) · bulbs=${AT_BULBS}f (chase 1.6 bulbs/f)`);
      {
        const [px, py] = P[1];
        if (!glyphData) {
          drawMissingGlyphPlaceholder(px, py);
        } else {
          g.save();
          g.beginPath(); g.rect(px + 1, py + 72, W - 2, IH - 34); g.clip();
          T3.mv.tube(g, f, {
            data: glyphData, text: 'NEON 夜', size: 100, x: px + 60, y: py + 214,
            at: AT_NEON, color: '#ff3b6b', core: '#ffffff', width: 0.062, glow: 3.0, ignite: 'stutter', stagger: 5,
          });
          T3.mv.bulbs(g, f, {
            data: glyphData, text: 'STAR 星', size: 98, x: px + 60, y: py + 362,
            at: AT_BULBS, spacing: 0.09, radius: 0.028, color: '#ffd27a', chase: 1.6,
          });
          g.restore();
          g.fillStyle = C.dim; g.font = UI(400, 14);
          g.fillText('top: T3.mv.tube (stutter ignition) · bottom: T3.mv.bulbs (even arc-length chase)', px + 26, py + H - 16);
        }
      }

      // 2 · type.flap: 4-digit split-flap counter changing twice (direct -> cycle)
      panel(2, 'type.flap', `cues flap1=${AT_FLAP1}f (0428 → 1984, direct) · flap2=${AT_FLAP2}f (1984 → 2026, cycle)`);
      {
        const [px, py] = P[2], fo = flapOptsFor(f);
        const tileW = 148, tileH = 196, gap = 18;
        const startX = px + (W - (4 * tileW + 3 * gap)) / 2, startY = py + 148;
        const tiles = T3.mv.flap(g, f, Object.assign({}, fo, {
          x: startX, y: startY, w: tileW, h: tileH, gap,
          font: '700 132px Consolas, "Segoe UI", monospace', color: '#f5f7fb', bg: '#1d2230', seam: 4, radius: 12,
        }));
        g.fillStyle = C.dim; g.font = UI(400, 15);
        g.fillText(`mode: ${fo.flips} · states: ${tiles.map((t) => `${t.top}/${t.bottom}(${t.phase})`).join('  ')}`, px + 26, py + H - 22);
      }

      // 3 · move.track: dot riding Fritsch–Carlson monotone cubic through 5 keys with its trail
      panel(3, 'move.track', `cue track0=${AT_TRACK}f · 5 keys (K2–K3 flat plateau at y=120, zero overshoot, C¹ turns)`);
      {
        const [px, py] = P[3], ox = px, oy = py + 72;
        // Faint full curve preview
        g.strokeStyle = '#283348'; g.lineWidth = 2; g.beginPath();
        for (let s = 0; s <= 112; s += 2) {
          const kp = T3.mv.track(AT_TRACK + s, { keys: TRACK_KEYS });
          if (s === 0) g.moveTo(ox + kp.x, oy + kp.y); else g.lineTo(ox + kp.x, oy + kp.y);
        }
        g.stroke();

        // Key pins K1..K5
        TRACK_KEYS.forEach((k, idx) => {
          g.strokeStyle = C.dim; g.lineWidth = 1.5;
          g.beginPath(); g.arc(ox + k.x, oy + k.y, 9, 0, Math.PI * 2); g.stroke();
          g.fillStyle = C.dim; g.font = UI(600, 14);
          g.fillText(`K${idx + 1} (${k.f}f)`, ox + k.x - 24, oy + k.y - 16);
        });

        // Glowing motion trail behind current frame
        for (let ago = 24; ago >= 1; ago--) {
          const tf = f - ago;
          if (tf < AT_TRACK) continue;
          const tp = T3.mv.track(tf, { keys: TRACK_KEYS });
          g.globalAlpha = 0.03 * (25 - ago);
          g.fillStyle = C.cyan;
          g.beginPath(); g.arc(ox + tp.x, oy + tp.y, 12 * tp.s, 0, Math.PI * 2); g.fill();
        }
        g.globalAlpha = 1;

        const cur = T3.mv.track(f, { keys: TRACK_KEYS });
        g.fillStyle = C.pink;
        g.beginPath(); g.arc(ox + cur.x, oy + cur.y, 16 * cur.s, 0, Math.PI * 2); g.fill();
        g.fillStyle = '#ffffff';
        g.beginPath(); g.arc(ox + cur.x, oy + cur.y, 6 * cur.s, 0, Math.PI * 2); g.fill();
        g.fillStyle = C.dim; g.font = UI(400, 14);
        g.fillText(`pose at f=${f}: x=${cur.x.toFixed(1)} · y=${cur.y.toFixed(1)} · s=${cur.s.toFixed(2)}`, px + 26, py + H - 22);
      }
    },
  });
})();

// ---- page 6 · release R5: trans.brush, fx.swirl, fx.lens-warp, trans.ripple, her.eye-open, type.lyric-box, fx.kaleido (f 720–863) ----
(function () {
  const FPS = T3.FPS, F0 = 720, LEN = 144, SEG = 'motion_demo_p6', TAU = Math.PI * 2;
  const TOP = [[36, 96, 450, 460], [502, 96, 450, 460], [968, 96, 450, 460], [1434, 96, 450, 460]];
  const BOT = [[40, 590, 600, 460], [660, 590, 600, 460], [1280, 590, 600, 460]];
  const P = TOP.concat(BOT);
  const C = { bg: '#0c0f15', panel: '#141922', line: '#2a3242', text: '#e8edf5', dim: '#8792a6', cyan: '#59d8ff', pink: '#ff6bb5', amber: '#ffc25c', green: '#7dffa8' };
  const UI = (weight, px) => `${weight} ${px}px "Segoe UI", Arial, sans-serif`;

  const AT_BRUSH = T3.cue('brush'), DUR_BRUSH = 28, AT_BRUSH2 = 804, DUR_BRUSH2 = 12;
  const AT_VORTEX = T3.cue('vortex'), DUR_VORTEX = 56;
  const AT_RIPPLE = T3.cue('ripple'), DUR_RIPPLE = 18, AT_RIPPLE2 = 816, DUR_RIPPLE2 = 6;
  const AT_EYE = T3.cue('eye'), DUR_EYE = 54, EYE_CREASE = 0.5;
  const AT_LBOX = T3.cue('lbox');
  const AT_KAL = T3.cue('kal');

  const KAL_KEYS = [
    { f: AT_KAL, s: 0.68 },
    { f: AT_KAL + 36, s: 1.12 },
    { f: AT_KAL + 76, s: 1.32 },
    { f: AT_KAL + 108, s: 1.24 },
    { f: AT_KAL + 132, s: 0.92 },
  ];

  const EYE_DEF = [{ cx: 280, cy: 170, w: 236, h: 112, tilt: 0 }];
  const EYE_GLINT = { lead: 26, x: 280, y: 198, r: 8, color: '#dff6ff', a: 0.92 };
  const EYE_LEAK = { color: '#9ee8ff', a: 0.55 };

  const LBOX_LINES = [
    { text: '执子落定乾坤', at: AT_LBOX, end: 766, font: 'a', reveal: 'blur' },
    { text: '一念破开迷局', at: 776, end: 816, font: 'a', reveal: 'blur' },
    { text: '星影の彼方へ', at: 816, end: 860, font: 'b', reveal: 'lightbar' },
  ];
  const LBOX_KEY = [
    { at: F0, ground: 'dark' },
    { at: 776, ground: 'light' },
    { at: 816, ground: 'dark' },
  ];
  const LBOX_HIDE = [[766, 775]];

  // Probes registered on the exact pure state / pose functions used by render()
  T3.motionProbe('demo6.brush', AT_BRUSH, AT_BRUSH + DUR_BRUSH, (f) => {
    const st = T3.mv.brushAt(f, { at: AT_BRUSH, dur: DUR_BRUSH, cover: 0.8, cutAt: 0.5, w: 418, h: 344 });
    return { y: st.coverage * 100, o: st.phase === 'off' ? 0 : 1 };
  }, { kind: 'transition', seg: SEG });

  T3.motionProbe('demo6.vortex', AT_VORTEX, AT_VORTEX + DUR_VORTEX, (f) => {
    const p = T3.EZ.at(f, AT_VORTEX, DUR_VORTEX, 'power2.in');
    return { r: 540 * p, s: 1 - 0.35 * p, o: 1 };
  }, { kind: 'exit', seg: SEG });

  T3.motionProbe('demo6.ripple', AT_RIPPLE, AT_RIPPLE + DUR_RIPPLE, (f) => {
    const p = T3.EZ.at(f, AT_RIPPLE, DUR_RIPPLE, 'sine.inOut');
    return { x: p * 100, o: 1 };
  }, { kind: 'transition', seg: SEG });

  T3.motionProbe('demo6.eye', AT_EYE, AT_EYE + DUR_EYE, (f) => {
    const st = T3.her.eyeOpenAt(f, { at: AT_EYE, dur: DUR_EYE, crease: EYE_CREASE, eyes: EYE_DEF, glint: EYE_GLINT, leak: EYE_LEAK });
    return { y: st.lidY[0], o: st.p };
  }, { kind: 'arrive', seg: SEG });

  T3.motionProbe('demo6.lyric', AT_LBOX, AT_LBOX + 24, (f) => {
    const st = T3.type.lyricBoxAt(f, {
      box: { x: 48, y: 140, w: 504, h: 86 }, size: 32,
      fonts: { a: '600 "Microsoft YaHei", sans-serif', b: '700 Georgia, serif' },
      lines: LBOX_LINES, key: LBOX_KEY, hide: LBOX_HIDE,
      measure: (ch) => (ch.codePointAt(0) > 255 ? 32 : 20),
    });
    return { o: st.chars.length ? st.chars[0].o : 0, y: st.chars.length ? st.chars[0].blur : 0 };
  }, { kind: 'arrive', seg: SEG });

  T3.motionProbe('demo6.kal', AT_KAL, AT_KAL + 132, (f) => {
    const kp = T3.fx.kaleido.pose(f, { keys: KAL_KEYS, at: AT_KAL, dur: 132, rsBase: 170 });
    return { s: kp.rs / 170, x: kp.travel * 300, r: kp.turn, o: 1 };
  }, { kind: 'camera', seg: SEG });

  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  let cv, g;
  let brushLight, brushDark, brushWork;
  let boardChecker, swirlWork, lensLeft, lensRight;
  let ringsPlate, archesPlate, rippleWork;
  let eyeClosed, eyeOpenPlate, eyeWork;
  let kalPanel, kalInst = null;

  function buildPlates() {
    // 0. trans.brush: high-contrast warm paper grid (Plate A) vs deep slate polka dots (Plate B)
    brushLight = mk(418, 340);
    {
      const x = brushLight.getContext('2d');
      x.fillStyle = '#efe8d8'; x.fillRect(0, 0, 418, 340);
      x.strokeStyle = '#b8ab92'; x.lineWidth = 2;
      for (let gx = 24; gx < 418; gx += 34) { x.beginPath(); x.moveTo(gx, 0); x.lineTo(gx, 340); x.stroke(); }
      for (let gy = 22; gy < 340; gy += 34) { x.beginPath(); x.moveTo(0, gy); x.lineTo(418, gy); x.stroke(); }
      x.fillStyle = '#24201a'; x.font = UI(800, 22); x.fillText('PLATE A · LIGHT GRID', 22, 40);
    }
    brushDark = mk(418, 340);
    {
      const x = brushDark.getContext('2d');
      x.fillStyle = '#142234'; x.fillRect(0, 0, 418, 340);
      x.fillStyle = '#59d8ff';
      for (let gy = 28; gy < 340; gy += 42) {
        for (let gx = 28; gx < 418; gx += 42) {
          x.beginPath(); x.arc(gx, gy, 9, 0, TAU); x.fill();
        }
      }
      x.fillStyle = '#ffffff'; x.font = UI(800, 22); x.fillText('PLATE B · CYAN DOTS', 22, 40);
    }
    brushWork = mk(418, 340);

    // 1 & 2. Go-board checkerboard for swirl/vortex & lensWarp
    boardChecker = mk(418, 340);
    {
      const x = boardChecker.getContext('2d');
      const cw = 418 / 10, ch = 340 / 8;
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 10; c++) {
          x.fillStyle = ((r + c) & 1) ? '#dfd3bc' : '#263246';
          x.fillRect(c * cw, r * ch, Math.ceil(cw), Math.ceil(ch));
        }
      }
      x.strokeStyle = '#ffc25c'; x.lineWidth = 4; x.strokeRect(6, 6, 406, 328);
    }
    swirlWork = mk(418, 340);
    lensLeft = mk(198, 290);
    lensRight = mk(198, 290);
    T3.fx.lensWarp(lensLeft.getContext('2d'), boardChecker, { k: 0.35, zoom: 'fit' });
    T3.fx.lensWarp(lensRight.getContext('2d'), boardChecker, { k: 0.70, zoom: 'fit' });

    // 3. trans.ripple: concentric circles grid -> concentric arches
    ringsPlate = mk(418, 340);
    {
      const x = ringsPlate.getContext('2d');
      x.fillStyle = '#102030'; x.fillRect(0, 0, 418, 340);
      x.strokeStyle = '#59d8ff'; x.lineWidth = 3;
      for (let r = 24; r <= 220; r += 26) { x.beginPath(); x.arc(209, 170, r, 0, TAU); x.stroke(); }
      x.strokeStyle = 'rgba(255,255,255,0.18)'; x.lineWidth = 1;
      for (let gx = 30; gx < 418; gx += 40) { x.beginPath(); x.moveTo(gx, 0); x.lineTo(gx, 340); x.stroke(); }
    }
    archesPlate = mk(418, 340);
    {
      const x = archesPlate.getContext('2d');
      x.fillStyle = '#2a1828'; x.fillRect(0, 0, 418, 340);
      x.strokeStyle = '#ffc25c'; x.lineWidth = 5;
      for (let r = 36; r <= 230; r += 32) {
        x.beginPath(); x.arc(209, 290, r, Math.PI, 0); x.stroke();
        x.beginPath(); x.moveTo(209 - r, 290); x.lineTo(209 - r, 336); x.moveTo(209 + r, 290); x.lineTo(209 + r, 336); x.stroke();
      }
    }
    rippleWork = mk(418, 340);

    // 4. her.eye-open: aligned synthetic closed vs open plates (identical brow & skin, eye centre at EYE_DEF.cy=170, closed slit at cy + crease*ry = 198)
    const drawEyeBrowAndSkin = (x) => {
      x.fillStyle = '#dcc2b0'; x.fillRect(0, 0, 560, 340);
      x.strokeStyle = '#5a443c'; x.lineWidth = 5; x.lineCap = 'round';
      x.beginPath(); x.moveTo(155, 88); x.quadraticCurveTo(280, 64, 405, 88); x.stroke();
    };
    eyeClosed = mk(560, 340);
    {
      const x = eyeClosed.getContext('2d');
      drawEyeBrowAndSkin(x);
      // Closed slit pinned at eye corners (162, 170) & (398, 170) with midpoint at cy + crease * ry = 198 (ctrl = 226)
      const yMid0 = 170 + EYE_CREASE * 56;
      x.strokeStyle = '#241816'; x.lineWidth = 4.5; x.lineCap = 'round';
      x.beginPath(); x.moveTo(162, 170); x.quadraticCurveTo(280, 2 * yMid0 - 170, 398, 170); x.stroke();
    }
    eyeOpenPlate = mk(560, 340);
    {
      const x = eyeOpenPlate.getContext('2d');
      drawEyeBrowAndSkin(x);
      // Sclera & iris strictly centred at EYE_DEF (cx=280, cy=170, rx=118, ry=56)
      x.save();
      x.beginPath();
      x.moveTo(162, 170);
      x.quadraticCurveTo(280, 58, 398, 170);
      x.quadraticCurveTo(280, 282, 162, 170);
      x.closePath();
      x.fillStyle = '#f7f9fc'; x.fill();
      x.clip();
      const ig = x.createRadialGradient(280, 170, 8, 280, 170, 50);
      ig.addColorStop(0, '#183858'); ig.addColorStop(0.65, '#3b88b8'); ig.addColorStop(1, '#16283c');
      x.fillStyle = ig; x.beginPath(); x.arc(280, 170, 48, 0, TAU); x.fill();
      x.fillStyle = '#0b0e16'; x.beginPath(); x.arc(280, 170, 21, 0, TAU); x.fill();
      x.fillStyle = '#ffffff'; x.beginPath(); x.arc(264, 154, 9, 0, TAU); x.fill();
      x.beginPath(); x.arc(296, 182, 4.5, 0, TAU); x.fill();
      x.restore();
      // Subtle lower rim + upper socket lash arch matching p=1 upper lid (yMid = 114, ctrl = 58)
      x.strokeStyle = 'rgba(70, 46, 40, 0.45)'; x.lineWidth = 2.2; x.lineCap = 'round';
      x.beginPath(); x.moveTo(162, 170); x.quadraticCurveTo(280, 282, 398, 170); x.stroke();
      x.fillStyle = '#1a1212';
      x.beginPath();
      x.moveTo(162, 168); x.quadraticCurveTo(280, 50, 398, 168);
      x.lineTo(398, 171); x.quadraticCurveTo(280, 62, 162, 171);
      x.closePath(); x.fill();
    }
    eyeWork = mk(560, 340);

    // 6. fx.kaleido: procedural Go-board wood & stones tile (512x512)
    kalPanel = mk(512, 512);
    {
      const x = kalPanel.getContext('2d');
      x.fillStyle = '#cdb892'; x.fillRect(0, 0, 512, 512);
      x.strokeStyle = '#241e18'; x.lineWidth = 4;
      for (let i = 0; i <= 8; i++) {
        const p = i * 64;
        x.beginPath(); x.moveTo(p, 0); x.lineTo(p, 512); x.stroke();
        x.beginPath(); x.moveTo(0, p); x.lineTo(512, p); x.stroke();
      }
      x.strokeStyle = '#4a3c2c'; x.lineWidth = 10; x.strokeRect(5, 5, 502, 502);
      for (let r = 0; r < 8; r++) {
        for (let c = 0; c < 8; c++) {
          if (((r * 5 + c * 3) & 3) === 1) {
            x.fillStyle = ((r + c) & 1) ? '#14151a' : '#f6f4ee';
            x.beginPath(); x.arc(c * 64 + 32, r * 64 + 32, 21, 0, TAU); x.fill();
          }
        }
      }
    }
    if (window.THREE || (window.THREE3 && window.THREE3.THREE)) {
      kalInst = T3.fx.kaleido.create({ panel: kalPanel, size: [568, 340], walls: 8, depth: 1.3, panelsU: 2 });
    }
  }

  function panelBox(idx, id, note) {
    const [x, y, w, h] = P[idx];
    g.fillStyle = C.panel; g.fillRect(x, y, w, h);
    g.strokeStyle = C.line; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    g.fillStyle = C.cyan; g.font = UI(700, 22); g.textBaseline = 'alphabetic'; g.fillText(id, x + 16, y + 36);
    g.fillStyle = C.dim; g.font = UI(400, 13.5); g.fillText(note, x + 16, y + 58);
  }

  T3.register({
    id: SEG, start: F0 / FPS, end: (F0 + LEN) / FPS, z: 0,
    init(layer) {
      cv = T3.el('canvas', { position: 'absolute', left: 0, top: 0, width: '1920px', height: '1080px' }, layer);
      cv.width = 1920; cv.height = 1080; g = cv.getContext('2d');
      buildPlates();
    },
    render(t) {
      const f = Math.round(t * FPS);
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      g.fillStyle = C.bg; g.fillRect(0, 0, 1920, 1080);
      g.fillStyle = C.text; g.font = UI(700, 27); g.fillText('lib/motion · page 6 · release R5 · ink-wash PV devices (warps, brush, lids, lyric-box, kaleido)', 36, 58);
      g.fillStyle = C.dim; g.font = UI(400, 21); g.fillText(`frame ${f} / 864  ·  ${FPS} fps  ·  assets/examples/motion`, 1350, 58);

      // 0 · trans.brush
      panelBox(0, 'trans.brush', 'strokes=6 · angle=−35° · bristle=0.35 · cover=0.80');
      {
        const [px, py] = P[0];
        const bx = brushWork.getContext('2d');
        bx.clearRect(0, 0, 418, 340);
        const secondPass = f >= 796;
        const bOpts = secondPass
          ? { at: AT_BRUSH2, dur: DUR_BRUSH2, from: brushDark, to: brushLight, angle: -35, strokes: 6, bristle: 0.35, cover: 0.8, cutAt: 0.5, seed: 3 }
          : { at: AT_BRUSH, dur: DUR_BRUSH, from: brushLight, to: brushDark, angle: -35, strokes: 6, bristle: 0.35, cover: 0.8, cutAt: 0.5, seed: 1 };
        T3.mv.brush(bx, f, bOpts);
        g.drawImage(brushWork, px + 16, py + 72);
        const st = T3.mv.brushAt(f, Object.assign({ w: 418, h: 340 }, bOpts));
        const peak = T3.mv.brushAt(bOpts.at + bOpts.dur * 0.5, Object.assign({ w: 418, h: 340 }, bOpts));
        g.fillStyle = C.amber; g.font = UI(600, 14);
        g.fillText(`phase=${st.phase} · cov=${(st.coverage * 100).toFixed(1)}% (cut peak ${(peak.coverage * 100).toFixed(1)}%)`, px + 16, py + 440);
      }

      // 1 · fx.swirl / T3.mv.vortex
      panelBox(1, 'fx.swirl · T3.mv.vortex', 'turns=1.5 · shrink=0.35 · ease=power2.in');
      {
        const [px, py] = P[1];
        const sx = swirlWork.getContext('2d');
        sx.clearRect(0, 0, 418, 340);
        T3.mv.vortex(sx, f, { at: AT_VORTEX, dur: DUR_VORTEX, src: boardChecker, turns: 1.5, shrink: 0.35, ease: 'power2.in' });
        g.drawImage(swirlWork, px + 16, py + 72);
        const pV = T3.EZ.at(f, AT_VORTEX, DUR_VORTEX, 'power2.in');
        g.fillStyle = C.dim; g.font = UI(400, 14);
        g.fillText(`angle=${(540 * pV).toFixed(0)}° · zoom=${(1 - 0.35 * pV).toFixed(2)}`, px + 16, py + 440);
      }

      // 2 · fx.lens-warp (k = 0.35 and k = 0.70 side by side)
      panelBox(2, 'fx.lens-warp', 'zoom="fit" · left: k=0.35 · right: k=0.70');
      {
        const [px, py] = P[2];
        g.drawImage(lensLeft, px + 16, py + 84);
        g.drawImage(lensRight, px + 236, py + 84);
        g.fillStyle = C.cyan; g.font = UI(700, 15);
        g.fillText('k = 0.35 (default)', px + 36, py + 402);
        g.fillStyle = C.pink;
        g.fillText('k = 0.70 (strong)', px + 258, py + 402);
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText('corners pinned to source corners, zero border bleed', px + 16, py + 440);
      }

      // 3 · trans.ripple
      panelBox(3, 'trans.ripple', 'λ=36px · amp=14 · speed=2 · rings → arches');
      {
        const [px, py] = P[3];
        const rx = rippleWork.getContext('2d');
        rx.clearRect(0, 0, 418, 340);
        if (f < 808) {
          T3.mv.ripple(rx, f, { at: AT_RIPPLE, dur: DUR_RIPPLE, from: ringsPlate, to: archesPlate, wavelength: 36, amp: 14, speed: 2 });
        } else {
          T3.mv.ripple(rx, f, { at: AT_RIPPLE2, dur: DUR_RIPPLE2, from: archesPlate, to: ringsPlate, wavelength: 36, amp: 14, speed: 2 });
        }
        g.drawImage(rippleWork, px + 16, py + 72);
        g.fillStyle = C.dim; g.font = UI(400, 14);
        g.fillText('cut at midpoint under peak concentric refraction', px + 16, py + 440);
      }

      // 4 · her.eye-open
      panelBox(4, 'her.eye-open', 'crease=0.5 · dur=54f · glint(lead=26f) · leak · moving lash');
      {
        const [px, py] = P[4];
        const ex = eyeWork.getContext('2d');
        ex.clearRect(0, 0, 560, 340);
        const eOpts = {
          at: AT_EYE, dur: DUR_EYE, crease: EYE_CREASE, closed: eyeClosed, open: eyeOpenPlate,
          eyes: EYE_DEF, feather: 3, lash: { w: 6.5, color: '#1a1212', a: 0.90 },
          glint: EYE_GLINT, leak: EYE_LEAK,
        };
        T3.her.eyeOpen(ex, f, eOpts);
        g.drawImage(eyeWork, px + 20, py + 74);
        const es = T3.her.eyeOpenAt(f, eOpts);
        g.fillStyle = C.dim; g.font = UI(400, 14);
        g.fillText(`p=${es.p.toFixed(2)} · lidY=${es.lidY[0].toFixed(1)} · lowY=${es.lowerY[0].toFixed(1)} · lash=${es.lashA.toFixed(2)}`, px + 20, py + 440);
      }

      // 5 · type.lyric-box
      panelBox(5, 'type.lyric-box', 'Go-board box · 2 CN (blur) + 1 JP (lightbar) · key flip & hide');
      {
        const [px, py] = P[5];
        // Subtle backdrop that flips with the shot's key so key-matching & hide window both read clearly
        const stPreview = T3.type.lyricBoxAt(f, {
          box: { x: px + 44, y: py + 196, w: 512, h: 92 }, size: 32,
          fonts: { a: '600 "Microsoft YaHei", sans-serif', b: '700 Georgia, "Microsoft YaHei", serif' },
          lines: LBOX_LINES, key: LBOX_KEY, hide: LBOX_HIDE,
        });
        g.fillStyle = stPreview.ground === 'light' ? '#dcd5c7' : '#18202c';
        g.fillRect(px + 20, py + 76, 560, 336);
        g.strokeStyle = stPreview.ground === 'light' ? 'rgba(0,0,0,0.10)' : 'rgba(255,255,255,0.08)';
        for (let gx = px + 60; gx < px + 560; gx += 48) { g.beginPath(); g.moveTo(gx, py + 76); g.lineTo(gx, py + 412); g.stroke(); }

        const bx = { x: px + 44, y: py + 196, w: 512, h: 92 };
        T3.type.lyricBox(g, f, {
          box: bx, size: 32, tracking: 3,
          fonts: { a: '600 "Microsoft YaHei", sans-serif', b: '700 "Times New Roman", "Microsoft YaHei", serif' },
          lines: LBOX_LINES, key: LBOX_KEY, hide: LBOX_HIDE,
          drawBox(c, { ground }) {
            const dark = ground === 'dark';
            c.fillStyle = dark ? 'rgba(14,16,22,0.92)' : 'rgba(244,239,228,0.94)';
            c.fillRect(bx.x, bx.y, bx.w, bx.h);
            c.strokeStyle = dark ? '#cfc6b4' : '#22201c';
            c.lineWidth = 2;
            c.strokeRect(bx.x + 4, bx.y + 4, bx.w - 8, bx.h - 8);
            // Subtle board lines + two Go stones at the two ends (swapping sides on key flip)
            c.strokeStyle = dark ? 'rgba(255,255,255,0.08)' : 'rgba(0,0,0,0.08)';
            c.lineWidth = 1;
            c.beginPath(); c.moveTo(bx.x + 12, bx.y + bx.h * 0.5); c.lineTo(bx.x + bx.w - 12, bx.y + bx.h * 0.5); c.stroke();
            const rStone = 11, cyS = bx.y + bx.h * 0.5;
            c.fillStyle = dark ? '#f4f1ea' : '#151518';
            c.beginPath(); c.arc(bx.x + 26, cyS, rStone, 0, TAU); c.fill();
            c.strokeStyle = '#555'; c.stroke();
            c.fillStyle = dark ? '#151518' : '#f4f1ea';
            c.beginPath(); c.arc(bx.x + bx.w - 26, cyS, rStone, 0, TAU); c.fill();
            c.strokeStyle = '#888'; c.stroke();
          },
        });
        g.fillStyle = C.dim; g.font = UI(400, 14);
        g.fillText(`visible=${stPreview.visible} · ground=${stPreview.ground} · line=${stPreview.lineIndex >= 0 ? stPreview.lineIndex + 1 : 'none (hide)'}`, px + 20, py + 440);
      }

      // 6 · fx.kaleido
      panelBox(6, 'fx.kaleido', 'sector=90° (2 right-angle mirrors) · walls=8 · panelsU=2');
      {
        const [px, py] = P[6];
        if (!kalInst && (window.THREE || (window.THREE3 && window.THREE3.THREE))) {
          kalInst = T3.fx.kaleido.create({ panel: kalPanel, size: [568, 340], walls: 8, depth: 1.3, panelsU: 2 });
        }
        const kp = T3.fx.kaleido.pose(f, {
          keys: KAL_KEYS, at: AT_KAL, dur: 132, rsBase: 170, cx: 284, cy: 170,
          glide: { travel: 0.45, rollU: 0.22, ease: 'sine' },
          glow: 0.58 + 0.30 * T3.EZ.at(f, AT_KAL + 40, 60, 'sine'),
          cross: 0.15 + 0.55 * T3.EZ.at(f, AT_KAL + 70, 40, 'quintOut'),
        });
        if (kalInst) {
          g.drawImage(kalInst.render(kp), px + 16, py + 74);
        }
        g.fillStyle = C.dim; g.font = UI(400, 14);
        g.fillText(`rs=${kp.rs.toFixed(1)}px · travel=${kp.travel.toFixed(3)} · turn=${kp.turn.toFixed(1)}°`, px + 16, py + 440);
      }
    },
  });
})();

// ---- page 7 · release R6 Batch 1: pure math & 2D motion (f 864–1007) -----------------------------------------------
(function () {
  const FPS = T3.FPS, F0 = 864, LEN = 144, SEG = 'motion_demo_p7', TAU = Math.PI * 2;
  const P = [[40, 96, 600, 460], [660, 96, 600, 460], [1280, 96, 600, 460], [40, 590, 600, 460], [660, 590, 600, 460], [1280, 590, 600, 460]];
  const C = { bg: '#0c0f15', panel: '#141922', line: '#2a3242', text: '#e8edf5', dim: '#8792a6', cyan: '#59d8ff', pink: '#ff6bb5', amber: '#ffc25c', green: '#7dffa8', red: '#d4162b' };
  const UI = (weight, px) => `${weight} ${px}px "Segoe UI", Arial, sans-serif`;

  const AT_FCARD = T3.cue('fcard'), AT_MINV = T3.cue('minv');
  const AT_SCRAM = T3.cue('scram'), AT_FRZ = T3.cue('frz');
  const AT_IK = T3.cue('ik0'), AT_THRD = T3.cue('thrd');
  const AT_PCAM = T3.cue('pcam'), AT_RATCH = T3.cue('ratch');

  function drawGeomTunnel(c, info) {
    c.fillStyle = '#0f131b';
    c.fillRect(0, 0, info.w, info.h);
    c.strokeStyle = '#d4162b';
    c.lineWidth = 3;
    const cx = info.w * 0.5, cy = info.h * 0.5;
    for (let k = 1; k <= 6; k++) {
      const s = (k / 6) * (0.85 + 0.15 * info.progress);
      c.strokeRect(cx - 240 * s, cy - 140 * s, 480 * s, 280 * s);
    }
    c.strokeStyle = '#f2efe8';
    c.lineWidth = 2;
    c.beginPath();
    c.moveTo(0, 0); c.lineTo(info.w, info.h);
    c.moveTo(info.w, 0); c.lineTo(0, info.h);
    c.stroke();
  }

  const FCARD_CARDS = [
    { kind: 'text', text: '十', bg: '#0a0a0c', fg: '#f2efe8', size: 170, rule: true },
    { kind: 'art', draw: drawGeomTunnel, bg: '#141218', fg: '#d4162b' },
    { kind: 'text', text: '十一', bg: '#1d1014', fg: '#d4162b', size: 148 },
    { kind: 'art', draw: drawGeomTunnel, bg: '#101620', fg: '#f2efe8' },
    { kind: 'text', text: '十二', bg: '#f2efe8', fg: '#0a0a0c', size: 148, len: 6 },
    { kind: 'text', text: '十三', bg: '#0a0a0c', fg: '#d4162b', size: 162, len: 6, rule: true },
  ];

  const THREAD_PATH = T3.fx.thread.build([
    {
      id: 'spiral', frames: [AT_THRD, AT_THRD + 48], slowK: 2.2, width: 3.4, color: '#2b241e',
      marks: [{ f: 0.5, t: AT_THRD + 24 }],
      parts: [
        { d: 'M 58 230 C 58 110, 198 110, 198 205 C 198 275, 108 275, 128 190' },
      ],
    },
    {
      id: 'arch', frames: [AT_THRD + 48, AT_THRD + 92], slowK: 2.4, width: 3.6, color: '#a8283a',
      marks: [{ f: 0.45, t: AT_THRD + 68 }],
      parts: [
        { d: 'M 250 250 L 290 105 L 340 250 L 380 130' },
      ],
    },
    {
      id: 'flourish', frames: [AT_THRD + 92, AT_THRD + 128], slowK: 2.0, width: 3.1, color: '#1d3c5e', dry: 0.42,
      parts: [
        { d: 'M 430 160 C 485 82, 548 168, 495 246 C 452 302, 520 308, 548 258' },
      ],
    },
  ]);

  const ikTargetAt = (f) => {
    const ph = ((f - AT_IK) / 120) * TAU;
    return [260 + 168 * Math.cos(ph), 182 + 88 * Math.sin(ph * 1.5)];
  };

  const paperCamAt = (f) => {
    const u1 = T3.EZ.at(f, AT_PCAM, 48, 'sine.inOut');
    const u2 = T3.EZ.at(f, AT_PCAM + 64, 56, 'sine.inOut');
    const cA = { x: 180, y: 170, zoom: 1.35, roll: 0, vw: 568, vh: 340 };
    const cB = { x: 295, y: 145, zoom: 0.96, roll: -2.4, vw: 568, vh: 340 };
    const cC = { x: 250, y: 162, zoom: 1.12, roll: 0.8, vw: 568, vh: 340 };
    return f < AT_PCAM + 56 ? T3.cam.paper.mix(cA, cB, u1) : T3.cam.paper.mix(cB, cC, u2);
  };

  const LAG_KEYS = [
    { f: F0, target: [110, 220], eye: [284, 170] },
    { f: F0 + 32, target: [440, 95], eye: [284, 170] },
    { f: F0 + 72, target: [470, 260], eye: [284, 170] },
    { f: F0 + 108, target: [160, 110], eye: [284, 170] },
  ];

  // Register probes on Page 7's pure pose functions
  T3.motionProbe('demo7.fcard', AT_FCARD, AT_FCARD + 34, (f) => {
    const st = T3.type.flashCardAt(f, { at: AT_FCARD, cards: FCARD_CARDS });
    return { s: st.scale, x: st.jx, y: st.jy, o: st.active ? 1 : 0 };
  }, { kind: 'arrive', seg: SEG });

  T3.motionProbe('demo7.scram', AT_SCRAM, AT_SCRAM + 36, (f) => ({
    x: 400 * T3.type.steps(f, AT_SCRAM, AT_SCRAM + 36, 6), o: 1,
  }), { kind: 'other', seg: SEG });

  T3.motionProbe('demo7.ik', AT_IK, AT_IK + 96, (f) => {
    const sol = T3.her.ik([150, 180], ikTargetAt(f), 112, 98, 1);
    return { x: sol.hand[0], y: sol.hand[1], r: sol.upperDeg, o: 1 };
  }, { kind: 'other', seg: SEG });

  T3.motionProbe('demo7.thread', AT_THRD, AT_THRD + 128, (f) => {
    const tp = T3.fx.thread.at(THREAD_PATH, f);
    return { x: tp.x, y: tp.y, s: tp.pressure, o: 1 };
  }, { kind: 'arrive', seg: SEG });

  T3.motionProbe('demo7.pcam', AT_PCAM, AT_PCAM + 120, (f) => {
    const cm = paperCamAt(f);
    return { x: cm.x, y: cm.y, s: cm.zoom, r: cm.roll, o: 1 };
  }, { kind: 'camera', seg: SEG });

  T3.motionProbe('demo7.ratch', AT_RATCH - 6, AT_RATCH + 24, (f) => {
    const rt = T3.mv.ratchet(f, { from: 1.0, to: 1.8, at: AT_RATCH, holdBeats: 0.5, stepBeats: 0.35, clicks: 3 });
    return { y: rt.max * 100, s: rt.scale, o: 1 };
  }, { kind: 'other', seg: SEG });

  const mk = (w, h) => { const c = document.createElement('canvas'); c.width = w; c.height = h; return c; };
  let cv, g, cardCv, frzCv, ikCv, thrdCv, pcamCv;

  function panelBox(idx, id, note) {
    const [x, y, w, h] = P[idx];
    g.fillStyle = C.panel; g.fillRect(x, y, w, h);
    g.strokeStyle = C.line; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    g.fillStyle = C.cyan; g.font = UI(700, 22); g.textBaseline = 'alphabetic'; g.fillText(id, x + 16, y + 36);
    g.fillStyle = C.dim; g.font = UI(400, 13.5); g.fillText(note, x + 16, y + 58);
  }

  T3.register({
    id: SEG, start: F0 / FPS, end: (F0 + LEN) / FPS, z: 0,
    init(layer) {
      cv = T3.el('canvas', { position: 'absolute', left: 0, top: 0, width: '1920px', height: '1080px' }, layer);
      cv.width = 1920; cv.height = 1080; g = cv.getContext('2d');
      cardCv = mk(568, 340);
      frzCv = mk(568, 340);
      ikCv = mk(568, 340);
      thrdCv = mk(568, 340);
      pcamCv = mk(568, 340);
    },
    render(t) {
      const f = Math.round(t * FPS);
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      g.fillStyle = C.bg; g.fillRect(0, 0, 1920, 1080);
      g.fillStyle = C.text; g.font = UI(700, 27); g.fillText('lib/motion · page 7 · release R6 (Batch 1) · flash-card, mono-invert, scramble, freeze, IK, thread, papercam', 36, 58);
      g.fillStyle = C.dim; g.font = UI(400, 21); g.fillText(`frame ${f} / 1008  ·  ${FPS} fps  ·  assets/examples/motion`, 1340, 58);

      // 0 · type.flash-card + fx.mono-invert
      panelBox(0, 'type.flash-card · fx.mono-invert', 'ladder 9→6→4→3f · slam 1.08→1.02→1 · monoInvert 4f crimson');
      {
        const [px, py] = P[0];
        const cx = cardCv.getContext('2d');
        cx.setTransform(1, 0, 0, 1, 0, 0);
        cx.fillStyle = '#0e121a'; cx.fillRect(0, 0, 568, 340);
        const runAt = f >= 928 ? 932 : AT_FCARD;
        const st = T3.type.flashCard(cx, f, { at: runAt, cards: FCARD_CARDS, w: 568, h: 340, family: '"Microsoft YaHei", serif' });
        if (!st.active) {
          cx.fillStyle = '#f2efe8'; cx.fillRect(28, 34, 240, 272);
          cx.fillStyle = '#0a0a0c'; cx.fillRect(298, 34, 242, 272);
          cx.fillStyle = '#0a0a0c'; cx.font = UI(800, 32); cx.fillText('WHITE→BLK', 46, 178);
          cx.fillStyle = '#f2efe8'; cx.fillText('BLK→RED', 332, 178);
        }
        const invSt = T3.mv.monoInvert(cx, f, { hits: [{ at: AT_MINV, dur: 4 }, { at: 940, dur: 4 }, { at: 984, dur: 5 }], color: '#d4162b', contrast: 5 });
        g.drawImage(cardCv, px + 16, py + 72);
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`card=${st.index} (lf=${st.localFrame}/${st.len}) · s=${st.scale.toFixed(2)} · jit=(${st.jx},${st.jy})px · monoInv=${invSt.active}`, px + 16, py + 440);
      }

      // 1 · type.scramble + steps
      panelBox(1, 'type.scramble', '16th-note lock (120 BPM = 3f/digit) · 3 ghost trails · steps(n=6)');
      {
        const [px, py] = P[1];
        g.fillStyle = '#0d1017'; g.fillRect(px + 16, py + 72, 568, 340);
        const scAt = f >= 934 ? 940 : AT_SCRAM;
        const txt = f >= 934 ? '98,420%' : '204,800';
        const res = T3.type.scramble(g, f, {
          text: txt, at: scAt, x: px + 300, y: py + 236, size: 96, weight: 800,
          family: 'Consolas, "Segoe UI", monospace', align: 'center', color: '#e8edf5',
          colorOf: (i, sl) => (sl.locked ? '#b7f34a' : '#8a94a8'),
        });
        const stp = T3.type.steps(f, scAt, scAt + 36, 6);
        g.fillStyle = '#222938'; g.fillRect(px + 56, py + 318, 488, 22);
        g.fillStyle = C.cyan; g.fillRect(px + 56, py + 318, 488 * stp, 22);
        for (let i = 1; i < 6; i++) { g.fillStyle = '#0d1017'; g.fillRect(px + 56 + (488 * i) / 6 - 1, py + 318, 2, 22); }
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`locked=${res.slots.filter((s) => s.locked).length}/${res.slots.length} · steps(6)=${stp.toFixed(3)}`, px + 16, py + 440);
      }

      // 2 · time.freeze + breathe
      panelBox(2, 'time.freeze', 'stop at 896f for 2 beats (24f) · subject freezes, sky & cam move · breathe');
      {
        const [px, py] = P[2];
        const fx = frzCv.getContext('2d');
        const ck = T3.freeze(f, { stops: [{ at: AT_FRZ, beats: 2 }, { at: 960, beats: 1.5 }] });
        const br = T3.breathe(f, { amp: 0.065, step: 2, stops: [{ at: AT_FRZ, beats: 2 }, { at: 960, beats: 1.5 }] });
        const skyU = (ck.worldFrame - F0) / LEN;
        const sky = fx.createLinearGradient(0, 0, 0, 340);
        sky.addColorStop(0, ck.frozen ? '#3b1d4a' : '#1b2b4c');
        sky.addColorStop(1, '#f08c4b');
        fx.fillStyle = sky; fx.fillRect(0, 0, 568, 340);
        // Sun continues descending on worldFrame even during freeze!
        const sunY = 74 + 165 * skyU, camPan = 28 * Math.sin(((ck.camFrame - F0) / LEN) * TAU);
        fx.fillStyle = '#ffe59e'; fx.beginPath(); fx.arc(410 - camPan * 0.6, sunY, 38, 0, TAU); fx.fill();
        // Ground + breathing geometric monument on twos
        fx.fillStyle = '#12131c'; fx.fillRect(0, 266, 568, 74);
        fx.save();
        fx.translate(148 - camPan, 266);
        fx.scale(br.sx, br.sy);
        fx.fillStyle = '#59d8ff';
        fx.fillRect(-34, -92, 68, 92);
        fx.restore();
        // Subject glider driven by subjectFrame (freezes mid-air during stop!)
        const subjPh = ((ck.subjectFrame - F0) / 72) * TAU;
        const gx = 320 + 110 * Math.cos(subjPh) - camPan;
        const gy = 152 + 48 * Math.sin(subjPh * 2);
        fx.fillStyle = ck.frozen ? '#ff6bb5' : '#ffffff';
        fx.beginPath(); fx.moveTo(gx + 28, gy); fx.lineTo(gx - 20, gy - 16); fx.lineTo(gx - 12, gy); fx.lineTo(gx - 20, gy + 16); fx.closePath(); fx.fill();
        g.drawImage(frzCv, px + 16, py + 72);
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`frozen=${ck.frozen} · subjF=${ck.subjectFrame.toFixed(1)} vs worldF=${ck.worldFrame} · breathe=${br.scale.toFixed(3)}`, px + 16, py + 440);
      }

      // 3 · her.ik + liftShadow
      panelBox(3, 'her.ik', '2-bone IK(L1=112, L2=98) + unreachable stretch + liftShadow(3→33px)');
      {
        const [px, py] = P[3];
        const kx = ikCv.getContext('2d');
        kx.setTransform(1, 0, 0, 1, 0, 0);
        kx.fillStyle = '#efe7d4'; kx.fillRect(0, 0, 568, 340);
        const S = [132, 184], Tg = ikTargetAt(f);
        const sol = T3.her.ik(S, Tg, 112, 98, 1);
        const lift = 0.5 - 0.5 * Math.cos(((f - F0) / 48) * TAU);

        // Paper patch on right showing height-linked drop shadow
        const sh = T3.her.withLiftShadow(kx, lift, (c, s) => {
          c.save();
          c.translate(466, 178);
          c.scale(s.scale, s.scale);
          c.fillStyle = '#6e93d6';
          c.strokeStyle = '#f8f2e4';
          c.lineWidth = 6;
          c.fillRect(-46, -62, 92, 124);
          c.strokeRect(-46, -62, 92, 124);
          c.restore();
        });

        // Target ring
        kx.strokeStyle = sol.stretched ? '#c8463a' : '#2f5d8a';
        kx.lineWidth = 2;
        kx.setLineDash([5, 4]);
        kx.beginPath(); kx.arc(S[0], S[1], 210, -1.2, 1.2); kx.stroke();
        kx.setLineDash([]);
        kx.beginPath(); kx.arc(Tg[0], Tg[1], 10, 0, TAU); kx.stroke();

        // 2-bone paper arm segments
        const drawBone = (a, b, col, w) => {
          const ang = Math.atan2(b[1] - a[1], b[0] - a[0]), len = Math.hypot(b[0] - a[0], b[1] - a[1]);
          kx.save(); kx.translate(a[0], a[1]); kx.rotate(ang);
          kx.fillStyle = col; kx.strokeStyle = '#2b2219'; kx.lineWidth = 3;
          kx.beginPath(); kx.rect(-10, -w * 0.5, len + 20, w); kx.fill(); kx.stroke();
          kx.restore();
        };
        drawBone(S, sol.elbow, '#d9b158', 24);
        drawBone(sol.elbow, sol.hand, '#c8463a', 20);
        for (const pt of [S, sol.elbow, sol.hand]) {
          kx.fillStyle = '#fbf6ea'; kx.strokeStyle = '#2b2219'; kx.lineWidth = 3;
          kx.beginPath(); kx.arc(pt[0], pt[1], 7, 0, TAU); kx.fill(); kx.stroke();
        }
        g.drawImage(ikCv, px + 16, py + 72);
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`stretched=${sol.stretched} · ua=${sol.upperDeg.toFixed(0)}° fa=${sol.foreDeg.toFixed(0)}° · shadow=(${sh.offsetX.toFixed(1)},${sh.offsetY.toFixed(1)})px`, px + 16, py + 440);
      }

      // 4 · fx.thread
      panelBox(4, 'fx.thread', 'Hermite connectors · curvature slowdown · marks via move.track · pressure width');
      {
        const [px, py] = P[4];
        const tx = thrdCv.getContext('2d');
        tx.setTransform(1, 0, 0, 1, 0, 0);
        tx.fillStyle = '#f4efe4'; tx.fillRect(0, 0, 568, 340);
        const tp = T3.fx.thread.draw(tx, THREAD_PATH, f, { bleed: 0.22, pool: true });
        tx.fillStyle = '#d4162b';
        tx.beginPath(); tx.arc(tp.x, tp.y, 4.5, 0, TAU); tx.fill();
        g.drawImage(thrdCv, px + 16, py + 72);
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`prog=${(tp.progress * 100).toFixed(1)}% · v=${tp.speed.toFixed(0)}px/s · width=${tp.width.toFixed(2)}px (pr=${tp.pressure.toFixed(2)})`, px + 16, py + 440);
      }

      // 5 · cam.paper + cam.look-lag + move.ratchet
      panelBox(5, 'cam.paper · cam.look-lag · move.ratchet', 'paper w2s/s2w + pinned note + 0.5-beat ratchet + gaze lag');
      {
        const [px, py] = P[5];
        const pc = pcamCv.getContext('2d');
        pc.setTransform(1, 0, 0, 1, 0, 0);
        pc.fillStyle = '#f6f3ec'; pc.fillRect(0, 0, 568, 340);
        const cam = paperCamAt(f);
        const rt = T3.mv.ratchet(f, { from: 1.0, to: 1.85, at: AT_RATCH, holdBeats: 0.5, stepBeats: 0.35, clicks: 3 });
        const yOf = (val) => 270 - (val / rt.max) * 170;

        T3.cam.paper.withCam(pc, cam, (c) => {
          const [x0, y0, x1, y1] = T3.cam.paper.viewRect(cam, 20);
          c.fillStyle = '#dfd8c8';
          for (let gx = Math.floor(x0 / 28) * 28; gx < x1; gx += 28) {
            for (let gy = Math.floor(y0 / 28) * 28; gy < y1; gy += 28) c.fillRect(gx - 1, gy - 1, 2, 2);
          }
          // Plot box ceiling + series bursting at AT_RATCH
          c.strokeStyle = '#2b2723'; c.lineWidth = 1.6;
          c.strokeRect(60, 100, 340, 170);
          const vals = [0.25, 0.42, 0.58, 0.76, 0.92, 1.48, 1.62];
          const shown = Math.min(vals.length, 3 + Math.floor(clamp01((f - F0) / 48) * 5));
          c.beginPath();
          for (let i = 0; i < shown; i++) {
            const vx = 85 + i * 48, vy = yOf(vals[i]);
            if (i === 0) c.moveTo(vx, vy); else c.lineTo(vx, vy);
          }
          c.strokeStyle = '#2f5d8a'; c.lineWidth = 2.4; c.stroke();
          for (let i = 0; i < shown; i++) {
            const vx = 85 + i * 48, vy = yOf(vals[i]);
            c.fillStyle = vals[i] > 1.0 ? '#a8283a' : '#2f5d8a';
            c.beginPath(); c.arc(vx, vy, 5, 0, TAU); c.fill();
          }
        });
        T3.cam.paper.annotate(pc, f, {
          cam, anchor: [85 + 5 * 48, yOf(1.48)], text: 'PEAK +1.48',
          at: AT_RATCH - 4, dur: 22, dx: 22, dy: -22, r: 10, color: '#a8283a', font: UI(700, 16),
        });
        // Look-lag gaze reticle vs raw target in screen space
        const lag = T3.cam.lookLag(f, { keys: LAG_KEYS, tau: 8, mode: 'critical' });
        pc.strokeStyle = 'rgba(168,40,58,0.45)'; pc.lineWidth = 1.5;
        const rawLook = [284 + lag.rawDir[0] * lag.dist, 170 + lag.rawDir[1] * lag.dist];
        pc.beginPath(); pc.arc(rawLook[0], rawLook[1], 7, 0, TAU); pc.stroke();
        pc.strokeStyle = '#1b5e3a'; pc.lineWidth = 2.2;
        pc.beginPath(); pc.arc(lag.look[0], lag.look[1], 12, 0, TAU); pc.stroke();

        g.drawImage(pcamCv, px + 16, py + 72);
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`ratchet=${rt.phase} max=${rt.max.toFixed(2)} · cam z=${cam.zoom.toFixed(2)} · lag=${lag.angle.toFixed(0)}°`, px + 16, py + 440);
      }
    },
  });
  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
})();

// ============================================================================
// Page 8 (f 1008–1151, 42–48 s): R6 Batch 2 — print plates, squeegee, halftone & transitions
// ============================================================================
(function () {
  const F0 = 1008, LEN = 144, SEG = 'motion_demo_r6_b2';
  const FPS = 24, TAU = Math.PI * 2;
  const C = { bg: '#0c0e13', panel: '#14171f', line: '#272c3a', text: '#e8eaf0', dim: '#7d8497', cyan: '#5cc8ff', pink: '#ff6b8b', amber: '#ffbf5c' };
  const UI = (w, px) => `${w} ${px}px "Segoe UI", "Microsoft YaHei", sans-serif`;

  const P = [
    [36, 92, 600, 456], [660, 92, 600, 456], [1284, 92, 600, 456],
    [36, 572, 600, 456], [660, 572, 600, 456], [1284, 572, 600, 456],
  ];

  const AT_DZOOM = T3.cue('dzoom');
  const AT_HWIPE = F0 + 88;
  const AT_PLT = T3.cue('plt');
  const AT_SQG = T3.cue('sqg');
  const AT_PMERGE = T3.cue('pmerge');
  const AT_BAYER = T3.cue('bayer');
  const AT_CGATE = F0 + 84;
  const AT_CWAVE = T3.cue('cwave');

  // Probes for motion_lint R3 curve sheet
  T3.motionProbe('demo8.dzoom', AT_DZOOM, AT_DZOOM + 36, (f) => {
    const st = T3.trans.dotZoomAt(f, { at: AT_DZOOM, dur: 36, mode: 'pull', zoomFrom: 85, zoomTo: 1, cell: 9 });
    return { x: st.u * 568, s: Math.min(8, st.zoom) };
  }, { kind: 'transition', seg: SEG });

  T3.motionProbe('demo8.plates', AT_PLT, AT_PLT + 36, (f) => {
    const u = T3.EZ.at(f, AT_PLT, 28, 'snap');
    return { x: u * 568, o: u };
  }, { kind: 'arrive', seg: SEG });

  T3.motionProbe('demo8.sqg', AT_SQG, AT_SQG + 30, (f) => {
    const st = T3.trans.squeegeeAt(f, { at: AT_SQG, dur: 18, accentLagBeats: 0.5 });
    return { x: st.mainP * 568, y: st.accentP * 340 };
  }, { kind: 'transition', seg: SEG });

  T3.motionProbe('demo8.merge', AT_PMERGE, AT_PMERGE + 12, (f) => {
    const st = T3.trans.panelsMergeAt(f, { at: AT_PMERGE, dur: 12 });
    return { x: st.mergeK * 568, o: st.toAlpha };
  }, { kind: 'transition', seg: SEG });

  T3.motionProbe('demo8.bayer', AT_BAYER, AT_BAYER + 22, (f) => {
    const st = T3.trans.bayerAt(f, { at: AT_BAYER, dur: 22, swirl: 3.5, mosaic: 12 });
    return { x: st.u * 568, o: st.whiteLevel };
  }, { kind: 'transition', seg: SEG });

  T3.motionProbe('demo8.cwave', AT_CWAVE, AT_CWAVE + 44, (f) => {
    const st = T3.fx.colorWaveAt(f, { at: AT_CWAVE, dur: 44, w: 568, h: 340, origin: [120, 260] });
    return { x: st.progress * 568, s: st.radius * 0.01 };
  }, { kind: 'other', seg: SEG });

  let cv, g;
  let popSrcA, popSrcB, work0, work1, work2, work3, work4, work5;
  let mergeCells = [], mergeFull, gateA, gateB, waveOld, waveNew;

  function mk(w, h) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    return c;
  }

  function buildAssets() {
    const W = 568, H = 340;
    work0 = mk(W, H); work1 = mk(W, H); work2 = mk(W, H);
    work3 = mk(W, H); work4 = mk(W, H); work5 = mk(W, H);

    // Pop-Art source plates for dot-zoom & halftone-wipe
    popSrcA = mk(W, H);
    {
      const x = popSrcA.getContext('2d');
      x.fillStyle = '#ffd21f'; x.fillRect(0, 0, W, H);
      x.fillStyle = '#1e62b0';
      x.beginPath(); x.moveTo(0, 210); x.lineTo(W, 120); x.lineTo(W, H); x.lineTo(0, H); x.closePath(); x.fill();
      x.fillStyle = '#e4232b';
      x.beginPath(); x.arc(284, 165, 96, 0, TAU); x.fill();
      x.strokeStyle = '#141414'; x.lineWidth = 7;
      x.beginPath(); x.arc(284, 165, 96, 0, TAU); x.stroke();
      x.fillStyle = '#f8f2e2';
      x.fillRect(46, 36, 170, 56);
      x.strokeRect(46, 36, 170, 56);
      x.fillStyle = '#141414'; x.font = UI(900, 30);
      x.fillText('DOT ZOOM', 58, 75);
    }

    popSrcB = mk(W, H);
    {
      const x = popSrcB.getContext('2d');
      x.fillStyle = '#1d2340'; x.fillRect(0, 0, W, H);
      for (let i = 0; i < 16; i++) {
        const a0 = (i / 16) * TAU, a1 = ((i + 0.5) / 16) * TAU;
        x.fillStyle = '#2b3562';
        x.beginPath(); x.moveTo(284, 170); x.arc(284, 170, 400, a0, a1); x.closePath(); x.fill();
      }
      x.fillStyle = '#ff5a87'; x.fillRect(144, 96, 280, 148);
      x.strokeStyle = '#fffdf7'; x.lineWidth = 6; x.strokeRect(144, 96, 280, 148);
      x.fillStyle = '#fffdf7'; x.font = UI(900, 44); x.textAlign = 'center';
      x.fillText('SCENE 02', 284, 185);
    }

    // 4-cell grid + unified target for panels-merge & pip-push
    mergeFull = mk(W, H);
    {
      const x = mergeFull.getContext('2d');
      const gr = x.createLinearGradient(0, 0, W, H);
      gr.addColorStop(0, '#0f2847'); gr.addColorStop(1, '#e85d2a');
      x.fillStyle = gr; x.fillRect(0, 0, W, H);
      x.strokeStyle = 'rgba(255,255,255,0.28)'; x.lineWidth = 3;
      for (let r = 40; r <= 240; r += 50) { x.beginPath(); x.arc(284, 170, r, 0, TAU); x.stroke(); }
      x.fillStyle = '#fff8ec'; x.font = UI(900, 42); x.textAlign = 'center';
      x.fillText('UNIFIED FEED', 284, 184);
    }
    const cellCols = ['#1b365d', '#2c4a3e', '#5a2d3c', '#3d3558'];
    mergeCells = [0, 1, 2, 3].map((i) => {
      const c = mk(260, 148);
      const x = c.getContext('2d');
      x.fillStyle = cellCols[i]; x.fillRect(0, 0, 260, 148);
      x.fillStyle = '#ff5b1f'; x.fillRect(14, 14, 52, 22);
      x.fillStyle = '#0b0e11'; x.font = UI(800, 13); x.fillText(`CAM 0${i + 1}`, 20, 29);
      x.strokeStyle = 'rgba(255,255,255,0.45)'; x.lineWidth = 2;
      x.beginPath(); x.moveTo(20, 118); x.lineTo(95, 68 + i * 8); x.lineTo(175, 96 - i * 6); x.lineTo(240, 48); x.stroke();
      return c;
    });

    // Art-Deco / RPG plates for bayer & center-gate
    gateA = mk(W, H);
    {
      const x = gateA.getContext('2d');
      x.fillStyle = '#12101a'; x.fillRect(0, 0, W, H);
      x.strokeStyle = '#d8b25c'; x.lineWidth = 3;
      for (let k = 1; k <= 7; k++) {
        x.strokeRect(284 - k * 36, 170 - k * 21, k * 72, k * 42);
      }
      x.fillStyle = '#f3cf7a'; x.font = UI(800, 34); x.textAlign = 'center';
      x.fillText('GRAND FOYER', 284, 182);
    }
    gateB = mk(W, H);
    {
      const x = gateB.getContext('2d');
      x.fillStyle = '#1a3848'; x.fillRect(0, 0, W, H);
      x.fillStyle = '#ffd36e';
      for (let gx = 44; gx < W - 30; gx += 68) {
        for (let gy = 42; gy < H - 30; gy += 64) x.fillRect(gx, gy, 34, 40);
      }
      x.fillStyle = '#ffffff'; x.font = UI(800, 34); x.textAlign = 'center';
      x.fillText('STARLIGHT ROOF', 284, 184);
    }

    // Old / New state plates for fx.color-wave
    const drawDiorama = (x, sky, roof, wall, win) => {
      x.fillStyle = sky; x.fillRect(0, 0, W, H);
      const blocks = [[42, 160, 96, 180], [156, 110, 112, 230], [286, 138, 124, 202], [428, 92, 102, 248]];
      for (const [bx, by, bw, bh] of blocks) {
        x.fillStyle = wall; x.fillRect(bx, by, bw, bh);
        x.fillStyle = roof; x.fillRect(bx - 4, by - 14, bw + 8, 16);
        x.strokeStyle = '#25214a'; x.lineWidth = 3; x.strokeRect(bx, by, bw, bh);
        x.fillStyle = win;
        for (let wy = by + 22; wy < H - 24; wy += 34) {
          for (let wx = bx + 16; wx < bx + bw - 20; wx += 28) x.fillRect(wx, wy, 14, 18);
        }
      }
    };
    waveOld = mk(W, H); drawDiorama(waveOld.getContext('2d'), '#eae6df', '#c2bcb2', '#d8d3c8', '#8d95a5');
    waveNew = mk(W, H); drawDiorama(waveNew.getContext('2d'), '#25214a', '#ff6b8b', '#4d6cfa', '#ffd36e');
  }

  function panelBox(idx, id, note) {
    const [x, y, w, h] = P[idx];
    g.fillStyle = C.panel; g.fillRect(x, y, w, h);
    g.strokeStyle = C.line; g.lineWidth = 1; g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
    g.fillStyle = C.cyan; g.font = UI(700, 21); g.textBaseline = 'alphabetic'; g.fillText(id, x + 16, y + 36);
    g.fillStyle = C.dim; g.font = UI(400, 13.5); g.fillText(note, x + 16, y + 58);
  }

  T3.register({
    id: SEG, start: F0 / FPS, end: (F0 + LEN) / FPS, z: 0,
    init(layer) {
      cv = T3.el('canvas', { position: 'absolute', left: 0, top: 0, width: '1920px', height: '1080px' }, layer);
      cv.width = 1920; cv.height = 1080; g = cv.getContext('2d');
      buildAssets();
    },
    render(t) {
      const f = Math.round(t * FPS);
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1; g.textAlign = 'left'; g.textBaseline = 'alphabetic';
      g.fillStyle = C.bg; g.fillRect(0, 0, 1920, 1080);
      g.fillStyle = C.text; g.font = UI(700, 27);
      g.fillText('lib/motion · page 8 · release R6 Batch 2 · print plates, squeegee, halftone & cuts', 36, 58);
      g.fillStyle = C.dim; g.font = UI(400, 21);
      g.fillText(`frame ${f} / 1152  ·  ${FPS} fps  ·  assets/examples/motion`, 1340, 58);

      // 0 · trans.dot-zoom + trans.halftone-wipe
      panelBox(0, 'trans.dot-zoom · trans.halftone-wipe', '45° page Ben-Day log-zoom (85→1) · 0.44s diagonal dot wipe');
      {
        const [px, py] = P[0];
        const x = work0.getContext('2d');
        x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, 568, 340);
        if (f < AT_HWIPE - 4) {
          const dz = T3.trans.dotZoom(x, f, {
            to: popSrcA, at: AT_DZOOM, dur: 40, mode: 'pull',
            anchor: [284, 165], zoomFrom: 85, zoomTo: 0.42, cell: 8,
          });
          g.drawImage(work0, px + 16, py + 72);
          g.fillStyle = C.amber; g.font = UI(600, 13.5);
          g.fillText(`dot-zoom z=${dz.zoom.toFixed(2)} · cellPx=${dz.cellPx.toFixed(2)} · dotBlend=${dz.dotBlend.toFixed(2)}`, px + 16, py + 438);
        } else {
          const hw = T3.trans.halftoneWipe(x, f, {
            from: popSrcA, to: popSrcB, at: AT_HWIPE, dur: 14, step: 56, color: '#ffd21f',
          });
          g.drawImage(work0, px + 16, py + 72);
          g.fillStyle = C.pink; g.font = UI(600, 13.5);
          g.fillText(`halftone-wipe u=${hw.u.toFixed(2)} · which=${hw.which}`, px + 16, py + 438);
        }
      }

      // 1 · fx.plates (stampLayer + bandSteps + seal)
      panelBox(1, 'fx.plates', 'reg 1.5–2.5px · 0.3s noisy diagonal wipe + [5,-4] slide · 0.2s seal');
      {
        const [px, py] = P[1];
        const x = work1.getContext('2d');
        x.setTransform(1, 0, 0, 1, 0, 0);
        x.fillStyle = '#eee2c6'; x.fillRect(0, 0, 568, 340);
        const plRun = T3.fx.plates.run(x, f, {
          at: AT_PLT, plateDur: 8, stagger: 6, seed: 5,
          plates: [
            {
              draw(c) {
                T3.fx.plates.bandSteps(c, { x: 24, y0: 20, w: 520, y1: 185, n: 6, colorA: '#f5c978', colorB: '#e8866a', curve: 6 });
              },
            },
            {
              draw(c) {
                c.fillStyle = '#1d3a66';
                c.beginPath(); c.moveTo(24, 320); c.lineTo(220, 128); c.lineTo(396, 320); c.closePath(); c.fill();
              },
            },
            {
              draw(c) {
                c.fillStyle = '#b8412f';
                c.beginPath(); c.arc(412, 108, 46, 0, TAU); c.fill();
                c.strokeStyle = '#231f1c'; c.lineWidth = 3.5;
                c.strokeRect(24, 20, 520, 300);
              },
            },
          ],
        });
        const sl = T3.fx.plates.seal(x, f, {
          at: AT_PLT + 28, dur: 5, text: '印章', x: 486, y: 256, size: 68, rot: -6, shakeAmp: 7,
        });
        g.drawImage(work1, px + 16, py + 72);
        const r0 = plRun.states[1] ? plRun.states[1].reg : [0, 0];
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`reg2=[${r0[0]}, ${r0[1]}]px · seal scale=${sl.scale.toFixed(2)}`, px + 16, py + 438);
      }

      // 2 · trans.squeegee + trans.reink
      panelBox(2, 'trans.squeegee · T3.trans.reink', '26px ragged front · 0.5-beat accent lag · 0.35s angled re-ink');
      {
        const [px, py] = P[2];
        const x = work2.getContext('2d');
        x.setTransform(1, 0, 0, 1, 0, 0);
        const drawPoster = (c, sky, arch, sun) => {
          c.fillStyle = '#f3ead8'; c.fillRect(0, 0, 568, 340);
          c.fillStyle = sky; c.fillRect(28, 24, 512, 292);
          c.fillStyle = sun; c.beginPath(); c.arc(284, 138, 66, 0, TAU); c.fill();
          c.fillStyle = arch;
          c.fillRect(108, 178, 352, 138);
          c.fillStyle = '#f3ead8';
          c.beginPath(); c.arc(284, 316, 78, Math.PI, 0); c.fill();
        };
        if (f < F0 + 74) {
          x.fillStyle = '#f3ead8'; x.fillRect(0, 0, 568, 340);
          const sq = T3.trans.squeegee(x, f, {
            at: AT_SQG, dur: 18, dir: 'down', tail: 26, accentLagBeats: 0.5,
            mainColor: '#22447c', accentColor: '#d8432b',
            main(c) {
              c.fillStyle = '#22447c'; c.fillRect(28, 24, 512, 292);
              c.fillStyle = '#f3ead8'; c.beginPath(); c.arc(284, 316, 78, Math.PI, 0); c.fill();
            },
            accent(c) {
              c.fillStyle = '#d8432b'; c.beginPath(); c.arc(284, 138, 66, 0, TAU); c.fill();
              c.fillRect(108, 178, 352, 24);
            },
          });
          g.drawImage(work2, px + 16, py + 72);
          g.fillStyle = C.dim; g.font = UI(400, 13.5);
          g.fillText(`pull main=${sq.mainP.toFixed(2)} · accent=${sq.accentP.toFixed(2)} (lag ${sq.lagFrames.toFixed(0)}f)`, px + 16, py + 438);
        } else {
          const ri = T3.trans.reink(x, f, {
            at: F0 + 78, dur: 10, angle: -6, tail: 38,
            beads: ['#2c3b69', '#f2be4e'],
            from: (c) => drawPoster(c, '#22447c', '#1b1f34', '#d8432b'),
            to: (c) => drawPoster(c, '#2c3b69', '#111a2f', '#f2be4e'),
          });
          g.drawImage(work2, px + 16, py + 72);
          g.fillStyle = C.amber; g.font = UI(600, 13.5);
          g.fillText(`re-ink p=${ri.p.toFixed(2)} (same geometry, swapped inks)`, px + 16, py + 438);
        }
      }

      // 3 · trans.panels-merge + trans.pip-push
      panelBox(3, 'trans.panels-merge · trans.pip-push', '0.42s grid merge + τ=0.11s flash · 0.33s PIP pull-out + stamp');
      {
        const [px, py] = P[3];
        const x = work3.getContext('2d');
        x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, 568, 340);
        if (f < F0 + 72) {
          const pm = T3.trans.panelsMerge(x, f, {
            at: AT_PMERGE, dur: 12, cols: 2, rows: 2, to: mergeFull,
            panels: [
              { rect: [14, 14, 260, 148], src: mergeCells[0] },
              { rect: [294, 14, 260, 148], src: mergeCells[1] },
              { rect: [14, 178, 260, 148], src: mergeCells[2] },
              { rect: [294, 178, 260, 148], src: mergeCells[3] },
            ],
          });
          g.drawImage(work3, px + 16, py + 72);
          g.fillStyle = C.dim; g.font = UI(400, 13.5);
          g.fillText(`mergeK=${pm.mergeK.toFixed(2)} · border=${pm.borderAlpha.toFixed(2)} · flash=${pm.flashAlpha.toFixed(2)}`, px + 16, py + 438);
        } else {
          const pp = T3.trans.pipPush(x, f, {
            mode: 'out', at: F0 + 82, dur: 9,
            pip: { cx: 284, cy: 158, w: 256, h: 144 },
            screen: mergeFull,
            stage(c, w, h) {
              c.fillStyle = '#1b0c38'; c.fillRect(0, 0, w, h);
              c.fillStyle = '#ffd21f'; c.fillRect(142, 74, 284, 168);
              c.fillStyle = '#120824'; c.fillRect(152, 82, 264, 152);
              c.fillStyle = '#ff6b8b'; c.fillRect(0, 272, w, 68);
            },
          });
          g.drawImage(work3, px + 16, py + 72);
          g.fillStyle = C.amber; g.font = UI(600, 13.5);
          g.fillText(`pip-push u=${pp.u.toFixed(2)} · zoom=${pp.zoom.toFixed(2)} · stamp=${pp.stampActive}`, px + 16, py + 438);
        }
      }

      // 4 · trans.bayer + trans.center-gate
      panelBox(4, 'trans.bayer · trans.center-gate', '8×8 Bayer dissolve + swirl/mosaic · Art-Deco centre gate');
      {
        const [px, py] = P[4];
        const x = work4.getContext('2d');
        x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, 568, 340);
        if (f < AT_CGATE - 6) {
          const by = T3.trans.bayer(x, f, {
            from: gateA, to: gateB, at: AT_BAYER, dur: 22,
            matrix: 8, pixelSize: 5, swirl: 3.6, mosaic: 12,
          });
          g.drawImage(work4, px + 16, py + 72);
          g.fillStyle = C.dim; g.font = UI(400, 13.5);
          g.fillText(`bayer u=${by.u.toFixed(2)} · white=${by.whiteLevel.toFixed(2)} · block=${by.blockPx}px`, px + 16, py + 438);
        } else {
          const cg = T3.trans.centerGate(x, f, {
            from: gateB, to: gateA, at: AT_CGATE, dur: 20, trimColor: '#f3cf7a',
          });
          g.drawImage(work4, px + 16, py + 72);
          g.fillStyle = C.pink; g.font = UI(600, 13.5);
          g.fillText(`center-gate open=${cg.openFrac.toFixed(2)} · seamGlow=${cg.seamGlow.toFixed(2)}`, px + 16, py + 438);
        }
      }

      // 5 · fx.color-wave
      panelBox(5, 'fx.color-wave', 'expanding circular wavefront + luminous leading rim (shared w/ 3D)');
      {
        const [px, py] = P[5];
        const x = work5.getContext('2d');
        x.setTransform(1, 0, 0, 1, 0, 0); x.clearRect(0, 0, 568, 340);
        const secondWave = f >= F0 + 74;
        const cw = T3.fx.colorWave(x, f, {
          from: secondWave ? waveNew : waveOld,
          to: secondWave ? waveOld : waveNew,
          at: secondWave ? F0 + 78 : AT_CWAVE,
          dur: 44,
          origin: secondWave ? [448, 92] : [110, 260],
          feather: 14,
          rimWidth: 48,
          rimColor: '#fff6d6',
          rimMix: 0.65,
        });
        g.drawImage(work5, px + 16, py + 72);
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`wave progress=${(cw.progress * 100).toFixed(0)}% · radius=${cw.radius.toFixed(0)}px`, px + 16, py + 438);
      }
    },
  });
})();


// ---- page 9 · release R6 Batch 3: glow, impact-cel, ink-layers, papercut, riso, crayon-resist, foil & boil ---------
(function () {
  const FPS = T3.FPS, F0 = 1152, LEN = 144, SEG = 'motion_demo_r6_b3', TAU = Math.PI * 2;
  const PW = 600, PH = 460, P = [[40, 96], [660, 96], [1280, 96], [40, 590], [660, 590], [1280, 590]];
  const C = { bg: '#0c0f15', panel: '#141922', line: '#2a3242', text: '#e8edf5', dim: '#8792a6', cyan: '#59d8ff', pink: '#ff6bb5', amber: '#ffc25c', green: '#7dffa8' };
  const UI = (w, px) => `${w} ${px}px "Segoe UI", Arial, sans-serif`;

  const AT_GLOW = T3.cue('glow0');
  const AT_ICEL = T3.cue('icel');
  const AT_INK = T3.cue('inkl');
  const AT_PCUT = T3.cue('pcut');
  const AT_RISO = T3.cue('riso0');
  const AT_CRAY = T3.cue('cray');
  const AT_FOIL = T3.cue('foil0');

  const mk = (w, h) => {
    const c = (typeof document !== 'undefined' && document.createElement)
      ? document.createElement('canvas')
      : { width: w, height: h, getContext: () => null };
    c.width = w; c.height = h;
    return c;
  };

  // Probes for all 6 panels
  const orbX = (f) => 90 + 388 * (0.5 - 0.5 * Math.cos(((f - F0) / LEN) * TAU * 1.5));
  const inkProg = (f) => T3.EZ.at(f, AT_INK, 96, 'sine');
  const washProg = (f) => T3.EZ.at(f, AT_CRAY, 84, 'power2.inOut');
  const foilSweep = (f) => T3.EZ.at(f, AT_FOIL, 96, 'sine');

  T3.motionProbe('demo9.glow', F0, F0 + LEN, (f) => ({ x: orbX(f), o: T3.fx.impactCelAt(f, { hits: [AT_ICEL, AT_ICEL + 60], dur: 2 }).active ? 1 : 0 }), { kind: 'other', seg: SEG });
  T3.motionProbe('demo9.ink', AT_INK, AT_INK + 100, (f) => ({ x: inkProg(f) * 568, o: inkProg(f) }), { kind: 'arrive', seg: SEG });
  T3.motionProbe('demo9.boil', F0, F0 + LEN, (f) => ({ x: T3.fx.boilIndex(f, { anchor: F0 }) * 20, s: 1 }), { kind: 'other', seg: SEG });
  T3.motionProbe('demo9.riso', F0, F0 + LEN, (f) => { const r = T3.fx.risoAt(f, { beats: [F0 + 24, F0 + 72, F0 + 114], sweepAt: AT_RISO, w: 568 }); return { x: r.sweep[0], y: r.jumpMag }; }, { kind: 'other', seg: SEG });
  T3.motionProbe('demo9.crayon', AT_CRAY, AT_CRAY + 90, (f) => ({ x: washProg(f) * 568, o: washProg(f) }), { kind: 'arrive', seg: SEG });
  T3.motionProbe('demo9.foil', AT_FOIL, AT_FOIL + 100, (f) => ({ x: foilSweep(f) * 568, o: foilSweep(f) }), { kind: 'other', seg: SEG });

  let cv, g, w0, w1, w2, w3, w4, w5, inkRig, inkStrokes, crayCv;

  function drawArchMonolith(x, w, h) {
    x.fillStyle = '#1b1d2e';
    // Stone torii/archway monolith silhouette (pure architecture, zero characters)
    x.fillRect(214, 108, 28, 232);
    x.fillRect(326, 108, 28, 232);
    x.beginPath();
    x.moveTo(168, 118); x.lineTo(400, 118); x.lineTo(386, 86); x.lineTo(182, 86);
    x.closePath(); x.fill();
    x.fillRect(192, 146, 184, 18);
  }

  T3.register({
    id: SEG, start: F0 / FPS, end: (F0 + LEN) / FPS, z: 0,
    init(layer) {
      cv = T3.el('canvas', { position: 'absolute', left: 0, top: 0, width: '1920px', height: '1080px' }, layer);
      cv.width = 1920; cv.height = 1080; g = cv.getContext('2d');
      w0 = mk(568, 340); w1 = mk(568, 340); w2 = mk(568, 340);
      w3 = mk(568, 340); w4 = mk(568, 340); w5 = mk(568, 340);
      inkRig = T3.fx.inkLayers.createRig(568, 340, g);
      const T = T3.fx.inkLayers.TONE;
      inkStrokes = [
        T3.fx.inkLayers.stroke([[44, 240], [180, 110], [340, 180], [516, 88]], { w: 26, tone: T.nong, wet: 0.85, dry: 0.12, seed: 3 }),
        T3.fx.inkLayers.stroke([[56, 286], [240, 218], [410, 274], [528, 212]], { w: 22, tone: T.jiao, wet: 0.10, dry: 0.72, seed: 9 }),
        T3.fx.inkLayers.stroke([[120, 72], [290, 62], [460, 82]], { w: 18, tone: T.dan, wet: 0.90, dry: 0.08, seed: 15 }),
        T3.fx.inkLayers.stroke([[440, 246], [496, 286]], { w: 20, tone: T.zhong, wet: 0.5, dry: 0.2, color: '#c83228', seed: 21 }),
      ];

      crayCv = mk(568, 340);
      const cx = crayCv.getContext('2d');
      cx.lineCap = 'round'; cx.lineJoin = 'round';
      cx.strokeStyle = 'rgba(252,248,236,0.95)'; cx.lineWidth = 18;
      cx.beginPath(); cx.arc(170, 170, 86, 0, TAU); cx.stroke();
      for (let i = 0; i < 8; i++) {
        const a = (i / 8) * TAU;
        cx.beginPath();
        cx.moveTo(170 + Math.cos(a) * 104, 170 + Math.sin(a) * 104);
        cx.lineTo(170 + Math.cos(a) * 136, 170 + Math.sin(a) * 136);
        cx.stroke();
      }
      cx.strokeStyle = 'rgba(255,206,68,0.92)'; cx.lineWidth = 16;
      cx.beginPath(); cx.moveTo(310, 248); cx.lineTo(395, 92); cx.lineTo(480, 248); cx.closePath(); cx.stroke();
    },
    render(t) {
      const f = Math.round(t * FPS);
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
      g.fillStyle = C.bg; g.fillRect(0, 0, 1920, 1080);
      g.fillStyle = C.text; g.font = UI(700, 28);
      g.fillText('lib/motion · page 9 · release R6 Batch 3 · glow, ink-layers, riso, craft & boil', 40, 58);
      g.fillStyle = C.dim; g.font = UI(400, 21);
      g.fillText(`frame ${f} / ${F0 + LEN}   ·   ${FPS} fps   ·   assets/examples/motion`, 1290, 58);

      const panelBox = (i, title, sub) => {
        const [px, py] = P[i];
        g.fillStyle = C.panel; g.fillRect(px, py, PW, PH);
        g.strokeStyle = C.line; g.lineWidth = 1; g.strokeRect(px + 0.5, py + 0.5, PW - 1, PH - 1);
        g.fillStyle = C.cyan; g.font = UI(700, 20); g.fillText(title, px + 16, py + 34);
        g.fillStyle = C.dim; g.font = UI(400, 13.5); g.fillText(sub, px + 16, py + 56);
      };

      // 0 · fx.glow + fx.impact-cel
      panelBox(0, 'fx.glow · fx.impact-cel', '4-octave halation + silhouette shield + 2-f cel impact');
      {
        const [px, py] = P[0];
        const x = w0.getContext('2d');
        const hit = T3.fx.impactCelAt(f, { hits: [AT_ICEL, AT_ICEL + 60], dur: 2 });
        if (hit.active) {
          T3.fx.impactCel(x, f, {
            hits: [AT_ICEL, AT_ICEL + 60], dur: 2, alternate: true,
            subject: (sx, _f, sw, sh) => drawArchMonolith(sx, sw, sh),
            cx: 284, cy: 170, lines: 72, r0: 80,
          });
        } else {
          T3.fx.glow(x, f, {
            scene(sx, _f, sw, sh) {
              sx.fillStyle = '#090b16'; sx.fillRect(0, 0, sw, sh);
              sx.fillStyle = '#18223d'; sx.fillRect(0, 250, sw, 90);
              drawArchMonolith(sx, sw, sh);
            },
            emissive(ex, fr) {
              const ox = orbX(fr);
              ex.fillStyle = '#4df8ff';
              ex.beginPath(); ex.arc(ox, 168, 30, 0, TAU); ex.fill();
              ex.fillStyle = '#ff4ca8';
              ex.fillRect(60, 224, 448, 12);
            },
            ghosts: {
              steps: 4, dt: 1.4, decay: 0.52,
              draw(gx, frSub) {
                gx.fillStyle = '#4df8ff';
                gx.beginPath(); gx.arc(orbX(frSub), 168, 22, 0, TAU); gx.fill();
              },
            },
            silhouettes: [(mx, _f, sw, sh) => drawArchMonolith(mx, sw, sh)],
            bloom: 1.05, halation: 0.42, shoulderKnee: 0.78, occludeBloom: 0.84,
          });
        }
        g.drawImage(w0, px + 16, py + 72);
        g.fillStyle = hit.active ? C.pink : C.dim; g.font = UI(600, 13.5);
        g.fillText(`impactCel=${hit.active ? 'HIT f' + hit.localFrame : 'off'} · orbX=${orbX(f).toFixed(0)}px · knee=0.78`, px + 16, py + 438);
      }

      // 1 · fx.ink-layers
      panelBox(1, 'fx.ink-layers', 'wet/dry/col Xuan rig · 5 tones · crawl-free u*gapLen feibai');
      {
        const [px, py] = P[1];
        const x = w1.getContext('2d');
        inkRig.clear();
        const ip = inkProg(f);
        T3.fx.inkLayers.drawSeq(inkRig, inkStrokes, ip, 1, 0.18);
        T3.fx.inkLayers.composite(x, inkRig, { bleed: 5.2, rim: 0.85, paper: '#f3ece0' });
        g.drawImage(w1, px + 16, py + 72);
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`ink Seq=${(ip * 100).toFixed(0)}% · TONE jiao=0.96 .. qing=0.16`, px + 16, py + 438);
      }

      // 2 · fx.papercut-edge + fx.boil
      panelBox(2, 'fx.papercut-edge · fx.boil', 'local-cached cut glyphs & star · 3-drawing 12fps boil');
      {
        const [px, py] = P[2];
        const x = w2.getContext('2d');
        x.setTransform(1, 0, 0, 1, 0, 0);
        x.fillStyle = '#efe4c9'; x.fillRect(0, 0, 568, 340);
        const sway = Math.sin(((f - F0) / LEN) * TAU) * 8;
        x.save();
        x.translate(142, 196);
        x.rotate(sway * 0.015);
        T3.fx.papercut.piece(x, 'demo9_star', {
          color: '#d23a22', seed: 5, amp: 1.5, bevel: 1.3,
          shape: () => {
            const pts = [];
            for (let i = 0; i < 10; i++) {
              const r = i % 2 === 0 ? 78 : 38, a = (i / 10) * TAU - Math.PI / 2;
              pts.push([Math.cos(a) * r, Math.sin(a) * r]);
            }
            return pts;
          },
        });
        x.restore();
        T3.fx.papercut.text(x, 'CUT PAPER', {
          x: 284, y: 66, size: 52, weight: 900, family: 'serif', align: 'center',
          color: '#1b1714', amp: 1.5, seed: 12,
          glyphTransform: (i) => ({ dy: Math.sin(((f - F0) / LEN) * TAU + i * 0.6) * 4, rot: (i - 4) * 1.6 }),
        });
        // Right side: 3-drawing 12fps boiled badge via T3.twos
        const ring = [];
        for (let i = 0; i < 24; i++) {
          const a = (i / 24) * TAU;
          ring.push([418 + Math.cos(a) * 76, 204 + Math.sin(a) * 62]);
        }
        T3.fx.boil(x, ring, f, { fill: '#e2a52a', stroke: '#1b1714', lineWidth: 5, amp: 1.4, anchor: F0, seed: 7 });
        g.drawImage(w2, px + 16, py + 72);
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`papercut rigid local cache · boil drawing #${T3.fx.boilIndex(f, { anchor: F0 })} @ 12fps`, px + 16, py + 438);
      }

      // 3 · fx.riso
      panelBox(3, 'fx.riso', '3-drum spot halftone (15°/0°/75°) + 8–14px beat snap');
      {
        const [px, py] = P[3];
        const x = w3.getContext('2d');
        const rs = T3.fx.riso(x, f, {
          sweepAt: AT_RISO, sweepDur: 18, stagger: 5,
          beats: [F0 + 44, F0 + 88, F0 + 122], jumpPx: [9, 14], settleSec: 0.25,
          period: 6.5,
          sep(sx, _f, sw, sh) {
            sx.globalCompositeOperation = 'lighter';
            sx.fillStyle = '#ff0000'; sx.fillRect(36, 36, 320, 268);
            sx.fillStyle = '#00ff00'; sx.beginPath(); sx.arc(330, 170, 118, 0, TAU); sx.fill();
            sx.fillStyle = '#0000ff'; sx.beginPath(); sx.moveTo(220, 290); sx.lineTo(390, 48); sx.lineTo(532, 290); sx.closePath(); sx.fill();
          },
        });
        g.drawImage(w3, px + 16, py + 72);
        g.fillStyle = rs.jumpMag > 0.5 ? C.amber : C.dim; g.font = UI(600, 13.5);
        g.fillText(`riso jump=${rs.jumpMag.toFixed(1)}px · sweep0=${rs.sweep[0].toFixed(0)}px`, px + 16, py + 438);
      }

      // 4 · fx.crayon-resist
      panelBox(4, 'fx.crayon-resist', 'wax tooth adhesion (thr=1-1.22p) + watercolour resist');
      {
        const [px, py] = P[4];
        const x = w4.getContext('2d');
        const wp = washProg(f);
        T3.fx.crayonResist(x, {
          crayon: crayCv, washProgress: wp, washDir: 'right',
          washColor: '#2462b8', resist: 0.93, toothScale: 1.1,
        });
        g.drawImage(w4, px + 16, py + 72);
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`wash=${(wp * 100).toFixed(0)}% · resist=0.93 (pale wax repels wash)`, px + 16, py + 438);
      }

      // 5 · fx.foil
      panelBox(5, 'fx.foil', 'laid gold-leaf squares + masked sweep + hue tonemap');
      {
        const [px, py] = P[5];
        const x = w5.getContext('2d');
        const fp = foilSweep(f);
        T3.fx.foil(x, f, {
          sweepPos: fp, gridSize: 72, angle: 26, bandWidth: 160, intensity: 1.45,
          scene(sx, _f, sw, sh) {
            sx.fillStyle = '#182b6e'; sx.fillRect(0, 0, sw, sh);
            sx.strokeStyle = '#fbf6ea'; sx.lineWidth = 3; sx.strokeRect(20, 20, sw - 40, sh - 40);
          },
          mask(mx, _f, sw, sh) {
            mx.fillStyle = '#ffffff';
            mx.beginPath(); mx.arc(sw * 0.5, sh * 0.5, 118, 0, TAU);
            mx.arc(sw * 0.5, sh * 0.5, 64, 0, TAU, true);
            mx.fill('evenodd');
            mx.fillRect(52, 46, 84, 248);
            mx.fillRect(sw - 136, 46, 84, 248);
          },
        });
        g.drawImage(w5, px + 16, py + 72);
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`foil sweep=${(fp * 100).toFixed(0)}% · non-foil lapis stays untouched`, px + 16, py + 438);
      }
    },
  });
})();

// ---- page 10 · release R6 Batch 4: Three.js post (env-sweep, dof3d, ao3d, color-wave3d, lineart), morph, retime & crt ---
(function () {
  const FPS = T3.FPS, F0 = 1296, LEN = 144, SEG = 'motion_demo_r6_b4', TAU = Math.PI * 2;
  const PW = 600, PH = 460, P = [[40, 96], [660, 96], [1280, 96], [40, 590], [660, 590], [1280, 590]];
  const C = { bg: '#0c0f15', panel: '#141922', line: '#2a3242', text: '#e8edf5', dim: '#8792a6', cyan: '#59d8ff', pink: '#ff6bb5', amber: '#ffc25c', green: '#7dffa8' };
  const UI = (w, px) => `${w} ${px}px "Segoe UI", Arial, sans-serif`;

  const AT_ENV = T3.cue('envsw');
  const AT_DOF = T3.cue('dof0');
  const AT_CW3 = T3.cue('cw3d');
  const AT_LA = T3.cue('lart');
  const AT_PM = T3.cue('pmorph');
  const AT_LK = T3.cue('lock0');
  const AT_CRT = T3.cue('crt0');

  const mk = (w, h) => {
    const c = (typeof document !== 'undefined' && document.createElement)
      ? document.createElement('canvas')
      : { width: w, height: h, getContext: () => null };
    c.width = w; c.height = h;
    return c;
  };

  // Pure pose functions & probes for all 6 panels
  const focusAt = (f) => 4.2 + 5.6 * (0.5 - 0.5 * Math.cos(((f - AT_DOF) / 96) * TAU));
  const explodeAt = (f) => T3.EZ.at(f, AT_LA + 12, 56, 'sine.inOut') - 0.5 * T3.EZ.at(f, AT_LA + 88, 36, 'sine.inOut');
  const SPEED_CURVE = [[0, 0.35], [1.6, 0.35], [2.8, 7.5], [4.4, 7.5], [5.8, 0.5]];

  const MORPH_POOL = T3.fx.particleMorph.createPool({
    count: 720, w: 568, h: 340, seed: 11,
    states: [
      { shapes: [{ kind: 'ring', cx: 284, cy: 170, r: 108, spread: 8, color: '#59d8ff', weight: 1.2 }, { kind: 'ring', cx: 284, cy: 170, r: 44, spread: 5, color: '#ffc25c', weight: 0.6 }] },
      { shapes: [{ kind: 'rect', x: 144, y: 70, w: 280, h: 200, color: '#7dffa8', weight: 1.0 }, { kind: 'line', x0: 144, y0: 70, x1: 424, y1: 270, thickness: 6, color: '#ff6bb5', weight: 0.5 }] },
      { shapes: [{ kind: 'ring', cx: 284, cy: 170, r: 122, rInner: 52, points: 6, spread: 6, color: '#ffc25c', weight: 1.3 }] },
    ],
  });
  const MORPH_TRANS = [
    { from: 0, to: 1, at: AT_PM + 12, dur: 36 },
    { from: 1, to: 2, at: AT_PM + 64, dur: 36 },
  ];

  T3.motionProbe('demo10.envdof', F0, F0 + LEN, (f) => {
    const sw = T3.fx.envSweep.at(f, { beats: [AT_ENV + 12, AT_ENV + 60, AT_ENV + 108], sweepSec: 0.85 });
    return { x: (sw.sweepX + 1) * 240, s: focusAt(f) * 0.25 };
  }, { kind: 'camera', seg: SEG });

  T3.motionProbe('demo10.aocw', AT_CW3, AT_CW3 + 110, (f) => {
    const cw = T3.fx.colorWave3d.at(f, { at: AT_CW3 + 8, dur: 48, maxRadius: 12, rimWidth: 2.2, feather: 0.8 });
    return { x: cw.progress * 568, s: Math.max(0, cw.radius * 0.1) };
  }, { kind: 'other', seg: SEG });

  T3.motionProbe('demo10.lineart', AT_LA, AT_LA + 128, (f) => ({ x: explodeAt(f) * 320, r: (f - F0) * 1.2 }), { kind: 'arrive', seg: SEG });

  T3.motionProbe('demo10.morph', AT_PM, AT_PM + 112, (f) => {
    const m = T3.fx.particleMorph.at(MORPH_POOL, f, { transitions: MORPH_TRANS });
    return { x: m.points[0].x, y: m.points[0].y, o: m.activeTransition ? 1 : 0.6 };
  }, { kind: 'transition', seg: SEG });

  T3.motionProbe('demo10.lockrt', AT_LK, AT_LK + 110, (f) => {
    const lk = T3.fx.lockOnAt(f, { hits: [AT_LK + 8, AT_LK + 68], dur: 5, holdFrames: 42 });
    const rw = T3.retime.weights(Math.max(0, f - F0), { speed: SPEED_CURVE, outFrames: LEN });
    return { s: lk.scale, r: lk.rotDeg, x: rw.instSpeed * 30 };
  }, { kind: 'arrive', seg: SEG });

  T3.motionProbe('demo10.crt', F0, F0 + LEN, (f) => {
    const ct = T3.fx.crtAt(f, { powerAt: AT_CRT, powerDur: 14, trackingBeats: [F0 + 48, F0 + 104], burstFrames: 10 });
    return { s: ct.power, y: ct.tracking * 100 };
  }, { kind: 'other', seg: SEG });

  let cv, g, w3, w4, w5, crtSrc;
  let glRenderer = null, envRig = null, dofRig = null, s0Scene, s0Cam, s0Meshes = [];
  let aoRig = null, s1Scene, s1Cam, s1Mats = [];
  let laRig = null, s2Scene, s2Cam, s2Parts = [];

  function initThreePanels() {
    const THREE = window.THREE || (window.THREE3 && window.THREE3.THREE);
    if (!THREE || !THREE.WebGLRenderer) return;
    glRenderer = new THREE.WebGLRenderer({ antialias: true, alpha: false, preserveDrawingBuffer: true });
    glRenderer.setSize(568, 340, false);
    if (THREE.ACESFilmicToneMapping != null) {
      glRenderer.toneMapping = THREE.ACESFilmicToneMapping;
      glRenderer.toneMappingExposure = 1.08;
    }

    // Panel 0: fx.env-sweep + fx.dof3d (with foreground transparent glass prism + mid metallic crystal + far torus)
    s0Scene = new THREE.Scene();
    s0Scene.background = new THREE.Color('#06080f');
    s0Cam = new THREE.PerspectiveCamera(36, 568 / 340, 0.5, 40);
    s0Cam.position.set(0, 0.6, 7.2);
    s0Cam.lookAt(0, 0, 0);
    envRig = T3.fx.envSweep.create(glRenderer, s0Scene, { left: 2.6, right: 2.4, top: 1.2, back: 1.8 });

    const glassMat = new THREE.MeshPhysicalMaterial({
      color: 0x88eeff, roughness: 0.08, metalness: 0.1, transparent: true, opacity: 0.52, depthWrite: false,
    });
    const fgGlass = new THREE.Mesh(new THREE.OctahedronGeometry(0.82, 0), glassMat);
    fgGlass.position.set(-1.15, -0.05, 2.9); // view-Z ~ 4.3
    const midMetal = new THREE.Mesh(
      new THREE.IcosahedronGeometry(1.05, 0),
      new THREE.MeshStandardMaterial({ color: 0xe8edf8, roughness: 0.12, metalness: 0.94 })
    );
    midMetal.position.set(0.25, 0.05, 0.2); // view-Z ~ 7.0
    const farGold = new THREE.Mesh(
      new THREE.TorusKnotGeometry(0.95, 0.28, 72, 14),
      new THREE.MeshStandardMaterial({ color: 0xffb84d, roughness: 0.18, metalness: 0.88 })
    );
    farGold.position.set(1.65, 0.2, -2.6); // view-Z ~ 9.8
    s0Scene.add(fgGlass, midMetal, farGold);
    s0Meshes = [fgGlass, midMetal, farGold];
    dofRig = T3.fx.dof3d.create(glRenderer, s0Scene, s0Cam, { width: 568, height: 340, aperture: 95, maxCoc: 15, samples: 64, transparentDepth: 'prepass' });

    // Panel 1: fx.ao3d + fx.color-wave3d (architectural diorama blocks on plinth)
    s1Scene = new THREE.Scene();
    s1Scene.background = new THREE.Color('#dfe4ec');
    s1Cam = new THREE.PerspectiveCamera(34, 568 / 340, 0.5, 50);
    s1Cam.position.set(6.8, 6.2, 8.4);
    s1Cam.lookAt(0, 0.9, 0);
    const amb1 = new THREE.AmbientLight(0xffffff, 1.35);
    const dir1 = new THREE.DirectionalLight(0xfff6e8, 1.45);
    dir1.position.set(5, 9, 6);
    s1Scene.add(amb1, dir1);

    const floorMat = T3.fx.colorWave3d.material({ colA: '#d8dde6', colB: '#232846', rimColor: '#fff5cc', roughness: 0.65 });
    const floor = new THREE.Mesh(new THREE.BoxGeometry(11, 0.4, 11), floorMat);
    floor.position.y = -0.2;
    s1Scene.add(floor);
    s1Mats.push(floorMat);

    const paletteB = ['#ff5e8a', '#4d7cff', '#ffb84d', '#3ad6a8', '#9b6bff'];
    const layout = [[-1.8, 1.1, -1.2, 1.5, 2.2, 1.5], [-0.2, 1.6, -0.4, 1.4, 3.2, 1.4], [1.4, 0.9, -0.8, 1.6, 1.8, 1.6], [-0.9, 0.6, 1.2, 1.8, 1.2, 1.3], [1.1, 1.25, 1.3, 1.3, 2.5, 1.3]];
    layout.forEach((b, idx) => {
      const m = T3.fx.colorWave3d.material({ colA: '#cfd5e0', colB: paletteB[idx], rimColor: '#fff6d4', roughness: 0.42 });
      const mesh = new THREE.Mesh(new THREE.BoxGeometry(b[3], b[4], b[5]), m);
      mesh.position.set(b[0], b[1], b[2]);
      s1Scene.add(mesh);
      s1Mats.push(m);
    });
    aoRig = T3.fx.ao3d.create(glRenderer, s1Scene, s1Cam, { width: 568, height: 340, radius: 1.5, intensity: 0.92, samples: 16 });

    // Panel 2: fx.lineart (exploded mechanical assembly over #f6f5f0 paper)
    s2Scene = new THREE.Scene();
    s2Cam = new THREE.PerspectiveCamera(32, 568 / 340, 0.5, 60);
    s2Cam.position.set(5.4, 4.0, 6.8);
    s2Cam.lookAt(0, 0.2, 0);
    s2Scene.add(new THREE.AmbientLight(0xffffff, 1.6));
    const d2 = new THREE.DirectionalLight(0xffffff, 0.9);
    d2.position.set(4, 8, 5);
    s2Scene.add(d2);
    const mPaperFill = new THREE.MeshLambertMaterial({ color: 0xf1efe8 });
    const mAccentFill = new THREE.MeshLambertMaterial({ color: 0xd96846 });
    const mSlateFill = new THREE.MeshLambertMaterial({ color: 0xc8d2dc });
    const baseHub = new THREE.Mesh(new THREE.CylinderGeometry(1.75, 1.85, 0.65, 24), mPaperFill);
    const midGear = new THREE.Mesh(new THREE.TorusGeometry(1.25, 0.28, 12, 24), mSlateFill);
    midGear.rotation.x = Math.PI * 0.5;
    const corePin = new THREE.Mesh(new THREE.CylinderGeometry(0.52, 0.52, 1.8, 18), mAccentFill);
    const capRing = new THREE.Mesh(new THREE.CylinderGeometry(1.15, 1.15, 0.32, 8), mPaperFill);
    s2Scene.add(baseHub, midGear, corePin, capRing);
    s2Parts = [baseHub, midGear, corePin, capRing];
    laRig = T3.fx.lineart.create(glRenderer, s2Scene, s2Cam, { width: 568, height: 340, ssaa: 2, jitterPasses: 2, paper: '#f6f5f0' });
  }

  T3.register({
    id: SEG, start: F0 / FPS, end: (F0 + LEN) / FPS, z: 0,
    init(layer) {
      cv = T3.el('canvas', { position: 'absolute', left: 0, top: 0, width: '1920px', height: '1080px' }, layer);
      cv.width = 1920; cv.height = 1080; g = cv.getContext('2d');
      w3 = mk(568, 340); w4 = mk(568, 340); w5 = mk(568, 340); crtSrc = mk(568, 340);
      initThreePanels();
    },
    render(t) {
      const f = Math.round(t * FPS);
      g.setTransform(1, 0, 0, 1, 0, 0); g.globalAlpha = 1;
      g.fillStyle = C.bg; g.fillRect(0, 0, 1920, 1080);
      g.fillStyle = C.text; g.font = UI(700, 27);
      g.fillText('lib/motion · page 10 · release R6 Batch 4 · Three.js post, particle-morph, lock-on, retime & CRT', 36, 58);
      g.fillStyle = C.dim; g.font = UI(400, 21);
      g.fillText(`frame ${f} / ${F0 + LEN}   ·   ${FPS} fps   ·   assets/examples/motion`, 1290, 58);

      const panelBox = (i, title, sub) => {
        const [px, py] = P[i];
        g.fillStyle = C.panel; g.fillRect(px, py, PW, PH);
        g.strokeStyle = C.line; g.lineWidth = 1; g.strokeRect(px + 0.5, py + 0.5, PW - 1, PH - 1);
        g.fillStyle = C.cyan; g.font = UI(700, 20); g.fillText(title, px + 16, py + 34);
        g.fillStyle = C.dim; g.font = UI(400, 13.5); g.fillText(sub, px + 16, py + 56);
      };

      // 0 · fx.env-sweep + fx.dof3d
      panelBox(0, 'fx.env-sweep · fx.dof3d', 'PMREM arc strip sweep + spiral DOF + transparent glass prepass');
      {
        const [px, py] = P[0];
        const foc = focusAt(f);
        const swSt = T3.fx.envSweep.at(f, { beats: [AT_ENV + 12, AT_ENV + 60, AT_ENV + 108], sweepSec: 0.85 });
        if (glRenderer && envRig && dofRig) {
          s0Meshes[0].rotation.y = (f - F0) * 0.03;
          s0Meshes[1].rotation.y = -(f - F0) * 0.022;
          s0Meshes[2].rotation.x = (f - F0) * 0.025;
          envRig.update(f, { beats: [AT_ENV + 12, AT_ENV + 60, AT_ENV + 108], sweepSec: 0.85, auraIntensity: 0.8 });
          dofRig.render({ focus: foc, aperture: 95, maxCoc: 15, transparentDepth: 'prepass' }, null);
          g.drawImage(glRenderer.domElement, px + 16, py + 72);
        }
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`sweepX=${swSt.sweepX.toFixed(2)} · focus=${foc.toFixed(1)} · glass depth=prepass`, px + 16, py + 438);
      }

      // 1 · fx.ao3d + fx.color-wave3d
      panelBox(1, 'fx.ao3d · fx.color-wave3d', 'hemisphere contact AO + bilateral blur · 3D colour wavefront');
      {
        const [px, py] = P[1];
        const secondWave = f >= F0 + 78;
        const wOpts = secondWave
          ? { at: F0 + 82, dur: 46, origin: [2.2, 0, 1.8], maxRadius: 10, rimWidth: 1.8, feather: 0.65, rimColor: '#ffffff' }
          : { at: AT_CW3 + 8, dur: 48, origin: [-2.2, 0, -1.6], maxRadius: 10, rimWidth: 1.8, feather: 0.65, rimColor: '#fff5cc' };
        const cwSt = T3.fx.colorWave3d.at(f, wOpts);
        if (glRenderer && aoRig) {
          const ang = 0.68 + 0.18 * Math.sin(((f - F0) / LEN) * TAU);
          s1Cam.position.set(Math.sin(ang) * 9.8, 5.8, Math.cos(ang) * 9.8);
          s1Cam.lookAt(0, 0.9, 0);
          T3.fx.colorWave3d.update(s1Mats, f, wOpts);
          aoRig.render({ intensity: 0.92 }, null);
          g.drawImage(glRenderer.domElement, px + 16, py + 72);
        }
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`ao3d=16-tap bilateral · wave3d r=${cwSt.radius.toFixed(1)} (${(cwSt.progress * 100).toFixed(0)}%)`, px + 16, py + 438);
      }

      // 2 · fx.lineart
      panelBox(2, 'fx.lineart', '3-weight silhouette / occlusion / crease ink over #f6f5f0 paper');
      {
        const [px, py] = P[2];
        const ex = explodeAt(f);
        if (glRenderer && laRig) {
          const rot = (f - F0) * 0.022;
          s2Parts[0].position.y = -0.7 - ex * 0.6; s2Parts[0].rotation.y = rot;
          s2Parts[1].position.y = 0.0 + ex * 0.35; s2Parts[1].rotation.z = -rot * 1.4;
          s2Parts[2].position.y = 0.45 + ex * 1.05; s2Parts[2].rotation.y = rot * 0.8;
          s2Parts[3].position.y = 1.15 + ex * 1.75; s2Parts[3].rotation.y = -rot;
          laRig.render({ jitterPasses: 2 }, null);
          g.drawImage(glRenderer.domElement, px + 16, py + 72);
        }
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`explode=${(ex * 100).toFixed(0)}% · rS=2.5 / rO=1.6 / rC=1.05`, px + 16, py + 438);
      }

      // 3 · fx.particle-morph
      panelBox(3, 'fx.particle-morph', '720 conserved particles · 2D Morton Z-order pairing · shutter streaks');
      {
        const [px, py] = P[3];
        const x = w3.getContext('2d');
        const pm = T3.fx.particleMorph.draw(x, MORPH_POOL, f, {
          transitions: MORPH_TRANS, bg: '#050811', radius: 2.8, halo: 3.2, shutter: 0.75,
        });
        g.drawImage(w3, px + 16, py + 72);
        g.fillStyle = C.dim; g.font = UI(400, 13.5);
        g.fillText(`count=${pm.count} (conserved) · state ${pm.stateA}→${pm.stateB} (${(pm.progress * 100).toFixed(0)}%)`, px + 16, py + 438);
      }

      // 4 · fx.lock-on + time.retime
      panelBox(4, 'fx.lock-on · time.retime', '360°-shutter speed-curve footage blend + 0.20s HUD lock & flash');
      {
        const [px, py] = P[4];
        const x = w4.getContext('2d');
        const rw = T3.retime.draw(x, Math.max(0, f - F0), (srcF) => (cx, cw, ch) => {
          cx.fillStyle = '#061018'; cx.fillRect(0, 0, cw, ch);
          cx.strokeStyle = 'rgba(89,216,255,0.16)'; cx.lineWidth = 1;
          for (let gx = 40; gx < cw; gx += 52) { cx.beginPath(); cx.moveTo(gx, 0); cx.lineTo(gx, ch); cx.stroke(); }
          for (let lane = 0; lane < 4; lane++) {
            const ly = 72 + lane * 64;
            const lx = ((srcF * (14 + lane * 5) + lane * 130) % (cw + 80)) - 40; // motion-ok: scan synthetic source frame index
            cx.fillStyle = lane === 1 ? '#ffc25c' : '#59d8ff';
            cx.beginPath(); cx.arc(lx, ly, 9, 0, TAU); cx.fill();
          }
        }, { speed: SPEED_CURVE, outFrames: LEN, blend: 18 });
        const lk = T3.fx.lockOn(x, f, {
          hits: [AT_LK + 8, AT_LK + 72], dur: 5, holdFrames: 48,
          box: [196, 118, 326, 222], pad: 14, tag: 'TRK-04 LOCK',
          leader: { elbow: [368, 92], to: [528, 92] },
          plate: { x: 374, y: 100, w: 168, h: 54 },
        });
        g.drawImage(w4, px + 16, py + 72);
        g.fillStyle = lk.flash > 0.1 ? C.amber : C.dim; g.font = UI(600, 13.5);
        g.fillText(`retime=${rw.instSpeed.toFixed(1)}x (${rw.samples.length} taps) · lock s=${lk.scale.toFixed(2)} r=${lk.rotDeg.toFixed(0)}°`, px + 16, py + 438);
      }

      // 5 · fx.crt
      panelBox(5, 'fx.crt', 'scanlines + phosphor + YCbCr chroma + VHS tracking + lensWarp barrel');
      {
        const [px, py] = P[5];
        const sx = crtSrc.getContext('2d');
        sx.fillStyle = '#10182c'; sx.fillRect(0, 0, 568, 340);
        const barCols = ['#f2f4f8', '#ffe048', '#48e8ff', '#52e878', '#ff54c8', '#ff4242', '#3a64ff'];
        for (let bi = 0; bi < 7; bi++) {
          sx.fillStyle = barCols[bi];
          sx.fillRect(24 + bi * 74, 28, 74, 156);
        }
        sx.fillStyle = '#0b1020'; sx.fillRect(24, 198, 520, 114);
        sx.strokeStyle = '#48e8ff'; sx.lineWidth = 3; sx.strokeRect(24, 198, 520, 114);
        const sweepX = 48 + 472 * (0.5 - 0.5 * Math.cos(((f - F0) / 48) * TAU));
        sx.fillStyle = '#ffe048'; sx.fillRect(sweepX - 8, 212, 16, 86);
        sx.fillStyle = '#ffffff'; sx.font = UI(800, 32); sx.fillText('CH-04 TAPE PLAY', 132, 266);

        const x = w5.getContext('2d');
        const ct = T3.fx.crt(x, f, {
          src: crtSrc, powerAt: AT_CRT, powerDur: 14,
          trackingBeats: [F0 + 48, F0 + 104], burstFrames: 10,
          barrel: 0.14, scanline: 0.24, phosphor: 0.38, chroma: 5.5,
        });
        g.drawImage(w5, px + 16, py + 72);
        g.fillStyle = ct.tracking > 0.1 ? C.pink : C.dim; g.font = UI(600, 13.5);
        g.fillText(`power=${ct.power.toFixed(2)} · track=${ct.tracking.toFixed(2)} · lensWarp=${ct.usedLensWarp}`, px + 16, py + 438);
      }
    },
  });
})();
