// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { memo, useEffect, useRef, useState } from "react";
import { mountWebview, type TmdWebview } from "tmd-webview/browser";
import { highlightMarkdown } from "../../playground/src/highlight";
import type { Item, Target } from "./api";
import { tr } from "./i18n";

export type EditAction = (item: Item, target: Target, operation: string, value?: string) => Promise<boolean>;

interface Props {
  item: Item;
  view: "preview" | "source";
  numbering: boolean;
  disabled: boolean;
  selected: boolean;
  root: HTMLDivElement | null;
  onSelect: (index: number, selected: boolean) => void;
  onEdit: EditAction;
  onSource: (item: Item, target: Target) => void;
  onMenu: (item: Item, target: Target, x: number, y: number) => void;
  editing: number | null;
  setEditing: (target: number | null) => void;
}

function Preview({ text, numbering, onClick }: {
  text: string;
  numbering: boolean;
  onClick: (line: number) => void;
}) {
  const host = useRef<HTMLDivElement>(null);
  const click = useRef(onClick);
  click.current = onClick;
  useEffect(() => {
    if (!host.current) return;
    const view: TmdWebview = mountWebview(host.current, text, {
      taskNumbering: numbering,
      onTaskClick: (task) => {
        task.event.preventDefault();
        click.current(task.line);
      },
    });
    return () => view.destroy();
  }, [text, numbering]);
  return <div className="item-preview" dir="auto" ref={host} />;
}

