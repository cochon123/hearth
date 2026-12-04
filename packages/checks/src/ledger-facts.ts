/**
 * What the readiness ledger measures on a building (`@hearth/rules` building-facts.ts): the same facts the checks judge, handed over as plain data so the ledger's generators compare numbers and
 * measure nothing themselves. Made once for each building (the building is made once for each document, `buildingOfDoc`), by the very functions the findings are made with.
 */
import { plumbingFacts, type ResolvedBuilding } from "@hearth/compiler";
import { electricalLedgerFacts } from "./electrical";
import { pointInPolygon } from "@hearth/engine/src/core/geometry/polygons";
import { isConditionedFact } from "@hearth/engine/src/systems/hvac/load-core";
import { beamTouchesRoom, type FittingFact, type LedgerFacts, type LedgerStair, type StructureFacts, type OpeningFacts, type RoomFacts, type StoreyFacts, type WallFacts } from "@hearth/rules";
import { circulationOf, requiredCeilingMm, roomsOverlap2D } from "./architecture";
import { CheckContext, finishedCeilingForRoomMm, mm, point, type RoomFact } from "./context";
import { registerPlacementIssues } from "./placement";
import { roomClearWidthMm } from "./room-norms";
import { wallRuns, openingOnRun } from "./runs";
import { beamEnd } from "./beam-seats";
import { roofRegionIds } from "./roof-regions";
import { roomLeavesFloorUncovered } from "./spatial";
import { LINTEL_MIN_BEARING_MM } from "@hearth/engine/src/core/structure/lintel";
import { MIN_BEAM_WIDTH_MM } from "@hearth/engine/src/core/structure/sizing";

const cache = new WeakMap<ResolvedBuilding, LedgerFacts>();

/** A bed or a crib: a room with one standing in it is a room people sleep in. */
const SLEEPING_FURNISHINGS: ReadonlySet<string> = new Set(["bed-twin", "bed-queen", "bed-king", "crib"]);

export function ledgerFactsOf(building: ResolvedBuilding): LedgerFacts {
  let facts = cache.get(building);
  if (!facts) {
    facts = measure(building);
    cache.set(building, facts);
  }
  return facts;
}

/**
 * The stair the building planned in this room: the one that leaves or arrives on its storey and whose middle stands inside it, with the floor left at each end of its flight, measured on the
 * flights the compiler laid (they run along `up`, from the first riser to the last, inside the clear rectangle of the room).
 */
function stairIn(building: ResolvedBuilding, room: RoomFact): LedgerStair | null {
  const stair = building.stairs.find((s) => {
    if (s.lowerStorey !== room.levelId && s.upperStorey !== room.levelId) return false;
    if (s.rect.length === 0) return false;
    const at = { x: s.rect.reduce((n, p) => n + p.x, 0) / s.rect.length, y: s.rect.reduce((n, p) => n + p.y, 0) / s.rect.length };
    return pointInPolygon(point(at), room.polygon);
  });
  if (!stair) return null;
  const first = stair.flights[0];
  const along = (ring: readonly { x: number; y: number }[], up: { x: number; y: number }) => {
    const u = ring.map((p) => p.x * up.x + p.y * up.y);
    return { low: Math.min(...u), high: Math.max(...u) };
  };
  let footMm = 0;
  let topMm = 0;
  if (first) {
    const run = along(stair.rect, first.up);
    const one = along(first.ring, first.up);
    footMm = mm(one.low - run.low);
    if (stair.kind === "straight") topMm = mm(run.high - one.high);
    else {
      // a turn: the arrival is the platform at the low end of the flight that comes back, from the floor's edge to its last riser
      const back = stair.flights[1];
      topMm = back ? mm(along(back.ring, first.up).low - run.low) : 0;
    }
  }
  return { riserMm: mm(stair.riser), goingMm: mm(stair.going), kind: stair.kind, footMm, topMm };
}

/** The registers the building gives a room and the mini-split heads in it (`hvac` fittings, where each is placed). */
function supplyOf(building: ResolvedBuilding, room: RoomFact): { registers: string[]; heads: string[] } {
  const placed = new Map(building.placement.placements.map((p) => [p.fitting, p]));
  const hvac = building.fittings.filter((f) => f.system === "hvac" && f.storey === room.levelId);
  return {
    registers: hvac.filter((f) => f.kind.startsWith("supply") && placed.get(f.fitting)?.room === room.id).map((f) => f.fitting).sort(),
    heads: hvac.filter((f) => f.kind === "mini-split-indoor" && placed.get(f.fitting)?.room === room.id).map((f) => f.fitting).sort(),
  };
}

