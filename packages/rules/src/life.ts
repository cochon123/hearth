import { distanceToPolygonBoundary, pointInPolygon, polygonBounds } from "@hearth/engine/src/core/geometry/polygons";
import { stairLocalToPlan, stairwellOpeningMm, type StairPlan } from "@hearth/engine/src/core/geometry/stairs";
import type { RoomElement, WallElement, WindowElement } from "@hearth/engine/src/core/model/elements";
import { isDoor, isRoom, isWall, isWindow } from "@hearth/engine/src/core/model/guards";
import { stairPlanBetween, wallsOnLevel } from "@hearth/engine/src/core/model/queries";
import { sortedLevels, type Level } from "@hearth/engine/src/core/model/types";
import type { HouseModel } from "@hearth/engine/src/core/model/types";
import { MIN_ENTRY_DOOR_MM, polygonsOverlap, roomAssoc } from "@hearth/engine/src/systems/architecture/plan-facts";
import { openingCentre } from "@hearth/engine/src/systems/wall-snap";
import { ceilingSupportOnLevel, finishedCeilingForRoomMm } from "@hearth/engine/src/systems/placement-surfaces";
import { spatialBodiesFor } from "@hearth/engine/src/systems/architecture/spatial-bodies";
import { BASIS } from "./basis";
import { failed, needsInput, ok, proven, round, type Subject } from "./make";
import { NBC_EGRESS_WINDOW, NBC_STAIR_HEADROOM } from "./records";
import type { Obligation } from "./types";

const subject = (room: RoomElement): Subject => ({ key: room.id, elementIds: [room.id], levelId: room.levelId, roomId: room.id });

interface Opening {
  id: string;
  widthMm: number;
  heightMm: number;
  areaMm2: number;
  leastMm: number;
  sillMm: number | null;
}

function exteriorOpenings(model: HouseModel, room: RoomElement): { windows: Opening[]; doors: Opening[] } {
  const windows: Opening[] = [];
  const doors: Opening[] = [];
  for (const el of Object.values(model.elements)) {
    if (isWindow(el)) {
      const wall = model.elements[el.wallId];
      if (!wall || !isWall(wall) || wall.wallRole !== "external") continue;
      if (!roomAssoc(room, openingCentre(wall, el), el.levelId)) continue;
      windows.push(unitOf(el));
    } else if (isDoor(el) && el.doorType !== "opening") {
      const wall = model.elements[el.wallId];
      if (!wall || !isWall(wall) || wall.wallRole !== "external") continue;
      if (!roomAssoc(room, openingCentre(wall, el), el.levelId)) continue;
      doors.push({ id: el.id, widthMm: el.widthMm, heightMm: el.heightMm, areaMm2: el.widthMm * el.heightMm, leastMm: Math.min(el.widthMm, el.heightMm), sillMm: null });
    }
  }
  return { windows, doors };
}

function unitOf(w: WindowElement): Opening {
  return { id: w.id, widthMm: w.widthMm, heightMm: w.heightMm, areaMm2: w.widthMm * w.heightMm, leastMm: Math.min(w.widthMm, w.heightMm), sillMm: w.sillHeightMm };
}

function best(openings: readonly Opening[]): Opening | null {
  return openings.reduce<Opening | null>((b, o) => (!b || o.areaMm2 > b.areaMm2 ? o : b), null);
}

interface PersonDoor {
  level: Level;
  widthMm: number;
  doorType: "single" | "double";
  intoGarage: boolean;
}

