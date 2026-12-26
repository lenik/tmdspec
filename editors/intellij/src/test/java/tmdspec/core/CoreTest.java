package tmdspec.core;

import java.nio.file.*;
import java.nio.file.attribute.PosixFilePermission;
import java.util.*;

public final class CoreTest {
    private static int checks;

    static void check(boolean condition, String message) {
        checks++;
        if (!condition) throw new AssertionError(message);
    }

    static TmdSyntax.Kind kind(String text, String part) {
        int p = text.indexOf(part);
        if (p < 0) throw new AssertionError("Missing text: " + part);
        return TmdSyntax.analyze(text).kindAt(p);
    }

    static void expect(String text, String part, TmdSyntax.Kind expected) {
        TmdSyntax.Kind actual = kind(text, part);
        check(actual == expected, "Expected " + expected + " for '" + part + "' in:\n" + text + "\nActual: " + actual);
    }

    static List<String> completions(String marked) {
        int p = marked.indexOf('¦');
        String text = marked.substring(0, p) + marked.substring(p + 1);
        List<TmdCompletion.Item> items = TmdCompletion.complete(text, p, null);
        List<String> labels = new ArrayList<>();
        for (TmdCompletion.Item i : items) {
            check(i.start() >= 0 && i.start() <= p && i.end() >= p && i.end() <= text.length(), "Invalid completion range: " + i);
            check(i.caret() >= 0 && i.caret() <= i.text().length(), "Invalid completion caret: " + i);
            labels.add(i.label());
        }
        return labels;
    }

    static void invariants(String text) {
        TmdSyntax.Document d = TmdSyntax.analyze(text);
        int p = 0;
        for (TmdSyntax.Token t : d.tokens) {
            check(t.start() == p && t.end() > t.start(), "Token coverage");
            p = t.end();
        }
        check(p == text.length(), "Complete token coverage");
        for (int i = 0; i < d.folds.size(); i++) {
            TmdSyntax.Fold a = d.folds.get(i);
            check(a.start() >= 0 && a.end() > a.start() && a.end() <= text.length(), "Fold bounds: " + a);
            for (int j = i + 1; j < d.folds.size(); j++) {
                TmdSyntax.Fold b = d.folds.get(j);
                boolean nested = a.start() <= b.start() && b.end() <= a.end() || b.start() <= a.start() && a.end() <= b.end();
                check(nested || a.end() <= b.start() || b.end() <= a.start(), "Crossing folds: " + a + " " + b);
            }
        }
        for (TmdSyntax.Diagnostic x : d.diagnostics)
            check(x.start() >= 0 && x.end() >= x.start() && x.end() <= text.length(), "Diagnostic bounds: " + x);
    }

