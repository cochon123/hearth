import type { Point2 } from "@/core/geometry/points";
import { distance } from "@/core/geometry/points";
import { pointInPolygon, polygonBounds } from "@/core/geometry/polygons";
import { distanceToSegment } from "@/core/geometry/segments";
import type {
  BeamElement,
  DoorElement,
  PostElement,
  RoofElement,
  RoomElement,
  WallElement,
  WindowElement,
} from "@/core/model/elements";
import { isBeam, isDoor, isPost, isRoof, isRoom, isWall, isWindow } from "@/core/model/guards";
import type { HouseModel, Level } from "@/core/model/types";
import {
  MAX_JOIST_SPAN_MM,
  MAX_OPENING_EDGE_MM,
  MAX_ROOF_OVERHANG_MM,
  maxRoofSpanMm,
} from "./sizing";

/**
 * What structure the architecture alone demands.
 *
 * Nothing here reads whether the AI chose to draw a beam or mark a wall: it
 * derives, from the walls, rooms, levels and roof, which walls must carry
 * load, how far the floor and roof span between supports, whether a roof or
 * stairwell edge floats, and whether an outside wall is mostly glass. The
 * validators and the foundation are built on it. Concept-stage rules of
 * thumb (see `sizing.ts`), not an engineer's calculation. Millimetres.
 */

/** A load above counts as sitting on a wall when its line is this close. */
const STACK_TOLERANCE_MM = 150;
/** A wall must sit under at least this much of a wall above to count as stacked. */
const STACK_MIN_OVERLAP_MM = 600;
/** Strips across a room or roof are about this far apart. */
const STRIP_SPACING_MM = 250;
/** A support gap only counts when this much of it lies over the region. */
const MIN_GAP_OVERLAP_MM = 300;
/** Walls tested as span supports are at least this long. */
const MIN_SPAN_WALL_MM = 1000;
/** At most this many walls are promoted to bearing to shorten spans on a level. */
const MAX_SPAN_WALLS_PER_LEVEL = 12;
/** Edge sampling step for roof and stairwell edges. */
const EDGE_SAMPLE_MM = 200;
/** A run of roof edge this long with nothing under it counts as unsupported. */
const ROOF_EDGE_UNSUPPORTED_MM = 1500;

// --- Lateral bracing rules (see `lateralBracing`) ---
/** Each outside wall line needs at least this share of its length solid (no door or window). */
export const MIN_SOLID_FRACTION = 0.25;
/** A solid stretch narrower than this braces nothing. */
export const MIN_BRACE_PANEL_MM = 900;
/** The bracing panel must start within this distance of each end of a wall line. */
export const BRACE_CORNER_ZONE_MM = 1500;
/** Wall lines shorter than this are corners and returns, not checked alone. */
const MIN_BRACED_LINE_MM = 2400;
/** Wall lines shorter than this only need the solid share, not both corner panels. */
const MIN_CORNER_PANEL_LINE_MM = 3600;

// ---------------------------------------------------------------------------
// Model indexing
// ---------------------------------------------------------------------------

/** Plain measured facts shared by the house adapter and the building compiler. Millimetres. */
export type StructureWall = Pick<WallElement, "id" | "levelId" | "a" | "b" | "thicknessMm" | "wallRole" | "isLoadBearing"> & {
  /** Measured contact with the floor/roof support plane. A lower wall can still carry a beam. Legacy facts omit this. */
  reachesPlane?: boolean;
};
export type StructureRoom = Pick<RoomElement, "id" | "levelId" | "name" | "polygon" | "roomType">;
export type StructureBeam = Pick<BeamElement, "id" | "levelId" | "a" | "b" | "widthMm">;
export type StructurePost = Pick<PostElement, "id" | "levelId" | "position" | "sizeMm">;
export type StructureRoof = Pick<RoofElement, "id" | "levelId" | "name" | "polygon" | "roofType"> & { holes?: Point2[][] };
export type StructureOpening = Pick<DoorElement, "id" | "wallId" | "offsetMm" | "widthMm">;
export interface StructureContext {
  levels: Level[];
  walls: Map<string, StructureWall[]>;
  rooms: Map<string, StructureRoom[]>;
  beams: Map<string, StructureBeam[]>;
  posts: Map<string, StructurePost[]>;
  roofs: Map<string, StructureRoof[]>;
  /** Roof domains for member spans, separate from physical eaves checked by roofEdgeSupport. Legacy facts use roofs for both. */
  roofSpanAreas?: Map<string, StructureRoof[]>;
  openings: Map<string, StructureOpening[]>;
  /** When supplied, use actual floor plates and holes rather than inferring a floor from rooms. */
  floors?: Map<string, { polygon: Point2[]; holes: Point2[][] }[]>;
  floorOpenings?: Map<string, { id: string; name?: string; polygon: Point2[] }[]>;
  /** Split graph segments that form one continuous structural wall. */
  wallGroups?: Map<string, string[]>;
  /** Posts that stand on a storey they do not belong to: one that starts below it and reaches over its whole height holds up what is above it (a post through two storeys). */
  passingPosts?: Map<string, StructurePost[]>;
}

/** The existing house caller retains its full elements; algorithms only need StructureContext. */
export interface FramingContext extends StructureContext {
  model: HouseModel;
  walls: Map<string, WallElement[]>;
  rooms: Map<string, RoomElement[]>;
  beams: Map<string, BeamElement[]>;
  posts: Map<string, PostElement[]>;
  roofs: Map<string, RoofElement[]>;
  openings: Map<string, (DoorElement | WindowElement)[]>;
}

function push<T>(map: Map<string, T[]>, key: string, value: T): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}

function buildFramingContext(model: HouseModel): FramingContext {
  const ctx: FramingContext = {
    model,
    levels: [...model.levels].sort((a, b) => a.elevationMm - b.elevationMm),
    walls: new Map(),
    rooms: new Map(),
    beams: new Map(),
    posts: new Map(),
    roofs: new Map(),
    openings: new Map(),
  };
  for (const el of Object.values(model.elements)) {
    if (isWall(el)) push(ctx.walls, el.levelId, el);
    else if (isRoom(el)) push(ctx.rooms, el.levelId, el);
    else if (isBeam(el)) push(ctx.beams, el.levelId, el);
    else if (isPost(el)) push(ctx.posts, el.levelId, el);
    else if (isRoof(el)) push(ctx.roofs, el.levelId, el);
    else if (isDoor(el) || isWindow(el)) push(ctx.openings, el.wallId, el);
  }
  return ctx;
}

