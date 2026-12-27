// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { EDITS, isModification, splitQuery } from "../../shared.js";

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

export class QueryError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}
const HttpError = QueryError;

function normalizeArgs(engine, query) {
  if (engine !== "mdq" && engine !== "tmdq") throw new HttpError(400, "Unknown query language.");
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
  if (engine === "mdq") {
    if (!["echo", "select"].includes(action)) {
      throw new HttpError(400, "The playground supports echo, select, and describe for mdq.");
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

export async function evaluateWith(body, runtime) {
  const engine = body?.engine;
  let args = normalizeArgs(engine, body.query);

  // Move leading --multiple or other simple flags after the query.
  const leading = [];
  while (engine === "tmdq" && args.length && ["--multiple", "--quiet", "--json", "--dry-run"].includes(args[0])) {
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

  const needsMap = !isModification(engine, inner) && ["echo", "select", "agenda", "tree"].includes(action);
  const session = await runtime.open(engine, docs, needsMap);
  const started = Date.now();
  try {
    const describeArgs = ["describe", ...inner.filter((a, i) => !(a === "--json" && i > 0)), "--json"];
    // Removing --json is safe because it is a global option.
    const analysis = await session.run(describeArgs);
    if (analysis.code !== 0) {
      return { status: "error", error: analysis.stderr.trim() || analysis.stdout.trim() || "The query could not be analyzed." };
    }
    const plan = JSON.parse(analysis.stdout);
    const confirmation = await runtime.confirm(JSON.stringify([engine, args, [...docs]]));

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
    const result = await session.run(executeArgs);
    const elapsed = Date.now() - started;

    if (modification) {
      const changes = [];
      const after = await session.documents();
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
    const preview = previewable ? ((await runtime.render(result.stdout)) ?? "") : null;
    let taskMap = [];
    const mapping = previewable ? await session.mapping() : null;
    if (mapping !== null) {
      taskMap = mapping.map((m) => ({
        ...m,
        file: runtime.basename(m.file),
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
    await session.close();
  }
}

