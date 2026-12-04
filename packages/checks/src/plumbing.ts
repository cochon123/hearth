/**
 * What is wrong with the plumbing of a resolved building. The pipe networks are the compiler's product (`building.plumbing`: where each drain, vent and supply line goes, what it carries, which
 * traps are vented); this reads that product and the building's walls, rooms and openings. Ids are the building's; the editor maps them back to the shape's.
 *
 * The walk of each run through walls, floors and ceilings, which the trades share, is the routes product (`routeIssues`).
 */
import type { Issue } from "@hearth/engine/src/core/validation/types";
import { distance, type Point2 } from "@hearth/engine/src/core/geometry/points";
import { distanceToPolygonBoundary, pointInPolygon, polygonArea } from "@hearth/engine/src/core/geometry/polygons";
import { projectPointOnSegment, rangesOverlap } from "@hearth/engine/src/core/geometry/segments";
import { rectangleFootprint } from "@hearth/engine/src/core/spatial";
import { formatArea, formatLength, formatSize, formatVolume } from "@hearth/engine/src/core/geometry/units";
import type { PlumbingProduct, TrapFact } from "@hearth/compiler";
import { plumbingFacts } from "@hearth/compiler";
import {
  DIRECT_VENT_MAX_MM,
  GAS_ROOM_AIR_MIN_M3,
  HEAT_PUMP_MIN_ROOM_M3,
  HOT_WATER_MAX_LENGTH_MM,
  POWER_VENT_MAX_MM,
  MAX_DRAIN_SLOPE_PERCENT,
  WALL_SNAP_MM,
  heaterVenting,
  minBuildingDrainDiameter,
  minDiameterForDfu,
  minDrainSlopePercent,
  minStackDiameter,
  minSupplyDiameter,
  specFor,
} from "@hearth/engine/src/systems/plumbing/catalog";
import { FRAMING_DEPTH_MM } from "@hearth/engine/src/systems/services/rules";
import type { FixtureType } from "@hearth/engine/src/systems/plumbing/types";
import { needsSide, type FixtureFact } from "@hearth/engine/plumbing";
import type { CheckContext, RoomFact } from "./context";
import { classifyShell, closestWall, hasLevelBelow, modelled, openingsOnWall } from "./shell";

const SYS = "plumbing";
const mm = (n: number): number => n / 10;
const size = (c: CheckContext, n: number) => formatSize(n, c.units);
const length = (c: CheckContext, n: number, digits = 2) => formatLength(n, c.units, digits);
const area = (c: CheckContext, n: number, digits = 1) => formatArea(n, c.units, digits);
const volume = (c: CheckContext, n: number) => formatVolume(n, c.units);

type Fixture = FixtureFact & { fuel?: string; venting?: string };
interface Pipe {
  id: string;
  levelId: string;
  runType: string;
  diameterMm: number;
  slopePercent?: number;
  fromId?: string;
  toId?: string;
  name?: string;
}

/** The fixtures, pipes and stacks of the building, in the units and shape the findings speak. */
function factsOf(c: CheckContext) {
  const facts = plumbingFacts(c.building);
  const traits = new Map(c.building.fixtures.map((f) => [f.fixture, f.traits]));
  const fixtures: Fixture[] = facts.fixtures.map((f) => ({ ...f, fuel: traits.get(f.id)?.["fuel"], venting: traits.get(f.id)?.["venting"] }));
  const pipes = new Map<string, Pipe>(facts.runs.map((r) => [r.id, { id: r.id, levelId: r.levelId, runType: r.runType, diameterMm: r.diameterMm, slopePercent: r.slopePercent, fromId: r.fromId, toId: r.toId, name: r.name }]));
  const stacks = facts.stacks;
  return { fixtures, pipes, stacks, fixtureById: new Map(fixtures.map((f) => [f.id, f])) };
}

const label = (f: Fixture): string => f.name ?? specFor(f.fixtureType).label;
const isTrap = (f: Fixture): boolean => specFor(f.fixtureType).hasTrap;

function roomContaining(c: CheckContext, fixture: Fixture): RoomFact | null {
  for (const room of c.rooms) if (room.levelId === fixture.levelId && pointInPolygon(fixture.position, room.polygon)) return room;
  return null;
}

function wallClearance(c: CheckContext, levelId: string, p: Point2): number {
  const snap = closestWall(c, levelId, p, 2000);
  if (!snap) return Infinity;
  return Math.max(0, snap.distanceMm - snap.wall.thicknessMm / 2);
}

/** Whether a fixture stands against an outside wall (the nearest wall within reach, or the nearest outside wall). */
function onExteriorWall(c: CheckContext, f: Fixture): boolean {
  const host = closestWall(c, f.levelId, f.position, WALL_SNAP_MM, (w) => w.wallRole === "external")?.wall;
  return Boolean(host);
}

/** Rooms where a boxed-in stack or pipe against the wall is ordinary. */
const SERVICE_ROOMS = new Set<string>(["closet", "laundry", "garage", "pantry", "bathroom", "powder"]);

