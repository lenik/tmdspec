// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

//! Estimate query cost by scanning individual sources without executing joins.

use crate::ast::Ast;
use crate::query::*;
use serde_json::{json, Value as Json};
use std::collections::{HashMap, HashSet};

/// Queries estimated to require more operations than this need confirmation
/// in interactive environments.
pub const COST_THRESHOLD: f64 = 50_000.0;

fn bounded(n: f64) -> f64 {
    if n.is_finite() {
        n.min(1e300)
    } else {
        1e300
    }
}

fn number(n: f64) -> Json {
    let n = bounded(n).ceil();
    if n <= 9_007_199_254_740_991.0 {
        json!(n as u64)
    } else {
        json!(n)
    }
}

fn frequencies(e: &Engine, q: &Query, refs: &[NodeRef], field: &str) -> HashMap<String, f64> {
    let (_, base) = resolve_name(q, field);
    let mut out: HashMap<String, f64> = HashMap::new();
    for &r in refs {
        let v = e.node_value(r, base);
        if v != Value::Null {
            *out.entry(format!("{v:?}")).or_default() += 1.0;
        }
    }
    out
}

impl Engine {
    /// Analyze a query without producing joined rows or changing documents.
    pub fn describe(
        &mut self,
        q: &Query,
        mut load: impl FnMut(&str) -> Result<Vec<Ast>>,
    ) -> Result<Json> {
        self.describe_dyn(q, &mut load)
    }

    fn describe_dyn(
        &mut self,
        q: &Query,
        load: &mut dyn FnMut(&str) -> Result<Vec<Ast>>,
    ) -> Result<Json> {
        let previous = self.estimating;
        self.estimating = true;
        let result = self.describe_inner(q, &mut *load);
        self.estimating = previous;
        let mut plan = result?;

        let mut subs = Vec::new();
        for c in q
            .condition
            .iter()
            .chain(q.having.iter())
            .chain(q.sources.iter().filter_map(|s| s.on.as_ref()))
        {
            collect_query_subqueries(c, &mut subs);
        }
        for args in subs {
            let sub = parse(&args, q.tmd)?;
            let child = Engine::new().describe_dyn(&sub, &mut *load)?;
            let extra = child["estimated_cost"].as_f64().unwrap_or(0.0);
            let total = plan["estimated_cost"].as_f64().unwrap_or(0.0) + extra;
            plan["estimated_cost"] = json!(total as u64);
            if total > COST_THRESHOLD || child["expensive"].as_bool().unwrap_or(false) {
                plan["expensive"] = json!(true);
            }
            if let Some(steps) = child["steps"].as_array() {
                if let Some(all) = plan["steps"].as_array_mut() {
                    all.extend(steps.iter().cloned());
                }
            }
            if let Some(warnings) = child["warnings"].as_array() {
                if let Some(all) = plan["warnings"].as_array_mut() {
                    all.extend(warnings.iter().cloned());
                }
            }
        }
        if let Some(steps) = plan["steps"].as_array_mut() {
            for step in steps {
                if let Some(source) = step["source"].as_str() {
                    if source.contains("$locate:") {
                        let shown = display_sources(source);
                        step["source"] = json!(shown);
                    }
                }
            }
        }
        Ok(plan)
    }

