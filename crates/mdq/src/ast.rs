// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

use std::collections::HashMap;
use tmd_core::Task;

#[derive(Debug, Clone)]
pub struct Node {
    pub kind: &'static str,
    pub parent: Option<usize>,
    pub subtree_end: usize,
    pub start: usize,
    pub end: usize,
    pub inner_start: usize,
    pub inner_end: usize,
    pub line: usize,
    pub end_line: usize,
    pub level: usize,
    pub header_level: usize,
    pub index: usize,
    pub h_index: [Option<usize>; 6],
    pub text: String,
    pub url: Option<String>,
    pub ordered: bool,
    pub task: Option<Task>,
    pub tags: Vec<String>,
    pub assignees: Vec<String>,
    pub private: bool,
    pub outline: String,
}

#[derive(Debug, Clone)]
pub struct Ast {
    pub file: String,
    pub source: String,
    pub nodes: Vec<Node>,
    pub document_tags: Vec<String>,
}

impl Ast {
    pub fn outer(&self, n: usize) -> &str {
        let n = &self.nodes[n];
        &self.source[n.start..n.end]
    }
    pub fn inner(&self, n: usize) -> &str {
        let n = &self.nodes[n];
        &self.source[n.inner_start..n.inner_end]
    }
}

#[derive(Debug, Clone, Copy)]
struct Line {
    start: usize,
    end: usize,
    num: usize,
}

struct Builder<'a> {
    src: &'a str,
    nodes: Vec<Node>,
    children: Vec<Vec<usize>>,
    roots: Vec<usize>,
    tasks: HashMap<usize, Task>,
}

pub fn labels(text: &str, sigil: char) -> Vec<String> {
    let chars: Vec<(usize, char)> = text.char_indices().collect();
    let mut out = Vec::new();
    for (k, &(i, c)) in chars.iter().enumerate() {
        if c != sigil {
            continue;
        }
        if k > 0 {
            let p = chars[k - 1].1;
            if p.is_alphanumeric() || matches!(p, '_' | '.' | '/' | '-') || p == sigil {
                continue;
            }
        }
        let start = i + c.len_utf8();
        let mut end = start;
        for (j, ch) in text[start..].char_indices() {
            if ch.is_alphanumeric() || matches!(ch, '_' | '.' | '-') {
                end = start + j + ch.len_utf8();
            } else {
                break;
            }
        }
        if end > start {
            let v = text[start..end].to_string();
            if !out.contains(&v) {
                out.push(v);
            }
        }
    }
    out
}

fn indent(s: &str) -> usize {
    let mut n = 0;
    for c in s.chars() {
        match c {
            ' ' => n += 1,
            '\t' => n += 4,
            _ => break,
        }
    }
    n
}

/// Return byte length of a list marker including following whitespace, and whether ordered.
fn list_marker(s: &str) -> Option<(usize, bool)> {
    let b = s.as_bytes();
    let (n, ordered) = match b.first()? {
        b'-' | b'*' | b'+' => (1, false),
        c if c.is_ascii_digit() => {
            let d = b.iter().take_while(|c| c.is_ascii_digit()).count();
            if d > 9 || !matches!(b.get(d), Some(b'.' | b')')) {
                return None;
            }
            (d + 1, true)
        }
        _ => return None,
    };
    if n == b.len() {
        return Some((n, ordered));
    }
    if b[n] != b' ' && b[n] != b'\t' {
        return None;
    }
    let mut e = n;
    while e < b.len() && (b[e] == b' ' || b[e] == b'\t') {
        e += 1;
    }
    Some((e, ordered))
}

fn fence(s: &str) -> Option<(char, usize)> {
    let t = s.trim_start();
    let c = t.chars().next()?;
    if c != '`' && c != '~' {
        return None;
    }
    let n = t.chars().take_while(|&x| x == c).count();
    (n >= 3).then_some((c, n))
}

fn atx(s: &str) -> Option<(usize, usize)> {
    let t = s.trim_start();
    let n = t.bytes().take_while(|&b| b == b'#').count();
    if (1..=6).contains(&n) && (t.len() == n || t.as_bytes()[n].is_ascii_whitespace()) {
        let mut p = n;
        while p < t.len() && t.as_bytes()[p].is_ascii_whitespace() {
            p += 1;
        }
        Some((n, s.len() - t.len() + p))
    } else {
        None
    }
}