function roomProgramIssues(c: CheckContext, fixtures: Fixture[]): Issue[] {
  const issues: Issue[] = [];
  // Basic room program is part of a usable house: equipment elsewhere in the building does not satisfy a room's fixtures.
  for (const room of c.rooms) {
    const required = room.roomType === "kitchen"
      ? ["kitchen-sink"]
      : room.roomType === "bathroom"
        ? ["toilet", "lavatory", "shower-or-bathtub"]
        : room.roomType === "powder"
          ? ["toilet", "lavatory"]
          : [];
    for (const fixtureType of required) {
      const found = fixtures.some((fixture) =>
        fixture.levelId === room.levelId &&
        pointInPolygon(fixture.position, room.polygon) &&
        (fixtureType === "shower-or-bathtub" ? fixture.fixtureType === "shower" || fixture.fixtureType === "bathtub" : fixture.fixtureType === fixtureType),
      );
      if (found) continue;
      const requirement = fixtureType === "shower-or-bathtub" ? "a shower or bathtub" : `a ${specFor(fixtureType as FixtureType).label.toLowerCase()}`;
      const roomLabel = room.roomType === "powder" ? "powder room" : room.roomType;
      issues.push({
        id: `plumbing.room.fixture.${room.id}.${fixtureType}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.room.fixture.missing",
        title: `This ${roomLabel} has no ${requirement.slice(2)}`,
        message: `${roomLabel[0]!.toUpperCase() + roomLabel.slice(1)} “${room.name ?? room.id}” has no ${requirement.slice(2)} inside it.`,
        suggestion: `Add ${requirement} to this room and connect its water and waste.`,
        elementIds: [room.id],
        levelId: room.levelId,
      });
    }
  }
  const bedrooms = c.rooms.filter((room) => room.roomType === "bedroom");
  const inRoom = (room: RoomFact, types: readonly string[]) => fixtures.some((f) => f.levelId === room.levelId && types.includes(f.fixtureType) && pointInPolygon(f.position, room.polygon));
  const hasSanitaryBathroomGroup = c.rooms.some((room) => room.roomType === "bathroom" && inRoom(room, ["toilet"]) && inRoom(room, ["lavatory"]) && inRoom(room, ["shower", "bathtub"]));
  if (bedrooms.length > 0 && !hasSanitaryBathroomGroup) {
    issues.push({
      id: "plumbing.dwelling.bathroom.missing",
      systemId: SYS,
      severity: "error",
      code: "plumbing.dwelling.bathroom.missing",
      title: "The home has bedrooms but no complete bathroom",
      message: "A home with bedrooms needs at least one bathroom with a toilet, a basin, and a shower or bathtub.",
      suggestion: "Add a bathroom with its toilet, basin, and shower or bathtub, and connect their water and waste.",
      elementIds: bedrooms.map((room) => room.id),
    });
  }
  return issues;
}

function drainIssues(c: CheckContext, product: PlumbingProduct, pipes: Map<string, Pipe>, fixtureById: Map<string, Fixture>): Issue[] {
  const issues: Issue[] = [];
  const feedsOf = new Set(product.drains.filter((d) => d.outlet.kind === "run").map((d) => (d.outlet as { id: string }).id));
  for (const info of product.drains) {
    const run = pipes.get(info.pipe);
    if (!run) continue;
    const name = `“${run.name ?? "Drain"}”`;
    const slope = run.slopePercent;
    const minSlope = minDrainSlopePercent(run.diameterMm);
    if (slope == null) {
      issues.push({
        id: `plumbing.run.slope.missing.${run.id}`,
        code: "plumbing.run.slope.missing",
        systemId: SYS,
        severity: "warning",
        message: `Drain ${name} has no slope. Waste needs at least ${minSlope}% fall at ${size(c, run.diameterMm)}.`,
        elementIds: [run.id],
        levelId: run.levelId,
        fix: { type: "element.update", payload: { id: run.id, patch: { slopePercent: 2 } } },
      });
    } else if (slope < minSlope || slope > MAX_DRAIN_SLOPE_PERCENT) {
      issues.push({
        id: `plumbing.run.slope.range.${run.id}`,
        code: "plumbing.run.slope.range",
        systemId: SYS,
        severity: "error",
        message: slope < minSlope
          ? `Drain ${name} falls ${slope.toFixed(1)}%. A ${size(c, run.diameterMm)} drain needs at least ${minSlope}% or waste settles in it.`
          : `Drain ${name} falls ${slope.toFixed(1)}%. Past ${MAX_DRAIN_SLOPE_PERCENT}% water outruns the solids it should carry.`,
        elementIds: [run.id],
        levelId: run.levelId,
        fix: { type: "element.update", payload: { id: run.id, patch: { slopePercent: 2 } } },
      });
    }

    if (info.reversed) {
      issues.push({
        id: `plumbing.drain.backwards.${run.id}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.drain.backwards",
        title: "This drain is drawn against its flow",
        message: `Drain ${name} starts at the stack and runs out to the fixture, so its fall points the wrong way.`,
        suggestion: "Flip it so it falls from the fixture to the stack.",
        elementIds: [run.id],
        levelId: run.levelId,
        fix: { type: "plumbing.reverseRun", payload: { id: run.id } },
        fixLabel: "Flip the drain",
      });
    }

    const fixtureIds = info.fixtures;
    const dfu = info.dfuMilli / 1000;
    if (info.toilets > 0 && run.diameterMm < 75) {
      issues.push({
        id: `plumbing.run.dia.toilet.${run.id}`,
        code: "plumbing.run.dia.toilet",
        systemId: SYS,
        severity: "error",
        message: `Drain ${name} carries a toilet at ${size(c, run.diameterMm)}. A toilet needs at least ${size(c, 75)} all the way to the stack.`,
        elementIds: [run.id, ...fixtureIds],
        levelId: run.levelId,
        fix: { type: "element.update", payload: { id: run.id, patch: { diameterMm: 75 } } },
      });
    } else if (dfu > 0) {
      const need = Math.max(info.building ? minBuildingDrainDiameter(dfu, info.toilets) : minDiameterForDfu(dfu, info.toilets), info.toilets > 0 ? 75 : 38);
      if (run.diameterMm + 0.05 < need) {
        issues.push({
          id: `plumbing.run.dia.dfu.${run.id}`,
          code: "plumbing.run.dia.dfu",
          systemId: SYS,
          severity: "error",
          message: `Drain ${name} is ${size(c, run.diameterMm)} but carries ${dfu} fixture units${info.toilets ? ` and ${info.toilets} toilet${info.toilets > 1 ? "s" : ""}` : ""} from ${fixtureIds.length} fixture${fixtureIds.length === 1 ? "" : "s"}. It needs ${size(c, need)}.`,
          elementIds: [run.id, ...fixtureIds],
          levelId: run.levelId,
          fix: { type: "element.update", payload: { id: run.id, patch: { diameterMm: need } } },
        });
      }
    } else if (run.diameterMm < 38) {
      issues.push({
        id: `plumbing.run.dia.min.${run.id}`,
        code: "plumbing.run.dia.min",
        systemId: SYS,
        severity: "error",
        message: `Drain ${name} is smaller than ${size(c, 38)}.`,
        elementIds: [run.id],
        levelId: run.levelId,
        fix: { type: "element.update", payload: { id: run.id, patch: { diameterMm: 38 } } },
      });
    }

    // Upstairs, waste has to make its whole fall, from the farthest trap, inside the floor framing.
    const endsHere = info.outlet.kind !== "run";
    if (endsHere && hasLevelBelow(c, run.levelId) && mm(info.fallToOutlet) + run.diameterMm > FRAMING_DEPTH_MM) {
      issues.push({
        id: `plumbing.drain.fall.${run.id}`,
        systemId: SYS,
        severity: "warning",
        code: "plumbing.drain.fall",
        title: "This drain cannot fall inside the floor",
        message: `Waste reaching the end of ${name} has dropped ${size(c, mm(info.fallToOutlet))} since the farthest trap, plus the ${size(c, run.diameterMm)} pipe: more than the ${size(c, FRAMING_DEPTH_MM)} floor framing.`,
        suggestion: "Bring the fixtures and the stack closer together, or plan a dropped ceiling in the room below.",
        elementIds: [run.id],
        levelId: run.levelId,
      });
    }

    if (mm(info.length) < 20) {
      issues.push({
        id: `plumbing.run.short.${run.id}`,
        code: "plumbing.run.short",
        systemId: SYS,
        severity: "warning",
        message: `Drain ${name} is shorter than ${size(c, 20)}.`,
        elementIds: [run.id],
        levelId: run.levelId,
      });
    }

    // A pipe to nowhere, at either end. A dishwasher's own drain is reported at the dishwasher.
    const feeds = feedsOf.has(run.id);
    const ownDishwasher = [run.fromId, run.toId].some((id) => {
      const fixture = id ? fixtureById.get(id) : undefined;
      return Boolean(fixture && specFor(fixture.fixtureType).drainsInto);
    });
    if (ownDishwasher) {
      // covered by plumbing.fixture.dishwasher.direct
    } else if (info.source_.kind === "none" && !feeds) {
      issues.push({
        id: `plumbing.drain.orphan.${run.id}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.drain.orphan",
        title: "This drain serves nothing",
        message: `Drain ${name} starts at no fixture and no other pipe runs into it.`,
        suggestion: "Start it at the trap it serves, or remove it.",
        elementIds: [run.id],
        levelId: run.levelId,
        fix: { type: "element.remove", payload: { id: run.id } },
        fixLabel: "Remove the pipe",
      });
    } else if (!info.reaches) {
      issues.push({
        id: `plumbing.drain.deadend.${run.id}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.drain.deadend",
        title: "This drain empties into nothing",
        message: `Drain ${name} does not end at a stack, the building drain, or another drain.`,
        suggestion: "Carry it to a stack, or tie it into a drain that reaches one.",
        elementIds: [run.id],
        levelId: run.levelId,
      });
    }
  }
  return issues;
}