    fn describe_inner(
        &mut self,
        q: &Query,
        mut load: impl FnMut(&str) -> Result<Vec<Ast>>,
    ) -> Result<Json> {
        self.validate_conditions(q)?;
        let outer = q.sources.iter().skip(1).any(|s| s.join != JoinKind::Inner);
        let mut cache: HashMap<String, Vec<usize>> = HashMap::new();
        let mut by_file: HashMap<String, usize> = HashMap::new();
        let mut sets: Vec<Vec<NodeRef>> = Vec::new();
        let mut steps = Vec::new();
        let mut warnings: Vec<String> = Vec::new();
        let mut cost = 0.0;

        let mut local = Vec::new();
        if let Some(c) = &q.condition {
            collect_local(c, &mut local);
        }

        for (si, source) in q.sources.iter().enumerate() {
            let mut refs = Vec::new();
            let mut seen = HashSet::new();
            let mut documents = HashSet::new();
            for name in &source.names {
                if !cache.contains_key(name) {
                    let mut ids = Vec::new();
                    for d in load(name)? {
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
                    cache.insert(name.clone(), ids);
                }
                for &d in &cache[name] {
                    documents.insert(d);
                    let ast = &self.docs[d];
                    let nodes = match name.strip_prefix('#') {
                        Some(tag) => ast.tagged(tag),
                        None => (0..ast.nodes.len()).collect(),
                    };
                    for node in nodes {
                        if q.tmd && ast.nodes[node].kind != "task" {
                            continue;
                        }
                        let r = NodeRef { doc: d, node };
                        if seen.insert(r) {
                            refs.push(r);
                        }
                    }
                }
            }
            let scanned = refs.len();
            cost += scanned as f64;
            if !outer {
                let mut kept = Vec::new();
                for r in refs {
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
                        kept.push(r);
                    }
                }
                refs = kept;
            }
            steps.push(json!({
                "operation": "scan",
                "source": source.names.join(", "),
                "alias": source.alias,
                "documents": documents.len(),
                "scanned_nodes": scanned,
                "estimated_rows": refs.len(),
                "cost": scanned,
                "prefiltered": !outer && local.iter().any(|c| condition_slot(q, c) == Some(si)),
            }));
            sets.push(refs);
        }

        let mut rows = sets.first().map(Vec::len).unwrap_or(0) as f64;
        for si in 1..q.sources.len() {
            let source = &q.sources[si];
            let right = sets[si].len() as f64;
            let left = rows;
            let (algorithm, comparisons, mut output) =
                if let Some((lk, rk)) = source.on.as_ref().and_then(|c| self.join_keys(q, c, si)) {
                    let (ls, _) = resolve_name(q, &lk);
                    let lf = frequencies(self, q, &sets[ls], &lk);
                    let rf = frequencies(self, q, &sets[si], &rk);
                    let base = sets[ls].len() as f64;
                    let pairs: f64 = lf
                        .iter()
                        .map(|(k, n)| n * rf.get(k).copied().unwrap_or(0.0))
                        .sum();
                    let pairs = if base > 0.0 { pairs * left / base } else { 0.0 };
                    ("hash join", left + right + pairs, pairs)
                } else if let Some(on) = &source.on {
                    let pairs = left * right;
                    // Sample pairs to estimate how many rows a non-equality join retains.
                    let l = &sets[si - 1];
                    let r = &sets[si];
                    let total = l.len().saturating_mul(r.len());
                    let samples = total.min(256);
                    let mut matched = 0;
                    for k in 0..samples {
                        let index = if samples == total {
                            k
                        } else {
                            // Spread samples across both inputs.
                            let li = (k * l.len() / samples).min(l.len() - 1);
                            let ri = (k * 37 + k / 7) % r.len();
                            li * r.len() + ri
                        };
                        let li = index / r.len();
                        let ri = index % r.len();
                        let mut row = vec![None; si + 1];
                        row[si - 1] = Some(l[li]);
                        row[si] = Some(r[ri]);
                        if self.eval(q, &row, on)? {
                            matched += 1;
                        }
                    }
                    let output = if !sampled_slots(q, on, si) {
                        // The sample cannot represent conditions on earlier sources.
                        pairs
                    } else if samples == 0 {
                        0.0
                    } else if matched == 0 {
                        // A small sample may miss matching rows.
                        if samples == total {
                            0.0
                        } else {
                            (pairs / samples as f64).ceil()
                        }
                    } else {
                        (pairs * matched as f64 / samples as f64).ceil()
                    };
                    ("nested loop join", pairs, output)
                } else {
                    let pairs = left * right;
                    ("cartesian product", pairs, pairs)
                };
            let kind = match source.join {
                JoinKind::Inner => "inner",
                JoinKind::Left => "left",
                JoinKind::Right => "right",
                JoinKind::Full => "full",
            };
            if matches!(source.join, JoinKind::Left | JoinKind::Full) {
                output = output.max(left);
            }
            if matches!(source.join, JoinKind::Right | JoinKind::Full) {
                output = output.max(right);
            }
            let comparisons = bounded(comparisons);
            output = bounded(output);
            cost = bounded(cost + comparisons);
            if comparisons > COST_THRESHOLD {
                warnings.push(format!(
                    "{} with {} examines approximately {} pairs",
                    algorithm,
                    source
                        .alias
                        .clone()
                        .unwrap_or_else(|| source.names.join(", ")),
                    format_count(comparisons)
                ));
            }
            steps.push(json!({
                "operation": algorithm,
                "join": kind,
                "source": source.names.join(", "),
                "alias": source.alias,
                "left_rows": number(left),
                "right_rows": number(right),
                "estimated_rows": number(output),
                "cost": number(comparisons),
            }));
            rows = output;
        }

        if q.condition.is_some() {
            cost = bounded(cost + rows);
            steps.push(json!({
                "operation": "filter",
                "estimated_rows": number(rows),
                "cost": number(rows),
            }));
        }
        if !q.group.is_empty() {
            cost = bounded(cost + rows);
            steps.push(json!({
                "operation": "group by",
                "estimated_rows": number(rows),
                "cost": number(rows),
            }));
        }
        if !q.sort.is_empty() {
            let c = bounded(rows * rows.max(2.0).log2());
            cost = bounded(cost + c);
            steps.push(json!({
                "operation": "order by",
                "estimated_rows": number(rows),
                "cost": number(c),
            }));
        }
        if q.distinct {
            cost = bounded(cost + rows);
            steps.push(json!({
                "operation": "distinct",
                "estimated_rows": number(rows),
                "cost": number(rows),
            }));
        }
        if q.offset > 0 {
            rows = (rows - q.offset as f64).max(0.0);
            steps.push(json!({
                "operation": "offset",
                "estimated_rows": number(rows),
                "cost": 0,
            }));
        }
        if let Some(limit) = q.limit {
            rows = rows.min(limit as f64);
            steps.push(json!({
                "operation": "limit",
                "estimated_rows": number(rows),
                "cost": 0,
            }));
        }
        let expensive = cost > COST_THRESHOLD;
        if expensive && warnings.is_empty() {
            warnings.push(format!(
                "the query requires approximately {} operations",
                format_count(cost)
            ));
        }
        Ok(json!({
            "action": q.action,
            "estimated_cost": number(cost),
            "estimated_rows": number(rows),
            "threshold": number(COST_THRESHOLD),
            "expensive": expensive,
            "warnings": warnings,
            "steps": steps,
        }))
    }
}

