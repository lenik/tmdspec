import type MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import { splitTagList } from "tmdspec/task-ext";

function escape(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function unquote(value: string): string {
  const v = value.trim();
  if (v.length >= 2 && ((v[0] === '"' && v[v.length - 1] === '"') || (v[0] === "'" && v[v.length - 1] === "'"))) {
    return v.slice(1, -1);
  }
  return v;
}

export interface FrontMatter {
  html: string;
  remaining: string;
}

/** Extract leading YAML front matter while preserving the line numbers of the body. */
export function extractFrontMatter(source: string, lineOffset = 0): FrontMatter | null {
  const lines = source.split("\n");
  const clean = (line: string) => line.replace(/\r$/, "");
  if (clean(lines[0]).replace(/^\uFEFF/, "") !== "---") return null;

  let close = -1;
  for (let i = 1; i < lines.length; i += 1) {
    const line = clean(lines[i]);
    if (line === "---" || line === "...") {
      close = i;
      break;
    }
  }
  if (close < 1) return null;
  const content = lines.slice(1, close).map(clean);
  const first = content.find((line) => line.trim() && !line.trim().startsWith("#"));
  if (!first || !/^[A-Za-z_][\w-]*\s*:/.test(first)) return null;

  const entries: { key: string; value: string; items: string[] }[] = [];
  for (const line of content) {
    const match = /^([A-Za-z_][\w-]*)\s*:\s*(.*)$/.exec(line);
    if (match) {
      entries.push({ key: match[1], value: match[2].trim(), items: [] });
    } else if (entries.length && line.trim()) {
      const item = /^\s*-\s+(.*)$/.exec(line);
      entries[entries.length - 1].items.push(item ? unquote(item[1]) : line.trim());
    }
  }

  const rows = entries.map((entry) => {
    let values = [...entry.items];
    if (entry.value.startsWith("[") && entry.value.endsWith("]")) {
      const inner = entry.value.slice(1, -1);
      values = [...splitTagList(inner).map(unquote), ...values];
    } else if (entry.value) {
      values.unshift(entry.key === "tags" || entry.key === "tag" ? entry.value : unquote(entry.value));
    }
    let html: string;
    if (entry.key === "tags" || entry.key === "tag") {
      const tags = entry.value && !entry.value.startsWith("[")
        ? [...splitTagList(unquote(entry.value)), ...entry.items]
        : values;
      html = tags
        .map((tag) => `<span class="task-ext task-ext-tag">#${escape(unquote(tag).replace(/^#/, ""))}</span>`)
        .join(" ");
    } else {
      html = escape(values.join(", "));
    }
    return `<dt>${escape(entry.key)}</dt><dd>${html}</dd>`;
  });

  const raw = lines.slice(0, close + 1).join("\n") + "\n\n";
  const html = `<dl class="tmd-document-metadata" contenteditable="false" data-line="${1 + lineOffset}" data-line-end="${close + 1 + lineOffset}" data-frontmatter="${escape(raw)}">${rows.join("")}</dl>\n`;
  const remaining = [...Array<string>(close + 1).fill(""), ...lines.slice(close + 1)].join("\n");
  return { html, remaining };
}

/** Display trailing heading tags such as `# Project #work` as tag badges. */
export function addDocumentMetadata(
  md: MarkdownIt,
  tokens: Token[],
  createToken: (type: string) => Token,
): void {
  for (let i = 1; i < tokens.length; i += 1) {
    const token = tokens[i];
    if (token.type !== "inline" || tokens[i - 1].type !== "heading_open" || !token.children) continue;
    const children = token.children;
    let last = children.length - 1;
    // Block priority badges are appended to the heading.
    while (last >= 0 && children[last].type === "html_inline" && children[last].content.includes("task-ext-prio")) {
      last -= 1;
    }
    const text = children[last];
    if (!text || text.type !== "text") continue;
    const match = /((?:^|\s+)#[A-Za-z_][A-Za-z0-9._-]*(?:\s+#[A-Za-z_][A-Za-z0-9._-]*)*)\s*$/.exec(text.content);
    if (!match) continue;
    const tags = match[1].trim().split(/\s+/);
    text.content = text.content.slice(0, match.index);
    const badge = createToken("html_inline");
    badge.content = tags
      .map((tag) => ` <span class="task-ext task-ext-tag tmd-heading-tag" contenteditable="false">${md.utils.escapeHtml(tag)}</span>`)
      .join("");
    children.splice(last + 1, 0, badge);
  }
}
