# TMD Editor for Eclipse

Editor for Todo Markdown (`.tmd`) files in Eclipse 2024-03 or later. Requires Java 17 or later.

## Features

- Syntax highlighting for Markdown and canonical TMD syntax: task states, attributes, metadata, identifiers, tags, assignees, wiki links, highlights, directives, images, diagrams, mathematics, front matter, and comments. Light and dark themes are supported.
- Folding for headings, nested tasks and lists, fenced code, front matter, display mathematics, and multiline comments.
- Context-sensitive completion for tasks, metadata, directives, attributes, tags, assignees, wiki links, and diagram fences.
- Asynchronous linting with the `tmdspec` CLI and quick fixes for suggested corrections.

The editor recognizes only canonical task states (`[ ]`, `[x]`, `[-]`, `[/]`) and canonical metadata keys. Invalid legacy forms are marked as errors. Content inside fenced code blocks is kept literal.

## Build and test

Run from this directory:

```sh
./build.sh
```

On Windows:

```bat
build.cmd
```

The build compiles the plugin, runs the tests, and creates:

- `build/dist/org.tmdspec.eclipse_1.0.0.jar`
- `build/dist/tmd-eclipse-1.0.0.zip`

`./build.sh test` performs the same build and tests. `./build.sh clean` removes build output.

The build automatically locates an installed Eclipse. To select one explicitly:

```sh
ECLIPSE_HOME=/path/to/eclipse ./build.sh
```

If Eclipse is not installed, the build downloads the required Eclipse bundles from `https://maven.aliyun.com/repository/public` into `.deps/`. Set `TMD_MAVEN_MIRROR` to use another Maven mirror, or `TMD_OFFLINE=1` to disable downloads.

This directory is self-contained and can be copied independently.

## Installation

1. Close Eclipse.
2. Copy `build/dist/org.tmdspec.eclipse_1.0.0.jar` into the `dropins/` directory of your Eclipse installation. Alternatively, extract `build/dist/tmd-eclipse-1.0.0.zip` into `dropins/`.
3. Start Eclipse. If the editor does not appear, start Eclipse once with the `-clean` option.

To uninstall, remove the copied JAR or extracted files and restart Eclipse.

## Usage

Open a `.tmd` file. To use this editor for another Markdown file, right-click the file and choose **Open With > Other... > TMD Editor**.

- Press **Ctrl+Space** for completion.
- Use the folding controls in the left margin, or right-click and open the **TMD** menu to fold or unfold the document.
- Press **Ctrl+1** on a diagnostic to apply a suggested fix.
- Right-click and choose **TMD > Run TMD Lint** to lint again.

## Linting

Install the TMD command-line tool so that `tmdspec` is on `PATH`. The plugin runs:

```sh
tmdspec lint --format json --stdin /absolute/path/file.tmd
```

The current editor contents, including unsaved changes, are sent to standard input. If `tmdspec` is unavailable, the plugin tries `tmdlint`.

Configure the executable or disable linting under **Window > Preferences > General > Editors > TMD** (on macOS, **Eclipse > Settings > General > Editors > TMD**). The `TMDSPEC_LINT` environment variable can also specify the executable when no preference is set.

Linting runs in the background and times out after 10 seconds. If the CLI is missing or fails, the editor continues to work and displays built-in diagnostics.

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE).
