import { distance, polylineLength, type Point2 } from "@/core/geometry/points";
import { isWall } from "@/core/model/guards";
import type { Command } from "@/core/commands/types";
import { sortedLevels, type HouseModel } from "@/core/model/types";
import { levelHeightMm } from "@/systems/levels";
import {
  DEFAULT_DRAIN_SLOPE_PERCENT,
  DRAIN_ELEVATION_MM,
  JOIN_MM,
  SUPPLY_ELEVATION_MM,
  VENT_ELEVATION_MM,
  WALL_SNAP_MM,
  defaultMaterial,
  drainDiameterForFixture,
  minBuildingDrainDiameter,
  minDiameterForDfu,
  minStackDiameter,
  minSupplyDiameter,
  specFor,
  trapArmLimitMm,
  type PipeMaterial,
  type RunType,
} from "./catalog";
import {
  isPlumbingFixture,
  isPlumbingRun,
  isPlumbingStack,
  type PlumbingFixtureElement,
  type PlumbingStackElement,
} from "./elements";
import type { FixtureType } from "./types";
import { dedupePoints, manhattanRoute, wallIsHorizontal } from "./geometry";
import { closestWall } from "@/systems/wall-snap";
import { levelsBetween, riserPoint, routeService, type Riser } from "@/systems/services";
import {
  drainNetwork,
  isTrapFixture,
  needsSide,
  projectOnPolyline,
  splitPolyline,
  supplyNetwork,
  supplyRoot,
  ventStatus,
  type StackGroup,
} from "./network";

export interface RoutedRun {
  /** Storey the pipe is laid on. */
  levelId: string;
  runType: RunType;
  points: Point2[];
  diameterMm: number;
  material: PipeMaterial;
  fromId?: string;
  toId?: string;
  slopePercent?: number;
  elevationMm: number;
  name?: string;
  /** The run this one ties into mid-length: cut it there so the junction is a real fitting. */
  split?: { runId: string; alongMm: number; tailName: string };
}

function fixtureById(model: HouseModel, id: string): PlumbingFixtureElement | null {
  const el = model.elements[id];
  return el && isPlumbingFixture(el) ? el : null;
}

function stackById(model: HouseModel, id: string): PlumbingStackElement | null {
  const el = model.elements[id];
  return el && isPlumbingStack(el) ? el : null;
}

function fixturesOfType(model: HouseModel, type: FixtureType): PlumbingFixtureElement[] {
  return Object.values(model.elements).filter(
    (el): el is PlumbingFixtureElement => isPlumbingFixture(el) && el.fixtureType === type,
  );
}

function nearestFixture(items: readonly PlumbingFixtureElement[], near?: Point2): PlumbingFixtureElement | null {
  if (!near) return items[0] ?? null;
  return [...items].sort((a, b) => distance(a.position, near) - distance(b.position, near))[0] ?? null;
}

function routePrefer(model: HouseModel, fixture: PlumbingFixtureElement): "h-first" | "v-first" {
  if (fixture.wallId) {
    const wall = model.elements[fixture.wallId];
    if (wall && isWall(wall)) {
      return wallIsHorizontal(wall) ? "h-first" : "v-first";
    }
  }
  const snap = closestWall(model, fixture.levelId, fixture.position, WALL_SNAP_MM);
  if (snap) return wallIsHorizontal(snap.wall) ? "h-first" : "v-first";
  return "h-first";
}

function drainPath(model: HouseModel, fixture: PlumbingFixtureElement, to: Point2, depthMm: number): Point2[] {
  const routed = routeService(model, fixture.levelId, "drain", fixture.position, to, { depthMm });
  if (routed) return routed;
  const prefer = routePrefer(model, fixture);
  const from = fixture.position;
  const snap = fixture.wallId
    ? closestWall(model, fixture.levelId, from, 800, (w) => w.id === fixture.wallId)
    : closestWall(model, fixture.levelId, from, 600);
  if (snap) {
    const start = { x: from.x + snap.inward.x * 90, y: from.y + snap.inward.y * 90 };
    return dedupePoints([from, ...manhattanRoute(start, to, prefer)]);
  }
  return manhattanRoute(from, to, prefer);
}

