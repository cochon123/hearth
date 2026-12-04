/**
 * Where walls meet. At each corner of a storey every wall that ends there gets two points at that end, one on each face (`L` and `R`, left and
 * right as one looks out from the corner along the wall), and the solid between them is shaped by them, so a wall never has to know what it
 * meets and two walls that meet share the very same points.
 *
 * The walls at a corner are taken in order round it. For each neighbouring pair the line of one wall's left face meets the line of the next wall's
 * right face: that point (rounded once) is the left end point of the one and the right end point of the other. This is one rule for every case:
 *
 *  - a corner of two walls: the faces meet in a mitre, the inner point of the one corner and the outer point of the other (the walls share their
 *    end edge, and nothing is left between them);
 *  - a T-junction (a wall running through is two walls here, because the model splits a wall at a corner on it): the stem's two faces meet the
 *    through wall's face at its two sides; the stem and the two pieces of the wall share edges, and the gap that is left on the stem's side is
 *    covered by a cap;
 *  - an angled wall, a crossing of four, any fan of walls: the same rule, pair by pair;
 *  - walls in line (180 degrees apart): the faces are parallel, so each takes the point straight across from the corner; if the two walls are of
 *    different thickness the step between them is a cap too;
 *  - a free end: square.
 *
 * Two cases are cut off square instead of mitred, and the wall says so (`squared` in the product, `join.squared` in the diagnostics where it happened
 * to a whole wall): a pair whose faces meet further out than `mitreLimit` half-thicknesses, round the outside of a sharp angle (a spike would stand out of
 * the corner), and a pair whose mitre would lie past the middle of a wall too short to take it.
 *
 * What a corner owns, and no wall does, is the CAP: the polygon through the end points of all the walls that meet there, if it has any area.
 */
import { ccw, cross, lineHit, pt, same, area2, key } from "./geom";
import type { Pt, Ring } from "./types";

export interface Incident {
  wall: string;
  /** The corner at the other end. */
  other: string;
  /** The direction away from this corner, as an integer vector (not normalised): exact for ordering. */
  d: Pt;
  /** The distance to the other corner. */
  length: number;
  /** Half the thickness. Zero for a soft line. */
  half: number;
}

export interface EndPoints {
  L: Pt;
  R: Pt;
  /** How far along the wall, from this corner, the two points lie (negative: behind the corner). Used only to clip. */
  squared: boolean;
}

export interface NodeJoin {
  node: string;
  at: Pt;
  /** In order, counter-clockwise from the +x axis. */
  walls: Incident[];
  ends: Map<string, EndPoints>;
  cap: Ring | null;
}

