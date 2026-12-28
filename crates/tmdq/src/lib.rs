// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

pub mod args;
pub mod frontend;
pub mod index;
pub mod output;
pub mod read;
pub mod select;
pub mod snapshots;
pub mod util;
pub mod write;

use args::Args;
use serde_json::json;
use util::*;

/// A command supplied by an application built on tmdq.
pub struct ExtensionCommand {
    pub spec: args::CommandSpec,
    pub option: fn(&str, &str) -> Option<(&'static str, bool)>,
    pub handler: fn(&select::Context, &[select::Selection]) -> util::Result<i32>,
    pub state_filters: bool,
    /// Select whole documents when the query has no condition, order, or limit.
    pub whole_documents: bool,
}

pub struct Extension {
    pub name: &'static str,
    pub version: &'static str,
    pub commands: &'static [ExtensionCommand],
    pub example: &'static str,
}

static EXTENSION: std::sync::RwLock<Option<&'static Extension>> = std::sync::RwLock::new(None);

pub fn extension() -> Option<&'static Extension> {
    *EXTENSION.read().unwrap_or_else(|e| e.into_inner())
}

pub fn extension_command(name: &str) -> Option<&'static ExtensionCommand> {
    extension()?.commands.iter().find(|c| c.spec.name == name)
}

pub fn program() -> &'static str {
    extension().map(|e| e.name).unwrap_or("tmdq")
}

/// Replace references to the command-line program in help text.
pub fn localize(text: &str) -> String {
    let name = program();
    if name == "tmd" {
        return text.to_owned();
    }
    let mut result = String::with_capacity(text.len());
    let mut last = 0;
    for (i, _) in text.match_indices("tmd") {
        let before = text[..i].chars().next_back();
        let after = text[i + 3..].chars().next();
        let boundary = |c: char| c.is_alphanumeric() || matches!(c, '_' | '-' | '.' | '/');
        if before.is_some_and(boundary) || after.is_some_and(boundary) {
            continue;
        }
        result.push_str(&text[last..i]);
        result.push_str(name);
        last = i + 3;
    }
    result.push_str(&text[last..]);
    result
}

pub fn main_with_extension(argv: Vec<String>, ext: &'static Extension) -> i32 {
    *EXTENSION.write().unwrap_or_else(|e| e.into_inner()) = Some(ext);
    run_main(argv)
}

pub fn main(argv: Vec<String>) -> i32 {
    *EXTENSION.write().unwrap_or_else(|e| e.into_inner()) = None;
    run_main(argv)
}

fn run_main(argv: Vec<String>) -> i32 {
    frontend::run(&argv[1.min(argv.len())..])
}

fn validate_positionals(a: &Args) -> Result<()> {
    let allowed = matches!(
        a.command.as_str(),
        "add"
            | "rename"
            | "note"
            | "grep"
            | "rg"
            | "tag"
            | "untag"
            | "assign"
            | "set"
            | "new"
            | "convert"
            | "help"
            | "completion"
            | "move"
            | "copy"
            | "archive"
    );
    if !allowed && !a.positional.is_empty() {
        return Err(format!(
            "{}: unexpected argument: {} (use /TEXT to search, or ./PATH to select a file)",
            a.command, a.positional[0]
        ));
    }
    Ok(())
}

