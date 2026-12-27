// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Append query results to a destination document.

use crate::expr::{self, NODE};
use crate::query::{Engine, Field, NodeRef, Projection, Query, Result, Row};
use std::collections::HashSet;
use std::fs;
use std::io::Write;
use std::path::{Path, PathBuf};
use tmd_core::structure;

pub fn destination(ctx: &crate::locate::Context, dest: &str, tmd: bool) -> Result<PathBuf> {
    let path = if crate::locate::decode(dest).is_some() {
        PathBuf::from(crate::locate::resolve_source(ctx, dest, tmd)?)
    } else {
        let p = if dest == "~" || dest.starts_with("~/") {
            match std::env::var_os("HOME") {
                Some(h) if dest == "~" => PathBuf::from(h),
                Some(h) => PathBuf::from(h).join(&dest[2..]),
                None => PathBuf::from(dest),
            }
        } else {
            PathBuf::from(dest)
        };
        let direct = ctx.cwd.join(&p);
        crate::files::check_playground_path(&direct)?;
        if direct.exists() || p.is_absolute() {
            direct
        } else {
            let mut found: Vec<PathBuf> = ctx
                .roots
                .iter()
                .map(|r| r.join(&p))
                .filter(|r| r.is_file())
                .map(|r| fs::canonicalize(&r).unwrap_or(r))
                .collect();
            found.sort();
            found.dedup();
            match found.len() {
                0 => direct,
                1 => found.remove(0),
                _ => return Err(format!("{dest}: ambiguous destination")),
            }
        }
    };
    crate::files::check_playground_path(&path)?;
    if path.is_dir() {
        return Err(format!("{}: destination is a directory", path.display()));
    }
    if !path.exists() && !tmd_core::scan::is_markdown_ext(&path) {
        return Err(format!(
            "{}: new destination must be a Markdown or TMD document",
            path.display()
        ));
    }
    Ok(if path.exists() {
        fs::canonicalize(&path).map_err(|e| format!("{}: {e}", path.display()))?
    } else {
        path
    })
}

pub fn read(path: &Path) -> Result<Option<String>> {
    match fs::read_to_string(path) {
        Ok(s) => Ok(Some(s)),
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(None),
        Err(e) => Err(format!("{}: {e}", path.display())),
    }
}

fn whole_slots(q: &Query) -> Option<Vec<usize>> {
    if !q.group.is_empty() {
        return None;
    }
    match &q.projection {
        Projection::Full => Some((0..q.sources.len()).collect()),
        Projection::Fields(fields) => {
            if fields.len() == 1 {
                if let Field::Node(name) = &fields[0] {
                    if expr::decode(name).is_none() {
                        let (slot, base) = crate::query::resolve_name(q, name);
                        if base == NODE {
                            return Some(vec![slot]);
                        }
                    }
                }
            }
            None
        }
    }
}

fn dedent(engine: &Engine, r: NodeRef) -> String {
    let doc = &engine.docs[r.doc];
    let n = &doc.nodes[r.node];
    let line_start = doc.source[..n.start]
        .rfind('\n')
        .map(|i| i + 1)
        .unwrap_or(0);
    let before = &doc.source[line_start..n.start];
    let text = doc.outer(r.node);
    let mut lines: Vec<String> = text.lines().map(str::to_string).collect();
    if lines.is_empty() {
        return String::new();
    }
    let prefix = if before.chars().all(|c| c == ' ' || c == '\t') {
        let own: String = lines[0]
            .chars()
            .take_while(|c| *c == ' ' || *c == '\t')
            .collect();
        format!("{before}{own}")
    } else {
        String::new()
    };
    if !prefix.is_empty() {
        for (i, l) in lines.iter_mut().enumerate() {
            if i == 0 {
                *l = l.trim_start_matches([' ', '\t']).to_string();
            } else if let Some(rest) = l.strip_prefix(&prefix) {
                *l = rest.to_string();
            } else {
                // Remove only the indentation that precedes the selected node.
                let removable = before.len();
                if l.is_char_boundary(removable) && l[..removable] == *before {
                    *l = l[removable..].to_string();
                }
            }
        }
    }
    while lines.last().is_some_and(|l| l.trim().is_empty()) {
        lines.pop();
    }
    lines.join("\n")
}

fn ids(source: &str) -> Vec<String> {
    tmd_core::parse(source)
        .tasks
        .into_iter()
        .filter_map(|t| t.id)
        .collect()
}

