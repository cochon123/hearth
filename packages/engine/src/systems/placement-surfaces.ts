import type { Point2 } from "@/core/geometry/points";
import { distanceToPolygonBoundary, pointInPolygon } from "@/core/geometry/polygons";
import { pointAlongSegment, projectPointOnSegment, rangesOverlap, segmentLength, segmentNormal } from "@/core/geometry/segments";
import { stairwellOpeningMm } from "@/core/geometry/stairs";
import { roomsOnLevel, stairPlanBetween, wallsOnLevel } from "@/core/model/queries";
import { sortedLevels, type HouseModel, type Level } from "@/core/model/types";
import type { RoomElement, WallElement } from "@/core/model/elements";
import { planOf, type PlanFacts, type PlanOpening, type PlanWall } from "./services/plan";

export interface WallPlacement { position: Point2; wallId?: string; offsetMm?: number }

/** A fitting needs its entire back on solid wall, including at doors, windows and wall ends. (On plain facts, so it also runs on the compiled building.) */
export function wallPatchIsSolidIn(wall: PlanWall, offsetMm: number, heightMm: number, widthMm: number, bodyHeightMm: number, openings: readonly PlanOpening[]): boolean {
  if (offsetMm - widthMm / 2 < 0 || offsetMm + widthMm / 2 > segmentLength(wall.a, wall.b)) return false;
  if (heightMm - bodyHeightMm / 2 < 0 || heightMm + bodyHeightMm / 2 > wall.heightMm) return false;
  return !openings.some(opening => {
    const bottom = opening.kind === "window" ? opening.sillHeightMm : 0;
    return rangesOverlap(offsetMm - widthMm / 2, offsetMm + widthMm / 2, opening.offsetMm, opening.offsetMm + opening.widthMm)
      && rangesOverlap(heightMm - bodyHeightMm / 2, heightMm + bodyHeightMm / 2, bottom, bottom + opening.heightMm);
  });
}

export function wallPatchIsSolid(model: HouseModel, wall: WallElement, offsetMm: number, heightMm: number, widthMm = 95, bodyHeightMm = 90, openings: readonly PlanOpening[] = planOf(model).openingsOn(wall.id)) {
  return wallPatchIsSolidIn(wall, offsetMm, heightMm, widthMm, bodyHeightMm, openings);
}

export function wallSurfaceForIn(plan: PlanFacts, levelId: string, el: WallPlacement, heightMm: number, widthMm = 95, bodyHeightMm = 90) {
  const declared = el.wallId ? plan.wall(el.wallId) : undefined;
  const walls = el.wallId ? declared && declared.levelId === levelId ? [declared] : [] : plan.wallsOn(levelId);
  return walls.map(wall => {
    const projection = projectPointOnSegment(el.position, wall.a, wall.b);
    const offsetMm = el.wallId && el.offsetMm !== undefined ? el.offsetMm : projection.offsetMm;
    return { wall, offsetMm, distance: projection.distanceMm, point: pointAlongSegment(wall.a, wall.b, offsetMm) };
  }).filter(hit => (el.wallId || hit.distance <= hit.wall.thicknessMm / 2 + 180)
    && wallPatchIsSolidIn(hit.wall, hit.offsetMm, heightMm, widthMm, bodyHeightMm, plan.openingsOn(hit.wall.id)))
    .sort((a, b) => a.distance - b.distance)[0];
}

export function wallSurfaceFor(model: HouseModel, levelId: string, el: WallPlacement, heightMm: number, widthMm = 95, bodyHeightMm = 90) {
  return wallSurfaceForIn(planOf(model), levelId, el, heightMm, widthMm, bodyHeightMm);
}

