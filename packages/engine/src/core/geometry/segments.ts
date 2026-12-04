import { distance, lerpPoint, type Point2 } from "./points";

export function segmentLength(a: Point2, b: Point2): number {
  return distance(a, b);
}

export function segmentDirection(a: Point2, b: Point2): Point2 {
  const len = segmentLength(a, b);
  if (len === 0) return { x: 0, y: 0 };
  return { x: (b.x - a.x) / len, y: (b.y - a.y) / len };
}

/** Unit normal rotated 90° CCW in y-down space (points toward the “left” of A→B). */
export function segmentNormal(a: Point2, b: Point2): Point2 {
  const d = segmentDirection(a, b);
  return { x: -d.y, y: d.x };
}

export function pointAlongSegment(a: Point2, b: Point2, offsetMm: number): Point2 {
  const len = segmentLength(a, b);
  if (len === 0) return { x: a.x, y: a.y };
  return lerpPoint(a, b, offsetMm / len);
}

interface Projection {
  /** 0 at A, 1 at B; may be outside [0, 1]. */
  t: number;
  point: Point2;
  /** Distance from query point to the projected point. */
  distanceMm: number;
  /** Distance from A along the segment (may be outside [0, length]). */
  offsetMm: number;
  onSegment: boolean;
}

export function projectPointOnSegment(p: Point2, a: Point2, b: Point2): Projection {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const lenSq = abx * abx + aby * aby;
  if (lenSq === 0) {
    const d = distance(p, a);
    return { t: 0, point: { ...a }, distanceMm: d, offsetMm: 0, onSegment: true };
  }
  const t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / lenSq;
  const point = { x: a.x + abx * t, y: a.y + aby * t };
  const len = Math.sqrt(lenSq);
  const clamped = t < 0 ? a : t > 1 ? b : point;
  const onSegment = t >= 0 && t <= 1;
  return {
    t,
    point,
    distanceMm: distance(p, onSegment ? point : clamped),
    offsetMm: t * len,
    onSegment,
  };
}

export function distanceToSegment(p: Point2, a: Point2, b: Point2): number {
  const proj = projectPointOnSegment(p, a, b);
  if (proj.onSegment) return proj.distanceMm;
  return Math.min(distance(p, a), distance(p, b));
}

/** Intersection of infinite lines p + t r and q + u s. Null if parallel. */
export function intersectLines(p: Point2, r: Point2, q: Point2, s: Point2): Point2 | null {
  const det = r.x * s.y - r.y * s.x;
  if (Math.abs(det) < 1e-12) return null;
  const t = ((q.x - p.x) * s.y - (q.y - p.y) * s.x) / det;
  return { x: p.x + r.x * t, y: p.y + r.y * t };
}

export function rangesOverlap(
  a0: number,
  a1: number,
  b0: number,
  b1: number,
  eps = 0.5,
): boolean {
  const aMin = Math.min(a0, a1);
  const aMax = Math.max(a0, a1);
  const bMin = Math.min(b0, b1);
  const bMax = Math.max(b0, b1);
  return aMin < bMax - eps && bMin < aMax - eps;
}
