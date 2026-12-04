import { distance, type Point2 } from "@/core/geometry/points";
import { pointAlongSegment, projectPointOnSegment, segmentNormal } from "@/core/geometry/segments";
import { isWall } from "@/core/model/guards";
import type { HouseModel } from "@/core/model/types";
import type { WallElement } from "@/core/model/elements";

export function inwardNormal(wall: WallElement, fromPoint: Point2): Point2 {
  const n = segmentNormal(wall.a, wall.b);
  const mid = { x: (wall.a.x + wall.b.x) / 2, y: (wall.a.y + wall.b.y) / 2 };
  const side = (fromPoint.x - mid.x) * n.x + (fromPoint.y - mid.y) * n.y;
  const sign = side >= 0 ? 1 : -1;
  return { x: n.x * sign, y: n.y * sign };
}

export function rotationFromVector(v: Point2): number {
  if (v.x === 0 && v.y === 0) return 0;
  return (Math.atan2(v.y, v.x) * 180) / Math.PI;
}

export function openingCentre(
  wall: { a: Point2; b: Point2 },
  opening: { offsetMm: number; widthMm: number },
): Point2 {
  return pointAlongSegment(wall.a, wall.b, opening.offsetMm + opening.widthMm / 2);
}

export interface WallSnap {
  wallId: string;
  wall: WallElement;
  offsetMm: number;
  distanceMm: number;
  inward: Point2;
}

export function closestWall(
  model: HouseModel,
  levelId: string,
  point: Point2,
  maxDistMm: number,
  predicate?: (wall: WallElement) => boolean,
): WallSnap | null {
  let best: WallSnap | null = null;
  for (const el of Object.values(model.elements)) {
    if (el.levelId !== levelId || !isWall(el)) continue;
    if (predicate && !predicate(el)) continue;
    const proj = projectPointOnSegment(point, el.a, el.b);
    const d = proj.onSegment
      ? proj.distanceMm
      : Math.min(distance(point, el.a), distance(point, el.b));
    if (d > maxDistMm) continue;
    if (best && d > best.distanceMm) continue;
    best = {
      wallId: el.id,
      wall: el,
      offsetMm: Math.max(0, proj.offsetMm),
      distanceMm: d,
      inward: inwardNormal(el, point),
    };
  }
  return best;
}
