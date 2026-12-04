import { addToGroup } from "@/systems/groups";
import { distance, polylineLength, type Point2 } from "@/core/geometry/points";
import { projectPointOnSegment } from "@/core/geometry/segments";
import {
  DISHWASHER_HOSE_MM,
  JOIN_MM,
  TOUCH_MM,
  drainDiameterForFixture,
  specFor,
  type RunType,
} from "./catalog";
import type { PlumbingFixtureElement, PlumbingRunElement, PlumbingStackElement } from "./elements";

/**
 * The facts the pipe networks are found from: plain data, no house loader and no screen. The same algorithms run on a house's elements (`network.ts`, for the editor's commands and the
 * tools that still hold the old shape) and on the compiled building (`@hearth/compiler`'s plumbing product), so there is one definition of how pipes join up.
 */
export type FixtureFact = Pick<PlumbingFixtureElement, "id" | "levelId" | "fixtureType" | "position" | "rotation" | "dfu" | "sfu" | "hot" | "cold"> & { name?: string };
export type RunFact = Pick<PlumbingRunElement, "id" | "levelId" | "runType" | "points" | "diameterMm" | "slopePercent" | "fromId" | "toId"> & { name?: string };
export type StackFact = Pick<PlumbingStackElement, "id" | "levelId" | "position" | "diameterMm"> & { name?: string };
export interface LevelFact {
  id: string;
  name: string;
  elevationMm: number;
  order: number;
}
export interface PlumbingContext {
  levels: readonly LevelFact[];
  fixtures: readonly FixtureFact[];
  runs: readonly RunFact[];
  stacks: readonly StackFact[];
  /** Whether a point on a storey stands outside the shell of the house at that storey's floor (a stack that reaches a storey where it is outside leaves by the roof there). */
  outside: (levelId: string, p: Point2) => boolean;
}

type OrderKey = readonly (string | number)[];
const compareKeys = (a: OrderKey, b: OrderKey): number => {
  for (let i = 0; i < Math.min(a.length, b.length); i++) {
    const x = a[i]!, y = b[i]!;
    if (x !== y) return x < y ? -1 : 1;
  }
  return a.length - b.length;
};
// (a function declaration: the delivery-boundary check reads every .ts file as TSX, where a generic arrow `<T>(…) =>` is a JSX tag)
function sortedBy<T>(list: readonly T[], key: (item: T) => OrderKey): T[] {
  return list.map((item) => ({ item, key: key(item) })).sort((a, b) => compareKeys(a.key, b.key)).map((v) => v.item);
}

/**
 * The same facts in an order that does not depend on their ids. The algorithms below take the first of several equally good candidates (the nearest line to tee into, the first line that
 * fills a heater), so the answer would otherwise follow the order of the lists, and that follows ids, which a house is free to make up at random. Ordered by what a thing is and where it
 * stands (storey, kind, position, name); the id only settles two things that are the same in every other respect.
 */
export function stablePlumbingContext(ctx: PlumbingContext): PlumbingContext {
  const level = new Map(ctx.levels.map((l) => [l.id, l.order]));
  const at = (levelId: string) => level.get(levelId) ?? Number.MAX_SAFE_INTEGER;
  const near = (n: number) => Math.round(n);
  return {
    ...ctx,
    fixtures: sortedBy(ctx.fixtures, (f) => [at(f.levelId), f.fixtureType, near(f.position.x), near(f.position.y), f.name ?? "", f.id]),
    runs: sortedBy(ctx.runs, (r) => [r.runType, at(r.levelId), r.points.map((p) => `${near(p.x)},${near(p.y)}`).join(";"), near(r.diameterMm * 10), r.name ?? "", r.id]),
    stacks: sortedBy(ctx.stacks, (s) => [at(s.levelId), near(s.position.x), near(s.position.y), near(s.diameterMm * 10), s.name ?? "", s.id]),
  };
}

/**
 * How a house's pipes actually join up. A plan is just lines; a plumbing
 * system is a set of trees: drains falling from traps to stacks and on to
 * the sewer, vents rising from traps to stacks and out through the roof,
 * water spreading from the street main through the heater to every tap.
 *
 * A pipe flows from its first point to its last. It joins another pipe when
 * it ends on that pipe's centre line (a wye or tee), or, for water, when it
 * starts where a pipe on another storey ends (a riser in a wall).
 */

/** A supply line that starts where one on another storey ends climbs between them in a wall. */
const RISER_JOIN_MM = 60;
/** How far past its wall a pipe end still meets a stack. */
const STACK_REACH_MM = 100;
/** Stacks this close on different storeys are one pipe. */
const STACK_GROUP_MM = 400;

export interface PolylineHit {
  point: Point2;
  distanceMm: number;
  /** Distance along the polyline from its first point. */
  alongMm: number;
  segment: number;
}

/** Nearest point on a polyline. */
export function projectOnPolyline(p: Point2, points: readonly Point2[]): PolylineHit | null {
  let best: PolylineHit | null = null;
  let travelled = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const len = distance(a, b);
    const proj = projectPointOnSegment(p, a, b);
    const t = len > 0 ? Math.min(1, Math.max(0, proj.t)) : 0;
    const at = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
    const d = distance(p, at);
    if (!best || d < best.distanceMm) best = { point: at, distanceMm: d, alongMm: travelled + len * t, segment: i - 1 };
    travelled += len;
  }
  return best;
}

