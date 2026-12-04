/**
 * Rooms and floor plates.
 *
 * A room is the space standing in a face of the wall graph, as it can be used: the face less half of every wall round it. Its outline is drawn from the
 * same end points as the wall solids (joins.ts), so the room and the walls that bound it share their edges, to the unit. That is what lets the floor be a union
 * by cancellation (geom.ts) and not a boolean operation: a floor plate is the rooms with a floor, the walls that stand round them and the corners between those
 * walls, and what is left when the shared edges are taken out is the slab's outline, out to the outside face of the outer walls, round the inside of a void, and
 * round a hole where a courtyard is not floored.
 *
 * The floor of a storey is every face but the footprint of a void that rises from below (the model's rule: a courtyard has its ground, a terrace its deck).
 * A stair adds its hole after: see compile.ts.
 */
import { inFace, netHoles, netOutline, type Doc, type Face, type Space } from "@hearth/model";
import { clean, cross, groupRings, laterCcw, lineHit, locate, pt, same, startAtLeast, unionRings } from "./geom";
import type { EndPoints } from "./joins";
import type { NodeJoin } from "./joins";
import type { FloorPlate, Pt, ResolvedRoom, ResolvedStorey, Ring } from "./types";
import type { StoreyWalls } from "./walls";
import { endKey } from "./walls";
import { area2 } from "./geom";

/**
 * Where a ring's boundary turns at a corner whose two walls are not neighbours (a loose wall stands in between, on the side the ring is not on for a room, or on the outside for
 * a floor's edge), the two points of the walls are not the same, and the corner is where their faces meet. `pts` holds two points per edge, the one where it starts and the one where it ends
 * (so the corner between edge k-1 and edge k is `pts[2k-1]` and `pts[2k]`). Two walls in one line keep both points: the step between them is real. `side` is the side of the walls the ring runs on.
 */
function meetFaces(pts: Pt[], nodes: readonly string[], edges: readonly string[], joins: Map<string, NodeJoin>, side: "left" | "right", accept?: (corner: Pt, node: string) => boolean): boolean {
  const m = edges.length;
  for (let k = 0; k < m; k++) {
    const a = 2 * ((k + m - 1) % m) + 1;
    const b = 2 * k;
    if (same(pts[a]!, pts[b]!)) continue;
    const j = joins.get(nodes[k]!);
    if (!j) continue;
    const leaving = j.walls.findIndex((w) => w.wall === edges[k]);
    const arriving = j.walls.findIndex((w) => w.wall === edges[(k + m - 1) % m]);
    const n = j.walls.length;
    if (leaving < 0 || arriving < 0 || (side === "left" ? arriving === (leaving + 1) % n : leaving === (arriving + 1) % n)) continue;
    const p0 = pts[a - 1]!, p1 = pts[a]!, q0 = pts[b]!, q1 = pts[b + 1]!;
    if (same(p0, p1) || same(q0, q1) || cross(p0, p1, { x: p1.x + (q1.x - q0.x), y: p1.y + (q1.y - q0.y) }) === 0) continue;
    const hit = lineHit(p0, p1, q0, q1);
    if (!hit) continue;
    const corner = pt(hit.x, hit.y);
    // The corner is on the lines of both faces, but rounded to the grid it may be a unit or two off them: it is taken only where it lies in the walls round the corner.
    if (accept && !accept(corner, nodes[k]!)) return false;
    pts[a] = corner;
    pts[b] = corner;
  }
  return true;
}

/**
 * The ring of a cycle of a face, from the end points of its walls: each wall contributes where its face-side line starts and ends.
 *
 * Where the cycle turns at a corner, the leaving wall's point and the arriving wall's point are the same point when the two walls are neighbours round the corner (their
 * faces meet there, the same point the walls share). They are not neighbours when other walls stand in between on the face's side: a wall that ends free inside the room, or a
 * half wall, which the face does not count as a boundary. Then the room's corner is where the two faces meet, as the model's own clear outline has it (`netOutline`), and the
 * cap of the corner (which reaches across to the far face) is not part of the room. Two walls in one line keep both points: the step between them is real.
 */
function netRing(nodes: readonly string[], edges: readonly string[], ends: Map<string, EndPoints>, joins: Map<string, NodeJoin>): Ring | null {
  const pts: Pt[] = [];
  for (let k = 0; k < edges.length; k++) {
    const from = ends.get(endKey(edges[k]!, nodes[k]!));
    const to = ends.get(endKey(edges[k]!, nodes[(k + 1) % nodes.length]!));
    if (!from || !to) return null;
    // Walking from one corner to the next with the face on the left, the left face of the wall is `L` where it starts and `R` where it ends.
    pts.push(from.L, to.R);
  }
  meetFaces(pts, nodes, edges, joins, "left");
  const ring = clean(pts);
  return ring.length >= 3 ? ring : null;
}

