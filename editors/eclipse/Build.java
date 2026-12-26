import javax.xml.parsers.DocumentBuilderFactory;
import java.io.*;
import java.net.*;
import java.nio.file.*;
import java.util.*;
import java.util.jar.*;
import java.util.stream.*;
import java.util.zip.*;

/** Self-contained build script. Run: java Build.java [build|test|clean] */
public class Build {
    static final boolean ECLIPSE = true;
    static Path root;

    public static void main(String[] args) throws Exception {
        root = Path.of("").toAbsolutePath();
        String action = args.length == 0 ? "build" : args[0];
        if (action.equals("clean")) {
            delete(root.resolve("build"));
            System.out.println("Removed build output.");
            return;
        }
        if (!action.equals("build") && !action.equals("test")) {
            System.err.println("Usage: java Build.java [build|test|clean]");
            System.exit(2);
        }
        List<Path> cp = dependencies();
        Path build = root.resolve("build");
        Path classes = build.resolve("classes");
        Path tests = build.resolve("test-classes");
        delete(classes);
        delete(tests);
        Files.createDirectories(classes);
        Files.createDirectories(tests);

        Path sources = root.resolve(ECLIPSE ? "src" : "src/main/java");
        compile(files(sources, ".java"), cp, classes);
        Path testRoot = root.resolve(ECLIPSE ? "test" : "src/test/java");
        List<Path> testCp = new ArrayList<>(cp);
        testCp.add(0, classes);
        compile(files(testRoot, ".java"), testCp, tests);
        List<Path> runCp = new ArrayList<>(testCp);
        runCp.add(0, tests);
        for (String test : ECLIPSE ? List.of("tmdspec.core.CoreTest")
                : List.of("tmdspec.core.CoreTest", "tmdspec.intellij.IntellijTest")) {
            run(List.of(tool("java"), "-Djava.awt.headless=true", "-cp", join(runCp), test));
        }

        Path dist = build.resolve("dist");
        delete(dist);
        Files.createDirectories(dist);
        if (ECLIPSE) {
            Path jar = dist.resolve("org.tmdspec.eclipse_1.0.0.jar");
            try (ZipOutputStream z = new ZipOutputStream(Files.newOutputStream(jar))) {
                add(z, root.resolve("META-INF/MANIFEST.MF"), "META-INF/MANIFEST.MF");
                add(z, root.resolve("plugin.xml"), "plugin.xml");
                addTree(z, classes, "");
                add(z, root.resolve("LICENSE"), "LICENSE");
            }
            Path zip = dist.resolve("tmd-eclipse-1.0.0.zip");
            try (ZipOutputStream z = new ZipOutputStream(Files.newOutputStream(zip))) {
                add(z, jar, "plugins/" + jar.getFileName());
            }
            System.out.println("Built " + jar);
            System.out.println("Built " + zip);
        } else {
            Path jar = dist.resolve("tmd-intellij.jar");
            try (ZipOutputStream z = new ZipOutputStream(Files.newOutputStream(jar))) {
                addTree(z, classes, "");
                addTree(z, root.resolve("src/main/resources"), "");
                add(z, root.resolve("LICENSE"), "META-INF/LICENSE");
            }
            Path zip = dist.resolve("tmd-intellij-1.0.0.zip");
            try (ZipOutputStream z = new ZipOutputStream(Files.newOutputStream(zip))) {
                add(z, jar, "tmd-intellij/lib/tmd-intellij.jar");
            }
            Files.delete(jar);
            System.out.println("Built " + zip);
        }
    }

