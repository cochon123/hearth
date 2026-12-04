/**
 * What is under the pointer on the compiler's plan: picking and feedback from the geometry of the compiled building (the rings of its wall pieces, openings, rooms, beams, posts and
 * furniture), mapped back to the ids the app's house uses (`oldIdOf` and the importer's id maps, until step 4 makes them one). Pure: a compiled house in, shapes out.
 *
 * The rings are in the building's tenths of a millimetre in the document's axes, which are the old house's millimetres times ten and the same origin, so a point of the plan canvas
 * (millimetres) is a point of a ring at ten times its value.
 */
import type { Pt, ResolvedBuilding } from "@hearth/compiler";
import { pointInPolygon } from "@/core/geometry/polygons";
import type { CompiledHouse } from "@/editor/compiled-house";

/** Which system of the studio a shape belongs to: the layer whose own picking and painting it replaces. */
export type PickSystem = "architecture" | "structure" | "furnishings" | "plumbing" | "electrical" | "hvac";
export type PickKind = "opening" | "wall" | "room" | "beam" | "post" | "furniture" | "pipe" | "stack" | "fixture" | "device" | "wire" | "roof";

export interface PickShape {
  /** The id in the app's house. */
  id: string;
  /** The product's own key in the building: `walls/<id>` (one for each piece a wall was cut into), `openings/..`, `spaces/..`, `posts/..`, `beams/..`, `furnishings/..`. What the assistant's marks go by. */
  key: string;
  kind: PickKind;
  systemId: PickSystem;
  /** Outlines in millimetres: the solid pieces of a wall, the gap of an opening, the ring of a room. */
  rings: Pt[][];
  /** Rooms: the courtyards inside. */
  holes: Pt[][];
  /** Openings: where the opening is, for ranking; the middle of its two ends. */
  at: Pt | null;
  /** How far from its outline it is still picked, millimetres, where it is not the plan's general reach: a thin thing (a pipe) is picked from a little way off. */
  reach?: number;
  bbox: { x0: number; y0: number; x1: number; y1: number };
}

export interface PickIndex {
  storey: string;
  shapes: PickShape[];
  /** The shapes of each id of the house (a wall that was split in two is one id with two shapes). */
  byId: Map<string, PickShape[]>;
  /** The shapes of each product key. */
  byKey: Map<string, PickShape[]>;
}

export interface Picked {
  id: string;
  distanceMm: number;
  systemId: PickSystem;
  kind: PickKind;
}

const MM = (ring: readonly Pt[]): Pt[] => ring.map((p) => ({ x: p.x / 10, y: p.y / 10 }));
const bboxOf = (rings: readonly (readonly Pt[])[]) => {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const r of rings) for (const p of r) { x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y); x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y); }
  return { x0, y0, x1, y1 };
};

/** Old ids by the id of what each became, for the kinds `CompiledHouse.oldIdOf` does not name (it is the importer's, and left as it is). */
function reverse(map: ReadonlyMap<string, string> | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const [old, now] of map ?? []) out.set(now, old);
  return out;
}

const indexes = new WeakMap<ResolvedBuilding, Map<string, PickIndex>>();

