// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer, evaluate, findBinary, loadDemo } from "../playground/server.mjs";
import { diffLines, splitQuery } from "../playground/shared.js";

let available = true;
try {
  findBinary("mdq");
  findBinary("tmdq");
} catch {
  available = false;
}
const options = { skip: available ? false : "mdq and tmdq are not built" };

test("playground splits query literals and action arguments", () => {
  assert.deepEqual(
    splitQuery("mdq select 'hello, ', this from %work where level == 2", "mdq"),
    ["select", "'hello, ',", "this", "from", "%work", "where", "level", "==", "2"],
  );
  assert.deepEqual(
    splitQuery(`select "'hello'", text`, "mdq"),
    ["select", "'hello',", "text"],
  );
  assert.deepEqual(
    splitQuery("add 'Write tests' from project.tmd where title == 'Write tests'", "tmdq"),
    ["add", "Write tests", "from", "project.tmd", "where", "title", "==", "'Write tests'"],
  );
  assert.throws(() => splitQuery("select 'unfinished", "mdq"), /Unterminated/);
});

test("playground computes line differences", () => {
  const d = diffLines("a\nb\nc\n", "a\nx\nc\nd\n");
  assert.deepEqual(d.map((x) => [x.type, x.text]), [
    ["same", "a"], ["del", "b"], ["add", "x"], ["same", "c"], ["add", "d"],
  ]);
  assert.deepEqual(diffLines("", ""), []);
});

test("all playground templates execute or request confirmation", options, async () => {
  const demo = await loadDemo();
  assert.ok(demo.documents.some((d) => d.name.endsWith(".md")));
  assert.ok(demo.documents.some((d) => d.name.endsWith(".tmd")));
  for (const t of demo.templates) {
    const documents = demo.documents.filter((d) => d.selected || t.query.includes(d.name) || t.documents?.includes(d.name));
    const r = await evaluate({ engine: t.engine, query: t.query, documents });
    assert.ok(["result", "diff", "plan", "blocked"].includes(r.status), `${t.name}: ${JSON.stringify(r)}`);
    if (r.status === "result" && t.name !== "Lint documents") {
      assert.ok(r.output.trim(), `${t.name}: empty result`);
    }
    if (r.status === "diff") assert.ok(r.changes.length, t.name);
  }
});

test("playground requires confirmation for the same expensive query", options, async () => {
  const content = Array.from({ length: 230 }, (_, i) => `Paragraph ${i}\n`).join("\n");
  const documents = [{ name: "large.md", content }];
  const query = "select line(a), line(b) from large.md a join large.md b limit 2";
  const blocked = await evaluate({ engine: "mdq", query, documents });
  assert.equal(blocked.status, "blocked");
  assert.equal(blocked.output, undefined);

  const described = await evaluate({ engine: "mdq", query: "describe " + query, documents });
  assert.equal(described.status, "plan");
  assert.equal(described.plan.expensive, true);

  const confirmed = await evaluate({ engine: "mdq", query, documents, confirmation: blocked.confirmation });
  assert.equal(confirmed.status, "result");
  assert.equal(confirmed.output.trim().split("\n").length, 2);

  const changed = await evaluate({
    engine: "mdq", query: query.replace("limit 2", "limit 3"),
    documents, confirmation: blocked.confirmation,
  });
  assert.equal(changed.status, "blocked");
});

test("playground previews modifications and restricts file access", options, async () => {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), "tmd-playground-test-"));
  try {
    const outside = path.join(base, "outside.tmd");
    fs.writeFileSync(outside, "- [ ] Outside\n");
    const documents = [{ name: "a.tmd", content: "- [ ] First ^first\n" }];
    const diff = await evaluate({ engine: "tmdq", query: "check from a.tmd where ^first", documents });
    assert.equal(diff.status, "diff");
    assert.match(diff.changes[0].after, /- \[x\] First/);
    assert.equal(documents[0].content, "- [ ] First ^first\n");

    for (const [engine, query] of [
      ["mdq", `echo from ${outside}`],
      ["tmdq", `echo from ${outside}`],
      ["tmdq", `copy --to ${outside} from a.tmd where ^first`],
      ["tmdq", "check from a.tmd where ^first --index-db other.db"],
      ["tmdq", "edit from a.tmd"],
      ["mdq", "echo -C /"],
    ]) {
      let r;
      try {
        r = await evaluate({ engine, query, documents });
      } catch (e) {
        r = { status: "error", error: e.message };
      }
      assert.equal(r.status, "error", `${engine} ${query}: ${JSON.stringify(r)}`);
    }
    assert.equal(fs.readFileSync(outside, "utf8"), "- [ ] Outside\n");
  } finally {
    fs.rmSync(base, { recursive: true, force: true });
  }
});

