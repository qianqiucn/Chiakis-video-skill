"""chiaki_guard.py — portable PreToolUse studio guardrail for Chiaki's-video-skill.

Enforces three high-value invariants at runtime (stdin JSON -> exit 0 allow / exit 2 block with reason):
  1. Scoped `chiaki-*` subagent calls must carry verbatim persona injection (`你的身份：` or `你是「...」：`),
     temperament (`性格：`), explicit craft/brief reference, a pinned two-tier `Model` (Pro = "inherit", running
     on the coordinator's neon; Flash = "pro", the host's hydrogen; "flash"/"flash_lite" run at a lower thinking
     level and are blocked; references/production.md §6), and must not route review/verify/QC/score tasks to
     writable `chiaki-builder`.
  2. Headless-Chrome CLI scripts (`snap.mjs`, `snap_clean.mjs`, `render_fast.mjs`, `qa.mjs`,
     `motion_lint.mjs --curves`) must run through `scripts/run_queue.py web`.
  3. Video Swarm `swarm(action="add")` calls may only come from the coordinator (Swarm workers cannot spawn
     nested workers; rules/AGENTS.md §4), must use `workspace="inherit"`, cannot put blind Pitch or final
     review/scoring roles on the public board, must pin a named tier model (not `model="inherit"`), and must
     carry persona, temperament, and craft/brief references.

Run self-test:
  python -X utf8 hooks/chiaki_guard.py --self-test
"""
from __future__ import annotations

import json
import os
from pathlib import Path
import re
import sys
import tempfile

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

VALID_MODELS = {"inherit", "pro"}   # Pro tier = "inherit" (coordinator on neon), Flash tier = "pro" (host's hydrogen)
LOW_MODELS = {"flash", "flash_lite"}  # lower thinking level: never used
CHIAKI_TYPES = {"chiaki-writer", "chiaki-builder", "chiaki-reviewer"}  # tool-scoped plugin agents (agents/*.md)
OTHER_SKILL_RE = re.compile(r"(quickcut-rank-video|antigravity-adapter\.md|角色小传)", re.I)
STUDIO_EXTRA_RE = re.compile(r"(quality-bar\.md|personas\.md|production\.md|score_brief|质检|执行导演|修改员|审片|评分)", re.I)
READ_ONLY_RE = re.compile(r"(只读|严禁修改|不改任何文件|read-only|read only|edit no file)", re.I)
REVIEW_ROLE_RE = re.compile(r"(审片|复核|质检|评分|打分|看样|review|verify|verifier|qc|score|scorer|dailies)", re.I)
SWARM_VIDEO_RE = re.compile(
    r"(chiaki|seg_[\w-]+|T3_CONFIG|T3\.register|crafts\.md|house-style\.md|motion-library\.md"
    r"|REVIEW_BRIEF|SCORE_BRIEF|PITCH_BRIEF|brief_[\w-]+|depth_relief|mgaudio"
    r"|剪辑合成师|平面设计师|3D\s*工程师|声音设计师|审片员|评分员|提案会|分镜)",
    re.I,
)
SWARM_FORBIDDEN_REVIEW_RE = re.compile(
    r"(终审|三视角审片|审片员|对抗复核|复核员|独立评分|独立打分|评分员|\breviewer\b|\bverifier\b|\bscorer\b)",
    re.I,
)
SWARM_FORBIDDEN_PITCH_RE = re.compile(
    r"(提案会|媒介设计师|演出策划|摄影指导|创意总监|\bpitch\b|PITCH_BRIEF)",
    re.I,
)
SWARM_REVIEW_BRIEF_RE = re.compile(r"(REVIEW_BRIEF|SCORE_BRIEF|score_brief\.md)", re.I)
PERSONA_RE = re.compile(r"(你的身份[:：]|你是「[^」]+」[:：]|你是工作室的)")
TEMPERAMENT_RE = re.compile(r"性格[:：]")
CRAFT_OR_BRIEF_RE = re.compile(r"(crafts\.md|house-style\.md|quality-bar\.md|motion-library\.md|brief|REVIEW_BRIEF|SCORE_BRIEF|pitch|storyboard)", re.I)
BROWSER_CLI_RE = re.compile(r"\b(snap|snap_clean|render_fast|qa)\.mjs\b", re.I)
LINT_CURVES_RE = re.compile(r"\bmotion_lint\.mjs\b.*--curves\b", re.I)
BLENDER_CLI_RE = re.compile(r"(^|[\s\"'/\\])blender(\.exe)?[\s\"']+-b\b", re.I)
QUEUE_RE = re.compile(r"\brun_queue\.py\b", re.I)
SWARM_ASSIGN_RE = re.compile(
    r"You have just started\.\s+Your assignment\s*\(recorded on the board as #"
)
SWARM_AT_NAME_RE = re.compile(
    r"\(recorded on the board as #\S+\s+for\s+@([^\s),:：;；]+)"
)


