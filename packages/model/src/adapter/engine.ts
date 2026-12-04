/**
 * Derive today's engine shape (`HouseModel`: a bag of elements) from the new model. Everything that reads a house today
 * keeps working on it, and none of it can drift from the walls, because it is rebuilt from them every time.
 *
 * This file and its siblings are the ONLY place the model package imports the engine. A test and a lint rule keep it so.
 *
 * What the old shape cannot say, and what is lost going through it (the loss report of the full step 4 starts here):
 *  - `soft` boundaries have no element; they are omitted.
 *  - half-height walls and counters become walls of that height (the engine has no non-dividing wall).
 *  - a stair assembly becomes one `stair` room per storey, as today.
 *  - one stack becomes one stack element per storey it crosses, as today.
 *  - a room with holes (a ring of rooms round a courtyard, a gallery round a void) is one polygon with a bridge cut to each hole and back
 *    ("keyhole"): the area, the fill and the point test of today's shape read it as a room with a hole, and nothing else does.
 *  - a void is one room, on its own storey; the storey above has no room there, so no floor. Today's shape has no ceiling height, so
 *    the room is not twice as tall; and the guards round the void are low walls.
 *  - a roof with holes (open to the sky over a courtyard) is a keyhole polygon too, and a roof in separate pieces is one element each.
 *  - posts and beams (v1.4) come across whole; what a beam rests on has no home in today's shape (it finds its supports by geometry), and a post that carries the next storey is one post
 *    as high as it is (today's posts are per level). A wall is load bearing when it is outside, or when a beam rests on it or a wall of the storey above stands on it: derived each time, stored nowhere.
 *  - furniture and finishes (v1.5) come across whole: a finish is one element per surface per host (a wall of several pieces has one on each), on the room of a space, the wall, opening, roof,
 *    fixture or piece it finishes; a finish on a thing that is not an element here (a soft line, a fixture of a kind the catalogue lacks) has nothing to finish and is omitted.
 *  - services, the rest (v1.6): electrical devices, panels, circuits and wire runs, HVAC equipment, registers, thermostats, ducts and zones come across whole; the wall a thing hangs on, its distance along it,
 *    its side and the room it serves are found from the walls and the faces each time (`services.ts`). The house record (site, envelope, climate, units, location) is the derived settings.
 *  - roof intent is used (the roof follows the spaces); the intent itself, space lineage, datums and wall layers have no home and are dropped.
 */
import { rememberShapeDocument } from "@hearth/engine/src/core/building-source";
import type { Point2 } from "@hearth/engine/src/core/geometry/points";
import type { RoomType } from "@hearth/engine/src/core/model/defaults";
import type { BeamElement, DoorElement, HouseElement, PostElement, RoofElement, RoomElement, WallElement, WindowElement } from "@hearth/engine/src/core/model/elements";
import { DEFAULT_HOUSE_SETTINGS } from "@hearth/engine/src/core/model/settings";
import type { HouseModel, Level } from "@hearth/engine/src/core/model/types";
import type { FinishElement } from "@hearth/engine/src/systems/finishes/types";
import type { FurnishingElement } from "@hearth/engine/src/systems/furnishings/elements";
import { OPEN_TO_SKY_TAG } from "@hearth/engine/src/systems/services/open-air";
import type { PlumbingFixtureElement, PlumbingRunElement, PlumbingStackElement } from "@hearth/engine/src/systems/plumbing/elements";
import { PIPE_MATERIALS, RUN_TYPES, type FixtureType, type PipeMaterial } from "@hearth/engine/src/systems/plumbing/types";
import { specFor } from "@hearth/engine/src/systems/plumbing/catalog";
import { portOf, runsLeftOut, specOf } from "../catalogue";
import { runPath, runStorey, slopePercent } from "../pipes";
import { roofPlates, spaceOfFace } from "../derive";
import { facesOf, inFace, netHoles, netOutline, type Face } from "../faces";
import { dist, properCross, type P } from "../geometry";
import type { Doc, Named, Run, RunEnd, Space, Storey } from "../schema/shapes";
import { bearingWalls, outsideWalls } from "../structure";
import { deriveServices, deriveSettings } from "./services";
import { alongRun, wallRuns } from "../runs";

