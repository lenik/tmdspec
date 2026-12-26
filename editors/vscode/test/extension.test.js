'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('fs');
const os = require('os');
const path = require('path');
const Module = require('module');
const language = require('../lib/language');
const cli = require('../lib/cli');

const documentText = [
  '---',                 // 0
  'title: Test',         // 1
  '---',                 // 2
  '# Heading',           // 3
  '- [ ] Parent',        // 4
  '  - [x] Child',       // 5
  '    - [-] Grandchild',// 6
  '- [/] Sibling',       // 7
  '````text',            // 8
  '# Not a heading',     // 9
  '```',                 // 10
  '````',                // 11
  '$$',                  // 12
  'x + y',               // 13
  '$$',                  // 14
  '<!-- comment',        // 15
  '- [ ] hidden',        // 16
  '-->',                 // 17
  '# Next',              // 18
  'End'                  // 19
].join('\n');

function complete(text, files = []) {
  const lines = text.split('\n');
  return language.complete(text, lines.length - 1, lines[lines.length - 1].length, files);
}
const labels = (text, files) => complete(text, files).map((x) => x.label);

test('folds headings, nested lists, and literal blocks', () => {
  const ranges = language.foldingRanges(documentText);
  const pairs = ranges.map((r) => [r.start, r.end]);
  for (const expected of [[0, 2], [3, 17], [4, 6], [5, 6], [8, 11], [12, 14], [15, 17], [18, 19]]) {
    assert.ok(pairs.some((p) => p[0] === expected[0] && p[1] === expected[1]), `Missing fold ${expected}: ${JSON.stringify(pairs)}`);
  }
  assert.equal(ranges.find((r) => r.start === 15).kind, 'comment');
  for (let i = 0; i < ranges.length; i++) {
    for (let j = i + 1; j < ranges.length; j++) {
      const a = ranges[i], b = ranges[j];
      assert.ok(a.end < b.start || b.end < a.start || (a.start <= b.start && b.end <= a.end) || (b.start <= a.start && a.end <= b.end),
        `Crossing folds: ${JSON.stringify([a, b])}`);
    }
  }
});

test('completes only canonical task states and metadata', () => {
  assert.deepEqual(labels('> 1) ['), ['[ ]', '[x]', '[-]', '[/]']);
  const fields = labels('- [ ] Task [ ');
  assert.deepEqual(fields, ['priority', 'tags', 'assignee', 'fullname', 'email', 'est', 'spent', 'created', 'started', 'scheduled', 'due', 'completion', 'cancelled', 'repeat', 'enc']);
  assert.deepEqual(labels('- [ ] Task [ priority:: '), ['1', '2', '3', '4', '5']);
  assert.deepEqual(labels('<!-- tmd: '), ['mode', 'sidebar', 'sidebar_compact', 'outline_numbering', 'order', 'group', 'group_header', 'numbering', 'restart', 'reversed', 'prefixed', 'look', 'css']);
  assert.ok(labels('![alt](img.png){').includes('width'));
  assert.ok(labels('- [ ] Task {.').includes('.private'));
  assert.deepEqual(labels('- [ ] #home @alice\n- [ ] #'), ['home']);
  assert.deepEqual(labels('- [ ] #home @alice\n- [ ] @'), ['alice']);
  assert.ok(labels('# Heading\n[[', ['other.tmd']).includes('other'));
});

test('completes opening fences and suppresses literal content', () => {
  assert.ok(labels('```me').includes('mermaid'));
  assert.ok(labels('~~~').includes('chart'));
  for (const text of [
    '```text\n- [',
    '````text\n```',
    '~~~text\n- [ ] task [ ',
    '<!--\n- [',
    '---\n- [',
  ]) {
    assert.deepEqual(language.complete('$$\n- [\n$$', 1, 3), []);
    if (text.startsWith('---')) {
      assert.deepEqual(language.complete(text + '\n---', 1, 3), []);
    } else {
      assert.deepEqual(labels(text), [], text);
    }
  }
});

