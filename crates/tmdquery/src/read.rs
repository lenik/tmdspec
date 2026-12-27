// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use crate::index::Doc;
use crate::select::*;
use crate::util::*;
use serde::Serialize;
use serde_json::json;
use std::collections::BTreeSet;
use std::io::IsTerminal;
use tmd_core::outline::{contains, lines, state_mark, NodeKind};
use tmd_core::{Task, TaskState};

pub fn task<'a>(d: &'a Doc, line: usize) -> &'a Task {
    d.doc
        .tasks
        .iter()
        .find(|t| t.line == line)
        .expect("selected task exists")
}

pub fn task_text(d: &Doc, line: usize, long: bool) -> String {
    let t = task(d, line);
    let number = d
        .nodes
        .iter()
        .find(|n| n.line == line)
        .map(|n| n.number.as_str())
        .unwrap_or("");
    if long {
        format!(
            "{}:{}  :{}  {} {}",
            d.display,
            t.line,
            number,
            state_mark(t.state),
            t.text
        )
    } else {
        format!(
            "{}  :{}  {} {}",
            d.display,
            number,
            state_mark(t.state),
            t.text
        )
    }
}

pub fn compare_tasks(a: (&Doc, &Task), b: (&Doc, &Task), key: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    let order = match key {
        "priority" => a.1.priority.unwrap_or(9).cmp(&b.1.priority.unwrap_or(9)),
        "due" => match (task_due(a.1), task_due(b.1)) {
            (Some(x), Some(y)) => x.cmp(&y),
            (Some(_), None) => Ordering::Less,
            (None, Some(_)) => Ordering::Greater,
            (None, None) => Ordering::Equal,
        },
        "state" => state_order(a.1.state).cmp(&state_order(b.1.state)),
        "name" => a.1.text.to_lowercase().cmp(&b.1.text.to_lowercase()),
        "created" => {
            let ca = a.1.lifecycle.as_ref().and_then(|l| l.created.as_ref());
            let cb = b.1.lifecycle.as_ref().and_then(|l| l.created.as_ref());
            ca.cmp(&cb)
        }
        _ => Ordering::Equal,
    };
    order
        .then_with(|| a.0.path.cmp(&b.0.path))
        .then_with(|| a.1.line.cmp(&b.1.line))
}

pub fn state_order(s: TaskState) -> u8 {
    match s {
        TaskState::Open => 0,
        TaskState::Done => 1,
        TaskState::Closed => 2,
        TaskState::Canceled => 3,
    }
}

pub fn validate_sort(key: &str) -> Result<()> {
    match key {
        "outline" | "priority" | "due" | "state" | "name" | "created" => Ok(()),
        _ => Err(format!("unknown sort key: {key}")),
    }
}

