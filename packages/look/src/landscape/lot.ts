import type { Point2 } from "./points";
export type LotSide = "front" | "side" | "rear";

export interface LotEdge {
  index: number;
  a: Point2;
  b: Point2;
  side: LotSide;
}

/**
 * Each lot line with the side it counts as: the street edge is the front,
 * the edge farthest from it is the rear, everything else is a side. A lot
 * with no street edge set takes its edge nearest the bottom of the plan.
 */
export function lotEdges(site: { boundary: Point2[]; streetEdge?: number }): LotEdge[] {
  const pts = site.boundary;
  const n = pts.length;
  const edges = pts.map((a, i) => ({ index: i, a, b: pts[(i + 1) % n]! }));
  const mid = (e: { a: Point2; b: Point2 }) => ({ x: (e.a.x + e.b.x) / 2, y: (e.a.y + e.b.y) / 2 });
  let street = typeof site.streetEdge === "number" && site.streetEdge >= 0 && site.streetEdge < n ? site.streetEdge : -1;
  if (street < 0) {
    street = edges.reduce((best, e) => (mid(e).y > mid(edges[best]!).y ? e.index : best), 0);
  }
  const front = mid(edges[street]!);
  let rear = -1;
  let far = -Infinity;
  for (const e of edges) {
    if (e.index === street) continue;
    const m = mid(e);
    const d = Math.hypot(m.x - front.x, m.y - front.y);
    if (d > far) {
      far = d;
      rear = e.index;
    }
  }
  return edges.map((e) => ({ ...e, side: e.index === street ? "front" : e.index === rear && n > 3 ? "rear" : "side" }));
}
