// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

pub mod session;

use mdq::gui::Request;
use serde_json::{json, Value};
use session::{Input, Session};
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};
use tauri::{Manager, State};
use tauri_plugin_dialog::DialogExt;

#[derive(Default)]
struct Progress {
    id: u64,
    phase: String,
    done: usize,
    total: usize,
    detail: String,
    running: bool,
    cancel: Option<Arc<AtomicBool>>,
}

pub struct AppState {
    session: Arc<Mutex<Session>>,
    progress: Arc<Mutex<Progress>>,
    initial: Value,
}

fn lock<T>(m: &Mutex<T>) -> std::sync::MutexGuard<'_, T> {
    m.lock().unwrap_or_else(|e| e.into_inner())
}

/// Format command-line arguments for the query editor.
pub fn format_query(args: &[String]) -> String {
    args.iter()
        .map(|a| {
            if a.is_empty() || a.chars().any(char::is_whitespace) || a.contains('"') {
                // Single-quoted query literals remain literals inside double quotes.
                format!("\"{}\"", a.replace('\\', "\\\\").replace('"', "\\\""))
            } else {
                a.clone()
            }
        })
        .collect::<Vec<_>>()
        .join(" ")
}

pub const HELP: &str = "\
Usage: tmdquery [options] [query ...]

Open the tmdquery desktop application. If a query is given, run it immediately.

Options:
  -C DIR       Use DIR as the project directory
  -I DIR       Add a search directory (repeatable)
  --hidden     Include hidden files and directories
  --help       Show help
  --version    Show version

Example:
  tmdquery -I ./notes echo where open
";

fn parse_launch(args: Vec<String>) -> Result<Option<Request>, String> {
    if args.len() == 1 && matches!(args[0].as_str(), "--help" | "-h") {
        print!("{HELP}");
        return Ok(None);
    }
    if args.len() == 1 && matches!(args[0].as_str(), "--version" | "-V") {
        println!("tmdquery {}", env!("CARGO_PKG_VERSION"));
        return Ok(None);
    }
    if args.first().map(String::as_str) == Some("--request") {
        if args.len() != 2 {
            return Err("--request requires a file".into());
        }
        return mdq::gui::read_request(Path::new(&args[1])).map(Some);
    }
    Ok(Some(Request {
        engine: "tmdq".into(),
        args,
        cwd: std::env::current_dir().map_err(|e| e.to_string())?,
        limited: false,
    }))
}

#[tauri::command]
fn initial_state(state: State<'_, AppState>) -> Value {
    state.initial.clone()
}

#[tauri::command]
fn progress(state: State<'_, AppState>) -> Value {
    let p = lock(&state.progress);
    json!({
        "id": p.id,
        "phase": p.phase,
        "done": p.done,
        "total": p.total,
        "detail": p.detail,
        "running": p.running,
    })
}

#[tauri::command]
fn cancel(state: State<'_, AppState>, id: u64) {
    let p = lock(&state.progress);
    if p.id == id {
        if let Some(c) = &p.cancel {
            c.store(true, Ordering::SeqCst);
        }
    }
}

async fn blocking<T, F>(f: F) -> Result<T, String>
where
    T: Send + 'static,
    F: FnOnce() -> Result<T, String> + Send + 'static,
{
    tauri::async_runtime::spawn_blocking(f)
        .await
        .map_err(|e| e.to_string())?
}

#[tauri::command]
async fn run_query(state: State<'_, AppState>, input: Input) -> Result<Value, String> {
    let session = state.session.clone();
    let progress = state.progress.clone();
    let cancelled = Arc::new(AtomicBool::new(false));
    {
        let mut p = lock(&progress);
        if let Some(previous) = &p.cancel {
            if p.running {
                previous.store(true, Ordering::SeqCst);
            }
        }
        *p = Progress {
            id: input.id,
            phase: "parsing".into(),
            running: true,
            cancel: Some(cancelled.clone()),
            ..Progress::default()
        };
    }
    let id = input.id;
    let result = blocking(move || {
        let mut s = lock(&session);
        if cancelled.load(Ordering::SeqCst) {
            return Err(mdq::progress::CANCELLED.into());
        }
        let shared = progress.clone();
        let flag = cancelled.clone();
        let mut last = Instant::now() - Duration::from_secs(1);
        let mut previous = String::new();
        let result = mdq::progress::with(
            Box::new(move |phase, done, total, detail| {
                if flag.load(Ordering::SeqCst) {
                    return false;
                }
                if previous != phase || last.elapsed() >= Duration::from_millis(50) {
                    let mut p = lock(&shared);
                    if p.id == id {
                        p.phase = phase.to_string();
                        p.done = done;
                        p.total = total;
                        p.detail = detail.to_string();
                    }
                    previous = phase.to_string();
                    last = Instant::now();
                }
                true
            }),
            || s.execute(input),
        );
        let mut p = lock(&progress);
        if p.id == id {
            p.running = false;
            p.phase = if cancelled.load(Ordering::SeqCst) {
                "cancelled"
            } else if result.is_err() {
                "error"
            } else {
                "done"
            }
            .into();
        }
        result
    })
    .await;
    result
}