function levelIndex(ctx: StructureContext, levelId: string): number {
  return ctx.levels.findIndex((l) => l.id === levelId);
}

function levelHasContent(ctx: StructureContext, levelId: string): boolean {
  return (
    (ctx.walls.get(levelId)?.length ?? 0) > 0 ||
    (ctx.rooms.get(levelId)?.length ?? 0) > 0 ||
    (ctx.roofs.get(levelId)?.length ?? 0) > 0
  );
}

/** The next level up that has anything drawn on it, or undefined. */
function levelAbove(ctx: StructureContext, levelId: string): Level | undefined {
  const i = levelIndex(ctx, levelId);
  if (i < 0) return undefined;
  const next = ctx.levels[i + 1];
  return next && levelHasContent(ctx, next.id) ? next : undefined;
}

/** True when a level above this one has walls, rooms or a roof: this level carries a floor. */
export function levelCarriesFloor(model: HouseModel, levelId: string): boolean {
  return levelAbove(buildFramingContext(model), levelId) !== undefined;
}

/** Floors above this level, not counting the roof: 0 for the top storey. */
export function storeysAbove(model: HouseModel, levelId: string): number {
  return storeysAboveCtx(buildFramingContext(model), levelId);
}

export function storeysAboveCtx(ctx: StructureContext, levelId: string): number {
  const i = levelIndex(ctx, levelId);
  if (i < 0) return 0;
  return ctx.levels.slice(i + 1).filter((l) => levelHasContent(ctx, l.id)).length;
}

function levelCarriesSomething(ctx: StructureContext, levelId: string): boolean {
  return levelAbove(ctx, levelId) !== undefined || (ctx.roofs.get(levelId)?.length ?? 0) > 0;
}

// ---------------------------------------------------------------------------
// Supports and strip geometry
// ---------------------------------------------------------------------------

/** A centreline a floor or roof rests on: a bearing wall or a beam. */
interface SupportLine {
  id: string;
  kind: "wall" | "beam";
  a: Point2;
  b: Point2;
  /** Half the member's thickness. */
  halfMm: number;
  /** How far the support is trusted past each end: a beam bears into the wall it lands on. */
  reachMm: number;
}

/** A beam is trusted this far past each end, matching the load-path tolerance for where it lands. */
const BEAM_END_REACH_MM = 400;

function wallSupport(wall: StructureWall): SupportLine {
  return { id: wall.id, kind: "wall", a: wall.a, b: wall.b, halfMm: wall.thicknessMm / 2, reachMm: 0 };
}

function beamSupport(beam: StructureBeam): SupportLine {
  return { id: beam.id, kind: "beam", a: beam.a, b: beam.b, halfMm: beam.widthMm / 2, reachMm: BEAM_END_REACH_MM };
}

/** Bearing walls in `wallIds` plus every beam on the level, as support lines. */
function supportLines(ctx: StructureContext, levelId: string, wallIds: ReadonlySet<string>): SupportLine[] {
  const lines: SupportLine[] = [];
  for (const wall of planeWalls(ctx, levelId)) if (wallIds.has(wall.id)) lines.push(wallSupport(wall));
  for (const beam of ctx.beams.get(levelId) ?? []) lines.push(beamSupport(beam));
  return lines;
}

function planeWalls(ctx: StructureContext, levelId: string): StructureWall[] {
  return (ctx.walls.get(levelId) ?? []).filter((w) => w.reachesPlane !== false);
}

type Axis = "x" | "y";

function alongOf(p: Point2, axis: Axis): number {
  return axis === "x" ? p.x : p.y;
}
function acrossOf(p: Point2, axis: Axis): number {
  return axis === "x" ? p.y : p.x;
}
function pointAt(along: number, across: number, axis: Axis): Point2 {
  return axis === "x" ? { x: along, y: across } : { x: across, y: along };
}

interface Crossing {
  at: number;
  half: number;
}

/** Where supports cross the strip running along `axis` at `across`. Parallel supports are skipped. */
function crossings(supports: readonly SupportLine[], axis: Axis, across: number): Crossing[] {
  const found: Crossing[] = [];
  for (const s of supports) {
    const ua = alongOf(s.a, axis);
    const ub = alongOf(s.b, axis);
    const va = acrossOf(s.a, axis);
    const vb = acrossOf(s.b, axis);
    const dv = vb - va;
    if (Math.abs(dv) < 1e-6) continue;
    const slack = s.halfMm + s.reachMm;
    if (across < Math.min(va, vb) - slack || across > Math.max(va, vb) + slack) continue;
    const t = Math.min(1, Math.max(0, (across - va) / dv));
    const len = Math.hypot(ub - ua, dv);
    const half = Math.min(s.halfMm * (len / Math.abs(dv)), s.halfMm * 4);
    found.push({ at: ua + t * (ub - ua), half });
  }
  return found.sort((p, q) => p.at - q.at);
}

/** Stretches of the strip at `across` that lie inside the polygon. */
export function intervalsInside(polygon: readonly Point2[], axis: Axis, across: number): [number, number][] {
  const hits: number[] = [];
  for (let i = 0; i < polygon.length; i += 1) {
    const p = polygon[i]!;
    const q = polygon[(i + 1) % polygon.length]!;
    const vp = acrossOf(p, axis);
    const vq = acrossOf(q, axis);
    if (vp <= across === vq <= across) continue;
    const t = (across - vp) / (vq - vp);
    hits.push(alongOf(p, axis) + t * (alongOf(q, axis) - alongOf(p, axis)));
  }
  hits.sort((a, b) => a - b);
  const out: [number, number][] = [];
  for (let i = 0; i + 1 < hits.length; i += 2) out.push([hits[i]!, hits[i + 1]!]);
  return out;
}

type Interval = [number, number];

function mergeIntervals(intervals: Interval[], gap = 0): Interval[] {
  const sorted = intervals.filter(([a, b]) => b > a).sort((p, q) => p[0] - q[0]);
  const out: Interval[] = [];
  for (const iv of sorted) {
    const last = out[out.length - 1];
    if (last && iv[0] <= last[1] + gap) last[1] = Math.max(last[1], iv[1]);
    else out.push([iv[0], iv[1]]);
  }
  return out;
}