/** The pick index of the storey of this level, made once per building. Null when the level has no storey in the building. */
export function pickIndexOf(compiled: CompiledHouse, levelId: string): PickIndex | null {
  const storey = compiled.storeyOfLevel.get(levelId);
  if (!storey) return null;
  let byStorey = indexes.get(compiled.building);
  if (!byStorey) indexes.set(compiled.building, (byStorey = new Map()));
  const cached = byStorey.get(storey);
  if (cached) return cached;
  const b = compiled.building;
  const posts = reverse(compiled.ids.posts), beams = reverse(compiled.ids.beams), furniture = reverse(compiled.ids.furnishings);
  const shapes: PickShape[] = [];
  const add = (id: string | null | undefined, key: string, kind: PickKind, systemId: PickSystem, rings: Pt[][], holes: Pt[][] = [], at: Pt | null = null, reach?: number) => {
    if (!id || rings.length === 0) return;
    shapes.push({ id, key, kind, systemId, rings, holes, at, ...(reach !== undefined ? { reach } : {}), bbox: bboxOf(rings) });
  };
  for (const w of b.walls) {
    if (w.storey !== storey) continue;
    const old = compiled.oldIdOf(`walls/${w.wall}`);
    add(old, `walls/${w.wall}`, "wall", "architecture", w.pieces.filter((p) => p.z1 > p.z0).map((p) => MM(p.ring)));
    for (const o of w.openings) {
      if (!o.gap) continue;
      add(compiled.oldIdOf(`openings/${o.id}`), `openings/${o.id}`, "opening", "architecture", [MM(o.gap)], [], { x: (o.a.x + o.b.x) / 20, y: (o.a.y + o.b.y) / 20 });
    }
  }
  for (const r of b.rooms) {
    if (r.storey !== storey || r.part !== "own") continue;
    add(compiled.oldIdOf(`spaces/${r.space}`), `spaces/${r.space}`, "room", "architecture", [MM(r.ring)], r.holes.map(MM));
  }
  for (const p of b.posts) if (p.storey === storey) add(posts.get(p.post), `posts/${p.post}`, "post", "structure", [MM(p.ring)]);
  for (const m of b.beams) if (m.storey === storey) add(beams.get(m.beam), `beams/${m.beam}`, "beam", "structure", [MM(m.ring)]);
  for (const f of b.furniture) if (f.storey === storey) add(furniture.get(f.furniture), `furnishings/${f.furniture}`, "furniture", "furnishings", [MM(f.ring)]);
  // the plumbing: a fixture by its outline, a pipe by a thin outline along each stretch of it, a stack by its circle; what the old plumbing layer picked, within what it reached (a fixture 200, a pipe 220, a stack 280)
  const fixtures = reverse(compiled.ids.fixtures), runs = reverse(compiled.ids.runs);
  const stacks = (compiled.ids as { stacks?: ReadonlyMap<string, string> }).stacks;
  for (const f of b.fixtures) if (f.storey === storey) add(fixtures.get(f.fixture) ?? f.fixture, `fixtures/${f.fixture}`, "fixture", "plumbing", [MM(f.ring)], [], null, 200);
  for (const p of b.pipes) {
    if (p.storey !== storey) continue;
    const half = Math.max(60, p.diameter / 20);
    const pieces: Pt[][] = [];
    for (let i = 0; i + 1 < p.path.length; i++) pieces.push(stretch(p.path[i]!, p.path[i + 1]!, half));
    add(runs.get(p.pipe) ?? p.pipe, `runs/${p.pipe}`, "pipe", "plumbing", pieces, [], null, 160);
  }
  for (const s of b.stacks) {
    if (!s.storeys.includes(storey)) continue;
    // the old shape has an element for each storey a stack crosses (`<stack>@<storey>` where it is more than one): the one of this storey's level
    const level = compiled.levelOfStorey.get(storey) ?? storey;
    const of = [...(stacks ?? [])].filter(([, now]) => now === s.stack).map(([o]) => o);
    // (a house made by the importer has no map of stacks: the stack of this level standing where this one does)
    const old =
      of.find((o) => compiled.house.elements[o]?.levelId === level) ??
      of.find((o) => o.endsWith(`@${level}`)) ??
      Object.values(compiled.house.elements).find((e) => e.kind === "plumbing.stack" && e.levelId === level && Math.hypot((e as { position: Pt }).position.x - s.at.x / 10, (e as { position: Pt }).position.y - s.at.y / 10) < 5)?.id;
    const r = Math.max(90, s.diameter / 10 * 0.9);
    if (old) add(old, `stacks/${s.stack}`, "stack", "plumbing", [Array.from({ length: 16 }, (_, i) => ({ x: s.at.x / 10 + Math.cos((i / 16) * 2 * Math.PI) * r, y: s.at.y / 10 + Math.sin((i / 16) * 2 * Math.PI) * r }))], [], null, 190);
  }
  // the electrical: a device by its symbol (a panel by its box), a cable by a thin outline along each stretch; what the old layer picked (a device 300, a panel 360, a cable 220)
  const services = reverse(compiled.ids.services);
  for (const f of b.fittings) {
    if (f.system !== "electrical" || f.storey !== storey) continue;
    const old = services.get(f.fitting) ?? f.fitting;
    const panel = f.kind === "panel";
    const half = panel ? { x: 140, y: 100 } : { x: 110, y: 110 };
    const c = { x: f.at.x / 10, y: f.at.y / 10 };
    const ring = panel ? [{ x: c.x - half.x, y: c.y - half.y }, { x: c.x + half.x, y: c.y - half.y }, { x: c.x + half.x, y: c.y + half.y }, { x: c.x - half.x, y: c.y + half.y }] : Array.from({ length: 12 }, (_, i) => ({ x: c.x + Math.cos((i / 12) * 2 * Math.PI) * half.x, y: c.y + Math.sin((i / 12) * 2 * Math.PI) * half.x }));
    add(old, `fittings/${f.fitting}`, "device", "electrical", [ring], [], null, panel ? 220 : 190);
  }
  for (const l of b.lines) {
    if (l.system !== "electrical" || l.storey !== storey) continue;
    const pieces: Pt[][] = [];
    for (let i = 0; i + 1 < l.path.length; i++) pieces.push(stretch(l.path[i]!, l.path[i + 1]!, 40));
    add(services.get(l.line) ?? l.line, `lines/${l.line}`, "wire", "electrical", pieces, [], null, 180);
  }
  // the heating and air: equipment and registers by their footprint, a thermostat by its ring, a duct by a thin outline along each stretch; what the old layer picked
  for (const f of b.fittings) {
    if (f.system !== "hvac" || f.storey !== storey) continue;
    const old = services.get(f.fitting) ?? f.fitting;
    const c = { x: f.at.x / 10, y: f.at.y / 10 };
    if (f.kind === "thermostat") {
      add(old, `fittings/${f.fitting}`, "device", "hvac", [Array.from({ length: 12 }, (_, i) => ({ x: c.x + Math.cos((i / 12) * 2 * Math.PI) * 110, y: c.y + Math.sin((i / 12) * 2 * Math.PI) * 110 }))], [], null, 170);
      continue;
    }
    const w = (f.width || 8000) / 10, d = (f.depth || 6000) / 10;
    const r = (f.rotation * Math.PI) / 180, cs = Math.cos(r), sn = Math.sin(r);
    const corner = (x: number, y: number) => ({ x: c.x + x * cs - y * sn, y: c.y + x * sn + y * cs });
    add(old, `fittings/${f.fitting}`, "device", "hvac", [[corner(-w / 2, -d / 2), corner(w / 2, -d / 2), corner(w / 2, d / 2), corner(-w / 2, d / 2)]], [], null, 70);
  }
  for (const l of b.lines) {
    if (l.system !== "hvac" || l.storey !== storey) continue;
    const half = Math.max(70, (l.width / 10) * 0.85) / 2;
    const pieces: Pt[][] = [];
    for (let i = 0; i + 1 < l.path.length; i++) pieces.push(stretch(l.path[i]!, l.path[i + 1]!, half));
    add(services.get(l.line) ?? l.line, `lines/${l.line}`, "wire", "hvac", pieces, [], null, 120);
  }
  // the roofs of this storey: each plane's outline (a point inside any of them is on the roof)
  const roofs = reverse(compiled.ids.roofs);
  for (const r of b.roofs) {
    if (r.storey !== storey) continue;
    add(roofs.get(r.roof), `roofs/${r.roof}`, "roof", "architecture", r.planes.map((p) => MM(p.ring)), r.planes.flatMap((p) => p.holes.map(MM)));
  }
  const byId = new Map<string, PickShape[]>();
  for (const s of shapes) byId.set(s.id, [...(byId.get(s.id) ?? []), s]);
  const byKey = new Map<string, PickShape[]>();
  for (const s of shapes) byKey.set(s.key, [...(byKey.get(s.key) ?? []), s]);
  const index = { storey, shapes, byId, byKey };
  byStorey.set(storey, index);
  return index;
}