function ventIssues(product: PlumbingProduct, pipes: Map<string, Pipe>): Issue[] {
  const issues: Issue[] = [];
  for (const vent of product.vents) {
    if (vent.source_.kind !== "none" && vent.reachesStack) continue;
    const run = pipes.get(vent.pipe);
    if (!run) continue;
    const name = `“${run.name ?? "Vent"}”`;
    issues.push({
      id: `plumbing.vent.orphan.${run.id}`,
      systemId: SYS,
      severity: "error",
      code: "plumbing.vent.orphan",
      title: "This vent goes nowhere",
      message: vent.source_.kind === "none"
        ? `Vent ${name} is not connected to any trap or drain, so it vents nothing.`
        : `Vent ${name} does not reach a stack, so it never gets to open air.`,
      suggestion: "Run it from the trap it serves to a stack, or remove it.",
      elementIds: [run.id],
      levelId: run.levelId,
      fix: { type: "element.remove", payload: { id: run.id } },
      fixLabel: "Remove the pipe",
    });
  }
  return issues;
}

function fixtureDrainIssues(c: CheckContext, product: PlumbingProduct, fixtures: Fixture[], pipes: Map<string, Pipe>): Issue[] {
  const issues: Issue[] = [];
  const dishwasherSink = new Map(product.dishwashers.map((d) => [d.fixture, d.sink]));
  const trapOf = new Map<string, TrapFact>(product.traps.map((t) => [t.fixture, t]));
  for (const fixture of fixtures) {
    const spec = specFor(fixture.fixtureType);
    if (spec.drainsInto) {
      if (!dishwasherSink.get(fixture.id)) {
        issues.push({
          id: `plumbing.fixture.dishwasher.sink.${fixture.id}`,
          systemId: SYS,
          severity: "error",
          code: "plumbing.fixture.dishwasher.sink",
          title: "This dishwasher has no sink to drain into",
          message: `“${label(fixture)}” drains through an air gap into the kitchen sink, but no kitchen sink is within ${length(c, 1800, 1)}.`,
          suggestion: "Set the dishwasher right beside the kitchen sink.",
          elementIds: [fixture.id],
          levelId: fixture.levelId,
        });
      }
      for (const info of product.drains) {
        const run = pipes.get(info.pipe);
        if (!run || (run.fromId !== fixture.id && run.toId !== fixture.id)) continue;
        issues.push({
          id: `plumbing.fixture.dishwasher.direct.${run.id}`,
          systemId: SYS,
          severity: "warning",
          code: "plumbing.fixture.dishwasher.direct",
          title: "This dishwasher has its own drain",
          message: `“${label(fixture)}” has a separate drain. A dishwasher empties through an air gap into the sink's drain, so food waste cannot siphon back.`,
          suggestion: "Remove this pipe; the sink's drain carries the dishwasher.",
          elementIds: [run.id, fixture.id],
          levelId: fixture.levelId,
          fix: { type: "element.remove", payload: { id: run.id } },
          fixLabel: "Remove the pipe",
        });
      }
      continue;
    }
    if (!isTrap(fixture)) continue;
    const info = trapOf.get(fixture.id);
    if (!info?.reaches) {
      issues.push({
        id: `plumbing.fixture.nodrain.${fixture.id}`,
        code: "plumbing.fixture.nodrain",
        systemId: SYS,
        severity: "error",
        message: `“${label(fixture)}” has no drain reaching a stack. A fixture without a drain path cannot be installed.`,
        suggestion: "Connect drains to the nearest stack.",
        elementIds: [fixture.id],
        levelId: fixture.levelId,
        fix: { type: "plumbing.connectAllToNearestStack", payload: { levelId: fixture.levelId } },
        fixLabel: "Connect drains",
      });
    }
    if (info && info.pipes.length > 1) {
      const keep = info.path[0] ?? info.pipes[0]!;
      const extra = info.pipes.filter((id) => id !== keep);
      issues.push({
        id: `plumbing.fixture.drain.duplicate.${fixture.id}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.fixture.drain.duplicate",
        title: "This fixture has two drains",
        message: `“${label(fixture)}” has ${info.pipes.length} drains leaving one trap. Only one can be installed.`,
        suggestion: "Keep the drain to the nearer stack and remove the other.",
        elementIds: [fixture.id, ...extra],
        levelId: fixture.levelId,
        fix: { type: "element.remove", payload: { id: extra[0]! } },
        fixLabel: "Remove the extra drain",
      });
    }
    if (info && !info.vent.vented) {
      const why = info.reaches?.kind === "stack"
        ? `Its drain runs ${length(c, mm(info.vent.trapArm), 1)} to the stack; a ${size(c, mm(info.vent.diameter))} trap may be at most ${length(c, mm(info.vent.limit), 1)} from its vent, and it has no vent pipe of its own.`
        : "It has no vent pipe reaching a stack, so the trap can be siphoned dry and let sewer gas in.";
      issues.push({
        id: `plumbing.fixture.unvented.${fixture.id}`,
        code: "plumbing.fixture.unvented",
        systemId: SYS,
        severity: "error",
        message: `“${label(fixture)}” is not vented. ${why}`,
        suggestion: "Run a vent from the fixture to a stack.",
        elementIds: [fixture.id],
        levelId: fixture.levelId,
        fix: { type: "plumbing.ventFixture", payload: { fixtureId: fixture.id } },
        fixLabel: "Add a vent",
      });
    }
  }
  return issues;
}

function stackIssues(c: CheckContext, product: PlumbingProduct, stacks: readonly { id: string; levelId: string; position: Point2; diameterMm: number; name?: string }[], fixtures: Fixture[]): Issue[] {
  const issues: Issue[] = [];
  const order = [...c.levels].sort((a, b) => a.elevationMm - b.elevationMm);
  const lowest = order[0];
  const hasSewer = fixtures.some((f) => f.fixtureType === "sewer-connection");
  const levelName = (id: string) => c.levels.find((l) => l.id === id)?.name;

  for (const stack of stacks) issues.push(...stackPlacementIssues(c, stack));

  for (const group of product.stacks) {
    const ids = group.storeys.map((s) => `${group.stack}@${s}`);
    const baseLevel = group.storeys[0]!;
    const topLevel = group.storeys[group.storeys.length - 1]!;
    const name = `“${stacks.find((s) => s.id === ids[0])?.name ?? "Stack"}”`;
    if (!group.carriesWaste) {
      // A stack only vents collect in is a vent stack: it needs the roof, not the sewer.
    } else if (lowest && baseLevel !== lowest.id) {
      issues.push({
        id: `plumbing.stack.base.${ids[0]}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.stack.base",
        title: "This stack never reaches the building drain",
        message: `Stack ${name} stops at ${levelName(baseLevel) ?? "its lowest floor"}. Waste has to fall all the way down to the building drain under ${lowest.name}.`,
        suggestion: "Carry the stack down through every floor below, in walls that line up.",
        elementIds: ids,
        levelId: baseLevel,
      });
    } else if (hasSewer && !group.toSewer) {
      issues.push({
        id: `plumbing.stack.sewer.${ids[0]}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.stack.sewer",
        title: "This stack does not reach the sewer",
        message: `Nothing carries the waste from the foot of stack ${name} to the sewer connection.`,
        suggestion: "Run a building drain from the foot of each stack to the sewer connection, with a cleanout at the base.",
        elementIds: ids,
        levelId: baseLevel,
        fix: { type: "plumbing.connectStacksToSewer", payload: {} },
        fixLabel: "Run the building drain",
      });
    }
    // Every stack vents through the roof: it cannot stop under a floor that covers it.
    if (group.stopsUnder) {
      const above = levelName(group.stopsUnder) ?? "the floor above";
      issues.push({
        id: `plumbing.stack.roof.${ids[0]}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.stack.roof",
        title: "This stack stops under a floor",
        message: `Stack ${name} ends under ${above}, so it cannot vent through the roof.`,
        suggestion: `Carry the stack up through ${above} to the roof, in a wall there.`,
        elementIds: ids,
        levelId: topLevel,
      });
    }
    const dfu = group.load.dfuMilli / 1000;
    if (dfu > 0) {
      const need = Math.max(minStackDiameter(dfu, group.load.toilets), mm(group.load.largestBranch), group.load.toilets > 0 ? 75 : 38);
      const diameter = mm(group.diameter);
      if (diameter + 0.05 < need) {
        issues.push({
          id: `plumbing.stack.size.${ids[0]}`,
          systemId: SYS,
          severity: "error",
          code: "plumbing.stack.size",
          title: "This stack is too small",
          message: `Stack ${name} is ${size(c, diameter)} but takes ${dfu} fixture units${group.load.toilets ? ` and ${group.load.toilets} toilet${group.load.toilets > 1 ? "s" : ""}` : ""}${mm(group.load.largestBranch) > diameter ? `, and a ${size(c, mm(group.load.largestBranch))} branch runs into it` : ""}. It needs ${size(c, need)}.`,
          suggestion: `Make the stack ${size(c, need)} on every floor.`,
          elementIds: ids,
          levelId: baseLevel,
          fix: { type: "plumbing.resizeStack", payload: { id: ids[0]!, diameterMm: need } },
          fixLabel: `Widen to ${size(c, need)}`,
        });
      }
    }
  }
  return issues;
}

