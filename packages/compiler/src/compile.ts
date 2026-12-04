import { emptyPhysicalStructure, resolvePhysicalStructure, DEFAULT_MEMBERS, type MemberPolicy } from "./physical-structure";
import { emptyStructure, resolveStructure } from "./structure";
import { emptyPlacements, resolvePlacements } from "./services/placement";
/**
 * `Document -> ResolvedBuilding`. A pure function of the document (and the policy): no clock, no random, no state kept between calls, nothing React, so it can run
 * in a worker. The same document gives the same building, byte for byte (`canonicalText`); every list is sorted by the product's id, every ring starts at a fixed
 * corner, every number is an integer.
 *
 * It is written as products that each know the key they are rebuilt under (`key`), in the order they depend on one another:
 *
 *   roof/<id>        roof planes                  <- the roof, its spaces' faces, the top plate
 *   solid/<wall>     wall solids, join/<node> caps <- the wall, its openings, and every wall that shares a corner with it
 *   roof/<id>        crowns (what a gable end adds over the walls and corners under it) <- the roof, the walls and caps under it
 *   faces/<storey>   rooms                        <- the wall graph of the storey, the end points of its walls
 *   floor/<storey>   floor plates                 <- rooms, solids, voids
 *   stairwell/<id>   flights, landings, the well  <- the stair's rooms, both floors, the doors round it; the well is a hole of the floor above
 *
 * and the same function does both jobs. `compile(doc)` builds everything. `compileIncremental(previous, doc, patch)` is given what the last compile made and the patch that
 * led to the document, and builds again only the products the patch makes out of date (`dirtyKeys`: the model's invalidation widened by what the compiler knows of its
 * neighbours), taking every other product from the last compile. The test that holds it up compiles both ways after every step of random edits and requires the same bytes.
 */
import { facesOf, spaceOfFace, VALIDITY, type Doc, type Patch } from "@hearth/model";
import { DEFAULT_POLICY, type Policy } from "./policy";
import { emptyPlumbing, resolvePlumbing } from "./plumbing";
import { emptyElectrical, resolveElectrical } from "./electrical";
import { emptyHvac, resolveHvac } from "./hvac";
import { emptyFinishes, resolveFinishes } from "./finishes";
import { emptyRoutes, resolveRoutes } from "./services/routes";
import { compileFloor, compileFloorByBoundary, compileRooms, nameVoids, type StoreyRooms } from "./floors";
import { canonicalText, sameCanonical } from "./canonical";
import { dirtyKeys } from "./invalidate";
import { labelsOf } from "./labels";
import { area2, locateIn } from "./geom";
import { compileRoof } from "./roofs";
import { planStair, wellInside, type StairInput } from "./stairs";
import type { Diagnostic, FloorPlate, Pt, Ring, ResolvedBuilding, ResolvedRoom, ResolvedStorey, RoofSolid, StairProduct, Crown, Label, PostSolid, BeamSolid, FurnitureSolid, FixtureSolid, PipeSolid, StackSolid, FittingSolid, LineSolid } from "./types";
import { compileCrowns } from "./crowns";
import { compileBeam, compilePost, seatMembers } from "./members";
import { compileFitting, compileFixture, compileFurniture, compileLine, compilePipe, compileStack } from "./objects";
import { compileWalls, indexWalls, looseWalls, viewOf, type StoreyHeights, type WallCache } from "./walls";
import type { StoreyFaces } from "@hearth/model";

export interface CompileOptions {
  members?: Partial<MemberPolicy>;
  policy?: Partial<Policy>;
  /** If given, the milliseconds each phase took are added to it (`faces`, `walls`, `rooms`, `floors`, `stairs`, `roofs`, `assemble`). Reading the clock changes nothing in the result. */
  profile?: Record<string, number>;
}

interface StoreyState {
  resolved: ResolvedStorey;
  heights: StoreyHeights;
  faces: StoreyFaces;
  loose: Set<string>;
  walls: WallCache;
  /** What the roofs' gable ends add over the walls and corners of the storey. */
  crowns: Crown[];
  rooms: StoreyRooms;
  /** The names of the storey's spaces. */
  labels: Label[];
  /** The plates before any stair's hole is cut in them. */
  plates: FloorPlate[];
}

