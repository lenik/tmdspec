package tmdspec.core;

import java.io.*;
import java.nio.charset.StandardCharsets;
import java.nio.file.*;
import java.util.*;
import java.util.concurrent.*;

/** Runs the external linter and converts its results to document offsets. */
public final class TmdLint {
    private TmdLint() {}

    public record Result(List<TmdSyntax.Diagnostic> diagnostics, boolean external, String status) {}

    public static Result lint(String text, Path file, String configured) {
        List<String> commands = new ArrayList<>();
        if (configured != null && !configured.isBlank()) commands.add(configured.trim());
        else {
            String env = System.getenv("TMDSPEC_LINT");
            if (env != null && !env.isBlank()) commands.add(env.trim());
            else {
                commands.add("tmdspec");
                commands.add("tmdlint");
            }
        }
        String failure = "TMD linter not found; using built-in diagnostics.";
        for (String command : commands) {
            String executable = resolve(command);
            if (executable == null) continue;
            try {
                List<TmdSyntax.Diagnostic> ds = run(executable, text, file, 10_000);
                return new Result(ds, true, "Linted with " + command);
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                return new Result(List.of(), false, "Linting cancelled.");
            } catch (Exception e) {
                failure = "TMD linter failed: " + e.getMessage() + "; using built-in diagnostics.";
                break;
            }
        }
        return new Result(List.copyOf(TmdSyntax.analyze(text).diagnostics), false, failure);
    }

    static String resolve(String command) {
        try {
            Path p = Path.of(command);
            if (p.isAbsolute() || command.contains("/") || command.contains(File.separator)) {
                return executable(p.toAbsolutePath());
            }
            List<Path> dirs = new ArrayList<>();
            String path = System.getenv("PATH");
            if (path != null) for (String s : path.split(File.pathSeparator)) {
                if (!s.isBlank()) dirs.add(Path.of(s.replace("\"", "")));
            }
            // GUI applications on macOS and Linux often inherit a reduced PATH.
            String home = System.getProperty("user.home");
            if (home != null) {
                dirs.add(Path.of(home, ".local", "bin"));
                dirs.add(Path.of(home, ".cargo", "bin"));
            }
            if (!isWindows()) {
                dirs.add(Path.of("/usr/local/bin"));
                dirs.add(Path.of("/usr/bin"));
            }
            for (Path dir : dirs) {
                String found = executable(dir.resolve(command));
                if (found != null) return found;
            }
        } catch (RuntimeException ignored) {
            // Invalid configured paths are reported as a missing linter.
        }
        return null;
    }

    private static boolean isWindows() {
        return System.getProperty("os.name", "").toLowerCase(Locale.ROOT).contains("win");
    }

    private static String executable(Path p) {
        List<Path> candidates = new ArrayList<>();
        if (isWindows()) {
            String n = p.toString().toLowerCase(Locale.ROOT);
            if (n.endsWith(".exe") || n.endsWith(".cmd") || n.endsWith(".bat") || n.endsWith(".com")) candidates.add(p);
            else {
                candidates.add(p);
                for (String ext : List.of(".exe", ".cmd", ".bat")) candidates.add(Path.of(p + ext));
            }
        } else candidates.add(p);
        for (Path c : candidates) if (Files.isRegularFile(c) && Files.isExecutable(c)) return c.toAbsolutePath().toString();
        return null;
    }