function makeCli(dir) {
  const file = path.join(dir, 'mock-cli.mjs');
  fs.writeFileSync(file, `
let text = '';
process.stdin.setEncoding('utf8');
for await (const chunk of process.stdin) text += chunk;
const args = process.argv.slice(2);
if (text === 'FAIL') { console.error('mock failure'); process.exit(2); }
if (args[0] === 'complete') {
  console.log(JSON.stringify([{label:'priority', insertText:'priority', detail:'Priority', kind:'field', start:text.length, end:text.length}]));
} else {
  const diagnostics = [];
  const lines = text.split('\\n');
  let offset = 0;
  lines.forEach((line, i) => {
    const index = line.indexOf('completed::');
    if (index >= 0) diagnostics.push({
      severity:'error', code:'removed-alias', message:'Use completion',
      line:i+1, column:index+1, endLine:i+1, endColumn:index+10,
      suggestion:{start:offset+index, end:offset+index+9, text:'completion'}
    });
    offset += line.length + 1;
  });
  console.log(JSON.stringify({files:[{file:args.at(-1), diagnostics}], errors:diagnostics.length, warnings:0}));
  process.exitCode = diagnostics.length ? 1 : 0;
}
`);
  return file;
}

test('CLI accepts lint errors and reports execution failures', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmd-vscode-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const executable = makeCli(dir);
  assert.deepEqual(await cli.lint(executable, '- [ ] ok', 'a.tmd'), []);
  const d = await cli.lint(executable, '- [x] 😀 [ completed:: today ]', 'a.tmd');
  assert.equal(d.length, 1);
  await assert.rejects(cli.lint(executable, 'FAIL', 'a.tmd'), /mock failure/);
  assert.equal((await cli.complete(executable, '- [ ] a [ ', 1, 11))[0].label, 'priority');
});

