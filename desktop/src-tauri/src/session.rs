// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use mdq::ast::Ast;
use mdq::files::{Loader, Options};
use mdq::query::{self, Engine, Field, Projection, Query, Row, Value};
use serde::{Deserialize, Serialize};
use serde_json::{json, Value as Json};
use std::collections::{BTreeMap, HashMap, HashSet};
use std::fs;
use std::path::{Path, PathBuf};
use std::time::Instant;
use tmd_core::{Edit, TaskRef, TaskState};

#[derive(Debug, Clone, Deserialize, Serialize, Default)]
#[serde(rename_all = "camelCase", default)]
pub struct Input {
    pub id: u64,
    pub engine: String,
    pub args: Vec<String>,
    pub project: Option<String>,
    pub paths: Vec<String>,
    pub hidden: bool,
    pub confirmed: bool,
    pub describe: bool,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Target {
    pub file: String,
    pub display: String,
    pub line: usize,
    pub kind: String,
    pub state: Option<String>,
    #[serde(skip)]
    pub start: usize,
    #[serde(skip)]
    pub end: usize,
    #[serde(skip)]
    pub children: Vec<usize>,
}

#[derive(Debug, Clone)]
enum Entry {
    Row(usize),
    Text {
        text: String,
        targets: Vec<Target>,
        markdown: bool,
    },
}

#[derive(Default)]
pub struct Results {
    pub id: u64,
    pub input: Input,
    engine: Option<Engine>,
    query: Option<Query>,
    rows: Vec<Row>,
    entries: Vec<Entry>,
    documents: HashMap<PathBuf, String>,
    pub command: Vec<String>,
    pub pending: bool,
    base: PathBuf,
}

#[derive(Clone)]
struct Change {
    path: PathBuf,
    before: String,
    after: String,
}

#[derive(Default)]
pub struct Session {
    pub results: Results,
    pub limited: bool,
    undo: Vec<Vec<Change>>,
}

fn absolute(base: &Path, file: &str) -> PathBuf {
    tmdq::index::normalize(Path::new(file), base)
}

fn display(base: &Path, path: &Path) -> String {
    path.strip_prefix(base)
        .unwrap_or(path)
        .to_string_lossy()
        .replace('\\', "/")
}

fn state_name(s: TaskState) -> String {
    s.as_str().to_string()
}

fn parse_state(s: &str) -> Result<TaskState, String> {
    match s {
        "open" => Ok(TaskState::Open),
        "done" => Ok(TaskState::Done),
        "closed" => Ok(TaskState::Closed),
        "cancelled" => Ok(TaskState::Canceled),
        _ => Err(format!("unknown task state: {s}")),
    }
}

fn target(doc: &Ast, n: usize, base: &Path) -> Target {
    let node = &doc.nodes[n];
    let path = absolute(base, &doc.file);
    Target {
        file: path.to_string_lossy().to_string(),
        display: display(base, &path),
        line: node.line,
        kind: node.kind.to_string(),
        state: node.task.as_ref().map(|t| state_name(t.state)),
        start: node.start,
        end: node.end,
        children: Vec::new(),
    }
}

fn is_edit(action: &str) -> bool {
    tmdq::args::is_edit(action)
}

struct Prepared {
    args: Vec<String>,
    loader: Loader,
    command: Vec<String>,
}

fn prepare(input: &Input) -> Result<Prepared, String> {
    if input.engine != "mdq" && input.engine != "tmdq" {
        return Err("unknown query language".into());
    }
    let mut options = Options {
        project: input.project.clone().filter(|p| !p.is_empty()),
        paths: input.paths.clone(),
        hidden: input.hidden,
    };
    let mut args = Vec::new();
    let mut rest = Vec::new();
    let mut i = 0;
    while i < input.args.len() {
        let a = &input.args[i];
        i += 1;
        if a == "--" {
            rest.push(a.clone());
            rest.extend(input.args[i..].iter().cloned());
            break;
        }
        match a.as_str() {
            "-C" | "-I" => {
                let v = input
                    .args
                    .get(i)
                    .filter(|v| !v.is_empty())
                    .ok_or_else(|| format!("{a} requires a value"))?;
                i += 1;
                if a == "-C" {
                    options.project = Some(v.clone());
                } else {
                    options.paths.push(v.clone());
                }
            }
            "--hidden" => options.hidden = true,
            "--gui" => return Err("--gui is not available inside the desktop application".into()),
            _ if a.starts_with("-I") && a.len() > 2 => options.paths.push(a[2..].to_string()),
            _ => rest.push(a.clone()),
        }
    }
    args.extend(rest);
    if args.is_empty() {
        return Err("Enter a query.".into());
    }
    let loader = Loader::new(&options)?;
    let mut command = Vec::new();
    if let Some(p) = &options.project {
        command.extend(["-C".to_string(), p.clone()]);
    }
    for p in &options.paths {
        command.extend(["-I".to_string(), p.clone()]);
    }
    if options.hidden {
        command.push("--hidden".into());
    }
    command.extend(args.iter().cloned());
    Ok(Prepared {
        args,
        loader,
        command,
    })
}

/// Find the action without treating option values as actions.
fn action_index(args: &[String]) -> usize {
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        if a == "describe" {
            i += 1;
            continue;
        }
        if matches!(a, "--index-db") {
            i += 2;
            continue;
        }
        if a.starts_with("--") {
            i += 1;
            continue;
        }
        break;
    }
    i
}

