// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

fn main() {
    #[cfg(windows)]
    if std::env::var_os("HOME").filter(|h| !h.is_empty()).is_none() {
        if let Some(home) = std::env::var_os("USERPROFILE") {
            std::env::set_var("HOME", home);
        }
    }
    #[cfg(target_os = "linux")]
    if std::env::var_os("WEBKIT_DISABLE_COMPOSITING_MODE").is_none() {
        std::env::set_var("WEBKIT_DISABLE_COMPOSITING_MODE", "1");
    }
    tmdquery_lib::run();
}