const mm = (tenths: number): number => tenths / 10;
const pt = (p: P): Point2 => ({ x: mm(p.x), y: mm(p.y) });

export const ROOM_TYPE: Record<Space["use"], RoomType> = {
  unassigned: "other",
  living: "living",
  dining: "dining",
  kitchen: "kitchen",
  bedroom: "bedroom",
  bathroom: "bathroom",
  powder: "powder",
  laundry: "laundry",
  study: "study",
  hall: "hall",
  stair: "stair",
  closet: "closet",
  garage: "garage",
  elevator: "elevator",
  pantry: "pantry",
  outdoor: "other",
  other: "other",
};

export interface DeriveOptions {
  /** Fixed timestamps keep two derivations byte for byte equal. */
  stamp: string;
  id?: string;
}

export function floorOf(doc: Doc, s: Storey): number {
  return doc.datums[s.floor]!.elevation;
}

export function storeysByElevation(doc: Doc): Storey[] {
  return Object.values(doc.storeys).sort((a, b) => floorOf(doc, a) - floorOf(doc, b) || (a.id < b.id ? -1 : 1));
}

/** The storeys a stack crosses: those whose floor lies between its two datums (the stack is one element of the shape on each). The one rule, for the shape and for whoever asks which elements a stack is. */
export function stackStoreys(doc: Doc, stack: { from: string; to: string }): Storey[] {
  const lo = doc.datums[stack.from]?.elevation, hi = doc.datums[stack.to]?.elevation;
  if (lo === undefined || hi === undefined) return [];
  return storeysByElevation(doc).filter((s) => floorOf(doc, s) >= lo && floorOf(doc, s) < hi);
}

/** The face holding a space, on the doc as it is now. */
export function faceOfSpace(doc: Doc, s: Space): Face | undefined {
  return facesOf(doc, s.storey).faces.find((f) => inFace(f, s.anchor));
}