function subtractIntervals(base: Interval, holes: Interval[]): Interval[] {
  const out: Interval[] = [];
  let cursor = base[0];
  for (const [a, b] of mergeIntervals(holes)) {
    if (b <= cursor) continue;
    if (a >= base[1]) break;
    if (a > cursor) out.push([cursor, a]);
    cursor = Math.max(cursor, b);
  }
  if (cursor < base[1]) out.push([cursor, base[1]]);
  return out;
}

/** What rests on the region along one strip: its kind, its span limit, and where it lies. */
interface Loaded {
  load: "floor" | "roof";
  limitMm: number;
  intervals: Interval[];
}

/** The governing clear span of a region, in the direction joists would run. */
export interface RegionSpan {
  /** The direction the span is measured in: joists run along this axis. */
  axis: Axis;
  spanMm: number;
  limitMm: number;
  load: "floor" | "roof";
  /** Where the governing span starts and ends (wall faces or the edge of what it carries). */
  from: Point2;
  to: Point2;
  /**
   * How far over its limit the region runs, summed over every strip in the
   * joist direction (0 when legal). Used to choose which walls shorten the
   * spans most; not a physical quantity.
   */
  overrunMm: number;
}

/**
 * Clear span of `polygon` between `supports`, in the shorter direction.
 * Strips are cut across the polygon along both axes; each strip is split at
 * the supports it crosses, and the widest gap relative to its limit governs
 * that axis. A joist only exists where something rests on it, so each gap is
 * clipped to `loadedAt` (the floor above minus its openings, or the roof):
 * a stairwell opening ends the joists like a support does. The axis with the
 * smaller governing gap is where joists would run. Null when nothing in the
 * polygon carries anything.
 */
function spanOfRegion(
  polygon: readonly Point2[],
  supports: readonly SupportLine[],
  loadedAt: (axis: Axis, across: number) => Loaded | null,
): RegionSpan | null {
  const bounds = polygonBounds(polygon);
  if (!bounds || polygon.length < 3) return null;
  let best: RegionSpan | null = null;
  let bestRatio = Infinity;
  for (const axis of ["x", "y"] as const) {
    const lo = acrossOf(bounds.min, axis);
    const hi = acrossOf(bounds.max, axis);
    const strips = Math.min(60, Math.max(3, Math.ceil((hi - lo) / STRIP_SPACING_MM)));
    let worst: RegionSpan | null = null;
    let worstRatio = -1;
    let overrun = 0;
    for (let k = 0; k < strips; k += 1) {
      const across = lo + ((k + 0.5) / strips) * (hi - lo);
      const loaded = loadedAt(axis, across);
      if (!loaded) continue;
      const cuts = crossings(supports, axis, across);
      const marks: { at: number; half: number; open: boolean }[] = [
        { at: -Infinity, half: 0, open: true },
        ...cuts.map((c) => ({ ...c, open: false })),
        { at: Infinity, half: 0, open: true },
      ];
      for (const [s, e] of intervalsInside(polygon, axis, across)) {
        for (const [ls, le] of loaded.intervals) {
          for (let m = 0; m + 1 < marks.length; m += 1) {
            const left = marks[m]!;
            const right = marks[m + 1]!;
            const overlapStart = Math.max(left.at, s, ls);
            const overlapEnd = Math.min(right.at, e, le);
            if (overlapEnd - overlapStart < MIN_GAP_OVERLAP_MM) continue;
            const start = Math.max(left.open ? -Infinity : left.at + left.half, ls);
            const end = Math.min(right.open ? Infinity : right.at - right.half, le);
            const span = Math.max(0, end - start);
            const ratio = span / loaded.limitMm;
            if (span > loaded.limitMm) overrun += span - loaded.limitMm;
            if (ratio > worstRatio) {
              worstRatio = ratio;
              worst = {
                axis,
                spanMm: span,
                limitMm: loaded.limitMm,
                load: loaded.load,
                from: pointAt(start, across, axis),
                to: pointAt(end, across, axis),
                overrunMm: 0,
              };
            }
          }
        }
      }
    }
    if (worst) worst.overrunMm = overrun;
    if (worst && worstRatio < bestRatio) {
      best = worst;
      bestRatio = worstRatio;
    }
  }
  return best;
}

// ---------------------------------------------------------------------------
// Floor and roof spans
// ---------------------------------------------------------------------------

/** A room's clear floor span on a level that carries a floor above. */
export interface FloorSpan extends RegionSpan {
  roomId: string;
  roomName?: string;
  levelId: string;
  ok: boolean;
}

/** Rooms on adjacent floors are this far apart at most across a wall: closer counts as one floor. */
const FLOOR_JOIN_MM = 400;

type LoadedAt = (axis: Axis, across: number) => Loaded | null;

/**
 * What a strip carries depends on what is above it and on nothing that is tried for a support, and the search for walls that must bear tries every candidate wall against the same strips: each
 * strip is worked out once for a house (`axis` and `across` name it), and the answer is the same object every time.
 */
function remembered(f: LoadedAt): LoadedAt {
  const seen = new Map<string, Loaded | null>();
  return (axis, across) => {
    const key = `${axis}${across}`;
    if (seen.has(key)) return seen.get(key)!;
    const v = f(axis, across);
    seen.set(key, v);
    return v;
  };
}
const loadedFor = new WeakMap<StructureContext, Map<string, LoadedAt>>();
function loadedOnce(ctx: StructureContext, key: string, make: () => LoadedAt): LoadedAt {
  let byKey = loadedFor.get(ctx);
  if (!byKey) loadedFor.set(ctx, (byKey = new Map()));
  let f = byKey.get(key);
  if (!f) byKey.set(key, (f = remembered(make())));
  return f;
}

/** The floor above a level along a strip: where it is solid, less its stairwells and lift shafts. */
function floorAbove(ctx: StructureContext, upper: Level): LoadedAt {
  return loadedOnce(ctx, `floor:${upper.id}`, () => floorAboveOf(ctx, upper));
}

