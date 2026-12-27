// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use serde_json::Value;
use std::fs;
use std::io::Write;
use std::path::PathBuf;
use std::process::{Command, Output, Stdio};
use std::sync::atomic::{AtomicUsize, Ordering};
use tmd_core::{Task, TaskState};

static NEXT: AtomicUsize = AtomicUsize::new(0);

const DOC: &str = "# Project

- [ ] Alpha [ priority:: 2 ] [ tags:: work ] [ assignee:: alice ] [ created:: 2026-12-20 ] [ due:: 2026-12-27 ] ^alpha
  - [ ] Child [ created:: 2026-12-21 ] ^child
- [x] Beta [ created:: 2026-12-20 ] [ completion:: 2026-12-25 ] ^beta
- [/] Gamma [ created:: 2026-12-22 ] [ cancelled:: 2026-12-24 ] ^gamma

# Other

- [ ] Delta [ created:: 2026-12-26 ] ^delta
";

struct Env {
    base: PathBuf,
    work: PathBuf,
}

impl Env {
    fn new() -> Self {
        let base = std::env::temp_dir().join(format!(
            "tmd-commands-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&base);
        let work = base.join("work");
        for dir in [
            "work/.tmdcheck",
            "work/sub",
            "home",
            "config/tmdcheck",
            "cache",
            "bin",
        ] {
            fs::create_dir_all(base.join(dir)).unwrap();
        }
        fs::write(work.join("a.tmd"), DOC).unwrap();
        fs::write(
            work.join("sub/b.tmd"),
            "- [ ] Nested document [ tags:: other ] ^nested\n",
        )
        .unwrap();
        let base = fs::canonicalize(base).unwrap();
        let work = base.join("work");
        Self { base, work }
    }

    fn cmd(&self, args: &[&str]) -> Command {
        let mut c = Command::new(env!("CARGO_BIN_EXE_tmdquery"));
        c.args(args)
            .current_dir(&self.work)
            .env("HOME", self.base.join("home"))
            .env("USERPROFILE", self.base.join("home"))
            .env("XDG_CONFIG_HOME", self.base.join("config"))
            .env("XDG_CACHE_HOME", self.base.join("cache"))
            .env_remove("TMDPATH")
            .env_remove("TMD_INDEX_DB")
            .env_remove("TMDCHECK_BIN")
            .env_remove("VISUAL")
            .env_remove("EDITOR")
            .env("DISPLAY", "")
            .stdin(Stdio::null());
        c
    }

    fn run(&self, args: &[&str]) -> Output {
        self.cmd(args).output().unwrap()
    }

    fn ok(&self, args: &[&str]) -> String {
        success(self.run(args), args)
    }

    fn fail(&self, args: &[&str]) -> Output {
        let o = self.run(args);
        assert!(
            !o.status.success(),
            "tmd {:?} unexpectedly succeeded:\n{}",
            args,
            String::from_utf8_lossy(&o.stdout)
        );
        o
    }

    fn json(&self, args: &[&str]) -> Value {
        let mut args = args.to_vec();
        args.insert(0, "--json");
        let s = self.ok(&args);
        serde_json::from_str(&s).unwrap_or_else(|e| panic!("invalid JSON for {args:?}: {e}\n{s}"))
    }

    fn input(&self, args: &[&str], input: &str) -> Output {
        let mut child = self
            .cmd(args)
            .stdin(Stdio::piped())
            .stdout(Stdio::piped())
            .stderr(Stdio::piped())
            .spawn()
            .unwrap();
        child
            .stdin
            .take()
            .unwrap()
            .write_all(input.as_bytes())
            .unwrap();
        child.wait_with_output().unwrap()
    }

    fn read(&self, name: &str) -> String {
        fs::read_to_string(self.work.join(name)).unwrap()
    }

    fn write(&self, name: &str, content: &str) {
        fs::write(self.work.join(name), content).unwrap();
    }

    fn task(&self, id: &str) -> Task {
        let doc = tmd_core::parse(&self.read("a.tmd"));
        doc.tasks
            .into_iter()
            .find(|t| t.id.as_deref() == Some(id))
            .unwrap_or_else(|| panic!("missing task {id}:\n{}", self.read("a.tmd")))
    }

    fn ids(&self, filters: &[&str]) -> Vec<String> {
        let mut args = vec!["export", "--format", "json"];
        args.extend(filters);
        let v: Value = serde_json::from_str(&self.ok(&args)).unwrap();
        v.as_array()
            .unwrap()
            .iter()
            .map(|t| t["id"].as_str().unwrap_or("").to_string())
            .collect()
    }

    fn external(&self, name: &str) -> PathBuf {
        let p = self.base.join(name);
        fs::create_dir_all(&p).unwrap();
        fs::write(
            p.join(format!("{name}.tmd")),
            format!("- [ ] From {name}\n"),
        )
        .unwrap();
        p
    }

    #[cfg(unix)]
    fn script(&self, name: &str, body: &str) -> PathBuf {
        use std::os::unix::fs::PermissionsExt;
        let p = self.base.join("bin").join(name);
        fs::write(&p, format!("#!/bin/sh\n{body}\n")).unwrap();
        fs::set_permissions(&p, fs::Permissions::from_mode(0o755)).unwrap();
        p
    }
}

impl Drop for Env {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.base);
    }
}

