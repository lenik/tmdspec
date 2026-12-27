// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { createThemeSwitcher } from "vibe-themes/web/browser";

const zh = document.body.dataset.locale === "zh-cn";
const mount = document.getElementById("theme-switcher");
if (mount) {
  const theme = createThemeSwitcher({
    corner: "top-right",
    mount,
    storageKey: "tmd-playground-theme",
    viewModeKey: "tmd-playground-theme-view",
    schemeFilterKey: "tmd-playground-theme-scheme",
    defaultThemeId: "innocent",
    outline: "rounded",
    size: "small",
  });
  if (zh) {
    const translate = () => {
      const set = (selector, attr, value) => {
        const el = theme.host.querySelector(selector);
        if (el && el.getAttribute(attr) !== value) el.setAttribute(attr, value);
      };
      set(".vibe-switcher__toggle", "aria-label", "选择主题");
      set(".vibe-switcher__toggle", "title", "主题");
      set(".vibe-switcher__panel", "aria-label", "主题");
      set(".vibe-switcher__search", "aria-label", "按名称筛选主题");
      set(".vibe-switcher__search", "placeholder", "筛选…");
      const groups = { persona: "角色", vibe: "氛围", festival: "节日", country: "国家" };
      for (const group of theme.host.querySelectorAll(".vibe-switcher__group")) {
        const label = group.querySelector(".vibe-switcher__group-label");
        const value = groups[group.dataset.groupId];
        if (label && value && label.textContent !== value) label.textContent = value;
      }
      for (const badge of theme.host.querySelectorAll(".vibe-switcher__badge")) {
        const type = badge.closest(".vibe-switcher__item")?.dataset.type;
        const value = type === "light" ? "浅色" : type === "dark" ? "深色" : null;
        if (value && badge.textContent !== value) badge.textContent = value;
      }
    };
    translate();
    new MutationObserver(translate).observe(theme.host, {
      childList: true, subtree: true, attributes: true, attributeFilter: ["title", "aria-label", "placeholder"],
    });
  }
}

const locale = document.getElementById("locale");
locale?.addEventListener("change", () => {
  const target = new URL(locale.value, window.location.href);
  target.hash = window.location.hash;
  try {
    localStorage.setItem("tmd-playground-locale", target.pathname.includes("/zh-cn/") ? "zh_CN" : "en");
  } catch {
    // The selected language still applies to this navigation.
  }
  window.location.href = target.href;
});

const menu = document.getElementById("sidebar-menu");
if (menu) {
  const mobile = window.matchMedia("(max-width: 850px)");
  const update = () => { menu.open = !mobile.matches; };
  update();
  mobile.addEventListener("change", update);
}

for (const pre of document.querySelectorAll(".prose pre")) {
  const wrapper = document.createElement("div");
  wrapper.className = "code-block";
  pre.replaceWith(wrapper);
  wrapper.append(pre);
  const button = document.createElement("button");
  button.type = "button";
  button.className = "copy";
  button.textContent = zh ? "复制" : "Copy";
  button.setAttribute("aria-label", zh ? "复制代码" : "Copy code");
  button.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(pre.querySelector("code")?.textContent ?? pre.textContent);
      button.textContent = zh ? "已复制" : "Copied";
      setTimeout(() => { button.textContent = zh ? "复制" : "Copy"; }, 1200);
    } catch {
      button.textContent = zh ? "复制失败" : "Copy failed";
    }
  });
  wrapper.append(button);
}

const search = document.getElementById("search");
const results = document.getElementById("search-results");
let searchData;
async function loadSearch() {
  searchData ??= fetch(new URL(`assets/search-${zh ? "zh-cn" : "en"}.json`, new URL(document.body.dataset.root, location.href)))
    .then((response) => {
      if (!response.ok) throw new Error("Could not load search index.");
      return response.json();
    });
  return searchData;
}
async function runSearch() {
  const query = search.value.trim().toLowerCase();
  results.replaceChildren();
  if (!query) {
    results.hidden = true;
    return;
  }
  try {
    const data = await loadSearch();
    if (search.value.trim().toLowerCase() !== query) return;
    const terms = query.split(/\s+/);
    const matches = data.map((item) => {
      const title = item.title.toLowerCase();
      const headings = item.headings.toLowerCase();
      const text = item.text.toLowerCase();
      let score = 0;
      for (const term of terms) {
        if (title.includes(term)) score += 10;
        else if (headings.includes(term)) score += 4;
        else if (text.includes(term)) score += 1;
        else return null;
      }
      return { item, score };
    }).filter(Boolean).sort((a, b) => b.score - a.score).slice(0, 10);
    for (const { item } of matches) {
      const li = document.createElement("li");
      const a = document.createElement("a");
      a.href = new URL(item.url, new URL(document.body.dataset.root, location.href)).href;
      a.textContent = item.title;
      li.append(a);
      results.append(li);
    }
    if (!matches.length) {
      const li = document.createElement("li");
      li.textContent = zh ? "没有匹配的页面。" : "No matching pages.";
      results.append(li);
    }
    results.hidden = false;
  } catch {
    results.hidden = true;
  }
}
search?.addEventListener("input", runSearch);
search?.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    search.value = "";
    results.hidden = true;
  } else if (event.key === "Enter") {
    results.querySelector("a")?.click();
  }
});
document.addEventListener("keydown", (event) => {
  if (event.key !== "/" || !search) return;
  const target = event.target;
  if (target instanceof HTMLElement && (target.isContentEditable || /^(INPUT|TEXTAREA|SELECT)$/.test(target.tagName))) return;
  event.preventDefault();
  if (menu) menu.open = true;
  search.focus();
});
