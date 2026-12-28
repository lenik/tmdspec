import { formatTaskField, parseTaskSuffix, updateTaskFieldsOnLine, type TaskField } from "./task-syntax";

export type AssigneeInfo = {
  name: string; // without leading @
  fullname: string;
  email: string;
};

export type TaskExtensions = {
  priority: number | null; // 1..5
  estMinutes: number | null;
  estRaw: string;
  spentMinutes: number | null;
  assignees: string[]; // without leading @
  assigneeInfo: AssigneeInfo[];
  tags: string[]; // without leading #
  rawTokens: string[]; // original `[ key:: value ]` tokens
};

export function emptyTaskExtensions(): TaskExtensions {
  return {
    priority: null,
    estMinutes: null,
    estRaw: "",
    spentMinutes: null,
    assignees: [],
    assigneeInfo: [],
    tags: [],
    rawTokens: [],
  };
}

export function assigneeLabel(name: string): string {
  return `@${name.replace(/^@+/, "")}`;
}

export function tagLabel(tag: string): string {
  return `#${tag.replace(/^#+/, "")}`;
}

export function assigneeTitle(info: AssigneeInfo): string {
  const bits = [assigneeLabel(info.name)];
  if (info.fullname) bits.unshift(info.fullname);
  if (info.email) bits.push(info.email);
  return bits.join(" · ");
}

export function parseDurationMinutes(raw: string): number | null {
  const s = raw.trim();
  if (!s) return null;
  const full = s.match(/^(?:(\d+(?:\.\d+)?)d)?\s*(?:(\d+(?:\.\d+)?)h)?\s*(?:(\d+(?:\.\d+)?)m)?$/);
  if (!full || (!full[1] && !full[2] && !full[3])) return null;
  const days = full[1] ? parseFloat(full[1]) : 0;
  const hours = full[2] ? parseFloat(full[2]) : 0;
  const mins = full[3] ? parseFloat(full[3]) : 0;
  const total = Math.round(days * 480 + hours * 60 + mins);
  return total > 0 ? total : null;
}

export function formatDurationMinutes(mins: number): string {
  const total = Math.max(0, Math.round(mins));
  if (total < 60) return `${total}m`;
  const h = Math.floor(total / 60);
  const m = total % 60;
  return m ? `${h}h${m}m` : `${h}h`;
}

export function parseTaskExtensionsFromFields(fields: TaskField[]): TaskExtensions {
  const ext = emptyTaskExtensions();
  let lastAssignee: AssigneeInfo | null = null;

  for (const f of fields) {
    const val = f.value.trim();
    let recognized = false;
    if (f.key === "est") {
      const m = parseDurationMinutes(val);
      if (m !== null) {
        ext.estMinutes = m;
        ext.estRaw = val;
        recognized = true;
      }
    } else if (f.key === "spent") {
      const m = parseDurationMinutes(val);
      if (m !== null) {
        ext.spentMinutes = (ext.spentMinutes ?? 0) + m;
        recognized = true;
      }
    } else if (f.key === "priority") {
      if (/^[1-5]$/.test(val)) {
        ext.priority = Number(val);
        recognized = true;
      }
    } else if (f.key === "assignee") {
      const names = val.split(",").map((s) => s.trim()).filter(Boolean);
      if (names.length) {
        for (const n of names) {
          if (!ext.assignees.includes(n)) {
            ext.assignees.push(n);
            const info = { name: n, fullname: "", email: "" };
            ext.assigneeInfo.push(info);
            lastAssignee = info;
          } else {
            lastAssignee = ext.assigneeInfo.find((a) => a.name === n) || lastAssignee;
          }
        }
        recognized = true;
      }
    } else if (f.key === "fullname") {
      if (lastAssignee && val) lastAssignee.fullname = val;
      recognized = Boolean(val);
    } else if (f.key === "email") {
      if (lastAssignee && val) lastAssignee.email = val;
      recognized = Boolean(val);
    } else if (f.key === "tags") {
      const tags = splitTagList(val);
      if (tags.length) {
        for (const tg of tags) {
          if (!ext.tags.includes(tg)) ext.tags.push(tg);
        }
        recognized = true;
      }
    }
    if (recognized) {
      ext.rawTokens.push(f.raw);
    }
  }

  return ext;
}