/** Cut a polyline at a distance along it. */
export function splitPolyline(points: readonly Point2[], alongMm: number): [Point2[], Point2[]] {
  const head: Point2[] = [points[0]!];
  let travelled = 0;
  for (let i = 1; i < points.length; i += 1) {
    const a = points[i - 1]!;
    const b = points[i]!;
    const len = distance(a, b);
    if (travelled + len >= alongMm) {
      const t = len > 0 ? (alongMm - travelled) / len : 0;
      const cut = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      if (distance(cut, head[head.length - 1]!) > 0.5) head.push(cut);
      const tail = [cut];
      if (distance(cut, b) > 0.5) tail.push(b);
      tail.push(...points.slice(i + 1));
      return [head, tail];
    }
    head.push(b);
    travelled += len;
  }
  return [[...points], [points[points.length - 1]!]];
}

const byOrder = (ctx: PlumbingContext): LevelFact[] => [...ctx.levels].sort((a, b) => a.order - b.order);

interface Lookup {
  fixtures: Map<string, FixtureFact>;
  stacks: Map<string, StackFact>;
  levels: Map<string, LevelFact>;
}
const lookups = new WeakMap<PlumbingContext, Lookup>();
function lookupOf(ctx: PlumbingContext): Lookup {
  let found = lookups.get(ctx);
  if (!found) {
    found = { fixtures: new Map(ctx.fixtures.map((f) => [f.id, f])), stacks: new Map(ctx.stacks.map((s) => [s.id, s])), levels: new Map(ctx.levels.map((l) => [l.id, l])) };
    lookups.set(ctx, found);
  }
  return found;
}

/** The storey a stack stops under instead of leaving by the roof, or null when it vents through. */
export function stackStopsUnder(ctx: PlumbingContext, group: StackGroup): LevelFact | null {
  const levels = byOrder(ctx);
  const top = group.elements[group.elements.length - 1]!;
  const above = levels[levels.findIndex((l) => l.id === top.levelId) + 1];
  if (!above) return null;
  return ctx.outside(above.id, top.position) ? null : above;
}

// ---------------------------------------------------------------------------
// Stacks

/** One vertical stack, drawn as an element on every storey it passes. */
export interface StackGroup {
  id: string;
  /** Elements bottom to top. */
  elements: StackFact[];
  position: Point2;
  levelIds: string[];
  name: string;
  /** Smallest diameter drawn on any storey. */
  diameterMm: number;
}

export function stackGroups(ctx: PlumbingContext): StackGroup[] {
  const order = byOrder(ctx).map((level) => level.id);
  const stacks = [...ctx.stacks]
    .sort((a, b) => order.indexOf(a.levelId) - order.indexOf(b.levelId) || a.position.x - b.position.x || a.position.y - b.position.y || (a.name ?? "").localeCompare(b.name ?? "") || a.id.localeCompare(b.id));
  const groups: StackGroup[] = [];
  for (const stack of stacks) {
    const home = groups.find(
      (group) =>
        !group.levelIds.includes(stack.levelId) &&
        group.elements.some((el) => distance(el.position, stack.position) <= STACK_GROUP_MM),
    );
    if (home) {
      home.elements.push(stack);
      home.levelIds.push(stack.levelId);
      home.diameterMm = Math.min(home.diameterMm, stack.diameterMm);
    } else {
      groups.push({
        id: stack.id,
        elements: [stack],
        position: stack.position,
        levelIds: [stack.levelId],
        name: stack.name ?? "Stack",
        diameterMm: stack.diameterMm,
      });
    }
  }
  return groups;
}

// ---------------------------------------------------------------------------
// Anchors: what sits at each end of a pipe

type Anchor =
  | { kind: "fixture"; id: string }
  | { kind: "stack"; id: string }
  | { kind: "sewer"; id: string }
  | { kind: "run"; id: string; alongMm: number }
  | { kind: "none" };

interface LevelIndex {
  fixtures: FixtureFact[];
  stacks: StackFact[];
}

function levelIndex(ctx: PlumbingContext): Map<string, LevelIndex> {
  const out = new Map<string, LevelIndex>();
  const get = (levelId: string) => {
    let entry = out.get(levelId);
    if (!entry) {
      entry = { fixtures: [], stacks: [] };
      out.set(levelId, entry);
    }
    return entry;
  };
  for (const el of ctx.fixtures) get(el.levelId).fixtures.push(el);
  for (const el of ctx.stacks) get(el.levelId).stacks.push(el);
  return out;
}

function nearestWithin<T extends { position: Point2 }>(items: readonly T[], p: Point2, reach: number): T | undefined {
  let best: T | undefined;
  let bestD = reach;
  for (const item of items) {
    const d = distance(item.position, p);
    if (d <= bestD) {
      best = item;
      bestD = d;
    }
  }
  return best;
}

interface Oriented {
  run: RunFact;
  /** Points in flow order. */
  points: Point2[];
  lengthMm: number;
  reversed: boolean;
  start: Anchor;
  end: Anchor;
}

