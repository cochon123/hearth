import { addToGroup } from "@/systems/groups";
import type { Command } from "@/core/commands/types";
import { createId } from "@/core/ids";
import { distance, type Point2 } from "@/core/geometry/points";
import { pointInPolygon, distanceToPolygonBoundary } from "@/core/geometry/polygons";
import { distanceToSegment, projectPointOnSegment, segmentDirection } from "@/core/geometry/segments";
import { DEFAULTS } from "@/core/model/defaults";
import type {
  BeamElement,
  DoorElement,
  HouseElement,
  Lintel,
  PostElement,
  RoomElement,
  WallElement,
  WindowElement,
} from "@/core/model/elements";
import { isBeam, isDoor, isPost, isWall, isWindow } from "@/core/model/guards";
import type { HouseModel, Level } from "@/core/model/types";
import { prismsOverlap, rectangleFootprint, segmentFootprint, type SpatialBody } from "@/core/spatial";
import {
  analyzeFraming,
  floorSpans,
  intervalsInside,
  roofEdgeSupport,
  roofSpans,
  stairOpenings,
  storeysAboveCtx,
  type FramingAnalysis,
  type FramingContext,
  type RegionSpan,
} from "@/core/structure/framing";
import { LINTEL_MIN_BEARING_MM, LINTEL_REQUIRED_OVER_MM, minLintelDepthMm, sizedLintel } from "@/core/structure/lintel";
import {
  absoluteMaxBeamSpanMm,
  MIN_BEAM_WIDTH_MM,
  minBeamDepthMm,
  minPostSizeMm,
  type BeamLoad,
} from "@/core/structure/sizing";
import { spatialBodiesFor } from "@/systems/architecture/spatial-bodies";
import { beamSupportGaps, type BeamGaps } from "@/core/structure/beam-support";
import { beamEndSupported, LOAD_PATH_SAMPLE_SPACING_MM, LOAD_PATH_TOLERANCE_MM } from "./loadpath";
import { buildingFindings } from "@/core/building-checks";

/**
 * Frame the structure in one step.
 *
 * `planFrame` reads the plan the way the structure check does, then draws
 * whatever is missing: it marks the walls that must carry load, sizes headers
 * over wide openings, puts a beam across every floor or roof that spans too
 * far, adds posts where a beam runs long, and carries every post and bearing
 * wall down through each storey to the ground. It works on a copy of the
 * house, re-reading the plan after each addition, and returns the result as
 * commands. Running it on a house it has framed changes nothing.
 *
 * Concept-stage sizes from rules of thumb (see `sizing.ts`): the engineer
 * still confirms every member. Millimetres.
 */

/** A beam must leave at least this much headroom under it for a doorway to fit. */
const HEADROOM_UNDER_BEAM_MM = 2100;
/** Beams up to this span are laminated timber; longer ones are steel. */
const LVL_PREFERRED_SPAN_MM = 5000;
/** Most posts a single beam is split into. */
const MAX_BEAM_SEGMENTS = 6;
/** Extra clear room kept around a post next to doors and panels. */
const POST_APPROACH_MARGIN_MM = 200;
/** A post sits on a wall when its centre is this close to the wall's face. */
const POST_ON_WALL_SLACK_MM = 100;
/** A beam or post stacked under another counts as directly below within this. */
const STACK_HELD_MM = 150;
/** Transfer beams under an unsupported run reach this far past it. */
const RUN_OVERLAP_MM = 300;
/** How far inside a roof edge the edge beam sits. */
const ROOF_EDGE_INSET_MM = 300;
const MAX_ROUNDS = 80;
const MAX_ADDED_ELEMENTS = 200;
const MIN_BEAM_LENGTH_MM = 800;

export interface FrameReport {
  /** Walls that were not marked load-bearing and now are. */
  wallsMarked: number;
  /** Headers added or resized over wide openings. */
  headers: number;
  beamsAdded: number;
  postsAdded: number;
  /** Existing beams and posts whose size, material or height changed. */
  resized: number;
  /** Findings the plan alone cannot settle, in plain words. */
  needsYou: string[];
  /** Choices left to the person: mostly how open a wall may be. */
  decisions: string[];
}

export interface FramePlan {
  commands: Command[];
  report: FrameReport;
  /** The house with every change applied. */
  model: HouseModel;
}

export interface FrameOptions {
  /** Only fix problems on this level (supports below it are still added). Whole house when omitted. */
  levelId?: string;
}

// ---------------------------------------------------------------------------
// Working copy
// ---------------------------------------------------------------------------

class Draft {
  elements: Record<string, HouseElement>;
  readonly added: HouseElement[] = [];
  readonly patches = new Map<string, Record<string, unknown>>();
  private readonly addedIds = new Set<string>();

  constructor(readonly base: HouseModel) {
    this.elements = { ...base.elements };
  }

  get model(): HouseModel {
    return { ...this.base, elements: this.elements };
  }

  add(element: HouseElement): void {
    this.added.push(element);
    this.addedIds.add(element.id);
    this.elements[element.id] = element;
  }

  patch(id: string, patch: Record<string, unknown>): void {
    const current = this.elements[id];
    if (!current) return;
    const next = { ...current, ...patch } as HouseElement;
    this.elements[id] = next;
    if (this.addedIds.has(id)) {
      const at = this.added.findIndex((el) => el.id === id);
      if (at >= 0) this.added[at] = next;
      return;
    }
    this.patches.set(id, { ...this.patches.get(id), ...patch });
  }
}

interface Snap {
  model: HouseModel;
  analysis: FramingAnalysis;
  ctx: FramingContext;
  levels: Level[];
  bearing: ReadonlySet<string>;
  bodies: Map<string, SpatialBody[]> | null;
}

