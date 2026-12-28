// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { execFileSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { here, root, packageDir, resolveDep } from "./deps.mjs";
import { createConverter, escapeHtml as esc, pagePath, relativeUrl, REPO } from "./convert.mjs";
import { apiModules, generateApi } from "./api.mjs";
import { buildWasm } from "./build-wasm.mjs";

const args = process.argv.slice(2);
function option(name, fallback) {
  const i = args.indexOf(name);
  if (i < 0) return fallback;
  if (!args[i + 1] || args[i + 1].startsWith("--")) throw new Error(`${name} requires a value`);
  return args[i + 1];
}
for (let i = 0; i < args.length; i++) {
  if (["--out-dir", "--wasm-dir"].includes(args[i])) { i++; continue; }
  if (args[i] === "--help") {
    console.log("Usage: node website/build.mjs [--out-dir DIR] [--wasm-dir DIR]\n--wasm-dir reuses previously compiled mdq.wasm and tmdq.wasm.");
    process.exit(0);
  }
  throw new Error(`Unknown option: ${args[i]}`);
}

const out = path.resolve(option("--out-dir", path.join(here, "dist")));
const wasmDir = option("--wasm-dir", null);
const branch = process.env.TMD_WEBSITE_BRANCH || "master";
const read = (file) => fs.readFileSync(path.join(root, file), "utf8");
const json = (file) => JSON.parse(read(file));
const exists = (file) => fs.existsSync(path.join(root, file));
const version = json("package.json").version;

if ([root, here, path.parse(out).root].includes(out) || here.startsWith(out + path.sep)) {
  throw new Error(`Unsafe output directory: ${out}`);
}
if (fs.existsSync(out)) {
  if (out !== path.join(here, "dist") && !fs.existsSync(path.join(out, ".tmd-website")) && fs.readdirSync(out).length) {
    throw new Error(`Refusing to replace a directory that is not a tmdspec website: ${out}`);
  }
  fs.rmSync(out, { recursive: true, force: true });
}
fs.mkdirSync(out, { recursive: true });
function write(file, content) {
  const dest = path.join(out, file);
  fs.mkdirSync(path.dirname(dest), { recursive: true });
  fs.writeFileSync(dest, content);
}
write(".tmd-website", "");
write(".nojekyll", "");

const groups = [
  ["overview", "Overview", "概览"],
  ["spec", "Specifications", "规范"],
  ["guides", "Guides", "指南"],
  ["packages", "Packages", "软件包"],
  ["editors", "Editors", "编辑器"],
  ["api", "API reference", "API 参考"],
];

const pages = [];
function add(route, source, label, group, extra = {}) {
  if (source && !exists(source) && !extra.content) return;
  const page = { route, source, label, group, ...extra };
  pages.push(page);
  return page;
}
function intro(name) {
  const file = `website/content/intros/${name}.md`;
  return exists(file) ? read(file) : undefined;
}

add("", "website/content/home.md", "Home", "overview", { zh: "首页", home: true });
add("docs/", "doc/README.md", "Documentation", "overview", { zh: "文档目录" });
add("downloads/", "website/content/downloads.md", "Downloads", "overview", { zh: "下载" });

add("spec/tmd/", "doc/SPEC.md", "TMD", "spec", { intro: intro("spec-tmd") });
add("spec/markdown/", "doc/markdown.md", "Markdown", "spec", {
  intro: "> TMD extends this Markdown syntax. See the [TMD specification](SPEC.md) for tasks and metadata.",
});
add("spec/mdq/", "doc/mdq.md", "mdq", "spec", {
  intro: "> [Try mdq in the online playground](web:playground/). Select **mdq** as the query language.",
});
add("spec/tmdq/", "doc/tmdq.md", "tmdq", "spec", {
  intro: "> [Try tmdq in the online playground](web:playground/). Changes made by queries are shown as differences before you apply them.",
});

add("guide/user/", "website/content/user-guide.md", "User guide", "guides", { zh: "用户指南" });
add("guide/developer/", "website/content/developer-guide.md", "Developer guide", "guides", { zh: "开发者指南" });
add("reference/tmdq/", "crates/tmdq/README.md", "tmdq command reference", "guides", { zh: "tmdq 命令参考" });
add("reference/desktop/", "desktop/README.md", "tmdquery desktop", "guides", { zh: "tmdquery 桌面应用" });
add("reference/tmd-core/", "crates/tmd-core/README.md", "tmd-core (Rust)", "guides");
add("reference/website/", "website/README.md", "Building this website", "guides", { zh: "构建本网站" });

