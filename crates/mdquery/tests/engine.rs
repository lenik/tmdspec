// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use mdquery::ast::{self, Ast};
use mdquery::cost;
use mdquery::query::{self, Engine};
use serde_json::Value;

fn args(s: &str) -> Vec<String> {
    let mut out = Vec::new();
    let mut current = String::new();
    let mut quoted = false;
    for c in s.chars() {
        if c == '\'' {
            quoted = !quoted;
        }
        if c.is_whitespace() && !quoted {
            if !current.is_empty() {
                out.push(std::mem::take(&mut current));
            }
        } else {
            current.push(c);
        }
    }
    if !current.is_empty() {
        out.push(current);
    }
    out
}

const LEFT: &str = "---
tags: [whole]
---
# Alpha #alpha

## Details

- One
- Two

# Beta

Three *three*.
";

fn document(name: &str) -> Ast {
    match name {
        "a.md" => ast::parse(name, "- Red\n- Green\n- Green\n"),
        "b.md" => ast::parse(name, "- Green\n- Blue\n"),
        "large.md" => {
            let mut s = String::new();
            for i in 0..300 {
                s.push_str(&format!("Paragraph {i}\n\n"));
            }
            ast::parse(name, &s)
        }
        "empty.md" => ast::parse(name, ""),
        "tasks.tmd" => ast::parse(
            name,
            "# Tasks #work\n\n- [ ] First #work @alice [ priority:: 2 ] [ due:: 2026-01-02 ] ^first\n- [x] Second [ priority:: 1 ] ^second\n- [ ] Third [ due:: 2026-01-10 ] ^third\n",
        ),
        _ => ast::parse("left.md", LEFT),
    }
}

fn run_with(s: &str, tmd: bool) -> Result<String, String> {
    let q = query::parse(&args(s), tmd)?;
    let mut e = Engine::new();
    e.now = query::parse_day("2026-01-01").unwrap();
    let rows = e.execute(&q, |name| Ok(vec![document(name)]))?;
    Ok(e.render(&q, &rows))
}

fn run(s: &str) -> String {
    run_with(s, false).unwrap_or_else(|e| panic!("{s}: {e}"))
}

fn describe(s: &str, tmd: bool) -> Value {
    let q = query::parse(&args(s), tmd).unwrap();
    Engine::new()
        .describe(&q, |name| Ok(vec![document(name)]))
        .unwrap_or_else(|e| panic!("{s}: {e}"))
}

#[test]
fn percent_tags_are_equivalent_to_hash_tags() {
    for (percent, hash) in [
        (
            "select text from %alpha where header",
            "select text from #alpha where header",
        ),
        (
            "select text where header %alpha",
            "select text where header #alpha",
        ),
        (
            "select text from %whole, %alpha where header",
            "select text from #whole, #alpha where header",
        ),
        (
            "select text(a), text(b) from %alpha a join %whole b where header(a) header(b)",
            "select text(a), text(b) from #alpha a join #whole b where header(a) header(b)",
        ),
    ] {
        assert_eq!(run(percent), run(hash), "{percent}");
        assert!(!run(percent).is_empty(), "{percent}");
    }
    assert_eq!(
        run_with("select title from %work where %work", true).unwrap(),
        run_with("select title from #work where #work", true).unwrap()
    );
    assert_eq!(run("select '%alpha' where header level == 2"), "- %alpha\n");
    for action in ["tag", "untag"] {
        let q = query::parse(&args(&format!("{action} %work where %alpha")), true).unwrap();
        assert_eq!(q.action_args, vec!["#work"]);
    }
}

#[test]
fn rejects_empty_tags() {
    for s in ["echo from %", "echo from #", "echo where %", "echo where #"] {
        assert!(query::parse(&args(s), false).is_err(), "{s}");
    }
}

#[test]
fn evaluates_boolean_precedence_and_implicit_and() {
    assert_eq!(
        run("select text where header level == 1 or header level == 2"),
        "- Alpha #alpha\n- Details\n- Beta\n"
    );
    assert_eq!(
        run("select text where header ( level == 2 or text == Beta )"),
        "- Details\n- Beta\n"
    );
    assert_eq!(
        run("select text where header not ( level == 1 or level == 2 )"),
        ""
    );
    assert_eq!(
        run("select text where paragraph text contains THREE"),
        "- Three three.\n"
    );
}

#[test]
fn deduplicates_unions_and_handles_empty_sources() {
    assert_eq!(
        run("select text from a.md, a.md where item"),
        "- Red\n- Green\n- Green\n"
    );
    assert_eq!(run("echo from empty.md"), "");
    assert_eq!(
        run("select text(a), text(b) from a.md a left join empty.md b where item(a)"),
        "- Red\n- Green\n- Green\n"
    );
    assert_eq!(run("select text from a.md limit 0"), "");
}

