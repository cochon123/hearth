import { PLINTH } from "@hearth/look";
import type { Point2 } from "@/core/geometry/points";
import { pointAlongSegment, segmentNormal, projectPointOnSegment } from "@/core/geometry/segments";
import { findWallJoins, wallRunPolygon, type WallJoin } from "@/core/geometry/walls";
import type { WallElement } from "@/core/model/elements";
import { wallLeftNormal, type WallSide } from "@/systems/finishes/types";
import { FINISH_MATERIALS } from "@/systems/finishes/catalog";
import type { ExploreBuildContext, ExploreShellContext } from "../contracts";
import type { OpeningCut } from "@/three/geometry";
import { cutsOf, openingPlacements } from "./building-openings";
import { bandsBetween } from "./shapes";
import { signedPolygonArea } from "@/core/geometry/polygons";
import { planAt, type Pieces, type Surf, type V3 } from "./mesh";
import { classifyWall, houseCenter, levelRooms, levelWalls, wallLengthMm, type WallSides } from "./query";

const PLINTH_MM = PLINTH.heightMm;
const PLINTH_PROUD_MM = PLINTH.proudMm;
const SKIRT_PROUD_MM = 14;
const CORNICE_H_MM = 80;
const CORNICE_PROUD_MM = 22;

const CONCRETE = { look: PLINTH.look, color: FINISH_MATERIALS[PLINTH.look].defaultColor };
const WALL_CORE = { look: "wall-core" as const };

/** Whether edge `i` (from `a` to `b`) of a wall block's outline is an end of the block, not a face of the wall. */
export type EndEdge = (i: number, a: Point2, b: Point2) => boolean;

export function emitWallBox(
  pieces: Pieces,
  wall: WallElement,
  poly: Point2[],
  bottomMm: number,
  topMm: number,
  yBase: number,
  sides: WallSides,
  isGround: boolean,
  leftStack: ReturnType<ExploreBuildContext["finishes"]["surface"]>,
  rightStack: ReturnType<ExploreBuildContext["finishes"]["surface"]>,
  ctx: ExploreBuildContext,
  blockers: WallBlocker[],
  segments: { left?: ReturnType<NonNullable<ExploreBuildContext["finishes"]["wallSegments"]>>; right?: ReturnType<NonNullable<ExploreBuildContext["finishes"]["wallSegments"]>> },
  run: { startMm: number; endMm: number },
  joins: { atA?: WallJoin; atB?: WallJoin } | undefined,
  endEdge: EndEdge,
): void {
  const y0 = bottomMm < .5 ? yBase - .004 : yBase + bottomMm * 0.001;
  const y1 = yBase + topMm * 0.001;
  const leftN = wallLeftNormal(wall.a, wall.b);
  const core = pieces.surf({
    elementId: wall.id,
    levelId: ctx.level.id,
    layer: "wall",
    material: WALL_CORE,
    castShadow: true,
    receiveShadow: true,
  });

  // Top of every solid, and the soffit under a lintel. The floor hides the underside.
  addCap(core, poly, y1, 1);
  if (bottomMm > 0.5) addCap(core, poly, y0, -1);

  const areaPositive = ringArea(poly) >= 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const edgeN = segmentNormal(a, b);
    const outward = areaPositive ? { x: -edgeN.x, y: -edgeN.y } : edgeN;
    const towardLeft = outward.x * leftN.x + outward.y * leftN.y;
    const side: WallSide | "end" = endEdge(i, a, b) ? "end" : towardLeft > 0 ? "left" : "right";
    if (side === "end") {
      addUncoveredFace(core, a, b, y0, y1, outward, blockers);
      continue;
    }
    emitSide(pieces, wall, a, b, side, outward, bottomMm, topMm, yBase, sides, isGround, leftStack, rightStack, ctx, blockers, segments, run, joins);
  }
}