impl Session {
    pub fn new(limited: bool) -> Self {
        Self {
            limited,
            ..Self::default()
        }
    }

    pub fn can_undo(&self) -> bool {
        !self.undo.is_empty()
    }

    pub fn execute(&mut self, input: Input) -> Result<Json, String> {
        let started = Instant::now();
        if self.limited && input.engine != "mdq" {
            return Err("mdquery supports only Markdown queries".into());
        }
        mdq::progress::report("parsing", 0, 0, "")?;
        let p = prepare(&input)?;
        let index = action_index(&p.args);
        let action = p
            .args
            .get(index)
            .cloned()
            .ok_or_else(|| "Enter a query.".to_string())?;
        let described = p.args[..index].iter().any(|a| a == "describe");
        let describe = input.describe || described;
        let mut query_args = p.args.clone();
        if described {
            if let Some(pos) = query_args.iter().position(|a| a == "describe") {
                query_args.remove(pos);
            }
        }

        if self.limited
            && (!matches!(action.as_str(), "echo" | "select")
                || query_args.iter().any(|a| a.starts_with("--") || a == "-h"))
        {
            return Err(
                "mdquery supports only read-only echo, select, and describe queries".into(),
            );
        }

        let writes_into = matches!(action.as_str(), "echo" | "select")
            && query::parse(&query_args, input.engine == "tmdq").is_ok_and(|q| q.into.is_some());
        if writes_into && self.limited {
            return Err("mdquery is read-only".into());
        }
        if writes_into && input.engine == "mdq" {
            return Err(
                "use tmdq to write results into a document from the desktop application".into(),
            );
        }
        let structured = (matches!(action.as_str(), "echo" | "select")
            || (input.engine == "tmdq" && matches!(action.as_str(), "agenda" | "count")))
            && !writes_into;
        let has_options = query_args.iter().any(|a| a.starts_with("--") || a == "--");
        if input.engine == "mdq" && (!structured || has_options) {
            return Err(format!("unsupported mdq query: {}", p.args.join(" ")));
        }

        if structured && !has_options {
            return self.structured(input, p, query_args, describe, started);
        }

        // Other tmdq actions use the same implementation as the command line.
        let allowed = matches!(
            action.as_str(),
            "tree" | "grep" | "lint" | "export" | "echo" | "select" | "agenda" | "count" | "edit"
        ) || is_edit(&action);
        if !allowed {
            return Err(format!(
                "{action} is not available in the desktop application"
            ));
        }
        let mut command = p.command.clone();
        if input.describe && !described {
            let pos = command.len() - p.args.len();
            command.insert(pos, "describe".into());
        }
        let modification = is_edit(&action)
            || writes_into
            || (action == "lint" && p.args.iter().any(|a| a == "--fix"))
            || (action == "export"
                && p.args
                    .iter()
                    .any(|a| a == "--output" || a.starts_with("--output=")));
        let mut pending = false;
        if action == "edit" && !describe {
            // Show the selected tasks so they can be edited directly in the results.
            let pos = command
                .iter()
                .position(|a| a == "edit")
                .ok_or("missing edit action")?;
            command[pos] = "echo".into();
            if let Some(i) = command.iter().position(|a| a == "--editor") {
                command.drain(i..(i + 2).min(command.len()));
            }
        } else if modification && !describe {
            if action == "export" {
                return Err(
                    "export to a file is not available here; copy the exported results instead"
                        .into(),
                );
            }
            if action == "lint" {
                command.retain(|a| a != "--fix");
                return Err("run lint without --fix in the desktop application".into());
            }
            pending = true;
            if !command.iter().any(|a| a == "--dry-run") {
                let pos = command.len() - p.args.len();
                command.insert(pos, "--dry-run".into());
            }
        }
        let captured = tmdq::util::capture(&command);
        mdq::progress::report("preparing", 0, 0, "")?;
        let output = String::from_utf8(captured.stdout)
            .map_err(|_| "the exported result is binary; choose a text format".to_string())?;
        let diagnostic = matches!(action.as_str(), "grep" | "lint") && captured.code == 1;
        if captured.code != 0 && !(diagnostic && (captured.stderr.is_empty() || !output.is_empty()))
        {
            let message = if captured.stderr.trim().is_empty() {
                output.trim().to_string()
            } else {
                captured.stderr.trim().to_string()
            };
            return Err(if message.is_empty() {
                format!("{action} stopped with exit status {}", captured.code)
            } else {
                message
            });
        }

        let base = p.loader.cwd.clone();
        let mut results = Results {
            id: input.id,
            input: input.clone(),
            command: p.command.clone(),
            pending,
            base: base.clone(),
            ..Results::default()
        };
        let mut mapping: HashMap<usize, &Json> = HashMap::new();
        for m in &captured.map {
            if let Some(line) = m["output"].as_u64() {
                mapping.insert(line as usize, m);
            }
        }
        let mut parsed: HashMap<PathBuf, Ast> = HashMap::new();
        let tree = action == "tree" && !describe;
        for (i, line) in output.lines().enumerate() {
            if i % 256 == 0 {
                mdq::progress::report("preparing", i, output.len(), "")?;
            }
            let mut targets = Vec::new();
            if let Some(m) = mapping.get(&(i + 1)) {
                if let (Some(file), Some(source_line)) = (m["file"].as_str(), m["line"].as_u64()) {
                    let path = absolute(&base, file);
                    if !parsed.contains_key(&path) {
                        let source = fs::read_to_string(&path)
                            .map_err(|e| format!("{}: {e}", path.display()))?;
                        parsed.insert(
                            path.clone(),
                            mdq::ast::parse(&path.to_string_lossy(), &source),
                        );
                        results.documents.insert(path.clone(), source);
                    }
                    let doc = &parsed[&path];
                    let heading = m["kind"] == "heading";
                    if let Some(n) = doc.nodes.iter().position(|n| {
                        n.line == source_line as usize
                            && if heading {
                                n.kind == "header"
                            } else {
                                n.kind == "task"
                            }
                    }) {
                        let mut t = target(doc, n, &base);
                        if heading {
                            t.kind = "heading".into();
                            t.children = m["children"]
                                .as_array()
                                .map(|a| {
                                    a.iter()
                                        .filter_map(|v| v.as_u64().map(|v| v as usize))
                                        .collect()
                                })
                                .unwrap_or_default();
                            let states: Vec<TaskState> = doc
                                .nodes
                                .iter()
                                .filter(|n| n.kind == "task" && t.children.contains(&n.line))
                                .filter_map(|n| n.task.as_ref().map(|t| t.state))
                                .collect();
                            let common = states
                                .first()
                                .copied()
                                .filter(|first| states.iter().all(|s| s == first))
                                .unwrap_or(TaskState::Open);
                            t.state = Some(state_name(common));
                        }
                        targets.push(t);
                    }
                }
            }
            if tree && line.trim().is_empty() {
                continue;
            }
            if tree && targets.is_empty() && line.starts_with("<!-- ") && line.ends_with(" -->") {
                results.entries.push(Entry::Text {
                    text: line[5..line.len() - 4].to_string(),
                    targets: Vec::new(),
                    markdown: false,
                });
                continue;
            }
            results.entries.push(Entry::Text {
                text: line.to_string(),
                targets,
                markdown: tree,
            });
        }
        let summary = json!({
            "status": "result",
            "id": input.id,
            "total": results.entries.len(),
            "elapsed": started.elapsed().as_millis() as u64,
            "pending": pending,
            "warning": if diagnostic && output.is_empty() && captured.stderr.is_empty() {
                String::new()
            } else {
                captured.stderr.trim().to_string()
            },
            "canUndo": self.can_undo(),
        });
        self.results = results;
        Ok(summary)
    }

