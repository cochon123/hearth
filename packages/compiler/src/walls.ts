/**
 * Wall solids: for each wall of a storey, its outline in plan with the joins at both ends (joins.ts), lifted to the wall's height, with its openings
 * cut: between openings the wall is one body; across an opening a sill piece below it and a head piece above it, and nothing between them.
 * What a wall is made of comes from its type (the one thickness), how tall it is from its role, its own height or the storey's, and where it starts
 * from the storey's floor.
 */
import type { Doc, Opening, Wall } from "@hearth/model";
import { area2, clean, cross, pt, same, selfCrosses } from "./geom";
import { inLine, joinKind, joinNode, type EndPoints, type Incident, type NodeJoin } from "./joins";
import type { DEFAULT_POLICY } from "./policy";
import type { Diagnostic, JoinCap, JoinKind, Pt, ResolvedOpening, Ring, WallPiece, WallSolid } from "./types";

type Policy = typeof DEFAULT_POLICY;

export interface StoreyHeights {
  id: string;
  floor: number;
  top: number;
  /** Whether another storey's floor slab lies on the top of this one (so walls stop under it). */
  slabAbove: boolean;
}

/** What a reader of a storey's walls needs, as lists in id order. */
export interface StoreyWalls {
  solids: WallSolid[];
  caps: JoinCap[];
  /** The end points of every wall at every corner, `wall@node`: what the rooms and the floor are drawn from. */
  ends: Map<string, EndPoints>;
  joins: Map<string, NodeJoin>;
}

/**
 * What is kept of a storey's walls between compiles: every product by the name it is rebuilt under, and the end points at every corner. A rebuild takes the previous
 * cache, redoes the corners and walls it is told are out of date, and keeps the rest as it was.
 */
export interface WallCache {
  solids: Map<string, WallSolid>;
  caps: Map<string, JoinCap>;
  ends: Map<string, EndPoints>;
  joins: Map<string, NodeJoin>;
  /** The top of every wall that is not degenerate, a soft line included (a corner stands as high as the walls round it). */
  topOf: Map<string, number>;
  /** What was said about each wall (`wall.degenerate`, `join.squared`), by wall. */
  diags: Map<string, Diagnostic[]>;
}

export const emptyWallCache = (): WallCache => ({ solids: new Map(), caps: new Map(), ends: new Map(), joins: new Map(), topOf: new Map(), diags: new Map() });

/** The document read once into the shapes the walls are built from. */
export interface WallIndex {
  /** The walls of each storey, in id order, whose two corners exist. */
  wallsOf: Map<string, Wall[]>;
  openingsOf: Map<string, Opening[]>;
}

export function indexWalls(doc: Doc): WallIndex {
  const wallsOf = new Map<string, Wall[]>();
  for (const w of Object.values(doc.walls)) {
    if (!doc.nodes[w.a] || !doc.nodes[w.b]) continue;
    const list = wallsOf.get(w.storey);
    if (list) list.push(w);
    else wallsOf.set(w.storey, [w]);
  }
  for (const list of wallsOf.values()) list.sort((p, q) => (p.id < q.id ? -1 : 1));
  const openingsOf = new Map<string, Opening[]>();
  for (const o of Object.values(doc.openings)) {
    const list = openingsOf.get(o.wall);
    if (list) list.push(o);
    else openingsOf.set(o.wall, [o]);
  }
  return { wallsOf, openingsOf };
}

export const endKey = (wall: string, node: string): string => `${wall}@${node}`;

/** A wall's thickness, from its type. A soft line has none. */
export const thicknessOf = (doc: Doc, w: Wall): number => (w.role.kind === "soft" ? 0 : doc.wallTypes[w.type]?.thickness ?? 0);

export function wallTop(doc: Doc, w: Wall, s: StoreyHeights, policy: Policy): number {
  const role = w.role;
  if (role.kind === "half" || role.kind === "counter" || role.kind === "guard") return s.floor + role.height;
  if (w.height !== undefined) return s.floor + w.height;
  return s.top - (s.slabAbove ? policy.slab : 0);
}

const DIVIDES = new Set(["wall", "soft", "outdoor-edge", "guard"]);

/** The walls of a storey that bound no room: dangling or free-standing (the faces say so), and the ones that do not divide (a half wall, a counter). */
export function looseWalls(doc: Doc, storey: string, dangling: ReadonlySet<string>, walls: readonly Wall[] = Object.values(doc.walls).filter((w) => w.storey === storey)): Set<string> {
  const loose = new Set<string>(dangling);
  for (const w of walls) if (!DIVIDES.has(w.role.kind)) loose.add(w.id);
  return loose;
}

