// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use mdq::files::{Loader, Options};
use mdq::query::{self, Engine};
use std::io::Write;

const HELP: &str = "\
Usage: mdq <action> [from <source> ...] [where <condition> ...] [group by <field> ... [having <condition> ...]] [order by <field> ...] [limit <n>] [offset <n>]

Actions:
  echo                         Copy matching Markdown nodes
  select \\*                   Copy matching Markdown nodes
  select <field>, ...          Write selected fields as a Markdown list
  select distinct <field>, ... Write distinct selected values
  select ROWNUM, ...           Write selected fields as a numbered list
  describe <action> ...        Estimate the cost of a query without executing it

Sources:
  search_dirs                  Default search directories
  <path>                       A document or directory
  %tag or '#tag'               Tagged nodes and their descendants
  locate(criteria ...)         Find one document using mdlocate
  [left|right|full] join       Join another source; optional alias and on condition

Fragments and destinations:
  {text {expression}}          Insert expression values into Markdown text
  select ... into DESTINATION  Append selected results to a document
  FIELD [not] in (select ...)  Test membership in a subquery result

Predicates:
  header, list, numbers, bullets, item, ordered, tasks, table, paragraph, quote,
  code, italic, bold, underline, strike, link, image, rule

Fields:
  a (current node), type, text, len, count, innersrc, outersrc, level, header_level, index,
  h1_index ... h6_index, file, line, url, parent, section

Functions:
  text b                       Apply a field to the node named by an alias
  ellipsis 10 [separator]      Shorten text or a joined list
  ellipsis 20 upper text       Combine functions
  rank priority                Rank rows; also dense_rank
  upper, lower, trim, first, last, reverse, words, concat, default
  total, sum, min, max, collect   Aggregate grouped rows

Options:
  -C DIR                       Use DIR as the project directory
  -I DIR                       Add a search directory (repeatable)
  --gui                        Show the results in the tmdquery desktop application
  --hidden                     Include hidden files and directories
  --json                       Write the cost analysis of describe as JSON
  --help                       Show help
  --version                    Show version

Example:
  mdq select text from notes.md where header level == 2
";

fn main() {
    let mut args = Vec::new();
    let mut options = Options::default();
    let mut json_output = false;
    let mut gui = false;
    let mut iter = std::env::args_os().skip(1);
    let fail = |code: i32, e: String| -> ! {
        eprintln!("mdq: {e}");
        std::process::exit(code);
    };
    while let Some(a) = iter.next() {
        let a = a
            .into_string()
            .unwrap_or_else(|_| fail(2, "arguments must be valid UTF-8".into()));
        match a.as_str() {
            "--help" | "-h" => {
                print!("{HELP}");
                return;
            }
            "--version" | "-V" => {
                println!("mdq {}", env!("CARGO_PKG_VERSION"));
                return;
            }
            "--hidden" => options.hidden = true,
            "--json" => json_output = true,
            "--gui" => gui = true,
            "-C" | "-I" => {
                let v = iter
                    .next()
                    .and_then(|v| v.into_string().ok())
                    .unwrap_or_else(|| fail(2, format!("{a} requires a value")));
                if a == "-C" {
                    options.project = Some(v);
                } else {
                    if v.is_empty() {
                        fail(2, "-I requires a directory".into());
                    }
                    options.paths.push(v);
                }
            }
            _ if a.starts_with("-I") => options.paths.push(a[2..].to_string()),
            _ => args.push(a),
        }
    }
    if args.is_empty() {
        eprint!("{HELP}");
        std::process::exit(2);
    }
    let describe = args[0] == "describe";
    if describe {
        args.remove(0);
        if args.is_empty() {
            fail(2, "describe requires an action: echo or select".into());
        }
    }
    if !matches!(args[0].as_str(), "echo" | "select") {
        fail(
            2,
            format!("unknown action: {} (use echo or select)", args[0]),
        );
    }
    if json_output && !describe {
        fail(2, "--json is supported only with describe".into());
    }
    let q = query::parse(&args, false).unwrap_or_else(|e| fail(2, e));
    if !q.action_args.is_empty() {
        fail(2, format!("unexpected argument: {}", q.action_args[0]));
    }
    let mut engine = Engine::new();
    engine
        .validate_conditions(&q)
        .unwrap_or_else(|e| fail(2, e));
    let loader = Loader::new(&options).unwrap_or_else(|e| fail(1, e));
    if gui {
        if json_output {
            fail(2, "--gui cannot be combined with --json".into());
        }
        let mut forwarded: Vec<String> = std::env::args().skip(1).collect();
        forwarded.retain(|a| a != "--gui");
        mdq::gui::launch("mdq", &forwarded, false).unwrap_or_else(|e| fail(1, e));
        return;
    }
    let _cache = mdq::locate::CacheGuard::new();
    let output = if describe {
        let plan = engine
            .describe(&q, |s| loader.load(s))
            .unwrap_or_else(|e| fail(1, e));
        if json_output {
            serde_json::to_string_pretty(&plan).unwrap() + "\n"
        } else {
            mdq::cost::render(&plan)
        }
    } else {
        let rows = engine
            .execute(&q, |s| loader.load(s))
            .unwrap_or_else(|e| fail(1, e));
        if let Some(dest) = &q.into {
            let result = (|| -> Result<(), String> {
                let path = mdq::into::destination(&loader.locate_context(), dest, false)?;
                let before = mdq::into::read(&path)?;
                let (after, count) =
                    mdq::into::append(&engine, &q, &rows, before.as_deref().unwrap_or(""))?;
                if count > 0 {
                    mdq::into::write_markdown(&path, before.as_deref(), &after)?;
                }
                eprintln!("mdq: appended {count} item(s) to {}", path.display());
                Ok(())
            })();
            result.unwrap_or_else(|e| fail(1, e));
            String::new()
        } else {
            mdq::preview::render(&engine, &q, &rows).unwrap_or_else(|e| fail(1, e))
        }
    };
    if let Err(e) = std::io::stdout().write_all(output.as_bytes()) {
        if e.kind() != std::io::ErrorKind::BrokenPipe {
            fail(1, e.to_string());
        }
    }
}
