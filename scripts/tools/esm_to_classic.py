"""esm_to_classic.py — mechanically convert official Three.js r160 ESM GLTFLoader + BufferGeometryUtils
into a file://-safe classic <script> IIFE bundle (window.THREE.GLTFLoader).

Source: Three.js r160 (0.160.0)
  - assets/template/lib/three/examples/jsm/utils/BufferGeometryUtils.js
  - assets/template/lib/three/examples/jsm/loaders/GLTFLoader.js
License: MIT License (Copyright 2010-2023 Three.js Authors, https://threejs.org/)

Usage:
  python -I -X utf8 scripts/tools/esm_to_classic.py

Output:
  assets/template/lib/three/GLTFLoader.classic.js  (auto-generated; never hand-edit)
"""
from __future__ import annotations

import hashlib
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
THREE_DIR = os.path.join(ROOT, "assets", "template", "lib", "three")
BGU_SRC = os.path.join(THREE_DIR, "examples", "jsm", "utils", "BufferGeometryUtils.js")
GLTF_SRC = os.path.join(THREE_DIR, "examples", "jsm", "loaders", "GLTFLoader.js")
OUT_PATH = os.path.join(THREE_DIR, "GLTFLoader.classic.js")

IMPORT_THREE_RE = re.compile(
    r"^\s*import\s*\{([^}]+)\}\s*from\s*['\"]three['\"]\s*;\s*\n?",
    re.MULTILINE,
)
IMPORT_BGU_RE = re.compile(
    r"^\s*import\s*\{([^}]+)\}\s*from\s*['\"]\.\./utils/BufferGeometryUtils\.js['\"]\s*;\s*\n?",
    re.MULTILINE,
)
EXPORT_FUNC_RE = re.compile(r"^export\s+(function\s+([A-Za-z_$][\w$]*)\s*\()", re.MULTILINE)
EXPORT_LIST_RE = re.compile(r"^\s*export\s*\{([^}]+)\}\s*;\s*\n?", re.MULTILINE)
LEFTOVER_ESM_RE = re.compile(r"^\s*(?:import|export)\b", re.MULTILINE)


def _read_lf(path: str) -> str:
    with open(path, "r", encoding="utf-8") as f:
        return f.read().replace("\r\n", "\n").replace("\r", "\n")


def _parse_specifiers(raw: str) -> list[str]:
    names = []
    for part in raw.split(","):
        tok = part.strip()
        if not tok:
            continue
        if " as " in tok:
            src, alias = [x.strip() for x in tok.split(" as ", 1)]
            names.append(f"{src}: {alias}")
        else:
            names.append(tok)
    return names


def _destruct_three(names: list[str], indent: str) -> str:
    inner = ",\n".join(f"{indent}  {n}" for n in names)
    return f"{indent}const {{\n{inner}\n{indent}}} = THREE;\n"


def _indent_block(text: str, prefix: str) -> str:
    return "\n".join((prefix + line) if line else "" for line in text.split("\n"))


def convert_bgu(src: str) -> str:
    m_imp = IMPORT_THREE_RE.search(src)
    if not m_imp:
        raise ValueError("BufferGeometryUtils.js: missing `import { ... } from 'three';`")
    three_names = _parse_specifiers(m_imp.group(1))
    body = IMPORT_THREE_RE.sub("", src, count=1)

    exported: list[str] = []

    def _strip_export_fn(m: re.Match[str]) -> str:
        exported.append(m.group(2))
        return m.group(1)

    body = EXPORT_FUNC_RE.sub(_strip_export_fn, body)

    def _collect_export_list(m: re.Match[str]) -> str:
        for item in _parse_specifiers(m.group(1)):
            if item not in exported:
                exported.append(item)
        return ""

    body = EXPORT_LIST_RE.sub(_collect_export_list, body)

    leftover = LEFTOVER_ESM_RE.search(body)
    if leftover:
        raise ValueError(f"BufferGeometryUtils.js: unhandled ESM syntax near: {leftover.group(0)!r}")
    if "toTrianglesDrawMode" not in exported:
        raise ValueError("BufferGeometryUtils.js: expected export `toTrianglesDrawMode` not found")

    ret_list = ", ".join(exported)
    inner = (
        _destruct_three(three_names, "    ")
        + "\n"
        + _indent_block(body.strip("\n"), "    ")
        + f"\n\n    return {{ {ret_list} }};\n"
    )
    return "  const __BufferGeometryUtils = (function () {\n" + inner + "  })();\n"


