"""chiaki_guard.py — portable PreToolUse studio guardrail for Chiaki's-video-skill.

Enforces two high-value invariants at runtime (stdin JSON -> exit 0 allow / exit 2 block with reason):
  1. Studio subagents run on the host's built-in agent type (`self`): a call naming a custom `chiaki-*` type is
     blocked, because Antigravity bills custom-agent sessions and their subagents at a higher rate. A video
     subagent call must carry verbatim persona injection (`你的身份：` or `你是「...」：`), temperament (`性格：`),
     an explicit craft/brief reference and a pinned two-tier `Model` (Pro = "inherit", running on the
     coordinator's neon; Flash = "pro", the host's hydrogen; "flash"/"flash_lite" run at a lower thinking level and
     are blocked; references/production.md §6). A review/verify/QC/score prompt must state that it is read-only.
  2. Headless-Chrome CLI scripts (`snap.mjs`, `snap_clean.mjs`, `render_fast.mjs`, `qa.mjs`,
     `motion_lint.mjs --curves`) must run through `scripts/run_queue.py web`.

Run self-test:
  python -X utf8 hooks/chiaki_guard.py --self-test
"""
from __future__ import annotations

import json
import re
import sys

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

VALID_MODELS = {"inherit", "pro"}   # Pro tier = "inherit" (coordinator on neon), Flash tier = "pro" (host's hydrogen)
LOW_MODELS = {"flash", "flash_lite"}  # lower thinking level: never used
CUSTOM_TYPE_RE = re.compile(r"^chiaki-", re.I)  # retired custom agent types; use the built-in `self`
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
        # Zero false positives on unrelated non-video swarms
        if not SWARM_VIDEO_RE.search(f"{wname}\n{brief}"):
            return True, ""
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
                "(writers would see each other's pitches). Use separate `invoke_subagent` calls (built-in type) or `pitch.py`."
            )
        if SWARM_FORBIDDEN_REVIEW_RE.search(head) or SWARM_REVIEW_BRIEF_RE.search(brief):
            return False, (
                f"[chiaki_guard] Blocked: final review / verify / independent scoring role '{wname}' cannot run "
                "as a Swarm worker (it would see the builders' board). Dispatch a separate `invoke_subagent` (built-in type) "
                "whose Prompt states that it is read-only."
            )
        if wmodel == "inherit":
            return False, (
                f"[chiaki_guard] Blocked: Swarm worker '{wname}' passed model='inherit'. "
                "Either omit `model` (uses coordinator's model) or pick a concrete ID from `swarm(action='models')`."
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
        if CUSTOM_TYPE_RE.search(tname):
            return False, (
                f"[chiaki_guard] Blocked: custom agent type {tname!r}. The skill ships no custom agents: "
                "Antigravity bills custom-agent sessions and every subagent they spawn at a higher rate. "
                "Use the built-in type (`self`) and put persona, craft card, owned files and any read-only "
                "limit in the Prompt (references/production.md §6)."
            )
        studio_text = f"{role}\n{prompt}"
        if OTHER_SKILL_RE.search(studio_text):
            return True, ""  # another video skill's call: its own guard owns its tiers and personas
        if not (SWARM_VIDEO_RE.search(studio_text) or STUDIO_EXTRA_RE.search(studio_text) or PERSONA_RE.search(prompt)):
            return True, ""
        tname = tname or "subagent"
        if REVIEW_ROLE_RE.search(role) and not READ_ONLY_RE.search(prompt):
            return False, (
                f"[chiaki_guard] Blocked: role '{role}' is a review/QC/scoring role; its Prompt must state that it "
                "is read-only and edits no file (只读：严禁修改任何文件)."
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
        ("block custom chiaki type", {"tool_name": "invoke_subagent", "tool_input": {"TypeName": "chiaki-builder", "Model": "inherit", "Role": "Act1 剪辑合成师", "Prompt": "你的身份：x。性格：y。读 crafts.md"}}, False),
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
    failed = 0
    for name, payload, want in cases:
        ok, msg = evaluate(payload)
        if ok != want:
            failed += 1
            print(f"FAIL {name}: got ok={ok} (want {want}) {msg}")
        else:
            print(f"OK   {name}")
    print(f"\n{len(cases) - failed}/{len(cases)} self-tests passed")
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
