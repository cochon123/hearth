import { addToGroup } from "@/systems/groups";
import type { Point2 } from "@/core/geometry/points";
import { pointInPolygon, polygonCentroid } from "@/core/geometry/polygons";
import { formatModelLength } from "@/core/geometry/units";
import type { BeamElement, PostElement, WallElement } from "@/core/model/elements";
import type { HouseModel } from "@/core/model/types";
import { deriveFoundation, type FoundationPlan } from "@/core/structure/foundation";
import {
  analyzeFraming,
  floorSpans,
  roofSpans,
  storeysAboveCtx,
  type BearingRequirement,
  type FloorSpan,
  type FramingAnalysis,
  type RegionSpan,
  type RoofSpan,
} from "@/core/structure/framing";
import { MIN_BEAM_WIDTH_MM, minBeamDepthMm, minPostSizeMm, type BeamLoad } from "@/core/structure/sizing";
import { beamSupportGaps } from "@/core/structure/beam-support";

/**
 * What the studio shows about structure, worked out once per model.
 *
 * The plan layer, the inspectors and the 3D view all read the same view, and
 * the model object only changes when the plan does, so keying on it keeps a
 * hover or a selection from re-running the analysis.
 */
export interface StructureView {
  analysis: FramingAnalysis;
  foundation: FoundationPlan;
  /** Room floor spans by level. */
  floors: Map<string, FloorSpan[]>;
  /** Roof spans by level. */
  roofs: Map<string, RoofSpan[]>;
  /** Walls that must carry load but are not marked, by level. */
  unmarked: Map<string, WallElement[]>;
}

const views = new WeakMap<HouseModel, StructureView>();

function group<T extends { levelId: string }>(items: T[]): Map<string, T[]> {
  const out = new Map<string, T[]>();
  for (const item of items) {
    addToGroup(out, item.levelId, item);
  }
  return out;
}

export function structureView(model: HouseModel): StructureView {
  const cached = views.get(model);
  if (cached) return cached;
  const analysis = analyzeFraming(model);
  const floors = new Map<string, FloorSpan[]>();
  for (const level of analysis.ctx.levels) floors.set(level.id, floorSpans(model, level.id, analysis));
  const unmarked: WallElement[] = [];
  for (const requirement of analysis.requirements) {
    const wall = model.elements[requirement.wallId];
    if (wall && wall.kind === "wall" && !(wall as WallElement).isLoadBearing) unmarked.push(wall as WallElement);
  }
  const view: StructureView = {
    analysis,
    foundation: deriveFoundation(model, analysis),
    floors,
    roofs: group(roofSpans(model, analysis)),
    unmarked: group(unmarked),
  };
  views.set(model, view);
  return view;
}

// ---------------------------------------------------------------------------
// Why a wall must carry load
// ---------------------------------------------------------------------------

export interface WallDuty {
  /** True when the plan needs this wall to carry load, whether or not it is marked. */
  required: boolean;
  /** Plain-language reason, present when `required`. */
  reason?: string;
}

const duties = new WeakMap<HouseModel, Map<string, WallDuty>>();

function joinNames(names: string[]): string {
  const unique = [...new Set(names)];
  if (unique.length <= 1) return unique[0] ?? "";
  if (unique.length === 2) return `${unique[0]} and ${unique[1]}`;
  return `${unique[0]}, ${unique[1]} and ${unique.length - 2} more`;
}

/** The rooms or the roof whose span goes past its limit without this wall. */
function spanReason(model: HouseModel, base: FramingAnalysis, wall: WallElement): string {
  const without = new Set(base.bearingWallIds);
  without.delete(wall.id);
  const trial: FramingAnalysis = { ...base, bearingWallIds: without };
  const floorTooLong = floorSpans(model, wall.levelId, trial).filter((s) => !s.ok);
  const roofTooLong = roofSpans(model, trial).filter((s) => s.levelId === wall.levelId && !s.ok);
  const parts: string[] = [];
  if (floorTooLong.length > 0) {
    const limit = formatModelLength(model, floorTooLong[0]!.limitMm, 1);
    const names = joinNames(floorTooLong.map((s) => (s.roomName ?? "room").toLowerCase()));
    parts.push(`Keeps the ${names} floor span under ${limit}`);
  }
  if (roofTooLong.length > 0) {
    parts.push(`${parts.length ? "and the" : "Keeps the"} roof span under ${formatModelLength(model, roofTooLong[0]!.limitMm, 1)}`);
  }
  return parts.length > 0 ? parts.join(" ") : "Shortens the floor or roof span it helps hold up";
}

