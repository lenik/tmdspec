// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Resolve document paths with mdlocate or tmdlocate.

use crate::ast;
use crate::files::Loader;
use crate::query::{Result, Token};
use std::cell::RefCell;
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::{Command, Stdio};

const PREFIX: &str = "$locate:";

pub fn encode(criteria: &[String]) -> String {
    format!("{PREFIX}{}", serde_json::to_string(criteria).unwrap())
}

pub fn decode(source: &str) -> Option<Vec<String>> {
    serde_json::from_str(source.strip_prefix(PREFIX)?).ok()
}

pub fn display(criteria: &[String]) -> String {
    format!("locate({})", criteria.join(" "))
}

/// Replace each `locate(...)` with a single source token.
pub fn rewrite(tokens: Vec<Token>) -> Result<Vec<Token>> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let is_locate = matches!(&tokens[i], Token::Word(w) if w == "locate")
            && tokens.get(i + 1).is_some_and(|t| t.is("("));
        if !is_locate {
            out.push(tokens[i].clone());
            i += 1;
            continue;
        }
        i += 2;
        let mut criteria = Vec::new();
        let mut closed = false;
        while i < tokens.len() {
            let t = &tokens[i];
            i += 1;
            if t.is(")") {
                closed = true;
                break;
            }
            if t.is(",") {
                continue;
            }
            match t {
                Token::Word(w) | Token::Literal(w) => {
                    if let Some(tag) = w.strip_prefix('%') {
                        if tag.is_empty() {
                            return Err("empty tag in locate".into());
                        }
                        criteria.push(format!("#{tag}"));
                    } else {
                        criteria.push(w.clone());
                    }
                }
                _ => return Err(format!("unexpected {} in locate", t.text())),
            }
        }
        if !closed {
            return Err("missing closing parenthesis after locate".into());
        }
        if criteria.is_empty() {
            return Err("locate requires a file, tag, or assignee".into());
        }
        out.push(Token::Word(encode(&criteria)));
    }
    Ok(out)
}

#[derive(Debug, Clone, Default)]
pub struct Context {
    pub cwd: PathBuf,
    pub roots: Vec<PathBuf>,
    pub inputs: Vec<PathBuf>,
    pub hidden: bool,
}

fn expand(p: &str) -> PathBuf {
    if p == "~" || p.starts_with("~/") {
        if let Some(h) = std::env::var_os("HOME") {
            return if p == "~" {
                PathBuf::from(h)
            } else {
                PathBuf::from(h).join(&p[2..])
            };
        }
    }
    PathBuf::from(p)
}

fn skipped(name: &str) -> bool {
    matches!(
        name,
        "node_modules" | "target" | "build" | "dist" | "__pycache__" | "venv" | "rpmbuild"
    )
}

fn file_matches(path: &Path, criteria: &[String], tmd: bool) -> Result<bool> {
    crate::files::check_playground_path(path)?;
    let source = fs::read_to_string(path).map_err(|e| format!("{}: {e}", path.display()))?;
    let doc = ast::parse(&path.to_string_lossy(), &source);
    if tmd && criteria.is_empty() {
        return Ok(doc.nodes.iter().any(|n| n.kind == "task"));
    }
    Ok(criteria.iter().all(|c| criterion(&doc, c)))
}

fn criterion(doc: &ast::Ast, c: &str) -> bool {
    let same = |a: &str, b: &str| a.to_lowercase() == b.to_lowercase();
    if let Some(tag) = c.strip_prefix('#').or_else(|| c.strip_prefix('%')) {
        return doc.document_has_tag(tag)
            || !doc.tag_roots(tag).is_empty()
            || doc
                .nodes
                .iter()
                .any(|n| n.tags.iter().any(|t| same(t, tag)));
    }
    if let Some(user) = c.strip_prefix('@') {
        return doc.nodes.iter().any(|n| {
            n.assignees.iter().any(|a| same(a, user))
                || (n.parent.is_none()
                    && ast::labels(&doc.source[n.start..n.end], '@')
                        .iter()
                        .any(|a| same(a, user)))
        });
    }
    if let Some(id) = c.strip_prefix('^') {
        return doc
            .nodes
            .iter()
            .any(|n| n.task.as_ref().and_then(|t| t.id.as_deref()) == Some(id));
    }
    doc.source.to_lowercase().contains(&c.to_lowercase())
}

