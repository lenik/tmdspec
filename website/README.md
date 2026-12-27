<!-- Copyright (C) 2026 Lenik <tmdcheck@bodz.net> -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# tmdspec website

The website is a static documentation site for GitHub Pages at <https://lenik.github.io/tmdspec/>.

## Build

Install Node.js 22, Rust 1.85 or later, Clang, and the WASI C library. On Debian and Ubuntu, install the C toolchain with `sudo apt install clang wasi-libc`.

From the repository root:

```sh
npm install --registry=https://registry.npmmirror.com
npm --prefix packages/tmd-webview install --registry=https://registry.npmmirror.com
npm --prefix playground install --registry=https://registry.npmmirror.com
rustup target add wasm32-wasip1
node website/build.mjs
node website/serve.mjs
```

The output is `website/dist/`. Open `http://127.0.0.1:4174/tmdspec/`. Use `--out-dir DIR` to choose another output directory. To rebuild only the documentation and frontend, pass `--wasm-dir DIR` with previously built `mdq.wasm` and `tmdq.wasm`.

## Convert Markdown

`website/build.mjs` lists the source documents and their routes. `website/convert.mjs` converts Markdown to HTML, generates heading anchors and tables of contents, copies local images, and rewrites links. Links to repository files that are not website pages point to GitHub.

Use the following comment-delimited blocks to include content only in the website:

```markdown
<!-- web:start -->
Content shown only on the website.
<!-- web:end -->

<!-- source:start -->
Content omitted from the website.
<!-- source:end -->
```

GitHub and npm display the content inside `web` blocks as well, because they ignore only the comments. For text that should appear exclusively on the website, put an introduction in `website/content/intros/` and attach it to the page in `website/build.mjs`.

A link of the form `web:playground/` or `web:guide/user/` refers to a website route. Other relative links are resolved from the source document.

## Playground

The deployed playground compiles `mdq` and `tmdq` to WASI WebAssembly. A Web Worker runs the engines against an in-memory filesystem. Documents are not uploaded to a server.

## Deployment

The workflow `.github/workflows/pages.yml` builds the website and publishes it to the `gh-pages` branch. In the repository settings, set **Pages → Build and deployment → Source** to **Deploy from a branch**, and select `gh-pages` and `/ (root)`.
