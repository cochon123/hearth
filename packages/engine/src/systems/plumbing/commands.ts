import { createId } from "@/core/ids";
import { reduceCore as core } from "@/core/commands/reducer";
import { addElement as add, applyCommands } from "@/systems/commands";
import type { CommandHandlerMap } from "@/core/commands/types";
import type { HouseModel } from "@/core/model/types";
import { distance, polylineLength, type Point2 } from "@/core/geometry/points";
import { riserPoint, serviceSpace } from "@/systems/services";
import {
  DEFAULT_DRAIN_SLOPE_PERCENT,
  DRAIN_ELEVATION_MM,
  SUPPLY_ELEVATION_MM,
  VENT_ELEVATION_MM,
  defaultDiameterMm,
  defaultMaterial,
  specFor,
  type FixtureType,
  type PipeMaterial,
  type RunType,
} from "./catalog";
import type {
  PlumbingFixtureElement,
  PlumbingRunElement,
  PlumbingStackElement,
} from "./elements";
import { isPlumbingFixture, isPlumbingRun, isPlumbingStack } from "./elements";
import { pipeProfileMm, snapFixturePlacement, straightenOrthogonal } from "./geometry";
import { closestWall } from "@/systems/wall-snap";
import { projectPointOnSegment } from "@/core/geometry/segments";
import { drainNetwork, isTrapFixture, splitPolyline } from "./network";
import { reroutedRunPoints } from "./reroute";
import {
  buildingDrainFor,
  connectFixtureToStack,
  findSewer,
  findWaterHeater,
  findWaterService,
  floatingSupplyRuns,
  nearestStack,
  sizingUpdates,
  supplyFromHeater,
  ventFixture,
  waterMain,
  type RoutedRun,
} from "./routing";

declare module "@/core/commands/types" {
  interface CommandTypeMap {
    "plumbing.addFixture": {
      id?: string;
      levelId: string;
      fixtureType: FixtureType;
      position: Point2;
      rotation?: number;
      wallId?: string;
      offsetMm?: number;
      name?: string;
      hot?: boolean;
      cold?: boolean;
      fuel?: import("./types").HeaterFuel;
      venting?: import("./types").HeaterVent;
    };
    "plumbing.addRun": {
      id?: string;
      levelId: string;
      runType: RunType;
      points: Point2[];
      diameterMm?: number;
      material?: PipeMaterial;
      fromId?: string;
      toId?: string;
      slopePercent?: number;
      name?: string;
      elevationMm?: number;
    };
    "plumbing.addStack": {
      id?: string;
      levelId: string;
      position: Point2;
      diameterMm?: number;
      servesLevelIds?: string[];
      replicate?: boolean;
      /** Move the stack into the nearest wall that lines up on every floor it passes (default true). */
      snapToWall?: boolean;
      name?: string;
    };
    "plumbing.addBathroomGroup": {
      levelId: string;
      origin: Point2;
      rotation?: number;
      wallId?: string;
      offsetMm?: number;
    };
    "plumbing.connectFixtureToStack": { fixtureId: string; stackId: string };
    "plumbing.supplyFromHeater": { heaterId: string; fixtureIds: string[] };
    "plumbing.connectAllToNearestStack": { levelId?: string };
    "plumbing.supplyAllFromHeater": { heaterId?: string };
    "plumbing.ventFixture": { fixtureId: string };
    "plumbing.connectStacksToSewer": Record<string, never>;
    "plumbing.resizeStack": { id: string; diameterMm: number };
    "plumbing.reverseRun": { id: string };
    "plumbing.straightenRun": { id: string };
    /** `points`: the path to lay the run on, when the caller has already worked one out (the checks offer the very path they judged to be lawful); without it the editor works one out. */
    "plumbing.rerouteRun": { id: string; points?: Point2[] };
  }
}

type Payload<K extends keyof import("@/core/commands/types").CommandTypeMap> =
  import("@/core/commands/types").CommandTypeMap[K];