fn success(o: Output, args: &[&str]) -> String {
    assert!(
        o.status.success(),
        "tmd {:?} failed ({}):\nstdout:\n{}\nstderr:\n{}",
        args,
        o.status,
        String::from_utf8_lossy(&o.stdout),
        String::from_utf8_lossy(&o.stderr)
    );
    String::from_utf8(o.stdout).unwrap()
}

fn strings(v: &Value) -> Vec<String> {
    v.as_array()
        .unwrap()
        .iter()
        .map(|x| x.as_str().unwrap().to_string())
        .collect()
}

#[test]
fn help_version_and_completion_cover_every_command() {
    let e = Env::new();
    let help = e.ok(&["--help"]);
    assert!(help.contains("Usage: tmdquery"));
    assert_eq!(
        e.ok(&["--version"]).trim(),
        format!("tmdquery {}", env!("CARGO_PKG_VERSION"))
    );
    let commands = [
        "echo",
        "select",
        "agenda",
        "tree",
        "grep",
        "count",
        "edit",
        "export",
        "convert",
        "check",
        "toggle",
        "add",
        "remove",
        "rename",
        "set",
        "tag",
        "untag",
        "assign",
        "note",
        "move",
        "copy",
        "sort",
        "archive",
        "new",
        "lint",
        "index",
        "undo",
        "paths",
        "completion",
        "help",
    ];
    let bash = e.ok(&["completion", "bash"]);
    let zsh = e.ok(&["completion", "zsh"]);
    let fish = e.ok(&["completion", "fish"]);
    for c in commands {
        assert!(help.lines().any(|l| l.trim_start().starts_with(c)), "{c}");
        let h = e.ok(&["help", c]);
        assert!(
            h.contains(&format!("<command>")) || h.contains(c),
            "{c}: {h}"
        );
        assert_eq!(h, e.ok(&[c, "--help"]));
        assert!(bash.contains(c));
        assert!(zsh.contains(c));
        assert!(
            fish.split_whitespace().any(|w| w.trim_matches('\'') == c),
            "{c}"
        );
    }
    assert!(bash.contains("complete -o filenames -F _tmdquery_query tmdquery"));
    e.fail(&["completion", "unknown"]);
    e.fail(&["help", "unknown"]);
}

#[cfg(unix)]
#[test]
fn standalone_cli_never_forwards_invocations_to_desktop() {
    let e = Env::new();
    let marker = e.base.join("launched");
    let fake = e.script("tmdcheck", &format!("touch '{}'", marker.display()));
    for args in [
        vec![],
        vec!["a.tmd"],
        vec!["./a.tmd"],
        vec!["--preview"],
        vec!["--panel"],
        vec!["query", "a.tmd"],
        vec!["check-due"],
        vec!["unknown"],
        vec!["#work"],
        vec!["--json"],
    ] {
        let o = e.cmd(&args).env("TMDCHECK_BIN", &fake).output().unwrap();
        assert!(!o.status.success(), "{args:?}");
        assert!(!marker.exists(), "{args:?} launched the desktop");
    }
    let empty = e.run(&[]);
    assert_eq!(empty.status.code(), Some(2));
    assert!(String::from_utf8_lossy(&empty.stderr).contains("Usage: tmdquery"));
    let exported = e.ok(&["export", "from", "a.tmd"]);
    assert_eq!(tmd_core::parse(&exported).tasks.len(), 5);
    assert!(e
        .ok(&["export", "--output", "out.md", "from", "a.tmd"])
        .is_empty());
    assert_eq!(e.read("out.md"), exported);
}

