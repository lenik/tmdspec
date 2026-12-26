#!/usr/bin/env python3
import os
import shutil
import sys

def main():
    if len(sys.argv) != 3 or sys.argv[1] not in ('lint', 'fix'):
        print('Usage: tmd-tool.py lint|fix FILE', file=sys.stderr)
        return 2
    configured = os.environ.get('TMD_CLI')
    candidates = [os.path.expanduser(configured)] if configured else ['tmdspec', 'tmdlint']
    cli = next((shutil.which(c) for c in candidates if shutil.which(c)), None)
    if not cli:
        print('TMD CLI not found: ' + ', '.join(candidates), file=sys.stderr)
        return 2
    action, filename = sys.argv[1:]
    if action == 'fix':
        args = [cli, 'lint', '--fix', filename]
    else:
        args = [cli, 'lint', '--format', 'text', filename]
    os.execv(cli, args)

if __name__ == '__main__':
    sys.exit(main())