function anchorOf(
  ctx: PlumbingContext,
  run: RunFact,
  p: Point2,
  id: string | undefined,
  index: LevelIndex | undefined,
  kinds: { fixture: (f: FixtureFact) => boolean; stack: boolean; sewer: boolean },
  fixtureReach = TOUCH_MM,
): Anchor {
  const named = id ? lookupOf(ctx).fixtures.get(id) : undefined;
  if (named && named.levelId === run.levelId) {
    if (kinds.sewer && named.fixtureType === "sewer-connection") return { kind: "sewer", id: named.id };
    if (kinds.fixture(named)) return { kind: "fixture", id: named.id };
  }
  const namedStack = id ? lookupOf(ctx).stacks.get(id) : undefined;
  if (namedStack && namedStack.levelId === run.levelId && kinds.stack) return { kind: "stack", id: namedStack.id };
  if (!index) return { kind: "none" };
  if (kinds.stack) {
    // A pipe meets a stack at its wall, not somewhere near it: another pipe's tee beside the stack is not the stack.
    const stack = index.stacks.find((s) => distance(s.position, p) <= s.diameterMm / 2 + STACK_REACH_MM);
    if (stack) return { kind: "stack", id: stack.id };
  }
  if (kinds.sewer) {
    const sewer = nearestWithin(index.fixtures.filter((f) => f.fixtureType === "sewer-connection"), p, TOUCH_MM);
    if (sewer) return { kind: "sewer", id: sewer.id };
  }
  const fixture = nearestWithin(index.fixtures.filter(kinds.fixture), p, fixtureReach);
  if (fixture) return { kind: "fixture", id: fixture.id };
  return { kind: "none" };
}

function orient(
  ctx: PlumbingContext,
  runs: readonly RunFact[],
  index: Map<string, LevelIndex>,
  kinds: { fixture: (f: FixtureFact) => boolean; stack: boolean; sewer: boolean },
  /** Waste and vents flow away from traps; water decides its own direction. */
  awayFromTraps = true,
): Map<string, Oriented> {
  const out = new Map<string, Oriented>();
  for (const run of runs) {
    const pts = run.points;
    const idx = index.get(run.levelId);
    let start = anchorOf(ctx, run, pts[0]!, run.fromId, idx, kinds);
    // A pipe's far end belongs to a fixture only when it really arrives there, not when it tees in beside one.
    let end = anchorOf(ctx, run, pts[pts.length - 1]!, run.toId, idx, kinds, JOIN_MM);
    // A pipe drawn from the stack (or the street) out to a fixture flows the other way.
    const reversed =
      awayFromTraps &&
      ((end.kind === "fixture" && start.kind !== "fixture") || (start.kind === "sewer" && end.kind !== "sewer"));
    if (reversed) [start, end] = [end, start];
    const points = reversed ? [...pts].reverse() : [...pts];
    out.set(run.id, { run, points, lengthMm: polylineLength(points), reversed, start, end });
  }
  return out;
}

/**
 * The pipe a run empties into (or, read backwards for supply, draws from):
 * the nearest same-trade pipe on the storey whose centre line passes through
 * `p`, skipping pipes that merely end there too.
 */
function joinAt(
  p: Point2,
  self: Oriented,
  all: Map<string, Oriented>,
  skipWhere: (other: Oriented, alongMm: number) => boolean,
): Anchor {
  let best: { id: string; alongMm: number; d: number } | null = null;
  for (const other of all.values()) {
    if (other.run.id === self.run.id || other.run.levelId !== self.run.levelId) continue;
    const hit = projectOnPolyline(p, other.points);
    if (!hit || hit.distanceMm > JOIN_MM) continue;
    if (skipWhere(other, hit.alongMm)) continue;
    // A pipe cut at a wye carries straight on into the piece that starts there.
    const d = hit.distanceMm + (hit.alongMm < 1 ? 0 : 0.5);
    if (!best || d < best.d) best = { id: other.run.id, alongMm: hit.alongMm, d };
  }
  return best ? { kind: "run", id: best.id, alongMm: best.alongMm } : { kind: "none" };
}

// ---------------------------------------------------------------------------
// Drains

export interface DrainRunInfo {
  run: RunFact;
  points: Point2[];
  lengthMm: number;
  /** True when the pipe was drawn against its flow. */
  reversed: boolean;
  source: Anchor;
  outlet: Anchor;
  /** Where the water ends up by following the pipes down. */
  reaches: { kind: "stack"; id: string } | { kind: "sewer"; id: string } | null;
  /** Drainage fixture units the pipe carries, from every trap upstream. */
  dfu: number;
  toilets: number;
  fixtureIds: string[];
  /** Carries a stack's waste to the sewer. */
  building: boolean;
  /** Fall accumulated from the farthest trap upstream to this pipe's outlet. */
  fallToOutletMm: number;
}

export interface FixtureDrainInfo {
  fixture: FixtureFact;
  /** Drain pipes leaving this trap. */
  runIds: string[];
  /** Pipes the waste passes through, in order. */
  path: string[];
  /** Developed length of pipe from trap to stack or sewer. */
  developedMm: number;
  reaches: DrainRunInfo["reaches"];
  /** Stack this trap drains into, when it reaches one. */
  stackGroupId?: string;
  /** DFU this trap puts on the system, a dishwasher's included. */
  dfu: number;
}

export interface VentInfo {
  run: RunFact;
  points: Point2[];
  /** A trap, a drain it rises off, or another vent it joins. */
  source: Anchor;
  outlet: Anchor;
  reachesStackId: string | null;
}

