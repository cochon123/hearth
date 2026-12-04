import type { Platform } from "./types";

interface WindowControlsOverlayLike {
  readonly visible: boolean;
  addEventListener(type: "geometrychange", listener: EventListener): void;
  removeEventListener(type: "geometrychange", listener: EventListener): void;
}

/**
 * Mirror the window onto `<html>`, for CSS: `data-hearth-desktop` (the system the desktop app runs on), `data-hearth-maximized` (the rounded window border drops when the studio fills the screen),
 * and the `wco` class while the Window Controls Overlay is shown (T3 Code pattern: its geometry is the `env(titlebar-area-*)` CSS vars, which keep the custom title bar clear of the native buttons).
 * Set once, by the root. Returns a disposer.
 */
export function syncDocumentWithPlatform(platform: Platform): () => void {
  if (typeof document === "undefined") return () => {};
  const html = document.documentElement;

  if (platform.kind === "desktop" && platform.os) html.dataset.hearthDesktop = platform.os;
  else delete html.dataset.hearthDesktop;

  delete html.dataset.hearthMaximized;
  const stopState = platform.window.onState((state) => {
    if (state.maximized) html.dataset.hearthMaximized = "true";
    else delete html.dataset.hearthMaximized;
  });

  const overlay = typeof navigator === "undefined"
    ? undefined
    : (navigator as Navigator & { windowControlsOverlay?: WindowControlsOverlayLike }).windowControlsOverlay;
  const updateOverlay = () => html.classList.toggle("wco", overlay !== undefined && overlay.visible);
  updateOverlay();
  overlay?.addEventListener("geometrychange", updateOverlay);

  return () => {
    delete html.dataset.hearthDesktop;
    stopState();
    overlay?.removeEventListener("geometrychange", updateOverlay);
  };
}
