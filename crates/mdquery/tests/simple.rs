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
fn selects_whole_lists_and_individual_items() {
    assert_eq!(
        ok("select count, ellipsis 100 where list", false),
        "- 4 Alpha, Beta, Gamma, Delta\n- 1 Nested\n- 4 First #one #two, Second, Third, Fourth\n"
    );
    assert_eq!(
        ok("select text where item and parent == Beta", false),
        "- Nested\n"
    );
    assert_eq!(ok("select first where numbers", false), "");
    assert_eq!(
        ok("select first, last where bullets limit 1", false),
        "- Alpha Delta\n"
    );
}

#[test]
fn supports_space_separated_and_combined_functions() {
    assert_eq!(
        ok("select ellipsis 12 ' / ' reverse where list limit 1", false),
        "- Delta / Gam…\n"
    );
    assert_eq!(
        ok(
            "select upper first tags, count words title where title starts First",
            true
        ),
        "- [ ] ONE 3\n"
    );
    assert_eq!(
        ok("select default 'none' due where title ends Fourth", true),
        "- [ ] none\n"
    );
    assert_eq!(
        ok(
            "select text a, text b from short.md a join text.md b where list a and paragraph b limit 1",
            false
        ),
        ok(
            "select text(a), text(b) from short.md a join text.md b where list(a) and paragraph(b) limit 1",
            false
        )
    );
    assert_eq!(
        ok(
            "select rank priority, title order by rank priority limit 2",
            true
        ),
        "- [ ] 1 Second\n- [ ] 2 First #one #two\n"
    );
    for bad in [
        "select title sort title",
        "select title order title",
        "select ellipsis title",
        "select title having total > 1",
        "select title, total group by state",
        "select total",
    ] {
        assert!(run(bad, true).is_err(), "{bad}");
    }
}

#[test]
fn filters_with_sets_ranges_and_missing_values() {
    assert_eq!(
        ok(
            "select title where priority in 1, 2 order by priority, title",
            true
        ),
        "- [ ] Second\n- [ ] First #one #two\n- [ ] Third\n"
    );
    assert_eq!(
        ok(
            "select title where priority between 2 and 3 and priority not in 3",
            true
        ),
        "- [ ] First #one #two\n- [ ] Third\n"
    );
    assert_eq!(
        ok("select title where priority is null", true),
        "- [ ] Fourth\n"
    );
}

#[test]
fn groups_deduplicates_and_paginates() {
    assert_eq!(
        ok(
            "select priority, total, sum priority, collect title where priority is not null group by priority having total >= 1 order by priority desc",
            true
        ),
        "- [ ] 2 4 First #one #two, Third [ priority:: 2 ]\n- [ ] 1 1 Second [ priority:: 1 ]\n"
    );
    assert_eq!(
        ok("select distinct section where item", false),
        "- Lists\n- Tasks\n"
    );
    assert_eq!(
        ok(
            "select text from short.md where item limit 2 offset 2",
            false
        ),
        "- C\n- D\n"
    );
    assert_eq!(
        ok("select text from short.md where item offset 100", false),
        ""
    );
}
