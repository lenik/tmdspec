#!/usr/bin/env node
import { readFileSync, readdirSync, statSync, writeFileSync } from "node:fs";
import path from "node:path";
import { lint, fix } from "../dist/lint.js";
import { complete } from "../dist/complete.js";
import { loadTranslator } from "./i18n.mjs";

const _ = loadTranslator();

const HELP = `${_("Usage:")}
  tmdspec lint [options] [file-or-directory ...]
  tmdspec complete --stdin --line L --column C [--format json]
  tmdspec playground [--port PORT]
  tmdlint [options] [file-or-directory ...]

${_("Lint TMD documents. Directories are searched recursively for .tmd files.")}
${_("With no input, the current directory is searched.")}

${_("Options:")}
  -f, --format <text|json>  ${_("Output format (default: text)")}
      --stdin               ${_("Read the document from standard input")}
      --fix                 ${_("Apply safe fixes; with stdin, write fixed text to stdout")}
      --warnings-as-errors  ${_("Exit with status 1 when warnings are present")}
      --quiet               ${_("Show errors only")}
      --disable <codes>     ${_("Suppress comma-separated diagnostic codes")}
      --line <number>       ${_("Completion line (1-based)")}
      --column <number>     ${_("Completion column (1-based)")}
  -h, --help                ${_("Show this help")}
  -v, --version             ${_("Show the package version")}

Exit status: 0 success, 1 lint errors, 2 usage or input/output error.
`;

class UsageError extends Error {}

function readDocument(file) {
  const bytes = file === null ? readFileSync(0) : readFileSync(file);
  try {
    return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    throw new Error(`${file ?? "<stdin>"}: invalid UTF-8`);
  }
}

function collect(input, files, explicit = true) {
  const st = statSync(input);
  if (st.isDirectory()) {
    for (const entry of readdirSync(input, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))) {
      if (entry.name.startsWith(".") || entry.name === "node_modules") continue;
      const child = path.join(input, entry.name);
      if (entry.isDirectory()) collect(child, files, false);
      else if (entry.isFile() && path.extname(entry.name).toLowerCase() === ".tmd") files.add(child);
    }
  } else if (st.isFile()) {
    if (explicit || path.extname(input).toLowerCase() === ".tmd") files.add(input);
  } else {
    throw new Error(`${input}: not a regular file or directory`);
  }
}