/// Return the destination content after appending the results, and the number of items.
pub fn append(engine: &Engine, q: &Query, rows: &[Row], before: &str) -> Result<(String, usize)> {
    let mut blocks: Vec<String> = Vec::new();
    if let Some(slots) = whole_slots(q) {
        let mut selected: Vec<NodeRef> = Vec::new();
        for row in rows {
            for &slot in &slots {
                if let Some(r) = row.get(slot).copied().flatten() {
                    if !selected.contains(&r) {
                        selected.push(r);
                    }
                }
            }
        }
        for &r in &selected {
            let contained = selected.iter().any(|&p| {
                p != r
                    && p.doc == r.doc
                    && p.node < r.node
                    && r.node < engine.docs[p.doc].nodes[p.node].subtree_end
            });
            if contained {
                continue;
            }
            let text = if q.tmd {
                let ast = &engine.docs[r.doc];
                let n = &ast.nodes[r.node];
                let doc = tmd_core::parse(&ast.source);
                let outline = tmd_core::outline::outline(&doc);
                if let Some(o) = outline.iter().find(|o| o.line == n.line) {
                    let mut block = structure::extract(&doc, o.line, o.end_line);
                    while block.last().is_some_and(|l| l.trim().is_empty()) {
                        block.pop();
                    }
                    structure::reindent(&block, "").join("\n")
                } else {
                    dedent(engine, r)
                }
            } else {
                dedent(engine, r)
            };
            if !text.trim().is_empty() {
                blocks.push(text);
            }
        }
    } else {
        for (i, row) in rows.iter().enumerate() {
            let mut text = engine.render(q, std::slice::from_ref(row));
            if matches!(&q.projection, Projection::Fields(f) if matches!(f.first(), Some(Field::RowNum)))
            {
                if let Some(rest) = text.strip_prefix("1. ") {
                    let old_indent = "   ";
                    let marker = format!("{}. ", i + 1);
                    let new_indent = " ".repeat(marker.len());
                    let mut parts = rest.split('\n');
                    let mut rebuilt = format!("{marker}{}", parts.next().unwrap_or(""));
                    for line in parts {
                        rebuilt.push('\n');
                        if let Some(l) = line.strip_prefix(old_indent) {
                            rebuilt.push_str(&new_indent);
                            rebuilt.push_str(l);
                        } else {
                            rebuilt.push_str(line);
                        }
                    }
                    text = rebuilt;
                }
            }
            let text = text.trim_end_matches(['\n', '\r']).to_string();
            if !text.trim().is_empty() {
                blocks.push(text);
            }
        }
    }

    if blocks.is_empty() {
        return Ok((before.to_string(), 0));
    }
    if q.tmd {
        let mut used: HashSet<String> = ids(before).into_iter().collect();
        for block in &mut blocks {
            let current = ids(block);
            let mut local = HashSet::new();
            if current
                .iter()
                .any(|id| used.contains(id) || !local.insert(id.clone()))
            {
                let lines: Vec<String> = block.lines().map(str::to_string).collect();
                *block = structure::strip_ids(&lines).join("\n");
            }
            used.extend(ids(block));
        }
    }

    let eol = structure::newline(before);
    let mut out = before.to_string();
    if !out.is_empty() {
        if !out.ends_with('\n') {
            out.push_str(eol);
        }
        let last = before.lines().last().unwrap_or("");
        let adjacent_lists = is_list(last) && is_list(&blocks[0]);
        if !last.trim().is_empty() && !adjacent_lists {
            out.push_str(eol);
        }
    }
    for (i, block) in blocks.iter().enumerate() {
        if i > 0 && !(is_list(&blocks[i - 1]) && is_list(block)) {
            out.push_str(eol);
        }
        for line in block.lines() {
            out.push_str(line);
            out.push_str(eol);
        }
    }
    Ok((out, blocks.len()))
}

fn is_list(s: &str) -> bool {
    let first = s.lines().next().unwrap_or("");
    let t = first.trim_start();
    if t.starts_with("- ") || t.starts_with("* ") || t.starts_with("+ ") {
        return true;
    }
    let digits = t.chars().take_while(|c| c.is_ascii_digit()).count();
    digits > 0 && (t[digits..].starts_with(". ") || t[digits..].starts_with(") "))
}

/// Write Markdown results without applying TMD-specific validation.
pub fn write_markdown(path: &Path, before: Option<&str>, after: &str) -> Result<()> {
    if before == Some(after) {
        return Ok(());
    }
    let err = |e: std::io::Error| format!("{}: {e}", path.display());
    match before {
        Some(old) => {
            let suffix = after
                .strip_prefix(old)
                .ok_or_else(|| format!("{}: cannot append to destination", path.display()))?;
            let mut f = fs::OpenOptions::new()
                .read(true)
                .append(true)
                .open(path)
                .map_err(err)?;
            use std::io::Read;
            let mut current = String::new();
            f.read_to_string(&mut current).map_err(err)?;
            if current != old {
                return Err(format!(
                    "{}: file changed while the command was running",
                    path.display()
                ));
            }
            f.write_all(suffix.as_bytes()).map_err(err)?;
            f.sync_all().map_err(err)
        }
        None => {
            let mut f = fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(path)
                .map_err(err)?;
            f.write_all(after.as_bytes()).map_err(err)?;
            f.sync_all().map_err(err)
        }
    }
}
