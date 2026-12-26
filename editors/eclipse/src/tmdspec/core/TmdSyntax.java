package tmdspec.core;

import java.util.*;
import java.util.regex.*;

/** IDE-independent analysis of canonical TMD documents. Offsets are UTF-16 code units. */
public final class TmdSyntax {
    private TmdSyntax() {}

    public enum Kind {
        TEXT, HEADING, LIST, QUOTE, TASK_OPEN, TASK_DONE, TASK_CLOSED, TASK_CANCELLED,
        INVALID, ATTRIBUTE, PRIVATE, METADATA_KEY, METADATA_VALUE, IDENTIFIER,
        TAG, ASSIGNEE, LINK, HIGHLIGHT, BOLD, ITALIC, STRIKE, CODE, FENCE, DIAGRAM,
        MATH, FRONT_MATTER, COMMENT, DIRECTIVE, DIRECTIVE_KEY, DIRECTIVE_VALUE
    }

    public record Token(int start, int end, Kind kind) {}
    /** Fold starts at the end of its first line, leaving that line visible. */
    public record Fold(int start, int end, String kind) {}
    public record Diagnostic(String severity, String code, String message, int start, int end, Suggestion suggestion) {}
    public record Suggestion(int start, int end, String text) {}

    public static final List<String> METADATA = List.of("priority", "tags", "assignee", "fullname", "email",
            "est", "spent", "created", "started", "scheduled", "due", "completion", "cancelled", "repeat", "enc");
    public static final List<String> DATES = List.of("created", "started", "scheduled", "due", "completion", "cancelled");
    public static final List<String> DIAGRAMS = List.of("mermaid", "sequence", "flowchart", "chart");
    public static final Map<String, String> ALIASES;
    public static final Map<String, String> DIRECTIVE_ALIASES;
    public static final Map<String, List<String>> DIRECTIVES;

    static {
        Map<String, String> a = new LinkedHashMap<>();
        String[] pairs = {
            "canceled", "cancelled", "completed", "completion", "p", "priority", "tag", "tags",
            "id", "^task-id", "start", "started", "end", "due", "assignees", "assignee",
            "owner", "assignee", "at", "assignee", "full_name", "fullname", "full-name", "fullname",
            "mail", "email", "estimate", "est", "recur", "repeat", "every", "repeat"
        };
        for (int i = 0; i < pairs.length; i += 2) a.put(pairs[i], pairs[i + 1]);
        ALIASES = Collections.unmodifiableMap(a);

        Map<String, String> d = new LinkedHashMap<>();
        String[] dp = {"view", "mode", "side_bar", "sidebar", "side_bar_compact", "sidebar_compact",
            "outline_num", "outline_numbering", "sidebar_numbering", "outline_numbering",
            "task_order", "order", "task_group", "group", "show_group_header", "group_header",
            "task_numbering", "numbering", "task_numbering_restart", "restart",
            "task_numbering_reversed", "reversed", "task_numbering_prefixed", "prefixed",
            "indicator", "look", "style", "css", "stylesheet", "css"};
        for (int i = 0; i < dp.length; i += 2) d.put(dp[i], dp[i + 1]);
        DIRECTIVE_ALIASES = Collections.unmodifiableMap(d);

        Map<String, List<String>> m = new LinkedHashMap<>();
        List<String> bool = List.of("true", "false");
        m.put("mode", List.of("preview", "split", "source", "kanban"));
        m.put("sidebar", List.of("tree", "folder", "places", "outline", "none"));
        m.put("sidebar_compact", bool);
        m.put("outline_numbering", bool);
        m.put("order", ordered(List.of("default"), List.of("due", "start", "priority", "alpha", "state")));
        m.put("group", ordered(List.of("none"), List.of("due", "priority", "tag", "state")));
        m.put("group_header", bool);
        m.put("numbering", List.of("none", "source", "sequence"));
        m.put("restart", bool);
        m.put("reversed", bool);
        m.put("prefixed", bool);
        m.put("look", List.of("box", "round", "diamond", "plain", "badge", "square", "pill", "check", "ring", "flag"));
        m.put("css", List.of("style.css"));
        DIRECTIVES = Collections.unmodifiableMap(m);
    }

    private static List<String> ordered(List<String> first, List<String> values) {
        List<String> out = new ArrayList<>(first);
        for (String v : values) { out.add(v); out.add(v + "-desc"); }
        return List.copyOf(out);
    }

    public static final class Line {
        public int index, start, end, next;
        public String text;
        public int quote, content, indent;
        public boolean literal, list, task;
        public int heading;
        public int body = -1;
        public String title = "";
        public String anchor = "";
        public boolean blank() { return text.substring(content).isBlank(); }
    }

    public static final class Document {
        public final String text;
        public final List<Line> lines = new ArrayList<>();
        public final List<Token> tokens = new ArrayList<>();
        public final List<Fold> folds = new ArrayList<>();
        public final List<Diagnostic> diagnostics = new ArrayList<>();
        final byte[] styles;
        final boolean[] protectedChars;

