/**
 * Obligations written from what the checks measured on the compiler's building (`building-facts.ts`): the generators that have moved onto the building call these, and measure nothing themselves.
 */
import { ROOM_NORMS } from "@hearth/engine/src/systems/architecture/room-norms.ts";
import { BASIS } from "./basis";
import type { ElectricalFacts, ReceptacleCoverage, FittingFact, OpeningFacts, RoomFacts, StoreyFacts, WallFacts } from "./building-facts";
import { compare, failed, failedMeasured, needsInput, ok, proven, round, type Subject } from "./make";
import { NBC_CEILING, NBC_SMOKE_ALARM_ROOM, NBC_SMOKE_ALARM_STOREY, NBC_STAIR_RISE, NBC_STAIR_RUN, type CeilingRow } from "./records";
import { LIGHTING_TYPES, RECEPTACLE_TYPES } from "@hearth/engine/src/systems/electrical/catalog";
import type { Obligation } from "./types";

const yes = { measured: 1, required: 1, unit: "yes-no" as const, test: "equals" as const, basis: BASIS.ruleOfThumb };
const no = { measured: 0, required: 1, unit: "yes-no" as const, test: "equals" as const, basis: BASIS.ruleOfThumb };

/**
 * A fitting serves a room: the one the building finds on the side of its wall that it faces. One turned to face outward on an outside wall, or made to hang outside, serves the outdoors and owes no
 * room; one that serves none and is not outdoors fails: it stands in no room (a light moved out into the yard), and the way to meet it is to move it into one. It is not a question: the building
 * knows every room, and none is the one it serves.
 */
export function fittingRoomFrom(s: Subject, fact: FittingFact, outdoors: boolean): Obligation {
  if (fact.room !== null) return proven("electrical.fitting-room", s, yes, ok("fitting-in-its-room"));
  if (outdoors || fact.outside) return proven("electrical.fitting-room", s, yes, ok("serves-the-outdoors"));
  return failed("electrical.fitting-room", s, no, { code: "fitting-serves-no-room", params: {} }, { code: "move-it-into-a-room", params: {} });
}

/**
 * A conditioned room is supplied with air: a supply register the building gives it, or the indoor head of a mini-split in it. A register is the room's by the building's assignment (the side of the
 * wall it faces, or the room it stands in), never by where a drawn outline lies, so a room laid over another has the registers of the space it is, and no more.
 */
