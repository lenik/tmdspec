import assert from "node:assert/strict";
import { describe, it } from "node:test";
import {
    apply, complete, createFenceTracker, decryptTaskLine, encryptTaskLine, fencedLineMask,
    parse, parseCssModifierBody, parseDocAst, parseTaskExtensions, parseTaskSuffix,
    renderHtml, renderMathHtml, replaceExtTokenOnLine, serialize, serializeDocAst,
    stampCreatedOnTaskLines, unlockDocumentTokens, updateTaskFieldsOnLine,
} from "../dist/index.js";

describe("regressions", () => {
    it("tokenizes quoted CSS modifier values", () => {
        const parsed = parseCssModifierBody('style="color: #333; font-weight: bold"');
        assert.equal(parsed?.attrs.style, "color: #333; font-weight: bold");
        assert.equal(parseCssModifierBody(".a color='red'")?.attrs.color, "red");
        assert.equal(parseCssModifierBody('.a "'), null);
        assert.equal(parseCssModifierBody('" .a'), null);
        assert.equal(parseCssModifierBody('style="color: red'), null);
        assert.equal(parseTaskSuffix('Task {style="color: #333"}').attrs.style, "color: #333");
    });

    it("extracts inline labels only from plain text", () => {
        const protectedText = [
            "See [x](#anchor)",
            "See [x](docs/a.md \"#title\")",
            "a &#x41; &#65;",
            "Go to [[#release-plan]]",
            '<span style="color:#d93025">red</span>',
            "Use `#code` and ``@user``",
            "Math $a + #b$ and $$ @c $$",
            "Visit https://example.com/?q=#x",
            "<!-- #hidden -->",
            "Escaped \\#tag",
        ];
        for (const text of protectedText) {
            const r = parseTaskExtensions(text);
            assert.equal(r.text, text, text);
            assert.deepEqual(r.ext.tags, [], text);
            assert.deepEqual(r.ext.assignees, [], text);
        }
        const mixed = parseTaskExtensions('<span style="color:#d93025">#red</span> @alice');
        assert.deepEqual(mixed.ext.tags, ["red"]);
        assert.deepEqual(mixed.ext.assignees, ["alice"]);
        assert.equal(mixed.text, '<span style="color:#d93025"></span>');
        assert.equal(replaceExtTokenOnLine("- [ ] `x #a` #a", "#a", null), "- [ ] `x #a`");
    });

    it("collapses whitespace only around removed labels", () => {
        assert.equal(parseTaskExtensions("a  b").text, "a  b");
        assert.equal(parseTaskExtensions("a  b #tag c").text, "a  b c");
        assert.equal(parseTaskExtensions("#tag  @bob Task").text, "Task");
        assert.equal(parseTaskExtensions("Task  #tag @bob").text, "Task");
        assert.equal(parseTaskExtensions("Task #a #b done").text, "Task done");
        assert.equal(parseTaskExtensions("#only").text, "");
    });

    it("stamps lifecycle fields through the task suffix", () => {
        const doc = parse("- [ ] Task [ created :: 2026-01-01 ]\n");
        apply(doc, { op: "toggle", target: { line: 1 } });
        assert.equal(doc.tasks[0].raw.match(/created/g).length, 1);

        const code = parse("- [x] Show `[ completion:: 2026-01-01 ]` [ created:: 2026-01-01 ] [ completion :: 2026-01-02 ]\n");
        apply(code, { op: "toggle", target: { line: 1 } });
        assert.equal(code.tasks[0].raw, "- [ ] Show `[ completion:: 2026-01-01 ]` [ created:: 2026-01-01 ]");

        const target = parse("# H\n");
        apply(target, { op: "insert-before", line: 0, text: "- [ ] New ^id\n```\n- [ ] example\n```\n" });
        assert.equal(target.tasks.length, 1);
        assert.equal(target.tasks[0].id, "id");
        assert.ok(target.tasks[0].lifecycle?.created);
        assert.ok(serialize(target).includes("```\n- [ ] example\n```\n"));
    });

    it("accepts and preserves CRLF", async () => {
        const source = "# H\r\n- [ ] a\r\n  - [ ] b\r\n";
        const ast = parseDocAst(source);
        assert.equal(ast.headings.length, 1);
        assert.equal(ast.headings[0].text, "H");
        assert.equal(ast.outline.find((o) => o.kind === "task")?.text, "a");
        assert.equal(serializeDocAst(ast.blocks), source);

        const stamped = stampCreatedOnTaskLines("- [ ] a [ created:: 2026-01-01 ]\r\n- [ ] b\r\n");
        assert.ok(stamped.startsWith("- [ ] a [ created:: 2026-01-01 ]\r\n- [ ] b [ created:: "));
        assert.ok(stamped.endsWith(" ]\r\n"));
        assert.equal(updateTaskFieldsOnLine("- [ ] a ^x\r", (f) => f), "- [ ] a ^x\r");

        const encrypted = await encryptTaskLine("- [ ] Secret\r", "pw");
        assert.ok(encrypted.endsWith("]\r"));
        assert.equal(await unlockDocumentTokens(`${encrypted}\n`, "pw"), 1);
        assert.equal(await decryptTaskLine(encrypted, "pw"), "- [ ] Secret {.private}\r");
    });

    it("tracks fences in containers and ignores inline code", () => {
        const quoted = ["> ```", "> - [ ] hidden", "> ```", "- [ ] real"];
        assert.deepEqual(fencedLineMask(quoted), [true, true, true, false]);
        assert.deepEqual(parse(quoted.join("\n")).tasks.map((t) => t.text), ["real"]);
        assert.equal(parseDocAst(quoted.join("\n")).blocks[0].hasTasks, false);

        const listed = ["- ```js", "  - [ ] hidden", "  ```", "- [ ] real"];
        assert.deepEqual(fencedLineMask(listed), [true, true, true, false]);
        const ast = parseDocAst(listed.join("\n"));
        assert.equal(ast.blocks.length, 1);
        assert.equal(ast.blocks[0].kind, "list");

        assert.deepEqual(fencedLineMask(["> ~~~", "> code", "- [ ] real"]), [true, true, false]);
        assert.deepEqual(fencedLineMask(["1. ~~~", "   code", "- [ ] real"]), [true, true, false]);
        assert.deepEqual(fencedLineMask(["> - ```", ">   x", ">   ```", "> y"]), [true, true, true, false]);

        const track = createFenceTracker();
        assert.equal(track("```code``` inline"), "outside");
        assert.equal(parseDocAst("```code``` inline\n# H").headings.length, 1);
        assert.equal(track("~~~ a`b"), "open");

        const html = renderHtml(parse("> ```\n> x\nafter\n"));
        assert.ok(html.includes("</code></pre>\n<p>after</p>"));
    });

    it("bounds expensive inputs", () => {
        const opts = { lineBreak: false, physics: false, autoNumber: false };
        const deep = "x^{".repeat(20000) + "y" + "}".repeat(20000);
        assert.ok(renderMathHtml(deep, false, opts).includes("math-sup"));

        const started = Date.now();
        const spaces = " ".repeat(20000);
        assert.equal(parseTaskSuffix(`[ a:: ${spaces}x`).fields.length, 0);
        assert.equal(parseTaskSuffix(`[ a:: ${spaces}x]`).fields[0].value, "x");
        assert.equal(parseTaskSuffix(`{${spaces}x`).mods.length, 0);
        assert.equal(parseTaskSuffix(`{${spaces}x}`).mods.length, 0);
        assert.equal(parseTaskSuffix(`a${spaces}b`).text, `a${spaces}b`);
        assert.ok(Date.now() - started < 1000);

        const line = "- [ ] a [ constructor:: ";
        assert.deepEqual(complete(line, 1, line.length + 1), []);
        assert.deepEqual(complete("- [ ] a [ __proto__:: ", 1, 23), []);
    });
});