/** What to redo: the walls whose solid is out of date, and the corners whose joins are. Absent: everything. */
export interface WallDelta {
  walls: ReadonlySet<string>;
  nodes: ReadonlySet<string>;
}

export interface WallsBuilt {
  cache: WallCache;
  /** Whether any solid, cap or end point is different from the previous cache's. */
  changed: boolean;
  /** Whether the plan outline of any wall or corner is different: an end point moved, appeared or went. What the rooms and the floor are drawn from; an opening, or a height, changes none of it. */
  shapeChanged: boolean;
  /** The keys of what was rebuilt. */
  rebuilt: string[];
}

/**
 * `loose` are the walls that bound no room: a wall that ends free inside a room (or stands free in it), and a half wall or counter. Everything else of the storey that divides is a boundary.
 * `prev` and `delta` make it incremental: the corners in `delta.nodes` are joined again, and the walls in `delta.walls` and every wall at one of those corners are built again;
 * everything else is the previous product. Without them, everything is built.
 */
export function compileWalls(doc: Doc, index: WallIndex, s: StoreyHeights, policy: Policy, loose: ReadonlySet<string>, prev?: WallCache, delta?: WallDelta): WallsBuilt {
  const walls = index.wallsOf.get(s.id) ?? [];
  const byId = new Map(walls.map((w) => [w.id, w]));
  const cache: WallCache = prev
    ? { solids: new Map(prev.solids), caps: new Map(prev.caps), ends: new Map(prev.ends), joins: new Map(prev.joins), topOf: new Map(prev.topOf), diags: new Map(prev.diags) }
    : emptyWallCache();
  const rebuilt: string[] = [];
  let changed = false;
  let shapeChanged = !prev;

  // The walls that count (not degenerate), with their ends as directions out of each corner.
  const incident = new Map<string, Incident[]>();
  const lengthOf = new Map<string, number>();
  for (const w of walls) {
    const a = doc.nodes[w.a]!.at;
    const b = doc.nodes[w.b]!.at;
    const length = Math.hypot(b.x - a.x, b.y - a.y);
    if (length === 0) continue;
    lengthOf.set(w.id, length);
    const half = thicknessOf(doc, w) / 2;
    for (const [from, to, p, q] of [[w.a, w.b, a, b], [w.b, w.a, b, a]] as const) {
      const list = incident.get(from) ?? [];
      list.push({ wall: w.id, other: to, d: { x: q.x - p.x, y: q.y - p.y }, length, half });
      incident.set(from, list);
    }
  }

  // Which corners are joined again.
  const nodes = new Set<string>();
  if (!prev || !delta) for (const n of incident.keys()) nodes.add(n);
  else {
    for (const n of delta.nodes) nodes.add(n);
    // the corners of the walls that are out of date, and of the walls that are gone
    for (const id of delta.walls) {
      const w = byId.get(id);
      if (w) nodes.add(w.a).add(w.b);
      const old = prev.solids.get(id);
      if (old) nodes.add(old.nodes[0]).add(old.nodes[1]);
    }
    for (const id of prev.topOf.keys()) if (!lengthOf.has(id)) for (const [n, j] of prev.joins) if (j.walls.some((i) => i.wall === id)) nodes.add(n);
  }
  const touched = new Set<string>();
  for (const n of [...nodes].sort()) {
    const old = cache.joins.get(n);
    const was = new Map<string, EndPoints>();
    if (old) {
      for (const i of old.walls) {
        const k = endKey(i.wall, n);
        was.set(i.wall, cache.ends.get(k)!);
        cache.ends.delete(k);
        touched.add(i.wall);
      }
      cache.joins.delete(n);
    }
    const here = incident.get(n);
    if (here && doc.nodes[n]) {
      const j = joinNode(n, doc.nodes[n]!.at, here, policy.mitreLimit, loose);
      cache.joins.set(n, j);
      for (const [wall, e] of j.ends) {
        cache.ends.set(endKey(wall, n), e);
        touched.add(wall);
        const b = was.get(wall);
        if (!b || b.squared !== e.squared || !same(b.L, e.L) || !same(b.R, e.R)) shapeChanged = true;
      }
      if (was.size !== j.ends.size) shapeChanged = true;
    } else if (was.size > 0) shapeChanged = true;
    changed = true;
  }
  if (!prev) changed = true;

  // Which walls are built again: the ones told, the ones at a corner that was joined again, and any that appeared.
  const todo = new Set<string>(touched);
  if (!prev || !delta) for (const w of walls) todo.add(w.id);
  else for (const id of delta.walls) todo.add(id);
  for (const id of cache.topOf.keys()) if (!lengthOf.has(id)) todo.add(id); // gone or degenerate
  for (const w of walls) if (!cache.topOf.has(w.id) && lengthOf.has(w.id)) todo.add(w.id); // new

  // A corner stands as high as the walls round it: when a wall's top changes, the caps at its corners are made again.
  const capNodes = new Set<string>(nodes);
  for (const id of [...todo].sort()) {
    const w = byId.get(id);
    const had = cache.topOf.has(id);
    if (!w || !lengthOf.has(id)) {
      if (had || cache.solids.has(id) || cache.diags.has(id)) changed = true;
      cache.solids.delete(id);
      cache.topOf.delete(id);
      cache.diags.delete(id);
      if (w && !lengthOf.has(id)) cache.diags.set(id, [{ code: "wall.degenerate", at: `walls/${id}`, detail: "its two corners are one point" }]);
      continue;
    }
    const diags: Diagnostic[] = [];
    const z1 = wallTop(doc, w, s, policy);
    if (cache.topOf.get(id) !== z1) capNodes.add(w.a).add(w.b);
    cache.topOf.set(id, z1);
    cache.diags.delete(id);
    if (w.role.kind === "soft") {
      cache.solids.delete(id);
      continue;
    }
    cache.solids.set(id, buildSolid(doc, index, w, s, z1, cache, diags));
    if (diags.length) cache.diags.set(id, diags);
    rebuilt.push(`solid/${id}`);
    changed = true;
  }

  // The caps of the corners that were joined again, or whose walls changed their tops.
  for (const n of [...capNodes].sort()) {
    const j = cache.joins.get(n);
    const had = cache.caps.delete(n);
    if (had) changed = true;
    if (!j || !j.cap) continue;
    const real = j.walls.filter((i) => doc.walls[i.wall]!.role.kind !== "soft");
    if (real.length === 0) continue;
    // Where several walls meet, the corner stands as high as the second tallest of them (the walls round it carry it); where two meet, as the lower.
    const tops = real.map((i) => cache.topOf.get(i.wall)!).sort((p, q) => q - p);
    const z1 = real.length >= 3 ? tops[1]! : tops[tops.length - 1]!;
    if (z1 <= s.floor) continue;
    cache.caps.set(n, { id: `join/${n}`, key: `join/${n}`, source: [`nodes/${n}`], node: n, storey: s.id, walls: j.walls.map((i) => i.wall).sort(), ring: j.cap, z0: s.floor, z1 });
    rebuilt.push(`join/${n}`);
    changed = true;
  }
  return { cache, changed, shapeChanged, rebuilt };
}

