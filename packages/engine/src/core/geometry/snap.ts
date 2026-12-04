import { distance, type Point2 } from "./points";

export const SNAP_FINE_MM = 50;
export const SNAP_COARSE_MM = 100;

function snapScalar(value: number, gridMm: number): number {
  if (gridMm <= 0) return value;
  return Math.round(value / gridMm) * gridMm;
}

export function snapPoint(p: Point2, gridMm: number): Point2 {
  return { x: snapScalar(p.x, gridMm), y: snapScalar(p.y, gridMm) };
}

export function snapToCandidates(
  p: Point2,
  candidates: readonly Point2[],
  thresholdMm: number,
): Point2 {
  let best: Point2 | null = null;
  let bestDist = thresholdMm;
  for (const c of candidates) {
    const d = distance(p, c);
    if (d <= bestDist) {
      best = c;
      bestDist = d;
    }
  }
  return best ?? p;
}

/** Axis constraint: keep the longer axis, zero the shorter delta (CAD ortho). */
export function orthoFrom(origin: Point2, target: Point2): Point2 {
  const dx = target.x - origin.x;
  const dy = target.y - origin.y;
  if (Math.abs(dx) >= Math.abs(dy)) return { x: target.x, y: origin.y };
  return { x: origin.x, y: target.y };
}
