// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Launch the read-only Markdown version of the tmdquery desktop application.

const HELP: &str = "\
Usage: mdquery [options] [query ...]

Open the limited, read-only version of tmdquery for Markdown documents.

Options:
  -C DIR       Use DIR as the project directory
  -I DIR       Add a search directory (repeatable)
  --hidden     Include hidden files and directories
  --help       Show help
  --version    Show version

Supported actions: echo, select, describe.
Use mdq for Markdown queries on the command line.

Example:
  mdquery -I ./docs select text from search_dirs where header
";

fn fail(code: i32, message: &str) -> ! {
    eprintln!("mdquery: {message}");
    std::process::exit(code);
}

fn main() {
    let mut args = Vec::new();
    for arg in std::env::args_os().skip(1) {
        args.push(
            arg.into_string()
                .unwrap_or_else(|_| fail(2, "arguments must be valid UTF-8")),
        );
    }
    if args.len() == 1 {
        match args[0].as_str() {
            "--help" | "-h" => {
                print!("{HELP}");
                return;
            }
            "--version" | "-V" => {
                println!("mdquery {}", env!("CARGO_PKG_VERSION"));
                return;
            }
            _ => {}
        }
    }
    let mut query = Vec::new();
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        match a {
            "-C" | "-I" => {
                i += 1;
                if i >= args.len() || args[i].is_empty() {
                    fail(2, &format!("{a} requires a value"));
                }
            }
            "--hidden" => {}
            _ if a.starts_with("-I") && a.len() > 2 => {}
            _ if a.starts_with('-') && a != "-" => {
                fail(2, &format!("unknown option: {a}"));
            }
            _ => query.push(args[i].clone()),
        }
        i += 1;
    }
    if !query.is_empty() {
        let inner = if query[0] == "describe" {
            &query[1..]
        } else {
            &query[..]
        };
        if inner.is_empty() || !matches!(inner[0].as_str(), "echo" | "select") {
            fail(
                2,
                "the limited version supports only echo, select, and describe",
            );
        }
        let q = mdq::query::parse(inner, false).unwrap_or_else(|e| fail(2, &e));
        if !q.action_args.is_empty() {
            fail(2, &format!("unexpected argument: {}", q.action_args[0]));
        }
        mdq::query::Engine::new()
            .validate_conditions(&q)
            .unwrap_or_else(|e| fail(2, &e));
    }
    mdq::gui::launch("mdq", &args, true).unwrap_or_else(|e| fail(1, &e));
}
