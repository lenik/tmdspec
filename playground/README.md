# Query playground

The playground is a local web application for trying [mdquery](../doc/mdquery.md) and [tmdquery](../doc/tmdquery.md).

The playground is the Node.js package `tmd-playground`. From the repository root:

```sh
npm --prefix playground install --registry=https://registry.npmmirror.com
npm --prefix playground run build
cargo build --workspace
npm run playground
```

You can also run `npm start` in this directory or use the `tmd-playground` executable. Open the address printed by the server, by default `http://127.0.0.1:4173/`. Use `tmd-playground --port 8080` or `tmdspec playground --port 8080` to choose another port. The server listens only on the local computer.

The playground starts with tmdquery. Drag the dividers between the editors and results, or between the document and query, to resize the panels. The dividers also respond to the arrow keys; double-click a divider to restore its default position.

TMD results open in the preview by default. Click a task's checkbox to toggle its state, or right-click a task to change its state or priority, change its privacy, copy it, delete it, or show it in the source document. These changes update the document editor and the result's source view. Changing a heading in a task tree changes the tasks displayed under that heading and preserves the original heading.

The playground uses [tmd-webview](../packages/tmd-webview/README.md) to preview query results and documents. Enable **Numbering** to show hierarchical task numbers in the preview. The source documents remain unnumbered. The theme button uses vibe-themes, and the interface language selector offers English, French, Italian, German, Spanish, Russian, Simplified Chinese, Traditional Chinese, Japanese, Korean, and Arabic. The browser remembers these preferences.

The web interface is written in React and TypeScript in [src](src). Run `npm run dev` in this directory to start the Vite development server at `http://127.0.0.1:5173/`, which forwards API requests to a local playground server. Run `npm run build` to type-check and build the production interface.

Run the package tests with `npm test` in this directory.

The playground requires the `mdquery` and `tmdquery` executables. It looks in the Cargo target directories and then in `PATH`. Set `TMDSPEC_MDQUERY` and `TMDSPEC_TMDQUERY` to use specific executables.

- [demo](demo) contains Markdown and TMD documents. Dates in the TMD demo documents are shifted to the current date when the page loads.
- [templates.json](templates.json) contains basic and complex example queries for both languages. The additional documents `catalog.md`, `release.tmd`, and `operations.tmd` are selected automatically when you choose an example that uses them.

Select documents with the checkboxes, choose a template, and edit the documents or the query. Results appear on the right and update as you type. Modifications are shown as document differences. Applying a modification changes only the documents in the current browser page.

Before executing a query, the playground runs `describe`. If the estimated cost exceeds the threshold, the playground displays a warning and waits for confirmation.

In the query editor, single quotes mark literals in `select` and `where`, for example `select 'hello, ', text`. For editing actions, quoted text is passed as the action argument, for example `add 'Write tests' from project.tmd`. Double quotes group text and are removed.
