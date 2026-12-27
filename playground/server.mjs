#!/usr/bin/env node
// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import http from "node:http";
import fs from "node:fs";
import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import { createRequire } from "node:module";
import { spawn } from "node:child_process";
import { fileURLToPath, pathToFileURL } from "node:url";
import { EDITS, isModification, splitQuery } from "./shared.js";

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, "..");
const MAX_BODY = 2 * 1024 * 1024;
const MAX_OUTPUT = 2 * 1024 * 1024;
const DOC_NAME = /^[\p{L}\p{N}_][\p{L}\p{N}_.-]*\.(md|markdown|tmd)$/u;

const READS = new Set(["echo", "select", "agenda", "tree", "grep", "count", "export", "lint"]);
const ALLOWED_OPTIONS = new Set([
  "--multiple", "--dry-run", "--json", "--quiet",
  "--first", "--before", "--after", "--root", "--create",
  "--priority", "--due", "--start", "--repeat", "--add-tag", "--assign", "--state",
  "--keep-children", "--remove", "--clear", "--to", "--under", "--reverse",
  "--before-date", "--depth", "--long",
  "--regexp", "--ignore-case", "--fixed-strings", "--word-regexp", "--invert-match",
  "--count", "--files-with-matches", "--files-without-match", "--line-number",
  "--no-line-number", "--with-filename", "--no-filename", "--only-matching",
  "--context", "--after-context", "--before-context", "--max-count", "--tasks",
  "--glob", "--format", "--fix",
]);

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function executable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.statSync(file).isFile();
  } catch {
    return false;
  }
}

export function findBinary(name) {
  const override = process.env[name === "mdquery" ? "TMDSPEC_MDQUERY" : "TMDSPEC_TMDQUERY"];
  if (override) {
    if (!executable(override)) throw new Error(`${override}: executable not found`);
    return path.resolve(override);
  }
  const suffix = process.platform === "win32" ? ".exe" : "";
  const targets = [
    process.env.CARGO_TARGET_DIR,
    path.join(root, "target"),
    path.join(root, "build", "cargo"),
  ].filter(Boolean);
  const local = [];
  for (const target of targets) {
    for (const profile of ["debug", "release", "quick"]) {
      const file = path.resolve(target, profile, name + suffix);
      if (executable(file)) local.push(file);
    }
  }
  if (local.length) {
    local.sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
    return local[0];
  }
  const installed = [
    path.resolve(root, "..", "..", "bin", name + suffix),
    ...(process.env.PATH || "").split(path.delimiter).filter(Boolean).map((p) => path.join(p, name + suffix)),
  ];
  const found = installed.find(executable);
  if (found) return path.resolve(found);
  throw new Error(`${name} was not found. Build it with: cargo build --workspace`);
}

function localDay(date = new Date()) {
  return Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
}

export async function loadDemo() {
  const dir = path.join(here, "demo");
  const names = (await fsp.readdir(dir)).filter((n) => DOC_NAME.test(n)).sort();
  // Keep demonstration deadlines relative to the day the playground is opened.
  const order = ["guide.md", "people.md", "project.tmd", "home.tmd", "archive.tmd", "catalog.md", "release.tmd", "operations.tmd", "large.md"];
  names.sort((a, b) => {
    const x = order.indexOf(a), y = order.indexOf(b);
    return (x < 0 ? 99 : x) - (y < 0 ? 99 : y) || a.localeCompare(b);
  });
  const shift = localDay() - Date.UTC(2026, 11, 27);
  const documents = await Promise.all(names.map(async (name) => {
    let content = await fsp.readFile(path.join(dir, name), "utf8");
    if (name.endsWith(".tmd")) {
      content = content.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => {
        const t = Date.parse(d + "T00:00:00Z");
        return Number.isNaN(t) ? d : new Date(t + shift).toISOString().slice(0, 10);
      });
    }
    return { name, content, selected: !["large.md", "catalog.md", "release.tmd", "operations.tmd"].includes(name) };
  }));
  const templates = JSON.parse(await fsp.readFile(path.join(here, "templates.json"), "utf8"));
  return { documents, templates };
}

