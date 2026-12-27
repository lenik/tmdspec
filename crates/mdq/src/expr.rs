// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Functional syntax for node fields and computed values.

use crate::query::{self, Result, Token};
use serde_json::{json, Value as Json};

pub const NODE: &str = "$node";

#[derive(Debug, Clone, PartialEq)]
pub enum Computed {
    Ellipsis {
        target: String,
        limit: usize,
        separator: String,
    },
    Rank {
        target: Option<String>,
        dense: bool,
    },
    Len {
        target: String,
        count: bool,
    },
    Transform {
        op: String,
        target: String,
        arg: Option<String>,
    },
    Aggregate {
        op: String,
        target: Option<String>,
    },
    Fragment {
        source: String,
        parts: Vec<Part>,
    },
}

#[derive(Debug, Clone, PartialEq)]
pub enum Part {
    Text(String),
    Expr(String),
}

pub const TRANSFORMS: &[&str] = &[
    "upper", "lower", "trim", "first", "last", "reverse", "words", "concat", "default",
];
pub const AGGREGATES: &[&str] = &["total", "sum", "min", "max", "collect"];

pub fn is_computed_function(name: &str) -> bool {
    matches!(name, "ellipsis" | "rank" | "dense_rank")
        || TRANSFORMS.contains(&name)
        || AGGREGATES.contains(&name)
}

pub fn encode(c: &Computed) -> String {
    let v = match c {
        Computed::Ellipsis {
            target,
            limit,
            separator,
        } => json!(["ellipsis", target, limit, separator]),
        Computed::Rank { target, dense } => json!(["rank", target, dense]),
        Computed::Len { target, count } => json!(["len", target, count]),
        Computed::Transform { op, target, arg } => json!(["transform", op, target, arg]),
        Computed::Aggregate { op, target } => json!(["aggregate", op, target]),
        Computed::Fragment { source, parts } => {
            let parts: Vec<Json> = parts
                .iter()
                .map(|p| match p {
                    Part::Text(t) => json!(["text", t]),
                    Part::Expr(e) => json!(["expr", e]),
                })
                .collect();
            json!(["fragment", source, parts])
        }
    };
    format!("${v}")
}

pub fn decode(s: &str) -> Option<Computed> {
    if !s.starts_with("$[") {
        return None;
    }
    let v: Json = serde_json::from_str(&s[1..]).ok()?;
    let a = v.as_array()?;
    match a.first()?.as_str()? {
        "ellipsis" => Some(Computed::Ellipsis {
            target: a.get(1)?.as_str()?.to_string(),
            limit: a.get(2)?.as_u64()? as usize,
            separator: a.get(3)?.as_str()?.to_string(),
        }),
        "rank" => Some(Computed::Rank {
            target: a.get(1)?.as_str().map(str::to_string),
            dense: a.get(2)?.as_bool()?,
        }),
        "len" => Some(Computed::Len {
            target: a.get(1)?.as_str()?.to_string(),
            count: a.get(2)?.as_bool()?,
        }),
        "transform" => Some(Computed::Transform {
            op: a.get(1)?.as_str()?.to_string(),
            target: a.get(2)?.as_str()?.to_string(),
            arg: a.get(3)?.as_str().map(str::to_string),
        }),
        "fragment" => {
            let mut parts = Vec::new();
            for p in a.get(2)?.as_array()? {
                let value = p.get(1)?.as_str()?.to_string();
                parts.push(match p.get(0)?.as_str()? {
                    "text" => Part::Text(value),
                    "expr" => Part::Expr(value),
                    _ => return None,
                });
            }
            Some(Computed::Fragment {
                source: a.get(1)?.as_str()?.to_string(),
                parts,
            })
        }
        "aggregate" => Some(Computed::Aggregate {
            op: a.get(1)?.as_str()?.to_string(),
            target: a.get(2)?.as_str().map(str::to_string),
        }),
        _ => None,
    }
}

pub fn is_rank(s: &str) -> bool {
    matches!(decode(s), Some(Computed::Rank { .. }))
}

