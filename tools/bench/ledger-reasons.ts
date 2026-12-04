/**
 * Why a row of the ledger differs from the frozen one, and how each reason is checked.
 *
 * `fixtures/ledger-differences.json` lists every difference between the ledger now and `ledger-old.json` as `{ row, reason }`. A reason is a name for a fact about the compiler's building, and `holds` is
 * the check of it: it reads the building of the house the row is about (its walls, rooms, stairs, placements, the ids between it and the shape) and answers whether the fact is so. Nothing is "fewer
 * debts, so better": a row whose reason the building does not bear out fails the test, and a row no reason holds for cannot be written into the inventory (`ledger-differences.ts` says which).
 *
 * A row is `<house> TAB <change> TAB <what>`: an obligation `obligation GAINED|LOST n` with `ledger-identity.ts`'s row after it, an unowned finding `unowned GAINED|LOST n` with its code and whether it
 * blocks, or a summary line `summary.<name>` with `from -> to`. A pair is one obligation that was lost and gained with something changed in it.
 */
import { LIGHTING_TYPES } from "@hearth/engine/src/systems/electrical/catalog";
import { validateElectrical } from "../../packages/checks/src/electrical";
import { beamEnd } from "../../packages/checks/src/beam-seats";
import { roofRegionIds } from "../../packages/checks/src/roof-regions";
import { STRUCTURE_KINDS } from "./ledger-identity";
import { siteSoil } from "@hearth/engine/src/core/site/site";
import { LOAD_PATH_TOLERANCE_MM, MIN_SOLID_FRACTION } from "@hearth/engine/src/core/structure/framing";
import { LINTEL_MIN_BEARING_MM, LINTEL_REQUIRED_OVER_MM } from "@hearth/engine/src/core/structure/lintel";
import { MAX_OPENING_EDGE_MM, MAX_ROOF_OVERHANG_MM, MIN_BEAM_WIDTH_MM } from "@hearth/engine/src/core/structure/sizing";
import { POST_HEIGHT_TOLERANCE_MM } from "@hearth/engine/src/systems/structure/loadpath";
import { NBC_BEAM_BEARING } from "../../packages/rules/src/records";
import { MIN_ENTRY_DOOR_MM, roomsOverlap2D } from "../../packages/checks/src/architecture";
import { CheckContext } from "../../packages/checks/src/context";
import { registerPlacementIssues } from "../../packages/checks/src/placement";
import { wallRuns, type WallRun } from "../../packages/checks/src/runs";
import { distanceToPolygonBoundary, pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import type { Loss } from "../../packages/model/src/index";
import { CHECK_MAP, isOwedLoss, type BuildingOfHouse, type Ledger } from "../../packages/rules/src/index";
import { hasSleepingUse } from "../../packages/rules/src/facts";

export interface Ctx {
  label: string;
  shape: HouseModel;
  built: BuildingOfHouse;
  /** The ledger now. */
  ledger: Ledger;
  /** What the importer recorded as left out, from an import of the shape made apart from the ledger's own. */
  losses: readonly Loss[];
  /** The ids of the shape that were named by what they are (`ledger-identity.ts`), and back. */
  nameOf: (id: string) => string;
  idOf: (name: string) => string;
  /** Every row of the inventory for this house. */
  rows: Row[];
}

export interface Row {
  raw: string;
  label: string;
  kind: "obligation" | "unowned" | "summary" | "ready" | "carrying";
  dir: "GAINED" | "LOST" | null;
  /** For an obligation: id, elements, storey, room, state, class, basis kind, source, jurisdiction, record, stand-in. For the others, what follows the change. */
  fields: string[];
}

export function parse(raw: string): Row {
  const [label, change, ...fields] = raw.split("\t");
  const m = /^(obligation|unowned) (GAINED|LOST) \d+$/.exec(change!);
  if (m) return { raw, label: label!, kind: m[1] as "obligation" | "unowned", dir: m[2] as "GAINED" | "LOST", fields };
  return { raw, label: label!, kind: change === "carrying" ? "carrying" : change === "ready" ? "ready" : "summary", dir: null, fields: change === "carrying" ? fields : [change!, ...fields] };
}

const ID = /[A-Za-z0-9_.~-]+/g;
const kindOf = (row: Row) => row.fields[0]!.split(":")[0]!;
/** The element an obligation is about, as its id names it (`kind:el:<element>`); empty where it is about the house or a group. */
const elementOf = (row: Row): string => (row.fields[0]!.split(":")[1] === "el" ? row.fields[0]!.split(":").slice(2).join(":") : "");

/** Says a shape id as the building's, in the names the rows use. */
const moved = (ctx: Ctx, text: string): string =>
  text.replace(ID, (token) => {
    const id = ctx.idOf(token);
    const to = ctx.built.forward(id);
    return to === id ? token : ctx.nameOf(to);
  });

const joined = (row: Row) => row.fields.join("\t");

/** The row that is the other half of this one: the same obligation in the ledger it is compared with (a lost row's gained one, a gained row's lost one), the ids said as the building's. */
function counterpart(ctx: Ctx, row: Row): Row | undefined {
  if (row.kind !== "obligation") return undefined;
  const key = moved(ctx, row.fields[0]!);
  return ctx.rows.find((o) => o.kind === "obligation" && o.dir !== row.dir && (row.dir === "LOST" ? o.fields[0] === key : moved(ctx, o.fields[0]!) === row.fields[0]));
}

const lost = (ctx: Ctx, row: Row): Row | undefined => (row.dir === "LOST" ? row : counterpart(ctx, row));
const gained = (ctx: Ctx, row: Row): Row | undefined => (row.dir === "GAINED" ? row : counterpart(ctx, row));
const same = (a: Row, b: Row, except: number[]) => a.fields.every((f, i) => except.includes(i) || f === b.fields[i]);
/** Whether two halves of one obligation agree outside the fields named, the lost one's ids said as the building's (a room it keeps no capital letters for is still the same room). */
const sameMoved = (ctx: Ctx, l: Row, g: Row, except: number[]) => {
  const said = moved(ctx, joined(l)).split("\t");
  return g.fields.every((f, i) => except.includes(i) || f === said[i]);
};

// ---- a plain walk through the building ---------------------------------------------------------------------------------------------------------------

/**
 * The reasons about ways into a room (`storey-without-stair`, `room-path-from-entrance`, `stair-open-passage`) are checked against this walk, which is written here apart from the circulation check:
 * it reads the building's own walls, openings, outside-wall list, rooms, labels and stair products and never calls the check, so a mistake in the check cannot make a reason hold. It takes a hinged
 * door in an outside wall on the floor closest to zero (or lower) as an entry, one wide enough if the house has one; joins the rooms a door's centre is in or within 350 mm of; joins the rooms
 * that share an edge with no wall, unless they are a bedroom, a bathroom or a powder room; and joins the rooms a stair product stands in on its two floors.
 */
interface PlainWalk {
  /** The rooms (spaces) a person can walk to. */
  reached: Set<string>;
  /** The storeys no chain of stairs joins to a storey with an entry. */
  unjoined: Set<string>;
  /** The rooms a door's centre is in or beside. */
  withDoor: Set<string>;
  /** The rooms that share an edge with no wall with a room they are open to. */
  openPassage: Set<string>;
  /** The bedrooms, bathrooms and powder rooms with an edge with no wall onto another room. */
  shutOpen: Set<string>;
}
const SHUT_USES: ReadonlySet<string> = new Set(["bedroom", "bathroom", "powder"]);
const plainWalks = new WeakMap<object, PlainWalk>();
function plainWalk(ctx: Ctx): PlainWalk {
  const b = ctx.built.building;
  const found = plainWalks.get(b);
  if (found) return found;
  const use = new Map(b.labels.map((l) => [l.space, l.use]));
  const rooms = b.rooms.filter((r) => r.part === "own");
  const mm = (p: { x: number; y: number }) => ({ x: p.x / 10, y: p.y / 10 });
  const inRing = new Map(rooms.map((r) => [r.space, r.ring.map(mm)]));
  const roomsAt = (storey: string, p: { x: number; y: number }) => rooms.filter((r) => r.storey === storey && (pointInPolygon(p, inRing.get(r.space)!) || distanceToPolygonBoundary(p, inRing.get(r.space)!) <= 350)).map((r) => r.space);
  const storeys = [...b.storeys].sort((x, y) => x.floor - y.floor || (x.id < y.id ? -1 : 1));
  const grade = storeys.every((s) => s.floor < 0) ? storeys[0] : storeys.reduce((best, s) => (Math.abs(s.floor) < Math.abs(best.floor) ? s : best), storeys[0]!);
  const usable = new Set(storeys.filter((s) => grade && s.floor <= grade.floor).map((s) => s.id));
  const outside = new Set(b.outside);
  const joins = new Map<string, Set<string>>();
  const join = (spaces: string[]) => spaces.forEach((x) => spaces.forEach((y) => x !== y && joins.set(x, (joins.get(x) ?? new Set()).add(y))));
  const withDoor = new Set<string>();
  const hinged: { storey: string; width: number; rooms: string[] }[] = [];
  for (const wall of b.walls) {
    for (const o of wall.openings) {
      if (o.kind !== "door") continue;
      const at = roomsAt(wall.storey, mm({ x: (o.a.x + o.b.x) / 2, y: (o.a.y + o.b.y) / 2 }));
      join(at);
      at.forEach((r) => withDoor.add(r));
      if ((o.style === "single" || o.style === "double") && outside.has(wall.wall) && usable.has(wall.storey)) hinged.push({ storey: wall.storey, width: Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) / 10, rooms: at });
    }
  }
  const edges = new Map<string, string[]>();
  for (const r of rooms) for (const edge of r.openBoundaries ?? []) edges.set(edge, [...(edges.get(edge) ?? []), r.space]);
  const openPassage = new Set<string>();
  const shutOpen = new Set<string>();
  for (const spaces of edges.values()) {
    if (spaces.length < 2) continue;
    const open = spaces.filter((x) => !SHUT_USES.has(use.get(x) ?? ""));
    spaces.filter((x) => SHUT_USES.has(use.get(x) ?? "")).forEach((x) => shutOpen.add(x));
    if (open.length > 1) {
      join(open);
      open.forEach((x) => openPassage.add(x));
    }
  }
  // (the stair a product stands for joins the room it starts in to the room above it)
  const reachable = new Map<string, Set<string>>();
  for (const stair of b.stairs) {
    const c = mm({ x: stair.rect.reduce((n, p) => n + p.x, 0) / stair.rect.length, y: stair.rect.reduce((n, p) => n + p.y, 0) / stair.rect.length });
    const [low, high] = [roomsAt(stair.lowerStorey, c), roomsAt(stair.upperStorey, c)];
    join([...low, ...high]);
    reachable.set(stair.lowerStorey, (reachable.get(stair.lowerStorey) ?? new Set()).add(stair.upperStorey));
    reachable.set(stair.upperStorey, (reachable.get(stair.upperStorey) ?? new Set()).add(stair.lowerStorey));
  }
  const accessible = hinged.filter((d) => d.width >= MIN_ENTRY_DOOR_MM);
  const entries = accessible.length > 0 ? accessible : hinged;
  const entryStoreys = new Set(entries.filter((d) => d.rooms.length > 0).map((d) => d.storey));
  if (entryStoreys.size === 0 && grade) entryStoreys.add(grade.id);
  const walked = (from: Iterable<string>, edgesOf: (id: string) => Iterable<string> | undefined) => {
    const seen = new Set(from);
    const queue = [...seen];
    while (queue.length > 0) for (const next of edgesOf(queue.pop()!) ?? []) if (!seen.has(next)) { seen.add(next); queue.push(next); }
    return seen;
  };
  const reached = walked(entries.flatMap((d) => d.rooms), (id) => joins.get(id));
  const joined = walked(entryStoreys, (id) => reachable.get(id));
  const walk = { reached, unjoined: new Set(storeys.filter((s) => !joined.has(s.id)).map((s) => s.id)), withDoor, openPassage, shutOpen };
  plainWalks.set(b, walk);
  return walk;
}