function snapshot(model: HouseModel): Snap {
  const analysis = analyzeFraming(model);
  return {
    model,
    analysis,
    ctx: analysis.ctx,
    levels: analysis.ctx.levels,
    bearing: analysis.bearingWallIds,
    bodies: null,
  };
}

function levelIdx(snap: Snap, levelId: string): number {
  return snap.levels.findIndex((l) => l.id === levelId);
}

function carriesOn(snap: Snap, levelId: string): BeamLoad {
  return storeysAboveCtx(snap.ctx, levelId) > 0 ? "floor" : "roof";
}

// ---------------------------------------------------------------------------
// Small geometry
// ---------------------------------------------------------------------------

function along(from: Point2, dir: Point2, mm: number): Point2 {
  return { x: from.x + dir.x * mm, y: from.y + dir.y * mm };
}

function cross(a: Point2, b: Point2): number {
  return a.x * b.y - a.y * b.x;
}

/** Position of `p` along a wall from its start, in millimetres. */
function alongWall(wall: WallElement, p: Point2): number {
  return projectPointOnSegment(p, wall.a, wall.b).offsetMm;
}

function inOpening(snap: Snap, wall: WallElement, p: Point2, marginMm: number): boolean {
  const at = alongWall(wall, p);
  return (snap.ctx.openings.get(wall.id) ?? []).some(
    (o) => at > o.offsetMm - marginMm && at < o.offsetMm + o.widthMm + marginMm,
  );
}

// ---------------------------------------------------------------------------
// Members: posts and beams
// ---------------------------------------------------------------------------

function postSpec(snap: Snap, index: number): { sizeMm: number; heightMm: number; material: "timber" | "steel" } {
  const level = snap.levels[index]!;
  const above = storeysAboveCtx(snap.ctx, level.id);
  const timber = minPostSizeMm("timber", level.heightMm, above);
  if (timber <= 190) return { sizeMm: timber, heightMm: level.heightMm, material: "timber" };
  return { sizeMm: minPostSizeMm("steel", level.heightMm, above), heightMm: level.heightMm, material: "steel" };
}

function makePost(snap: Snap, index: number, position: Point2): PostElement {
  const spec = postSpec(snap, index);
  return {
    id: createId("post"),
    kind: "post",
    systemId: "structure",
    levelId: snap.levels[index]!.id,
    name: "Post",
    position,
    sizeMm: spec.sizeMm,
    heightMm: spec.heightMm,
    material: spec.material,
  };
}

interface BeamSizing {
  material: "lvl" | "steel";
  widthMm: number;
  depthMm: number;
}

/** Material and section for a beam whose longest clear run is `spanMm`, or null when none fits under the ceiling. */
function chooseBeamSizing(level: Level, carries: BeamLoad, spanMm: number): BeamSizing | null {
  const maxDepth = level.heightMm - HEADROOM_UNDER_BEAM_MM;
  const materials: ("lvl" | "steel")[] = spanMm <= LVL_PREFERRED_SPAN_MM ? ["lvl", "steel"] : ["steel"];
  for (const material of materials) {
    if (spanMm > absoluteMaxBeamSpanMm(material)) continue;
    const depthMm = minBeamDepthMm(material, spanMm, carries);
    if (depthMm > maxDepth) continue;
    return { material, widthMm: Math.max(DEFAULTS.beamWidthMm, MIN_BEAM_WIDTH_MM[material]), depthMm };
  }
  return null;
}

function maxBeamDepth(level: Level): number {
  return level.heightMm - HEADROOM_UNDER_BEAM_MM;
}

// ---------------------------------------------------------------------------
// Where a post may stand
// ---------------------------------------------------------------------------

/**
 * How much a search for a spot keeps clear: 2 avoids furniture, fixtures and
 * service runs, 1 avoids furniture and fixtures only, 0 avoids only doorways,
 * stairs and the panel.
 */
type Strictness = 0 | 1 | 2;
const STRICTNESS_ORDER: Strictness[] = [2, 1, 0];

const HARD_CATEGORIES = new Set(["clearance.door-passage", "clearance.door-swing", "clearance.electrical-panel"]);
const SOFT_CATEGORIES = new Set(["solid.furnishing", "solid.fixture", "solid.hvac-equipment"]);
const SERVICE_CATEGORIES = new Set(["service.hvac", "service.plumbing"]);

function bodiesOn(snap: Snap, levelId: string): SpatialBody[] {
  if (!snap.bodies) {
    const map = new Map<string, SpatialBody[]>();
    for (const body of spatialBodiesFor(snap.model)) {
      if (!HARD_CATEGORIES.has(body.category) && !SOFT_CATEGORIES.has(body.category) && !SERVICE_CATEGORIES.has(body.category)) continue;
      addToGroup(map, body.levelId, body);
    }
    snap.bodies = map;
  }
  return snap.bodies.get(levelId) ?? [];
}

/**
 * Can a post of `sizeMm` stand at `pos` without landing in a stairwell, a
 * doorway, a door's swing, the working space of the panel, or (when `strict`)
 * on furniture and fixtures.
 */