test('extension provides diagnostics, quick fixes, folding, and completion', async (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tmd-vscode-'));
  const executable = makeCli(dir);
  let text = '- [x] 😀 [ completed:: today ]';

  class Position {
    constructor(line, character) { this.line = line; this.character = character; }
    isBefore(p) { return this.line < p.line || (this.line === p.line && this.character < p.character); }
  }
  class Range {
    constructor(a, b, c, d) {
      if (typeof a === 'number') { this.start = new Position(a, b); this.end = new Position(c, d); }
      else { this.start = a; this.end = b; }
    }
    intersection() { return this; }
  }
  const doc = {
    languageId: 'tmd', version: 1, isClosed: false, fileName: path.join(dir, 'test.tmd'),
    uri: { scheme: 'file', fsPath: path.join(dir, 'test.tmd'), path: path.join(dir, 'test.tmd'), toString() { return 'file://' + this.path; } },
    getText: () => text,
    get lineCount() { return text.split('\n').length; },
    lineAt(n) { return { text: text.split('\n')[n] }; },
    offsetAt(p) {
      const lines = text.split('\n');
      return lines.slice(0, p.line).reduce((n, l) => n + l.length + 1, 0) + p.character;
    },
    positionAt(offset) {
      const lines = text.slice(0, offset).split('\n');
      return new Position(lines.length - 1, lines.at(-1).length);
    }
  };
  const providers = {}, commands = {}, diagnostics = new Map();
  const errors = [];
  const settings = { cliPath: executable, 'completion.useCli': false };
  const disposable = { dispose() {} };
  const register = (name) => (selector, provider) => { providers[name] = provider; return disposable; };
  class WorkspaceEdit {
    constructor() { this.edits = []; }
    replace(uri, range, value) { this.edits.push({ range, value }); }
  }
  function apply(edit) {
    const edits = edit.edits.map((e) => ({ start: doc.offsetAt(e.range.start), end: doc.offsetAt(e.range.end), value: e.value }));
    edits.sort((a, b) => b.start - a.start);
    for (const e of edits) text = text.slice(0, e.start) + e.value + text.slice(e.end);
    doc.version++;
    return true;
  }
  const editor = {
    document: doc,
    selections: [{ start: new Position(0, 0), end: new Position(0, 0) }],
    async edit(fn) {
      const e = new WorkspaceEdit();
      fn({ replace: (range, value) => e.replace(doc.uri, range, value) });
      return apply(e);
    }
  };
  const vscode = {
    Position, Range, WorkspaceEdit,
    FoldingRange: class { constructor(start, end, kind) { Object.assign(this, { start, end, kind }); } },
    FoldingRangeKind: { Comment: 1, Region: 2 },
    Diagnostic: class { constructor(range, message, severity) { Object.assign(this, { range, message, severity }); } },
    DiagnosticSeverity: { Error: 0, Warning: 1 },
    CompletionItem: class { constructor(label, kind) { Object.assign(this, { label, kind }); } },
    CompletionItemKind: { Field: 3, EnumMember: 20, Snippet: 27, Reference: 18, Text: 1 },
    SnippetString: class { constructor(value) { this.value = value; } },
    CodeAction: class { constructor(title, kind) { Object.assign(this, { title, kind }); } },
    CodeActionKind: { QuickFix: 'quickfix' },
    languages: {
      createDiagnosticCollection: () => ({
        set: (uri, value) => diagnostics.set(uri.toString(), value),
        get: (uri) => diagnostics.get(uri.toString()),
        delete: (uri) => diagnostics.delete(uri.toString()),
        dispose() {}
      }),
      registerFoldingRangeProvider: register('folding'),
      registerCompletionItemProvider: register('completion'),
      registerCodeActionsProvider: register('actions')
    },
    window: {
      activeTextEditor: editor,
      createOutputChannel: () => ({ appendLine() {}, dispose() {} }),
      showWarningMessage: (m) => errors.push(m),
      showErrorMessage: (m) => errors.push(m),
      setStatusBarMessage() {}
    },
    workspace: {
      isTrusted: true, textDocuments: [doc],
      getConfiguration: () => ({ get: (name, fallback) => name in settings ? settings[name] : fallback }),
      getWorkspaceFolder: () => undefined,
      applyEdit: async (e) => apply(e),
      onDidOpenTextDocument: () => disposable,
      onDidChangeTextDocument: () => disposable,
      onDidSaveTextDocument: () => disposable,
      onDidCloseTextDocument: () => disposable,
      onDidChangeConfiguration: () => disposable,
      onDidGrantWorkspaceTrust: () => disposable
    },
    commands: {
      registerCommand: (name, fn) => { commands[name] = fn; return disposable; }
    }
  };
  const originalLoad = Module._load;
  Module._load = function (request, ...args) {
    if (request === 'vscode') return vscode;
    return originalLoad.call(this, request, ...args);
  };
  let extension;
  try {
    extension = require('../extension');
  } finally {
    Module._load = originalLoad;
  }
  const context = { subscriptions: [] };
  const api = extension.activate(context);
  t.after(() => {
    for (const s of context.subscriptions) s.dispose();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  await api.lintDocument(doc);
  const found = diagnostics.get(doc.uri.toString());
  assert.equal(found.length, 1);
  const actions = providers.actions.provideCodeActions(doc, found[0].range, { diagnostics: found });
  const fix = actions.find((a) => a.title === 'Replace with completion');
  assert.ok(fix);
  apply(fix.edit);
  assert.equal(text, '- [x] 😀 [ completion:: today ]');

  await commands['tmd.toggleTask']();
  assert.ok(text.startsWith('- [ ] '));

  text = '- [x] a [ completed:: today ]\n- [x] b [ completed:: today ]';
  doc.version++;
  await commands['tmd.fixAll']();
  assert.equal(text, '- [x] a [ completion:: today ]\n- [x] b [ completion:: today ]');

  text = '# A\n- [ ] Parent\n  - [ ] Child';
  doc.version++;
  assert.ok(providers.folding.provideFoldingRanges(doc).length >= 2);

  text = '- [ ] a [ ';
  doc.version++;
  let items = await providers.completion.provideCompletionItems(doc, doc.positionAt(text.length));
  assert.ok(items.some((i) => i.label === 'priority'));
  settings['completion.useCli'] = true;
  items = await providers.completion.provideCompletionItems(doc, doc.positionAt(text.length));
  assert.deepEqual(items.map((i) => i.label), ['priority']);
  assert.deepEqual(errors, []);
});
