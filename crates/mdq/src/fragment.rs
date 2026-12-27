// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Markdown fragments with embedded query expressions.

use crate::expr::{self, Computed, Part};
use crate::query::{self, Result, Token};

/// Return the byte index after the closing brace of the fragment starting at `start`.
pub fn end(s: &str, start: usize) -> Option<usize> {
    let mut depth = 0usize;
    let mut escaped = false;
    for (i, c) in s[start..].char_indices() {
        if escaped {
            escaped = false;
            continue;
        }
        match c {
            '\\' => escaped = true,
            '{' => depth += 1,
            '}' => {
                depth = depth.saturating_sub(1);
                if depth == 0 {
                    return Some(start + i + 1);
                }
            }
            _ => {}
        }
    }
    None
}

/// Join fragments that were passed as several command-line arguments.
pub fn merge(args: &[String]) -> Vec<String> {
    let mut out: Vec<String> = Vec::new();
    let mut pending: Option<String> = None;
    for arg in args {
        if let Some(mut p) = pending.take() {
            p.push(' ');
            p.push_str(arg);
            if open(&p) {
                pending = Some(p);
            } else {
                out.push(p);
            }
        } else if open(arg) {
            pending = Some(arg.clone());
        } else {
            out.push(arg.clone());
        }
    }
    if let Some(p) = pending {
        out.push(p);
    }
    out
}

fn open(s: &str) -> bool {
    let mut i = 0;
    let bytes = s.as_bytes();
    while i < s.len() {
        match bytes[i] {
            b'\'' => {
                i += 1;
                while i < s.len() {
                    if bytes[i] == b'\'' {
                        if bytes.get(i + 1) == Some(&b'\'') {
                            i += 2;
                            continue;
                        }
                        i += 1;
                        break;
                    }
                    i += 1;
                }
            }
            b'{' => match end(s, i) {
                Some(e) => i = e,
                None => return true,
            },
            _ => i += 1,
        }
    }
    false
}

pub fn is_fragment(s: &str) -> bool {
    s.starts_with('{') && end(s, 0) == Some(s.len())
}

/// Compile a fragment into an internal expression.
pub fn compile(s: &str, aliases: &[String], tmd: bool) -> Result<String> {
    if !is_fragment(s) {
        return Err(format!("unterminated or invalid fragment: {s}"));
    }
    let inner = &s[1..s.len() - 1];
    let mut parts = Vec::new();
    let mut text = String::new();
    let mut i = 0;
    while i < inner.len() {
        let c = inner[i..].chars().next().unwrap();
        if c == '\\' {
            let next = inner[i + 1..].chars().next();
            if matches!(next, Some('{' | '}' | '\\')) {
                text.push(next.unwrap());
                i += 1 + next.unwrap().len_utf8();
                continue;
            }
        }
        if c == '{' {
            let e = end(inner, i).ok_or_else(|| format!("unterminated expression in {s}"))?;
            let source = inner[i + 1..e - 1].trim();
            if source.is_empty() {
                return Err(format!("empty expression in fragment: {s}"));
            }
            if !text.is_empty() {
                parts.push(Part::Text(std::mem::take(&mut text)));
            }
            let tokens = query::tokenize(&[source.to_string()])?;
            let rewritten = expr::rewrite_expression(&tokens, aliases, tmd)?;
            if rewritten.len() != 1 {
                return Err(format!("invalid expression in fragment: {source}"));
            }
            match &rewritten[0] {
                Token::Word(w) => {
                    validate(w, aliases, tmd)?;
                    parts.push(Part::Expr(w.clone()));
                }
                Token::Literal(l) => parts.push(Part::Text(l.clone())),
                other => return Err(format!("invalid expression in fragment: {}", other.text())),
            }
            i = e;
            continue;
        }
        if c == '}' {
            return Err(format!("unexpected }} in fragment: {s}"));
        }
        text.push(c);
        i += c.len_utf8();
    }
    if !text.is_empty() {
        parts.push(Part::Text(text));
    }
    Ok(expr::encode(&Computed::Fragment {
        source: s.to_string(),
        parts,
    }))
}

fn validate(w: &str, aliases: &[String], tmd: bool) -> Result<()> {
    if let Some(c) = expr::decode(w) {
        if let Computed::Fragment { .. } = c {
            return Ok(());
        }
        if let Some(t) = expr::target(w) {
            return validate(&t, aliases, tmd);
        }
        return Ok(());
    }
    let mut base = w;
    if let Some((alias, rest)) = w.split_once('.') {
        if alias != "meta" || aliases.iter().any(|a| a == alias) {
            if !aliases.iter().any(|a| a == alias) {
                return Err(format!("unknown alias in field: {w}"));
            }
            base = rest;
        }
    }
    if base == expr::NODE || query::public_field(base, tmd) {
        return Ok(());
    }
    Err(format!("unknown field: {w}"))
}
