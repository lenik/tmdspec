import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { after, describe, it } from "node:test";
import { fileURLToPath } from "node:url";
import { complete, fix, lint, parse, TmdSyntaxError } from "../dist/index.js";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const cli = path.join(root, "bin", "tmdspec.mjs");
const run = (args, input) => spawnSync(process.execPath, [cli, ...args], { input, encoding: "utf8" });
const temp = mkdtempSync(path.join(tmpdir(), "tmdspec-lint-"));
after(() => rmSync(temp, { recursive: true, force: true }));

describe("strict syntax and lint", () => {
  it("accepts canonical documents", () => {
    const source = [
      "---", "title: Example", "---",
      "<!-- tmd: mode=preview; sidebar=outline; order.2=due -->",
      "# Project",
      "- [ ] Ship #release @alice {.private} [ priority:: 1 ] [ tags:: work, urgent ] [ due:: 2026-12-30 17:30 ] ^ship",
      "  - [x] Review [ completion:: 2026-12-29 ]",
      "- [/] Drop [ cancelled:: 2026-12-28 ]",
      "- [ ] Repeat [ repeat:: every mon,wed 10:00 .. 11:30 ]",
      "- [ ] `[ p:: 1 ]`",
      "- [ ] Template {{date}}",
      "- [ ] [[#project]]",
      "![Image](image.png){width=320 height=180}",
      "```text", "- [X] literal [ p:: high ]", "```",
    ].join("\r\n");
    assert.deepEqual(lint(source), []);
    assert.equal(parse(source).tasks[2].state, "cancelled");
  });

  it("rejects removed field aliases and reports their positions", () => {
    for (const [alias, canonical, value] of [
      ["canceled", "cancelled", "2026-12-28"],
      ["completed", "completion", "2026-12-28"],
      ["p", "priority", "1"],
      ["tag", "tags", "work"],
      ["owner", "assignee", "alice"],
      ["start", "started", "2026-12-28"],
      ["recur", "repeat", "every day"],
      ["Priority", "priority", "1"],
    ]) {
      const source = `- [ ] Task [ ${alias}:: ${value} ]`;
      const d = lint(source).find((x) => x.code === "removed-alias" || x.code === "invalid-case");
      assert.ok(d, alias);
      assert.equal(d.severity, "error");
      assert.equal(d.line, 1);
      assert.equal(source.slice(d.column - 1, d.endColumn - 1), alias);
      assert.throws(() => parse(source), TmdSyntaxError);
      assert.ok(fix(source).includes(`[ ${canonical}:: ${value} ]`));
    }
    const recovered = parse("- [ ] Task [ p:: 1 ] [ id:: old ]", { strict: false });
    assert.equal(recovered.tasks[0].priority, null);
    assert.equal(recovered.tasks[0].id, null);
  });

  it("reports other removed aliases and invalid values", () => {
    const cases = [
      "- [X] Task",
      "- [d] Task",
      "- [ ] Task [ priority:: high ]",
      "- [ ] Task [ due:: 2026-02-30 ]",
      "- [ ] Task [ due:: 9:00 ]",
      "- [ ] Task [ repeat:: daily ]",
      "- [ ] Task [ est:: 2H ]",
      "- [ ] Task [ tags:: #work ]",
      "- [ ] Task [ id:: task ]",
      "- [ ] Task [ type:: due 2026-12-28 ]",
      "- [ ] Task [ priority:: 1 ] [ priority:: 2 ]",
      "- [ ] Task [ priority:: 1 ] {.highlight}",
      "- [ ] Task [ priority:: 1",
      "- [ ] Task {.hide}",
      "- [ ] Task {p=1}",
      "![Image|240](image.png)",
      "![Image](image.png){320x180}",
      "<!-- tmdcheck: mode=preview -->",
      "<!-- tmd: view=preview -->",
      "<!-- tmd: sidebar=files -->",
      "```seq\nA -> B: Hi\n```",
      "- [ ] A ^same\n- [ ] B ^same",
    ];
    for (const source of cases) {
      assert.ok(lint(source).some((d) => d.severity === "error"), source);
    }
  });

  it("provides context-sensitive canonical completions", () => {
    const atEnd = (s) => complete(s, 1, s.length + 1).map((x) => x.label);
    const fields = atEnd("- [ ] Task [ ");
    assert.ok(fields.includes("priority"));
    assert.ok(fields.includes("cancelled"));
    assert.ok(!fields.includes("p"));
    assert.deepEqual(atEnd("- [ ] Task [ priority:: "), ["1", "2", "3", "4", "5"]);
    assert.deepEqual(atEnd("- ["), [" ", "x", "-", "/"]);
    assert.ok(atEnd("<!-- tmd: mode=").includes("preview"));
    assert.deepEqual(complete("```\n- [ ] Task [ ", 2, 16), []);
  });
});

describe("lint command", () => {
  it("scans directories, emits JSON, and fixes files", () => {
    mkdirSync(path.join(temp, "nested"));
    const good = path.join(temp, "good.tmd");
    const bad = path.join(temp, "nested", "bad.tmd");
    writeFileSync(good, "- [ ] Good [ priority:: 1 ]\n");
    writeFileSync(bad, "- [ ] Bad [ p:: 1 ]\n");
    writeFileSync(path.join(temp, "ignored.md"), "- [ ] Bad [ p:: 1 ]\n");

    assert.equal(run(["lint", good]).status, 0);
    const result = run(["lint", "--format", "json", temp]);
    assert.equal(result.status, 1);
    const data = JSON.parse(result.stdout);
    assert.equal(data.files.length, 2);
    assert.equal(data.errors, 1);

    const text = run([bad]);
    assert.match(text.stdout, /bad\.tmd:1:13: error: .*\[removed-alias\]/);

    assert.equal(run(["lint", "--fix", bad]).status, 0);
    assert.equal(readFileSync(bad, "utf8"), "- [ ] Bad [ priority:: 1 ]\n");
  });

  it("supports stdin, warnings, completion, and error statuses", () => {
    const input = run(["lint", "--stdin", "--format=json", "buffer.tmd"], "- [x] Task [ completed:: 2026-01-01 ]");
    assert.equal(input.status, 1);
    assert.equal(JSON.parse(input.stdout).files[0].diagnostics[0].code, "removed-alias");

    assert.equal(run(["lint", "-"], "- [ ]\n").status, 0);
    assert.equal(run(["lint", "--warnings-as-errors", "-"], "- [ ]\n").status, 1);
    assert.equal(run(["lint", "--disable", "empty-task", "--warnings-as-errors", "-"], "- [ ]\n").status, 0);
    assert.equal(run(["lint", path.join(temp, "missing.tmd")]).status, 2);
    assert.equal(run(["lint", "--unknown"]).status, 2);
    assert.equal(run(["lint", "-"], Buffer.from([0xff, 0xfe])).status, 2);

    const fixed = run(["lint", "--fix", "-"], "- [X] Task\n");
    assert.equal(fixed.status, 0);
    assert.equal(fixed.stdout, "- [x] Task\n");

    const source = "- [ ] Task [ pr";
    const completion = run(["complete", "--stdin", "--line", "1", "--column", String(source.length + 1)], source);
    assert.equal(completion.status, 0);
    assert.deepEqual(JSON.parse(completion.stdout).map((x) => x.label), ["priority"]);
  });
});
