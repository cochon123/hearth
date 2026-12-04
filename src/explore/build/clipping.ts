import { ShapeUtils, Vector2 } from "three";
import type { Point2 } from "@/core/geometry/points";
import { signedPolygonArea } from "@/core/geometry/polygons";
import { planAt, type Surf } from "./mesh";

/** Convex cutters for any room outline, including concave halls. */
export function triangulateRing(ring: readonly Point2[]): Point2[][] {
  return ShapeUtils.triangulateShape(ring.map(p => new Vector2(p.x, p.y)), [])
    .map(face => face.map(i => ring[i]!));
}

function convexCuts(ring: Point2[]): Point2[][] {
  const sign = signedPolygonArea(ring) >= 0 ? 1 : -1;
  const convex = ring.every((a, i) => {
    const b = ring[(i + 1) % ring.length]!, c = ring[(i + 2) % ring.length]!;
    return ((b.x - a.x) * (c.y - b.y) - (b.y - a.y) * (c.x - b.x)) * sign >= -1e-8;
  });
  return convex ? [ring] : triangulateRing(ring);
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

/** Cut stairwells even when they cross a room boundary, avoiding invalid hole rings. */
export function addMaskedHorizontal(surf: Surf, ring: readonly Point2[], cutters: readonly Point2[][], y: number, normalY: 1 | -1): void {
  for (const triangle of triangulateRing(ring)) {
    let fragments: Point2[][] = [triangle];
    for (const cutter of cutters) fragments = fragments.flatMap(fragment => subtractConvex(fragment, cutter));
    for (const fragment of fragments) for (let i = 1; i + 1 < fragment.length; i++) {
      const a = planAt(fragment[0]!, y); const b = planAt(fragment[i]!, y); const c = planAt(fragment[i + 1]!, y);
      if (-signedPolygonArea([fragment[0]!, fragment[i]!, fragment[i + 1]!]) * normalY > 0) surf.tri(a, b, c);
      else surf.tri(a, c, b);
    }
  }
}

/** Parameter interval where a segment lies in a convex plan ring. */
function segmentInside(a: Point2, b: Point2, polygon: readonly Point2[]): [number, number] | null {
  const sign = signedPolygonArea(polygon) >= 0 ? 1 : -1;
  let lo = 0; let hi = 1;
  for (let i = 0; i < polygon.length; i++) {
    const p = polygon[i]!; const q = polygon[(i + 1) % polygon.length]!;
    const ex = q.x - p.x; const ey = q.y - p.y;
    const c = sign * (ex * (a.y - p.y) - ey * (a.x - p.x));
    const slope = sign * (ex * (b.y - a.y) - ey * (b.x - a.x));
    if (Math.abs(slope) < 1e-10) { if (c < 0) return null; }
    else if (slope > 0) lo = Math.max(lo, -c / slope);
    else hi = Math.min(hi, -c / slope);
  }
  return hi - lo > 1e-8 ? [lo, hi] : null;
}

/** Structural plate with open-ended and overlapping stairwell cuts as well as enclosed holes. */
export function addMaskedPlate(surf: Surf, outer: readonly Point2[], cutters: readonly Point2[][], y0: number, y1: number): void {
  const convex = cutters.flatMap(convexCuts);
  addMaskedHorizontal(surf, outer, convex, y0, -1);
  addMaskedHorizontal(surf, outer, convex, y1, 1);
  addMaskedPlateSides(surf, outer, cutters, y0, y1);
}

export function addMaskedPlateSides(surf: Surf, outer: readonly Point2[], cutters: readonly Point2[][], y0: number, y1: number): void {
  const outerTriangles = triangulateRing(outer);
  const convex = cutters.map(convexCuts);
  const side = (ring: readonly Point2[], hole: boolean, excluded: readonly Point2[][]) => {
    const sign = (signedPolygonArea(ring) >= 0 ? 1 : -1) * (hole ? -1 : 1);
    for (let i = 0; i < ring.length; i++) {
      const a = ring[i]!; const b = ring[(i + 1) % ring.length]!;
      let intervals: [number, number][] = hole ? outerTriangles.flatMap(triangle => {
        const interval = segmentInside(a, b, triangle); return interval ? [interval] : [];
      }).sort((a, b) => a[0] - b[0]) : [[0, 1]];
      const merged: [number, number][] = [];
      for (const interval of intervals) {
        const previous = merged.at(-1);
        if (previous && interval[0] <= previous[1] + 1e-8) previous[1] = Math.max(previous[1], interval[1]);
        else merged.push([...interval]);
      }
      intervals = merged;
      for (const cutter of excluded) {
        const blocked = segmentInside(a, b, cutter);
        if (!blocked) continue;
        intervals = intervals.flatMap(([lo, hi]): [number, number][] => {
          if (blocked[1] <= lo || blocked[0] >= hi) return [[lo, hi]];
          const parts: [number, number][] = [[lo, Math.max(lo, blocked[0])], [Math.min(hi, blocked[1]), hi]];
          return parts.filter(([l, h]) => h - l > 1e-8);
        });
      }
      const out: [number, number, number] = [(b.y - a.y) * sign, 0, (a.x - b.x) * sign];
      for (const [lo, hi] of intervals) {
        const p = { x: a.x + (b.x - a.x) * lo!, y: a.y + (b.y - a.y) * lo! };
        const q = { x: a.x + (b.x - a.x) * hi!, y: a.y + (b.y - a.y) * hi! };
        surf.oriented(planAt(p, y0), planAt(q, y0), planAt(q, y1), planAt(p, y1), out);
      }
    }
  };
  side(outer, false, convex.flat());
  cutters.forEach((cutter, index) => side(cutter, true, convex.filter((_, i) => i !== index).flat()));
}
