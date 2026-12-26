# Markdown Specification

This document describes the Markdown syntax underlying the [TMD Document Specification](SPEC.md). It is based on [CommonMark](https://spec.commonmark.org/) with the tables, strikethrough, autolinks, and task lists of [GitHub Flavored Markdown](https://github.github.com/gfm/). Where this document does not define a Markdown construct, those specifications apply. TMD-specific rules take precedence where they differ.

The key words MUST, MUST NOT, SHOULD, SHOULD NOT, and MAY are to be interpreted as described in RFC 2119 and RFC 8174 when they appear in uppercase.

## 1. Document structure

A document is a sequence of Markdown blocks: headings, paragraphs, lists, block quotes, tables, code blocks, and thematic breaks.

## 2. Paragraphs and line breaks

Paragraphs are separated by blank lines. A single newline within a paragraph is a soft break by default. Two trailing spaces, a trailing backslash, `<br>`, or `<br/>` produce a hard break. A renderer MAY offer an option to render every soft break as a hard break and to preserve repeated spaces.

## 3. Headings

ATX headings use one to six `#` characters followed by whitespace and the heading text. An optional closing sequence of `#` characters, preceded by whitespace, is excluded from the title.

```markdown
# Heading 1
## Heading 2 ##
```

A setext heading consists of a paragraph followed by a line of `=` characters for level 1 or `-` characters for level 2.

```markdown
Heading 1
=========

Heading 2
---------
```

A heading begins a section that extends until the next heading of the same or a higher level, or until the end of the document.

## 4. Lists, block quotes, and thematic breaks

Unordered list items begin with `-`, `*`, or `+` followed by whitespace. Ordered list items begin with one or more digits followed by `.` or `)` and whitespace. Lists may be nested by indentation.

```markdown
- Alpha
  - Nested alpha
- Beta

1. First
2. Second
```

A block quote begins each line with `>`. Block quotes may contain other Markdown blocks, including nested block quotes.

```markdown
> Quoted paragraph.
>
> > Nested quote.
```

A thematic break is a line containing at least three matching `-`, `*`, or `_` characters, optionally separated by spaces.

## 5. Code

### 5.1 Fenced code

A fenced code block opens with a line whose first non-whitespace characters are three or more backticks or three or more tildes. The remainder of the opening line is an optional information string, whose first word identifies the language.

The block closes at the next line consisting of the same fence character, repeated at least as many times as in the opening fence, with only surrounding whitespace. If no closing fence exists, the block continues to the end of the file, and a validator SHOULD report the unclosed fence.

````markdown
```rust
fn main() {
    println!("Hello");
}
```
````

### 5.2 Indented code

An indented code block consists of lines indented by four spaces or a tab, outside a list or other container that accounts for that indentation.

### 5.3 Inline code

Inline code is enclosed in matching sequences of backticks, for example `` `let x = 1` ``. Its content is literal.

## 6. Tables

Tables use GitHub Flavored Markdown syntax. A header row is followed by a delimiter row; `:---` aligns left, `:---:` centers, `---:` aligns right, and `---` leaves alignment unspecified. The delimiter row MUST have the same number of cells as the header row. A literal `|` within a cell is written `\|`.

```markdown
| Left | Center | Right |
| :--- | :----: | ----: |
| a | b | c |
```

## 7. Inline formatting

| Syntax | Result |
| --- | --- |
| `**bold**`, `__bold__` | Bold |
| `*italic*`, `_italic_` | Italic |
| `***bold italic***` | Bold and italic |
| `~~struck~~` | Strikethrough |
| `` `code` `` | Inline code |

A backslash before ASCII punctuation makes that punctuation literal, for example `\*not italic\*`.

## 8. Links and images

### 8.1 Links

Inline links, reference links, angle-bracket autolinks, and bare URL autolinks are supported.

```markdown
[CommonMark](https://spec.commonmark.org/)
[CommonMark reference][cm]
<https://example.com>
https://example.com

[cm]: https://spec.commonmark.org/
```

### 8.2 Images

An image is written as `![alternative text](destination)`, with an optional title:

```markdown
![Architecture](images/architecture.png)
![Architecture](images/architecture.png "System architecture")
```

A destination containing spaces SHOULD be enclosed in angle brackets: `![Photo](<my photo.png>)`.

## 9. Comments

HTML comments, `<!-- ... -->`, are hidden when rendered and are preserved in the source. A comment inside inline code or a fenced code block is literal code.