pub fn ls(ctx: &Context, sels: &[Selection]) -> Result<i32> {
    let a = &ctx.args;
    if a.has("--docs") && a.has("--tasks") {
        return Err("--docs and --tasks cannot be combined".into());
    }
    let show_tasks = !a.has("--docs") && (a.has("--tasks") || ctx.has_item_filters()?);
    let limit = a.num("--limit", usize::MAX)?;
    let long = a.has("--long");

    if show_tasks {
        let mut tasks = selected_tasks(ctx, sels);
        if let Some(key) = a.get("--sort") {
            validate_sort(key)?;
            tasks.sort_by(|x, y| compare_tasks(*x, *y, key));
        }
        if a.has("--reverse") {
            tasks.reverse();
        }
        tasks.truncate(limit);
        if a.has("--json") {
            let v: Vec<_> = tasks
                .iter()
                .filter_map(|(d, t)| task_json(d, t.line))
                .collect();
            json(&v)?;
        } else {
            for (d, t) in tasks {
                line(task_text(d, t.line, long));
            }
        }
        return Ok(0);
    }

    let mut docs: Vec<&Selection> = sels.iter().collect();
    if a.has("--time") {
        docs.sort_by(|x, y| ctx.docs[y.doc].modified.cmp(&ctx.docs[x.doc].modified));
    } else if a.has("--size") {
        docs.sort_by(|x, y| ctx.docs[y.doc].size.cmp(&ctx.docs[x.doc].size));
    } else if let Some(key) = a.get("--sort") {
        validate_sort(key)?;
        if key != "name" && key != "outline" {
            return Err(format!("--sort {key} requires --tasks"));
        }
    }
    if a.has("--reverse") {
        docs.reverse();
    }
    docs.truncate(limit);
    if a.has("--json") {
        let v: Vec<_> = docs
            .iter()
            .map(|s| {
                let d = &ctx.docs[s.doc];
                json!({
                    "path": d.display,
                    "size": d.size,
                    "modified": local_time(d.modified),
                    "tasks": d.doc.tasks.len(),
                    "open": d.doc.tasks.iter().filter(|t| t.state == TaskState::Open).count(),
                })
            })
            .collect();
        json(&v)?;
        return Ok(0);
    }
    for s in docs {
        let d = &ctx.docs[s.doc];
        if long {
            let open = d
                .doc
                .tasks
                .iter()
                .filter(|t| t.state == TaskState::Open)
                .count();
            line(format!(
                "{:>8}  {}  {:>3}/{} open  {}",
                d.size,
                local_time(d.modified),
                open,
                d.doc.tasks.len(),
                d.display
            ));
        } else {
            line(&d.display);
        }
    }
    Ok(0)
}

pub fn tree(ctx: &Context, sels: &[Selection]) -> Result<i32> {
    let a = &ctx.args;
    let max_depth = a.num("--depth", usize::MAX)?;
    let long = a.has("--long");
    let mut json_docs = Vec::new();
    let mut wrote = false;
    let mut tree_map = TreeMap::default();

    for s in sels {
        let d = &ctx.docs[s.doc];
        let mut visible = BTreeSet::new();
        for (i, n) in d.nodes.iter().enumerate() {
            let included = if s.whole {
                true
            } else {
                s.nodes.iter().any(|&sel| contains(&d.nodes, sel, i))
            };
            if included {
                // State filters narrow the task list; retain headings only if
                // they contain a matching task.
                let tf = TaskFilter::new(a)?;
                if tf.active() || ctx.exact.is_some() {
                    let keep = match n.kind {
                        NodeKind::Task => s.tasks.binary_search(&n.line).is_ok(),
                        NodeKind::Heading => {
                            s.nodes.contains(&i)
                                || s.tasks.iter().any(|l| *l > n.line && *l <= n.end_line)
                        }
                    };
                    if !keep {
                        continue;
                    }
                }
                visible.insert(i);
            }
        }
        // Include ancestors as context for filtered items.
        let initial: Vec<usize> = visible.iter().copied().collect();
        for i in initial {
            let mut p = d.nodes[i].parent;
            while let Some(parent) = p {
                visible.insert(parent);
                p = d.nodes[parent].parent;
            }
        }
        // Derive heading states before limiting depth, using the tasks in this tree.
        let states = tree_states(d, &visible);
        tree_map.heading_children.clear();
        if mdquery::preview::enabled() {
            for &i in &visible {
                let n = &d.nodes[i];
                if n.kind == NodeKind::Heading {
                    let children = visible
                        .iter()
                        .filter(|&&c| {
                            d.nodes[c].kind == NodeKind::Task
                                && d.nodes[c].line > n.line
                                && d.nodes[c].line <= n.end_line
                        })
                        .map(|&c| d.nodes[c].line)
                        .collect();
                    tree_map.heading_children.insert(i, children);
                }
            }
        }
        visible.retain(|&i| d.nodes[i].depth < max_depth);

        if a.has("--json") {
            let nodes: Vec<_> = visible
                .iter()
                .map(|&i| {
                    let n = &d.nodes[i];
                    let state = states.get(&i).copied();
                    json!({
                        "kind": n.kind,
                        "outline": n.number,
                        "line": n.line,
                        "text": n.text,
                        "state": state,
                        "parent": n.parent.and_then(|p| d.nodes.get(p)).map(|p| p.number.clone()),
                    })
                })
                .collect();
            json_docs.push(json!({"path": d.display, "outline": nodes}));
            continue;
        }

        if wrote {
            tree_map.write("");
        }
        wrote = true;
        tree_map.write(&format!("<!-- {} -->", d.display));
        let roots: Vec<usize> = visible
            .iter()
            .copied()
            .filter(|&i| d.nodes[i].parent.is_none())
            .collect();
        for &r in &roots {
            render_tree(d, r, &visible, &states, 0, long, &mut tree_map);
        }
    }
    if a.has("--json") {
        json(&json_docs)?;
    } else {
        mdquery::preview::save(&tree_map.entries)?;
    }
    Ok(0)
}

