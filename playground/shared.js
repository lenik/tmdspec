// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

export const EDITS = new Set([
  "check", "toggle", "add", "remove", "rename", "update", "set", "tag", "untag",
  "assign", "note", "move", "copy", "sort", "archive",
]);

/**
 * Split playground input into command-line arguments.
 * Single quotes mark query literals and are preserved there.
 * Double quotes group an argument and are removed, as in a shell.
 */
export function splitQuery(input, engine) {
  const words = [];
  let word = null;
  const start = () => {
    if (!word) word = { parts: [] };
  };
  const add = (text, kind = "plain") => {
    start();
    word.parts.push({ text, kind });
  };
  for (let i = 0; i < input.length; i++) {
    const c = input[i];
    if (/\s/.test(c)) {
      if (word) {
        words.push(word);
        word = null;
      }
      continue;
    }
    if (c === "{") {
      let depth = 0;
      let j = i;
      for (; j < input.length; j++) {
        if (input[j] === "\\" && j + 1 < input.length) {
          j++;
          continue;
        }
        if (input[j] === "{") depth++;
        else if (input[j] === "}" && --depth === 0) break;
      }
      if (depth !== 0) throw new Error("Unterminated fragment.");
      add(input.slice(i, j + 1));
      i = j;
      continue;
    }
    if (c === "\\") {
      const next = input[i + 1];
      if (next === "\n") {
        i++;
      } else if (next !== undefined && /[\s#*<>()'"\\]/.test(next)) {
        add(next);
        i++;
      } else {
        add(c);
      }
      continue;
    }
    if (c === "'") {
      let j = i + 1;
      let value = "";
      let closed = false;
      while (j < input.length) {
        if (input[j] === "'") {
          if (input[j + 1] === "'") {
            value += "''";
            j += 2;
            continue;
          }
          closed = true;
          break;
        }
        value += input[j++];
      }
      if (!closed) throw new Error("Unterminated single quote.");
      add(value, "single");
      i = j;
      continue;
    }
    if (c === '"') {
      start();
      let closed = false;
      for (i++; i < input.length; i++) {
        if (input[i] === '"') {
          closed = true;
          break;
        }
        if (input[i] === "\\" && (input[i + 1] === '"' || input[i + 1] === "\\")) {
          i++;
        }
        add(input[i]);
      }
      if (!closed) throw new Error("Unterminated double quote.");
      continue;
    }
    add(c);
  }
  if (word) words.push(word);

  const plain = (w) => w.parts.map((p) => p.kind === "single" ? `'${p.text}'` : p.text).join("");
  if (words.length && (plain(words[0]) === "mdq" || plain(words[0]) === "tmdq")) {
    const prefix = plain(words[0]);
    if (prefix !== engine) throw new Error(`This query starts with ${prefix}; select ${prefix} or remove the command name.`);
    words.shift();
  }

  let actionIndex = 0;
  if (words[actionIndex] && plain(words[actionIndex]) === "describe") actionIndex++;
  const action = words[actionIndex] ? plain(words[actionIndex]) : "";
  let inActionArgs = engine === "tmdq" && action !== "select";
  return words.map((w, index) => {
    const text = plain(w);
    if (index > actionIndex && ["from", "where", "group", "having", "order", "limit", "offset", "sort"].includes(text)) {
      inActionArgs = false;
    }
    if (inActionArgs && index > actionIndex) {
      return w.parts.map((p) => p.kind === "single" ? p.text.replace(/''/g, "'") : p.text).join("");
    }
    return text;
  });
}

export function isModification(engine, args) {
  if (!args.length) return false;
  if (args[0] === "select" || args[0] === "echo") {
    // Ignore quoted literals and fragment text when looking for the destination clause.
    const text = args.slice(1).join(" ");
    let depth = 0;
    let quote = false;
    let visible = "";
    for (let i = 0; i < text.length; i++) {
      const c = text[i];
      if (c === "'" && depth === 0) {
        quote = !quote;
        visible += " ";
      } else if (!quote && c === "{") {
        depth++;
        visible += " ";
      } else if (!quote && c === "}" && depth > 0) {
        depth--;
        visible += " ";
      } else {
        visible += quote || depth > 0 ? " " : c;
      }
    }
    const before = visible.split(/\b(?:from|where|group|having|order|limit|offset)\b/)[0];
    if (/(^|\s)into(\s|$)/.test(before)) return true;
  }
  if (engine !== "tmdq") return false;
  return EDITS.has(args[0]) || (args[0] === "lint" && args.includes("--fix"));
}

function lines(text) {
  if (text === "") return [];
  const out = text.split("\n");
  if (out[out.length - 1] === "") out.pop();
  return out;
}

/** Compute a line diff. Large differing regions fall back to one replacement. */
export function diffLines(before, after) {
  const a = lines(before);
  const b = lines(after);
  let prefix = 0;
  while (prefix < a.length && prefix < b.length && a[prefix] === b[prefix]) prefix++;
  let suffix = 0;
  while (
    suffix < a.length - prefix &&
    suffix < b.length - prefix &&
    a[a.length - 1 - suffix] === b[b.length - 1 - suffix]
  ) suffix++;

  const out = [];
  let ai = 0;
  let bi = 0;
  const push = (type, text) => {
    const item = { type, text, oldLine: null, newLine: null };
    if (type !== "add") item.oldLine = ++ai;
    if (type !== "del") item.newLine = ++bi;
    out.push(item);
  };
  for (let i = 0; i < prefix; i++) push("same", a[i]);

  const n = a.length - prefix - suffix;
  const m = b.length - prefix - suffix;
  if (n * m <= 1_000_000) {
    const width = m + 1;
    const dp = new Uint32Array((n + 1) * width);
    for (let i = n - 1; i >= 0; i--) {
      for (let j = m - 1; j >= 0; j--) {
        dp[i * width + j] = a[prefix + i] === b[prefix + j]
          ? dp[(i + 1) * width + j + 1] + 1
          : Math.max(dp[(i + 1) * width + j], dp[i * width + j + 1]);
      }
    }
    let i = 0;
    let j = 0;
    while (i < n || j < m) {
      if (i < n && j < m && a[prefix + i] === b[prefix + j]) {
        push("same", a[prefix + i]);
        i++;
        j++;
      } else if (i < n && (j === m || dp[(i + 1) * width + j] >= dp[i * width + j + 1])) {
        push("del", a[prefix + i++]);
      } else {
        push("add", b[prefix + j++]);
      }
    }
  } else {
    for (let i = 0; i < n; i++) push("del", a[prefix + i]);
    for (let j = 0; j < m; j++) push("add", b[prefix + j]);
  }
  for (let i = 0; i < suffix; i++) push("same", a[a.length - suffix + i]);
  return out;
}