def _iter_swarm_members(data: object) -> list[tuple[str, dict]]:
    """Extract (member_name, entry_dict) pairs from members.json."""
    out: list[tuple[str, dict]] = []
    if isinstance(data, dict):
        inner = data.get("members")
        if isinstance(inner, list) or (
            isinstance(inner, dict)
            and "conversation_id" not in inner
            and "conversationId" not in inner
            and "role" not in inner
        ):
            out.extend(_iter_swarm_members(inner))
            for k, v in data.items():
                if (
                    k != "members"
                    and isinstance(v, dict)
                    and ("conversation_id" in v or "conversationId" in v or "role" in v)
                ):
                    out.append((str(v.get("name") or k or "").strip(), v))
            return out
        for k, v in data.items():
            if isinstance(v, dict):
                name = str(v.get("name") or k or "").strip()
                out.append((name, v))
    elif isinstance(data, list):
        for v in data:
            if isinstance(v, dict):
                name = str(v.get("name") or v.get("id") or "").strip()
                out.append((name, v))
    return out


def _entry_text(entry: dict) -> str:
    val = entry.get("content")
    if isinstance(val, str):
        return val
    if isinstance(val, list):
        parts: list[str] = []
        for item in val:
            if isinstance(item, str):
                parts.append(item)
            elif isinstance(item, dict):
                t = item.get("text") or item.get("content")
                if isinstance(t, str):
                    parts.append(t)
        return "\n".join(parts)
    if isinstance(val, dict):
        t = val.get("text") or val.get("content")
        if isinstance(t, str):
            return t
    for k in ("text", "message"):
        v = entry.get(k)
        if isinstance(v, str):
            return v
    return ""


def _extract_brain_and_cid(payload: dict) -> tuple[Path | None, str, Path | None]:
    cid = str(payload.get("conversationId") or payload.get("conversation_id") or "").strip()
    art_raw = str(payload.get("artifactDirectoryPath") or payload.get("artifact_directory_path") or "").strip()
    tr_raw = str(payload.get("transcriptPath") or payload.get("transcript_path") or "").strip()
    brain_dir: Path | None = None
    tr_path: Path | None = Path(tr_raw) if tr_raw else None

    if art_raw:
        ap = Path(art_raw)
        if cid and cid in ap.parts:
            idx = ap.parts.index(cid)
            if idx >= 1:
                brain_dir = Path(*ap.parts[:idx])
        elif ap.name:
            if not cid:
                cid = ap.name
            brain_dir = ap.parent

    if tr_path is not None:
        parts = tr_path.parts
        sysgen_idx = -1
        for i, part in enumerate(parts):
            if part == ".system_generated":
                sysgen_idx = i
        if sysgen_idx >= 2:
            cid_dir = Path(*parts[:sysgen_idx])
            if not cid:
                cid = cid_dir.name
            if brain_dir is None:
                brain_dir = cid_dir.parent
        elif brain_dir is None and len(parts) >= 3:
            if cid and tr_path.parent.name == cid:
                brain_dir = tr_path.parent.parent
            elif not cid:
                cid = tr_path.parent.name
                brain_dir = tr_path.parent.parent

    if tr_path is None and brain_dir is not None and cid:
        cand = brain_dir / cid / ".system_generated" / "logs" / "transcript.jsonl"
        try:
            if cand.is_file():
                tr_path = cand
        except OSError:
            pass

    return brain_dir, cid, tr_path


def _read_transcript_assignment(tr_path: Path | None) -> tuple[bool, str, str]:
    """Read up to the first 24 lines of transcript.jsonl looking ONLY for SYSTEM_MESSAGE assignments."""
    if tr_path is None:
        return False, "", ""
    try:
        with tr_path.open("r", encoding="utf-8", errors="replace") as f:
            for idx, raw_line in enumerate(f):
                if idx >= 24:
                    break
                line = raw_line.strip()
                if not line:
                    continue
                try:
                    entry = json.loads(line)
                except Exception:
                    continue
                if not isinstance(entry, dict):
                    continue
                if entry.get("type") != "SYSTEM_MESSAGE":
                    continue
                src = entry.get("source")
                if src is not None and str(src).strip() != "" and str(src).strip().upper() != "SYSTEM":
                    continue
                content = _entry_text(entry)
                if SWARM_ASSIGN_RE.search(content):
                    m = SWARM_AT_NAME_RE.search(content)
                    label = m.group(1) if m else "worker"
                    return True, label, content[:1000]
    except OSError:
        return False, "", ""
    return False, "", ""


