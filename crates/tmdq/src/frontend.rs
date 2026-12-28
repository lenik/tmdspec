// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Command-line frontend for `<action> [arguments] [from ...] [where ...]`.

use crate::args::{self, Args};
use crate::index::{self, Doc, Index};
use crate::select::{Context, Selection};
use crate::util::*;
use mdq::ast::Ast;
use mdq::query::{self, Engine, Query, Row, Value};
use std::collections::{BTreeMap, BTreeSet, HashMap};
use std::path::PathBuf;
use tmd_core::outline::NodeKind;
use tmd_core::TaskState;

const ACTIONS: &[(&str, &str, &str)] = &[
    ("echo", "", "Write complete original tasks"),
    (
        "select",
        "<field>, ... | *",
        "Write selected fields as TMD tasks",
    ),
    (
        "agenda",
        "[days <n>]",
        "Write overdue tasks and tasks due soon (default 7 days)",
    ),
    (
        "describe",
        "<action> ...",
        "Estimate the cost of a query without executing it",
    ),
    (
        "check",
        "[STATE]",
        "Set task state: open, done, closed, cancelled (default done)",
    ),
    ("toggle", "", "Toggle tasks between open and done"),
    (
        "add",
        "TEXT",
        "Add a task to a document or under selected tasks",
    ),
    ("remove", "", "Remove selected tasks and their descendants"),
    ("rename", "TEXT", "Replace the task title"),
    (
        "update",
        "FIELD=VALUE ... | {fragment}",
        "Update titles, states, notes, or metadata; fragments are evaluated per task",
    ),
    (
        "set",
        "FIELD=VALUE ...",
        "Set metadata; FIELD=none clears the field",
    ),
    ("tag", "TAG ...", "Add tags"),
    ("untag", "TAG ...", "Remove tags"),
    ("assign", "USER ...", "Add assignees"),
    ("note", "TEXT", "Append a note"),
    (
        "move",
        "--to PATH",
        "Move selected tasks to another document",
    ),
    (
        "copy",
        "--to PATH",
        "Copy selected tasks to another document",
    ),
    ("sort", "[FIELD]", "Sort sibling tasks in the document"),
    (
        "archive",
        "--to PATH",
        "Move finished tasks to an archive document",
    ),
    ("edit", "", "Open selected tasks in an editor"),
    (
        "tree",
        "",
        "Write documents, headings, and matching tasks as nested TMD lists",
    ),
    ("grep", "PATTERN", "Search document lines"),
    ("count", "", "Count matching tasks"),
    ("export", "--format FORMAT", "Export matching tasks"),
    ("convert", "FILE --to FORMAT", "Convert a document"),
    ("new", "PATH", "Create a document"),
    ("lint", "[--fix]", "Check documents for errors"),
    ("undo", "", "Undo the most recent edit"),
    ("index", "", "Synchronize or inspect the index"),
    ("paths", "", "Show search paths"),
    (
        "completion",
        "SHELL",
        "Print shell completions: bash, zsh, fish",
    ),
    ("help", "[ACTION]", "Show help"),
];

fn known(action: &str) -> bool {
    ACTIONS.iter().any(|a| a.0 == action) || crate::extension_command(action).is_some()
}

fn editing(action: &str) -> bool {
    args::is_edit(action) || action == "edit"
}

fn utility(action: &str) -> bool {
    matches!(
        action,
        "convert" | "new" | "undo" | "index" | "paths" | "completion" | "help"
    )
}

pub fn help() -> String {
    let p = crate::program();
    let mut s = format!(
        "Usage: {p} <action> [action arguments] [from <source> ...] [where <condition> ...] [order by <field> ...] [limit <n>]\n\nActions:\n"
    );
    for (name, usage, summary) in ACTIONS {
        let left = if usage.is_empty() {
            name.to_string()
        } else {
            format!("{name} {usage}")
        };
        s.push_str(&format!("  {left:<30} {summary}\n"));
    }
    if let Some(e) = crate::extension() {
        for c in e.commands {
            s.push_str(&format!("  {:<30} {}\n", c.spec.name, c.spec.summary));
        }
    }
    s.push_str(
        "\nSources:\n  \
search_dirs                    Default search directories\n  \
PATH                           A document or directory\n  \
%tag or '#tag'                 Tagged nodes and their descendants\n  \
locate(criteria ...)           Find one document using tmdlocate\n  \
[left|right|full] join SOURCE  Join another source, optionally with an alias and on\n\
\nFragments and destinations:\n  \
{text {expression}}            Insert expression values into Markdown text\n  \
select ... into DESTINATION    Append selected results to a document\n  \
FIELD [not] in (select ...)    Test membership in a subquery result\n\nConditions:\n  \
%tag or '#tag', @user, ^id, open, done, closed, cancelled, private, overdue\n  \
FIELD == VALUE, !=, <, <=, >, >=, contains, within 3d\n  \
and, or, not, ( ... ); adjacent conditions are combined with and\n\
\nOptions:\n  \
-C DIR                         Use DIR as the project directory\n  \
-I DIR                         Add a search directory (repeatable)\n  \
--gui                          Show the results in the tmdquery desktop application\n  \
--hidden                       Include hidden documents and directories\n  \
--multiple                     Allow edits affecting multiple tasks\n  \
--dry-run                      Show proposed edits without writing\n  \
--index-db DB                  Use this SQLite index\n  \
--no-index                     Use a temporary in-memory index\n  \
--json                         Write machine-readable JSON\n  \
--quiet                        Suppress messages about successful edits\n  \
--help                         Show help\n  \
--version                      Show version\n",
    );
    s.push_str(&format!(
        "\nExamples:\n  \
{p} select title, due where @alice and due within 3d\n  \
{p} echo from '#project1' where open\n  \
{p} check from notes.tmd where ^prepare\n  \
{p} agenda days 7\n\n\
Run '{p} help <action>' for action options.\n"
    ));
    s
}