export function toEngine(doc: Doc, options: DeriveOptions): HouseModel {
  const storeys = storeysByElevation(doc);
  const levels: Level[] = storeys.map((s, order) => ({
    id: s.id,
    name: s.name,
    elevationMm: mm(floorOf(doc, s)),
    heightMm: mm(doc.datums[s.top]!.elevation - floorOf(doc, s)),
    order,
  }));
  const elements: HouseElement[] = [];
  // what carries a load follows the load down from the outside walls, so the outside is told (every storey's)
  const carrying = bearingWalls(doc, outsideWalls(doc));
  // A wall, to today's shape, is a whole wall: the pieces the model cut at its T-junctions are one run (runs.ts). The run keeps the id of its first piece.
  const runs = wallRuns(doc);

  for (const s of storeys) {
    const height = mm(doc.datums[s.top]!.elevation - floorOf(doc, s));
    const sf = facesOf(doc, s.id);
    // A wall is exterior when nothing is enclosed on one side, or when a space open to the sky is.
    const outdoors = new Set<string>(sf.exterior);
    for (const f of sf.faces) if (spaceOfFace(doc, f)?.space.intent === "open-to-sky") for (const w of f.walls) outdoors.add(w);
    for (const run of [...runs.runs.values()].filter((x) => x.storey === s.id).sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const w = doc.walls[run.id]!;
      const exterior = run.pieces.some((p) => outdoors.has(p.id));
      const wall: WallElement = {
        id: run.id,
        kind: "wall",
        systemId: "architecture",
        levelId: s.id,
        a: pt(doc.nodes[run.a]!.at),
        b: pt(doc.nodes[run.b]!.at),
        thicknessMm: mm(doc.wallTypes[w.type]!.thickness),
        heightMm: w.role.kind === "half" || w.role.kind === "counter" || w.role.kind === "guard" ? mm(w.role.height) : w.height !== undefined ? mm(w.height) : height,
        // Not stored: the outside walls, the walls beams rest on, the walls with a wall above them.
        isLoadBearing: exterior || run.pieces.some((p) => carrying.has(p.id)),
        wallRole: exterior ? "external" : w.role.kind === "wall" ? "internal" : "partition",
      };
      elements.push(wall);
    }
    for (const o of Object.values(doc.openings).filter((x) => doc.walls[x.wall]!.storey === s.id).sort((a, b) => (a.id < b.id ? -1 : 1))) {
      // On the run its wall belongs to: measured from the run's start, and turned about if the piece it stands in is drawn the other way round.
      const run = runs.of.get(o.wall as never)!;
      const piece = run.pieces.find((p) => p.id === o.wall)!;
      const start = piece.reversed ? alongRun(run, o.wall as never, o.to) : alongRun(run, o.wall as never, o.from);
      const base = { id: o.id, systemId: "architecture" as const, levelId: s.id, hostId: run.id, wallId: run.id, offsetMm: mm(start), widthMm: mm(o.to - o.from) };
      // (v1.9) the header over it, as today's shape holds it
      const lintel = o.lintel ? { lintel: { material: o.lintel.material, depthMm: mm(o.lintel.depth), bearingMm: mm(o.lintel.bearing) } } : {};
      if (o.kind === "door") {
        const door: DoorElement = { ...base, kind: "door", heightMm: mm(o.head - o.sill), swing: piece.reversed ? (o.swing === "left" ? "right" : "left") : o.swing, doorType: o.style === "double" ? "double" : o.style === "sliding" ? "sliding" : o.style === "opening" ? "opening" : "single", ...lintel };
        elements.push(door);
      } else {
        const window: WindowElement = { ...base, kind: "window", heightMm: mm(o.head - o.sill), sillHeightMm: mm(o.sill), ...lintel };
        elements.push(window);
      }
    }
    for (const sp of Object.values(doc.spaces).filter((x) => x.storey === s.id).sort((a, b) => (a.id < b.id ? -1 : 1))) {
      const face = faceOfSpace(doc, sp);
      if (!face) continue;
      const net = netOutline(doc, face) ?? face.outline;
      const netInner = netHoles(doc, face) ?? face.holes.map((h) => h.outline);
      const room: RoomElement = { id: sp.id, kind: "room", systemId: "architecture", levelId: s.id, name: sp.name || undefined, polygon: keyhole(net, netInner).map(pt), roomType: ROOM_TYPE[sp.use], ...(sp.dressing ? { dressing: sp.dressing } : {}), ...(sp.intent === "open-to-sky" ? { tags: [OPEN_TO_SKY_TAG] } : {}) };
      elements.push(room);
    }
  }

  // Structure: posts and beams.
  for (const p of Object.values(doc.posts).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const own = doc.storeys[p.storey]!;
    const post: PostElement = { id: p.id, kind: "post", systemId: "structure", levelId: p.storey, position: pt(p.at), sizeMm: mm(p.size), heightMm: mm(doc.datums[p.to]!.elevation - floorOf(doc, own)), material: p.material };
    elements.push(post);
  }
  for (const b of Object.values(doc.beams).sort((a, c) => (a.id < c.id ? -1 : 1))) {
    const beam: BeamElement = { id: b.id, kind: "beam", systemId: "structure", levelId: b.storey, a: pt(b.a), b: pt(b.b), widthMm: mm(b.width), depthMm: mm(b.depth), material: b.material };
    elements.push(beam);
  }

  // A roof follows the spaces of its storey: it covers the covered ones, leaves out the ones open to the sky, and hangs over by the overhang.
  for (const r of Object.values(doc.roofs).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    roofPlates(doc, r).forEach((plate, i) => {
      const roof: RoofElement = {
        id: i === 0 ? r.id : `${r.id}~${i + 1}`,
        kind: "roof",
        systemId: "architecture",
        levelId: r.storey,
        name: "Roof",
        polygon: keyhole(plate.outer, plate.holes).map(pt),
        pitchDeg: (Math.atan(r.pitch / 1000) * 180) / Math.PI,
        roofType: r.form,
      };
      elements.push(roof);
    });
  }

  // Fixtures, the stack (one element per storey it crosses) and the pipes.
  for (const f of Object.values(doc.fixtures).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    // A kind the catalogue does not have is stored and reported (`unknownCatalogueIds`), and has nothing to draw or measure in today's shape.
    const known = specOf(f.kind);
    if (!known) continue;
    const spec = specFor(f.kind as FixtureType);
    const demand = known.demand;
    const fixture: PlumbingFixtureElement = {
      id: f.id,
      kind: "plumbing.fixture",
      systemId: "plumbing",
      levelId: f.storey,
      fixtureType: f.kind as FixtureType,
      position: pt(f.at),
      rotation: f.rotation,
      // Demand is the catalogue's, in both shapes; there is nothing here for an author to type.
      dfu: demand.drainageFixtureUnits,
      sfu: demand.supplyFixtureUnits,
      hot: demand.hot,
      cold: demand.cold,
      heightMm: spec.heightMm,
      elevationMm: f.elevation !== undefined ? mm(f.elevation) : spec.elevationMm,
      // what a heater burns and how its flue leaves (v1.7)
      ...(f.traits?.["fuel"] ? { fuel: f.traits["fuel"] as PlumbingFixtureElement["fuel"] } : {}),
      ...(f.traits?.["venting"] ? { venting: f.traits["venting"] as PlumbingFixtureElement["venting"] } : {}),
    };
    elements.push(fixture);
  }
  for (const k of Object.values(doc.stacks).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const hi = doc.datums[k.to]!.elevation;
    const crossed = stackStoreys(doc, k);
    for (const s of crossed) {
      const stack: PlumbingStackElement = {
        id: `${k.id}@${s.id}`,
        kind: "plumbing.stack",
        systemId: "plumbing",
        levelId: s.id,
        position: pt(k.at),
        diameterMm: mm(k.diameter),
        servesLevelIds: crossed.map((c) => c.id),
        // The legacy element represents only this storey's segment.
        heightMm: mm(Math.min(hi, doc.datums[s.top]!.elevation) - floorOf(doc, s)),
      };
      elements.push(stack);
    }
  }
  const leftOut = new Set(runsLeftOut(doc).map((x) => x.at.slice("runs/".length)));
  for (const r of Object.values(doc.runs).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    // A pipe of a system today's shape knows (drain, vent, supply-hot, supply-cold) has a shape; another system's is stored and not drawn. A pipe whose fixture the catalogue lacks has no ports to be at.
    if (!(RUN_TYPES as readonly string[]).includes(r.system)) continue;
    // A pipe with an end on a fixture the shape does not have is not drawn (`runsLeftOut` lists it): the shape would join that end to whatever fixture stands near the point.
    if (leftOut.has(r.id)) continue;
    const el = runToEngine(doc, r);
    if (el) elements.push(el);
  }

  // Furniture (v1.5): the pieces a person or the AI placed. What a decorating layer adds for the look of a room is not here.
  for (const f of Object.values(doc.furnishings).sort((a, b) => (a.id < b.id ? -1 : 1))) {
    const piece: FurnishingElement = {
      id: f.id,
      kind: "furnishings.object",
      systemId: "furnishings",
      levelId: f.storey,
      objectType: f.kind as FurnishingElement["objectType"],
      position: pt(f.at),
      rotation: f.rotation,
      widthMm: mm(f.width),
      depthMm: mm(f.depth),
      heightMm: mm(f.height),
      elevationMm: mm(f.elevation),
      ...(f.openStorage ? { tags: ["open-storage"] } : {}),
    };
    elements.push(piece);
  }

  // Services, the rest (v1.6): electrical and HVAC, and the circuits, runs and zones that join them.
  elements.push(...deriveServices(doc));

  // Finishes (v1.5): one element per surface of a thing that was made an element above (a wall that is a soft line, a fixture the catalogue does not have, have none to finish).
  const present = new Set(elements.map((e) => e.id));
  const finish = (host: string, level: string, surface: string, f: { material: string; color?: string; upTo?: number; rotation?: number }): void => {
    if (!present.has(host)) return;
    const el: FinishElement = {
      id: `fin.${host}.${surface}`,
      kind: "finishes.finish",
      systemId: "finishes",
      levelId: level,
      hostId: host,
      surface: surface as FinishElement["surface"],
      materialId: f.material as FinishElement["materialId"],
      ...(f.color ? { color: f.color } : {}),
      ...(f.upTo !== undefined ? { upToMm: mm(f.upTo) } : {}),
      ...(f.rotation !== undefined ? { rotationDeg: f.rotation } : {}),
    };
    elements.push(el);
  };
  const surfaces = (finishes: Record<string, { material: string; color?: string; upTo?: number; rotation?: number } | undefined> | undefined) =>
    Object.entries(finishes ?? {}).filter((e): e is [string, { material: string; color?: string; upTo?: number; rotation?: number }] => !!e[1]).sort(([a], [b]) => (a < b ? -1 : 1));
  for (const sp of Object.values(doc.spaces)) for (const [k, f] of surfaces(sp.finishes)) finish(sp.id, sp.storey, k, f);
  // A wall's finishes are the run's: each surface the first piece that has it says (pieces of one run are finished alike: runs.ts joins only walls with the same finishes), and a piece drawn the other way round has its faces swapped.
  for (const run of [...runs.runs.values()].sort((x, y) => (x.id < y.id ? -1 : 1))) {
    const w = doc.walls[run.id]!;
    for (const [k, f] of surfaces(w.finishes)) finish(run.id, w.storey, k, f);
  }
  for (const o of Object.values(doc.openings)) for (const [k, f] of surfaces(o.finishes)) finish(o.id, doc.walls[o.wall]!.storey, k, f);
  for (const r of Object.values(doc.roofs)) for (const [k, f] of surfaces(r.finishes)) finish(r.id, r.storey, k, f);
  for (const x of Object.values(doc.fixtures)) for (const [k, f] of surfaces(x.finishes)) finish(x.id, x.storey, k, f);
  for (const x of Object.values(doc.furnishings)) for (const [k, f] of surfaces(x.finishes)) finish(x.id, x.storey, k, f);

  // The names the model keeps of things that have none of their own (v1.10): put back on the element each belongs to.
  if (Object.keys(doc.names).length > 0) {
    const named = (c: NamedCollection, id: string): string | undefined => doc.names[`${c}.${id}`]?.name;
    for (const e of elements as { id: string; kind: string; name?: string }[]) {
      const name = nameOfElement(e, named, runs);
      if (name !== undefined) e.name = name;
    }
  }

  const shape: HouseModel = {
    schemaVersion: 1,
    id: options.id ?? "slice_house",
    name: doc.name,
    levels,
    elements: Object.fromEntries(elements.map((e) => [e.id, e])),
    settings: deriveSettings(doc, { ...DEFAULT_HOUSE_SETTINGS, units: "metric", currency: "CAD", climate: "cold", location: { country: "CA", region: "AB", city: "Calgary" } } as HouseModel["settings"] & object),
    createdAt: options.stamp,
    updatedAt: options.stamp,
  };
  // whatever reads the building of this house compiles the document it came from, not an import of the shape (see core/building-source.ts)
  rememberShapeDocument(shape, doc);
  return shape;
}