#[test]
fn invalid_arguments_fail_without_changing_documents() {
    let e = Env::new();
    for args in [
        vec!["echo", "--bogus"],
        vec!["echo", "limit"],
        vec!["echo", "limit", "abc"],
        vec!["--strict", "--multiple", "echo"],
        vec!["check", ":0"],
        vec!["check", "=======Title"],
        vec!["check", "where", "#"],
        vec!["echo", "from", "./missing.tmd"],
        vec!["count", "where", "priority", "==", "abc"],
        vec!["count", "where", "state", "==", "unknown"],
        vec!["echo", "unexpected"],
        vec!["--json=true", "echo"],
    ] {
        e.fail(&args);
    }
    assert_eq!(e.read("a.tmd"), DOC);
}

#[test]
fn filters_select_and_combine_tasks() {
    let e = Env::new();
    assert_eq!(e.ids(&["where", "#work"]), ["alpha"]);
    assert_eq!(e.ids(&["where", "@alice"]), ["alpha"]);
    assert_eq!(e.ids(&["where", "title", "contains", "DELTA"]), ["delta"]);
    assert_eq!(e.ids(&["where", "^child"]), ["child"]);
    assert_eq!(
        e.ids(&["from", "./a.tmd", "where", "outline", "==", "'1.1.1'"]),
        ["child"]
    );
    assert_eq!(
        e.ids(&["from", "./a.tmd", "where", "h1_index", "==", "1"]),
        ["delta"]
    );
    assert_eq!(e.ids(&["from", "./a.tmd", "where", "done"]), ["beta"]);
    assert_eq!(e.ids(&["where", "cancelled"]), ["gamma"]);
    assert_eq!(
        e.ids(&["where", "done", "or", "cancelled"]),
        ["beta", "gamma"]
    );
    assert_eq!(e.ids(&["where", "priority", "==", "2"]), ["alpha"]);
    assert_eq!(e.ids(&["where", "due", "==", "2026-12-27"]), ["alpha"]);
    assert_eq!(
        e.ids(&["from", "./a.tmd", "where", "open", "not", "#work"]),
        ["child", "delta"]
    );
    assert_eq!(
        e.ids(&["where", "^alpha", "or", "^delta"]),
        ["alpha", "delta"]
    );
    assert_eq!(e.ids(&["where", "#work", "and", "@alice"]), ["alpha"]);
    assert!(e
        .ids(&["from", "./a.tmd", "where", "#work", "h1_index", "==", "1"])
        .is_empty());
}

#[test]
fn listing_tree_and_find_options() {
    let e = Env::new();
    e.write(".hidden.tmd", "- [ ] Hidden\n");
    e.write("empty.tmd", "# Empty\n");
    assert!(!e.ok(&["echo"]).contains("Hidden"));
    let all = e.ok(&["echo", "--hidden"]);
    assert!(all.contains("Hidden"));
    assert!(all.contains("Nested document"));
    assert_eq!(e.ok(&["echo", "limit", "1"]).lines().count(), 2);
    assert!(e
        .ok(&["select", "title", "order", "by", "title", "desc", "limit", "1"])
        .contains("Nested document"));

    let tree = e.ok(&["tree", "--long", "from", "./a.tmd"]);
    assert!(tree.contains("Alpha"));
    assert!(tree.contains("Child"));
    assert!(!tree.contains('├'));
    let shallow = e.ok(&["tree", "--depth", "1", "from", "./a.tmd"]);
    assert!(!shallow.contains("Child"));
}

