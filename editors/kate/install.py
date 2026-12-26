#!/usr/bin/env python3
import argparse
import json
import os
import re
import shutil
import sys
from pathlib import Path

SRC = Path(__file__).resolve().parent


def strip_jsonc(text):
    out = []
    i = 0
    while i < len(text):
        c = text[i]
        if c == '"':
            j = i + 1
            while j < len(text):
                if text[j] == '\\':
                    j += 2
                    continue
                if text[j] == '"':
                    j += 1
                    break
                j += 1
            out.append(text[i:j])
            i = j
        elif text.startswith('//', i):
            j = text.find('\n', i)
            i = len(text) if j < 0 else j
        elif text.startswith('/*', i):
            j = text.find('*/', i + 2)
            if j < 0:
                raise ValueError('Unterminated comment in LSP configuration')
            i = j + 2
        else:
            out.append(c)
            i += 1
    cleaned = ''.join(out)
    # Remove trailing commas outside strings.
    result = []
    i = 0
    while i < len(cleaned):
        c = cleaned[i]
        if c == '"':
            j = i + 1
            while j < len(cleaned):
                if cleaned[j] == '\\':
                    j += 2
                    continue
                if cleaned[j] == '"':
                    j += 1
                    break
                j += 1
            result.append(cleaned[i:j])
            i = j
            continue
        if c == ',':
            j = i + 1
            while j < len(cleaned) and cleaned[j].isspace():
                j += 1
            if j < len(cleaned) and cleaned[j] in '}]':
                i += 1
                continue
        result.append(c)
        i += 1
    return ''.join(result)


def write(path, data, mode=0o644):
    path.parent.mkdir(parents=True, exist_ok=True)
    temp = path.with_name(path.name + '.tmd-tmp')
    temp.write_bytes(data)
    os.chmod(temp, mode)
    os.replace(temp, path)


def write_json(path, value):
    mode = path.stat().st_mode & 0o777 if path.exists() else 0o644
    write(path, (json.dumps(value, indent=2, ensure_ascii=False) + '\n').encode(), mode)


def main():
    parser = argparse.ArgumentParser(description='Install TMD support for Kate.')
    parser.add_argument('--uninstall', action='store_true')
    args = parser.parse_args()
    home = Path.home()
    data = Path(os.environ.get('XDG_DATA_HOME') or home / '.local/share').absolute()
    config = Path(os.environ.get('XDG_CONFIG_HOME') or home / '.config').absolute()
    base = data / 'tmdspec' / 'kate'
    manifest = base / '.tmd-installed.json'
    lsp = config / 'kate' / 'lspclient' / 'settings.json'

    previous = []
    if manifest.exists():
        previous = [Path(p) for p in json.loads(manifest.read_text())['files']]
    elif base.exists() and any(base.iterdir()):
        raise SystemExit(f'Refusing to replace existing directory: {base}')

    settings = {}
    original = None
    if lsp.exists():
        original = lsp.read_bytes()
        try:
            settings = json.loads(strip_jsonc(original.decode('utf-8-sig')))
        except ValueError as e:
            raise SystemExit(f'Cannot parse {lsp}: {e}')
        if not isinstance(settings, dict) or not isinstance(settings.get('servers', {}), dict):
            raise SystemExit(f'Unexpected LSP configuration structure in {lsp}')
    servers = settings.setdefault('servers', {})
    entry = json.loads((SRC / 'lsp/settings.json').read_text())['servers']['tmd']
    entry['command'] = [x.replace('@INSTALL_DIR@', str(base)) for x in entry['command']]
    existing = servers.get('tmd')
    owned = isinstance(existing, dict) and existing.get('command') == entry['command']
    if existing is not None and not owned and not args.uninstall:
        raise SystemExit(f'Refusing to replace an existing TMD server configuration in {lsp}')

    def save_settings():
        if original is not None:
            backup = lsp.with_name('settings.json.tmd-backup')
            if not backup.exists():
                shutil.copy2(lsp, backup)
        write_json(lsp.resolve() if lsp.is_symlink() else lsp, settings)

    def refresh_mime():
        updater = shutil.which('update-mime-database')
        if updater and (data / 'mime').is_dir():
            import subprocess
            subprocess.run([updater, str(data / 'mime')], check=False)

    if args.uninstall:
        for p in previous:
            if p.exists() or p.is_symlink():
                p.unlink()
        if owned:
            del servers['tmd']
            save_settings()
        if manifest.exists():
            manifest.unlink()
        for d in [base / 'lsp', base]:
            if d.is_dir() and not any(d.iterdir()):
                d.rmdir()
        refresh_mime()
        print('Removed TMD support for Kate.')
        return

    files = {
        data / 'org.kde.syntax-highlighting/syntax/tmd.xml': (SRC / 'syntax/tmd.xml').read_bytes(),
        data / 'ktexteditor_snippets/data/tmd.xml': (SRC / 'snippets/tmd.xml').read_bytes(),
        data / 'mime/packages/tmdspec.xml': (SRC / 'tmd-mime.xml').read_bytes(),
        base / 'lsp/tmd-lsp.py': (SRC / 'lsp/tmd-lsp.py').read_bytes(),
        base / 'lsp/vocabulary.json': (SRC / 'lsp/vocabulary.json').read_bytes(),
        base / 'tmd-tool.py': (SRC / 'tmd-tool.py').read_bytes(),
    }
    for tool in sorted((SRC / 'externaltools').glob('*.ini')):
        files[config / 'kate/externaltools' / tool.name] = tool.read_text().replace('@INSTALL_DIR@', str(base)).encode()

    for p in files:
        if (p.exists() or p.is_symlink()) and p not in previous:
            raise SystemExit(f'Refusing to replace existing file: {p}')

    write_json(manifest, {'files': [str(p) for p in files]})
    for p, content in files.items():
        write(p, content, 0o755 if p.suffix == '.py' else 0o644)
    for p in previous:
        if p not in files and p.exists():
            p.unlink()
    if existing != entry:
        servers['tmd'] = entry
        save_settings()
    refresh_mime()
    print('Installed TMD support for Kate.')
    print('Restart Kate and enable LSP Client, Snippets, and External Tools in Settings > Configure Kate > Plugins.')


if __name__ == '__main__':
    main()