/** One face of a wall (the left or the right of the old wall, from `a` to `b`): the plinth under it where it is the outside of the ground floor, and its finish in bands, one stretch for each room it looks into. */
export function emitSide(
  pieces: Pieces,
  wall: WallElement,
  a: Point2,
  b: Point2,
  side: WallSide,
  outward: Point2,
  bottomMm: number,
  topMm: number,
  yBase: number,
  sides: WallSides,
  isGround: boolean,
  leftStack: ReturnType<ExploreBuildContext["finishes"]["surface"]>,
  rightStack: ReturnType<ExploreBuildContext["finishes"]["surface"]>,
  ctx: ExploreBuildContext,
  blockers: WallBlocker[],
  segments: { left?: ReturnType<NonNullable<ExploreBuildContext["finishes"]["wallSegments"]>>; right?: ReturnType<NonNullable<ExploreBuildContext["finishes"]["wallSegments"]>> },
  run: { startMm: number; endMm: number },
  joins: { atA?: WallJoin; atB?: WallJoin } | undefined,
): void {
  {
    const exterior = side === "left" ? sides.leftIsExterior : sides.rightIsExterior;
    const stack = side === "left" ? leftStack : rightStack;
    const finishFrom = bottomMm;
    if (isGround && exterior && bottomMm < 0.5) {
      const plinth = pieces.surf({
        elementId: wall.id, levelId: ctx.level.id, layer: "wall",
        material: CONCRETE, castShadow: true, receiveShadow: true,
      });
      addTrimProfile(plinth, wall, run.startMm, run.endMm, side, run.startMm < .5 ? joins?.atA : undefined, run.endMm > wallLengthMm(wall) - .5 ? joins?.atB : undefined, outward,
        yBase - PLINTH_MM * .001, yBase - .15, yBase + .001, PLINTH_PROUD_MM, PLINTH_PROUD_MM, -8);
    }
    if (topMm - finishFrom < 1) return;
    const offsetA = projectPointOnSegment(a, wall.a, wall.b).offsetMm;
    const offsetB = projectPointOnSegment(b, wall.a, wall.b).offsetMm;
    const spans = segments[side] ?? [{ fromMm: 0, toMm: wallLengthMm(wall), roomId: null, stack }];
    for (const [index, span] of spans.entries()) {
      const low = index === 0 ? -Infinity : span.fromMm;
      const high = index === spans.length - 1 ? Infinity : span.toMm;
      const delta = offsetB - offsetA;
      if (Math.abs(delta) < 0.5) continue;
      const t0 = Math.max(0, Math.min((low - offsetA) / delta, (high - offsetA) / delta));
      const t1 = Math.min(1, Math.max((low - offsetA) / delta, (high - offsetA) / delta));
      if (t1 - t0 < 1e-6) continue;
      const start = { x: a.x + (b.x - a.x) * t0, y: a.y + (b.y - a.y) * t0 };
      const end = { x: a.x + (b.x - a.x) * t1, y: a.y + (b.y - a.y) * t1 };
      const bands = bandsBetween(span.stack, finishFrom, topMm);
      for (const band of bands) {
        const face = pieces.surf({
          elementId: wall.id,
          surface: side,
          levelId: ctx.level.id,
          layer: "wall",
          material: { look: band.finish.materialId, color: band.finish.color },
          castShadow: true,
          receiveShadow: true,
        });
        // One outward skin on the wall face. A second coplanar face would shimmer.
        addUncoveredFace(face, start, end, band.fromMm < .5 ? yBase - .004 : yBase + band.fromMm * 0.001, yBase + band.toMm * 0.001, outward, blockers);
      }
    }
  }
}