export function roomSupplyFrom(room: RoomFacts): Obligation {
  const s = roomSubject(room);
  const n = room.supply.registers.length + (room.supply.heads.length > 0 ? 1 : 0);
  const m = { measured: n, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  return n > 0 ? proven("hvac.room-supply", s, m, ok("room-has-supply")) : failed("hvac.room-supply", s, m, { code: "no-supply", params: {} }, { code: "add-a-supply", params: {} });
}

/**
 * A fitting has what it hangs on: a solid wall behind it or a ceiling over it, and an air outlet is clear of the others and of furniture. Null for a fitting that needs no surface, unless it owes
 * its clearance anyway (`registers`: a floor outlet hangs on nothing, and is still held to standing clear).
 */
export function fittingPlacementFrom(s: Subject, fact: FittingFact, registers = false): Obligation | null {
  if (fact.supported === null && fact.clear && !registers) return null;
  const held = fact.supported !== false;
  if (held && fact.clear) return proven("placement.fitting", s, yes, ok("fitting-held"));
  if (!held) return failed("placement.fitting", s, no, { code: fact.support === "ceiling" ? "no-ceiling-above" : "no-solid-wall-behind", params: {} }, { code: "move-fitting-to-solid-surface", params: {} });
  return failed("placement.fitting", s, no, { code: "register-does-not-fit", params: {} }, { code: "move-the-register", params: {} });
}

// ---- Rooms -----------------------------------------------------------------------------------------------------------------

/** What a room is used as: a room with a bed in it is a bedroom whatever it is called. */
export const effectiveTypeOf = (room: RoomFacts): string => (room.sleeping ? "bedroom" : room.roomType);

/** The subject of an obligation about a room. */
export const roomSubject = (room: RoomFacts): Subject => ({ key: room.id, elementIds: [room.id], levelId: room.storey, roomId: room.id });

/** Area, clear width and elongation against the dataset of homes the engine ships. Not a code: the result stays provisional. */
export function roomSizeFrom(room: RoomFacts): Obligation {
  const s = roomSubject(room);
  const norm = ROOM_NORMS.rooms[room.roomType as keyof typeof ROOM_NORMS.rooms];
  const area = room.areaMm2 / 1e6;
  if (!norm || area <= 0) return proven("room.size", s, { measured: round(area, 1), required: 0, unit: "m2", test: "at-least", basis: BASIS.unknown }, ok("no-norm-for-this-room"));
  const width = room.clearWidthMm / 1000;
  const elongation = width > 0 ? area / (width * width) : 0;
  if (norm.areaM2 && area < norm.areaM2.low) return failed("room.size", s, { measured: round(area, 1), required: norm.areaM2.low, unit: "m2", test: "at-least", basis: BASIS.unknown }, { code: "room-small", params: {} }, { code: "enlarge-room", params: { toM2: norm.areaM2.low } });
  if (norm.clearWidthM && width > 0 && width < norm.clearWidthM.low) return failed("room.size", s, { measured: round(width * 1000, 0), required: norm.clearWidthM.low * 1000, unit: "mm", test: "at-least", basis: BASIS.unknown }, { code: "room-narrow", params: {} }, { code: "widen-room", params: { toMm: norm.clearWidthM.low * 1000 } });
  if (norm.elongation && elongation > norm.elongation.high) return failed("room.size", s, { measured: round(elongation, 2), required: norm.elongation.high, unit: "ratio", test: "at-most", basis: BASIS.unknown }, { code: "room-elongated", params: {} }, { code: "shorten-or-widen-room", params: {} });
  return proven("room.size", s, { measured: round(area, 1), required: norm.areaM2?.low ?? 0, unit: "m2", test: "at-least", basis: BASIS.unknown }, ok("room-size-usual"));
}

export function roomOverlapFrom(room: RoomFacts): Obligation {
  const s = roomSubject(room);
  const m = { measured: room.overlaps.length, required: 0, unit: "count" as const, test: "at-most" as const, basis: BASIS.ruleOfThumb };
  return room.overlaps.length === 0 ? proven("room.overlap", s, m, ok("no-overlap")) : failed("room.overlap", s, m, { code: "rooms-overlap", params: { with: room.overlaps[0]! } }, { code: "move-rooms-apart", params: {} });
}

/** Every room owes a cover above it: a roof, or another storey's floor. */
export function roofCoverFrom(room: RoomFacts): Obligation {
  const s = roomSubject(room);
  return room.floorCovered ? proven("roof.coverage", s, yes, ok("floor-is-covered")) : failed("roof.coverage", s, no, { code: "floor-uncovered", params: {} }, { code: "cover-the-floor", params: {} });
}

/** A person can walk here from the entry, by the doors and stacked stairs the building has. */
export function wayInFrom(room: RoomFacts, storey: StoreyFacts | undefined): Obligation {
  const s = roomSubject(room);
  const access = storey?.stairAccess;
  if (!room.judged && (access === "missing-up" || access === "missing-down"))
    return needsInput("room.way-in", s, no, [{ what: access === "missing-up" ? "stair.from-above" : "stair.from-below", elementIds: [room.id] }], { code: "floor-has-no-stair", params: {} });
  if (room.openToNeighbour) return failed("room.way-in", s, no, { code: "open-to-neighbour", params: {} }, { code: "add-a-wall", params: {} });
  if (!room.reached) return failed("room.way-in", s, no, { code: "no-path-from-entry", params: {} }, { code: "add-a-door", params: {} });
  if (room.roomType === "bedroom" && room.doors === 0) return failed("room.way-in", s, no, { code: "bedroom-has-no-door", params: {} }, { code: "add-a-door", params: {} });
  return proven("room.way-in", s, yes, ok("path-from-entry"));
}

/** The stair has a passage onto this floor. */
export function stairDoorFrom(room: RoomFacts): Obligation {
  const s = roomSubject(room);
  const m = { measured: Math.max(room.doors, Number(room.openPassage)), required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  if (room.doors > 0) return proven("stair.connection", s, m, ok("stair-has-a-door"));
  return room.openPassage ? proven("stair.connection", s, m, ok("stair-has-a-passage")) : failed("stair.connection", s, m, { code: "stair-has-no-door", params: {} }, { code: "add-a-door", params: {} });
}

/** Floors without their own entry need a stair. A house of seven floors or more wants two. */
export function storeyStairFrom(storey: StoreyFacts, storeys: number): Obligation {
  const s: Subject = { key: `level:${storey.id}`, elementIds: [], levelId: storey.id };
  const tall = storeys >= 7 && storey.stairRooms < 2;
  const missing = storey.stairAccess === "missing-up" ? "no-stair-up" : storey.stairAccess === "missing-down" ? "no-stair-down" : null;
  const m = { measured: !missing && !tall ? 1 : 0, required: 1, unit: "yes-no" as const, test: "equals" as const, basis: BASIS.ruleOfThumb };
  if (!missing && !tall) return proven("stair.connection", s, m, ok("stair-stacked"));
  return failed("stair.connection", s, m, { code: missing ?? "one-stair-on-a-tall-house", params: {} }, { code: "add-a-stair", params: {} });
}

const CEILING_ROW: Readonly<Record<string, CeilingRow>> = {
  living: "living",
  dining: "dining",
  kitchen: "kitchen",
  bathroom: "bathroom",
  powder: "bathroom",
  laundry: "bathroom",
  hall: "passage",
  lobby: "passage",
  study: "habitable-other",
  office: "habitable-other",
  other: "habitable-other",
};

/**
 * Table 9.5.3.1. for a room: the ceiling is at least 2.1 m over at least the stated area. Hearth's ceilings are flat, so the area at that height is the whole floor when the height is met and none
 * when it is not. A beam over the room is a clear height nobody measures yet. Null for a room the table does not govern (garage, closet, pantry, stair, lift shaft).
 */
export function ceilingMinimumFrom(room: RoomFacts, master: string | null): Obligation | null {
  const type = effectiveTypeOf(room);
  const row = type === "bedroom" ? (master === room.id ? "master-bedroom" : "other-bedroom") : CEILING_ROW[type];
  if (!row) return null;
  const table = NBC_CEILING.value;
  const s = roomSubject(room);
  const area = room.areaMm2 / 1e6;
  const wanted = table.areaM2[row];
  const requiredArea = wanted === null ? area : Math.min(area, wanted);
  const coveredArea = room.ceilingClearMm >= table.minHeightMm - 0.5 ? area : 0;
  return compare(
    "room.ceiling-height",
    s,
    { measured: round(room.ceilingClearMm, 0), required: table.minHeightMm, unit: "mm", test: "at-least", basis: BASIS.nbcCeilingHeight, trusts: room.beamOver ? ["ceiling.clear-height-under-beams-not-measured"] : [] },
    { detail: { code: "ceiling-too-low", params: { roomType: type, areaM2: round(requiredArea, 1), coveredM2: round(coveredArea, 1) } }, satisfy: { code: "raise-storey", params: { toMm: table.minHeightMm } } },
    ok("ceiling-high-enough", { areaM2: round(requiredArea, 1), coveredM2: round(coveredArea, 1) }),
  );
}

/** Stair step dimensions, Tables 9.8.4.1. and 9.8.4.2., private stairs: rise 125 to 200 mm, run 255 to 355 mm. */
export function stairStepsFrom(s: Subject, riserMm: number, goingMm: number): { rise: Obligation; run: Obligation } {
  const rise = NBC_STAIR_RISE.value;
  const run = NBC_STAIR_RUN.value;
  const riseOk = riserMm <= rise.maxMm + 0.5 && riserMm >= rise.minMm - 0.5;
  const runOk = goingMm >= run.minMm - 0.5 && goingMm <= run.maxMm + 0.5;
  return {
    rise: riseOk
      ? proven("stair.rise", s, { measured: round(riserMm, 0), required: rise.maxMm, unit: "mm", test: "at-most", basis: BASIS.nbcStairRise }, ok("riser-within-limits"))
      : failed("stair.rise", s, { measured: round(riserMm, 0), required: riserMm > rise.maxMm ? rise.maxMm : rise.minMm, unit: "mm", test: riserMm > rise.maxMm ? "at-most" : "at-least", basis: BASIS.nbcStairRise }, { code: riserMm > rise.maxMm ? "riser-too-high" : "riser-too-low", params: {} }, { code: "set-riser", params: { fromMm: rise.minMm, toMm: rise.maxMm } }),
    run: runOk
      ? proven("stair.run", s, { measured: round(goingMm, 0), required: run.minMm, unit: "mm", test: "at-least", basis: BASIS.nbcStairRun }, ok("tread-within-limits"))
      : failed("stair.run", s, { measured: round(goingMm, 0), required: goingMm < run.minMm ? run.minMm : run.maxMm, unit: "mm", test: goingMm < run.minMm ? "at-least" : "at-most", basis: BASIS.nbcStairRun }, { code: goingMm < run.minMm ? "going-too-short" : "going-too-long", params: {} }, { code: "set-going", params: { fromMm: run.minMm, toMm: run.maxMm } }),
  };
}

// ---- Walls and openings ----------------------------------------------------------------------------------------------------

/** A wall is long enough to be one, and not mostly holes. */
export function wallFitFrom(wall: WallFacts): Obligation {
  const s: Subject = { key: wall.id, elementIds: [wall.id], levelId: wall.storey };
  const length = wall.lengthMm;
  if (length < 50) return failed("wall.fit", s, { measured: round(length, 0), required: 50, unit: "mm", test: "at-least", basis: BASIS.ruleOfThumb }, { code: "wall-too-short", params: {} }, { code: "lengthen-wall-or-remove", params: { toMm: 50 } });
  if (wall.openings > 0 && wall.openingsMm > length * 0.75) {
    return failed("wall.fit", s, { measured: round((wall.openingsMm / length) * 100, 0), required: 75, unit: "percent", test: "at-most", basis: BASIS.ruleOfThumb }, { code: "wall-mostly-openings", params: {} }, { code: "leave-more-solid-wall", params: { openingsAtMostPercent: 75 } });
  }
  return proven("wall.fit", s, { measured: round(length, 0), required: 50, unit: "mm", test: "at-least", basis: BASIS.ruleOfThumb }, ok("wall-long-enough"));
}

/** An opening lies inside the wall it is cut in. */
export function openingFitFrom(o: OpeningFacts, wallLengthMm: number): Obligation {
  const s: Subject = { key: o.id, elementIds: [o.id, o.wall], levelId: o.storey };
  return compare(
    "opening.fit",
    s,
    { measured: round(o.marginMm, 0), required: 0, unit: "mm", test: "at-least", basis: BASIS.ruleOfThumb },
    { detail: { code: o.widthMm > wallLengthMm + 0.5 ? "opening-wider-than-wall" : "opening-past-wall-end", params: {} }, satisfy: { code: "slide-opening-onto-wall", params: {} } },
    ok("opening-inside-wall"),
  );
}

/** A door is high enough to walk through. */
export function doorSizeFrom(o: OpeningFacts): Obligation {
  const s: Subject = { key: o.id, elementIds: [o.id, o.wall], levelId: o.storey };
  return compare(
    "door.size",
    s,
    { measured: o.heightMm, required: 1900, unit: "mm", test: "at-least", basis: BASIS.ruleOfThumb },
    { detail: { code: "door-too-low", params: {} }, satisfy: { code: "raise-door", params: { toMm: 1900 } } },
  );
}


// ---- Electrical, from the building's wiring ---------------------------------------------------------------------------------------------------------------------

type Device = ElectricalFacts["devices"][number];
type Circuit = ElectricalFacts["circuits"][number];
type Panel = ElectricalFacts["panels"][number];
type Wire = ElectricalFacts["wires"][number];
const at = (el: { id: string; storey: string }, extra: Partial<Subject> = {}): Subject => ({ key: el.id, elementIds: [el.id], levelId: el.storey, ...extra });

/** A panel has room for the circuits on it: each circuit takes its poles. */
export function panelSpacesFrom(p: Panel): Obligation {
  const m = { measured: p.usedSpaces, required: p.spaces, unit: "count" as const, test: "at-most" as const, basis: BASIS.ruleOfThumb };
  return p.usedSpaces <= p.spaces ? proven("electrical.panel", at(p), m, ok("spaces-enough")) : failed("electrical.panel", at(p), m, { code: "more-circuits-than-spaces", params: {} }, { code: "use-larger-panel", params: { spaces: p.usedSpaces } });
}

/** A circuit is connected to, and protected at, a panel that is there. */
export function circuitPanelFrom(c: Circuit): { connected: Obligation; protection: Obligation } {
  const m = { measured: c.panelExists ? 1 : 0, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  const make = (kind: "electrical.circuit-connected" | "electrical.circuit-protection") =>
    c.panelExists ? proven(kind, at(c), m, ok("panel-connected")) : failed(kind, at(c), m, { code: "circuit-has-no-panel", params: {} }, { code: "connect-circuit-to-panel", params: {} });
  return { connected: make("electrical.circuit-connected"), protection: make("electrical.circuit-protection") };
}

/** A fitting is on a circuit, and a cable of that circuit that runs back to the panel reaches it. */
export function deviceConnectedFrom(d: Device): Obligation {
  const bad = (code: string): Obligation =>
    failed("electrical.circuit-connected", at(d), { measured: 0, required: 1, unit: "count", test: "at-least", basis: BASIS.ruleOfThumb }, { code, params: {} }, { code: "wire-fitting-to-panel", params: {} });
  if (!d.circuitExists) return bad("fitting-on-no-circuit");
  const m = { measured: d.wired ? 1 : 0, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  return d.wired ? proven("electrical.circuit-connected", at(d), m, ok("cable-reaches-panel")) : bad("fitting-has-no-cable");
}

/** A cable is on a circuit, joins its panel end to end, and ends on fittings (or cables of its circuit) that are there. */
export function wireConnectedFrom(w: Wire): Obligation {
  const ok_ = w.joined && w.endsOk;
  const m = { measured: ok_ ? 1 : 0, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  if (ok_) return proven("electrical.circuit-connected", at(w), m, ok("cable-reaches-panel"));
  return failed("electrical.circuit-connected", at(w), m, { code: !w.circuitExists ? "cable-on-no-circuit" : !w.endsOk ? "cable-to-missing-fitting" : "cable-not-joined", params: {} }, { code: "join-cable-to-panel", params: {} });
}

/** A receptacle is shock-protected where it must be: by its own device, or by the breaker of its circuit. */
export function gfciFrom(d: Device): Obligation {
  const where = d.gfciWhere;
  const m = { measured: where === null || d.gfciProtected ? 1 : 0, required: 1, unit: "yes-no" as const, test: "equals" as const, basis: BASIS.cecGfci };
  return m.measured
    ? proven("electrical.gfci", at(d), m, ok(where === null ? "no-wet-place" : "shock-protected", { where: where ?? "" }))
    : failedMeasured("electrical.gfci", at(d), m, { code: "needs-shock-protection", params: { where: where ?? "" } }, { code: "use-shock-protected-outlet", params: {} });
}

/** A switch controls a light, on its own circuit. */
export function switchFrom(d: Device): Obligation {
  const m = { measured: d.lights.length, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  if (d.lights.length === 0) return failed("electrical.switch", at(d), m, { code: "switch-controls-nothing", params: {} }, { code: "connect-switch-to-light", params: {} });
  if (d.lights.some((l) => l.circuit !== d.circuit)) return failed("electrical.switch", at(d), m, { code: "switch-and-light-on-different-circuits", params: {} }, { code: "put-on-one-circuit", params: {} });
  return proven("electrical.switch", at(d), m, ok("switch-controls-lights"));
}

/**
 * Wall space within reach of a receptacle (NEC 210.52(A)): the building measured each room's edges, which have a wall behind them and the longest run no receptacle reaches (a receptacle mounted above
 * 1 700 mm does not count). A room with no wall behind any edge cannot be measured, and a proof that leaves an edge or a split side unmeasured says so.
 */
export function receptacleCoverageFrom(room: RoomFacts, cover: ReceptacleCoverage | undefined): Obligation {
  const s = roomSubject(room);
  const basis = BASIS.cecReceptacleSpacing;
  if (!cover || cover.walled === 0) {
    return needsInput("electrical.receptacle-coverage", s, { basis, required: 0, unit: "mm", test: "at-most" }, [{ what: "room.walls", elementIds: [room.id] }], { code: "no-wall-found-for-room", params: {} });
  }
  const trusts = [...(cover.walled < cover.edges ? ["receptacle.boundary-skipped"] : []), ...(cover.splitWallSpace ? ["receptacle.wall-space-split-across-elements"] : [])];
  const m = { measured: round(cover.longestMm, 0), required: 0, unit: "mm" as const, test: "at-most" as const, basis, trusts };
  return cover.gaps === 0
    ? proven("electrical.receptacle-coverage", s, m, ok("every-wall-within-reach"))
    : failedMeasured("electrical.receptacle-coverage", s, m, { code: "wall-too-far-from-outlet", params: { gaps: cover.gaps } }, { code: "add-outlets", params: {} });
}

/** A room has a light in it. */
export function lightingFrom(room: RoomFacts, devices: readonly Device[]): Obligation {
  const n = devices.filter((d) => LIGHTING_TYPES.has(d.kind as never) && d.room === room.id).length;
  const m = { measured: n, required: 1, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  return n > 0 ? proven("electrical.lighting", roomSubject(room), m, ok("room-has-light")) : failed("electrical.lighting", roomSubject(room), m, { code: "no-light", params: {} }, { code: "add-light", params: {} });
}

/** A bedroom has a smoke alarm in it. */
export function smokeAlarmFrom(room: RoomFacts, devices: readonly Device[]): Obligation {
  const n = devices.filter((d) => d.kind === "smoke-detector" && d.room === room.id).length;
  const m = { measured: n, required: NBC_SMOKE_ALARM_ROOM.value.perSleepingRoom, unit: "count" as const, test: "at-least" as const, basis: BASIS.nbcSmokeAlarmRoom };
  return n > 0 ? proven("electrical.smoke-alarm", roomSubject(room), m, ok("alarm-in-bedroom")) : failed("electrical.smoke-alarm", roomSubject(room), m, { code: "no-smoke-alarm", params: {} }, { code: "add-smoke-alarm", params: {} });
}

/**
 * Smoke alarms for a storey with sleeping rooms, 9.10.19.3.(1)(a) and (b)(ii): at least one on the storey, and one between the bedrooms and the rest of the storey. The first is counted. The second is not
 * measurable (the model does not say which room is the hallway that serves the bedrooms), so a storey that has an alarm is left as a question, and a storey that has none fails.
 */
export function smokeAlarmStoreyFrom(storey: StoreyFacts, rooms: readonly RoomFacts[], devices: readonly Device[]): Obligation | null {
  const sleeping = rooms.filter((r) => r.storey === storey.id && (r.roomType === "bedroom" || r.sleeping));
  if (sleeping.length === 0) return null;
  const n = devices.filter((d) => d.storey === storey.id && d.kind === "smoke-detector").length;
  const s: Subject = { key: `level:${storey.id}`, elementIds: [], levelId: storey.id };
  const m = { measured: n, required: NBC_SMOKE_ALARM_STOREY.value.perStorey, unit: "count" as const, test: "at-least" as const, basis: BASIS.nbcSmokeAlarmStorey };
  if (n === 0) return failed("electrical.smoke-alarm", s, m, { code: "no-smoke-alarm-on-storey", params: {} }, { code: "add-smoke-alarm", params: {} });
  return needsInput("electrical.smoke-alarm", s, m, [{ what: "smoke-alarm.between-bedrooms-and-rest-of-storey", elementIds: sleeping.map((r) => r.id) }], { code: "hallway-alarm-not-measured", params: { alarms: n } });
}

/**
 * Carbon monoxide alarms, 9.32.3.9. An alarm inside every bedroom meets the placement without a corridor measurement. The article applies only with a fuel-burning appliance or a storage garage. Fuel is not in
 * the model.
 */
export function coAlarmFrom(storey: StoreyFacts, rooms: readonly RoomFacts[], devices: readonly Device[]): Obligation {
  const s: Subject = { key: `level:${storey.id}`, elementIds: [], levelId: storey.id };
  const basis = BASIS.nbcCoAlarm;
  const bedrooms = rooms.filter((r) => r.storey === storey.id && (r.roomType === "bedroom" || r.sleeping));
  const onLevel = devices.filter((d) => d.storey === storey.id && d.kind === "co-detector");
  const inside = bedrooms.filter((r) => onLevel.some((d) => d.room === r.id));
  const garage = rooms.some((r) => r.roomType === "garage");
  const m = { measured: inside.length, required: bedrooms.length, unit: "count" as const, test: "at-least" as const, basis };
  if (bedrooms.length === 0) {
    // 9.32.3.9 places alarms by bedrooms; an alarm on a floor with none is not what the clause measures, so it rests on no source (provisional).
    if (onLevel.length > 0) return proven("electrical.co-alarm", s, { measured: onLevel.length, required: 1, unit: "count", test: "at-least", basis: BASIS.unknown }, ok("alarm-on-floor"));
    return needsInput("electrical.co-alarm", s, { ...m, measured: 0, required: 0 }, [{ what: "fuel-burning-appliance-or-garage", elementIds: [] }], { code: "alarm-not-required-unless-fuel", params: {} });
  }
  if (inside.length === bedrooms.length) return proven("electrical.co-alarm", s, m, ok("alarm-in-each-bedroom"));
  if (garage && onLevel.length === 0) return failed("electrical.co-alarm", s, m, { code: "no-co-alarm", params: {} }, { code: "add-co-alarm", params: {} });
  const missing = [
    ...(!garage ? [{ what: "fuel-burning-appliance-or-garage", elementIds: bedrooms.map((r) => r.id) }] : []),
    { what: "co-alarm.path-to-bedroom", elementIds: bedrooms.filter((r) => !inside.includes(r)).map((r) => r.id) },
  ];
  return needsInput("electrical.co-alarm", s, m, missing, { code: garage ? "alarm-path-unknown" : "fuel-or-path-unknown", params: {} });
}

/** A kitchen has two small-appliance circuits: 20 A, single pole, with a receptacle in the kitchen on it (or called so). */
export function kitchenCircuitsFrom(room: RoomFacts, circuits: readonly Circuit[], devices: readonly Device[]): Obligation {
  const n = circuits.filter((c) => {
    if (c.amps !== 20 || c.poles !== 1) return false;
    return devices.some((d) => d.circuit === c.id && RECEPTACLE_TYPES.has(d.kind as never) && d.room === room.id) || /small appliance/i.test(c.label);
  }).length;
  const m = { measured: n, required: 2, unit: "count" as const, test: "at-least" as const, basis: BASIS.ruleOfThumb };
  return n >= 2 ? proven("electrical.kitchen-circuits", roomSubject(room), m, ok("two-appliance-circuits")) : failed("electrical.kitchen-circuits", roomSubject(room), m, { code: "too-few-appliance-circuits", params: {} }, { code: "add-appliance-circuits", params: { atLeast: 2 } });
}