test("playground server serves the application and rejects foreign requests", options, async () => {
  const server = createServer();
  await new Promise((resolve) => server.listen(0, "127.0.0.1", resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(base + "/");
    if (fs.existsSync(new URL("../playground/dist/index.html", import.meta.url))) {
      assert.equal(page.status, 200);
      assert.match(await page.text(), /TMD query playground/);
    } else {
      assert.equal(page.status, 503);
      assert.match(await page.text(), /not built/);
    }
    const demo = await (await fetch(base + "/api/demo")).json();
    assert.ok(demo.templates.length > 0);

    const body = JSON.stringify({
      engine: "mdq",
      query: "select text where header",
      documents: [{ name: "a.md", content: "# Hello\n" }],
    });
    const ok = await fetch(base + "/api/query", {
      method: "POST",
      headers: { "Content-Type": "application/json", "X-TMD-Playground": "1" },
      body,
    });
    assert.equal((await ok.json()).output, "- Hello\n");

    const foreign = await fetch(base + "/api/query", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-TMD-Playground": "1",
        Origin: "https://example.com",
      },
      body,
    });
    assert.equal(foreign.status, 403);
  } finally {
    server.closeAllConnections();
    await new Promise((resolve) => server.close(resolve));
  }
});

test("playground maps preview tasks to their source documents", options, async () => {
  const documents = [
    { name: "a.tmd", content: "# A\r\n\r\n- [ ] Same\r\n  - [x] Child\r\n\r\n## B\r\n- [/] Last\r\n" },
    { name: "b.tmd", content: "- [ ] Same\n- [ ] Other\n" },
  ];
  const cases = [
    ["tmdq", "echo from search_dirs"],
    ["tmdq", "select title, state from search_dirs order by title"],
    ["tmdq", "tree from search_dirs"],
    ["tmdq", "tree --depth 1 from search_dirs"],
    ["tmdq", "select title a, state b from a.tmd a join b.tmd b on title a == title b"],
    ["mdq", "echo from search_dirs where tasks"],
  ];
  for (const [engine, query] of cases) {
    const r = await evaluate({ engine, query, documents });
    assert.equal(r.status, "result", `${query}: ${JSON.stringify(r)}`);
    assert.ok(r.taskMap.length, query);
    const output = r.output.split(/\r?\n/);
    for (const m of r.taskMap) {
      const source = documents.find((d) => d.name === m.file).content.split(/\r?\n/)[m.line - 1];
      assert.ok(source !== undefined, `${query}: ${JSON.stringify(m)}`);
      const shown = output[m.output - 1];
      assert.match(shown, /[-*] \[[ xX\/-]\]/, `${query}: ${shown}`);
      if (m.kind === "task") {
        assert.match(source, /[-*] \[[ xX\/-]\]/);
        const title = /\] (.*)/.exec(source)[1];
        const first = query.includes("state b") ? "Same" : title;
        assert.ok(shown.includes(first), `${query}: ${shown} != ${source}`);
      } else {
        assert.match(source, /^#/);
      }
    }
  }
  const tree = await evaluate({ engine: "tmdq", query: "tree --depth 1 from a.tmd", documents });
  assert.deepEqual(tree.taskMap[0].children, [3, 4, 7]);
  const grouped = await evaluate({
    engine: "tmdq", query: "select title, total from search_dirs group by title", documents,
  });
  assert.equal(grouped.status, "result");
  assert.deepEqual(grouped.taskMap, []);
});