fn is_rule(s: &str) -> bool {
    let chars: Vec<char> = s.chars().filter(|c| !c.is_whitespace()).collect();
    chars.len() >= 3 && matches!(chars[0], '-' | '*' | '_') && chars.iter().all(|&c| c == chars[0])
}

fn setext(s: &str) -> Option<usize> {
    let t = s.trim();
    if t.is_empty() {
        None
    } else if t.chars().all(|c| c == '=') {
        Some(1)
    } else if t.chars().all(|c| c == '-') {
        Some(2)
    } else {
        None
    }
}

fn table_separator(s: &str) -> bool {
    let t = s.trim();
    if !t.contains('-') || !t.contains('|') && !t.starts_with(':') {
        // A single-column table still needs a separator; require a pipe.
        if !t.contains('|') {
            return false;
        }
    }
    let t = t.strip_prefix('|').unwrap_or(t);
    let t = t.strip_suffix('|').unwrap_or(t);
    !t.is_empty()
        && t.split('|').all(|c| {
            let c = c.trim();
            let c = c.strip_prefix(':').unwrap_or(c);
            let c = c.strip_suffix(':').unwrap_or(c);
            !c.is_empty() && c.chars().all(|x| x == '-')
        })
}

impl<'a> Builder<'a> {
    fn text(&self, l: Line) -> &'a str {
        &self.src[l.start..l.end]
    }

    fn add(
        &mut self,
        kind: &'static str,
        parent: Option<usize>,
        start: usize,
        end: usize,
        line: usize,
    ) -> usize {
        let id = self.nodes.len();
        self.nodes.push(Node {
            kind,
            parent,
            subtree_end: 0,
            start,
            end: end.max(start),
            inner_start: start,
            inner_end: end.max(start),
            line,
            end_line: line,
            level: 0,
            header_level: 0,
            index: 0,
            h_index: [None; 6],
            text: String::new(),
            url: None,
            ordered: false,
            task: None,
            tags: Vec::new(),
            assignees: Vec::new(),
            private: false,
            outline: String::new(),
        });
        self.children.push(Vec::new());
        match parent {
            Some(p) => self.children[p].push(id),
            None => self.roots.push(id),
        }
        id
    }

    fn inner(&mut self, id: usize, start: usize, end: usize) {
        self.nodes[id].inner_start = start;
        self.nodes[id].inner_end = end.max(start);
        let text = self.inline(id, start, end.max(start));
        self.nodes[id].text = text;
    }

    fn block(&mut self, kind: &'static str, parent: Option<usize>, ls: &[Line]) -> usize {
        let first = ls[0];
        let last = ls[ls.len() - 1];
        let lead = self.text(first).len() - self.text(first).trim_start().len();
        let id = self.add(kind, parent, first.start + lead, last.end, first.num);
        self.nodes[id].end_line = last.num;
        id
    }

    fn starts_block(&self, ls: &[Line], i: usize) -> bool {
        let s = self.text(ls[i]);
        let t = s.trim_start();
        fence(s).is_some()
            || atx(s).is_some()
            || is_rule(s)
            || t.starts_with('>')
            || list_marker(t).is_some()
            || (i + 1 < ls.len() && s.contains('|') && table_separator(self.text(ls[i + 1])))
    }

    fn blocks(&mut self, ls: &[Line], parent: Option<usize>, list_level: usize) {
        let mut i = 0;
        while i < ls.len() {
            let l = ls[i];
            let s = self.text(l);
            let t = s.trim_start();
            if t.trim().is_empty() {
                i += 1;
                continue;
            }
            let lead = s.len() - t.len();

            if let Some((ch, count)) = fence(s) {
                let mut j = i + 1;
                let mut closed = false;
                while j < ls.len() {
                    let x = self.text(ls[j]).trim();
                    let n = x.chars().take_while(|&c| c == ch).count();
                    if n >= count && x.chars().all(|c| c == ch) {
                        closed = true;
                        j += 1;
                        break;
                    }
                    j += 1;
                }
                let id = self.block("code", parent, &ls[i..j]);
                let inner_last = if closed { j - 1 } else { j };
                if inner_last > i + 1 {
                    let a = ls[i + 1].start;
                    let b = ls[inner_last - 1].end;
                    self.nodes[id].inner_start = a;
                    self.nodes[id].inner_end = b;
                    self.nodes[id].text = self.src[a..b].to_string();
                } else {
                    self.nodes[id].inner_start = l.end;
                    self.nodes[id].inner_end = l.end;
                }
                i = j;
                continue;
            }

            if t.starts_with("<!--") {
                let mut j = i;
                while j < ls.len() && !self.text(ls[j]).contains("-->") {
                    j += 1;
                }
                j = (j + 1).min(ls.len());
                let id = self.block("comment", parent, &ls[i..j]);
                let a = self.nodes[id].start + 4;
                let b = self.nodes[id].end;
                let b = if self.src[a.min(b)..b].ends_with("-->") {
                    b - 3
                } else {
                    b
                };
                self.nodes[id].inner_start = a.min(b);
                self.nodes[id].inner_end = b;
                self.nodes[id].text = self.src[a.min(b)..b].trim().to_string();
                i = j;
                continue;
            }

            if let Some((level, p)) = atx(s) {
                let id = self.block("header", parent, &ls[i..i + 1]);
                let a = l.start + p;
                let mut b = l.start + s.trim_end().len();
                let content = &self.src[a.min(b)..b];
                let without = content.trim_end_matches('#');
                if without.len() != content.len()
                    && (without.is_empty() || without.ends_with(char::is_whitespace))
                {
                    b = a + without.trim_end().len();
                }
                self.nodes[id].level = level;
                self.inner(id, a.min(b), b);
                i += 1;
                continue;
            }

            if is_rule(s) {
                let id = self.block("rule", parent, &ls[i..i + 1]);
                self.nodes[id].inner_start = self.nodes[id].end;
                i += 1;
                continue;
            }

            if t.starts_with('>') {
                let mut j = i;
                let mut inner = Vec::new();
                while j < ls.len() {
                    let x = self.text(ls[j]);
                    let xt = x.trim_start();
                    if !xt.starts_with('>') {
                        break;
                    }
                    let mut p = ls[j].start + (x.len() - xt.len()) + 1;
                    if self.src[p..ls[j].end].starts_with(' ') {
                        p += 1;
                    }
                    inner.push(Line { start: p, ..ls[j] });
                    j += 1;
                }
                let id = self.block("quote", parent, &ls[i..j]);
                self.nodes[id].inner_start = inner[0].start;
                self.nodes[id].inner_end = ls[j - 1].end;
                self.blocks(&inner, Some(id), list_level);
                self.collect_text(id);
                i = j;
                continue;
            }

            if i + 1 < ls.len() && s.contains('|') && table_separator(self.text(ls[i + 1])) {
                let mut j = i + 2;
                while j < ls.len() {
                    let x = self.text(ls[j]);
                    if x.trim().is_empty() || !x.contains('|') {
                        break;
                    }
                    j += 1;
                }
                let id = self.block("table", parent, &ls[i..j]);
                for k in i..j {
                    if k == i + 1 {
                        continue;
                    }
                    let row = self.block("row", Some(id), &ls[k..k + 1]);
                    self.table_cells(row, ls[k]);
                    self.collect_text(row);
                }
                self.collect_text(id);
                i = j;
                continue;
            }

            if let Some((_, ordered)) = list_marker(t) {
                let base = indent(s);
                let mut j = i;
                let mut end = i;
                while j < ls.len() {
                    let x = self.text(ls[j]);
                    if x.trim().is_empty() {
                        j += 1;
                        continue;
                    }
                    let xi = indent(x);
                    let xt = x.trim_start();
                    if xi > base {
                        j += 1;
                        end = j;
                        continue;
                    }
                    if xi == base
                        || (xi < base && xi + 1 >= base && list_marker(xt).is_some() && false)
                    {
                        if !is_rule(x) {
                            if let Some((_, o)) = list_marker(xt) {
                                if o == ordered {
                                    j += 1;
                                    end = j;
                                    continue;
                                }
                            }
                        }
                    }
                    break;
                }
                if end == i {
                    end = i + 1;
                }
                let list = self.block("list", parent, &ls[i..end]);
                self.nodes[list].level = list_level + 1;
                self.nodes[list].ordered = ordered;
                let mut k = i;
                while k < end {
                    let x = self.text(ls[k]);
                    if x.trim().is_empty() {
                        k += 1;
                        continue;
                    }
                    let mut e = k + 1;
                    let mut item_end = k + 1;
                    while e < end {
                        let y = self.text(ls[e]);
                        if y.trim().is_empty() {
                            e += 1;
                            continue;
                        }
                        if indent(y) <= base {
                            break;
                        }
                        e += 1;
                        item_end = e;
                    }
                    self.list_item(&ls[k..item_end], list, list_level + 1, ordered);
                    k = item_end;
                }
                self.collect_text(list);
                i = end;
                continue;
            }

            if indent(s) >= 4 && list_level == 0 {
                let mut j = i + 1;
                while j < ls.len()
                    && (self.text(ls[j]).trim().is_empty() || indent(self.text(ls[j])) >= 4)
                {
                    j += 1;
                }
                while j > i + 1 && self.text(ls[j - 1]).trim().is_empty() {
                    j -= 1;
                }
                let id = self.block("code", parent, &ls[i..j]);
                self.nodes[id].text =
                    self.src[self.nodes[id].start..self.nodes[id].end].to_string();
                i = j;
                continue;
            }

            // Paragraph or setext heading.
            let mut j = i + 1;
            let mut heading = None;
            while j < ls.len() {
                let x = self.text(ls[j]);
                if x.trim().is_empty() {
                    break;
                }
                if let Some(level) = setext(x) {
                    heading = Some(level);
                    break;
                }
                if self.starts_block(ls, j) {
                    break;
                }
                j += 1;
            }
            if let Some(level) = heading {
                let id = self.block("header", parent, &ls[i..j + 1]);
                self.nodes[id].level = level;
                self.inner(id, l.start + lead, ls[j - 1].end);
                i = j + 1;
            } else {
                let id = self.block("paragraph", parent, &ls[i..j]);
                self.inner(id, l.start + lead, ls[j - 1].end);
                i = j;
            }
        }
    }

    fn list_item(&mut self, ls: &[Line], list: usize, level: usize, ordered: bool) {
        let l = ls[0];
        let s = self.text(l);
        let t = s.trim_start();
        let lead = s.len() - t.len();
        let (marker, _) = list_marker(t).unwrap_or((0, ordered));
        let task = self.tasks.get(&l.num).cloned();
        let kind = if task.is_some() { "task" } else { "item" };
        let id = self.block(kind, Some(list), ls);
        self.nodes[id].level = level;
        self.nodes[id].ordered = ordered;
        let mut content = l.start + lead + marker;
        if task.is_some() {
            if let Some(m) = tmd_core::todo::task_marker_index(&self.src[l.start..l.end]) {
                content = l.start + m + 2;
                while content < l.end && matches!(self.src.as_bytes()[content], b' ' | b'\t') {
                    content += 1;
                }
            }
        }
        self.nodes[id].task = task;
        self.nodes[id].inner_start = content;
        self.nodes[id].inner_end = ls[ls.len() - 1].end;
        let first_text = self.inline(id, content, l.end);
        if ls.len() > 1 {
            // Continuation paragraphs and nested blocks.
            let rest = &ls[1..];
            self.blocks(rest, Some(id), level);
        }
        let mut parts = vec![first_text];
        for &c in &self.children[id] {
            if matches!(
                self.nodes[c].kind,
                "list" | "paragraph" | "code" | "quote" | "table" | "header"
            ) {
                parts.push(self.nodes[c].text.clone());
            }
        }
        self.nodes[id].text = join_text(parts);
    }

    fn table_cells(&mut self, row: usize, l: Line) {
        let s = self.text(l);
        let b = s.as_bytes();
        let mut bounds = Vec::new();
        let mut start = 0;
        let mut i = 0;
        while i < b.len() {
            if b[i] == b'\\' {
                i += 2;
                continue;
            }
            if b[i] == b'`' {
                if let Some(n) = s[i + 1..].find('`') {
                    i += n + 2;
                    continue;
                }
            }
            if b[i] == b'|' {
                bounds.push((start, i));
                start = i + 1;
            }
            i += 1;
        }
        bounds.push((start.min(b.len()), b.len()));
        if bounds
            .first()
            .is_some_and(|&(a, z)| s[a..z].trim().is_empty())
        {
            bounds.remove(0);
        }
        if bounds
            .last()
            .is_some_and(|&(a, z)| s[a..z].trim().is_empty())
        {
            bounds.pop();
        }
        for (a, z) in bounds {
            let cell = &s[a..z];
            let left = cell.len() - cell.trim_start().len();
            let right = cell.trim_end().len().max(left);
            let id = self.add(
                "cell",
                Some(row),
                l.start + a + left,
                l.start + a + right,
                l.num,
            );
            self.inner(id, l.start + a + left, l.start + a + right);
        }
    }

    fn collect_text(&mut self, id: usize) {
        let parts = self.children[id]
            .iter()
            .map(|&c| self.nodes[c].text.clone())
            .collect();
        self.nodes[id].text = join_text(parts);
    }

    fn find_close(&self, from: usize, end: usize, delim: &str) -> Option<usize> {
        let s = self.src;
        let mut i = from;
        while i < end {
            if s[i..end].starts_with('\\') {
                i += 1;
                if i < end {
                    i += s[i..].chars().next().unwrap().len_utf8();
                }
                continue;
            }
            if s[i..end].starts_with(delim) {
                // For a single delimiter, skip doubled delimiters that form nested emphasis.
                if (delim == "*" || delim == "_") && s[i..end].starts_with(&delim.repeat(2)) {
                    let double = delim.repeat(2);
                    if let Some(n) = s[i + 2..end].find(&double) {
                        i += 2 + n + 2;
                        continue;
                    }
                }
                return Some(i);
            }
            i += s[i..].chars().next().unwrap().len_utf8();
        }
        None
    }

    fn inline(&mut self, parent: usize, start: usize, end: usize) -> String {
        let s = self.src;
        let mut out = String::new();
        let mut i = start;
        while i < end {
            let rest = &s[i..end];
            let c = rest.chars().next().unwrap();

            if c == '\\' {
                if let Some(n) = rest[1..].chars().next() {
                    if n.is_ascii_punctuation() {
                        out.push(n);
                        i += 1 + n.len_utf8();
                        continue;
                    }
                }
            }

            if c == '`' {
                let n = rest.bytes().take_while(|&b| b == b'`').count();
                let delim = &rest[..n];
                let mut search = i + n;
                let mut found = None;
                while let Some(p) = s[search..end].find(delim) {
                    let a = search + p;
                    let run = s[a..end].bytes().take_while(|&b| b == b'`').count();
                    if run == n {
                        found = Some(a);
                        break;
                    }
                    search = a + run;
                }
                if let Some(a) = found {
                    let id = self.add("code", Some(parent), i, a + n, self.line_at(i));
                    self.nodes[id].inner_start = i + n;
                    self.nodes[id].inner_end = a;
                    let text = s[i + n..a].to_string();
                    self.nodes[id].text = text.clone();
                    out.push_str(&text);
                    i = a + n;
                    continue;
                }
                out.push_str(delim);
                i += n;
                continue;
            }

            if c == '[' || (c == '!' && rest[1..].starts_with('[')) {
                let image = c == '!';
                let open = if image { i + 1 } else { i };
                if let Some(close) = self.find_close(open + 1, end, "]") {
                    if s[close + 1..end].starts_with('(') {
                        let mut depth = 0;
                        let mut finish = None;
                        for (p, ch) in s[close + 1..end].char_indices() {
                            if ch == '(' {
                                depth += 1;
                            } else if ch == ')' {
                                depth -= 1;
                                if depth == 0 {
                                    finish = Some(close + 1 + p);
                                    break;
                                }
                            }
                        }
                        if let Some(f) = finish {
                            let id = self.add(
                                if image { "image" } else { "link" },
                                Some(parent),
                                i,
                                f + 1,
                                self.line_at(i),
                            );
                            self.nodes[id].inner_start = open + 1;
                            self.nodes[id].inner_end = close;
                            let dest = s[close + 2..f].trim();
                            let url = dest
                                .split_whitespace()
                                .next()
                                .unwrap_or("")
                                .trim_start_matches('<')
                                .trim_end_matches('>')
                                .to_string();
                            self.nodes[id].url = Some(url);
                            let text = self.inline(id, open + 1, close);
                            self.nodes[id].text = text.clone();
                            out.push_str(&text);
                            i = f + 1;
                            continue;
                        }
                    }
                }
            }

            if c == '<' {
                if rest.starts_with("<u>") {
                    if let Some(p) = rest[3..].find("</u>") {
                        let a = i + 3;
                        let b = a + p;
                        let id = self.add("underline", Some(parent), i, b + 4, self.line_at(i));
                        self.nodes[id].inner_start = a;
                        self.nodes[id].inner_end = b;
                        let text = self.inline(id, a, b);
                        self.nodes[id].text = text.clone();
                        out.push_str(&text);
                        i = b + 4;
                        continue;
                    }
                }
                if let Some(p) = rest.find('>') {
                    let inside = &rest[1..p];
                    if (inside.starts_with("http://")
                        || inside.starts_with("https://")
                        || inside.starts_with("mailto:"))
                        && !inside.contains(char::is_whitespace)
                    {
                        let id = self.add("link", Some(parent), i, i + p + 1, self.line_at(i));
                        self.nodes[id].inner_start = i + 1;
                        self.nodes[id].inner_end = i + p;
                        self.nodes[id].url = Some(inside.to_string());
                        self.nodes[id].text = inside.to_string();
                        out.push_str(inside);
                        i += p + 1;
                        continue;
                    }
                }
            }

            let mut matched = false;
            for (delim, kind) in [
                ("**", "bold"),
                ("__", "bold"),
                ("~~", "strike"),
                ("*", "italic"),
                ("_", "italic"),
            ] {
                if !rest.starts_with(delim) {
                    continue;
                }
                let a = i + delim.len();
                if a >= end || s[a..end].chars().next().unwrap().is_whitespace() {
                    continue;
                }
                if delim.starts_with('_')
                    && s[..i]
                        .chars()
                        .next_back()
                        .is_some_and(|p| p.is_alphanumeric())
                {
                    continue;
                }
                if let Some(b) = self.find_close(a, end, delim) {
                    if b > a {
                        let id = self.add(kind, Some(parent), i, b + delim.len(), self.line_at(i));
                        self.nodes[id].inner_start = a;
                        self.nodes[id].inner_end = b;
                        let text = self.inline(id, a, b);
                        self.nodes[id].text = text.clone();
                        out.push_str(&text);
                        i = b + delim.len();
                        matched = true;
                        break;
                    }
                }
            }
            if matched {
                continue;
            }

            if c == '\n' || c == '\r' {
                if !out.ends_with(' ') {
                    out.push(' ');
                }
            } else {
                out.push(c);
            }
            i += c.len_utf8();
        }
        out
    }

    fn line_at(&self, pos: usize) -> usize {
        self.src[..pos].bytes().filter(|&b| b == b'\n').count() + 1
    }
}

