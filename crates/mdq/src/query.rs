// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use crate::ast::{Ast, Node};
use crate::expr::{self, Computed, NODE};
use std::cmp::Ordering;
use std::collections::HashMap;
use tmd_core::{LocalNow, TaskState};

pub type Result<T> = std::result::Result<T, String>;

#[derive(Debug, Clone, PartialEq)]
pub enum Value {
    Null,
    Bool(bool),
    Num(i64),
    Str(String),
    Date(i64),
    List(Vec<String>),
}

impl Value {
    pub fn display(&self) -> String {
        match self {
            Value::Null => String::new(),
            Value::Bool(b) => b.to_string(),
            Value::Num(n) => n.to_string(),
            Value::Str(s) => s.clone(),
            Value::Date(d) => format_day(*d),
            Value::List(v) => v.join(", "),
        }
    }
    pub fn json(&self) -> serde_json::Value {
        match self {
            Value::Null => serde_json::Value::Null,
            Value::Bool(b) => (*b).into(),
            Value::Num(n) => (*n).into(),
            Value::Str(s) => s.clone().into(),
            Value::Date(d) => format_day(*d).into(),
            Value::List(v) => v.clone().into(),
        }
    }
}

pub fn days_from_civil(year: i64, month: i64, day: i64) -> i64 {
    let y = year - i64::from(month <= 2);
    let era = if y >= 0 { y } else { y - 399 } / 400;
    let yoe = y - era * 400;
    let doy = (153 * (month + if month > 2 { -3 } else { 9 }) + 2) / 5 + day - 1;
    let doe = yoe * 365 + yoe / 4 - yoe / 100 + doy;
    era * 146097 + doe - 719468
}

pub fn civil_from_days(days: i64) -> (i64, i64, i64) {
    let z = days + 719468;
    let era = if z >= 0 { z } else { z - 146096 } / 146097;
    let doe = z - era * 146097;
    let yoe = (doe - doe / 1460 + doe / 36524 - doe / 146096) / 365;
    let y = yoe + era * 400;
    let doy = doe - (365 * yoe + yoe / 4 - yoe / 100);
    let mp = (5 * doy + 2) / 153;
    let d = doy - (153 * mp + 2) / 5 + 1;
    let m = mp + if mp < 10 { 3 } else { -9 };
    (y + i64::from(m <= 2), m, d)
}

pub fn format_day(day: i64) -> String {
    let (y, m, d) = civil_from_days(day);
    format!("{y:04}-{m:02}-{d:02}")
}

pub fn today() -> i64 {
    let n = LocalNow::current();
    days_from_civil(n.year as i64, n.month as i64, n.day as i64)
}

pub fn parse_day(s: &str) -> Option<i64> {
    let d = s.get(..10)?;
    let b = d.as_bytes();
    if b[4] != b'-' || b[7] != b'-' {
        return None;
    }
    if s.len() > 10 && !matches!(s.as_bytes()[10], b' ' | b'T') {
        return None;
    }
    let y: i64 = d[..4].parse().ok()?;
    let m: i64 = d[5..7].parse().ok()?;
    let day: i64 = d[8..10].parse().ok()?;
    if !(1..=12).contains(&m) || !(1..=31).contains(&day) {
        return None;
    }
    let n = days_from_civil(y, m, day);
    (civil_from_days(n) == (y, m, day)).then_some(n)
}

fn resolve_date(s: &str, now: i64) -> Option<i64> {
    parse_day(s).or_else(|| {
        let first = s.split_whitespace().next()?;
        (first.len() == 5 && first.as_bytes()[2] == b':').then_some(now)
    })
}

#[derive(Debug, Clone, PartialEq)]
pub enum Token {
    Word(String),
    Literal(String),
    Sym(String),
    Fragment(String),
    Subquery(String),
}

impl Token {
    pub fn is(&self, s: &str) -> bool {
        match self {
            Token::Word(w) | Token::Sym(w) => w == s,
            Token::Literal(_) | Token::Fragment(_) | Token::Subquery(_) => false,
        }
    }
    pub fn text(&self) -> &str {
        match self {
            Token::Word(w)
            | Token::Sym(w)
            | Token::Literal(w)
            | Token::Fragment(w)
            | Token::Subquery(w) => w,
        }
    }
}

/// Tokenize command-line arguments while preserving literal contents.
pub fn tokenize(args: &[String]) -> Result<Vec<Token>> {
    let mut out = Vec::new();
    for arg in args {
        let mut i = 0;
        while i < arg.len() {
            let rest = &arg[i..];
            let c = rest.chars().next().unwrap();
            if c.is_whitespace() {
                i += c.len_utf8();
                continue;
            }
            if c == '{' {
                let end = crate::fragment::end(arg, i)
                    .ok_or_else(|| format!("unterminated fragment: {arg}"))?;
                out.push(Token::Fragment(arg[i..end].to_string()));
                i = end;
                continue;
            }
            if c == '\'' {
                let mut value = String::new();
                let mut closed = false;
                let mut chars = rest[1..].char_indices().peekable();
                while let Some((j, ch)) = chars.next() {
                    if ch == '\'' {
                        if chars.peek().is_some_and(|&(_, n)| n == '\'') {
                            chars.next();
                            value.push('\'');
                        } else {
                            i += 1 + j + 1;
                            closed = true;
                            break;
                        }
                    } else {
                        value.push(ch);
                    }
                }
                if !closed {
                    return Err(format!("unterminated literal: {arg}"));
                }
                out.push(Token::Literal(value));
                continue;
            }
            let mut matched = false;
            for op in ["==", "!=", "<=", ">=", "<", ">", "(", ")", ",", "*"] {
                if rest.starts_with(op) {
                    out.push(Token::Sym(op.to_string()));
                    i += op.len();
                    matched = true;
                    break;
                }
            }
            if matched {
                continue;
            }
            let start = i;
            i += c.len_utf8();
            while i < arg.len() {
                let ch = arg[i..].chars().next().unwrap();
                if ch.is_whitespace()
                    || matches!(ch, '=' | '<' | '>' | '(' | ')' | ',' | '*' | '\'' | '{')
                    || arg[i..].starts_with("!=")
                {
                    break;
                }
                i += ch.len_utf8();
            }
            out.push(Token::Word(arg[start..i].to_string()));
        }
    }
    Ok(out)
}