    static List<Path> dependencies() throws Exception {
        String envName = ECLIPSE ? "ECLIPSE_HOME" : "IDEA_HOME";
        String configured = System.getenv(envName);
        List<Path> candidates = new ArrayList<>();
        if (configured != null && !configured.isBlank()) {
            Path p = normalize(Path.of(configured));
            if (!valid(p)) throw new IOException(envName + " does not point to a valid installation: " + configured);
            candidates.add(p);
        } else {
            Path home = Path.of(System.getProperty("user.home"));
            if (ECLIPSE) {
                candidates.addAll(List.of(Path.of("/opt/java/eclipse"), Path.of("/opt/eclipse"),
                        Path.of("/usr/lib/eclipse"), Path.of("/usr/share/eclipse"), Path.of("/usr/local/eclipse"),
                        home.resolve("eclipse"), Path.of("/Applications/Eclipse.app/Contents/Eclipse"),
                        Path.of("C:/eclipse"), Path.of("C:/Program Files/Eclipse")));
            } else {
                candidates.addAll(List.of(Path.of("/opt/java/idea"), Path.of("/opt/intellij"),
                        Path.of("/opt/idea"), Path.of("/opt/idea-IC"), Path.of("/opt/idea-IU"),
                        Path.of("/snap/intellij-idea-community/current"), Path.of("/snap/intellij-idea-ultimate/current"),
                        home.resolve("idea"), Path.of("/Applications/IntelliJ IDEA.app/Contents"),
                        Path.of("/Applications/IntelliJ IDEA CE.app/Contents")));
                for (Path parent : List.of(Path.of("/opt"), Path.of("/opt/java"), home.resolve("local"),
                        home.resolve("Local/JetBrains/Toolbox/apps"), Path.of("/opt/android"))) {
                    if (Files.isDirectory(parent)) {
                        try (Stream<Path> s = Files.list(parent)) {
                            s.filter(p -> {
                                String n = p.getFileName().toString().toLowerCase(Locale.ROOT);
                                return n.startsWith("idea") || n.startsWith("intellij") || n.startsWith("studio");
                            }).sorted(Comparator.reverseOrder()).forEach(candidates::add);
                        }
                    }
                }
            }
            Path executable = which(ECLIPSE ? "eclipse" : "idea");
            if (executable != null) {
                Path real = executable.toRealPath();
                if (ECLIPSE) candidates.add(real.getParent());
                else if (real.getParent() != null) candidates.add(real.getParent().getParent());
            }
            candidates.add(root.resolve(".deps").resolve(ECLIPSE ? "eclipse" : "idea"));
        }
        for (Path c : candidates) {
            Path p = normalize(c);
            if (valid(p)) {
                System.out.println("Using " + (ECLIPSE ? "Eclipse" : "IntelliJ") + " installation: " + p);
                return classpath(p);
            }
        }
        if (Arrays.asList(System.getenv().getOrDefault("TMD_OFFLINE", "")).contains("1"))
            throw new IOException("No IDE installation found and TMD_OFFLINE=1. Set " + envName + ".");
        Path target = root.resolve(".deps").resolve(ECLIPSE ? "eclipse" : "idea");
        Path staging = root.resolve(".deps").resolve("download");
        delete(staging);
        Files.createDirectories(staging);
        try {
            if (ECLIPSE) downloadEclipse(staging);
            else downloadIntellij(staging);
            delete(target);
            Files.move(staging, target);
        } catch (Exception e) {
            delete(staging);
            throw e;
        }
        return classpath(target);
    }

    static Path normalize(Path p) {
        if (p == null) return null;
        if (!ECLIPSE && Files.isDirectory(p.resolve("Contents/lib"))) return p.resolve("Contents");
        return p;
    }

    static boolean valid(Path p) {
        if (p == null || !Files.isDirectory(p)) return false;
        try {
            if (ECLIPSE) {
                Path plugins = p.resolve("plugins");
                if (!Files.isDirectory(plugins)) return false;
                try (Stream<Path> s = Files.list(plugins)) {
                    return s.anyMatch(x -> x.getFileName().toString().startsWith("org.eclipse.ui.editors_"));
                }
            }
            return Files.isRegularFile(p.resolve("lib/app.jar")) || Files.isRegularFile(p.resolve("lib/app-client.jar"))
                    || Files.isRegularFile(p.resolve("build.txt")) && Files.isDirectory(p.resolve("lib"));
        } catch (IOException e) {
            return false;
        }
    }

    static List<Path> classpath(Path p) throws IOException {
        List<Path> out = new ArrayList<>();
        if (ECLIPSE) {
            try (Stream<Path> s = Files.list(p.resolve("plugins"))) {
                s.filter(x -> x.toString().endsWith(".jar")).sorted().forEach(out::add);
            }
            // Some Eclipse installations use unpacked bundles.
            try (Stream<Path> s = Files.list(p.resolve("plugins"))) {
                s.filter(Files::isDirectory).sorted().forEach(out::add);
            }
        } else {
            for (Path dir : List.of(p.resolve("lib"), p.resolve("lib/modules"))) {
                if (Files.isDirectory(dir)) {
                    try (Stream<Path> s = Files.list(dir)) {
                        s.filter(x -> x.toString().endsWith(".jar")).sorted().forEach(out::add);
                    }
                }
            }
        }
        return out;
    }

    static void downloadEclipse(Path target) throws Exception {
        Path plugins = target.resolve("plugins");
        Files.createDirectories(plugins);
        String mirror = System.getenv().getOrDefault("TMD_MAVEN_MIRROR", "https://maven.aliyun.com/repository/public");
        String[] artifacts = {
            "org.eclipse.core.runtime:3.34.100",
            "org.eclipse.core.resources:3.23.100",
            "org.eclipse.equinox.common:3.20.300",
            "org.eclipse.swt:3.132.0",
            "org.eclipse.swt.gtk.linux.x86_64:3.132.0",
            "org.eclipse.jface:3.38.100",
            "org.eclipse.jface.text:3.29.0",
            "org.eclipse.text:3.14.500",
            "org.eclipse.ui:3.207.400",
            "org.eclipse.ui.workbench:3.137.0",
            "org.eclipse.ui.workbench.texteditor:3.19.400",
            "org.eclipse.ui.editors:3.20.200",
            "org.eclipse.osgi:3.24.0",
            "org.eclipse.core.commands:3.12.500",
            "org.eclipse.core.jobs:3.15.700",
            "org.eclipse.core.expressions:3.9.500",
            "org.eclipse.equinox.registry:3.12.600",
            "org.eclipse.ui.ide:3.22.800"
        };
        for (String a : artifacts) {
            String[] parts = a.split(":");
            String name = parts[0], version = parts[1];
            String url = mirror.replaceAll("/+$", "") + "/org/eclipse/platform/" + name + "/" + version
                    + "/" + name + "-" + version + ".jar";
            download(url, plugins.resolve(name + "_" + version + ".jar"));
        }
    }