fn join_text(parts: Vec<String>) -> String {
    parts
        .into_iter()
        .filter(|p| !p.is_empty())
        .collect::<Vec<_>>()
        .join(" ")
}

pub fn parse(file: &str, source: &str) -> Ast {
    let doc = tmd_core::parse(source);
    let mut lines = Vec::new();
    let mut pos = 0;
    for (i, raw) in source.split_inclusive('\n').enumerate() {
        let mut end = pos + raw.len();
        if source[pos..end].ends_with('\n') {
            end -= 1;
        }
        if end > pos && source.as_bytes()[end - 1] == b'\r' {
            end -= 1;
        }
        lines.push(Line {
            start: pos,
            end,
            num: i + 1,
        });
        pos += raw.len();
    }

    let mut first = 0;
    let mut document_tags = Vec::new();
    if lines
        .first()
        .is_some_and(|l| source[l.start..l.end].trim_start_matches('\u{feff}') == "---")
    {
        if let Some(k) = (1..lines.len()).find(|&k| &source[lines[k].start..lines[k].end] == "---")
        {
            first = k + 1;
            let mut in_tags = false;
            for l in &lines[1..k] {
                let s = &source[l.start..l.end];
                if let Some(v) = s.strip_prefix("tags:") {
                    in_tags = true;
                    for t in v
                        .trim()
                        .trim_start_matches('[')
                        .trim_end_matches(']')
                        .split(',')
                    {
                        let t = t.trim().trim_matches(['"', '\'']).trim_start_matches('#');
                        if !t.is_empty() {
                            document_tags.push(t.to_string());
                        }
                    }
                } else if in_tags && s.trim_start().starts_with("- ") {
                    document_tags.push(
                        s.trim_start()[2..]
                            .trim()
                            .trim_matches(['"', '\''])
                            .trim_start_matches('#')
                            .to_string(),
                    );
                } else if !s.trim().is_empty() {
                    in_tags = false;
                }
            }
        }
    }

    let mut b = Builder {
        src: source,
        nodes: Vec::new(),
        children: Vec::new(),
        roots: Vec::new(),
        tasks: doc.tasks.iter().map(|t| (t.line, t.clone())).collect(),
    };
    b.blocks(&lines[first..], None, 0);

    // A heading contains the following content up to the next heading of the
    // same or a higher level within the same container.
    let mut containers: Vec<(Option<usize>, Vec<usize>)> = vec![(None, b.roots.clone())];
    containers.extend(
        b.children
            .iter()
            .enumerate()
            .map(|(i, c)| (Some(i), c.clone())),
    );
    let mut regrouped = false;
    for (container, children) in &containers {
        if children.iter().any(|&c| b.nodes[c].kind == "header") {
            regrouped = true;
            let mut headers: Vec<usize> = Vec::new();
            for &c in children {
                if b.nodes[c].kind == "header" {
                    while headers
                        .last()
                        .is_some_and(|&h| b.nodes[h].level >= b.nodes[c].level)
                    {
                        headers.pop();
                    }
                    b.nodes[c].parent = headers.last().copied().or(*container);
                    headers.push(c);
                } else if let Some(&h) = headers.last() {
                    b.nodes[c].parent = Some(h);
                }
            }
        }
    }
    if regrouped {
        let mut original = Vec::with_capacity(b.nodes.len());
        let mut stack: Vec<usize> = b.roots.iter().rev().copied().collect();
        while let Some(n) = stack.pop() {
            original.push(n);
            stack.extend(b.children[n].iter().rev().copied());
        }
        b.roots.clear();
        for c in &mut b.children {
            c.clear();
        }
        for n in original {
            match b.nodes[n].parent {
                Some(p) => b.children[p].push(n),
                None => b.roots.push(n),
            }
        }
    }

    // Flatten into depth-first preorder.
    let mut order = Vec::with_capacity(b.nodes.len());
    let mut stack: Vec<usize> = b.roots.iter().rev().copied().collect();
    while let Some(n) = stack.pop() {
        order.push(n);
        stack.extend(b.children[n].iter().rev().copied());
    }
    let mut map = vec![0; b.nodes.len()];
    for (new, &old) in order.iter().enumerate() {
        map[old] = new;
    }
    let mut nodes: Vec<Node> = order.iter().map(|&old| b.nodes[old].clone()).collect();
    for n in &mut nodes {
        n.parent = n.parent.map(|p| map[p]);
    }

    let mut counts: HashMap<Option<usize>, usize> = HashMap::new();
    for i in 0..nodes.len() {
        let c = counts.entry(nodes[i].parent).or_insert(0);
        nodes[i].index = *c;
        *c += 1;
        let mut end = i + 1;
        while end < nodes.len() {
            let mut p = nodes[end].parent;
            let mut inside = false;
            while let Some(x) = p {
                if x == i {
                    inside = true;
                    break;
                }
                if x < i {
                    break;
                }
                p = nodes[x].parent;
            }
            if !inside {
                break;
            }
            end += 1;
        }
        nodes[i].subtree_end = end;
    }

    let outline: HashMap<usize, String> = tmd_core::outline::outline(&doc)
        .into_iter()
        .map(|n| (n.line, n.number))
        .collect();

    let mut headers: Vec<(usize, usize)> = Vec::new(); // (level, index)
    let mut header_counts = [0usize; 6];
    for i in 0..nodes.len() {
        if nodes[i].kind == "header" {
            let level = nodes[i].level;
            while headers.last().is_some_and(|&(l, _)| l >= level) {
                headers.pop();
            }
            headers.push((level, header_counts[level - 1]));
            header_counts[level - 1] += 1;
        }
        nodes[i].header_level = headers.last().map(|h| h.0).unwrap_or(0);
        for &(level, idx) in &headers {
            nodes[i].h_index[level - 1] = Some(idx);
        }

        let own = if let Some(t) = &nodes[i].task {
            t.tags.clone()
        } else if nodes[i].kind == "header" {
            labels(&source[nodes[i].inner_start..nodes[i].inner_end], '#')
        } else if matches!(nodes[i].kind, "paragraph" | "item") {
            labels(
                &source[nodes[i].start..lines[nodes[i].line - 1].end.max(nodes[i].start)],
                '#',
            )
        } else {
            Vec::new()
        };
        let mut tags = own;
        let mut assignees = nodes[i]
            .task
            .as_ref()
            .map(|t| t.assignees.clone())
            .unwrap_or_default();
        let mut private = nodes[i].task.as_ref().is_some_and(|t| has_private(&t.raw));
        let mut p = nodes[i].parent;
        while let Some(x) = p {
            if nodes[x].kind == "header" {
                for t in &nodes[x].tags {
                    if !tags.contains(t) {
                        tags.push(t.clone());
                    }
                }
                let h = &source[nodes[x].inner_start..nodes[x].inner_end];
                for a in labels(h, '@') {
                    if !assignees.contains(&a) {
                        assignees.push(a);
                    }
                }
            }
            if nodes[x].kind == "task" && nodes[x].private {
                private = true;
            }
            p = nodes[x].parent;
        }
        nodes[i].tags = tags;
        nodes[i].assignees = assignees;
        nodes[i].private = private;
        if nodes[i].task.is_some() {
            nodes[i].outline = outline.get(&nodes[i].line).cloned().unwrap_or_default();
        }
    }

    Ast {
        file: file.to_string(),
        source: source.to_string(),
        nodes,
        document_tags,
    }
}

