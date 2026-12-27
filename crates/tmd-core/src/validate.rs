// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Strict validation of TMD document syntax.

use crate::todo::{FenceLine, FenceTracker};
use regex::Regex;
use std::collections::{HashMap, HashSet};
use std::sync::OnceLock;

macro_rules! re {
    ($pat:expr) => {{
        static CELL: OnceLock<Regex> = OnceLock::new();
        CELL.get_or_init(|| Regex::new($pat).expect("valid syntax regex"))
    }};
}

fn ident(s: &str) -> bool {
    let b = s.as_bytes();
    !b.is_empty()
        && (b[0].is_ascii_alphabetic() || b[0] == b'_')
        && b.iter()
            .all(|c| c.is_ascii_alphanumeric() || *c == b'_' || *c == b'-')
}

/// Return the canonical field name for a removed metadata alias.
pub fn field_alias(key: &str) -> Option<&'static str> {
    Some(match key {
        "p" => "priority",
        "tag" => "tags",
        "assignees" | "owner" | "at" => "assignee",
        "full_name" | "full-name" => "fullname",
        "mail" => "email",
        "estimate" => "est",
        "start" => "started",
        "end" => "due",
        "completed" => "completion",
        "canceled" => "cancelled",
        "recur" | "every" => "repeat",
        _ => return None,
    })
}