#[test]
fn grep_supports_patterns_context_and_output_modes() {
    let e = Env::new();
    assert_eq!(
        e.ok(&["grep", "Alpha", "--only-matching"]).trim(),
        "a.tmd:3:Alpha"
    );
    assert_eq!(e.run(&["grep", "project"]).status.code(), Some(1));
    assert!(e
        .ok(&["grep", "--ignore-case", "project"])
        .contains("Project"));
    assert!(e.ok(&["grep", "--fixed-strings", "[x]"]).contains("Beta"));
    assert_eq!(
        e.ok(&["grep", "--files-with-matches", "Delta"]).trim(),
        "a.tmd"
    );
    assert_eq!(
        e.ok(&["grep", "--files-without-match", "Delta"]).trim(),
        "sub/b.tmd"
    );
    assert_eq!(
        e.ok(&["grep", "--count", "created", "from", "./a.tmd"])
            .trim(),
        "a.tmd:5"
    );
    assert!(e.ok(&["grep", "--quiet", "Alpha"]).is_empty());
    let context = e.ok(&["grep", "Beta", "--after-context", "1", "from", "./a.tmd"]);
    assert!(context.contains("Beta") && context.contains("Gamma"));
    assert_eq!(
        e.ok(&["grep", "--glob", "b.tmd", "--files-with-matches", "Nested"])
            .trim(),
        "sub/b.tmd"
    );
    e.fail(&["grep", "["]);
    e.fail(&["grep"]);
}

#[test]
fn counts_documents_and_tasks() {
    let e = Env::new();
    assert_eq!(e.json(&["count"])["count"], 6);
    assert_eq!(e.ok(&["count", "from", "./a.tmd"]).trim(), "5");
}

#[test]
fn cat_prints_documents_and_selected_subtrees() {
    let e = Env::new();
    assert_eq!(e.ok(&["echo", "from", "./a.tmd"]).lines().count(), 6);
    let sub = e.ok(&["echo", "where", "^alpha"]);
    assert!(sub.contains("Alpha") && sub.contains("Child"));
    assert!(!sub.contains("Beta"));
}

#[test]
fn changes_states_and_toggles_recursive_tasks() {
    let e = Env::new();
    for (option, state) in [
        ("done", TaskState::Done),
        ("cancelled", TaskState::Canceled),
        ("closed", TaskState::Closed),
        ("open", TaskState::Open),
    ] {
        e.ok(&["check", option, "where", "^delta"]);
        assert_eq!(e.task("delta").state, state);
    }
    e.ok(&["--multiple", "toggle", "where", "^alpha", "or", "^child"]);
    assert_eq!(e.task("alpha").state, TaskState::Done);
    assert_eq!(e.task("child").state, TaskState::Done);
    e.ok(&["toggle", "where", "^alpha"]);
    assert_eq!(e.task("alpha").state, TaskState::Open);
}

#[test]
fn adds_tasks_with_metadata_and_standard_input() {
    let e = Env::new();
    e.ok(&[
        "add",
        "First new",
        "from",
        "./a.tmd",
        "--first",
        "--priority",
        "1",
        "--due",
        "2027-01-02",
        "--add-tag",
        "new",
        "--assign",
        "bob",
    ]);
    let doc = tmd_core::parse(&e.read("a.tmd"));
    let t = doc
        .tasks
        .iter()
        .find(|t| t.text.contains("First new"))
        .unwrap();
    assert_eq!(t.priority, Some(1));
    assert_eq!(t.due.as_deref(), Some("2027-01-02"));
    assert!(t.tags.contains(&"new".to_string()));
    assert!(t.assignees.contains(&"bob".to_string()));

    let o = e.input(
        &["add", "--stdin", "from", "./a.tmd"],
        "Input one\nInput two\n",
    );
    success(o, &["add", "--stdin"]);
    assert!(e.read("a.tmd").contains("- [ ] Input one"));
    assert!(e.read("a.tmd").contains("- [ ] Input two"));

    e.ok(&["add", "Created", "--create", "from", "./created.tmd"]);
    assert!(e.read("created.tmd").contains("- [ ] Created"));
    e.fail(&["add", "Missing", "from", "./absent.tmd"]);
    assert!(!e.work.join("absent.tmd").exists());
}