def _detect_swarm_worker(payload: dict) -> tuple[bool, str, str]:
    """Detect whether the current hook caller is a Swarm worker (not the coordinator).

    Returns (is_worker, caller_label, session_context_text). Any IO/JSON error fails open.
    """
    if not isinstance(payload, dict):
        return False, "", ""

    brain_dir, cid, tr_path = _extract_brain_and_cid(payload)

    # 1. Explicit payload fields (host-supplied or test override)
    explicit_label = ""
    for rk in ("swarmRole", "memberRole", "agentRole"):
        rv = str(payload.get(rk) or "").strip()
        if rv and rv.lower() != "coordinator":
            explicit_label = rv
            break
    if not explicit_label and payload.get("isSubagent") is True:
        explicit_label = "subagent"
    if not explicit_label:
        for pk in ("parentConversationId", "parent_conversation_id"):
            if str(payload.get(pk) or "").strip():
                explicit_label = "worker"
                break
    if explicit_label:
        _, tr_label, tr_ctx = _read_transcript_assignment(tr_path)
        return True, (tr_label or explicit_label), (tr_ctx or explicit_label)

    # 2. Disk check: own members.json (coordinator fast-path) vs parent coordinator's members.json
    if brain_dir is not None and cid:
        own_members = brain_dir / cid / ".system_generated" / "swarm" / "members.json"
        try:
            if own_members.is_file():
                data = json.loads(own_members.read_text(encoding="utf-8", errors="replace"))
                for _mname, entry in _iter_swarm_members(data):
                    ecid = str(entry.get("conversation_id") or entry.get("conversationId") or "").strip()
                    erole = str(entry.get("role") or "").strip().lower()
                    if ecid == cid and erole == "coordinator":
                        return False, "coordinator", ""
        except Exception:
            pass

        try:
            with os.scandir(brain_dir) as it:
                for d in it:
                    try:
                        if not d.is_dir(follow_symlinks=False) or d.name == cid:
                            continue
                        mpath = Path(d.path) / ".system_generated" / "swarm" / "members.json"
                        if not mpath.is_file():
                            continue
                        data = json.loads(mpath.read_text(encoding="utf-8", errors="replace"))
                        for mname, entry in _iter_swarm_members(data):
                            ecid = str(entry.get("conversation_id") or entry.get("conversationId") or "").strip()
                            erole = str(entry.get("role") or "").strip().lower()
                            if ecid == cid and erole != "coordinator":
                                label = mname or erole or "worker"
                                title = str(entry.get("title") or "").strip()
                                ctx_parts = [
                                    title,
                                    mname,
                                    str(entry.get("brief") or "").strip(),
                                    str(entry.get("description") or "").strip(),
                                ]
                                _, _tr_label, tr_ctx = _read_transcript_assignment(tr_path)
                                if tr_ctx:
                                    ctx_parts.append(tr_ctx)
                                ctx = " ".join(p for p in ctx_parts if p)
                                return True, label, ctx
                    except Exception:
                        continue
        except OSError:
            pass

    # 3. Transcript fallback (first 24 lines, SYSTEM_MESSAGE only)
    hit, tr_label, tr_ctx = _read_transcript_assignment(tr_path)
    if hit:
        return True, tr_label, tr_ctx

    return False, "", ""


