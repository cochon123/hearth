/**
 * Faces: the rooms a storey's walls enclose. Nothing here is stored; a face is found by walking the wall graph,
 * so a room's outline cannot drift from its walls.
 *
 * Only boundaries that divide (full wall, soft line, edge of an outdoor space, guard at a floor edge) bound a face. A half-height wall or a
 * counter stands inside a face and is listed with it, but does not cut it.
 *
 * A face is one outer ring and any number of inner rings. A group of walls that is not joined to the walls around it (a
 * courtyard's walls inside a house, a box standing in a room, a guard round a void) bounds the face it stands in from the inside: its outer boundary,
 * walked so that the face stays on the left, is an inner ring. The same group, closed, also encloses a face of its own.
 * A group that encloses nothing (a free-standing wall) is inside the face and cuts nothing.
 */
import type { Doc, NodeId, StoreyId, Wall, WallId } from "./schema/shapes";
import { IDENTITY } from "./tolerances";
import { area2, cross, dropCollinear, eq, interiorPoints, intersectLines, locate, locateRings, polygonSelfCrosses, roundHalfAway, type P, type Where } from "./geometry";

export const DIVIDES = new Set<Wall["role"]["kind"]>(["wall", "soft", "outdoor-edge", "guard"]);
export const divides = (w: Wall): boolean => DIVIDES.has(w.role.kind);

/** One side of a wall, walked from one corner to the other. */
interface HalfEdge {
  wall: WallId;
  from: NodeId;
  to: NodeId;
  twin: string;
}

export interface Cycle {
  /** Corners in walking order, including corners where the boundary runs straight on. Antennas removed. */
  nodes: NodeId[];
  /** `edges[i]` is the wall from `nodes[i]` to `nodes[i + 1]`. */
  edges: WallId[];
  area2: number;
}

/** An inner ring of a face: the outer boundary of a group of walls standing inside it, walked with the face on the left (clockwise). */
export interface Hole {
  /** The corners where the ring turns, from the smallest id. */
  key: string;
  cycle: Cycle;
  corners: NodeId[];
  /** The centreline outline through the corners, clockwise. */
  outline: P[];
}

export interface Face {
  storey: StoreyId;
  /** The outer ring's corners where it turns, from the smallest id, counter-clockwise: the face's name while those corners stand. Holes are not in it. */
  key: string;
  /** The key and the keys of the holes: what has to be the same for the face to be unchanged. */
  shape: string;
  /** The shape and where each of its corners stands: what has to be the same for the face to be the same face in the same place. */
  geometry: string;
  cycle: Cycle;
  corners: NodeId[];
  /** The centreline outline of the outer ring, counter-clockwise. */
  outline: P[];
  holes: Hole[];
  /** Twice the area, holes taken out. */
  area2: number;
  /** Twice the area inside the outer ring, holes included. */
  outerArea2: number;
  /** Every wall that bounds the face, from outside or from inside it. */
  walls: WallId[];
  /** Strictly inside points (never in a hole), for deciding which face a space belongs to when corners change. */
  samples: P[];
}

export interface StoreyFaces {
  faces: Face[];
  /** The outer boundary of each connected group of walls that is not inside a face of another group, walked clockwise. */
  outer: Cycle[];
  /** Walls with the outside (nothing enclosed) on one side. Walls round a hole have a face on that side, not the outside. */
  exterior: Set<WallId>;
  /** Walls whose two sides are the same face (a dangling wall), which bound nothing. */
  dangling: Set<WallId>;
}

/** Is `p` inside the face: inside its outer ring and outside its holes? A point on any ring is "boundary". */
export function locateFace(face: Pick<Face, "outline" | "holes">, p: P): Where {
  return locateRings(p, face.outline, face.holes.map((h) => h.outline));
}
export const inFace = (face: Pick<Face, "outline" | "holes">, p: P): boolean => locateFace(face, p) === "inside";

export function nodePoint(doc: Doc, id: NodeId | string): P {
  const n = doc.nodes[id];
  if (!n) throw new Error(`no node ${id}`);
  return n.at;
}

const half = (v: P): number => (v.y > 0 || (v.y === 0 && v.x > 0) ? 0 : 1);

/** Counter-clockwise order of directions around a point. Exact. */
function ccw(u: P, v: P): number {
  const hu = half(u);
  const hv = half(v);
  if (hu !== hv) return hu - hv;
  const c = u.x * v.y - u.y * v.x;
  return c > 0 ? -1 : c < 0 ? 1 : 0;
}

const facesCache = new WeakMap<Doc, Map<StoreyId, StoreyFaces>>();