function postClear(snap: Snap, index: number, pos: Point2, sizeMm: number, strict: Strictness): boolean {
  const level = snap.levels[index]!;
  for (const room of snap.ctx.rooms.get(level.id) ?? []) {
    if (room.roomType !== "stair" && room.roomType !== "elevator") continue;
    if (pointInPolygon(pos, room.polygon) || distanceToPolygonBoundary(pos, room.polygon) < sizeMm / 2 + 150) return false;
  }
  for (const wall of snap.ctx.walls.get(level.id) ?? []) {
    if (distanceToSegment(pos, wall.a, wall.b) > wall.thicknessMm / 2 + sizeMm / 2 + 50) continue;
    if (inOpening(snap, wall, pos, sizeMm / 2 + 100)) return false;
  }
  const make = (width: number): SpatialBody => ({
    id: "auto-post",
    elementId: "auto-post",
    levelId: level.id,
    category: "structure.post",
    label: "post",
    footprint: rectangleFootprint(pos, width, width),
    zMinMm: level.elevationMm,
    zMaxMm: level.elevationMm + level.heightMm,
  });
  const wide = make(sizeMm + 2 * POST_APPROACH_MARGIN_MM);
  const plain = make(sizeMm);
  for (const body of bodiesOn(snap, level.id)) {
    if (HARD_CATEGORIES.has(body.category)) {
      if (prismsOverlap(wide, body, 0)) return false;
    } else if (SERVICE_CATEGORIES.has(body.category)) {
      if (strict >= 2 && prismsOverlap(plain, body, 8)) return false;
    } else if (strict >= 1 && prismsOverlap(plain, body, 15)) return false;
  }
  return true;
}

/** Does a beam of this section run clear of pipes and ducts on its level? */
function beamClear(snap: Snap, index: number, a: Point2, b: Point2, sizing: BeamSizing): boolean {
  const level = snap.levels[index]!;
  const top = level.elevationMm + level.heightMm;
  const body: SpatialBody = {
    id: "auto-beam",
    elementId: "auto-beam",
    levelId: level.id,
    category: "structure.beam",
    label: "beam",
    footprint: segmentFootprint(a, b, sizing.widthMm),
    zMinMm: top - sizing.depthMm,
    zMaxMm: top,
  };
  return !bodiesOn(snap, level.id).some((other) => SERVICE_CATEGORIES.has(other.category) && prismsOverlap(body, other, 8));
}

// ---------------------------------------------------------------------------
// Load path: carry a post down to the ground
// ---------------------------------------------------------------------------

/** Members added, and walls promoted to bearing, to make one change hold together. */
interface Trial {
  adds: (BeamElement | PostElement)[];
  promote: string[];
}

const emptyTrial = (): Trial => ({ adds: [], promote: [] });
const cloneTrial = (t: Trial): Trial => ({ adds: [...t.adds], promote: [...t.promote] });

/** Something holds `pos` on this level: a bearing wall, or a post right under it. */
function heldBelow(snap: Snap, levelId: string, pos: Point2, trial: Trial): "held" | WallElement | null {
  let promotable: WallElement | null = null;
  for (const wall of snap.ctx.walls.get(levelId) ?? []) {
    if (distanceToSegment(pos, wall.a, wall.b) > wall.thicknessMm / 2 + POST_ON_WALL_SLACK_MM) continue;
    if (inOpening(snap, wall, pos, 100)) continue;
    if (snap.bearing.has(wall.id) || trial.promote.includes(wall.id)) return "held";
    if (!promotable) promotable = wall;
  }
  const posts = [...(snap.ctx.posts.get(levelId) ?? []), ...trial.adds.filter((el): el is PostElement => isPost(el) && el.levelId === levelId)];
  if (posts.some((p) => distance(p.position, pos) <= STACK_HELD_MM)) return "held";
  return promotable;
}

/** Held the way the load path check reads it: any bearing wall, beam or post within reach. */
function heldByLoadPath(snap: Snap, levelId: string, p: Point2): boolean {
  for (const wall of snap.ctx.walls.get(levelId) ?? []) {
    if (snap.bearing.has(wall.id) && distanceToSegment(p, wall.a, wall.b) <= LOAD_PATH_TOLERANCE_MM + wall.thicknessMm / 2) return true;
  }
  for (const beam of snap.ctx.beams.get(levelId) ?? []) {
    if (distanceToSegment(p, beam.a, beam.b) <= LOAD_PATH_TOLERANCE_MM) return true;
  }
  return (snap.ctx.posts.get(levelId) ?? []).some((post) => distance(p, post.position) <= LOAD_PATH_TOLERANCE_MM);
}

/** Stretches of a bearing wall with nothing under them on the level below. */
function unsupportedRuns(snap: Snap, wall: WallElement, belowId: string): [number, number][] {
  const length = distance(wall.a, wall.b);
  if (length < 1) return [];
  const steps = Math.max(1, Math.ceil(length / LOAD_PATH_SAMPLE_SPACING_MM));
  const step = length / steps;
  const dir = segmentDirection(wall.a, wall.b);
  const runs: [number, number][] = [];
  let start = -1;
  for (let i = 0; i < steps; i += 1) {
    const held = heldByLoadPath(snap, belowId, along(wall.a, dir, (i + 0.5) * step));
    if (!held && start < 0) start = i * step;
    if (held && start >= 0) {
      runs.push([start, i * step]);
      start = -1;
    }
  }
  if (start >= 0) runs.push([start, length]);
  return runs.filter(([s, e]) => e - s > LOAD_PATH_TOLERANCE_MM);
}

/** A wall can take a load from above when it is long enough and something holds it up all along. */
function canCarry(snap: Snap, index: number, wall: WallElement): boolean {
  if (distance(wall.a, wall.b) < 900) return false;
  if (index === 0) return true;
  return unsupportedRuns(snap, wall, snap.levels[index - 1]!.id).length === 0;
}

/**
 * Carry a load standing at `pos` on level `fromIndex` down to the ground:
 * on each level below, land on a bearing wall (promoting a wall under it when
 * that wall is itself held up), or on a post stacked directly beneath.
 * Returns false when a post would have to stand somewhere it cannot.
 */
