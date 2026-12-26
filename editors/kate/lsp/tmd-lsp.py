#!/usr/bin/env python3
"""Language server adapter for Kate, using the TMD command-line tools."""
import json
import os
import re
import shutil
import subprocess
import sys
from pathlib import Path
from urllib.parse import unquote, urlparse

with open(Path(__file__).with_name('vocabulary.json'), encoding='utf-8') as f:
    VOCAB = json.load(f)

TASK = re.compile(r'^[ \t]*(?:>[ \t]*)*(?:[-*+]|[0-9]+[.)])[ \t]+\[[ x\-/]\](?=[ \t]|$)')
DATES = {'created', 'started', 'scheduled', 'due', 'completion', 'cancelled'}


def u16(s):
    return len(s.encode('utf-16-le')) // 2


def from_u16(s, n):
    return len(s.encode('utf-16-le')[:max(0, n) * 2].decode('utf-16-le', errors='ignore'))


def split_lines(text):
    return re.split(r'\r\n|\n|\r', text)


def position(text, offset):
    offset = max(0, min(len(text), offset))
    prefix = text[:offset]
    lines = split_lines(prefix)
    return {'line': len(lines) - 1, 'character': u16(lines[-1])}


def offset_u16(text, n):
    return from_u16(text, n)


def run_cli(args, text=None, filename=None):
    configured = os.environ.get('TMD_CLI')
    candidates = [os.path.expanduser(configured)] if configured else ['tmdspec', 'tmdlint']
    executable = next((shutil.which(c) for c in candidates if shutil.which(c)), None)
    if not executable:
        raise FileNotFoundError('TMD CLI not found: ' + ', '.join(candidates))
    cwd = str(Path(filename).parent) if filename and Path(filename).parent.is_dir() else None
    return subprocess.run([executable] + args, input=text, text=True, encoding='utf-8',
                          stdout=subprocess.PIPE, stderr=subprocess.PIPE, cwd=cwd, timeout=10)


def filename_of(uri):
    p = urlparse(uri)
    return unquote(p.path) if p.scheme == 'file' else None


def protected(lines, number, before):
    fence = None
    mode = None
    for i, line in enumerate(lines[:number + 1]):
        rest = re.sub(r'^[ \t]*(?:>[ \t]*)*', '', line)
        if i == number:
            if fence or mode:
                return True
            break
        if fence:
            if re.fullmatch(re.escape(fence[0]) + '{' + str(len(fence)) + r',}[ \t]*', rest):
                fence = None
            continue
        if mode == 'frontmatter':
            if re.fullmatch(r'(?:---|\.\.\.)[ \t]*', line):
                mode = None
            continue
        if mode == 'math':
            if '$$' in line:
                mode = None
            continue
        if mode == 'comment':
            if '-->' in line:
                mode = None
            continue
        if i == 0 and line.lstrip('\ufeff').rstrip() == '---':
            if any(re.fullmatch(r'(?:---|\.\.\.)[ \t]*', x) for x in lines[1:]):
                mode = 'frontmatter'
            continue
        m = re.match(r'(`{3,}|~{3,})', rest)
        if m:
            fence = m.group(1)
            continue
        if rest.startswith('$$') and '$$' not in rest[2:]:
            mode = 'math'
            continue
        masked = re.sub(r'`+[^`]*`+', '', line)
        start = masked.rfind('<!--')
        if start >= 0 and '-->' not in masked[start + 4:]:
            mode = 'comment'
    start = before.rfind('<!--')
    if start >= 0 and '-->' not in before[start:]:
        return not re.match(r'<!--[ \t]*tmd:', before[start:])
    active = None
    for m in re.finditer(r'`+', before):
        t = m.group()
        if active is None:
            active = t
        elif active == t:
            active = None
    return active is not None


