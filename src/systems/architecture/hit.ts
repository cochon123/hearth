import { projectPointOnSegment } from "@/core/geometry/segments";
import { distance, type Point2 } from "@/core/geometry/points";
import { isWall } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";

export function closestWall(
  model: HouseModel,
  levelId: string,
  point: Point2,
  maxDistMm = 400,
) {
  let bestId: string | null = null;
  let bestDist = maxDistMm;
  let bestOffset = 0;
  for (const el of Object.values(model.elements)) {
    if (el.levelId !== levelId || !isWall(el)) continue;
    const proj = projectPointOnSegment(point, el.a, el.b);
    const d = proj.onSegment
      ? proj.distanceMm
      : Math.min(distance(point, el.a), distance(point, el.b));
    if (d <= bestDist) {
      bestDist = d;
      bestId = el.id;
      bestOffset = Math.max(0, proj.offsetMm);
    }
  }
  if (!bestId) return null;
  return { wallId: bestId, offsetMm: bestOffset, distanceMm: bestDist };
}