function planStack(snap: Snap, fromIndex: number, pos: Point2, trial: Trial, strict: Strictness): boolean {
  for (let j = fromIndex - 1; j >= 0; j -= 1) {
    const level = snap.levels[j]!;
    const found = heldBelow(snap, level.id, pos, trial);
    if (found === "held") return true;
    if (found && canCarry(snap, j, found)) {
      trial.promote.push(found.id);
      return true;
    }
    const spec = postSpec(snap, j);
    if (!postClear(snap, j, pos, spec.sizeMm, strict)) return false;
    trial.adds.push(makePost(snap, j, pos));
  }
  return true;
}

// ---------------------------------------------------------------------------
// A beam on a line, with its posts
// ---------------------------------------------------------------------------

interface BeamEnd {
  point: Point2;
  needsPost: boolean;
}

/** Where a beam whose end is near `p` really lands: on the bearing wall it meets, or on a post. */
function resolveEnd(snap: Snap, index: number, p: Point2, toward: Point2): BeamEnd {
  const level = snap.levels[index]!;
  const dir = segmentDirection(p, toward);
  let best: { t: number; wall: WallElement } | null = null;
  for (const wall of snap.ctx.walls.get(level.id) ?? []) {
    const w = { x: wall.b.x - wall.a.x, y: wall.b.y - wall.a.y };
    const wLen = Math.hypot(w.x, w.y);
    if (wLen < 1) continue;
    const denom = cross(dir, w);
    if (Math.abs(denom) < 0.3 * wLen) continue;
    const q = { x: wall.a.x - p.x, y: wall.a.y - p.y };
    const t = cross(q, w) / denom;
    const u = cross(q, dir) / denom;
    if (u < -0.02 || u > 1.02) continue;
    if (t < -(wall.thicknessMm / 2 + 300) || t > 150) continue;
    if (!best || Math.abs(t) < Math.abs(best.t)) best = { t, wall };
  }
  if (best) return { point: along(p, dir, best.t), needsPost: !snap.bearing.has(best.wall.id) };
  const onWall = (snap.ctx.walls.get(level.id) ?? []).some(
    (w) => snap.bearing.has(w.id) && distanceToSegment(p, w.a, w.b) <= w.thicknessMm / 2 + 250,
  );
  return { point: p, needsPost: !onWall };
}

interface Spot {
  pos: Point2;
  trial: Trial;
}

/** First position among `offsets` (along `dir` from `ideal`) where a post stands clear and carries down. */
function findPostSpot(
  snap: Snap,
  index: number,
  ideal: Point2,
  dir: Point2,
  offsets: number[],
  base: Trial,
  strict: Strictness,
): Spot | null {
  const spec = postSpec(snap, index);
  for (const offset of offsets) {
    const pos = along(ideal, dir, offset);
    if (!postClear(snap, index, pos, spec.sizeMm, strict)) continue;
    const trial = cloneTrial(base);
    trial.adds.push(makePost(snap, index, pos));
    if (planStack(snap, index, pos, trial, strict)) return { pos, trial };
  }
  return null;
}

/** A post spot as clear as can be found, relaxing what it keeps clear only when it must. */
function firstSpot(snap: Snap, index: number, ideal: Point2, dir: Point2, offsets: number[]): Spot | null {
  for (const strict of STRICTNESS_ORDER) {
    const spot = findPostSpot(snap, index, ideal, dir, offsets, emptyTrial(), strict);
    if (spot) return spot;
  }
  return null;
}

function inwardOffsets(): number[] {
  return [0, 100, 200, 300];
}

function straddleOffsets(halfMm: number): number[] {
  const out = [0];
  for (let step = 150; step <= halfMm; step += 150) out.push(step, -step);
  return out;
}

interface BeamPlan {
  trial: Trial;
  beam: BeamElement;
}

/**
 * A beam on level `index` from about `a` to about `b`, bearing at each end on
 * a load-bearing wall or a post, split by posts so no run passes what its
 * material reaches, with every post carried to the ground. Fewest posts win.
 */
function planBeamLine(snap: Snap, index: number, a: Point2, b: Point2, name: string, strict: Strictness): BeamPlan | null {
  const level = snap.levels[index]!;
  const endA = resolveEnd(snap, index, a, b);
  const endB = resolveEnd(snap, index, b, a);
  const total = distance(endA.point, endB.point);
  if (total < MIN_BEAM_LENGTH_MM) return null;
  const dir = segmentDirection(endA.point, endB.point);
  const carries = carriesOn(snap, level.id);

  let base = emptyTrial();
  let start = endA.point;
  let end = endB.point;
  if (endA.needsPost) {
    const spot = findPostSpot(snap, index, endA.point, dir, inwardOffsets(), base, strict);
    if (!spot) return null;
    base = spot.trial;
    start = spot.pos;
  }
  if (endB.needsPost) {
    const spot = findPostSpot(snap, index, endB.point, { x: -dir.x, y: -dir.y }, inwardOffsets(), base, strict);
    if (!spot) return null;
    base = spot.trial;
    end = spot.pos;
  }
  const length = distance(start, end);
  if (length < MIN_BEAM_LENGTH_MM) return null;

  for (let n = 1; n <= MAX_BEAM_SEGMENTS; n += 1) {
    const nominal = length / n;
    if (!chooseBeamSizing(level, carries, nominal * 1.1)) continue;
    let trial = cloneTrial(base);
    const cuts: number[] = [];
    let feasible = true;
    for (let i = 1; i < n; i += 1) {
      const ideal = along(start, dir, (length * i) / n);
      const spot = findPostSpot(snap, index, ideal, dir, straddleOffsets(Math.min(900, nominal * 0.2)), trial, strict);
      if (!spot) {
        feasible = false;
        break;
      }
      trial = spot.trial;
      cuts.push(distance(start, spot.pos));
    }
    if (!feasible) continue;
    const marks = [0, ...cuts.sort((p, q) => p - q), length];
    let longest = 0;
    for (let i = 1; i < marks.length; i += 1) longest = Math.max(longest, marks[i]! - marks[i - 1]!);
    const sizing = chooseBeamSizing(level, carries, longest);
    if (!sizing) continue;
    if (strict >= 2 && !beamClear(snap, index, start, end, sizing)) return null;
    const beam: BeamElement = {
      id: createId("beam"),
      kind: "beam",
      systemId: "structure",
      levelId: level.id,
      name,
      a: start,
      b: end,
      widthMm: sizing.widthMm,
      depthMm: sizing.depthMm,
      material: sizing.material,
    };
    trial.adds.push(beam);
    return { trial, beam };
  }
  return null;
}

