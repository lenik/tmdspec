# tmdquery command-line utility

`tmdquery` queries, edits, converts, exports, and lints TMD documents using the [Rust SDK](../tmd-core/README.md), and provides an agenda of upcoming tasks.

```text
tmdquery <action> [action arguments] [from <source> ...] [where <condition> ...] [order by <field> ...] [limit <n>]
```

The [tmdquery specification](../../doc/tmdquery.md) defines the complete syntax. `tmdquery` is a variant of [mdquery](../../doc/mdquery.md), which queries all Markdown AST nodes.

```bash
cargo build --release -p tmdquery
cargo install --path crates/tmdquery
```

Meson builds and installs `mdquery` and `tmdquery` when configured with `-Dtmdquery=true`.

## Queries

Pass each part of a query as a separate command-line argument. Quote or escape only the arguments that the shell interprets specially.

| Source | Selects |
| --- | --- |
| No `from`, or `from search_dirs` | All documents in the default search directories |
| `from notes.tmd`, `from ./docs` | A document or directory |
| `from %project1` or `from '#project1'` | Nodes tagged `project1` and all their descendants |
| `from a.tmd, b.tmd` | The union of several sources |

Conditions include `'#work'`, `@alice`, `^launch-task`, `open`, `done`, `private`, `overdue`, and comparisons such as `due within 3d` or `priority == 1`. Combine conditions with `and`, `or`, and `not`; `and` can be omitted between adjacent conditions. `echo` and `select` also support `[left|right|full] join`.

## Actions

| Action | Purpose |
| --- | --- |
| `echo`, `select \*` | Write complete original tasks |
| `select <field>, ...` | Write selected fields as TMD tasks; start with `ROWNUM` for a numbered list |
| `agenda [days <n>]` | Write overdue tasks and tasks due within the given number of days (default 7) |
| `describe <action> ...` | Estimate the cost of a query without executing it; add `--json` for JSON output |
| `tree` | Show documents, headings, and tasks as a numbered tree |
| `grep PATTERN` | Search document lines |
| `count` | Count matching tasks |
| `check [STATE]`, `toggle` | Change task state to `open`, `done`, `closed`, or `cancelled`, or toggle between open and done |
| `add TEXT` | Add a task to a document or under a selected task |
| `remove`, `rename`, `note` | Remove tasks, rename them, or append notes |
| `set FIELD=VALUE`, `tag`, `untag`, `assign` | Change metadata, tags, and assignees |
| `move`, `copy`, `sort`, `archive` | Reorganize tasks within and between documents |
| `edit` | Open selected documents in an editor |
| `export --format FORMAT` | Export to Markdown, HTML, PDF, JSON, CSV, or iCalendar |
| `convert FILE --to FORMAT` | Convert between TMD, ChronoArchive (`.car`), and Parlang (`.par`) |
| `new PATH` | Create a document |
| `lint` | Check for duplicate IDs and inconsistent tasks |
| `index`, `paths` | Inspect the index and search paths |
| `undo` | Undo the most recent CLI edit |
| `completion`, `help` | Print completion scripts for bash, zsh, or fish, or show help |

Run `tmdquery help <action>` for the options of an action.

## Examples

```bash
tmdquery echo
tmdquery select title, due where @alice and private and due within 3d
tmdquery select state, "'Task: '", title from '#project1' where done
tmdquery agenda days 7

tmdquery check from ./project1.tmd where ^launch-task
tmdquery --multiple check cancelled from '#project1' where open
tmdquery add "new task" --due tomorrow from ./doc1.tmd

tmdquery --dry-run remove from ./doc1.tmd where ^launch-task
tmdquery move --to ./other.tmd from ./doc1.tmd where ^launch-task
tmdquery undo
```

Adding a task to a document inserts a root task after the document's last task. Adding a task with a `where` condition creates a subtask under the selected task.

An editing command fails when more than one target matches. Use `--multiple` to edit several targets. `--dry-run` shows the changes without writing them.

## Search paths and index

`tmdquery` combines the current project directory, the default search directories, the directories in `TMDPATH`, and any directories added with `--path DIR`. If none of these is available, it searches the current directory.

Set default search directories under **Preferences → General**, or write one directory per line to `~/.config/tmdcheck/search.dirs` (or `$XDG_CONFIG_HOME/tmdcheck/search.dirs`). Paths may begin with `~/`. Blank lines and lines beginning with `#` are ignored. `TMDPATH` is a list of directories separated by colons on Linux and macOS. A project is detected from `.tmdcheck` or `.git`; `-C DIR` selects a project directory explicitly.

The SQLite index defaults to `~/.cache/tmdcheck/index-<hash>.db`, or the corresponding directory under `XDG_CACHE_HOME`. The hash identifies the normalized current directory, project directory, and search paths, independent of their order. Override the location with `--index-db DB` or `TMD_INDEX_DB`.

Every command synchronizes the index automatically. Directory modification times determine whether a directory must be listed again, and file metadata determines whether a document must be read again. `tmdquery index --status` shows the result of the synchronization, and `tmdquery index --rebuild` rebuilds the index.