/**
 * The faces of a storey of a document that will not change again (a head, a base): found once and kept, so that the faces a transaction ends with are
 * the faces the next one starts from. Never use it on a draft that is still being changed: use `facesOf`.
 */
export function facesFor(doc: Doc, storey: StoreyId): StoreyFaces {
  let per = facesCache.get(doc);
  if (!per) facesCache.set(doc, (per = new Map()));
  let f = per.get(storey);
  if (!f) per.set(storey, (f = facesOf(doc, storey)));
  return f;
}

/** Hand the faces found for a draft to its finished document, which is the base of the next transaction. */
export function keepFaces(doc: Doc, faces: ReadonlyMap<StoreyId, StoreyFaces>): void {
  let per = facesCache.get(doc);
  if (!per) facesCache.set(doc, (per = new Map()));
  for (const [k, v] of faces) per.set(k, v);
}

export function facesOf(doc: Doc, storey: StoreyId): StoreyFaces {
  const walls = Object.values(doc.walls).filter((w) => w.storey === storey && divides(w) && doc.nodes[w.a] && doc.nodes[w.b]).sort((p, q) => (p.id < q.id ? -1 : 1));
  const edges = new Map<string, HalfEdge>();
  const around = new Map<NodeId, HalfEdge[]>();
  for (const w of walls) {
    const fwd: HalfEdge = { wall: w.id, from: w.a, to: w.b, twin: `${w.id}:1` };
    const bwd: HalfEdge = { wall: w.id, from: w.b, to: w.a, twin: `${w.id}:0` };
    edges.set(`${w.id}:0`, fwd);
    edges.set(`${w.id}:1`, bwd);
    for (const e of [fwd, bwd]) {
      const list = around.get(e.from) ?? [];
      list.push(e);
      around.set(e.from, list);
    }
  }
  for (const [n, list] of around) {
    const o = nodePoint(doc, n);
    list.sort((e1, e2) => ccw(dir(doc, o, e1.to), dir(doc, o, e2.to)) || (e1.wall < e2.wall ? -1 : 1));
  }
  const key = (e: HalfEdge): string => `${e.wall}:${e.from === doc.walls[e.wall]!.a ? 0 : 1}`;
  const next = (e: HalfEdge): HalfEdge => {
    const out = around.get(e.to)!;
    const i = out.findIndex((x) => key(x) === e.twin);
    return out[(i - 1 + out.length) % out.length]!;
  };

  const seen = new Set<string>();
  const exterior = new Set<WallId>();
  const dangling = new Set<WallId>();
  const component = components(walls);
  const positive: Cycle[] = [];
  const negative: Cycle[] = [];

  for (const start of [...edges.keys()].sort()) {
    if (seen.has(start)) continue;
    const ring: HalfEdge[] = [];
    let e = edges.get(start)!;
    while (!seen.has(key(e))) {
      seen.add(key(e));
      ring.push(e);
      e = next(e);
    }
    const raw: Cycle = { nodes: ring.map((h) => h.from), edges: ring.map((h) => h.wall), area2: 0 };
    const sides = new Map<WallId, number>();
    for (const w of raw.edges) sides.set(w, (sides.get(w) ?? 0) + 1);
    for (const [w, n] of sides) if (n > 1) dangling.add(w);
    const cycle = removeSpikes(raw);
    if (cycle.nodes.length < 3) continue;
    cycle.area2 = area2(cycle.nodes.map((n) => nodePoint(doc, n)));
    if (cycle.area2 > 0) positive.push(cycle);
    else if (cycle.area2 < 0) negative.push(cycle);
  }

  // The outer boundary of a group of walls inside a face of another group is an inner ring of that face: the smallest such face.
  const componentOf = (c: Cycle): NodeId => component.get(c.nodes[0]!)!;
  const ringsOf = new Map<Cycle, Cycle[]>();
  const outer: Cycle[] = [];
  for (const c of negative) {
    const at = nodePoint(doc, c.nodes[0]!);
    let home: Cycle | null = null;
    let homeArea = Infinity;
    for (const f of positive) {
      if (componentOf(f) === componentOf(c) || f.area2 >= homeArea) continue;
      if (locate(at, f.nodes.map((n) => nodePoint(doc, n))) === "inside") {
        home = f;
        homeArea = f.area2;
      }
    }
    if (home) ringsOf.set(home, [...(ringsOf.get(home) ?? []), c]);
    else {
      outer.push(c);
      for (const w of c.edges) if (!dangling.has(w)) exterior.add(w);
    }
  }
  const faces = positive.map((c) => makeFace(doc, storey, c, ringsOf.get(c) ?? []));
  faces.sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  return { faces, outer, exterior, dangling };
}