        Document(String text) {
            this.text = text;
            styles = new byte[text.length()];
            protectedChars = new boolean[text.length()];
            int s = 0;
            do {
                int n = text.indexOf('\n', s);
                Line l = new Line();
                l.index = lines.size();
                l.start = s;
                l.next = n < 0 ? text.length() : n + 1;
                l.end = n < 0 ? text.length() : n;
                if (n >= 0 && l.end > s && text.charAt(l.end - 1) == '\r') l.end--;
                l.text = text.substring(s, l.end);
                int p = s == 0 && !l.text.isEmpty() && l.text.charAt(0) == '\uFEFF' ? 1 : 0;
                while (p < l.text.length() && ws(l.text.charAt(p))) p++;
                while (p < l.text.length() && l.text.charAt(p) == '>') {
                    l.quote++;
                    p++;
                    while (p < l.text.length() && ws(l.text.charAt(p))) p++;
                }
                l.content = p;
                int q = 0;
                if (l.quote > 0) {
                    q = l.text.lastIndexOf('>', p - 1) + 1;
                } else if (s == 0 && !l.text.isEmpty() && l.text.charAt(0) == '\uFEFF') q = 1;
                for (int k = q; k < p; k++) l.indent += l.text.charAt(k) == '\t' ? 2 : 1;
                lines.add(l);
                if (n < 0) break;
                s = n + 1;
            } while (s <= text.length());
        }

        public int lineAt(int offset) {
            int lo = 0, hi = lines.size() - 1;
            while (lo < hi) {
                int mid = (lo + hi + 1) >>> 1;
                if (lines.get(mid).start <= offset) lo = mid; else hi = mid - 1;
            }
            return lo;
        }

        public Kind kindAt(int offset) {
            if (offset < 0 || offset >= styles.length) return Kind.TEXT;
            return Kind.values()[styles[offset]];
        }

        public boolean isProtected(int offset) {
            return offset >= 0 && offset < protectedChars.length && protectedChars[offset];
        }

        void paint(int s, int e, Kind k) {
            s = Math.max(0, s); e = Math.min(text.length(), e);
            if (s < e) Arrays.fill(styles, s, e, (byte) k.ordinal());
        }
        void protect(int s, int e, Kind k) {
            s = Math.max(0, s); e = Math.min(text.length(), e);
            if (s < e) {
                Arrays.fill(styles, s, e, (byte) k.ordinal());
                Arrays.fill(protectedChars, s, e, true);
            }
        }
        void error(String code, String message, int s, int e) {
            diagnostics.add(new Diagnostic("error", code, message, s, e, null));
        }
        void error(String code, String message, int s, int e, String replacement) {
            diagnostics.add(new Diagnostic("error", code, message, s, e,
                    replacement == null ? null : new Suggestion(s, e, replacement)));
        }
        void warn(String code, String message, int s, int e) {
            diagnostics.add(new Diagnostic("warning", code, message, s, e, null));
        }
        void fold(int first, int last, String kind) {
            while (last > first && lines.get(last).blank()) last--;
            if (last > first) {
                int s = lines.get(first).end, e = lines.get(last).end;
                if (e > s) folds.add(new Fold(s, e, kind));
            }
        }
    }

    private static final Kind[] KINDS = Kind.values();
    private static final LinkedHashMap<String, Document> CACHE = new LinkedHashMap<>(8, .75f, true);

    public static Document analyze(String text) {
        synchronized (CACHE) {
            Document d = CACHE.get(text);
            if (d != null) return d;
        }
        Document d = new Document(text);
        new Parser(d).run();
        int s = 0;
        while (s < text.length()) {
            int e = s + 1;
            byte k = d.styles[s];
            while (e < text.length() && d.styles[e] == k) e++;
            d.tokens.add(new Token(s, e, KINDS[k]));
            s = e;
        }
        normalizeFolds(d);
        d.diagnostics.sort(Comparator.comparingInt(Diagnostic::start));
        if (text.length() <= 300_000) {
            synchronized (CACHE) {
                CACHE.put(text, d);
                while (CACHE.size() > 4) CACHE.remove(CACHE.keySet().iterator().next());
            }
        }
        return d;
    }

    private static void normalizeFolds(Document d) {
        d.folds.sort(Comparator.comparingInt(Fold::start).thenComparing(Comparator.comparingInt(Fold::end).reversed()));
        List<Fold> out = new ArrayList<>();
        Deque<Fold> stack = new ArrayDeque<>();
        for (Fold f : d.folds) {
            while (!stack.isEmpty() && f.start() >= stack.peek().end()) stack.pop();
            if (!stack.isEmpty()) {
                Fold p = stack.peek();
                if (f.start() == p.start() || f.end() > p.end()) continue;
            }
            out.add(f);
            stack.push(f);
        }
        d.folds.clear();
        d.folds.addAll(out);
    }

    static boolean ws(char c) { return c == ' ' || c == '\t'; }
    static boolean alpha(char c) { return c >= 'A' && c <= 'Z' || c >= 'a' && c <= 'z'; }
    static boolean digit(char c) { return c >= '0' && c <= '9'; }
    static boolean label(char c) { return alpha(c) || digit(c) || c == '.' || c == '_' || c == '-'; }

    static final Pattern LIST = Pattern.compile("([-+*]|[0-9]+[.)])([ \\t]+|$)");
    static final Pattern CHECK = Pattern.compile("\\[([^\\]\\r\\n]?)\\](?=$|[ \\t])");
    static final Pattern ATX = Pattern.compile("(#{1,6})(?:[ \\t]+(.*)|$)");
    static final Pattern FENCE = Pattern.compile("(`{3,}|~{3,})(.*)");
    static final Pattern HR = Pattern.compile("([-*_])(?:[ \\t]*\\1){2,}[ \\t]*");
    static final Pattern FIELD = Pattern.compile("\\[[ \\t]*([A-Za-z_][A-Za-z0-9_-]*)[ \\t]*::[ \\t]*([^\\[\\]]*)\\]");
    static final Pattern ATTR_TOKEN = Pattern.compile("(?:[^ \\t\"']+|\"[^\"]*\"|'[^']*')+");
    static final Pattern KV = Pattern.compile("([A-Za-z_][A-Za-z0-9_-]*)=(\"[^\"]*\"|'[^']*'|[^ \\t\"'{}]+)");
    static final Pattern DIRECTIVE_RE = Pattern.compile("<!--[ \\t]*tmd:[ \\t]");