/** The lists a reader of the walls wants, from a cache. */
export function viewOf(cache: WallCache): StoreyWalls {
  const byId = <T extends { id: string }>(x: T, y: T) => (x.id < y.id ? -1 : 1);
  return { solids: [...cache.solids.values()].sort(byId), caps: [...cache.caps.values()].sort(byId), ends: cache.ends, joins: cache.joins };
}

/** All the walls of a storey in one go, for a test or a check that wants no cache. */
export function compileStoreyWalls(doc: Doc, s: StoreyHeights, policy: Policy, diagnostics: Diagnostic[], loose: ReadonlySet<string> = new Set()): StoreyWalls {
  const built = compileWalls(doc, indexWalls(doc), s, policy, loose);
  for (const d of built.cache.diags.values()) diagnostics.push(...d);
  return viewOf(built.cache);
}

function buildSolid(doc: Doc, index: WallIndex, w: Wall, s: StoreyHeights, z1: number, cache: WallCache, diagnostics: Diagnostic[]): WallSolid {
  const thickness = thicknessOf(doc, w);
  const a = doc.nodes[w.a]!.at;
  const b = doc.nodes[w.b]!.at;
  const ea = cache.ends.get(endKey(w.id, w.a))!;
  const eb = cache.ends.get(endKey(w.id, w.b))!;
  // Looking out from the first corner the left face is `L`; at the second, the same face is the right.
  let footprint: Ring = clean([ea.R, eb.L, eb.R, ea.L]);
  let squared = ea.squared || eb.squared;
  if (footprint.length < 3 || area2(footprint) <= 0 || selfCrosses(footprint)) {
    footprint = squareFootprint(a, b, thickness / 2);
    squared = true;
    diagnostics.push({ code: "join.squared", at: `walls/${w.id}`, detail: "the joins would fold the wall over itself, so it ends square" });
  }
  const kinds = [w.a, w.b].map((n) => kindAt(cache.joins.get(n)!, w.id)) as [JoinKind, JoinKind];
  const openings = [...(index.openingsOf.get(w.id) ?? [])].sort((p, q) => p.from - q.from || (p.id < q.id ? -1 : 1));
  const body = pieces(footprint, a, b, s.floor, z1, openings);
  return {
    id: `solid/${w.id}`,
    key: `solid/${w.id}`,
    source: [`walls/${w.id}`, ...openings.map((o) => `openings/${o.id}`)],
    wall: w.id,
    storey: s.id,
    role: w.role.kind,
    type: w.type,
    thickness,
    z0: s.floor,
    z1,
    axis: [a, b],
    nodes: [w.a, w.b],
    joins: kinds,
    footprint,
    squared,
    openings: openings.map((o) => resolveOpening(o, footprint, a, b, s.floor)),
    pieces: body,
  };
}