/** The physical stack a trap on this storey should drain to: the nearest one standing on it. */
export function nearestStack(model: HouseModel, fixture: PlumbingFixtureElement): PlumbingStackElement | null {
  let best: PlumbingStackElement | null = null;
  let bestDist = Infinity;
  for (const el of Object.values(model.elements)) {
    if (!isPlumbingStack(el) || el.levelId !== fixture.levelId) continue;
    if (!el.servesLevelIds.includes(fixture.levelId)) continue;
    const d = distance(fixture.position, el.position);
    if (d < bestDist) {
      best = el;
      bestDist = d;
    }
  }
  return best;
}

/** Keep off a pipe's very ends: a branch never ties in at another trap or right at the stack. */
const TIE_CLEAR_MM = 300;

interface TieIn {
  point: Point2;
  runId?: string;
  alongMm?: number;
}

/**
 * Where a new pipe should join a tree: the nearest point on any pipe of that
 * tree, else its root. Joining mid-pipe cuts that pipe there.
 */
function nearestTieIn(
  from: Point2,
  root: Point2,
  candidates: { id: string; points: Point2[]; lengthMm: number }[],
): TieIn {
  let best: TieIn = { point: root };
  let bestD = distance(from, root);
  for (const c of candidates) {
    if (c.lengthMm < TIE_CLEAR_MM * 2) continue;
    const hit = projectOnPolyline(from, c.points);
    if (!hit) continue;
    // Just downstream of a neighbour's trap is as close as a branch may join.
    const alongMm = Math.min(c.lengthMm - TIE_CLEAR_MM, Math.max(TIE_CLEAR_MM, hit.alongMm));
    const point = alongMm === hit.alongMm ? hit.point : splitPolyline(c.points, alongMm)[1][0]!;
    const d = distance(from, point);
    if (d + JOIN_MM < bestD) {
      best = { point, runId: c.id, alongMm };
      bestD = d;
    }
  }
  return best;
}

/**
 * Drain a trap into a stack's tree on its storey: straight to the stack, or
 * into the nearest drain already falling to it, the way a plumber lays one
 * branch per wet room instead of a pipe per fixture.
 */
export function connectFixtureToStack(model: HouseModel, fixtureId: string, stackId: string): RoutedRun | null {
  const fixture = fixtureById(model, fixtureId);
  const stack = stackById(model, stackId);
  if (!fixture || !stack) return null;
  if (!isTrapFixture(fixture)) return null;
  const net = drainNetwork(model);
  if (net.fixtures.get(fixture.id)?.reaches) return null;
  const onLevel = stack.levelId === fixture.levelId
    ? stack
    : Object.values(model.elements).find(
        (el): el is PlumbingStackElement =>
          isPlumbingStack(el) && el.levelId === fixture.levelId && net.groupOf.get(el.id)?.id === net.groupOf.get(stack.id)?.id,
      );
  if (!onLevel) return null;
  const group = net.groupOf.get(onLevel.id);
  const tree = [...net.runs.values()]
    .filter(
      (info) =>
        info.run.levelId === fixture.levelId &&
        info.reaches?.kind === "stack" &&
        net.groupOf.get(info.reaches.id)?.id === group?.id,
    )
    .map((info) => ({ id: info.run.id, points: info.points, lengthMm: info.lengthMm }));
  const diameterMm = drainDiameterForFixture(fixture.fixtureType);
  const tie = nearestTieIn(fixture.position, onLevel.position, tree);
  const points = drainPath(model, fixture, tie.point, diameterMm);
  if (points.length < 2) return null;
  const spec = specFor(fixture.fixtureType);
  return {
    levelId: fixture.levelId,
    runType: "drain",
    points,
    diameterMm,
    material: defaultMaterial("drain"),
    fromId: fixture.id,
    toId: tie.runId ? undefined : onLevel.id,
    slopePercent: DEFAULT_DRAIN_SLOPE_PERCENT,
    elevationMm: DRAIN_ELEVATION_MM,
    name: `Drain · ${fixture.name ?? spec.label}`,
    split: tie.runId ? { runId: tie.runId, alongMm: tie.alongMm!, tailName: `Branch drain · ${onLevel.name ?? "stack"}` } : undefined,
  };
}