def builtin_completion(text, number, column, filename=None):
    lines = split_lines(text)
    if number >= len(lines):
        return []
    line = lines[number]
    col = from_u16(line, column)
    before, after = line[:col], line[col:]
    result = []

    def add(label, insert=None, start=None, end=None, kind=1, detail='', snippet=False):
        if start is None:
            start = col
        if end is None:
            end = col
        if any(x['label'] == label for x in result):
            return
        result.append({
            'label': label,
            'kind': kind,
            'detail': detail,
            'insertTextFormat': 2 if snippet else 1,
            'textEdit': {
                'range': {
                    'start': {'line': number, 'character': u16(line[:start])},
                    'end': {'line': number, 'character': u16(line[:end])}
                },
                'newText': label if insert is None else insert
            },
            'filterText': line[start:col] + label if not label.startswith(line[start:col]) else label,
            'sortText': f'{len(result):05d}'
        })

    fm = re.fullmatch(r'[ \t]*(?:>[ \t]*)*(?:`{3,}|~{3,})([A-Za-z]*)', before)
    if fm and not protected(lines[:number] + [''], number, ''):
        # Check the state immediately before the current opening fence.
        start = col - len(fm.group(1))
        for lang in ['mermaid', 'sequence', 'flowchart', 'chart', 'text', 'markdown', 'python', 'javascript', 'bash']:
            add(lang, start=start, kind=12, detail='Code fence')
        return result

    if protected(lines, number, before):
        return []

    d = re.search(r'<!--[ \t]*tmd:((?:(?!-->).)*)$', before)
    if d:
        val = re.search(r'([A-Za-z_]\w*)(?:\.[1-9])?[ \t]*=[ \t]*([^\s;,=]*)$', d.group(1))
        if val:
            start = col - len(val.group(2))
            for v in VOCAB['directives'].get(val.group(1), []):
                add(v, start=start, kind=12, detail='Directive value')
        else:
            word = re.search(r'[\w.-]*$', before).group()
            for k, vals in VOCAB['directives'].items():
                add(k, k + '=' + vals[0], col - len(word), kind=10, detail='TMD directive')
        return result

    wiki = re.search(r'\[\[([^\[\]\n]*)$', before)
    if wiki:
        content = wiki.group(1)
        if '|' in content:
            return []
        start = col - len(content)
        close = '' if after.startswith(']]') else ']]'
        for l in lines:
            h = re.match(r'^[ \t]*(?:>[ \t]*)*#{1,6}[ \t]+(.+)', l)
            if h and (not content or content.startswith('#') or '#' not in content):
                title = re.sub(r'[ \t]+\{[^{}]*\}[ \t]*$', '', h.group(1))
                anchor = re.sub(r'[^\w\s-]', '', title.lower()).strip()
                anchor = re.sub(r'\s+', '-', anchor)
                add('#' + anchor, '#' + anchor + close, start, kind=18, detail=title)
        if '#' not in content and filename:
            try:
                base = Path(filename).parent
                for p in sorted(list(base.iterdir()) + list(base.glob('*/*')))[:1000]:
                    if p.is_file() and str(p) != filename and p.suffix.lower() in {'.tmd', '.md', '.markdown', '.html', '.txt'}:
                        rel = p.relative_to(base).as_posix()
                        if any(part.startswith('.') for part in Path(rel).parts):
                            continue
                        target = rel[:-4] if rel.lower().endswith('.tmd') else rel
                        add(target, target + close, start, kind=17, detail='Document')
            except OSError:
                pass
        return result

    cb = re.fullmatch(r'[ \t]*(?:>[ \t]*)*(?:[-*+]|[0-9]+[.)])[ \t]+\[([^\]\n]?)', before)
    if cb:
        start = before.rfind('[')
        end = col + (1 if after.startswith(']') else 0)
        for state, name in [(' ', 'Open'), ('x', 'Done'), ('-', 'Closed'), ('/', 'Cancelled')]:
            add(f'[{state}]', start=start, end=end, kind=12, detail=name)
        return result

    tags, users = set(), set()
    in_fence = None
    for l in lines:
        rest = re.sub(r'^[ \t]*(?:>[ \t]*)*', '', l)
        f = re.match(r'(`{3,}|~{3,})', rest)
        if in_fence:
            if f and f.group(1)[0] == in_fence[0] and len(f.group(1)) >= len(in_fence) and not rest[f.end():].strip():
                in_fence = None
            continue
        if f:
            in_fence = f.group(1)
            continue
        l = re.sub(r'`+[^`]*`+|\{[^{}]*\}', '', l)
        tags.update(re.findall(r'(?<![A-Za-z0-9_./#-])#([A-Za-z_][A-Za-z0-9_.-]*)', l))
        users.update(re.findall(r'(?<![A-Za-z0-9_./@-])@([A-Za-z0-9][A-Za-z0-9_.-]*)', l))
        if TASK.match(l):
            for m in re.finditer(r'\[[ \t]*(tags|assignee)[ \t]*::([^\[\]]*)\]', l):
                target = tags if m.group(1) == 'tags' else users
                target.update(v.lstrip('#@') for v in re.split(r'[,\s]+', m.group(2)) if v.lstrip('#@'))

    if TASK.match(line):
        meta = re.search(r'\[[ \t]*([A-Za-z_][A-Za-z0-9_-]*)[ \t]*::([^\[\]]*)$', before)
        if meta:
            key, raw = meta.groups()
            partial = re.split(r'[,\s]', raw)[-1] if key in ('tags', 'assignee') else raw.lstrip(' \t')
            vals = []
            if key == 'priority':
                vals = ['1', '2', '3', '4', '5']
            elif key == 'tags':
                vals = sorted(tags)
            elif key == 'assignee':
                vals = sorted(users)
            elif key in DATES:
                import datetime
                vals = [datetime.date.today().isoformat()]
            elif key in ('est', 'spent'):
                vals = ['15m', '30m', '1h', '1h30m', '2h', '1d']
            elif key == 'repeat':
                vals = ['every day', 'every weekdays', 'every weekends', 'every week', 'every month']
            for v in vals:
                add(v, start=col - len(partial), kind=12, detail=VOCAB['fields'].get(key, key))
            return result
        key = re.search(r'(?:^|[ \t}\]])\[([ \t]*)([A-Za-z0-9_-]*)$', before)
        if key:
            start = col - len(key.group(2))
            end = col + len(re.match(r'[A-Za-z0-9_-]*', after).group())
            rest = line[end:]
            for k, detail in VOCAB['fields'].items():
                if re.match(r'[ \t]*::', rest):
                    add(k, start=start, end=end, kind=5, detail=detail)
                else:
                    lead = '' if key.group(1) else ' '
                    close = '' if rest.startswith(']') else ']'
                    add(k, f'{lead}{k}:: ${{1:value}} {close}', start, end, 5, detail, True)
            return result

    brace = re.search(r'\{([^{}]*)$', before)
    if brace:
        word = re.search(r'[^\s{}]*$', brace.group(1)).group()
        start = col - len(word)
        if re.search(r'!\[[^\]]*\]\([^)]*\)\{[^{}]*$', before):
            add('width', 'width=${1:640}', start, kind=10, detail='Image width', snippet=True)
            add('height', 'height=${1:360}', start, kind=10, detail='Image height', snippet=True)
        for c in ['private', 'highlight', 'important', 'rounded', 'shadow', 'border', 'left', 'center', 'right', 'icon', 'no-icon']:
            add('.' + c, start=start, kind=7, detail='CSS class')
        for c in VOCAB['css']:
            if any(x['label'] == c for x in result):
                continue
            value = '#0a66c2' if c == 'color' else '1' if c == 'priority' else 'value'
            add(c, c + '=${1:' + value + '}', start, kind=10, detail='Presentation attribute', snippet=True)
        return result

    tag = re.search(r'(?:^|[^A-Za-z0-9_./#-])#([A-Za-z0-9_.-]*)$', before)
    if tag:
        for t in sorted(tags):
            add(t, start=col - len(tag.group(1)), kind=18, detail='Tag')
        return result
    user = re.search(r'(?:^|[^A-Za-z0-9_./@-])@([A-Za-z0-9_.-]*)$', before)
    if user:
        for u in sorted(users):
            add(u, start=col - len(user.group(1)), kind=18, detail='Assignee')
        return result

    if re.fullmatch(r'[ \t]*(?:>[ \t]*)*', before):
        for label, state in [('task', ' '), ('done', 'x'), ('closed', '-'), ('cancelled', '/')]:
            add(label, f'- [{state}] ${{1:Task}}', kind=15, detail='TMD task', snippet=True)
    return result