add("packages/tmdspec/", "README.md", "tmdspec", "packages", { pkg: "package.json", intro: intro("tmdspec") });
add("packages/tmd-webview/", "packages/tmd-webview/README.md", "tmd-webview", "packages", {
  pkg: "packages/tmd-webview/package.json", intro: intro("tmd-webview"),
});
add("packages/tmd-playground/", "playground/README.md", "tmd-playground", "packages", {
  pkg: "playground/package.json", intro: intro("tmd-playground"),
});
add("packages/tmd-language/", "editors/vscode/README.md", "tmd-language", "packages", {
  pkg: "editors/vscode/package.json", extension: true,
});

for (const [id, label] of [["eclipse", "Eclipse"], ["intellij", "IntelliJ IDEA"], ["vim", "Vim and Neovim"], ["kate", "Kate"]]) {
  add(`editors/${id}/`, `editors/${id}/README.md`, label, "editors");
}

const modules = apiModules();
const webviewModules = fs.readdirSync(path.join(root, "packages/tmd-webview/src"))
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".d.ts")).map((f) => f.slice(0, -3)).sort();
add("api/", "website/content/api.md", "TypeScript API", "api", {
  content: [
    "# TypeScript API reference",
    "",
    "This reference is generated from the TypeScript sources when the website is built.",
    "",
    "## tmdspec",
    "",
    ...modules.map((m) => `- [${m.specifier}](web:api/${m.name}/)`),
    "",
    "## tmd-webview",
    "",
    ...webviewModules.filter((m) => exists(`packages/tmd-webview/src/${m}.ts`))
      .map((m) => `- [tmd-webview ${m}](web:api/webview/${m}/)`),
    "",
    "## Rust",
    "",
    "See [tmd-core](web:reference/tmd-core/) and the [developer guide](web:guide/developer/).",
  ].join("\n"),
});
for (const m of modules) {
  add(`api/${m.name}/`, `src/${m.name}.ts`, m.specifier, "api-detail", {
    content: generateApi("src", m.name, m.specifier, "tmdspec", branch),
  });
}
for (const m of webviewModules) {
  if (!exists(`packages/tmd-webview/src/${m}.ts`)) continue;
  add(`api/webview/${m}/`, `packages/tmd-webview/src/${m}.ts`, `tmd-webview ${m}`, "api-detail", {
    content: generateApi("packages/tmd-webview/src", m, `tmd-webview ${m}`, "tmd-webview", branch),
  });
}

const license = read("LICENSE");
add("license/", "website/content/license.md", "License", "overview", {
  zh: "许可证",
  content: `# License\n\nAGPL-3.0-or-later, with supplemental anti-AI terms.\n\n\`\`\`text\n${license.trim()}\n\`\`\`\n`,
});

// Existing translated documents replace their English counterparts in the Chinese site.
const translations = new Map();
function translate(route, source) {
  if (!exists(source)) return;
  const base = pages.find((p) => p.route === route);
  if (!base) return;
  const translated = { ...base, source, content: undefined, translationOf: route, intro: undefined };
  if (route === "packages/tmdspec/") {
    translated.intro = "> 请使用[发布版本](web:downloads/)附带的软件包文件安装此软件包。完整的开发环境配置请参阅[开发者指南](website/content/developer-guide.md)。";
  }
  translations.set(route, translated);
}
translate("", "website/content/home-zh_CN.md");
translate("packages/tmdspec/", "README-zh_CN.md");
translate("reference/tmdq/", "crates/tmdq/README-zh_CN.md");

const allSources = [...pages, ...translations.values()];
const converter = createConverter({ pages: allSources, outDir: out, branch });

const ui = {
  en: {
    skip: "Skip to content", menu: "Documentation menu", search: "Search documentation",
    searchEmpty: "No matching pages.", toc: "On this page", previous: "Previous", next: "Next",
    source: "View source on GitHub", edit: "Edit this page", playground: "Playground",
    docs: "Documentation", downloads: "Downloads", releases: "Releases",
    language: "Language", copy: "Copy", copied: "Copied",
    start: "Read the user guide", open: "Open playground",
    fallback: "",
  },
  "zh-cn": {
    skip: "跳到正文", menu: "文档菜单", search: "搜索文档",
    searchEmpty: "没有匹配的页面。", toc: "本页内容", previous: "上一页", next: "下一页",
    source: "在 GitHub 上查看源代码", edit: "编辑此页面", playground: "演练场",
    docs: "文档", downloads: "下载", releases: "发行版本",
    language: "语言", copy: "复制", copied: "已复制",
    start: "阅读用户指南", open: "打开演练场",
    fallback: "此页面尚无中文译文，以下显示英文原文。",
  },
};