#[derive(Debug, Clone, PartialEq)]
pub enum Operand {
    Field(String),
    Literal(Value),
    Word(String),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Cond {
    Test(String),
    Tag(String),
    Assignee(String),
    Id(String),
    Compare(String, String, Operand),
    Subquery(String, Vec<String>),
    And(Box<Cond>, Box<Cond>),
    Or(Box<Cond>, Box<Cond>),
    Not(Box<Cond>),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Projection {
    Full,
    Fields(Vec<Field>),
}

#[derive(Debug, Clone, PartialEq)]
pub enum Field {
    RowNum,
    Literal(String),
    Node(String),
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum JoinKind {
    Inner,
    Left,
    Right,
    Full,
}

#[derive(Debug, Clone)]
pub struct Source {
    pub names: Vec<String>,
    pub alias: Option<String>,
    pub join: JoinKind,
    pub on: Option<Cond>,
}

#[derive(Debug, Clone)]
pub struct Query {
    pub action: String,
    pub action_args: Vec<String>,
    pub projection: Projection,
    pub sources: Vec<Source>,
    pub explicit_from: bool,
    pub condition: Option<Cond>,
    pub sort: Vec<(String, bool)>,
    pub limit: Option<usize>,
    pub offset: usize,
    pub distinct: bool,
    pub group: Vec<String>,
    pub having: Option<Cond>,
    pub tmd: bool,
    pub into: Option<String>,
    /// Compiled assignments or text for editing actions that use fragments.
    pub updates: Vec<(String, String)>,
}

pub const PREDICATES: &[&str] = &[
    "header",
    "list",
    "numbers",
    "bullets",
    "item",
    "ordered",
    "tasks",
    "table",
    "paragraph",
    "quote",
    "code",
    "italic",
    "bold",
    "underline",
    "strike",
    "link",
    "image",
    "rule",
];

const MD_FIELDS: &[&str] = &[
    "type",
    "count",
    "text",
    "len",
    "innersrc",
    "outersrc",
    "level",
    "header_level",
    "index",
    "h1_index",
    "h2_index",
    "h3_index",
    "h4_index",
    "h5_index",
    "h6_index",
    "file",
    "line",
    "url",
    "parent",
    "section",
];

pub const TMD_FIELDS: &[&str] = &[
    "title",
    "state",
    "id",
    "priority",
    "tags",
    "assignee",
    "private",
    "created",
    "started",
    "scheduled",
    "due",
    "deadline",
    "completion",
    "cancelled",
    "repeat",
    "outline",
];

fn clause(t: &Token) -> bool {
    [
        "from", "where", "group", "having", "order", "limit", "offset", "sort",
    ]
    .iter()
    .any(|c| t.is(c))
}

fn join_start(tokens: &[Token], i: usize) -> bool {
    let Some(t) = tokens.get(i) else { return false };
    if t.is("join") {
        return true;
    }
    (t.is("left") || t.is("right") || t.is("full"))
        && tokens.get(i + 1).is_some_and(|n| n.is("join"))
}

fn identifier(s: &str) -> bool {
    let mut c = s.chars();
    c.next().is_some_and(|x| x.is_alphabetic() || x == '_')
        && c.all(|x| x.is_alphanumeric() || x == '_')
}

struct Parser<'a> {
    t: &'a [Token],
    i: usize,
    aliases: Vec<Option<String>>,
    tmd: bool,
    now: i64,
}

impl<'a> Parser<'a> {
    fn peek(&self) -> Option<&Token> {
        self.t.get(self.i)
    }
    fn at(&self, s: &str) -> bool {
        self.peek().is_some_and(|t| t.is(s))
    }
    fn eat(&mut self, s: &str) -> bool {
        if self.at(s) {
            self.i += 1;
            true
        } else {
            false
        }
    }

    fn field(&self, name: &str) -> Result<()> {
        if let Some(parts) = expr::fragment_exprs(name) {
            for p in parts {
                self.field(&p)?;
            }
            return Ok(());
        }
        if expr::decode(name).is_some() {
            return match expr::target(name) {
                Some(t) => self.field(&t),
                None => Ok(()),
            };
        }
        let mut base = name;
        if let Some((alias, rest)) = name.split_once('.') {
            if alias != "meta" || self.aliases.iter().any(|a| a.as_deref() == Some(alias)) {
                if !self.aliases.iter().any(|a| a.as_deref() == Some(alias)) {
                    return Err(format!("unknown alias in field: {name}"));
                }
                base = rest;
            }
        }
        if name == base && expr::decode(name).is_some() {
            return Ok(());
        }
        if base == NODE || MD_FIELDS.contains(&base) || PREDICATES.contains(&base) {
            return Ok(());
        }
        if self.tmd
            && (TMD_FIELDS.contains(&base)
                || matches!(base, "open" | "done" | "closed" | "overdue")
                || base.strip_prefix("meta.").is_some_and(|k| !k.is_empty()))
        {
            return Ok(());
        }
        Err(format!("unknown field: {name}"))
    }

    fn ends(&self) -> bool {
        match self.peek() {
            None => true,
            Some(t) => t.is(")") || clause(t),
        }
    }

    fn or(&mut self) -> Result<Cond> {
        let mut left = self.and()?;
        while self.eat("or") {
            let right = self.and()?;
            left = Cond::Or(Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn and(&mut self) -> Result<Cond> {
        let mut left = self.not()?;
        loop {
            if self.eat("and") {
                let right = self.not()?;
                left = Cond::And(Box::new(left), Box::new(right));
                continue;
            }
            if self.ends() || self.at("or") {
                break;
            }
            let right = self.not()?;
            left = Cond::And(Box::new(left), Box::new(right));
        }
        Ok(left)
    }

    fn not(&mut self) -> Result<Cond> {
        if self.eat("not") {
            return Ok(Cond::Not(Box::new(self.not()?)));
        }
        if self.eat("(") {
            let c = self.or()?;
            if !self.eat(")") {
                return Err("missing closing parenthesis".into());
            }
            return Ok(c);
        }
        let tok = self
            .peek()
            .cloned()
            .ok_or_else(|| "expected a condition".to_string())?;
        self.i += 1;
        let Token::Word(w) = tok else {
            return Err(format!("expected a condition, found {}", tok.text()));
        };
        if let Some(v) = w.strip_prefix('#').or_else(|| w.strip_prefix('%')) {
            if v.is_empty() {
                return Err("empty tag".into());
            }
            return Ok(Cond::Tag(v.into()));
        }
        if let Some(v) = w.strip_prefix('@') {
            if v.is_empty() {
                return Err("empty assignee".into());
            }
            return Ok(Cond::Assignee(v.into()));
        }
        if let Some(v) = w.strip_prefix('^') {
            if v.is_empty() {
                return Err("empty task identifier".into());
            }
            return Ok(Cond::Id(v.into()));
        }
        self.field(&w)?;
        // field not in a, b
        if self.at("not")
            && self
                .t
                .get(self.i + 1)
                .is_some_and(|t| t.is("in") || t.is("between"))
        {
            self.i += 1;
            let inner = self.compound_condition(&w)?;
            return Ok(Cond::Not(Box::new(inner)));
        }
        if self.at("in") || self.at("between") || self.at("is") {
            return self.compound_condition(&w);
        }
        let op = self
            .peek()
            .map(|t| t.text().to_string())
            .unwrap_or_default();
        let is_op = self.peek().is_some_and(|t| !matches!(t, Token::Literal(_)))
            && matches!(
                op.as_str(),
                "==" | "!=" | "<" | "<=" | ">" | ">=" | "contains" | "within" | "starts" | "ends"
            );
        if !is_op {
            if !self.boolean(&w) {
                return Err(format!("{} requires a comparison", w));
            }
            return Ok(Cond::Test(w));
        }
        self.i += 1;
        self.comparison(w, op)
    }

    fn compound_condition(&mut self, w: &str) -> Result<Cond> {
        if self.eat("is") {
            let negated = self.eat("not");
            if !self.eat("null") {
                return Err(format!("expected null after {w} is"));
            }
            return Ok(Cond::Compare(
                w.into(),
                if negated { "!=" } else { "==" }.into(),
                Operand::Literal(Value::Null),
            ));
        }
        if self.eat("between") {
            let low = self.comparison(w.into(), ">=".into())?;
            if !self.eat("and") {
                return Err(format!("expected and in {w} between low and high"));
            }
            let high = self.comparison(w.into(), "<=".into())?;
            return Ok(Cond::And(Box::new(low), Box::new(high)));
        }
        if !self.eat("in") {
            return Err("expected in or between".into());
        }
        if let Some(Token::Subquery(source)) = self.peek().cloned() {
            self.i += 1;
            let args: Vec<String> =
                serde_json::from_str(&source).map_err(|e| format!("invalid subquery: {e}"))?;
            let sub = parse(&args, self.tmd)?;
            if sub.into.is_some() {
                return Err("a subquery cannot write into a document".into());
            }
            if let Projection::Fields(fields) = &sub.projection {
                let count = fields
                    .iter()
                    .filter(|f| !matches!(f, Field::RowNum))
                    .count();
                if count != 1 {
                    return Err("a subquery must select exactly one field".into());
                }
            } else if sub.sources.len() != 1 {
                return Err("a subquery must select exactly one field".into());
            }
            return Ok(Cond::Subquery(w.into(), args));
        }
        let grouped = self.eat("(");
        let mut result = self.comparison(w.into(), "==".into())?;
        while self.eat(",") {
            let next = self.comparison(w.into(), "==".into())?;
            result = Cond::Or(Box::new(result), Box::new(next));
        }
        if grouped && !self.eat(")") {
            return Err("missing closing parenthesis after in".into());
        }
        Ok(result)
    }

    fn comparison(&mut self, w: String, op: String) -> Result<Cond> {
        let rhs = self
            .peek()
            .cloned()
            .ok_or_else(|| format!("missing value after {w} {op}"))?;
        self.i += 1;
        let operand = match rhs {
            Token::Literal(s) => Operand::Literal(Value::Str(s)),
            Token::Word(v) => {
                if op == "within" {
                    let n = v
                        .strip_suffix('d')
                        .and_then(|n| n.parse::<i64>().ok())
                        .filter(|n| (0..=36500).contains(n))
                        .ok_or_else(|| format!("invalid duration: {v} (use a value such as 3d)"))?;
                    Operand::Literal(Value::Num(n))
                } else if v == "null" {
                    Operand::Literal(Value::Null)
                } else if v == "true" || v == "false" {
                    Operand::Literal(Value::Bool(v == "true"))
                } else if let Ok(n) = v.parse::<i64>() {
                    Operand::Literal(Value::Num(n))
                } else if let Some(d) = parse_day(&v) {
                    Operand::Literal(Value::Date(d))
                } else if v == "today" {
                    Operand::Literal(Value::Date(self.now))
                } else if v == "tomorrow" {
                    Operand::Literal(Value::Date(self.now + 1))
                } else if v == "yesterday" {
                    Operand::Literal(Value::Date(self.now - 1))
                } else if self.field(&v).is_ok() && !is_state_value(&w, &v) {
                    Operand::Field(v)
                } else {
                    if v.contains('.')
                        && self.aliases.iter().any(|a| {
                            a.as_deref()
                                .is_some_and(|a| v.starts_with(&format!("{a}.")))
                        })
                    {
                        self.field(&v)?;
                    }
                    Operand::Word(v)
                }
            }
            Token::Sym(s) | Token::Fragment(s) | Token::Subquery(s) => {
                return Err(format!("unexpected {s} after {w} {op}"))
            }
        };
        let base = base_name(&w);
        if op == "within" && !is_date_field(base) {
            return Err(format!("within requires a date field, found {w}"));
        }
        if matches!(op.as_str(), "<" | "<=" | ">" | ">=")
            && !(is_date_field(base) || is_numeric_field(base))
        {
            return Err(format!("{w} does not support ordered comparison"));
        }
        if let Operand::Literal(v) = &operand {
            check_type(&w, &op, v)?;
        }
        Ok(Cond::Compare(w, op, operand))
    }

    fn boolean(&self, w: &str) -> bool {
        let b = base_name(w);
        PREDICATES.contains(&b)
            || (self.tmd
                && matches!(
                    b,
                    "private" | "open" | "done" | "closed" | "cancelled" | "overdue"
                ))
    }

    fn condition(&mut self) -> Result<Cond> {
        if self.peek().is_none() || self.peek().is_some_and(clause) {
            return Err("expected a condition".into());
        }
        self.or()
    }
}

pub(crate) fn is_predicate(w: &str, tmd: bool) -> bool {
    PREDICATES.contains(&w)
        || (tmd
            && matches!(
                w,
                "private" | "open" | "done" | "closed" | "cancelled" | "overdue"
            ))
}

pub(crate) fn public_field(w: &str, tmd: bool) -> bool {
    MD_FIELDS.contains(&w)
        || is_predicate(w, tmd)
        || (w.len() == 8
            && w.starts_with('h')
            && w.ends_with("_index")
            && matches!(w.as_bytes()[1], b'1'..=b'6'))
        || (tmd
            && (TMD_FIELDS.contains(&w) || w.strip_prefix("meta.").is_some_and(|k| !k.is_empty())))
}

fn base_name(w: &str) -> &str {
    if let Some(c) = expr::decode(w) {
        return match c {
            Computed::Ellipsis { .. } | Computed::Fragment { .. } => "$ellipsis",
            Computed::Rank { .. } => "$rank",
            Computed::Len { .. } => "len",
            Computed::Transform { op, target, .. } => {
                if op == "default" {
                    static_base(&target)
                } else {
                    "$ellipsis"
                }
            }
            Computed::Aggregate { op, target } => match op.as_str() {
                "total" | "sum" => "len",
                "min" | "max" => target.as_deref().map(static_base).unwrap_or("$ellipsis"),
                _ => "$ellipsis",
            },
        };
    }
    if w.starts_with("meta.") {
        return w;
    }
    match w.split_once('.') {
        Some((_, rest)) => rest,
        None => w,
    }
}

fn static_base(w: &str) -> &'static str {
    let b = base_name(w);
    const KNOWN: &[&str] = &[
        "$ellipsis",
        "$rank",
        "text",
        "title",
        "file",
        "url",
        "parent",
        "section",
    ];
    MD_FIELDS
        .iter()
        .chain(TMD_FIELDS.iter())
        .chain(PREDICATES.iter())
        .chain(KNOWN.iter())
        .copied()
        .find(|k| *k == b)
        .unwrap_or_else(|| {
            if b.len() == 8 && b.starts_with('h') && b.ends_with("_index") {
                "len"
            } else {
                "$ellipsis"
            }
        })
}

pub fn is_date_field(b: &str) -> bool {
    matches!(
        b,
        "created" | "started" | "scheduled" | "due" | "deadline" | "completion" | "cancelled"
    )
}

fn is_numeric_field(b: &str) -> bool {
    matches!(
        b,
        "len" | "count" | "$rank" | "level" | "header_level" | "index" | "line" | "priority"
    ) || (b.len() == 8 && b.starts_with('h') && b.ends_with("_index"))
}

fn is_state_value(field: &str, value: &str) -> bool {
    base_name(field) == "state" && matches!(value, "open" | "done" | "closed" | "cancelled")
}

fn check_type(field: &str, op: &str, v: &Value) -> Result<()> {
    if matches!(v, Value::Null) || op == "within" {
        return Ok(());
    }
    let b = base_name(field);
    let ok = if is_date_field(b) {
        matches!(v, Value::Date(_))
    } else if is_numeric_field(b) {
        matches!(v, Value::Num(_))
    } else if b == "private" || PREDICATES.contains(&b) || b == "overdue" {
        matches!(v, Value::Bool(_))
    } else {
        matches!(v, Value::Str(_))
    };
    if ok {
        Ok(())
    } else {
        Err(format!("incompatible value for {field}: {}", v.display()))
    }
}

fn token_argument(t: &Token) -> String {
    match t {
        Token::Literal(s) => format!("'{}'", s.replace('\'', "''")),
        _ => t.text().to_string(),
    }
}

/// Remove parenthesized subqueries used by `in`, retaining their arguments.
fn extract_subqueries(tokens: Vec<Token>) -> Result<Vec<Token>> {
    let mut out: Vec<Token> = Vec::new();
    let mut i = 0;
    while i < tokens.len() {
        let starts = tokens[i].is("(")
            && out
                .last()
                .is_some_and(|p| matches!(p, Token::Word(w) if w == "in"))
            && tokens
                .get(i + 1)
                .is_some_and(|n| matches!(n, Token::Word(w) if w == "select" || w == "echo"));
        if !starts {
            out.push(tokens[i].clone());
            i += 1;
            continue;
        }
        let begin = i + 1;
        let mut depth = 1;
        i += 1;
        while i < tokens.len() {
            if tokens[i].is("(") {
                depth += 1;
            } else if tokens[i].is(")") {
                depth -= 1;
                if depth == 0 {
                    break;
                }
            }
            i += 1;
        }
        if depth != 0 {
            return Err("missing closing parenthesis after subquery".into());
        }
        let args: Vec<String> = tokens[begin..i].iter().map(token_argument).collect();
        out.push(Token::Subquery(serde_json::to_string(&args).unwrap()));
        i += 1;
    }
    Ok(out)
}

/// Split off the action arguments before tokenizing the query clauses.
/// Action arguments retain their original shell argument boundaries.
pub fn parse(args: &[String], tmd: bool) -> Result<Query> {
    let action = args
        .first()
        .ok_or_else(|| "missing action".to_string())?
        .clone();
    let mut q = Query {
        action: action.clone(),
        action_args: Vec::new(),
        projection: Projection::Full,
        sources: vec![Source {
            names: vec!["search_dirs".into()],
            alias: None,
            join: JoinKind::Inner,
            on: None,
        }],
        explicit_from: false,
        condition: None,
        sort: Vec::new(),
        limit: None,
        offset: 0,
        distinct: false,
        group: Vec::new(),
        having: None,
        tmd,
        into: None,
        updates: Vec::new(),
    };

    let fragment_action = matches!(
        action.as_str(),
        "select"
            | "echo"
            | "update"
            | "set"
            | "rename"
            | "note"
            | "add"
            | "copy"
            | "move"
            | "archive"
    );
    let merged;
    let args = if fragment_action {
        merged = crate::fragment::merge(args);
        merged.as_slice()
    } else {
        args
    };
    let mut start = 1;
    if action != "select" {
        while start < args.len()
            && !matches!(
                args[start].as_str(),
                "from" | "where" | "group" | "having" | "order" | "limit" | "offset" | "sort"
            )
            && !(args[start] == "into"
                && matches!(action.as_str(), "echo" | "copy" | "move" | "archive"))
        {
            q.action_args.push(args[start].clone());
            start += 1;
        }
    }
    let tokens = tokenize(&args[start..])?;
    let tokens = extract_subqueries(tokens)?;
    let tokens = crate::locate::rewrite(tokens)?;
    let mut into = None;
    let tokens = {
        let mut rest = Vec::new();
        let mut i = 0;
        while i < tokens.len() {
            if matches!(&tokens[i], Token::Word(w) if w == "into") {
                if !matches!(
                    action.as_str(),
                    "select" | "echo" | "copy" | "move" | "archive"
                ) {
                    return Err(format!("{action} does not support into"));
                }
                if into.is_some() {
                    return Err("duplicate into clause".into());
                }
                if rest.iter().any(clause) {
                    return Err("into must appear before from and where".into());
                }
                let dest = tokens
                    .get(i + 1)
                    .ok_or_else(|| "into requires a destination".to_string())?;
                match dest {
                    Token::Word(w) | Token::Literal(w)
                        if !w.is_empty() && !clause(dest) && w != "search_dirs" =>
                    {
                        if w.starts_with('#') || w.starts_with('%') {
                            return Err(
                                "into requires a document path or locate(...); use locate(#tag)"
                                    .into(),
                            );
                        }
                        into = Some(w.clone());
                    }
                    _ => return Err(format!("invalid into destination: {}", dest.text())),
                }
                i += 2;
                continue;
            }
            rest.push(tokens[i].clone());
            i += 1;
        }
        rest
    };
    q.into = into;
    if tokens.iter().any(|t| t.is("sort")) {
        return Err("use order by to order query results".into());
    }
    let default_aliases = expr::scan_aliases(&tokens);
    for a in &default_aliases {
        if public_field(a, tmd)
            || expr::is_computed_function(a)
            || matches!(
                a.as_str(),
                "this" | "distinct" | "order" | "group" | "having" | "offset"
            )
        {
            return Err(format!("alias conflicts with a field or function: {a}"));
        }
    }
    let tokens = expr::rewrite(&tokens, &default_aliases, tmd)?;
    let mut p = Parser {
        t: &tokens,
        i: 0,
        aliases: default_aliases.iter().take(1).cloned().map(Some).collect(),
        tmd,
        now: today(),
    };

    let mut projection_tokens: Vec<Token> = Vec::new();
    if action == "select" {
        while p.i < tokens.len() && !clause(&tokens[p.i]) {
            projection_tokens.push(tokens[p.i].clone());
            p.i += 1;
        }
        if projection_tokens.first().is_some_and(|t| t.is("distinct")) {
            q.distinct = true;
            projection_tokens.remove(0);
        }
        if projection_tokens.is_empty() {
            return Err("select requires at least one field".into());
        }
    }

    if p.eat("from") {
        q.explicit_from = true;
        q.sources.clear();
        loop {
            let mut names = Vec::new();
            loop {
                let t = p
                    .peek()
                    .cloned()
                    .ok_or_else(|| "from requires a source".to_string())?;
                match t {
                    Token::Word(w) | Token::Literal(w) => {
                        if matches!(
                            w.as_str(),
                            "where"
                                | "group"
                                | "having"
                                | "order"
                                | "limit"
                                | "offset"
                                | "join"
                                | "on"
                                | "from"
                        ) && !matches!(tokens[p.i], Token::Literal(_))
                        {
                            return Err(format!("from requires a source, found {w}"));
                        }
                        if w == "#" {
                            return Err("empty tag source".into());
                        }
                        names.push(w);
                    }
                    Token::Sym(s) | Token::Fragment(s) | Token::Subquery(s) => {
                        return Err(format!("expected a source, found {s}"))
                    }
                }
                p.i += 1;
                if !p.eat(",") {
                    break;
                }
            }
            let mut alias = None;
            if let Some(Token::Word(w)) = p.peek() {
                if !clause(&tokens[p.i]) && !join_start(&tokens, p.i) && w != "on" {
                    if !identifier(w) {
                        return Err(format!("invalid alias: {w}"));
                    }
                    alias = Some(w.clone());
                    p.i += 1;
                }
            }
            if let Some(a) = &alias {
                if q.sources.iter().any(|s| s.alias.as_ref() == Some(a)) {
                    return Err(format!("duplicate alias: {a}"));
                }
            }
            let (join, mut on) = if q.sources.is_empty() {
                (JoinKind::Inner, None)
            } else {
                unreachable!()
            };
            let _ = &mut on;
            q.sources.push(Source {
                names,
                alias,
                join,
                on,
            });
            break;
        }

        while join_start(&tokens, p.i) {
            let join = if p.eat("left") {
                JoinKind::Left
            } else if p.eat("right") {
                JoinKind::Right
            } else if p.eat("full") {
                JoinKind::Full
            } else {
                JoinKind::Inner
            };
            if !p.eat("join") {
                return Err("expected join".into());
            }
            let mut names = Vec::new();
            loop {
                let t = p
                    .peek()
                    .cloned()
                    .ok_or_else(|| "join requires a source".to_string())?;
                match t {
                    Token::Word(w) | Token::Literal(w) => names.push(w),
                    Token::Sym(s) | Token::Fragment(s) | Token::Subquery(s) => {
                        return Err(format!("expected a join source, found {s}"))
                    }
                }
                p.i += 1;
                if !p.eat(",") {
                    break;
                }
            }
            let mut alias = None;
            if let Some(Token::Word(w)) = p.peek() {
                if !clause(&tokens[p.i]) && !join_start(&tokens, p.i) && w != "on" {
                    if !identifier(w) {
                        return Err(format!("invalid alias: {w}"));
                    }
                    alias = Some(w.clone());
                    p.i += 1;
                }
            }
            if let Some(a) = &alias {
                if q.sources.iter().any(|s| s.alias.as_ref() == Some(a)) {
                    return Err(format!("duplicate alias: {a}"));
                }
            }
            q.sources.push(Source {
                names,
                alias,
                join,
                on: None,
            });
            if p.eat("on") {
                p.aliases = default_aliases
                    .iter()
                    .take(q.sources.len())
                    .cloned()
                    .map(Some)
                    .collect();
                // Parse the join condition up to the next join.
                let begin = p.i;
                let mut depth = 0;
                let mut end = begin;
                while end < tokens.len() {
                    if tokens[end].is("(") {
                        depth += 1;
                    } else if tokens[end].is(")") {
                        depth -= 1;
                    }
                    if depth == 0 && (clause(&tokens[end]) || join_start(&tokens, end)) {
                        break;
                    }
                    end += 1;
                }
                let mut sub = Parser {
                    t: &tokens[begin..end],
                    i: 0,
                    aliases: p.aliases.clone(),
                    tmd,
                    now: p.now,
                };
                let c = sub.condition()?;
                if sub.i != sub.t.len() {
                    return Err(format!("unexpected {}", sub.t[sub.i].text()));
                }
                q.sources.last_mut().unwrap().on = Some(c);
                p.i = end;
            }
        }
    }
    for (s, a) in q.sources.iter_mut().zip(&default_aliases) {
        s.alias = Some(a.clone());
    }
    p.aliases = q.sources.iter().map(|s| s.alias.clone()).collect();

    if action == "select" {
        if projection_tokens.len() == 1 && projection_tokens[0].is("*") {
            q.projection = Projection::Full;
        } else {
            let mut fields = Vec::new();
            for (k, part) in projection_tokens.split(|t| t.is(",")).enumerate() {
                if part.len() != 1 {
                    return Err("select fields must be separated by commas".into());
                }
                match &part[0] {
                    Token::Literal(s) => fields.push(Field::Literal(s.clone())),
                    Token::Word(w) if w == "ROWNUM" => {
                        if k != 0 {
                            return Err("ROWNUM must be the first selected field".into());
                        }
                        fields.push(Field::RowNum);
                    }
                    Token::Word(w) => {
                        p.field(w)?;
                        fields.push(Field::Node(w.clone()));
                    }
                    Token::Sym(s) | Token::Fragment(s) | Token::Subquery(s) => {
                        return Err(format!("unexpected {s} in select"))
                    }
                }
            }
            q.projection = Projection::Fields(fields);
        }
    }

    if p.eat("where") {
        q.condition = Some(p.condition()?);
    }
    if p.eat("group") {
        if action != "select" {
            return Err("group by requires select".into());
        }
        if !p.eat("by") {
            return Err("expected group by".into());
        }
        loop {
            let Some(Token::Word(w)) = p.peek().cloned() else {
                return Err("group by requires a field".into());
            };
            p.field(&w)?;
            if expr::contains_aggregate(&w) || expr::is_rank(&w) {
                return Err("group by cannot use an aggregate or rank".into());
            }
            q.group.push(w);
            p.i += 1;
            if !p.eat(",") {
                break;
            }
        }
    }
    if p.eat("having") {
        if q.group.is_empty() {
            return Err("having requires group by".into());
        }
        q.having = Some(p.condition()?);
    }
    if p.eat("order") {
        if !p.eat("by") {
            return Err("expected order by".into());
        }
        loop {
            let t = p
                .peek()
                .cloned()
                .ok_or_else(|| "order by requires a field".to_string())?;
            let Token::Word(w) = t else {
                return Err(format!("invalid order by field: {}", t.text()));
            };
            p.field(&w)?;
            p.i += 1;
            let desc = if p.eat("desc") {
                true
            } else {
                p.eat("asc");
                false
            };
            q.sort.push((w, desc));
            if !p.eat(",") {
                break;
            }
        }
    }
    if p.eat("limit") {
        let t = p
            .peek()
            .ok_or_else(|| "limit requires a number".to_string())?;
        q.limit = Some(
            t.text()
                .parse::<usize>()
                .map_err(|_| format!("invalid limit: {}", t.text()))?,
        );
        p.i += 1;
    }
    if p.eat("offset") {
        let t = p
            .peek()
            .ok_or_else(|| "offset requires a number".to_string())?;
        q.offset = t
            .text()
            .parse::<usize>()
            .map_err(|_| format!("invalid offset: {}", t.text()))?;
        p.i += 1;
    }
    if let Some(t) = p.peek() {
        return Err(format!("unexpected argument: {}", t.text()));
    }
    validate_grouping(&q)?;
    // `%tag` is a command-line spelling of `#tag` that does not start a shell comment.
    for source in &mut q.sources {
        for name in &mut source.names {
            if let Some(tag) = name.strip_prefix('%') {
                if tag.is_empty() {
                    return Err("empty tag source".into());
                }
                *name = format!("#{tag}");
            }
        }
    }
    if tmd && matches!(q.action.as_str(), "tag" | "untag") {
        for arg in &mut q.action_args {
            if let Some(tag) = arg.strip_prefix('%') {
                if tag.is_empty() {
                    return Err("empty tag".into());
                }
                *arg = format!("#{tag}");
            }
        }
    }
    if tmd {
        let aliases: Vec<String> = q
            .sources
            .iter()
            .map(|s| s.alias.clone().unwrap_or_else(|| "a".into()))
            .collect();
        compile_updates(&mut q, &aliases)?;
    } else if action == "update" {
        return Err("mdq is read-only; use tmdq to update documents".into());
    }
    if !tmd {
        check_md_conditions(&q)?;
    }
    Ok(q)
}

fn update_value(value: &str, aliases: &[String]) -> Result<String> {
    let value = value.trim();
    if value.starts_with('{') {
        return crate::fragment::compile(value, aliases, true);
    }
    let text = if value.len() >= 2 && value.starts_with('\'') && value.ends_with('\'') {
        value[1..value.len() - 1].replace("''", "'")
    } else {
        value.to_string()
    };
    Ok(expr::encode(&Computed::Fragment {
        source: value.to_string(),
        parts: vec![expr::Part::Text(text)],
    }))
}

/// Split update assignments on commas or whitespace outside fragments and quotes.
fn split_assignments(args: &[String]) -> Result<Vec<String>> {
    let s = args.join(" ");
    let mut parts = Vec::new();
    let mut current = String::new();
    let mut i = 0;
    let mut quoted = false;
    while i < s.len() {
        let c = s[i..].chars().next().unwrap();
        if c == '{' && !quoted {
            let e = crate::fragment::end(&s, i)
                .ok_or_else(|| format!("unterminated fragment: {}", &s[i..]))?;
            current.push_str(&s[i..e]);
            i = e;
            continue;
        }
        if c == '\'' {
            quoted = !quoted;
            current.push(c);
        } else if !quoted && (c == ',' || c.is_whitespace()) {
            if !current.trim().is_empty() {
                parts.push(std::mem::take(&mut current));
            }
        } else if !quoted && c == '=' {
            current.push(c);
        } else {
            current.push(c);
        }
        i += c.len_utf8();
    }
    if quoted {
        return Err("unterminated literal in update".into());
    }
    if !current.trim().is_empty() {
        parts.push(current);
    }
    Ok(parts)
}

fn compile_updates(q: &mut Query, aliases: &[String]) -> Result<()> {
    let action = q.action.as_str();
    if action == "update" {
        let parts = split_assignments(&q.action_args)?;
        if parts.is_empty() {
            return Err("update requires FIELD=VALUE or a fragment".into());
        }
        let mut i = 0;
        while i < parts.len() {
            let p = &parts[i];
            if p.starts_with('{') {
                q.updates.push(("title".into(), update_value(p, aliases)?));
                i += 1;
                continue;
            }
            let (field, mut value) = if let Some((f, v)) = p.split_once('=') {
                (f.to_string(), v.to_string())
            } else {
                return Err(format!("update: expected FIELD=VALUE, found {p}"));
            };
            i += 1;
            if value.is_empty() {
                if i >= parts.len() {
                    return Err(format!("update: missing value for {field}"));
                }
                value = parts[i].clone();
                i += 1;
                if let Some(rest) = value.strip_prefix('=') {
                    value = rest.to_string();
                    if value.is_empty() {
                        if i >= parts.len() {
                            return Err(format!("update: missing value for {field}"));
                        }
                        value = parts[i].clone();
                        i += 1;
                    }
                }
            }
            if field.is_empty() {
                return Err("update: missing field name".into());
            }
            if q.updates.iter().any(|(f, _)| f == &field) {
                return Err(format!("update: duplicate field {field}"));
            }
            q.updates.push((field, update_value(&value, aliases)?));
        }
        return Ok(());
    }
    match action {
        "rename" | "note" | "add" => {
            if q.action_args
                .iter()
                .any(|a| crate::fragment::is_fragment(a))
            {
                if q.action_args.len() != 1 {
                    return Err(format!(
                        "{action}: a fragment must be the only text argument"
                    ));
                }
                let field = match action {
                    "rename" => "title",
                    "note" => "$note",
                    _ => "$add",
                };
                let compiled = crate::fragment::compile(&q.action_args[0], aliases, true)?;
                q.updates.push((field.into(), compiled));
            }
        }
        "set" => {
            if q.action_args
                .iter()
                .any(|a| a.split_once('=').is_some_and(|(_, v)| v.starts_with('{')))
            {
                for a in &q.action_args {
                    let (f, v) = a
                        .split_once('=')
                        .ok_or_else(|| format!("expected FIELD=VALUE: {a}"))?;
                    q.updates
                        .push((f.trim().to_string(), update_value(v, aliases)?));
                }
            }
        }
        _ => {}
    }
    Ok(())
}

fn condition_fields<'a>(c: &'a Cond, out: &mut Vec<&'a str>) {
    match c {
        Cond::And(a, b) | Cond::Or(a, b) => {
            condition_fields(a, out);
            condition_fields(b, out);
        }
        Cond::Not(a) => condition_fields(a, out),
        Cond::Test(f) | Cond::Subquery(f, _) => out.push(f),
        Cond::Compare(f, _, rhs) => {
            out.push(f);
            if let Operand::Field(r) = rhs {
                out.push(r);
            }
        }
        _ => {}
    }
}

fn validate_grouping(q: &Query) -> Result<()> {
    let mut before = Vec::new();
    if let Some(c) = &q.condition {
        condition_fields(c, &mut before);
    }
    for s in &q.sources {
        if let Some(c) = &s.on {
            condition_fields(c, &mut before);
        }
    }
    if before.iter().any(|f| expr::contains_aggregate(f)) {
        return Err("aggregates in conditions require group by and having".into());
    }
    let mut after = Vec::new();
    if let Projection::Fields(fields) = &q.projection {
        for f in fields {
            if let Field::Node(n) = f {
                after.push(n.as_str());
            }
        }
    }
    if let Some(c) = &q.having {
        condition_fields(c, &mut after);
    }
    for (f, _) in &q.sort {
        after.push(f.as_str());
    }
    if q.group.is_empty() {
        if after.iter().any(|f| expr::contains_aggregate(f)) {
            return Err("total, sum, min, max, and collect require group by".into());
        }
        return Ok(());
    }
    if matches!(q.projection, Projection::Full) {
        return Err("group by requires selected fields".into());
    }
    fn normalized(q: &Query, f: &str) -> String {
        if expr::decode(f).is_some() {
            return f.to_string();
        }
        let (slot, base) = resolve_name(q, f);
        format!("{slot}:{base}")
    }
    fn allowed(q: &Query, f: &str) -> bool {
        if q.group.iter().any(|g| normalized(q, g) == normalized(q, f)) {
            return true;
        }
        match expr::decode(f) {
            Some(Computed::Aggregate { .. }) => true,
            Some(Computed::Fragment { .. }) => expr::fragment_exprs(f)
                .unwrap_or_default()
                .iter()
                .all(|t| allowed(q, t)),
            Some(_) => expr::target(f).is_some_and(|t| allowed(q, &t)),
            None => false,
        }
    }
    for f in after {
        if !allowed(q, f) {
            return Err(format!(
                "{} must appear in group by or be aggregated",
                display_expression(q, f)
            ));
        }
    }
    Ok(())
}

fn check_md_conditions(q: &Query) -> Result<()> {
    fn check(c: &Cond) -> Result<()> {
        match c {
            Cond::Id(_) => Err("task identifiers are only available in tmdq".into()),
            Cond::And(a, b) | Cond::Or(a, b) => {
                check(a)?;
                check(b)
            }
            Cond::Not(a) => check(a),
            _ => Ok(()),
        }
    }
    if let Some(c) = &q.condition {
        check(c)?;
    }
    for s in &q.sources {
        if let Some(c) = &s.on {
            check(c)?;
        }
    }
    Ok(())
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Hash)]
pub struct NodeRef {
    pub doc: usize,
    pub node: usize,
}

pub type Row = Vec<Option<NodeRef>>;

#[derive(Debug, Clone)]
struct SubValue {
    value: Value,
    /// Text and identifier when the subquery returns a whole node.
    node: Option<(String, Option<String>)>,
}

pub struct Engine {
    pub docs: Vec<Ast>,
    pub now: i64,
    ranks: HashMap<String, HashMap<Row, Value>>,
    groups: HashMap<Row, Vec<Row>>,
    subqueries: HashMap<String, Vec<SubValue>>,
    pub(crate) estimating: bool,
}

fn collect_subqueries(c: &Cond, out: &mut Vec<Vec<String>>) {
    match c {
        Cond::And(a, b) | Cond::Or(a, b) => {
            collect_subqueries(a, out);
            collect_subqueries(b, out);
        }
        Cond::Not(a) => collect_subqueries(a, out),
        Cond::Subquery(_, args) => {
            if !out.contains(args) {
                out.push(args.clone());
            }
        }
        _ => {}
    }
}

fn node_identity(engine: &Engine, r: NodeRef) -> (String, Option<String>) {
    let n = engine.node(r);
    match &n.task {
        Some(t) => (
            tmd_core::document::visible_text(&t.text).trim().to_string(),
            t.id.clone(),
        ),
        None => (n.text.trim().to_string(), None),
    }
}

impl Engine {
    pub fn node(&self, r: NodeRef) -> &Node {
        &self.docs[r.doc].nodes[r.node]
    }

    pub fn value(&self, q: &Query, row: &Row, name: &str) -> Value {
        if let Some(c) = expr::decode(name) {
            return match c {
                Computed::Rank { .. } => self
                    .ranks
                    .get(name)
                    .and_then(|m| m.get(row))
                    .cloned()
                    .unwrap_or(Value::Null),
                Computed::Ellipsis {
                    target,
                    limit,
                    separator,
                } => {
                    // tmdq returns tasks only, so a parent task represents
                    // the list of its direct subtasks when reducing the node.
                    if q.tmd && expr::decode(&target).is_none() {
                        let (slot, base) = resolve_name(q, &target);
                        if base == NODE {
                            if let Some(Some(r)) = row.get(slot) {
                                if self.docs[r.doc].nodes[r.node].kind == "task" {
                                    let items = self.list_items(*r);
                                    if !items.is_empty() {
                                        return Value::Str(expr::shorten(
                                            &items.join(&separator),
                                            limit,
                                        ));
                                    }
                                }
                            }
                        }
                    }
                    match self.value(q, row, &target) {
                        Value::Null => Value::Null,
                        Value::List(items) => {
                            Value::Str(expr::shorten(&items.join(&separator), limit))
                        }
                        v => Value::Str(expr::shorten(&v.display(), limit)),
                    }
                }
                Computed::Transform { op, target, arg } => {
                    let v = self.transform_input(q, row, &target, &op);
                    transform(&op, v, arg.as_deref())
                }
                Computed::Aggregate { op, target } => {
                    let Some(members) = self.groups.get(row) else {
                        return Value::Null;
                    };
                    if op == "total" {
                        return Value::Num(members.len() as i64);
                    }
                    let Some(target) = target else {
                        return Value::Null;
                    };
                    let values: Vec<Value> = members
                        .iter()
                        .map(|r| self.value(q, r, &target))
                        .filter(|v| *v != Value::Null)
                        .collect();
                    match op.as_str() {
                        "sum" => Value::Num(
                            values
                                .iter()
                                .map(|v| match v {
                                    Value::Num(n) => *n,
                                    _ => 0,
                                })
                                .fold(0i64, |a, b| a.saturating_add(b)),
                        ),
                        "min" | "max" => {
                            let mut result = Value::Null;
                            for v in values {
                                if result == Value::Null {
                                    result = v;
                                } else if let Some(o) = order_values(&v, &result) {
                                    if (op == "min" && o == Ordering::Less)
                                        || (op == "max" && o == Ordering::Greater)
                                    {
                                        result = v;
                                    }
                                }
                            }
                            result
                        }
                        "collect" => {
                            let mut out = Vec::new();
                            for v in values {
                                match v {
                                    Value::List(xs) => {
                                        for x in xs {
                                            if !out.contains(&x) {
                                                out.push(x);
                                            }
                                        }
                                    }
                                    v => {
                                        let s = v.display();
                                        if !out.contains(&s) {
                                            out.push(s);
                                        }
                                    }
                                }
                            }
                            Value::List(out)
                        }
                        _ => Value::Null,
                    }
                }
                Computed::Fragment { parts, .. } => {
                    let mut text = String::new();
                    for part in parts {
                        match part {
                            expr::Part::Text(t) => text.push_str(&t),
                            expr::Part::Expr(e) => text.push_str(&self.value(q, row, &e).display()),
                        }
                    }
                    Value::Str(text)
                }
                Computed::Len { target, count } => match self.value(q, row, &target) {
                    Value::Null => Value::Null,
                    Value::List(items) => Value::Num(items.len() as i64),
                    v if !count => Value::Num(v.display().chars().count() as i64),
                    _ => Value::Null,
                },
            };
        }
        let (slot, base) = resolve_name(q, name);
        if base == NODE {
            if let Some(Some(r)) = row.get(slot) {
                let ast = &self.docs[r.doc];
                if ast.nodes[r.node].kind == "list" {
                    return Value::List(self.list_items(*r));
                }
            }
        }
        let Some(Some(r)) = row.get(slot) else {
            return Value::Null;
        };
        self.node_value(*r, base)
    }

    fn transform_input(&self, q: &Query, row: &Row, target: &str, op: &str) -> Value {
        if q.tmd
            && matches!(op, "first" | "last" | "reverse" | "concat")
            && expr::decode(target).is_none()
        {
            let (slot, base) = resolve_name(q, target);
            if base == NODE {
                if let Some(Some(r)) = row.get(slot) {
                    if self.docs[r.doc].nodes[r.node].kind == "task" {
                        let items = self.list_items(*r);
                        if !items.is_empty() {
                            return Value::List(items);
                        }
                    }
                }
            }
        }
        self.value(q, row, target)
    }

    fn list_item_nodes(&self, r: NodeRef) -> Vec<usize> {
        let ast = &self.docs[r.doc];
        let n = &ast.nodes[r.node];
        let mut out = Vec::new();
        for i in r.node + 1..n.subtree_end {
            let c = &ast.nodes[i];
            if !matches!(c.kind, "item" | "task") {
                continue;
            }
            if n.kind == "list" {
                if c.parent == Some(r.node) {
                    out.push(i);
                }
            } else if let Some(p) = c.parent {
                if ast.nodes[p].kind == "list" && ast.nodes[p].parent == Some(r.node) {
                    out.push(i);
                }
            }
        }
        out
    }

    fn count_children(&self, r: NodeRef) -> usize {
        let ast = &self.docs[r.doc];
        let n = &ast.nodes[r.node];
        if matches!(n.kind, "list" | "item" | "task") {
            self.list_item_nodes(r).len()
        } else {
            (r.node + 1..n.subtree_end)
                .filter(|&i| ast.nodes[i].parent == Some(r.node))
                .count()
        }
    }

    fn list_items(&self, r: NodeRef) -> Vec<String> {
        let ast = &self.docs[r.doc];
        self.list_item_nodes(r)
            .into_iter()
            .map(|i| {
                let item = &ast.nodes[i];
                if let Some(t) = &item.task {
                    return tmd_core::document::visible_text(&t.text).to_string();
                }
                // Use the item's own first line, excluding nested lists.
                let source = &ast.source[item.inner_start..item.inner_end];
                let first = source.lines().next().unwrap_or("");
                let nested = (i + 1..item.subtree_end).any(|c| ast.nodes[c].kind == "list");
                if !nested {
                    return item.text.clone();
                }
                let parsed = crate::ast::parse("", first);
                if parsed.nodes.is_empty() {
                    first.trim().to_string()
                } else {
                    parsed
                        .nodes
                        .iter()
                        .enumerate()
                        .filter(|(_, n)| n.parent.is_none())
                        .map(|(_, n)| n.text.clone())
                        .collect::<Vec<_>>()
                        .join(" ")
                }
            })
            .collect()
    }

    pub fn node_value(&self, r: NodeRef, base: &str) -> Value {
        let ast = &self.docs[r.doc];
        let n = &ast.nodes[r.node];
        let opt = |v: Option<String>| v.map(Value::Str).unwrap_or(Value::Null);
        let date = |v: Option<&String>| {
            v.and_then(|s| resolve_date(s, self.now))
                .map(Value::Date)
                .unwrap_or(Value::Null)
        };
        match base {
            NODE | "text" => return Value::Str(n.text.clone()),
            "count" => return Value::Num(self.count_children(r) as i64),
            "type" => return Value::Str(n.kind.into()),
            "len" => return Value::Num(n.text.chars().count() as i64),
            "innersrc" => return Value::Str(ast.inner(r.node).into()),
            "outersrc" => return Value::Str(ast.outer(r.node).into()),
            "level" => return Value::Num(n.level as i64),
            "header_level" => return Value::Num(n.header_level as i64),
            "index" => return Value::Num(n.index as i64),
            "file" => return Value::Str(ast.file.clone()),
            "line" => return Value::Num(n.line as i64),
            "url" => return opt(n.url.clone()),
            "parent" => {
                let mut p = n.parent;
                while let Some(i) = p {
                    let parent = &ast.nodes[i];
                    if let Some(t) = &parent.task {
                        return Value::Str(tmd_core::document::visible_text(&t.text).to_string());
                    }
                    if parent.kind == "item" {
                        let source = &ast.source[parent.inner_start..parent.inner_end];
                        let first = source.lines().next().unwrap_or("").trim();
                        return Value::Str(first.to_string());
                    }
                    p = parent.parent;
                }
                return Value::Null;
            }
            "section" => {
                let mut p = if n.kind == "header" {
                    Some(r.node)
                } else {
                    n.parent
                };
                while let Some(i) = p {
                    if ast.nodes[i].kind == "header" {
                        let h = &ast.nodes[i];
                        return Value::Str(h.text.clone());
                    }
                    p = ast.nodes[i].parent;
                }
                return Value::Null;
            }
            _ => {}
        }
        if base.len() == 8 && base.starts_with('h') && base.ends_with("_index") {
            if let Ok(h) = base[1..2].parse::<usize>() {
                if (1..=6).contains(&h) {
                    return n.h_index[h - 1]
                        .map(|v| Value::Num(v as i64))
                        .unwrap_or(Value::Null);
                }
            }
        }
        if PREDICATES.contains(&base) {
            return Value::Bool(matches_predicate(n, base));
        }
        if base == "tags" {
            return Value::List(n.tags.clone());
        }
        if base == "assignee" {
            return Value::List(n.assignees.clone());
        }
        if base == "private" {
            return Value::Bool(n.private);
        }
        let Some(t) = &n.task else {
            return Value::Null;
        };
        let life = t.lifecycle.as_ref();
        match base {
            "title" => Value::Str(tmd_core::document::visible_text(&t.text).to_string()),
            "state" => Value::Str(t.state.as_str().into()),
            "id" => opt(t.id.clone()),
            "priority" => t
                .priority
                .map(|p| Value::Num(p as i64))
                .unwrap_or(Value::Null),
            "created" => date(life.and_then(|l| l.created.as_ref())),
            "started" => date(life.and_then(|l| l.start.as_ref())),
            "scheduled" => date(life.and_then(|l| l.scheduled.as_ref())),
            "due" => {
                // Task.due may contain a scheduled fallback; distinguish the explicit field.
                let explicit = life.and_then(|l| l.due.as_ref());
                if explicit.is_some() {
                    date(explicit)
                } else if life.is_none() {
                    date(t.due.as_ref())
                } else {
                    Value::Null
                }
            }
            "deadline" => date(t.due.as_ref()),
            "completion" => date(life.and_then(|l| l.completion.as_ref())),
            "cancelled" => date(life.and_then(|l| l.cancelled.as_ref())),
            "repeat" => opt(life.and_then(|l| l.repeat.clone())),
            "outline" => Value::Str(n.outline.clone()),
            "open" => Value::Bool(t.state == TaskState::Open),
            "done" => Value::Bool(t.state == TaskState::Done),
            "closed" => Value::Bool(t.state == TaskState::Closed),
            "overdue" => Value::Bool(
                t.state == TaskState::Open
                    && t.due
                        .as_deref()
                        .and_then(|d| resolve_date(d, self.now))
                        .is_some_and(|d| d < self.now),
            ),
            _ => {
                if let Some(k) = base.strip_prefix("meta.") {
                    opt(tmd_core::todo::suffix_fields(&t.raw)
                        .into_iter()
                        .rev()
                        .find(|(key, _)| key == k)
                        .map(|(_, v)| v))
                } else {
                    Value::Null
                }
            }
        }
    }

    pub fn eval(&self, q: &Query, row: &Row, c: &Cond) -> Result<bool> {
        Ok(match c {
            Cond::And(a, b) => self.eval(q, row, a)? && self.eval(q, row, b)?,
            Cond::Or(a, b) => self.eval(q, row, a)? || self.eval(q, row, b)?,
            Cond::Not(a) => {
                let value = self.eval(q, row, a)?;
                if self.estimating {
                    let mut subs = Vec::new();
                    collect_subqueries(a, &mut subs);
                    if !subs.is_empty() {
                        true
                    } else {
                        !value
                    }
                } else {
                    !value
                }
            }
            Cond::Test(name) => {
                let (slot, base) = resolve_name(q, name);
                match row.get(slot).copied().flatten() {
                    None => false,
                    Some(r) => {
                        if base == "cancelled" {
                            self.node(r)
                                .task
                                .as_ref()
                                .is_some_and(|t| t.state == TaskState::Canceled)
                        } else {
                            self.node_value(r, base) == Value::Bool(true)
                        }
                    }
                }
            }
            Cond::Tag(tag) => row.first().copied().flatten().is_some_and(|r| {
                self.node(r)
                    .tags
                    .iter()
                    .any(|t| t.to_lowercase() == tag.to_lowercase())
            }),
            Cond::Assignee(a) => row.first().copied().flatten().is_some_and(|r| {
                self.node(r)
                    .assignees
                    .iter()
                    .any(|t| t.to_lowercase() == a.to_lowercase())
            }),
            Cond::Id(id) => row.first().copied().flatten().is_some_and(|r| {
                self.node(r).task.as_ref().and_then(|t| t.id.as_deref()) == Some(id.as_str())
            }),
            Cond::Subquery(field, args) => {
                let key = serde_json::to_string(args).unwrap();
                let Some(values) = self.subqueries.get(&key) else {
                    if self.estimating {
                        return Ok(true);
                    }
                    return Err("subquery has not been executed".into());
                };
                let (slot, base) = resolve_name(q, field);
                let whole = expr::decode(field).is_none() && base == NODE;
                let left_node = if whole {
                    match row.get(slot).copied().flatten() {
                        Some(r) => Some(node_identity(self, r)),
                        None => return Ok(false),
                    }
                } else {
                    None
                };
                let left = match &left_node {
                    Some((text, _)) => Value::Str(text.clone()),
                    None => self.value(q, row, field),
                };
                if left == Value::Null {
                    return Ok(false);
                }
                values.iter().any(|right| {
                    if let (Some((lt, li)), Some((rt, ri))) = (&left_node, &right.node) {
                        if let (Some(a), Some(b)) = (li, ri) {
                            if a == b {
                                return true;
                            }
                        }
                        return lt == rt;
                    }
                    if right.value == Value::Null {
                        return false;
                    }
                    match (&left, &right.value) {
                        (Value::List(items), r) => items.iter().any(|i| i == &r.display()),
                        (l, Value::List(items)) => items.iter().any(|i| i == &l.display()),
                        (l, r) => l == r || l.display() == r.display(),
                    }
                })
            }
            Cond::Compare(field, op, rhs) => {
                let left = self.value(q, row, field);
                let right = match rhs {
                    Operand::Field(f) => self.value(q, row, f),
                    Operand::Literal(v) => v.clone(),
                    Operand::Word(w) => {
                        let b = base_name(field);
                        if is_date_field(b) || is_numeric_field(b) {
                            return Err(format!("invalid value for {field}: {w}"));
                        }
                        if b == "state"
                            && !matches!(w.as_str(), "open" | "done" | "closed" | "cancelled")
                        {
                            return Err(format!("unknown task state: {w}"));
                        }
                        Value::Str(w.clone())
                    }
                };
                compare_values(base_name(field), op, &left, &right, self.now)?
            }
        })
    }

    /// Load documents for every source through the supplied loader.
    pub fn execute(
        &mut self,
        q: &Query,
        mut load: impl FnMut(&str) -> Result<Vec<Ast>>,
    ) -> Result<Vec<Row>> {
        self.execute_dyn(q, &mut load)
    }

    fn execute_dyn(
        &mut self,
        q: &Query,
        load: &mut dyn FnMut(&str) -> Result<Vec<Ast>>,
    ) -> Result<Vec<Row>> {
        let mut subqueries = Vec::new();
        for c in q
            .condition
            .iter()
            .chain(q.having.iter())
            .chain(q.sources.iter().filter_map(|s| s.on.as_ref()))
        {
            collect_subqueries(c, &mut subqueries);
        }
        for args in subqueries {
            let sub = parse(&args, q.tmd)?;
            let mut engine = Engine::new();
            engine.now = self.now;
            let rows = engine.execute_dyn(&sub, &mut *load)?;
            let mut values = Vec::new();
            for row in &rows {
                match &sub.projection {
                    Projection::Full => {
                        if let Some(r) = row.first().copied().flatten() {
                            let identity = node_identity(&engine, r);
                            values.push(SubValue {
                                value: Value::Str(identity.0.clone()),
                                node: Some(identity),
                            });
                        }
                    }
                    Projection::Fields(fields) => {
                        let field = fields.iter().find(|f| !matches!(f, Field::RowNum));
                        match field {
                            Some(Field::Literal(s)) => values.push(SubValue {
                                value: Value::Str(s.clone()),
                                node: None,
                            }),
                            Some(Field::Node(name)) => {
                                let (slot, base) = resolve_name(&sub, name);
                                let whole = expr::decode(name).is_none() && base == NODE;
                                let node = if whole {
                                    row.get(slot)
                                        .copied()
                                        .flatten()
                                        .map(|r| node_identity(&engine, r))
                                } else {
                                    None
                                };
                                let value = match &node {
                                    Some((text, _)) => Value::Str(text.clone()),
                                    None => engine.value(&sub, row, name),
                                };
                                values.push(SubValue { value, node });
                            }
                            _ => {}
                        }
                    }
                }
            }
            self.subqueries
                .insert(serde_json::to_string(&args).unwrap(), values);
        }

        let mut cache: HashMap<String, Vec<usize>> = HashMap::new();
        let mut by_file: HashMap<String, usize> = HashMap::new();
        let mut sets: Vec<Vec<Row>> = Vec::new();

        for (si, source) in q.sources.iter().enumerate() {
            let mut refs = Vec::new();
            let mut seen = std::collections::HashSet::new();
            for name in &source.names {
                let docs = if let Some(d) = cache.get(name) {
                    d.clone()
                } else {
                    let loaded = load(name)?;
                    let mut ids = Vec::new();
                    for d in loaded {
                        let id = if let Some(&id) = by_file.get(&d.file) {
                            id
                        } else {
                            let id = self.docs.len();
                            by_file.insert(d.file.clone(), id);
                            self.docs.push(d);
                            id
                        };
                        ids.push(id);
                    }
                    cache.insert(name.clone(), ids.clone());
                    ids
                };
                for d in docs {
                    let ast = &self.docs[d];
                    let nodes: Vec<usize> = if let Some(tag) = name.strip_prefix('#') {
                        ast.tagged(tag)
                    } else {
                        (0..ast.nodes.len()).collect()
                    };
                    for n in nodes {
                        if q.tmd && ast.nodes[n].kind != "task" {
                            continue;
                        }
                        let r = NodeRef { doc: d, node: n };
                        if seen.insert(r) {
                            refs.push(r);
                        }
                    }
                }
            }
            // Apply conditions that depend only on this source before joining.
            let mut local = Vec::new();
            if let Some(c) = &q.condition {
                collect_local(c, &mut local);
            }
            let mut rows = Vec::new();
            let total = refs.len();
            for (ri, r) in refs.into_iter().enumerate() {
                if ri % 256 == 0 {
                    crate::progress::report("filtering", ri, total, "")?;
                }
                let mut row = vec![None; si + 1];
                row[si] = Some(r);
                let mut keep = true;
                for c in &local {
                    if condition_slot(q, c) == Some(si) && !self.eval(q, &row, c)? {
                        keep = false;
                        break;
                    }
                }
                if keep {
                    rows.push(vec![Some(r)]);
                }
            }
            // Outer joins must retain unmatched rows; filtering before an outer join
            // would change which rows are unmatched. Rebuild unfiltered sets below.
            sets.push(rows);
        }

        if q.sources.iter().skip(1).any(|s| s.join != JoinKind::Inner) {
            // Recompute without pushing predicates into outer joins.
            for (si, source) in q.sources.iter().enumerate() {
                let mut refs = Vec::new();
                let mut seen = std::collections::HashSet::new();
                for name in &source.names {
                    for &d in cache.get(name).into_iter().flatten() {
                        let ast = &self.docs[d];
                        let nodes = if let Some(tag) = name.strip_prefix('#') {
                            ast.tagged(tag)
                        } else {
                            (0..ast.nodes.len()).collect()
                        };
                        for n in nodes {
                            if q.tmd && ast.nodes[n].kind != "task" {
                                continue;
                            }
                            let r = NodeRef { doc: d, node: n };
                            if seen.insert(r) {
                                refs.push(vec![Some(r)]);
                            }
                        }
                    }
                }
                sets[si] = refs;
            }
        }

        let mut rows = sets.first().cloned().unwrap_or_default();
        for si in 1..q.sources.len() {
            let source = &q.sources[si];
            let right = &sets[si];
            let mut next = Vec::new();
            let mut matched_right = vec![false; right.len()];

            let hash_keys = source.on.as_ref().and_then(|on| self.join_keys(q, on, si));
            let mut index: HashMap<String, Vec<usize>> = HashMap::new();
            if let Some((_, rk)) = &hash_keys {
                for (ri, r) in right.iter().enumerate() {
                    let mut row = vec![None; si];
                    row.extend(r);
                    let v = self.value(q, &row, rk);
                    if v != Value::Null {
                        index.entry(hash_key(&v, rk)).or_default().push(ri);
                    }
                }
            }

            let total = rows.len();
            for (li, left) in rows.iter().enumerate() {
                if li % 64 == 0 {
                    crate::progress::report("joining", li, total, "")?;
                }
                let candidates: Vec<usize> = if let Some((lk, _)) = &hash_keys {
                    let v = self.value(q, left, lk);
                    if v == Value::Null {
                        Vec::new()
                    } else {
                        index.get(&hash_key(&v, lk)).cloned().unwrap_or_default()
                    }
                } else {
                    (0..right.len()).collect()
                };
                let mut matched = false;
                for (ci, ri) in candidates.into_iter().enumerate() {
                    if ci % 1024 == 1023 {
                        crate::progress::report("joining", li, total, "")?;
                    }
                    let mut row = left.clone();
                    row.extend(&right[ri]);
                    let ok = match &source.on {
                        Some(c) => self.eval(q, &row, c)?,
                        None => true,
                    };
                    if ok {
                        matched = true;
                        matched_right[ri] = true;
                        next.push(row);
                    }
                }
                if !matched && matches!(source.join, JoinKind::Left | JoinKind::Full) {
                    let mut row = left.clone();
                    row.push(None);
                    next.push(row);
                }
            }
            if matches!(source.join, JoinKind::Right | JoinKind::Full) {
                for (ri, r) in right.iter().enumerate() {
                    if !matched_right[ri] {
                        let mut row = vec![None; si];
                        row.extend(r);
                        next.push(row);
                    }
                }
            }
            rows = next;
        }

        self.ranks.clear();
        self.groups.clear();
        let mut ranking = Vec::new();
        collect_ranks(q, &mut ranking);
        if !ranking.is_empty() && q.group.is_empty() {
            if let Some(c) = &q.condition {
                let mut local = Vec::new();
                collect_local(c, &mut local);
                let mut filtered = Vec::with_capacity(rows.len());
                for row in rows {
                    let mut keep = true;
                    for part in &local {
                        if !condition_has_rank(part) && !self.eval(q, &row, part)? {
                            keep = false;
                            break;
                        }
                    }
                    if keep {
                        filtered.push(row);
                    }
                }
                rows = filtered;
            }
            for name in &ranking {
                self.compute_rank(q, &rows, name);
            }
        }

        if let Some(c) = &q.condition {
            let mut filtered = Vec::with_capacity(rows.len());
            let total = rows.len();
            for (ri, row) in rows.into_iter().enumerate() {
                if ri % 256 == 0 {
                    crate::progress::report("filtering", ri, total, "")?;
                }
                if self.eval(q, &row, c)? {
                    filtered.push(row);
                }
            }
            rows = filtered;
        }

        self.validate_conditions(q)?;

        if !q.group.is_empty() {
            let mut grouped: Vec<Row> = Vec::new();
            let mut index: HashMap<String, usize> = HashMap::new();
            let mut members: Vec<Vec<Row>> = Vec::new();
            for row in rows {
                let key = q
                    .group
                    .iter()
                    .map(|f| format!("{:?}", self.value(q, &row, f)))
                    .collect::<Vec<_>>()
                    .join("\u{1f}");
                if let Some(&i) = index.get(&key) {
                    members[i].push(row);
                } else {
                    index.insert(key, grouped.len());
                    grouped.push(row.clone());
                    members.push(vec![row]);
                }
            }
            for (row, group) in grouped.iter().zip(members) {
                self.groups.insert(row.clone(), group);
            }
            rows = grouped;
            if let Some(c) = &q.having {
                let mut filtered = Vec::new();
                for row in rows {
                    if self.eval(q, &row, c)? {
                        filtered.push(row);
                    }
                }
                rows = filtered;
            }
            for name in &ranking {
                self.compute_rank(q, &rows, name);
            }
        }

        crate::progress::report("sorting", 0, rows.len(), "")?;
        if !q.sort.is_empty() {
            rows.sort_by(|a, b| {
                for (f, desc) in &q.sort {
                    let x = self.value(q, a, f);
                    let y = self.value(q, b, f);
                    let o = match (&x, &y) {
                        (Value::Null, Value::Null) => Ordering::Equal,
                        (Value::Null, _) => Ordering::Greater,
                        (_, Value::Null) => Ordering::Less,
                        _ => {
                            let o = order_values(&x, &y).unwrap_or(Ordering::Equal);
                            if *desc {
                                o.reverse()
                            } else {
                                o
                            }
                        }
                    };
                    if o != Ordering::Equal {
                        return o;
                    }
                }
                Ordering::Equal
            });
        }
        if q.distinct {
            let mut seen = std::collections::HashSet::new();
            rows.retain(|row| {
                let key = match &q.projection {
                    Projection::Full => format!(
                        "{:?}",
                        row.iter()
                            .map(|r| r.map(|r| self.docs[r.doc].outer(r.node)))
                            .collect::<Vec<_>>()
                    ),
                    Projection::Fields(fields) => {
                        let values: Vec<String> = fields
                            .iter()
                            .filter_map(|f| match f {
                                Field::RowNum => None,
                                Field::Literal(s) => Some(format!("literal:{s:?}")),
                                Field::Node(n) => Some(format!("{:?}", self.value(q, row, n))),
                            })
                            .collect();
                        format!("{values:?}")
                    }
                };
                seen.insert(key)
            });
        }
        if q.offset > 0 {
            rows.drain(..q.offset.min(rows.len()));
        }
        if let Some(limit) = q.limit {
            rows.truncate(limit);
        }
        Ok(rows)
    }

    fn compute_rank(&mut self, q: &Query, rows: &[Row], name: &str) {
        let Some(Computed::Rank { target, dense }) = expr::decode(name) else {
            return;
        };
        let keys: Vec<(String, bool)> = match target {
            Some(t) => {
                let desc = q
                    .sort
                    .iter()
                    .find(|(f, _)| *f == t)
                    .map(|(_, d)| *d)
                    .unwrap_or(false);
                vec![(t, desc)]
            }
            None => {
                let sorted: Vec<_> = q
                    .sort
                    .iter()
                    .filter(|(f, _)| !expr::is_rank(f))
                    .cloned()
                    .collect();
                if !sorted.is_empty() {
                    sorted
                } else if q.tmd {
                    vec![("priority".into(), false)]
                } else {
                    Vec::new()
                }
            }
        };
        let compare = |a: &Row, b: &Row| -> Ordering {
            for (f, desc) in &keys {
                let x = self.value(q, a, f);
                let y = self.value(q, b, f);
                let o = match (&x, &y) {
                    (Value::Null, Value::Null) => Ordering::Equal,
                    (Value::Null, _) => Ordering::Greater,
                    (_, Value::Null) => Ordering::Less,
                    _ => {
                        let o = order_values(&x, &y).unwrap_or(Ordering::Equal);
                        if *desc {
                            o.reverse()
                        } else {
                            o
                        }
                    }
                };
                if o != Ordering::Equal {
                    return o;
                }
            }
            Ordering::Equal
        };
        let mut order: Vec<usize> = (0..rows.len()).collect();
        order.sort_by(|&a, &b| compare(&rows[a], &rows[b]));
        let mut map = HashMap::new();
        let mut rank = 0i64;
        for (pos, &i) in order.iter().enumerate() {
            if pos == 0 {
                rank = 1;
            } else if keys.is_empty() || compare(&rows[order[pos - 1]], &rows[i]) != Ordering::Equal
            {
                rank = if dense { rank + 1 } else { pos as i64 + 1 };
            }
            map.insert(rows[i].clone(), Value::Num(rank));
        }
        self.ranks.insert(name.to_string(), map);
    }

    pub fn validate_conditions(&self, q: &Query) -> Result<()> {
        fn walk(c: &Cond) -> Result<()> {
            match c {
                Cond::And(a, b) | Cond::Or(a, b) => {
                    walk(a)?;
                    walk(b)
                }
                Cond::Not(a) => walk(a),
                Cond::Compare(f, _, Operand::Word(w)) => {
                    let b = base_name(f);
                    if is_date_field(b) || is_numeric_field(b) {
                        Err(format!("invalid value for {f}: {w}"))
                    } else if b == "state"
                        && !matches!(w.as_str(), "open" | "done" | "closed" | "cancelled")
                    {
                        Err(format!("unknown task state: {w}"))
                    } else {
                        Ok(())
                    }
                }
                _ => Ok(()),
            }
        }
        if let Some(c) = &q.condition {
            walk(c)?;
            if !q.group.is_empty() && condition_has_rank(c) {
                return Err("use having to filter grouped results by rank".into());
            }
        }
        if let Some(c) = &q.having {
            walk(c)?;
        }
        for s in &q.sources {
            if let Some(c) = &s.on {
                if condition_has_rank(c) {
                    return Err("rank cannot be used in a join condition".into());
                }
                walk(c)?;
            }
        }
        Ok(())
    }

    pub(crate) fn join_keys(&self, q: &Query, on: &Cond, si: usize) -> Option<(String, String)> {
        match on {
            Cond::Compare(a, op, Operand::Field(b)) if op == "==" => {
                let (sa, _) = resolve_name(q, a);
                let (sb, _) = resolve_name(q, b);
                // Lists require membership matching; use nested evaluation for them.
                if matches!(base_name(a), "tags" | "assignee" | NODE)
                    || matches!(base_name(b), "tags" | "assignee" | NODE)
                    || expr::decode(a).is_some()
                    || expr::decode(b).is_some()
                {
                    return None;
                }
                if sa < si && sb == si {
                    Some((a.clone(), b.clone()))
                } else if sb < si && sa == si {
                    Some((b.clone(), a.clone()))
                } else {
                    None
                }
            }
            _ => None,
        }
    }
}

fn hash_key(v: &Value, _name: &str) -> String {
    match v {
        Value::Str(s) => format!("s:{s}"),
        Value::Num(n) => format!("n:{n}"),
        Value::Date(d) => format!("d:{d}"),
        Value::Bool(b) => format!("b:{b}"),
        Value::Null => "null".into(),
        Value::List(v) => format!("l:{}", v.join("\0")),
    }
}

pub fn resolve_name<'a>(q: &Query, name: &'a str) -> (usize, &'a str) {
    if expr::decode(name).is_some() {
        let slot = expr::target(name)
            .map(|t| resolve_name(q, &t).0)
            .unwrap_or(0);
        return (slot, base_name(name));
    }
    if let Some((alias, rest)) = name.split_once('.') {
        if let Some(i) = q
            .sources
            .iter()
            .position(|s| s.alias.as_deref() == Some(alias))
        {
            return (i, rest);
        }
    }
    (0, name)
}

fn condition_has_rank(c: &Cond) -> bool {
    match c {
        Cond::And(a, b) | Cond::Or(a, b) => condition_has_rank(a) || condition_has_rank(b),
        Cond::Not(a) => condition_has_rank(a),
        Cond::Compare(f, _, rhs) => {
            expr::is_rank(f) || matches!(rhs, Operand::Field(r) if expr::is_rank(r))
        }
        _ => false,
    }
}

fn collect_ranks(q: &Query, out: &mut Vec<String>) {
    fn add(s: &str, out: &mut Vec<String>) {
        if expr::is_rank(s) && !out.iter().any(|x| x == s) {
            out.push(s.to_string());
        }
        if let Some(parts) = expr::fragment_exprs(s) {
            for p in parts {
                add(&p, out);
            }
        }
    }
    fn walk(c: &Cond, out: &mut Vec<String>) {
        match c {
            Cond::And(a, b) | Cond::Or(a, b) => {
                walk(a, out);
                walk(b, out);
            }
            Cond::Not(a) => walk(a, out),
            Cond::Compare(f, _, rhs) => {
                add(f, out);
                if let Operand::Field(r) = rhs {
                    add(r, out);
                }
            }
            _ => {}
        }
    }
    if let Projection::Fields(fields) = &q.projection {
        for f in fields {
            if let Field::Node(n) = f {
                add(n, out);
            }
        }
    }
    if let Some(c) = &q.condition {
        walk(c, out);
    }
    if let Some(c) = &q.having {
        walk(c, out);
    }
    for (f, _) in &q.sort {
        add(f, out);
    }
}

pub(crate) fn collect_local<'a>(c: &'a Cond, out: &mut Vec<&'a Cond>) {
    match c {
        Cond::And(a, b) => {
            collect_local(a, out);
            collect_local(b, out);
        }
        _ => out.push(c),
    }
}