/** A stack is a 75–100 mm pipe: it lives in a wall or boxed into a corner, never out in a room. */
function stackPlacementIssues(c: CheckContext, stack: { id: string; levelId: string; position: Point2; diameterMm: number; name?: string }): Issue[] {
  if (!modelled(c, stack.levelId)) return [];
  const level = c.levels.find((l) => l.id === stack.levelId)?.name ?? "this floor";
  const zone = classifyShell(c, stack.levelId, stack.position);
  const base = { systemId: SYS, severity: "error" as const, elementIds: [stack.id], levelId: stack.levelId };
  const name = `“${stack.name ?? "Stack"}”`;
  if (zone.kind === "outside") {
    return [{ ...base, id: `plumbing.stack.place.outside.${stack.id}`, code: "plumbing.stack.place.outside", title: "This stack stands outside the house", message: `Stack ${name} sits outside the walls on ${level}.`, suggestion: "Move the stack into a wall between the wet rooms it serves." }];
  }
  if (zone.kind === "opening") {
    return [{ ...base, id: `plumbing.stack.place.opening.${stack.id}`, code: "plumbing.stack.place.opening", title: "This stack stands in a stair or lift opening", message: `Stack ${name} passes through the open ${zone.room.name ?? "stair"} on ${level}.`, suggestion: "Move the stack into a wall clear of the stair and lift." }];
  }
  if (zone.kind === "wall") {
    // In the wall, but never through a door or window in it.
    const along = projectPointOnSegment(stack.position, zone.wall.a, zone.wall.b).offsetMm;
    const reach = stack.diameterMm / 2 + 50;
    const opening = openingsOnWall(c, zone.wall.id).find((el) => along + reach > el.offsetMm && along - reach < el.offsetMm + el.widthMm);
    if (!opening) return [];
    return [{
      ...base,
      id: `plumbing.stack.place.opening.${stack.id}`,
      code: "plumbing.stack.place.opening",
      title: "This stack runs through a door or window",
      message: `Stack ${name} passes through “${opening.name ?? (opening.kind === "door" ? "a door" : "a window")}” in “${zone.wall.name ?? "its wall"}” on ${level}.`,
      suggestion: "Slide the stack along the wall clear of the opening, or move the opening.",
      elementIds: [stack.id, opening.id],
    }];
  }
  const clear = wallClearance(c, stack.levelId, stack.position);
  const room = zone.kind === "room" ? zone.room : null;
  if (clear <= stack.diameterMm + 100) return [];
  if (room && SERVICE_ROOMS.has(room.roomType) && clear <= 600) return [];
  return [{
    ...base,
    id: `plumbing.stack.place.exposed.${stack.id}`,
    code: "plumbing.stack.place.exposed",
    title: "This stack stands out in a room",
    message: `Stack ${name} stands ${length(c, clear, 1)} from the nearest wall in ${room?.name ?? "a room"} on ${level}: a bare soil pipe through the room.`,
    suggestion: "Move the stack into a wall that lines up on every floor it passes, usually the wet wall behind a bathroom.",
  }];
}

