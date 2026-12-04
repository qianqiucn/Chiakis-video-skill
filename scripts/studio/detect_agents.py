"""Which agents can the Studio send the review notes to, right now.

    python -X utf8 detect_agents.py <bridge plugin folder>        (the folder that holds bridge/)

Prints one JSON object:
    sessions     the bridge's registered sessions, newest first (up to 100): the Studio reads standby listeners from it
    claude       the Claude Code sessions running on this machine: [{ session, title, status, cwd }]
    antigravity  the Antigravity conversations the user worked in during the last 24 h: [{ session, title, seen }]
`claude` or `antigravity` is null when it could not be read; the Studio then offers that app as one plain entry.

Where each list comes from:
    claude       `claude agents --json --all` through the bridge's own helper; only interactive sessions
    antigravity  Antigravity's conversation list (~/.gemini/antigravity/conversation_summaries.db), opened read-only
                 with a one-second timeout and closed at once; only top-level conversations (its helpers' own
                 conversations, nesting depth 1 and deeper, are never listed). It is another app's private file: any
                 surprise in it (missing, locked, another shape) gives null, never an error.
STUDIO_AGENTS_FIXTURE=<file.json> ({ "claude": [...], "antigravity": [...] }) replaces both lists: the tests' switch.
"""
from __future__ import annotations

import json
import os
import sqlite3
import sys
from datetime import datetime, timedelta, timezone
from pathlib import Path


def claude_sessions(core) -> list | None:
    try:
        if not core.find_claude_bin():
            return None
        out = []
        for s in core.discover_live_claude_sessions(timeout_sec=6.0):
            if s.get("kind") != "interactive" or not s.get("sessionId"):
                continue
            out.append({"session": str(s["sessionId"]), "title": str(s.get("name") or ""),
                        "status": str(s.get("status") or ""), "cwd": str(s.get("cwd") or "")})
        return out
    except Exception:
        return None


def antigravity_conversations(hours: float = 24.0, limit: int = 6) -> list | None:
    try:
        db = Path.home() / ".gemini" / "antigravity" / "conversation_summaries.db"
        if not db.is_file():
            return None
        cutoff = (datetime.now(timezone.utc) - timedelta(hours=hours)).strftime("%Y-%m-%d %H:%M:%S")
        con = sqlite3.connect(db.as_uri() + "?mode=ro", uri=True, timeout=1.0)
        try:
            rows = con.execute(
                "select conversation_id, title, last_modified_time from conversation_summaries "
                "where nesting_depth = 0 and coalesce(parent_conversation_id, '') = '' and coalesce(killed, 0) = 0 "
                "and substr(last_modified_time, 1, 19) >= ? order by last_modified_time desc limit ?",
                (cutoff, int(limit)),
            ).fetchall()
        finally:
            con.close()
        return [{"session": str(r[0]), "title": str(r[1] or ""), "seen": str(r[2])[:19].replace(" ", "T") + "Z"}
                for r in rows if r[0]]
    except Exception:
        return None


def main() -> int:
    for stream in (sys.stdout, sys.stderr):
        try:
            stream.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass
    out: dict = {"sessions": [], "claude": None, "antigravity": None}
    core = None
    try:
        sys.path.insert(0, sys.argv[1])
        from bridge import core as _core  # noqa: E402
        core = _core
        out["sessions"] = core.list_sessions(include_live_claude=False, limit=100)["registered_sessions"]
    except Exception as exc:
        out["error"] = f"{type(exc).__name__}: {exc}"
    fixture = os.environ.get("STUDIO_AGENTS_FIXTURE")
    if fixture:
        try:
            data = json.loads(Path(fixture).read_text(encoding="utf-8"))
        except Exception:
            data = {}
        out["claude"] = data.get("claude")
        out["antigravity"] = data.get("antigravity")
    else:
        out["claude"] = claude_sessions(core) if core else None
        out["antigravity"] = antigravity_conversations()
    print(json.dumps(out, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    sys.exit(main())
