// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import type { PlaygroundDocument, QueryResult, TaskLocation } from "./types";

export type TaskState = "open" | "done" | "closed" | "cancelled";

export type TaskAction =
  | { type: "toggle" }
  | { type: "state"; state: TaskState }
  | { type: "priority"; priority: number }
  | { type: "private" }
  | { type: "delete" };

const MARKS: Record<TaskState, string> = { open: " ", done: "x", closed: "-", cancelled: "/" };
const TASK = /^((?:[ \t]*>[ \t]?)*[ \t]*)((?:[-*+]|\d+[.)])[ \t]+)\[([ xX\-\/])\](?=[ \t\r]|$)/;

export function taskMarker(line: string): { index: number; state: TaskState; indent: number } | null {
  const m = TASK.exec(line);
  if (!m) return null;
  const index = m[1].length + m[2].length + 1;
  const ch = m[3];
  const state: TaskState = ch === " " ? "open" : ch === "-" ? "closed" : ch === "/" ? "cancelled" : "done";
  return { index, state, indent: width(m[1]) };
}

function width(s: string): number {
  let n = 0;
  for (const c of s) n += c === "\t" ? 4 : 1;
  return n;
}

function indentOf(line: string): number {
  return width(/^[ \t]*/.exec(line)![0]);
}

/** Split into lines while retaining each line's original ending. */
export function splitLines(text: string): string[] {
  return text.match(/[^\n]*\n|[^\n]+$/g) || [];
}

function parts(chunk: string): [string, string] {
  const m = /\r?\n$/.exec(chunk);
  return m ? [chunk.slice(0, m.index), m[0]] : [chunk, ""];
}

export function lineAt(text: string, line: number): string {
  return parts(splitLines(text)[line - 1] || "")[0];
}

function replaceLine(text: string, line: number, edit: (line: string) => string): string {
  const lines = splitLines(text);
  if (line < 1 || line > lines.length) return text;
  const [body, ending] = parts(lines[line - 1]);
  lines[line - 1] = edit(body) + ending;
  return lines.join("");
}

export function setMarker(line: string, state: TaskState): string {
  const marker = taskMarker(line);
  if (!marker) return line;
  return line.slice(0, marker.index) + MARKS[state] + line.slice(marker.index + 1);
}

interface Suffix {
  text: string;
  mods: string[];
  fields: { key: string; value: string; raw: string }[];
  id: string;
}

function parseSuffix(line: string): Suffix {
  let rest = line.trimEnd();
  let id = "";
  const idMatch = /(?:^|[ \t]+)(\^[A-Za-z0-9_-]+)$/.exec(rest);
  if (idMatch) {
    id = idMatch[1];
    rest = rest.slice(0, idMatch.index);
  }
  const fields: Suffix["fields"] = [];
  while (true) {
    const m = /(?:^|[ \t]+|(?<=[}\]]))(\[[ \t]*([A-Za-z_][A-Za-z0-9_-]*)[ \t]*::[ \t]*([^\[\]]*?)[ \t]*\])$/.exec(rest);
    if (!m) break;
    fields.unshift({ key: m[2], value: m[3], raw: m[1] });
    rest = rest.slice(0, m.index);
  }
  const mods: string[] = [];
  while (true) {
    const m = /(?:^|[ \t]+|(?<=\}))(\{[^{}]+\})[ \t]*$/.exec(rest);
    if (!m) break;
    mods.unshift(m[1]);
    rest = rest.slice(0, m.index);
  }
  return { text: rest.trimEnd(), mods, fields, id };
}

function serialize(s: Suffix): string {
  return [s.text, ...s.mods, ...s.fields.map((f) => f.raw), s.id].filter(Boolean).join(" ");
}

function setField(s: Suffix, key: string, value: string | null): void {
  const index = s.fields.findIndex((f) => f.key === key);
  if (value === null) {
    s.fields = s.fields.filter((f) => f.key !== key);
    return;
  }
  const field = { key, value, raw: `[ ${key}:: ${value} ]` };
  if (index >= 0) s.fields[index] = field;
  else s.fields.push(field);
}

function timestamp(date = new Date()): string {
  const p = (n: number) => String(n).padStart(2, "0");
  return `${date.getFullYear()}-${p(date.getMonth() + 1)}-${p(date.getDate())} ${p(date.getHours())}:${p(date.getMinutes())}`;
}

