"""esm_to_classic.py — mechanically convert official Three.js r187 ESM modules into
file://-safe classic <script> IIFE bundles.

Supported outputs:
  1. assets/template/lib/three/GLTFLoader.classic.js (default; window.THREE.GLTFLoader)
     Sources:
       - assets/template/lib/three/examples/jsm/utils/BufferGeometryUtils.js
       - assets/template/lib/three/examples/jsm/utils/SkeletonUtils.js
       - assets/template/lib/three/examples/jsm/loaders/GLTFLoader.js
  2. assets/template/lib/three/three.min.js (when --three-build <dir> is given; window.THREE)
     Sources (uncompressed official build files):
       - <dir>/three.core.js
       - <dir>/three.module.js

License: MIT License (Copyright 2010-2026 Three.js Authors, https://threejs.org/)

Usage:
  python -I -X utf8 scripts/tools/esm_to_classic.py
  python -I -X utf8 scripts/tools/esm_to_classic.py --three-build <path/to/three/build>
  python -I -X utf8 scripts/tools/esm_to_classic.py --three-build <path/to/three/build> --only-three
"""
from __future__ import annotations

import argparse
import hashlib
import os
import re
import sys

ROOT = os.path.dirname(os.path.dirname(os.path.dirname(os.path.abspath(__file__))))
THREE_DIR = os.path.join(ROOT, "assets", "template", "lib", "three")
BGU_SRC = os.path.join(THREE_DIR, "examples", "jsm", "utils", "BufferGeometryUtils.js")
SKU_SRC = os.path.join(THREE_DIR, "examples", "jsm", "utils", "SkeletonUtils.js")
GLTF_SRC = os.path.join(THREE_DIR, "examples", "jsm", "loaders", "GLTFLoader.js")
OUT_GLTF = os.path.join(THREE_DIR, "GLTFLoader.classic.js")
OUT_THREE = os.path.join(THREE_DIR, "three.min.js")

IMPORT_THREE_RE = re.compile(
    r"^\s*import\s*\{([^}]+)\}\s*from\s*['\"]three['\"]\s*;\s*\n?",
    re.MULTILINE,
)
IMPORT_CORE_RE = re.compile(
    r"^\s*import\s*\{([^}]+)\}\s*from\s*['\"]\./three\.core\.js['\"]\s*;\s*\n?",
    re.MULTILINE,
)
EXPORT_CORE_RE = re.compile(
    r"^\s*export\s*\{([^}]+)\}\s*from\s*['\"]\./three\.core\.js['\"]\s*;\s*\n?",
    re.MULTILINE,
)
IMPORT_BGU_RE = re.compile(
    r"^\s*import\s*\{([^}]+)\}\s*from\s*['\"]\.\./utils/BufferGeometryUtils\.js['\"]\s*;\s*\n?",
    re.MULTILINE,
)
IMPORT_SKU_RE = re.compile(
    r"^\s*import\s*\{([^}]+)\}\s*from\s*['\"]\.\./utils/SkeletonUtils\.js['\"]\s*;\s*\n?",
    re.MULTILINE,
)
EXPORT_FUNC_RE = re.compile(r"^export\s+(function\s+([A-Za-z_$][\w$]*)\s*\()", re.MULTILINE)
EXPORT_LIST_RE = re.compile(r"^\s*export\s*\{([^}]+)\}\s*;\s*\n?", re.MULTILINE)
LEFTOVER_ESM_RE = re.compile(r"^\s*(?:import|export)\b", re.MULTILINE)


def _read_lf(path: str) -> str:
    with open(path, "r", encoding="utf-8") as f:
        return f.read().replace("\r\n", "\n").replace("\r", "\n")


def _parse_import_specifiers(raw: str) -> list[str]:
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


