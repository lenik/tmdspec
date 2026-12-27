// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const dir = path.resolve(process.argv[2] || path.join(here, "dist"));
const prefix = "/tmdspec/";

function walk(folder) {
  return fs.readdirSync(folder, { withFileTypes: true }).flatMap((entry) => {
    const file = path.join(folder, entry.name);
    return entry.isDirectory() ? walk(file) : [file];
  });
}
const files = walk(dir).filter((f) => f.endsWith(".html"));
const decode = (s) => s.replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#39;/g, "'");
const ids = new Map();
for (const file of files) {
  const html = fs.readFileSync(file, "utf8");
  ids.set(file, new Set([...html.matchAll(/\sid="([^"]*)"/g)].map((m) => decode(m[1]))));
}

const errors = [];
let count = 0;
for (const file of files) {
  const relative = path.relative(dir, file).split(path.sep).join("/");
  const base = new URL(prefix + relative, "https://example.test");
  const html = fs.readFileSync(file, "utf8");
  for (const match of html.matchAll(/<(a|link|script|img)\b[^>]*?\s(href|src)="([^"]*)"/g)) {
    const href = decode(match[3]);
    if (/^(?:[a-z]+:|\/\/)/i.test(href)) {
      if (href.startsWith("web:")) errors.push(`${relative}: unresolved ${href}`);
      continue;
    }
    count++;
    const url = new URL(href, base);
    if (!url.pathname.startsWith(prefix)) {
      errors.push(`${relative}: link outside ${prefix}: ${href}`);
      continue;
    }
    let target = path.join(dir, decodeURIComponent(url.pathname.slice(prefix.length)));
    if (fs.existsSync(target) && fs.statSync(target).isDirectory()) target = path.join(target, "index.html");
    if (!fs.existsSync(target)) {
      errors.push(`${relative}: missing ${href}`);
      continue;
    }
    if (url.hash && ids.has(target)) {
      const id = decodeURIComponent(url.hash.slice(1));
      if (!ids.get(target).has(id)) errors.push(`${relative}: missing anchor ${href}`);
    }
  }
}
if (errors.length) {
  console.error(errors.join("\n"));
  process.exit(1);
}
console.log(`Checked ${count} internal links and assets in ${files.length} HTML files.`);
