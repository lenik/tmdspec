import { createFenceTracker } from "./doc-ast";
import { isValidRecurrence } from "./schedule";
import { parseDurationMinutes } from "./task-ext";
import {
  CLASS_ALIASES, DIAGRAM_ALIASES, DIRECTIVE_ALIASES, DIRECTIVES, FIELD_ALIASES,
  LEVEL_DIRECTIVES, METADATA_FIELDS, PRIORITY_ALIASES, isValidEncryptedPayload,
  isValidPoint, lookup,
} from "./syntax";

export type LintSeverity = "error" | "warning";

export interface LintFix {
  /** 0-based offsets into the document. */
  start: number;
  end: number;
  text: string;
}

export interface LintDiagnostic {
  severity: LintSeverity;
  code: string;
  message: string;
  /** 1-based line and column. Columns count UTF-16 code units. */
  line: number;
  column: number;
  endLine: number;
  /** Exclusive end column. */
  endColumn: number;
  suggestion?: LintFix;
}

export interface LintOptions {
  /** Diagnostic codes to suppress. */
  disable?: readonly string[];
}

interface LineInfo {
  text: string;
  offset: number;
  kind: "text" | "frontmatter" | "open" | "code" | "close";
}

interface Component {
  kind: "field" | "attribute" | "id";
  start: number;
  end: number;
}

const DATE_FIELDS = new Set(["created", "started", "scheduled", "due", "completion", "cancelled"]);
const MULTI_FIELDS = new Set(["tags", "assignee", "spent"]);
const TASK_PREFIX = /^([ \t]*(?:>[ \t]*)*(?:[-+*]|[0-9]+[.)])[ \t]+)\[([^\]\r\n]*)\]/;

function own(obj: object, key: string): boolean {
  return Object.prototype.hasOwnProperty.call(obj, key);
}

/** Replace inline code and ordinary comments with spaces, preserving offsets. */
export function maskInline(text: string): string {
  let out = "";
  let i = 0;
  while (i < text.length) {
    if (text[i] === "\\" && i + 1 < text.length) {
      out += text.slice(i, i + 2);
      i += 2;
      continue;
    }
    if (text[i] === "`") {
      let n = 1;
      while (text[i + n] === "`") n++;
      const ticks = "`".repeat(n);
      let close = -1;
      let search = i + n;
      while (search < text.length) {
        const found = text.indexOf(ticks, search);
        if (found < 0) break;
        let end = found;
        while (text[end] === "`") end++;
        if (end - found === n) {
          close = end;
          break;
        }
        search = end;
      }
      if (close >= 0) {
        out += " ".repeat(close - i);
        i = close;
        continue;
      }
      out += ticks;
      i += n;
      continue;
    }
    if (text.startsWith("<!--", i)) {
      const close = text.indexOf("-->", i + 4);
      const end = close < 0 ? text.length : close + 3;
      out += " ".repeat(end - i);
      i = end;
      continue;
    }
    out += text[i++];
  }
  return out;
}

