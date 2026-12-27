// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import type { PlaygroundController } from "./controller";
import { lineAt, locations, locationState, previewSource, type TaskAction, type TaskState } from "./task-edit";
import { mountWebview, type TmdWebview } from "tmd-webview/browser";
import { diffLines } from "../shared.js";
import { getLocale, languageTag, t, textDirection, translateMessage } from "./i18n";
import { highlightMarkdown } from "./highlight";
import type { Change, Plan, QueryResult, View } from "./types";

function escapeHtml(text: string): string {
  return text.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function format(n: number | undefined): string {
  return typeof n === "number" ? n.toLocaleString(languageTag()) : String(n ?? "");
}

export function PlanView({ plan }: { plan: Plan }) {
  return (
    <>
      <table>
        <thead>
          <tr>{["Step", "Operation", "Data source", "Estimated rows", "Cost"].map((h) => <th key={h}>{t(h)}</th>)}</tr>
        </thead>
        <tbody>
          {plan.steps.map((s, i) => (
            <tr key={i}>
              <td className="num">{i + 1}</td>
              <td>{t(s.operation) + (s.join ? ` (${t(s.join)})` : "")}</td>
              <td><bdi dir="ltr">{(s.source || "") + (s.alias ? ` ${s.alias}` : "")}</bdi></td>
              <td className="num">{format(s.estimated_rows)}</td>
              <td className="num">{format(s.cost)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p>
        {t("Estimated cost")}: <strong>{format(plan.estimated_cost)}</strong>
        {" · "}{t("Estimated rows")}: {format(plan.estimated_rows)}
        {" · "}{t("Confirmation threshold")}: {format(plan.threshold)}
      </p>
      {(plan.warnings || []).map((w, i) => <p key={i}>{t("Warning: {message}", { message: translateMessage(w) })}</p>)}
    </>
  );
}

interface WebviewProps {
  source: string;
  numbering: boolean;
  controller?: PlaygroundController;
  data?: QueryResult;
}

interface MenuState {
  line: number;
  x: number;
  y: number;
  element: HTMLElement;
}

function Webview({ source, numbering, controller, data }: WebviewProps) {
  const host = useRef<HTMLDivElement>(null);
  const view = useRef<TmdWebview | null>(null);
  const initial = useRef({ source, numbering });
  const latest = useRef({ controller, data });
  latest.current = { controller, data };
  const [menu, setMenu] = useState<MenuState | null>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const locale = getLocale();

  const locationFor = (line: number) => {
    const { controller: c, data: d } = latest.current;
    if (!c || !d || !c.canEditPreview()) return undefined;
    return locations(d, c.documents).find((m) => m.output === line);
  };

  const decorate = () => {
    const { controller: c } = latest.current;
    for (const item of host.current?.querySelectorAll<HTMLElement>("li.task-item") || []) {
      const check = item.querySelector<HTMLElement>(":scope > .task-check");
      if (!check) continue;
      const location = locationFor(Number(item.dataset.line || 0));
      const state = location && c ? locationState(location, c.documents) : null;
      if (location && state) {
        check.setAttribute("role", "checkbox");
        check.setAttribute("aria-hidden", "false");
        check.setAttribute("aria-checked", String(state === "done"));
        check.setAttribute("aria-label", t("Toggle task state"));
        check.setAttribute("aria-disabled", "false");
        check.tabIndex = 0;
        check.classList.add("task-editable");
      } else {
        check.classList.remove("task-editable");
        check.removeAttribute("role");
        check.removeAttribute("tabindex");
        check.setAttribute("aria-hidden", "true");
      }
    }
  };

  const prepareLinks = () => {
    for (const link of host.current?.querySelectorAll<HTMLAnchorElement>("a[href]") || []) {
      if (/^https?:/i.test(link.getAttribute("href") || "")) {
        link.target = "_blank";
        link.rel = "noopener noreferrer";
      }
    }
    for (const code of host.current?.querySelectorAll<HTMLElement>("pre, code") || []) {
      code.dir = "ltr";
    }
    const selector = ".task-lock, .task-time-life, .task-time-recur, .task-ext-prio, .task-ext-est, .task-enc-unlocked, .task-enc-locked";
    for (const element of host.current?.querySelectorAll<HTMLElement>(selector) || []) {
      for (const name of ["title", "aria-label"]) {
        if (!element.hasAttribute(name)) continue;
        const saved = `data-original-${name}`;
        if (!element.hasAttribute(saved)) element.setAttribute(saved, element.getAttribute(name) || "");
        const original = element.getAttribute(saved) || "";
        let translated = t(original);
        const priority = /^Priority P(\d+) \(!\1\)$/.exec(original);
        if (priority) translated = t("Priority P{priority} (!{priority})", { priority: priority[1] });
        else if (original.startsWith("Repeats ")) translated = t("Repeats {schedule}", { schedule: original.slice(8) });
        element.setAttribute(name, translated);
      }
      if (element.classList.contains("task-enc-locked")) {
        element.textContent = t("🔒 Encrypted private block (click to unlock)");
      }
    }
    decorate();
  };

  useEffect(() => {
    if (!host.current) return;
    const element = host.current;
    view.current = mountWebview(element, initial.current.source, {
      taskNumbering: initial.current.numbering,
      onTaskClick({ line, event }) {
        const c = latest.current.controller;
        if (!c || !locationFor(line)) return;
        event.preventDefault();
        event.stopPropagation();
        setMenu(null);
        c.editPreviewTask(line, { type: "toggle" });
      },
      onTaskContextMenu({ line, element: item, event }) {
        if (!locationFor(line)) return;
        event.preventDefault();
        event.stopPropagation();
        setMenu({ line, x: event.clientX, y: event.clientY, element: item });
      },
    });
    const click = (event: MouseEvent) => {
      const target = event.target as Element | null;
      if (!target?.closest || target.closest("a, button, input, .task-check, .fold-btn")) return;
      const item = target.closest<HTMLElement>("li.task-item");
      if (!item || !element.contains(item)) return;
      const line = Number(item.dataset.line || 0);
      if (locationFor(line)) latest.current.controller?.revealTask(line);
    };
    const key = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement;
      if (!target.matches(".task-check.task-editable")) return;
      if (event.key === " " || event.key === "Enter") {
        event.preventDefault();
        target.click();
      } else if (event.key === "ContextMenu" || (event.shiftKey && event.key === "F10")) {
        event.preventDefault();
        const rect = target.getBoundingClientRect();
        target.dispatchEvent(new MouseEvent("contextmenu", {
          bubbles: true, cancelable: true, clientX: rect.left, clientY: rect.bottom,
        }));
      }
    };
    element.addEventListener("click", click);
    element.addEventListener("keydown", key);
    prepareLinks();
    return () => {
      element.removeEventListener("click", click);
      element.removeEventListener("keydown", key);
      view.current?.destroy();
      view.current = null;
    };
  }, []);

  const rendered = useRef<{ source: string; numbering: boolean; locale: string } | null>(null);
  useEffect(() => {
    initial.current = { source, numbering };
    const previous = rendered.current;
    if (previous && previous.source === source && previous.numbering === numbering && previous.locale === locale) {
      decorate();
      return;
    }
    rendered.current = { source, numbering, locale };
    const active = document.activeElement as HTMLElement | null;
    const focusedLine = active && host.current?.contains(active) && active.matches(".task-check")
      ? active.closest<HTMLElement>("li.task-item")?.dataset.line
      : undefined;
    const scroller = host.current?.closest<HTMLElement>(".result");
    const scrollTop = scroller?.scrollTop;
    if (!previous || previous.source !== source || previous.numbering !== numbering || previous.locale !== locale) {
      // The initial mount already rendered this content.
      if (previous) view.current?.update(source, { taskNumbering: numbering });
    }
    prepareLinks();
    if (scroller && scrollTop !== undefined) scroller.scrollTop = scrollTop;
    if (focusedLine) {
      for (const item of host.current?.querySelectorAll<HTMLElement>("li.task-item") || []) {
        if (item.dataset.line === focusedLine) {
          item.querySelector<HTMLElement>(":scope > .task-check")?.focus({ preventScroll: true });
          break;
        }
      }
    }
  });

  useEffect(() => {
    setMenu(null);
  }, [source, data?.document]);

  useLayoutEffect(() => {
    if (!menu || !menuRef.current) return;
    const el = menuRef.current;
    const rect = el.getBoundingClientRect();
    el.style.left = `${Math.max(4, Math.min(menu.x, window.innerWidth - rect.width - 4))}px`;
    el.style.top = `${Math.max(4, Math.min(menu.y, window.innerHeight - rect.height - 4))}px`;
    el.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
  }, [menu]);

  useEffect(() => {
    if (!menu) return;
    const outside = (event: Event) => {
      if (!menuRef.current?.contains(event.target as Node)) setMenu(null);
    };
    const close = (event: Event) => {
      if (event.target instanceof Node && menuRef.current?.contains(event.target)) return;
      setMenu(null);
    };
    document.addEventListener("pointerdown", outside, true);
    window.addEventListener("resize", close);
    window.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("pointerdown", outside, true);
      window.removeEventListener("resize", close);
      window.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  const menuLocation = menu ? locationFor(menu.line) : undefined;
  const menuDoc = menuLocation && controller?.documents.find((d) => d.name === menuLocation.file);
  const menuLine = menuLocation && menuDoc ? lineAt(menuDoc.content, menuLocation.line) : "";
  const menuState = menuLocation && controller ? locationState(menuLocation, controller.documents) : null;
  const menuPrivate = /(?:^|\s)\{[^{}]*\.private(?=[\s}])[^{}]*\}/.test(menuLine);
  const menuPriority = Number(/\[\s*priority\s*::\s*([1-5])\s*\]/.exec(menuLine)?.[1] || 0);

  const act = (action: TaskAction) => {
    if (!menu || !controller) return;
    const line = menu.line;
    setMenu(null);
    controller.editPreviewTask(line, action);
  };

  const stateLabels: [TaskState, string][] = [
    ["open", "Mark as open"],
    ["done", "Mark as done"],
    ["closed", "Mark as closed"],
    ["cancelled", "Mark as cancelled"],
  ];

  return (
    <>
      <div ref={host} className="task-preview" lang={languageTag()} dir={textDirection()} />
      {menu && menuLocation && controller && createPortal(
        <div
          ref={menuRef}
          id="task-context-menu"
          className="task-context-menu"
          role="menu"
          aria-label={t("Task actions")}
          dir={textDirection()}
          style={{ left: menu.x, top: menu.y }}
          onContextMenu={(e) => e.preventDefault()}
          onKeyDown={(e) => {
            const buttons = [...(menuRef.current?.querySelectorAll<HTMLButtonElement>("button:not(:disabled)") || [])];
            const index = buttons.indexOf(document.activeElement as HTMLButtonElement);
            if (e.key === "Escape" || e.key === "Tab") {
              e.preventDefault();
              setMenu(null);
              if (menu.element.isConnected) {
                menu.element.querySelector<HTMLElement>(":scope > .task-check")?.focus({ preventScroll: true });
              }
            } else if (["ArrowDown", "ArrowUp", "ArrowRight", "ArrowLeft", "Home", "End"].includes(e.key)) {
              e.preventDefault();
              let next = index;
              if (e.key === "Home") next = 0;
              else if (e.key === "End") next = buttons.length - 1;
              else if (e.key === "ArrowUp" || e.key === "ArrowLeft") next = (index - 1 + buttons.length) % buttons.length;
              else next = (index + 1) % buttons.length;
              buttons[next]?.focus();
            }
          }}
        >
          {stateLabels.map(([state, label]) => (
            <button key={state} type="button" role="menuitemradio" aria-checked={menuState === state}
              disabled={!menuState} data-action={state} onClick={() => act({ type: "state", state })}>
              <span className="menu-check" aria-hidden="true">{menuState === state ? "✓" : ""}</span>{t(label)}
            </button>
          ))}
          {menuLocation.kind === "task" && (
            <>
              <div className="menu-separator" role="separator" />
              <div className="menu-priority">
                <span>{t("Priority")}</span>
                <div>
                  {[1, 2, 3, 4, 5].map((p) => (
                    <button key={p} type="button" role="menuitemradio" aria-checked={menuPriority === p}
                      aria-label={t("Priority P{priority}", { priority: p })} data-action={`priority-${p}`}
                      onClick={() => act({ type: "priority", priority: p })}>{p}</button>
                  ))}
                  <button type="button" role="menuitem" aria-label={t("Clear priority")} title={t("Clear priority")}
                    data-action="priority-0" onClick={() => act({ type: "priority", priority: 0 })}>×</button>
                </div>
              </div>
              <button type="button" role="menuitem" data-action="private" onClick={() => act({ type: "private" })}>
                {t(menuPrivate ? "Make public" : "Make private")}
              </button>
            </>
          )}
          <div className="menu-separator" role="separator" />
          <button type="button" role="menuitem" data-action="source" onClick={() => {
            controller.revealTask(menu.line, true);
            setMenu(null);
          }}>{t("Show in source")}</button>
          <button type="button" role="menuitem" data-action="copy" onClick={() => {
            setMenu(null);
            void navigator.clipboard.writeText(menuLine).catch(() => controller.reportCopyError());
          }}>{t("Copy task")}</button>
          {menuLocation.kind === "task" && (
            <button type="button" role="menuitem" className="danger" data-action="delete"
              onClick={() => act({ type: "delete" })}>{t("Delete task")}</button>
          )}
        </div>,
        document.body,
      )}
    </>
  );
}

function inlineChange(a: string, b: string): [string, string] {
  const x = Array.from(a);
  const y = Array.from(b);
  let start = 0;
  while (start < x.length && start < y.length && x[start] === y[start]) start++;
  let end = 0;
  while (end < x.length - start && end < y.length - start && x[x.length - 1 - end] === y[y.length - 1 - end]) end++;
  const render = (chars: string[]) => {
    const before = chars.slice(0, start).join("");
    const middle = chars.slice(start, chars.length - end).join("");
    const after = end ? chars.slice(chars.length - end).join("") : "";
    return highlightMarkdown(before) + (middle ? `<mark>${escapeHtml(middle)}</mark>` : "") + highlightMarkdown(after);
  };
  return [render(x), render(y)];
}

function DiffFile({ change }: { change: Change }) {
  const diff = change.diff || (change.diff = diffLines(change.before, change.after));
  const custom = new Map<number, string>();
  for (let i = 0; i < diff.length;) {
    if (diff[i].type === "same") { i++; continue; }
    const dels: number[] = [];
    const adds: number[] = [];
    while (i < diff.length && diff[i].type === "del") dels.push(i++);
    while (i < diff.length && diff[i].type === "add") adds.push(i++);
    for (let k = 0; k < Math.min(dels.length, adds.length); k++) {
      const [a, b] = inlineChange(diff[dels[k]].text, diff[adds[k]].text);
      custom.set(dels[k], a);
      custom.set(adds[k], b);
    }
  }
  const visible = new Set<number>();
  diff.forEach((d, i) => {
    if (d.type !== "same") {
      for (let k = Math.max(0, i - 3); k <= Math.min(diff.length - 1, i + 3); k++) visible.add(k);
    }
  });

  const rows: ReactNode[] = [];
  let skipped = 0;
  const flush = (key: string) => {
    if (skipped) {
      rows.push(
        <div className="diff-skip" key={key} dir={textDirection()}>
          {t(skipped === 1 ? "{count} unchanged line" : "{count} unchanged lines", { count: skipped })}
        </div>,
      );
      skipped = 0;
    }
  };
  diff.forEach((d, i) => {
    if (!visible.has(i)) { skipped++; return; }
    flush(`skip-${i}`);
    const sign = d.type === "add" ? "+" : d.type === "del" ? "−" : " ";
    rows.push(
      <div className={`diff-line ${d.type}`} key={i}>
        <span className="ln">{d.oldLine ?? ""}</span>
        <span className="ln">{d.newLine ?? ""}</span>
        <span className="sign">{sign}</span>
        <code dangerouslySetInnerHTML={{ __html: custom.get(i) ?? highlightMarkdown(d.text) }} />
      </div>,
    );
  });
  flush("skip-end");

  const added = diff.filter((d) => d.type === "add").length;
  const deleted = diff.filter((d) => d.type === "del").length;
  const label = change.created ? ` (${t("new document")})` : change.deleted ? ` (${t("deleted document")})` : "";
  return (
    <section className="diff-file">
      <div className="diff-head"><span><bdi dir="auto">{change.name}</bdi>{label}</span><span dir="ltr">+{added} −{deleted}</span></div>
      <div className="diff" dir="ltr">
        {rows.length ? rows : <div className="message" dir={textDirection()}>{t("Only the final line ending changed.")}</div>}
      </div>
    </section>
  );
}

interface Props {
  data: QueryResult | null;
  view: View;
  numbering: boolean;
  disabled: boolean;
  onApply: (changes: Change[]) => void;
  onConfirm: (confirmation?: string) => void;
  controller?: PlaygroundController;
}

export function Results({ data, view, numbering, disabled, onApply, onConfirm, controller }: Props) {
  if (!data) return null;
  switch (data.status) {
    case "result":
      return (
        <>
          {!data.output
            ? <div className="message">{t("No matching results.")}</div>
            : view === "preview" && data.preview != null
              ? <Webview source={controller?.canEditPreview() ? previewSource(data, controller.documents) : data.output}
                numbering={numbering} controller={controller} data={data} />
              : <pre className="source" dir="ltr"><code dir="ltr" dangerouslySetInnerHTML={{ __html: highlightMarkdown(data.output) }} /></pre>}
          {data.warning && <div className="error">{translateMessage(data.warning)}</div>}
        </>
      );
    case "diff": {
      const changes = data.changes || [];
      if (!changes.length) {
        return <div className="message" dir={data.output ? "auto" : undefined}>{data.output ? translateMessage(data.output) : t("The modification did not change any document.")}</div>;
      }
      return (
        <>
          <div className="apply-bar">
            <span>{t("The documents have not been changed.")}</span>
            <button type="button" className="primary small" id="apply" data-current-action disabled={disabled} onClick={() => onApply(changes)}>
              {t("Apply changes to playground")}
            </button>
          </div>
          {changes.map((change) => <DiffFile key={change.name} change={change} />)}
        </>
      );
    }
    case "blocked":
      return (
        <>
          <div className="warning">
            <h3>{t("This query may take a long time")}</h3>
            {data.plan && (
              <p>{t("Estimated cost is {cost}, above the limit of {limit}. The query has not been executed.", {
                cost: format(data.plan.estimated_cost),
                limit: format(data.plan.threshold),
              })}</p>
            )}
            <button type="button" className="primary" id="confirm" data-current-action disabled={disabled} onClick={() => onConfirm(data.confirmation)}>
              {t("Run this query anyway")}
            </button>
          </div>
          {data.plan && <div className="preview"><PlanView plan={data.plan} /></div>}
        </>
      );
    case "plan":
      return data.plan ? <div className="preview"><PlanView plan={data.plan} /></div> : null;
    case "error":
      return <div className="error">{translateMessage(data.error || "Unknown error")}</div>;
    default:
      return <div className="message">{t(data.message || "")}</div>;
  }
}
