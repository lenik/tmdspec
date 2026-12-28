# tmd-webview

An extensible renderer for Markdown and TMD (Todo Markdown) documents. It renders tasks, document metadata, tags, assignees, priorities, schedules, images, mathematics, and diagrams. String rendering works in both Node.js and browsers; mounting requires a browser DOM.

## Installation

Install the tarball attached to a [GitHub release](https://github.com/lenik/tmdspec/releases), replacing `VERSION` with the release version:

```sh
npm install https://github.com/lenik/tmdspec/releases/download/vVERSION/tmd-webview-VERSION.tgz
```

The release tarball includes the `tmdspec` library. Debian and Ubuntu users can install the `tmd-webview` system package, which places the renderer in `/usr/share/tmdspec/packages/tmd-webview`.

## Build

From the root of the tmdspec repository:

```sh
node scripts/install-deps.mjs tmd-webview
npm --prefix packages/tmd-webview run build
npm --prefix packages/tmd-webview test
```

The build produces:

| Output | Description |
| --- | --- |
| `dist/index.js`, `dist/*.d.ts` | Node.js and bundler ES module with TypeScript declarations |
| `dist/tmd-webview.browser.js` | Standalone browser ES module, including all dependencies |
| `dist/tmd-webview.global.js` | Standalone browser script exposing the `TmdWebview` global |
| `dist/style.css` | Combined stylesheet |

The build reuses dependencies installed in this package, in the tmdspec repository, or in a sibling `tmdcheck/web` checkout.

## Usage with a bundler

```ts
import { mountWebview, renderToHtml } from "tmd-webview";
import "tmd-webview/style.css";

const source = `---
tags: [work]
---
# Project

- [ ] Write documentation #docs @alice [ priority:: 2 ]
  - [x] Draft examples
`;

const html: string = renderToHtml(source);
const numbered: string = renderToHtml(source, { taskNumbering: true });

const view = mountWebview(document.querySelector<HTMLElement>("#preview")!, source, {
  onTaskClick({ line, mark }) {
    console.log(line, mark);
  },
});
view.update(source + "\n- [ ] Another task", { taskNumbering: true });
view.destroy();
```

## Usage without a bundler

```html
<link rel="stylesheet" href="/tmd-webview/style.css">
<div id="preview"></div>
<script type="module">
  import { mountWebview } from "/tmd-webview/tmd-webview.browser.js";

  mountWebview(document.getElementById("preview"), "- [ ] Hello #tag");
</script>
```

Alternatively, load `tmd-webview.global.js` with a classic `<script>` tag and use `TmdWebview`.

## API

- `renderToHtml(document, options?)`: returns an HTML string. A document is a string or an object with a `source` property, such as a parsed tmdspec document.
- `mountWebview(element, document?, options?)`: adds the `tmd-webview` class to the element and renders the document. Returns a controller:
  - `update(document, options?)` renders new content and merges the supplied options into previous options.
  - `getSource()` returns the last supplied source.
  - `toMarkdown()` converts the current DOM content to Markdown.
  - `destroy()` removes listeners and clears the element.
- `createRenderer(options?)`: creates an independent renderer. It provides `render`, `renderBlock`, `mount`, `extend`, and the underlying markdown-it instance as `markdown`. `extend` creates another renderer with additional extensions.

### Rendering options

| Option | Default | Description |
| --- | --- | --- |
| `taskNumbering` | `false` | Display hierarchical task numbers: 1, 1.1, 1.1.1. Only the rendered HTML changes. |
| `tmd` | `true` | Interpret TMD task syntax and metadata. |
| `metadata` | `true` | Display front matter, heading tags, and additional task fields. |
| `startLine` | `1` | One-based line number of the first input line. |
| `prefs` | `{}` | Markdown preferences, including `inlineMath`, `highlight`, `diagrams`, `codeLineNumbers`, `codeAutoWrap`, `smartQuotes`, and `preserveWhitespace`. |
| `display` | | Schedule display settings: `lifecycle_display` (`none`, `schedule`, `all`), `schedule_display`, and `show_full_datetime`. |

`createRenderer` also accepts `extensions`, `draggableTasks` (default `false`), and `onTaskClick`. The click callback reports the task; it does not modify the source automatically. `mountWebview` accepts `onTaskContextMenu`, which reports a task when the user right-clicks it.

## Extensions

```ts
import { createRenderer } from "tmd-webview";

const renderer = createRenderer({
  extensions: [
    {
      setup(md) {
        // Register additional markdown-it plugins or renderer rules.
      },
      renderTask(task, html) {
        return html.replace("<li", '<li data-custom="yes"');
      },
      renderCodeBlock({ language, content }) {
        return undefined; // Use the default renderer.
      },
      transformHtml(html) {
        return html;
      },
      afterRender(element) {
        // Enhance the mounted DOM.
      },
    },
  ],
});
```

Available hooks:

- `setup(md)` configures markdown-it after the built-in plugins are installed.
- `transformSource(source, context)` changes the input used for rendering.
- `transformTokens(tokens, context)` modifies parsed tokens.
- `getDisplaySettings()` supplies dynamic schedule display settings.
- `getDecryptedContent(token)` and `renderEncryptedTask(...)` customize encrypted tasks.
- `renderTaskBadges(...)`, `renderPriorityBadge(...)`, and `renderTask(...)` customize task markup.
- `renderCodeBlock(...)` can replace rendering for selected fenced code blocks.
- `transformHtml(html, context)` post-processes the complete HTML.
- `afterRender(element, context)` runs after mounting or updating a DOM element.

Hooks run in extension order. HTML returned by a hook is inserted directly, so extensions must escape untrusted text. Raw HTML in documents is disabled by default.

## Styling

Import `tmd-webview/style.css` and place rendered HTML inside an element with the class `tmd-webview`. The standalone stylesheet follows the system color scheme; set `data-theme="light"` or `data-theme="dark"` on the container to choose a scheme. Override CSS variables such as `--accent`, `--surface`, `--text`, and `--line` on the container to customize colors.

The individual stylesheets `tmd-webview/styles/document.css`, `tmd-webview/styles/tasks.css`, and `tmd-webview/styles/features.css` contain the shared rendering rules without the standalone theme defaults.

## License

AGPL-3.0-or-later, with the supplemental terms included in [LICENSE](LICENSE).