fn convert_document(a: &Args) -> Result<i32> {
    use std::io::Read;
    use std::path::Path;
    use tmd_core::formats::{try_convert, Format};

    let mut inputs = a.positional.clone();
    for f in &a.filters {
        match f {
            args::Filter::Path(p) => inputs.push(p.clone()),
            _ => return Err("convert: only one input document is accepted".into()),
        }
    }
    if inputs.len() != 1 {
        return Err("convert: specify exactly one input file, or - for standard input".into());
    }
    let input = &inputs[0];
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    let cwd = match a.get("--project-dir") {
        Some(dir) => index::normalize(&index::expand(dir), &cwd),
        None => cwd,
    };
    let parse_format =
        |s: &str| Format::from_name(s).ok_or_else(|| format!("convert: unsupported format: {s}"));
    let input_path = index::normalize(&index::expand(input), &cwd);
    let from = match a.get("--from") {
        Some(f) => parse_format(f)?,
        None if input == "-" => Format::Tmd,
        None => Format::from_path(&input_path).ok_or_else(|| {
            format!("convert: cannot determine input format of {input}; use --from")
        })?,
    };
    let output = a.get("--output").filter(|p| *p != "-");
    let output_path = output.map(|p| index::normalize(&index::expand(p), &cwd));
    let to = match a.get("--to") {
        Some(f) => parse_format(f)?,
        None => match &output_path {
            Some(p) => Format::from_path(p).ok_or_else(|| {
                format!(
                    "convert: cannot determine output format of {}; use --to",
                    p.display()
                )
            })?,
            None if from != Format::Tmd => Format::Tmd,
            None => return Err("convert: specify --to car|par or --output FILE".into()),
        },
    };
    let source = if input == "-" {
        let mut s = String::new();
        std::io::stdin()
            .read_to_string(&mut s)
            .map_err(|e| format!("convert: {e}"))?;
        s
    } else {
        std::fs::read_to_string(&input_path)
            .map_err(|e| format!("{}: {e}", input_path.display()))?
    };
    let result = try_convert(&source, from, to).map_err(|e| format!("{input}: {e}"))?;
    if let Some(path) = output_path {
        if input != "-" && path == input_path {
            return Err(format!(
                "{}: output would overwrite the source document",
                path.display()
            ));
        }
        if a.has("--dry-run") {
            out(&result);
            return Ok(0);
        }
        // Create a new file so an existing document is not overwritten accidentally.
        use std::io::Write;
        let mut file = std::fs::OpenOptions::new()
            .write(true)
            .create_new(true)
            .open(&path)
            .map_err(|e| format!("{}: {e}", Path::new(&path).display()))?;
        file.write_all(result.as_bytes())
            .map_err(|e| format!("{}: {e}", path.display()))?;
    } else {
        out(&result);
    }
    Ok(0)
}

pub(crate) fn run(mut a: Args) -> Result<i32> {
    validate_positionals(&a)?;
    if a.command == "convert" {
        return convert_document(&a);
    }
    match a.command.as_str() {
        "help" => {
            match a.positional.first() {
                Some(name) => {
                    let c = args::lookup(name).ok_or_else(|| format!("unknown command: {name}"))?;
                    out(&args::command_help(c));
                }
                None => out(&args::general_help()),
            }
            return Ok(0);
        }
        "completion" => {
            let shell = a.positional.first().map(String::as_str).unwrap_or("bash");
            out(&completion(shell)?);
            return Ok(0);
        }
        "new" => {
            // The new document is the operand, so do not load it as a filter.
            let mut paths = Vec::new();
            for f in &a.filters {
                match f {
                    args::Filter::Path(p) => paths.push(p.clone()),
                    _ => return Err("new: only a document path is accepted".into()),
                }
            }
            a.positional.extend(paths);
            a.filters.clear();
        }
        _ => {}
    }

    let mut ctx = select::Context::load(a)?;
    let command = ctx.args.command.clone();
    if args::is_edit(&command) {
        return write::run(&mut ctx);
    }
    match command.as_str() {
        "edit" => return output::edit(&mut ctx),
        "undo" => return write::undo(&mut ctx),
        "new" => return write::new_document(&mut ctx),
        "paths" => {
            let v = json!({
                "cwd": ctx.scope.cwd,
                "project": ctx.scope.project,
                "search_paths": ctx.scope.roots,
                "index_db": if ctx.scope.memory { None } else { Some(&ctx.scope.db) },
            });
            if ctx.args.has("--json") {
                json(&v)?;
            } else {
                line(format!("cwd:     {}", ctx.scope.cwd.display()));
                line(format!(
                    "project: {}",
                    ctx.scope
                        .project
                        .as_ref()
                        .map(|p| p.display().to_string())
                        .unwrap_or_else(|| "(none)".into())
                ));
                for p in &ctx.scope.roots {
                    line(format!("search:  {}", p.display()));
                }
                line(format!(
                    "index:   {}",
                    if ctx.scope.memory {
                        "(memory)".into()
                    } else {
                        ctx.scope.db.display().to_string()
                    }
                ));
            }
            return Ok(0);
        }
        "index" => {
            if ctx.args.has("--clear") {
                if ctx.args.has("--rebuild") {
                    return Err("--clear and --rebuild cannot be combined".into());
                }
                ctx.index.clear()?;
            }
            let docs: i64 = ctx
                .index
                .conn
                .query_row("SELECT count(*) FROM tmd_docs", [], |r| r.get(0))
                .map_err(index::err)?;
            let tasks: i64 = ctx
                .index
                .conn
                .query_row("SELECT count(*) FROM tmd_tasks", [], |r| r.get(0))
                .map_err(index::err)?;
            let dirs: i64 = ctx
                .index
                .conn
                .query_row("SELECT count(*) FROM tmd_dirs", [], |r| r.get(0))
                .map_err(index::err)?;
            if ctx.args.has("--json") {
                json(&json!({
                    "index_db": if ctx.scope.memory { None } else { Some(&ctx.scope.db) },
                    "documents": docs,
                    "tasks": tasks,
                    "directories": dirs,
                    "sync": ctx.index.stats,
                }))?;
            } else {
                let s = &ctx.index.stats;
                line(format!(
                    "index: {}",
                    if ctx.scope.memory {
                        "(memory)".into()
                    } else {
                        ctx.scope.db.display().to_string()
                    }
                ));
                line(format!("documents: {docs}"));
                line(format!("tasks: {tasks}"));
                line(format!("directories: {dirs}"));
                line(format!(
                    "synchronized: {} directories scanned, {} cached; {} documents read, {} cached; {} removed",
                    s.directories_scanned,
                    s.directories_cached,
                    s.documents_read,
                    s.documents_cached,
                    s.removed
                ));
            }
            return Ok(0);
        }
        _ => {}
    }

    let sels = ctx.select()?;
    if command != "lint" {
        for s in &sels {
            let d = &ctx.docs[s.doc];
            tmd_core::validate::validate(&d.doc.source)
                .map_err(|e| format!("{}: {}", d.display, e))?;
        }
    }
    match command.as_str() {
        "ls" => read::ls(&ctx, &sels),
        "tree" => read::tree(&ctx, &sels),
        "find" => read::find(&ctx, &sels),
        "grep" | "rg" => read::grep(&ctx, &sels),
        "wc" => read::wc(&ctx, &sels),
        "cat" => read::cat(&ctx, &sels),
        "export" => output::export(&ctx, &sels),
        "lint" => output::lint(&ctx, &sels),
        other => match extension_command(other) {
            Some(c) => (c.handler)(&ctx, &sels),
            None => Err(format!("unknown command: {other}")),
        },
    }
}

