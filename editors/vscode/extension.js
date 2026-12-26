'use strict';

const vscode = require('vscode');
const fs = require('fs');
const path = require('path');
const language = require('./lib/language');
const cli = require('./lib/cli');

function activate(context) {
  const collection = vscode.languages.createDiagnosticCollection('tmd');
  const output = vscode.window.createOutputChannel('TMD');
  const timers = new Map();
  const generations = new Map();
  const fixes = new WeakMap();
  let disposed = false;

  const config = (doc) => vscode.workspace.getConfiguration('tmd', doc && doc.uri);
  const supported = (doc) => doc && doc.languageId === 'tmd';
  const keyOf = (doc) => doc.uri.toString();

  function invocation(doc) {
    const c = config(doc);
    const folder = vscode.workspace.getWorkspaceFolder(doc.uri);
    const dir = doc.uri.scheme === 'file' ? path.dirname(doc.uri.fsPath) : folder && folder.uri.fsPath;
    const base = folder && folder.uri.scheme === 'file' ? folder.uri.fsPath : dir;
    const executable = cli.resolvePath(c.get('cliPath', 'tmdspec'), base);
    let cwd;
    if (dir && fs.existsSync(dir)) cwd = dir;
    return { executable, options: { cwd, timeout: c.get('timeout', 10000) } };
  }

  function trusted() {
    return vscode.workspace.isTrusted !== false;
  }

  function clearTimer(key) {
    if (timers.has(key)) {
      clearTimeout(timers.get(key));
      timers.delete(key);
    }
  }

  async function lintDocument(doc, manual = false) {
    if (!supported(doc) || doc.isClosed) return;
    const key = keyOf(doc);
    clearTimer(key);
    const generation = (generations.get(key) || 0) + 1;
    generations.set(key, generation);
    if (!config(doc).get('lint.enabled', true) || !trusted()) {
      collection.delete(doc.uri);
      if (manual) vscode.window.showWarningMessage('TMD linting is disabled or this workspace is not trusted.');
      return;
    }
    const version = doc.version;
    const text = doc.getText();
    try {
      const { executable, options } = invocation(doc);
      const filename = doc.uri.scheme === 'file' ? doc.uri.fsPath : path.basename(doc.uri.path) || 'untitled.tmd';
      const diagnostics = await cli.lint(executable, text, filename, options);
      if (disposed || doc.isClosed || doc.version !== version || generations.get(key) !== generation) return;
      const converted = diagnostics.map((d) => {
        const position = (line, column) => {
          const l = Math.max(0, Math.min(doc.lineCount - 1, (Number(line) || 1) - 1));
          const c = Math.max(0, Math.min(doc.lineAt(l).text.length, (Number(column) || 1) - 1));
          return new vscode.Position(l, c);
        };
        const start = position(d.line, d.column);
        let end = position(d.endLine || d.line, d.endColumn || d.column);
        if (end.isBefore(start)) end = start;
        const diagnostic = new vscode.Diagnostic(
          new vscode.Range(start, end),
          String(d.message || ''),
          d.severity === 'warning' ? vscode.DiagnosticSeverity.Warning : vscode.DiagnosticSeverity.Error
        );
        diagnostic.source = 'tmdspec';
        if (d.code) diagnostic.code = d.code;
        const s = d.suggestion;
        if (s && Number.isInteger(s.start) && Number.isInteger(s.end) &&
            s.start >= 0 && s.end >= s.start && s.end <= text.length && typeof s.text === 'string') {
          fixes.set(diagnostic, { suggestion: s, version });
        }
        return diagnostic;
      });
      collection.set(doc.uri, converted);
      if (manual) {
        const errors = converted.filter((d) => d.severity === vscode.DiagnosticSeverity.Error).length;
        vscode.window.setStatusBarMessage(`TMD: ${errors} error(s), ${converted.length - errors} warning(s)`, 4000);
      }
    } catch (e) {
      if (disposed || doc.isClosed || generations.get(key) !== generation) return;
      collection.delete(doc.uri);
      output.appendLine(`${doc.fileName}: ${e.message}`);
      if (manual) vscode.window.showErrorMessage(`TMD lint failed: ${e.message}`);
    }
  }

  function schedule(doc, immediate = false) {
    if (!supported(doc)) return;
    const key = keyOf(doc);
    clearTimer(key);
    // Invalidate any running lint as soon as the document changes.
    generations.set(key, (generations.get(key) || 0) + 1);
    const delay = immediate ? 0 : Math.max(0, config(doc).get('lint.delay', 400));
    timers.set(key, setTimeout(() => {
      timers.delete(key);
      lintDocument(doc);
    }, delay));
  }

  async function relatedFiles(doc) {
    if (doc.uri.scheme !== 'file') return [];
    const dir = path.dirname(doc.uri.fsPath);
    try {
      const entries = await fs.promises.readdir(dir, { withFileTypes: true });
      const result = [];
      for (const e of entries) {
        if (e.name.startsWith('.')) continue;
        if (e.isFile() && path.join(dir, e.name) !== doc.uri.fsPath) result.push(e.name);
        else if (e.isDirectory() && !['node_modules', 'dist', 'build'].includes(e.name) && result.length < 500) {
          try {
            const children = await fs.promises.readdir(path.join(dir, e.name), { withFileTypes: true });
            for (const child of children) {
              if (child.isFile() && !child.name.startsWith('.')) result.push(`${e.name}/${child.name}`);
              if (result.length >= 500) break;
            }
          } catch (_) { /* Ignore unreadable directories. */ }
        }
        if (result.length >= 500) break;
      }
      return result;
    } catch (_) {
      return [];
    }
  }

  const selector = { language: 'tmd' };
  context.subscriptions.push(collection, output);

  context.subscriptions.push(vscode.languages.registerFoldingRangeProvider(selector, {
    provideFoldingRanges(doc) {
      return language.foldingRanges(doc.getText()).map((r) =>
        new vscode.FoldingRange(r.start, r.end,
          r.kind === 'comment' ? vscode.FoldingRangeKind.Comment : vscode.FoldingRangeKind.Region));
    }
  }));

  context.subscriptions.push(vscode.languages.registerCompletionItemProvider(selector, {
    async provideCompletionItems(doc, position, token) {
      const text = doc.getText();
      const version = doc.version;
      const files = await relatedFiles(doc);
      let items = language.complete(text, position.line, position.character, files);
      if (config(doc).get('completion.useCli', false) && trusted()) {
        try {
          const { executable, options } = invocation(doc);
          const external = await cli.complete(executable, text, position.line + 1, position.character + 1, options);
          const lineStart = doc.offsetAt(new vscode.Position(position.line, 0));
          items = external.filter((x) => x && typeof x.label === 'string' &&
            Number.isInteger(x.start) && Number.isInteger(x.end) &&
            x.start >= 0 && x.end >= x.start && x.end <= text.length).map((x) => ({
              label: x.label,
              insertText: typeof x.insertText === 'string' ? x.insertText : x.label,
              detail: x.detail,
              kind: x.kind,
              start: x.start - lineStart,
              end: x.end - lineStart,
              snippet: false
            }));
        } catch (e) {
          output.appendLine(`TMD completion: ${e.message}`);
        }
      }
      if ((token && token.isCancellationRequested) || doc.version !== version) return [];
      const kinds = {
        field: vscode.CompletionItemKind.Field,
        value: vscode.CompletionItemKind.EnumMember,
        snippet: vscode.CompletionItemKind.Snippet,
        reference: vscode.CompletionItemKind.Reference
      };
      return items.map((x, index) => {
        const item = new vscode.CompletionItem(x.label, kinds[x.kind] ?? vscode.CompletionItemKind.Text);
        item.detail = x.detail;
        item.range = new vscode.Range(doc.positionAt(doc.offsetAt(new vscode.Position(position.line, 0)) + x.start),
          doc.positionAt(doc.offsetAt(new vscode.Position(position.line, 0)) + x.end));
        item.insertText = x.snippet ? new vscode.SnippetString(x.insertText) : x.insertText;
        const prefix = text.slice(doc.offsetAt(item.range.start), doc.offsetAt(position));
        item.filterText = x.label.startsWith(prefix) ? x.label : `${prefix}${x.label}`;
        item.sortText = String(index).padStart(5, '0');
        return item;
      });
    }
  }, '[', '#', '@', '{', '.', '=', ':', '<', ' ', '`', '~'));

  context.subscriptions.push(vscode.languages.registerCodeActionsProvider(selector, {
    provideCodeActions(doc, range, ctx) {
      const actions = [];
      const diagnostics = new Set([...(ctx.diagnostics || []), ...collection.get(doc.uri) || []]);
      for (const d of diagnostics) {
        if (d.source !== 'tmdspec' || !d.range.intersection(range)) continue;
        const fix = fixes.get(d);
        if (!fix || fix.version !== doc.version) continue;
        const s = fix.suggestion;
        const title = s.text ? `Replace with ${s.text}` : 'Remove invalid text';
        const action = new vscode.CodeAction(title, vscode.CodeActionKind.QuickFix);
        action.edit = new vscode.WorkspaceEdit();
        action.edit.replace(doc.uri, new vscode.Range(doc.positionAt(s.start), doc.positionAt(s.end)), s.text);
        action.diagnostics = [d];
        action.isPreferred = true;
        actions.push(action);
      }

      const line = doc.lineAt(range.start.line);
      const t = language.task(line.text);
      const analyzed = language.analyze(doc.getText());
      if (t && analyzed.kinds[range.start.line] === 'text') {
        const stateRange = new vscode.Range(range.start.line, t.checkboxStart, range.start.line, t.checkboxStart + 3);
        for (const [state, name] of [[' ', 'open'], ['x', 'done'], ['-', 'closed'], ['/', 'cancelled']]) {
          if (state === t.state) continue;
          const action = new vscode.CodeAction(`Mark task as ${name}`, vscode.CodeActionKind.QuickFix);
          action.edit = new vscode.WorkspaceEdit();
          action.edit.replace(doc.uri, stateRange, `[${state}]`);
          actions.push(action);
        }
      }
      const applicable = (collection.get(doc.uri) || []).filter((d) => {
        const f = fixes.get(d);
        return f && f.version === doc.version;
      });
      if (applicable.length > 1) {
        const action = new vscode.CodeAction('Apply all suggested TMD fixes', vscode.CodeActionKind.QuickFix);
        action.command = { command: 'tmd.fixAll', title: 'Apply all suggested TMD fixes' };
        actions.push(action);
      }
      return actions;
    }
  }, { providedCodeActionKinds: [vscode.CodeActionKind.QuickFix] }));

  async function fixAll() {
    const editor = vscode.window.activeTextEditor;
    if (!editor || !supported(editor.document)) return;
    const doc = editor.document;
    if (!trusted()) {
      vscode.window.showWarningMessage('Trust this workspace to run the TMD linter.');
      return;
    }
    try {
      const version = doc.version;
      const text = doc.getText();
      const { executable, options } = invocation(doc);
      const filename = doc.uri.scheme === 'file' ? doc.uri.fsPath : 'untitled.tmd';
      const diagnostics = await cli.lint(executable, text, filename, options);
      if (doc.isClosed || doc.version !== version) {
        vscode.window.showWarningMessage('The document changed during linting. Run the TMD fix command again.');
        return;
      }
      const suggestions = diagnostics.map((d) => d.suggestion).filter((s) =>
        s && Number.isInteger(s.start) && Number.isInteger(s.end) &&
        s.start >= 0 && s.end >= s.start && s.end <= text.length && typeof s.text === 'string');
      suggestions.sort((a, b) => a.start - b.start || a.end - b.end);
      const edit = new vscode.WorkspaceEdit();
      let last = -1;
      let count = 0;
      for (const s of suggestions) {
        if (s.start < last || (count && s.start === last && s.start === s.end)) continue;
        edit.replace(doc.uri, new vscode.Range(doc.positionAt(s.start), doc.positionAt(s.end)), s.text);
        last = s.end;
        count++;
      }
      if (count) await vscode.workspace.applyEdit(edit);
      vscode.window.setStatusBarMessage(`TMD: applied ${count} fix(es)`, 4000);
    } catch (e) {
      vscode.window.showErrorMessage(`TMD fix failed: ${e.message}`);
    }
  }

  context.subscriptions.push(
    vscode.commands.registerCommand('tmd.lint', () => {
      const editor = vscode.window.activeTextEditor;
      if (editor) return lintDocument(editor.document, true);
    }),
    vscode.commands.registerCommand('tmd.fixAll', fixAll),
    vscode.commands.registerCommand('tmd.toggleTask', async () => {
      const editor = vscode.window.activeTextEditor;
      if (!editor || !supported(editor.document)) return;
      const doc = editor.document;
      const { kinds } = language.analyze(doc.getText());
      const changed = new Set();
      await editor.edit((edit) => {
        for (const selection of editor.selections) {
          let last = selection.end.line;
          if (last > selection.start.line && selection.end.character === 0) last--;
          for (let n = selection.start.line; n <= last; n++) {
            if (changed.has(n) || kinds[n] !== 'text') continue;
            changed.add(n);
            const t = language.task(doc.lineAt(n).text);
            if (t) edit.replace(new vscode.Range(n, t.checkboxStart, n, t.checkboxStart + 3), t.state === 'x' ? '[ ]' : '[x]');
          }
        }
      });
    }),
    vscode.workspace.onDidOpenTextDocument((doc) => schedule(doc, true)),
    vscode.workspace.onDidChangeTextDocument((e) => {
      if (!supported(e.document)) {
        collection.delete(e.document.uri);
        return;
      }
      if (e.contentChanges.length) {
        // Old offsets must not be used for quick fixes.
        collection.delete(e.document.uri);
        schedule(e.document);
      }
    }),
    vscode.workspace.onDidSaveTextDocument((doc) => schedule(doc, true)),
    vscode.workspace.onDidCloseTextDocument((doc) => {
      const key = keyOf(doc);
      clearTimer(key);
      generations.set(key, (generations.get(key) || 0) + 1);
      collection.delete(doc.uri);
    }),
    vscode.workspace.onDidChangeConfiguration((e) => {
      if (e.affectsConfiguration('tmd')) {
        for (const doc of vscode.workspace.textDocuments) schedule(doc, true);
      }
    }),
    vscode.workspace.onDidGrantWorkspaceTrust(() => {
      for (const doc of vscode.workspace.textDocuments) schedule(doc, true);
    }),
    {
      dispose() {
        disposed = true;
        for (const timer of timers.values()) clearTimeout(timer);
        timers.clear();
      }
    }
  );

  for (const doc of vscode.workspace.textDocuments) schedule(doc, true);
  return { lintDocument };
}

function deactivate() {}

module.exports = { activate, deactivate };
