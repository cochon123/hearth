import { ShapeUtils, Vector2 } from "three";
import type { Point2 } from "./points";
import { signedPolygonArea } from "./polygons";

/** Convex cutters for any room outline, including concave halls. */
export function triangulateRing(ring: readonly Point2[], holes: readonly (readonly Point2[])[] = []): Point2[][] {
  const vectors = (points: readonly Point2[]) => points.map(p => new Vector2(p.x, p.y));
  const outer = vectors(ring), inner = holes.map(vectors);
  const triangles = ShapeUtils.triangulateShape(outer, inner);
  const points = [...outer, ...inner.flat()];
  return triangles.map(face => face.map(i => ({ x: points[i]!.x, y: points[i]!.y })));
}

/** Clip a convex ring to one side of a directed line. */
export function clipHalfPlane(ring: readonly Point2[], a: Point2, b: Point2, keepInside: boolean): Point2[] {
  const side = (p: Point2) => ((b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x)) * (keepInside ? 1 : -1);
  const out: Point2[] = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!; const q = ring[(i + 1) % ring.length]!;
    const dp = side(p); const dq = side(q);
    if (dp >= 0) out.push(p);
    if ((dp >= 0) !== (dq >= 0)) {
      const t = dp / (dp - dq);
      out.push({ x: p.x + (q.x - p.x) * t, y: p.y + (q.y - p.y) * t });
    }
  }
  return out;
}

/** Subtract a convex cutter, retaining disjoint convex fragments outside it. */
export function subtractConvex(ring: readonly Point2[], cutter: readonly Point2[]): Point2[][] {
  // Most room/stairwell cutters are elsewhere on the storey. Avoid splitting
  // an unrelated triangle along their infinite edge lines.
  if (["x", "y"].some(axis => {
    const key = axis as keyof Point2;
    return Math.max(...ring.map(p => p[key])) <= Math.min(...cutter.map(p => p[key]))
      || Math.max(...cutter.map(p => p[key])) <= Math.min(...ring.map(p => p[key]));
  })) return [[...ring]];
  const cut = signedPolygonArea(cutter) < 0 ? [...cutter].reverse() : cutter;
  let rest = [...ring]; const out: Point2[][] = [];
  for (let i = 0; i < cut.length && rest.length >= 3; i++) {
    const a = cut[i]!; const b = cut[(i + 1) % cut.length]!;
    const exterior = clipHalfPlane(rest, a, b, false);
    if (exterior.length >= 3 && Math.abs(signedPolygonArea(exterior)) > 0.01) out.push(exterior);
    rest = clipHalfPlane(rest, a, b, true);
  }
  return out;
}
