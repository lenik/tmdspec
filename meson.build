project(
    'tmdspec',
    version: run_command(
        'sh',
        '-c', '''
        v=$(
            command -v zfr >/dev/null 2>&1 && zfr version 2>/dev/null || true
        )
        if [ -z "$v" ] && [ -f VERSION ]; then
            v=$(head -n1 VERSION | tr -d '\r')
            v=${v#v}
        fi
        if [ -z "$v" ]; then
            v="0.0.0" # FIXED TO 0.0.0, DO NOT MODIFY
        fi
        printf '%s' "$v"
        ''',
        check: false,
    ).stdout().strip(),
    license: 'AGPL-3.0-or-later',
    meson_version: '>=0.56.0',
)

project_author = 'Lenik'
project_email = 'tmdspec@bodz.net'
project_year = 2026

node = find_program('node', 'nodejs', required: true)
asciidoctor = find_program('asciidoctor', required: true)
pandoc = find_program('pandoc', required: true)
makeinfo = find_program('makeinfo', required: true)
prefix = get_option('prefix')
bindir = prefix / get_option('bindir')
datadir = prefix / get_option('datadir')
localedir = prefix / get_option('localedir')
mandir = prefix / get_option('mandir')
infodir = prefix / get_option('infodir')
pkgdatadir = datadir / meson.project_name()
pkgdocdir = datadir / 'doc' / meson.project_name()

subdir('po')

python = find_program('python3', required: true)
fs = import('fs')
ts_sources = [
    'src/complete.ts',
    'src/crypto-blocks.ts',
    'src/doc-ast.ts',
    'src/document.ts',
    'src/html.ts',
    'src/indent.ts',
    'src/index.ts',
    'src/lint.ts',
    'src/math-diagram.ts',
    'src/outline-edit.ts',
    'src/render.ts',
    'src/schedule.ts',
    'src/state-styles.ts',
    'src/syntax.ts',
    'src/table.ts',
    'src/task-ext.ts',
    'src/task-syntax.ts',
    'src/vpath.ts',
]

js_outputs = []
foreach source : ts_sources
    module = source.split('/')[-1].split('.')[0]
    js_outputs += [module + '.js', module + '.d.ts', module + '.js.map']
endforeach

js_built = custom_target(
    'tmdspec-js',
    input: ts_sources + ['scripts/build.mjs', 'scripts/meson-build.py', 'bin/tmdspec.mjs', 'bin/i18n.mjs', 'package.json'],
    output: js_outputs,
    command: [
        python,
        meson.project_source_root() / 'scripts' / 'meson-build.py',
        meson.project_source_root(),
        meson.current_build_dir(),
        '@OUTDIR@',
    ],
    build_by_default: true,
    install: true,
    install_dir: pkgdatadir / 'dist',
)

install_data(['bin/tmdspec.mjs', 'bin/i18n.mjs'], install_dir: pkgdatadir / 'bin')
install_data(ts_sources, install_dir: pkgdatadir / 'src')
install_data('package.json', install_dir: pkgdatadir)

foreach name : ['tmdspec', 'tmdlint']
    conf = configuration_data()
    conf.set('ENTRYPOINT', pkgdatadir / 'bin' / 'tmdspec.mjs')
    conf.set('NODE_PATH', '')
    launcher = configure_file(
        input: 'scripts' / 'launcher.sh.in',
        output: name + '.install.sh',
        configuration: conf,
    )
    install_data(launcher, install_dir: bindir, rename: name, install_mode: 'rwxr-xr-x')
endforeach

test(
    'node-unit',
    python,
    args: [
        '-c',
        'import glob, subprocess, sys; sys.exit(subprocess.call([sys.argv[1], "--test"] + sorted(glob.glob(sys.argv[2]))))',
        node.full_path(),
        meson.current_build_dir() / 'stage' / 'tests' / '*.test.mjs',
    ],
    depends: [js_built],
    timeout: 120,
)

