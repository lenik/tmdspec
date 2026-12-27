#!/usr/bin/env python3
# Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
# SPDX-License-Identifier: AGPL-3.0-or-later

import json
import os
from pathlib import Path
import shutil
import subprocess
import sys


def main():
    if len(sys.argv) < 4:
        sys.exit("usage: build-rust.py build|test SOURCE BUILD [OUTPUT BUILDTYPE SYSTEM [CRATE]]")
    action, source, build = sys.argv[1], Path(sys.argv[2]), Path(sys.argv[3])
    manifest = source / "Cargo.toml"
    cargo = os.environ.get("CARGO", "cargo")
    target = Path(os.environ.get("CARGO_TARGET_DIR", build / "cargo"))
    if not target.is_absolute():
        target = Path.cwd() / target

    if action == "test":
        subprocess.run(
            [cargo, "test", "--locked", "--manifest-path", str(manifest),
             "--target-dir", str(target), "--workspace"],
            check=True,
        )
        return
    if action != "build" or len(sys.argv) < 7:
        sys.exit("invalid build-rust.py arguments")

    output = Path(sys.argv[4])
    buildtype = sys.argv[5]
    crate = sys.argv[7] if len(sys.argv) > 7 else "tmdq"
    package = crate
    if crate in ("mdquery", "mdlocate"):
        package = "mdq"
    elif crate == "tmdlocate":
        package = "tmdq"
    elif crate == "tmdquery":
        manifest = source / "desktop" / "src-tauri" / "Cargo.toml"
        subprocess.run(["node", str(source / "desktop" / "build.mjs")], check=True, stdout=sys.stderr)
    command = [
        cargo, "build", "--locked", "--manifest-path", str(manifest),
        "--target-dir", str(target), "-p", package, "--bin", crate,
        "--message-format=json-render-diagnostics",
    ]
    if buildtype in ("release", "debugoptimized", "minsize"):
        command.append("--release")
    result = subprocess.run(command, check=True, stdout=subprocess.PIPE, text=True)
    executable = None
    for line in result.stdout.splitlines():
        try:
            message = json.loads(line)
        except json.JSONDecodeError:
            continue
        if message.get("reason") == "compiler-message":
            rendered = message.get("message", {}).get("rendered")
            if rendered:
                sys.stderr.write(rendered)
        if message.get("reason") == "compiler-artifact" and message.get("executable"):
            if message.get("target", {}).get("name") == crate:
                executable = Path(message["executable"])
    if executable is None:
        sys.exit(f"cargo did not produce {crate}")
    output.parent.mkdir(parents=True, exist_ok=True)
    shutil.copy2(executable, output)


if __name__ == "__main__":
    try:
        main()
    except subprocess.CalledProcessError as error:
        sys.exit(error.returncode)