/** Skirting and a small cornice on faces whose finish is not the outside envelope. */
export function buildTrim(ctx: ExploreShellContext, pieces: Pieces): void {
  const { model, level } = ctx;
  // where the doors and windows are: the building's cuts
  const placements = openingPlacements(ctx);
  const cuts = (wallId: string) => cutsOf(ctx, placements, wallId);
  const walls = levelWalls(model, level.id);
  const rooms = levelRooms(model, level.id);
  const center = houseCenter(rooms, walls);
  const joins = findWallJoins(walls);
  const yBase = level.elevationMm * 0.001;

  for (const wall of walls) {
    const length = wallLengthMm(wall);
    if (length < 20) continue;
    const sides = classifyWall(wall, rooms, center);
    const pair = joins.get(wall.id);
    const doorRanges = cuts(wall.id)
      .filter((cut) => cut.kind === "door" || cut.kind === "opening")
      .map((cut) => ({ offsetMm: cut.offsetMm, widthMm: cut.widthMm }));
    for (const side of ["left", "right"] as const) {
      const stack = ctx.finishes.surface(wall.id, side);
      if (stack[0]?.source === "envelope") continue;
      const interior = side === "left" ? sides.leftLooksIntoRoom || !sides.leftIsExterior : sides.rightLooksIntoRoom || !sides.rightIsExterior;
      if (!interior) continue;
      const normal = sideNormal(wall, side);
      const skirt = pieces.surf({
        elementId: wall.id,
        levelId: level.id,
        layer: "trim",
        material: { look: "skirting", color: "#f7f4ee" },
        castShadow: false,
        receiveShadow: true,
      });
      const cornice = pieces.surf({
        elementId: wall.id,
        levelId: level.id,
        layer: "trim",
        material: { look: "skirting", color: "#f7f4ee" },
        castShadow: false,
        receiveShadow: true,
      });
      const runs = runsMinus(length, doorRanges);
      for (const run of trimRuns(wall, walls, runs, normal, pair, cuts, 50)) {
        addTrimProfile(skirt, wall, run.start, run.end, side, run.joinA, run.joinB, normal, yBase + 0.002, yBase + 0.088, yBase + 0.1, SKIRT_PROUD_MM, 4);
      }
      // Cornice runs over door heads; only a full-height opening breaks it.
      const fullHeight = cuts(wall.id).filter(
        (cut) => (cut.kind === "door" || cut.kind === "opening") && cut.sillHeightMm < 1 && cut.heightMm > wall.heightMm - 80,
      );
      const topRuns = runsMinus(
        length,
        fullHeight.map((cut) => ({ offsetMm: cut.offsetMm, widthMm: cut.widthMm })),
      );
      const ceil = yBase + wall.heightMm * 0.001;
      for (const run of trimRuns(wall, walls, topRuns, normal, pair, cuts, wall.heightMm - 40)) {
        addTrimProfile(cornice, wall, run.start, run.end, side, run.joinA, run.joinB, normal, ceil - 0.004 - CORNICE_H_MM * 0.001, ceil - 0.004 - 0.062, ceil - 0.004, 5, CORNICE_PROUD_MM);
      }
    }
  }
}

interface TrimJoin extends WallJoin { coreOnly?: boolean }

function trimRuns(wall: WallElement, walls: WallElement[], runs: { start: number; end: number }[], normal: Point2, pair: { atA?: WallJoin; atB?: WallJoin } | undefined, cuts: (wallId: string) => OpeningCut[], heightMm: number) {
  const branches: { offset: number; join: TrimJoin }[] = [];
  for (const other of walls) {
    if (other.id === wall.id) continue;
    for (const [at, away] of [[other.a, other.b], [other.b, other.a]]) {
      const projection = projectPointOnSegment(at!, wall.a, wall.b);
      if (projection.distanceMm > 1.5 || projection.offsetMm < -.5 || projection.offsetMm > wallLengthMm(wall) + .5) continue;
      if ((away!.x - at!.x) * normal.x + (away!.y - at!.y) * normal.y <= 1) continue;
      const otherOffset = projectPointOnSegment(at!, other.a, other.b).offsetMm;
      if (other.heightMm < heightMm || cuts(other.id).some(cut => cut.offsetMm <= otherOffset + .5 && cut.offsetMm + cut.widthMm >= otherOffset - .5 && cut.sillHeightMm <= heightMm && cut.sillHeightMm + cut.heightMm >= heightMm)) continue;
      const coreOnly = heightMm > 100 && Math.abs(other.heightMm - wall.heightMm) > 1;
      branches.push({ offset: projection.offsetMm, join: { kind: coreOnly ? "tee" : "corner", a: other.a, b: other.b, thicknessMm: other.thicknessMm, coreOnly } });
    }
  }
  return runs.flatMap(run => {
    const cuts = [run.start, ...branches.map(b => b.offset).filter(offset => offset > run.start + .5 && offset < run.end - .5), run.end].sort((a, b) => a - b);
    return cuts.slice(1).map((end, i) => {
      const start = cuts[i]!;
      return { start, end, joinA: branches.find(b => Math.abs(b.offset - start) < 1.5)?.join ?? (start < .5 ? pair?.atA : undefined), joinB: branches.find(b => Math.abs(b.offset - end) < 1.5)?.join ?? (end > wallLengthMm(wall) - .5 ? pair?.atB : undefined) };
    });
  });
}

