# tmdspec

TypeScript parser, AST, and SDK for TMD (Todo Markdown) documents. The package runs in Node.js and browsers and is used by TMDCheck.

- [TMD Document Specification](doc/SPEC.md)
- [Markdown Specification](doc/markdown.md)

## Installation

```sh
npm install --registry=https://registry.npmmirror.com
npm run build
```

To use the package from another local project, install it with `npm install ../tmdspec`.

## Usage

```ts
import { apply, parse, parseDocAst, query, renderHtml, serialize } from "tmdspec";

const doc = parse("# Today\n- [ ] Ship release #work [ priority:: 1 ] ^ship\n");
const tasks = query(doc, { state: "open", tag: "work" });

apply(doc, { op: "set-state", target: tasks[0].ref, state: "done" });

const ast = parseDocAst(doc.source);
const source = serialize(doc); // preserves untouched text and line endings
const html = renderHtml(doc, "Today");
```

## API

- `parse(source)` returns a document with `blocks` and `tasks`. Line numbers are 1-based. It throws `TmdSyntaxError` when the document contains syntax errors. Use `parse(source, { strict: false })` to recover an invalid document for editing.
- `lint(source)` returns errors and warnings with line and column positions.
- `fix(source)` applies safe corrections for removed aliases and returns the corrected source.
- `complete(source, line, column)` returns context-sensitive completions.
- `parseDocAst(source)` returns the document blocks, headings, and outline.
- `query(doc, filter)` filters by `state`, `tag`, `priority`, `assignee`, `search`, or `id`.
- `apply(doc, edit)` supports `set-state`, `toggle`, `cycle`, `delete`, and `insert-before`. An array of edits is applied transactionally.
- `serialize(doc)` returns the source without normalizing it.
- `renderHtml(doc, title)` produces standalone HTML with escaped content.

Individual modules are available as subpath exports, such as `tmdspec/doc-ast`, `tmdspec/task-syntax`, `tmdspec/task-ext`, `tmdspec/schedule`, `tmdspec/math-diagram`, and `tmdspec/crypto-blocks`.

The default package exports are compiled JavaScript with type declarations. Bundlers can use the `source` export condition to consume the TypeScript sources directly.

## Command-line linting

```sh
npm link
tmdspec lint .
tmdspec lint tasks.tmd docs/
tmdspec lint --format json tasks.tmd
tmdspec lint --fix tasks.tmd
cat tasks.tmd | tmdspec lint --stdin
```

`tmdlint` is an equivalent command that accepts the same lint options directly. Directories are searched recursively for `.tmd` files. Use `--warnings-as-errors` to fail on warnings, `--quiet` to show only errors, or `--disable <codes>` to suppress diagnostic codes.

Exit status is 0 for success, 1 for lint errors, and 2 for usage or input/output errors.

## Editor support

Each editor directory contains installation instructions:

- [Visual Studio Code](editors/vscode/README.md)
- [Eclipse](editors/eclipse/README.md)
- [IntelliJ IDEA](editors/intellij/README.md)
- [Vim and Neovim](editors/vim/README.md)
- [Kate](editors/kate/README.md)

## Development

```sh
npm run build   # compile to dist/
npm run check   # type-check
npm test        # build and run tests
```

TMDCheck expects this project to be checked out as its sibling directory, `../tmdspec`. Its frontend reads the TypeScript sources directly, so frontend builds do not require a separate build of this package.

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE).
