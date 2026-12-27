import { createRenderer } from "./renderer";
import type { MountOptions, RenderOptions, TmdWebview, WebviewDocument } from "./types";

export * from "./types";
export {
  createRenderer,
  markGlyph,
  markFromChar,
  stripHtmlComments,
  type DesignSourceBlock,
  type LegacyRenderer,
} from "./renderer";
export * from "./media";
export * from "./badges";

const defaultRenderer = createRenderer();

/** Render a Markdown or TMD document to an HTML string. */
export function renderToHtml(document: WebviewDocument, options: RenderOptions = {}): string {
  return defaultRenderer.render(document, options);
}

/** Render a document into an element and return a controller for updating it. */
export function mountWebview(
  element: HTMLElement,
  document: WebviewDocument = "",
  options: MountOptions = {},
): TmdWebview {
  return defaultRenderer.mount(element, document, options);
}

export const {
  decoratePreviewMedia,
  serializeDesignNode,
  previewToMarkdown,
  countTasks,
} = defaultRenderer;
