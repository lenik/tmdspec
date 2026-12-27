# mdq Specification

**Status:** Draft.

`mdq` is a command-line query language for [Markdown](markdown.md). It traverses the abstract syntax tree (AST) of each selected document, tests every node against a condition, and writes the matching nodes as Markdown. [tmdq](tmdq.md) uses the same language for tasks in TMD documents.

## 1. Command line

```text
mdq <action> [from <source> ...] [where <condition> ...] [group by <field> ... [having <condition> ...]] [order by <field> ...] [limit <n>] [offset <n>]
```

Each part of a query is a separate command-line argument. The query as a whole is not enclosed in quotes.

```sh
mdq echo from notes.md where header level == 2
mdq select text, level from ./docs where header
mdq select ROWNUM, "'hello, '", a, "' length is '", len from names.md where item
```

Quote or escape only the individual arguments that the shell itself interprets:

| Argument | Shell form | Reason |
| --- | --- | --- |
| `*` | `\*` | Prevent filename expansion. |
| `#project1` | `'#project1'` or `%project1` | `#` at the beginning of a word starts a shell comment. `%project1` is equivalent and can be written without quotes. |
| `<`, `>`, `(`, `)` | `'<'`, `'>'`, `'('`, `')'` | Prevent redirection and subshells. |
| `'hello'` | `"'hello'"` | Preserve the single quotes that mark a literal. |

Clauses MUST appear in the order shown above. Keywords and field names are lowercase, except `ROWNUM`. Each construct has one canonical spelling.

## 2. Actions