function makeFixture(p: Payload<"plumbing.addFixture">): PlumbingFixtureElement {
  const spec = specFor(p.fixtureType);
  return {
    id: p.id ?? createId("pfix"),
    kind: "plumbing.fixture",
    systemId: "plumbing",
    levelId: p.levelId,
    name: p.name ?? spec.label,
    fixtureType: p.fixtureType,
    position: p.position,
    rotation: p.rotation ?? 0,
    wallId: p.wallId,
    offsetMm: p.offsetMm,
    dfu: spec.dfu,
    sfu: spec.sfu,
    hot: p.hot ?? spec.hot,
    cold: p.cold ?? spec.cold,
    heightMm: spec.heightMm,
    elevationMm: spec.elevationMm,
    ...(p.fixtureType === "water-heater"
      ? { fuel: p.fuel ?? "electric", ...(p.fuel === "gas" ? { venting: p.venting ?? "direct-vent" } : {}) }
      : {}),
  };
}

function makeRun(p: Payload<"plumbing.addRun">): PlumbingRunElement {
  const runType = p.runType;
  const elevation =
    p.elevationMm ??
    (runType === "drain" ? DRAIN_ELEVATION_MM : runType === "vent" ? VENT_ELEVATION_MM : SUPPLY_ELEVATION_MM);
  return {
    id: p.id ?? createId("prun"),
    kind: "plumbing.run",
    systemId: "plumbing",
    levelId: p.levelId,
    name: p.name ?? undefined,
    runType,
    points: p.points,
    diameterMm: p.diameterMm ?? defaultDiameterMm(runType),
    material: p.material ?? defaultMaterial(runType),
    fromId: p.fromId,
    toId: p.toId,
    slopePercent:
      p.slopePercent ?? (runType === "drain" ? DEFAULT_DRAIN_SLOPE_PERCENT : undefined),
    elevationMm: elevation,
  };
}

function makeStack(
  p: Payload<"plumbing.addStack"> & { id: string; levelId: string; servesLevelIds: string[]; heightMm: number },
): PlumbingStackElement {
  return {
    id: p.id,
    kind: "plumbing.stack",
    systemId: "plumbing",
    levelId: p.levelId,
    name: p.name ?? "Soil / vent stack",
    position: p.position,
    diameterMm: p.diameterMm ?? 100,
    servesLevelIds: p.servesLevelIds,
    heightMm: p.heightMm,
  };
}

/** Lay a routed pipe, cutting the pipe it tees into so the junction is a real fitting. */
function applyRouted(model: HouseModel, run: RoutedRun): HouseModel {
  let next = model;
  if (run.split) {
    const host = next.elements[run.split.runId];
    const info = drainNetwork(next).runs.get(run.split.runId);
    if (host && isPlumbingRun(host)) {
      const flow = info?.points ?? host.points;
      const reversed = info?.reversed ?? false;
      const [head, tail] = splitPolyline(flow, run.split.alongMm);
      if (head.length >= 2 && tail.length >= 2) {
        const source = reversed ? host.toId : host.fromId;
        const outlet = reversed ? host.fromId : host.toId;
        const slope = host.slopePercent ?? 0;
        const [startMm] = pipeProfileMm({ ...host, points: flow });
        next = core(next, {
          type: "element.update",
          payload: { id: host.id, patch: { points: head, fromId: source, toId: undefined } },
        });
        next = add(next, makeRun({
          levelId: host.levelId,
          runType: host.runType,
          points: tail,
          diameterMm: host.diameterMm,
          material: host.material,
          toId: outlet,
          slopePercent: host.slopePercent,
          elevationMm: startMm! - (run.split.alongMm * slope) / 100,
          name: run.split.tailName,
        }));
      }
    }
  }
  // A stack whose foot already stands on the drain only needed the cut.
  if (run.points.length < 2 || polylineLength(run.points) < 1) return next;
  return add(
    next,
    makeRun({
      levelId: run.levelId,
      runType: run.runType,
      points: run.points,
      diameterMm: run.diameterMm,
      material: run.material,
      fromId: run.fromId,
      toId: run.toId,
      slopePercent: run.slopePercent,
      name: run.name,
      elevationMm: run.elevationMm,
    }),
  );
}