/** A beam on a line, trying clear positions first and then any position. */
function planBeamAnyway(snap: Snap, index: number, a: Point2, b: Point2, name: string): BeamPlan | null {
  for (const strict of STRICTNESS_ORDER) {
    const plan = planBeamLine(snap, index, a, b, name, strict);
    if (plan) return plan;
  }
  return null;
}

/**
 * A beam across a floor or roof whose joists span too far: perpendicular to
 * the joists, near the middle of the worst span (shifted along it until the
 * beam and its posts can stand clear).
 */
function planSpanBeam(
  snap: Snap,
  index: number,
  span: RegionSpan,
  polygon: readonly Point2[],
  name: string,
): BeamPlan | null {
  const axis = span.axis;
  const perp = axis === "x" ? "y" : "x";
  const coordAlong = (p: Point2) => (axis === "x" ? p.x : p.y);
  const coordAcross = (p: Point2) => (axis === "x" ? p.y : p.x);
  const s = Math.min(coordAlong(span.from), coordAlong(span.to));
  const e = Math.max(coordAlong(span.from), coordAlong(span.to));
  const across0 = coordAcross(span.from);
  const limit = span.limitMm;
  const parts = Math.max(2, Math.ceil((e - s) / limit));
  const lo = Math.max(s + 600, e - (parts - 1) * limit);
  const hi = Math.min(s + limit, e - 600);
  const ideal = Math.min(Math.max(s + (e - s) / parts, lo), Math.max(lo, hi));
  const candidates: number[] = [];
  if (hi >= lo) {
    for (let step = 0; ideal + step <= hi + 1e-6 || ideal - step >= lo - 1e-6; step += 150) {
      if (ideal + step <= hi + 1e-6) candidates.push(ideal + step);
      if (step > 0 && ideal - step >= lo - 1e-6) candidates.push(ideal - step);
    }
  } else candidates.push((s + e) / 2);

  const lines: [Point2, Point2][] = [];
  for (const p of candidates) {
    const intervals = intervalsInside(polygon, perp, p);
    const hit = intervals.find(([i0, i1]) => across0 >= i0 - 1 && across0 <= i1 + 1) ??
      intervals.reduce<[number, number] | null>(
        (best, iv) => (!best || Math.abs((iv[0] + iv[1]) / 2 - across0) < Math.abs((best[0] + best[1]) / 2 - across0) ? iv : best),
        null,
      );
    if (!hit || hit[1] - hit[0] < 1200) continue;
    const at = (across: number): Point2 => (axis === "x" ? { x: p, y: across } : { x: across, y: p });
    lines.push([at(hit[0]), at(hit[1])]);
  }
  for (const strict of STRICTNESS_ORDER) {
    for (const [a, b] of lines) {
      const plan = planBeamLine(snap, index, a, b, name, strict);
      if (plan) return plan;
    }
  }
  return null;
}

// ---------------------------------------------------------------------------
// Headers
// ---------------------------------------------------------------------------

type Opening = DoorElement | WindowElement;

function headOf(opening: Opening): number {
  return isDoor(opening) ? opening.heightMm : opening.sillHeightMm + opening.heightMm;
}

function lintelProblem(wall: WallElement, opening: Opening, lintel: Lintel): boolean {
  if (lintel.depthMm < minLintelDepthMm(lintel.material, opening.widthMm)) return true;
  if (lintel.bearingMm < LINTEL_MIN_BEARING_MM) return true;
  const length = distance(wall.a, wall.b);
  if (opening.offsetMm - lintel.bearingMm < -1 || opening.offsetMm + opening.widthMm + lintel.bearingMm > length + 1) return true;
  return headOf(opening) + lintel.depthMm > wall.heightMm;
}

/** "ok" when the opening's header already holds, a new header when one fits, null when none can. */
function lintelFix(wall: WallElement, opening: Opening): "ok" | Lintel | null {
  const existing = opening.lintel;
  if (existing && !lintelProblem(wall, opening, existing)) return "ok";
  const order: Lintel["material"][] = [];
  if (existing && existing.material !== "concrete") order.push(existing.material);
  for (const material of ["lvl", "steel"] as const) if (!order.includes(material)) order.push(material);
  for (const material of order) {
    const candidate = sizedLintel(opening.widthMm, material);
    if (!lintelProblem(wall, opening, candidate)) return candidate;
  }
  return null;
}

// ---------------------------------------------------------------------------
// The planner
// ---------------------------------------------------------------------------

interface Run {
  draft: Draft;
  scope: string | undefined;
  /** Items a change was tried on and could not be made: skipped from then on. */
  failed: Set<string>;
}

