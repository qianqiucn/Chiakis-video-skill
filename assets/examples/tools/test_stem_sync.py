"""Unit tests for scripts/stem_sync.py: CHIAKI_* env resolution & zero-overlap onset snapping."""
from __future__ import annotations

import importlib.util
import json
import os
import sys
import tempfile
from pathlib import Path

import numpy as np

HERE = Path(__file__).resolve().parent
SKILL = HERE.parents[2]
STEM_SYNC_PATH = SKILL / "scripts" / "stem_sync.py"

spec = importlib.util.spec_from_file_location("stem_sync", str(STEM_SYNC_PATH))
assert spec and spec.loader
SS = importlib.util.module_from_spec(spec)
spec.loader.exec_module(SS)


def test_env_resolution():
    with tempfile.TemporaryDirectory(prefix="chiaki-stemsync-env-") as td:
        tmp_models = Path(td) / "models"
        tmp_models.mkdir()
        fake_py = Path(td) / "python_stub.exe"
        fake_py.write_text("", encoding="utf-8")

        saved = {k: os.environ.get(k) for k in ("CHIAKI_STEM_MODELS", "CHIAKI_STEM_PYTHON", "HF_HOME")}
        try:
            os.environ["CHIAKI_STEM_MODELS"] = str(tmp_models)
            assert SS._default_model_dir() == tmp_models.resolve(), "CHIAKI_STEM_MODELS must take priority"

            os.environ.pop("CHIAKI_STEM_MODELS", None)
            hf_dir = Path(td) / "hf"
            hf_dir.mkdir()
            os.environ["HF_HOME"] = str(hf_dir)
            assert SS._default_model_dir() == (hf_dir.resolve() / "chiaki-stems"), "HF_HOME fallback failed"

            os.environ["CHIAKI_STEM_PYTHON"] = str(fake_py)
            assert SS._resolve_stem_python("") == str(fake_py.resolve()), "CHIAKI_STEM_PYTHON resolution failed"
            assert SS._resolve_stem_python(sys.executable) == str(Path(sys.executable).resolve()), "explicit --stem-python must override env"
        finally:
            for k, v in saved.items():
                if v is None:
                    os.environ.pop(k, None)
                else:
                    os.environ[k] = v

    print("ok   CHIAKI_STEM_MODELS / HF_HOME / CHIAKI_STEM_PYTHON resolution")