fn completion(shell: &str) -> Result<String> {
    completion_script(shell).map(|s| {
        let name = program();
        if name == "tmd" {
            s
        } else {
            s.replace("_tmd_cli", &format!("_{name}_cli"))
                .replace(" tmd\n", &format!(" {name}\n"))
                .replace("#compdef tmd\n", &format!("#compdef {name}\n"))
                .replace("complete -c tmd ", &format!("complete -c {name} "))
        }
    })
}

fn completion_script(shell: &str) -> Result<String> {
    let mut names = Vec::new();
    for c in args::commands() {
        names.push(c.name);
        names.extend(c.aliases.iter().copied());
    }
    let globals = "--strict --multiple --index-db --no-index --project-dir --path --hidden --dry-run --json --quiet --help --version --tag --assignee --search --heading --file --outline --id --state --priority --due --open --completion --closed --cancelled --finished";
    match shell {
        "bash" => {
            let mut s = String::from(
                "_tmd_cli() {\n\
                 \x20 local cur prev cmd w opts\n\
                 \x20 cur=\"${COMP_WORDS[COMP_CWORD]}\"\n\
                 \x20 prev=\"${COMP_WORDS[COMP_CWORD-1]}\"\n\
                 \x20 cmd=\"\"\n\
                 \x20 for ((i=1; i<COMP_CWORD; i++)); do\n\
                 \x20   w=\"${COMP_WORDS[i]}\"\n\
                 \x20   case \"$w\" in\n",
            );
            s.push_str(&format!(
                "      {}) cmd=\"$w\"; break ;;\n",
                names.join("|")
            ));
            s.push_str(
                "    esac\n  done\n\
                 \x20 case \"$prev\" in\n\
                 \x20   --index-db|--file) COMPREPLY=( $(compgen -f -- \"$cur\") ); return ;;\n\
                 \x20   -C|--project-dir|--path) COMPREPLY=( $(compgen -d -- \"$cur\") ); return ;;\n\
                 \x20 esac\n\
                 \x20 if [[ \"$cur\" == -* ]]; then\n",
            );
            s.push_str(&format!("    opts=\"{globals}\"\n    case \"$cmd\" in\n"));
            for c in args::commands() {
                let mut opts = Vec::new();
                let help = if c.name == "rg" {
                    format!("{}\n{}", args::lookup("grep").unwrap().options, c.options)
                } else {
                    c.options.to_string()
                };
                for l in help.lines() {
                    if !l.starts_with("  -") {
                        continue;
                    }
                    for word in l.split_whitespace() {
                        let word = word.trim_end_matches(',');
                        if word.starts_with('-') {
                            if !opts.contains(&word.to_string()) {
                                opts.push(word.to_string());
                            }
                        } else if word.chars().all(|c| c.is_ascii_uppercase()) {
                            continue;
                        } else {
                            break;
                        }
                    }
                }
                let mut ns = vec![c.name];
                ns.extend(c.aliases.iter().copied());
                s.push_str(&format!(
                    "      {}) opts=\"$opts {}\" ;;\n",
                    ns.join("|"),
                    opts.join(" ")
                ));
            }
            s.push_str(
                "    esac\n\
                 \x20   COMPREPLY=( $(compgen -W \"$opts\" -- \"$cur\") )\n\
                 \x20   return\n\
                 \x20 fi\n\
                 \x20 if [[ -z \"$cmd\" ]]; then\n",
            );
            s.push_str(&format!(
                "    COMPREPLY=( $(compgen -W \"{}\" -- \"$cur\") )\n",
                names.join(" ")
            ));
            s.push_str(
                "  else\n    COMPREPLY=()\n  fi\n\
                 \x20 if [[ \"$cur\" == ./* || \"$cur\" == ../* || \"$cur\" == /* ]]; then\n\
                 \x20   COMPREPLY+=( $(compgen -f -- \"$cur\") )\n\
                 \x20 fi\n\
                 }\n\
                 complete -o filenames -F _tmd_cli tmd\n",
            );
            Ok(s)
        }
        "zsh" => Ok(format!(
            "#compdef tmd\n_tmd_cli() {{\n  local -a commands\n  commands=({})\n  if (( CURRENT == 2 )); then\n    _describe 'command' commands\n  fi\n  _files\n}}\ncompdef _tmd_cli tmd\n",
            names.join(" ")
        )),
        "fish" => {
            let mut s = String::new();
            for c in args::commands() {
                s.push_str(&format!(
                    "complete -c tmd -n __fish_use_unknown_command -a {} -d '{}'\n",
                    c.name,
                    c.summary.replace('\'', "")
                ));
            }
            Ok(s)
        }
        other => Err(format!("unsupported shell: {other} (use bash, zsh, or fish)")),
    }
}

