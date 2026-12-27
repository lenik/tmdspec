// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from "node:child_process";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath, pathToFileURL } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const require = createRequire(path.resolve(here, "../playground/package.json"));

execFileSync(process.execPath, [path.resolve(here, "../packages/tmd-webview/build.mjs")], { stdio: "inherit" });
execFileSync(process.execPath, [require.resolve("typescript/bin/tsc"), "-p", path.join(here, "tsconfig.json")], {
  stdio: "inherit",
});
if (!process.argv.includes("--check")) {
  const { build } = await import(pathToFileURL(require.resolve("vite")).href);
  await build({ configFile: path.join(here, "vite.config.mjs") });
}
