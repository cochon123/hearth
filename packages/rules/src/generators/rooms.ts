import { STAIR_MIN_LANDING_MM, SWITCHBACK_MIN_ARRIVAL_MM, SWITCHBACK_MIN_FOOT_MM } from "@hearth/engine/src/core/geometry/stairs";
import { isRoof, isRoom, isWall } from "@hearth/engine/src/core/model/guards";
import { stairPlanForRoom } from "@hearth/engine/src/core/model/queries";
import { CEILING_LIVING_MM, polygonsOverlap, requiredCeilingMm } from "@hearth/engine/src/systems/architecture/plan-facts";
import { deriveDrainage, undrainedRoofs } from "@hearth/engine/src/core/drainage/drainage";
import { hasLot, siteSoil } from "@hearth/engine/src/core/site/site";
import { BASIS } from "../basis";
import { owes } from "../duties";
import { factsOf } from "../facts";
import type { LedgerContext } from "../context";
import { NBC_STAIR_WIDTH } from "../records";
import { stairConnections } from "../stair-connection";
import { daylightOf, freshAirOf } from "../air";
import { energyObligations } from "../energy";
import { egressOf, headroomOf } from "../life";
import {
  ceilingMinimumFrom,
  doorSizeFrom,
  openingFitFrom,
  roofCoverFrom,
  roomOverlapFrom,
  roomSizeFrom,
  roomSubject,
  roomSupplyFrom,
  coAlarmFrom,
  kitchenCircuitsFrom,
  lightingFrom,
  receptacleCoverageFrom,
  smokeAlarmFrom,
  smokeAlarmStoreyFrom,
  stairDoorFrom,
  stairStepsFrom,
  storeyStairFrom,
  wallFitFrom,
  wayInFrom,
} from "../building-measures";
import type { RoomFacts } from "../building-facts";
import type { ElementFacts } from "../facts";
import { byCheck, compare, failed, needsInput, ok, proven, round, type Subject } from "../make";
import type { Owed } from "../owed";
import type { Basis, Obligation } from "../types";

/** Hearth's own target for living space: flat ceilings are held to 2.3 m throughout. Not a clause; the Alberta table's area conditions are not measured. */
function ceilingTarget(s: Subject, clear: number, required: number): Obligation {
  return compare(
    "room.ceiling-target",
    s,
    { measured: round(clear, 0), required: Math.max(required, CEILING_LIVING_MM), unit: "mm", test: "at-least", basis: BASIS.ruleOfThumb },
    { detail: { code: "below-design-target", params: {} }, satisfy: { code: "raise-storey", params: { toMm: CEILING_LIVING_MM } } },
  );
}

/** What a room owes depends on its type, and on whether a bed stands in it. */
const dutiesOf = (room: RoomFacts): ElementFacts => ({ kind: "room", type: room.roomType, levelId: room.storey, sleeping: room.sleeping, conditioned: room.conditioned });

/**
 * What the building's rooms, stairs, walls and openings owe. A room is the space its walls enclose (the building's, in its ids); what each measure needs of it (area, ceiling, the way in, what covers
 * it) the checks measured on the building (`building-facts.ts`). The measures that still read the shape (a bedroom's way out, daylight and fresh air, a stair's landings and headroom) are written for
 * the shape's room that stands for the building's, and their ids moved over as they are added; a space with no room of the shape's is not asked of them.
 */
