// Build the standalone JavaScript package and its type declarations.
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const require = createRequire(import.meta.url);
let ts;
const candidates = [
  () => require("typescript"),
  () => require(process.env.TMDSPEC_TYPESCRIPT || "typescript"),
  () => createRequire(path.resolve(root, "../tmdcheck/web/package.json"))("typescript"),
  () => require("/usr/share/nodejs/typescript"),
  () => require("/usr/lib/node_modules/typescript"),
  () => require("/usr/local/lib/node_modules/typescript"),
];
// Locate TypeScript installations provided by global package managers.
const globalDirs = [
  path.join(process.env.PNPM_HOME || path.join(os.homedir(), ".local", "share", "pnpm"), "global"),
  path.join(os.homedir(), ".local", "share", "pnpm", "global"),
];
for (const dir of (process.env.PATH || "").split(path.delimiter)) {
  if (!dir) continue;
  const executable = path.join(dir, "tsc");
  candidates.push(() => {
    if (!existsSync(executable)) throw new Error("tsc not found");
    const resolved = realpathSync(executable);
    return require(path.resolve(path.dirname(resolved), ".."));
  });
  candidates.push(() => require(path.resolve(dir, "..", "lib", "node_modules", "typescript")));
}
for (const globalDir of new Set(globalDirs)) {
  if (!existsSync(globalDir)) continue;
  for (const version of readdirSync(globalDir)) {
    const versionDir = path.join(globalDir, version);
    candidates.push(() => require(path.join(versionDir, "node_modules", "typescript")));
    try {
      for (const entry of readdirSync(versionDir)) {
        if (entry === "node_modules") continue;
        const candidate = path.join(versionDir, entry, "node_modules", "typescript");
        if (existsSync(path.join(candidate, "package.json"))) {
          candidates.push(() => require(candidate));
        }
      }
    } catch {
      // Ignore entries that are not directories.
    }
  }
}

let firstError;
for (const load of candidates) {
  try {
    ts = load();
    break;
  } catch (error) {
    if (firstError === undefined || firstError === null) {
      firstError = error;
    }
  }
}
if (!ts) {
  try {
    const globalRoot = execFileSync("npm", ["root", "-g"], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim();
    ts = require(path.join(globalRoot, "typescript"));
  } catch {
    throw firstError;
  }
}

const src = path.join(root, "src");
const outIndex = process.argv.indexOf("--out-dir");
if (outIndex >= 0 && !process.argv[outIndex + 1]) {
  throw new Error("--out-dir requires a directory");
}
const dist = outIndex >= 0 ? path.resolve(process.argv[outIndex + 1]) : path.join(root, "dist");
if (dist === root || dist === src || dist === path.parse(dist).root) {
  throw new Error(`unsafe output directory: ${dist}`);
}
const files = readdirSync(src).filter((f) => f.endsWith(".ts")).map((f) => path.join(src, f));
const program = ts.createProgram(files, {
  target: ts.ScriptTarget.ES2020,
  useDefineForClassFields: true,
  module: ts.ModuleKind.ESNext,
  moduleResolution: ts.ModuleResolutionKind.Bundler,
  lib: ["lib.es2020.d.ts", "lib.dom.d.ts"],
  types: [],
  strict: true,
  isolatedModules: true,
  noUnusedLocals: true,
  noUnusedParameters: true,
  noFallthroughCasesInSwitch: true,
  declaration: true,
  sourceMap: true,
  rootDir: src,
  outDir: dist,
  skipLibCheck: true,
});

const diagnostics = ts.getPreEmitDiagnostics(program);
if (diagnostics.length) {
  for (const d of diagnostics) {
    const location = d.file && d.start !== undefined
      ? `${d.file.fileName}:${d.file.getLineAndCharacterOfPosition(d.start).line + 1}: `
      : "";
    console.error(location + ts.flattenDiagnosticMessageText(d.messageText, "\n"));
  }
  process.exit(1);
}

if (!process.argv.includes("--check")) {
  rmSync(dist, { recursive: true, force: true });
  mkdirSync(dist, { recursive: true });
  const result = program.emit();
  if (result.emitSkipped) process.exit(1);

  for (const file of readdirSync(dist)) {
    if (!file.endsWith(".js") && !file.endsWith(".d.ts")) continue;
    const p = path.join(dist, file);
    const text = readFileSync(p, "utf8");
    writeFileSync(p, text.replace(/((?:from\s*|import\s*\(?\s*)["'])(\.\.?\/[^"']+?)(?:\.ts)?(["'])/g, "$1$2.js$3"));
  }
}