function runProcess(binary, args, options, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new HttpError(499, "Query cancelled."));
      return;
    }
    let command = binary;
    let commandArgs = args;
    // Limit memory used by a confirmed query on Linux.
    if (process.platform === "linux" && executable("/usr/bin/prlimit")) {
      command = "/usr/bin/prlimit";
      commandArgs = ["--as=2147483648", "--", binary, ...args];
    }
    const child = spawn(command, commandArgs, {
      cwd: options.cwd,
      env: options.env,
      stdio: ["ignore", "pipe", "pipe"],
      detached: process.platform !== "win32",
      windowsHide: true,
    });
    const stdout = [];
    const stderr = [];
    let size = 0;
    let failure = null;
    const kill = (error) => {
      if (!failure) failure = error;
      try {
        if (process.platform !== "win32" && child.pid) process.kill(-child.pid, "SIGKILL");
        else child.kill("SIGKILL");
      } catch {
        child.kill("SIGKILL");
      }
    };
    const timer = setTimeout(() => kill(new HttpError(408, "The query exceeded the time limit and was stopped.")), options.timeout);
    const abort = () => kill(new HttpError(499, "Query cancelled."));
    signal?.addEventListener("abort", abort, { once: true });
    const collect = (target) => (chunk) => {
      size += chunk.length;
      if (size > MAX_OUTPUT) {
        kill(new HttpError(413, "The query produced too much output. Add a condition or a smaller limit."));
      } else {
        target.push(chunk);
      }
    };
    child.stdout.on("data", collect(stdout));
    child.stderr.on("data", collect(stderr));
    const cleanup = () => {
      clearTimeout(timer);
      signal?.removeEventListener("abort", abort);
    };
    child.on("error", (e) => {
      cleanup();
      reject(e);
    });
    child.on("close", (code) => {
      cleanup();
      if (failure) reject(failure);
      else resolve({
        code,
        stdout: Buffer.concat(stdout).toString("utf8"),
        stderr: Buffer.concat(stderr).toString("utf8"),
      });
    });
  });
}

const require = createRequire(import.meta.url);

function packageDir(name) {
  const candidates = [
    path.join(here, "node_modules", name),
    path.join(root, "packages", name),
    path.join(root, "node_modules", name),
  ];
  for (let dir = path.dirname(root); ; dir = path.dirname(dir)) {
    candidates.push(path.join(dir, "node_modules", name));
    if (dir === path.dirname(dir)) break;
  }
  candidates.push(path.join("/usr/share", name), path.join("/usr/lib/node_modules", name), path.join("/usr/local/lib/node_modules", name));
  for (const dir of candidates) {
    if (fs.existsSync(path.join(dir, "package.json"))) return dir;
  }
  try {
    return path.dirname(require.resolve(`${name}/package.json`));
  } catch {
    return null;
  }
}

let renderer;
async function render(source) {
  if (renderer === undefined) {
    try {
      const dir = packageDir("tmd-webview");
      renderer = (await import(pathToFileURL(path.join(dir, "dist", "index.js")).href)).renderToHtml;
    } catch {
      renderer = null;
    }
  }
  return renderer ? renderer(source) : null;
}

function normalizeArgs(engine, query) {
  if (engine !== "mdquery" && engine !== "tmdquery") throw new HttpError(400, "Unknown query language.");
  if (typeof query !== "string") throw new HttpError(400, "The query must be text.");
  if (query.length > 20000) throw new HttpError(400, "The query is too long.");
  let args;
  try {
    // Allow a command name followed by leading options, and leading options themselves.
    args = splitQuery(query, engine);
  } catch (e) {
    throw new HttpError(400, e.message);
  }
  return args;
}

function validateArgs(engine, args) {
  if (!args.length) throw new HttpError(400, "Enter a query.");
  const describe = args[0] === "describe";
  const inner = describe ? args.slice(1) : args;
  const action = inner[0];
  if (!action) throw new HttpError(400, "describe requires an action.");
  if (engine === "mdquery") {
    if (!["echo", "select"].includes(action)) {
      throw new HttpError(400, "The playground supports echo, select, and describe for mdquery.");
    }
    for (const a of inner) {
      if (a.startsWith("--") || a === "-C" || a === "-h") {
        if (describe && a === "--json") continue;
        throw new HttpError(400, `${a} is not available in the playground.`);
      }
    }
  } else {
    if (!READS.has(action) && !EDITS.has(action)) {
      throw new HttpError(400, `${action} is not available in the playground.`);
    }
    for (const a of inner) {
      if (a === "--") throw new HttpError(400, "-- is not available in the playground.");
      if (a.startsWith("-") && a !== "-" && !/^-\d/.test(a)) {
        const name = a.split("=", 1)[0];
        if (!ALLOWED_OPTIONS.has(name)) {
          throw new HttpError(400, `${name} is not available in the playground.`);
        }
      }
    }
    if (action === "export") {
      for (let i = 1; i < inner.length; i++) {
        if ((inner[i] === "--format" && inner[i + 1] === "pdf") || inner[i] === "--format=pdf") {
          throw new HttpError(400, "PDF export is not available in the playground.");
        }
      }
    }
  }
  return { describe, inner, action };
}

