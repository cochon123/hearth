import { pointInPolygon, polygonBounds } from "@/core/geometry/polygons";
import { distanceToSegment } from "@/core/geometry/segments";
import type { Point2 } from "@/core/geometry/points";
import type { SpatialBody } from "./types";

interface Bounds2 {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

export function rectangleFootprint(
  center: Point2,
  widthMm: number,
  depthMm: number,
  rotationDeg = 0,
): Point2[] {
  const angle = (rotationDeg * Math.PI) / 180;
  const c = Math.cos(angle);
  const s = Math.sin(angle);
  const hw = widthMm / 2;
  const hd = depthMm / 2;
  return [
    { x: -hw, y: -hd },
    { x: hw, y: -hd },
    { x: hw, y: hd },
    { x: -hw, y: hd },
  ].map((p) => ({
    x: center.x + p.x * c - p.y * s,
    y: center.y + p.x * s + p.y * c,
  }));
}

export function segmentFootprint(a: Point2, b: Point2, widthMm: number): Point2[] {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = (-dy / len) * (widthMm / 2);
  const ny = (dx / len) * (widthMm / 2);
  return [
    { x: a.x + nx, y: a.y + ny },
    { x: b.x + nx, y: b.y + ny },
    { x: b.x - nx, y: b.y - ny },
    { x: a.x - nx, y: a.y - ny },
  ];
}

export function boundsOf(body: SpatialBody): Bounds2 {
  const bounds = polygonBounds(body.footprint);
  if (!bounds) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
  return {
    minX: bounds.min.x,
    minY: bounds.min.y,
    maxX: bounds.max.x,
    maxY: bounds.max.y,
  };
}

function orientation(a: Point2, b: Point2, c: Point2): number {
  return (b.x - a.x) * (c.y - a.y) - (b.y - a.y) * (c.x - a.x);
}

function onSegment(a: Point2, b: Point2, p: Point2): boolean {
  return (
    p.x >= Math.min(a.x, b.x) - 0.01 &&
    p.x <= Math.max(a.x, b.x) + 0.01 &&
    p.y >= Math.min(a.y, b.y) - 0.01 &&
    p.y <= Math.max(a.y, b.y) + 0.01
  );
}

function segmentsIntersect(a: Point2, b: Point2, c: Point2, d: Point2): boolean {
  const o1 = orientation(a, b, c);
  const o2 = orientation(a, b, d);
  const o3 = orientation(c, d, a);
  const o4 = orientation(c, d, b);
  if ((o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0)) return true;
  if (Math.abs(o1) < 0.01 && onSegment(a, b, c)) return true;
  if (Math.abs(o2) < 0.01 && onSegment(a, b, d)) return true;
  if (Math.abs(o3) < 0.01 && onSegment(c, d, a)) return true;
  return Math.abs(o4) < 0.01 && onSegment(c, d, b);
}

function polygonsIntersect(a: readonly Point2[], b: readonly Point2[]): boolean {
  if (a.length < 3 || b.length < 3) return false;
  if (a.some((p) => pointInPolygon(p, b)) || b.some((p) => pointInPolygon(p, a))) return true;
  for (let i = 0; i < a.length; i += 1) {
    const a0 = a[i]!;
    const a1 = a[(i + 1) % a.length]!;
    for (let j = 0; j < b.length; j += 1) {
      if (segmentsIntersect(a0, a1, b[j]!, b[(j + 1) % b.length]!)) return true;
    }
  }
  return false;
}

/** Separating-axis penetration depth for convex physical footprints. */
function minimumConvexOverlap(a: readonly Point2[], b: readonly Point2[]): number {
  let minimum = Infinity;
  for (const polygon of [a, b]) {
    for (let index = 0; index < polygon.length; index += 1) {
      const start = polygon[index]!;
      const end = polygon[(index + 1) % polygon.length]!;
      const axis = { x: -(end.y - start.y), y: end.x - start.x };
      const magnitude = Math.hypot(axis.x, axis.y);
      if (magnitude === 0) continue;
      const unit = { x: axis.x / magnitude, y: axis.y / magnitude };
      const project = (points: readonly Point2[]) => {
        const values = points.map((point) => point.x * unit.x + point.y * unit.y);
        return { min: Math.min(...values), max: Math.max(...values) };
      };
      const pa = project(a);
      const pb = project(b);
      const overlap = Math.min(pa.max, pb.max) - Math.max(pa.min, pb.min);
      if (overlap <= 0) return 0;
      minimum = Math.min(minimum, overlap);
    }
  }
  return minimum;
}

function polygonDistance(a: readonly Point2[], b: readonly Point2[]): number {
  if (polygonsIntersect(a, b)) return 0;
  let best = Infinity;
  for (const p of a) {
    for (let i = 0; i < b.length; i += 1) {
      best = Math.min(best, distanceToSegment(p, b[i]!, b[(i + 1) % b.length]!));
    }
  }
  for (const p of b) {
    for (let i = 0; i < a.length; i += 1) {
      best = Math.min(best, distanceToSegment(p, a[i]!, a[(i + 1) % a.length]!));
    }
  }
  return best;
}

export function prismDistanceMm(a: SpatialBody, b: SpatialBody): number {
  const planar = polygonDistance(a.footprint, b.footprint);
  const vertical = Math.max(0, a.zMinMm - b.zMaxMm, b.zMinMm - a.zMaxMm);
  return Math.hypot(planar, vertical);
}

/**
 * Conservative penetration test. Shrinking both plan bounds and vertical
 * ranges by half the tolerance filters tiny rounding touches without hiding a
 * real clash. Exact polygon testing runs only after that cheap rejection.
 */
export function prismsOverlap(a: SpatialBody, b: SpatialBody, toleranceMm = 0): boolean {
  const ab = boundsOf(a);
  const bb = boundsOf(b);
  const t = Math.max(0, toleranceMm);
  if (
    Math.min(ab.maxX, bb.maxX) - Math.max(ab.minX, bb.minX) <= t ||
    Math.min(ab.maxY, bb.maxY) - Math.max(ab.minY, bb.minY) <= t ||
    Math.min(a.zMaxMm, b.zMaxMm) - Math.max(a.zMinMm, b.zMinMm) <= t
  ) return false;
  return minimumConvexOverlap(a.footprint, b.footprint) > t;
}