/** Exterior single and double doors. A sliding door is not an entry. */
function personDoors(model: HouseModel): PersonDoor[] {
  const levels = sortedLevels(model);
  const out: PersonDoor[] = [];
  for (const el of Object.values(model.elements)) {
    if (!isDoor(el) || (el.doorType !== "single" && el.doorType !== "double")) continue;
    const wall = model.elements[el.wallId];
    if (!wall || !isWall(wall) || wall.wallRole !== "external") continue;
    const level = levels.find((l) => l.id === el.levelId);
    if (!level) continue;
    const centre = openingCentre(wall, el);
    let nearest = Infinity;
    let garage = false;
    for (const room of Object.values(model.elements)) {
      if (!isRoom(room) || room.levelId !== el.levelId) continue;
      const gap = pointInPolygon(centre, room.polygon) ? 0 : distanceToPolygonBoundary(centre, room.polygon);
      if (gap < nearest) {
        nearest = gap;
        garage = room.roomType === "garage";
      }
    }
    out.push({ level, widthMm: el.widthMm, doorType: el.doorType, intoGarage: garage && nearest <= 350 });
  }
  return out;
}

function storeysOf(doors: readonly PersonDoor[]): Level[] {
  const seen = new Map<string, Level>();
  for (const door of doors) seen.set(door.level.id, door.level);
  return [...seen.values()];
}

type EntryAnswer = { kind: "storey"; level: Level } | { kind: "ambiguous"; levels: Level[] } | { kind: "none" };

/**
 * The storey a person enters on: the one with a front door, not the widest door.
 * A garage door or a walk-out can be wider than the front door and still not be the entry.
 * Two storeys each with a front door is a question, not a guess at the lower one.
 */
function entryAnswer(model: HouseModel): EntryAnswer {
  const doors = personDoors(model);
  const front = doors.filter((door) => door.doorType === "single" && door.widthMm + 0.5 >= MIN_ENTRY_DOOR_MM && !door.intoGarage);
  const frontStoreys = storeysOf(front);
  if (frontStoreys.length === 1) return { kind: "storey", level: frontStoreys[0]! };
  if (frontStoreys.length > 1) return { kind: "ambiguous", levels: frontStoreys };
  if (doors.length === 0) return { kind: "none" };
  const widest = Math.max(...doors.map((door) => door.widthMm));
  const atWidest = storeysOf(doors.filter((door) => Math.abs(door.widthMm - widest) <= 0.5));
  if (atWidest.length === 1) return { kind: "storey", level: atWidest[0]! };
  return { kind: "ambiguous", levels: atWidest };
}

/** Whether a bedroom sits below the entry, so a window well might apply. "ask" when the entry storey itself is not known. */
function wellApplies(model: HouseModel, room: RoomElement): "yes" | "no" | "ask" {
  const entry = entryAnswer(model);
  const here = sortedLevels(model).find((l) => l.id === room.levelId);
  if (!here || entry.kind === "none") return "no";
  const below = (level: Level) => here.elevationMm < level.elevationMm - 0.5;
  if (entry.kind === "storey") return below(entry.level) ? "yes" : "no";
  if (entry.levels.every(below)) return "yes";
  if (entry.levels.some(below)) return "ask";
  return "no";
}

/**
 * Bedroom egress, 9.9.10.1. The unit's glass size is an upper bound on the unobstructed opening.
 * How the sash opens, and whether a door needs a key, are not in the model.
 */
