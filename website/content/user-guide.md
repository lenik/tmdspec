<!-- Copyright (C) 2026 Lenik <tmdcheck@bodz.net> -->
<!-- SPDX-License-Identifier: AGPL-3.0-or-later -->

# User guide

TMD (Todo Markdown) stores tasks in plain-text Markdown documents. This guide explains how to write a task document, query it, edit it, and check it for errors.

<!-- web:start -->
> **Try it now:** open the [online playground](web:playground/) to edit sample documents and run queries directly in your browser. Uploaded files are processed locally in the browser.
<!-- web:end -->
<!-- source:start -->
> Open the [playground guide](../../playground/README.md) to try these examples with sample documents.
<!-- source:end -->

## Install the tools

Download release packages from [GitHub Releases](https://github.com/lenik/tmdspec/releases). To build the command-line tools from source, install Rust 1.85 or later and run:

```sh
git clone https://github.com/lenik/tmdspec.git
cd tmdspec
cargo install --path crates/mdq
cargo install --path crates/tmdq
```

| Tool | Purpose |
| --- | --- |
| `mdq` | Query headings, lists, links, and other elements of Markdown documents |
| `tmdq` | Query, edit, lint, and export tasks |
| `tmdquery` | Run queries and edit results in a desktop application |
| `tmdspec lint` | Check TMD documents for syntax errors |

The former command-line tools `mdquery` and `tmdquery` are now named `mdq` and `tmdq`. The `tmdquery` name now refers to the [desktop application](../../desktop/README.md).

## Write a document

Create a UTF-8 file named `project.tmd`:

```markdown
# Project release #release

## Development

- [ ] Prepare the release @alice #work [ priority:: 1 ] [ due:: 2026-12-30 ] ^prepare
  - [x] Write the release notes @alice ^notes
  - [ ] Run the tests @bob #work [ priority:: 2 ] ^tests
- [ ] Review progress @alice [ repeat:: every mon 10:00 ] ^review

## Notes

The release checklist is in the [project guide](guide.md).
```

- `[ ]` is an open task, `[x]` is done, `[-]` is closed, and `[/]` is cancelled.
- Words beginning with `#` are tags. Words beginning with `@` identify assignees.
- Indent subtasks by two spaces under their parent.
- Put metadata after the task text. Priority ranges from 1 (highest) to 5 (lowest).
- A trailing `^identifier` gives the task a stable identifier that is unique within the document.

TMD extends Markdown, so you can include paragraphs, tables, links, and code. See the [TMD specification](../../doc/SPEC.md) for all fields and the [Markdown specification](../../doc/markdown.md) for the underlying syntax.

## Query tasks

```sh
tmdq echo from project.tmd where open
tmdq echo from project.tmd where @alice and open order by priority
tmdq echo from project.tmd where %work limit 5
tmdq count from project.tmd where done
tmdq tree from project.tmd
tmdq agenda days 7
tmdq grep "release" from project.tmd
```

Pass each part of a query as a separate argument. Quote or escape characters that your shell interprets, such as `*`, `<`, and `>`. Use `%work` or `'#work'` for a tag. In the playground, enter the query without shell quoting.

Use `describe` before a query to see its estimated cost:

```sh
tmdq describe echo from project.tmd where open
```

The complete language is defined in the [tmdq specification](../../doc/tmdq.md).

## Query Markdown

```sh
mdq select text from project.tmd where header
mdq select text, url from project.tmd where link
mdq echo from ./docs where header level == 2
```

`echo` returns the original Markdown of matching nodes. `select` returns the fields you name. See the [mdq specification](../../doc/mdq.md).

## Edit tasks

Preview an edit with `--dry-run`, then run it again without that option to save the change:

```sh
tmdq --dry-run check from project.tmd where ^tests
tmdq check from project.tmd where ^tests
tmdq add "Publish the package" from project.tmd
tmdq --multiple check from project.tmd where @alice and open
tmdq undo
```

An editing command stops if it matches more than one task, unless you specify `--multiple`. Use `tmdq help <action>` to list the options for a command. More details are available in the [tmdq command reference](../../crates/tmdq/README.md).

## Search several directories

```sh
tmdq -C ~/projects/site echo where open
tmdq -I ~/notes echo where open
tmdq paths
```

`-C` selects the project directory, and `-I` adds a search directory. You can also set `TMDPATH` or list default directories in `~/.config/tmdcheck/search.dirs`. `tmdq` maintains a SQLite index automatically; add `--no-index` to run without the persistent index.

## Check and export documents

```sh
npm link
tmdspec lint project.tmd
tmdspec lint --format json .
tmdq lint from project.tmd
tmdq export --format html from project.tmd > project.html
tmdq export --format json from project.tmd > project.json
```

The `tmdspec` linter exits with status 0 on success, 1 when it finds errors, and 2 for usage or input/output errors. `tmdq` can export Markdown, HTML, PDF, JSON, CSV, and iCalendar.

## Use the desktop application and editors

Add `--gui` to a query to display its results in the desktop application:

```sh
tmdq --gui echo from project.tmd where open
mdq --gui select text from project.tmd where header
```

For editing documents directly, install support for [Visual Studio Code](../../editors/vscode/README.md), [Eclipse](../../editors/eclipse/README.md), [IntelliJ IDEA](../../editors/intellij/README.md), [Vim and Neovim](../../editors/vim/README.md), or [Kate](../../editors/kate/README.md).

## Private tasks

TMD supports private and encrypted tasks. Read [Private and encrypted tasks](../../doc/SPEC.md#9-private-and-encrypted-tasks) before storing sensitive information, because private and encrypted tasks provide different kinds of protection.