/** What a compile leaves behind: the building, and what the next compile needs to take the unchanged products from. */
export interface Compiled {
  readonly doc: Doc;
  readonly policy: Policy;
  readonly building: ResolvedBuilding;
  /** The keys that were built (everything, for a full compile): `solid/<wall>`, `join/<node>`, `faces/<storey>`, `floor/<storey>`, `roof/<id>`, `stairwell/<id>`. */
  readonly rebuilt: readonly string[];
  /**
   * The keys whose products are not what the previous building had (made, made differently, or gone): what a reader that keeps its own product of each (the 3D scene's meshes) replaces.
   * Every key of the building for a whole compile.
   */
  readonly changed: ReadonlySet<string>;
  readonly storeys: ReadonlyMap<string, StoreyState>;
  readonly roofs: ReadonlyMap<string, { solid: RoofSolid; diags: Diagnostic[] }>;
  readonly stairs: ReadonlyMap<string, { product: StairProduct | null; diags: Diagnostic[] }>;
  readonly posts: ReadonlyMap<string, PostSolid>;
  readonly beams: ReadonlyMap<string, BeamSolid>;
  readonly furniture: ReadonlyMap<string, FurnitureSolid>;
  readonly fixtures: ReadonlyMap<string, FixtureSolid>;
  readonly pipes: ReadonlyMap<string, PipeSolid>;
  readonly stacks: ReadonlyMap<string, StackSolid>;
  readonly fittings: ReadonlyMap<string, FittingSolid>;
  readonly lines: ReadonlyMap<string, LineSolid>;
  /** What the pipe networks were resolved from: the next compile keeps the networks while it is the same. */
  readonly plumbingInput: string;
  /** Full dependency signature for the non-local structural solve. */
  readonly structureInput: string;
  /** What the electrical analyses were resolved from, likewise. */
  readonly electricalInput: string;
  readonly placementInput: string;
  /** What the heating analyses and the walk of the runs were resolved from. */
  readonly hvacInput: string;
  readonly routesInput: string;
  /** What the finishes analysis was resolved from. */
  readonly finishesInput: string;
  readonly physicalInput: string;
  readonly memberPolicy: MemberPolicy;
}

/**
 * The keys of the products that differ between two buildings: a product that is not in the other, or is a different value (a product the compile kept is the very same object, and
 * is not looked at; one it made again is compared by value, since making it again may give the same).
 */
function keysChanged(prev: ResolvedBuilding | null, next: ResolvedBuilding): Set<string> {
  const lists = (b: ResolvedBuilding): { id: string; key: string }[][] => [b.walls, b.joins, b.rooms, b.labels, b.floors, b.roofs, b.crowns, b.posts, b.beams, b.furniture, b.stairs, [b.plumbing], [b.structure], [b.physicalStructure], [b.electrical], [b.placement], [b.hvac], [b.routes], [b.finishes]];
  const out = new Set<string>();
  const before = new Map<string, { id: string; key: string }>();
  if (prev) for (const l of lists(prev)) for (const p of l) before.set(p.id, p);
  for (const l of lists(next)) {
    for (const p of l) {
      const was = before.get(p.id);
      before.delete(p.id);
      if (was === p) continue;
      if (!was || !sameCanonical(was, p)) out.add(p.key);
    }
  }
  // what is left of the previous building's products is gone
  for (const p of before.values()) out.add(p.key);
  return out;
}

const byId = <T extends { id: string }>(a: T, b: T): number => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0);

/** The building made of a document. */
export function compile(doc: Doc, options: CompileOptions = {}): ResolvedBuilding {
  return compileFull(doc, options).building;
}

/** The building, and what an incremental compile needs afterwards. */
export function compileFull(doc: Doc, options: CompileOptions = {}): Compiled {
  return run(doc, { ...DEFAULT_POLICY, ...options.policy }, null, null, options.profile, null, undefined, undefined, { ...DEFAULT_MEMBERS, ...options.members });
}

/**
 * The building of `doc`, which is the document `prev` was made of with `patch` applied: only the products the patch makes out of date are built again. The result is the
 * same, byte for byte, as `compile(doc)`; a patch that does not lead from `prev.doc` to `doc` gives a building that is wrong, and nothing here can tell.
 */
export function compileIncremental(prev: Compiled, doc: Doc, patch: Patch, options: Pick<CompileOptions, "profile"> = {}): Compiled {
  const dirty = dirtyKeys(doc, prev.doc, patch);
  // An edit that makes most of the walls out of date (a type made thicker, a floor raised) is cheaper made whole geometrically; aggregate solves still compare their own complete inputs.
  let solids = 0;
  for (const k of dirty) if (k.startsWith("solid/")) solids++;
  if (solids * 2 > Object.keys(doc.walls).length) return run(doc, prev.policy, null, null, options.profile, prev.building, undefined, prev);
  return run(doc, prev.policy, prev, dirty, options.profile, undefined, patch);
}