function ventHeight(model: HouseModel, levelId: string): number {
  return Math.min(VENT_ELEVATION_MM, levelHeightMm(model, levelId) - 250);
}

/**
 * A vent from a trap up into the ceiling and across to a stack, or into the
 * nearest vent already heading there, so the trap cannot be siphoned dry.
 */
export function ventFixture(model: HouseModel, fixtureId: string): RoutedRun | null {
  const fixture = fixtureById(model, fixtureId);
  if (!fixture || !isTrapFixture(fixture)) return null;
  if (ventStatus(model, fixture.id, trapArmLimitMm).vented) return null;
  const net = drainNetwork(model);
  const drained = net.fixtures.get(fixture.id);
  const reached = drained?.stackGroupId ? net.groups.find((g) => g.id === drained.stackGroupId) : undefined;
  const target =
    reached?.elements.find((el) => el.levelId === fixture.levelId) ?? nearestStack(model, fixture);
  if (!target) return null;
  const tree = [...net.vents.values()]
    .filter((v) => v.run.levelId === fixture.levelId && v.reachesStackId)
    .map((v) => ({ id: v.run.id, points: v.points, lengthMm: polylineLength(v.points) }));
  const tie = nearestTieIn(fixture.position, target.position, tree);
  const points =
    routeService(model, fixture.levelId, "vent", fixture.position, tie.point, { depthMm: 50 }) ??
    manhattanRoute(fixture.position, tie.point, "v-first");
  if (points.length < 2) return null;
  return {
    levelId: fixture.levelId,
    runType: "vent",
    points,
    diameterMm: fixture.fixtureType === "toilet" ? 50 : 38,
    material: "PVC",
    fromId: fixture.id,
    toId: tie.runId ? undefined : target.id,
    elevationMm: ventHeight(model, fixture.levelId),
    name: `Vent · ${fixture.name ?? specFor(fixture.fixtureType).label}`,
  };
}

export function findSewer(model: HouseModel, near?: Point2): PlumbingFixtureElement | null {
  const lowest = sortedLevels(model)[0]?.id;
  const sewers = fixturesOfType(model, "sewer-connection");
  const onLowest = sewers.filter((s) => s.levelId === lowest);
  return nearestFixture(onLowest.length ? onLowest : sewers, near);
}

/**
 * The building drain from the foot of one stack to the sewer connection,
 * or into the building drain another stack already runs.
 */
