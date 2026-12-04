"use client";

/**
 * One hover commit per frame for the 3D scene.
 *
 * R3F fires pointerover/out per mesh per event with no coalescing, so a fast
 * pointer sweep used to call `setHover` (a full scene render walk) several
 * times per frame. The 2D plan already coalesces to one hit-test per frame;
 * this is the same rule for the 3D side: latest id wins, flushed on the next
 * animation frame. Worst-case visual lag is one frame (16 ms).
 */

type HoverFn = (id: string | null) => void;

let pending: { id: string | null; fn: HoverFn } | null = null;
let raf = 0;

export function scheduleHoverCommit(fn: HoverFn, id: string | null): void {
  pending = { id, fn };
  if (raf) return;
  if (typeof requestAnimationFrame === "undefined") {
    // Non-browser runtimes (tests, SSR): preserve synchronous behavior.
    pending = null;
    fn(id);
    return;
  }
  raf = requestAnimationFrame(() => {
    raf = 0;
    const next = pending;
    pending = null;
    if (next) next.fn(next.id);
  });
}
