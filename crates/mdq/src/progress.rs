// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Progress reporting and cancellation for interactive queries.

use std::cell::RefCell;

pub const CANCELLED: &str = "Query cancelled.";

pub type Callback = Box<dyn FnMut(&str, usize, usize, &str) -> bool>;

thread_local! {
    static CALLBACK: RefCell<Option<Callback>> = const { RefCell::new(None) };
}

struct Reset;

impl Drop for Reset {
    fn drop(&mut self) {
        CALLBACK.with(|c| {
            c.borrow_mut().take();
        });
    }
}

/// Run a function with a progress callback on the current thread.
/// The callback receives the phase, completed count, total count, and detail.
/// Returning false cancels the query.
pub fn with<T>(callback: Callback, f: impl FnOnce() -> T) -> T {
    CALLBACK.with(|c| {
        *c.borrow_mut() = Some(callback);
    });
    let _reset = Reset;
    f()
}

pub fn report(phase: &str, done: usize, total: usize, detail: &str) -> Result<(), String> {
    CALLBACK.with(|c| match c.borrow_mut().as_mut() {
        Some(callback) => {
            if callback(phase, done, total, detail) {
                Ok(())
            } else {
                Err(CANCELLED.to_string())
            }
        }
        None => Ok(()),
    })
}