/** A thin rectangle along a stretch of pipe (the points in the building's tenths), in millimetres. */
function stretch(a: Pt, b: Pt, half: number): Pt[] {
  const ax = a.x / 10, ay = a.y / 10, bx = b.x / 10, by = b.y / 10;
  const len = Math.hypot(bx - ax, by - ay) || 1;
  const nx = (-(by - ay) / len) * half, ny = ((bx - ax) / len) * half;
  return [{ x: ax + nx, y: ay + ny }, { x: bx + nx, y: by + ny }, { x: bx - nx, y: by - ny }, { x: ax - nx, y: ay - ny }];
}

function distanceToSegment(p: Pt, a: Pt, b: Pt): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const len2 = dx * dx + dy * dy;
  const t = len2 === 0 ? 0 : Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / len2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function distanceToRing(p: Pt, ring: readonly Pt[]): number {
  let best = Infinity;
  for (let i = 0; i < ring.length; i++) best = Math.min(best, distanceToSegment(p, ring[i]!, ring[(i + 1) % ring.length]!));
  return best;
}

/** How far the point is from the shape: 0 inside a solid, the distance to its outline outside it. A room is "inside" only inside its ring and outside its holes. */
export function distanceTo(shape: PickShape, p: Pt): number {
  let best = Infinity;
  for (const ring of shape.rings) {
    if (shape.kind === "room" || shape.kind === "roof") {
      if (pointInPolygon(p, ring) && !shape.holes.some((h) => pointInPolygon(p, h))) return 0;
    } else if (pointInPolygon(p, ring)) return 0;
    best = Math.min(best, distanceToRing(p, ring));
  }
  return best;
}