def _parse_export_specifiers(raw: str) -> list[tuple[str, str]]:
    """Return list of (exported_name, local_name) pairs from an export { ... } block."""
    pairs = []
    for part in raw.split(","):
        tok = part.strip()
        if not tok:
            continue
        if " as " in tok:
            local, exported = [x.strip() for x in tok.split(" as ", 1)]
            pairs.append((exported, local))
        else:
            pairs.append((tok, tok))
    return pairs


def _format_export_object(pairs: list[tuple[str, str]], qualifier: str = "") -> str:
    entries = []
    for exported, local in pairs:
        val = f"{qualifier}{local}" if qualifier else local
        entries.append(exported if exported == val else f"{exported}: {val}")
    return "{ " + ", ".join(entries) + " }"


def _destruct_from(names: list[str], source: str, indent: str) -> str:
    inner = ",\n".join(f"{indent}  {n}" for n in names)
    return f"{indent}const {{\n{inner}\n{indent}}} = {source};\n"


def _indent_block(text: str, prefix: str) -> str:
    return "\n".join((prefix + line) if line else "" for line in text.split("\n"))


def _check_leftover_esm(body: str, label: str) -> None:
    leftover = LEFTOVER_ESM_RE.search(body)
    if leftover:
        raise ValueError(f"{label}: unhandled ESM syntax near: {leftover.group(0)!r}")


def convert_util_module(src: str, label: str, var_name: str, expected_export: str) -> str:
    """Wrap an examples/jsm/utils ESM module into an inner IIFE reading from THREE."""
    m_imp = IMPORT_THREE_RE.search(src)
    if not m_imp:
        raise ValueError(f"{label}: missing `import {{ ... }} from 'three';`")
    three_names = _parse_import_specifiers(m_imp.group(1))
    body = IMPORT_THREE_RE.sub("", src, count=1)

    exported: list[tuple[str, str]] = []

    def _strip_export_fn(m: re.Match[str]) -> str:
        exported.append((m.group(2), m.group(2)))
        return m.group(1)

    body = EXPORT_FUNC_RE.sub(_strip_export_fn, body)

    def _collect_export_list(m: re.Match[str]) -> str:
        for pair in _parse_export_specifiers(m.group(1)):
            if pair not in exported:
                exported.append(pair)
        return ""

    body = EXPORT_LIST_RE.sub(_collect_export_list, body)
    _check_leftover_esm(body, label)
    if not any(exp == expected_export for exp, _ in exported):
        raise ValueError(f"{label}: expected export `{expected_export}` not found")

    ret_obj = _format_export_object(exported)
    inner = (
        _destruct_from(three_names, "THREE", "    ")
        + "\n"
        + _indent_block(body.strip("\n"), "    ")
        + f"\n\n    return {ret_obj};\n"
    )
    return f"  const {var_name} = (function () {{\n" + inner + "  })();\n"


def convert_gltf(src: str) -> str:
    """Convert examples/jsm/loaders/GLTFLoader.js using inlined utils."""
    m_three = IMPORT_THREE_RE.search(src)
    if not m_three:
        raise ValueError("GLTFLoader.js: missing `import { ... } from 'three';`")
    three_names = _parse_import_specifiers(m_three.group(1))
    body = IMPORT_THREE_RE.sub("", src, count=1)

    m_bgu = IMPORT_BGU_RE.search(body)
    if not m_bgu:
        raise ValueError("GLTFLoader.js: missing `import { ... } from '../utils/BufferGeometryUtils.js';`")
    bgu_names = _parse_import_specifiers(m_bgu.group(1))
    body = IMPORT_BGU_RE.sub("", body, count=1)

    m_sku = IMPORT_SKU_RE.search(body)
    if not m_sku:
        raise ValueError("GLTFLoader.js: missing `import { ... } from '../utils/SkeletonUtils.js';`")
    sku_names = _parse_import_specifiers(m_sku.group(1))
    body = IMPORT_SKU_RE.sub("", body, count=1)

    exported: list[tuple[str, str]] = []

    def _collect_export_list(m: re.Match[str]) -> str:
        for pair in _parse_export_specifiers(m.group(1)):
            if pair not in exported:
                exported.append(pair)
        return ""

    body = EXPORT_LIST_RE.sub(_collect_export_list, body)
    _check_leftover_esm(body, "GLTFLoader.js")
    if not any(exp == "GLTFLoader" for exp, _ in exported):
        raise ValueError("GLTFLoader.js: expected export `GLTFLoader` not found")

    bgu_destruct = f"  const {{ {', '.join(bgu_names)} }} = __BufferGeometryUtils;\n"
    sku_destruct = f"  const {{ {', '.join(sku_names)} }} = __SkeletonUtils;\n"
    return (
        _destruct_from(three_names, "THREE", "  ")
        + bgu_destruct
        + sku_destruct
        + "\n"
        + _indent_block(body.strip("\n"), "  ")
        + "\n\n  THREE.GLTFLoader = GLTFLoader;\n"
    )