/** Find an actual wall face adjacent to this room, preserving which side it serves. */
export function solidWallSpot(model: HouseModel, room: RoomElement, heightMm: number, widthMm = 95, bodyHeightMm = 90, interiorOnly = false, near?: Point2): WallPlacement | null {
  const spots: { placement: WallPlacement; score: number }[] = [];
  for (const wall of wallsOnLevel(model, room.levelId)) {
    if (interiorOnly && wall.wallRole === "external") continue;
    const length = segmentLength(wall.a, wall.b), normal = segmentNormal(wall.a, wall.b);
    const openings = planOf(model).openingsOn(wall.id);
    for (let offset = widthMm / 2 + 60; offset <= length - widthMm / 2 - 60; offset += 100) {
      if (!wallPatchIsSolid(model, wall, offset, heightMm, widthMm, bodyHeightMm, openings)) continue;
      const point = pointAlongSegment(wall.a, wall.b, offset);
      for (const sign of [-1, 1]) {
        const position = { x: point.x + normal.x * sign * (wall.thicknessMm / 2 + 60), y: point.y + normal.y * sign * (wall.thicknessMm / 2 + 60) };
        if (!pointInPolygon(position, room.polygon)) continue;
        const target = near ?? room.polygon[0]!;
        spots.push({ placement: { wallId: wall.id, offsetMm: offset, position }, score: Math.hypot(position.x - target.x, position.y - target.y) });
      }
    }
  }
  return spots.sort((a, b) => a.score - b.score)[0]?.placement ?? null;
}

/** Mirrors the ceiling finish: stair openings have no mounting surface. */
export function ceilingSurfaceMm(model: HouseModel, levelId: string, at: Point2): number | null {
  return ceilingSupportOnLevel(model, levelId)(at);
}

/** Prepare once when checking many candidate positions on the same storey. */
export function ceilingSupportOnLevel(model: HouseModel, levelId: string): (at: Point2) => number | null {
  const levels = sortedLevels(model), index = levels.findIndex(level => level.id === levelId), level = levels[index];
  if (!level) return () => null;
  const rooms = roomsOnLevel(model, levelId), above = levels[index + 1];
  const holes = above ? rooms.filter(room => room.roomType === "stair").flatMap(stair => {
    const plan = stairPlanBetween(model, stair.polygon, level, above), hole = plan && stairwellOpeningMm(plan);
    return hole ? [hole] : [];
  }) : [];
  const heights = new Map(rooms.map(room => [room.id, finishedCeilingForRoomMm(model, level, room)]));
  return at => {
    const room = rooms.find(room => pointInPolygon(at, room.polygon));
    if (!room || room.tags?.includes("envelope:open-to-sky")) return null;
    if (holes.some(hole => at.x >= hole.x0 && at.x <= hole.x1 && at.y >= hole.y0 && at.y <= hole.y1)) return null;
    return heights.get(room.id)!;
  };
}

/** Shared with the ceiling mesh and fitting renderers, in world millimetres. */
export function finishedCeilingForRoomMm(model: HouseModel, level: Level, room: RoomElement | null): number {
  const above = model.levels.filter(other => other.elevationMm > level.elevationMm).sort((a, b) => a.elevationMm - b.elevationMm)[0];
  const walls = room ? wallsOnLevel(model, level.id).filter(wall => distanceToPolygonBoundary({ x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 }, room.polygon) <= wall.thicknessMm / 2 + 250) : [];
  return Math.min(level.elevationMm + Math.min(level.heightMm, ...walls.map(wall => wall.heightMm)) - 8, above ? above.elevationMm - 262 : Infinity);
}

export function ceilingSpot(model: HouseModel, room: RoomElement, preferred: Point2, radiusMm = 150): Point2 | null {
  const ceilingAt = ceilingSupportOnLevel(model, room.levelId);
  const supported = (p: Point2) => ceilingAt(p) !== null
    && pointInPolygon(p, room.polygon) && distanceToPolygonBoundary(p, room.polygon) >= radiusMm
    && [[-radiusMm, 0], [radiusMm, 0], [0, -radiusMm], [0, radiusMm]].every(([x, y]) => ceilingAt({ x: p.x + x!, y: p.y + y! }) !== null);
  if (supported(preferred)) return preferred;
  const xs = room.polygon.map(p => p.x), ys = room.polygon.map(p => p.y);
  const candidates: Point2[] = [];
  for (let x = Math.min(...xs) + radiusMm; x < Math.max(...xs); x += 200) for (let y = Math.min(...ys) + radiusMm; y < Math.max(...ys); y += 200) {
    const p = { x, y }; if (supported(p)) candidates.push(p);
  }
  return candidates.sort((a, b) => Math.hypot(a.x - preferred.x, a.y - preferred.y) - Math.hypot(b.x - preferred.x, b.y - preferred.y))[0] ?? null;
}
