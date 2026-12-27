// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

function esc(s: unknown): string {
  return String(s).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function token(type: string, text: string): string {
  return type ? `<span class="tok-${type}">${esc(text)}</span>` : esc(text);
}

const ACTIONS = "echo|select|update|describe|agenda|check|toggle|add|remove|rename|set|tag|untag|assign|note|move|copy|sort|archive|tree|grep|count|export|lint";
const CLAUSES = new Set(["from", "into", "where", "group", "by", "having", "order", "limit", "offset", "distinct", "join", "left", "right", "full", "on", "and", "or", "not", "asc", "desc", "contains", "within", "in", "between", "is", "null", "starts", "ends", "ROWNUM", "search_dirs"]);
const PREDICATES = new Set(["header", "list", "numbers", "bullets", "item", "ordered", "tasks", "table", "paragraph", "quote", "code", "italic", "bold", "underline", "strike", "link", "image", "rule", "open", "done", "closed", "cancelled", "private", "overdue"]);
const ACTION_SET = new Set(ACTIONS.split("|"));

function fragmentEnd(text: string, start: number): number {
  let depth = 0;
  for (let i = start; i < text.length; i++) {
    if (text[i] === "\\" && i + 1 < text.length) {
      i++;
    } else if (text[i] === "{") {
      depth++;
    } else if (text[i] === "}" && --depth === 0) {
      return i + 1;
    }
  }
  return text.length;
}

export function highlightQuery(text: string): string {
  let out = "";
  let plain = "";
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "'" || c === '"') {
      let j = i + 1;
      while (j < text.length) {
        if (c === '"' && text[j] === "\\" && j + 1 < text.length) {
          j += 2;
          continue;
        }
        if (text[j] === c) {
          if (c === "'" && text[j + 1] === "'") {
            j += 2;
            continue;
          }
          j++;
          break;
        }
        j++;
      }
      plain += text.slice(i, j);
      i = j - 1;
      continue;
    }
    if (c !== "{") {
      plain += c;
      continue;
    }
    out += highlightPlainQuery(plain);
    plain = "";
    const end = fragmentEnd(text, i);
    out += token("operator", "{");
    let literal = "";
    for (let j = i + 1; j < end; j++) {
      if (j === end - 1 && text[j] === "}") {
        out += token("string", literal) + token("operator", "}");
        literal = "";
      } else if (text[j] === "\\" && j + 1 < end) {
        literal += text[j] + text[j + 1];
        j++;
      } else if (text[j] === "{") {
        out += token("string", literal);
        literal = "";
        const inner = Math.min(fragmentEnd(text, j), end);
        const closed = inner > j + 1 && text[inner - 1] === "}";
        out += token("operator", "{");
        out += highlightPlainQuery(text.slice(j + 1, closed ? inner - 1 : inner));
        if (closed) out += token("operator", "}");
        j = inner - 1;
      } else {
        literal += text[j];
      }
    }
    out += token("string", literal);
    i = end - 1;
  }
  return out + highlightPlainQuery(plain);
}

function highlightPlainQuery(text: string): string {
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
    else if (ACTION_SET.has(s) || s === "mdq" || s === "tmdq") type = "action";
    else if (PREDICATES.has(s) || ["locate", "title", "text", "len", "ellipsis", "rank", "dense_rank", "level", "priority", "parent", "section", "upper", "lower", "trim", "first", "last", "reverse", "words", "concat", "default", "total", "sum", "min", "max", "collect"].includes(s)) type = "field";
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

