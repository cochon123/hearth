/**
 * A true cut: the resolved building cut by a horizontal plane at one height, looking down. No drafting rule is applied here, nothing is left out because a
 * drawing would leave it out. What the plane meets is `cut`; what lies wholly under it and is seen from above is `below`; what lies wholly over it is `above`.
 *
 *   cut     the solid the plane passes through (wall bodies, the pieces of a wall above a low sill and below a high head, the corner caps), as the union of the pieces
 *           by cancellation of their shared edges (geom.ts): a drawing starts from this, one outline per connected mass of wall, courtyard rings as holes
 *   below   wall pieces that end under the plane (a half wall, a counter, a guard, the sill of a window): seen, not cut
 *   above   wall pieces that start over the plane (the head over a door)
 *   stairs  each flight's treads as under, over, or the plane's own tread
 *
 * The stair is cut like the rest: a tread whose top is at or under the plane is below it, a tread over it is above.
 */
import { area2, clean, pt, unionRings, type Region } from "./geom";
import { slice } from "./walls";
import type { FixtureSolid, FloorOpening, FurnitureSolid, ResolvedBuilding, ResolvedOpening, ResolvedRoom, Label, Ring, StairProduct, TopPoint } from "./types";

export interface CutPiece {
  source: string;
  ring: Ring;
}

export interface CutOpening extends ResolvedOpening {
  wall: string;
  /** Whether the plane passes through the opening itself: a window with its sill over the plane is a wall at this cut. */
  cuts: boolean;
}

export interface CutTread {
  ring: Ring;
  z: number;
  side: "below" | "above";
}

export interface CutStairPart {
  stair: string;
  /** `climbs`: the flights start on this storey; `arrives`: the flights come up to this storey's floor through the hole in it. */
  role: "climbs" | "arrives";
  flights: { index: number; up: { x: number; y: number }; ring: Ring; treads: CutTread[] }[];
  landings: { index: number; ring: Ring; side: "below" | "above" }[];
}

export interface Cut {
  storey: string;
  /** The plane, absolute, tenths of a millimetre. */
  z: number;
  /** The storey's floor, and what the plane is above it. */
  floor: number;
  cut: Region[];
  below: CutPiece[];
  above: CutPiece[];
  openings: CutOpening[];
  rooms: ResolvedRoom[];
  /** The names of the storey's spaces. */
  labels: Label[];
  /** The holes in this storey's floor: a void and the hole a stair rises through. */
  floorOpenings: FloorOpening[];
  stairs: CutStairPart[];
  /** The posts the plane passes through (a post is a solid: it is part of `cut`), by id and outline: what a drawing puts a mark on. */
  posts: { id: string; ring: Ring }[];
  /** The beams of the storey, and where the plane is to each: through it (`cut`), over it (`below`: seen from above), under it (`above`: overhead). */
  beams: { id: string; ring: Ring; side: "cut" | "below" | "above"; bearing: { a: number; b: number } }[];
  /** The furniture of the storey, and where the plane is to each: through it (`cut`), over it (`below`: seen from above), under it (`above`: overhead, a wall cabinet). */
  furniture: (FurnitureSolid & { side: "cut" | "below" | "above" })[];
  /** The plumbing fixtures of the storey: they stand on the floor, and are seen. */
  fixtures: FixtureSolid[];
  /** When the walls were told apart (`options.bearing`): the same cut, as the walls that bear and the walls that do not (a corner counts as bearing if any wall at it does). */
  classes?: { bearing: Region[]; partition: Region[] };
}

export interface CutOptions {
  /** The walls that carry load, by wall id. The model does not say which do (that is worked out from what sits on them); a structure reader does, and gives the set. */
  bearing?: ReadonlySet<string>;
}