    static boolean isDirective(String comment) {
        return comment.matches("(?s)<!--[ \\t]*tmd:(?:[ \\t\\r\\n].*)?-->?") || comment.matches("(?s)<!--[ \\t]*tmd:.*");
    }

    private static final class Parser {
        final Document d;
        final String t;
        final List<Line> ls;
        Parser(Document d) { this.d = d; t = d.text; ls = d.lines; }

        int abs(Line l, int p) { return l.start + p; }

        void run() {
            int i = 0;
            if (!ls.isEmpty() && stripBom(ls.get(0).text).equals("---")) {
                int close = -1;
                for (int j = 1; j < ls.size(); j++) {
                    String x = ls.get(j).text;
                    if (x.equals("---") || x.equals("...")) { close = j; break; }
                }
                if (close > 0) {
                    d.protect(0, ls.get(close).next, Kind.FRONT_MATTER);
                    for (int j = 0; j <= close; j++) {
                        Line l = ls.get(j);
                        l.literal = true;
                        if (j > 0 && j < close) {
                            Matcher m = Pattern.compile("^([ \\t-]*)([A-Za-z0-9_.-]+)[ \\t]*:").matcher(l.text);
                            if (m.find()) d.paint(l.start + m.start(2), l.start + m.end(2), Kind.METADATA_KEY);
                        }
                    }
                    d.fold(0, close, "Front matter");
                    i = close + 1;
                }
            }
            while (i < ls.size()) {
                Line l = ls.get(i);
                if (l.literal) { i++; continue; }
                for (int p = 0; p < l.content; p++) {
                    if (l.text.charAt(p) == '>') d.paint(l.start + p, l.start + p + 1, Kind.QUOTE);
                }
                String c = l.text.substring(l.content);
                int fenceAt = l.content;
                Matcher lm = LIST.matcher(c);
                boolean hasList = lm.lookingAt() && !HR.matcher(c).matches();
                if (hasList) {
                    int after = lm.end();
                    if (after < c.length() && (c.startsWith("```", after) || c.startsWith("~~~", after))) {
                        fenceAt = l.content + after;
                    }
                }
                Matcher f = FENCE.matcher(l.text.substring(fenceAt));
                if (f.matches() && !(f.group(1).charAt(0) == '`' && f.group(2).indexOf('`') >= 0)) {
                    if (fenceAt != l.content) {
                        l.list = true;
                        d.paint(abs(l, l.content), abs(l, fenceAt), Kind.LIST);
                    }
                    i = fence(l, fenceAt, f.group(1), f.group(2).trim()) + 1;
                    continue;
                }
                if (c.startsWith("$$")) {
                    int end = findDisplayEnd(l);
                    if (end >= 0) {
                        Line last = ls.get(d.lineAt(end - 1));
                        d.protect(abs(l, l.content), end, Kind.MATH);
                        for (int j = l.index; j <= last.index; j++) ls.get(j).literal = true;
                        d.fold(l.index, last.index, "Math");
                        if (end < last.end) inline(last, end - last.start, last.text.length());
                        i = last.index + 1;
                        continue;
                    }
                }
                if (c.startsWith("<!--")) {
                    int close = t.indexOf("-->", abs(l, l.content) + 4);
                    if (close >= 0) {
                        int end = close + 3;
                        Line last = ls.get(d.lineAt(close));
                        comment(abs(l, l.content), end, l.index);
                        if (last.index > l.index) {
                            for (int j = l.index; j <= last.index; j++) ls.get(j).literal = true;
                            d.fold(l.index, last.index, "Comment");
                        }
                        if (end < last.end) inline(last, end - last.start, last.text.length());
                        i = last.index + 1;
                        continue;
                    }
                }
                parseLine(l, hasList, lm);
                i++;
            }
            structure();
        }

        int findDisplayEnd(Line l) {
            int from = abs(l, l.content) + 2;
            while (from < t.length()) {
                int p = t.indexOf("$$", from);
                if (p < 0) return -1;
                int slashes = 0;
                for (int k = p - 1; k >= 0 && t.charAt(k) == '\\'; k--) slashes++;
                if (slashes % 2 == 0) return p + 2;
                from = p + 2;
            }
            return -1;
        }

        int fence(Line l, int at, String marker, String info) {
            String lang = info.isEmpty() ? "" : info.split("[ \\t]+")[0];
            boolean diagram = DIAGRAMS.contains(lang);
            if (lang.equals("seq") || lang.equals("flow")) {
                int p = l.text.indexOf(lang, at + marker.length());
                d.error("diagram-alias", "Use the canonical diagram name '" + (lang.equals("seq") ? "sequence" : "flowchart") + "'.",
                        l.start + p, l.start + p + lang.length(), lang.equals("seq") ? "sequence" : "flowchart");
            }
            int close = -1;
            for (int j = l.index + 1; j < ls.size(); j++) {
                Line x = ls.get(j);
                String s = x.text;
                int p = 0;
                if (l.quote > 0 && x.quote >= l.quote) {
                    int count = 0;
                    while (p < s.length() && count < l.quote) {
                        if (s.charAt(p++) == '>') count++;
                    }
                }
                String rest = s.substring(p).trim();
                if (rest.length() >= marker.length()) {
                    boolean all = true;
                    for (int k = 0; k < rest.length(); k++) if (rest.charAt(k) != marker.charAt(0)) { all = false; break; }
                    if (all) { close = j; break; }
                }
            }
            int last = close >= 0 ? close : ls.size() - 1;
            for (int j = l.index; j <= last; j++) {
                Line x = ls.get(j);
                x.literal = true;
                int s = j == l.index ? l.start + at : x.start;
                d.protect(s, x.next, diagram ? Kind.DIAGRAM : Kind.CODE);
                if (j == l.index || j == close) d.paint(s, x.end, Kind.FENCE);
                if (diagram && j > l.index && j < last) diagramLine(x, lang);
            }
            if (close < 0) d.warn("unclosed-fence", "Unclosed fenced code block.", l.start + at, l.start + at + marker.length());
            d.fold(l.index, last, diagram ? "Diagram" : "Code");
            return last;
        }