function run(doc: Doc, policy: Policy, prev: Compiled | null, dirty: ReadonlySet<string> | null, profile?: Record<string, number>, against: ResolvedBuilding | null = prev?.building ?? null, patch?: Patch, reusableSolves?: Compiled, memberPolicy: MemberPolicy = prev?.memberPolicy ?? reusableSolves?.memberPolicy ?? DEFAULT_MEMBERS): Compiled {
  const clock = profile ? () => performance.now() : () => 0;
  const lap = (name: string, since: number): number => {
    const now = clock();
    if (profile) profile[name] = (profile[name] ?? 0) + now - since;
    return now;
  };
  const isDirty = (key: string): boolean => dirty === null || dirty.has(key);
  const rebuilt: string[] = [];
  const elevation = (datum: string): number => doc.datums[datum]?.elevation ?? 0;
  const storeyList = Object.values(doc.storeys).sort((a, b) => elevation(a.floor) - elevation(b.floor) || (a.id < b.id ? -1 : 1));
  const storeys: ResolvedStorey[] = storeyList.map((s) => ({ id: s.id, name: s.name, floor: elevation(s.floor), top: elevation(s.top), slabBottom: elevation(s.floor) - policy.slab }));
  const index = indexWalls(doc);

  // What the patch names, once: the walls whose solid and the corners whose join are out of date.
  const dirtyWalls = new Set<string>();
  const dirtyNodes = new Set<string>();
  if (dirty) for (const k of dirty) (k.startsWith("solid/") ? dirtyWalls : k.startsWith("join/") ? dirtyNodes : null)?.add(k.slice(k.indexOf("/") + 1));

  // Roofs first: the walls under a gable end rise to them.
  let t = clock();
  const roofs = new Map<string, { solid: RoofSolid; diags: Diagnostic[] }>();
  for (const roof of Object.values(doc.roofs).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const storey = doc.storeys[roof.storey];
    if (!storey) continue;
    const old = prev?.roofs.get(roof.id);
    const stale = !old || isDirty(`roof/${roof.id}`) || prev?.roofs.get(roof.id)?.solid.eave !== elevation(storey.top);
    if (!stale) {
      roofs.set(roof.id, old);
      continue;
    }
    const diags: Diagnostic[] = [];
    roofs.set(roof.id, { solid: compileRoof(doc, roof, elevation(storey.top), diags), diags });
    rebuilt.push(`roof/${roof.id}`);
  }
  lap("roofs", t);

  const states = new Map<string, StoreyState>();
  const roomsChanged = new Set<string>();
  for (const s of storeys) {
    let t = clock();
    const heights: StoreyHeights = { id: s.id, floor: s.floor, top: s.top, slabAbove: storeys.some((o) => o.id !== s.id && o.floor === s.top) };
    const before = prev?.storeys.get(s.id);
    // A storey whose heights moved is made again whole: every wall top, every slab is different.
    const same = before && before.heights.floor === heights.floor && before.heights.top === heights.top && before.heights.slabAbove === heights.slabAbove && before.resolved.name === s.name;
    const old = same ? before : undefined;
    // The faces of a storey are found from its corners and its walls (and their types, for the thickness the faces' fingerprint holds). The model announces `faces/<storey>` for more than that
    // (an opening, a space: it is the key of what is found in the faces, rooms and labels included), which is safe and not needed here: an edit that touches none of those leaves the faces as they were.
    const facesDirty = !old || (isDirty(`faces/${s.id}`) && (!patch || patch.some((ch) => ch.c === "nodes" || ch.c === "walls" || ch.c === "wallTypes" || ch.c === "storeys" || ch.c === "datums")));
    const faces = facesDirty ? facesOf(doc, s.id as never) : old.faces;
    if (facesDirty) rebuilt.push(`faces/${s.id}`);
    t = lap("faces", t);
    const loose = looseWalls(doc, s.id, faces.dangling, index.wallsOf.get(s.id) ?? []);
    // A wall that stopped or started bounding a room changes its corners' joins.
    const nodes = new Set(dirtyNodes);
    const walls = new Set(dirtyWalls);
    if (old) {
      for (const id of new Set([...loose, ...old.loose])) {
        if (loose.has(id) === old.loose.has(id)) continue;
        walls.add(id);
        const w = doc.walls[id] ?? undefined;
        if (w) nodes.add(w.a).add(w.b);
        const solid = old.walls.solids.get(id);
        if (solid) nodes.add(solid.nodes[0]).add(solid.nodes[1]);
      }
    }
    const built = compileWalls(doc, index, heights, policy, loose, old?.walls, old ? { walls, nodes } : undefined);
    rebuilt.push(...built.rebuilt);
    t = lap("walls", t);
    const view = viewOf(built.cache);
    // what the roofs add over the walls of the storey: found again every time (a scan of its walls against a few edges), since it follows the roof and the walls both
    const roofsHere = [...roofs.values()].filter((r) => r.solid.storey === s.id).map((r) => r.solid);
    const crowns = roofsHere.some((r) => r.gables.length > 0) ? compileCrowns(doc, s.id, index.wallsOf.get(s.id) ?? [], roofsHere, built.cache) : [];
    const roomsDirty = !old || facesDirty || built.shapeChanged;
    const rooms = roomsDirty ? compileRooms(doc, s, faces.faces, view) : old.rooms;
    if (roomsDirty) roomsChanged.add(s.id);
    t = lap("rooms", t);
    // the names: from the spaces alone, whatever the walls did
    const labelsDirty = !old || isDirty(`labels/${s.id}`);
    const labels = labelsDirty ? labelsOf(doc, s.id) : old.labels;
    if (labelsDirty) rebuilt.push(`labels/${s.id}`);
    const floorDirty = !old || roomsDirty || isDirty(`floor/${s.id}`);
    let plates: FloorPlate[];
    if (floorDirty) {
      plates = compileFloorByBoundary(s, rooms, view) ?? compileFloor(s, rooms, view);
      nameVoids(plates, rooms.rooms.filter((x) => x.part === "upper").map((x) => ({ space: x.space, anchor: doc.spaces[x.space]!.spanAnchor! })));
      rebuilt.push(`floor/${s.id}`);
    } else plates = old.plates;
    lap("floors", t);
    states.set(s.id, { resolved: s, heights, faces, loose, walls: built.cache, crowns, rooms, labels, plates });
  }

  // Stairs.
  const doorsAround = (storey: string, room: ResolvedRoom | undefined): Pt[] => {
    if (!room) return [];
    const xs = room.ring.map((p) => p.x);
    const ys = room.ring.map((p) => p.y);
    const reach = 3000;
    const out: Pt[] = [];
    for (const o of Object.values(doc.openings).sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const w = doc.walls[o.wall];
      if (!w || w.storey !== storey || o.kind !== "door") continue;
      const a = doc.nodes[w.a]!.at;
      const b = doc.nodes[w.b]!.at;
      const len = Math.hypot(b.x - a.x, b.y - a.y);
      const f = (o.from + o.to) / 2 / len;
      const p = { x: Math.round(a.x + (b.x - a.x) * f), y: Math.round(a.y + (b.y - a.y) * f) };
      if (p.x >= Math.min(...xs) - reach && p.x <= Math.max(...xs) + reach && p.y >= Math.min(...ys) - reach && p.y <= Math.max(...ys) + reach) out.push(p);
    }
    return out;
  };
  const stairs = new Map<string, { product: StairProduct | null; diags: Diagnostic[] }>();
  for (const stair of Object.values(doc.stairs).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const lo = doc.spaces[stair.lowerSpace];
    const up = doc.spaces[stair.upperSpace];
    if (!lo || !up) continue;
    const old = prev?.stairs.get(stair.id);
    const stale = !old || isDirty(`stairwell/${stair.id}`) || roomsChanged.has(lo.storey) || roomsChanged.has(up.storey);
    if (!stale) {
      stairs.set(stair.id, old);
      continue;
    }
    const lowerRoom = states.get(lo.storey)?.rooms.rooms.find((r) => r.space === lo.id && r.part === "own");
    const upperRoom = states.get(up.storey)?.rooms.rooms.find((r) => r.space === up.id && r.part === "own");
    const input: StairInput = {
      id: stair.id,
      lowerStorey: lo.storey,
      upperStorey: up.storey,
      lower: elevation(stair.lower),
      upper: elevation(stair.upper),
      lowerRoom,
      upperRoom,
      lowerDoors: doorsAround(lo.storey, lowerRoom),
      upperDoors: doorsAround(up.storey, upperRoom),
      source: [`stairs/${stair.id}`, `spaces/${lo.id}`, `spaces/${up.id}`],
    };
    const diags: Diagnostic[] = [];
    stairs.set(stair.id, { product: planStair(input, policy, diags), diags });
    rebuilt.push(`stairwell/${stair.id}`);
  }
  t = lap("stairs", t);

  // Posts and beams: each made again when its key is announced (the model's map reaches a beam through what it rests on, and a rebuilt wall solid reaches the beams on it).
  const posts = new Map<string, PostSolid>();
  for (const post of Object.values(doc.posts).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const old = prev?.posts.get(post.id);
    if (old && !isDirty(`post/${post.id}`)) {
      posts.set(post.id, old);
      continue;
    }
    const made = compilePost(doc, post);
    if (made) posts.set(post.id, made);
    rebuilt.push(`post/${post.id}`);
  }
  const beams = new Map<string, BeamSolid>();
  for (const beam of Object.values(doc.beams).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const old = prev?.beams.get(beam.id);
    if (old && !isDirty(`beam/${beam.id}`)) {
      beams.set(beam.id, old);
      continue;
    }
    const made = compileBeam(doc, beam, VALIDITY.bearingSlack);
    if (made) beams.set(beam.id, made);
    rebuilt.push(`beam/${beam.id}`);
  }
  lap("members", t);

  // Furniture: made again when its key is announced. Fixtures: the model announces no key of a fixture's own (only the pipes that run to it), so they are made again every time, which costs one
  // small rectangle each, and the one that comes out the same is kept as it was. They are in the building but not among its keyed products (`productsOf`, `changed`): no key says what a fixture
  // changed, and the model's own proof (every changed key is announced) would fail on one that did.
  const furniture = new Map<string, FurnitureSolid>();
  for (const f of Object.values(doc.furnishings).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const old = prev?.furniture.get(f.id);
    if (old && !isDirty(`furniture/${f.id}`)) {
      furniture.set(f.id, old);
      continue;
    }
    const made = compileFurniture(doc, f);
    if (made) furniture.set(f.id, made);
    rebuilt.push(`furniture/${f.id}`);
  }
  const fixtures = new Map<string, FixtureSolid>();
  for (const f of Object.values(doc.fixtures).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const made = compileFixture(doc, f);
    if (!made) continue;
    const old = prev?.fixtures.get(f.id);
    if (old && sameCanonical(old, made)) fixtures.set(f.id, old);
    else {
      fixtures.set(f.id, made);
      rebuilt.push(`fixture/${f.id}`);
    }
  }

  // Pipes and stacks, as the fixtures are: made again every compile (a path and a circle each), and the one that comes out the same is kept as it was.
  const pipes = new Map<string, PipeSolid>();
  for (const r of Object.values(doc.runs).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const made = compilePipe(doc, r);
    if (!made) continue;
    const old = prev?.pipes.get(r.id);
    pipes.set(r.id, old && sameCanonical(old, made) ? old : made);
  }
  const stacks = new Map<string, StackSolid>();
  for (const s of Object.values(doc.stacks).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const made = compileStack(doc, s);
    if (!made) continue;
    const old = prev?.stacks.get(s.id);
    stacks.set(s.id, old && sameCanonical(old, made) ? old : made);
  }

  // Fittings and lines (electrical and heating), the same way.
  const fittings = new Map<string, FittingSolid>();
  for (const f of Object.values(doc.fittings).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const made = compileFitting(doc, f);
    if (!made) continue;
    const old = prev?.fittings.get(f.id);
    fittings.set(f.id, old && sameCanonical(old, made) ? old : made);
  }
  const lines = new Map<string, LineSolid>();
  for (const l of Object.values(doc.lines).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const made = compileLine(doc, l);
    if (!made) continue;
    const old = prev?.lines.get(l.id);
    lines.set(l.id, old && sameCanonical(old, made) ? old : made);
  }

  // The building: every product of every storey in id order, the stairs' holes cut in the plates above them.
  const diagnostics: Diagnostic[] = [];
  const names: Record<string, string> = {};
  for (const n of Object.values(doc.names).sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) names[n.id] = n.name;
  // what the next compile reuses stays as each member was made; the building has the posts and beams settled together
  const seated = seatMembers([...posts.values()], [...beams.values()]);
  const building: ResolvedBuilding = { format: "hearth.resolved", version: 1, name: doc.name, policy: { ...policy }, storeys, walls: [], joins: [], rooms: [], labels: [], floors: [], roofs: [], crowns: [], posts: seated.posts, beams: seated.beams, furniture: [...furniture.values()], fixtures: [...fixtures.values()], pipes: [...pipes.values()], stacks: [...stacks.values()], fittings: [...fittings.values()], lines: [...lines.values()], stairs: [], bearing: [], outside: [], house: doc.house.house ?? { id: "house" }, names, plumbing: emptyPlumbing(), structure: emptyStructure(), physicalStructure: emptyPhysicalStructure(), electrical: emptyElectrical(), placement: emptyPlacements(), hvac: emptyHvac(), routes: emptyRoutes(), finishes: emptyFinishes(), diagnostics };
  const plates = new Map<string, FloorPlate[]>();
  for (const [id, st] of states) {
    building.walls.push(...st.walls.solids.values());
    building.joins.push(...st.walls.caps.values());
    building.rooms.push(...st.rooms.rooms);
    building.labels.push(...st.labels);
    building.crowns.push(...st.crowns);
    plates.set(id, st.plates.map((p) => ({ ...p, holes: [...p.holes], openings: [...p.openings] })));
    for (const d of st.walls.diags.values()) diagnostics.push(...d);
  }
  for (const r of roofs.values()) {
    building.roofs.push(r.solid);
    diagnostics.push(...r.diags);
  }
  for (const [id, st] of stairs) {
    diagnostics.push(...st.diags);
    const product = st.product;
    if (!product) continue;
    building.stairs.push(product);
    if (product.well) {
      // The well is a hole of the plate it opens in; a well that is not inside one is left out and said.
      const well = area2(product.well) > 0 ? [...product.well].reverse() : product.well;
      const plate = plates.get(product.upperStorey)?.find((p) => wellInside(product.well!, p.outer, p.holes));
      if (plate) {
        plate.holes.push(well);
        plate.openings.push({ kind: "stairwell", source: `stairs/${id}`, ring: well });
      } else diagnostics.push({ code: "stairwell.outside-floor", at: `stairs/${id}`, detail: "the hole for the flights is not inside the floor above" });
    }
  }
  for (const list of plates.values()) {
    for (const p of list) {
      p.holes.sort((a, b) => a[0]!.x - b[0]!.x || a[0]!.y - b[0]!.y);
      p.openings.sort((a, b) => (a.source < b.source ? -1 : 1));
      building.floors.push(p);
    }
  }
  // A roof over an upper storey never raises the walls of the storey below into that storey: where a floor stands over a wall (the storey above has a plate there), the wall's gable and its corners' crowns
  // are zero. (A porch roof drawn over a whole house springs from the ground storey's plate and would otherwise run up through the upper storey, under its walls.)
  const storeyAbove = new Map(storeys.map((s) => [s.id, storeys.find((o) => o.floor === s.top)?.id] as const));
  const centre = (ring: Ring): Pt => ({ x: ring.reduce((n, p) => n + p.x, 0) / ring.length, y: ring.reduce((n, p) => n + p.y, 0) / ring.length });
  building.crowns = building.crowns.filter((c) => {
    const up = storeyAbove.get(c.storey);
    if (!up || c.ring.length === 0) return true;
    const at = centre(c.ring);
    return !(plates.get(up) ?? []).some((p) => locateIn(at, p.outer, p.holes) !== "outside");
  });
  building.walls.sort(byId);
  building.joins.sort(byId);
  building.rooms.sort(byId);
  building.labels.sort(byId);
  building.floors.sort(byId);
  building.roofs.sort(byId);
  building.crowns.sort(byId);
  building.posts.sort(byId);
  building.beams.sort(byId);
  building.furniture.sort(byId);
  building.fixtures.sort(byId);
  building.pipes.sort(byId);
  building.stacks.sort(byId);
  building.fittings.sort(byId);
  building.lines.sort(byId);
  // The outside is what the resolved faces say; the structural solve below determines bearing.
  const outside = new Set<string>();
  const skyStoreys = new Set(Object.values(doc.spaces).filter((s) => s.intent === "open-to-sky").map((s) => s.storey as string));
  for (const [id, st] of states) {
    for (const w of st.faces.exterior) outside.add(w);
    // a wall that looks at a space open to the sky (a courtyard) is a wall of the outside too: the roof and the floor edges end on it. Only a storey with such a space is looked at: finding the
    // space of a face costs a scan of the storey's spaces, which a house with no courtyard need not pay on every compile.
    if (skyStoreys.has(id)) for (const f of st.faces.faces) if (spaceOfFace(doc, f)?.space.intent === "open-to-sky") for (const w of f.walls) outside.add(w);
  }
  building.outside = [...outside].sort();
  building.stairs.sort(byId);
  // A full geometry fallback can still keep aggregate solves whose complete inputs are unchanged.
  const cached = prev ?? reusableSolves;
  // The pipe networks are one solve over every fixture, pipe and stack and the shell round them: made again only when what they read changed.
  const plumbingInput = canonicalText([building.storeys.map(({ id, floor, top }) => ({ id, floor, top })), building.fixtures, building.pipes, building.stacks, building.walls.map(({ storey, pieces }) => ({ storey, pieces })), building.rooms, building.labels.map(({ space, intent }) => ({ space, intent }))]);
  if (cached?.plumbingInput === plumbingInput) building.plumbing = cached.building.plumbing;
  else {
    building.plumbing = resolvePlumbing(building);
    if (cached && sameCanonical(cached.building.plumbing, building.plumbing)) building.plumbing = cached.building.plumbing;
    rebuilt.push("plumbing/building");
  }
  const structureInput = canonicalText([building.storeys.map(({ id, floor, top, slabBottom }) => ({ id, floor, top, slabBottom })), building.walls, building.rooms, building.floors, building.roofs, building.beams, building.posts, building.labels.map(({ space, storey, use, intent }) => ({ space, storey, use, intent })), building.outside]);
  if (cached?.structureInput === structureInput) building.structure = cached.building.structure;
  else {
    building.structure = resolveStructure(building);
    if (cached && sameCanonical(cached.building.structure, building.structure)) building.structure = cached.building.structure;
    rebuilt.push("structure/building");
  }
  building.bearing = building.structure.bearing.map((v) => v.wall).sort();
  // The physical member solve uses the same shell, plus the footing and section policy.
  const physicalInput = structureInput + "\n" + canonicalText([building.house.site?.soil ?? null, building.house.climate ?? null, memberPolicy]);
  if (cached?.physicalInput === physicalInput) building.physicalStructure = cached.building.physicalStructure;
  else {
    building.physicalStructure = resolvePhysicalStructure(building, memberPolicy);
    if (cached && sameCanonical(cached.building.physicalStructure, building.physicalStructure)) building.physicalStructure = cached.building.physicalStructure;
    rebuilt.push("members/building");
  }
  // Only the graph and face attachment affect trade geometry. Names and finishes cannot make a placement or circuit solve stale.
  const tradeGeometryInput = canonicalText([
    doc.nodes,
    Object.values(doc.walls).map(({ id, storey, a, b, type, role, height }) => ({ id, storey, a, b, type, role, height })),
    Object.values(doc.wallTypes).map(({ id, thickness }) => ({ id, thickness })),
    Object.values(doc.spaces).map(({ id, storey, anchor, span, spanAnchor }) => ({ id, storey, anchor, span, spanAnchor })),
    doc.openings,
  ]);
  const placementInput = canonicalText([tradeGeometryInput, building.storeys, building.fittings, building.walls, building.rooms, building.labels.map(({ space, use, intent }) => ({ space, use, intent })), building.floors, building.outside, Object.values(doc.fittings).map(f => [f.id, f.host ?? null])]);
  if (cached?.placementInput === placementInput) building.placement = cached.building.placement;
  else {
    building.placement = resolvePlacements(building, doc);
    if (cached && sameCanonical(cached.building.placement, building.placement)) building.placement = cached.building.placement;
    rebuilt.push("placements/building");
  }
  // The electrical analyses read the fittings and cables, the circuits, the walls and spaces they hang on, and the hint a fitting names its wall by.
  const electricalInput = canonicalText([tradeGeometryInput, building.placement, building.storeys.map(({ id, floor, top }) => ({ id, floor, top })), building.fittings, building.lines.filter((l) => l.system === "electrical"), building.walls.map(({ wall, storey, axis, thickness, role, z0, z1, openings }) => ({ wall, storey, axis, thickness, role, z0, z1, openings: openings.map(({ id, kind, a, b, sill, head }) => ({ id, kind, a, b, sill, head })) })), building.rooms, building.labels.map(({ space, use, intent }) => ({ space, use, intent })), building.outside, Object.values(doc.circuits), Object.values(doc.fittings).map((f) => [f.id, f.host ?? null])]);
  if (cached?.electricalInput === electricalInput) building.electrical = cached.building.electrical;
  else {
    building.electrical = resolveElectrical(building, doc);
    if (cached && sameCanonical(cached.building.electrical, building.electrical)) building.electrical = cached.building.electrical;
    rebuilt.push("electrical/building");
  }
  // The heating analyses read the heating fittings and ducts, the zones, the spaces and the walls and windows round them, and the envelope of the house; a name is not among them.
  const shell = [tradeGeometryInput, building.storeys.map(({ id, floor, top }) => ({ id, floor, top })), building.walls.map(({ wall, storey, axis, thickness, role, z0, z1, openings }) => ({ wall, storey, axis, thickness, role, z0, z1, openings: openings.map(({ id, kind, a, b, sill, head }) => ({ id, kind, a, b, sill, head })) })), building.rooms, building.labels.map(({ space, use, intent }) => ({ space, use, intent })), building.outside];
  const hvacInput = canonicalText([shell, building.house, building.roofs.map((r) => r.form), building.fittings.filter((f) => f.system === "hvac"), building.lines.filter((l) => l.system === "hvac"), Object.values(doc.zones), Object.values(doc.spaces).map((s) => [s.id, s.storey])]);
  if (cached?.hvacInput === hvacInput) building.hvac = cached.building.hvac;
  else {
    building.hvac = resolveHvac(building, doc);
    if (cached && sameCanonical(cached.building.hvac, building.hvac)) building.hvac = cached.building.hvac;
    rebuilt.push("hvac/building");
  }
  // The walk of every run reads the runs, the walls, spaces and structure of its storey and what the climate is; the devices a cable feeds are its terminals.
  const routesInput = canonicalText([shell, building.house.climate ?? null, building.posts, building.beams, building.lines, building.pipes, building.fixtures.map((f) => [f.fixture, f.storey, f.at]), building.stacks.map((k) => [k.stack, k.storeys, k.at]), building.placement, building.fittings.filter((f) => f.system === "electrical" && f.kind !== "panel").map((f) => [f.fitting, f.storey, f.circuit])]);
  if (cached?.routesInput === routesInput) building.routes = cached.building.routes;
  else {
    building.routes = resolveRoutes(building, doc);
    if (cached && sameCanonical(cached.building.routes, building.routes)) building.routes = cached.building.routes;
    rebuilt.push("routes/building");
  }
  // The finishes analysis reads the finishes people chose (on walls, spaces, openings, roofs, fixtures and furniture), the walls and spaces they cover, the showers and the kitchen splash zones beside them, the
  // roofs' shape (a covering follows it and the climate) and the outside skin of the house.
  const finishesInput = canonicalText([shell, building.house.envelope ?? null, building.house.climate ?? null, building.roofs.map((r) => [r.roof, r.form, r.pitch]), building.fixtures.filter((f) => f.kind === "shower" || f.kind === "bathtub" || f.kind === "kitchen-sink").map((f) => [f.kind, f.storey, f.at]), building.furniture.filter((f) => f.kind === "base-cabinet" || f.kind === "range").map((f) => [f.kind, f.storey, f.at]), Object.values(doc.walls).map((w) => [w.id, w.finishes ?? null]), Object.values(doc.spaces).map((x) => [x.id, x.finishes ?? null]), Object.values(doc.openings).map((o) => [o.id, o.kind, o.finishes ?? null]), Object.values(doc.roofs).map((r) => [r.id, r.finishes ?? null]), Object.values(doc.fixtures).map((f) => [f.id, f.finishes ?? null]), Object.values(doc.furnishings).map((f) => [f.id, f.finishes ?? null])]);
  if (cached?.finishesInput === finishesInput) building.finishes = cached.building.finishes;
  else {
    building.finishes = resolveFinishes(building, doc);
    if (cached && sameCanonical(cached.building.finishes, building.finishes)) building.finishes = cached.building.finishes;
    rebuilt.push("finishes/building");
  }
  diagnostics.sort((a, b) => (a.code < b.code ? -1 : a.code > b.code ? 1 : a.at < b.at ? -1 : a.at > b.at ? 1 : a.detail < b.detail ? -1 : 1));
  lap("assemble", t);
  return { doc, policy, building, rebuilt, changed: keysChanged(against, building), storeys: states, roofs, stairs, posts, beams, furniture, fixtures, pipes, stacks, fittings, lines, plumbingInput, structureInput, electricalInput, placementInput, hvacInput, routesInput, finishesInput, physicalInput, memberPolicy };
}
