// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use mdquery::ast;
use mdquery::query::{self, Engine};

const DOC: &str = "# Project #project

## **Release** plan

- Tom
- Lucy *here*

1. One
2. Two

| A | B |
| - | - |
| 1 | 2 |

<u>Under</u> and **bold**.

- [ ] Task

# Other

### Last
";

fn run(args: &[&str]) -> Result<String, String> {
    let args: Vec<String> = args.iter().map(|s| s.to_string()).collect();
    let q = query::parse(&args, false)?;
    let mut e = Engine::new();
    let rows = e.execute(&q, |name| {
        Ok(vec![match name {
            "left.md" => ast::parse(name, "Alpha\n\nBeta\n"),
            "right.md" => ast::parse(name, "Beta\n\nGamma\n"),
            _ => ast::parse("doc.md", DOC),
        }])
    })?;
    Ok(e.render(&q, &rows))
}

fn ok(args: &[&str]) -> String {
    run(args).unwrap_or_else(|e| panic!("{args:?}: {e}"))
}

#[test]
fn distinguishes_headers_and_header_sections() {
    assert_eq!(
        ok(&["select", "text", "where", "header", "level", "==", "2"]),
        "- Release plan\n"
    );
    assert_eq!(
        ok(&[
            "select",
            "innersrc,",
            "outersrc",
            "where",
            "header",
            "level",
            "==",
            "2"
        ]),
        "- **Release** plan ## **Release** plan\n"
    );
    assert_eq!(
        ok(&[
            "select",
            "text",
            "where",
            "tasks",
            "header_level",
            "==",
            "2"
        ]),
        "- Task\n"
    );
    assert_eq!(
        ok(&["select", "text", "where", "header", "h1_index", "==", "1", "level", "==", "3"]),
        "- Last\n"
    );
}

#[test]
fn renders_bullets_numbers_and_original_nodes() {
    assert_eq!(
        ok(&[
            "select",
            "ROWNUM,",
            "'hello, ',",
            "a,",
            "' length is ',",
            "len",
            "where",
            "item",
            "not",
            "ordered",
            "not",
            "tasks",
        ]),
        "1. hello, Tom length is 3\n2. hello, Lucy here length is 9\n"
    );
    assert_eq!(
        ok(&["select", "a,", "text", "where", "italic"]),
        "- here here\n"
    );
    assert_eq!(
        ok(&["echo", "where", "italic", "or", "underline"]),
        "*here*\n\n<u>Under</u>\n"
    );
    assert_eq!(
        ok(&["select", "*", "where", "bold"]),
        ok(&["echo", "where", "bold"])
    );
}

#[test]
fn matches_node_types_and_tagged_sections() {
    for (predicate, count) in [
        ("header", 4),
        ("table", 1),
        ("italic", 1),
        ("bold", 2),
        ("underline", 1),
        ("tasks", 1),
        ("numbers", 1),
    ] {
        let out = ok(&["select", "type", "where", predicate]);
        assert_eq!(out.lines().count(), count, "{predicate}: {out}");
    }
    let tagged = ok(&["select", "text", "from", "#project", "where", "header"]);
    assert_eq!(tagged, "- Project #project\n- Release plan\n");
    assert_eq!(
        ok(&[
            "select",
            "text",
            "from",
            "#project,",
            "#project",
            "where",
            "tasks"
        ]),
        "- Task\n"
    );
}

#[test]
fn supports_cartesian_and_outer_joins() {
    let cartesian = ok(&[
        "select", "text(a),", "'/'", ",", "text(b)", "from", "left.md", "a", "join", "right.md", "b",
    ]);
    assert_eq!(
        cartesian,
        "- Alpha/Beta\n- Alpha/Gamma\n- Beta/Beta\n- Beta/Gamma\n"
    );
    let join = |kind: &str| {
        let mut args = vec![
            "select", "text(a),", "'/'", ",", "text(b)", "from", "left.md", "a",
        ];
        if !kind.is_empty() {
            args.push(kind);
        }
        args.extend(["join", "right.md", "b", "on", "text(a)", "==", "text(b)"]);
        ok(&args)
    };
    assert_eq!(join(""), "- Beta/Beta\n");
    assert_eq!(join("left"), "- Alpha/\n- Beta/Beta\n");
    assert_eq!(join("right"), "- Beta/Beta\n- /Gamma\n");
    assert_eq!(join("full"), "- Alpha/\n- Beta/Beta\n- /Gamma\n");
}

#[test]
fn sorts_limits_and_rejects_invalid_queries() {
    assert_eq!(
        ok(&["select", "text", "from", "left.md", "order", "by", "text", "desc", "limit", "1"]),
        "- Beta\n"
    );
    for args in [
        vec!["select", "unknown"],
        vec!["echo", "where", "level", "==", "'x'"],
        vec!["echo", "where", "(", "header"],
        vec!["echo", "limit", "1", "where", "header"],
        vec!["echo", "from", "a.md", "x", "join", "b.md", "x"],
    ] {
        assert!(run(&args).is_err(), "{args:?}");
    }
}

#[test]
fn parses_dates_and_times() {
    assert!(query::parse_day("2024-02-29").is_some());
    assert_eq!(
        query::parse_day("2026-12-30 17:30"),
        query::parse_day("2026-12-30")
    );
    assert!(query::parse_day("2026-02-30").is_none());
}
