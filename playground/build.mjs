// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(import.meta.url);
const args = process.argv.slice(2);
const outIndex = args.indexOf("--out-dir");
if (outIndex >= 0 && !args[outIndex + 1]) throw new Error("--out-dir requires a directory");

const local = path.resolve(here, "../packages/tmd-webview");
if (!args.includes("--skip-webview") && fs.existsSync(path.join(local, "build.mjs"))) {
  execFileSync(process.execPath, [path.join(local, "build.mjs")], { stdio: "inherit" });
}
for (const file of ["server.mjs", "shared.js"]) {
  execFileSync(process.execPath, ["--check", path.join(here, file)], { stdio: "inherit" });
}
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", path.join(here, "tsconfig.json")], {
  stdio: "inherit",
});

if (!args.includes("--check")) {
  const { build } = await import(pathToFileURL(require.resolve("vite")).href);
  await build({
    configFile: path.join(here, "vite.config.mjs"),
    ...(outIndex >= 0 ? { build: { outDir: path.resolve(args[outIndex + 1]), emptyOutDir: true } } : {}),
  });
}