function reasonFor(model: HouseModel, base: FramingAnalysis, wall: WallElement, requirement: BearingRequirement): string {
  const carriesFloor = storeysAboveCtx(base.ctx, wall.levelId) > 0;
  if (requirement.reason === "external") return carriesFloor ? "Carries the floor above and the roof" : "Holds up the roof";
  if (requirement.reason === "stacked") return "Carries the wall above it down to the ground";
  return spanReason(model, base, wall);
}

/**
 * Whether the plan needs this wall to carry load, and why. A wall that is
 * already marked is judged as if it were not, so the answer stays true
 * after it is marked (a wall added to shorten a span would otherwise look
 * optional the moment it is marked).
 */
export function wallDuty(model: HouseModel, wall: WallElement): WallDuty {
  let perModel = duties.get(model);
  if (!perModel) {
    perModel = new Map();
    duties.set(model, perModel);
  }
  const known = perModel.get(wall.id);
  if (known) return known;

  let base = structureView(model).analysis;
  let requirement = base.requirementById.get(wall.id);
  if (wall.isLoadBearing) {
    const unmarked: HouseModel = {
      ...model,
      elements: { ...model.elements, [wall.id]: { ...wall, isLoadBearing: false } },
    };
    base = analyzeFraming(unmarked);
    requirement = base.requirementById.get(wall.id);
  }
  const duty: WallDuty = requirement
    ? { required: true, reason: reasonFor(model, base, wall, requirement) }
    : { required: false };
  perModel.set(wall.id, duty);
  return duty;
}

// ---------------------------------------------------------------------------
// Joist arrows
// ---------------------------------------------------------------------------

export interface SpanArrow {
  id: string;
  a: Point2;
  b: Point2;
  spanMm: number;
  limitMm: number;
  ok: boolean;
  /** "floor" for a room's floor above, "roof" for the roof. */
  load: "floor" | "roof";
}

/**
 * The arrow for a governing span: it lies along the joists, from support to
 * support. Where the room's centre falls inside the same gap the arrow is
 * moved onto it, so the arrow sits in the middle of the room and not at the
 * edge of the strip the analysis happened to measure.
 */
export function spanArrow(id: string, span: RegionSpan, polygon: readonly Point2[]): SpanArrow {
  let { from, to } = span;
  const centre = polygonCentroid(polygon);
  if (pointInPolygon(centre, polygon)) {
    const alongLo = span.axis === "x" ? Math.min(from.x, to.x) : Math.min(from.y, to.y);
    const alongHi = span.axis === "x" ? Math.max(from.x, to.x) : Math.max(from.y, to.y);
    const c = span.axis === "x" ? centre.x : centre.y;
    if (c >= alongLo && c <= alongHi) {
      from = span.axis === "x" ? { x: alongLo, y: centre.y } : { x: centre.x, y: alongLo };
      to = span.axis === "x" ? { x: alongHi, y: centre.y } : { x: centre.x, y: alongHi };
    }
  }
  return { id, a: from, b: to, spanMm: span.spanMm, limitMm: span.limitMm, ok: span.spanMm <= span.limitMm, load: span.load };
}

// ---------------------------------------------------------------------------
// Recommended sizes
// ---------------------------------------------------------------------------

export interface BeamAdvice {
  /** Longest run between the posts and load-bearing walls it rests on. */
  clearSpanMm: number;
  carries: BeamLoad;
  minDepthMm: number;
  minWidthMm: number;
  deepEnough: boolean;
  wideEnough: boolean;
}

/** The size a beam needs for its longest clear run, by the same rule the checks use. */
export function beamAdvice(model: HouseModel, beam: BeamElement): BeamAdvice {
  const { analysis } = structureView(model);
  const { longest: clearSpanMm } = beamSupportGaps(
    beam,
    (analysis.ctx.walls.get(beam.levelId) ?? []).filter((wall) => analysis.bearingWallIds.has(wall.id)),
    analysis.ctx.posts.get(beam.levelId) ?? [],
  );
  const carries: BeamLoad = storeysAboveCtx(analysis.ctx, beam.levelId) > 0 ? "floor" : "roof";
  const minDepthMm = minBeamDepthMm(beam.material, clearSpanMm, carries);
  const minWidthMm = MIN_BEAM_WIDTH_MM[beam.material];
  return {
    clearSpanMm,
    carries,
    minDepthMm,
    minWidthMm,
    deepEnough: beam.depthMm >= minDepthMm,
    wideEnough: beam.widthMm >= minWidthMm,
  };
}

export interface PostAdvice {
  storeysAbove: number;
  minSizeMm: number;
  bigEnough: boolean;
}

export function postAdvice(model: HouseModel, post: PostElement): PostAdvice {
  const storeysAbove = storeysAboveCtx(structureView(model).analysis.ctx, post.levelId);
  const minSizeMm = minPostSizeMm(post.material, post.heightMm, storeysAbove);
  return { storeysAbove, minSizeMm, bigEnough: post.sizeMm >= minSizeMm };
}
