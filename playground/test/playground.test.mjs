// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { createServer, loadDemo } from "../server.mjs";
import ts from "typescript";

const modules = new Map();
async function loadModule(url) {
  if (modules.has(url.href)) return modules.get(url.href);
  const source = fs.readFileSync(url, "utf8");
  let compiled = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2020 },
  }).outputText;
  const parsed = ts.createSourceFile(url.pathname, compiled, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
  const replacements = [];
  for (const statement of parsed.statements) {
    if (!ts.isImportDeclaration(statement) && !ts.isExportDeclaration(statement)) continue;
    const specifier = statement.moduleSpecifier;
    if (!specifier || !ts.isStringLiteral(specifier) || !specifier.text.startsWith(".")) continue;
    let target = new URL(specifier.text, url);
    if (!fs.existsSync(target)) target = new URL(target.href + ".ts");
    const resolved = await loadModule(target);
    replacements.push({ start: specifier.getStart(parsed), end: specifier.getEnd(), text: JSON.stringify(resolved) });
  }
  for (const r of replacements.sort((a, b) => b.start - a.start)) {
    compiled = compiled.slice(0, r.start) + r.text + compiled.slice(r.end);
  }
  const result = `data:text/javascript;base64,${Buffer.from(compiled).toString("base64")}`;
  modules.set(url.href, result);
  return result;
}
const { LOCALES, messages, resolveLocale, normalizeLocale, setLocale, getLocale, languageTag, textDirection, t, translateMessage } =
  await import(await loadModule(new URL("../src/i18n.ts", import.meta.url)));

const expectedLocales = [
  ["en", "English", "en"],
  ["fr", "Français", "fr"],
  ["it", "Italiano", "it"],
  ["de", "Deutsch", "de"],
  ["es", "Español", "es"],
  ["ru", "Русский", "ru"],
  ["zh_CN", "简体中文", "zh-CN"],
  ["zh_TW", "繁體中文", "zh-TW"],
  ["ja", "日本語", "ja"],
  ["ko", "한국어", "ko"],
  ["ar", "العربية", "ar"],
];

const additionalTemplates = [
  "Combine text functions",
  "Show first and last list items",
  "Join tags with a separator",
  "Replace missing values",
  "Count words",
  "Show unique values",
  "Paginate results",
  "Select several priorities",
  "Filter by a range",
  "Find tasks without dates",
  "Match the beginning of text",
  "Match the end of text",
  "Show parent tasks",
  "Show tasks with their sections",
  "Group tasks by assignee",
  "Group tasks by state",
  "Count nodes by document",
  "Summarize grouped tasks",
  "Show individual list items",
];

