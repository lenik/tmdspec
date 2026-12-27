// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { resolveDep, root } from "./deps.mjs";
import { REPO } from "./convert.mjs";

const require = createRequire(import.meta.url);

function fence(text) {
  const runs = text.match(/`{3,}/g) || [];
  return "`".repeat(Math.max(3, ...runs.map((r) => r.length + 1)));
}

function declaration(ts, node, file) {
  // Keep function and class signatures compact while preserving interfaces and types.
  if (ts.isFunctionDeclaration(node) && node.body) {
    return file.text.slice(node.getStart(file), node.body.getStart(file)).trim() + ";";
  }
  if (ts.isClassDeclaration(node)) {
    const lines = [];
    const first = node.members[0];
    const open = first ? first.getStart(file) : node.end;
    let header = file.text.slice(node.getStart(file), open).trim();
    if (!first) return header;
    for (const member of node.members) {
      const modifiers = ts.canHaveModifiers(member) ? ts.getModifiers(member) || [] : [];
      if (modifiers.some((m) => m.kind === ts.SyntaxKind.PrivateKeyword || m.kind === ts.SyntaxKind.ProtectedKeyword)) continue;
      if (member.name && ts.isPrivateIdentifier(member.name)) continue;
      let text;
      if ((ts.isMethodDeclaration(member) || ts.isConstructorDeclaration(member) ||
           ts.isGetAccessor(member) || ts.isSetAccessor(member)) && member.body) {
        text = file.text.slice(member.getStart(file), member.body.getStart(file)).trim() + ";";
      } else {
        text = member.getText(file);
      }
      lines.push("  " + text.replace(/\n/g, "\n  "));
    }
    return `${header}\n${lines.join("\n")}\n}`;
  }
  return node.getText(file);
}

export function generateApi(dir, module, title, importPrefix, branch = "master") {
  const ts = require(resolveDep("typescript"));
  const absolute = path.join(root, dir, module + ".ts");
  const file = ts.createSourceFile(absolute, fs.readFileSync(absolute, "utf8"), ts.ScriptTarget.Latest, true);
  const specifier = module === "index" ? importPrefix : `${importPrefix}/${module}`;
  const out = [
    `# ${title}`,
    "",
    `Import from \`${specifier}\`. Source: [${dir}/${module}.ts](${REPO}/blob/${branch}/${dir}/${module}.ts).`,
    "",
  ];
  for (const node of file.statements) {
    const modifiers = ts.canHaveModifiers(node) ? ts.getModifiers(node) || [] : [];
    const exported = modifiers.some((m) => m.kind === ts.SyntaxKind.ExportKeyword);
    if (ts.isExportDeclaration(node)) {
      if (node.moduleSpecifier) {
        const source = node.moduleSpecifier.text;
        const name = source.replace(/^\.\//, "").replace(/\.ts$/, "");
        out.push(`Re-exports: [${source}](web:${importPrefix === "tmdspec" ? "api/" : "api/webview/"}${name}/)`, "");
      }
      continue;
    }
    if (!exported) continue;
    let names = [];
    if (node.name) names = [node.name.getText(file)];
    else if (ts.isVariableStatement(node)) {
      names = node.declarationList.declarations.map((d) => d.name.getText(file));
    }
    if (!names.length) continue;
    out.push(`## ${names.join(", ")}`, "");
    const docs = node.jsDoc || [];
    for (const doc of docs) {
      if (doc.comment) {
        const comment = typeof doc.comment === "string" ? doc.comment : ts.getTextOfJSDocComment(doc.comment);
        if (comment) out.push(comment, "");
      }
    }
    const text = declaration(ts, node, file);
    const f = fence(text);
    out.push(f + "ts", text, f, "");
  }
  return out.join("\n");
}

export function apiModules() {
  const pkg = JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8"));
  const modules = Object.entries(pkg.exports).map(([key, value]) => {
    const name = path.posix.basename(value.source, ".ts");
    return { name, specifier: key === "." ? "tmdspec" : "tmdspec" + key.slice(1) };
  });
  return modules;
}
