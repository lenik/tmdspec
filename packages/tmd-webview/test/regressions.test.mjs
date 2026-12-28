import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { describe, it } from "node:test";
import { pathToFileURL } from "node:url";
import { createRenderer, renderToHtml } from "../dist/index.js";

function findBrowser() {
  for (const candidate of [process.env.CHROME_BIN, "google-chrome", "google-chrome-stable", "chromium", "chromium-browser"]) {
    if (candidate && spawnSync(candidate, ["--version"], { encoding: "utf8" }).status === 0) return candidate;
  }
  return null;
}

const browser = findBrowser();

function runInBrowser(fn, input) {
  const dir = mkdtempSync(path.join(tmpdir(), "tmd-webview-"));
  try {
    const bundle = new URL("../dist/tmd-webview.global.js", import.meta.url).href;
    const page = path.join(dir, "index.html");
    const script = `try { document.getElementById("out").textContent = JSON.stringify((${fn})(window.TmdWebview, ${JSON.stringify(input).replace(/</g, "\\u003c")})); }
catch (error) { document.getElementById("out").textContent = JSON.stringify({ error: String(error.stack) }); }`;
    writeFileSync(page, `<!doctype html><meta charset="utf-8"><body><pre id="out"></pre><script src="${bundle}"></script><script>${script}</script></body>`);
    const result = spawnSync(browser, [
      "--headless=new", "--no-sandbox", "--disable-gpu", "--no-proxy-server",
      `--user-data-dir=${path.join(dir, "profile")}`, "--dump-dom", pathToFileURL(page).href,
    ], { encoding: "utf8", timeout: 30000, maxBuffer: 10 * 1024 * 1024 });
    assert.equal(result.status, 0, result.stderr);
    const match = /<pre id="out">([\s\S]*?)<\/pre>/.exec(result.stdout);
    assert.ok(match, "browser returned no output");
    const decoded = match[1].replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&nbsp;/g, "\u00a0").replace(/&amp;/g, "&");
    const value = JSON.parse(decoded);
    assert.equal(value.error, undefined, value.error);
    return value;
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("tmd-webview regressions", () => {
  it("applies startLine to task badges and extension hooks once", () => {
    const seen = [];
    const renderer = createRenderer({
      extensions: [{
        renderTaskBadges(_ext, line, next) {
          seen.push(["badges", line]);
          return next();
        },
        renderTask(task, html) {
          seen.push(["task", task.line]);
          return html;
        },
      }],
    });
    const html = renderer.renderBlock("- [ ] a #t", 10);
    assert.deepEqual(seen, [["badges", 10], ["task", 10]]);
    assert.match(html, /data-ext-line="10"/);
    assert.deepEqual([...new Set([...html.matchAll(/data-line(?:-end)?="(\d+)"/g)].map((m) => m[1]))], ["10"]);

    const front = renderToHtml("---\ntitle: x\n---\nBody", { startLine: 5 });
    assert.match(front, /data-line="5" data-line-end="7"/);
    assert.match(front, /<p data-line="8" data-line-end="8">Body/);
  });

  it("keeps dollar sequences in task metadata", () => {
    const html = renderToHtml("- [ ] a [ note:: $$5 $& $' ]");
    assert.match(html, /data-fields="\[ note:: \$\$5 \$&amp; \$' \]"/);
  });

  it("parses inline math from the raw source", () => {
    assert.match(renderToHtml("$\\sum_{i=1}^{n} x_{i}$"), /class="tmd-math tmd-math-inline" data-tex="\\sum_\{i=1\}\^\{n\} x_\{i\}"/);
    assert.match(renderToHtml("$a\\,b$"), /data-tex="a\\,b"/);
    assert.match(renderToHtml("[$x_1$](https://example.com)"), /data-tex="x_1"/);
    assert.doesNotMatch(renderToHtml("cost $5 and $10"), /tmd-math/);
    assert.doesNotMatch(renderToHtml("\\$x$"), /tmd-math/);
    assert.doesNotMatch(renderToHtml("`$x$`"), /tmd-math/);
    assert.doesNotMatch(renderToHtml("$x$", { prefs: { inlineMath: false } }), /tmd-math/);
    assert.match(renderToHtml("![a $x$ b](c.png)"), /alt="a \$x\$ b"/);
  });

  it("renders inline extensions across split text", () => {
    assert.match(renderToHtml("<u>a &amp; b</u>"), /<u>a &amp; b<\/u>/);
    assert.match(renderToHtml("<u>a *b* c</u>"), /<u>a <em>b<\/em> c<\/u>/);
    assert.match(renderToHtml('<img src="https://x.com/a.png">'), /<img src="https:\/\/x\.com\/a\.png" alt="">/);
    assert.match(renderToHtml('<img src="a.png?x=1&amp;y=2">'), /<img src="a\.png\?x=1&amp;y=2" alt="">/);
    assert.match(renderToHtml('<video src="https://x.com/a.mp4"></video>'), /<video controls src="https:\/\/x\.com\/a\.mp4"><\/video>/);
    assert.match(renderToHtml('<span style="color:red">a &amp; b</span>'), /<span class="tmd-color"[^>]*>a &amp; b<\/span>/);
    assert.match(renderToHtml("==a &amp; b=="), /<mark>a &amp; b<\/mark>/);
    assert.match(renderToHtml("[[a &amp; b]]"), /data-wiki="a &amp; b"/);
    assert.doesNotMatch(renderToHtml('<img src="javascript:alert(1)">'), /<img/);
    assert.doesNotMatch(renderToHtml("\\==a=="), /<mark>/);
  });

  it("preserves content in toMarkdown()", { skip: browser ? false : "Chrome or Chromium is not installed", timeout: 60000 }, () => {
    const cases = {
      people: "- [ ] Write docs @alice #docs [ tags:: field ]",
      hidden: "- [ ] Write docs #docs",
      br: "one  \ntwo",
      listBr: "- one  \n  two",
      heading: "# Title {.lead priority=3}",
      paragraph: "Body text {.note #intro}",
      quote: "> Quoted {.callout}",
      listCode: "- item\n\n  ```js\n  let x = 1;\n  ```",
      listQuote: "1. item\n\n   > quoted",
      code: "```\na\n\n\nb\n```",
    };
    const out = runInBrowser((T, cases) => {
      const result = {};
      for (const [name, source] of Object.entries(cases)) {
        const el = document.createElement("div");
        const view = T.mountWebview(el, source, name === "hidden" ? { metadata: false } : {});
        result[name] = view.toMarkdown();
        if (name === "br") result.legacy = T.previewToMarkdown(el);
        view.destroy();
      }
      return result;
    }, cases);
    for (const [name, source] of Object.entries(cases)) {
      assert.equal(out[name], `${source}\n`, name);
    }
    assert.equal(out.legacy, "one  \n\ntwo\n");
  });
});