export function buildingDrainFor(model: HouseModel, group: StackGroup): RoutedRun | null {
  const net = drainNetwork(model);
  if (net.stackToSewer.get(group.id)) return null;
  const lowest = sortedLevels(model)[0]?.id;
  const foot = group.elements.find((el) => el.levelId === lowest);
  if (!foot) return null;
  const sewer = findSewer(model, foot.position);
  if (!sewer || sewer.levelId !== foot.levelId) return null;
  const tree = [...net.runs.values()]
    .filter((info) => info.run.levelId === foot.levelId && info.reaches?.kind === "sewer" && info.building)
    .map((info) => ({ id: info.run.id, points: info.points, lengthMm: info.lengthMm }));
  const load = net.stackLoad.get(group.id) ?? { dfu: 0, toilets: 0 };
  const diameterMm = Math.max(minBuildingDrainDiameter(load.dfu, load.toilets), load.toilets > 0 ? 75 : 50, group.diameterMm);
  // A foot standing right on another stack's building drain joins it with a wye where it stands.
  for (const c of tree) {
    const hit = projectOnPolyline(foot.position, c.points);
    if (hit && hit.distanceMm <= JOIN_MM && hit.alongMm > 1 && hit.alongMm < c.lengthMm - 1) {
      return {
        levelId: foot.levelId,
        runType: "drain",
        points: [],
        diameterMm,
        material: defaultMaterial("drain"),
        elevationMm: DRAIN_ELEVATION_MM - 200,
        split: { runId: c.id, alongMm: hit.alongMm, tailName: "Building drain" },
      };
    }
  }
  const tie = nearestTieIn(foot.position, sewer.position, tree);
  const points =
    routeService(model, foot.levelId, "drain", foot.position, tie.point, { depthMm: diameterMm }) ??
    manhattanRoute(foot.position, tie.point, "h-first");
  if (points.length < 2) return null;
  return {
    levelId: foot.levelId,
    runType: "drain",
    points,
    diameterMm,
    material: defaultMaterial("drain"),
    fromId: foot.id,
    toId: tie.runId ? undefined : sewer.id,
    slopePercent: DEFAULT_DRAIN_SLOPE_PERCENT,
    elevationMm: DRAIN_ELEVATION_MM - 200,
    name: `Building drain · ${group.name}`,
    split: tie.runId ? { runId: tie.runId, alongMm: tie.alongMm!, tailName: "Building drain" } : undefined,
  };
}

function supplyPath(
  model: HouseModel,
  levelId: string,
  from: Point2,
  to: Point2,
  prefer: "h-first" | "v-first",
): Point2[] {
  return routeService(model, levelId, "water", from, to, { depthMm: 19 }) ?? manhattanRoute(from, to, prefer);
}

/** Supplies climb to another storey inside a wall, near that storey's stack. */
function supplyRiser(model: HouseModel, fromLevelId: string, fallback: Point2, levelId: string, exact = false): Riser | null {
  const stacks = Object.values(model.elements).filter(isPlumbingStack);
  const stack = exact ? undefined : stacks.find((el) => el.levelId === levelId);
  // Beside the stack in its wet wall, never in the stack's own place.
  return riserPoint(
    model,
    levelsBetween(model, fromLevelId, levelId),
    "water",
    stack?.position ?? fallback,
    stacks.map((s) => s.position),
  );
}

function hasRiserFeed(model: HouseModel, runType: RunType, fromId: string, top: Point2): boolean {
  return Object.values(model.elements).some(
    (el) =>
      isPlumbingRun(el) &&
      el.runType === runType &&
      el.fromId === fromId &&
      !el.toId &&
      distance(el.points[el.points.length - 1]!, top) < 50,
  );
}

/** Cold manifold beside the heater: the hot outlet at the heater, cold 70 mm over. */
const COLD_SHIFT_MM = 70;

export function findWaterService(model: HouseModel, near?: Point2): PlumbingFixtureElement | null {
  return nearestFixture(fixturesOfType(model, "water-service"), near);
}

/**
 * The cold main from the water service, through its meter and shutoff, to
 * the heater's cold inlet, climbing in a wall when they sit on different floors.
 */
export function waterMain(model: HouseModel, heaterId: string): RoutedRun[] {
  const heater = fixtureById(model, heaterId);
  if (!heater || heater.fixtureType !== "water-heater") return [];
  if (supplyNetwork(model).heaterFeed.get(heater.id)?.sourced) return [];
  const service = findWaterService(model, heater.position);
  if (!service) return [];
  const inlet = { x: heater.position.x + COLD_SHIFT_MM, y: heater.position.y };
  const base = {
    runType: "supply-cold" as const,
    diameterMm: 19,
    material: "PEX" as const,
    elevationMm: SUPPLY_ELEVATION_MM,
  };
  if (service.levelId === heater.levelId) {
    return [{
      ...base,
      levelId: heater.levelId,
      points: supplyPath(model, heater.levelId, service.position, inlet, "h-first"),
      fromId: service.id,
      toId: heater.id,
      name: "Cold · water main",
    }];
  }
  const found = supplyRiser(model, service.levelId, heater.position, heater.levelId);
  if (!found) return [];
  // The main climbs where the cold riser would, a pipe's width beside the hot.
  const riser = {
    point: { x: found.point.x + found.along.x * COLD_SHIFT_MM, y: found.point.y + found.along.y * COLD_SHIFT_MM },
    along: found.along,
  };
  return [
    {
      ...base,
      levelId: service.levelId,
      points: supplyPath(model, service.levelId, service.position, riser.point, "h-first"),
      fromId: service.id,
      name: "Cold · water main riser",
    },
    {
      ...base,
      levelId: heater.levelId,
      points: supplyPath(model, heater.levelId, riser.point, inlet, "h-first"),
      toId: heater.id,
      name: "Cold · water main",
    },
  ];
}

