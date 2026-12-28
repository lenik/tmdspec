import { createFenceTracker } from "tmdspec/doc-ast";
import MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import { isDiagramLang, renderDiagramHtml, renderMathHtml } from "tmdspec/math-diagram";
import {
  applyElementSize,
  imageMarkdown,
  mediaTag,
  readElementSize,
  readImageExtraAttrs,
} from "./media";
import { compactEndDate, normalizeLifecycleDisplay, parseScheduleFromFields, scheduleKind, type Schedule } from "tmdspec/schedule";
import { extractEncField, getCachedDecryption } from "tmdspec/crypto-blocks";
import {
  assigneeLabel,
  emptyTaskExtensions,
  parseTaskExtensionsFromSuffix,
  tagLabel,
  type TaskExtensions,
} from "tmdspec/task-ext";
import { buildSafeCssStyleFromAttrs, parseCssModifierBody, parseTaskSuffix, type TaskField } from "tmdspec/task-syntax";
import { renderExtBadges as defaultExtBadges, renderPriorityBadge as defaultPriorityBadge } from "./badges";
import { addDocumentMetadata, extractFrontMatter } from "./metadata";
import type {
  DisplaySettings,
  MountOptions,
  PreviewRenderPrefs,
  RenderContext,
  RenderOptions,
  TaskInfo,
  TaskMark,
  TmdRenderer,
  TmdWebview,
  WebviewDocument,
  WebviewExtension,
  WebviewOptions,
} from "./types";

const svg = (body: string) =>
  `<svg viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">${body}</svg>`;

const icons = {
  lock: svg('<rect x="5" y="11" width="14" height="10" rx="2"/><path d="M8 11V7a4 4 0 0 1 8 0v4"/>'),
  clock: svg('<circle cx="12" cy="12" r="9"/><path d="M12 7v5l3 2"/>'),
};

export function markGlyph(mark: TaskMark): string {
  if (mark === "done") return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.5 8.2 6.4 11.2 12.5 4.6"/></svg>';
  if (mark === "closed") return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M3.2 8h9.6"/></svg>';
  if (mark === "cancelled") return '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M4 4l8 8"/><path d="M12 4 4 12"/></svg>';
  return "";
}

export function markFromChar(ch: string): TaskMark {
  if (ch === " " || ch === "") return "open";
  if (ch === "-") return "closed";
  if (ch === "/") return "cancelled";
  return "done";
}

export type DesignSourceBlock = {
  startLine: number; // zero-based inclusive
  endLine: number; // zero-based exclusive
  markdown: string;
  node: HTMLElement | null;
};

export function stripHtmlComments(source: string): string {
  if (!source.includes("<!--")) return source;
  const lines = source.split("\n");
  const trackFence = createFenceTracker();
  let inComment = false;
  const out: string[] = [];
  for (const line of lines) {
    if (!inComment && trackFence(line) !== "outside") {
      out.push(line);
      continue;
    }
    if (inComment) {
      const end = line.indexOf("-->");
      if (end < 0) {
        out.push("");
        continue;
      }
      inComment = false;
      const rest = line.slice(end + 3);
      out.push(rest.trim() ? rest : "");
      continue;
    }
    if (!line.includes("<!--")) {
      out.push(line);
      continue;
    }
    let res = "";
    let i = 0;
    let inCode = false;
    while (i < line.length) {
      if (line[i] === "`") {
        inCode = !inCode;
        res += line[i];
        i += 1;
        continue;
      }
      if (!inCode && line.startsWith("<!--", i)) {
        const end = line.indexOf("-->", i + 4);
        if (end >= 0) {
          i = end + 3;
          continue;
        }
        inComment = true;
        break;
      }
      res += line[i];
      i += 1;
    }
    out.push(res);
  }
  return out.join("\n");
}


function numberTasks(tokens: Token[]): void {
  interface Frame {
    task: boolean;
    number?: string;
    children: number;
  }
  const stack: Frame[] = [];
  let rootCount = 0;
  for (const token of tokens) {
    if (token.type === "list_item_open") {
      let parent: Frame | undefined;
      for (let i = stack.length - 1; i >= 0; i -= 1) {
        if (stack[i].task) {
          parent = stack[i];
          break;
        }
      }
      const frame: Frame = { task: Boolean(token.meta?.task), children: 0 };
      if (frame.task) {
        if (parent) {
          parent.children += 1;
          frame.number = `${parent.number}.${parent.children}`;
        } else {
          rootCount += 1;
          frame.number = String(rootCount);
        }
        token.meta = { ...token.meta, number: frame.number };
      }
      stack.push(frame);
    } else if (token.type === "list_item_close") {
      stack.pop();
    }
  }
  // Give numbers at the same depth a common width so the text starts together.
  const widths = new Map<number, number>();
  for (const token of tokens) {
    if (token.type === "list_item_open" && token.meta?.number) {
      const number = String(token.meta.number);
      const depth = number.split(".").length;
      widths.set(depth, Math.max(widths.get(depth) ?? 0, number.length));
    }
  }
  for (const token of tokens) {
    if (token.type === "list_item_open" && token.meta?.number) {
      const depth = String(token.meta.number).split(".").length;
      token.meta = { ...token.meta, numberWidth: widths.get(depth) };
    }
  }
}

function isDisplayedField(field: TaskField): boolean {
  if (parseScheduleFromFields([field])) return true;
  const parsed = parseTaskExtensionsFromSuffix("", [field]).ext;
  return parsed.rawTokens.length > 0;
}


/** Compatibility functions used by applications with the original preview API. */
export interface LegacyRenderer {
  stripHtmlComments(source: string): string;
  renderPreview(source: string, ext?: boolean, prefs?: PreviewRenderPrefs): string;
  renderPreviewBlock(blockRaw: string, startLine: number, ext?: boolean, prefs?: PreviewRenderPrefs): string;
  decoratePreviewMedia(root: ParentNode): void;
  serializeDesignNode(node: Node, prefs?: PreviewRenderPrefs): string;
  renderDesignBaseline(source: string, ext: boolean, prefs?: PreviewRenderPrefs): DesignSourceBlock[];
  previewToMarkdown(root: HTMLElement | DocumentFragment, prefs?: PreviewRenderPrefs): string;
  countTasks(root: ParentNode): { done: number; total: number };
}

const mountedViews = new WeakMap<HTMLElement, TmdWebview>();

