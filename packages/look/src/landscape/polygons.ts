import { type Point2, pointsEqual } from "./points";
import { distanceToSegment } from "./segments";

/** Signed area via shoelace. Positive = winding matches +x then +y (CW in y-down). */
export function signedPolygonArea(points: readonly Point2[]): number {
  if (points.length < 3) return 0;
  let sum = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}

/** Floor area in mm². Always non-negative. */
export function polygonArea(points: readonly Point2[]): number {
  return Math.abs(signedPolygonArea(points));
}

export function polygonCentroid(points: readonly Point2[]): Point2 {
  if (points.length === 0) return { x: 0, y: 0 };
  if (points.length < 3) {
    const x = points.reduce((s, p) => s + p.x, 0) / points.length;
    const y = points.reduce((s, p) => s + p.y, 0) / points.length;
    return { x, y };
  }
  const area = signedPolygonArea(points);
  if (area === 0) {
    const x = points.reduce((s, p) => s + p.x, 0) / points.length;
    const y = points.reduce((s, p) => s + p.y, 0) / points.length;
    return { x, y };
  }
  let cx = 0;
  let cy = 0;
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    const cross = a.x * b.y - b.x * a.y;
    cx += (a.x + b.x) * cross;
    cy += (a.y + b.y) * cross;
  }
  const f = 1 / (6 * area);
  return { x: cx * f, y: cy * f };
}

export function pointInPolygon(p: Point2, polygon: readonly Point2[]): boolean {
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i, i += 1) {
    const a = polygon[i]!;
    const b = polygon[j]!;
    const intersect =
      a.y > p.y !== b.y > p.y &&
      p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y || Number.EPSILON) + a.x;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function closePolygon(points: readonly Point2[]): Point2[] {
  if (points.length === 0) return [];
  const first = points[0]!;
  const last = points[points.length - 1]!;
  if (pointsEqual(first, last, 1)) return points.slice(0, -1);
  return [...points];
}

export function polygonBounds(points: readonly Point2[]): {
  min: Point2;
  max: Point2;
} | null {
  if (points.length === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { min: { x: minX, y: minY }, max: { x: maxX, y: maxY } };
}

/** Shortest distance from a point to any edge of the polygon. */
export function distanceToPolygonBoundary(p: Point2, polygon: readonly Point2[]): number {
  const poly = closePolygon(polygon);
  if (poly.length < 2) return Infinity;
  let min = Infinity;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    min = Math.min(min, distanceToSegment(p, a, b));
  }
  return min;
}
