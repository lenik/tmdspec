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

const TASKS: &str = "# Project #project\n\n- [ ] First @alice [ priority:: 2 ] ^first\n- [ ] Second @bob ^second\n\n# Other\n\n- [ ] Third ^third\n";

impl Env {
    fn new() -> Self {
        let base = std::env::temp_dir().join(format!(
            "tmd-describe-test-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&base);
        let work = base.join("work");
        fs::create_dir_all(&work).unwrap();
        fs::write(work.join("tasks.tmd"), TASKS).unwrap();
        Self { base, work }
    }

    fn run(&self, args: &[&str]) -> Output {
        Command::new(env!("CARGO_BIN_EXE_tmdquery"))
            .args(args)
            .args(["-C", self.work.to_str().unwrap(), "--no-index"])
            .current_dir(&self.work)
            .env("HOME", self.base.join("home"))
            .env("XDG_CACHE_HOME", self.base.join("cache"))
            .env("XDG_CONFIG_HOME", self.base.join("config"))
            .env_remove("TMDPATH")
            .env_remove("TMD_INDEX_DB")
            .env_remove("TMD_PLAYGROUND_DIR")
            .output()
            .unwrap()
    }

    fn ok(&self, args: &[&str]) -> String {
        let o = self.run(args);
        assert!(
            o.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&o.stderr)
        );
        String::from_utf8(o.stdout).unwrap()
    }

    fn read(&self) -> String {
        fs::read_to_string(self.work.join("tasks.tmd")).unwrap()
    }
}

impl Drop for Env {
    fn drop(&mut self) {
        let _ = fs::remove_dir_all(&self.base);
    }
}

#[test]
fn percent_tags_select_and_modify_tasks() {
    let e = Env::new();
    let percent = e.ok(&["select", "title", "from", "%project", "where", "@alice"]);
    assert_eq!(
        percent,
        e.ok(&["select", "title", "from", "#project", "where", "@alice"])
    );
    assert_eq!(percent, "- [ ] First @alice\n");

    e.ok(&["tag", "%urgent", "from", "tasks.tmd", "where", "^third"]);
    assert!(e.read().contains("Third #urgent"));
    assert_eq!(
        e.ok(&["select", "title", "where", "%urgent"]),
        "- [ ] Third #urgent\n"
    );
    e.ok(&["untag", "%urgent", "from", "tasks.tmd", "where", "^third"]);
    assert!(!e.read().contains("#urgent"));
}

#[test]
fn describe_reports_cost_without_modifying_documents() {
    let e = Env::new();
    for args in [
        vec![
            "describe",
            "remove",
            "from",
            "%project",
            "--multiple",
            "--json",
        ],
        vec![
            "describe",
            "check",
            "from",
            "tasks.tmd",
            "where",
            "^first",
            "--json",
        ],
        vec![
            "describe", "add", "New task", "from", "new.tmd", "--create", "--json",
        ],
    ] {
        let out = e.ok(&args);
        let plan: serde_json::Value = serde_json::from_str(&out).unwrap();
        assert_eq!(plan["action"], args[1]);
        assert!(plan["estimated_cost"].is_number());
        assert_eq!(e.read(), TASKS);
        assert!(!e.work.join("new.tmd").exists());
    }
    let text = e.ok(&[
        "describe",
        "echo",
        "from",
        "tasks.tmd",
        "a",
        "join",
        "tasks.tmd",
        "b",
    ]);
    assert!(text.contains("cartesian product"), "{text}");
    assert!(text.contains("Estimated cost: 15"), "{text}");
}

#[test]
fn describe_rejects_missing_or_unsupported_actions() {
    let e = Env::new();
    for args in [
        vec!["describe"],
        vec!["describe", "undo"],
        vec!["describe", "select", "unknown"],
        vec!["describe", "echo", "from", "missing.tmd"],
    ] {
        assert!(!e.run(&args).status.success(), "{args:?}");
    }
    assert_eq!(e.read(), TASKS);
}