export interface DrainNetwork {
  runs: Map<string, DrainRunInfo>;
  fixtures: Map<string, FixtureDrainInfo>;
  vents: Map<string, VentInfo>;
  groups: StackGroup[];
  groupOf: Map<string, StackGroup>;
  /** Group id → DFU and toilets arriving at that stack from every storey. */
  stackLoad: Map<string, { dfu: number; toilets: number; largestBranchMm: number; fixtureIds: string[] }>;
  /** Group id → the stack's foot drains to the sewer. */
  stackToSewer: Map<string, boolean>;
  /** Dishwasher id → the kitchen sink it drains through. */
  dishwasherSink: Map<string, string>;
}

const networks = new WeakMap<PlumbingContext, DrainNetwork>();

export function isTrapFixture(f: FixtureFact): boolean {
  return specFor(f.fixtureType).hasTrap;
}

export function analyzeDrain(ctx: PlumbingContext): DrainNetwork {
  const cached = networks.get(ctx);
  if (cached) return cached;
  const index = levelIndex(ctx);
  const allRuns = ctx.runs;
  const drains = allRuns.filter((run) => run.points.length >= 2 && run.runType === "drain");
  const oriented = orient(ctx, drains, index, { fixture: isTrapFixture, stack: true, sewer: true });

  const groups = stackGroups(ctx);
  const groupOf = new Map<string, StackGroup>();
  for (const group of groups) for (const el of group.elements) groupOf.set(el.id, group);

  // A pipe that starts where another ends continues it (a cut at a wye), even beside a trap.
  for (const o of oriented.values()) {
    if (o.start.kind !== "fixture" || [o.run.fromId, o.run.toId].includes(o.start.id)) continue;
    const p = o.points[0]!;
    const continues = [...oriented.values()].some(
      (other) => other !== o && other.run.levelId === o.run.levelId && distance(other.points[other.points.length - 1]!, p) <= 1,
    );
    if (continues) o.start = { kind: "none" };
  }

  // The building drain runs deeper, under the floor branches: it only ever joins itself.
  const building = new Set<string>();
  for (const o of oriented.values()) if (o.start.kind === "stack" || o.end.kind === "sewer") building.add(o.run.id);
  for (let grew = true; grew; ) {
    grew = false;
    for (const o of oriented.values()) {
      if (building.has(o.run.id)) continue;
      const first = o.points[0]!;
      const last = o.points[o.points.length - 1]!;
      const linked = [...oriented.values()].some(
        (other) =>
          building.has(other.run.id) &&
          other.run.levelId === o.run.levelId &&
          (distance(other.points[other.points.length - 1]!, first) <= 1 || distance(other.points[0]!, last) <= 1),
      );
      if (linked) {
        building.add(o.run.id);
        grew = true;
      }
    }
  }

  const runs = new Map<string, DrainRunInfo>();
  for (const o of oriented.values()) {
    let outlet = o.end;
    if (outlet.kind === "none" || outlet.kind === "fixture") {
      // Joins another drain, not where that drain itself ends.
      const inBuilding = building.has(o.run.id);
      outlet = joinAt(
        o.points[o.points.length - 1]!,
        o,
        oriented,
        (other, along) => along >= other.lengthMm - 1 || (inBuilding && !building.has(other.run.id)),
      );
    }
    let source = o.start;
    if (source.kind === "none") {
      source = joinAt(o.points[0]!, o, oriented, (other, along) => along < 1);
    }
    runs.set(o.run.id, {
      run: o.run,
      points: o.points,
      lengthMm: o.lengthMm,
      reversed: o.reversed,
      source,
      outlet,
      reaches: null,
      dfu: 0,
      toilets: 0,
      fixtureIds: [],
      building: false,
      fallToOutletMm: 0,
    });
  }

  // Follow each pipe downstream.
  const reachMemo = new Map<string, DrainRunInfo["reaches"]>();
  const reach = (id: string, seen: Set<string>): DrainRunInfo["reaches"] => {
    if (reachMemo.has(id)) return reachMemo.get(id)!;
    if (seen.has(id)) return null;
    seen.add(id);
    const info = runs.get(id);
    let result: DrainRunInfo["reaches"] = null;
    if (info) {
      const out = info.outlet;
      if (out.kind === "stack") result = { kind: "stack", id: out.id };
      else if (out.kind === "sewer") result = { kind: "sewer", id: out.id };
      else if (out.kind === "run") result = reach(out.id, seen);
    }
    reachMemo.set(id, result);
    return result;
  };
  for (const info of runs.values()) info.reaches = reach(info.run.id, new Set());

  /** Pipes from `id` (entered `alongMm` in) down to where the water leaves the storey's pipes. */
  const walk = (id: string, alongMm: number, visit: (info: DrainRunInfo, fromAlong: number) => void) => {
    const seen = new Set<string>();
    let current: string | undefined = id;
    let along = alongMm;
    while (current && !seen.has(current)) {
      seen.add(current);
      const info = runs.get(current);
      if (!info) return;
      visit(info, along);
      if (info.outlet.kind !== "run") return;
      along = info.outlet.alongMm;
      current = info.outlet.id;
    }
  };

  // Dishwashers drain through the nearest kitchen sink's air gap.
  const dishwasherSink = new Map<string, string>();
  const sinkExtra = new Map<string, number>();
  for (const level of index.values()) {
    const sinks = level.fixtures.filter((f) => f.fixtureType === "kitchen-sink");
    for (const dw of level.fixtures.filter((f) => specFor(f.fixtureType).drainsInto)) {
      const sink = nearestWithin(sinks, dw.position, DISHWASHER_HOSE_MM);
      if (!sink) continue;
      dishwasherSink.set(dw.id, sink.id);
      sinkExtra.set(sink.id, (sinkExtra.get(sink.id) ?? 0) + dw.dfu);
    }
  }

  const fixtures = new Map<string, FixtureDrainInfo>();
  const stackLoad = new Map<string, { dfu: number; toilets: number; largestBranchMm: number; fixtureIds: string[] }>();
  const loadOf = (groupId: string) => {
    let load = stackLoad.get(groupId);
    if (!load) {
      load = { dfu: 0, toilets: 0, largestBranchMm: 0, fixtureIds: [] };
      stackLoad.set(groupId, load);
    }
    return load;
  };
  for (const level of index.values()) {
    for (const fixture of level.fixtures) {
      if (!isTrapFixture(fixture)) continue;
      const own = [...runs.values()].filter((info) => info.source.kind === "fixture" && info.source.id === fixture.id);
      let first = own.find((info) => info.reaches) ?? own[0];
      let entry = 0;
      if (!first) {
        // A trap straight over a branch drops into it through a wye: no pipe of its own in plan.
        for (const info of runs.values()) {
          if (info.run.levelId !== fixture.levelId) continue;
          const hit = projectOnPolyline(fixture.position, info.points);
          if (!hit || hit.distanceMm > JOIN_MM || hit.alongMm >= info.lengthMm - 1) continue;
          first = info;
          entry = hit.alongMm;
          break;
        }
      }
      const dfu = fixture.dfu + (sinkExtra.get(fixture.id) ?? 0);
      const toilet = fixture.fixtureType === "toilet" ? 1 : 0;
      const path: string[] = [];
      let developed = 0;
      if (first) {
        walk(first.run.id, entry, (info, fromAlong) => {
          path.push(info.run.id);
          developed += Math.max(0, info.lengthMm - fromAlong);
          info.dfu += dfu;
          info.toilets += toilet;
          info.fixtureIds.push(fixture.id);
        });
      }
      const reaches = first?.reaches ?? null;
      const group = reaches?.kind === "stack" ? groupOf.get(reaches.id) : undefined;
      if (group) {
        const load = loadOf(group.id);
        load.dfu += dfu;
        load.toilets += toilet;
        load.fixtureIds.push(fixture.id);
      }
      fixtures.set(fixture.id, {
        fixture,
        runIds: own.map((info) => info.run.id),
        path,
        developedMm: developed,
        reaches,
        stackGroupId: group?.id,
        dfu,
      });
    }
  }
  for (const info of runs.values()) {
    if (info.outlet.kind !== "stack") continue;
    const group = groupOf.get(info.outlet.id);
    if (group) loadOf(group.id).largestBranchMm = Math.max(loadOf(group.id).largestBranchMm, info.run.diameterMm);
  }

  // A stack's foot: the building drain carries everything it collected to the sewer.
  const stackToSewer = new Map<string, boolean>();
  for (const group of groups) {
    const feet = [...runs.values()].filter(
      (info) => info.source.kind === "stack" && groupOf.get(info.source.id)?.id === group.id,
    );
    const load = stackLoad.get(group.id) ?? { dfu: 0, toilets: 0, largestBranchMm: 0, fixtureIds: [] };
    let toSewer = false;
    for (const foot of feet) {
      if (foot.reaches?.kind === "sewer") toSewer = true;
      walk(foot.run.id, 0, (info) => {
        info.building = true;
        info.dfu += load.dfu;
        info.toilets += load.toilets;
        info.fixtureIds.push(...load.fixtureIds);
      });
    }
    stackToSewer.set(group.id, toSewer);
  }
  // Pipes a trap feeds straight into the building drain are building drain too.
  for (const info of runs.values()) {
    if (info.reaches?.kind === "sewer" && info.source.kind !== "fixture") info.building = true;
  }

  // Fall builds up from the farthest trap to each outlet.
  const fallMemo = new Map<string, number>();
  const feeders = new Map<string, DrainRunInfo[]>();
  for (const info of runs.values()) {
    if (info.outlet.kind !== "run") continue;
    addToGroup(feeders, info.outlet.id, info);
  }
  const fallTo = (info: DrainRunInfo, seen: Set<string>): number => {
    if (fallMemo.has(info.run.id)) return fallMemo.get(info.run.id)!;
    if (seen.has(info.run.id)) return 0;
    seen.add(info.run.id);
    const slope = (info.run.slopePercent ?? 0) / 100;
    let worst = info.lengthMm * slope;
    for (const feeder of feeders.get(info.run.id) ?? []) {
      const at = feeder.outlet.kind === "run" ? feeder.outlet.alongMm : 0;
      worst = Math.max(worst, fallTo(feeder, seen) + Math.max(0, info.lengthMm - at) * slope);
    }
    fallMemo.set(info.run.id, worst);
    return worst;
  };
  for (const info of runs.values()) info.fallToOutletMm = fallTo(info, new Set());

  // Vents rise from traps to a stack, which carries them out through the roof.
  const ventRuns = allRuns.filter((run) => run.points.length >= 2 && run.runType === "vent");
  const ventOriented = orient(ctx, ventRuns, index, { fixture: isTrapFixture, stack: true, sewer: false });
  const vents = new Map<string, VentInfo>();
  for (const o of ventOriented.values()) {
    let outlet = o.end;
    if (outlet.kind === "none" || outlet.kind === "fixture") outlet = joinAt(o.points[o.points.length - 1]!, o, ventOriented, (other, along) => along >= other.lengthMm - 1);
    let source = o.start;
    if (source.kind === "none") {
      // A vent may also rise off a drain.
      let onDrain: { id: string; alongMm: number } | null = null;
      for (const d of runs.values()) {
        if (d.run.levelId !== o.run.levelId) continue;
        const hit = projectOnPolyline(o.points[0]!, d.points);
        if (hit && hit.distanceMm <= JOIN_MM) {
          onDrain = { id: d.run.id, alongMm: hit.alongMm };
          break;
        }
      }
      source = onDrain
        ? { kind: "run", ...onDrain }
        : joinAt(o.points[0]!, o, ventOriented, (_other, along) => along < 1);
    }
    vents.set(o.run.id, { run: o.run, points: o.points, source, outlet, reachesStackId: null });
  }
  const ventReach = (id: string, seen: Set<string>): string | null => {
    if (seen.has(id)) return null;
    seen.add(id);
    const info = vents.get(id);
    if (!info) return null;
    if (info.outlet.kind === "stack") return info.outlet.id;
    if (info.outlet.kind === "run") return ventReach(info.outlet.id, seen);
    return null;
  };
  for (const info of vents.values()) info.reachesStackId = ventReach(info.run.id, new Set());

  const network: DrainNetwork = { runs, fixtures, vents, groups, groupOf, stackLoad, stackToSewer, dishwasherSink };
  networks.set(ctx, network);
  return network;
}

