#!/usr/bin/env node
// Copyright (C) 2026 Lenik <tmdspec@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

// Build and pack the tmdspec and tmd-webview npm tarballs.
// The tmd-webview tarball bundles tmdspec, so it can be installed directly
// from a release download.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { npm } from "./install-deps.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webview = path.join(root, "packages", "tmd-webview");
const outIndex = process.argv.indexOf("--out-dir");
const out = path.resolve(outIndex >= 0 ? process.argv[outIndex + 1] : root);
fs.mkdirSync(out, { recursive: true });

const node = (script, args = []) => execFileSync(process.execPath, [script, ...args], { stdio: "inherit" });
node(path.join(root, "scripts", "build.mjs"));
node(path.join(webview, "build.mjs"));
node(path.join(root, "playground", "build.mjs"), ["--skip-webview"]);

const pack = (dir) => npm(["pack", "--ignore-scripts", "--pack-destination", out], dir);
pack(root);

const manifest = JSON.parse(fs.readFileSync(path.join(webview, "package.json"), "utf8"));
const core = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "tmd-webview-pack-"));
try {
  for (const entry of manifest.files) {
    fs.cpSync(path.join(webview, entry), path.join(scratch, entry), { recursive: true });
  }
  const bundled = path.join(scratch, "node_modules", "tmdspec");
  fs.mkdirSync(bundled, { recursive: true });
  for (const entry of ["src", "dist", "README.md", "LICENSE"]) {
    fs.cpSync(path.join(root, entry), path.join(bundled, entry), { recursive: true });
  }
  const { bin, scripts, files, devDependencies, optionalDependencies, ...library } = core;
  fs.writeFileSync(path.join(bundled, "package.json"), JSON.stringify(library, null, 2) + "\n");
  manifest.dependencies.tmdspec = core.version;
  manifest.bundleDependencies = ["tmdspec"];
  fs.writeFileSync(path.join(scratch, "package.json"), JSON.stringify(manifest, null, 2) + "\n");
  pack(scratch);
} finally {
  fs.rmSync(scratch, { recursive: true, force: true });
}
