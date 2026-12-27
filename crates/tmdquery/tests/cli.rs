// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use std::fs;
use std::path::PathBuf;
use std::process::{Command, Output};
use std::sync::atomic::{AtomicUsize, Ordering};

static NEXT: AtomicUsize = AtomicUsize::new(0);

struct Env {
    base: PathBuf,
    work: PathBuf,
}

impl Env {
    fn new() -> Self {
        let base = std::env::temp_dir().join(format!(
            "tmd-cli-test-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&base);
        let work = base.join("work");
        fs::create_dir_all(work.join("sub")).unwrap();
        fs::create_dir_all(work.join(".tmdcheck")).unwrap();
        fs::write(
            work.join("a.tmd"),
            "# Project\n\
             - [ ] First #project1 @alice [ created:: 2026-12-20 ]\n\
             \x20 - [ ] Child #project1\n\
             - [ ] Second\n\
             \n\
             ## Release plan\n\
             - [ ] Third #project1\n\
             - [x] Fourth [ completion:: 2026-12-25 ]\n\
             \n\
             Footer.\n",
        )
        .unwrap();
        fs::write(work.join("sub/b.tmd"), "- [ ] Other #other\n").unwrap();
        Self { base, work }
    }

    fn run(&self, args: &[&str]) -> Output {
        Command::new(env!("CARGO_BIN_EXE_tmdquery"))
            .args(args)
            .current_dir(&self.work)
            .env("XDG_CACHE_HOME", self.base.join("cache"))
            .env("XDG_CONFIG_HOME", self.base.join("config"))
            .env("HOME", self.base.join("home"))
            .env_remove("TMDCHECK_BIN")
            .env_remove("TMDPATH")
            .env_remove("TMD_INDEX_DB")
            .output()
            .unwrap()
    }

    fn ok(&self, args: &[&str]) -> String {
        let o = self.run(args);
        assert!(
            o.status.success(),
            "tmd {:?} failed:\n{}\n{}",
            args,
            String::from_utf8_lossy(&o.stdout),
            String::from_utf8_lossy(&o.stderr)
        );
        String::from_utf8(o.stdout).unwrap()
    }

    fn read(&self, name: &str) -> String {
        fs::read_to_string(self.work.join(name)).unwrap()
    }
}

impl Drop for Env {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.base);
    }
}
#[test]
fn lists_and_counts_tasks() {
    let e = Env::new();
    assert_eq!(e.ok(&["count"]).trim(), "6");
    assert_eq!(e.ok(&["count", "where", "done"]).trim(), "1");
    let tree = e.ok(&["tree", "from", "./a.tmd"]);
    assert!(tree.contains("  - [ ] Child"));
    assert!(e.ok(&["grep", "Third"]).contains("a.tmd:7:"));
    let missing = e.run(&["grep", "does-not-exist"]);
    assert_eq!(missing.status.code(), Some(1));
}

#[test]
fn strict_mode_protects_edits_and_multiple_mode_allows_them() {
    let e = Env::new();
    let before = e.read("a.tmd");
    let o = e.run(&["check", "where", "#project1"]);
    assert!(!o.status.success());
    assert_eq!(e.read("a.tmd"), before);

    e.ok(&[
        "check",
        "from",
        "#project1",
        "where",
        "header_level",
        "==",
        "2",
    ]);
    assert!(e.read("a.tmd").contains("- [x] Third"));
    assert!(e.read("a.tmd").contains("- [ ] First"));

    e.ok(&[
        "check",
        "cancelled",
        "from",
        "./a.tmd",
        "where",
        "outline",
        "==",
        "'1.1'",
    ]);
    assert!(e.read("a.tmd").contains("- [/] First"));

    e.ok(&["--multiple", "check", "open", "where", "#project1"]);
    assert!(e.read("a.tmd").contains("- [ ] First"));
    assert!(e.read("a.tmd").contains("- [ ] Third"));

    e.ok(&["undo"]);
    assert!(e.read("a.tmd").contains("- [/] First"));

    let before = e.read("a.tmd");
    e.ok(&[
        "--dry-run",
        "remove",
        "from",
        "./a.tmd",
        "where",
        "title",
        "==",
        "Second",
    ]);
    assert_eq!(e.read("a.tmd"), before);
}

#[test]
fn adds_tasks_with_correct_placement_and_indentation() {
    let e = Env::new();
    e.ok(&["add", "new root", "from", "./a.tmd"]);
    let s = e.read("a.tmd");
    let fourth = s.find("Fourth").unwrap();
    let added = s.find("- [ ] new root").unwrap();
    let footer = s.find("Footer.").unwrap();
    assert!(fourth < added && added < footer);
    assert!(s[added..].starts_with("- [ ] new root"));

    e.ok(&["--multiple", "add", "nested", "from", "#project1"]);
    let s = e.read("a.tmd");
    assert_eq!(s.matches("nested").count(), 3);
    assert!(s.contains("\n  - [ ] nested"));
    assert!(s.contains("\n    - [ ] nested"));

    fs::write(e.work.join("empty.tmd"), "Just notes").unwrap();
    e.ok(&["add", "first", "from", "./empty.tmd"]);
    assert!(e.read("empty.tmd").starts_with("Just notes\n- [ ] first"));
}