    public static List<TmdSyntax.Diagnostic> run(String executable, String text, Path file, long timeoutMillis)
            throws IOException, InterruptedException {
        List<String> args = new ArrayList<>();
        args.add(executable);
        args.addAll(List.of("lint", "--format", "json", "--stdin"));
        if (file != null) args.add(file.toAbsolutePath().toString());
        ProcessBuilder pb = new ProcessBuilder(args);
        if (file != null && file.toAbsolutePath().getParent() != null && Files.isDirectory(file.toAbsolutePath().getParent()))
            pb.directory(file.toAbsolutePath().getParent().toFile());
        Process process = pb.start();

        ByteArrayOutputStream out = new ByteArrayOutputStream();
        ByteArrayOutputStream err = new ByteArrayOutputStream();
        Thread writer = daemon(() -> {
            try (OutputStream in = process.getOutputStream()) {
                in.write(text.getBytes(StandardCharsets.UTF_8));
            } catch (IOException ignored) {
                // The process may exit before consuming all input.
            }
        });
        Thread stdout = daemon(() -> read(process.getInputStream(), out));
        Thread stderr = daemon(() -> read(process.getErrorStream(), err));
        writer.start(); stdout.start(); stderr.start();
        try {
            if (!process.waitFor(timeoutMillis, TimeUnit.MILLISECONDS))
                throw new IOException("linting timed out");
            stdout.join(1000);
            stderr.join(1000);
            int code = process.exitValue();
            String output;
            String errors;
            synchronized (out) { output = out.toString(StandardCharsets.UTF_8); }
            synchronized (err) { errors = err.toString(StandardCharsets.UTF_8); }
            if (code != 0 && code != 1)
                throw new IOException("exit code " + code + (errors.isBlank() ? "" : ": " + errors.trim()));
            try {
                return parse(output, text);
            } catch (RuntimeException e) {
                throw new IOException("invalid JSON response: " + e.getMessage(), e);
            }
        } finally {
            if (process.isAlive()) {
                process.descendants().forEach(ProcessHandle::destroyForcibly);
                process.destroyForcibly();
            }
            try { process.getInputStream().close(); } catch (IOException ignored) {}
            try { process.getErrorStream().close(); } catch (IOException ignored) {}
            try { process.getOutputStream().close(); } catch (IOException ignored) {}
        }
    }

    private static Thread daemon(Runnable r) {
        Thread t = new Thread(r, "TMD lint I/O");
        t.setDaemon(true);
        return t;
    }

    private static void read(InputStream in, ByteArrayOutputStream out) {
        byte[] buf = new byte[8192];
        try (in) {
            int n;
            while ((n = in.read(buf)) >= 0) {
                synchronized (out) {
                    int remaining = 8 * 1024 * 1024 - out.size();
                    if (remaining > 0) out.write(buf, 0, Math.min(n, remaining));
                }
            }
        } catch (IOException ignored) {
            // Closing the stream terminates a cancelled read.
        }
    }

    public static List<TmdSyntax.Diagnostic> parse(String json, String text) {
        Map<?, ?> root = map(new Json(json).parse());
        if (!(root.get("files") instanceof List<?> files)) throw new IllegalArgumentException("missing files array");
        List<Integer> starts = new ArrayList<>();
        List<Integer> ends = new ArrayList<>();
        int s = 0;
        while (true) {
            int n = text.indexOf('\n', s);
            starts.add(s);
            if (n < 0) { ends.add(text.length()); break; }
            int e = n;
            if (e > s && text.charAt(e - 1) == '\r') e--;
            ends.add(e);
            s = n + 1;
        }
        List<TmdSyntax.Diagnostic> result = new ArrayList<>();
        for (Object f : files) {
            Map<?, ?> fm = map(f);
            if (!(fm.get("diagnostics") instanceof List<?> diagnostics))
                throw new IllegalArgumentException("missing diagnostics array");
            for (Object item : diagnostics) {
                Map<?, ?> m = map(item);
                String severity = string(m, "severity", "warning");
                if (!severity.equals("error")) severity = "warning";
                int start = offset(starts, ends, number(m, "line"), number(m, "column"));
                int end = offset(starts, ends,
                        m.containsKey("endLine") ? number(m, "endLine") : number(m, "line"),
                        m.containsKey("endColumn") ? number(m, "endColumn") : number(m, "column"));
                if (end < start) end = start;
                TmdSyntax.Suggestion suggestion = null;
                if (m.get("suggestion") instanceof Map<?, ?> sm) {
                    int a = number(sm, "start"), b = number(sm, "end");
                    if (a >= 0 && b >= a && b <= text.length() && sm.get("text") instanceof String replacement)
                        suggestion = new TmdSyntax.Suggestion(a, b, replacement);
                }
                result.add(new TmdSyntax.Diagnostic(severity, string(m, "code", "tmd"),
                        string(m, "message", "TMD diagnostic"), start, end, suggestion));
            }
        }
        return List.copyOf(result);
    }

