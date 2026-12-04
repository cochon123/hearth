/**
 * The electrical analyses on plain facts: where a receptacle is missing along a room's walls, and which cables run back to their panel. The same algorithms run on a house's elements (the editor's
 * commands and tools, through `geometry.ts`, `spacing.ts` and `wiring.ts`) and on the compiled building (`@hearth/compiler`'s electrical product), so there is one definition of each.
 */
import { distance, type Point2 } from "@/core/geometry/points";
import { distanceToPolygonBoundary, pointInPolygon } from "@/core/geometry/polygons";
import { distanceToSegment, pointAlongSegment, projectPointOnSegment, rangesOverlap } from "@/core/geometry/segments";
import { wallRunsMinusOpenings } from "@/core/geometry/walls";
import { levelsBetweenIn, type PlanFacts, type PlanRoom, type PlanWall } from "@/systems/services/plan";
import { MIN_WALL_SPACE_MM, RECEPTACLE_MAX_FROM_POINT_MM, RECEPTACLE_TYPES } from "./catalog";

// ---------------------------------------------------------------------------
// Where a room's walls are

export interface RoomEdge {
  a: Point2;
  b: Point2;
  length: number;
  wall: PlanWall | null;
}

const wallLength = (w: { a: Point2; b: Point2 }): number => Math.hypot(w.b.x - w.a.x, w.b.y - w.a.y);

export function roomEdgesIn(plan: PlanFacts, room: PlanRoom): RoomEdge[] {
  const walls = plan.wallsOn(room.levelId);
  const poly = room.polygon;
  const edges: RoomEdge[] = [];
  for (let i = 0;i < poly.length;i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const length = distance(a, b);
    if (length < 40) continue;
    const edgeDir = { x: (b.x - a.x) / length, y: (b.y - a.y) / length };
    const spans = walls.flatMap((wall) => {
      const wlen = wallLength(wall);
      if (wlen < 40) return [];
      const parallel = Math.abs((edgeDir.x * (wall.b.x - wall.a.x)) / wlen + (edgeDir.y * (wall.b.y - wall.a.y)) / wlen);
      if (parallel < 0.99) return [];
      const first = projectPointOnSegment(wall.a, a, b), last = projectPointOnSegment(wall.b, a, b);
      // Distance to the infinite edge, so a short wall cannot host the whole room edge.
      const gap = Math.abs((wall.a.x - a.x) * -edgeDir.y + (wall.a.y - a.y) * edgeDir.x);
      if (gap > wall.thicknessMm / 2 + 80) return [];
      const lo = Math.max(0, Math.min(first.offsetMm, last.offsetMm));
      const hi = Math.min(length, Math.max(first.offsetMm, last.offsetMm));
      return hi - lo > 1 ? [{ wall, lo, hi, gap }] : [];
    });
    const cuts = [...new Set([0, length, ...spans.flatMap((span) => [span.lo, span.hi])])].sort((x, y) => x - y);
    for (let j = 1;j < cuts.length;j++) {
      const lo = cuts[j - 1]!, hi = cuts[j]!, mid = (lo + hi) / 2;
      const host = spans.filter((span) => mid >= span.lo && mid <= span.hi).sort((x, y) => x.gap - y.gap)[0];
      if (hi - lo < 40) continue;
      edges.push({ a: pointAlongSegment(a, b, lo), b: pointAlongSegment(a, b, hi), length: hi - lo, wall: host?.wall ?? null });
    }
  }
  return edges;
}

/** Doorway ranges along an edge, in edge-local millimetres, so they can be skipped. */
export function doorRangesOnEdgeIn(plan: PlanFacts, edge: RoomEdge): { offsetMm: number; widthMm: number }[] {
  const wall = edge.wall;
  if (!wall) return [];
  const e0 = projectPointOnSegment(edge.a, wall.a, wall.b).offsetMm;
  const e1 = projectPointOnSegment(edge.b, wall.a, wall.b).offsetMm;
  const lo = Math.min(e0, e1);
  const hi = Math.max(e0, e1);
  const ranges: { offsetMm: number; widthMm: number }[] = [];
  for (const el of plan.openingsOn(wall.id)) {
    if (el.kind !== "door") continue;
    const d0 = el.offsetMm;
    const d1 = el.offsetMm + el.widthMm;
    if (!rangesOverlap(lo, hi, d0, d1)) continue;
    const startWall = Math.max(lo, Math.min(d0, d1));
    const endWall = Math.min(hi, Math.max(d0, d1));
    const startEdge = Math.abs(e1 - e0) < 1 ? 0 : ((startWall - e0) / (e1 - e0)) * edge.length;
    const endEdge = Math.abs(e1 - e0) < 1 ? edge.length : ((endWall - e0) / (e1 - e0)) * edge.length;
    const x = Math.min(startEdge, endEdge);
    const y = Math.max(startEdge, endEdge);
    if (y - x > 20) ranges.push({ offsetMm: x, widthMm: y - x });
  }
  return ranges;
}

// ---------------------------------------------------------------------------
// Receptacle spacing