#[derive(Default)]
struct TreeMap {
    lines: usize,
    entries: Vec<serde_json::Value>,
    heading_children: std::collections::BTreeMap<usize, Vec<usize>>,
}

impl TreeMap {
    fn write(&mut self, text: &str) {
        line(text);
        self.lines += 1 + text.bytes().filter(|&b| b == b'\n').count();
    }
}

fn tree_states(d: &Doc, visible: &BTreeSet<usize>) -> std::collections::BTreeMap<usize, TaskState> {
    let mut states = std::collections::BTreeMap::new();
    let mut derived = std::collections::BTreeMap::<usize, TaskState>::new();
    for &i in visible {
        if d.nodes[i].kind != NodeKind::Task {
            continue;
        }
        let state = task(d, d.nodes[i].line).state;
        states.insert(i, state);
        let mut parent = d.nodes[i].parent;
        while let Some(p) = parent {
            if d.nodes[p].kind == NodeKind::Heading {
                derived
                    .entry(p)
                    .and_modify(|current| {
                        if *current != state {
                            *current = TaskState::Open;
                        }
                    })
                    .or_insert(state);
            }
            parent = d.nodes[p].parent;
        }
    }
    for &i in visible {
        if d.nodes[i].kind == NodeKind::Heading {
            states.insert(i, derived.get(&i).copied().unwrap_or(TaskState::Open));
        }
    }
    states
}

fn render_tree(
    d: &Doc,
    i: usize,
    visible: &BTreeSet<usize>,
    states: &std::collections::BTreeMap<usize, TaskState>,
    depth: usize,
    long: bool,
    map: &mut TreeMap,
) {
    let n = &d.nodes[i];
    let location = if long {
        format!(" <!-- line {} -->", n.line)
    } else {
        String::new()
    };
    if mdquery::preview::enabled() {
        if n.kind == NodeKind::Heading {
            let children = map.heading_children.get(&i).cloned().unwrap_or_default();
            map.entries.push(json!({
                "output": map.lines + 1,
                "file": d.display,
                "line": n.line,
                "kind": "heading",
                "children": children,
            }));
        } else {
            map.entries.push(json!({
                "output": map.lines + 1,
                "file": d.display,
                "line": n.line,
                "kind": "task",
            }));
        }
    }
    map.write(&format!(
        "{}- {} {}{}",
        "  ".repeat(depth),
        state_mark(states[&i]),
        n.text,
        location
    ));
    for (c, node) in d.nodes.iter().enumerate() {
        if node.parent == Some(i) && visible.contains(&c) {
            render_tree(d, c, visible, states, depth + 1, long, map);
        }
    }
}