function dir(doc: Doc, o: P, to: NodeId): P {
  const t = nodePoint(doc, to);
  return { x: t.x - o.x, y: t.y - o.y };
}

function components(walls: readonly Wall[]): Map<NodeId, NodeId> {
  const parent = new Map<NodeId, NodeId>();
  const find = (x: NodeId): NodeId => {
    let r = x;
    while (parent.get(r)! !== r) r = parent.get(r)!;
    parent.set(x, r);
    return r;
  };
  for (const w of walls) {
    for (const n of [w.a, w.b]) if (!parent.has(n)) parent.set(n, n);
    const ra = find(w.a);
    const rb = find(w.b);
    if (ra !== rb) parent.set(ra < rb ? rb : ra, ra < rb ? ra : rb);
  }
  const out = new Map<NodeId, NodeId>();
  for (const n of parent.keys()) out.set(n, find(n));
  return out;
}

/** A wall walked out and straight back bounds nothing; take it out of the walk. */
function removeSpikes(c: Cycle): Cycle {
  let nodes = [...c.nodes];
  let edges = [...c.edges];
  for (let again = true; again && nodes.length > 2; ) {
    again = false;
    const n = nodes.length;
    for (let i = 0; i < n; i++) {
      const prev = (i + n - 1) % n;
      const j = (i + 1) % n;
      // Edge `prev` walks into node i; edge i walks straight back out along the same wall.
      if (edges[i] === edges[prev] && nodes[j] === nodes[prev]) {
        // Turn the walk so the base is first and the tip second, then cut tip and return.
        nodes = [...nodes.slice(prev), ...nodes.slice(0, prev)];
        edges = [...edges.slice(prev), ...edges.slice(0, prev)];
        nodes.splice(1, 2);
        edges.splice(0, 2);
        again = true;
        break;
      }
    }
  }
  return nodes.length > 2 ? { nodes, edges, area2: 0 } : { nodes: [], edges: [], area2: 0 };
}

/** The corners where a ring turns, and its name: those corners from the smallest id. */
function ringOf(doc: Doc, cycle: Cycle): { corners: NodeId[]; outline: P[]; key: string } {
  const pts = cycle.nodes.map((n) => nodePoint(doc, n));
  const corners = cycle.nodes.filter((_, i) => {
    const prev = pts[(i + pts.length - 1) % pts.length]!;
    const here = pts[i]!;
    const nxt = pts[(i + 1) % pts.length]!;
    if (eq(prev, here)) return true;
    const turn = cross(prev, here, nxt);
    if (turn === 0) return false;
    // A corner the boundary runs straight through, to within the slack a split or a heal already has (`identity.collinearHeal`), is not a turn: a plan
    // turned or scaled and rounded back to the grid keeps its rooms' names.
    const span = Math.hypot(nxt.x - prev.x, nxt.y - prev.y);
    return span === 0 || Math.abs(turn) / span > IDENTITY.collinearHeal;
  });
  const start = corners.reduce((best, n, i) => (n < corners[best]! ? i : best), 0);
  const rotated = [...corners.slice(start), ...corners.slice(0, start)];
  return { corners, outline: corners.map((n) => nodePoint(doc, n)), key: rotated.join(">") };
}

function makeFace(doc: Doc, storey: StoreyId, cycle: Cycle, inner: Cycle[]): Face {
  const outerRing = ringOf(doc, cycle);
  const holes: Hole[] = inner
    .map((c) => ({ cycle: c, ...ringOf(doc, c) }))
    .sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0));
  const walls = new Set<WallId>(cycle.edges);
  for (const h of holes) for (const w of h.cycle.edges) walls.add(w);
  return {
    storey,
    key: outerRing.key,
    shape: [outerRing.key, ...holes.map((h) => h.key)].join("|"),
    // The same corners in the same places, with the same thickness of wall round them: a thicker wall is a different room inside the walls though nothing moved. Every node on the
    // boundary counts, the ones a wall runs straight through as well: the room inside the walls is worked out from them all.
    geometry: [cycle, ...inner].map((c) => `${c.nodes.map((n) => { const p = nodePoint(doc, n); return `${n}@${p.x},${p.y}`; }).join(";")}`).join("|") + `#${[...cycle.edges, ...inner.flatMap((c) => c.edges)].map((w) => thicknessOf(doc, w)).join(",")}`,
    cycle,
    corners: outerRing.corners,
    outline: outerRing.outline,
    holes,
    area2: cycle.area2 + holes.reduce((sum, h) => sum + h.cycle.area2, 0),
    outerArea2: cycle.area2,
    walls: [...walls].sort(),
    samples: interiorPoints(outerRing.outline, holes.map((h) => h.outline)),
  };
}

