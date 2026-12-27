<!-- Copyright (C) 2026 Lenik <tmdcheck@bodz.net> -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# tmdspec

**TMD（Todo Markdown）** 在 Markdown 的基础上增加了任务、元数据和日程。tmdspec 提供用于读取、查询、编辑和渲染此类文档的规范、程序库和工具。

## 可读、可查询的文档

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

## 规范

| 文档 | 说明 |
| --- | --- |
| [TMD 规范](../../doc/SPEC.md) | 任务、元数据、日程和文档结构 |
| [Markdown 规范](../../doc/markdown.md) | TMD 所基于的 Markdown 语法 |
| [mdq 规范](../../doc/mdq.md) | 查询 Markdown 抽象语法树 |
| [tmdq 规范](../../doc/tmdq.md) | 查询和编辑任务 |

## 软件包与集成

| 软件包 | 说明 |
| --- | --- |
| [tmdspec](../../README.md) | TypeScript 解析器、编辑器、检查工具和 SDK |
| [tmd-webview](../../packages/tmd-webview/README.md) | 适用于浏览器和 Node.js 的可扩展渲染器 |
| [tmd-playground](../../playground/README.md) | mdq 和 tmdq 交互式演练场 |
| [tmd-language](../../editors/vscode/README.md) | Visual Studio Code 扩展 |
| [tmd-core](../../crates/tmd-core/README.md) | Rust SDK |
| [tmdquery](../../desktop/README.md) | 用于运行查询的桌面应用 |

## 项目

在 [GitHub](https://github.com/lenik/tmdspec) 上浏览源代码，从[下载页面](web:downloads/)获取二进制文件和软件包，或[报告问题](https://github.com/lenik/tmdspec/issues)。