/** NEC 210.52(A)(2): doorways and similar openings this wide break the wall line. */
const DOOR_BREAKS_WALL_MM = 900;
/** How close a receptacle must sit to a room-edge to count on that segment. */
const EDGE_HOST_MM = 450;

export interface ReceptacleSpacingGap {
  roomId: string;
  levelId: string;
  /** Along-edge millimetres of the uncovered span. */
  startMm: number;
  endMm: number;
  /** Midpoint of the uncovered span, on the room edge. */
  position: Point2;
  wallId?: string;
  offsetMm?: number;
}

/** What spacing needs of a device: its kind, its storey, the room it names (if it names one), where it is stored and where it stands on its wall. */
export interface SpacingDevice {
  deviceType: string;
  levelId: string;
  roomId?: string | null;
  position: Point2;
  worldPosition: Point2;
}

export function breakingOpeningsOnEdgeIn(plan: PlanFacts, edge: RoomEdge): { offsetMm: number; widthMm: number }[] {
  const doors = doorRangesOnEdgeIn(plan, edge).filter((o) => o.widthMm >= DOOR_BREAKS_WALL_MM - 0.5);
  if (!edge.wall) return doors;
  const start = projectPointOnSegment(edge.a, edge.wall.a, edge.wall.b).offsetMm;
  const end = projectPointOnSegment(edge.b, edge.wall.a, edge.wall.b).offsetMm;
  const windows = plan.openingsOn(edge.wall.id).filter((o) => o.kind === "window" && o.sillHeightMm < 500).map((w) => {
    const x = ((w.offsetMm - start) * edge.length) / (end - start), y = ((w.offsetMm + w.widthMm - start) * edge.length) / (end - start);
    return { offsetMm: Math.min(x, y), widthMm: Math.abs(y - x) };
  });
  return [...doors, ...windows];
}

function uncoveredSpans(runStart: number, runEnd: number, offsets: readonly number[], coverMm: number): { start: number; end: number }[] {
  const covers = offsets.map((o) => ({ start: o - coverMm, end: o + coverMm })).sort((a, b) => a.start - b.start);
  const gaps: { start: number; end: number }[] = [];
  let cursor = runStart;
  for (const cover of covers) {
    const start = Math.max(cover.start, runStart);
    const end = Math.min(cover.end, runEnd);
    if (end <= start + 0.5) continue;
    if (start > cursor + 0.5) gaps.push({ start: cursor, end: start });
    cursor = Math.max(cursor, end);
  }
  if (cursor < runEnd - 0.5) gaps.push({ start: cursor, end: runEnd });
  return gaps;
}

export function receptacleServesRoomIn(device: { position: Point2; levelId: string; roomId?: string | null }, room: PlanRoom): boolean {
  if (device.levelId !== room.levelId) return false;
  if (device.roomId !== undefined) return device.roomId === room.id;
  if (pointInPolygon(device.position, room.polygon)) return true;
  return distanceToPolygonBoundary(device.position, room.polygon) <= 80;
}

function receptacleOffsetsOnEdge(room: PlanRoom, edge: RoomEdge, devices: readonly SpacingDevice[]): number[] {
  const offsets: number[] = [];
  for (const device of devices) {
    if (!RECEPTACLE_TYPES.has(device.deviceType as never)) continue;
    if (!receptacleServesRoomIn(device, room)) continue;
    const fromStored = projectPointOnSegment(device.position, edge.a, edge.b);
    if (fromStored.distanceMm <= EDGE_HOST_MM) {
      offsets.push(fromStored.offsetMm);
      continue;
    }
    const fromWall = projectPointOnSegment(device.worldPosition, edge.a, edge.b);
    if (fromWall.distanceMm <= EDGE_HOST_MM) offsets.push(fromWall.offsetMm);
  }
  return offsets;
}

/**
 * Uncovered wall spans in a room under NEC 210.52(A): each room-edge segment is measured independently; door openings ≥ 900 mm break the wall line; any usable run ≥ 600 mm must have a
 * receptacle within 1.8 m of every point along that run.
 */
export function receptacleSpacingGapsIn(plan: PlanFacts, room: PlanRoom, devices: readonly SpacingDevice[], edges: readonly RoomEdge[] = roomEdgesIn(plan, room)): ReceptacleSpacingGap[] {
  const gaps: ReceptacleSpacingGap[] = [];
  for (const edge of edges) {
    if (!edge.wall) continue;
    const openings = breakingOpeningsOnEdgeIn(plan, edge);
    const runs = wallRunsMinusOpenings(edge.length, openings);
    const offsets = receptacleOffsetsOnEdge(room, edge, devices);
    for (const run of runs) {
      if (run.end - run.start < MIN_WALL_SPACE_MM) continue;
      // a doorway breaks the wall line: a receptacle on the far side of it serves nothing of this run (one past the end of the wall, in a corner, still does)
      const lower = run.start > 0.5 ? run.start - 0.5 : Number.NEGATIVE_INFINITY, upper = run.end < edge.length - 0.5 ? run.end + 0.5 : Number.POSITIVE_INFINITY;
      const here = offsets.filter((o) => o >= lower && o <= upper);
      for (const span of uncoveredSpans(run.start, run.end, here, RECEPTACLE_MAX_FROM_POINT_MM)) {
        const mid = (span.start + span.end) / 2;
        const position = pointAlongSegment(edge.a, edge.b, mid);
        const along = Math.max(0, Math.min(wallLength(edge.wall), projectPointOnSegment(position, edge.wall.a, edge.wall.b).offsetMm));
        gaps.push({ roomId: room.id, levelId: room.levelId, startMm: span.start, endMm: span.end, position, wallId: edge.wall.id, offsetMm: along });
      }
    }
  }
  return gaps;
}