pub fn find(ctx: &Context, sels: &[Selection]) -> Result<i32> {
    let a = &ctx.args;
    let kind = a.get("--type");
    if let Some(k) = kind {
        if !matches!(k, "f" | "d" | "t") {
            return Err(format!("invalid type: {k} (use f, d, or t)"));
        }
    }
    let max = a.num("--max-depth", usize::MAX)?;
    let min = a.num("--min-depth", 0)?;
    let matches_name = |path: &std::path::Path, display: &str| -> bool {
        let name = path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default();
        if let Some(p) = a.get("--name") {
            if !glob(p, &name, false) {
                return false;
            }
        }
        if let Some(p) = a.get("--iname") {
            if !glob(p, &name, true) {
                return false;
            }
        }
        if let Some(p) = a.get("--path") {
            if !glob(p, display, false) && !glob(p, &path.to_string_lossy(), false) {
                return false;
            }
        }
        true
    };

    let mut results: Vec<(String, serde_json::Value)> = Vec::new();
    if kind == Some("d") {
        for (dir, depth) in &ctx.index.dirs {
            if *depth < min || *depth > max {
                continue;
            }
            let display = ctx.scope.display(dir);
            if ctx.has_item_filters()?
                && !sels.iter().any(|s| ctx.docs[s.doc].path.starts_with(dir))
            {
                continue;
            }
            if matches_name(dir, &display) {
                results.push((display.clone(), json!({"type": "d", "path": display})));
            }
        }
    } else {
        for s in sels {
            let d = &ctx.docs[s.doc];
            if d.depth < min || d.depth > max {
                continue;
            }
            if a.has("--empty") && !d.doc.tasks.is_empty() {
                continue;
            }
            if kind == Some("t") {
                for &l in &s.tasks {
                    let t = task(d, l);
                    let name_ok = {
                        let mut ok = true;
                        if let Some(p) = a.get("--name") {
                            ok &= glob(p, &t.text, false);
                        }
                        if let Some(p) = a.get("--iname") {
                            ok &= glob(p, &t.text, true);
                        }
                        if let Some(p) = a.get("--path") {
                            ok &= glob(p, &d.display, false);
                        }
                        ok
                    };
                    if name_ok {
                        let v = serde_json::to_value(task_json(d, l)).map_err(|e| e.to_string())?;
                        results.push((task_text(d, l, false), v));
                    }
                }
            } else if matches_name(&d.path, &d.display) {
                results.push((d.display.clone(), json!({"type": "f", "path": d.display})));
            }
        }
    }
    if a.has("--json") {
        json(&results.into_iter().map(|r| r.1).collect::<Vec<_>>())?;
    } else {
        let sep = if a.has("--print0") { "\0" } else { "\n" };
        for (r, _) in results {
            out(&format!("{r}{sep}"));
        }
    }
    Ok(0)
}

/// Lines included by a selection, for source-oriented commands.
pub fn selected_lines(d: &Doc, s: &Selection) -> BTreeSet<usize> {
    let mut out = BTreeSet::new();
    let count = lines(&d.doc.source).len();
    if s.whole {
        out.extend(1..=count);
    } else {
        for &i in &s.nodes {
            let n = &d.nodes[i];
            out.extend(n.line..=n.end_line);
        }
    }
    out
}