pub(crate) fn condition_slot(q: &Query, c: &Cond) -> Option<usize> {
    if condition_has_rank(c) {
        return None;
    }
    match c {
        Cond::Test(f) | Cond::Subquery(f, _) => Some(resolve_name(q, f).0),
        Cond::Tag(_) | Cond::Assignee(_) | Cond::Id(_) => Some(0),
        Cond::Compare(f, _, rhs) => {
            let s = resolve_name(q, f).0;
            if let Operand::Field(r) = rhs {
                if resolve_name(q, r).0 != s {
                    return None;
                }
            }
            Some(s)
        }
        Cond::And(a, b) | Cond::Or(a, b) => {
            let x = condition_slot(q, a)?;
            let y = condition_slot(q, b)?;
            (x == y).then_some(x)
        }
        Cond::Not(a) => condition_slot(q, a),
    }
}

fn matches_predicate(n: &Node, p: &str) -> bool {
    match p {
        "list" => n.kind == "list",
        "numbers" => n.kind == "list" && n.ordered,
        "bullets" => n.kind == "list" && !n.ordered,
        "item" => matches!(n.kind, "item" | "task"),
        "ordered" => matches!(n.kind, "list" | "item" | "task") && n.ordered,
        "tasks" => n.kind == "task",
        _ => n.kind == p,
    }
}