    fn structured(
        &mut self,
        input: Input,
        p: Prepared,
        args: Vec<String>,
        describe: bool,
        started: Instant,
    ) -> Result<Json, String> {
        let tmd = input.engine == "tmdq";
        let mut q = query::parse(&args, tmd)?;
        let action = q.action.clone();
        let mut agenda = None;
        if action == "agenda" {
            agenda = Some(match q.action_args.as_slice() {
                [] => 7,
                [days, n] if days == "days" => n
                    .parse::<i64>()
                    .ok()
                    .filter(|n| (0..=36500).contains(n))
                    .ok_or_else(|| format!("invalid number of days: {n}"))?,
                _ => return Err("usage: agenda [days <n>]".into()),
            });
        } else if !q.action_args.is_empty() {
            return Err(format!("unexpected argument: {}", q.action_args[0]));
        }
        let mut engine = Engine::new();
        engine.validate_conditions(&q)?;

        let mut cache: HashMap<String, Vec<Ast>> = HashMap::new();
        let mut documents: HashMap<PathBuf, String> = HashMap::new();
        let base = p.loader.cwd.clone();
        let mut load = |name: &str| -> Result<Vec<Ast>, String> {
            if let Some(docs) = cache.get(name) {
                return Ok(docs.clone());
            }
            let docs = p.loader.load_for(name, tmd)?;
            for d in &docs {
                if tmd {
                    let relevant = match name.strip_prefix('#') {
                        Some(tag) => d.document_has_tag(tag) || !d.tag_roots(tag).is_empty(),
                        None => true,
                    };
                    if relevant {
                        tmd_core::validate::validate(&d.source)
                            .map_err(|e| format!("{}: {e}", d.file))?;
                    }
                }
                documents
                    .entry(absolute(&base, &d.file))
                    .or_insert_with(|| d.source.clone());
            }
            cache.insert(name.to_string(), docs.clone());
            Ok(docs)
        };

        mdq::progress::report("analyzing", 0, 0, "")?;
        let mut analysis = Engine::new();
        let plan = analysis.describe(&q, &mut load)?;
        drop(analysis);
        if describe {
            return Ok(json!({
                "status": "plan",
                "id": input.id,
                "plan": plan,
                "elapsed": started.elapsed().as_millis() as u64,
            }));
        }
        if plan["expensive"].as_bool().unwrap_or(false) && !input.confirmed {
            return Ok(json!({
                "status": "blocked",
                "id": input.id,
                "plan": plan,
                "elapsed": started.elapsed().as_millis() as u64,
            }));
        }
        let limit = q.limit;
        let offset = q.offset;
        if agenda.is_some() {
            q.limit = None;
            q.offset = 0;
        }
        let mut rows = engine.execute(&q, &mut load)?;
        if let Some(days) = agenda {
            let now = engine.now;
            rows.retain(|r| {
                r.first().copied().flatten().is_some_and(|n| {
                    engine
                        .node(n)
                        .task
                        .as_ref()
                        .is_some_and(|t| t.state == TaskState::Open)
                        && matches!(engine.node_value(n, "deadline"), Value::Date(d) if d <= now + days)
                })
            });
            if q.sort.is_empty() {
                rows.sort_by_key(|r| {
                    let n = r[0].unwrap();
                    let d = match engine.node_value(n, "deadline") {
                        Value::Date(d) => d,
                        _ => i64::MAX,
                    };
                    let priority = engine
                        .node(n)
                        .task
                        .as_ref()
                        .and_then(|t| t.priority)
                        .unwrap_or(9);
                    (d, priority)
                });
            }
            rows.drain(..offset.min(rows.len()));
            if let Some(l) = limit {
                rows.truncate(l);
            }
        }
        mdq::progress::report("preparing", rows.len(), rows.len(), "")?;
        let entries = if action == "count" {
            vec![Entry::Text {
                text: rows.len().to_string(),
                targets: Vec::new(),
                markdown: false,
            }]
        } else {
            (0..rows.len()).map(Entry::Row).collect()
        };
        let results = Results {
            id: input.id,
            input: input.clone(),
            engine: Some(engine),
            query: Some(q),
            rows,
            entries,
            documents,
            command: p.command.clone(),
            pending: false,
            base: base.clone(),
        };
        let summary = json!({
            "status": "result",
            "id": input.id,
            "total": results.entries.len(),
            "elapsed": started.elapsed().as_millis() as u64,
            "plan": plan,
            "pending": false,
            "warning": "",
            "canUndo": self.can_undo(),
        });
        self.results = results;
        Ok(summary)
    }

