#!/usr/bin/env python3
import os
import shutil
import subprocess
import sys
from pathlib import Path

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from meson_tools import REGISTRY, node, npm  # noqa: E402

src, build, stamp = map(Path, sys.argv[1:4])
stage = build / "stage"
if stage.exists():
    shutil.rmtree(stage)
stage.mkdir(parents=True)

env = dict(os.environ)
# Ensure a compiler is available in clean distribution build environments.
check = subprocess.run(
    [node(), str(src / "scripts" / "build.mjs"), "--check"],
    env=env, text=True, encoding="utf-8", errors="replace",
    stdout=subprocess.PIPE, stderr=subprocess.STDOUT,
)
if check.returncode != 0 and "Cannot find module 'typescript'" in check.stdout:
    deps = build / "compiler"
    subprocess.run(
        npm() + ["install", "--prefix", str(deps), "--no-save", "--ignore-scripts",
                 "--no-audit", "--no-fund",
                 "--registry=" + REGISTRY, "typescript@~5.8.3"],
        check=True,
    )
    env["TMDSPEC_TYPESCRIPT"] = str(deps / "node_modules" / "typescript")
elif check.returncode != 0:
    sys.stderr.write(check.stdout)
    sys.exit(check.returncode)

subprocess.run(
    [node(), str(src / "scripts" / "build.mjs"), "--out-dir", str(stage / "dist")],
    env=env, check=True,
)
for name in ["bin", "src", "tests", "po", "playground"]:
    shutil.copytree(
        src / name,
        stage / name,
        ignore=shutil.ignore_patterns("node_modules") if name == "playground" else None,
    )
shutil.copy2(src / "package.json", stage / "package.json")
for compiled in (stage / "dist").iterdir():
    shutil.copy2(compiled, stamp / compiled.name)
