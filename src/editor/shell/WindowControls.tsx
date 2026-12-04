"use client";

import { usePlatform } from "@/platform";

/** Keep loading and recovery screens draggable beneath Electron's native buttons. */
export function DesktopDragStrip() {
  if (!usePlatform().window.chrome.dragRegion) return null;
  return (
    <div
      aria-hidden="true"
      data-hearth-drag-strip
      className="hearth-drag-region fixed inset-x-0 top-0 z-40 h-(--hearth-titlebar-height) select-none"
    />
  );
}