    fn check_id(&self, id: u64) -> Result<(), String> {
        if self.results.id != id {
            return Err("The results have changed. Run the query again.".into());
        }
        Ok(())
    }

    fn row_targets(&self, row: &Row) -> Vec<Target> {
        let (Some(engine), Some(q)) = (&self.results.engine, &self.results.query) else {
            return Vec::new();
        };
        let aggregate = match &q.projection {
            Projection::Fields(fields) => fields.iter().any(|f| match f {
                Field::Node(name) => matches!(
                    mdq::expr::decode(name),
                    Some(mdq::expr::Computed::Aggregate { .. })
                ),
                _ => false,
            }),
            Projection::Full => false,
        };
        let base = self.base();
        let mut seen = HashSet::new();
        let mut out = Vec::new();
        for r in row.iter().flatten() {
            if seen.insert((r.doc, r.node)) {
                let mut t = target(&engine.docs[r.doc], r.node, &base);
                if aggregate || !q.group.is_empty() {
                    t.kind = "aggregate".into();
                }
                out.push(t);
            }
        }
        out
    }

    fn base(&self) -> PathBuf {
        self.results.base.clone()
    }

    fn render_row(&self, index: usize) -> String {
        let r = &self.results;
        let engine = r.engine.as_ref().unwrap();
        let q = r.query.as_ref().unwrap();
        let text = engine.render(q, std::slice::from_ref(&r.rows[index]));
        if let Projection::Fields(fields) = &q.projection {
            if matches!(fields.first(), Some(Field::RowNum)) {
                if let Some(rest) = text.strip_prefix("1. ") {
                    let number = format!("{}. ", index + 1);
                    let extra = " ".repeat(number.len() - 3);
                    let mut out = String::new();
                    for (i, line) in rest.split_inclusive('\n').enumerate() {
                        if i == 0 {
                            out.push_str(&number);
                        } else if !line.trim().is_empty() {
                            out.push_str(&extra);
                        }
                        out.push_str(line);
                    }
                    return out;
                }
            }
        }
        text
    }