function headingSlug(text: string): string {
  return text
    .replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/<[^>]*>/g, "")
    .replace(/(?:[ \t]+\{[^{}]*\})+[ \t]*$/g, "")
    .replace(/[*`~]/g, "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-");
}

function canonicalPriority(value: string): string | undefined {
  const named = lookup(PRIORITY_ALIASES, value.toLowerCase());
  if (named) return named;
  const m = /^[!pP]([1-5])$/.exec(value);
  return m?.[1];
}

/** Validate a TMD document and return diagnostics in source order. */
export function lint(source: string, options: LintOptions = {}): LintDiagnostic[] {
  const diagnostics: LintDiagnostic[] = [];
  const lines: LineInfo[] = [];
  let offset = 0;
  for (const chunk of source.split("\n")) {
    lines.push({ text: chunk.endsWith("\r") ? chunk.slice(0, -1) : chunk, offset, kind: "text" });
    offset += chunk.length + 1;
  }
  if (lines[0].text.startsWith("\uFEFF")) {
    // Keep offsets stable while ignoring the byte order mark.
    lines[0].text = " " + lines[0].text.slice(1);
  }

  function position(at: number): { line: number; column: number } {
    let lo = 0, hi = lines.length - 1;
    while (lo < hi) {
      const mid = Math.ceil((lo + hi) / 2);
      if (lines[mid].offset <= at) lo = mid;
      else hi = mid - 1;
    }
    return { line: lo + 1, column: at - lines[lo].offset + 1 };
  }

  function report(
    li: number, start: number, end: number, code: string, message: string,
    severity: LintSeverity = "error", replacement?: string,
  ): void {
    const base = lines[li].offset;
    const a = position(base + start);
    const b = position(base + Math.max(start, end));
    const d: LintDiagnostic = {
      severity, code, message,
      line: a.line, column: a.column, endLine: b.line, endColumn: b.column,
    };
    if (replacement !== undefined) d.suggestion = { start: base + start, end: base + end, text: replacement };
    diagnostics.push(d);
  }

  const first = source.startsWith("\uFEFF") ? lines[0].text.slice(1) : lines[0].text;
  let begin = 0;
  if (first === "---") {
    let close = -1;
    for (let i = 1; i < lines.length; i++) {
      if (lines[i].text === "---" || lines[i].text === "...") {
        close = i;
        break;
      }
    }
    if (close >= 0) {
      for (let i = 0; i <= close; i++) lines[i].kind = "frontmatter";
      if (lines[close].text === "...") {
        report(close, 0, 3, "removed-alias", "Front matter must end with '---'.", "error", "---");
      }
      begin = close + 1;
    } else {
      // A lone leading horizontal rule is ordinary Markdown. Treat an opening
      // delimiter followed by YAML-like content as unclosed front matter.
      if (lines.length > 1 && /^[A-Za-z_][\w-]*\s*:/.test(lines[1].text)) {
        report(0, 0, lines[0].text.length, "unclosed-frontmatter", "Unclosed front matter.");
        for (const line of lines) line.kind = "frontmatter";
        begin = lines.length;
      }
    }
  }

  const fence = createFenceTracker();
  let openFence = -1;
  let openMath = -1;
  let openComment = -1;
  const ids = new Map<string, number>();
  const anchors = new Set<string>();
  const anchorCounts = new Map<string, number>();
  const localLinks: { li: number; start: number; end: number; fragment: string }[] = [];
  const sectionCounts: number[] = [];

  function checkPriorityValue(li: number, start: number, end: number, value: string): void {
    if (/^[1-5]$/.test(value)) return;
    const fixed = canonicalPriority(value);
    if (fixed) {
      report(li, start, end, "removed-alias", `Invalid priority '${value}'; use '${fixed}'.`, "error", fixed);
    } else {
      report(li, start, end, "invalid-priority", `Invalid priority '${value}'; expected an integer from 1 to 5.`);
    }
  }

  function checkAttributes(li: number, c: Component, text: string, image = false): void {
    const body = text.slice(c.start + 1, c.end - 1);
    const inner = c.start + 1;
    if (!body.trim()) {
      report(li, c.start, c.end, "invalid-attribute", "Empty attribute block.");
      return;
    }
    const seen = new Set<string>();
    for (const m of body.matchAll(/(?:"[^"]*"|'[^']*'|[^\s"'])+|\S+/g)) {
      const tok = m[0];
      const start = inner + m.index!;
      const end = start + tok.length;
      if (/^\.[A-Za-z_][A-Za-z0-9_-]*$/.test(tok)) {
        const cls = tok.slice(1);
        const lower = cls.toLowerCase();
        const alias = lookup(CLASS_ALIASES, lower);
        if (alias) {
          report(li, start, end, "removed-alias", `Class '.${cls}' is not supported; use '.${alias}'.`, "error", `.${alias}`);
        } else if ((lower === "private" || lower === "icon" || lower === "no-icon") && cls !== lower) {
          report(li, start, end, "invalid-case", `Use lowercase class '.${lower}'.`, "error", `.${lower}`);
        }
        continue;
      }
      if (/^#[A-Za-z_][A-Za-z0-9_-]*$/.test(tok)) continue;
      if (/^(?:private|hide)$/i.test(tok)) {
        report(li, start, end, "removed-alias", `Use '.private' to mark a private task.`, "error", ".private");
        continue;
      }
      const size = /^(\d*)[xX×](\d*)$/.exec(tok);
      if (image && size && (size[1] || size[2])) {
        const fixed = [size[1] ? `width=${size[1]}` : "", size[2] ? `height=${size[2]}` : ""].filter(Boolean).join(" ");
        report(li, start, end, "removed-alias", `Image size shorthand '${tok}' is not supported; use '${fixed}'.`, "error", fixed);
        continue;
      }
      const kv = /^([A-Za-z_][A-Za-z0-9_-]*)=(?:"([^"]*)"|'([^']*)'|([^\s"'{}]+))$/.exec(tok);
      if (!kv) {
        report(li, start, end, "invalid-attribute", `Invalid presentation attribute '${tok}'.`);
        continue;
      }
      const key = kv[1];
      const value = kv[2] ?? kv[3] ?? kv[4] ?? "";
      if (key === "p" || key.toLowerCase() === "p") {
        report(li, start, start + key.length, "removed-alias", `Attribute '${key}' is not supported; use 'priority'.`, "error", "priority");
      } else if (key !== key.toLowerCase()) {
        report(li, start, start + key.length, "invalid-case", `Attribute names must be lowercase; use '${key.toLowerCase()}'.`, "error", key.toLowerCase());
      }
      const canonical = key.toLowerCase() === "p" ? "priority" : key.toLowerCase();
      if (seen.has(canonical)) {
        report(li, start, end, "duplicate-attribute", `Duplicate attribute '${canonical}'.`);
      }
      seen.add(canonical);
      if (canonical === "priority") {
        const vs = start + key.length + 1;
        if (kv[4] !== undefined) checkPriorityValue(li, vs, end, value);
        else if (!/^[1-5]$/.test(value)) {
          const fixed = canonicalPriority(value);
          report(li, vs, end, fixed ? "removed-alias" : "invalid-priority",
            `Invalid priority '${value}'; expected an integer from 1 to 5.`, "error", fixed);
        }
      }
    }
  }

  function checkDirective(li: number, start: number, end: number, bodyStart: number, bodyEnd: number, text: string): void {
    const raw = text.slice(bodyStart, bodyEnd);
    const lead = raw.length - raw.trimStart().length;
    const ps = bodyStart + lead;
    const prefix = /^([A-Za-z]+):/.exec(text.slice(ps, bodyEnd));
    if (!prefix) return;
    const name = prefix[1];
    if (name.toLowerCase() !== "tmd" && name.toLowerCase() !== "tmdcheck") return;
    if (li >= 30) {
      report(li, start, end, "directive-position", "Document directives must appear within the first 30 lines.");
    }
    if (name !== "tmd") {
      report(li, ps, ps + name.length, name.toLowerCase() === "tmd" ? "invalid-case" : "removed-alias",
        `Directive prefix '${name}:' is not supported; use 'tmd:'.`, "error", "tmd");
    }
    const contentStart = ps + prefix[0].length;
    const content = text.slice(contentStart, bodyEnd);
    const seen = new Set<string>();
    let cursor = 0;
    for (const part of content.split(";")) {
      const partStart = contentStart + cursor;
      cursor += part.length + 1;
      if (!part.trim()) continue;
      const lead2 = part.length - part.trimStart().length;
      const item = part.trim();
      const s = partStart + lead2;
      const e = s + item.length;
      const m = /^([^=\s]+)\s*=\s*(.*)$/.exec(item);
      if (!m) {
        report(li, s, e, "invalid-directive", `Invalid directive '${item}'; expected key=value.`);
        continue;
      }
      const key = m[1];
      let value = m[2];
      const vs = e - value.length;
      const dot = key.lastIndexOf(".");
      const base = dot >= 0 ? key.slice(0, dot) : key;
      const level = dot >= 0 ? key.slice(dot + 1) : null;
      const lower = base.toLowerCase();
      const alias = lookup(DIRECTIVE_ALIASES, lower);
      let canonical = alias ?? lower;
      if (alias) {
        report(li, s, s + base.length, "removed-alias", `Directive '${base}' is not supported; use '${alias}'.`, "error", alias);
      } else if (!own(DIRECTIVES, lower)) {
        report(li, s, s + key.length, "unknown-directive", `Unknown directive '${key}'.`);
        continue;
      } else if (base !== lower) {
        report(li, s, s + base.length, "invalid-case", `Directive names must be lowercase; use '${lower}'.`, "error", lower);
      }
      if (level !== null) {
        if (!/^[1-9]$/.test(level) || !(LEVEL_DIRECTIVES as readonly string[]).includes(canonical)) {
          report(li, s, s + key.length, "invalid-directive", `Invalid directive level in '${key}'.`);
        }
      }
      const full = level === null ? canonical : `${canonical}.${level}`;
      if (seen.has(full)) report(li, s, e, "duplicate-directive", `Duplicate directive '${full}'.`);
      seen.add(full);

      if (/\s/.test(value) || value.includes(",")) {
        report(li, vs, e, "invalid-directive", "Separate directive assignments with semicolons; values cannot contain whitespace or commas.");
        continue;
      }
      if (/^(?:"[^"]*"|'[^']*')$/.test(value)) {
        value = value.slice(1, -1);
      }
      const allowed = DIRECTIVES[canonical];
      canonical = full;
      if (allowed === null) {
        if (!value || value.includes("..")) {
          report(li, vs, e, "invalid-directive", `Invalid stylesheet path '${value}'.`);
        }
      } else if (!allowed.includes(value)) {
        let fixed: string | undefined;
        if (allowed.length === 2 && allowed[0] === "true" && allowed[1] === "false") {
          const v = value.toLowerCase();
          if (["true", "1", "yes", "on"].includes(v)) fixed = "true";
          else if (["false", "0", "no", "off"].includes(v)) fixed = "false";
        } else if (canonical === "sidebar") {
          if (value === "files") fixed = "tree";
          else if (value === "off") fixed = "none";
        }
        if (fixed) {
          report(li, vs, e, "removed-alias", `Invalid value '${value}' for '${canonical}'; use '${fixed}'.`, "error", fixed);
        } else {
          report(li, vs, e, "invalid-directive", `Invalid value '${value}' for '${canonical}'; expected ${allowed.join(", ")}.`);
        }
      }
    }
  }

  function checkField(li: number, c: Component, text: string, seen: Map<string, number>, values: Map<string, string>): void {
    const raw = text.slice(c.start, c.end);
    const m = /^\[[ \t]*([^:\]]*?)[ \t]*::([\s\S]*)\]$/.exec(raw);
    if (!m) return;
    const colon = raw.indexOf("::");
    const before = raw.slice(1, colon);
    const keyLead = before.length - before.trimStart().length;
    const key = before.trim();
    const ks = c.start + 1 + keyLead;
    const after = raw.slice(colon + 2, -1);
    const valueLead = after.length - after.trimStart().length;
    const value = after.trim();
    const vs = c.start + colon + 2 + valueLead;
    const ve = vs + value.length;

    if (!/^[A-Za-z_][A-Za-z0-9_-]*$/.test(key)) {
      report(li, ks, Math.max(ks, ks + key.length), "invalid-field", `Invalid metadata key '${key}'.`);
      return;
    }
    if (value.includes("[") || value.includes("]")) {
      report(li, vs, ve, "invalid-field", "Metadata values cannot contain square brackets.");
    }

    const lower = key.toLowerCase();
    if (lower === "id") {
      if (/^[A-Za-z0-9_-]+$/.test(value) && !/(?:^|[ \t])\^[A-Za-z0-9_-]+[ \t]*$/.test(text)) {
        // Moving the identifier is handled by the fixer only when this field is last.
        const tail = text.slice(c.end).trim();
        report(li, c.start, c.end, "removed-alias", "Use a trailing '^identifier' to identify a task.", "error",
          tail === "" ? `^${value}` : undefined);
      } else {
        report(li, ks, ks + key.length, "removed-alias", "Metadata field 'id' is not supported; use a trailing '^identifier'.");
      }
      return;
    }
    if (lower === "type") {
      const tm = /^([A-Za-z]+)(?:\s+(.+))?$/.exec(value);
      const target = tm ? (lookup(FIELD_ALIASES, tm[1].toLowerCase()) ?? tm[1].toLowerCase()) : "";
      const fixed = tm && tm[2] && DATE_FIELDS.has(target) ? `[ ${target}:: ${tm[2]} ]` : undefined;
      report(li, c.start, c.end, "removed-alias", "Metadata field 'type' is not supported; use the lifecycle field directly.", "error", fixed);
      return;
    }

    const alias = lookup(FIELD_ALIASES, lower);
    let canonical = key;
    if (alias) {
      canonical = alias;
      report(li, ks, ks + key.length, "removed-alias", `Metadata field '${key}' is not supported; use '${alias}'.`, "error", alias);
    } else if (key !== lower) {
      report(li, ks, ks + key.length, "invalid-case", `Metadata keys must be lowercase; use '${lower}'.`, "error", lower);
      canonical = lower;
    }

    if (!MULTI_FIELDS.has(canonical)) {
      const previous = seen.get(canonical);
      if (previous !== undefined) {
        report(li, c.start, c.end, "duplicate-field", `Duplicate metadata field '${canonical}'.`);
      } else {
        seen.set(canonical, c.start);
      }
    }
    values.set(canonical, value);
    if (!own(METADATA_FIELDS, canonical)) return;

    if (!value) {
      report(li, c.start, c.end, "empty-field", `Metadata field '${canonical}' requires a value.`);
      return;
    }
    if (canonical === "priority") {
      checkPriorityValue(li, vs, ve, value);
    } else if (DATE_FIELDS.has(canonical)) {
      if (!isValidPoint(value)) {
        const padded = value.replace(/(^|\s)(\d):(\d{2})$/, "$10$2:$3");
        const fixed = padded !== value && isValidPoint(padded) ? padded : undefined;
        report(li, vs, ve, "invalid-date",
          `Invalid date or time '${value}' for '${canonical}'; expected YYYY-MM-DD, HH:MM, or YYYY-MM-DD HH:MM.`, "error", fixed);
      }
    } else if (canonical === "est" || canonical === "spent") {
      if (!/^(?:\d+(?:\.\d+)?d)?[ \t]*(?:\d+(?:\.\d+)?h)?[ \t]*(?:\d+(?:\.\d+)?m)?$/.test(value) ||
          parseDurationMinutes(value) === null || !Number.isFinite(parseDurationMinutes(value))) {
        const lowered = value.toLowerCase();
        const fixed = lowered !== value && parseDurationMinutes(lowered) !== null ? lowered : undefined;
        report(li, vs, ve, "invalid-duration",
          `Invalid duration '${value}'; expected a positive duration such as '1d', '1h30m', or '45m'.`, "error", fixed);
      }
    } else if (canonical === "repeat") {
      if (!isValidRecurrence(value)) {
        report(li, vs, ve, "invalid-recurrence",
          `Invalid recurrence '${value}'; expected 'every' followed by day, weekdays, weekends, week, month, 3d, 2w, 1-31, or weekdays such as mon,wed.`);
      }
    } else if (canonical === "tags" || canonical === "assignee") {
      const sigil = canonical === "tags" ? "#" : "@";
      const items = value.split(",");
      let bad = false;
      for (const item of items) {
        const t = item.trim();
        if (!t || /\s/.test(t) || t.startsWith(sigil)) bad = true;
      }
      if (bad) {
        const cleaned = value.split(/[\s,]+/).map((t) => {
          let x = t;
          while (x.startsWith(sigil)) x = x.slice(1);
          return x;
        }).filter(Boolean).join(", ");
        report(li, vs, ve, "invalid-list",
          `Invalid '${canonical}' list; use comma-separated names without '${sigil}'.`, "error", cleaned || undefined);
      }
    } else if (canonical === "email") {
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value)) {
        report(li, vs, ve, "invalid-email", `Invalid email address '${value}'.`);
      }
    } else if (canonical === "enc") {
      if (!isValidEncryptedPayload(value)) {
        report(li, vs, ve, "invalid-encryption", "Invalid encrypted payload; expected standard padded Base64 containing a supported encrypted task.");
      }
    }
  }

  function scanSuffix(text: string, bodyStart: number): Component[] {
    const components: Component[] = [];
    let end = text.length;
    while (end > bodyStart && /[ \t]/.test(text[end - 1])) end--;

    // A trailing identifier, including malformed identifiers beginning with ^.
    const id = /(?:^|[ \t])(\^\S*)$/.exec(text.slice(bodyStart, end));
    if (id) {
      const s = bodyStart + id.index + id[0].length - id[1].length;
      components.push({ kind: "id", start: s, end });
      end = s;
    } else {
      const attached = /[\]}](\^[A-Za-z0-9_-]+)$/.exec(text.slice(bodyStart, end));
      if (attached) {
        components.push({ kind: "id", start: end - attached[1].length, end });
        end -= attached[1].length;
      }
    }

    while (end > bodyStart) {
      let e = end;
      while (e > bodyStart && /[ \t]/.test(text[e - 1])) e--;
      if (e <= bodyStart) break;
      const ch = text[e - 1];
      if (ch === "]") {
        const s = text.lastIndexOf("[", e - 1);
        if (s < bodyStart) break;
        const inner = text.slice(s + 1, e - 1);
        if (!inner.includes("::") || inner.includes("]")) break;
        components.push({ kind: "field", start: s, end: e });
        end = s;
        continue;
      }
      if (ch === "}") {
        const s = text.lastIndexOf("{", e - 1);
        if (s < bodyStart) break;
        if (s > 0 && (text[s - 1] === "\\" || text[s - 1] === "{")) break;
        // Attributes attached directly to an image belong to that image.
        if (s > 0 && text[s - 1] === ")" && /!\[[^\]]*\]\([^)]*\)$/.test(text.slice(0, s))) break;
        components.push({ kind: "attribute", start: s, end: e });
        end = s;
        continue;
      }
      break;
    }
    return components.reverse();
  }

  for (let li = begin; li < lines.length; li++) {
    const line = lines[li];
    const text = line.text;

    if (openComment >= 0) {
      const close = text.indexOf("-->");
      if (close < 0) continue;
      openComment = -1;
      // The remainder of a closing comment line is still checked below.
      line.text = " ".repeat(close + 3) + text.slice(close + 3);
    }
    const current = line.text;

    const fk = fence(current);
    if (fk === "open") {
      line.kind = "open";
      openFence = li;
      const fm = /(`{3,}|~{3,})(.*)$/.exec(current);
      const info = fm?.[2].trim() ?? "";
      const lang = info.split(/\s+/)[0] ?? "";
      if (lang) {
        const ls = current.indexOf(lang, current.indexOf(fm![1]) + fm![1].length);
        const alias = lookup(DIAGRAM_ALIASES, lang.toLowerCase());
        if (alias) {
          report(li, ls, ls + lang.length, "removed-alias", `Diagram language '${lang}' is not supported; use '${alias}'.`, "error", alias);
        } else if (["mermaid", "sequence", "flowchart", "chart"].includes(lang.toLowerCase()) && lang !== lang.toLowerCase()) {
          report(li, ls, ls + lang.length, "invalid-case", `Use lowercase diagram language '${lang.toLowerCase()}'.`, "error", lang.toLowerCase());
        }
      }
      continue;
    }
    if (fk === "inside") {
      line.kind = "code";
      continue;
    }
    if (fk === "close") {
      line.kind = "close";
      openFence = -1;
      continue;
    }
    openFence = -1;

    // Directives and comments.
    const codeMasked = maskCodeOnly(current);
    for (let search = 0; search < current.length;) {
      const s = codeMasked.indexOf("<!--", search);
      if (s < 0) break;
      const close = current.indexOf("-->", s + 4);
      if (close < 0) {
        openComment = li;
        break;
      }
      checkDirective(li, s, close + 3, s + 4, close, current);
      search = close + 3;
    }

    const masked = maskInline(current);
    const trimmed = masked.trim();

    if (openMath >= 0) {
      if (trimmed === "$$" || trimmed.endsWith("$$")) openMath = -1;
      continue;
    }
    if (trimmed.startsWith("$$")) {
      if (!(trimmed.length >= 4 && trimmed.endsWith("$$"))) openMath = li;
      continue;
    }

    const heading = /^ {0,3}(#{1,6})[ \t]+(.+?)(?:[ \t]+#+[ \t]*)?$/.exec(masked);
    if (heading) {
      const level = heading[1].length;
      sectionCounts.length = level;
      for (let i = 0; i < level; i++) sectionCounts[i] ??= 0;
      sectionCounts[level - 1]++;
      for (let i = 0; i < level - 1; i++) if (!sectionCounts[i]) sectionCounts[i] = 1;
      anchors.add(sectionCounts.join("."));
      let slug = headingSlug(heading[2]);
      if (!slug) slug = `section-${sectionCounts.join(".")}`;
      const count = (anchorCounts.get(slug) ?? 0) + 1;
      anchorCounts.set(slug, count);
      anchors.add(count === 1 ? slug : `${slug}-${count}`);
    }

    // Images and their attached attributes.
    for (const im of masked.matchAll(/!\[([^\]]*)\]\((?:<[^>]*>|[^)\s]*)(?:[ \t]+"([^"]*)")?\)((?:\{[^{}]*\})*)/g)) {
      const start = im.index!;
      const alt = im[1];
      const altSize = /\|[ \t]*(?:\d+[xX×]\d*|\d*[xX×]\d+|\d+)[ \t]*$/.exec(alt);
      if (altSize) {
        report(li, start + 2 + altSize.index, start + 2 + alt.length, "removed-alias",
          "Image dimensions in alternative text are not supported; use attached {width=... height=...} attributes.");
      }
      if (im[2] !== undefined && /^=?\s*(?:\d+[xX×]\d*|\d*[xX×]\d+)$/.test(im[2].trim())) {
        const titleStart = start + im[0].indexOf(`"${im[2]}"`) + 1;
        report(li, titleStart, titleStart + im[2].length, "removed-alias",
          "Image dimensions in titles are not supported; use attached {width=... height=...} attributes.");
      }
      if (im[3]) {
        const attrStart = start + im[0].length - im[3].length;
        for (const b of im[3].matchAll(/\{[^{}]*\}/g)) {
          checkAttributes(li, { kind: "attribute", start: attrStart + b.index!, end: attrStart + b.index! + b[0].length }, masked, true);
        }
      }
    }

    // Wiki links.
    for (const wm of masked.matchAll(/\[\[([^\[\]]*)\]\]/g)) {
      const inner = wm[1];
      const s = wm.index!;
      const target = inner.split(/\\?\|/)[0].trim();
      if (!target || target === "#") {
        report(li, s, s + wm[0].length, "invalid-wiki-link", "Wiki link requires a file or a fragment.");
      } else if (target.startsWith("#")) {
        localLinks.push({ li, start: s, end: s + wm[0].length, fragment: target.slice(1) });
      }
    }

    const prefix = TASK_PREFIX.exec(masked);
    if (prefix) {
      const mark = prefix[2];
      const ms = prefix[1].length;
      const me = ms + mark.length + 2;
      const next = masked[me];
      const isLink = next === "(" || next === "[" || next === ":";
      if (isLink) continue;

      const valid = [" ", "x", "-", "/"].includes(mark);
      const looksLikeTask = valid || mark.length <= 1 || /^(?:done|todo|closed|cancell?ed|completed)$/i.test(mark);
      if (looksLikeTask) {
        if (!valid) {
          let fixed: string | undefined;
          if (["X", "d", "D", "done", "completed"].includes(mark)) fixed = "x";
          report(li, ms, me, fixed ? "removed-alias" : "invalid-task-state",
            fixed ? `Invalid task marker '[${mark}]'; use '[x]'.` :
              `Invalid task marker '[${mark}]'; expected '[ ]', '[x]', '[-]', or '[/]'.`,
            "error", fixed ? `[${fixed}]` : undefined);
        }
        if (next !== undefined && next !== " " && next !== "\t") {
          report(li, me, me + 1, "invalid-task-spacing", "Task checkbox must be followed by whitespace.", "error", ` ${next}`);
          continue;
        }
        let bodyStart = me;
        while (bodyStart < current.length && /[ \t]/.test(current[bodyStart])) bodyStart++;

        // Preserve masked content as non-whitespace so literal trailing code
        // cannot expose an earlier construct as a task suffix.
        let suffixText = "";
        for (let i = 0; i < masked.length; i++) {
          suffixText += masked[i] === " " && current[i] !== " " ? "\u0001" : masked[i];
        }
        const components = scanSuffix(suffixText, bodyStart);
        const suffixStart = components.length ? components[0].start : masked.length;
        const before = masked.slice(bodyStart, suffixStart).trimEnd();

        // Unterminated trailing metadata or attributes.
        const unterminated = /(?:^|[ \t])(\[[ \t]*[A-Za-z_][\w-]*[ \t]*::[^\]\r\n]*)$/.exec(before);
        if (unterminated) {
          const s = bodyStart + unterminated.index + unterminated[0].length - unterminated[1].length;
          report(li, s, bodyStart + before.length, "unclosed-field", "Unclosed metadata field.");
        }
        const openAttr = /(?:^|[ \t])(\{[^{}\r\n]*)$/.exec(before);
        if (openAttr && /^\{\s*(?:[.#][A-Za-z_]|[A-Za-z_][\w-]*=|private|hide)/.test(openAttr[1])) {
          const s = bodyStart + openAttr.index + openAttr[0].length - openAttr[1].length;
          report(li, s, bodyStart + before.length, "invalid-attribute", "Unclosed presentation attribute block.");
        }

        let phase = 0;
        const seen = new Map<string, number>();
        const values = new Map<string, string>();
        let hasAssignee = false;
        for (let ci = 0; ci < components.length; ci++) {
          const c = components[ci];
          const order = c.kind === "attribute" ? 0 : c.kind === "field" ? 1 : 2;
          if (order < phase) {
            report(li, c.start, c.end, "suffix-order", "Task suffixes must be ordered as presentation attributes, metadata fields, then task identifier.");
          }
          phase = Math.max(phase, order);

          if (c.start > bodyStart) {
            const prev = masked[c.start - 1];
            if (prev !== " " && prev !== "\t") {
              const previous = components[ci - 1];
              const adjacentAllowed = previous && previous.end === c.start && c.kind !== "id" &&
                (previous.kind === c.kind || (previous.kind === "attribute" && c.kind === "field"));
              if (!adjacentAllowed) {
                report(li, c.start, c.end, "invalid-task-spacing", "Separate task suffix components with whitespace.",
                  "error", " " + current.slice(c.start, c.end));
              }
            }
          }

          if (c.kind === "field") {
            const rawKey = /^\[[ \t]*([^:\]]*?)[ \t]*::/.exec(masked.slice(c.start, c.end))?.[1].trim();
            checkField(li, c, current, seen, values);
            if (rawKey === "assignee") hasAssignee = true;
            if ((rawKey === "fullname" || rawKey === "email") && !hasAssignee) {
              report(li, c.start, c.end, "missing-assignee", `'${rawKey}' must follow an assignee field.`, "warning");
            }
          } else if (c.kind === "attribute") {
            checkAttributes(li, c, current);
          } else {
            const id = current.slice(c.start + 1, c.end);
            if (!/^[A-Za-z0-9_-]+$/.test(id)) {
              report(li, c.start, c.end, "invalid-id", `Invalid task identifier '^${id}'; use ASCII letters, digits, '_' or '-'.`);
            } else if (ids.has(id)) {
              report(li, c.start, c.end, "duplicate-id", `Duplicate task identifier '${id}'; first used on line ${ids.get(id)! + 1}.`);
            } else {
              ids.set(id, li);
            }
          }
        }

        if (!current.slice(bodyStart, suffixStart).trim() && !values.has("enc")) {
          report(li, ms, Math.max(me, masked.length), "empty-task", "Task has no text.", "warning");
        }
        if (values.has("completion") && values.has("cancelled")) {
          report(li, ms, masked.length, "conflicting-state", "Task cannot have both 'completion' and 'cancelled' fields.");
        }
        if ((values.has("completion") && (mark === " " || mark === "/")) ||
            (values.has("cancelled") && (mark === " " || mark === "x"))) {
          report(li, ms, me, "state-mismatch", "Lifecycle metadata does not match the task state.", "warning");
        }
        const start = values.get("started");
        const due = values.get("due");
        if (start && due && isValidPoint(start) && isValidPoint(due)) {
          const full = /^\d{4}-\d{2}-\d{2}(?: \d{2}:\d{2})?$/;
          if (full.test(start) && full.test(due)) {
            const a = start.length === 10 ? `${start} 00:00` : start;
            const b = due.length === 10 ? `${due} 23:59` : due;
            if (a > b) report(li, bodyStart, masked.length, "invalid-range", "Task starts after its deadline.", "warning");
          } else if (start.length === 5 && due.length === 5 && start > due) {
            report(li, bodyStart, masked.length, "invalid-range", "Task starts after its deadline.", "warning");
          }
        }
        continue;
      }
    }

    // Presentation attributes on headings, paragraphs, and ordinary list items.
    let end = masked.length;
    while (end > 0 && /[ \t]/.test(masked[end - 1])) end--;
    while (end > 0 && masked[end - 1] === "}") {
      const s = masked.lastIndexOf("{", end - 1);
      if (s < 0) break;
      const prev = s > 0 ? masked[s - 1] : "";
      if (prev === "\\") break;
      if (prev && prev !== " " && prev !== "\t" && prev !== "}") break;
      const body = masked.slice(s + 1, end - 1);
      // Leave template placeholders and unrelated brace content alone.
      if (/^\s*(?:\{\{|\}\})/.test(masked.slice(Math.max(0, s - 1), end + 1)) || masked[s - 1] === "{") break;
      if (/^\s*(?:[.#][A-Za-z_]|[A-Za-z_][\w-]*=|!\d|private\b|hide\b)/.test(body)) {
        const legacy = /^\s*!([1-5])\s*$/.exec(body);
        if (legacy) {
          report(li, s, end, "removed-alias", `Legacy priority block is not supported; use '{priority=${legacy[1]}}'.`, "error", `{priority=${legacy[1]}}`);
        } else {
          checkAttributes(li, { kind: "attribute", start: s, end }, current);
        }
      }
      end = s;
      while (end > 0 && /[ \t]/.test(masked[end - 1])) end--;
    }

    // Legacy task metadata on a task without a list marker is ordinary text.
    const legacyTask = /\{!\d\}/.exec(masked);
    if (legacyTask && !diagnostics.some((d) => d.line === li + 1 && d.column === legacyTask.index + 1)) {
      report(li, legacyTask.index, legacyTask.index + legacyTask[0].length, "removed-alias",
        "Legacy priority blocks are not supported; use '[ priority:: N ]' on tasks.");
    }
  }

  // Mermaid flowchart declarations.
  let diagram = "";
  for (let li = 0; li < lines.length; li++) {
    const line = lines[li];
    if (line.kind === "open") {
      diagram = line.text.replace(/^[\s\S]*?(`{3,}|~{3,})/, "").trim().split(/\s+/)[0] ?? "";
      continue;
    }
    if (line.kind !== "code") {
      diagram = "";
      continue;
    }
    if (line.kind === "code" && diagram === "mermaid") {
      const t = line.text.trim();
      if (!t || t.startsWith("%%")) continue;
      const g = /^(\s*)(graph)\b/.exec(line.text);
      if (g) {
        report(li, g[1].length, g[1].length + 5, "removed-alias", "Use 'flowchart' to declare a Mermaid flowchart.", "error", "flowchart");
      }
      diagram = "";
    }
  }

  if (openFence >= 0) {
    const t = lines[openFence].text;
    const s = t.search(/\S/);
    report(openFence, s, t.length, "unclosed-fence", "Unclosed fenced code block.", "warning");
  }
  if (openMath >= 0) {
    const t = lines[openMath].text;
    report(openMath, t.search(/\S/), t.length, "unclosed-math", "Unclosed display mathematics block.", "warning");
  }
  if (openComment >= 0) {
    const t = lines[openComment].text;
    const s = Math.max(0, t.indexOf("<!--"));
    report(openComment, s, t.length, "unclosed-comment", "Unclosed HTML comment.", "warning");
  }
  for (const link of localLinks) {
    if (!anchors.has(link.fragment) && !anchors.has(headingSlug(link.fragment))) {
      report(link.li, link.start, link.end, "unresolved-link", `No heading matches '#${link.fragment}'.`, "warning");
    }
  }

  const disabled = new Set(options.disable ?? []);
  const unique = new Set<string>();
  return diagnostics
    .filter((d) => {
      if (disabled.has(d.code)) return false;
      const key = `${d.line}:${d.column}:${d.endLine}:${d.endColumn}:${d.code}:${d.message}`;
      if (unique.has(key)) return false;
      unique.add(key);
      return true;
    })
    .sort((a, b) => a.line - b.line || a.column - b.column || a.endColumn - b.endColumn);
}

function maskCodeOnly(text: string): string {
  return text.replace(/(`+)(.*?)\1/g, (m) => " ".repeat(m.length));
}

/** Apply non-overlapping suggested fixes and return the corrected source. */
export function fix(source: string, options: LintOptions = {}): string {
  let current = source;
  for (let pass = 0; pass < 10; pass++) {
    const fixes = lint(current, options)
      .flatMap((d) => d.suggestion ? [d.suggestion] : [])
      .sort((a, b) => b.start - a.start || b.end - a.end);
    let boundary = current.length;
    let next = current;
    for (const f of fixes) {
      if (f.end > boundary) continue;
      next = next.slice(0, f.start) + f.text + next.slice(f.end);
      boundary = f.start;
    }
    if (next === current) break;
    current = next;
  }
  return current;
}
