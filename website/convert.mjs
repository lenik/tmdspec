// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { resolveDep, root } from "./deps.mjs";

const require = createRequire(import.meta.url);
const MarkdownIt = require(resolveDep("markdown-it"));

export const REPO = "https://github.com/lenik/tmdspec";

export function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, (c) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[c]);
}

export function slugify(text) {
  return text.trim().toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_\- ]/gu, "")
    .replace(/ /g, "-");
}

/**
 * Select content for the web or the original Markdown.
 * Directives inside fenced code blocks are preserved as examples.
 */
export function selectContent(source, variant = "web", file = "Markdown") {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const out = [];
  const stack = [];
  let fence = null;
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const f = line.match(/^\s{0,3}(`{3,}|~{3,})(.*)$/);
    if (fence) {
      if (visible(stack, variant)) out.push(line);
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null;
      continue;
    }
    if (f) {
      fence = f[1];
      if (visible(stack, variant)) out.push(line);
      continue;
    }
    const directive = line.trim().match(/^<!--\s*(web|source):(start|end)\s*-->$/);
    if (directive) {
      const [, kind, action] = directive;
      if (action === "start") stack.push(kind);
      else if (stack.pop() !== kind) {
        throw new Error(`${file}:${i + 1}: mismatched ${kind}:end directive`);
      }
      continue;
    }
    if (variant === "web" && /^<!--\s*(Copyright \(C\).*|SPDX-License-Identifier:.*)\s*-->$/.test(line.trim())) {
      continue;
    }
    if (visible(stack, variant)) out.push(line);
  }
  if (stack.length) throw new Error(`${file}: unterminated ${stack.at(-1)}:start directive`);
  return out.join("\n");
}

function visible(stack, variant) {
  return stack.every((kind) => kind === variant);
}

export function pagePath(route, locale = "en") {
  return (locale === "zh-cn" ? "zh-cn/" : "") + route;
}

export function relativeUrl(fromRoute, toRoute) {
  const from = "/" + fromRoute;
  const to = "/" + toRoute;
  let rel = path.posix.relative(from, to);
  if (!rel) return "./";
  if (to.endsWith("/") && !rel.endsWith("/")) rel += "/";
  return rel;
}

function plain(token) {
  if (!token?.children) return token?.content || "";
  return token.children.map((c) => {
    if (c.type === "text" || c.type === "code_inline") return c.content;
    if (c.type === "image") return c.content;
    if (c.type === "softbreak" || c.type === "hardbreak") return " ";
    return "";
  }).join("");
}

export function createConverter({ pages, outDir, branch = "master" }) {
  const bySource = new Map(pages.filter((p) => p.source).map((p) => [p.source, p]));
  const warnings = [];
  const md = new MarkdownIt({ html: false, linkify: true, typographer: false });

  function rewrite(href, page, image = false) {
    if (!href || href.startsWith("#") || /^(?:[a-z][a-z\d+.-]*:|\/\/)/i.test(href)) {
      if (href.startsWith("web:")) {
        const [route, hash] = href.slice(4).replace(/^\//, "").split("#");
        const target = route.startsWith("playground/") || route === "playground"
          ? "playground/"
          : pagePath(route, page.locale);
        return relativeUrl(page.fullRoute, target) + (hash ? "#" + hash : "");
      }
      return href;
    }
    const match = href.match(/^([^?#]*)(\?[^#]*)?(#.*)?$/);
    const rawPath = match[1];
    const suffix = (match[2] || "") + (match[3] || "");
    let decoded;
    try { decoded = decodeURIComponent(rawPath); } catch { decoded = rawPath; }
    const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(page.source || ""), decoded));
    if (resolved.startsWith("../") || resolved === "..") {
      warnings.push(`${page.source}: link leaves the repository: ${href}`);
      return href;
    }

    const target = bySource.get(resolved);
    if (target) {
      let route = target.route;
      if (page.locale === "zh-cn") {
        const translated = pages.find((p) => p.translationOf === target.route);
        if (translated) return relativeUrl(page.fullRoute, pagePath(translated.route, "zh-cn")) + suffix;
        if (target.translationOf) return relativeUrl(page.fullRoute, pagePath(target.route, "zh-cn")) + suffix;
      } else if (target.translationOf) {
        route = target.route;
        return relativeUrl(page.fullRoute, pagePath(route, "zh-cn")) + suffix;
      }
      return relativeUrl(page.fullRoute, pagePath(route, page.locale)) + suffix;
    }

    const absolute = path.join(root, resolved);
    if (!fs.existsSync(absolute)) {
      warnings.push(`${page.source}: missing link target: ${href}`);
      return `${REPO}/blob/${branch}/${resolved.split("/").map(encodeURIComponent).join("/")}${suffix}`;
    }
    const stat = fs.statSync(absolute);
    if (image && stat.isFile()) {
      const dest = path.join(outDir, "files", resolved);
      fs.mkdirSync(path.dirname(dest), { recursive: true });
      fs.copyFileSync(absolute, dest);
      return relativeUrl(page.fullRoute, "files/" + resolved.split("/").map(encodeURIComponent).join("/")) + suffix;
    }
    if (resolved === "LICENSE") {
      return relativeUrl(page.fullRoute, pagePath("license/", page.locale)) + suffix;
    }
    const kind = stat.isDirectory() ? "tree" : "blob";
    return `${REPO}/${kind}/${branch}/${resolved.split("/").map(encodeURIComponent).join("/")}${suffix}`;
  }

  function convert(source, page) {
    let content = selectContent(source, "web", page.source);
    const tokens = md.parse(content, {});
    const headings = [];
    const used = new Map();
    let title = page.title || "";
    let foundTitle = false;

    for (let i = 0; i < tokens.length; i++) {
      const token = tokens[i];
      if (token.type === "heading_open") {
        const text = plain(tokens[i + 1]);
        const base = slugify(text) || "section";
        let id = base;
        let count = used.get(base) || 0;
        while (used.has(id)) {
          count++;
          id = `${base}-${count}`;
        }
        used.set(base, count);
        used.set(id, 0);
        token.attrSet("id", id);
        if (token.tag === "h1" && !foundTitle) {
          title = text;
          foundTitle = true;
        }
        headings.push({ level: Number(token.tag.slice(1)), text, id });
      }
      if (token.type === "inline") {
        for (const child of token.children || []) {
          if (child.type === "link_open") child.attrSet("href", rewrite(child.attrGet("href"), page));
          if (child.type === "image") {
            child.attrSet("src", rewrite(child.attrGet("src"), page, true));
            child.attrSet("loading", "lazy");
          }
          if (child.type === "html_inline") child.content = escapeHtml(child.content);
        }
      }
    }

    let html = md.renderer.render(tokens, md.options, {});
    html = html.replace(/<table>/g, '<div class="table-wrap" tabindex="0"><table>')
      .replace(/<\/table>/g, "</table></div>");

    // Insert a web-specific introduction after the first top-level heading.
    if (page.intro) {
      // Intro links are written relative to the same source document.
      const introTokens = md.parse(selectContent(page.intro, "web", page.source), {});
      for (const token of introTokens) {
        for (const child of token.children || []) {
          if (child.type === "link_open") child.attrSet("href", rewrite(child.attrGet("href"), page));
        }
      }
      const rendered = `<div class="web-intro">${md.renderer.render(introTokens, md.options, {})}</div>`;
      if (html.includes("</h1>")) html = html.replace("</h1>", "</h1>\n" + rendered);
      else html = rendered + html;
    }

    const text = tokens.filter((t) => t.type === "inline").map(plain).join(" ");
    return { title, html, headings, text };
  }

  return { convert, rewrite, warnings };
}
