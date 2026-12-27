// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Start the tmdquery desktop application with a command-line query.

use serde_json::{json, Value};
use std::fs::{self, OpenOptions};
use std::io::Write;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};
use std::sync::atomic::{AtomicU64, Ordering};

#[derive(Debug, Clone, Default)]
pub struct Request {
    pub engine: String,
    pub args: Vec<String>,
    pub cwd: PathBuf,
    pub limited: bool,
}

fn executable(p: &Path) -> bool {
    let Ok(m) = fs::metadata(p) else {
        return false;
    };
    if !m.is_file() {
        return false;
    }
    #[cfg(unix)]
    {
        use std::os::unix::fs::PermissionsExt;
        if m.permissions().mode() & 0o111 == 0 {
            return false;
        }
    }
    true
}

pub fn find_app() -> Result<PathBuf, String> {
    let name = if cfg!(windows) {
        "tmdquery.exe"
    } else {
        "tmdquery"
    };
    if let Ok(current) = std::env::current_exe() {
        if let Some(dir) = current.parent() {
            let sibling = dir.join(name);
            if executable(&sibling) {
                return Ok(sibling);
            }
        }
    }
    if let Some(path) = std::env::var_os("PATH") {
        for dir in std::env::split_paths(&path) {
            let candidate = dir.join(name);
            if executable(&candidate) {
                return Ok(candidate);
            }
        }
    }
    Err("tmdquery was not found; install the tmdquery desktop application".into())
}

pub fn launch(engine: &str, args: &[String], limited: bool) -> Result<(), String> {
    if std::env::var_os("TMD_PLAYGROUND_DIR").is_some() {
        return Err("the desktop application cannot be started from the playground".into());
    }
    let app = find_app()?;
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    static COUNTER: AtomicU64 = AtomicU64::new(0);
    let nanos = std::time::SystemTime::now()
        .duration_since(std::time::UNIX_EPOCH)
        .map(|d| d.as_nanos())
        .unwrap_or(0);
    let file = std::env::temp_dir().join(format!(
        "tmdquery-request-{}-{nanos}-{}.json",
        std::process::id(),
        COUNTER.fetch_add(1, Ordering::Relaxed)
    ));
    let mut options = OpenOptions::new();
    options.write(true).create_new(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let data = json!({
        "engine": engine,
        "args": args,
        "cwd": cwd.to_string_lossy(),
        "limited": limited,
    });
    let mut f = options
        .open(&file)
        .map_err(|e| format!("{}: {e}", file.display()))?;
    if let Err(e) = f.write_all(data.to_string().as_bytes()) {
        let _ = fs::remove_file(&file);
        return Err(format!("{}: {e}", file.display()));
    }
    drop(f);

    let mut command = Command::new(&app);
    command
        .arg("--request")
        .arg(&file)
        .current_dir(&cwd)
        .stdin(Stdio::null())
        .stdout(Stdio::null())
        .stderr(Stdio::null());
    #[cfg(unix)]
    {
        use std::os::unix::process::CommandExt;
        unsafe {
            command.pre_exec(|| {
                if libc::setsid() == -1 {
                    return Err(std::io::Error::last_os_error());
                }
                Ok(())
            });
        }
    }
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        // DETACHED_PROCESS | CREATE_NEW_PROCESS_GROUP
        command.creation_flags(0x00000008 | 0x00000200);
    }
    if let Err(e) = command.spawn() {
        let _ = fs::remove_file(&file);
        return Err(format!("{}: {e}", app.display()));
    }
    Ok(())
}

pub fn read_request(path: &Path) -> Result<Request, String> {
    let name = path
        .file_name()
        .map(|n| n.to_string_lossy().to_string())
        .unwrap_or_default();
    if !name.starts_with("tmdquery-request-") || !name.ends_with(".json") {
        return Err("invalid desktop request file".into());
    }
    let meta = fs::symlink_metadata(path).map_err(|e| format!("{}: {e}", path.display()))?;
    if !meta.file_type().is_file() {
        return Err("invalid desktop request file".into());
    }
    let text = fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let _ = fs::remove_file(path);
    let v: Value = serde_json::from_str(&text).map_err(|e| e.to_string())?;
    let engine = v["engine"].as_str().unwrap_or("").to_string();
    if engine != "mdq" && engine != "tmdq" {
        return Err("invalid query language in desktop request".into());
    }
    let args = v["args"]
        .as_array()
        .ok_or("invalid desktop request arguments")?
        .iter()
        .map(|a| {
            a.as_str()
                .map(str::to_string)
                .ok_or_else(|| "invalid desktop request argument".to_string())
        })
        .collect::<Result<Vec<_>, _>>()?;
    let cwd = PathBuf::from(
        v["cwd"]
            .as_str()
            .ok_or("missing desktop request directory")?,
    );
    Ok(Request {
        engine,
        args,
        cwd,
        limited: v["limited"].as_bool().unwrap_or(false),
    })
}
