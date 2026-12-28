# Copyright (C) 2026 Lenik <tmdspec@bodz.net>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Locate Node.js and npm for Meson build helpers."""
import os
import shutil
from pathlib import Path

REGISTRY = os.environ.get("TMDSPEC_NPM_REGISTRY", "https://registry.npmmirror.com")


def node():
    found = shutil.which("node") or shutil.which("nodejs")
    if not found:
        raise SystemExit("Node.js was not found")
    return found


def npm():
    """Return an argv prefix that runs npm, including on Windows."""
    binary = Path(node()).resolve()
    candidates = [
        binary.parent / "node_modules" / "npm" / "bin" / "npm-cli.js",
        binary.parent.parent / "lib" / "node_modules" / "npm" / "bin" / "npm-cli.js",
    ]
    found = shutil.which("npm")
    if found:
        resolved = Path(found).resolve()
        if resolved.name == "npm-cli.js":
            candidates.insert(0, resolved)
        candidates.append(resolved.parent / "node_modules" / "npm" / "bin" / "npm-cli.js")
    for candidate in candidates:
        if candidate.is_file():
            return [str(binary), str(candidate)]
    if found:
        return [found]
    raise SystemExit("npm was not found")


def install_path(destination):
    """Join DESTDIR with an install destination the way Meson does."""
    from pathlib import PurePath
    destdir = os.environ.get("DESTDIR", "")
    if not destdir:
        return Path(destination)
    return Path(destdir, *PurePath(destination).parts[1:])