export function roomObligations(ctx: LedgerContext, out: Owed): void {
  const built = ctx.building;
  // A house the importer cannot read has no building: the check has already said so (arch.check.unreadable), and no room is asked of it.
  if (!built) return;
  const { model } = ctx;
  const { facts, back, forward } = built;
  const shape = (make: () => Obligation) => {
    out.fromShape = forward;
    out.add(make());
    out.fromShape = null;
  };
  const shapeRoom = (room: RoomFacts) => {
    const el = model.elements[back(room.id)];
    return el && isRoom(el) ? el : null;
  };
  const rooms = [...facts.rooms.values()].sort((a, b) => (a.id < b.id ? -1 : 1));
  // (a house with no wiring at all owes each room its light, outlets and alarms, as a wired house does)
  const electrical = facts.electrical;
  const plumbing = facts.plumbing.context;
  const hasPlumbing = plumbing.fixtures.length + plumbing.runs.length + plumbing.stacks.length > 0;

  for (const storey of facts.storeys) {
    const here = rooms.filter((r) => r.storey === storey.id);
    for (const room of here) {
      const s = roomSubject(room);
      const duties = dutiesOf(room);
      const mine = shapeRoom(room);
      if (mine && owes("room.egress", duties)) shape(() => egressOf(model, mine));
      if (owes("room.way-in", duties)) out.add(wayInFrom(room, storey));
      if (owes("hvac.room-supply", duties)) out.add(roomSupplyFrom(room));
      if (owes("electrical.lighting", duties)) {
        // The engine measures wall spacing for every living room but the kitchen (which has its own counter rule) and an open courtyard.
        const measurable = room.roomType !== "kitchen" && !(room.roomType === "other" && room.intent === "open-to-sky");
        out.add(measurable ? receptacleCoverageFrom(room, electrical.coverage.get(room.id)) : byCheck("electrical.receptacle-coverage", s, BASIS.cecReceptacleSpacing));
        out.add(lightingFrom(room, electrical.devices));
      }
      if (owes("electrical.smoke-alarm", duties)) out.add(smokeAlarmFrom(room, electrical.devices));
      if (owes("electrical.kitchen-circuits", duties)) out.add(kitchenCircuitsFrom(room, electrical.circuits, electrical.devices));
      // (a house with no plumbing at all owes no room its fixtures: its finding stands unowned, as it did)
      if (hasPlumbing && owes("plumbing.room-fixtures", duties)) out.add(byCheck("plumbing.room-fixtures", s, BASIS.ruleOfThumb));
      if (mine && owes("room.daylight", duties)) shape(() => daylightOf(model, mine));
      if (mine && owes("room.fresh-air", duties)) shape(() => freshAirOf(model, mine));
      out.add(roomSizeFrom(room));
      out.add(roomOverlapFrom(room));
      // Every room owes a cover above it: a roof, or another storey's floor. Owed per room, so taking the roof off cannot take the debt with it.
      out.add(roofCoverFrom(room));

      // Ceiling height, measured on the building's own floors and walls. The Alberta table's value is its minimum for every room it governs. Living space is also held to Hearth's own higher target,
      // kept apart so it is never read as the Alberta clause.
      const required = room.ceilingRequiredMm;
      if (required !== null) {
        const alberta = ceilingMinimumFrom(room, facts.masterBedroom);
        if (alberta) out.add(alberta);
        if (owes("room.ceiling-target", duties)) out.add(ceilingTarget(s, room.ceilingClearMm, required));
      }
    }
    out.add(coAlarmFrom(storey, rooms, electrical.devices));
    const alarms = smokeAlarmStoreyFrom(storey, rooms, electrical.devices);
    if (alarms) out.add(alarms);
    // A storey with no rooms is still held to the living-space ceiling, as the engine does.
    if (here.length === 0) {
      const required = requiredCeilingMm(null) ?? 0;
      const empty: Subject = { key: `level:${storey.id}`, elementIds: [], levelId: storey.id };
      out.add(ceilingTarget(empty, storey.emptyCeilingClearMm, required));
    }
  }

  stairs(ctx, out, rooms, shape, shapeRoom);
  doorsAndOpenings(ctx, out);
}

/**
 * Stair width, 9.8.2.1.(4): at least one stair between each pair of floor levels of a dwelling is 860 mm wide. Stair rooms that serve the same two
 * floors (the lower and the upper room of one stacked stair, or a second stair) are one connection; it passes when the widest of them does.
 */