def evaluate(payload: dict) -> tuple[bool, str]:
    tc = payload.get("toolCall") if isinstance(payload.get("toolCall"), dict) else {}
    tool = str(tc.get("name") or payload.get("tool_name") or payload.get("tool") or "").strip()
    inp = tc.get("args") or tc.get("arguments") or payload.get("tool_input") or payload.get("input") or {}
    if isinstance(inp, str):
        try:
            inp = json.loads(inp)
        except Exception:
            inp = {}
    if not isinstance(inp, dict):
        return True, ""

    if tool == "swarm":
        action = str(inp.get("action") or "").strip().lower()
        if action != "add":
            return True, ""
        wname = str(inp.get("name") or "").strip()
        brief = str(inp.get("brief") or "")
        wspace = str(inp.get("workspace") or "").strip().lower()
        wmodel = str(inp.get("model") or "").strip().lower()
        is_worker, caller_label, worker_ctx = _detect_swarm_worker(payload)
        # Zero false positives on unrelated non-video swarms
        is_video_swarm = bool(
            SWARM_VIDEO_RE.search(f"{wname}\n{brief}")
            or (is_worker and SWARM_VIDEO_RE.search(worker_ctx))
        )
        if not is_video_swarm:
            return True, ""
        if is_worker:
            who = caller_label or "worker"
            return False, (
                f"[chiaki_guard] Blocked: Swarm worker '{who}' cannot call `swarm(action='add')` "
                f"to spawn nested worker '{wname}' (rules/AGENTS.md §4「只有总导演加人」). "
                "Post on the Swarm board to ask `@coordinator` to add any extra worker."
            )
        if wspace in ("share", "branch"):
            return False, (
                f"[chiaki_guard] Blocked: video Swarm worker '{wname}' used workspace={wspace!r}. "
                "Video projects carry heavy PNG/sequence/WAV assets and MUST use workspace='inherit' "
                "(rely on disjoint craft file ownership instead of branching)."
            )
        head = f"{wname}\n{brief[:280]}"
        if SWARM_FORBIDDEN_PITCH_RE.search(head):
            return False, (
                f"[chiaki_guard] Blocked: blind Pitch role '{wname}' cannot run on the public Swarm board "
                "(writers would see each other's pitches). Use `invoke_subagent(TypeName='chiaki-writer')` or `pitch.py`."
            )
        if SWARM_FORBIDDEN_REVIEW_RE.search(head) or SWARM_REVIEW_BRIEF_RE.search(brief):
            return False, (
                f"[chiaki_guard] Blocked: final review / verify / independent scoring role '{wname}' cannot run "
                "as a writable Swarm worker. Dispatch physically read-only `invoke_subagent(TypeName='chiaki-reviewer')`."
            )
        if wmodel == "inherit":
            return False, (
                f"[chiaki_guard] Blocked: Swarm worker '{wname}' passed model='inherit'. "
                "Pin the tier by name: Pro = 'gemini-4-neon-xhigh', Flash = 'gemini-4-hydrogen-xhigh' (references/production.md §7)."
            )
        if not (PERSONA_RE.search(brief) and TEMPERAMENT_RE.search(brief)):
            return False, (
                f"[chiaki_guard] Blocked: Swarm worker '{wname}' brief missing verbatim persona & temperament injection "
                "(`你的身份：...性格：...` or `你是「...」：...性格：...` from references/personas.md)."
            )
        if not CRAFT_OR_BRIEF_RE.search(brief):
            return False, (
                f"[chiaki_guard] Blocked: Swarm worker '{wname}' brief missing craft card / brief reference "
                "(attach references/crafts.md + concrete brief & owned file list)."
            )
        return True, ""

    if tool == "invoke_subagent":
        tname = str(inp.get("TypeName") or inp.get("type_name") or "").strip()
        role = str(inp.get("Role") or inp.get("role") or "")
        prompt = str(inp.get("Prompt") or inp.get("prompt") or "")
        model = str(inp.get("Model") or inp.get("model") or "").strip()
        if tname in CHIAKI_TYPES:
            if tname == "chiaki-builder" and REVIEW_ROLE_RE.search(role):
                return False, (
                    f"[chiaki_guard] Blocked: role '{role}' is a review/QC/scoring role and MUST use "
                    "physically read-only `chiaki-reviewer`, never writable `chiaki-builder`."
                )
        else:
            studio_text = f"{role}\n{prompt}"
            if OTHER_SKILL_RE.search(studio_text):
                return True, ""  # another video skill's call: its own guard owns its tiers and personas
            if not (SWARM_VIDEO_RE.search(studio_text) or STUDIO_EXTRA_RE.search(studio_text) or PERSONA_RE.search(prompt)):
                return True, ""
            tname = tname or "subagent"
            if REVIEW_ROLE_RE.search(role) and not READ_ONLY_RE.search(prompt):
                return False, (
                    f"[chiaki_guard] Blocked: role '{role}' is a review/QC/scoring role: dispatch the physically "
                    "read-only `chiaki-reviewer`, or state in the Prompt that it is read-only and edits no file "
                    "(只读：严禁修改任何文件)."
                )
        if model.lower() in LOW_MODELS:
            return False, (
                f"[chiaki_guard] Blocked: `{tname}` asked for Model={model!r}, which runs at a lower thinking level. "
                "The studio uses two tiers at the highest level (references/production.md §6): "
                "Pro = 'inherit' (the coordinator must run on neon), Flash = 'pro' (the host's hydrogen)."
            )
        if model not in VALID_MODELS:
            return False, (
                f"[chiaki_guard] Blocked: `{tname}` call missing explicit pinned Model "
                f"(got {model!r}; expected 'inherit' for Pro or 'pro' for Flash per references/production.md §6)."
            )
        if not (PERSONA_RE.search(prompt) and TEMPERAMENT_RE.search(prompt)):
            return False, (
                f"[chiaki_guard] Blocked: `{tname}` prompt missing verbatim persona & temperament injection "
                "(`你的身份：...性格：...` or `你是「...」：...性格：...` from references/personas.md)."
            )
        if not CRAFT_OR_BRIEF_RE.search(prompt):
            return False, (
                f"[chiaki_guard] Blocked: `{tname}` prompt missing craft card / brief reference "
                "(attach references/crafts.md + brief/REVIEW_BRIEF/SCORE_BRIEF)."
            )
        return True, ""

    if tool == "run_command":
        cmd = str(inp.get("CommandLine") or inp.get("command") or "")
        if not cmd:
            return True, ""
        # Exempt pure syntax/help/read-only inspection commands
        if re.search(r"(?:--check\b|--help\b|\s-h\b|--check-library\b|--version\b)", cmd, re.I):
            return True, ""
        needs_queue = bool(
            (re.search(r"\b(?:node(?:\.exe)?|powershell(?:\.exe)?)\b", cmd, re.I) and (BROWSER_CLI_RE.search(cmd) or LINT_CURVES_RE.search(cmd)))
            or BLENDER_CLI_RE.search(cmd)
        )
        if needs_queue and not QUEUE_RE.search(cmd):
            return False, (
                "[chiaki_guard] Blocked: headless Chrome (`snap.mjs`, `snap_clean.mjs`, `render_fast.mjs`, "
                "`qa.mjs`, `motion_lint.mjs --curves`) and headless Blender (`blender -b`) MUST run through `scripts/run_queue.py`."
            )
        return True, ""

    return True, ""