export { portPlace, runPath, runLength, slopePercent } from "../pipes";

type NamedCollection = Named;

/**
 * The name of a thing of today's shape, from the names of the model: a wall is a run, which is as named as its first named piece; a stack is one element for each storey it crosses, named for the
 * stack. Everything else is the thing of the same id.
 */
function nameOfElement(e: { id: string; kind: string }, named: (c: NamedCollection, id: string) => string | undefined, runs: ReturnType<typeof wallRuns>): string | undefined {
  switch (e.kind) {
    case "wall": {
      const run = runs.runs.get(e.id as never);
      for (const p of run?.pieces ?? []) {
        const n = named("walls", p.id);
        if (n !== undefined) return n;
      }
      return named("walls", e.id);
    }
    case "door":
    case "window":
      return named("openings", e.id);
    case "plumbing.fixture":
      return named("fixtures", e.id);
    case "plumbing.stack":
      return named("stacks", e.id.split("@")[0]!);
    case "plumbing.run":
      return named("runs", e.id);
    case "post":
      return named("posts", e.id);
    case "beam":
      return named("beams", e.id);
    case "roof":
      return named("roofs", e.id);
    case "furnishings.object":
      return named("furnishings", e.id);
    case "hvac.duct":
    case "electrical.wire-run":
      return named("lines", e.id);
    default:
      return undefined;
  }
}