        void diagramLine(Line x, String lang) {
            String s = x.text.trim();
            if (s.startsWith("%%")) { d.paint(x.start, x.end, Kind.COMMENT); return; }
            Matcher m = Pattern.compile("-->|-.->|==>|-->>|->>|->|---|\\b(?:flowchart|graph|sequenceDiagram|participant|subgraph|end|classDef|style|type)\\b").matcher(x.text);
            while (m.find()) d.paint(x.start + m.start(), x.start + m.end(), Kind.DIRECTIVE_KEY);
        }

        void parseLine(Line l, boolean hasList, Matcher lm) {
            String c = l.text.substring(l.content);
            int base = l.start + l.content;
            if (c.isBlank()) return;

            Matcher h = ATX.matcher(c);
            if (h.matches()) {
                l.heading = h.group(1).length();
                l.title = h.group(2) == null ? "" : h.group(2).replaceFirst("[ \\t]+#+[ \\t]*$", "").trim();
                d.paint(base, l.end, Kind.HEADING);
                int suffix = attributesSuffix(l, l.content + h.group(1).length(), l.text.length(), false);
                inline(l, l.content + h.group(1).length(), suffix);
                return;
            }
            if (HR.matcher(c).matches()) {
                if (setext(l)) return;
                d.paint(base, l.end, Kind.LIST);
                return;
            }
            if (setext(l)) return;

            if (hasList) {
                l.list = true;
                int markerEnd = l.content + lm.end(1);
                d.paint(base, l.start + markerEnd, Kind.LIST);
                int after = l.content + lm.end();
                if (lm.group(2).length() > 0) {
                    Matcher ck = CHECK.matcher(l.text);
                    ck.region(after, l.text.length());
                    if (ck.lookingAt()) {
                        String state = ck.group(1);
                        Kind kind = switch (state) {
                            case " " -> Kind.TASK_OPEN;
                            case "x" -> Kind.TASK_DONE;
                            case "-" -> Kind.TASK_CLOSED;
                            case "/" -> Kind.TASK_CANCELLED;
                            default -> Kind.INVALID;
                        };
                        if (kind != Kind.INVALID) {
                            l.task = true;
                            int body = ck.end();
                            while (body < l.text.length() && ws(l.text.charAt(body))) body++;
                            l.body = body;
                            if (kind != Kind.TASK_OPEN) d.paint(l.start + body, l.end, kind);
                            int suffix = taskSuffix(l, body);
                            inline(l, body, suffix);
                            d.paint(l.start + after, l.start + ck.end(), kind);
                            checkTask(l);
                            return;
                        } else if (!state.isEmpty()) {
                            String fix = switch (state) {
                                case "X", "d", "D" -> "[x]";
                                default -> null;
                            };
                            inline(l, ck.end(), l.text.length());
                            d.paint(l.start + after, l.start + ck.end(), Kind.INVALID);
                            d.error("invalid-checkbox", "Invalid task state. Use [ ], [x], [-], or [/].",
                                    l.start + after, l.start + ck.end(), fix);
                            return;
                        }
                    }
                }
                inline(l, after, l.text.length());
                return;
            }
            int suffix = attributesSuffix(l, l.content, l.text.length(), false);
            inline(l, l.content, suffix);
        }

        boolean setext(Line l) {
            String c = l.text.substring(l.content);
            if (!c.matches("(?:=+|-+)[ \\t]*") || l.index == 0) return false;
            Line p = ls.get(l.index - 1);
            if (p.literal || p.blank() || p.list || p.heading > 0 || p.quote != l.quote || p.text.substring(p.content).startsWith("<!--")) return false;
            if (l.index > 1) {
                Line before = ls.get(l.index - 2);
                if (!before.literal && !before.blank() && before.heading == 0 && !before.list && before.quote == p.quote) {
                    // A multiline paragraph can also be a setext heading; keep the last line as its title.
                }
            }
            int level = c.charAt(0) == '=' ? 1 : 2;
            p.heading = level;
            p.title = p.text.substring(p.content).trim();
            for (int k = p.start + p.content; k < p.end; k++) {
                if (d.styles[k] == Kind.TEXT.ordinal()) d.styles[k] = (byte) Kind.HEADING.ordinal();
            }
            d.paint(l.start + l.content, l.end, Kind.HEADING);
            l.heading = 0;
            setextUnderlines.add(l.index);
            return true;
        }

        final Set<Integer> setextUnderlines = new HashSet<>();

        int trimEnd(Line l, int from, int end) {
            while (end > from && ws(l.text.charAt(end - 1))) end--;
            return end;
        }