pub fn action_help(action: &str) -> Result<String> {
    let p = crate::program();
    let (usage, summary) = if let Some(a) = ACTIONS.iter().find(|a| a.0 == action) {
        (a.1, a.2)
    } else if let Some(c) = crate::extension_command(action) {
        (c.spec.usage, c.spec.summary)
    } else {
        return Err(format!("unknown action: {action}"));
    };
    let clauses = if utility(action) {
        ""
    } else {
        " [from <source> ...] [where <condition> ...] [order by <field> ...] [limit <n>]"
    };
    let mut s = format!("Usage: {p} {action}");
    if !usage.is_empty() {
        s.push(' ');
        s.push_str(usage);
    }
    s.push_str(&format!("{clauses}\n\n{summary}\n"));
    if let Some(c) = args::COMMANDS
        .iter()
        .find(|c| c.name == action)
        .or_else(|| crate::extension_command(action).map(|c| &c.spec))
    {
        let mut lines = Vec::new();
        let mut keep = false;
        for l in c.options.lines() {
            if l.trim_start().starts_with('-') {
                keep = l
                    .split_whitespace()
                    .take_while(|w| w.starts_with('-'))
                    .any(|w| {
                        let w = w.trim_end_matches(',');
                        action_option(action, w).is_some()
                    });
                if keep {
                    // Show only the canonical spelling of each option.
                    let words: Vec<&str> = l.split_whitespace().collect();
                    let mut canonical = None;
                    let mut consumed = 0;
                    for (i, w) in words.iter().enumerate() {
                        if !w.starts_with('-') {
                            break;
                        }
                        consumed = i + 1;
                        let name = w.trim_end_matches(',');
                        if action_option(action, name).is_some() {
                            canonical = Some(name);
                        }
                    }
                    if let Some(name) = canonical {
                        let rest = words[consumed..].join(" ");
                        lines.push(format!("      {name} {rest}").trim_end().to_string());
                    }
                }
            } else if keep && l.starts_with("          ") {
                lines.push(l.to_string());
            } else {
                keep = false;
            }
        }
        if !lines.is_empty() {
            s.push_str("\nOptions:\n");
            s.push_str(&lines.join("\n"));
            s.push('\n');
        }
    }
    if action == "add" {
        s.push_str(
            "      --priority N Set priority (1-5)\n      --due DATE Set due date\n      --state STATE Initial state\n",
        );
    }
    Ok(s)
}

fn global_option(name: &str) -> Option<(&'static str, bool)> {
    if name == "--path" && crate::extension().is_some() {
        return Some(("--search-path", true));
    }
    Some(match name {
        "-C" => ("--project-dir", true),
        "-I" => ("--search-path", true),
        "--gui" => ("--gui", false),
        "--hidden" => ("--hidden", false),
        "--multiple" => ("--multiple", false),
        "--dry-run" => ("--dry-run", false),
        "--index-db" => ("--index-db", true),
        "--no-index" => ("--no-index", false),
        "--json" => ("--json", false),
        "--quiet" => ("--quiet", false),
        "--help" => ("--help", false),
        "--version" => ("--version", false),
        _ => return None,
    })
}

fn action_option(action: &str, name: &str) -> Option<(&'static str, bool)> {
    if !name.starts_with("--") {
        return None;
    }
    if action == "add" {
        match name {
            "--priority" => return Some(("write--priority", true)),
            "--due" => return Some(("write--due", true)),
            "--state" => return Some(("write--state", true)),
            _ => {}
        }
    }
    match (action, name) {
        ("check", _)
        | ("set", _)
        | ("tag", _)
        | ("sort", "--by")
        | ("remove", "--section")
        | ("convert", "--format")
        | ("grep", "--colour") => return None,
        _ => {}
    }
    args::command_option(action, name)
}

struct Parsed {
    args: Args,
    query: Option<Query>,
    describe: bool,
}