const search = { en: [], "zh-cn": [] };
for (const locale of ["en", "zh-cn"]) {
  const t = ui[locale];
  for (let index = 0; index < pages.length; index++) {
    const base = pages[index];
    const translated = locale === "zh-cn" ? translations.get(base.route) : null;
    const page = { ...(translated || base), locale, fullRoute: pagePath(base.route, locale) };
    const source = page.content ?? read(page.source);
    const rendered = converter.convert(source, page);
    const link = (route) => relativeUrl(page.fullRoute, pagePath(route, locale));
    const asset = (file) => relativeUrl(page.fullRoute, file);
    const label = (p) => locale === "zh-cn" && p.zh ? p.zh : p.label;

    let packageInfo = "";
    if (page.pkg) {
      const pkg = json(page.pkg);
      const dir = path.posix.dirname(page.pkg);
      const github = dir === "." ? REPO : `${REPO}/tree/${branch}/${dir}`;
      const links = [];
      const tarball = ["tmdspec", "tmd-webview"].includes(pkg.name)
        ? `${REPO}/releases/download/v${pkg.version}/${pkg.name}-${pkg.version}.tgz` : "";
      if (tarball) {
        links.push(`<a class="button primary" href="${esc(tarball)}">${esc(pkg.name)}-${esc(pkg.version)}.tgz</a>`);
      }
      links.push(`<a class="button" href="${github}">GitHub</a>`);
      links.push(`<a class="button" href="${REPO}/releases">${esc(t.releases)}</a>`);
      if (pkg.name === "tmd-playground") {
        links.push(`<a class="button" href="${asset("playground/")}">${esc(t.open)}</a>`);
      }
      const install = tarball ? `<code>npm install ${esc(tarball)}</code>` : "";
      packageInfo = `<section class="package-info" aria-label="${esc(pkg.name)}">
<div><strong>${esc(pkg.name)}</strong> <span class="muted">${esc(pkg.version)}</span>
<p>${esc(pkg.description || "")}</p>${install}</div>
<div class="actions">${links.join("")}</div></section>`;
    }

    const sidebar = groups.map(([id, en, zh]) => {
      let items = pages.filter((p) => p.group === id);
      if (id === "api" && base.group === "api-detail") {
        items = [...items, ...pages.filter((p) => p.group === "api-detail")];
      }
      return `<div class="nav-group"><h2>${esc(locale === "en" ? en : zh)}</h2><ul>${items.map((p) =>
        `<li><a href="${link(p.route)}"${p.route === base.route ? ' aria-current="page"' : ""}>${esc(label(p))}</a></li>`
      ).join("")}</ul></div>`;
    }).join("\n");

    const tocItems = rendered.headings.filter((h) => h.level === 2 || h.level === 3);
    const tocList = tocItems.map((h) => `<li class="toc-${h.level}"><a href="#${esc(h.id)}">${esc(h.text)}</a></li>`).join("");
    const toc = tocItems.length > 1 && !page.home
      ? `<aside class="toc" aria-label="${esc(t.toc)}"><h2>${esc(t.toc)}</h2><ul>${tocList}</ul></aside>` : "";
    const mobileToc = toc
      ? `<details class="mobile-toc"><summary>${esc(t.toc)}</summary><ul>${tocList}</ul></details>` : "";

    const navPages = pages.filter((p) => p.group !== "api-detail");
    const pos = navPages.findIndex((p) => p.route === base.route);
    const prev = pos > 0 ? navPages[pos - 1] : null;
    const next = pos >= 0 && pos < navPages.length - 1 ? navPages[pos + 1] : null;
    const pager = page.home ? "" : `<nav class="pager" aria-label="${esc(t.previous + " / " + t.next)}">
${prev ? `<a href="${link(prev.route)}"><span>${esc(t.previous)}</span>${esc(label(prev))}</a>` : "<span></span>"}
${next ? `<a class="next" href="${link(next.route)}"><span>${esc(t.next)}</span>${esc(label(next))}</a>` : "<span></span>"}
</nav>`;

    const sourceExists = page.source && exists(page.source);
    const sourceLinks = sourceExists ? `<div class="source-links">
<a href="${REPO}/blob/${branch}/${page.source}">${esc(t.source)}</a>
<a href="${REPO}/edit/${branch}/${page.source}">${esc(t.edit)}</a></div>` : "";

    let body = rendered.html;
    if (packageInfo) {
      body = body.includes("</h1>") ? body.replace("</h1>", "</h1>" + packageInfo) : packageInfo + body;
    }
    if (page.home) {
      const actions = `<div class="actions hero-actions">
<a class="button primary" href="${link("guide/user/")}">${esc(t.start)}</a>
<a class="button" href="${asset("playground/")}">${esc(t.open)}</a>
<a class="button" href="${REPO}">GitHub</a>
<a class="button" href="${link("downloads/")}">${esc(t.downloads)}</a>
</div>`;
      const firstEnd = body.indexOf("</p>");
      body = firstEnd >= 0 ? body.slice(0, firstEnd + 4) + actions + body.slice(firstEnd + 4) : actions + body;
    }
    if (locale === "zh-cn" && !translated) {
      const notice = `<p class="translation-note">${esc(t.fallback)}</p>`;
      body = body.includes("</h1>") ? body.replace("</h1>", "</h1>" + notice) : notice + body;
    }

    const enUrl = relativeUrl(page.fullRoute, pagePath(base.route, "en"));
    const zhUrl = relativeUrl(page.fullRoute, pagePath(base.route, "zh-cn"));
    const title = page.home ? "tmdspec — Todo Markdown" : `${rendered.title} — tmdspec`;
    const description = rendered.text.slice(0, 180);
    const html = `<!DOCTYPE html>
<!-- Copyright (C) 2026 Lenik <tmdcheck@bodz.net> -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->
<html lang="${locale === "en" ? "en" : "zh-CN"}">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(description)}">
<link rel="canonical" href="https://lenik.github.io/tmdspec/${page.fullRoute}">
<link rel="alternate" hreflang="en" href="https://lenik.github.io/tmdspec/${pagePath(base.route, "en")}">
<link rel="alternate" hreflang="zh-CN" href="https://lenik.github.io/tmdspec/${pagePath(base.route, "zh-cn")}">
<link rel="icon" href="${asset("assets/favicon.svg")}" type="image/svg+xml">
<link rel="stylesheet" href="${asset("assets/base.css")}">
<link rel="stylesheet" href="${asset("assets/switcher.css")}">
<link rel="stylesheet" href="${asset("assets/style.css")}">
<script type="module" src="${asset("assets/site.js")}"></script>
</head>
<body data-root="${esc(asset(""))}" data-locale="${locale}">
<a class="skip" href="#content">${esc(t.skip)}</a>
<header class="site-header">
<a class="brand" href="${link("")}"><span class="brand-mark" aria-hidden="true">✓</span>tmdspec</a>
<nav class="top-nav" aria-label="${esc(t.docs)}">
<a href="${link("docs/")}">${esc(t.docs)}</a>
<a href="${asset("playground/")}">${esc(t.playground)}</a>
<a href="${link("downloads/")}">${esc(t.downloads)}</a>
<a href="${REPO}">GitHub</a>
</nav>
<div class="preferences">
<select id="locale" aria-label="${esc(t.language)}">
<option value="${esc(enUrl)}"${locale === "en" ? " selected" : ""}>English</option>
<option value="${esc(zhUrl)}"${locale === "zh-cn" ? " selected" : ""}>简体中文</option>
</select>
<div id="theme-switcher"></div>
</div>
</header>
<div class="layout${page.home ? " home" : ""}${toc ? "" : " no-toc"}">
<aside class="sidebar">
<details id="sidebar-menu" open>
<summary>${esc(t.menu)}</summary>
<div class="search">
<input id="search" type="search" placeholder="${esc(t.search)}" aria-label="${esc(t.search)}" autocomplete="off">
<ul id="search-results" hidden></ul>
</div>
<nav aria-label="${esc(t.menu)}">${sidebar}</nav>
</details>
</aside>
<main id="content" tabindex="-1">
${mobileToc}
<article class="prose"${locale === "zh-cn" && !translated ? ' lang="en"' : ""}>
${body}
</article>
${sourceLinks}
${pager}
</main>
${toc}
</div>
<footer class="site-footer">
<span>tmdspec ${esc(version)} · <a href="${asset("LICENSE.txt")}">AGPL-3.0-or-later</a></span>
<nav aria-label="GitHub">
<a href="${REPO}">GitHub</a>
<a href="${REPO}/releases">${esc(t.releases)}</a>
<a href="${REPO}/issues">Issues</a>
</nav>
</footer>
</body>
</html>
`;
    write(path.posix.join(page.fullRoute, "index.html"), html);
    search[locale].push({
      title: rendered.title,
      url: page.fullRoute,
      headings: rendered.headings.map((h) => h.text).join(" · "),
      text: rendered.text.slice(0, 12000),
    });
  }
}
write("assets/search-en.json", JSON.stringify(search.en));
write("assets/search-zh-cn.json", JSON.stringify(search["zh-cn"]));