export function egressOf(model: HouseModel, room: RoomElement): Obligation {
  const s = subject(room);
  const need = NBC_EGRESS_WINDOW.value;
  const basis = BASIS.nbcEgress;
  const { windows, doors } = exteriorOpenings(model, room);
  const large = windows.filter((w) => w.areaMm2 >= need.minAreaMm2 - 0.5 && w.leastMm >= need.minDimensionMm - 0.5);
  const candidate = best(large.length > 0 ? large : windows);
  const well = wellApplies(model, room);
  const params = {
    areaMm2: round(candidate?.areaMm2 ?? 0, 0),
    leastMm: round(candidate?.leastMm ?? 0, 0),
    sillMm: candidate?.sillMm ?? "not-set",
    windows: windows.length,
    doors: doors.length,
  };
  if (!candidate && doors.length === 0) {
    return failed(
      "room.egress",
      s,
      { measured: 0, required: need.minAreaMm2, unit: "mm2", test: "at-least", basis },
      { code: "no-rescue-opening", params },
      { code: "add-bedroom-window", params: { areaMm2: need.minAreaMm2, leastMm: need.minDimensionMm } },
    );
  }
  // Sentence (1) allows an exterior door instead of a window, so a small window does not fail a bedroom that has one.
  if (candidate && large.length === 0 && doors.length === 0) {
    const areaFails = candidate.areaMm2 < need.minAreaMm2 - 0.5;
    return failed(
      "room.egress",
      s,
      areaFails
        ? { measured: round(candidate.areaMm2, 0), required: need.minAreaMm2, unit: "mm2", test: "at-least", basis }
        : { measured: round(candidate.leastMm, 0), required: need.minDimensionMm, unit: "mm", test: "at-least", basis },
      { code: "rescue-opening-too-small", params },
      { code: "enlarge-bedroom-window", params: { areaMm2: need.minAreaMm2, leastMm: need.minDimensionMm } },
    );
  }
  const missing = [
    ...(large.length > 0 ? [{ what: "window.sash-opening", elementIds: large.map((w) => w.id) }] : []),
    ...(doors.length > 0 && large.length === 0 ? [{ what: "door.opens-without-a-key", elementIds: doors.map((d) => d.id) }] : []),
    ...(well === "yes" ? [{ what: "window-well.clearance", elementIds: (large.length > 0 ? large : doors).map((o) => o.id) }] : []),
    ...(well === "ask" ? [{ what: "house.entry-storey", elementIds: [] as string[] }] : []),
  ];
  const shown = candidate ?? doors[0]!;
  return needsInput(
    "room.egress",
    s,
    {
      measured: round(shown.areaMm2, 0),
      required: need.minAreaMm2,
      unit: "mm2",
      test: "at-least",
      basis,
    },
    missing,
    { code: large.length > 0 ? "sash-opening-unknown" : "door-lock-unknown", params },
  );
}

interface Sample {
  u: number;
  v: number;
  /** Height of the nosing line above the floor the flight leaves, mm. */
  zMm: number;
}

/** 9.8.2.2.(1) measures over the clear width, inside the walls, not on the wall line. */
const CLEAR_INSET_MM = 100;
const SAMPLE_MM = 25;

/** The walkable strip of a flight: 100 mm in from each side. A narrower flight keeps its centre line. */
function clearBand(v0: number, v1: number): [number, number] {
  if (v1 - v0 <= CLEAR_INSET_MM * 2) {
    const mid = (v0 + v1) / 2;
    return [mid, mid];
  }
  return [v0 + CLEAR_INSET_MM, v1 - CLEAR_INSET_MM];
}

function samplesAlong(u0: number, u1: number, vLo: number, vHi: number, z0: number, risePerMm: number): Sample[] {
  const length = Math.abs(u1 - u0);
  const span = Math.abs(vHi - vLo);
  const uSteps = Math.max(1, Math.ceil(length / SAMPLE_MM));
  const vSteps = span < 1 ? 0 : Math.max(1, Math.ceil(span / SAMPLE_MM));
  const out: Sample[] = [];
  for (let i = 0; i <= uSteps; i += 1) {
    const t = uSteps === 0 ? 0 : i / uSteps;
    const u = u0 + (u1 - u0) * t;
    const zMm = z0 + length * t * risePerMm;
    for (let j = 0; j <= vSteps; j += 1) {
      const v = vSteps === 0 ? vLo : vLo + (vHi - vLo) * (j / vSteps);
      out.push({ u, v, zMm });
    }
  }
  return out;
}

/** Keep a point on the opening's edge. A point past that edge is on solid floor, not over the flight. */
function overOpening(plan: StairPlan, sample: Sample): boolean {
  const hole = stairwellOpeningMm(plan);
  if (!hole) return false;
  const at = stairLocalToPlan(plan, sample.u, sample.v);
  return at.x >= hole.x0 - 1 && at.x <= hole.x1 + 1 && at.y >= hole.y0 - 1 && at.y <= hole.y1 + 1;
}

