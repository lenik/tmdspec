package tmdspec.core;

import java.nio.file.*;
import java.time.LocalDate;
import java.util.*;
import java.util.regex.*;
import java.util.stream.Stream;

/** Context-sensitive completion shared by the editor integrations. */
public final class TmdCompletion {
    private TmdCompletion() {}

    /** Replace [start, end) with text and place the caret at start + caret. */
    public record Item(String label, String detail, int start, int end, String text, int caret) {}

    private static final class Builder {
        final List<Item> items = new ArrayList<>();
        final Set<String> seen = new HashSet<>();
        final int start, end;
        final String prefix;
        Builder(int start, int end, String prefix) { this.start = start; this.end = end; this.prefix = prefix; }

        void add(String label, String template, String detail) {
            if (!label.toLowerCase(Locale.ROOT).startsWith(prefix.toLowerCase(Locale.ROOT))) return;
            if (!seen.add(label)) return;
            int caret = template.indexOf('|');
            String text = caret < 0 ? template : template.substring(0, caret) + template.substring(caret + 1);
            if (caret < 0) caret = text.length();
            items.add(new Item(label, detail, start, end, text, caret));
        }
        void add(String label, String detail) { add(label, label, detail); }
        List<Item> done() { return items; }
    }

    public static List<Item> complete(String text, int offset, Path file) {
        offset = Math.max(0, Math.min(offset, text.length()));
        TmdSyntax.Document d = TmdSyntax.analyze(text);
        TmdSyntax.Line l = d.lines.get(d.lineAt(offset));
        int col = Math.min(offset, l.end) - l.start;
        String before = l.text.substring(0, col);
        String after = l.text.substring(col);

        // Fence information strings are editable even though the fence itself is literal.
        Matcher fence = Pattern.compile("^[ \\t]*(?:>[ \\t]*)*(?:(?:[-+*]|[0-9]+[.)])[ \\t]+)?(`{3,}|~{3,})([A-Za-z]*)$").matcher(before);
        if (fence.matches()) {
            boolean opening = true;
            for (TmdSyntax.Fold f : d.folds) {
                if ((f.kind().equals("Code") || f.kind().equals("Diagram") || f.kind().equals("Front matter")
                        || f.kind().equals("Math") || f.kind().equals("Comment"))
                        && f.start() < l.start && offset <= f.end()) {
                    opening = false;
                }
            }
            if (opening && l.index > 0) {
                TmdSyntax.Line prev = d.lines.get(l.index - 1);
                if (prev.literal && l.literal && isCode(d, prev) && isCode(d, l)) {
                    // A closing fence or a line inside a fence follows another literal code line.
                    opening = false;
                }
            }
            if (opening) {
                int end = offset;
                while (end < l.end && Character.isLetterOrDigit(text.charAt(end))) end++;
                Builder b = new Builder(offset - fence.group(2).length(), end, fence.group(2));
                for (String s : TmdSyntax.DIAGRAMS) b.add(s, "TMD diagram");
                for (String s : List.of("markdown", "text", "java", "javascript", "typescript", "python", "rust", "json", "yaml", "bash", "sql", "css", "html"))
                    b.add(s, "Code language");
                return b.done();
            }
            return List.of();
        }

        int commentStart = before.lastIndexOf("<!--");
        if (commentStart >= 0 && before.indexOf("-->", commentStart) < 0) {
            String inside = before.substring(commentStart + 4);
            int absolute = l.start + commentStart;
            if (!insideCodeOrOtherBlock(d, l, absolute)) {
                Matcher dm = Pattern.compile("^[ \\t]*tmd:[ \\t](.*)$").matcher(inside);
                if (dm.matches()) {
                    String body = dm.group(1);
                    int sep = -1;
                    for (int i = 0; i < body.length(); i++) {
                        char c = body.charAt(i);
                        if (c == ';' || c == ',' || Character.isWhitespace(c)) sep = i;
                    }
                    String current = body.substring(sep + 1);
                    int eq = current.indexOf('=');
                    int end = offset;
                    while (end < l.end) {
                        char c = text.charAt(end);
                        if (Character.isWhitespace(c) || c == ';' || c == ',' || c == '=' || text.startsWith("-->", end)) break;
                        end++;
                    }
                    if (eq >= 0) {
                        String key = current.substring(0, eq);
                        String base = key.replaceFirst("\\.[1-9]$", "");
                        String value = current.substring(eq + 1);
                        Builder b = new Builder(offset - value.length(), end, value);
                        if (base.equals("css")) {
                            for (String f : files(file, Set.of(".css"))) b.add(f, "Stylesheet");
                            b.add("style.css", "Stylesheet");
                        } else {
                            for (String v : TmdSyntax.DIRECTIVES.getOrDefault(base, List.of())) b.add(v, "Value for " + key);
                        }
                        return b.done();
                    }
                    if (after.startsWith("=")) end = offset;
                    Builder b = new Builder(offset - current.length(), end, current);
                    for (String key : TmdSyntax.DIRECTIVES.keySet())
                        b.add(key, after.startsWith("=") ? key : key + "=", "TMD directive");
                    return b.done();
                }
                String p = inside.stripLeading();
                if (!p.isEmpty() && "tmd:".startsWith(p) || p.isEmpty()) {
                    Builder b = new Builder(offset - p.length(), offset, p);
                    b.add("tmd:", "tmd: ", "TMD directive");
                    return b.done();
                }
                return List.of();
            }
        }

        if (l.literal) return List.of();
        if (insideInlineLiteral(d, l, offset)) return List.of();

        // Wiki links.
        int wiki = before.lastIndexOf("[[");
        if (wiki >= 0 && before.indexOf("]]", wiki) < 0) {
            String inner = before.substring(wiki + 2);
            if (!inner.contains("|")) {
                int hash = inner.indexOf('#');
                int end = offset;
                while (end < l.end && text.charAt(end) != ']' && text.charAt(end) != '|' && text.charAt(end) != '#') end++;
                if (hash >= 0) {
                    String target = inner.substring(0, hash);
                    String p = inner.substring(hash + 1);
                    Builder b = new Builder(offset - p.length(), end, p);
                    TmdSyntax.Document targetDoc = d;
                    if (!target.isEmpty()) targetDoc = loadLinked(file, target);
                    if (targetDoc != null) {
                        for (TmdSyntax.Line x : targetDoc.lines) {
                            if (x.heading > 0) b.add(x.anchor, "Heading: " + x.title);
                        }
                    }
                    return b.done();
                }
                Builder b = new Builder(offset - inner.length(), end, inner);
                for (String f : files(file, Set.of(".tmd", ".md", ".markdown"))) {
                    String name = f.replaceFirst("\\.(tmd|md|markdown)$", "");
                    b.add(name, "Document");
                }
                for (TmdSyntax.Line x : d.lines) if (x.heading > 0) b.add("#" + x.anchor, "Heading: " + x.title);
                return b.done();
            }
            return List.of();
        }

        String content = col >= l.content ? l.text.substring(l.content, col) : "";

        // Checkbox completion.
        Matcher checkbox = Pattern.compile("^([-+*]|[0-9]+[.)])[ \\t]+\\[([^\\]]*)$").matcher(content);
        if (checkbox.matches()) {
            String p = "[" + checkbox.group(2);
            int start = offset - p.length();
            int end = offset;
            Matcher rest = Pattern.compile("^[^ \\t\\]]?\\]").matcher(after);
            if (rest.lookingAt()) end += rest.end();
            else if (after.startsWith("]")) end++;
            Builder b = new Builder(start, end, p);
            String space = end < l.end && !TmdSyntax.ws(text.charAt(end)) ? " " : (end == l.end ? " " : "");
            b.add("[ ]", "[ ]" + space, "Open task");
            b.add("[x]", "[x]" + space, "Done task");
            b.add("[-]", "[-]" + space, "Closed task");
            b.add("[/]", "[/]" + space, "Cancelled task");
            return b.done();
        }

        boolean task = isTaskLine(l);

        // Metadata keys and values.
        if (task) {
            int open = before.lastIndexOf('[');
            if (open >= l.body && before.indexOf(']', open) < 0) {
                String inner = before.substring(open + 1);
                int colon = inner.indexOf("::");
                if (colon >= 0) {
                    String key = inner.substring(0, colon).trim();
                    String raw = inner.substring(colon + 2);
                    String value = raw.stripLeading();
                    if (key.equals("tags") || key.equals("assignee")) {
                        int comma = value.lastIndexOf(',');
                        int space = value.lastIndexOf(' ');
                        int cut = Math.max(comma, space);
                        if (cut >= 0) value = value.substring(cut + 1);
                    }
                    int end = offset;
                    while (end < l.end && text.charAt(end) != ']' && text.charAt(end) != ',' 
                            && !((key.equals("tags") || key.equals("assignee")) && TmdSyntax.ws(text.charAt(end)))) end++;
                    while (end > offset && TmdSyntax.ws(text.charAt(end - 1))) end--;
                    Builder b = new Builder(offset - value.length(), end, value);
                    String today = LocalDate.now().toString();
                    if (key.equals("priority")) {
                        for (int i = 1; i <= 5; i++) b.add(Integer.toString(i), i == 1 ? "Highest priority" : i == 5 ? "Lowest priority" : "Priority");
                    } else if (TmdSyntax.DATES.contains(key)) {
                        b.add(today, "Today");
                        b.add(LocalDate.now().plusDays(1).toString(), "Tomorrow");
                    } else if (key.equals("est") || key.equals("spent")) {
                        for (String v : List.of("15m", "30m", "1h", "2h", "4h", "1d")) b.add(v, "Duration");
                    } else if (key.equals("repeat")) {
                        for (String v : List.of("every day", "every weekdays", "every week", "every month", "every 2w")) b.add(v, "Recurrence");
                    } else if (key.equals("tags")) {
                        for (String v : labels(d, TmdSyntax.Kind.TAG)) b.add(v, "Tag");
                    } else if (key.equals("assignee")) {
                        for (String v : labels(d, TmdSyntax.Kind.ASSIGNEE)) b.add(v, "Assignee");
                    }
                    return b.done();
                }
                if (inner.matches("[ \\t]*[A-Za-z_]*")) {
                    String p = inner.stripLeading();
                    int close = l.text.indexOf(']', col);
                    int nextOpen = l.text.indexOf('[', col);
                    boolean closed = close >= 0 && (nextOpen < 0 || close < nextOpen);
                    String existing = closed ? l.text.substring(col, close) : "";
                    int keyEnd = offset;
                    while (keyEnd < l.end && (Character.isLetterOrDigit(text.charAt(keyEnd)) || text.charAt(keyEnd) == '_')) keyEnd++;
                    Builder b;
                    if (closed && existing.contains("::")) {
                        b = new Builder(offset - p.length(), keyEnd, p);
                        for (String key : TmdSyntax.METADATA) b.add(key, "Task metadata");
                    } else {
                        int end = closed && existing.isBlank() ? l.start + close + 1 : keyEnd;
                        // Replace the whole opening bracket to produce canonical spacing.
                        b = new Builder(l.start + open, end, p);
                        for (String key : TmdSyntax.METADATA) {
                            // Builder filters by label; include the bracket only in inserted text.
                            b.add(key, "[ " + key + ":: | ]", "Task metadata");
                        }
                    }
                    return b.done();
                }
            }
        }

        // Presentation and image attributes.
        int brace = before.lastIndexOf('{');
        if (brace >= 0 && before.indexOf('}', brace) < 0) {
            boolean image = brace > 0 && before.charAt(brace - 1) == ')';
            String inner = before.substring(brace + 1);
            int cut = Math.max(inner.lastIndexOf(' '), inner.lastIndexOf('\t'));
            String p = inner.substring(cut + 1);
            int end = offset;
            while (end < l.end && !TmdSyntax.ws(text.charAt(end)) && text.charAt(end) != '}') end++;
            Builder b = new Builder(offset - p.length(), end, p);
            if (image) {
                b.add("width=", "width=|640", "Image width");
                b.add("height=", "height=|360", "Image height");
            }
            b.add(".private", "Private task");
            for (String c : List.of(".highlight", ".important", ".rounded", ".shadow", ".border", ".left", ".center", ".right", ".icon", ".no-icon"))
                b.add(c, "CSS class");
            if (!image) {
                b.add("color=", "color=|#0a66c2", "Text color");
                b.add("background-color=", "background-color=|", "Background color");
                b.add("width=", "width=|", "Width");
                b.add("height=", "height=|", "Height");
            }
            for (String k : List.of("background", "opacity", "font-weight", "font-style", "text-decoration", "border",
                    "border-color", "border-radius", "max-width", "max-height", "float", "clear", "margin", "style"))
                b.add(k + "=", k + "=|", "Presentation attribute");
            return b.done();
        }

        // Inline tags and assignees.
        int p = col;
        while (p > 0 && TmdSyntax.label(l.text.charAt(p - 1))) p--;
        if (p > 0 && (l.text.charAt(p - 1) == '#' || l.text.charAt(p - 1) == '@')) {
            int sigil = p - 1;
            char c = l.text.charAt(sigil);
            char prev = sigil > 0 ? l.text.charAt(sigil - 1) : 0;
            boolean blocked = sigil > 0 && (TmdSyntax.alpha(prev) || TmdSyntax.digit(prev) || prev == '_' || prev == '.'
                    || prev == '/' || prev == '-' || prev == c);
            if (!blocked) {
                int end = offset;
                while (end < l.end && TmdSyntax.label(text.charAt(end))) end++;
                Builder b = new Builder(l.start + p, end, l.text.substring(p, col));
                for (String v : labels(d, c == '#' ? TmdSyntax.Kind.TAG : TmdSyntax.Kind.ASSIGNEE))
                    b.add(v, c == '#' ? "Tag" : "Assignee");
                return b.done();
            }
        }

        // Task identifier completion.
        Matcher id = Pattern.compile("(?:^|[ \\t])\\^([A-Za-z0-9_-]*)$").matcher(before);
        if (task && id.find() && after.isBlank()) {
            String prefix = id.group(1);
            Builder b = new Builder(offset - prefix.length(), l.end, prefix);
            String body = l.text.substring(l.body);
            String generated = TmdSyntax.slug(body.split("[ \\t]+(?:\\{|\\[[ \\t]*[A-Za-z_]+[ \\t]*::)", 2)[0]);
            generated = generated.replaceAll("[^A-Za-z0-9_-]", "");
            if (generated.length() > 40) generated = generated.substring(0, 40).replaceAll("-+$", "");
            if (generated.isEmpty()) generated = "task";
            Set<String> used = new HashSet<>();
            for (TmdSyntax.Token tok : d.tokens) if (tok.kind() == TmdSyntax.Kind.IDENTIFIER)
                used.add(text.substring(tok.start() + 1, tok.end()));
            String unique = generated;
            for (int n = 2; used.contains(unique); n++) unique = generated + "-" + n;
            b.add(unique, "Unique task identifier");
            return b.done();
        }

        // General snippets.
        String word = before;
        int w = col;
        while (w > 0 && (Character.isLetter(l.text.charAt(w - 1)) || l.text.charAt(w - 1) == '<')) w--;
        word = l.text.substring(w, col);
        Builder b = new Builder(l.start + w, offset, word);
        if (content.isBlank() || w == l.content) {
            b.add("task", "- [ ] |", "Open task");
            b.add("done", "- [x] |", "Done task");
            b.add("private", "- [ ] | {.private}", "Private task");
            b.add("heading", "# |", "Heading");
            b.add("mermaid", "```mermaid\nflowchart LR\n  A[Start] --> B[Finish]\n```|", "Mermaid diagram");
            b.add("sequence", "```sequence\nparticipant Editor\nUser -> Editor: Save\n```|", "Sequence diagram");
            b.add("flowchart", "```flowchart\nst=>start: Start\ne=>end: End\nst->e\n```|", "Flowchart");
            b.add("chart", "```chart\ntype: bar\n\n| Category | Value |\n| --- | ---: |\n| Open | 1 |\n```|", "Chart");
            b.add("code", "```text\n|\n```", "Fenced code");
            b.add("math", "$$\n|\n$$", "Display math");
            if (l.index < 30) b.add("directive", "<!-- tmd: mode=preview; | -->", "TMD directive");
            if (l.index == 0) b.add("frontmatter", "---\ntitle: |\n---", "Front matter");
        }
        if (task) {
            int insert = l.end;
            Matcher trailing = Pattern.compile("[ \\t]+\\^[A-Za-z0-9_-]+[ \\t]*$").matcher(l.text);
            if (trailing.find()) insert = trailing.start();
            else while (insert > l.start && TmdSyntax.ws(text.charAt(insert - 1))) insert--;
            // Offer metadata snippets only when the caret is near the suffix or the user typed a word.
            if (!word.isEmpty()) {
                for (String key : TmdSyntax.METADATA) {
                    String label = key;
                    if (label.startsWith(word.toLowerCase(Locale.ROOT))) {
                        String replacement = "[ " + key + "::  ]";
                        int caret = 2 + key.length() + 4;
                        // The current word is replaced; if it is not at the suffix, insert metadata before the identifier.
                        if (offset >= insert || l.text.substring(col).isBlank()) {
                            b.add(label, "[ " + key + ":: | ]", "Task metadata");
                        } else if (b.seen.add(label)) {
                            // Keep the word? A metadata snippet should replace the typed prefix.
                            String line = text.substring(l.start, insert);
                            String prefixRemoved = text.substring(l.start + w, offset);
                            int target = insert - prefixRemoved.length();
                            String beforeWord = text.substring(l.start, l.start + w);
                            String middle = text.substring(offset, insert);
                            String combined = beforeWord + middle;
                            String rebuilt = combined.stripTrailing() + " [ " + key + "::  ]";
                            int pos = combined.stripTrailing().length() + 1 + caret;
                            b.items.add(new Item(label, "Task metadata", l.start, insert, rebuilt, pos));
                        }
                    }
                }
            }
        }
        b.add("link", "[|](https://example.com)", "Markdown link");
        b.add("wiki", "[[|]]", "Wiki link");
        b.add("image", "![|](img.png){width=640 height=360}", "Image with size");
        b.add("highlight", "==|==", "Highlighted text");
        b.add("comment", "<!-- | -->", "Comment");
        if (l.index < 30) b.add("<!--", "<!-- tmd: | -->", "TMD directive");

        // Adapt multiline snippets to the document's line endings.
        if (text.contains("\r\n")) {
            List<Item> adjusted = new ArrayList<>();
            for (Item it : b.items) {
                if (!it.text().contains("\n")) { adjusted.add(it); continue; }
                String left = it.text().substring(0, it.caret()).replace("\n", "\r\n");
                String right = it.text().substring(it.caret()).replace("\n", "\r\n");
                adjusted.add(new Item(it.label(), it.detail(), it.start(), it.end(), left + right, left.length()));
            }
            return adjusted;
        }
        return b.done();
    }