fn parse(argv: &[String]) -> Result<Parsed> {
    let mut a = Args::default();
    let mut rest: Vec<String> = Vec::new();

    // The first positional argument is the action.
    let mut i = 0;
    while i < argv.len() {
        let v = argv[i].as_str();
        let name = v
            .split_once('=')
            .filter(|(n, _)| n.starts_with("--"))
            .map(|(n, _)| n)
            .unwrap_or(v);
        if let Some((_, takes)) = global_option(name) {
            i += 1;
            if takes && !v.contains('=') {
                i += 1;
            }
            continue;
        }
        if v.starts_with('-') && v != "-" {
            return Err(format!("unknown option: {v}"));
        }
        a.command = v.to_string();
        break;
    }
    if !a.command.is_empty() && !known(&a.command) {
        return Err(format!(
            "unknown action: {} (use '{} <action> [from <source>] [where <condition>]')",
            a.command,
            crate::program()
        ));
    }
    let action = a.command.clone();
    let mut literal = false;
    let mut i = 0;
    let mut seen_action = false;
    while i < argv.len() {
        let v = &argv[i];
        i += 1;
        if !literal && v == "--" {
            literal = true;
            continue;
        }
        let is_option = !literal
            && v.starts_with('-')
            && v != "-"
            && !v[1..].starts_with(|c: char| c.is_ascii_digit());
        if is_option {
            let (name, inline) = match v.split_once('=') {
                Some((n, value)) if n.starts_with("--") => (n, Some(value.to_string())),
                _ => (v.as_str(), None),
            };
            let opt = if seen_action {
                action_option(&action, name).or_else(|| global_option(name))
            } else {
                global_option(name)
            };
            let (canonical, takes) = opt.ok_or_else(|| {
                if action.is_empty() {
                    format!("unknown option: {v}")
                } else {
                    format!("{action}: unknown option: {v}")
                }
            })?;
            let value = if takes {
                match inline {
                    Some(x) => x,
                    None => {
                        let x = argv
                            .get(i)
                            .ok_or_else(|| format!("{name} requires a value"))?
                            .clone();
                        i += 1;
                        x
                    }
                }
            } else {
                if inline.is_some() {
                    return Err(format!("{name} does not take a value"));
                }
                String::new()
            };
            if canonical == "--search-path" && value.is_empty() {
                return Err("-I requires a directory".into());
            }
            match canonical {
                "--multiple" => a.multiple = true,
                "--help" => a.help = true,
                "--version" => a.version = true,
                _ => a.opts.push((canonical.to_string(), value)),
            }
            continue;
        }
        seen_action = true;
        rest.push(v.clone());
    }

    if a.help || a.version {
        return Ok(Parsed {
            args: a,
            query: None,
            describe: false,
        });
    }
    if action.is_empty() {
        return Err(format!(
            "missing action\nRun '{} --help' for usage.",
            crate::program()
        ));
    }
    if utility(&action) {
        a.positional = rest[1..].to_vec();
        let n = a.positional.len();
        let valid = match action.as_str() {
            "convert" | "new" | "completion" => n == 1,
            "help" => n <= 1,
            _ => n == 0,
        };
        if !valid {
            return Err(format!(
                "{action}: invalid arguments\n{}",
                action_help(&action)?.lines().next().unwrap_or("")
            ));
        }
        return Ok(Parsed {
            args: a,
            query: None,
            describe: false,
        });
    }

    let q = query::parse(&rest, true)?;
    Engine::new().validate_conditions(&q)?;
    let n = q.action_args.len();
    let valid = match action.as_str() {
        "check" | "sort" => n <= 1,
        "add" => n >= 1 || a.has("--stdin"),
        "rename" | "note" | "tag" | "untag" | "set" | "update" => n >= 1,
        "assign" => n >= 1 || a.has("--clear"),
        "grep" => n == 1 || (n == 0 && a.has("--regexp")),
        "agenda" => n == 0 || (n == 2 && q.action_args[0] == "days"),
        _ => n == 0,
    };
    if !valid {
        return Err(format!(
            "{action}: invalid arguments\n{}",
            action_help(&action)?.lines().next().unwrap_or("")
        ));
    }
    match action.as_str() {
        "check" => {
            let state = q.action_args.first().map(String::as_str).unwrap_or("done");
            parse_state(state)?;
            a.opts.push(("--to".into(), state.into()));
        }
        "sort" => {
            let field = q
                .action_args
                .first()
                .map(String::as_str)
                .unwrap_or("priority");
            let key = match field {
                "title" => "name",
                "outline" | "priority" | "due" | "state" | "created" => field,
                other => return Err(format!("sort: unsupported field: {other}")),
            };
            a.opts.push(("--by".into(), key.into()));
        }
        "agenda" if n == 2 => {
            let d = q.action_args[1]
                .parse::<i64>()
                .map_err(|_| format!("invalid number of days: {}", q.action_args[1]))?;
            if !(0..=36500).contains(&d) {
                return Err(format!("invalid number of days: {d}"));
            }
        }
        "set" => {
            for pair in &q.action_args {
                let (k, _) = pair
                    .split_once('=')
                    .ok_or_else(|| format!("expected FIELD=VALUE: {pair}"))?;
                let k = k.strip_prefix("meta.").unwrap_or(k);
                tmd_core::structure::validate_field(k, None)?;
            }
        }
        "move" | "archive" => {
            if !a.has("--to") && q.into.is_none() && !(action == "move" && a.has("--under")) {
                return Err(format!("{action}: --to PATH is required"));
            }
        }
        "grep" => {
            for p in q
                .action_args
                .iter()
                .map(String::as_str)
                .chain(a.all("--regexp"))
            {
                if !a.has("--fixed-strings") {
                    regex::Regex::new(p).map_err(|e| format!("grep: invalid pattern: {e}"))?;
                }
            }
        }
        _ => {}
    }
    if q.into.is_some() && matches!(action.as_str(), "copy" | "move" | "archive") && a.has("--to") {
        return Err(format!("{action}: use either into or --to"));
    }
    if q.sources.len() > 1 && !matches!(action.as_str(), "echo" | "select") {
        return Err(format!(
            "{action}: joins are supported only by echo and select"
        ));
    }
    if editing(&action) && action != "add" && !a.multiple {
        let restricted = q.explicit_from && q.sources[0].names.iter().all(|s| s != "search_dirs");
        if q.condition.is_none() && !restricted {
            return Err(format!(
                "{action}: specify a from source or a where condition, or use --multiple"
            ));
        }
    }
    a.positional = q
        .action_args
        .iter()
        .map(|v| {
            if action == "set" {
                v.strip_prefix("meta.").unwrap_or(v).to_string()
            } else {
                v.clone()
            }
        })
        .collect();
    Ok(Parsed {
        args: a,
        query: Some(q),
        describe: false,
    })
}