function waterIssues(c: CheckContext, product: PlumbingProduct, fixtures: Fixture[], pipes: Map<string, Pipe>): Issue[] {
  const issues: Issue[] = [];
  const heaters = fixtures.filter((f) => f.fixtureType === "water-heater");
  const services = fixtures.filter((f) => f.fixtureType === "water-service");
  const needs = (f: Fixture, side: "hot" | "cold") => needsSide(f, side);
  const wantsWater = fixtures.some((f) => needs(f, "cold") || needs(f, "hot"));
  const feeds = { hot: new Map(product.feeds.filter((f) => f.side === "hot").map((f) => [f.fixture, f])), cold: new Map(product.feeds.filter((f) => f.side === "cold").map((f) => [f.fixture, f])) };
  const heaterFeed = new Map(product.heaters.map((h) => [h.heater, h]));

  if (wantsWater && services.length === 0) {
    issues.push({
      id: "plumbing.service.missing",
      systemId: SYS,
      severity: "error",
      code: "plumbing.service.missing",
      title: "Nothing brings water into the house",
      message: "There is no water service: no point where the street main or well line enters, with its meter and main shutoff.",
      suggestion: "Place a water service on an outside wall on the lowest floor, facing the street, then run the supply.",
      elementIds: fixtures.slice(0, 8).map((f) => f.id),
      levelId: fixtures[0]?.levelId,
    });
  }
  for (const service of services) {
    if (!onExteriorWall(c, service)) {
      issues.push({
        id: `plumbing.service.wall.${service.id}`,
        systemId: SYS,
        severity: "warning",
        code: "plumbing.service.wall",
        title: "The water service is not on an outside wall",
        message: `“${label(service)}” is where the main comes through the foundation, so it belongs against an outside wall.`,
        suggestion: "Move it to an outside wall on the street side.",
        elementIds: [service.id],
        levelId: service.levelId,
      });
    }
  }

  if (heaters.length === 0 && fixtures.some((f) => needs(f, "hot"))) {
    issues.push({
      id: "plumbing.plant.noheater",
      code: "plumbing.plant.noheater",
      systemId: SYS,
      severity: "error",
      message: "This house has fixtures that need hot water but no water heater.",
      suggestion: "Add a water heater and connect hot and cold supplies to the fixtures that need them.",
      elementIds: fixtures.slice(0, 8).map((f) => f.id),
      levelId: fixtures[0]?.levelId,
    });
  }
  for (const heater of heaters) {
    const feed = heaterFeed.get(heater.id);
    if (services.length > 0 && !feed?.sourced) {
      issues.push({
        id: `plumbing.heater.feed.${heater.id}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.heater.feed",
        title: "The water heater has no cold feed",
        message: `“${label(heater)}” is not filled from the water service, so neither it nor the cold lines beside it have any water.`,
        suggestion: "Run the cold main from the water service to the heater.",
        elementIds: [heater.id],
        levelId: heater.levelId,
        fix: { type: "plumbing.supplyAllFromHeater", payload: { heaterId: heater.id } },
        fixLabel: "Run the supply",
      });
    }
    issues.push(...heaterPlaceIssues(c, heater, fixtures));
  }

  const hasSource = (side: "hot" | "cold") => (side === "hot" ? heaters.length > 0 : services.length > 0 || heaters.length > 0);
  for (const fixture of fixtures) {
    for (const side of ["hot", "cold"] as const) {
      if (!needs(fixture, side) || !hasSource(side)) continue;
      const feed = feeds[side].get(fixture.id);
      if (!feed) {
        issues.push({
          id: `plumbing.fixture.no${side}.${fixture.id}`,
          code: `plumbing.fixture.no${side}`,
          systemId: SYS,
          severity: "error",
          message: fixture.fixtureType === "floor-drain"
            ? `“${label(fixture)}” needs a cold line to its trap primer, or its trap dries out and lets sewer gas into the room.`
            : `“${label(fixture)}” needs ${side} water but no ${side} line reaches it.`,
          suggestion: "Run the supply from the water heater.",
          elementIds: [fixture.id],
          levelId: fixture.levelId,
          fix: { type: "plumbing.supplyAllFromHeater", payload: {} },
          fixLabel: "Run the supply",
        });
      } else if (side === "hot" && feed.sourced && mm(feed.length) > HOT_WATER_MAX_LENGTH_MM) {
        issues.push({
          id: `plumbing.fixture.hotwait.${fixture.id}`,
          systemId: SYS,
          severity: "warning",
          code: "plumbing.fixture.hotwait",
          title: "Hot water takes too long to arrive",
          message: `“${label(fixture)}” is ${length(c, mm(feed.length), 1)} of pipe from the water heater. Past ${length(c, HOT_WATER_MAX_LENGTH_MM, 1)}, the tap runs cold for a long time before hot water arrives.`,
          suggestion: "Move the heater closer to the wet rooms, or add a hot-water return loop.",
          elementIds: [fixture.id],
          levelId: fixture.levelId,
        });
      }
    }
  }

  const byPipe = new Map(product.supply.map((s) => [s.pipe, s]));
  const rootOf = (info: (typeof product.supply)[number]) => {
    const seen = new Set<string>();
    let current = info;
    while (current.from.kind === "run" && !seen.has(current.pipe)) {
      seen.add(current.pipe);
      const parent = byPipe.get(current.from.id);
      if (!parent) break;
      current = parent;
    }
    return current;
  };
  for (const info of product.supply) {
    const run = pipes.get(info.pipe);
    if (!run) continue;
    const root = rootOf(info);
    // An unfed heater is reported once, at the heater.
    if (!info.sourced && root.from.kind === "none") {
      issues.push({
        id: `plumbing.supply.floating.${run.id}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.supply.floating",
        title: "This water line starts in mid-air",
        message: `“${run.name ?? "Water line"}” does not start at the water service, the water heater, or another line, so nothing feeds it.`,
        suggestion: "Rerun the supply so every line traces back to the heater and the main.",
        elementIds: [run.id],
        levelId: run.levelId,
        fix: { type: "plumbing.supplyAllFromHeater", payload: {} },
        fixLabel: "Rerun the supply",
      });
    }
    const sfu = info.sfuMilli / 1000;
    const need = minSupplyDiameter(sfu);
    if (sfu > 0 && run.diameterMm + 0.05 < need) {
      issues.push({
        id: `plumbing.supply.size.${run.id}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.supply.size",
        title: "This water line is too small",
        message: `“${run.name ?? "Water line"}” is ${size(c, run.diameterMm)} but feeds ${info.fixtures.length} fixtures (${sfu.toFixed(1)} supply units). It needs ${size(c, need)}.`,
        suggestion: `Use ${size(c, need)} pipe.`,
        elementIds: [run.id],
        levelId: run.levelId,
        fix: { type: "element.update", payload: { id: run.id, patch: { diameterMm: need } } },
        fixLabel: `Widen to ${size(c, need)}`,
      });
    }
  }
  return issues;
}

const HEATER_BLOCKED_ROOMS = new Set<string>(["stair", "elevator"]);
/** Rooms a gas heater that breathes room air may never stand in. */
const HEATER_SEALED_ROOMS = new Set<string>(["bedroom", "bathroom", "powder", "closet"]);
/** Relief valve and pan want a drain or the outdoors about this close. */
const RELIEF_REACH_MM = 2000;

function heaterPlaceIssues(c: CheckContext, heater: Fixture, fixtures: Fixture[]): Issue[] {
  const issues: Issue[] = [];
  const room = roomContaining(c, heater);
  if (room && HEATER_BLOCKED_ROOMS.has(room.roomType)) {
    issues.push({
      id: `plumbing.heater.place.${heater.id}`,
      systemId: SYS,
      severity: "error",
      code: "plumbing.heater.place",
      title: "The water heater is in the stair",
      message: `“${label(heater)}” sits in “${room.name ?? room.roomType}”. A stair or lift is a way out of the house and cannot hold equipment.`,
      suggestion: "Move the heater to a utility room, laundry, garage, or a closet of its own.",
      elementIds: [heater.id, room.id],
      levelId: heater.levelId,
    });
  }
  issues.push(...heaterFuelIssues(c, heater, room));
  const receptor = fixtures.some(
    (f) => f.levelId === heater.levelId && (f.fixtureType === "floor-drain" || f.fixtureType === "utility-sink" || f.fixtureType === "washing-machine") && distance(f.position, heater.position) <= RELIEF_REACH_MM,
  );
  const outside = closestWall(c, heater.levelId, heater.position, RELIEF_REACH_MM, (w) => w.wallRole === "external");
  if (!receptor && !outside) {
    issues.push({
      id: `plumbing.heater.relief.${heater.id}`,
      systemId: SYS,
      severity: "warning",
      code: "plumbing.heater.relief",
      title: "The heater's relief valve has nowhere to drain",
      message: `“${label(heater)}” has no floor drain, laundry standpipe, or utility sink within ${length(c, RELIEF_REACH_MM, 1)}, and no outside wall, for its relief valve and drip pan to empty into.`,
      suggestion: "Put a floor drain beside the heater, or move it next to the laundry or an outside wall.",
      elementIds: [heater.id],
      levelId: heater.levelId,
    });
  }
  return issues;
}

function roomVolumeM3(c: CheckContext, room: RoomFact): number {
  const level = c.levels.find((l) => l.id === room.levelId);
  return (polygonArea(room.polygon) * (level?.heightMm ?? 0)) / 1e9;
}

/**
 * What the heater burns decides where it may stand: a gas heater has to get its flue gas outdoors and its combustion air from somewhere safe, a heat pump needs a room's worth of air to pull
 * heat from and a drain for its condensate. An electric heater only needs its relief drain.
 */
function heaterFuelIssues(c: CheckContext, heater: Fixture, room: RoomFact | null): Issue[] {
  const fuel = heater.fuel ?? "electric";
  const issue = (key: string, severity: Issue["severity"], title: string, message: string, suggestion: string): Issue => ({
    id: `plumbing.heater.${key}.${heater.id}`,
    code: `plumbing.heater.${key}`,
    systemId: SYS,
    severity,
    title,
    message,
    suggestion,
    elementIds: room ? [heater.id, room.id] : [heater.id],
    levelId: heater.levelId,
  });
  const where = room ? `“${room.name ?? room.roomType}”` : "no room";
  const outsideWithin = (reach: number) => closestWall(c, heater.levelId, heater.position, reach, (w) => w.wallRole === "external") != null;
  const vol = room ? roomVolumeM3(c, room) : 0;
  if (fuel === "heat-pump") {
    if (vol < HEAT_PUMP_MIN_ROOM_M3) {
      return [issue(
        "air",
        "error",
        "A heat pump heater needs more air around it",
        `“${label(heater)}” runs on a heat pump and pulls its heat from the air in ${where}, which holds about ${volume(c, vol)}; it needs at least ${volume(c, HEAT_PUMP_MIN_ROOM_M3)}.`,
        "Move it to a larger utility room, laundry or garage, or use an electric heater.",
      )];
    }
    return [];
  }
  if (fuel !== "gas") return [];
  const venting = heaterVenting({ fuel: heater.fuel, venting: heater.venting } as never);
  const out: Issue[] = [];
  if (venting === "atmospheric") {
    out.push(issue("flue", "error", "This gas heater has no flue to the outdoors", `“${label(heater)}” is an atmospheric gas heater: its flue gas has to rise through a vent all the way up through the roof, and no such chase is planned.`, "Use a direct-vent or power-vent unit on an outside wall, or an electric or heat pump heater."));
  } else if (venting === "direct-vent" && !outsideWithin(DIRECT_VENT_MAX_MM)) {
    out.push(issue("flue", "error", "This direct-vent heater is not on an outside wall", `“${label(heater)}” vents straight through the wall behind it, but no outside wall is within ${length(c, DIRECT_VENT_MAX_MM, 1)}.`, "Set it against an outside wall, or use a power-vent unit."));
  } else if (venting === "power-vent" && !outsideWithin(POWER_VENT_MAX_MM)) {
    out.push(issue("flue", "error", "This power-vent heater is too far from an outside wall", `“${label(heater)}” pushes its flue gas to an outside wall, but none is within ${length(c, POWER_VENT_MAX_MM, 1)}.`, "Move it nearer an outside wall."));
  }
  // A heater that draws room air for its flame.
  if (venting !== "direct-vent") {
    if (room && HEATER_SEALED_ROOMS.has(room.roomType)) {
      out.push(issue("sealed", "error", "Only a sealed heater may sit here", `“${label(heater)}” burns gas with air from ${where}. A bedroom, bathroom or closet may only hold a direct-vent unit that takes its air from outdoors.`, "Use a direct-vent unit, an electric or heat pump heater, or move it to a utility room, laundry or garage."));
    } else if (vol < GAS_ROOM_AIR_MIN_M3) {
      out.push(issue("air", "error", "This gas heater has too little air to burn", `“${label(heater)}” draws its combustion air from ${where}, about ${volume(c, vol)}; it needs ${volume(c, GAS_ROOM_AIR_MIN_M3)} or ducts bringing air from outdoors.`, "Use a direct-vent unit, or plan outside-air openings to the room."));
    }
  }
  return out;
}

function sewerIssues(c: CheckContext, fixtures: Fixture[]): Issue[] {
  const issues: Issue[] = [];
  const sewers = fixtures.filter((f) => f.fixtureType === "sewer-connection");
  const lowest = [...c.levels].sort((a, b) => a.elevationMm - b.elevationMm)[0];
  if (sewers.length === 0 && fixtures.some(isTrap)) {
    issues.push({
      id: "plumbing.sewer.missing",
      systemId: SYS,
      severity: "error",
      code: "plumbing.sewer.missing",
      title: "Nothing takes the waste out of the house",
      message: "There is no sewer connection: the point where the building drain leaves for the public sewer or septic tank.",
      suggestion: "Place a sewer connection just outside the wall nearest the street on the lowest floor, then run the building drain.",
      elementIds: fixtures.filter(isTrap).slice(0, 8).map((f) => f.id),
      levelId: lowest?.id,
    });
  }
  for (const sewer of sewers) {
    if (lowest && sewer.levelId !== lowest.id) {
      issues.push({
        id: `plumbing.sewer.level.${sewer.id}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.sewer.level",
        title: "The sewer connection is not on the lowest floor",
        message: `“${label(sewer)}” is on an upper floor; the building drain leaves under ${lowest.name}.`,
        suggestion: `Move it to ${lowest.name}, just outside the wall nearest the street.`,
        elementIds: [sewer.id],
        levelId: sewer.levelId,
      });
    }
    const zone = classifyShell(c, sewer.levelId, sewer.position);
    const nearOutside = closestWall(c, sewer.levelId, sewer.position, 1500, (w) => w.wallRole === "external");
    if (zone.kind !== "wall" && zone.kind !== "outside" && !nearOutside) {
      issues.push({
        id: `plumbing.sewer.wall.${sewer.id}`,
        systemId: SYS,
        severity: "warning",
        code: "plumbing.sewer.wall",
        title: "The sewer connection is not at an outside wall",
        message: `“${label(sewer)}” is where the building drain passes out under the foundation, so it belongs at an outside wall.`,
        suggestion: "Move it just outside the wall nearest the street.",
        elementIds: [sewer.id],
        levelId: sewer.levelId,
      });
    }
  }
  return issues;
}