        int taskSuffix(Line l, int body) {
            String s = l.text;
            int end = trimEnd(l, body, s.length());
            int idStart = s.lastIndexOf('^', end - 1);
            if (idStart >= body && idStart + 1 < end) {
                boolean ok = idStart == body || ws(s.charAt(idStart - 1));
                for (int k = idStart + 1; k < end && ok; k++) {
                    char ch = s.charAt(k);
                    ok = alpha(ch) || digit(ch) || ch == '_' || ch == '-';
                }
                if (ok) {
                    d.protect(l.start + idStart, l.start + end, Kind.IDENTIFIER);
                    String id = s.substring(idStart + 1, end);
                    if (!ids.add(id)) d.error("duplicate-id", "Duplicate task identifier '" + id + "'.", l.start + idStart, l.start + end);
                    end = trimEnd(l, body, idStart);
                }
            }
            while (end > body && s.charAt(end - 1) == ']') {
                int open = s.lastIndexOf('[', end - 1);
                if (open < body) break;
                Matcher m = FIELD.matcher(s.substring(open, end));
                if (!m.matches()) break;
                if (open > body) {
                    char prev = s.charAt(open - 1);
                    if (!(ws(prev) || prev == '}' || prev == ']')) break;
                }
                if (open > body && s.charAt(open - 1) == '[') break;
                field(l, open, end, m);
                end = trimEnd(l, body, open);
            }
            return attributesSuffix(l, body, end, true);
        }

        final Set<String> ids = new HashSet<>();

        void field(Line l, int open, int end, Matcher m) {
            int s = l.start + open, e = l.start + end;
            d.protect(s, e, Kind.METADATA_VALUE);
            String key = m.group(1);
            int ks = s + m.start(1), ke = s + m.end(1);
            String value = m.group(2).trim();
            int vs = s + m.end(1);
            int colon = t.indexOf("::", ke);
            vs = colon + 2;
            while (vs < e - 1 && ws(t.charAt(vs))) vs++;
            int ve = e - 1;
            while (ve > vs && ws(t.charAt(ve - 1))) ve--;
            if (!METADATA.contains(key)) {
                d.paint(ks, ke, Kind.INVALID);
                String canonical = ALIASES.get(key.toLowerCase(Locale.ROOT));
                if (canonical == null && METADATA.contains(key.toLowerCase(Locale.ROOT))) canonical = key.toLowerCase(Locale.ROOT);
                if ("id".equals(key)) {
                    d.error("invalid-metadata", "Unknown metadata key 'id'. Use a trailing ^task-id identifier.", ks, ke);
                } else {
                    d.error("invalid-metadata", "Unknown metadata key '" + key + "'." + (canonical == null ? "" : " Use '" + canonical + "'."),
                            ks, ke, canonical);
                }
                return;
            }
            d.paint(ks, ke, Kind.METADATA_KEY);
            if (key.equals("priority") && !value.matches("[1-5]"))
                d.error("invalid-priority", "Priority must be an integer from 1 to 5.", vs, Math.max(vs, ve));
            if (DATES.contains(key) && !validPoint(value))
                d.error("invalid-date", "Expected a valid date, time, or date and time.", vs, Math.max(vs, ve));
            if ((key.equals("est") || key.equals("spent")) && !validDuration(value))
                d.error("invalid-duration", "Expected a positive duration such as 1d, 1h30m, or 45m.", vs, Math.max(vs, ve));
        }

        void checkTask(Line l) {
            String body = l.text.substring(l.body).trim();
            if (body.isEmpty()) d.warn("empty-task", "Task text is empty.", l.start + l.content, l.end);
        }

        int braceStart(String s, int from, int close) {
            char quote = 0;
            // Find opening braces; quoted values may contain braces.
            for (int p = close - 1; p >= from; p--) {
                if (s.charAt(p) == '{') {
                    String candidate = s.substring(p + 1, close);
                    if (validAttributes(candidate)) return p;
                }
            }
            return -1;
        }

        int attributesSuffix(Line l, int from, int end, boolean task) {
            String s = l.text;
            end = trimEnd(l, from, end);
            while (end > from && s.charAt(end - 1) == '}') {
                int open = braceStart(s, from, end - 1);
                if (open < 0) {
                    int bad = s.lastIndexOf('{', end - 1);
                    if (bad >= from && (bad == from || ws(s.charAt(bad - 1)))) {
                        String inner = s.substring(bad + 1, end - 1);
                        if (task && (inner.equals("private") || inner.equals("hide") || inner.trim().equals(".hide")
                                || inner.matches(".*\\.(?:hide|Private|PRIVATE)\\b.*"))) {
                            d.protect(l.start + bad, l.start + end, Kind.INVALID);
                            d.error("invalid-private", "Use {.private} to mark a private task.", l.start + bad, l.start + end,
                                    "{" + inner.replaceAll("(?i)(^|[ \\t])\\.?(?:hide|private)(?=$|[ \\t])", "$1.private") + "}");
                            end = trimEnd(l, from, bad);
                            continue;
                        }
                    }
                    break;
                }
                if (open > from && !ws(s.charAt(open - 1)) && s.charAt(open - 1) != '}') break;
                // Adjacent attributes are valid only if the preceding brace belongs to an attribute block.
                if (open > from && s.charAt(open - 1) == '}') {
                    int prev = braceStart(s, from, open - 1);
                    if (prev < 0) break;
                }
                attributes(l.start + open, l.start + end);
                end = trimEnd(l, from, open);
            }
            return end;
        }

        void attributes(int s, int e) {
            d.protect(s, e, Kind.ATTRIBUTE);
            Matcher m = ATTR_TOKEN.matcher(t);
            m.region(s + 1, e - 1);
            while (m.find()) {
                if (m.group().equals(".private")) d.paint(m.start(), m.end(), Kind.PRIVATE);
            }
        }

