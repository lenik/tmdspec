// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Source locations for interactive playground previews.

use crate::query::{Engine, Query, Row};

pub fn enabled() -> bool {
    std::env::var_os("TMD_PLAYGROUND_DIR").is_some()
        && std::env::var_os("TMD_PLAYGROUND_MAP").is_some()
}

pub fn save(map: &[serde_json::Value]) -> Result<(), String> {
    if !enabled() {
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