const ELECTRICAL_ROOM_KINDS = new Set(["electrical.lighting", "electrical.receptacle-coverage", "electrical.smoke-alarm", "electrical.kitchen-circuits"]);
const LIGHTS: ReadonlySet<string> = LIGHTING_TYPES;
const ROOM_KINDS = new Set(["hvac.room-supply", "plumbing.room-fixtures", "room.size", "room.overlap", "room.way-in", "roof.coverage", "room.ceiling-height", "room.ceiling-target", "room.daylight", "room.egress", "room.fresh-air", "stair.rise", "stair.run", "stair.landing", "stair.headroom", "stair.connection", "lift.shaft"]);

/*
 * What a reason may read: the compiler's building (its rooms and faces, walls, stairs, placements) and the importer's own record of what it left out. Never what the ledger measured on the building
 * (`built.facts`): that is the thing under test, and a reason resting on it would accept whatever it said.
 */

/** The room of the building a space stands for, where it has one. */
const buildingRoom = (ctx: Ctx, id: string) => ctx.built.building.rooms.find((r) => r.space === id && r.part === "own");
const ringOf = (ring: readonly { x: number; y: number }[]) => ring.map((p) => ({ x: p.x / 10, y: p.y / 10 }));

/**
 * The supply registers and mini-split heads the building places in a room, counted directly from the fittings and placements.
 */
function suppliesOf(ctx: Ctx, space: string): number | null {
  const room = buildingRoom(ctx, space);
  if (!room) return null;
  const b = ctx.built.building;
  const placed = new Map(b.placement.placements.map((p) => [p.fitting, p]));
  const here = b.fittings.filter((f) => f.system === "hvac" && f.storey === room.storey && placed.get(f.fitting)?.room === space);
  const registers = here.filter((f) => f.kind.startsWith("supply")).length;
  const head = here.some((f) => f.kind === "mini-split-indoor");
  return registers + (head ? 1 : 0);
}

function electricalDevicesIn(ctx: Ctx, space: string, kinds: ReadonlySet<string>) {
  const building = ctx.built.building;
  const placed = new Set(building.placement.placements.filter((p) => p.room === space).map((p) => p.fitting));
  return building.fittings.filter((f) => f.system === "electrical" && kinds.has(f.kind) && placed.has(f.fitting));
}

function sleepingSpacesOn(ctx: Ctx, storey: string): string[] {
  const building = ctx.built.building;
  return building.rooms.filter((r) => r.part === "own" && r.storey === storey).filter((r) =>
    building.labels.some((l) => l.space === r.space && l.use === "bedroom")
    || building.furniture.some((f) => f.storey === storey && ["bed-twin", "bed-queen", "bed-king", "crib"].includes(f.kind)
      && pointInPolygon({ x: f.at.x / 10, y: f.at.y / 10 }, ringOf(r.ring))),
  ).map((r) => r.space);
}

const COVERAGE = "electrical.receptacle-coverage";
const LIGHTING = "electrical.lighting";
const SMOKE = "electrical.smoke-alarm";
const CO = "electrical.co-alarm";
function coverageState(ctx: Ctx, space: string): string | null {
  const coverage = ctx.built.building.electrical.coverage.find((c) => c.room === space);
  if (coverage) return coverage.gaps > 0 ? "failed" : coverage.walled === 0 ? "needs-input" : "proven";
  return ctx.built.building.labels.some((l) => l.space === space && (l.use === "kitchen" || l.intent === "open-to-sky")) ? "proven" : null;
}

function electricalRoomState(ctx: Ctx, kind: string, space: string): string | null {
  const room = buildingRoom(ctx, space);
  if (!room) return null;
  switch (kind) {
    case LIGHTING: return electricalDevicesIn(ctx, space, LIGHTS).length > 0 ? "proven" : "failed";
    case COVERAGE: return coverageState(ctx, space);
    case SMOKE: return sleepingSpacesOn(ctx, room.storey).includes(space)
      ? electricalDevicesIn(ctx, space, new Set(["smoke-detector"])).length > 0 ? "proven" : "failed"
      : null;
    default: return null;
  }
}

const KITCHEN = "electrical.kitchen-circuits";
/** The building has no electrical fitting, cable or circuit at all. */
function unwired(ctx: Ctx): boolean {
  const b = ctx.built.building;
  return !b.fittings.some((f) => f.system === "electrical") && !b.lines.some((l) => l.system === "electrical") && b.electrical.circuits.length === 0;
}

/**
 * What a house with no wiring owes, as its building stands: no panel, and no light, alarm or appliance circuit in any room, so each of those fails; the wall space is the building's own gaps (a kitchen's is
 * judged by the check alone); a storey's carbon monoxide alarm is a question (is there a fuel-burning appliance?) unless the house has a garage and people sleep on the storey. Null where the building
 * gives the row nothing to stand for.
 */
function unwiredState(ctx: Ctx, row: Row): string | null {
  const b = ctx.built.building;
  const kind = kindOf(row);
  if (row.fields[0] === "electrical.panel:house") return "failed";
  if (row.fields[0]!.includes(":level:")) {
    const storey = ctx.idOf(row.fields[2]!);
    if (!b.storeys.some((s) => s.id === storey)) return null;
    const sleeping = sleepingSpacesOn(ctx, storey).length > 0;
    const garage = b.rooms.some((r) => r.part === "own" && b.labels.some((l) => l.space === r.space && l.use === "garage"));
    if (kind === SMOKE) return sleeping ? "failed" : null;
    if (kind === CO) return sleeping && garage ? "failed" : "needs-input";
    return null;
  }
  const space = ctx.idOf(elementOf(row));
  if (!buildingRoom(ctx, space)) return null;
  if (kind === KITCHEN) return b.labels.some((l) => l.space === space && l.use === "kitchen") ? "failed" : null;
  return kind === LIGHTING || kind === COVERAGE || kind === SMOKE ? electricalRoomState(ctx, kind, space) : null;
}

const electricalIssues = new WeakMap<Ctx["built"]["building"], ReturnType<typeof validateElectrical>>();
function electricalFindingsOf(ctx: Ctx) {
  const b = ctx.built.building;
  const cached = electricalIssues.get(b);
  if (cached) return cached;
  const findings = validateElectrical(new CheckContext(b));
  electricalIssues.set(b, findings);
  return findings;
}