fn attribute_tokens(body: &str) -> Vec<&str> {
    re!(r#"(?:"[^"]*"|'[^']*'|[^\s"'])+|\S+"#)
        .find_iter(body)
        .map(|m| m.as_str())
        .collect()
}

fn attribute_kv(tok: &str) -> Option<(&str, &str)> {
    let (k, v) = tok.split_once('=')?;
    if !ident(k) {
        return None;
    }
    if v.len() >= 2 {
        let b = v.as_bytes();
        let q = b[0];
        if (q == b'"' || q == b'\'')
            && b[b.len() - 1] == q
            && !v[1..v.len() - 1].contains(q as char)
        {
            return Some((k, &v[1..v.len() - 1]));
        }
    }
    if !v.is_empty()
        && !v
            .chars()
            .any(|c| c.is_whitespace() || matches!(c, '"' | '\'' | '{' | '}'))
    {
        return Some((k, v));
    }
    None
}

fn attribute_errors(body: &str, image: bool) -> Vec<String> {
    let mut errors = Vec::new();
    if body.trim().is_empty() {
        errors.push("Empty attribute block.".into());
        return errors;
    }
    let mut seen = HashSet::new();
    for tok in attribute_tokens(body) {
        if let Some(cls) = tok.strip_prefix('.').filter(|c| ident(c)) {
            let lower = cls.to_lowercase();
            if matches!(
                lower.as_str(),
                "hide" | "section-icon" | "not-icon" | "image"
            ) {
                errors.push(format!("Class '.{cls}' is not supported."));
            } else if matches!(lower.as_str(), "private" | "icon" | "no-icon") && cls != lower {
                errors.push(format!("Use lowercase class '.{lower}'."));
            }
            continue;
        }
        if tok.strip_prefix('#').is_some_and(ident) {
            continue;
        }
        if tok.eq_ignore_ascii_case("private") || tok.eq_ignore_ascii_case("hide") {
            errors.push("Use '.private' to mark a private task.".into());
            continue;
        }
        if image && re!(r"^(?:[0-9]+[xX×][0-9]*|[xX×][0-9]+)$").is_match(tok) {
            errors.push(format!(
                "Image size shorthand '{tok}' is not supported; use width= and height= attributes."
            ));
            continue;
        }
        let Some((key, value)) = attribute_kv(tok) else {
            errors.push(format!("Invalid presentation attribute '{tok}'."));
            continue;
        };
        let lower = key.to_lowercase();
        if lower == "p" {
            errors.push(format!(
                "Attribute '{key}' is not supported; use 'priority'."
            ));
        } else if key != lower {
            errors.push(format!("Attribute names must be lowercase; use '{lower}'."));
        }
        let canonical = if lower == "p" {
            "priority".to_string()
        } else {
            lower
        };
        if !seen.insert(canonical.clone()) {
            errors.push(format!("Duplicate attribute '{canonical}'."));
        }
        if canonical == "priority" && !matches!(value, "1" | "2" | "3" | "4" | "5") {
            errors.push(format!(
                "Invalid priority '{value}'; expected an integer from 1 to 5."
            ));
        }
    }
    errors
}

pub(crate) fn valid_attributes(body: &str) -> bool {
    if body.trim().is_empty() {
        return false;
    }
    attribute_tokens(body).iter().all(|tok| {
        if let Some(cls) = tok.strip_prefix('.').filter(|c| ident(c)) {
            let lower = cls.to_lowercase();
            return !matches!(
                lower.as_str(),
                "hide" | "section-icon" | "not-icon" | "image"
            ) && !(matches!(lower.as_str(), "private" | "icon" | "no-icon")
                && *cls != lower);
        }
        if tok.strip_prefix('#').is_some_and(ident) {
            return true;
        }
        match attribute_kv(tok) {
            Some((k, v)) => {
                k == k.to_lowercase()
                    && k != "p"
                    && (k != "priority" || matches!(v, "1" | "2" | "3" | "4" | "5"))
            }
            None => false,
        }
    })
}

fn directive_values(key: &str) -> Option<Option<Vec<String>>> {
    let ordered = |values: &[&str]| -> Vec<String> {
        values
            .iter()
            .flat_map(|v| [v.to_string(), format!("{v}-desc")])
            .collect()
    };
    let list = |values: &[&str]| -> Vec<String> { values.iter().map(|v| v.to_string()).collect() };
    Some(Some(match key {
        "mode" => list(&["preview", "split", "source", "kanban"]),
        "sidebar" => list(&["tree", "folder", "places", "outline", "none"]),
        "sidebar_compact" | "outline_numbering" | "group_header" | "restart" | "reversed"
        | "prefixed" => list(&["true", "false"]),
        "order" => {
            let mut v = list(&["default"]);
            v.extend(ordered(&["due", "start", "priority", "alpha", "state"]));
            v
        }
        "group" => {
            let mut v = list(&["none"]);
            v.extend(ordered(&["due", "priority", "tag", "state"]));
            v
        }
        "numbering" => list(&["none", "source", "sequence"]),
        "look" => list(&[
            "box", "round", "diamond", "plain", "badge", "square", "pill", "check", "ring", "flag",
        ]),
        "css" => return Some(None),
        _ => return None,
    }))
}

fn check_directive(li: usize, body: &str, errors: &mut Vec<String>) {
    let body = body.trim_start();
    let Some((name, content)) = body.split_once(':') else {
        return;
    };
    if name.is_empty() || !name.bytes().all(|b| b.is_ascii_alphabetic()) {
        return;
    }
    let lower_name = name.to_ascii_lowercase();
    if lower_name != "tmd" && lower_name != "tmdcheck" {
        return;
    }
    if li >= 30 {
        errors.push("Document directives must appear within the first 30 lines.".into());
    }
    if name != "tmd" {
        errors.push(format!(
            "Directive prefix '{name}:' is not supported; use 'tmd:'."
        ));
    }
    let mut seen = HashSet::new();
    for part in content.split(';') {
        let item = part.trim();
        if item.is_empty() {
            continue;
        }
        let Some(c) = re!(r"^([^=\s]+)\s*=\s*(.*)$").captures(item) else {
            errors.push(format!("Invalid directive '{item}'; expected key=value."));
            continue;
        };
        let key = &c[1];
        let mut value = c[2].to_string();
        let (base, level) = match key.rsplit_once('.') {
            Some((b, l)) => (b, Some(l)),
            None => (key, None),
        };
        let Some(allowed) = directive_values(base) else {
            let lower = base.to_lowercase();
            if directive_values(&lower).is_some() {
                errors.push(format!("Directive names must be lowercase; use '{lower}'."));
            } else {
                errors.push(format!("Unsupported directive '{key}'."));
            }
            continue;
        };
        if let Some(level) = level {
            if !(level.len() == 1 && matches!(level.as_bytes()[0], b'1'..=b'9'))
                || !matches!(
                    base,
                    "order" | "group" | "numbering" | "restart" | "reversed"
                )
            {
                errors.push(format!("Invalid directive level in '{key}'."));
            }
        }
        if !seen.insert(key.to_string()) {
            errors.push(format!("Duplicate directive '{key}'."));
        }
        if value.chars().any(char::is_whitespace) || value.contains(',') {
            errors.push(
                "Separate directive assignments with semicolons; values cannot contain whitespace or commas."
                    .into(),
            );
            continue;
        }
        if value.len() >= 2 {
            let b = value.as_bytes();
            let q = b[0];
            if (q == b'"' || q == b'\'') && b[b.len() - 1] == q {
                value = value[1..value.len() - 1].to_string();
            }
        }
        match allowed {
            None => {
                if value.is_empty() || value.contains("..") {
                    errors.push(format!("Invalid stylesheet path '{value}'."));
                }
            }
            Some(allowed) => {
                if !allowed.contains(&value) {
                    errors.push(format!(
                        "Invalid value '{value}' for '{key}'; expected {}.",
                        allowed.join(", ")
                    ));
                }
            }
        }
    }
}

/// Decode standard padded Base64, rejecting non-canonical encodings.
pub fn decode_base64(value: &str) -> Option<Vec<u8>> {
    let b = value.as_bytes();
    if b.is_empty() || b.len() % 4 != 0 {
        return None;
    }
    let mut out = Vec::with_capacity(b.len() / 4 * 3);
    for (i, chunk) in b.chunks(4).enumerate() {
        let last = (i + 1) * 4 == b.len();
        let pad = if chunk[2] == b'=' && chunk[3] == b'=' {
            2
        } else if chunk[3] == b'=' {
            1
        } else {
            0
        };
        if pad > 0 && !last {
            return None;
        }
        let mut n = 0u32;
        for (j, &c) in chunk.iter().enumerate() {
            let v = if j >= 4 - pad {
                0
            } else {
                match c {
                    b'A'..=b'Z' => c - b'A',
                    b'a'..=b'z' => c - b'a' + 26,
                    b'0'..=b'9' => c - b'0' + 52,
                    b'+' => 62,
                    b'/' => 63,
                    _ => return None,
                }
            };
            n = (n << 6) | v as u32;
        }
        if (pad == 2 && n & 0xffff != 0) || (pad == 1 && n & 0xff != 0) {
            return None;
        }
        out.push((n >> 16) as u8);
        if pad < 2 {
            out.push((n >> 8) as u8);
        }
        if pad < 1 {
            out.push(n as u8);
        }
    }
    Some(out)
}

pub fn valid_encrypted_payload(value: &str) -> bool {
    decode_base64(value).is_some_and(|b| b.len() >= 45 && b[0] == 1)
}

fn valid_duration(value: &str) -> bool {
    let Some(c) = re!(
        r"^(?:([0-9]+(?:\.[0-9]+)?)d)?[ \t]*(?:([0-9]+(?:\.[0-9]+)?)h)?[ \t]*(?:([0-9]+(?:\.[0-9]+)?)m)?$"
    )
    .captures(value) else {
        return false;
    };
    if c.get(1).is_none() && c.get(2).is_none() && c.get(3).is_none() {
        return false;
    }
    let num = |i: usize| {
        c.get(i)
            .map(|m| m.as_str().parse::<f64>().unwrap_or(f64::INFINITY))
            .unwrap_or(0.0)
    };
    let total = (num(1) * 480.0 + num(2) * 60.0 + num(3) + 0.5).floor();
    total.is_finite() && total > 0.0
}

/// Validate a metadata key and, when present, its value.
pub fn validate_field(key: &str, value: Option<&str>) -> Result<(), String> {
    if !ident(key) {
        return Err(format!("Invalid metadata key '{key}'."));
    }
    let lower = key.to_lowercase();
    if lower == "id" {
        return Err("Metadata field 'id' is not supported; use a trailing '^identifier'.".into());
    }
    if lower == "type" {
        return Err(
            "Metadata field 'type' is not supported; use the lifecycle field directly.".into(),
        );
    }
    if let Some(canonical) = field_alias(&lower) {
        return Err(format!(
            "Metadata field '{key}' is not supported; use '{canonical}'."
        ));
    }
    if key != lower {
        return Err(format!("Metadata keys must be lowercase; use '{lower}'."));
    }
    let Some(value) = value else { return Ok(()) };
    if value.contains(['[', ']']) {
        return Err("Metadata values cannot contain square brackets.".into());
    }
    let known = matches!(
        key,
        "priority"
            | "tags"
            | "assignee"
            | "fullname"
            | "email"
            | "est"
            | "spent"
            | "created"
            | "started"
            | "scheduled"
            | "due"
            | "completion"
            | "cancelled"
            | "repeat"
            | "enc"
    );
    if !known {
        return Ok(());
    }
    let value = value.trim();
    if value.is_empty() {
        return Err(format!("Metadata field '{key}' requires a value."));
    }
    match key {
        "priority" if !matches!(value, "1" | "2" | "3" | "4" | "5") => Err(format!(
            "Invalid priority '{value}'; expected an integer from 1 to 5."
        )),
        "created" | "started" | "scheduled" | "due" | "completion" | "cancelled"
            if !crate::todo::is_valid_point(value) =>
        {
            Err(format!(
                "Invalid date or time '{value}' for '{key}'; expected YYYY-MM-DD, HH:MM, or YYYY-MM-DD HH:MM."
            ))
        }
        "est" | "spent" if !valid_duration(value) => Err(format!(
            "Invalid duration '{value}'; expected a positive duration such as '1d', '1h30m', or '45m'."
        )),
        "repeat" if !crate::todo::is_valid_recurrence(value) => Err(format!(
            "Invalid recurrence '{value}'; expected 'every' followed by day, weekdays, weekends, week, month, 3d, 2w, 1-31, or weekdays such as mon,wed."
        )),
        "tags" if crate::metadata::label_list(value, '#').is_empty() => {
            Err("Invalid 'tags' list; use comma-separated names without '#'.".into())
        }
        "assignee" if crate::metadata::label_list(value, '@').is_empty() => {
            Err("Invalid 'assignee' list; use comma-separated names without '@'.".into())
        }
        "email" if !re!(r"^[^\s@]+@[^\s@]+\.[^\s@]+$").is_match(value) => {
            Err(format!("Invalid email address '{value}'."))
        }
        "enc" if !valid_encrypted_payload(value) => Err(
            "Invalid encrypted payload; expected standard padded Base64 containing a supported encrypted task."
                .into(),
        ),
        _ => Ok(()),
    }
}

fn mask(text: &str, comments: bool) -> String {
    let b = text.as_bytes();
    let mut out = b.to_vec();
    let mut i = 0;
    while i < b.len() {
        if b[i] == b'\\' && i + 1 < b.len() {
            let next = text[i + 1..]
                .chars()
                .next()
                .map(char::len_utf8)
                .unwrap_or(0);
            i += 1 + next;
            continue;
        }
        if b[i] == b'`' {
            let mut n = 1;
            while i + n < b.len() && b[i + n] == b'`' {
                n += 1;
            }
            let mut search = i + n;
            let mut close = None;
            while search < b.len() {
                if b[search] == b'`' {
                    let mut end = search;
                    while end < b.len() && b[end] == b'`' {
                        end += 1;
                    }
                    if end - search == n {
                        close = Some(end);
                        break;
                    }
                    search = end;
                } else {
                    search += 1;
                }
            }
            if let Some(end) = close {
                out[i..end].fill(b' ');
                i = end;
            } else {
                i += n;
            }
            continue;
        }
        if comments && text[i..].starts_with("<!--") {
            let end = text[i + 4..]
                .find("-->")
                .map(|p| i + 4 + p + 3)
                .unwrap_or(text.len());
            out[i..end].fill(b' ');
            i = end;
            continue;
        }
        i += text[i..].chars().next().unwrap().len_utf8();
    }
    String::from_utf8(out).expect("masking preserves UTF-8")
}

fn mask_code_only(text: &str) -> String {
    // Match the TypeScript linter: pair backtick runs using the shortest content.
    let b = text.as_bytes();
    let mut out = b.to_vec();
    let mut i = 0;
    while i < b.len() {
        if b[i] != b'`' {
            i += 1;
            continue;
        }
        let mut end = i;
        while end < b.len() && b[end] == b'`' {
            end += 1;
        }
        let mut matched = false;
        for n in (1..=end - i).rev() {
            let ticks = &text[i..i + n];
            if let Some(p) = text[i + n..].find(ticks) {
                let close = i + n + p + n;
                out[i..close].fill(b' ');
                i = close;
                matched = true;
                break;
            }
        }
        if !matched {
            // A single unmatched backtick; advance by one character.
            i += 1;
        }
    }
    String::from_utf8(out).unwrap_or_else(|_| text.to_string())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Kind {
    Field,
    Attribute,
    Id,
}

#[derive(Debug, Clone, Copy)]
struct Component {
    kind: Kind,
    start: usize,
    end: usize,
}

fn ws(b: u8) -> bool {
    b == b' ' || b == b'\t'
}

fn trim_end(text: &str, mut end: usize, min: usize) -> usize {
    let b = text.as_bytes();
    while end > min && ws(b[end - 1]) {
        end -= 1;
    }
    end
}

fn scan_suffix(text: &str, body_start: usize) -> Vec<Component> {
    let mut components = Vec::new();
    let mut end = trim_end(text, text.len(), body_start);
    let tail = &text[body_start..end];

    // Trailing identifier.
    let last_token_start = tail.rfind([' ', '\t']).map(|i| i + 1).unwrap_or(0);
    let last = &tail[last_token_start..];
    if last.starts_with('^') && last.len() > 1 && !last.chars().any(char::is_whitespace) {
        let s = body_start + last_token_start;
        components.push(Component {
            kind: Kind::Id,
            start: s,
            end,
        });
        end = s;
    } else if let Some(c) = re!(r"[\]}](\^[A-Za-z0-9_-]+)$").captures(tail) {
        let id = c.get(1).unwrap();
        components.push(Component {
            kind: Kind::Id,
            start: end - id.as_str().len(),
            end,
        });
        end -= id.as_str().len();
    }

    while end > body_start {
        let e = trim_end(text, end, body_start);
        if e <= body_start {
            break;
        }
        let ch = text.as_bytes()[e - 1];
        if ch == b']' {
            let Some(s) = text[..e - 1].rfind('[') else {
                break;
            };
            if s < body_start {
                break;
            }
            let inner = &text[s + 1..e - 1];
            if !inner.contains("::") || inner.contains(']') {
                break;
            }
            components.push(Component {
                kind: Kind::Field,
                start: s,
                end: e,
            });
            end = s;
            continue;
        }
        if ch == b'}' {
            let Some(s) = text[..e - 1].rfind('{') else {
                break;
            };
            if s < body_start {
                break;
            }
            if s > 0 && matches!(text.as_bytes()[s - 1], b'\\' | b'{') {
                break;
            }
            if s > 0
                && text.as_bytes()[s - 1] == b')'
                && re!(r"!\[[^\]]*\]\([^)]*\)$").is_match(&text[..s])
            {
                break;
            }
            components.push(Component {
                kind: Kind::Attribute,
                start: s,
                end: e,
            });
            end = s;
            continue;
        }
        break;
    }
    components.reverse();
    components
}

fn check_task(
    li: usize,
    current: &str,
    masked: &str,
    ids: &mut HashMap<String, usize>,
    errors: &mut Vec<String>,
) -> bool {
    let Some(prefix) =
        re!(r"^[ \t]*(?:>[ \t]*)*(?:[-+*]|[0-9]+[.)])[ \t]+\[([^\]\r\n]*)\]").captures(masked)
    else {
        return false;
    };
    let whole = prefix.get(0).unwrap();
    let mark = prefix.get(1).unwrap().as_str();
    let me = whole.end();
    let next = masked[me..].chars().next();
    if matches!(next, Some('(' | '[' | ':')) {
        return true;
    }
    let valid = matches!(mark, " " | "x" | "-" | "/");
    let lower = mark.to_lowercase();
    let looks_like_task = valid
        || mark.encode_utf16().count() <= 1
        || matches!(
            lower.as_str(),
            "done" | "todo" | "closed" | "canceled" | "cancelled" | "completed"
        );
    if !looks_like_task {
        return false;
    }
    if !valid {
        if matches!(mark, "X" | "d" | "D" | "done" | "completed") {
            errors.push(format!("Invalid task marker '[{mark}]'; use '[x]'."));
        } else {
            errors.push(format!(
                "Invalid task marker '[{mark}]'; expected '[ ]', '[x]', '[-]', or '[/]'."
            ));
        }
    }
    if let Some(n) = next {
        if n != ' ' && n != '\t' {
            errors.push("Task checkbox must be followed by whitespace.".into());
            return true;
        }
    }
    let mut body_start = me;
    while body_start < masked.len() && ws(masked.as_bytes()[body_start]) {
        body_start += 1;
    }
    let components = scan_suffix(masked, body_start);
    let suffix_start = components.first().map(|c| c.start).unwrap_or(masked.len());
    let before = masked[body_start..suffix_start].trim_end();

    if re!(r"(?:^|[ \t])\[[ \t]*[A-Za-z_][A-Za-z0-9_-]*[ \t]*::[^\]\r\n]*$").is_match(before) {
        errors.push("Unclosed metadata field.".into());
    }
    if let Some(c) = re!(r"(?:^|[ \t])(\{[^{}\r\n]*)$").captures(before) {
        let open = &c[1];
        if re!(r"^\{\s*(?:[.#][A-Za-z_]|[A-Za-z_][A-Za-z0-9_-]*=)").is_match(open)
            || re!(r"^\{\s*(?:private|hide)(?:[^A-Za-z0-9_]|$)").is_match(open)
        {
            errors.push("Unclosed presentation attribute block.".into());
        }
    }

    let mut phase = 0;
    let mut seen = HashSet::new();
    for (ci, c) in components.iter().enumerate() {
        let order = match c.kind {
            Kind::Attribute => 0,
            Kind::Field => 1,
            Kind::Id => 2,
        };
        if order < phase {
            errors.push(
                "Task suffixes must be ordered as presentation attributes, metadata fields, then task identifier."
                    .into(),
            );
        }
        phase = phase.max(order);
        if c.start > body_start {
            let prev = masked.as_bytes()[c.start - 1];
            if !ws(prev) {
                let adjacent = ci > 0 && {
                    let p = components[ci - 1];
                    p.end == c.start
                        && c.kind != Kind::Id
                        && (p.kind == c.kind
                            || (p.kind == Kind::Attribute && c.kind == Kind::Field))
                };
                if !adjacent {
                    errors.push("Separate task suffix components with whitespace.".into());
                }
            }
        }
        match c.kind {
            Kind::Field => {
                let inner = &current[c.start + 1..c.end - 1];
                if let Some((key, value)) = inner.split_once("::") {
                    let key = key.trim();
                    if let Err(e) = validate_field(key, Some(value.trim())) {
                        errors.push(e);
                    }
                    let lower = key.to_lowercase();
                    if lower != "id" && lower != "type" && ident(key) {
                        let canonical = field_alias(&lower).unwrap_or(&lower).to_string();
                        if !matches!(canonical.as_str(), "tags" | "assignee" | "spent")
                            && !seen.insert(canonical.clone())
                        {
                            errors.push(format!("Duplicate metadata field '{canonical}'."));
                        }
                    }
                }
            }
            Kind::Attribute => {
                errors.extend(attribute_errors(&current[c.start + 1..c.end - 1], false));
            }
            Kind::Id => {
                let id = &current[c.start + 1..c.end];
                if id.is_empty()
                    || !id
                        .bytes()
                        .all(|b| b.is_ascii_alphanumeric() || b == b'_' || b == b'-')
                {
                    errors.push(format!(
                        "Invalid task identifier '^{id}'; use ASCII letters, digits, '_' or '-'."
                    ));
                } else if let Some(first) = ids.get(id) {
                    errors.push(format!(
                        "Duplicate task identifier '{id}'; first used on line {}.",
                        first + 1
                    ));
                } else {
                    ids.insert(id.to_string(), li);
                }
            }
        }
    }
    if seen.contains("completion") && seen.contains("cancelled") {
        errors.push("Task cannot have both 'completion' and 'cancelled' fields.".into());
    }
    true
}

fn check_images(masked: &str, errors: &mut Vec<String>) {
    for c in re!(r#"!\[([^\]]*)\]\((?:<[^>]*>|[^\s)]*)(?:[ \t]+"([^"]*)")?\)((?:\{[^{}]*\})*)"#)
        .captures_iter(masked)
    {
        let alt = &c[1];
        if re!(r"\|[ \t]*(?:[0-9]+[xX×][0-9]*|[0-9]*[xX×][0-9]+|[0-9]+)[ \t]*$").is_match(alt) {
            errors.push(
                "Image dimensions in alternative text are not supported; use attached {width=... height=...} attributes."
                    .into(),
            );
        }
        if let Some(title) = c.get(2) {
            if re!(r"^=?\s*(?:[0-9]+[xX×][0-9]*|[0-9]*[xX×][0-9]+)$")
                .is_match(title.as_str().trim())
            {
                errors.push(
                    "Image dimensions in titles are not supported; use attached {width=... height=...} attributes."
                        .into(),
                );
            }
        }
        if let Some(attrs) = c.get(3) {
            for b in re!(r"\{[^{}]*\}").find_iter(attrs.as_str()) {
                let s = b.as_str();
                errors.extend(attribute_errors(&s[1..s.len() - 1], true));
            }
        }
    }
}

/// Return all syntax errors in a TMD document, prefixed with 1-based line numbers.
pub fn errors(source: &str) -> Vec<String> {
    let mut lines: Vec<String> = source
        .split('\n')
        .map(|l| l.strip_suffix('\r').unwrap_or(l).to_string())
        .collect();
    if lines[0].starts_with('\u{feff}') {
        lines[0] = lines[0]['\u{feff}'.len_utf8()..].to_string();
    }
    let mut all = Vec::new();
    let mut begin = 0;
    if lines[0] == "---" {
        if let Some(close) = (1..lines.len()).find(|&i| lines[i] == "---" || lines[i] == "...") {
            if lines[close] == "..." {
                all.push(format!("{}: Front matter must end with '---'.", close + 1));
            }
            begin = close + 1;
        } else if lines.len() > 1 && re!(r"^[A-Za-z_][A-Za-z0-9_-]*\s*:").is_match(&lines[1]) {
            all.push("1: Unclosed front matter.".into());
            begin = lines.len();
        }
    }

    let mut fence = FenceTracker::default();
    let mut open_math = false;
    let mut open_comment = false;
    let mut ids = HashMap::new();
    let mut mermaid = false;
    let mut later = Vec::new();

    for li in begin..lines.len() {
        let mut current = lines[li].clone();
        if open_comment {
            let Some(close) = current.find("-->") else {
                continue;
            };
            open_comment = false;
            current = " ".repeat(close + 3) + &current[close + 3..];
        }
        let mut errs = Vec::new();
        match fence.step(&current) {
            FenceLine::Open => {
                let t = current.trim_start();
                let ch = t.as_bytes()[0];
                let n = t.bytes().take_while(|&b| b == ch).count();
                let lang = t[n..].split_whitespace().next().unwrap_or("");
                match lang.to_lowercase().as_str() {
                    "seq" => {
                        errs.push("Diagram language 'seq' is not supported; use 'sequence'.".into())
                    }
                    "flow" => errs
                        .push("Diagram language 'flow' is not supported; use 'flowchart'.".into()),
                    l @ ("mermaid" | "sequence" | "flowchart" | "chart") if l != lang => {
                        errs.push(format!("Use lowercase diagram language '{l}'."));
                    }
                    _ => {}
                }
                mermaid = lang == "mermaid";
            }
            FenceLine::Inside => {
                if mermaid {
                    let t = current.trim();
                    if !t.is_empty() && !t.starts_with("%%") {
                        if let Some(rest) = t.strip_prefix("graph") {
                            if !rest
                                .chars()
                                .next()
                                .is_some_and(|c| c.is_ascii_alphanumeric() || c == '_')
                            {
                                later.push(format!(
                                    "{}: Use 'flowchart' to declare a Mermaid flowchart.",
                                    li + 1
                                ));
                            }
                        }
                        mermaid = false;
                    }
                }
            }
            FenceLine::Close => mermaid = false,
            FenceLine::Outside => {
                let code_masked = mask_code_only(&current);
                let mut search = 0;
                while let Some(rel) = code_masked[search..].find("<!--") {
                    let s = search + rel;
                    let Some(close) = current[s + 4..].find("-->") else {
                        open_comment = true;
                        break;
                    };
                    let close = s + 4 + close;
                    check_directive(li, &current[s + 4..close], &mut errs);
                    search = close + 3;
                }
                let masked = mask(&current, true);
                let trimmed = masked.trim();
                let skip = if open_math {
                    if trimmed == "$$" || trimmed.ends_with("$$") {
                        open_math = false;
                    }
                    true
                } else if trimmed.starts_with("$$") {
                    if !(trimmed.len() >= 4 && trimmed.ends_with("$$")) {
                        open_math = true;
                    }
                    true
                } else {
                    false
                };
                if !skip {
                    check_images(&masked, &mut errs);
                    for c in re!(r"\[\[([^\[\]]*)\]\]").captures_iter(&masked) {
                        let inner = &c[1];
                        let target = inner.split('|').next().unwrap_or("");
                        let target = target.strip_suffix('\\').unwrap_or(target).trim();
                        if target.is_empty() || target == "#" {
                            errs.push("Wiki link requires a file or a fragment.".into());
                        }
                    }
                    if !check_task(li, &current, &masked, &mut ids, &mut errs) {
                        let mut end = trim_end(&masked, masked.len(), 0);
                        let mut reported_legacy = false;
                        while end > 0 && masked.as_bytes()[end - 1] == b'}' {
                            let Some(s) = masked[..end - 1].rfind('{') else {
                                break;
                            };
                            let prev = if s > 0 { masked.as_bytes()[s - 1] } else { 0 };
                            if prev == b'\\' {
                                break;
                            }
                            if prev != 0 && !ws(prev) && prev != b'}' {
                                break;
                            }
                            let body = &masked[s + 1..end - 1];
                            let t = body.trim_start();
                            let legacy = re!(r"^\s*![1-5]\s*$").is_match(body);
                            let relevant =
                                re!(r"^(?:[.#][A-Za-z_]|[A-Za-z_][A-Za-z0-9_-]*=|![0-9])")
                                    .is_match(t)
                                    || re!(r"^(?:private|hide)(?:[^A-Za-z0-9_]|$)").is_match(t);
                            if !relevant {
                                break;
                            }
                            if legacy {
                                errs.push(
                                    "Legacy priority block is not supported; use '{priority=N}'."
                                        .into(),
                                );
                                reported_legacy = true;
                            } else {
                                errs.extend(attribute_errors(&current[s + 1..end - 1], false));
                            }
                            end = trim_end(&masked, s, 0);
                        }
                        if !reported_legacy && re!(r"\{![0-9]\}").is_match(&masked) {
                            errs.push(
                                "Legacy priority blocks are not supported; use '[ priority:: N ]' on tasks."
                                    .into(),
                            );
                        }
                    }
                }
            }
        }
        let mut unique = HashSet::new();
        for e in errs {
            if unique.insert(e.clone()) {
                all.push(format!("{}: {e}", li + 1));
            }
        }
    }
    all.extend(later);
    all
}

/// Reject a document that contains invalid TMD syntax.
pub fn validate(source: &str) -> Result<(), String> {
    let errs = errors(source);
    if errs.is_empty() {
        Ok(())
    } else {
        Err(errs.join("\n"))
    }
}
