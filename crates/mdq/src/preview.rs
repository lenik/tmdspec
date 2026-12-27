// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Source locations for interactive playground previews and the desktop application.

use crate::query::{Engine, Query, Row};
use std::cell::RefCell;

thread_local! {
    static CAPTURE: RefCell<Option<Vec<serde_json::Value>>> = const { RefCell::new(None) };
}

pub fn begin_capture() {
    CAPTURE.with(|c| *c.borrow_mut() = Some(Vec::new()));
}

pub fn end_capture() -> Vec<serde_json::Value> {
    CAPTURE.with(|c| c.borrow_mut().take().unwrap_or_default())
}

pub fn enabled() -> bool {
    CAPTURE.with(|c| c.borrow().is_some())
        || (std::env::var_os("TMD_PLAYGROUND_DIR").is_some()
            && std::env::var_os("TMD_PLAYGROUND_MAP").is_some())
}

pub fn save(map: &[serde_json::Value]) -> Result<(), String> {
    let captured = CAPTURE.with(|c| {
        if let Some(entries) = c.borrow_mut().as_mut() {
            *entries = map.to_vec();
            true
        } else {
            false
        }
    });
    if captured || !enabled() {
        return Ok(());
    }
    let path = std::env::var_os("TMD_PLAYGROUND_MAP").unwrap();
    let data = serde_json::to_vec(map).map_err(|e| e.to_string())?;
    std::fs::write(path, data).map_err(|e| e.to_string())
}

pub fn render(engine: &Engine, q: &Query, rows: &[Row]) -> Result<String, String> {
    if enabled() {
        let (output, map) = engine.render_mapped(q, rows);
        save(&map)?;
        Ok(output)
    } else {
        Ok(engine.render(q, rows))
    }
}
