// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { createConverter, selectContent } from "../convert.mjs";

test("conditional content preserves fenced examples", () => {
  const source = [
    "Common",
    "<!-- web:start -->",
    "Web",
    "<!-- web:end -->",
    "<!-- source:start -->",
    "Source",
    "<!-- source:end -->",
    "```md",
    "<!-- web:start -->",
    "```",
  ].join("\n");
  assert.equal(selectContent(source, "web"), "Common\nWeb\n```md\n<!-- web:start -->\n```");
  assert.equal(selectContent(source, "source"), "Common\nSource\n```md\n<!-- web:start -->\n```");
  assert.throws(() => selectContent("<!-- web:start -->"), /unterminated/);
});

test("conversion rewrites links and generates anchors", () => {
  const outDir = fs.mkdtempSync(path.join(os.tmpdir(), "tmd-convert-"));
  try {
    const pages = [
      { route: "spec/tmd/", source: "doc/SPEC.md" },
      { route: "spec/markdown/", source: "doc/markdown.md" },
    ];
    const { convert, warnings } = createConverter({ pages, outDir });
    const page = { ...pages[0], locale: "en", fullRoute: "spec/tmd/", intro: "Try the [playground](web:playground/)." };
    const result = convert([
      "# Specification",
      "## 5.1 Fenced code",
      "## 5.1 Fenced code",
      "[Markdown](markdown.md#1-overview)",
      "[License](../LICENSE)",
      "[Playground](web:playground/)",
      "[External](https://example.com)",
      "<script>alert(1)</script>",
    ].join("\n\n"), page);
    assert.deepEqual(result.headings.map((h) => h.id), ["specification", "51-fenced-code", "51-fenced-code-1"]);
    assert.match(result.html, /href="\.\.\/markdown\/#1-overview"/);
    assert.match(result.html, /href="\.\.\/\.\.\/license\/"/);
    assert.match(result.html, /href="\.\.\/\.\.\/playground\/"/);
    assert.match(result.html, /href="https:\/\/example.com"/);
    assert.match(result.html, /class="web-intro"/);
    assert.doesNotMatch(result.html, /<script>/);
    assert.deepEqual(warnings, []);
  } finally {
    fs.rmSync(outDir, { recursive: true, force: true });
  }
});