function runToEngine(doc: Doc, r: Run): PlumbingRunElement | null {
  const storey = runStorey(doc, r);
  if (!storey || !doc.storeys[storey]) return null;
  const idOf = (e: RunEnd): string | undefined => ("fixture" in e ? e.fixture : "stack" in e ? `${e.stack}@${e.storey}` : "run" in e ? e.run : undefined);
  const portEnd = [r.from, r.to].find((e): e is { fixture: string; port: string } => "fixture" in e && !!doc.fixtures[e.fixture]);
  const port = portEnd && portOf(doc.fixtures[portEnd.fixture]!.kind, portEnd.port);
  const drain = r.system === "drain";
  return {
    id: r.id,
    kind: "plumbing.run",
    systemId: "plumbing",
    levelId: storey,
    runType: r.system as PlumbingRunElement["runType"],
    points: runPath(doc, r).map(pt),
    diameterMm: mm(r.diameter),
    material: ((PIPE_MATERIALS as readonly string[]).includes(r.material) ? r.material : "PVC") as PipeMaterial,
    fromId: idOf(r.from),
    toId: idOf(r.to),
    ...(drain || r.drop !== 0 ? { slopePercent: slopePercent(doc, r) } : {}),
    elevationMm: mm(r.elevation ?? port?.elevation ?? 0),
  };
}