/// Expand attached search directories (`-Idir`) into separate arguments.
fn expand_search_options(argv: &[String]) -> Vec<String> {
    let mut out = Vec::with_capacity(argv.len());
    let mut skip = false;
    let mut literal = false;
    for v in argv {
        if literal {
            out.push(v.clone());
        } else if skip {
            out.push(v.clone());
            skip = false;
        } else if v == "--" {
            literal = true;
            out.push(v.clone());
        } else if v.starts_with("-I") && v.len() > 2 {
            out.push("-I".into());
            out.push(v[2..].into());
        } else {
            if matches!(global_option(v), Some((_, true))) {
                skip = true;
            }
            out.push(v.clone());
        }
    }
    out
}

pub fn run(argv: &[String]) -> i32 {
    if argv.is_empty() {
        eprint!("{}", help());
        return 2;
    }
    let expanded = expand_search_options(argv);
    let argv = expanded.as_slice();
    let mut input = argv.to_vec();
    let mut describe = false;
    let mut i = 0;
    while i < input.len() {
        let v = input[i].as_str();
        let name = v
            .split_once('=')
            .filter(|(n, _)| n.starts_with("--"))
            .map(|(n, _)| n)
            .unwrap_or(v);
        if let Some((_, takes)) = global_option(name) {
            i += 1;
            if takes && !v.contains('=') {
                i += 1;
            }
            continue;
        }
        if v == "describe" {
            describe = true;
            input.remove(i);
        }
        break;
    }
    let parsed = match parse(&input).and_then(|mut p| {
        if describe {
            if p.query.is_none() && !p.args.help && !p.args.version {
                return Err("describe requires a query or editing action".into());
            }
            p.describe = true;
        }
        Ok(p)
    }) {
        Ok(p) => p,
        Err(e) => {
            crate::util::diagnostic(format!("{}: {e}", crate::program()));
            return 2;
        }
    };
    if parsed.args.version {
        println!(
            "{} {}",
            crate::program(),
            crate::extension()
                .map(|e| e.version)
                .unwrap_or(env!("CARGO_PKG_VERSION"))
        );
        return 0;
    }
    if parsed.args.help {
        if parsed.args.command.is_empty() {
            out(&help());
        } else {
            match action_help(&parsed.args.command) {
                Ok(h) => out(&h),
                Err(e) => {
                    crate::util::diagnostic(format!("{}: {e}", crate::program()));
                    return 2;
                }
            }
        }
        return 0;
    }
    // TMDCheck retains its own graphical editor and trend viewer.
    let extension_gui = crate::extension().is_some()
        && (parsed.args.command == "edit"
            || crate::extension_command(&parsed.args.command)
                .is_some_and(|c| (c.option)(c.spec.name, "--gui").is_some()));
    if parsed.args.has("--gui")
        && !extension_gui
        && crate::extension_command(&parsed.args.command).is_some()
    {
        crate::util::diagnostic(format!(
            "{}: --gui is not supported by {}",
            crate::program(),
            parsed.args.command
        ));
        return 2;
    }
    if parsed.args.has("--gui") && !extension_gui {
        let action = parsed.args.command.as_str();
        if utility(action) {
            crate::util::diagnostic(format!(
                "{}: --gui is not supported by {action}",
                crate::program()
            ));
            return 2;
        }
        if parsed.args.has("--json") {
            crate::util::diagnostic(format!(
                "{}: --gui cannot be combined with --json",
                crate::program()
            ));
            return 2;
        }
        // Remove only the option itself; a directory or option value may also be "--gui".
        let mut forwarded = Vec::new();
        let mut literal = false;
        let mut value = false;
        for a in argv {
            if literal {
                forwarded.push(a.clone());
                continue;
            }
            if value {
                forwarded.push(a.clone());
                value = false;
                continue;
            }
            if a == "--" {
                literal = true;
            } else if a == "--gui" {
                continue;
            } else if matches!(global_option(a), Some((_, true)))
                || matches!(action_option(action, a), Some((_, true)))
            {
                value = true;
            }
            forwarded.push(a.clone());
        }
        return match mdq::gui::launch("tmdq", &forwarded, false) {
            Ok(()) => 0,
            Err(e) => {
                crate::util::diagnostic(format!("{}: {e}", crate::program()));
                1
            }
        };
    }
    match execute(parsed) {
        Ok(c) => c,
        Err(e) => {
            crate::util::diagnostic(format!("{}: {e}", crate::program()));
            1
        }
    }
}