    private static int offset(List<Integer> starts, List<Integer> ends, int line, int column) {
        int i = Math.max(0, Math.min(starts.size() - 1, line - 1));
        long p = (long) starts.get(i) + Math.max(0L, (long) column - 1);
        return (int) Math.min(ends.get(i), p);
    }

    private static Map<?, ?> map(Object o) {
        if (o instanceof Map<?, ?> m) return m;
        throw new IllegalArgumentException("expected an object");
    }
    private static String string(Map<?, ?> m, String key, String fallback) {
        return m.get(key) instanceof String s ? s : fallback;
    }
    private static int number(Map<?, ?> m, String key) {
        if (m.get(key) instanceof Number n) {
            double v = n.doubleValue();
            if (v == Math.rint(v) && v >= Integer.MIN_VALUE && v <= Integer.MAX_VALUE) return (int) v;
        }
        throw new IllegalArgumentException("invalid number '" + key + "'");
    }

    private static final class Json {
        final String s;
        int p;
        Json(String s) { this.s = s; }

        Object parse() {
            Object v = value(0);
            space();
            if (p != s.length()) throw error();
            return v;
        }
        void space() { while (p < s.length() && Character.isWhitespace(s.charAt(p))) p++; }
        IllegalArgumentException error() { return new IllegalArgumentException("unexpected JSON at offset " + p); }

        Object value(int depth) {
            if (depth > 100) throw error();
            space();
            if (p >= s.length()) throw error();
            char c = s.charAt(p);
            if (c == '{') {
                p++;
                Map<String, Object> m = new LinkedHashMap<>();
                space();
                if (take('}')) return m;
                do {
                    space();
                    if (p >= s.length() || s.charAt(p) != '"') throw error();
                    String k = str();
                    space();
                    if (!take(':')) throw error();
                    m.put(k, value(depth + 1));
                    space();
                    if (take('}')) return m;
                    if (!take(',')) throw error();
                } while (true);
            }
            if (c == '[') {
                p++;
                List<Object> a = new ArrayList<>();
                space();
                if (take(']')) return a;
                do {
                    a.add(value(depth + 1));
                    space();
                    if (take(']')) return a;
                    if (!take(',')) throw error();
                } while (true);
            }
            if (c == '"') return str();
            for (String literal : List.of("true", "false", "null")) {
                if (s.startsWith(literal, p)) {
                    p += literal.length();
                    return literal.equals("null") ? null : literal.equals("true");
                }
            }
            java.util.regex.Matcher m = java.util.regex.Pattern.compile("-?(?:0|[1-9][0-9]*)(?:\\.[0-9]+)?(?:[eE][+-]?[0-9]+)?").matcher(s);
            m.region(p, s.length());
            if (m.lookingAt()) {
                p = m.end();
                return new java.math.BigDecimal(m.group());
            }
            throw error();
        }
        boolean take(char c) {
            if (p < s.length() && s.charAt(p) == c) { p++; return true; }
            return false;
        }
        String str() {
            p++;
            StringBuilder b = new StringBuilder();
            while (p < s.length()) {
                char c = s.charAt(p++);
                if (c == '"') return b.toString();
                if (c < 32) throw error();
                if (c != '\\') { b.append(c); continue; }
                if (p >= s.length()) throw error();
                char e = s.charAt(p++);
                switch (e) {
                    case '"', '\\', '/' -> b.append(e);
                    case 'b' -> b.append('\b');
                    case 'f' -> b.append('\f');
                    case 'n' -> b.append('\n');
                    case 'r' -> b.append('\r');
                    case 't' -> b.append('\t');
                    case 'u' -> {
                        if (p + 4 > s.length()) throw error();
                        try { b.append((char) Integer.parseInt(s.substring(p, p + 4), 16)); }
                        catch (NumberFormatException ex) { throw error(); }
                        p += 4;
                    }
                    default -> throw error();
                }
            }
            throw error();
        }
    }
}