    static boolean isTaskLine(TmdSyntax.Line l) {
        return l.task && l.body >= 0;
    }

    private static boolean isCode(TmdSyntax.Document d, TmdSyntax.Line l) {
        for (int i = l.start; i < l.end; i++) {
            TmdSyntax.Kind k = d.kindAt(i);
            if (k == TmdSyntax.Kind.CODE || k == TmdSyntax.Kind.FENCE || k == TmdSyntax.Kind.DIAGRAM
                    || k == TmdSyntax.Kind.DIRECTIVE_KEY) return true;
        }
        return false;
    }

    private static boolean insideCodeOrOtherBlock(TmdSyntax.Document d, TmdSyntax.Line l, int at) {
        if (l.literal) {
            TmdSyntax.Kind k = d.kindAt(at);
            return k != TmdSyntax.Kind.DIRECTIVE && k != TmdSyntax.Kind.COMMENT;
        }
        return at < d.text.length() && d.kindAt(at) == TmdSyntax.Kind.CODE;
    }

    private static boolean insideInlineLiteral(TmdSyntax.Document d, TmdSyntax.Line l, int offset) {
        if (offset <= l.start) return false;
        for (TmdSyntax.Token tok : d.tokens) {
            if (tok.start() >= l.end) break;
            if (tok.end() <= l.start) continue;
            if ((tok.kind() == TmdSyntax.Kind.CODE || tok.kind() == TmdSyntax.Kind.MATH || tok.kind() == TmdSyntax.Kind.COMMENT)
                    && tok.start() < offset && offset <= tok.end()) {
                if (offset == tok.end()) {
                    String s = d.text.substring(tok.start(), tok.end());
                    if (tok.kind() == TmdSyntax.Kind.CODE && s.length() > 1 && s.endsWith("`")) return false;
                    if (tok.kind() == TmdSyntax.Kind.MATH && s.length() > 1 && s.endsWith("$")) return false;
                    if (tok.kind() == TmdSyntax.Kind.COMMENT && s.endsWith("-->")) return false;
                }
                return true;
            }
        }
        return false;
    }

