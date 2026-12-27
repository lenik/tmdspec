// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { diffLines, splitQuery } from "../shared.js";
import { LOCALES, resolveLocale, setLocale } from "./i18n";
import type { Change, Engine, PlaygroundDocument, QueryResult, Template, View } from "./types";
import { applyTaskAction, locations, type TaskAction } from "./task-edit";

export function stored(key: string, fallback: string): string {
  try { return localStorage.getItem(key) ?? fallback; } catch { return fallback; }
}

export function store(key: string, value: string): void {
  try { localStorage.setItem(key, value); } catch { /* Preferences last for this session. */ }
}

export interface Status {
  key: string;
  values?: Record<string, string | number>;
  elapsed?: number;
}

export function copyText(data: QueryResult | null): string {
  if (!data) return "";
  if (data.status === "diff") {
    return (data.changes || []).map((c) => {
      const lines = diffLines(c.before, c.after).map((d) =>
        (d.type === "add" ? "+" : d.type === "del" ? "-" : " ") + d.text);
      return [`--- ${c.name}`, `+++ ${c.name}`, ...lines].join("\n");
    }).join("\n");
  }
  if (data.status === "plan") return JSON.stringify(data.plan, null, 2);
  return data.output || "";
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export class PlaygroundController {
  documents: PlaygroundDocument[] = [];
  original: PlaygroundDocument[] = [];
  templates: Template[] = [];
  active = 0;
  engine: Engine = "tmdq";
  query = "";
  live = true;
  result: QueryResult | null = null;
  status: Status = { key: "Loading…" };
  stale = false;
  view: View = "preview";
  documentView: View = "preview";
  documentPreview = false;
  documentRevision = 0;
  sourceFocus: { file: string; line: number; revision: number } | null = null;
  private previewEditable = true;
  numbering = stored("tmd-playground-numbering", "false") === "true";
  localeSetting = "auto";

  private sequence = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private request: AbortController | null = null;
  private listeners = new Set<() => void>();
  private version = 0;

  constructor() {
    const locale = stored("tmd-playground-locale", "auto");
    this.localeSetting = LOCALES.some((l) => l.id === locale) ? locale : "auto";
    this.applyLocale();
  }

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  snapshot = (): number => this.version;

  private emit(): void {
    this.version++;
    for (const listener of this.listeners) listener();
  }

  private applyLocale(): void {
    setLocale(resolveLocale(this.localeSetting, navigator.languages?.length ? navigator.languages : [navigator.language]));
  }

  setLocaleSetting(value: string): void {
    this.localeSetting = value;
    store("tmd-playground-locale", value);
    this.applyLocale();
    this.emit();
  }

  templatesForEngine(): (Template & { index: number })[] {
    return this.templates
      .map((template, index) => ({ ...template, index }))
      .filter((template) => template.engine === this.engine);
  }

  private invalidate(): void {
    this.sequence++;
    clearTimeout(this.timer);
    this.request?.abort();
    this.request = null;
    this.stale = true;
  }

  dispose(): void {
    this.invalidate();
  }

  private show(data: QueryResult): void {
    this.result = data;
    this.stale = false;
    this.previewEditable = true;
    const elapsed = data.elapsed;
    switch (data.status) {
      case "result":
        this.status = data.document
          ? { key: "Document preview: {name}", values: { name: data.document } }
          : { key: "Completed", elapsed };
        break;
      case "diff": {
        const count = data.changes?.length || 0;
        this.status = count
          ? { key: count === 1 ? "Preview of changes to {count} document" : "Preview of changes to {count} documents", values: { count }, elapsed }
          : { key: "No document changes", elapsed };
        break;
      }
      case "blocked": this.status = { key: "Waiting for confirmation" }; break;
      case "plan": this.status = { key: "Cost analysis", elapsed }; break;
      case "error": this.status = { key: "Error" }; break;
      default: this.status = { key: "" };
    }
    this.emit();
  }

  private changed(immediate = false): void {
    this.invalidate();
    this.previewEditable = false;
    if (this.documentPreview && this.documents[this.active]) {
      this.previewDocument();
      return;
    }
    this.documentPreview = false;
    if (this.live) {
      this.status = { key: "Updating…" };
      this.timer = setTimeout(() => { void this.run(); }, immediate ? 0 : 300);
    } else {
      this.status = { key: "Changes pending. Select Run to update the results." };
    }
    this.emit();
  }

  async run(options: { describeOnly?: boolean; confirmation?: string } = {}): Promise<void> {
    this.invalidate();
    this.documentPreview = false;
    const sequence = this.sequence;
    const query = this.query;
    if (!query.trim()) {
      this.show({ status: "empty", message: "Enter a query." });
      return;
    }
    try {
      splitQuery(query, this.engine);
    } catch (error) {
      this.show({ status: "error", error: errorMessage(error) });
      return;
    }
    const request = new AbortController();
    this.request = request;
    this.status = { key: "Running…" };
    this.emit();
    try {
      const body = {
        engine: this.engine,
        query,
        documents: this.documents.filter((d) => d.selected).map(({ name, content }) => ({ name, content })),
        confirmation: options.confirmation,
        describeOnly: Boolean(options.describeOnly),
      };
      let data: QueryResult;
      if (__TMD_STATIC__) {
        const { runStaticQuery } = await import("./static/client");
        data = await runStaticQuery(body, request.signal);
      } else {
        const response = await fetch("/api/query", {
          method: "POST",
          headers: { "Content-Type": "application/json", "X-TMD-Playground": "1" },
          body: JSON.stringify(body),
          signal: request.signal,
        });
        data = await response.json() as QueryResult;
      }
      if (sequence !== this.sequence) return;
      this.request = null;
      this.show(data);
    } catch (error) {
      if ((error instanceof Error && error.name === "AbortError") || sequence !== this.sequence) return;
      this.show({ status: "error", error: errorMessage(error) });
    }
  }

  async load(): Promise<void> {
    this.invalidate();
    const sequence = this.sequence;
    try {
      let data: { documents: PlaygroundDocument[]; templates: Template[] };
      if (__TMD_STATIC__) {
        const { loadStaticDemo } = await import("./static/client");
        data = await loadStaticDemo();
      } else {
        const response = await fetch("/api/demo");
        if (!response.ok) throw new Error("Could not load the demo documents.");
        data = await response.json() as { documents: PlaygroundDocument[]; templates: Template[] };
      }
      if (sequence !== this.sequence) return;
      this.documents = data.documents.map((d) => ({ ...d }));
      this.original = data.documents.map((d) => ({ ...d }));
      this.templates = data.templates;
      this.active = 0;
      this.engine = "tmdq";
      this.documentPreview = false;
      const first = this.templatesForEngine()[0];
      if (first) {
        const tmd = this.documents.findIndex((d) => d.name.endsWith(".tmd"));
        if (tmd >= 0) this.active = tmd;
        this.chooseTemplate(first.index);
      } else {
        this.emit();
      }
    } catch (error) {
      if (sequence === this.sequence) this.show({ status: "error", error: errorMessage(error) });
    }
  }

  chooseTemplate(index: number): void {
    const template = this.templates[index];
    if (!template) return;
    this.documentPreview = false;
    this.query = template.query;
    const words = new Set([...template.query.split(/[\s,()]+/), ...(template.documents || [])]);
    for (const doc of this.documents) {
      if (words.has(doc.name)) doc.selected = true;
    }
    const first = this.documents.findIndex((d) => words.has(d.name));
    if (first >= 0) {
      this.active = first;
      this.documentRevision++;
    }
    this.changed(true);
  }

  setEngine(engine: Engine): void {
    this.engine = engine;
    const first = this.templatesForEngine()[0];
    if (first) this.chooseTemplate(first.index);
    else this.emit();
  }

  setQuery(query: string): void {
    this.query = query;
    this.documentPreview = false;
    this.changed();
  }

  editDocument(content: string): void {
    const doc = this.documents[this.active];
    if (!doc) return;
    doc.content = content;
    this.changed();
  }

  canEditPreview(): boolean {
    return this.previewEditable && this.result?.status === "result";
  }

  revealTask(outputLine: number, focus = false): void {
    const data = this.result;
    if (!data || !this.canEditPreview()) return;
    const location = locations(data, this.documents).find((m) => m.output === outputLine);
    if (!location) return;
    this.focusSource(location.file, location.line);
    this.emit();
    if (focus) {
      requestAnimationFrame(() => document.getElementById("document-editor")?.focus({ preventScroll: true }));
    }
  }

  private focusSource(file: string, line: number): void {
    const index = this.documents.findIndex((d) => d.name === file);
    if (index < 0) return;
    if (this.active !== index) {
      this.active = index;
      this.documentRevision++;
    }
    this.sourceFocus = { file, line, revision: (this.sourceFocus?.revision || 0) + 1 };
  }

  editPreviewTask(outputLine: number, action: TaskAction): void {
    if (!this.canEditPreview() || !this.result) return;
    const edited = applyTaskAction(this.result, this.documents, outputLine, action);
    if (!edited) return;
    this.documents = edited.documents;
    this.focusSource(edited.file, edited.line);
    this.result = edited.result;
    if (this.documentPreview) {
      this.invalidate();
      this.previewDocument();
      return;
    }
    this.invalidate();
    if (this.live && !this.result.plan?.expensive) {
      this.stale = false;
      this.status = { key: "Updating…" };
      const sequence = this.sequence;
      this.timer = setTimeout(() => {
        if (sequence === this.sequence) void this.run();
      }, 300);
    } else {
      this.stale = true;
      this.status = { key: "Changes pending. Select Run to update the results." };
    }
    this.previewEditable = true;
    this.emit();
  }

  openDocument(index: number): void {
    this.active = index;
    this.documentRevision++;
    if (this.documentPreview) this.previewDocument();
    else this.emit();
  }

  selectDocument(index: number, selected: boolean): void {
    this.documents[index].selected = selected;
    this.changed();
  }

  selectAll(selected: boolean): void {
    for (const doc of this.documents) doc.selected = selected;
    this.changed();
  }

  restoreDocument(): void {
    const doc = this.documents[this.active];
    const original = doc && this.original.find((d) => d.name === doc.name);
    if (doc && original) {
      doc.content = original.content;
      this.documentRevision++;
      this.changed();
    }
  }

  previewDocument(): void {
    const doc = this.documents[this.active];
    if (!doc) return;
    this.invalidate();
    if (!this.documentPreview) this.documentView = "preview";
    this.documentPreview = true;
    this.show({ status: "result", output: doc.content, preview: "", document: doc.name });
  }

  async upload(files: File[]): Promise<void> {
    try {
      for (const file of files) {
        if (!/\.(md|markdown|tmd)$/i.test(file.name)) {
          throw new Error(`${file.name}: choose a .md, .markdown, or .tmd file.`);
        }
        if (file.size > 1024 * 1024) {
          throw new Error(`${file.name}: the file is larger than 1 MB.`);
        }
        let name = file.name.replace(/[^\p{L}\p{N}_.-]/gu, "_").replace(/^[.-]+/, "_");
        name = name.replace(/\.(md|markdown|tmd)$/i, (ext) => ext.toLowerCase());
        const content = await file.text();
        const base = name.replace(/\.(md|markdown|tmd)$/, "");
        const ext = name.slice(base.length);
        let n = 2;
        while (this.documents.some((d) => d.name === name)) name = `${base}-${n++}${ext}`;
        this.documents.push({ name, content, selected: true });
        this.active = this.documents.length - 1;
        this.documentRevision++;
      }
      this.changed();
    } catch (error) {
      this.invalidate();
      this.documentPreview = false;
      this.show({ status: "error", error: errorMessage(error) });
    }
  }

  applyChanges(changes: Change[]): void {
    if (this.stale) return;
    for (const change of changes) {
      const index = this.documents.findIndex((d) => d.name === change.name);
      if (change.deleted) {
        if (index >= 0) this.documents.splice(index, 1);
      } else if (index >= 0) {
        this.documents[index].content = change.after;
      } else {
        this.documents.push({ name: change.name, content: change.after, selected: true });
      }
    }
    this.active = Math.max(0, Math.min(this.active, this.documents.length - 1));
    this.documentRevision++;
    this.changed();
  }

  setLive(live: boolean): void {
    this.live = live;
    if (live) this.changed(true);
    else {
      this.invalidate();
      this.status = { key: "Automatic updates are off." };
      this.emit();
    }
  }

  setView(view: View): void {
    if (this.documentPreview) this.documentView = view;
    else this.view = view;
    this.emit();
  }

  setNumbering(numbering: boolean): void {
    this.numbering = numbering;
    store("tmd-playground-numbering", String(numbering));
    if (numbering && this.result?.status === "result" && this.result.preview != null) {
      if (this.documentPreview) this.documentView = "preview";
      else this.view = "preview";
    }
    this.emit();
  }

  reportCopyError(): void {
    this.status = { key: "Could not copy to the clipboard." };
    this.emit();
  }
}
