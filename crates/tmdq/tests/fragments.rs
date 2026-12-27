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
            "tmd-fragments-{}-{}",
            std::process::id(),
            NEXT.fetch_add(1, Ordering::SeqCst)
        ));
        let _ = fs::remove_dir_all(&base);
        let work = base.join("work");
        fs::create_dir_all(&work).unwrap();
        fs::write(
            work.join("doc1.tmd"),
            "- [ ] Alpha [ priority:: 2 ] ^alpha\n  - [ ] Child\n- [ ] Beta\n",
        )
        .unwrap();
        fs::write(
            work.join("road.tmd"),
            "# Roadmap #roadmap\n\n- [ ] Beta\n- [ ] Owner @alice\n",
        )
        .unwrap();
        Self { base, work }
    }

    fn command(&self, bin: &str) -> Command {
        let mut c = Command::new(bin);
        c.current_dir(&self.work)
            .env("HOME", self.base.join("home"))
            .env("XDG_CACHE_HOME", self.base.join("cache"))
            .env("XDG_CONFIG_HOME", self.base.join("config"))
            .env("PATH", "")
            .env_remove("TMDPATH")
            .env_remove("TMD_INDEX_DB")
            .env_remove("TMD_PLAYGROUND_DIR");
        c
    }

    fn run(&self, args: &[&str]) -> Output {
        self.command(env!("CARGO_BIN_EXE_tmdq"))
            .args(["-C"])
            .arg(&self.work)
            .args(args)
            .output()
            .unwrap()
    }

    fn ok(&self, args: &[&str]) -> String {
        let o = self.run(args);
        assert!(
            o.status.success(),
            "{args:?} failed:\n{}\n{}",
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
fn selects_and_updates_fragments() {
    let e = Env::new();
    let out = e.ok(&[
        "select",
        "{Italic *{a}*}",
        "from",
        "doc1.tmd",
        "where",
        "^alpha",
    ]);
    assert!(out.contains("Italic *Alpha"), "{out}");

    let out = e.ok(&[
        "select", "{some", "_text_", "around", "{count}", "and", "{level}", "exprs.}", "from",
        "doc1.tmd", "where", "^alpha",
    ]);
    assert!(out.contains("some _text_ around 1 and"), "{out}");

    let before = e.read("doc1.tmd");
    e.ok(&[
        "--dry-run",
        "update",
        "title={Changed {title}}",
        "from",
        "doc1.tmd",
        "where",
        "^alpha",
    ]);
    assert_eq!(before, e.read("doc1.tmd"));

    e.ok(&[
        "update",
        "title={Italic *{title}*}",
        "priority=1",
        "from",
        "doc1.tmd",
        "where",
        "^alpha",
    ]);
    let changed = e.read("doc1.tmd");
    assert!(changed.contains("Italic *Alpha*"), "{changed}");
    assert!(changed.contains("[ priority:: 1 ]"), "{changed}");
    assert!(changed.contains("^alpha"), "{changed}");

    e.ok(&[
        "--multiple",
        "update",
        "{Task: {title}}",
        "from",
        "doc1.tmd",
    ]);
    assert!(e.read("doc1.tmd").contains("Task: Beta"));

    e.ok(&[
        "note",
        "{Note for {title}}",
        "from",
        "doc1.tmd",
        "where",
        "^alpha",
    ]);
    assert!(e.read("doc1.tmd").contains("Note for Task: Italic *Alpha*"));

    e.ok(&[
        "add",
        "{Follow up {title}}",
        "from",
        "doc1.tmd",
        "where",
        "^alpha",
    ]);
    assert!(e
        .read("doc1.tmd")
        .contains("Follow up Task: Italic *Alpha*"));

    let invalid = e.ok(&["select", r"{Literal \{braces\}}", "from", "road.tmd"]);
    assert!(invalid.contains("Literal {braces}"), "{invalid}");
    assert!(!e
        .run(&["select", "{Unknown {missing}}", "from", "doc1.tmd"])
        .status
        .success());
}

#[test]
fn copies_missing_tasks_into_located_document() {
    let e = Env::new();
    let query = [
        "select",
        "tsk",
        "into",
        "locate(#roadmap)",
        "from",
        "doc1.tmd",
        "tsk",
        "where",
        "tsk",
        "not",
        "in",
        "(select a from locate(#roadmap))",
    ];
    let before = e.read("road.tmd");
    let mut describe = vec!["describe"];
    describe.extend(query);
    let plan = e.ok(&describe);
    assert!(plan.contains("locate(#roadmap)"), "{plan}");
    assert_eq!(before, e.read("road.tmd"));

    let mut dry = vec!["--dry-run"];
    dry.extend(query);
    e.ok(&dry);
    assert_eq!(before, e.read("road.tmd"));

    e.ok(&query);
    let after = e.read("road.tmd");
    assert!(
        after.contains("- [ ] Alpha [ priority:: 2 ] ^alpha\n  - [ ] Child\n"),
        "{after}"
    );
    assert_eq!(after.matches("Beta").count(), 1, "{after}");
    assert_eq!(after.matches("Child").count(), 1, "{after}");

    e.ok(&query);
    assert_eq!(after, e.read("road.tmd"));

    e.ok(&["undo"]);
    assert_eq!(before, e.read("road.tmd"));

    e.ok(&[
        "select",
        "{New {title}}",
        "into",
        "new.tmd",
        "from",
        "road.tmd",
    ]);
    assert_eq!(
        e.read("new.tmd"),
        "- [ ] New Beta\n- [ ] New Owner @alice\n"
    );

    assert!(!e
        .run(&[
            "select",
            "title",
            "from",
            "doc1.tmd",
            "where",
            "title",
            "in",
            "(select title into other.tmd from road.tmd)",
        ])
        .status
        .success());
}

#[test]
fn locates_documents_and_uses_path_overrides() {
    let e = Env::new();
    let locate = |args: &[&str]| {
        e.command(env!("CARGO_BIN_EXE_tmdlocate"))
            .args(args)
            .output()
            .unwrap()
    };
    let o = locate(&["-C", e.work.to_str().unwrap(), "doc1.tmd"]);
    assert!(o.status.success());
    assert!(String::from_utf8_lossy(&o.stdout)
        .trim()
        .ends_with("doc1.tmd"));

    let o = locate(&["-I", e.work.to_str().unwrap(), "#roadmap", "@alice"]);
    assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
    assert!(String::from_utf8_lossy(&o.stdout)
        .trim()
        .ends_with("road.tmd"));

    let o = locate(&["-i", "doc1.tmd", "#roadmap"]);
    assert!(!o.status.success());

    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        let bin = e.base.join("bin");
        fs::create_dir_all(&bin).unwrap();
        let script = bin.join("tmdlocate");
        fs::write(
            &script,
            format!(
                "#!/bin/sh\nprintf '%s\\n' \"$@\" > '{}'\nprintf '%s\\n' doc1.tmd\n",
                e.base.join("args").display()
            ),
        )
        .unwrap();
        fs::set_permissions(&script, fs::Permissions::from_mode(0o755)).unwrap();
        let o = e
            .command(env!("CARGO_BIN_EXE_tmdq"))
            .env("PATH", &bin)
            .args(["--no-index", "-C"])
            .arg(&e.work)
            .args(["select", "title", "from", "locate(#roadmap)"])
            .output()
            .unwrap();
        assert!(o.status.success(), "{}", String::from_utf8_lossy(&o.stderr));
        assert!(String::from_utf8_lossy(&o.stdout).contains("Alpha"));
        let args = fs::read_to_string(e.base.join("args")).unwrap();
        assert!(args.contains("-C\n"), "{args}");
        assert!(args.contains("-I\n"), "{args}");
        assert!(args.ends_with("--\n#roadmap\n"), "{args}");
    }
}
