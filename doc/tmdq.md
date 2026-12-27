# tmdq Specification

**Status:** Draft.

`tmdq` queries and edits tasks in [TMD documents](SPEC.md). It is a variant of [mdq](mdq.md): it uses the same command-line syntax, sources, conditions, and joins, and returns only task nodes. Its query output is TMD.

## 1. Scope

- tmdspec provides the `mdq` and `tmdq` crates and executables. `tmdq` builds on `mdq` and `tmd-core`.
- `tmdq` provides task queries, agenda, and basic editing, conversion, export, linting, and undo.
- TMDCheck depends on these crates. Its `tmd` command adds `trends`, `stats`, `tags`, `assignees`, and `print`.
- The syntax in this document replaces the previous `<filters> <command> <arguments>` syntax. The previous filter forms, such as `tmdq '#work' ls`, are errors in `tmdq`.

## 2. Command line

```text
tmdq <action> [action arguments] [from <source> ...] [where <condition> ...] [group by <field> ... [having <condition> ...]] [order by <field> ...] [limit <n>] [offset <n>]
```

The query is passed as separate command-line arguments:

```sh
tmdq select title from search_dirs where @user and private and due within 3d
tmdq echo from '#project1' where @alice due within 3d
```

Only individual arguments with special meaning to the shell need quoting or escaping. See [mdq](mdq.md#1-command-line).

In sources, conditions, and the arguments of `tag` and `untag`, `%tag` is equivalent to `'#tag'` and does not need shell quoting:

```sh
tmdq echo from %project1 where %work
tmdq tag %urgent from notes.tmd where ^prepare
```

## 3. Reading tasks

| Action | Output |
| --- | --- |
| `echo` | The complete original task, including its state, metadata, identifier, and nested content. |
| `select *` | Same as `echo`. |
| `select <field>, <field>, ...` | A new TMD task containing the selected fields. |
| `agenda [days <n>]` | Open tasks that are overdue or due within `n` days. The default is 7 days. |
| `describe <action> ...` | Estimate the cost of a query or editing action without executing it. See [mdq Section 10](mdq.md#10-cost-analysis). |

`tmdq` traverses the same AST as `mdq` and discards every node that is not a task. Each task, including each nested task, is evaluated independently.

### 3.1 TMD output

Given:

```markdown
- [x] Prepare release #work @alice [ priority:: 1 ] [ due:: 2026-12-30 ] ^prepare
```

| Query | Output |
| --- | --- |
| `tmdq echo` | `- [x] Prepare release #work @alice [ priority:: 1 ] [ due:: 2026-12-30 ] ^prepare` |
| `tmdq select \*` | Same as `echo`. |
| `tmdq select title, due` | `- [ ] Prepare release #work @alice [ due:: 2026-12-30 ]` |
| `tmdq select due, title` | `- [ ] Prepare release #work @alice [ due:: 2026-12-30 ]` |
| `tmdq select state, "'hi '", title` | `- [x] hi Prepare release #work @alice` |

Projected output follows these rules:

1. Every result is a TMD task list item.
2. If `state` is selected, the checkbox reflects the original task state. `state` is not repeated in the task body. Otherwise the checkbox is `[ ]`.
3. `a`, `title`, `text`, and literals form the task text. Adjacent fields are separated by a space; literals are inserted as written.
4. Selected metadata fields are written after the task text in canonical TMD form, such as `[ due:: 2026-12-30 ]`, regardless of where they appear in the projection.
5. A selected `id` is written as the trailing `^id`.
6. A missing metadata field is omitted.
7. If the projection begins with `ROWNUM`, the output is a numbered task list starting at 1.

`agenda` writes complete original tasks, ordered by effective deadline and then by priority.

## 4. Sources

```sh
tmdq echo
tmdq echo from search_dirs
tmdq echo from '#project1'
tmdq echo from notes.tmd, archive
```

- Without `from`, or with `from search_dirs`, `tmdq` searches all TMD documents in the default search directories. Directory searches include `.tmd`, `.md`, and `.markdown` files, because TMD content may be stored in Markdown files.
- `from '#project1'` finds documents containing `#project1`. Each tagged heading, task, or other node starts a search scope that includes that node and all its descendants.
- A file or directory path restricts the search to that path.

Joins and aliases follow [mdq Section 6](mdq.md#6-joins-and-aliases). Each joined source contains only tasks:

```sh
tmdq select title a, title b from team.tmd a left join archive.tmd b on id a == id b
```

## 5. Fields and conditions

`tmdq` supports all node predicates and fields defined by `mdq`, plus the following task fields.

| Field | Value |
| --- | --- |
| `title` | Task text after the checkbox, without metadata, presentation attributes, or identifier. |
| `state` | `open`, `done`, `closed`, or `cancelled`. |
| `id` | Task identifier without `^`. |
| `priority` | 1 (highest) to 5 (lowest). |
| `tags` | Tags on the task and its ancestor headings. |
| `assignee` | Assignees on the task and its ancestor headings. |
| `private` | True if the task or an ancestor task is private. |
| `created`, `started`, `scheduled`, `due`, `completion`, `cancelled` | Corresponding lifecycle date. |
| `deadline` | Effective deadline: `due`, otherwise `scheduled`, otherwise the deadline derived from recurrence. |
| `repeat` | Recurrence rule. |
| `outline` | Dotted outline number. |
| `meta.KEY` | Custom metadata field. |

Additional predicates:

| Predicate | Meaning |
| --- | --- |
| `#tag` | The task has the tag, directly or through an ancestor heading. |
| `@user` | The task is assigned to the user, directly or through an ancestor heading. |
| `^id` | The task has the given identifier. |
| `open`, `done`, `closed`, `cancelled` | The task has that state. |
| `overdue` | The task is open and its effective deadline is before today. |

`cancelled` is both a lifecycle date field and a state predicate. Used alone, it tests the cancelled state. Followed by a comparison operator, it refers to the cancellation date.

```sh
tmdq select title, due where @alice private due within 3d
tmdq echo where '(' '#work' or '#home' ')' not done
tmdq select title, priority where h1_index '>' 3
tmdq echo where priority '<=' 2 due == tomorrow
```

More examples:

```sh
tmdq select rank priority, ellipsis 30 title, priority where open order by priority
tmdq select title, parent where parent is not null
tmdq select title, default "'Unassigned'" assignee where assignee is null
tmdq select distinct assignee where open
tmdq select assignee, total where open group by assignee having total '>=' 2 order by total desc
tmdq select title where priority in 1, 2 and title starts Review
```

`due within 3d` matches due dates from today through the third following day, inclusive. A task without a due date does not match.

## 6. Editing tasks

Editing actions use the same `<action> [arguments] [from ...] [where ...]` structure.

| Action | Meaning |
| --- | --- |
| `check [STATE]` | Set the task state. The default is `done`. |
| `toggle` | Toggle between open and done. |
| `add TEXT` | Add a task to the selected document or under the selected task. |
| `remove` | Remove selected tasks and their descendants. |
| `rename TEXT` | Replace the task title. |
| `set FIELD=VALUE ...` | Set metadata. `FIELD=none` clears the field. |
| `tag TAG ...` | Add tags. |
| `untag TAG ...` | Remove tags. |
| `assign USER ...` | Add assignees. |
| `note TEXT` | Append a note. |
| `move --to PATH` | Move selected tasks to another document. |
| `copy --to PATH` | Copy selected tasks to another document. |
| `sort [FIELD]` | Sort sibling tasks in the document. |
| `archive --to PATH` | Move finished tasks to an archive document. |
| `edit` | Open selected tasks in an editor. |

```sh
tmdq check from notes.tmd where ^prepare
tmdq set priority=1 due=tomorrow from notes.tmd where ^prepare
tmdq add 'Write tests' from notes.tmd where ^prepare
tmdq --multiple remove from '#project1' where cancelled
tmdq undo
```

- An editing action that targets existing tasks MUST have a `where` condition or a restricted `from` source, unless `--multiple` is given.
- If an edit selects more than one task, it fails unless `--multiple` is given.
- The `sort` action changes the order of sibling tasks stored in the document. Use the `order by` clause to change only the order of query results.
- `sort` without a `where` condition treats each selected document as one target.
- `add` without a `where` condition adds the task to the selected document, or under the heading or task selected by a tag source.
- `--dry-run` shows proposed changes without writing documents.
- Editing actions do not accept joins.
- The engine determines all targets before writing. Each successful edit can be reversed with `tmdq undo`.

## 7. Other actions

| Action | Meaning |
| --- | --- |
| `tree` | Write documents as nested TMD task lists, without numbering. Each heading becomes a parent task. Its state is the common state of its displayed descendant tasks, or open if those states differ or there are no tasks. Unfiltered trees include headings without tasks. Previews can display numbering separately. The source document remains unchanged. |
| `grep PATTERN` | Search document lines. |
| `count` | Count matching tasks. |
| `export --format FORMAT` | Export matching tasks to Markdown, HTML, PDF, JSON, CSV, or iCalendar. |
| `convert FILE --to FORMAT` | Convert a document between TMD, ChronoArchive, and Parlang. |
| `new PATH` | Create a document. |
| `lint` | Check documents for errors. `--fix` applies safe fixes. |
| `undo` | Undo the most recent edit. |
| `index`, `paths` | Inspect the index and search paths. |
| `completion SHELL`, `help` | Print shell completions or help. |

`tree`, `grep`, `count`, `export`, and `lint` accept the same `from` and `where` clauses.

## 8. Options and errors

`tmdq` accepts the options of `mdq`, including `-I DIR` for additional search directories and `--gui` to show results in the [tmdquery desktop application](../desktop/README.md), and the following:

| Option | Meaning |
| --- | --- |
| `--multiple` | Allow an edit affecting multiple tasks. |
| `--dry-run` | Show proposed edits without writing. |
| `--index-db DB` | Use the specified SQLite index. |
| `--no-index` | Use a temporary in-memory index. |
| `--json` | Write machine-readable JSON instead of TMD. |
| `--quiet` | Suppress messages about successful edits. |

Exit status is 0 for success, 1 for an execution error, and 2 for invalid syntax. The query is parsed completely before documents are read or changed.

## 9. Fragments and updates

`tmdq` supports the [fragments](mdq.md#11-fragments), [document locators](mdq.md#12-locating-documents), [into clause](mdq.md#13-writing-results-into-a-document), and [subqueries](mdq.md#14-subqueries) defined by `mdq`. It uses `tmdlocate` to locate documents.

```sh
tmdq select '{Italic *{a}*}' from notes.tmd
tmdq update 'title={Italic *{title}*}' priority=2 from notes.tmd where ^prepare
tmdq update '{Task {title}, level {level}}' from notes.tmd where ^prepare
tmdq update 'note={Contains {count} subtasks}' from notes.tmd where ^prepare
```

`update` evaluates every assignment against the original task before changing it. A fragment given by itself replaces the title. Assignments can change `title`, `state`, `tags`, `assignee`, and metadata fields; `note` appends a note. Setting a metadata field to `none` clears it. Editing several tasks requires `--multiple`.

`rename`, `note`, and `add` accept a single fragment as their text. `set` accepts fragments as metadata values. For example:

```sh
tmdq rename '{Review: {title}}' from notes.tmd where ^prepare
tmdq set 'priority={priority}' from notes.tmd where ^prepare
```

## 10. Copying selected tasks into documents

```sh
tmdq select tsk into 'locate(%roadmap)' from doc1.tmd tsk where tsk not in '(select a from locate(%roadmap))'
```

Selecting whole tasks copies each task with its state, metadata, and descendants. Identifiers are preserved unless the destination already contains one of them, in which case the copied block's identifiers are removed. Other projections create new tasks.

`copy`, `move`, and `archive` also accept `into <destination>`. Writes support `--dry-run` and can be reversed with `tmdq undo`.
