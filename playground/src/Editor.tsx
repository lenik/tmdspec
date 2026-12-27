// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useLayoutEffect, useMemo, useRef } from "react";

interface Props {
  id: string;
  wrapId: string;
  className: string;
  label: string;
  value: string;
  revision?: number;
  focus?: { line: number; revision: number } | null;
  highlight: (text: string) => string;
  onChange: (value: string) => void;
  readOnly?: boolean;
}

export function Editor({ id, wrapId, className, label, value, revision = 0, focus, highlight, onChange, readOnly = false }: Props) {
  const input = useRef<HTMLTextAreaElement>(null);
  const pre = useRef<HTMLPreElement>(null);
  const html = useMemo(() => ({ __html: highlight(value) + "\n" }), [highlight, value]);

  const sync = () => {
    if (input.current && pre.current) {
      pre.current.scrollTop = input.current.scrollTop;
      pre.current.scrollLeft = input.current.scrollLeft;
    }
  };

  useLayoutEffect(() => {
    if (input.current) {
      input.current.scrollTop = 0;
      input.current.scrollLeft = 0;
    }
    sync();
  }, [revision]);

  useLayoutEffect(sync, [value]);

  const focusRevision = focus?.revision;
  useLayoutEffect(() => {
    const area = input.current;
    if (!area || !focus) return;
    const lines = area.value.split("\n");
    const index = Math.max(0, Math.min(lines.length - 1, focus.line - 1));
    let start = 0;
    for (let i = 0; i < index; i++) start += lines[i].length + 1;
    area.setSelectionRange(start, start + lines[index].length);

    // Measure wrapped lines to bring the corresponding source line into view.
    const mirror = document.createElement("div");
    const style = getComputedStyle(area);
    for (const property of [
      "font", "padding", "border", "boxSizing", "lineHeight", "letterSpacing",
      "whiteSpace", "overflowWrap", "wordBreak", "tabSize",
    ] as const) {
      mirror.style[property] = style[property];
    }
    mirror.style.position = "fixed";
    mirror.style.visibility = "hidden";
    mirror.style.pointerEvents = "none";
    mirror.style.top = "0";
    mirror.style.left = "0";
    mirror.style.width = `${area.clientWidth}px`;
    mirror.style.direction = "ltr";
    mirror.textContent = area.value.slice(0, start);
    const marker = document.createElement("span");
    marker.textContent = lines[index] || " ";
    mirror.appendChild(marker);
    document.body.appendChild(mirror);
    const top = marker.getBoundingClientRect().top - mirror.getBoundingClientRect().top;
    const bottom = top + marker.getBoundingClientRect().height;
    mirror.remove();
    if (top < area.scrollTop || bottom > area.scrollTop + area.clientHeight) {
      area.scrollTop = Math.max(0, top - area.clientHeight / 3);
    }
    sync();
    // Only a new preview interaction should move the editor selection.
  }, [focusRevision]);

  return (
    <div className={`editor ${className}`} id={wrapId} dir="ltr">
      <pre ref={pre} dir="ltr" aria-hidden="true"><code dir="ltr" dangerouslySetInnerHTML={html} /></pre>
      <textarea
        ref={input}
        dir="ltr"
        id={id}
        spellCheck={false}
        autoCapitalize="off"
        autoComplete="off"
        aria-label={label}
        value={value}
        readOnly={readOnly}
        onChange={(e) => onChange(e.target.value)}
        onScroll={sync}
      />
    </div>
  );
}