function stairWidths(ctx: LedgerContext, out: Owed): void {
  const { model } = ctx;
  const basis = BASIS.nbcStairWidth;
  const need = NBC_STAIR_WIDTH.value.withinDwellingMm;
  for (const g of stairConnections(model).values()) {
    const ids = g.rooms.map((r) => r.id).sort();
    const s: Subject = { key: `stairs:${g.key}`, elementIds: ids, levelId: g.fromLevelId };
    const m = { measured: round(g.widestMm, 0), required: need, unit: "mm" as const, test: "at-least" as const, basis };
    out.add(
      g.widestMm >= need - 0.5
        ? proven("stair.width", s, m, ok("one-stair-wide-enough"))
        : failed("stair.width", s, m, { code: "no-stair-wide-enough", params: { stairs: ids.length } }, { code: "widen-stair-room", params: { toMm: need } }),
      ids,
    );
  }
}

function stairs(ctx: LedgerContext, out: Owed, rooms: readonly RoomFacts[], shape: (make: () => Obligation) => void, shapeRoom: (room: RoomFacts) => RoomElementOf | null): void {
  const { model } = ctx;
  const { facts, forward } = ctx.building!;
  // (the stair widths are asked of the shape's stair rooms, in the shape's ids)
  out.fromShape = forward;
  stairWidths(ctx, out);
  out.fromShape = null;
  for (const room of rooms) {
    if (room.roomType !== "stair") continue;
    const s = roomSubject(room);
    const basis = BASIS.ruleOfThumb;
    const mine = shapeRoom(room);
    if (!room.stair) {
      const noPlan = { code: "room-too-small-for-stair", params: {} };
      for (const kind of ["stair.rise", "stair.run", "stair.landing"] as const)
        out.add(failed(kind, s, { measured: null, required: null, unit: null, test: null, basis }, noPlan, { code: "enlarge-stair-room", params: {} }));
    } else {
      const steps = stairStepsFrom(s, room.stair.riserMm, room.stair.goingMm);
      out.add(steps.rise);
      out.add(steps.run);
      // Landings, end by end, against the planner's own limits: a straight flight wants 900 mm at the foot and past the top nosing; a turn is allowed 500 mm at the foot and 750 mm at the arrival
      // platform. Width, going and rise are other debts. Measured on the flights the building laid in this room (`facts.rooms`), so a stair the building planned always owes its landings.
      const plan = room.stair;
      const needFoot = plan.kind === "straight" ? STAIR_MIN_LANDING_MM : SWITCHBACK_MIN_FOOT_MM;
      const needTop = plan.kind === "straight" ? STAIR_MIN_LANDING_MM : SWITCHBACK_MIN_ARRIVAL_MM;
      const footShort = plan.footMm < needFoot - 1;
      const topShort = plan.topMm < needTop - 1;
      // The end that is short is the one reported; with both fine, the foot's numbers stand for the pair.
      const [measured, required] = topShort && !footShort ? [plan.topMm, needTop] : [plan.footMm, needFoot];
      const m = { measured: round(measured, 0), required, unit: "mm" as const, test: "at-least" as const, basis };
      out.add(
        footShort || topShort
          ? failed("stair.landing", s, m, { code: topShort && !footShort ? "top-landing-too-short" : "foot-landing-too-short", params: {} }, { code: "lengthen-stair-room", params: { landingMm: required } })
          : proven("stair.landing", s, m, ok("landings-fit")),
      );
    }
    // One row per flight, on the room it leaves. The room it arrives in is the same flight.
    if (mine) {
      const sorted = facts.storeys;
      const index = sorted.findIndex((l) => l.id === room.storey);
      const above = sorted[index + 1];
      const below = sorted[index - 1];
      const arrivalOfLower = !above && !!below && rooms.some((other) => other.roomType === "stair" && other.storey === below.id && stairsOverlap(shapeRoom(other), mine));
      if (!arrivalOfLower) shape(() => headroomOf(model, mine));
    }
    // A stair needs a passage onto each storey it serves.
    out.add(stairDoorFrom(room));
  }
  for (const storey of facts.storeys) {
    if (storey.stairAccess !== "entry") out.add(storeyStairFrom(storey, facts.storeys.length));
  }
  for (const room of rooms) {
    if (room.roomType === "elevator") out.add(byCheck("lift.shaft", roomSubject(room), BASIS.ruleOfThumb));
  }
}