fn execute(p: Parsed) -> Result<i32> {
    let _cache = mdq::locate::CacheGuard::new();
    let mut a = p.args;
    let Some(mut q) = p.query else {
        match a.command.as_str() {
            "help" => {
                match a.positional.first() {
                    Some(name) => out(&action_help(name)?),
                    None => out(&help()),
                }
                return Ok(0);
            }
            "completion" => {
                out(&completion(&a.positional[0])?);
                return Ok(0);
            }
            _ => return crate::run(a),
        }
    };
    let action = q.action.clone();
    let scope = index::scope(&a)?;
    let idx = Index::open(&scope)?;
    let mut ctx = Context {
        args: a.clone(),
        scope,
        index: idx,
        docs: Vec::new(),
        paths: Vec::new(),
        exact: None,
    };

    let mut engine = Engine::new();
    let mut agenda_days = None;
    let limit = q.limit;
    let offset = q.offset;
    if action == "agenda" {
        agenda_days = Some(if q.action_args.is_empty() {
            7
        } else {
            q.action_args[1].parse::<i64>().unwrap()
        });
        q.limit = None;
        q.offset = 0;
    }

    let create = action == "add" && a.has("--create");
    let mut source_docs: HashMap<String, Vec<PathBuf>> = HashMap::new();
    let mut description = None;
    let mut rows = {
        let Context {
            scope,
            index,
            docs,
            paths,
            ..
        } = &mut ctx;
        let locate_context = mdq::locate::Context {
            cwd: scope.cwd.clone(),
            roots: scope.roots.clone(),
            inputs: Vec::new(),
            hidden: a.has("--hidden"),
        };
        let loader = |name: &str| {
            let resolved = mdq::locate::resolve_source(&locate_context, name, true)?;
            let original = name;
            let name = resolved.as_str();
            let roots = if name == "search_dirs" || name.starts_with('#') {
                scope.roots.clone()
            } else {
                let path = scope.resolve(name)?;
                if !path.exists() {
                    if create {
                        paths.push(path.clone());
                        source_docs.insert(original.to_string(), vec![path]);
                        return Ok(Vec::new());
                    }
                    return Err(format!("{name}: no such file or directory"));
                }
                vec![path]
            };
            let loaded = index.sync(scope, &roots, a.has("--hidden"), false)?;
            let mut result = Vec::new();
            let mut seen = BTreeSet::new();
            let mut source_paths = Vec::new();
            let total = loaded.len();
            for (di, d) in loaded.into_iter().enumerate() {
                mdq::progress::report("reading", di, total, &d.path.to_string_lossy())?;
                let path = index::normalize(&d.path, &scope.cwd);
                if !seen.insert(path.clone()) {
                    continue;
                }
                let existing = docs.iter().position(|x| x.path == path);
                let di = match existing {
                    Some(i) => i,
                    None => {
                        let mut d = d;
                        if d.path != path {
                            d.display = scope.display(&path);
                            d.path = path.clone();
                        }
                        docs.push(d);
                        docs.len() - 1
                    }
                };
                let d = &docs[di];
                let ast = mdq::ast::parse(&d.display, &d.doc.source);
                let relevant = match name.strip_prefix('#') {
                    Some(tag) => ast.document_has_tag(tag) || !ast.tag_roots(tag).is_empty(),
                    None => true,
                };
                if relevant && action != "lint" {
                    tmd_core::validate::validate(&d.doc.source)
                        .map_err(|e| format!("{}: {}", d.display, e))?;
                }
                if relevant {
                    source_paths.push(path);
                }
                result.push(ast);
            }
            source_docs.insert(original.to_string(), source_paths);
            Ok(result)
        };
        if p.describe {
            description = Some(engine.describe(&q, loader)?);
            Vec::new()
        } else {
            engine.execute(&q, loader)?
        }
    };

    if let Some(plan) = description {
        if a.has("--json") {
            json(&plan)?;
        } else {
            out(&mdq::cost::render(&plan));
        }
        return Ok(0);
    }

    if let Some(days) = agenda_days {
        let now = engine.now;
        rows.retain(|r| {
            r.first().copied().flatten().is_some_and(|n| {
                let open = engine
                    .node(n)
                    .task
                    .as_ref()
                    .is_some_and(|t| t.state == TaskState::Open);
                open && matches!(engine.node_value(n, "deadline"), Value::Date(d) if d <= now + days)
            })
        });
        if q.sort.is_empty() {
            rows.sort_by_key(|r| {
                let n = r[0].unwrap();
                let d = match engine.node_value(n, "deadline") {
                    Value::Date(d) => d,
                    _ => i64::MAX,
                };
                let p = engine
                    .node(n)
                    .task
                    .as_ref()
                    .and_then(|t| t.priority)
                    .unwrap_or(9);
                (d, p)
            });
        }
        rows.drain(..offset.min(rows.len()));
        if let Some(l) = limit {
            rows.truncate(l);
        }
    }

    let locate_context = mdq::locate::Context {
        cwd: ctx.scope.cwd.clone(),
        roots: ctx.scope.roots.clone(),
        inputs: Vec::new(),
        hidden: a.has("--hidden"),
    };
    if let Some(dest) = q.into.clone() {
        let path = mdq::into::destination(&locate_context, &dest, true)?;
        if matches!(action.as_str(), "select" | "echo") {
            ctx.args = a;
            return crate::write::select_into(&mut ctx, &engine, &q, &rows, path);
        }
        let path = path
            .into_os_string()
            .into_string()
            .map_err(|_| "destination path is not valid UTF-8".to_string())?;
        a.opts.push(("--to".into(), path));
    }

    match action.as_str() {
        "echo" | "select" | "agenda" => {
            if a.has("--json") {
                json(&engine.json(&q, &rows))?;
            } else {
                out(&mdq::preview::render(&engine, &q, &rows)?);
            }
            return Ok(0);
        }
        "count" => {
            if a.has("--json") {
                json(&serde_json::json!({ "count": rows.len() }))?;
            } else {
                line(rows.len().to_string());
            }
            return Ok(0);
        }
        _ => {}
    }

    if action == "archive" {
        let before = match a.get("--before-date") {
            Some(v) => parse_day(&user_date(v)?),
            None => None,
        };
        rows.retain(|r| {
            let n = r[0].unwrap();
            let ast = &engine.docs[n.doc];
            let node = &ast.nodes[n.node];
            let Some(t) = &node.task else { return false };
            if t.state == TaskState::Open {
                return false;
            }
            if let Some(before) = before {
                let finished = t.lifecycle.as_ref().and_then(|l| {
                    l.completion
                        .as_deref()
                        .or(l.cancelled.as_deref())
                        .and_then(parse_day)
                });
                if !finished.is_some_and(|f| f < before) {
                    return false;
                }
            }
            !ast.nodes[n.node + 1..node.subtree_end]
                .iter()
                .any(|c| c.task.as_ref().is_some_and(|t| t.state == TaskState::Open))
        });
    }

    let selections = build_selections(&ctx, &engine, &q, &rows, &source_docs)?;
    if editing(&action) {
        let count: usize = selections
            .iter()
            .map(|s| {
                if action == "add" || (action == "sort" && s.whole) {
                    if s.whole {
                        1
                    } else {
                        s.nodes.len()
                    }
                } else if action == "sort" && q.condition.is_none() {
                    1
                } else {
                    s.tasks.len()
                }
            })
            .sum();
        if count == 0 {
            return Err(format!("{action}: no matching targets"));
        }
        if count > 1 && !a.multiple {
            let mut msg =
                format!("{action}: {count} targets match; use --multiple to edit all of them:");
            let targets = crate::select::targets(&selections);
            for t in targets.iter().take(10) {
                msg.push('\n');
                msg.push_str("  ");
                msg.push_str(&crate::select::describe(&ctx, *t));
            }
            return Err(msg);
        }
    }

    // Limit trend chart series to the states named by a simple state condition.
    if action == "trends" {
        fn state_options(c: &query::Cond, out: &mut Vec<String>) -> bool {
            match c {
                query::Cond::Test(s) => {
                    let opt = match s.as_str() {
                        "open" => "--open",
                        "done" => "--completed",
                        "closed" => "--closed",
                        "cancelled" => "--canceled",
                        _ => return false,
                    };
                    out.push(opt.into());
                    true
                }
                query::Cond::Or(a, b) => state_options(a, out) && state_options(b, out),
                _ => false,
            }
        }
        let mut opts = Vec::new();
        if q.condition
            .as_ref()
            .is_some_and(|c| state_options(c, &mut opts))
        {
            for o in opts {
                a.opts.push((o, String::new()));
            }
        }
    }

    // The frontend has already enforced the target count. Sorting and archiving
    // may operate on several tasks within a single document.
    if matches!(action.as_str(), "sort" | "archive") {
        a.multiple = true;
    }
    ctx.args = a;
    ctx.exact = Some(selections.clone());

    if !q.updates.is_empty() {
        return crate::write::update_fragments(&mut ctx, &engine, &q, &rows);
    }
    if args::is_edit(&action) {
        return crate::write::run(&mut ctx);
    }
    match action.as_str() {
        "edit" => crate::output::edit(&mut ctx),
        "tree" => crate::read::tree(&ctx, &selections),
        "grep" => crate::read::grep(&ctx, &selections),
        "export" => crate::output::export(&ctx, &selections),
        "lint" => crate::output::lint(&ctx, &selections),
        other => match crate::extension_command(other) {
            Some(c) => (c.handler)(&ctx, &selections),
            None => Err(format!("unknown action: {other}")),
        },
    }
}

