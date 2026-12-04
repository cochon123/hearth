import { lerpAngle } from "./angles";

export interface GlidePose {
  x: number;
  y: number;
  z: number;
  yaw: number;
  pitch: number;
}

/**
 * Smootherstep. Slow at both ends so a glide into a doorway does not lurch.
 * 0 at the start, 1 at the end, and less than linear through the first quarter.
 */
export function easeInOut(t: number): number {
  const x = t <= 0 ? 0 : t >= 1 ? 1 : t;
  return x * x * x * (x * (x * 6 - 15) + 10);
}

export function sampleGlide(from: GlidePose, to: GlidePose, t: number): GlidePose {
  const e = easeInOut(t);
  return {
    x: from.x + (to.x - from.x) * e,
    y: from.y + (to.y - from.y) * e,
    z: from.z + (to.z - from.z) * e,
    yaw: lerpAngle(from.yaw, to.yaw, e),
    pitch: from.pitch + (to.pitch - from.pitch) * e,
  };
}
