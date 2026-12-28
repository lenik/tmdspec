// Strict task suffix & CSS modifier parser/serializer.
//
// Canonical task syntax:
//   - [ ] task text {.class} {key=val} [ key:: value ] ^id
//
// Rules:
// - `^id` is only parsed at the very end of the task line.
// - `[ key:: value ]` fields are only parsed as a suffix at the end of a task
//   (after `{...}` CSS modifiers and before `^id`). Unrecognized keys are still
//   parsed as suffix fields so the preview hides them while preserving them on
//   round-trip.
// - `{.class}` / `{key=val}` CSS modifiers are only parsed immediately before
//   the `[ key:: value ]` / `^id` suffix (separated from preceding text by
//   whitespace, so `![img](url){width=200}` attached to an image is untouched).
// - `{...}` and `[ key:: ]` appearing elsewhere in task text or non-task blocks
//   are NOT parsed.

import { CLASS_ALIASES, lookup } from "./syntax";

export type CssModBlock = {
  raw: string;
  classes: string[];
  id: string;
  attrs: Record<string, string>;
};

export type TaskField = {
  key: string; // exact source key
  rawKey: string;
  value: string;
  raw: string;
};

export type ParsedTaskSuffix = {
  text: string;
  mods: CssModBlock[];
  classes: string[];
  cssId: string;
  attrs: Record<string, string>;
  private: boolean;
  modsRaw: string;
  fields: TaskField[];
  fieldsRaw: string;
  blockId: string;
};

const MOD_TOKEN_RE = /(?:"[^"]*"|'[^']*'|[^\s"'])+/g;
const CLASS_RE = /^\.([A-Za-z_][A-Za-z0-9_-]*)$/;
const ID_RE = /^#([A-Za-z_][A-Za-z0-9_-]*)$/;
const KV_RE = /^([A-Za-z_][A-Za-z0-9_-]*)=(?:"([^"]*)"|'([^']*)'|([^\s"'{}]+))$/;

export function parseCssModifierBody(
  body: string,
): Omit<CssModBlock, "raw"> | null {
  const trimmed = body.trim();
  if (!trimmed) return null;
  const tokens: string[] = [];
  let cursor = 0;
  for (const m of trimmed.matchAll(MOD_TOKEN_RE)) {
    const start = m.index ?? 0;
    if (trimmed.slice(cursor, start).trim()) return null;
    tokens.push(m[0]);
    cursor = start + m[0].length;
  }
  if (!tokens.length || trimmed.slice(cursor).trim()) return null;

  const classes: string[] = [];
  let id = "";
  const attrs: Record<string, string> = {};

  for (const tok of tokens) {
    const cm = tok.match(CLASS_RE);
    if (cm) {
      const lower = cm[1].toLowerCase();
      if (lookup(CLASS_ALIASES, lower) || ((lower === "private" || lower === "icon" || lower === "no-icon") && lower !== cm[1])) return null;
      classes.push(cm[1]);
      continue;
    }
    const im = tok.match(ID_RE);
    if (im) {
      id = im[1];
      continue;
    }
    const km = tok.match(KV_RE);
    if (km) {
      const k = km[1];
      const v = km[2] ?? km[3] ?? km[4] ?? "";
      if (k !== k.toLowerCase() || k === "p") return null;
      if (k === "priority" && !/^[1-5]$/.test(v)) return null;
      attrs[k] = v;
      continue;
    }
    // Unrecognized token -> not a valid CSS modifier block
    return null;
  }

  return { classes, id, attrs };
}

const FIELD_BODY_RE = /^[ \t]*([A-Za-z_][A-Za-z0-9_-]*)[ \t]*::([^[\]]*)$/;

function isBlank(ch: string | undefined): boolean {
  return ch === " " || ch === "\t";
}

function trimEndIndex(s: string, end = s.length): number {
  while (end > 0 && isBlank(s[end - 1])) end -= 1;
  return end;
}

function trimEndBlanks(s: string): string {
  return s.slice(0, trimEndIndex(s));
}

function isIdChar(ch: string): boolean {
  const c = ch.charCodeAt(0);
  return (c >= 48 && c <= 57) || (c >= 65 && c <= 90) || (c >= 97 && c <= 122) || c === 95 || c === 45;
}

/** Start of a suffix component including its separating blanks, or -1. */
function componentStart(s: string, open: number, adjacent: string): number {
  if (open === 0) return 0;
  const prev = s[open - 1];
  if (isBlank(prev)) return trimEndIndex(s, open);
  return adjacent.includes(prev) ? open : -1;
}

/** Split off a trailing carriage return left by splitting CRLF text on "\n". */
function splitLineCr(line: string): [string, string] {
  return line.endsWith("\r") ? [line.slice(0, -1), "\r"] : [line, ""];
}