| Action | Result |
| --- | --- |
| `echo` | Copy each matching node exactly as it appears in its source document. |
| `select *` | Same as `echo`. |
| `select <field>, <field>, ...` | Write one Markdown list item per matching node, composed from the listed fields. |
| `select distinct <field>, ...` | Write each distinct combination of selected values once. |
| `describe <action> ...` | Estimate the cost of the following query without executing its joins. See [Cost analysis](#10-cost-analysis). |

Projection fields are separated by commas. A comma MAY be attached to the preceding field or written as a separate argument. Commas inside a literal do not separate fields.

## 3. Sources

```text
from <source> [<alias>] [ [left / right / full] join <source> [<alias>] [on <condition>] ] ...
```

| Source | Meaning |
| --- | --- |
| No `from` clause | Search the default search directories. |
| `search_dirs` | Search the default search directories explicitly. |
| A file path | Read that document. |
| A directory path | Read all supported documents in that directory and its subdirectories. |
| `#tag`, `%tag` | Find documents containing the tag, and search each tagged node and all of its descendants. Both spellings are equivalent. |

The default search directories are the current project, the directories in `~/.config/tmdcheck/search.dirs` (or `$XDG_CONFIG_HOME/tmdcheck/search.dirs`), `TMDPATH`, and any `-I` directories. If none exists, the current directory is used.

`mdq` discovers `.md`, `.markdown`, and `.tmd` files in directories. Hidden files and directories are skipped unless `--hidden` is given. An explicitly named file is read regardless of its extension.

Several sources separated by commas form a union. A node reached through more than one source is included once.

For `from '#project1'`:

- A tagged heading selects that heading and its entire section, including subsections.
- A tagged list item or task selects that item and its descendants.
- A tagged paragraph selects that paragraph and its inline descendants.
- A tag declared for the whole document in front matter selects the whole document.

Tags are matched case-insensitively.

## 4. AST traversal

`mdq` traverses every block and inline node in depth-first order, visiting a parent before its children. The document root itself is not returned. Headings define sections: the content following a heading belongs to that heading until the next heading of the same or a higher level.

### 4.1 Node predicates

| Predicate | Matches |
| --- | --- |
| `header` | ATX and setext headings. |
| `list` | Whole ordered and unordered lists, including lists of tasks. |
| `numbers` | Whole ordered lists. |
| `bullets` | Whole unordered lists, including unordered task lists. |
| `item` | Individual list items, including tasks. |
| `ordered` | Ordered lists and their individual items. Combine with `item` to select items of ordered lists. |
| `tasks` | Task list items. |
| `table` | Tables. |
| `paragraph` | Paragraphs. |
| `quote` | Block quotes. |
| `code` | Code blocks and inline code. |
| `italic` | Italic text. |
| `bold` | Bold text. |
| `underline` | Underlined text, written as `<u>...</u>`. |
| `strike` | Strikethrough text. |
| `link` | Links and autolinks. |
| `image` | Images. |
| `rule` | Thematic breaks. |

### 4.2 Node fields

| Field | Value |
| --- | --- |
| `a` | The current node of the first source, or the alias given to that source. In a composed projection, its flattened text. A list node represents the list of its direct items. |
| `type` | The node type name. |
| `text` | Flattened plain text of the node and its descendants, without Markdown markup. |
| `len` | Number of Unicode characters in `text`. |
| `count` | Number of direct items in a list, number of direct subitems of a list item or task, or number of direct children of another node. |
| `innersrc` | Original source inside the node's delimiters, analogous to `innerHTML`. |
| `outersrc` | Original source of the whole node, including its delimiters, analogous to `outerHTML`. |
| `level` | Heading level for a heading; nesting level for a list or list item, starting at 1; otherwise 0. |
| `header_level` | Level of the closest heading whose section contains the node. A heading is its own closest heading. 0 before the first heading. |
| `index` | Zero-based position among the node's siblings, including siblings at the document root. |
| `h1_index` … `h6_index` | Zero-based index, within the document, of the closest heading of that level whose section contains the node. `null` if there is none. |
| `file` | Path of the containing document. |
| `line` | One-based source line. |
| `url` | Destination of a link or image; otherwise `null`. |
| `parent` | Text of the nearest enclosing list item or task; otherwise `null`. |
| `section` | Text of the nearest enclosing heading; otherwise `null`. |

For example, given `### **Release** plan`, `outersrc` is `### **Release** plan`, `innersrc` is `**Release** plan`, and `text` is `Release plan`.

Every field and predicate can take a source alias after a space. Without an alias, it applies to the first source: `count` and `count a` are equivalent when the first source is `a`; `title b` reads the title from source `b`. The parenthesized form, such as `title(b)`, is also supported.

### 4.3 Computed functions

A computed function is written as the function name, followed by its parameters and an optional value. If the value is omitted, the function applies to the current node. The value can itself be a function, so functions can be combined: `ellipsis 30 upper title`.

| Function | Result |
| --- | --- |
| `ellipsis n [value]` | Shorten the value to at most `n` Unicode characters. |
| `ellipsis n separator [value]` | Join a list with the quoted `separator`, then shorten the result to at most `n` characters. The default separator is `', '`. |
| `len [value]`, `count [value]` | Length of a value or number of elements in a list, such as `count tags`. |
| `rank [field]` | Rank the matching rows by `field` in ascending order. Equal values share a rank, and the next rank skips the tied positions: 1, 2, 2, 4. |
| `dense_rank [field]` | Like `rank`, without skipping ranks after ties: 1, 2, 2, 3. |
| `upper [value]`, `lower [value]` | Convert the value to uppercase or lowercase. |
| `trim [value]` | Remove whitespace from both ends. |
| `first [value]`, `last [value]` | First or last element of a list, or first or last word of text. |
| `reverse [value]` | Reverse the elements of a list or the characters of text. |
| `words [value]` | Split text into a list of words. |
| `concat [separator] [value]` | Join the elements of a list with the quoted separator. The default is `', '`. |
| `default fallback [value]` | Return the quoted fallback, or an integer fallback, when the value is missing or empty. |

If a string or a joined list is longer than `n` characters, `ellipsis` retains the first `n - 1` characters and appends the Unicode character `…`. If `n` is 0, the result is empty.

In `tmdq`, applying `ellipsis`, `first`, `last`, `reverse`, or `concat` directly to a parent task uses its direct subtasks. Applying `ellipsis` to a task without subtasks shortens that task's text. Use `ellipsis 10 title` to shorten the title of any task.

Ranks are calculated after filtering, before `limit`. If the query orders by the ranked field in descending order, the rank also uses descending order. Missing values rank last. `rank` without an argument uses the fields in `order by`; if there is no `order by`, `tmdq` ranks by priority and `mdq` ranks in result order.

```sh
mdq select count, ellipsis 30 from guide.md where list count '>' 3
mdq select count, ellipsis 30 "' | '" from guide.md where list
mdq select ellipsis 20 upper text from guide.md where header
mdq select first, last from guide.md where numbers
tmdq select rank priority, title, priority order by rank priority
tmdq select title, default "'No date'" due where open
```

Functions can also be written with parentheses: `ellipsis(30)`, `ellipsis(30, ' | ')`, `ellipsis(title, 30)`, and `rank(priority)`.

## 5. Conditions

```sh
mdq echo where header level == 3
mdq echo where header_level == 3
```

A condition is a predicate, a comparison, or a combination of conditions.

| Form | Meaning |
| --- | --- |
| `header` | True when the node is a heading. |
| `field == value`, `field != value` | Equality and inequality. |
| `field < value`, `field <= value`, `field > value`, `field >= value` | Ordered comparison. |
| `field contains value` | Case-insensitive substring match. |
| `field starts value`, `field ends value` | Case-insensitive match of the beginning or end of the text. For a list, any element may match. |
| `field in value, value, ...` | The field equals one of the listed values. The values MAY be enclosed in parentheses. |
| `field between low and high` | The field is between `low` and `high`, inclusive. |
| `field not in ...`, `field not between ...` | Negate the membership or range condition. |
| `field is null`, `field is not null` | The field is missing or empty, or has a value. |
| `field within 3d` | A date from today through three days after today, inclusive. |
| `a and b` | Both conditions are true. |
| `a or b` | At least one condition is true. |
| `not a` | The condition is false. |
| `( a )` | Grouping. |

`and` MAY be omitted between two adjacent conditions when the boundary is unambiguous:

```sh
mdq echo where header level == 3
mdq echo where tasks header_level == 2
mdq echo where '(' header or table ')' not level == 1
```

The first query matches H3 headings. The second matches tasks located under an H2 heading. `header_level == 3` matches nodes under an H3, and does not match nodes whose closest heading is an H2 or H4.

Additional condition examples:

```sh
mdq select text where header level in 1, 2
mdq select text where link url starts https
tmdq select title where priority between 1 and 3 due is not null
```

A tag condition MAY be written as `#tag` or `%tag`.

`not` has the highest precedence, followed by explicit and implicit `and`, followed by `or`. Parentheses override this order.

The right-hand side of a comparison is:

- a literal if enclosed in single quotes;
- a number, a date (`YYYY-MM-DD`), `today`, `tomorrow`, `yesterday`, `true`, `false`, or `null`;
- another field if it names a field, a function call, or a source alias;
- otherwise, a bare string.

A comparison with a missing value is false, except when comparing directly with `null`. Comparing incompatible types is an error. Unknown fields are errors.

## 6. Joins and aliases

```sh
mdq select text a, text b from people.md a join projects.md b
mdq select text a, text b from people.md a left join projects.md b on text a == text b
mdq select text a, text b from people.md a right join projects.md b on text a == text b
mdq select text a, text b from people.md a full join projects.md b on text a == text b
```

- An alias follows its source directly and represents the current node of that source. Aliases MUST be unique within a query and MUST NOT have the same name as a field or function.
- Sources without an explicit alias are named `a`, `b`, `c`, and so on, skipping names already used by explicit aliases.
- A join without `on` produces the Cartesian product of all nodes from the left and right sources.
- A join with `on` retains pairs for which the condition is true.
- `left join` also retains each unmatched left node, with the right side set to `null`.
- `right join` also retains each unmatched right node, with the left side set to `null`.
- `full join` retains unmatched nodes from both sides.
- Joins associate from left to right. The `where` condition is evaluated after all joins.
- In a joined query, write the alias after the field, as in `title a` and `title b`, or use `title(a)` and `title(b)`. A field without an argument refers to the first source.
- The engine MAY build indexes, reorder evaluation, or apply conditions early, provided the result and its order remain equivalent.

## 7. Grouping, ordering, and limits

### 7.1 Grouping

`group by` combines rows that have the same values for the listed fields. It is available with `select`. Groups initially appear in the order of their first matching row.

| Aggregate | Result |
| --- | --- |
| `total` | Number of rows in the group. |
| `sum field` | Sum of the numeric values in the group. |
| `min field`, `max field` | Smallest or largest non-missing value in the group. |
| `collect field` | List of distinct values in the group, in their original order. |

Every selected and ordered expression in a grouped query MUST be a grouping field, an aggregate, or a function applied to one of these. `having` filters the groups after aggregation.

```sh
mdq select file, total from ./docs where header group by file order by total desc
tmdq select assignee, total, ellipsis 60 collect title where open group by assignee having total '>' 1
tmdq select state, total, sum priority group by state
```

### 7.2 Ordering and limits

`order by` accepts comma-separated fields, each optionally followed by `asc` or `desc`. The default direction is `asc`. Missing values come last.

Without `order by`, results follow source order: documents in path order, and nodes in traversal order. `select distinct` removes duplicate selected values after ordering. `offset n` skips the first `n` results, and `limit n` then returns at most `n` results.

```sh
mdq select text from notes.md where header order by level desc, text
mdq select distinct file from ./docs where link
mdq select text from notes.md where item order by line limit 5 offset 5
```

## 8. Output

The default output of a projection is a Markdown bullet list:

```sh
mdq select text, level from notes.md where header
```

```markdown
- Release 2
- Testing 2
```

If the projection begins with `ROWNUM`, the output is a numbered list starting at 1. `ROWNUM` supplies the list marker and is not repeated in the item text.

Adjacent fields are separated by a space. Literals are inserted exactly as written, including any spaces they contain. No additional space is inserted next to a literal.

```markdown
1. hello, Tom length is 3
2. hello, Lucy length is 4
```

`echo` and `select *` copy each selected node's `outersrc` without adding a list marker. Separate copied nodes with a blank line if the copied source does not already end with one.

For a projected multiline value, continuation lines are indented so that they remain inside the same list item. Missing values produce empty text. A query with no matches writes nothing and exits successfully.

## 9. Options and errors

| Option | Meaning |
| --- | --- |
| `-C DIR` | Use DIR as the project directory. |
| `-I DIR` | Add a search directory. Repeat the option to add several directories. The attached form `-IDIR` is also accepted. |
| `--gui` | Open the [tmdquery desktop application](../desktop/README.md) and show the results there. |
| `--hidden` | Include hidden files and directories. |
| `--json` | Write the cost analysis of `describe` as JSON. |
| `--help` | Show help. |
| `--version` | Show the version. |

Options MAY appear before or after the query.

| Exit status | Meaning |
| --- | --- |
| 0 | Success. |
| 1 | A document could not be read or is invalid. |
| 2 | Invalid command-line syntax or query. |

The complete query is parsed before any document is read. `mdq` writes documents only when the query contains an explicit [into clause](#13-writing-results-into-a-document).

## 10. Cost analysis

```sh
mdq describe select text a, text b from guide.md a join people.md b
mdq describe select text a, text b from guide.md a join people.md b on line a == line b --json
```

`describe` reads the individual sources and estimates the number of rows and the cost of each scan, join, filter, and sort. It does not execute joins or modify documents. The default output is a Markdown table followed by a summary. With `--json`, the output contains `estimated_cost`, `estimated_rows`, `threshold`, `expensive`, `warnings`, and `steps`.

The engine reports a hash join for equality between fields of different sources, a nested loop join for other join conditions, and a Cartesian product for a join without `on`. A `limit` reduces the estimated result size, but the engine still evaluates the joins before applying it.

A query whose estimated cost exceeds 50,000 operations is marked as expensive. The [playground](../playground/README.md) asks for confirmation before executing such a query.

## 11. Fragments

A fragment writes Markdown text and inserts the values of expressions. Outer braces delimit the fragment, and inner braces delimit each expression:

```sh
mdq select '{Italic *{a}*}' from notes.md where paragraph
mdq select '{some _text_ around {count} and {level} exprs.}' from notes.md where list
```

The shell quotes preserve the fragment as one argument. A fragment split across several arguments is joined with spaces. An expression can be a field, an alias, or a function, such as `{title}`, `{upper text}`, or `{ellipsis 20 text}`. A missing value inserts an empty string. Write `\{`, `\}`, and `\\` to include literal braces or a backslash.

Fragments can be combined with other selected fields. `tmdq` also accepts fragments in [updates](tmdq.md#9-fragments-and-updates).

## 12. Locating documents

`locate(...)` finds one document when its path is unknown. It can be used in `from`, in a join, and in `into`:

```sh
mdq select text from 'locate(%guide)' guide where paragraph
mdq select a into 'locate(%archive)' from notes.md where header
```

`mdq` calls `mdlocate`, and `tmdq` calls `tmdlocate`:

```text
mdlocate [options] [criterion ...]
tmdlocate [options] [criterion ...]
```

| Option | Meaning |
| --- | --- |
| `-I DIR` | Add a search directory. Repeat to search several directories in order. |
| `-C DIR` | Use DIR as the current directory. |
| `-i FILE` | Search this input file. Repeat to search several files. Explicit input files restrict content searches to those files. |
| `--hidden` | Include hidden files and directories. |

If a single criterion names an existing file, the locator returns that file. Otherwise, it returns the first document that matches every criterion. Criteria are tags (`'#feature1'` or `%feature1`), assignees (`@user3`), task identifiers (`^id`), or text contained in the document. Tags and assignees are case-insensitive. Directories are searched in the given order, and entries within a directory are searched by name.

The locator prints one path to standard output and exits with status 1 if no document matches.

The query tools use the first `mdlocate` or `tmdlocate` executable on `PATH`. To customize document lookup, put a custom executable with the same name earlier on `PATH`. The query passes `-C`, each `-I`, and any input files with `-i`, followed by `--` and the criteria. A relative output path is resolved against the working directory passed with `-C`. If the custom locator fails, the query fails. If no locator is installed, the query uses the built-in lookup. The playground uses the built-in lookup within its selected documents.

## 13. Writing results into a document

```text
select <fields> into <path | locate(...)> [from ...]
echo into <path | locate(...)> [from ...]
```

`into` appends the results to the destination. An explicit path that does not exist creates a new document. A located destination must exist. Selecting a whole node, `*`, or using `echo` copies the original source of each node; a selected descendant is included only once when its ancestor is also selected. Other projections write the same list items as standard output.

```sh
mdq select '{*{text}*}' into summary.md from notes.md where header
```

`describe` does not write to the destination. The limited `mdquery` desktop mode remains read-only.

## 14. Subqueries

`in` and `not in` can compare a field with the results of a parenthesized subquery:

```sh
mdq select text from notes.md where text not in '(select text from archive.md where header)'
```

A subquery selects exactly one field and is evaluated independently before the outer query. It cannot contain `into`. When both sides select whole nodes, TMD tasks match if they have the same identifier or the same title; other nodes match by their text.