def build_gltf() -> str:
    bgu_src = _read_lf(BGU_SRC)
    sku_src = _read_lf(SKU_SRC)
    gltf_src = _read_lf(GLTF_SRC)

    header = (
        "/* AUTO-GENERATED by scripts/tools/esm_to_classic.py — DO NOT HAND-EDIT.\n"
        " * Source: Three.js r187 (0.187.0)\n"
        " *   - assets/template/lib/three/examples/jsm/utils/BufferGeometryUtils.js\n"
        " *   - assets/template/lib/three/examples/jsm/utils/SkeletonUtils.js\n"
        " *   - assets/template/lib/three/examples/jsm/loaders/GLTFLoader.js\n"
        " * License: MIT License (Copyright 2010-2026 Three.js Authors, https://threejs.org/)\n"
        " */\n"
        "(function (global) {\n"
        "  'use strict';\n"
        "  const THREE = global.THREE;\n"
        "  if (!THREE) {\n"
        "    throw new Error('GLTFLoader.classic.js: load lib/three/three.min.js before lib/three/GLTFLoader.classic.js');\n"
        "  }\n\n"
    )
    footer = "})(typeof window !== 'undefined' ? window : globalThis);\n"

    out = (
        header
        + convert_util_module(bgu_src, "BufferGeometryUtils.js", "__BufferGeometryUtils", "toTrianglesDrawMode")
        + "\n"
        + convert_util_module(sku_src, "SkeletonUtils.js", "__SkeletonUtils", "clone")
        + "\n"
        + convert_gltf(gltf_src)
        + footer
    )

    for bad in ("Math.random", "Date.now", "performance.now"):
        if bad in out:
            raise ValueError(f"Non-deterministic API found in generated GLTFLoader output: {bad}")
    return out


