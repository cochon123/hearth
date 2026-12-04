/**
 * How each cable, duct and pipe runs through the walls, floors and ceilings of the building: the one walk the trades share. Every run is laid against its storey's walls, spaces and structure
 * (outside the building, across a stair opening, through an outside wall, over an unheated room) and what breaks its trade's rules is the product. The engine owns the walk (`inspectServiceRunIn`);
 * this gives it the building's facts. Only the runs with something to say are kept.
 */
import type { Doc } from "@hearth/model";
import { ServiceSpace, cavityNeighboursIn, inspectServiceRunIn, routeServiceIn, routeServiceThroughIn, tradeContextIn, type CavityLevel, type CavityRunFact, type PlaceRef, type RouteFlagKind, type RouteScene, type ServiceTrade, type SpaceMember } from "@hearth/engine/services";
import { houseClimate } from "@hearth/engine/hvac";
import { wholeWallPlan } from "./plan";
import type { Product, Pt, ResolvedBuilding } from "../types";

export interface RunFlag {
  kind: RouteFlagKind;
  severity: "error" | "warning";
  /** How much of the run it covers, tenths of a millimetre. */
  length: number;
  /** The rooms, walls and beams the stretch passes through, by id (what they are called is the reader's: a rename does not make a run's walk out of date). */
  places: PlaceRef[];
  at: Pt;
}
export interface RunFact extends Product {
  /** The line or pipe, by its own id. */
  run: string;
  kind: "line" | "pipe";
  system: string;
  trade: ServiceTrade;
  storey: string;
  /** How deep it is in the framing (a duct's section height, a pipe's diameter), tenths of a millimetre; zero for a cable. */
  depth: number;
  flags: RunFlag[];
  /** The kinds of its findings that laying the run out again (as the editor's reroute does) would clear; empty where no lawful path exists. */
  clears: RouteFlagKind[];
  /** The path the run was laid out on again, where that clears something: what the editor's reroute applies, so the fix offered is the very path the product judged. Tenths of a millimetre. */
  relaid: Pt[] | null;
}
export interface RoutesProduct extends Product {
  method: "engine-routes-v1";
  runs: RunFact[];
}
export const emptyRoutes = (): RoutesProduct => ({ id: "routes/building", key: "routes/building", source: [], method: "engine-routes-v1", runs: [] });
const mm = (p: Pt): { x: number; y: number } => ({ x: p.x / 10, y: p.y / 10 });
const tenth = (n: number): number => Math.round(n * 10);
const byId = (a: { id: string }, c: { id: string }): number => (a.id < c.id ? -1 : a.id > c.id ? 1 : 0);

/** The depth a duct takes in the ceiling: its section's height, or its diameter if round. */
export function ductDepth(l: { width: number; height: number }): number {
  return l.height > 0 ? l.height / 10 : l.width / 10;
}
export function ductWidth(l: { width: number }): number {
  return l.width / 10;
}
/** The trade a pipe's system belongs to. */
export function pipeTrade(system: string): ServiceTrade {
  return system === "drain" ? "drain" : system === "vent" ? "vent" : "water";
}

/**
 * The space of each storey as a run is laid against: its walls (whole), its spaces, and the beams and posts of the storey (the ceiling) and of the one below (the floor). `keepRoom` leaves out the
 * spaces a reader does not want to count (the tests ask what the walk says without the faces the old drawing never had).
 */
export function buildingSpaces(b: ResolvedBuilding, doc: Doc, keepRoom: (id: string) => boolean = () => true): (storey: string) => ServiceSpace {
  const plan = wholeWallPlan(b, doc);
  const levels = [...plan.levels].sort((x, y) => x.order - y.order);
  const member = (id: string, post: boolean, a: Pt, c: Pt, width: number): SpaceMember => ({ id, post, a: mm(a), b: mm(c), widthMm: width / 10 });
  const spaces = new Map<string, ServiceSpace>();
  return (storey) => {
    let space = spaces.get(storey);
    if (!space) {
      const index = levels.findIndex((l) => l.id === storey);
      const below = index > 0 ? levels[index - 1]!.id : undefined;
      const on = (id: string | undefined): SpaceMember[] => id === undefined ? [] : [
        ...b.posts.filter((p) => p.storey === id).map((p) => member(p.post, true, p.at, p.at, p.size)),
        ...b.beams.filter((x) => x.storey === id).map((x) => member(x.beam, false, x.a, x.b, x.width)),
      ];
      // The floor openings come from the compiled floor plates: a stair that is not built cuts nothing, whatever the space it stood in is for.
      const holes = (id: string | undefined): Pt[][] => id === undefined ? [] : b.floors.filter((f) => f.storey === id).flatMap((f) => f.openings.map((o) => o.ring.map(mm)));
      const above = index >= 0 && index < levels.length - 1 ? levels[index + 1]!.id : undefined;
      space = new ServiceSpace({ levelId: storey, walls: plan.wallsOn(storey), rooms: plan.roomsOn(storey).filter((r) => keepRoom(r.id)), ceilingStructure: on(storey), floorStructure: on(below), openings: { ceiling: holes(above), floor: holes(storey) }, hasLevelAbove: above !== undefined, hasLevelBelow: index > 0 });
      spaces.set(storey, space);
    }
    return space;
  };
}