export async function evaluate(body, signal) {
  const engine = body?.engine;
  let args = normalizeArgs(engine, body.query);

  // Move leading --multiple or other simple flags after the query.
  const leading = [];
  while (engine === "tmdquery" && args.length && ["--multiple", "--quiet", "--json", "--dry-run"].includes(args[0])) {
    leading.push(args[0]);
    args = args.slice(1);
  }
  args.push(...leading);

  const { describe, inner, action } = validateArgs(engine, args);
  if (!Array.isArray(body.documents)) throw new HttpError(400, "Documents are required.");
  if (body.documents.length > 50) throw new HttpError(400, "Too many documents.");
  const docs = new Map();
  for (const d of body.documents) {
    if (!d || typeof d.name !== "string" || !DOC_NAME.test(d.name) || typeof d.content !== "string") {
      throw new HttpError(400, "Invalid document name or content.");
    }
    if (docs.has(d.name)) throw new HttpError(400, `Duplicate document: ${d.name}`);
    docs.set(d.name, d.content);
  }
  if (!docs.size) {
    return { status: "empty", output: "", message: "Select at least one document." };
  }

  const binary = findBinary(engine);
  const base = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), "tmd-playground-")));
  const cwd = path.join(base, "documents");
  const started = Date.now();
  try {
    await fsp.mkdir(cwd);
    for (const dir of ["home", "cache", "config", "data"]) await fsp.mkdir(path.join(base, dir));
    for (const [name, content] of docs) await fsp.writeFile(path.join(cwd, name), content);

    const env = { ...process.env };
    for (const key of ["TMDPATH", "TMD_INDEX_DB", "TMDCHECK_BIN", "EDITOR", "VISUAL", "TMD_PLAYGROUND_MAP"]) delete env[key];
    const mapFile = path.join(base, "preview-map.json");
    if (!isModification(engine, inner) && ["echo", "select", "agenda", "tree"].includes(action)) {
      env.TMD_PLAYGROUND_MAP = mapFile;
    }
    Object.assign(env, {
      HOME: path.join(base, "home"),
      USERPROFILE: path.join(base, "home"),
      XDG_CACHE_HOME: path.join(base, "cache"),
      XDG_CONFIG_HOME: path.join(base, "config"),
      XDG_DATA_HOME: path.join(base, "data"),
      XDG_STATE_HOME: path.join(base, "data"),
      TMD_PLAYGROUND_DIR: cwd,
      NO_COLOR: "1",
    });
    const options = { cwd, env, timeout: 5000 };
    const common = ["-C", cwd, ...(engine === "tmdquery" ? ["--no-index"] : [])];
    const clean = (s) => s.split(cwd + path.sep).join("").split(cwd).join(".");
    const run = async (a) => {
      const r = await runProcess(binary, [...a, ...common], options, signal);
      return { ...r, stdout: clean(r.stdout), stderr: clean(r.stderr) };
    };

    const describeArgs = ["describe", ...inner.filter((a, i) => !(a === "--json" && i > 0)), "--json"];
    // Removing --json is safe because it is a global option.
    const analysis = await run(describeArgs);
    if (analysis.code !== 0) {
      return { status: "error", error: analysis.stderr.trim() || analysis.stdout.trim() || "The query could not be analyzed." };
    }
    const plan = JSON.parse(analysis.stdout);
    const confirmation = createHash("sha256")
      .update(JSON.stringify([engine, args, [...docs]]))
      .digest("hex");

    if (describe || body.describeOnly) {
      return {
        status: "plan",
        plan,
        elapsed: Date.now() - started,
      };
    }
    if (plan.expensive && body.confirmation !== confirmation) {
      return { status: "blocked", plan, confirmation, elapsed: Date.now() - started };
    }

    const modification = isModification(engine, inner);
    const executeArgs = modification ? args.filter((a) => a !== "--dry-run") : args;
    const result = await run(executeArgs);
    const elapsed = Date.now() - started;

    if (modification) {
      const changes = [];
      const after = new Map();
      for (const entry of await fsp.readdir(cwd, { withFileTypes: true })) {
        if (entry.isFile() && DOC_NAME.test(entry.name)) {
          after.set(entry.name, await fsp.readFile(path.join(cwd, entry.name), "utf8"));
        }
      }
      for (const name of new Set([...docs.keys(), ...after.keys()])) {
        const before = docs.get(name) ?? "";
        const next = after.get(name) ?? "";
        if (docs.has(name) !== after.has(name) || before !== next) {
          changes.push({
            name,
            before,
            after: next,
            created: !docs.has(name),
            deleted: !after.has(name),
          });
        }
      }
      if (result.code !== 0 && changes.length === 0) {
        return { status: "error", error: result.stderr.trim() || result.stdout.trim() || "The modification failed.", plan, elapsed };
      }
      return {
        status: "diff",
        changes,
        output: [result.stdout, result.stderr].filter(Boolean).join("\n").trim(),
        plan,
        elapsed,
      };
    }

    // grep and lint may exit with status 1 to report no matches or diagnostics.
    const diagnostic = (action === "grep" || action === "lint") && result.code === 1;
    if (result.code !== 0 && !(diagnostic && (result.stdout || !result.stderr))) {
      return {
        status: "error",
        error: result.stderr.trim() || result.stdout.trim() || `The query stopped with exit status ${result.code}.`,
        plan,
        elapsed,
      };
    }
    const json = args.includes("--json");
    let exportFormat = "markdown";
    if (action === "export") {
      for (let i = 1; i < args.length; i++) {
        if (args[i] === "--format") exportFormat = args[i + 1] || "";
        else if (args[i].startsWith("--format=")) exportFormat = args[i].slice(9);
      }
    }
    const previewable = !json && (["echo", "select", "agenda", "tree"].includes(action)
      || (action === "export" && ["markdown", "md", "tmd"].includes(exportFormat)));
    // The browser renders the output with tmd-webview.
    const preview = previewable ? ((await render(result.stdout)) ?? "") : null;
    let taskMap = [];
    if (previewable && fs.existsSync(mapFile)) {
      taskMap = JSON.parse(await fsp.readFile(mapFile, "utf8"));
      taskMap = taskMap.map((m) => ({
        ...m,
        file: path.basename(m.file),
      })).filter((m) => docs.has(m.file));
    }
    return {
      status: "result",
      output: result.stdout,
      warning: result.stderr.trim(),
      preview,
      taskMap,
      plan,
      elapsed,
    };
  } finally {
    await fsp.rm(base, { recursive: true, force: true });
  }
}

