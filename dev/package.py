#!/usr/bin/env python3
"""Builds dist/<package_identifier>.c7s.zip, the archive the panel installs.

Layout, as `panel-rs extensions export` writes it: `Metadata.toml`, the crate under `backend/`
and the frontend package (package.json, src, public) under `frontend/`.
"""

import os
import sys
import tomllib
import zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

with open(os.path.join(ROOT, "Metadata.toml"), "rb") as f:
    IDENTIFIER = tomllib.load(f)["package_name"].replace(".", "_")

OUT = os.path.join(ROOT, "dist", f"{IDENTIFIER}.c7s.zip")

# (path in the repository, path in the zip)
FILES = [
    ("Metadata.toml", "Metadata.toml"),
    ("backend/Cargo.toml", "backend/Cargo.toml"),
    ("LICENSE", "backend/LICENSE"),
    ("frontend/package.json", "frontend/package.json"),
]
TREES = [
    ("backend/src", "backend/src"),
    ("frontend/src", "frontend/src"),
    ("frontend/public", "frontend/public"),
]


def collect():
    files = list(FILES)
    for source, target in TREES:
        base = os.path.join(ROOT, source)
        for current, subdirs, names in os.walk(base):
            subdirs.sort()
            rel = os.path.relpath(current, base).replace(os.sep, "/")
            for name in sorted(names):
                inner = name if rel == "." else f"{rel}/{name}"
                files.append((f"{source}/{inner}", f"{target}/{inner}"))
    dirs = sorted({arc.rsplit("/", i)[0] + "/" for _, arc in files for i in range(1, arc.count("/") + 1)})
    return dirs, files


def main():
    dirs, files = collect()
    os.makedirs(os.path.dirname(OUT), exist_ok=True)
    with zipfile.ZipFile(OUT, "w", zipfile.ZIP_DEFLATED, compresslevel=9) as zf:
        for arc in dirs:
            zf.writestr(arc, "")
        for source, arc in files:
            zf.write(os.path.join(ROOT, *source.split("/")), arc)
    print(f"{os.path.relpath(OUT, ROOT)}: {len(files)} files, {os.path.getsize(OUT)} bytes")
    return 0


if __name__ == "__main__":
    sys.exit(main())
