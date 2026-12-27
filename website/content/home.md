<!-- Copyright (C) 2026 Lenik <tmdcheck@bodz.net> -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# tmdspec

**TMD (Todo Markdown)** extends Markdown with tasks, metadata, and schedules. tmdspec provides the specifications, libraries, and tools for reading, querying, editing, and rendering these documents.

## A document you can read and query

```markdown
# Today
- [ ] Ship release #work @alice [ priority:: 1 ] [ due:: 2026-12-30 ] ^ship
  - [x] Write release notes
  - [ ] Run tests @bob
```

```sh
tmdq echo from today.tmd where open order by priority
mdq select text from today.tmd where header
```

## Specifications

| Document | Description |
| --- | --- |
| [TMD specification](../../doc/SPEC.md) | Tasks, metadata, schedules, and document structure |
| [Markdown specification](../../doc/markdown.md) | The Markdown syntax on which TMD is built |
| [mdq specification](../../doc/mdq.md) | Querying Markdown abstract syntax trees |
| [tmdq specification](../../doc/tmdq.md) | Querying and editing tasks |

## Packages and integrations

| Package | Description |
| --- | --- |
| [tmdspec](../../README.md) | TypeScript parser, editor, linter, and SDK |
| [tmd-webview](../../packages/tmd-webview/README.md) | Extensible renderer for browsers and Node.js |
| [tmd-playground](../../playground/README.md) | Interactive playground for mdq and tmdq |
| [tmd-language](../../editors/vscode/README.md) | Visual Studio Code extension |
| [tmd-core](../../crates/tmd-core/README.md) | Rust SDK |
| [tmdquery](../../desktop/README.md) | Desktop application for queries |

## Project

Browse the source on [GitHub](https://github.com/lenik/tmdspec), get binaries and packages from [Downloads](web:downloads/), or [report an issue](https://github.com/lenik/tmdspec/issues).
