#!/usr/bin/env python3
# Copyright (C) 2026 Lenik <tmdspec@bodz.net>
# SPDX-License-Identifier: AGPL-3.0-or-later
"""Build tmd-webview for Meson and install it with its runtime dependencies."""
import json
import os
import subprocess
import sys
import tarfile
import tempfile
from pathlib import Path, PurePosixPath

sys.dont_write_bytecode = True
sys.path.insert(0, str(Path(__file__).resolve().parent))
from meson_tools import REGISTRY, install_path, node, npm  # noqa: E402

PROBE = r"""
const { createRequire } = require('module');
const path = require('path');
const bases = JSON.parse(process.argv[1]);
for (const name of ['typescript', 'esbuild', 'markdown-it/package.json', '@types/markdown-it/package.json']) {
  if (!bases.some(base => { try { createRequire(base).resolve(name); return true; } catch { return false; } })) process.exit(1);
}
"""

ESBUILD = r"""
const { createRequire } = require('module');
const bases = JSON.parse(process.argv[1]);
(async () => {
  for (const base of bases) {
    let esbuild;
    try { esbuild = createRequire(base)('esbuild'); } catch { continue; }
    await esbuild.transform('let a = 1');
    return;
  }
  process.exit(1);
})().catch(() => process.exit(1));
"""

RUNTIME = r"""
const { createRequire } = require('module');
const fs = require('fs');
const path = require('path');
const bases = JSON.parse(process.argv[1]);
const found = {};
function locate(name, from) {
  for (const base of from) {
    for (const dir of createRequire(base).resolve.paths(name) || []) {
      const pkg = path.join(dir, name, 'package.json');
      if (fs.existsSync(pkg)) return fs.realpathSync(path.dirname(pkg));
    }
  }
  throw new Error('Cannot find ' + name);
}
function visit(name, from) {
  if (found[name]) return;
  const dir = locate(name, from);
  found[name] = dir;
  const manifest = path.join(dir, 'package.json');
  const deps = JSON.parse(fs.readFileSync(manifest, 'utf8')).dependencies || {};
  for (const dep of Object.keys(deps)) visit(dep, [manifest]);
}
visit('markdown-it', bases);
visit('@types/markdown-it', bases);
process.stdout.write(JSON.stringify(found));
"""


def bases(src, deps):
    return [
        str(deps / "package.json"),
        str(src / "packages" / "tmd-webview" / "package.json"),
        str(src / "package.json"),
        str(src / "playground" / "package.json"),
        str(src.parent / "tmdcheck" / "web" / "package.json"),
    ]


def ensure_deps(src, deps):
    probe = subprocess.run([node(), "-e", PROBE, json.dumps(bases(src, deps))])
    if probe.returncode == 0:
        return
    manifest = json.loads((src / "packages" / "tmd-webview" / "package.json").read_text(encoding="utf-8"))
    wanted = dict(manifest.get("dependencies", {}))
    wanted.update(manifest.get("devDependencies", {}))
    wanted.pop("tmdspec", None)
    deps.mkdir(parents=True, exist_ok=True)
    (deps / "package.json").write_text(
        json.dumps({"name": "tmd-webview-deps", "private": True, "dependencies": wanted}),
        encoding="utf-8",
    )
    subprocess.run(
        # Skip the esbuild install script; build() checks whether esbuild runs.
        npm() + ["install", "--prefix", str(deps), "--ignore-scripts", "--no-audit", "--no-fund",
                 "--no-package-lock", "--registry=" + REGISTRY],
        cwd=str(deps), check=True,
    )


def add_tree(archive, directory, prefix):
    for file in sorted(directory.rglob("*")):
        relative = file.relative_to(directory)
        if "node_modules" in relative.parts or not file.is_file() or file.suffix == ".map":
            continue
        archive.add(str(file), arcname=prefix + "/" + relative.as_posix(), recursive=False)


def build(src, build_dir, output):
    deps = build_dir / "webview-deps"
    ensure_deps(src, deps)
    env = dict(os.environ, TMDSPEC_WEBVIEW_DEPS=str(deps))
    probe = subprocess.run([node(), "-e", ESBUILD, json.dumps(bases(src, deps))],
                           stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)
    if probe.returncode != 0 and "TMDSPEC_ESBUILD" not in env:
        # Some platforms cannot run the native esbuild binary.
        wasm = build_dir / "esbuild-wasm"
        wasm.mkdir(parents=True, exist_ok=True)
        (wasm / "package.json").write_text('{"name": "esbuild-fallback", "private": true}', encoding="utf-8")
        subprocess.run(
            npm() + ["install", "--prefix", str(wasm), "--no-audit", "--no-fund",
                     "--no-package-lock", "--registry=" + REGISTRY, "esbuild-wasm@^0.25.0"],
            cwd=str(wasm), check=True,
        )
        env["TMDSPEC_ESBUILD"] = str(wasm / "node_modules" / "esbuild-wasm")
    runtime = json.loads(subprocess.run(
        [node(), "-e", RUNTIME, json.dumps(bases(src, deps))],
        check=True, stdout=subprocess.PIPE, text=True, encoding="utf-8",
    ).stdout)
    with tempfile.TemporaryDirectory() as tmp:
        out = Path(tmp) / "dist"
        subprocess.run(
            [node(), str(src / "packages" / "tmd-webview" / "build.mjs"), "--out-dir", str(out)],
            env=env, check=True,
        )
        with tarfile.open(str(output), "w") as archive:
            add_tree(archive, out, "dist")
            for name, directory in sorted(runtime.items()):
                add_tree(archive, Path(directory), "node_modules/" + name)


def install(archive_path, destination, system):
    dest = install_path(destination)
    dest.mkdir(parents=True, exist_ok=True)
    with tarfile.open(str(archive_path)) as archive:
        for member in archive.getmembers():
            name = PurePosixPath(member.name)
            if not member.isfile() or name.is_absolute() or ".." in name.parts:
                continue
            target = dest.joinpath(*name.parts)
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(member) as source:
                target.write_bytes(source.read())
            os.chmod(str(target), 0o644)
    core = dest / "node_modules" / "tmdspec"
    core.parent.mkdir(parents=True, exist_ok=True)
    if core.is_symlink():
        core.unlink()
    if system == "windows":
        # Windows installations are relocatable archives; copy the core library.
        import shutil
        root = dest.parent.parent
        core.mkdir(exist_ok=True)
        shutil.copy2(str(root / "package.json"), str(core / "package.json"))
        shutil.copytree(str(root / "dist"), str(core / "dist"), dirs_exist_ok=True)
    else:
        os.symlink(os.path.join("..", "..", ".."), str(core))


def main():
    action = sys.argv[1]
    if action == "build":
        build(Path(sys.argv[2]), Path(sys.argv[3]), Path(sys.argv[4]))
    elif action == "install":
        install(Path(sys.argv[2]), sys.argv[3], sys.argv[4])
    else:
        sys.exit("usage: meson-webview.py build|install ...")


if __name__ == "__main__":
    main()
