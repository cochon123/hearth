/**
 * Which notes to draw. Recomputed a few times a second from the camera,
 * never once per frame.
 */

export const LABEL_MAX_DISTANCE_M = 14;
export const LABEL_FADE_START_M = 8;
export const LABEL_CAP = 120;

export function labelDistanceOpacity(distance: number): number {
  return Math.max(0, Math.min(1, (LABEL_MAX_DISTANCE_M - distance) / (LABEL_MAX_DISTANCE_M - LABEL_FADE_START_M)));
}

export interface LabelPoint {
  x: number;
  y: number;
  z: number;
}

export interface CameraSample {
  x: number;
  y: number;
  z: number;
  /** Unit look direction. */
  fx: number;
  fy: number;
  fz: number;
}

export interface VisibleLabel {
  index: number;
  distance: number;
  /** 0 at the far edge, 1 nearby. */
  opacity: number;
  /** Surface and annotation text retain their world size. */
  scale: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/**
 * Labels in front of the camera, within `LABEL_MAX_DISTANCE_M`, nearest first,
 * capped so a whole house does not become a wall of numbers.
 */
export function selectVisibleLabels(
  points: readonly LabelPoint[],
  camera: CameraSample,
  cap = LABEL_CAP,
): VisibleLabel[] {
  const ranked: VisibleLabel[] = [];
  for (let index = 0; index < points.length; index += 1) {
    const point = points[index]!;
    const dx = point.x - camera.x;
    const dy = point.y - camera.y;
    const dz = point.z - camera.z;
    const distance = Math.hypot(dx, dy, dz);
    if (distance > LABEL_MAX_DISTANCE_M || distance < 1e-4) continue;
    const ahead = (dx * camera.fx + dy * camera.fy + dz * camera.fz) / distance;
    if (ahead <= 0.05) continue;
    const fade =
      distance <= LABEL_FADE_START_M
        ? 1
        : 1 - (distance - LABEL_FADE_START_M) / (LABEL_MAX_DISTANCE_M - LABEL_FADE_START_M);
    ranked.push({
      index,
      distance,
      opacity: clamp(fade, 0, 1),
      scale: 1,
    });
  }
  ranked.sort((a, b) => a.distance - b.distance);
  return ranked.length > cap ? ranked.slice(0, cap) : ranked;
}