const inScope = (run: Run, levelId: string) => !run.scope || run.scope === levelId;

function applyTrial(run: Run, trial: Trial): void {
  for (const wallId of trial.promote) run.draft.patch(wallId, { isLoadBearing: true });
  for (const el of trial.adds) run.draft.add(el);
}

/** Patch what exists: bearing flags, headers, post size and height, beam section. */
function stepExisting(run: Run, snap: Snap): boolean {
  let changed = false;
  const { draft } = run;

  for (const requirement of snap.analysis.requirements) {
    const wall = snap.model.elements[requirement.wallId];
    if (!wall || !isWall(wall) || wall.isLoadBearing || !inScope(run, wall.levelId)) continue;
    draft.patch(wall.id, { isLoadBearing: true });
    changed = true;
  }

  for (const wall of Object.values(snap.model.elements)) {
    if (!isWall(wall) || !snap.bearing.has(wall.id) || !inScope(run, wall.levelId)) continue;
    for (const opening of snap.ctx.openings.get(wall.id) ?? []) {
      if (opening.widthMm <= LINTEL_REQUIRED_OVER_MM) continue;
      const key = `lintel:${opening.id}`;
      if (run.failed.has(key)) continue;
      const fix = lintelFix(wall, opening);
      if (fix === "ok") continue;
      if (!fix) {
        run.failed.add(key);
        continue;
      }
      draft.patch(opening.id, { lintel: fix });
      changed = true;
    }
  }

  for (const post of Object.values(snap.model.elements).filter(isPost)) {
    if (!inScope(run, post.levelId)) continue;
    const index = levelIdx(snap, post.levelId);
    const level = snap.levels[index];
    if (!level) continue;
    const patch: Record<string, unknown> = {};
    const height = Math.abs(post.heightMm - level.heightMm) > 1 ? level.heightMm : post.heightMm;
    if (height !== post.heightMm) patch.heightMm = height;
    const need = minPostSizeMm(post.material, height, storeysAboveCtx(snap.ctx, post.levelId));
    if (post.sizeMm < need) patch.sizeMm = need;
    if (Object.keys(patch).length > 0) {
      draft.patch(post.id, patch);
      changed = true;
    }
  }

  for (const beam of Object.values(snap.model.elements).filter(isBeam)) {
    if (!inScope(run, beam.levelId)) continue;
    const level = snap.levels[levelIdx(snap, beam.levelId)];
    if (!level) continue;
    const patch: Record<string, unknown> = {};
    const minWidth = MIN_BEAM_WIDTH_MM[beam.material];
    if (beam.widthMm < minWidth) patch.widthMm = Math.max(DEFAULTS.beamWidthMm, minWidth);
    const gaps = beamGaps(snap, beam);
    if (gaps.longest <= absoluteMaxBeamSpanMm(beam.material)) {
      const need = minBeamDepthMm(beam.material, gaps.longest, carriesOn(snap, beam.levelId));
      if (beam.depthMm < need && need <= maxBeamDepth(level)) patch.depthMm = need;
    }
    if (Object.keys(patch).length > 0) {
      draft.patch(beam.id, patch);
      changed = true;
    }
  }
  return changed;
}

/** Clear runs along a beam between its posts and the bearing walls it crosses, read the way the validator does. */
function beamGaps(snap: Snap, beam: BeamElement): BeamGaps {
  return beamSupportGaps(
    beam,
    (snap.ctx.walls.get(beam.levelId) ?? []).filter((wall) => snap.bearing.has(wall.id)),
    snap.ctx.posts.get(beam.levelId) ?? [],
  );
}

/** Fix one existing beam: bear its ends, and break or upgrade it until its span and section hold. */
function stepBeams(run: Run, snap: Snap): boolean {
  const { draft } = run;
  beams: for (const beam of Object.values(snap.model.elements).filter(isBeam)) {
    if (!inScope(run, beam.levelId)) continue;
    const key = `beam:${beam.id}`;
    if (run.failed.has(key)) continue;
    const index = levelIdx(snap, beam.levelId);
    const level = snap.levels[index];
    if (!level) continue;
    const dir = segmentDirection(beam.a, beam.b);

    for (const [point, inward] of [
      [beam.a, dir],
      [beam.b, { x: -dir.x, y: -dir.y }],
    ] as [Point2, Point2][]) {
      if (beamEndSupported(snap.model, snap.bearing, beam, point)) continue;
      const spot = firstSpot(snap, index, point, inward, inwardOffsets());
      if (!spot) {
        run.failed.add(key);
        continue beams;
      }
      applyTrial(run, spot.trial);
      return true;
    }

    const gaps = beamGaps(snap, beam);
    const carries = carriesOn(snap, beam.levelId);
    const tooLong = gaps.longest > absoluteMaxBeamSpanMm(beam.material);
    const need = minBeamDepthMm(beam.material, gaps.longest, carries);
    const tooShallow = !tooLong && beam.depthMm < need && need > maxBeamDepth(level);
    if (!tooLong && !tooShallow) continue;

    // Only ever move to a stronger material than the one drawn.
    for (const material of ["lvl", "steel"] as const) {
      if (absoluteMaxBeamSpanMm(material) <= absoluteMaxBeamSpanMm(beam.material)) continue;
      if (gaps.longest > absoluteMaxBeamSpanMm(material)) continue;
      const depthMm = minBeamDepthMm(material, gaps.longest, carries);
      if (depthMm > maxBeamDepth(level)) continue;
      draft.patch(beam.id, { material, depthMm, widthMm: Math.max(beam.widthMm, MIN_BEAM_WIDTH_MM[material]) });
      return true;
    }

    const [g0, g1] = gaps.longestAt;
    const ideal = along(beam.a, dir, (g0 + g1) / 2);
    const offsets = straddleOffsets(Math.min(600, gaps.longest * 0.2));
    const spot = firstSpot(snap, index, ideal, dir, offsets);
    if (!spot) {
      run.failed.add(key);
      continue;
    }
    applyTrial(run, spot.trial);
    return true;
  }
  return false;
}