fn search(path: &Path, ctx: &Context, criteria: &[String], tmd: bool) -> Result<Option<PathBuf>> {
    crate::progress::report("reading", 0, 0, &path.to_string_lossy())?;
    let meta = match fs::metadata(path) {
        Ok(m) => m,
        Err(e) if e.kind() == std::io::ErrorKind::NotFound => return Ok(None),
        Err(e) => return Err(format!("{}: {e}", path.display())),
    };
    if meta.is_file() {
        if !tmd_core::scan::is_markdown_ext(path) {
            return Ok(None);
        }
        return Ok(file_matches(path, criteria, tmd)?.then(|| path.to_path_buf()));
    }
    if !meta.is_dir() {
        return Ok(None);
    }
    let mut entries = fs::read_dir(path)
        .map_err(|e| format!("{}: {e}", path.display()))?
        .collect::<std::io::Result<Vec<_>>>()
        .map_err(|e| e.to_string())?;
    entries.sort_by_key(|e| e.file_name());
    for e in entries {
        let name = e.file_name().to_string_lossy().to_string();
        if !ctx.hidden && name.starts_with('.') {
            continue;
        }
        let ty = e.file_type().map_err(|e| e.to_string())?;
        if ty.is_dir() {
            if !ctx.hidden && skipped(&name) {
                continue;
            }
        } else if !(ty.is_file() || ty.is_symlink()) {
            continue;
        }
        if let Some(found) = search(&e.path(), ctx, criteria, tmd)? {
            return Ok(Some(found));
        }
    }
    Ok(None)
}

