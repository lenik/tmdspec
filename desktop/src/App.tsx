// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useCallback, useEffect, useRef, useState } from "react";
import { createThemeSwitcher, type ThemeSwitcher } from "vibe-themes/web/browser";
import { Editor } from "../../playground/src/Editor";
import { highlightMarkdown, highlightQuery } from "../../playground/src/highlight";
import { getLocale, languageTag, LOCALES, resolveLocale, setLocale, textDirection } from "../../playground/src/i18n";
import { PlanView } from "../../playground/src/Results";
import { EDITS, splitQuery } from "../../playground/shared.js";
import templates from "../../playground/templates.json";
import type { Template } from "../../playground/src/types";
import { call, type Engine, type Initial, type Input, type Item, type Progress, type SourceDocument, type Summary, type Target } from "./api";
import { ResultItem } from "./ResultItem";
import { tr } from "./i18n";

const PAGE = 40;
const PHASES: Record<string, string> = {
  parsing: "Parsing query",
  analyzing: "Analyzing query",
  reading: "Reading documents",
  filtering: "Filtering results",
  joining: "Joining sources",
  sorting: "Sorting results",
  preparing: "Preparing results",
};

function stored(key: string, fallback: string): string {
  try {
    return localStorage.getItem(key) ?? fallback;
  } catch {
    return fallback;
  }
}

function store(key: string, value: string): void {
  try {
    localStorage.setItem(key, value);
  } catch {
    // Preferences remain available for the current session.
  }
}

function message(e: unknown): string {
  return e instanceof Error ? e.message : String(e);
}

