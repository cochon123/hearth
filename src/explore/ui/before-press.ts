"use client";

import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react";
import { useExploreStore } from "../store";

/** A press longer than this is a peek at the old house; shorter is a tap that switches it. */
export const PEEK_MS = 350;

interface Press {
  at: number;
  /** Whether the old house was already showing when the press began. */
  wasOn: boolean;
}

/**
 * How "Before" answers a finger, a mouse or a key, the same wherever the
 * button is drawn: a tap shows the old house until the next tap, a hold shows
 * it only while held, Enter and Space switch it on and off. A press that is
 * cut short (the button goes away, focus leaves, the pointer is taken) puts
 * the house back as the press found it.
 */
export function useBeforePress() {
  const comparing = useExploreStore((s) => s.comparing);
  const press = useRef<Press | null>(null);

  const cancel = () => {
    const started = press.current;
    if (!started) return;
    press.current = null;
    useExploreStore.getState().setComparing(started.wasOn);
  };
  // The row or button can disappear under a held finger (the toolbar folds into "More").
  useEffect(() => () => cancel(), []);

  const props = {
    "aria-pressed": comparing,
    onPointerDown: (event: PointerEvent<HTMLElement>) => {
      if (event.button !== 0) return;
      event.preventDefault();
      const now = useExploreStore.getState().comparing;
      press.current = { at: performance.now(), wasOn: now };
      useExploreStore.getState().setComparing(!now);
      try {
        event.currentTarget.setPointerCapture(event.pointerId);
      } catch {
        // Capture is optional; pointer up, cancel and blur still end the press.
      }
    },
    onPointerUp: () => {
      const started = press.current;
      press.current = null;
      // A quick tap leaves the choice as the press made it; a long press is a peek, and letting go puts back what the press found.
      if (started && performance.now() - started.at >= PEEK_MS) useExploreStore.getState().setComparing(started.wasOn);
    },
    onPointerCancel: cancel,
    onLostPointerCapture: cancel,
    onBlur: cancel,
    // The keyboard has no hold: Enter and Space switch it on and off.
    onClick: (event: MouseEvent<HTMLElement>) => {
      if (event.detail === 0) useExploreStore.getState().setComparing(!useExploreStore.getState().comparing);
    },
    onContextMenu: (event: MouseEvent<HTMLElement>) => event.preventDefault(),
  };
  return { comparing, props };
}