/** Create an independent renderer with its own defaults and extensions. */
export function createRenderer(config: WebviewOptions = {}): TmdRenderer & LegacyRenderer {
  const extensions: WebviewExtension[] = [...(config.extensions ?? [])];
  const defaults: RenderOptions = {
    tmd: config.tmd ?? true,
    prefs: config.prefs ?? {},
    taskNumbering: config.taskNumbering ?? false,
    metadata: config.metadata ?? true,
  };
  if (config.startLine !== undefined) defaults.startLine = config.startLine;

  function getDecryptedContent(token: string): string | undefined {
    for (let i = extensions.length - 1; i >= 0; i -= 1) {
      const hook = extensions[i].getDecryptedContent;
      if (hook) {
        const value = hook(token);
        if (value !== undefined) return value;
      }
    }
    return getCachedDecryption(token);
  }

  function renderExtBadges(ext: TaskExtensions, line: number): string {
    let render = () => defaultExtBadges(ext, line);
    for (const extension of extensions) {
      const hook = extension.renderTaskBadges;
      if (hook) {
        const previous = render;
        render = () => hook(ext, line, previous);
      }
    }
    return render();
  }

  function renderPriorityBadge(priority: number): string {
    let render = () => defaultPriorityBadge(priority);
    for (const extension of extensions) {
      const hook = extension.renderPriorityBadge;
      if (hook) {
        const previous = render;
        render = () => hook(priority, previous);
      }
    }
    return render();
  }

  const TASK_RE = /^\[([ x\-\/])\](?:[ \t]+([\s\S]*))?$/;

  function findInline(tokens: Token[], start: number): Token | null {
    for (let i = start + 1; i < tokens.length; i += 1) {
      if (tokens[i].type === "list_item_close") {
        return null;
      }
      if (tokens[i].type === "inline") {
        return tokens[i];
      }
    }
    return null;
  }

  const BLOCK_LINE_TYPES = new Set([
    "paragraph_open",
    "heading_open",
    "list_item_open",
    "tr_open",
    "blockquote_open",
    "fence",
    "code_block",
    "hr",
    "html_block",
  ]);

  function taskPlugin(md: MarkdownIt): void {
    md.core.ruler.after("block", "tmd_source_lines", (state) => {
      for (const token of state.tokens) {
        if (!token.map || token.nesting === -1) {
          continue;
        }
        if (BLOCK_LINE_TYPES.has(token.type)) {
          const offset: number = state.env?.lineOffset ?? 0;
          const start = token.map[0] + 1 + offset;
          const end = Math.max(start, token.map[1] + offset);
          token.attrSet("data-line", String(start));
          token.attrSet("data-line-end", String(end));
        }
      }
    });

    md.core.ruler.before("inline", "tmd_task_lists", (state) => {
      const tokens = state.tokens;
      for (let i = 0; i < tokens.length; i += 1) {
        if (tokens[i].type !== "list_item_open" || !tokens[i].map) {
          continue;
        }
        const inline = findInline(tokens, i);
        if (!inline) {
          continue;
        }
        const match = inline.content.match(TASK_RE);
        if (!match) {
          continue;
        }
        if (tokens[i + 1]?.type === "paragraph_open" && tokens[i + 3]?.type === "paragraph_close") {
          tokens[i + 1].hidden = false;
          tokens[i + 3].hidden = false;
        }
        const ext = state.env?.ext !== false;
        const mark = markFromChar(match[1]);
        const fullRest = match[2] ?? "";
        const nlIdx = fullRest.indexOf("\n");
        const firstLine = nlIdx >= 0 ? fullRest.slice(0, nlIdx) : fullRest;
        const tailLines = nlIdx >= 0 ? fullRest.slice(nlIdx) : "";

        const suffix = ext
          ? parseTaskSuffix(firstLine)
          : {
              text: firstLine,
              mods: [],
              classes: [],
              cssId: "",
              attrs: {},
              private: false,
              modsRaw: "",
              fields: [],
              fieldsRaw: "",
              blockId: "",
            };
        const encInfo = ext ? extractEncField(suffix.fields) : null;
        const encPlain = encInfo ? getDecryptedContent(encInfo.token) : undefined;
        const schedule = ext ? parseScheduleFromFields(suffix.fields) : null;
        const people = ext ? parseTaskExtensionsFromSuffix(suffix.text, suffix.fields) : { text: suffix.text, ext: emptyTaskExtensions() };
        const exts = people.ext;

        inline.content = encInfo ? "" : `${people.text}${tailLines}`;

        const line = (tokens[i].map?.[0] ?? 0) + 1 + (state.env?.lineOffset ?? 0);
        const kind = mark === "open" ? scheduleKind(schedule) : "";
        const customClasses = suffix.classes.filter((c) => c !== "private");
        const cssStyle = buildSafeCssStyleFromAttrs(suffix.attrs);

        tokens[i].meta = {
          ...(tokens[i].meta || {}),
          task: true,
          mark,
          checked: mark !== "open",
          line,
          private: suffix.private,
          schedule,
          kind,
          exts,
          fields: suffix.fields,
          encToken: encInfo ? encInfo.token : "",
          encRaw: encInfo ? encInfo.full : "",
          encPlain,
          modsRaw: suffix.modsRaw,
          fieldsRaw: suffix.fieldsRaw,
          blockId: suffix.blockId,
          cssId: suffix.cssId,
          cssStyle,
        };
        tokens[i].attrJoin("class", "task-item");
        tokens[i].attrJoin("class", `task-${mark}`);
        for (const cls of customClasses) {
          tokens[i].attrJoin("class", cls);
        }
        if (suffix.private) {
          tokens[i].attrJoin("class", "task-private");
        }
        if (encInfo) {
          tokens[i].attrJoin("class", encPlain !== undefined ? "task-enc-open" : "task-enc-sealed");
        }
        if (kind) {
          tokens[i].attrJoin("class", `sched-${kind}`);
        }
      }
    });

    md.core.ruler.after("inline", "tmd_task_enc", (state) => {
      const tokens = state.tokens;
      for (let i = 0; i < tokens.length; i += 1) {
        if (tokens[i].type !== "list_item_open") continue;
        const meta = tokens[i].meta as { encRaw?: string; encPlain?: string } | undefined;
        if (!meta?.encRaw) continue;
        const inline = findInline(tokens, i);
        if (!inline) continue;
        const replacement = new state.Token("html_inline", "", 0);
        let renderDefault = () => {
          if (meta.encPlain !== undefined) {
            return `<span class="task-enc-unlocked" title="Encrypted on disk (unlocked in session)">🔓</span> ${md.utils.escapeHtml(meta.encPlain)}`;
          }
          return `<button type="button" class="task-enc-locked" data-enc-unlock="1" title="Click to unlock with passphrase">🔒 Encrypted private block (click to unlock)</button>`;
        };
        for (const extension of extensions) {
          const hook = extension.renderEncryptedTask;
          if (hook) {
            const previous = renderDefault;
            renderDefault = () => hook({ plain: meta.encPlain, token: tokens[i].meta?.encToken ?? "" }, previous);
          }
        }
        replacement.content = renderDefault();
        inline.children = [replacement];
      }
    });

    const defaultOpen =
      md.renderer.rules.list_item_open ||
      ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

    md.renderer.rules.list_item_open = (tokens, idx, options, env, self) => {
      const meta = tokens[idx].meta as
        | {
            task?: boolean;
            checked?: boolean;
            line?: number;
            mark?: TaskMark;
            private?: boolean;
            schedule?: Schedule | null;
            kind?: string;
            exts?: TaskExtensions;
            encRaw?: string;
            modsRaw?: string;
            fieldsRaw?: string;
            blockId?: string;
            cssId?: string;
            cssStyle?: string;
            number?: string;
            numberWidth?: number;
            fields?: TaskField[];
          }
        | undefined;
      let html = defaultOpen(tokens, idx, options, env, self);
      if (meta?.task) {
        const mark = meta.mark ?? "open";
        const sched = meta.schedule ? ` data-sched="${md.utils.escapeHtml(meta.schedule.raw)}"` : "";
        const priv = meta.private ? ` data-private="1"` : "";
        const extsAttr = meta.exts?.rawTokens.length
          ? ` data-exts="${md.utils.escapeHtml(meta.exts.rawTokens.join(" "))}"`
          : "";
        const encAttr = meta.encRaw ? ` data-enc="${md.utils.escapeHtml(meta.encRaw)}"` : "";
        const modsAttr = meta.modsRaw ? ` data-mods="${md.utils.escapeHtml(meta.modsRaw)}"` : "";
        const fieldsAttr = meta.fieldsRaw ? ` data-fields="${md.utils.escapeHtml(meta.fieldsRaw)}"` : "";
        const blockIdAttr = meta.blockId ? ` data-block-id="${md.utils.escapeHtml(meta.blockId)}"` : "";
        const idVal = meta.cssId || (meta.blockId ? `tmd-id-${meta.blockId}` : "");
        const idAttr = idVal ? ` id="${md.utils.escapeHtml(idVal)}"` : "";
        const styleAttr = meta.cssStyle
          ? ` style="${md.utils.escapeHtml(meta.cssStyle)}" data-css-style="${md.utils.escapeHtml(meta.cssStyle)}"`
          : "";
        html = html.replace(/ data-line="[^"]*"/, "").replace(
          "<li",
          () => `<li${config.draggableTasks ? ' draggable="true"' : ""} data-line="${meta.line}" data-mark="${mark}"${idAttr}${styleAttr}${priv}${sched}${extsAttr}${encAttr}${modsAttr}${fieldsAttr}${blockIdAttr}`,
        );
        html += `<span class="task-check task-${mark}" data-line="${meta.line}" data-mark="${mark}" contenteditable="false" aria-hidden="true">${markGlyph(mark)}</span>`;
        if (meta.number) {
          html += `<span class="task-num" contenteditable="false" style="--task-num-w: ${meta.numberWidth ?? meta.number.length}ch">${md.utils.escapeHtml(meta.number)}</span>`;
        }
        if (meta.schedule) {
          const s = meta.schedule;
          const settings = displaySettings(env);
          const lifeMode = normalizeLifecycleDisplay(settings.lifecycle_display);
          const scheduled = Boolean(
            s.startDate || s.startTime || s.scheduledDate || s.scheduledTime || s.endDate || s.endTime || s.recur,
          );
          const showPlan = lifeMode !== "none" && scheduled && (settings.schedule_display || "right") !== "hide";
          const showAuto = lifeMode === "all" || (lifeMode === "schedule" && scheduled);
          const showCompletion = lifeMode !== "none" && Boolean(s.completion);
          if (showPlan || (showAuto && (s.created || s.cancelled)) || showCompletion) {
            const cls = meta.kind ? ` sched-${meta.kind}` : "";
            const hasStart = Boolean(s.startDate || s.startTime);
            const dueDate = s.endDate || s.scheduledDate;
            const dueTime = s.endTime || s.scheduledTime;
            const hasEnd = Boolean(dueDate || dueTime);
            const parts: string[] = [];
            if (showAuto && s.created) {
              parts.push(`<span class="task-time-life" title="created">${md.utils.escapeHtml([s.created.date, s.created.time].filter(Boolean).join(" "))}</span>`);
            }
            if (showPlan) {
              if (s.recur) {
                parts.push(`<span class="task-time-recur" title="Repeats ${md.utils.escapeHtml(s.recur.label)}">↻ ${md.utils.escapeHtml(s.recur.label)}</span>`);
              }
              if ((s.scheduledDate || s.scheduledTime) && (s.endDate || s.endTime)) {
                parts.push(`<span class="task-time-life" title="scheduled">${md.utils.escapeHtml([s.scheduledDate, s.scheduledTime].filter(Boolean).join(" "))}</span>`);
              }
              if (hasStart) {
                parts.push(`<span class="task-time-sdate">${md.utils.escapeHtml(s.startDate)}</span>`);
                parts.push(`<span class="task-time-stime">${md.utils.escapeHtml(s.startTime)}</span>`);
                if (hasEnd) {
                  parts.push(`<span class="task-time-sep">..</span>`);
                }
              }
              if (hasEnd) {
                const endDate = settings.show_full_datetime ? dueDate : compactEndDate(s.startDate, dueDate);
                parts.push(`<span class="task-time-edate">${md.utils.escapeHtml(endDate)}</span>`);
                parts.push(`<span class="task-time-etime">${md.utils.escapeHtml(dueTime)}</span>`);
              }
            }
            if (showCompletion && s.completion) {
              parts.push(`<span class="task-time-life" title="completion">${md.utils.escapeHtml([s.completion.date, s.completion.time].filter(Boolean).join(" "))}</span>`);
            }
            if (showAuto && s.cancelled) {
              parts.push(`<span class="task-time-life" title="cancelled">${md.utils.escapeHtml([s.cancelled.date, s.cancelled.time].filter(Boolean).join(" "))}</span>`);
            }
            const recurAttr = s.recur ? ` data-recur="${md.utils.escapeHtml(s.recur.label)}"` : "";
            html += `<span class="task-time${cls}" data-line="${meta.line ?? ""}" data-sdate="${md.utils.escapeHtml(s.startDate)}" data-stime="${md.utils.escapeHtml(s.startTime)}" data-edate="${md.utils.escapeHtml(s.endDate || s.scheduledDate)}" data-etime="${md.utils.escapeHtml(s.endTime || s.scheduledTime)}"${recurAttr} contenteditable="false" role="button"><span class="task-time-icon" aria-hidden="true">${icons.clock}</span>${parts.join("")}</span>`;
          }
        }
        if (meta.private) {
          html += `<button type="button" class="task-lock" data-line="${meta.line ?? ""}" contenteditable="false" title="Private" aria-label="Private">${icons.lock}</button>`;
        }
        if (meta.exts && (meta.exts.rawTokens.length || (env?.metadata && (meta.exts.tags.length || meta.exts.assignees.length)))) {
          html += renderExtBadges(meta.exts, meta.line ?? 0);
        }
        if (env?.metadata && meta.fields?.length && !meta.encRaw) {
          const extra = meta.fields.filter((field) => !isDisplayedField(field));
          if (extra.length) {
            html += `<span class="task-exts tmd-task-fields" contenteditable="false">${extra
            .map((field) => `<span class="task-ext tmd-task-field"><span class="tmd-field-key">${md.utils.escapeHtml(field.key)}:</span> ${md.utils.escapeHtml(field.value)}</span>`)
            .join("")}</span>`;
          }
        }
        if (extensions.some((extension) => extension.renderTask)) {
          const task: TaskInfo = {
            line: meta.line ?? 0,
            mark,
            checked: Boolean(meta.checked),
            ...(meta.number ? { number: meta.number } : {}),
            private: Boolean(meta.private),
            schedule: meta.schedule ?? null,
            extensions: meta.exts ?? emptyTaskExtensions(),
            fields: meta.fields ?? [],
            blockId: meta.blockId ?? "",
          };
          for (const extension of extensions) {
            if (extension.renderTask) html = extension.renderTask(task, html);
          }
        }
      }
      return html;
    };

    const defaultClose =
      md.renderer.rules.list_item_close ||
      ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));

    md.renderer.rules.list_item_close = (tokens, idx, options, env, self) => {
      return defaultClose(tokens, idx, options, env, self);
    };
  }

  const MEDIA_TAG = /<(audio|video)\b([^>]*)>\s*<\/\1>/gi;

  function mediaAttr(attrs: string, name: string): string {
    const match = attrs.match(new RegExp(`${name}\\s*=\\s*"([^"]*)"`, "i"));
    return match?.[1] ?? "";
  }

  function mediaHtml(md: MarkdownIt, tagName: string, attrs: string): string {
    const tag = tagName.toLowerCase() as "audio" | "video";
    const src = md.utils.escapeHtml(mediaAttr(attrs, "src"));
    const width = mediaAttr(attrs, "width");
    const height = mediaAttr(attrs, "height");
    const size = [
      width ? ` width="${md.utils.escapeHtml(width)}"` : "",
      height ? ` height="${md.utils.escapeHtml(height)}"` : "",
    ].join("");
    return `<${tag} controls src="${src}"${size}></${tag}>`;
  }

  /** Capture a raw inline tag before markdown-it splits it into several tokens. */
  function rawTagRule(md: MarkdownIt, name: string, pattern: RegExp, accept: (match: RegExpExecArray) => boolean): void {
    md.inline.ruler.before("html_inline", name, (state, silent) => {
      if (state.src.charCodeAt(state.pos) !== 0x3c) return false;
      pattern.lastIndex = state.pos;
      const match = pattern.exec(state.src);
      if (!match || state.pos + match[0].length > state.posMax || !accept(match)) return false;
      if (!silent) {
        const token = state.push(name, "", 0);
        token.content = match[0];
        token.meta = { groups: [...match] };
      }
      state.pos += match[0].length;
      return true;
    });
  }

  function restoreImageAlt(children: Token[]): void {
    for (const child of children) {
      if (child.type !== "image" || !child.children) continue;
      for (const alt of child.children) {
        if (alt.type === "tmd_raw_media" || alt.type === "tmd_raw_img" || alt.type === "tmd_raw_math") {
          alt.type = "text";
          alt.content = alt.markup || alt.content;
          alt.meta = null;
        }
      }
      restoreImageAlt(child.children);
    }
  }

  const EXT_MARKER_RE = /<(?:u|span|img|audio|video|br)\b|\[\[|==|\^|~|\{/i;
  const EXT_DELIMITER_RE = /[<>\[\]=^~{}]/;

  /** Join escaped characters and entities with surrounding text so inline extensions can match across them. */
  function joinSpecialTextPlugin(md: MarkdownIt): void {
    md.core.ruler.after("inline", "tmd_join_special_text", (state) => {
      for (const token of state.tokens) {
        if (token.type !== "inline" || !token.children) continue;
        restoreImageAlt(token.children);
        const children = token.children;
        if (!children.some((child) => child.type === "text_special")) continue;
        const next: Token[] = [];
        for (let i = 0; i < children.length; ) {
          const isText = (t: Token) => t.type === "text" || t.type === "text_special";
          if (!isText(children[i])) {
            next.push(children[i]);
            i += 1;
            continue;
          }
          let end = i;
          while (end < children.length && isText(children[end])) end += 1;
          const run = children.slice(i, end);
          i = end;
          const specials = run.filter((t) => t.type === "text_special");
          const joined = run.map((t) => t.content).join("");
          if (
            specials.length &&
            run.length > 1 &&
            EXT_MARKER_RE.test(joined) &&
            !specials.some((t) => EXT_DELIMITER_RE.test(t.content))
          ) {
            const merged = new state.Token("text", "", 0);
            merged.content = joined;
            merged.level = run[0].level;
            next.push(merged);
          } else {
            next.push(...run);
          }
        }
        token.children = next;
      }
    });
  }

  function mediaPlugin(md: MarkdownIt): void {
    rawTagRule(md, "tmd_raw_media", /<(audio|video)\b([^<>]*)>\s*<\/\1>/iy, () => true);
    md.core.ruler.after("inline", "tmd_media_tags", (state) => {
      for (const token of state.tokens) {
        if (token.type !== "inline" || !token.children) {
          continue;
        }
        const next: Token[] = [];
        for (const child of token.children) {
          if (child.type === "tmd_raw_media") {
            const [, tag, attrs] = child.meta.groups as string[];
            const html = new state.Token("html_inline", "", 0);
            html.content = mediaHtml(md, tag, md.utils.unescapeAll(attrs || ""));
            html.level = child.level;
            next.push(html);
            continue;
          }
          if (child.type !== "text" || !/<(?:audio|video)\b/i.test(child.content)) {
            next.push(child);
            continue;
          }
          MEDIA_TAG.lastIndex = 0;
          let cursor = 0;
          let match: RegExpExecArray | null;
          let found = false;
          while ((match = MEDIA_TAG.exec(child.content))) {
            found = true;
            if (match.index > cursor) {
              const text = new state.Token("text", "", 0);
              text.content = child.content.slice(cursor, match.index);
              next.push(text);
            }
            const html = new state.Token("html_inline", "", 0);
            html.content = mediaHtml(md, match[1], match[2] || "");
            next.push(html);
            cursor = match.index + match[0].length;
          }
          if (!found) {
            next.push(child);
            continue;
          }
          if (cursor < child.content.length) {
            const text = new state.Token("text", "", 0);
            text.content = child.content.slice(cursor);
            next.push(text);
          }
        }
        token.children = next;
      }
    });
  }

  /**
   * Wrap inline content between an opening and closing delimiter that sit in
   * different text tokens at the same nesting level.
   */
  function wrapAcrossTokens(
    children: Token[],
    openRe: RegExp,
    closeRe: RegExp,
    makeText: (content: string, level: number) => Token,
    wrap: (open: RegExpExecArray) => [Token, Token] | null,
  ): Token[] {
    const out: Token[] = [];
    const queue = [...children];
    for (let i = 0; i < queue.length; i += 1) {
      const start = queue[i];
      if (start.type !== "text") {
        out.push(start);
        continue;
      }
      openRe.lastIndex = 0;
      const open = openRe.exec(start.content);
      if (!open) {
        out.push(start);
        continue;
      }
      const openEnd = open.index + open[0].length;
      closeRe.lastIndex = openEnd;
      const sameTokenClose = closeRe.exec(start.content);
      const pair = sameTokenClose ? null : wrap(open);
      let closeIdx = -1;
      let close: RegExpExecArray | null = null;
      if (pair) {
        let depth = 0;
        for (let j = i + 1; j < queue.length; j += 1) {
          const t = queue[j];
          let nesting = t.nesting;
          if (t.type === "html_inline") {
            if (/^<\/[a-z][^>]*>$/i.test(t.content)) nesting = -1;
            else if (/^<[a-z][^>]*>$/i.test(t.content) && !/^<(?:br|img|hr)\b|\/>$/i.test(t.content)) nesting = 1;
          }
          if (nesting === 1) depth += 1;
          else if (nesting === -1) {
            depth -= 1;
            if (depth < 0) break;
          } else if (depth === 0 && t.type === "text") {
            closeRe.lastIndex = 0;
            close = closeRe.exec(t.content);
            if (close) {
              closeIdx = j;
              break;
            }
          }
        }
      }
      if (!pair || !close || closeIdx < 0) {
        out.push(start);
        continue;
      }
      const end = queue[closeIdx];
      const before = start.content.slice(0, open.index);
      const head = start.content.slice(openEnd);
      const tail = end.content.slice(0, close.index);
      const after = end.content.slice(close.index + close[0].length);
      if (before) out.push(makeText(before, start.level));
      pair[0].level = start.level;
      pair[1].level = start.level;
      out.push(pair[0]);
      if (head) out.push(makeText(head, start.level));
      out.push(...queue.slice(i + 1, closeIdx));
      if (tail) out.push(makeText(tail, start.level));
      out.push(pair[1]);
      if (after) {
        queue[closeIdx] = makeText(after, start.level);
        i = closeIdx - 1;
      } else {
        i = closeIdx;
      }
    }
    return out;
  }

  function underlinePlugin(md: MarkdownIt): void {
    md.core.ruler.after("inline", "underline", (state) => {
      for (const token of state.tokens) {
        if (token.type !== "inline" || !token.children) {
          continue;
        }
        const next: typeof token.children = [];
        for (const child of token.children) {
          if (child.type !== "text" || !child.content.includes("<u>")) {
            next.push(child);
            continue;
          }
          const pattern = /<u>([\s\S]*?)<\/u>/gi;
          let cursor = 0;
          let match = pattern.exec(child.content);
          while (match) {
            if (match.index > cursor) {
              const text = new state.Token("text", "", 0);
              text.content = child.content.slice(cursor, match.index);
              next.push(text);
            }
            const open = new state.Token("html_inline", "", 0);
            open.content = "<u>";
            next.push(open);
            const inner = new state.Token("text", "", 0);
            inner.content = match[1];
            next.push(inner);
            const close = new state.Token("html_inline", "", 0);
            close.content = "</u>";
            next.push(close);
            cursor = match.index + match[0].length;
            match = pattern.exec(child.content);
          }
          if (cursor < child.content.length) {
            const text = new state.Token("text", "", 0);
            text.content = child.content.slice(cursor);
            next.push(text);
          }
        }
        token.children = next.some((child) => child.type === "text" && child.content.includes("<u>"))
          ? wrapAcrossTokens(
              next,
              /<u>/g,
              /<\/u>/gi,
              (content, level) => Object.assign(new state.Token("text", "", 0), { content, level }),
              () => [
                Object.assign(new state.Token("html_inline", "", 0), { content: "<u>" }),
                Object.assign(new state.Token("html_inline", "", 0), { content: "</u>" }),
              ],
            )
          : next;
      }
    });
  }

  const IMG_ATTR_HEAD_RE = /^\{\s*([^{}]+?)\s*\}/;
  const SAFE_CSS_DIM_RE = /^\d+(?:\.\d+)?(?:px|%|em|rem|vw|vh|ch|cm|mm|in|pt)?$/i;

  const ICON_CLASS_RE = /(?:^|\s)icon(?:\s|$)/;
  const NO_ICON_CLASS_RE = /(?:^|\s)no-icon(?:\s|$)/;
  const STYLE_DIM_RE = /(?:^|;)\s*(?:width|height)\s*:/i;

  function stripStyleWidthHeight(style: string): string {
    return style
      .split(";")
      .map((p) => p.trim())
      .filter((p) => {
        if (!p) return false;
        const idx = p.indexOf(":");
        if (idx < 0) return false;
        const prop = p.slice(0, idx).trim().toLowerCase();
        return prop !== "width" && prop !== "height";
      })
      .join(";");
  }

  function tokenHasExplicitImgSize(img: Token): boolean {
    if (
      img.attrGet("width") ||
      img.attrGet("height") ||
      img.attrGet("data-img-w") ||
      img.attrGet("data-img-h")
    ) {
      return true;
    }
    const style = img.attrGet("style") || "";
    return STYLE_DIM_RE.test(style);
  }

  function clearTokenExplicitImgSize(img: Token): void {
    if (img.attrs) {
      img.attrs = img.attrs.filter(
        ([k]) => k !== "width" && k !== "height" && k !== "data-img-w" && k !== "data-img-h",
      );
    }
    const style = img.attrGet("style") || "";
    if (style) {
      const cleaned = stripStyleWidthHeight(style);
      if (cleaned) img.attrSet("style", cleaned);
      else if (img.attrs) img.attrs = img.attrs.filter(([k]) => k !== "style");
    }
  }

  function imagePlugin(md: MarkdownIt): void {
    md.core.ruler.after("html_img", "tmd_image_attrs", (state) => {
      for (let ti = 0; ti < state.tokens.length; ti += 1) {
        const token = state.tokens[ti];
        if (token.type !== "inline" || !token.children) continue;
        const children = token.children;
        for (let i = 0; i < children.length; i += 1) {
          const img = children[i];
          if (img.type !== "image") continue;

          let widthRaw = "";
          let heightRaw = "";
          const classes: string[] = [];
          let id = "";
          const extraAttrs: Record<string, string> = {};

          // Attached `{width=... height=...}` / `{.rounded}` immediately following `![alt](src)` or `<img ...>`
          const nextTok = children[i + 1];
          if (nextTok && nextTok.type === "text" && nextTok.content) {
            let rest = nextTok.content;
            while (true) {
              const bm = rest.match(IMG_ATTR_HEAD_RE);
              if (!bm) break;
              const parsed = parseCssModifierBody(bm[1]);
              if (!parsed) break;
              for (const c of parsed.classes) {
                if (!classes.includes(c)) classes.push(c);
              }
              if (parsed.id) id = parsed.id;
              for (const [k, v] of Object.entries(parsed.attrs)) {
                if (k === "width") widthRaw = v;
                else if (k === "height") heightRaw = v;
                else extraAttrs[k] = v;
              }
              rest = rest.slice(bm[0].length);
            }
            nextTok.content = rest;
          }

          // Apply attributes to the `<img>` token
          const styles: string[] = [];
          if (widthRaw && SAFE_CSS_DIM_RE.test(widthRaw)) {
            if (/^\d+$/.test(widthRaw)) {
              img.attrSet("width", widthRaw);
              styles.push(`width:${widthRaw}px`);
            } else {
              styles.push(`width:${widthRaw}`);
              img.attrSet("data-img-w", widthRaw);
            }
          }
          if (heightRaw && SAFE_CSS_DIM_RE.test(heightRaw)) {
            if (/^\d+$/.test(heightRaw)) {
              img.attrSet("height", heightRaw);
              styles.push(`height:${heightRaw}px`);
            } else {
              styles.push(`height:${heightRaw}`);
              img.attrSet("data-img-h", heightRaw);
            }
          }
          const existingClasses = (img.attrGet("data-img-classes") || "").split(/\s+/).filter(Boolean);
          for (const c of classes) {
            img.attrJoin("class", c);
            if (!existingClasses.includes(c)) existingClasses.push(c);
          }
          if (existingClasses.length) {
            img.attrSet("data-img-classes", existingClasses.join(" "));
          }
          if (id) {
            img.attrSet("id", id);
            img.attrSet("data-img-id", id);
          }
          const extraStyle = buildSafeCssStyleFromAttrs(extraAttrs);
          if (extraStyle) styles.push(extraStyle);
          if (Object.keys(extraAttrs).length) {
            let mergedAttrs: Record<string, string> = {};
            const prevAttrs = img.attrGet("data-img-attrs");
            if (prevAttrs) {
              try {
                mergedAttrs = JSON.parse(prevAttrs) as Record<string, string>;
              } catch {
                mergedAttrs = {};
              }
            }
            img.attrSet("data-img-attrs", JSON.stringify({ ...mergedAttrs, ...extraAttrs }));
          }
          if (styles.length) {
            const prev = img.attrGet("style") || "";
            img.attrSet("style", prev ? `${prev};${styles.join(";")}` : styles.join(";"));
          }
        }

        // Classify heading images as auto-sized section icons vs normal images:
        // - Explicit `.icon` -> always auto-sized icon
        // - Explicit `.no-icon`, or explicit width/height -> normal image (not icon)
        // - Leading image before heading text with no explicit size/no-icon -> default auto-sized section icon
        if (ti > 0 && state.tokens[ti - 1]?.type === "heading_open" && children.length > 0) {
          let firstNonWs = -1;
          for (let ci = 0; ci < children.length; ci += 1) {
            const c = children[ci];
            if (c.type === "text" && !c.content.trim()) continue;
            firstNonWs = ci;
            break;
          }
          const hasAfterText =
            firstNonWs >= 0 &&
            children.slice(firstNonWs + 1).some((c) => c.type !== "text" || c.content.trim().length > 0);

          for (let ci = 0; ci < children.length; ci += 1) {
            const img = children[ci];
            if (img.type !== "image") continue;
            const cls = img.attrGet("class") || "";
            const explicitIcon = ICON_CLASS_RE.test(cls);
            const explicitNoIcon = NO_ICON_CLASS_RE.test(cls);
            const isLeading = ci === firstNonWs && hasAfterText;

            if (explicitIcon) {
              clearTokenExplicitImgSize(img);
              if (!/(?:^|\s)section-icon(?:\s|$)/.test(cls)) {
                img.attrJoin("class", "section-icon");
              }
              if (!isLeading) {
                img.attrJoin("class", "section-icon-inline");
              }
            } else if (isLeading && !explicitNoIcon && !tokenHasExplicitImgSize(img)) {
              img.attrJoin("class", "section-icon");
            }
          }
        }
      }
    });
  }

  const SAFE_CSS_COLOR = /^(?:#[0-9a-f]{3,8}|(?:rgb|hsl)a?\([\d\s.,%/+-]+\)|[a-z]{3,24})$/i;

  function sanitizeColorStyle(raw: string): string {
    const out: string[] = [];
    for (const part of raw.split(";")) {
      const idx = part.indexOf(":");
      if (idx < 0) continue;
      const prop = part.slice(0, idx).trim().toLowerCase();
      const val = part.slice(idx + 1).trim();
      if ((prop === "color" || prop === "background-color") && SAFE_CSS_COLOR.test(val)) {
        out.push(`${prop}:${val} !important`);
      }
    }
    return out.join(";");
  }

  function colorSpanPlugin(md: MarkdownIt): void {
    md.core.ruler.after("underline", "color_span", (state) => {
      for (const token of state.tokens) {
        if (token.type !== "inline" || !token.children) continue;
        const next: typeof token.children = [];
        for (const child of token.children) {
          if (child.type !== "text" || !child.content.includes("<span")) {
            next.push(child);
            continue;
          }
          const pattern = /<span\s+style=["'“”]([^"'“”]+)["'“”]\s*>([\s\S]*?)<\/span>/gi;
          let cursor = 0;
          let match: RegExpExecArray | null;
          while ((match = pattern.exec(child.content))) {
            const safeStyle = sanitizeColorStyle(match[1]);
            if (!safeStyle) continue;
            if (match.index > cursor) {
              const t = new state.Token("text", "", 0);
              t.content = child.content.slice(cursor, match.index);
              next.push(t);
            }
            const open = new state.Token("color_span_open", "span", 1);
            open.attrSet("class", "tmd-color");
            open.attrSet("style", safeStyle);
            const inner = new state.Token("text", "", 0);
            inner.content = match[2];
            const close = new state.Token("color_span_close", "span", -1);
            next.push(open, inner, close);
            cursor = match.index + match[0].length;
          }
          if (cursor < child.content.length) {
            const tail = new state.Token("text", "", 0);
            tail.content = child.content.slice(cursor);
            next.push(tail);
          }
        }
        token.children = next.some((child) => child.type === "text" && child.content.includes("<span"))
          ? wrapAcrossTokens(
              next,
              /<span\s+style=["'“”]([^"'“”]+)["'“”]\s*>/gi,
              /<\/span>/gi,
              (content, level) => Object.assign(new state.Token("text", "", 0), { content, level }),
              (match) => {
                const safeStyle = sanitizeColorStyle(match[1]);
                if (!safeStyle) return null;
                const open = new state.Token("color_span_open", "span", 1);
                open.attrSet("class", "tmd-color");
                open.attrSet("style", safeStyle);
                return [open, new state.Token("color_span_close", "span", -1)];
              },
            )
          : next;
      }
    });
  }

  const SAFE_IMG_STYLE_PROPS = new Set([
    "width",
    "height",
    "max-width",
    "max-height",
    "vertical-align",
    "border-radius",
    "margin",
    "margin-left",
    "margin-right",
    "margin-top",
    "margin-bottom",
    "object-fit",
  ]);

  function sanitizeImgStyle(raw: string): string {
    const out: string[] = [];
    for (const part of raw.split(";")) {
      const idx = part.indexOf(":");
      if (idx < 0) continue;
      const prop = part.slice(0, idx).trim().toLowerCase();
      const val = part.slice(idx + 1).trim();
      if (!SAFE_IMG_STYLE_PROPS.has(prop)) continue;
      if (/url\s*\(|expression\s*\(|javascript:/i.test(val)) continue;
      out.push(`${prop}:${val}`);
    }
    return out.join(";");
  }

  function parseHtmlImgAttrs(attrStr: string): Record<string, string> {
    const attrs: Record<string, string> = {};
    const re = /([a-zA-Z_:][a-zA-Z0-9_.:-]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g;
    let m: RegExpExecArray | null;
    while ((m = re.exec(attrStr))) {
      const k = m[1].toLowerCase();
      const v = m[2] ?? m[3] ?? m[4] ?? "";
      attrs[k] = v;
    }
    return attrs;
  }

  function htmlImgPlugin(md: MarkdownIt): void {
    const rawImgAttrs = (attrStr: string): Record<string, string> => {
      const attrs = parseHtmlImgAttrs(attrStr);
      for (const key of Object.keys(attrs)) attrs[key] = md.utils.unescapeAll(attrs[key]);
      return attrs;
    };
    rawTagRule(md, "tmd_raw_img", /<img\s+([^<>]*?)\s*\/?>/iy, (match) => {
      const src = (rawImgAttrs(match[1]).src || "").trim();
      return Boolean(src) && !/^(?:javascript|vbscript):/i.test(src);
    });
    md.core.ruler.after("color_span", "html_img", (state) => {
      for (let ti = 0; ti < state.tokens.length; ti += 1) {
        const token = state.tokens[ti];
        if (token.type !== "inline" || !token.children) continue;
        const next: typeof token.children = [];
        for (const original of token.children) {
          const raw = original.type === "tmd_raw_img";
          const child = raw
            ? Object.assign(new state.Token("text", "", 0), { content: original.content })
            : original;
          if (child.type !== "text" || !/<img\b/i.test(child.content)) {
            next.push(child);
            continue;
          }
          const pattern = /<img\s+([^>]*?)\s*\/?>/gi;
          let cursor = 0;
          let match: RegExpExecArray | null;
          while ((match = pattern.exec(child.content))) {
            const attrs = raw ? rawImgAttrs(match[1]) : parseHtmlImgAttrs(match[1]);
            const src = (attrs.src || "").trim();
            if (!src || /^(?:javascript|vbscript):/i.test(src)) continue;
            if (match.index > cursor) {
              const t = new state.Token("text", "", 0);
              t.content = child.content.slice(cursor, match.index);
              next.push(t);
            }
            const img = new state.Token("image", "img", 0);
            img.attrSet("src", src);
            const alt = attrs.alt ?? "";
            img.attrSet("alt", alt);
            const altTok = new state.Token("text", "", 0);
            altTok.content = alt;
            img.children = [altTok];
            if (attrs.title) img.attrSet("title", attrs.title);
            const styles: string[] = [];
            if (attrs.width && SAFE_CSS_DIM_RE.test(attrs.width)) {
              if (/^\d+$/.test(attrs.width)) {
                img.attrSet("width", attrs.width);
                styles.push(`width:${attrs.width}px`);
              } else {
                styles.push(`width:${attrs.width}`);
                img.attrSet("data-img-w", attrs.width);
              }
            }
            if (attrs.height && SAFE_CSS_DIM_RE.test(attrs.height)) {
              if (/^\d+$/.test(attrs.height)) {
                img.attrSet("height", attrs.height);
                styles.push(`height:${attrs.height}px`);
              } else {
                styles.push(`height:${attrs.height}`);
                img.attrSet("data-img-h", attrs.height);
              }
            }
            if (attrs.class) {
              const clsList = attrs.class.split(/\s+/).filter(Boolean);
              for (const c of clsList) img.attrJoin("class", c);
              if (clsList.length) img.attrSet("data-img-classes", clsList.join(" "));
            }
            if (attrs.id) {
              img.attrSet("id", attrs.id);
              img.attrSet("data-img-id", attrs.id);
            }
            if (attrs.style) {
              const safe = sanitizeImgStyle(attrs.style);
              if (safe) styles.push(safe);
            }
            if (styles.length) {
              img.attrSet("style", styles.join(";"));
            }
            next.push(img);
            cursor = match.index + match[0].length;
          }
          if (cursor < child.content.length) {
            const tail = new state.Token("text", "", 0);
            tail.content = child.content.slice(cursor);
            next.push(tail);
          }
        }
        token.children = next;
      }
    });
  }

  function wikiLinkPlugin(md: MarkdownIt): void {
    md.core.ruler.after("inline", "tmd_wiki_links", (state) => {
      for (const token of state.tokens) {
        if (token.type !== "inline" || !token.children) continue;
        const next: Token[] = [];
        for (const child of token.children) {
          if (child.type !== "text" || !child.content.includes("[[")) {
            next.push(child);
            continue;
          }
          const re = /\[\[([^\[\]\n]+?)\]\]/g;
          let cursor = 0;
          let m: RegExpExecArray | null;
          while ((m = re.exec(child.content))) {
            if (m.index > cursor) {
              const t = new state.Token("text", "", 0);
              t.content = child.content.slice(cursor, m.index);
              next.push(t);
            }
            const raw = m[1].trim();
            const pipe = raw.indexOf("|");
            const targetPart = (pipe >= 0 ? raw.slice(0, pipe).replace(/\\$/, "") : raw).trim();
            const labelPart = (pipe >= 0 ? raw.slice(pipe + 1) : targetPart).trim();
            const hash = targetPart.indexOf("#");
            const filePart = (hash >= 0 ? targetPart.slice(0, hash) : targetPart).trim();
            const fragPart = (hash >= 0 ? targetPart.slice(hash + 1) : "").trim();
            const html = new state.Token("html_inline", "", 0);
            const fragAttr = fragPart ? ` data-wiki-frag="${md.utils.escapeHtml(fragPart)}"` : "";
            const rawAttr = ` data-wiki-raw="${md.utils.escapeHtml(raw)}"`;
            html.content = `<a class="wiki-link" href="#" data-wiki="${md.utils.escapeHtml(filePart)}"${fragAttr}${rawAttr}>${md.utils.escapeHtml(labelPart || targetPart)}</a>`;
            next.push(html);
            cursor = m.index + m[0].length;
          }
          if (cursor < child.content.length) {
            const tail = new state.Token("text", "", 0);
            tail.content = child.content.slice(cursor);
            next.push(tail);
          }
        }
        token.children = next;
      }
    });
  }

  function mathPlugin(md: MarkdownIt): void {
    // Display math blocks $$...$$
    md.block.ruler.before("fence", "tmd_math_block", (state, startLine, endLine, silent) => {
      const startPos = state.bMarks[startLine] + state.tShift[startLine];
      const maxPos = state.eMarks[startLine];
      const first = state.src.slice(startPos, maxPos).trim();
      if (!first.startsWith("$$")) return false;
      if (silent) return true;

      let body = "";
      let nextLine = startLine + 1;
      if (first.length > 2 && first.endsWith("$$")) {
        body = first.slice(2, -2).trim();
      } else {
        const lines: string[] = [];
        const rest = first.slice(2).trim();
        if (rest) lines.push(rest);
        let found = false;
        for (; nextLine < endLine; nextLine += 1) {
          const pos = state.bMarks[nextLine] + state.tShift[nextLine];
          const max = state.eMarks[nextLine];
          const ln = state.src.slice(pos, max);
          const trimmed = ln.trim();
          if (trimmed.endsWith("$$")) {
            const before = trimmed.slice(0, -2).trim();
            if (before) lines.push(before);
            nextLine += 1;
            found = true;
            break;
          }
          lines.push(ln);
        }
        if (!found) return false;
        body = lines.join("\n").trim();
      }
      const token = state.push("tmd_math_block", "div", 0);
      token.block = true;
      token.content = body;
      token.map = [startLine, nextLine];
      state.line = nextLine;
      return true;
    });

    md.renderer.rules.tmd_math_block = (tokens, idx, _options, env) => {
      const prefs: PreviewRenderPrefs = env?.prefs ?? {};
      env._eqNum = (env._eqNum ?? 0) + 1;
      return renderMathHtml(tokens[idx].content, true, {
        lineBreak: prefs.mathLineBreak !== false,
        physics: Boolean(prefs.mathPhysics),
        autoNumber: Boolean(prefs.mathAutoNumber),
        eqNum: env._eqNum,
      });
    };

    // Inline math $...$ is read from the raw source so TeX escapes and
    // underscores are not consumed by other Markdown rules.
    md.inline.ruler.after("escape", "tmd_math_inline", (state, silent) => {
      const start = state.pos;
      const src = state.src;
      if (src.charCodeAt(start) !== 0x24) return false;
      const prefs: PreviewRenderPrefs = state.env?.prefs ?? {};
      if (prefs.inlineMath === false) return false;
      const max = state.posMax;
      if (start + 2 >= max || /\s/.test(src[start + 1])) return false;
      let end = start + 1;
      while (end < max) {
        const ch = src.charCodeAt(end);
        if (ch === 0x24 || ch === 0x0a) break;
        end += 1;
      }
      if (end >= max || src.charCodeAt(end) !== 0x24 || end === start + 1 || /\s/.test(src[end - 1])) {
        return false;
      }
      if (!silent) {
        const token = state.push("tmd_raw_math", "", 0);
        token.content = src.slice(start + 1, end);
        token.markup = src.slice(start, end + 1);
      }
      state.pos = end + 1;
      return true;
    });

    md.core.ruler.after("tmd_wiki_links", "tmd_math_inline", (state) => {
      const prefs: PreviewRenderPrefs = state.env?.prefs ?? {};
      if (prefs.inlineMath === false) return;
      for (const token of state.tokens) {
        if (token.type !== "inline" || !token.children) continue;
        for (const child of token.children) {
          if (child.type !== "tmd_raw_math") continue;
          child.content = renderMathHtml(child.content, false, {
            lineBreak: prefs.mathLineBreak !== false,
            physics: Boolean(prefs.mathPhysics),
            autoNumber: false,
          });
          child.type = "html_inline";
          child.markup = "";
        }
      }
    });
  }

  function inlineExtPlugin(md: MarkdownIt): void {
    md.core.ruler.after("tmd_math_inline", "tmd_inline_ext", (state) => {
      const prefs: PreviewRenderPrefs = state.env?.prefs ?? {};
      const allowHighlight = prefs.highlight !== false;
      const allowSup = prefs.superscript !== false;
      const allowSub = prefs.subscript !== false;
      if (!allowHighlight && !allowSup && !allowSub) return;

      const applyPattern = (tokens: Token[], re: RegExp, tag: string): Token[] => {
        const next: Token[] = [];
        for (const child of tokens) {
          if (child.type !== "text") {
            next.push(child);
            continue;
          }
          re.lastIndex = 0;
          let cursor = 0;
          let m: RegExpExecArray | null;
          let hit = false;
          while ((m = re.exec(child.content))) {
            hit = true;
            if (m.index > cursor) {
              const t = new state.Token("text", "", 0);
              t.content = child.content.slice(cursor, m.index);
              next.push(t);
            }
            const open = new state.Token("html_inline", "", 0);
            open.content = `<${tag}>`;
            const inner = new state.Token("text", "", 0);
            inner.content = m[1];
            const close = new state.Token("html_inline", "", 0);
            close.content = `</${tag}>`;
            next.push(open, inner, close);
            cursor = m.index + m[0].length;
          }
          if (!hit) {
            next.push(child);
          } else if (cursor < child.content.length) {
            const tail = new state.Token("text", "", 0);
            tail.content = child.content.slice(cursor);
            next.push(tail);
          }
        }
        return next;
      };

      for (const token of state.tokens) {
        if (token.type !== "inline" || !token.children) continue;
        let children = token.children;
        if (allowHighlight) {
          children = applyPattern(children, /==([^\s=][^=\n]*?[^\s=]|[^\s=])==/g, "mark");
        }
        if (allowSup) {
          children = applyPattern(children, /\^([^\s^][^\^\n]*?)\^/g, "sup");
        }
        if (allowSub) {
          children = applyPattern(children, /(?<!~)~(?!~)([^\s~][^~\n]*?)(?<!~)~(?!~)/g, "sub");
        }
        token.children = children;
      }
    });
  }

  function smartPunctPlugin(md: MarkdownIt): void {
    md.core.ruler.after("tmd_inline_ext", "tmd_smart_punct", (state) => {
      const prefs: PreviewRenderPrefs = state.env?.prefs ?? {};
      const quotes = Boolean(prefs.smartQuotes);
      const dashes = Boolean(prefs.smartDashes);
      if (!quotes && !dashes) return;
      for (const token of state.tokens) {
        if (token.type !== "inline" || !token.children) continue;
        for (const child of token.children) {
          if (child.type !== "text") continue;
          let text = child.content;
          if (dashes) {
            text = text.replace(/---/g, "—").replace(/--/g, "–").replace(/\.\.\./g, "…");
          }
          if (quotes) {
            text = text
              .replace(/(^|[\s(\[{])"/g, "$1“")
              .replace(/"/g, "”")
              .replace(/(^|[\s(\[{])'/g, "$1‘")
              .replace(/'/g, "’");
          }
          child.content = text;
        }
      }
    });
  }

  function whitespacePlugin(md: MarkdownIt): void {
    md.core.ruler.after("tmd_smart_punct", "tmd_preserve_ws", (state) => {
      const prefs: PreviewRenderPrefs = state.env?.prefs ?? {};
      for (const token of state.tokens) {
        if (token.type !== "inline" || !token.children) continue;
        const next: Token[] = [];
        for (const child of token.children) {
          if (child.type !== "text") {
            next.push(child);
            continue;
          }
          let content = child.content;
          if (prefs.preserveWhitespace && / {2,}/.test(content)) {
            content = content.replace(/ {2,}/g, (m) => " " + "\u00a0".repeat(m.length - 1));
          }
          if (/<br\s*\/?>/i.test(content)) {
            const parts = content.split(/<br\s*\/?>/i);
            parts.forEach((part, idx) => {
              if (part) {
                const t = new state.Token("text", "", 0);
                t.content = part;
                next.push(t);
              }
              if (idx < parts.length - 1) {
                const br = new state.Token("hardbreak", "br", 0);
                next.push(br);
              }
            });
          } else {
            child.content = content;
            next.push(child);
          }
        }
        token.children = next;
      }
    });

    md.renderer.rules.hardbreak = () => '<span class="br-vis" aria-hidden="true" contenteditable="false">↵</span><br>\n';
  }

  function fencePlugin(md: MarkdownIt): void {
    const defaultFence =
      md.renderer.rules.fence ||
      ((tokens, idx, options, _env, self) => self.renderToken(tokens, idx, options));
    md.renderer.rules.fence = (tokens, idx, options, env, self) => {
      const token = tokens[idx];
      const prefs: PreviewRenderPrefs = env?.prefs ?? {};
      const lang = (token.info || "").trim().split(/\s+/)[0] || "";
      for (let i = extensions.length - 1; i >= 0; i -= 1) {
        const custom = extensions[i].renderCodeBlock?.({ language: lang, content: token.content, token });
        if (custom !== undefined) return custom;
      }
      const lineAttr = token.attrGet("data-line") ? ` data-line="${token.attrGet("data-line")}"` : "";
      const endAttr = token.attrGet("data-line-end") ? ` data-line-end="${token.attrGet("data-line-end")}"` : "";
      if (prefs.diagrams !== false && lang && isDiagramLang(lang)) {
        return renderDiagramHtml(lang, token.content, `${lineAttr}${endAttr}`);
      }
      const lineNumbers = Boolean(prefs.codeLineNumbers);
      const autoWrap = Boolean(prefs.codeAutoWrap);
      if (!lineNumbers && !autoWrap) {
        return defaultFence(tokens, idx, options, env, self);
      }
      const classes: string[] = [];
      if (lineNumbers) classes.push("code-numbered");
      if (autoWrap) classes.push("code-wrap");
      const langClass = lang ? ` class="language-${md.utils.escapeHtml(lang)}"` : "";
      if (lineNumbers) {
        const lines = token.content.replace(/\n$/, "").split("\n");
        const inner = lines.map((l) => `<span class="code-line">${md.utils.escapeHtml(l)}</span>`).join("\n");
        return `<pre class="${classes.join(" ")}"${lineAttr}${endAttr}><code${langClass}>${inner}</code></pre>\n`;
      }
      return `<pre class="${classes.join(" ")}"${lineAttr}${endAttr}><code${langClass}>${md.utils.escapeHtml(token.content)}</code></pre>\n`;
    };
  }

  function blockClassPlugin(md: MarkdownIt): void {
    const TRAIL_CLASS_RE = /\s*\{([^}]+)\}\s*$/;
    md.core.ruler.after("tmd_image_attrs", "tmd_block_classes", (state) => {
      for (let i = 0; i < state.tokens.length; i += 1) {
        const tok = state.tokens[i];
        if (tok.type !== "inline" || !tok.children || tok.children.length === 0) continue;
        // Find last non-empty text child
        let lastIdx = tok.children.length - 1;
        while (lastIdx >= 0 && tok.children[lastIdx].type === "softbreak") lastIdx -= 1;
        if (lastIdx < 0) continue;
        const last = tok.children[lastIdx];
        if (last.type !== "text") continue;
        // Find enclosing block open token (paragraph_open, heading_open, or blockquote_open)
        const openTok = i > 0 ? state.tokens[i - 1] : null;
        if (!openTok || !openTok.type.endsWith("_open")) continue;
        // Don't hijack task list item modifiers (handled by task-syntax)
        if (openTok.type === "paragraph_open" && i >= 2 && state.tokens[i - 2]?.type === "list_item_open") {
          continue;
        }
        const targets = [openTok];
        if (openTok.type === "paragraph_open" && i >= 2 && state.tokens[i - 2]?.type === "blockquote_open") {
          targets.push(state.tokens[i - 2]);
        }
        let consumed = false;
        while (true) {
          const m = last.content.match(TRAIL_CLASS_RE);
          if (!m) break;
          const parsed = parseCssModifierBody(m[1]);
          if (!parsed || (!parsed.classes.length && !parsed.id && !Object.keys(parsed.attrs).length)) {
            break;
          }
          last.content = last.content.slice(0, last.content.length - m[0].length);
          consumed = true;
          for (const target of targets) {
            for (const cls of parsed.classes) {
              target.attrJoin("class", cls);
            }
            if (parsed.id) target.attrSet("id", parsed.id);
            const prioRaw = parsed.attrs.priority || "";
            if (/^[1-5]$/.test(prioRaw)) {
              target.attrSet("data-priority", prioRaw);
            }
          }
        }
        if (!consumed) continue;
      }
    });
  }

  function blockPriorityPlugin(md: MarkdownIt): void {
    md.core.ruler.after("tmd_block_classes", "tmd_block_priority", (state) => {
      for (let i = 0; i < state.tokens.length; i += 1) {
        const tok = state.tokens[i];
        if (tok.type !== "inline" || !tok.children) continue;
        const openTok = i > 0 ? state.tokens[i - 1] : null;
        const prio = openTok?.attrGet("data-priority");
        if (!prio || !/^[1-5]$/.test(prio)) continue;
        const html = new state.Token("html_inline", "", 0);
        html.content = ` ${renderPriorityBadge(Number(prio))}`;
        tok.children.push(html);
      }
    });
  }

  const md = new MarkdownIt({
    html: false,
    linkify: true,
    breaks: false,
  })
    .use(taskPlugin)
    .use(mediaPlugin)
    .use(underlinePlugin)
    .use(colorSpanPlugin)
    .use(htmlImgPlugin)
    .use(wikiLinkPlugin)
    .use(mathPlugin)
    .use(inlineExtPlugin)
    .use(smartPunctPlugin)
    .use(whitespacePlugin)
    .use(fencePlugin)
    .use(imagePlugin)
    .use(blockClassPlugin)
    .use(blockPriorityPlugin)
    .use(joinSpecialTextPlugin);

  md.core.ruler.push("tmd_webview_numbering", (state) => {
    if (state.env?.taskNumbering) numberTasks(state.tokens);
  });

  md.core.ruler.push("tmd_webview_metadata", (state) => {
    if (state.env?.metadata && state.env?.ext !== false) {
      addDocumentMetadata(md, state.tokens, (type) => new state.Token(type, "", 0));
    }
  });

  md.core.ruler.push("tmd_webview_tokens", (state) => {
    for (const extension of extensions) {
      extension.transformTokens?.(state.tokens, state.env?.context ?? { source: state.src, options: {} });
    }
  });

  for (const extension of extensions) extension.setup?.(md);

  function normalizeOrderedSublists(source: string): string {
    const lines = source.split("\n");
    const stack: { rawIndent: number; targetIndent: number; markerWidth: number }[] = [];
    const trackFence = createFenceTracker();
    let changed = false;
    for (let i = 0; i < lines.length; i += 1) {
      const line = lines[i];
      if (trackFence(line) !== "outside") continue;
      if (!line.trim()) {
        continue;
      }
      const m = line.match(/^([ \t]*)((?:\d+[.)]|[-+*])[ \t]+)(.*)$/);
      if (!m) {
        let lead = 0;
        for (const ch of line) {
          if (ch === " ") lead += 1;
          else if (ch === "\t") lead += 4;
          else break;
        }
        while (stack.length > 0 && lead <= stack[stack.length - 1].rawIndent) {
          stack.pop();
        }
        continue;
      }
      let rawIndent = 0;
      for (const ch of m[1]) rawIndent += ch === "\t" ? 4 : 1;
      while (stack.length > 0 && rawIndent <= stack[stack.length - 1].rawIndent) {
        stack.pop();
      }
      const parent = stack[stack.length - 1];
      let targetIndent = rawIndent;
      if (parent) {
        const minChild = parent.targetIndent + parent.markerWidth;
        if (targetIndent < minChild) {
          const extra = minChild - targetIndent;
          lines[i] = " ".repeat(extra) + line;
          targetIndent = minChild;
          changed = true;
        }
      }
      stack.push({ rawIndent, targetIndent, markerWidth: m[2].length });
    }
    return changed ? lines.join("\n") : source;
  }

  function displaySettings(env: any): DisplaySettings {
    const settings: DisplaySettings = { lifecycle_display: "schedule", schedule_display: "right" };
    for (const extension of extensions) Object.assign(settings, extension.getDisplaySettings?.());
    if (config.display) Object.assign(settings, config.display);
    if (env?.display) Object.assign(settings, env.display);
    return settings;
  }

  function resolveOptions(options: RenderOptions): RenderOptions {
    const result: RenderOptions = { ...defaults, ...options };
    result.prefs = { ...defaults.prefs, ...options.prefs };
    return result;
  }

  function renderDocument(document: WebviewDocument, options: RenderOptions = {}): string {
    const resolved = resolveOptions(options);
    const original = typeof document === "string" ? document : document.source;
    const context: RenderContext = { source: original, options: resolved };
    let source = original;
    for (const extension of extensions) {
      if (extension.transformSource) source = extension.transformSource(source, context);
    }
    if (!source.trim()) return "";
    const prefs = resolved.prefs ?? {};
    const ext = resolved.tmd !== false;
    md.set({ breaks: Boolean(prefs.preserveWhitespace) });

    const lineOffset = (resolved.startLine ?? 1) - 1;
    let metadataHtml = "";
    let input = source;
    if (resolved.metadata && ext) {
      const front = extractFrontMatter(source, lineOffset);
      if (front) {
        input = front.remaining;
        metadataHtml = front.html;
      }
    }
    const env = {
      ext,
      prefs,
      _eqNum: 0,
      taskNumbering: Boolean(resolved.taskNumbering),
      metadata: Boolean(resolved.metadata && ext),
      display: resolved.display,
      lineOffset,
      context,
    };
    let html = metadataHtml + md.render(stripHtmlComments(normalizeOrderedSublists(input)), env);
    for (const extension of extensions) {
      if (extension.transformHtml) html = extension.transformHtml(html, context);
    }
    return html;
  }

  function renderPreview(source: string, ext = true, prefs: PreviewRenderPrefs = {}): string {
    return renderDocument(source, { tmd: ext, prefs });
  }

  function renderPreviewBlock(
    blockRaw: string,
    startLine: number,
    ext = true,
    prefs: PreviewRenderPrefs = {},
  ): string {
    return renderDocument(blockRaw, { tmd: ext, prefs, startLine });
  }

  function decoratePreviewMedia(root: ParentNode): void {
    root.querySelectorAll<HTMLElement>("img,video").forEach((el) => {
      const size = readElementSize(el);
      applyElementSize(el, size);
    });
    root.querySelectorAll<HTMLAnchorElement>("a[href]").forEach((a) => {
      const href = a.getAttribute("href") || "";
      const text = (a.textContent || "").trim();
      if (text === "🔊" && /\.wav$/i.test(href)) {
        a.classList.add("voice-clip");
        a.setAttribute("contenteditable", "false");
        a.dataset.voiceSrc = href;
      }
    });
  }

  function markChar(mark: string | undefined): string {
    if (mark === "done") {
      return "x";
    }
    if (mark === "closed") {
      return "-";
    }
    if (mark === "cancelled") {
      return "/";
    }
    return " ";
  }

  function mediaSrc(el: Element): string {
    return el.getAttribute("data-src") || el.getAttribute("src") || "";
  }

  /**
   * Set only while a mounted view serializes itself with toMarkdown().
   * previewToMarkdown and serializeDesignNode keep their established output.
   */
  let faithful: { sourceLines: string[]; lineOffset: number; badgesHidden: boolean } | null = null;

  function inlineMarkdown(node: Node): string {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = node.textContent ?? "";
      if (faithful && node.previousSibling instanceof HTMLElement && node.previousSibling.tagName === "BR") {
        return text.replace(/^\r?\n/, "");
      }
      return text;
    }
    if (!(node instanceof HTMLElement)) {
      return "";
    }
    if (
      node.classList.contains("task-check") ||
      node.classList.contains("task-num") ||
      node.classList.contains("task-time") ||
      node.classList.contains("task-lock") ||
      node.classList.contains("task-exts") ||
      node.classList.contains("task-enc-unlocked") ||
      node.classList.contains("task-group-head") ||
      node.classList.contains("fold-btn") ||
      node.classList.contains("media-resize") ||
      node.classList.contains("br-vis")
    ) {
      return "";
    }
    if (faithful && node.classList.contains("task-ext-prio")) {
      return "";
    }
    if (node.tagName === "BR") {
      const next = node.nextSibling;
      const trailing = !next || (next.nodeType === Node.TEXT_NODE && !(next.textContent ?? "").trim() && !next.nextSibling);
      return trailing ? "" : "  \n";
    }
    if (node.tagName === "IMG") {
      return imageMarkdown(
        node.getAttribute("alt") ?? "",
        mediaSrc(node),
        readElementSize(node),
        readImageExtraAttrs(node),
      );
    }
    if (node.tagName === "AUDIO" || node.tagName === "VIDEO") {
      const tag = node.tagName.toLowerCase() as "audio" | "video";
      return mediaTag(tag, mediaSrc(node), readElementSize(node));
    }
    const inner = [...node.childNodes].map(inlineMarkdown).join("");
    if (node.tagName === "STRONG" || node.tagName === "B") {
      return `**${inner}**`;
    }
    if (node.tagName === "EM" || node.tagName === "I") {
      return `*${inner}*`;
    }
    if (node.tagName === "U" || (node.tagName === "SPAN" && node.style.textDecoration.includes("underline"))) {
      return `<u>${inner}</u>`;
    }
    if (node.tagName === "SPAN" && (node.style.color || node.style.backgroundColor)) {
      const parts: string[] = [];
      if (node.style.color) parts.push(`color:${node.style.color}`);
      if (node.style.backgroundColor) parts.push(`background-color:${node.style.backgroundColor}`);
      return `<span style="${parts.join(";")}">${inner}</span>`;
    }
    if (node.tagName === "DEL" || node.tagName === "S") {
      return `~~${inner}~~`;
    }
    if (node.tagName === "MARK") {
      return `==${inner}==`;
    }
    if (node.tagName === "SUB") {
      return `~${inner}~`;
    }
    if (node.tagName === "SUP") {
      return `^${inner}^`;
    }
    if (node.classList.contains("tmd-math-inline")) {
      return `$${node.dataset.tex ?? inner}$`;
    }
    if (node.tagName === "CODE") {
      const longest = Math.max(0, ...(inner.match(/`+/g) ?? []).map((run) => run.length));
      const fence = "`".repeat(longest + 1);
      const pad = inner.startsWith("`") || inner.endsWith("`") ? " " : "";
      return `${fence}${pad}${inner}${pad}${fence}`;
    }
    if (node.tagName === "A") {
      if (node.classList.contains("wiki-link")) {
        const raw = node.dataset.wikiRaw || node.dataset.wiki || inner;
        return `[[${raw}]]`;
      }
      if (node.classList.contains("voice-clip")) {
        return `[🔊](${node.getAttribute("href") ?? ""})`;
      }
      return `[${inner}](${node.getAttribute("href") ?? ""})`;
    }
    return inner;
  }

  function formatHeadingMd(level: number, text: string, style: string, indent: string): string {
    if ((style === "setext" || style === "var_setext") && (level === 1 || level === 2)) {
      const ch = level === 1 ? "=" : "-";
      const width = style === "var_setext" ? Math.max(3, text.length) : 3;
      return `${indent}${text}\n${indent}${ch.repeat(width)}\n\n`;
    }
    const hashes = "#".repeat(level);
    if (style === "atx_closed") {
      return `${indent}${hashes} ${text} ${hashes}\n\n`;
    }
    return `${indent}${hashes} ${text}\n\n`;
  }

  function withBlockModifier(node: HTMLElement, text: string): string {
    if (!faithful || !text) return text;
    const parts: string[] = [];
    for (const cls of node.classList) {
      if (parseCssModifierBody(`.${cls}`)) parts.push(`.${cls}`);
    }
    if (node.id && parseCssModifierBody(`#${node.id}`)) parts.push(`#${node.id}`);
    const priority = node.getAttribute("data-priority") || "";
    if (/^[1-5]$/.test(priority)) parts.push(`priority=${priority}`);
    return parts.length ? `${text} {${parts.join(" ")}}` : text;
  }

  function inlineTaskPeople(item: HTMLElement, fields: string): string[] {
    if (!faithful) return [];
    const parsedFields = fields ? parseTaskSuffix(`x ${fields}`).fields : [];
    const fromFields = parseTaskExtensionsFromSuffix("", parsedFields).ext;
    const known = new Set([...fromFields.assignees.map(assigneeLabel), ...fromFields.tags.map(tagLabel)]);
    const people: string[] = [];
    const add = (label: string) => {
      if (/^[@#]\S+$/.test(label) && !known.has(label) && !people.includes(label)) people.push(label);
    };
    const containers = [...item.children].filter(
      (el) => el.classList.contains("task-exts") && !el.classList.contains("tmd-task-fields"),
    );
    for (const container of containers) {
      for (const badge of container.querySelectorAll(".task-ext-at, .task-ext-tag")) {
        add((badge.getAttribute("data-ext-filter") || badge.textContent || "").trim());
      }
    }
    if (!containers.length && faithful.badgesHidden) {
      const line = faithful.sourceLines[Number(item.dataset.line || 0) - 1 - faithful.lineOffset] ?? "";
      const match = /^\s*(?:>\s*)*(?:[-+*]|\d+[.)])\s+\[[ x\-\/]\]\s+(.*)$/.exec(line.replace(/\r$/, ""));
      if (match) {
        const suffix = parseTaskSuffix(match[1]);
        const ext = parseTaskExtensionsFromSuffix(suffix.text, suffix.fields).ext;
        for (const name of ext.assignees) add(assigneeLabel(name));
        for (const tag of ext.tags) add(tagLabel(tag));
      }
    }
    return people;
  }

  function isListItemBlock(part: Node): part is HTMLElement {
    if (!(part instanceof HTMLElement)) return false;
    return (
      /^(?:UL|OL|PRE|BLOCKQUOTE|TABLE|HR|H[1-6])$/.test(part.tagName) ||
      part.classList.contains("tmd-math-block") ||
      part.classList.contains("tmd-diagram")
    );
  }

  function indentLines(text: string, indent: string): string {
    return text
      .split("\n")
      .map((line) => (line ? `${indent}${line}` : line))
      .join("\n");
  }

  function faithfulListItem(child: HTMLElement, marker: string, indent: string, prefs: PreviewRenderPrefs): string {
    const contentIndent = `${indent}${" ".repeat(marker.length)}`;
    const isTask = child.classList.contains("task-item");
    const textParts: string[] = [];
    const blocks: (HTMLElement | string)[] = [];
    let sawParagraph = false;
    for (const part of child.childNodes) {
      if (isListItemBlock(part)) {
        blocks.push(part);
      } else if (part instanceof HTMLElement && part.tagName === "P") {
        if (sawParagraph || blocks.length) {
          blocks.push(part);
        } else {
          textParts.push(inlineMarkdown(part).trim());
        }
        sawParagraph = true;
      } else if (!blocks.length) {
        textParts.push(inlineMarkdown(part));
      } else {
        const text = inlineMarkdown(part);
        const last = blocks[blocks.length - 1];
        if (typeof last === "string") blocks[blocks.length - 1] = last + text;
        else if (text.trim()) blocks.push(text);
      }
    }
    const lines = textParts
      .join("")
      .split(/ {2}\n/)
      .map((line) => line.replace(/\s+/g, " ").trim())
      .filter((line, idx) => line || idx === 0);

    let first = lines[0];
    let rest = lines.slice(1);
    if (isTask) {
      const enc = child.dataset.enc;
      const mods = child.dataset.mods || (child.dataset.private === "1" ? "{.private}" : "");
      const fields = child.dataset.fields || [child.dataset.exts, child.dataset.sched].filter(Boolean).join(" ");
      const blockId = child.dataset.blockId ? `^${child.dataset.blockId}` : "";
      if (enc) {
        first = "";
        rest = [];
      }
      const people = enc ? [] : inlineTaskPeople(child, fields);
      first = `[${markChar(child.dataset.mark)}] ${[first, ...people, mods, fields, blockId].filter(Boolean).join(" ")}`;
    }
    let out = `${indent}${marker}${[first, ...rest].join(`  \n${contentIndent}`)}\n`;

    for (const block of blocks) {
      if (typeof block === "string") {
        out += `\n${indentLines(block.trim(), contentIndent)}\n`;
        continue;
      }
      if (block.tagName === "UL" || block.tagName === "OL") {
        out += blockMarkdown(block, contentIndent, prefs).replace(/\n+$/, "\n");
        continue;
      }
      const body = blockMarkdown(block, "", prefs).replace(/\n+$/, "");
      if (!body) continue;
      out += `\n${indentLines(body, contentIndent)}\n`;
    }
    return out;
  }

  function blockMarkdown(node: Node, indent = "", prefs: PreviewRenderPrefs = {}): string {
    if (node.nodeType === Node.TEXT_NODE) {
      const text = (node.textContent ?? "").trim();
      return text ? `${indent}${text}\n` : "";
    }
    if (
      !(node instanceof HTMLElement) ||
      node.classList.contains("task-check") ||
      node.classList.contains("task-num") ||
      node.classList.contains("task-time") ||
      node.classList.contains("task-lock") ||
      node.classList.contains("task-exts")
    ) {
      return "";
    }
    if (node.classList.contains("tmd-document-metadata")) {
      return node.getAttribute("data-frontmatter") ?? "";
    }
    if (node.classList.contains("tmd-math-block")) {
      const tex = node.dataset.tex ?? (node.textContent ?? "").trim();
      return `${indent}$$\n${tex}\n${indent}$$\n\n`;
    }
    if (node.classList.contains("tmd-diagram")) {
      const lang = node.dataset.diagram || "mermaid";
      const src = (node.dataset.source ?? "").replace(/\n$/, "");
      return src ? `${indent}\`\`\`${lang}\n${src}\n${indent}\`\`\`\n\n` : "";
    }
    const tag = node.tagName;
    if (/^H[1-6]$/.test(tag)) {
      return formatHeadingMd(Number(tag[1]), withBlockModifier(node, inlineMarkdown(node).trim()), prefs.headingStyle || "atx", indent);
    }
    if (
      tag === "P" ||
      (tag === "DIV" && !node.querySelector("p,h1,h2,h3,h4,h5,h6,ul,ol,table,blockquote,pre,hr,div"))
    ) {
      const raw = inlineMarkdown(node).trim();
      const text = tag === "P" ? withBlockModifier(node, raw) : raw;
      return text ? `${indent}${text}\n\n` : "";
    }
    if (tag === "HR") {
      return `${indent}---\n\n`;
    }
    if (tag === "PRE") {
      const codeEl = node.querySelector("code");
      const langMatch = codeEl?.className.match(/\blanguage-([^\s]+)/);
      const lang = langMatch ? langMatch[1] : "";
      const code = node.textContent ?? "";
      const longest = Math.max(0, ...(code.match(/`+/g) ?? []).map((run) => run.length));
      const fence = "`".repeat(Math.max(3, longest + 1));
      return `${indent}${fence}${lang}\n${code.replace(/\n$/, "")}\n${indent}${fence}\n\n`;
    }
    if (tag === "BLOCKQUOTE") {
      const inner = [...node.childNodes].map((child) => blockMarkdown(child, "", prefs)).join("").trimEnd();
      return `${inner
      .split("\n")
      .map((line) => `${indent}> ${line}`.trimEnd())
      .join("\n")}\n\n`;
    }
    if (tag === "UL" || tag === "OL") {
      const ordered = tag === "OL";
      const ulMarker = prefs.ulMarker === "+" || prefs.ulMarker === "*" ? prefs.ulMarker : "-";
      const olOnes = prefs.olStyle === "ones";
      const startNum = Number(node.getAttribute("start") || "1");
      let index = startNum;
      let out = "";
      const liChildren = [...node.children].filter(
        (child): child is HTMLElement =>
          child instanceof HTMLElement &&
          child.tagName === "LI" &&
          !child.classList.contains("task-group-head"),
      );
      if (node.dataset.reordered === "1") {
        liChildren.sort((a, b) => {
          const la = Number(a.dataset.line || 0);
          const lb = Number(b.dataset.line || 0);
          if (la > 0 && lb > 0) return la - lb;
          return 0;
        });
      }
      for (let ci = 0; ci < liChildren.length; ci += 1) {
        const child = liChildren[ci];
        const keepStart = ci === 0 && startNum !== 1;
        const marker = ordered ? `${olOnes && !keepStart ? 1 : index}. ` : `${ulMarker} `;
        index += 1;
        if (faithful) {
          out += faithfulListItem(child, marker, indent, prefs);
          continue;
        }
        const nested: HTMLElement[] = [];
        const textParts: string[] = [];
        for (const part of child.childNodes) {
          if (part instanceof HTMLElement && (part.tagName === "UL" || part.tagName === "OL")) {
            nested.push(part);
          } else if (part instanceof HTMLElement && part.tagName === "P") {
            textParts.push(inlineMarkdown(part).trim());
          } else {
            textParts.push(inlineMarkdown(part));
          }
        }
        const text = textParts.join("").replace(/\s+/g, " ").trim();
        if (child.classList.contains("task-item")) {
          const enc = child.dataset.enc;
          const mods = child.dataset.mods || (child.dataset.private === "1" ? "{.private}" : "");
          const fields = child.dataset.fields || [child.dataset.exts, child.dataset.sched].filter(Boolean).join(" ");
          const blockId = child.dataset.blockId ? `^${child.dataset.blockId}` : "";
          const bodyOut = enc ? "" : text;
          const lineParts = [bodyOut, mods, fields, blockId].filter(Boolean).join(" ");
          out += `${indent}${marker}[${markChar(child.dataset.mark)}] ${lineParts}\n`;
        } else {
          out += `${indent}${marker}${text}\n`;
        }
        for (const list of nested) {
          out += blockMarkdown(list, `${indent}  `, prefs);
        }
      }
      return `${out}\n`;
    }
    if (tag === "TABLE") {
      const escCell = (s: string) => s.replace(/\\?\|/g, "\\|");
      const rows = [...node.querySelectorAll("tr")].map((row) =>
        [...row.children].map((cell) => escCell(inlineMarkdown(cell).trim())),
      );
      if (!rows.length) {
        return "";
      }
      const width = Math.max(...rows.map((row) => row.length), 1);
      const line = (cells: string[]) => `| ${Array.from({ length: width }, (_, i) => cells[i] ?? "").join(" | ")} |`;
      const tableRows = [...node.querySelectorAll("tr")];
      const sep = `| ${Array.from({ length: width }, (_, i) => {
      for (const row of tableRows) {
        const cell = row.children[i];
        if (!(cell instanceof HTMLElement)) continue;
        const align = (cell.style.textAlign || cell.getAttribute("align") || "").toLowerCase();
        if (align === "center") return ":---:";
        if (align === "right") return "---:";
        if (align === "left") return ":---";
      }
      return "---";
    }).join(" | ")} |`;
      return `${[line(rows[0]), sep, ...rows.slice(1).map(line)].join("\n")}\n\n`;
    }
    if (tag === "AUDIO" || tag === "VIDEO" || tag === "IMG") {
      return `${inlineMarkdown(node)}\n\n`;
    }
    return [...node.childNodes].map((child) => blockMarkdown(child, indent, prefs)).join("");
  }



  function serializeDesignNode(node: Node, prefs: PreviewRenderPrefs = {}): string {
    if (
      node instanceof HTMLElement &&
      node.classList.contains("empty") &&
      node.parentElement?.children.length === 1
    ) {
      return "";
    }
    const mdText = blockMarkdown(node, "", prefs);
    // Keep the existing normalization for ordinary blocks, while retaining
    // whitespace inside code blocks.
    const isCode =
      node instanceof HTMLElement &&
      (node.tagName === "PRE" || node.querySelector("pre") !== null);
    const normalized = isCode ? mdText : mdText.replace(/\n{3,}/g, "\n\n");
    return normalized.replace(/^(?:\r?\n)+/, "").replace(/(?:\r?\n)+$/, "");
  }

  /** Render a detached baseline whose top-level blocks retain their source ranges. */
  function renderDesignBaseline(
    source: string,
    ext: boolean,
    prefs: PreviewRenderPrefs = {},
  ): DesignSourceBlock[] {
    if (!source.trim()) return [];
    md.set({ breaks: Boolean(prefs.preserveWhitespace) });
    const env = { ext, prefs, _eqNum: 0, designSourceMarkers: true, context: { source, options: { tmd: ext, prefs } } };
    const tokens = md.parse(stripHtmlComments(normalizeOrderedSublists(source)), env);
    const box = document.createElement("div");
    box.innerHTML = md.renderer.render(tokens, md.options, env);
    decoratePreviewMedia(box);

    const result: DesignSourceBlock[] = [];
    let nodes: Node[] = [];
    let start = 0;
    let end = 0;
    const flush = () => {
      const parts = nodes.map((n) => serializeDesignNode(n, prefs)).filter(Boolean);
      if (parts.length) {
        const elements = nodes.filter((n): n is HTMLElement => n instanceof HTMLElement);
        result.push({
          startLine: start,
          endLine: end,
          markdown: parts.join("\n\n"),
          node: elements.length === 1 ? elements[0] : null,
        });
      }
      nodes = [];
    };
    for (const node of box.childNodes) {
      if (node.nodeType === Node.COMMENT_NODE) {
        const marker = /^tmd-design-source:(\d+):(\d+)$/.exec(node.textContent ?? "");
        if (marker) {
          flush();
          start = Number(marker[1]);
          end = Number(marker[2]);
          continue;
        }
      }
      nodes.push(node);
    }
    flush();
    return result;
  }

  function previewToMarkdown(root: HTMLElement | DocumentFragment, prefs: PreviewRenderPrefs = {}): string {
    if (root instanceof HTMLElement && root.querySelector(".empty") && root.children.length === 1) {
      return "";
    }
    return [...root.childNodes]
      .map((child) => blockMarkdown(child, "", prefs))
      .join("")
      .replace(/\n{3,}/g, "\n\n")
      .replace(/^\n+/, "")
      .replace(/\n*$/, "\n");
  }

  function collapseBlankLines(text: string): string {
    const track = createFenceTracker();
    const out: string[] = [];
    let blank = false;
    for (const line of text.split("\n")) {
      const kind = track(line);
      if (kind === "inside" || kind === "close") {
        out.push(line);
        blank = false;
        continue;
      }
      if (line === "") {
        if (blank) continue;
        blank = true;
      } else {
        blank = false;
      }
      out.push(line);
    }
    return out.join("\n");
  }

  function faithfulToMarkdown(
    root: HTMLElement,
    prefs: PreviewRenderPrefs,
    context: NonNullable<typeof faithful>,
  ): string {
    if (root.querySelector(".empty") && root.children.length === 1) {
      return "";
    }
    const previous = faithful;
    faithful = context;
    try {
      const text = [...root.childNodes].map((child) => blockMarkdown(child, "", prefs)).join("");
      return collapseBlankLines(text).replace(/^\n+/, "").replace(/\n*$/, "\n");
    } finally {
      faithful = previous;
    }
  }

  function countTasks(root: ParentNode): { done: number; total: number } {
    const boxes = root.querySelectorAll<HTMLElement>(".task-check");
    let done = 0;
    boxes.forEach((box) => {
      if (box.dataset.mark && box.dataset.mark !== "open") {
        done += 1;
      }
    });
    return { done, total: boxes.length };
  }

  function mount(element: HTMLElement, document: WebviewDocument = "", options: MountOptions = {}): TmdWebview {
    mountedViews.get(element)?.destroy();
    let currentSource = "";
    let currentOptions: MountOptions = { ...options };
    let destroyed = false;
    const hadClass = element.classList.contains("tmd-webview");
    element.classList.add("tmd-webview");

    const click = (event: MouseEvent): void => {
      const target = event.target as Element | null;
      if (!target || typeof target.closest !== "function") return;
      const check = target.closest<HTMLElement>(".task-check");
      if (!check || !element.contains(check)) return;
      const handler = currentOptions.onTaskClick ?? config.onTaskClick;
      if (!handler) return;
      const item = check.closest<HTMLElement>("li.task-item");
      if (!item) return;
      handler({
        line: Number(item.dataset.line || 0),
        mark: (item.dataset.mark || "open") as TaskMark,
        element: item,
        event,
      });
    };
    element.addEventListener("click", click);

    const contextMenu = (event: MouseEvent): void => {
      const handler = currentOptions.onTaskContextMenu;
      const target = event.target as Element | null;
      if (!handler || !target || typeof target.closest !== "function") return;
      const item = target.closest<HTMLElement>("li.task-item");
      if (!item || !element.contains(item)) return;
      handler({
        line: Number(item.dataset.line || 0),
        mark: (item.dataset.mark || "open") as TaskMark,
        element: item,
        event,
      });
    };
    element.addEventListener("contextmenu", contextMenu);

    const update = (next: WebviewDocument, nextOptions: MountOptions = {}): void => {
      if (destroyed) throw new Error("Cannot update a destroyed TMD webview.");
      const { prefs, ...rest } = nextOptions;
      currentOptions = { ...currentOptions, ...rest };
      if (prefs) currentOptions.prefs = { ...currentOptions.prefs, ...prefs };
      const source = typeof next === "string" ? next : next.source;
      const html = renderDocument(source, currentOptions);
      currentSource = source;
      element.innerHTML = html;
      decoratePreviewMedia(element);
      const context: RenderContext = { source, options: resolveOptions(currentOptions) };
      for (const extension of extensions) extension.afterRender?.(element, context);
    };
    const view: TmdWebview = {
      element,
      update,
      getSource: () => currentSource,
      toMarkdown: () => {
        const resolved = resolveOptions(currentOptions);
        return faithfulToMarkdown(element, { ...defaults.prefs, ...currentOptions.prefs }, {
          sourceLines: currentSource.split("\n"),
          lineOffset: (resolved.startLine ?? 1) - 1,
          badgesHidden: !resolved.metadata && resolved.tmd !== false,
        });
      },
      destroy() {
        if (destroyed) return;
        destroyed = true;
        element.removeEventListener("click", click);
        element.removeEventListener("contextmenu", contextMenu);
        element.innerHTML = "";
        if (!hadClass) element.classList.remove("tmd-webview");
        if (mountedViews.get(element) === view) mountedViews.delete(element);
      },
    };
    try {
      update(document);
    } catch (error) {
      view.destroy();
      throw error;
    }
    mountedViews.set(element, view);
    return view;
  }

  const renderer: TmdRenderer & LegacyRenderer = {
    markdown: md,
    render: renderDocument,
    renderBlock: (block, startLine, options = {}) => renderDocument(block, { ...options, startLine }),
    mount,
    extend: (options) =>
      createRenderer({
        ...config,
        ...options,
        prefs: { ...config.prefs, ...options.prefs },
        display: { ...config.display, ...options.display },
        extensions: [...extensions, ...(options.extensions ?? [])],
      }),
    stripHtmlComments,
    renderPreview,
    renderPreviewBlock,
    decoratePreviewMedia,
    serializeDesignNode,
    renderDesignBaseline,
    previewToMarkdown,
    countTasks,
  };
  return renderer;
}