fn transform(op: &str, v: Value, arg: Option<&str>) -> Value {
    if op == "default" {
        let missing = match &v {
            Value::Null => true,
            Value::Str(s) => s.is_empty(),
            Value::List(xs) => xs.is_empty(),
            _ => false,
        };
        if !missing {
            return v;
        }
        let fallback = arg.unwrap_or("");
        return match fallback.parse::<i64>() {
            Ok(n) => Value::Num(n),
            Err(_) => Value::Str(fallback.to_string()),
        };
    }
    if v == Value::Null {
        return Value::Null;
    }
    match op {
        "upper" => Value::Str(v.display().to_uppercase()),
        "lower" => Value::Str(v.display().to_lowercase()),
        "trim" => Value::Str(v.display().trim().to_string()),
        "words" => Value::List(v.display().split_whitespace().map(str::to_string).collect()),
        "first" | "last" => match v {
            Value::List(xs) => {
                let item = if op == "first" { xs.first() } else { xs.last() };
                item.cloned().map(Value::Str).unwrap_or(Value::Null)
            }
            v => {
                let s = v.display();
                let item = if op == "first" {
                    s.split_whitespace().next()
                } else {
                    s.split_whitespace().last()
                };
                item.map(|x| Value::Str(x.to_string()))
                    .unwrap_or(Value::Null)
            }
        },
        "reverse" => match v {
            Value::List(mut xs) => {
                xs.reverse();
                Value::List(xs)
            }
            v => Value::Str(v.display().chars().rev().collect()),
        },
        "concat" => match v {
            Value::List(xs) => Value::Str(xs.join(arg.unwrap_or(", "))),
            v => Value::Str(v.display()),
        },
        _ => Value::Null,
    }
}