pub fn grep(ctx: &Context, sels: &[Selection]) -> Result<i32> {
    let a = &ctx.args;
    let rg = a.command == "rg";
    if a.has("--files") {
        let mut files = Vec::new();
        for s in sels {
            let d = &ctx.docs[s.doc];
            if glob_ok(ctx, d) {
                files.push(d.display.clone());
            }
        }
        if a.has("--json") {
            json(&files)?;
        } else {
            for f in files {
                line(f);
            }
        }
        return Ok(0);
    }

    let mut patterns: Vec<String> = a.all("--regexp").into_iter().map(str::to_string).collect();
    if !a.positional.is_empty() {
        if !patterns.is_empty() {
            return Err(format!(
                "{}: unexpected argument: {}",
                a.command, a.positional[0]
            ));
        }
        if a.positional.len() > 1 {
            return Err(format!(
                "{}: unexpected argument: {} (use a path filter to select documents)",
                a.command, a.positional[1]
            ));
        }
        patterns.push(a.positional[0].clone());
    }
    if patterns.is_empty() {
        return Err(format!("{}: missing search pattern", a.command));
    }
    let insensitive = if a.has("--case-sensitive") {
        false
    } else if a.has("--ignore-case") {
        true
    } else if rg || a.has("--smart-case") {
        !patterns.iter().any(|p| p.chars().any(char::is_uppercase))
    } else {
        false
    };
    let mut combined = patterns
        .iter()
        .map(|p| {
            if a.has("--fixed-strings") {
                regex::escape(p)
            } else {
                format!("(?:{p})")
            }
        })
        .collect::<Vec<_>>()
        .join("|");
    if a.has("--word-regexp") {
        combined = format!(r"\b(?:{combined})\b");
    }
    let re = regex::RegexBuilder::new(&combined)
        .case_insensitive(insensitive)
        .build()
        .map_err(|e| format!("invalid regular expression: {e}"))?;

    let context = a.num("--context", 0)?;
    let before = a.num("--before-context", context)?;
    let after = a.num("--after-context", context)?;
    let max = a.num("--max-count", usize::MAX)?;
    let color = match a.get("--color").unwrap_or("auto") {
        "auto" => std::io::stdout().is_terminal() && std::env::var_os("NO_COLOR").is_none(),
        "always" => true,
        "never" => false,
        other => return Err(format!("invalid color mode: {other}")),
    };
    let tf = TaskFilter::new(a)?;
    let mut any = false;
    let mut records = Vec::new();
    let mut printed_group = false;

    for s in sels {
        let d = &ctx.docs[s.doc];
        if !glob_ok(ctx, d) {
            continue;
        }
        let ls = lines(&d.doc.source);
        let mut allowed = selected_lines(d, s);
        if a.has("--tasks") || tf.active() {
            allowed.retain(|l| s.tasks.binary_search(l).is_ok());
        }
        let mut matched = Vec::new();
        for &l in &allowed {
            if matched.len() >= max {
                break;
            }
            let hit = re.is_match(ls[l - 1]) != a.has("--invert-match");
            if hit {
                matched.push(l);
            }
        }
        if !matched.is_empty() {
            any = true;
        }
        if a.has("--quiet") {
            continue;
        }
        if a.has("--count") {
            if a.has("--json") {
                records.push(json!({"path": d.display, "count": matched.len()}));
            } else if a.has("--no-filename") {
                line(matched.len().to_string());
            } else {
                line(format!("{}:{}", d.display, matched.len()));
            }
            continue;
        }
        if a.has("--files-with-matches") || a.has("--files-without-match") {
            let show = if a.has("--files-with-matches") {
                !matched.is_empty()
            } else {
                matched.is_empty()
            };
            if show {
                if a.has("--json") {
                    records.push(json!({"path": d.display}));
                } else {
                    line(&d.display);
                }
            }
            continue;
        }

        let matched_set: BTreeSet<usize> = matched.iter().copied().collect();
        let mut display = BTreeSet::new();
        for &m in &matched {
            let start = m.saturating_sub(before).max(1);
            let end = m.saturating_add(after).min(ls.len());
            for l in start..=end {
                if allowed.contains(&l) {
                    display.insert(l);
                }
            }
        }
        let mut previous = 0;
        for l in display {
            let text = ls[l - 1];
            let is_match = matched_set.contains(&l);
            if a.has("--json") {
                records.push(json!({
                    "path": d.display,
                    "line": l,
                    "text": text,
                    "match": is_match,
                }));
                continue;
            }
            if (before > 0 || after > 0) && printed_group && previous + 1 != l {
                line("--");
            }
            previous = l;
            printed_group = true;
            let sep = if is_match { ':' } else { '-' };
            let mut prefix = String::new();
            if !a.has("--no-filename") {
                prefix.push_str(&d.display);
                prefix.push(sep);
            }
            if !a.has("--no-line-number") {
                prefix.push_str(&format!("{l}{sep}"));
            }
            if a.has("--only-matching") {
                if is_match && !a.has("--invert-match") {
                    for m in re.find_iter(text) {
                        line(format!("{prefix}{}", highlight(m.as_str(), color)));
                    }
                }
            } else if color && is_match && !a.has("--invert-match") {
                let rendered =
                    re.replace_all(text, |caps: &regex::Captures| highlight(&caps[0], true));
                line(format!("{prefix}{rendered}"));
            } else {
                line(format!("{prefix}{text}"));
            }
        }
    }
    if a.has("--json") && !a.has("--quiet") {
        json(&records)?;
    }
    Ok(if any { 0 } else { 1 })
}