    pub fn page(&self, id: u64, offset: usize, limit: usize) -> Result<Json, String> {
        self.check_id(id)?;
        let r = &self.results;
        let start = offset.min(r.entries.len());
        let end = start.saturating_add(limit.min(200)).min(r.entries.len());
        let mut items = Vec::new();
        for i in start..end {
            let (text, targets, markdown) = match &r.entries[i] {
                Entry::Row(row) => {
                    let mut text = self.render_row(*row);
                    // Nested tasks are rendered as separate rows only when queried.
                    if r.input.engine == "tmdq" {
                        text = dedent(&text);
                    }
                    (text, self.row_targets(&r.rows[*row]), true)
                }
                Entry::Text {
                    text,
                    targets,
                    markdown,
                } => (text.clone(), targets.clone(), *markdown),
            };
            let mut depth = 0;
            let mut rendered = text.clone();
            if markdown && matches!(r.entries[i], Entry::Text { .. }) {
                let trimmed = text.trim_start_matches(' ');
                depth = (text.len() - trimmed.len()) / 2;
                rendered = trimmed.to_string();
            }
            let targets: Vec<Json> = targets
                .iter()
                .enumerate()
                .map(|(ti, t)| {
                    let source = r
                        .documents
                        .get(Path::new(&t.file))
                        .and_then(|s| s.get(t.start..t.end))
                        .unwrap_or("");
                    json!({
                        "index": ti,
                        "file": t.file,
                        "display": t.display,
                        "line": t.line,
                        "kind": t.kind,
                        "state": t.state,
                        "editable": !self.limited && t.kind != "aggregate",
                        "source": source,
                    })
                })
                .collect();
            items.push(json!({
                "index": i,
                "text": rendered,
                "markdown": markdown,
                "depth": depth,
                "targets": targets,
            }));
        }
        Ok(json!({ "id": id, "offset": start, "total": r.entries.len(), "items": items }))
    }