fn order_values(a: &Value, b: &Value) -> Option<Ordering> {
    match (a, b) {
        (Value::Num(x), Value::Num(y)) => Some(x.cmp(y)),
        (Value::Date(x), Value::Date(y)) => Some(x.cmp(y)),
        (Value::Str(x), Value::Str(y)) => Some(x.cmp(y)),
        (Value::Bool(x), Value::Bool(y)) => Some(x.cmp(y)),
        (Value::List(x), Value::List(y)) => Some(x.cmp(y)),
        _ => None,
    }
}

fn equal(field: &str, a: &Value, b: &Value) -> bool {
    let insensitive = matches!(field, "tags" | "assignee");
    match (a, b) {
        (Value::List(xs), Value::List(ys)) => xs == ys,
        (Value::List(xs), Value::Str(y)) => xs.iter().any(|x| {
            if insensitive {
                x.to_lowercase() == y.to_lowercase()
            } else {
                x == y
            }
        }),
        (Value::Str(x), Value::Str(y)) if insensitive => x.to_lowercase() == y.to_lowercase(),
        _ => a == b,
    }
}

fn compare_values(field: &str, op: &str, a: &Value, b: &Value, now: i64) -> Result<bool> {
    if op == "within" {
        return Ok(match (a, b) {
            (Value::Date(d), Value::Num(n)) => *d >= now && *d <= now + n,
            _ => false,
        });
    }
    if matches!(b, Value::Null) {
        let missing = matches!(a, Value::Null) || matches!(a, Value::List(v) if v.is_empty());
        return match op {
            "==" => Ok(missing),
            "!=" => Ok(!missing),
            _ => Ok(false),
        };
    }
    if matches!(a, Value::Null) {
        return Ok(false);
    }
    Ok(match op {
        "==" => equal(field, a, b),
        "!=" => !equal(field, a, b),
        "contains" => {
            let needle = b.display().to_lowercase();
            match a {
                Value::List(v) => v.iter().any(|x| x.to_lowercase().contains(&needle)),
                _ => a.display().to_lowercase().contains(&needle),
            }
        }
        "starts" | "ends" => {
            let needle = b.display().to_lowercase();
            let test = |s: &str| {
                let s = s.to_lowercase();
                if op == "starts" {
                    s.starts_with(&needle)
                } else {
                    s.ends_with(&needle)
                }
            };
            match a {
                Value::List(v) => v.iter().any(|x| test(x)),
                _ => test(&a.display()),
            }
        }
        "<" | "<=" | ">" | ">=" => match order_values(a, b) {
            Some(o) => match op {
                "<" => o == Ordering::Less,
                "<=" => o != Ordering::Greater,
                ">" => o == Ordering::Greater,
                _ => o != Ordering::Less,
            },
            None => false,
        },
        _ => return Err(format!("unknown operator: {op}")),
    })
}

