import type MarkdownIt from "markdown-it";
import type Token from "markdown-it/lib/token.mjs";
import type { Schedule } from "tmdspec/schedule";
import type { TaskExtensions } from "tmdspec/task-ext";
import type { TaskField } from "tmdspec/task-syntax";

export type PreviewRenderPrefs = {
  strictMode?: boolean;
  headingStyle?: string;
  ulMarker?: string;
  olStyle?: string;
  inlineMath?: boolean;
  subscript?: boolean;
  superscript?: boolean;
  highlight?: boolean;
  diagrams?: boolean;
  smartQuotes?: boolean;
  smartDashes?: boolean;
  codeLineNumbers?: boolean;
  codeAutoWrap?: boolean;
  mathLineBreak?: boolean;
  mathPhysics?: boolean;
  mathAutoNumber?: boolean;
  preserveWhitespace?: boolean;
};

export type TaskMark = "open" | "done" | "closed" | "cancelled";

export interface DisplaySettings {
  lifecycle_display?: string;
  schedule_display?: string;
  show_full_datetime?: boolean;
}

export interface TaskInfo {
  /** One-based line in the rendered source. */
  line: number;
  mark: TaskMark;
  checked: boolean;
  /** Hierarchical number when numbering is enabled, for example "1.2". */
  number?: string;
  private: boolean;
  schedule: Schedule | null;
  extensions: TaskExtensions;
  fields: TaskField[];
  blockId: string;
}

export interface RenderOptions {
  /** Parse TMD tasks and metadata. Defaults to true. */
  tmd?: boolean;
  prefs?: PreviewRenderPrefs;
  /** Display hierarchical task numbers (1, 1.1, 1.1.1). Defaults to false. */
  taskNumbering?: boolean;
  /** Render document front matter, heading tags, and additional task fields. Defaults to true. */
  metadata?: boolean;
  /** One-based source line of the first line of this input. Defaults to 1. */
  startLine?: number;
  display?: DisplaySettings;
}

export interface RenderContext {
  source: string;
  options: RenderOptions;
}

export interface TaskClickEvent {
  line: number;
  mark: TaskMark;
  element: HTMLElement;
  event: MouseEvent;
}

/**
 * Hooks for customizing an independent renderer. HTML returned by rendering
 * hooks is inserted as HTML; extensions must escape untrusted content.
 */
export interface WebviewExtension {
  /** Register markdown-it plugins or override renderer rules after built-in setup. */
  setup?: (md: MarkdownIt) => void;
  /** Transform the source before parsing. Preserve line count to retain source line numbers. */
  transformSource?: (source: string, context: RenderContext) => string;
  /** Inspect or modify parsed tokens before HTML is generated. */
  transformTokens?: (tokens: Token[], context: RenderContext) => void;
  /** Supply display settings dynamically, for example from application state. */
  getDisplaySettings?: () => DisplaySettings;
  /** Return decrypted text for an encrypted task, if available. */
  getDecryptedContent?: (token: string) => string | undefined;
  /** Replace the HTML of an encrypted task. */
  renderEncryptedTask?: (content: { plain?: string; token: string }, defaultRender: () => string) => string;
  /** Customize task badges for tags, assignees, priorities, and time estimates. */
  renderTaskBadges?: (extensions: TaskExtensions, line: number, defaultRender: () => string) => string;
  /** Customize priority badges attached to headings and other blocks. */
  renderPriorityBadge?: (priority: number, defaultRender: () => string) => string;
  /** Customize the opening HTML of a task list item, including its controls and badges. */
  renderTask?: (task: TaskInfo, html: string) => string;
  /** Return HTML to override a fenced code block, or undefined to use the default. */
  renderCodeBlock?: (code: { language: string; content: string; token: Token }) => string | undefined;
  /** Transform the complete rendered HTML. */
  transformHtml?: (html: string, context: RenderContext) => string;
  /** Decorate a mounted DOM element after each render. */
  afterRender?: (element: HTMLElement, context: RenderContext) => void;
}

export interface WebviewOptions extends RenderOptions {
  extensions?: WebviewExtension[];
  /** Allow dragging task list items. Defaults to false. */
  draggableTasks?: boolean;
  /** Called when the user activates a task checkbox in a mounted view. */
  onTaskClick?: (task: TaskClickEvent) => void;
}

export type WebviewDocument = string | { readonly source: string };

export interface TmdWebview {
  readonly element: HTMLElement;
  /** Render a new document. Options are merged with the previous options. */
  update(document: WebviewDocument, options?: RenderOptions): void;
  /** Return the most recently supplied source without presentation changes. */
  getSource(): string;
  /** Convert the current DOM content back to Markdown. */
  toMarkdown(): string;
  /** Remove event listeners and clear the mounted content. */
  destroy(): void;
}

export interface TmdRenderer {
  readonly markdown: MarkdownIt;
  render(document: WebviewDocument, options?: RenderOptions): string;
  renderBlock(block: string, startLine: number, options?: RenderOptions): string;
  mount(element: HTMLElement, document?: WebviewDocument, options?: MountOptions): TmdWebview;
  /** Create an independent renderer that adds extensions to this renderer's extensions. */
  extend(options: WebviewOptions): TmdRenderer;
}

export interface MountOptions extends RenderOptions {
  onTaskClick?: (task: TaskClickEvent) => void;
  /** Called when the user opens the context menu of a task. */
  onTaskContextMenu?: (task: TaskClickEvent) => void;
}