export function resolveRoutes(b: ResolvedBuilding, doc: Doc): RoutesProduct {
  const out = emptyRoutes();
  const climate = houseClimate({ climate: b.house.climate } as Parameters<typeof houseClimate>[0]);
  const spaceOf = buildingSpaces(b, doc);
  const placementOf = new Map(b.placement.placements.map((p) => [p.fitting, p]));
  // A cable is judged feeding the devices of its circuit on its storey.
  const devicePoints = new Map<string, { x: number; y: number }[]>();
  for (const f of b.fittings) {
    if (f.system !== "electrical" || f.kind === "panel") continue;
    const key = `${f.storey}|${f.circuit ?? ""}`;
    (devicePoints.get(key) ?? devicePoints.set(key, []).get(key)!).push(mm(placementOf.get(f.fitting)?.at ?? f.at));
  }
  // What a run is laid out against again when it is rerouted: the ducts and pipes already in the framing, and the storeys' heights.
  const storeys = [...b.storeys].sort((x, y) => x.floor - y.floor || (x.id < y.id ? -1 : 1));
  const cavityLevels: CavityLevel[] = storeys.map((s) => ({ id: s.id, heightMm: (s.top - s.floor) / 10 }));
  const cavityRuns: CavityRunFact[] = [
    ...b.lines.filter((l) => l.system === "hvac").map((l): CavityRunFact => ({ id: l.line, family: "duct", levelId: l.storey, points: l.path.map(mm), halfWidthMm: l.width / 20 })),
    ...b.pipes.map((p): CavityRunFact => ({ id: p.pipe, family: "pipe", levelId: p.storey, points: p.path.map(mm), halfWidthMm: p.diameter / 20, elevationMm: (p.elevation ?? 0) / 10 })),
  ];
  const sceneOf = (storey: string, trade: ServiceTrade): RouteScene => ({ space: spaceOf(storey), climate, neighbours: cavityNeighboursIn(cavityRuns, cavityLevels, storey, trade) });
  const devicesOn = (storey: string, circuit: string | null) => b.fittings.filter((f) => f.system === "electrical" && f.kind !== "panel" && f.storey === storey && (!circuit || f.circuit === circuit)).map((f) => mm(placementOf.get(f.fitting)?.at ?? f.at));
  const fixtureAt = new Map(b.fixtures.map((f) => [f.fixture, f]));
  const stackAt = new Map(b.stacks.map((s) => [s.stack, s]));
  type Point = { x: number; y: number };
  const walk = (id: string, kind: "line" | "pipe", system: string, trade: ServiceTrade, storey: string, path: Pt[], depthMm: number, widthMm: number | undefined, terminals: Point[] | undefined, reroute: (scene: RouteScene) => Point[] | null) => {
    const space = spaceOf(storey);
    const opts = { depthMm, widthMm, terminals };
    const flags = inspectServiceRunIn(space, tradeContextIn(climate, space, trade, depthMm), trade, path.map(mm), opts);
    if (!flags.length) return;
    const rerouted = reroute(sceneOf(storey, trade));
    const left = rerouted ? new Set(inspectServiceRunIn(space, tradeContextIn(climate, space, trade, depthMm), trade, rerouted, opts).map((f) => f.kind)) : null;
    const clears = left ? [...new Set(flags.map((f) => f.kind))].filter((k) => !left.has(k)).sort() : [];
    const relaid = rerouted && clears.length > 0 ? rerouted.map((q) => ({ x: tenth(q.x), y: tenth(q.y) })) : null;
    out.runs.push({
      id: `routes/${kind}/${id}`, key: out.key, source: [`${kind === "line" ? "lines" : "pipes"}/${id}`], run: id, kind, system, trade, storey, depth: tenth(depthMm),
      flags: flags.map((f) => ({ kind: f.kind, severity: f.severity === "error" ? "error" : "warning", length: tenth(f.lengthMm), places: f.places, at: { x: tenth(f.at.x), y: tenth(f.at.y) } })),
      clears,
      relaid,
    });
  };
  out.source = [...new Set([...b.lines, ...b.pipes].flatMap((p) => p.source))].sort();
  for (const l of b.lines) {
    const points = l.path.map(mm);
    if (l.system === "electrical") {
      // a cable laid again still visits every device it was drawn through, in the same order
      const reroute = (scene: RouteScene) => {
        if (points.length < 2) return null;
        const devices = devicesOn(l.storey, l.circuit);
        const inner = points.slice(1, -1).filter((p) => devices.some((d) => Math.hypot(d.x - p.x, d.y - p.y) <= 30));
        return routeServiceThroughIn(scene, "power", [points[0]!, ...inner, points[points.length - 1]!]);
      };
      walk(l.line, "line", "electrical", "power", l.storey, l.path, 0, undefined, devicePoints.get(`${l.storey}|${l.circuit ?? ""}`), reroute);
    } else {
      const depth = ductDepth(l), width = ductWidth(l);
      walk(l.line, "line", "hvac", "duct", l.storey, l.path, depth, width, undefined, (scene) => points.length < 2 ? null : routeServiceIn(scene, "duct", points[0]!, points[points.length - 1]!, { depthMm: depth, widthMm: width, ignoreIds: [l.line] }));
    }
  }
  for (const p of b.pipes) {
    const points = p.path.map(mm);
    // a pipe is laid again between where it meets its fixture or stack on this storey, else where it was drawn to
    const endAt = (end: (typeof p)["from"], drawn: Point): Point => {
      if (end.kind === "port") { const f = fixtureAt.get(end.fixture); if (f && f.storey === p.storey) return mm(f.at); }
      if (end.kind === "stack") { const s = stackAt.get(end.stack); if (s && s.storeys.includes(p.storey)) return mm(s.at); }
      return drawn;
    };
    const depth = p.diameter / 10, trade = pipeTrade(p.system);
    walk(p.pipe, "pipe", p.system, trade, p.storey, p.path, depth, undefined, undefined, (scene) => points.length < 2 ? null : routeServiceIn(scene, trade, endAt(p.from, points[0]!), endAt(p.to, points[points.length - 1]!), { depthMm: depth, ignoreIds: [p.pipe] }));
  }
  out.runs.sort(byId);
  return out;
}