#[test]
fn index_tracks_directory_and_file_changes() {
    let e = Env::new();
    let db = e.base.join("index.db");
    let db = db.to_str().unwrap();
    e.ok(&["--index-db", db, "index"]);
    fs::write(e.work.join("sub/c.tmd"), "- [ ] Created later #later\n").unwrap();
    assert!(e
        .ok(&["--index-db", db, "echo", "where", "#later"])
        .contains("Created later"));
    fs::write(e.work.join("sub/c.tmd"), "- [ ] Changed content #later\n").unwrap();
    assert!(e
        .ok(&["--index-db", db, "echo", "where", "#later"])
        .contains("Changed content"));
    fs::remove_file(e.work.join("sub/c.tmd")).unwrap();
    assert!(e
        .ok(&["--index-db", db, "echo", "where", "#later"])
        .is_empty());

    let p1 = e.ok(&["paths", "--json"]);
    let p2 = e.ok(&["--path", "./sub", "--path", ".", "paths", "--json"]);
    let p3 = e.ok(&["--path", ".", "--path", "./sub", "paths", "--json"]);
    assert_ne!(p1, p2);
    assert_eq!(p2, p3);
}

#[test]
fn moves_copies_sorts_and_exports() {
    let e = Env::new();
    e.ok(&[
        "move",
        "--to",
        "./sub/b.tmd",
        "from",
        "./a.tmd",
        "where",
        "title",
        "==",
        "Second",
    ]);
    assert!(!e.read("a.tmd").contains("Second"));
    assert!(e.read("sub/b.tmd").contains("- [ ] Second"));

    e.ok(&[
        "copy", "from", "./a.tmd", "where", "title", "contains", "First",
    ]);
    assert_eq!(e.read("a.tmd").matches("- [ ] First").count(), 2);

    e.ok(&["sort", "title", "--reverse", "from", "./a.tmd"]);
    let s = e.read("a.tmd");
    assert!(s.find("Third").unwrap() < s.find("Fourth").unwrap());

    e.ok(&["export", "--format", "ics", "--output", "tasks.ics"]);
    assert!(e.read("tasks.ics").contains("BEGIN:VTODO"));
}

#[test]
fn writes_tmd_projections_and_agenda() {
    let e = Env::new();
    let today = mdquery::query::today();
    let day = |n| mdquery::query::format_day(today + n);
    fs::write(
        e.work.join("q.tmd"),
        format!(
            "- [x] Prepare [ due:: {} ] ^prepare\n- [ ] Overdue @alice {{.private}} [ due:: {} ] ^old\n- [ ] Later [ due:: {} ] ^later\n",
            day(2),
            day(-1),
            day(20)
        ),
    )
    .unwrap();
    let full = format!("- [x] Prepare [ due:: {} ] ^prepare\n", day(2));
    assert_eq!(e.ok(&["echo", "from", "q.tmd", "where", "^prepare"]), full);
    assert_eq!(
        e.ok(&["select", "*", "from", "q.tmd", "where", "^prepare"]),
        full
    );
    let projected = format!("- [ ] Prepare [ due:: {} ]\n", day(2));
    assert_eq!(
        e.ok(&["select", "title,", "due", "from", "q.tmd", "where", "^prepare"]),
        projected
    );
    assert_eq!(
        e.ok(&["select", "due", ",", "title", "from", "q.tmd", "where", "^prepare"]),
        projected
    );
    assert_eq!(
        e.ok(&["select", "state,", "'hi '", ",", "title", "from", "q.tmd", "where", "^prepare"]),
        "- [x] hi Prepare\n"
    );
    assert_eq!(
        e.ok(&["select", "ROWNUM,", "title", "from", "q.tmd", "where", "@alice", "private"]),
        "1. [ ] Overdue @alice\n"
    );
    let agenda = e.ok(&["agenda", "from", "q.tmd"]);
    assert_eq!(agenda.lines().count(), 1, "{agenda}");
    assert!(agenda.contains("Overdue"));
    let agenda = e.ok(&["agenda", "days", "30", "from", "q.tmd"]);
    assert_eq!(agenda.lines().count(), 2, "{agenda}");
    assert!(agenda.lines().next().unwrap().contains("Overdue"));
}

#[test]
fn rejects_previous_syntax_and_invalid_queries_before_editing() {
    let e = Env::new();
    let before = e.read("a.tmd");
    for args in [
        vec!["#project1", "check"],
        vec!["ls"],
        vec!["select title from a.tmd"],
        vec!["check", "from", "a.tmd", "join", "sub/b.tmd"],
        vec!["remove", "where", "unknown", "==", "1"],
        vec!["echo", "where", "open", "from", "a.tmd"],
    ] {
        let o = e.run(&args);
        assert_eq!(
            o.status.code(),
            Some(2),
            "{args:?}: {}",
            String::from_utf8_lossy(&o.stderr)
        );
    }
    assert_eq!(e.read("a.tmd"), before);
}
