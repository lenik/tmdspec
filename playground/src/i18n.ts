// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { ar } from "./locales/ar";
import { de } from "./locales/de";
import { es } from "./locales/es";
import { fr } from "./locales/fr";
import { it } from "./locales/it";
import { ja } from "./locales/ja";
import { ko } from "./locales/ko";
import { ru } from "./locales/ru";
import { zh_CN } from "./locales/zh_CN";
import { zh_TW } from "./locales/zh_TW";

export type Locale = "en" | "fr" | "it" | "de" | "es" | "ru" | "zh_CN" | "zh_TW" | "ja" | "ko" | "ar";

export const LOCALES: readonly { id: Locale; label: string; lang: string; rtl?: boolean }[] = [
  { id: "en", label: "English", lang: "en" },
  { id: "fr", label: "Français", lang: "fr" },
  { id: "it", label: "Italiano", lang: "it" },
  { id: "de", label: "Deutsch", lang: "de" },
  { id: "es", label: "Español", lang: "es" },
  { id: "ru", label: "Русский", lang: "ru" },
  { id: "zh_CN", label: "简体中文", lang: "zh-CN" },
  { id: "zh_TW", label: "繁體中文", lang: "zh-TW" },
  { id: "ja", label: "日本語", lang: "ja" },
  { id: "ko", label: "한국어", lang: "ko" },
  { id: "ar", label: "العربية", lang: "ar", rtl: true },
];

export const messages: Record<Locale, Record<string, string>> = {
  en: Object.fromEntries(Object.keys(zh_CN).map((k) => [k, k])),
  fr,
  it,
  de,
  es,
  ru,
  zh_CN,
  zh_TW,
  ja,
  ko,
  ar,
};

let current: Locale = "en";

export function normalizeLocale(value: unknown): Locale | null {
  const s = String(value || "").trim().replace(/-/g, "_").toLowerCase();
  if (s === "zh_tw" || s === "zh_hk" || s === "zh_mo" || s.startsWith("zh_hant")) return "zh_TW";
  if (s === "zh" || s.startsWith("zh_")) return "zh_CN";
  const base = s.split(/[_.@]/)[0];
  for (const locale of LOCALES) {
    if (locale.id === base) return locale.id;
  }
  return null;
}

export function resolveLocale(setting: string, preferred: readonly string[] = []): Locale {
  const direct = normalizeLocale(setting);
  if (direct) return direct;
  for (const p of preferred) {
    const found = normalizeLocale(p);
    if (found) return found;
  }
  return "en";
}

export function setLocale(locale: string): Locale {
  current = normalizeLocale(locale) || "en";
  return current;
}

export function getLocale(): Locale {
  return current;
}

export function languageTag(): string {
  return LOCALES.find((l) => l.id === current)!.lang;
}

export function textDirection(): "ltr" | "rtl" {
  return LOCALES.find((l) => l.id === current)!.rtl ? "rtl" : "ltr";
}

export function t(key: string, values: Record<string, string | number> = {}): string {
  const text = Object.hasOwn(messages[current], key) ? messages[current][key] : key;
  return text.replace(/\{(\w+)\}/g, (m, name: string) => Object.hasOwn(values, name) ? String(values[name]) : m);
}

const dynamicMessages: [RegExp, string, string[]][] = [
  [/^This query starts with (mdquery|tmdquery); select \1 or remove the command name\.$/,
    "This query starts with {prefix}; select {prefix} or remove the command name.", ["prefix"]],
  [/^(.+) is not available in the playground\.$/s, "{name} is not available in the playground.", ["name"]],
  [/^Duplicate document: (.+)$/s, "Duplicate document: {name}", ["name"]],
  [/^The query stopped with exit status (.+)\.$/s, "The query stopped with exit status {code}.", ["code"]],
  [/^(.+) was not found\. Build it with: cargo build --workspace$/s,
    "{name} was not found. Build it with: cargo build --workspace", ["name"]],
  [/^(.+): choose a \.md, \.markdown, or \.tmd file\.$/s, "{name}: choose a .md, .markdown, or .tmd file.", ["name"]],
  [/^(.+): the file is larger than 1 MB\.$/s, "{name}: the file is larger than 1 MB.", ["name"]],
  [/^(hash join|nested loop join|cartesian product) with (.+) examines approximately (.+) pairs$/s,
    "{operation} with {source} examines approximately {count} pairs", ["operation", "source", "count"]],
  [/^the query requires approximately (.+) operations$/s,
    "the query requires approximately {count} operations", ["count"]],
];

/** Translate messages returned by the playground, preserving unknown diagnostics. */
export function translateMessage(message: string): string {
  if (Object.hasOwn(messages[current], message)) return t(message);
  if (message === "Failed to fetch" || message === "Load failed" ||
      message === "NetworkError when attempting to fetch resource.") {
    return t("Could not connect to the playground server.");
  }
  for (const [pattern, key, names] of dynamicMessages) {
    const match = pattern.exec(message);
    if (!match) continue;
    const values: Record<string, string> = {};
    names.forEach((name, i) => {
      values[name] = name === "operation" ? t(match[i + 1]) : match[i + 1];
    });
    return t(key, values);
  }
  return message;
}