function placementIssues(c: CheckContext, fixtures: Fixture[]): Issue[] {
  const issues: Issue[] = [];
  for (const fixture of fixtures) {
    const spec = specFor(fixture.fixtureType);
    if (fixture.fixtureType === "shower" || fixture.fixtureType === "bathtub") {
      const room = roomContaining(c, fixture);
      if (room && room.roomType !== "bathroom" && room.roomType !== "powder") {
        issues.push({
          id: `plumbing.fixture.roomtype.${fixture.id}`,
          code: "plumbing.fixture.roomtype",
          systemId: SYS,
          severity: "info",
          message: `“${label(fixture)}” sits in “${room.name}”, which is not a bathroom.`,
          elementIds: [fixture.id, room.id],
          levelId: fixture.levelId,
        });
      }
    }
    if (!spec.freeStanding && !spec.utility) {
      // Measured from the fixture's back, not its centre: a toilet stands 350 mm off its wall.
      const reach = WALL_SNAP_MM + Math.max(spec.depthMm, spec.widthMm) / 2;
      if (!closestWall(c, fixture.levelId, fixture.position, reach)) {
        issues.push({
          id: `plumbing.fixture.nowall.${fixture.id}`,
          code: "plumbing.fixture.nowall",
          systemId: SYS,
          severity: "info",
          message: `“${label(fixture)}” is not on or near a wall.`,
          elementIds: [fixture.id],
          levelId: fixture.levelId,
        });
      }
    }
    if (fixture.fixtureType === "hose-bib" && !onExteriorWall(c, fixture)) {
      const host = closestWall(c, fixture.levelId, fixture.position, WALL_SNAP_MM)?.wall;
      issues.push({
        id: `plumbing.fixture.hosebib.${fixture.id}`,
        code: "plumbing.fixture.hosebib",
        systemId: SYS,
        severity: "warning",
        message: `Hose bib “${label(fixture)}” should sit on an exterior wall.`,
        elementIds: [fixture.id, ...(host ? [host.id] : [])],
        levelId: fixture.levelId,
      });
    }
  }
  return issues;
}