// Offset the joined wall footprint at each profile height. Each neighbouring
// board then shares the same mitre plane, rather than stopping short of a corner.
function addTrimProfile(surf: Surf, wall: WallElement, start: number, end: number, side: WallSide,
  joinA: TrimJoin | undefined, joinB: TrimJoin | undefined, normal: Point2,
  y0: number, midY: number, y1: number, front0: number, front1: number, backProud = 0): void {
  const edgeAt = (proud: number) => {
    const join = (j: TrimJoin | undefined) => j ? { ...j, thicknessMm: j.thicknessMm + (j.coreOnly ? 0 : proud * 2) } : undefined;
    const a = pointAlongSegment(wall.a, wall.b, start), b = pointAlongSegment(wall.a, wall.b, end);
    const ring = wallRunPolygon(a, b, wall.thicknessMm + proud * 2, 0, end - start, join(joinA), join(joinB));
    // The core helper's first edge is segmentNormal, opposite the finishes' left normal.
    return side === "right" ? [ring[0]!, ring[1]!] : [ring[3]!, ring[2]!];
  };
  const back = edgeAt(backProud);
  const section = (bottomY: number, topY: number, lowerProud: number, upperProud: number) => {
    const lower = edgeAt(lowerProud); const upper = edgeAt(upperProud);
    const a0 = planAt(back[0]!, bottomY); const b0 = planAt(back[1]!, bottomY);
    const a1 = planAt(back[0]!, topY); const b1 = planAt(back[1]!, topY);
    const af0 = planAt(lower[0]!, bottomY); const bf0 = planAt(lower[1]!, bottomY);
    const af1 = planAt(upper[0]!, topY); const bf1 = planAt(upper[1]!, topY);
    const out: V3 = [normal.x, 0, normal.y];
    surf.oriented(af0, bf0, bf1, af1, out);
    surf.oriented(a0, a1, b1, b0, [-normal.x, 0, -normal.y]);
    surf.oriented(a1, af1, bf1, b1, [0, 1, 0]);
    surf.oriented(a0, b0, bf0, af0, [0, -1, 0]);
    const dx = back[1]!.x - back[0]!.x; const dy = back[1]!.y - back[0]!.y;
    surf.oriented(a0, af0, af1, a1, [-dx, 0, -dy]);
    surf.oriented(b0, b1, bf1, bf0, [dx, 0, dy]);
  };
  section(y0, midY, front0, Math.max(front0, front1));
  section(midY, y1, Math.max(front0, front1), front1);
}

function sideNormal(wall: WallElement, side: WallSide): Point2 {
  const n = wallLeftNormal(wall.a, wall.b);
  return side === "left" ? n : { x: -n.x, y: -n.y };
}

function runsMinus(length: number, openings: { offsetMm: number; widthMm: number }[]): { start: number; end: number }[] {
  const sorted = openings
    .map((o) => ({ start: Math.max(0, o.offsetMm), end: Math.min(length, o.offsetMm + o.widthMm) }))
    .filter((o) => o.end > o.start)
    .sort((a, b) => a.start - b.start);
  const merged: { start: number; end: number }[] = [];
  for (const o of sorted) {
    const last = merged[merged.length - 1];
    if (!last || o.start > last.end) merged.push({ ...o });
    else last.end = Math.max(last.end, o.end);
  }
  const runs: { start: number; end: number }[] = [];
  let cursor = 0;
  for (const o of merged) {
    if (o.start > cursor + 1) runs.push({ start: cursor, end: o.start });
    cursor = Math.max(cursor, o.end);
  }
  if (cursor < length - 1) runs.push({ start: cursor, end: length });
  return runs;
}