fn has_private(raw: &str) -> bool {
    raw.match_indices('{').any(|(i, _)| {
        raw[i + 1..].find('}').is_some_and(|e| {
            raw[i + 1..i + 1 + e]
                .split_whitespace()
                .any(|w| w == ".private")
        })
    })
}

impl Ast {
    /// Nodes that directly carry the given tag.
    pub fn tag_roots(&self, tag: &str) -> Vec<usize> {
        let tag = tag.to_lowercase();
        let matches = |x: &String| x.to_lowercase() == tag;
        (0..self.nodes.len())
            .filter(|&i| {
                let n = &self.nodes[i];
                if let Some(t) = &n.task {
                    t.tags.iter().any(matches)
                } else if n.kind == "header" {
                    labels(self.inner(i), '#').iter().any(matches)
                } else if matches!(n.kind, "paragraph" | "item") {
                    let first = self.outer(i).lines().next().unwrap_or("");
                    labels(first, '#').iter().any(matches)
                } else {
                    false
                }
            })
            .collect()
    }

    pub fn document_has_tag(&self, tag: &str) -> bool {
        self.document_tags
            .iter()
            .any(|t| t.to_lowercase() == tag.to_lowercase())
    }

    /// Nodes selected by a tag source: tagged nodes and all their descendants.
    pub fn tagged(&self, tag: &str) -> Vec<usize> {
        if self.document_has_tag(tag) {
            return (0..self.nodes.len()).collect();
        }
        let mut selected = vec![false; self.nodes.len()];
        for i in self.tag_roots(tag) {
            for v in &mut selected[i..self.nodes[i].subtree_end] {
                *v = true;
            }
        }
        (0..self.nodes.len()).filter(|&i| selected[i]).collect()
    }
}
