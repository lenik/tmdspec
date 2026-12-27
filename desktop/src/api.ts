// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Plan } from "../../playground/src/types";

export type Engine = "mdq" | "tmdq";

export interface Initial {
  engine: Engine;
  query: string;
  args: string[] | null;
  cwd: string;
  limited: boolean;
}

export interface Input {
  id: number;
  engine: Engine;
  args: string[];
  project: string | null;
  paths: string[];
  hidden: boolean;
  confirmed: boolean;
  describe: boolean;
}

export interface Summary {
  status: "result" | "plan" | "blocked";
  id: number;
  total?: number;
  elapsed: number;
  plan?: Plan;
  pending?: boolean;
  warning?: string;
  canUndo?: boolean;
}

export interface Target {
  index: number;
  file: string;
  display: string;
  line: number;
  kind: string;
  state: string | null;
  editable: boolean;
  source: string;
}

export interface Item {
  index: number;
  text: string;
  markdown: boolean;
  depth: number;
  targets: Target[];
}

export interface Progress {
  id: number;
  phase: string;
  done: number;
  total: number;
  detail: string;
  running: boolean;
}

export interface SourceDocument {
  file: string;
  display: string;
  line: number;
  content: string;
}

declare global {
  interface Window {
    __TAURI_INTERNALS__?: {
      invoke<T>(command: string, args?: Record<string, unknown>): Promise<T>;
    };
  }
}

export async function call<T>(command: string, args: Record<string, unknown> = {}): Promise<T> {
  try {
    if (window.__TAURI_INTERNALS__) {
      return await window.__TAURI_INTERNALS__.invoke<T>(command, args);
    }
    // The development server can forward calls to a local test backend.
    const response = await fetch("/api/" + command, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(args),
    });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || response.statusText);
    return data as T;
  } catch (e) {
    throw new Error(typeof e === "string" ? e : e instanceof Error ? e.message : String(e));
  }
}