function stairAccess(missing: "up" | "down" | undefined): StoreyFacts["stairAccess"] {
  return missing ? `missing-${missing}` : "stacked";
}

function measure(building: ResolvedBuilding): LedgerFacts {
  const c = new CheckContext(building);
  // an air outlet crowded by another, or covered by furniture, is named by the heating check's own findings
  const outside = new Set(building.outside);
  const crowded = new Set(registerPlacementIssues(c).flatMap((issue) => issue.elementIds));
  const fittings = new Map(
    building.placement.placements.map((p): [string, FittingFact] => [p.fitting, { id: p.fitting, system: p.system, storey: p.storey, room: p.room, wall: p.wall, outside: p.wall !== null && outside.has(p.wall), support: p.support, supported: p.supported, clear: !crowded.has(p.fitting) }]),
  );

  const walk = circulationOf(c);
  const sleeps = (room: RoomFact) =>
    building.furniture.some((f) => f.storey === room.levelId && SLEEPING_FURNISHINGS.has(f.kind) && pointInPolygon(point(f.at), room.polygon));
  const rooms = new Map<string, RoomFacts>();
  for (const room of c.rooms) {
    const level = c.levels.find((l) => l.id === room.levelId)!;
    const sleeping = sleeps(room);
    const roomType = room.roomType;
    const required = requiredCeilingMm({ ...room, roomType: sleeping ? "bedroom" : roomType });
    rooms.set(room.id, {
      id: room.id,
      storey: room.levelId,
      roomType,
      name: room.name ?? "",
      intent: room.intent,
      sleeping,
      conditioned: room.intent !== "open-to-sky" && (isConditionedFact({ roomType }) || sleeping),
      areaMm2: room.areaMm2,
      clearWidthMm: roomClearWidthMm(room.polygon),
      overlaps: c.rooms.filter((o) => o.id !== room.id && o.levelId === room.levelId && o.polygon.length >= 3 && room.polygon.length >= 3 && roomsOverlap2D(room.polygon, o.polygon)).map((o) => o.id),
      floorCovered: !roomLeavesFloorUncovered(c, room),
      ceilingClearMm: finishedCeilingForRoomMm(c, level, room) - level.elevationMm,
      ceilingRequiredMm: required,
      beamOver: building.beams.some((b) => b.storey === room.levelId && beamTouchesRoom(point(b.a), point(b.b), mm(b.width), room.polygon)),
      doors: [...walk.doorRooms.values()].filter((near) => near.some((r) => r.id === room.id)).length,
      openPassage: walk.roomsWithOpenPassage.has(room.id),
      openToNeighbour: walk.shutRoomsOpen.has(room.id),
      judged: walk.judged.has(room.id),
      reached: walk.reached.has(room.id),
      stair: roomType === "stair" ? stairIn(building, room) : null,
      supply: supplyOf(building, room),
      fixtures: building.fixtures.filter((f) => f.storey === room.levelId && pointInPolygon(point(f.at), room.polygon)).map((f) => f.kind).sort(),
    });
  }
  const bedrooms = [...rooms.values()].filter((r) => r.roomType === "bedroom" || r.sleeping).sort((a, b) => b.areaMm2 - a.areaMm2 || (a.id < b.id ? -1 : 1));

  const storeys: StoreyFacts[] = [...c.levels]
    .sort((a, b) => a.elevationMm - b.elevationMm)
    .map((level) => ({
      id: level.id,
      name: level.name,
      elevationMm: level.elevationMm,
      emptyCeilingClearMm: finishedCeilingForRoomMm(c, level, null) - level.elevationMm,
      stairAccess: walk.entryLevels.has(level.id) ? "entry" : stairAccess(walk.levelsWithoutStair.get(level.id)),
      stairRooms: c.rooms.filter((r) => r.levelId === level.id && r.roomType === "stair").length,
    }));

  // A wall the model cut into pieces is one wall: a run of pieces end to end. Its length and the openings cut along it are what a wall is asked about, and a piece keeps the id of the run it is in.
  const runs = wallRuns(c.walls);
  const runOf = new Map(runs.flatMap((run) => run.walls.map((w): [string, (typeof runs)[number]] => [w.id, run])));
  const walls = new Map<string, WallFacts>();
  const openings = new Map<string, OpeningFacts>();
  for (const run of runs) {
    const cut = c.openings.filter((o) => runOf.get(o.wallId) === run);
    walls.set(run.id, { id: run.id, pieces: run.walls.map((w) => w.id), storey: run.levelId, lengthMm: run.lengthMm, openingsMm: cut.reduce((n, o) => n + o.widthMm, 0), openings: cut.length });
    for (const o of cut) {
      const span = openingOnRun(run, o);
      openings.set(o.id, { id: o.id, kind: o.kind, wall: run.id, storey: o.levelId, style: o.doorType, widthMm: o.widthMm, heightMm: o.heightMm, marginMm: span ? Math.min(span.start, run.lengthMm - span.end) : 0 });
    }
  }

  const runIdOf = new Map([...walls.values()].flatMap((run) => run.pieces.map((piece): [string, string] => [piece, run.id])));
  return { electrical: electricalLedgerFacts(c), plumbing: { context: plumbingFacts(building), publicSewer: building.house.site?.waste === "sewer" }, fittings, rooms, storeys, walls, openings, structure: structureOf(building, (piece) => runIdOf.get(piece) ?? piece), masterBedroom: bedrooms[0]?.id ?? null };
}

