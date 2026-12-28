// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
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
const tsc = require.resolve("typescript/bin/tsc");
if (process.env.TMD_PLAYGROUND_WEBVIEW) {
  // Use the declarations from the alternate tmd-webview build.
  const webview = path.resolve(process.env.TMD_PLAYGROUND_WEBVIEW);
  const scratch = fs.mkdtempSync(path.join(os.tmpdir(), "tmd-playground-tsc-"));
  try {
    const config = path.join(scratch, "tsconfig.json");
    fs.writeFileSync(config, JSON.stringify({
      extends: path.join(here, "tsconfig.json"),
      compilerOptions: {
        paths: {
          "tmd-webview": [path.join(webview, "index.d.ts")],
          "tmd-webview/browser": [path.join(webview, "index.d.ts")],
        },
      },
    }));
    execFileSync(process.execPath, [tsc, "-p", config], { stdio: "inherit" });
  } finally {
    fs.rmSync(scratch, { recursive: true, force: true });
  }
} else {
  execFileSync(process.execPath, [tsc, "-p", path.join(here, "tsconfig.json")], { stdio: "inherit" });
}

if (!args.includes("--check")) {
  const { build } = await import(pathToFileURL(require.resolve("vite")).href);
  await build({
    configFile: path.join(here, "vite.config.mjs"),
    ...(outIndex >= 0 ? { build: { outDir: path.resolve(args[outIndex + 1]), emptyOutDir: true } } : {}),
  });
}