/**
 * Hot and cold lines from the manifolds beside the water heater to each
 * fixture (a home-run PEX layout), the cold manifold filled by the water
 * main. Fixtures on another storey are fed through one riser per storey.
 * Without a heater, cold runs straight from the water service.
 */
export function supplyFromHeater(model: HouseModel, fixtureIds: string[], heaterId: string): RoutedRun[] {
  const named = fixtureById(model, heaterId);
  const heater = named?.fixtureType === "water-heater" ? named : null;
  const service = findWaterService(model, named?.position);
  const origin = heater ?? service;
  if (!origin) return [];
  const runs: RoutedRun[] = [];
  const risers = new Map<string, Riser | null>();
  const fed = new Set<string>();
  const net = supplyNetwork(model);
  for (const id of fixtureIds) {
    const fixture = fixtureById(model, id);
    if (!fixture || fixture.id === origin.id || fixture.fixtureType === "water-heater" || specFor(fixture.fixtureType).utility) continue;
    const prefer = routePrefer(model, fixture);
    const sameLevel = fixture.levelId === origin.levelId;
    if (!sameLevel && !risers.has(fixture.levelId)) {
      // Climb where the pipes to that floor's taps are shortest: between the source and the taps it serves.
      const served = fixtureIds
        .map((fid) => fixtureById(model, fid))
        .filter((f): f is PlumbingFixtureElement => !!f && f.levelId === fixture.levelId && (needsSide(f, "hot") || needsSide(f, "cold")));
      const centre = served.length
        ? { x: served.reduce((s, f) => s + f.position.x, 0) / served.length, y: served.reduce((s, f) => s + f.position.y, 0) / served.length }
        : fixture.position;
      const near = { x: (centre.x + origin.position.x) / 2, y: (centre.y + origin.position.y) / 2 };
      risers.set(fixture.levelId, supplyRiser(model, origin.levelId, near, fixture.levelId, true));
    }
    const riser = sameLevel ? null : risers.get(fixture.levelId)!;
    const lines = [
      { runType: "supply-hot" as const, side: "hot" as const, label: "Hot", shift: 0, prefer: prefer === "h-first" ? "v-first" as const : "h-first" as const },
      { runType: "supply-cold" as const, side: "cold" as const, label: "Cold", shift: origin === heater ? COLD_SHIFT_MM : 0, prefer },
    ];
    for (const line of lines) {
      if (!needsSide(fixture, line.side)) continue;
      if (line.side === "hot" && origin !== heater) continue;
      const existing = (line.side === "hot" ? net.hot : net.cold).get(fixture.id);
      const existingRun = existing && net.runs.get(existing.runId);
      if (existing?.sourced || (existingRun && supplyRoot(net, existingRun).source.kind !== "none")) continue;
      // Cold on the service's floor tees off the main there instead of climbing to the heater and back.
      if (line.side === "cold" && heater && service && service.levelId === fixture.levelId && heater.levelId !== fixture.levelId) {
        const points = supplyPath(model, fixture.levelId, service.position, fixture.position, line.prefer);
        if (points.length >= 2) {
          runs.push({
            levelId: fixture.levelId,
            runType: "supply-cold",
            diameterMm: 12.7,
            material: "PEX",
            fromId: service.id,
            toId: fixture.id,
            elevationMm: SUPPLY_ELEVATION_MM,
            points,
            name: `Cold · ${fixture.name ?? specFor(fixture.fixtureType).label}`,
          });
        }
        continue;
      }
      const originPoint = { x: origin.position.x + line.shift, y: origin.position.y };
      const end = { x: fixture.position.x + line.shift, y: fixture.position.y };
      const base = {
        runType: line.runType,
        diameterMm: 12.7,
        material: "PEX" as const,
        fromId: origin.id,
        elevationMm: SUPPLY_ELEVATION_MM,
      };
      let start = originPoint;
      if (riser) {
        const top = { x: riser.point.x + riser.along.x * line.shift, y: riser.point.y + riser.along.y * line.shift };
        const key = `${line.runType}|${fixture.levelId}`;
        if (!fed.has(key) && !hasRiserFeed(model, line.runType, origin.id, top)) {
          const level = model.levels.find((l) => l.id === fixture.levelId);
          runs.push({
            ...base,
            levelId: origin.levelId,
            points: supplyPath(model, origin.levelId, originPoint, top, line.prefer),
            name: `${line.label} · riser to ${level?.name ?? "upper floor"}`,
          });
        }
        fed.add(key);
        start = top;
      }
      const points = supplyPath(model, fixture.levelId, start, end, line.prefer);
      if (points.length < 2) continue;
      runs.push({
        ...base,
        levelId: fixture.levelId,
        fromId: riser ? undefined : origin.id,
        points,
        toId: fixture.id,
        name: `${line.label} · ${fixture.name ?? specFor(fixture.fixtureType).label}`,
      });
    }
  }
  return runs.filter((run) => run.points.length >= 2);
}

