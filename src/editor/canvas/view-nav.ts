/** Orbit-first 3D navigation with Earth-style zoom; the plan still pans on drag. */

const LEFT_BUTTON = 0;
const MIDDLE_BUTTON = 1;
export const VIEW_DOUBLE_CLICK_MS = 400;
export const VIEW_DOUBLE_CLICK_PX = 8;

export type ViewNavPointer = {
  t: number;
  x: number;
  y: number;
};

export function isLeftPointerButton(button: number): boolean {
  return button === LEFT_BUTTON;
}

export function isMiddlePointerButton(button: number): boolean {
  return button === MIDDLE_BUTTON;
}

/** Ctrl/Cmd + left drag pans in 3D; plain left-drag orbits. */
export function isEarthPanModifier(keys: { ctrlKey: boolean; metaKey: boolean }): boolean {
  return keys.ctrlKey || keys.metaKey;
}

export function isViewDoubleClick(prev: ViewNavPointer | null, next: ViewNavPointer): boolean {
  if (!prev) return false;
  return (
    next.t - prev.t <= VIEW_DOUBLE_CLICK_MS &&
    Math.hypot(next.x - prev.x, next.y - prev.y) <= VIEW_DOUBLE_CLICK_PX
  );
}

export function earth3dLeftDrag(keys: { ctrlKey: boolean; metaKey: boolean }): "orbit" | "pan" {
  return isEarthPanModifier(keys) ? "pan" : "orbit";
}

/** Left-drag pans. Drawing, Shift-box, and dragging a selection keep their own jobs. */
export function earth2dLeftDrag(opts: {
  spaceDown: boolean;
  shiftKey: boolean;
  hittingElement: boolean;
  drawing: boolean;
  movingSelection: boolean;
}): "pan" | "none" {
  if (opts.spaceDown) return "pan";
  if (opts.drawing || opts.movingSelection) return "none";
  if (opts.shiftKey && !opts.hittingElement) return "none";
  return "pan";
}

export function earthCameraMouseButtons<TAction>(
  ACTION: { NONE: TAction; ROTATE: TAction; TRUCK: TAction; DOLLY: TAction },
  opts: { ctrlKey?: boolean; metaKey?: boolean } = {},
): {
  left: TAction;
  middle: TAction;
  right: TAction;
  wheel: TAction;
} {
  return {
    left: earth3dLeftDrag({ ctrlKey: Boolean(opts.ctrlKey), metaKey: Boolean(opts.metaKey) }) === "orbit"
      ? ACTION.ROTATE
      : ACTION.TRUCK,
    middle: ACTION.TRUCK,
    right: ACTION.TRUCK,
    wheel: ACTION.DOLLY,
  };
}