#[test]
fn edits_metadata_tags_assignees_names_and_notes() {
    let e = Env::new();
    e.ok(&["rename", "Renamed", "where", "^alpha"]);
    assert!(e.task("alpha").text.starts_with("Renamed"));
    assert_eq!(e.task("alpha").priority, Some(2));

    e.ok(&[
        "set",
        "priority=1",
        "due=2027-02-03",
        "team=core",
        "where",
        "^alpha",
    ]);
    assert_eq!(e.task("alpha").priority, Some(1));
    assert_eq!(e.task("alpha").due.as_deref(), Some("2027-02-03"));
    assert!(e.task("alpha").raw.contains("team:: core"));
    e.ok(&[
        "set",
        "priority=none",
        "due=none",
        "team=none",
        "where",
        "^alpha",
    ]);
    assert_eq!(e.task("alpha").priority, None);
    assert_eq!(e.task("alpha").due, None);
    assert!(!e.task("alpha").raw.contains("team::"));

    e.ok(&["tag", "urgent", "review", "where", "^alpha"]);
    assert!(e.task("alpha").tags.contains(&"urgent".to_string()));
    e.ok(&["untag", "urgent", "where", "^alpha"]);
    assert!(!e.task("alpha").tags.contains(&"urgent".to_string()));
    e.ok(&["untag", "review", "where", "^alpha"]);
    assert!(!e.task("alpha").tags.contains(&"review".to_string()));

    e.ok(&["assign", "bob", "where", "^alpha"]);
    assert!(e.task("alpha").assignees.contains(&"bob".to_string()));
    e.ok(&["assign", "--clear", "where", "^alpha"]);
    e.ok(&["assign", "bob", "where", "^alpha"]);
    assert_eq!(e.task("alpha").assignees, ["bob"]);
    e.ok(&["assign", "--clear", "where", "^alpha"]);
    assert!(e.task("alpha").assignees.is_empty());

    e.ok(&["note", "Remember this", "where", "^alpha"]);
    assert!(e.read("a.tmd").contains("Remember this"));
    let before = e.read("a.tmd");
    e.fail(&["set", "priority=8", "where", "^alpha"]);
    e.fail(&["set", "due=2027-02-30", "where", "^alpha"]);
    assert_eq!(e.read("a.tmd"), before);
}

#[test]
fn removes_tasks_with_confirmation_and_child_preservation() {
    let e = Env::new();
    let declined = e.input(&["remove", "--interactive", "where", "^alpha"], "n\n");
    let _ = declined;
    assert_eq!(e.read("a.tmd"), DOC);

    e.ok(&["remove", "--keep-children", "where", "^alpha"]);
    assert!(!e.read("a.tmd").contains("Alpha"));
    assert!(e.read("a.tmd").contains("Child"));
    e.ok(&["undo"]);
    assert_eq!(e.read("a.tmd"), DOC);

    e.ok(&["remove", "where", "^alpha"]);
    assert!(!e.read("a.tmd").contains("Alpha"));
    assert!(!e.read("a.tmd").contains("Child"));
    e.ok(&["remove", "where", "^delta"]);
    assert!(e.read("a.tmd").contains("# Other"));
    assert!(!e.read("a.tmd").contains("Delta"));
}

#[test]
fn moves_copies_sorts_and_archives_documents() {
    let e = Env::new();
    e.ok(&[
        "copy",
        "--to",
        "./sub/b.tmd",
        "--under",
        "^nested",
        "where",
        "^delta",
    ]);
    assert!(e.read("a.tmd").contains("Delta"));
    assert!(e.read("sub/b.tmd").contains("Delta"));

    e.ok(&["move", "--to", "./new.tmd", "--create", "where", "^alpha"]);
    assert!(!e.read("a.tmd").contains("Alpha"));
    assert!(e.read("new.tmd").contains("Child"));

    e.write(
        "sort.tmd",
        "- [ ] Zulu [ priority:: 3 ]\n- [ ] Alpha [ priority:: 1 ]\n- [ ] Mike [ priority:: 2 ]\n",
    );
    e.ok(&["sort", "from", "./sort.tmd"]);
    let s = e.read("sort.tmd");
    assert!(s.find("Alpha").unwrap() < s.find("Mike").unwrap());
    assert!(s.find("Mike").unwrap() < s.find("Zulu").unwrap());
    e.ok(&["sort", "title", "--reverse", "from", "./sort.tmd"]);
    let s = e.read("sort.tmd");
    assert!(s.find("Zulu").unwrap() < s.find("Alpha").unwrap());

    e.ok(&[
        "--multiple",
        "archive",
        "--to",
        "./archive.tmd",
        "from",
        "./a.tmd",
    ]);
    let archived = e.read("archive.tmd");
    assert!(archived.contains("Beta") && archived.contains("Gamma"));
    assert!(!e.read("a.tmd").contains("Beta"));
    e.fail(&["move", "--to", "./missing.tmd", "where", "^child"]);
}