impl Engine {
    pub fn new() -> Self {
        Self {
            docs: Vec::new(),
            now: today(),
            ranks: HashMap::new(),
            groups: HashMap::new(),
            subqueries: HashMap::new(),
            estimating: false,
        }
    }

    /// Render query results as Markdown or TMD.
    pub fn render(&self, q: &Query, rows: &[Row]) -> String {
        self.render_with_map(q, rows, &mut None)
    }

    /// Render results and record the source location of each output line.
    pub fn render_mapped(&self, q: &Query, rows: &[Row]) -> (String, Vec<serde_json::Value>) {
        let mut map = Some(Vec::new());
        let out = self.render_with_map(q, rows, &mut map);
        (out, map.unwrap_or_default())
    }

    fn render_with_map(
        &self,
        q: &Query,
        rows: &[Row],
        map: &mut Option<Vec<serde_json::Value>>,
    ) -> String {
        let mut out = String::new();
        match &q.projection {
            Projection::Full => {
                for row in rows {
                    let parts: Vec<&str> = row
                        .iter()
                        .flatten()
                        .map(|r| self.docs[r.doc].outer(r.node))
                        .collect();
                    let text = parts.join("\n\n");
                    if !out.is_empty() {
                        if !out.ends_with('\n') {
                            out.push('\n');
                        }
                        if !q.tmd {
                            out.push('\n');
                        }
                    }
                    if let Some(map) = map.as_mut() {
                        let mut offset = out.bytes().filter(|&b| b == b'\n').count();
                        for (pi, r) in row.iter().flatten().enumerate() {
                            if pi > 0 {
                                offset += 2;
                            }
                            let doc = &self.docs[r.doc];
                            let start = doc.nodes[r.node].start;
                            let source_line = 1 + doc.source.as_bytes()[..start]
                                .iter()
                                .filter(|&&b| b == b'\n')
                                .count();
                            let tasks: std::collections::HashSet<usize> = doc.nodes
                                [r.node..doc.nodes[r.node].subtree_end]
                                .iter()
                                .filter(|n| n.task.is_some())
                                .map(|n| n.line)
                                .collect();
                            let part = doc.outer(r.node);
                            for (li, _) in part.split('\n').enumerate() {
                                if tasks.contains(&(source_line + li)) {
                                    map.push(serde_json::json!({
                                        "output": offset + li + 1,
                                        "file": doc.file,
                                        "line": source_line + li,
                                        "kind": "task",
                                    }));
                                }
                            }
                            offset += part.bytes().filter(|&b| b == b'\n').count();
                        }
                    }
                    out.push_str(&text);
                    if !out.ends_with('\n') {
                        out.push('\n');
                    }
                }
            }
            Projection::Fields(fields) => {
                let numbered = matches!(fields.first(), Some(Field::RowNum));
                for (ri, row) in rows.iter().enumerate() {
                    let mut body = String::new();
                    let mut previous_text = false;
                    let mut metadata: Vec<String> = Vec::new();
                    let mut id: Option<String> = None;
                    let mut mark = "[ ]";

                    for f in fields {
                        match f {
                            Field::RowNum => {}
                            Field::Literal(s) => {
                                body.push_str(s);
                                previous_text = false;
                            }
                            Field::Node(name) => {
                                let v = self.value(q, row, name);
                                let (_, mut base) = resolve_name(q, name);
                                if matches!(expr::decode(name), Some(Computed::Fragment { .. })) {
                                    base = "$ellipsis";
                                } else if matches!(
                                    expr::decode(name),
                                    Some(Computed::Transform { .. } | Computed::Aggregate { .. })
                                ) {
                                    base = if is_numeric_field(base) {
                                        "len"
                                    } else {
                                        "$ellipsis"
                                    };
                                }
                                if q.tmd {
                                    if base == "state" {
                                        let (slot, _) = resolve_name(q, name);
                                        if let Some(Some(r)) = row.get(slot) {
                                            if let Some(t) = &self.node(*r).task {
                                                mark = tmd_core::outline::state_mark(t.state);
                                            }
                                        }
                                        continue;
                                    }
                                    if base == "id" {
                                        if v != Value::Null {
                                            id = Some(v.display());
                                        }
                                        continue;
                                    }
                                    if let Some(k) = metadata_key(base) {
                                        if v != Value::Null
                                            && !matches!(&v, Value::List(xs) if xs.is_empty())
                                        {
                                            let (slot, _) = resolve_name(q, name);
                                            let original = row
                                                .get(slot)
                                                .copied()
                                                .flatten()
                                                .and_then(|r| self.original_metadata(r, base));
                                            metadata.push(format!(
                                                "[ {k}:: {} ]",
                                                original.unwrap_or_else(|| v.display())
                                            ));
                                        }
                                        continue;
                                    }
                                }
                                let text = v.display();
                                if previous_text && !body.is_empty() && !text.is_empty() {
                                    body.push(' ');
                                }
                                body.push_str(&text);
                                if !text.is_empty() {
                                    previous_text = true;
                                }
                            }
                        }
                    }
                    if q.tmd {
                        body = body.trim().to_string();
                        for m in metadata {
                            if !body.is_empty() {
                                body.push(' ');
                            }
                            body.push_str(&m);
                        }
                        if let Some(id) = id {
                            if !body.is_empty() {
                                body.push(' ');
                            }
                            body.push('^');
                            body.push_str(&id);
                        }
                    }
                    let prefix = if numbered {
                        format!("{}. ", ri + 1)
                    } else {
                        "- ".to_string()
                    };
                    let indent = " ".repeat(prefix.len());
                    if let Some(map) = map.as_mut() {
                        let aggregate = fields.iter().any(|f| match f {
                            Field::Node(name) => {
                                matches!(expr::decode(name), Some(Computed::Aggregate { .. }))
                            }
                            _ => false,
                        });
                        if q.tmd && q.group.is_empty() && !aggregate {
                            // The last selected state determines the displayed checkbox.
                            let mut target = row.first().copied().flatten();
                            for f in fields {
                                if let Field::Node(name) = f {
                                    if !matches!(
                                        expr::decode(name),
                                        Some(
                                            Computed::Transform { .. }
                                                | Computed::Aggregate { .. }
                                                | Computed::Fragment { .. }
                                        )
                                    ) {
                                        let (slot, base) = resolve_name(q, name);
                                        if base == "state" {
                                            if let Some(Some(r)) = row.get(slot) {
                                                if self.node(*r).task.is_some() {
                                                    target = Some(*r);
                                                }
                                            }
                                        }
                                    }
                                }
                            }
                            if target.is_none() {
                                target = row
                                    .iter()
                                    .flatten()
                                    .copied()
                                    .find(|r| self.node(*r).task.is_some());
                            }
                            if let Some(r) = target {
                                let n = self.node(r);
                                if n.task.is_some() {
                                    map.push(serde_json::json!({
                                        "output": out.bytes().filter(|&b| b == b'\n').count() + 1,
                                        "file": self.docs[r.doc].file,
                                        "line": n.line,
                                        "kind": "task",
                                    }));
                                }
                            }
                        }
                    }
                    out.push_str(&prefix);
                    if q.tmd {
                        out.push_str(mark);
                        if !body.is_empty() {
                            out.push(' ');
                        }
                    }
                    let body = body.replace("\r\n", "\n");
                    for (li, line) in body.split('\n').enumerate() {
                        if li > 0 {
                            out.push('\n');
                            if !line.is_empty() {
                                out.push_str(&indent);
                            }
                        }
                        out.push_str(line);
                    }
                    out.push('\n');
                }
            }
        }
        out
    }