/**
 * One polygon from an outer ring and its holes: a bridge from the nearest pair of corners that crosses nothing, round the hole the other way, and back.
 * The area is the outer ring's less the holes'; the bridge adds nothing to it.
 */
export function keyhole(outer: readonly P[], holes: readonly (readonly P[])[]): P[] {
  let ring = [...outer];
  for (const hole of holes) {
    const crossesNothing = (a: P, b: P): boolean => {
      for (const poly of [ring, ...holes]) for (let k = 0; k < poly.length; k++) if (properCross(a, b, poly[k]!, poly[(k + 1) % poly.length]!)) return false;
      return true;
    };
    const pairs: { i: number; j: number; d: number }[] = [];
    ring.forEach((p, i) => hole.forEach((q, j) => pairs.push({ i, j, d: dist(p, q) })));
    pairs.sort((x, y) => x.d - y.d || x.i - y.i || x.j - y.j);
    const best = pairs.find((c) => crossesNothing(ring[c.i]!, hole[c.j]!)) ?? pairs[0]!;
    const turned = [...hole.slice(best.j), ...hole.slice(0, best.j)];
    ring = [...ring.slice(0, best.i + 1), ...turned, turned[0]!, ring[best.i]!, ...ring.slice(best.i + 1)];
  }
  return ring;
}