        void comment(int s, int e, int line) {
            String c = t.substring(s, e);
            Matcher m = Pattern.compile("^<!--[ \\t]*(tmd|tmdcheck):").matcher(c);
            if (!m.find()) {
                d.protect(s, e, Kind.COMMENT);
                return;
            }
            d.protect(s, e, Kind.DIRECTIVE);
            if (!m.group(1).equals("tmd")) {
                d.paint(s + m.start(1), s + m.end(1), Kind.INVALID);
                d.error("invalid-directive", "Use the canonical directive prefix 'tmd:'.", s + m.start(1), s + m.end(1), "tmd");
            }
            if (line >= 30) d.warn("directive-position", "Directives are recognized only within the first 30 lines.", s, e);
            int bodyStart = s + m.end();
            int bodyEnd = c.endsWith("-->") ? e - 3 : e;
            Matcher parts = Pattern.compile("[^ \\t\\r\\n;,=]+[ \\t]*=[ \\t]*(\"[^\"]*\"|'[^']*'|[^ \\t\\r\\n;,]*)|[^ \\t\\r\\n;,=]+").matcher(t);
            parts.region(bodyStart, bodyEnd);
            while (parts.find()) {
                String part = parts.group();
                int eq = part.indexOf('=');
                if (eq < 0) {
                    d.paint(parts.start(), parts.end(), Kind.INVALID);
                    d.error("invalid-directive", "Expected a directive assignment key=value.", parts.start(), parts.end());
                    continue;
                }
                String key = part.substring(0, eq).trim();
                String value = parts.group(1);
                int ks = parts.start(), ke = ks + key.length();
                int vs = parts.start(1), ve = parts.end(1);
                String base = key;
                int dot = key.lastIndexOf('.');
                if (dot > 0 && key.substring(dot + 1).matches("[1-9]")
                        && List.of("order", "group", "numbering", "restart", "reversed").contains(key.substring(0, dot))) {
                    base = key.substring(0, dot);
                }
                d.paint(ks, ke, Kind.DIRECTIVE_KEY);
                d.paint(vs, ve, Kind.DIRECTIVE_VALUE);
                if (!DIRECTIVES.containsKey(base)) {
                    d.paint(ks, ke, Kind.INVALID);
                    String fix = DIRECTIVE_ALIASES.get(key);
                    d.error("invalid-directive-key", "Unknown directive key '" + key + "'." + (fix == null ? "" : " Use '" + fix + "'."), ks, ke, fix);
                    continue;
                }
                String v = value;
                if (v.length() >= 2 && ((v.startsWith("\"") && v.endsWith("\"")) || (v.startsWith("'") && v.endsWith("'"))))
                    v = v.substring(1, v.length() - 1);
                boolean valid;
                if (base.equals("css")) valid = !v.isEmpty() && !v.contains("..");
                else valid = DIRECTIVES.get(base).contains(v);
                if (!valid) {
                    d.paint(vs, ve, Kind.INVALID);
                    d.error("invalid-directive-value", "Invalid value for directive '" + key + "'.", vs, ve);
                }
            }
        }