pub fn contains_rank(s: &str) -> bool {
    is_rank(s) || fragment_exprs(s).is_some_and(|parts| parts.iter().any(|p| contains_rank(p)))
}

pub fn target(s: &str) -> Option<String> {
    match decode(s)? {
        Computed::Ellipsis { target, .. }
        | Computed::Len { target, .. }
        | Computed::Transform { target, .. } => Some(target),
        Computed::Rank { target, .. } | Computed::Aggregate { target, .. } => target,
        Computed::Fragment { .. } => None,
    }
}

/// All expressions embedded in a fragment.
pub fn fragment_exprs(s: &str) -> Option<Vec<String>> {
    match decode(s)? {
        Computed::Fragment { parts, .. } => Some(
            parts
                .into_iter()
                .filter_map(|p| match p {
                    Part::Expr(e) => Some(e),
                    Part::Text(_) => None,
                })
                .collect(),
        ),
        _ => None,
    }
}

/// Assign default aliases a, b, c, ... to sources without an explicit alias.
pub fn assign_aliases(explicit: &[Option<String>]) -> Vec<String> {
    let mut used: Vec<String> = explicit.iter().flatten().cloned().collect();
    let mut out = Vec::new();
    for (i, e) in explicit.iter().enumerate() {
        if let Some(e) = e {
            out.push(e.clone());
            continue;
        }
        let mut k = i;
        loop {
            let name = alias_name(k);
            if !used.contains(&name) {
                used.push(name.clone());
                out.push(name);
                break;
            }
            k += 1;
        }
    }
    out
}

fn alias_name(mut k: usize) -> String {
    let mut s = String::new();
    loop {
        s.insert(0, (b'a' + (k % 26) as u8) as char);
        if k < 26 {
            break;
        }
        k = k / 26 - 1;
    }
    s
}

fn word(t: Option<&Token>) -> Option<&str> {
    match t {
        Some(Token::Word(w)) => Some(w.as_str()),
        _ => None,
    }
}

fn is_clause(t: &Token) -> bool {
    matches!(
        word(Some(t)),
        Some("from" | "where" | "group" | "having" | "order" | "limit" | "offset" | "sort")
    )
}

/// Find source aliases before parsing projections, which precede `from`.
pub fn scan_aliases(tokens: &[Token]) -> Vec<String> {
    let Some(start) = tokens.iter().position(|t| word(Some(t)) == Some("from")) else {
        return vec!["a".into()];
    };
    let mut explicit = Vec::new();
    let mut i = start + 1;
    loop {
        // Source names, separated by commas.
        i += 1;
        while tokens.get(i).is_some_and(|t| t.is(",")) {
            i += 2;
        }
        let mut alias = None;
        if let Some(w) = word(tokens.get(i)) {
            let join = w == "join"
                || (matches!(w, "left" | "right" | "full")
                    && word(tokens.get(i + 1)) == Some("join"));
            if !join && w != "on" && !is_clause(&tokens[i]) {
                alias = Some(w.to_string());
                i += 1;
            }
        }
        explicit.push(alias);
        // Find the next join before the end of the from clause.
        let mut found = false;
        while i < tokens.len() && !is_clause(&tokens[i]) {
            if word(tokens.get(i)) == Some("join") {
                i += 1;
                found = true;
                break;
            }
            i += 1;
        }
        if !found {
            break;
        }
    }
    assign_aliases(&explicit)
}

fn check_not_rank(name: &str, target: &str) -> Result<()> {
    if is_rank(target) {
        Err(format!("{name} cannot be applied to rank"))
    } else {
        Ok(())
    }
}

fn default_arg(t: Option<&Token>) -> Result<String> {
    match t {
        Some(Token::Literal(s)) => Ok(s.clone()),
        Some(Token::Word(w)) if w.parse::<i64>().is_ok() => Ok(w.clone()),
        _ => Err("default requires a fallback value: default 'None' due".into()),
    }
}

