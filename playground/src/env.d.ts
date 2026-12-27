declare module "*.css";

declare const __TMD_STATIC__: boolean;

declare module "*/static/worker.js" {
  const content: string;
  export default content;
}

declare module "vibe-themes/web/browser" {
  export interface ThemeSwitcher {
    host: HTMLElement;
    destroy(): void;
  }
  export function createThemeSwitcher(options: {
    corner?: string;
    mount?: Element;
    storageKey?: string;
    viewModeKey?: string;
    schemeFilterKey?: string;
    defaultThemeId?: string;
    outline?: string;
    size?: string;
  }): ThemeSwitcher;
}