function floorAboveOf(ctx: StructureContext, upper: Level): LoadedAt {
  const plates = ctx.floors?.get(upper.id);
  if (plates) return (axis, across) => {
    const floor = plates.flatMap((p) => intervalsInside(p.polygon, axis, across).flatMap((iv) => subtractIntervals(iv, p.holes.flatMap((h) => intervalsInside(h, axis, across)))));
    const intervals = mergeIntervals(floor, 0);
    return intervals.length ? { load: "floor", limitMm: MAX_JOIST_SPAN_MM, intervals } : null;
  };
  const rooms = ctx.rooms.get(upper.id) ?? [];
  const solid = rooms.filter((r) => r.roomType !== "stair" && r.roomType !== "elevator");
  const openings = rooms.filter((r) => r.roomType === "stair" || r.roomType === "elevator");
  const envelope = polygonBounds((ctx.walls.get(upper.id) ?? []).flatMap((w) => [w.a, w.b]));
  return (axis, across) => {
    let floor: Interval[];
    if (rooms.length > 0) {
      floor = mergeIntervals(solid.flatMap((r) => intervalsInside(r.polygon, axis, across)), FLOOR_JOIN_MM);
    } else if (envelope && across >= acrossOf(envelope.min, axis) && across <= acrossOf(envelope.max, axis)) {
      floor = [[alongOf(envelope.min, axis), alongOf(envelope.max, axis)]];
    } else {
      return null;
    }
    const holes = openings.flatMap((r) => intervalsInside(r.polygon, axis, across));
    const intervals = floor.flatMap((iv) => subtractIntervals(iv, holes));
    return intervals.length > 0 ? { load: "floor", limitMm: MAX_JOIST_SPAN_MM, intervals } : null;
  };
}

function computeFloorSpans(ctx: StructureContext, levelId: string, wallIds: ReadonlySet<string>): FloorSpan[] {
  const upper = levelAbove(ctx, levelId);
  if (!upper) return [];
  const supports = supportLines(ctx, levelId, wallIds);
  const loaded = floorAbove(ctx, upper);
  const out: FloorSpan[] = [];
  for (const room of ctx.rooms.get(levelId) ?? []) {
    const span = spanOfRegion(room.polygon, supports, loaded);
    if (!span) continue;
    out.push({
      ...span,
      roomId: room.id,
      roomName: room.name,
      levelId,
      ok: span.spanMm <= span.limitMm,
    });
  }
  return out;
}

/** A roof's clear span between the walls and beams that hold it up. */
export interface RoofSpan extends RegionSpan {
  roofId: string;
  roofName?: string;
  levelId: string;
  ok: boolean;
}

function computeRoofSpans(ctx: StructureContext, levelId: string, wallIds: ReadonlySet<string>): RoofSpan[] {
  const supports = supportLines(ctx, levelId, wallIds);
  const out: RoofSpan[] = [];
  for (const roof of ctx.roofSpanAreas?.get(levelId) ?? ctx.roofs.get(levelId) ?? []) {
    const limitMm = maxRoofSpanMm(roof.roofType);
    const span = spanOfRegion(
      roof.polygon,
      supports,
      loadedOnce(ctx, `roof:${roof.id}`, () => (axis, across) => ({
        load: "roof",
        limitMm,
        intervals: intervalsInside(roof.polygon, axis, across).flatMap((iv) => subtractIntervals(iv, (roof.holes ?? []).flatMap((h) => intervalsInside(h, axis, across)))),
      })),
    );
    if (!span) continue;
    out.push({ ...span, roofId: roof.id, roofName: roof.name, levelId, ok: span.spanMm <= span.limitMm });
  }
  return out;
}

// ---------------------------------------------------------------------------
// Which walls must carry load
// ---------------------------------------------------------------------------

export type BearingReason = "external" | "stacked" | "span";

/** A wall that has to carry load, and why. */
export interface BearingRequirement {
  wallId: string;
  levelId: string;
  reason: BearingReason;
  /** Plain-language reason for the person reading the finding. */
  detail: string;
}

export interface StructureAnalysis {
  ctx: StructureContext;
  /** Walls that must be load-bearing whatever the plan says. */
  requirements: BearingRequirement[];
  requirementById: Map<string, BearingRequirement>;
  /** Walls marked load-bearing plus every required wall: what really carries load. */
  bearingWallIds: Set<string>;
}

export interface FramingAnalysis extends StructureAnalysis { ctx: FramingContext }

const REASON_DETAIL: Record<BearingReason, string> = {
  external: "It is an outside wall with a floor or roof above it.",
  stacked: "It sits directly under a load-bearing wall or post on the level above.",
  span: "It shortens the span of the floor or roof it holds up, which would otherwise run past what joists can reach.",
};

/** Does `wall` sit under enough of `upper`, in line with it? */
function wallUnder(wall: StructureWall, upper: StructureWall): boolean {
  const dx = wall.b.x - wall.a.x;
  const dy = wall.b.y - wall.a.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return false;
  const ux = upper.b.x - upper.a.x;
  const uy = upper.b.y - upper.a.y;
  const ulen = Math.hypot(ux, uy);
  if (ulen < 1) return false;
  // Nearly parallel only: a crossing wall touches, it does not carry.
  if (Math.abs(dx * uy - dy * ux) / (len * ulen) > 0.17) return false;
  const reach = wall.thicknessMm / 2 + STACK_TOLERANCE_MM;
  const along = (p: Point2) => ((p.x - wall.a.x) * dx + (p.y - wall.a.y) * dy) / len;
  const off = (p: Point2) => Math.abs((p.x - wall.a.x) * dy - (p.y - wall.a.y) * dx) / len;
  if (off(upper.a) > reach || off(upper.b) > reach) return false;
  const lo = Math.max(0, Math.min(along(upper.a), along(upper.b)));
  const hi = Math.min(len, Math.max(along(upper.a), along(upper.b)));
  return hi - lo >= Math.min(STACK_MIN_OVERLAP_MM, ulen, len);
}

/** Is there anything on the level below that could hold up `wall`? */
function hasPotentialSupportBelow(ctx: StructureContext, wall: StructureWall, belowId: string): boolean {
  const reach = STACK_TOLERANCE_MM * 2;
  return (
    planeWalls(ctx, belowId).some((w) => wallUnder(w, wall)) ||
    (ctx.beams.get(belowId) ?? []).some(
      (b) => distanceToSegment(wall.a, b.a, b.b) <= reach && distanceToSegment(wall.b, b.a, b.b) <= reach,
    )
  );
}

function wallSolidFraction(ctx: StructureContext, wall: StructureWall): number {
  const length = distance(wall.a, wall.b);
  if (length < 1) return 0;
  const open = (ctx.openings.get(wall.id) ?? []).reduce((sum, o) => sum + Math.min(o.widthMm, length), 0);
  return Math.max(0, 1 - open / length);
}

/**
 * Work out, level by level from the roof down, which walls must be
 * load-bearing:
 *  - every outside wall of a level with a floor or roof above it,
 *  - every wall directly under a load-bearing wall or post above,
 *  - inside walls promoted to keep floor and roof spans legal: the walls
 *    that shorten the longest span the most, while their openings allow it.
 * Walls the plan already marks load-bearing stay supports either way.
 */
