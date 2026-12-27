// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { Fragment, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { createThemeSwitcher, type ThemeSwitcher } from "vibe-themes/web/browser";
import { copyText, PlaygroundController } from "./controller";
import { Editor } from "./Editor";
import { highlightMarkdown, highlightQuery } from "./highlight";
import { getLocale, languageTag, LOCALES, t, textDirection } from "./i18n";
import { PlanView, Results } from "./Results";
import type { Engine, Template, View } from "./types";
import type { CSSProperties } from "react";
import { Splitter, useSplit } from "./Splitter";

function templateName(template: Template): string {
  const locale = getLocale();
  if (locale !== "en" && template.translations?.[locale]) return template.translations[locale]!;
  return t(template.name);
}

const themeGroups: Record<string, string> = {
  persona: "Persona",
  vibe: "Vibe",
  festival: "Festival",
  country: "Country",
};

function setAttribute(element: HTMLElement, name: string, value: string): void {
  if (element.getAttribute(name) !== value) element.setAttribute(name, value);
}

function setText(element: HTMLElement, value: string): void {
  if (element.textContent !== value) element.textContent = value;
}

function translateThemeSwitcher(host: HTMLElement): void {
  setAttribute(host, "lang", languageTag());
  setAttribute(host, "dir", textDirection());
  const toggle = host.querySelector<HTMLElement>(".vibe-switcher__toggle");
  if (toggle) {
    setAttribute(toggle, "aria-label", t("Choose theme"));
    setAttribute(toggle, "title", t("Themes"));
  }
  const panel = host.querySelector<HTMLElement>(".vibe-switcher__panel");
  if (panel) setAttribute(panel, "aria-label", t("Themes"));
  const search = host.querySelector<HTMLInputElement>(".vibe-switcher__search");
  if (search) {
    setAttribute(search, "aria-label", t("Filter themes by name"));
    setAttribute(search, "placeholder", t("Filter…"));
  }
  const tools = host.querySelectorAll<HTMLElement>(".vibe-switcher__tool");
  if (tools[0]) {
    setAttribute(tools[0], "aria-label", t("Toggle light / dark filter"));
    setAttribute(tools[0], "title", t(tools[0].dataset.scheme === "dark" ? "Dark (click: light)" : "Light (click: dark)"));
  }
  if (tools[1]) {
    setAttribute(tools[1], "aria-label", t("Toggle list / icon view"));
    setAttribute(tools[1], "title", t(tools[1].dataset.view === "icon" ? "Icons (click: list)" : "List (click: icons)"));
  }
  for (const group of host.querySelectorAll<HTMLElement>(".vibe-switcher__group")) {
    const id = group.dataset.groupId || "";
    const label = group.querySelector<HTMLElement>(".vibe-switcher__group-label");
    if (label && Object.hasOwn(themeGroups, id)) setText(label, t(themeGroups[id]));
  }
  for (const badge of host.querySelectorAll<HTMLElement>(".vibe-switcher__badge")) {
    const type = badge.closest<HTMLElement>(".vibe-switcher__item")?.dataset.type;
    if (type === "light" || type === "dark") setText(badge, t(type));
  }
  for (const empty of host.querySelectorAll<HTMLElement>(".vibe-switcher__empty")) {
    setText(empty, t("No themes match."));
  }
}