/** The half-thickness inward of every edge of a cycle, from the walls' types. Soft lines have none. */
export function thicknessOf(doc: Doc, wallId: WallId): number {
  const w = doc.walls[wallId];
  if (!w || w.role.kind === "soft") return 0;
  // (a partial document, as the importer makes to find its dividing lines, has no types: the walls have no thickness there)
  return doc.wallTypes?.[w.type]?.thickness ?? 0;
}

/**
 * Offset a cycle: `inward[i]` tenths to the left of edge i (negative moves it to the right). The face is on the left of every ring
 * (counter-clockwise for the outer ring, clockwise for a hole), so positive is into the face. Corners are found as the crossing of
 * neighbouring offset lines, in doubles, and rounded once to the grid. Returns null when the result is not a simple polygon of
 * the same turning (the face is thinner than its walls).
 */
export function offsetCycle(points: readonly P[], inward: readonly number[]): P[] | null {
  const n = points.length;
  const lines = points.map((p, i) => {
    const q = points[(i + 1) % n]!;
    const len = Math.hypot(q.x - p.x, q.y - p.y);
    const nx = -(q.y - p.y) / len;
    const ny = (q.x - p.x) / len;
    const d = inward[i]!;
    return { a: { x: p.x + nx * d, y: p.y + ny * d }, b: { x: q.x + nx * d, y: q.y + ny * d }, nx, ny, d };
  });
  const out: P[] = [];
  for (let i = 0; i < n; i++) {
    const l0 = lines[(i + n - 1) % n]!;
    const l1 = lines[i]!;
    const p = points[i]!;
    const parallel = Math.abs(cross({ x: 0, y: 0 }, { x: l0.b.x - l0.a.x, y: l0.b.y - l0.a.y }, { x: l1.b.x - l1.a.x, y: l1.b.y - l1.a.y })) < 1e-9;
    if (parallel) {
      out.push({ x: roundHalfAway(p.x + l0.nx * l0.d), y: roundHalfAway(p.y + l0.ny * l0.d) });
      if (l0.d !== l1.d) out.push({ x: roundHalfAway(p.x + l1.nx * l1.d), y: roundHalfAway(p.y + l1.ny * l1.d) });
      continue;
    }
    // Intersect in doubles by scaling to a common integer grid is not exact; use the float solution, rounded once.
    const hit = lineHit(l0.a, l0.b, l1.a, l1.b);
    if (!hit) return null;
    out.push(hit);
  }
  const cleaned = dropCollinear(out);
  if (cleaned.length < 3 || Math.sign(area2(cleaned)) !== Math.sign(area2(points)) || polygonSelfCrosses(cleaned)) return null;
  return cleaned;
}

function lineHit(a: { x: number; y: number }, b: { x: number; y: number }, c: { x: number; y: number }, d: { x: number; y: number }): P | null {
  const rx = b.x - a.x;
  const ry = b.y - a.y;
  const sx = d.x - c.x;
  const sy = d.y - c.y;
  const den = rx * sy - ry * sx;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((c.x - a.x) * sy - (c.y - a.y) * sx) / den;
  return { x: roundHalfAway(a.x + t * rx), y: roundHalfAway(a.y + t * ry) };
}

/** The room as it can be used: the face less half of every wall that bounds it. Null if the walls leave nothing. */
export function netOutline(doc: Doc, face: Face): P[] | null {
  const pts = face.cycle.nodes.map((n) => nodePoint(doc, n));
  const inward = face.cycle.edges.map((w) => thicknessOf(doc, w) / 2);
  return offsetCycle(pts, inward);
}

/** The same for each inner ring, clockwise: the hole grows by half of every wall round it. Null if a ring cannot be offset. */
export function netHoles(doc: Doc, face: Face): P[][] | null {
  const out: P[][] = [];
  for (const h of face.holes) {
    const pts = h.cycle.nodes.map((n) => nodePoint(doc, n));
    const ring = offsetCycle(pts, h.cycle.edges.map((w) => thicknessOf(doc, w) / 2));
    if (!ring) return null;
    out.push(ring);
  }
  return out;
}

/** Where a straight wall meets another, snapped to the grid. Kept here beside `offsetCycle` as the one rounding policy for lines. */
export const meet = intersectLines;