export function App() {
  const [initial, setInitial] = useState<Initial | null>(null);
  const [engine, setEngine] = useState<Engine>("tmdq");
  const [query, setQuery] = useState("");
  const [project, setProject] = useState("");
  const [paths, setPaths] = useState<string[]>([]);
  const [newPath, setNewPath] = useState("");
  const [hidden, setHidden] = useState(false);
  const [live, setLive] = useState(false);
  const [history, setHistory] = useState<{ engine: Engine; query: string }[]>([]);
  const [summary, setSummary] = useState<Summary | null>(null);
  const [items, setItems] = useState<Item[]>([]);
  const [error, setError] = useState("");
  const [running, setRunning] = useState(false);
  const [writing, setWriting] = useState(false);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [view, setView] = useState<"preview" | "source">("preview");
  const [numbering, setNumbering] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [confirmBulk, setConfirmBulk] = useState(false);
  const [editing, setEditing] = useState<{ index: number; target: number } | null>(null);
  const [source, setSource] = useState<(SourceDocument & { revision: number }) | null>(null);
  const [menu, setMenu] = useState<{ item: Item; target: Target; x: number; y: number } | null>(null);
  const [canUndo, setCanUndo] = useState(false);
  const [notice, setNotice] = useState("");
  const [localeSetting, setLocaleSetting] = useState(() => stored("tmdquery-locale", "auto"));
  const [list, setList] = useState<HTMLDivElement | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [editorHeight, setEditorHeight] = useState(() => Number(stored("tmdquery-editor-height", "150")) || 150);
  const themeMount = useRef<HTMLDivElement>(null);
  const sentinel = useRef<HTMLDivElement>(null);
  const sequence = useRef(0);
  const lastInput = useRef<Input | null>(null);
  const original = useRef<{ query: string; engine: Engine; args: string[] } | null>(null);
  const moreLock = useRef(false);
  const itemsRef = useRef<Item[]>([]);
  itemsRef.current = items;
  const busy = running || writing;

  const locale = resolveLocale(localeSetting, typeof navigator === "undefined" ? [] : navigator.languages);
  setLocale(locale);

  useEffect(() => {
    document.documentElement.lang = languageTag();
    document.documentElement.dir = textDirection();
    document.title = initial?.limited ? "mdquery" : "tmdquery";
    store("tmdquery-locale", localeSetting);
  }, [locale, localeSetting, initial]);

  useEffect(() => {
    const theme: ThemeSwitcher = createThemeSwitcher({
      corner: "top-right",
      mount: themeMount.current || document.body,
      storageKey: "tmdquery-theme",
      viewModeKey: "tmdquery-theme-view",
      schemeFilterKey: "tmdquery-theme-scheme",
      defaultThemeId: "innocent",
      outline: "rounded",
      size: "small",
    });
    return () => theme.destroy();
  }, []);

  const execute = useCallback(async (input: Input, preserveScroll = false) => {
    const id = ++sequence.current;
    const request = { ...input, id };
    const scroll = preserveScroll && list ? list.scrollTop : 0;
    setRunning(true);
    setError("");
    setNotice("");
    setProgress({ id, phase: "parsing", done: 0, total: 0, detail: "", running: true });
    setMenu(null);
    try {
      const result = await call<Summary>("run_query", { input: request });
      if (id !== sequence.current) return;
      let first: Item[] = [];
      if (result.status === "result" && (result.total || 0) > 0) {
        const page = await call<{ items: Item[] }>("result_page", { id, offset: 0, limit: PAGE });
        if (id !== sequence.current) return;
        first = page.items;
      }
      lastInput.current = request;
      setSummary(result);
      setItems(first);
      setSelected(new Set());
      setConfirmBulk(false);
      setEditing(null);
      if (result.canUndo !== undefined) setCanUndo(result.canUndo);
      requestAnimationFrame(() => {
        if (list) list.scrollTop = scroll;
      });
    } catch (e) {
      if (id !== sequence.current) return;
      const text = message(e);
      if (text === "Query cancelled.") setNotice(tr("Query cancelled."));
      else setError(text);
      // The backend may still hold the previous results, but mark the display as stale.
      setSummary((s) => s ? { ...s, status: s.status } : s);
      stale.current = true;
    } finally {
      if (id === sequence.current) {
        setRunning(false);
      }
    }
  }, [list]);

  const stale = useRef(false);

  const run = (options: { describe?: boolean; confirmed?: boolean } = {}) => {
    try {
      let args: string[];
      if (original.current && original.current.query === query && original.current.engine === engine) {
        args = original.current.args;
      } else {
        args = splitQuery(query, engine);
      }
      if (!args.length) throw new Error(tr("Enter a query."));
      const input: Input = {
        id: 0,
        engine,
        args,
        project: project.trim() || null,
        paths,
        hidden,
        confirmed: Boolean(options.confirmed),
        describe: Boolean(options.describe),
      };
      stale.current = false;
      if (!options.describe) {
        setHistory((h) => [{ engine, query }, ...h.filter((x) => x.query !== query || x.engine !== engine)].slice(0, 30));
      }
      void execute(input);
    } catch (e) {
      setError(message(e));
    }
  };

  const runRef = useRef(run);
  runRef.current = run;
  const executeRef = useRef(execute);
  executeRef.current = execute;

  useEffect(() => {
    let active = true;
    call<Initial>("initial_state").then((data) => {
      if (!active) return;
      setInitial(data);
      setEngine(data.engine);
      setQuery(data.query);
      if (data.args) original.current = { query: data.query, engine: data.engine, args: data.args };
      try {
        const args = data.args || splitQuery(data.query, data.engine);
        void executeRef.current({
          id: 0,
          engine: data.engine,
          args,
          project: null,
          paths: [],
          hidden: false,
          confirmed: false,
          describe: false,
        });
      } catch (e) {
        setError(message(e));
      }
    }).catch((e) => setError(message(e)));
    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        runRef.current();
      } else if (e.key === "Escape") {
        setMenu(null);
      }
    };
    document.addEventListener("keydown", key);
    return () => document.removeEventListener("keydown", key);
  }, []);

  useEffect(() => {
    if (!running) return;
    let active = true;
    const poll = () => {
      call<Progress>("progress").then((p) => {
        if (active && p.id === sequence.current) setProgress(p);
      }).catch(() => {});
    };
    poll();
    const timer = window.setInterval(poll, 100);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, [running]);

  const firstLive = useRef(true);
  useEffect(() => {
    if (firstLive.current) {
      firstLive.current = false;
      return;
    }
    if (!live || !initial) return;
    const timer = window.setTimeout(() => {
      try {
        const args = splitQuery(query, engine);
        const action = args.find((a) => !a.startsWith("-")) || "";
        if (args.includes("--fix") || EDITS.has(action)) return;
        if (["echo", "select", "agenda", "tree", "grep", "count", "describe"].includes(action)) {
          runRef.current();
        }
      } catch {
        // Wait until the user finishes typing.
      }
    }, 450);
    return () => window.clearTimeout(timer);
    // Only changes to the query and search scope trigger live execution.
  }, [query, engine, project, paths, hidden, live]);

  const loadMore = useCallback(async () => {
    if (!summary || summary.status !== "result" || moreLock.current || busy || stale.current) return;
    const offset = itemsRef.current.length;
    if (offset >= (summary.total || 0)) return;
    moreLock.current = true;
    setLoadingMore(true);
    try {
      const page = await call<{ items: Item[] }>("result_page", { id: summary.id, offset, limit: PAGE });
      if (summary.id === sequence.current) {
        setItems((current) => current.length === offset ? [...current, ...page.items] : current);
      }
    } catch (e) {
      if (summary.id === sequence.current) setError(message(e));
    } finally {
      moreLock.current = false;
      setLoadingMore(false);
    }
  }, [summary, busy]);

  useEffect(() => {
    if (!sentinel.current || !list) return;
    const observer = new IntersectionObserver((entries) => {
      if (entries.some((e) => e.isIntersecting)) void loadMore();
    }, { root: list, rootMargin: "300px 0px" });
    observer.observe(sentinel.current);
    return () => observer.disconnect();
  }, [list, loadMore, items.length]);

  useEffect(() => {
    if (!menu) return;
    const close = (e: Event) => {
      if (!(e.target as HTMLElement).closest("#desktop-context-menu")) setMenu(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("scroll", close, true);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("scroll", close, true);
    };
  }, [menu]);

  const refresh = async () => {
    const previous = lastInput.current;
    if (!previous) return;
    stale.current = false;
    await executeRef.current({ ...previous, confirmed: true, describe: false }, true);
  };

  const mutate = async (command: string, args: Record<string, unknown>): Promise<boolean> => {
    if (busy) return false;
    setWriting(true);
    setError("");
    setNotice("");
    setMenu(null);
    try {
      const result = await call<{ canUndo?: boolean }>(command, args);
      if (result.canUndo !== undefined) setCanUndo(result.canUndo);
      setSource(null);
      await refresh();
      setNotice(tr("Changes saved to the document."));
      return true;
    } catch (e) {
      setError(message(e));
      return false;
    } finally {
      setWriting(false);
    }
  };

  const edit = async (item: Item, target: Target, operation: string, value?: string): Promise<boolean> => {
    if (!summary) return false;
    return mutate("edit_result", {
      id: summary.id,
      index: item.index,
      target: target.index,
      operation,
      value: value ?? null,
    });
  };

  const showSource = async (item: Item, target: Target) => {
    if (!summary) return;
    try {
      const doc = await call<SourceDocument>("source_document", {
        id: summary.id,
        index: item.index,
        target: target.index,
      });
      setSource({ ...doc, revision: Date.now() });
    } catch (e) {
      setError(message(e));
    }
  };

  const copy = async (text?: string) => {
    try {
      const value = text ?? (summary ? await call<string>("copy_results", { id: summary.id }) : "");
      await navigator.clipboard.writeText(value);
      setNotice(tr("Copied"));
    } catch {
      setError(tr("Could not copy to the clipboard."));
    }
  };

  const addPath = (path: string) => {
    const value = path.trim();
    if (value) setPaths((p) => p.includes(value) ? p : [...p, value]);
  };

  const pick = async (kind: "project" | "search") => {
    try {
      const path = await call<string | null>("pick_folder");
      if (!path) return;
      if (kind === "project") setProject(path);
      else addPath(path);
    } catch (e) {
      setError(message(e));
    }
  };

  const limited = Boolean(initial?.limited);
  const available = (templates as Template[]).filter((t) =>
    t.engine === engine && (!limited || /^(mdq\s+)?(echo|select|describe)\b/.test(t.query)));
  const total = summary?.total || 0;
  const disabled = busy || stale.current;

  const startResize = (e: React.PointerEvent<HTMLDivElement>) => {
    const startY = e.clientY;
    const start = editorHeight;
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    const move = (ev: PointerEvent) => {
      const next = Math.max(70, Math.min(window.innerHeight - 260, start + ev.clientY - startY));
      setEditorHeight(next);
    };
    const end = () => {
      el.removeEventListener("pointermove", move);
      el.removeEventListener("pointerup", end);
      el.removeEventListener("pointercancel", end);
      setEditorHeight((h) => {
        store("tmdquery-editor-height", String(h));
        return h;
      });
    };
    el.addEventListener("pointermove", move);
    el.addEventListener("pointerup", end);
    el.addEventListener("pointercancel", end);
  };

  return (
    <div className="desktop">
      <header className="top">
        <div className="brand">
          <h1>{limited ? "mdquery" : "tmdquery"}</h1>
          {limited && <span className="badge">{tr("Read-only Markdown")}</span>}
        </div>
        <div className="buttons preferences">
          <label className="inline locale">
            <span>{tr("Interface language")}</span>
            <select id="locale" value={localeSetting} onChange={(e) => setLocaleSetting(e.target.value)}>
              <option value="auto">{tr("Automatic")}</option>
              {LOCALES.map((l) => <option key={l.id} value={l.id}>{l.label}</option>)}
            </select>
          </label>
          <div id="theme-switcher" ref={themeMount} />
        </div>
      </header>

      <div className="desktop-body">
        <section className="panel desktop-query" id="desktop-query">
          <div className="scope">
            <label className="inline">
              {tr("Language")}
              {limited ? <b>mdq</b> : (
                <select id="engine" className="compact" value={engine} onChange={(e) => setEngine(e.target.value as Engine)}>
                  <option value="tmdq">tmdq</option>
                  <option value="mdq">mdq</option>
                </select>
              )}
            </label>
            <label className="inline project">
              {tr("Project directory")}
              <input id="project" dir="ltr" value={project} placeholder={initial?.cwd || ""}
                onChange={(e) => setProject(e.target.value)} />
            </label>
            <button type="button" className="small" onClick={() => void pick("project")}>{tr("Browse…")}</button>
            <label className="inline">
              <input type="checkbox" checked={hidden} onChange={(e) => setHidden(e.target.checked)} />
              {tr("Include hidden files")}
            </label>
          </div>
          <div className="scope">
            <span className="muted">{tr("Search directories")}</span>
            {paths.map((p) => (
              <span className="path-chip" key={p}>
                <bdi dir="ltr">{p}</bdi>
                <button type="button" aria-label={tr("Remove {name}", { name: p })}
                  onClick={() => setPaths((all) => all.filter((x) => x !== p))}>×</button>
              </span>
            ))}
            <input id="search-path" dir="ltr" className="path-input" value={newPath}
              aria-label={tr("Add search directory")} placeholder={tr("Add search directory")}
              onChange={(e) => setNewPath(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter") {
                  e.preventDefault();
                  addPath(newPath);
                  setNewPath("");
                }
              }} />
            <button type="button" className="small" onClick={() => {
              if (newPath.trim()) {
                addPath(newPath);
                setNewPath("");
              } else {
                void pick("search");
              }
            }}>{tr("Add")}</button>
          </div>
          <div className="panel-head">
            <h2>{tr("Query")}</h2>
            <div className="buttons">
              <select className="compact" aria-label={tr("Template")} value=""
                onChange={(e) => {
                  const t = available[Number(e.target.value)];
                  if (t) setQuery(t.query);
                }}>
                <option value="">{tr("Template")}</option>
                {available.map((t, i) => (
                  <option key={i} value={i}>
                    {(getLocale() !== "en" && t.translations?.[getLocale()]) || tr(t.name)}
                  </option>
                ))}
              </select>
              <select className="compact" aria-label={tr("History")} value=""
                onChange={(e) => {
                  const h = history[Number(e.target.value)];
                  if (h) {
                    setEngine(h.engine);
                    setQuery(h.query);
                  }
                }}>
                <option value="">{tr("History")}</option>
                {history.map((h, i) => <option key={i} value={i}>{h.engine}: {h.query}</option>)}
              </select>
              <label className="inline">
                <input type="checkbox" checked={live} onChange={(e) => setLive(e.target.checked)} />
                {tr("Update on change")}
              </label>
              <button id="analyze" type="button" className="small" disabled={busy}
                onClick={() => run({ describe: true })}>{tr("Describe")}</button>
              {running ? (
                <button id="cancel" type="button" className="small"
                  onClick={() => void call("cancel", { id: sequence.current })}>{tr("Cancel")}</button>
              ) : (
                <button id="run" type="button" className="small primary" disabled={writing}
                  title="Ctrl+Enter" onClick={() => run()}>{tr("Run")}</button>
              )}
            </div>
          </div>
          <div style={{ height: editorHeight, display: "flex", flexDirection: "column" }}>
            <Editor id="query-editor" wrapId="query-wrap" className="query-editor" label={tr("Query")}
              value={query} highlight={highlightQuery} onChange={setQuery} />
          </div>
        </section>

        <div className="splitter splitter-vertical" role="separator" aria-orientation="horizontal"
          aria-label={tr("Resize document and query panels")} tabIndex={0}
          onPointerDown={startResize}
          onKeyDown={(e) => {
            if (e.key === "ArrowUp" || e.key === "ArrowDown") {
              e.preventDefault();
              setEditorHeight((h) => Math.max(70, Math.min(window.innerHeight - 260, h + (e.key === "ArrowDown" ? 16 : -16))));
            }
          }} />

        <div className="desktop-results">
          <section className="panel results-panel" aria-label={tr("Query results")}>
            <div className="panel-head">
              <h2>{tr("Results")}</h2>
              <div className="buttons">
                {selected.size > 0 && !limited && (
                  confirmBulk ? (
                    <>
                      <span>{tr("Delete {count} selected results?", { count: selected.size })}</span>
                      <button type="button" className="small" onClick={() => setConfirmBulk(false)}>{tr("Cancel")}</button>
                      <button type="button" className="small danger" disabled={disabled}
                        onClick={() => {
                          if (summary) void mutate("delete_results", { id: summary.id, indices: [...selected] });
                        }}>{tr("Delete")}</button>
                    </>
                  ) : (
                    <button type="button" className="small danger" disabled={disabled}
                      onClick={() => setConfirmBulk(true)}>{tr("Delete selected ({count})", { count: selected.size })}</button>
                  )
                )}
                {!limited && (
                  <button id="undo" type="button" className="small" disabled={!canUndo || busy}
                    onClick={() => void mutate("undo", {})}>{tr("Undo")}</button>
                )}
                <button type="button" className="small" aria-pressed={view === "preview"}
                  onClick={() => setView("preview")}>{tr("Preview")}</button>
                <button type="button" className="small" aria-pressed={view === "source"}
                  onClick={() => setView("source")}>{tr("Source")}</button>
                <label className="inline">
                  <input type="checkbox" checked={numbering} onChange={(e) => setNumbering(e.target.checked)} />
                  {tr("Numbering")}
                </label>
                <button type="button" className="small" disabled={!summary || summary.status !== "result" || disabled}
                  onClick={() => void copy()}>{tr("Copy")}</button>
              </div>
            </div>

            <div className="status execution" role="status" aria-live="polite">
              {running ? (
                <>
                  <span>{tr(PHASES[progress?.phase || "parsing"] || "Running…")}</span>
                  {progress && progress.total > 0 ? (
                    <progress max={progress.total} value={Math.min(progress.done, progress.total)} />
                  ) : <progress />}
                  {progress && progress.total > 0 && progress.phase !== "preparing" && (
                    <span>{progress.done.toLocaleString(languageTag())} / {progress.total.toLocaleString(languageTag())}</span>
                  )}
                  {progress?.detail && <span className="progress-detail" dir="ltr">{progress.detail}</span>}
                </>
              ) : (
                <>
                  {summary?.status === "result" && (
                    <span>{tr("{loaded} of {total} results loaded", { loaded: items.length, total })}
                      {" · "}{tr("{elapsed} ms", { elapsed: summary.elapsed })}</span>
                  )}
                  {notice && <span className="notice">{notice}</span>}
                </>
              )}
            </div>

            {error && <div className="error" role="alert">{tr(error)}</div>}
            {summary?.warning && <div className="warning">{summary.warning}</div>}
            {summary?.pending && (
              <div className="apply-bar">
                <span>{tr("The documents have not been changed.")}</span>
                <button id="apply-changes" type="button" className="small primary" disabled={disabled}
                  onClick={() => void mutate("apply_changes", { id: summary.id })}>{tr("Apply changes")}</button>
              </div>
            )}

            <div className="result desktop-list" ref={setList} id="result">
              {summary?.status === "blocked" && summary.plan && (
                <div className="warning">
                  <h3>{tr("This query may take a long time")}</h3>
                  <p>{tr("Estimated cost is {cost}, above the limit of {limit}. The query has not been executed.", {
                    cost: summary.plan.estimated_cost.toLocaleString(languageTag()),
                    limit: summary.plan.threshold.toLocaleString(languageTag()),
                  })}</p>
                  <button type="button" className="primary" disabled={busy} onClick={() => {
                    if (lastInput.current) {
                      stale.current = false;
                      void execute({ ...lastInput.current, confirmed: true });
                    }
                  }}>{tr("Run this query anyway")}</button>
                </div>
              )}
              {summary?.status === "plan" && summary.plan && (
                <div className="plan-full"><PlanView plan={summary.plan} /></div>
              )}
              {summary?.status === "result" && total === 0 && <div className="message">{tr("No matching results.")}</div>}
              {items.map((item) => (
                <ResultItem
                  key={`${summary?.id}-${item.index}-${locale}`}
                  item={item}
                  view={view}
                  numbering={numbering}
                  disabled={disabled}
                  selected={selected.has(item.index)}
                  root={list}
                  onSelect={(index, checked) => {
                    setSelected((current) => {
                      const next = new Set(current);
                      if (checked) next.add(index);
                      else next.delete(index);
                      return next;
                    });
                  }}
                  onEdit={edit}
                  onSource={(item, target) => void showSource(item, target)}
                  onMenu={(item, target, x, y) => setMenu({
                    item,
                    target,
                    x: Math.max(4, Math.min(x, window.innerWidth - 230)),
                    y: Math.max(4, Math.min(y, window.innerHeight - 340)),
                  })}
                  editing={editing?.index === item.index ? editing.target : null}
                  setEditing={(target) => setEditing(target === null ? null : { index: item.index, target })}
                />
              ))}
              {summary?.status === "result" && items.length < total && (
                <div className="load-more" ref={sentinel}>
                  <button type="button" className="small" disabled={disabled || loadingMore}
                    onClick={() => void loadMore()}>{loadingMore ? tr("Loading…") : tr("Load more")}</button>
                </div>
              )}
            </div>
            {summary?.status === "result" && summary.plan && (
              <details className="plan">
                <summary>{tr("Cost analysis")}</summary>
                <div className="plan-full"><PlanView plan={summary.plan} /></div>
              </details>
            )}
          </section>

          {source && (
            <aside className="panel source-panel">
              <div className="panel-head">
                <h2 title={source.file}><bdi dir="ltr">{source.display}:{source.line}</bdi></h2>
                <button type="button" className="small" onClick={() => setSource(null)}>{tr("Close")}</button>
              </div>
              <Editor id="source-editor" wrapId="source-wrap" className="document-editor"
                label={tr("Document source")} value={source.content}
                focus={{ line: source.line, revision: source.revision }}
                highlight={highlightMarkdown} onChange={() => {}} readOnly />
            </aside>
          )}
        </div>
      </div>

      {menu && (
        <div id="desktop-context-menu" role="menu" style={{ left: menu.x, top: menu.y }}>
          {menu.target.editable && (menu.target.kind === "task" || menu.target.kind === "heading") && (
            <>
              {(["open", "done", "closed", "cancelled"] as const).map((state) => (
                <button type="button" role="menuitem" key={state} disabled={disabled}
                  onClick={() => void edit(menu.item, menu.target, "state", state)}>
                  {tr({
                    open: "Mark as open",
                    done: "Mark as done",
                    closed: "Mark as closed",
                    cancelled: "Mark as cancelled",
                  }[state])}
                </button>
              ))}
              <hr />
            </>
          )}
          {menu.target.editable && (
            <button type="button" role="menuitem" disabled={disabled} onClick={() => {
              setEditing({ index: menu.item.index, target: menu.target.index });
              setMenu(null);
            }}>{tr("Edit")}</button>
          )}
          <button type="button" role="menuitem" onClick={() => {
            void showSource(menu.item, menu.target);
            setMenu(null);
          }}>{tr("Show in source")}</button>
          <button type="button" role="menuitem" onClick={() => {
            void copy(menu.target.source);
            setMenu(null);
          }}>{tr("Copy")}</button>
          {menu.target.editable && (
            <button type="button" role="menuitem" className="danger" disabled={disabled} onClick={() => {
              const { item, target } = menu;
              setMenu(null);
              if (window.confirm(tr("Delete this content and its nested content from the document?"))) {
                void edit(item, target, "delete");
              }
            }}>{tr("Delete")}</button>
          )}
        </div>
      )}
    </div>
  );
}
