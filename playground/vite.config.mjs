// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const here = path.dirname(fileURLToPath(import.meta.url));

const staticSite = process.env.TMD_PLAYGROUND_STATIC === "1";

export default defineConfig({
  root: here,
  base: staticSite ? "./" : "/",
  define: {
    __TMD_STATIC__: JSON.stringify(staticSite),
  },
  worker: {
    format: "es",
  },
  cacheDir: process.env.TMD_PLAYGROUND_CACHE || path.join(here, "node_modules", ".vite"),
  plugins: [
    react(),
    {
      name: "playground-api",
      async configureServer(server) {
        const serverUrl = pathToFileURL(path.join(here, "server.mjs")).href;
        const { createServer } = await import(/* @vite-ignore */ serverUrl);
        const api = createServer();
        await new Promise((resolve, reject) => {
          api.once("error", reject);
          api.listen(0, "127.0.0.1", resolve);
        });
        const port = api.address().port;
        const http = await import("node:http");
        server.middlewares.use((req, res, next) => {
          if (!req.url?.startsWith("/api/") && !req.url?.startsWith("/vendor/")) return next();
          const target = `127.0.0.1:${port}`;
          const headers = { ...req.headers, host: target };
          if (headers.origin) {
            const local = [`http://${req.headers.host}`];
            if (local.includes(headers.origin)) headers.origin = `http://${target}`;
          }
          const proxy = http.request({ host: "127.0.0.1", port, path: req.url, method: req.method, headers }, (response) => {
            res.writeHead(response.statusCode || 502, response.headers);
            response.pipe(res);
          });
          proxy.on("error", (error) => {
            if (!res.headersSent) res.writeHead(502, { "Content-Type": "text/plain" });
            res.end(error.message);
          });
          res.on("close", () => proxy.destroy());
          req.pipe(proxy);
        });
        server.httpServer?.once("close", () => {
          api.closeAllConnections();
          api.close();
        });
      },
    },
  ],
  resolve: {
    dedupe: ["react", "react-dom"],
    alias: process.env.TMD_PLAYGROUND_WEBVIEW
      ? [
          { find: /^tmd-webview\/browser$/, replacement: path.join(process.env.TMD_PLAYGROUND_WEBVIEW, "tmd-webview.browser.js") },
          { find: /^tmd-webview\/style\.css$/, replacement: path.join(process.env.TMD_PLAYGROUND_WEBVIEW, "style.css") },
        ]
      : [],
  },
  server: {
    host: "127.0.0.1",
    port: 5173,
    fs: {
      allow: [
        path.resolve(here, ".."),
        ...["tmd-webview", "vibe-themes"].flatMap((name) => {
          const dir = path.join(here, "node_modules", name);
          return fs.existsSync(dir) ? [fs.realpathSync(dir)] : [];
        }),
      ],
    },
  },
  build: {
    outDir: "dist",
    emptyOutDir: true,
    chunkSizeWarningLimit: 1500,
  },
});
