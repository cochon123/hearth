/**
 * Tells a mouse wheel from a trackpad. Browsers report both as `wheel`, so a
 * two-finger swipe would otherwise zoom like a wheel notch. Pinch arrives as
 * ctrl + wheel on every platform.
 */
export type WheelGesture = "pinch" | "wheel" | "swipe";

type WheelSample = {
  deltaX: number;
  deltaY: number;
  deltaMode: number;
  ctrlKey: boolean;
  timeStamp: number;
};

/** A wheel notch is at least this many pixels; trackpads move a few at a time. */
const WHEEL_NOTCH_MIN_PX = 50;
/** Events closer than this belong to one gesture, so a swipe never turns into a zoom halfway. */
const GESTURE_GAP_MS = 180;

function looksLikeTrackpad(event: WheelSample): boolean {
  if (event.deltaMode !== 0) return false;
  return event.deltaX !== 0 || Math.abs(event.deltaY) < WHEEL_NOTCH_MIN_PX;
}

/**
 * Where a pinch never arrives (the Linux app draws in an X11 window), pass
 * `pinch: false`: two fingers then zoom like a wheel instead of sliding.
 */
export function createWheelGestureReader({ pinch = true }: { pinch?: boolean } = {}): (event: WheelSample) => WheelGesture {
  let last = Number.NEGATIVE_INFINITY;
  let trackpad = false;
  return (event) => {
    const fresh = event.timeStamp - last > GESTURE_GAP_MS;
    last = event.timeStamp;
    if (event.ctrlKey) return "pinch";
    if (fresh) trackpad = looksLikeTrackpad(event);
    else if (event.deltaMode === 0 && event.deltaX !== 0) trackpad = true;
    return trackpad && pinch ? "swipe" : "wheel";
  };
}

/** Wheel deltas in pixels, whatever unit the browser chose. */
export function wheelPixels(value: number, deltaMode: number): number {
  if (deltaMode === 1) return value * 16;
  if (deltaMode === 2) return value * 800;
  return value;
}