/** Put a beam across the first floor or roof that spans too far. */
function stepSpans(run: Run, snap: Snap): boolean {
  const targets: { key: string; levelId: string; span: RegionSpan; polygon: readonly Point2[]; name: string }[] = [];
  for (const level of snap.levels) {
    if (!inScope(run, level.id)) continue;
    for (const span of floorSpans(snap.model, level.id, snap.analysis)) {
      const room = snap.model.elements[span.roomId] as RoomElement | undefined;
      if (span.ok || !room) continue;
      targets.push({ key: `floor:${span.roomId}`, levelId: level.id, span, polygon: room.polygon, name: "Floor beam" });
    }
  }
  for (const span of roofSpans(snap.model, snap.analysis)) {
    if (span.ok || !inScope(run, span.levelId)) continue;
    const roof = snap.model.elements[span.roofId];
    if (!roof || roof.kind !== "roof") continue;
    targets.push({ key: `roof:${span.roofId}`, levelId: span.levelId, span, polygon: roof.polygon, name: "Roof beam" });
  }
  for (const target of targets) {
    if (run.failed.has(target.key)) continue;
    const plan = planSpanBeam(snap, levelIdx(snap, target.levelId), target.span, target.polygon, target.name);
    if (!plan) {
      run.failed.add(target.key);
      continue;
    }
    applyTrial(run, plan.trial);
    return true;
  }
  return false;
}

/** Carry existing posts and bearing walls above the ground down to something that holds them. */
function stepLoadPath(run: Run, snap: Snap): boolean {
  for (let index = 1; index < snap.levels.length; index += 1) {
    const level = snap.levels[index]!;
    const below = snap.levels[index - 1]!;
    if (!inScope(run, level.id)) continue;

    for (const wall of snap.ctx.walls.get(level.id) ?? []) {
      if (!snap.bearing.has(wall.id)) continue;
      const key = `wall:${wall.id}`;
      if (run.failed.has(key)) continue;
      const runs = unsupportedRuns(snap, wall, below.id);
      if (runs.length === 0) continue;
      const longest = runs.reduce((w, r) => (r[1] - r[0] > w[1] - w[0] ? r : w), runs[0]!);
      const length = distance(wall.a, wall.b);
      const dir = segmentDirection(wall.a, wall.b);
      const a = along(wall.a, dir, Math.max(0, longest[0] - RUN_OVERLAP_MM));
      const b = along(wall.a, dir, Math.min(length, longest[1] + RUN_OVERLAP_MM));
      const plan = planBeamAnyway(snap, index - 1, a, b, "Transfer beam");
      if (!plan) {
        run.failed.add(key);
        continue;
      }
      applyTrial(run, plan.trial);
      return true;
    }

    for (const post of snap.ctx.posts.get(level.id) ?? []) {
      const key = `post:${post.id}`;
      if (run.failed.has(key) || heldByLoadPath(snap, below.id, post.position)) continue;
      const trial = STRICTNESS_ORDER.map((strict) => {
        const attempt = emptyTrial();
        return planStack(snap, index, post.position, attempt, strict) ? attempt : null;
      }).find((attempt) => attempt !== null);
      if (!trial) {
        run.failed.add(key);
        continue;
      }
      applyTrial(run, trial);
      return true;
    }
  }
  return false;
}

/** Support the cut edge of a stairwell and any roof edge that floats. */
function stepEdges(run: Run, snap: Snap): boolean {
  for (const opening of stairOpenings(snap.model, snap.analysis)) {
    const key = `stair:${opening.roomId}`;
    if (opening.unsupportedEdges.length === 0 || run.failed.has(key)) continue;
    if (!inScope(run, opening.levelId) && !inScope(run, opening.supportLevelId)) continue;
    const worst = opening.unsupportedEdges.reduce((w, e) => (e.unsupportedMm > w.unsupportedMm ? e : w), opening.unsupportedEdges[0]!);
    const dir = segmentDirection(worst.a, worst.b);
    const from = Math.max(0, distance(worst.a, worst.unsupportedAt) - RUN_OVERLAP_MM);
    const to = Math.min(worst.lengthMm, distance(worst.a, worst.unsupportedAt) + worst.unsupportedMm + RUN_OVERLAP_MM);
    const plan = planBeamAnyway(snap, levelIdx(snap, opening.supportLevelId), along(worst.a, dir, from), along(worst.a, dir, to), "Stairwell beam");
    if (!plan) {
      run.failed.add(key);
      continue;
    }
    applyTrial(run, plan.trial);
    return true;
  }

  for (const edge of roofEdgeSupport(snap.model, snap.analysis)) {
    const key = `roofedge:${edge.roofId}`;
    if (edge.ok || !edge.worst || run.failed.has(key) || !inScope(run, edge.levelId)) continue;
    const roof = snap.model.elements[edge.roofId];
    if (!roof || roof.kind !== "roof") continue;
    const { worst } = edge;
    const dir = segmentDirection(worst.a, worst.b);
    const mid = along(worst.a, dir, worst.lengthMm / 2);
    const normal = { x: -dir.y, y: dir.x };
    const inside = pointInPolygon(along(mid, normal, 50), roof.polygon) ? normal : { x: -normal.x, y: -normal.y };
    const startAt = distance(worst.a, worst.unsupportedAt);
    let done = false;
    for (const inset of [ROOF_EDGE_INSET_MM, 2 * ROOF_EDGE_INSET_MM]) {
      const a = along(along(worst.a, dir, startAt), inside, inset);
      const b = along(along(worst.a, dir, Math.min(worst.lengthMm, startAt + worst.unsupportedMm)), inside, inset);
      const plan = planBeamAnyway(snap, levelIdx(snap, edge.levelId), a, b, "Roof edge beam");
      if (!plan) continue;
      applyTrial(run, plan.trial);
      done = true;
      break;
    }
    if (done) return true;
    run.failed.add(key);
  }
  return false;
}