export function splitTagList(val: string): string[] {
  const raw = val.trim();
  if (!raw) return [];
  return raw.split(",").map((s) => s.trim()).filter(Boolean);
}

export function formatTagList(tags: string[]): string {
  return tags.map((t) => t.replace(/^#+/, "").trim()).filter(Boolean).join(", ");
}

const INLINE_LABEL_RE = /@([A-Za-z0-9][A-Za-z0-9._-]*)|#([A-Za-z_][A-Za-z0-9._-]*)/g;
const ASSIGNEE_BLOCKED_LEAD = /[\w@./-]/;
const TAG_BLOCKED_LEAD = /[\w#./-]/;
const MASK = "\u0001";

const ENTITY_RE = /&(?:#[xX][0-9A-Fa-f]+|#\d+|[A-Za-z][A-Za-z0-9]*);/y;
const HTML_TAG_RE = /<\/?[A-Za-z][A-Za-z0-9-]*(?:\s(?:[^<>"']|"[^"]*"|'[^']*')*|\/?)>/y;
const AUTOLINK_RE = /<(?:[A-Za-z][A-Za-z0-9+.-]{1,31}:[^<>\s]*|[^\s<>@]+@[^\s<>]+)>/y;
const URL_RE = /(?:(?:https?|ftp|mailto):|www\.)[^\s<>]+/iy;

function matchAt(re: RegExp, text: string, at: number): string | null {
  re.lastIndex = at;
  const m = re.exec(text);
  return m ? m[0] : null;
}

function codeSpanEnd(text: string, start: number): number {
  let n = 1;
  while (text[start + n] === "`") n += 1;
  const ticks = "`".repeat(n);
  let search = start + n;
  while (search < text.length) {
    const found = text.indexOf(ticks, search);
    if (found < 0) return -1;
    let end = found;
    while (text[end] === "`") end += 1;
    if (end - found === n) return end;
    search = end;
  }
  return -1;
}

function mathEnd(text: string, start: number): number {
  if (text[start + 1] === "$") {
    const close = text.indexOf("$$", start + 2);
    return close > start + 2 ? close + 2 : -1;
  }
  const first = text[start + 1];
  if (first === undefined || /\s/.test(first)) return -1;
  for (let i = start + 1; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\n") return -1;
    if (ch === "$") return /\s/.test(text[i - 1]) ? -1 : i + 1;
  }
  return -1;
}

function linkTargetEnd(text: string, open: number, quoted = true): number {
  let depth = 0;
  let quote = "";
  for (let i = open; i < text.length; i += 1) {
    const ch = text[i];
    if (ch === "\\") {
      i += 1;
      continue;
    }
    if (quote) {
      if (ch === quote) quote = "";
      continue;
    }
    if (quoted && ch === "<" && i === open + 1) {
      quote = ">";
      continue;
    }
    if (quoted && (ch === '"' || ch === "'") && /\s/.test(text[i - 1] ?? "")) {
      quote = ch;
      continue;
    }
    if (ch === "(") depth += 1;
    else if (ch === ")") {
      depth -= 1;
      if (depth === 0) return i + 1;
    }
  }
  return quoted ? linkTargetEnd(text, open, false) : -1;
}

/** Replace non-plain inline constructs with placeholder characters, keeping offsets. */
function maskProtectedInline(text: string): string {
  let out = "";
  let i = 0;
  const unclosedTicks = new Set<number>();
  const protect = (end: number) => {
    out += MASK.repeat(end - i);
    i = end;
  };
  while (i < text.length) {
    const ch = text[i];
    if (ch === "\\" && i + 1 < text.length) {
      protect(i + 2);
      continue;
    }
    if (ch === "`") {
      let run = i + 1;
      while (text[run] === "`") run += 1;
      const n = run - i;
      const end = unclosedTicks.has(n) ? -1 : codeSpanEnd(text, i);
      if (end > 0) {
        protect(end);
        continue;
      }
      unclosedTicks.add(n);
      out += text.slice(i, run);
      i = run;
      continue;
    }
    if (ch === "$") {
      const end = mathEnd(text, i);
      if (end > 0) {
        protect(end);
        continue;
      }
    } else if (ch === "<") {
      if (text.startsWith("<!--", i)) {
        const close = text.indexOf("-->", i + 4);
        protect(close < 0 ? text.length : close + 3);
        continue;
      }
      const tag = matchAt(AUTOLINK_RE, text, i) ?? matchAt(HTML_TAG_RE, text, i);
      if (tag) {
        protect(i + tag.length);
        continue;
      }
    } else if (ch === "&") {
      const entity = matchAt(ENTITY_RE, text, i);
      if (entity) {
        protect(i + entity.length);
        continue;
      }
    } else if (ch === "[" && text[i + 1] === "[") {
      const close = text.indexOf("]]", i + 2);
      if (close >= 0 && !text.slice(i + 2, close).includes("[")) {
        protect(close + 2);
        continue;
      }
    } else if (ch === "]") {
      const next = text[i + 1];
      if (next === "(") {
        const end = linkTargetEnd(text, i + 1);
        if (end > 0) {
          let stop = end;
          while (text[stop] === "{") {
            const close = text.indexOf("}", stop + 1);
            if (close < 0) break;
            stop = close + 1;
          }
          protect(stop);
          continue;
        }
      } else if (next === "[" && text[i + 2] !== "[") {
        const close = text.indexOf("]", i + 2);
        if (close >= 0 && !text.slice(i + 2, close).includes("[")) {
          protect(close + 1);
          continue;
        }
      }
    } else if ((ch === "h" || ch === "H" || ch === "f" || ch === "F" || ch === "m" || ch === "M" || ch === "w" || ch === "W") &&
        (i === 0 || !/\w/.test(text[i - 1]))) {
      const url = matchAt(URL_RE, text, i);
      if (url) {
        protect(i + url.length);
        continue;
      }
    }
    out += ch;
    i += 1;
  }
  return out;
}

function isBlank(ch: string | undefined): boolean {
  return ch === " " || ch === "\t";
}

/** Remove the given ranges and collapse whitespace only around them. */
function removeRanges(text: string, ranges: readonly [number, number][]): string {
  let out = "";
  let cursor = 0;
  for (const [start, end] of ranges) {
    out += text.slice(cursor, start);
    cursor = end;
    let right = cursor;
    while (isBlank(text[right])) right += 1;
    let left = out.length;
    while (left > 0 && isBlank(out[left - 1])) left -= 1;
    if (left === 0) {
      cursor = right;
    } else if (right === text.length) {
      out = out.slice(0, left);
      cursor = right;
    } else if (left < out.length && right > cursor) {
      out = out.slice(0, left) + " ";
      cursor = right;
    }
  }
  return out + text.slice(cursor);
}

function pushAssignee(ext: TaskExtensions, name: string): void {
  if (!name || ext.assignees.includes(name)) return;
  ext.assignees.push(name);
  ext.assigneeInfo.push({ name, fullname: "", email: "" });
}

export function applyInlinePeople(text: string, ext: TaskExtensions): { text: string; ext: TaskExtensions } {
  if (!text.includes("@") && !text.includes("#")) return { text, ext };
  const masked = maskProtectedInline(text);
  const ranges: [number, number][] = [];
  for (const m of masked.matchAll(INLINE_LABEL_RE)) {
    const start = m.index ?? 0;
    const lead = start > 0 ? masked[start - 1] : "";
    if (m[1] !== undefined) {
      if (lead && ASSIGNEE_BLOCKED_LEAD.test(lead)) continue;
      pushAssignee(ext, m[1]);
    } else {
      if (lead && TAG_BLOCKED_LEAD.test(lead)) continue;
      if (!ext.tags.includes(m[2])) ext.tags.push(m[2]);
    }
    ranges.push([start, start + m[0].length]);
  }
  return { text: ranges.length ? removeRanges(text, ranges) : text, ext };
}

export function parseTaskExtensionsFromSuffix(text: string, fields: TaskField[]): { text: string; ext: TaskExtensions } {
  return applyInlinePeople(text, parseTaskExtensionsFromFields(fields));
}

export function parseTaskExtensions(text: string): { text: string; ext: TaskExtensions } {
  const suffix = parseTaskSuffix(text);
  return parseTaskExtensionsFromSuffix(suffix.text, suffix.fields);
}

export function stripExtTokensFromInlineText(text: string): string {
  const suffix = parseTaskSuffix(text);
  return applyInlinePeople(suffix.text, parseTaskExtensionsFromFields(suffix.fields)).text;
}

export function cyclePriorityOnLine(lineText: string): string {
  return updateTaskFieldsOnLine(lineText, (fields) => {
    const idx = fields.findIndex((f) => f.key === "priority");
    if (idx >= 0) {
      const pm = fields[idx].value.match(/^([1-5])$/);
      const cur = pm ? Number(pm[1]) : 1;
      const next = cur >= 5 ? 1 : cur + 1;
      const raw = formatTaskField("priority", String(next));
      fields[idx] = { key: "priority", rawKey: "priority", value: String(next), raw };
      return fields;
    }
    const raw = formatTaskField("priority", "1");
    fields.push({ key: "priority", rawKey: "priority", value: "1", raw });
    return fields;
  });
}

export function setPriorityOnLine(lineText: string, priority: number | null): string {
  return updateTaskFieldsOnLine(lineText, (fields) => {
    const kept = fields.filter((f) => f.key !== "priority");
    if (priority !== null && priority >= 1 && priority <= 5) {
      const val = String(priority);
      kept.push({ key: "priority", rawKey: "priority", value: val, raw: formatTaskField("priority", val) });
    }
    return kept;
  });
}

export function setEstimateOnLine(lineText: string, estText: string): string {
  const clean = estText.trim();
  return updateTaskFieldsOnLine(lineText, (fields) => {
    const kept = fields.filter((f) => f.key !== "est");
    if (clean) {
      kept.push({ key: "est", rawKey: "est", value: clean, raw: formatTaskField("est", clean) });
    }
    return kept;
  });
}

export function addSpentMinutesOnLine(lineText: string, addMinutes: number): string {
  const mins = Math.max(1, Math.round(addMinutes));
  return updateTaskFieldsOnLine(lineText, (fields) => {
    const idx = fields.findIndex((f) => f.key === "spent");
    if (idx >= 0) {
      const prev = parseDurationMinutes(fields[idx].value) ?? 0;
      const nextVal = formatDurationMinutes(prev + mins);
      const raw = formatTaskField("spent", nextVal);
      fields[idx] = { key: "spent", rawKey: "spent", value: nextVal, raw };
      return fields;
    }
    const nextVal = formatDurationMinutes(mins);
    const raw = formatTaskField("spent", nextVal);
    fields.push({ key: "spent", rawKey: "spent", value: nextVal, raw });
    return fields;
  });
}

export function replaceExtTokenOnLine(lineText: string, oldToken: string, newToken: string | null): string {
  const isTag = oldToken.startsWith("#");
  const prefix = isTag ? "#" : "@";
  const oldName = oldToken.slice(1);
  const newName = newToken ? newToken.trim().replace(/^[#@]+/, "") : "";

  const fieldKeys = isTag ? ["tags"] : ["assignee"];
  let updated = updateTaskFieldsOnLine(lineText, (fields) => {
    const out = [];
    for (const f of fields) {
      if (!fieldKeys.includes(f.key)) {
        out.push(f);
        continue;
      }
      const items = f.value
        .split(/[\s,]+/)
        .map((s) => s.trim().replace(/^[#@]+/, ""))
        .filter(Boolean);
      const nextItems = items
        .map((item) => (item.toLowerCase() === oldName.toLowerCase() ? newName : item))
        .filter(Boolean);
      if (nextItems.length > 0) {
        const val = nextItems.join(", ");
        out.push({ key: f.key, rawKey: f.rawKey, value: val, raw: formatTaskField(f.rawKey, val) });
      }
    }
    return out;
  });

  const escaped = oldName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const re = new RegExp(`(^|\\s)${prefix}${escaped}(?=$|\\s|[.,;:!?)]|\\{)`, "gi");
  const ranges: [number, number][] = [];
  for (const m of maskProtectedInline(updated).matchAll(re)) {
    const start = (m.index ?? 0) + m[1].length;
    ranges.push([start, (m.index ?? 0) + m[0].length]);
  }
  if (!ranges.length) return updated;
  if (newName) {
    let out = "";
    let cursor = 0;
    for (const [start, end] of ranges) {
      out += updated.slice(cursor, start) + prefix + newName;
      cursor = end;
    }
    return out + updated.slice(cursor);
  }
  const cr = updated.endsWith("\r") ? "\r" : "";
  const body = cr ? updated.slice(0, -1) : updated;
  return removeRanges(body, ranges).trimEnd() + cr;
}

