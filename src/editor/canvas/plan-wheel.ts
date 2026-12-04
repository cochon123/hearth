import { wheelPixels, type WheelGesture } from "./wheel-gesture";

export const PLAN_SCALE_MIN = 0.001;
export const PLAN_SCALE_MAX = 0.4;
/** Pixel-wheel gain so a mouse notch (~100px) zooms ~12%, like Google Earth. */
const PLAN_WHEEL_ZOOM_GAIN = 0.00125;
/** Pinch deltas are small: a pinch that spreads the fingers to twice their gap about doubles the plan. */
const PLAN_PINCH_ZOOM_GAIN = 0.01;

type PlanViewport = {
  panX: number;
  panY: number;
  scale: number;
};

type PlanWheelInput = {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  metaKey: boolean;
  /** How the wheel was moved; without it every event zooms, pinch included. */
  gesture?: WheelGesture;
};

function clampPlanScale(scale: number): number {
  return Math.min(PLAN_SCALE_MAX, Math.max(PLAN_SCALE_MIN, scale));
}

/**
 * A mouse wheel zooms toward the cursor, like Google Earth. On a trackpad two
 * fingers slide the plan and a pinch zooms, like any map. Where a pinch never
 * arrives, the gesture reader hands two fingers over as a wheel, so they zoom.
 */
export function nextPlanViewportFromWheel(
  viewport: PlanViewport,
  event: PlanWheelInput,
  screen: { x: number; y: number },
): PlanViewport {
  if (event.gesture === "swipe") {
    const dx = wheelPixels(event.deltaX, event.deltaMode);
    const dy = wheelPixels(event.deltaY, event.deltaMode);
    if (dx === 0 && dy === 0) return viewport;
    return { scale: viewport.scale, panX: viewport.panX - dx, panY: viewport.panY - dy };
  }
  const dy = wheelPixels(event.deltaY, event.deltaMode);
  if (dy === 0) return viewport;
  const gain = event.gesture === "pinch" ? PLAN_PINCH_ZOOM_GAIN : PLAN_WHEEL_ZOOM_GAIN;
  const worldX = (screen.x - viewport.panX) / viewport.scale;
  const worldY = (screen.y - viewport.panY) / viewport.scale;
  const scale = clampPlanScale(viewport.scale * Math.exp(-dy * gain));
  return {
    scale,
    panX: screen.x - worldX * scale,
    panY: screen.y - worldY * scale,
  };
}