/** Widen every pipe to its load; twice, since a wider branch can call for a wider stack. */
function sizeAll(model: HouseModel, scope: "waste" | "water"): HouseModel {
  let next = model;
  for (let pass = 0; pass < 2; pass += 1) {
    const updates = sizingUpdates(next, scope);
    if (updates.length === 0) break;
    next = applyCommands(next, updates);
  }
  return next;
}

function remove(model: HouseModel, ids: readonly string[]): HouseModel {
  let next = model;
  for (const id of ids) next = core(next, { type: "element.remove", payload: { id } });
  return next;
}

function trapFixtures(model: HouseModel, levelId?: string): PlumbingFixtureElement[] {
  return Object.values(model.elements).filter(
    (el): el is PlumbingFixtureElement => isPlumbingFixture(el) && isTrapFixture(el) && (!levelId || el.levelId === levelId),
  );
}

function ventAll(model: HouseModel, levelId?: string): HouseModel {
  let next = model;
  for (const fixture of trapFixtures(model, levelId)) {
    const vent = ventFixture(next, fixture.id);
    if (vent) next = applyRouted(next, vent);
  }
  return next;
}

function connectStacksToSewer(model: HouseModel): HouseModel {
  let next = model;
  // The stack nearest the sewer runs straight out; the others join its building drain.
  const lowest = [...model.levels].sort((a, b) => a.order - b.order)[0]?.id;
  const sewer = findSewer(model);
  const footDistance = (group: { elements: readonly { levelId: string; position: Point2 }[] }) => {
    const foot = group.elements.find((el) => el.levelId === lowest);
    return foot && sewer ? distance(foot.position, sewer.position) : Infinity;
  };
  const ordered = [...drainNetwork(model).groups].sort((a, b) => footDistance(a) - footDistance(b));
  for (const group of ordered) {
    const current = drainNetwork(next).groups.find((g) => g.id === group.id);
    if (!current) continue;
    const routed = buildingDrainFor(next, current);
    if (routed) next = applyRouted(next, routed);
  }
  return next;
}

/** Drain pipes leaving a trap that never reach a stack: an automatic reconnect replaces them. */
function danglingDrains(model: HouseModel, fixtureId: string): string[] {
  const net = drainNetwork(model);
  const info = net.fixtures.get(fixtureId);
  if (!info || info.reaches) return [];
  return info.runIds.filter((id) => !net.runs.get(id)?.reaches);
}

function supplyAll(model: HouseModel, heaterId?: string): HouseModel {
  const named = heaterId ? model.elements[heaterId] : undefined;
  const heater =
    named && isPlumbingFixture(named) && named.fixtureType === "water-heater" ? named : findWaterHeater(model);
  // With nothing to feed from, leave hand-drawn lines alone rather than clear them for nothing.
  const origin = heater ?? findWaterService(model);
  if (!origin) return model;
  // Lines feeding nothing traceable come out first, then everything is laid again from the source.
  let next = remove(model, floatingSupplyRuns(model));
  if (heater) for (const run of waterMain(next, heater.id)) next = applyRouted(next, run);
  const ids = Object.values(next.elements)
    .filter(isPlumbingFixture)
    .filter((f) => f.id !== origin.id)
    .map((f) => f.id);
  for (const run of supplyFromHeater(next, ids, origin.id)) next = applyRouted(next, run);
  return sizeAll(next, "water");
}

/** Stack point that stands in a wall on every storey it passes, near where it was asked for. */
function stackPlacement(model: HouseModel, levelId: string, levelIds: string[], position: Point2): Point2 {
  const lawful = levelIds.every((id) => {
    const space = serviceSpace(model, id);
    if (!space.modelled) return true;
    return Boolean(space.wallAt(position));
  });
  if (lawful) return position;
  const found = riserPoint(model, levelIds, "drain", position);
  if (found && distance(found.point, position) <= 2500) return found.point;
  // No shared wall: at least hug the nearest wall on the storey it was placed on.
  const snap = closestWall(model, levelId, position, 800);
  if (!snap) return position;
  const hit = projectPointOnSegment(position, snap.wall.a, snap.wall.b);
  return hit.onSegment ? hit.point : hit.t < 0 ? snap.wall.a : snap.wall.b;
}