    fn original_metadata(&self, r: NodeRef, base: &str) -> Option<String> {
        let t = self.node(r).task.as_ref()?;
        let l = t.lifecycle.as_ref();
        match base {
            "created" => l?.created.clone(),
            "started" => l?.start.clone(),
            "scheduled" => l?.scheduled.clone(),
            "due" => l?.due.clone(),
            "deadline" => t.due.clone(),
            "completion" => l?.completion.clone(),
            "cancelled" => l?.cancelled.clone(),
            _ => None,
        }
    }

    pub fn json(&self, q: &Query, rows: &[Row]) -> serde_json::Value {
        serde_json::Value::Array(
            rows.iter()
                .enumerate()
                .map(|(i, row)| {
                    let mut m = serde_json::Map::new();
                    match &q.projection {
                        Projection::Full => {
                            for (slot, r) in row.iter().enumerate() {
                                let mut obj = serde_json::Map::new();
                                if let Some(r) = r {
                                    let fields: &[&str] = if q.tmd {
                                        &[
                                            "file", "line", "outline", "state", "title", "id",
                                            "priority", "tags", "assignee", "due", "outersrc",
                                        ]
                                    } else {
                                        &["file", "line", "type", "text", "outersrc"]
                                    };
                                    for f in fields {
                                        obj.insert((*f).into(), self.node_value(*r, f).json());
                                    }
                                }
                                if row.len() == 1 {
                                    return serde_json::Value::Object(obj);
                                }
                                let key = q.sources[slot]
                                    .alias
                                    .clone()
                                    .unwrap_or_else(|| format!("source{}", slot + 1));
                                m.insert(
                                    key,
                                    if r.is_some() {
                                        serde_json::Value::Object(obj)
                                    } else {
                                        serde_json::Value::Null
                                    },
                                );
                            }
                        }
                        Projection::Fields(fields) => {
                            let mut literal = 0;
                            for f in fields {
                                match f {
                                    Field::RowNum => {
                                        m.insert("ROWNUM".into(), (i + 1).into());
                                    }
                                    Field::Literal(s) => {
                                        literal += 1;
                                        m.insert(format!("literal{literal}"), s.clone().into());
                                    }
                                    Field::Node(n) => {
                                        m.insert(
                                            display_expression(q, n),
                                            self.value(q, row, n).json(),
                                        );
                                    }
                                }
                            }
                        }
                    }
                    serde_json::Value::Object(m)
                })
                .collect(),
        )
    }
}