def build_three_classic(build_dir: str) -> str:
    """Merge official three.core.js + three.module.js into one uncompressed classic IIFE (window.THREE).

    three.core.js and three.module.js are separate Rollup bundles and share 7 top-level helper
    identifiers (_id, _lightPositionWorld, _lookTarget, _m1, _m1$1, _projScreenMatrix, _v0),
    so each must run inside its own inner closure before assembling global.THREE (kept unfrozen so
    add-ons such as GLTFLoader.classic.js can attach THREE.GLTFLoader).
    """
    core_path = os.path.join(build_dir, "three.core.js")
    mod_path = os.path.join(build_dir, "three.module.js")
    core_src = _read_lf(core_path)
    mod_src = _read_lf(mod_path)

    core_exports: list[tuple[str, str]] = []

    def _collect_core_exports(m: re.Match[str]) -> str:
        core_exports.extend(_parse_export_specifiers(m.group(1)))
        return ""

    core_body = EXPORT_LIST_RE.sub(_collect_core_exports, core_src)
    _check_leftover_esm(core_body, "three.core.js")
    if not any(exp == "REVISION" for exp, _ in core_exports):
        raise ValueError("three.core.js: expected export `REVISION` not found")

    m_mod_imp = IMPORT_CORE_RE.search(mod_src)
    if not m_mod_imp:
        raise ValueError("three.module.js: missing `import { ... } from './three.core.js';`")
    mod_imports = _parse_import_specifiers(m_mod_imp.group(1))
    mod_body = IMPORT_CORE_RE.sub("", mod_src, count=1)

    mod_reexports: list[tuple[str, str]] = []

    def _collect_core_reexports(m: re.Match[str]) -> str:
        mod_reexports.extend(_parse_export_specifiers(m.group(1)))
        return ""

    mod_body = EXPORT_CORE_RE.sub(_collect_core_reexports, mod_body)
    if not mod_reexports:
        raise ValueError("three.module.js: missing `export { ... } from './three.core.js';`")

    mod_exports: list[tuple[str, str]] = []

    def _collect_mod_exports(m: re.Match[str]) -> str:
        mod_exports.extend(_parse_export_specifiers(m.group(1)))
        return ""

    mod_body = EXPORT_LIST_RE.sub(_collect_mod_exports, mod_body)
    _check_leftover_esm(mod_body, "three.module.js")
    if not any(exp == "WebGLRenderer" for exp, _ in mod_exports):
        raise ValueError("three.module.js: expected export `WebGLRenderer` not found")

    header = (
        "/* Three.js r187 (0.187.0) — MIT License (https://threejs.org/)\n"
        " * Uncompressed official source (three.core.js + three.module.js) mechanically merged\n"
        " * into a file://-safe classic <script> IIFE bundle (window.THREE).\n"
        " * AUTO-GENERATED by scripts/tools/esm_to_classic.py — DO NOT HAND-EDIT.\n"
        " */\n"
        "(function (global) {\n"
        "  'use strict';\n"
    )
    core_block = (
        "  const __core = (function () {\n"
        + core_body.strip("\n")
        + "\n\n    return "
        + _format_export_object(core_exports)
        + ";\n  })();\n\n"
    )
    mod_block = (
        "  const __mod = (function () {\n"
        + f"    const {{ {', '.join(mod_imports)} }} = __core;\n\n"
        + mod_body.strip("\n")
        + "\n\n    return Object.assign(\n      "
        + _format_export_object(mod_reexports, "__core.")
        + ",\n      "
        + _format_export_object(mod_exports)
        + "\n    );\n  })();\n\n"
    )
    footer = (
        "  global.THREE = __mod;\n"
        "})(typeof window !== 'undefined' ? window : globalThis);\n"
    )
    return header + core_block + mod_block + footer


def _write_and_report(path: str, content: str) -> None:
    data = content.encode("utf-8")
    with open(path, "w", encoding="utf-8", newline="\n") as f:
        f.write(content)
    sha = hashlib.sha256(data).hexdigest()[:16]
    print(f"Wrote {path} ({len(data)} bytes, sha256[:16]={sha})")


def main(argv: list[str] | None = None) -> int:
    for s in (sys.stdout, sys.stderr):
        try:
            s.reconfigure(encoding="utf-8", errors="replace")
        except Exception:
            pass

    ap = argparse.ArgumentParser(description="Convert Three.js ESM sources to classic file://-safe IIFE bundles.")
    ap.add_argument(
        "--three-build",
        help="Directory holding official uncompressed three.core.js and three.module.js to merge into three.min.js",
    )
    ap.add_argument(
        "--only-three",
        action="store_true",
        help="Only build three.min.js (requires --three-build); skip GLTFLoader.classic.js",
    )
    args = ap.parse_args(argv)

    if args.only_three and not args.three_build:
        ap.error("--only-three requires --three-build")

    if args.three_build:
        _write_and_report(OUT_THREE, build_three_classic(args.three_build))
    if not args.only_three:
        _write_and_report(OUT_GLTF, build_gltf())
    return 0


if __name__ == "__main__":
    sys.exit(main())
