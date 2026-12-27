import { assigneeLabel, tagLabel, assigneeTitle, formatDurationMinutes, type TaskExtensions } from "tmdspec/task-ext";

function escHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

export interface BadgeOptions {
  priorityStyle?: string;
  prioritySymbol?: string;
  /** Render interactive controls. Defaults to false. */
  interactive?: boolean;
  getTimer?: (line: number) => { running: boolean; label: string } | undefined;
}

export function renderPriorityGlyph(priority: number, options: BadgeOptions = {}): string {
  const p = Math.max(1, Math.min(5, Math.round(priority)));
  const style = options.priorityStyle === "repeat" ? "repeat" : "fill";
  const sym = (options.prioritySymbol || "♥️").trim() || "♥️";
  if (style === "repeat") {
    return `<span class="prio-repeat">${escHtml(sym.repeat(p))}</span>`;
  }
  // 1: hollow (0%), 2: 1/4 (25%), 3: 1/2 (50%), 4: 3/4 (75%), 5: solid (100%)
  const pct = (p - 1) * 25;
  return `<span class="prio-fill-wrap" style="--prio-clip:${100 - pct}%"><span class="prio-fill-bg">${escHtml(sym)}</span><span class="prio-fill-fg">${escHtml(sym)}</span></span>`;
}

export function renderPriorityBadge(priority: number, interactiveLine?: number, options: BadgeOptions = {}): string {
  const inner = renderPriorityGlyph(priority, options);
  const title = `Priority P${priority} (!${priority})`;
  if (interactiveLine !== undefined) {
    return `<button type="button" class="task-ext task-ext-prio prio-${priority}" data-ext-prio="${interactiveLine}" title="${title} (click to cycle)">${inner}</button>`;
  }
  return `<span class="task-ext task-ext-prio prio-${priority}" title="${title}">${inner}</span>`;
}

export function renderExtBadges(ext: TaskExtensions, line: number, options: BadgeOptions = {}): string {
  const interactive = options.interactive === true;
  const element = interactive ? "button" : "span";
  const type = interactive ? ' type="button"' : "";
  const parts: string[] = [];
  if (ext.priority !== null) {
    parts.push(renderPriorityBadge(ext.priority, interactive ? line : undefined, options));
  }
  if (ext.estMinutes !== null || ext.spentMinutes !== null) {
    const timer = options.getTimer?.(line);
    const running = Boolean(timer?.running);
    const estLabel = ext.estMinutes !== null ? formatDurationMinutes(ext.estMinutes) : "";
    const spentLabel = ext.spentMinutes !== null ? formatDurationMinutes(ext.spentMinutes) : "";
    let label = "";
    if (running && timer) {
      label = `${timer.label}${estLabel ? ` / ${estLabel}` : ""}`;
    } else if (spentLabel && estLabel) {
      label = `${spentLabel}/${estLabel}`;
    } else {
      label = estLabel || spentLabel;
    }
    const glyph = running ? "⏸" : "▶";
    parts.push(
      interactive
        ? `<button type="button" class="task-ext task-ext-est${running ? " running" : ""}" data-ext-timer="${line}" title="${running ? "Stop timer & log spent time" : "Start time tracker"}"><span class="ext-timer-glyph">${glyph}</span><span class="ext-timer-label">${escHtml(label)}</span></button>`
        : `<span class="task-ext task-ext-est" title="Time">${escHtml(label)}</span>`,
    );
  }
  for (const at of ext.assignees) {
    const info = ext.assigneeInfo.find((a) => a.name === at) || { name: at, fullname: "", email: "" };
    const label = assigneeLabel(at);
    const tip = interactive ? `${assigneeTitle(info)} (dblclick: Agenda · Ctrl+click: Timeline · RMB: edit)` : assigneeTitle(info);
    const emailAttr = info.email ? ` data-assignee-email="${escHtml(info.email)}"` : "";
    parts.push(
      `<${element}${type} class="task-ext task-ext-at" data-ext-filter="${escHtml(label)}" data-ext-line="${line}"${emailAttr} title="${escHtml(tip)}">${escHtml(label)}</${element}>`,
    );
  }
  for (const tag of ext.tags) {
    const label = tagLabel(tag);
    parts.push(
      `<${element}${type} class="task-ext task-ext-tag" data-ext-filter="${escHtml(label)}" data-ext-line="${line}" title="${escHtml(interactive ? `${label} (dblclick: Agenda · Ctrl+click: Timeline · RMB: edit)` : label)}">${escHtml(label)}</${element}>`,
    );
  }
  if (!parts.length) return "";
  return `<span class="task-exts" contenteditable="false">${parts.join("")}</span>`;
}

