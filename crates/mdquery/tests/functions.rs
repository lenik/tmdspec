// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use mdquery::ast;
use mdquery::query::{self, Engine};

const DOC: &str = "# Lists

- Alpha
- Beta
  - Nested
- Gamma
- Delta

# Tasks

- [ ] First #one #two [ priority:: 2 ]
- [ ] Second [ priority:: 1 ]
- [ ] Third [ priority:: 2 ]
- [ ] Fourth
";

fn run(s: &str, tmd: bool) -> Result<String, String> {
    // Split on whitespace outside single-quoted literals.
    let mut args = Vec::new();
    let mut cur = String::new();
    let mut quoted = false;
    for c in s.chars() {
        if c == '\'' {
            quoted = !quoted;
        }
        if c.is_whitespace() && !quoted {
            if !cur.is_empty() {
                args.push(std::mem::take(&mut cur));
            }
        } else {
            cur.push(c);
        }
    }
    if !cur.is_empty() {
        args.push(cur);
    }
    let q = query::parse(&args, tmd)?;
    let mut e = Engine::new();
    let rows = e.execute(&q, |name| {
        Ok(vec![match name {
            "short.md" => ast::parse("short.md", "- A\n- B\n- C\n- D\n- E\n"),
            "text.md" => ast::parse("text.md", "abcdefghijklmnop\n\n短文本\n"),
            _ => ast::parse("doc.md", DOC),
        }])
    })?;
    Ok(e.render(&q, &rows))
}

fn ok(s: &str, tmd: bool) -> String {
    run(s, tmd).unwrap_or_else(|e| panic!("{s}: {e}"))
}

#[test]
fn ranks_tasks_by_priority_with_ties() {
    assert_eq!(
        ok(
            "select rank(priority), ': ', title, priority order by rank(priority)",
            true
        ),
        "- [ ] 1: Second [ priority:: 1 ]\n\
         - [ ] 2: First #one #two [ priority:: 2 ]\n\
         - [ ] 2: Third [ priority:: 2 ]\n\
         - [ ] 4: Fourth\n"
    );
    assert_eq!(
        ok(
            "select dense_rank(priority), ': ', title where dense_rank(priority) <= 2 order by dense_rank(priority)",
            true
        ),
        "- [ ] 1: Second\n- [ ] 2: First #one #two\n- [ ] 2: Third\n"
    );
}

#[test]
fn finds_long_lists_and_reduces_them() {
    assert_eq!(
        ok(
            "select count, ': ', ellipsis(100) where list count > 3",
            false
        ),
        "- 4: Alpha, Beta, Gamma, Delta\n- 4: First #one #two, Second, Third, Fourth\n"
    );
    assert_eq!(
        ok("select count(a), ': ', ellipsis(10) from short.md", false)
            .lines()
            .next()
            .unwrap(),
        "- 5: A, B, C, …"
    );
    assert_eq!(
        ok(
            "select ellipsis(a, 100, ' | ') from short.md where list",
            false
        ),
        "- A | B | C | D | E\n"
    );
    assert_eq!(ok("select ellipsis(tags, 100, ';') where ^none", true), "");
    assert_eq!(
        ok(
            "select ellipsis(tags(a), 100, ';') where title contains First",
            true
        ),
        "- [ ] one;two\n"
    );
}

#[test]
fn shortens_unicode_text_by_characters() {
    assert_eq!(
        ok("select ellipsis(10) from text.md where paragraph", false),
        "- abcdefghi…\n- 短文本\n"
    );
    assert_eq!(
        mdquery::expr::shorten("一二三四五六七八九十十一", 10),
        "一二三四五六七八九…"
    );
    assert_eq!(
        mdquery::expr::shorten("abc", 0),
        "…".chars().take(0).collect::<String>()
    );
}

#[test]
fn uses_default_and_explicit_aliases_as_nodes() {
    assert_eq!(
        ok("select a from short.md where item limit 1", false),
        "- A\n"
    );
    assert_eq!(
        ok(
            "select count(x), ': ', ellipsis(x, 100) from short.md x where list(x)",
            false
        ),
        "- 5: A, B, C, D, E\n"
    );
    assert_eq!(
        ok(
            "select a, '/', b from text.md join short.md where paragraph(a) item(b) limit 1",
            false
        ),
        "- abcdefghijklmnop/A\n"
    );
    for bad in [
        "select this",
        "select a.text from short.md a",
        "select ellipsis",
        "select ellipsis(-1)",
        "select title(unknown)",
        "select count(a, b)",
    ] {
        assert!(run(bad, false).is_err(), "{bad}");
    }
}

#[test]
fn reduces_subtasks_of_parent_tasks() {
    let args: Vec<String> = "select count, ':', ellipsis(100, '/') where count > 3"
        .split_whitespace()
        .map(str::to_string)
        .collect();
    let q = query::parse(&args, true).unwrap();
    let mut e = Engine::new();
    let rows = e
        .execute(&q, |_| {
            Ok(vec![ast::parse(
                "tasks.tmd",
                "- [ ] Group\n  - [ ] One\n  - [ ] Two\n  - [ ] Three\n  - [ ] Four\n",
            )])
        })
        .unwrap();
    assert_eq!(e.render(&q, &rows), "- [ ] 4:One/Two/Three/Four\n");
}
