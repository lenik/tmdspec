# TMD for Vim and Neovim

Syntax highlighting, folding, completion, templates, and linting for TMD (Todo Markdown) files.

## Installation

From this directory:

```sh
./install.sh          # Vim and Neovim
./install.sh --vim    # Vim only
./install.sh --nvim   # Neovim only
./install.sh --uninstall
```

The installer copies the plugin into `~/.vim/pack/tmdspec/start/tmd` and `~/.local/share/nvim/site/pack/tmdspec/start/tmd`, respecting `XDG_DATA_HOME` for Neovim. Set `VIM_USER_DIR` to change the Vim destination.

With a plugin manager, point it at this directory. You can also add the directory to your runtime path. Enable filetype detection and syntax highlighting in Vim:

```vim
filetype plugin indent on
syntax on
```

## Usage

Files ending in `.tmd`, in any letter case, use the `tmd` filetype. To use TMD for Markdown files as well, set `let g:tmd_markdown = 1` before opening them.

Highlighting covers Markdown, canonical task states, attributes, metadata, identifiers, inline tags, assignees, wiki links, highlights, directives, diagrams, math, and front matter. Invalid states and obsolete aliases are marked as errors. Tasks inside fenced code are treated as code.

Folding includes headings, nested tasks and lists, fenced code, front matter, display math, and comments. Folds start open. Use `zc` to close a fold, `zo` to open it, `zM` to close all folds, and `zR` to open all folds.

In Insert mode, press **Ctrl+X Ctrl+O** for context-sensitive completion.

### Commands

| Command | Action |
| --- | --- |
| `:TmdLint` | Lint the current buffer and show diagnostics. Default mapping: `<LocalLeader>l`. |
| `:TmdFix` | Apply suggested fixes to the current buffer. |
| `:TmdClear` | Clear diagnostics. |
| `:TmdToggle` | Toggle the current task between open and done. Default mapping: `<LocalLeader>x`. |
| `:TmdTemplate name` | Insert a template. Use Tab to list names, such as `task`, `directive`, `mermaid`, `math`, and `frontmatter`. |

Linting requires `tmdspec` or `tmdlint` on `PATH`. It runs automatically when a TMD buffer opens, is saved, changes in Normal mode, or leaves Insert mode. Unsaved content is linted directly. Vim displays signs and text properties; Neovim uses its built-in diagnostics. Results are also placed in the location list (`:lopen`).

### Snippets

- `snippets/tmd.snippets`: vim-snippets / snipMate format.
- `UltiSnips/tmd.snippets`: UltiSnips format.

Both directories are included in the installed plugin. `:TmdTemplate` works without a snippet plugin.

## Configuration

Set these variables in your Vim or Neovim configuration:

```vim
let g:tmd_cli = '/path/to/tmdspec'  " Executable path; defaults to tmdspec, then tmdlint
let g:tmd_lint_auto = 1             " Set to 0 to disable automatic linting
let g:tmd_lint_on_change = 1        " Set to 0 to lint only on opening and saving
let g:tmd_open_loclist = 1          " Set to 0 to keep the location list closed after :TmdLint
let g:tmd_folding = 1               " Set to 0 to disable TMD folding
let g:no_tmd_maps = 1               " Disable default mappings
```

You can define your own mappings with `<Plug>(tmd-toggle)` and `<Plug>(tmd-lint)`.