    fn targets(&self, index: usize) -> Result<Vec<Target>, String> {
        match self.results.entries.get(index) {
            Some(Entry::Row(row)) => Ok(self.row_targets(&self.results.rows[*row])),
            Some(Entry::Text { targets, .. }) => Ok(targets.clone()),
            None => Err("result does not exist".into()),
        }
    }

    fn get_target(&self, id: u64, index: usize, ti: usize) -> Result<Target, String> {
        self.check_id(id)?;
        self.targets(index)?
            .get(ti)
            .cloned()
            .ok_or_else(|| "this result has no source document".into())
    }

    pub fn document(&self, id: u64, index: usize, ti: usize) -> Result<Json, String> {
        let t = self.get_target(id, index, ti)?;
        let path = PathBuf::from(&t.file);
        let content = fs::read_to_string(&path).map_err(|e| format!("{}: {e}", path.display()))?;
        Ok(json!({
            "file": t.file,
            "display": t.display,
            "line": t.line,
            "content": content,
        }))
    }

    pub fn export(&self, id: u64) -> Result<String, String> {
        self.check_id(id)?;
        let mut out = String::new();
        for (i, entry) in self.results.entries.iter().enumerate() {
            match entry {
                Entry::Row(_) => {
                    let text = self.render_row(i);
                    if !out.is_empty() && self.results.input.engine == "mdq" {
                        out.push('\n');
                    }
                    out.push_str(&text);
                }
                Entry::Text { text, .. } => {
                    out.push_str(text);
                    out.push('\n');
                }
            }
        }
        Ok(out)
    }