/** Walls whose midpoint sits against this room, the same test the ceiling height uses. */
function wallsBeside(model: HouseModel, level: Level, room: RoomElement): WallElement[] {
  return wallsOnLevel(model, level.id).filter((wall) => {
    const mid = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 };
    return distanceToPolygonBoundary(mid, room.polygon) <= wall.thicknessMm / 2 + 250;
  });
}

/**
 * The ceiling height the engine reports when the lowest wall beside the room is an outside wall shorter than the storey.
 * That wall may be a parapet rather than the ceiling over the stair. Null when the low point is something else.
 */
function parapetCoverMm(model: HouseModel, level: Level, room: RoomElement | null): number | null {
  if (!room) return null;
  const walls = wallsBeside(model, level, room);
  if (walls.length === 0) return null;
  const lowest = walls.reduce((a, b) => (a.heightMm <= b.heightMm ? a : b));
  if (lowest.wallRole !== "external" || lowest.heightMm >= level.heightMm - 0.5) return null;
  const underside = level.elevationMm + lowest.heightMm - 8;
  if (Math.abs(finishedCeilingForRoomMm(model, level, room) - underside) > 0.5) return null;
  return underside;
}

function roomAt(model: HouseModel, levelId: string, at: { x: number; y: number }): RoomElement | null {
  return Object.values(model.elements).find((el): el is RoomElement => isRoom(el) && el.levelId === levelId && pointInPolygon(at, el.polygon)) ?? null;
}

function nosingSamples(plan: StairPlan): Sample[] {
  const risePerMm = plan.goingMm > 0 ? plan.riserMm / plan.goingMm : 0;
  const raw = plan.kind === "straight"
    ? samplesAlong(plan.footMm, Math.min(plan.arrivalMm, plan.runLenMm), ...clearBand(0, plan.flightWidthMm), plan.riserMm, risePerMm)
    : [
        ...samplesAlong(plan.footMm, plan.footMm + Math.max(0, plan.n1 - 1) * plan.goingMm, ...clearBand(0, plan.flightWidthMm), plan.riserMm, risePerMm),
        ...samplesAlong(
          plan.footMm + Math.max(0, plan.n1 - 1) * plan.goingMm,
          plan.arrivalMm,
          ...clearBand(plan.widthMm - plan.flightWidthMm, plan.widthMm),
          (plan.n1 + 1) * plan.riserMm,
          risePerMm,
        ),
      ];
  return raw.filter((sample) => overOpening(plan, sample));
}

/**
 * The flight the floor opening is cut from: the lower stair room, planned the same way as that opening.
 * An upper room, or a hall merely typed as a stair, is not a second flight.
 */
function flightOf(model: HouseModel, room: RoomElement): { plan: StairPlan; lower: Level; upper: Level } | null {
  const levels = sortedLevels(model);
  const index = levels.findIndex((l) => l.id === room.levelId);
  if (index < 0) return null;
  const here = levels[index]!;
  const above = levels[index + 1];
  if (above) {
    const plan = stairPlanBetween(model, room.polygon, here, above);
    return plan ? { plan, lower: here, upper: above } : null;
  }
  const below = levels[index - 1];
  if (!below) return null;
  const lowerRoom = Object.values(model.elements).find(
    (el): el is RoomElement => isRoom(el) && el.roomType === "stair" && el.levelId === below.id && polygonsOverlap(el.polygon, room.polygon),
  );
  if (!lowerRoom) return null;
  const plan = stairPlanBetween(model, lowerRoom.polygon, below, here);
  return plan ? { plan, lower: below, upper: here } : null;
}

/**
 * Clear height over a stair, 9.8.2.2.(1) and (3): vertically, over the clear width, from the nosing line to the lowest point above.
 * The flight is the one the opening is cut from, reported on the room it leaves. Beams and ducts count, including one the nosing line cuts through. The samples stay 100 mm inside the clear width.
 */
