// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use crate::todo::{suffix_fields, Lifecycle};

pub fn due_from_lifecycle(_raw: &str, lifecycle: Option<&Lifecycle>) -> Option<String> {
    lifecycle.and_then(Lifecycle::schedule)
}

pub fn extract_priority(raw: &str) -> Option<u8> {
    let mut priority = None;
    for (key, value) in suffix_fields(raw) {
        if key == "priority" && matches!(value.as_str(), "1" | "2" | "3" | "4" | "5") {
            priority = value.parse().ok();
        }
    }
    priority
}

/// Split a canonical comma-separated tag or assignee list.
pub(crate) fn label_list(value: &str, sigil: char) -> Vec<String> {
    let parts: Vec<&str> = value.split(',').map(str::trim).collect();
    if parts
        .iter()
        .any(|p| p.is_empty() || p.chars().any(char::is_whitespace) || p.starts_with(sigil))
    {
        return Vec::new();
    }
    parts.into_iter().map(str::to_string).collect()
}