const VENDOR = {
  "/vendor/vibe-themes/": ["vibe-themes", "web"],
  "/vendor/tmd-webview/": ["tmd-webview", "dist"],
};
const MIME = {
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".woff2": "font/woff2",
};

export function createServer() {
  let active = 0;
  const server = http.createServer(async (req, res) => {
    const headers = {
      "X-Content-Type-Options": "nosniff",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "Content-Security-Policy": "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: https:; font-src 'self' data:; object-src 'none'; base-uri 'none'; frame-ancestors 'none'",
    };
    const send = (status, type, data) => {
      if (res.writableEnded || res.destroyed) return;
      res.writeHead(status, { ...headers, "Content-Type": type });
      res.end(data);
    };
    const json = (status, data) => send(status, "application/json; charset=utf-8", JSON.stringify(data));
    try {
      const port = server.address().port;
      const hosts = [`127.0.0.1:${port}`, `localhost:${port}`];
      if (!hosts.includes(req.headers.host)) throw new HttpError(403, "Invalid host.");
      const url = new URL(req.url, `http://${req.headers.host}`);
      if (req.method === "GET" && (url.pathname === "/" || url.pathname === "/index.html")) {
        try {
          send(200, "text/html; charset=utf-8", await fsp.readFile(path.join(here, "dist", "index.html")));
        } catch {
          throw new HttpError(503, "The playground web interface is not built. Run npm run build in the playground directory.");
        }
        return;
      }
      if (req.method === "GET" && url.pathname.startsWith("/assets/")) {
        const name = url.pathname.slice("/assets/".length);
        const type = MIME[path.extname(name)];
        if (!/^[\w.-]+$/.test(name) || name.startsWith(".") || !type) throw new HttpError(404, "Not found.");
        try {
          send(200, type, await fsp.readFile(path.join(here, "dist", "assets", name)));
        } catch {
          throw new HttpError(404, "Not found.");
        }
        return;
      }
      if (req.method === "GET") {
        for (const [prefix, [name, sub]] of Object.entries(VENDOR)) {
          if (!url.pathname.startsWith(prefix)) continue;
          const dir = packageDir(name);
          if (!dir) throw new HttpError(404, `${name} is not installed. Run npm install in the playground directory.`);
          const base = path.join(dir, sub);
          let relative;
          try {
            relative = decodeURIComponent(url.pathname.slice(prefix.length));
          } catch {
            throw new HttpError(400, "Invalid path.");
          }
          const file = path.resolve(base, relative);
          const type = MIME[path.extname(file)];
          if (!file.startsWith(base + path.sep) || !type) throw new HttpError(404, "Not found.");
          let data;
          try {
            data = await fsp.readFile(file);
          } catch {
            throw new HttpError(404, `Not found: ${url.pathname}`);
          }
          send(200, type, data);
          return;
        }
      }
      if (req.method === "GET" && url.pathname === "/api/demo") {
        json(200, await loadDemo());
        return;
      }
      if (req.method === "POST" && url.pathname === "/api/query") {
        if (req.headers.origin && req.headers.origin !== `http://${req.headers.host}`) {
          throw new HttpError(403, "Invalid origin.");
        }
        if (req.headers["x-tmd-playground"] !== "1" ||
            !(req.headers["content-type"] || "").startsWith("application/json")) {
          throw new HttpError(403, "Expected a playground request.");
        }
        if (active >= 8) throw new HttpError(429, "Too many queries are running. Try again shortly.");
        active++;
        const controller = new AbortController();
        res.on("close", () => {
          if (!res.writableEnded) controller.abort();
        });
        try {
          const chunks = [];
          let size = 0;
          for await (const chunk of req) {
            size += chunk.length;
            if (size > MAX_BODY) throw new HttpError(413, "The request is too large.");
            chunks.push(chunk);
          }
          let body;
          try {
            body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
          } catch {
            throw new HttpError(400, "Invalid JSON.");
          }
          json(200, await evaluate(body, controller.signal));
        } finally {
          active--;
        }
        return;
      }
      throw new HttpError(404, "Not found.");
    } catch (e) {
      json(e.status || 500, { status: "error", error: e.message });
    }
  });
  return server;
}