fn highlight(s: &str, color: bool) -> String {
    if color {
        format!("\x1b[1;31m{s}\x1b[0m")
    } else {
        s.to_string()
    }
}

fn glob_ok(ctx: &Context, d: &Doc) -> bool {
    match ctx.args.get("--glob") {
        None => true,
        Some(g) => {
            let name = d
                .path
                .file_name()
                .map(|n| n.to_string_lossy().into_owned())
                .unwrap_or_default();
            glob(g, &name, false) || glob(g, &d.display, false)
        }
    }
}

#[derive(Default, Clone, Serialize)]
pub struct Counts {
    pub docs: usize,
    pub root_tasks: usize,
    pub tasks: usize,
    pub open: usize,
    pub completed: usize,
    pub closed: usize,
    pub canceled: usize,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub lines: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub words: Option<usize>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub bytes: Option<usize>,
}

fn count(d: &Doc, s: &Selection, with_lines: bool) -> Counts {
    let mut c = Counts {
        docs: 1,
        ..Counts::default()
    };
    for &l in &s.tasks {
        let t = task(d, l);
        c.tasks += 1;
        if is_root_task(d, l) {
            c.root_tasks += 1;
        }
        match t.state {
            TaskState::Open => c.open += 1,
            TaskState::Done => c.completed += 1,
            TaskState::Closed => c.closed += 1,
            TaskState::Canceled => c.canceled += 1,
        }
    }
    if with_lines {
        let ls: Vec<&str> = d.doc.source.split_inclusive('\n').collect();
        let selected = selected_lines(d, s);
        let text: String = selected
            .iter()
            .filter_map(|l| ls.get(l - 1).copied())
            .collect();
        c.lines = Some(selected.len());
        c.words = Some(text.split_whitespace().count());
        c.bytes = Some(text.len());
    }
    c
}

fn add_counts(a: &mut Counts, b: &Counts) {
    a.docs += b.docs;
    a.root_tasks += b.root_tasks;
    a.tasks += b.tasks;
    a.open += b.open;
    a.completed += b.completed;
    a.closed += b.closed;
    a.canceled += b.canceled;
    if b.lines.is_some() {
        a.lines = Some(a.lines.unwrap_or(0) + b.lines.unwrap_or(0));
        a.words = Some(a.words.unwrap_or(0) + b.words.unwrap_or(0));
        a.bytes = Some(a.bytes.unwrap_or(0) + b.bytes.unwrap_or(0));
    }
}

pub fn wc(ctx: &Context, sels: &[Selection]) -> Result<i32> {
    let a = &ctx.args;
    let mut total = Counts::default();
    if a.has("--lines") {
        total.lines = Some(0);
        total.words = Some(0);
        total.bytes = Some(0);
    }
    let mut rows = Vec::new();
    for s in sels {
        let c = count(&ctx.docs[s.doc], s, a.has("--lines"));
        add_counts(&mut total, &c);
        rows.push((ctx.docs[s.doc].display.clone(), c));
    }
    if a.has("--json") {
        if a.has("--per-file") {
            let files: Vec<_> = rows
                .iter()
                .map(|(p, c)| json!({"path": p, "counts": c}))
                .collect();
            json(&json!({"files": files, "total": total}))?;
        } else {
            json(&total)?;
        }
        return Ok(0);
    }

    let all = a.has("--all");
    let mut header = vec!["docs", "root", "tasks"];
    if all {
        header.extend(["open", "completed", "closed", "canceled"]);
    }
    if a.has("--lines") {
        header.extend(["lines", "words", "bytes"]);
    }
    let print_row = |values: Vec<String>, suffix: &str| {
        let mut s = values
            .iter()
            .enumerate()
            .map(|(i, v)| {
                let width = header[i].len().max(5);
                format!("{v:>width$}")
            })
            .collect::<Vec<_>>()
            .join("  ");
        if !suffix.is_empty() {
            s.push_str("  ");
            s.push_str(suffix);
        }
        line(s);
    };
    let values = |c: &Counts| {
        let mut v = vec![c.docs, c.root_tasks, c.tasks];
        if all {
            v.extend([c.open, c.completed, c.closed, c.canceled]);
        }
        if a.has("--lines") {
            v.extend([
                c.lines.unwrap_or(0),
                c.words.unwrap_or(0),
                c.bytes.unwrap_or(0),
            ]);
        }
        v.into_iter().map(|n| n.to_string()).collect::<Vec<_>>()
    };
    print_row(header.iter().map(|s| s.to_string()).collect(), "");
    if a.has("--per-file") {
        for (p, c) in &rows {
            print_row(values(c), p);
        }
        print_row(values(&total), "total");
    } else {
        print_row(values(&total), "");
    }
    Ok(0)
}

