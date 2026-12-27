# tmdquery desktop application

`tmdquery` is a Tauri desktop application for running [tmdq](../doc/tmdq.md) and [mdq](../doc/mdq.md) queries.

## Build

On Linux, install the Tauri 2 development dependencies, including WebKitGTK 4.1, GTK 3, and librsvg.

```sh
npm --prefix playground install --registry=https://registry.npmmirror.com
node desktop/build.mjs
cargo build --release --workspace
cargo build --release --manifest-path desktop/src-tauri/Cargo.toml
```

Install `mdq`, `tmdq`, `mdquery`, and `tmdquery` into the same directory. The command-line launchers look for `tmdquery` beside themselves and then on `PATH`.

Meson builds and installs the desktop application with `-Dtmdq=true -Dtmdquery=enabled`.

## Usage

```sh
tmdquery
tmdquery -C ~/notes echo where open
tmdq -I ~/notes --gui echo where open order by priority
mdq -I ~/notes --gui echo where header
```

`--gui` opens the desktop application and runs the given query with the same project and search directories.

- The query editor highlights syntax. Run the query with **Run** or Ctrl+Enter. Templates and query history are available above the editor.
- Results load 40 at a time as you scroll, and only results near the visible area are rendered.
- Edit a result and choose **Save to document** to write it back to its source file. Delete one result or select several results for deletion. **Undo** restores the previous content.
- Click a task checkbox to toggle it, or right-click a result for more actions. Click a file location to show the source document.
- Modifying queries show a preview. **Apply changes** writes the proposed changes.
- The status bar shows execution progress, and **Cancel** stops a running query. Expensive queries require confirmation before execution.

If a document changes on disk after a query, editing its results fails and the application asks you to run the query again.

## Limited Markdown launcher

```sh
mdquery
mdquery -I ~/notes select text from search_dirs where header
```

`mdquery` opens the same desktop application in read-only Markdown mode. It supports `echo`, `select`, and `describe`, and lets you view source documents and copy results. Editing, deleting, and TMD-specific actions are available in `tmdquery`.
