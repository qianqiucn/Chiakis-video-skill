# Render-side & audio tools examples (`assets/examples/tools/`)

Self-contained verification pages and test runners for the three render/timing tools in `scripts/`:

1. **`gl_watch/`** — WebGL context-loss watch (`scripts/_cdp.mjs`, `scripts/render_fast.mjs`, `scripts/snap.mjs`):
   - `index.html`: 1920×1080 template page drawing a WebGL frame counter. Query params:
     - `lose=<frame>`: dispatches a synthetic passive `webglcontextlost` event on the WebGL canvas at `<frame>` (on hardware GPU; add `&lose_always=1` to also fault on CPU software fallback).
     - `forget=<frame>`: calls `WEBGL_lose_context.loseContext()` deliberately at `<frame>` (counted in `window.__T3_GL.deliberate`, never `lost`).
   - `test_gl_watch.mjs`: runs clean, `lose`, `forget`, repeated-loss abort, and `snap.mjs` checks through `scripts/run_queue.py web`.

2. **`readcheck/`** — opt-in reading-time check (`scripts/readcheck.mjs` + `T3.read` in `assets/template/engine.js`):
   - `ok.html`: DOM lyric held long enough (`OK`, exit `0`).
   - `short.html`: DOM lyric held too briefly (`SHORT`, exit `1`).
   - `typed.html`: per-character spans typed out progressively (`OK` judged on final text from completion frame, exit `0`).
   - `texture.html`: 3-frame flash text marked `data-read="texture"` (`OK (texture)`, exit `0`).
   - `offscreen.html`: text extending past the 1920×1080 stage (`NEVER FULLY VISIBLE`, exit `1`).
   - `canvas.html`: canvas-drawn text reported via `T3.read(...)` (`OK`, exit `0`).
   - `empty.html`: stage with no readable text (`exit 2`).
   - `test_readcheck.mjs`: runs `scripts/readcheck.mjs` via `scripts/run_queue.py web` across all seven pages and verifies verdicts and exit codes.

3. **`test_stem_sync.py`** — verifies `scripts/stem_sync.py` module loading, `CHIAKI_*` environment variable resolution (`CHIAKI_STEM_MODELS`, `CHIAKI_STEM_PYTHON`), and `snap_whisper_to_dry_onsets` on synthetic `vocal_words.json` inputs (zero adjacent word overlaps across same-segment and cross-segment boundaries, strictly increasing starts, `end >= start + 1`, synced `end`/`end_f`/`end_s` in `words` and `segments[*].words`, and leading-breath flagging).