// GitHub Pages serves 404.html for unknown paths, so use absolute project paths here.
write("404.html", `<!DOCTYPE html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>Page not found — tmdspec</title>
<link rel="stylesheet" href="/tmdspec/assets/base.css"><link rel="stylesheet" href="/tmdspec/assets/switcher.css">
<link rel="stylesheet" href="/tmdspec/assets/style.css"><script type="module" src="/tmdspec/assets/site.js"></script></head>
<body data-root="/tmdspec/" data-locale="en"><header class="site-header"><a class="brand" href="/tmdspec/">tmdspec</a>
<div class="preferences"><div id="theme-switcher"></div></div></header>
<main class="error-page"><h1>Page not found</h1><p><a href="/tmdspec/">Go to the tmdspec home page</a></p></main></body></html>
`);

const temp = fs.mkdtempSync(path.join(os.tmpdir(), "tmd-website-"));
try {
  const themes = packageDir("vibe-themes");
  for (const file of ["base.css", "switcher.css"]) {
    fs.copyFileSync(path.join(themes, "web", file), path.join(out, "assets", file));
  }
  fs.copyFileSync(path.join(here, "assets/style.css"), path.join(out, "assets/style.css"));
  fs.copyFileSync(path.join(here, "assets/favicon.svg"), path.join(out, "assets/favicon.svg"));
  fs.copyFileSync(path.join(root, "LICENSE"), path.join(out, "LICENSE.txt"));

  const esbuild = createRequire(import.meta.url)(resolveDep("esbuild"));
  await esbuild.build({
    entryPoints: [path.join(here, "assets/site.js")],
    outfile: path.join(out, "assets/site.js"),
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "es2020",
    minify: true,
    legalComments: "eof",
    alias: { "vibe-themes/web/browser": path.join(themes, "web/browser.mjs") },
    logLevel: "warning",
  });
  for (const name of fs.readdirSync(themes)) {
    if (/^licen[cs]e/i.test(name) && fs.statSync(path.join(themes, name)).isFile()) {
      fs.mkdirSync(path.join(out, "licenses"), { recursive: true });
      fs.copyFileSync(path.join(themes, name), path.join(out, "licenses", "vibe-themes-" + name));
    }
  }

  const webview = path.join(temp, "webview");
  execFileSync(process.execPath, [path.join(root, "packages/tmd-webview/build.mjs"), "--out-dir", webview], { stdio: "inherit" });

  process.env.TMD_PLAYGROUND_STATIC = "1";
  process.env.TMD_PLAYGROUND_WEBVIEW = webview;
  process.env.TMD_PLAYGROUND_CACHE = path.join(temp, "vite-cache");
  const playgroundRequire = createRequire(path.join(root, "playground/package.json"));
  execFileSync(process.execPath, [
    playgroundRequire.resolve("typescript/bin/tsc"), "-p", path.join(root, "playground/tsconfig.json"),
  ], { stdio: "inherit" });
  const { build } = await import(pathToFileURL(playgroundRequire.resolve("vite")).href);
  const playgroundOut = path.join(out, "playground");
  await build({
    configFile: path.join(root, "playground/vite.config.mjs"),
    build: { outDir: playgroundOut, emptyOutDir: true },
  });

  const playgroundIndex = path.join(playgroundOut, "index.html");
  write("playground/index.html", fs.readFileSync(playgroundIndex, "utf8")
    .replace("</head>", '  <link rel="icon" href="../assets/favicon.svg" type="image/svg+xml">\n</head>'));

  const { loadDemo } = await import(pathToFileURL(path.join(root, "playground/server.mjs")).href);
  // Store the original demo dates; the browser shifts them to the current day.
  const demo = await loadDemo();
  for (const doc of demo.documents) doc.content = read(path.posix.join("playground/demo", doc.name));
  write("playground/demo.json", JSON.stringify(demo));

  const wasmOut = path.join(playgroundOut, "wasm");
  fs.mkdirSync(wasmOut, { recursive: true });
  if (wasmDir) {
    for (const engine of ["mdq", "tmdq"]) {
      fs.copyFileSync(path.join(path.resolve(wasmDir), `${engine}.wasm`), path.join(wasmOut, `${engine}.wasm`));
    }
  } else {
    buildWasm(wasmOut);
  }
} finally {
  fs.rmSync(temp, { recursive: true, force: true });
}

for (const warning of [...new Set(converter.warnings)]) console.warn(`warning: ${warning}`);
console.log(`Built ${pages.length * 2} documentation pages and the playground in ${out}`);