    pub fn edit(
        &mut self,
        id: u64,
        index: usize,
        ti: usize,
        operation: &str,
        value: Option<&str>,
    ) -> Result<Input, String> {
        if self.limited {
            return Err("mdquery is read-only".into());
        }
        let t = self.get_target(id, index, ti)?;
        if t.kind == "aggregate" {
            return Err("aggregated results cannot be edited".into());
        }
        let path = PathBuf::from(&t.file);
        let before = self
            .results
            .documents
            .get(&path)
            .cloned()
            .ok_or("source document is missing")?;
        let mut after = before.clone();
        tmd_core::fs::update_file(&path, |doc| {
            if doc.source != before {
                return Err(format!(
                    "{}: the document changed on disk. Run the query again.",
                    t.display
                ));
            }
            match operation {
                "toggle" | "state" => {
                    let next = if operation == "toggle" {
                        if t.state.as_deref() == Some("open") {
                            TaskState::Done
                        } else {
                            TaskState::Open
                        }
                    } else {
                        parse_state(value.unwrap_or(""))?
                    };
                    let lines = if t.kind == "heading" {
                        t.children.clone()
                    } else if t.kind == "task" {
                        vec![t.line]
                    } else {
                        return Err("this result is not a task".into());
                    };
                    for line in lines {
                        tmd_core::apply(
                            doc,
                            Edit::SetState {
                                target: TaskRef::Line { line },
                                state: next,
                            },
                        )?;
                    }
                }
                "replace" => {
                    let value = value.ok_or("missing edited content")?;
                    let mut replacement = value.to_string();
                    if before.contains("\r\n") {
                        replacement = replacement.replace("\r\n", "\n").replace('\n', "\r\n");
                    }
                    let original = &before[t.start..t.end];
                    if original.ends_with('\n')
                        && !replacement.is_empty()
                        && !replacement.ends_with('\n')
                    {
                        replacement.push_str(if before.contains("\r\n") {
                            "\r\n"
                        } else {
                            "\n"
                        });
                    }
                    doc.source.replace_range(t.start..t.end, &replacement);
                }
                "delete" => {
                    let (start, end) = deletion_range(&before, t.start, t.end);
                    doc.source.replace_range(start..end, "");
                }
                _ => return Err(format!("unknown edit operation: {operation}")),
            }
            after = doc.source.clone();
            Ok(())
        })?;
        if before != after {
            self.push_undo(vec![Change {
                path,
                before,
                after,
            }]);
        }
        Ok(self.results.input.clone())
    }

    pub fn delete_many(&mut self, id: u64, indices: &[usize]) -> Result<Input, String> {
        if self.limited {
            return Err("mdquery is read-only".into());
        }
        self.check_id(id)?;
        let mut files: BTreeMap<PathBuf, Vec<(usize, usize)>> = BTreeMap::new();
        for &index in indices {
            let targets = self.targets(index)?;
            let t = targets
                .first()
                .ok_or("this result has no source document")?;
            if t.kind == "aggregate" {
                return Err("aggregated results cannot be deleted".into());
            }
            files
                .entry(PathBuf::from(&t.file))
                .or_default()
                .push((t.start, t.end));
        }
        // Check every document before writing any of them.
        for path in files.keys() {
            let current =
                fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
            if self.results.documents.get(path) != Some(&current) {
                return Err(format!(
                    "{}: the document changed on disk. Run the query again.",
                    path.display()
                ));
            }
        }
        let mut changes = Vec::new();
        let mut failure = None;
        for (path, ranges) in files {
            let before = self.results.documents[&path].clone();
            let mut ranges: Vec<_> = ranges
                .into_iter()
                .map(|(s, e)| deletion_range(&before, s, e))
                .collect();
            ranges.sort_unstable();
            let mut merged: Vec<(usize, usize)> = Vec::new();
            for (s, e) in ranges {
                if let Some(last) = merged.last_mut() {
                    if s <= last.1 {
                        last.1 = last.1.max(e);
                        continue;
                    }
                }
                merged.push((s, e));
            }
            let mut after = before.clone();
            for (s, e) in merged.into_iter().rev() {
                after.replace_range(s..e, "");
            }
            let result = tmd_core::fs::update_file(&path, |doc| {
                if doc.source != before {
                    return Err(format!(
                        "{}: the document changed on disk. Run the query again.",
                        path.display()
                    ));
                }
                doc.source = after.clone();
                Ok(())
            });
            match result {
                Ok(_) => changes.push(Change {
                    path,
                    before,
                    after,
                }),
                Err(e) => {
                    failure = Some(e);
                    break;
                }
            }
        }
        if !changes.is_empty() {
            self.push_undo(changes);
        }
        if let Some(e) = failure {
            return Err(e);
        }
        Ok(self.results.input.clone())
    }