def convert_gltf(src: str) -> str:
    m_three = IMPORT_THREE_RE.search(src)
    if not m_three:
        raise ValueError("GLTFLoader.js: missing `import { ... } from 'three';`")
    three_names = _parse_specifiers(m_three.group(1))
    body = IMPORT_THREE_RE.sub("", src, count=1)

    m_bgu = IMPORT_BGU_RE.search(body)
    if not m_bgu:
        raise ValueError("GLTFLoader.js: missing `import { ... } from '../utils/BufferGeometryUtils.js';`")
    bgu_names = _parse_specifiers(m_bgu.group(1))
    body = IMPORT_BGU_RE.sub("", body, count=1)

    exported: list[str] = []

    def _collect_export_list(m: re.Match[str]) -> str:
        for item in _parse_specifiers(m.group(1)):
            if item not in exported:
                exported.append(item)
        return ""

    body = EXPORT_LIST_RE.sub(_collect_export_list, body)

    leftover = LEFTOVER_ESM_RE.search(body)
    if leftover:
        raise ValueError(f"GLTFLoader.js: unhandled ESM syntax near: {leftover.group(0)!r}")
    if "GLTFLoader" not in exported:
        raise ValueError("GLTFLoader.js: expected export `GLTFLoader` not found")

    bgu_destruct = f"  const {{ {', '.join(bgu_names)} }} = __BufferGeometryUtils;\n"
    return (
        _destruct_three(three_names, "  ")
        + bgu_destruct
        + "\n"
        + _indent_block(body.strip("\n"), "  ")
        + "\n\n  THREE.GLTFLoader = GLTFLoader;\n"
    )


def build() -> str:
    bgu_src = _read_lf(BGU_SRC)
    gltf_src = _read_lf(GLTF_SRC)

    header = (
        "/* AUTO-GENERATED by scripts/tools/esm_to_classic.py — DO NOT HAND-EDIT.\n"
        " * Source: Three.js r160 (0.160.0)\n"
        " *   - assets/template/lib/three/examples/jsm/utils/BufferGeometryUtils.js\n"
        " *   - assets/template/lib/three/examples/jsm/loaders/GLTFLoader.js\n"
        " * License: MIT License (Copyright 2010-2023 Three.js Authors, https://threejs.org/)\n"
        " */\n"
        "(function (global) {\n"
        "  'use strict';\n"
        "  const THREE = global.THREE;\n"
        "  if (!THREE) {\n"
        "    throw new Error('GLTFLoader.classic.js: load lib/three/three.min.js before lib/three/GLTFLoader.classic.js');\n"
        "  }\n\n"
    )
    footer = "})(typeof window !== 'undefined' ? window : globalThis);\n"

    out = header + convert_bgu(bgu_src) + "\n" + convert_gltf(gltf_src) + footer

    for bad in ("Math.random", "Date.now", "performance.now"):
        if bad in out:
            raise ValueError(f"Non-deterministic API found in generated output: {bad}")
    return out


def main() -> int:
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

    out = build()
    with open(OUT_PATH, "w", encoding="utf-8", newline="\n") as f:
        f.write(out)

    sha = hashlib.sha256(out.encode("utf-8")).hexdigest()[:16]
    print(f"Wrote {OUT_PATH} ({len(out.encode('utf-8'))} bytes, sha256[:16]={sha})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
