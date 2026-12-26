# TMD for Kate

Syntax highlighting, folding, completion, snippets, and linting for TMD (Todo Markdown) files in Kate. The installer and language server require Python 3 and use only its standard library.

## Installation

From this directory:

```sh
./install.sh
```

Restart Kate. Under **Settings → Configure Kate → Plugins**, enable **LSP Client**, **Snippets**, and **External Tools**. When Kate first asks whether to start the TMD language server, allow it.

The installer respects `XDG_DATA_HOME` and `XDG_CONFIG_HOME` and installs:

| File | Default location | Purpose |
| --- | --- | --- |
| `syntax/tmd.xml` | `~/.local/share/org.kde.syntax-highlighting/syntax/tmd.xml` | Highlighting and folding |
| `snippets/tmd.xml` | `~/.local/share/ktexteditor_snippets/data/tmd.xml` | Code snippets |
| `lsp/` | `~/.local/share/tmdspec/kate/lsp/` | Language server |
| LSP configuration | `~/.config/kate/lspclient/settings.json` | Registers the server for TMD |
| `externaltools/` | `~/.config/kate/externaltools/` | Manual lint and fix tools |
| `tmd-mime.xml` | `~/.local/share/mime/packages/tmdspec.xml` | Associates `.tmd` files with `text/x-tmd` |

Existing LSP server entries are preserved. If the installer changes an existing LSP configuration, it saves a backup as `settings.json.tmd-backup`; rewriting that file removes any comments. The installer refuses to overwrite unrelated files.

To remove the integration:

```sh
./install.sh --uninstall
```

For highlighting only, copy `syntax/tmd.xml` to the syntax directory above.

## Usage

Open a `.tmd` file. Kate selects the **TMD** highlighting mode automatically; you can also select it under **Tools → Highlighting → Markup → TMD**.

Highlighting covers Markdown, canonical tasks, attributes, metadata, identifiers, tags, assignees, wiki links, highlights, directives, diagrams, math, and front matter. Invalid task states and obsolete aliases are marked as errors. Fenced code does not highlight tasks.

Kate folds headings, nested lists and tasks, fenced code, front matter, display math, and comments using the regions in the syntax definition. Use the folding controls in the left margin or **View → Code Folding**.

### Completion and snippets

The bundled language server supplies completion through Kate's LSP Client plugin. Press **Ctrl+Space** to complete task states, metadata, attributes, directives, tags, assignees, wiki links, and diagram languages.

Snippets work independently of the language server. Type a snippet prefix such as `task`, `fulltask`, `private`, `directive`, `mermaid`, or `math`, or open the Snippets panel. Metadata snippets are named `meta-priority`, `meta-due`, and so on.

### Linting

Install `tmdspec` or `tmdlint` on `PATH`. The language server lints unsaved content when the document opens, changes, or is saved. Diagnostics appear in Kate's diagnostics panel, and suggested corrections are available through **LSP Client** code actions. If the CLI is missing, completion and highlighting remain available.

The **Tools → External Tools → TMD** menu also provides:

- **TMD Lint** (`tmdlint` editor command): saves the document and displays lint results.
- **TMD Fix Aliases** (`tmdfix` editor command): saves the document, runs `tmdspec lint --fix`, and reloads it.

Set environment variables before starting Kate to customize the integration:

```sh
TMD_CLI=/path/to/tmdspec kate
TMD_CLI_COMPLETION=1 kate   # Use `tmdspec complete` instead of built-in completion
```

If Kate uses a custom LSP configuration file, add the `tmd` entry from `lsp/settings.json` to that file and replace `@INSTALL_DIR@` with `~/.local/share/tmdspec/kate` as an absolute path.