fn doc_index(ctx: &Context, ast: &Ast) -> Result<usize> {
    ctx.docs
        .iter()
        .position(|d| d.display == ast.file)
        .ok_or_else(|| format!("{}: document is missing", ast.file))
}

fn outline_index(d: &Doc, line: usize) -> Option<usize> {
    d.nodes.iter().position(|n| n.line == line)
}

fn build_selections(
    ctx: &Context,
    engine: &Engine,
    q: &Query,
    rows: &[Row],
    source_docs: &HashMap<String, Vec<PathBuf>>,
) -> Result<Vec<Selection>> {
    let action = q.action.as_str();
    let mut map: BTreeMap<usize, Selection> = BTreeMap::new();

    let document_action = matches!(action, "grep" | "lint")
        || crate::extension_command(action).is_some_and(|c| c.whole_documents && q.sources.len() == 1);
    if (action == "add" || document_action)
        && q.condition.is_none()
        && q.sort.is_empty()
        && q.limit.is_none()
        && q.offset == 0
    {
        for name in &q.sources[0].names {
            for path in source_docs.get(name).into_iter().flatten() {
                let Some(di) = ctx.docs.iter().position(|d| &d.path == path) else {
                    // A document to be created by add --create.
                    continue;
                };
                let d = &ctx.docs[di];
                let tag = name.strip_prefix('#');
                let ast = engine.docs.iter().find(|a| a.file == d.display);
                if tag.is_none() || ast.is_some_and(|a| a.document_has_tag(tag.unwrap())) {
                    map.insert(
                        di,
                        Selection {
                            doc: di,
                            whole: true,
                            nodes: Vec::new(),
                            tasks: d.doc.tasks.iter().map(|t| t.line).collect(),
                        },
                    );
                    continue;
                }
                let tag = tag.unwrap();
                let Some(ast) = ast else { continue };
                if map.get(&di).is_some_and(|s| s.whole) {
                    continue;
                }
                let sel = map.entry(di).or_insert_with(|| Selection {
                    doc: di,
                    whole: false,
                    nodes: Vec::new(),
                    tasks: Vec::new(),
                });
                for root in ast.tag_roots(tag) {
                    let mut target = None;
                    let mut current = Some(root);
                    while let Some(c) = current {
                        let cn = &ast.nodes[c];
                        if matches!(cn.kind, "header" | "task") {
                            target = outline_index(d, cn.line);
                            if target.is_some() {
                                break;
                            }
                        }
                        current = cn.parent;
                    }
                    match target {
                        Some(t) => {
                            if !sel.nodes.contains(&t) {
                                sel.nodes.push(t);
                            }
                            let o = &d.nodes[t];
                            for t in &d.doc.tasks {
                                if t.line >= o.line && t.line <= o.end_line {
                                    sel.tasks.push(t.line);
                                }
                            }
                        }
                        None => {
                            if action == "add" {
                                // A tagged paragraph before any heading adds to the document.
                                sel.whole = true;
                                sel.nodes.clear();
                                sel.tasks = d.doc.tasks.iter().map(|t| t.line).collect();
                            }
                        }
                    }
                }
                sel.nodes.sort_unstable();
                sel.tasks.sort_unstable();
                sel.tasks.dedup();
            }
        }
        if action == "add" {
            // write::add creates missing documents and selects them as whole documents.
            let mut result: Vec<Selection> = map.into_values().collect();
            for (k, _) in ctx.paths.iter().filter(|p| !p.exists()).enumerate() {
                result.push(Selection {
                    doc: ctx.docs.len() + k,
                    whole: true,
                    nodes: Vec::new(),
                    tasks: Vec::new(),
                });
            }
            return Ok(result);
        }
        return Ok(map.into_values().collect());
    }

    for row in rows {
        let Some(r) = row.first().copied().flatten() else {
            continue;
        };
        let ast = &engine.docs[r.doc];
        let di = doc_index(ctx, ast)?;
        let d = &ctx.docs[di];
        let line = ast.nodes[r.node].line;
        let n = outline_index(d, line)
            .filter(|&i| d.nodes[i].kind == NodeKind::Task)
            .ok_or_else(|| format!("{}:{line}: task is missing from the outline", d.display))?;
        let sel = map.entry(di).or_insert_with(|| Selection {
            doc: di,
            whole: false,
            nodes: Vec::new(),
            tasks: Vec::new(),
        });
        sel.nodes.push(n);
        sel.tasks.push(line);
    }
    // An unfiltered tree also shows headings that contain no tasks.
    if action == "tree" && q.condition.is_none() && q.limit.is_none() && q.offset == 0 {
        for name in &q.sources[0].names {
            for path in source_docs.get(name).into_iter().flatten() {
                let Some(di) = ctx.docs.iter().position(|d| &d.path == path) else {
                    continue;
                };
                let d = &ctx.docs[di];
                let Some(ast) = engine.docs.iter().find(|a| a.file == d.display) else {
                    continue;
                };
                let tagged: Option<BTreeSet<usize>> = name.strip_prefix('#').map(|tag| {
                    ast.tagged(tag)
                        .into_iter()
                        .filter(|&i| ast.nodes[i].kind == "header")
                        .map(|i| ast.nodes[i].line)
                        .collect()
                });
                for (i, n) in d.nodes.iter().enumerate() {
                    if n.kind != NodeKind::Heading {
                        continue;
                    }
                    if tagged
                        .as_ref()
                        .is_some_and(|lines| !lines.contains(&n.line))
                    {
                        continue;
                    }
                    let has_tasks = d.nodes.iter().any(|c| {
                        c.kind == NodeKind::Task && c.line > n.line && c.line <= n.end_line
                    });
                    if has_tasks {
                        continue;
                    }
                    let sel = map.entry(di).or_insert_with(|| Selection {
                        doc: di,
                        whole: false,
                        nodes: Vec::new(),
                        tasks: Vec::new(),
                    });
                    if !sel.whole {
                        sel.nodes.push(i);
                    }
                }
            }
        }
    }
    for s in map.values_mut() {
        s.nodes.sort_unstable();
        s.nodes.dedup();
        s.tasks.sort_unstable();
        s.tasks.dedup();
    }
    Ok(map.into_values().collect())
}