async function main() {
  let port = 4173;
  const args = process.argv.slice(2);
  for (let i = 0; i < args.length; i++) {
    if (args[i] === "--port" && args[i + 1] !== undefined) {
      port = Number(args[++i]);
      if (!Number.isInteger(port) || port < 0 || port > 65535) {
        console.error("Invalid port.");
        process.exit(2);
      }
    } else if (args[i] === "--help" || args[i] === "-h") {
      console.log("Usage: tmd-playground [--port PORT]\n       tmdspec playground [--port PORT]\n\nStart the local mdquery and tmdquery playground. The default port is 4173.");
      return;
    } else if (args[i] === "--version" || args[i] === "-v") {
      console.log(JSON.parse(fs.readFileSync(path.join(here, "package.json"), "utf8")).version);
      return;
    } else {
      console.error(`Unknown option: ${args[i]}`);
      process.exit(2);
    }
  }
  try {
    findBinary("mdquery");
    findBinary("tmdquery");
    for (const name of ["tmd-webview", "vibe-themes"]) {
      if (!packageDir(name)) {
        throw new Error(`${name} is not installed. Run npm install --registry=https://registry.npmmirror.com in ${here}`);
      }
    }
  } catch (e) {
    console.error(e.message);
    process.exit(1);
  }
  const server = createServer();
  server.on("error", (e) => {
    console.error(`playground: ${e.message}`);
    process.exit(1);
  });
  server.listen(port, "127.0.0.1", () => {
    console.log(`TMD playground: http://127.0.0.1:${server.address().port}/`);
  });
}

if (process.argv[1] && fs.realpathSync(process.argv[1]) === fs.realpathSync(fileURLToPath(import.meta.url))) {
  main();
}
