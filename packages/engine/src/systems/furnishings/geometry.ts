import type { Point2 } from "@/core/geometry/points";
import { projectPointOnSegment } from "@/core/geometry/segments";
import type { HouseModel } from "@/core/model/types";
import { closestWall, inwardNormal, rotationFromVector } from "@/systems/wall-snap";
import { WALL_SNAP_MM } from "./catalog";

export function snapToWall(
  model: HouseModel,
  levelId: string,
  point: Point2,
  depthMm: number,
): { position: Point2; rotation: number; wallId?: string; offsetMm?: number } {
  const best = closestWall(model, levelId, point, WALL_SNAP_MM);
  if (!best) return { position: point, rotation: 0 };
  const proj = projectPointOnSegment(point, best.wall.a, best.wall.b);
  const onWall = proj.onSegment ? proj.point : {
    x: (best.wall.a.x + best.wall.b.x) / 2,
    y: (best.wall.a.y + best.wall.b.y) / 2,
  };
  const inward = inwardNormal(best.wall, point);
  const inset = best.wall.thicknessMm / 2 + depthMm / 2;
  return {
    position: { x: onWall.x + inward.x * inset, y: onWall.y + inward.y * inset },
    rotation: rotationFromVector(inward),
    wallId: best.wallId,
    offsetMm: best.offsetMm,
  };
}
