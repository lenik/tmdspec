// Copyright (C) 2026 Lenik <tmdcheck@bodz.net>
// SPDX-License-Identifier: AGPL-3.0-or-later

import { useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { stored, store } from "./controller";

export const MIN_SPLIT = 20;
export const MAX_SPLIT = 80;

function clamp(value: number): number {
  return Math.min(MAX_SPLIT, Math.max(MIN_SPLIT, value));
}

export function useSplit(key: string, initial: number): [number, (value: number) => void] {
  const [value, setValue] = useState(() => {
    const saved = Number(stored(key, String(initial)));
    return Number.isFinite(saved) ? clamp(saved) : initial;
  });
  return [value, (next) => {
    const v = clamp(next);
    setValue(v);
    store(key, String(v));
  }];
}

interface Props {
  id: string;
  direction: "horizontal" | "vertical";
  label: string;
  value: number;
  initial: number;
  controls: string;
  onChange: (value: number) => void;
}

export function Splitter({ id, direction, label, value, initial, controls, onChange }: Props) {
  const dragging = useRef<number | null>(null);
  const horizontal = direction === "horizontal";

  const move = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging.current !== e.pointerId) return;
    const sash = e.currentTarget;
    const parent = sash.parentElement;
    if (!parent) return;
    const rect = parent.getBoundingClientRect();
    const style = getComputedStyle(parent);
    const size = sash.getBoundingClientRect();
    let percent: number;
    if (horizontal) {
      const left = rect.left + parseFloat(style.paddingLeft);
      const right = rect.right - parseFloat(style.paddingRight);
      const available = right - left - size.width;
      if (available <= 0) return;
      const offset = style.direction === "rtl" ? right - e.clientX : e.clientX - left;
      percent = ((offset - size.width / 2) / available) * 100;
    } else {
      const top = rect.top + parseFloat(style.paddingTop);
      const bottom = rect.bottom - parseFloat(style.paddingBottom);
      const available = bottom - top - size.height;
      if (available <= 0) return;
      percent = ((e.clientY - top - size.height / 2) / available) * 100;
    }
    onChange(clamp(percent));
  };

  const stop = (e: PointerEvent<HTMLDivElement>) => {
    if (dragging.current === e.pointerId) {
      dragging.current = null;
      delete e.currentTarget.dataset.dragging;
    }
  };

  const keyDown = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 10 : 2;
    const rtl = getComputedStyle(e.currentTarget).direction === "rtl";
    let next: number | undefined;
    if (e.key === "Home") next = MIN_SPLIT;
    else if (e.key === "End") next = MAX_SPLIT;
    else if (e.key === "Enter") next = initial;
    else if (horizontal && e.key === "ArrowLeft") next = value + (rtl ? step : -step);
    else if (horizontal && e.key === "ArrowRight") next = value + (rtl ? -step : step);
    else if (!horizontal && e.key === "ArrowUp") next = value - step;
    else if (!horizontal && e.key === "ArrowDown") next = value + step;
    if (next !== undefined) {
      e.preventDefault();
      onChange(clamp(next));
    }
  };

  return (
    <div
      id={id}
      className={`splitter splitter-${direction}`}
      role="separator"
      tabIndex={0}
      aria-label={label}
      title={label}
      aria-controls={controls}
      aria-orientation={horizontal ? "vertical" : "horizontal"}
      aria-valuemin={MIN_SPLIT}
      aria-valuemax={MAX_SPLIT}
      aria-valuenow={Math.round(value)}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        e.preventDefault();
        e.currentTarget.focus();
        dragging.current = e.pointerId;
        e.currentTarget.dataset.dragging = "true";
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={move}
      onPointerUp={stop}
      onPointerCancel={stop}
      onLostPointerCapture={stop}
      onDoubleClick={() => onChange(initial)}
      onKeyDown={keyDown}
    />
  );
}
