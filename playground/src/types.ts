// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { Locale } from "./i18n";

export type Engine = "mdquery" | "tmdquery";
export type View = "source" | "preview";

export interface PlaygroundDocument {
  name: string;
  content: string;
  selected: boolean;
}

export interface Template {
  engine: Engine;
  name: string;
  query: string;
  category?: "basic" | "complex";
  documents?: string[];
  translations?: Partial<Record<Locale, string>>;
}

export interface DiffLine {
  type: "same" | "add" | "del";
  text: string;
  oldLine: number | null;
  newLine: number | null;
}

export interface Change {
  name: string;
  before: string;
  after: string;
  created: boolean;
  deleted: boolean;
  diff?: DiffLine[];
}

export interface Plan {
  expensive?: boolean;
  steps: {
    operation: string;
    join?: string;
    source?: string;
    alias?: string;
    estimated_rows: number;
    cost: number;
  }[];
  warnings?: string[];
  estimated_cost: number;
  estimated_rows: number;
  threshold: number;
}

export interface TaskLocation {
  /** One-based line in the displayed result. */
  output: number;
  file: string;
  /** One-based line in the original document. */
  line: number;
  kind: "task" | "heading";
  children?: number[];
}

export interface QueryResult {
  taskMap?: TaskLocation[];
  status: "result" | "diff" | "blocked" | "plan" | "error" | "empty";
  output?: string;
  preview?: string | null;
  warning?: string;
  plan?: Plan;
  elapsed?: number;
  changes?: Change[];
  confirmation?: string;
  error?: string;
  message?: string;
  document?: string;
}