export interface VentStatus {
  vented: boolean;
  via: "stack" | "vent" | null;
  /** Developed trap arm when the stack is the vent. */
  trapArmMm: number;
  limitMm: number;
  trapDiameterMm: number;
}

/** Whether a trap has air: its own vent pipe to a stack, or a short trap arm straight into one. */
export function ventStatusIn(ctx: PlumbingContext, fixtureId: string, trapArmLimit: (d: number) => number): VentStatus {
  const net = analyzeDrain(ctx);
  const info = net.fixtures.get(fixtureId);
  const fixture = lookupOf(ctx).fixtures.get(fixtureId);
  const trapDiameterMm =
    info && info.runIds[0] ? (net.runs.get(info.runIds[0])?.run.diameterMm ?? 38) : fixture ? drainDiameterForFixture(fixture.fixtureType) : 38;
  const limitMm = trapArmLimit(trapDiameterMm);
  const trapArmMm = info?.developedMm ?? Infinity;
  const trapRun = info?.path[0];
  for (const vent of net.vents.values()) {
    if (!vent.reachesStackId) continue;
    const src = vent.source;
    const atTrap = src.kind === "fixture" && src.id === fixtureId;
    // A vent rising off this trap's own drain, within the trap arm.
    const onArm = src.kind === "run" && src.id === trapRun && src.alongMm <= limitMm;
    // A vent running straight over the trap takes it with a riser, no plan length of its own.
    const over =
      fixture && vent.run.levelId === fixture.levelId &&
      (projectOnPolyline(fixture.position, vent.points)?.distanceMm ?? Infinity) <= JOIN_MM;
    if (atTrap || onArm || over) return { vented: true, via: "vent", trapArmMm, limitMm, trapDiameterMm };
  }
  if (info?.reaches?.kind === "stack" && trapArmMm <= limitMm) {
    return { vented: true, via: "stack", trapArmMm, limitMm, trapDiameterMm };
  }
  return { vented: false, via: null, trapArmMm, limitMm, trapDiameterMm };
}