        void inline(Line l, int from, int to) {
            String s = l.text;
            to = Math.min(to, s.length());
            int i = from;
            while (i < to) {
                char c = s.charAt(i);
                int a = l.start + i;
                if (c == '\\' && i + 1 < to && isPunct(s.charAt(i + 1))) { i += 2; continue; }

                if (c == '`') {
                    int n = runLength(s, i, to, '`');
                    int close = -1;
                    for (int j = i + n; j < to;) {
                        if (s.charAt(j) == '`') {
                            int m = runLength(s, j, to, '`');
                            if (m == n) { close = j; break; }
                            j += m;
                        } else j++;
                    }
                    if (close >= 0) {
                        d.protect(a, l.start + close + n, Kind.CODE);
                        i = close + n;
                    } else i += n;
                    continue;
                }
                if (s.startsWith("<!--", i) && i + 4 <= to) {
                    int close = t.indexOf("-->", a + 4);
                    if (close >= 0) {
                        int end = close + 3;
                        comment(a, end, l.index);
                        int last = d.lineAt(close);
                        if (last > l.index) {
                            for (int j = l.index + 1; j <= last; j++) ls.get(j).literal = true;
                            d.fold(l.index, last, "Comment");
                            Line lastLine = ls.get(last);
                            if (end < lastLine.end) inline(lastLine, end - lastLine.start, lastLine.text.length());
                        }
                        if (end >= l.start + to) return;
                        i = end - l.start;
                        continue;
                    }
                }
                if (s.startsWith("[[", i)) {
                    int close = s.indexOf("]]", i + 2);
                    if (close > i + 2 && close + 2 <= to) {
                        String inner = s.substring(i + 2, close);
                        String target = inner.split("\\|", 2)[0];
                        if (!inner.contains("[") && !inner.contains("]") && !target.isEmpty()) {
                            d.protect(a, l.start + close + 2, Kind.LINK);
                            i = close + 2;
                            continue;
                        }
                    }
                }
                if (c == '[' || c == '!' && i + 1 < to && s.charAt(i + 1) == '[') {
                    int open = c == '!' ? i + 1 : i;
                    int close = matching(s, open, to, '[', ']');
                    if (close > 0 && close + 1 < to) {
                        int end = -1;
                        char next = s.charAt(close + 1);
                        if (next == '(') {
                            int p = matching(s, close + 1, to, '(', ')');
                            if (p > 0) end = p + 1;
                        } else if (next == '[') {
                            int p = s.indexOf(']', close + 2);
                            if (p >= 0 && p < to) end = p + 1;
                        }
                        if (end > 0) {
                            d.protect(a, l.start + end, Kind.LINK);
                            int p = end;
                            while (p < to && s.charAt(p) == '{') {
                                int closeAttr = attributeEnd(s, p, to);
                                if (closeAttr < 0) break;
                                attributes(l.start + p, l.start + closeAttr + 1);
                                p = closeAttr + 1;
                            }
                            i = p;
                            continue;
                        }
                    }
                }
                if (c == '$') {
                    if (s.startsWith("$$", i)) {
                        int close = s.indexOf("$$", i + 2);
                        if (close >= i + 2 && close + 2 <= to) {
                            d.protect(a, l.start + close + 2, Kind.MATH);
                            i = close + 2;
                            continue;
                        }
                    } else if (i + 1 < to && !Character.isWhitespace(s.charAt(i + 1))) {
                        int close = -1;
                        for (int j = i + 1; j < to; j++) {
                            if (s.charAt(j) == '\\') { j++; continue; }
                            if (s.charAt(j) == '$') { close = j; break; }
                        }
                        if (close > i + 1 && !Character.isWhitespace(s.charAt(close - 1))) {
                            d.protect(a, l.start + close + 1, Kind.MATH);
                            i = close + 1;
                            continue;
                        }
                    }
                }
                if (c == '<' || (c == 'h' && (s.startsWith("http://", i) || s.startsWith("https://", i)))) {
                    Matcher u = Pattern.compile("<(?:https?://|mailto:)[^<> \\t]+>|<br[ \\t]*/?>|</?u>|<span(?:[ \\t]+[^<>]*)?>|</span>|https?://[^ \\t<>]+").matcher(s);
                    u.region(i, to);
                    if (u.lookingAt()) {
                        Kind k = u.group().startsWith("<br") || u.group().startsWith("<u") || u.group().startsWith("</u")
                                || u.group().startsWith("<span") || u.group().equals("</span>") ? Kind.ATTRIBUTE : Kind.LINK;
                        d.protect(a, l.start + u.end(), k);
                        i = u.end();
                        continue;
                    }
                }
                if (s.startsWith("==", i) && i + 2 < to && !Character.isWhitespace(s.charAt(i + 2))) {
                    int close = s.indexOf("==", i + 2);
                    if (close > i + 2 && close + 2 <= to && !Character.isWhitespace(s.charAt(close - 1))) {
                        d.paint(a, l.start + close + 2, Kind.HIGHLIGHT);
                        inline(l, i + 2, close);
                        i = close + 2;
                        continue;
                    }
                }
                if (c == '*' || c == '_' || c == '~') {
                    int n = runLength(s, i, to, c);
                    if ((c != '~' && n <= 3 || c == '~' && n == 2) && i + n < to && !Character.isWhitespace(s.charAt(i + n))
                            && !(c == '_' && i > 0 && Character.isLetterOrDigit(s.charAt(i - 1)))) {
                        String delim = s.substring(i, i + n);
                        int close = s.indexOf(delim, i + n);
                        while (close >= 0 && close + n <= to && (Character.isWhitespace(s.charAt(close - 1))
                                || c == '_' && close + n < s.length() && Character.isLetterOrDigit(s.charAt(close + n)))) {
                            close = s.indexOf(delim, close + 1);
                        }
                        if (close > i + n && close + n <= to) {
                            Kind k = c == '~' ? Kind.STRIKE : n >= 2 ? Kind.BOLD : Kind.ITALIC;
                            d.paint(a, l.start + close + n, k);
                            inline(l, i + n, close);
                            i = close + n;
                            continue;
                        }
                    }
                    i += n;
                    continue;
                }
                if (c == '#' || c == '@') {
                    char prev = i > 0 ? s.charAt(i - 1) : 0;
                    boolean blocked = i > 0 && (alpha(prev) || digit(prev) || prev == '_' || prev == '.' || prev == '/' || prev == '-' || prev == c);
                    if (!blocked && i + 1 < to) {
                        char first = s.charAt(i + 1);
                        if (c == '#' ? alpha(first) || first == '_' : alpha(first) || digit(first)) {
                            int j = i + 2;
                            while (j < to && label(s.charAt(j))) j++;
                            d.paint(a, l.start + j, c == '#' ? Kind.TAG : Kind.ASSIGNEE);
                            i = j;
                            continue;
                        }
                    }
                }
                i++;
            }
        }

