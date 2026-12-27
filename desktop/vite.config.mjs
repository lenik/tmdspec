// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const playground = path.resolve(here, "../playground");
const require = createRequire(path.join(playground, "package.json"));

function resolvePackage(name) {
  const local = path.join(here, "node_modules", name);
  if (fs.existsSync(local)) return fs.realpathSync(local);
  return fs.realpathSync(path.join(playground, "node_modules", name));
}

const { default: react } = await import(require.resolve("@vitejs/plugin-react"));

export default {
  root: here,
  base: "./",
  cacheDir: process.env.TMD_DESKTOP_CACHE || path.join(here, "node_modules", ".vite"),
  plugins: [react()],
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: [
      { find: /^react$/, replacement: resolvePackage("react") },
      { find: /^react-dom$/, replacement: resolvePackage("react-dom") },
      { find: /^react\/(.*)$/, replacement: resolvePackage("react") + "/$1" },
      { find: /^react-dom\/(.*)$/, replacement: resolvePackage("react-dom") + "/$1" },
      { find: /^tmd-webview\/browser$/, replacement: path.join(resolvePackage("tmd-webview"), "dist", "tmd-webview.browser.js") },
      { find: /^tmd-webview\/style\.css$/, replacement: path.join(resolvePackage("tmd-webview"), "dist", "style.css") },
      { find: /^vibe-themes\/(.*)$/, replacement: resolvePackage("vibe-themes") + "/$1" },
    ],
  },
  server: { host: "127.0.0.1", port: 5174, fs: { allow: [path.resolve(here, ".."), resolvePackage("react"), resolvePackage("react-dom"), resolvePackage("vibe-themes")] } },
  build: { outDir: "dist", emptyOutDir: true, chunkSizeWarningLimit: 1500 },
};