// ---------------------------------------------------------------------------
// Water

export type WaterSource =
  | { kind: "service"; id: string }
  | { kind: "heater"; id: string }
  | { kind: "run"; id: string; alongMm: number; riser: boolean }
  | { kind: "none" };

/** The first line in a chain: where its water claims to come from. */
export function supplyRoot(net: SupplyNetwork, info: SupplyRunInfo): SupplyRunInfo {
  const seen = new Set<string>();
  let current = info;
  while (current.source.kind === "run" && !seen.has(current.run.id)) {
    seen.add(current.run.id);
    const parent = net.runs.get(current.source.id);
    if (!parent) break;
    current = parent;
  }
  return current;
}

export interface SupplyRunInfo {
  run: RunFact;
  points: Point2[];
  lengthMm: number;
  reversed: boolean;
  source: WaterSource;
  /** Traces back to the street main (cold) or a fed water heater (hot). */
  sourced: boolean;
  /** Developed length from the source to this pipe's first point. */
  lengthToStartMm: number;
  /** Supply fixture units flowing through this pipe. */
  sfu: number;
  fixtureIds: string[];
}

export interface WaterFeed {
  runId: string;
  sourced: boolean;
  /** Developed pipe length from source to the fixture. */
  lengthMm: number;
}

export interface SupplyNetwork {
  runs: Map<string, SupplyRunInfo>;
  /** Fixture id → the line feeding it, per side. */
  hot: Map<string, WaterFeed>;
  cold: Map<string, WaterFeed>;
  /** Water heater id → the cold line that fills it, when there is one. */
  heaterFeed: Map<string, { runId: string; sourced: boolean }>;
}