/** One corner's joins. `walls` are the walls ending in it with their directions and half-thicknesses. */
export function joinNode(node: string, at: Pt, incident: Incident[], mitreLimit: number, loose: ReadonlySet<string> = new Set()): NodeJoin {
  const walls = [...incident].sort((p, q) => ccw(p.d, q.d) || (p.wall < q.wall ? -1 : 1));
  const n = walls.length;
  const unit = (w: Incident) => {
    const len = Math.hypot(w.d.x, w.d.y);
    return { x: w.d.x / len, y: w.d.y / len };
  };
  const u = walls.map(unit);
  // Offsets of the left and right face lines at the corner, as plain vectors.
  const nl = (i: number) => ({ x: -u[i]!.y * walls[i]!.half, y: u[i]!.x * walls[i]!.half });
  const nr = (i: number) => ({ x: u[i]!.y * walls[i]!.half, y: -u[i]!.x * walls[i]!.half });
  const L: Pt[] = new Array(n);
  const R: Pt[] = new Array(n);
  const squaredAt: boolean[] = new Array(n).fill(false);

  const perpendicular = (i: number) => {
    const l = nl(i);
    const r = nr(i);
    return { L: pt(at.x + l.x, at.y + l.y), R: pt(at.x + r.x, at.y + r.y) };
  };

  if (n === 1) {
    const p = perpendicular(0);
    L[0] = p.L;
    R[0] = p.R;
  } else {
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const wi = walls[i]!;
      const wj = walls[j]!;
      // The left face of wall i and the right face of wall j, as lines through points of the faces.
      const li = nl(i);
      const rj = nr(j);
      const a0 = { x: at.x + li.x, y: at.y + li.y };
      const a1 = { x: a0.x + wi.d.x, y: a0.y + wi.d.y };
      const b0 = { x: at.x + rj.x, y: at.y + rj.y };
      const b1 = { x: b0.x + wj.d.x, y: b0.y + wj.d.y };
      const side = cross({ x: 0, y: 0 }, wi.d, wj.d);
      let hit: { x: number; y: number } | null = side === 0 ? null : lineHit(a0, a1, b0, b1);
      let squareThis = false;
      if (hit) {
        const away = Math.hypot(hit.x - at.x, hit.y - at.y);
        // Along each wall, from the corner: positive inside the angle, negative behind the corner.
        const alongI = ((hit.x - at.x) * wi.d.x + (hit.y - at.y) * wi.d.y) / wi.length;
        const alongJ = ((hit.x - at.x) * wj.d.x + (hit.y - at.y) * wj.d.y) / wj.length;
        const reflex = side < 0;
        if (reflex && away > mitreLimit * Math.max(wi.half, wj.half)) squareThis = true;
        if (!reflex && (alongI > 0.45 * wi.length || alongJ > 0.45 * wj.length)) squareThis = true;
        if (wi.half === 0 && wj.half === 0) hit = { x: at.x, y: at.y };
      }
      // Two walls in one line with something standing against them on the other side (a T, a fan), and one of the two does not bound a room (it ends free inside the
      // room, or it is a half wall): the room goes round it, so the corner is the corner of the room's boundary and the loose wall butts against it. The walls end square
      // against the faces of the stem, which reach across to the far face. (Taking the point straight across from the corner would cut each wall off on a slant, and the
      // room, whose corner is where the two faces meet, would not fit against it.) When both walls bound the room the step between them, if they differ, is across the
      // corner, and each takes the point straight across.
      const opposite = side === 0 && wi.d.x * wj.d.x + wi.d.y * wj.d.y < 0;
      if (opposite && n >= 3 && (loose.has(wi.wall) || loose.has(wj.wall))) {
        const prev = (i + n - 1) % n;
        const next = (j + 1) % n;
        const faceLeft = (k: number) => ({ a: { x: at.x + nl(k).x, y: at.y + nl(k).y }, b: { x: at.x + nl(k).x + walls[k]!.d.x, y: at.y + nl(k).y + walls[k]!.d.y } });
        const faceRight = (k: number) => ({ a: { x: at.x + nr(k).x, y: at.y + nr(k).y }, b: { x: at.x + nr(k).x + walls[k]!.d.x, y: at.y + nr(k).y + walls[k]!.d.y } });
        const lp = faceLeft(i);
        const lq = faceLeft(prev);
        const rp = faceRight(j);
        const rq = faceRight(next);
        const hl = lineHit(lp.a, lp.b, lq.a, lq.b);
        const hr = lineHit(rp.a, rp.b, rq.a, rq.b);
        // Each point is on its own wall, from the corner out, and not further than a mitre may reach.
        const usable = (h: { x: number; y: number } | null, w: Incident): boolean => {
          if (!h) return false;
          const along = ((h.x - at.x) * w.d.x + (h.y - at.y) * w.d.y) / w.length;
          return along >= 0 && along <= 0.45 * w.length && Math.hypot(h.x - at.x, h.y - at.y) <= mitreLimit * Math.max(wi.half, wj.half);
        };
        if (usable(hl, wi) && usable(hr, wj)) {
          L[i] = pt(hl!.x, hl!.y);
          R[j] = pt(hr!.x, hr!.y);
          continue;
        }
      }
      if (!hit || squareThis) {
        // Parallel faces, or a point we will not use: each wall takes the point straight across from the corner.
        L[i] = pt(at.x + li.x, at.y + li.y);
        R[j] = pt(at.x + rj.x, at.y + rj.y);
        if (squareThis) {
          squaredAt[i] = true;
          squaredAt[j] = true;
        }
      } else {
        const m = pt(hit.x, hit.y);
        L[i] = m;
        R[j] = m;
      }
    }
  }
  const ends = new Map<string, EndPoints>();
  walls.forEach((w, i) => ends.set(w.wall, { L: L[i]!, R: R[i]!, squared: squaredAt[i]! }));
  // The cap: through R0 L0 R1 L1 ..., counter-clockwise round the corner.
  let cap: Ring | null = null;
  if (n >= 2) {
    const ring: Pt[] = [];
    for (let i = 0; i < n; i++) ring.push(R[i]!, L[i]!);
    const cleaned = ring.filter((p, i) => !same(p, ring[(i + ring.length - 1) % ring.length]!));
    // Collinear runs: out, but keep the corner at which the ring turns.
    const a2 = area2(cleaned);
    if (cleaned.length >= 3 && a2 !== 0) cap = a2 > 0 ? cleaned : [...cleaned].reverse();
  }
  return { node, at, walls, ends, cap };
}

export function joinKind(count: number, thicknessEqual: boolean, straight: boolean): "end" | "straight" | "corner" | "tee" | "cross" | "fan" {
  void thicknessEqual;
  if (count <= 1) return "end";
  if (count === 2) return straight ? "straight" : "corner";
  if (count === 3) return "tee";
  if (count === 4) return "cross";
  return "fan";
}

/** Are two incident walls in one line (opposite, within the grid)? */
export function inLine(a: Incident, b: Incident): boolean {
  return cross({ x: 0, y: 0 }, a.d, b.d) === 0 && a.d.x * b.d.x + a.d.y * b.d.y < 0;
}

export { key };