export function headroomOf(model: HouseModel, room: RoomElement): Obligation {
  const s = subject(room);
  const basis = BASIS.nbcStairHeadroom;
  const need = NBC_STAIR_HEADROOM.value.withinDwellingMm;
  const flight = flightOf(model, room);
  if (!flight) {
    return needsInput("stair.headroom", s, { measured: null, required: need, unit: "mm", test: "at-least", basis }, [{ what: "stair.plan", elementIds: [room.id] }], { code: "no-stair-shape", params: {} });
  }
  const { plan, lower, upper } = flight;
  const lowerCeiling = ceilingSupportOnLevel(model, lower.id);
  const upperCeiling = ceilingSupportOnLevel(model, upper.id);
  const hole = stairwellOpeningMm(plan);
  const bodies = spatialBodiesFor(model).filter((b) => {
    if (b.category !== "structure.beam" && b.category !== "service.hvac") return false;
    if (!hole) return true;
    const box = polygonBounds(b.footprint);
    if (!box) return false;
    return box.max.x >= hole.x0 && box.min.x <= hole.x1 && box.max.y >= hole.y0 && box.min.y <= hole.y1;
  });
  let least = Infinity;
  let answered = false;
  let leastIsParapet = false;
  for (const sample of nosingSamples(plan)) {
    const at = stairLocalToPlan(plan, sample.u, sample.v);
    const nosing = lower.elevationMm + sample.zMm;
    let cover = lowerCeiling(at);
    let coverLevel = lower;
    let coverRoom = roomAt(model, lower.id, at);
    if (cover === null && upper && upperCeiling) {
      cover = upperCeiling(at);
      coverLevel = upper;
      coverRoom = roomAt(model, upper.id, at);
    }
    if ((cover === null || !Number.isFinite(cover)) && upper) {
      cover = finishedCeilingForRoomMm(model, upper, null);
      coverLevel = upper;
      coverRoom = null;
    }
    if (cover === null || !Number.isFinite(cover)) continue;
    const parapet = parapetCoverMm(model, coverLevel, coverRoom);
    let low = cover;
    let bodyCut = false;
    for (const beam of bodies) {
      // A body the nosing line cuts through still blocks the stair. Skip one only when its top is within a riser of the line.
      if (beam.zMaxMm <= nosing + plan.riserMm) continue;
      if (!pointInPolygon(at, beam.footprint)) continue;
      const cut = Math.max(nosing, beam.zMinMm);
      if (cut < cover - 0.5) bodyCut = true;
      low = Math.min(low, cut);
    }
    const clearance = low - nosing;
    const onlyParapet = parapet !== null && Math.abs(cover - parapet) < 0.5 && !bodyCut;
    if (clearance < least - 0.5) {
      least = clearance;
      leastIsParapet = onlyParapet;
    } else if (Math.abs(clearance - least) <= 0.5 && !onlyParapet) {
      leastIsParapet = false;
    }
    answered = true;
  }
  if (!answered || !Number.isFinite(least)) {
    return needsInput("stair.headroom", s, { measured: null, required: need, unit: "mm", test: "at-least", basis }, [{ what: "floor.above-stair", elementIds: [room.id] }], { code: "headroom-not-measured", params: {} });
  }
  const measured = round(least, 0);
  const m = { measured, required: need, unit: "mm" as const, test: "at-least" as const, basis };
  if (least < need - 0.5 && leastIsParapet) {
    return needsInput("stair.headroom", s, m, [{ what: "stair.parapet", elementIds: [room.id] }], { code: "parapet-or-ceiling", params: {} });
  }
  return least >= need - 0.5
    ? proven("stair.headroom", s, m, ok("headroom-along-flight"))
    : failed("stair.headroom", s, m, { code: "headroom-too-low", params: {} }, { code: "raise-floor-above-stair", params: { toMm: need } });
}
