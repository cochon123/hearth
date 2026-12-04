import { area2 } from "./geom";
import type { FloorOpening, Pt } from "./types";

export interface StairTrimmer {
  id: string; across: number; from: number; to: number; source: string;
}
export interface StairHeader {
  id: string; from: number; to: number; along: number; clear: number;
  trimmers: [string, string];
}

/** Frame the actual orthogonal rough opening, including return corners. If
 * the stair is skew to the joists, put the frame around its bounding rectangle.
 */
export function stairFrame(id: string, opening: FloorOpening, axis: "x" | "y", width: number) {
  const projection = (p: Pt): Pt => axis === "x" ? p : { x: p.y, y: p.x };
  const ring = opening.ring.map(projection);
  const orthogonal = ring.every((p, i) => {
    const q = ring[(i + 1) % ring.length]!;
    return p.x === q.x || p.y === q.y;
  });
  const xs = ring.map(p => p.x), ys = ring.map(p => p.y);
  const lo = Math.min(...xs), hi = Math.max(...xs), lowSide = Math.min(...ys), highSide = Math.max(...ys);
  const outline = orthogonal ? ring : [{ x: lo, y: lowSide }, { x: hi, y: lowSide }, { x: hi, y: highSide }, { x: lo, y: highSide }];
  const winding = Math.sign(area2(outline));
  const edges = outline.map((a, i) => ({ a, b: outline[(i + 1) % outline.length]!, i }));
  const trimmers = new Map<number, StairTrimmer>();
  for (const { a, b, i } of edges) {
    if (a.y !== b.y || a.x === b.x) continue;
    const side = -Math.sign(b.x - a.x) * winding;
    trimmers.set(i, { id: `${id}/trimmer/${i}`, source: opening.source, across: a.y + side * width,
      from: Math.min(a.x, b.x) - 2 * width, to: Math.max(a.x, b.x) + 2 * width });
  }
  const headers: StairHeader[] = [];
  for (const { a, b, i } of edges) {
    if (a.x !== b.x || a.y === b.y) continue;
    const delta = Math.sign(b.y - a.y), side = delta * winding;
    const previous = trimmers.get((i + edges.length - 1) % edges.length);
    const next = trimmers.get((i + 1) % edges.length);
    if (!previous || !next) continue;
    const [low, high] = delta > 0 ? [previous, next] : [next, previous];
    headers.push({ id: `${id}/header/${i}`, clear: a.x, along: a.x + side * width,
      from: low.across + width, to: high.across - width, trimmers: [low.id, high.id] });
  }
  return { headers, trimmers: [...trimmers.values()], orthogonal, lo, hi, lowSide, highSide, source: opening.source };
}