export function editTaskLine(line: string, action: TaskAction, now = new Date()): string {
  const marker = taskMarker(line);
  if (!marker) return line;
  const s = parseSuffix(line);
  if (action.type === "toggle" || action.type === "state") {
    const state = action.type === "toggle" ? (marker.state === "open" ? "done" : "open") : action.state;
    if (state === marker.state) return line;
    const stamp = timestamp(now);
    if (!s.fields.some((f) => f.key === "created")) setField(s, "created", stamp);
    if (state === "done") {
      setField(s, "cancelled", null);
      if (!s.fields.some((f) => f.key === "completion")) setField(s, "completion", stamp);
    } else if (state === "cancelled") {
      setField(s, "completion", null);
      if (!s.fields.some((f) => f.key === "cancelled")) setField(s, "cancelled", stamp);
    } else if (state === "open") {
      setField(s, "completion", null);
      setField(s, "cancelled", null);
    }
    return setMarker(serialize(s), state);
  }
  if (action.type === "priority") {
    setField(s, "priority", action.priority ? String(action.priority) : null);
    return serialize(s);
  }
  if (action.type === "private") {
    const isPrivate = s.mods.some((m) => /(?:^|[{\s])\.private(?=[\s}])/.test(m));
    if (isPrivate) {
      s.mods = s.mods
        .map((m) => "{" + m.slice(1, -1).trim().split(/\s+/).filter((x) => x !== ".private").join(" ") + "}")
        .filter((m) => m !== "{}");
    } else {
      s.mods.push("{.private}");
    }
    return serialize(s);
  }
  return line;
}

/** Exclusive end index (zero-based) of a task and its nested content. */
export function taskEnd(lines: string[], start: number): number {
  const marker = taskMarker(parts(lines[start] || "")[0]);
  if (!marker) return start + 1;
  let end = start + 1;
  for (let i = start + 1; i < lines.length; i++) {
    const body = parts(lines[i])[0];
    if (!body.trim()) continue;
    if (indentOf(body) <= marker.indent) break;
    end = i + 1;
  }
  return end;
}

export function locations(data: QueryResult, documents: PlaygroundDocument[]): TaskLocation[] {
  if (data.document) {
    const doc = documents.find((d) => d.name === data.document);
    if (!doc) return [];
    return splitLines(doc.content).flatMap((line, i) =>
      taskMarker(parts(line)[0]) ? [{ output: i + 1, file: doc.name, line: i + 1, kind: "task" as const }] : []);
  }
  return data.taskMap || [];
}

export function locationState(location: TaskLocation, documents: PlaygroundDocument[]): TaskState | null {
  const doc = documents.find((d) => d.name === location.file);
  if (!doc) return null;
  const lines = splitLines(doc.content);
  if (location.kind === "heading") {
    const states = (location.children || [])
      .map((l) => taskMarker(parts(lines[l - 1] || "")[0])?.state)
      .filter((s): s is TaskState => Boolean(s));
    if (!states.length) return null;
    return states.every((s) => s === states[0]) ? states[0] : "open";
  }
  return taskMarker(parts(lines[location.line - 1] || "")[0])?.state ?? null;
}

/** Display the actual source state of interactive tasks in the preview. */
export function previewSource(data: QueryResult, documents: PlaygroundDocument[]): string {
  const output = data.output || "";
  if (data.document || !data.taskMap?.length) return output;
  const lines = splitLines(output);
  for (const location of data.taskMap) {
    const i = location.output - 1;
    if (i < 0 || i >= lines.length) continue;
    const state = locationState(location, documents);
    if (state) lines[i] = setMarker(lines[i], state);
  }
  return lines.join("");
}

export interface EditResult {
  documents: PlaygroundDocument[];
  result: QueryResult;
  file: string;
  line: number;
}

