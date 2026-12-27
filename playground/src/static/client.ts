// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Engine, PlaygroundDocument, QueryResult, Template } from "../types";

interface Demo {
  documents: PlaygroundDocument[];
  templates: Template[];
}

const modules: Partial<Record<Engine, WebAssembly.Module>> = {};
let worker: Worker | null = null;
let busy = false;

function baseUrl(): string {
  return new URL("./", window.location.href).href;
}

export async function loadStaticDemo(): Promise<Demo> {
  const response = await fetch(new URL("demo.json", baseUrl()));
  if (!response.ok) throw new Error("Could not load the demo documents.");
  const data = await response.json() as Demo;
  const date = new Date();
  const shift = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate()) - Date.UTC(2026, 11, 27);
  for (const doc of data.documents) {
    if (doc.name.endsWith(".tmd")) {
      doc.content = doc.content.replace(/\b\d{4}-\d{2}-\d{2}\b/g, (d) => {
        const time = Date.parse(d + "T00:00:00Z");
        return Number.isNaN(time) ? d : new Date(time + shift).toISOString().slice(0, 10);
      });
    }
  }
  return data;
}

export function runStaticQuery(
  body: { engine: Engine; query: string; documents: { name: string; content: string }[]; confirmation?: string; describeOnly?: boolean },
  signal: AbortSignal,
): Promise<QueryResult> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Query cancelled.", "AbortError"));
      return;
    }
    if (busy && worker) {
      worker.terminate();
      worker = null;
    }
    if (!worker) {
      worker = new Worker(new URL("./worker.js", import.meta.url), { type: "module" });
    }
    const current = worker;
    busy = true;
    let finished = false;
    let timer: ReturnType<typeof setTimeout>;

    const finish = (terminate: boolean) => {
      finished = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      current.onmessage = null;
      current.onerror = null;
      if (worker === current) {
        busy = false;
        if (terminate) {
          current.terminate();
          worker = null;
        }
      } else if (terminate) {
        current.terminate();
      }
    };
    const abort = () => {
      if (finished) return;
      finish(true);
      reject(new DOMException("Query cancelled.", "AbortError"));
    };
    const timeout = (ms: number, message: string) => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (finished) return;
        finish(true);
        resolve({ status: "error", error: message });
      }, ms);
    };
    signal.addEventListener("abort", abort, { once: true });
    timeout(60000, "The query engine took too long to load.");
    current.onmessage = (event) => {
      const data = event.data;
      if (data.type === "module") {
        modules[data.engine as Engine] = data.module;
      } else if (data.type === "started") {
        timeout(5000, "The query exceeded the time limit and was stopped.");
      } else if (data.type === "result") {
        finish(false);
        resolve(data.result as QueryResult);
      }
    };
    current.onerror = (event) => {
      finish(true);
      reject(new Error(event.message || "Could not start the query engine."));
    };
    current.postMessage({ body, base: baseUrl(), modules });
  });
}