export function analyzeFraming(model: HouseModel): FramingAnalysis {
  return analyzeStructure(buildFramingContext(model));
}

/** The same bearing/span search on already resolved facts; no house reconstruction. */
export function analyzeStructure<C extends StructureContext>(ctx: C): StructureAnalysis & { ctx: C } {
  const requirementById = new Map<string, BearingRequirement>();
  const bearing = new Set<string>();
  for (const walls of ctx.walls.values()) for (const w of walls) if (w.isLoadBearing) for (const id of ctx.wallGroups?.get(w.id) ?? [w.id]) bearing.add(id);

  const require = (wall: StructureWall, reason: BearingReason, detail?: string) => {
    for (const id of ctx.wallGroups?.get(wall.id) ?? [wall.id]) {
    if (requirementById.has(id)) continue;
    requirementById.set(id, {
      wallId: id,
      levelId: wall.levelId,
      reason,
      detail: detail ?? REASON_DETAIL[reason],
    });
    bearing.add(id);
    }
  };

  for (let i = ctx.levels.length - 1; i >= 0; i -= 1) {
    const level = ctx.levels[i]!;
    const walls = planeWalls(ctx, level.id);
    if (!levelCarriesSomething(ctx, level.id)) continue;

    for (const wall of walls) if (wall.wallRole === "external") require(wall, "external");

    const upper = levelAbove(ctx, level.id);
    if (upper) {
      const upperBearing = (ctx.walls.get(upper.id) ?? []).filter((w) => bearing.has(w.id));
      const upperPosts = ctx.posts.get(upper.id) ?? [];
      for (const wall of walls) {
        if (requirementById.has(wall.id)) continue;
        const reach = wall.thicknessMm / 2 + STACK_TOLERANCE_MM;
        if (
          upperBearing.some((u) => wallUnder(wall, u)) ||
          upperPosts.some((p) => distanceToSegment(p.position, wall.a, wall.b) <= reach)
        ) {
          require(wall, "stacked");
        }
      }
    }

    promoteSpanWalls(ctx, level, bearing, require);
  }

  return { ctx, requirements: [...requirementById.values()], requirementById, bearingWallIds: bearing };
}

/** How far over its limit every floor and roof span on the level runs, in total. */
function excessOnLevel(ctx: StructureContext, levelId: string, wallIds: ReadonlySet<string>): { floor: number; roof: number } {
  return {
    floor: computeFloorSpans(ctx, levelId, wallIds).reduce((sum, s) => sum + s.overrunMm, 0),
    roof: computeRoofSpans(ctx, levelId, wallIds).reduce((sum, s) => sum + s.overrunMm, 0),
  };
}

/** Promote inside walls to bearing until the spans on this level are legal, or nothing more helps. */
/** The algorithm's candidate is a continuous wall, even when topology split its axis. */
function wholeWall(ctx: StructureContext, wall: StructureWall): StructureWall {
  const ids = ctx.wallGroups?.get(wall.id);
  if (!ids || ids.length < 2) return wall;
  const group = (ctx.walls.get(wall.levelId) ?? []).filter((w) => ids.includes(w.id));
  const len = distance(wall.a, wall.b), ux = (wall.b.x - wall.a.x) / len, uy = (wall.b.y - wall.a.y) / len;
  const offsets = group.flatMap((w) => [w.a, w.b]).map((p) => (p.x - wall.a.x) * ux + (p.y - wall.a.y) * uy);
  const at = (n: number) => ({ x: wall.a.x + ux * n, y: wall.a.y + uy * n });
  return { ...wall, a: at(Math.min(...offsets)), b: at(Math.max(...offsets)) };
}

function promoteSpanWalls(
  ctx: StructureContext,
  level: Level,
  bearing: Set<string>,
  require: (wall: StructureWall, reason: BearingReason, detail?: string) => void,
): void {
  const walls = planeWalls(ctx, level.id);
  const below = ctx.levels[levelIndex(ctx, level.id) - 1];
  const seenGroups = new Set<string>();
  const candidates = walls.filter((w) => {
    const key = (ctx.wallGroups?.get(w.id) ?? [w.id])[0]!;
    if (seenGroups.has(key)) return false;
    seenGroups.add(key);
    return true;
  }).map((w) => wholeWall(ctx, w)).filter(
    (w) =>
      !bearing.has(w.id) &&
      w.wallRole !== "external" &&
      distance(w.a, w.b) >= MIN_SPAN_WALL_MM &&
      // A wall on an upper level can only carry if something can hold it up.
      (!below || hasPotentialSupportBelow(ctx, w, below.id)),
  );
  if (candidates.length === 0) return;
  let excess = excessOnLevel(ctx, level.id, bearing);
  for (let step = 0; step < MAX_SPAN_WALLS_PER_LEVEL && excess.floor + excess.roof > 0; step += 1) {
    let best: { wall: StructureWall; excess: { floor: number; roof: number }; score: number } | null = null;
    for (const wall of candidates) {
      if (bearing.has(wall.id)) continue;
      const trial = new Set(bearing);
      for (const id of ctx.wallGroups?.get(wall.id) ?? [wall.id]) trial.add(id);
      const next = excessOnLevel(ctx, level.id, trial);
      const gain = excess.floor + excess.roof - (next.floor + next.roof);
      if (gain <= 0) continue;
      // Prefer walls that stay mostly solid: a wall of doorways is a poor support.
      const ids = ctx.wallGroups?.get(wall.id);
      const parts = ids ? walls.filter((w) => ids.includes(w.id)) : [wall];
      const total = parts.reduce((sum, w) => sum + distance(w.a, w.b), 0);
      const fraction = parts.reduce((sum, w) => sum + distance(w.a, w.b) * wallSolidFraction(ctx, w), 0) / total;
      const score = gain * (0.4 + 0.6 * fraction);
      if (!best || score > best.score) best = { wall, excess: next, score };
    }
    if (!best) return;
    const roofLed = excess.roof - best.excess.roof > excess.floor - best.excess.floor;
    require(
      best.wall,
      "span",
      roofLed
        ? "It shortens the roof span above it, which would otherwise run past what the roof framing can reach."
        : "It shortens the floor span above it, which would otherwise run past what floor joists can reach.",
    );
    excess = best.excess;
  }
}

