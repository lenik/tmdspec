import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, it } from "node:test";
import vm from "node:vm";
import * as webview from "../dist/index.js";

const { renderToHtml, createRenderer } = webview;
const numbers = (html) => [...html.matchAll(/<span class="task-num"[^>]*>([^<]*)<\/span>/g)].map((m) => m[1]);

const nested = `- [ ] First
  - [x] Second
    - [ ] Third
  - [ ] Another child
- [-] Closed
- [/] Cancelled

Paragraph.

- [ ] Last
`;

describe("tmd-webview", () => {
  it("renders Markdown", () => {
    const html = renderToHtml("# Title\n\n**bold** and [link](https://example.com)\n\n| A |\n| - |\n| B |\n\n```js\nlet x = 1;\n```");
    assert.match(html, /<h1[^>]*>Title<\/h1>/);
    assert.match(html, /<strong>bold<\/strong>/);
    assert.match(html, /href="https:\/\/example.com"/);
    assert.match(html, /<table>/);
    assert.match(html, /language-js/);
    assert.equal(renderToHtml(""), "");
  });

  it("renders task states, tags, assignees, and metadata", () => {
    const html = renderToHtml(`---
title: Project
tags: [work, release]
---
# Section #planning

- [ ] Write docs #docs @alice [ priority:: 1 ] [ due:: 2026-12-30 ] [ owner_team:: core ] ^docs
- [x] Done
- [-] Closed
- [/] Cancelled
`);
    assert.match(html, /class="tmd-document-metadata"/);
    assert.match(html, /<dt>title<\/dt><dd>Project<\/dd>/);
    assert.match(html, /#work/);
    assert.match(html, /tmd-heading-tag[^>]*>#planning/);
    for (const state of ["open", "done", "closed", "cancelled"]) {
      assert.match(html, new RegExp(`task-item task-${state}`));
    }
    assert.match(html, /task-ext-tag[^>]*>#docs/);
    assert.match(html, /task-ext-at[^>]*>@alice/);
    assert.match(html, /task-ext-prio/);
    assert.match(html, /2026-12-30/);
    assert.match(html, /owner_team/);
    assert.match(html, /id="tmd-id-docs"/);
    assert.match(html, /<h1 data-line="5"/);
  });

  it("disables numbering by default and supports optional hierarchical numbering", () => {
    const doc = { source: nested };
    assert.deepEqual(numbers(renderToHtml(doc)), []);
    assert.deepEqual(numbers(renderToHtml(doc, { taskNumbering: true })), ["1", "1.1", "1.1.1", "1.2", "2", "3", "4"]);
    assert.equal(doc.source, nested);
    assert.deepEqual(numbers(renderToHtml(doc, { taskNumbering: false })), []);

    const renderer = createRenderer({ taskNumbering: true });
    assert.equal(numbers(renderer.render(nested)).length, 7);
    assert.deepEqual(numbers(renderer.render(nested, { taskNumbering: false })), []);
  });

  it("ignores tasks inside fenced code and handles ordinary parent list items", () => {
    const html = renderToHtml("```md\n- [ ] code\n```\n\n- ordinary\n  - [ ] nested\n- [ ] root", { taskNumbering: true });
    assert.deepEqual(numbers(html), ["1", "2"]);
  });

  it("supports plain Markdown mode and source line offsets", () => {
    const html = renderToHtml("- [ ] Task #tag", { tmd: false });
    assert.match(html, /#tag/);
    assert.doesNotMatch(html, /task-ext-tag/);
    const renderer = createRenderer();
    assert.match(renderer.renderBlock("- [ ] Task", 10), /data-line="10"/);
  });

  it("escapes raw HTML and metadata", () => {
    const html = renderToHtml('---\ntitle: <script>alert(1)</script>\n---\n<script>alert(2)</script>\n\n- [ ] Task [ custom:: <img src=x> ]');
    assert.doesNotMatch(html, /<script>/);
    assert.doesNotMatch(html, /<img src=x>/);
    assert.match(html, /&lt;script&gt;/);
  });

  it("composes extensions without affecting other renderers", () => {
    const calls = [];
    const base = createRenderer({
      extensions: [{
        transformSource(source) {
          calls.push("source");
          return source.replace("before", "after");
        },
        renderTask(task, html) {
          return html.replace("<li", `<li data-custom="${task.number ?? ""}"`);
        },
        renderCodeBlock({ language }) {
          return language === "custom" ? "<div>custom block</div>" : undefined;
        },
      }],
    });
    const extended = base.extend({
      extensions: [{
        setup(md) {
          md.renderer.rules.hr = () => "<hr class=\"extended\">";
        },
        transformHtml(html) {
          return `<section>${html}</section>`;
        },
      }],
    });
    const html = extended.render("- [ ] before\n\n---\n\n```custom\nx\n```", { taskNumbering: true });
    assert.match(html, /^<section>/);
    assert.match(html, /after/);
    assert.match(html, /data-custom="1"/);
    assert.match(html, /hr class="extended"/);
    assert.match(html, /custom block/);
    assert.deepEqual(calls, ["source"]);
    assert.doesNotMatch(base.render("before"), /<section>/);
    assert.match(renderToHtml("before"), /before/);
  });

  it("provides standalone browser bundles and scoped CSS", async () => {
    const require = createRequire(import.meta.url);
    const css = readFileSync(new URL("../dist/style.css", import.meta.url), "utf8");
    assert.match(css, /\.tmd-webview/);
    const browser = await import("../dist/tmd-webview.browser.js");
    assert.match(browser.renderToHtml("- [ ] Browser"), /Browser/);
    const context = { URL, console, atob, btoa, TextEncoder, TextDecoder, crypto: globalThis.crypto };
    context.window = context;
    context.self = context;
    context.globalThis = context;
    vm.createContext(context);
    vm.runInContext(readFileSync(new URL("../dist/tmd-webview.global.js", import.meta.url), "utf8"), context);
    assert.match(context.TmdWebview.renderToHtml("- [ ] Global"), /Global/);
    assert.equal(require("../package.json").name, "tmd-webview");
  });
});