export function applyTaskAction(
  data: QueryResult,
  documents: PlaygroundDocument[],
  outputLine: number,
  action: TaskAction,
): EditResult | null {
  const map = locations(data, documents);
  const location = map.find((m) => m.output === outputLine);
  if (!location) return null;
  const doc = documents.find((d) => d.name === location.file);
  if (!doc) return null;
  const current = locationState(location, documents);
  if (!current) return null;

  const targets = new Set(location.kind === "heading" ? location.children || [] : [location.line]);
  let content = doc.content;
  const nextDocs = documents.map((d) => ({ ...d }));

  if (action.type === "delete") {
    if (location.kind === "heading") return null;
    const source = splitLines(content);
    const start = location.line - 1;
    const end = taskEnd(source, start);
    const removed = new Set<number>();
    for (let l = start + 1; l <= end; l++) removed.add(l);
    content = [...source.slice(0, start), ...source.slice(end)].join("");

    // Remove every displayed occurrence of the deleted task and its descendants.
    const output = splitLines(data.output || "");
    const drop = new Set<number>();
    for (const m of map) {
      if (m.file !== doc.name || m.kind !== "task" || !removed.has(m.line)) continue;
      const i = m.output - 1;
      // A projected row represents only its own task; its text may span several lines.
      drop.add(i);
      const marker = taskMarker(parts(output[i] || "")[0]);
      if (!marker) continue;
      const stop = taskEnd(output, i);
      for (let j = i + 1; j < stop; j++) {
        const child = map.find((x) => x.output === j + 1);
        if (child) {
          if (child.file === doc.name && child.kind === "task" && removed.has(child.line)) drop.add(j);
        } else {
          drop.add(j);
        }
      }
    }
    const outputShifts: number[] = [];
    let removedOutput = 0;
    for (let i = 0; i < output.length; i++) {
      outputShifts[i] = removedOutput;
      if (drop.has(i)) removedOutput++;
    }
    const shiftSource = (l: number) => l - [...removed].filter((r) => r < l).length;
    const taskMap = map
      .filter((m) => !drop.has(m.output - 1))
      .map((m) => ({
        ...m,
        output: m.output - (outputShifts[m.output - 1] || 0),
        line: m.file === doc.name ? shiftSource(m.line) : m.line,
        ...(m.children
          ? { children: m.file === doc.name ? m.children.filter((l) => !removed.has(l)).map(shiftSource) : m.children }
          : {}),
      }));
    nextDocs.find((d) => d.name === doc.name)!.content = content;
    const nextOutput = output.filter((_, i) => !drop.has(i)).join("");
    return {
      documents: nextDocs,
      result: { ...data, output: updateHeadings(nextOutput, taskMap, nextDocs), taskMap },
      file: doc.name,
      line: Math.max(1, Math.min(location.line, splitLines(content).length)),
    };
  }

  if (location.kind === "heading" && (action.type === "priority" || action.type === "private")) return null;
  const effective: TaskAction = action.type === "toggle"
    ? { type: "state", state: current === "open" ? "done" : "open" }
    : action;
  const now = new Date();
  for (const l of targets) content = replaceLine(content, l, (line) => editTaskLine(line, effective, now));
  nextDocs.find((d) => d.name === doc.name)!.content = content;

  let output = data.output || "";
  for (const m of map) {
    if (m.file !== doc.name || m.kind !== "task" || !targets.has(m.line)) continue;
    output = replaceLine(output, m.output, (line) => {
      if (data.document) return lineAt(content, m.line);
      if (effective.type === "state") {
        // Preserve the query's selected fields while updating the displayed state.
        const suffix = parseSuffix(line);
        if (suffix.fields.some((f) => ["completion", "cancelled"].includes(f.key))) {
          const updated = parseSuffix(lineAt(content, m.line));
          suffix.fields = suffix.fields.filter((f) => !["completion", "cancelled"].includes(f.key));
          for (const f of updated.fields) {
            if (["completion", "cancelled"].includes(f.key)) suffix.fields.push(f);
          }
          return setMarker(serialize(suffix), effective.state);
        }
        return setMarker(line, effective.state);
      }
      if (effective.type === "priority") {
        const suffix = parseSuffix(line);
        if (suffix.fields.some((f) => f.key === "priority")) {
          setField(suffix, "priority", effective.priority ? String(effective.priority) : null);
          return serialize(suffix);
        }
      }
      return line;
    });
  }
  if (data.document) output = content;
  const taskMap = map;
  return {
    documents: nextDocs,
    result: { ...data, output: updateHeadings(output, taskMap, nextDocs), taskMap },
    file: doc.name,
    line: location.line,
  };
}

function updateHeadings(output: string, map: TaskLocation[], documents: PlaygroundDocument[]): string {
  for (const m of map) {
    if (m.kind !== "heading") continue;
    const state = locationState(m, documents) || "open";
    output = replaceLine(output, m.output, (line) => setMarker(line, state));
  }
  return output;
}