def test_snap_zero_overlap_and_schema():
    fps = 24.0
    n_f = 240
    # Synthetic dry-vocal RMS curve: leading silence at frames 10..15 (< -40 dB), audible from frame 16 (-22 dB).
    rms_db = np.full(n_f, -20.0, dtype=np.float32)
    rms_db[10:16] = -55.0

    # Synthetic Whisper JSON designed to trigger every overlap corner case:
    # 1. Word 1 ("b") snaps backward by 4 frames from raw 24 -> onset 20, colliding with Word 0's end_f=24.
    # 2. Word 2 ("c") and Word 3 ("d") sit 2 frames apart (raw 42 and 44) competing for the same onset 42.
    # 3. Cross-segment collision: seg 0 last word ("e") ends at 70, seg 1 first word ("f") snaps back 5 frames
    #    from raw 70 -> onset 65 (also colliding with "e"'s end_f=70).
    # 4. Zero-duration input word ("g", start_f == end_f == 90) must be widened to end >= start + 1.
    synthetic = {
        "fps": fps,
        "segments": [
            {
                "start_s": round(10 / fps, 3),
                "end_s": round(70 / fps, 3),
                "start_f": 10,
                "end_f": 70,
                "text": "a b c d e",
                "words": [
                    {"word": "a", "start_s": round(16 / fps, 3), "end_s": round(24 / fps, 3), "start_f": 16, "end_f": 24},
                    {"word": "b", "start_s": round(24 / fps, 3), "end_s": round(36 / fps, 3), "start_f": 24, "end_f": 36},
                    {"word": "c", "start_s": round(42 / fps, 3), "end_s": round(46 / fps, 3), "start_f": 42, "end_f": 46},
                    {"word": "d", "start_s": round(44 / fps, 3), "end_s": round(55 / fps, 3), "start_f": 44, "end_f": 55},
                    {"word": "e", "start_s": round(60 / fps, 3), "end_s": round(70 / fps, 3), "start_f": 60, "end_f": 70},
                ],
            },
            {
                "start_s": round(70 / fps, 3),
                "end_s": round(110 / fps, 3),
                "start_f": 70,
                "end_f": 110,
                "text": "f g h",
                "words": [
                    {"word": "f", "start_s": round(70 / fps, 3), "end_s": round(82 / fps, 3), "start_f": 70, "end_f": 82},
                    {"word": "g", "start_s": round(90 / fps, 3), "end_s": round(90 / fps, 3), "start_f": 90, "end_f": 90},
                    {"word": "h", "start_s": round(100 / fps, 3), "end_s": round(110 / fps, 3), "start_f": 100, "end_f": 110},
                ],
            },
        ],
    }

    onsets = [16, 20, 42, 60, 65, 100]

    with tempfile.TemporaryDirectory(prefix="chiaki-stemsync-snap-") as td:
        w_json = Path(td) / "vocal_words.json"
        w_json.write_text(json.dumps(synthetic, indent=2), encoding="utf-8")

        out = SS.snap_whisper_to_dry_onsets(w_json, rms_db, onsets, fps)
        reloaded = json.loads(w_json.read_text(encoding="utf-8"))
        assert reloaded == out, "written vocal_words.json must match return payload"

    words = out["words"]
    assert len(words) == 8, f"expected 8 words, got {len(words)}"

    # Verify leading-breath flag on segment 0 (frames 10..15 silent -> audible at frame 16)
    assert out["leading_breath_segments_flagged"] == 1
    assert out["segments"][0]["audible_start_f"] == 16
    assert out["segments"][0]["leading_silence_f"] == 6

    # Check exact expected snaps and overlap clamps
    assert words[1]["start"] == 20, f"word 'b' should snap backward to onset 20, got {words[1]}"
    assert words[0]["end"] == 20, f"word 'a' end must clamp to word 'b' start (20), got {words[0]}"
    assert words[0]["end_f"] == 20 and words[0]["end_s"] == round(20 / fps, 3)

    assert words[2]["start"] == 42 and words[3]["start"] > words[2]["start"], (
        f"competing words 'c' and 'd' must stay strictly increasing: {words[2]} vs {words[3]}"
    )
    assert words[2]["end"] <= words[3]["start"], f"overlap between 'c' and 'd': {words[2]} vs {words[3]}"

    assert words[5]["start"] == 65, f"word 'f' should snap backward to onset 65, got {words[5]}"
    assert words[4]["end"] == 65, f"cross-segment word 'e' end must clamp to word 'f' start (65), got {words[4]}"
    assert words[4]["end_f"] == 65 and words[4]["end_s"] == round(65 / fps, 3)

    # Global invariants across top-level words and nested segments[*].words
    seg_words = [w for seg in out["segments"] for w in seg["words"]]
    assert len(seg_words) == len(words)
    for idx, (tw, sw) in enumerate(zip(words, seg_words)):
        assert tw == sw, f"word {idx} out of sync between top-level words and segments[*].words"
        assert isinstance(tw["start"], int) and isinstance(tw["end"], int)
        assert tw["start"] == tw["start_f"] and tw["end"] == tw["end_f"]
        assert tw["end"] >= tw["start"] + 1, f"word {idx} has non-positive duration: {tw}"
        if idx > 0:
            prev = words[idx - 1]
            assert prev["start"] < tw["start"], f"non-increasing starts at {idx}: {prev} -> {tw}"
            assert prev["end"] <= tw["start"], f"overlap at {idx}: {prev} -> {tw}"

    print("ok   snap_whisper_to_dry_onsets: 0 overlaps (same-seg & cross-seg), monotonic starts, synced schema")


def main() -> int:
    print("# test_stem_sync.py")
    test_env_resolution()
    test_snap_zero_overlap_and_schema()
    print("# test_stem_sync.py: 2 passed, 0 failed")
    return 0


if __name__ == "__main__":
    sys.exit(main())