    static void downloadIntellij(Path target) throws Exception {
        String mirror = System.getenv().getOrDefault("TMD_IDEA_MIRROR", "https://repo.huaweicloud.com/repository/maven");
        String url = mirror.replaceAll("/+$", "")
                + "/com/jetbrains/intellij/idea/ideaIC/2024.3.5/ideaIC-2024.3.5.zip";
        Path archive = target.getParent().resolve("idea.zip");
        try {
            download(url, archive);
            try (ZipInputStream in = new ZipInputStream(Files.newInputStream(archive))) {
                ZipEntry e;
                while ((e = in.getNextEntry()) != null) {
                    String n = e.getName();
                    int slash = n.indexOf('/');
                    if (slash < 0) continue;
                    n = n.substring(slash + 1);
                    if (!(n.equals("build.txt") || n.startsWith("lib/") && n.endsWith(".jar"))) continue;
                    Path out = target.resolve(n).normalize();
                    if (!out.startsWith(target)) throw new IOException("Invalid archive entry");
                    if (e.isDirectory()) continue;
                    Files.createDirectories(out.getParent());
                    Files.copy(in, out, StandardCopyOption.REPLACE_EXISTING);
                }
            }
        } finally {
            Files.deleteIfExists(archive);
        }
    }

    static void download(String url, Path target) throws IOException {
        System.out.println("Downloading " + url);
        IOException last = null;
        for (int attempt = 1; attempt <= 3; attempt++) {
            try {
                URLConnection c = URI.create(url).toURL().openConnection();
                c.setConnectTimeout(20000);
                c.setReadTimeout(60000);
                c.setRequestProperty("User-Agent", "tmd-editor-build/1.0");
                try (InputStream in = c.getInputStream()) {
                    Files.copy(in, target, StandardCopyOption.REPLACE_EXISTING);
                }
                return;
            } catch (IOException e) {
                last = e;
            }
        }
        throw new IOException("Failed to download " + url, last);
    }

    static void compile(List<Path> sources, List<Path> cp, Path out) throws Exception {
        List<String> cmd = new ArrayList<>(List.of(tool("javac"), "-encoding", "UTF-8", "--release", "17",
                "-nowarn", "-cp", join(cp), "-d", out.toString()));
        for (Path p : sources) cmd.add(p.toString());
        run(cmd);
        // Verify XML descriptors as part of every build.
        Path xml = root.resolve(ECLIPSE ? "plugin.xml" : "src/main/resources/META-INF/plugin.xml");
        DocumentBuilderFactory.newInstance().newDocumentBuilder().parse(xml.toFile());
    }

    static String tool(String name) {
        String home = System.getenv("JAVA_HOME");
        if (home == null || home.isBlank()) home = System.getProperty("java.home");
        boolean win = System.getProperty("os.name").toLowerCase(Locale.ROOT).contains("win");
        Path p = Path.of(home, "bin", name + (win ? ".exe" : ""));
        return Files.isRegularFile(p) ? p.toString() : name;
    }

    static void run(List<String> cmd) throws Exception {
        Process p = new ProcessBuilder(cmd).directory(root.toFile()).inheritIO().start();
        int code = p.waitFor();
        if (code != 0) throw new IOException("Command failed with exit code " + code + ": " + cmd.get(0));
    }

    static String join(List<Path> cp) {
        return cp.stream().map(Path::toString).collect(Collectors.joining(File.pathSeparator));
    }

    static List<Path> files(Path dir, String suffix) throws IOException {
        try (Stream<Path> s = Files.walk(dir)) {
            return s.filter(Files::isRegularFile).filter(p -> p.toString().endsWith(suffix)).sorted().toList();
        }
    }

    static Path which(String name) {
        String path = System.getenv("PATH");
        if (path == null) return null;
        for (String d : path.split(File.pathSeparator)) {
            if (d.isEmpty()) continue;
            Path p = Path.of(d, name);
            if (Files.isRegularFile(p)) return p;
        }
        return null;
    }

    static void addTree(ZipOutputStream z, Path dir, String prefix) throws IOException {
        for (Path p : files(dir, "")) add(z, p, prefix + dir.relativize(p).toString().replace('\\', '/'));
    }

    static void add(ZipOutputStream z, Path file, String name) throws IOException {
        ZipEntry e = new ZipEntry(name);
        e.setTime(0);
        z.putNextEntry(e);
        Files.copy(file, z);
        z.closeEntry();
    }

    static void delete(Path p) throws IOException {
        if (!Files.exists(p)) return;
        try (Stream<Path> s = Files.walk(p)) {
            for (Path x : s.sorted(Comparator.reverseOrder()).toList()) Files.delete(x);
        }
    }
}