/**
 * The ranking: a hit within 280 mm, the nearest first; a room counts as 240 mm from anywhere in it
 * so that anything drawn in it is picked before it; ties go to the smaller thing (an opening, then a post, a beam or a piece of furniture, then a wall, then a room).
 */
const ROOM_DISTANCE_MM = 240;
/** A roof counts as this far from anywhere inside it: under a room, over nothing. */
const ROOF_DISTANCE_MM = 260;
const RANK: Record<PickKind, number> = { opening: 0, post: 1, beam: 1, furniture: 1, fixture: 0.9, stack: 0.8, device: 0.85, pipe: 1, wire: 1, wall: 2, room: 3, roof: 4 };
export const PICK_REACH_MM = 280;

export function pickAt(index: PickIndex, world: Pt, options: { reachMm?: number; systems: ReadonlySet<string>; prefer?: string }): Picked | null {
  // the system being worked on is picked first: a pipe under the pointer while plumbing is the layer is the pipe, not the wall it runs along
  if (options.prefer && options.systems.has(options.prefer)) {
    const first = pickAt(index, world, { ...options, systems: new Set([options.prefer]), prefer: undefined });
    if (first) return first;
  }
  const reach = options.reachMm ?? PICK_REACH_MM;
  let best: (Picked & { rank: number }) | null = null;
  for (const s of index.shapes) {
    if (!options.systems.has(s.systemId)) continue;
    // a shape with a reach of its own keeps its difference from the plan's (a finger widens both)
    const here = s.reach !== undefined ? Math.max(s.reach, reach - (PICK_REACH_MM - s.reach)) : reach;
    if (world.x < s.bbox.x0 - here || world.x > s.bbox.x1 + here || world.y < s.bbox.y0 - here || world.y > s.bbox.y1 + here) continue;
    const d = s.kind === "opening" && s.at ? Math.hypot(world.x - s.at.x, world.y - s.at.y) : distanceTo(s, world);
    const distanceMm = s.kind === "room" || s.kind === "roof" ? (d === 0 ? (s.kind === "room" ? ROOM_DISTANCE_MM : ROOF_DISTANCE_MM) : Infinity) : d;
    if (distanceMm > here) continue;
    // an opening is picked by its middle, so a wall under the pointer beside it is nearer: the gap itself counts as the opening
    const inGap = s.kind === "opening" && distanceTo(s, world) === 0;
    const effective = inGap ? 0 : distanceMm;
    const rank = RANK[s.kind];
    if (!best || effective < best.distanceMm - 1e-6 || (Math.abs(effective - best.distanceMm) <= 1e-6 && rank < best.rank)) best = { id: s.id, distanceMm: effective, systemId: s.systemId, kind: s.kind, rank };
  }
  if (!best) return null;
  const { rank: _rank, ...picked } = best;
  void _rank;
  return picked;
}

/**
 * The keys of the products an id of the app's house became, for finding what to mark by the building's own names: a wall is a key for each piece the model cut it into, a room the space it is,
 * and so on. An id that came to nothing (a piece the importer dropped) has none. The ids the importer made are the forward maps; a thing made on the history keeps its id as its key.
 */
export function keysOfId(compiled: CompiledHouse, id: string): readonly string[] {
  const m = compiled.ids;
  const walls = m.walls.get(id);
  if (walls) return walls.map((w) => `walls/${w}`);
  // an electrical or heating thing is a fitting or a line of the model: the building says which
  const service = m.services.get(id);
  if (service !== undefined) return [compiled.building.lines.some((l) => l.line === service) ? `lines/${service}` : `fittings/${service}`];
  const one = (map: ReadonlyMap<string, string>, collection: string): string | undefined => (map.has(id) ? `${collection}/${map.get(id)}` : undefined);
  const k = one(m.openings, "openings") ?? one(m.rooms, "spaces") ?? one(m.roofs, "roofs") ?? one(m.posts, "posts") ?? one(m.beams, "beams") ?? one(m.furnishings, "furnishings") ?? one(m.fixtures, "fixtures") ?? one(m.runs, "runs") ?? one((m as { stacks?: ReadonlyMap<string, string> }).stacks ?? new Map(), "stacks");
  return k ? [k] : [];
}
