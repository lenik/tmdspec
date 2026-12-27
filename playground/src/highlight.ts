// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

function esc(s: unknown): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function token(type: string, text: string): string {
  return type ? `<span class="tok-${type}">${esc(text)}</span>` : esc(text);
}

const ACTIONS = "echo|select|describe|agenda|check|toggle|add|remove|rename|set|tag|untag|assign|note|move|copy|sort|archive|tree|grep|count|export|lint";
const CLAUSES = new Set(["from", "where", "group", "by", "having", "order", "limit", "offset", "distinct", "join", "left", "right", "full", "on", "and", "or", "not", "asc", "desc", "contains", "within", "in", "between", "is", "null", "starts", "ends", "ROWNUM", "search_dirs"]);
const PREDICATES = new Set(["header", "list", "numbers", "bullets", "item", "ordered", "tasks", "table", "paragraph", "quote", "code", "italic", "bold", "underline", "strike", "link", "image", "rule", "open", "done", "closed", "cancelled", "private", "overdue"]);
const ACTION_SET = new Set(ACTIONS.split("|"));

export function highlightQuery(text: string): string {
  const re = /'(?:[^']|'')*'?|"(?:\\.|[^"\\])*"?|--[\w-]+|[%#@^][\p{L}\p{N}_-]+|==|!=|<=|>=|[<>(),*=]|-?\d{4}-\d{2}-\d{2}|\d+d?|[\p{L}_][\p{L}\p{N}_.-]*|\s+|[\s\S]/gu;
  let out = "";
  for (const m of text.matchAll(re)) {
    const s = m[0];
    let type = "";
    if (s.startsWith("'") || s.startsWith('"')) type = "string";
    else if (s.startsWith("--")) type = "option";
    else if (/^[%#]/.test(s)) type = "tag";
    else if (/^[@^]/.test(s)) type = "user";
    else if (/^(==|!=|<=|>=|[<>(),*=])$/.test(s)) type = "operator";
    else if (/^\d/.test(s)) type = "number";
    else if (CLAUSES.has(s)) type = "keyword";
    else if (ACTION_SET.has(s) || s === "mdquery" || s === "tmdquery") type = "action";
    else if (PREDICATES.has(s) || ["title", "text", "len", "ellipsis", "rank", "dense_rank", "level", "priority", "parent", "section", "upper", "lower", "trim", "first", "last", "reverse", "words", "concat", "default", "total", "sum", "min", "max", "collect"].includes(s)) type = "field";
    out += token(type, s);
  }
  return out;
}

function inlineMarkdown(text: string): string {
  const re = /`[^`]*`|\[[^\]\n]*\]\([^)\n]*\)|\[\s*[\w.-]+::[^\]]*\]|\{\.[^}\n]*\}|\*\*[^*]+\*\*|~~[^~]+~~|\*[^*\n]+\*|<u>|<\/u>|(?<![\p{L}\p{N}_])#[\p{L}\p{N}_-]+|(?<![\p{L}\p{N}_])@[\p{L}\p{N}_-]+|\^[\p{L}\p{N}_-]+/gu;
  let out = "";
  let last = 0;
  for (const m of text.matchAll(re)) {
    out += esc(text.slice(last, m.index));
    const s = m[0];
    let type = "emphasis";
    if (s.startsWith("`")) type = "code";
    else if (s.startsWith("[") && s.includes("::")) type = "meta";
    else if (s.startsWith("[")) type = "link";
    else if (s.startsWith("{")) type = "meta";
    else if (s.startsWith("#")) type = "tag";
    else if (s.startsWith("@") || s.startsWith("^")) type = "user";
    out += token(type, s);
    last = m.index + s.length;
  }
  return out + esc(text.slice(last));
}

export function highlightMarkdown(text: string): string {
  let fence: string | null = null;
  let front = text.startsWith("---\n");
  return text.split("\n").map((line, i) => {
    if (front) {
      if (i > 0 && line === "---") front = false;
      return token("comment", line);
    }
    const f = line.match(/^\s*(`{3,}|~{3,})/);
    if (f) {
      if (!fence) fence = f[1][0];
      else if (fence === f[1][0]) fence = null;
      return token("code", line);
    }
    if (fence) return token("code", line);
    if (/^\s*#{1,6}\s/.test(line)) {
      const m = line.match(/^(\s*#{1,6}\s+)(.*)$/);
      if (m) return token("heading", m[1]) + `<span class="tok-heading">${inlineMarkdown(m[2])}</span>`;
    }
    const list = line.match(/^(\s*(?:[-+*]|\d+[.)])\s+(?:\[[ x\-/]\]\s*)?|\s*>\s?)/);
    if (list) return token("marker", list[1]) + inlineMarkdown(line.slice(list[1].length));
    if (/^\s*(---+|\*\*\*+)\s*$/.test(line)) return token("marker", line);
    return inlineMarkdown(line);
  }).join("\n");
}

