import type { Point2 } from "@/core/geometry/points";
import { signedPolygonArea } from "@/core/geometry/polygons";
import { intersectLines, segmentDirection, segmentNormal } from "@/core/geometry/segments";
import type { FinishStack, ResolvedFinish } from "@/systems/finishes/types";

/**
 * Split a finish stack into the bands that cover `[fromMm, toMm]` above the
 * floor. The last band runs to the top of the face.
 */
export function bandsBetween(
  stack: FinishStack,
  fromMm: number,
  toMm: number,
): { fromMm: number; toMm: number; finish: ResolvedFinish }[] {
  if (toMm - fromMm < 0.5 || stack.length === 0) return [];
  const out: { fromMm: number; toMm: number; finish: ResolvedFinish }[] = [];
  let cursor = 0;
  for (const band of stack) {
    const top = band.upToMm ?? Number.POSITIVE_INFINITY;
    const lo = Math.max(fromMm, cursor);
    const hi = Math.min(toMm, top);
    if (hi - lo > 0.5) out.push({ fromMm: lo, toMm: hi, finish: band });
    cursor = top;
    if (cursor >= toMm - 0.5) break;
  }
  return out;
}

/** Monotone-chain convex hull. Output winds the same way as a positive plan polygon. */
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
export function offsetPolygon(poly: readonly Point2[], distMm: number): Point2[] | null {
  if (poly.length < 3 || Math.abs(distMm) < 0.01) return [...poly];
  const area = signedPolygonArea(poly);
  if (Math.abs(area) < 1) return null;
  const sign = area >= 0 ? 1 : -1;
  const n = poly.length;
  const lines = poly.map((p, i) => {
    const q = poly[(i + 1) % n]!;
    const normal = segmentNormal(p, q);
    const shift = -distMm * sign;
    return {
      p: { x: p.x + normal.x * shift, y: p.y + normal.y * shift },
      dir: segmentDirection(p, q),
    };
  });
  const out: Point2[] = [];
  for (let i = 0; i < n; i += 1) {
    const prev = lines[(i + n - 1) % n]!;
    const cur = lines[i]!;
    const hit = intersectLines(prev.p, prev.dir, cur.p, cur.dir);
    if (!hit || !Number.isFinite(hit.x) || !Number.isFinite(hit.y)) return null;
    out.push(hit);
  }
  if (signedPolygonArea(out) * area <= 0) return null;
  return out;
}

/** Outer corner where two equal offsets meet. Falls back to a plain offset. */
export function miterPoint(corner: Point2, normal: Point2, otherNormal: Point2, distMm: number): Point2 {
  const dot = normal.x * otherNormal.x + normal.y * otherNormal.y;
  const denom = 1 + dot;
  if (denom < 0.25) return { x: corner.x + normal.x * distMm, y: corner.y + normal.y * distMm };
  const s = distMm / denom;
  return { x: corner.x + (normal.x + otherNormal.x) * s, y: corner.y + (normal.y + otherNormal.y) * s };
}

/** Drop a closing duplicate vertex and any zero-length edge. */
export function cleanRing(poly: readonly Point2[]): Point2[] {
  const out: Point2[] = [];
  for (const p of poly) {
    const prev = out[out.length - 1];
    if (prev && Math.hypot(p.x - prev.x, p.y - prev.y) < 0.5) continue;
    out.push(p);
  }
  if (out.length > 1) {
    const first = out[0]!;
    const last = out[out.length - 1]!;
    if (Math.hypot(first.x - last.x, first.y - last.y) < 0.5) out.pop();
  }
  return out;
}