    public static void main(String[] args) throws Exception {
        String doc = """
                ---
                title: Plan
                - [ ] front matter
                ---
                <!-- tmd: mode=preview; sidebar=outline; order=due; numbering=source; css=style.css -->
                # Release plan
                - [ ] Prepare @alice #release {.highlight #launch color=#0a66c2} [ priority:: 1 ] ^prepare
                  - [x] Write notes
                  - [-] Closed
                  - [/] Cancelled
                - [ ] Secret {.private}
                See [[roadmap#release|the roadmap]] and ==important==.
                ![Architecture](img.png){width=640 height=360}
                ```mermaid
                flowchart LR
                  A --> B
                ```
                ~~~text
                - [ ] hidden task
                ~~~
                $$
                E = mc^2
                $$
                <!--
                multiline comment
                -->
                """;
        invariants(doc);
        TmdSyntax.Document d = TmdSyntax.analyze(doc);
        check(d.diagnostics.isEmpty(), "Valid document diagnostics: " + d.diagnostics);
        Set<String> folds = new HashSet<>();
        for (TmdSyntax.Fold f : d.folds) folds.add(f.kind());
        for (String f : List.of("Front matter", "Heading", "Task", "Diagram", "Code", "Math", "Comment"))
            check(folds.contains(f), "Missing fold " + f + ": " + folds);

        expect(doc, "[ ] Prepare", TmdSyntax.Kind.TASK_OPEN);
        expect(doc, "[x]", TmdSyntax.Kind.TASK_DONE);
        expect(doc, "[-]", TmdSyntax.Kind.TASK_CLOSED);
        expect(doc, "[/]", TmdSyntax.Kind.TASK_CANCELLED);
        expect(doc, "@alice", TmdSyntax.Kind.ASSIGNEE);
        expect(doc, "#release", TmdSyntax.Kind.TAG);
        expect(doc, ".highlight", TmdSyntax.Kind.ATTRIBUTE);
        expect(doc, "priority::", TmdSyntax.Kind.METADATA_KEY);
        expect(doc, "^prepare", TmdSyntax.Kind.IDENTIFIER);
        expect(doc, ".private", TmdSyntax.Kind.PRIVATE);
        expect(doc, "[[roadmap", TmdSyntax.Kind.LINK);
        expect(doc, "==important", TmdSyntax.Kind.HIGHLIGHT);
        expect(doc, "width=640", TmdSyntax.Kind.ATTRIBUTE);
        expect(doc, "mode=preview", TmdSyntax.Kind.DIRECTIVE_KEY);
        expect(doc, "hidden task", TmdSyntax.Kind.CODE);
        expect(doc, "front matter", TmdSyntax.Kind.FRONT_MATTER);
        expect(doc, "E = mc", TmdSyntax.Kind.MATH);

        for (String marker : List.of("-", "*", "+", "1.", "12)")) {
            for (String state : List.of(" ", "x", "-", "/")) {
                String s = "  > > " + marker + " [" + state + "] task";
                check(TmdSyntax.analyze(s).lines.get(0).task, "Task form: " + s);
            }
        }
        for (String state : List.of("X", "d", "D", "y")) {
            String s = "- [" + state + "] task";
            expect(s, "[" + state + "]", TmdSyntax.Kind.INVALID);
            check(!TmdSyntax.analyze(s).lines.get(0).task, "Invalid task: " + s);
        }
        for (String alias : List.of("canceled", "completed", "p", "tag", "id", "start", "end")) {
            String s = "- [ ] task [ " + alias + ":: value ]";
            expect(s, alias + "::", TmdSyntax.Kind.INVALID);
            check(TmdSyntax.analyze(s).diagnostics.stream().anyMatch(x -> x.code().equals("invalid-metadata")), "Alias: " + alias);
        }
        expect("- [ ] secret {hide}", "{hide}", TmdSyntax.Kind.INVALID);
        expect("- [ ] secret {.hide}", "{.hide}", TmdSyntax.Kind.INVALID);
        expect("<!-- tmd: view=preview -->", "view=", TmdSyntax.Kind.INVALID);
        expect("- [ ] bad [ priority:: high ]", "high", TmdSyntax.Kind.METADATA_VALUE);
        check(!TmdSyntax.analyze("- [ ] bad [ priority:: high ]").diagnostics.isEmpty(), "Invalid priority");
        check(!TmdSyntax.analyze("- [ ] bad [ due:: 2026-02-30 ]").diagnostics.isEmpty(), "Invalid date");
        check(TmdSyntax.analyze("- [ ] a ^same\n- [ ] b ^same").diagnostics.stream().anyMatch(x -> x.code().equals("duplicate-id")), "Duplicate IDs");

        expect("````\n```\n- [ ] inner\n````\n- [ ] outer", "[ ] inner", TmdSyntax.Kind.CODE);
        expect("````\n```\n- [ ] inner\n````\n- [ ] outer", "[ ] outer", TmdSyntax.Kind.TASK_OPEN);
        expect("~~~\n```\n- [ ] inner\n~~~", "[ ] inner", TmdSyntax.Kind.CODE);
        expect("> ```\n> - [ ] inner\n> ```\n- [ ] outer", "[ ] outer", TmdSyntax.Kind.TASK_OPEN);
        expect("```\n- [ ] unclosed", "[ ] unclosed", TmdSyntax.Kind.CODE);
        expect("`- [ ] #tag @alice`", "#tag", TmdSyntax.Kind.CODE);
        expect("mail alice@example.com", "@example", TmdSyntax.Kind.TEXT);
        expect("- [ ] Keep [ priority:: 1 ] in middle", "priority", TmdSyntax.Kind.TEXT);
        expect("$$\n- [ ] ordinary", "[ ] ordinary", TmdSyntax.Kind.TASK_OPEN);
        expect("text\n---\n- [ ] task", "[ ] task", TmdSyntax.Kind.TASK_OPEN);
        for (String lang : TmdSyntax.DIAGRAMS)
            expect("```" + lang + "\n- [ ] diagram\n```", "- [ ] diagram", TmdSyntax.Kind.DIAGRAM);

        List<String> meta = completions("- [ ] task [ ¦");
        check(meta.equals(TmdSyntax.METADATA), "Metadata completion: " + meta);
        check(completions("- [ ] task [ pr¦").equals(List.of("priority")), "Filtered metadata");
        check(completions("- [ ] task [ priority:: ¦ ]").equals(List.of("1", "2", "3", "4", "5")), "Priority completion");
        check(completions("- [¦").equals(List.of("[ ]", "[x]", "[-]", "[/]")), "Checkbox completion");
        check(completions("<!-- tmd: ¦ -->").equals(new ArrayList<>(TmdSyntax.DIRECTIVES.keySet())), "Directive completion");
        check(completions("<!-- tmd: mode=p¦ -->").equals(List.of("preview")), "Directive value completion");
        check(completions("![a](b.png){w¦}").equals(List.of("width=")), "Image completion: " + completions("![a](b.png){w¦}"));
        check(completions("- [ ] #work\n- [ ] #w¦").contains("work"), "Tag completion");
        check(completions("- [ ] @alice\n- [ ] @a¦").contains("alice"), "Assignee completion");
        check(completions("# Release plan\n[[#re¦").contains("release-plan"), "Wiki completion");
        check(completions("```me¦").equals(List.of("mermaid")), "Fence completion");
        check(completions("```text\n- [¦\n```").isEmpty(), "No completion inside code");
        check(completions("```text\n```me¦\n```").isEmpty(), "No fence completion inside code");
        check(completions("`#wo¦`").isEmpty(), "No completion inside inline code");

        String metadataText = "- [ ] task [ pr";
        TmdCompletion.Item item = TmdCompletion.complete(metadataText, metadataText.length(), null).get(0);
        String inserted = metadataText.substring(0, item.start()) + item.text() + metadataText.substring(item.end());
        check(inserted.equals("- [ ] task [ priority::  ]"), "Canonical metadata insertion: " + inserted);

        String unicode = "😀 abc\r\nsecond\n";
        String json = """
                {"files":[{"file":"a.tmd","diagnostics":[
                {"severity":"error","code":"x","message":"bad \\u0041","line":1,"column":4,"endLine":1,"endColumn":7,
                "suggestion":{"start":3,"end":6,"text":"xyz"}},
                {"severity":"warning","code":"y","message":"warn","line":2,"column":1,"endLine":2,"endColumn":3}
                ]}],"errors":1,"warnings":1}
                """;
        List<TmdSyntax.Diagnostic> parsed = TmdLint.parse(json, unicode);
        check(parsed.size() == 2 && parsed.get(0).start() == 3 && parsed.get(0).end() == 6, "UTF-16 diagnostic columns");
        check(parsed.get(0).message().equals("bad A"), "JSON escapes");
        check(parsed.get(1).start() == unicode.indexOf("second") && parsed.get(1).suggestion() == null, "CRLF diagnostic lines");

        TmdLint.Result missing = TmdLint.lint("- [X] bad", null, "/nonexistent/tmdspec");
        check(!missing.external() && !missing.diagnostics().isEmpty(), "Missing CLI fallback");

        if (!System.getProperty("os.name").toLowerCase(Locale.ROOT).contains("win")) {
            Path dir = Files.createTempDirectory("tmd-lint-test");
            Path cli = dir.resolve("tmdspec");
            try {
                Path response = dir.resolve("response.json");
                Files.writeString(response, json);
                Files.writeString(cli, "#!/bin/sh\n"
                        + "[ \"$1 $2 $3 $4\" = \"lint --format json --stdin\" ] || exit 2\n"
                        + "[ \"$5\" = \"" + dir.resolve("file name.tmd") + "\" ] || exit 2\n"
                        + "cat > '" + dir.resolve("input.txt") + "'\n"
                        + "cat '" + response + "'\nexit 1\n");
                Files.setPosixFilePermissions(cli, EnumSet.allOf(PosixFilePermission.class));
                TmdLint.Result r = TmdLint.lint(unicode, dir.resolve("file name.tmd"), cli.toString());
                check(r.external() && r.diagnostics().size() == 2, "CLI exit 1: " + r);
                check(Files.readString(dir.resolve("input.txt")).equals(unicode), "CLI stdin");

                Files.writeString(cli, "#!/bin/sh\ncat >/dev/null\nprintf '%s' '{\"files\":[],\"errors\":0,\"warnings\":0}'\n");
                r = TmdLint.lint("ok", null, cli.toString());
                check(r.external() && r.diagnostics().isEmpty(), "CLI exit 0");

                Files.writeString(cli, "#!/bin/sh\necho failure >&2\nexit 2\n");
                r = TmdLint.lint("- [X] bad", null, cli.toString());
                check(!r.external() && r.status().contains("exit code 2"), "CLI exit 2 fallback");

                Files.writeString(cli, "#!/bin/sh\necho invalid\n");
                r = TmdLint.lint("ok", null, cli.toString());
                check(!r.external(), "Invalid JSON fallback");

                Files.writeString(cli, "#!/bin/sh\nsleep 10\n");
                boolean timedOut = false;
                long begin = System.nanoTime();
                try { TmdLint.run(cli.toString(), "x".repeat(200000), null, 300); }
                catch (java.io.IOException e) { timedOut = true; }
                check(timedOut && System.nanoTime() - begin < java.util.concurrent.TimeUnit.SECONDS.toNanos(5), "CLI timeout");
            } finally {
                try (var stream = Files.list(dir)) {
                    for (Path p : stream.toList()) Files.deleteIfExists(p);
                }
                Files.deleteIfExists(dir);
            }
        }

        invariants("");
        invariants(doc.replace("\n", "\r\n"));
        invariants("\uFEFF" + doc);
        Random random = new Random(42);
        String[] fragments = {"# ", "- [ ] ", "- [X] ", "\n", "\r\n", "```", "~~~", "$$", "<!--", "-->",
                "> ", "  ", "{", "}", "[", "]", "::", "^id", "**", "_", "==", "`", "#tag", "@a", "---", "x", " "};
        for (int i = 0; i < 500; i++) {
            StringBuilder b = new StringBuilder();
            int n = random.nextInt(40);
            for (int j = 0; j < n; j++) b.append(fragments[random.nextInt(fragments.length)]);
            String s = b.toString();
            invariants(s);
            int offset = random.nextInt(s.length() + 1);
            for (TmdCompletion.Item c : TmdCompletion.complete(s, offset, null))
                check(c.start() >= 0 && c.start() <= offset && c.end() >= offset && c.end() <= s.length(),
                        "Random completion range: " + c + " in " + s + " at " + offset);
        }
        System.out.println("Core tests passed (" + checks + " checks).");
    }
}