/** A bathroom fitting that overlaps a window: its body, or the mirror over a lavatory, across a window's glass. */
function windowPlacementIssues(c: CheckContext, fixtures: Fixture[]): Issue[] {
  const issues: Issue[] = [];
  const wallById = new Map(c.walls.map((w) => [w.id, w]));
  for (const el of fixtures) {
    if (["water-service", "sewer-connection", "hose-bib", "floor-drain"].includes(el.fixtureType)) continue;
    const spec = specFor(el.fixtureType);
    const bands = [{ footprint: rectangleFootprint(el.position, spec.depthMm, spec.widthMm, el.rotation), bottom: spec.elevationMm, top: spec.elevationMm + spec.heightMm }];
    if (el.fixtureType === "lavatory") {
      const angle = (el.rotation * Math.PI) / 180;
      const back = { x: el.position.x - Math.cos(angle) * (spec.depthMm / 2 - 7), y: el.position.y - Math.sin(angle) * (spec.depthMm / 2 - 7) };
      bands.push({ footprint: rectangleFootprint(back, 14, spec.widthMm * 0.78, el.rotation), bottom: spec.elevationMm + spec.heightMm + 225, top: spec.elevationMm + spec.heightMm + 675 });
    }
    for (const window of c.windows) {
      if (window.levelId !== el.levelId) continue;
      const wall = wallById.get(window.wallId);
      if (!wall) continue;
      const conflict = bands.some((band) => {
        if (!rangesOverlap(band.bottom, band.top, window.sillHeightMm, window.sillHeightMm + window.heightMm)) return false;
        const projections = band.footprint.map((p) => projectPointOnSegment(p, wall.a, wall.b));
        const offsets = projections.map((p) => p.offsetMm);
        return projections.some((p) => p.onSegment && p.distanceMm <= wall.thicknessMm / 2 + 40) && rangesOverlap(Math.min(...offsets), Math.max(...offsets), window.offsetMm, window.offsetMm + window.widthMm);
      });
      if (!conflict) continue;
      const code = "plumbing.placement.window";
      issues.push({
        id: `${code}.${[el.id, window.id].sort().join(".")}`,
        code,
        systemId: SYS,
        severity: "error",
        title: "A bathroom fitting overlaps a window",
        message: `“${el.name ?? spec.label}” or its mirror occupies part of “${window.name ?? "Window"}”.`,
        suggestion: "Move the fitting to a solid wall or raise or relocate the window.",
        elementIds: [el.id, window.id],
        levelId: el.levelId,
      });
    }
  }
  return issues;
}