test("translations cover templates and static interface text", async () => {
  const { templates } = await loadDemo();
  const html = fs.readFileSync(new URL("../index.html", import.meta.url), "utf8");
  assert.deepEqual(LOCALES.map(({ id, label, lang }) => [id, label, lang]), expectedLocales);
  assert.deepEqual(Object.keys(messages), expectedLocales.map(([id]) => id));

  const interfaceKeys = new Set();
  for (const file of ["App.tsx", "controller.ts", "Editor.tsx", "Results.tsx"]) {
    const text = fs.readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
    const parsed = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true,
      file.endsWith(".tsx") ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
    const visit = (node) => {
      if (ts.isCallExpression(node) && ts.isIdentifier(node.expression) && node.expression.text === "t" &&
          node.arguments[0] && ts.isStringLiteral(node.arguments[0])) {
        interfaceKeys.add(node.arguments[0].text);
      }
      if (ts.isJsxText(node)) {
        const value = node.text.trim();
        if (value === "mdquery" || value === "tmdquery") return;
        assert.ok(!/[A-Za-z]{2,}/.test(value), `${file}: untranslated interface text: ${value}`);
      }
      if (ts.isJsxAttribute(node) && ["aria-label", "title", "placeholder", "alt"].includes(node.name.getText(parsed)) &&
          node.initializer && ts.isStringLiteral(node.initializer)) {
        assert.fail(`${file}: untranslated ${node.name.getText(parsed)} attribute`);
      }
      ts.forEachChild(node, visit);
    };
    visit(parsed);
  }

  const sharedWords = {
    fr: ["Documents", "Document", "Source", "{elapsed} ms"],
    it: ["Query", "{elapsed} ms"],
    de: ["{elapsed} ms"],
    es: ["Error", "{elapsed} ms"],
  };
  for (const { id, lang } of LOCALES) {
    assert.deepEqual(Object.keys(messages[id]).sort(), Object.keys(messages.en).sort(), id);
    setLocale(id);
    assert.equal(getLocale(), id);
    assert.equal(languageTag(), lang);
    assert.equal(textDirection(), id === "ar" ? "rtl" : "ltr");
    for (const [key, value] of Object.entries(messages[id])) {
      assert.ok(typeof value === "string" && value.trim(), `${id}: ${key}`);
      assert.deepEqual(
        (value.match(/\{\w+\}/g) || []).sort(),
        (key.match(/\{\w+\}/g) || []).sort(),
        `${id}: ${key}`,
      );
      if (id !== "en" && !(sharedWords[id] || []).includes(key)) {
        assert.notEqual(value, key, `${id}: untranslated ${key}`);
      }
    }
    for (const key of [...interfaceKeys, ...additionalTemplates, ...templates.map((template) => template.name)]) {
      assert.ok(Object.hasOwn(messages[id], key), `${id}: missing ${key}`);
    }
    for (const template of templates) {
      const translated = id === "en" ? template.name : template.translations?.[id];
      assert.ok(translated || Object.hasOwn(messages[id], template.name), `${id}: ${template.name}`);
    }
    const hint = t("Use %tag or #tag for tags. Enclose query literals in single quotes, for example 'hello, '. Modifications are previews until you apply them.");
    for (const syntax of ["%tag", "#tag", "'hello, '"]) assert.ok(hint.includes(syntax), `${id}: ${syntax}`);
    assert.equal(t("Include {name}", { name: "a.tmd" }), messages[id]["Include {name}"].replace("{name}", "a.tmd"));
    assert.equal(translateMessage("Duplicate document: a.tmd"), t("Duplicate document: {name}", { name: "a.tmd" }));
    assert.equal(translateMessage("This query starts with mdquery; select mdquery or remove the command name."),
      t("This query starts with {prefix}; select {prefix} or remove the command name.", { prefix: "mdquery" }));
    assert.equal(translateMessage("Unterminated single quote."), t("Unterminated single quote."));
    assert.equal(translateMessage("An engine-specific diagnostic"), "An engine-specific diagnostic");
  }
  assert.ok(html.includes('id="root"'));
  setLocale("en");
});

test("locale detection and fallback support every locale", () => {
  const regional = {
    en: "en-US", fr: "fr-FR", it: "it-IT", de: "de-DE", es: "es-MX", ru: "ru-RU",
    zh_CN: "zh-Hans-CN", zh_TW: "zh-Hant-TW", ja: "ja-JP", ko: "ko-KR", ar: "ar-SA",
  };
  for (const [id] of expectedLocales) {
    assert.equal(resolveLocale(id, ["en"]), id);
    assert.equal(resolveLocale("auto", ["pt-BR", regional[id]]), id);
    assert.equal(normalizeLocale(regional[id].toUpperCase()), id);
    assert.equal(normalizeLocale(id.replace("-", "_")), id);
  }
  for (const value of ["zh-TW", "zh-HK", "zh-MO", "zh-Hant", "zh_Hant_TW"]) assert.equal(normalizeLocale(value), "zh_TW");
  for (const value of ["zh", "zh-CN", "zh-SG", "zh-Hans"]) assert.equal(normalizeLocale(value), "zh_CN");
  assert.equal(resolveLocale("auto", ["pt-BR", "nl"]), "en");
  assert.equal(resolveLocale("auto"), "en");
  assert.equal(normalizeLocale("auto"), null);
  assert.equal(normalizeLocale(null), null);
  assert.equal(normalizeLocale("constructor"), null);
});