/** Water lines that trace back to nothing, and the taps they claim to feed. */
export function floatingSupplyRuns(model: HouseModel): string[] {
  const net = supplyNetwork(model);
  return [...net.runs.values()]
    .filter((info) => !info.sourced && supplyRoot(net, info).source.kind === "none")
    .map((info) => info.run.id);
}

export function findWaterHeater(model: HouseModel): PlumbingFixtureElement | null {
  return fixturesOfType(model, "water-heater")[0] ?? null;
}

/**
 * Bring every pipe up to the size its load needs: drains by the fixture units
 * they carry, stacks by everything that falls into them, water lines by the
 * taps downstream. Only ever widens.
 */
export function sizingUpdates(model: HouseModel, scope: "waste" | "water"): Command[] {
  const out: Command[] = [];
  if (scope === "water") {
    const water = supplyNetwork(model);
    for (const info of water.runs.values()) {
      const need = minSupplyDiameter(info.sfu);
      if (info.sfu > 0 && info.run.diameterMm + 0.05 < need) {
        out.push({ type: "element.update", payload: { id: info.run.id, patch: { diameterMm: need } } });
      }
    }
    return out;
  }
  const net = drainNetwork(model);
  for (const info of net.runs.values()) {
    if (info.dfu <= 0) continue;
    const need = Math.max(
      info.building ? minBuildingDrainDiameter(info.dfu, info.toilets) : minDiameterForDfu(info.dfu, info.toilets),
      info.toilets > 0 ? 75 : 38,
    );
    if (info.run.diameterMm + 0.05 < need) out.push({ type: "element.update", payload: { id: info.run.id, patch: { diameterMm: need } } });
  }
  for (const group of net.groups) {
    const load = net.stackLoad.get(group.id);
    if (!load || load.dfu <= 0) continue;
    const need = Math.max(minStackDiameter(load.dfu, load.toilets), load.largestBranchMm, load.toilets > 0 ? 75 : 38);
    for (const el of group.elements) {
      if (el.diameterMm + 0.05 < need) out.push({ type: "element.update", payload: { id: el.id, patch: { diameterMm: need } } });
    }
  }
  return out;
}