/** Fixtures these checks ignore: floor drains live under washers; the rest sit in or through the outside wall. */
const CLEARANCE_FREE = new Set(["floor-drain", "hose-bib", "water-service", "sewer-connection"]);
/** Centres closer than this leave no elbow room around a toilet. */
const TOILET_CROWD_MM = 650;
/** Gap between a room outline and its wall face that still counts as the room. */
const FIT_SLACK_MM = 150;
/** Overlap smaller than this is a rounding touch, not a collision. */
const OVERLAP_MIN_MM2 = 5000;

interface FixtureBox { minX: number; maxX: number; minY: number; maxY: number }

function fixtureBox(f: Fixture): FixtureBox {
  const spec = specFor(f.fixtureType);
  // Rotation points the fixture's front away from its wall: at 0° depth runs along x, width along y.
  const turned = Math.abs((((f.rotation % 180) + 180) % 180) - 90) < 45;
  const hw = (turned ? spec.widthMm : spec.depthMm) / 2;
  const hd = (turned ? spec.depthMm : spec.widthMm) / 2;
  return { minX: f.position.x - hw, maxX: f.position.x + hw, minY: f.position.y - hd, maxY: f.position.y + hd };
}

function boxOverlapMm2(a: FixtureBox, b: FixtureBox): number {
  const x = Math.min(a.maxX, b.maxX) - Math.max(a.minX, b.minX);
  const y = Math.min(a.maxY, b.maxY) - Math.max(a.minY, b.minY);
  return x > 0 && y > 0 ? x * y : 0;
}

/**
 * Bathrooms drawn too small: fixtures colliding, fixtures spilling out of their room, toilets with no elbow room. Footprints come from the fixture catalog; rotation swaps width/depth.
 * Lenient on purpose: it catches "a person cannot use this room", not code-exact clearances.
 */
function clearanceIssues(c: CheckContext, fixtures: Fixture[]): Issue[] {
  const issues: Issue[] = [];
  const solid = fixtures.filter((f) => !CLEARANCE_FREE.has(f.fixtureType));
  const boxes = new Map(solid.map((f) => [f.id, fixtureBox(f)]));

  for (let i = 0; i < solid.length; i += 1) {
    for (let j = i + 1; j < solid.length; j += 1) {
      const a = solid[i]!;
      const b = solid[j]!;
      if (a.levelId !== b.levelId) continue;
      const overlap = boxOverlapMm2(boxes.get(a.id)!, boxes.get(b.id)!);
      if (overlap < OVERLAP_MIN_MM2) continue;
      issues.push({
        id: `plumbing.fixture.overlap.${a.id}.${b.id}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.fixture.overlap",
        title: "Fixtures collide",
        message: `“${label(a)}” and “${label(b)}” overlap by about ${area(c, overlap, 2)}. Two bodies cannot occupy one plan.`,
        suggestion: `Move one fixture clear of the other — about ${size(c, 600)} centre to centre for a toilet beside a lavatory.`,
        elementIds: [a.id, b.id],
        levelId: a.levelId,
      });
    }
  }

  for (const f of solid) {
    if (f.fixtureType !== "toilet") continue;
    for (const o of solid) {
      if (o.id === f.id || o.levelId !== f.levelId) continue;
      if (boxOverlapMm2(boxes.get(f.id)!, boxes.get(o.id)!) >= OVERLAP_MIN_MM2) continue;
      if (distance(f.position, o.position) >= TOILET_CROWD_MM) continue;
      issues.push({
        id: `plumbing.fixture.crowded.${f.id}.${o.id}`,
        systemId: SYS,
        severity: "warning",
        code: "plumbing.fixture.crowded",
        title: "No elbow room around the toilet",
        message: `Toilet “${f.name ?? f.id}” sits ${size(c, distance(f.position, o.position))} centre to centre from “${label(o)}”. Side-by-side clearances want about ${size(c, 750)}.`,
        suggestion: `Pull the toilet or its neighbour apart to roughly ${size(c, 750)} centre to centre.`,
        elementIds: [f.id, o.id],
        levelId: f.levelId,
      });
    }
  }

  for (const f of solid) {
    const room = roomContaining(c, f);
    if (!room) {
      issues.push({
        id: `plumbing.fixture.outside.${f.id}`,
        systemId: SYS,
        severity: "error",
        code: "plumbing.fixture.outside",
        title: "Fixture is outside every room",
        message: `“${label(f)}” sits inside no room on this level. A fixture floating outside the plan cannot be installed or drained.`,
        suggestion: "Move the fixture inside a room, or draw the missing room around it.",
        elementIds: [f.id],
        levelId: f.levelId,
      });
      continue;
    }
    const box = boxes.get(f.id)!;
    const corners = [{ x: box.minX, y: box.minY }, { x: box.maxX, y: box.minY }, { x: box.maxX, y: box.maxY }, { x: box.minX, y: box.maxY }];
    // Rooms are often drawn a finger short of the wall face; that sliver is still the room.
    if (corners.every((p) => pointInPolygon(p, room.polygon) || distanceToPolygonBoundary(p, room.polygon) <= FIT_SLACK_MM)) continue;
    issues.push({
      id: `plumbing.fixture.fit.${f.id}`,
      systemId: SYS,
      severity: "warning",
      code: "plumbing.fixture.fit",
      title: "Fixture does not fit its room",
      message: `“${label(f)}” spills outside “${room.name ?? room.id}”. The body is bigger than the corner it was drawn in.`,
      suggestion: "Move the fixture fully inside the room, or enlarge the room.",
      elementIds: [f.id, room.id],
      levelId: f.levelId,
      roomId: room.id,
    });
  }
  return issues;
}

/** The plumbing findings of a building, read from its pipe-network product. */
export function validatePlumbing(c: CheckContext): Issue[] {
  const product = c.building.plumbing;
  const { fixtures, pipes, stacks, fixtureById } = factsOf(c);
  return [
    ...windowPlacementIssues(c, fixtures),
    ...roomProgramIssues(c, fixtures),
    ...drainIssues(c, product, pipes, fixtureById),
    ...ventIssues(product, pipes),
    ...fixtureDrainIssues(c, product, fixtures, pipes),
    ...stackIssues(c, product, stacks, fixtures),
    ...sewerIssues(c, fixtures),
    ...waterIssues(c, product, fixtures, pipes),
    ...placementIssues(c, fixtures),
    ...clearanceIssues(c, fixtures),
  ];
}