#[cfg(test)]
mod unit_tests {
    use super::*;
    use crate::args::{parse, Filter};

    fn args(values: &[&str]) -> Vec<String> {
        values.iter().map(|s| s.to_string()).collect()
    }

    #[test]
    fn parses_commands_aliases_and_combined_options() {
        let a = parse(&args(&["#work", "list", "-laR", "--limit=3", "@bob"])).unwrap();
        assert_eq!(a.command, "ls");
        assert!(a.has("--long") && a.has("--all") && a.recursive());
        assert_eq!(a.num("--limit", 0).unwrap(), 3);
        assert_eq!(
            a.filters,
            vec![Filter::Tag("work".into()), Filter::Assignee("bob".into())]
        );
        let literal = parse(&args(&["add", "./a.tmd", "--", "#literal"])).unwrap();
        assert_eq!(literal.positional, ["#literal"]);
        let set = parse(&args(&["--priority", "1", "set", "--priority", "2"])).unwrap();
        assert_eq!(set.get("--priority"), Some("1"));
        assert_eq!(set.get("write--priority"), Some("2"));
    }

    #[test]
    fn parses_filter_syntax() {
        let cases = [
            ("#tag", Filter::Tag("tag".into())),
            ("@me", Filter::Assignee("me".into())),
            ("/query", Filter::Search("query".into())),
            ("//tmp/a.tmd", Filter::Path("/tmp/a.tmd".into())),
            ("==Heading", Filter::Heading(2, "Heading".into())),
            (":01.02", Filter::Outline("1.2".into())),
            ("^id", Filter::Id("id".into())),
            ("!#tag", Filter::Not(Box::new(Filter::Tag("tag".into())))),
            ("notes.tmd", Filter::Path("notes.tmd".into())),
        ];
        for (input, expected) in cases {
            assert_eq!(args::parse_filter(input), Some(Ok(expected)), "{input}");
        }
        assert_eq!(args::parse_filter("plain"), None);
        assert!(args::parse_filter(":1..2").unwrap().is_err());
    }

