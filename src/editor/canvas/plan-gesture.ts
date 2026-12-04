import { PLAN_SCALE_MAX, PLAN_SCALE_MIN } from "./plan-wheel";

/** What the plan camera is: `screen = world * scale + pan`. */
export type PlanCamera = {
  panX: number;
  panY: number;
  scale: number;
};

type Point = { x: number; y: number };

/** A pinch that closes to under this many pixels is too small to read a zoom from. */
const PINCH_MIN_GAP_PX = 12;

/** One arrow press slides the plan by this share of the shorter side of the view. */
const KEY_PAN_SHARE = 0.18;
/** Holding Shift slides three times as far. */
const KEY_PAN_SHIFT_FACTOR = 3;
/** One press of plus or minus changes the zoom by this much. */
export const KEY_ZOOM_STEP = 1.25;

function clampScale(scale: number): number {
  return Math.min(PLAN_SCALE_MAX, Math.max(PLAN_SCALE_MIN, scale));
}

function midpoint(a: Point, b: Point): Point {
  return { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * Two fingers on the plan. The plan grows or shrinks with the gap between them,
 * and the spot under the fingers' midpoint stays under it, so a pinch also slides
 * the plan along with the hand, like any map.
 */
export function pinchPlanCamera(
  start: { camera: PlanCamera; a: Point; b: Point },
  now: { a: Point; b: Point },
): PlanCamera {
  const startGap = Math.hypot(start.a.x - start.b.x, start.a.y - start.b.y);
  if (startGap < PINCH_MIN_GAP_PX) return start.camera;
  const gap = Math.hypot(now.a.x - now.b.x, now.a.y - now.b.y);
  const scale = clampScale(start.camera.scale * (gap / startGap));
  const from = midpoint(start.a, start.b);
  const to = midpoint(now.a, now.b);
  const worldX = (from.x - start.camera.panX) / start.camera.scale;
  const worldY = (from.y - start.camera.panY) / start.camera.scale;
  return { scale, panX: to.x - worldX * scale, panY: to.y - worldY * scale };
}

/** Zoom about a point on screen, keeping the spot under it still. */
export function zoomPlanCameraAt(camera: PlanCamera, factor: number, at: Point): PlanCamera {
  const scale = clampScale(camera.scale * factor);
  const worldX = (at.x - camera.panX) / camera.scale;
  const worldY = (at.y - camera.panY) / camera.scale;
  return { scale, panX: at.x - worldX * scale, panY: at.y - worldY * scale };
}

type PlanKeyInput = {
  key: string;
  shiftKey: boolean;
  ctrlKey: boolean;
  metaKey: boolean;
  altKey: boolean;
};

/**
 * Arrow keys slide the plan, plus and minus zoom about the middle of the view.
 * Returns the new camera, or null when the key is not one of these. Keys held
 * with Ctrl, Cmd or Alt are left to the browser and to the shell shortcuts.
 */
export function planCameraFromKey(
  camera: PlanCamera,
  event: PlanKeyInput,
  size: { w: number; h: number },
): PlanCamera | null {
  if (event.ctrlKey || event.metaKey || event.altKey) return null;
  const step = Math.min(size.w, size.h) * KEY_PAN_SHARE * (event.shiftKey ? KEY_PAN_SHIFT_FACTOR : 1);
  switch (event.key) {
    // The plan moves the way the view does: Right shows what lies to the right.
    case "ArrowLeft":
      return { ...camera, panX: camera.panX + step };
    case "ArrowRight":
      return { ...camera, panX: camera.panX - step };
    case "ArrowUp":
      return { ...camera, panY: camera.panY + step };
    case "ArrowDown":
      return { ...camera, panY: camera.panY - step };
    case "+":
    case "=":
      return zoomPlanCameraAt(camera, KEY_ZOOM_STEP, { x: size.w / 2, y: size.h / 2 });
    case "-":
    case "_":
      return zoomPlanCameraAt(camera, 1 / KEY_ZOOM_STEP, { x: size.w / 2, y: size.h / 2 });
    default:
      return null;
  }
}

/** The words a screen reader reads when the plan takes focus, and the ones the buttons repeat. */
export const PLAN_KEYBOARD_HELP =
  "Arrow keys move the plan. Plus and minus zoom. 0 shows the whole house. Right bracket picks the next piece, left bracket the one before, Escape lets go.";
