// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use std::fs;
use std::process::Command;

#[test]
fn markdown_fragments_and_located_documents() {
    let base = std::env::temp_dir().join(format!("mdq-fragments-{}", std::process::id()));
    let _ = fs::remove_dir_all(&base);
    fs::create_dir_all(&base).unwrap();
    fs::write(
        base.join("notes.md"),
        "# Notes #guide\n\nHello world.\n\n- one\n- two\n",
    )
    .unwrap();
    let run = |bin: &str, args: &[&str]| {
        let o = Command::new(bin)
            .args(args)
            .current_dir(&base)
            .env("HOME", &base)
            .env("XDG_CONFIG_HOME", base.join(".config"))
            .env("PATH", "")
            .env_remove("TMDPATH")
            .env_remove("TMD_PLAYGROUND_DIR")
            .output()
            .unwrap();
        assert!(
            o.status.success(),
            "{args:?}: {}",
            String::from_utf8_lossy(&o.stderr)
        );
        String::from_utf8(o.stdout).unwrap()
    };
    let mdq = env!("CARGO_BIN_EXE_mdq");
    assert_eq!(
        run(
            mdq,
            &[
                "select",
                "{Italic *{a}*}",
                "from",
                "locate(#guide)",
                "where",
                "paragraph"
            ]
        ),
        "- Italic *Hello world.*\n"
    );
    run(
        mdq,
        &[
            "select",
            "a",
            "into",
            "out.md",
            "from",
            "notes.md",
            "where",
            "paragraph",
        ],
    );
    run(
        mdq,
        &[
            "select",
            "{Again {text}}",
            "into",
            "out.md",
            "from",
            "notes.md",
            "where",
            "paragraph",
        ],
    );
    assert_eq!(
        fs::read_to_string(base.join("out.md")).unwrap(),
        "Hello world.\n\n- Again Hello world.\n"
    );
    let located = run(
        env!("CARGO_BIN_EXE_mdlocate"),
        &["-i", "notes.md", "#guide"],
    );
    assert!(located.trim().ends_with("notes.md"));
    let located = run(env!("CARGO_BIN_EXE_mdlocate"), &["out.md"]);
    assert!(located.trim().ends_with("out.md"));
    fs::remove_dir_all(base).unwrap();
}