// ---------------------------------------------------------------------------
// Cables

export const WIRE_TOUCH_MM = 30;
/** Keep a riser clear of wall ends and door or window jambs. */
const JAMB_CLEAR_MM = 150;

export interface WireFact {
  id: string;
  levelId: string;
  points: readonly Point2[];
  /** Explicit fitting ends, where the network records them. */
  fittingEnds?: readonly string[];
}

/** The stored route, not a renderer-generated connection. */
export function wireTouchesIn(wire: { points: readonly Point2[] }, point: Point2): boolean {
  return wire.points.slice(1).some((b, i) => projectPointOnSegment(point, wire.points[i]!, b).distanceMm <= WIRE_TOUCH_MM);
}

/**
 * Whether power can climb between two storeys at a point: inside a wall that stands on every storey it passes, clear of the doors and windows in it and of the wall's ends. (Power may run in
 * any wall, inside or outside, so the trade's rules add nothing here.)
 */
export function powerRiserAt(plan: PlanFacts, levelIds: readonly string[], p: Point2): boolean {
  if (levelIds.length === 0) return false;
  const lawful = levelIds.every((levelId) => {
    const band = plan.wallsOn(levelId).filter((w) => wallLength(w) > 1)
      .map((wall) => ({ wall, d: distanceToSegment(p, wall.a, wall.b) }))
      .filter(({ wall, d }) => d <= wall.thicknessMm / 2 + 0.5)
      .sort((x, y) => x.d - y.d)[0];
    if (!band) return false;
    const along = projectPointOnSegment(p, band.wall.a, band.wall.b).offsetMm;
    return !plan.openingsOn(band.wall.id).some((o) => along > o.offsetMm - JAMB_CLEAR_MM && along < o.offsetMm + o.widthMm + JAMB_CLEAR_MM);
  });
  if (!lawful) return false;
  // the point itself must be a place a riser can stand: on a wall long enough, clear of its ends
  return levelIds.some((levelId) => plan.wallsOn(levelId).some((wall) => {
    const length = wallLength(wall);
    if (length < JAMB_CLEAR_MM * 2) return false;
    const along = projectPointOnSegment(p, wall.a, wall.b).offsetMm;
    const offset = Math.min(length - JAMB_CLEAR_MM, Math.max(JAMB_CLEAR_MM, along));
    const t = offset / length;
    return distance({ x: wall.a.x + (wall.b.x - wall.a.x) * t, y: wall.a.y + (wall.b.y - wall.a.y) * t }, p) <= 1;
  }));
}

/** Vertical links must meet at recorded ends and have a supported riser. */
export function wireRiserIn(plan: PlanFacts, a: WireFact, b: WireFact): Point2 | undefined {
  if (a.levelId === b.levelId) return undefined;
  for (const first of [a.points[0], a.points.at(-1)]) {
    if (!first || ![b.points[0], b.points.at(-1)].some((last) => last && distance(first, last) <= 1)) continue;
    if (powerRiserAt(plan, levelsBetweenIn(plan, a.levelId, b.levelId), first)) return first;
  }
  return undefined;
}

/** The cables of a circuit that run, touching end to end, back to its panel. */
export function connectedWireIds(plan: PlanFacts, panel: { id?: string; levelId: string; position: Point2 } | null, wires: readonly WireFact[]): Set<string> {
  const connected = new Set<string>();
  if (!panel) return connected;
  for (const wire of wires) {
    if (wire.levelId === panel.levelId && wireTouchesIn(wire, panel.position)) connected.add(wire.id);
    // A cable on another floor can start at its panel's port below it. Its explicit fitting end and matching plan endpoint record the vertical feed; wall support must hold through every intervening floor.
    if (wire.levelId !== panel.levelId && panel.id && wire.fittingEnds?.includes(panel.id)
      && [wire.points[0], wire.points.at(-1)].some(p => p && distance(p, panel.position) <= 1)
      && powerRiserAt(plan, levelsBetweenIn(plan, panel.levelId, wire.levelId), panel.position)) connected.add(wire.id);
  }
  let changed = true;
  while (changed) {
    changed = false;
    for (const wire of wires) {
      if (connected.has(wire.id)) continue;
      if (wires.some((other) => connected.has(other.id) && (wire.levelId === other.levelId
        ? wire.points.some((point) => wireTouchesIn(other, point)) || other.points.some((point) => wireTouchesIn(wire, point))
        : !!wireRiserIn(plan, wire, other)))) {
        connected.add(wire.id);
        changed = true;
      }
    }
  }
  return connected;
}