export function App() {
  const [controller] = useState(() => new PlaygroundController());
  useSyncExternalStore(controller.subscribe, controller.snapshot);
  const c = controller;
  const theme = useRef<ThemeSwitcher | null>(null);
  const themeMount = useRef<HTMLDivElement | null>(null);
  const [copied, setCopied] = useState(false);
  const [columns, setColumns] = useSplit("tmd-playground-split-columns", 50);
  const [rows, setRows] = useSplit("tmd-playground-split-rows", 60);
  const copyTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const locale = getLocale();

  useEffect(() => {
    void c.load();
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
        e.preventDefault();
        void c.run();
      }
    };
    document.addEventListener("keydown", onKey);
    theme.current = createThemeSwitcher({
      corner: "top-right",
      mount: themeMount.current || document.body,
      storageKey: "tmd-playground-theme",
      viewModeKey: "tmd-playground-theme-view",
      schemeFilterKey: "tmd-playground-theme-scheme",
      defaultThemeId: "innocent",
      outline: "rounded",
      size: "small",
    });
    translateThemeSwitcher(theme.current.host);
    const themeHost = theme.current.host;
    const observer = new MutationObserver(() => translateThemeSwitcher(themeHost));
    observer.observe(themeHost, {
      childList: true,
      subtree: true,
      attributes: true,
      attributeFilter: ["title", "aria-label", "placeholder", "data-scheme", "data-view"],
    });
    return () => {
      observer.disconnect();
      document.removeEventListener("keydown", onKey);
      c.dispose();
      theme.current?.destroy();
      theme.current = null;
      clearTimeout(copyTimer.current);
    };
  }, [c]);

  useEffect(() => {
    document.documentElement.lang = languageTag();
    document.documentElement.dir = textDirection();
    document.title = t("TMD query playground");
    if (theme.current) translateThemeSwitcher(theme.current.host);
  }, [locale]);

  const doc = c.documents[c.active];
  const original = doc && c.original.find((d) => d.name === doc.name);
  const templates = c.templatesForEngine();
  const selectedTemplate = templates.find((item) => item.query === c.query);
  const data = c.result;
  const view: View = data?.document ? c.documentView : c.view;
  const canPreview = Boolean(data?.status === "result" && data.preview != null && data.output);
  const hint = t("Use %tag or #tag for tags. Enclose query literals in single quotes, for example 'hello, '. Modifications are previews until you apply them.");

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(copyText(c.result));
      setCopied(true);
      clearTimeout(copyTimer.current);
      copyTimer.current = setTimeout(() => setCopied(false), 1200);
    } catch {
      c.reportCopyError();
    }
  };

  return (
    <>
      <header className="top">
        <div>
          <h1>{t("TMD query playground")}</h1>
          <p>
            {__TMD_STATIC__ && (
              <>
                <a href="../">tmdspec</a>
                {" · "}
                <a href={c.engine === "mdq" ? "../spec/mdq/" : "../spec/tmdq/"}>{c.engine}</a>
                {" · "}
              </>
            )}
            {t("Explore Markdown and TMD documents with mdq and tmdq.")}
          </p>
        </div>
        <div className="buttons preferences">
          <label className="inline locale">
            <span>{t("Interface language")}</span>
            <select id="locale" aria-label={t("Interface language")} value={c.localeSetting} onChange={(e) => c.setLocaleSetting(e.target.value)}>
              <option value="auto">{t("Automatic")}</option>
              {LOCALES.map((choice) => <option key={choice.id} value={choice.id}>{choice.label}</option>)}
            </select>
          </label>
          <div id="theme-switcher" ref={themeMount} />
        </div>
      </header>

      <main style={{ "--split-columns": columns } as CSSProperties}>
        <section id="left-pane" className="left" aria-label={t("Documents and query")}
          style={{ "--split-rows": rows } as CSSProperties}>
          <section id="documents-pane" className="panel documents">
            <div className="panel-head">
              <h2>{t("Documents")}</h2>
              <div className="buttons">
                <button id="select-all" type="button" className="small" onClick={() => c.selectAll(true)}>{t("Select all")}</button>
                <button id="select-none" type="button" className="small" onClick={() => c.selectAll(false)}>{t("Select none")}</button>
                <label className="button small">
                  {t("Open files")}
                  <input id="upload" type="file" accept=".md,.markdown,.tmd" multiple hidden onChange={(e) => {
                    const files = Array.from(e.target.files || []);
                    e.target.value = "";
                    if (files.length) void c.upload(files);
                  }} />
                </label>
                <button id="reset" type="button" className="small" onClick={() => void c.load()}>{t("Reset demo")}</button>
              </div>
            </div>
            <div id="doc-list" className="doc-list">
              {c.documents.map((d, i) => {
                const initial = c.original.find((o) => o.name === d.name);
                const modified = initial ? initial.content !== d.content : true;
                return (
                  <div className={"doc" + (i === c.active ? " active" : "")} key={d.name}>
                    <input type="checkbox" checked={d.selected} aria-label={t("Include {name}", { name: d.name })}
                      onChange={(e) => c.selectDocument(i, e.target.checked)} />
                    <button type="button" title={t("Edit {name}", { name: d.name })} aria-pressed={i === c.active}
                      onClick={() => c.openDocument(i)}>
                      <bdi dir="auto">{d.name}</bdi>{modified ? " •" : ""}
                    </button>
                  </div>
                );
              })}
            </div>
            <div className="panel-head sub">
              <label id="doc-label" htmlFor="document-editor">{doc ? <bdi dir="auto">{doc.name}</bdi> : t("Document")}</label>
              <div className="buttons">
                <button id="preview-doc" type="button" className="small" disabled={!doc} onClick={() => {
                  c.documentView = "preview";
                  c.previewDocument();
                }}>{t("Preview document")}</button>
                <button id="reset-doc" type="button" className="small" disabled={!original} onClick={() => c.restoreDocument()}>
                  {t("Restore document")}
                </button>
              </div>
            </div>
            <Editor id="document-editor" wrapId="document-wrap" className="document-editor"
              label={t("Document source")} value={doc?.content || ""} revision={c.documentRevision}
              focus={c.sourceFocus && c.sourceFocus.file === doc?.name ? c.sourceFocus : null}
              highlight={highlightMarkdown} onChange={(value) => c.editDocument(value)} />
          </section>

          <Splitter id="split-document-query" direction="vertical"
            label={t("Resize document and query panels")} value={rows} initial={60}
            controls="documents-pane" onChange={setRows} />

          <section className="panel queries">
            <div className="panel-head">
              <h2>{t("Query")}</h2>
              <div className="buttons">
                <label className="inline">
                  <input id="live" type="checkbox" checked={c.live} onChange={(e) => c.setLive(e.target.checked)} />
                  {" "}{t("Update on change")}
                </label>
                <button id="analyze" type="button" className="small" onClick={() => void c.run({ describeOnly: true })}>{t("Describe")}</button>
                <button id="run" type="button" className="small primary" onClick={() => void c.run()}>{t("Run")}</button>
              </div>
            </div>
            <div className="query-controls">
              <label>{t("Language")}
                <select id="engine" dir="ltr" value={c.engine} onChange={(e) => c.setEngine(e.target.value as Engine)}>
                  <option value="tmdq">tmdq</option>
                  <option value="mdq">mdq</option>
                </select>
              </label>
              <label className="grow">{t("Template")}
                <select id="template" value={selectedTemplate ? String(selectedTemplate.index) : ""} onChange={(e) => {
                  if (e.target.value !== "") c.chooseTemplate(Number(e.target.value));
                }}>
                  {(["basic", "complex"] as const).map((category) => (
                    <optgroup key={category} label={t(category === "basic" ? "Basic examples" : "Complex examples")}>
                      {templates.filter((item) => (item.category || "basic") === category).map((item) => (
                        <option key={item.index} value={String(item.index)}>{templateName(item)}</option>
                      ))}
                    </optgroup>
                  ))}
                  <option value="">{t("Custom query")}</option>
                </select>
              </label>
            </div>
            <Editor id="query-editor" wrapId="query-wrap" className="query-editor" label={t("Query")}
              value={c.query} highlight={highlightQuery} onChange={(value) => c.setQuery(value)} />
            <p className="hint">
              {hint.split(/(%tag|#tag|'hello, ')/).map((part, i) =>
                ["%tag", "#tag", "'hello, '"].includes(part)
                  ? <code key={i} dir="ltr">{part}</code>
                  : <Fragment key={i}>{part}</Fragment>)}
            </p>
          </section>
        </section>

        <Splitter id="split-results" direction="horizontal"
          label={t("Resize editor and results panels")} value={columns} initial={50}
          controls="left-pane" onChange={setColumns} />

        <section className="right panel" aria-label={t("Query results")}>
          <div className="panel-head">
            <h2>{t("Results")}</h2>
            <div className="buttons">
              <div id="view-controls" className="buttons" hidden={!canPreview}>
                <button id="view-source" type="button" className="small" aria-pressed={view === "source"} onClick={() => c.setView("source")}>{t("Source")}</button>
                <button id="view-preview" type="button" className="small" aria-pressed={view === "preview"} onClick={() => c.setView("preview")}>{t("Preview")}</button>
              </div>
              <label className="inline">
                <input id="numbering" type="checkbox" checked={c.numbering} onChange={(e) => c.setNumbering(e.target.checked)} />
                {" "}<span>{t("Numbering")}</span>
              </label>
              <button id="copy" type="button" className="small" disabled={!copyText(data)} onClick={() => void copy()}>
                {t(copied ? "Copied" : "Copy")}
              </button>
            </div>
          </div>
          <div id="status" className="status" role="status" aria-live="polite">
            {c.status.key ? t(c.status.key, c.status.values) + (c.status.elapsed !== undefined ? ` · ${t("{elapsed} ms", { elapsed: c.status.elapsed.toLocaleString(languageTag()) })}` : "") : ""}
          </div>
          <div id="result" className="result">
            <Results data={data} view={view} numbering={c.numbering} disabled={c.stale}
              onApply={(changes) => c.applyChanges(changes)}
              onConfirm={(confirmation) => void c.run({ confirmation })} controller={c} />
          </div>
          <details id="plan" className="plan" hidden={!data?.plan || data.status === "plan" || data.status === "blocked"}>
            <summary>{t("Cost analysis")}</summary>
            <div id="plan-content">{data?.plan && <PlanView plan={data.plan} />}</div>
          </details>
        </section>
      </main>
    </>
  );
}
