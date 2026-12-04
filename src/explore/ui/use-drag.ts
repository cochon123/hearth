"use client";

import { useCallback, useRef, type PointerEvent as ReactPointerEvent } from "react";

/**
 * Pointer dragging inside one element, reported as 0–1 fractions of its box.
 * `onMove` runs while the pointer is down; `onEnd` once on release, which is
 * where a colour or a slider commits (one undo step, not one per pixel).
 */
export function useDrag(onMove: (x: number, y: number) => void, onEnd: () => void) {
  const dragging = useRef(false);

  const report = useCallback(
    (event: ReactPointerEvent<HTMLElement>) => {
      const rect = event.currentTarget.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) return;
      const x = Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width));
      const y = Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height));
      onMove(x, y);
    },
    [onMove],
  );

  return {
    onPointerDown: (event: ReactPointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      dragging.current = true;
      event.currentTarget.setPointerCapture(event.pointerId);
      report(event);
    },
    onPointerMove: (event: ReactPointerEvent<HTMLElement>) => {
      if (dragging.current) report(event);
    },
    onPointerUp: (event: ReactPointerEvent<HTMLElement>) => {
      if (!dragging.current) return;
      dragging.current = false;
      event.currentTarget.releasePointerCapture(event.pointerId);
      onEnd();
    },
    onPointerCancel: () => {
      if (!dragging.current) return;
      dragging.current = false;
      onEnd();
    },
  };
}