/** Walls that must be load-bearing, with the reason. Independent of what the plan marks. */
export function requiredBearing(model: HouseModel): BearingRequirement[] {
  return analyzeFraming(model).requirements;
}

/**
 * Clear floor span of every room on `levelId` that has a floor above it, in
 * the direction the joists would run (the shorter one). Supports are the
 * walls that carry load plus every beam on the level. Rooms under a
 * stairwell or nothing at all are left out.
 */
export function floorSpans(model: HouseModel, levelId: string, analysis: FramingAnalysis = analyzeFraming(model)): FloorSpan[] {
  return structureFloorSpans(analysis, levelId);
}

export function structureFloorSpans(analysis: StructureAnalysis, levelId: string): FloorSpan[] {
  return computeFloorSpans(analysis.ctx, levelId, analysis.bearingWallIds);
}

/** Clear span of every roof between the top storey's bearing walls and beams. */
export function roofSpans(model: HouseModel, analysis: FramingAnalysis = analyzeFraming(model)): RoofSpan[] {
  return structureRoofSpans(analysis);
}

export function structureRoofSpans(analysis: StructureAnalysis): RoofSpan[] {
  const out: RoofSpan[] = [];
  for (const level of analysis.ctx.levels) {
    out.push(...computeRoofSpans(analysis.ctx, level.id, analysis.bearingWallIds));
  }
  return out;
}

// ---------------------------------------------------------------------------
// Roof edges and stairwell openings
// ---------------------------------------------------------------------------

/** True when `p` sits within `reachMm` of a wall face, beam face or post that carries load. */
function nearSupport(
  ctx: StructureContext,
  levelId: string,
  wallIds: ReadonlySet<string>,
  p: Point2,
  reachMm: number,
): boolean {
  for (const line of supportLines(ctx, levelId, wallIds)) {
    if (distanceToSegment(p, line.a, line.b) - line.halfMm <= reachMm) return true;
  }
  for (const post of ctx.posts.get(levelId) ?? []) {
    if (distance(p, post.position) - post.sizeMm / 2 <= reachMm) return true;
  }
  return false;
}

/** The longest run of a polygon edge with nothing holding it up. */
export interface EdgeSupport {
  edgeIndex: number;
  a: Point2;
  b: Point2;
  lengthMm: number;
  /** Longest continuous stretch of the edge with no support in reach. */
  unsupportedMm: number;
  /** Start of that stretch. */
  unsupportedAt: Point2;
}

function edgeRuns(
  polygon: readonly Point2[],
  supported: (p: Point2) => boolean,
): EdgeSupport[] {
  const out: EdgeSupport[] = [];
  for (let i = 0; i < polygon.length; i += 1) {
    const a = polygon[i]!;
    const b = polygon[(i + 1) % polygon.length]!;
    const length = distance(a, b);
    if (length < 1) continue;
    const steps = Math.max(1, Math.ceil(length / EDGE_SAMPLE_MM));
    const step = length / steps;
    let run = 0;
    let runStart = 0;
    let worst = 0;
    let worstStart = 0;
    for (let s = 0; s < steps; s += 1) {
      const t = ((s + 0.5) * step) / length;
      const p = { x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t };
      if (supported(p)) {
        run = 0;
      } else {
        if (run === 0) runStart = s * step;
        run += step;
        if (run > worst) {
          worst = run;
          worstStart = runStart;
        }
      }
    }
    const at = { x: a.x + ((b.x - a.x) * worstStart) / length, y: a.y + ((b.y - a.y) * worstStart) / length };
    out.push({ edgeIndex: i, a, b, lengthMm: length, unsupportedMm: worst, unsupportedAt: at });
  }
  return out;
}

export interface RoofEdgeSupport {
  roofId: string;
  roofName?: string;
  levelId: string;
  /** The edge with the longest unsupported run. */
  worst: EdgeSupport | null;
  ok: boolean;
}

/**
 * Whether each roof outline edge is held up: within an overhang
 * (`MAX_ROOF_OVERHANG_MM`) of a bearing wall, beam or post on the roof's
 * level. A stretch longer than `ROOF_EDGE_UNSUPPORTED_MM` with none is
 * floating.
 */
export function roofEdgeSupport(model: HouseModel, analysis: FramingAnalysis = analyzeFraming(model)): RoofEdgeSupport[] {
  return structureRoofEdgeSupport(analysis);
}

export function structureRoofEdgeSupport(analysis: StructureAnalysis): RoofEdgeSupport[] {
  const { ctx, bearingWallIds } = analysis;
  const out: RoofEdgeSupport[] = [];
  for (const level of ctx.levels) {
    for (const roof of ctx.roofs.get(level.id) ?? []) {
      const edges = [roof.polygon, ...(roof.holes ?? [])].flatMap((ring) => edgeRuns(ring, (p) => nearSupport(ctx, level.id, bearingWallIds, p, MAX_ROOF_OVERHANG_MM)));
      const worst = edges.reduce<EdgeSupport | null>((w, e) => (!w || e.unsupportedMm > w.unsupportedMm ? e : w), null);
      out.push({
        roofId: roof.id,
        roofName: roof.name,
        levelId: level.id,
        worst,
        ok: !worst || worst.unsupportedMm <= ROOF_EDGE_UNSUPPORTED_MM,
      });
    }
  }
  return out;
}

export interface StairOpening {
  /** The stair room on the upper level whose footprint is cut out of the floor. */
  roomId: string;
  roomName?: string;
  /** Level whose floor has the opening (the stair room's own level). */
  levelId: string;
  /** Level whose walls, beams and posts hold that floor up. */
  supportLevelId: string;
  edges: EdgeSupport[];
  /** Edges whose unsupported run is beyond `MAX_OPENING_EDGE_MM`. */
  unsupportedEdges: EdgeSupport[];
}

/**
 * The floor opening a stair room implies on every level above the lowest:
 * each edge of the stair footprint is a cut joist edge that must rest on a
 * bearing wall, beam or post below (within a wall thickness and a bit). An
 * edge with a run longer than `MAX_OPENING_EDGE_MM` and nothing under it is
 * unsupported.
 */
export function stairOpenings(model: HouseModel, analysis: FramingAnalysis = analyzeFraming(model)): StairOpening[] {
  return structureStairOpenings(analysis);
}