/// Source text for the selected content.
pub fn content(d: &Doc, s: &Selection, args: &crate::args::Args) -> Result<String> {
    let tf = TaskFilter::new(args)?;
    if s.whole && !tf.active() {
        return Ok(d.doc.source.clone());
    }
    let mut selected = selected_lines(d, s);
    if tf.active() {
        // Keep selected tasks and their notes, excluding other tasks.
        let mut keep = BTreeSet::new();
        for &l in &s.tasks {
            keep.insert(l);
        }
        selected.retain(|l| keep.contains(l));
    }
    let chunks: Vec<&str> = d.doc.source.split_inclusive('\n').collect();
    let mut out = String::new();
    for l in selected {
        if let Some(c) = chunks.get(l - 1) {
            out.push_str(c);
            if !c.ends_with('\n') {
                out.push('\n');
            }
        }
    }
    Ok(out)
}

pub fn cat(ctx: &Context, sels: &[Selection]) -> Result<i32> {
    let mut records = Vec::new();
    for (i, s) in sels.iter().enumerate() {
        let d = &ctx.docs[s.doc];
        let text = content(d, s, &ctx.args)?;
        if ctx.args.has("--json") {
            records.push(json!({"path": d.display, "content": text}));
            continue;
        }
        if sels.len() > 1 {
            if i > 0 {
                line("");
            }
            line(format!("==> {} <==", d.display));
        }
        if ctx.args.has("--line-number") {
            let tf = TaskFilter::new(&ctx.args)?;
            let ls = lines(&d.doc.source);
            let mut selected = selected_lines(d, s);
            if tf.active() {
                selected.retain(|l| s.tasks.binary_search(l).is_ok());
            }
            for l in selected {
                line(format!("{l:>6}  {}", ls[l - 1]));
            }
        } else {
            out(&text);
        }
    }
    if ctx.args.has("--json") {
        json(&records)?;
    }
    Ok(0)
}

pub fn sort_compare(a: &Task, b: &Task, key: &str) -> std::cmp::Ordering {
    use std::cmp::Ordering;
    match key {
        "priority" => a.priority.unwrap_or(9).cmp(&b.priority.unwrap_or(9)),
        "due" => match (task_due(a), task_due(b)) {
            (Some(x), Some(y)) => x.cmp(&y),
            (Some(_), None) => Ordering::Less,
            (None, Some(_)) => Ordering::Greater,
            (None, None) => Ordering::Equal,
        },
        "state" => state_order(a.state).cmp(&state_order(b.state)),
        "name" => a.text.to_lowercase().cmp(&b.text.to_lowercase()),
        "created" => {
            let ca = a.lifecycle.as_ref().and_then(|l| l.created.as_ref());
            let cb = b.lifecycle.as_ref().and_then(|l| l.created.as_ref());
            ca.cmp(&cb)
        }
        _ => Ordering::Equal,
    }
}