const tenths = (n: number): number => n / 10;
const inRing = (ring: readonly { x: number; y: number }[], p: { x: number; y: number }): boolean => {
  let inside = false;
  for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
    const a = ring[i]!, b = ring[j]!;
    if (a.y > p.y !== b.y > p.y && p.x < ((b.x - a.x) * (p.y - a.y)) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
};
const widthOf = (o: { a: { x: number; y: number }; b: { x: number; y: number } }): number => Math.hypot(o.b.x - o.a.x, o.b.y - o.a.y);

/**
 * The building's structure as plain data: the compiler's `structure` product, its beams and posts, and the footings the lowest storey's carrying and outside walls and its posts on the ground make.
 * A wall is named by its run (`runOf`), as everywhere else in the ledger.
 */
function structureOf(building: ResolvedBuilding, runOf: (piece: string) => string): StructureFacts {
  const st = building.structure;
  const aboveOf = new Map(st.storeys.map((x) => [x.storey, x.above] as const));
  const storeyHeight = new Map(building.storeys.map((x) => [x.id, tenths(x.top - x.floor)] as const));
  const wallOf = new Map(building.walls.map((w) => [w.wall, w] as const));
  const bearing = new Set(st.bearing.map((b) => b.wall));
  const lowest = [...building.storeys].sort((a, b) => a.floor - b.floor || (a.id < b.id ? -1 : 1))[0];
  const sizeOf = (n: number) => Math.round(n * 100) / 100;

  // the footings are the physical members the compiler laid (`foundation/strip/<wall>`, `foundation/pad/<post>`): their width is what the engine's sizing asked of what they carry
  const footings: StructureFacts["footings"] = [];
  if (lowest) {
    const above = aboveOf.get(lowest.id) ?? building.storeys.length - 1;
    for (const m of building.physicalStructure.members) {
      if (m.kind === "strip-footing") {
        const wall = m.id.slice("foundation/strip/".length);
        footings.push({ id: runOf(wall), kind: "strip", storey: m.storey, sizeMm: tenths(m.width), carried: bearing.has(wall) ? above + 1 : 1 });
      } else if (m.kind === "pad-footing") footings.push({ id: m.id.slice("foundation/pad/".length), kind: "pad", storey: m.storey, sizeMm: tenths(m.width), carried: above + 1 });
    }
  }

  const openings: StructureFacts["openings"] = [];
  const headerSeats = new Map(building.physicalStructure.members.filter((m) => m.kind === "header").map((m) => [m.id, m.headerSeats]));
  const lintelOf = new Map(st.lintels.map((l) => [l.opening, l] as const));
  for (const w of building.walls) {
    if (!bearing.has(w.wall)) continue;
    for (const o of w.openings) {
      const l = lintelOf.get(o.id);
      const seats = l && headerSeats.get(l.id);
      openings.push({
        opening: o.id,
        wall: runOf(w.wall),
        storey: w.storey,
        widthMm: tenths(widthOf(o)),
        header: l && l.material !== null && l.depth !== null
          ? { material: l.material, depthMm: tenths(l.depth), bearingMm: tenths(l.bearing), requiredBearingMm: seats ? tenths(seats.required) : Math.max(tenths(l.bearing), LINTEL_MIN_BEARING_MM), measuredBearingMm: { a: tenths(seats?.a ?? 0), b: tenths(seats?.b ?? 0) }, minDepthMm: tenths(l.minimumDepth), aboveWall: l.z1 !== null && l.z1 > (wallOf.get(l.wall)?.z1 ?? Infinity) }
          : null,
      });
    }
  }

  // a roof the building cut into regions is named by its region (`<roof>/<n>`); a roof of one region is the roof itself, the id a person can select
  const roofIds = roofRegionIds(building);
  // a floor is spanned by the space the walls enclose: its product is `room/<space>`, and the space is the id the ledger names a room by
  const spaceOfRoom = (region: string): string => building.rooms.find((r) => r.id === region)?.space ?? region;
  // a void (a double-height space) is a hole in the floor over it too: it is named by its space
  const voidSpace = (o: { source: string[] }): string | null => o.source.find((s) => s.startsWith("spaces/"))?.slice("spaces/".length) ?? null;
  // the floor opening a stair climbs through is named by the flight it belongs to: the stair room it starts in (the flight's own, on the storey below), with the room above whose floor it opens in beside it
  const stairRooms = (o: { storey: string; ring: readonly { x: number; y: number }[] }): { lower: string; upper: string } | null => {
    const at = { x: o.ring.reduce((n, p) => n + p.x, 0) / (o.ring.length || 1), y: o.ring.reduce((n, p) => n + p.y, 0) / (o.ring.length || 1) };
    const flight = building.stairs.find((s) => s.upperStorey === o.storey && s.rect.length > 0 && inRing(s.rect, at));
    const upper = building.rooms.find((r) => r.part === "own" && r.storey === o.storey && inRing(r.ring, at));
    const lower = flight ? building.rooms.find((r) => r.part === "own" && r.storey === flight.lowerStorey && inRing(r.ring, at)) : undefined;
    return lower && upper ? { lower: lower.space, upper: upper.space } : null;
  };
  return {
    carrying: [...new Set(st.bearing.map((b) => runOf(b.wall)))].sort(),
    loadPaths: st.loadPaths.map((v) => ({ element: v.kind === "wall" ? runOf(v.element) : v.element, kind: v.kind, storey: v.storey, unsupportedMm: v.unsupported === null ? null : tenths(v.unsupported), nothingBelow: v.nothingBelow, supported: v.supported })),
    footings,
    spans: st.spans.map((v) => ({ region: v.kind === "roof" ? roofIds.get(v.region)! : spaceOfRoom(v.region), kind: v.kind, storey: v.storey, spanMm: tenths(v.span), limitMm: tenths(v.limit), ok: v.ok })),
    roofEdges: st.roofEdges.map((v) => ({ roof: roofIds.get(v.roof)!, storey: v.storey, ok: v.ok, unsupportedMm: tenths(v.unsupported) })),
    stairOpenings: st.openings.map((v) => ({ id: stairRooms(v)?.lower ?? voidSpace(v) ?? v.id, upper: stairRooms(v)?.upper ?? voidSpace(v) ?? v.id, storey: v.storey, longestUnsupportedMm: tenths(v.edges.reduce((m, e) => Math.max(m, e.unsupported), 0)), ok: v.unsupportedEdges.length === 0 })),
    bracing: st.bracing.map((v) => ({ storey: v.storey, side: v.side, walls: [...new Set(v.walls.map(runOf))].sort(), solidPercent: v.length > 0 ? sizeOf((v.solid / v.length) * 100) : 0, tooOpen: v.tooOpen, bareCorners: v.bareCorners })),
    beams: st.beams.map((v) => {
      const solid = building.beams.find((b) => b.beam === v.beam)!;
      const material = solid.material;
      return {
        id: v.beam,
        storey: v.storey,
        material,
        widthMm: tenths(solid.width),
        depthMm: tenths(solid.depth),
        carries: v.carries,
        longestSpanMm: tenths(v.span),
        minDepthMm: v.minimumDepth === null ? null : tenths(v.minimumDepth),
        maxSpanMm: v.maximumSpan === null ? null : tenths(v.maximumSpan),
        minWidthMm: material === "timber" || material === "lvl" || material === "steel" ? MIN_BEAM_WIDTH_MM[material] : null,
        ends: { a: beamEnd(building, solid, "a"), b: beamEnd(building, solid, "b") },
      };
    }),
    posts: st.posts.map((v) => {
      const solid = building.posts.find((p) => p.post === v.post)!;
      return { id: v.post, storey: v.storey, material: solid.material, sizeMm: tenths(solid.size), heightMm: tenths(v.height), storeyHeightMm: storeyHeight.get(v.storey) ?? 0, storeysAbove: v.storeysAbove, minSizeMm: v.minimumSize === null ? null : tenths(v.minimumSize) };
    }),
    openings,
  };
}