function kindAt(j: NodeJoin, wall: string): JoinKind {
  const mine = j.walls.find((i) => i.wall === wall)!;
  const others = j.walls.filter((i) => i.wall !== wall);
  const straight = j.walls.length === 2 && inLine(mine, others[0]!);
  return joinKind(j.walls.length, true, straight);
}

function resolveOpening(o: Opening, footprint: Ring, a: Pt, b: Pt, floor: number): ResolvedOpening {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const at = (s: number): Pt => pt(a.x + ((b.x - a.x) * s) / len, a.y + ((b.y - a.y) * s) / len);
  return {
    id: o.id,
    kind: o.kind,
    style: o.style,
    swing: o.swing,
    lintel: o.lintel ? { ...o.lintel } : null,
    a: at(o.from),
    b: at(o.to),
    dir: { x: Math.round(((b.x - a.x) / len) * 1000), y: Math.round(((b.y - a.y) / len) * 1000) },
    gap: slice(footprint, a, b, o.from, o.to),
    sill: floor + Math.max(0, o.sill),
    head: floor + o.head,
  };
}

function squareFootprint(a: Pt, b: Pt, half: number): Ring {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const nx = (-(b.y - a.y) / len) * half;
  const ny = ((b.x - a.x) / len) * half;
  return [pt(a.x - nx, a.y - ny), pt(b.x - nx, b.y - ny), pt(b.x + nx, b.y + ny), pt(a.x + nx, a.y + ny)];
}

/**
 * Cut the outline across the wall at `s` (tenths from the first corner) and keep the part on one side. A convex outline stays convex. The point where
 * a cut crosses an edge is worked out from the edge's ends in a fixed order (the smaller end first), so the sill, the head and the body that meet at the
 * cut make the same point.
 */
function clip(ring: Ring, a: Pt, b: Pt, s: number, keep: "after" | "before"): Ring {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const ux = (b.x - a.x) / len;
  const uy = (b.y - a.y) / len;
  const along = (p: Pt) => (p.x - a.x) * ux + (p.y - a.y) * uy;
  const inside = (p: Pt) => (keep === "after" ? along(p) >= s : along(p) <= s);
  const out: Pt[] = [];
  for (let i = 0; i < ring.length; i++) {
    const p = ring[i]!;
    const q = ring[(i + 1) % ring.length]!;
    const ip = inside(p);
    const iq = inside(q);
    if (ip) out.push(p);
    if (ip !== iq) {
      const [lo, hi] = p.x < q.x || (p.x === q.x && p.y < q.y) ? [p, q] : [q, p];
      const t = (s - along(lo)) / (along(hi) - along(lo));
      out.push(pt(lo.x + (hi.x - lo.x) * t, lo.y + (hi.y - lo.y) * t));
    }
  }
  return clean(out);
}

export function slice(ring: Ring, a: Pt, b: Pt, from: number | null, to: number | null): Ring | null {
  let r = ring;
  if (from !== null) r = clip(r, a, b, from, "after");
  if (r.length >= 3 && to !== null) r = clip(r, a, b, to, "before");
  return r.length >= 3 && area2(r) > 0 ? r : null;
}

function pieces(footprint: Ring, a: Pt, b: Pt, z0: number, z1: number, openings: readonly Opening[]): WallPiece[] {
  const out: WallPiece[] = [];
  let cursor: number | null = null;
  const body = (from: number | null, to: number | null) => {
    const ring = slice(footprint, a, b, from, to);
    if (ring) out.push({ kind: "body", opening: null, ring, z0, z1 });
  };
  for (const o of openings) {
    body(cursor, o.from);
    const ring = slice(footprint, a, b, o.from, o.to);
    if (ring) {
      const sill = z0 + Math.max(0, o.sill);
      const head = z0 + o.head;
      if (sill > z0) out.push({ kind: "sill", opening: o.id, ring, z0, z1: Math.min(sill, z1) });
      if (head < z1) out.push({ kind: "head", opening: o.id, ring, z0: Math.max(head, z0), z1 });
    }
    cursor = o.to;
  }
  body(cursor, null);
  return out;
}

export { cross };