class Server:
    def __init__(self):
        self.docs = {}
        self.diagnostics = {}
        self.running = True

    def send(self, message):
        message['jsonrpc'] = '2.0'
        data = json.dumps(message, ensure_ascii=False).encode('utf-8')
        sys.stdout.buffer.write(f'Content-Length: {len(data)}\r\n\r\n'.encode('ascii') + data)
        sys.stdout.buffer.flush()

    def notify(self, method, params):
        self.send({'method': method, 'params': params})

    def log(self, message):
        self.notify('window/logMessage', {'type': 2, 'message': str(message)})

    def lint(self, uri):
        text = self.docs.get(uri, '')
        filename = filename_of(uri)
        args = ['lint', '--format', 'json', '--stdin']
        if filename:
            args.append(filename)
        result = []
        try:
            p = run_cli(args, text, filename)
            if p.returncode not in (0, 1):
                raise RuntimeError(p.stderr.strip() or f'TMD linter exited with code {p.returncode}')
            data = json.loads(p.stdout)
            for file in data.get('files', []):
                for d in file.get('diagnostics', []):
                    item = {
                        'range': {
                            'start': {'line': max(0, d.get('line', 1) - 1), 'character': max(0, d.get('column', 1) - 1)},
                            'end': {'line': max(0, d.get('endLine', d.get('line', 1)) - 1),
                                    'character': max(0, d.get('endColumn', d.get('column', 1)) - 1)}
                        },
                        'severity': 2 if d.get('severity') == 'warning' else 1,
                        'code': d.get('code', ''),
                        'source': 'tmdspec',
                        'message': d.get('message', '')
                    }
                    if isinstance(d.get('suggestion'), dict):
                        item['data'] = {'suggestion': d['suggestion']}
                    result.append(item)
        except FileNotFoundError:
            pass
        except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as e:
            self.log(e)
        self.diagnostics[uri] = result
        self.notify('textDocument/publishDiagnostics', {'uri': uri, 'diagnostics': result})

    def completion(self, params):
        uri = params['textDocument']['uri']
        text = self.docs.get(uri, '')
        pos = params['position']
        filename = filename_of(uri)
        local = builtin_completion(text, pos['line'], pos['character'], filename)
        if os.environ.get('TMD_CLI_COMPLETION') == '1':
            try:
                p = run_cli(['complete', '--format', 'json', '--stdin', '--line', str(pos['line'] + 1),
                             '--column', str(pos['character'] + 1)], text, filename)
                if p.returncode == 0:
                    data = json.loads(p.stdout)
                    if isinstance(data, list):
                        kinds = {'field': 5, 'value': 12, 'snippet': 15, 'reference': 18}
                        out = []
                        for x in data:
                            a, b = x.get('start'), x.get('end')
                            if not isinstance(a, int) or not isinstance(b, int) or not 0 <= a <= b <= u16(text):
                                continue
                            out.append({
                                'label': x['label'],
                                'kind': kinds.get(x.get('kind'), 1),
                                'detail': x.get('detail', ''),
                                'textEdit': {
                                    'range': {'start': position(text, offset_u16(text, a)),
                                              'end': position(text, offset_u16(text, b))},
                                    'newText': x.get('insertText', x['label'])
                                }
                            })
                        return out
            except (OSError, ValueError, KeyError, subprocess.SubprocessError) as e:
                self.log(e)
        return local

    def actions(self, params):
        uri = params['textDocument']['uri']
        text = self.docs.get(uri, '')
        requested = params.get('range', {})
        start = requested.get('start', {'line': 0, 'character': 0})
        end = requested.get('end', start)
        key = lambda p: (p['line'], p['character'])
        result = []
        for d in self.diagnostics.get(uri, []):
            s = d.get('data', {}).get('suggestion')
            if not s:
                continue
            r = d['range']
            if key(r['end']) < key(start) or key(r['start']) > key(end):
                continue
            a, b = s.get('start'), s.get('end')
            if not isinstance(a, int) or not isinstance(b, int) or not 0 <= a <= b <= u16(text):
                continue
            replacement = s.get('text', '')
            result.append({
                'title': f'Replace with {replacement}' if replacement else 'Remove invalid text',
                'kind': 'quickfix',
                'diagnostics': [d],
                'isPreferred': True,
                'edit': {'changes': {uri: [{
                    'range': {'start': position(text, offset_u16(text, a)),
                              'end': position(text, offset_u16(text, b))},
                    'newText': replacement
                }]}}
            })
        return result

    def handle(self, msg):
        method = msg.get('method')
        params = msg.get('params') or {}
        ident = msg.get('id')
        result = None
        if method == 'initialize':
            result = {
                'capabilities': {
                    'positionEncoding': 'utf-16',
                    'textDocumentSync': {'openClose': True, 'change': 1, 'save': {'includeText': True}},
                    'completionProvider': {'triggerCharacters': ['[', '#', '@', '{', '.', '=', ':', ' ', '`', '~'], 'resolveProvider': False},
                    'codeActionProvider': {'codeActionKinds': ['quickfix']}
                },
                'serverInfo': {'name': 'tmd-lsp', 'version': '1.3.0'}
            }
        elif method == 'shutdown':
            pass
        elif method == 'exit':
            self.running = False
        elif method == 'textDocument/didOpen':
            doc = params['textDocument']
            self.docs[doc['uri']] = doc['text']
            self.lint(doc['uri'])
        elif method == 'textDocument/didChange':
            uri = params['textDocument']['uri']
            text = self.docs.get(uri, '')
            for change in params.get('contentChanges', []):
                if 'range' not in change:
                    text = change['text']
                else:
                    def to_offset(p):
                        lines = text.splitlines(keepends=True)
                        n = p['line']
                        if n >= len(lines):
                            return len(text)
                        base = sum(len(l) for l in lines[:n])
                        return base + from_u16(lines[n], p['character'])
                    a = to_offset(change['range']['start'])
                    b = to_offset(change['range']['end'])
                    text = text[:a] + change['text'] + text[b:]
            self.docs[uri] = text
            self.lint(uri)
        elif method == 'textDocument/didSave':
            uri = params['textDocument']['uri']
            if 'text' in params:
                self.docs[uri] = params['text']
            self.lint(uri)
        elif method == 'textDocument/didClose':
            uri = params['textDocument']['uri']
            self.docs.pop(uri, None)
            self.diagnostics.pop(uri, None)
            self.notify('textDocument/publishDiagnostics', {'uri': uri, 'diagnostics': []})
        elif method == 'textDocument/completion':
            result = self.completion(params)
        elif method == 'textDocument/codeAction':
            result = self.actions(params)
        elif ident is not None:
            self.send({'id': ident, 'error': {'code': -32601, 'message': f'Method not found: {method}'}})
            return
        if ident is not None:
            self.send({'id': ident, 'result': result})

    def run(self):
        stream = sys.stdin.buffer
        while self.running:
            headers = {}
            while True:
                line = stream.readline()
                if not line:
                    return
                if line in (b'\r\n', b'\n'):
                    break
                if b':' in line:
                    k, v = line.decode('ascii').split(':', 1)
                    headers[k.strip().lower()] = v.strip()
            length = int(headers.get('content-length', '0'))
            if not length:
                continue
            data = stream.read(length)
            if not data:
                return
            try:
                self.handle(json.loads(data.decode('utf-8')))
            except Exception as e:
                print(f'tmd-lsp: {e}', file=sys.stderr, flush=True)


if __name__ == '__main__':
    Server().run()