        void structure() {
            Map<String, Integer> anchors = new HashMap<>();
            int section = 0;
            for (Line l : ls) {
                if (l.heading > 0) {
                    section++;
                    String title = l.title.replaceAll("!\\[([^\\]]*)\\]\\([^)]*\\)", "$1")
                            .replaceAll("\\[([^\\]]*)\\]\\([^)]*\\)", "$1")
                            .replaceAll("[ \\t]+\\{[^{}]*\\}$", "");
                    String anchor = slug(title);
                    if (anchor.isEmpty()) anchor = "section-" + section;
                    int count = anchors.getOrDefault(anchor, 0) + 1;
                    anchors.put(anchor, count);
                    l.anchor = count == 1 ? anchor : anchor + "-" + count;
                }
            }

            // Literal block contents do not terminate surrounding lists or define headings.
            Deque<Line> headings = new ArrayDeque<>();
            Deque<Line> lists = new ArrayDeque<>();
            Map<Line, Integer> ends = new IdentityHashMap<>();

            for (int i = 0; i < ls.size(); i++) {
                Line l = ls.get(i);
                if (l.blank()) continue;
                boolean innerLiteral = l.literal && i > 0 && ls.get(i - 1).literal;
                if (l.literal && isFrontMatter(l)) continue;

                while (!headings.isEmpty()) {
                    Line h = headings.peek();
                    boolean close = false;
                    if (!l.literal && l.heading > 0 && l.heading <= h.heading) close = true;
                    if (h.quote > 0 && l.quote < h.quote && !innerLiteral) close = true;
                    if (close) {
                        headings.pop();
                        d.fold(h.index, ends.getOrDefault(h, h.index), "Heading");
                    } else break;
                }
                if (!innerLiteral) {
                    while (!lists.isEmpty()) {
                        Line p = lists.peek();
                        boolean close = l.quote != p.quote || l.indent <= p.indent || (!l.literal && l.heading > 0);
                        if (!close) break;
                        lists.pop();
                        d.fold(p.index, ends.getOrDefault(p, p.index), p.task ? "Task" : "List");
                    }
                }
                for (Line h : headings) ends.put(h, i);
                for (Line p : lists) ends.put(p, i);
                if (!l.literal && l.heading > 0) headings.push(l);
                if (l.list) lists.push(l);
            }
            while (!headings.isEmpty()) {
                Line h = headings.pop();
                d.fold(h.index, ends.getOrDefault(h, h.index), "Heading");
            }
            while (!lists.isEmpty()) {
                Line p = lists.pop();
                d.fold(p.index, ends.getOrDefault(p, p.index), p.task ? "Task" : "List");
            }
        }

        boolean isFrontMatter(Line l) {
            return l.start < t.length() && d.styles[l.start] == Kind.FRONT_MATTER.ordinal()
                    || l.start < t.length() && l.index == 0 && !ls.isEmpty() && d.styles[l.start] == Kind.FRONT_MATTER.ordinal();
        }
    }

    static String stripBom(String s) { return s.startsWith("\uFEFF") ? s.substring(1) : s; }

    public static String slug(String s) {
        StringBuilder b = new StringBuilder();
        s.toLowerCase(Locale.ROOT).codePoints().forEach(cp -> {
            if (Character.isLetter(cp) || Character.isDigit(cp) || cp == '-') b.appendCodePoint(cp);
            else if (Character.isWhitespace(cp)) b.append('-');
        });
        return b.toString().replaceAll("^-+|-+$", "");
    }

    static int runLength(String s, int i, int to, char c) {
        int j = i;
        while (j < to && s.charAt(j) == c) j++;
        return j - i;
    }

    static boolean isPunct(char c) {
        return c >= 33 && c <= 47 || c >= 58 && c <= 64 || c >= 91 && c <= 96 || c >= 123 && c <= 126;
    }

    static int matching(String s, int open, int to, char a, char b) {
        int depth = 0;
        for (int i = open; i < to; i++) {
            char c = s.charAt(i);
            if (c == '\\') { i++; continue; }
            if (c == a) depth++;
            else if (c == b && --depth == 0) return i;
        }
        return -1;
    }

    static int attributeEnd(String s, int open, int to) {
        char quote = 0;
        for (int i = open + 1; i < to; i++) {
            char c = s.charAt(i);
            if (quote != 0) { if (c == quote) quote = 0; }
            else if (c == '"' || c == '\'') quote = c;
            else if (c == '}') return validAttributes(s.substring(open + 1, i)) ? i : -1;
            else if (c == '{') return -1;
        }
        return -1;
    }

    public static boolean validAttributes(String body) {
        if (body.isBlank()) return false;
        Matcher m = ATTR_TOKEN.matcher(body);
        int pos = 0;
        boolean any = false;
        while (m.find()) {
            if (!body.substring(pos, m.start()).isBlank()) return false;
            if (any && m.start() == pos) return false;
            pos = m.end();
            any = true;
            String x = m.group();
            if (x.matches("[.#][A-Za-z_][A-Za-z0-9_-]*")) {
                if (x.equalsIgnoreCase(".hide")) return false;
                if (x.equalsIgnoreCase(".private") && !x.equals(".private")) return false;
                continue;
            }
            Matcher kv = KV.matcher(x);
            if (!kv.matches()) return false;
            String k = kv.group(1);
            if (!k.equals(k.toLowerCase(Locale.ROOT)) || k.equals("p")) return false;
            if (k.equals("priority") && !kv.group(2).matches("[1-5]")) return false;
        }
        return any && body.substring(pos).isBlank();
    }

    static boolean validPoint(String v) {
        String[] p = v.split(" ", -1);
        if (p.length == 1) return validDate(p[0]) || validTime(p[0]);
        return p.length == 2 && validDate(p[0]) && validTime(p[1]);
    }
    static boolean validDate(String s) {
        if (!s.matches("[0-9]{4}-[0-9]{2}-[0-9]{2}")) return false;
        try { java.time.LocalDate.parse(s); return true; }
        catch (java.time.DateTimeException e) { return false; }
    }
    static boolean validTime(String s) { return s.matches("(?:[01][0-9]|2[0-3]):[0-5][0-9]"); }
    static boolean validDuration(String s) {
        Matcher m = Pattern.compile("(?:([0-9]+(?:\\.[0-9]+)?)d)?[ \\t]*(?:([0-9]+(?:\\.[0-9]+)?)h)?[ \\t]*(?:([0-9]+(?:\\.[0-9]+)?)m)?", Pattern.CASE_INSENSITIVE).matcher(s);
        if (!m.matches()) return false;
        double total = 0;
        if (m.group(1) != null) total += Double.parseDouble(m.group(1)) * 480;
        if (m.group(2) != null) total += Double.parseDouble(m.group(2)) * 60;
        if (m.group(3) != null) total += Double.parseDouble(m.group(3));
        return Math.round(total) > 0;
    }
}