pub fn contains_aggregate(s: &str) -> bool {
    if let Some(parts) = fragment_exprs(s) {
        return parts.iter().any(|p| contains_aggregate(p));
    }
    let mut cur = s.to_string();
    while let Some(c) = decode(&cur) {
        if matches!(c, Computed::Aggregate { .. }) {
            return true;
        }
        match target(&cur) {
            Some(t) => cur = t,
            None => return false,
        }
    }
    false
}

struct Rewriter<'a> {
    aliases: &'a [String],
    tmd: bool,
}

impl Rewriter<'_> {
    fn alias_slot(&self, name: &str) -> Option<usize> {
        self.aliases.iter().position(|a| a == name)
    }

    fn node(&self, alias: &str) -> String {
        format!("{alias}.{NODE}")
    }

    fn is_function(&self, name: &str) -> bool {
        is_computed_function(name) || name == "count" || query::public_field(name, self.tmd)
    }

    fn starts_value(&self, t: Option<&Token>) -> bool {
        if matches!(t, Some(Token::Fragment(_))) {
            return true;
        }
        let Some(w) = word(t) else {
            return false;
        };
        self.alias_slot(w).is_some()
            || is_computed_function(w)
            || (query::public_field(w, self.tmd) && !query::is_predicate(w, self.tmd))
    }

    fn optional_value(&self, t: &[Token], i: &mut usize) -> Result<Option<String>> {
        if self.starts_value(t.get(*i)) {
            self.expression(t, i).map(Some)
        } else {
            Ok(None)
        }
    }

    fn current(&self) -> String {
        self.node(&self.aliases[0])
    }

    /// Space-separated functions: the function, its parameters, then an optional value.
    fn prefix(&self, name: &str, t: &[Token], i: &mut usize) -> Result<Option<String>> {
        let current = self.current();
        match name {
            "ellipsis" => {
                let Some(n) = word(t.get(*i)) else {
                    return Err("ellipsis requires a length: ellipsis 10".into());
                };
                let limit = n
                    .parse::<usize>()
                    .map_err(|_| "ellipsis requires a length: ellipsis 10 title".to_string())?;
                *i += 1;
                let separator = if let Some(Token::Literal(s)) = t.get(*i) {
                    *i += 1;
                    s.clone()
                } else {
                    ", ".into()
                };
                let target = self.optional_value(t, i)?.unwrap_or(current);
                check_not_rank(name, &target)?;
                Ok(Some(encode(&Computed::Ellipsis {
                    target,
                    limit,
                    separator,
                })))
            }
            "rank" | "dense_rank" => {
                let target = self.optional_value(t, i)?;
                if let Some(v) = &target {
                    check_not_rank(name, v)?;
                }
                Ok(Some(encode(&Computed::Rank {
                    target,
                    dense: name == "dense_rank",
                })))
            }
            "len" | "count" => {
                if !self.starts_value(t.get(*i)) {
                    return Ok(None);
                }
                let target = self.expression(t, i)?;
                check_not_rank(name, &target)?;
                // Preserve the plain field when applying len or count to a source alias.
                if let Some((alias, base)) = target.split_once('.') {
                    if base == NODE && self.alias_slot(alias).is_some() {
                        return Ok(Some(format!("{alias}.{name}")));
                    }
                }
                Ok(Some(encode(&Computed::Len {
                    target,
                    count: name == "count",
                })))
            }
            _ if TRANSFORMS.contains(&name) => {
                let mut arg = None;
                if name == "concat" {
                    if let Some(Token::Literal(s)) = t.get(*i) {
                        arg = Some(s.clone());
                        *i += 1;
                    }
                } else if name == "default" {
                    arg = Some(default_arg(t.get(*i))?);
                    *i += 1;
                }
                let target = self.optional_value(t, i)?.unwrap_or(current);
                check_not_rank(name, &target)?;
                Ok(Some(encode(&Computed::Transform {
                    op: name.into(),
                    target,
                    arg,
                })))
            }
            _ if AGGREGATES.contains(&name) => {
                let target = if name == "total" {
                    None
                } else {
                    self.optional_value(t, i)?
                };
                if name != "total" && target.is_none() {
                    return Err(format!("{name} requires a value, for example {name} title"));
                }
                if let Some(v) = &target {
                    check_not_rank(name, v)?;
                    if contains_aggregate(v) {
                        return Err(format!("{name} cannot contain another aggregate"));
                    }
                }
                Ok(Some(encode(&Computed::Aggregate {
                    op: name.into(),
                    target,
                })))
            }
            _ => {
                if query::public_field(name, self.tmd) {
                    if let Some(a) = word(t.get(*i)) {
                        if self.alias_slot(a).is_some() {
                            *i += 1;
                            return Ok(Some(format!("{a}.{name}")));
                        }
                    }
                }
                Ok(None)
            }
        }
    }

    /// Parse a function call or a node/field reference.
    fn expression(&self, t: &[Token], i: &mut usize) -> Result<String> {
        if let Some(Token::Fragment(f)) = t.get(*i) {
            *i += 1;
            return crate::fragment::compile(f, self.aliases, self.tmd);
        }
        let Some(name) = word(t.get(*i)) else {
            return Err("expected a field, function, or alias".into());
        };
        let name = name.to_string();
        *i += 1;
        if t.get(*i).is_some_and(|x| x.is("(")) && self.is_function(&name) {
            *i += 1;
            let mut args: Vec<Vec<Token>> = Vec::new();
            let mut current = Vec::new();
            let mut depth = 0;
            let mut closed = false;
            while let Some(tok) = t.get(*i) {
                *i += 1;
                if tok.is("(") {
                    depth += 1;
                } else if tok.is(")") {
                    if depth == 0 {
                        closed = true;
                        break;
                    }
                    depth -= 1;
                }
                if depth == 0 && tok.is(",") {
                    args.push(std::mem::take(&mut current));
                } else {
                    current.push(tok.clone());
                }
            }
            if !closed {
                return Err(format!("missing closing parenthesis after {name}"));
            }
            if !current.is_empty() || !args.is_empty() {
                args.push(current);
            }
            return self.call(&name, &args);
        }
        if self.alias_slot(&name).is_none() {
            if let Some(v) = self.prefix(&name, t, i)? {
                return Ok(v);
            }
        }
        if self.alias_slot(&name).is_some() {
            return Ok(self.node(&name));
        }
        if name == "this" {
            return Err(format!(
                "unknown field: this; use the source alias {}",
                self.aliases[0]
            ));
        }
        if name == "rank" || name == "dense_rank" {
            return Ok(encode(&Computed::Rank {
                target: None,
                dense: name == "dense_rank",
            }));
        }
        if name == "ellipsis" {
            return Err("ellipsis requires a length: ellipsis(10)".into());
        }
        if query::public_field(&name, self.tmd) {
            return Ok(name);
        }
        Err(format!("unknown field or alias: {name}"))
    }

    fn sub(&self, arg: &[Token]) -> Result<String> {
        let mut i = 0;
        let v = self.expression(arg, &mut i)?;
        if i != arg.len() {
            return Err(format!("unexpected argument: {}", arg[i].text()));
        }
        Ok(v)
    }

    fn call(&self, name: &str, args: &[Vec<Token>]) -> Result<String> {
        match name {
            "ellipsis" => {
                let number = |a: &Vec<Token>| -> Option<usize> {
                    if a.len() == 1 {
                        word(a.first()).and_then(|w| w.parse::<usize>().ok())
                    } else {
                        None
                    }
                };
                let (target, rest) = match args.first() {
                    Some(a) if number(a).is_some() => (self.node(&self.aliases[0]), args),
                    Some(a) => (self.sub(a)?, &args[1..]),
                    None => return Err("ellipsis requires a length: ellipsis(10)".into()),
                };
                if rest.is_empty() || rest.len() > 2 {
                    return Err("usage: ellipsis([value, ]length[, separator])".into());
                }
                let limit = number(&rest[0])
                    .ok_or_else(|| "ellipsis length must be a non-negative integer".to_string())?;
                let separator = match rest.get(1) {
                    Some(a) if a.len() == 1 => match &a[0] {
                        Token::Literal(s) => s.clone(),
                        _ => return Err("ellipsis separator must be a quoted string".into()),
                    },
                    Some(_) => return Err("ellipsis separator must be a quoted string".into()),
                    None => ", ".into(),
                };
                if is_rank(&target) {
                    return Err("ellipsis cannot be applied to rank".into());
                }
                Ok(encode(&Computed::Ellipsis {
                    target,
                    limit,
                    separator,
                }))
            }
            "rank" | "dense_rank" => {
                if args.len() > 1 {
                    return Err(format!("{name} accepts at most one field"));
                }
                let target = match args.first() {
                    Some(a) => Some(self.sub(a)?),
                    None => None,
                };
                if target.as_deref().is_some_and(is_rank) {
                    return Err(format!("{name} cannot be nested"));
                }
                Ok(encode(&Computed::Rank {
                    target,
                    dense: name == "dense_rank",
                }))
            }
            _ if TRANSFORMS.contains(&name) => {
                let (target, rest) = if name == "default" {
                    if args.len() != 2 {
                        return Err("usage: default 'fallback' value".into());
                    }
                    (self.sub(&args[0])?, &args[1..])
                } else {
                    match args.first() {
                        Some(a)
                            if name == "concat"
                                && a.len() == 1
                                && matches!(a[0], Token::Literal(_)) =>
                        {
                            (self.current(), args)
                        }
                        Some(a) => (self.sub(a)?, &args[1..]),
                        None => (self.current(), &args[..]),
                    }
                };
                let arg = match rest {
                    [] => None,
                    [a] if name == "default" => {
                        Some(default_arg(if a.len() == 1 { a.first() } else { None })?)
                    }
                    [a] if name == "concat" && a.len() == 1 => match &a[0] {
                        Token::Literal(s) => Some(s.clone()),
                        _ => return Err("concat separator must be a quoted string".into()),
                    },
                    _ => return Err(format!("invalid arguments for {name}")),
                };
                check_not_rank(name, &target)?;
                Ok(encode(&Computed::Transform {
                    op: name.into(),
                    target,
                    arg,
                }))
            }
            _ if AGGREGATES.contains(&name) => {
                let target = match args {
                    [] if name == "total" => None,
                    [a] if name != "total" => Some(self.sub(a)?),
                    _ => return Err(format!("invalid arguments for {name}")),
                };
                if let Some(v) = &target {
                    check_not_rank(name, v)?;
                    if contains_aggregate(v) {
                        return Err(format!("{name} cannot contain another aggregate"));
                    }
                }
                Ok(encode(&Computed::Aggregate {
                    op: name.into(),
                    target,
                }))
            }
            _ => {
                if args.len() > 1 {
                    return Err(format!("{name} accepts at most one argument"));
                }
                let Some(arg) = args.first() else {
                    return Ok(name.to_string());
                };
                if arg.len() == 1 {
                    if let Some(a) = word(arg.first()) {
                        if self.alias_slot(a).is_some() {
                            return Ok(format!("{a}.{name}"));
                        }
                    }
                }
                if name == "len" || name == "count" {
                    let target = self.sub(arg)?;
                    if is_rank(&target) {
                        return Err(format!("{name} cannot be applied to rank"));
                    }
                    return Ok(encode(&Computed::Len {
                        target,
                        count: name == "count",
                    }));
                }
                Err(format!(
                    "{name} requires a source alias, for example {name}({})",
                    self.aliases[0]
                ))
            }
        }
    }
}