#[test]
fn creates_documents_and_undoes_edits_safely() {
    let e = Env::new();
    e.fail(&["undo"]);
    e.ok(&["new", "created.tmd", "--title", "Created document"]);
    assert!(e.read("created.tmd").contains("# Created document"));
    e.fail(&["new", "created.tmd"]);
    e.ok(&["undo"]);
    assert!(!e.work.join("created.tmd").exists());

    e.ok(&["rename", "Changed", "where", "^delta"]);
    assert!(!e.ok(&["undo", "--list"]).trim().is_empty());
    let changed = e.read("a.tmd") + "External edit\n";
    e.write("a.tmd", &changed);
    e.fail(&["undo"]);
    assert_eq!(e.read("a.tmd"), changed);
    e.ok(&["undo", "--force"]);
    assert_eq!(e.read("a.tmd"), DOC);
}

#[test]
fn exports_all_text_formats() {
    let e = Env::new();
    assert_eq!(e.ok(&["export", "from", "./a.tmd"]).lines().count(), 5);
    let html = e.ok(&["export", "--format", "html", "from", "./a.tmd"]);
    assert!(html.contains("<html") && html.contains("Alpha"));
    let csv = e.ok(&["export", "--format", "csv", "where", "^alpha"]);
    assert!(csv.starts_with("path,line,outline,state,text"));
    assert!(csv.contains("Alpha"));
    let ics = e.ok(&["export", "--format", "ics", "where", "^alpha"]);
    assert!(ics.contains("BEGIN:VCALENDAR") && ics.contains("SUMMARY:"));
    let json = e.json(&["export", "where", "^alpha"]);
    assert_eq!(json.as_array().unwrap().len(), 1);
    e.fail(&["export", "--format", "unknown"]);
    e.fail(&["export", "--output", "a.tmd"]);
    assert_eq!(e.read("a.tmd"), DOC);
}

#[test]
fn converts_documents_and_standard_input() {
    let e = Env::new();
    for format in ["car", "par"] {
        let output = format!("converted.{format}");
        e.ok(&["convert", "a.tmd", "--output", &output]);
        let converted = e.read(&output);
        assert!(converted.contains("Alpha"), "{converted}");
        let back = e.ok(&["convert", &output, "--to", "tmd"]);
        assert!(back.contains("Alpha"), "{back}");
        e.fail(&["convert", "a.tmd", "--output", &output]);
        assert_eq!(e.read(&output), converted);
    }
    let o = e.input(&["convert", "-", "--to", "car"], "- [ ] From stdin\n");
    assert!(success(o, &["convert"]).contains("From stdin"));
    e.ok(&["--dry-run", "convert", "a.tmd", "--output", "dry.car"]);
    assert!(!e.work.join("dry.car").exists());
    e.fail(&["convert", "a.tmd"]);
    e.fail(&["convert", "a.tmd", "--to", "unknown"]);
    e.fail(&["convert", "a.tmd", "--output", "a.tmd"]);
}

#[test]
fn lint_reports_duplicate_ids_and_inconsistent_tasks() {
    let e = Env::new();
    assert_eq!(e.json(&["lint"]), serde_json::json!([]));
    e.write(
        "bad.tmd",
        "- [x] Parent ^same\n  - [ ] Child ^same\n- [ ] Invalid [ priority:: 9 ]\n```\nunclosed\n",
    );
    let o = e.fail(&["--json", "lint", "from", "./bad.tmd"]);
    let text = String::from_utf8_lossy(&o.stdout);
    assert!(text.contains("duplicate id"), "{text}");
    assert!(text.contains("open subtask"), "{text}");
    assert!(text.to_lowercase().contains("invalid priority"), "{text}");
    assert!(text.contains("unclosed"), "{text}");
}