test("language selection persists for every locale", async () => {
  const descriptors = new Map(["localStorage", "navigator"].map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)]));
  const storage = new Map();
  try {
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      value: {
        getItem: (key) => storage.get(key) ?? null,
        setItem: (key, value) => storage.set(key, String(value)),
      },
    });
    Object.defineProperty(globalThis, "navigator", {
      configurable: true,
      value: { languages: ["ja-JP"], language: "ja-JP" },
    });
    const { PlaygroundController } = await import(await loadModule(new URL("../src/controller.ts", import.meta.url)));
    for (const [id] of expectedLocales) {
      const controller = new PlaygroundController();
      controller.setLocaleSetting(id);
      assert.equal(storage.get("tmd-playground-locale"), id);
      assert.equal(getLocale(), id);
      setLocale("en");
      const restored = new PlaygroundController();
      assert.equal(restored.localeSetting, id);
      assert.equal(getLocale(), id);
    }
    const controller = new PlaygroundController();
    controller.setLocaleSetting("auto");
    assert.equal(storage.get("tmd-playground-locale"), "auto");
    assert.equal(getLocale(), "ja");
    storage.set("tmd-playground-locale", "unsupported");
    assert.equal(new PlaygroundController().localeSetting, "auto");
    assert.equal(getLocale(), "ja");
  } finally {
    for (const [name, descriptor] of descriptors) {
      if (descriptor) Object.defineProperty(globalThis, name, descriptor);
      else delete globalThis[name];
    }
    setLocale("en");
  }
});

test("server provides theme, locale, and preview assets", async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const html = await (await fetch(base + "/")).text();
    const assets = [...html.matchAll(/(?:src|href)="(\/assets\/[^"]+)"/g)].map((m) => m[1]);
    assert.ok(assets.some((a) => a.endsWith(".js")));
    assert.ok(assets.some((a) => a.endsWith(".css")));
    for (const file of [
      "/",
      ...assets,
      "/vendor/vibe-themes/browser.mjs",
      "/vendor/vibe-themes/themes-data.mjs",
      "/vendor/vibe-themes/base.css",
      "/vendor/vibe-themes/switcher.css",
      "/vendor/tmd-webview/tmd-webview.browser.js",
      "/vendor/tmd-webview/style.css",
    ]) {
      const response = await fetch(base + file);
      assert.equal(response.status, 200, file);
      await response.arrayBuffer();
    }
    for (const file of [
      "/server.mjs",
      "/assets/..%2findex.html",
      "/vendor/tmd-webview/..%2fpackage.json",
      "/vendor/vibe-themes/..%2f..%2fpackage.json",
      "/vendor/tmd-webview/missing.js",
    ]) {
      const response = await fetch(base + file);
      assert.equal(response.status, 404, file);
      await response.arrayBuffer();
    }
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("every query template produces a result", async (context) => {
  const { evaluate, findBinary } = await import("../server.mjs");
  try {
    findBinary("mdquery");
    findBinary("tmdquery");
  } catch {
    context.skip("mdquery and tmdquery are not built");
    return;
  }
  const { documents, templates } = await loadDemo();
  for (const template of templates) {
    const words = new Set([...template.query.split(/[\s,()]+/), ...(template.documents || [])]);
    const selected = documents.filter((d) => d.selected || words.has(d.name));
    const result = await evaluate({ engine: template.engine, query: template.query, documents: selected });
    assert.ok(["result", "diff", "plan", "blocked"].includes(result.status),
      `${template.name}: ${JSON.stringify(result)}`);
    if (result.status === "result" && template.name !== "Lint documents") {
      assert.ok(result.output.trim(), `${template.name}: empty result`);
    }
    if (result.status === "diff") assert.ok(result.changes.length, template.name);
  }
});