cargo = find_program('cargo', required: get_option('tmdq'), disabler: true)
if get_option('tmdq')
    rust_executables = []
    query_binaries = ['mdq', 'tmdq', 'mdquery', 'mdlocate', 'tmdlocate']
    if get_option('tmdquery').enabled()
        query_binaries += ['tmdquery']
    endif
    foreach crate : query_binaries
        rust_executables += custom_target(
            crate,
            output: host_machine.system() == 'windows' ? crate + '.exe' : crate,
            command: [
                python,
                files('scripts/build-rust.py'),
                'build',
                meson.project_source_root(),
                meson.project_build_root(),
                '@OUTPUT@',
                get_option('buildtype'),
                host_machine.system(),
                crate,
            ],
            build_by_default: true,
            build_always_stale: true,
            install: true,
            install_dir: bindir,
            console: true,
        )
    endforeach
    test(
        'rust-unit',
        python,
        args: [
            files('scripts/build-rust.py'),
            'test',
            meson.project_source_root(),
            meson.project_build_root(),
        ],
        depends: rust_executables,
        timeout: 600,
    )
endif

if get_option('tmdquery').enabled() and not get_option('tmdq')
    error('The tmdquery desktop application requires -Dtmdq=true')
endif
if get_option('tmdquery').enabled()
    install_data('desktop/tmdquery.desktop', install_dir: datadir / 'applications')
    install_data('desktop/src-tauri/icons/128x128.png',
        install_dir: datadir / 'icons' / 'hicolor' / '128x128' / 'apps',
        rename: 'tmdquery.png')
endif

install_data('Cargo.toml', install_dir: pkgdatadir)
install_data('Cargo.lock', install_dir: pkgdatadir)
foreach crate : ['tmd-core', 'mdq', 'tmdq']
    install_subdir(
        'crates' / crate,
        install_dir: pkgdatadir / 'crates',
        exclude_directories: ['target'],
    )
endforeach

install_data(
    'tmdspec.bash',
    install_dir: datadir / 'bash-completion' / 'completions',
    rename: 'tmdspec',
)
install_data(['LICENSE', 'README.md', 'README-zh_CN.md'], install_dir: pkgdocdir)
install_subdir('doc', install_dir: pkgdocdir)
install_subdir('playground', install_dir: pkgdatadir, exclude_directories: ['node_modules', 'dist'])

playground_probe = run_command(
    node,
    '-e',
    '''const { createRequire } = require('module');
const path = require('path');
const localRequire = createRequire(path.join(process.argv[1], 'playground', 'package.json'));
for (const name of ['vite', 'react', 'react-dom', '@vitejs/plugin-react', 'typescript', 'vibe-themes/package.json', 'tmd-webview/package.json']) {
  try { localRequire.resolve(name); } catch { process.exit(1); }
}''',
    meson.project_source_root(),
    check: false,
)
if playground_probe.returncode() == 0
    playground_built = custom_target(
        'tmd-playground',
        input: files(
            'playground/build.mjs',
            'playground/index.html',
            'playground/vite.config.mjs',
            'playground/tsconfig.json',
            'playground/shared.js',
            'playground/shared.d.ts',
            'playground/src/App.tsx',
            'playground/src/Editor.tsx',
            'playground/src/Results.tsx',
            'playground/src/controller.ts',
            'playground/src/env.d.ts',
            'playground/src/highlight.ts',
            'playground/src/i18n.ts',
            'playground/src/main.tsx',
            'playground/src/Splitter.tsx',
            'playground/src/task-edit.ts',
            'playground/src/style.css',
            'playground/src/types.ts',
        ),
        output: 'tmd-playground-dist.tar',
        command: [
            python,
            '-c',
            '''import os, subprocess, sys, tarfile, tempfile
from pathlib import Path
with tempfile.TemporaryDirectory() as tmp:
    out = Path(tmp) / "dist"
    webview = Path(tmp) / "webview"
    env = dict(os.environ, TMD_PLAYGROUND_CACHE=str(Path(tmp) / "cache"), TMD_PLAYGROUND_WEBVIEW=str(webview))
    subprocess.run([sys.argv[1], sys.argv[4], "--out-dir", str(webview)], check=True, env=env)
    subprocess.run([sys.argv[1], sys.argv[2], "--skip-webview", "--out-dir", str(out)], check=True, env=env)
    with tarfile.open(sys.argv[3], "w") as archive:
        for file in sorted(out.rglob("*")):
            if file.is_file():
                archive.add(file, arcname=file.relative_to(out).as_posix())
''',
            node.full_path(),
            meson.project_source_root() / 'playground' / 'build.mjs',
            '@OUTPUT@',
            meson.project_source_root() / 'packages' / 'tmd-webview' / 'build.mjs',
        ],
        build_by_default: true,
    )
    meson.add_install_script(
        python,
        '-c',
        '''import os, sys, tarfile
from pathlib import Path, PurePosixPath
dest = Path(os.environ.get("DESTDIR", "") + sys.argv[2])
with tarfile.open(sys.argv[1]) as archive:
    for member in archive.getmembers():
        name = PurePosixPath(member.name)
        if member.isfile() and not name.is_absolute() and ".." not in name.parts:
            target = dest / name
            target.parent.mkdir(parents=True, exist_ok=True)
            with archive.extractfile(member) as src:
                target.write_bytes(src.read())
            os.chmod(target, 0o644)
''',
        meson.current_build_dir() / 'tmd-playground-dist.tar',
        prefix / pkgdatadir / 'playground' / 'dist',
    )