    private static Set<String> labels(TmdSyntax.Document d, TmdSyntax.Kind kind) {
        Set<String> out = new LinkedHashSet<>();
        String field = kind == TmdSyntax.Kind.TAG ? "tags" : "assignee";
        for (int i = 0; i < d.tokens.size(); i++) {
            TmdSyntax.Token tok = d.tokens.get(i);
            if (tok.kind() == kind) {
                String s = d.text.substring(tok.start(), tok.end());
                if (s.length() > 1) out.add(s.substring(1));
            } else if (tok.kind() == TmdSyntax.Kind.METADATA_KEY && d.text.substring(tok.start(), tok.end()).equals(field)) {
                int close = d.text.indexOf(']', tok.end());
                int colon = d.text.indexOf("::", tok.end());
                if (colon >= 0 && close > colon) {
                    String value = d.text.substring(colon + 2, close).trim();
                    for (String part : value.split(kind == TmdSyntax.Kind.TAG && value.contains(",") ? "," : "[,\\s]+")) {
                        part = part.trim();
                        if (part.startsWith("#") || part.startsWith("@")) part = part.substring(1);
                        if (!part.isEmpty()) out.add(part);
                    }
                }
            }
        }
        return out;
    }

    private static List<String> files(Path file, Set<String> extensions) {
        if (file == null) return List.of();
        Path dir = file.toAbsolutePath().getParent();
        if (dir == null || !Files.isDirectory(dir)) return List.of();
        List<String> out = new ArrayList<>();
        try (Stream<Path> stream = Files.list(dir)) {
            stream.limit(1000).sorted().forEach(p -> {
                if (!Files.isRegularFile(p) || p.equals(file.toAbsolutePath())) return;
                String name = p.getFileName().toString();
                String lower = name.toLowerCase(Locale.ROOT);
                for (String ext : extensions) if (lower.endsWith(ext)) { out.add(name); break; }
            });
        } catch (Exception ignored) {
            // Completion remains available when the directory cannot be read.
        }
        return out;
    }

    private static TmdSyntax.Document loadLinked(Path file, String target) {
        if (file == null) return null;
        try {
            Path dir = file.toAbsolutePath().getParent();
            for (String ext : List.of("", ".tmd", ".md")) {
                Path p = dir.resolve(target + ext).normalize();
                String n = p.toString().toLowerCase(Locale.ROOT);
                if ((n.endsWith(".tmd") || n.endsWith(".md") || n.endsWith(".markdown"))
                        && Files.isRegularFile(p) && Files.size(p) <= 2_000_000)
                    return TmdSyntax.analyze(Files.readString(p));
            }
        } catch (Exception ignored) {
            // Ignore unavailable linked documents.
        }
        return null;
    }
}