export function structureStairOpenings(analysis: StructureAnalysis): StairOpening[] {
  const { ctx, bearingWallIds } = analysis;
  const out: StairOpening[] = [];
  for (let i = 1; i < ctx.levels.length; i += 1) {
    const level = ctx.levels[i]!;
    const below = ctx.levels[i - 1]!;
    if (!levelHasContent(ctx, below.id)) continue;
    for (const room of ctx.floorOpenings?.get(level.id) ?? (ctx.rooms.get(level.id) ?? []).filter((r) => r.roomType === "stair")) {
      const edges = edgeRuns(room.polygon, (p) =>
        nearSupport(ctx, below.id, bearingWallIds, p, STACK_TOLERANCE_MM),
      );
      out.push({
        roomId: room.id,
        roomName: room.name,
        levelId: level.id,
        supportLevelId: below.id,
        edges,
        unsupportedEdges: edges.filter((e) => e.unsupportedMm > MAX_OPENING_EDGE_MM),
      });
    }
  }
  return out;
}

// ---------------------------------------------------------------------------
// Lateral bracing
// ---------------------------------------------------------------------------

export type ExteriorSide = "north" | "east" | "south" | "west";

/** One continuous outside wall line on one side of one level. */
export interface BracingLine {
  levelId: string;
  side: ExteriorSide;
  wallIds: string[];
  lengthMm: number;
  /** Length with no door or window. */
  solidMm: number;
  solidFraction: number;
  /** Ends of the line with no solid panel of at least `MIN_BRACE_PANEL_MM` in the corner zone. */
  bareCorners: ("start" | "end")[];
  longestPanelMm: number;
  /** The solid share is under `MIN_SOLID_FRACTION`. */
  tooOpen: boolean;
}

function pointInAnyRoom(rooms: readonly StructureRoom[], p: Point2): boolean {
  return rooms.some((r) => pointInPolygon(p, r.polygon));
}

/** Which way an outside wall faces: judged by which side of it has rooms, else away from the centre of the house. */
function exteriorSide(wall: StructureWall, rooms: readonly StructureRoom[], centre: Point2): ExteriorSide {
  const dx = wall.b.x - wall.a.x;
  const dy = wall.b.y - wall.a.y;
  const len = Math.hypot(dx, dy) || 1;
  const nx = -dy / len;
  const ny = dx / len;
  const mid = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 };
  const reach = wall.thicknessMm / 2 + 300;
  const front = pointInAnyRoom(rooms, { x: mid.x + nx * reach, y: mid.y + ny * reach });
  const back = pointInAnyRoom(rooms, { x: mid.x - nx * reach, y: mid.y - ny * reach });
  let sign: number;
  if (front !== back) sign = front ? -1 : 1;
  else sign = (mid.x - centre.x) * nx + (mid.y - centre.y) * ny >= 0 ? 1 : -1;
  const ox = nx * sign;
  const oy = ny * sign;
  if (Math.abs(ox) >= Math.abs(oy)) return ox > 0 ? "east" : "west";
  return oy > 0 ? "south" : "north";
}

/** Recesses and separate wings have their own bracing lines, even on the same side. */
function collinearWallGroups(walls: readonly StructureWall[]): StructureWall[][] {
  const groups: StructureWall[][] = [];
  for (const wall of walls) {
    const group = groups.find(([first]) => {
      const dx = first!.b.x - first!.a.x;
      const dy = first!.b.y - first!.a.y;
      const length = Math.hypot(dx, dy);
      const off = (p: Point2) => Math.abs((p.x - first!.a.x) * dy - (p.y - first!.a.y) * dx) / length;
      return off(wall.a) <= 1 && off(wall.b) <= 1;
    });
    if (group) group.push(wall);
    else groups.push([wall]);
  }
  return groups;
}

/**
 * Lateral bracing of the outside walls, level by level, side by side.
 *
 * Wind and quakes push a house sideways, and the walls facing that way must
 * have solid stretches to resist it. Rule (concept stage, for timber
 * framing): on each side of each level, every continuous wall line of at
 * least 2.4 m needs
 *  - at least 25 % of its length solid (no door or window), and
 *  - for lines of at least 3.6 m, a solid panel of at least 900 mm starting
 *    within 1.5 m of each end.
 * Interior partitions also help, but the plan does not count on them.
 */
export function lateralBracing(model: HouseModel, analysis: FramingAnalysis = analyzeFraming(model)): BracingLine[] {
  return structureLateralBracing(analysis);
}

export function structureLateralBracing(analysis: StructureAnalysis): BracingLine[] {
  const { ctx } = analysis;
  const out: BracingLine[] = [];
  for (const level of ctx.levels) {
    const outside = (ctx.walls.get(level.id) ?? []).filter((w) => w.wallRole === "external" && distance(w.a, w.b) >= 1);
    if (outside.length === 0) continue;
    const rooms = ctx.rooms.get(level.id) ?? [];
    const centre = {
      x: outside.reduce((s, w) => s + (w.a.x + w.b.x) / 2, 0) / outside.length,
      y: outside.reduce((s, w) => s + (w.a.y + w.b.y) / 2, 0) / outside.length,
    };
    const bySide = new Map<ExteriorSide, StructureWall[]>();
    for (const wall of outside) {
      const side = exteriorSide(wall, rooms, centre);
      const list = bySide.get(side);
      if (list) list.push(wall);
      else bySide.set(side, [wall]);
    }
    for (const [side, walls] of bySide) {
      const axis: Axis = side === "north" || side === "south" ? "x" : "y";
      for (const group of collinearWallGroups(walls)) {
        const spans: { id: string; solid: Interval[]; whole: Interval }[] = group.map((wall) => {
          const length = distance(wall.a, wall.b);
          const ua = alongOf(wall.a, axis);
          const ub = alongOf(wall.b, axis);
          const at = (offset: number) => ua + ((ub - ua) * offset) / length;
          const whole: Interval = [Math.min(ua, ub), Math.max(ua, ub)];
          const holes: Interval[] = (ctx.openings.get(wall.id) ?? []).map((o) => {
            const p = at(Math.max(0, o.offsetMm));
            const q = at(Math.min(length, o.offsetMm + o.widthMm));
            return [Math.min(p, q), Math.max(p, q)];
          });
          return { id: wall.id, solid: subtractIntervals(whole, holes), whole };
        });
        const lines = mergeIntervals(spans.map((s) => [...s.whole] as Interval), 150);
        for (const line of lines) {
          const members = spans.filter((s) => s.whole[0] >= line[0] - 1 && s.whole[1] <= line[1] + 1);
          const length = line[1] - line[0];
          if (length < MIN_BRACED_LINE_MM) continue;
          const solid = mergeIntervals(members.flatMap((m) => m.solid), 1);
          const solidMm = solid.reduce((sum, [a, b]) => sum + (b - a), 0);
          const panels = solid.filter(([a, b]) => b - a >= MIN_BRACE_PANEL_MM);
          const bareCorners: ("start" | "end")[] = [];
          if (length >= MIN_CORNER_PANEL_LINE_MM) {
            if (!panels.some(([a]) => a <= line[0] + BRACE_CORNER_ZONE_MM)) bareCorners.push("start");
            if (!panels.some(([, b]) => b >= line[1] - BRACE_CORNER_ZONE_MM)) bareCorners.push("end");
          }
          out.push({
            levelId: level.id,
            side,
            wallIds: members.map((m) => m.id),
            lengthMm: length,
            solidMm,
            solidFraction: solidMm / length,
            bareCorners,
            longestPanelMm: solid.reduce((m, [a, b]) => Math.max(m, b - a), 0),
            tooOpen: solidMm / length < MIN_SOLID_FRACTION,
          });
        }
      }
    }
  }
  return out;
}

