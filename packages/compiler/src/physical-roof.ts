import { area2, rnd } from "./geom";
import type { Pt, Pt3, RoofPlane } from "./types";

type Arc = { a: Pt3; b: Pt3 };
type PlaneEdges = { edges: Arc[]; gradient: Pt; interiorSide: number };
export interface RoofSeam extends Arc {
  planes: [number, number];
  kind: "hip-rafter" | "valley-rafter" | "ridge-board";
}

export function roofGradient(plane: RoofPlane): Pt | null {
  if (plane.kind === "unresolved" || plane.ring.length < 3) return null;
  const [p, ...ring] = plane.ring;
  for (let i = 0; i + 1 < ring.length; i++) {
    const q = ring[i]!, r = ring[i + 1]!;
    const dx = q.x - p!.x, dy = q.y - p!.y, ex = r.x - p!.x, ey = r.y - p!.y;
    const det = dx * ey - dy * ex;
    if (Math.abs(det) > 1) return {
      x: ((q.z - p!.z) * ey - (r.z - p!.z) * dy) / det,
      y: (dx * (r.z - p!.z) - ex * (q.z - p!.z)) / det,
    };
  }
  return null;
}

function overlappingSeam(edge: Arc, other: Arc): Arc | null {
  const { a, b } = edge, dx = b.x - a.x, dy = b.y - a.y, length = Math.hypot(dx, dy);
  if (length <= 2) return null;
  const ux = dx / length, uy = dy / length;
  const across = (p: Pt) => (p.y - a.y) * ux - (p.x - a.x) * uy;
  if (Math.abs(across(other.a)) > 2 || Math.abs(across(other.b)) > 2) return null;
  const along = (p: Pt) => (p.x - a.x) * ux + (p.y - a.y) * uy;
  const heightsMatch = (p: Pt3) => Math.abs(a.z + (b.z - a.z) * along(p) / length - p.z) <= 3;
  if (!heightsMatch(other.a) || !heightsMatch(other.b)) return null;
  const start = along(other.a), end = along(other.b);
  const lo = Math.max(0, Math.min(start, end)), hi = Math.min(length, Math.max(start, end));
  if (hi - lo <= 2) return null;
  const at = (n: number) => ({ x: rnd(a.x + n * ux), y: rnd(a.y + n * uy), z: rnd(a.z + (b.z - a.z) * n / length) });
  return { a: at(lo), b: at(hi) };
}

/** The shared 3D boundary may be split into different subsegments in each plane.
 * Both planes rise away from a valley and fall away from a hip or ridge.
 */
export function roofSeams(planes: RoofPlane[]): RoofSeam[] {
  const rings = planes.map((plane): PlaneEdges | null => {
    const gradient = roofGradient(plane);
    if (!gradient || !Math.hypot(gradient.x, gradient.y)) return null;
    const edges = plane.ring.map((a, i) => ({ a, b: plane.ring[(i + 1) % plane.ring.length]! }));
    return { gradient, edges, interiorSide: Math.sign(area2(plane.ring)) };
  });
  const seams: RoofSeam[] = [];
  for (const [i, first] of rings.entries()) {
    if (!first) continue;
    for (let j = i + 1; j < rings.length; j++) {
      const second = rings[j];
      if (!second) continue;
      for (const edge of first.edges) for (const other of second.edges) {
        const seam = overlappingSeam(edge, other);
        if (!seam) continue;
        const dx = seam.b.x - seam.a.x, dy = seam.b.y - seam.a.y, length = Math.hypot(dx, dy);
        const nx = -dy / length, ny = dx / length;
        const side = first.interiorSide;
        const otherOrientation = Math.sign((other.b.x - other.a.x) * dx + (other.b.y - other.a.y) * dy);
        if (side === second.interiorSide * otherOrientation) continue;
        const slopeA = (first.gradient.x * nx + first.gradient.y * ny) * side;
        const slopeB = (second.gradient.x * nx + second.gradient.y * ny) * -side;
        if (slopeA > 1e-5 && slopeB > 1e-5) seams.push({ ...seam, planes: [i, j], kind: "valley-rafter" });
        if (slopeA < -1e-5 && slopeB < -1e-5) seams.push({ ...seam, planes: [i, j], kind: Math.abs(seam.a.z - seam.b.z) <= 3 ? "ridge-board" : "hip-rafter" });
      }
    }
  }
  return seams;
}