const PLUMBING_KINDS = /^plumbing\.(drain-path|drain-own-count|vent|supply-cold|supply-hot|hot-water-wait|fixture-placement|dishwasher|water-heater|heater-installation)$/;

/** The failed debt the ledger holds for a drawn element the importer left out of the building (`house.element-kept:el:<id>`), or null. */
const owedLeftOut = (ctx: Ctx, id: string): string | null => {
  const debt = `house.element-kept:el:${ctx.built.forward(id)}`;
  return ctx.ledger.obligations.some((o) => o.id === debt && o.state === "failed") && ctx.losses.some((l) => l.at === `elements/${id}` && isOwedLoss(l.code)) ? debt : null;
};
const buildingFixture = (ctx: Ctx, id: string) => ctx.built.building.fixtures.find((f) => f.fixture === ctx.built.forward(id));

/** The stack of the building a drawn stack stands in: the one at the same place, on a storey the drawn stack's level stands for. Found from the building's stacks and the drawing's, not from the ledger. */
function buildingStackOf(ctx: Ctx, id: string): string | null {
  const el = ctx.shape.elements[id] as { position?: { x: number; y: number }; levelId?: string; kind?: string } | undefined;
  if (!el || el.kind !== "plumbing.stack" || !el.position) return null;
  const level = ctx.built.forward(el.levelId!);
  const found = ctx.built.building.stacks.find((st) => Math.hypot(st.at.x / 10 - el.position!.x, st.at.y / 10 - el.position!.y) < 1 && st.storeys.includes(level));
  return found ? found.stack : null;
}

/** Whether a row of room supply says what the building supplies the room with: failed with none, proven with one or more. */
function supplyRowHolds(ctx: Ctx, row: Row): boolean {
  const n = suppliesOf(ctx, ctx.idOf(elementOf(row)));
  return n !== null && row.fields[4] === (n > 0 ? "proven" : "failed");
}

const runCache = new WeakMap<object, WallRun[]>();
/** The runs of the building's walls (pieces end to end), found from its walls. */
function runs(ctx: Ctx): WallRun[] {
  let found = runCache.get(ctx.built.building);
  if (!found) {
    found = wallRuns(new CheckContext(ctx.built.building).walls);
    runCache.set(ctx.built.building, found);
  }
  return found;
}
/** The run of the building a wall of the drawing is part of: the one holding a piece that stands for it. */
const runOfDrawn = (ctx: Ctx, wall: string): WallRun | undefined => runs(ctx).find((r) => r.walls.some((w) => ctx.built.back(w.id) === wall));
const runNamed = (ctx: Ctx, id: string): WallRun | undefined => runs(ctx).find((r) => r.id === id);

/** The wall runs of the building, found from its own walls and openings. */
function runLength(ctx: Ctx, runId: string): { lengthMm: number; openingsMm: number; openings: number } | null {
  const run = runNamed(ctx, runId);
  if (!run) return null;
  let length = 0, used = 0, count = 0;
  for (const wall of ctx.built.building.walls.filter((w) => run.walls.some((p) => p.id === w.wall))) {
    length += Math.hypot(wall.axis[1].x - wall.axis[0].x, wall.axis[1].y - wall.axis[0].y) / 10;
    for (const o of wall.openings) {
      used += Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y) / 10;
      count += 1;
    }
  }
  return { lengthMm: length, openingsMm: used, openings: count };
}

const crowdedCache = new WeakMap<object, Set<string>>();
/** The fittings the building's own placement check says are crowded (an air outlet by another, or under furniture). */
function crowded(ctx: Ctx): Set<string> {
  let found = crowdedCache.get(ctx.built.building);
  if (!found) {
    found = new Set(registerPlacementIssues(new CheckContext(ctx.built.building)).flatMap((i) => i.elementIds));
    crowdedCache.set(ctx.built.building, found);
  }
  return found;
}

/** Whether the importer's own record has this code (or one of these) against the element of the drawing. */
const lostAt = (ctx: Ctx, id: string, codes: readonly string[]): boolean => ctx.losses.some((l) => l.at === `elements/${id}` && codes.includes(l.code));

/** The drawn openings the importer left out of the wall run a row is about: each is a door or window of the drawing, set in a wall of the run, that the importer dropped. */
function droppedOn(ctx: Ctx, run: WallRun): string[] {
    return Object.values(ctx.shape.elements)
    .filter((e) => (e.kind === "door" || e.kind === "window") && lostAt(ctx, e.id, ["opening.dropped", "opening.no-wall"]))
    .filter((e) => run.walls.some((w) => ctx.built.back(w.id) === (e as unknown as { wallId?: string }).wallId))
    .map((e) => e.id);
}

/** The foot and the top of the flight of the stair the building laid in a room, from the flights' own treads (millimetres); null where it laid none. */
function landingsOf(ctx: Ctx, space: string): { kind: "straight" | "switchback"; footMm: number; topMm: number } | null {
  const room = buildingRoom(ctx, space);
  if (!room) return null;
  const ring = ringOf(room.ring);
  const stair = ctx.built.building.stairs.find((s) => (s.lowerStorey === room.storey || s.upperStorey === room.storey) && s.rect.length > 0 && pointInPolygon({ x: s.rect.reduce((n, p) => n + p.x, 0) / s.rect.length / 10, y: s.rect.reduce((n, p) => n + p.y, 0) / s.rect.length / 10 }, ring));
  const first = stair?.flights[0];
  if (!stair || !first || first.treads.length === 0) return null;
  const at = (r: readonly { x: number; y: number }[]) => { const u = r.map((p) => (p.x * first.up.x + p.y * first.up.y) / 10); return { low: Math.min(...u), high: Math.max(...u) }; };
  const box = at(stair.rect);
  const foot = at(first.treads[0]!.ring).low - box.low;
  if (stair.kind === "straight") return { kind: "straight", footMm: foot, topMm: box.high - at(first.treads.at(-1)!.ring).high };
  const back = stair.flights[1]?.treads.at(-1);
  return back ? { kind: "switchback", footMm: foot, topMm: at(back.ring).low - box.low } : null;
}


// ---- the structure's own entries -------------------------------------------------------------------------------------------------------------------

/** The pieces of the building that stand for a wall of the drawing. */
const piecesOf = (ctx: Ctx, wall: string): string[] => ctx.built.building.walls.filter((w) => ctx.built.back(w.wall) === wall).map((w) => w.wall);
const spaceOf = (ctx: Ctx, id: string): string => ctx.built.forward(id);

/** The floor opening of the flight that starts in the stair room: the building's stair whose rectangle is in the room, and the opening of the floor above that holds its centre. */
function flightOpening(ctx: Ctx, space: string) {
  const b = ctx.built.building;
  const room = b.rooms.find((r) => r.part === "own" && r.space === spaceOf(ctx, space));
  if (!room) return null;
  const flight = b.stairs.find((s) => s.lowerStorey === room.storey && s.rect.length > 0 && pointInPolygon({ x: s.rect.reduce((n, p) => n + p.x, 0) / s.rect.length / 10, y: s.rect.reduce((n, p) => n + p.y, 0) / s.rect.length / 10 }, ringOf(room.ring)));
  if (!flight) return null;
  return b.structure.openings.find((o) => o.storey === flight.upperStorey && pointInPolygon({ x: flight.rect.reduce((n, p) => n + p.x, 0) / flight.rect.length / 10, y: flight.rect.reduce((n, p) => n + p.y, 0) / flight.rect.length / 10 }, ringOf(o.ring))) ?? null;
}

/** The compiled pieces named by a carrying or footing debt, accepting the old shape's wall id. */
function debtPieces(ctx: Ctx, id: string): string[] {
  return runNamed(ctx, ctx.built.forward(id))?.walls.map((w) => w.id) ?? piecesOf(ctx, id);
}

const mm = (n: number): number => n / 10;
const wholeMm = (n: number): number => Math.round(mm(n));