export function parseTaskSuffix(raw: string): ParsedTaskSuffix {
  let rest = splitLineCr(raw)[0];

  // 1. Trailing `^id` (must be at the very end)
  let blockId = "";
  {
    const end = trimEndIndex(rest);
    let start = end;
    while (start > 0 && isIdChar(rest[start - 1])) start -= 1;
    const caret = start - 1;
    if (start < end && caret >= 0 && rest[caret] === "^") {
      const from = componentStart(rest, caret, "");
      if (from >= 0) {
        blockId = rest.slice(start, end);
        rest = rest.slice(0, from);
      }
    }
  }

  // 2. Trailing `[ key:: value ]` inline fields (must follow `{...}` and precede `^id`)
  const fields: TaskField[] = [];
  while (true) {
    const end = trimEndIndex(rest);
    if (rest[end - 1] !== "]") break;
    const open = rest.lastIndexOf("[", end - 2);
    if (open < 0) break;
    const from = componentStart(rest, open, "}]");
    if (from < 0) break;
    const fm = FIELD_BODY_RE.exec(rest.slice(open + 1, end - 1));
    if (!fm) break;
    fields.push({
      key: fm[1],
      rawKey: fm[1],
      value: fm[2].trim(),
      raw: rest.slice(open, end),
    });
    rest = rest.slice(0, from);
  }
  fields.reverse();

  // 3. Trailing `{.class}` / `{key=val}` CSS modifier blocks (immediately before `[ key:: ]` / `^id`)
  const mods: CssModBlock[] = [];
  while (true) {
    const end = trimEndIndex(rest);
    if (rest[end - 1] !== "}") break;
    const open = rest.lastIndexOf("{", end - 2);
    if (open < 0) break;
    const from = componentStart(rest, open, "}");
    if (from < 0) break;
    const body = rest.slice(open + 1, end - 1);
    if (!body || body.includes("}")) break;
    const parsed = parseCssModifierBody(body);
    if (!parsed) break;
    mods.push({
      raw: rest.slice(open, end),
      classes: parsed.classes,
      id: parsed.id,
      attrs: parsed.attrs,
    });
    rest = rest.slice(0, from);
  }
  mods.reverse();

  const classes: string[] = [];
  let cssId = "";
  const attrs: Record<string, string> = {};
  for (const m of mods) {
    for (const c of m.classes) {
      if (!classes.includes(c)) classes.push(c);
    }
    if (m.id) cssId = m.id;
    Object.assign(attrs, m.attrs);
  }

  const isPrivate = classes.includes("private");
  const modsRaw = mods.map((m) => m.raw).join(" ");
  const fieldsRaw = fields.map((f) => f.raw).join(" ");

  return {
    text: trimEndBlanks(rest),
    mods,
    classes,
    cssId,
    attrs,
    private: isPrivate,
    modsRaw,
    fields,
    fieldsRaw,
    blockId,
  };
}

export function serializeTaskSuffix(
  text: string,
  modsRaw: string,
  fieldsRaw: string,
  blockId: string,
): string {
  const base = trimEndBlanks(text);
  const parts: string[] = [];
  if (base) parts.push(base);
  if (modsRaw.trim()) parts.push(modsRaw.trim());
  if (fieldsRaw.trim()) parts.push(fieldsRaw.trim());
  if (blockId.trim()) parts.push(`^${blockId.trim().replace(/^\^/, "")}`);
  return parts.join(" ");
}

export function formatTaskField(key: string, value: string): string {
  const v = value.trim();
  return v ? `[ ${key}:: ${v} ]` : `[ ${key}:: ]`;
}

export function setPrivateOnTaskLine(line: string, wantPrivate: boolean): string {
  const parsed = parseTaskSuffix(line);
  if (wantPrivate === parsed.private) {
    return line;
  }
  const nextMods: string[] = [];
  if (wantPrivate) {
    for (const m of parsed.mods) nextMods.push(m.raw);
    nextMods.push("{.private}");
  } else {
    for (const m of parsed.mods) {
      const keptClasses = m.classes.filter((c) => c !== "private");
      const pieces: string[] = [];
      for (const c of keptClasses) pieces.push(`.${c}`);
      if (m.id) pieces.push(`#${m.id}`);
      for (const [k, v] of Object.entries(m.attrs)) {
        pieces.push(/\s/.test(v) ? `${k}="${v}"` : `${k}=${v}`);
      }
      if (pieces.length) nextMods.push(`{${pieces.join(" ")}}`);
    }
  }
  return serializeTaskSuffix(parsed.text, nextMods.join(" "), parsed.fieldsRaw, parsed.blockId) + splitLineCr(line)[1];
}

