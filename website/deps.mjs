// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

export const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, "..");

const bases = [
  path.join(here, "package.json"),
  path.join(root, "package.json"),
  path.join(root, "packages/tmd-webview/package.json"),
  path.join(root, "playground/package.json"),
];

export function resolveDep(name) {
  for (const base of bases) {
    try {
      return createRequire(base).resolve(name);
    } catch {
      // Try the next package directory.
    }
  }
  throw new Error(`Cannot find ${name}. Install the dependencies described in website/README.md.`);
}

export function packageDir(name) {
  for (const base of bases) {
    const dir = path.join(path.dirname(base), "node_modules", name);
    if (fs.existsSync(path.join(dir, "package.json"))) return fs.realpathSync(dir);
  }
  let dir = path.dirname(resolveDep(name));
  while (dir !== path.dirname(dir)) {
    const file = path.join(dir, "package.json");
    if (fs.existsSync(file) && JSON.parse(fs.readFileSync(file, "utf8")).name === name) return dir;
    dir = path.dirname(dir);
  }
  throw new Error(`Cannot find package ${name}.`);
}