def self_test() -> int:
    cases = [
        ("allow unrelated subagent", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "research", "Prompt": "hi"}}, True),
        ("leave another skill's flash call to its own guard", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "self", "Model": "flash", "Role": "3D 工程师", "Prompt": "你的身份：x。性格：y。读 C:/skills/quickcut-rank-video/references/crafts.md"}}, True),
        ("block missing model", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "self", "Role": "Edit", "Prompt": "你的身份：x。性格：y。读 crafts.md"}}, False),
        ("allow inherit model (Pro tier)", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "self", "Model": "inherit", "Role": "Edit", "Prompt": "你的身份：x。性格：y。读 crafts.md"}}, True),
        ("block flash model (low thinking level)", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "self", "Model": "flash", "Role": "Edit", "Prompt": "你的身份：x。性格：y。读 crafts.md"}}, False),
        ("block flash_lite model", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "self", "Model": "flash_lite", "Role": "质检", "Prompt": "你的身份：x。性格：y。只读：严禁修改任何文件。读 quality-bar.md"}}, False),
        ("block naked prompt", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "self", "Model": "pro", "Role": "Edit", "Prompt": "fix seg.js reading crafts.md"}}, False),
        ("block missing craft", {"tool_name": "invoke_subagent", "tool_input": {"Model": "pro", "Role": "剪辑合成师", "Prompt": "你的身份：x。性格：y。"}}, False),
        ("block reviewer without read-only", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "self", "Model": "pro", "Role": "终审技术审片员", "Prompt": "你的身份：x。性格：y。读 crafts.md"}}, False),
        ("allow valid builder", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "self", "Model": "pro", "Role": "Act1 剪辑合成师", "Prompt": "你的身份：工作室的2D动效剪辑合成师。性格：对画面有洁癖。先读 crafts.md 与 brief_a.md"}}, True),
        ("allow valid writer (no TypeName)", {"tool_name": "invoke_subagent", "tool_input": {"Model": "inherit", "Role": "媒介设计师", "Prompt": "你是「媒介设计师」：专门把片子放进一种媒介。性格：执着纯粹。先读 house-style.md"}}, True),
        ("allow valid reviewer", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "self", "Model": "pro", "Role": "独立成片评分员", "Prompt": "你的身份：资深动态设计评委。性格：下手要狠。只读：严禁修改任何文件。读 SCORE_BRIEF.md"}}, True),
        ("custom: block missing model", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "chiaki-builder", "Role": "Edit", "Prompt": "你的身份：x。性格：y。读 crafts.md"}}, False),
        ("custom: allow inherit model (Pro tier)", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "chiaki-builder", "Model": "inherit", "Role": "Edit", "Prompt": "你的身份：x。性格：y。读 crafts.md"}}, True),
        ("custom: block flash model (low thinking level)", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "chiaki-builder", "Model": "flash", "Role": "Edit", "Prompt": "你的身份：x。性格：y。读 crafts.md"}}, False),
        ("custom: block flash_lite model", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "chiaki-reviewer", "Model": "flash_lite", "Role": "质检", "Prompt": "你的身份：x。性格：y。读 quality-bar.md"}}, False),
        ("custom: block naked prompt", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "chiaki-builder", "Model": "pro", "Role": "Edit", "Prompt": "fix seg.js reading crafts.md"}}, False),
        ("custom: block missing craft", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "chiaki-builder", "Model": "pro", "Role": "Edit", "Prompt": "你的身份：x。性格：y。"}}, False),
        ("custom: block builder doing review", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "chiaki-builder", "Model": "pro", "Role": "终审技术审片员", "Prompt": "你的身份：x。性格：y。读 crafts.md"}}, False),
        ("custom: allow valid builder", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "chiaki-builder", "Model": "pro", "Role": "Act1 剪辑合成师", "Prompt": "你的身份：工作室的2D动效剪辑合成师。性格：对画面有洁癖。先读 crafts.md 与 brief_a.md"}}, True),
        ("custom: allow valid writer", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "chiaki-writer", "Model": "pro", "Role": "媒介设计师", "Prompt": "你是「媒介设计师」：专门把片子放进一种媒介。性格：执着纯粹。先读 house-style.md"}}, True),
        ("custom: allow valid reviewer", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "chiaki-reviewer", "Model": "pro", "Role": "独立成片评分员", "Prompt": "你的身份：资深动态设计评委。性格：下手要狠。读 SCORE_BRIEF.md"}}, True),
        ("block unqueued snap", {"tool_name": "run_command", "tool_input": {"CommandLine": "node scripts/snap.mjs web/index.html out 0-10"}}, False),
        ("block unqueued curves", {"tool_name": "run_command", "tool_input": {"CommandLine": "node scripts/motion_lint.mjs web/index.html --curves"}}, False),
        ("allow static lint", {"tool_name": "run_command", "tool_input": {"CommandLine": "node scripts/motion_lint.mjs web/index.html"}}, True),
        ("allow queued snap", {"tool_name": "run_command", "tool_input": {"CommandLine": "python -X utf8 scripts/run_queue.py web --lane a -- node scripts/snap.mjs web/index.html out 0-10"}}, True),
        ("block unqueued blender", {"tool_name": "run_command", "tool_input": {"CommandLine": "blender -b --python scripts/blender/depth_relief.py -- --image a.png"}}, False),
        ("allow queued blender", {"tool_name": "run_command", "tool_input": {"CommandLine": "python -X utf8 scripts/run_queue.py blender --lane r -- blender -b --python scripts/blender/depth_relief.py -- --image a.png"}}, True),
        ("allow non-video swarm", {"toolCall": {"name": "swarm", "args": {"action": "add", "name": "api-fix", "workspace": "share", "brief": "Fix OAuth refresh token bug in backend/auth.py"}}}, True),
        ("block video swarm share workspace", {"toolCall": {"name": "swarm", "args": {"action": "add", "name": "edit-a", "workspace": "share", "brief": "你的身份：剪辑合成师。性格：挑剔。读 crafts.md，负责 seg_a.js"}}}, False),
        ("block video swarm blind pitch", {"toolCall": {"name": "swarm", "args": {"action": "add", "name": "pitch-med", "brief": "你是「媒介设计师」：提案会编剧。性格：纯粹。读 PITCH_BRIEF.md"}}}, False),
        ("block video swarm final reviewer", {"toolCall": {"name": "swarm", "args": {"action": "add", "name": "reviewer-tech", "brief": "你的身份：终审技术审片员。性格：一丝不苟。读 REVIEW_BRIEF.md"}}}, False),
        ("block video swarm naked brief", {"toolCall": {"name": "swarm", "args": {"action": "add", "name": "design-a", "brief": "Write seg_a_design.js using crafts.md"}}}, False),
        ("allow valid video swarm builder", {"toolCall": {"name": "swarm", "args": {"action": "add", "name": "edit-a", "workspace": "inherit", "brief": "你的身份：工作室的2D动效剪辑合成师。性格：对画面有洁癖。先读 references/crafts.md 与 brief_a.md，只写 seg_a.js 与 a_handoff.js。"}}}, True),
    ]

    valid_video_add_tc = {
        "name": "swarm",
        "args": {
            "action": "add",
            "name": "edit-b",
            "workspace": "inherit",
            "model": "gemini-4-neon-xhigh",
            "brief": "你的身份：工作室的2D动效剪辑合成师。性格：对画面有洁癖。先读 references/crafts.md 与 brief_b.md，只写 seg_b.js。",
        },
    }

    with tempfile.TemporaryDirectory() as tmp:
        brain = Path(tmp) / "brain"

        def _write_json(path: Path, obj: object) -> None:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(json.dumps(obj, ensure_ascii=False), encoding="utf-8")

        def _write_jsonl(path: Path, rows: list[dict]) -> None:
            path.parent.mkdir(parents=True, exist_ok=True)
            path.write_text(
                "\n".join(json.dumps(r, ensure_ascii=False) for r in rows) + "\n",
                encoding="utf-8",
            )

        # Fixture 1: Video Swarm coordinator + fork worker (in members.json, no SYSTEM_MESSAGE)
        coord_id = "11111111-1111-1111-1111-111111111111"
        fork_worker_id = "22222222-2222-2222-2222-222222222222"
        _write_json(
            brain / coord_id / ".system_generated" / "swarm" / "members.json",
            {
                "coordinator": {"conversation_id": coord_id, "role": "coordinator", "title": "总导演"},
                "edit-a": {"conversation_id": fork_worker_id, "role": "worker", "title": "Act1 剪辑合成师"},
            },
        )
        coord_tr = brain / coord_id / ".system_generated" / "logs" / "transcript.jsonl"
        _write_jsonl(coord_tr, [{"type": "USER_INPUT", "source": "USER", "content": "开始做这部短片"}])
        fork_worker_tr = brain / fork_worker_id / ".system_generated" / "logs" / "transcript.jsonl"
        _write_jsonl(fork_worker_tr, [{"type": "USER_INPUT", "source": "USER", "content": "开始做这部短片"}])

        # Fixture 2: Worker identified solely via transcriptPath SYSTEM_MESSAGE
        tr_worker_id = "33333333-3333-3333-3333-333333333333"
        tr_worker_path = brain / tr_worker_id / ".system_generated" / "logs" / "transcript.jsonl"
        _write_jsonl(
            tr_worker_path,
            [
                {
                    "type": "SYSTEM_MESSAGE",
                    "source": "SYSTEM",
                    "content": "You have just started. Your assignment (recorded on the board as #2 for @edit-a). Read references/crafts.md and write seg_a.js.",
                }
            ],
        )

        # Fixture 3: Video worker trying to spawn a generic non-video helper (video keywords only in worker assignment)
        gen_worker_id = "44444444-4444-4444-4444-444444444444"
        gen_worker_path = brain / gen_worker_id / ".system_generated" / "logs" / "transcript.jsonl"
        _write_jsonl(
            gen_worker_path,
            [
                {
                    "type": "SYSTEM_MESSAGE",
                    "source": "SYSTEM",
                    "content": "You have just started. Your assignment (recorded on the board as #3 for @helper-a). Follow crafts.md and build seg_a.js.",
                }
            ],
        )

        # Fixture 4: Unrelated non-video coding Swarm worker (FastAPI auth)
        code_coord_id = "55555555-5555-5555-5555-555555555555"
        code_worker_id = "66666666-6666-6666-6666-666666666666"
        _write_json(
            brain / code_coord_id / ".system_generated" / "swarm" / "members.json",
            {
                "coordinator": {"conversation_id": code_coord_id, "role": "coordinator", "title": "Backend Lead"},
                "auth-fix": {"conversation_id": code_worker_id, "role": "worker", "title": "Fix FastAPI auth"},
            },
        )
        code_worker_tr = brain / code_worker_id / ".system_generated" / "logs" / "transcript.jsonl"
        _write_jsonl(
            code_worker_tr,
            [
                {
                    "type": "SYSTEM_MESSAGE",
                    "source": "SYSTEM",
                    "content": "You have just started. Your assignment (recorded on the board as #1 for @auth-fix). Fix FastAPI JWT middleware and OAuth refresh.",
                }
            ],
        )

        # Fixture 5: Coordinator who read a worker's transcript in a GENERIC tool output (no members.json yet)
        readlog_coord_id = "77777777-7777-7777-7777-777777777777"
        readlog_coord_tr = brain / readlog_coord_id / ".system_generated" / "logs" / "transcript.jsonl"
        _write_jsonl(
            readlog_coord_tr,
            [
                {"type": "USER_INPUT", "source": "USER", "content": "查看工人日志"},
                {
                    "type": "GENERIC",
                    "source": "TOOL",
                    "content": "read_file output: You have just started. Your assignment (recorded on the board as #2 for @edit-a). Read crafts.md.",
                },
            ],
        )

        worker_cases = [
            (
                "allow coordinator (members.json) video swarm add",
                {
                    "conversationId": coord_id,
                    "artifactDirectoryPath": str(brain / coord_id),
                    "transcriptPath": str(coord_tr),
                    "toolCall": valid_video_add_tc,
                },
                True,
                "",
            ),
            (
                "block worker (members.json fork, no SYSTEM_MESSAGE) video swarm add",
                {
                    "conversationId": fork_worker_id,
                    "artifactDirectoryPath": str(brain / fork_worker_id),
                    "transcriptPath": str(fork_worker_tr),
                    "toolCall": valid_video_add_tc,
                },
                False,
                "只有总导演加人",
            ),
            (
                "block worker (transcript SYSTEM_MESSAGE only) video swarm add",
                {
                    "conversationId": tr_worker_id,
                    "transcriptPath": str(tr_worker_path),
                    "toolCall": valid_video_add_tc,
                },
                False,
                "只有总导演加人",
            ),
            (
                "block worker (explicit swarmRole field) video swarm add",
                {
                    "swarmRole": "worker",
                    "toolCall": valid_video_add_tc,
                },
                False,
                "只有总导演加人",
            ),
            (
                "block worker (explicit parentConversationId field) video swarm add",
                {
                    "parentConversationId": coord_id,
                    "toolCall": valid_video_add_tc,
                },
                False,
                "只有总导演加人",
            ),
            (
                "block video worker spawning generic helper (keywords only in assignment)",
                {
                    "conversationId": gen_worker_id,
                    "transcriptPath": str(gen_worker_path),
                    "toolCall": {
                        "name": "swarm",
                        "args": {
                            "action": "add",
                            "name": "helper-sub",
                            "workspace": "inherit",
                            "brief": "Check JSON formatting in output folder.",
                        },
                    },
                },
                False,
                "只有总导演加人",
            ),
            (
                "allow non-video coding swarm worker add",
                {
                    "conversationId": code_worker_id,
                    "artifactDirectoryPath": str(brain / code_worker_id),
                    "transcriptPath": str(code_worker_tr),
                    "toolCall": {
                        "name": "swarm",
                        "args": {
                            "action": "add",
                            "name": "db-helper",
                            "workspace": "share",
                            "brief": "Inspect FastAPI SQLAlchemy session pool timeout.",
                        },
                    },
                },
                True,
                "",
            ),
            (
                "allow coordinator who read worker log in GENERIC step",
                {
                    "conversationId": readlog_coord_id,
                    "artifactDirectoryPath": str(brain / readlog_coord_id),
                    "transcriptPath": str(readlog_coord_tr),
                    "toolCall": valid_video_add_tc,
                },
                True,
                "",
            ),
            (
                "allow video worker non-add swarm action (post)",
                {
                    "conversationId": fork_worker_id,
                    "artifactDirectoryPath": str(brain / fork_worker_id),
                    "transcriptPath": str(fork_worker_tr),
                    "toolCall": {
                        "name": "swarm",
                        "args": {
                            "action": "post",
                            "message": "@coordinator need one more editor for seg_b.js",
                        },
                    },
                },
                True,
                "",
            ),
        ]

        total = len(cases) + len(worker_cases)
        failed = 0
        for name, payload, want in cases:
            ok, msg = evaluate(payload)
            if ok != want:
                failed += 1
                print(f"FAIL {name}: got ok={ok} (want {want}) {msg}")
            else:
                print(f"OK   {name}")
        for name, payload, want, want_sub in worker_cases:
            ok, msg = evaluate(payload)
            if ok != want or (want_sub and want_sub not in msg):
                failed += 1
                print(f"FAIL {name}: got ok={ok} (want {want}, substr={want_sub!r}) {msg}")
            else:
                print(f"OK   {name}")
    print(f"\n{total - failed}/{total} self-tests passed")
    return 1 if failed else 0


def main() -> int:
    if len(sys.argv) > 1 and sys.argv[1] == "--self-test":
        return self_test()
    raw = sys.stdin.read().strip()
    if not raw:
        return 0
    try:
        payload = json.loads(raw)
    except Exception:
        return 0
    ok, msg = evaluate(payload)
    # Antigravity PreToolUse hooks expect JSON decision on stdout (exit 0);
    # Claude Code PreToolUse hooks expect stderr + exit 2 on block.
    is_agy = "hookEventName" in payload or "toolCall" in payload
    if is_agy:
        out = {"decision": "allow"} if ok else {"decision": "deny", "reason": msg}
        sys.stdout.write(json.dumps(out, ensure_ascii=False))
        return 0
    if not ok:
        sys.stderr.write(msg + "\n")
        return 2
    return 0


if __name__ == "__main__":
    sys.exit(main())
