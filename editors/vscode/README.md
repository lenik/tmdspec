# TMD for Visual Studio Code

Editor support for TMD (Todo Markdown) `.tmd` files. Requires VS Code 1.75 or later. The extension is plain JavaScript and has no runtime dependencies.

## Installation

From this directory:

```sh
node scripts/package.js
code --install-extension tmd-language-1.3.0.vsix
```

The packaging script uses `zip` when available and otherwise writes the archive with Node.js. It does not download anything. Pass an output path as the first argument to write the package elsewhere.

For development, you can also copy or link this directory to `~/.vscode/extensions/lenik.tmd-language-1.3.0`.

## Usage

Open a `.tmd` file, or choose **TMD (Todo Markdown)** with **Change Language Mode**.

- **Highlighting:** Markdown, tasks (`[ ]`, `[x]`, `[-]`, `[/]`), presentation attributes, trailing metadata and identifiers, tags, assignees, wiki links, highlights, directives, diagrams, math, and front matter. Invalid task states and obsolete aliases are marked as errors. Fenced code does not highlight tasks.
- **Folding:** headings, nested tasks and lists, fenced code, front matter, display math, and comments.
- **Completion:** press Ctrl+Space for task states, metadata and values, attributes, directives, tags, assignees, wiki links, and fence languages.
- **Snippets:** type a prefix such as `task`, `fulltask`, `private`, `directive`, `mermaid`, `math`, or `frontmatter`. The full list is in `snippets/tmd.json`.
- **Linting:** diagnostics run when a document opens, changes, or is saved, using the current unsaved content. Use the light bulb or Ctrl+. to apply a suggested fix or change a task's state.

Commands in the Command Palette:

- **TMD: Lint Document**
- **TMD: Apply All Suggested Fixes**
- **TMD: Toggle Task Completion**

Linting requires the `tmdspec` CLI (or `tmdlint`) on `PATH`. Highlighting, folding, snippets, and built-in completion work without it. The CLI is disabled in untrusted workspaces.

## Settings

| Setting | Default | Description |
| --- | --- | --- |
| `tmd.cliPath` | `tmdspec` | Executable name or path. The default falls back to `tmdlint`. A `.js`, `.mjs`, or `.cjs` path is run with Node.js. |
| `tmd.lint.enabled` | `true` | Enable diagnostics. |
| `tmd.lint.delay` | `400` | Milliseconds to wait after an edit before linting. |
| `tmd.timeout` | `10000` | CLI timeout in milliseconds. |
| `tmd.completion.useCli` | `false` | Use `tmdspec complete`, falling back to built-in completion if the CLI fails. |

To use the CLI from a checkout of this repository, set `tmd.cliPath` to the absolute path of `bin/tmdspec.mjs`. CLI errors are written to the **TMD** output channel.

## Tests

```sh
node --test test/*.test.js
```