export function updateTaskFieldsOnLine(
  line: string,
  updater: (fields: TaskField[]) => TaskField[],
): string {
  const parsed = parseTaskSuffix(line);
  const nextFields = updater([...parsed.fields]);
  const fieldsRaw = nextFields.map((f) => f.raw).join(" ");
  return serializeTaskSuffix(parsed.text, parsed.modsRaw, fieldsRaw, parsed.blockId) + splitLineCr(line)[1];
}

function serializeMergedMods(classes: string[], id: string, attrs: Record<string, string>): string {
  const pieces: string[] = [];
  for (const c of classes) pieces.push(`.${c}`);
  if (id) pieces.push(`#${id}`);
  for (const [k, v] of Object.entries(attrs)) {
    if (!v) continue;
    pieces.push(/\s/.test(v) ? `${k}="${v}"` : `${k}=${v}`);
  }
  return pieces.length ? `{${pieces.join(" ")}}` : "";
}

export function toggleTaskClassOnLine(line: string, cls: string): string {
  const parsed = parseTaskSuffix(line);
  const lower = cls.toLowerCase();
  const has = parsed.classes.some((c) => c.toLowerCase() === lower);
  const nextClasses = has
    ? parsed.classes.filter((c) => c.toLowerCase() !== lower)
    : [...parsed.classes, cls];
  const modsRaw = serializeMergedMods(nextClasses, parsed.cssId, parsed.attrs);
  return serializeTaskSuffix(parsed.text, modsRaw, parsed.fieldsRaw, parsed.blockId) + splitLineCr(line)[1];
}

export function setTaskAttrOnLine(
  line: string,
  key: "color" | "background",
  value: string | null,
): string {
  const parsed = parseTaskSuffix(line);
  const nextAttrs: Record<string, string> = { ...parsed.attrs };
  if (key === "background") delete nextAttrs["background-color"];
  if (value && value.trim()) {
    nextAttrs[key] = value.trim();
  } else {
    delete nextAttrs[key];
  }
  const modsRaw = serializeMergedMods(parsed.classes, parsed.cssId, nextAttrs);
  return serializeTaskSuffix(parsed.text, modsRaw, parsed.fieldsRaw, parsed.blockId) + splitLineCr(line)[1];
}

const SAFE_CSS_STYLE_PROPS = new Set([
  "color",
  "background",
  "background-color",
  "opacity",
  "font-weight",
  "font-style",
  "text-decoration",
  "border",
  "border-color",
  "border-radius",
  "width",
  "height",
  "max-width",
  "max-height",
  "float",
  "clear",
  "margin",
  "margin-top",
  "margin-right",
  "margin-bottom",
  "margin-left",
  "shape-outside",
  "shape-margin",
  "shape-image-threshold",
]);

const SAFE_CSS_VAL_RE = /^[#a-zA-Z0-9\s.,%()/_-]+$/;
const SAFE_SHAPE_OUTSIDE_RE = /^(?:none|margin-box|border-box|padding-box|content-box|(?:circle|ellipse|inset|polygon)\([^;<>]+\)|url\((?:"[^"<>]+"|'[^'<>]+'|[^)"'<>]+)\))(?:\s+(?:margin-box|border-box|padding-box|content-box))?$/i;

function isSafeCssValue(prop: string, val: string): boolean {
  if (/javascript:|expression\s*\(|vbscript:/i.test(val)) return false;
  if (prop === "shape-outside") return SAFE_SHAPE_OUTSIDE_RE.test(val);
  return SAFE_CSS_VAL_RE.test(val);
}

export function buildSafeCssStyleFromAttrs(attrs: Record<string, string>): string {
  const out: string[] = [];
  for (const [rawKey, rawVal] of Object.entries(attrs)) {
    const key = rawKey.toLowerCase();
    const val = rawVal.trim();
    if (!val) continue;
    if (key === "style") {
      for (const decl of val.split(";")) {
        const idx = decl.indexOf(":");
        if (idx < 0) continue;
        const p = decl.slice(0, idx).trim().toLowerCase();
        const v = decl.slice(idx + 1).trim();
        if (SAFE_CSS_STYLE_PROPS.has(p) && isSafeCssValue(p, v)) {
          out.push(`${p}:${v}`);
        }
      }
    } else if (SAFE_CSS_STYLE_PROPS.has(key) && isSafeCssValue(key, val)) {
      const normalized = (key === "width" || key === "height" || key === "max-width" || key === "max-height") && /^\d+$/.test(val)
        ? `${val}px`
        : val;
      out.push(`${key}:${normalized}`);
    }
  }
  return out.join(";");
}
