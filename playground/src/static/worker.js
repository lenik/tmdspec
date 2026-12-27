// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { evaluateWith } from "./evaluate.js";
import { runWasi } from "./wasi.js";

const DOC_NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*\.(md|markdown|tmd)$/u;
const modules = new Map();

function loadModule(engine, base) {
  if (!modules.has(engine)) {
    const promise = (async () => {
      const response = await fetch(new URL(`wasm/${engine}.wasm`, base));
      if (!response.ok) throw new Error(`Could not load the ${engine} WebAssembly engine (${response.status}).`);
      const module = await WebAssembly.compile(await response.arrayBuffer());
      self.postMessage({ type: "module", engine, module });
      return module;
    })();
    modules.set(engine, promise);
    promise.catch(() => modules.delete(engine));
  }
  return modules.get(engine);
}

async function evaluate(body, base) {
  return evaluateWith(body, {
    async open(engine, docs, needsMap) {
      const module = await loadModule(engine, base);
      let files = Object.fromEntries(docs);
      return {
        async run(args) {
          const env = {
            HOME: "/.tmd-runtime",
            USERPROFILE: "/.tmd-runtime",
            XDG_CACHE_HOME: "/.tmd-runtime",
            XDG_CONFIG_HOME: "/.tmd-runtime",
            XDG_DATA_HOME: "/.tmd-runtime",
            XDG_STATE_HOME: "/.tmd-runtime",
            TMPDIR: "/tmp",
            TMD_PLAYGROUND_DIR: "/",
            NO_COLOR: "1",
          };
          if (needsMap) env.TMD_PLAYGROUND_MAP = "/.preview-map.json";
          self.postMessage({ type: "started" });
          const result = runWasi(module, {
            args: [engine, ...args, "-C", "/", ...(engine === "tmdq" ? ["--no-index"] : [])],
            env,
            files,
          });
          files = result.files;
          const names = new Set([...docs.keys(), ...Object.keys(files).filter((n) => DOC_NAME.test(n))]);
          const clean = (text) => {
            for (const name of [...names].sort((a, b) => b.length - a.length)) {
              const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
              text = text.replace(new RegExp(`(^|[\\s"'(:=,])/${escaped}`, "gm"), `$1${name}`);
            }
            return text;
          };
          return { code: result.code, stdout: clean(result.stdout), stderr: clean(result.stderr) };
        },
        async documents() {
          return new Map(Object.entries(files).filter(([name]) => DOC_NAME.test(name)));
        },
        async mapping() {
          return Object.hasOwn(files, ".preview-map.json") ? JSON.parse(files[".preview-map.json"]) : null;
        },
        async close() {},
      };
    },
    async confirm(value) {
      if (globalThis.crypto?.subtle) {
        const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
        return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, "0")).join("");
      }
      return value;
    },
    render: () => "",
    basename: (file) => file.split("/").pop(),
  });
}

self.onmessage = async (event) => {
  try {
    for (const [engine, module] of Object.entries(event.data.modules || {})) {
      if (!modules.has(engine)) modules.set(engine, Promise.resolve(module));
    }
    const result = await evaluate(event.data.body, event.data.base);
    self.postMessage({ type: "result", result });
  } catch (error) {
    self.postMessage({
      type: "result",
      result: { status: "error", error: error instanceof Error ? error.message : String(error) },
    });
  }
};