/** Read what the plan demands and draw the structure that meets it. */
export function planFrame(model: HouseModel, options: FrameOptions = {}): FramePlan {
  const draft = new Draft(model);
  const empty: FrameReport = {
    wallsMarked: 0, headers: 0, beamsAdded: 0, postsAdded: 0, resized: 0, needsYou: [], decisions: [],
  };
  if (options.levelId && !model.levels.some((l) => l.id === options.levelId)) {
    return { commands: [], report: empty, model };
  }
  const run: Run = { draft, scope: options.levelId, failed: new Set() };

  for (let round = 0; round < MAX_ROUNDS; round += 1) {
    if (draft.added.length >= MAX_ADDED_ELEMENTS) break;
    const snap = snapshot(draft.model);
    if (stepExisting(run, snap)) continue;
    if (stepBeams(run, snap)) continue;
    if (stepSpans(run, snap)) continue;
    if (stepLoadPath(run, snap)) continue;
    if (stepEdges(run, snap)) continue;
    break;
  }

  const final = draft.model;
  return { commands: commandsOf(draft), report: reportOf(model, draft, options.levelId), model: final };
}

function differs(before: unknown, after: unknown): boolean {
  return JSON.stringify(before) !== JSON.stringify(after);
}

function commandsOf(draft: Draft): Command[] {
  const update: { id: string; patch: Record<string, unknown> }[] = [];
  for (const [id, patch] of draft.patches) {
    const original = draft.base.elements[id] as unknown as Record<string, unknown> | undefined;
    if (!original) continue;
    const changed: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(patch)) if (differs(original[key], value)) changed[key] = value;
    if (Object.keys(changed).length > 0) update.push({ id, patch: changed });
  }
  if (draft.added.length === 0 && update.length === 0) return [];
  return [
    {
      type: "elements.batch",
      payload: { add: draft.added, ...(update.length > 0 ? { update } : {}) },
    },
  ];
}

function reportOf(model: HouseModel, draft: Draft, levelId: string | undefined): FrameReport {
  const report: FrameReport = {
    wallsMarked: 0, headers: 0, beamsAdded: 0, postsAdded: 0, resized: 0, needsYou: [], decisions: [],
  };
  for (const el of draft.added) {
    if (isBeam(el)) report.beamsAdded += 1;
    else if (isPost(el)) report.postsAdded += 1;
  }
  for (const [id, patch] of draft.patches) {
    const original = model.elements[id];
    if (!original) continue;
    if (isWall(original) && patch.isLoadBearing === true && !original.isLoadBearing) report.wallsMarked += 1;
    else if ((isDoor(original) || isWindow(original)) && patch.lintel) report.headers += 1;
    else if (isBeam(original) || isPost(original)) report.resized += 1;
  }
  const remaining = buildingFindings("structure")(draft.model).filter((issue) => !levelId || !issue.levelId || issue.levelId === levelId);
  const seen = new Set<string>();
  for (const issue of remaining) {
    if (issue.code === "struct.lateral.bracing") {
      report.decisions.push(issue.message);
      continue;
    }
    if (issue.severity !== "error") continue;
    if (seen.has(issue.message)) continue;
    seen.add(issue.message);
    report.needsYou.push(issue.message);
  }
  report.needsYou = report.needsYou.slice(0, 4);
  report.decisions = report.decisions.slice(0, 3);
  return report;
}

/** The plan as commands: apply them in order to frame the structure. */
export function autoFrame(model: HouseModel, options: FrameOptions = {}): Command[] {
  return planFrame(model, options).commands;
}

/** Plain-language result for the person and the assistant. */
export function frameSummary(report: FrameReport): string {
  const parts: string[] = [];
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  if (report.wallsMarked) parts.push(`${plural(report.wallsMarked, "wall now carries", "walls now carry")} the floor or roof above`);
  if (report.headers) parts.push(`${plural(report.headers, "header", "headers")} sized over wide openings`);
  if (report.beamsAdded) parts.push(`${plural(report.beamsAdded, "beam", "beams")} added`);
  if (report.postsAdded) parts.push(`${plural(report.postsAdded, "post", "posts")} added`);
  if (report.resized) parts.push(`${plural(report.resized, "beam or post", "beams and posts")} resized`);
  const lead = parts.length > 0
    ? `Framed the structure: ${parts.join(", ")}.`
    : report.needsYou.length || report.decisions.length
      ? "No framing changes could be made automatically."
      : "The structure already holds together, so nothing needed to change.";
  const tail: string[] = [];
  if (report.needsYou.length > 0) tail.push(`Still needs a change to the plan: ${report.needsYou.join(" ")}`);
  if (report.decisions.length > 0) tail.push(`Left for you to decide: ${report.decisions.join(" ")}`);
  tail.push("Sizes follow concept-stage rules of thumb; an engineer confirms every member before building.");
  return [lead, ...tail].join(" ");
}