fn completion(shell: &str) -> Result<String> {
    let p = crate::program();
    let mut names: Vec<&str> = ACTIONS.iter().map(|a| a.0).collect();
    if let Some(e) = crate::extension() {
        names.extend(e.commands.iter().map(|c| c.spec.name));
    }
    let actions = names.join(" ");
    let words = "from into locate where group by having order limit offset distinct in between is starts ends search_dirs join left right full on and or not asc desc title state due priority deadline tags assignee open done closed cancelled private overdue";
    let options = "-C -I --gui --hidden --multiple --dry-run --index-db --no-index --json --quiet --help --version";
    let ident = p.replace('-', "_");
    match shell {
        "bash" => Ok(format!(
            "_{ident}_query() {{\n\
             \x20 local cur=\"${{COMP_WORDS[COMP_CWORD]}}\"\n\
             \x20 if [[ $COMP_CWORD -eq 1 ]]; then\n\
             \x20   COMPREPLY=( $(compgen -W \"{actions}\" -- \"$cur\") )\n\
             \x20 elif [[ \"$cur\" == -* ]]; then\n\
             \x20   COMPREPLY=( $(compgen -W \"{options}\" -- \"$cur\") )\n\
             \x20 else\n\
             \x20   COMPREPLY=( $(compgen -W \"{words}\" -- \"$cur\") $(compgen -f -- \"$cur\") )\n\
             \x20 fi\n\
             }}\n\
             complete -o filenames -F _{ident}_query {p}\n"
        )),
        "zsh" => Ok(format!(
            "#compdef {p}\n_{ident}_query() {{\n  if (( CURRENT == 2 )); then\n    compadd -- {actions}\n  else\n    compadd -- {words} {options}\n    _files\n  fi\n}}\ncompdef _{ident}_query {p}\n"
        )),
        "fish" => Ok(format!(
            "complete -c {p} -f -n __fish_use_unknown_command -a '{actions}'\ncomplete -c {p} -f -n 'not __fish_use_unknown_command' -a '{words}'\ncomplete -c {p} -l help\n"
        )),
        other => Err(format!("unsupported shell: {other} (use bash, zsh, or fish)")),
    }
}
