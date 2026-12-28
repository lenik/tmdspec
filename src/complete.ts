import { createFenceTracker } from "./doc-ast";
import { DIRECTIVES, LEVEL_DIRECTIVES, METADATA_FIELDS } from "./syntax";

export interface CompletionItem {
  label: string;
  insertText: string;
  detail: string;
  kind: "field" | "value" | "snippet" | "reference";
  /** Replacement range as 0-based document offsets. */
  start: number;
  end: number;
}

const VALUES: Record<string, string[]> = {
  priority: ["1", "2", "3", "4", "5"],
  repeat: ["every day", "every weekdays", "every weekends", "every week", "every month", "every mon,wed,fri"],
  est: ["15m", "30m", "1h", "2h", "1d"],
  spent: ["15m", "30m", "1h", "2h", "1d"],
};

const ATTRIBUTES = [
  ".private", ".highlight", ".important", ".rounded", ".shadow", ".left", ".center", ".right",
  ".icon", ".no-icon", "priority=", "color=", "background=", "width=", "height=", "style=",
];

/** Return context-sensitive completions. Line and column are 1-based. */
export function complete(source: string, line: number, column: number): CompletionItem[] {
  const lines = source.split("\n").map((l) => l.endsWith("\r") ? l.slice(0, -1) : l);
  if (!Number.isInteger(line) || !Number.isInteger(column) || line < 1 || line > lines.length || column < 1) {
    throw new RangeError("Completion position is outside the document.");
  }
  let offset = 0;
  const rawLines = source.split("\n");
  for (let i = 0; i < line - 1; i++) offset += rawLines[i].length + 1;
  const text = lines[line - 1];
  const cursor = Math.min(column - 1, text.length);
  const before = text.slice(0, cursor);

  const fence = createFenceTracker();
  for (let i = 0; i < line - 1; i++) {
    fence(lines[i]);
  }
  const fenceState = fence(before);
  const result: CompletionItem[] = [];

  function add(prefix: string, items: { label: string; insertText?: string; detail: string; kind: CompletionItem["kind"] }[]): void {
    const start = offset + cursor - prefix.length;
    for (const item of items) {
      if (!item.label.toLowerCase().startsWith(prefix.toLowerCase())) continue;
      result.push({
        label: item.label,
        insertText: item.insertText ?? item.label,
        detail: item.detail,
        kind: item.kind,
        start,
        end: offset + cursor,
      });
    }
  }

  const opening = /^\s*(`{3,}|~{3,})([A-Za-z]*)$/.exec(before);
  if (opening) {
    add(opening[2], ["mermaid", "sequence", "flowchart", "chart", "markdown"].map((label) => ({
      label, detail: "Code block language", kind: "value" as const,
    })));
    return result;
  }
  if (fenceState !== "outside") return result;

  const directive = /<!--\s*tmd:(.*)$/.exec(before);
  if (directive && !directive[1].includes("-->")) {
    const part = directive[1].split(";").pop() ?? "";
    const assignment = /^\s*([A-Za-z_]+)(?:\.[1-9])?\s*=\s*(\S*)$/.exec(part);
    if (assignment) {
      const values = Object.prototype.hasOwnProperty.call(DIRECTIVES, assignment[1]) ? DIRECTIVES[assignment[1]] : null;
      if (values) add(assignment[2], values.map((label) => ({ label, detail: assignment[1], kind: "value" as const })));
      return result;
    }
    const key = /^\s*([\w.]*)$/.exec(part);
    if (key) {
      const keys = Object.keys(DIRECTIVES);
      add(key[1], keys.map((label) => ({
        label, insertText: `${label}=`, detail: (LEVEL_DIRECTIVES as readonly string[]).includes(label)
          ? "Document directive; supports levels .1 through .9" : "Document directive",
        kind: "field" as const,
      })));
    }
    return result;
  }

  const wiki = /\[\[#([^\]|#]*)$/.exec(before);
  if (wiki) {
    const headings: string[] = [];
    const track = createFenceTracker();
    for (const l of lines) {
      if (track(l) !== "outside") continue;
      const h = /^#{1,6}\s+(.+?)\s*#*\s*$/.exec(l);
      if (h) headings.push(h[1].toLowerCase().replace(/[^\p{L}\p{N}\s-]/gu, "").trim().replace(/\s+/g, "-"));
    }
    add(wiki[1], [...new Set(headings)].map((label) => ({ label, detail: "Heading", kind: "reference" as const })));
    return result;
  }

  const checkbox = /^[ \t]*(?:>[ \t]*)*(?:[-+*]|[0-9]+[.)])[ \t]+\[([ x\-/]?)$/.exec(before);
  if (checkbox) {
    const suffix = text[cursor] === "]" ? "" : "] ";
    add(checkbox[1], [
      { label: " ", insertText: ` ${suffix}`, detail: "Open task", kind: "value" },
      { label: "x", insertText: `x${suffix}`, detail: "Done task", kind: "value" },
      { label: "-", insertText: `-${suffix}`, detail: "Closed task", kind: "value" },
      { label: "/", insertText: `/${suffix}`, detail: "Cancelled task", kind: "value" },
    ]);
    return result;
  }

  const field = /\[\s*([A-Za-z_][\w-]*)?\s*(::)?([^\[\]]*)$/.exec(before);
  if (field && (field[2] || /^\[[ \t]*[A-Za-z_]?[\w-]*$/.test(field[0]))) {
    if (field[2]) {
      const key = field[1] ?? "";
      const value = field[3].replace(/^\s+/, "");
      const values = Object.prototype.hasOwnProperty.call(VALUES, key) ? [...VALUES[key]] : [];
      if (["created", "started", "scheduled", "due", "completion", "cancelled"].includes(key)) {
        const now = new Date();
        const pad = (n: number) => String(n).padStart(2, "0");
        values.push(`${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`);
      }
      if (key === "tags" || key === "assignee") {
        const sigil = key === "tags" ? "#" : "@";
        for (const m of source.matchAll(new RegExp(`(?:^|[\\s])\\${sigil}([A-Za-z0-9_][A-Za-z0-9_.-]*)`, "gm"))) {
          values.push(m[1]);
        }
        const fieldRe = new RegExp(`\\[\\s*${key}\\s*::([^\\]]*)\\]`, "g");
        for (const m of source.matchAll(fieldRe)) {
          values.push(...m[1].split(",").map((v) => v.trim()).filter(Boolean));
        }
        const prefix = value.split(",").pop()!.replace(/^\s+/, "");
        add(prefix, [...new Set(values)].map((label) => ({ label, detail: key, kind: "value" as const })));
        return result;
      }
      add(value, values.map((label) => ({ label, detail: key, kind: "value" as const })));
      return result;
    }
    const prefix = field[1] ?? "";
    const closed = /^\s*(?:::)?[^\]]*\]/.test(text.slice(cursor));
    add(prefix, Object.entries(METADATA_FIELDS).map(([label, detail]) => ({
      label,
      insertText: closed ? `${label}:: ` : `${label}:: ]`,
      detail,
      kind: "field" as const,
    })));
    return result;
  }

  const attr = /\{([^{}]*)$/.exec(before);
  if (attr) {
    const prefix = /[^\s]*$/.exec(attr[1])![0];
    const priority = /^priority=(.*)$/.exec(prefix);
    if (priority) {
      add(priority[1], ["1", "2", "3", "4", "5"].map((label) => ({ label, detail: "Priority", kind: "value" as const })));
    } else {
      add(prefix, ATTRIBUTES.map((label) => ({ label, detail: "Presentation attribute", kind: "field" as const })));
    }
    return result;
  }

  const label = /(?:^|\s)([#@])([A-Za-z0-9_.-]*)$/.exec(before);
  if (label) {
    const sigil = label[1];
    const found = new Set<string>();
    const re = sigil === "#" ? /(?:^|\s)#([A-Za-z_][A-Za-z0-9_.-]*)/gm : /(?:^|\s)@([A-Za-z0-9][A-Za-z0-9_.-]*)/gm;
    for (const m of source.matchAll(re)) found.add(m[1]);
    const fieldRe = new RegExp(`\\[\\s*${sigil === "#" ? "tags" : "assignee"}\\s*::([^\\]]*)\\]`, "g");
    for (const m of source.matchAll(fieldRe)) {
      for (const v of m[1].split(",")) if (v.trim()) found.add(v.trim());
    }
    add(label[2], [...found].map((v) => ({ label: v, detail: sigil === "#" ? "Tag" : "Assignee", kind: "reference" as const })));
    return result;
  }

  if (!before.trim()) {
    add("", [
      { label: "task", insertText: "- [ ] ", detail: "Open task", kind: "snippet" },
      { label: "done", insertText: "- [x] ", detail: "Done task", kind: "snippet" },
      { label: "closed", insertText: "- [-] ", detail: "Closed task", kind: "snippet" },
      { label: "cancelled", insertText: "- [/] ", detail: "Cancelled task", kind: "snippet" },
      { label: "private", insertText: "- [ ] Task {.private}", detail: "Private task", kind: "snippet" },
    ]);
  }
  return result;
}