export interface StoreyRooms {
  rooms: ResolvedRoom[];
  /** The net rings of every face, for the floor. */
  floored: { face: Face; ring: Ring; holes: Ring[]; upper: boolean }[];
}

/**
 * The space standing in each face of a storey: by its anchor on its own storey, and a void by its span anchor on the storey above (the model's `spaceOfFace`, which reads
 * every space of the house for every face; here the spaces of this storey are found once and a face is only tried against those whose point lies in its bounding box).
 */
function spacesByFace(doc: Doc, storeyId: string, faces: readonly Face[]): Map<Face, { space: Space; upper: boolean }> {
  const mine = Object.values(doc.spaces)
    .filter((s) => s.storey === storeyId || s.span === storeyId)
    .sort((a, b) => (a.id < b.id ? -1 : 1));
  const out = new Map<Face, { space: Space; upper: boolean }>();
  for (const face of faces) {
    const xs = face.outline.map((p) => p.x);
    const ys = face.outline.map((p) => p.y);
    const x0 = Math.min(...xs), x1 = Math.max(...xs), y0 = Math.min(...ys), y1 = Math.max(...ys);
    const near = (p: Pt) => p.x >= x0 && p.x <= x1 && p.y >= y0 && p.y <= y1;
    for (const s of mine) {
      if (s.storey === storeyId && near(s.anchor) && inFace(face, s.anchor)) {
        out.set(face, { space: s, upper: false });
        break;
      }
      if (s.span === storeyId && s.spanAnchor && near(s.spanAnchor) && inFace(face, s.spanAnchor)) {
        out.set(face, { space: s, upper: true });
        break;
      }
    }
  }
  return out;
}

export function compileRooms(doc: Doc, storey: ResolvedStorey, faces: readonly Face[], walls: StoreyWalls): StoreyRooms {
  const rooms: ResolvedRoom[] = [];
  const floored: StoreyRooms["floored"] = [];
  const spaceOf = spacesByFace(doc, storey.id, faces);
  for (const face of faces) {
    let ring = netRing(face.cycle.nodes, face.cycle.edges, walls.ends, walls.joins);
    const holes: Ring[] = [];
    let ok = ring !== null;
    for (const h of face.holes) {
      const r = netRing(h.cycle.nodes, h.cycle.edges, walls.ends, walls.joins);
      if (r) holes.push(r);
      else ok = false;
    }
    if (!ok || !ring) {
      // A wall of this face has no end points (it was refused its solid): take the model's own clear outline.
      ring = netOutline(doc, face) as Ring | null;
      const nh = netHoles(doc, face);
      holes.length = 0;
      if (nh) holes.push(...(nh as Ring[]));
    }
    if (!ring) continue;
    const found = spaceOf.get(face);
    const upper = found?.upper ?? false;
    floored.push({ face, ring, holes, upper });
    if (!found) continue;
    const s = found.space;
    const openBoundaries = face.walls.filter((id) => doc.walls[id]?.role.kind === "soft").sort();
    rooms.push({
      id: upper ? `room/${s.id}/upper` : `room/${s.id}`,
      key: `faces/${storey.id}`,
      source: [`spaces/${s.id}`],
      space: s.id,
      storey: storey.id,
      part: upper ? "upper" : "own",
      ...(openBoundaries.length > 0 ? { openBoundaries } : {}),
      ring: startAtLeast(ring),
      holes: holes.map(startAtLeast),
      area2: area2(ring) + holes.reduce((n, h) => n + area2(h), 0),
    });
  }
  rooms.sort((a, b) => (a.id < b.id ? -1 : 1));
  return { rooms, floored };
}

/**
 * The plates of a storey's floor, found from the wall graph and the end points of the walls, without a union of polygons: the faces with a floor are united on the graph (an
 * edge walked both ways is inside), which leaves the boundary as rings of walls, and the outline of the plate is the line of the outside faces of those walls, through their end points:
 * on the right of the way a wall is walked, its right face at the corner it starts from and its left face at the corner it ends in. The cost is the boundary, not the house.
 * Returns null where a boundary wall has no end points (the caller makes the plate by union instead).
 */