/// Convert public functional syntax into the engine's internal field names.
pub fn rewrite(tokens: &[Token], aliases: &[String], tmd: bool) -> Result<Vec<Token>> {
    let r = Rewriter { aliases, tmd };
    let mut out = Vec::new();
    let mut i = 0;
    let mut in_from = false;
    while i < tokens.len() {
        let t = &tokens[i];
        match word(Some(t)) {
            Some("from") | Some("join") => {
                in_from = true;
                out.push(t.clone());
                i += 1;
                continue;
            }
            Some("on") if in_from => {
                in_from = false;
                out.push(t.clone());
                i += 1;
                continue;
            }
            Some("where" | "group" | "having" | "order" | "limit" | "offset" | "sort") => {
                in_from = false;
                out.push(t.clone());
                i += 1;
                continue;
            }
            _ => {}
        }
        if in_from {
            out.push(t.clone());
            i += 1;
            continue;
        }
        if let Token::Fragment(f) = t {
            out.push(Token::Word(crate::fragment::compile(f, aliases, tmd)?));
            i += 1;
            continue;
        }
        let Some(w) = word(Some(t)) else {
            out.push(t.clone());
            i += 1;
            continue;
        };

        let previous_comparison = out.last().is_some_and(|p: &Token| {
            !matches!(p, Token::Literal(_))
                && matches!(
                    p.text(),
                    "==" | "!="
                        | "<"
                        | "<="
                        | ">"
                        | ">="
                        | "contains"
                        | "within"
                        | "starts"
                        | "ends"
                        | "in"
                        | "between"
                )
        });

        if w == "this" {
            if previous_comparison {
                out.push(t.clone());
            } else {
                return Err(format!(
                    "unknown field: this; use the source alias {}",
                    aliases[0]
                ));
            }
            i += 1;
            continue;
        }

        // Dotted alias syntax is replaced by function calls.
        if let Some((prefix, rest)) = w.split_once('.') {
            if aliases.iter().any(|a| a == prefix) {
                return Err(format!("use {rest}({prefix}) instead of {w}"));
            }
        }
        if w.starts_with('$') {
            return Err(format!("unknown field: {w}"));
        }

        let call = tokens.get(i + 1).is_some_and(|n| n.is("(")) && r.is_function(w);
        if call {
            // A predicate followed by a parenthesized condition is an implicit AND:
            // `header ( level == 2 or level == 3 )`.
            let mut j = i;
            match r.expression(tokens, &mut j) {
                Ok(v) => {
                    out.push(Token::Word(v));
                    i = j;
                    continue;
                }
                Err(e) => {
                    if query::is_predicate(w, tmd) && !previous_comparison {
                        out.push(t.clone());
                        i += 1;
                        continue;
                    }
                    return Err(e);
                }
            }
        }

        if r.alias_slot(w).is_none()
            && (is_computed_function(w)
                || ((matches!(w, "len" | "count") && r.starts_value(tokens.get(i + 1)))
                    || (query::public_field(w, tmd)
                        && word(tokens.get(i + 1)).is_some_and(|a| r.alias_slot(a).is_some()))))
        {
            let v = r.expression(tokens, &mut i)?;
            out.push(Token::Word(v));
            continue;
        }

        if r.alias_slot(w).is_some() {
            out.push(Token::Word(r.node(w)));
        } else if matches!(w, "rank" | "dense_rank") {
            out.push(Token::Word(encode(&Computed::Rank {
                target: None,
                dense: w == "dense_rank",
            })));
        } else if w == "ellipsis" {
            return Err("ellipsis requires a length: ellipsis(10)".into());
        } else {
            out.push(t.clone());
        }
        i += 1;
    }
    Ok(out)
}

/// Rewrite a single expression embedded in a fragment.
pub fn rewrite_expression(tokens: &[Token], aliases: &[String], tmd: bool) -> Result<Vec<Token>> {
    if tokens.len() == 1 {
        if let Token::Literal(_) = &tokens[0] {
            return Ok(tokens.to_vec());
        }
    }
    let r = Rewriter { aliases, tmd };
    let value = r.sub(tokens)?;
    Ok(vec![Token::Word(value)])
}

/// Shorten text to at most `limit` Unicode characters, including the ellipsis.
pub fn shorten(text: &str, limit: usize) -> String {
    if text.chars().count() <= limit {
        return text.to_string();
    }
    if limit == 0 {
        return String::new();
    }
    let mut out: String = text.chars().take(limit - 1).collect();
    out.push('…');
    out
}
