<!-- Copyright (C) 2026 Lenik <tmdcheck@bodz.net> -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# Developer guide

This guide describes the repository, how to build and test it, and how to use its libraries.

## Set up the repository

The JavaScript packages require Node.js 18 or later. The Rust crates require Rust 1.85 or later.

```sh
git clone https://github.com/lenik/tmdspec.git
cd tmdspec
npm install --registry=https://registry.npmmirror.com
npm --prefix packages/tmd-webview install --registry=https://registry.npmmirror.com
npm --prefix playground install --registry=https://registry.npmmirror.com
npm run build
npm run build:webview
npm run build:playground
cargo build --workspace
```

## Repository layout

| Path | Contents |
| --- | --- |
| `src/` | TypeScript parser, document AST, task syntax, editing, linting, completion, and rendering |
| `bin/` | `tmdspec` command-line entry points |
| `doc/` | Specifications for TMD, Markdown, mdq, and tmdq |
| `crates/tmd-core/` | Rust SDK for TMD documents |
| `crates/mdq/` | Markdown query engine and `mdq` command |
| `crates/tmdq/` | Task query and editing command, built on `mdq` and `tmd-core` |
| `packages/tmd-webview/` | Extensible renderer for Node.js and browsers |
| `playground/` | React playground, local Node.js server, and browser WebAssembly runtime |
| `desktop/` | `tmdquery` desktop application built with Tauri |
| `editors/` | Editor integrations |
| `website/` | Documentation website generator and web-specific content |

## Use the TypeScript SDK

```ts
import { apply, parse, query, serialize } from "tmdspec";

const doc = parse("# Today\n- [ ] Ship release #work ^ship\n", { strict: false });

for (const task of query(doc, { state: "open" })) {
  console.log(task.line, task.id, task.text);
}

apply(doc, { op: "set-state", target: { id: "ship" }, state: "done" });
const source = serialize(doc);
```

Tasks are identified by `{ id }` or by a one-based `{ line }`. Prefer identifiers when a document may change between reading and editing. An array passed to `apply` is applied as a transaction. Serialization preserves untouched text and line endings.

Bundlers can use the `source` export condition to read the TypeScript sources directly. Other consumers use the compiled JavaScript and declarations in `dist/`. See the [TypeScript API reference](api.md) for the exported declarations of each module.

## Use the Rust SDK

Add a path dependency on `crates/tmd-core`. The [Rust SDK guide](../../crates/tmd-core/README.md) shows how to parse, query, edit, and render documents. Generate the Rust API documentation with:

```sh
cargo doc --workspace --no-deps --open
```

`mdq` exposes its parser and query engine through `crates/mdq/src/lib.rs`. `tmdq` exposes `main` and `main_with_extension`, which allow another application to add commands.

## Render documents

Use [tmd-webview](../../packages/tmd-webview/README.md) to render Markdown and TMD as HTML or to mount an interactive preview. Renderer extensions can register hooks for tasks, code blocks, and the resulting HTML. Escape untrusted text in any HTML returned by an extension.

## Change the format or query language

1. Update the relevant specification in `doc/`.
2. Update the TypeScript and Rust implementations affected by the change.
3. Add tests for valid input, invalid input, and preservation of the source text.
4. Update the command-line, playground, and editor integrations if the change affects their behavior.

The [TMD specification](../../doc/SPEC.md) is the reference for document syntax. Its Appendix C describes differences among implementations.

## Run tests

```sh
npm test
npm run check
cargo test --workspace
npm --prefix packages/tmd-webview test
npm --prefix playground test
```

The playground tests run queries with the native `mdq` and `tmdq` executables. Set `TMDSPEC_MDQ` and `TMDSPEC_TMDQ` to select specific executables.

## Build the website

```sh
rustup target add wasm32-wasip1
node website/build.mjs
node website/serve.mjs
```

The website is written to `website/dist/`. The local server serves it at `http://127.0.0.1:4174/tmdspec/`. See the [website README](../README.md) for conversion options and deployment details.

## License

The project is licensed under AGPL-3.0-or-later with the supplemental anti-AI terms in [LICENSE](../../LICENSE). Keep the copyright and SPDX headers when adding or changing source files.
