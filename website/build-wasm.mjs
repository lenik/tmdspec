// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const target = "wasm32-wasip1";

export function buildWasm(outDir) {
  const env = { ...process.env };
  const targetDir = path.resolve(root, env.CARGO_TARGET_DIR || "target");
  env.CARGO_TARGET_DIR = targetDir;
  env.CARGO_INCREMENTAL = "0";
  env.CARGO_PROFILE_DEV_DEBUG = "0";
  env.CARGO_PROFILE_TEST_DEBUG = "0";

  // The browser runs each query in a single-threaded WebAssembly instance.
  env.LIBSQLITE3_FLAGS = [env.LIBSQLITE3_FLAGS, "-USQLITE_THREADSAFE -DSQLITE_THREADSAFE=0"]
    .filter(Boolean).join(" ");
  if (!env.CC_wasm32_wasip1) {
    env.CC_wasm32_wasip1 = env.WASI_CC || "clang";
  }

  // Use optimized builds without the time and memory cost of link-time optimization.
  const profile = [
    "--config", "profile.website.inherits=\"release\"",
    "--config", "profile.website.opt-level=2",
    "--config", "profile.website.lto=false",
    "--config", "profile.website.codegen-units=16",
    "--config", "profile.website.incremental=false",
    "--config", "profile.website.strip=true",
  ];
  fs.mkdirSync(outDir, { recursive: true });
  for (const engine of ["mdq", "tmdq"]) {
    const engineEnv = { ...env };
    execFileSync("cargo", [
      "build", "--locked",
      "--manifest-path", path.join(root, "Cargo.toml"),
      "-p", engine, "--bin", engine,
      "--target", target,
      "--profile", "website",
      ...profile,
    ], { cwd: root, env: engineEnv, stdio: "inherit" });
    fs.copyFileSync(path.join(targetDir, target, "website", `${engine}.wasm`), path.join(outDir, `${engine}.wasm`));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildWasm(path.resolve(process.argv[2] || path.join(here, "dist", "playground", "wasm")));
}
