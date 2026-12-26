# TMD Document Specification

**TMD (Todo Markdown)** is a plain-text document format that extends [Markdown](markdown.md) with tasks, task metadata, schedules, and presentation attributes.

This specification describes the strict TMD format implemented by tmdspec and TMDCheck. Appendix C lists remaining differences among implementations.

## Contents

1. [Conventions](#1-conventions)
2. [Document encoding and identification](#2-document-encoding-and-identification)
3. [Document structure](#3-document-structure)
4. [Tasks](#4-tasks)
5. [Task suffixes](#5-task-suffixes)
6. [Metadata fields](#6-metadata-fields)
7. [Dates, schedules, and recurrence](#7-dates-schedules-and-recurrence)
8. [Presentation attributes](#8-presentation-attributes)
9. [Private and encrypted tasks](#9-private-and-encrypted-tasks)
10. [Inline content and links](#10-inline-content-and-links)
11. [Images and media](#11-images-and-media)
12. [Mathematics, diagrams, and charts](#12-mathematics-diagrams-and-charts)
13. [Document directives](#13-document-directives)
14. [Editing and serialization](#14-editing-and-serialization)
15. [Security considerations](#15-security-considerations)
16. [Conformance](#16-conformance)
- [Appendix A: Example document](#appendix-a-example-document)
- [Appendix B: Task grammar](#appendix-b-task-grammar)
- [Appendix C: Reference implementation differences](#appendix-c-reference-implementation-differences)

## 1. Conventions

The key words MUST, MUST NOT, SHOULD, SHOULD NOT, and MAY are to be interpreted as described in RFC 2119 and RFC 8174 when they appear in uppercase.

The grammar in this document uses the following notation:

| Notation | Meaning |
| --- | --- |
| `"text"` | A case-sensitive literal |
| `A B` | A followed by B |
| `A / B` | A or B |
| `[ A ]` | Optional A |
| `*A` | Zero or more occurrences of A |
| `1*A` | One or more occurrences of A |
| `( A )` | Grouping |
| `WSP` | One space (U+0020) or one horizontal tab (U+0009) |
| `SP` | One space (U+0020) |

A **reader** parses a TMD document. A **writer** creates or modifies one. A **renderer** presents a document to a user. TMD-specific syntax has one canonical form. Removed aliases and noncanonical spellings are errors. Readers MUST NOT interpret them as the corresponding canonical syntax. Standard Markdown alternatives described in [Markdown Specification](markdown.md) remain supported.

## 2. Document encoding and identification

- A TMD document MUST be encoded as UTF-8. Writers SHOULD omit a byte order mark. Readers MAY accept and ignore a UTF-8 byte order mark at the beginning of a file.
- The preferred file extension is `.tmd`. The media type used by TMDCheck is `text/x-tmd`, a subtype of `text/markdown`.
- A document MAY also be stored with the extension `.md`, `.markdown`, `.mdown`, or `.mkd`. Applications MUST enable TMD extensions for `.tmd` files and MAY enable them for the other extensions. Extensions are matched case-insensitively.
- Lines are terminated by LF (`U+000A`) or CRLF (`U+000D U+000A`). New documents SHOULD use LF. The final line MAY end without a line terminator.
- An empty document is a valid TMD document. No header, version declaration, or task is required.
- Source line numbers, when exposed by an implementation, start at 1.

Relative references to documents, media, and stylesheets are resolved against the directory containing the current document, unless stated otherwise. Paths SHOULD use `/` as the separator.

## 3. Document structure

TMD documents use the Markdown syntax defined in [Markdown Specification](markdown.md), together with the extensions in this document. Where the two documents differ, this document takes precedence.

### 3.1 Heading icons

```markdown
## ![Icon](icon.png) Release plan
```

An unsized image at the beginning of a heading, followed by heading text, is displayed as a section icon. The class `icon` explicitly selects this presentation. The class `no-icon`, or an explicit image size, makes the image a normal image.

### 3.2 Code and TMD extensions

For task extraction, [fenced code blocks](markdown.md#51-fenced-code) are recognized at any indentation so that fences nested in lists are included. Content inside a fenced code block MUST NOT be interpreted as tasks or other TMD extensions.

Authors who need to show task syntax as literal code SHOULD use fenced code, because indented task lines are also the normal representation of nested tasks.

### 3.3 Front matter and comments

A document MAY begin with a front matter block. The first line is `---`, and the block ends at the next line containing only `---`. Front matter content is document metadata and is excluded from the document outline. This specification defines no required front matter keys.

Document directives use a special form of [HTML comment](markdown.md#9-comments) (Section 13).

## 4. Tasks

### 4.1 Task lines

A task is a list item whose first line begins with a task marker:

```text
- [ ] Prepare the release
```

```text
task-line   = *WSP *quote list-marker 1*WSP checkbox [ 1*WSP task-body ] *WSP
quote       = ">" *WSP
list-marker = "-" / "*" / "+" / ( 1*DIGIT ( "." / ")" ) )
checkbox    = "[" state "]"
```

The list marker MUST be followed by at least one space or tab. The checkbox MUST be followed by whitespace or the end of the line. A task MAY appear inside any number of nested block quotes. An unrecognized marker, such as `- [y] Item`, is an error. A checkbox without a list marker does not define a TMD task.

The task body is normally non-empty. An empty task is recognized, and a validator SHOULD report it unless the task is encrypted.

### 4.2 States

| Marker | State | Meaning |
| --- | --- | --- |
| `[ ]` | Open | The task remains to be done. |
| `[x]` | Done | The task was completed. |
| `[-]` | Closed | The task is no longer pending and was closed without being marked done. |
| `[/]` | Cancelled | The task was cancelled. |

The checkbox alone determines the task state. Dates and other metadata do not change it. Done, closed, and cancelled tasks are all inactive.

Each task has an independent state. Changing a parent task does not implicitly change its children, and changing a child does not implicitly change its parent. A validator MAY warn when a done task has open descendants.

### 4.3 Nesting and continuation content

Tasks may be nested to any depth. A following list item with greater indentation is a child of the nearest preceding open item with lesser indentation in the same block-quote context. Items with equal indentation are siblings. A child may be nested under an ordinary list item, and an ordinary list item may be nested under a task.

```markdown
- [ ] Prepare the release
  - [x] Write release notes
  - [ ] Run tests

    Include the Windows build in this run.

    - [ ] Check installation
- [ ] Announce the release
```

Writers SHOULD indent each nesting level with two additional spaces, or with one additional tab, and SHOULD use one indentation character consistently throughout a document. For determining the task hierarchy, a space counts as one column and a tab counts as two columns.

A task block consists of the task line and the following lines that belong to it: indented continuation paragraphs, nested items, and other indented content. Blank lines between such content do not end the block. The block ends before the next non-blank line that is indented no more than the task, leaves its block quote, or begins a heading. Trailing blank lines are outside the task block.

Continuation lines are rendered as Markdown content of the task. Task suffixes are parsed only from the task's first line.

## 5. Task suffixes

### 5.1 Order

The body of a task consists of its text followed by an optional suffix:

```text
task text {.class #css-id key=value} [ key:: value ] ^task-id
```

```markdown
- [ ] Ship release @alice #release {.highlight #launch} {color=#0a66c2} [ priority:: 1 ] [ due:: 2026-12-30 17:30 ] ^launch-task
```

Each suffix component is optional. When present, the components MUST occur in this order:

1. Zero or more presentation attribute blocks, enclosed in braces.
2. Zero or more metadata fields, enclosed in square brackets.
3. At most one task identifier, beginning with `^`.

Writers SHOULD separate components with a single space. Readers MUST accept adjacent attribute blocks and adjacent metadata fields, and a metadata field immediately following an attribute block. The first attribute block MUST be separated from preceding task text by whitespace, except that it may begin the task body. Likewise, the first metadata field MUST be separated from preceding task text by whitespace unless it immediately follows an attribute block. A task identifier MUST be separated from preceding content by whitespace.

### 5.2 Parsing procedure

A reader parses the task body from right to left:

1. If the body ends with a valid task identifier, remove it and record it.
2. While the remainder ends with a valid metadata field, remove that field.
3. While the remainder ends with a valid presentation attribute block, remove that block.
4. The remaining text is the task text.

Removed fields and attribute blocks retain their original left-to-right order.

A malformed trailing construct is an error. A recovering reader may leave it in the task text for editing. Braces and metadata-like brackets in the middle of the task text are ordinary task text.

```markdown
- [ ] Keep [ priority:: 1 ] and {.highlight} in the middle of this sentence
- [ ] Review ![Diagram](diagram.png){width=320}
- [ ] Review ![Diagram](diagram.png){width=320} {.highlight}
```

In the second example, `{width=320}` is attached directly to the image and applies to that image. In the third, `{.highlight}` is separated by whitespace and applies to the task.

Task metadata fields and task identifiers apply only to task lines. Presentation attributes may also appear on other blocks as described in Section 8.3.

### 5.3 Task identifiers

```text
task-id = "^" 1*( ALPHA / DIGIT / "_" / "-" )
```

The trailing `^id` is the only way to specify a task identifier.

Task identifiers are case-sensitive and MUST be unique within a document. They provide stable references across edits; line numbers are only positional references. A reader MUST report an error when an operation addresses a duplicated identifier. When copying a task, a writer SHOULD remove the copied identifier or assign a new unique one.

A task identifier is distinct from a CSS identifier written as `{#name}`.

### 5.4 Inline tags and assignees

The task text MAY contain tags and assignees:

```text
inline-tag      = "#" ( ALPHA / "_" ) *label-char
inline-assignee = "@" ( ALPHA / DIGIT ) *label-char
label-char      = ALPHA / DIGIT / "." / "_" / "-"
```

The sigil is recognized unless the preceding character is an ASCII letter, digit, `_`, `.`, `/`, `-`, or the same sigil. Thus `alice@example.com` and `https://example.com/#section` do not create labels. Labels are matched greedily, so punctuation that is itself a label character, such as a final period, becomes part of the label.

```markdown
- [ ] Review API @alice #backend #api.v2
```

Inline labels are combined with labels declared in metadata fields. The combined list contains field labels first, in source order, followed by inline labels. Exact duplicates are removed. Queries SHOULD match tags and assignees case-insensitively.

## 6. Metadata fields

### 6.1 Syntax

```text
field     = "[" *WSP field-key *WSP "::" *WSP [ field-value ] *WSP "]"
field-key = ( ALPHA / "_" ) *( ALPHA / DIGIT / "_" / "-" )
```

The canonical form is `[ key:: value ]`. Compact forms such as `[key::value]` are also accepted.

Field keys MUST be lowercase. Values are trimmed of surrounding whitespace. A predefined field MUST have a non-empty value. Writers MUST NOT include `[`, `]`, or line breaks in a field value.

A metadata field MUST begin at the start of the task body or be preceded by whitespace, `}`, or `]`.

Readers MUST accept unknown fields as custom metadata. Custom fields have no predefined meaning. Renderers MAY hide metadata fields or display selected fields as badges.

Each single-valued field MUST occur at most once. Only `tags`, `assignee`, and `spent` MAY be repeated. A reader MUST reject invalid fields. An editor MAY recover the document to allow corrections, preserving the original source.

### 6.2 Field reference

| Key | Value and meaning |
| --- | --- |
| `priority` | Priority from 1 (highest) to 5 (lowest). |
| `tags` | List of tags. |
| `assignee` | List of assignees. |
| `fullname` | Display name of the most recently declared assignee field. |
| `email` | Email address of the most recently declared assignee field. |
| `est` | Estimated effort as a duration. |
| `spent` | Recorded effort as a duration. Multiple values are added together. |
| `created` | Time the task was created. |
| `started` | Beginning of the task's planned time range. |
| `scheduled` | Time at which work on the task is planned. |
| `due` | Deadline or end of the planned time range. |
| `completion` | Time the task was completed. |
| `cancelled` | Time the task was cancelled. |
| `repeat` | Recurrence rule. |
| `enc` | Encrypted task text (Section 9.2). |

### 6.3 Priority

The only valid priority values are `1`, `2`, `3`, `4`, and `5`, where `1` is the highest priority. A task without a priority is unprioritized.

### 6.4 Tags, assignees, and contact details

```markdown
- [ ] Review contract [ assignee:: alice, bob ] [ fullname:: Bob Chen ] [ email:: bob@example.com ] [ tags:: legal, review ]
```

- Tag and assignee fields contain comma-separated names without leading `#` or `@`. Each name MUST be non-empty and contain no whitespace.
- Repeated tag and assignee fields accumulate values.
- `fullname` and `email` describe the last assignee declared by a preceding assignee field. They SHOULD be written immediately after that field.

### 6.5 Durations

A duration consists of one or more components in the order days (`d`), hours (`h`), and minutes (`m`). Each component is a non-negative integer or decimal number followed by its unit. Components MAY be separated by whitespace. Units MUST be lowercase.

```markdown
- [ ] Draft proposal [ est:: 1h30m ] [ spent:: 45m ] [ spent:: 0.5h ]
```

One day represents 8 working hours. The total is rounded to the nearest minute and MUST be greater than zero.

### 6.6 Lifecycle transitions

The checkbox remains authoritative even when lifecycle fields are absent. When a writer automatically records lifecycle changes, it SHOULD use the current local date and time and apply these rules:

| Operation | Changes |
| --- | --- |
| Create a task | Add `created` if absent. |
| Change to done | Ensure `created`; remove `cancelled`; add `completion` if absent. |
| Change to cancelled | Ensure `created`; remove `completion`; add `cancelled` if absent. |
| Change to open | Ensure `created`; remove `completion` and `cancelled`. |
| Change to closed | Ensure `created`; retain existing completion and cancellation fields. |

A task MUST NOT contain both `completion` and `cancelled`. Existing `created` values SHOULD be preserved. Lifecycle timestamps are optional in manually authored documents.

## 7. Dates, schedules, and recurrence

### 7.1 Date and time values

Every lifecycle field accepts one of three forms:

```text
point = date / time / ( date SP time )
date  = 4DIGIT "-" 2DIGIT "-" 2DIGIT
time  = 2DIGIT ":" 2DIGIT
```

- `date` MUST be a valid Gregorian calendar date.
- `time` uses the 24-hour clock. Hours range from 00 to 23 and minutes from 00 to 59.
- A date and a time MUST be separated by a single space.
- All values are local civil times. The format does not store a time zone offset.

Examples: `2026-12-30`, `17:30`, `2026-12-30 17:30`.

### 7.2 Resolving a schedule

The effective deadline is `due` if present; otherwise it is `scheduled`.

| Value | Resolved meaning |
| --- | --- |
| Date only, used as a start | The beginning of that day, 00:00. |
| Date only, used as a deadline | The end of that day. |
| Time only, used as a start | That time on the date of the effective deadline, or today if the deadline has no date. |
| Time only, used as a deadline | That time on the start date, or today if the start has no date. |
| Date and time | That date and time. |

"Today" is the current local date when the document is evaluated. Time-only values therefore change meaning from day to day unless another endpoint supplies a date.

```markdown
- [ ] Full range [ started:: 2026-12-30 09:00 ] [ due:: 2026-12-30 11:30 ]
- [ ] Same-day end [ started:: 2026-12-30 09:00 ] [ due:: 11:30 ]
- [ ] Today [ started:: 10:00 ] [ due:: 18:00 ]
- [ ] All-day range [ started:: 2026-12-30 ] [ due:: 2027-01-02 ]
```

Authors SHOULD ensure that the end of a range is not earlier than its start. A range that crosses midnight SHOULD specify both dates.

### 7.3 Recurrence

```text
recurrence = "every" SP frequency [ SP ( time / ( time SP ".." SP time ) ) ]
```

| Frequency | Form | Meaning |
| --- | --- | --- |
| Daily | `day` | Every day. |
| Day interval | `Nd` | Every N days, where N is at least 2. |
| Weekdays | `weekdays` | Monday through Friday. |
| Weekends | `weekends` | Saturday and Sunday. |
| Selected days | For example `mon,wed,fri` | The listed days of each week. |
| Weekly | `week` | Weekly, on the current day of the week. |
| Week interval | `Nw` | Every N weeks, where N is at least 2. |
| Monthly | `month` | The first day of each month. |
| Day of month | `1` through `31` | The specified day of each month. |

Weekday names are `sun`, `mon`, `tue`, `wed`, `thu`, `fri`, and `sat`. Multiple distinct weekdays are separated by commas without whitespace. Recurrence keywords are lowercase and case-sensitive.

```markdown
- [ ] Daily standup [ repeat:: every weekdays 09:00 ]
- [ ] Design review [ repeat:: every mon,wed 10:00 .. 11:30 ]
- [ ] Pay rent [ repeat:: every 1 ]
- [ ] Water plants [ repeat:: every 3d 18:00 ]
```

A single trailing time is the deadline of the occurrence. A time range supplies both a start and a deadline. Without a time, the occurrence lasts the whole day.

The occurrence is calculated from the current local time:

1. Consider the occurrence on the current day or, for weekly and monthly rules, the next matching day in the current period.
2. An occurrence remains current until 15 minutes after its deadline, or until 15 minutes after 23:59 if it has no time.
3. Once that point has passed, advance to the next occurrence.
4. A day-interval or week-interval rule that advances from today advances by its interval from the current day.
5. A monthly day that does not exist in a given month falls on the last day of that month.

A recurrence supplies a deadline only if no explicit deadline has been read, and supplies a start only if it defines a range and no explicit start has been read. An explicit `due` or `started` value overrides the corresponding recurrence-derived value regardless of field order. Writers SHOULD avoid combining a recurrence with explicit start or due fields.

Recurrence is evaluated without rewriting the document. It does not itself change the task state.

### 7.4 Derived urgency

A renderer MAY classify an open task by the difference between its effective deadline and the current time. The following conditions are evaluated in order, and the first match applies:

| Classification | Condition |
| --- | --- |
| Unscheduled | No effective deadline. |
| Due now | The deadline is within 15 minutes before or after now, inclusive. |
| Overdue | The deadline passed more than 15 minutes ago. |
| Urgent | The deadline is within 1 hour. |
| Due soon | The deadline is within 3 hours. |
| Active | The current time is between the start and the deadline. |
| Today | The deadline is later today. |
| Tomorrow | The deadline is tomorrow. |
| This week | The deadline is on or before the end of the coming Sunday. |
| Upcoming | The deadline is later. |

Urgency is derived information and is independent of priority.

## 8. Presentation attributes

### 8.1 Syntax

```text
attributes = "{" *WSP attribute *( 1*WSP attribute ) *WSP "}"
attribute  = "." css-name / "#" css-name / ( css-name "=" attribute-value )
css-name   = ( ALPHA / "_" ) *( ALPHA / DIGIT / "_" / "-" )
```

- `.name` adds a CSS class.
- `#name` sets a CSS identifier.
- `name=value` sets a presentation property.

An unquoted value is a non-empty sequence containing no whitespace, quotation marks, or braces. A value MAY be enclosed in matching double or single quotation marks to include spaces. Attribute names MUST be lowercase; class and identifier names preserve their case.

```markdown
- [ ] Highlight this task {.highlight .important #notice color=#0a66c2}
- [ ] Quoted value {style="color: #333; font-weight: bold"}
```

Multiple attribute blocks are merged from left to right. Classes accumulate without duplicates. The last CSS identifier and the last value of each property win. If any token in a block is invalid, the block is an error.

### 8.2 Meaning

The following properties are applied as CSS styles:

`color`, `background`, `background-color`, `opacity`, `font-weight`, `font-style`, `text-decoration`, `border`, `border-color`, `border-radius`, `width`, `height`, `max-width`, `max-height`, `float`, `clear`, `margin`, `margin-top`, `margin-right`, `margin-bottom`, `margin-left`, `shape-outside`, `shape-margin`, and `shape-image-threshold`.

The `style` attribute contains a semicolon-separated list of CSS declarations. Only declarations using the properties above are applied. A purely numeric value for `width`, `height`, `max-width`, or `max-height` is interpreted as pixels.

The class `private` marks a task as private (Section 9). Other classes, such as `highlight`, `rounded`, `shadow`, `border`, `left`, `center`, and `right`, receive their appearance from the renderer's theme or the document stylesheet. A writer SHOULD preserve unknown classes and attributes when saving, even if the renderer does not display them.

### 8.3 Attributes on other blocks

A heading, paragraph, or paragraph within a block quote MAY end with one or more presentation attribute blocks. These apply to that block; for a paragraph directly inside a block quote, they also apply to the quote. On such blocks, classes and identifiers affect rendering, and `priority` with a value from 1 to 5 displays a priority.

```markdown
## Release notes {.highlight}

This paragraph is emphasized. {#intro priority=2}
```

Metadata fields and trailing task identifiers on non-task blocks remain ordinary Markdown text.

## 9. Private and encrypted tasks

### 9.1 Private tasks

A task with the class `private` is private. Renderers SHOULD hide private tasks by default and MAY provide a way to reveal them. Hiding a parent task also hides its rendered descendants.

```markdown
- [ ] Personal reminder {.private}
```

Privacy is a display property. The task remains readable in the source file.

### 9.2 Encrypted tasks

An encrypted task stores its text in an `enc` field and SHOULD also carry `{.private}`:

```markdown
- [ ] {.private} [ enc:: <base64 payload> ] ^private-note
```

The payload MUST be standard Base64 (RFC 4648), with padding. The decoded bytes are:

| Offset | Length | Content |
| --- | --- | --- |
| 0 | 1 byte | Version, equal to `0x01`. |
| 1 | 16 bytes | Random salt. |
| 17 | 12 bytes | Random nonce for AES-GCM. |
| 29 | Remaining bytes | AES-256-GCM ciphertext followed by a 16-byte authentication tag. |

The key is derived from the UTF-8 encoding of the user's passphrase using PBKDF2 with HMAC-SHA-256, the stored salt, 200,000 iterations, and a 32-byte output. The plaintext is the UTF-8 encoding of the task text. No additional authenticated data is used. Writers MUST generate a fresh salt and nonce for each encryption.

A reader MUST reject an unsupported version, a truncated payload, or a payload that fails authentication, and MUST preserve the encrypted source in that case. Unlocking a task for display does not change the stored document. Permanent decryption replaces the `enc` field with the plaintext task text.

Encryption covers only the task text. The task state, presentation attributes, other metadata fields, task identifier, and continuation content remain in plaintext. Writers SHOULD avoid placing confidential information in those parts.

## 10. Inline content and links

### 10.1 Formatting

In addition to [Markdown inline formatting](markdown.md#7-inline-formatting), TMD supports the following syntax:

| Syntax | Result |
| --- | --- |
| `==highlighted==` | Highlight |
| `H~2~O` | Subscript |
| `2^10^` | Superscript |
| `<u>underlined</u>` | Underline |
| `<span style="color:#d93025">red</span>` | Colored text |

Highlight, subscript, and superscript content is confined to one line and begins with a non-whitespace character. Highlight content also ends with a non-whitespace character.

A colored `<span>` supports the `color` and `background-color` properties. A renderer MAY disable highlight, subscript, or superscript individually.

A renderer MAY apply smart punctuation: straight quotes become typographic quotes, `--` becomes an en dash, `---` becomes an em dash, and `...` becomes an ellipsis. Smart punctuation affects only rendering.

TMD inline extensions are not applied inside code spans.

### 10.2 Wiki-links

```text
wiki-link = "[[" [ file ] [ "#" fragment ] [ "|" label ] "]]"
```

At least one of `file` and `fragment` MUST be present. A wiki-link cannot span lines or contain nested square brackets.

| Example | Meaning |
| --- | --- |
| `[[roadmap]]` | Link to the document named `roadmap`. |
| `[[roadmap\|Project roadmap]]` | Link with a custom label. |
| `[[roadmap#release-plan]]` | Link to a heading in another document. |
| `[[#release-plan]]` | Link to a heading in the current document. |
| `[[notes/roadmap.tmd]]` | Link to an explicit path and file. |

The displayed label is the text after the first `|`, or the complete target if no label is given. Inside a table, the separator is written `\|`.

To resolve a file:

1. Look in the directory of the current document.
2. If not found, search the project root and then its subdirectories, up to four levels deep, visiting subdirectories in sorted order and skipping hidden directories and build or dependency directories.
3. In each directory, try the exact path first, then append `.tmd`, `.md`, `.html`, and `.txt`, in that order.

A renderer SHOULD report an unresolved link when the user follows it. Resolved wiki-links MAY be used to build backlinks between documents.

### 10.3 Heading anchors

A heading anchor is generated from the rendered heading text by converting it to lowercase, removing characters other than Unicode letters, numbers, whitespace, and hyphens, replacing whitespace with hyphens, collapsing repeated hyphens, and removing leading and trailing hyphens. If the result is empty, the anchor is `section-` followed by the heading's section number. Repeated anchors receive suffixes `-2`, `-3`, and so on.

A fragment resolves first to a matching heading section number, such as `2.1`, then to a heading anchor, then to the anchor generated by applying the same conversion to the fragment.

## 11. Images and media

### 11.1 Images

Images use [Markdown image syntax](markdown.md#82-images) and MAY be followed immediately by presentation attribute blocks:

```markdown
![Architecture](images/architecture.png){width=640 height=360 .rounded}
![Banner](images/banner.png){width=50%}
```

Image dimensions may be unitless pixels or numbers followed by `px`, `%`, `em`, `rem`, `vw`, `vh`, `ch`, `cm`, `mm`, `in`, or `pt`.

An HTML `<img>` element MAY also be used, with `src`, `alt`, `title`, `width`, `height`, `class`, `id`, and a restricted `style` attribute.

### 11.2 Audio, video, and attachments

```html
<audio controls src="notes/recording.wav"></audio>
<video controls src="notes/demo.mp4" width="640"></video>
```

Audio and video elements use a double-quoted `src` and optional double-quoted `width` and `height`, and have a matching closing tag. A renderer displays playback controls.

A Markdown link whose text is `🔊` and whose destination is a `.wav` file represents a voice recording. Other attachments are ordinary Markdown links.

Media files are external to the TMD document. A writer storing new attachments SHOULD place them in a relative directory; the default TMDCheck directory is named after the document without its extension.

## 12. Mathematics, diagrams, and charts

A renderer that does not support one of the features in this section SHOULD display its source as text or code.

### 12.1 Mathematics

Inline mathematics is enclosed in single dollar signs on one line. The content MUST be non-empty and MUST NOT begin or end with whitespace. A dollar sign preceded by a backslash does not open inline mathematics.

```markdown
The equation $E = mc^2$ relates energy and mass.

$$
\sum_{i=1}^{n} i = \frac{n(n+1)}{2}
$$
```

Display mathematics is a block delimited by `$$`. It may occupy one line, `$$ a + b $$`, or several lines. An unclosed display block is processed as ordinary Markdown.

Mathematical content uses TeX notation. In display mathematics, `\\` may introduce a line break. Renderers MAY number display equations and MAY support physics macros, including `\dv`, `\pdv`, `\bra`, `\ket`, `\braket`, `\abs`, `\norm`, and `\grad`.

### 12.2 Diagrams

The first word of a fence's information string selects a diagram type and is case-sensitive.

| Information string | Diagram |
| --- | --- |
| `mermaid` | Mermaid flowchart, or a sequence diagram if the first content line is `sequenceDiagram`. |
| `sequence` | Sequence diagram. |
| `flowchart` | Flowchart.js-style diagram. |
| `chart` | Line or bar chart. |

A Mermaid flowchart begins with `flowchart`, optionally followed by a direction. `LR` and `RL` select a horizontal layout; other directions select a vertical layout. Each edge occupies one line:

````markdown
```mermaid
flowchart LR
  A[Draft] --> B{Approved?}
  B -->|yes| C(Publish)
  B -.-> D((Archive))
```
````

Nodes are rectangles `A[label]`, rounded rectangles `A(label)`, diamonds `A{label}`, or circles `A((label))`. Edges are `-->`, `---`, `-.->`, and `==>`. `-.->` is dashed. An optional edge label is written between vertical bars after the edge. Lines beginning with `%%` are comments.

A sequence diagram contains messages of the form `Sender -> Receiver: Message`:

````markdown
```sequence
participant Editor as Document editor
User -> Editor: Save document
Editor -->> User: Saved
```
````

Arrows beginning with `--` are dashed. Participants are created in order of declaration or first appearance.

A `flowchart` block defines nodes as `id=>type: label` and connects them with `->`. The types `start` and `end` produce rounded nodes, and `condition` produces a diamond. A parenthesized label after a node in a connection labels that edge, as in `check(yes)->publish`.

### 12.3 Charts

A chart contains an optional `type: line` or `type: bar` line followed by a Markdown table. The default type is line. The first column supplies category labels, and each remaining column supplies a series of finite, non-negative numbers.

````markdown
```chart
type: bar

| State | Tasks |
| --- | ---: |
| Open | 4 |
| Completed | 7 |
```
````

There must be at least one data row, and every row must have the same number of cells as the header. A bar chart plots the first numeric series. If a diagram or chart cannot be rendered, the renderer SHOULD display the original code block.

## 13. Document directives

A document MAY contain directives that set its initial presentation:

```html
<!-- tmd: mode=preview; sidebar=outline; order=due; numbering=source; css=style.css -->
```

Directives are recognized within the first 30 lines of the document. The comment body begins with `tmd:`. Authors SHOULD place directives on the first line and MUST place them outside code blocks.

The remainder consists of `key=value` assignments separated by semicolons. Keys are lowercase. A value MAY be surrounded by matching quotes, but cannot contain whitespace, semicolons, or commas. Unknown keys, duplicate keys, and invalid values are errors.

Boolean values are `true` and `false`.

| Key | Values |
| --- | --- |
| `mode` | `preview`, `split`, `source`, `kanban` |
| `sidebar` | `tree`, `folder`, `places`, `outline`, `none` |
| `sidebar_compact` | Boolean; compact sidebar |
| `outline_numbering` | Boolean; number entries in the outline |
| `order` | `default`, or `due`, `start`, `priority`, `alpha`, `state`, each optionally followed by `-desc` |
| `group` | `none`, or `due`, `priority`, `tag`, `state`, each optionally followed by `-desc` |
| `group_header` | Boolean; show group headings |
| `numbering` | `none`, `source`, `sequence` |
| `restart` | Boolean; restart numbering for each list |
| `reversed` | Boolean; reverse numbering |
| `prefixed` | Boolean; show hierarchical numbers such as `1.2.` |
| `look` | `box`, `round`, `diamond`, `plain`, `badge`, `square`, `pill`, `check`, `ring`, `flag` |
| `css` | Relative path to a document stylesheet |

`order`, `group`, `numbering`, `restart`, and `reversed` accept a level suffix from `.1` to `.9`, for example `order.2=priority`. Level 1 refers to top-level tasks. A level-specific setting overrides the corresponding document-wide setting for that level.

`numbering=source` numbers tasks according to source order. `numbering=sequence` numbers them in displayed order.

A stylesheet path MUST NOT contain `..`. It is resolved relative to the document directory.

Directives affect presentation only. Ordering and grouping MUST NOT change the order of tasks in the source. Document directives override application defaults and saved user preferences.

## 14. Editing and serialization

- A writer that reads and saves a document without changes SHOULD reproduce the original source exactly.
- A writer performing a local edit SHOULD preserve all unrelated text, including line endings, whitespace, unknown fields, and custom attributes.
- When adding or changing task metadata, a writer MUST maintain the canonical suffix order and keep any task identifier at the end of the line.
- Deleting, moving, or copying a task as a structural operation applies to the entire task block, including its descendants.
- A writer SHOULD save files atomically so that an interrupted write does not leave a partial document.
- Conversion to another format MAY lose information. ChronoArchive (`.car`) and Parlang (`.par`) are separate formats that TMDCheck can convert to and from TMD.

Templates MAY use placeholders such as `{{date}}`, `{{time}}`, `{{weekday}}`, `{{week}}`, and `{{title}}`. These are expanded when a document is created from a template. They have no special meaning when reading an existing TMD document.

## 15. Security considerations

TMD documents may contain untrusted content. Renderers MUST NOT execute scripts from a document. By default, raw HTML should be displayed as text, except for the restricted elements defined in this specification: `<u>`, colored `<span>`, `<br>`, `<img>`, `<audio>`, and `<video>`.

Renderers MUST reject executable URLs, such as `javascript:` URLs, in links and media. They SHOULD restrict inline styles to the properties listed in this specification and reject values that execute code. Loading remote media or stylesheets can disclose information to a remote server; implementations MAY restrict such loading.

Applications that export or share a document SHOULD account for private tasks explicitly. Hiding a private task does not remove it from the source, and encrypted tasks protect only the content stored in `enc`.

## 16. Conformance

A **conforming core reader**:

1. Reads UTF-8 documents with LF or CRLF line endings.
2. Recognizes all task states and list forms in Section 4.
3. Ignores task syntax inside fenced code blocks.
4. Parses task suffixes, identifiers, tags, assignees, and the metadata fields in Sections 5 through 7.
5. Preserves or exposes unknown custom metadata without rejecting the document.
6. Rejects removed aliases, malformed TMD extensions, and invalid predefined values.

A **conforming writer** produces canonical syntax and follows Section 14.

A **conforming full renderer** is a conforming core reader and additionally renders the content defined in the [Markdown Specification](markdown.md) and the extensions in Sections 8 through 13. Encryption support is optional; a reader without encryption support MUST retain encrypted fields unchanged.

A malformed TMD extension invalidates the document. A reader intended for editing MAY recover the document so that the user can correct it. A validator reports duplicate task identifiers, invalid dates, invalid priorities, and other syntax errors. Empty tasks and unclosed Markdown blocks are warnings.

## Appendix A: Example document

````markdown
<!-- tmd: mode=preview; sidebar=outline; order=default; look=box -->

# Release plan

See [[roadmap#release|the roadmap]] for background.

## Tasks

- [ ] Prepare release @alice #release {.highlight} [ priority:: 1 ] [ est:: 2h ] [ started:: 2026-12-30 09:00 ] [ due:: 12:00 ] ^prepare-release
  - [x] Write changelog [ completion:: 2026-12-29 16:20 ] ^changelog
  - [ ] Verify installation packages [ assignee:: bob ] [ tags:: packaging, test ]

    Test both a fresh installation and an upgrade.

- [ ] Weekly review [ repeat:: every fri 15:00 .. 16:00 ] ^weekly-review
- [-] Update old installer
- [/] Translate announcement [ cancelled:: 2026-12-28 11:00 ]
- [ ] Discuss budget {.private}

![Release timeline](release/timeline.png){width=600 .center}

| Milestone | Owner |
| --- | --- |
| Build | [[team\|Build team]] |

```markdown
- [ ] This line is an example and is not a task.
```
````

## Appendix B: Task grammar

The following grammar describes canonical task lines. `ALPHA` is an ASCII letter and `DIGIT` is an ASCII decimal digit. The right-to-left parsing procedure in Section 5.2 determines how an existing line is divided into these components.

```text
task-line       = *WSP *quote list-marker 1*WSP checkbox
                  [ 1*WSP task-body ]
quote           = ">" *WSP
list-marker     = "-" / "*" / "+" / ( 1*DIGIT ( "." / ")" ) )
checkbox        = "[ ]" / "[x]" / "[-]" / "[/]"

task-body       = task-text [ 1*WSP suffix ] / suffix
suffix          = attribute-list [ 1*WSP field-list ] [ 1*WSP task-id ]
                  / field-list [ 1*WSP task-id ]
                  / task-id

attribute-list  = attributes *( 1*WSP attributes )
attributes      = "{" attribute *( 1*WSP attribute ) "}"
attribute       = "." css-name / "#" css-name
                  / css-name "=" attribute-value
css-name        = ( ALPHA / "_" ) *( ALPHA / DIGIT / "_" / "-" )

field-list      = field *( 1*WSP field )
field           = "[ " field-key ":: " field-value " ]"
field-key       = ( ALPHA / "_" ) *( ALPHA / DIGIT / "_" / "-" )

task-id         = "^" 1*( ALPHA / DIGIT / "_" / "-" )
```

`task-text` is single-line Markdown content. `attribute-value` is defined in Section 8.1. `field-value` is a single-line value without square brackets.

## Appendix C: Reference implementation differences

This informative appendix records remaining differences among implementations.

- **Quoted attributes.** The desktop preview and TypeScript parser support quoted attribute values containing spaces. The Rust core splits attribute blocks on whitespace and may leave such a block in the task text.
- **Indentation.** The Rust outline counts a tab as two columns. The desktop preview counts a tab as four columns when adjusting nested lists for rendering. Consistent use of spaces avoids ambiguity.
- **Front matter and comments.** The Rust outline skips front matter, but the core task extractor still extracts task lines from front matter and from multiline HTML comments. Authors should avoid task lines in those regions.
- **Inline labels in code.** The core task extractor also collects tag and assignee tokens that appear inside inline code in the task text.
- **Non-task block styles.** The desktop preview consumes trailing attribute blocks on headings and paragraphs, applies their classes and identifiers, and displays a priority if specified; other style properties on these blocks are not applied by that preview.
- **Directives in code.** The directive scanner examines the first 30 lines without excluding fenced code. Place actual directives at the beginning of the document.