fn sampled_slots(q: &Query, c: &Cond, si: usize) -> bool {
    let valid = |s: usize| s == si - 1 || s == si;
    match c {
        Cond::And(a, b) | Cond::Or(a, b) => sampled_slots(q, a, si) && sampled_slots(q, b, si),
        Cond::Not(a) => sampled_slots(q, a, si),
        Cond::Test(f) | Cond::Subquery(f, _) => valid(resolve_name(q, f).0),
        Cond::Tag(_) | Cond::Assignee(_) | Cond::Id(_) => valid(0),
        Cond::Compare(f, _, rhs) => {
            valid(resolve_name(q, f).0)
                && match rhs {
                    Operand::Field(r) => valid(resolve_name(q, r).0),
                    _ => true,
                }
        }
    }
}

fn format_count(n: f64) -> String {
    if n < 1e15 {
        format!("{}", n.ceil() as u64)
    } else {
        format!("{n:.3e}")
    }
}

/// Render a cost analysis as Markdown.
pub fn render(plan: &Json) -> String {
    let mut out = String::from("# Query plan\n\n");
    out.push_str("| Step | Operation | Source | Estimated rows | Cost |\n");
    out.push_str("| --- | --- | --- | ---: | ---: |\n");
    if let Some(steps) = plan["steps"].as_array() {
        for (i, s) in steps.iter().enumerate() {
            let mut operation = s["operation"].as_str().unwrap_or("").to_string();
            if let Some(j) = s["join"].as_str() {
                operation = format!("{operation} ({j})");
            }
            let mut source = s["source"].as_str().unwrap_or("").to_string();
            if let Some(a) = s["alias"].as_str() {
                source.push_str(&format!(" {a}"));
            }
            source = source.replace('|', "\\|");
            out.push_str(&format!(
                "| {} | {} | {} | {} | {} |\n",
                i + 1,
                operation,
                source,
                s["estimated_rows"],
                s["cost"]
            ));
        }
    }
    out.push_str(&format!(
        "\n- Estimated cost: {}\n- Estimated rows: {}\n- Threshold: {}\n",
        plan["estimated_cost"], plan["estimated_rows"], plan["threshold"]
    ));
    if let Some(ws) = plan["warnings"].as_array() {
        for w in ws {
            out.push_str(&format!("- Warning: {}\n", w.as_str().unwrap_or("")));
        }
    }
    out
}

fn collect_query_subqueries(c: &Cond, out: &mut Vec<Vec<String>>) {
    match c {
        Cond::And(a, b) | Cond::Or(a, b) => {
            collect_query_subqueries(a, out);
            collect_query_subqueries(b, out);
        }
        Cond::Not(a) => collect_query_subqueries(a, out),
        Cond::Subquery(_, args) => out.push(args.clone()),
        _ => {}
    }
}

fn display_sources(source: &str) -> String {
    let mut out = String::new();
    let mut rest = source;
    while let Some(i) = rest.find("$locate:") {
        out.push_str(&rest[..i]);
        let encoded = &rest[i + "$locate:".len()..];
        let mut stream = serde_json::Deserializer::from_str(encoded).into_iter::<Vec<String>>();
        match stream.next() {
            Some(Ok(criteria)) => {
                out.push_str(&crate::locate::display(&criteria));
                rest = &encoded[stream.byte_offset()..];
            }
            _ => {
                out.push_str(&rest[i..]);
                return out;
            }
        }
    }
    out.push_str(rest);
    out
}
