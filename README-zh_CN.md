# tmdspec

用于 TMD（Todo Markdown）文档的 TypeScript 解析器、抽象语法树（AST）和 SDK。此软件包可在 Node.js 和浏览器中运行，并被 TMDCheck 使用。

- [TMD 文档规范](doc/SPEC.md)
- [Markdown 规范](doc/markdown.md)

## 安装

```sh
npm install --registry=https://registry.npmmirror.com
npm run build
```

要在另一个本地项目中使用此软件包，请运行 `npm install ../tmdspec` 进行安装。

每个 [GitHub 发布版本](https://github.com/lenik/tmdspec/releases)都附带 `tmdspec` 和 `tmd-webview` 的 npm 软件包。将 `VERSION` 替换为发布版本号后，运行 `npm install https://github.com/lenik/tmdspec/releases/download/vVERSION/tmdspec-VERSION.tgz` 即可安装。

运行 `npm run setup` 可一并安装 `tmdspec`、`tmd-webview` 和查询演练场的依赖。

## 使用方法

```ts
import { apply, parse, parseDocAst, query, renderHtml, serialize } from "tmdspec";

const doc = parse("# Today\n- [ ] Ship release #work [ priority:: 1 ] ^ship\n");
const tasks = query(doc, { state: "open", tag: "work" });

apply(doc, { op: "set-state", target: tasks[0].ref, state: "done" });

const ast = parseDocAst(doc.source);
const source = serialize(doc); // 保留未修改的文本和换行符
const html = renderHtml(doc, "Today");
```

## API

- `parse(source)` 返回包含 `blocks` 和 `tasks` 的文档。行号从 1 开始。文档包含语法错误时会抛出 `TmdSyntaxError`。使用 `parse(source, { strict: false })` 可以恢复无效文档以供编辑。
- `lint(source)` 返回错误和警告，并附带行和列的位置。
- `fix(source)` 针对已移除的别名应用安全修正，并返回修正后的源代码。
- `complete(source, line, column)` 返回与上下文相关的补全项。
- `parseDocAst(source)` 返回文档的块、标题和大纲。
- `query(doc, filter)` 按 `state`、`tag`、`priority`、`assignee`、`search` 或 `id` 进行筛选。
- `apply(doc, edit)` 支持 `set-state`、`toggle`、`cycle`、`delete` 和 `insert-before`。编辑操作数组会以事务方式应用。
- `serialize(doc)` 返回源代码，不对其进行规范化。
- `renderHtml(doc, title)` 生成独立的 HTML，并对内容进行转义。

各个模块可通过子路径导出使用，例如 `tmdspec/doc-ast`、`tmdspec/task-syntax`、`tmdspec/task-ext`、`tmdspec/schedule`、`tmdspec/math-diagram` 和 `tmdspec/crypto-blocks`。

软件包默认导出编译后的 JavaScript 及类型声明。打包工具可以使用 `source` 导出条件直接使用 TypeScript 源代码。

## 命令行检查

```sh
npm link
tmdspec lint .
tmdspec lint tasks.tmd docs/
tmdspec lint --format json tasks.tmd
tmdspec lint --fix tasks.tmd
cat tasks.tmd | tmdspec lint --stdin
```

`tmdlint` 是一个等效命令，可直接接受相同的检查选项。程序会递归搜索目录中的 `.tmd` 文件。使用 `--warnings-as-errors` 可在出现警告时使检查失败，使用 `--quiet` 可仅显示错误，使用 `--disable <codes>` 可屏蔽指定的诊断代码。

退出状态为 0 表示成功，1 表示存在检查错误，2 表示用法错误或输入/输出错误。

## Rust SDK 和文件工具

- [tmd-core](crates/tmd-core/README.md) 是用于读取、查询、编辑和渲染 TMD 文档的 Rust SDK。
- [mdq](doc/mdq.md) 用于查询 Markdown 文档的抽象语法树。
- [tmdq](crates/tmdq/README-zh_CN.md) 是提供基本读取、搜索、编辑、转换、导出和检查功能的命令行工具。

```sh
cargo build --release --workspace
cargo test --workspace
cargo install --path crates/mdq
cargo install --path crates/tmdq
```

TMDCheck 依赖这些 crate，其 `tmd` 命令增加了统计、趋势和打印功能。

## 查询桌面应用

在 `mdq` 或 `tmdq` 命令中添加 `--gui`，可在 [tmdquery 桌面应用](desktop/README.md)中显示结果。`mdquery` 启动该应用的简化版，只能以只读方式查询 Markdown。使用 `-I DIR` 添加搜索目录。

## 查询演练场

```sh
node scripts/install-deps.mjs tmd-webview playground
npm --prefix playground run build
cargo build --workspace
npm run playground
```

打开 `http://127.0.0.1:4173/`，即可在浏览器中编辑演示文档并运行 mdq 和 tmdq 查询。参见[查询演练场指南](playground/README.md)。演练场使用 [tmd-webview](packages/tmd-webview/README.md) 渲染文档，TMDCheck 也使用这个可扩展的渲染器。

## 编辑器支持

每个编辑器目录都包含安装说明：

- [Visual Studio Code](editors/vscode/README.md)
- [Eclipse](editors/eclipse/README.md)
- [IntelliJ IDEA](editors/intellij/README.md)
- [Vim 和 Neovim](editors/vim/README.md)
- [Kate](editors/kate/README.md)

## 开发

```sh
npm run build   # 编译到 dist/
npm run check   # 类型检查
npm test        # 构建并运行测试
```

TMDCheck 要求将本项目检出为其同级目录 `../tmdspec`。其前端直接读取 TypeScript 源代码，因此构建前端时无需单独构建此软件包。

## 许可证

AGPL-3.0-or-later。参见 [LICENSE](LICENSE)。
