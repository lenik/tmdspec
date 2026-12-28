// Build Node.js modules, TypeScript declarations, and standalone browser bundles.
import { execFileSync } from "node:child_process";
import { createRequire } from "node:module";
import { existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.dirname(fileURLToPath(import.meta.url));
const spec = path.resolve(root, "../..");
const sibling = path.resolve(spec, "../tmdcheck/web/package.json");
const bases = [
  ...(process.env.TMDSPEC_WEBVIEW_DEPS ? [path.join(path.resolve(process.env.TMDSPEC_WEBVIEW_DEPS), "package.json")] : []),
  path.join(root, "package.json"),
  path.join(spec, "package.json"),
  path.join(spec, "playground", "package.json"),
  sibling,
];

function load(name) {
  const errors = [];
  if (name === "typescript" && process.env.TMDSPEC_TYPESCRIPT) {
    return createRequire(import.meta.url)(process.env.TMDSPEC_TYPESCRIPT);
  }
  for (const base of bases) {
    try {
      return createRequire(base)(name);
    } catch (error) {
      errors.push(error);
    }
  }
  throw new Error(`Cannot load ${name}. Install the dependencies of tmd-webview with "node scripts/install-deps.mjs tmd-webview" from the tmdspec repository.\n${errors[0]?.message ?? ""}`);
}

function resolveDependency(name) {
  for (const base of bases) {
    try {
      return createRequire(base).resolve(name);
    } catch {
      // Try the next existing installation.
    }
  }
  throw new Error(`Cannot resolve ${name}.`);
}

const ts = load("typescript");
const src = path.join(root, "src");
const outIndex = process.argv.indexOf("--out-dir");
if (outIndex >= 0 && !process.argv[outIndex + 1]) throw new Error("--out-dir requires a directory");
const dist = outIndex >= 0 ? path.resolve(process.argv[outIndex + 1]) : path.join(root, "dist");
if ([root, src, spec, path.parse(dist).root].includes(dist)) throw new Error(`unsafe output directory: ${dist}`);

const localCore = existsSync(path.join(spec, "src", "index.ts")) &&
  existsSync(path.join(spec, "package.json")) &&
  JSON.parse(readFileSync(path.join(spec, "package.json"), "utf8")).name === "tmdspec";

// Tests import the compiled Node.js module, which loads the compiled tmdspec.
if (localCore && process.argv.includes("--with-core")) {
  execFileSync(process.execPath, [path.join(spec, "scripts", "build.mjs")], { stdio: "inherit" });
}

const markdownTypes = path.dirname(resolveDependency("@types/markdown-it/package.json"));

const options = {
  target: ts.ScriptTarget.ES2020,
  useDefineForClassFields: true,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.es2020.d.ts", "lib.dom.d.ts", "lib.dom.iterable.d.ts"],
  types: [],
  strict: true,
  isolatedModules: true,
  noUnusedLocals: true,
  noUnusedParameters: true,
  noFallthroughCasesInSwitch: true,
  declaration: true,
  rootDir: localCore ? spec : src,
  outDir: dist,
  skipLibCheck: true,
  baseUrl: root,
  paths: {
    ...(localCore
      ? {
          tmdspec: [path.join(spec, "src/index.ts")],
          "tmdspec/*": [path.join(spec, "src/*")],
        }
      : {}),
    "markdown-it": [path.join(markdownTypes, "index.d.ts")],
    "markdown-it/*": [path.join(markdownTypes, "*")],
  },
};

const files = readdirSync(src).filter((f) => f.endsWith(".ts")).map((f) => path.join(src, f));
const program = ts.createProgram(files, options);
const diagnostics = ts.getPreEmitDiagnostics(program);
if (diagnostics.length) {
  for (const d of diagnostics) {
    const location = d.file && d.start !== undefined
      ? `${path.relative(root, d.file.fileName)}:${d.file.getLineAndCharacterOfPosition(d.start).line + 1}: `
      : "";
    console.error(location + ts.flattenDiagnosticMessageText(d.messageText, "\n"));
  }
  process.exit(1);
}

if (!process.argv.includes("--check")) {
  const esbuild = process.env.TMDSPEC_ESBUILD
    ? createRequire(import.meta.url)(path.resolve(process.env.TMDSPEC_ESBUILD))
    : load("esbuild");
  // Meson may use a shared output directory, so only remove files owned by this build.
  mkdirSync(dist, { recursive: true });
  for (const file of files) {
    const name = path.basename(file, ".ts");
    rmSync(path.join(dist, `${name}.js`), { force: true });
    rmSync(path.join(dist, `${name}.d.ts`), { force: true });
  }
  for (const name of ["style.css", "tmd-webview.browser.js", "tmd-webview.global.js"]) {
    rmSync(path.join(dist, name), { force: true });
  }
  const result = program.emit(undefined, (fileName, data, _bom, _onError, sourceFiles) => {
    const source = sourceFiles?.[0]?.fileName;
    if (source && path.dirname(path.resolve(source)) !== src) return;
    writeFileSync(path.join(dist, path.basename(fileName)), data);
  });
  if (result.emitSkipped) process.exit(1);

  for (const file of readdirSync(dist)) {
    if (!file.endsWith(".js") && !file.endsWith(".d.ts")) continue;
    const p = path.join(dist, file);
    const text = readFileSync(p, "utf8");
    writeFileSync(p, text.replace(/((?:from\s*|import\s*\(?\s*)["'])(\.\.?\/[^"']+?)(?:\.ts)?(["'])/g, "$1$2.js$3"));
  }

  const plugin = {
    name: "local-tmd-dependencies",
    setup(build) {
      build.onResolve({ filter: /^tmdspec(?:\/.*)?$/ }, (args) => {
        if (!localCore) return undefined;
        const sub = args.path === "tmdspec" ? "index" : args.path.slice("tmdspec/".length);
        return { path: path.join(spec, "src", `${sub}.ts`) };
      });
      build.onResolve({ filter: /^markdown-it$/ }, () => {
        const pkgPath = resolveDependency("markdown-it/package.json");
        const pkg = JSON.parse(readFileSync(pkgPath, "utf8"));
        return { path: path.join(path.dirname(pkgPath), pkg.module || pkg.main) };
      });
    },
  };

  const common = {
    entryPoints: [path.join(src, "index.ts")],
    bundle: true,
    platform: "browser",
    target: "es2020",
    minify: true,
    legalComments: "eof",
    plugins: [plugin],
    logLevel: "warning",
  };
  await esbuild.build({ ...common, format: "esm", outfile: path.join(dist, "tmd-webview.browser.js") });
  await esbuild.build({
    ...common,
    format: "iife",
    globalName: "TmdWebview",
    outfile: path.join(dist, "tmd-webview.global.js"),
  });
  if (process.env.TMDSPEC_ESBUILD && typeof esbuild.stop === "function") await esbuild.stop();

  const css = ["defaults.css", "document.css", "tasks.css", "features.css"]
    .map((name) => readFileSync(path.join(src, "styles", name), "utf8"))
    .join("\n");
  writeFileSync(path.join(dist, "style.css"), css);
}