#[test]
fn executes_chained_joins() {
    let out = run(
        "select text(a), '/', text(b), '/', text(c) from a.md a join b.md b on text(a) == text(b) join a.md c on text(b) == text(c) where item(a) item(b) item(c)",
    );
    assert_eq!(
        out,
        "- Green/Green/Green\n- Green/Green/Green\n- Green/Green/Green\n- Green/Green/Green\n"
    );
}

#[test]
fn tmdquery_filters_tasks_and_sorts_missing_values_last() {
    assert_eq!(
        run_with("select id, title from tasks.tmd order by priority", true).unwrap(),
        "- [ ] Second ^second\n- [ ] First #work @alice ^first\n- [ ] Third ^third\n"
    );
    assert_eq!(
        run_with("select title from tasks.tmd where due within 3d", true).unwrap(),
        "- [ ] First #work @alice\n"
    );
    assert_eq!(
        run_with("select title from tasks.tmd where due == null", true).unwrap(),
        "- [ ] Second\n"
    );
    assert_eq!(
        run_with(
            "select ROWNUM, state, title from tasks.tmd where done",
            true
        )
        .unwrap(),
        "1. [x] Second\n"
    );
}

#[test]
fn describes_cartesian_products_without_applying_limit_to_cost() {
    let plan = describe(
        "select text(a), text(b) from large.md a join large.md b limit 5",
        false,
    );
    assert_eq!(plan["expensive"], true);
    assert_eq!(plan["estimated_rows"], 5);
    assert!(!plan["warnings"].as_array().unwrap().is_empty());
    let join = plan["steps"]
        .as_array()
        .unwrap()
        .iter()
        .find(|s| s["operation"] == "cartesian product")
        .unwrap();
    let left = join["left_rows"].as_u64().unwrap();
    let right = join["right_rows"].as_u64().unwrap();
    assert!(left >= 300);
    assert_eq!(join["cost"].as_u64().unwrap(), left * right);
    assert!(plan["estimated_cost"].as_f64().unwrap() > cost::COST_THRESHOLD);
    let text = cost::render(&plan);
    assert!(text.contains("# Query plan"));
    assert!(text.contains("cartesian product"));
    assert!(text.contains("Warning:"));
}

#[test]
fn describes_hash_joins_using_matching_values() {
    let plan = describe(
        "select text(a), text(b) from a.md a join b.md b on text(a) == text(b) where item(a) item(b)",
        false,
    );
    let join = &plan["steps"][2];
    assert_eq!(join["operation"], "hash join");
    assert_eq!(join["estimated_rows"], 2);
    assert_eq!(plan["expensive"], false);
    assert_eq!(plan["steps"][0]["prefiltered"], true);
}

#[test]
fn describes_nested_loops_and_outer_joins() {
    let plan = describe(
        "select text(a) from a.md a join b.md b on line(a) < line(b) where item(a) item(b)",
        false,
    );
    assert_eq!(plan["steps"][2]["operation"], "nested loop join");
    assert_eq!(plan["steps"][2]["cost"], 6);

    let outer = describe(
        "select text(a) from empty.md a right join b.md b where item(a)",
        false,
    );
    assert_eq!(outer["steps"][2]["join"], "right");
    assert_eq!(outer["steps"][0]["prefiltered"], false);
    assert_eq!(
        outer["steps"][2]["estimated_rows"],
        outer["steps"][1]["estimated_rows"]
    );
}

#[test]
fn description_loads_each_source_once_and_counts_only_tasks_for_tmd() {
    let q = query::parse(
        &args("select title(a) from tasks.tmd a join tasks.tmd b join tasks.tmd c"),
        true,
    )
    .unwrap();
    let mut loads = 0;
    let plan = Engine::new()
        .describe(&q, |name| {
            loads += 1;
            Ok(vec![document(name)])
        })
        .unwrap();
    assert_eq!(loads, 1);
    assert_eq!(plan["steps"][0]["scanned_nodes"], 3);
    assert_eq!(plan["estimated_rows"], 27);
}

#[test]
fn description_reports_invalid_conditions_and_loading_errors() {
    let q = query::parse(&args("echo where level == wrong"), false).unwrap();
    assert!(Engine::new()
        .describe(&q, |name| Ok(vec![document(name)]))
        .is_err());
    let q = query::parse(&args("echo from missing.md"), false).unwrap();
    let err = Engine::new()
        .describe(&q, |_| Err("cannot read".into()))
        .unwrap_err();
    assert_eq!(err, "cannot read");
}

#[test]
fn estimates_large_products_without_overflow() {
    let mut s = String::from("echo from large.md a");
    for i in 0..12 {
        s.push_str(&format!(" join large.md b{i}"));
    }
    let plan = describe(&s, false);
    assert_eq!(plan["expensive"], true);
    assert!(plan["estimated_cost"].as_f64().unwrap().is_finite());
}