export const ResultItem = memo(function ResultItem(props: Props) {
  const { item, view, numbering, disabled, selected, root, onSelect, onEdit, onSource, onMenu, editing, setEditing } = props;
  const element = useRef<HTMLElement>(null);
  const [visible, setVisible] = useState(false);
  const [height, setHeight] = useState(90);
  const [draft, setDraft] = useState("");
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);

  useEffect(() => {
    const el = element.current;
    if (!el) return;
    const observer = new IntersectionObserver((entries) => {
      const entry = entries[entries.length - 1];
      if (!entry.isIntersecting) {
        setHeight(el.getBoundingClientRect().height || 90);
      }
      setVisible(entry.isIntersecting);
    }, { root, rootMargin: "400px 0px" });
    observer.observe(el);
    return () => observer.disconnect();
  }, [root]);

  useEffect(() => {
    if (editing !== null) {
      const target = item.targets[editing];
      if (target) setDraft(target.source.replace(/\r\n/g, "\n").replace(/\n$/, ""));
    }
  }, [editing, item]);

  const primary = item.targets[0];
  const editable = Boolean(primary?.editable);
  const show = visible || editing !== null || confirmDelete !== null;

  if (!show) {
    return <article ref={element} className="result-item placeholder" style={{ height }} aria-hidden="true" />;
  }

  const toggle = (target: Target) => {
    if (!disabled && target.editable) void onEdit(item, target, "toggle");
  };

  return (
    <article
      ref={element}
      className={"result-item" + (selected ? " selected" : "")}
      data-index={item.index}
      style={item.depth ? { marginInlineStart: Math.min(item.depth, 8) * 18 } : undefined}
      onContextMenu={(e) => {
        if (!primary || (e.target as HTMLElement).closest("textarea")) return;
        e.preventDefault();
        onMenu(item, primary, e.clientX, e.clientY);
      }}
    >
      <div className="item-head">
        {editable && (
          <input
            type="checkbox"
            aria-label={tr("Select result {number}", { number: item.index + 1 })}
            checked={selected}
            disabled={disabled}
            onChange={(e) => onSelect(item.index, e.target.checked)}
          />
        )}
        <span className="item-number">{item.index + 1}</span>
        <div className="item-locations">
          {item.targets.map((target) => (
            <button
              type="button"
              className="location"
              key={target.index}
              title={target.file + ":" + target.line}
              onClick={() => onSource(item, target)}
            >
              <bdi dir="ltr">{target.display}:{target.line}</bdi>
            </button>
          ))}
        </div>
        {primary && (
          <div className="item-actions">
            {primary.state && (primary.kind === "task" || primary.kind === "heading") && (
              primary.editable ? (
                <select
                  className="state-select"
                  aria-label={tr("Task state")}
                  value={primary.state}
                  disabled={disabled}
                  onChange={(e) => void onEdit(item, primary, "state", e.target.value)}
                >
                  <option value="open">{tr("open")}</option>
                  <option value="done">{tr("done")}</option>
                  <option value="closed">{tr("closed")}</option>
                  <option value="cancelled">{tr("cancelled")}</option>
                </select>
              ) : <span className="badge">{tr(primary.state)}</span>
            )}
            {item.targets.filter((t) => t.editable).map((target) => (
              <span className="item-actions" key={target.index}>
                <button type="button" className="small" disabled={disabled}
                  title={tr("Edit {name}", { name: `${target.display}:${target.line}` })}
                  onClick={() => setEditing(editing === target.index ? null : target.index)}>
                  {tr("Edit")}{item.targets.length > 1 ? ` ${target.index + 1}` : ""}
                </button>
                <button type="button" className="small danger" disabled={disabled}
                  onClick={() => setConfirmDelete(target.index)}>
                  {tr("Delete")}{item.targets.length > 1 ? ` ${target.index + 1}` : ""}
                </button>
              </span>
            ))}
          </div>
        )}
      </div>

      {editing !== null && item.targets[editing] ? (
        <div className="item-edit">
          <textarea
            aria-label={tr("Edit result")}
            dir="ltr"
            spellCheck={false}
            autoFocus
            rows={Math.min(16, Math.max(3, draft.split("\n").length + 1))}
            value={draft}
            disabled={disabled}
            onChange={(e) => setDraft(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") {
                e.stopPropagation();
                setEditing(null);
              } else if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "Enter")) {
                e.preventDefault();
                e.stopPropagation();
                void onEdit(item, item.targets[editing], "replace", draft).then((ok) => {
                  if (ok) setEditing(null);
                });
              }
            }}
          />
          <div className="buttons end">
            <button type="button" className="small" onClick={() => setEditing(null)}>{tr("Cancel")}</button>
            <button type="button" className="small primary" disabled={disabled}
              onClick={() => {
                void onEdit(item, item.targets[editing], "replace", draft).then((ok) => {
                  if (ok) setEditing(null);
                });
              }}>{tr("Save to document")}</button>
          </div>
        </div>
      ) : view === "preview" && item.markdown ? (
        <Preview
          text={item.text}
          numbering={numbering}
          onClick={(line) => {
            if (!primary) return;
            if (item.targets.length === 1 && (primary.kind === "task" || primary.kind === "heading")) {
              const first = primary.source.split("\n").findIndex((l) => l.trim() !== "");
              if (line === 1 || line === first + 1 || primary.kind === "heading") {
                toggle(primary);
              }
            } else {
              const target = item.targets.find((t) => t.kind === "task");
              if (target && item.targets.length === 1) toggle(target);
            }
          }}
        />
      ) : (
        <pre className="item-source" dir="ltr"
          dangerouslySetInnerHTML={{ __html: item.markdown ? highlightMarkdown(item.text) : escapeHtml(item.text) }} />
      )}

      {confirmDelete !== null && item.targets[confirmDelete] && (
        <div className="delete-confirm" role="alert">
          <span>{tr("Delete this content and its nested content from the document?")}</span>
          <div className="buttons">
            <button type="button" className="small" onClick={() => setConfirmDelete(null)}>{tr("Cancel")}</button>
            <button type="button" className="small danger" disabled={disabled}
              onClick={() => {
                const target = item.targets[confirmDelete];
                setConfirmDelete(null);
                void onEdit(item, target, "delete");
              }}>{tr("Delete")}</button>
          </div>
        </div>
      )}
    </article>
  );
});

function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
}
