// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use crate::index::{err, Index};
use crate::util::*;
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::path::Path;

#[derive(Debug, Default, Clone, Serialize, Deserialize, PartialEq, Eq)]
pub struct Point {
    pub date: String,
    pub all: usize,
    pub open: usize,
    pub completed: usize,
    pub closed: usize,
    pub canceled: usize,
}

impl Point {
    pub fn add_state(&mut self, state: &str) {
        self.all += 1;
        match state {
            "done" => self.completed += 1,
            "closed" => self.closed += 1,
            "cancelled" | "canceled" => self.canceled += 1, // Older snapshots stored "canceled".
            _ => self.open += 1,
        }
    }
    pub fn merge(&mut self, other: &Point) {
        self.all += other.all;
        self.open += other.open;
        self.completed += other.completed;
        self.closed += other.closed;
        self.canceled += other.canceled;
    }
}

/// Store task states observed today. Each row retains the tasks themselves so
/// filtered trend queries can reuse snapshots.
#[derive(Serialize, Deserialize)]
pub struct SnapTask {
    pub line: usize,
    pub state: String,
    pub text: String,
    pub tags: Vec<String>,
    pub assignees: Vec<String>,
}

pub fn record_snapshot(index: &Index, path: &Path, content: &str) -> Result<()> {
    let doc = tmd_core::parse(content);
    let tasks: Vec<SnapTask> = doc
        .tasks
        .iter()
        .map(|t| SnapTask {
            line: t.line,
            state: t.state.as_str().to_string(),
            text: t.text.clone(),
            tags: t.tags.clone(),
            assignees: t.assignees.clone(),
        })
        .collect();
    let data = serde_json::to_string(&tasks).map_err(err)?;
    index
        .conn
        .execute(
            "INSERT OR REPLACE INTO tmd_snapshots(day,path,data) VALUES(?1,?2,?3)",
            params![format_day(today()), path.to_string_lossy(), data],
        )
        .map_err(err)?;
    Ok(())
}