const supplyNetworks = new WeakMap<PlumbingContext, SupplyNetwork>();

/** Supply units a fixture draws on one side (hot or cold). */
function sideSfu(f: FixtureFact, side: "hot" | "cold"): number {
  const spec = specFor(f.fixtureType);
  const hot = f.hot && spec.hot;
  // A floor drain's trap primer always wants cold water, whatever older houses recorded.
  const cold = spec.cold && (f.cold || f.fixtureType === "floor-drain");
  if (side === "hot" && !hot) return 0;
  if (side === "cold" && !cold) return 0;
  return hot && cold ? f.sfu * 0.75 : f.sfu;
}

export function needsSide(f: FixtureFact, side: "hot" | "cold"): boolean {
  if (f.fixtureType === "water-heater" || specFor(f.fixtureType).utility) return false;
  return sideSfu(f, side) > 0 || (side === "cold" && f.fixtureType === "floor-drain");
}

function runTouches(info: { run: RunFact; points: Point2[] }, f: FixtureFact): boolean {
  if (info.run.levelId !== f.levelId) return false;
  if (info.run.toId === f.id) return true;
  return info.points.some((p) => distance(p, f.position) <= TOUCH_MM);
}

export function analyzeSupply(ctx: PlumbingContext): SupplyNetwork {
  const cached = supplyNetworks.get(ctx);
  if (cached) return cached;
  const index = levelIndex(ctx);
  const fixtures = ctx.fixtures;
  const heaters = fixtures.filter((f) => f.fixtureType === "water-heater");
  const services = fixtures.filter((f) => f.fixtureType === "water-service");
  const runs = new Map<string, SupplyRunInfo>();
  const hot = new Map<string, WaterFeed>();
  const cold = new Map<string, WaterFeed>();
  const heaterFeed = new Map<string, { runId: string; sourced: boolean }>();

  for (const runType of ["supply-cold", "supply-hot"] as const satisfies readonly RunType[]) {
    const list = ctx.runs.filter((el) => el.runType === runType && el.points.length >= 2);
    const isSource = (f: FixtureFact) =>
      f.fixtureType === "water-heater" || (runType === "supply-cold" && f.fixtureType === "water-service");
    const consumer = (f: FixtureFact) => !isSource(f);
    const oriented = orient(ctx, list, index, { fixture: () => true, stack: false, sewer: false }, false);
    for (const o of oriented.values()) {
      // Water flows away from the heater or main; a line drawn the other way is reversed.
      const startF = o.start.kind === "fixture" ? lookupOf(ctx).fixtures.get(o.start.id)! : null;
      const endF = o.end.kind === "fixture" ? lookupOf(ctx).fixtures.get(o.end.id)! : null;
      let points = o.points;
      let reversed = o.reversed;
      let start = o.start;
      if (endF && isSource(endF) && !(startF && isSource(startF)) && !(runType === "supply-cold" && endF.fixtureType === "water-heater")) {
        points = [...points].reverse();
        reversed = !reversed;
        start = o.end;
      } else if (startF && consumer(startF) && !(endF && consumer(endF))) {
        // A line drawn from a tap back toward nothing.
        points = [...points].reverse();
        reversed = !reversed;
        start = o.end;
      }
      let source: WaterSource = { kind: "none" };
      const startEl = start.kind === "fixture" ? lookupOf(ctx).fixtures.get(start.id)! : null;
      if (startEl?.fixtureType === "water-service" && runType === "supply-cold") source = { kind: "service", id: startEl.id };
      else if (startEl?.fixtureType === "water-heater") source = { kind: "heater", id: startEl.id };
      runs.set(o.run.id, {
        run: o.run,
        points,
        lengthMm: o.lengthMm,
        reversed,
        source,
        sourced: false,
        lengthToStartMm: 0,
        sfu: 0,
        fixtureIds: [],
      });
    }
    const typed = [...runs.values()].filter((info) => info.run.runType === runType);
    for (const info of typed) {
      if (info.source.kind !== "none") continue;
      const p = info.points[0]!;
      // Tee off another line on the storey…
      let best: { id: string; along: number; d: number } | null = null;
      for (const other of typed) {
        if (other === info || other.run.levelId !== info.run.levelId) continue;
        const hit = projectOnPolyline(p, other.points);
        if (!hit || hit.distanceMm > JOIN_MM || hit.alongMm < 1) continue;
        if (!best || hit.distanceMm < best.d) best = { id: other.run.id, along: hit.alongMm, d: hit.distanceMm };
      }
      if (best) {
        info.source = { kind: "run", id: best.id, alongMm: best.along, riser: false };
        continue;
      }
      // …or climb from the end of a line on another storey.
      const riser = typed.find(
        (other) =>
          other !== info &&
          other.run.levelId !== info.run.levelId &&
          distance(other.points[other.points.length - 1]!, p) <= RISER_JOIN_MM,
      );
      if (riser) info.source = { kind: "run", id: riser.run.id, alongMm: riser.lengthMm, riser: true };
    }
  }

  // Which heaters are filled from the main.
  const coldRuns = [...runs.values()].filter((info) => info.run.runType === "supply-cold");
  const heaterFillRun = new Map<string, SupplyRunInfo>();
  for (const heater of heaters) {
    const fill = coldRuns.find(
      (info) =>
        info.run.levelId === heater.levelId &&
        info.source.kind !== "heater" &&
        (info.run.toId === heater.id || distance(info.points[info.points.length - 1]!, heater.position) <= TOUCH_MM),
    );
    if (fill) heaterFillRun.set(heater.id, fill);
  }

  const sourcedMemo = new Map<string, boolean>();
  const lengthMemo = new Map<string, number>();
  const trace = (info: SupplyRunInfo, seen: Set<string>): { sourced: boolean; lengthMm: number } => {
    if (sourcedMemo.has(info.run.id)) return { sourced: sourcedMemo.get(info.run.id)!, lengthMm: lengthMemo.get(info.run.id)! };
    if (seen.has(info.run.id)) return { sourced: false, lengthMm: 0 };
    seen.add(info.run.id);
    let result = { sourced: false, lengthMm: 0 };
    const src = info.source;
    if (src.kind === "service") result = { sourced: true, lengthMm: 0 };
    else if (src.kind === "heater") {
      if (info.run.runType === "supply-hot") result = { sourced: true, lengthMm: 0 };
      else {
        // Cold taken off beside the heater comes from the heater's own feed.
        const fill = heaterFillRun.get(src.id);
        if (fill && fill !== info) {
          const up = trace(fill, seen);
          result = { sourced: up.sourced, lengthMm: up.lengthMm + fill.lengthMm };
        } else {
          result = { sourced: services.length === 0 && !fill, lengthMm: 0 };
        }
      }
    } else if (src.kind === "run") {
      const parent = runs.get(src.id);
      if (parent) {
        const up = trace(parent, seen);
        const climb = src.riser ? Math.abs((lookupOf(ctx).levels.get(info.run.levelId)?.elevationMm ?? 0) - (lookupOf(ctx).levels.get(parent.run.levelId)?.elevationMm ?? 0)) : 0;
        result = { sourced: up.sourced, lengthMm: up.lengthMm + src.alongMm + climb };
      }
    }
    sourcedMemo.set(info.run.id, result.sourced);
    lengthMemo.set(info.run.id, result.lengthMm);
    return result;
  };
  for (const info of runs.values()) {
    const t = trace(info, new Set());
    info.sourced = t.sourced;
    info.lengthToStartMm = t.lengthMm;
  }
  for (const heater of heaters) {
    const fill = heaterFillRun.get(heater.id);
    if (fill) heaterFeed.set(heater.id, { runId: fill.run.id, sourced: fill.sourced });
  }

  // Load builds up from each tap back to the source.
  const addUp = (info: SupplyRunInfo, sfu: number, fixtureId: string) => {
    const seen = new Set<string>();
    let current: SupplyRunInfo | undefined = info;
    while (current && !seen.has(current.run.id)) {
      seen.add(current.run.id);
      current.sfu += sfu;
      current.fixtureIds.push(fixtureId);
      const src: WaterSource = current.source;
      if (src.kind === "run") current = runs.get(src.id);
      else if (src.kind === "heater" && current.run.runType === "supply-cold") {
        const fill = heaterFillRun.get(src.id);
        current = fill && fill !== current ? fill : undefined;
      } else current = undefined;
    }
  };
  for (const f of fixtures) {
    for (const side of ["hot", "cold"] as const) {
      if (!needsSide(f, side)) continue;
      const runType = side === "hot" ? "supply-hot" : "supply-cold";
      const touching = [...runs.values()].filter((info) => info.run.runType === runType && runTouches(info, f));
      if (touching.length === 0) continue;
      const best = touching.find((info) => info.sourced) ?? touching[0]!;
      const hit = projectOnPolyline(f.position, best.points);
      const feed = { runId: best.run.id, sourced: best.sourced, lengthMm: best.lengthToStartMm + (hit?.alongMm ?? best.lengthMm) };
      (side === "hot" ? hot : cold).set(f.id, feed);
      addUp(best, sideSfu(f, side), f.id);
    }
  }
  // Every hot tap's demand is also cold water filling the heater.
  for (const heater of heaters) {
    const fill = heaterFillRun.get(heater.id);
    if (!fill) continue;
    let demand = 0;
    for (const [fixtureId, feed] of hot) {
      const info = runs.get(feed.runId);
      if (!info) continue;
      let root: SupplyRunInfo | undefined = info;
      const seen = new Set<string>();
      while (root && root.source.kind === "run" && !seen.has(root.run.id)) {
        seen.add(root.run.id);
        root = runs.get(root.source.id);
      }
      if (root?.source.kind === "heater" && root.source.id === heater.id) {
        const f = lookupOf(ctx).fixtures.get(fixtureId);
        if (f) demand += sideSfu(f, "hot");
      }
    }
    if (demand > 0) addUp(fill, demand, heater.id);
  }

  const network = { runs, hot, cold, heaterFeed };
  supplyNetworks.set(ctx, network);
  return network;
}