elif fs.exists('playground/dist/index.html')
    install_subdir('playground/dist', install_dir: pkgdatadir / 'playground')
else
    warning('Playground build dependencies are missing; build the playground before using it')
endif

# Install the browser assets of vibe-themes for the playground.
vibe_probe = run_command(
    node,
    '-e',
    '''const fs = require('fs');
const path = require('path');
const root = process.argv[1];
const dirs = [process.env.TMDSPEC_VIBE_THEMES, path.join(root, 'playground/node_modules/vibe-themes'), path.join(root, 'node_modules/vibe-themes'), path.resolve(root, '../tmdcheck/web/node_modules/vibe-themes'), '/usr/share/vibe-themes', '/usr/lib/node_modules/vibe-themes', '/usr/local/lib/node_modules/vibe-themes'].filter(Boolean);
const found = dirs.find(d => fs.existsSync(path.join(d, 'web/browser.mjs')));
if (!found) process.exit(1);
process.stdout.write(fs.realpathSync(found));''',
    meson.project_source_root(),
    check: false,
)
if vibe_probe.returncode() == 0
    meson.add_install_script(
        python,
        '-c',
        '''import os, shutil, sys
from pathlib import Path
src = Path(sys.argv[1])
dest = Path(os.environ.get("DESTDIR", "") + sys.argv[2])
(dest / "web").mkdir(parents=True, exist_ok=True)
files = ["package.json", "LICENSE"] + ["web/" + name for name in [
    "base.css", "switcher.css", "browser.mjs", "chrome-icons.mjs",
    "create-theme-switcher.mjs", "icon-plates.mjs", "icons-data.mjs", "themes-data.mjs",
]]
for name in files:
    shutil.copyfile(src / name, dest / name)
    os.chmod(dest / name, 0o644)
''',
        vibe_probe.stdout().strip(),
        prefix / pkgdatadir / 'playground' / 'node_modules' / 'vibe-themes',
    )
else
    warning('vibe-themes was not found; install it before starting the playground')
endif

webview_dir = 'packages' / 'tmd-webview'
install_data(
    [
        webview_dir / 'package.json',
        webview_dir / 'build.mjs',
        webview_dir / 'tsconfig.json',
        webview_dir / 'README.md',
        webview_dir / 'LICENSE',
    ],
    install_dir: pkgdatadir / webview_dir,
)
install_subdir(webview_dir / 'src', install_dir: pkgdatadir / webview_dir)

webview_available = false
if not get_option('tmd-webview').disabled()
    webview_probe = run_command(
        node,
        '-e',
        '''const { createRequire } = require('module');
const path = require('path');
const root = process.argv[1];
const bases = [path.join(root, 'packages/tmd-webview/package.json'), path.join(root, 'package.json'), path.resolve(root, '../tmdcheck/web/package.json')];
for (const name of ['typescript', 'esbuild', 'markdown-it', '@types/markdown-it/package.json']) {
  if (!bases.some(base => { try { createRequire(base).resolve(name); return true; } catch { return false; } })) process.exit(1);
}''',
        meson.project_source_root(),
        check: false,
    )
    webview_available = webview_probe.returncode() == 0
    if not webview_available
        if get_option('tmd-webview').enabled()
            error('tmd-webview build dependencies are missing')
        else
            warning('tmd-webview build dependencies are missing; installing its sources without building it')
        endif
    endif
endif