function main(argv) {
  const invoked = (process.env.TMDSPEC_COMMAND || path.basename(process.argv[1] ?? "")).replace(/\.(?:mjs|cmd|exe)$/, "");
  let args = [...argv];
  let command = "lint";
  if (args[0] === "lint" || args[0] === "complete") command = args.shift();
  else if (invoked !== "tmdlint" && args[0] && !args[0].startsWith("-")) {
    // Treat bare file arguments as lint input for convenience.
    command = "lint";
  }

  const opts = { format: "text", disable: [] };
  const inputs = [];
  let ended = false;
  for (let i = 0; i < args.length; i++) {
    let arg = args[i];
    if (ended) {
      inputs.push(arg);
      continue;
    }
    if (arg === "--") {
      ended = true;
      continue;
    }
    let inline;
    if (arg.startsWith("--") && arg.includes("=")) {
      const eq = arg.indexOf("=");
      inline = arg.slice(eq + 1);
      arg = arg.slice(0, eq);
    }
    const value = () => {
      if (inline !== undefined) return inline;
      if (i + 1 >= args.length) throw new UsageError(`${arg} requires a value`);
      return args[++i];
    };
    switch (arg) {
      case "-h": case "--help":
        process.stdout.write(HELP);
        return 0;
      case "-v": case "--version": {
        const pkg = JSON.parse(readFileSync(new URL("../package.json", import.meta.url), "utf8"));
        process.stdout.write(`${pkg.version}\n`);
        return 0;
      }
      case "-f": case "--format":
        opts.format = value();
        if (!["text", "json"].includes(opts.format)) throw new UsageError(`unsupported format '${opts.format}'`);
        break;
      case "--stdin": opts.stdin = true; break;
      case "--fix": opts.fix = true; break;
      case "--warnings-as-errors": opts.warningsAsErrors = true; break;
      case "--quiet": opts.quiet = true; break;
      case "--disable":
        opts.disable.push(...value().split(",").map((s) => s.trim()).filter(Boolean));
        break;
      case "--line": opts.line = Number(value()); break;
      case "--column": opts.column = Number(value()); break;
      default:
        if (arg === "-") opts.stdin = true;
        else if (arg.startsWith("-")) throw new UsageError(`unknown option '${arg}'`);
        else inputs.push(arg);
    }
  }

  if (command === "complete") {
    if (!opts.stdin && inputs.length !== 1) throw new UsageError("complete requires --stdin or one file");
    if (opts.stdin && inputs.length > 1) throw new UsageError("complete accepts at most one filename");
    if (!Number.isInteger(opts.line) || !Number.isInteger(opts.column) || opts.line < 1 || opts.column < 1) {
      throw new UsageError("complete requires positive --line and --column");
    }
    const source = readDocument(opts.stdin ? null : inputs[0]);
    let items;
    try {
      items = complete(source, opts.line, opts.column);
    } catch (error) {
      throw new UsageError(error.message);
    }
    process.stdout.write(JSON.stringify(items) + "\n");
    return 0;
  }

  if (opts.line !== undefined || opts.column !== undefined) {
    throw new UsageError("--line and --column are only valid with complete");
  }
  if (opts.stdin && inputs.length > 1) throw new UsageError("--stdin accepts at most one filename");
  if (opts.fix && opts.stdin && opts.format === "json") {
    throw new UsageError("--fix with --stdin writes the fixed document to stdout; use text format");
  }

  const files = new Set();
  let failed = false;
  const reportError = (error) => {
    failed = true;
    process.stderr.write(`tmdspec: ${error.message}\n`);
  };
  if (opts.stdin) files.add(inputs[0] ?? "<stdin>");
  else {
    for (const input of inputs.length ? inputs : ["."]) {
      try {
        collect(input, files);
      } catch (error) {
        reportError(error);
      }
    }
  }

  const results = [];
  let errors = 0, warnings = 0;
  for (const file of files) {
    try {
      const original = readDocument(opts.stdin ? null : file);
      let source = original;
      if (opts.fix) {
        source = fix(original, { disable: opts.disable });
        if (opts.stdin) process.stdout.write(source);
        else if (source !== original) writeFileSync(file, source, "utf8");
      }
      let diagnostics = lint(source, { disable: opts.disable });
      if (opts.quiet) diagnostics = diagnostics.filter((d) => d.severity === "error");
      for (const d of diagnostics) {
        if (d.severity === "error") errors++;
        else warnings++;
      }
      results.push({ file, diagnostics });
    } catch (error) {
      reportError(error);
    }
  }

  if (opts.format === "json") {
    process.stdout.write(JSON.stringify({ files: results, errors, warnings }, null, 2) + "\n");
  } else {
    const out = opts.fix && opts.stdin ? process.stderr : process.stdout;
    for (const result of results) {
      for (const d of result.diagnostics) {
        out.write(`${result.file}:${d.line}:${d.column}: ${d.severity}: ${d.message} [${d.code}]\n`);
      }
    }
  }
  if (failed) return 2;
  if (errors || (opts.warningsAsErrors && warnings)) return 1;
  return 0;
}

try {
  const args = process.argv.slice(2);
  const invoked = process.env.TMDSPEC_COMMAND || path.basename(process.argv[1] ?? "");
  if (args[0] === "playground" && !/^tmdlint(?:\.|$)/.test(invoked)) {
    const { spawn } = await import("node:child_process");
    const { fileURLToPath } = await import("node:url");
    const server = fileURLToPath(new URL("../playground/server.mjs", import.meta.url));
    const child = spawn(process.execPath, [server, ...args.slice(1)], { stdio: "inherit" });
    for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
    child.on("exit", (code) => { process.exitCode = code ?? 1; });
  } else {
    process.exitCode = main(args);
  }
} catch (error) {
  process.stderr.write(`tmdspec: ${error.message}\n`);
  if (error instanceof UsageError) process.stderr.write("Run 'tmdspec --help' for usage.\n");
  process.exitCode = 2;
}
