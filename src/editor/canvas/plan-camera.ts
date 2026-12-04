import type { Viewport } from "@/systems/contract";

/** Screen → world for the plan camera (`screen = world * scale + pan`). */
export function screenToWorld(
  screen: { x: number; y: number },
  viewport: Viewport,
): { x: number; y: number } {
  return {
    x: (screen.x - viewport.panX) / viewport.scale,
    y: (screen.y - viewport.panY) / viewport.scale,
  };
}

export function worldCssTransform(viewport: Viewport): string {
  return `translate3d(${viewport.panX}px, ${viewport.panY}px, 0) scale(${viewport.scale})`;
}

/** Apply the camera on the world group without React reconciling the scene. */
export function applyWorldTransform(el: SVGElement | null | undefined, viewport: Viewport): void {
  if (!el) return;
  // Keep navigation in Chromium's compositor. Mutating the SVG transform
  // attribute repaints the full plan and starves GPU submission.
  el.style.transform = worldCssTransform(viewport);
}

export function viewportsEqual(a: Viewport, b: Viewport): boolean {
  return a.panX === b.panX && a.panY === b.panY && a.scale === b.scale;
}

export const PLAN_GRID_MINOR_MM = 500;
export const PLAN_GRID_MAJOR_MM = 1000;
/** World extent of the tiled grid (mm). 1 km square covers any house pan. */
export const PLAN_GRID_EXTENT_MM = 500_000;

export function planGridFade(scale: number): { fade: number; minorFade: number } {
  const fade = clamp01((scale - 0.016) / 0.04);
  const minorFade = clamp01((scale - 0.028) / 0.035);
  return { fade, minorFade };
}

export function planHairMm(scale: number): number {
  return 1 / Math.max(scale, 0.001);
}

function clamp01(n: number): number {
  return Math.min(1, Math.max(0, n));
}