/** A single outward face, optionally pushed along its normal (millimetres). */
function addFace(surf: Surf, a: Point2, b: Point2, y0: number, y1: number, outward: Point2, offsetMm: number): void {
  const shift = (p: Point2): Point2 => ({ x: p.x + outward.x * offsetMm, y: p.y + outward.y * offsetMm });
  const out: V3 = [outward.x, 0, outward.y];
  surf.oriented(planAt(shift(a), y0), planAt(shift(b), y0), planAt(shift(b), y1), planAt(shift(a), y1), out);
}

export interface WallBlocker { ring: Point2[]; bottom: number; top: number }

// Subtract neighbouring wall solids from faces. At a tee the through wall's
// finish and the branch end would otherwise occupy the same visible plane.
export function addUncoveredFace(surf: Surf, a: Point2, b: Point2, y0: number, y1: number, out: Point2, blockers: WallBlocker[]): void {
  let rectangles = [{ t0: 0, t1: 1, y0, y1 }];
  const dx = b.x - a.x; const dy = b.y - a.y;
  for (const blocker of blockers) {
    if (blocker.top <= y0 || blocker.bottom >= y1) continue;
    const sign = signedPolygonArea(blocker.ring) >= 0 ? 1 : -1;
    let lo = 0; let hi = 1; let misses = false;
    for (let i = 0; i < blocker.ring.length; i++) {
      const p = blocker.ring[i]!; const q = blocker.ring[(i + 1) % blocker.ring.length]!;
      const ex = q.x - p.x; const ey = q.y - p.y;
      const c = sign * (ex * (a.y - p.y) - ey * (a.x - p.x));
      const slope = sign * (ex * dy - ey * dx);
      if (Math.abs(slope) < 1e-8) { if (c < -0.01) { misses = true; break; } }
      else if (slope > 0) lo = Math.max(lo, -c / slope);
      else hi = Math.min(hi, -c / slope);
    }
    if (misses || hi - lo < 1e-8) continue;
    rectangles = rectangles.flatMap(r => {
      const t0 = Math.max(lo, r.t0); const t1 = Math.min(hi, r.t1);
      const bottom = Math.max(blocker.bottom, r.y0); const top = Math.min(blocker.top, r.y1);
      if (t1 <= t0 || top <= bottom) return [r];
      return [
        { ...r, t1: t0 }, { ...r, t0: t1 },
        { t0, t1, y0: r.y0, y1: bottom }, { t0, t1, y0: top, y1: r.y1 },
      ].filter(part => part.t1 - part.t0 > 1e-8 && part.y1 - part.y0 > 1e-6);
    });
  }
  for (const r of rectangles) addFace(surf,
    { x: a.x + dx * r.t0, y: a.y + dy * r.t0 }, { x: a.x + dx * r.t1, y: a.y + dy * r.t1 }, r.y0, r.y1, out, 0);
}

export function addCap(surf: Surf, poly: Point2[], y: number, normalY: 1 | -1): void {
  if (poly.length < 3) return;
  // Quads from wall runs are convex. Two triangles are enough.
  const a = planAt(poly[0]!, y);
  const b = planAt(poly[1]!, y);
  const c = planAt(poly[2]!, y);
  const d = poly[3] ? planAt(poly[3]!, y) : null;
  const out: [number, number, number] = [0, normalY, 0];
  if (!d) {
    surf.oriented(a, b, c, a, out);
    return;
  }
  surf.oriented(a, b, c, d, out);
}

export function ringArea(poly: readonly Point2[]): number {
  let sum = 0;
  for (let i = 0; i < poly.length; i += 1) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    sum += a.x * b.y - b.x * a.y;
  }
  return sum / 2;
}