#[tauri::command]
async fn result_page(
    state: State<'_, AppState>,
    id: u64,
    offset: usize,
    limit: usize,
) -> Result<Value, String> {
    let session = state.session.clone();
    blocking(move || lock(&session).page(id, offset, limit)).await
}

#[tauri::command]
async fn source_document(
    state: State<'_, AppState>,
    id: u64,
    index: usize,
    target: usize,
) -> Result<Value, String> {
    let session = state.session.clone();
    blocking(move || lock(&session).document(id, index, target)).await
}

#[tauri::command]
async fn copy_results(state: State<'_, AppState>, id: u64) -> Result<String, String> {
    let session = state.session.clone();
    blocking(move || lock(&session).export(id)).await
}

#[tauri::command]
async fn edit_result(
    state: State<'_, AppState>,
    id: u64,
    index: usize,
    target: usize,
    operation: String,
    value: Option<String>,
) -> Result<Value, String> {
    let session = state.session.clone();
    blocking(move || {
        let mut s = lock(&session);
        s.edit(id, index, target, &operation, value.as_deref())?;
        Ok(json!({ "canUndo": s.can_undo() }))
    })
    .await
}

#[tauri::command]
async fn delete_results(
    state: State<'_, AppState>,
    id: u64,
    indices: Vec<usize>,
) -> Result<Value, String> {
    let session = state.session.clone();
    blocking(move || {
        let mut s = lock(&session);
        s.delete_many(id, &indices)?;
        Ok(json!({ "canUndo": s.can_undo() }))
    })
    .await
}

#[tauri::command]
async fn undo(state: State<'_, AppState>) -> Result<Value, String> {
    let session = state.session.clone();
    blocking(move || {
        let mut s = lock(&session);
        s.undo()?;
        Ok(json!({ "canUndo": s.can_undo() }))
    })
    .await
}

#[tauri::command]
async fn apply_changes(state: State<'_, AppState>, id: u64) -> Result<Value, String> {
    let session = state.session.clone();
    blocking(move || {
        lock(&session).apply_pending(id)?;
        Ok(json!({ "ok": true }))
    })
    .await
}

#[tauri::command]
async fn pick_folder(app: tauri::AppHandle) -> Result<Option<String>, String> {
    blocking(move || {
        let mut dialog = app.dialog().file();
        if let Some(win) = app.get_webview_window("main") {
            dialog = dialog.set_parent(&win);
        }
        match dialog.blocking_pick_folder() {
            Some(p) => p
                .into_path()
                .map(|p| Some(p.to_string_lossy().to_string()))
                .map_err(|e| e.to_string()),
            None => Ok(None),
        }
    })
    .await
}

pub fn run() {
    let args: Result<Vec<String>, _> = std::env::args_os()
        .skip(1)
        .map(|a| a.into_string())
        .collect();
    let request = args
        .map_err(|_| "arguments must be valid UTF-8".to_string())
        .and_then(parse_launch);
    let request = match request {
        Ok(Some(r)) => r,
        Ok(None) => return,
        Err(e) => {
            eprintln!("tmdquery: {e}");
            std::process::exit(2);
        }
    };
    if let Err(e) = std::env::set_current_dir(&request.cwd) {
        eprintln!("tmdquery: {}: {e}", request.cwd.display());
        std::process::exit(1);
    }
    let default_query = if request.limited {
        "echo where header"
    } else {
        "echo"
    };
    let query = if request.args.is_empty() {
        default_query.to_string()
    } else {
        format_query(&request.args)
    };
    let initial = json!({
        "engine": request.engine,
        "query": query,
        "args": if request.args.is_empty() { Value::Null } else { json!(request.args) },
        "cwd": request.cwd.to_string_lossy(),
        "limited": request.limited,
    });
    let limited = request.limited;
    let state = AppState {
        session: Arc::new(Mutex::new(Session::new(limited))),
        progress: Arc::new(Mutex::new(Progress::default())),
        initial,
    };
    tauri::Builder::default()
        .plugin(tauri_plugin_dialog::init())
        .manage(state)
        .setup(move |app| {
            if limited {
                if let Some(win) = app.get_webview_window("main") {
                    let _ = win.set_title("mdquery");
                }
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            initial_state,
            progress,
            cancel,
            run_query,
            result_page,
            source_document,
            copy_results,
            edit_result,
            delete_results,
            undo,
            apply_changes,
            pick_folder
        ])
        .run(tauri::generate_context!())
        .expect("failed to run tmdquery");
}