/** Derive the structural debt directly from the compiler product and the physical members. */
function structureMeasure(ctx: Ctx, row: Row): { state: string; measured: number | null; required: number | null } | null {
  const b = ctx.built.building;
  const st = b.structure;
  const kind = kindOf(row);
  const id = ctx.idOf(elementOf(row));
  const subject = ctx.built.forward(id);
  const expect = (bad: boolean, measured: number | null, required: number | null) => ({ state: bad ? "failed" : "proven", measured, required });
  const question = (measured: number | null = null, required: number | null = null) => ({ state: "needs-input", measured, required });
  const pieces = debtPieces(ctx, id);
  if (kind === "structure.floor-span" || kind === "structure.roof-span") {
    const roofIds = roofRegionIds(b);
    const span = st.spans.find((s) => kind === "structure.floor-span"
      ? s.kind === "floor" && b.rooms.some((r) => r.id === s.region && r.space === subject)
      : s.kind === "roof" && roofIds.get(s.region) === subject);
    return span ? expect(Math.round(span.span / 10) > mm(span.limit) + 0.5, wholeMm(span.span), mm(span.limit)) : null;
  }
  if (kind === "structure.roof-edge-support") {
    const roofIds = roofRegionIds(b);
    const edge = st.roofEdges.find((e) => roofIds.get(e.roof) === subject);
    return edge ? expect(!edge.ok, wholeMm(edge.unsupported), MAX_ROOF_OVERHANG_MM) : null;
  }
  if (kind === "structure.stair-opening-support") {
    const opening = flightOpening(ctx, id) ?? st.openings.find((o) => o.id === subject || o.source.includes(`spaces/${subject}`));
    return opening ? expect(opening.unsupportedEdges.length > 0, wholeMm(Math.max(0, ...opening.edges.map((e) => e.unsupported))), MAX_OPENING_EDGE_MM) : null;
  }
  if (kind === "structure.lateral-bracing") {
    const line = st.bracing.find((l) => {
      const walls = [...new Set(l.walls.map((p) => runs(ctx).find((r) => r.walls.some((w) => w.id === p))?.id ?? p))].sort();
      return row.fields[0] === `${kind}:${ctx.nameOf(l.storey)}:${l.side}:${ctx.nameOf(walls[0] ?? "none")}`;
    });
    if (!line) return null;
    const ratio = line.length > 0 ? line.solid * 100 / line.length : 0;
    return expect(line.tooOpen || line.bareCorners.length > 0, Math.round(Math.round(ratio * 100) / 100), MIN_SOLID_FRACTION * 100);
  }
  if (kind === "structure.footing") {
    const footing = b.physicalStructure.members.find((m) => pieces.some((p) => m.id === `foundation/strip/${p}`) || m.id === `foundation/pad/${subject}`);
    if (!footing) return null;
    const soil = siteSoil(ctx.shape.settings?.site);
    const width = mm(footing.width);
    return soil === "unknown" || soil === "fill" || !ctx.shape.settings?.location?.country ? question(width, width) : expect(false, width, width);
  }
  if (kind === "structure.load-path") {
    const paths = st.loadPaths.filter((l) => l.element === subject || pieces.includes(l.element));
    const path = paths.find((l) => !l.supported) ?? paths[0];
    return path ? expect(!path.supported, path.unsupported === null ? null : wholeMm(path.unsupported), LOAD_PATH_TOLERANCE_MM) : null;
  }
  if (kind === "structure.post-size" || kind === "structure.post-height") {
    const p = st.posts.find((v) => v.post === subject);
    const solid = b.posts.find((v) => v.post === subject);
    if (!p || !solid) return null;
    if (kind === "structure.post-size") return p.minimumSize === null ? null : expect(solid.size + 5 < p.minimumSize, mm(solid.size), mm(p.minimumSize));
    const storey = b.storeys.find((s) => s.id === p.storey)!;
    const height = storey.top - storey.floor;
    return expect(Math.abs(p.height - height) > POST_HEIGHT_TOLERANCE_MM * 10, mm(p.height), mm(height));
  }
  if (kind.startsWith("structure.beam-")) {
    const v = st.beams.find((v) => v.beam === subject);
    const beam = b.beams.find((v) => v.beam === subject);
    if (!v || !beam) return null;
    if (kind === "structure.beam-span") return v.maximumSpan === null ? null : expect(wholeMm(v.span) > mm(v.maximumSpan) + 0.5, wholeMm(v.span), mm(v.maximumSpan));
    if (kind === "structure.beam-size") {
      const width = MIN_BEAM_WIDTH_MM[beam.material as keyof typeof MIN_BEAM_WIDTH_MM];
      if (v.minimumDepth === null || width === undefined) return null;
      if (beam.depth + 5 < v.minimumDepth) return expect(true, mm(beam.depth), mm(v.minimumDepth));
      if (mm(beam.width) + 0.5 < width) return expect(true, mm(beam.width), width);
      return expect(false, mm(beam.depth), mm(v.minimumDepth));
    }
    const ends = [beamEnd(b, beam, "a"), beamEnd(b, beam, "b")];
    const held = ends.filter((e) => e.kind !== "loose" && e.kind !== "no-contact").length;
    if (kind === "structure.beam-support") return expect(held < 2, held, 2);
    const gap = ends.find((e) => e.kind === "no-contact");
    if (gap) return expect(true, gap.gapMm!, 0);
    if (v.carries === "roof") return question();
    const rule = NBC_BEAM_BEARING.value;
    const timber = beam.material === "timber";
    const least = timber ? Math.min(...rule.tableNotesMm) : rule.generalMm;
    const required = timber ? Math.max(...rule.tableNotesMm) : rule.generalMm;
    if (ends.some((e) => e.kind === "loose")) return expect(true, 0, least);
    const seats = ends.filter((e) => e.kind === "seat").sort((a, b) => a.bearingMm - b.bearingMm);
    const short = seats.find((s) => s.bearingMm + 0.5 < least && !s.overOpening && (!s.centred || s.bearingMm * 2 + 0.5 < least));
    if (short) return expect(true, Math.round(short.bearingMm), least);
    const first = seats[0];
    const measured = first ? Math.round(first.bearingMm) : null;
    if (ends.some((e) => e.kind !== "seat") || seats.some((s) => s.overOpening && s.bearingMm + 0.5 < required)) return question(measured, required);
    if (first && (first.bearingMm + 0.5 < least || (timber && measured! + 0.5 < required))) return question(measured, required);
    return expect(false, measured, required);
  }
  const wall = b.walls.find((w) => w.openings.some((o) => o.id === subject) && st.bearing.some((v) => v.wall === w.wall));
  const opening = wall?.openings.find((o) => o.id === subject);
  if (!opening) return null;
  const width = Math.hypot(opening.b.x - opening.a.x, opening.b.y - opening.a.y) / 10;
  const lintel = st.lintels.find((l) => l.opening === subject);
  const specified = lintel?.material != null && lintel.depth !== null;
  if (kind === "structure.lintel") return width > LINTEL_REQUIRED_OVER_MM
    ? expect(!specified, specified ? 1 : 0, 1)
    : expect(false, width, LINTEL_REQUIRED_OVER_MM);
  if (!specified) return width > LINTEL_REQUIRED_OVER_MM ? question() : null;
  if (kind === "structure.lintel-size") return expect(lintel.depth! + 5 < lintel.minimumDepth, mm(lintel.depth!), mm(lintel.minimumDepth));
  const seats = b.physicalStructure.members.find((m) => m.id === lintel.id)?.headerSeats;
  const measured = mm(seats ? Math.min(seats.a, seats.b) : 0);
  const required = Math.max(mm(lintel.bearing), LINTEL_MIN_BEARING_MM);
  return expect(measured < required || (lintel.z1 !== null && lintel.z1 > wall!.z1), measured, required);
}

function structureStates(ctx: Ctx, row: Row): boolean {
  const result = structureMeasure(ctx, row);
  return !!result && row.fields[4] === result.state &&
    row.fields[11] === String(result.measured ?? "") && row.fields[12] === String(result.required ?? "");
}

export interface Reason {
  words: string;
  holds(row: Row, ctx: Ctx): boolean;
}

/** A bathroom counts when the building puts all three kinds of fixture in the room. */
function hasCompleteBathroom(ctx: Ctx): boolean {
  const building = ctx.built.building;
  return building.rooms.some((room) => {
    if (room.part !== "own" || building.labels.find((label) => label.space === room.space)?.use !== "bathroom") return false;
    const ring = ringOf(room.ring);
    const fixtures = new Set(building.fixtures.filter((fixture) =>
      fixture.storey === room.storey && pointInPolygon({ x: fixture.at.x / 10, y: fixture.at.y / 10 }, ring),
    ).map((fixture) => fixture.kind));
    return fixtures.has("toilet") && fixtures.has("lavatory") && (fixtures.has("shower") || fixtures.has("bathtub"));
  });
}

