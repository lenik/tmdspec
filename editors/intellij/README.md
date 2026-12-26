# TMD Editor for IntelliJ IDEA

Language support for Todo Markdown (`.tmd`) files in IntelliJ IDEA 2024.3 and later. Building requires Java 17 or later.

## Features

- Syntax highlighting for Markdown and canonical TMD syntax: task states, attributes, metadata, identifiers, tags, assignees, wiki links, highlights, directives, images, diagrams, mathematics, front matter, and comments. Colors can be customized under **Settings > Editor > Color Scheme > TMD**.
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

The build compiles the plugin, runs the tests, and creates `build/dist/tmd-intellij-1.0.0.zip`.

`./build.sh test` performs the same build and tests. `./build.sh clean` removes build output.

The build automatically locates an installed IntelliJ IDEA or Android Studio. To select one explicitly:

```sh
IDEA_HOME=/path/to/idea ./build.sh
```

If no IDE is installed, the build downloads IntelliJ IDEA Community 2024.3.5 (about 800 MB) from the Huawei Cloud Maven mirror into `.deps/`. Set `TMD_IDEA_MIRROR` to another Maven repository root, or `TMD_OFFLINE=1` to disable downloads.

This directory is self-contained and can be copied independently.

## Installation

1. Open **Settings > Plugins**.
2. Click the gear icon and choose **Install Plugin from Disk...**.
3. Select `build/dist/tmd-intellij-1.0.0.zip`.
4. Restart the IDE if prompted.

For manual installation, extract the ZIP file into the IDE's plugins directory.

## Usage

Open a `.tmd` file. To edit another Markdown file as TMD, use **File > File Properties > Associate with File Type...** and select **TMD**.

- Press **Ctrl+Space** for completion.
- Use the folding controls in the gutter or **Code > Folding**.
- Press **Alt+Enter** on a diagnostic to apply a suggested fix.

## Linting

Install the TMD command-line tool so that `tmdspec` is on `PATH`. The plugin runs:

```sh
tmdspec lint --format json --stdin /absolute/path/file.tmd
```

The current editor contents, including unsaved changes, are sent to standard input. If `tmdspec` is unavailable, the plugin tries `tmdlint`.

Configure the executable or disable linting under **Settings > Tools > TMD**. The `TMDSPEC_LINT` environment variable can also specify the executable when no preference is set.

Linting runs in the background and times out after 10 seconds. If the CLI is missing or fails, the editor continues to work and displays built-in diagnostics.

## License

AGPL-3.0-or-later. See [LICENSE](LICENSE).