/// Default lookup: an existing input file, or the first document matching every criterion.
pub fn default_locate(ctx: &Context, criteria: &[String], tmd: bool) -> Result<PathBuf> {
    let program = if tmd { "tmdlocate" } else { "mdlocate" };
    if criteria.len() == 1 {
        let c = &criteria[0];
        if !c.starts_with(['#', '%', '@', '^']) {
            let p = expand(c);
            let direct = ctx.cwd.join(&p);
            if direct.is_file() {
                crate::files::check_playground_path(&direct)?;
                return Ok(direct);
            }
            for input in &ctx.inputs {
                if input.is_file()
                    && (input == &direct
                        || input.file_name() == p.file_name() && p.components().count() == 1)
                {
                    crate::files::check_playground_path(input)?;
                    return Ok(input.clone());
                }
            }
            if !p.is_absolute() {
                for root in &ctx.roots {
                    let candidate = root.join(&p);
                    if candidate.is_file() {
                        crate::files::check_playground_path(&candidate)?;
                        return Ok(candidate);
                    }
                }
            }
        }
    }
    if criteria.is_empty() {
        for input in &ctx.inputs {
            if input.is_file() {
                crate::files::check_playground_path(input)?;
                return Ok(input.clone());
            }
        }
        return Err(format!("{program}: specify a file, tag, or assignee"));
    }
    // Explicit input files restrict the search to those files.
    let candidates: Vec<&PathBuf> = if ctx.inputs.is_empty() {
        ctx.roots.iter().collect()
    } else {
        ctx.inputs.iter().collect()
    };
    for root in candidates {
        if root.is_file() && !ctx.inputs.is_empty() {
            if file_matches(root, criteria, tmd)? {
                return Ok(root.clone());
            }
            continue;
        }
        if let Some(found) = search(root, ctx, criteria, tmd)? {
            return Ok(found);
        }
    }
    Err(format!(
        "{program}: no document found for {}",
        criteria.join(" ")
    ))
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

fn find_program(name: &str) -> Option<PathBuf> {
    let path = std::env::var_os("PATH")?;
    for dir in std::env::split_paths(&path) {
        let dir = if dir.is_absolute() {
            dir
        } else {
            std::env::current_dir().ok()?.join(dir)
        };
        let candidate = dir.join(name);
        if executable(&candidate) {
            return Some(candidate);
        }
        #[cfg(windows)]
        {
            let candidate = dir.join(format!("{name}.exe"));
            if executable(&candidate) {
                return Some(candidate);
            }
        }
    }
    None
}

thread_local! {
    static CACHE: RefCell<Option<HashMap<String, PathBuf>>> = const { RefCell::new(None) };
}

/// Keep locator results stable during one query.
pub struct CacheGuard {
    owner: bool,
}

impl CacheGuard {
    pub fn new() -> Self {
        let owner = CACHE.with(|c| {
            let mut c = c.borrow_mut();
            if c.is_some() {
                false
            } else {
                *c = Some(HashMap::new());
                true
            }
        });
        Self { owner }
    }
}

impl Default for CacheGuard {
    fn default() -> Self {
        Self::new()
    }
}

impl Drop for CacheGuard {
    fn drop(&mut self) {
        if self.owner {
            CACHE.with(|c| {
                c.borrow_mut().take();
            });
        }
    }
}

/// Call the locator found on PATH, falling back to the built-in implementation.
pub fn resolve(ctx: &Context, criteria: &[String], tmd: bool) -> Result<PathBuf> {
    let key = format!(
        "{tmd}\0{:?}\0{:?}\0{:?}\0{}\0{:?}",
        ctx.cwd, ctx.roots, ctx.inputs, ctx.hidden, criteria
    );
    if let Some(found) = CACHE.with(|c| c.borrow().as_ref().and_then(|m| m.get(&key).cloned())) {
        return Ok(found);
    }
    let program = if tmd { "tmdlocate" } else { "mdlocate" };
    let playground = std::env::var_os("TMD_PLAYGROUND_DIR").is_some();
    let external = if playground || cfg!(target_arch = "wasm32") {
        None
    } else {
        find_program(program)
    };
    let result = if let Some(exe) = external {
        let mut cmd = Command::new(&exe);
        cmd.arg("-C").arg(&ctx.cwd);
        for root in &ctx.roots {
            cmd.arg("-I").arg(root);
        }
        for input in &ctx.inputs {
            cmd.arg("-i").arg(input);
        }
        if ctx.hidden {
            cmd.arg("--hidden");
        }
        cmd.arg("--").args(criteria);
        cmd.current_dir(&ctx.cwd).stdin(Stdio::null());
        let output = cmd
            .output()
            .map_err(|e| format!("{}: {e}", exe.display()))?;
        if !output.status.success() {
            let error = String::from_utf8_lossy(&output.stderr).trim().to_string();
            return Err(if error.is_empty() {
                format!("{program}: no document found for {}", criteria.join(" "))
            } else {
                error
            });
        }
        let text = String::from_utf8(output.stdout)
            .map_err(|_| format!("{program}: output is not valid UTF-8"))?;
        let text = text.strip_suffix('\n').unwrap_or(&text);
        let text = text.strip_suffix('\r').unwrap_or(text);
        if text.is_empty() {
            return Err(format!(
                "{program}: no document found for {}",
                criteria.join(" ")
            ));
        }
        if text.contains('\n') {
            return Err(format!("{program}: expected a single document path"));
        }
        let path = ctx.cwd.join(expand(text));
        if !path.is_file() {
            return Err(format!(
                "{program}: {} is not an existing document",
                path.display()
            ));
        }
        path
    } else {
        default_locate(ctx, criteria, tmd)?
    };
    crate::files::check_playground_path(&result)?;
    CACHE.with(|c| {
        if let Some(m) = c.borrow_mut().as_mut() {
            m.insert(key, result.clone());
        }
    });
    Ok(result)
}

pub fn resolve_source(ctx: &Context, source: &str, tmd: bool) -> Result<String> {
    match decode(source) {
        Some(criteria) => {
            let path = resolve(ctx, &criteria, tmd)?;
            path.into_os_string()
                .into_string()
                .map_err(|_| "located document path is not valid UTF-8".to_string())
        }
        None => Ok(source.to_string()),
    }
}

pub fn main(tmd: bool) {
    let program = if tmd { "tmdlocate" } else { "mdlocate" };
    let fail = |code: i32, message: String| -> ! {
        eprintln!("{program}: {message}");
        std::process::exit(code);
    };
    let mut args = Vec::new();
    for a in std::env::args_os().skip(1) {
        args.push(
            a.into_string()
                .unwrap_or_else(|_| fail(2, "arguments must be valid UTF-8".into())),
        );
    }
    let help = format!(
        "Usage: {program} [options] [criterion ...]\n\n\
Print the path of the first document matching all criteria.\n\
An existing file given as the criterion is returned directly.\n\
Criteria: '#tag' or %tag, @user, ^id, or text.\n\n\
Options:\n  \
-I DIR       Add a search directory (repeatable)\n  \
-C DIR       Use DIR as the current directory\n  \
-i FILE      Search this input file (repeatable)\n  \
--hidden     Include hidden files and directories\n  \
--help       Show help\n  \
--version    Show version\n"
    );
    let mut cwd = None;
    let mut dirs = Vec::new();
    let mut inputs = Vec::new();
    let mut criteria = Vec::new();
    let mut hidden = false;
    let mut literal = false;
    let mut i = 0;
    while i < args.len() {
        let a = args[i].as_str();
        i += 1;
        if literal {
            criteria.push(a.to_string());
            continue;
        }
        match a {
            "--" => literal = true,
            "--help" | "-h" => {
                print!("{help}");
                return;
            }
            "--version" | "-V" => {
                println!("{program} {}", env!("CARGO_PKG_VERSION"));
                return;
            }
            "--hidden" => hidden = true,
            "-I" | "-C" | "-i" => {
                let v = args
                    .get(i)
                    .filter(|v| !v.is_empty())
                    .unwrap_or_else(|| fail(2, format!("{a} requires a value")))
                    .clone();
                i += 1;
                match a {
                    "-I" => dirs.push(v),
                    "-C" => cwd = Some(v),
                    _ => inputs.push(v),
                }
            }
            _ if a.starts_with("-I") && a.len() > 2 => dirs.push(a[2..].to_string()),
            _ if a.starts_with("-i") && a.len() > 2 => inputs.push(a[2..].to_string()),
            _ if a.starts_with("-C") && a.len() > 2 => cwd = Some(a[2..].to_string()),
            _ if a.starts_with('-') && a != "-" => fail(2, format!("unknown option: {a}")),
            _ => criteria.push(a.to_string()),
        }
    }
    let current = std::env::current_dir().unwrap_or_else(|e| fail(1, e.to_string()));
    let base = match &cwd {
        Some(c) => fs::canonicalize(current.join(expand(c)))
            .unwrap_or_else(|e| fail(1, format!("{c}: {e}"))),
        None => current,
    };
    let roots = if dirs.is_empty() && inputs.is_empty() {
        let loader = Loader::new(&crate::files::Options {
            project: cwd.clone(),
            paths: Vec::new(),
            hidden,
        })
        .unwrap_or_else(|e| fail(1, e));
        loader.roots
    } else {
        dirs.iter().map(|d| base.join(expand(d))).collect()
    };
    let ctx = Context {
        inputs: inputs.iter().map(|p| base.join(expand(p))).collect(),
        cwd: base.clone(),
        roots,
        hidden,
    };
    match default_locate(&ctx, &criteria, tmd) {
        Ok(path) => println!("{}", path.display()),
        Err(e) => {
            let prefix = format!("{program}: ");
            fail(1, e.strip_prefix(&prefix).unwrap_or(&e).to_string());
        }
    }
}