    fn push_undo(&mut self, changes: Vec<Change>) {
        self.undo.push(changes);
        if self.undo.len() > 100 {
            self.undo.remove(0);
        }
    }

    pub fn undo(&mut self) -> Result<Input, String> {
        if self.limited {
            return Err("mdquery is read-only".into());
        }
        let changes = self.undo.last().cloned().ok_or("nothing to undo")?;
        for c in &changes {
            let current =
                fs::read_to_string(&c.path).map_err(|e| format!("{}: {e}", c.path.display()))?;
            if current != c.after {
                return Err(format!(
                    "{}: the document changed after this edit; undo would overwrite those changes",
                    c.path.display()
                ));
            }
        }
        let mut remaining = changes;
        while let Some(c) = remaining.last() {
            let result = tmd_core::fs::update_file(&c.path, |doc| {
                if doc.source != c.after {
                    return Err(format!(
                        "{}: the document changed on disk",
                        c.path.display()
                    ));
                }
                doc.source = c.before.clone();
                Ok(())
            });
            if let Err(e) = result {
                *self.undo.last_mut().unwrap() = remaining;
                return Err(e);
            }
            remaining.pop();
        }
        self.undo.pop();
        Ok(self.results.input.clone())
    }

    /// Apply a modifying query after the user has reviewed its proposed changes.
    pub fn apply_pending(&mut self, id: u64) -> Result<Input, String> {
        if self.limited {
            return Err("mdquery is read-only".into());
        }
        self.check_id(id)?;
        if !self.results.pending {
            return Err("there is no pending modification".into());
        }
        let mut command = self.results.command.clone();
        command.retain(|a| a != "--dry-run");
        let captured = tmdq::util::capture(&command);
        if captured.code != 0 {
            return Err(if captured.stderr.trim().is_empty() {
                String::from_utf8_lossy(&captured.stdout).trim().to_string()
            } else {
                captured.stderr.trim().to_string()
            });
        }
        self.results.pending = false;
        Ok(self.results.input.clone())
    }
}

fn dedent(text: &str) -> String {
    let first = text.lines().next().unwrap_or("");
    let indent = first.len() - first.trim_start_matches([' ', '\t']).len();
    if indent == 0 {
        return text.to_string();
    }
    let prefix = &first[..indent];
    text.split_inclusive('\n')
        .map(|l| l.strip_prefix(prefix).unwrap_or(l))
        .collect()
}

fn deletion_range(source: &str, start: usize, end: usize) -> (usize, usize) {
    let line_start = source[..start].rfind('\n').map(|i| i + 1).unwrap_or(0);
    let line_end = source[end..]
        .find('\n')
        .map(|i| end + i + 1)
        .unwrap_or(source.len());
    let before = &source[line_start..start];
    let after = &source[end..line_end];
    if before.trim().is_empty() && after.trim().is_empty() {
        (line_start, line_end)
    } else {
        (start, end)
    }
}