if webview_available
    webview_sources = [
        webview_dir / 'src' / 'badges.ts',
        webview_dir / 'src' / 'index.ts',
        webview_dir / 'src' / 'media.ts',
        webview_dir / 'src' / 'metadata.ts',
        webview_dir / 'src' / 'renderer.ts',
        webview_dir / 'src' / 'types.ts',
    ]
    custom_target(
        'tmd-webview',
        input: webview_sources + ts_sources + [
            webview_dir / 'build.mjs',
            webview_dir / 'package.json',
            webview_dir / 'src' / 'styles' / 'defaults.css',
            webview_dir / 'src' / 'styles' / 'document.css',
            webview_dir / 'src' / 'styles' / 'tasks.css',
            webview_dir / 'src' / 'styles' / 'features.css',
        ],
        output: 'tmd-webview-dist.tar',
        command: [
            python,
            '-c',
            '''import subprocess, sys, tarfile, tempfile
from pathlib import Path
with tempfile.TemporaryDirectory() as tmp:
    out = Path(tmp) / "dist"
    subprocess.run([sys.argv[1], sys.argv[2], "--out-dir", str(out)], check=True)
    with tarfile.open(sys.argv[3], "w") as archive:
        for file in sorted(out.iterdir()):
            archive.add(file, arcname=file.name)
''',
            node.full_path(),
            meson.project_source_root() / webview_dir / 'build.mjs',
            '@OUTPUT@',
        ],
        build_by_default: true,
    )
    meson.add_install_script(
        python,
        '-c',
        '''import os, sys, tarfile
dest = os.environ.get("DESTDIR", "") + sys.argv[2]
os.makedirs(dest, exist_ok=True)
with tarfile.open(sys.argv[1]) as archive:
    for member in archive.getmembers():
        if member.isfile() and os.path.basename(member.name) == member.name:
            with archive.extractfile(member) as src, open(os.path.join(dest, member.name), "wb") as out:
                out.write(src.read())
            os.chmod(os.path.join(dest, member.name), 0o644)
''',
        meson.current_build_dir() / 'tmd-webview-dist.tar',
        prefix / pkgdatadir / webview_dir / 'dist',
    )
endif
install_subdir(
    'editors',
    install_dir: pkgdatadir,
    exclude_directories: ['eclipse/build', 'intellij/build', 'intellij/.gradle'],
    exclude_files: ['eclipse/.gitignore', 'intellij/.gitignore'],
)

# Man + info pages from AsciiDoctor (manpage backend + HTML→Texinfo→makeinfo).
docs_built = custom_target(
    'tmdspec-docs',
    input: [
        'man/tmdspec.adoc',
        'scripts/build-docs.sh',
    ],
    output: ['tmdspec.1', 'tmdspec.info'],
    command: [
        meson.project_source_root() / 'scripts' / 'build-docs.sh',
        '@INPUT0@',
        meson.current_build_dir(),
        meson.project_version(),
        project_year.to_string(),
        project_author,
        project_email,
    ],
    build_by_default: true,
    install: true,
    install_dir: [mandir / 'man1', infodir],
)

man_i18n_langs = ['fr', 'it', 'de', 'es', 'es_MX', 'zh_CN', 'ja', 'ko', 'ar']
foreach lang : man_i18n_langs
    translated_man = 'man' / lang / 'tmdspec.adoc'
    if fs.exists(translated_man)
        custom_target(
            'tmdspec-man-' + lang,
            input: translated_man,
            output: 'tmdspec-' + lang + '.1',
            command: [
                asciidoctor,
                '-b', 'manpage',
                '-a', 'project-version=' + meson.project_version(),
                '-a', 'project-year=' + project_year.to_string(),
                '-a', 'project-author=' + project_author,
                '-a', 'project-email=' + project_email,
                '-o', '@OUTPUT@',
                '@INPUT@',
            ],
            build_by_default: true,
            install: true,
            install_dir: mandir / lang / 'man1',
        )
    endif
endforeach

meson.add_install_script(
    python,
    '-c',
    '''import os, sys
from pathlib import Path
root = Path(os.environ.get("DESTDIR", "") + sys.argv[1])
for lang in sys.argv[2:]:
    src = root / lang / "man1" / ("tmdspec-" + lang + ".1")
    if src.exists():
        src.replace(src.with_name("tmdspec.1"))
''',
    mandir,
    man_i18n_langs,
)

# Ensure doc tools were found (used by scripts/build-docs.sh on PATH).
assert(asciidoctor.found())
assert(pandoc.found())
assert(makeinfo.found())


zfr = find_program('zfr', required: false)
if zfr.found()
    run_target(
        'posync',
        command: [
            zfr,
            'translate',
            '--sync',
            '-C', meson.project_source_root(),
        ],
    )

    run_target(
        'look',
        command: [
            zfr,
            'build',
            '--look',
            '-C', meson.project_source_root(),
            '-b', meson.project_build_root(),
        ],
    )
endif
