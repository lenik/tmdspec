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

node = find_program('node', required: true)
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

install_data(
    'tmdspec.bash',
    install_dir: datadir / 'bash-completion' / 'completions',
    rename: 'tmdspec',
)
install_data(['LICENSE', 'README.md', 'README-zh_CN.md'], install_dir: pkgdocdir)
install_subdir('doc', install_dir: pkgdocdir)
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


run_target(
    'posync',
    command: [
        find_program('zfr'),
        'translate',
        '--sync',
        '-C', meson.project_source_root(),
    ],
)

run_target(
    'look',
    command: [
        find_program('zfr'),
        'build',
        '--look',
        '-C', meson.project_source_root(),
        '-b', meson.project_build_root(),
    ],
)