export const REASONS: Record<string, Reason> = {
  "carrying-classification": {
    words: "The ledger records whether a wall run carries weight. It carries when the compiler finds a load on any of its pieces.",
    holds(row, ctx) {
      if (row.kind !== "carrying") return false;
      const wall = ctx.idOf(row.fields[0]!);
      const pieces = debtPieces(ctx, wall);
      return pieces.length > 0 && row.fields[1] === String(ctx.built.building.structure.bearing.some((b) => pieces.includes(b.wall)));
    },
  },
  "unwired-house-owes": {
    words: "The building has no electrical fitting, cable or circuit at all. It owes its panel, and each room and storey owes its light, wall outlets, alarms and kitchen circuits, as a house with some wiring does: none of them is there, so each fails, and a storey's carbon monoxide alarm waits on whether the house burns fuel.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "GAINED" || !kindOf(row).startsWith("electrical.") || counterpart(ctx, row) || !unwired(ctx)) return false;
      return unwiredState(ctx, row) === row.fields[4];
    },
  },
  "unwired-finding-owned": {
    words: "On a building with no wiring at all, the electrical finding (no panel, a room with no light or outlets, no alarm, no kitchen circuits) now lands on the debt the house owes for it instead of standing unowned, one finding for each debt.",
    holds(row, ctx) {
      if (row.kind !== "unowned" || row.dir !== "LOST" || !unwired(ctx)) return false;
      const code = row.fields[0]!;
      const kind = CHECK_MAP[code]?.kinds[0];
      if (!kind || !code.startsWith("electrical.")) return false;
      const n = Number(/unowned LOST (\d+)/.exec(row.raw)?.[1] ?? 0);
      const gained = new Set(ctx.rows.filter((r) => r.kind === "obligation" && r.dir === "GAINED" && kindOf(r) === kind && REASONS["unwired-house-owes"]!.holds(r, ctx)).map((r) => r.fields[0]!));
      const landed = electricalFindingsOf(ctx).filter((f) => (f.code ?? f.id) === code || f.id.startsWith(code + ".")).filter((f) =>
        ctx.ledger.obligations.some((o) => o.findings.includes(f.id) && gained.has(o.id.replace(ID, (token) => ctx.nameOf(token)))));
      return n > 0 && landed.length === n;
    },
  },
  "compiled-room-electrical-duty": {
    words: "A newly enclosed room or one the building finds a bed in owes light, wall outlet coverage, and a smoke alarm where people sleep. Their condition follows the fittings and wall gaps the building gives it.",
    holds(row, ctx) {
      const kind = kindOf(row);
      if (row.kind !== "obligation" || row.dir !== "GAINED" || !ELECTRICAL_ROOM_KINDS.has(kind) || counterpart(ctx, row)) return false;
      const space = ctx.idOf(elementOf(row));
      const room = buildingRoom(ctx, space);
      if (!room || electricalRoomState(ctx, kind, space) !== row.fields[4]) return false;
      const drawn = ctx.shape.elements[ctx.built.back(space)];
      if (!drawn) return true;
      return drawn.kind === "room" && !hasSleepingUse(ctx.shape, drawn) && sleepingSpacesOn(ctx, room.storey).includes(space);
    },
  },
  "electrical-room-left-out": {
    words: "The importer could not keep this room as an enclosed space. The room's electrical duties go with it and the importer owes the lost room.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "LOST" || !ELECTRICAL_ROOM_KINDS.has(kindOf(row)) || counterpart(ctx, row)) return false;
      const id = ctx.idOf(elementOf(row));
      return ctx.shape.elements[id]?.kind === "room" && !buildingRoom(ctx, ctx.built.forward(id))
        && lostAt(ctx, id, ["room.no-face", "room.shares-face"]);
    },
  },
  "electrical-coverage-from-building": {
    words: "The compiled room's actual walls and outlets determine the coverage. A measured gap fails its design reference.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || kindOf(row) !== COVERAGE) return false;
      const [l, g] = [lost(ctx, row), gained(ctx, row)];
      if (!l || !g || l.fields[4] === g.fields[4]) return false;
      const space = ctx.idOf(elementOf(g));
      return electricalRoomState(ctx, COVERAGE, space) === g.fields[4];
    },
  },
  "served-side-gfci": {
    words: "The compiled fitting's own protection, breaker, served room and proximity to water determine whether the design needs shock protection.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || kindOf(row) !== "electrical.gfci") return false;
      const [l, g] = [lost(ctx, row), gained(ctx, row)];
      if (!l || !g || l.fields[4] === g.fields[4]) return false;
      const id = ctx.idOf(elementOf(g));
      const b = ctx.built.building;
      if (!b.placement.placements.some((p) => p.fitting === id)) return false;
      const misses = electricalFindingsOf(ctx).some((f) => f.id.startsWith("electrical.gfci.") && f.elementIds[0] === id);
      return g.fields[4] === (misses ? "failed" : "proven");
    },
  },
  "electrical-alarm-of-storey": {
    words: "The compiled floor has sleeping rooms. A smoke alarm on the floor leaves its hall location open, and a carbon monoxide alarm outside those rooms leaves its distance to them open.",
    holds(row, ctx) {
      const kind = kindOf(row);
      if (row.kind !== "obligation" || (kind !== SMOKE && kind !== CO) || !row.fields[0]!.includes(":level:")) return false;
      const [l, g] = [lost(ctx, row), gained(ctx, row)];
      if (!g || g.fields[4] !== "needs-input" || (l && l.fields[4] === g.fields[4])) return false;
      const storey = ctx.idOf(g.fields[2]!);
      const sleeping = sleepingSpacesOn(ctx, storey);
      if (sleeping.length === 0) return false;
      const detector = kind === SMOKE ? "smoke-detector" : "co-detector";
      const hasAlarm = ctx.built.building.fittings.some((f) => f.system === "electrical" && f.storey === storey && f.kind === detector);
      return hasAlarm && (kind === SMOKE || sleeping.some((room) => electricalDevicesIn(ctx, room, new Set([detector])).length === 0));
    },
  },
  "enclosed-electrical-finding-owned": {
    words: "A lighting or spacing finding now lands on the compiled room’s new debt, one finding for each room.",
    holds(row, ctx) {
      if (row.kind !== "unowned" || row.dir !== "LOST") return false;
      const code = row.fields[0];
      const kind = code === "electrical.receptacle.spacing" ? COVERAGE : code === "electrical.room.nolight" ? LIGHTING : null;
      if (!kind || row.fields[1] !== String(kind === COVERAGE)) return false;
      const n = Number(/unowned LOST (\d+)/.exec(row.raw)?.[1] ?? 0);
      const landed = electricalFindingsOf(ctx).filter((f) => f.id.startsWith(code + ".")).filter((f) => {
        const room = f.elementIds[0]!;
        return ctx.rows.some((r) => r.dir === "GAINED" && kindOf(r) === kind && ctx.idOf(elementOf(r)) === room
          && r.fields[4] === "failed" && REASONS["compiled-room-electrical-duty"]!.holds(r, ctx));
      });
      return n > 0 && landed.length === n;
    },
  },
  "enclosed-face-unowned": {
    words: "A finding on an enclosed face the shape has no room for has nothing of the electrical rooms to land on.",
    holds(row, ctx) {
      if (row.kind !== "unowned") return false;
      const found = ctx.ledger.unowned.filter((u) => u.code === row.fields[0]);
      const kinds = new Set<string>(CHECK_MAP[row.fields[0]!]?.kinds ?? []);
      if (found.length === 0 || kinds.size === 0) return false;
      const rooms = ctx.built.building.placement.placements;
      return found.every((u) => {
        const [room, ...fittings] = u.elementIds;
        return room !== undefined && !!buildingRoom(ctx, room) && !ctx.shape.elements[ctx.built.back(room)]
          && !ctx.ledger.obligations.some((o) => kinds.has(o.kind) && (o.elementIds.includes(room) || o.roomId === room))
          && fittings.every((id) => rooms.some((p) => p.fitting === id && p.room === room));
      });
    },
  },
  "follows-from-rows": {
    words: "A summary line is a count of the rows, and moves by exactly what the explained rows moved.",
    holds(row, ctx) {
      if (row.kind !== "summary") return false;
      const name = /^summary\.(\w+)$/.exec(row.fields[0]!)?.[1];
      if (!name) return false;
      const [from, to] = (row.fields[1] ?? "").split(" -> ").map(Number);
      const by: Record<string, number> = {};
      const add = (key: string, n: number) => void (by[key] = (by[key] ?? 0) + n);
      const CLASS: Record<string, string> = { failed: "failed", "needs-input": "needsInput", provisional: "provisional", proven: "proven", "proven-us": "provenUs" };
      for (const r of ctx.rows) {
        // (a row says how many it stands for: `unowned LOST 6`)
        const n = (r.dir === "GAINED" ? 1 : -1) * Number(/ (?:GAINED|LOST) (\d+)\t/.exec(r.raw)?.[1] ?? 1);
        if (r.kind === "obligation") {
          add("total", n);
          const c = CLASS[r.fields[5] ?? ""];
          if (c) add(c, n);
        } else if (r.kind === "unowned") add(r.fields[1] === "true" ? "unownedBlocking" : "unownedOther", n);
      }
      return to! - from! === (by[name] ?? 0);
    },
  },

  // ---- ids -----------------------------------------------------------------------------------------------------------------------------------------------------
  "id-moved": {
    words: "The building names the thing by an id of its own (it keeps no capital letters): the row is the same obligation under that id.",
    holds(row, ctx) {
      const other = counterpart(ctx, row);
      if (!other) return false;
      const [from, to] = row.dir === "LOST" ? [row, other] : [other, row];
      // (the elements of a row are listed in order: moved to the building's ids they may sort another way)
      const inOrder = (text: string) => text.split("\t").map((f, i) => (i === 1 ? f.split(",").sort().join(",") : f)).join("\t");
      const said = inOrder(moved(ctx, joined(from)));
      return said !== inOrder(joined(from)) && said === inOrder(joined(to));
    },
  },

  // ---- fittings --------------------------------------------------------------------------------------------------------------------------------------------------
  "served-room": {
    words: "The obligation names the room the building finds a fitting serving (the side of its wall it faces); it used to name the room the fitting was drawn with, or none.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || kindOf(row) !== "electrical.fitting-room") return false;
      const [l, g] = [lost(ctx, row), gained(ctx, row)];
      if (!l || !g || !same(l, g, [3])) return false;
      const placed = ctx.built.building.placement.placements.find((p) => p.fitting === ctx.built.forward(ctx.idOf(elementOf(g))));
      return !!placed && (placed.room === null ? g.fields[3] === "" : ctx.nameOf(placed.room) === g.fields[3]);
    },
  },
  "building-support": {
    words: "The building's placement says whether solid wall or ceiling holds the fitting's whole back (and whether an air outlet stands clear); the shape's own reading of its surfaces said otherwise.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || kindOf(row) !== "placement.fitting") return false;
      const [l, g] = [lost(ctx, row), gained(ctx, row)];
      if (!l || !g || !same(l, g, [4, 5])) return false;
      const placed = ctx.built.building.placement.placements.find((p) => p.fitting === ctx.built.forward(ctx.idOf(elementOf(g))));
      if (!placed) return false;
      const fails = placed.supported === false || crowded(ctx).has(placed.fitting);
      return g.fields[4] === (fails ? "failed" : "proven") && l.fields[4] !== g.fields[4];
    },
  },

  // ---- walls and openings ------------------------------------------------------------------------------------------------------------------------------------
  "opening-on-run": {
    words: "The building cuts the opening in a run of walls (pieces end to end, the wall as it is built); the shape had it on the wall that was drawn, which is one piece of the run.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || !["opening.fit", "door.size"].includes(kindOf(row))) return false;
      const [l, g] = [lost(ctx, row), gained(ctx, row)];
      if (!l || !g || !same(l, g, [1])) return false;
      // (the elements of a row are sorted: the opening is the one the obligation is named for, the wall is the other)
      const openingName = elementOf(g);
      const wallOf = (row: Row) => row.fields[1]!.split(",").find((n) => n !== openingName);
      const piece = ctx.built.building.walls.find((w) => w.openings.some((o) => o.id === ctx.idOf(openingName)))?.wall;
      const was = ctx.idOf(wallOf(l) ?? "");
      const run = runNamed(ctx, ctx.idOf(wallOf(g) ?? ""));
      return !!piece && !!run && run.walls.some((w) => w.id === piece) && run.id !== was && run.walls.some((w) => ctx.built.back(w.id) === was);
    },
  },
  "wall-in-run": {
    words: "A wall that is only a piece of a longer run in the building has no run of its own: it is asked what the run is asked.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || kindOf(row) !== "wall.fit" || row.dir !== "LOST" || counterpart(ctx, row)) return false;
      const wall = ctx.idOf(elementOf(row));
      if (runNamed(ctx, wall)) return false;
      return runs(ctx).some((run) => run.id !== wall && run.walls.some((w) => ctx.built.back(w.id) === wall));
    },
  },
  "wall-fit-after-dropped-openings": {
    words: "The wall reads better only because the importer left some of its doors and windows out of the building (see each one's own reason). It is not made ready by that: each opening left out is owed as a failed debt of its own (`house.element-kept`), so the house cannot be ready while they stay out.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || kindOf(row) !== "wall.fit") return false;
      const [l, g] = [lost(ctx, row), gained(ctx, row)];
      if (!l || !g || l.fields[4] !== "failed" || g.fields[4] !== "proven") return false;
      const run = runNamed(ctx, ctx.idOf(elementOf(g)));
      const measured = run && runLength(ctx, run.id);
      if (!run || !measured || measured.lengthMm < 50 || measured.openingsMm > measured.lengthMm * 0.75) return false;
      const dropped = droppedOn(ctx, run);
      return dropped.length > 0 && dropped.every((id) => ctx.ledger.obligations.some((o) => o.kind === "house.element-kept" && o.state === "failed" && o.elementIds[0] === ctx.built.forward(id)));
    },
  },
  "run-fit": {
    words: "A run of the building is long enough and not mostly openings, measured on its own pieces: the row says how the run stands. It does not hold where the run only passes because the importer left openings out of it (that is `wall-fit-after-dropped-openings`).",
    holds(row, ctx) {
      if (row.kind !== "obligation" || kindOf(row) !== "wall.fit") return false;
      const g = gained(ctx, row);
      if (!g) return false;
      const run = runNamed(ctx, ctx.idOf(elementOf(g)));
      const measured = run && runLength(ctx, run.id);
      if (!run || !measured) return false;
      const fails = measured.lengthMm < 50 || (measured.openings > 0 && measured.openingsMm > measured.lengthMm * 0.75);
      const before = lost(ctx, row);
      if (before && before.fields[4] === "failed" && g.fields[4] === "proven" && droppedOn(ctx, run).length > 0) return false;
      return g.fields[4] === (fails ? "failed" : "proven");
    },
  },

  // ---- rooms ------------------------------------------------------------------------------------------------------------------------------------------------------
  "no-enclosed-room": {
    words: "No space the walls close in matches the room drawn (the importer's own loss `room.no-face`), so the building has no room there and owes nothing about it. The importer's loss is owed instead (`house.element-kept`).",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "LOST" || !ROOM_KINDS.has(kindOf(row)) || counterpart(ctx, row)) return false;
      const id = ctx.idOf(elementOf(row));
      const el = ctx.shape.elements[id];
      return !!el && el.kind === "room" && !buildingRoom(ctx, ctx.built.forward(id)) && lostAt(ctx, id, ["room.no-face"]);
    },
  },
  "room-shares-face": {
    words: "The room drawn stands in the same closed-in space as another room, and the building keeps one room to a space (the importer's own loss `room.shares-face`): it has no room of this one's, and owes nothing about it. The importer's loss is owed instead (`house.element-kept`).",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "LOST" || !ROOM_KINDS.has(kindOf(row)) || counterpart(ctx, row)) return false;
      const id = ctx.idOf(elementOf(row));
      const el = ctx.shape.elements[id];
      return !!el && el.kind === "room" && !buildingRoom(ctx, ctx.built.forward(id)) && lostAt(ctx, id, ["room.shares-face"]);
    },
  },
  "enclosed-face": {
    words: "The walls enclose a space the drawing named no room for: the building has a room there, and it owes what a room owes.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "GAINED" || !ROOM_KINDS.has(kindOf(row)) || counterpart(ctx, row)) return false;
      const id = ctx.idOf(elementOf(row));
      return !!buildingRoom(ctx, id) && !ctx.shape.elements[ctx.built.back(id)] && (kindOf(row) !== "hvac.room-supply" || supplyRowHolds(ctx, row));
    },
  },
  "faces-do-not-overlap": {
    words: "The building's rooms are the faces the walls cut the storey into: none overlaps another, where two of the drawn rooms did.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || kindOf(row) !== "room.overlap") return false;
      const [l, g] = [lost(ctx, row), gained(ctx, row)];
      if (!l || !g || !same(l, g, [4, 5]) || l.fields[4] !== "failed" || g.fields[4] !== "proven") return false;
      const room = ctx.built.building.rooms.find((r) => r.space === ctx.idOf(elementOf(g)) && r.part === "own");
      if (!room) return false;
      return !ctx.built.building.rooms.some((o) => o !== room && o.part === "own" && o.storey === room.storey && roomsOverlap2D(room.ring.map((p) => ({ x: p.x / 10, y: p.y / 10 })), o.ring.map((p) => ({ x: p.x / 10, y: p.y / 10 }))));
    },
  },
  "storey-without-stair": {
    words: "No stair joins this floor to a floor with an entrance, so a person cannot get here: the room waits for that stair before its own path is judged. The building's stairs, joined floor to floor from the floors with an entrance, do not include this floor.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || kindOf(row) !== "room.way-in") return false;
      const [l, g] = [lost(ctx, row), gained(ctx, row)];
      if (!l || !g || !sameMoved(ctx, l, g, [4, 5]) || g.fields[4] !== "needs-input") return false;
      const room = buildingRoom(ctx, ctx.idOf(elementOf(g)));
      return !!room && plainWalk(ctx).unjoined.has(room.storey);
    },
  },
  "room-path-from-entrance": {
    words: "Whether a person can walk here from an outside door is found from the building's doors, the open edges between rooms made to be open to each other, and the stairs that stand over each other. A bedroom, bathroom or powder room is not walked through where it is open to the next room.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || kindOf(row) !== "room.way-in") return false;
      const [l, g] = [lost(ctx, row), gained(ctx, row)];
      if (!l || !g || !sameMoved(ctx, l, g, [4, 5]) || l.fields[4] === g.fields[4]) return false;
      const space = ctx.idOf(elementOf(g));
      const room = buildingRoom(ctx, space);
      if (!room) return false;
      const walk = plainWalk(ctx);
      if (walk.unjoined.has(room.storey)) return false;
      const bedroom = ctx.built.building.labels.some((x) => x.space === space && x.use === "bedroom");
      const walkable = walk.reached.has(space) && !walk.shutOpen.has(space) && (!bedroom || walk.withDoor.has(space));
      return g.fields[4] === (walkable ? "proven" : "failed");
    },
  },
  "stair-open-passage": {
    words: "The stair room has no door but is joined to the room beside it by an edge with no wall, which now counts as a way onto the floor; the drawing counted doors only.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || kindOf(row) !== "stair.connection" || elementOf(row) === "") return false;
      const [l, g] = [lost(ctx, row), gained(ctx, row)];
      if (!l || !g || !sameMoved(ctx, l, g, [4, 5]) || l.fields[4] !== "failed" || g.fields[4] !== "proven") return false;
      const space = ctx.idOf(elementOf(g));
      const walk = plainWalk(ctx);
      return !walk.withDoor.has(space) && walk.openPassage.has(space);
    },
  },
  "no-planned-stair": {
    words: "The building planned no stair in this room (it is too small for the flight it needs), so its steps cannot be measured and it says so; the drawn room had a plan.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || !["stair.rise", "stair.run"].includes(kindOf(row))) return false;
      const [l, g] = [lost(ctx, row), gained(ctx, row)];
      if (!l || !g || g.fields[4] !== "failed" || l.fields[4] === "failed") return false;
      const room = ctx.built.building.rooms.find((r) => r.space === ctx.idOf(elementOf(g)) && r.part === "own");
      if (!room) return false;
      const ring = room.ring.map((p) => ({ x: p.x / 10, y: p.y / 10 }));
      return !ctx.built.building.stairs.some((s) => s.rect.length > 0 && (s.lowerStorey === room.storey || s.upperStorey === room.storey) && pointInPolygon({ x: s.rect.reduce((n, p) => n + p.x, 0) / s.rect.length / 10, y: s.rect.reduce((n, p) => n + p.y, 0) / s.rect.length / 10 }, ring));
    },
  },
  "opening-left-out": {
    words: "The importer left the opening out of the building, and says why in its own record (`opening.dropped`: it overlaps another opening, it reaches past its wall, it does not fit its wall; or `opening.no-wall`: the wall it was set in did not come across). The building has no opening there and owes nothing about it; the importer's loss is owed instead (`house.element-kept`).",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "LOST" || !["opening.fit", "door.size"].includes(kindOf(row)) || counterpart(ctx, row)) return false;
      const id = ctx.idOf(elementOf(row));
      const el = ctx.shape.elements[id];
      return !!el && (el.kind === "door" || el.kind === "window") && !ctx.built.building.walls.some((w) => w.openings.some((o) => o.id === ctx.built.forward(id))) && lostAt(ctx, id, ["opening.dropped", "opening.no-wall"]);
    },
  },
  "wall-not-in-building": {
    words: "No piece of the building comes from this drawn wall (the importer left it out, or it is a line and not a wall), so the building has no wall there and owes nothing about it.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "LOST" || kindOf(row) !== "wall.fit" || counterpart(ctx, row)) return false;
      const id = ctx.idOf(elementOf(row));
      const el = ctx.shape.elements[id];
      return !!el && el.kind === "wall" && !ctx.built.building.walls.some((w) => ctx.built.back(w.wall) === id);
    },
  },
  "no-room-on-storey": {
    words: "No room of the building stands on this storey (its walls close round none), so the storey is held to the living-space ceiling as any storey with no room is.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "GAINED" || kindOf(row) !== "room.ceiling-target" || !row.fields[0]!.startsWith("room.ceiling-target:level:")) return false;
      const storey = ctx.idOf(row.fields[0]!.slice("room.ceiling-target:level:".length));
      return ctx.built.building.storeys.some((s) => s.id === storey) && !ctx.built.building.rooms.some((r) => r.part === "own" && r.storey === storey);
    },
  },
  "bed-in-face": {
    words: "A bed stands inside the building's room, which is not where the drawn room's outline put it: a room people sleep in owes what a bedroom owes, whatever it is called.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "GAINED" || !ROOM_KINDS.has(kindOf(row)) || counterpart(ctx, row)) return false;
      const id = ctx.idOf(elementOf(row));
      const room = buildingRoom(ctx, id);
      const el = ctx.shape.elements[ctx.built.back(id)];
      if (!room || !el || el.kind !== "room") return false;
      const ring = ringOf(room.ring);
      const bed = (k: string) => ["bed-twin", "bed-queen", "bed-king", "crib"].includes(k);
      return !hasSleepingUse(ctx.shape, el)
        && ctx.built.building.furniture.some((f) => f.storey === room.storey && bed(f.kind) && pointInPolygon({ x: f.at.x / 10, y: f.at.y / 10 }, ring))
        && (kindOf(row) !== "hvac.room-supply" || supplyRowHolds(ctx, row));
    },
  },
  "left-out-owed": {
    words: "The importer's own record says it left this out of the building, or made it something else than the drawing (a room it redefined by its walls, a roof it made again, a space it made a room of, a line it drew); the ledger owes each as a failed debt (`house.element-kept`), so that a house cannot read better for having lost something.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "GAINED" || kindOf(row) !== "house.element-kept" || counterpart(ctx, row) || row.fields[4] !== "failed") return false;
      // an element's debt is named for it (`house.element-kept:el:<id>`); a floor's for the kind of loss and the floor (`house.element-kept:<code>:<storey>`)
      const whole = row.fields[0]!.split(":");
      if (whole[1] === "el") {
        // (the debt is in the building's id: the drawing's is the one the importer's record uses)
        const id = ctx.built.back(ctx.idOf(elementOf(row)));
        return !!ctx.shape.elements[id] && ctx.losses.some((l) => l.at === `elements/${id}` && isOwedLoss(l.code));
      }
      const [, code, storey] = whole;
      const level = ctx.built.back(ctx.idOf(storey ?? ""));
      return !!code && isOwedLoss(code) && ctx.losses.some((l) => l.code === code &&
        (level === "house" ? l.at === "house" : [`storeys/${level}`, `levels/${level}`].includes(l.at)));
    },
  },
  "landing-on-building-stair": {
    words: "The landings are measured on the flights the building laid in the room, the stair its own planner made; the drawn room's plan differs, or the shape planned none.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || kindOf(row) !== "stair.landing") return false;
      const g = gained(ctx, row);
      if (!g) return false;
      const plan = landingsOf(ctx, ctx.idOf(elementOf(g)));
      if (!plan) return false;
      const needFoot = plan.kind === "straight" ? 900 : 500;
      const needTop = plan.kind === "straight" ? 900 : 750;
      const fails = plan.footMm < needFoot - 1 || plan.topMm < needTop - 1;
      const before = lost(ctx, row);
      return g.fields[4] === (fails ? "failed" : "proven") && (row.dir === "GAINED" || (!!before && before.fields[4] !== g.fields[4]));
    },
  },
  "walls-of-one-run": {
    words: "Two walls of the drawing that lie end to end are one wall of the building, named once: the run owes each debt once, and it is not met until both pieces meet it.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "LOST" || counterpart(ctx, row)) return false;
      // (the wall a debt is about is the element it is named for, or, for a wall-line, the first of its elements)
      const wall = ctx.idOf(elementOf(row) || row.fields[1]!.split(",")[0]!);
      const el = ctx.shape.elements[wall];
      if (!el || el.kind !== "wall") return false;
      const run = runOfDrawn(ctx, wall);
      if (!run || run.walls.every((w) => ctx.built.back(w.id) === wall)) return false;
      return ctx.ledger.obligations.some((o) => o.kind === kindOf(row) && o.elementIds.includes(run.id));
    },
  },

  // ---- structure: what the compiler's structure product says (`building.structure`, the physical members), read here as it is, never through the ledger's facts -----------------------------------------------
  "bearing-kind-retired": {
    words: "`structure.bearing-declared` is retired (#slice 3): a wall carries load because of what rests on it, so there is nothing to declare. What the wall owes is a way down, a footing and a header over each opening, and the building's structure says which walls carry (`bearing`): a wall it finds carrying owes those debts in the ledger, and one it does not has nothing resting on it.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "LOST" || kindOf(row) !== "structure.bearing-declared") return false;
      const wall = ctx.idOf(elementOf(row));
      const pieces = piecesOf(ctx, wall);
      if (pieces.length === 0) return true;
      const carries = pieces.some((p) => ctx.built.building.bearing.includes(p));
      if (!carries) return true;
      const run = runOfDrawn(ctx, wall)?.id ?? ctx.built.forward(wall);
      return ctx.ledger.obligations.some((o) => ["structure.load-path", "structure.footing", "structure.lateral-bracing", "structure.lintel"].includes(o.kind) && o.elementIds.includes(run));
    },
  },
  "structure-not-in-building": {
    words: "The building's structure has no entry for what this debt was about (a wall nothing rests on, an opening in a wall that does not carry, a roof or a space the importer left out, a line of walls the building does not make): the debt is not owed.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "LOST" || !STRUCTURE_KINDS.has(kindOf(row)) || counterpart(ctx, row)) return false;
      return !structureMeasure(ctx, row);
    },
  },
  "structure-of-the-building": {
    words: "The building's structure has an entry for this (a span, a footing, a header, a line of braced walls, a stair's opening), and the state of the debt is what the entry says: it is met when its own numbers are, and the debt is named by what the building holds.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "GAINED" || !STRUCTURE_KINDS.has(kindOf(row))) return false;
      return structureStates(ctx, row);
    },
  },
  "replaced-by-structure": {
    words: "The same debt, as the building's structure says it: the old figure and state were the shape's own reading, and the building's entry gives this one (the row it is the other half of is explained as the building's).",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "LOST" || !STRUCTURE_KINDS.has(kindOf(row))) return false;
      const g = counterpart(ctx, row);
      return !!g && structureStates(ctx, g);
    },
  },
  "stair-opening-by-flight": {
    words: "The floor opening a stair climbs through is named by the stair room the flight starts in (the building's stairs say which), where the shape named the room above, whose floor it opens in.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "LOST" || kindOf(row) !== "structure.stair-opening-support") return false;
      const upper = ctx.idOf(elementOf(row));
      const g = ctx.rows.find((o) => o.kind === "obligation" && o.dir === "GAINED" && kindOf(o) === "structure.stair-opening-support" && o.fields[1]!.split(",").map((n) => ctx.idOf(n)).includes(ctx.built.forward(upper)));
      return !!g && structureStates(ctx, g);
    },
  },
  "span-finding-owned": {
    words: "A floor-span finding the shape's debts left unowned now lands on the span of the space the building has.",
    holds(row, ctx) {
      if (row.kind !== "unowned" || row.dir !== "LOST") return false;
      return ctx.ledger.obligations.some((o) => ["structure.floor-span", "structure.roof-span", "structure.roof-edge-support"].includes(o.kind) && o.findings.some((f) => f.startsWith(row.fields[0]!)));
    },
  },
  "owned-by-enclosed-supply": {
    words: "The finding is that a conditioned room has no supply register, about a room the building has and the drawing had not (a space the walls close in): it now lands on that room's supply obligation instead of standing unowned, one finding for each such room.",
    holds(row, ctx) {
      if (row.kind !== "unowned" || row.dir !== "LOST" || row.fields[0] !== "hvac.room.no-supply") return false;
      const n = Number(/unowned LOST (\d+)/.exec(row.raw)?.[1] ?? 0);
      const landed = ctx.ledger.obligations.filter((o) => o.kind === "hvac.room-supply" && o.state === "failed" && o.findings.some((f) => f.startsWith(row.fields[0]!)) && !ctx.shape.elements[ctx.built.back(o.elementIds[0]!)]);
      return n > 0 && landed.length >= n;
    },
  },
  "fixture-left-out": {
    words: "The importer left the fixture out of the building (its own record: `fixture.outside-space`, or another loss the ledger owes), so the building has no fixture there and owes nothing about it; the debt for leaving it out is the ledger's instead.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "LOST" || !PLUMBING_KINDS.test(kindOf(row)) || counterpart(ctx, row)) return false;
      const id = ctx.idOf(elementOf(row));
      const el = ctx.shape.elements[id];
      return !!el && el.kind === "plumbing.fixture" && !buildingFixture(ctx, id) && owedLeftOut(ctx, id) !== null;
    },
  },
  "stack-of-the-building": {
    words: "A stack is one thing of the building that crosses its storeys (the importer made one of the drawn stacks that stand over each other, or renamed one `stack_<name>`): its debts are written once for it, in the building's name, where the drawing had one for each drawn stack. The same debt stands, with the same state.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || !/^plumbing\.stack-(base|continuity|placement|roof|size)$/.test(kindOf(row))) return false;
      const here = row.dir === "LOST" ? ctx.idOf(elementOf(row)) : null;
      if (row.dir === "LOST") {
        const name = here ? buildingStackOf(ctx, here) : null;
        if (!name) return false;
        const g = ctx.rows.find((o) => o.kind === "obligation" && o.dir === "GAINED" && kindOf(o) === kindOf(row) && ctx.idOf(elementOf(o).split("@")[0]!) === name);
        return !!g && same(row, g, [0, 1, 2]);
      }
      const name = ctx.idOf(elementOf(row).split("@")[0]!);
      const drawn = Object.values(ctx.shape.elements).filter((e) => e.kind === "plumbing.stack" && buildingStackOf(ctx, e.id) === name).map((e) => e.id);
      return drawn.some((d) => ctx.rows.some((o) => o.kind === "obligation" && o.dir === "LOST" && kindOf(o) === kindOf(row) && ctx.idOf(elementOf(o)) === d && same(o, row, [0, 1, 2])));
    },
  },
  "no-heater-line": {
    words: "The house's water heater is not in the building (the importer left it out, and the ledger owes that), so no hot line traces to a source: how long a fixture waits for hot water cannot be measured, and the debt waits for an answer instead of being proven.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || kindOf(row) !== "plumbing.hot-water-wait") return false;
      const [l, g] = [lost(ctx, row), gained(ctx, row)];
      if (!l || !g || l.fields[4] !== "proven" || g.fields[4] !== "needs-input") return false;
      const heaters = Object.values(ctx.shape.elements).filter((e) => e.kind === "plumbing.fixture" && (e as { fixtureType?: string }).fixtureType === "water-heater");
      return heaters.length > 0 && heaters.every((h) => !buildingFixture(ctx, h.id) && owedLeftOut(ctx, h.id) !== null) && !ctx.built.building.fixtures.some((f) => f.kind === "water-heater");
    },
  },
  "bathroom-incomplete": {
    words: "No bathroom of the building has a toilet, a basin and a shower or bath standing in it, where the drawing had one: the room is not the room the drawing had (the importer found no space for it, or shares it with another, or redefined it by its walls, so its fixtures stand in another) or a fixture in it was left out, and the ledger owes each, so the dwelling's bathroom fails.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "GAINED" || row.fields[0] !== "plumbing.room-fixtures:house:bathroom" || row.fields[4] !== "failed") return false;
      if (hasCompleteBathroom(ctx)) return false;
      // every bathroom the drawing completed is one the building lost, for a reason the ledger owes
      const els = Object.values(ctx.shape.elements);
      const drawn = els.filter((e) => e.kind === "room" && (e as { roomType?: string }).roomType === "bathroom") as unknown as { id: string; levelId: string; polygon: { x: number; y: number }[] }[];
      const fixtures = els.filter((e) => e.kind === "plumbing.fixture") as unknown as { id: string; levelId: string; fixtureType: string; position: { x: number; y: number } }[];
      const inside = (r: (typeof drawn)[number], kinds: string[]) => fixtures.filter((f) => f.levelId === r.levelId && kinds.includes(f.fixtureType) && pointInPolygon(f.position, r.polygon));
      const completeDrawn = drawn.filter((r) => inside(r, ["toilet"]).length > 0 && inside(r, ["lavatory"]).length > 0 && inside(r, ["shower", "bathtub"]).length > 0);
      return completeDrawn.length > 0 && completeDrawn.every((r) => owedLeftOut(ctx, r.id) !== null || fixtures.some((f) => f.levelId === r.levelId && pointInPolygon(f.position, r.polygon) && !buildingFixture(ctx, f.id) && owedLeftOut(ctx, f.id) !== null));
    },
  },
  "bathroom-asked-of-enclosed-bedroom": {
    words: "The drawing had no room people sleep in, so the dwelling asked for no bathroom; the walls enclose a space the drawing named no room for (the importer made it a room, owed as `face.no-room`) with a bed standing in it, and the building has no complete bathroom, so the dwelling's bathroom is asked of it and fails.",
    holds(row, ctx) {
      if (row.kind !== "obligation" || row.dir !== "GAINED" || row.fields[0] !== "plumbing.room-fixtures:house:bathroom" || row.fields[4] !== "failed" || lost(ctx, row)) return false;
      if (hasCompleteBathroom(ctx)) return false;
      const b = ctx.built.building;
      const beds = new Set(["bed-twin", "bed-queen", "bed-king", "crib"]);
      const sleepsIn = (room: (typeof b.rooms)[number]) => b.furniture.some((f) => f.storey === room.storey && beds.has(f.kind) && pointInPolygon({ x: f.at.x / 10, y: f.at.y / 10 }, ringOf(room.ring)));
      const made = b.rooms.filter((r) => r.part === "own" && !ctx.shape.elements[ctx.built.back(r.space)] && sleepsIn(r));
      const drawnSleeping = Object.values(ctx.shape.elements).some((e) => e.kind === "room" && ((e as { roomType?: string }).roomType === "bedroom" || hasSleepingUse(ctx.shape, e as never)));
      return made.length > 0 && !drawnSleeping && ctx.ledger.obligations.some((o) => o.kind === "house.element-kept" && o.state === "failed" && o.id.startsWith("house.element-kept:face.no-room:"));
    },
  },
  "owned-by-enclosed-face": {
    words: "The finding is about a room the building has and the drawing had not: it now lands on that room's cover obligation instead of standing unowned.",
    holds(row, ctx) {
      if (row.kind !== "unowned" || row.dir !== "LOST") return false;
      return ctx.ledger.obligations.some((o) => o.kind === "roof.coverage" && o.state === "failed" && o.findings.some((f) => f.startsWith(row.fields[0]!)) && !ctx.shape.elements[ctx.built.back(o.elementIds[0]!)]);
    },
  },
};

/** The first reason that holds for the row, or null. */
export function explain(row: Row, ctx: Ctx): string | null {
  for (const [name, reason] of Object.entries(REASONS)) if (reason.holds(row, ctx)) return name;
  return null;
}
