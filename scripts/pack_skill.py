"""pack_skill.py — package Chiaki's-video-skill into a portable .skill (zip) archive.

Usage:
  python -X utf8 scripts/pack_skill.py [out.skill]          # default: ../Chiaki's-video-skill.skill
  python -X utf8 scripts/pack_skill.py -h | --help          # this text; nothing is written

The one argument is the output file name. Any argument that starts with "-" is refused before anything is
written ("--help" used to come out as an 80 MB package named --help).

One package, the whole skill. The lite package (<= 200 files, for platforms that cap an upload) was retired in
v2.0.0: the Studio, the 3D libraries and the tools no longer fit under that cap.
"""
import sys, zipfile
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding="utf-8", errors="replace")
    except Exception:
        pass

ROOT = Path(__file__).resolve().parent.parent
SKIP_DIRS = {".git", "__pycache__", "node_modules", ".pytest_cache", ".vscode", ".idea"}
SKIP_EXTS = {".pyc", ".pyo", ".nbc", ".nbi"}
# Local caches that .gitignore keeps out of the repository: a package built here carries what a clone carries.
SKIP_PREFIXES = ("assets/fonts/_cache/", "assets/fonts/_index/", "assets/fonts/_logs/", "assets/fonts/specimen/")


def should_include(rel: str) -> bool:
    parts = rel.split("/")
    if any(p in SKIP_DIRS for p in parts):
        return False
    if Path(rel).suffix.lower() in SKIP_EXTS:
        return False
    if rel.startswith(SKIP_PREFIXES):
        return False
    # A .skill holds exactly one SKILL.md. The slash command's own SKILL.md still has to travel in the package,
    # because scripts/install.py builds each host's command from it: main() stores it as COMMAND.md.
    if rel.startswith("commands/") and rel != "commands/chiaki/SKILL.md":
        return False
    return True


def main():
    args = sys.argv[1:]
    if "-h" in args or "--help" in args:
        print(__doc__.strip())
        return
    if "--lite" in args:
        sys.exit("pack_skill.py: the lite package was retired in v2.0.0; run it without --lite for the one package")
    flags = [a for a in args if a.startswith("-")]
    if flags:
        sys.exit(f"pack_skill.py: unknown option {flags[0]!r}; nothing written (the one argument is the output file name)")
    if len(args) > 1:
        sys.exit(f"pack_skill.py: one output file name expected, got {len(args)} arguments; nothing written")
    out = Path(args[0]) if args else ROOT.parent / "Chiaki's-video-skill.skill"
    out = out.resolve()
    prefix = "Chiaki's-video-skill"

    files = []
    for p in sorted(ROOT.rglob("*")):
        if not p.is_file():
            continue
        rel = p.relative_to(ROOT).as_posix()
        if should_include(rel):
            arc = "commands/chiaki/COMMAND.md" if rel == "commands/chiaki/SKILL.md" else rel
            files.append((p, f"{prefix}/{arc}"))

    # Checked before anything is written: a package that fails here leaves the one already on disk as it was.
    skill_mds = [arc for _, arc in files if arc.endswith("/SKILL.md") or arc == "SKILL.md"]
    if len(skill_mds) != 1:
        sys.exit(f"FAILED: expected 1 SKILL.md, found {len(skill_mds)}; nothing written")

    out.parent.mkdir(parents=True, exist_ok=True)
    tmp = out.with_name(out.name + ".part")
    with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED, compresslevel=6) as zf:
        for src, arc in files:
            zf.write(src, arc)
    tmp.replace(out)

    sz_mb = out.stat().st_size / 1048576
    print(f"Packed {out}: {len(files)} files, {sz_mb:.2f} MB, SKILL.md={skill_mds}")
    print("OK")


if __name__ == "__main__":
    main()