/** The existing drawing-set support order, applied to measured structural facts. */
export function postSupportBelow(ctx: StructureContext, bearing: ReadonlySet<string>, post: StructurePost): { kind: "ground" | "post" | "beam" | "wall" | "missing"; id: string | null; storey: string | null } {
  const index = levelIndex(ctx, post.levelId), below = ctx.levels[index - 1];
  if (!below) return { kind: "ground", id: null, storey: null };
  const p = post.position, tolerance = 200;
  const lowerPost = [...(ctx.posts.get(below.id) ?? []), ...(ctx.passingPosts?.get(below.id) ?? [])].find((q) => distance(p, q.position) <= q.sizeMm / 2 + tolerance);
  if (lowerPost) return { kind: "post", id: lowerPost.id, storey: below.id };
  const beam = (ctx.beams.get(below.id) ?? []).find((q) => distanceToSegment(p, q.a, q.b) <= q.widthMm / 2 + tolerance);
  if (beam) return { kind: "beam", id: beam.id, storey: below.id };
  const wall = planeWalls(ctx, below.id).find((q) => bearing.has(q.id) && distanceToSegment(p, q.a, q.b) <= q.thicknessMm / 2 + tolerance);
  return wall ? { kind: "wall", id: wall.id, storey: below.id } : { kind: "missing", id: null, storey: below.id };
}

/** A bearing wall or post at most this far from a support on the level below is held up by it. Lenient on purpose: no load math. */
export const LOAD_PATH_TOLERANCE_MM = 400;
/** Bearing walls are sampled at this spacing to find a long unsupported run. */
export const LOAD_PATH_SAMPLE_SPACING_MM = 200;

/**
 * What the load-path check measured about one bearing wall or post above the lowest storey. `unsupportedMm` is the longest run of a wall with no support below within `LOAD_PATH_TOLERANCE_MM`;
 * for a post, how far the nearest support below is (0 when one is in reach; null when the storey below holds nothing a post could stand on).
 */
export interface LoadPathMeasure {
  id: string;
  kind: "wall" | "post";
  levelId: string;
  unsupportedMm: number | null;
  /** For a wall, how long it is; for a post, 0. */
  lengthMm: number;
  /** Nothing at all on the level below could hold it. */
  nothingBelow: boolean;
  supported: boolean;
}

/**
 * Every load-bearing wall or post above the lowest storey must land on structure below (a bearing wall, a beam or a post within tolerance). A geometric check: it finds long gaps, and does not
 * calculate loads or verify joists, connections or member capacity.
 */
export function structureLoadPath(ctx: StructureContext, bearing: ReadonlySet<string>): LoadPathMeasure[] {
  const out: LoadPathMeasure[] = [];
  const levels = [...ctx.levels].sort((a, b) => a.elevationMm - b.elevationMm);
  const nearestSupportMm = (levelId: string, p: Point2): number => {
    let nearest = Infinity;
    for (const w of ctx.walls.get(levelId) ?? []) if (bearing.has(w.id)) nearest = Math.min(nearest, distanceToSegment(p, w.a, w.b) - w.thicknessMm / 2);
    for (const b of ctx.beams.get(levelId) ?? []) nearest = Math.min(nearest, distanceToSegment(p, b.a, b.b));
    for (const q of [...(ctx.posts.get(levelId) ?? []), ...(ctx.passingPosts?.get(levelId) ?? [])]) nearest = Math.min(nearest, distance(p, q.position));
    return nearest;
  };
  for (let i = 1; i < levels.length; i += 1) {
    const below = levels[i - 1]!.id;
    const level = levels[i]!;
    const nothingBelow = !((ctx.walls.get(below) ?? []).some((w) => bearing.has(w.id)) || (ctx.beams.get(below)?.length ?? 0) > 0 || (ctx.posts.get(below)?.length ?? 0) > 0 || (ctx.passingPosts?.get(below)?.length ?? 0) > 0);
    for (const el of ctx.walls.get(level.id) ?? []) {
      if (!bearing.has(el.id)) continue;
      const length = distance(el.a, el.b);
      if (length < 1) continue;
      const steps = Math.max(1, Math.ceil(length / LOAD_PATH_SAMPLE_SPACING_MM));
      const stepLength = length / steps;
      let run = 0;
      let worst = 0;
      for (let sample = 0; sample < steps; sample += 1) {
        const along = (sample + 0.5) * stepLength;
        const point = { x: el.a.x + ((el.b.x - el.a.x) * along) / length, y: el.a.y + ((el.b.y - el.a.y) * along) / length };
        if (nearestSupportMm(below, point) <= LOAD_PATH_TOLERANCE_MM) run = 0;
        else {
          run += stepLength;
          worst = Math.max(worst, run);
        }
      }
      out.push({ id: el.id, kind: "wall", levelId: level.id, unsupportedMm: worst, lengthMm: length, nothingBelow, supported: worst <= LOAD_PATH_TOLERANCE_MM });
    }
    for (const post of ctx.posts.get(level.id) ?? []) {
      const gap = nearestSupportMm(below, post.position);
      out.push({ id: post.id, kind: "post", levelId: level.id, unsupportedMm: gap <= LOAD_PATH_TOLERANCE_MM ? 0 : Number.isFinite(gap) ? gap : null, lengthMm: 0, nothingBelow, supported: gap <= LOAD_PATH_TOLERANCE_MM });
    }
  }
  return out;
}
