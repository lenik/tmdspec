export type MediaSize = { w: number | null; h: number | null };

export type ImageExtraAttrs = {
  classes?: string[];
  id?: string;
  widthRaw?: string;
  heightRaw?: string;
  attrs?: Record<string, string>;
};

export function mdDest(path: string): string {
  if (/[\s()<>]/.test(path)) {
    return `<${path.replace(/[<>]/g, "")}>`;
  }
  return path;
}

export function formatImageAttrBlock(size?: MediaSize | null, extra?: ImageExtraAttrs | null): string {
  const tokens: string[] = [];
  if (extra?.id) tokens.push(`#${extra.id}`);
  if (extra?.classes) {
    for (const c of extra.classes) {
      if (c) tokens.push(`.${c}`);
    }
  }
  const wVal = extra?.widthRaw || (size?.w ? String(size.w) : "");
  const hVal = extra?.heightRaw || (size?.h ? String(size.h) : "");
  if (wVal) tokens.push(`width=${wVal}`);
  if (hVal) tokens.push(`height=${hVal}`);
  if (extra?.attrs) {
    for (const [k, v] of Object.entries(extra.attrs)) {
      if (k === "width" || k === "height") continue;
      tokens.push(/\s/.test(v) ? `${k}="${v}"` : `${k}=${v}`);
    }
  }
  return tokens.length ? `{${tokens.join(" ")}}` : "";
}

export function imageMarkdown(
  alt: string,
  path: string,
  size?: MediaSize | null,
  extra?: ImageExtraAttrs | null,
): string {
  const dest = mdDest(path);
  const block = formatImageAttrBlock(size, extra);
  return `![${alt}](${dest})${block}`;
}

export function mediaTag(tag: "audio" | "video", path: string, size?: MediaSize | null): string {
  const attrs = [`controls`, `src="${path}"`];
  if (size?.w) {
    attrs.push(`width="${size.w}"`);
  }
  if (size?.h) {
    attrs.push(`height="${size.h}"`);
  }
  return `<${tag} ${attrs.join(" ")}></${tag}>`;
}

export function readElementSize(el: HTMLElement): MediaSize {
  if (el.classList.contains("section-icon")) {
    return { w: null, h: null };
  }
  const w = Number(el.getAttribute("width") || el.style.width.replace(/px$/, "") || 0);
  const h = Number(el.getAttribute("height") || el.style.height.replace(/px$/, "") || 0);
  return {
    w: Number.isFinite(w) && w > 0 ? Math.round(w) : null,
    h: Number.isFinite(h) && h > 0 ? Math.round(h) : null,
  };
}

export function readImageExtraAttrs(el: HTMLElement): ImageExtraAttrs {
  const classes = (el.dataset.imgClasses || "").split(/\s+/).filter(Boolean);
  const id = el.dataset.imgId || "";
  const widthRaw = el.dataset.imgW || "";
  const heightRaw = el.dataset.imgH || "";
  let attrs: Record<string, string> | undefined;
  if (el.dataset.imgAttrs) {
    try {
      attrs = JSON.parse(el.dataset.imgAttrs) as Record<string, string>;
    } catch {
      attrs = undefined;
    }
  }
  return { classes, id, widthRaw, heightRaw, attrs };
}

export function applyElementSize(el: HTMLElement, size: MediaSize): void {
  if (el.classList.contains("section-icon")) {
    return;
  }
  if (size.w) {
    el.setAttribute("width", String(size.w));
    el.style.width = `${size.w}px`;
  }
  if (size.h) {
    el.setAttribute("height", String(size.h));
    el.style.height = `${size.h}px`;
  }
}