    #[test]
    fn dates_round_trip_and_reject_invalid_days() {
        for (y, m, d) in [
            (1970, 1, 1),
            (2000, 2, 29),
            (2024, 2, 29),
            (2026, 12, 31),
            (1969, 12, 31),
        ] {
            let day = days_from_civil(y, m, d);
            assert_eq!(civil_from_days(day), (y, m, d));
            assert_eq!(parse_day(&format_day(day)), Some(day));
        }
        assert_eq!(parse_day("2026-02-29"), None);
        assert_eq!(parse_day("2026-13-01"), None);
        assert_eq!(parse_day("2026-01-01x"), None);
        assert_eq!(
            parse_day("2026-01-01T12:00"),
            Some(days_from_civil(2026, 1, 1))
        );
        assert_eq!(user_date("tomorrow").unwrap(), format_day(today() + 1));
        assert_eq!(user_date("yesterday").unwrap(), format_day(today() - 1));
        assert_eq!(
            user_date("+3d 09:30").unwrap(),
            format!("{} 09:30", format_day(today() + 3))
        );
        assert_eq!(user_date("-2d").unwrap(), format_day(today() - 2));
        assert!(user_date("2026-01-01 24:00").is_err());
        assert!(user_date("soon").is_err());
    }

    #[test]
    fn parses_states_priorities_and_commands() {
        use tmd_core::TaskState::*;
        assert_eq!(parse_state("done").unwrap(), Done);
        assert_eq!(parse_state("cancelled").unwrap(), Canceled);
        assert_eq!(parse_state("closed").unwrap(), Closed);
        assert_eq!(parse_state("open").unwrap(), Open);
        assert!(parse_state("unknown").is_err());
        assert!(parse_state("canceled").is_err());
        assert!(parse_state("completed").is_err());
        assert!(parse_priority("urgent").is_err());
        assert!(parse_priority("p5").is_err());
        assert_eq!(parse_priority("5").unwrap(), 5);
        assert!(parse_priority("0").is_err());
        assert_eq!(
            split_command(r#"editor --title "two words" 'single quote' escaped\ space"#).unwrap(),
            [
                "editor",
                "--title",
                "two words",
                "single quote",
                "escaped space"
            ]
        );
        assert_eq!(split_command("editor ''").unwrap(), ["editor", ""]);
        assert!(split_command("editor 'unterminated").is_err());
    }

    #[test]
    fn matches_globs_and_escapes_output() {
        assert!(glob("*.tmd", "notes.tmd", false));
        assert!(!glob("*.tmd", "notes.md", false));
        assert!(glob("NOTE?.TMD", "notes.tmd", true));
        assert!(glob("[ab].tmd", "a.tmd", false));
        assert!(!glob("[!ab].tmd", "a.tmd", false));
        assert!(glob("a+b", "a+b", false));
        assert_eq!(csv("plain"), "plain");
        assert_eq!(csv("a,\"b\""), "\"a,\"\"b\"\"\"");
        assert_eq!(
            html("<a href=\"x\">&</a>"),
            "&lt;a href=&quot;x&quot;&gt;&amp;&lt;/a&gt;"
        );
    }

    #[test]
    fn matches_headings_and_normalizes_paths() {
        use std::path::{Path, PathBuf};
        assert!(select::heading_matches("Release_Plan", "release plan"));
        assert!(!select::heading_matches("Release", "Planning"));
        let base = Path::new("/nonexistent-tmd-test");
        assert_eq!(
            index::normalize(Path::new("a/../b/./c"), base),
            PathBuf::from("/nonexistent-tmd-test/b/c")
        );
        assert_eq!(
            index::parse_search_dirs("\u{feff}# comment\n /one \n\n/two\n"),
            [PathBuf::from("/one"), PathBuf::from("/two")]
        );
    }
}