export function cutStorey(b: ResolvedBuilding, storeyId: string, height: number, options: CutOptions = {}): Cut {
  const storey = b.storeys.find((s) => s.id === storeyId);
  if (!storey) throw new Error(`no storey ${storeyId}`);
  const z = storey.floor + height;
  const cutPieces: Ring[] = [];
  const bearingPieces: Ring[] = [];
  const partitionPieces: Ring[] = [];
  /** A ring the plane cuts that is part of a wall (`wall`) or of a corner between walls (`walls`), for the classes. */
  const addCut = (ring: Ring, wall: string | undefined, walls: readonly string[] | undefined) => {
    cutPieces.push(ring);
    if (options.bearing) ((wall ? options.bearing.has(wall) : (walls ?? []).some((w) => options.bearing!.has(w))) ? bearingPieces : partitionPieces).push(ring);
  };
  const below: CutPiece[] = [];
  const above: CutPiece[] = [];
  const openings: CutOpening[] = [];
  const postsCut: Cut["posts"] = [];
  const beams: Cut["beams"] = [];
  for (const w of b.walls) {
    if (w.storey !== storeyId) continue;
    const cutOf = (ring: Ring) => {
      cutPieces.push(ring);
      if (options.bearing) (options.bearing.has(w.wall) ? bearingPieces : partitionPieces).push(ring);
    };
    for (const p of w.pieces) {
      if (p.z0 <= z && z < p.z1) cutOf(p.ring);
      else if (p.z1 <= z) below.push({ source: `solid/${w.wall}`, ring: p.ring });
      else above.push({ source: `solid/${w.wall}`, ring: p.ring });
    }
    for (const o of w.openings) openings.push({ ...o, wall: w.wall, cuts: o.sill >= z || o.head <= z ? false : true });
  }
  for (const c of b.joins) if (c.storey === storeyId && c.z0 <= z && z < c.z1) addCut(c.ring, undefined, c.walls);
  // What the roof's gable ends add: the plane cuts a wall's gable where its roof line is over the plane, and a corner's crown where its top is.
  for (const k of b.crowns) {
    if (k.storey !== storeyId) continue;
    const source = k.kind === "wall" ? `solid/${k.of}` : `join/${k.of}`;
    if (z < k.z0) {
      above.push({ source, ring: k.ring });
    } else if (z >= k.z1) {
      below.push({ source, ring: k.ring });
    } else if (k.kind === "wall") {
      for (const [s0, s1] of overPlane(k.top ?? [], z)) {
        const ring = slice(k.ring, k.axis![0], k.axis![1], s0, s1);
        if (ring) addCut(ring, k.of, undefined);
      }
    } else {
      const ring = overPlaneRing(k.ring, k.heights ?? [], z);
      if (ring) addCut(ring, undefined, b.joins.find((j) => j.node === k.of)?.walls);
    }
  }
  // Posts are solids from the floor of their storey to their head: the plane cuts those it passes through, on any storey they stand through. They carry.
  for (const p of b.posts) {
    if (!(p.z0 <= z && z < p.z1)) continue;
    cutPieces.push(p.ring);
    if (options.bearing) bearingPieces.push(p.ring);
    postsCut.push({ id: p.id, ring: p.ring });
  }
  // Beams hang from the top of their storey: over the plane at the height of a plan, they are overhead; a high plane cuts them; a plane over them sees them below.
  for (const m of b.beams) {
    if (m.storey !== storeyId) continue;
    const side = m.z1 <= z ? "below" : m.z0 > z ? "above" : "cut";
    beams.push({ id: m.id, ring: m.ring, side, bearing: m.bearing });
    if (side === "cut") {
      cutPieces.push(m.ring);
      if (options.bearing) bearingPieces.push(m.ring);
    } else if (side === "below") below.push({ source: m.id, ring: m.ring });
  }
  const furniture: Cut["furniture"] = b.furniture.filter((f) => f.storey === storeyId).map((f) => ({ ...f, side: f.z1 <= z ? "below" : f.z0 > z ? "above" : "cut" }));
  const fixtures = b.fixtures.filter((f) => f.storey === storeyId);
  const floorOpenings: FloorOpening[] = [];
  for (const f of b.floors) if (f.storey === storeyId) floorOpenings.push(...f.openings);
  const stairs: CutStairPart[] = [];
  for (const s of b.stairs) {
    if (s.lowerStorey === storeyId) stairs.push(stairPart(s, "climbs", z));
    else if (s.upperStorey === storeyId) stairs.push(stairPart(s, "arrives", z));
  }
  return {
    storey: storeyId,
    z,
    floor: storey.floor,
    cut: unionRings(cutPieces),
    below,
    above,
    openings,
    rooms: b.rooms.filter((r) => r.storey === storeyId && r.part === "own"),
    labels: b.labels.filter((l) => l.storey === storeyId),
    floorOpenings,
    stairs,
    posts: postsCut,
    beams,
    furniture,
    fixtures,
    ...(options.bearing ? { classes: { bearing: unionRings(bearingPieces), partition: unionRings(partitionPieces) } } : {}),
  };
}

function stairPart(s: StairProduct, role: "climbs" | "arrives", z: number): CutStairPart {
  return {
    stair: s.stair,
    role,
    flights: s.flights.map((f) => ({ index: f.index, up: f.up, ring: f.ring, treads: f.treads.map((t) => ({ ring: t.ring, z: t.z, side: t.z <= z ? "below" : "above" })) })),
    landings: s.landings.map((l) => ({ index: l.index, ring: l.ring, side: l.z <= z ? "below" : "above" })),
  };
}

/** The stretches of a wall, from the start, where a top line (piecewise straight) is higher than the plane at `z`. */
function overPlane(top: readonly TopPoint[], z: number): [number, number][] {
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < top.length; i++) {
    const a = top[i]!;
    const b = top[i + 1]!;
    if (a.z <= z && b.z <= z) continue;
    const cross = (zz: number) => a.s + ((zz - a.z) / (b.z - a.z)) * (b.s - a.s);
    const s0 = a.z > z ? a.s : cross(z);
    const s1 = b.z > z ? b.s : cross(z);
    const lo = Math.round(Math.min(s0, s1));
    const hi = Math.round(Math.max(s0, s1));
    const last = out[out.length - 1];
    if (last && lo <= last[1]) last[1] = Math.max(last[1], hi);
    else out.push([lo, hi]);
  }
  return out;
}

/**
 * The part of a ring whose top, given at each vertex and straight between them, is over the plane at `z`: the whole ring when the plane is under the lowest vertex, nothing when it
 * is over the highest, else the ring clipped where its top crosses the plane (the crossing of an edge is worked out from its ends in a fixed order, so two caps that meet make the same point).
 */
function overPlaneRing(ring: Ring, heights: readonly number[], z: number): Ring | null {
  if (Math.min(...heights) > z) return ring;
  if (Math.max(...heights) <= z) return null;
  const out: Ring = [];
  for (let i = 0; i < ring.length; i++) {
    const j = (i + 1) % ring.length;
    const p = ring[i]!;
    const q = ring[j]!;
    const hp = heights[i]!;
    const hq = heights[j]!;
    if (hp > z) out.push(p);
    if (hp > z !== hq > z) {
      const first = p.x < q.x || (p.x === q.x && p.y < q.y);
      const [lo, hi, hlo, hhi] = first ? [p, q, hp, hq] : [q, p, hq, hp];
      const t = (z - hlo) / (hhi - hlo);
      out.push(pt(lo.x + (hi.x - lo.x) * t, lo.y + (hi.y - lo.y) * t));
    }
  }
  const cleaned = clean(out);
  return cleaned.length >= 3 && area2(cleaned) > 0 ? cleaned : null;
}
