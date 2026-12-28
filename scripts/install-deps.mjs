#!/usr/bin/env node
// Copyright (C) 2026 Lenik <tmdspec@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

// Install the JavaScript dependencies of tmdspec, tmd-webview, and the
// playground, linking the packages that live in this repository.
import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const webview = path.join(root, "packages", "tmd-webview");
const playground = path.join(root, "playground");
const registry = process.env.TMDSPEC_NPM_REGISTRY || "https://registry.npmmirror.com";

function npmCommand() {
  const nodeDir = path.dirname(process.execPath);
  const candidates = [
    process.env.npm_execpath,
    path.join(nodeDir, "node_modules", "npm", "bin", "npm-cli.js"),
    path.resolve(nodeDir, "..", "lib", "node_modules", "npm", "bin", "npm-cli.js"),
    "/usr/share/nodejs/npm/bin/npm-cli.js",
  ].filter(Boolean);
  const cli = candidates.find((file) => /npm-cli\.js$/.test(file) && fs.existsSync(file));
  if (cli) return [process.execPath, cli];
  return process.platform === "win32" ? ["npm.cmd"] : ["npm"];
}

export function npm(args, cwd) {
  const [command, ...prefix] = npmCommand();
  execFileSync(command, [...prefix, ...args], {
    cwd,
    stdio: "inherit",
    shell: command === "npm.cmd",
  });
}

function readJson(file) {
  return JSON.parse(fs.readFileSync(file, "utf8"));
}

export function link(target, location) {
  fs.mkdirSync(path.dirname(location), { recursive: true });
  fs.rmSync(location, { recursive: true, force: true });
  const relative = path.relative(path.dirname(location), target);
  if (process.platform === "win32") fs.symlinkSync(target, location, "junction");
  else fs.symlinkSync(relative, location, "dir");
}

// Install dependencies in a scratch directory so that local packages are not
// requested from the registry and the checked-in manifest stays unchanged.
export function installInto(manifest, destination, local = {}) {
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "tmdspec-deps-"));
  try {
    const pkg = { name: `${manifest.name}-deps`, private: true, version: "0.0.0" };
    for (const field of ["dependencies", "devDependencies", "optionalDependencies"]) {
      const entries = Object.entries(manifest[field] || {}).filter(([name]) => !(name in local));
      if (entries.length) pkg[field] = Object.fromEntries(entries);
    }
    fs.writeFileSync(path.join(scratch, "package.json"), JSON.stringify(pkg, null, 2));
    npm(["install", "--no-audit", "--no-fund", "--no-package-lock", `--registry=${registry}`], scratch);
    const modules = path.join(destination, "node_modules");
    fs.rmSync(modules, { recursive: true, force: true });
    fs.mkdirSync(destination, { recursive: true });
    fs.cpSync(path.join(scratch, "node_modules"), modules, { recursive: true, verbatimSymlinks: true });
    for (const [name, target] of Object.entries(local)) link(target, path.join(modules, name));
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const selected = new Set(process.argv.slice(2));
  const want = (name) => selected.size === 0 || selected.has(name);
  if (want("tmdspec")) {
    npm(["install", "--ignore-scripts", "--no-audit", "--no-fund", "--no-package-lock", `--registry=${registry}`], root);
  }
  if (want("tmd-webview")) {
    installInto(readJson(path.join(webview, "package.json")), webview, { tmdspec: root });
  }
  if (want("playground")) {
    installInto(readJson(path.join(playground, "package.json")), playground, { "tmd-webview": webview });
  }
}