#[test]
fn index_rebuild_clear_and_memory_modes() {
    let e = Env::new();
    let initial = e.json(&["index"]);
    assert_eq!(initial["documents"], 2);
    assert_eq!(initial["tasks"], 6);
    assert_eq!(e.json(&["index", "--rebuild"])["documents"], 2);
    e.fail(&["index", "--clear", "--rebuild"]);
    e.ok(&["index", "--clear"]);
    let memory = e.json(&["--no-index", "paths"]);
    assert!(memory["index_db"].is_null());

    let db = e.base.join("custom.db");
    let o = e
        .cmd(&["paths", "--json"])
        .env("TMD_INDEX_DB", &db)
        .output()
        .unwrap();
    let v: Value = serde_json::from_str(&success(o, &["paths"])).unwrap();
    assert_eq!(v["index_db"], db.to_str().unwrap());

    let unrelated = e.base.join("unrelated.db");
    {
        let c = rusqlite::Connection::open(&unrelated).unwrap();
        c.execute_batch("CREATE TABLE unrelated(x);").unwrap();
    }
    e.fail(&["--index-db", unrelated.to_str().unwrap(), "echo"]);
}

#[test]
fn combines_configured_environment_and_project_search_directories() {
    let e = Env::new();
    let configured = e.external("configured");
    let environment = e.external("environment");
    let extra = e.external("extra");
    let home = e.base.join("home");
    fs::create_dir_all(home.join("notes")).unwrap();
    fs::write(home.join("notes/home.tmd"), "- [ ] Home note\n").unwrap();

    let config = e.base.join("config/tmdcheck/search.dirs");
    fs::write(
        &config,
        format!(
            "# defaults\n{}\n\n~/notes\n{}\n",
            configured.display(),
            e.work.display()
        ),
    )
    .unwrap();
    let env = std::env::join_paths([&environment, &configured]).unwrap();
    let run = |args: &[&str], dir: &PathBuf| {
        let o = e
            .cmd(args)
            .current_dir(dir)
            .env("TMDPATH", &env)
            .output()
            .unwrap();
        success(o, args)
    };
    let v: Value = serde_json::from_str(&run(
        &["--path", extra.to_str().unwrap(), "paths", "--json"],
        &e.work,
    ))
    .unwrap();
    let mut expected: Vec<String> = [
        e.work.clone(),
        configured.clone(),
        environment.clone(),
        extra.clone(),
        home.join("notes"),
    ]
    .iter()
    .map(|p| p.display().to_string())
    .collect();
    expected.sort();
    assert_eq!(strings(&v["search_paths"]), expected);

    let listing = run(&["select", "file"], &e.work.join("sub"));
    for name in [
        "a.tmd",
        "configured.tmd",
        "environment.tmd",
        "home.tmd",
        "b.tmd",
    ] {
        assert_eq!(
            listing
                .lines()
                .filter(|l| l
                    .rsplit('/')
                    .next()
                    .unwrap_or("")
                    .trim_start_matches("- [ ] ")
                    == name)
                .count(),
            if name == "a.tmd" { 5 } else { 1 },
            "{name}: {listing}"
        );
    }
    assert!(run(&["echo", "from", "./configured.tmd"], &e.work).contains("From configured"));

    let explicit: Value = serde_json::from_str(&run(
        &["-C", extra.to_str().unwrap(), "paths", "--json"],
        &e.work,
    ))
    .unwrap();
    assert_eq!(explicit["project"], extra.to_str().unwrap());
    let roots = strings(&explicit["search_paths"]);
    assert!(roots.contains(&extra.display().to_string()));
    assert!(roots.contains(&configured.display().to_string()));
    assert!(roots.contains(&environment.display().to_string()));

    // The default XDG location is used when XDG_CONFIG_HOME is unset.
    fs::create_dir_all(home.join(".config/tmdcheck")).unwrap();
    fs::write(home.join(".config/tmdcheck/search.dirs"), "~/notes\n").unwrap();
    let o = e
        .cmd(&["paths", "--json"])
        .env_remove("XDG_CONFIG_HOME")
        .output()
        .unwrap();
    let v: Value = serde_json::from_str(&success(o, &["paths"])).unwrap();
    assert!(strings(&v["search_paths"]).contains(&home.join("notes").display().to_string()));

    fs::remove_file(&config).unwrap();
    fs::create_dir(&config).unwrap();
    let o = e.fail(&["paths"]);
    assert!(String::from_utf8_lossy(&o.stderr).contains("search.dirs"));
}

