// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use crate::ast::{self, Ast};
use std::collections::BTreeSet;
use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone, Default)]
pub struct Options {
    pub project: Option<String>,
    pub paths: Vec<String>,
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

/// Restrict a playground process to documents in its temporary directory.
/// The playground sets `TMD_PLAYGROUND_DIR`; normal command-line use leaves it unset.
pub fn check_playground_path(path: &Path) -> Result<(), String> {
    let Some(root) = std::env::var_os("TMD_PLAYGROUND_DIR") else {
        return Ok(());
    };
    let root = PathBuf::from(root);
    let cwd = std::env::current_dir().map_err(|e| e.to_string())?;
    let absolute = cwd.join(path);
    let mut normalized = PathBuf::new();
    for c in absolute.components() {
        match c {
            std::path::Component::ParentDir => {
                normalized.pop();
            }
            std::path::Component::CurDir => {}
            other => normalized.push(other.as_os_str()),
        }
    }
    let allowed = normalized.starts_with(&root)
        && normalized
            .strip_prefix(&root)
            .map(|p| {
                p.components()
                    .all(|c| !c.as_os_str().to_string_lossy().starts_with('.'))
            })
            .unwrap_or(false);
    let resolved_ok = match fs::canonicalize(&normalized) {
        Ok(p) => p.starts_with(&root),
        Err(_) => true,
    };
    if allowed && resolved_ok {
        Ok(())
    } else {
        Err(format!(
            "{}: the playground can only access its selected documents",
            path.display()
        ))
    }
}

pub struct Loader {
    pub cwd: PathBuf,
    pub roots: Vec<PathBuf>,
    pub hidden: bool,
}

impl Loader {
    pub fn new(o: &Options) -> Result<Self, String> {
        let current = fs::canonicalize(std::env::current_dir().map_err(|e| e.to_string())?)
            .map_err(|e| e.to_string())?;
        let cwd = match &o.project {
            Some(p) => {
                fs::canonicalize(current.join(expand(p))).map_err(|e| format!("{p}: {e}"))?
            }
            None => current,
        };
        let mut roots = Vec::new();
        if o.project.is_some() {
            roots.push(cwd.clone());
        } else {
            let home = std::env::var_os("HOME").map(PathBuf::from);
            for dir in cwd.ancestors() {
                if dir.join(".tmdcheck").is_dir()
                    || (dir.join(".git").exists() && home.as_deref() != Some(dir))
                {
                    roots.push(dir.to_path_buf());
                    if dir != cwd {
                        roots.push(cwd.clone());
                    }
                    break;
                }
            }
        }
        let config = std::env::var_os("XDG_CONFIG_HOME")
            .filter(|v| !v.is_empty())
            .map(PathBuf::from)
            .or_else(|| std::env::var_os("HOME").map(|h| PathBuf::from(h).join(".config")));
        if let Some(config) = config {
            let config = config.join("tmdcheck");
            let file = config.join("search.dirs");
            match fs::read_to_string(&file) {
                Ok(s) => {
                    for l in s.trim_start_matches('\u{feff}').lines() {
                        let l = l.trim();
                        if !l.is_empty() && !l.starts_with('#') {
                            roots.push(config.join(expand(l)));
                        }
                    }
                }
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => {}
                Err(e) => return Err(format!("{}: {e}", file.display())),
            }
        }
        if let Some(v) = std::env::var_os("TMDPATH") {
            roots.extend(
                std::env::split_paths(&v)
                    .filter(|p| !p.as_os_str().is_empty())
                    .map(|p| cwd.join(expand(&p.to_string_lossy()))),
            );
        }
        for p in &o.paths {
            roots.push(cwd.join(expand(p)));
        }
        if roots.is_empty() {
            roots.push(cwd.clone());
        }
        Ok(Self {
            cwd,
            roots,
            hidden: o.hidden,
        })
    }

    pub fn locate_context(&self) -> crate::locate::Context {
        crate::locate::Context {
            cwd: self.cwd.clone(),
            roots: self.roots.clone(),
            inputs: Vec::new(),
            hidden: self.hidden,
        }
    }

    pub fn load(&self, source: &str) -> Result<Vec<Ast>, String> {
        self.load_for(source, false)
    }

    pub fn load_for(&self, source: &str, tmd: bool) -> Result<Vec<Ast>, String> {
        if crate::locate::decode(source).is_some() {
            let path = crate::locate::resolve_source(&self.locate_context(), source, tmd)?;
            return self.load_for(&path, tmd);
        }
        let mut files = BTreeSet::new();
        if source == "search_dirs" || source.starts_with('#') {
            for r in &self.roots {
                self.walk(r, &mut files)?;
            }
        } else {
            let p = self.cwd.join(expand(source));
            check_playground_path(&p)?;
            let resolved = if p.exists() {
                p
            } else {
                let mut found = Vec::new();
                for r in &self.roots {
                    let c = r.join(expand(source));
                    if c.exists() {
                        found.push(c);
                    }
                }
                found.sort();
                found.dedup();
                match found.len() {
                    0 => return Err(format!("{source}: no such file or directory")),
                    1 => found.remove(0),
                    _ => return Err(format!("{source}: ambiguous path")),
                }
            };
            self.walk(&resolved, &mut files)?;
        }
        let mut out = Vec::new();
        let total = files.len();
        for (i, f) in files.into_iter().enumerate() {
            crate::progress::report("reading", i, total, &f.to_string_lossy())?;
            check_playground_path(&f)?;
            let s = fs::read_to_string(&f).map_err(|e| format!("{}: {e}", f.display()))?;
            let display = f
                .strip_prefix(&self.cwd)
                .unwrap_or(&f)
                .to_string_lossy()
                .replace('\\', "/");
            out.push(ast::parse(&display, &s));
        }
        crate::progress::report("reading", total, total, "")?;
        Ok(out)
    }

    fn walk(&self, p: &Path, files: &mut BTreeSet<PathBuf>) -> Result<(), String> {
        let meta = fs::metadata(p).map_err(|e| format!("{}: {e}", p.display()))?;
        if meta.is_file() {
            files.insert(fs::canonicalize(p).map_err(|e| e.to_string())?);
            return Ok(());
        }
        let mut entries: Vec<_> = fs::read_dir(p)
            .map_err(|e| format!("{}: {e}", p.display()))?
            .collect::<std::result::Result<_, _>>()
            .map_err(|e| e.to_string())?;
        entries.sort_by_key(|e| e.file_name());
        for e in entries {
            let name = e.file_name().to_string_lossy().to_string();
            if !self.hidden && name.starts_with('.') {
                continue;
            }
            let ty = e.file_type().map_err(|e| e.to_string())?;
            let path = e.path();
            if ty.is_dir() {
                if matches!(
                    name.as_str(),
                    "node_modules"
                        | "target"
                        | "build"
                        | "dist"
                        | "__pycache__"
                        | "venv"
                        | "rpmbuild"
                ) && !self.hidden
                {
                    continue;
                }
                self.walk(&path, files)?;
            } else if (ty.is_file() || ty.is_symlink())
                && path.is_file()
                && tmd_core::scan::is_markdown_ext(&path)
            {
                files.insert(fs::canonicalize(&path).map_err(|e| e.to_string())?);
            }
        }
        Ok(())
    }
}