export function compileFloorByBoundary(storey: ResolvedStorey, rooms: StoreyRooms, walls: StoreyWalls): FloorPlate[] | null {
  interface Edge { from: string; to: string; wall: string }
  const live = new Map<string, Edge>();
  for (const f of rooms.floored) {
    if (f.upper) continue;
    for (const c of [f.face.cycle, ...f.face.holes.map((h) => h.cycle)]) {
      c.nodes.forEach((from, i) => {
        const to = c.nodes[(i + 1) % c.nodes.length]!;
        const wall = c.edges[i]!;
        const back = `${to}>${from}>${wall}`;
        if (live.has(back)) live.delete(back);
        else live.set(`${from}>${to}>${wall}`, { from, to, wall });
      });
    }
  }
  const out = new Map<string, Edge[]>();
  for (const k of [...live.keys()].sort()) {
    const e = live.get(k)!;
    const list = out.get(e.from);
    if (list) list.push(e);
    else out.set(e.from, [e]);
  }
  const at = (n: string): Pt | undefined => walls.joins.get(n)?.at;
  const solids = new Map(walls.solids.map((s) => [s.wall, s]));
  const used = new Set<Edge>();
  const rings: Ring[] = [];
  for (const k of [...live.keys()].sort()) {
    const start = live.get(k)!;
    if (used.has(start)) continue;
    const chain: Edge[] = [];
    let e: Edge | undefined = start;
    while (e && !used.has(e)) {
      used.add(e);
      chain.push(e);
      const here = at(e.to);
      const from = at(e.from);
      if (!here || !from) return null;
      const back = { x: from.x - here.x, y: from.y - here.y };
      let pick: Edge | undefined;
      for (const cand of out.get(e.to) ?? []) {
        if (used.has(cand)) continue;
        const target = at(cand.to);
        const other = pick && at(pick.to);
        if (!target) return null;
        if (!pick || laterCcw(back, { x: target.x - here.x, y: target.y - here.y }, { x: other!.x - here.x, y: other!.y - here.y })) pick = cand;
      }
      e = pick;
    }
    const pts: Pt[] = [];
    for (const c of chain) {
      const a = walls.ends.get(endKey(c.wall, c.from));
      const b = walls.ends.get(endKey(c.wall, c.to));
      if (!a || !b) return null;
      pts.push(a.R, b.L);
    }
    // a corner that is not inside the walls and the cap round it is a vertex that is off the plate: the union is the floor
    const accept = (corner: Pt, node: string): boolean => {
      const j = walls.joins.get(node);
      if (!j) return false;
      const cap = walls.caps.find((c) => c.node === node);
      if (cap && locate(corner, cap.ring) !== "outside") return true;
      return j.walls.some((i) => {
        const solid = solids.get(i.wall);
        return solid !== undefined && locate(corner, solid.footprint) !== "outside";
      });
    };
    if (!meetFaces(pts, chain.map((c) => c.from), chain.map((c) => c.wall), walls.joins, "right", accept)) return null;
    const ring = clean(pts);
    if (ring.length >= 3) rings.push(ring);
  }
  return groupRings(rings).map((r, i) => ({
    id: `floor/${storey.id}/${i + 1}`,
    key: `floor/${storey.id}`,
    source: [`storeys/${storey.id}`],
    storey: storey.id,
    z0: storey.slabBottom,
    z1: storey.floor,
    outer: r.outer,
    holes: r.holes,
    openings: [],
  }));
}

/** The plates by union of the pieces: the rooms, the walls that bound them and the corners between. The definition `compileFloorByBoundary` is tested against. */
export function compileFloor(storey: ResolvedStorey, rooms: StoreyRooms, walls: StoreyWalls): FloorPlate[] {
  const pieces: Ring[] = [];
  const bounding = new Set<string>();
  for (const f of rooms.floored) {
    if (f.upper) continue;
    pieces.push(f.ring, ...f.holes);
    for (const w of f.face.walls) bounding.add(w);
  }
  for (const s of walls.solids) if (bounding.has(s.wall)) pieces.push(s.footprint);
  for (const c of walls.caps) if (c.walls.some((w) => bounding.has(w))) pieces.push(c.ring);
  const plates: FloorPlate[] = [];
  const regions = unionRings(pieces);
  regions.forEach((r, i) => {
    plates.push({
      id: `floor/${storey.id}/${i + 1}`,
      key: `floor/${storey.id}`,
      source: [`storeys/${storey.id}`],
      storey: storey.id,
      z0: storey.slabBottom,
      z1: storey.floor,
      outer: r.outer,
      holes: r.holes,
      openings: [],
    });
  });
  return plates;
}

/** Name the holes of a plate that are the footprint of a void. */
export function nameVoids(plates: FloorPlate[], voids: readonly { space: string; anchor: Pt }[]): void {
  for (const p of plates) {
    for (const v of voids) {
      const hole = p.holes.find((h) => locate(v.anchor, h) === "inside");
      if (hole) p.openings.push({ kind: "void", source: `spaces/${v.space}`, ring: hole });
    }
  }
}

export type { NodeJoin };