impl Default for Engine {
    fn default() -> Self {
        Self::new()
    }
}

/// Convert an internal field name back to the public query syntax.
pub fn display_expression(q: &Query, name: &str) -> String {
    let quote = |s: &str| format!("'{}'", s.replace('\'', "''"));
    match expr::decode(name) {
        Some(Computed::Ellipsis {
            target,
            limit,
            separator,
        }) => {
            let sep = if separator == ", " {
                String::new()
            } else {
                format!(" {}", quote(&separator))
            };
            format!("ellipsis {limit}{sep} {}", display_expression(q, &target))
        }
        Some(Computed::Rank { target, dense }) => {
            let f = if dense { "dense_rank" } else { "rank" };
            match target {
                Some(t) => format!("{f} {}", display_expression(q, &t)),
                None => f.to_string(),
            }
        }
        Some(Computed::Len { target, count }) => {
            format!(
                "{} {}",
                if count { "count" } else { "len" },
                display_expression(q, &target)
            )
        }
        Some(Computed::Transform { op, target, arg }) => match arg {
            Some(a) => format!("{op} {} {}", quote(&a), display_expression(q, &target)),
            None => format!("{op} {}", display_expression(q, &target)),
        },
        Some(Computed::Fragment { source, .. }) => source,
        Some(Computed::Aggregate { op, target }) => match target {
            Some(t) => format!("{op} {}", display_expression(q, &t)),
            None => op,
        },
        None => {
            let (slot, base) = resolve_name(q, name);
            if base == NODE {
                q.sources
                    .get(slot)
                    .and_then(|s| s.alias.clone())
                    .unwrap_or_else(|| "a".into())
            } else if !name.starts_with("meta.") && name.contains('.') {
                let alias = name.split_once('.').unwrap().0;
                format!("{base}({alias})")
            } else {
                name.to_string()
            }
        }
    }
}

fn metadata_key(base: &str) -> Option<&str> {
    match base {
        "priority" | "tags" | "assignee" | "created" | "started" | "scheduled" | "due"
        | "completion" | "cancelled" | "repeat" => Some(base),
        "deadline" => Some("due"),
        _ => base.strip_prefix("meta."),
    }
}
