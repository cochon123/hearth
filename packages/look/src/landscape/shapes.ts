import type { Point2 } from "./points";
import { signedPolygonArea } from "./polygons";
export function convexHull(points: readonly Point2[]): Point2[] {
  const uniq: Point2[] = [];
  const sorted = [...points].sort((a, b) => a.x - b.x || a.y - b.y);
  for (const p of sorted) {
    const prev = uniq[uniq.length - 1];
    if (prev && Math.abs(prev.x - p.x) < 0.5 && Math.abs(prev.y - p.y) < 0.5) continue;
    uniq.push(p);
  }
  if (uniq.length < 3) return uniq;
  const cross = (o: Point2, a: Point2, b: Point2) => (a.x - o.x) * (b.y - o.y) - (a.y - o.y) * (b.x - o.x);
  const lower: Point2[] = [];
  for (const p of uniq) {
    while (lower.length >= 2 && cross(lower[lower.length - 2]!, lower[lower.length - 1]!, p) <= 0) lower.pop();
    lower.push(p);
  }
  const upper: Point2[] = [];
  for (let i = uniq.length - 1; i >= 0; i -= 1) {
    const p = uniq[i]!;
    while (upper.length >= 2 && cross(upper[upper.length - 2]!, upper[upper.length - 1]!, p) <= 0) upper.pop();
    upper.push(p);
  }
  lower.pop();
  upper.pop();
  const hull = lower.concat(upper);
  // Standard chain is CCW in y-up, which is the negative winding in plan y-down.
  return signedPolygonArea(hull) < 0 ? hull.reverse() : hull;
}

/**
 * Push every edge of a polygon outward by `distMm`. Returns null when the
 * offset collapses (a waist, a spike). Positive distance grows the polygon.
 */
export function miterPoint(corner: Point2, normal: Point2, otherNormal: Point2, distMm: number): Point2 {
  const dot = normal.x * otherNormal.x + normal.y * otherNormal.y;
  const denom = 1 + dot;
  if (denom < 0.25) return { x: corner.x + normal.x * distMm, y: corner.y + normal.y * distMm };
  const s = distMm / denom;
  return { x: corner.x + (normal.x + otherNormal.x) * s, y: corner.y + (normal.y + otherNormal.y) * s };
}

/** Drop a closing duplicate vertex and any zero-length edge. */