type RoomElementOf = Parameters<typeof stairPlanForRoom>[1];
const stairsOverlap = (a: RoomElementOf | null, b: RoomElementOf): boolean => !!a && polygonsOverlap(a.polygon, b.polygon);

function doorsAndOpenings(ctx: LedgerContext, out: Owed): void {
  const { facts } = ctx.building!;
  for (const wall of [...facts.walls.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) out.add(wallFitFrom(wall));
  for (const o of [...facts.openings.values()].sort((a, b) => (a.id < b.id ? -1 : 1))) {
    if (o.kind === "door" && owes("door.size", { kind: "door", type: o.style, levelId: o.storey })) out.add(doorSizeFrom(o));
    out.add(openingFitFrom(o, facts.walls.get(o.wall)?.lengthMm ?? 0));
  }
}

/** What the house as a whole owes, still read off the shape: a roof that drains, where it stands and what the shell loses. */
export function houseObligations(ctx: LedgerContext, out: Owed): void {
  const { model } = ctx;
  const house: Subject = { key: "house", elementIds: [] };
  const hasWalls = Object.values(model.elements).some(isWall);
  const rooms = Object.values(model.elements).filter(isRoom);
  if (rooms.length > 0 || hasWalls) {
    out.add(byCheck("house.entry", house, BASIS.ruleOfThumb));
    out.add(byCheck("house.program", house, BASIS.ruleOfThumb));
  }

  // Rain has to leave every roof.
  if (hasWalls) {
    const undrained = new Set(undrainedRoofs(deriveDrainage(model)).map((r) => r.roofId));
    for (const roof of Object.values(model.elements).filter(isRoof)) {
      const s: Subject = { key: roof.id, elementIds: [roof.id], levelId: roof.levelId };
      const m = { measured: undrained.has(roof.id) ? 0 : 1, required: 1, unit: "yes-no" as const, test: "equals" as const, basis: BASIS.ruleOfThumb };
      out.add(
        undrained.has(roof.id)
          ? failed("roof.drainage", s, m, { code: "roof-cannot-drain", params: {} }, { code: "change-roof-so-it-drains", params: {} })
          : proven("roof.drainage", s, m, ok("roof-drains")),
      );
    }
  }

  // Where the house stands: what is not told is what is missing.
  const settings = model.settings;
  const need = (kind: "site.location" | "site.lot" | "site.soil" | "site.services", missing: string[], basis: Basis = BASIS.unknown) => {
    const s: Subject = { key: "house", elementIds: [] };
    const m = { measured: missing.length === 0 ? 1 : 0, required: 1, unit: "yes-no" as const, test: "equals" as const, basis };
    out.add(
      missing.length > 0
        ? needsInput(kind, s, m, missing.map((what) => ({ what, elementIds: [] })))
        : proven(kind, s, m, ok("told")),
    );
  };
  if (!hasWalls) return;
  need("site.location", settings?.location?.country ? [] : ["house.location"]);
  need("site.lot", hasLot(settings?.site) ? [] : ["site.lot"]);
  const soil = siteSoil(settings?.site);
  need("site.soil", soil === "unknown" ? ["site.soil"] : soil === "fill" ? ["site.soil-report"] : []);
  need("site.services", [...(settings?.site?.water ? [] : ["site.water"]), ...(settings?.site?.waste ? [] : ["site.waste"])]);
  if (hasLot(settings?.site)) out.add(byCheck("site.setbacks", { key: "house", elementIds: [] }, BASIS.unknown));
  else out.add(needsInput("site.setbacks", { key: "house", elementIds: [] }, { basis: BASIS.unknown }, [{ what: "site.lot", elementIds: [] }]));

  // Heat through the shell, on the row for the town's degree-days. No town is a question, never a proof.
  for (const obligation of energyObligations(model)) out.add(obligation);
  out.add(byCheck("envelope.vapour-barrier", { key: "house", elementIds: [] }, BASIS.unknown));
  for (const wall of Object.values(model.elements).filter(isWall)) {
    if (owes("envelope.wall-build-up", factsOf(wall))) out.add(byCheck("envelope.wall-build-up", { key: wall.id, elementIds: [wall.id], levelId: wall.levelId }, BASIS.unknown));
  }
}