/**
 * Storeys a stack passes: down to the building drain under the lowest floor,
 * and up through every floor that covers it until it can leave by the roof.
 */
function stackLevelIds(model: HouseModel, levelId: string, position: Point2): string[] {
  const ordered = [...model.levels].sort((a, b) => a.order - b.order);
  const start = ordered.findIndex((l) => l.id === levelId);
  if (start < 0) return [levelId];
  const out = ordered.slice(0, start + 1).map((l) => l.id);
  for (const level of ordered.slice(start + 1)) {
    const space = serviceSpace(model, level.id);
    if (!space.modelled || space.classifyShell(position, "floor").kind === "outside") break;
    out.push(level.id);
  }
  return out;
}

export const plumbingCommands: CommandHandlerMap = {
  "plumbing.addFixture": (model, raw) => {
    const p = raw as Payload<"plumbing.addFixture">;
    return add(model, makeFixture(p));
  },
  "plumbing.addRun": (model, raw) => {
    const p = raw as Payload<"plumbing.addRun">;
    if (!p.points || p.points.length < 2) return model;
    return add(model, makeRun(p));
  },
  "plumbing.addStack": (model, raw) => {
    const p = raw as Payload<"plumbing.addStack">;
    const replicate = p.replicate !== false;
    const passes = replicate ? stackLevelIds(model, p.levelId, p.position) : [p.levelId];
    const position = p.snapToWall === false ? p.position : stackPlacement(model, p.levelId, passes, p.position);
    const serves = p.servesLevelIds ?? passes;
    const levels = model.levels.filter((l) => passes.includes(l.id));
    let next = model;
    for (const level of levels) {
      const exists = Object.values(next.elements).some(
        (el) => isPlumbingStack(el) && el.levelId === level.id && distance(el.position, position) < 40,
      );
      if (exists) continue;
      const id = level.id === p.levelId ? (p.id ?? createId("pstack")) : createId("pstack");
      next = add(next, makeStack({ ...p, position, id, levelId: level.id, servesLevelIds: serves, heightMm: level.heightMm }));
    }
    return next;
  },
  "plumbing.addBathroomGroup": (model, raw) => {
    const p = raw as Payload<"plumbing.addBathroomGroup">;
    const placed = snapFixturePlacement(model, p.levelId, p.origin, specFor("toilet").depthMm);
    const origin = placed.position;
    const wallId = p.wallId ?? placed.wallId;
    const rot = p.rotation ?? placed.rotation;
    const rad = (rot * Math.PI) / 180;
    const along = { x: -Math.sin(rad), y: Math.cos(rad) };
    const toilet = makeFixture({
      levelId: p.levelId,
      fixtureType: "toilet",
      position: origin,
      rotation: rot,
      wallId,
      offsetMm: p.offsetMm ?? placed.offsetMm,
      name: "Toilet",
    });
    const lavPos = { x: origin.x + along.x * 700, y: origin.y + along.y * 700 };
    const lavPlace = wallId
      ? snapFixturePlacement(model, p.levelId, lavPos, specFor("lavatory").depthMm)
      : { position: lavPos, rotation: rot, wallId, offsetMm: placed.offsetMm };
    const lav = makeFixture({
      levelId: p.levelId,
      fixtureType: "lavatory",
      position: lavPlace.position,
      rotation: lavPlace.rotation,
      wallId: lavPlace.wallId,
      offsetMm: lavPlace.offsetMm,
      name: "Lavatory",
    });
    const shrPos = { x: origin.x - along.x * 1100, y: origin.y - along.y * 1100 };
    const shrPlace = wallId
      ? snapFixturePlacement(model, p.levelId, shrPos, specFor("shower").depthMm)
      : { position: shrPos, rotation: rot, wallId };
    const shower = makeFixture({
      levelId: p.levelId,
      fixtureType: "shower",
      position: shrPlace.position,
      rotation: shrPlace.rotation,
      wallId: shrPlace.wallId,
      offsetMm: shrPlace.offsetMm,
      name: "Shower",
    });
    let next = add(model, toilet);
    next = add(next, lav);
    next = add(next, shower);
    return next;
  },
  "plumbing.connectFixtureToStack": (model, raw) => {
    const p = raw as Payload<"plumbing.connectFixtureToStack">;
    let next = remove(model, danglingDrains(model, p.fixtureId));
    const routed = connectFixtureToStack(next, p.fixtureId, p.stackId);
    if (!routed) return model;
    next = applyRouted(next, routed);
    const vent = ventFixture(next, p.fixtureId);
    if (vent) next = applyRouted(next, vent);
    next = connectStacksToSewer(next);
    return sizeAll(next, "waste");
  },
  "plumbing.supplyFromHeater": (model, raw) => {
    const p = raw as Payload<"plumbing.supplyFromHeater">;
    let next = remove(model, floatingSupplyRuns(model));
    for (const run of waterMain(next, p.heaterId)) next = applyRouted(next, run);
    for (const run of supplyFromHeater(next, p.fixtureIds, p.heaterId)) next = applyRouted(next, run);
    return sizeAll(next, "water");
  },
  "plumbing.connectAllToNearestStack": (model, raw) => {
    const p = raw as Payload<"plumbing.connectAllToNearestStack">;
    let next = model;
    const pending = trapFixtures(model, p.levelId)
      .map((f) => ({ f, stack: nearestStack(model, f) }))
      .filter((entry): entry is { f: PlumbingFixtureElement; stack: PlumbingStackElement } => entry.stack !== null)
      // Farthest first: the branch runs out to the far end and picks the others up on its way back.
      .sort((a, b) => distance(b.f.position, b.stack.position) - distance(a.f.position, a.stack.position));
    for (const { f, stack } of pending) {
      if (drainNetwork(next).fixtures.get(f.id)?.reaches) continue;
      next = remove(next, danglingDrains(next, f.id));
      const routed = connectFixtureToStack(next, f.id, stack.id);
      if (routed) next = applyRouted(next, routed);
    }
    next = ventAll(next, p.levelId);
    next = connectStacksToSewer(next);
    return sizeAll(next, "waste");
  },
  "plumbing.supplyAllFromHeater": (model, raw) => {
    const p = raw as Payload<"plumbing.supplyAllFromHeater">;
    return supplyAll(model, p.heaterId);
  },
  "plumbing.ventFixture": (model, raw) => {
    const p = raw as Payload<"plumbing.ventFixture">;
    const vent = ventFixture(model, p.fixtureId);
    return vent ? applyRouted(model, vent) : model;
  },
  "plumbing.connectStacksToSewer": (model) => sizeAll(connectStacksToSewer(model), "waste"),
  "plumbing.resizeStack": (model, raw) => {
    const p = raw as Payload<"plumbing.resizeStack">;
    const net = drainNetwork(model);
    const group = net.groupOf.get(p.id) ?? net.groups.find((g) => g.id === p.id);
    if (!group || !(p.diameterMm > 0)) return model;
    let next = model;
    for (const el of group.elements) {
      next = core(next, { type: "element.update", payload: { id: el.id, patch: { diameterMm: p.diameterMm } } });
    }
    return next;
  },
  "plumbing.reverseRun": (model, raw) => {
    const p = raw as Payload<"plumbing.reverseRun">;
    const el = model.elements[p.id];
    if (!el || !isPlumbingRun(el)) return model;
    return core(model, {
      type: "element.update",
      payload: {
        id: el.id,
        patch: {
          points: [...el.points].reverse(),
          fromId: el.toId,
          toId: el.fromId,
        },
      },
    });
  },
  "plumbing.straightenRun": (model, raw) => {
    const p = raw as Payload<"plumbing.straightenRun">;
    const el = model.elements[p.id];
    if (!el || !isPlumbingRun(el)) return model;
    return core(model, {
      type: "element.update",
      payload: { id: el.id, patch: { points: straightenOrthogonal(el.points) } },
    });
  },
  "plumbing.rerouteRun": (model, raw) => {
    const p = raw as Payload<"plumbing.rerouteRun">;
    const points = p.points ?? reroutedRunPoints(model, p.id);
    if (!points) return model;
    return core(model, { type: "element.update", payload: { id: p.id, patch: { points } } });
  },
};
