'use strict';

const { fields, aliases, directives, directiveAliases, css } = require('./vocabulary');

const LIST = /^([ \t]*)((?:>[ \t]*)*)([-*+]|[0-9]+[.)])[ \t]+(.*)$/;
const TASK = /^([ \t]*(?:>[ \t]*)*)([-*+]|[0-9]+[.)])[ \t]+\[(.)\](?=[ \t]|$)(.*)$/;
const ATTR = /\{(?:[^{}"']|"[^"]*"|'[^']*')*\}/y;
const FIELD = /\[[ \t]*([A-Za-z_][A-Za-z0-9_-]*)[ \t]*::[^\[\]\n]*\]/y;

function task(line) {
  const m = TASK.exec(line);
  if (!m) return null;
  return { state: m[3], bodyStart: line.length - m[4].length, valid: [' ', 'x', '-', '/'].includes(m[3]), checkboxStart: line.indexOf('[', m[1].length + m[2].length) };
}

function stripQuotes(line) {
  const m = /^[ \t]*((?:>[ \t]*)*)/.exec(line);
  const prefix = m[0];
  return { quotes: (prefix.match(/>/g) || []).length, rest: line.slice(prefix.length), prefix };
}

function heading(line) {
  const { rest } = stripQuotes(line);
  const m = /^(#{1,6})(?:[ \t]+(.*)|[ \t]*)$/.exec(rest);
  return m ? { level: m[1].length, title: (m[2] || '').replace(/[ \t]+#+[ \t]*$/, '').trim() } : null;
}

function indentOf(line) {
  let n = 0;
  for (const c of line) {
    if (c === ' ') n += 1;
    else if (c === '\t') n += 2;
    else break;
  }
  return n;
}

// Classify lines so completion and folding ignore literal blocks.
function analyze(input) {
  const lines = Array.isArray(input) ? input : input.split(/\r?\n/);
  const kinds = new Array(lines.length).fill('text');
  const blocks = [];
  let i = 0;
  if (lines.length && /^\uFEFF?---[ \t]*$/.test(lines[0])) {
    let end = 1;
    while (end < lines.length && !/^(?:---|\.\.\.)[ \t]*$/.test(lines[end])) end++;
    if (end < lines.length) {
      blocks.push({ kind: 'frontmatter', start: 0, end });
      for (let j = 0; j <= end; j++) kinds[j] = 'frontmatter';
      i = end + 1;
    }
  }
  for (; i < lines.length; i++) {
    const line = lines[i];
    const { rest } = stripQuotes(line);
    const fence = /^(`{3,}|~{3,})(.*)$/.exec(rest);
    if (fence) {
      const marker = fence[1];
      let end = i + 1;
      for (; end < lines.length; end++) {
        const close = stripQuotes(lines[end]).rest;
        const c = /^(`{3,}|~{3,})[ \t]*$/.exec(close);
        if (c && c[1][0] === marker[0] && c[1].length >= marker.length) break;
      }
      const last = Math.min(end, lines.length - 1);
      blocks.push({ kind: 'code', start: i, end: last });
      for (let j = i; j <= last; j++) kinds[j] = 'code';
      i = last;
      continue;
    }
    if (rest.startsWith('$$')) {
      let end = -1;
      if (rest.indexOf('$$', 2) !== -1) end = i;
      else {
        for (let j = i + 1; j < lines.length; j++) {
          if (lines[j].includes('$$')) { end = j; break; }
        }
      }
      if (end !== -1) {
        blocks.push({ kind: 'math', start: i, end });
        for (let j = i; j <= end; j++) kinds[j] = 'math';
        i = end;
        continue;
      }
    }
    // Find HTML comments outside inline code.
    const masked = maskInlineCode(line);
    const comment = /<!--/g;
    let c;
    while ((c = comment.exec(masked))) {
      const close = line.indexOf('-->', c.index + 4);
      if (close !== -1) {
        comment.lastIndex = close + 3;
        continue;
      }
      let end = i + 1;
      while (end < lines.length && !lines[end].includes('-->')) end++;
      const last = Math.min(end, lines.length - 1);
      blocks.push({ kind: 'comment', start: i, end: last });
      for (let j = i + 1; j <= last; j++) kinds[j] = 'comment';
      i = last;
      break;
    }
  }
  return { lines, kinds, blocks };
}

function maskInlineCode(line) {
  return line.replace(/(`+)(?!`)([\s\S]*?[^`])\1(?!`)|(`)([^`]*)\3/g, (s) => ' '.repeat(s.length));
}

function foldingRanges(input) {
  const { lines, kinds, blocks } = analyze(input);
  const result = [];
  const add = (start, end, kind) => {
    while (end > start && !lines[end].trim()) end--;
    if (end > start) result.push({ start, end, kind });
  };
  for (const b of blocks) add(b.start, b.end, b.kind === 'comment' ? 'comment' : 'region');

  const headings = [];
  for (let i = 0; i < lines.length; i++) {
    if (kinds[i] !== 'text') continue;
    const h = heading(lines[i]);
    if (h) {
      headings.push({ line: i, level: h.level });
    } else if (i > 0 && kinds[i - 1] === 'text' && lines[i - 1].trim() &&
               !LIST.test(lines[i - 1]) && !heading(lines[i - 1]) &&
               (i < 2 || !lines[i - 2].trim() || heading(lines[i - 2]))) {
      const s = /^ {0,3}(=+|-+)[ \t]*$/.exec(lines[i]);
      if (s) headings.push({ line: i - 1, level: s[1][0] === '=' ? 1 : 2, setext: true });
    }
  }
  const hs = [];
  for (const h of headings) {
    while (hs.length && hs[hs.length - 1].level >= h.level) {
      const prev = hs.pop();
      add(prev.line, h.line - 1, 'region');
    }
    hs.push(h);
  }
  for (const h of hs) add(h.line, lines.length - 1, 'region');

  const stack = [];
  const blockStarts = new Set(blocks.map((b) => b.start));
  const closeItem = (item, before) => {
    let end = before - 1;
    while (end > item.line) {
      const t = lines[end];
      if (t.trim() && !/^[ \t]*(?:>[ \t]*)+$/.test(t)) break;
      end--;
    }
    if (end > item.line) result.push({ start: item.line, end, kind: 'region' });
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    if (!line.trim()) continue;
    const q = stripQuotes(line);
    if (!q.rest.trim()) continue;

    // Content of literal blocks belongs to the enclosing list item.
    if (kinds[i] !== 'text' && !blockStarts.has(i)) {
      // Content of literal blocks belongs to the enclosing list item.
      continue;
    }
    if (kinds[i] === 'frontmatter') continue;

    const indent = indentOf(line) + (q.quotes ? indentOf(q.rest) : 0);
    const isHeading = !!heading(line);
    while (stack.length) {
      const top = stack[stack.length - 1];
      if (isHeading || q.quotes !== top.quotes || indent <= top.indent) closeItem(stack.pop(), i);
      else break;
    }
    if (kinds[i] !== 'text') continue;
    if (/^[ \t]*(?:(?:\*[ \t]*){3,}|(?:-[ \t]*){3,}|(?:_[ \t]*){3,})$/.test(line)) continue;
    const lm = LIST.exec(line);
    if (lm) stack.push({ line: i, indent, quotes: q.quotes });
  }
  while (stack.length) closeItem(stack.pop(), lines.length);

  // VS Code supports one folding range per starting line.
  const unique = new Map();
  for (const r of result) {
    const old = unique.get(r.start);
    if (!old || r.end > old.end) unique.set(r.start, r);
  }
  return [...unique.values()].sort((a, b) => a.start - b.start || b.end - a.end);
}

function slug(title) {
  return title
    .replace(/!\[[^\]]*\]\([^)]*\)/g, '')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[ \t]+\{[^{}]*\}[ \t]*$/, '')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, '')
    .trim()
    .replace(/\s+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function isProtected(lines, kinds, lineNo, col) {
  const line = lines[lineNo] || '';
  const before = line.slice(0, col);
  if (kinds[lineNo] === 'code' || kinds[lineNo] === 'math' || kinds[lineNo] === 'frontmatter') return true;
  if (kinds[lineNo] === 'comment') {
    const close = before.indexOf('-->');
    if (close === -1) return true;
  }
  const open = before.lastIndexOf('<!--');
  if (open !== -1 && before.indexOf('-->', open) === -1) {
    return !/^<!--[ \t]*tmd:/.test(before.slice(open));
  }
  // Odd number of unmatched backtick delimiters indicates inline code.
  const ticks = before.match(/`+/g) || [];
  let active = null;
  for (const t of ticks) {
    if (active === null) active = t;
    else if (active === t) active = null;
  }
  return active !== null;
}

const values = {
  priority: ['1', '2', '3', '4', '5'],
  est: ['15m', '30m', '1h', '1h30m', '2h', '1d'],
  spent: ['15m', '30m', '1h', '1h30m', '2h', '1d'],
  repeat: ['every day', 'every weekdays', 'every weekends', 'every week', 'every month', 'every mon,wed,fri', 'every 1st']
};
const dates = ['created', 'started', 'scheduled', 'due', 'completion', 'cancelled'];

function today() {
  const d = new Date();
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
}

function complete(input, lineNo, col, files = []) {
  const { lines, kinds } = analyze(input);
  const line = lines[lineNo] || '';
  const before = line.slice(0, col);
  const after = line.slice(col);
  const items = [];
  const openingFence = /^[ \t]*(?:>[ \t]*)*(`{3,}|~{3,})([A-Za-z]*)$/.exec(before);
  if (openingFence) {
    const previous = analyze([...lines.slice(0, lineNo), '']);
    if (previous.kinds[lineNo] !== 'text') return items;
    const start = col - openingFence[2].length;
    const end = col + /^[A-Za-z]*/.exec(after)[0].length;
    for (const lang of ['mermaid', 'sequence', 'flowchart', 'chart', 'text', 'markdown', 'javascript', 'typescript', 'python', 'bash', 'json']) {
      items.push({
        label: lang, insertText: lang, start, end, kind: 'value',
        detail: ['mermaid', 'sequence', 'flowchart', 'chart'].includes(lang) ? 'TMD diagram' : 'Code language',
        snippet: false
      });
    }
    return items;
  }
  if (isProtected(lines, kinds, lineNo, col)) return items;

  const add = (label, insertText, start, end, kind, detail, snippet = false) => {
    if (items.some((x) => x.label === label && x.start === start)) return;
    items.push({ label, insertText: insertText == null ? label : insertText, start, end, kind, detail, snippet });
  };
  const suffixEnd = (re) => {
    const m = re.exec(after);
    return col + (m ? m[0].length : 0);
  };

  const tags = new Set();
  const assignees = new Set();
  const ids = new Set();
  const anchors = [];
  const used = new Map();
  let section = 0;
  lines.forEach((l, i) => {
    if (kinds[i] !== 'text') return;
    const masked = maskInlineCode(l);
    const h = heading(l);
    if (h) {
      section++;
      const base = slug(h.title) || `section-${section}`;
      const count = (used.get(base) || 0) + 1;
      used.set(base, count);
      anchors.push({ anchor: count === 1 ? base : `${base}-${count}`, title: h.title });
    }
    for (const m of masked.matchAll(/(?<![A-Za-z0-9_./\-#])#([A-Za-z_][A-Za-z0-9_.-]*)/g)) tags.add(m[1]);
    for (const m of masked.matchAll(/(?<![A-Za-z0-9_./\-@])@([A-Za-z0-9][A-Za-z0-9_.-]*)/g)) assignees.add(m[1]);
    const t = task(l);
    if (t && t.valid) {
      const id = /[ \t]\^([A-Za-z0-9_-]+)[ \t]*$/.exec(l);
      if (id) ids.add(id[1]);
      for (const m of l.matchAll(/\[[ \t]*(tags|assignee)[ \t]*::([^\[\]]*)\]/g)) {
        for (let v of m[2].split(/[,\s]+/)) {
          v = v.replace(/^[#@]/, '');
          if (v) (m[1] === 'tags' ? tags : assignees).add(v);
        }
      }
    }
  });

  const directive = /<!--[ \t]*tmd:((?:(?!-->).)*)$/.exec(before);
  if (directive) {
    const content = directive[1];
    const val = /([A-Za-z_][\w]*)(?:\.[1-9])?[ \t]*=[ \t]*["']?([^\s;,"'=]*)$/.exec(content);
    if (val) {
      const key = val[1];
      const start = col - val[2].length;
      const end = suffixEnd(/^[^\s;,"']*/);
      if (Object.prototype.hasOwnProperty.call(directives, key)) {
        for (const v of directives[key]) add(v, v, start, end, 'value', `Value for ${key}`);
        if (key === 'css') {
          for (const f of files.filter((f) => /\.css$/i.test(f))) add(f, f, start, end, 'reference', 'Stylesheet');
        }
      }
      return items;
    }
    const word = /[\w.-]*$/.exec(before)[0];
    const start = col - word.length;
    const end = suffixEnd(/^[\w.-]*/);
    for (const [key, vals] of Object.entries(directives)) {
      const exists = after.slice(end - col).startsWith('=');
      add(key, exists ? key : `${key}=\${1|${vals.join(',')}|}`, start, end, 'field', 'TMD directive', !exists);
    }
    // CSS path is free-form; use a plain placeholder.
    const cssItem = items.find((x) => x.label === 'css');
    if (cssItem && cssItem.snippet) cssItem.insertText = 'css=${1:style.css}';
    return items;
  }

  const fence = /^[ \t]*(?:>[ \t]*)*(`{3,}|~{3,})([A-Za-z]*)$/.exec(before);
  if (fence) {
    const start = col - fence[2].length;
    for (const lang of ['mermaid', 'sequence', 'flowchart', 'chart', 'text', 'markdown', 'javascript', 'typescript', 'python', 'bash', 'json']) {
      add(lang, lang, start, suffixEnd(/^[A-Za-z]*/), 'value', ['mermaid', 'sequence', 'flowchart', 'chart'].includes(lang) ? 'TMD diagram' : 'Code language');
    }
    return items;
  }

  const wiki = /\[\[([^\[\]\n]*)$/.exec(before);
  if (wiki) {
    const content = wiki[1];
    if (content.includes('|')) return items;
    const close = after.startsWith(']]') ? '' : ']]';
    const hash = content.indexOf('#');
    if (hash !== -1) {
      const start = col - content.length + hash;
      const end = suffixEnd(/^[^\[\]|\n]*/);
      if (hash === 0) {
        for (const a of anchors) add('#' + a.anchor, '#' + a.anchor + close, start, end, 'reference', a.title);
      }
      return items;
    }
    const start = col - content.length;
    const end = suffixEnd(/^[^\[\]|\n]*/);
    for (const f of files) {
      if (/\.(tmd|md|markdown|html|txt)$/i.test(f)) {
        const target = f.replace(/\.tmd$/i, '');
        add(target, target + close, start, end, 'reference', 'Document');
      }
    }
    for (const a of anchors) add('#' + a.anchor, '#' + a.anchor + close, start, end, 'reference', a.title);
    return items;
  }

  const checkbox = /^[ \t]*(?:>[ \t]*)*(?:[-*+]|[0-9]+[.)])[ \t]+\[([^\]\n]?)$/.exec(before);
  if (checkbox) {
    const start = before.lastIndexOf('[');
    const end = after.startsWith(']') ? col + 1 : col;
    for (const [s, name] of [[' ', 'Open'], ['x', 'Done'], ['-', 'Closed'], ['/', 'Cancelled']]) {
      add(`[${s}]`, `[${s}]`, start, end, 'value', `${name} task`);
    }
    return items;
  }

  const t = task(line);
  if (t && col >= t.bodyStart) {
    const meta = /\[[ \t]*([A-Za-z_][A-Za-z0-9_-]*)[ \t]*::([^\[\]]*)$/.exec(before);
    if (meta) {
      const key = meta[1];
      const raw = meta[2];
      let partial = raw.replace(/^[ \t]+/, '');
      if (key === 'tags' || key === 'assignee') partial = raw.split(/[,\s]/).pop();
      const start = col - partial.length;
      let end = suffixEnd(key === 'tags' || key === 'assignee' ? /^[^,\]\s]*/ : /^[^\]\n]*/);
      if (key !== 'tags' && key !== 'assignee') {
        while (end > col && /[ \t]/.test(line[end - 1])) end--;
      }
      let vals = values[key] || [];
      if (dates.includes(key)) vals = [today()];
      if (key === 'tags') vals = [...tags];
      if (key === 'assignee') vals = [...assignees];
      for (const v of vals) add(v, v, start, end, 'value', fields[key]);
      return items;
    }
    const key = /(^|[ \t}\]])\[([ \t]*)([A-Za-z0-9_-]*)$/.exec(before);
    if (key) {
      const start = col - key[3].length;
      const end = suffixEnd(/^[A-Za-z0-9_-]*/);
      const rest = line.slice(end);
      const hasSeparator = /^[ \t]*::/.test(rest);
      for (const [name, detail] of Object.entries(fields)) {
        let insert = name;
        let snippet = false;
        let finish = end;
        if (!hasSeparator) {
          const placeholder = name === 'priority' ? '${1|1,2,3,4,5|}' :
            dates.includes(name) ? '${1:' + today() + '}' :
            name === 'repeat' ? '${1:every week}' :
            name === 'est' || name === 'spent' ? '${1:1h}' : '${1:value}';
          const leading = key[2] ? '' : ' ';
          insert = `${leading}${name}:: ${placeholder} `;
          snippet = true;
          if (rest.startsWith(']')) {
            if (rest.startsWith(']')) finish = end;
          } else insert += ']';
        }
        add(name, insert, start, finish, 'field', detail, snippet);
      }
      return items;
    }
  }

  const brace = /\{([^{}]*)$/.exec(before);
  if (brace) {
    const word = /[^\s{}]*$/.exec(brace[1])[0];
    const start = col - word.length;
    const end = suffixEnd(/^[^\s{}]*/);
    const image = /!\[[^\]]*\]\([^)]*\)(?:\{[^{}]*\})*\{[^{}]*$/.test(before);
    if (image) {
      add('width', 'width=${1:640}', start, end, 'field', 'Image width', true);
      add('height', 'height=${1:360}', start, end, 'field', 'Image height', true);
    }
    for (const c of ['private', 'highlight', 'important', 'rounded', 'shadow', 'border', 'left', 'center', 'right', 'icon', 'no-icon']) {
      add('.' + c, '.' + c, start, end, 'value', c === 'private' ? 'Private task' : 'CSS class');
    }
    for (const c of css) {
      if (image && (c === 'width' || c === 'height')) continue;
      const v = c === 'color' ? '#0a66c2' : c === 'priority' ? '1' : 'value';
      add(c, `${c}=\${1:${v}}`, start, end, 'field', 'Presentation attribute', true);
    }
    return items;
  }

  const tag = /(?:^|[^A-Za-z0-9_./\-#])#([A-Za-z0-9_.-]*)$/.exec(before);
  if (tag) {
    const start = col - tag[1].length;
    for (const v of tags) add(v, v, start, suffixEnd(/^[A-Za-z0-9_.-]*/), 'reference', 'Tag');
    return items;
  }
  const user = /(?:^|[^A-Za-z0-9_./\-@])@([A-Za-z0-9_.-]*)$/.exec(before);
  if (user) {
    const start = col - user[1].length;
    for (const v of assignees) add(v, v, start, suffixEnd(/^[A-Za-z0-9_.-]*/), 'reference', 'Assignee');
    return items;
  }

  if (/^[ \t]*(?:>[ \t]*)*$/.test(before) || /^[ \t]*(?:>[ \t]*)*[-*+]$/.test(before)) {
    const start = /^[ \t]*(?:>[ \t]*)*/.exec(before)[0].length;
    const end = col;
    for (const [label, s] of [['Open task', ' '], ['Done task', 'x'], ['Closed task', '-'], ['Cancelled task', '/']]) {
      add(label, `- [${s}] \${1:Task}`, start, end, 'snippet', 'TMD task', true);
    }
    add('TMD directive', '<!-- tmd: mode=${1|preview,split,source,kanban|} -->', start, end, 'snippet', 'Document directive', true);
    return items;
  }
  if (t) {
    // Offer metadata insertion before a trailing identifier.
    const id = /[ \t]+\^[A-Za-z0-9_-]+[ \t]*$/.exec(line);
    if (id && col > id.index) return items;
    const word = /[A-Za-z]*$/.exec(before)[0];
    if (word) {
      const start = col - word.length;
      for (const [name, detail] of Object.entries(fields)) {
        if (name.startsWith(word.toLowerCase())) {
          add(`[ ${name}:: … ]`, `[ ${name}:: \${1:value} ]`, start, col, 'field', detail, true);
        }
      }
    }
  }
  return items;
}

module.exports = { analyze, foldingRanges, complete, task, heading, indentOf, maskInlineCode, fields, aliases, directives, directiveAliases };