#[cfg(unix)]
#[test]
fn edit_uses_selected_editor_and_refreshes_index() {
    let e = Env::new();
    let editor = e.script("editor", "printf '\\n- [ ] Edited externally\\n' >> \"$1\"");
    e.ok(&[
        "edit",
        "--editor",
        editor.to_str().unwrap(),
        "from",
        "./a.tmd",
        "where",
        "^alpha",
    ]);
    assert!(e.read("a.tmd").contains("Edited externally"));
    assert!(e.ok(&["grep", "Edited externally"]).contains("a.tmd"));

    let before = e.read("a.tmd");
    e.ok(&[
        "--dry-run",
        "edit",
        "--editor",
        editor.to_str().unwrap(),
        "from",
        "./a.tmd",
        "where",
        "^alpha",
    ]);
    assert_eq!(e.read("a.tmd"), before);
    e.fail(&["edit", "--editor", editor.to_str().unwrap()]);

    let failing = e.script("failing", "exit 3");
    e.fail(&[
        "edit",
        "--editor",
        failing.to_str().unwrap(),
        "from",
        "./a.tmd",
        "where",
        "^alpha",
    ]);
}

#[test]
fn application_commands_are_unavailable() {
    let e = Env::new();
    let help = e.ok(&["--help"]);
    let completion = e.ok(&["completion", "fish"]);
    for c in [
        "trends",
        "trend",
        "stats",
        "status",
        "tags",
        "assignees",
        "today",
        "print",
    ] {
        e.fail(&[c]);
        e.fail(&["help", c]);
        assert!(!completion.contains(&format!("-a {c} ")), "{c}");
    }
    assert!(help.contains("Usage: tmdquery"));
    assert!(e
        .ok(&["completion", "zsh"])
        .starts_with("#compdef tmdquery\n"));
    assert!(e
        .ok(&["completion", "zsh"])
        .contains("compdef _tmdquery_query tmdquery"));
    let error = e.fail(&["unknown"]);
    assert!(String::from_utf8_lossy(&error.stderr).starts_with("tmdquery: "));
}

#[test]
fn tree_converts_headings_to_parent_tasks() {
    let e = Env::new();
    let source = "# Root\n\n## Done\n- [x] One\n- [x] Two\n\n## Mixed\n- [x] Three\n- [ ] Four\n\n## Cancelled\n- [/] Five\n\n## Closed\n- [-] Six\n\n## Empty\n";
    fs::write(e.work.join("tree.tmd"), source).unwrap();
    let body = |s: String| s.lines().skip(1).collect::<Vec<_>>().join("\n");
    assert_eq!(
        body(e.ok(&["tree", "from", "./tree.tmd"])),
        "- [ ] Root\n  - [x] Done\n    - [x] One\n    - [x] Two\n  - [ ] Mixed\n    - [x] Three\n    - [ ] Four\n  - [/] Cancelled\n    - [/] Five\n  - [-] Closed\n    - [-] Six\n  - [ ] Empty"
    );
    assert_eq!(
        body(e.ok(&["tree", "--depth", "2", "from", "./tree.tmd"])),
        "- [ ] Root\n  - [x] Done\n  - [ ] Mixed\n  - [/] Cancelled\n  - [-] Closed\n  - [ ] Empty"
    );
    let filtered = body(e.ok(&["tree", "from", "./tree.tmd", "where", "cancelled"]));
    assert_eq!(filtered, "- [/] Root\n  - [/] Cancelled\n    - [/] Five");
    let json = e.json(&["tree", "from", "./tree.tmd"]);
    assert_eq!(json[0]["outline"][1]["state"], "done");
    assert_eq!(e.read("tree.tmd"), source);

    fs::write(e.work.join("headings.tmd"), "# Only heading\n").unwrap();
    assert_eq!(
        body(e.ok(&["tree", "from", "./headings.tmd"])),
        "- [ ] Only heading"
    );
}
